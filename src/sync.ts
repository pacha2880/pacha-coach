import type { ListSource } from "./adapters/lists";
import { localNow } from "./core/time";
import { cohortPeople, type Cohort } from "./db";

export type SyncResult = { personId: number; ok: boolean; nuevo: boolean; error?: string }[];

/**
 * Lee la lista de cada persona y guarda el snapshot del día. Idempotente: si ya hay snapshot
 * de esa persona para `fecha`, no vuelve a pedir la lista y conserva el primero.
 * Si una lista no se pudo leer, no se guarda nada para esa persona: ese día no se la acusa.
 */
export async function syncCohort(db: D1Database, source: ListSource, cohort: Cohort, fecha: string): Promise<SyncResult> {
  const people = await cohortPeople(db, cohort.id);
  const out: SyncResult = [];
  for (const p of people) {
    const existing = await db.prepare("SELECT 1 FROM snapshots WHERE person_id = ? AND fecha = ?").bind(p.id, fecha).first();
    if (existing) {
      out.push({ personId: p.id, ok: true, nuevo: false });
      continue;
    }
    try {
      const list = await source.fetchList(p.list_token);
      const terminado = list.items.length > 0 && list.solved.length >= list.items.length;
      await db.batch([
        db
          // Si ya no está completa es que le dieron otra (las marcas de una lista nunca retroceden): vuelve al ranking.
          .prepare("UPDATE people SET items_json = ?, avance_json = NULL, hoy_json = NULL, terminado_en = CASE WHEN ? THEN COALESCE(terminado_en, ?) END WHERE id = ?")
          .bind(JSON.stringify(list.items), terminado ? 1 : 0, fecha, p.id),
        db
          .prepare(
            `INSERT INTO snapshots (person_id, fecha, solved_json, solved, total) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (person_id, fecha) DO NOTHING`,
          )
          .bind(p.id, fecha, JSON.stringify(list.solved), list.solved.length, list.items.length),
      ]);
      out.push({ personId: p.id, ok: true, nuevo: true });
    } catch (e) {
      out.push({ personId: p.id, ok: false, nuevo: false, error: String(e) });
    }
  }
  return out;
}

/** De 3 a 7 de la mañana no se lee: contest-generator duerme y no gasta sus horas gratis de Render. */
const DE_NOCHE = (hhmm: string) => hhmm >= "03:00" && hhmm < "07:00";

/**
 * Lee las listas sin terminar para que los comandos no esperen al corte. No crea snapshots: la racha y el
 * reporte se miden como siempre. Una lista sin su primer corte va a people.avance_json; las demás, a people.hoy_json.
 */
export async function leerAvances(db: D1Database, source: ListSource, now: Date): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.list_token, c.zona_horaria,
              p.avance_json IS NOT NULL OR NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.person_id = p.id AND s.fecha >= c.fecha_inicio) AS sin_corte
         FROM people p JOIN cohorts c ON c.id = p.cohort_id
        WHERE c.activa = 1 AND c.fecha_inicio <= ? AND (p.terminado_en IS NULL OR p.avance_json IS NOT NULL)`,
    )
    .bind(now.toISOString().slice(0, 10))
    .all<{ id: number; list_token: string; zona_horaria: string; sin_corte: number }>();
  for (const p of results) {
    if (DE_NOCHE(localNow(now, p.zona_horaria).hhmm)) continue;
    try {
      const { d } = (await db.prepare("SELECT datetime('now') AS d").first<{ d: string }>())!;
      const list = await source.fetchList(p.list_token);
      const columna = p.sin_corte ? "avance_json" : "hoy_json";
      const valor = p.sin_corte ? list.solved : { solved: list.solved, leido: new Date(`${d.replace(" ", "T")}Z`).toISOString() };
      // Si mientras tanto le cambiaron la lista o corrió el corte, esta lectura ya no vale.
      await db
        .prepare(
          `UPDATE people SET items_json = ?, ${columna} = ? WHERE id = ? AND list_token = ?
             AND NOT EXISTS (SELECT 1 FROM snapshots s WHERE s.person_id = people.id AND s.created_at >= ?)`,
        )
        .bind(JSON.stringify(list.items), JSON.stringify(valor), p.id, p.list_token, d)
        .run();
    } catch (e) {
      console.log(JSON.stringify({ avance: p.id, error: String(e) }));
    }
  }
}
