import { ContentPostData, FormatCount, DistributionCount, FormatComparisonItem } from './types';

/**
 * Calculates percentage change between current metric value and prior period.
 * Formula: ((current - prior) / prior) * 100
 */
export function calculatePctChange(current?: number | null, prior?: number | null): number {
  const c = current != null && !isNaN(Number(current)) ? Number(current) : 0;
  const p = prior != null && !isNaN(Number(prior)) ? Number(prior) : 0;
  if (!p || p === 0) {
    return c > 0 ? 100 : 0;
  }
  const diff = c - p;
  const pct = (diff / p) * 100;
  return parseFloat(pct.toFixed(1));
}

export interface ViewsPctChangeResult {
  pctChange: number;
  currentViews: number;
  priorViews: number;
  basis: 'api_insights' | 'prior_period' | 'prior_active_period' | 'recent_vs_older_posts' | 'none';
  basisLabel: string;
}

/**
 * Parses a date string or Date into a canonical UTC YYYY-MM-DD date key
 * without local-timezone drift or boundary double-counting.
 */
export function toUtcDateKey(input?: string | Date | null): string | null {
  if (!input) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const isoDateOnly = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (isoDateOnly) return isoDateOnly[1];
  }
  const d = new Date(input);
  if (isNaN(d.getTime())) return null;
  return d.toISOString().split('T')[0];
}

/**
 * Shifts a YYYY-MM-DD UTC date key by deltaDays cleanly in UTC.
 */
export function shiftUtcDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().split('T')[0];
}

/**
 * Computes inclusive UTC day span between two YYYY-MM-DD keys.
 */
export function getUtcDaySpan(startKey: string, endKey: string): number {
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  const startMs = Date.UTC(sy || 1970, (sm || 1) - 1, sd || 1);
  const endMs = Date.UTC(ey || 1970, (em || 1) - 1, ed || 1);
  return Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
}

/**
 * Accurately computes period-over-period views percentage change from real synced posts
 * (and optional official API insights). Never fabricates synthetic percentages.
 *
 * Precedence:
 * 1. Official API Insights (current period vs immediately prior period)
 * 2. Exact date-range post views vs immediately prior period of equal length (handles +growth, -decline, and -100% drops)
 * 3. Current-period views vs previous active period before startDate (when immediately prior window had 0 posts)
 * 4. Chronological comparison on real synced posts (latest period vs prior period, or newest half vs prior half of equal post count)
 */
