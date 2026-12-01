/*
 * qr.js — Lector de QR con la cámara (usa jsQR de Medición Transfer) y normalización de códigos.
 */
(function (root) {
  'use strict';
  var RUTA_JSQR = '../medicion-transfer/js/jsQR.js';

  /** Código comparable: enlace http://gkd.bz/XXXX → XXXX; sin espacios; mayúsculas. */
  function codigo(v) {
    v = String(v == null ? '' : v).trim();
    var m = v.match(/gkd\.bz\/([A-Za-z0-9]+)/i);
    return (m ? m[1] : v).toUpperCase().replace(/\s+/g, '');
  }
  /** Serie comparable: "ph 59", "P.H59", "PH-59" → "PH59". */
  function serie(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }

  function cargarJsQR() {
    if (root.jsQR) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = RUTA_JSQR; s.onload = ok;
      s.onerror = function () { mal(new Error('No se pudo cargar el lector de QR.')); };
      document.head.appendChild(s);
    });
  }

  /** Abre la cámara en un diálogo y resuelve con el texto del QR (o null si se cancela). */
  async function escanear() {
    await cargarJsQR();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Este navegador no permite usar la cámara (requiere HTTPS).');
    var dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-qr';
    dlg.innerHTML = '<h3>Escanear QR de la máquina</h3><div class="qr-marco"><video playsinline muted></video></div>' +
      '<p class="nota">Apunta la cámara al código QR de la máquina.</p><div class="acciones"><button type="button" class="btn">Cancelar</button></div>';
    document.body.appendChild(dlg);
    var video = dlg.querySelector('video'), lienzo = document.createElement('canvas'), ctx = lienzo.getContext('2d', { willReadFrequently: true });
    var flujo = null, activo = true;
    function cerrar(res, fin) { activo = false; if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); }); dlg.close(); dlg.remove(); fin(res); }
    return new Promise(function (ok, mal) {
      dlg.querySelector('button').onclick = function () { cerrar(null, ok); };
      dlg.addEventListener('cancel', function (e) { e.preventDefault(); cerrar(null, ok); });
      dlg.showModal();
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (s) {
        flujo = s; video.srcObject = s; video.play();
        (function ciclo() {
          if (!activo) return;
          if (video.readyState >= 2 && video.videoWidth) {
            lienzo.width = video.videoWidth; lienzo.height = video.videoHeight;
            ctx.drawImage(video, 0, 0);
            var img = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
            var r = root.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (r && r.data) { if (navigator.vibrate) navigator.vibrate(80); return cerrar(r.data, ok); }
          }
          requestAnimationFrame(ciclo);
        })();
      }).catch(function () { activo = false; dlg.close(); dlg.remove(); mal(new Error('No se pudo abrir la cámara. Revisa el permiso del navegador.')); });
    });
  }

  root.QR = { codigo: codigo, serie: serie, escanear: escanear };
})(self);
