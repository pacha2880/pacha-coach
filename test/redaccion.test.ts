import { describe, expect, it } from "vitest";
import { cohortMetrics, type CohortMetrics } from "../src/core/metrics";
import { BANCO, elegirDelBanco, frasesAplicables } from "../src/core/phrases";
import { construirPrompt, validarFrase } from "../src/core/prompt";
import { addDays } from "../src/core/time";
import { TONOS, type Item, type PersonInput } from "../src/core/types";
import { groqWriter, type PhraseWriter } from "../src/adapters/llm";
import { redactar } from "../src/redaccion";

const BANDAS = ["1600", "1700", "1800", "1900", "2000"];
const ITEMS: Item[] = Array.from({ length: 35 }, (_, i) => ({ key: `P${i + 1}`, label: BANDAS[i % 5], name: `P${i + 1}`, url: "" }));
const HOY = "2026-11-29";
const LUN = "2026-11-30";

function persona(id: number, name: string, inicial: number, porDia: number[], orden?: number[], hasta = HOY): PersonInput {
  const seq = orden ?? ITEMS.map((_, i) => i);
  const desde = addDays(hasta, -porDia.length);
  let n = inicial;
  const history = [{ fecha: desde, solved: seq.slice(0, n).map((i) => ITEMS[i].key) }];
  porDia.forEach((d, i) => {
    n += d;
    history.push({ fecha: addDays(desde, i + 1), solved: seq.slice(0, n).map((j) => ITEMS[j].key) });
  });
  return { id, name, items: ITEMS, history, dataOk: true };
}
const metrics = (people: PersonInput[], fecha = HOY, diasSinEnvio: number[] = []) => cohortMetrics({ fecha, fechaInicio: "2026-11-10", metaPorDia: 1, people, diasSinEnvio });

// Escenarios que en conjunto hacen aplicable cada frase del banco al menos una vez.
const orden = [0, 5, 10, 15, 20, 25, 30, 1];
const ESCENARIOS: CohortMetrics[] = [
  metrics([persona(1, "Andrea", 7, [1]), persona(2, "Salomon", 5, [2]), persona(3, "Mateo", 2, [1])]), // todos, uno con 2
  metrics([persona(1, "Andrea", 6, [1], orden), persona(2, "Salomon", 7, [1], orden), persona(3, "Mateo", 2, [0])]), // banda y primer rating
  metrics([persona(1, "Andrea", 34, [1]), persona(2, "Salomon", 5, [0])]), // termina la lista
  metrics([persona(1, "Andrea", 8, [0, 0, 0]), persona(2, "Salomon", 5, [0, 0, 0]), persona(3, "Mateo", 2, [0, 0, 0])]), // nadie, 3 días
  metrics([persona(1, "Andrea", 6, [1, 1]), persona(2, "Salomon", 5, [0, 0]), persona(3, "Mateo", 7, [0, 0])]), // mixto, adelanto, empate
  metrics([persona(1, "Andrea", 8, [1]), persona(2, "Salomon", 5, [0])], "2026-11-30"), // lunes
  metrics([persona(1, "Andrea", 31, [1, 1]), persona(2, "Salomon", 5, [0, 0]), persona(3, "Mateo", 5, [0, 0])]), // casi banda, empate
  // Lunes sin mensajes de finde: todos hicieron 3; nadie hizo nada; uno sí y otro no.
  metrics([persona(1, "Andrea", 8, [1, 1, 1], undefined, LUN), persona(2, "Salomon", 5, [1, 1, 1], undefined, LUN)], LUN, [0, 6]),
  metrics([persona(1, "Andrea", 8, [0, 0, 0], undefined, LUN), persona(2, "Salomon", 5, [0, 0, 0], undefined, LUN)], LUN, [0, 6]),
  metrics([persona(1, "Andrea", 8, [1, 1, 1], undefined, LUN), persona(2, "Salomon", 5, [0, 0, 0], undefined, LUN)], LUN, [0, 6]),
  // Nadie llegó a la meta, pero hubo avance parcial.
  metrics([persona(1, "Andrea", 8, [1, 0, 1], undefined, LUN), persona(2, "Salomon", 5, [0, 1, 1], undefined, LUN)], LUN, [0, 6]),
];

