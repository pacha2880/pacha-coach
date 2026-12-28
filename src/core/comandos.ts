import { faltan, NOMBRE_DIA } from "./header";
import type { CohortMetrics, PersonMetrics } from "./metrics";
import { cuandoTermina, diffDays, weekday } from "./time";
import type { Item } from "./types";

/** Comandos que responde pacha-coach. Todo lo demás (texto libre, menciones) no es suyo. */
export const COMANDOS = ["start", "info", "progreso", "siguiente", "azar", "silencio", "nombre"] as const;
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

const AUN_SIN_CORTE = "antes del primer corte";
const corte = (m: CohortMetrics, c: CohortInfo) => {
  // La hora de lectura vale para el bloque solo si incluye a todos los que todavía pueden avanzar.
  const activos = m.ranking.filter((p) => !sinLista(p) && !terminada(p));
  if (activos.length && activos.every((p) => p.leido)) return LEIDO(activos[0].leido!);
  return m.people.some((p) => p.datosDe && !p.sinCorte) ? `corte de las ${c.horaEnvio} del ${NOMBRE_DIA[weekday(m.fecha)]}` : AUN_SIN_CORTE;
};
const LEIDO = (hhmm: string) => `leído a las ${hhmm}`;

/** "lunes", o "03/11" si ya pasó una semana y el nombre del día confundiría. */
function diaDe(fecha: string, hoy: string): string {
  if (diffDays(hoy, fecha) < 7) return NOMBRE_DIA[weekday(fecha)];
  const [, mes, dia] = fecha.split("-");
  return `${dia}/${mes}`;
}

/** El corte de los datos de una persona: puede ser más viejo que el de su cohorte si hoy no se leyó su lista. */
const cortePersona = (p: PersonMetrics, m: CohortMetrics, c: CohortInfo) => (p.leido ? LEIDO(p.leido) : p.datosDe && !p.sinCorte ? `corte de las ${c.horaEnvio} del ${diaDe(p.datosDe, m.fecha)}` : AUN_SIN_CORTE);
const datosViejos = (p: PersonMetrics, m: CohortMetrics) => (p.datosDe && p.datosDe !== m.fecha ? `datos del ${diaDe(p.datosDe, m.fecha)}` : null);

/** Sin snapshot, o con la lista vacía: no se sabe nada de su avance (no es que haya terminado). */
export const sinLista = (p: PersonMetrics) => p.datosDe === null || p.total === 0;
/** Para dar un problema alcanza con tener la lista: se copia al asignarla (scripts/persona.ts), antes del primer corte. */
const sinProblemas = (p: PersonMetrics) => p.total === 0;
const terminada = (p: PersonMetrics) => p.total > 0 && p.pendientes.length === 0;

export const SIN_CORTE = (c: CohortInfo, nombre?: string) => `Todavía no tengo datos${nombre ? ` de ${nombre}` : ""}: el primer corte es a las ${c.horaEnvio}.`;
export const SIN_LISTA = (c: CohortInfo, nombre?: string) => `❔ Todavía no tengo ${nombre ? `la lista de ${nombre}` : "tu lista"}: la leo en el corte de las ${c.horaEnvio}.`;

/** Tiene la lista, pero todavía ningún corte de ella: hay problemas para darle, no avance que contar. */
export const SIN_AVANCE = (c: CohortInfo, nombre?: string) => `❔ Todavía no medí ${nombre ? `el avance de ${nombre}` : "tu avance"} en esta lista: empiezo en el corte de las ${c.horaEnvio}.`;
export const sinDatos = (p: PersonMetrics, c: CohortInfo, nombre?: string) => (sinProblemas(p) ? SIN_LISTA : SIN_AVANCE)(c, nombre);

const LISTA_TERMINADA = "🏁 Ya no te queda nada en la lista. Pídele otra al coach.";
const problema = (i: Item) => `${i.key} · ${i.name}${i.label ? ` (${i.label})` : ""}`;

function siguienteLinea(p: PersonMetrics): string {
  const s = p.siguiente;
  return s ? `👉 ${problema(s)}\n${s.url}` : LISTA_TERMINADA;
}

function bandas(p: PersonMetrics): string {
  return p.bandas.map((b) => `${b.label} ${b.solved}/${b.total}${b.solved === b.total ? " ✅" : ""}`).join(" · ");
}

