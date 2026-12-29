import type { CohortMetrics, PersonMetrics } from "./metrics";
import { CERCA_DIAS, diffDays, mesAnio } from "./time";
import type { Tono } from "./types";

type Slots = Record<string, string | number>;

/**
 * Una frase del banco. `slots` dice si aplica hoy y con qué valores: null = no aplica.
 * Las frases sirven como guía de estilo para el LLM y como respaldo si falla.
 */
export type Frase = { id: string; tono: Tono; texto: string; slots: (m: CohortMetrics) => Slots | null };

const siempre = () => ({});
/** Nadie resolvió nada en el período. */
const nadie = (m: CohortMetrics) => (m.seSabeDeTodos && m.cumplieron.length === 0 && m.totalHoy === 0 ? {} : null);
const todos = (m: CohortMetrics) => (m.seSabeDeTodos && m.noCumplieron.length === 0 ? {} : null);
const nadieDias = (m: CohortMetrics) => (nadie(m) && m.diasNadie >= 2 ? { dias: m.diasNadie } : null);

/** El que más días lleva sin resolver; en empate, el que menos resolvió. */
const masFlojo = (ps: PersonMetrics[]) => [...ps].sort((a, b) => b.diasSinResolver - a.diasSinResolver || a.solved - b.solved)[0];
const flojoHoy = (m: CohortMetrics) => (m.noCumplieron.length ? masFlojo(m.noCumplieron) : null);
/** Para las frases que dicen que no hizo nada: el más flojo puede haber resuelto algo sin llegar a la meta (+1 de 3 un lunes). */
const enCero = (m: CohortMetrics): Slots | null => {
  const p = flojoHoy(m);
  return p && p.hoy.length === 0 ? { nombre: p.name } : null;
};

function cerroBanda(m: CohortMetrics): Slots | null {
  const p = m.evaluables.find((x) => x.bandasCerradasHoy.length > 0);
  return p ? { nombre: p.name, rating: p.bandasCerradasHoy.at(-1)! } : null;
}
function primerRating(m: CohortMetrics): Slots | null {
  const p = m.evaluables.find((x) => x.primerRatingHoy.length > 0);
  return p ? { nombre: p.name, rating: p.primerRatingHoy.at(-1)! } : null;
}
function casiBanda(m: CohortMetrics): Slots | null {
  for (const p of m.ranking) {
    const b = p.bandas.find((x) => x.total - x.solved > 0 && x.total - x.solved <= 2);
    if (b) return { nombre: p.name, n: b.total - b.solved, rating: b.label };
  }
  return null;
}
function seBusca(m: CohortMetrics): Slots | null {
  const p = masFlojo(m.evaluables.filter((x) => x.diasSinResolver >= 2));
  if (!p?.ultimoRating) return null;
  const sig = String(Number(p.ultimoRating) + 100);
  return p.bandas.some((b) => b.label === sig) ? { nombre: p.name, rating: p.ultimoRating, rating_siguiente: sig } : null;
}
function lento(m: CohortMetrics): Slots | null {
  const p = [...m.evaluables].filter((x) => x.proyeccion).sort((a, b) => b.proyeccion!.localeCompare(a.proyeccion!))[0];
  // El chiste es que falta muchísimo: si termina en unas semanas, no aplica.
  return p && !p.cumplio && diffDays(p.proyeccion!, m.fecha) > CERCA_DIAS ? { nombre: p.name, fecha: mesAnio(p.proyeccion!) } : null;
}
/** Competitivo presiona al más atrasado de los que hoy no cumplieron, nunca a quien sí cumplió. */
const ventaja = (m: CohortMetrics) =>
  m.lider && m.rezagado && m.ventajaRezagado > 0 ? { lider: m.lider.name, ultimo: m.rezagado.name, ventaja: m.ventajaRezagado, n: m.ventajaRezagado } : null;

