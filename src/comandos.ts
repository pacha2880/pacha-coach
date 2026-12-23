import type { Hub, HubUpdate } from "./adapters/hub";
import {
  GRUPO_AJENO,
  GRUPO_SIN_COHORTE,
  MAX_TELEGRAM,
  NOMBRE_LISTO,
  NOMBRE_USO,
  NO_REGISTRADO,
  SILENCIO_EN_GRUPO,
  SIN_CORTE,
  sinDatos,
  argumento,
  bienvenidaPrivada,
  bloqueProblemas,
  bloqueRanking,
  buscarPersonas,
  info,
  lineaRanking,
  noConozco,
  normalizar,
  parsearComando,
  problemaDe,
  progresoDe,
  progresoGrupo,
  progresoPrivado,
  separarRating,
  siguiente,
  silencio,
  sinLista,
  tieneApodo,
  tituloProblemas,
  unir,
  validarNombre,
  type Bloque,
  type CohortInfo,
  type Pedido,
} from "./core/comandos";
import { cohortMetrics, type CohortMetrics } from "./core/metrics";
import { localNow } from "./core/time";
import { diasSinEnvio, loadCohortInput, ultimosCortes, personasDe, type Cohort, type Person } from "./db";

/**
 * Responde los comandos de pacha-coach desde D1, sin despertar Render.
 * Devuelve el texto de la respuesta, o null si no hay que contestar (texto libre, menciones,
 * o alguien no registrado escribiendo en un grupo).
 */
