/**
 * Utilidades de los scripts de consola: D1 de pacha-coach (remoto por defecto), .dev.vars y el CLI del hub.
 * Todo pasa por wrangler, así que hace falta `npx wrangler login` en la cuenta de Cloudflare.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Comilla simple de SQL. */
export const q = (v: unknown): string => (v === null || v === undefined ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);

/** Ejecuta SQL en la D1 `pacha-coach` (remota, o local con `local = true`) y devuelve las filas. */
export function d1<T = Record<string, unknown>>(sql: string, local = false): { results: T[]; changes: number } {
  const wrangler = join(RAIZ, "node_modules/wrangler/bin/wrangler.js");
  // node + el bin de wrangler directo (sin shell), para que el SQL no se parta en Windows.
  const out = execFileSync(
    process.execPath,
    [wrangler, "d1", "execute", "pacha-coach", local ? "--local" : "--remote", "--json", "--command", sql],
    { cwd: RAIZ, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const res = JSON.parse(out) as { results: T[]; meta?: { changes?: number } }[];
  return { results: res.at(-1)?.results ?? [], changes: res.at(-1)?.meta?.changes ?? 0 };
}

/** Un valor de `.dev.vars` (o de la variable de entorno del mismo nombre). No lo imprime. */
export function devVar(nombre: string): string | undefined {
  if (process.env[nombre]) return process.env[nombre];
  const f = join(RAIZ, ".dev.vars");
  if (!existsSync(f)) return undefined;
  const line = readFileSync(f, "utf8").split(/\r?\n/).find((l) => l.startsWith(`${nombre}=`));
  return line?.slice(nombre.length + 1).trim().replace(/^"|"$/g, "") || undefined;
}

/**
 * Pide al hub la dirección opaca (ct_…) del chat privado de un id de Telegram, para el cliente pacha-coach.
 * Usa el CLI del hub (`npm run contact`), que vive en PACHA_HUB_DIR (por defecto ../pacha-hub).
 * La dirección es estable: pedirla dos veces da la misma.
 */
export function direccionHub(telegramId: number, local = false): string {
  const hub = resolve(process.env.PACHA_HUB_DIR ?? join(RAIZ, "../pacha-hub"));
  const cli = join(hub, "scripts/client.mjs");
  if (!existsSync(cli)) throw new Error(`no encuentro el CLI del hub en ${cli} (define PACHA_HUB_DIR)`);
  const args = [cli, "contact", "pacha-coach", "--chat", String(telegramId), "--tipo", "private"];
  if (local) args.push("--local");
  const out = execFileSync(process.execPath, args, { cwd: hub, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const ct = out.trim().split(/\r?\n/).at(-1) ?? "";
  if (!/^ct_[0-9a-f]{24}$/.test(ct)) throw new Error("el hub no devolvió una dirección ct_…");
  return ct;
}
