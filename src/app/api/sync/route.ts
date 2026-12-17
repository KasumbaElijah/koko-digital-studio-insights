import { NextResponse } from 'next/server';
import { fetchInstagramMetrics } from '@/lib/api/instagram';
import { fetchTikTokMetrics } from '@/lib/api/tiktok';
import { prisma } from '@/lib/prisma';
import { sanitizePostsList, formatTikTokHandle } from '@/lib/managedPages';
import { computeViewsPctChange } from '@/lib/analytics';
import {
  getServerSocialAccounts,
  saveServerSocialAccount,
  getServerReport,
  saveServerReport,
  setServerActiveClientId,
} from '@/lib/serverStore';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
} from '@/lib/teamAuth';

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    let clientId = '';
    const defaultEnd = new Date();
    const defaultStart = new Date();
    defaultStart.setDate(defaultEnd.getDate() - 30);
    let startDateStr = defaultStart.toISOString().split('T')[0];
    let endDateStr = defaultEnd.toISOString().split('T')[0];
    let bodyAccessToken = '';
    let bodyPlatformAccountId = '';
    let bodyTiktokAccessToken = '';
    let bodyTiktokPlatformAccountId = '';
    let pageId = '';
    let pageName = '';

    let existingPostsFromClient: any[] = [];
    try {
      const body = await request.json();
      clientId = body.clientId || clientId;
      startDateStr = body.startDate || startDateStr;
      endDateStr = body.endDate || endDateStr;
      bodyAccessToken = body.accessToken || '';
      bodyPlatformAccountId =
        typeof body.platformAccountId === 'string' ? body.platformAccountId : '';
      bodyTiktokAccessToken = body.tiktokAccessToken || '';
      bodyTiktokPlatformAccountId =
        typeof body.tiktokPlatformAccountId === 'string'
          ? body.tiktokPlatformAccountId
          : '';
      pageId = typeof body.pageId === 'string' ? body.pageId : '';
      pageName = typeof body.pageName === 'string' ? body.pageName : '';
      if (Array.isArray(body.existingPosts)) {
        existingPostsFromClient = sanitizePostsList(body.existingPosts);
      }
    } catch (e) {
      console.warn('Body parse warning on sync:', e);
    }

    if (!clientId) {
      return NextResponse.json({ error: 'Client ID is required' }, { status: 400 });
    }

    // Enforce Account Manager scoping on clientId and any explicitly requested social handle/page
    if (user.role !== 'ADMIN') {
      const allowed = await getUserAllowedScopeSetAsync(user);
      const clientAllowed = matchesAllowedScope(allowed, [clientId]);
      if (!clientAllowed) {
        return NextResponse.json(
          { error: 'You are not assigned to this client account.' },
          { status: 403 }
        );
      }
      if (
        (bodyPlatformAccountId || pageId || pageName) &&
        !matchesAllowedScope(allowed, [bodyPlatformAccountId, pageId, pageName])
      ) {
        return NextResponse.json(
          { error: 'You are not assigned to this Instagram account or page.' },
          { status: 403 }
        );
      }
      if (
        bodyTiktokPlatformAccountId &&
        !matchesAllowedScope(allowed, [bodyTiktokPlatformAccountId])
      ) {
        return NextResponse.json(
          { error: 'You are not assigned to this TikTok account.' },
          { status: 403 }
        );
      }
    }

    const startDate = new Date(startDateStr);
    const endDate = new Date(endDateStr);

    let socialAccounts: any[] = [];
    try {
      socialAccounts = await prisma.socialAccount.findMany({
        where: { clientId },
      });
    } catch {}

    if (!socialAccounts || socialAccounts.length === 0) {
      try {
        socialAccounts = getServerSocialAccounts(clientId);
      } catch {}
    }

    const igAccount = socialAccounts.find((a) => a.platform === 'instagram');
    const ttAccount = socialAccounts.find((a) => a.platform === 'tiktok');

    // Explicit request body selection takes priority over cached DB/store entries (critical when switching Pages)
    const igToken = bodyAccessToken || igAccount?.accessToken || '';
    const igPlatformAccountId =
      bodyPlatformAccountId || igAccount?.platformAccountId || '';
    const effectivePageId = pageId || igAccount?.pageId || '';
    const effectivePageName = pageName || igAccount?.pageName || '';

    const ttToken = bodyTiktokAccessToken || ttAccount?.accessToken || '';
    const rawTtHandle =
      bodyTiktokPlatformAccountId || ttAccount?.platformAccountId || '';
    const effectiveTtHandle = rawTtHandle ? formatTikTokHandle(rawTtHandle) : '';

    // Persist connected social account credentials in backend store & database so clearing browser cache never loses them
    if (igPlatformAccountId || igToken) {
      const igSa = {
        id: `sa_${clientId}_instagram`,
        clientId,
        platform: 'instagram' as const,
        platformAccountId: igPlatformAccountId || '@elijah_kasumba',
        accessToken: igToken || 'ig_direct_persistent',
        pageId: effectivePageId || undefined,
        pageName: effectivePageName || undefined,
        tokenExpiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      };
      saveServerSocialAccount(igSa);
      try {
        await prisma.client.upsert({
          where: { id: clientId },
          update: {},
          create: { id: clientId, name: effectivePageName || 'Connected Client' },
        });
        await prisma.socialAccount.upsert({
          where: { id: igSa.id },
          update: {
            platformAccountId: igSa.platformAccountId,
            accessToken: igSa.accessToken,
            pageId: igSa.pageId || null,
            pageName: igSa.pageName || null,
          },
          create: {
            id: igSa.id,
            clientId,
            platform: 'instagram',
            platformAccountId: igSa.platformAccountId,
            accessToken: igSa.accessToken,
            pageId: igSa.pageId || null,
            pageName: igSa.pageName || null,
            tokenExpiresAt: new Date(igSa.tokenExpiresAt),
          },
        });
      } catch {}
    }

    if (effectiveTtHandle || ttToken) {
      const ttSa = {
        id: `sa_${clientId}_tiktok`,
        clientId,
        platform: 'tiktok' as const,
        platformAccountId: effectiveTtHandle || '@kash8342',
        accessToken: ttToken || 'tt_direct_persistent',
        tokenExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      };
      saveServerSocialAccount(ttSa);
      try {
        await prisma.client.upsert({
          where: { id: clientId },
          update: {},
          create: { id: clientId, name: 'Connected Client' },
        });
        await prisma.socialAccount.upsert({
          where: { id: ttSa.id },
          update: {
            platformAccountId: ttSa.platformAccountId,
            accessToken: ttSa.accessToken,
          },
          create: {
            id: ttSa.id,
            clientId,
            platform: 'tiktok',
            platformAccountId: ttSa.platformAccountId,
            accessToken: ttSa.accessToken,
            tokenExpiresAt: new Date(ttSa.tokenExpiresAt),
          },
        });
      } catch {}
    }

    const shouldSyncInstagram = Boolean(
      igPlatformAccountId || effectivePageId || effectivePageName || igToken
    );
    const shouldSyncTikTok = Boolean(effectiveTtHandle || ttToken);

    const [igMetrics, ttMetrics] = await Promise.all([
      shouldSyncInstagram
        ? fetchInstagramMetrics(
            igPlatformAccountId,
            igToken,
            startDate,
            endDate,
            effectivePageId,
            effectivePageName
          ).catch((e) => {
            console.warn('Instagram sync error:', e);
            return null;
          })
        : Promise.resolve(null),
      shouldSyncTikTok && effectiveTtHandle
        ? fetchTikTokMetrics(
            effectiveTtHandle,
            ttToken || 'tt_direct_token',
            startDate,
            endDate
          ).catch((e) => {
            console.warn('TikTok sync error:', e);
            return null;
          })
        : Promise.resolve(null),
    ]);

    const igPosts: any[] = (igMetrics?.posts || []).map((p: any, idx: number) => ({
      id: p.postId ? `ig_live_${p.postId}` : `ig_live_${idx}`,
      postId: p.postId || `ig_live_${idx}`,
      clientId,
      platform: 'instagram' as const,
      title:
        p.title ||
        (p.contentFormat === 'Stories'
          ? 'Instagram Story'
          : p.contentFormat === 'Videos'
          ? 'Instagram Reel'
          : 'Instagram Post'),
      caption: p.caption || '',
      permalink: p.permalink || '',
      contentFormat: p.contentFormat,
      format: p.contentFormat,
      viewsCount: Number(p.viewsCount) || 0,
      likesCount: Number(p.likesCount) || 0,
      commentsCount: Number(p.commentsCount) || 0,
      sharesCount: Number(p.sharesCount) || 0,
      newFollowers: Number(p.newFollowers) || 0,
      thumbnailUrl: p.thumbnailUrl || null,
      isTopPerformer: idx < 3,
      publishedAt: p.publishedAt,
    }));

    const ttPosts: any[] = (ttMetrics?.posts || []).map((p: any, idx: number) => ({
      id: p.postId ? `post_tt_${p.postId}` : `post_tt_${idx}`,
      postId: p.postId || `post_tt_${idx}`,
      clientId,
      platform: 'tiktok' as const,
      title: p.title || 'TikTok Video',
      caption: p.caption || '',
      permalink: p.permalink || '',
      contentFormat: p.contentFormat,
      format: p.contentFormat,
      viewsCount: Number(p.viewsCount) || 0,
      likesCount: Number(p.likesCount) || 0,
      commentsCount: Number(p.commentsCount) || 0,
      sharesCount: Number(p.sharesCount) || 0,
      newFollowers: Number(p.newFollowers) || 0,
      thumbnailUrl: p.thumbnailUrl || null,
      isTopPerformer: idx < 3,
      publishedAt: p.publishedAt,
    }));

    const isManualUserPost = (p: any) => /^post_\d{10,15}$/.test(String(p?.id || ''));

    const incomingPosts = [...igPosts, ...ttPosts];
    const incomingIds = new Set(incomingPosts.map((p) => p.postId || p.id));

    // Replace automated posts for any platform synced in this request so page switches never stack old posts
    const preservedPosts = existingPostsFromClient.filter((p) => {
      if (incomingIds.has(p.postId || p.id)) return false;
      if (p.clientId && p.clientId !== clientId) return false;
      const plat = String(p.platform || '').toLowerCase();
      if (plat === 'instagram') {
        return shouldSyncInstagram ? isManualUserPost(p) : false;
      }
      if (plat === 'tiktok') {
        return shouldSyncTikTok
          ? effectiveTtHandle
            ? isManualUserPost(p)
            : true
          : false;
      }
      return false;
    });

    const posts = [...incomingPosts, ...preservedPosts];

    const igAllViews = igPosts.reduce(
      (acc, p) => acc + (Number(p.viewsCount) || 0),
      0
    );
    const igAllEng = igPosts.reduce(
      (acc, p) =>
        acc +
        (Number(p.likesCount) || 0) +
        (Number(p.commentsCount) || 0) +
        (Number(p.sharesCount) || 0),
      0
    );

    const igViews = shouldSyncInstagram
      ? igMetrics?.totalViews != null && igMetrics.totalViews > 0
        ? igMetrics.totalViews
        : igAllViews
      : 0;
    const igFollowers = shouldSyncInstagram
      ? Number(igMetrics?.followersGrowth) || 0
      : 0;
    const igEngagement = shouldSyncInstagram
      ? igViews > 0
        ? parseFloat(((igAllEng / igViews) * 100).toFixed(1))
        : Number(igMetrics?.engagementRate) || 0
      : 0;
    const igPctResult = shouldSyncInstagram
      ? computeViewsPctChange(igPosts, startDateStr, endDateStr, {
          currentApiViews:
            igMetrics?.priorPeriodViews != null && igMetrics.priorPeriodViews > 0
              ? igMetrics.totalViews
              : null,
          priorApiViews: igMetrics?.priorPeriodViews ?? null,
        })
      : { pctChange: 0, currentViews: 0, priorViews: 0, basis: 'none' as const, basisLabel: '' };
    const igPctChange = igPctResult.pctChange;

    const ttAllViews = ttPosts.reduce(
      (acc, p) => acc + (Number(p.viewsCount) || 0),
      0
    );
    const ttAllEng = ttPosts.reduce(
      (acc, p) =>
        acc +
        (Number(p.likesCount) || 0) +
        (Number(p.commentsCount) || 0) +
        (Number(p.sharesCount) || 0),
      0
    );

    const ttViews = shouldSyncTikTok
      ? ttMetrics?.totalViews != null && ttMetrics.totalViews > 0
        ? ttMetrics.totalViews
        : ttAllViews
      : 0;
    const ttFollowers = shouldSyncTikTok
      ? Number(ttMetrics?.followersGrowth) || 0
      : 0;
    const ttEngagement = shouldSyncTikTok
      ? ttViews > 0
        ? parseFloat(((ttAllEng / ttViews) * 100).toFixed(1))
        : Number(ttMetrics?.engagementRate) || 0
      : 0;
    const ttPctResult = shouldSyncTikTok
      ? computeViewsPctChange(ttPosts, startDateStr, endDateStr)
      : { pctChange: 0, currentViews: 0, priorViews: 0, basis: 'none' as const, basisLabel: '' };
    const ttPctChange = ttPctResult.pctChange;

    const insightsList: string[] = [];
    if (shouldSyncInstagram) {
      insightsList.push(
        `Live Instagram analytics synced for ${
          igPlatformAccountId || 'connected account'
        } (${igPosts.length} real posts analyzed, ${igFollowers.toLocaleString()} followers).`
      );
    }
    if (shouldSyncTikTok) {
      insightsList.push(
        `Live TikTok analytics synced for ${
          effectiveTtHandle || 'connected account'
        } (${ttPosts.length} real videos analyzed, ${ttFollowers.toLocaleString()} followers, ${ttEngagement}% engagement rate).`
      );
    }
    if (insightsList.length === 0) {
      insightsList.push(
        'Connect social media channels in Settings to generate automatic live performance insights.'
      );
    }

    // Check if an existing report has saved commentary (Goals, Insights, Next Steps) so we preserve Account Manager edits
    const existingStoredReport = getServerReport(clientId);
    const defaultGoals = [
      'Expand Instagram Reels reach and sustain strong engagement across core audience.',
      'Maintain consistent weekly short-form video publishing cadence across channels.',
    ];
    const defaultNextSteps = [
      'Scale top performing creative formats identified from real post engagement.',
      'Monitor audience retention and engagement rates across upcoming releases.',
    ];

    const preservedGoals =
      Array.isArray(existingStoredReport?.goals) && existingStoredReport!.goals.length > 0
        ? existingStoredReport!.goals
        : defaultGoals;
    const preservedInsights =
      Array.isArray(existingStoredReport?.insights) && existingStoredReport!.insights.length > 0
        ? existingStoredReport!.insights
        : insightsList;
    const preservedNextSteps =
      Array.isArray(existingStoredReport?.nextSteps) && existingStoredReport!.nextSteps.length > 0
        ? existingStoredReport!.nextSteps
        : defaultNextSteps;

    const reportId = `report-${clientId}`;
    let existingDbReview: any = null;
    try {
      existingDbReview = await prisma.monthlyReport.findUnique({
        where: { id: reportId },
        select: {
          reviewStatus: true,
          submittedBy: true,
          submittedAt: true,
          reviewedBy: true,
          reviewedAt: true,
          reviewNotes: true,
        },
      });
    } catch {}

    const preservedReviewStatus =
      existingDbReview?.reviewStatus || existingStoredReport?.reviewStatus || 'DRAFT';
    const preservedSubmittedBy =
      existingDbReview?.submittedBy || existingStoredReport?.submittedBy || null;
    const preservedSubmittedAt =
      existingDbReview?.submittedAt?.toISOString?.() ||
      existingStoredReport?.submittedAt ||
      null;
    const preservedReviewedBy =
      existingDbReview?.reviewedBy || existingStoredReport?.reviewedBy || null;
    const preservedReviewedAt =
      existingDbReview?.reviewedAt?.toISOString?.() ||
      existingStoredReport?.reviewedAt ||
      null;
    const preservedReviewNotes =
      existingDbReview?.reviewNotes ?? existingStoredReport?.reviewNotes ?? null;

    const updatedReport = {
      id: reportId,
      clientId,
      startDate: startDateStr,
      endDate: endDateStr,
      goals: preservedGoals,
      insights: preservedInsights,
      nextSteps: preservedNextSteps,
      igFollowersGrowth: igFollowers,
      igViews,
      igViewsPctChange: igPctChange,
      igViewsPctBasis: igPctResult.basisLabel || undefined,
      igEngagementRate: igEngagement,
      ttFollowersGrowth: ttFollowers,
      ttViews,
      ttViewsPctChange: ttPctChange,
      ttViewsPctBasis: ttPctResult.basisLabel || undefined,
      ttEngagementRate: ttEngagement,
      reviewStatus: preservedReviewStatus,
      submittedBy: preservedSubmittedBy,
      submittedAt: preservedSubmittedAt,
      reviewedBy: preservedReviewedBy,
      reviewedAt: preservedReviewedAt,
      reviewNotes: preservedReviewNotes,
      syncedPlatforms: {
        instagram: shouldSyncInstagram,
        tiktok: shouldSyncTikTok && Boolean(effectiveTtHandle),
      },
      posts,
    };

    // Persist report & posts in backend serverStore and PostgreSQL database
    saveServerReport(clientId, updatedReport);
    setServerActiveClientId(clientId);

    try {
      await prisma.monthlyReport.upsert({
        where: { id: reportId },
        update: {
          startDate: new Date(startDateStr),
          endDate: new Date(endDateStr),
          goals: preservedGoals,
          insights: preservedInsights,
          nextSteps: preservedNextSteps,
          igFollowersGrowth: igFollowers,
          igViews: BigInt(Math.round(igViews)),
          igViewsPctChange: igPctChange,
          igEngagementRate: igEngagement,
          ttFollowersGrowth: ttFollowers,
          ttViews: BigInt(Math.round(ttViews)),
          ttViewsPctChange: ttPctChange,
          ttEngagementRate: ttEngagement,
        },
        create: {
          id: reportId,
          clientId,
          startDate: new Date(startDateStr),
          endDate: new Date(endDateStr),
          goals: preservedGoals,
          insights: preservedInsights,
          nextSteps: preservedNextSteps,
          igFollowersGrowth: igFollowers,
          igViews: BigInt(Math.round(igViews)),
          igViewsPctChange: igPctChange,
          igEngagementRate: igEngagement,
          ttFollowersGrowth: ttFollowers,
          ttViews: BigInt(Math.round(ttViews)),
          ttViewsPctChange: ttPctChange,
          ttEngagementRate: ttEngagement,
        },
      });

      if (posts.length > 0) {
        await prisma.contentPost.deleteMany({ where: { reportId } });
        await prisma.contentPost.createMany({
          data: posts.map((p: any) => ({
            reportId,
            platform: p.platform || 'instagram',
            postId: String(p.postId || p.id || `post_${Date.now()}`),
            title: p.title || null,
            permalink: p.permalink || null,
            contentFormat: p.contentFormat || 'Videos',
            viewsCount: Number(p.viewsCount) || 0,
            likesCount: Number(p.likesCount) || 0,
            commentsCount: Number(p.commentsCount) || 0,
            sharesCount: Number(p.sharesCount) || 0,
            thumbnailUrl: p.thumbnailUrl || null,
            isTopPerformer: Boolean(p.isTopPerformer),
            publishedAt: p.publishedAt ? new Date(p.publishedAt) : new Date(),
          })),
        });
      }
    } catch (dbErr) {
      // Saved in backend serverStore
    }

    const res = NextResponse.json({
      ...updatedReport,
      success: true,
      syncedAt: new Date().toISOString(),
      igMetrics,
      ttMetrics,
      report: updatedReport,
    });
    res.cookies.set('koko_http_active_client', clientId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
    });
    return res;
  } catch (error) {
    console.error('Error during social sync:', error);
    return NextResponse.json(
      { error: 'Failed to sync social media metrics' },
      { status: 500 }
    );
  }
}
