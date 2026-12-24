import type { Hub } from "./adapters/hub";
import type { ListSource } from "./adapters/lists";
import type { PhraseWriter } from "./adapters/llm";
import { cohortMetrics } from "./core/metrics";
import { addDays, dueFecha, localNow, weekday } from "./core/time";
import type { Tono } from "./core/types";
import { reportePrivado } from "./core/comandos";
import type { CohortMetrics } from "./core/metrics";
import { activeCohorts, cohortPeople, diasSinEnvio, loadCohortInput, type Cohort } from "./db";
import { redactar } from "./redaccion";
import { leerSinCorte, syncCohort } from "./sync";

export type Deps = {
  db: D1Database;
  source: ListSource;
  writer: PhraseWriter | null;
  hub: Hub;
  now: Date;
  rand?: () => number;
};

/** Groq: 8.000 tokens/min y ~2.500 por llamada → como máximo 2 cohortes por tick de 5 min. */
export const MAX_POR_TICK = 2;

/** Si el hub rechazó el mensaje (429 o 5xx, no llegó a nadie), se reintenta en cada tick durante este rato. */
export const REINTENTO_MIN = 30;
const RECHAZADO = "estado = 'error' AND (motivo = 'hub /send 429' OR motivo LIKE 'hub /send 5%')";
const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Cohortes cuya hora_envio ya pasó hoy y que todavía no tienen fila en sent_log. */
export async function cohortesVencidas(db: D1Database, now: Date): Promise<{ cohort: Cohort; fecha: string }[]> {
  const out: { cohort: Cohort; fecha: string }[] = [];
  const otraVez: typeof out = [];
  for (const cohort of await activeCohorts(db)) {
    const fecha = dueFecha(now, cohort.hora_envio, cohort.zona_horaria);
    if (!fecha) continue;
    const ya = await db.prepare(`SELECT ${RECHAZADO} AS rechazado FROM sent_log WHERE cohort_id = ? AND fecha = ?`).bind(cohort.id, fecha).first<{ rechazado: number }>();
    if (!ya) out.push({ cohort, fecha });
    else if (ya.rechazado && minutos(localNow(now, cohort.zona_horaria).hhmm) - minutos(cohort.hora_envio) <= REINTENTO_MIN) otraVez.push({ cohort, fecha });
  }
  return [...out, ...otraVez]; // los reintentos al final: no le quitan el turno a quien todavía no salió
}

async function historial(db: D1Database, cohortId: number, fecha: string) {
  const rows = (
    await db
      .prepare("SELECT fecha, tono, frase_id FROM sent_log WHERE cohort_id = ? AND fecha < ? AND fecha >= ? AND estado = 'enviado' ORDER BY fecha DESC")
      .bind(cohortId, fecha, addDays(fecha, -14))
      .all<{ fecha: string; tono: Tono | null; frase_id: string | null }>()
  ).results;
  // Los 2 últimos mensajes enviados (el lunes son jueves y viernes si el finde no hay mensaje).
  return {
    tonos: rows.slice(0, 2).map((r) => r.tono),
    frasesRecientes: rows.filter((r) => r.frase_id).map((r) => r.frase_id!).reverse(),
  };
}

