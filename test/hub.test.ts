import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { firmar, httpHub, mockHub, verificarCallback } from "../src/adapters/hub";
import type { ListData, ListSource } from "../src/adapters/lists";
import { MAX_POR_TICK, tick } from "../src/run";

/** Mensajes del grupo (sin los privados que en ensayo también le llegan al coach). */
const grupo = (sent: { para: string; texto: string }[]) => sent.filter((s) => !s.texto.startsWith("🔒"));

const SECRET = "test-callback-secret";
const update = JSON.stringify({ bot: "coach", update_id: 1, remitente: "c7f3", chat: "c7f3", chat_tipo: "private", nombre: "Seba", texto: "/start" });

async function req(body: string, ts: number, secret = SECRET) {
  return new Request("https://coach.test/hub/callback", {
    method: "POST",
    headers: { "x-pacha-timestamp": String(ts), "x-pacha-signature": await firmar(secret, String(ts), body) },
    body,
  });
}

describe("firma del callback", () => {
  const now = 1_800_000_000;
  it("acepta una firma válida y reciente", async () => {
    expect(await verificarCallback(await req(update, now - 10), SECRET, now)).toEqual({ ok: true, body: update });
  });
  it("rechaza otra clave", async () => {
    expect(await verificarCallback(await req(update, now, "otra"), SECRET, now)).toMatchObject({ ok: false, motivo: "firma inválida" });
  });
  it("rechaza un body alterado", async () => {
    const r = await req(update, now);
    const alterado = new Request(r.url, { method: "POST", headers: r.headers, body: update.replace("/start", "/silencio") });
    expect((await verificarCallback(alterado, SECRET, now)).ok).toBe(false);
  });
  it("rechaza timestamps de más de 5 minutos", async () => {
    expect(await verificarCallback(await req(update, now - 301), SECRET, now)).toMatchObject({ ok: false, motivo: "timestamp viejo" });
    expect((await verificarCallback(await req(update, now - 299), SECRET, now)).ok).toBe(true);
  });

  it("la ruta responde 401 sin firma y 200 con firma válida", async () => {
    const call = async (r: Request) => {
      const ctx = createExecutionContext();
      const res = await worker.fetch(r, env as never);
      await waitOnExecutionContext(ctx);
      return res.status;
    };
    expect(await call(new Request("https://coach.test/hub/callback", { method: "POST", body: update }))).toBe(401);
    expect(await call(await req(update, Math.floor(Date.now() / 1000)))).toBe(200);
  });
});

describe("httpHub", () => {
  it("manda {para, texto} a /send con la API key", async () => {
    let got: any;
    const hub = httpHub("https://hub.test", "k", {
      fetch: async (url, init) => {
        got = { url: String(url), auth: new Headers(init!.headers).get("authorization"), body: JSON.parse(String(init!.body)) };
        return Response.json({ ok: true });
      },
    });
    await hub.send("c7f3", "hola");
    expect(got).toEqual({ url: "https://hub.test/send", auth: "Bearer k", body: { para: "c7f3", texto: "hola" } });
  });
});

const items = Array.from({ length: 35 }, (_, i) => ({ key: `P${i + 1}`, label: "1600", name: "", url: "" }));
const fuente = (solved: Record<string, number>): ListSource => ({
  async fetchList(token): Promise<ListData> {
    return { items, solved: items.slice(0, solved[token] ?? 0).map((i) => i.key) };
  },
});
const TOK = { a: "demoLista0000001", s: "demoLista0000002", m: "demoLista0000003" };
// 21:05 de Bolivia del 29 y del 30 de noviembre.
const D29 = new Date("2026-11-30T01:05:00Z");
const D30 = new Date("2026-12-01T01:05:00Z");

