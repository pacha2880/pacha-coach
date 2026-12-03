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
  list_token: string;
  address: string | null;
  silenciado: number;
  items_json: string | null;
  terminado_en: string | null;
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

/** Arma la entrada del núcleo: ítems y snapshots de cada persona hasta `fecha`. */
export async function loadCohortInput(db: D1Database, cohort: Cohort, fecha: string): Promise<CohortInput> {
  const people = await cohortPeople(db, cohort.id);
  const rows = (
    await db
      .prepare(
        `SELECT s.person_id, s.fecha, s.solved_json FROM snapshots s JOIN people p ON p.id = s.person_id
          WHERE p.cohort_id = ? AND s.fecha <= ? ORDER BY s.fecha`,
      )
      .bind(cohort.id, fecha)
      .all<{ person_id: number; fecha: string; solved_json: string }>()
  ).results;
  const input: PersonInput[] = people.map((p) => {
    const history = rows
      .filter((r) => r.person_id === p.id)
      .map((r) => ({ fecha: r.fecha, solved: JSON.parse(r.solved_json) as string[] }));
    return {
      id: p.id,
      name: p.name,
      items: p.items_json ? (JSON.parse(p.items_json) as Item[]) : [],
      history,
      dataOk: history.at(-1)?.fecha === fecha,
      terminadoEn: p.terminado_en && p.terminado_en < fecha ? p.terminado_en : null,
    };
  });
  return { fecha, fechaInicio: cohort.fecha_inicio, metaPorDia: cohort.meta_por_dia, people: input, diasSinEnvio: diasSinEnvio(cohort) };
}
