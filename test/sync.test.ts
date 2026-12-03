import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import fixture from "./fixtures/lista-ejemplo.json";
import { contestGeneratorSource, parseList, type ListData, type ListSource } from "../src/adapters/lists";
import { activeCohorts, loadCohortInput } from "../src/db";
import { syncCohort } from "../src/sync";
import { dueFecha, localNow } from "../src/core/time";

const noSleep = async () => {};

describe("parseList (forma real de contest-generator)", () => {
  it("lee 35 ítems y toma touched como resuelto", () => {
    const l = parseList(fixture);
    expect(l.items).toHaveLength(35);
    expect(l.solved).toHaveLength(8);
    expect(l.items[0]).toEqual({
      key: "2258C",
      label: "1600",
      name: "Far Cities",
      url: "https://codeforces.com/contest/2258/problem/C",
    });
  });

  it("rechaza una respuesta sin items", () => {
    expect(() => parseList({ error: "x" })).toThrow();
  });
});

describe("contestGeneratorSource", () => {
  it("reintenta refresh mientras Render despierta", async () => {
    const calls: string[] = [];
    let n = 0;
    const src = contestGeneratorSource("https://cg.test", {
      sleep: noSleep,
      fetch: async (url, init) => {
        calls.push(`${init?.method} ${url}`);
        return ++n < 3 ? new Response("dormido", { status: 502 }) : Response.json(fixture);
      },
    });
    const l = await src.fetchList("TOK");
    expect(l.solved).toHaveLength(8);
    expect(calls).toEqual(Array(3).fill("POST https://cg.test/api/public/TOK/refresh"));
  });

  it("si refresh falla siempre, usa la copia guardada (GET)", async () => {
    const calls: string[] = [];
    const src = contestGeneratorSource("https://cg.test", {
      sleep: noSleep,
      fetch: async (url, init) => {
        calls.push(`${init?.method}`);
        return init?.method === "POST" ? new Response("", { status: 500 }) : Response.json(fixture);
      },
    });
    expect((await src.fetchList("TOK")).items).toHaveLength(35);
    expect(calls).toEqual(["POST", "POST", "POST", "GET"]);
  });
});

/** Fuente falsa: devuelve lo que diga `data[token]`, o falla si es null. */
function fakeSource(data: Record<string, ListData | null>): ListSource & { calls: number } {
  const s = {
    calls: 0,
    async fetchList(token: string) {
      s.calls++;
      const d = data[token];
      if (!d) throw new Error("caído");
      return d;
    },
  };
  return s;
}

const items = ["A", "B", "C"].map((k) => ({ key: k, label: "1600", name: k, url: "" }));
const lista = (...solved: string[]): ListData => ({ items, solved });

describe("syncCohort", () => {
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM snapshots; UPDATE people SET items_json = NULL, terminado_en = NULL;");
  });

  it("guarda un snapshot por persona y es idempotente en el mismo día", async () => {
    const [cohort] = await activeCohorts(env.DB);
    const src = fakeSource({ "demoLista0000001": lista("A"), "demoLista0000002": lista(), demoLista0000003: lista("A", "B") });
    const r1 = await syncCohort(env.DB, src, cohort, "2026-11-29");
    expect(r1.every((r) => r.ok && r.nuevo)).toBe(true);

    // Segunda corrida el mismo día: no vuelve a pedir listas ni cambia nada.
    const src2 = fakeSource({ "demoLista0000001": lista("A", "B", "C"), "demoLista0000002": lista(), demoLista0000003: lista() });
    const r2 = await syncCohort(env.DB, src2, cohort, "2026-11-29");
    expect(src2.calls).toBe(0);
    expect(r2.every((r) => r.ok && !r.nuevo)).toBe(true);
    const count = await env.DB.prepare("SELECT COUNT(*) n, SUM(solved) s FROM snapshots").first<any>();
    expect(count).toEqual({ n: 3, s: 3 });
  });

  it("si una lista no se lee, no guarda nada de esa persona y queda sin datos hoy", async () => {
    const [cohort] = await activeCohorts(env.DB);
    await syncCohort(env.DB, fakeSource({ "demoLista0000001": lista("A"), "demoLista0000002": lista(), demoLista0000003: lista() }), cohort, "2026-11-28");
    const r = await syncCohort(env.DB, fakeSource({ "demoLista0000001": lista("A", "B"), "demoLista0000002": null, demoLista0000003: lista() }), cohort, "2026-11-29");
    expect(r.map((x) => x.ok)).toEqual([true, false, true]);

    const input = await loadCohortInput(env.DB, cohort, "2026-11-29");
    expect(input.people.map((p) => p.dataOk)).toEqual([true, false, true]);
    expect(input.people[0].history).toEqual([
      { fecha: "2026-11-28", solved: ["A"] },
      { fecha: "2026-11-29", solved: ["A", "B"] },
    ]);
    expect(input.people[0].items).toHaveLength(3);
  });

  it("marca la fecha en que alguien terminó la lista", async () => {
    const [cohort] = await activeCohorts(env.DB);
    await syncCohort(env.DB, fakeSource({ "demoLista0000001": lista("A", "B", "C"), "demoLista0000002": lista(), demoLista0000003: lista() }), cohort, "2026-11-29");
    const p = await env.DB.prepare("SELECT terminado_en FROM people WHERE name = 'Andrea'").first<any>();
    expect(p.terminado_en).toBe("2026-11-29");
    // Ese mismo día todavía está en el ranking (se festeja); desde mañana ya no.
    expect((await loadCohortInput(env.DB, cohort, "2026-11-29")).people[0].terminadoEn).toBeNull();
    expect((await loadCohortInput(env.DB, cohort, "2026-11-30")).people[0].terminadoEn).toBe("2026-11-29");
  });
});

describe("hora de envío por cohorte", () => {
  it("21:00 Bolivia es 01:00 UTC del día siguiente", () => {
    const now = new Date("2026-11-30T01:00:00Z");
    expect(localNow(now, "America/La_Paz")).toEqual({ fecha: "2026-11-29", hhmm: "21:00" });
    expect(dueFecha(now, "21:00", "America/La_Paz")).toBe("2026-11-29");
    expect(dueFecha(new Date("2026-11-30T00:55:00Z"), "21:00", "America/La_Paz")).toBeNull();
  });
});
