import { ventanaDe } from "./core/metrics";
import { addDays, localNow } from "./core/time";
import type { CohortInput, Item, PersonInput } from "./core/types";

export type Cohort = {
  id: number;
  name: string;
  group_address: string | null;
  coach_address: string | null;
  hora_envio: string;
  zona_horaria: string;
  meta_por_dia: number;
  modo: "ensayo" | "activo";
  fecha_inicio: string;
  /** Días de la semana sin mensaje, ej. '0,6' (0 = domingo). */
  dias_sin_envio: string;
};

export type Person = {
  id: number;
  cohort_id: number;
  name: string;
  /** Otros nombres con los que se puede preguntar por ella, separados por comas. */
  apodos: string;
  list_token: string;
  address: string | null;
  silenciado: number;
  items_json: string | null;
  terminado_en: string | null;
  /** Claves resueltas de una lista que todavía no tiene corte; NULL desde su primer corte. */
  avance_json: string | null;
  /** Lo que leyó el cron después del último corte: {solved, leido}; NULL si no leyó nada desde entonces. */
  hoy_json: string | null;
  /** Primera vez que le escribió al bot por privado: desde ahí se le puede mandar el reporte. */
  inicio_privado: string | null;
};

export function diasSinEnvio(cohort: Pick<Cohort, "dias_sin_envio">): number[] {
  return (cohort.dias_sin_envio ?? "").split(",").filter((x) => x.trim() !== "").map(Number);
}

export async function activeCohorts(db: D1Database): Promise<Cohort[]> {
  return (await db.prepare("SELECT * FROM cohorts WHERE activa = 1 ORDER BY id").all<Cohort>()).results;
}

export async function cohortPeople(db: D1Database, cohortId: number): Promise<Person[]> {
  return (await db.prepare("SELECT * FROM people WHERE cohort_id = ? ORDER BY id").bind(cohortId).all<Person>()).results;
}

/** Las personas de esas cohortes, en una sola consulta (el coach puede tener muchas y D1 limita las consultas). */
export async function personasDe(db: D1Database, cohorts: Cohort[]): Promise<Pick<Person, "id" | "cohort_id" | "name" | "apodos">[]> {
  return (
    await db
      .prepare("SELECT id, cohort_id, name, apodos FROM people WHERE cohort_id IN (SELECT value FROM json_each(?)) ORDER BY cohort_id, id")
      .bind(JSON.stringify(cohorts.map((c) => c.id)))
      .all<Pick<Person, "id" | "cohort_id" | "name" | "apodos">>()
  ).results;
}

/** Fecha del último snapshot de cada cohorte desde su fecha_inicio. La que no tiene ninguno no aparece. */
export async function ultimosCortes(db: D1Database, cohorts: Cohort[]): Promise<Map<number, string>> {
  const { results } = await db
    .prepare(
      `SELECT p.cohort_id, MAX(s.fecha) AS fecha FROM snapshots s JOIN people p ON p.id = s.person_id
         JOIN cohorts c ON c.id = p.cohort_id
        WHERE s.fecha >= c.fecha_inicio AND p.cohort_id IN (SELECT value FROM json_each(?)) GROUP BY p.cohort_id`,
    )
    .bind(JSON.stringify(cohorts.map((c) => c.id)))
    .all<{ cohort_id: number; fecha: string }>();
  return new Map(results.map((r) => [r.cohort_id, r.fecha]));
}

/**
 * Arma la entrada del núcleo: ítems y snapshots de cada persona hasta `fecha`. Los anteriores a
 * fecha_inicio no cuentan: moverla a hoy al dar listas nuevas es empezar de cero sin borrar nada.
 * `hoy` (la fecha local, solo los comandos): cada persona entra con lo último que leyó el cron, aunque no tenga corte.
 */