export function computeViewsPctChange(
  posts: Array<{ viewsCount?: number | string | null; publishedAt?: string | Date | null }>,
  startDateInput: string | Date,
  endDateInput: string | Date,
  apiOptions?: {
    currentApiViews?: number | null;
    priorApiViews?: number | null;
    fallbackToAllPostsWhenEmpty?: boolean;
  }
): ViewsPctChangeResult {
  const fallbackToAllPostsWhenEmpty = apiOptions?.fallbackToAllPostsWhenEmpty ?? true;
  const rawStart = toUtcDateKey(startDateInput) || toUtcDateKey(new Date())!;
  const rawEnd = toUtcDateKey(endDateInput) || rawStart;
  const startKey = rawStart <= rawEnd ? rawStart : rawEnd;
  const endKey = rawStart <= rawEnd ? rawEnd : rawStart;

  const daysDiff = getUtcDaySpan(startKey, endKey);
  const priorEndKey = shiftUtcDateKey(startKey, -1);
  const priorStartKey = shiftUtcDateKey(priorEndKey, -(daysDiff - 1));

  // Tier 1: Official API account-level insights (when both current & prior period insights are returned)
  const apiCurr = apiOptions?.currentApiViews != null ? Number(apiOptions.currentApiViews) : null;
  const apiPrior = apiOptions?.priorApiViews != null ? Number(apiOptions.priorApiViews) : null;
  if (apiCurr != null && apiPrior != null && apiPrior > 0) {
    return {
      pctChange: calculatePctChange(apiCurr, apiPrior),
      currentViews: apiCurr,
      priorViews: apiPrior,
      basis: 'api_insights',
      basisLabel: `vs prior ${daysDiff}d (API insights)`,
    };
  }

  const normalized = (posts || [])
    .filter(Boolean)
    .map((p, idx) => {
      const views = Math.max(0, Number(p.viewsCount) || 0);
      const dateKey = toUtcDateKey(p.publishedAt);
      const ts = p.publishedAt ? new Date(p.publishedAt).getTime() : NaN;
      return {
        views,
        dateKey,
        ts: isNaN(ts) ? idx : ts,
      };
    })
    .sort((a, b) => a.ts - b.ts);

  const currPosts = normalized.filter(
    (p) => p.dateKey !== null && p.dateKey >= startKey && p.dateKey <= endKey
  );
  const priorPosts = normalized.filter(
    (p) => p.dateKey !== null && p.dateKey >= priorStartKey && p.dateKey <= priorEndKey
  );
  const olderPosts = normalized.filter(
    (p) => p.dateKey !== null && p.dateKey < startKey
  );

  const currViews = currPosts.reduce((s, p) => s + p.views, 0);
  const priorViews = priorPosts.reduce((s, p) => s + p.views, 0);

  // Tier 2: Exact selected date range vs immediately preceding period of equal length
  // (When currPosts is empty and the UI falls back to displaying all synced posts, compare on the displayed history instead of showing -100% next to total views.)
  if (priorViews > 0 && (currPosts.length > 0 || !fallbackToAllPostsWhenEmpty)) {
    return {
      pctChange: calculatePctChange(currViews, priorViews),
      currentViews: currViews,
      priorViews,
      basis: 'prior_period',
      basisLabel: `vs prior ${daysDiff}d (${priorStartKey} to ${priorEndKey})`,
    };
  }

  // Tier 3: Current window has views, immediately adjacent window was empty, but older posts exist
  if (currViews > 0 && olderPosts.length > 0) {
    const lastOlderKey = olderPosts[olderPosts.length - 1].dateKey!;
    const activePriorStart = shiftUtcDateKey(lastOlderKey, -(daysDiff - 1));
    const priorActiveViews = olderPosts
      .filter((p) => p.dateKey !== null && p.dateKey >= activePriorStart && p.dateKey <= lastOlderKey)
      .reduce((s, p) => s + p.views, 0);

    if (priorActiveViews > 0) {
      return {
        pctChange: calculatePctChange(currViews, priorActiveViews),
        currentViews: currViews,
        priorViews: priorActiveViews,
        basis: 'prior_active_period',
        basisLabel: `vs previous active ${daysDiff}d`,
      };
    }
  }

  // Tier 4: When selected range has 0 posts (dashboard shows all synced posts) OR all scraped posts fall in one window
  const datedPosts = normalized.filter((p) => p.dateKey !== null);
  if (currPosts.length === 0 && datedPosts.length >= 2) {
    const latestKey = datedPosts[datedPosts.length - 1].dateKey!;
    const latestStart = shiftUtcDateKey(latestKey, -(daysDiff - 1));
    const prevEnd = shiftUtcDateKey(latestStart, -1);
    const prevStart = shiftUtcDateKey(prevEnd, -(daysDiff - 1));

    const latestWinViews = datedPosts
      .filter((p) => p.dateKey! >= latestStart && p.dateKey! <= latestKey)
      .reduce((s, p) => s + p.views, 0);
    const prevWinViews = datedPosts
      .filter((p) => p.dateKey! >= prevStart && p.dateKey! <= prevEnd)
      .reduce((s, p) => s + p.views, 0);

    if (prevWinViews > 0 && latestWinViews > 0) {
      return {
        pctChange: calculatePctChange(latestWinViews, prevWinViews),
        currentViews: latestWinViews,
        priorViews: prevWinViews,
        basis: 'prior_active_period',
        basisLabel: `latest ${daysDiff}d vs prior ${daysDiff}d`,
      };
    }
  }

  // Equal-count chronological split (newest k posts vs preceding k posts) for real trend when scraper window fits in 1 period
  const pool = currPosts.length >= 2 ? currPosts : normalized;
  if (pool.length >= 2) {
    const half = Math.floor(pool.length / 2);
    const olderHalf = pool.slice(pool.length - half * 2, pool.length - half);
    const recentHalf = pool.slice(pool.length - half);
    const olderHalfViews = olderHalf.reduce((s, p) => s + p.views, 0);
    const recentHalfViews = recentHalf.reduce((s, p) => s + p.views, 0);

    if (olderHalfViews > 0) {
      return {
        pctChange: calculatePctChange(recentHalfViews, olderHalfViews),
        currentViews: recentHalfViews,
        priorViews: olderHalfViews,
        basis: 'recent_vs_older_posts',
        basisLabel: `newest ${half} vs previous ${half} posts`,
      };
    }

    // If older half had 0 views, compare non-zero posts chronologically when at least 2 posts have views
    const nonZero = pool.filter((p) => p.views > 0);
    if (nonZero.length >= 2) {
      const nzHalf = Math.floor(nonZero.length / 2);
      const nzOlder = nonZero
        .slice(nonZero.length - nzHalf * 2, nonZero.length - nzHalf)
        .reduce((s, p) => s + p.views, 0);
      const nzRecent = nonZero
        .slice(nonZero.length - nzHalf)
        .reduce((s, p) => s + p.views, 0);
      if (nzOlder > 0) {
        return {
          pctChange: calculatePctChange(nzRecent, nzOlder),
          currentViews: nzRecent,
          priorViews: nzOlder,
          basis: 'recent_vs_older_posts',
          basisLabel: `newest ${nzHalf} vs previous ${nzHalf} posts`,
        };
      }
    }
  }

  return {
    pctChange: 0,
    currentViews: currViews,
    priorViews: 0,
    basis: 'none',
    basisLabel: 'Not enough post history yet',
  };
}