describe("banco de frases", () => {
  it("tiene al menos 6 frases por tono", () => {
    for (const t of TONOS) expect(BANCO.filter((f) => f.tono === t).length).toBeGreaterThanOrEqual(6);
  });

  it("cada frase aplica en algún escenario y queda sin huecos", () => {
    const vistas = new Set<string>();
    for (const m of ESCENARIOS)
      for (const t of TONOS)
        for (const f of frasesAplicables(t, m)) {
          expect(f.texto).not.toMatch(/[{}]/);
          vistas.add(f.id);
        }
    expect(BANCO.map((f) => f.id).filter((id) => !vistas.has(id))).toEqual([]);
  });

  it("sarcástico nombra a quien hoy no cumplió, el que más días lleva", () => {
    const m = ESCENARIOS[4];
    for (const f of frasesAplicables("sarcastico", m)) expect(f.texto).toMatch(/Mateo|Salomon/);
    expect(frasesAplicables("sarcastico", m).find((f) => f.id === "sarcastico-2")?.texto).toContain("2 días");
  });

  it("no repite frases usadas en los últimos 14 días mientras haya otras", () => {
    const m = ESCENARIOS[3];
    const todas = frasesAplicables("decepcionado", m).map((f) => f.id);
    const recientes = todas.slice(0, -1);
    for (let i = 0; i < 20; i++) expect(elegirDelBanco("decepcionado", m, recientes, Math.random).id).toBe(todas.at(-1));
  });

  it("si todas se usaron en 14 días, toma la usada hace más tiempo", () => {
    const m = ESCENARIOS[3];
    const todas = frasesAplicables("decepcionado", m).map((f) => f.id);
    const recientes = [todas[2], ...todas.filter((id) => id !== todas[2])];
    expect(elegirDelBanco("decepcionado", m, recientes, Math.random).id).toBe(todas[2]);
  });

  it("si el tono no tiene frases que apliquen, cae a motivador", () => {
    // Competitivo sin ventaja, sin adelantos ni empates no tiene frases.
    const m = metrics([persona(1, "A", 5, [0])]);
    expect(frasesAplicables("competitivo", m)).toEqual([]);
    expect(elegirDelBanco("competitivo", m, [], Math.random).id).toMatch(/^motivador-/);
  });
});

describe("validarFrase", () => {
  const datos: any = { dia: 20, todos_cumplieron: false, cumplieron: [], personas: [{ nombre: "Mateo", resueltos_en_total: 2, dias_seguidos_sin_resolver: 3 }] };
  it("acepta una frase corta con números de los datos", () => {
    expect(validarFrase("Mateo, 3 días sin AC. El día 20 te espera.", datos)).toEqual({ ok: true, frase: "Mateo, 3 días sin AC. El día 20 te espera." });
  });
  it("quita comillas de los bordes", () => {
    expect(validarFrase("“Hoy nadie.”", datos)).toMatchObject({ ok: true, frase: "Hoy nadie." });
  });
  it("rechaza números inventados", () => {
    expect(validarFrase("Mateo lleva 5 días sin resolver.", datos)).toMatchObject({ ok: false, motivo: expect.stringContaining("5") });
  });
  it("rechaza más de 300 caracteres", () => {
    expect(validarFrase("a".repeat(301), datos)).toMatchObject({ ok: false });
  });
  it("rechaza comillas internas, huecos y más de 2 líneas", () => {
    expect(validarFrase('Dijo "hola" Mateo', datos).ok).toBe(false);
    expect(validarFrase("Hola {nombre}", datos).ok).toBe(false);
    expect(validarFrase("a\nb\nc", datos).ok).toBe(false);
  });
  it("rechaza lo que no es texto", () => {
    expect(validarFrase(undefined, datos).ok).toBe(false);
  });
});

