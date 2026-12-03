import type { PhraseWriter } from "./adapters/llm";
import { encabezado } from "./core/header";
import type { CohortMetrics } from "./core/metrics";
import { elegirDelBanco } from "./core/phrases";
import { construirPrompt, validarFrase } from "./core/prompt";
import { elegirTono } from "./core/tone";
import type { Tono } from "./core/types";

export type MensajeDelDia = {
  tono: Tono;
  candidatos: Tono[];
  texto: string;
  frase: string;
  fuente: "llm" | "banco";
  fraseId: string | null;
  motivo: string | null;
  tokens?: number;
};

/**
 * Arma el mensaje del grupo: encabezado con datos + frase del LLM, o del banco si el LLM
 * falla o su frase no pasa la validación. El mensaje nunca depende del LLM.
 */
export async function redactar(
  m: CohortMetrics,
  historial: { tonos: (Tono | null)[]; frasesRecientes: string[] },
  writer: PhraseWriter | null,
  rand: () => number = Math.random,
): Promise<MensajeDelDia> {
  const { tono, candidatos } = elegirTono(m, historial.tonos);
  const header = encabezado(m);
  let motivo: string | null = writer ? null : "sin LLM";

  // El primer día no hay con qué comparar y el LLM tiende a opinar igual: sale del banco.
  if (m.primerDia) motivo = "primer día";
  else if (writer) {
    const { system, user, datos } = construirPrompt(m, tono);
    try {
      const r = await writer.write(system, user);
      const v = validarFrase(r.frase, datos);
      if (v.ok) return { tono, candidatos, texto: `${header}\n\n${v.frase}`, frase: v.frase, fuente: "llm", fraseId: null, motivo: null, tokens: r.tokens };
      motivo = v.motivo;
    } catch (e) {
      motivo = e instanceof Error ? e.message : String(e);
    }
  }

  const b = elegirDelBanco(tono, m, historial.frasesRecientes, rand);
  return { tono, candidatos, texto: `${header}\n\n${b.texto}`, frase: b.texto, fuente: "banco", fraseId: b.id, motivo };
}
