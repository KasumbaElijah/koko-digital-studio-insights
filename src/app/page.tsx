'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { ClientData, MonthlyReportData, MetaPageItem, ContentPostData } from '@/lib/types';
import { EMPTY_REPORT, createEmptyReport } from '@/lib/mockData';
import {
  DEFAULT_VERIFIED_PAGES,
  sanitizeMetaPages,
  sanitizeCachedReport,
  sanitizePostsList,
  normalizeTikTokUsername,
  formatTikTokHandle,
  resolveInstagramUsername,
} from '@/lib/managedPages';
import {
  getFormatDistribution,
  getFormatDistributionByPlatform,
  getFormatComparison,
  getPlatformDistribution,
  getPlatformFormatDistribution,
  computeViewsPctChange,
  toUtcDateKey,
} from '@/lib/analytics';
import { ControlBar } from '@/components/dashboard/ControlBar';

import { KPIGrid } from '@/components/dashboard/KPIGrid';
import { FormatBarChart } from '@/components/charts/FormatBarChart';
import { DistributionPieChart } from '@/components/charts/DistributionPieChart';
import { TopContentSection } from '@/components/dashboard/TopContentSection';
import { StrategyEditor } from '@/components/dashboard/StrategyEditor';
import {
  ReportReviewBanner,
  ApprovalQueueItem,
} from '@/components/dashboard/ReportReviewBanner';
import { PrintableReport } from '@/components/pdf/PrintableReport';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { Eye, Layers, Sparkles, Plus, AlertCircle } from 'lucide-react';

