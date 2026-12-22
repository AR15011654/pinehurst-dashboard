/*
 * inventario.js — Módulo 2: Inventario de máquinas (pensado primero para el celular).
 * - Ver: lista, búsqueda, filtros (tipo, estado, línea, área, relevo), escanear QR/barras, ficha con
 *   último mantenimiento (sistema de mantenimiento, solo lectura), último escaneo y últimas 5 ubicaciones.
 * - Registrar escaneo (ver o usar): guarda fecha, hora, máquina y ubicación; funciona sin internet.
 * - Usar: agregar, editar e importar el Excel. Lo guardado sin internet queda pendiente y se sincroniza solo.
 */
(function (root) {
  'use strict';
  var LS_INV = 'maquinaria.inventario.v1';
  var LS_MANT = 'maquinaria.mantenimiento.v1';
  var LS_ESC = 'maquinaria.escaneos.v1';
  var TABLA = 'maquinas';
  var CAMPOS = ['asset_id', 'qr', 'serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado', 'es_relevo', 'notas', 'extra',
    'area', 'maquina_especial', 'especial_operacion', 'especial_estilo', 'especial_linea'];
  var AREAS = [['COSTURA', 'Costura'], ['PLOTTER', 'Plotter'], ['SERIGRAFIA', 'Serigrafía'], ['BORDADO', 'Bordado'], ['CORTE', 'Corte'], ['SUBLIMADO', 'Sublimado'], ['STAGING', 'Staging']];
  var NOMBRE_AREA = {}; AREAS.forEach(function (a) { NOMBRE_AREA[a[0]] = a[1]; });
  var ETIQUETAS = {
    asset_id: 'Asset ID', qr: 'QR', serie: 'Serie', tipo: 'Tipo de máquina', grupo: 'Grupo', fabricante: 'Fabricante',
    modelo: 'Modelo', linea: 'Línea / ubicación', estacion: 'Estación', estado: 'Estado', es_relevo: 'Máquina de relevo (PIT)', fuera_servicio: 'Fuera de servicio', notas: 'Notas',
    area: 'Área', maquina_especial: 'Máquina especial', especial_operacion: 'Operación', especial_estilo: 'Estilo', especial_linea: 'Línea (máquina especial)',
    mesa_montaje: 'Mesa (transfer)', mesa_pareja: 'Otra máquina de la mesa', alimentacion: 'Alimentación (lockstitch)', puntada_seguridad: 'Puntada de seguridad (overlock)',
    neumatica: 'Neumática', caparazon_serie: 'Serie del caparazón', caparazon_fabricante: 'Fabricante del caparazón', caparazon_modelo: 'Modelo del caparazón'
  };
  // Encabezados del Excel → campo. Lo que no esté aquí se guarda en "extra".
  var COLUMNAS_EXCEL = {
    'ASSET ID': 'asset_id', 'ASSET': 'asset_id', 'QR': 'qr', 'SERIE': 'serie', 'TIPO DE MAQUINA': 'tipo', 'TIPO': 'tipo',
    'GRUPO': 'grupo', 'FABRICANTE': 'fabricante', 'MODEL': 'modelo', 'MODELO': 'modelo', 'HOME LOCATION': 'linea',
    'LINEA': 'linea', 'UBICACION': 'linea', 'STATION': 'estacion', 'ESTACION': 'estacion', 'ESTADO': 'estado',
    'GRUPO DE MAQUINA': 'grupo', 'AREA': 'area', 'MAQUINA ESPECIAL': 'maquina_especial', 'OPERACION': 'especial_operacion', 'ESTILO': 'especial_estilo'
  };
  // Columnas del Excel que no se guardan (cambian en cada exportación y no describen la máquina).
  var COLUMNAS_IGNORAR = ['ACTUALIZADO POR ULTIMA VEZ'];
  var ESTADOS = ['ACTIVO', 'INACTIVO', 'REPARACION', 'BAJA'];
  var PAGINA = 60;
  var MANT_VIGENCIA_MS = 30 * 60000;

  var cache = Nube.leerLS(LS_INV, null) || { fecha: null, filas: [] };
  var mant = Nube.leerLS(LS_MANT, null) || { fecha: null, estado: '', mensaje: '', porId: {} };
  var escCache = Nube.leerLS(LS_ESC, null) || {};
  var pendientes = { maquinas: [], escaneos: [], mesas: [] };
  var estado = { cargando: false, error: '', filtro: { q: '', tipo: '', estado: '', linea: '', area: '', relevo: false }, mostrar: PAGINA };
  var cont = null;

  // ---------- utilidades ----------
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sinAcentos(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function norm(s) { return sinAcentos(s).toUpperCase().replace(/\s+/g, ' ').trim(); }
  function txt(v) { return v == null ? '' : String(v).trim(); }
  function fechaHora(f) { if (!f) return ''; var d = new Date(f); return isNaN(d) ? '' : d.toLocaleString('es-HN', { dateStyle: 'short', timeStyle: 'short' }); }
  function fechaLarga(f) { if (!f) return ''; var d = new Date(f); return isNaN(d) ? '' : d.toLocaleString('es-HN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function fechaSola(f) { if (!f) return ''; var d = new Date(String(f).length === 10 ? f + 'T12:00:00' : f); return isNaN(d) ? '' : d.toLocaleDateString('es-HN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function hace(f) {
    var s = (Date.now() - new Date(f).getTime()) / 1000; if (isNaN(s)) return '';
    if (s < 90) return 'hace un momento'; if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h'; return 'hace ' + Math.round(s / 86400) + ' días';
  }
  function nombreMaq(m) { return m.serie || (m.qr ? 'QR ' + QR.codigo(m.qr) : (m.asset_id ? 'Asset ' + QR.codigo(m.asset_id) : 'Sin serie')); }
  function claseEstado(e) { e = norm(e); return e === 'ACTIVO' ? 'ok' : (e === 'BAJA' || e === 'DESCARTADO' ? 'mal' : (e ? 'aviso' : 'gris')); }
  function guardarLS(k, v) { try { Nube.guardarLS(k, v); } catch (e) { /* sin espacio: queda en memoria */ } }
  function guardarCache() { guardarLS(LS_INV, cache); }
  function toast(m, tipo) { if (root.App && App.toast) App.toast(m, tipo); }
  function puede() { return Nube.puede('inventario'); }
  function areaValida(v) { v = norm(v); return NOMBRE_AREA[v] ? v : null; }
  function textoUbicacion(o) {
    return [o.area ? NOMBRE_AREA[o.area] || o.area : '', o.linea, o.estacion ? 'Est. ' + o.estacion : ''].filter(Boolean).join(' · ') || 'Sin ubicación';
  }
  function dialogo(html, clase) {
    var d = document.createElement('dialog');
    d.className = 'dlg ' + (clase || '');
    d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.showModal();
    return d;
  }
  function msgError(e) { return e.message === 'sin-sesion' ? 'Inicia sesión de nuevo.' : e.message; }

  // ---------- datos ----------
  function lista() { return cache.filas; }
  function buscarId(id) { return lista().find(function (x) { return x.id === id; }) || null; }

  /** Aplica sobre la copia local los cambios guardados en el celular que aún no llegan al servidor. */
  async function aplicarPendientes() {
    try {
      pendientes.maquinas = await Cola.sinEnviar('maquina');
      pendientes.escaneos = await Cola.sinEnviar('escaneo');
      pendientes.mesas = (await Cola.sinEnviar('mesa')).sort(function (a, b) { return String(a.creado).localeCompare(String(b.creado)); });
    } catch (e) { pendientes = { maquinas: [], escaneos: [], mesas: [] }; }
    pendientes.maquinas.forEach(function (p) {
      var m = buscarId(p.objetivo);
      if (!m) { m = { id: p.objetivo, extra: {}, creado: p.creado }; cache.filas.push(m); }
      Object.assign(m, p.datos, { _pendiente: p.estado });
    });
    pendientes.escaneos.forEach(function (p) {
      var m = buscarId(p.objetivo); if (!m) return;
      if (!m.ultimo_escaneo_en || p.datos.escaneado_en > m.ultimo_escaneo_en) {
        m.ultimo_escaneo_en = p.datos.escaneado_en; m.ultimo_escaneo_por = Nube.email();
        if (puede()) { ['area', 'linea', 'estacion', 'alimentacion', 'puntada_seguridad'].forEach(function (k) { if (p.datos[k]) m[k] = p.datos[k]; }); }
      }
    });
    pendientes.mesas.forEach(function (p) { if (p.estado !== 'error') aplicarMesaLocal(p.objetivo, p.datos.montaje, p.datos.pareja, p.estado); });
  }

  // ---------- clasificaciones opcionales por tipo de máquina ----------
  // Lockstitch: tipo de alimentación (opcional) · Overlock: puntada de seguridad (un solo botón;
  // si no se marca, se entiende que NO tiene puntada de seguridad).
  function esLockstitch(m) { return !!m && /LOCKSTITCH/.test(norm(m.tipo)); }
  function esOverlock(m) { return !!m && /OVERLOCK/.test(norm(m.tipo)); }
  var CLASIF = [
    { campo: 'alimentacion', titulo: 'Tipo de alimentación', tipo: 'Lockstitch', aplica: esLockstitch, sinReg: 'Alimentación sin registrar',
      opciones: [['COMBINADA', 'Alimentación combinada', '⇄', 'Alim. combinada'], ['IA', 'IA', 'IA', 'IA']] },
    { campo: 'puntada_seguridad', titulo: 'Puntada de seguridad', tipo: 'Overlock', aplica: esOverlock, casilla: true, porDefecto: 'NO',
      opciones: [['SI', 'Con puntada de seguridad', '✓', 'Puntada seg.'], ['NO', 'Sin puntada de seguridad', '', '']] }
  ];
  var ALIMENTACION = CLASIF[0].opciones;
  function valorClasif(c, v) { return v || c.porDefecto || null; }
  function nombreClasif(c, v) { v = valorClasif(c, v); var o = c.opciones.filter(function (x) { return x[0] === v; })[0]; return o ? o[1] : 'Sin registrar'; }
  function nombreAlim(v) { return nombreClasif(CLASIF[0], v); }
  function clasifDe(m) { return CLASIF.filter(function (c) { return c.aplica(m); }); }
  function htmlSeccionClasif(c, m, editable) {
    var actual = nombreClasif(c, m[c.campo]);
    if (!editable) {
      return '<h4>' + c.titulo + '</h4><p class="mesa-actual"><b>' + esc(actual) + '</b></p>' +
        '<p class="nota">Solo quien puede editar el inventario cambia ' + c.titulo.toLowerCase() + '.</p>';
    }
    if (c.casilla) {
      var si = c.opciones[0];
      return '<h4>' + c.titulo + '</h4>' +
        '<div class="mesa-opciones" data-clasif="' + c.campo + '" style="grid-template-columns:1fr">' +
        '<label class="op-mesa"><input type="checkbox" name="' + c.campo + '" value="' + si[0] + '"' + (m[c.campo] === si[0] ? ' checked' : '') + '>' +
        '<span class="op-mesa-ico" aria-hidden="true">' + si[2] + '</span><span><b>' + si[1] + '</b><small>Si no se marca: sin puntada de seguridad</small></span></label></div>';
    }
    return '<h4>' + c.titulo + ' <small>(opcional)</small></h4>' +
      '<p class="nota">Ahora: <b>' + esc(actual) + '</b> · toca una opción para marcarla y tócala otra vez para quitarla.</p>' +
      '<div class="mesa-opciones" data-clasif="' + c.campo + '" role="radiogroup" aria-label="' + c.titulo + '">' +
      c.opciones.map(function (a) {
        return '<label class="op-mesa"><input type="radio" name="' + c.campo + '" value="' + a[0] + '"' + (m[c.campo] === a[0] ? ' checked' : '') + '>' +
          '<span class="op-mesa-ico" aria-hidden="true">' + a[2] + '</span><span><b>' + a[1] + '</b><small>' + c.tipo + '</small></span></label>';
      }).join('') + '</div>';
  }
  /** Las opciones se marcan y se desmarcan tocándolas (tocar la ya marcada la quita). */
  function enlazarClasif(f) {
    CLASIF.forEach(function (c) {
      if (c.casilla) return;
      var ins = f.querySelectorAll('input[type="radio"][name="' + c.campo + '"]'); if (!ins.length) return;
      var ult = (f.querySelector('input[name="' + c.campo + '"]:checked') || {}).value || null;
      ins.forEach(function (inp) {
        inp.addEventListener('click', function () {
          if (inp.value === ult) { inp.checked = false; ult = null; } else ult = inp.value;
        });
      });
    });
  }
  function htmlSeccionAlim(m, editable) { return clasifDe(m).map(function (c) { return htmlSeccionClasif(c, m, editable); }).join(''); }
  function tagsClasif(m) {
    return clasifDe(m).map(function (c) { var o = c.opciones.filter(function (x) { return x[0] === m[c.campo]; })[0]; return o && o[3] ? ' <em class="tag tag-mesa">' + o[3] + '</em>' : ''; }).join('');
  }

  // ---------- condición en piso: Fuera de servicio / Máquina PIT (todas las máquinas) ----------
  // Dos botones independientes: se marcan y se desmarcan con un toque. No cambian el Estado.
  var CONDICION = [['fuera_servicio', 'Fuera de servicio', '⛔', 'No se está usando'], ['es_relevo', 'Máquina PIT', 'PIT', 'De relevo']];
  function htmlSeccionCondicion(m, editable) {
    if (!editable) {
      var hay = CONDICION.filter(function (c) { return m[c[0]]; }).map(function (c) { return c[1]; });
      return '<h4>Condición</h4><p class="mesa-actual"><b>' + esc(hay.length ? hay.join(' · ') : 'Ninguna marcada') + '</b></p>' +
        '<p class="nota">Solo quien puede editar el inventario cambia la condición.</p>';
    }
    return '<h4>Condición <small>(opcional)</small></h4>' +
      '<p class="nota">Toca una opción para marcarla y tócala otra vez para quitarla.</p>' +
      '<div class="mesa-opciones" data-condicion>' +
      CONDICION.map(function (c) {
        return '<label class="op-mesa op-cond-' + c[0] + '"><input type="checkbox" name="' + c[0] + '"' + (m[c[0]] ? ' checked' : '') + '>' +
          '<span class="op-mesa-ico" aria-hidden="true">' + c[2] + '</span><span><b>' + c[1] + '</b><small>' + c[3] + '</small></span></label>';
      }).join('') + '</div>';
  }

  // ---------- transfer en la mesa: Individual / Doble ----------
  function esTransfer(m) { return !!m && /TRANSFER/.test(norm(m.tipo)); }
  function textoMesa(m) {
    if (!esTransfer(m)) return '';
    if (m.mesa_montaje === 'INDIVIDUAL') return 'Individual';
    if (m.mesa_montaje === 'DOBLE') { var p = buscarId(m.mesa_pareja); return 'Doble con ' + (p ? nombreMaq(p) : 'otra máquina'); }
    return 'Sin registrar';
  }
  /** Igual que el servidor: enlaza las dos máquinas y saca de su mesa anterior a quien corresponda. */
  function aplicarMesaLocal(aId, montaje, bId, pend) {
    var a = buscarId(aId), b = bId ? buscarId(bId) : null;
    if (!a) return;
    var soltar = function (x) { if (x && x !== a && x !== b) { x.mesa_montaje = null; x.mesa_pareja = null; } };
    if (a.mesa_pareja && a.mesa_pareja !== bId) soltar(buscarId(a.mesa_pareja));
    if (b && b.mesa_pareja && b.mesa_pareja !== aId) soltar(buscarId(b.mesa_pareja));
    a.mesa_montaje = montaje; a.mesa_pareja = montaje === 'DOBLE' ? bId : null;
    if (b) { b.mesa_montaje = 'DOBLE'; b.mesa_pareja = aId; }
  }

  async function descargar() {
    if (estado.cargando) return;
    estado.cargando = true; estado.error = ''; pintar();
    try {
      var filas = await Nube.todas('/rest/v1/' + TABLA + '?select=*&order=tipo.asc.nullslast,serie.asc.nullslast');
      cache = { fecha: new Date().toISOString(), filas: filas };
      await aplicarPendientes();
      guardarCache();
      if (!mant.fecha || Date.now() - new Date(mant.fecha) > MANT_VIGENCIA_MS) consultarMantenimiento(lista()).then(pintar);
    } catch (e) {
      estado.error = e.message === 'sin-sesion' ? 'Inicia sesión para ver el inventario.' :
        (e.status === 0 && cache.fecha ? 'Sin conexión: se muestra la última copia descargada.' : msgError(e));
      await aplicarPendientes();
    }
    estado.cargando = false; pintar();
    if (root.App && App.refrescarInicio) App.refrescarInicio();
  }

  // ---------- último mantenimiento (sistema de mantenimiento, solo lectura) ----------
  /** Consulta el sistema de mantenimiento para las máquinas dadas (en lotes de 500). */
  async function consultarMantenimiento(maquinas) {
    if (navigator.onLine === false || !maquinas.length) return;
    try {
      for (var i = 0; i < maquinas.length; i += 500) {
        var lote = maquinas.slice(i, i + 500).map(function (m) { return { id: m.id, asset: m.asset_id || '', qr: m.qr || '', serie: m.serie || '' }; });
        var r = await Nube.funcion('mantenimiento', { maquinas: lote });
        var vistos = {};
        (r.resultados || []).forEach(function (x) { vistos[x.id] = 1; mant.porId[x.id] = { u: x.ultimo_mantenimiento_en || null, p: x.proximo_mantenimiento || null, f: x.frecuencia || null, c: r.consultado_en }; });
        lote.forEach(function (m) { if (!vistos[m.id]) mant.porId[m.id] = { noEncontrada: true, c: r.consultado_en }; });
      }
      if (maquinas.length > 1) mant.fecha = new Date().toISOString();
      mant.estado = 'ok'; mant.mensaje = '';
    } catch (e) {
      mant.estado = e.codigo === 'sin-configurar' || e.codigo === 'sin-consulta' ? 'sin-configurar' : 'error';
      mant.mensaje = e.status === 0 ? '' : msgError(e);
    }
    guardarLS(LS_MANT, mant);
  }
  function htmlMantenimiento(m) {
    var x = mant.porId[m.id];
    if (x && !x.noEncontrada) {
      return '<b>' + (x.u ? esc(fechaLarga(x.u)) : 'Sin mantenimientos finalizados') + '</b>' +
        (x.p ? '<small>Próximo: ' + esc(fechaSola(x.p)) + (x.f ? ' · ' + esc(x.f.toLowerCase()) : '') + '</small>' : '') +
        '<small class="fuente">Sistema de mantenimiento · consultado ' + esc(hace(x.c)) + '</small>';
    }
    if (x && x.noEncontrada) return '<b>No encontrada en el sistema de mantenimiento</b><small class="fuente">Se busca por Asset ID, QR o serie.</small>';
    if (mant.estado === 'sin-configurar') return '<b>No disponible</b><small class="fuente">Falta configurar la conexión con el sistema de mantenimiento.</small>';
    if (mant.estado === 'error' && mant.mensaje) return '<b>No disponible</b><small class="fuente">' + esc(mant.mensaje) + '</small>';
    return '<b>' + (navigator.onLine === false ? 'Sin conexión' : 'Consultando…') + '</b><small class="fuente">Sistema de mantenimiento</small>';
  }

  // ---------- historial de escaneos ----------
  async function escaneosDe(m, refrescar) {
    if (refrescar && navigator.onLine !== false) {
      try {
        escCache[m.id] = await Nube.api('GET', '/rest/v1/maquinas_escaneos?select=id,escaneado_en,usuario,area,linea,estacion&maquina_id=eq.' + encodeURIComponent(m.id) + '&order=escaneado_en.desc&limit=5') || [];
        var ids = Object.keys(escCache); if (ids.length > 300) delete escCache[ids[0]];
        guardarLS(LS_ESC, escCache);
      } catch (e) { /* se usa la copia guardada */ }
    }
    var locales = (await Cola.sinEnviar('escaneo', m.id)).map(function (p) {
      return Object.assign({ id: p.id, usuario: Nube.email(), _estado: p.estado, _error: p.error }, p.datos);
    });
    var srv = (escCache[m.id] || []).filter(function (s) { return !locales.some(function (l) { return l.id === s.id; }); });
    return locales.concat(srv).sort(function (a, b) { return String(b.escaneado_en).localeCompare(String(a.escaneado_en)); }).slice(0, 5);
  }
  function htmlEscaneos(l) {
    if (!l.length) return '<p class="nota">Todavía no hay escaneos registrados.</p>';
    return '<ol class="lista-ubic">' + l.map(function (s, i) {
      return '<li' + (i === 0 ? ' class="actual"' : '') + '><b>' + esc(textoUbicacion(s)) + '</b>' +
        '<small>' + esc(fechaLarga(s.escaneado_en)) + ' · ' + esc(String(s.usuario || '').split('@')[0]) +
        (s._estado ? ' · <span class="estado-sync es-' + s._estado + '">' + esc(nombreEstado(s._estado)) + '</span>' : '') + '</small></li>';
    }).join('') + '</ol>';
  }
  function htmlUltimo(m, l) {
    var u = m.ultimo_escaneo_en ? { escaneado_en: m.ultimo_escaneo_en, usuario: m.ultimo_escaneo_por } : null;
    if (l && l[0] && (!u || String(l[0].escaneado_en) > String(u.escaneado_en))) u = l[0];
    return u ? '<b>' + esc(fechaLarga(u.escaneado_en)) + '</b><small>' + esc(String(u.usuario || '').split('@')[0]) + ' · ' + esc(hace(u.escaneado_en)) + '</small>' : '<b>Nunca</b>';
  }
  function nombreEstado(e) { return { pendiente: 'pendiente', sincronizando: 'sincronizando', sincronizado: 'sincronizado', error: 'error' }[e] || e; }

  /** Busca una máquina por texto escaneado o escrito: Asset ID → QR → serie. */
  function buscarCodigo(texto) {
    var c = QR.codigo(texto), s = QR.serie(texto), L = lista();
    if (!c) return [];
    var r = L.filter(function (m) { return m.asset_id && QR.codigo(m.asset_id) === c; });
    if (!r.length) r = L.filter(function (m) { return m.qr && QR.codigo(m.qr) === c; });
    if (!r.length && s) r = L.filter(function (m) { return m.serie && QR.serie(m.serie) === s; });
    return r;
  }

  function filtrar() {
    var f = estado.filtro, q = norm(f.q), qs = QR.serie(f.q), qc = QR.codigo(f.q);
    return lista().filter(function (m) {
      if (f.tipo && norm(m.tipo) !== f.tipo) return false;
      if (f.estado && norm(m.estado || 'SIN ESTADO') !== f.estado) return false;
      if (f.linea && norm(m.linea) !== f.linea) return false;
      if (f.area && (m.area || 'SIN AREA') !== f.area) return false;
      if (f.relevo && !m.es_relevo) return false;
      if (!q) return true;
      if (qs && m.serie && QR.serie(m.serie).indexOf(qs) >= 0) return true;
      if (qs && m.caparazon_serie && QR.serie(m.caparazon_serie).indexOf(qs) >= 0) return true;
      if (qc && ((m.asset_id && QR.codigo(m.asset_id) === qc) || (m.qr && QR.codigo(m.qr) === qc))) return true;
      return [m.tipo, m.fabricante, m.modelo, m.linea, m.grupo, m.notas, m.especial_operacion, m.caparazon_fabricante, m.caparazon_modelo, m.neumatica ? 'NEUMATICA' : ''].some(function (v) { return v && norm(v).indexOf(q) >= 0; });
    });
  }

  function valores(campo) {
    var s = {};
    lista().forEach(function (m) { var v = norm(m[campo]); if (v) s[v] = (s[v] || 0) + 1; });
    return Object.keys(s).sort(function (a, b) {
      var na = /^LINE\s+(\d+)/.exec(a), nb = /^LINE\s+(\d+)/.exec(b);
      if (na && nb) return na[1] - nb[1];
      return a.localeCompare(b);
    }).map(function (k) { return { v: k, n: s[k] }; });
  }

  function resumen() {
    var L = lista(), r = { total: L.length, activas: 0, inactivas: 0, reparacion: 0, relevo: 0, tipos: 0 }, t = {};
    L.forEach(function (m) {
      if (norm(m.estado) === 'ACTIVO') r.activas++; else r.inactivas++;
      if (norm(m.estado) === 'REPARACION') r.reparacion++;
      if (m.es_relevo) r.relevo++;
      if (m.tipo) t[norm(m.tipo)] = 1;
    });
    r.tipos = Object.keys(t).length;
    return r;
  }

  // ---------- pantalla principal ----------
  function opciones(arr, sel, todos) {
    return '<option value="">' + esc(todos) + '</option>' + arr.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (o.v === sel ? ' selected' : '') + '>' + esc(o.t || o.v) + ' (' + o.n + ')</option>';
    }).join('');
  }
  function opcionesArea() {
    var c = {}; lista().forEach(function (m) { var k = m.area || 'SIN AREA'; c[k] = (c[k] || 0) + 1; });
    return AREAS.filter(function (a) { return c[a[0]]; }).map(function (a) { return { v: a[0], t: a[1], n: c[a[0]] }; })
      .concat(c['SIN AREA'] ? [{ v: 'SIN AREA', t: 'Sin área', n: c['SIN AREA'] }] : []);
  }

  // ---------- vista del administrador: Panel (dashboard) o Máquinas (lista) ----------
  var LS_VISTA = 'maquinaria.inventario.vista';
  function vistaActual() { return Nube.esAdmin() ? (Nube.leerLS(LS_VISTA, 'panel') === 'lista' ? 'lista' : 'panel') : 'lista'; }
  function cambiarVista(v) { try { localStorage.setItem(LS_VISTA, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } pintar(); window.scrollTo(0, 0); }
  function htmlPestanas(v) {
    if (!Nube.esAdmin()) return '';
    var b = function (k, ico, t) { return '<button type="button" role="tab" class="inv-tab' + (v === k ? ' activo' : '') + '" aria-selected="' + (v === k) + '" data-vista="' + k + '"><span aria-hidden="true">' + ico + '</span> ' + t + '</button>'; };
    return '<div class="inv-tabs" role="tablist" aria-label="Vista del inventario">' + b('panel', '▦', 'Panel') + b('lista', '☰', 'Máquinas') + '</div>';
  }
  function enlazarPestanas() {
    cont.querySelectorAll('[data-vista]').forEach(function (b) { b.onclick = function () { if (vistaActual() !== b.getAttribute('data-vista')) cambiarVista(b.getAttribute('data-vista')); }; });
  }
  function pintar() {
    if (!cont) return;
    if (vistaActual() === 'panel') return pintarPanel();
    pintarLista();
  }
  function pintarLista() {
    var admin = puede(), jefe = Nube.esAdmin(), f = estado.filtro, r = resumen(), res = filtrar(), rev = jefe ? revision() : null;
    var estadosOpc = valores('estado'); ESTADOS.forEach(function (e) { if (!estadosOpc.some(function (o) { return o.v === e; })) estadosOpc.push({ v: e, n: 0 }); }); if (lista().some(function (m) { return !m.estado; })) estadosOpc.push({ v: 'SIN ESTADO', n: lista().filter(function (m) { return !m.estado; }).length });
    var nFiltros = ['tipo', 'estado', 'linea', 'area'].filter(function (k) { return f[k]; }).length + (f.relevo ? 1 : 0);
    cont.innerHTML = htmlPestanas('lista') +
      '<div class="kpis">' + kpi(r.total, 'Máquinas') + kpi(r.activas, 'Activas') + kpi(r.reparacion, 'En reparación') + kpi(r.relevo, 'De relevo') + '</div>' +
      '<div class="card">' +
        '<details class="filtros-plegables"' + (nFiltros ? ' open' : '') + '><summary>Filtros' + (nFiltros ? ' (' + nFiltros + ')' : '') + '</summary>' +
        '<div class="filtros">' +
          '<select id="inv-area" aria-label="Área">' + opciones(opcionesArea(), f.area, 'Todas las áreas') + '</select>' +
          '<select id="inv-tipo" aria-label="Tipo">' + opciones(valores('tipo'), f.tipo, 'Todos los tipos') + '</select>' +
          '<select id="inv-estado" aria-label="Estado">' + opciones(estadosOpc, f.estado, 'Todos los estados') + '</select>' +
          '<select id="inv-linea" aria-label="Línea">' + opciones(valores('linea'), f.linea, 'Todas las líneas') + '</select>' +
          '<label class="chk"><input id="inv-relevo" type="checkbox"' + (f.relevo ? ' checked' : '') + '> Solo relevo</label>' +
        '</div></details>' +
        (jefe && rev.total ? '<button id="inv-revisar" class="aviso-revision" type="button"><b>⚠ Revisar datos</b><span>' + esc(rev.resumen) + '</span></button>' : '') +
        // Actualizar, Importar Excel y Exportar CSV: solo administrador. + Nueva: quien puede usar el inventario.
        (admin || jefe ? '<div class="grupo-btn' + (jefe ? '' : ' grupo-btn-uno') + '">' +
          (jefe ? '<button id="inv-sync" class="btn" type="button"' + (estado.cargando ? ' disabled' : '') + '>' + (estado.cargando ? 'Descargando…' : 'Actualizar') + '</button>' : '') +
          (admin ? '<button id="inv-nueva" class="btn" type="button">+ Nueva</button>' : '') +
          (jefe ? '<button id="inv-importar" class="btn" type="button">Importar Excel</button><button id="inv-csv" class="btn" type="button">Exportar Excel</button>' : '') +
        '</div>' : '') +
        (estado.error ? '<p class="alerta">' + esc(estado.error) + '</p>' : '') +
        (!admin && Nube.email() ? '<p class="nota">Tu usuario solo puede consultar el inventario y registrar escaneos.</p>' : '') +
        '<label class="solo-lector" for="inv-q">Buscar</label>' +
        '<div class="fila-buscar"><input id="inv-q" type="search" placeholder="Buscar serie, QR, Asset ID, línea…" value="' + esc(f.q) + '" autocomplete="off" enterkeyhint="search">' +
          '<button id="inv-scan" class="btn btn-icono-txt" type="button" aria-label="Escanear máquina" title="Escanear máquina">📷</button></div>' +
        '<p class="nota">' + res.length + ' de ' + r.total + ' máquinas' + (cache.fecha ? ' · actualizado ' + esc(fechaHora(cache.fecha)) : '') + '</p>' +
      '</div>' +
      '<ul class="lista-maq">' + res.slice(0, estado.mostrar).map(itemMaq).join('') + '</ul>' +
      (res.length > estado.mostrar ? '<button id="inv-mas" class="btn btn-bloque" type="button">Ver ' + Math.min(PAGINA, res.length - estado.mostrar) + ' más</button>' : '') +
      (!res.length && !estado.cargando ? '<p class="vacio">' + (r.total ? 'Ninguna máquina coincide con la búsqueda.' : 'El inventario está vacío. ' + (admin ? 'Usa “Importar Excel”.' : 'Pide al administrador que lo cargue.')) + '</p>' : '');
    enlazar(); enlazarPestanas();
  }

  // ---------- Panel (solo administrador): indicadores y gráficas; tocar una barra abre la lista filtrada ----------
  function pintarPanel() {
    var L = lista(), tot = L.length || 1, est = function (m) { return norm(m.estado); };
    var cuenta = function (fn, g) { return (g || L).filter(fn).length; };
    var pc = function (a, b) { return b ? Math.round(a / b * 1000) / 10 : 0; };
    var fmt = function (n) { return Number(n).toLocaleString('es-HN'); };
    var n = {
      total: L.length, act: cuenta(function (m) { return est(m) === 'ACTIVO'; }), rep: cuenta(function (m) { return est(m) === 'REPARACION'; }),
      inact: cuenta(function (m) { return est(m) === 'INACTIVO'; }), baja: cuenta(function (m) { return est(m) === 'BAJA' || est(m) === 'DESCARTADO'; }),
      pit: cuenta(function (m) { return m.es_relevo; })
    };
    n.sin = n.total - n.act - n.rep - n.inact - n.baja;
    var disp = pc(n.act, n.total), rv = revision();
    var hace = function (d) { return Date.now() - d * 86400000; };
    var esc7 = cuenta(function (m) { return m.ultimo_escaneo_en && new Date(m.ultimo_escaneo_en).getTime() >= hace(7); });
    var esc30 = cuenta(function (m) { return m.ultimo_escaneo_en && new Date(m.ultimo_escaneo_en).getTime() >= hace(30); });

    // tarjetas
    var tarjeta = function (val, et, sub, cls, f) {
      return '<button type="button" class="dash-kpi ' + (cls || '') + '"' + (f ? ' data-f="' + esc(f) + '"' : ' disabled') + '><b>' + fmt(val) + '</b><span>' + et + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</button>';
    };
    var kpis = '<div class="dash-kpis">' +
      tarjeta(n.total, 'Máquinas', 'en el inventario', 'k-total', 'todo') +
      tarjeta(n.act, 'Activas', disp + '% del parque', 'k-ok', 'estado:ACTIVO') +
      tarjeta(n.rep, 'En reparación', pc(n.rep, n.total) + '%', 'k-aviso', 'estado:REPARACION') +
      tarjeta(n.inact, 'Inactivas', pc(n.inact, n.total) + '%', 'k-gris', 'estado:INACTIVO') +
      tarjeta(n.baja, 'Baja / descartadas', pc(n.baja, n.total) + '%', 'k-mal', 'estado:' + (cuenta(function (m) { return est(m) === 'BAJA'; }) ? 'BAJA' : 'DESCARTADO')) +
      tarjeta(n.pit, 'PIT · relevo', pc(n.pit, n.total) + '%', 'k-pit', 'relevo') + '</div>';

    // barra segmentada + leyenda (identidad nunca solo por color: cada segmento tiene nombre y número)
    var segmentos = function (segs, total) {
      total = total || 1;
      return '<div class="seg-barra" role="img" aria-label="' + esc(segs.map(function (s) { return s.t + ' ' + s.n; }).join(', ')) + '">' +
        segs.filter(function (s) { return s.n; }).map(function (s) { return '<span class="seg ' + s.c + '" style="flex-grow:' + s.n + '" title="' + esc(s.t + ': ' + fmt(s.n) + ' (' + pc(s.n, total) + '%)') + '"></span>'; }).join('') + '</div>' +
        '<ul class="seg-leyenda">' + segs.map(function (s) {
          return '<li' + (s.f ? ' data-f="' + esc(s.f) + '" tabindex="0" role="button"' : '') + '><i class="' + s.c + '"></i><span>' + esc(s.t) + '</span><b>' + fmt(s.n) + '</b><small>' + pc(s.n, total) + '%</small></li>';
        }).join('') + '</ul>';
    };
    // barras horizontales (un solo tono: magnitud)
    var barras = function (filas, extra) {
      var max = Math.max.apply(null, filas.map(function (x) { return x.n; }).concat([1]));
      return '<div class="hbarras">' + filas.map(function (x) {
        return '<button type="button" class="hb"' + (x.f ? ' data-f="' + esc(x.f) + '"' : ' disabled') + ' title="' + esc(x.t + ': ' + fmt(x.n) + (x.tip ? ' · ' + x.tip : '')) + '">' +
          '<span class="hb-t">' + esc(x.t) + '</span><span class="hb-pista"><span class="hb-fill" style="width:' + Math.max(1.5, x.n / max * 100) + '%"></span></span>' +
          '<span class="hb-v">' + fmt(x.n) + (x.sub ? '<small>' + x.sub + '</small>' : '') + '</span></button>';
      }).join('') + '</div>' + (extra || '');
    };
    var panel = function (titulo, sub, cuerpo, cls) {
      return '<section class="dash-panel ' + (cls || '') + '"><header><h3>' + titulo + '</h3>' + (sub ? '<p>' + sub + '</p>' : '') + '</header>' + cuerpo + '</section>';
    };

    // estado
    var pEstado = panel('Estado del parque', 'Disponibilidad <b>' + disp + '%</b> · máquinas activas sobre el total',
      segmentos([{ t: 'Activas', n: n.act, c: 's-ok', f: 'estado:ACTIVO' }, { t: 'En reparación', n: n.rep, c: 's-aviso', f: 'estado:REPARACION' },
        { t: 'Inactivas', n: n.inact, c: 's-gris', f: 'estado:INACTIVO' }, { t: 'Baja / descartadas', n: n.baja, c: 's-mal', f: 'estado:' + (cuenta(function (m) { return est(m) === 'BAJA'; }) ? 'BAJA' : 'DESCARTADO') }]
        .concat(n.sin ? [{ t: 'Sin estado', n: n.sin, c: 's-vacio', f: 'estado:SIN ESTADO' }] : []), n.total), 'dash-ancho');
    // por área
    var porArea = opcionesArea().map(function (a) {
      var g = L.filter(function (m) { return (m.area || 'SIN AREA') === a.v; }), act = cuenta(function (m) { return est(m) === 'ACTIVO'; }, g);
      return { t: a.t, n: g.length, f: 'area:' + a.v, sub: pc(act, g.length) + '% activas', tip: fmt(act) + ' activas' };
    }).sort(function (a, b) { return b.n - a.n; });
    var pArea = panel('Máquinas por área', 'Toca un área para ver sus máquinas', barras(porArea));
    // por tipo
    var tipos = valores('tipo').sort(function (a, b) { return b.n - a.n; });
    var pTipo = panel('Tipos de máquina', 'Los 10 más numerosos de ' + tipos.length + ' tipos',
      barras(tipos.slice(0, 10).map(function (x) { return { t: x.v, n: x.n, f: 'tipo:' + x.v }; })));
    // clasificaciones
    var tr = L.filter(esTransfer), ind = cuenta(function (m) { return m.mesa_montaje === 'INDIVIDUAL'; }, tr), dob = cuenta(function (m) { return m.mesa_montaje === 'DOBLE'; }, tr);
    var clasif = '<div class="dash-clasif">' +
      '<div><h4>Transfer · mesa <small>' + fmt(tr.length) + '</small></h4>' + segmentos([{ t: 'Individual', n: ind, c: 's-c1' }, { t: 'Doble', n: dob, c: 's-c2' }, { t: 'Sin registrar', n: tr.length - ind - dob, c: 's-vacio' }], tr.length) +
        (tr.length ? '<button type="button" class="enlace" data-f="q:TRANSFER">Ver transfer</button>' : '') + '</div>' +
      CLASIF.map(function (c, i) {
        var g = L.filter(c.aplica), reg = 0;
        var segs = c.opciones.map(function (a, j) { var k = cuenta(function (m) { return valorClasif(c, m[c.campo]) === a[0]; }, g); reg += k; return { t: a[1], n: k, c: j ? 's-c2' : 's-c1' }; });
        if (!c.casilla) segs.push({ t: 'Sin registrar', n: g.length - reg, c: 's-vacio' });
        return '<div><h4>' + c.tipo + ' · ' + c.titulo.toLowerCase() + ' <small>' + fmt(g.length) + '</small></h4>' + segmentos(segs, g.length) +
          (g.length ? '<button type="button" class="enlace" data-f="q:' + esc(c.tipo.toUpperCase()) + '">Ver ' + c.tipo.toLowerCase() + '</button>' : '') + '</div>';
      }).join('') + '</div>';
    var pClasif = panel('Clasificación por tipo de máquina', 'Transfer, lockstitch y overlock', clasif, 'dash-ancho');
    // PIT por tipo
    var pitT = {}; L.forEach(function (m) { if (m.es_relevo) { var k = norm(m.tipo) || 'SIN TIPO'; pitT[k] = (pitT[k] || 0) + 1; } });
    var pitFilas = Object.keys(pitT).sort(function (a, b) { return pitT[b] - pitT[a]; }).map(function (k) { return { t: k, n: pitT[k], f: 'relevo-tipo:' + k }; });
    var pPit = panel('Máquinas PIT por tipo', fmt(n.pit) + ' máquinas de relevo', pitFilas.length ? barras(pitFilas) : '<p class="vacio">Ninguna máquina marcada como relevo (PIT).</p>');
    // calidad de datos
    var nGr = function (g) { return g.reduce(function (s, x) { return s + x.maquinas.length; }, 0); };
    var calidad = [['Series repetidas', nGr(rv.seriesRep), 'seriesRep'], ['Sin serie', rv.sinSerie.length, 'sinSerie'], ['Asset ID repetidos', nGr(rv.assetRep), 'assetRep'], ['Sin Asset ID', rv.sinAsset.length, 'sinAsset'],
      ['Sin área asignada', cuenta(function (m) { return !m.area; }), null]];
    var pCal = panel('Calidad de los datos', rv.total ? 'Pendientes de depurar' : 'Todo en orden',
      '<ul class="dash-cal">' + calidad.map(function (x) {
        return '<li' + (x[2] ? ' data-rev="' + x[2] + '" role="button" tabindex="0"' : (x[1] ? ' data-f="area:SIN AREA" role="button" tabindex="0"' : '')) + '><span class="tag ' + (x[1] ? 'tag-aviso' : 'tag-ok') + '">' + (x[1] ? '⚠ Revisar' : '✓ En orden') + '</span><span>' + x[0] + '</span><b>' + fmt(x[1]) + '</b></li>';
      }).join('') + '</ul>');
    // escaneos: máquinas por día de su último escaneo (14 días)
    var dias = [], hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    for (var i = 13; i >= 0; i--) { var d0 = new Date(hoy.getTime() - i * 86400000); dias.push({ d: d0, n: 0 }); }
    L.forEach(function (m) { if (!m.ultimo_escaneo_en) return; var d = new Date(m.ultimo_escaneo_en); d.setHours(0, 0, 0, 0); var k = Math.round((hoy - d) / 86400000); if (k >= 0 && k < 14) dias[13 - k].n++; });
    var maxD = Math.max.apply(null, dias.map(function (x) { return x.n; }).concat([1]));
    var columnas = '<div class="dash-cols" role="img" aria-label="Máquinas por día de su último escaneo, últimos 14 días">' + dias.map(function (x, i) {
      var et = x.d.toLocaleDateString('es-HN', { day: 'numeric', month: 'short' });
      return '<div class="col" title="' + esc(et + ': ' + fmt(x.n) + ' máquinas') + '"><span class="col-v">' + (x.n ? fmt(x.n) : '') + '</span><span class="col-b" style="height:' + (x.n ? Math.max(4, x.n / maxD * 100) : 0) + '%"></span>' +
        '<span class="col-t">' + (i % 2 ? '' : x.d.getDate()) + '</span></div>';
    }).join('') + '</div>';
    var pEsc = panel('Escaneos en piso', 'Ubicación confirmada: <b>' + fmt(esc7) + '</b> en 7 días · <b>' + fmt(esc30) + '</b> en 30 días · ' + fmt(n.total - cuenta(function (m) { return m.ultimo_escaneo_en; })) + ' nunca escaneadas', columnas, 'dash-ancho');

    cont.innerHTML = htmlPestanas('panel') +
      '<div class="dash-cab"><div><h2>Panel del inventario</h2><p>' + (cache.fecha ? 'Datos actualizados ' + esc(fechaHora(cache.fecha)) : 'Sin datos descargados') + (estado.cargando ? ' · descargando…' : '') + '</p></div>' +
        '<div class="dash-acc"><button type="button" class="btn" id="pan-sync"' + (estado.cargando ? ' disabled' : '') + '>↻ Actualizar</button><button type="button" class="btn btn-prim" id="pan-csv">⬇ Exportar Excel</button></div></div>' +
      (estado.error ? '<p class="alerta">' + esc(estado.error) + '</p>' : '') +
      (L.length ? kpis + '<div class="dash-grid">' + pEstado + pArea + pTipo + pClasif + pPit + pCal + pEsc + '</div>' :
        '<p class="vacio">El inventario está vacío. Usa “Importar Excel” en la vista Máquinas.</p>');
    enlazarPestanas();
    var b1 = cont.querySelector('#pan-sync'); if (b1) b1.onclick = function () { mant.fecha = null; descargar(); };
    var b2 = cont.querySelector('#pan-csv'); if (b2) b2.onclick = exportarCSV;
    var ir = function (f) {
      var F = estado.filtro; F.q = ''; F.tipo = ''; F.estado = ''; F.linea = ''; F.area = ''; F.relevo = false;
      var p = f.split(':'), k = p.shift(), v = p.join(':');
      if (k === 'estado' || k === 'tipo' || k === 'area') F[k] = v;
      else if (k === 'relevo') F.relevo = true;
      else if (k === 'relevo-tipo') { F.relevo = true; F.tipo = v; }
      else if (k === 'q') F.q = v; // grupo de tipos (ej. OVERLOCK incluye OVERLOCK COLLAR)
      estado.mostrar = PAGINA; cambiarVista('lista');
    };
    cont.querySelectorAll('[data-f]').forEach(function (el) {
      el.onclick = function () { ir(el.getAttribute('data-f')); };
      el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ir(el.getAttribute('data-f')); } };
    });
    cont.querySelectorAll('[data-rev]').forEach(function (el) {
      var abrir = function () { revisar(el.getAttribute('data-rev')); };
      el.onclick = abrir; el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
    });
  }
  function kpi(n, t) { return '<div class="kpi"><b>' + n + '</b><span>' + t + '</span></div>'; }
  function itemMaq(m) {
    return '<li><button type="button" class="maq" data-id="' + esc(m.id) + '">' +
      '<span class="maq-serie">' + esc(nombreMaq(m)) +
        (m.fuera_servicio ? ' <em class="tag tag-mal">Fuera de servicio</em>' : '') +
        (m.es_relevo ? ' <em class="tag tag-relevo">Relevo</em>' : '') + (m.maquina_especial ? ' <em class="tag tag-especial">Especial</em>' : '') +
        (m.neumatica ? ' <em class="tag tag-neum">Neumática</em>' : '') +
        (esTransfer(m) && m.mesa_montaje ? ' <em class="tag tag-mesa">' + (m.mesa_montaje === 'DOBLE' ? 'Mesa doble' : 'Individual') + '</em>' : '') +
        tagsClasif(m) +
        (m._pendiente ? ' <em class="tag tag-pend">' + (m._pendiente === 'error' ? 'Error al sincronizar' : 'Pendiente') + '</em>' : '') + '</span>' +
      '<span class="maq-det">' + esc([m.tipo, m.fabricante, m.modelo].filter(Boolean).join(' · ')) + '</span>' +
      '<span class="maq-ubi">' + esc(textoUbicacion(m)) + '</span>' +
      '<span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span>' +
      '</button></li>';
  }

  function enlazar() {
    var $ = function (id) { return cont.querySelector('#' + id); };
    var q = $('inv-q'), t = null;
    q.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { estado.filtro.q = q.value; estado.mostrar = PAGINA; var pos = q.selectionStart; pintar(); var n = cont.querySelector('#inv-q'); n.focus(); n.setSelectionRange(pos, pos); }, 250);
    });
    ['tipo', 'estado', 'linea', 'area'].forEach(function (k) { $('inv-' + k).onchange = function (e) { estado.filtro[k] = e.target.value; estado.mostrar = PAGINA; pintar(); }; });
    $('inv-relevo').onchange = function (e) { estado.filtro.relevo = e.target.checked; pintar(); };
    if ($('inv-sync')) $('inv-sync').onclick = function () { mant.fecha = null; descargar(); };
    if ($('inv-csv')) $('inv-csv').onclick = exportarCSV;
    if ($('inv-revisar')) $('inv-revisar').onclick = function () { revisar(); };
    $('inv-scan').onclick = escanearMaquina;
    if ($('inv-mas')) $('inv-mas').onclick = function () { estado.mostrar += PAGINA; pintar(); };
    if ($('inv-nueva')) $('inv-nueva').onclick = function () { editar(null); };
    if ($('inv-importar')) $('inv-importar').onclick = importarExcel;
    cont.querySelectorAll('.maq').forEach(function (b) { b.onclick = function () { ficha(b.getAttribute('data-id')); }; });
  }

  // ---------- escanear máquina → registrar escaneo ----------
  async function escanearMaquina() {
    var r = await QR.escanear({ titulo: 'Escanear máquina', ayuda: 'Coloca el QR o código de barras de la máquina dentro del recuadro.', etiquetaManual: 'O escribe Asset ID, QR o serie' });
    if (!r) return;
    var encontradas = buscarCodigo(r.texto);
    if (encontradas.length === 1) return registrarEscaneo(encontradas[0], r.texto);
    if (encontradas.length > 1) return elegir(encontradas, r.texto);
    var d = dialogo('<h3>Máquina no encontrada</h3><p>No hay ninguna máquina con el código <b>' + esc(QR.codigo(r.texto)) + '</b>.</p>' +
      (navigator.onLine === false ? '<p class="nota">Estás sin conexión: se buscó en la última copia descargada.</p>' : '') +
      '<div class="acciones">' + (puede() ? '<button type="button" class="btn btn-prim" data-a="nueva">Registrar máquina nueva</button>' : '') +
      '<button type="button" class="btn" data-a="otra">Escanear otra</button><button type="button" class="btn" data-a="cerrar">Cerrar</button></div>');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.querySelector('[data-a="otra"]').onclick = function () { d.close(); escanearMaquina(); };
    var bn = d.querySelector('[data-a="nueva"]');
    if (bn) bn.onclick = function () {
      d.close();
      editar(null, { qr: r.texto.trim() }); // el Asset ID lo asigna el sistema
    };
  }
  function elegir(maquinas, texto) {
    var d = dialogo('<h3>Hay ' + maquinas.length + ' máquinas con ese código</h3><p class="nota">Elige la correcta. Conviene corregir la etiqueta repetida.</p>' +
      '<ul class="lista-maq">' + maquinas.map(itemMaq).join('') + '</ul><div class="acciones"><button type="button" class="btn" data-a="cerrar">Cancelar</button></div>');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.querySelectorAll('.maq').forEach(function (b) { b.onclick = function () { d.close(); registrarEscaneo(buscarId(b.getAttribute('data-id')), texto); }; });
  }

  function selectArea(nombre, valor, vacio) {
    return '<select name="' + nombre + '" id="f-' + nombre + '"><option value="">' + esc(vacio || 'Sin área') + '</option>' +
      AREAS.map(function (a) { return '<option value="' + a[0] + '"' + (a[0] === valor ? ' selected' : '') + '>' + a[1] + '</option>'; }).join('') + '</select>';
  }
  // Valores existentes de un campo (sin repetir mayúsculas/minúsculas) para las listas con búsqueda.
  function valoresCrudos(campos) {
    var g = {};
    lista().forEach(function (m) {
      campos.forEach(function (c) { var raw = txt(m[c]); if (!raw) return; var k = norm(raw); if (!g[k]) g[k] = { v: raw, n: 0, c: {} }; g[k].n++; g[k].c[raw] = (g[k].c[raw] || 0) + 1; });
    });
    return Object.keys(g).map(function (k) {
      var vs = g[k].c, mejor = Object.keys(vs).sort(function (a, b) { return vs[b] - vs[a]; })[0];
      return { k: k, v: mejor, n: g[k].n };
    }).sort(function (a, b) {
      var na = /^LINE\s+(\d+)/.exec(a.k), nb = /^LINE\s+(\d+)/.exec(b.k);
      if (na && nb) return na[1] - nb[1];
      return a.k.localeCompare(b.k);
    });
  }
  // Lista con búsqueda: se abre con la flecha (o tocando el campo) y se filtra escribiendo palabras clave.
  // Si lo escrito no existe, se puede usar como valor nuevo.
  function selectLista(nombre, etiqueta, valor, opc) {
    opc = opc || {};
    var vals = valoresCrudos(opc.de || [nombre]), actual = txt(valor);
    var datos = esc(JSON.stringify(vals.map(function (o) { return o.v; })));
    return '<div class="campo campo-lista"><label for="f-' + nombre + '">' + etiqueta + (opc.req ? ' <b class="req">*</b>' : '') + '</label>' +
      '<div class="combo" data-combo="' + datos + '"' + (opc.req ? ' data-req' : '') + '>' +
        '<input id="f-' + nombre + '" name="' + nombre + '" value="' + esc(actual) + '" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="l-' + nombre + '"' +
          ' placeholder="' + (opc.req ? 'Escribe o elige…' : 'Escribe o elige (opcional)…') + '" maxlength="' + (opc.max || 80) + '"' + (opc.mayus ? ' autocapitalize="characters"' : '') + '>' +
        '<button type="button" class="combo-btn" tabindex="-1" aria-label="Ver lista de ' + esc(etiqueta.toLowerCase()) + '">' +
          '<svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>' +
        '<ul class="combo-lista" id="l-' + nombre + '" role="listbox" hidden></ul>' +
      '</div><p class="error-campo" hidden></p></div>';
  }
  // Lista con búsqueda. Al tocar el campo, lo escrito es una BÚSQUEDA (no se edita el valor guardado):
  // el valor actual queda como guía, se escriben palabras clave o números y se elige de la lista.
  // Si se sale sin elegir, vuelve el valor que tenía.
  function enlazarListas(f) {
    f.querySelectorAll('[data-combo]').forEach(function (box) {
      var vals = JSON.parse(box.getAttribute('data-combo')), inp = box.querySelector('input'), ul = box.querySelector('.combo-lista');
      var btn = box.querySelector('.combo-btn'), activo = -1, items = [], filtrar = false;
      var req = box.hasAttribute('data-req'), guia = inp.getAttribute('placeholder'), previo = inp.value, buscando = false;
      var palabras = function (s) { return norm(s).split(/\s+/).filter(Boolean); };
      var VACIO = {};
      // Coincidencia: todas las palabras deben aparecer; primero las palabras completas (LINE 3 antes que LINE 30), luego las que empiezan igual.
      function puntos(v, q) {
        var ws = norm(v).split(/[^A-Z0-9Ñ]+/).filter(Boolean), s = 0;
        for (var k = 0; k < q.length; k++) {
          var w = q[k];
          if (ws.indexOf(w) >= 0) continue;
          if (ws.some(function (x) { return x.indexOf(w) === 0; })) { s += 1; continue; }
          if (norm(v).indexOf(w) >= 0) { s += 2; continue; }
          return -1;
        }
        return s;
      }
      function abrir(conFiltro) {
        filtrar = conFiltro && !!txt(inp.value);
        var q = filtrar ? palabras(inp.value) : [], marcado = norm(filtrar ? inp.value : previo);
        if (filtrar) {
          items = vals.map(function (v, i) { return { v: v, s: puntos(v, q), i: i }; })
            .filter(function (o) { return o.s >= 0; })
            .sort(function (x, y) { return x.s - y.s || x.i - y.i; })
            .map(function (o) { return o.v; });
        } else items = vals.slice();
        var html = items.map(function (v, i) {
          var t = esc(v);
          q.forEach(function (w) { t = t.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'), '<mark>$1</mark>'); });
          return '<li role="option" data-i="' + i + '"' + (norm(v) === marcado ? ' aria-selected="true"' : '') + '>' + t + '</li>';
        }).join('');
        if (!filtrar && !req && previo) { html = '<li role="option" data-i="' + items.length + '" class="combo-quitar">— Dejar sin dato —</li>' + html; items.push(VACIO); }
        var exacto = vals.some(function (v) { return norm(v) === norm(inp.value); });
        if (filtrar && !exacto) { html += '<li role="option" data-i="' + items.length + '" class="combo-nuevo">➕ Agregar «' + esc(txt(inp.value)) + '» como nuevo</li>'; items.push(txt(inp.value)); }
        if (filtrar && items.length === 1 && items[0] !== VACIO && !exacto) html = '<li class="combo-vacio">Sin coincidencias para «' + esc(txt(inp.value)) + '»</li>' + html;
        ul.innerHTML = html; ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); box.classList.add('abierto');
        activo = -1;
        if (filtrar && items.length > 1) marcar(0); // Enter elige la mejor coincidencia
        var sel = ul.querySelector('[aria-selected="true"]'); if (sel && !filtrar) sel.scrollIntoView({ block: 'nearest' });
      }
      function cerrar() { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); box.classList.remove('abierto'); activo = -1; }
      function avisar() { inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
      // Empieza la búsqueda: el campo queda vacío y el valor actual se ve como guía.
      function empezar() {
        if (buscando) return;
        buscando = true; previo = inp.value;
        inp.placeholder = previo ? previo + '  ·  escribe para buscar' : guia;
        inp.value = ''; abrir(false);
      }
      // Termina sin elegir: vuelve el valor anterior (o el de la lista si lo escrito es exactamente uno de ellos).
      function terminar() {
        if (!buscando) return;
        buscando = false; inp.placeholder = guia;
        var v = txt(inp.value), igual = v && vals.filter(function (x) { return norm(x) === norm(v); })[0];
        inp.value = igual || previo;
        if (inp.value !== previo) { previo = inp.value; avisar(); } else inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      function elegir(i) {
        if (i < 0 || i >= items.length) return;
        var v = items[i] === VACIO ? '' : items[i];
        buscando = false; inp.placeholder = guia; inp.value = v; previo = v; cerrar(); avisar();
        inp.blur(); // listo: la próxima vez que se toque, empieza una búsqueda nueva
      }
      function marcar(i) {
        var lis = ul.querySelectorAll('[data-i]'); if (!lis.length) return;
        activo = (i + lis.length) % lis.length;
        lis.forEach(function (li, k) { li.classList.toggle('activo', k === activo); });
        lis[activo].scrollIntoView({ block: 'nearest' });
      }
      box._fijar = function () { terminar(); cerrar(); };
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        if (box.classList.contains('abierto')) { cerrar(); return; }
        if (document.activeElement !== inp) inp.focus(); // el foco empieza la búsqueda y abre la lista
        if (!box.classList.contains('abierto')) { empezar(); abrir(!!txt(inp.value)); }
      });
      inp.addEventListener('focus', empezar);
      inp.addEventListener('click', function () { if (!buscando) empezar(); else if (!box.classList.contains('abierto')) abrir(!!txt(inp.value)); });
      inp.addEventListener('input', function (e) { if (e.isTrusted === false) return; if (!buscando) { buscando = true; previo = previo || ''; } abrir(true); });
      inp.addEventListener('keydown', function (e) {
        if (!buscando && e.key.length === 1) empezar();
        if (e.key === 'ArrowDown') { e.preventDefault(); if (ul.hidden) abrir(!!txt(inp.value)); else marcar(activo + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (!ul.hidden) marcar(activo - 1); }
        else if (e.key === 'Enter' && buscando) { e.preventDefault(); if (!ul.hidden && activo >= 0) elegir(activo); else { terminar(); cerrar(); } }
        else if (e.key === 'Escape' && buscando) { e.preventDefault(); e.stopPropagation(); inp.value = ''; terminar(); cerrar(); }
      });
      ul.addEventListener('mousedown', function (e) { e.preventDefault(); });
      ul.addEventListener('click', function (e) { var li = e.target.closest('[data-i]'); if (li) elegir(+li.getAttribute('data-i')); });
      inp.addEventListener('blur', function () { terminar(); setTimeout(cerrar, 120); });
    });
    // Antes de guardar, ningún campo puede quedar a medio buscar.
    f.addEventListener('submit', function () { f.querySelectorAll('[data-combo]').forEach(function (b) { if (b._fijar) b._fijar(); }); }, true);
  }
  function valorCampo(f, nombre) {
    var el = f.elements[nombre];
    return txt(el ? el.value : '');
  }

  function campoEscaner(nombre, etiqueta, valor, extra) {
    return '<div class="campo"><label for="f-' + nombre + '">' + etiqueta + '</label>' +
      '<span class="fila-campo"><input id="f-' + nombre + '" name="' + nombre + '" value="' + esc(valor || '') + '" autocomplete="off" autocapitalize="characters" spellcheck="false"' + (extra || '') + '>' +
      '<button type="button" class="btn btn-icono-txt" data-escanear="' + nombre + '" aria-label="Escanear ' + esc(etiqueta) + '">📷</button></span>' +
      '<p class="error-campo" hidden></p></div>';
  }
  function enlazarEscaneres(f) {
    f.querySelectorAll('[data-escanear]').forEach(function (b) {
      b.onclick = async function () {
        var n = b.getAttribute('data-escanear'), etiqueta = f.querySelector('label[for="f-' + n + '"]').textContent;
        var r = await QR.escanear({ titulo: 'Escanear ' + etiqueta.toLowerCase(), etiquetaManual: 'O escribe ' + etiqueta.toLowerCase() });
        if (r) { var inp = f.elements[n]; inp.value = n === 'estacion' ? r.texto.trim().toUpperCase() : r.texto.trim(); inp.dispatchEvent(new Event('input', { bubbles: true })); }
      };
    });
  }

  function htmlSeccionMesa(m, editable) {
    if (!editable) {
      return '<h4>Instalación en la mesa</h4><p class="mesa-actual"><b>' + esc(textoMesa(m)) + '</b></p>' +
        '<p class="nota">Solo quien puede editar el inventario cambia la instalación en la mesa.</p>';
    }
    var op = function (v, t, d) {
      return '<label class="op-mesa"><input type="radio" name="mesa" value="' + v + '"' + (m.mesa_montaje === v ? ' checked' : '') + '>' +
        '<span class="op-mesa-ico" aria-hidden="true">' + (v === 'DOBLE' ? '▣▣' : '▣') + '</span><span><b>' + t + '</b><small>' + d + '</small></span></label>';
    };
    return '<h4>Instalación en la mesa <b class="req">*</b></h4>' +
      '<p class="nota">Ahora: <b data-mesa-actual>' + esc(textoMesa(m)) + '</b></p>' +
      '<div class="mesa-opciones" role="radiogroup" aria-label="Instalación en la mesa">' +
        op('INDIVIDUAL', 'Individual', '1 transfer en la mesa') + op('DOBLE', 'Doble', '2 transfer en la misma mesa') + '</div>' +
      '<p class="error-campo" data-error-mesa hidden></p>' +
      '<div class="mesa-segunda" hidden>' +
        '<label for="f-segunda">Segunda máquina de la mesa <b class="req">*</b></label>' +
        '<span class="fila-campo"><input id="f-segunda" name="segunda" placeholder="Escanea o escribe Asset ID, QR o serie" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="search">' +
        '<button type="button" class="btn btn-icono-txt" data-a="esc-segunda" aria-label="Escanear la segunda máquina">📷</button></span>' +
        '<div class="segunda-info" data-segunda aria-live="polite"></div>' +
      '</div>';
  }

  /** Comportamiento de la sección de mesa. Devuelve { validar() } → datos a guardar, o false si falta algo. */
  function enlazarMesa(f, m) {
    var caja = f.querySelector('.mesa-segunda'), info = f.querySelector('[data-segunda]'), err = f.querySelector('[data-error-mesa]');
    var inp = f.elements.segunda, segunda = null, problema = '', ultimo = '';
    var elegido = function () { var r = f.querySelector('input[name="mesa"]:checked'); return r ? r.value : ''; };
    var error = function (t) { err.hidden = !t; err.textContent = t || ''; };
    function pintarSegunda() {
      problema = '';
      if (!segunda) { info.innerHTML = ''; return; }
      var x = segunda, html = '<div class="segunda-maq"><b>' + esc(nombreMaq(x)) + '</b> <span class="tag tag-' + claseEstado(x.estado) + '">' + esc(x.estado || 'Sin estado') + '</span>' +
        '<small>' + esc([x.tipo, textoUbicacion(x)].filter(Boolean).join(' · ')) + '</small>';
      if (x.id === m.id) { problema = 'Es la misma máquina que estás registrando. Escanea la otra máquina de la mesa.'; html += '<p class="aviso-mesa mal">✕ ' + problema + '</p>'; }
      else if (!esTransfer(x)) { problema = nombreMaq(x) + ' no es una máquina transfer (' + (x.tipo || 'sin tipo') + ').'; html += '<p class="aviso-mesa mal">✕ ' + esc(problema) + '</p>'; }
      else {
        var estadoTxt = x.mesa_montaje === 'INDIVIDUAL' ? 'Individual' : x.mesa_montaje === 'DOBLE' ? (x.mesa_pareja === m.id ? 'Doble con esta máquina' : 'Doble con ' + (buscarId(x.mesa_pareja) ? nombreMaq(buscarId(x.mesa_pareja)) : 'otra máquina')) : 'Sin registrar';
        html += '<p class="aviso-mesa">Registrada como: <b>' + esc(estadoTxt) + '</b></p>';
        if (x.mesa_montaje === 'DOBLE' && x.mesa_pareja === m.id) html += '<p class="aviso-mesa ok">✓ Ya están registradas juntas en esta mesa.</p>';
        else if (x.mesa_montaje === 'DOBLE' && x.mesa_pareja) html += '<p class="aviso-mesa aviso">⚠ Al guardar, ' + esc(nombreMaq(x)) + ' deja la mesa con ' + esc(buscarId(x.mesa_pareja) ? nombreMaq(buscarId(x.mesa_pareja)) : 'otra máquina') + ' (esa quedará sin registrar).</p>';
        else if (x.mesa_montaje === 'INDIVIDUAL') html += '<p class="aviso-mesa aviso">⚠ Al guardar, pasa de Individual a Doble.</p>';
      }
      info.innerHTML = html + '</div>';
    }
    function resolver(texto) {
      segunda = null; error(''); ultimo = texto;
      var t = txt(texto);
      if (!t) { info.innerHTML = ''; return; }
      var r = buscarCodigo(t);
      if (!r.length) { info.innerHTML = '<p class="aviso-mesa mal">No se encontró ninguna máquina con <b>' + esc(QR.codigo(t)) + '</b>.</p>'; return; }
      if (r.length > 1) {
        info.innerHTML = '<p class="aviso-mesa aviso">Hay ' + r.length + ' máquinas con ese código. Elige la correcta:</p>' +
          r.map(function (x) { return '<button type="button" class="btn btn-bloque" data-elegir="' + esc(x.id) + '">' + esc(nombreMaq(x) + ' · ' + (x.tipo || '')) + '</button>'; }).join('');
        info.querySelectorAll('[data-elegir]').forEach(function (b) { b.onclick = function () { segunda = buscarId(b.getAttribute('data-elegir')); inp.value = ultimo = nombreMaq(segunda); pintarSegunda(); }; });
        return;
      }
      segunda = r[0]; pintarSegunda();
    }
    function alCambiarOpcion() {
      error('');
      caja.hidden = elegido() !== 'DOBLE';
      if (!caja.hidden && !segunda && !inp.value) setTimeout(function () { inp.focus(); }, 50);
    }
    f.querySelectorAll('input[name="mesa"]').forEach(function (r) { r.addEventListener('change', alCambiarOpcion); });
    var tq = null;
    inp.addEventListener('input', function () { clearTimeout(tq); tq = setTimeout(function () { resolver(inp.value); }, 350); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(tq); resolver(inp.value); } });
    f.querySelector('[data-a="esc-segunda"]').onclick = async function () {
      var r = await QR.escanear({ titulo: 'Escanear la segunda máquina', ayuda: 'La otra transfer de la misma mesa.', etiquetaManual: 'O escribe Asset ID, QR o serie' });
      if (r) { inp.value = r.texto.trim(); resolver(r.texto); }
    };
    // Si ya estaba registrada como doble, se muestra su pareja.
    if (m.mesa_montaje === 'DOBLE' && buscarId(m.mesa_pareja)) { segunda = buscarId(m.mesa_pareja); inp.value = ultimo = nombreMaq(segunda); pintarSegunda(); }
    alCambiarOpcion();

    return {
      validar: function () {
        var v = elegido();
        if (!v) { error('Elige Individual o Doble.'); f.querySelector('.mesa-opciones').scrollIntoView({ block: 'center' }); return false; }
        if (v === 'DOBLE') {
          if (inp.value !== ultimo) { clearTimeout(tq); resolver(inp.value); }
          if (!segunda) { error('Escanea o escribe la segunda máquina de la mesa.'); inp.focus(); return false; }
          if (problema) { error(problema); inp.focus(); return false; }
        }
        var pareja = v === 'DOBLE' ? segunda.id : null;
        var igual = m.mesa_montaje === v && (m.mesa_pareja || null) === pareja && (!pareja || (segunda.mesa_montaje === 'DOBLE' && segunda.mesa_pareja === m.id));
        return { cambia: !igual, pareja: pareja, datos: { montaje: v, pareja: pareja } };
      }
    };
  }

  async function registrarEscaneo(m, codigoLeido) {
    var editar_ = puede(), ahora = new Date();
    var d = dialogo(
      '<form class="form-maq" novalidate><div class="dlg-cab"><h3>' + esc(nombreMaq(m)) + ' <span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span></h3>' +
      '<p class="nota">' + esc([m.tipo, m.fabricante, m.modelo].filter(Boolean).join(' · ')) + '</p></div>' +
      '<div class="info-grid">' +
        '<div class="info"><span>Último mantenimiento</span><div data-mant>' + htmlMantenimiento(m) + '</div></div>' +
        '<div class="info"><span>Último escaneo</span><div data-ult>' + htmlUltimo(m) + '</div></div>' +
      '</div>' +
      '<h4>Ubicación donde está ahora</h4>' +
      '<div class="rejilla">' +
        '<div class="campo"><label for="f-area">Área</label>' + selectArea('area', m.area) + '</div>' +
        selectLista('linea', 'Línea', m.linea, { mayus: true }) +
        campoEscaner('estacion', 'Estación', m.estacion) +
      '</div>' +
      (editar_ ? '' : '<p class="nota">La ubicación queda en el historial. Solo quien puede editar el inventario cambia la ubicación de la máquina.</p>') +
      (esTransfer(m) ? htmlSeccionMesa(m, editar_) : '') +
      htmlSeccionAlim(m, editar_) +
      htmlSeccionCondicion(m, editar_) +
      '<div class="campo"><label for="f-nota">Nota <small>(opcional)</small></label><input id="f-nota" name="nota" maxlength="500" autocomplete="off"></div>' +
      '<h4>Últimas 5 ubicaciones</h4><div data-hist><p class="nota">Cargando…</p></div>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">Guardar escaneo</button>' +
      '<button type="button" class="btn" data-a="ficha">Ver ficha</button><button type="button" class="btn" data-a="cerrar">Cancelar</button></div></form>', 'dlg-completo');
    var f = d.querySelector('form');
    enlazarEscaneres(f); enlazarListas(f); enlazarClasif(f);
    var mesa = esTransfer(m) && editar_ ? enlazarMesa(f, m) : null;
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.querySelector('[data-a="ficha"]').onclick = function () { d.close(); ficha(m.id); };
    escaneosDe(m, true).then(function (l) { var h = d.querySelector('[data-hist]'), u = d.querySelector('[data-ult]'); if (h) h.innerHTML = htmlEscaneos(l); if (u) u.innerHTML = htmlUltimo(m, l); });
    refrescarMantUna(m).then(function () { var x = d.querySelector('[data-mant]'); if (x) x.innerHTML = htmlMantenimiento(m); });

    f.onsubmit = async function (ev) {
      ev.preventDefault();
      var al = f.querySelector('.alerta'); al.hidden = true;
      var datos = {
        maquina_id: m.id, escaneado_en: ahora.toISOString(), area: areaValida(f.elements.area.value),
        linea: valorCampo(f, 'linea').replace(/\s+/g, ' ').toUpperCase() || null, estacion: txt(f.elements.estacion.value).toUpperCase() || null,
        codigo_leido: codigoLeido ? String(codigoLeido).slice(0, 200) : null, nota: txt(f.elements.nota.value) || null
      };
      if (datos.linea && datos.linea.length > 80) return marcarError(f, 'linea', 'Máximo 80 caracteres.');
      if (datos.estacion && datos.estacion.length > 80) return marcarError(f, 'estacion', 'Máximo 80 caracteres.');
      var mesaDatos = null;
      if (mesa) { mesaDatos = mesa.validar(); if (mesaDatos === false) return; }
      var quitar = {};
      if (editar_) clasifDe(m).forEach(function (c) {
        var r = f.querySelector('input[name="' + c.campo + '"]:checked');
        if (c.casilla) datos[c.campo] = r ? c.opciones[0][0] : c.porDefecto;
        else if (r) datos[c.campo] = r.value;
        else if (m[c.campo]) quitar[c.campo] = null; // la tenía marcada y la quitaron
      });
      if (editar_) CONDICION.forEach(function (c) {
        var el = f.elements[c[0]]; if (el && el.checked !== !!m[c[0]]) quitar[c[0]] = el.checked;
      });
      var b = f.querySelector('[type="submit"]'); b.disabled = true; b.textContent = 'Guardando…';
      try {
        var reg = await Cola.agregar({ tipo: 'escaneo', op: 'registrar', objetivo: m.id, datos: datos, descripcion: 'Escaneo de ' + nombreMaq(m) + ' · ' + textoUbicacion(datos) });
        var regMesa = null;
        if (mesaDatos && mesaDatos.cambia) {
          var otra = mesaDatos.pareja ? buscarId(mesaDatos.pareja) : null;
          mesaDatos.datos.registrado_en = ahora.toISOString();
          aplicarMesaLocal(m.id, mesaDatos.datos.montaje, mesaDatos.datos.pareja, 'pendiente');
          regMesa = await Cola.agregar({ tipo: 'mesa', op: 'registrar', objetivo: m.id, datos: mesaDatos.datos,
            descripcion: 'Mesa de ' + nombreMaq(m) + ': ' + (otra ? 'Doble con ' + nombreMaq(otra) : 'Individual') });
        }
        if (Object.keys(quitar).length) {
          await Cola.agregar({ tipo: 'maquina', op: 'editar', objetivo: m.id, datos: quitar,
            descripcion: Object.keys(quitar).map(function (k) { return (quitar[k] ? 'Marcar ' : 'Quitar ') + (ETIQUETAS[k] || k).toLowerCase(); }).join(', ') + ' · ' + nombreMaq(m) });
          Object.assign(m, quitar);
        }
        m.ultimo_escaneo_en = datos.escaneado_en; m.ultimo_escaneo_por = Nube.email();
        if (editar_) { ['area', 'linea', 'estacion', 'alimentacion', 'puntada_seguridad'].forEach(function (k) { if (datos[k]) m[k] = datos[k]; }); }
        guardarCache(); d.close(); pintar();
        var peor = regMesa && regMesa.estado === 'error' ? regMesa : (regMesa && reg.estado === 'sincronizado' ? regMesa : reg);
        var queSe = regMesa ? 'Escaneo y mesa (' + (mesaDatos.datos.montaje === 'DOBLE' ? 'doble' : 'individual') + ') guardados' : 'Escaneo guardado';
        toast(peor.estado === 'sincronizado' ? queSe + '.' : peor.estado === 'error' ? queSe + ' en el celular, pero el servidor lo rechazó: ' + peor.error : queSe + ' en el celular. Se enviará al volver la conexión.', peor.estado === 'error' ? 'mal' : peor.estado === 'sincronizado' ? 'ok' : 'aviso');
      } catch (e) { al.hidden = false; al.textContent = 'No se pudo guardar en el celular: ' + e.message; b.disabled = false; b.textContent = 'Guardar escaneo'; }
    };
  }
  async function refrescarMantUna(m) {
    var x = mant.porId[m.id];
    if (x && Date.now() - new Date(x.c) < 5 * 60000) return;
    await consultarMantenimiento([m]);
  }

  // ---------- revisar datos: series y Asset ID ----------
  // Valores que en el Excel significan "no tiene serie".
  var SIN_SERIE = /^(N\/?T|N\/?A|S\/?S|S\/?N|SIN ?SERIE|NO ?TIENE|NINGUNA?|X+|-+|0+|\.+|\?+)$/;
  function claveSerie(s) { return norm(s).replace(/\s+/g, ''); }
  function serieValida(s) { var k = claveSerie(s); return !!k && !SIN_SERIE.test(k); }
  function claveAsset(a) { return a ? QR.codigo(a) : ''; }
  function revision() {
    var L = lista(), porSerie = {}, porAsset = {}, sinSerie = [], sinAsset = [];
    L.forEach(function (m) {
      if (serieValida(m.serie)) (porSerie[claveSerie(m.serie)] = porSerie[claveSerie(m.serie)] || []).push(m); else sinSerie.push(m);
      var a = claveAsset(m.asset_id);
      if (a) (porAsset[a] = porAsset[a] || []).push(m); else if (!m._pendiente) sinAsset.push(m);
    });
    var grupos = function (o) { return Object.keys(o).filter(function (k) { return o[k].length > 1; }).sort().map(function (k) { return { clave: k, maquinas: o[k] }; }); };
    var r = { seriesRep: grupos(porSerie), sinSerie: sinSerie, assetRep: grupos(porAsset), sinAsset: sinAsset };
    var n = function (g) { return g.reduce(function (t, x) { return t + x.maquinas.length; }, 0); };
    r.total = r.seriesRep.length + r.sinSerie.length + r.assetRep.length + r.sinAsset.length;
    r.resumen = [r.seriesRep.length ? r.seriesRep.length + ' series repetidas (' + n(r.seriesRep) + ' máq.)' : '',
      r.sinSerie.length ? r.sinSerie.length + ' sin serie' : '',
      r.assetRep.length ? r.assetRep.length + ' Asset ID repetidos (' + n(r.assetRep) + ' máq.)' : '',
      r.sinAsset.length ? r.sinAsset.length + ' sin Asset ID' : ''].filter(Boolean).join(' · ');
    return r;
  }
  function problemasDe(m) {
    var L = lista(), a = claveAsset(m.asset_id), s = serieValida(m.serie) ? claveSerie(m.serie) : '';
    return {
      assetRep: !!a && L.some(function (x) { return x.id !== m.id && claveAsset(x.asset_id) === a; }),
      serieRep: !!s && L.some(function (x) { return x.id !== m.id && serieValida(x.serie) && claveSerie(x.serie) === s; }),
      sinSerie: !s, sinAsset: !m.asset_id
    };
  }
  async function asignarAsset(m) {
    if (navigator.onLine === false) throw new Error('Para asignar el Asset ID se necesita internet.');
    var f = await Nube.api('POST', '/rest/v1/rpc/asignar_asset_id', { p_maquina: m.id });
    if (!f || !f.id) throw new Error('No se pudo asignar el Asset ID.');
    var i = cache.filas.findIndex(function (x) { return x.id === f.id; });
    if (i >= 0) { Object.assign(cache.filas[i], f); m = cache.filas[i]; } else cache.filas.push(f);
    Object.assign(m, f); guardarCache();
    return f;
  }

  var revTab = 'seriesRep';
  function revisar(tab) {
    if (tab) revTab = tab;
    var r = revision();
    var TABS = [['seriesRep', 'Series repetidas', r.seriesRep.length], ['sinSerie', 'Sin serie', r.sinSerie.length],
      ['assetRep', 'Asset ID repetidos', r.assetRep.length], ['sinAsset', 'Sin Asset ID', r.sinAsset.length]];
    if (!r[revTab].length) { var t = TABS.filter(function (x) { return x[2]; })[0]; if (t) revTab = t[0]; }
    var jefe = Nube.esAdmin();
    // Botones de cada máquina: Editar · Ficha · Asset ID nuevo · Unir (en duplicados) · Eliminar (administrador)
    var acciones = function (m, grupo, conAsset) {
      return '<div class="rev-acc">' +
        '<button type="button" class="btn" data-editar="' + esc(m.id) + '">Editar</button>' +
        '<button type="button" class="btn" data-ficha="' + esc(m.id) + '">Ficha</button>' +
        (conAsset ? '<button type="button" class="btn" data-asignar="' + esc(m.id) + '">Asset ID nuevo</button>' : '') +
        (grupo !== undefined && jefe ? '<button type="button" class="btn" data-unir="' + grupo + '" data-maq="' + esc(m.id) + '">Unir…</button>' : '') +
        (jefe ? '<button type="button" class="btn btn-borrar" data-eliminar="' + esc(m.id) + '">Eliminar</button>' : '') + '</div>';
    };
    var item = function (m, extra) {
      return '<li class="rev-item"><button type="button" class="maq" data-editar="' + esc(m.id) + '">' +
        '<span class="maq-serie">' + esc(serieValida(m.serie) ? m.serie : (m.serie ? m.serie + ' (no válida)' : 'Sin serie')) + '</span>' +
        '<span class="maq-det">' + esc([m.tipo, m.fabricante, m.modelo].filter(Boolean).join(' · ')) + '</span>' +
        '<span class="maq-ubi">Asset ID: ' + esc(m.asset_id || '—') + (m.qr ? ' · QR: ' + esc(QR.codigo(m.qr)) : '') + '</span>' +
        '<span class="maq-ubi">' + esc(textoUbicacion(m)) + '</span>' +
        '<span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span></button>' +
        (extra || '') + '</li>';
    };
    var cuerpo;
    if (!r.total) cuerpo = '<p class="vacio">✓ Todo en orden: no hay series ni Asset ID repetidos o vacíos.</p>';
    else if (revTab === 'seriesRep' || revTab === 'assetRep') {
      cuerpo = r[revTab].map(function (g, gi) {
        return '<div class="rev-grupo"><h4>' + (revTab === 'seriesRep' ? 'Serie ' : 'Asset ID ') + esc(g.clave) + ' · ' + g.maquinas.length + ' máquinas</h4>' +
          '<ul class="lista-maq">' + g.maquinas.map(function (m) { return item(m, acciones(m, gi, revTab === 'assetRep' || !m.asset_id)); }).join('') + '</ul></div>';
      }).join('') || '<p class="vacio">Nada en esta lista.</p>';
      if (r[revTab].length) cuerpo = '<p class="nota">' + (revTab === 'assetRep' ? 'Si son máquinas distintas, asigna un <b>Asset ID nuevo</b> a una de ellas. ' : 'Si son máquinas distintas, corrige la serie con <b>Editar</b>. ') +
        'Si es la misma máquina registrada dos veces, usa <b>Unir…</b>: se queda una sola con los escaneos y el historial de las dos.</p>' + cuerpo;
    } else {
      cuerpo = (revTab === 'sinAsset' && r.sinAsset.length > 1 ? '<button type="button" class="btn btn-prim btn-bloque" data-a="asignar-todas">Asignar Asset ID a las ' + r.sinAsset.length + '</button>' : '') +
        (revTab === 'sinSerie' ? '<p class="nota">Incluye series vacías y valores como N/T o SS. Toca una máquina para escribir su serie.</p>' : '') +
        '<ul class="lista-maq">' + r[revTab].map(function (m) { return item(m, acciones(m, undefined, revTab === 'sinAsset')); }).join('') + '</ul>' || '<p class="vacio">Nada en esta lista.</p>';
    }
    var d = dialogo('<div class="dlg-cab"><h3>Revisar datos</h3><p class="nota">' + (r.total ? esc(r.resumen) : 'Sin problemas') + '</p>' +
      '<div class="rev-tabs" role="tablist">' + TABS.map(function (t) {
        return '<button type="button" role="tab" class="rev-tab' + (t[0] === revTab ? ' activo' : '') + '" aria-selected="' + (t[0] === revTab) + '" data-tab="' + t[0] + '">' + t[1] + ' <b>' + t[2] + '</b></button>';
      }).join('') + '</div></div>' +
      '<div class="rev-cuerpo">' + cuerpo + '</div><p class="alerta" hidden></p>' +
      '<div class="acciones">' + (jefe && r[revTab].length ? '<button type="button" class="btn btn-prim" data-a="excel">⬇ Descargar esta lista</button>' : '') +
      (jefe && r.total ? '<button type="button" class="btn" data-a="excel-todo">⬇ Descargar todo</button>' : '') +
      '<button type="button" class="btn" data-a="cerrar">Cerrar</button></div>', 'dlg-completo');
    var al = d.querySelector('.alerta');
    var cerrar = function () { d.close(); d.remove(); };
    d.querySelector('[data-a="cerrar"]').onclick = function () { cerrar(); pintar(); };
    var excel = function (boton, tabs) {
      var b = d.querySelector('[data-a="' + boton + '"]');
      if (b) b.onclick = function () {
        al.hidden = true;
        try { exportarRevision(tabs, r); }
        catch (e) { al.hidden = false; al.textContent = 'No se pudo crear el Excel. Cierra y vuelve a abrir la app.'; }
      };
    };
    excel('excel', TABS.filter(function (t) { return t[0] === revTab; }));
    excel('excel-todo', TABS);
    d.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { cerrar(); revisar(b.getAttribute('data-tab')); }; });
    d.querySelectorAll('[data-editar]').forEach(function (b) {
      b.onclick = function () { var m = buscarId(b.getAttribute('data-editar')); cerrar(); editar(m, null, function () { revisar(); }); };
    });
    d.querySelectorAll('[data-asignar]').forEach(function (b) {
      b.onclick = async function () {
        var m = buscarId(b.getAttribute('data-asignar'));
        if (m.asset_id && !confirm('La máquina ' + nombreMaq(m) + ' tiene el Asset ID ' + m.asset_id + '. Se le asignará uno nuevo (PH-…). ¿Continuar?')) return;
        var txt = b.textContent; b.disabled = true; b.textContent = 'Asignando…'; al.hidden = true;
        try { var f = await asignarAsset(m); toast('Asset ID asignado: ' + f.asset_id, 'ok'); cerrar(); revisar(); }
        catch (e) { al.hidden = false; al.textContent = msgError(e); b.disabled = false; b.textContent = txt; }
      };
    });
    d.querySelectorAll('[data-ficha]').forEach(function (b) {
      b.onclick = function () { var id = b.getAttribute('data-ficha'); cerrar(); ficha(id, function () { revisar(); }); };
    });
    d.querySelectorAll('[data-eliminar]').forEach(function (b) {
      b.onclick = function () { var m = buscarId(b.getAttribute('data-eliminar')); cerrar(); eliminarMaquina(m, function () { revisar(); }); };
    });
    d.querySelectorAll('[data-unir]').forEach(function (b) {
      b.onclick = function () {
        var g = r[revTab][Number(b.getAttribute('data-unir'))];
        cerrar(); unirMaquinas(g.maquinas, b.getAttribute('data-maq'), function () { revisar(); });
      };
    });
    var bt = d.querySelector('[data-a="asignar-todas"]');
    if (bt) bt.onclick = async function () {
      if (!confirm('Se asignará un Asset ID nuevo (PH-…) a ' + r.sinAsset.length + ' máquinas. ¿Continuar?')) return;
      bt.disabled = true; al.hidden = true; var ok = 0;
      for (var i = 0; i < r.sinAsset.length; i++) {
        bt.textContent = 'Asignando ' + (i + 1) + ' de ' + r.sinAsset.length + '…';
        try { await asignarAsset(r.sinAsset[i]); ok++; } catch (e) { al.hidden = false; al.textContent = msgError(e); break; }
      }
      toast(ok + ' Asset ID asignados.', ok ? 'ok' : 'mal'); cerrar(); revisar();
    };
  }

  // ---------- eliminar y unir duplicados (solo administrador; supabase/09-eliminar-unir.sql) ----------
  function quitarDelCache(id) {
    cache.filas = cache.filas.filter(function (x) { return x.id !== id; });
    cache.filas.forEach(function (x) { if (x.mesa_pareja === id) { x.mesa_pareja = null; x.mesa_montaje = null; } });
    delete escCache[id];
    guardarCache();
  }
  function errorFuncion(e) {
    if (/eliminar_maquina|unir_maquinas|PGRST202|Could not find the function/i.test(e.message)) return 'Falta instalar en Supabase el script 09-eliminar-unir.sql.';
    return msgError(e);
  }
  function resumenMaq(m) {
    return '<b>' + esc(nombreMaq(m)) + '</b> <span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span><br><small>' +
      esc([m.tipo, m.fabricante, m.modelo].filter(Boolean).join(' · ')) + '<br>Serie: ' + esc(m.serie || '—') + ' · Asset ID: ' + esc(m.asset_id || '—') +
      (m.qr ? ' · QR: ' + esc(QR.codigo(m.qr)) : '') + '<br>' + esc(textoUbicacion(m)) + '</small>';
  }
  function eliminarMaquina(m, alTerminar) {
    if (!m) return;
    var volver = function () { if (alTerminar) alTerminar(); else pintar(); };
    if (!Nube.esAdmin()) { toast('Solo el administrador puede eliminar máquinas.', 'mal'); return volver(); }
    if (m._pendiente) { toast('Esta máquina tiene cambios guardados en el celular sin subir. Sincroniza primero.', 'mal'); return volver(); }
    var d = dialogo('<form><div class="dlg-cab"><h3>Eliminar máquina</h3></div>' +
      '<div class="rev-resumen">' + resumenMaq(m) + '</div>' +
      '<p class="alerta-suave"><b>Se borra del inventario de forma definitiva</b>, junto con sus escaneos. En el historial queda una copia (quién, cuándo y por qué).' +
      (m.mesa_montaje === 'DOBLE' ? ' La otra máquina de su mesa quedará como «Sin registrar».' : '') + '</p>' +
      '<p class="nota">Si la máquina solo salió de servicio, mejor cámbiale el estado a <b>BAJA</b> con Editar.</p>' +
      '<div class="campo"><label for="el-motivo">Motivo</label><input id="el-motivo" name="motivo" maxlength="200" placeholder="Ej. registrada dos veces" autocomplete="off"></div>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-peligro">Eliminar definitivamente</button><button type="button" class="btn" data-a="cancelar">Cancelar</button></div></form>');
    var f = d.querySelector('form'), al = d.querySelector('.alerta');
    d.querySelector('[data-a="cancelar"]').onclick = function () { d.close(); volver(); };
    f.onsubmit = async function (e) {
      e.preventDefault();
      if (navigator.onLine === false) { al.hidden = false; al.textContent = 'Para eliminar se necesita internet.'; return; }
      var b = f.querySelector('[type="submit"]'); b.disabled = true; b.textContent = 'Eliminando…'; al.hidden = true;
      try {
        var r = await Nube.api('POST', '/rest/v1/rpc/eliminar_maquina', { p_maquina: m.id, p_motivo: f.elements.motivo.value.trim() || null });
        quitarDelCache(m.id);
        d.close();
        toast('Máquina ' + nombreMaq(m) + ' eliminada' + (r && r.escaneos ? ' (' + r.escaneos + ' escaneos)' : '') + '.', 'ok');
        volver();
      } catch (err) { al.hidden = false; al.textContent = errorFuncion(err); b.disabled = false; b.textContent = 'Eliminar definitivamente'; }
    };
  }
  function unirMaquinas(maquinas, elegidaId, alTerminar) {
    var volver = function () { if (alTerminar) alTerminar(); else pintar(); };
    maquinas = maquinas.filter(function (x) { return buscarId(x.id); });
    if (!Nube.esAdmin()) { toast('Solo el administrador puede unir máquinas.', 'mal'); return volver(); }
    if (maquinas.length < 2) { toast('Ya no hay duplicados en este grupo.'); return volver(); }
    if (maquinas.some(function (x) { return x._pendiente; })) { toast('Hay cambios de estas máquinas guardados en el celular sin subir. Sincroniza primero.', 'mal'); return volver(); }
    var d = dialogo('<form><div class="dlg-cab"><h3>Unir duplicados</h3>' +
      '<p class="nota">Elige la máquina que se <b>conserva</b>. Las demás se borran; sus escaneos y su historial pasan a la que se conserva, y los datos que le falten se completan con los de las otras (nunca se reemplaza un dato que ya tiene).</p></div>' +
      maquinas.map(function (x) {
        return '<label class="op-tema op-unir"><input type="radio" name="conservar" value="' + esc(x.id) + '"' + (x.id === elegidaId ? ' checked' : '') + '><span><span class="op-unir-txt">' + resumenMaq(x) + '</span></span></label>';
      }).join('') +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">Unir</button><button type="button" class="btn" data-a="cancelar">Cancelar</button></div></form>', 'dlg-completo');
    var f = d.querySelector('form'), al = d.querySelector('.alerta');
    if (!f.querySelector('input:checked')) f.querySelector('input').checked = true;
    d.querySelector('[data-a="cancelar"]').onclick = function () { d.close(); volver(); };
    f.onsubmit = async function (e) {
      e.preventDefault();
      if (navigator.onLine === false) { al.hidden = false; al.textContent = 'Para unir se necesita internet.'; return; }
      var keep = f.querySelector('input:checked').value, otras = maquinas.filter(function (x) { return x.id !== keep; });
      var mk = buscarId(keep);
      if (!confirm('Se conservará ' + nombreMaq(mk) + ' y se borrará' + (otras.length > 1 ? 'n ' + otras.length + ' máquinas' : ' ' + nombreMaq(otras[0])) + '. ¿Continuar?')) return;
      var b = f.querySelector('[type="submit"]'); b.disabled = true; al.hidden = true;
      var hechas = 0;
      try {
        for (var i = 0; i < otras.length; i++) {
          b.textContent = 'Uniendo ' + (i + 1) + ' de ' + otras.length + '…';
          var r = await Nube.api('POST', '/rest/v1/rpc/unir_maquinas', { p_conservar: keep, p_eliminar: otras[i].id });
          quitarDelCache(otras[i].id);
          if (r && r.conservada) { var j = cache.filas.findIndex(function (x) { return x.id === keep; }); if (j >= 0) cache.filas[j] = Object.assign({}, cache.filas[j], r.conservada); guardarCache(); }
          hechas++;
        }
        delete escCache[keep];
        d.close();
        toast('Listo: queda una sola máquina (' + nombreMaq(buscarId(keep)) + ').', 'ok');
        volver();
      } catch (err) {
        al.hidden = false; al.textContent = (hechas ? hechas + ' unida' + (hechas > 1 ? 's' : '') + '; ' : '') + errorFuncion(err);
        b.disabled = false; b.textContent = 'Unir';
      }
    };
  }

  // ---------- ficha ----------
  async function ficha(id, alCerrar) {
    var m = buscarId(id);
    if (!m) return;
    var admin = puede();
    var fila = function (k, v) { return '<tr><th>' + esc(ETIQUETAS[k] || k) + '</th><td>' + v + '</td></tr>'; };
    var filas = (m.neumatica ? fila('neumatica', 'Sí · cabezal de costura + caparazón neumático (una sola máquina)') + '<tr><th colspan="2" class="ficha-sub">Cabezal de costura</th></tr>' : '') +
      ['serie', 'tipo', 'grupo', 'fabricante', 'modelo'].map(function (k) { return fila(k, esc(m[k] || '—')); }).join('') +
      (m.neumatica ? '<tr><th colspan="2" class="ficha-sub">Caparazón neumático</th></tr>' + ['caparazon_serie', 'caparazon_fabricante', 'caparazon_modelo'].map(function (k) { return fila(k, esc(m[k] || '—')); }).join('') : '') +
      fila('area', esc(m.area ? NOMBRE_AREA[m.area] || m.area : '—')) +
      ['linea', 'estacion', 'estado'].map(function (k) { return fila(k, esc(m[k] || '—')); }).join('') +
      fila('asset_id', m.asset_id ? esc(m.asset_id) + (problemasDe(m).assetRep ? ' <em class="tag tag-mal">Repetido</em>' : '') : (m._pendiente ? '<i>Se asigna al sincronizar</i>' : '<i>Sin Asset ID</i>')) +
      fila('qr', esc(m.qr || '—')) +
      (esTransfer(m) ? fila('mesa_montaje', esc(textoMesa(m)) + (m.mesa_montaje === 'DOBLE' && buscarId(m.mesa_pareja) ? ' <button type="button" class="enlace" data-a="pareja">Ver</button>' : '')) : '') +
      clasifDe(m).map(function (c) { return fila(c.campo, esc(nombreClasif(c, m[c.campo]))); }).join('') +
      fila('es_relevo', m.es_relevo ? 'Sí' : 'No') + fila('fuera_servicio', m.fuera_servicio ? 'Sí' : 'No') + fila('maquina_especial', m.maquina_especial ? 'Sí' : 'No') +
      (m.maquina_especial ? fila('especial_operacion', esc(m.especial_operacion || '—')) + fila('especial_estilo', esc(m.especial_estilo || '—')) + fila('especial_linea', esc(m.especial_linea || '—')) : '') +
      (m.notas ? fila('notas', esc(m.notas)) : '') +
      Object.keys(m.extra || {}).map(function (k) { return '<tr><th>' + esc(k) + '</th><td>' + esc(m.extra[k]) + '</td></tr>'; }).join('') +
      '<tr><th>Creado</th><td>' + esc(fechaHora(m.creado)) + ' ' + esc(m.creado_por || '') + '</td></tr>' +
      (m.modificado ? '<tr><th>Último cambio</th><td>' + esc(fechaHora(m.modificado)) + ' ' + esc(m.modificado_por || '') + '</td></tr>' : '');
    var d = dialogo(
      '<div class="dlg-cab"><h3>' + esc(nombreMaq(m)) + ' <span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span></h3>' +
      (m._pendiente ? '<p class="alerta-suave">Hay cambios de esta máquina guardados en el celular que todavía no llegan al servidor.</p>' : '') + '</div>' +
      '<div class="info-grid">' +
        '<div class="info"><span>Último mantenimiento</span><div data-mant>' + htmlMantenimiento(m) + '</div></div>' +
        '<div class="info"><span>Último escaneo</span><div data-ult>' + htmlUltimo(m) + '</div></div>' +
      '</div>' +
      '<h4>Últimas 5 ubicaciones</h4><div data-hist><p class="nota">Cargando…</p></div>' +
      '<h4>Datos de la máquina</h4><table class="tabla-ficha">' + filas + '</table>' +
      '<h4>Historial de cambios</h4><div class="historial"><p class="nota">Cargando…</p></div>' +
      '<div class="acciones"><button type="button" class="btn btn-prim" data-a="escaneo">Registrar escaneo</button>' +
      (admin ? '<button type="button" class="btn" data-a="editar">Editar</button>' : '') +
      (Nube.esAdmin() ? '<button type="button" class="btn btn-borrar" data-a="eliminar">Eliminar</button>' : '') +
      '<button type="button" class="btn" data-a="cerrar">Cerrar</button></div>', 'dlg-completo');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); if (alCerrar) alCerrar(); };
    var be = d.querySelector('[data-a="eliminar"]'); if (be) be.onclick = function () { d.close(); eliminarMaquina(m, alCerrar); };
    d.querySelector('[data-a="escaneo"]').onclick = function () { d.close(); registrarEscaneo(m, null); };
    if (admin) d.querySelector('[data-a="editar"]').onclick = function () { d.close(); editar(m, null, alCerrar); };
    var bp = d.querySelector('[data-a="pareja"]'); if (bp) bp.onclick = function () { d.close(); ficha(m.mesa_pareja); };
    escaneosDe(m, true).then(function (l) { var h = d.querySelector('[data-hist]'), u = d.querySelector('[data-ult]'); if (h) h.innerHTML = htmlEscaneos(l); if (u) u.innerHTML = htmlUltimo(m, l); });
    refrescarMantUna(m).then(function () { var x = d.querySelector('[data-mant]'); if (x) x.innerHTML = htmlMantenimiento(m); });
    var hist = d.querySelector('.historial');
    try {
      var h = await Nube.api('GET', '/rest/v1/maquinas_historial?maquina_id=eq.' + encodeURIComponent(m.id) + '&order=fecha.desc&limit=50');
      hist.innerHTML = !h || !h.length ? '<p class="nota">Sin cambios registrados.</p>' : '<ul class="lista-hist">' + h.map(function (x) {
        var det = x.accion === 'alta' ? 'Alta en el inventario' :
          x.accion === 'unida' ? 'Se unió con la máquina repetida ' + ((x.antes || {}).serie || (x.antes || {}).asset_id || '') + ' (' + ((x.despues || {}).escaneos || 0) + ' escaneos pasaron a esta máquina)' :
          x.accion === 'eliminada' ? 'Eliminada' : Object.keys(x.despues || {}).map(function (k) {
          var v = function (val) { if (k === 'mesa_pareja' && val) { var p = buscarId(val); return p ? nombreMaq(p) : 'otra máquina'; } if (k === 'mesa_montaje') return val === 'DOBLE' ? 'Doble' : val === 'INDIVIDUAL' ? 'Individual' : 'Sin registrar'; if (k === 'alimentacion') return nombreAlim(val); if (k === 'puntada_seguridad') return nombreClasif(CLASIF[1], val); return fmtValor(val); };
          return (ETIQUETAS[k] || k) + ': ' + v((x.antes || {})[k]) + ' → ' + v(x.despues[k]);
        }).join('; ');
        return '<li><b>' + esc(fechaHora(x.fecha)) + '</b> ' + esc(x.usuario || '') + '<br>' + esc(det) + '</li>';
      }).join('') + '</ul>';
    } catch (e) { hist.innerHTML = '<p class="nota">No disponible sin conexión.</p>'; }
  }
  function fmtValor(v) { if (v === null || v === undefined || v === '') return '(vacío)'; if (typeof v === 'boolean') return v ? 'Sí' : 'No'; if (typeof v === 'object') return JSON.stringify(v); return String(v); }

  // ---------- alta / edición (usar) ----------
  function marcarError(f, nombre, msg) {
    var inp = f.elements[nombre], campo = inp && inp.closest('.campo'), p = campo && campo.querySelector('.error-campo');
    if (inp) { inp.setAttribute('aria-invalid', 'true'); inp.focus(); }
    if (p) { p.hidden = false; p.textContent = msg; }
    return false;
  }
  function limpiarErrores(f) {
    f.querySelectorAll('[aria-invalid]').forEach(function (i) { i.removeAttribute('aria-invalid'); });
    f.querySelectorAll('.error-campo').forEach(function (p) { p.hidden = true; });
  }

  function htmlAssetFormulario(m, nuevo) {
    if (nuevo) return '<div class="campo"><label>Asset ID</label><div class="solo-lectura">Se asigna automáticamente al guardar <small>(PH-00001, PH-00002…)</small></div></div>';
    var p = problemasDe(m);
    return '<div class="campo"><label>Asset ID</label><div class="solo-lectura" data-asset>' + (m.asset_id ? esc(m.asset_id) : '<i>Sin Asset ID</i>') +
      (p.assetRep ? ' <em class="tag tag-mal">Repetido</em>' : '') + '</div>' +
      ((!m.asset_id || p.assetRep) && puede() ? '<button type="button" class="btn btn-bloque" data-a="asignar-asset">Asignar Asset ID nuevo (PH-…)</button>' : '') + '</div>';
  }

  function editar(m, previo, alTerminar) {
    var nuevo = !m; m = m || Object.assign({ estado: 'ACTIVO', es_relevo: false, maquina_especial: false }, previo || {});
    // La opción Neumática se activa cuando el servidor ya tiene las columnas (supabase/10-neumatica.sql).
    var hayNeum = lista().some(function (x) { return 'neumatica' in x && !x._pendiente; });
    var campo = function (k, req, extra) {
      return '<div class="campo"><label for="f-' + k + '">' + ETIQUETAS[k] + (req ? ' <b class="req">*</b>' : '') + '</label>' +
        '<input id="f-' + k + '" name="' + k + '" value="' + esc(m[k] || '') + '" autocomplete="off"' + (extra || '') + '>' +
        '<p class="error-campo" hidden></p></div>';
    };
    var d = dialogo(
      '<form class="form-maq" novalidate><div class="dlg-cab"><h3>' + (nuevo ? 'Nueva máquina' : 'Editar ' + esc(nombreMaq(m))) + '</h3>' +
      '<p class="nota"><b class="req">*</b> obligatorio</p></div>' +
      '<h4>Identificación</h4><div class="rejilla">' +
        campo('serie', false, ' autocapitalize="characters" maxlength="80"') +
        campoEscaner('qr', 'QR', m.qr, ' maxlength="120"') +
        htmlAssetFormulario(m, nuevo) +
        '<label class="chk campo campo-neum"><input type="checkbox" name="neumatica"' + (m.neumatica ? ' checked' : '') + (hayNeum ? '' : ' disabled') + '> <span><b>Neumática</b> <small>(cabezal de costura + caparazón neumático con un solo QR)</small>' +
          (hayNeum ? '' : '<small class="neum-falta"><br>Falta instalar en Supabase el script 10-neumatica.sql.</small>') + '</span></label>' +
      '</div>' +
      '<fieldset class="neum"' + (m.neumatica ? '' : ' hidden') + '><legend class="solo-lector">Máquina neumática</legend>' +
        '<p class="nota">Las dos partes forman <b>una sola máquina</b>: comparten el QR, el Asset ID, la ubicación y el estado.</p>' +
        '<div class="neum-parte"><h5>1 · Cabezal de costura</h5><div class="rejilla" data-cabezal></div></div>' +
        '<div class="neum-parte"><h5>2 · Caparazón neumático</h5><div class="rejilla">' +
          campo('caparazon_serie', false, ' autocapitalize="characters" maxlength="80"') +
          selectLista('caparazon_fabricante', 'Fabricante', m.caparazon_fabricante, { mayus: true, de: ['caparazon_fabricante', 'fabricante'] }) +
          selectLista('caparazon_modelo', 'Modelo', m.caparazon_modelo, { de: ['caparazon_modelo', 'modelo'] }) +
        '</div></div></fieldset>' +
      '<h4>Máquina</h4><div class="rejilla">' +
        selectLista('tipo', ETIQUETAS.tipo, m.tipo, { req: true, mayus: true }) + selectLista('fabricante', ETIQUETAS.fabricante, m.fabricante, { mayus: true }) +
        selectLista('modelo', ETIQUETAS.modelo, m.modelo) + selectLista('grupo', ETIQUETAS.grupo, m.grupo, { mayus: true }) +
        '<div class="campo"><label for="f-estado">Estado <b class="req">*</b></label><select id="f-estado" name="estado">' +
          ESTADOS.concat(ESTADOS.indexOf(norm(m.estado)) < 0 && m.estado ? [m.estado] : []).map(function (e) {
            return '<option' + (norm(e) === norm(m.estado) ? ' selected' : '') + '>' + esc(e) + '</option>';
          }).join('') + '</select></div>' +
        '<label class="chk campo"><input type="checkbox" name="es_relevo"' + (m.es_relevo ? ' checked' : '') + '> ' + ETIQUETAS.es_relevo + '</label>' +
        '<label class="chk campo"><input type="checkbox" name="fuera_servicio"' + (m.fuera_servicio ? ' checked' : '') + '> ' + ETIQUETAS.fuera_servicio + '</label>' +
        CLASIF.map(function (c) {
          if (c.casilla) return '<label class="chk campo campo-clasif" data-para="' + c.campo + '"' + (c.aplica(m) ? '' : ' hidden') + '><input type="checkbox" name="' + c.campo + '"' + (m[c.campo] === c.opciones[0][0] ? ' checked' : '') + '> ' + c.titulo + ' <small>(' + c.tipo.toLowerCase() + ')</small></label>';
          return '<div class="campo campo-clasif" data-para="' + c.campo + '"' + (c.aplica(m) ? '' : ' hidden') + '><label for="f-' + c.campo + '">' + c.titulo + ' <small>(' + c.tipo.toLowerCase() + ', opcional)</small></label>' +
            '<select id="f-' + c.campo + '" name="' + c.campo + '"><option value="">Sin registrar</option>' +
            c.opciones.map(function (a) { return '<option value="' + a[0] + '"' + (m[c.campo] === a[0] ? ' selected' : '') + '>' + a[1] + '</option>'; }).join('') + '</select></div>';
        }).join('') +
      '</div>' +
      '<h4>Ubicación</h4><div class="rejilla">' +
        '<div class="campo"><label for="f-area">Áreas</label>' + selectArea('area', m.area) + '</div>' +
        selectLista('linea', ETIQUETAS.linea, m.linea, { mayus: true }) +
        campoEscaner('estacion', 'Estación', m.estacion, ' maxlength="80"') +
      '</div>' +
      '<h4>Máquina especial</h4>' +
      '<div class="campo"><label for="f-maquina_especial">¿Es máquina especial?</label>' +
        '<select id="f-maquina_especial" name="maquina_especial"><option value="no"' + (m.maquina_especial ? '' : ' selected') + '>No</option><option value="si"' + (m.maquina_especial ? ' selected' : '') + '>Sí</option></select></div>' +
      '<fieldset class="rejilla grupo-especial"' + (m.maquina_especial ? '' : ' hidden') + '><legend class="solo-lector">Datos de la máquina especial</legend>' +
        selectLista('especial_operacion', ETIQUETAS.especial_operacion, m.especial_operacion, { req: true, max: 120 }) +
        selectLista('especial_estilo', ETIQUETAS.especial_estilo, m.especial_estilo) +
        selectLista('especial_linea', 'Línea', m.especial_linea, { req: true, mayus: true, de: ['especial_linea', 'linea'] }) +
      '</fieldset>' +
      '<div class="campo"><label for="f-notas">Notas</label><textarea id="f-notas" name="notas" rows="2" maxlength="1000">' + esc(m.notas || '') + '</textarea></div>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">Guardar</button><button type="button" class="btn" data-a="cancelar">Cancelar</button></div></form>', 'dlg-completo');
    var form = d.querySelector('form'), alerta = d.querySelector('.alerta');
    if (alTerminar) d.addEventListener('close', function () { setTimeout(alTerminar, 0); });
    var bAsig = form.querySelector('[data-a="asignar-asset"]');
    if (bAsig) bAsig.onclick = async function () {
      bAsig.disabled = true;
      try { var f2 = await asignarAsset(m); form.querySelector('[data-asset]').textContent = f2.asset_id; bAsig.remove(); toast('Asset ID asignado: ' + f2.asset_id, 'ok'); }
      catch (e) { alerta.hidden = false; alerta.textContent = msgError(e); bAsig.disabled = false; }
    };
    enlazarListas(form);
    enlazarEscaneres(form);
    var verAlim = function () { var x = { tipo: valorCampo(form, 'tipo') }; CLASIF.forEach(function (c) { form.querySelector('[data-para="' + c.campo + '"]').hidden = !c.aplica(x); }); };
    form.addEventListener('change', function (e) { if (e.target.name === 'tipo') verAlim(); });
    form.addEventListener('input', function (e) { if (e.target.name === 'tipo') verAlim(); });
    form.elements.maquina_especial.onchange = function () { form.querySelector('.grupo-especial').hidden = this.value !== 'si'; };
    // Neumática: Serie, Fabricante y Modelo pasan a "Cabezal de costura"; aparece "Caparazón neumático".
    var cabezal = form.querySelector('[data-cabezal]'), lugares = ['serie', 'fabricante', 'modelo'].map(function (k) {
      var w = form.elements[k].closest('.campo'), ph = document.createComment(k); w.parentNode.insertBefore(ph, w); return { w: w, ph: ph };
    });
    var verNeum = function () {
      var si = form.elements.neumatica.checked;
      form.querySelector('.neum').hidden = !si;
      lugares.forEach(function (l) { if (si) cabezal.appendChild(l.w); else l.ph.parentNode.insertBefore(l.w, l.ph.nextSibling); });
    };
    form.elements.neumatica.onchange = verNeum; verNeum();
    form.addEventListener('input', function (e) { if (e.target.hasAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); var p = e.target.closest('.campo') && e.target.closest('.campo').querySelector('.error-campo'); if (p) p.hidden = true; } });
    d.querySelector('[data-a="cancelar"]').onclick = function () { d.close(); };

    form.onsubmit = async function (e) {
      e.preventDefault();
      limpiarErrores(form); alerta.hidden = true;
      var o = {};
      ['serie', 'tipo', 'fabricante', 'modelo', 'grupo', 'linea', 'estacion', 'qr', 'notas', 'especial_operacion', 'especial_estilo', 'especial_linea', 'caparazon_serie', 'caparazon_fabricante', 'caparazon_modelo'].forEach(function (k) { o[k] = valorCampo(form, k) || null; }); // Asset ID: lo asigna el sistema
      var largo = { especial_operacion: 120 }, sobra = ['tipo', 'fabricante', 'modelo', 'grupo', 'linea', 'especial_operacion', 'especial_estilo', 'especial_linea', 'caparazon_fabricante', 'caparazon_modelo'].filter(function (k) { return o[k] && o[k].length > (largo[k] || 80); })[0];
      if (sobra) return marcarError(form, sobra, 'Máximo ' + (largo[sobra] || 80) + ' caracteres.');
      ['serie', 'tipo', 'fabricante', 'grupo', 'linea', 'estacion', 'especial_linea', 'caparazon_serie', 'caparazon_fabricante'].forEach(function (k) { if (o[k]) o[k] = o[k].replace(/\s+/g, ' ').toUpperCase(); });
      o.neumatica = form.elements.neumatica.checked;
      if (!o.neumatica) { o.caparazon_serie = null; o.caparazon_fabricante = null; o.caparazon_modelo = null; }
      if (!hayNeum) ['neumatica', 'caparazon_serie', 'caparazon_fabricante', 'caparazon_modelo'].forEach(function (k) { delete o[k]; });
      o.estado = form.elements.estado.value; o.es_relevo = form.elements.es_relevo.checked; o.fuera_servicio = form.elements.fuera_servicio.checked;
      o.area = areaValida(form.elements.area.value);
      o.maquina_especial = form.elements.maquina_especial.value === 'si';
      if (!o.maquina_especial) { o.especial_operacion = null; o.especial_estilo = null; o.especial_linea = null; }
      CLASIF.forEach(function (c) { var el = form.elements[c.campo]; o[c.campo] = !c.aplica(o) ? null : c.casilla ? (el.checked ? c.opciones[0][0] : c.porDefecto) : (el.value || null); });
      // Validaciones (el servidor también valida área y largos)
      if (!o.tipo) return marcarError(form, 'tipo', 'Selecciona el tipo de máquina (o elige Otro y escríbelo).');
      if (o.maquina_especial && !o.especial_operacion) return marcarError(form, 'especial_operacion', 'Selecciona la operación (o elige Otro y escríbela).');
      if (o.maquina_especial && !o.especial_linea) return marcarError(form, 'especial_linea', 'Selecciona la línea de la máquina especial.');
      // Avisos (no bloquean): serie vacía o repetida, QR repetido.
      if (!serieValida(o.serie) && !confirm((o.neumatica ? 'El cabezal de costura queda SIN SERIE' : 'La máquina queda SIN SERIE') + (o.serie ? ' ("' + o.serie + '" no es una serie válida)' : '') + '. Aparecerá en "Revisar datos". ¿Guardar de todos modos?')) { marcarError(form, 'serie', 'Escribe la serie de la máquina.'); return; }
      var dupS = serieValida(o.serie) ? lista().filter(function (x) { return x.id !== m.id && serieValida(x.serie) && claveSerie(x.serie) === claveSerie(o.serie); }) : [];
      if (dupS.length && !confirm('La serie ' + o.serie + ' ya la tiene: ' + dupS.map(function (x) { return nombreMaq(x) + ' (' + (x.asset_id || 'sin Asset ID') + ')'; }).join(', ') + '. ¿Guardar de todos modos?')) { marcarError(form, 'serie', 'Serie repetida.'); return; }
      var dup = lista().filter(function (x) { return x.id !== m.id && o.qr && x.qr && QR.codigo(x.qr) === QR.codigo(o.qr); });
      if (dup.length && !confirm('El QR ya lo tiene ' + dup.map(nombreMaq).join(', ') + '. ¿Guardar de todos modos?')) return;
      var btn = form.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        var id = nuevo ? Cola.uuid() : m.id;
        var reg = await Cola.agregar({ tipo: 'maquina', op: nuevo ? 'crear' : 'editar', objetivo: id, datos: o, descripcion: (nuevo ? 'Nueva máquina ' : 'Cambios en ') + (o.serie || o.qr || m.asset_id || 'sin serie') });
        var fila = buscarId(id);
        if (!fila) { fila = { id: id, extra: {}, creado: new Date().toISOString(), creado_por: Nube.email() }; cache.filas.push(fila); }
        Object.assign(fila, o, { _pendiente: reg.estado === 'sincronizado' ? undefined : reg.estado });
        guardarCache(); d.close(); pintar();
        toast(reg.estado === 'sincronizado' ? 'Máquina ' + nombreMaq(fila) + ' guardada' + (nuevo && fila.asset_id ? ' · Asset ID ' + fila.asset_id : '') + '.' :
          reg.estado === 'error' ? 'Guardada en el celular, pero el servidor la rechazó: ' + reg.error :
          'Guardada en el celular. Se enviará al volver la conexión' + (nuevo ? ' y ahí recibirá su Asset ID.' : '.'), reg.estado === 'sincronizado' ? 'ok' : reg.estado === 'error' ? 'mal' : 'aviso');
      } catch (err) {
        alerta.hidden = false; alerta.textContent = 'No se pudo guardar en el celular: ' + err.message;
        btn.disabled = false; btn.textContent = 'Guardar';
      }
    };
  }

  // Cuando un registro de la cola llega al servidor, se actualiza la copia local con lo que devolvió.
  Cola.alSincronizarRegistro(function (reg, filaServidor) {
    if (reg.tipo === 'maquina' && filaServidor) {
      var i = cache.filas.findIndex(function (x) { return x.id === filaServidor.id; });
      if (i >= 0) cache.filas[i] = filaServidor; else cache.filas.push(filaServidor);
      guardarCache();
    }
    if (reg.tipo === 'escaneo') delete escCache[reg.objetivo];
    if (reg.tipo === 'mesa' && filaServidor && filaServidor.maquinas) {
      filaServidor.maquinas.forEach(function (f) {
        var i = cache.filas.findIndex(function (x) { return x.id === f.id; });
        if (i >= 0) cache.filas[i] = f; else cache.filas.push(f);
      });
      guardarCache();
      if (filaServidor.resultado === 'obsoleto') toast('La instalación en la mesa de ' + nombreMaq(buscarId(reg.objetivo) || {}) + ' no se aplicó: alguien registró un cambio más reciente.', 'aviso');
    }
    clearTimeout(tRepintar);
    tRepintar = setTimeout(function () { aplicarPendientes().then(pintar); }, 300);
  });
  var tRepintar = null;

  // ---------- importar Excel (usar) ----------
  function elegirArchivo() {
    return new Promise(function (ok) {
      var i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx';
      i.onchange = function () { ok(i.files[0] || null); }; i.click();
    });
  }
  /** Fecha de Excel (número de serie) → "AAAA-MM-DD" o "AAAA-MM-DD HH:MM". */
  function fechaExcel(v) {
    var n = Number(v);
    if (!/^\d+(\.\d+)?$/.test(String(v)) || n < 20000 || n > 80000) return v;
    var iso = new Date(Math.round((n - 25569) * 86400) * 1000).toISOString();
    return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : iso.slice(0, 10) + ' ' + iso.slice(11, 16);
  }
  /** Convierte filas del Excel en máquinas. Devuelve { maquinas, sinMapear, hoja, avisos }. */
  function leerMaquinas(filas, hoja) {
    var iCab = filas.findIndex(function (f) { return f.some(function (c) { return norm(c) === 'SERIE'; }); });
    if (iCab < 0) throw new Error('No se encontró la fila de encabezados (debe tener una columna SERIE).');
    var cab = filas[iCab].map(function (c) { return norm(c); });
    var mapa = cab.map(function (c) { return COLUMNAS_EXCEL[c] || null; });
    var usados = {}, avisos = [];
    mapa.forEach(function (k, i) { if (k) { if (usados[k]) mapa[i] = null; else usados[k] = 1; } });
    var maquinas = [];
    filas.slice(iCab + 1).forEach(function (f, n) {
      if (!f.some(function (c) { return txt(c); })) return;
      var m = { extra: {} };
      cab.forEach(function (c, i) {
        var v = txt(f[i]);
        if (mapa[i]) m[mapa[i]] = v || null;
        else if (c && v && COLUMNAS_IGNORAR.indexOf(c) < 0) m.extra[filas[iCab][i].trim()] = /FECHA/.test(c) ? fechaExcel(v) : v;
      });
      if (m.serie === '0') m.serie = null;
      ['serie', 'tipo', 'fabricante', 'grupo', 'linea', 'estado'].forEach(function (k) { if (m[k]) m[k] = m[k].replace(/\s+/g, ' ').toUpperCase(); });
      if ('area' in m) {
        var a = areaValida(m.area);
        if (m.area && !a) avisos.push('Fila ' + (iCab + n + 2) + ': área "' + m.area + '" no está en la lista; se deja sin área.');
        m.area = a;
      }
      if ('maquina_especial' in m) m.maquina_especial = !!(m.maquina_especial && m.maquina_especial !== '.');
      ['especial_operacion', 'especial_estilo'].forEach(function (k) { if (k in m && m[k] === '.') m[k] = null; });
      if (!m.serie && !m.asset_id && !m.qr) return;
      maquinas.push(m);
    });
    return { maquinas: maquinas, hoja: hoja, avisos: avisos, sinMapear: cab.filter(function (c, i) { return c && !mapa[i] && COLUMNAS_IGNORAR.indexOf(c) < 0; }) };
  }

  /** Empareja con el inventario actual: Asset ID → QR → serie+tipo. */
  function planificar(maquinas) {
    var L = lista(), porAsset = {}, porQR = {}, porSerie = {};
    L.forEach(function (x) {
      if (x.asset_id) (porAsset[QR.codigo(x.asset_id)] = porAsset[QR.codigo(x.asset_id)] || []).push(x);
      if (x.qr) (porQR[QR.codigo(x.qr)] = porQR[QR.codigo(x.qr)] || []).push(x);
      if (x.serie) (porSerie[QR.serie(x.serie) + '|' + norm(x.tipo)] = porSerie[QR.serie(x.serie) + '|' + norm(x.tipo)] || []).push(x);
    });
    var usados = {}, plan = { nuevas: [], cambios: [], iguales: 0, avisos: [] };
    var comparar = ['asset_id', 'qr', 'serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado', 'area', 'maquina_especial', 'especial_operacion', 'especial_estilo'];
    maquinas.forEach(function (m) {
      var cand = (m.asset_id && porAsset[QR.codigo(m.asset_id)]) || (m.qr && porQR[QR.codigo(m.qr)]) ||
        (m.serie && porSerie[QR.serie(m.serie) + '|' + norm(m.tipo)]) || [];
      cand = cand.filter(function (x) { return !usados[x.id]; });
      var ex = cand[0];
      if (!ex) { m.id = Cola.uuid(); m.estado = m.estado || 'ACTIVO'; plan.nuevas.push(m); return; }
      usados[ex.id] = true;
      var cambio = {};
      comparar.forEach(function (k) {
        if (!(k in m)) return;
        if (k === 'maquina_especial') { if (!!m[k] !== !!ex[k]) cambio[k] = !!m[k]; return; }
        if (txt(m[k]) !== txt(ex[k]) && !(k === 'estado' && !m[k])) cambio[k] = m[k];
      });
      if (JSON.stringify(m.extra || {}) !== JSON.stringify(ex.extra || {})) cambio.extra = m.extra;
      if (Object.keys(cambio).length) { cambio.id = ex.id; plan.cambios.push({ antes: ex, cambio: cambio }); } else plan.iguales++;
    });
    var vistos = {};
    maquinas.forEach(function (m) {
      var k = m.asset_id ? QR.codigo(m.asset_id) : '';
      if (k) { if (vistos[k]) plan.avisos.push('Asset ID ' + k + ' repetido en el Excel (' + (vistos[k].serie || '?') + ' y ' + (m.serie || '?') + ').'); else vistos[k] = m; }
    });
    plan.noEnExcel = L.filter(function (x) { return !usados[x.id]; }).length;
    return plan;
  }

  async function importarExcel() {
    if (!Nube.esAdmin()) return toast('Solo el administrador puede importar el Excel.', 'aviso');
    if (navigator.onLine === false) return toast('Para importar el Excel se necesita internet.', 'mal');
    var archivo = await elegirArchivo();
    if (!archivo) return;
    var plan, info;
    try {
      var buf = await archivo.arrayBuffer();
      var hojas = await XlsxLeer.hojas(buf);
      var hoja = hojas.find(function (h) { return norm(h) === 'MAQUINAS'; }) || hojas[0];
      var r = await XlsxLeer.filas(buf, hoja);
      info = leerMaquinas(r.filas, r.hoja);
      plan = planificar(info.maquinas);
      plan.avisos = info.avisos.concat(plan.avisos);
    } catch (e) { return toast('No se pudo leer el Excel: ' + e.message, 'mal'); }
    var ejemplos = plan.cambios.slice(0, 8).map(function (c) {
      return '<li><b>' + esc(nombreMaq(c.antes)) + '</b>: ' + esc(Object.keys(c.cambio).filter(function (k) { return k !== 'id'; }).map(function (k) {
        return (ETIQUETAS[k] || k) + (k === 'extra' ? '' : ' ' + fmtValor(c.antes[k]) + ' → ' + fmtValor(c.cambio[k]));
      }).join('; ')) + '</li>';
    }).join('');
    var d = dialogo('<h3>Importar inventario</h3>' +
      '<p>Archivo <b>' + esc(archivo.name) + '</b>, hoja <b>' + esc(info.hoja) + '</b>: ' + info.maquinas.length + ' máquinas.</p>' +
      '<ul class="lista-plan"><li><b>' + plan.nuevas.length + '</b> nuevas</li><li><b>' + plan.cambios.length + '</b> con cambios</li>' +
      '<li><b>' + plan.iguales + '</b> sin cambios</li><li><b>' + plan.noEnExcel + '</b> del inventario actual no están en el Excel (no se tocan)</li></ul>' +
      (ejemplos ? '<details><summary>Ver cambios (' + plan.cambios.length + ')</summary><ul class="lista-hist">' + ejemplos + (plan.cambios.length > 8 ? '<li>…</li>' : '') + '</ul></details>' : '') +
      (plan.avisos.length ? '<details open><summary>Avisos (' + plan.avisos.length + ')</summary><ul class="lista-hist">' + plan.avisos.slice(0, 20).map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ul></details>' : '') +
      (info.sinMapear.length ? '<p class="nota">Columnas guardadas como datos adicionales: ' + esc(info.sinMapear.join(', ')) + '.</p>' : '') +
      '<p class="nota">Nada se borra. Cada cambio queda en el historial de la máquina.</p><p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="button" class="btn btn-prim" data-a="ok"' + (plan.nuevas.length + plan.cambios.length ? '' : ' disabled') + '>Importar</button>' +
      '<button type="button" class="btn" data-a="cancelar">Cancelar</button></div>');
    d.querySelector('[data-a="cancelar"]').onclick = function () { d.close(); };
    d.querySelector('[data-a="ok"]').onclick = async function () {
      var b = this, alerta = d.querySelector('.alerta'); b.disabled = true;
      try {
        var hechos = 0, total = plan.nuevas.length + plan.cambios.length;
        for (var i = 0; i < plan.nuevas.length; i += 200) {
          b.textContent = 'Importando ' + hechos + ' de ' + total + '…';
          var lote = plan.nuevas.slice(i, i + 200);
          await Nube.api('POST', '/rest/v1/' + TABLA + '?on_conflict=id', lote.map(function (m) {
            var o = {}; CAMPOS.concat(['id']).forEach(function (k) { if (k in m) o[k] = m[k]; });
            if (!('es_relevo' in o)) o.es_relevo = false; if (!('maquina_especial' in o)) o.maquina_especial = false; return o;
          }), { Prefer: 'resolution=merge-duplicates,return=minimal' });
          hechos += lote.length;
        }
        for (var k = 0; k < plan.cambios.length; k++) {
          if (k % 10 === 0) b.textContent = 'Importando ' + hechos + ' de ' + total + '…';
          var c = Object.assign({}, plan.cambios[k].cambio), id = c.id; delete c.id;
          await Nube.api('PATCH', '/rest/v1/' + TABLA + '?id=eq.' + encodeURIComponent(id), c, { Prefer: 'return=minimal' });
          hechos++;
        }
        d.close();
        toast('Inventario importado: ' + plan.nuevas.length + ' nuevas, ' + plan.cambios.length + ' actualizadas.', 'ok');
        mant.fecha = null; descargar();
      } catch (e) {
        alerta.hidden = false; alerta.textContent = msgError(e) + ' Lo ya importado se conserva; puedes volver a importar el mismo archivo.';
        b.disabled = false; b.textContent = 'Reintentar';
        descargar();
      }
    };
  }

  // ---------- exportar ----------
  // ---------- exportar a Excel: registro + resumen ejecutivo (solo administrador) ----------
  var NOMBRE_ESTADO = { ACTIVO: 'Activo', INACTIVO: 'Inactivo', REPARACION: 'En reparación', BAJA: 'Baja', DESCARTADO: 'Descartado' };
  function estiloEstado(e) { e = norm(e); return e === 'ACTIVO' ? 'estOk' : e === 'REPARACION' ? 'estAviso' : (e === 'BAJA' || e === 'DESCARTADO') ? 'estMal' : 'estGris'; }
  function fechaO(v) { if (!v) return null; var d = new Date(String(v).length === 10 ? v + 'T12:00:00' : v); return isNaN(d) ? null : d; }
  function exportarCSV() { return exportarExcel(); }
  function exportarExcel() {
    if (!Nube.esAdmin()) return toast('Solo el administrador puede exportar el inventario.', 'aviso');
    if (!root.XlsxEscribir) return toast('No se pudo preparar el Excel. Cierra y vuelve a abrir la app.', 'mal');
    var L = lista().slice().sort(function (x, y) {
      return String(x.area || 'ZZZ').localeCompare(String(y.area || 'ZZZ')) || String(x.linea || '').localeCompare(String(y.linea || ''), 'es', { numeric: true }) ||
        String(x.tipo || '').localeCompare(String(y.tipo || '')) || String(x.serie || '').localeCompare(String(y.serie || ''), 'es', { numeric: true });
    });
    var ahora = new Date(), quien = (Nube.perfil() && Nube.perfil().nombre) || Nube.email() || '';
    var fechaTxt = ahora.toLocaleDateString('es-HN', { day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + ahora.toLocaleTimeString('es-HN', { hour: '2-digit', minute: '2-digit' });
    var pie = 'Pinehurst MFG · Inventario de máquinas · ' + ahora.toLocaleDateString('es-HN');

    // ===== Hoja 1: registro de todas las máquinas =====
    var COLS = [
      ['Serie', 16], ['Tipo de máquina', 24], ['Grupo', 18], ['Fabricante', 16], ['Modelo', 16], ['Área', 12], ['Línea / ubicación', 16], ['Estación', 9],
      ['Estado', 14], ['Máquina de relevo (PIT)', 11], ['Fuera de servicio', 10], ['Máquina especial', 10], ['Operación', 18], ['Estilo', 14], ['Línea (máquina especial)', 14],
      ['Mesa (transfer)', 13], ['Otra máquina de la mesa', 14], ['Alimentación (lockstitch)', 15], ['Puntada de seguridad (overlock)', 15], ['Neumática', 10], ['Serie del caparazón', 16], ['Fabricante del caparazón', 16], ['Modelo del caparazón', 16], ['Asset ID', 26], ['QR', 14], ['Último escaneo', 16], ['Notas', 30],
      ['Último cambio', 16], ['Modificado por', 26], ['Último mantenimiento', 16]
    ];
    var filas1 = [
      [{ v: 'Inventario de máquinas', s: 'titulo', colspan: 6 }],
      [{ v: 'Pinehurst MFG · Generado el ' + fechaTxt + (quien ? ' · ' + quien : '') + ' · ' + L.length + ' máquinas', s: 'subtitulo', colspan: 10 }],
      null,
      COLS.map(function (c) { return { v: c[0], s: 'encabezado' }; })
    ];
    L.forEach(function (m, i) {
      var z = i % 2 === 1, t = z ? 'cebra' : 'celda', tc = z ? 'cebraC' : 'celdaC', tf = z ? 'fechaCebra' : 'fecha', td = z ? 'fechaDCebra' : 'fechaD';
      var par = m.mesa_pareja && buscarId(m.mesa_pareja), x = mant.porId[m.id];
      filas1.push([
        { v: m.serie, s: t }, { v: m.tipo, s: t }, { v: m.grupo, s: t }, { v: m.fabricante, s: t }, { v: m.modelo, s: t },
        { v: m.area ? NOMBRE_AREA[m.area] || m.area : '', s: tc }, { v: m.linea, s: tc }, { v: m.estacion, s: tc },
        { v: m.estado ? NOMBRE_ESTADO[norm(m.estado)] || m.estado : 'Sin estado', s: estiloEstado(m.estado) },
        { v: m.es_relevo ? 'Sí' : 'No', s: tc }, { v: m.fuera_servicio ? 'Sí' : 'No', s: tc }, { v: m.maquina_especial ? 'Sí' : 'No', s: tc },
        { v: m.especial_operacion, s: t }, { v: m.especial_estilo, s: t }, { v: m.especial_linea, s: tc },
        { v: esTransfer(m) ? (m.mesa_montaje === 'DOBLE' ? 'Doble' : m.mesa_montaje === 'INDIVIDUAL' ? 'Individual' : 'Sin registrar') : '', s: tc },
        { v: par ? nombreMaq(par) : '', s: tc }, { v: esLockstitch(m) ? nombreAlim(m.alimentacion) : '', s: tc }, { v: esOverlock(m) ? nombreClasif(CLASIF[1], m.puntada_seguridad) : '', s: tc },
        { v: m.neumatica ? 'Sí' : 'No', s: tc }, { v: m.caparazon_serie, s: t }, { v: m.caparazon_fabricante, s: t }, { v: m.caparazon_modelo, s: t }, { v: m.asset_id, s: t }, { v: m.qr ? QR.codigo(m.qr) : '', s: tc },
        { v: fechaO(m.ultimo_escaneo_en), s: tf }, { v: m.notas, s: t }, { v: fechaO(m.modificado), s: tf }, { v: m.modificado_por, s: t },
        { v: x && x.u ? fechaO(x.u) : null, s: td }
      ]);
    });
    var ultimaCol = XlsxEscribir.columna(COLS.length - 1);
    var hoja1 = {
      nombre: 'Máquinas', columnas: COLS.map(function (c) { return c[1]; }), filas: filas1,
      alturas: { 0: 30, 1: 18, 3: 32 }, congelar: { fila: 4, col: 1 }, filtro: 'A4:' + ultimaCol + (filas1.length),
      titulosImprimir: '$4:$4', horizontal: true, ajustarAncho: true, pie: pie
    };

    // ===== Hoja 2: resumen ejecutivo =====
    var tot = L.length || 1, R = [], alt = {}, barras = [];
    var cuenta = function (fn) { return L.filter(fn).length; };
    var est = function (m) { return norm(m.estado); };
    var n = {
      total: L.length, activas: cuenta(function (m) { return est(m) === 'ACTIVO'; }), rep: cuenta(function (m) { return est(m) === 'REPARACION'; }),
      inact: cuenta(function (m) { return est(m) === 'INACTIVO'; }), baja: cuenta(function (m) { return est(m) === 'BAJA' || est(m) === 'DESCARTADO'; }),
      relevo: cuenta(function (m) { return m.es_relevo; }), especiales: cuenta(function (m) { return m.maquina_especial; })
    };
    var fila = function (celdas, alto) { if (alto) alt[R.length] = alto; R.push([null].concat(celdas)); return R.length - 1; };
    var vacia = function () { R.push(null); };
    var seccion = function (t) { vacia(); fila([{ v: t, s: 'seccion', colspan: 6 }], 22); };
    var pct = function (a, b) { return b ? a / b : 0; };
    var celdaPct = function (v, s) { return { v: v, s: s || 'tdP' }; };

    fila([{ v: 'Resumen ejecutivo · Inventario de maquinaria', s: 'titulo', colspan: 6 }], 32);
    fila([{ v: 'Pinehurst MFG · Corte al ' + fechaTxt + (quien ? ' · Elaborado por ' + quien : ''), s: 'subtitulo', colspan: 6 }], 18);
    vacia();
    var KPI = [['Máquinas en total', n.total], ['Activas', n.activas], ['En reparación', n.rep], ['Inactivas', n.inact], ['Baja / descartadas', n.baja], ['De relevo (PIT)', n.relevo]];
    fila(KPI.map(function (k) { return { v: k[1], s: 'kpiNum' }; }), 38);
    fila(KPI.map(function (k) { return { v: k[0].toUpperCase(), s: 'kpiEt' }; }), 26);
    fila(KPI.map(function (k, i) { return i ? { v: pct(k[1], tot), s: 'kpiPct' } : { v: 'del parque', s: 'kpiPct' }; }), 18);
    vacia();
    fila([{ v: 'Disponibilidad del parque (activas / total): ' + (pct(n.activas, tot) * 100).toFixed(1) + '%   ·   Máquinas especiales: ' + n.especiales + '   ·   Tipos de máquina: ' + resumen().tipos, s: 'subtitulo', colspan: 6 }], 18);

    // 1. Estado
    seccion('1. Estado del parque de máquinas');
    fila([{ v: 'Estado', s: 'thI', colspan: 2 }, { v: 'Máquinas', s: 'th' }, { v: '% del total', s: 'th' }, { v: 'Distribución', s: 'th', colspan: 2 }], 20);
    var estados = {}; L.forEach(function (m) { var k = est(m) || 'SIN ESTADO'; estados[k] = (estados[k] || 0) + 1; });
    var ordenE = ['ACTIVO', 'REPARACION', 'INACTIVO', 'BAJA', 'DESCARTADO'];
    var claves = Object.keys(estados).sort(function (a, b) { var ia = ordenE.indexOf(a), ib = ordenE.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || estados[b] - estados[a]; });
    if (claves.indexOf('REPARACION') < 0) claves.splice(1, 0, 'REPARACION');
    var ini = R.length;
    claves.forEach(function (k) {
      var c = estados[k] || 0;
      fila([{ v: NOMBRE_ESTADO[k] || (k === 'SIN ESTADO' ? 'Sin estado' : k), s: 'td', colspan: 2 }, { v: c, s: 'tdN' }, celdaPct(pct(c, tot)), { v: pct(c, tot), s: 'tdP', colspan: 2 }]);
    });
    barras.push({ rango: 'F' + (ini + 1) + ':F' + R.length, color: '0A4A7A', soloBarra: true });
    fila([{ v: 'Total', s: 'totI', colspan: 2 }, { v: n.total, s: 'totN' }, celdaPct(1, 'totP'), { v: null, s: 'totI', colspan: 2 }]);

    // 2. Por área
    seccion('2. Máquinas por área');
    fila([{ v: 'Área', s: 'thI', colspan: 2 }, { v: 'Total', s: 'th' }, { v: 'Activas', s: 'th' }, { v: 'En reparación', s: 'th' }, { v: 'Disponibilidad', s: 'th' }], 20);
    var porArea = AREAS.map(function (a) { return [a[1], L.filter(function (m) { return m.area === a[0]; })]; }).concat([['Sin área asignada', L.filter(function (m) { return !m.area; })]])
      .filter(function (x) { return x[1].length; }).sort(function (a, b) { return b[1].length - a[1].length; });
    ini = R.length;
    porArea.forEach(function (x) {
      var g = x[1], act = g.filter(function (m) { return est(m) === 'ACTIVO'; }).length;
      fila([{ v: x[0], s: 'td', colspan: 2 }, { v: g.length, s: 'tdN' }, { v: act, s: 'tdN' }, { v: g.filter(function (m) { return est(m) === 'REPARACION'; }).length, s: 'tdN' }, celdaPct(pct(act, g.length))]);
    });
    barras.push({ rango: 'D' + (ini + 1) + ':D' + R.length, color: '5B8DB8' });
    fila([{ v: 'Total', s: 'totI', colspan: 2 }, { v: n.total, s: 'totN' }, { v: n.activas, s: 'totN' }, { v: n.rep, s: 'totN' }, celdaPct(pct(n.activas, tot), 'totP')]);

    // 3. Tipos de máquina por área (transfer por mesa, lockstitch por alimentación, overlock por puntada de seguridad)
    seccion('3. Tipos de máquina por área');
    fila([{ v: 'Área / tipo de máquina', s: 'thI', colspan: 2 }, { v: 'Cantidad', s: 'th' }, { v: 'Activas', s: 'th' }, { v: 'En reparación', s: 'th' }, { v: '% del área', s: 'th' }], 20);
    var cuentaG = function (g, e) { return g.filter(function (m) { return est(m) === e; }).length; };
    porArea.forEach(function (x, ia) {
      var g = x[1];
      fila([{ v: x[0], s: 'totI', colspan: 2 }, { v: g.length, s: 'totN' }, { v: cuentaG(g, 'ACTIVO'), s: 'totN' }, { v: cuentaG(g, 'REPARACION'), s: 'totN' }, celdaPct(1, 'totP')]);
      var pt = {}; g.forEach(function (m) { var k = norm(m.tipo) || 'SIN TIPO'; (pt[k] = pt[k] || []).push(m); });
      Object.keys(pt).sort(function (a, b) { return pt[b].length - pt[a].length || a.localeCompare(b); }).forEach(function (k) {
        var gt = pt[k];
        fila([{ v: k, s: 'td', colspan: 2 }, { v: gt.length, s: 'tdN' }, { v: cuentaG(gt, 'ACTIVO'), s: 'tdN' }, { v: cuentaG(gt, 'REPARACION'), s: 'tdN' }, celdaPct(pct(gt.length, g.length))]);
        var sub = esTransfer(gt[0]) ? [['Mesa individual', function (m) { return m.mesa_montaje === 'INDIVIDUAL'; }], ['Mesa doble', function (m) { return m.mesa_montaje === 'DOBLE'; }], ['Mesa sin registrar', function (m) { return m.mesa_montaje !== 'INDIVIDUAL' && m.mesa_montaje !== 'DOBLE'; }]]
          : clasifDe(gt[0]).reduce(function (s, c) {
            return s.concat(c.opciones.map(function (a) { return [a[1], function (m) { return valorClasif(c, m[c.campo]) === a[0]; }]; }),
              c.casilla ? [] : [[c.sinReg, function (m) { return !c.opciones.some(function (a) { return a[0] === m[c.campo]; }); }]]);
          }, []);
        sub.forEach(function (s) {
          var gs = gt.filter(s[1]); if (!gs.length) return;
          fila([{ v: '↳ ' + s[0], s: 'tdSub', colspan: 2 }, { v: gs.length, s: 'tdSubN' }, { v: cuentaG(gs, 'ACTIVO'), s: 'tdSubN' }, { v: cuentaG(gs, 'REPARACION'), s: 'tdSubN' }, { v: pct(gs.length, g.length), s: 'tdSubP' }]);
        });
      });
      if (ia < porArea.length - 1) vacia();
    });

    // 4. Por tipo
    seccion('4. Máquinas por tipo (15 principales)');
    fila([{ v: 'Tipo de máquina', s: 'thI', colspan: 2 }, { v: 'Total', s: 'th' }, { v: 'Activas', s: 'th' }, { v: 'En reparación', s: 'th' }, { v: 'Disponibilidad', s: 'th' }], 20);
    var porTipo = {}; L.forEach(function (m) { var k = norm(m.tipo) || 'SIN TIPO'; (porTipo[k] = porTipo[k] || []).push(m); });
    var tipos = Object.keys(porTipo).sort(function (a, b) { return porTipo[b].length - porTipo[a].length; });
    var resto = tipos.slice(15).reduce(function (t, k) { return t.concat(porTipo[k]); }, []);
    ini = R.length;
    tipos.slice(0, 15).map(function (k) { return [k, porTipo[k]]; }).concat(resto.length ? [['Otros tipos (' + (tipos.length - 15) + ')', resto]] : []).forEach(function (x) {
      var g = x[1], act = g.filter(function (m) { return est(m) === 'ACTIVO'; }).length;
      fila([{ v: x[0], s: 'td', colspan: 2 }, { v: g.length, s: 'tdN' }, { v: act, s: 'tdN' }, { v: g.filter(function (m) { return est(m) === 'REPARACION'; }).length, s: 'tdN' }, celdaPct(pct(act, g.length))]);
    });
    barras.push({ rango: 'D' + (ini + 1) + ':D' + R.length, color: '5B8DB8' });

    // 5. Transfer en la mesa
    var tr = L.filter(esTransfer), trTot = tr.length || 1;
    var ind = tr.filter(function (m) { return m.mesa_montaje === 'INDIVIDUAL'; }).length, dob = tr.filter(function (m) { return m.mesa_montaje === 'DOBLE'; }).length;
    seccion('5. Máquinas transfer · instalación en la mesa');
    fila([{ v: 'Concepto', s: 'thI', colspan: 2 }, { v: 'Cantidad', s: 'th' }, { v: '% de transfer', s: 'th' }, { v: 'Distribución', s: 'th', colspan: 2 }], 20);
    ini = R.length;
    [['Individual (1 máquina por mesa)', ind], ['En mesa doble (máquinas)', dob], ['Sin registrar', tr.length - ind - dob]].forEach(function (x) {
      fila([{ v: x[0], s: 'td', colspan: 2 }, { v: x[1], s: 'tdN' }, celdaPct(pct(x[1], trTot)), { v: pct(x[1], trTot), s: 'tdP', colspan: 2 }]);
    });
    barras.push({ rango: 'F' + (ini + 1) + ':F' + R.length, color: '0A4A7A', soloBarra: true });
    fila([{ v: 'Total máquinas transfer', s: 'totI', colspan: 2 }, { v: tr.length, s: 'totN' }, celdaPct(tr.length ? 1 : 0, 'totP'), { v: 'Mesas dobles: ' + Math.floor(dob / 2), s: 'totI', colspan: 2 }]);

    // 6 y 7. Lockstitch (tipo de alimentación) y overlock (puntada de seguridad)
    CLASIF.forEach(function (c, ic) {
      var gc = L.filter(c.aplica), gTot = gc.length || 1;
      seccion((6 + ic) + '. Máquinas ' + c.tipo.toLowerCase() + ' · ' + c.titulo.toLowerCase());
      fila([{ v: c.titulo, s: 'thI', colspan: 2 }, { v: 'Cantidad', s: 'th' }, { v: '% de ' + c.tipo.toLowerCase(), s: 'th' }, { v: 'Distribución', s: 'th', colspan: 2 }], 20);
      ini = R.length;
      var reg = 0;
      c.opciones.map(function (a) { var k = gc.filter(function (m) { return valorClasif(c, m[c.campo]) === a[0]; }).length; reg += k; return [a[1], k]; })
        .concat(c.casilla ? [] : [['Sin registrar', gc.length - reg]]).forEach(function (x) {
          fila([{ v: x[0], s: 'td', colspan: 2 }, { v: x[1], s: 'tdN' }, celdaPct(pct(x[1], gTot)), { v: pct(x[1], gTot), s: 'tdP', colspan: 2 }]);
        });
      barras.push({ rango: 'F' + (ini + 1) + ':F' + R.length, color: '0A4A7A', soloBarra: true });
      fila([{ v: 'Total máquinas ' + c.tipo.toLowerCase(), s: 'totI', colspan: 2 }, { v: gc.length, s: 'totN' }, celdaPct(gc.length ? 1 : 0, 'totP'), { v: null, s: 'totI', colspan: 2 }]);
    });

    // 8. Calidad de datos
    var rv = revision(), nGr = function (g) { return g.reduce(function (t, x) { return t + x.maquinas.length; }, 0); };
    var hace30 = Date.now() - 30 * 86400000;
    seccion('8. Calidad de los datos (pendientes de depurar)');
    fila([{ v: 'Indicador', s: 'thI', colspan: 2 }, { v: 'Máquinas', s: 'th' }, { v: '% del total', s: 'th' }, { v: 'Situación', s: 'th', colspan: 2 }], 20);
    [['Series repetidas', nGr(rv.seriesRep), rv.seriesRep.length + ' series'], ['Sin serie (vacía, N/T, SS…)', rv.sinSerie.length, ''],
      ['Asset ID repetidos', nGr(rv.assetRep), rv.assetRep.length + ' códigos'], ['Sin Asset ID', rv.sinAsset.length, ''],
      ['Sin área asignada', cuenta(function (m) { return !m.area; }), ''], ['Nunca escaneadas', cuenta(function (m) { return !m.ultimo_escaneo_en; }), '']
    ].forEach(function (x) {
      fila([{ v: x[0], s: 'td', colspan: 2 }, { v: x[1], s: x[1] ? 'alerta' : 'ok' }, celdaPct(pct(x[1], tot)),
        { v: x[1] ? 'Revisar' + (x[2] ? ' · ' + x[2] : '') : 'En orden', s: x[1] ? 'estAviso' : 'estOk', colspan: 2 }]);
    });

    // 9. Seguimiento
    var esc30 = cuenta(function (m) { return m.ultimo_escaneo_en && new Date(m.ultimo_escaneo_en).getTime() >= hace30; });
    var conMant = cuenta(function (m) { var x = mant.porId[m.id]; return x && x.u; });
    seccion('9. Seguimiento');
    fila([{ v: 'Indicador', s: 'thI', colspan: 2 }, { v: 'Máquinas', s: 'th' }, { v: '% del total', s: 'th' }, { v: 'Nota', s: 'th', colspan: 2 }], 20);
    fila([{ v: 'Escaneadas en los últimos 30 días', s: 'td', colspan: 2 }, { v: esc30, s: 'tdN' }, celdaPct(pct(esc30, tot)), { v: 'Ubicación confirmada en piso', s: 'td', colspan: 2 }]);
    fila([{ v: 'Con último mantenimiento registrado', s: 'td', colspan: 2 }, { v: conMant, s: 'tdN' }, celdaPct(pct(conMant, tot)),
      { v: mant.estado === 'sin-configurar' ? 'Conexión con mantenimiento pendiente' : 'Según sistema de mantenimiento', s: 'td', colspan: 2 }]);
    fila([{ v: 'Máquinas especiales', s: 'td', colspan: 2 }, { v: n.especiales, s: 'tdN' }, celdaPct(pct(n.especiales, tot)), { v: 'Con operación / estilo asignado', s: 'td', colspan: 2 }]);
    var pit = L.filter(function (m) { return m.es_relevo; });
    fila([{ v: 'Máquinas PIT (de relevo)', s: 'td', colspan: 2 }, { v: pit.length, s: 'tdN' }, celdaPct(pct(pit.length, tot)), { v: 'Disponibles para reemplazar en línea', s: 'td', colspan: 2 }]);
    var fueraS = L.filter(function (m) { return m.fuera_servicio; }).length;
    fila([{ v: 'Fuera de servicio', s: 'td', colspan: 2 }, { v: fueraS, s: 'tdN' }, celdaPct(pct(fueraS, tot)), { v: 'Marcadas al escanear o editar', s: 'td', colspan: 2 }]);

    // Máquinas PIT por tipo
    vacia();
    fila([{ v: 'Máquinas PIT por tipo de máquina', s: 'thI', colspan: 2 }, { v: 'Cantidad', s: 'th' }, { v: '% de PIT', s: 'th' }, { v: 'Activas', s: 'th' }, { v: 'En reparación', s: 'th' }], 20);
    var pitTipo = {}; pit.forEach(function (m) { var k = norm(m.tipo) || 'SIN TIPO'; (pitTipo[k] = pitTipo[k] || []).push(m); });
    var pitTipos = Object.keys(pitTipo).sort(function (a, b) { return pitTipo[b].length - pitTipo[a].length || a.localeCompare(b); });
    ini = R.length;
    if (!pitTipos.length) fila([{ v: 'No hay máquinas marcadas como PIT (relevo).', s: 'td', colspan: 6 }]);
    pitTipos.forEach(function (k) {
      var g = pitTipo[k];
      fila([{ v: k, s: 'td', colspan: 2 }, { v: g.length, s: 'tdN' }, celdaPct(pct(g.length, pit.length || 1)),
        { v: g.filter(function (m) { return est(m) === 'ACTIVO'; }).length, s: 'tdN' }, { v: g.filter(function (m) { return est(m) === 'REPARACION'; }).length, s: 'tdN' }]);
    });
    if (pitTipos.length) barras.push({ rango: 'D' + (ini + 1) + ':D' + R.length, color: '5B8DB8' });
    fila([{ v: 'Total PIT', s: 'totI', colspan: 2 }, { v: pit.length, s: 'totN' }, celdaPct(pit.length ? 1 : 0, 'totP'),
      { v: pit.filter(function (m) { return est(m) === 'ACTIVO'; }).length, s: 'totN' }, { v: pit.filter(function (m) { return est(m) === 'REPARACION'; }).length, s: 'totN' }]);
    vacia();
    fila([{ v: 'Fuente: Pinehurst Maquinaria (base de datos en línea). Cifras al momento de exportar. Disponibilidad = máquinas activas / total. El detalle está en la hoja "Máquinas".', s: 'nota', colspan: 6 }], 30);

    var hoja2 = {
      nombre: 'Resumen ejecutivo', columnas: [2, 18, 18, 15, 15, 15, 15], filas: R, alturas: alt, barras: barras,
      lineas: false, ajustarAncho: true, horizontal: false, pie: pie
    };

    var blob = XlsxEscribir.crear([hoja1, hoja2], { titulo: 'Inventario de máquinas', autor: quien });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Inventario-maquinas-Pinehurst-' + ahora.toISOString().slice(0, 10) + '.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    toast('Excel listo: ' + L.length + ' máquinas + resumen ejecutivo.', 'ok');
    return blob;
  }

  // ---------- Revisar datos: Excel de una lista, o de todas en una sola hoja para imprimir (solo administrador) ----------
  function dosDig(x) { return ('0' + x).slice(-2); }
  function maquinasTxt(n) { return n + (n === 1 ? ' máquina' : ' máquinas'); }
  function filaRevision(m, z, soloFecha) {
    var t = z ? 'cebra' : 'celda', tc = z ? 'cebraC' : 'celdaC', tf = (soloFecha ? 'fechaD' : 'fecha') + (z ? 'Cebra' : '');
    return [
      { v: serieValida(m.serie) ? m.serie : (m.serie ? m.serie + ' (no válida)' : 'Sin serie'), s: t }, { v: m.tipo, s: t }, { v: m.fabricante, s: t }, { v: m.modelo, s: t },
      { v: m.asset_id, s: t }, { v: m.qr ? QR.codigo(m.qr) : '', s: tc }, { v: m.area ? NOMBRE_AREA[m.area] || m.area : '', s: tc }, { v: m.linea, s: tc }, { v: m.estacion, s: tc },
      { v: m.estado || 'Sin estado', s: estiloEstado(m.estado) }, { v: fechaO(m.modificado || m.creado), s: tf }, { v: fechaO(m.ultimo_escaneo_en), s: tf }
    ];
  }
  function hojaRevision(clave, titulo, datos, generado) {
    var porGrupo = clave === 'seriesRep' || clave === 'assetRep';
    var L = []; // [máquina, código repetido, número de grupo]
    if (porGrupo) datos.forEach(function (g, i) { g.maquinas.forEach(function (m) { L.push([m, g.clave, i]); }); });
    else datos.forEach(function (m, i) { L.push([m, '', i]); });
    var COLS = [['Serie', 20], ['Tipo de máquina', 26], ['Fabricante', 18], ['Modelo', 18], ['Asset ID', 26], ['QR', 14], ['Área', 13], ['Línea / ubicación', 22], ['Estación', 10], ['Estado', 14], ['Última vez actualizado', 18], ['Último escaneo', 18]];
    if (porGrupo) COLS.unshift([clave === 'seriesRep' ? 'Serie repetida' : 'Asset ID repetido', 20]);
    var filas = [
      [{ v: 'Revisar datos: ' + titulo, s: 'titulo', colspan: 6 }],
      [{ v: generado + ' · ' + maquinasTxt(L.length), s: 'subtitulo', colspan: 6 }],
      null,
      COLS.map(function (c) { return { v: c[0], s: 'encabezado' }; })
    ];
    L.forEach(function (x) {
      var z = x[2] % 2 === 1, f = filaRevision(x[0], z); // en repetidos, el color alterna por grupo
      if (porGrupo) f.unshift({ v: x[1], s: z ? 'cebra' : 'celda' });
      filas.push(f);
    });
    return {
      nombre: titulo, columnas: COLS.map(function (c) { return c[1]; }), filas: filas, alturas: { 0: 30, 1: 18, 3: 32 }, congelar: { fila: 4, col: 1 },
      filtro: 'A4:' + XlsxEscribir.columna(COLS.length - 1) + filas.length, titulosImprimir: '$4:$4', horizontal: true, ajustarAncho: true, pie: 'Pinehurst MFG · Revisar datos · ' + titulo
    };
  }
  /** Todos los problemas en una sola hoja carta horizontal, con un título por problema. */
  function hojaRevisionTodo(tabs, r, generado, distintas) {
    var COLS = [['Serie', 17], ['Tipo de máquina', 29], ['Fabricante', 15], ['Modelo', 16], ['Asset ID', 22], ['QR', 11], ['Área', 11], ['Línea / ubicación', 20], ['Est.', 6], ['Estado', 13], ['Última vez actualizado', 12], ['Último escaneo', 11]];
    var alturas = { 0: 26, 1: 18, 2: 28 }, filas = [
      [{ v: 'Revisar datos', s: 'titulo', colspan: COLS.length }],
      [{ v: generado + ' · ' + maquinasTxt(distintas) + ' por revisar', s: 'subtitulo', colspan: COLS.length }],
      COLS.map(function (c) { return { v: c[0], s: 'encabezado' }; })
    ];
    tabs.forEach(function (t) {
      var datos = r[t[0]], cuantas = datos.reduce(function (n, x) { return n + (x.maquinas ? x.maquinas.length : 1); }, 0);
      alturas[filas.length] = 20;
      filas.push([{ v: t[1] + ' · ' + (!cuantas ? 'ninguna máquina' : (datos[0].maquinas ? datos.length + (datos.length === 1 ? ' caso, ' : ' casos, ') : '') + maquinasTxt(cuantas)), s: 'seccion', colspan: COLS.length }]);
      datos.forEach(function (x, i) { (x.maquinas || [x]).forEach(function (m) { filas.push(filaRevision(m, i % 2 === 1, true)); }); });
    });
    return {
      nombre: 'Revisar datos', columnas: COLS.map(function (c) { return c[1]; }), filas: filas, alturas: alturas, congelar: { fila: 3, col: 0 },
      titulosImprimir: '$3:$3', horizontal: true, ajustarAncho: true, pie: 'Pinehurst MFG · Revisar datos'
    };
  }
  /** tabs = [[clave, título, cantidad], …] de la ventana Revisar datos; r = revision(). */
  function exportarRevision(tabs, r) {
    if (!Nube.esAdmin()) return toast('Solo el administrador puede exportar el inventario.', 'aviso');
    var ahora = new Date(), todo = tabs.length > 1, titulo = todo ? 'Todo' : tabs[0][1];
    var generado = 'Pinehurst MFG · Generado el ' + ahora.toLocaleString('es-HN', { dateStyle: 'long', timeStyle: 'short' });
    var ids = {}; // una máquina puede tener más de un problema: el total no la cuenta dos veces
    tabs.forEach(function (t) { r[t[0]].forEach(function (x) { (x.maquinas || [x]).forEach(function (m) { ids[m.id] = 1; }); }); });
    var n = Object.keys(ids).length;
    var hoja = todo ? hojaRevisionTodo(tabs, r, generado, n) : hojaRevision(tabs[0][0], tabs[0][1], r[tabs[0][0]], generado);
    var blob = XlsxEscribir.crear([hoja], { titulo: 'Revisar datos: ' + titulo, autor: Nube.email() || '' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Revisar-' + titulo.replace(/ /g, '-') + '-' + ahora.getFullYear() + '-' + dosDig(ahora.getMonth() + 1) + '-' + dosDig(ahora.getDate()) + '.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    toast('Excel listo: ' + maquinasTxt(n) + (todo ? ' por revisar.' : '.'), 'ok');
  }

  root.Inventario = { exportarExcel: exportarExcel,
    montar: function (el) {
      cont = el; aplicarPendientes().then(pintar); pintar();
      if (Nube.nivel('inventario') >= 1 && (!cache.fecha || Date.now() - new Date(cache.fecha) > 60000)) descargar();
    },
    pintar: pintar, descargar: descargar, resumen: resumen, buscarCodigo: buscarCodigo, lista: lista, AREAS: AREAS,
    // expuestos para pruebas
    _leerMaquinas: leerMaquinas, _planificar: planificar
  };
})(self);
