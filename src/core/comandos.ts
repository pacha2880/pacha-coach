import { NOMBRE_DIA } from "./header";
import type { CohortMetrics, PersonMetrics } from "./metrics";
import { mesAnio, weekday } from "./time";

/** Comandos que responde pacha-coach. Todo lo demás (texto libre, menciones) no es suyo. */
export const COMANDOS = ["start", "info", "progreso", "siguiente", "silencio", "nombre"] as const;
export type Comando = (typeof COMANDOS)[number];

/** "/progreso@pacha_coach_bot algo" → "progreso". null si no es uno de los nuestros. */
export function parsearComando(texto: string | null | undefined): Comando | null {
  const m = /^\/(\w+)(?:@\w+)?(?:\s|$)/.exec((texto ?? "").trim());
  const cmd = m?.[1].toLowerCase();
  return (COMANDOS as readonly string[]).includes(cmd ?? "") ? (cmd as Comando) : null;
}

/** Lo que va después del comando: "/nombre@bot  Javier Pérez " → "Javier Pérez". */
export function argumento(texto: string | null | undefined): string {
  return ((texto ?? "").trim().match(/^\/\w+(?:@\w+)?\s+([\s\S]*)$/)?.[1] ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Un nombre válido: 2 a 20 letras (con espacios, guion o apóstrofo), sin números ni emojis.
 * Sin números porque la validación de las frases del LLM revisa que cada número esté en los datos.
 */
export function validarNombre(nombre: string): string | null {
  if (!/^\p{L}[\p{L} '-]{1,19}$/u.test(nombre)) return "El nombre tiene que tener de 2 a 20 letras, sin números ni emojis. Ejemplo: /nombre Javier";
  return null;
}

export const NOMBRE_USO = (actual: string) => `Te digo ${actual}. Para cambiarlo: /nombre <cómo quieres que te diga>`;
export const NOMBRE_LISTO = (nuevo: string) => `Listo, desde ahora te digo ${nuevo} 👋`;

export type CohortInfo = { horaEnvio: string; meta: number; diasSinEnvio: number[] };

const DIAS_PLURAL = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

const corte = (m: CohortMetrics, c: CohortInfo) => `corte de las ${c.horaEnvio} del ${NOMBRE_DIA[weekday(m.fecha)]}`;

function siguienteLinea(p: PersonMetrics): string {
  const s = p.siguiente;
  if (!s) return "🏁 Ya no te queda nada en la lista. Pídele otra al coach.";
  return `👉 ${s.key} · ${s.name}${s.label ? ` (${s.label})` : ""}\n${s.url}`;
}

function bandas(p: PersonMetrics): string {
  return p.bandas.map((b) => `${b.label} ${b.solved}/${b.total}${b.solved === b.total ? " ✅" : ""}`).join(" · ");
}

function estado(p: PersonMetrics, meta: number): string[] {
  const out: string[] = [];
  if (p.racha >= 2) out.push(`🔥 Racha: ${p.racha} días seguidos cumpliendo`);
  else if (p.diasSinResolver >= 2) out.push(`🫠 ${p.diasSinResolver} días sin resolver`);
  if (p.faltanParaRitmo > 0) out.push(`📉 Te faltan ${p.faltanParaRitmo} para ir a ${meta} por día desde el día 1`);
  else out.push("📈 Vas al día con la meta");
  if (p.solved < p.total && p.proyeccion) out.push(`🗓 A este ritmo terminas en ${mesAnio(p.proyeccion)}`);
  return out;
}

/** /progreso en privado: completo. */
export function progresoPrivado(p: PersonMetrics, m: CohortMetrics, c: CohortInfo): string {
  return [`📊 ${p.name} · ${p.solved}/${p.total} · día ${m.dia}`, ...estado(p, c.meta), `Bandas: ${bandas(p)}`, "", `(${corte(m, c)})`].join("\n");
}

/** /progreso en el grupo: 1 o 2 líneas, porque suma presión pública. */
export function progresoGrupo(p: PersonMetrics, m: CohortMetrics): string {
  const extra = p.racha >= 2 ? `🔥 ${p.racha} días seguidos` : p.diasSinResolver >= 2 ? `🫠 ${p.diasSinResolver} días sin resolver` : p.faltanParaRitmo > 0 ? `le faltan ${p.faltanParaRitmo} para ir al día` : "va al día";
  const puesto = m.ranking.indexOf(p) + 1;
  return `📊 ${p.name} · ${p.solved}/${p.total} · ${extra}${puesto > 0 ? ` · ${puesto}.º de ${m.ranking.length}` : ""}`;
}

/** /siguiente: el próximo problema sin resolver de su lista. */
export function siguiente(p: PersonMetrics, m: CohortMetrics, c: CohortInfo, enGrupo: boolean): string {
  if (enGrupo) return p.siguiente ? `👉 ${p.name}: ${p.siguiente.key} (${p.siguiente.label}) ${p.siguiente.url}` : `🏁 ${p.name} ya terminó la lista`;
  return `${siguienteLinea(p)}\n\n(${corte(m, c)}; si ya lo resolviste, cuenta en el próximo corte)`;
}

/** /start en privado de alguien registrado. */
export function bienvenidaPrivada(p: PersonMetrics, c: CohortInfo): string {
  return [`Hola ${p.name} 👋 Llevas ${p.solved}/${p.total}.`, "Hoy te toca:", siguienteLinea(p), "", `Escribe /progreso para ver tu avance o /info para saber cómo funciono. El reporte del grupo sale a las ${c.horaEnvio}.`].join("\n");
}

/** /silencio: alterna el reporte privado. Solo por privado. */
export function silencio(silenciado: boolean): string {
  return silenciado
    ? "🔕 Listo, no te mando el reporte privado. Escribe /silencio otra vez para volver a recibirlo."
    : "🔔 Listo, vuelves a recibir el reporte privado.";
}
export const SILENCIO_EN_GRUPO = "🔕 /silencio funciona solo por privado: escríbeme a mí directamente.";

export const NO_REGISTRADO = "No te tengo registrado 🤔 Escríbele al coach para que te agregue: t.me/pacha2880";

/** /info: cómo funciona el bot. */
export function info(c: CohortInfo, enGrupo: boolean): string {
  const finde = c.diasSinEnvio.length
    ? ` Los ${[...c.diasSinEnvio].sort((x, y) => ((x + 6) % 7) - ((y + 6) % 7)).map((d) => DIAS_PLURAL[d]).join(" y ")} no mando mensaje, pero cuentan: el reporte siguiente los incluye.`
    : "";
  if (enGrupo) return `🤖 Meta: ${c.meta} problema por día de su lista. Reporte a las ${c.horaEnvio}.${finde}`;
  return [
    "🤖 Soy pacha-coach.",
    `🎯 Meta: al menos ${c.meta} problema por día de tu lista de contest-generator. Todos los días cuentan.`,
    `🕘 Cada día a las ${c.horaEnvio} mando el reporte al grupo.${finde}`,
    `⏰ El día cierra a las ${c.horaEnvio}: lo que resuelvas después cuenta para el día siguiente.`,
    "Comandos: /progreso (tu avance), /siguiente (tu próximo problema), /nombre (cómo te digo), /silencio (apaga o prende tu reporte privado), /info.",
  ].join("\n");
}

/** Para el coach: el ranking de toda la cohorte. */
export function resumenCoach(m: CohortMetrics, c: CohortInfo): string {
  const lineas = m.ranking.map((p, i) => `${i + 1}. ${p.name} · ${p.solved}/${p.total}${p.diasSinResolver >= 2 ? ` · 🫠 ${p.diasSinResolver} días` : p.racha >= 2 ? ` · 🔥 ${p.racha}` : ""}`);
  const fuera = m.people.filter((p) => p.fueraDelRanking).map((p) => `🏁 ${p.name} terminó la lista`);
  return [`📋 Día ${m.dia}`, ...lineas, ...fuera, "", `(${corte(m, c)})`].join("\n");
}

/**
 * Reporte privado diario: corto, con plantillas (sin LLM). Sale junto con el mensaje del grupo.
 * Devuelve null si ese día no hay nada que decirle (sin datos, o ya fuera del ranking).
 */
export function reportePrivado(p: PersonMetrics, m: CohortMetrics): string | null {
  if (!p.dataOk || p.fueraDelRanking) return null;
  const desde = p.diasPeriodo > 1 && p.desde ? ` desde el ${NOMBRE_DIA[weekday(p.desde)]}` : "";
  const meta = m.meta * p.diasPeriodo;
  let hoy: string;
  if (p.baseline) hoy = `📬 Arrancamos: llevas ${p.solved}/${p.total}.`;
  else if (p.terminoHoy) hoy = `🏁 ¡Terminaste la lista! +${p.hoy.length}${desde}. El coach ya está avisado para armarte otra.`;
  else if (p.cumplio) hoy = `✅ Cumpliste: +${p.hoy.length}${desde}.`;
  else if (p.hoy.length > 0) hoy = `🟡 +${p.hoy.length} de ${meta}${desde}. Casi.`;
  else hoy = `🫠 Hoy no resolviste ninguno${desde}.`;

  const lineas = [hoy];
  if (p.racha >= 2) lineas.push(`🔥 Racha: ${p.racha} días seguidos`);
  else if (p.diasSinResolver >= 2) lineas.push(`⏳ Van ${p.diasSinResolver} días sin resolver`);
  for (const b of p.bandasCerradasHoy) lineas.push(`🎯 Cerraste la banda ${b}`);
  if (!p.baseline && !p.terminoHoy) lineas.push(`📊 ${p.solved}/${p.total}${p.faltanParaRitmo > 0 ? ` · te faltan ${p.faltanParaRitmo} para ir al día` : " · vas al día"}`);
  if (p.siguiente && !p.terminoHoy) lineas.push(`👉 Mañana: ${p.siguiente.key} · ${p.siguiente.name}${p.siguiente.label ? ` (${p.siguiente.label})` : ""}`, p.siguiente.url);
  lineas.push("", "(/silencio para dejar de recibir este reporte)");
  return lineas.join("\n");
}
