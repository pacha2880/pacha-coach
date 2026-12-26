import { progresoGrupo } from "../src/core/comandos";
import { progresoPrivado } from "../src/core/comandos";
import { cuandoTermina } from "../src/core/time";
import { frasesAplicables } from "../src/core/phrases";
import { describe, expect, it } from "vitest";
import { cohortMetrics } from "../src/core/metrics";
import { elegirTono, tonosCandidatos } from "../src/core/tone";
import { encabezado } from "../src/core/header";
import { addDays } from "../src/core/time";
import type { CohortInput, Item, PersonInput } from "../src/core/types";

// Lista como la real: 35 problemas, bandas 1600..2000 intercaladas.
const BANDAS = ["1600", "1700", "1800", "1900", "2000"];
const ITEMS: Item[] = Array.from({ length: 35 }, (_, i) => ({ key: `P${i + 1}`, label: BANDAS[i % 5], name: `Prob ${i + 1}`, url: "" }));

/**
 * Persona cuya historia empieza en `desde` con `inicial` resueltos y luego resuelve `porDia[i]` cada día,
 * en el orden de `orden` (índices de ITEMS). Por defecto resuelve en el orden de la lista.
 */
function persona(id: number, name: string, desde: string, inicial: number, porDia: number[], orden?: number[]): PersonInput {
  const seq = orden ?? ITEMS.map((_, i) => i);
  const history: PersonInput["history"] = [];
  let n = inicial;
  history.push({ fecha: desde, solved: seq.slice(0, n).map((i) => ITEMS[i].key) });
  porDia.forEach((d, i) => {
    n += d;
    history.push({ fecha: addDays(desde, i + 1), solved: seq.slice(0, n).map((j) => ITEMS[j].key) });
  });
  return { id, name, items: ITEMS, history, dataOk: true };
}

/** Cohorte cuyo "hoy" es el último día de las historias. */
function cohorte(people: PersonInput[], fecha: string): CohortInput {
  return { fecha, fechaInicio: "2026-11-10", metaPorDia: 1, people };
}

// 2026-11-29 es domingo; 2026-11-30 es lunes.
const DOM = "2026-11-29";
const desdeHasta = (fecha: string, dias: number) => addDays(fecha, -dias);