/** `otro`: en tercera persona, para quien pregunta por alguien más. */
function estado(p: PersonMetrics, meta: number, hoy: string, otro = false): string[] {
  if (terminada(p)) return [otro ? "🏁 Ya terminó la lista" : LISTA_TERMINADA];
  const out: string[] = [];
  if (p.racha >= 2) out.push(`🔥 Racha: ${p.racha} días seguidos cumpliendo`);
  else if (p.diasSinResolver >= 2) out.push(`🫠 ${p.diasSinResolver} días sin resolver`);
  if (p.faltanParaRitmo > 0) out.push(`📉 ${otro ? "Le" : "Te"} ${faltan(p.faltanParaRitmo)} para ir a ${meta} por día desde el día 1`);
  else out.push(`📈 ${otro ? "Va" : "Vas"} al día con la meta`);
  if (p.solved < p.total && p.proyeccion) out.push(`🗓 A este ritmo ${otro ? "termina" : "terminas"} ${cuandoTermina(p.proyeccion, hoy)}`);
  return out;
}

/** /progreso en privado: completo. */
export function progresoPrivado(p: PersonMetrics, m: CohortMetrics, c: CohortInfo): string {
  return [`📊 ${p.name} · ${p.solved}/${p.total} · día ${m.dia}`, ...estado(p, c.meta, m.fecha), `Bandas: ${bandas(p)}`, "", `(${cortePersona(p, m, c)})`].join("\n");
}

/** /progreso en el grupo: 1 o 2 líneas, porque suma presión pública. */
export function progresoGrupo(p: PersonMetrics, m: CohortMetrics): string {
  if (terminada(p)) return `🏁 ${p.name} · ${p.solved}/${p.total} · ya terminó la lista`;
  const extra = p.racha >= 2 ? `🔥 ${p.racha} días seguidos` : p.diasSinResolver >= 2 ? `🫠 ${p.diasSinResolver} días sin resolver` : p.faltanParaRitmo > 0 ? `le ${faltan(p.faltanParaRitmo)} para ir al día` : "va al día";
  const conLista = m.ranking.filter((x) => !sinLista(x)); // el mismo puesto que en /progreso todos
  const puesto = conLista.indexOf(p) + 1;
  return `📊 ${p.name} · ${p.solved}/${p.total} · ${extra}${puesto > 0 ? ` · ${puesto}.º de ${conLista.length}` : ""}`;
}

/** /siguiente: el próximo problema sin resolver de su lista. */
export function siguiente(p: PersonMetrics, m: CohortMetrics, c: CohortInfo, enGrupo: boolean): string {
  if (enGrupo) return p.siguiente ? `👉 ${p.name}: ${p.siguiente.key} (${p.siguiente.label}) ${p.siguiente.url}` : `🏁 ${p.name} ya terminó la lista`;
  return `${siguienteLinea(p)}\n\n(${cortePersona(p, m, c)}; si ya lo resolviste, ${p.leido ? "lo veo en unos minutos" : "cuenta en el próximo corte"})`;
}

/** /start en privado de alguien registrado. */
export function bienvenidaPrivada(p: PersonMetrics, c: CohortInfo): string {
  const lista = sinProblemas(p) ? [`Hola ${p.name} 👋`, SIN_LISTA(c)] : [`Hola ${p.name} 👋${p.datosDe ? ` Llevas ${p.solved}/${p.total}.` : ""}`, "Hoy te toca:", siguienteLinea(p)];
  return [...lista, "", `Escribe /progreso para ver tu avance o /info para saber cómo funciono. El reporte del grupo sale a las ${c.horaEnvio}.`].join("\n");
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
    "Comandos: /progreso (tu avance), /siguiente (tu próximo problema), /azar (uno sin resolver al azar; con rating: /azar 1700), /nombre (cómo te digo), /silencio (apaga o prende tu reporte privado), /info.",
    "A /progreso, /siguiente y /azar les puedes poner un nombre o «todos»: /siguiente todos, /azar Mateo 1700.",
  ].join("\n");
}

