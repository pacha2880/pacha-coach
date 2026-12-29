import { addDays, diffDays, weekday } from "./time";
import type { CohortInput, Item, PersonInput } from "./types";

export type Banda = { label: string; solved: number; total: number };

export type PersonMetrics = {
  id: number;
  name: string;
  total: number;
  solved: number;
  /** Lo resuelto al inicio del período (snapshot base), o null si hoy es su primer snapshot. */
  solvedAntes: number | null;
  /** Fecha del snapshot base: normalmente ayer; el lunes sin mensajes de finde, el viernes. */
  desde: string | null;
  /** Días que cubre su período (meta del período = meta × días). */
  diasPeriodo: number;
  /** Lo nuevo en el período. */
  hoy: Item[];
  /** Hoy es su primer snapshot: no hay con qué comparar. */
  baseline: boolean;
  dataOk: boolean;
  /** Terminó la lista antes de hoy: sale del ranking. */
  fueraDelRanking: boolean;
  terminoHoy: boolean;
  cumplio: boolean;
  /** Días seguidos, hasta hoy, sin resolver ninguno (0 si hoy resolvió o es su primer día). */
  diasSinResolver: number;
  /** Días seguidos, hasta hoy, cumpliendo la meta. */
  racha: number;
  /** Fecha estimada en que termina la lista a su ritmo, o null si va en 0. */
  proyeccion: string | null;
  /** Cuántos le faltan para ir al ritmo de la meta desde el día 1 (de la cohorte, o de su lista si ya terminó una). */
  faltanParaRitmo: number;
  bandas: Banda[];
  bandasCerradasHoy: string[];
  primerRatingHoy: string[];
  /** Los ítems sin resolver, en el orden de la lista. */
  pendientes: Item[];
  siguiente: Item | null;
  /** Fecha del snapshot que se está usando: anterior a hoy si hoy no se pudo leer la lista; null si nunca. */
  datosDe: string | null;
  /** Los datos son de antes del primer corte de su lista. */
  sinCorte: boolean;
  /** Hora 'HH:MM' de la lectura posterior al último corte que incluyen estos datos, o null si son los del corte. */
  leido: string | null;
  /** Banda de lo último que resolvió (para "visto por última vez resolviendo un 1700"). */
  ultimoRating: string | null;
};

export type CohortMetrics = {
  fecha: string;
  dia: number;
  meta: number;
  weekday: number;
  esLunes: boolean;
  /** Días que cubre este mensaje: 1, o 3 el lunes si sábado y domingo no hay mensaje. */
  ventana: number;
  /** El sábado y domingo previos el grupo resolvió menos de 1 por persona en total. */
  malFinDeSemana: boolean;
  people: PersonMetrics[];
  /** Personas en el ranking (no terminaron antes de hoy), ordenadas por resueltos. */
  ranking: PersonMetrics[];
  /** Personas a las que hoy se puede juzgar: en el ranking, con datos y con snapshot base. */
  evaluables: PersonMetrics[];
  cumplieron: PersonMetrics[];
  noCumplieron: PersonMetrics[];
  /** Nadie tiene snapshot base: es el primer día del bot. */
  primerDia: boolean;
  /** Hoy se sabe qué hizo cada uno del ranking: sin esto no se puede decir «todos» ni «nadie». */
  seSabeDeTodos: boolean;
  /** Días seguidos, hasta hoy, en que nadie del grupo resolvió nada (0 si hoy no se sabe de todos). */
  diasNadie: number;
  hayEvento: boolean;
  lider: PersonMetrics | null;
  ultimo: PersonMetrics | null;
  ventaja: number;
  /** El más atrasado de los que hoy no cumplieron: a quien presiona el tono competitivo. */
  rezagado: PersonMetrics | null;
  /** Ventaja del líder sobre el rezagado. */
  ventajaRezagado: number;
  /** [quien pasó, a quién] hoy en el ranking. */
  adelantos: [PersonMetrics, PersonMetrics][];
  empates: [PersonMetrics, PersonMetrics][];
  /** Problemas sin resolver entre todos los del ranking. */
  pendientes: number;
  /** Problemas resueltos en el período entre todos. */
  totalHoy: number;
};

const ratingNum = (label: string) => Number(label) || 0;

/** Claves nuevas en cada snapshot respecto al anterior. */
function deltas(p: PersonInput): { fecha: string; nuevos: string[] }[] {
  const out: { fecha: string; nuevos: string[] }[] = [];
  for (let i = 1; i < p.history.length; i++) {
    const prev = new Set(p.history[i - 1].solved);
    out.push({ fecha: p.history[i].fecha, nuevos: p.history[i].solved.filter((k) => !prev.has(k)) });
  }
  return out;
}

