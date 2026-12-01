/*
 * inventario.js — Módulo 2: Inventario de máquinas.
 * - Consulta (todos): lista, búsqueda por serie/QR/Asset/línea, filtros, escanear QR, ficha e historial.
 * - Administración (es_admin): agregar, editar, dar de baja, importar el Excel de inventario.
 * - Sin conexión: muestra la última copia descargada.
 */
(function (root) {
  'use strict';
  var LS_INV = 'maquinaria.inventario.v1';
  var TABLA = 'maquinas';
  var CAMPOS = ['asset_id', 'qr', 'serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado', 'es_relevo', 'notas', 'extra'];
  var ETIQUETAS = {
    asset_id: 'Asset ID', qr: 'QR', serie: 'Serie', tipo: 'Tipo de máquina', grupo: 'Grupo', fabricante: 'Fabricante',
    modelo: 'Modelo', linea: 'Línea / ubicación', estacion: 'Estación', estado: 'Estado', es_relevo: 'Máquina de relevo (PIT)', notas: 'Notas'
  };
  // Encabezados del Excel → campo. Lo que no esté aquí se guarda en "extra".
  var COLUMNAS_EXCEL = {
    'ASSET ID': 'asset_id', 'ASSET': 'asset_id', 'QR': 'qr', 'SERIE': 'serie', 'TIPO DE MAQUINA': 'tipo', 'TIPO': 'tipo',
    'GRUPO': 'grupo', 'FABRICANTE': 'fabricante', 'MODEL': 'modelo', 'MODELO': 'modelo', 'HOME LOCATION': 'linea',
    'LINEA': 'linea', 'UBICACION': 'linea', 'STATION': 'estacion', 'ESTACION': 'estacion', 'ESTADO': 'estado',
    'GRUPO DE MAQUINA': 'grupo'
  };
  // Columnas del Excel que no se guardan (cambian en cada exportación y no describen la máquina).
  var COLUMNAS_IGNORAR = ['ACTUALIZADO POR ULTIMA VEZ'];
  /** Fecha de Excel (número de serie) → "AAAA-MM-DD" o "AAAA-MM-DD HH:MM". */
  function fechaExcel(v) {
    var n = Number(v);
    if (!/^\d+(\.\d+)?$/.test(String(v)) || n < 20000 || n > 80000) return v;
    var iso = new Date(Math.round((n - 25569) * 86400) * 1000).toISOString();
    return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : iso.slice(0, 10) + ' ' + iso.slice(11, 16);
  }
  var ESTADOS = ['ACTIVO', 'INACTIVO', 'REPARACION', 'BAJA'];
  var PAGINA = 100;

  var cache = Nube.leerLS(LS_INV, null) || { fecha: null, filas: [] };
  var estado = { cargando: false, error: '', filtro: { q: '', tipo: '', estado: '', linea: '', relevo: false }, mostrar: PAGINA };
  var cont = null;

  // ---------- utilidades ----------
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sinAcentos(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function norm(s) { return sinAcentos(s).toUpperCase().replace(/\s+/g, ' ').trim(); }
  function txt(v) { return v == null ? '' : String(v).trim(); }
  function fechaHora(f) { if (!f) return ''; var d = new Date(f); return isNaN(d) ? '' : d.toLocaleString('es-HN', { dateStyle: 'short', timeStyle: 'short' }); }
  function uuid() {
    if (root.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  }
  function nombreMaq(m) { return m.serie || (m.qr ? 'QR ' + QR.codigo(m.qr) : (m.asset_id ? 'Asset ' + QR.codigo(m.asset_id) : 'Sin serie')); }
  function claseEstado(e) { e = norm(e); return e === 'ACTIVO' ? 'ok' : (e === 'BAJA' ? 'mal' : (e ? 'aviso' : 'gris')); }
  function guardarCache() { try { Nube.guardarLS(LS_INV, cache); } catch (e) { /* sin espacio: se queda en memoria */ } }
  function avisoToast(m, tipo) { if (root.App && App.toast) App.toast(m, tipo); else alert(m); }

  // ---------- datos ----------
  function lista() { return cache.filas; }
  async function descargar() {
    if (estado.cargando) return;
    estado.cargando = true; estado.error = ''; pintar();
    try {
      var filas = await Nube.todas('/rest/v1/' + TABLA + '?select=*&order=tipo.asc.nullslast,serie.asc.nullslast');
      cache = { fecha: new Date().toISOString(), filas: filas };
      guardarCache();
    } catch (e) {
      estado.error = e.message === 'sin-sesion' ? 'Inicia sesión para ver el inventario.' :
        (/Sin conexión/.test(e.message) && cache.fecha ? 'Sin conexión: se muestra la última copia descargada.' : e.message);
    }
    estado.cargando = false; pintar();
    if (root.App && App.refrescarInicio) App.refrescarInicio();
  }

  /** Busca una máquina por texto escaneado o escrito: Asset ID → QR → serie. Devuelve un arreglo. */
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
      if (f.relevo && !m.es_relevo) return false;
      if (!q) return true;
      if (qs && m.serie && QR.serie(m.serie).indexOf(qs) >= 0) return true;
      if (qc && ((m.asset_id && QR.codigo(m.asset_id) === qc) || (m.qr && QR.codigo(m.qr) === qc))) return true;
      return [m.tipo, m.fabricante, m.modelo, m.linea, m.grupo, m.notas].some(function (v) { return v && norm(v).indexOf(q) >= 0; });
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
    var L = lista(), r = { total: L.length, activas: 0, inactivas: 0, relevo: 0, tipos: 0 };
    var t = {};
    L.forEach(function (m) {
      var e = norm(m.estado);
      if (e === 'ACTIVO') r.activas++; else r.inactivas++;
      if (m.es_relevo) r.relevo++;
      if (m.tipo) t[norm(m.tipo)] = 1;
    });
    r.tipos = Object.keys(t).length;
    return r;
  }

  // ---------- pantalla ----------
  function opciones(arr, sel, todos) {
    return '<option value="">' + esc(todos) + '</option>' + arr.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (o.v === sel ? ' selected' : '') + '>' + esc(o.v) + ' (' + o.n + ')</option>';
    }).join('');
  }

  function pintar() {
    if (!cont) return;
    var admin = Nube.puede('inventario'), f = estado.filtro, r = resumen(), res = filtrar();
    var estadosOpc = valores('estado'); if (lista().some(function (m) { return !m.estado; })) estadosOpc.push({ v: 'SIN ESTADO', n: lista().filter(function (m) { return !m.estado; }).length });
    cont.innerHTML =
      '<div class="kpis">' +
        kpi(r.total, 'Máquinas') + kpi(r.activas, 'Activas') + kpi(r.inactivas, 'Otros estados') + kpi(r.relevo, 'De relevo') +
      '</div>' +
      '<div class="card">' +
        '<div class="fila-busqueda">' +
          '<input id="inv-q" type="search" placeholder="Buscar serie, QR, Asset ID, línea, modelo…" value="' + esc(f.q) + '" autocomplete="off">' +
          '<button id="inv-scan" class="btn btn-prim" type="button">Escanear QR</button>' +
        '</div>' +
        '<div class="filtros">' +
          '<select id="inv-tipo" aria-label="Tipo">' + opciones(valores('tipo'), f.tipo, 'Todos los tipos') + '</select>' +
          '<select id="inv-estado" aria-label="Estado">' + opciones(estadosOpc, f.estado, 'Todos los estados') + '</select>' +
          '<select id="inv-linea" aria-label="Línea">' + opciones(valores('linea'), f.linea, 'Todas las líneas') + '</select>' +
          '<label class="chk"><input id="inv-relevo" type="checkbox"' + (f.relevo ? ' checked' : '') + '> Solo relevo</label>' +
        '</div>' +
        '<div class="barra-lista">' +
          '<span class="nota">' + res.length + ' de ' + r.total + ' máquinas' + (cache.fecha ? ' · actualizado ' + esc(fechaHora(cache.fecha)) : '') + '</span>' +
          '<span class="grupo-btn">' +
            '<button id="inv-sync" class="btn" type="button"' + (estado.cargando ? ' disabled' : '') + '>' + (estado.cargando ? 'Descargando…' : 'Actualizar') + '</button>' +
            '<button id="inv-csv" class="btn" type="button">Exportar CSV</button>' +
            (admin ? '<button id="inv-nueva" class="btn" type="button">+ Nueva</button><button id="inv-importar" class="btn" type="button">Importar Excel</button>' : '') +
          '</span>' +
        '</div>' +
        (estado.error ? '<p class="alerta">' + esc(estado.error) + '</p>' : '') +
        (!admin && Nube.email() ? '<p class="nota">Tu usuario solo puede consultar el inventario.</p>' : '') +
      '</div>' +
      '<ul class="lista-maq">' + res.slice(0, estado.mostrar).map(itemMaq).join('') + '</ul>' +
      (res.length > estado.mostrar ? '<button id="inv-mas" class="btn btn-bloque" type="button">Ver ' + Math.min(PAGINA, res.length - estado.mostrar) + ' más</button>' : '') +
      (!res.length && !estado.cargando ? '<p class="vacio">' + (r.total ? 'Ninguna máquina coincide con la búsqueda.' : 'El inventario está vacío. ' + (admin ? 'Usa “Importar Excel”.' : 'Pide al administrador que lo cargue.')) + '</p>' : '');
    enlazar();
  }
  function kpi(n, t) { return '<div class="kpi"><b>' + n + '</b><span>' + t + '</span></div>'; }
  function itemMaq(m) {
    return '<li><button type="button" class="maq" data-id="' + esc(m.id) + '">' +
      '<span class="maq-serie">' + esc(nombreMaq(m)) + (m.es_relevo ? ' <em class="tag tag-relevo">Relevo</em>' : '') + '</span>' +
      '<span class="maq-det">' + esc([m.tipo, m.fabricante, m.modelo].filter(Boolean).join(' · ')) + '</span>' +
      '<span class="maq-ubi">' + esc([m.linea, m.estacion ? 'Est. ' + m.estacion : ''].filter(Boolean).join(' · ') || 'Sin ubicación') + '</span>' +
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
    ['tipo', 'estado', 'linea'].forEach(function (k) { $('inv-' + k).onchange = function (e) { estado.filtro[k] = e.target.value; estado.mostrar = PAGINA; pintar(); }; });
    $('inv-relevo').onchange = function (e) { estado.filtro.relevo = e.target.checked; pintar(); };
    $('inv-sync').onclick = descargar;
    $('inv-csv').onclick = exportarCSV;
    $('inv-scan').onclick = escanearYAbrir;
    if ($('inv-mas')) $('inv-mas').onclick = function () { estado.mostrar += PAGINA; pintar(); };
    if ($('inv-nueva')) $('inv-nueva').onclick = function () { editar(null); };
    if ($('inv-importar')) $('inv-importar').onclick = importarExcel;
    cont.querySelectorAll('.maq').forEach(function (b) { b.onclick = function () { ficha(b.getAttribute('data-id')); }; });
  }

  async function escanearYAbrir() {
    var texto;
    try { texto = await QR.escanear(); } catch (e) { return avisoToast(e.message, 'mal'); }
    if (!texto) return;
    var r = buscarCodigo(texto);
    if (r.length === 1) return ficha(r[0].id);
    estado.filtro = { q: QR.codigo(texto), tipo: '', estado: '', linea: '', relevo: false };
    pintar();
    if (!r.length) avisoToast('No se encontró una máquina con el código ' + QR.codigo(texto) + '.', 'mal');
    else {
      cont.querySelector('.lista-maq').innerHTML = r.map(itemMaq).join('');
      cont.querySelectorAll('.maq').forEach(function (b) { b.onclick = function () { ficha(b.getAttribute('data-id')); }; });
      avisoToast('Hay ' + r.length + ' máquinas con ese código. Elige una.', 'aviso');
    }
  }

  // ---------- ficha ----------
  function dialogo(html, clase) {
    var d = document.createElement('dialog');
    d.className = 'dlg ' + (clase || '');
    d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.showModal();
    return d;
  }

  async function ficha(id) {
    var m = lista().find(function (x) { return x.id === id; });
    if (!m) return;
    var admin = Nube.puede('inventario');
    var filas = ['serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado', 'asset_id', 'qr'].map(function (k) {
      return '<tr><th>' + ETIQUETAS[k] + '</th><td>' + esc(m[k] || '—') + '</td></tr>';
    }).join('') +
      '<tr><th>' + ETIQUETAS.es_relevo + '</th><td>' + (m.es_relevo ? 'Sí' : 'No') + '</td></tr>' +
      (m.notas ? '<tr><th>Notas</th><td>' + esc(m.notas) + '</td></tr>' : '') +
      Object.keys(m.extra || {}).map(function (k) { return '<tr><th>' + esc(k) + '</th><td>' + esc(m.extra[k]) + '</td></tr>'; }).join('') +
      '<tr><th>Creado</th><td>' + esc(fechaHora(m.creado)) + ' ' + esc(m.creado_por || '') + '</td></tr>' +
      (m.modificado ? '<tr><th>Último cambio</th><td>' + esc(fechaHora(m.modificado)) + ' ' + esc(m.modificado_por || '') + '</td></tr>' : '');
    var d = dialogo(
      '<h3>' + esc(nombreMaq(m)) + ' <span class="tag tag-' + claseEstado(m.estado) + '">' + esc(m.estado || 'Sin estado') + '</span></h3>' +
      '<table class="tabla-ficha">' + filas + '</table>' +
      '<h4>Historial de cambios</h4><div class="historial"><p class="nota">Cargando…</p></div>' +
      '<div class="acciones">' + (admin ? '<button type="button" class="btn btn-prim" data-a="editar">Editar</button>' : '') +
      '<button type="button" class="btn" data-a="cerrar">Cerrar</button></div>');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    if (admin) d.querySelector('[data-a="editar"]').onclick = function () { d.close(); editar(m); };
    var hist = d.querySelector('.historial');
    try {
      var h = await Nube.api('GET', '/rest/v1/maquinas_historial?maquina_id=eq.' + encodeURIComponent(m.id) + '&order=fecha.desc&limit=50');
      hist.innerHTML = !h || !h.length ? '<p class="nota">Sin cambios registrados.</p>' : '<ul class="lista-hist">' + h.map(function (x) {
        var det = x.accion === 'alta' ? 'Alta en el inventario' : Object.keys(x.despues || {}).map(function (k) {
          return (ETIQUETAS[k] || k) + ': ' + fmtValor((x.antes || {})[k]) + ' → ' + fmtValor(x.despues[k]);
        }).join('; ');
        return '<li><b>' + esc(fechaHora(x.fecha)) + '</b> ' + esc(x.usuario || '') + '<br>' + esc(det) + '</li>';
      }).join('') + '</ul>';
    } catch (e) { hist.innerHTML = '<p class="nota">No disponible sin conexión.</p>'; }
  }
  function fmtValor(v) { if (v === null || v === undefined || v === '') return '(vacío)'; if (typeof v === 'boolean') return v ? 'Sí' : 'No'; if (typeof v === 'object') return JSON.stringify(v); return String(v); }

  // ---------- alta / edición (solo admin) ----------
  function editar(m) {
    var nuevo = !m; m = m || { estado: 'ACTIVO', es_relevo: false };
    var dl = function (campo) { return '<datalist id="dl-' + campo + '">' + valores(campo).map(function (o) { return '<option value="' + esc(o.v) + '">'; }).join('') + '</datalist>'; };
    var campo = function (k, req) {
      return '<label>' + ETIQUETAS[k] + (req ? ' *' : '') + '<input name="' + k + '" value="' + esc(m[k] || '') + '" list="dl-' + k + '"' + (req ? ' required' : '') + ' autocomplete="off"></label>';
    };
    var d = dialogo(
      '<form method="dialog" class="form-maq"><h3>' + (nuevo ? 'Nueva máquina' : 'Editar ' + esc(nombreMaq(m))) + '</h3>' +
      '<div class="rejilla">' + campo('serie') + campo('tipo', true) + campo('fabricante') + campo('modelo') + campo('grupo') +
      campo('linea') + campo('estacion') + campo('asset_id') + campo('qr') +
      '<label>Estado *<select name="estado">' + ESTADOS.concat(ESTADOS.indexOf(norm(m.estado)) < 0 && m.estado ? [m.estado] : []).map(function (e) {
        return '<option' + (norm(e) === norm(m.estado) ? ' selected' : '') + '>' + esc(e) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="chk"><input type="checkbox" name="es_relevo"' + (m.es_relevo ? ' checked' : '') + '> ' + ETIQUETAS.es_relevo + '</label>' +
      '</div><label>Notas<textarea name="notas" rows="2">' + esc(m.notas || '') + '</textarea></label>' +
      dl('tipo') + dl('fabricante') + dl('modelo') + dl('grupo') + dl('linea') + dl('estacion') + '<datalist id="dl-serie"></datalist><datalist id="dl-asset_id"></datalist><datalist id="dl-qr"></datalist>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">Guardar</button><button type="button" class="btn" data-a="cancelar">Cancelar</button></div></form>');
    var form = d.querySelector('form'), alerta = d.querySelector('.alerta');
    d.querySelector('[data-a="cancelar"]').onclick = function () { d.close(); };
    form.onsubmit = async function (e) {
      e.preventDefault();
      var o = {};
      ['serie', 'tipo', 'fabricante', 'modelo', 'grupo', 'linea', 'estacion', 'asset_id', 'qr', 'notas'].forEach(function (k) { o[k] = txt(form.elements[k].value) || null; });
      ['serie', 'tipo', 'fabricante', 'grupo', 'linea'].forEach(function (k) { if (o[k]) o[k] = o[k].toUpperCase(); });
      o.estado = form.elements.estado.value; o.es_relevo = form.elements.es_relevo.checked;
      if (!o.serie && !o.asset_id && !o.qr) { alerta.hidden = false; alerta.textContent = 'Escribe al menos la serie, el Asset ID o el QR.'; return; }
      var dup = lista().filter(function (x) {
        return x.id !== m.id && ((o.asset_id && x.asset_id && QR.codigo(x.asset_id) === QR.codigo(o.asset_id)) || (o.qr && x.qr && QR.codigo(x.qr) === QR.codigo(o.qr)));
      });
      if (dup.length && !confirm('El Asset ID o QR ya lo tiene ' + dup.map(nombreMaq).join(', ') + '. ¿Guardar de todos modos?')) return;
      var btn = form.querySelector('[type="submit"]'); btn.disabled = true; btn.textContent = 'Guardando…';
      try {
        var res;
        if (nuevo) { o.id = uuid(); res = await Nube.api('POST', '/rest/v1/' + TABLA, o, { Prefer: 'return=representation' }); }
        else res = await Nube.api('PATCH', '/rest/v1/' + TABLA + '?id=eq.' + encodeURIComponent(m.id), o, { Prefer: 'return=representation' });
        var fila = res && res[0];
        if (!fila) throw new Error('Tu usuario no tiene permiso para editar el inventario.');
        var i = cache.filas.findIndex(function (x) { return x.id === fila.id; });
        if (i >= 0) cache.filas[i] = fila; else cache.filas.push(fila);
        guardarCache(); d.close(); pintar();
        avisoToast('Máquina ' + nombreMaq(fila) + ' guardada.', 'ok');
      } catch (err) {
        alerta.hidden = false; alerta.textContent = err.message === 'sin-sesion' ? 'Inicia sesión de nuevo.' : err.message;
        btn.disabled = false; btn.textContent = 'Guardar';
      }
    };
  }

  // ---------- importar Excel (solo admin) ----------
  function elegirArchivo() {
    return new Promise(function (ok) {
      var i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx';
      i.onchange = function () { ok(i.files[0] || null); }; i.click();
    });
  }

  /** Convierte filas del Excel en máquinas. Devuelve { maquinas, sinMapear, hoja }. */
  function leerMaquinas(filas, hoja) {
    var iCab = filas.findIndex(function (f) { return f.some(function (c) { return norm(c) === 'SERIE'; }); });
    if (iCab < 0) throw new Error('No se encontró la fila de encabezados (debe tener una columna SERIE).');
    var cab = filas[iCab].map(function (c) { return norm(c); });
    var mapa = cab.map(function (c) { return COLUMNAS_EXCEL[c] || null; });
    var usados = {};
    mapa.forEach(function (k, i) { if (k) { if (usados[k]) mapa[i] = null; else usados[k] = 1; } });
    var maquinas = [];
    filas.slice(iCab + 1).forEach(function (f) {
      if (!f.some(function (c) { return txt(c); })) return;
      var m = { extra: {} };
      cab.forEach(function (c, i) {
        var v = txt(f[i]);
        if (mapa[i]) m[mapa[i]] = v || null;
        else if (c && v && COLUMNAS_IGNORAR.indexOf(c) < 0) m.extra[filas[iCab][i].trim()] = /FECHA/.test(c) ? fechaExcel(v) : v;
      });
      if (m.serie === '0') m.serie = null;
      ['serie', 'tipo', 'fabricante', 'grupo', 'linea', 'estado'].forEach(function (k) { if (m[k]) m[k] = m[k].replace(/\s+/g, ' ').toUpperCase(); });
      if (!m.serie && !m.asset_id && !m.qr) return;
      maquinas.push(m);
    });
    return { maquinas: maquinas, hoja: hoja, sinMapear: cab.filter(function (c, i) { return c && !mapa[i] && COLUMNAS_IGNORAR.indexOf(c) < 0; }) };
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
    maquinas.forEach(function (m, n) {
      var cand = (m.asset_id && porAsset[QR.codigo(m.asset_id)]) || (m.qr && porQR[QR.codigo(m.qr)]) ||
        (m.serie && porSerie[QR.serie(m.serie) + '|' + norm(m.tipo)]) || [];
      cand = cand.filter(function (x) { return !usados[x.id]; });
      var ex = cand[0];
      if (!ex) { m.id = uuid(); m.estado = m.estado || 'ACTIVO'; plan.nuevas.push(m); return; }
      usados[ex.id] = true;
      var cambio = {};
      ['asset_id', 'qr', 'serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado'].forEach(function (k) {
        if (k in m && txt(m[k]) !== txt(ex[k]) && !(k === 'estado' && !m[k])) cambio[k] = m[k];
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
    } catch (e) { return avisoToast('No se pudo leer el Excel: ' + e.message, 'mal'); }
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
        var lotes = [];
        for (var i = 0; i < plan.nuevas.length; i += 200) lotes.push({ metodo: 'POST', filas: plan.nuevas.slice(i, i + 200) });
        var hechos = 0, total = plan.nuevas.length + plan.cambios.length;
        for (var j = 0; j < lotes.length; j++) {
          b.textContent = 'Importando ' + hechos + ' de ' + total + '…';
          await Nube.api('POST', '/rest/v1/' + TABLA, lotes[j].filas.map(function (m) {
            var o = {}; CAMPOS.concat(['id']).forEach(function (k) { if (k in m) o[k] = m[k]; }); if (!('es_relevo' in o)) o.es_relevo = false; return o;
          }), { Prefer: 'return=minimal' });
          hechos += lotes[j].filas.length;
        }
        for (var k = 0; k < plan.cambios.length; k++) {
          if (k % 10 === 0) b.textContent = 'Importando ' + hechos + ' de ' + total + '…';
          var c = Object.assign({}, plan.cambios[k].cambio), id = c.id; delete c.id;
          await Nube.api('PATCH', '/rest/v1/' + TABLA + '?id=eq.' + encodeURIComponent(id), c, { Prefer: 'return=minimal' });
          hechos++;
        }
        d.close();
        avisoToast('Inventario importado: ' + plan.nuevas.length + ' nuevas, ' + plan.cambios.length + ' actualizadas.', 'ok');
        descargar();
      } catch (e) {
        alerta.hidden = false; alerta.textContent = (e.message === 'sin-sesion' ? 'Inicia sesión de nuevo.' : e.message) + ' Lo ya importado se conserva; puedes volver a importar el mismo archivo.';
        b.disabled = false; b.textContent = 'Reintentar';
        descargar();
      }
    };
  }

  // ---------- exportar ----------
  function exportarCSV() {
    var res = filtrar();
    var cols = ['serie', 'tipo', 'grupo', 'fabricante', 'modelo', 'linea', 'estacion', 'estado', 'es_relevo', 'asset_id', 'qr', 'notas', 'modificado', 'modificado_por'];
    var celda = function (v) { v = v == null ? '' : (typeof v === 'boolean' ? (v ? 'SI' : 'NO') : String(v)); return /[",;\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var csv = '﻿' + cols.map(function (c) { return celda(ETIQUETAS[c] || c); }).join(',') + '\n' +
      res.map(function (m) { return cols.map(function (c) { return celda(m[c]); }).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'inventario-maquinas-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }

  root.Inventario = {
    montar: function (el) { cont = el; pintar(); if (Nube.nivel('inventario') >= 1 && (!cache.fecha || Date.now() - new Date(cache.fecha) > 60000)) descargar(); },
    pintar: pintar, descargar: descargar, resumen: resumen, buscarCodigo: buscarCodigo, lista: lista,
    // expuestos para pruebas
    _leerMaquinas: leerMaquinas, _planificar: planificar
  };
})(self);
