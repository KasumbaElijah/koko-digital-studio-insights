import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { exchangeMetaLongLivedToken } from '@/lib/api/auth';
import {
  getServerSocialAccounts,
  saveServerSocialAccount,
  deleteServerSocialAccount,
  setServerActiveClientId,
} from '@/lib/serverStore';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
} from '@/lib/teamAuth';
import { DEFAULT_VERIFIED_PAGES } from '@/lib/managedPages';

export const dynamic = 'force-dynamic';

function stripAccountTokens(account: any) {
  if (!account) return account;
  const { accessToken, refreshToken, ...safe } = account;
  return {
    ...safe,
    accessToken: '',
    hasAccessToken: Boolean(accessToken),
    hasRefreshToken: Boolean(refreshToken),
  };
}

function filterAccountsByScope(accounts: any[], allowed: Set<string> | '*'): any[] {
  if (allowed === '*') return accounts.map(stripAccountTokens);
  if (allowed.size === 0) return [];
  return accounts
    .filter((acc) =>
      matchesAllowedScope(allowed, [
        acc.clientId,
        acc.client?.name,
        acc.platformAccountId,
        acc.pageId,
        acc.pageName,
      ])
    )
    .map(stripAccountTokens);
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const allowed = await getUserAllowedScopeSetAsync(user);

  let clientId: string | null = null;
  try {
    const { searchParams } = new URL(request.url);
    clientId = searchParams.get('clientId');
  } catch (e) {
    console.warn('URL parse warning on static export:', e);
  }

  if (clientId && clientId !== 'all' && allowed !== '*' && !matchesAllowedScope(allowed, [clientId])) {
    return NextResponse.json([]);
  }

  if (!clientId) {
    return NextResponse.json(filterAccountsByScope(getServerSocialAccounts('all'), allowed));
  }

  // If requesting an assigned virtual managed-page clientId directly, return its linked Instagram account
  const matchedVerifiedPage =
    clientId !== 'all'
      ? DEFAULT_VERIFIED_PAGES.find((vp) => vp.id === clientId)
      : undefined;

  try {
    const whereClause = clientId === 'all' ? {} : { clientId };
    const accounts = await prisma.socialAccount.findMany({
      where: whereClause,
      include: { client: true },
      orderBy: { updatedAt: 'desc' },
    });

    if (accounts.length > 0) {
      accounts.forEach((acc) => {
        saveServerSocialAccount({
          id: acc.id,
          clientId: acc.clientId,
          platform: acc.platform as any,
          platformAccountId: acc.platformAccountId,
          accessToken: acc.accessToken,
          refreshToken: acc.refreshToken || undefined,
          pageId: acc.pageId || undefined,
          pageName: acc.pageName || undefined,
          tokenExpiresAt: acc.tokenExpiresAt?.toISOString(),
        });
      });

      const serverMatches = getServerSocialAccounts(clientId);
      const merged: any[] = [...serializeData(accounts)];
      serverMatches.forEach((sa) => {
        if (!merged.some((m: any) => m.clientId === sa.clientId && m.platform === sa.platform)) {
          merged.push(sa);
        }
      });
      return NextResponse.json(filterAccountsByScope(merged, allowed));
    }

    const fallbackAccounts = getServerSocialAccounts(clientId);
    if (fallbackAccounts.length > 0) {
      return NextResponse.json(filterAccountsByScope(fallbackAccounts, allowed));
    }

    if (matchedVerifiedPage?.instagramBusinessAccount?.username) {
      const vpAcc = [
        {
          id: `sa_${matchedVerifiedPage.id}_instagram`,
          clientId: matchedVerifiedPage.id,
          platform: 'instagram',
          platformAccountId: `@${matchedVerifiedPage.instagramBusinessAccount.username}`,
          accessToken: '',
          pageId: matchedVerifiedPage.id,
          pageName: matchedVerifiedPage.name,
        },
      ];
      return NextResponse.json(filterAccountsByScope(vpAcc, allowed));
    }

    return NextResponse.json([]);
  } catch (error) {
    const fallbackAccounts = getServerSocialAccounts(clientId);
    if (fallbackAccounts.length > 0) {
      return NextResponse.json(filterAccountsByScope(fallbackAccounts, allowed));
    }
    if (matchedVerifiedPage?.instagramBusinessAccount?.username) {
      const vpAcc = [
        {
          id: `sa_${matchedVerifiedPage.id}_instagram`,
          clientId: matchedVerifiedPage.id,
          platform: 'instagram',
          platformAccountId: `@${matchedVerifiedPage.instagramBusinessAccount.username}`,
          accessToken: '',
          pageId: matchedVerifiedPage.id,
          pageName: matchedVerifiedPage.name,
        },
      ];
      return NextResponse.json(filterAccountsByScope(vpAcc, allowed));
    }
    return NextResponse.json([]);
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Management (Admin) privileges required' }, { status: 403 });
  }
  try {
    const body = await request.json();
    const {
      clientId,
      platform,
      platformAccountId,
      accessToken,
      refreshToken,
      pageId,
      pageName,
    } = body;

    if (!clientId || !platform || !platformAccountId || !accessToken) {
      return NextResponse.json({ error: 'Missing required parameters' }, { status: 400 });
    }

    let finalAccessToken = accessToken;
    let expiresAt = new Date();

    if (platform === 'instagram') {
      if (!String(accessToken).startsWith('ig_direct_')) {
        try {
          const exchanged = await exchangeMetaLongLivedToken(accessToken);
          finalAccessToken = exchanged.accessToken;
          expiresAt = new Date(Date.now() + exchanged.expiresInSeconds * 1000);
        } catch {
          expiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
        }
      } else {
        expiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
      }
    } else {
      expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    }

    const accountObj = {
      id: `sa_${clientId}_${platform}`,
      clientId,
      platform,
      platformAccountId,
      accessToken: finalAccessToken,
      refreshToken: refreshToken || null,
      pageId: pageId || null,
      pageName: pageName || null,
      tokenExpiresAt: expiresAt.toISOString(),
    };

    // Persist in backend server store
    saveServerSocialAccount({
      ...accountObj,
      platform: platform as any,
      refreshToken: refreshToken || undefined,
      pageId: pageId || undefined,
      pageName: pageName || undefined,
    });
    setServerActiveClientId(clientId);

    let responsePayload: any = accountObj;

    try {
      // Ensure client row exists in PostgreSQL before upserting SocialAccount
      await prisma.client.upsert({
        where: { id: clientId },
        update: {},
        create: {
          id: clientId,
          name: pageName || 'Connected Client',
          logoUrl: '/logos/default.svg',
        },
      });

      const socialAccount = await prisma.socialAccount.upsert({
        where: {
          id: `sa_${clientId}_${platform}`,
        },
        update: {
          platformAccountId,
          accessToken: finalAccessToken,
          refreshToken: refreshToken || null,
          pageId: pageId || null,
          pageName: pageName || null,
          tokenExpiresAt: expiresAt,
        },
        create: {
          id: `sa_${clientId}_${platform}`,
          clientId,
          platform,
          platformAccountId,
          accessToken: finalAccessToken,
          refreshToken: refreshToken || null,
          pageId: pageId || null,
          pageName: pageName || null,
          tokenExpiresAt: expiresAt,
        },
      });

      responsePayload = serializeData(socialAccount);
    } catch (e) {
      console.warn('Prisma DB write notice (persisted in backend server store):', e);
    }

    const res = NextResponse.json(stripAccountTokens(responsePayload));
    // Set persistent HttpOnly cookie so server knows the active client & connected session across restarts
    res.cookies.set('koko_http_active_client', clientId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
    });
    return res;
  } catch (error) {
    console.error('Error connecting social account:', error);
    return NextResponse.json({ error: 'Failed to connect social account' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Management (Admin) privileges required' }, { status: 403 });
  }
  let id: string | null = null;
  let clientId: string | null = null;
  let platform: string | null = null;
  try {
    const { searchParams } = new URL(request.url);
    id = searchParams.get('id');
    clientId = searchParams.get('clientId');
    platform = searchParams.get('platform');
  } catch (e) {
    console.warn('URL parse warning on static export:', e);
  }

  if (!id && !(clientId && platform)) {
    return NextResponse.json({ error: 'Social account ID or clientId+platform is required' }, { status: 400 });
  }

  const targetId = id || `sa_${clientId}_${platform}`;

  if (clientId && platform) {
    deleteServerSocialAccount(clientId, platform);
  } else if (id) {
    deleteServerSocialAccount(id);
  }

  try {
    await prisma.socialAccount.delete({
      where: { id: targetId },
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: true, persisted: true });
  }
}
