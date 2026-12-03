import type { CohortMetrics } from "./metrics";
import type { Tono } from "./types";

/**
 * Tonos que aplican hoy, en orden de preferencia (reglas de RECORDATORIOS.md + decisiones del 29 nov):
 * 1. Alguien cerró una banda, logró su primer problema de un rating o terminó la lista → alegre
 * 2. Todos cumplieron → alegre
 * 3. Nadie cumplió por 2 días o más → enojado
 * 4. Nadie cumplió hoy → decepcionado
 * 5. Algunos sí y otros no → sarcástico si alguno de los que no lleva 2+ días sin resolver; si no, competitivo
 * 6. Lunes, si la cohorte también manda el fin de semana: motivador gana a decepcionado, enojado y
 *    sarcástico (y a competitivo si el finde fue malo). Si el fin de semana no hay mensajes, el lunes
 *    cubre sábado a lunes y se juzga como cualquier día: ahí sí se queja del finde.
 * Motivador queda siempre al final como último recurso.
 */
export function tonosCandidatos(m: CohortMetrics): Tono[] {
  if (m.primerDia || m.evaluables.length === 0) return ["motivador"];

  const out: Tono[] = [];
  if (m.hayEvento) out.push("alegre");
  if (m.noCumplieron.length === 0) out.push("alegre");
  if (m.cumplieron.length === 0) {
    if (m.diasNadie >= 2) out.push("enojado");
    out.push("decepcionado");
  }
  if (m.cumplieron.length > 0 && m.noCumplieron.length > 0) {
    const flojo = m.noCumplieron.some((p) => p.diasSinResolver >= 2);
    out.push(...(flojo ? (["sarcastico", "competitivo"] as Tono[]) : (["competitivo", "sarcastico"] as Tono[])));
  }

  if (m.esLunes && m.ventana === 1) {
    const negativos: Tono[] = ["decepcionado", "enojado", "sarcastico"];
    if (m.malFinDeSemana) negativos.push("competitivo");
    const i = out.findIndex((t) => negativos.includes(t));
    if (i >= 0) out.splice(i, 0, "motivador");
  }
  out.push("motivador");
  return [...new Set(out)];
}

/**
 * Elige el tono del día. `previos` son los tonos de los últimos mensajes, el más reciente primero.
 * Si un tono salió en los 2 últimos mensajes, se usa el siguiente que aplique.
 * Excepción: un evento (banda cerrada, primer rating, lista terminada) siempre se festeja.
 */
export function elegirTono(m: CohortMetrics, previos: (Tono | null | undefined)[]): { tono: Tono; candidatos: Tono[] } {
  const candidatos = tonosCandidatos(m);
  if (m.hayEvento) return { tono: "alegre", candidatos };
  const repetido = (t: Tono) => previos[0] === t && previos[1] === t;
  return { tono: candidatos.find((t) => !repetido(t)) ?? candidatos[0], candidatos };
}
