const CACHE_NAME = 'luna-rp-shell-v5';
const SHELL_ASSETS = [
    '/',
    '/index.html',
    '/style.css',
    '/download-app.js',
    '/app.js',
    '/manifest.json',
    '/avatars/luna-thumb.jpg',
    '/icons/icon-192.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    const url = new URL(req.url);

    // Always go straight to network for API calls, cross-origin non-GET, or non-http(s) requests
    if (req.method !== 'GET' || !url.protocol.startsWith('http') || url.pathname.startsWith('/api/')) {
        return;
    }

    // Never cache volatile image-generation proxies
    if (url.origin !== self.location.origin) {
        return;
    }

    // Network-first with cache fallback for mobile WebAPK shell reliability
    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.status === 200) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                }
                return res;
            })
            .catch(async () => {
                const cached = await caches.match(req);
                if (cached) return cached;
                if (req.mode === 'navigate') {
                    return caches.match('/index.html');
                }
                return new Response('Offline', { status: 503 });
            })
    );
});
