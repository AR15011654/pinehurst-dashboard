/*
 * sw.js — Retiro de la app Medición Transfer (v4.0.0).
 * Transfer es ahora el módulo 1 de Pinehurst Maquinaria (../maquinaria/#transfer).
 * Los teléfonos que tenían la app anterior reciben este archivo: borra la copia guardada de la app,
 * se da de baja y lleva las ventanas abiertas a Maquinaria. No borra registros ni imágenes del catálogo.
 */
var VERSION = 'v4.0.0-retirada';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var claves = await caches.keys();
    await Promise.all(claves.filter(function (k) { return k.indexOf('medicion-transfer-') === 0; }).map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
    var ventanas = await self.clients.matchAll({ type: 'window' });
    await self.registration.unregister();
    ventanas.forEach(function (c) {
      var h = (new URL(c.url).hash || '').replace(/^#/, '');
      var destino = new URL('../maquinaria/#transfer' + (/^(calculo|validacion|pruebas|historial|catalogo)$/.test(h) ? '/' + h : ''), self.location.href).href;
      try { c.navigate(destino); } catch (err) { /* la página redirige sola */ }
    });
  })());
});
// Sin "fetch": todo se pide a la red (la página index.html solo redirige).
