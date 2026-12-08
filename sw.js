'use strict';

/*
  sw.js — makes Stanza work offline after the first visit.

  On install it reads index.html, style.css and tools.js to find every file
  the app needs, and saves them. After that, each page is served from the
  saved copy straight away and refreshed in the background, so a new version
  appears on the next visit. No data is collected: a service worker only
  stores the app's own files. Raise CACHE when you change this file.
*/

const CACHE = 'stanza-v1';

async function assetList() {
  const urls = new Set(['./', 'index.html', 'manifest.webmanifest']);
  const grab = async (path, re, base) => {
    const res = await fetch(path, { cache: 'reload' });
    if (!res.ok) return;
    const text = await res.text();
    for (const m of text.matchAll(re)) {
      const u = m[1];
      if (/^(https?:|data:|#|\/\/)/.test(u)) continue;
      urls.add(new URL(u, new URL(base, self.location)).pathname.replace(new URL('./', self.location).pathname, ''));
    }
  };
  await grab('index.html', /(?:src|href)="([^"]+)"/g, './index.html');
  await grab('style.css', /url\(\s*['"]?([^'")]+)['"]?\s*\)/g, './style.css');
  await grab('tools.js', /['"](brand\/tools\/[\w.-]+\.svg)['"]/g, './tools.js');
  return [...urls].filter(Boolean);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const list = await assetList();
    // One missing file must not stop the rest from being saved.
    await Promise.allSettled(list.map(async (u) => {
      const res = await fetch(u, { cache: 'reload' });
      if (res.ok) await cache.put(u === './' ? 'index.html' : u, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? 'index.html' : req;
    const saved = await cache.match(key, { ignoreSearch: true });
    const refresh = fetch(req).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    if (saved) {
      refresh.catch(() => {});
      return saved;
    }
    try {
      return await refresh;
    } catch (e) {
      if (req.mode === 'navigate') {
        const home = await cache.match('index.html');
        if (home) return home;
      }
      return new Response('Offline, and this file was not saved yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
  })());
});
