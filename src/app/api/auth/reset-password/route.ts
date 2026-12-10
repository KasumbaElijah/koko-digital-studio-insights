import { NextResponse } from 'next/server';
import {
  TEAM_SESSION_COOKIE,
  getAuthenticatedUser,
  generateTeamResetCode,
  resetTeamPassword,
  createSessionToken,
} from '@/lib/teamAuth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const mode = String(body.mode || 'RESET').toUpperCase();

    // 1. Management (Admin) generates a 1-time 15-minute reset code for any team member
    if (mode === 'GENERATE_CODE') {
      const admin = await getAuthenticatedUser();
      if (!admin || admin.role !== 'ADMIN') {
        return NextResponse.json(
          { success: false, error: 'Only Management (Admin) can issue reset codes.' },
          { status: 403 }
        );
      }

      const userId = String(body.userId || '').trim();
      if (!userId) {
        return NextResponse.json(
          { success: false, error: 'Target userId is required.' },
          { status: 400 }
        );
      }

      const generated = await generateTeamResetCode(userId);
      if (!generated) {
        return NextResponse.json(
          { success: false, error: 'Team member not found.' },
          { status: 404 }
        );
      }

      return NextResponse.json({
        success: true,
        ...generated,
      });
    }

    // 2. Self-service password reset using 1-time Reset Code OR Vercel Recovery Secret
    const identifier = String(body.identifier || body.email || '').trim();
    const resetCode = String(body.resetCode || body.recoveryKey || '').trim();
    const newPassword = String(body.newPassword || '').trim();

    if (!identifier || !resetCode || !newPassword) {
      return NextResponse.json(
        {
          success: false,
          error: 'Email/username, reset code (or recovery secret), and new password are required.',
        },
        { status: 400 }
      );
    }

    const result = await resetTeamPassword(identifier, resetCode, newPassword);
    if (!result.success || !result.user) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || 'Password reset failed.',
        },
        { status: 401 }
      );
    }

    // Automatically sign the user in with a fresh 30-day HttpOnly session cookie
    const sessionToken = createSessionToken(result.user);
    const res = NextResponse.json({
      success: true,
      authenticated: true,
      user: result.user,
      message: 'Password reset successfully! Signing you in...',
    });

    res.cookies.set(TEAM_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });

    return res;
  } catch (error: any) {
    console.error('Error in /api/auth/reset-password:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Password reset error' },
      { status: 500 }
    );
  }
}