export async function responderComando(db: D1Database, hub: Hub, u: Partial<HubUpdate>, rnd: () => number = Math.random, now = new Date()): Promise<string | null> {
  const cmd = parsearComando(u.texto);
  if (!cmd || !u.remitente) return null;
  const enGrupo = u.chat_tipo !== "private";

  const person = await db.prepare("SELECT * FROM people WHERE address = ?").bind(u.remitente).first<Person>();
  // La cohorte del alumno, o todas las activas del coach.
  const cohorts = (
    person
      ? await db.prepare("SELECT * FROM cohorts WHERE id = ?").bind(person.cohort_id).all<Cohort>()
      : await db.prepare("SELECT * FROM cohorts WHERE coach_address = ? AND activa = 1 ORDER BY id").bind(u.remitente).all<Cohort>()
  ).results;
  // Con varias, para /info manda la del grupo donde escribe.
  const cohort = cohorts.find((x) => enGrupo && x.group_address === u.chat) ?? cohorts[0];
  const esCoach = !person && !!cohort;

  if (!person && !esCoach) {
    // En el grupo a los no registrados se los ignora (en /start, pacha-rag ya contesta algo).
    if (enGrupo) return null;
    // Solo con /start: los demás también llegan desde «maestro, …», y sería un aviso por mensaje.
    if (cmd !== "start") return NO_REGISTRADO;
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
    const otros = (await personasDe(db, cohorts)).filter((p) => p.id !== person!.id);
    const ocupado = otros.some((p) => normalizar(p.name) === normalizar(nuevo) || tieneApodo(p, nuevo));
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

  if (cmd === "info") return info(infoDe(cohort), enGrupo);
  return responderLista(db, { cmd, texto: u.texto, chat: u.chat, enGrupo, person, cohorts, rnd, now });
}

const infoDe = (cohort: Cohort): CohortInfo => ({ horaEnvio: cohort.hora_envio, meta: cohort.meta_por_dia, diasSinEnvio: diasSinEnvio(cohort) });

type Consulta = {
  cmd: "start" | "progreso" | "siguiente" | "azar";
  texto: string | null | undefined;
  chat: string | undefined;
  enGrupo: boolean;
  /** null si pregunta el coach. */
  person: Person | null;
  cohorts: Cohort[];
  rnd: () => number;
  now: Date;
};

/** /progreso, /siguiente y /azar (y /start, que nunca lleva argumento): de quién se pregunta y su respuesta. */
async function responderLista(db: D1Database, q: Consulta): Promise<string> {
  const { cmd, enGrupo, person, cohorts } = q;
  const arg = cmd === "start" ? "" : argumento(q.texto);
  const { nombre, rating } = separarRating(arg); // el número solo le sirve a /azar; en los demás se ignora
  const pideTodos = normalizar(nombre) === "todos" || (!person && !nombre); // el coach no tiene lista propia
  const pedido: Pedido = cmd === "azar" ? { cmd, rating, rnd: q.rnd } : { cmd: "siguiente" };

  // Las cohortes que se pueden mostrar enteras en este chat: en un grupo, solo la suya.
  const deAqui = cohorts.filter((x) => (enGrupo ? !!x.group_address && x.group_address === q.chat : true));
  const gente = await personasDe(db, cohorts);
  // Un alumno ve a su cohorte; si es individual (sin grupo) o escribe en un grupo ajeno, solo a sí mismo.
  const veCohorte = !person || (!!cohorts[0].group_address && deAqui.length > 0);
  const visibles = veCohorte ? gente : gente.filter((p) => p.id === person.id);
  const mostrables = person ? visibles : visibles.filter((p) => deAqui.some((x) => x.id === p.cohort_id));

  let elegidos = mostrables;
  if (!pideTodos) {
    // Primero la gente de este chat: en un grupo, «Mateo» es el de ese grupo y no un tocayo de otra cohorte del coach.
    const aqui = nombre ? buscarPersonas(mostrables, nombre) : visibles.filter((p) => p.id === person!.id);
    elegidos = aqui.length ? aqui : buscarPersonas(visibles, nombre);
  }
  if (!person && pideTodos && !deAqui.length) return GRUPO_SIN_COHORTE;
  if (!veCohorte && enGrupo && cohorts[0].group_address && (pideTodos || !elegidos.length)) return GRUPO_AJENO;
  if (!pideTodos && !elegidos.length) return noConozco(nombre, mostrables.map((p) => p.name));

  const ids = new Set(elegidos.map((p) => p.id));
  const alcance = pideTodos ? (person ? cohorts : deAqui) : cohorts.filter((x) => elegidos.some((p) => p.cohort_id === x.id));
  // Una sola persona: ella misma, o alguien por su nombre.
  const propio = !!person && elegidos.length === 1 && elegidos[0].id === person.id;
  const problemas = cmd === "siguiente" || cmd === "azar";
  const cortes = await ultimosCortes(db, alcance);
  const grupos = await Promise.all(
    alcance.map(async (cohort) => {
      const fecha = cortes.get(cohort.id);
      const hoy = localNow(q.now, cohort.zona_horaria).fecha;
      const m = cohortMetrics(await loadCohortInput(db, cohort, fecha ?? (hoy > cohort.fecha_inicio ? hoy : cohort.fecha_inicio), true));
      // Sin ningún corte: el avance es el que leyó el cron; si todavía no lo leyó, con la lista alcanza para dar problemas.
      const daProblemas = problemas || (cmd === "start" && propio && !enGrupo);
      const sirve = !!fecha || m.people.some((p) => ids.has(p.id) && p.total > 0 && (p.datosDe || daProblemas));
      return { cohort, c: infoDe(cohort), m: sirve ? m : null };
    }),
  );
  if (propio || (!pideTodos && elegidos.length === 1)) {
    const { c, m } = grupos[0];
    if (!m) return SIN_CORTE(c, propio ? undefined : elegidos[0].name);
    const p = m.people.find((x) => x.id === elegidos[0].id)!;
    if (cmd === "azar" || (cmd === "siguiente" && !propio)) return problemaDe(p, m, c, pedido, propio, enGrupo);
    if (!propio) return progresoDe(p, m, c, enGrupo);
    if (cmd === "siguiente" && p.total > 0) return siguiente(p, m, c, enGrupo);
    if (sinLista(p) && (cmd !== "start" || enGrupo)) return sinDatos(p, c, enGrupo ? p.name : undefined);
    if (enGrupo) return progresoGrupo(p, m);
    return cmd === "start" ? bienvenidaPrivada(p, c) : progresoPrivado(p, m, c);
  }

  const varias = grupos.length > 1;
  if (!varias && !grupos[0].m) return SIN_CORTE(grupos[0].c);
  const bloque = (m: CohortMetrics | null, c: CohortInfo): Bloque => {
    if (!m) return { cabeza: "", entradas: [SIN_CORTE(c)], sep: "\n", pie: "" };
    if (problemas) return bloqueProblemas(m, c, pedido, ids);
    return enGrupo && !varias ? lineaRanking(m, ids) : bloqueRanking(m, c, ids);
  };
  const bloques = grupos.map(({ cohort, c, m }, i) => {
    const b = bloque(m, c);
    const titulo = problemas && i === 0 ? `${tituloProblemas(pedido)}${varias ? "\n\n" : "\n"}` : "";
    return { ...b, cabeza: `${titulo}${varias ? `👥 ${cohort.name}\n` : ""}${b.cabeza}` };
  });
  // El hub junta la respuesta de /start con la de pacha-rag en un solo mensaje: se le deja lugar.
  return unir(bloques, cmd === "start" ? 3000 : MAX_TELEGRAM);
}
