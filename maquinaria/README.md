# Pinehurst Maquinaria — v1.0.0

Una sola app con pantalla de inicio y 4 módulos independientes:

| # | Módulo | Estado | Dónde vive |
|---|---|---|---|
| 1 | **Transfer** | Funcionando (sin cambios) | `../medicion-transfer/` — se abre tal como está |
| 2 | **Inventario de máquinas** | **Nuevo** | `js/inventario.js` · tablas `maquinas`, `maquinas_historial` |
| 3 | Auditoría de máquinas PIT (relevo) | En construcción | — |
| 4 | Auditoría de ajustes de maquinaria | En construcción | — |

Dirección: `https://ar15011654.github.io/pinehurst-dashboard/maquinaria/`

- **Una sola sesión**: usa la misma sesión de Supabase que Transfer (`transfer.sesion.v1`). Si el usuario ya entró en Transfer, aquí ya está dentro, y al revés.
- **Misma base de datos** (proyecto `xxmrenlyddjooifahhli`). Cada módulo tiene sus propias tablas y su script SQL en `supabase/`.
- Reutiliza de Transfer el logo, los íconos y el lector QR (`jsQR.js`), sin copiarlos.

## Estructura

```
maquinaria/
├── index.html              ← pantalla de inicio + vistas de los módulos
├── manifest.webmanifest    ← instalación en el celular ("Maquinaria")
├── sw.js                   ← funcionamiento sin conexión (VERSION)
├── css/app.css
├── js/
│   ├── config.js           ← Supabase (URL + clave publishable), administradores
│   ├── nube.js             ← sesión compartida y acceso a Supabase
│   ├── app.js              ← inicio, navegación, inicio de sesión
│   ├── qr.js               ← cámara + normalización de QR/serie
│   ├── xlsx-leer.js        ← lee el Excel de inventario en el teléfono
│   └── inventario.js       ← Módulo 2
└── supabase/
    └── 01-inventario.sql   ← tablas del Módulo 2
```

## Módulo 2 — Inventario de máquinas

**Todos los usuarios con sesión:** lista de todas las máquinas (no solo Heat Transfer), búsqueda por serie (`ph 59` = `PH59`), QR, Asset ID, línea, fabricante o modelo; filtros por tipo, estado, línea y "solo relevo"; **Escanear QR** abre directamente la ficha; ficha con historial de cambios; exportar CSV. Sin conexión muestra la última copia descargada.

**Administrador (`irivera@pinehurstmfg.com`):**
- **+ Nueva** y **Editar**: serie, tipo, fabricante, modelo, grupo, línea, estación, Asset ID, QR, estado (ACTIVO, INACTIVO, REPARACION, BAJA), **máquina de relevo (PIT)** y notas.
- **Importar Excel**: elige `INVENTARIO MAQUINAS.xlsx`; lee la pestaña **MAQUINAS**, muestra cuántas son nuevas, cuántas cambian y cuáles no, y pide confirmación. Empareja por Asset ID, luego QR y luego serie + tipo, así que **reimportar no duplica**. Las columnas desconocidas se guardan como datos adicionales. **Nada se borra.**
- No existe "eliminar": para retirar una máquina se pone estado **BAJA**.

**Seguridad (RLS):** leer = cualquier usuario con sesión; agregar o editar = solo `es_admin()`; borrar = nadie; anónimo = sin acceso. El historial lo escribe la base de datos (trigger) y nadie lo puede editar.

## Publicar (una sola vez para esta versión)

1. **Supabase → SQL Editor → New query**: pega todo `supabase/01-inventario.sql` → **Run** → *Success*. No toca las tablas de Transfer y se puede volver a ejecutar sin perder datos.
2. **GitHub**: abre `https://github.com/AR15011654/pinehurst-dashboard/upload/main`, arrastra la **carpeta completa `maquinaria`** → **Commit changes**.
3. Abre `https://ar15011654.github.io/pinehurst-dashboard/maquinaria/` con la cuenta de administrador → **Inventario → Importar Excel** → elige `INVENTARIO MAQUINAS.xlsx` → **Importar**.
4. En los teléfonos: abre la dirección y usa **Agregar a pantalla de inicio**. El ícono se llamará **Maquinaria**.

> En cada actualización futura, aumenta `VERSION` en `sw.js` y en `js/app.js`.

## Pruebas realizadas

- Prueba en navegador con Supabase simulado: 32 de 32 correctas. Cubre inicio de sesión compartido, importación del Excel, reimportación sin duplicados, búsqueda por QR y serie, edición con historial, permisos de usuario general y modo sin conexión.
- Script SQL ejecutado 2 veces en PostgreSQL 16: altas, cambios, historial, intento de cambiar `creado` (ignorado), usuario general sin permiso de editar, nadie puede borrar, anónimo sin acceso.

## Próximos módulos

- **3 · Auditoría PIT (máquinas de relevo):** ya se pueden marcar en el inventario las máquinas de relevo.
- **4 · Auditoría de ajustes.**
