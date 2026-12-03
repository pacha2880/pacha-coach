import type { Item } from "../core/types";

export type ListData = { items: Item[]; solved: string[] };

/** Fuente de listas. Hoy solo contest-generator; otra fuente (AtCoder…) sería otro adaptador. */
export interface ListSource {
  fetchList(token: string): Promise<ListData>;
}

export type ContestGeneratorOptions = {
  fetch?: typeof fetch;
  /** Render free tarda de 30 a 60 s en despertar. */
  timeoutMs?: number;
  /** Esperas entre reintentos; su largo es el número de reintentos. */
  backoffMs?: number[];
  sleep?: (ms: number) => Promise<void>;
};

/** Lee contest-generator solo por su API pública. Primero `refresh`; si falla, la copia guardada. */
export function contestGeneratorSource(baseUrl: string, opts: ContestGeneratorOptions = {}): ListSource {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const backoff = opts.backoffMs ?? [10_000, 30_000];
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function once(url: string, method: "GET" | "POST"): Promise<ListData> {
    const res = await f(url, { method, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`${method} ${url.replace(/\/api\/public\/[^/]+/, "/api/public/…")} → ${res.status}`);
    return parseList(await res.json());
  }

  async function withRetries(url: string, method: "GET" | "POST"): Promise<ListData> {
    let last: unknown;
    for (let i = 0; i <= backoff.length; i++) {
      try {
        return await once(url, method);
      } catch (e) {
        last = e;
        if (i < backoff.length) await sleep(backoff[i]);
      }
    }
    throw last;
  }

  return {
    async fetchList(token) {
      const base = `${baseUrl}/api/public/${encodeURIComponent(token)}`;
      try {
        return await withRetries(`${base}/refresh`, "POST");
      } catch {
        // Si refresh no anda (p. ej. Codeforces caído), la copia guardada sigue sirviendo.
        return await once(base, "GET");
      }
    },
  };
}

/** Forma real (29 nov): { items: [{ key, label, name, url, touched? }] }. `touched: true` = resuelto. */
export function parseList(json: unknown): ListData {
  const items = (json as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error("respuesta sin items");
  const out: Item[] = [];
  const solved: string[] = [];
  for (const raw of items) {
    const it = raw as Record<string, unknown>;
    if (typeof it.key !== "string") throw new Error("ítem sin key");
    out.push({ key: it.key, label: String(it.label ?? ""), name: String(it.name ?? it.key), url: String(it.url ?? "") });
    if (it.touched === true) solved.push(it.key);
  }
  return { items: out, solved };
}
