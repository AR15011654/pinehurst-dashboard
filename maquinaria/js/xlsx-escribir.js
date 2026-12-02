/*
 * xlsx-escribir.js — Crea un Excel .xlsx con formato en el navegador (sin librerías ni internet).
 *
 * XlsxEscribir.crear(hojas) → Blob
 *   hojas = [{
 *     nombre: 'Máquinas',
 *     columnas: [12, 30, …],               // anchos
 *     filas: [ [celda, celda, …], … ],      // celda = valor | { v, s, colspan }   (null = vacía)
 *     alturas: { 0: 28 },                   // alto por fila (índice 0)
 *     congelar: { fila: 4, col: 1 },        // filas/columnas fijas
 *     filtro: 'A4:V200',                    // autofiltro
 *     barras: [{ rango: 'D8:D12', color: '0A4A7A' }],  // barras de datos
 *     horizontal: true, ajustarAncho: true, titulosImprimir: '$4:$4', lineas: false
 *   }]
 *   valor: texto, número, Date o booleano (se escribe Sí/No).
 *   s: nombre de estilo (ver ESTILOS) .
 */
(function (root) {
  'use strict';

  // ---------- estilos ----------
  var AZUL = 'FF002B49', AZUL2 = 'FF0A4A7A', CLARO = 'FFF3F6FA', BORDE = 'FFD8DEE6', GRIS = 'FF5B6675';
  var FUENTES = [
    '<font><sz val="10"/><color rgb="FF1B2430"/><name val="Calibri"/><family val="2"/></font>',              // 0 normal
    '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',          // 1 blanca negrita
    '<font><b/><sz val="18"/><color rgb="' + AZUL + '"/><name val="Calibri"/><family val="2"/></font>',       // 2 título
    '<font><sz val="10"/><color rgb="' + GRIS + '"/><name val="Calibri"/><family val="2"/></font>',           // 3 gris
    '<font><b/><sz val="20"/><color rgb="' + AZUL + '"/><name val="Calibri"/><family val="2"/></font>',       // 4 número KPI
    '<font><b/><sz val="9"/><color rgb="' + GRIS + '"/><name val="Calibri"/><family val="2"/></font>',        // 5 etiqueta KPI
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',          // 6 sección
    '<font><b/><sz val="10"/><color rgb="' + AZUL + '"/><name val="Calibri"/><family val="2"/></font>',       // 7 encabezado tabla
    '<font><b/><sz val="10"/><color rgb="FF1B2430"/><name val="Calibri"/><family val="2"/></font>',          // 8 negrita
    '<font><b/><sz val="10"/><color rgb="FF1F7A3F"/><name val="Calibri"/><family val="2"/></font>',          // 9 verde
    '<font><b/><sz val="10"/><color rgb="FF8A5A00"/><name val="Calibri"/><family val="2"/></font>',          // 10 ámbar
    '<font><b/><sz val="10"/><color rgb="FFB3261E"/><name val="Calibri"/><family val="2"/></font>',          // 11 rojo
    '<font><b/><sz val="10"/><color rgb="' + GRIS + '"/><name val="Calibri"/><family val="2"/></font>',       // 12 gris negrita
    '<font><i/><sz val="9"/><color rgb="' + GRIS + '"/><name val="Calibri"/><family val="2"/></font>'         // 13 nota
  ];
  var RELLENOS = ['FF000000', 'FF000000', AZUL, CLARO, AZUL2, 'FFDCE6F1', 'FFE3F4E9', 'FFFFF3D6', 'FFFDE7E5', 'FFECEFF3', 'FFF7F9FC'];
  // 0 y 1 son obligatorios en Excel (none, gray125)
  var FILLS_XML = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    RELLENOS.slice(2).map(function (c) { return '<fill><patternFill patternType="solid"><fgColor rgb="' + c + '"/><bgColor indexed="64"/></patternFill></fill>'; }).join('');
  var R = { azul: 2, claro: 3, azul2: 4, celeste: 5, verde: 6, ambar: 7, rojo: 8, gris: 9, cebra: 10 };
  var BORDES_XML = '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left style="thin"><color rgb="' + BORDE + '"/></left><right style="thin"><color rgb="' + BORDE + '"/></right><top style="thin"><color rgb="' + BORDE + '"/></top><bottom style="thin"><color rgb="' + BORDE + '"/></bottom><diagonal/></border>' +
    '<border><left/><right/><top style="medium"><color rgb="' + AZUL + '"/></top><bottom style="medium"><color rgb="' + AZUL + '"/></bottom><diagonal/></border>' +
    '<border><left/><right/><top/><bottom style="medium"><color rgb="' + AZUL + '"/></bottom><diagonal/></border>';
  var NUMFMTS = { fecha: 164, fechaHora: 165, entero: 3, pct: 166 };
  var NUMFMTS_XML = '<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts>';

  // nombre → [fuente, relleno, borde, numFmt, alineación]
  var ESTILOS = {
    normal: [0, 0, 0, 0, ''],
    titulo: [2, 0, 0, 0, '<alignment vertical="center"/>'],
    subtitulo: [3, 0, 0, 0, '<alignment vertical="center"/>'],
    nota: [13, 0, 0, 0, '<alignment vertical="top" wrapText="1"/>'],
    encabezado: [1, R.azul, 1, 0, '<alignment horizontal="center" vertical="center" wrapText="1"/>'],
    celda: [0, 0, 1, 0, '<alignment vertical="center"/>'],
    celdaC: [0, 0, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    cebra: [0, R.cebra, 1, 0, '<alignment vertical="center"/>'],
    cebraC: [0, R.cebra, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    fecha: [0, 0, 1, NUMFMTS.fechaHora, '<alignment horizontal="center" vertical="center"/>'],
    fechaCebra: [0, R.cebra, 1, NUMFMTS.fechaHora, '<alignment horizontal="center" vertical="center"/>'],
    fechaD: [0, 0, 1, NUMFMTS.fecha, '<alignment horizontal="center" vertical="center"/>'],
    fechaDCebra: [0, R.cebra, 1, NUMFMTS.fecha, '<alignment horizontal="center" vertical="center"/>'],
    estOk: [9, R.verde, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    estAviso: [10, R.ambar, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    estMal: [11, R.rojo, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    estGris: [12, R.gris, 1, 0, '<alignment horizontal="center" vertical="center"/>'],
    kpiNum: [4, R.claro, 0, NUMFMTS.entero, '<alignment horizontal="center" vertical="center"/>'],
    kpiNumOk: [4, R.claro, 3, NUMFMTS.entero, '<alignment horizontal="center" vertical="center"/>'],
    kpiEt: [5, R.claro, 0, 0, '<alignment horizontal="center" vertical="center" wrapText="1"/>'],
    kpiPct: [3, R.claro, 3, NUMFMTS.pct, '<alignment horizontal="center" vertical="top"/>'],
    seccion: [6, R.azul2, 0, 0, '<alignment vertical="center" indent="1"/>'],
    th: [7, R.celeste, 1, 0, '<alignment horizontal="center" vertical="center" wrapText="1"/>'],
    thI: [7, R.celeste, 1, 0, '<alignment vertical="center" wrapText="1"/>'],
    td: [0, 0, 1, 0, '<alignment vertical="center"/>'],
    tdN: [0, 0, 1, NUMFMTS.entero, '<alignment horizontal="right" vertical="center"/>'],
    tdP: [0, 0, 1, NUMFMTS.pct, '<alignment horizontal="right" vertical="center"/>'],
    totI: [8, R.claro, 2, 0, '<alignment vertical="center"/>'],
    totN: [8, R.claro, 2, NUMFMTS.entero, '<alignment horizontal="right" vertical="center"/>'],
    totP: [8, R.claro, 2, NUMFMTS.pct, '<alignment horizontal="right" vertical="center"/>'],
    alerta: [11, 0, 1, NUMFMTS.entero, '<alignment horizontal="right" vertical="center"/>'],
    ok: [9, 0, 1, NUMFMTS.entero, '<alignment horizontal="right" vertical="center"/>'],
    tdSub: [3, 0, 1, 0, '<alignment vertical="center" indent="2"/>'],
    tdSubN: [3, 0, 1, NUMFMTS.entero, '<alignment horizontal="right" vertical="center"/>'],
    tdSubP: [3, 0, 1, NUMFMTS.pct, '<alignment horizontal="right" vertical="center"/>']
  };
  var NOMBRES = Object.keys(ESTILOS), IDX = {};
  NOMBRES.forEach(function (n, i) { IDX[n] = i; });
  function stylesXml() {
    var xfs = NOMBRES.map(function (n) {
      var e = ESTILOS[n];
      return '<xf numFmtId="' + e[3] + '" fontId="' + e[0] + '" fillId="' + e[1] + '" borderId="' + e[2] + '" xfId="0"' +
        (e[3] ? ' applyNumberFormat="1"' : '') + ' applyFont="1" applyFill="1" applyBorder="1"' + (e[4] ? ' applyAlignment="1">' + e[4] + '</xf>' : '/>');
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      NUMFMTS_XML + '<fonts count="' + FUENTES.length + '">' + FUENTES.join('') + '</fonts>' +
      '<fills count="' + RELLENOS.length + '">' + FILLS_XML + '</fills><borders count="4">' + BORDES_XML + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + NOMBRES.length + '">' + xfs + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0"/></styleSheet>';
  }

  // ---------- celdas ----------
  function esc(s) {
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function col(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function ref(f, c) { return col(c) + (f + 1); }
  function serialFecha(d) { return (d.getTime() - d.getTimezoneOffset() * 60000) / 86400000 + 25569; }
  function celdaXml(f, c, x) {
    if (x === null || x === undefined) return '';
    var v = x, s = null;
    if (typeof x === 'object' && !(x instanceof Date)) { v = x.v; s = x.s; }
    var st = s && IDX[s] !== undefined ? ' s="' + IDX[s] + '"' : '';
    var r = ' r="' + ref(f, c) + '"';
    if (v === null || v === undefined || v === '') return st ? '<c' + r + st + '/>' : '';
    if (v instanceof Date) return isNaN(v) ? '<c' + r + st + '/>' : '<c' + r + st + '><v>' + serialFecha(v) + '</v></c>';
    if (typeof v === 'number' && isFinite(v)) return '<c' + r + st + '><v>' + v + '</v></c>';
    if (typeof v === 'boolean') v = v ? 'Sí' : 'No';
    return '<c' + r + st + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
  }
  function hojaXml(h, nHoja) {
    var merges = [], filasXml = [];
    h.filas.forEach(function (fila, f) {
      if (!fila) return;
      var celdas = '', c = 0;
      fila.forEach(function (x) {
        celdas += celdaXml(f, c, x);
        var span = x && typeof x === 'object' && !(x instanceof Date) && x.colspan > 1 ? x.colspan : 1;
        if (span > 1) {
          merges.push(ref(f, c) + ':' + ref(f, c + span - 1));
          // las celdas combinadas llevan el mismo estilo (bordes y relleno parejos)
          for (var k = 1; k < span; k++) celdas += celdaXml(f, c + k, { v: null, s: x.s });
        }
        c += span;
      });
      var alto = h.alturas && h.alturas[f];
      filasXml.push('<row r="' + (f + 1) + '"' + (alto ? ' ht="' + alto + '" customHeight="1"' : '') + '>' + celdas + '</row>');
    });
    var vista = '<sheetView workbookViewId="0"' + (h.lineas === false ? ' showGridLines="0"' : '') + (nHoja === 0 ? ' tabSelected="1"' : '') + '>';
    if (h.congelar) {
      var fr = h.congelar.fila || 0, cc = h.congelar.col || 0;
      vista += '<pane' + (cc ? ' xSplit="' + cc + '"' : '') + (fr ? ' ySplit="' + fr + '"' : '') + ' topLeftCell="' + ref(fr, cc) + '" activePane="' +
        (fr && cc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight') + '" state="frozen"/>';
    }
    vista += '</sheetView>';
    var cols = (h.columnas || []).map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('');
    var cf = (h.barras || []).map(function (b, i) {
      return '<conditionalFormatting sqref="' + b.rango + '"><cfRule type="dataBar" priority="' + (i + 1) + '"><dataBar' + (b.soloBarra ? ' showValue="0"' : '') + '><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="FF' + (b.color || '0A4A7A') + '"/></dataBar></cfRule></conditionalFormatting>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      (h.ajustarAncho ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '') +
      '<sheetViews>' + vista + '</sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
      (cols ? '<cols>' + cols + '</cols>' : '') + '<sheetData>' + filasXml.join('') + '</sheetData>' +
      (h.filtro ? '<autoFilter ref="' + h.filtro + '"/>' : '') +
      (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>' : '') +
      cf +
      '<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      '<pageSetup paperSize="1" orientation="' + (h.horizontal ? 'landscape' : 'portrait') + '"' + (h.ajustarAncho ? ' fitToWidth="1" fitToHeight="0"' : '') + '/>' +
      '<headerFooter><oddFooter>&amp;L' + esc(h.pie || '') + '&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter>' +
      '</worksheet>';
  }

  // ---------- zip (sin compresión) ----------
  var TABLA_CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = TABLA_CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(archivos) {
    var enc = new TextEncoder(), partes = [], centrales = [], off = 0;
    var ahora = new Date(), hora = (ahora.getHours() << 11) | (ahora.getMinutes() << 5) | (ahora.getSeconds() >> 1),
      fecha = ((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate();
    archivos.forEach(function (a) {
      var nombre = enc.encode(a.nombre), datos = enc.encode(a.texto), crc = crc32(datos);
      var loc = new DataView(new ArrayBuffer(30));
      loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true); loc.setUint16(8, 0, true);
      loc.setUint16(10, hora, true); loc.setUint16(12, fecha, true); loc.setUint32(14, crc, true);
      loc.setUint32(18, datos.length, true); loc.setUint32(22, datos.length, true); loc.setUint16(26, nombre.length, true); loc.setUint16(28, 0, true);
      partes.push(new Uint8Array(loc.buffer), nombre, datos);
      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
      cen.setUint16(12, hora, true); cen.setUint16(14, fecha, true); cen.setUint32(16, crc, true);
      cen.setUint32(20, datos.length, true); cen.setUint32(24, datos.length, true); cen.setUint16(28, nombre.length, true);
      cen.setUint32(42, off, true);
      centrales.push(new Uint8Array(cen.buffer), nombre);
      off += 30 + nombre.length + datos.length;
    });
    var tamCentral = centrales.reduce(function (t, p) { return t + p.length; }, 0);
    var fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamCentral, true); fin.setUint32(16, off, true);
    return new Blob(partes.concat(centrales, [new Uint8Array(fin.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function crear(hojas, meta) {
    meta = meta || {};
    var nombres = hojas.map(function (h) { return String(h.nombre).replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31); });
    var definidos = hojas.map(function (h, i) {
      return h.titulosImprimir ? '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">\'' + esc(nombres[i]) + '\'!' + h.titulosImprimir + '</definedName>' : '';
    }).concat(hojas.map(function (h, i) {
      return h.filtro ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + esc(nombres[i]) + '\'!' + h.filtro.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2') + '</definedName>' : '';
    })).join('');
    var archivos = [
      { nombre: '[Content_Types].xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        hojas.map(function (h, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>' },
      { nombre: '_rels/.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' },
      { nombre: 'docProps/core.xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>' + esc(meta.titulo || '') + '</dc:title><dc:creator>' + esc(meta.autor || '') + '</dc:creator>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>' },
      { nombre: 'docProps/app.xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Pinehurst Maquinaria</Application></Properties>' },
      { nombre: 'xl/workbook.xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
        nombres.map(function (n, i) { return '<sheet name="' + esc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets>' +
        (definidos ? '<definedNames>' + definidos + '</definedNames>' : '') + '</workbook>' },
      { nombre: 'xl/_rels/workbook.xml.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        hojas.map(function (h, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
        '<Relationship Id="rId' + (hojas.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nombre: 'xl/styles.xml', texto: stylesXml() }
    ];
    hojas.forEach(function (h, i) { archivos.push({ nombre: 'xl/worksheets/sheet' + (i + 1) + '.xml', texto: hojaXml(h, i) }); });
    return zip(archivos);
  }

  root.XlsxEscribir = { crear: crear, columna: col, ref: ref };
})(self);
