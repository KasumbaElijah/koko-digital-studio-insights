import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { getServerClients, saveServerClient, deleteServerClient } from '@/lib/serverStore';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
  normalizeScopeToken,
} from '@/lib/teamAuth';
import { DEFAULT_VERIFIED_PAGES } from '@/lib/managedPages';

export const dynamic = 'force-dynamic';

function sanitizeClientResponse(client: any) {
  if (!client) return client;
  return {
    ...client,
    socialAccounts: Array.isArray(client.socialAccounts)
      ? client.socialAccounts.map((sa: any) => {
          const { accessToken, refreshToken, ...safe } = sa;
          return {
            ...safe,
            accessToken: '',
            hasAccessToken: Boolean(accessToken),
          };
        })
      : [],
  };
}

function scopeClientsForUser(
  rawClients: any[],
  allowed: Set<string> | '*'
): any[] {
  if (allowed === '*') {
    return rawClients.map(sanitizeClientResponse);
  }
  if (allowed.size === 0) {
    return [];
  }

  const scopedClients: any[] = [];
  for (const c of rawClients) {
    const clientDirectlyAllowed = matchesAllowedScope(allowed, [c.id, c.name]);
    const matchingSAs = Array.isArray(c.socialAccounts)
      ? c.socialAccounts.filter((sa: any) =>
          matchesAllowedScope(allowed, [
            sa.platformAccountId,
            sa.pageId,
            sa.pageName,
          ])
        )
      : [];

    if (clientDirectlyAllowed) {
      scopedClients.push(sanitizeClientResponse(c));
    } else if (matchingSAs.length > 0) {
      // Only expose the assigned social account(s) inside a shared container client
      scopedClients.push(
        sanitizeClientResponse({
          ...c,
          socialAccounts: matchingSAs,
        })
      );
    }
  }

  // If an Account Manager is assigned verified managed pages that do not yet have a dedicated Client row,
  // expose ONLY those explicitly assigned pages as selectable workspaces.
  for (const vp of DEFAULT_VERIFIED_PAGES) {
    const igUser = vp.instagramBusinessAccount?.username;
    const isAssignedPage = matchesAllowedScope(allowed, [
      vp.id,
      vp.name,
      vp.instagramBusinessAccount?.id,
      igUser,
    ]);
    if (!isAssignedPage) continue;

    const alreadyCovered = scopedClients.some((sc) => {
      const scName = normalizeScopeToken(sc.name);
      const scId = normalizeScopeToken(sc.id);
      if (scId === normalizeScopeToken(vp.id) || scName === normalizeScopeToken(vp.name)) {
        return true;
      }
      return Array.isArray(sc.socialAccounts) && sc.socialAccounts.some((sa: any) => {
        const handle = normalizeScopeToken(sa.platformAccountId);
        const pid = normalizeScopeToken(sa.pageId);
        return (
          (igUser && handle === normalizeScopeToken(igUser)) ||
          pid === normalizeScopeToken(vp.id)
        );
      });
    });

    if (!alreadyCovered) {
      scopedClients.push(
        sanitizeClientResponse({
          id: vp.id,
          name: vp.name,
          logoUrl: '/logos/default.svg',
          createdAt: new Date().toISOString(),
          socialAccounts: igUser
            ? [
                {
                  id: `sa_${vp.id}_instagram`,
                  clientId: vp.id,
                  platform: 'instagram',
                  platformAccountId: `@${igUser}`,
                  accessToken: '',
                  pageId: vp.id,
                  pageName: vp.name,
                },
              ]
            : [],
        })
      );
    }
  }

  return scopedClients;
}

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const allowed = await getUserAllowedScopeSetAsync(user);

  try {
    const clients = await prisma.client.findMany({
      include: {
        socialAccounts: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (clients && clients.length > 0) {
      clients.forEach((c) => {
        saveServerClient({
          id: c.id,
          name: c.name,
          logoUrl: c.logoUrl || '/logos/default.svg',
          createdAt: c.createdAt.toISOString(),
          socialAccounts: (c.socialAccounts || []).map((sa) => ({
            id: sa.id,
            clientId: sa.clientId,
            platform: sa.platform as any,
            platformAccountId: sa.platformAccountId,
            accessToken: sa.accessToken,
            refreshToken: sa.refreshToken || undefined,
            pageId: sa.pageId || undefined,
            pageName: sa.pageName || undefined,
            tokenExpiresAt: sa.tokenExpiresAt?.toISOString(),
          })),
        });
      });
      return NextResponse.json(scopeClientsForUser(serializeData(clients), allowed));
    }

    const fallbackClients = getServerClients();
    return NextResponse.json(scopeClientsForUser(fallbackClients, allowed));
  } catch (error) {
    const fallbackClients = getServerClients();
    return NextResponse.json(scopeClientsForUser(fallbackClients, allowed));
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Management (Admin) privileges required' }, { status: 403 });
  }
  try {
    const body = await request.json();
    const { name, logoUrl } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ error: 'Client name is required' }, { status: 400 });
    }

    const clientObj = {
      id: `client-${Date.now()}`,
      name: name.trim(),
      logoUrl: logoUrl || '/logos/default.svg',
      createdAt: new Date().toISOString(),
      socialAccounts: [],
    };

    saveServerClient(clientObj);

    try {
      const newClient = await prisma.client.create({
        data: {
          id: clientObj.id,
          name: name.trim(),
          logoUrl: logoUrl || '/logos/default.svg',
        },
      });

      return NextResponse.json(serializeData(newClient));
    } catch (error) {
      console.warn('DB client creation notice (persisted in server store):', error);
      return NextResponse.json(clientObj);
    }
  } catch (error) {
    console.error('Error creating client:', error);
    return NextResponse.json({ error: 'Failed to create client' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Management (Admin) privileges required' }, { status: 403 });
  }

  try {
    let clientId: string | null = null;
    try {
      const { searchParams } = new URL(request.url);
      clientId = searchParams.get('id');
    } catch (e) {
      console.warn('URL parse warning on client delete:', e);
    }

    if (!clientId) {
      return NextResponse.json({ error: 'Client ID is required' }, { status: 400 });
    }

    deleteServerClient(clientId);

    try {
      await prisma.contentPost.deleteMany({ where: { report: { clientId } } });
      await prisma.monthlyReport.deleteMany({ where: { clientId } });
      await prisma.socialAccount.deleteMany({ where: { clientId } });
      await prisma.client.delete({ where: { id: clientId } });
    } catch (dbErr) {
      console.warn('Prisma DB client delete notice (local state updated):', dbErr);
    }

    return NextResponse.json({ success: true, deletedId: clientId });
  } catch (error) {
    console.error('Error deleting client:', error);
    return NextResponse.json({ error: 'Failed to delete client' }, { status: 500 });
  }
}