export const BANCO: Frase[] = [
  // Alegre
  { id: "alegre-1", tono: "alegre", texto: "Los tres cumplieron hoy. Guarden la captura, esto hay que enmarcarlo.", slots: (m) => (todos(m) && m.cumplieron.length === 3 ? {} : null) },
  { id: "alegre-2", tono: "alegre", texto: "{nombre} cerró la banda de {rating}. Que alguien le avise a Codeforces que suba la dificultad.", slots: cerroBanda },
  { id: "alegre-3", tono: "alegre", texto: "Día perfecto. Si siguen así, voy a tener que buscar frases nuevas.", slots: todos },
  {
    id: "alegre-4",
    tono: "alegre",
    texto: "{nombre} resolvió {n} hoy. Eso ya no es entrenar, es abuso.",
    slots: (m) => {
      const p = [...m.evaluables].sort((a, b) => b.hoy.length - a.hoy.length)[0];
      return p && p.hoy.length >= 2 ? { nombre: p.name, n: p.hoy.length } : null;
    },
  },
  { id: "alegre-5", tono: "alegre", texto: "Primer {rating} de la lista para {nombre}. Hoy se celebra, mañana se sigue.", slots: primerRating },
  { id: "alegre-6", tono: "alegre", texto: "Todos con AC. Hoy el bot se va a dormir tranquilo.", slots: todos },
  {
    id: "alegre-7",
    tono: "alegre",
    texto: "{nombre} terminó la lista. Coach, va a hacer falta otra más difícil.",
    slots: (m) => {
      const p = m.evaluables.find((x) => x.terminoHoy);
      return p ? { nombre: p.name } : null;
    },
  },

  {
    id: "alegre-8",
    tono: "alegre",
    texto: "Ni el fin de semana los paró. Así se hace.",
    slots: (m) => (m.ventana > 1 && todos(m) ? {} : null),
  },

  // Motivador
  { id: "motivador-1", tono: "motivador", texto: "Semana nueva, lista igual de larga. Uno hoy y mañana ya es menos.", slots: (m) => (m.esLunes ? {} : null) },
  {
    id: "motivador-2",
    tono: "motivador",
    texto: "Un problema por día son {total} en {total} días. La matemática está de su lado.",
    slots: (m) => (m.meta === 1 && m.ranking[0]?.total ? { total: m.ranking[0].total } : null),
  },
  { id: "motivador-3", tono: "motivador", texto: "Al de hoy no hay que resolverlo perfecto, solo resolverlo.", slots: siempre },
  { id: "motivador-4", tono: "motivador", texto: "{nombre}, {n} más y cierras la banda de {rating}. Está ahí nomás.", slots: casiBanda },
  { id: "motivador-5", tono: "motivador", texto: "El que hace uno por día le gana al que hace diez un sábado y nada el resto del mes.", slots: siempre },
  { id: "motivador-6", tono: "motivador", texto: "Hoy cualquier AC cuenta. Incluso el que sale al quinto WA.", slots: siempre },

  // Decepcionado
  { id: "decepcionado-1", tono: "decepcionado", texto: "Cero problemas hoy. Yo estaba aquí, listo, con el mensaje de felicitación escrito.", slots: nadie },
  { id: "decepcionado-2", tono: "decepcionado", texto: "Hoy nadie. Me gustaría que hicieran uno por día por lo menos. Por lo menos.", slots: nadie },
  { id: "decepcionado-3", tono: "decepcionado", texto: "Revisé dos veces por si era un error mío. No lo era.", slots: nadie },
  { id: "decepcionado-4", tono: "decepcionado", texto: "Hoy la lista amaneció y anocheció igual. Pobre lista.", slots: nadie },
  { id: "decepcionado-5", tono: "decepcionado", texto: "Tenía preparado un emoji de fuego. Lo vuelvo a guardar.", slots: nadie },
  { id: "decepcionado-6", tono: "decepcionado", texto: "{n} problemas esperando y ni uno se ganó su AC hoy.", slots: (m) => (nadie(m) ? { n: m.pendientes } : null) },

  {
    id: "decepcionado-7",
    tono: "decepcionado",
    texto: "Hubo intentos, pero nadie llegó a la meta. Casi, que es la palabra favorita del que no llegó.",
    slots: (m) => (m.cumplieron.length === 0 && m.totalHoy > 0 ? {} : null),
  },
  {
    id: "decepcionado-8",
    tono: "decepcionado",
    texto: "{nombre} hizo {n} de {meta}. Algo es algo, pero la meta no se negocia.",
    slots: (m) => {
      const p = m.cumplieron.length === 0 ? [...m.evaluables].sort((a, b) => b.hoy.length - a.hoy.length)[0] : null;
      return p && p.hoy.length > 0 ? { nombre: p.name, n: p.hoy.length, meta: m.meta * p.diasPeriodo } : null;
    },
  },

  // Enojado (cómico)
  { id: "enojado-1", tono: "enojado", texto: "{dias} días sin un solo AC en el grupo. Ya estoy considerando hacerme bot de otro grupo.", slots: nadieDias },
  {
    id: "enojado-2",
    tono: "enojado",
    texto: "{nombre}, Codeforces sigue funcionando, lo verifiqué personalmente.",
    slots: (m) => {
      const p = masFlojo(m.noCumplieron.filter((x) => x.diasSinResolver >= 2));
      return p ? { nombre: p.name } : null;
    },
  },
  { id: "enojado-3", tono: "enojado", texto: "A este ritmo {nombre} termina la lista en {fecha}. Yo para esa fecha ya voy a ser obsoleto.", slots: lento },
  { id: "enojado-4", tono: "enojado", texto: "{dias} días. Hasta el compilador los extraña.", slots: nadieDias },
  { id: "enojado-5", tono: "enojado", texto: "Se busca: {nombre}. Visto por última vez resolviendo un {rating}. Recompensa: un {rating_siguiente}.", slots: seBusca },
  { id: "enojado-6", tono: "enojado", texto: "No es que esté enojado. Bueno, sí. {dias} días, gente.", slots: nadieDias },

  {
    id: "enojado-7",
    tono: "enojado",
    texto: "Fin de semana entero sin un solo AC en el grupo. El sábado también era día, eh.",
    slots: (m) => (m.ventana > 1 && nadie(m) && m.totalHoy === 0 ? {} : null),
  },

  // Competitivo
  { id: "competitivo-1", tono: "competitivo", texto: "{lider} ya le saca {ventaja} a {ultimo}. {ultimo}, ¿vas a permitir esto?", slots: ventaja },
  {
    id: "competitivo-2",
    tono: "competitivo",
    texto: "{nombre} pasó a {otro} hoy. El tablero cambió, alguien debería responder.",
    slots: (m) => (m.adelantos[0] ? { nombre: m.adelantos[0][0].name, otro: m.adelantos[0][1].name } : null),
  },
  {
    id: "competitivo-3",
    tono: "competitivo",
    texto: "{lider} va primero y no parece cansado. Los demás sí.",
    slots: (m) => (m.lider && m.ranking.length > 1 && m.lider.solved > m.ranking[1].solved && m.lider.cumplio ? { lider: m.lider.name } : null),
  },
  { id: "competitivo-4", tono: "competitivo", texto: "Faltan {n} para que {ultimo} alcance a {lider}. Nada que un fin de semana no arregle.", slots: ventaja },
  {
    id: "competitivo-5",
    tono: "competitivo",
    texto: "Hoy {nombre} hizo lo que {otro} no. Solo lo dejo anotado.",
    slots: (m) => (m.cumplieron[0] && m.noCumplieron[0] ? { nombre: m.cumplieron[0].name, otro: flojoHoy(m)!.name } : null),
  },
  {
    id: "competitivo-6",
    tono: "competitivo",
    texto: "Empate entre {a} y {b}. El primero que resuelva mañana se queda con el honor.",
    slots: (m) => (m.empates[0] ? { a: m.empates[0][0].name, b: m.empates[0][1].name } : null),
  },

  // Sarcástico (siempre con alguien que hoy no cumplió)
  { id: "sarcastico-1", tono: "sarcastico", texto: "{nombre} se tomó el día. Merecido, supongo. ¿De qué?, no sé.", slots: enCero },
  {
    id: "sarcastico-2",
    tono: "sarcastico",
    texto: "{nombre} lleva {dias} días descansando. Debe estar pensando muy profundo un 1600.",
    slots: (m) => {
      const p = flojoHoy(m);
      return p && p.diasSinResolver >= 2 ? { nombre: p.name, dias: p.diasSinResolver } : null;
    },
  },
  { id: "sarcastico-3", tono: "sarcastico", texto: "{nombre} hoy decidió apoyar desde la tribuna.", slots: enCero },
  { id: "sarcastico-4", tono: "sarcastico", texto: "Interesante estrategia la de {nombre}: no resolver para que la lista dure más.", slots: enCero },
  { id: "sarcastico-5", tono: "sarcastico", texto: "{nombre}, la lista no se resuelve sola. Lo intenté.", slots: (m) => (flojoHoy(m) ? { nombre: flojoHoy(m)!.name } : null) },
  {
    id: "sarcastico-6",
    tono: "sarcastico",
    texto: "{nombre} entrena la técnica más avanzada: el problema que se resuelve solo si lo miras mucho.",
    slots: enCero,
  },
  {
    id: "sarcastico-7",
    tono: "sarcastico",
    texto: "{nombre} se tomó el finde completo. Y el lunes también, por las dudas.",
    slots: (m) => {
      const p = flojoHoy(m);
      return m.ventana > 1 && p && p.hoy.length === 0 ? { nombre: p.name } : null;
    },
  },
];

