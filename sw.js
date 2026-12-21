// sw.js — Big Red Connect (PWA)
// iOS-safe: network-first for HTML navigations (detected by Accept header),
// cache-first for static assets.

const CACHE_NAME = "bigredconnect-v7"; // <-- bump this every SW change

const OFFLINE_FILES = [
  "/index.html",
  "/control.html",
  "/style.css",
  "/style.css?v=20261211-hero",
  "/branding.js?v=e903406",
  "/hero.js?v=20261211-hero",
  "/assets/hero/day.webp",
  "/icon.PNG",
  "/Official%20Logo.png?v=e903406",
  "/Christmas%20Logo.jpg?v=e903406",
  "/rider-login.html",
  "/rider/ride-request.html",
  "/rider/myride.html"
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
  // Never intercept protected pages/API calls, driver aliases, or secure modules.
  // Do not persist private responses or fall back to cached HTML on secure paths.
  if (req.method !== "GET") return;
  if (url.origin === self.location.origin && (/^\/(secure-admin|secure-rider|excursions)(\/|$)/.test(url.pathname) || ["/admin-driver.html","/command-center.html"].includes(url.pathname))) return;
  // Never retain weather responses in the PWA asset cache.
  if (url.origin === self.location.origin && url.pathname === "/api/hero-weather") return;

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

  // ✅ CACHE-FIRST for same-origin assets (but NEVER cache cross-origin or opaque)
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;

    try {
      const resp = await fetch(req);

      // Only cache same-origin "basic" responses
      if (resp && resp.status === 200 && resp.type === "basic" && !/\b(?:no-store|private)\b/i.test(resp.headers.get("Cache-Control") || "")) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, resp.clone());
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