/*
 * app.js — Pantalla principal, navegación entre módulos y sesión.
 * Cada módulo es independiente: tiene su propia vista, sus tablas y su archivo JS.
 */
(function (root) {
  'use strict';
  var VERSION = 'v1.1.0';
  var VISTAS = {
    inicio: { titulo: 'Maquinaria', sub: 'Pinehurst MFG' },
    inventario: { titulo: 'Inventario', sub: 'Módulo 2', montar: function (el) { Inventario.montar(el); } },
    pit: { titulo: 'Auditoría PIT', sub: 'Módulo 3' },
    ajustes: { titulo: 'Auditoría de ajustes', sub: 'Módulo 4' },
    usuarios: { titulo: 'Usuarios', sub: 'Administración', soloAdmin: true, montar: function (el) { Usuarios.montar(el); } }
  };
  // Vista → módulo con permiso (las demás no piden permiso)
  var MODULO_DE = { inventario: 'inventario', pit: 'pit', ajustes: 'ajustes' };
  function permitido(v) {
    if (!Nube.email()) return true; // sin sesión: cada vista pide iniciar sesión
    if (VISTAS[v] && VISTAS[v].soloAdmin) return Nube.esAdmin();
    return !MODULO_DE[v] || Nube.nivel(MODULO_DE[v]) >= 1;
  }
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
    if (!permitido(v)) { toast('Tu usuario no tiene acceso a ese módulo.', 'mal'); v = 'inicio'; if (location.hash) history.replaceState(null, '', location.pathname); }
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
    var em = Nube.email(), visibles = 0;
    document.querySelectorAll('[data-modulo]').forEach(function (t) {
      var m = t.getAttribute('data-modulo'), n = m === 'usuarios' ? (Nube.esAdmin() ? 2 : 0) : Nube.nivel(m);
      t.hidden = em ? n === 0 : m === 'usuarios';
      if (!t.hidden) visibles++;
      var marca = t.querySelector('.m-solo');
      if (marca) marca.hidden = !(em && n === 1);
    });
    if (em && !visibles) {
      $('aviso-sesion').innerHTML = '<div class="card card-sesion"><p><b>Tu usuario no tiene módulos asignados.</b> Pide acceso al administrador.</p>' +
        '<button type="button" class="btn" id="btn-reintentar">Actualizar permisos</button></div>';
      $('btn-reintentar').onclick = function () { Nube.cargarPerfil().then(refrescarInicio, function (e) { toast(e.message === 'sin-sesion' ? 'Inicia sesión de nuevo.' : e.message, 'mal'); }); };
      return;
    }
    $('aviso-sesion').innerHTML = em ? '' :
      '<div class="card card-sesion"><p><b>Inicia sesión</b> para usar los módulos con la base de datos. La sesión es la misma de Transfer.</p>' +
      '<button type="button" class="btn btn-prim" id="btn-login2">Iniciar sesión</button></div>';
    if ($('btn-login2')) $('btn-login2').onclick = dialogoSesion;
  }

  function pintarSesion() {
    var em = Nube.email(), b = $('btn-sesion');
    var p = Nube.perfil();
    b.textContent = em ? (Nube.esAdmin() ? 'Admin · ' : '') + ((p && (p.nombre || p.usuario)) || em.split('@')[0]) : 'Iniciar sesión';
    b.className = 'pill ' + (em ? (navigator.onLine ? 'pill-ok' : 'pill-aviso') : 'pill-mal');
    b.title = em ? em + (navigator.onLine ? '' : ' (sin conexión)') : 'Sin sesión';
  }

  function dialogoSesion() {
    var em = Nube.email(), cfg = Nube.config();
    var d = document.createElement('dialog'); d.className = 'dlg';
    d.innerHTML = em ?
      '<h3>Sesión</h3><p>Conectado como <b>' + esc(em) + '</b>' + (Nube.esAdmin() ? ' (administrador)' : '') + '.</p>' +
      '<p class="nota">La sesión se comparte con la app Transfer en este teléfono.</p>' +
      (Nube.perfil() ? '<p class="nota">Módulos: ' + permisosTexto() + '</p>' : '') +
      '<div class="acciones"><button type="button" class="btn btn-peligro" data-a="salir">Cerrar sesión</button><button type="button" class="btn" data-a="cerrar">Cerrar</button></div>' :
      '<form><h3>Iniciar sesión</h3>' +
      '<label>Usuario<input name="correo" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required placeholder="ej. jlopez"></label>' +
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
          if (Nube.nivel('inventario') >= 1) Inventario.descargar();
        } catch (err) { al.hidden = false; al.textContent = err.message; b.disabled = false; b.textContent = 'Entrar'; }
      };
    }
    d.showModal();
  }

  function actualizar() { pintarSesion(); ir(); }
  function permisosTexto() {
    if (Nube.esAdmin()) return 'administrador (todos)';
    var p = Nube.perfil() || {}, m = p.modulos || {};
    var t = Usuarios.MODULOS.filter(function (x) { return m[x.id]; }).map(function (x) { return x.nombre + ' (' + m[x.id] + ')'; });
    return t.length ? esc(t.join(', ')) : 'ninguno';
  }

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
    if (Nube.email()) {
      // Permisos actualizados en cada apertura (sin conexión se usan los últimos guardados)
      Nube.cargarPerfil().then(function () { pintarSesion(); ir(); }, function () { /* sin conexión */ })
        .then(function () { if (Nube.nivel('inventario') >= 1) Inventario.descargar(); });
    }
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  root.App = { toast: toast, refrescarInicio: function () { if ($('v-inicio') && !$('v-inicio').hidden) refrescarInicio(); } };
  document.addEventListener('DOMContentLoaded', iniciar);
})(self);
