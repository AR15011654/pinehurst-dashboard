/*
 * usuarios.js — Administración de usuarios (solo administrador).
 * Cada usuario entra con un nombre corto y su contraseña, y tiene un nivel por módulo:
 *   Sin acceso (el módulo no le aparece) · Ver (solo consulta) · Usar (consulta y guarda / edita).
 * Las cuentas se crean, cambian de contraseña y se desactivan con la función Edge "usuarios".
 */
(function (root) {
  'use strict';
  var MODULOS = [
    { id: 'transfer', nombre: 'Transfer', ver: 'Consulta el historial', usar: 'Mide y guarda registros' },
    { id: 'inventario', nombre: 'Inventario de máquinas', ver: 'Consulta máquinas', usar: 'Agrega, edita e importa' },
    { id: 'pit', nombre: 'Auditoría PIT', ver: 'Consulta auditorías', usar: 'Registra auditorías' },
    { id: 'ajustes', nombre: 'Auditoría de ajustes', ver: 'Consulta auditorías', usar: 'Registra auditorías' }
  ];
  var CORTO = { transfer: 'Transfer', inventario: 'Inventario', pit: 'PIT', ajustes: 'Ajustes' };
  var cont = null, lista = [], estado = { cargando: false, error: '', q: '' };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m, t) { if (root.App && App.toast) App.toast(m, t); }
  function fijo(p) { return Nube.config().admins.indexOf(String(p.email || '').toLowerCase()) >= 0; }
  function dialogo(html) {
    var d = document.createElement('dialog'); d.className = 'dlg'; d.innerHTML = html;
    document.body.appendChild(d); d.addEventListener('close', function () { d.remove(); }); d.showModal(); return d;
  }
  function msgError(e) { return e.message === 'sin-sesion' ? 'Inicia sesión de nuevo.' : e.message; }

  async function cargar() {
    estado.cargando = true; estado.error = ''; pintar();
    try { lista = await Nube.api('GET', '/rest/v1/perfiles?select=*&order=usuario.asc') || []; }
    catch (e) { estado.error = msgError(e); }
    estado.cargando = false; pintar();
  }

  function etiquetas(p) {
    if (p.es_admin || fijo(p)) return '<span class="tag tag-admin">Administrador · todo</span>';
    var t = MODULOS.filter(function (m) { return p.modulos && p.modulos[m.id]; }).map(function (m) {
      var n = p.modulos[m.id];
      return '<span class="tag ' + (n === 'usar' ? 'tag-ok' : 'tag-gris') + '">' + CORTO[m.id] + ': ' + (n === 'usar' ? 'usar' : 'ver') + '</span>';
    });
    return t.length ? t.join(' ') : '<span class="tag tag-mal">Sin módulos</span>';
  }

  function pintar() {
    if (!cont) return;
    if (!Nube.esAdmin()) { cont.innerHTML = '<div class="card vacio-grande"><h2>Usuarios</h2><p>Solo el administrador puede gestionar usuarios.</p></div>'; return; }
    var q = estado.q.trim().toLowerCase();
    var vis = lista.filter(function (p) { return !q || (p.usuario + ' ' + (p.nombre || '')).toLowerCase().indexOf(q) >= 0; });
    cont.innerHTML =
      '<div class="card">' +
        '<div class="fila-busqueda"><input id="us-q" type="search" placeholder="Buscar usuario o nombre…" value="' + esc(estado.q) + '" autocomplete="off">' +
        '<button id="us-nuevo" class="btn btn-prim" type="button">+ Nuevo usuario</button></div>' +
        '<p class="nota">Cada persona entra en el celular con su <b>usuario</b> y <b>contraseña</b>. Tú eliges qué módulos puede usar.</p>' +
        (estado.error ? '<p class="alerta">' + esc(estado.error) + '</p>' : '') +
        (estado.cargando ? '<p class="nota">Cargando…</p>' : '') +
      '</div>' +
      '<ul class="lista-maq">' + vis.map(function (p) {
        return '<li><button type="button" class="maq" data-id="' + esc(p.id) + '">' +
          '<span class="maq-serie">' + esc(p.nombre || p.usuario) + '</span>' +
          '<span class="maq-det">Usuario: <b>' + esc(p.usuario) + '</b></span>' +
          '<span class="maq-ubi">' + etiquetas(p) + '</span>' +
          '<span class="tag ' + (p.activo ? 'tag-ok' : 'tag-mal') + '">' + (p.activo ? 'Activo' : 'Desactivado') + '</span>' +
          '</button></li>';
      }).join('') + '</ul>' +
      (!vis.length && !estado.cargando ? '<p class="vacio">No hay usuarios que coincidan.</p>' : '');
    var qi = cont.querySelector('#us-q');
    qi.oninput = function () { estado.q = qi.value; var pos = qi.selectionStart; pintar(); var n = cont.querySelector('#us-q'); n.focus(); n.setSelectionRange(pos, pos); };
    cont.querySelector('#us-nuevo').onclick = function () { editar(null); };
    cont.querySelectorAll('.maq').forEach(function (b) { b.onclick = function () { editar(lista.find(function (p) { return p.id === b.getAttribute('data-id'); })); }; });
  }

  function selectorModulos(p) {
    return '<div class="permisos">' + MODULOS.map(function (m) {
      var v = (p && p.modulos && p.modulos[m.id]) || '';
      var op = function (val, txt, det) { return '<option value="' + val + '"' + (v === val ? ' selected' : '') + '>' + txt + (det ? ' — ' + det : '') + '</option>'; };
      return '<label>' + esc(m.nombre) + '<select name="mod-' + m.id + '">' + op('', 'Sin acceso') + op('ver', 'Ver', m.ver) + op('usar', 'Usar', m.usar) + '</select></label>';
    }).join('') + '</div>';
  }
  function leerModulos(form) {
    var o = {};
    MODULOS.forEach(function (m) { var v = form.elements['mod-' + m.id].value; if (v) o[m.id] = v; });
    return o;
  }

  function editar(p) {
    var nuevo = !p, esFijo = p && fijo(p);
    var d = dialogo('<form class="form-maq"><h3>' + (nuevo ? 'Nuevo usuario' : 'Usuario ' + esc(p.usuario)) + '</h3>' +
      (nuevo ? '<label>Usuario * <small>(para entrar; sin espacios, ej. jlopez)</small><input name="usuario" required autocomplete="off" autocapitalize="none" spellcheck="false" pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}"></label>' : '') +
      '<label>Nombre completo<input name="nombre" value="' + esc(p ? p.nombre || '' : '') + '" autocomplete="off"></label>' +
      (nuevo ? '<label>Contraseña * <small>(mínimo 6 caracteres)</small><input name="clave" type="text" required minlength="6" autocomplete="new-password" autocapitalize="none" spellcheck="false"></label>' : '') +
      '<label class="chk"><input type="checkbox" name="es_admin"' + (p && (p.es_admin || esFijo) ? ' checked' : '') + (esFijo ? ' disabled' : '') + '> Administrador (todos los módulos y gestionar usuarios)</label>' +
      '<h4>Módulos</h4>' + selectorModulos(p) +
      (!nuevo ? '<div class="acciones acciones-izq"><button type="button" class="btn" data-a="clave">Cambiar contraseña</button>' +
        (esFijo ? '' : '<button type="button" class="btn ' + (p.activo ? 'btn-peligro' : '') + '" data-a="activar">' + (p.activo ? 'Desactivar' : 'Reactivar') + '</button>') + '</div>' : '') +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="submit" class="btn btn-prim">' + (nuevo ? 'Crear usuario' : 'Guardar') + '</button><button type="button" class="btn" data-a="cerrar">Cancelar</button></div></form>');
    var f = d.querySelector('form'), al = d.querySelector('.alerta');
    var adminChk = f.elements.es_admin, sels = f.querySelectorAll('.permisos select');
    function bloquear() { sels.forEach(function (s) { s.disabled = adminChk.checked; }); }
    adminChk.onchange = bloquear; bloquear();
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    function error(e) { al.hidden = false; al.textContent = msgError(e); }

    if (!nuevo) {
      d.querySelector('[data-a="clave"]').onclick = function () { d.close(); cambiarClave(p); };
      var bAct = d.querySelector('[data-a="activar"]');
      if (bAct) bAct.onclick = async function () {
        if (p.activo && !confirm('¿Desactivar a ' + p.usuario + '? Ya no podrá iniciar sesión ni ver datos. Se puede reactivar después.')) return;
        bAct.disabled = true;
        try {
          var r = await Nube.funcion('usuarios', { accion: 'activar', id: p.id, activo: !p.activo });
          actualizarFila(r.perfil); d.close(); toast('Usuario ' + p.usuario + (r.perfil.activo ? ' reactivado.' : ' desactivado.'), 'ok');
        } catch (e) { error(e); bAct.disabled = false; }
      };
    }

    f.onsubmit = async function (ev) {
      ev.preventDefault();
      var b = f.querySelector('[type="submit"]'); b.disabled = true; al.hidden = true;
      var datos = { nombre: f.elements.nombre.value.trim() || null, es_admin: esFijo || adminChk.checked, modulos: leerModulos(f) };
      try {
        if (nuevo) {
          var usuario = f.elements.usuario.value.trim().toLowerCase();
          var r = await Nube.funcion('usuarios', Object.assign({ accion: 'crear', usuario: usuario, clave: f.elements.clave.value }, datos));
          lista.push(r.perfil); lista.sort(function (a, c) { return a.usuario.localeCompare(c.usuario); });
          d.close(); pintar();
          mostrarAcceso(usuario, f.elements.clave.value);
        } else {
          var filas = await Nube.api('PATCH', '/rest/v1/perfiles?id=eq.' + encodeURIComponent(p.id), datos, { Prefer: 'return=representation' });
          if (!filas || !filas[0]) throw new Error('No se pudo guardar (solo administrador).');
          actualizarFila(filas[0]); d.close(); toast('Permisos de ' + p.usuario + ' guardados.', 'ok');
          if (String(p.email).toLowerCase() === Nube.email().toLowerCase()) Nube.cargarPerfil().catch(function () {});
        }
      } catch (e) { error(e); b.disabled = false; }
    };
  }

  function actualizarFila(fila) {
    var i = lista.findIndex(function (x) { return x.id === fila.id; });
    if (i >= 0) lista[i] = fila; else lista.push(fila);
    pintar();
  }

  function mostrarAcceso(usuario, clave) {
    var url = location.href.split('#')[0];
    var d = dialogo('<h3>Usuario creado</h3><p>Entrégale estos datos a la persona:</p>' +
      '<table class="tabla-ficha"><tr><th>Dirección</th><td>' + esc(url) + '</td></tr>' +
      '<tr><th>Usuario</th><td><b>' + esc(usuario) + '</b></td></tr><tr><th>Contraseña</th><td><b>' + esc(clave) + '</b></td></tr></table>' +
      '<p class="nota">En el celular: abrir la dirección → Iniciar sesión → usuario y contraseña. Recomiéndale “Agregar a pantalla de inicio”.</p>' +
      '<label>Correo de la persona <small>(opcional, se puede escribir en Outlook)</small><input name="para" type="email" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="nombre@pinehurstmfg.com"></label>' +
      '<p class="alerta" hidden></p>' +
      '<div class="acciones"><button type="button" class="btn btn-prim" data-a="correo">✉ Enviar por correo</button><button type="button" class="btn" data-a="copiar">Copiar</button><button type="button" class="btn" data-a="cerrar">Listo</button></div>');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    d.querySelector('[data-a="copiar"]').onclick = function () {
      var t = 'Pinehurst Maquinaria\n' + url + '\nUsuario: ' + usuario + '\nContraseña: ' + clave;
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('Copiado.', 'ok'); });
    };
    d.querySelector('[data-a="correo"]').onclick = function () {
      var para = d.querySelector('[name="para"]').value.trim(), al = d.querySelector('.alerta');
      if (para && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(para)) { al.hidden = false; al.textContent = 'El correo no es válido.'; return; }
      al.hidden = true;
      location.href = Usuarios.enlaceCorreo(para, url, usuario, clave);
    };
  }

  function cambiarClave(p) {
    var d = dialogo('<form><h3>Contraseña de ' + esc(p.usuario) + '</h3>' +
      '<label>Nueva contraseña <small>(mínimo 6)</small><input name="clave" type="text" required minlength="6" autocomplete="new-password" autocapitalize="none" spellcheck="false"></label>' +
      '<p class="alerta" hidden></p><div class="acciones"><button type="submit" class="btn btn-prim">Cambiar</button><button type="button" class="btn" data-a="cerrar">Cancelar</button></div></form>');
    var f = d.querySelector('form');
    d.querySelector('[data-a="cerrar"]').onclick = function () { d.close(); };
    f.onsubmit = async function (ev) {
      ev.preventDefault();
      var b = f.querySelector('[type="submit"]'); b.disabled = true;
      try {
        await Nube.funcion('usuarios', { accion: 'clave', id: p.id, clave: f.elements.clave.value });
        d.close(); mostrarAcceso(p.usuario, f.elements.clave.value);
      } catch (e) { var al = f.querySelector('.alerta'); al.hidden = false; al.textContent = msgError(e); b.disabled = false; }
    };
  }

  // Correo de acceso: abre Outlook (o el programa de correo) con el mensaje escrito; el administrador lo envía.
  function enlaceCorreo(para, url, usuario, clave) {
    var asunto = 'Acceso a Pinehurst Maquinaria';
    var cuerpo = 'Hola,\n\nYa tienes acceso a la app Pinehurst Maquinaria.\n\n' +
      'Dirección: ' + url + '\nUsuario: ' + usuario + '\nContraseña: ' + clave + '\n\n' +
      'Cómo entrar desde el celular:\n1. Abre la dirección en el navegador.\n2. Toca Iniciar sesión y escribe tu usuario y contraseña.\n' +
      '3. Instálala: toca el botón Instalar en la pantalla de inicio de la app (Android: menú ⋮ → Instalar aplicación; iPhone en Safari: Compartir → Agregar a inicio). Desde entonces ábrela con el ícono Maquinaria.\n\n' +
      'No compartas tu contraseña.';
    return 'mailto:' + encodeURIComponent(para || '').replace(/%40/g, '@') +
      '?subject=' + encodeURIComponent(asunto) + '&body=' + encodeURIComponent(cuerpo);
  }

  root.Usuarios = { montar: function (el) { cont = el; pintar(); if (Nube.esAdmin()) cargar(); }, MODULOS: MODULOS, enlaceCorreo: enlaceCorreo };
})(self);
