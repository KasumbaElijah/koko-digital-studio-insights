import { NextResponse } from 'next/server';
import axios from 'axios';

export const dynamic = 'force-dynamic';

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'cdninstagram.com',
  'fbcdn.net',
  'fbsbx.com',
  'instagram.com',
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktokv.com',
  'ttwstatic.com',
  'muscdn.com',
  'ibytedtos.com',
  'byteimg.com',
];

function isAllowedImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const hostname = parsed.hostname.toLowerCase();

    // Block raw IP addresses and localhost explicitly
    if (
      hostname === 'localhost' ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
      hostname.includes(':')
    ) {
      return false;
    }

    return ALLOWED_IMAGE_HOST_SUFFIXES.some(
      (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const targetUrl = searchParams.get('url');

    if (!targetUrl) {
      return new NextResponse('Missing url query parameter', { status: 400 });
    }

    if (!isAllowedImageUrl(targetUrl)) {
      return new NextResponse('Forbidden: Image host is not in the allowed social CDN allowlist', {
        status: 403,
      });
    }

    try {
      const parsed = new URL(targetUrl);
      const hostname = parsed.hostname.toLowerCase();
      const isTikTok =
        hostname.includes('tiktok') ||
        hostname.includes('muscdn') ||
        hostname.includes('byteimg') ||
        hostname.includes('ttwstatic');
      const isInstagram =
        hostname.includes('instagram') ||
        hostname.includes('fbcdn') ||
        hostname.includes('cdninstagram');

      const response = await axios.get(targetUrl, {
        responseType: 'arraybuffer',
        timeout: 12000,
        maxContentLength: 10 * 1024 * 1024, // 10MB cap
        maxRedirects: 3,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          ...(isTikTok ? { Referer: 'https://www.tiktok.com/' } : {}),
          ...(isInstagram ? { Referer: 'https://www.instagram.com/' } : {}),
        },
      });

      const contentType =
        typeof response.headers['content-type'] === 'string'
          ? response.headers['content-type']
          : 'image/jpeg';

      // Ensure upstream actually returned an image
      if (!contentType.toLowerCase().startsWith('image/')) {
        return new NextResponse('Upstream response is not an image', { status: 415 });
      }

      const buffer = Buffer.from(response.data);

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=86400, stale-while-revalidate=604800',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (fetchErr: any) {
      console.warn('Image proxy upstream error for URL:', targetUrl, fetchErr?.message);

      const svgFallback = `
        <svg xmlns="http://www.w3.org/2000/svg" width="300" height="500" viewBox="0 0 300 500">
          <defs>
            <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#1f2937" />
              <stop offset="100%" stop-color="#111827" />
            </linearGradient>
          </defs>
          <rect width="300" height="500" fill="url(#grad)" />
          <circle cx="150" cy="220" r="36" fill="#374151" />
          <polygon points="144,204 164,220 144,236" fill="#ffffff" />
          <text x="150" y="290" text-anchor="middle" fill="#9ca3af" font-family="sans-serif" font-size="14" font-weight="bold">Top Video Content</text>
        </svg>
      `.trim();

      return new NextResponse(svgFallback, {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  } catch {
    return new NextResponse('Internal Image Proxy Error', { status: 500 });
  }
}
