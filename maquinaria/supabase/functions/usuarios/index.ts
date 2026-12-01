// Supabase Edge Function "usuarios" — Pinehurst Maquinaria
// Solo administradores. Acciones:
//   { accion: "crear", usuario, nombre, clave, es_admin, modulos }
//   { accion: "clave", id, clave }
//   { accion: "activar", id, activo }
// La clave service_role solo existe dentro de esta función (variable de entorno de Supabase); nunca va en la app.
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMINIO = "pinehurstmfg.com";
const ADMINS_FIJOS = ["irivera@pinehurstmfg.com"];
const MODULOS = ["transfer", "inventario", "pit", "ajustes"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const responder = (status: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

function limpiarModulos(m: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (m && typeof m === "object") {
    for (const k of MODULOS) {
      const v = (m as Record<string, unknown>)[k];
      if (v === "ver" || v === "usar") out[k] = v;
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    // Clave secreta: la clásica (service_role) o la nueva (sb_secret_…), según cómo esté configurado el proyecto
    let service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!service) { try { service = (JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}") as Record<string, string>).default || ""; } catch (_) { /* sin clave */ } }
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1) ¿Quién llama? (se valida el token de la sesión)
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return responder(401, { error: "Inicia sesión." });
    const { data: quien, error: eQuien } = await admin.auth.getUser(token);
    if (eQuien || !quien?.user) return responder(401, { error: "La sesión no es válida. Inicia sesión de nuevo." });
    const correo = (quien.user.email || "").toLowerCase();
    const { data: perfil } = await admin.from("perfiles").select("es_admin, activo").eq("id", quien.user.id).maybeSingle();
    const esAdmin = ADMINS_FIJOS.includes(correo) || (!!perfil && perfil.es_admin && perfil.activo);
    if (!esAdmin) return responder(403, { error: "Solo el administrador puede gestionar usuarios." });

    const b = await req.json().catch(() => ({}));

    // 2) Crear usuario (cuenta + perfil)
    if (b.accion === "crear") {
      const usuario = String(b.usuario || "").trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(usuario)) {
        return responder(400, { error: "Usuario no válido: 3 a 40 letras minúsculas, números, punto, guion o guion bajo, sin espacios." });
      }
      const clave = String(b.clave || "");
      if (clave.length < 6) return responder(400, { error: "La contraseña debe tener al menos 6 caracteres." });
      const email = usuario + "@" + DOMINIO;
      const { data: creado, error: eCrear } = await admin.auth.admin.createUser({
        email, password: clave, email_confirm: true, user_metadata: { usuario, nombre: b.nombre || null },
      });
      if (eCrear || !creado?.user) {
        const ya = /already|registered|exists/i.test(eCrear?.message || "");
        return responder(400, { error: ya ? "El usuario \"" + usuario + "\" ya existe." : "No se pudo crear: " + eCrear?.message });
      }
      const nuevo = {
        id: creado.user.id, usuario, email, nombre: String(b.nombre || "").trim() || null,
        es_admin: !!b.es_admin, activo: true, modulos: limpiarModulos(b.modulos),
      };
      const { data: fila, error: ePerfil } = await admin.from("perfiles").insert(nuevo).select().single();
      if (ePerfil) {
        await admin.auth.admin.deleteUser(creado.user.id); // no dejar cuentas sin perfil
        return responder(400, { error: "No se pudo guardar el perfil: " + ePerfil.message });
      }
      return responder(200, { perfil: fila });
    }

    // 3) Cambiar contraseña
    if (b.accion === "clave") {
      const clave = String(b.clave || "");
      if (!b.id) return responder(400, { error: "Falta el usuario." });
      if (clave.length < 6) return responder(400, { error: "La contraseña debe tener al menos 6 caracteres." });
      const { error } = await admin.auth.admin.updateUserById(String(b.id), { password: clave });
      if (error) return responder(400, { error: "No se pudo cambiar la contraseña: " + error.message });
      return responder(200, { ok: true });
    }

    // 4) Activar / desactivar (desactivado = no puede iniciar sesión ni ver nada)
    if (b.accion === "activar") {
      if (!b.id) return responder(400, { error: "Falta el usuario." });
      if (String(b.id) === quien.user.id && !b.activo) return responder(400, { error: "No puedes desactivar tu propio usuario." });
      const { error } = await admin.auth.admin.updateUserById(String(b.id), { ban_duration: b.activo ? "none" : "876000h" });
      if (error) return responder(400, { error: "No se pudo cambiar el estado: " + error.message });
      const { data: fila, error: e2 } = await admin.from("perfiles").update({ activo: !!b.activo }).eq("id", String(b.id)).select().single();
      if (e2) return responder(400, { error: e2.message });
      return responder(200, { perfil: fila });
    }

    return responder(400, { error: "Acción no reconocida." });
  } catch (e) {
    return responder(500, { error: String((e as Error)?.message || e) });
  }
});
