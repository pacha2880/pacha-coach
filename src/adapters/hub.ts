/**
 * pacha-hub: la única puerta a Telegram. pacha-coach nunca ve un id de Telegram, solo
 * direcciones opacas que da el hub. Contrato previsto (parte A del hub, todavía sin hacer):
 *   Enviar:  POST {HUB}/send  ·  Authorization: Bearer <HUB_API_KEY>  ·  {"para": "<direccion>", "texto": "..."}
 *   Recibir: el hub hace POST al callback con x-pacha-timestamp (segundos) y
 *            x-pacha-signature: sha256=<HMAC-SHA256 hex de "{timestamp}.{body}">
 */
export interface Hub {
  send(para: string, texto: string): Promise<void>;
}

export function httpHub(baseUrl: string, apiKey: string, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Hub {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return {
    async send(para, texto) {
      const res = await f(`${baseUrl}/send`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ para, texto }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      });
      if (!res.ok) throw new Error(`hub /send ${res.status}`);
    },
  };
}

/** Hub falso para tests y para correr sin la parte A: guarda lo que se mandó. */
export function mockHub(): Hub & { sent: { para: string; texto: string }[] } {
  const sent: { para: string; texto: string }[] = [];
  return {
    sent,
    async send(para, texto) {
      sent.push({ para, texto });
    },
  };
}

/** Lo que el hub manda al callback cuando alguien escribe al bot. */
export type HubUpdate = {
  bot: string;
  update_id: number;
  remitente: string;
  chat: string;
  chat_tipo: "private" | "group";
  nombre: string;
  texto: string;
};

export const MAX_SKEW_S = 5 * 60;

async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Firma como lo hace el hub. Exportada para los tests. */
export async function firmar(secret: string, timestamp: string, body: string): Promise<string> {
  return `sha256=${await hmacHex(secret, `${timestamp}.${body}`)}`;
}

/** Verifica firma y antigüedad (máx. 5 min). Devuelve el body si es válido. */
export async function verificarCallback(
  request: Request,
  secret: string,
  nowS = Math.floor(Date.now() / 1000),
): Promise<{ ok: true; body: string } | { ok: false; motivo: string }> {
  const ts = request.headers.get("x-pacha-timestamp") ?? "";
  const sig = request.headers.get("x-pacha-signature") ?? "";
  if (!/^\d+$/.test(ts)) return { ok: false, motivo: "sin timestamp" };
  if (Math.abs(nowS - Number(ts)) > MAX_SKEW_S) return { ok: false, motivo: "timestamp viejo" };
  const body = await request.text();
  if (!iguales(sig, await firmar(secret, ts, body))) return { ok: false, motivo: "firma inválida" };
  return { ok: true, body };
}
