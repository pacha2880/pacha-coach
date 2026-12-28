import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import fixture from "./fixtures/lista-ejemplo.json";
import { contestGeneratorSource, parseList, type ListData, type ListSource } from "../src/adapters/lists";
import { activeCohorts, loadCohortInput, ultimosCortes } from "../src/db";
import { leerAvances, syncCohort } from "../src/sync";
import { reportePrivado } from "../src/core/comandos";
import { encabezado } from "../src/core/header";
import { cohortMetrics } from "../src/core/metrics";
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
    // Sigue en el ranking hasta el mensaje que lo festeja: terminó un domingo, así que el del lunes.
    for (const f of ["2026-11-29", "2026-11-30"]) expect((await loadCohortInput(env.DB, cohort, f)).people[0].terminadoEn, f).toBeNull();
    expect((await loadCohortInput(env.DB, cohort, "2026-12-01")).people[0].terminadoEn).toBe("2026-11-29");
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

describe("quien termina su lista y recibe otra", () => {
  const nueva = (...solved: string[]): ListData => ({ items: ["X", "Y", "Z"].map((k) => ({ key: k, label: "1800", name: k, url: "" })), solved });

  /** Corre el corte de cada fecha con lo que tenía Andrea; los otros dos van siempre igual. Devuelve las métricas del último día. */
  async function dias(porDia: Record<string, ListData>, finde = "") {
    const cohort = { ...(await activeCohorts(env.DB))[0], fecha_inicio: "2026-11-01", dias_sin_envio: finde };
    let fecha = "";
    for (const [f, a] of Object.entries(porDia))
      await syncCohort(env.DB, fakeSource({ demoLista0000001: a, demoLista0000002: lista("A", "B"), demoLista0000003: lista("A") }), cohort, (fecha = f));
    const m = cohortMetrics(await loadCohortInput(env.DB, cohort, fecha));
    return { m, p: m.people.find((x) => x.name === "Andrea")! };
  }
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM snapshots; UPDATE people SET items_json = NULL, terminado_en = NULL;");
  });
  const MAR = "2026-12-01", MIE = "2026-12-02", JUE = "2026-12-03", VIE = "2026-12-04";

  it("mientras no tenga otra, sigue fuera", async () => {
    const { m, p } = await dias({ [MAR]: lista("A"), [MIE]: lista("A", "B", "C"), [JUE]: lista("A", "B", "C") });
    expect(m.ranking).not.toContain(p);
    expect(reportePrivado(p, m)).toBeNull();
  });

  it("vuelve al ranking y al reporte el primer día, sin reclamos ni adelantos falsos", async () => {
    const { m, p } = await dias({ [MAR]: lista("A"), [MIE]: lista("A", "B", "C"), [JUE]: nueva() });
    expect(m.ranking).toContain(p);
    expect(p).toMatchObject({ baseline: true, solved: 0, total: 3, diasSinResolver: 0, faltanParaRitmo: 1 });
    expect(m.noCumplieron).not.toContain(p);
    expect(m.adelantos).toEqual([]);
    expect(encabezado(m)).toContain("📊 Andrea · 0/3");
    expect(reportePrivado(p, m)).toContain("📬 Arrancamos: llevas 0/3.");
  });

  it("desde el segundo día se mide solo la lista nueva", async () => {
    const { m, p } = await dias({ [MIE]: lista("A", "B", "C"), [JUE]: nueva(), [VIE]: nueva("X") });
    expect(p).toMatchObject({ cumplio: true, solvedAntes: 0, faltanParaRitmo: 1, racha: 1, fueraDelRanking: false });
    expect(p.hoy.map((i) => i.key)).toEqual(["X"]);
    expect(m.adelantos).toEqual([]);
  });

  it("si le agregan problemas a la misma lista, los ya resueltos no inflan el ritmo", async () => {
    const mas = (...solved: string[]): ListData => ({ items: [...items, ...nueva().items], solved });
    const { p } = await dias({ [MIE]: lista("A", "B", "C"), [JUE]: mas("A", "B", "C"), [VIE]: mas("A", "B", "C", "X") });
    expect(p).toMatchObject({ solved: 4, total: 6, faltanParaRitmo: 1, fueraDelRanking: false, proyeccion: "2026-12-08" });
  });

  it("al terminar la segunda también se festeja, y después sale otra vez", async () => {
    const hasta = { [MAR]: lista("A", "B", "C"), [MIE]: nueva("X"), [JUE]: nueva("X", "Y", "Z") };
    const { m, p } = await dias(hasta);
    expect(p).toMatchObject({ terminoHoy: true, fueraDelRanking: false });
    expect(m.hayEvento).toBe(true);
    expect((await dias({ [VIE]: nueva("X", "Y", "Z") })).p.fueraDelRanking).toBe(true);
  });

  it("si la termina en fin de semana sin mensajes, se festeja el lunes y desde el martes sale", async () => {
    const V = "2026-12-04", S = "2026-12-05", D = "2026-12-06", L = "2026-12-07", M = "2026-12-08";
    const lunes = await dias({ [V]: lista("A"), [S]: lista("A", "B", "C"), [D]: lista("A", "B", "C"), [L]: lista("A", "B", "C") }, "0,6");
    expect(lunes.p).toMatchObject({ terminoHoy: true, fueraDelRanking: false });
    expect(reportePrivado(lunes.p, lunes.m)).toContain("¡Terminaste la lista!");
    expect((await dias({ [M]: lista("A", "B", "C") }, "0,6")).p.fueraDelRanking).toBe(true);
  });

  it("si la termina el viernes, el lunes no se repite el festejo", async () => {
    const { p } = await dias({ "2026-12-03": lista("A"), "2026-12-04": lista("A", "B", "C"), "2026-12-05": lista("A", "B", "C"), "2026-12-07": lista("A", "B", "C") }, "0,6");
    expect(p).toMatchObject({ terminoHoy: false, fueraDelRanking: true });
  });
});

