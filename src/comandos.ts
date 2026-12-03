import type { Hub, HubUpdate } from "./adapters/hub";
import {
  NOMBRE_LISTO,
  NOMBRE_USO,
  NO_REGISTRADO,
  argumento,
  validarNombre,
  SILENCIO_EN_GRUPO,
  silencio,
  bienvenidaPrivada,
  info,
  parsearComando,
  progresoGrupo,
  progresoPrivado,
  resumenCoach,
  siguiente,
  type CohortInfo,
} from "./core/comandos";
import { cohortMetrics } from "./core/metrics";
import { diasSinEnvio, loadCohortInput, type Cohort, type Person } from "./db";

/**
 * Responde los comandos de pacha-coach desde D1, sin despertar Render.
 * Devuelve el texto de la respuesta, o null si no hay que contestar (texto libre, menciones,
 * o alguien no registrado escribiendo en un grupo).
 */
export async function responderComando(db: D1Database, hub: Hub, u: Partial<HubUpdate>): Promise<string | null> {
  const cmd = parsearComando(u.texto);
  if (!cmd || !u.remitente) return null;
  const enGrupo = u.chat_tipo !== "private";

  const person = await db.prepare("SELECT * FROM people WHERE address = ?").bind(u.remitente).first<Person>();
  const cohort = person
    ? await db.prepare("SELECT * FROM cohorts WHERE id = ?").bind(person.cohort_id).first<Cohort>()
    : await db.prepare("SELECT * FROM cohorts WHERE coach_address = ? AND activa = 1 ORDER BY id").bind(u.remitente).first<Cohort>();
  const esCoach = !person && !!cohort;

  if (!person && !esCoach) {
    // En el grupo a los no registrados se los ignora (en /start, pacha-rag ya contesta algo).
    if (enGrupo) return null;
    const coach = await db.prepare("SELECT coach_address FROM cohorts WHERE activa = 1 AND coach_address IS NOT NULL ORDER BY id").first<{ coach_address: string }>();
    if (coach) await hub.send(coach.coach_address, `⚠️ ${u.nombre ?? "Alguien"} escribió /${cmd} en privado y no está registrado en ninguna cohorte.`).catch(() => {});
    return NO_REGISTRADO;
  }

  // Ya le escribió al bot por privado: desde ahora Telegram deja mandarle el reporte privado.
  if (person && !enGrupo) {
    await db.prepare("UPDATE people SET inicio_privado = COALESCE(inicio_privado, datetime('now')) WHERE id = ?").bind(person.id).run();
  }

  if (cmd === "nombre") {
    if (esCoach) return "Tú eres el coach: a ti te digo coach 😄";
    const nuevo = argumento(u.texto);
    if (!nuevo) return NOMBRE_USO(person!.name);
    const error = validarNombre(nuevo);
    if (error) return error;
    const ocupado = await db
      .prepare("SELECT 1 FROM people WHERE cohort_id = ? AND id <> ? AND lower(name) = lower(?)")
      .bind(person!.cohort_id, person!.id, nuevo)
      .first();
    if (ocupado) return `Ya hay alguien a quien le digo ${nuevo}. Elige otro.`;
    await db.prepare("UPDATE people SET name = ? WHERE id = ?").bind(nuevo, person!.id).run();
    return NOMBRE_LISTO(nuevo);
  }

  if (cmd === "silencio") {
    if (enGrupo) return SILENCIO_EN_GRUPO;
    if (esCoach) return "Tú no recibes reporte privado, coach: te llega todo por el grupo 😄";
    const r = await db
      .prepare("UPDATE people SET silenciado = 1 - silenciado WHERE id = ? RETURNING silenciado")
      .bind(person!.id)
      .first<{ silenciado: number }>();
    return silencio(r!.silenciado === 1);
  }

  const c: CohortInfo = { horaEnvio: cohort!.hora_envio, meta: cohort!.meta_por_dia, diasSinEnvio: diasSinEnvio(cohort!) };
  if (cmd === "info") return info(c, enGrupo);

  const ultimo = await db
    .prepare("SELECT MAX(s.fecha) AS f FROM snapshots s JOIN people p ON p.id = s.person_id WHERE p.cohort_id = ?")
    .bind(cohort!.id)
    .first<{ f: string | null }>();
  if (!ultimo?.f) return `Todavía no tengo datos: el primer corte es hoy a las ${c.horaEnvio}.`;
  const m = cohortMetrics(await loadCohortInput(db, cohort!, ultimo.f));

  if (esCoach) {
    if (enGrupo) return `📋 ${m.ranking.map((p) => `${p.name} ${p.solved}/${p.total}`).join(" · ")}`;
    return cmd === "siguiente" ? `Tú no tienes lista, coach 😄\n\n${resumenCoach(m, c)}` : resumenCoach(m, c);
  }

  const p = m.people.find((x) => x.id === person!.id)!;
  if (cmd === "siguiente") return siguiente(p, m, c, enGrupo);
  if (enGrupo) return progresoGrupo(p, m);
  return cmd === "start" ? bienvenidaPrivada(p, c) : progresoPrivado(p, m, c);
}
