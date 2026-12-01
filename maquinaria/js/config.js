/*
 * config.js — Conexión con Supabase (la misma base de datos de Medición Transfer).
 * Solo la URL y la clave anon/publishable (públicas por diseño). NUNCA la clave service_role/secret.
 */
self.PINEHURST_CONFIG = {
  supabaseUrl: 'https://xxmrenlyddjooifahhli.supabase.co',
  supabaseAnonKey: 'sb_publishable_3EkWsnZiRl-MUoUR0T_TWQ_5Re1IYKr',
  usuarioGeneral: 'planta.transfer@pinehurstmfg.com',
  // Los usuarios entran con un nombre corto (jlopez); la app le agrega este dominio.
  dominioUsuarios: 'pinehurstmfg.com',
  // Deben coincidir con la función public.es_admin() de Supabase.
  administradores: ['irivera@pinehurstmfg.com'],
  // Ruta de la app Transfer (se abre tal como está).
  rutaTransfer: '../medicion-transfer/'
};
