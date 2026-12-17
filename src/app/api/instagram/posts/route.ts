import { NextResponse } from 'next/server';
import { fetchInstagramPublicProfile } from '@/lib/api/instagramScraper';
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
    const username =
      searchParams.get('username') || searchParams.get('handle') || '';
    const pageId = searchParams.get('pageId') || '';
    const pageName = searchParams.get('pageName') || '';

    if (!username && !pageId && !pageName) {
      return NextResponse.json(
        { success: false, error: 'Username or pageId is required', posts: [] },
        { status: 400 }
      );
    }

    if (user.role !== 'ADMIN') {
      const allowed = await getUserAllowedScopeSetAsync(user);
      if (!matchesAllowedScope(allowed, [username, pageId, pageName])) {
        return NextResponse.json(
          { success: false, error: 'You are not assigned to this Instagram account.', posts: [] },
          { status: 403 }
        );
      }
    }

    const result = await fetchInstagramPublicProfile(username, pageId, pageName);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('API /api/instagram/posts error:', error);
    return NextResponse.json({ success: false, posts: [] }, { status: 500 });
  }
}
