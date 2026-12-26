/**
 * Mensaje de bienvenida con el reporte de arranque, armado con las listas reales de hoy.
 * La cohorte y sus personas se leen de la D1 remota (--local: de la local).
 *
 *   npx tsx scripts/bienvenida.ts [--cohorte 1]                → solo imprime el mensaje
 *   npx tsx scripts/bienvenida.ts --enviar [--para ct_…]       → lo manda por el hub, al grupo de la cohorte
 *                                                                o a --para (lee HUB_URL y HUB_API_KEY de
 *                                                                .dev.vars o del entorno; no los imprime)
 */
import { contestGeneratorSource } from "../src/adapters/lists";
import { httpHub } from "../src/adapters/hub";
import { cohortMetrics } from "../src/core/metrics";
import { faltan } from "../src/core/header";
import { addDays, localNow, weekday } from "../src/core/time";
import type { PersonInput } from "../src/core/types";
import { d1, devVar } from "./d1";

const args = process.argv.slice(2);
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const enviar = args.includes("--enviar");
const local = args.includes("--local");
const cohorteId = Number(opt("--cohorte") ?? 1);
if (!Number.isSafeInteger(cohorteId)) throw new Error("--cohorte debe ser un entero");

type Cohorte = { name: string; group_address: string | null; hora_envio: string; zona_horaria: string; meta_por_dia: number; fecha_inicio: string; dias_sin_envio: string };
const cohorte = d1<Cohorte>(`SELECT * FROM cohorts WHERE id = ${cohorteId}`, local).results[0];
if (!cohorte) throw new Error(`no existe la cohorte ${cohorteId}`);
const personas = d1<{ id: number; name: string; list_token: string }>(
  `SELECT id, name, list_token FROM people WHERE cohort_id = ${cohorteId} ORDER BY id`,
  local,
).results;
if (!personas.length) throw new Error("la cohorte no tiene personas (npm run persona -- agregar …)");

const sinEnvio = cohorte.dias_sin_envio.split(",").filter(Boolean).map(Number);
const source = contestGeneratorSource("https://problemshunter.onrender.com", { backoffMs: [10_000, 30_000] });
const { fecha } = localNow(new Date(), cohorte.zona_horaria);
const people: PersonInput[] = [];
for (const p of personas) {
  const l = await source.fetchList(p.list_token);
  people.push({ id: p.id, name: p.name, items: l.items, history: [{ fecha, solved: l.solved }], dataOk: true });
}
const m = cohortMetrics({ fecha, fechaInicio: cohorte.fecha_inicio, metaPorDia: cohorte.meta_por_dia, people, diasSinEnvio: sinEnvio });

const lineas = [...m.people]
  .sort((a, b) => b.solved - a.solved)
  .map((p) => {
    const falta = p.faltanParaRitmo > 0 ? `le ${faltan(p.faltanParaRitmo)} para ir a ${cohorte.meta_por_dia} por día` : "va al día 🔥";
    return `${p.solved === m.ranking[0].solved ? "🥇" : "📊"} ${p.name} · ${p.solved}/${p.total} · ${falta}`;
  });

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** Cuándo sale el próximo reporte: "Hoy", "Mañana" o "El lunes" (respeta los días sin envío). */
function cuando(): string {
  const { hhmm } = localNow(new Date(), cohorte.zona_horaria);
  for (let d = hhmm < cohorte.hora_envio ? 0 : 1; d < 8; d++) {
    const dia = weekday(addDays(fecha, d));
    if (!sinEnvio.includes(dia)) return d === 0 ? "Hoy" : d === 1 ? "Mañana" : `El ${DIAS[dia]}`;
  }
  return "Pronto";
}

const nombres = personas.map((p) => p.name);
const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}` : nombres[0];
const [y, mes, dia] = cohorte.fecha_inicio.split("-").map(Number);
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const texto = [
  `¡Hola, ${cohorte.name}! 👋`,
  "",
  `Soy pacha-coach. Desde hoy cuido a ${lista}. Mi trabajo: que cada uno avance su lista de Codeforces. Con cariño. Casi siempre.`,
  "",
  `La regla es una sola: al menos ${cohorte.meta_por_dia} problema por día de su lista. A las ${cohorte.hora_envio} les cuento cómo les fue.`,
  "",
  `🗓 Así vamos (día ${m.dia} desde el ${dia} de ${MESES[mes - 1]} de ${y}):`,
  ...lineas,
  "",
  "📬 También me pueden escribir por privado: mándenme /start y cada noche les llega su reporte con el próximo problema. Además tienen /progreso, /siguiente, /nombre (para elegir cómo les digo) e /info.",
  "",
  `Celebro fuerte cada AC y me burlo de la flojera, nunca de ustedes. ${cuando()} a las ${cohorte.hora_envio}, el primer reporte. ¡A darle! 💪`,
].join("\n");

console.log(texto);

if (enviar) {
  const para = opt("--para") ?? cohorte.group_address ?? undefined;
  if (!para?.startsWith("ct_")) throw new Error("la cohorte no tiene group_address: usa --para ct_…");
  const url = devVar("HUB_URL");
  const key = devVar("HUB_API_KEY");
  if (!url || !key) throw new Error("faltan HUB_URL y HUB_API_KEY en .dev.vars o en el entorno");
  await httpHub(url, key).send(para, texto);
  console.log("\n✓ enviado");
}