export default function DashboardPage() {
  const [clients, setClients] = useState<ClientData[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('koko_selected_client_id');
      if (saved) return saved;
      const match = document.cookie.match(/koko_selected_client_id=([^;]+)/);
      if (match) return decodeURIComponent(match[1].trim());
    }
    return '';
  });
  const [report, setReport] = useState<MonthlyReportData>(EMPTY_REPORT);

  // Helper to persist selected client across reloads and routes
  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    if (typeof window !== 'undefined' && clientId) {
      try {
        localStorage.setItem('koko_selected_client_id', clientId);
        document.cookie = `koko_selected_client_id=${encodeURIComponent(clientId)}; path=/; max-age=31536000; SameSite=Lax`;
        const cached = localStorage.getItem(`koko_report_${clientId}`);
        if (cached) {
          const parsed = sanitizeCachedReport(JSON.parse(cached));
          if (parsed && (!parsed.clientId || parsed.clientId === clientId)) {
            const cleanReport = { ...parsed, clientId };
            localStorage.setItem(`koko_report_${clientId}`, JSON.stringify(cleanReport));
            localStorage.setItem(`koko_posts_${clientId}`, JSON.stringify(cleanReport.posts || []));
            setReport(cleanReport);
            return;
          }
        }
      } catch (e) {}
    }
    setReport(createEmptyReport(clientId));
  };

  // Meta Pages selection state
  const [availablePages, setAvailablePages] = useState<MetaPageItem[]>([]);
  const [activePageId, setActivePageId] = useState<string>('');

  const [startDate, setStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [endDate, setEndDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'pdf-preview'>('dashboard');
  const [formatTab, setFormatTab] = useState<'comparison' | 'instagram' | 'tiktok'>('comparison');
  const [distributionTab, setDistributionTab] = useState<'split' | 'instagram' | 'tiktok'>('split');
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    name: string;
    email: string;
    role: 'ADMIN' | 'ACCOUNT_MANAGER';
    assignedClientIds: string[];
  } | null>(null);
  const [allowedScope, setAllowedScope] = useState<string[]>([]);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [connectedPlatforms, setConnectedPlatforms] = useState<{
    instagram?: boolean;
    tiktok?: boolean;
    instagramHandle?: string;
    tiktokHandle?: string;
    pageName?: string;
  }>({});

  // Fetch logged-in team user role & server-resolved assigned account scope
  useEffect(() => {
    axios
      .get('/api/auth/session')
      .then((res) => {
        if (res.data?.authenticated && res.data?.user) {
          setCurrentUser(res.data.user);
          if (Array.isArray(res.data?.allowedScope)) {
            setAllowedScope(res.data.allowedScope);
          } else {
            setAllowedScope(res.data.user.assignedClientIds || []);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        setAuthLoaded(true);
      });
  }, []);

  const isAdmin = currentUser?.role === 'ADMIN';

  const allowedScopeSet = useMemo(() => {
    const tokens = [
      ...(allowedScope || []),
      ...(currentUser?.assignedClientIds || []),
    ]
      .map((x) =>
        String(x || '')
          .toLowerCase()
          .replace(/^@/, '')
          .trim()
      )
      .filter(Boolean);
    return new Set(tokens);
  }, [allowedScope, currentUser]);

  // 1. Sync URL parameters on initial client mount, purge legacy cookies, & listen for OAuth messages
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      // Invalidate legacy unscoped global cookies so they never bleed into other accounts
      const expireStr = '=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT';
      document.cookie = `koko_session_ig_connected${expireStr}`;
      document.cookie = `koko_session_ig_account${expireStr}`;
      document.cookie = `koko_session_tt_connected${expireStr}`;
      document.cookie = `koko_session_tt_account${expireStr}`;

      const params = new URLSearchParams(window.location.search);
      const cid = params.get('clientId');
      if (cid) {
        handleSelectClient(cid);
      }
    } catch (e) {
      console.warn('URL params parse error:', e);
    }
  }, []);

  // Listen for OAuth completion messages from popup windows
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (!event.data) return;
      if (event.data.type === 'META_AUTH_SUCCESS' || event.data.type === 'TIKTOK_AUTH_SUCCESS') {
        const { clientId } = event.data;
        if (clientId && clientId !== selectedClientId) {
          handleSelectClient(clientId);
        }
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [selectedClientId]);

  // 2. Load connected platforms from serverStore (and localStorage for Admins) for active client
  useEffect(() => {
    async function loadConnectedState() {
      if (!authLoaded || !selectedClientId) {
        setConnectedPlatforms({});
        setAvailablePages([]);
        return;
      }

      try {
        // Fetch server-persisted accounts from API first (strictly scoped by role on server)
        let serverAccounts: any[] = [];
        try {
          const res = await axios.get(`/api/social-accounts?clientId=${selectedClientId}`);
          if (res.data && Array.isArray(res.data) && res.data.length > 0) {
            serverAccounts = res.data;
          }
        } catch (e) {
          // Server offline or network fallback
        }

        let accounts: any[] = [];
        if (isAdmin) {
          const stored = localStorage.getItem('koko_connected_social_accounts');
          accounts = stored ? JSON.parse(stored) : [];
          // Merge server accounts into localStorage accounts
          if (serverAccounts.length > 0) {
            serverAccounts.forEach((sa) => {
              const idx = accounts.findIndex((a) => a.clientId === selectedClientId && a.platform === sa.platform);
              if (idx >= 0) {
                accounts[idx] = { ...accounts[idx], ...sa };
              } else {
                accounts.push(sa);
              }
            });
            try {
              localStorage.setItem('koko_connected_social_accounts', JSON.stringify(accounts));
            } catch (e) {}
          }
        } else {
          // Account Managers strictly rely on server-scoped social accounts so Admin localStorage never bleeds over
          accounts = serverAccounts;
        }

        const currentClientId = selectedClientId;
        let ig: any = accounts.find((a) => a.clientId === currentClientId && a.platform === 'instagram');
        let tt: any = accounts.find((a) => a.clientId === currentClientId && a.platform === 'tiktok');

        const directIg = isAdmin ? localStorage.getItem(`koko_active_ig_token_${currentClientId}`) : null;
        const directAcct = isAdmin ? localStorage.getItem(`koko_active_ig_account_${currentClientId}`) : null;
        const directUser = isAdmin ? localStorage.getItem(`koko_active_ig_username_${currentClientId}`) : null;
        const activePage = isAdmin
          ? localStorage.getItem(`koko_active_page_id_${currentClientId}`)
          : ig?.pageId || null;
        const activePageName = isAdmin
          ? localStorage.getItem(`koko_active_page_name_${currentClientId}`)
          : ig?.pageName || null;

        const directTtToken = isAdmin ? localStorage.getItem(`koko_active_tt_token_${currentClientId}`) : null;
        const directTtAcct = isAdmin ? localStorage.getItem(`koko_active_tt_account_${currentClientId}`) : null;
        const directTtUser = isAdmin ? localStorage.getItem(`koko_active_tt_username_${currentClientId}`) : null;

        // Fallback to client-scoped persistent cookies ONLY for Admins
        const ttCookieMatch =
          isAdmin && typeof document !== 'undefined'
            ? document.cookie.match(new RegExp(`koko_session_tt_account_${currentClientId}=([^;]+)`))
            : null;
        const ttCookieAcct = ttCookieMatch ? decodeURIComponent(ttCookieMatch[1].trim()) : null;

        const igCookieMatch =
          isAdmin && typeof document !== 'undefined'
            ? document.cookie.match(new RegExp(`koko_session_ig_account_${currentClientId}=([^;]+)`))
            : null;
        const igCookieAcct = igCookieMatch ? decodeURIComponent(igCookieMatch[1].trim()) : null;

        setActivePageId(activePage || '');

        // Load Meta pages (Admins may use cached pages; Account Managers strictly use server-scoped pages)
        try {
          if (isAdmin) {
            const storedPages = localStorage.getItem(`koko_meta_available_pages_${currentClientId}`);
            if (storedPages) {
              const parsedPages = JSON.parse(storedPages);
              if (Array.isArray(parsedPages)) {
                const cleanedPages = sanitizeMetaPages(parsedPages);
                setAvailablePages(cleanedPages);
                localStorage.setItem(`koko_meta_available_pages_${currentClientId}`, JSON.stringify(cleanedPages));
              }
            } else if (ig || directIg) {
              axios.get(`/api/social-accounts/meta-pages?clientId=${currentClientId}`).then((res) => {
                if (currentClientId !== selectedClientId) return;
                if (res.data?.success && Array.isArray(res.data?.pages)) {
                  const cleanedPages = sanitizeMetaPages(res.data.pages);
                  setAvailablePages(cleanedPages);
                  localStorage.setItem(`koko_meta_available_pages_${currentClientId}`, JSON.stringify(cleanedPages));
                }
              }).catch(() => {});
            }
          } else {
            // Strictly fetch role-filtered pages from server for Account Managers
            axios.get(`/api/social-accounts/meta-pages?clientId=${currentClientId}`).then((res) => {
              if (currentClientId !== selectedClientId) return;
              if (res.data?.success && Array.isArray(res.data?.pages)) {
                setAvailablePages(sanitizeMetaPages(res.data.pages));
              } else {
                setAvailablePages([]);
              }
            }).catch(() => {
              setAvailablePages([]);
            });
          }
        } catch (e) {}

        const hasInstagram = Boolean(ig || directIg || directAcct || directUser || igCookieAcct);
        const hasTikTok = Boolean(tt || directTtToken || directTtAcct || directTtUser || ttCookieAcct);

        const rawTtHandle = hasTikTok
          ? (directTtUser
              ? (directTtUser.startsWith('@') ? directTtUser : `@${directTtUser}`)
              : (tt?.platformAccountId || directTtAcct || ttCookieAcct || undefined))
          : undefined;
        const ttHandleDisplay = rawTtHandle ? formatTikTokHandle(rawTtHandle) : undefined;

        // Self-heal known handle typos (e.g. @kash8432 -> @kash8342) in persistent client storage
        if (hasTikTok && ttHandleDisplay && rawTtHandle && ttHandleDisplay !== rawTtHandle) {
          try {
            const cleanFixed = normalizeTikTokUsername(ttHandleDisplay);
            localStorage.setItem(`koko_active_tt_account_${currentClientId}`, ttHandleDisplay);
            localStorage.setItem(`koko_active_tt_username_${currentClientId}`, cleanFixed);
            document.cookie = `koko_session_tt_account_${encodeURIComponent(currentClientId)}=${encodeURIComponent(ttHandleDisplay)}; path=/; max-age=31536000; SameSite=Lax`;
            if (tt) {
              tt.platformAccountId = ttHandleDisplay;
              localStorage.setItem('koko_connected_social_accounts', JSON.stringify(accounts));
            }
          } catch (e) {}
        }

        const rawIgHandle = hasInstagram
          ? (directUser
              ? (directUser.startsWith('@') ? directUser : `@${directUser}`)
              : (ig?.platformAccountId || directAcct || igCookieAcct || undefined))
          : undefined;
        const igHandleDisplay = rawIgHandle
          ? rawIgHandle.replace(/^@?kokodigitalstudio$/i, '@koko_digital_studio')
          : undefined;

        const effectivePageName = hasInstagram ? (activePageName || ig?.pageName || undefined) : undefined;

        setConnectedPlatforms({
          instagram: hasInstagram,
          tiktok: hasTikTok,
          instagramHandle: igHandleDisplay,
          tiktokHandle: ttHandleDisplay,
          pageName: effectivePageName,
        });

        // Ensure availablePages is populated so ControlBar dropdown is immediately active (strictly scoped for Account Managers)
        if (hasInstagram && isAdmin) {
          try {
            const storedPages = localStorage.getItem(`koko_meta_available_pages_${currentClientId}`);
            let parsedPages: MetaPageItem[] = storedPages ? sanitizeMetaPages(JSON.parse(storedPages)) : [];

            DEFAULT_VERIFIED_PAGES.forEach((vd) => {
              const exists = parsedPages.some(
                (p: any) => p.name.toLowerCase().trim() === vd.name.toLowerCase().trim() || p.id === vd.id
              );
              if (!exists) {
                parsedPages.push(vd);
              }
            });

            // If a custom Instagram account was connected directly, ensure it's in parsedPages and active
            const connectedCleanUser = resolveInstagramUsername(
              igHandleDisplay,
              activePage || undefined,
              effectivePageName
            );
            if (connectedCleanUser) {
              const existingMatch = parsedPages.find(
                (p) =>
                  p.id === activePage ||
                  p.instagramBusinessAccount?.username?.toLowerCase() === connectedCleanUser.toLowerCase()
              );
              if (!existingMatch) {
                const customPageId = activePage || `page_${connectedCleanUser}`;
                const customPageName = effectivePageName || `@${connectedCleanUser}`;
                parsedPages.unshift({
                  id: customPageId,
                  name: customPageName,
                  category: 'Instagram Connected Account',
                  instagramBusinessAccount: {
                    id: `ig_${connectedCleanUser}`,
                    username: connectedCleanUser,
                    name: customPageName,
                  },
                });
                if (!activePage) {
                  setActivePageId(customPageId);
                }
              } else if (!activePage) {
                setActivePageId(existingMatch.id);
              }
            }

            localStorage.setItem(`koko_meta_available_pages_${currentClientId}`, JSON.stringify(parsedPages));
            if (Array.isArray(parsedPages) && parsedPages.length > 0) {
              setAvailablePages(parsedPages);
            }
          } catch (e) {}
        }

        // Fast-path 1: Fetch real Instagram profile & posts directly for connected handle/page
        if (hasInstagram && (igHandleDisplay || activePage || effectivePageName)) {
          const cleanIgUser = resolveInstagramUsername(igHandleDisplay, activePage || undefined, effectivePageName);
          if (cleanIgUser || activePage) {
            axios
              .get(
                `/api/instagram/posts?username=${encodeURIComponent(cleanIgUser)}&pageId=${encodeURIComponent(
                  activePage || ''
                )}&pageName=${encodeURIComponent(effectivePageName || '')}`
              )
              .then((res) => {
                if (currentClientId !== selectedClientId) return;
                if (res.data?.success && (Array.isArray(res.data?.posts) || res.data?.followerCount != null)) {
                  const realIgPosts = sanitizePostsList(res.data.posts || []).map((p: any) => ({
                    ...p,
                    clientId: currentClientId,
                  }));
                  const totalIgViews = realIgPosts.reduce(
                    (sum: number, p: any) => sum + (Number(p.viewsCount) || 0),
                    0
                  );
                  const totalIgEng = realIgPosts.reduce(
                    (sum: number, p: any) =>
                      sum +
                      (Number(p.likesCount) || 0) +
                      (Number(p.commentsCount) || 0) +
                      (Number(p.sharesCount) || 0),
                    0
                  );
                  const realIgEngRate =
                    totalIgViews > 0
                      ? Number(((totalIgEng / totalIgViews) * 100).toFixed(1))
                      : 0;

                  setReport((prev) => {
                    if (prev.clientId && prev.clientId !== currentClientId) return prev;
                    const realFollowers =
                      res.data.followerCount != null
                        ? Number(res.data.followerCount) || 0
                        : Number(prev.igFollowersGrowth) || 0;
                    const currentPosts = sanitizePostsList(prev.posts || []);
                    const prevIgPosts = currentPosts.filter(
                      (p: any) => String(p?.platform || '').toLowerCase() === 'instagram'
                    );
                    if (realIgPosts.length === 0 && prevIgPosts.length > 0) {
                      return prev;
                    }
                    const nonIgPosts = currentPosts.filter(
                      (p: any) =>
                        String(p?.platform || '').toLowerCase() !== 'instagram' ||
                        /^post_\d{10,15}$/.test(String(p?.id || ''))
                    );
                    const merged = [...realIgPosts, ...nonIgPosts];
                    const updatedReport = {
                      ...prev,
                      clientId: currentClientId,
                      posts: merged,
                      igFollowersGrowth: realFollowers,
                      igViews: totalIgViews > 0 ? totalIgViews : Number(prev.igViews) || 0,
                      igEngagementRate:
                        realIgEngRate > 0 ? realIgEngRate : Number(prev.igEngagementRate) || 0,
                    };
                    try {
                      localStorage.setItem(`koko_report_${currentClientId}`, JSON.stringify(updatedReport));
                      localStorage.setItem(`koko_posts_${currentClientId}`, JSON.stringify(merged));
                    } catch (e) {}
                    return updatedReport;
                  });
                }
              })
              .catch(() => {});
          }
        }

        // Fast-path 2: Fetch real TikTok profile posts for the connected handle
        if (hasTikTok && ttHandleDisplay) {
          const cleanTtUser = normalizeTikTokUsername(ttHandleDisplay);
          if (cleanTtUser) {
            axios
              .get(`/api/tiktok/posts?username=${encodeURIComponent(cleanTtUser)}`)
              .then((res) => {
                if (currentClientId !== selectedClientId) return;
                if (res.data?.success && Array.isArray(res.data?.posts)) {
                  const realTtPosts = sanitizePostsList(res.data.posts).map((p: any) => ({
                    ...p,
                    clientId: currentClientId,
                  }));
                  const totalTtViews = realTtPosts.reduce(
                    (sum: number, p: any) => sum + (Number(p.viewsCount) || 0),
                    0
                  );
                  const totalTtEng = realTtPosts.reduce(
                    (sum: number, p: any) =>
                      sum +
                      (Number(p.likesCount) || 0) +
                      (Number(p.commentsCount) || 0) +
                      (Number(p.sharesCount) || 0),
                    0
                  );
                  const realTtEngRate =
                    totalTtViews > 0
                      ? Number(((totalTtEng / totalTtViews) * 100).toFixed(1))
                      : 0;

                  setReport((prev) => {
                    if (prev.clientId && prev.clientId !== currentClientId) return prev;
                    const realFollowers =
                      res.data.followerCount != null
                        ? Number(res.data.followerCount) || 0
                        : Number(prev.ttFollowersGrowth) || 0;
                    const currentPosts = sanitizePostsList(prev.posts || []);
                    const nonTtPosts = currentPosts.filter(
                      (p: any) =>
                        String(p?.platform || '').toLowerCase() !== 'tiktok' ||
                        /^post_\d{10,15}$/.test(String(p?.id || ''))
                    );
                    const merged = [...realTtPosts, ...nonTtPosts];
                    const updatedReport = {
                      ...prev,
                      clientId: currentClientId,
                      posts: merged,
                      ttFollowersGrowth: realFollowers,
                      ttViews: totalTtViews,
                      ttEngagementRate: realTtEngRate,
                    };
                    try {
                      localStorage.setItem(`koko_report_${currentClientId}`, JSON.stringify(updatedReport));
                      localStorage.setItem(`koko_posts_${currentClientId}`, JSON.stringify(merged));
                    } catch (e) {}
                    return updatedReport;
                  });
                }
              })
              .catch(() => {});
          }
        }
      } catch (e) {
        console.warn('Error reading connected social accounts:', e);
      }
    }
    loadConnectedState();
  }, [selectedClientId, authLoaded, isAdmin]);

  // 3. Load client list from DB (strictly server-scoped for Account Managers; Admins also merge localStorage)
  useEffect(() => {
    if (!authLoaded) return;

    async function fetchClients() {
      let deletedIds: string[] = ['client-bulungi-town', 'client-safi-bay'];
      try {
        const storedDeleted = localStorage.getItem('koko_deleted_client_ids');
        if (storedDeleted) {
          const parsed = JSON.parse(storedDeleted);
          if (Array.isArray(parsed)) {
            deletedIds = Array.from(new Set([...deletedIds, ...parsed]));
          }
        }
        localStorage.setItem('koko_deleted_client_ids', JSON.stringify(deletedIds));
      } catch (e) {}

      const deletedSet = new Set(deletedIds);

      let base: ClientData[] = [];
      try {
        const res = await axios.get('/api/clients');
        if (res.data && Array.isArray(res.data)) {
          base = res.data.filter((c: ClientData) => !deletedSet.has(c.id));
        }
      } catch (err) {
        console.warn('API fetch clients error:', err);
      }

      // Only Admins merge browser localStorage custom clients or arbitrary URL clientId overrides
      if (isAdmin) {
        try {
          const localCustom = localStorage.getItem('koko_custom_clients');
          if (localCustom) {
            const parsed: ClientData[] = JSON.parse(localCustom);
            const validCustom = parsed.filter((c) => !deletedSet.has(c.id));
            localStorage.setItem('koko_custom_clients', JSON.stringify(validCustom));

            const existingIds = new Set(base.map((c) => c.id));
            const newOnes = validCustom.filter((c) => !existingIds.has(c.id));
            base = [...base, ...newOnes];
          }
        } catch (e) {
          console.warn('localStorage custom clients parse error:', e);
        }

        if (typeof window !== 'undefined') {
          try {
            const params = new URLSearchParams(window.location.search);
            const urlCid = params.get('clientId');
            if (urlCid && !deletedSet.has(urlCid) && !base.some((c) => c.id === urlCid)) {
              base.push({
                id: urlCid,
                name: 'Connected Client',
                logoUrl: '/logos/default.svg',
                createdAt: new Date().toISOString(),
                socialAccounts: [],
              });
            }
          } catch (e) {}
        }
      }

      setClients(base);

      // Select active client ID strictly within the user's allowed clients list
      setSelectedClientId((prev) => {
        if (prev && base.some((c) => c.id === prev)) {
          return prev;
        }
        const saved = typeof window !== 'undefined' ? localStorage.getItem('koko_selected_client_id') : null;
        if (saved && base.some((c) => c.id === saved)) {
          return saved;
        }
        const firstId = base[0]?.id || '';
        if (typeof window !== 'undefined') {
          try {
            if (firstId) {
              localStorage.setItem('koko_selected_client_id', firstId);
              document.cookie = `koko_selected_client_id=${encodeURIComponent(firstId)}; path=/; max-age=31536000; SameSite=Lax`;
            } else {
              localStorage.removeItem('koko_selected_client_id');
            }
          } catch (e) {}
        }
        return firstId;
      });
    }
    fetchClients();
  }, [authLoaded, isAdmin]);

  const isSelectedClientAllowed = Boolean(
    authLoaded && selectedClientId && clients.some((c) => c.id === selectedClientId)
  );

  // 4. Fetch report data when an authorized client or dates change
  useEffect(() => {
    async function fetchReport() {
      if (!isSelectedClientAllowed) {
        setReport(EMPTY_REPORT);
        return;
      }

      const targetClientId = selectedClientId;
      setIsLoading(true);
      try {
        // Read cached report from localStorage first for instant load, scrubbing any legacy mock data
        let cachedReport: any = null;
        let cachedPosts: any[] = [];
        try {
          const storedPostsStr = localStorage.getItem(`koko_posts_${targetClientId}`);
          if (storedPostsStr) {
            const parsedPosts = JSON.parse(storedPostsStr);
            if (Array.isArray(parsedPosts)) {
              cachedPosts = sanitizePostsList(parsedPosts);
              localStorage.setItem(`koko_posts_${targetClientId}`, JSON.stringify(cachedPosts));
            }
          }

          const cached = localStorage.getItem(`koko_report_${targetClientId}`);
          if (cached) {
            const rawParsed = JSON.parse(cached);
            if (rawParsed && (rawParsed.id || rawParsed.igViews != null)) {
              if (cachedPosts.length > 0 && (!rawParsed.posts || rawParsed.posts.length === 0)) {
                rawParsed.posts = cachedPosts;
              }
              const parsed = sanitizeCachedReport(rawParsed);
              cachedReport = { ...parsed, clientId: targetClientId };
              localStorage.setItem(`koko_report_${targetClientId}`, JSON.stringify(cachedReport));
              if (targetClientId === selectedClientId) {
                setReport(cachedReport);
              }
            }
          }
        } catch (e) {}

        const res = await axios.get(`/api/reports?clientId=${targetClientId}&startDate=${startDate}&endDate=${endDate}`);
        if (targetClientId !== selectedClientId) return;

        const rawServerReport = Array.isArray(res.data) ? res.data[0] : res.data;
        const reportData = rawServerReport ? sanitizeCachedReport(rawServerReport) : null;

        // ONLY replace state from server if server returned real data with posts or views > 0
        const hasRealServerData = reportData && (
          (Array.isArray(reportData.posts) && reportData.posts.length > 0) ||
          Number(reportData.igViews) > 0 ||
          Number(reportData.ttViews) > 0
        );

        if (hasRealServerData) {
          const existingPosts = sanitizePostsList(cachedReport?.posts || cachedPosts || []);
          const incomingPosts = sanitizePostsList(reportData.posts || []);
          const incomingIds = new Set(incomingPosts.map((p: any) => p.postId || p.id));
          const mergedPosts = [...incomingPosts, ...existingPosts.filter((p: any) => !incomingIds.has(p.postId || p.id))];
          const finalReport = {
            ...cachedReport,
            ...reportData,
            clientId: targetClientId,
            posts: mergedPosts,
          };
          if (targetClientId === selectedClientId) {
            setReport(finalReport);
          }
          try {
            localStorage.setItem(`koko_report_${targetClientId}`, JSON.stringify(finalReport));
            localStorage.setItem(`koko_posts_${targetClientId}`, JSON.stringify(finalReport.posts));
          } catch (e) {}
        } else if (!cachedReport) {
          if (targetClientId === selectedClientId) {
            setReport((prev) => {
              const prevHasData =
                prev &&
                prev.clientId === targetClientId &&
                ((Array.isArray(prev.posts) && prev.posts.length > 0) ||
                  Number(prev.igViews) > 0 ||
                  Number(prev.ttViews) > 0 ||
                  Number(prev.igFollowersGrowth) > 0 ||
                  Number(prev.ttFollowersGrowth) > 0);
              if (prevHasData) return prev;
              return createEmptyReport(targetClientId);
            });
          }
        }
      } catch (err) {
        console.warn('API fetch report notice:', err);
      } finally {
        setIsLoading(false);
      }
    }
    fetchReport();
  }, [selectedClientId, startDate, endDate, isSelectedClientAllowed]);

  const selectedClient = clients.find((c) => c.id === selectedClientId) ||
    clients[0] || {
      id: selectedClientId || '',
      name: 'Client Workspace',
      logoUrl: '',
      createdAt: '',
      socialAccounts: [],
    };

  const safeReport = useMemo(() => {
    const base = sanitizeCachedReport(report || EMPTY_REPORT);
    const sDate = startDate || base.startDate;
    const eDate = endDate || base.endDate;

    const hasTikTokConnected = Boolean(
      connectedPlatforms.tiktok && connectedPlatforms.tiktokHandle
    );

    const hasInstagramConnected = Boolean(
      connectedPlatforms.instagram &&
        (connectedPlatforms.instagramHandle || connectedPlatforms.pageName)
    );

    // Strictly sanitize posts: zero Unsplash / synthetic portfolio / fake story cadence posts
    let allPosts = sanitizePostsList(Array.isArray(base.posts) ? base.posts : []);

    if (!hasTikTokConnected) {
      allPosts = allPosts.filter((p) => (p.platform || '').toLowerCase() !== 'tiktok');
    }
    if (!hasInstagramConnected) {
      allPosts = allPosts.filter((p) => (p.platform || '').toLowerCase() !== 'instagram');
    }

    const isDateWithinRange = (
      dateInput: string | Date | null | undefined,
      startDateStr: string,
      endDateStr: string
    ) => {
      const dateKey = toUtcDateKey(dateInput);
      if (!dateKey) return false;
      return dateKey >= startDateStr && dateKey <= endDateStr;
    };

    // Filter real posts for current period using canonical UTC date keys (prevents timezone boundary double-counting)
    const currentPeriodPosts = allPosts.filter((p) =>
      isDateWithinRange(p.publishedAt, sDate, eDate)
    );

    const currentIgPosts = currentPeriodPosts.filter(
      (p) => (p.platform || '').toLowerCase() === 'instagram'
    );
    const currentTtPosts = currentPeriodPosts.filter(
      (p) => (p.platform || '').toLowerCase() === 'tiktok'
    );
    const allIgPosts = allPosts.filter(
      (p) => (p.platform || '').toLowerCase() === 'instagram'
    );
    const allTtPosts = allPosts.filter(
      (p) => (p.platform || '').toLowerCase() === 'tiktok'
    );

    // Display current-period posts if published within range; otherwise display the creator's latest real synced posts
    const effectiveIgPosts = hasInstagramConnected
      ? currentIgPosts.length > 0
        ? currentIgPosts
        : allIgPosts
      : [];
    const effectiveTtPosts = hasTikTokConnected
      ? currentTtPosts.length > 0
        ? currentTtPosts
        : allTtPosts
      : [];
    const displayPosts = [...effectiveIgPosts, ...effectiveTtPosts];

    // 1. Instagram KPIs (100% real data, zero fake fallbacks, accurate UTC period-over-period % change)
    const igPeriodViews = currentIgPosts.reduce(
      (sum, p) => sum + (Number(p.viewsCount) || 0),
      0
    );
    const igEffectiveViews = effectiveIgPosts.reduce(
      (sum, p) => sum + (Number(p.viewsCount) || 0),
      0
    );

    let computedIgViews = 0;
    let computedIgFollowers = 0;
    let computedIgEngagementRate = 0;
    let computedIgPctChange = 0;
    let computedIgPctBasis: string | undefined = undefined;

    if (hasInstagramConnected) {
      computedIgViews =
        currentIgPosts.length > 0
          ? igPeriodViews
          : igEffectiveViews > 0
          ? igEffectiveViews
          : Number(base.igViews) || 0;

      computedIgFollowers = Number(base.igFollowersGrowth) || 0;

      if (effectiveIgPosts.length > 0 && computedIgViews > 0) {
        const igEngagements = effectiveIgPosts.reduce(
          (sum, p) =>
            sum +
            (Number(p.likesCount) || 0) +
            (Number(p.commentsCount) || 0) +
            (Number(p.sharesCount) || 0),
          0
        );
        computedIgEngagementRate = Number(
          ((igEngagements / computedIgViews) * 100).toFixed(1)
        );
      } else {
        computedIgEngagementRate = Number(base.igEngagementRate) || 0;
      }

      const igPctResult = computeViewsPctChange(allIgPosts, sDate, eDate);
      if (igPctResult.basis !== 'none') {
        computedIgPctChange = igPctResult.pctChange;
        computedIgPctBasis = igPctResult.basisLabel;
      } else if (base.igViewsPctChange && Number(base.igViewsPctChange) !== 0) {
        computedIgPctChange = Number(base.igViewsPctChange);
        computedIgPctBasis = base.igViewsPctBasis;
      } else {
        computedIgPctChange = 0;
        computedIgPctBasis = igPctResult.basisLabel;
      }
    }

    // 2. TikTok KPIs (100% real data, zero fake fallbacks, accurate UTC period-over-period % change)
    const ttPeriodViews = currentTtPosts.reduce(
      (sum, p) => sum + (Number(p.viewsCount) || 0),
      0
    );
    const ttEffectiveViews = effectiveTtPosts.reduce(
      (sum, p) => sum + (Number(p.viewsCount) || 0),
      0
    );

    let computedTtViews = 0;
    let computedTtFollowers = 0;
    let computedTtEngagementRate = 0;
    let computedTtPctChange = 0;
    let computedTtPctBasis: string | undefined = undefined;

    if (hasTikTokConnected) {
      computedTtViews =
        currentTtPosts.length > 0
          ? ttPeriodViews
          : ttEffectiveViews > 0
          ? ttEffectiveViews
          : Number(base.ttViews) || 0;

      computedTtFollowers = Number(base.ttFollowersGrowth) || 0;

      if (effectiveTtPosts.length > 0 && computedTtViews > 0) {
        const ttEngagements = effectiveTtPosts.reduce(
          (sum, p) =>
            sum +
            (Number(p.likesCount) || 0) +
            (Number(p.commentsCount) || 0) +
            (Number(p.sharesCount) || 0),
          0
        );
        computedTtEngagementRate = Number(
          ((ttEngagements / computedTtViews) * 100).toFixed(1)
        );
      } else {
        computedTtEngagementRate = Number(base.ttEngagementRate) || 0;
      }

      const ttPctResult = computeViewsPctChange(allTtPosts, sDate, eDate);
      if (ttPctResult.basis !== 'none') {
        computedTtPctChange = ttPctResult.pctChange;
        computedTtPctBasis = ttPctResult.basisLabel;
      } else if (base.ttViewsPctChange && Number(base.ttViewsPctChange) !== 0) {
        computedTtPctChange = Number(base.ttViewsPctChange);
        computedTtPctBasis = base.ttViewsPctBasis;
      } else {
        computedTtPctChange = 0;
        computedTtPctBasis = ttPctResult.basisLabel;
      }
    }

    return {
      ...base,
      clientId: selectedClientId,
      startDate: sDate,
      endDate: eDate,
      posts: displayPosts,
      allPosts,
      currentPeriodPosts,
      hasPeriodPosts: currentPeriodPosts.length > 0,
      igViews: computedIgViews,
      igFollowersGrowth: computedIgFollowers,
      igEngagementRate: computedIgEngagementRate,
      igViewsPctChange: computedIgPctChange,
      igViewsPctBasis: computedIgPctBasis,
      ttViews: computedTtViews,
      ttFollowersGrowth: computedTtFollowers,
      ttEngagementRate: computedTtEngagementRate,
      ttViewsPctChange: computedTtPctChange,
      ttViewsPctBasis: computedTtPctBasis,
    };
  }, [report, startDate, endDate, connectedPlatforms, selectedClientId]);

  // Handle dynamic social media API sync
  const handleLiveSync = async (
    targetPageOverride?: string | unknown,
    targetAccountOverride?: string,
    targetPageNameOverride?: string
  ) => {
    if (!selectedClientId) return;
    const targetSyncClientId = selectedClientId;
    setIsSyncing(true);
    try {
      let igToken = '';
      let igAccountId = targetAccountOverride || '';
      let ttToken = '';
      let ttAccountId = '';
      const cleanPageOverride =
        typeof targetPageOverride === 'string' ? targetPageOverride : undefined;
      let pageId =
        cleanPageOverride ||
        (typeof activePageId === 'string' ? activePageId : '') ||
        '';
      let pageName = targetPageNameOverride || connectedPlatforms.pageName || '';
      try {
        const stored = localStorage.getItem('koko_connected_social_accounts');
        if (stored) {
          const accounts: any[] = JSON.parse(stored);
          const ig = accounts.find(
            (a) => a.clientId === targetSyncClientId && a.platform === 'instagram'
          );
          if (ig) {
            igToken = ig.accessToken;
            if (!igAccountId) igAccountId = ig.platformAccountId;
            if (!pageId && ig.pageId) pageId = ig.pageId;
            if (!pageName && ig.pageName) pageName = ig.pageName;
          }
          const tt = accounts.find(
            (a) => a.clientId === targetSyncClientId && a.platform === 'tiktok'
          );
          if (tt) {
            ttToken = tt.accessToken;
            ttAccountId = tt.platformAccountId;
          }
        }
      } catch (e) {}

      try {
        if (!igToken) {
          igToken = localStorage.getItem(`koko_active_ig_token_${targetSyncClientId}`) || '';
        }
        if (!igAccountId) {
          const storedUsername = localStorage.getItem(
            `koko_active_ig_username_${targetSyncClientId}`
          );
          igAccountId = storedUsername
            ? `@${storedUsername.replace(/^@/, '')}`
            : localStorage.getItem(`koko_active_ig_account_${targetSyncClientId}`) ||
              connectedPlatforms.instagramHandle ||
              '';
        }
        if (!pageId) {
          pageId = localStorage.getItem(`koko_active_page_id_${targetSyncClientId}`) || '';
        }
        if (!pageName) {
          pageName = localStorage.getItem(`koko_active_page_name_${targetSyncClientId}`) || '';
        }
      } catch (e) {}

      if (igAccountId) {
        igAccountId = igAccountId.replace(
          /^@?kokodigitalstudio$/i,
          '@koko_digital_studio'
        );
      }

      if (!ttAccountId && connectedPlatforms.tiktok) {
        try {
          ttAccountId =
            localStorage.getItem(`koko_active_tt_account_${targetSyncClientId}`) ||
            localStorage.getItem(`koko_active_tt_username_${targetSyncClientId}`) ||
            connectedPlatforms.tiktokHandle ||
            '';
          if (!ttToken) {
            ttToken =
              localStorage.getItem(`koko_active_tt_token_${targetSyncClientId}`) ||
              (ttAccountId ? 'tt_direct_token' : '');
          }
        } catch (e) {}
      }

      if (ttAccountId) {
        ttAccountId = formatTikTokHandle(ttAccountId);
      }

      const existingManualPosts = sanitizePostsList(report?.posts || []).filter((p) =>
        /^post_\d{10,15}$/.test(String(p?.id || ''))
      );

      const res = await axios.post('/api/sync', {
        clientId: targetSyncClientId,
        startDate,
        endDate,
        accessToken: igToken,
        platformAccountId: igAccountId,
        tiktokAccessToken: ttToken,
        tiktokPlatformAccountId: ttAccountId,
        pageId,
        pageName,
        existingPosts: existingManualPosts,
      });

      if (targetSyncClientId !== selectedClientId) return;

      const updatedReport = res.data?.report || (res.data?.id ? res.data : null);
      if (updatedReport) {
        setReport((prev) => {
          if (prev.clientId && prev.clientId !== targetSyncClientId) return prev;
          const cleanPrevPosts = sanitizePostsList(prev.posts || []);
          const newPosts = sanitizePostsList(updatedReport.posts || []);
          const isManual = (p: any) => /^post_\d{10,15}$/.test(String(p?.id || ''));

          const newIgPosts = newPosts.filter(
            (p: any) => String(p?.platform || '').toLowerCase() === 'instagram'
          );
          const newTtPosts = newPosts.filter(
            (p: any) => String(p?.platform || '').toLowerCase() === 'tiktok'
          );
          const prevIgPosts = cleanPrevPosts.filter(
            (p: any) => String(p?.platform || '').toLowerCase() === 'instagram'
          );
          const prevTtPosts = cleanPrevPosts.filter(
            (p: any) => String(p?.platform || '').toLowerCase() === 'tiktok'
          );

          const hasNewIgData =
            newIgPosts.length > 0 || Number(updatedReport.igFollowersGrowth) > 0;
          const hasNewTtData =
            newTtPosts.length > 0 || Number(updatedReport.ttFollowersGrowth) > 0;

          const effectiveIgPosts =
            newIgPosts.length > 0
              ? [
                  ...newIgPosts,
                  ...prevIgPosts.filter(
                    (p: any) =>
                      isManual(p) &&
                      !newIgPosts.some((np: any) => (np.postId || np.id) === (p.postId || p.id))
                  ),
                ]
              : prevIgPosts;

          const effectiveTtPosts =
            newTtPosts.length > 0
              ? [
                  ...newTtPosts,
                  ...prevTtPosts.filter(
                    (p: any) =>
                      isManual(p) &&
                      !newTtPosts.some((np: any) => (np.postId || np.id) === (p.postId || p.id))
                  ),
                ]
              : prevTtPosts;

          const finalPosts = [...effectiveIgPosts, ...effectiveTtPosts];

          const mergedReport = {
            ...prev,
            ...updatedReport,
            clientId: targetSyncClientId,
            posts: finalPosts,
            igFollowersGrowth: hasNewIgData
              ? Number(updatedReport.igFollowersGrowth) || 0
              : Number(prev.igFollowersGrowth) || 0,
            igViews: hasNewIgData
              ? Number(updatedReport.igViews) || 0
              : Number(prev.igViews) || 0,
            igEngagementRate: hasNewIgData
              ? Number(updatedReport.igEngagementRate) || 0
              : Number(prev.igEngagementRate) || 0,
            igViewsPctChange: hasNewIgData
              ? Number(updatedReport.igViewsPctChange) || 0
              : Number(prev.igViewsPctChange) || 0,
            ttFollowersGrowth: hasNewTtData
              ? Number(updatedReport.ttFollowersGrowth) || 0
              : Number(prev.ttFollowersGrowth) || 0,
            ttViews: hasNewTtData
              ? Number(updatedReport.ttViews) || 0
              : Number(prev.ttViews) || 0,
            ttEngagementRate: hasNewTtData
              ? Number(updatedReport.ttEngagementRate) || 0
              : Number(prev.ttEngagementRate) || 0,
            ttViewsPctChange: hasNewTtData
              ? Number(updatedReport.ttViewsPctChange) || 0
              : Number(prev.ttViewsPctChange) || 0,
          };
          try {
            localStorage.setItem(
              `koko_report_${targetSyncClientId}`,
              JSON.stringify(mergedReport)
            );
            localStorage.setItem(
              `koko_posts_${targetSyncClientId}`,
              JSON.stringify(finalPosts)
            );
          } catch (e) {}
          return mergedReport;
        });
      }
    } catch (err) {
      console.error('Error during social API sync:', err);
    } finally {
      setIsSyncing(false);
    }
  };

  // Select which Page to get analytics from directly on Dashboard
  const handleSelectPage = async (page: MetaPageItem) => {
    if (!selectedClientId) return;
    const rawUsername = page.instagramBusinessAccount?.username;
    const instagramUsername =
      rawUsername === 'kokodigitalstudio' ? 'koko_digital_studio' : rawUsername;
    const instagramId = page.instagramBusinessAccount?.id;
    const displayAcct = instagramUsername
      ? `@${instagramUsername}`
      : instagramId || page.name;

    setActivePageId(page.id);
    setConnectedPlatforms((prev) => ({
      ...prev,
      instagram: true,
      instagramHandle: displayAcct,
      pageName: page.name,
    }));

    // Immediately clear previous page's automated Instagram posts & metrics while fetching the newly selected page
    setReport((prev) => {
      const keptPosts = sanitizePostsList(prev.posts || []).filter(
        (p) =>
          String(p.platform || '').toLowerCase() !== 'instagram' ||
          /^post_\d{10,15}$/.test(String(p.id || ''))
      );
      return {
        ...prev,
        posts: keptPosts,
        igViews: 0,
        igFollowersGrowth: 0,
        igEngagementRate: 0,
        igViewsPctChange: 0,
      };
    });

    try {
      localStorage.setItem(`koko_active_page_id_${selectedClientId}`, page.id);
      localStorage.setItem(`koko_active_page_name_${selectedClientId}`, page.name);
      localStorage.setItem(`koko_active_ig_account_${selectedClientId}`, displayAcct);
      if (instagramUsername) {
        localStorage.setItem(
          `koko_active_ig_username_${selectedClientId}`,
          instagramUsername
        );
      }
      if (page.access_token) {
        localStorage.setItem(
          `koko_active_ig_token_${selectedClientId}`,
          page.access_token
        );
      }

      const stored = localStorage.getItem('koko_connected_social_accounts');
      const list = stored ? JSON.parse(stored) : [];
      const updated = list.filter(
        (a: any) => !(a.clientId === selectedClientId && a.platform === 'instagram')
      );
      updated.push({
        id: `sa_${selectedClientId}_instagram`,
        clientId: selectedClientId,
        platform: 'instagram',
        platformAccountId: displayAcct,
        accessToken:
          page.access_token ||
          localStorage.getItem(`koko_active_ig_token_${selectedClientId}`) ||
          'active_token',
        pageId: page.id,
        pageName: page.name,
        tokenExpiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
      });
      localStorage.setItem('koko_connected_social_accounts', JSON.stringify(updated));
    } catch (e) {}

    const targetClientId = selectedClientId;

    // Persist to backend in background without delaying live sync
    axios
      .post('/api/social-accounts/meta-pages', {
        clientId: targetClientId,
        pageId: page.id,
        pageName: page.name,
        pageAccessToken: page.access_token,
        instagramId,
        instagramUsername,
      })
      .catch(() => {});

    // Fast-path: immediately fetch real Instagram profile & posts for newly selected page
    const cleanIgUser = resolveInstagramUsername(instagramUsername || displayAcct, page.id, page.name);
    if (cleanIgUser || page.id) {
      axios
        .get(
          `/api/instagram/posts?username=${encodeURIComponent(cleanIgUser)}&pageId=${encodeURIComponent(
            page.id
          )}&pageName=${encodeURIComponent(page.name)}`
        )
        .then((res) => {
          if (targetClientId !== selectedClientId) return;
          if (res.data?.success && (Array.isArray(res.data?.posts) || res.data?.followerCount != null)) {
            const realIgPosts = sanitizePostsList(res.data.posts || []).map((p: any) => ({
              ...p,
              clientId: targetClientId,
            }));
            const totalIgViews = realIgPosts.reduce(
              (sum: number, p: any) => sum + (Number(p.viewsCount) || 0),
              0
            );
            const totalIgEng = realIgPosts.reduce(
              (sum: number, p: any) =>
                sum +
                (Number(p.likesCount) || 0) +
                (Number(p.commentsCount) || 0) +
                (Number(p.sharesCount) || 0),
              0
            );
            const realIgEngRate =
              totalIgViews > 0 ? Number(((totalIgEng / totalIgViews) * 100).toFixed(1)) : 0;

            setReport((prev) => {
              if (prev.clientId && prev.clientId !== targetClientId) return prev;
              const currentPosts = sanitizePostsList(prev.posts || []);
              const prevIgPosts = currentPosts.filter(
                (p: any) => String(p?.platform || '').toLowerCase() === 'instagram'
              );
              if (realIgPosts.length === 0 && prevIgPosts.length > 0) return prev;
              const nonIgPosts = currentPosts.filter(
                (p: any) =>
                  String(p?.platform || '').toLowerCase() !== 'instagram' ||
                  /^post_\d{10,15}$/.test(String(p?.id || ''))
              );
              const merged = [...realIgPosts, ...nonIgPosts];
              const updatedReport = {
                ...prev,
                clientId: targetClientId,
                posts: merged,
                igFollowersGrowth:
                  res.data.followerCount != null
                    ? Number(res.data.followerCount) || 0
                    : Number(prev.igFollowersGrowth) || 0,
                igViews: totalIgViews > 0 ? totalIgViews : Number(prev.igViews) || 0,
                igEngagementRate:
                  realIgEngRate > 0 ? realIgEngRate : Number(prev.igEngagementRate) || 0,
              };
              try {
                localStorage.setItem(`koko_report_${targetClientId}`, JSON.stringify(updatedReport));
                localStorage.setItem(`koko_posts_${targetClientId}`, JSON.stringify(merged));
              } catch (e) {}
              return updatedReport;
            });
          }
        })
        .catch(() => {});
    }

    // Trigger immediate full sync (Graph API + insights) for the exact newly selected page and handle
    handleLiveSync(page.id, displayAcct, page.name);
  };

  // Auto-sync live metrics whenever connected platforms, handles, active client, or date range changes
  useEffect(() => {
    if ((connectedPlatforms.instagram || connectedPlatforms.tiktok) && selectedClientId) {
      const timer = setTimeout(() => {
        handleLiveSync();
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [
    selectedClientId,
    startDate,
    endDate,
    connectedPlatforms.instagram,
    connectedPlatforms.tiktok,
    connectedPlatforms.instagramHandle,
    connectedPlatforms.tiktokHandle,
  ]);

  // Save Strategy updates (Goals, Insights, Next Steps)
  const handleSaveStrategy = async (goals: string[], insights: string[], nextSteps: string[]) => {
    const targetReportId =
      safeReport.id && safeReport.id !== 'report-empty'
        ? safeReport.id
        : `report-${selectedClientId}`;
    try {
      await axios.put(`/api/report-details/${targetReportId}`, {
        clientId: selectedClientId,
        goals,
        insights,
        nextSteps,
      });
      setReport((prev) => ({
        ...prev,
        id: targetReportId,
        goals,
        insights,
        nextSteps,
      }));
    } catch (err) {
      console.warn('Strategy save DB call fallback to local state:', err);
      setReport((prev) => ({
        ...prev,
        id: targetReportId,
        goals,
        insights,
        nextSteps,
      }));
    }
  };

  // Update real posts list (persists to localStorage and DB, preserving posts in other date ranges)
  const handleUpdatePosts = async (updatedCurrentRangePosts: any[]) => {
    // Preserve any posts that belonged to other date ranges
    const otherRangePosts = (report.posts || []).filter((p) => {
      if (!p.publishedAt) return false;
      const pDate = new Date(p.publishedAt);
      if (isNaN(pDate.getTime())) return false;
      const pDateStr = pDate.toISOString().split('T')[0];
      return pDateStr < startDate || pDateStr > endDate;
    });

    const mergedPosts = [...updatedCurrentRangePosts, ...otherRangePosts];
    const targetReportId =
      safeReport.id && safeReport.id !== 'report-empty'
        ? safeReport.id
        : `report-${selectedClientId}`;
    const updatedReport = {
      ...report,
      id: targetReportId,
      clientId: selectedClientId,
      startDate,
      endDate,
      posts: mergedPosts,
    };
    setReport(updatedReport);
    try {
      localStorage.setItem(`koko_report_${selectedClientId}`, JSON.stringify(updatedReport));
      localStorage.setItem(`koko_posts_${selectedClientId}`, JSON.stringify(mergedPosts));
    } catch (e) {}

    try {
      await axios.put(`/api/report-details/${targetReportId}`, {
        clientId: selectedClientId,
        posts: mergedPosts,
      });
    } catch (err) {
      console.warn('API update posts notice:', err);
    }
  };

  const handlePrintPdf = async () => {
    setActiveTab('pdf-preview');

    // Preload top post thumbnail images so they are fully loaded before print dialog renders
    const postsToPreload: ContentPostData[] = (safeReport.posts || []).slice(0, 6);
    const preloadPromises = postsToPreload.map((p: ContentPostData) => {
      if (!p.thumbnailUrl) return Promise.resolve(true);
      const proxied = p.thumbnailUrl.startsWith('http')
        ? `/api/image-proxy?url=${encodeURIComponent(p.thumbnailUrl)}`
        : p.thumbnailUrl;

      return new Promise((resolve) => {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = proxied;
        setTimeout(() => resolve(false), 1500);
      });
    });

    try {
      await Promise.all(preloadPromises);
    } catch {}

    setTimeout(() => {
      window.print();
    }, 450);
  };

  // Filter selectable pages strictly based on Account Manager assignments (never fall back to all pages)
  const roleFilteredPages = useMemo(() => {
    if (!authLoaded) return [];
    if (isAdmin || allowedScopeSet.has('*')) {
      return availablePages;
    }
    if (allowedScopeSet.size === 0) {
      return [];
    }
    return availablePages.filter((p) => {
      const pid = String(p.id || '').toLowerCase().trim();
      const pname = String(p.name || '').toLowerCase().trim();
      const igId = String(p.instagramBusinessAccount?.id || '').toLowerCase().trim();
      const igUser = String(p.instagramBusinessAccount?.username || '')
        .toLowerCase()
        .replace(/^@/, '')
        .trim();
      return (
        allowedScopeSet.has(pid) ||
        allowedScopeSet.has(pname) ||
        (igId && allowedScopeSet.has(igId)) ||
        (igUser && allowedScopeSet.has(igUser))
      );
    });
  }, [availablePages, authLoaded, isAdmin, allowedScopeSet]);

  // Automatically switch Account Manager to an assigned page ONLY if the current pageId is outside their allowed scope
  useEffect(() => {
    if (!authLoaded || isAdmin || !currentUser || roleFilteredPages.length === 0) return;
    const cleanActive = String(activePageId || '').toLowerCase().trim();
    const currentIsAllowed =
      roleFilteredPages.some((p) => p.id === activePageId) ||
      (Boolean(cleanActive) && allowedScopeSet.has(cleanActive));
    if (!currentIsAllowed) {
      handleSelectPage(roleFilteredPages[0]);
    }
  }, [authLoaded, isAdmin, currentUser, roleFilteredPages, activePageId, allowedScopeSet]);

  const [isUpdatingReview, setIsUpdatingReview] = useState(false);
  const [approvalQueue, setApprovalQueue] = useState<ApprovalQueueItem[]>([]);

  const fetchApprovalQueue = async () => {
    if (!isAdmin) return;
    try {
      const res = await axios.get('/api/reports?summary=all');
      if (res.data?.success && Array.isArray(res.data?.reports)) {
        const items: ApprovalQueueItem[] = res.data.reports.map((r: any) => ({
          id: r.id,
          clientId: r.clientId,
          clientName:
            r.client?.name ||
            clients.find((c) => c.id === r.clientId)?.name ||
            r.clientId,
          reviewStatus: r.reviewStatus || 'DRAFT',
          submittedBy: r.submittedBy || null,
          submittedAt: r.submittedAt || null,
          reviewedBy: r.reviewedBy || null,
        }));
        setApprovalQueue(items);
      }
    } catch {}
  };

  useEffect(() => {
    if (isAdmin && currentUser) {
      fetchApprovalQueue();
    }
  }, [isAdmin, currentUser, clients.length]);

  const handleReviewAction = async (
    action: 'SUBMIT' | 'APPROVE' | 'REQUEST_REVISION' | 'REOPEN_DRAFT',
    notes?: string,
    overrideCommentary?: { goals: string[]; insights: string[]; nextSteps: string[] }
  ) => {
    if (!selectedClientId) return;
    setIsUpdatingReview(true);
    const targetReportId =
      safeReport.id && safeReport.id !== 'report-empty'
        ? safeReport.id
        : `report-${selectedClientId}`;
    try {
      const res = await axios.post(`/api/report-details/${targetReportId}/review`, {
        clientId: selectedClientId,
        action,
        reviewNotes: notes,
        startDate,
        endDate,
        ...(overrideCommentary || {}),
      });

      if (res.data?.success && res.data?.report) {
        const updated = res.data.report;
        setReport((prev) => {
          const merged = {
            ...prev,
            id: targetReportId,
            ...(overrideCommentary || {}),
            reviewStatus: updated.reviewStatus,
            submittedBy: updated.submittedBy,
            submittedAt: updated.submittedAt,
            reviewedBy: updated.reviewedBy,
            reviewedAt: updated.reviewedAt,
            reviewNotes: updated.reviewNotes,
          };
          try {
            localStorage.setItem(`koko_report_${selectedClientId}`, JSON.stringify(merged));
          } catch {}
          return merged;
        });
        if (isAdmin) {
          fetchApprovalQueue();
        }
      }
    } catch (err: any) {
      alert(err.response?.data?.error || 'Could not update report review status.');
    } finally {
      setIsUpdatingReview(false);
    }
  };

  const handleSaveAndSubmitReview = async (
    goals: string[],
    insights: string[],
    nextSteps: string[]
  ) => {
    await handleSaveStrategy(goals, insights, nextSteps);
    await handleReviewAction('SUBMIT', undefined, { goals, insights, nextSteps });
  };

  const handleSaveAndPreviewStrategy = async (
    goals: string[],
    insights: string[],
    nextSteps: string[]
  ) => {
    await handleSaveStrategy(goals, insights, nextSteps);
    setActiveTab('pdf-preview');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const formatData = getFormatDistribution(safeReport.posts || []);
  const formatComparisonData = getFormatComparison(safeReport.posts || []);
  const igFormatData = getFormatDistributionByPlatform(safeReport.posts || [], 'instagram');
  const ttFormatData = getFormatDistributionByPlatform(safeReport.posts || [], 'tiktok');

  const distributionData = getPlatformDistribution(safeReport.posts || []);
  const igDistributionData = getPlatformFormatDistribution(safeReport.posts || [], 'instagram');
  const ttDistributionData = getPlatformFormatDistribution(safeReport.posts || [], 'tiktok');

  return (
    <ErrorBoundary fallbackTitle="Client Analytics Overview">
      <div>
        {/* Control Navigation Bar */}
        <div className="no-print">
          <ControlBar
            clients={clients}
            selectedClientId={selectedClientId}
            onSelectClient={handleSelectClient}
            startDate={startDate}
            endDate={endDate}
            onDateChange={(start, end) => {
              setStartDate(start);
              setEndDate(end);
            }}
            onSync={() => handleLiveSync()}
            isSyncing={isSyncing}
            onPrintPdf={handlePrintPdf}
            connectedPlatforms={connectedPlatforms}
            availablePages={roleFilteredPages}
            activePageId={activePageId}
            onSelectPage={handleSelectPage}
            isAdmin={isAdmin}
          />

          {/* Mode Switcher Tabs */}
          <div className="flex items-center justify-between mb-6 border-b border-gray-200 pb-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab('dashboard')}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                  activeTab === 'dashboard'
                    ? 'bg-black text-white shadow-xs'
                    : 'bg-white text-gray-700 hover:bg-gray-100 border border-gray-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Interactive Analytics Dashboard
              </button>
              <button
                onClick={() => setActiveTab('pdf-preview')}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                  activeTab === 'pdf-preview'
                    ? 'bg-black text-white shadow-xs'
                    : 'bg-white text-gray-700 hover:bg-gray-100 border border-gray-200'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                A4 Printable Report Preview
              </button>
            </div>

            {clients.length > 0 && selectedClient && (
              <div className="hidden sm:flex items-center gap-2 text-xs text-gray-500 font-medium">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Showing data for <span className="font-bold text-gray-800">{selectedClient.name}</span>
              </div>
            )}
          </div>
        </div>

        {/* DASHBOARD VIEW */}
        {activeTab === 'dashboard' && (
          <div className="no-print space-y-6">
            {!authLoaded ? (
              <div className="bg-white border border-gray-200 rounded-3xl p-10 text-center shadow-sm max-w-2xl mx-auto my-8">
                <p className="text-xs font-semibold text-gray-500">Loading your assigned client workspaces...</p>
              </div>
            ) : clients.length === 0 ? (
              <div className="bg-white border border-gray-200 rounded-3xl p-10 sm:p-12 text-center shadow-sm max-w-2xl mx-auto my-8">
                <div className="w-16 h-16 bg-neutral-100 rounded-2xl flex items-center justify-center mx-auto mb-5 text-gray-800">
                  <AlertCircle className="w-8 h-8 text-neutral-500" />
                </div>
                <h3 className="text-xl sm:text-2xl font-bold text-gray-900 font-heading mb-2">
                  {isAdmin ? 'No Client Accounts Found' : 'No Client Accounts Assigned Yet'}
                </h3>
                <p className="text-xs sm:text-sm text-gray-500 leading-relaxed max-w-md mx-auto mb-6">
                  {isAdmin
                    ? 'Create your first client account in Settings to connect real Instagram and TikTok profiles and generate live analytics reports.'
                    : 'Your Account Manager profile currently has no client accounts assigned. Ask Management to assign your client workspaces in OAuth & Team Admin.'}
                </p>
                {isAdmin && (
                  <Link
                    href="/settings"
                    className="inline-flex items-center gap-2 px-6 py-3 bg-black hover:bg-neutral-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer active:scale-98"
                  >
                    <Plus className="w-4 h-4" />
                    Add Client Account in Settings
                  </Link>
                )}
              </div>
            ) : (
              <>
                {/* Report Review & Approval Status Banner */}
                <ReportReviewBanner
                  clientName={selectedClient.name}
                  reviewStatus={safeReport.reviewStatus || 'DRAFT'}
                  submittedBy={safeReport.submittedBy}
                  submittedAt={safeReport.submittedAt}
                  reviewedBy={safeReport.reviewedBy}
                  reviewedAt={safeReport.reviewedAt}
                  reviewNotes={safeReport.reviewNotes}
                  isAdmin={isAdmin}
                  isUpdating={isUpdatingReview}
                  onAction={(action, notes) => handleReviewAction(action, notes)}
                  approvalQueue={approvalQueue}
                  onSelectClientFromQueue={handleSelectClient}
                />

                {/* KPI Metrics Grid */}
                <KPIGrid report={safeReport} />

                {/* Charts Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* CONTENT FORMAT CARD */}
                  <div className={`bg-white border rounded-2xl p-6 shadow-sm flex flex-col justify-between transition-colors ${
                    formatTab === 'instagram'
                      ? 'border-pink-200/80 shadow-pink-500/5'
                      : formatTab === 'tiktok'
                      ? 'border-zinc-300 shadow-zinc-900/5'
                      : 'border-gray-200'
                  }`}>
                    <div>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full ${
                              formatTab === 'instagram'
                                ? 'bg-gradient-to-tr from-amber-400 via-rose-500 to-purple-600'
                                : formatTab === 'tiktok'
                                ? 'bg-[#010101]'
                                : 'bg-gray-800'
                            }`} />
                            <h3 className="text-sm font-bold tracking-wider text-gray-900 uppercase font-heading">
                              CONTENT FORMAT
                            </h3>
                            {formatTab === 'instagram' ? (
                              <span className="text-[10px] text-[#e1306c] font-black bg-pink-50 px-2 py-0.5 rounded-full border border-pink-200">
                                INSTAGRAM
                              </span>
                            ) : formatTab === 'tiktok' ? (
                              <span className="text-[10px] text-zinc-900 font-black bg-zinc-100 px-2 py-0.5 rounded-full border border-zinc-300">
                                TIKTOK
                              </span>
                            ) : null}
                            {!safeReport.hasPeriodPosts && (safeReport.posts || []).length > 0 && (
                              <span className="text-[10px] text-gray-500 font-semibold bg-gray-100 px-2 py-0.5 rounded-full border border-gray-200">
                                All-Time
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {formatTab === 'comparison'
                              ? 'Side-by-side Instagram & TikTok format breakdown'
                              : formatTab === 'instagram'
                              ? 'Instagram formats (Videos, Images, Graphics, Stories)'
                              : 'TikTok formats (Videos, Photos, Stories)'}
                          </p>
                        </div>

                        {/* Segmented Controls for Platform Selection */}
                        <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-xl self-start sm:self-auto">
                          <button
                            onClick={() => setFormatTab('comparison')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                              formatTab === 'comparison'
                                ? 'bg-white text-gray-900 shadow-xs'
                                : 'text-gray-500 hover:text-gray-800'
                            }`}
                          >
                            Both
                          </button>
                          <button
                            onClick={() => setFormatTab('instagram')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                              formatTab === 'instagram'
                                ? 'bg-[#e1306c] text-white shadow-xs'
                                : 'text-gray-500 hover:text-[#e1306c]'
                            }`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-white/80" />
                            Instagram
                          </button>
                          <button
                            onClick={() => setFormatTab('tiktok')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                              formatTab === 'tiktok'
                                ? 'bg-black text-white shadow-xs'
                                : 'text-gray-500 hover:text-black'
                            }`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#fe2c55]" />
                            TikTok
                          </button>
                        </div>
                      </div>

                      {formatTab === 'comparison' ? (
                        <FormatBarChart comparisonData={formatComparisonData} />
                      ) : formatTab === 'instagram' ? (
                        <FormatBarChart data={igFormatData} platform="instagram" />
                      ) : (
                        <FormatBarChart data={ttFormatData} platform="tiktok" />
                      )}
                    </div>
                  </div>

                  {/* CONTENT DISTRIBUTION CARD */}
                  <div className={`bg-white border rounded-2xl p-6 shadow-sm flex flex-col justify-between transition-colors ${
                    distributionTab === 'instagram'
                      ? 'border-pink-200/80 shadow-pink-500/5'
                      : distributionTab === 'tiktok'
                      ? 'border-zinc-300 shadow-zinc-900/5'
                      : 'border-gray-200'
                  }`}>
                    <div>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full ${
                              distributionTab === 'instagram'
                                ? 'bg-gradient-to-tr from-amber-400 via-rose-500 to-purple-600'
                                : distributionTab === 'tiktok'
                                ? 'bg-[#010101]'
                                : 'bg-gray-800'
                            }`} />
                            <h3 className="text-sm font-bold tracking-wider text-gray-900 uppercase font-heading">
                              CONTENT DISTRIBUTION
                            </h3>
                            {distributionTab === 'instagram' ? (
                              <span className="text-[10px] text-[#e1306c] font-black bg-pink-50 px-2 py-0.5 rounded-full border border-pink-200">
                                INSTAGRAM
                              </span>
                            ) : distributionTab === 'tiktok' ? (
                              <span className="text-[10px] text-zinc-900 font-black bg-zinc-100 px-2 py-0.5 rounded-full border border-zinc-300">
                                TIKTOK
                              </span>
                            ) : null}
                            {!safeReport.hasPeriodPosts && (safeReport.posts || []).length > 0 && (
                              <span className="text-[10px] text-gray-500 font-semibold bg-gray-100 px-2 py-0.5 rounded-full border border-gray-200">
                                All-Time
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {distributionTab === 'split'
                              ? 'Channel share breakdown (Instagram vs TikTok)'
                              : distributionTab === 'instagram'
                              ? 'Instagram format share & percentage breakdown'
                              : 'TikTok format share & percentage breakdown'}
                          </p>
                        </div>

                        {/* Segmented Controls for Distribution Selection */}
                        <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-xl self-start sm:self-auto">
                          <button
                            onClick={() => setDistributionTab('split')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                              distributionTab === 'split'
                                ? 'bg-white text-gray-900 shadow-xs'
                                : 'text-gray-500 hover:text-gray-800'
                            }`}
                          >
                            Channels
                          </button>
                          <button
                            onClick={() => setDistributionTab('instagram')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                              distributionTab === 'instagram'
                                ? 'bg-[#e1306c] text-white shadow-xs'
                                : 'text-gray-500 hover:text-[#e1306c]'
                            }`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-white/80" />
                            Instagram
                          </button>
                          <button
                            onClick={() => setDistributionTab('tiktok')}
                            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
                              distributionTab === 'tiktok'
                                ? 'bg-black text-white shadow-xs'
                                : 'text-gray-500 hover:text-black'
                            }`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#fe2c55]" />
                            TikTok
                          </button>
                        </div>
                      </div>

                      {distributionTab === 'split' ? (
                        <DistributionPieChart data={distributionData} centerLabel="Channels" />
                      ) : distributionTab === 'instagram' ? (
                        <DistributionPieChart data={igDistributionData} centerLabel="IG Posts" />
                      ) : (
                        <DistributionPieChart data={ttDistributionData} centerLabel="TT Posts" />
                      )}
                    </div>
                  </div>
                </div>


                {/* Top Content Previews (Read-only metrics for Account Managers) */}
                <TopContentSection
                  clientName={selectedClient.name}
                  posts={safeReport.posts || []}
                  onUpdatePosts={isAdmin ? handleUpdatePosts : undefined}
                  onSyncPosts={() => handleLiveSync()}
                  isSyncing={isSyncing}
                />

                {/* Strategy Editors (Editable Goals, Insights, Next Steps + Save & Live Preview + Submit for Review) */}
                <StrategyEditor
                  reportId={safeReport.id || 'report-default'}
                  initialGoals={safeReport.goals || []}
                  initialInsights={safeReport.insights || []}
                  initialNextSteps={safeReport.nextSteps || []}
                  reviewStatus={safeReport.reviewStatus || 'DRAFT'}
                  isReadOnly={!isAdmin && safeReport.reviewStatus === 'APPROVED'}
                  onSaveStrategy={handleSaveStrategy}
                  onSaveAndPreview={handleSaveAndPreviewStrategy}
                  onSubmitForReview={handleSaveAndSubmitReview}
                  onDownloadPdf={handlePrintPdf}
                />
              </>
            )}
          </div>
        )}

        {/* PRINTABLE PDF PREVIEW VIEW */}
        <div className={activeTab === 'pdf-preview' ? 'block' : 'hidden print:block'}>
          <div className="no-print bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
            <span>
              <strong>Live Report &amp; Print Preview:</strong> Review how your saved <strong>Goals</strong>,{' '}
              <strong>Insights</strong>, and <strong>Next Steps</strong> commentary looks alongside the live charts and metrics before downloading the PDF.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="px-3 py-1.5 bg-white border border-amber-300 text-amber-950 font-bold rounded-lg hover:bg-amber-100 transition-all cursor-pointer"
              >
                ← Back to Edit Commentary
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-1.5 bg-black text-white font-extrabold rounded-lg hover:bg-gray-800 transition-all cursor-pointer"
              >
                Print / Download PDF
              </button>
            </div>
          </div>
          <PrintableReport report={safeReport} client={selectedClient} />
        </div>
      </div>
    </ErrorBoundary>
  );
}