function bandas(items: Item[], solved: Set<string>): Banda[] {
  const m = new Map<string, Banda>();
  for (const it of items) {
    const b = m.get(it.label) ?? { label: it.label, solved: 0, total: 0 };
    b.total++;
    if (solved.has(it.key)) b.solved++;
    m.set(it.label, b);
  }
  return [...m.values()].sort((a, b) => ratingNum(a.label) - ratingNum(b.label));
}

/** Cuántos días cubre el mensaje de `fecha`: 1 más los días sin envío justo antes. */
export function ventanaDe(fecha: string, diasSinEnvio: number[] = []): number {
  let n = 1;
  while (n < 7 && diasSinEnvio.includes(weekday(addDays(fecha, -n)))) n++;
  return n;
}

export function personMetrics(p: PersonInput, corte: string, dia: number, meta: number, ventana = 1): PersonMetrics {
  // Lo resuelto después del corte es del día en curso. El ritmo se sigue midiendo hasta el corte: hoy todavía no se debe.
  const fecha = p.hoy ?? corte;
  const last = p.history.at(-1);
  const hoySnap = p.dataOk && last?.fecha === fecha ? last : null;
  const current = hoySnap ?? last ?? { fecha, solved: [] };
  // Base: el último snapshot al inicio del período o antes; si no hay, el más viejo anterior a hoy.
  const inicio = addDays(fecha, -ventana);
  const anteriores = p.history.filter((h) => h.fecha < fecha);
  const base = hoySnap ? ([...anteriores].reverse().find((h) => h.fecha <= inicio) ?? anteriores[0] ?? null) : null;
  const diasPeriodo = base ? diffDays(fecha, base.fecha) : 1;
  const solvedSet = new Set(current.solved);
  const baseSet = new Set(base?.solved ?? []);
  const byKey = new Map(p.items.map((it) => [it.key, it]));
  const total = p.items.length;
  const solved = current.solved.length;

  const hoy = base ? current.solved.filter((k) => !baseSet.has(k)).map((k) => byKey.get(k) ?? { key: k, label: "", name: k, url: "" }) : [];
  const baseline = !!hoySnap && !base;

  const bNow = bandas(p.items, solvedSet);
  const bPrev = bandas(p.items, baseSet);
  const prevOf = (label: string) => bPrev.find((b) => b.label === label)!;
  const bandasCerradasHoy = base ? bNow.filter((b) => b.solved === b.total && prevOf(b.label).solved < b.total).map((b) => b.label) : [];
  const primerRatingHoy = base ? bNow.filter((b) => b.solved > 0 && prevOf(b.label).solved === 0).map((b) => b.label) : [];

  const ds = deltas(p);
  const lastSolve = [...ds].reverse().find((d) => d.nuevos.length > 0);
  const diasSinResolver = !hoySnap || baseline ? 0 : diffDays(fecha, lastSolve?.fecha ?? p.history[0].fecha);

  let racha = 0;
  for (let i = ds.length - 1, f = fecha; i >= 0 && ds[i].fecha === f && ds[i].nuevos.length >= meta; i--, f = addDays(f, -1)) racha++;

  // El ritmo se mide desde el día 1 de la cohorte; en una segunda lista, desde que la recibió.
  const diaLista = p.otraLista ? diffDays(corte, p.otraLista.desde) + 1 : dia;
  const hechos = solved - (p.otraLista?.yaResueltos ?? 0);
  const restantes = total - solved;
  const ritmo = hechos / Math.max(diaLista, 1);
  const proyeccion = restantes <= 0 ? fecha : ritmo > 0 ? addDays(fecha, Math.ceil(restantes / ritmo)) : null;

  let ultimoRating: string | null = null;
  if (lastSolve) ultimoRating = byKey.get(lastSolve.nuevos.at(-1)!)?.label ?? null;
  if (!ultimoRating && solved > 0) {
    ultimoRating = current.solved.map((k) => byKey.get(k)?.label ?? "").sort((a, b) => ratingNum(b) - ratingNum(a))[0] || null;
  }

  const terminado = total > 0 && solved >= total;
  const pendientes = p.items.filter((it) => !solvedSet.has(it.key));
  return {
    id: p.id,
    name: p.name,
    total,
    solved,
    solvedAntes: base ? base.solved.length : null,
    desde: base?.fecha ?? null,
    diasPeriodo,
    hoy,
    baseline,
    dataOk: !!hoySnap,
    fueraDelRanking: !!p.terminadoEn,
    terminoHoy: terminado && !!base && base.solved.length < total && !p.terminadoEn,
    // Con lista terminada no se le pide más.
    cumplio: hoy.length >= meta * diasPeriodo || (terminado && hoy.length > 0),
    diasSinResolver,
    racha,
    proyeccion,
    // Nunca más de los que le quedan: una lista de 10 en el día 17 no debe 17.
    faltanParaRitmo: Math.max(0, Math.min(restantes, diaLista * meta - hechos)),
    bandas: bNow,
    bandasCerradasHoy,
    primerRatingHoy,
    pendientes,
    siguiente: pendientes[0] ?? null,
    datosDe: p.leido ? corte : (last?.fecha ?? null),
    sinCorte: !!p.sinCorte,
    leido: p.leido ?? null,
    ultimoRating,
  };
}

