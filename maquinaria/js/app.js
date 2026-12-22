/*
 * app.js — Pantalla principal, navegación entre módulos y sesión.
 * Cada módulo es independiente: tiene su propia vista, sus tablas y su archivo JS.
 */
(function (root) {
  'use strict';
  var VERSION = 'v1.18.1';
  var VISTAS = {
    inicio: { titulo: 'Maquinaria', sub: 'Pinehurst MFG' },
    transfer: { titulo: 'Transfer', sub: 'Módulo 1', montar: function (el) { Transfer.montar(el); } },
    inventario: { titulo: 'Inventario', sub: 'Módulo 2', montar: function (el) { Inventario.montar(el); } },
    pit: { titulo: 'Auditoría PIT', sub: 'Módulo 3' },
    ajustes: { titulo: 'Auditoría de ajustes', sub: 'Módulo 4' },
    usuarios: { titulo: 'Usuarios', sub: 'Administración', soloAdmin: true, montar: function (el) { Usuarios.montar(el); } }
  };
  // Vista → módulo con permiso (las demás no piden permiso)
  var MODULO_DE = { transfer: 'transfer', inventario: 'inventario', pit: 'pit', ajustes: 'ajustes' };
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

  /** Vista del hash: "#transfer/calculo" → "transfer" (las subpantallas las maneja el módulo). */
  function vistaDelHash() { return (location.hash || '#inicio').slice(1).split('/')[0]; }
  function ir() {
    var v = vistaDelHash();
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
    var t = Transfer.resumen();
    $('st-transfer').innerHTML = t.total ? '<b>' + t.total + '</b> registros<br><small>' + (t.pendientes ? t.pendientes + ' por subir' : t.hoy + ' hoy') + '</small>' : 'Abrir';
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
      '<div class="card card-sesion"><p><b>Inicia sesión</b> para usar los módulos con la base de datos. Una sola sesión sirve para todos los módulos.</p>' +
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
      '<p class="nota">Una sola sesión para todos los módulos (Transfer, Inventario…).</p>' +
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
      d.querySelector('[data-a="salir"]').onclick = async function () {
        var pend = Transfer.pendientes();
        if (pend && !confirm('Hay ' + pend + ' registro' + (pend > 1 ? 's' : '') + ' de Transfer sin subir. Quedarán guardados en este celular y se subirán cuando alguien inicie sesión. ¿Cerrar sesión?')) return;
        await Nube.cerrarSesion(); d.close(); toast('Sesión cerrada.'); actualizar(); };
    } else {
      var f = d.querySelector('form');
      f.onsubmit = async function (e) {
        e.preventDefault();
        var b = f.querySelector('[type="submit"]'), al = f.querySelector('.alerta');
        b.disabled = true; b.textContent = 'Entrando…'; al.hidden = true;
        try {
          await Nube.iniciarSesion(f.elements.correo.value.trim(), f.elements.clave.value);
          d.close(); toast('Sesión iniciada.', 'ok'); actualizar(); Cola.sincronizar();
          if (Nube.nivel('inventario') >= 1) Inventario.descargar();
        } catch (err) { al.hidden = false; al.textContent = err.message; b.disabled = false; b.textContent = 'Entrar'; }
      };
    }
    d.showModal();
  }

  function actualizar() { pintarSesion(); ir(); }

  // ---------- Registros guardados en el celular (sin internet) ----------
  var NOMBRE_ESTADO = { pendiente: 'Pendiente', sincronizando: 'Sincronizando', sincronizado: 'Sincronizado', error: 'Error' };
  async function pintarCola() {
    var b = $('btn-cola'); if (!b) return;
    var r = await Cola.resumen().catch(function () { return null; });
    if (!r) { b.hidden = true; return; }
    var porEnviar = r.pendiente + r.sincronizando;
    b.hidden = !Nube.email() && !porEnviar && !r.error;
    b.className = 'pill pill-cola ' + (r.error ? 'pill-mal-fuerte' : porEnviar ? 'pill-aviso' : 'pill-ok');
    b.textContent = r.error ? '⚠ ' + r.error : r.sincronizando ? '⟳ ' + porEnviar : porEnviar ? '⏳ ' + porEnviar : '✓';
    b.title = r.error ? r.error + ' con error' : porEnviar ? porEnviar + ' por sincronizar' : 'Todo sincronizado';
    b.setAttribute('aria-label', 'Registros guardados en el celular: ' + b.title);
    var panel = document.querySelector('dialog.dlg-cola');
    if (panel) pintarPanelCola(panel);
  }
  async function pintarPanelCola(d) {
    var l = (await Cola.todos()).reverse(), r = await Cola.resumen();
    var cuerpo = d.querySelector('.cola-cuerpo');
    cuerpo.innerHTML =
      '<p class="nota">' + (navigator.onLine === false ? '<b>Sin conexión.</b> Lo guardado se enviará solo al volver internet.' : 'Con conexión.') +
      (r.mensaje && navigator.onLine !== false ? ' ' + esc(r.mensaje) : '') + '</p>' +
      '<div class="cola-resumen">' + ['pendiente', 'sincronizando', 'sincronizado', 'error'].map(function (k) {
        return '<span class="estado-sync es-' + k + '">' + NOMBRE_ESTADO[k] + ': ' + (r[k] || 0) + '</span>';
      }).join('') + '</div>' +
      (l.length ? '<ul class="lista-cola">' + l.map(function (x) {
        return '<li><div><b>' + esc(x.descripcion || x.tipo) + '</b><small>' + esc(new Date(x.creado).toLocaleString('es-HN', { dateStyle: 'short', timeStyle: 'short' })) +
          (x.intentos ? ' · ' + x.intentos + ' intento' + (x.intentos > 1 ? 's' : '') : '') + '</small>' +
          (x.error ? '<small class="error-campo">' + esc(x.error) + '</small>' : '') + '</div>' +
          '<span class="estado-sync es-' + x.estado + '">' + NOMBRE_ESTADO[x.estado] + '</span>' +
          (x.estado === 'error' ? '<span class="cola-acc"><button type="button" class="btn" data-reintentar="' + esc(x.id) + '">Reintentar</button>' +
            '<button type="button" class="btn btn-txt" data-descartar="' + esc(x.id) + '">Descartar</button></span>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="vacio">No hay registros guardados en este celular.</p>');
    cuerpo.querySelectorAll('[data-reintentar]').forEach(function (b) { b.onclick = function () { Cola.reintentar(b.getAttribute('data-reintentar')); }; });
    cuerpo.querySelectorAll('[data-descartar]').forEach(function (b) {
      b.onclick = function () { if (confirm('¿Descartar este registro? Se borrará de este celular y no llegará al servidor.')) Cola.descartar(b.getAttribute('data-descartar')); };
    });
  }
  function abrirCola() {
    var d = document.createElement('dialog'); d.className = 'dlg dlg-cola dlg-completo';
    d.innerHTML = '<div class="dlg-cab"><h3>Guardado en el celular</h3></div><div class="cola-cuerpo"></div>' +
      '<div class="acciones"><button type="button" class="btn btn-prim" data-a="sync">Sincronizar ahora</button><button type="button" class="btn" data-a="cerrar">Cerrar</button></div>';
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.querySelector('[data-a="sync"]').onclick = function () { Cola.reintentar().then(function () { pintarPanelCola(d); }); };
    d.showModal(); pintarPanelCola(d);
  }
  function permisosTexto() {
    if (Nube.esAdmin()) return 'administrador (todos)';
    var p = Nube.perfil() || {}, m = p.modulos || {};
    var t = Usuarios.MODULOS.filter(function (x) { return m[x.id]; }).map(function (x) { return x.nombre + ' (' + m[x.id] + ')'; });
    return t.length ? esc(t.join(', ')) : 'ninguno';
  }

  // ===== Instalar como app (PWA) =====
  var avisoInstalar = null;
  function esInstalada() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function esIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function esMovil() { return esIOS() || /android|mobile/i.test(navigator.userAgent); }
  function pintarInstalar() {
    var c = $('instalar'); if (!c) return;
    c.hidden = esInstalada() || !(avisoInstalar || esMovil());
  }
  function instruccionesInstalar() {
    var ios = esIOS();
    var android = '<div class="inst-grupo' + (!ios ? ' actual' : '') + '"><h4>Android (Chrome)</h4><ol class="pasos-instalar">' +
      '<li>Toca el menú <b>⋮</b> (arriba a la derecha).</li><li>Elige <b>Instalar aplicación</b> o <b>Agregar a pantalla principal</b>.</li><li>Confirma con <b>Instalar</b>.</li></ol></div>';
    var iphone = '<div class="inst-grupo' + (ios ? ' actual' : '') + '"><h4>iPhone (Safari)</h4><ol class="pasos-instalar">' +
      '<li>Abre esta página en <b>Safari</b>.</li><li>Toca <b>Compartir</b> (cuadro con flecha hacia arriba).</li><li>Elige <b>Agregar a inicio</b> y luego <b>Agregar</b>.</li></ol></div>';
    var d = document.createElement('dialog'); d.className = 'dlg';
    d.innerHTML = '<h3>Instalar la app</h3><p>Queda un ícono <b>Maquinaria</b> en la pantalla de inicio; se abre a pantalla completa y funciona sin internet.</p>' +
      (ios ? iphone + android : android + iphone) +
      '<div class="acciones"><button type="button" class="btn btn-prim" data-a="cerrar">Entendido</button></div>';
    document.body.appendChild(d); d.addEventListener('close', function () { d.remove(); });
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.showModal();
  }
  function instalar() {
    if (!avisoInstalar) { instruccionesInstalar(); return; }
    var ev = avisoInstalar; avisoInstalar = null;
    ev.prompt();
    Promise.resolve(ev.userChoice).then(function (r) { if (r && r.outcome === 'dismissed') avisoInstalar = null; pintarInstalar(); }, function () { pintarInstalar(); });
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); avisoInstalar = e; pintarInstalar(); });
  window.addEventListener('appinstalled', function () { avisoInstalar = null; pintarInstalar(); toast('App instalada. Ábrela desde el ícono Maquinaria.', 'ok'); });

  // ===== Pantalla clara / oscura =====
  var CLAVE_TEMA = 'maquinaria.tema';
  function temaGuardado() { try { var t = localStorage.getItem(CLAVE_TEMA); return t === 'oscuro' || t === 'auto' ? t : 'claro'; } catch (e) { return 'claro'; } }
  function oscuroSistema() { return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches); }
  function aplicarTema() {
    var p = temaGuardado(), t = p === 'auto' ? (oscuroSistema() ? 'oscuro' : 'claro') : p;
    document.documentElement.setAttribute('data-tema', t);
  }
  function elegirTema() {
    var actual = temaGuardado();
    var op = function (v, t, d) { return '<label class="op-tema"><input type="radio" name="tema" value="' + v + '"' + (actual === v ? ' checked' : '') + '><span><b>' + t + '</b><small>' + d + '</small></span></label>'; };
    var d = document.createElement('dialog'); d.className = 'dlg';
    d.innerHTML = '<h3>Pantalla</h3>' +
      op('claro', '☀ Clara', 'Fondo blanco') + op('oscuro', '🌙 Oscura', 'Fondo negro, cansa menos la vista con poca luz') +
      op('auto', '⚙ Automática', 'Igual que el celular') +
      '<p class="nota">Se guarda en este celular.</p><div class="acciones"><button type="button" class="btn btn-prim" data-a="cerrar">Listo</button></div>';
    document.body.appendChild(d); d.addEventListener('close', function () { d.remove(); });
    d.querySelectorAll('input[name="tema"]').forEach(function (r) {
      r.onchange = function () { try { localStorage.setItem(CLAVE_TEMA, r.value); } catch (e) {} aplicarTema(); };
    });
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.showModal();
  }
  if (window.matchMedia) { var mqOscuro = matchMedia('(prefers-color-scheme: dark)'); var alCambiarSistema = function () { if (temaGuardado() === 'auto') aplicarTema(); };
    if (mqOscuro.addEventListener) mqOscuro.addEventListener('change', alCambiarSistema); else if (mqOscuro.addListener) mqOscuro.addListener(alCambiarSistema); }
  aplicarTema();

  function iniciar() {
    $('version').textContent = VERSION;
    // Dentro de una pantalla de Transfer, "volver" regresa al inicio de Transfer; si no, al inicio de Maquinaria.
    $('btn-volver').onclick = function () { location.hash = /^#transfer\/./.test(location.hash) ? '#transfer' : '#inicio'; };
    $('btn-sesion').onclick = dialogoSesion;
    window.addEventListener('hashchange', ir);
    window.addEventListener('online', function () { pintarSesion(); pintarCola(); });
    window.addEventListener('offline', function () { pintarSesion(); pintarCola(); });
    $('btn-cola').onclick = abrirCola;
    $('btn-instalar').onclick = instalar; pintarInstalar();
    $('btn-tema').onclick = elegirTema;
    Cola.alCambiar(pintarCola);
    Cola.iniciar().then(pintarCola);
    Nube.alCambiar(function () { pintarSesion(); pintarCola(); if (vistaDelHash() === 'inicio') refrescarInicio(); });
    pintarSesion(); ir();
    if (Nube.email()) {
      // Permisos actualizados en cada apertura (sin conexión se usan los últimos guardados)
      Nube.cargarPerfil().then(function () { pintarSesion(); ir(); }, function () { /* sin conexión */ })
        .then(function () { if (Nube.nivel('inventario') >= 1) Inventario.descargar(); });
    }
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      // Actualización automática: busca versión nueva al abrir y al volver a la app; cuando la nueva
      // versión toma el control, recarga la página (si no hay una ventana abierta con datos a medias).
      var habiaVersion = !!navigator.serviceWorker.controller, recargando = false;
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
        reg.update().catch(function () {});
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') reg.update().catch(function () {}); });
      }).catch(function () {});
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!habiaVersion || recargando) return;
        var intentar = function () {
          if (document.querySelector('dialog[open]')) return setTimeout(intentar, 4000);
          recargando = true; location.reload();
        };
        intentar();
      });
    }
  }

  /** Título de la barra (lo usan las subpantallas de Transfer). */
  function titulo(t, sub) { $('titulo').textContent = t; $('subtitulo').textContent = sub || ''; }
  root.App = { toast: toast, instalar: instalar, titulo: titulo, iniciarSesion: dialogoSesion, refrescarInicio: function () { if ($('v-inicio') && !$('v-inicio').hidden) refrescarInicio(); } };
  document.addEventListener('DOMContentLoaded', iniciar);
})(self);
