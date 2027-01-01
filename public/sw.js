/*
 * Gymora service worker.
 *
 * Safety rules (do not relax them):
 *  - Only GET requests from this site are handled. Everything else goes straight to the network.
 *  - API calls, auth, Supabase, cron routes and every page (navigation) are NEVER cached, so nobody
 *    can see another user's data or a stale logged-in screen from the cache.
 *  - Only public static files are cached: hashed Next.js assets, site images, icons and the manifest.
 *  - If the network is down while a page opens, a small offline page is shown instead of the browser error.
 *
 * Change CACHE_VERSION when this file changes. Old caches of Gymora are deleted on activate.
 */

const CACHE_VERSION = 'v4';
const STATIC_CACHE = `gymora-static-${CACHE_VERSION}`;
const IMAGE_CACHE = `gymora-images-${CACHE_VERSION}`;
const KNOWN_CACHES = [STATIC_CACHE, IMAGE_CACHE];
const MAX_IMAGES = 80;

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline - Gymora</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0C1010;color:#fff;font-family:Inter,system-ui,sans-serif;text-align:center;padding:24px}
  main{max-width:420px}
  img{width:72px;height:72px;margin:0 auto 20px;display:block}
  h1{font-size:28px;margin:0 0 12px}
  p{color:#8D8D87;line-height:1.6;margin:0 0 24px}
  button{background:#C3FF01;color:#0C1010;border:0;border-radius:999px;padding:14px 28px;font-size:16px;font-weight:600;cursor:pointer}
</style>
</head>
<body>
<main>
  <img src="data:image/png;base64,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" alt="Fitness SCNZ logo" width="72" height="72">
  <h1>You are offline</h1>
  <p>Gymora needs an internet connection to show live data. Check your connection and try again.</p>
  <button type="button" onclick="location.reload()">Try again</button>
</main>
</body>
</html>`;

/** On a developer machine nothing is cached: dev files are not hashed, so a cached copy would show old code. */
const IS_LOCAL = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('gymora-') && !KNOWN_CACHES.includes(name)).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

/** Files that are safe to keep: they are public and do not depend on who is logged in. */
function isStaticAsset(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname === '/manifest.json' || url.pathname.startsWith('/icons/');
}

function isSiteImage(url) {
  return url.pathname.startsWith('/images/');
}

/** Keeps the image cache small: removes the oldest entries first. */
async function trimCache(cache, limit) {
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  await Promise.all(keys.slice(0, keys.length - limit).map((key) => cache.delete(key)));
}

/** Hashed assets never change, so the cached copy is used first. */
async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
  return response;
}

/** Images show the cached copy at once and refresh it in the background, so a replaced photo appears on the next visit. */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(request);
  const refresh = fetch(request)
    .then(async (response) => {
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
        await trimCache(cache, MAX_IMAGES);
      }
      return response;
    })
    .catch(() => undefined);
  if (hit) return hit;
  const response = await refresh;
  return response || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (IS_LOCAL) return;
  if (request.headers.has('range') || request.headers.has('authorization')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;

  // Pages: always from the network. Only the offline page is served when the network fails.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(
        () => new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }),
      ),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (isSiteImage(url)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