describe("métricas", () => {
  it("calcula hoy, días sin resolver, racha, proyección y faltantes", () => {
    const a = persona(1, "Andrea", desdeHasta(DOM, 3), 5, [1, 1, 1]); // 8 hoy, racha 3
    const s = persona(2, "Salomon", desdeHasta(DOM, 4), 5, [0, 0, 0, 0]); // 4 días sin resolver
    const m = cohortMetrics(cohorte([a, s], DOM));
    const [ma, ms] = m.people;
    expect(m.dia).toBe(20);
    expect(ma.hoy.map((i) => i.key)).toEqual(["P8"]);
    expect(ma).toMatchObject({ solved: 8, cumplio: true, racha: 3, diasSinResolver: 0, faltanParaRitmo: 12 });
    expect(ms).toMatchObject({ solved: 5, cumplio: false, racha: 0, diasSinResolver: 4 });
    // 8 en 20 días → 0,4 por día → 27 restantes en 68 días.
    expect(ma.proyeccion).toBe(addDays(DOM, 68));
    expect(ma.siguiente?.key).toBe("P9");
    expect(m.lider?.name).toBe("Andrea");
    expect(m.ultimo?.name).toBe("Salomon");
    expect(m.ventaja).toBe(3);
  });

  it("detecta banda cerrada y primer problema de un rating", () => {
    // Orden: los 7 de 1600 (índices 0,5,10…) y después el primero de 1700.
    const orden = [0, 5, 10, 15, 20, 25, 30, 1];
    const cierra = persona(1, "A", desdeHasta(DOM, 1), 6, [1], orden);
    const primero = persona(2, "B", desdeHasta(DOM, 1), 7, [1], orden);
    const m = cohortMetrics(cohorte([cierra, primero], DOM));
    expect(m.people[0].bandasCerradasHoy).toEqual(["1600"]);
    expect(m.people[1].primerRatingHoy).toEqual(["1700"]);
    expect(m.hayEvento).toBe(true);
  });

  it("cuenta los días seguidos en que nadie resolvió", () => {
    const a = persona(1, "A", desdeHasta(DOM, 4), 5, [1, 0, 0, 0]);
    const b = persona(2, "B", desdeHasta(DOM, 4), 5, [0, 0, 0, 0]);
    expect(cohortMetrics(cohorte([a, b], DOM)).diasNadie).toBe(3);
  });

  it("si una lista no se leyó, esa persona no se evalúa", () => {
    const a = persona(1, "A", desdeHasta(DOM, 2), 5, [1, 1]);
    const b = { ...persona(2, "B", desdeHasta(DOM, 2), 5, [0]), dataOk: false };
    const m = cohortMetrics(cohorte([a, b], DOM));
    expect(m.evaluables.map((p) => p.name)).toEqual(["A"]);
    expect(m.noCumplieron).toEqual([]);
  });

  it("quien terminó la lista antes de hoy sale del ranking", () => {
    const a = { ...persona(1, "A", desdeHasta(DOM, 1), 35, [0]), terminadoEn: desdeHasta(DOM, 1) };
    const b = persona(2, "B", desdeHasta(DOM, 1), 5, [1]);
    const m = cohortMetrics(cohorte([a, b], DOM));
    expect(m.ranking.map((p) => p.name)).toEqual(["B"]);
  });

  it("marca el día en que alguien termina la lista", () => {
    const a = persona(1, "A", desdeHasta(DOM, 1), 34, [1]);
    const m = cohortMetrics(cohorte([a], DOM));
    expect(m.people[0].terminoHoy).toBe(true);
    expect(m.hayEvento).toBe(true);
  });
});

