/** @type {import('next').NextConfig} */

const isProd = process.env.NODE_ENV === 'production';

/**
 * Supabase hosts, read from env so the Content-Security-Policy and next/image only allow the project's own
 * Supabase (REST, storage, realtime). Falls back to any *.supabase.co host when the URL is missing or invalid.
 */
function supabaseConfig() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  if (rawUrl) {
    try {
      const { protocol, hostname, port, origin } = new URL(rawUrl);
      return {
        imagePattern: {
          protocol: protocol.replace(':', ''),
          hostname,
          port,
          pathname: '/storage/v1/object/**',
        },
        http: origin,
        ws: `${protocol === 'http:' ? 'ws:' : 'wss:'}//${port ? `${hostname}:${port}` : hostname}`,
      };
    } catch {
      // Invalid URL in env: use the generic fallback below.
    }
  }

  return {
    imagePattern: null,
    http: 'https://*.supabase.co',
    ws: 'wss://*.supabase.co',
  };
}

const supabase = supabaseConfig();

/**
 * next/image may only optimise pictures from this project's own Supabase storage. The generic *.supabase.co
 * pattern is a fallback for a missing or invalid URL only: with a valid URL, other Supabase projects stay blocked.
 */
function supabaseImagePatterns() {
  if (supabase.imagePattern) return [supabase.imagePattern];
  return [
    {
      protocol: 'https',
      hostname: '*.supabase.co',
      pathname: '/storage/v1/object/**',
    },
  ];
}

/*
 * Content-Security-Policy
 *
 * Choice: a static policy with 'unsafe-inline' for scripts and styles, NOT a per-request nonce.
 *  - Next.js writes small inline bootstrap scripts into every page. A nonce would have to be created in middleware
 *    and would force every page, including the public website, to render dynamically (no static pages, no CDN cache).
 *  - Styles need 'unsafe-inline' anyway: next/font, framer-motion and the Tailwind print styles use inline styles.
 *  - Everything else is locked down: only this site and the project's own Supabase can be loaded or contacted,
 *    nothing can be framed, no plugins (object-src 'none'), forms only post to this site.
 *  - 'unsafe-eval' is added in development only (React dev tools need it); production does not allow eval.
 *  - camera: the QR scanner shows frames through blob: URLs (img-src / media-src blob:). The camera itself is
 *    allowed or denied by Permissions-Policy below, not by this policy.
 *  - Nothing on the site is framed (no iframes, maps are plain links), so framing is denied everywhere.
 *  - worker-src: the service worker (/sw.js) is served from this site.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabase.http}`,
  `media-src 'self' blob: ${supabase.http}`,
  "font-src 'self' data:",
  `connect-src 'self' ${supabase.http} ${supabase.ws}${isProd ? '' : ' ws://localhost:* ws://127.0.0.1:*'}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isProd ? ['upgrade-insecure-requests'] : []),
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  /*
   * Camera is allowed for this site only (never for a frame or another site); everything else is off.
   * It is NOT limited to /attendance/scan on purpose: this header is read once, when a page is loaded from the
   * server. The scanner is opened from the sidebar by an in-app navigation, which does not load a new document,
   * so a scan-only rule would leave the camera blocked for anyone who did not open the scan URL directly.
   * Only features every browser recognises are listed, so the console stays free of header warnings.
   */
  {
    key: 'Permissions-Policy',
    value:
      'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), display-capture=(), accelerometer=(), gyroscope=(), magnetometer=()',
  },
  // Browsers ignore HSTS over plain http, so it is only sent in production.
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    remotePatterns: supabaseImagePatterns(),
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [360, 414, 640, 768, 1024, 1280, 1536, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    // One day: short enough that replacing a photo under the same file name shows up the next day.
    minimumCacheTTL: 86400,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // Answers of the API hold private data: never store them in a browser or proxy cache.
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
      {
        // The service worker must never be served from a stale cache.
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/manifest.json',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' }],
      },
    ];
  },
};

module.exports = nextConfig;
