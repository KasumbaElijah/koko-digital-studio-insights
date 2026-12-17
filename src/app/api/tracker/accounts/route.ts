import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  getTrackerAccounts,
  saveTrackerAccount,
  deleteTrackerAccount,
  TrackerAccountConfig,
} from '@/lib/trackerStore';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
} from '@/lib/teamAuth';
import {
  resolveInstagramUsername,
  normalizeInstagramUsername,
  normalizeTikTokUsername,
  formatTikTokHandle,
} from '@/lib/managedPages';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const allowed = await getUserAllowedScopeSetAsync(user);
    const accounts: Array<TrackerAccountConfig & { clientId?: string; pageId?: string }> = [
      ...getTrackerAccounts(),
    ];

    // Include real clients & connected social accounts from PostgreSQL so newly added clients are tracked too
    try {
      const dbClients = await prisma.client.findMany({
        include: { socialAccounts: true },
      });
      for (const client of dbClients) {
        for (const sa of client.socialAccounts || []) {
          if (sa.platform === 'instagram') {
            const cleanIg = resolveInstagramUsername(sa.platformAccountId, sa.pageId, sa.pageName);
            if (!cleanIg) continue;
            const exists = accounts.some(
              (a) => normalizeInstagramUsername(a.instagramHandle) === cleanIg.toLowerCase()
            );
            if (!exists) {
              accounts.push({
                id: `acc_ig_${cleanIg}`,
                clientId: client.id,
                pageId: sa.pageId || undefined,
                name: sa.pageName || client.name || `@${cleanIg}`,
                pod: 'Alpha',
                platform: 'instagram',
                instagramHandle: `@${cleanIg}`,
                targetVideos: 10,
                targetGraphics: 6,
                expectedAvgViews: 10000,
              });
            }
          } else if (sa.platform === 'tiktok' && sa.platformAccountId) {
            const cleanTt = normalizeTikTokUsername(sa.platformAccountId);
            if (!cleanTt) continue;
            const handle = formatTikTokHandle(cleanTt);
            const exists = accounts.some(
              (a) => normalizeTikTokUsername(a.tiktokHandle) === cleanTt.toLowerCase()
            );
            if (!exists) {
              accounts.push({
                id: `acc_tt_${cleanTt}`,
                clientId: client.id,
                name: client.name ? `${client.name} (${handle})` : handle,
                pod: 'Millions',
                platform: 'tiktok',
                tiktokHandle: handle,
                targetVideos: 12,
                targetGraphics: 4,
                expectedAvgViews: 15000,
              });
            }
          }
        }
      }
    } catch {}

    const scopedAccounts =
      allowed === '*'
        ? accounts
        : accounts.filter((a) =>
            matchesAllowedScope(allowed, [
              a.id,
              a.clientId,
              a.pageId,
              a.name,
              a.instagramHandle,
              a.tiktokHandle,
            ])
          );

    return NextResponse.json({ success: true, accounts: scopedAccounts });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json(
      { success: false, error: 'Management (Admin) privileges required' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const {
      id,
      name,
      pod,
      platform,
      tiktokHandle,
      instagramHandle,
      targetVideos,
      targetGraphics,
      expectedAvgViews,
      notes,
    } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: 'Account name is required' }, { status: 400 });
    }

    const newAccount: TrackerAccountConfig = {
      id: id || `acc_${Date.now()}`,
      name: name.trim(),
      pod: pod || 'Alpha',
      platform: platform || 'tiktok',
      tiktokHandle: tiktokHandle || undefined,
      instagramHandle: instagramHandle || undefined,
      targetVideos: Number(targetVideos) || 10,
      targetGraphics: Number(targetGraphics) || 5,
      expectedAvgViews: Number(expectedAvgViews) || 10000,
      notes: notes || undefined,
    };

    saveTrackerAccount(newAccount);
    return NextResponse.json({ success: true, account: newAccount });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json(
      { success: false, error: 'Management (Admin) privileges required' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Account ID is required' }, { status: 400 });
    }
    deleteTrackerAccount(id);
    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