export function rellenar(texto: string, slots: Slots): string {
  return texto.replace(/\{(\w+)\}/g, (_, k) => String(slots[k] ?? `{${k}}`));
}

/** Frases del tono que aplican hoy, ya rellenadas. */
export function frasesAplicables(tono: Tono, m: CohortMetrics): { id: string; texto: string }[] {
  const out: { id: string; texto: string }[] = [];
  for (const f of BANCO) {
    if (f.tono !== tono) continue;
    const s = f.slots(m);
    if (s) out.push({ id: f.id, texto: rellenar(f.texto, s) });
  }
  return out;
}

/**
 * Elige una frase del banco al azar sin repetir las usadas en los últimos 14 días.
 * `recientes` va del más viejo al más nuevo. Si todas se usaron, toma la usada hace más tiempo.
 * Si el tono no tiene ninguna que aplique, cae a motivador, que siempre tiene frases sin huecos.
 */
export function elegirDelBanco(tono: Tono, m: CohortMetrics, recientes: string[], rand: () => number): { id: string; texto: string } {
  let ops = frasesAplicables(tono, m);
  if (ops.length === 0) ops = frasesAplicables("motivador", m);
  const frescas = ops.filter((o) => !recientes.includes(o.id));
  if (frescas.length) return frescas[Math.floor(rand() * frescas.length)];
  return ops.reduce((a, b) => (recientes.lastIndexOf(b.id) < recientes.lastIndexOf(a.id) ? b : a));
}
