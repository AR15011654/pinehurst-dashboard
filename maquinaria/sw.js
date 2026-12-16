/*
 * sw.js — Guarda la app en el teléfono para usarla sin conexión.
 * Cada vez que publiques cambios, aumenta VERSION.
 */
var VERSION = 'v1.10.0';
var CACHE = 'maquinaria-' + VERSION;
var ARCHIVOS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/config.js', './js/nube.js', './js/xlsx-leer.js', './js/xlsx-escribir.js', './js/qr.js', './js/cola.js', './js/inventario.js', './js/usuarios.js', './js/app.js',
  // Módulo 1 · Transfer
  './css/transfer.css', './js/transfer/db.js', './js/transfer/transfer.js',
  '../medicion-transfer/js/calculos.js', '../medicion-transfer/js/maquinas.js', '../medicion-transfer/js/xlsx-mini.js',
  '../medicion-transfer/js/importar-excel.js', '../medicion-transfer/js/admin.js',
  '../medicion-transfer/img/logo-blanco.png', '../medicion-transfer/img/logo-color.png', '../medicion-transfer/js/jsQR.js',
  '../medicion-transfer/icons/icon-192.png', '../medicion-transfer/icons/apple-touch-icon.png'
];
// Lector de códigos de barras para iPhone (se guarda para usarlo sin internet)
var EXTERNOS = ['https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ARCHIVOS.map(function (u) { return c.add(new Request(u, { cache: 'reload' })).catch(function () {}); })
      .concat(EXTERNOS.map(function (u) { return c.add(new Request(u, { mode: 'cors' })).catch(function () {}); })));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('maquinaria-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (EXTERNOS.indexOf(req.url) >= 0) {
    e.respondWith(caches.open(CACHE).then(function (c) {
      return c.match(req.url).then(function (r) { return r || fetch(req).then(function (x) { if (x.ok) c.put(req.url, x.clone()); return x; }); });
    }));
    return;
  }
  if (new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(req, { ignoreSearch: true }).then(function (enCache) {
      var red = fetch(req.url, { cache: 'no-cache' }).then(function (r) { if (r && r.ok) cache.put(req, r.clone()); return r; })
        .catch(function () { return req.mode === 'navigate' ? cache.match('./index.html') : enCache; });
      return enCache || red;
    });
  }));
});
