/*
 * nube.js — Sesión y acceso a Supabase (REST).
 * Una sola sesión para todos los módulos (Transfer incluido). La clave de localStorage es la que usaba
 * la app Medición Transfer, así los teléfonos que ya tenían sesión no tienen que volver a entrar.
 */
(function (root) {
  'use strict';
  var LS_SES = 'transfer.sesion.v1';
  var LS_PERFIL = 'maquinaria.perfil.v1';
  var NIVELES = { ver: 1, usar: 2 };
  var oyentes = [];

  function leerLS(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function guardarLS(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function avisar() { oyentes.forEach(function (fn) { try { fn(); } catch (e) { /* nada */ } }); }

  function config() {
    var c = root.PINEHURST_CONFIG || {};
    return {
      url: String(c.supabaseUrl || '').trim().replace(/\/+$/, ''),
      key: String(c.supabaseAnonKey || '').trim(),
      general: String(c.usuarioGeneral || '').trim().toLowerCase(),
      dominio: String(c.dominioUsuarios || 'pinehurstmfg.com').trim().toLowerCase(),
      admins: (c.administradores || []).map(function (x) { return String(x).trim().toLowerCase(); })
    };
  }
  // Se lee siempre de localStorage: si Transfer renovó la sesión, aquí se usa la más reciente.
  function sesion() { return leerLS(LS_SES, null); }
  function email() { var s = sesion(); return s && s.email ? s.email : ''; }
  /** "jlopez" → "jlopez@pinehurstmfg.com"; un correo completo se deja igual. */
  function correoDe(usuario) {
    var u = String(usuario || '').trim().toLowerCase();
    return u && u.indexOf('@') < 0 ? u + '@' + config().dominio : u;
  }

  // ---------- Perfil y permisos por módulo ----------
  function perfil() {
    var p = leerLS(LS_PERFIL, null), e = email().toLowerCase();
    return p && e && p.email === e ? p.perfil : null;
  }
  function esAdmin() {
    var e = email().toLowerCase(); if (!e) return false;
    if (config().admins.indexOf(e) >= 0) return true;
    var p = perfil(); return !!(p && p.es_admin && p.activo);
  }
  /** Nivel en un módulo: 0 sin acceso · 1 ver · 2 usar. */
  function nivel(modulo) {
    if (!email()) return 0;
    if (esAdmin()) return 2;
    var p = perfil();
    if (!p) return 0;
    if (!p.activo || !p.modulos) return 0;
    return NIVELES[p.modulos[modulo]] || 0;
  }
  function puede(modulo) { return nivel(modulo) >= 2; }
  async function cargarPerfil() {
    var e = email().toLowerCase();
    if (!e) return null;
    var filas = await api('GET', '/rest/v1/perfiles?select=*&email=eq.' + encodeURIComponent(e));
    var p = filas && filas[0] ? filas[0] : null;
    guardarLS(LS_PERFIL, { email: e, perfil: p, fecha: new Date().toISOString() });
    avisar();
    return p;
  }

  function guardarSesion(j) {
    var prev = sesion();
    guardarLS(LS_SES, {
      access: j.access_token, refresh: j.refresh_token,
      exp: Date.now() + Math.max(60, (j.expires_in || 3600) - 60) * 1000,
      email: j.user && j.user.email ? j.user.email : (prev && prev.email) || ''
    });
  }
  function cerrarLocal() { localStorage.removeItem(LS_SES); localStorage.removeItem(LS_PERFIL); avisar(); }

  async function iniciarSesion(correo, clave) {
    var c = config(), r;
    correo = correoDe(correo);
    try {
      r = await fetch(c.url + '/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: correo, password: clave })
      });
    } catch (e) { throw new Error('Sin conexión. Revisa el internet.'); }
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) {
      var m = j.error_description || j.msg || j.message || '';
      if (/invalid/i.test(m)) m = 'Usuario o contraseña incorrectos.';
      if (/banned/i.test(m)) m = 'Este usuario está desactivado. Habla con el administrador.';
      throw new Error(m || 'No se pudo iniciar sesión (' + r.status + ').');
    }
    guardarSesion(j); avisar();
    try { await cargarPerfil(); } catch (e) { /* se reintenta después */ }
    return email();
  }

  async function cerrarSesion() {
    var c = config(), s = sesion();
    if (s) { try { await fetch(c.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: c.key, Authorization: 'Bearer ' + s.access } }); } catch (e) { /* sin red */ } }
    cerrarLocal();
  }

  var renovando = null;
  async function sesionValida() {
    var s = sesion();
    if (!s) return null;
    if (Date.now() < s.exp) return s;
    if (renovando) return renovando;
    renovando = (async function () {
      var c = config(), r;
      try {
        r = await fetch(c.url + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: s.refresh })
        });
      } catch (e) { return null; }
      if (!r.ok) {
        // Otra pestaña (o Transfer) pudo renovarla primero: se usa esa si ya es válida.
        var otra = sesion();
        if (otra && otra.refresh !== s.refresh && Date.now() < otra.exp) return otra;
        cerrarLocal(); return null;
      }
      guardarSesion(await r.json());
      return sesion();
    })();
    try { return await renovando; } finally { renovando = null; }
  }

  /** Agrega el código HTTP al error (0 = sin conexión) para decidir si se reintenta. */
  function conEstado(e, status) { e.status = status; return e; }

  async function api(metodo, ruta, cuerpo, extra) {
    var c = config();
    var s = await sesionValida();
    if (!s) throw conEstado(new Error('sin-sesion'), navigator.onLine === false ? 0 : 401);
    var h = { apikey: c.key, Authorization: 'Bearer ' + s.access, 'Content-Type': 'application/json' };
    Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
    var r;
    try { r = await fetch(c.url + ruta, { method: metodo, headers: h, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) }); }
    catch (e) { throw conEstado(new Error('Sin conexión con la base de datos.'), 0); }
    if (r.status === 401) { cerrarLocal(); throw conEstado(new Error('sin-sesion'), 401); }
    if (!r.ok) {
      var t = await r.text().catch(function () { return ''; }), msg = t;
      try { var j = JSON.parse(t); msg = j.message || j.hint || t; } catch (e) { /* texto */ }
      if (r.status === 404 || /does not exist|schema cache/i.test(msg)) msg = 'La tabla no existe todavía. Ejecuta el script SQL del módulo en Supabase. (' + msg + ')';
      throw conEstado(new Error('Error ' + r.status + ': ' + msg), r.status);
    }
    if (r.status === 204) return null;
    var txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }

  /** Llama una función Edge de Supabase (p. ej. "usuarios"). */
  async function funcion(nombre, cuerpo) {
    var c = config();
    var s = await sesionValida();
    if (!s) throw conEstado(new Error('sin-sesion'), navigator.onLine === false ? 0 : 401);
    var r;
    try {
      r = await fetch(c.url + '/functions/v1/' + nombre, {
        method: 'POST', headers: { apikey: c.key, Authorization: 'Bearer ' + s.access, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo || {})
      });
    } catch (e) { throw conEstado(new Error('Sin conexión con la base de datos.'), 0); }
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) { var er = conEstado(new Error(j.error || j.message || ('Error ' + r.status + ' en la función ' + nombre + '.')), r.status); er.codigo = j.codigo; throw er; }
    return j;
  }

  /** Descarga todas las filas de una consulta, en páginas de 1000. */
  async function todas(ruta) {
    var out = [], desde = 0, paso = 1000;
    for (;;) {
      var lote = await api('GET', ruta, undefined, { Range: desde + '-' + (desde + paso - 1), 'Range-Unit': 'items' });
      out = out.concat(lote || []);
      if (!lote || lote.length < paso) return out;
      desde += paso;
    }
  }

  window.addEventListener('storage', function (e) { if (e.key === LS_SES) avisar(); });

  root.Nube = {
    config: config, sesion: sesion, email: email, esAdmin: esAdmin, correoDe: correoDe,
    perfil: perfil, nivel: nivel, puede: puede, cargarPerfil: cargarPerfil, funcion: funcion,
    iniciarSesion: iniciarSesion, cerrarSesion: cerrarSesion, api: api, todas: todas, sesionValida: sesionValida,
    alCambiar: function (fn) { oyentes.push(fn); },
    leerLS: leerLS, guardarLS: guardarLS
  };
})(self);
