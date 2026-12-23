import type { ListSource } from "./adapters/lists";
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
          .prepare("UPDATE people SET items_json = ?, terminado_en = CASE WHEN ? THEN COALESCE(terminado_en, ?) END WHERE id = ?")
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