/**
 * Formats large view numbers into human-readable shorthand strings (e.g. 167000 -> 167K, 1100 -> +1.1K)
 */
export function formatNumberShort(num?: number | bigint | null): string {
  if (num === null || num === undefined) return '0';
  const value = typeof num === 'bigint' ? Number(num) : Number(num);
  if (isNaN(value)) return '0';

  if (Math.abs(value) >= 1_000_000) {
    return (value / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  }
  if (Math.abs(value) >= 1_000) {
    return (value / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return value.toString();
}

/**
 * Generates horizontal bar chart breakdown for content formats across all posts
 */
export function getFormatDistribution(posts?: ContentPostData[] | null): FormatCount[] {
  const counts: Record<string, number> = {
    Image: 0,
    Videos: 0,
    Graphic: 0,
    Stories: 0,
  };

  (posts || []).forEach((post) => {
    if (!post) return;
    const format = post.contentFormat || (post as any).format || 'Image';
    if (counts[format] !== undefined) {
      counts[format] += 1;
    } else {
      counts.Image += 1;
    }
  });

  return [
    { format: 'Image', count: counts.Image },
    { format: 'Videos', count: counts.Videos },
    { format: 'Graphic', count: counts.Graphic },
    { format: 'Stories', count: counts.Stories },
  ];
}

/**
 * Generates horizontal bar chart breakdown for content formats filtered by a specific platform
 */
export function getFormatDistributionByPlatform(
  posts?: ContentPostData[] | null,
  platform?: 'instagram' | 'tiktok'
): FormatCount[] {
  if (!platform) return getFormatDistribution(posts);
  const target = platform.toLowerCase();
  const filtered = (posts || []).filter((p) => String(p?.platform || '').toLowerCase() === target);
  return getFormatDistribution(filtered);
}

/**
 * Generates paired comparison format breakdown for Instagram and TikTok
 */
export function getFormatComparison(posts?: ContentPostData[] | null): FormatComparisonItem[] {
  const igCounts: Record<string, number> = { Image: 0, Videos: 0, Graphic: 0, Stories: 0 };
  const ttCounts: Record<string, number> = { Image: 0, Videos: 0, Graphic: 0, Stories: 0 };

  (posts || []).forEach((post) => {
    if (!post) return;
    const p = String(post.platform || '').toLowerCase();
    const format = post.contentFormat || (post as any).format || 'Image';
    const validFormat = ['Image', 'Videos', 'Graphic', 'Stories'].includes(format) ? format : 'Image';

    if (p === 'instagram') {
      igCounts[validFormat] = (igCounts[validFormat] || 0) + 1;
    } else if (p === 'tiktok') {
      ttCounts[validFormat] = (ttCounts[validFormat] || 0) + 1;
    }
  });

  const formats: Array<'Image' | 'Videos' | 'Graphic' | 'Stories'> = ['Videos', 'Image', 'Graphic', 'Stories'];
  return formats.map((fmt) => ({
    format: fmt,
    instagram: igCounts[fmt] || 0,
    tiktok: ttCounts[fmt] || 0,
    total: (igCounts[fmt] || 0) + (ttCounts[fmt] || 0),
  }));
}

/**
 * Generates pie / donut chart distribution of content formats within a specific platform
 */
export function getPlatformFormatDistribution(
  posts: ContentPostData[] | null | undefined,
  platform: 'instagram' | 'tiktok' = 'instagram'
): DistributionCount[] {
  const target = (platform || 'instagram').toLowerCase();
  const filtered = (posts || []).filter((p) => String(p?.platform || '').toLowerCase() === target);
  const formatCounts = getFormatDistribution(filtered);

  // Platform-themed palettes for Instagram vs TikTok
  const igColors: Record<string, string> = {
    Videos: '#e1306c', // Instagram Signature Rose / Reels
    Image: '#833ab4',  // Instagram Royal Purple
    Graphic: '#fd1d1d',// Instagram Coral Orange
    Stories: '#fcaf45',// Instagram Sunset Amber
  };

  const ttColors: Record<string, string> = {
    Videos: '#fe2c55', // TikTok Neon Red / Videos
    Image: '#25f4ee',  // TikTok Electric Cyan / Carousels
    Stories: '#010101',// TikTok Obsidian Black
    Graphic: '#69c9d0',// TikTok Teal / Muted Cyan
  };

  const colorMap = target === 'instagram' ? igColors : ttColors;

  return formatCounts
    .filter((f) => f.count > 0)
    .map((f) => ({
      platform: f.format,
      count: f.count,
      color: colorMap[f.format] || '#e1306c',
    }));
}

/**
 * Generates pie / donut chart distribution split between Instagram and TikTok
 */
export function getPlatformDistribution(posts?: ContentPostData[] | null): DistributionCount[] {
  let instagram = 0;
  let tiktok = 0;

  (posts || []).forEach((post) => {
    if (!post) return;
    const p = String(post.platform || '').toLowerCase();
    if (p === 'instagram') instagram++;
    if (p === 'tiktok') tiktok++;
  });

  return [
    { platform: 'Instagram', count: instagram, color: '#e1306c' },
    { platform: 'TikTok', count: tiktok, color: '#010101' },
  ];
}

/**
 * Gets top performing posts sorted by view count across all platforms
 */
export function getTopPerformingPosts(posts?: ContentPostData[] | null, limit = 3): ContentPostData[] {
  if (!posts || !Array.isArray(posts)) return [];
  return [...posts]
    .filter(Boolean)
    .sort((a, b) => (Number(b?.viewsCount) || 0) - (Number(a?.viewsCount) || 0))
    .slice(0, limit);
}

/**
 * Gets top performing posts sorted by view count filtered by a specific platform
 */
export function getTopPerformingPostsByPlatform(
  posts: ContentPostData[] | null | undefined,
  platform: 'instagram' | 'tiktok' = 'instagram',
  limit = 3
): ContentPostData[] {
  if (!posts || !Array.isArray(posts)) return [];
  const target = (platform || 'instagram').toLowerCase();
  const filtered = posts.filter((p) => String(p?.platform || '').toLowerCase() === target);
  return getTopPerformingPosts(filtered, limit);
}


