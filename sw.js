// sw.js — Big Red Connect (PWA)
// iOS-safe: network-first for HTML navigations (detected by Accept header),
// cache-first for static assets.

const CACHE_NAME = "bigredconnect-v9"; // <-- bump this every SW change

const OFFLINE_FILES = [
  "/index.html",
  "/style.css",
  "/style.css?v=20261211-hero",
  "/branding.js?v=e903406",
  "/hero.js?v=20261211-hero",
  "/assets/hero/day.webp",
  "/icon.PNG",
  "/Official%20Logo.png?v=e903406",
  "/Christmas%20Logo.jpg?v=e903406"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_FILES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith("bigredconnect-") && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Protected rider/owner aliases can return private no-store HTML or redirect
  // to authenticated pages. Never cache, intercept or provide offline fallback
  // for either spelling of the alias, including prior legacy owner controls.
  // Explicit live/no-store reads and dynamic APIs must never use the asset cache.
  if (req.method !== "GET" || url.origin !== self.location.origin || req.cache === "no-store") return;
  const path = url.pathname.toLowerCase();
  if (/^\/(secure-admin|secure-rider|excursions|rider|api)(\/|$)/.test(path)) return;
  if (/^\/(rider-login|admin-driver|command-center|control|admin|beta-control|beta-admin-driver)(?:\.html)?\/?$/.test(path)) return;

  // iOS PWA reliability: treat "page loads" as anything that accepts HTML
  const accept = req.headers.get("accept") || "";
  const isHTML = accept.includes("text/html");

  // ✅ NETWORK-FIRST for HTML to prevent "cached index.html" hijacking routes
  if (isHTML) {
    event.respondWith((async () => {
      try {
        // Always try network for pages
        const fresh = await fetch(req, { cache: "no-store" });
        return fresh;
      } catch (err) {
        // Offline fallback: try exact match, else home
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(req)) || (await cache.match("/index.html"));
      }
    })());
    return;
  }

  // CACHE-FIRST for public same-origin assets only; never persist private or opaque responses.
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;

    try {
      const resp = await fetch(req);

      // Only cache same-origin "basic" responses
      if (resp && resp.status === 200 && resp.type === "basic" && !/\b(?:no-store|private)\b/i.test(resp.headers.get("Cache-Control") || "")) {
        const cache = await caches.open(CACHE_NAME);
        try { await cache.put(req, resp.clone()); } catch { /* Storage limits must not break a live response. */ }
      }
      return resp;
    } catch (err) {
      // Optional offline image fallback
      if (req.destination === "image") {
        const cache = await caches.open(CACHE_NAME);
        if (url.origin === self.location.origin && url.pathname.startsWith("/assets/hero/")) {
          return (await cache.match("/assets/hero/day.webp")) || new Response("", {status:504, statusText:"Offline"});
        }
        return (await cache.match("/Official%20Logo.png?v=e903406")) || new Response("", {status:504, statusText:"Offline"});
      }
      return new Response("", { status: 504, statusText: "Offline" });
    }
  })());
});