describe("reglas de tono", () => {
  const tono = (people: PersonInput[], fecha = DOM, previos: any[] = []) => elegirTono(cohortMetrics(cohorte(people, fecha)), previos).tono;

  it("primer día del bot: motivador", () => {
    expect(tono([persona(1, "A", DOM, 5, []), persona(2, "B", DOM, 2, [])])).toBe("motivador");
  });

  it("evento (banda cerrada) gana aunque otros no cumplan: alegre", () => {
    const orden = [0, 5, 10, 15, 20, 25, 30, 1];
    expect(tono([persona(1, "A", desdeHasta(DOM, 1), 6, [1], orden), persona(2, "B", desdeHasta(DOM, 3), 2, [0, 0, 0])])).toBe("alegre");
  });

  it("todos cumplieron: alegre", () => {
    expect(tono([persona(1, "A", desdeHasta(DOM, 1), 5, [1]), persona(2, "B", desdeHasta(DOM, 1), 3, [2])])).toBe("alegre");
  });

  it("nadie por 2 días o más: enojado", () => {
    expect(tono([persona(1, "A", desdeHasta(DOM, 2), 5, [0, 0]), persona(2, "B", desdeHasta(DOM, 2), 3, [0, 0])])).toBe("enojado");
  });

  it("nadie hoy (pero ayer sí): decepcionado", () => {
    expect(tono([persona(1, "A", desdeHasta(DOM, 2), 5, [1, 0]), persona(2, "B", desdeHasta(DOM, 2), 3, [0, 0])])).toBe("decepcionado");
  });

  it("algunos sí, y uno que no lleva 2+ días: sarcástico", () => {
    expect(tono([persona(1, "A", desdeHasta(DOM, 2), 5, [1, 1]), persona(2, "B", desdeHasta(DOM, 2), 3, [0, 0])])).toBe("sarcastico");
  });

  it("algunos sí, y los que no fallaron solo hoy: competitivo", () => {
    expect(tono([persona(1, "A", desdeHasta(DOM, 2), 5, [1, 1]), persona(2, "B", desdeHasta(DOM, 2), 3, [1, 0])])).toBe("competitivo");
  });

  describe("lunes", () => {
    const LUN = "2026-11-30";
    it("motivador reemplaza a decepcionado", () => {
      expect(tono([persona(1, "A", desdeHasta(LUN, 2), 5, [1, 0]), persona(2, "B", desdeHasta(LUN, 2), 3, [1, 0])], LUN)).toBe("motivador");
    });
    it("motivador reemplaza a enojado", () => {
      expect(tono([persona(1, "A", desdeHasta(LUN, 3), 5, [0, 0, 0]), persona(2, "B", desdeHasta(LUN, 3), 3, [0, 0, 0])], LUN)).toBe("motivador");
    });
    it("motivador reemplaza a sarcástico", () => {
      expect(tono([persona(1, "A", desdeHasta(LUN, 2), 5, [1, 1]), persona(2, "B", desdeHasta(LUN, 2), 3, [0, 0])], LUN)).toBe("motivador");
    });
    it("un día alegre sigue alegre", () => {
      expect(tono([persona(1, "A", desdeHasta(LUN, 1), 5, [1]), persona(2, "B", desdeHasta(LUN, 1), 3, [1])], LUN)).toBe("alegre");
    });
    it("competitivo se mantiene si el finde fue bueno", () => {
      expect(tono([persona(1, "A", desdeHasta(LUN, 3), 5, [1, 1, 1]), persona(2, "B", desdeHasta(LUN, 3), 3, [1, 1, 0])], LUN)).toBe("competitivo");
    });
    it("competitivo cede a motivador si el finde fue malo", () => {
      // Sábado y domingo: 1 problema entre los dos (menos de 1 por persona).
      expect(tono([persona(1, "A", desdeHasta(LUN, 3), 5, [0, 0, 1]), persona(2, "B", desdeHasta(LUN, 3), 3, [0, 1, 0])], LUN)).toBe("motivador");
    });
  });

  describe("anti-repetición", () => {
    it("enojado 2 días seguidos → el siguiente que aplica (decepcionado)", () => {
      const p = [persona(1, "A", desdeHasta(DOM, 3), 5, [0, 0, 0]), persona(2, "B", desdeHasta(DOM, 3), 3, [0, 0, 0])];
      expect(tono(p, DOM, ["enojado", "enojado"])).toBe("decepcionado");
      expect(tono(p, DOM, ["enojado", "decepcionado"])).toBe("enojado");
    });
    it("alegre 2 días seguidos con todos cumpliendo → motivador", () => {
      expect(tono([persona(1, "A", desdeHasta(DOM, 1), 5, [1])], DOM, ["alegre", "alegre"])).toBe("motivador");
    });
    it("sarcástico repetido → competitivo", () => {
      const p = [persona(1, "A", desdeHasta(DOM, 2), 5, [1, 1]), persona(2, "B", desdeHasta(DOM, 2), 3, [0, 0])];
      expect(tono(p, DOM, ["sarcastico", "sarcastico"])).toBe("competitivo");
    });
  });

  it("motivador siempre está como último recurso", () => {
    const m = cohortMetrics(cohorte([persona(1, "A", desdeHasta(DOM, 1), 5, [1])], DOM));
    expect(tonosCandidatos(m).at(-1)).toBe("motivador");
  });
});

