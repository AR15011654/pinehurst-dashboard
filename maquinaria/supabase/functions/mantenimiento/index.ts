// Supabase Edge Function "mantenimiento" — Pinehurst Maquinaria (proyecto Maquinaria)
// Devuelve la fecha del último mantenimiento de las máquinas, consultando el sistema de
// mantenimiento (proyecto Supabase mantenimiento-pinehurst) con una clave secreta guardada como
// secreto de esta función. El navegador nunca ve esa clave. Solo lectura.
//
// Secretos (Edge Functions → Secrets del proyecto Maquinaria):
//   MANTENIMIENTO_SECRET_KEY  (obligatorio) clave secreta (sb_secret_… o service_role) de mantenimiento-pinehurst
//   MANTENIMIENTO_URL         (opcional)    por defecto https://wgvroohznlwopbqxclcm.supabase.co
//
// Cuerpo: { maquinas: [{ id, asset, qr, serie }, ...] }   (máximo 500 por llamada)
// Respuesta: { resultados: [{ id, ultimo_mantenimiento_en, proximo_mantenimiento, frecuencia, coincide_por }], consultado_en }
import { createClient } from "npm:@supabase/supabase-js@2";

const ADMINS_FIJOS = ["irivera@pinehurstmfg.com"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const responder = (status: number, cuerpo: unknown) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return responder(405, { error: "Método no permitido." });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    let service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!service) { try { service = (JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}") as Record<string, string>).default || ""; } catch (_) { /* sin clave */ } }
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

    // 1) Solo usuarios con sesión y acceso al Inventario (ver o usar)
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return responder(401, { error: "Inicia sesión." });
    const { data: quien, error: eQuien } = await admin.auth.getUser(token);
    if (eQuien || !quien?.user) return responder(401, { error: "La sesión no es válida. Inicia sesión de nuevo." });
    const correo = (quien.user.email || "").toLowerCase();
    const { data: perfil } = await admin.from("perfiles").select("es_admin, activo, modulos").eq("id", quien.user.id).maybeSingle();
    const permitido = ADMINS_FIJOS.includes(correo) ||
      (!!perfil && perfil.activo && (perfil.es_admin || ["ver", "usar"].includes((perfil.modulos || {}).inventario)));
    if (!permitido) return responder(403, { error: "Tu usuario no tiene acceso al inventario." });

    // 2) Configuración de la conexión con el sistema de mantenimiento
    const mantUrl = (Deno.env.get("MANTENIMIENTO_URL") || "https://wgvroohznlwopbqxclcm.supabase.co").replace(/\/+$/, "");
    const mantClave = Deno.env.get("MANTENIMIENTO_SECRET_KEY") || "";
    if (!mantClave) {
      return responder(503, { error: "Falta configurar la conexión con el sistema de mantenimiento (secreto MANTENIMIENTO_SECRET_KEY).", codigo: "sin-configurar" });
    }

    // 3) Validar la lista de máquinas
    const b = await req.json().catch(() => ({}));
    const lista = Array.isArray(b?.maquinas) ? b.maquinas.slice(0, 500) : [];
    const maquinas = lista.map((m: Record<string, unknown>) => ({
      id: texto(m?.id, 64), asset: texto(m?.asset, 120), qr: texto(m?.qr, 120), serie: texto(m?.serie, 80),
    })).filter((m: { id: string; asset: string; qr: string; serie: string }) => m.id && (m.asset || m.qr || m.serie));
    if (!maquinas.length) return responder(200, { resultados: [], consultado_en: new Date().toISOString() });

    // 4) Consulta de solo lectura en mantenimiento-pinehurst
    const cab: Record<string, string> = { apikey: mantClave, "Content-Type": "application/json" };
    if (!mantClave.startsWith("sb_")) cab.Authorization = "Bearer " + mantClave; // clave clásica (JWT)
    const r = await fetch(mantUrl + "/rest/v1/rpc/ultimos_mantenimientos_maquinaria", {
      method: "POST", headers: cab, body: JSON.stringify({ p_maquinas: maquinas }),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      const falta = r.status === 404 || /could not find|does not exist/i.test(t);
      return responder(502, {
        error: falta ? "El sistema de mantenimiento no tiene la consulta instalada (supabase/mantenimiento/01-consulta-maquinaria.sql)."
          : "El sistema de mantenimiento respondió con error " + r.status + ".",
        codigo: falta ? "sin-consulta" : "error-mantenimiento",
      });
    }
    const filas = await r.json();
    return responder(200, {
      resultados: (filas || []).map((f: Record<string, unknown>) => ({
        id: f.id, ultimo_mantenimiento_en: f.ultimo_mantenimiento_en, proximo_mantenimiento: f.proximo_mantenimiento,
        frecuencia: f.frecuencia, coincide_por: f.coincide_por,
      })),
      consultado_en: new Date().toISOString(),
    });
  } catch (e) {
    return responder(500, { error: String((e as Error)?.message || e) });
  }
});