describe("reinicio de la cohorte: listas nuevas con las viejas a medias y fecha_inicio de hoy", () => {
  const nueva = (...solved: string[]): ListData => ({ items: ["X", "Y", "Z"].map((k) => ({ key: k, label: "1500", name: k, url: "" })), solved });
  const todos = (l: ListData) => fakeSource({ demoLista0000001: l, demoLista0000002: l, demoLista0000003: l });

  it("los cortes de antes no cuentan, y no se borran", async () => {
    await env.DB.exec("DELETE FROM snapshots; UPDATE people SET items_json = NULL, terminado_en = NULL;");
    const vieja = (await activeCohorts(env.DB))[0];
    for (const f of ["2026-12-01", "2026-12-02"]) await syncCohort(env.DB, todos(lista("A", "B")), vieja, f);

    await env.DB.prepare("UPDATE cohorts SET fecha_inicio = '2026-12-03' WHERE id = ?").bind(vieja.id).run();
    const cohort = (await activeCohorts(env.DB)).find((c) => c.id === vieja.id)!;
    // Antes del primer corte nuevo, los comandos dicen que todavía no hay datos.
    expect((await ultimosCortes(env.DB, [cohort])).has(cohort.id)).toBe(false);

    await syncCohort(env.DB, todos(nueva()), cohort, "2026-12-03");
    const m1 = cohortMetrics(await loadCohortInput(env.DB, cohort, "2026-12-03"));
    expect(m1).toMatchObject({ dia: 1, primerDia: true, noCumplieron: [] });
    expect(m1.people[0]).toMatchObject({ baseline: true, solved: 0, total: 3, diasSinResolver: 0, faltanParaRitmo: 1 });

    await syncCohort(env.DB, todos(nueva("X")), cohort, "2026-12-04");
    const m2 = cohortMetrics(await loadCohortInput(env.DB, cohort, "2026-12-04"));
    expect(m2.people[0]).toMatchObject({ solvedAntes: 0, racha: 1, faltanParaRitmo: 1, cumplio: true });
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM snapshots").first<{ n: number }>())!.n).toBe(12);
  });
});