describe("lunes sin mensajes de fin de semana", () => {
  const LUN = "2026-11-30";
  const conFinde = (people: PersonInput[]) => cohortMetrics({ ...cohorte(people, LUN), diasSinEnvio: [0, 6] });

  it("el período es sábado a lunes y la meta del período es 3", () => {
    const m = conFinde([persona(1, "A", desdeHasta(LUN, 3), 5, [1, 1, 1]), persona(2, "B", desdeHasta(LUN, 3), 5, [0, 1, 1])]);
    expect(m.ventana).toBe(3);
    expect(m.people[0]).toMatchObject({ cumplio: true, diasPeriodo: 3, desde: "2026-11-27" });
    expect(m.people[1]).toMatchObject({ cumplio: false });
    expect(m.people[1].hoy).toHaveLength(2);
  });

  it("se queja del finde: no hay motivador que tape a sarcástico o enojado", () => {
    const flojo = conFinde([persona(1, "A", desdeHasta(LUN, 3), 5, [1, 1, 1]), persona(2, "B", desdeHasta(LUN, 3), 5, [0, 0, 0])]);
    expect(elegirTono(flojo, []).tono).toBe("sarcastico");
    const nadie = conFinde([persona(1, "A", desdeHasta(LUN, 3), 5, [0, 0, 0]), persona(2, "B", desdeHasta(LUN, 3), 5, [0, 0, 0])]);
    expect(elegirTono(nadie, []).tono).toBe("enojado");
  });

  it("el encabezado dice desde cuándo y cuánto le faltó", () => {
    const txt = encabezado(conFinde([persona(1, "A", desdeHasta(LUN, 3), 5, [1, 1, 1]), persona(2, "B", desdeHasta(LUN, 3), 5, [0, 1, 0])]));
    expect(txt.split("\n")[0]).toBe("🗓 Día 21 · meta: 1 por día · resumen de sábado a lunes");
    expect(txt).toContain("✅ A +3 desde el viernes · P6 (1600), P7 (1700), P8 (1800)");
    expect(txt).toContain("🟡 B +1 de 3 desde el viernes · P6 (1600)");
  });
});

describe("evento y rezagado", () => {
  it("un evento se festeja aunque alegre haya salido los 2 días anteriores", () => {
    const orden = [0, 5, 10, 15, 20, 25, 30, 1];
    const m = cohortMetrics(cohorte([persona(1, "A", desdeHasta(DOM, 1), 6, [1], orden), persona(2, "B", desdeHasta(DOM, 1), 2, [0])], DOM));
    expect(elegirTono(m, ["alegre", "alegre"]).tono).toBe("alegre");
  });

  it("el rezagado es el más atrasado de los que no cumplieron, aunque otro vaya último", () => {
    const m = cohortMetrics(
      cohorte([persona(1, "A", desdeHasta(DOM, 1), 9, [1]), persona(2, "B", desdeHasta(DOM, 1), 5, [0]), persona(3, "C", desdeHasta(DOM, 1), 1, [1])], DOM),
    );
    expect(m.ultimo?.name).toBe("C");
    expect(m.rezagado?.name).toBe("B");
    expect(m.ventajaRezagado).toBe(5);
  });
});

describe("encabezado", () => {
  it("arma las líneas como en el diseño", () => {
    const a = persona(1, "Andrea", desdeHasta(DOM, 1), 7, [1]);
    const s = persona(2, "Salomon", desdeHasta(DOM, 3), 5, [0, 0, 0]);
    const mi = persona(3, "Mateo", desdeHasta(DOM, 1), 2, [0]);
    const txt = encabezado(cohortMetrics(cohorte([s, mi, a], DOM)));
    expect(txt.split("\n")).toEqual([
      "🗓 Día 20 · meta: 1 por día",
      "✅ Andrea +1 · P8 (1800)",
      "🫠 Salomon · 3 días sin resolver",
      "🫠 Mateo · a este ritmo termina la lista en octubre de 2027", // 2 en 20 días → 33 en 330 días
    ]);
  });

  it("primer día: solo totales, sin acusar a nadie", () => {
    const txt = encabezado(cohortMetrics(cohorte([persona(1, "Andrea", DOM, 8, []), persona(2, "Mateo", DOM, 2, [])], DOM)));
    expect(txt.split("\n")).toEqual([
      "🗓 Día 20 · meta: 1 por día",
      "📊 Andrea · 8/35 · le faltan 12 para ir a 1 por día",
      "📊 Mateo · 2/35 · le faltan 18 para ir a 1 por día",
    ]);
  });

  it("marca la banda cerrada y la lista sin leer", () => {
    const orden = [0, 5, 10, 15, 20, 25, 30, 1];
    const a = persona(1, "A", desdeHasta(DOM, 1), 6, [1], orden);
    const b = { ...persona(2, "B", desdeHasta(DOM, 1), 3, []), dataOk: false };
    const txt = encabezado(cohortMetrics(cohorte([a, b], DOM)));
    expect(txt).toContain("✅ A +1 · P31 (1600) · 🎯 cerró la banda 1600");
    expect(txt).toContain("❔ B · hoy no pude leer su lista");
  });
});

