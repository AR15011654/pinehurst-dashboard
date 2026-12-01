/*
 * xlsx-leer.js — Lee una hoja de un Excel .xlsx en el navegador (sin enviarlo a ningún servidor).
 * XlsxLeer.hojas(buf)            → nombres de las hojas
 * XlsxLeer.filas(buf, nombre)    → arreglo de filas (cada fila = arreglo de textos)
 */
(function (root) {
  'use strict';

  async function inflar(datos) {
    var s = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }

  function abrirZip(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('El archivo no es un Excel .xlsx válido.');
    var n = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true), dec = new TextDecoder(), ent = {};
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var metodo = dv.getUint16(off + 10, true), tam = dv.getUint32(off + 20, true);
      var ln = dv.getUint16(off + 28, true), le = dv.getUint16(off + 30, true), lc = dv.getUint16(off + 32, true);
      var local = dv.getUint32(off + 42, true);
      var nombre = dec.decode(u8.subarray(off + 46, off + 46 + ln));
      ent[nombre] = { metodo: metodo, tam: tam, local: local };
      off += 46 + ln + le + lc;
    }
    return {
      existe: function (p) { return !!ent[p]; },
      texto: async function (p) {
        var e = ent[p]; if (!e) return null;
        var ln2 = dv.getUint16(e.local + 26, true), le2 = dv.getUint16(e.local + 28, true);
        var ini = e.local + 30 + ln2 + le2, crudo = u8.subarray(ini, ini + e.tam);
        var datos = e.metodo === 0 ? crudo : await inflar(crudo);
        return dec.decode(datos);
      }
    };
  }

  function xml(t) { return new DOMParser().parseFromString(t, 'application/xml'); }
  function porNombre(nodo, nombre) { return Array.prototype.filter.call(nodo.getElementsByTagName('*'), function (e) { return e.localName === nombre; }); }
  function colNum(ref) { var m = /^([A-Z]+)/.exec(ref || ''), n = 0; if (!m) return -1; for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64); return n - 1; }

  async function libro(buf) {
    var z = abrirZip(buf);
    var wb = xml(await z.texto('xl/workbook.xml'));
    var rels = xml(await z.texto('xl/_rels/workbook.xml.rels') || '<r/>'), destino = {};
    porNombre(rels, 'Relationship').forEach(function (r) { destino[r.getAttribute('Id')] = r.getAttribute('Target'); });
    var hojas = porNombre(wb, 'sheet').map(function (s) {
      var rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      var t = destino[rid] || '';
      t = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      return { nombre: s.getAttribute('name'), ruta: t };
    });
    return { z: z, hojas: hojas };
  }

  async function hojas(buf) { return (await libro(buf)).hojas.map(function (h) { return h.nombre; }); }

  async function filas(buf, nombre) {
    var lb = await libro(buf);
    var h = lb.hojas.find(function (x) { return String(x.nombre).trim().toUpperCase() === String(nombre || '').trim().toUpperCase(); }) || lb.hojas[0];
    if (!h) throw new Error('El Excel no tiene hojas.');
    var compartidos = [];
    var ss = await lb.z.texto('xl/sharedStrings.xml');
    if (ss) porNombre(xml(ss), 'si').forEach(function (si) { compartidos.push(porNombre(si, 't').map(function (t) { return t.textContent; }).join('')); });
    var hoja = xml(await lb.z.texto(h.ruta));
    var out = [];
    porNombre(hoja, 'row').forEach(function (row) {
      var fila = [];
      porNombre(row, 'c').forEach(function (c) {
        var tipo = c.getAttribute('t'), v = porNombre(c, 'v')[0], val = '';
        if (tipo === 's') val = v ? (compartidos[+v.textContent] || '') : '';
        else if (tipo === 'inlineStr') val = porNombre(c, 't').map(function (t) { return t.textContent; }).join('');
        else if (tipo === 'b') val = v && v.textContent === '1' ? 'TRUE' : 'FALSE';
        else if (v) {
          val = v.textContent;
          if (tipo !== 'str' && /^-?\d+(\.\d+)?(E[-+]?\d+)?$/i.test(val)) { var n = Number(val); val = Number.isInteger(n) ? String(n) : String(+n.toFixed(6)); }
        }
        var col = colNum(c.getAttribute('r'));
        if (col < 0) col = fila.length;
        fila[col] = String(val).trim();
      });
      for (var i = 0; i < fila.length; i++) if (fila[i] === undefined) fila[i] = '';
      out.push(fila);
    });
    return { hoja: h.nombre, filas: out };
  }

  root.XlsxLeer = { hojas: hojas, filas: filas };
})(self);