describe("listas sin su primer corte", () => {
  const AHORA = new Date("2026-12-23T23:00:00Z");
  const avances = async () => (await env.DB.prepare("SELECT avance_json a FROM people ORDER BY id").all<{ a: string | null }>()).results.map((r) => r.a);
  const fuente = fakeSource({ demoLista0000001: lista("A"), demoLista0000002: lista(), demoLista0000003: null });
  beforeEach(async () => {
    await env.DB.exec("DELETE FROM snapshots; UPDATE people SET items_json = NULL, terminado_en = NULL, avance_json = NULL;");
  });

  it("guarda el avance sin crear snapshots, y una lista caída no frena a las demás", async () => {
    await leerAvances(env.DB, fuente, AHORA);
    expect(await avances()).toEqual(['["A"]', "[]", null]);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM snapshots").first<{ n: number }>())!.n).toBe(0);
  });

  it("no toca el reporte: solo los comandos usan ese avance", async () => {
    await leerAvances(env.DB, fuente, AHORA);
    const [cohort] = await activeCohorts(env.DB);
    expect((await loadCohortInput(env.DB, cohort, "2026-12-23")).people[0]).toMatchObject({ history: [], dataOk: false });
    expect((await loadCohortInput(env.DB, cohort, "2026-12-23", "2026-12-23")).people[0]).toMatchObject({ history: [{ fecha: "2026-12-23", solved: ["A"] }], sinCorte: true });
  });

  it("el primer corte lo borra, y desde ahí el cron guarda lo del día aparte; de noche y con la lista terminada no lee", async () => {
    await leerAvances(env.DB, fuente, AHORA);
    const [cohort] = await activeCohorts(env.DB);
    const todas = fakeSource({ demoLista0000001: lista("A"), demoLista0000002: lista(), demoLista0000003: lista() });
    await syncCohort(env.DB, todas, cohort, "2026-12-23");
    expect(await avances()).toEqual([null, null, null]);
    await env.DB.exec("UPDATE people SET terminado_en = '2026-12-23' WHERE name = 'Andrea';");
    let leidas = 0;
    const fuente2 = { fetchList: async () => (leidas++, lista("A")) };
    await leerAvances(env.DB, fuente2, new Date("2026-12-24T08:00:00Z")); // 04:00 en Bolivia
    expect(leidas).toBe(0);
    await env.DB.exec("UPDATE snapshots SET created_at = '2020-01-01 00:00:00'");
    await leerAvances(env.DB, fuente2, new Date("2026-12-24T15:00:00Z"));
    expect(leidas).toBe(2);
    expect(await avances()).toEqual([null, null, null]);
    const hoy = (await env.DB.prepare("SELECT hoy_json h FROM people ORDER BY id").all<{ h: string | null }>()).results.map((r) => r.h && JSON.parse(r.h).solved);
    expect(hoy).toEqual([null, ["A"], ["A"]]);
    // El reporte no lo usa, y el corte siguiente lo borra.
    expect((await loadCohortInput(env.DB, cohort, "2026-12-23")).people[1].history).toEqual([{ fecha: "2026-12-23", solved: [] }]);
    await syncCohort(env.DB, todas, cohort, "2026-12-24");
    expect((await env.DB.prepare("SELECT COUNT(hoy_json) n FROM people").first<{ n: number }>())!.n).toBe(0);
  });

  it("si el corte corre mientras lee, la lectura no pisa nada", async () => {
    const [cohort] = await activeCohorts(env.DB);
    const todas = fakeSource({ demoLista0000001: lista("A"), demoLista0000002: lista(), demoLista0000003: lista() });
    await leerAvances(env.DB, { fetchList: async () => (await syncCohort(env.DB, todas, cohort, "2026-12-23"), lista()) }, AHORA);
    expect((await avances())[0]).toBeNull();
  });
});

describe("quien recibe otra lista sin terminar la anterior", () => {
  const nueva = (...solved: string[]): ListData => ({ items: ["X", "Y", "Z"].map((k) => ({ key: k, label: "1300", name: k, url: "" })), solved });
  async function dias(porDia: Record<string, ListData>) {
    await env.DB.exec("DELETE FROM snapshots; UPDATE people SET items_json = NULL, terminado_en = NULL, avance_json = NULL;");
    const cohort = { ...(await activeCohorts(env.DB))[0], fecha_inicio: "2026-11-01", dias_sin_envio: "" };
    let fecha = "";
    for (const [f, a] of Object.entries(porDia))
      await syncCohort(env.DB, fakeSource({ demoLista0000001: a, demoLista0000002: lista(), demoLista0000003: lista() }), cohort, (fecha = f));
    return cohortMetrics(await loadCohortInput(env.DB, cohort, fecha)).people.find((x) => x.name === "Andrea")!;
  }

  it("la nueva se mide desde su primer corte, no desde el día 1 de la cohorte", async () => {
    const primero = await dias({ "2026-12-01": lista("A"), "2026-12-02": lista("A", "B"), "2026-12-03": nueva() });
    expect(primero).toMatchObject({ baseline: true, solved: 0, diasSinResolver: 0, faltanParaRitmo: 1 });
    const segundo = await dias({ "2026-12-02": lista("A", "B"), "2026-12-03": nueva(), "2026-12-04": nueva("X") });
    expect(segundo).toMatchObject({ cumplio: true, racha: 1, faltanParaRitmo: 1 });
    expect(segundo.hoy.map((i) => i.key)).toEqual(["X"]);
  });

  it("quitarle un problema a la misma lista no la reinicia", async () => {
    const corta: ListData = { items: ["A", "B", "D"].map((k) => ({ key: k, label: "1300", name: k, url: "" })), solved: ["A", "B"] };
    expect(await dias({ "2026-12-01": lista(), "2026-12-02": lista("A", "C"), "2026-12-03": corta })).toMatchObject({ baseline: false, solvedAntes: 2 });
  });
});
