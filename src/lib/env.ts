/** Variables de entorno. Las NEXT_PUBLIC_ son públicas por diseño. */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
