// Register only inside the fixture directory on an approved alpha origin.
const files = ["index.html", "fixture.js"].map(name => new URL(name, self.registration.scope).href);
const cacheName = "grove-c0b-fixture-v1";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", event => {
  const launchUrl = new URL(files[0]);
  launchUrl.searchParams.set("gg_reload", "1");
  const key = event.request.url === launchUrl.href ? files[0] : event.request.url;
  if (event.request.method !== "GET" || !files.includes(key)) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    const response = await cache.match(key);
    return response || Response.error();
  }));
});
