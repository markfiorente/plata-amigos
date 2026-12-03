// Service worker mínimo: guarda la "cáscara" de la app para abrir rápido.
// Los datos (api.php) nunca se guardan en caché.
const CACHE = 'plata-v6';
const SHELL = ['./', 'index.html', 'app.js?v=6', 'bg.js?v=6', 'style.css?v=6', 'manifest.json', 'icons/icon-192.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('api.php')) return;
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});

// ---- Avisos push ----
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  // Safari/iOS exige mostrar siempre una notificación al recibir un push.
  const note = r => caches.open('plata-meta').then(c => c.put('last-push', new Response(JSON.stringify({ at: Date.now(), result: r })))).catch(() => {});
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'Plata Amigos', {
      body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || '#/' },
    }).then(() => note('mostrado'), err => note('ERROR al mostrar: ' + (err && err.message))),
    self.clients.matchAll({ includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ pushed: true }))),
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#/';
  const url = new URL(hash, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope) && 'focus' in c) { c.postMessage({ go: hash }); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});
