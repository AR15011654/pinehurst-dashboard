/*
 * qr.js — Lector de códigos QR y de barras con la cámara, con recuadro guía y entrada manual.
 *
 * Detección, de la mejor a la más compatible:
 *   1. BarcodeDetector del navegador (Android/Chrome): QR y códigos de barras.
 *   2. jsQR (de Medición Transfer) para QR, y ZXing para códigos de barras (iPhone y otros).
 * Si la cámara no está disponible o no hay permiso, se puede escribir el código.
 */
(function (root) {
  'use strict';
  var RUTA_JSQR = '../medicion-transfer/js/jsQR.js';
  var RUTA_ZXING = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
  var FORMATOS = ['qr_code', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix'];

  /** Código comparable: enlace http://gkd.bz/XXXX → XXXX; sin espacios; mayúsculas. */
  function codigo(v) {
    v = String(v == null ? '' : v).trim();
    var m = v.match(/gkd\.bz\/([A-Za-z0-9]+)/i);
    return (m ? m[1] : v).toUpperCase().replace(/\s+/g, '');
  }
  /** Serie comparable: "ph 59", "P.H59", "PH-59" → "PH59". */
  function serie(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function cargarScript(src, global) {
    if (root[global]) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = src; s.async = true; s.onload = function () { root[global] ? ok() : mal(new Error('No cargó ' + global)); };
      s.onerror = function () { mal(new Error('No se pudo cargar el lector (' + global + ').')); };
      document.head.appendChild(s);
    });
  }

  // ---------- Decodificadores ----------
  var lectorZX = null;
  function crearLectorZX() {
    var Z = root.ZXing, hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.CODE_93,
      Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.ITF, Z.BarcodeFormat.CODABAR, Z.BarcodeFormat.DATA_MATRIX]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    var r = new Z.MultiFormatReader(); r.setHints(hints);
    return function (img) {
      var n = img.width * img.height, g = new Uint8ClampedArray(n), d = img.data;
      for (var i = 0; i < n; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
      try { return r.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(g, img.width, img.height)))).getText(); }
      catch (e) { return null; } finally { r.reset(); }
    };
  }
  /** Prepara el mejor decodificador disponible (una sola vez; se reutiliza). Devuelve { detectar(canvas, ctx) → texto o null }. */
  var detectorListo = null;
  function crearDetector() { return detectorListo || (detectorListo = crearDetector0().catch(function (e) { detectorListo = null; throw e; })); }
  async function crearDetector0() {
    if ('BarcodeDetector' in root) {
      try {
        var sop = await root.BarcodeDetector.getSupportedFormats();
        var f = FORMATOS.filter(function (x) { return sop.indexOf(x) >= 0; });
        if (f.length) {
          var bd = new root.BarcodeDetector({ formats: f });
          // Calentar: la primera detección carga el modelo del navegador (puede tardar); se hace antes de abrir la cámara.
          try { var c0 = document.createElement('canvas'); c0.width = c0.height = 16; await bd.detect(c0); } catch (e) { /* sin importancia */ }
          return { tipo: 'nativo', detectar: async function (canvas) { var r = await bd.detect(canvas); return r && r[0] ? r[0].rawValue : null; } };
        }
      } catch (e) { /* se usa la alternativa */ }
    }
    await cargarScript(RUTA_JSQR, 'jsQR').catch(function () {});
    cargarScript(RUTA_ZXING, 'ZXing').then(function () { lectorZX = lectorZX || crearLectorZX(); }).catch(function () {});
    return {
      tipo: 'js',
      detectar: async function (canvas, ctx) {
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (root.jsQR) { var q = root.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' }); if (q && q.data) return q.data; }
        return lectorZX ? lectorZX(img) : null;
      }
    };
  }
  // El lector se prepara en segundo plano al abrir la app, para que la cámara empiece a leer en cuanto abre.
  function prepararEnSegundoPlano() { try { crearDetector(); } catch (e) { /* se reintenta al escanear */ } }
  if (root.document) {
    if (root.requestIdleCallback) root.requestIdleCallback(prepararEnSegundoPlano, { timeout: 3000 });
    else setTimeout(prepararEnSegundoPlano, 1500);
  }

  // ---------- Cámara ----------
  // Se recuerda la cámara trasera usada (abrirla por su id es más rápido que buscarla cada vez)
  // y la cámara queda lista unos segundos después de cerrar, para que el siguiente escaneo abra al instante.
  var CLAVE_CAM = 'maquinaria.camara', ESPERA_CAMARA = 20000;
  var camara = { flujo: null, apagar: null };
  function camaraGuardada() { try { return localStorage.getItem(CLAVE_CAM) || ''; } catch (e) { return ''; } }
  function apagarCamara() {
    clearTimeout(camara.apagar); camara.apagar = null;
    if (camara.flujo) camara.flujo.getTracks().forEach(function (t) { t.stop(); });
    camara.flujo = null;
  }
  function flujoVivo(s) { return s && s.getVideoTracks().some(function (t) { return t.readyState === 'live'; }); }
  function abrirCamara() {
    clearTimeout(camara.apagar); camara.apagar = null;
    if (flujoVivo(camara.flujo)) return Promise.resolve(camara.flujo);
    camara.flujo = null;
    var base = { width: { ideal: 1280 }, height: { ideal: 720 } }, id = camaraGuardada();
    var pedir = function (v) { return navigator.mediaDevices.getUserMedia({ video: Object.assign({}, base, v), audio: false }); };
    var p = id ? pedir({ deviceId: { exact: id } }).catch(function (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e;
      try { localStorage.removeItem(CLAVE_CAM); } catch (x) { /* nada */ }
      return pedir({ facingMode: { ideal: 'environment' } });
    }) : pedir({ facingMode: { ideal: 'environment' } });
    return p.then(function (s) {
      camara.flujo = s;
      var tr = s.getVideoTracks()[0], st = tr && tr.getSettings ? tr.getSettings() : {};
      if (st.deviceId && st.facingMode !== 'user') { try { localStorage.setItem(CLAVE_CAM, st.deviceId); } catch (e) { /* nada */ } }
      // Enfoque continuo cuando el celular lo permite (lee más rápido).
      try { var cap = tr.getCapabilities ? tr.getCapabilities() : {}; if (cap.focusMode && cap.focusMode.indexOf('continuous') >= 0) tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {}); } catch (e) { /* nada */ }
      return s;
    });
  }
  function soltarCamara() {
    clearTimeout(camara.apagar);
    camara.apagar = setTimeout(apagarCamara, ESPERA_CAMARA);
  }
  if (root.document) document.addEventListener('visibilitychange', function () { if (document.hidden) apagarCamara(); });

  /** Para pruebas: decodifica una imagen (ImageData) con jsQR y ZXing. */
  async function decodificarImagen(img) {
    await cargarScript(RUTA_JSQR, 'jsQR').catch(function () {});
    await cargarScript(RUTA_ZXING, 'ZXing');
    lectorZX = lectorZX || crearLectorZX();
    var q = root.jsQR ? root.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' }) : null;
    return q && q.data ? q.data : lectorZX(img);
  }

  function mensajeCamara(e) {
    var n = e && e.name;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'Este navegador no permite usar la cámara (se necesita HTTPS). Escribe el código.';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'No hay permiso para usar la cámara. Actívalo en la configuración del navegador o escribe el código.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No se encontró una cámara. Escribe el código.';
    if (n === 'NotReadableError') return 'La cámara está ocupada por otra app. Ciérrala o escribe el código.';
    return 'No se pudo abrir la cámara. Escribe el código.';
  }

  /**
   * Abre el lector. Resuelve con { texto, manual } o null si se cancela.
   * opciones: { titulo, ayuda, etiquetaManual }
   */
  function escanear(opciones) {
    opciones = opciones || {};
    // La cámara se pide primero (antes de armar la ventana) y el lector ya está preparado.
    var hayCamara = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    var pCamara = hayCamara ? abrirCamara() : null, pDetector = crearDetector();
    if (pCamara) pCamara.catch(function () {});
    var dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-escaner';
    dlg.innerHTML =
      '<div class="esc-cab"><h3>' + esc(opciones.titulo || 'Escanear código') + '</h3>' +
      '<button type="button" class="btn-cerrar" data-a="cancelar" aria-label="Cerrar">✕</button></div>' +
      '<div class="esc-visor"><video playsinline muted autoplay></video>' +
        '<div class="esc-guia" aria-hidden="true"><span></span></div>' +
        '<p class="esc-estado">Abriendo la cámara…</p></div>' +
      '<p class="nota esc-ayuda">' + esc(opciones.ayuda || 'Coloca el código QR o de barras dentro del recuadro.') + '</p>' +
      '<form class="esc-manual"><label>' + esc(opciones.etiquetaManual || 'O escribe el código') +
        '<span class="fila-campo"><input name="codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done">' +
        '<button type="submit" class="btn btn-prim">Usar</button></span></label><p class="error-campo" hidden></p></form>';
    document.body.appendChild(dlg);
    var video = dlg.querySelector('video'), estado = dlg.querySelector('.esc-estado'), guia = dlg.querySelector('.esc-guia');
    var lienzo = document.createElement('canvas'), ctx = lienzo.getContext('2d', { willReadFrequently: true });
    var flujo = null, activo = true, detector = null, ocupado = false, temporizador = null;

    return new Promise(function (ok) {
      function cerrar(res) {
        if (!activo) return; activo = false; clearTimeout(temporizador);
        if (flujo) { video.srcObject = null; soltarCamara(); }
        try { dlg.close(); } catch (e) { /* ya cerrado */ }
        dlg.remove(); ok(res);
      }
      function sinCamara(e) {
        estado.textContent = mensajeCamara(e); estado.classList.add('esc-error'); guia.hidden = true;
        dlg.querySelector('.esc-visor').classList.add('sin-camara');
        dlg.querySelector('.esc-manual input').focus();
      }
      dlg.querySelector('[data-a="cancelar"]').onclick = function () { cerrar(null); };
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); cerrar(null); });
      dlg.querySelector('.esc-manual').onsubmit = function (e) {
        e.preventDefault();
        var v = this.elements.codigo.value.trim(), err = this.querySelector('.error-campo');
        if (!v) { err.hidden = false; err.textContent = 'Escribe el código.'; return; }
        if (v.length > 200) { err.hidden = false; err.textContent = 'El código es demasiado largo.'; return; }
        cerrar({ texto: v, manual: true });
      };
      dlg.showModal();

      // Recorta del video solo lo que está dentro del recuadro guía (más rápido y más preciso).
      function cuadro() {
        var vw = video.videoWidth, vh = video.videoHeight, c = video.getBoundingClientRect(), g = guia.getBoundingClientRect();
        var e = Math.max(c.width / vw, c.height / vh), ox = (vw * e - c.width) / 2, oy = (vh * e - c.height) / 2;
        var sx = Math.max(0, (g.left - c.left + ox) / e), sy = Math.max(0, (g.top - c.top + oy) / e);
        return { sx: sx, sy: sy, sw: Math.min(vw - sx, g.width / e), sh: Math.min(vh - sy, g.height / e) };
      }
      async function ciclo() {
        if (!activo) return;
        if (!ocupado && detector && video.readyState >= 2 && video.videoWidth) {
          ocupado = true;
          try {
            var q = cuadro(), w = Math.round(q.sw), h = Math.round(q.sh);
            if (w > 20 && h > 20) {
              var k = Math.min(1, 900 / w); lienzo.width = Math.round(w * k); lienzo.height = Math.round(h * k);
              ctx.drawImage(video, q.sx, q.sy, q.sw, q.sh, 0, 0, lienzo.width, lienzo.height);
              var t = await detector.detectar(lienzo, ctx);
              if (t) { if (navigator.vibrate) navigator.vibrate(80); guia.classList.add('esc-ok'); return setTimeout(function () { cerrar({ texto: String(t).trim(), manual: false }); }, 150); }
            }
          } catch (e) { /* cuadro sin código */ }
          ocupado = false;
        }
        if (video.requestVideoFrameCallback && video.readyState >= 2) video.requestVideoFrameCallback(function () { if (activo) ciclo(); });
        else temporizador = setTimeout(ciclo, 70);
      }

      if (!pCamara) return sinCamara(null);
      pDetector.then(function (d) { detector = d; }).catch(function () {});
      pCamara.then(function (s) {
          if (!activo) { soltarCamara(); return; }
          flujo = s; video.srcObject = s;
          var listo = function () { if (activo && video.videoWidth) estado.textContent = 'Buscando código…'; };
          video.addEventListener('loadeddata', listo, { once: true });
          video.play().catch(function () {}); listo();
          ciclo();
        })
        .catch(sinCamara);
    });
  }

  root.QR = { codigo: codigo, serie: serie, escanear: escanear, decodificarImagen: decodificarImagen, apagarCamara: apagarCamara, RUTA_ZXING: RUTA_ZXING };
})(self);