describe("reporte privado", () => {
  it("lunes parcial, día sin resolver y día cumplido", async () => {
    const { reportePrivado } = await import("../src/core/comandos");
    const LUN = "2026-11-30";
    const m = cohortMetrics({
      ...cohorte([persona(1, "A", desdeHasta(LUN, 3), 5, [1, 0, 0]), persona(2, "B", desdeHasta(LUN, 3), 5, [0, 0, 0]), persona(3, "C", desdeHasta(LUN, 3), 5, [1, 1, 1])], LUN),
      diasSinEnvio: [0, 6],
    });
    expect(reportePrivado(m.people[0], m)).toContain("🟡 +1 de 3 desde el viernes. Casi.");
    const b = reportePrivado(m.people[1], m)!;
    expect(b).toContain("🫠 Hoy no resolviste ninguno desde el viernes.");
    expect(b).toContain("⏳ Van 3 días sin resolver");
    const c = reportePrivado(m.people[2], m)!;
    expect(c).toContain("✅ Cumpliste: +3 desde el viernes.");
    expect(c).toContain("🔥 Racha: 3 días seguidos");
    expect(c).toContain("👉 Mañana: P9");
  });
});

describe("listas cortas", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ key: `P${i}`, label: "1300", name: `P${i}`, url: "" }));
  const h = (fecha: string, n: number) => ({ fecha, solved: items.slice(0, n).map((i) => i.key) });
  const p = (id: number, name: string, a: number, b: number, terminadoEn: string | null = null) => ({ id, name, items, history: [h("2026-12-23", 0), h("2027-01-07", a), h("2027-01-08", b)], dataOk: true, terminadoEn, otraLista: null });
  const c = { horaEnvio: "21:00", meta: 1, diasSinEnvio: [] };
  const m = cohortMetrics({ fecha: "2027-01-08", fechaInicio: "2026-12-23", metaPorDia: 1, diasSinEnvio: [], people: [p(1, "Ana", 10, 10, "2027-01-07"), p(2, "Beto", 5, 5), p(3, "Carla", 8, 9)] });
  const [ana, beto, carla] = m.people;

  it("nunca se piden más problemas de los que quedan", () => {
    expect([ana, beto, carla].map((x) => x.faltanParaRitmo)).toEqual([0, 5, 1]);
    expect(progresoPrivado(carla, m, c)).toContain("Te falta 1 para ir a 1 por día");
  });
  it("a quien terminó no se le reclama nada en su propio /progreso", () => {
    expect(progresoGrupo(ana, m)).toBe("🏁 Ana · 10/10 · ya terminó la lista");
    expect(progresoPrivado(ana, m, c)).toContain("Pídele otra al coach");
    for (const t of [progresoGrupo(ana, m), progresoPrivado(ana, m, c)]) expect(t).not.toMatch(/sin resolver|falta/);
  });
  it("si termina pronto se dice el día; el chiste de «obsoleto» queda para cuando falta mucho", () => {
    expect(cuandoTermina("2027-01-11", "2026-12-24")).toBe("el 11 de enero");
    expect(cuandoTermina("2027-08-14", "2026-12-24")).toBe("en agosto de 2027");
    expect(progresoPrivado(beto, m, c)).toMatch(/A este ritmo terminas el \d+ de enero/);
    expect(frasesAplicables("enojado", m).map((f) => f.id)).not.toContain("enojado-3");
  });
});