describe("tick del cron", () => {
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM sent_log; DELETE FROM snapshots; DELETE FROM people WHERE cohort_id <> 1; DELETE FROM cohorts WHERE id <> 1;");
    // La mayoría de estos tests caen en domingo: aquí la cohorte manda todos los días.
    await env.DB.exec("UPDATE cohorts SET coach_address = 'coach-addr', group_address = 'grupo-addr', modo = 'ensayo', dias_sin_envio = '' WHERE id = 1;");
  });

  it("sin mensajes el fin de semana: guarda el snapshot y el lunes cubre sábado a lunes", async () => {
    await env.DB.exec("UPDATE cohorts SET dias_sin_envio = '0,6' WHERE id = 1;");
    const hub = mockHub();
    const at = (iso: string, a: number) => tick({ db: env.DB, source: fuente({ [TOK.a]: a, [TOK.s]: 5, [TOK.m]: 2 }), writer: null, hub, now: new Date(iso) });
    await at("2026-11-28T01:05:00Z", 8); // viernes 27, 21:05 Bolivia
    expect(await at("2026-11-29T01:05:00Z", 9)).toEqual([{ cohort: "Cohorte demo", fecha: "2026-11-28", resultado: "sin_envio" }]); // sábado
    expect((await at("2026-11-30T01:05:00Z", 10))[0].resultado).toBe("sin_envio"); // domingo
    await at("2026-12-01T01:05:00Z", 11); // lunes
    expect(grupo(hub.sent)).toHaveLength(2); // viernes y lunes
    const lunes = grupo(hub.sent)[1].texto;
    expect(lunes).toContain("resumen de sábado a lunes");
    expect(lunes).toContain("✅ Andrea +3 desde el viernes");
    const snaps = await env.DB.prepare("SELECT COUNT(DISTINCT fecha) n FROM snapshots").first<any>();
    expect(snaps.n).toBe(4);
  });

  it("antes de la hora no hace nada", async () => {
    const hub = mockHub();
    expect(await tick({ db: env.DB, source: fuente({}), writer: null, hub, now: new Date("2026-11-30T00:55:00Z") })).toEqual([]);
    expect(hub.sent).toEqual([]);
  });

  it("en ensayo manda al coach, una sola vez por día, y guarda el tono", async () => {
    const hub = mockHub();
    const deps = { db: env.DB, source: fuente({ [TOK.a]: 8, [TOK.s]: 5, [TOK.m]: 2 }), writer: null, hub, now: D29 };
    expect(await tick(deps)).toEqual([{ cohort: "Cohorte demo", fecha: "2026-11-29", resultado: "enviado" }]);
    expect(await tick(deps)).toEqual([]);
    expect(grupo(hub.sent)).toHaveLength(1);
    expect(hub.sent.every((s) => s.para === "coach-addr")).toBe(true);
    // En ensayo, los 3 privados también van al coach, con el nombre delante.
    expect(hub.sent.filter((s) => s.texto.startsWith("🔒 Privado para "))).toHaveLength(3);
    // Primer día: totales sin acusar a nadie.
    expect(hub.sent[0].texto).toContain("📊 Andrea · 8/35");
    expect(hub.sent[0].texto).not.toContain("🫠");

    // Día siguiente: compara con el snapshot de ayer.
    const hub2 = mockHub();
    await tick({ ...deps, hub: hub2, source: fuente({ [TOK.a]: 9, [TOK.s]: 5, [TOK.m]: 2 }), now: D30 });
    expect(hub2.sent[0].texto).toContain("✅ Andrea +1 · P9 (1600)");
    const log = await env.DB.prepare("SELECT fecha, estado, tono, fuente FROM sent_log ORDER BY fecha").all();
    expect(log.results).toEqual([
      { fecha: "2026-11-29", estado: "enviado", tono: "motivador", fuente: "banco" },
      { fecha: "2026-11-30", estado: "enviado", tono: "competitivo", fuente: "banco" },
    ]);
  });

  it("en modo activo manda al grupo", async () => {
    await env.DB.exec("UPDATE cohorts SET modo = 'activo' WHERE id = 1;");
    const hub = mockHub();
    await tick({ db: env.DB, source: fuente({}), writer: null, hub, now: D29 });
    expect(hub.sent[0].para).toBe("grupo-addr");
  });

  it("en activo, el privado va solo a quien abrió el chat con el bot y no hizo /silencio", async () => {
    await env.DB.exec("UPDATE cohorts SET modo = 'activo' WHERE id = 1; UPDATE people SET address = 'ct_' || lower(name), inicio_privado = NULL, silenciado = 0;");
    await env.DB.exec("UPDATE people SET inicio_privado = datetime('now') WHERE name IN ('Andrea', 'Salomon'); UPDATE people SET silenciado = 1 WHERE name = 'Salomon';");
    const hub = mockHub();
    await tick({ db: env.DB, source: fuente({ [TOK.a]: 8, [TOK.s]: 5, [TOK.m]: 2 }), writer: null, hub, now: D29 });
    expect(hub.sent.map((s) => s.para)).toEqual(["grupo-addr", "ct_andrea"]);
    expect(hub.sent[1].texto).toContain("📬 Arrancamos: llevas 8/35.");
    expect(hub.sent[1].texto).toContain("👉 Mañana: P9");
    expect(hub.sent[1].texto).toContain("/silencio");
    await env.DB.exec("UPDATE people SET address = NULL, inicio_privado = NULL, silenciado = 0;");
  });

  it("si alguien termina la lista, avisa al coach", async () => {
    const hub = mockHub();
    await tick({ db: env.DB, source: fuente({ [TOK.a]: 34 }), writer: null, hub, now: D29 });
    await tick({ db: env.DB, source: fuente({ [TOK.a]: 35 }), writer: null, hub, now: D30 });
    expect(hub.sent.some((s) => s.texto.startsWith("🏁 Andrea terminó la lista (35/35)"))).toBe(true);
    expect(hub.sent.some((s) => s.texto.includes("¡Terminaste la lista!"))).toBe(true);
  });

  it("cohorte sin grupo (alumno individual): solo el privado, sin mensaje grupal ni LLM", async () => {
    await env.DB.exec("UPDATE cohorts SET modo = 'activo', group_address = NULL WHERE id = 1; UPDATE people SET address = 'ct_' || lower(name), inicio_privado = datetime('now'), silenciado = 0 WHERE name = 'Andrea';");
    const hub = mockHub();
    const writer = { write: async () => Promise.reject(new Error("no debería llamarse")) };
    expect((await tick({ db: env.DB, source: fuente({ [TOK.a]: 8 }), writer, hub, now: D29 }))[0].resultado).toBe("enviado");
    expect(hub.sent.map((s) => s.para)).toEqual(["ct_andrea"]);
    expect(await env.DB.prepare("SELECT estado, motivo FROM sent_log").first()).toEqual({ estado: "enviado", motivo: "sin grupo: 1 privado(s)" });
    await env.DB.exec("UPDATE people SET address = NULL, inicio_privado = NULL;");
  });

  it("si el hub falla, queda registrado como error", async () => {
    const hub = { send: async () => Promise.reject(new Error("hub /send 500")) };
    expect((await tick({ db: env.DB, source: fuente({}), writer: null, hub, now: D29 }))[0].resultado).toBe("error");
    expect(await env.DB.prepare("SELECT estado, motivo FROM sent_log").first()).toEqual({ estado: "error", motivo: "hub /send 500" });
  });

  it("si el hub rechazó el mensaje, el siguiente tick lo reintenta y sale una sola vez", async () => {
    const caido = { send: async () => Promise.reject(new Error("hub /send 502")) };
    const deps = { db: env.DB, source: fuente({}), writer: null, now: D29 };
    expect((await tick({ ...deps, hub: caido }))[0].resultado).toBe("error");
    const hub = mockHub();
    const cincoDespues = new Date(D29.getTime() + 5 * 60_000);
    expect((await tick({ ...deps, hub, now: cincoDespues }))[0].resultado).toBe("enviado");
    expect(await tick({ ...deps, hub, now: cincoDespues })).toEqual([]);
    expect(grupo(hub.sent)).toHaveLength(1);
  });

  it("no reintenta pasada la media hora, ni si no se sabe si el mensaje llegó", async () => {
    const deps = { db: env.DB, source: fuente({}), writer: null, now: D29 };
    await tick({ ...deps, hub: { send: async () => Promise.reject(new Error("hub /send 500")) } });
    expect(await tick({ ...deps, hub: mockHub(), now: new Date(D29.getTime() + 60 * 60_000) })).toEqual([]);
    await env.DB.exec("UPDATE sent_log SET motivo = 'The operation was aborted due to timeout';");
    expect(await tick({ ...deps, hub: mockHub() })).toEqual([]);
  });

  it("cuando todos terminaron, festeja una vez y después no manda reportes vacíos", async () => {
    const at = async (iso: string, n: number) => {
      const hub = mockHub();
      const [r] = await tick({ db: env.DB, source: fuente({ [TOK.a]: n, [TOK.s]: n, [TOK.m]: n }), writer: null, hub, now: new Date(iso) });
      return { r: r.resultado, sent: hub.sent };
    };
    await at("2026-11-30T01:05:00Z", 34);
    expect(grupo((await at("2026-12-01T01:05:00Z", 35)).sent)[0].texto).toContain("🏁 terminó la lista");
    expect(await at("2026-12-02T01:05:00Z", 35)).toEqual({ r: "sin_envio", sent: [] });
  });

  it(`procesa como máximo ${MAX_POR_TICK} cohortes por tick; otra cohorte es solo otra fila`, async () => {
    for (const [i, n] of [2, 3, 4].entries()) {
      await env.DB.prepare(
        "INSERT INTO cohorts (id, name, coach_address, hora_envio, zona_horaria, fecha_inicio) VALUES (?, ?, ?, '20:00', 'America/La_Paz', '2026-11-10')",
      )
        .bind(n, `Grupo ${n}`, `coach-${n}`)
        .run();
      await env.DB.prepare("INSERT INTO people (cohort_id, name, list_token) VALUES (?, ?, ?)").bind(n, `P${i}`, `tok-${n}`).run();
    }
    const hub = mockHub();
    const deps = { db: env.DB, source: fuente({}), writer: null, hub, now: D29 };
    expect(await tick(deps)).toHaveLength(2);
    expect(await tick(deps)).toHaveLength(2);
    expect(await tick(deps)).toHaveLength(0);
    expect(grupo(hub.sent).map((s) => s.para).sort()).toEqual(["coach-2", "coach-3", "coach-4", "coach-addr"]);
  });
});
