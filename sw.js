"use strict";

const CACHE_NAME = "afe-ci-ferme-shell-v1";
const APP_SHELL = ["./index.html", "./ferme-core.js", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];
const SHELL_PATHS = new Set(APP_SHELL.map(path => new URL(path, self.registration.scope).pathname));
const FALLBACK_URL = new URL("./index.html", self.registration.scope).href;
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("afe-ci-ferme-shell-") && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => { if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(FALLBACK_URL, copy)).catch(() => {}); } return response; }).catch(async () => (await caches.match(FALLBACK_URL)) || Response.error()));
    return;
  }
  if (!SHELL_PATHS.has(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) { fetch(request).then(response => { if (response.ok) cache.put(request, response.clone()); }).catch(() => {}); return cached; }
    try { const response = await fetch(request); if (response.ok) await cache.put(request, response.clone()); return response; }
    catch { return Response.error(); }
  })());
});
