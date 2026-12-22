import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const TEAM_SESSION_COOKIE = 'koko_team_session';

function getEdgeSessionSecret(): string {
  const raw = process.env.AUTH_SESSION_SECRET || '';
  const envSecret = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  return 'koko-digital-studio-fallback-signing-key-set-AUTH_SESSION_SECRET';
}

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const base64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Cryptographically verifies HMAC-SHA256 signed session cookie using Edge Web Crypto API
 */
async function verifySessionCookieEdge(
  token?: string
): Promise<{ id: string; role: string; exp?: number } | null> {
  if (!token || !token.includes('.')) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [dataB64, sigB64] = parts;
    if (!dataB64 || !sigB64) return null;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(getEdgeSessionSecret()),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const sigBytes = base64UrlToUint8Array(sigB64);
    const sigBuffer = sigBytes.buffer.slice(
      sigBytes.byteOffset,
      sigBytes.byteOffset + sigBytes.byteLength
    ) as ArrayBuffer;
    const dataBytes = encoder.encode(dataB64);

    const isValid = await crypto.subtle.verify('HMAC', key, sigBuffer, dataBytes);
    if (!isValid) return null;

    const jsonBytes = base64UrlToUint8Array(dataB64);
    const jsonStr = new TextDecoder().decode(jsonBytes);
    const payload = JSON.parse(jsonStr);
    if (!payload || !payload.id) return null;
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function isCronAuthorized(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return false;
  const authHeader = request.headers.get('authorization') || '';
  return authHeader === `Bearer ${cronSecret}`;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();

  // Always allow public login page, privacy policy, OG/social preview images, verification files, and static assets
  if (
    pathname.startsWith('/login') ||
    pathname.startsWith('/privacy') ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/logos/') ||
    pathname === '/og-image.png' ||
    pathname.startsWith('/opengraph-image') ||
    pathname.startsWith('/twitter-image') ||
    pathname.startsWith('/tiktok-developers-site-verification') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/favicon.ico'
  ) {
    return NextResponse.next();
  }

  // Public auth endpoints (session login/logout, password reset with code/recovery key, & external OAuth callbacks)
  if (
    pathname === '/api/auth/session' ||
    pathname === '/api/auth/reset-password' ||
    pathname.startsWith('/api/auth/callback/')
  ) {
    return NextResponse.next();
  }

  // Scheduled background token refresh: allow Vercel Cron with valid CRON_SECRET
  if (pathname === '/api/auth/refresh' && method === 'GET' && isCronAuthorized(request)) {
    return NextResponse.next();
  }

  // Verify HMAC-signed HttpOnly session cookie for ALL pages and ALL remaining /api/* routes
  const token = request.cookies.get(TEAM_SESSION_COOKIE)?.value;
  const session = await verifySessionCookieEdge(token);

  if (!session) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') {
      loginUrl.searchParams.set('next', pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  const isAdmin = session.role === 'ADMIN';

  // Restrict /settings (OAuth Integrations & Team Admin) to Management (ADMIN) only
  if (pathname.startsWith('/settings') && !isAdmin) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  // Restrict admin-only API routes & mutations to Management (ADMIN)
  const isAdminOnlyApi =
    pathname.startsWith('/api/team') ||
    pathname === '/api/auth/refresh' ||
    (pathname.startsWith('/api/clients') && (method === 'POST' || method === 'DELETE')) ||
    (pathname.startsWith('/api/social-accounts') && (method === 'POST' || method === 'DELETE')) ||
    (pathname.startsWith('/api/tracker/accounts') && (method === 'POST' || method === 'DELETE'));

  if (isAdminOnlyApi && !isAdmin) {
    return NextResponse.json(
      { success: false, error: 'Management (Admin) privileges required' },
      { status: 403 }
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