/** Sin mayúsculas ni tildes, para comparar nombres. El apóstrofo que pone el teclado del celular (’) vale como el recto. */
export function normalizar(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘´`]/g, "'").toLowerCase().trim();
}

/** Personas con ese nombre exacto; si no hay, las que lo tienen como palabra completa ("javier" → "Javier Pérez"). */
export function buscarPersonas<T extends { name: string; apodos?: string }>(gente: T[], nombre: string): T[] {
  const buscado = normalizar(nombre);
  const exactas = gente.filter((p) => normalizar(p.name) === buscado);
  if (exactas.length) return exactas;
  const porApodo = buscado ? gente.filter((p) => tieneApodo(p, nombre)) : [];
  if (porApodo.length) return porApodo;
  const palabras = (s: string) => normalizar(s).split(/[\s-]+/).filter(Boolean);
  const pedidas = palabras(nombre);
  if (!pedidas.length) return [];
  return gente.filter((p) => {
    const suyas = palabras(p.name);
    return pedidas.every((x) => suyas.includes(x));
  });
}

/** ¿Es uno de sus apodos (separados por comas)? */
export const tieneApodo = (p: { apodos?: string }, nombre: string) => (p.apodos ?? "").split(",").some((a) => normalizar(a) === normalizar(nombre));

/** El argumento de /azar: el número es el rating y lo demás el nombre, en cualquier orden. Más de 5 cifras no es un rating (y repetirlo no cabría en un mensaje). */
export function separarRating(arg: string): { nombre: string; rating: string | null } {
  const partes = arg.split(" ").filter(Boolean);
  const esNumero = (x: string) => /^\d{1,5}$/.test(x);
  return { nombre: partes.filter((x) => !esNumero(x)).join(" "), rating: partes.find(esNumero) ?? null };
}

/** Un problema sin resolver al azar (de ese rating, si se pide). `rnd` entra como parámetro para los tests. */
export function alAzar(p: PersonMetrics, rating: string | null, rnd: () => number = Math.random): Item | null {
  const xs = rating ? p.pendientes.filter((i) => i.label === rating) : p.pendientes;
  return xs[Math.floor(rnd() * xs.length)] ?? null;
}

/** Límite de Telegram por mensaje. */
export const MAX_TELEGRAM = 4096;
const CORTADO = "\n\n✂️ Hay más, pero no cabe en un mensaje. Pregúntame por un nombre.";

/** Un tramo de la respuesta. Va por entradas para que, si no cabe, se corte entre personas y no a mitad de un link. */
export type Bloque = { cabeza: string; entradas: string[]; sep: string; pie: string };

/** Junta los bloques sin pasar de `max`. Si corta, conserva el pie (el corte de los datos) y avisa. */
export function unir(bloques: Bloque[], max = MAX_TELEGRAM): string {
  const completo = bloques.map((b) => b.cabeza + b.entradas.join(b.sep) + b.pie).join("\n\n");
  if (completo.length <= max) return completo;
  let out = "";
  for (const b of bloques) {
    let parte = (out ? "\n\n" : "") + b.cabeza;
    for (const [i, e] of b.entradas.entries()) {
      const mas = (i ? b.sep : "") + e;
      if (out.length + parte.length + mas.length + b.pie.length + CORTADO.length > max) return out + (i ? parte + b.pie : "") + CORTADO;
      parte += mas;
    }
    out += parte + b.pie;
  }
  return out;
}

/** Qué problema se pide de cada persona: el próximo, o uno al azar. */
export type Pedido = { cmd: "siguiente" } | { cmd: "azar"; rating: string | null; rnd: () => number };
const elegir = (p: PersonMetrics, x: Pedido) => (x.cmd === "azar" ? alAzar(p, x.rating, x.rnd) : p.siguiente);

/** Hay pendientes, pero ninguno del rating pedido. */
function agotado(p: PersonMetrics, x: Pedido, propio: boolean): string {
  const quedan = [...new Set(p.pendientes.map((i) => i.label).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
  const [te, le] = propio ? ["te", "Te"] : ["le", "Le"];
  return `ya no ${te} queda ninguno de ${x.cmd === "azar" ? x.rating : ""}.${quedan.length ? ` ${le} quedan de: ${quedan.join(", ")}.` : ""}`;
}

/** /azar, o /siguiente de otra persona. En el grupo, 1 línea; en privado, con el corte. */
export function problemaDe(p: PersonMetrics, m: CohortMetrics, c: CohortInfo, x: Pedido, propio: boolean, enGrupo: boolean): string {
  const deTu = propio && !enGrupo; // en el grupo, siempre con nombre: si no, no se sabe a quién le habla el bot
  if (sinProblemas(p)) return SIN_LISTA(c, deTu ? undefined : p.name);
  if (enGrupo && x.cmd === "siguiente") return siguiente(p, m, c, true);
  const pie = (extra = "") => (enGrupo ? "" : `\n\n(${cortePersona(p, m, c)}${extra})`);
  if (terminada(p)) return (deTu ? LISTA_TERMINADA : `🏁 ${p.name} ya terminó la lista`) + pie();
  const it = elegir(p, x);
  if (!it) return (deTu ? agotado(p, x, true).replace(/^y/, "Y") : `${p.name}: ${agotado(p, x, false)}`) + pie();
  const quien = deTu ? "" : `${p.name}: `;
  return `${x.cmd === "azar" ? "🎲" : "👉"} ${quien}${problema(it)}${enGrupo ? " " : "\n"}${it.url}${pie(propio ? "; si ya lo resolviste, pide otro" : "")}`;
}

export function tituloProblemas(x: Pedido): string {
  if (x.cmd === "siguiente") return "📋 Próximo problema de cada uno";
  return `🎲 Un problema${x.rating ? ` de ${x.rating}` : ""} al azar para cada uno`;
}

/** /siguiente todos y /azar todos: una entrada por persona, con link. */
export function bloqueProblemas(m: CohortMetrics, c: CohortInfo, x: Pedido, ids: Set<number>): Bloque {
  const entradas = m.people.filter((p) => ids.has(p.id)).map((p) => {
    if (sinProblemas(p)) return `❔ ${p.name}: todavía no tengo su lista`;
    if (terminada(p)) return `🏁 ${p.name}: ya terminó la lista`;
    const n = p.pendientes.length;
    const quien = `${p.name} (${[faltan(n), datosViejos(p, m)].filter(Boolean).join(", ")})`;
    const it = elegir(p, x);
    return it ? `${quien}: ${problema(it)}\n${it.url}` : `${quien}: ${agotado(p, x, false)}`;
  });
  return { cabeza: "", entradas, sep: "\n", pie: `\n\n(${corte(m, c)})` };
}

/** /progreso de otra persona: lo mismo que ve ella, en tercera persona. */
export function progresoDe(p: PersonMetrics, m: CohortMetrics, c: CohortInfo, enGrupo: boolean): string {
  if (sinLista(p)) return sinDatos(p, c, p.name);
  if (enGrupo) return progresoGrupo(p, m);
  return [`📊 ${p.name} · ${p.solved}/${p.total} · día ${m.dia}`, ...estado(p, c.meta, m.fecha, true), `Bandas: ${bandas(p)}`, "", `(${cortePersona(p, m, c)})`].join("\n");
}

/** /progreso todos (y el coach, que no tiene lista): el ranking. `ids` deja solo a algunos, con su puesto real. */
export function bloqueRanking(m: CohortMetrics, c: CohortInfo, ids: Set<number>): Bloque {
  const linea = (p: PersonMetrics) =>
    [
      `${p.name} · ${p.solved}/${p.total}`,
      terminada(p) ? "🏁 terminó la lista" : p.diasSinResolver >= 2 ? `🫠 ${p.diasSinResolver} días` : p.racha >= 2 ? `🔥 ${p.racha}` : null,
      datosViejos(p, m),
    ].filter(Boolean).join(" · ");
  const conPuesto = m.ranking.filter((p) => !sinLista(p)).map((p, i) => ({ p, texto: `${i + 1}. ${linea(p)}` }));
  const fuera = m.people.filter((p) => p.fueraDelRanking && !sinLista(p)).map((p) => ({ p, texto: `🏁 ${p.name} terminó la lista` }));
  const sin = m.people.filter(sinLista).map((p) => ({ p, texto: `❔ ${p.name} · ${sinProblemas(p) ? "todavía no tengo su lista" : "todavía sin corte"}` }));
  return {
    cabeza: `📋 Día ${m.dia}\n`,
    entradas: [...conPuesto, ...fuera, ...sin].filter((x) => ids.has(x.p.id)).map((x) => x.texto),
    sep: "\n",
    pie: `\n\n(${corte(m, c)})`,
  };
}

/** El ranking en el grupo: 1 línea. */
export function lineaRanking(m: CohortMetrics, ids: Set<number>): Bloque {
  const fuera = m.people.filter((p) => p.fueraDelRanking);
  const entradas = [...m.ranking, ...fuera]
    .filter((p) => ids.has(p.id))
    .map((p) => (sinLista(p) ? `${p.name} sin datos` : `${p.name} ${p.solved}/${p.total}${terminada(p) ? " 🏁 terminó" : ""}`));
  return { cabeza: "📋 ", entradas, sep: " · ", pie: "" };
}

/** Nombre que no está entre las personas que puede ver quien pregunta. */
export function noConozco(nombre: string, estan: string[]): string {
  const letras = [...nombre];
  const quien = `No conozco a «${letras.length > 40 ? `${letras.slice(0, 40).join("")}…` : nombre}».`;
  return estan.length ? unir([{ cabeza: `${quien} Están: `, entradas: estan, sep: ", ", pie: "." }]) : quien;
}

/** El coach pregunta sin nombre en un grupo que no es de ninguna de sus cohortes. */
export const GRUPO_SIN_COHORTE = "Este grupo no tiene cohorte: pregúntame por privado.";
/** Un alumno pregunta por otros fuera del grupo de su cohorte: ahí los leería gente de otra. */
export const GRUPO_AJENO = "Este no es el grupo de tu cohorte: por los demás, pregúntame por privado.";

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
  if (!p.baseline && !p.terminoHoy) lineas.push(`📊 ${p.solved}/${p.total}${p.faltanParaRitmo > 0 ? ` · te ${faltan(p.faltanParaRitmo)} para ir al día` : " · vas al día"}`);
  if (p.siguiente && !p.terminoHoy) lineas.push(`👉 Mañana: ${p.siguiente.key} · ${p.siguiente.name}${p.siguiente.label ? ` (${p.siguiente.label})` : ""}`, p.siguiente.url);
  lineas.push("", "(/silencio para dejar de recibir este reporte)");
  return lineas.join("\n");
}
