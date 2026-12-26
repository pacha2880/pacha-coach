import type { CohortMetrics, PersonMetrics } from "./metrics";
import { cuandoTermina, weekday } from "./time";

const item = (it: { key: string; label: string }) => (it.label ? `${it.key} (${it.label})` : it.key);
/** "falta 1", "faltan 3". */
export const faltan = (n: number) => (n === 1 ? "falta 1" : `faltan ${n}`);
export const NOMBRE_DIA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function linea(p: PersonMetrics, m: CohortMetrics): string {
  if (!p.dataOk) return `❔ ${p.name} · hoy no pude leer su lista`;
  if (p.baseline) {
    const falta = p.faltanParaRitmo > 0 ? ` · le ${faltan(p.faltanParaRitmo)} para ir a ${m.meta} por día` : "";
    return `📊 ${p.name} · ${p.solved}/${p.total}${falta}`;
  }
  // Período de más de un día (el lunes, o si faltó un snapshot): se dice desde cuándo.
  const desde = p.diasPeriodo > 1 && p.desde ? ` desde el ${NOMBRE_DIA[weekday(p.desde)]}` : "";
  if (p.hoy.length > 0) {
    const extras: string[] = [];
    for (const b of p.bandasCerradasHoy) extras.push(`🎯 cerró la banda ${b}`);
    for (const r of p.primerRatingHoy) if (!p.bandasCerradasHoy.includes(r)) extras.push(`🆕 primer ${r} de la lista`);
    if (p.terminoHoy) extras.push("🏁 terminó la lista");
    const icono = p.cumplio ? "✅" : "🟡";
    const de = p.cumplio ? "" : ` de ${m.meta * p.diasPeriodo}`;
    return [`${icono} ${p.name} +${p.hoy.length}${de}${desde} · ${p.hoy.map(item).join(", ")}`, ...extras].join(" · ");
  }
  if (p.diasSinResolver >= 2) return `🫠 ${p.name} · ${p.diasSinResolver} días sin resolver`;
  if (p.proyeccion) return `🫠 ${p.name} · a este ritmo termina la lista ${cuandoTermina(p.proyeccion, m.fecha)}`;
  return `🫠 ${p.name} · sigue en ${p.solved}/${p.total}`;
}

/** Las líneas de datos del mensaje del grupo. Las arma el código, nunca el LLM. */
export function encabezado(m: CohortMetrics): string {
  const meta = `${m.meta} por día`;
  const resumen = m.ventana > 1 ? ` · resumen de ${NOMBRE_DIA[(m.weekday - m.ventana + 1 + 7) % 7]} a ${NOMBRE_DIA[m.weekday]}` : "";
  const lines = [`🗓 Día ${m.dia} · meta: ${meta}${resumen}`];
  // Primero los que resolvieron; después el resto, en el orden de la cohorte.
  const enRanking = m.people.filter((p) => !p.fueraDelRanking);
  const orden = [...enRanking.filter((p) => p.hoy.length > 0), ...enRanking.filter((p) => p.hoy.length === 0)];
  for (const p of orden) lines.push(linea(p, m));
  return lines.join("\n");
}
