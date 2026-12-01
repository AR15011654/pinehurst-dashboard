/*
 * cola.js — Registros guardados en el celular (IndexedDB) y sincronización con el servidor.
 *
 * Todo lo que el usuario guarda (escaneos, máquinas nuevas, cambios) entra primero aquí y
 * después se envía. Sin internet, queda "pendiente" y se envía solo al volver la conexión.
 *
 * Estados: pendiente → sincronizando → sincronizado   (o "error" si el servidor lo rechaza)
 * - Sin conexión o error del servidor (5xx): vuelve a "pendiente" y se reintenta solo.
 * - Rechazo del servidor (datos o permisos, 4xx): pasa a "error", se conserva y se puede reintentar.
 * - No hay duplicados: cada registro lleva su propio id (uuid) generado en el celular. Un escaneo
 *   reenviado se ignora (on conflict do nothing) y una máquina nueva reenviada se actualiza (upsert).
 */
(function (root) {
  'use strict';
  var BD = 'maquinaria-cola', VERSION_BD = 1, ALMACEN = 'registros';
  var DIAS_GUARDAR_SINCRONIZADOS = 3;
  var oyentes = [], alSincronizar = [], enCurso = null, temporizador = null, bdPromesa = null;
  var ultimoError = '';

  function abrir() {
    if (bdPromesa) return bdPromesa;
    bdPromesa = new Promise(function (ok, mal) {
      if (!root.indexedDB) return mal(new Error('Este navegador no permite guardar datos sin conexión (IndexedDB).'));
      var r = indexedDB.open(BD, VERSION_BD);
      r.onupgradeneeded = function () {
        var bd = r.result;
        if (!bd.objectStoreNames.contains(ALMACEN)) {
          var a = bd.createObjectStore(ALMACEN, { keyPath: 'id' });
          a.createIndex('estado', 'estado');
        }
      };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { bdPromesa = null; mal(r.error); };
    });
    return bdPromesa;
  }
  function operar(modo, fn) {
    return abrir().then(function (bd) {
      return new Promise(function (ok, mal) {
        var t = bd.transaction(ALMACEN, modo), req = fn(t.objectStore(ALMACEN));
        t.oncomplete = function () { ok(req ? req.result : undefined); };
        t.onerror = function () { mal(t.error); };
        t.onabort = function () { mal(t.error || new Error('No se pudo guardar en el celular.')); };
      });
    });
  }
  function avisar() { oyentes.forEach(function (fn) { try { fn(); } catch (e) { /* nada */ } }); }
  function uuid() {
    if (root.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  }

  async function todos() {
    var l = await operar('readonly', function (a) { return a.getAll(); });
    return (l || []).sort(function (x, y) { return String(x.creado).localeCompare(String(y.creado)); });
  }
  async function guardar(reg) { reg.actualizado = new Date().toISOString(); await operar('readwrite', function (a) { return a.put(reg); }); avisar(); return reg; }

  /**
   * Agrega un registro y trata de enviarlo de inmediato.
   * reg: { tipo: 'escaneo' | 'maquina', op: 'registrar' | 'crear' | 'editar', objetivo: id de la máquina, datos, descripcion }
   * Devuelve el registro con su estado final (sincronizado si había conexión).
   */
  async function agregar(reg) {
    reg.id = reg.id || uuid();
    reg.estado = 'pendiente'; reg.intentos = 0; reg.error = ''; reg.creado = new Date().toISOString();
    await guardar(reg);
    await sincronizar();
    var l = await todos();
    return l.find(function (x) { return x.id === reg.id; }) || reg;
  }

  function clasificar(e) {
    var s = e && e.status;
    if (s === 0 || s === undefined || s >= 500 || s === 408 || s === 429) return 'reintentar';
    if (s === 401 || e.message === 'sin-sesion') return 'sesion';
    return 'rechazado';
  }

  async function enviar(reg) {
    var d = reg.datos || {};
    if (reg.tipo === 'escaneo') {
      await Nube.api('POST', '/rest/v1/maquinas_escaneos', Object.assign({ id: reg.id }, d), { Prefer: 'resolution=ignore-duplicates,return=minimal' });
      return null;
    }
    if (reg.tipo === 'maquina' && reg.op === 'crear') {
      var c = await Nube.api('POST', '/rest/v1/maquinas?on_conflict=id', Object.assign({ id: reg.objetivo }, d), { Prefer: 'resolution=merge-duplicates,return=representation' });
      if (!c || !c[0]) throw Object.assign(new Error('El servidor no guardó la máquina (revisa tus permisos).'), { status: 403 });
      return c[0];
    }
    if (reg.tipo === 'maquina' && reg.op === 'editar') {
      var f = await Nube.api('PATCH', '/rest/v1/maquinas?id=eq.' + encodeURIComponent(reg.objetivo), d, { Prefer: 'return=representation' });
      if (!f || !f[0]) throw Object.assign(new Error('No se pudo guardar: la máquina no existe o tu usuario no puede editar el inventario.'), { status: 403 });
      return f[0];
    }
    if (reg.tipo === 'mesa') {
      // Transfer en la mesa (Individual / Doble). El id del registro evita aplicarlo dos veces.
      var r = await Nube.api('POST', '/rest/v1/rpc/registrar_mesa_transfer', {
        p_id: reg.id, p_maquina: reg.objetivo, p_montaje: d.montaje, p_pareja: d.pareja || null, p_registrado_en: d.registrado_en
      });
      return r || null;
    }
    throw Object.assign(new Error('Tipo de registro desconocido.'), { status: 400 });
  }

  async function sincronizarAhora() {
    if (!Nube.email()) { ultimoError = 'Inicia sesión para sincronizar.'; avisar(); return; }
    var lista = (await todos()).filter(function (r) { return r.estado === 'pendiente'; })
      .sort(function (a, b) { return String(a.creado || '').localeCompare(String(b.creado || '')); }); // en el orden en que se guardaron
    ultimoError = '';
    for (var i = 0; i < lista.length; i++) {
      var reg = lista[i];
      if (navigator.onLine === false) { ultimoError = 'Sin conexión.'; break; }
      reg.estado = 'sincronizando'; await guardar(reg);
      try {
        var fila = await enviar(reg);
        reg.estado = 'sincronizado'; reg.error = ''; reg.sincronizado_en = new Date().toISOString();
        await guardar(reg);
        alSincronizar.forEach(function (fn) { try { fn(reg, fila); } catch (e) { /* nada */ } });
      } catch (e) {
        reg.intentos = (reg.intentos || 0) + 1;
        var tipo = clasificar(e);
        reg.estado = tipo === 'rechazado' ? 'error' : 'pendiente';
        reg.error = tipo === 'sesion' ? 'Inicia sesión de nuevo para enviarlo.' : e.message;
        await guardar(reg);
        if (tipo !== 'rechazado') { ultimoError = reg.error; break; } // sin conexión o sesión: no seguir intentando ahora
      }
    }
    avisar();
  }

  /** Envía los pendientes. Si ya se está sincronizando, espera a que termine (no envía dos veces). */
  var otraVez = false;
  function sincronizar() {
    if (enCurso) { otraVez = true; return enCurso; }
    var ejecutar = async function () {
      do { otraVez = false; await sincronizarAhora(); } while (otraVez); // lo agregado mientras se enviaba también sale
    };
    var p = navigator.locks && navigator.locks.request ? navigator.locks.request('maquinaria-sincronizar', ejecutar) : ejecutar();
    enCurso = Promise.resolve(p).catch(function (e) { ultimoError = e.message; avisar(); }).then(function () { enCurso = null; });
    return enCurso;
  }
  function programar(ms) { clearTimeout(temporizador); temporizador = setTimeout(sincronizar, ms || 0); }

  async function reintentar(id) {
    var l = await todos();
    for (var i = 0; i < l.length; i++) {
      if ((!id && l[i].estado === 'error') || l[i].id === id) { l[i].estado = 'pendiente'; l[i].error = ''; await guardar(l[i]); }
    }
    return sincronizar();
  }
  async function descartar(id) { await operar('readwrite', function (a) { return a.delete(id); }); avisar(); }

  async function resumen() {
    var r = { pendiente: 0, sincronizando: 0, error: 0, sincronizado: 0, total: 0, mensaje: ultimoError };
    (await todos()).forEach(function (x) { r[x.estado] = (r[x.estado] || 0) + 1; r.total++; });
    return r;
  }
  /** Registros que todavía no llegan al servidor (para mostrarlos en pantalla). */
  async function sinEnviar(tipo, objetivo) {
    return (await todos()).filter(function (x) { return x.estado !== 'sincronizado' && (!tipo || x.tipo === tipo) && (!objetivo || x.objetivo === objetivo); });
  }

  async function iniciar() {
    try {
      var l = await todos(), limite = Date.now() - DIAS_GUARDAR_SINCRONIZADOS * 864e5;
      for (var i = 0; i < l.length; i++) {
        if (l[i].estado === 'sincronizando') { l[i].estado = 'pendiente'; await guardar(l[i]); } // se cerró la app a medio envío
        else if (l[i].estado === 'sincronizado' && new Date(l[i].sincronizado_en || 0).getTime() < limite) await descartar(l[i].id);
      }
    } catch (e) { ultimoError = e.message; avisar(); }
    root.addEventListener('online', function () { programar(500); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') programar(300); });
    setInterval(function () { if (navigator.onLine !== false) sincronizar(); }, 60000);
    programar(800);
  }

  root.Cola = {
    iniciar: iniciar, agregar: agregar, sincronizar: sincronizar, reintentar: reintentar, descartar: descartar,
    todos: todos, resumen: resumen, sinEnviar: sinEnviar, uuid: uuid,
    alCambiar: function (fn) { oyentes.push(fn); },
    alSincronizarRegistro: function (fn) { alSincronizar.push(fn); }
  };
})(self);