describe("validarFrase contra los datos", () => {
  // Escenario mixto: Andrea cumplió (sin racha ni banda), Salomon y Mateo no.
  const m = ESCENARIOS[4];
  const datos = construirPrompt(m, "competitivo").datos;
  it("los datos dicen quién cumplió y a quién presionar", () => {
    expect(datos.cumplieron).toEqual(["Andrea"]);
    expect(datos.a_quien_presionar).toBe("Salomon");
    expect(datos.todos_cumplieron).toBe(false);
  });
  it("acepta una frase correcta", () => {
    expect(validarFrase("Salomon, Andrea te saca ventaja y ni lo notas. Mañana te toca.", datos).ok).toBe(true);
  });
  it("completa un apodo que recorta el nombre", () => {
    expect(validarFrase("Salo, mañana te toca.", datos)).toEqual({ ok: true, frase: "Salomon, mañana te toca." });
  });
  it("corrige un nombre con tilde cambiada", () => {
    expect(validarFrase("Salomón, mañana te toca.", datos)).toEqual({ ok: true, frase: "Salomon, mañana te toca." });
  });
  it("rechaza 'todos' si no todos cumplieron", () => {
    expect(validarFrase("Todos con AC, el bot se duerme feliz.", datos).ok).toBe(false);
  });
  it("rechaza una banda cerrada que no pasó", () => {
    expect(validarFrase("Andrea cerró la banda, qué crack.", datos).ok).toBe(false);
  });
  it("rechaza una racha que no hay", () => {
    const sinRacha = construirPrompt(ESCENARIOS[3], "enojado").datos;
    expect(validarFrase("Andrea sigue con su racha.", sinRacha).ok).toBe(false);
  });
  it("rechaza reclamarle a quien cumplió", () => {
    expect(validarFrase("Andrea, ponte las pilas.", datos)).toMatchObject({ ok: false, motivo: expect.stringContaining("Andrea") });
  });
  it("competitivo del banco presiona al rezagado, no a quien cumplió", () => {
    // Mateo es el último del ranking? No: Salomon (5) es el más atrasado de los que no cumplieron.
    for (const f of frasesAplicables("competitivo", m)) expect(f.texto).not.toMatch(/Andrea, ¿vas/);
    expect(frasesAplicables("competitivo", m).find((f) => f.id === "competitivo-1")?.texto).toBe(
      "Andrea ya le saca 3 a Salomon. Salomon, ¿vas a permitir esto?",
    );
  });
  it("el lunes sin mensajes de finde el prompt permite quejarse del finde", () => {
    const { system, datos: d } = construirPrompt(ESCENARIOS[9], "sarcastico");
    expect(system).toContain("fin de semana no hubo mensaje");
    expect(d.periodo).toContain("de sábado a lunes");
    expect(d.meta_del_periodo).toBe(3);
  });
});

describe("casos de la simulación con Groq (30 nov)", () => {
  // Lunes con finde sin mensaje: los dos hicieron 2 de 3, nadie llegó a la meta.
  const parcial = metrics([persona(1, "Andrea", 8, [1, 0, 1], undefined, LUN), persona(2, "Salomon", 5, [0, 1, 1], undefined, LUN)], LUN, [0, 6]);
  const d = construirPrompt(parcial, "decepcionado").datos;

  it("no acepta 'cero problemas' si alguien resolvió", () => {
    expect(validarFrase("Cero problemas hoy. El finde la lista amaneció igual.", d)).toMatchObject({ ok: false });
  });
  it("no acepta 'sin AC' de quienes sí resolvieron", () => {
    expect(validarFrase("Andrea y Salomon, el finde los dejó sin AC.", d)).toMatchObject({ ok: false });
  });
  it("no acepta 'el finde estuvo sin actividad' si hubo", () => {
    expect(validarFrase("El finde estuvo sin actividad, a ver mañana.", d).ok).toBe(false);
  });
  it("sí acepta reconocer el avance parcial", () => {
    expect(validarFrase("Andrea y Salomon se quedaron cortos. Mañana a completar.", d).ok).toBe(true);
  });
  it("no acepta un primer rating que no pasó", () => {
    expect(validarFrase("Salomon ya sumó su primer rating.", d).ok).toBe(false);
  });
  it("el banco no dice 'cero' en un día con avance parcial", () => {
    const ops = frasesAplicables("decepcionado", parcial).map((f) => f.id);
    expect(ops).toEqual(expect.arrayContaining(["decepcionado-7", "decepcionado-8"]));
    expect(ops).not.toContain("decepcionado-1");
  });
  it("primer día un lunes: no habla de resumen del finde", () => {
    const m = metrics([persona(1, "Andrea", 8, [], undefined, LUN)], LUN, [0, 6]);
    expect(m.ventana).toBe(1);
    expect(construirPrompt(m, "motivador").datos.periodo).toBe("hoy");
  });
  it("primer día: no acepta que juzgue si hubo AC", () => {
    const m = metrics([persona(1, "Andrea", 8, [], undefined, LUN)], LUN, [0, 6]);
    const { system, datos: dd } = construirPrompt(m, "motivador");
    expect(system).toContain("primer día del bot");
    expect(validarFrase("Hoy no hubo AC, pero mañana sí.", dd).ok).toBe(false);
  });
  it("los ejemplos para el LLM son solo frases que aplican hoy", () => {
    // Un jueves con todos cumpliendo: nada de 'ni el fin de semana los paró'.
    const jue = metrics([persona(1, "Andrea", 8, [1], undefined, "2026-12-03"), persona(2, "Salomon", 5, [1], undefined, "2026-12-03")], "2026-12-03", [0, 6]);
    const { system } = construirPrompt(jue, "alegre");
    expect(system).not.toContain("fin de semana los paró");
    expect(system).toContain("Día perfecto");
  });
  it("'todos' es falso si no se pudo leer la lista de alguien", () => {
    const a = persona(1, "Andrea", 8, [1]);
    const b = { ...persona(2, "Salomon", 5, [1]), dataOk: false };
    const dd = construirPrompt(metrics([a, b]), "alegre").datos;
    expect(dd.todos_cumplieron).toBe(false);
    expect(validarFrase("Todos cumplieron hoy.", dd).ok).toBe(false);
  });
});

