import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import { getServerClients, saveServerClient, deleteServerClient } from '@/lib/serverStore';
import { getAuthenticatedUser } from '@/lib/teamAuth';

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

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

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
            tokenExpiresAt: sa.tokenExpiresAt?.toISOString(),
          })),
        });
      });
      return NextResponse.json(serializeData(clients).map(sanitizeClientResponse));
    }

    const fallbackClients = getServerClients();
    return NextResponse.json(fallbackClients.map(sanitizeClientResponse));
  } catch (error) {
    const fallbackClients = getServerClients();
    return NextResponse.json(fallbackClients.map(sanitizeClientResponse));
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
