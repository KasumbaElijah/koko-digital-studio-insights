import { NextResponse } from 'next/server';
import { prisma, serializeData } from '@/lib/prisma';
import {
  getServerBonusTrackedVideos,
  saveServerBonusTrackedVideos,
} from '@/lib/serverStore';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
} from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

function filterBonusVideosByScope(videos: any[], allowed: Set<string> | '*'): any[] {
  if (allowed === '*') return videos;
  if (allowed.size === 0) return [];
  return videos.filter((v) => {
    const keyWithoutPrefix = String(v?.accountKey || '').replace(/^(instagram|tiktok):/i, '');
    return matchesAllowedScope(allowed, [
      v?.accountKey,
      keyWithoutPrefix,
      v?.accountHandle,
      v?.accountDisplayName,
      v?.clientId,
      v?.clientName,
    ]);
  });
}

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ success: false, videos: [], error: 'Authentication required' }, { status: 401 });
  }

  try {
    const allowed = await getUserAllowedScopeSetAsync(user);

    try {
      const dbVideos = await prisma.bonusTrackedVideo.findMany({
        orderBy: { viewsCount: 'desc' },
      });
      if (dbVideos && dbVideos.length > 0) {
        const formatted = serializeData(dbVideos).map((v: any) => ({
          ...v,
          contentFormat: 'Videos',
          isTopPerformer: true,
        }));
        saveServerBonusTrackedVideos(formatted);
        return NextResponse.json({
          success: true,
          videos: filterBonusVideosByScope(formatted, allowed),
        });
      }
    } catch {
      // Fallback to serverStore
    }

    const serverVideos = getServerBonusTrackedVideos();
    return NextResponse.json({
      success: true,
      videos: filterBonusVideosByScope(serverVideos, allowed),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, videos: [], error: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  try {
    const allowed = await getUserAllowedScopeSetAsync(user);
    const body = await request.json();
    const rawVideos: any[] = Array.isArray(body.videos) ? body.videos : [];
    const qualifying = filterBonusVideosByScope(
      rawVideos.filter((v) => (Number(v?.viewsCount) || 0) >= 50000),
      allowed
    );

    if (allowed === '*') {
      // Management (Admin) replaces the full tracked video snapshot
      saveServerBonusTrackedVideos(qualifying);
      try {
        await prisma.bonusTrackedVideo.deleteMany({});
        if (qualifying.length > 0) {
          await prisma.bonusTrackedVideo.createMany({
            data: qualifying.map((v: any) => ({
              id: String(v.id || v.postId || `bonus_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
              platform: String(v.platform || 'instagram'),
              postId: String(v.postId || v.id || ''),
              title: v.title || null,
              permalink: v.permalink || null,
              thumbnailUrl: v.thumbnailUrl || null,
              viewsCount: Number(v.viewsCount) || 0,
              likesCount: Number(v.likesCount) || 0,
              commentsCount: Number(v.commentsCount) || 0,
              sharesCount: Number(v.sharesCount) || 0,
              accountKey: String(v.accountKey || ''),
              accountHandle: String(v.accountHandle || ''),
              accountDisplayName: String(v.accountDisplayName || ''),
              publishedAt: v.publishedAt ? new Date(v.publishedAt) : new Date(),
            })),
          });
        }
      } catch {
        // Saved in backend serverStore
      }
    } else {
      // Account Manager only upserts videos for their own assigned accounts without wiping other accounts' videos
      const existingServer = getServerBonusTrackedVideos();
      const mergedMap = new Map<string, any>();
      existingServer.forEach((v) => mergedMap.set(String(v.id || v.postId), v));
      qualifying.forEach((v) => mergedMap.set(String(v.id || v.postId), v));
      saveServerBonusTrackedVideos(Array.from(mergedMap.values()));

      try {
        for (const v of qualifying) {
          const vid = String(v.id || v.postId || `bonus_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
          await prisma.bonusTrackedVideo.upsert({
            where: { id: vid },
            update: {
              title: v.title || null,
              permalink: v.permalink || null,
              thumbnailUrl: v.thumbnailUrl || null,
              viewsCount: Number(v.viewsCount) || 0,
              likesCount: Number(v.likesCount) || 0,
              commentsCount: Number(v.commentsCount) || 0,
              sharesCount: Number(v.sharesCount) || 0,
            },
            create: {
              id: vid,
              platform: String(v.platform || 'instagram'),
              postId: String(v.postId || vid),
              title: v.title || null,
              permalink: v.permalink || null,
              thumbnailUrl: v.thumbnailUrl || null,
              viewsCount: Number(v.viewsCount) || 0,
              likesCount: Number(v.likesCount) || 0,
              commentsCount: Number(v.commentsCount) || 0,
              sharesCount: Number(v.sharesCount) || 0,
              accountKey: String(v.accountKey || ''),
              accountHandle: String(v.accountHandle || ''),
              accountDisplayName: String(v.accountDisplayName || ''),
              publishedAt: v.publishedAt ? new Date(v.publishedAt) : new Date(),
            },
          });
        }
      } catch {
        // Saved in backend serverStore
      }
    }

    return NextResponse.json({
      success: true,
      count: qualifying.length,
      videos: qualifying,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to save bonus tracked videos' },
      { status: 500 }
    );
  }
}