describe("prompt", () => {
  it("lleva estilo, reglas, ejemplos del tono y los datos", () => {
    const { system, user } = construirPrompt(ESCENARIOS[4], "sarcastico");
    expect(system).toContain("español de Bolivia");
    expect(system).toContain("se tomó el día");
    expect(system).not.toContain("Día perfecto");
    expect(JSON.parse(user)).toMatchObject({ tono: "sarcastico", datos: { dia: 20 } });
  });
});

const fixed = (frase: unknown): PhraseWriter => ({ write: async () => ({ frase, tokens: 900 }) });
const hist = { tonos: [], frasesRecientes: [] };

describe("redactar", () => {
  it("usa la frase del LLM si pasa la validación", async () => {
    const r = await redactar(ESCENARIOS[3], hist, fixed("Hoy nadie, y van 3 días. El compilador ya pregunta por ustedes."));
    expect(r).toMatchObject({ fuente: "llm", tono: "enojado", fraseId: null });
    expect(r.texto).toMatch(/^🗓 Día 20/);
    expect(r.texto.endsWith("El compilador ya pregunta por ustedes.")).toBe(true);
  });

  it("si el LLM inventa un número, usa el banco y anota el motivo", async () => {
    const r = await redactar(ESCENARIOS[3], hist, fixed("Van 99 días sin AC."));
    expect(r.fuente).toBe("banco");
    expect(r.fraseId).toMatch(/^enojado-/);
    expect(r.motivo).toContain("99");
  });

  it("si el LLM falla (429), usa el banco", async () => {
    const writer: PhraseWriter = { write: async () => Promise.reject(new Error("groq 429")) };
    const r = await redactar(ESCENARIOS[0], hist, writer);
    expect(r).toMatchObject({ fuente: "banco", tono: "alegre", motivo: "groq 429" });
  });

  it("sin LLM configurado, usa el banco", async () => {
    expect((await redactar(ESCENARIOS[0], hist, null)).fuente).toBe("banco");
  });
});