export async function loadCohortInput(db: D1Database, cohort: Cohort, fecha: string, hoy?: string): Promise<CohortInput> {
  const people = await cohortPeople(db, cohort.id);
  const rows = (
    await db
      .prepare(
        `SELECT s.person_id, s.fecha, s.solved_json, s.total > 0 AND s.solved >= s.total AS completa FROM snapshots s JOIN people p ON p.id = s.person_id
          WHERE p.cohort_id = ? AND s.fecha >= ? AND s.fecha <= ? ORDER BY s.fecha`,
      )
      .bind(cohort.id, cohort.fecha_inicio, fecha)
      .all<{ person_id: number; fecha: string; solved_json: string; completa: number }>()
  ).results;
  // Quien terminó sale del ranking recién después del mensaje que lo festeja: el del lunes, si terminó en fin de semana.
  const yaFestejado = addDays(fecha, -ventanaDe(fecha, diasSinEnvio(cohort)));
  const input: PersonInput[] = people.map((p) => {
    const suyos = rows.filter((r) => r.person_id === p.id).map((r) => ({ fecha: r.fecha, solved: JSON.parse(r.solved_json) as string[], completa: !!r.completa }));
    // Si ya había terminado una lista, los snapshots de esa no cuentan para la que tiene ahora.
    let i = suyos.length - 1;
    while (suyos[i]?.completa) i--; // la de ahora también puede estar terminada
    while (i >= 0 && !suyos[i].completa) i--;
    const items = p.items_json ? (JSON.parse(p.items_json) as Item[]) : [];
    if (hoy && p.avance_json) {
      const solved = JSON.parse(p.avance_json) as string[];
      // Si ya tenía cortes, son de otra lista: el ritmo de esta empieza hoy.
      return { id: p.id, name: p.name, items, history: [{ fecha, solved }], dataOk: true, sinCorte: true, terminadoEn: null, otraLista: suyos.length ? { desde: fecha, yaResueltos: 0 } : null };
    }
    // Le cambiaron la lista sin terminarla: los cortes con la mayoría de sus resueltos fuera de la de ahora son de la anterior.
    const claves = new Set(items.map((it) => it.key));
    const deOtra = (s: string[]) => s.length > 0 && s.filter((k) => !claves.has(k)).length * 2 > s.length;
    if (claves.size) for (let j = suyos.length - 1; j > i; j--) if (deOtra(suyos[j].solved)) i = j;
    // Todavía no hay ningún corte de la de ahora (persona.ts la copia al asignarla).
    if (i >= 0 && i === suyos.length - 1) return { id: p.id, name: p.name, items, history: [], dataOk: false, terminadoEn: null, otraLista: null };
    const history = suyos.slice(i + 1).map(({ fecha, solved }) => ({ fecha, solved }));
    const antes = new Set(suyos[i]?.solved);
    const otraLista = i >= 0 ? { desde: history[0].fecha, yaResueltos: history[0].solved.filter((k) => antes.has(k)).length } : null;
    const lectura = hoy && p.hoy_json && history.length ? (JSON.parse(p.hoy_json) as { solved: string[]; leido: string }) : null;
    // Después del corte de hoy, lo nuevo ya es del día siguiente.
    const enCurso = hoy && hoy > fecha ? hoy : addDays(fecha, 1);
    const ultimo = new Set(history.at(-1)?.solved);
    const hayNuevos = !!lectura?.solved.some((k) => !ultimo.has(k));
    if (hayNuevos) history.push({ fecha: enCurso, solved: lectura!.solved });
    return {
      id: p.id,
      name: p.name,
      items,
      history,
      dataOk: hayNuevos || history.at(-1)?.fecha === fecha,
      leido: lectura ? localNow(new Date(lectura.leido), cohort.zona_horaria).hhmm : undefined,
      hoy: hayNuevos ? enCurso : undefined,
      terminadoEn: p.terminado_en && p.terminado_en <= yaFestejado ? p.terminado_en : null,
      otraLista,
    };
  });
  return { fecha, fechaInicio: cohort.fecha_inicio, metaPorDia: cohort.meta_por_dia, people: input, diasSinEnvio: diasSinEnvio(cohort) };
}