/** Días seguidos hasta `fecha` en que nadie resolvió nada (solo cuenta días con datos). */
function diasNadie(people: PersonInput[], fecha: string): number {
  const porFecha = new Map<string, number>();
  for (const p of people) for (const d of deltas(p)) porFecha.set(d.fecha, (porFecha.get(d.fecha) ?? 0) + d.nuevos.length);
  let n = 0;
  for (let f = fecha; porFecha.get(f) === 0; f = addDays(f, -1)) n++;
  return n;
}

function resueltosEn(people: PersonInput[], fecha: string): number | null {
  let total = 0;
  let hay = false;
  for (const p of people) {
    const d = deltas(p).find((x) => x.fecha === fecha);
    if (d) {
      hay = true;
      total += d.nuevos.length;
    }
  }
  return hay ? total : null;
}

export function cohortMetrics(input: CohortInput): CohortMetrics {
  const { fecha, metaPorDia: meta } = input;
  const dia = diffDays(fecha, input.fechaInicio) + 1;
  const ventana = ventanaDe(fecha, input.diasSinEnvio);
  const people = input.people.map((p) => personMetrics(p, fecha, dia, meta, ventana));
  const ranking = people.filter((p) => !p.fueraDelRanking).sort((a, b) => b.solved - a.solved || a.id - b.id);
  const evaluables = ranking.filter((p) => p.dataOk && !p.baseline);
  const seSabeDeTodos = evaluables.length > 0 && evaluables.length === ranking.length;
  const cumplieron = evaluables.filter((p) => p.cumplio);
  const noCumplieron = evaluables.filter((p) => !p.cumplio);

  const wd = weekday(fecha);
  const enRanking = input.people.filter((p) => !p.terminadoEn);
  const sab = resueltosEn(enRanking, addDays(fecha, -2));
  const dom = resueltosEn(enRanking, addDays(fecha, -1));
  const malFinDeSemana = wd === 1 && sab !== null && dom !== null && sab + dom < ranking.length;

  const adelantos: [PersonMetrics, PersonMetrics][] = [];
  const empates: [PersonMetrics, PersonMetrics][] = [];
  for (const a of ranking)
    for (const b of ranking) {
      if (a === b) continue;
      if (a.solvedAntes !== null && b.solvedAntes !== null && a.solvedAntes <= b.solvedAntes && a.solved > b.solved && a.hoy.length > 0) adelantos.push([a, b]);
      if (a.id < b.id && a.solved === b.solved) empates.push([a, b]);
    }

  const primerDia = evaluables.length === 0 && ranking.some((p) => p.baseline);
  // Días que cubre de verdad el mensaje: el primer día, o si nadie tiene datos de antes, es solo hoy.
  const ventanaReal = primerDia || evaluables.length === 0 ? 1 : Math.min(ventana, Math.max(...evaluables.map((p) => p.diasPeriodo)));

  const lider = ranking[0] ?? null;
  const ultimo = ranking.length > 1 ? ranking.at(-1)! : null;
  const rezagado = [...noCumplieron].sort((a, b) => a.solved - b.solved || b.diasSinResolver - a.diasSinResolver)[0] ?? null;
  return {
    fecha,
    dia,
    meta,
    weekday: wd,
    esLunes: wd === 1,
    ventana: ventanaReal,
    malFinDeSemana,
    people,
    ranking,
    evaluables,
    cumplieron,
    noCumplieron,
    primerDia,
    seSabeDeTodos,
    diasNadie: seSabeDeTodos ? diasNadie(enRanking, fecha) : 0,
    hayEvento: evaluables.some((p) => p.bandasCerradasHoy.length > 0 || p.primerRatingHoy.length > 0 || p.terminoHoy),
    lider,
    ultimo,
    ventaja: lider && ultimo ? lider.solved - ultimo.solved : 0,
    rezagado,
    ventajaRezagado: lider && rezagado && lider !== rezagado ? lider.solved - rezagado.solved : 0,
    adelantos,
    empates,
    pendientes: ranking.reduce((s, p) => s + (p.total - p.solved), 0),
    totalHoy: evaluables.reduce((s, p) => s + p.hoy.length, 0),
  };
}
