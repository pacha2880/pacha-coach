/**
 * Simula 30 días de mensajes del grupo de prueba e imprime cada uno para revisarlos.
 *
 *   npm run simulate                 → frases del banco (sin red)
 *   npm run simulate -- --llm        → frases de Groq (lee GROQ_API_KEY de .dev.vars), con pausas
 *                                       para no pasar 8.000 tokens/min
 *   npm run simulate -- --seed=7     → otra simulación
 *
 * Escribe también simulacion.md (no se commitea).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import fixture from "../test/fixtures/lista-ejemplo.json";
import { parseList } from "../src/adapters/lists";
import { groqWriter, type PhraseWriter } from "../src/adapters/llm";
import { cohortMetrics } from "../src/core/metrics";
import { addDays, weekday } from "../src/core/time";
import type { PersonInput, Tono } from "../src/core/types";
import { redactar } from "../src/redaccion";

const args = process.argv.slice(2);
const seed = Number(args.find((a) => a.startsWith("--seed="))?.split("=")[1] ?? 2026);
const useLlm = args.includes("--llm");
const DIAS = 30;
const INICIO_BOT = "2026-11-30"; // lunes, día 21 del entrenamiento; primer snapshot
const DIAS_SIN_ENVIO = [0, 6]; // sábado y domingo sin mensaje; el lunes los cubre
const FECHA_INICIO = "2026-11-10";

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(seed);

function readDevVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (!existsSync(".dev.vars")) return undefined;
  const line = readFileSync(".dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^"|"$/g, "") || undefined;
}

let writer: PhraseWriter | null = null;
if (useLlm) {
  const key = readDevVar("GROQ_API_KEY");
  if (!key) {
    console.error("Falta GROQ_API_KEY en .dev.vars (o en el entorno). Corre sin --llm para usar el banco.");
    process.exit(1);
  }
  writer = groqWriter(key, readDevVar("LLM_MODEL") ?? "openai/gpt-oss-120b");
}

// ── Personas simuladas: punto de partida real del 29 nov y un "carácter" distinto cada una ──
const lista = parseList(fixture);
type Sim = { input: PersonInput; solved: string[]; prob: (dia: number, wd: number) => number };
const nuevo = (id: number, name: string, inicial: string[], prob: Sim["prob"]): Sim => ({
  input: { id, name, items: lista.items, history: [], dataOk: true },
  solved: [...inicial],
  prob,
});
const primeros = (n: number) => lista.items.slice(0, n).map((i) => i.key);
const finde = (wd: number) => wd === 0 || wd === 6;

const sims: Sim[] = [
  // Andrea: constante, baja un poco el fin de semana.
  nuevo(1, "Andrea", lista.solved, (_d, wd) => (finde(wd) ? 0.6 : 0.8)),
  // Salomon: a rachas; flojo la primera semana, se engancha después.
  nuevo(2, "Salomon", primeros(5), (d) => (d < 7 ? 0.3 : d < 20 ? 0.65 : 0.5)),
  // Mateo: arranca casi en cero y mejora de a poco.
  nuevo(3, "Mateo", primeros(2), (d) => Math.min(0.15 + d * 0.02, 0.6)),
];

/** Días en que nadie resuelve (para ver decepcionado/enojado) y una caída de datos. */
const BAJON = new Set([9, 10, 11]);
const SIN_DATOS: Record<number, number> = { 15: 2 }; // día → id de persona

function resolverHoy(s: Sim, d: number, wd: number) {
  if (d === 0 || BAJON.has(d) || rand() > s.prob(d, wd)) return;
  const r = rand();
  const n = r < 0.75 ? 1 : r < 0.95 ? 2 : 3;
  for (let i = 0; i < n; i++) {
    const libres = lista.items.filter((it) => !s.solved.includes(it.key));
    if (!libres.length) return;
    // Casi siempre el siguiente de la lista; a veces salta a otro de los próximos 5.
    const pick = rand() < 0.7 ? libres[0] : libres[Math.floor(rand() * Math.min(5, libres.length))];
    s.solved.push(pick.key);
  }
}

const NOMBRE_DIA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const tonos: Tono[] = [];
const frases: { fecha: string; id: string | null }[] = [];
const out: string[] = [`# Simulación de 30 días (semilla ${seed}, ${useLlm ? "Groq" : "banco"})`, ""];
const cuenta: Record<string, number> = {};
let usoLlm = 0;

for (let d = 0; d < DIAS; d++) {
  const fecha = addDays(INICIO_BOT, d);
  const wd = weekday(fecha);
  for (const s of sims) {
    // Si terminó la lista un día anterior, sale del ranking.
    s.input.terminadoEn = s.input.history.find((h) => h.solved.length >= lista.items.length)?.fecha ?? null;
    resolverHoy(s, d, wd);
    const caido = SIN_DATOS[d] === s.input.id;
    if (!caido) s.input.history.push({ fecha, solved: [...s.solved] });
    s.input.dataOk = !caido;
  }

  if (DIAS_SIN_ENVIO.includes(wd)) {
    console.log(`── ${NOMBRE_DIA[wd]} ${fecha} · sin mensaje (solo snapshot)
`);
    out.push(`── ${NOMBRE_DIA[wd]} ${fecha} · sin mensaje`, "");
    continue;
  }
  const m = cohortMetrics({ fecha, fechaInicio: FECHA_INICIO, metaPorDia: 1, people: sims.map((s) => s.input), diasSinEnvio: DIAS_SIN_ENVIO });
  const hace14 = addDays(fecha, -14);
  const msg = await redactar(
    m,
    { tonos: [...tonos].reverse().slice(0, 2), frasesRecientes: frases.filter((f) => f.fecha > hace14 && f.id).map((f) => f.id!) },
    writer,
    rand,
  );
  tonos.push(msg.tono);
  frases.push({ fecha, id: msg.fraseId });
  cuenta[msg.tono] = (cuenta[msg.tono] ?? 0) + 1;
  if (msg.fuente === "llm") usoLlm++;

  const cab = `── ${NOMBRE_DIA[wd]} ${fecha} · tono: ${msg.tono} (candidatos: ${msg.candidatos.join(", ")}) · ${msg.fuente}${msg.fraseId ? ` ${msg.fraseId}` : ""}${msg.motivo && writer ? ` · motivo: ${msg.motivo}` : ""}`;
  console.log(cab);
  console.log(msg.texto);
  console.log();
  out.push("```", cab, msg.texto, "```", "");

  if (writer && msg.tokens) {
    // 8.000 tokens/min: espera lo proporcional a lo que gastó esta llamada, con margen.
    await new Promise((r) => setTimeout(r, Math.ceil((msg.tokens! / 7000) * 60_000)));
  }
}

const resumen = `Tonos: ${Object.entries(cuenta).map(([t, n]) => `${t} ${n}`).join(", ")}${writer ? ` · frases del LLM: ${usoLlm}/${tonos.length}` : ""}`;
console.log(resumen);
out.push(resumen, "");
writeFileSync("simulacion.md", out.join("\n"));
