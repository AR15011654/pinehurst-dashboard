/*
 * app.js — Pantalla principal, navegación entre módulos y sesión.
 * Cada módulo es independiente: tiene su propia vista, sus tablas y su archivo JS.
 */
(function (root) {
  'use strict';
  var VERSION = 'v1.0.0';
  var VISTAS = {
    inicio: { titulo: 'Maquinaria', sub: 'Pinehurst MFG' },
    inventario: { titulo: 'Inventario', sub: 'Módulo 2', montar: function (el) { Inventario.montar(el); } },
    pit: { titulo: 'Auditoría PIT', sub: 'Módulo 3' },
    ajustes: { titulo: 'Auditoría de ajustes', sub: 'Módulo 4' }
  };
  var $ = function (id) { return document.getElementById(id); };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function toast(msg, tipo) {
    var t = document.createElement('div');
    t.className = 'toast toast-' + (tipo || 'info'); t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(function () { t.classList.add('fuera'); setTimeout(function () { t.remove(); }, 400); }, 4000);
  }

  function ir() {
    var v = (location.hash || '#inicio').slice(1);
    if (!VISTAS[v]) v = 'inicio';
    Object.keys(VISTAS).forEach(function (k) { $('v-' + k).hidden = k !== v; });
    $('titulo').textContent = VISTAS[v].titulo;
    $('subtitulo').textContent = VISTAS[v].sub;
    $('btn-volver').hidden = v === 'inicio';
    if (VISTAS[v].montar) VISTAS[v].montar($('v-' + v));
    if (v === 'inicio') refrescarInicio();
    window.scrollTo(0, 0);
  }

  function refrescarInicio() {
    var r = Inventario.resumen();
    $('st-inventario').innerHTML = r.total ? '<b>' + r.total + '</b> máquinas<br><small>' + r.activas + ' activas</small>' : 'Abrir';
    var em = Nube.email();
    $('aviso-sesion').innerHTML = em ? '' :
      '<div class="card card-sesion"><p><b>Inicia sesión</b> para usar los módulos con la base de datos. La sesión es la misma de Transfer.</p>' +
      '<button type="button" class="btn btn-prim" id="btn-login2">Iniciar sesión</button></div>';
    if ($('btn-login2')) $('btn-login2').onclick = dialogoSesion;
  }

  function pintarSesion() {
    var em = Nube.email(), b = $('btn-sesion');
    b.textContent = em ? (Nube.esAdmin() ? 'Admin · ' : '') + em.split('@')[0] : 'Iniciar sesión';
    b.className = 'pill ' + (em ? (navigator.onLine ? 'pill-ok' : 'pill-aviso') : 'pill-mal');
    b.title = em ? em + (navigator.onLine ? '' : ' (sin conexión)') : 'Sin sesión';
  }

  function dialogoSesion() {
    var em = Nube.email(), cfg = Nube.config();
    var d = document.createElement('dialog'); d.className = 'dlg';
    d.innerHTML = em ?
      '<h3>Sesión</h3><p>Conectado como <b>' + esc(em) + '</b>' + (Nube.esAdmin() ? ' (administrador)' : '') + '.</p>' +
      '<p class="nota">La sesión se comparte con la app Transfer en este teléfono.</p>' +
      '<div class="acciones"><button type="button" class="btn btn-peligro" data-a="salir">Cerrar sesión</button><button type="button" class="btn" data-a="cerrar">Cerrar</button></div>' :
      '<form><h3>Iniciar sesión</h3>' +
      '<label>Correo<input name="correo" type="email" autocomplete="username" required value="' + esc(cfg.general) + '"></label>' +
      '<label>Contraseña<input name="clave" type="password" autocomplete="current-password" required></label>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">Entrar</button><button type="button" class="btn" data-a="cerrar">Cancelar</button></div></form>';
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    if (em) {
      d.querySelector('[data-a="salir"]').onclick = async function () { await Nube.cerrarSesion(); d.close(); toast('Sesión cerrada.'); actualizar(); };
    } else {
      var f = d.querySelector('form');
      f.onsubmit = async function (e) {
        e.preventDefault();
        var b = f.querySelector('[type="submit"]'), al = f.querySelector('.alerta');
        b.disabled = true; b.textContent = 'Entrando…'; al.hidden = true;
        try {
          await Nube.iniciarSesion(f.elements.correo.value.trim(), f.elements.clave.value);
          d.close(); toast('Sesión iniciada.', 'ok'); actualizar();
          Inventario.descargar();
        } catch (err) { al.hidden = false; al.textContent = err.message; b.disabled = false; b.textContent = 'Entrar'; }
      };
    }
    d.showModal();
  }

  function actualizar() { pintarSesion(); ir(); }

  function iniciar() {
    $('version').textContent = VERSION;
    $('lnk-transfer').href = (root.PINEHURST_CONFIG && PINEHURST_CONFIG.rutaTransfer) || '../medicion-transfer/';
    $('btn-volver').onclick = function () { location.hash = '#inicio'; };
    $('btn-sesion').onclick = dialogoSesion;
    window.addEventListener('hashchange', ir);
    window.addEventListener('online', pintarSesion);
    window.addEventListener('offline', pintarSesion);
    Nube.alCambiar(function () { pintarSesion(); if (!location.hash || location.hash === '#inicio') refrescarInicio(); });
    pintarSesion(); ir();
    if (Nube.email()) Inventario.descargar().catch(function () {});
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  root.App = { toast: toast, refrescarInicio: function () { if ($('v-inicio') && !$('v-inicio').hidden) refrescarInicio(); } };
  document.addEventListener('DOMContentLoaded', iniciar);
})(self);
