import { NextResponse } from 'next/server';
import { fetchTikTokProfileVideos } from '@/lib/api/tiktokScraper';
import {
  getAuthenticatedUser,
  getUserAllowedScopeSetAsync,
  matchesAllowedScope,
} from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Authentication required', posts: [] },
      { status: 401 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const username = searchParams.get('username') || searchParams.get('handle') || '';
    if (!username) {
      return NextResponse.json({ success: false, error: 'Username is required', posts: [] }, { status: 400 });
    }

    if (user.role !== 'ADMIN') {
      const allowed = await getUserAllowedScopeSetAsync(user);
      if (!matchesAllowedScope(allowed, [username])) {
        return NextResponse.json(
          { success: false, error: 'You are not assigned to this TikTok account.', posts: [] },
          { status: 403 }
        );
      }
    }

    const result = await fetchTikTokProfileVideos(username);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('API /api/tiktok/posts error:', error);
    return NextResponse.json({ success: false, posts: [] }, { status: 500 });
  }
}
