/**
 * Llamadas a la API de la app desde el navegador, con errores que siempre
 * dicen qué pasó y qué hacer (sesión vencida, sin conexión, archivo muy grande,
 * tardó demasiado), y reintento automático si se cortó la conexión.
 */
export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
  /** La sesión venció: hay que volver a ingresar. */
  get session() { return this.status === 401; }
  /** Vale la pena reintentar tal cual (corte de red, servidor ocupado). */
  get retryable() { return this.status === 0 || this.status === 429 || this.status >= 502; }
}

function statusMessage(status: number): string {
  if (status === 401) return "Tu sesión venció. Volvé a ingresar.";
  if (status === 413) return "El archivo es demasiado grande para enviarlo.";
  if (status === 429) return "Hay muchos pedidos al mismo tiempo. Probá de nuevo en un momento.";
  if (status === 504 || status === 408) return "Tardó demasiado en responder. Probá de nuevo; si es un PDF muy largo, subilo por partes.";
  if (status >= 500) return "El servidor tuvo un problema. Probá de nuevo en un momento.";
  return "No se pudo completar el pedido.";
}

export async function api<T>(url: string, init: RequestInit & { retries?: number; timeoutMs?: number } = {}): Promise<T> {
  const { retries = 1, timeoutMs = 150_000, ...req } = init;
  let last: ApiError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1200 * attempt));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    req.signal?.addEventListener("abort", onAbort);
    try {
      const res = await fetch(url, { ...req, signal: ctrl.signal });
      const text = await res.text();
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* respuesta que no es JSON (ej. error de la plataforma) */ }
      if (res.ok && json != null) return json as T;
      const body = json as { error?: string; code?: string } | null;
      last = new ApiError(body?.error || statusMessage(res.status), res.ok ? 500 : res.status, body?.code);
    } catch (e) {
      if (req.signal?.aborted) throw new ApiError("Cancelado.", -1);
      const timedOut = ctrl.signal.aborted;
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      last = new ApiError(timedOut ? statusMessage(504) : offline ? "No hay conexión a internet. Revisala y probá de nuevo." : "Se cortó la conexión. Probá de nuevo.", timedOut ? 504 : 0);
      void e;
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", onAbort);
    }
    if (!last.retryable || last.status === 504) break;
  }
  throw last!;
}

/** Lleva a ingresar y vuelve después a la pantalla actual. */
export function goToLogin() {
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?aviso=sesion&next=${encodeURIComponent(next)}`);
}
