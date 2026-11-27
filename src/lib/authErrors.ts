/** Mensajes de error del ingreso, en español y diciendo qué hacer. */
export function authError(e: { message?: string; code?: string; status?: number } | null | undefined): string {
  const code = e?.code ?? "";
  const msg = (e?.message ?? "").toLowerCase();
  const has = (...w: string[]) => w.some((x) => code === x || msg.includes(x));
  if (has("invalid_credentials", "invalid login credentials")) return "Email o contraseña incorrectos. Revisalos o tocá “¿Olvidaste tu contraseña?”.";
  if (has("email_not_confirmed", "email not confirmed")) return "Todavía no confirmaste tu email. Abrí el mensaje que te mandamos o pedí que te lo reenviemos.";
  if (has("user_already_exists", "already registered")) return "Ya hay una cuenta con ese email. Ingresá o recuperá la contraseña.";
  if (has("weak_password", "password should be")) return "La contraseña es muy débil: usá al menos 8 caracteres.";
  if (has("same_password")) return "La contraseña nueva tiene que ser distinta de la anterior.";
  if (has("over_email_send_rate_limit", "email rate limit")) return "Se mandaron demasiados emails en poco tiempo. Esperá unos minutos y probá de nuevo.";
  if (has("over_request_rate_limit", "rate limit", "too many requests") || e?.status === 429) return "Demasiados intentos seguidos. Esperá un minuto y probá de nuevo.";
  if (has("signup_disabled", "signups not allowed")) return "El registro de cuentas nuevas está desactivado.";
  if (has("validation_failed", "invalid format", "invalid email")) return "El email no tiene un formato válido.";
  if (has("session_not_found", "auth session missing", "refresh token")) return "Tu sesión venció. Volvé a ingresar.";
  if (has("otp_expired", "expired", "invalid or has expired")) return "El link venció. Pedí uno nuevo.";
  if (has("failed to fetch", "network", "load failed")) return "No hay conexión. Revisá internet y probá de nuevo.";
  return "No se pudo completar. Probá de nuevo en un momento.";
}

/** Destino interno seguro para volver después de ingresar. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") && !next.startsWith("/registro") ? next : "/";
}