describe("groqWriter", () => {
  it("llama al endpoint compatible con OpenAI con salida JSON y el modelo configurado", async () => {
    let req: { url: string; body: any; auth: string | null } | null = null;
    const w = groqWriter("k", "openai/gpt-oss-120b", {
      fetch: async (url, init) => {
        req = { url: String(url), body: JSON.parse(String(init!.body)), auth: new Headers(init!.headers).get("authorization") };
        return Response.json({ choices: [{ message: { content: '{"frase":"Hola"}' } }], usage: { total_tokens: 1200 } });
      },
    });
    expect(await w.write("sys", "usr")).toEqual({ frase: "Hola", tokens: 1200 });
    expect(req!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(req!.auth).toBe("Bearer k");
    expect(req!.body).toMatchObject({ model: "openai/gpt-oss-120b", response_format: { type: "json_object" } });
    expect(req!.body.messages.map((m: any) => m.role)).toEqual(["system", "user"]);
  });

  it("reintenta una vez si Groq falla el modo JSON", async () => {
    let n = 0;
    const w = groqWriter("k", "m", {
      fetch: async () =>
        ++n === 1
          ? new Response('{"error":{"code":"json_validate_failed"}}', { status: 400 })
          : Response.json({ choices: [{ message: { content: '{"frase":"ok"}' } }] }),
    });
    expect((await w.write("s", "u")).frase).toBe("ok");
    expect(n).toBe(2);
  });

  it("un 429 es un error", async () => {
    const w = groqWriter("k", "m", { fetch: async () => new Response("rate limit", { status: 429 }) });
    await expect(w.write("s", "u")).rejects.toThrow("429");
  });
});

it("«su primer 1300» se aclara: es el primero de la lista, no de su vida", () => {
  const d = { personas: [{ nombre: "Kevin", primer_problema_de_rating_en_esta_lista: [1300], resolvio_en_el_periodo: 1 }] } as never;
  const frase = (t: string) => validarFrase(t, d);
  expect(frase("Kevin sacó su primer 1300. ¡Bien!")).toEqual({ ok: true, frase: "Kevin sacó su primer 1300 de la lista. ¡Bien!" });
  expect(frase("Kevin sacó su primer 1300 de la lista.")).toEqual({ ok: true, frase: "Kevin sacó su primer 1300 de la lista." });
  expect(validarFrase("Kevin sacó su primer 1300.", { personas: [{ nombre: "Kevin", problemas: [{ id: "1A", rating: 1300 }] }] } as never).ok).toBe(false);
});

describe("las frases no afirman lo que los datos no saben (.claude/rules/estados.md)", () => {
  const TODO_EL_GRUPO = /Los tres|Día perfecto|Todos con AC|los paró|Cero problemas|Hoy nadie|Revisé dos veces|amaneció|emoji de fuego|ni uno se ganó|en el grupo|Hasta el compilador|días, gente/;
  const sinLeer = (p: PersonInput): PersonInput => ({ ...p, history: p.history.slice(0, -1), dataOk: false });
  const dichas = (m: CohortMetrics) => TONOS.flatMap((t) => frasesAplicables(t, m)).map((f) => f.texto);

  it("con una lista sin leer no habla de todo el grupo: ni «todos» ni «nadie»", () => {
    const todos = metrics([persona(1, "Andrea", 7, [1]), persona(2, "Salomon", 5, [1]), sinLeer(persona(3, "Mateo", 2, [0]))]);
    const nadie = metrics([persona(1, "Andrea", 7, [0, 0]), persona(2, "Salomon", 5, [0, 0]), sinLeer(persona(3, "Mateo", 2, [0, 1]))]);
    for (const m of [todos, nadie]) expect(dichas(m).filter((f) => TODO_EL_GRUPO.test(f))).toEqual([]);
    const { datos } = construirPrompt(nadie, "decepcionado");
    expect(datos.dias_seguidos_sin_que_nadie_resuelva).toBe(0);
    for (const f of ["Hoy nadie resolvió, mañana será.", "Ni un solo AC en el grupo."]) expect(validarFrase(f, datos).ok).toBe(false);
    // De quien sí se leyó, se puede decir.
    expect(validarFrase("Andrea y Salomon, sin resolver nada; mañana será.", datos).ok).toBe(true);
  });

  it("a quien resolvió algo pero no llegó a la meta no le dice que no hizo nada", () => {
    const m = metrics([persona(1, "Andrea", 8, [1, 1, 1], undefined, LUN), persona(2, "Salomon", 5, [0, 0, 1], undefined, LUN)], LUN, [0, 6]);
    expect(dichas(m).filter((f) => /Salomon.*(se tomó|tribuna|no resolver|se resuelve solo)/.test(f))).toEqual([]);
    const { datos } = construirPrompt(m, "sarcastico");
    expect(validarFrase("Salomon se tomó el día.", datos).ok).toBe(false);
    expect(validarFrase("Salomon hizo 1 de 3, le faltó poco.", datos).ok).toBe(true);
  });
});