/** Procesa una cohorte: snapshot, métricas, tono, frase y envío del mensaje del grupo. */
export async function procesarCohorte(deps: Deps, cohort: Cohort, fecha: string): Promise<"enviado" | "sin_envio" | "omitido" | "error"> {
  const { db } = deps;
  // Reserva el día: si otro tick ya lo tomó, no hace nada (no se manda dos veces).
  const claim = await db
    .prepare(`INSERT INTO sent_log (cohort_id, fecha) VALUES (?, ?) ON CONFLICT DO UPDATE SET estado = 'enviando', motivo = NULL WHERE ${RECHAZADO}`)
    .bind(cohort.id, fecha)
    .run();
  if (!claim.meta.changes) return "omitido";

  try {
    await syncCohort(db, deps.source, cohort, fecha);
    // Días sin envío (p. ej. el fin de semana): solo se guarda el snapshot; el próximo mensaje los cubre.
    if (diasSinEnvio(cohort).includes(weekday(fecha))) {
      await db.prepare("UPDATE sent_log SET estado = 'sin_envio' WHERE cohort_id = ? AND fecha = ?").bind(cohort.id, fecha).run();
      return "sin_envio";
    }
    const m = cohortMetrics(await loadCohortInput(db, cohort, fecha));
    // Todos terminaron y ya se festejó: no hay nada que reportar hasta que alguien reciba otra lista.
    if (m.people.length > 0 && m.ranking.length === 0) {
      await db.prepare("UPDATE sent_log SET estado = 'sin_envio', motivo = 'todos terminaron' WHERE cohort_id = ? AND fecha = ?").bind(cohort.id, fecha).run();
      return "sin_envio";
    }
    // Cohorte sin grupo (alumnos individuales): no hay mensaje grupal ni LLM, solo los reportes privados.
    if (cohort.modo === "activo" && !cohort.group_address) {
      const n = await enviarPrivados(deps, cohort, m);
      await db
        .prepare("UPDATE sent_log SET estado = 'enviado', motivo = ? WHERE cohort_id = ? AND fecha = ?")
        .bind(`sin grupo: ${n} privado(s)`, cohort.id, fecha)
        .run();
      return "enviado";
    }
    const msg = await redactar(m, await historial(db, cohort.id, fecha), deps.writer, deps.rand);
    // En ensayo todo va al coach.
    const para = cohort.modo === "activo" ? cohort.group_address : cohort.coach_address;
    if (!para) throw new Error(`sin dirección para modo ${cohort.modo}`);
    await deps.hub.send(para, msg.texto);
    await db
      .prepare("UPDATE sent_log SET estado = 'enviado', tono = ?, frase_id = ?, fuente = ?, motivo = ?, texto = ? WHERE cohort_id = ? AND fecha = ?")
      .bind(msg.tono, msg.fraseId, msg.fuente, msg.motivo, msg.texto, cohort.id, fecha)
      .run();
    await enviarPrivados(deps, cohort, m);
    return "enviado";
  } catch (e) {
    await db
      .prepare("UPDATE sent_log SET estado = 'error', motivo = ? WHERE cohort_id = ? AND fecha = ?")
      .bind(String(e instanceof Error ? e.message : e).slice(0, 500), cohort.id, fecha)
      .run();
    return "error";
  }
}

/**
 * Reportes privados y aviso al coach si alguien terminó la lista. Un fallo aquí no tumba el día:
 * el mensaje del grupo ya salió.
 * En modo activo, solo a quien ya le escribió al bot por privado y no hizo /silencio.
 * En ensayo, todos van al coach con el nombre delante, para revisarlos.
 */
export async function enviarPrivados(deps: Deps, cohort: Cohort, m: CohortMetrics): Promise<number> {
  let enviados = 0;
  const people = await cohortPeople(deps.db, cohort.id);
  for (const pm of m.people) {
    const person = people.find((x) => x.id === pm.id);
    if (!person) continue;
    try {
      if (pm.terminoHoy && cohort.coach_address) {
        await deps.hub.send(cohort.coach_address, `🏁 ${pm.name} terminó la lista (${pm.total}/${pm.total}). Hay que armarle otra en contest-generator.`);
      }
      const texto = reportePrivado(pm, m);
      if (!texto || person.silenciado) continue;
      if (cohort.modo === "activo") {
        if (!person.address || !person.inicio_privado) continue;
        await deps.hub.send(person.address, texto);
      } else {
        if (!cohort.coach_address) continue;
        await deps.hub.send(cohort.coach_address, `🔒 Privado para ${pm.name}:

${texto}`);
      }
      enviados++;
    } catch (e) {
      console.log(JSON.stringify({ privado: pm.name, error: String(e) }));
    }
  }
  return enviados;
}

/** Un tick del cron: toma hasta MAX_POR_TICK cohortes vencidas. */
export async function tick(deps: Deps) {
  const vencidas = (await cohortesVencidas(deps.db, deps.now)).slice(0, MAX_POR_TICK);
  const out: { cohort: string; fecha: string; resultado: string }[] = [];
  for (const { cohort, fecha } of vencidas) out.push({ cohort: cohort.name, fecha, resultado: await procesarCohorte(deps, cohort, fecha) });
  if (!vencidas.length) await leerSinCorte(deps.db, deps.source, deps.now);
  return out;
}
