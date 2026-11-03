const CACHE_NAME = "atpos-shell-v3";
const PUBLIC_FILES = new Set(["/", "/m-mark.svg", "/icon-192.svg", "/manifest.webmanifest"]);
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll([...PUBLIC_FILES])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => (key.startsWith("branchpos-shell-") || key.startsWith("atpos-shell-")) && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/manus-storage/") || url.pathname.startsWith("/manus-oauth/")) return;
  const isNavigation = request.mode === "navigate";
  const isPublicAsset = PUBLIC_FILES.has(url.pathname) || url.pathname.startsWith("/assets/");
  if (!isNavigation && !isPublicAsset) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(isNavigation ? "/" : request, response.clone());
      }
      return response;
    } catch {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(isNavigation ? "/" : request);
      return cached || new Response("تعذر تحميل الملف دون اتصال", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  })());
});
