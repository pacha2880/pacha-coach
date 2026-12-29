import { NOMBRE_DIA } from "./header";
import type { CohortMetrics } from "./metrics";
import { frasesAplicables } from "./phrases";
import { cuandoTermina } from "./time";
import type { Tono } from "./types";

const DESCRIPCION: Record<Tono, string> = {
  alegre: "alegre: celebra fuerte lo que lograron, solo los logros que están en los datos",
  motivador: "motivador: el día ya cerró; empuja a resolver uno mañana, sin culpa",
  decepcionado: "decepcionado: nadie llegó a la meta; tristeza teatral, sin regañar. Si alguien resolvió algo, reconócelo y lamenta que no alcanzó",
  enojado: "enojado (cómico): varios días sin que nadie resuelva; enojo exagerado y gracioso",
  competitivo: "competitivo: pica a la persona de a_quien_presionar comparándola con el líder",
  sarcastico: "sarcástico: ironía suave solo con quienes no cumplieron",
};

/** Los datos del día que ve el LLM. Solo esto puede mencionar. */
export function datosDelDia(m: CohortMetrics) {
  const evaluables = new Set(m.evaluables);
  return {
    dia: m.dia,
    meta_por_dia: m.meta,
    primer_dia_del_bot: m.primerDia,
    // El lunes sin mensajes de fin de semana el período es sábado a lunes.
    periodo: m.ventana > 1 ? `de ${NOMBRE_DIA[(m.weekday - m.ventana + 1 + 7) % 7]} a ${NOMBRE_DIA[m.weekday]} (${m.ventana} días; el fin de semana no hubo mensaje)` : "hoy",
    meta_del_periodo: m.meta * m.ventana,
    // "Todos" solo si se pudo leer la lista de todos.
    todos_cumplieron: m.seSabeDeTodos && m.noCumplieron.length === 0,
    cumplieron: m.cumplieron.map((p) => p.name),
    no_cumplieron: m.noCumplieron.map((p) => p.name),
    resueltos_entre_todos_en_el_periodo: m.totalHoy,
    dias_seguidos_sin_que_nadie_resuelva: m.diasNadie,
    personas: m.ranking.map((p) => ({
      nombre: p.name,
      cumplio: evaluables.has(p) ? p.cumplio : null,
      resolvio_en_el_periodo: p.hoy.length,
      problemas: p.hoy.map((i) => ({ id: i.key, rating: Number(i.label) || null })),
      resueltos_en_total: p.solved,
      total_de_la_lista: p.total,
      ...(p.diasSinResolver >= 2 ? { dias_seguidos_sin_resolver: p.diasSinResolver } : {}),
      ...(p.racha >= 2 ? { racha_de_dias_cumpliendo: p.racha } : {}),
      ...(!p.cumplio && p.proyeccion ? { a_este_ritmo_termina_la_lista: cuandoTermina(p.proyeccion, m.fecha) } : {}),
      ...(p.bandasCerradasHoy.length ? { cerro_la_banda: p.bandasCerradasHoy.map(Number) } : {}),
      ...(p.primerRatingHoy.length ? { primer_problema_de_rating_en_esta_lista: p.primerRatingHoy.map(Number) } : {}),
      ...(p.terminoHoy ? { termino_la_lista: true } : {}),
      ...(!p.dataOk ? { sin_datos_hoy: true } : {}),
    })),
    lider: m.lider?.name ?? null,
    a_quien_presionar: m.rezagado?.name ?? null,
    ventaja_del_lider_sobre_el: m.ventajaRezagado || null,
  };
}

/** Solo frases del banco que aplican hoy, ya rellenadas: así el LLM no copia una que no corresponde. */
function ejemplosDeHoy(m: CohortMetrics, tono: Tono): string[] {
  const ops = frasesAplicables(tono, m).map((f) => f.texto);
  return ops.length ? ops : frasesAplicables("motivador", m).map((f) => f.texto);
}

export function construirPrompt(m: CohortMetrics, tono: Tono): { system: string; user: string; datos: ReturnType<typeof datosDelDia> } {
  const datos = datosDelDia(m);
  const system = [
    "Eres el bot de un grupo de amigos que entrenan programación competitiva en Codeforces. Cada noche cierras el día con una frase.",
    "Estilo: humor de grupo de amigos, español de Bolivia, natural y corto. Una o dos oraciones, máximo 200 caracteres.",
    "Reglas:",
    "- Búrlate de la inacción, nunca de la persona. Sin insultos ni groserías.",
    "- Nunca le reclames ni le pidas más a alguien de la lista cumplieron.",
    "- Celebra solo logros que estén en los datos: cerro_la_banda, primer_problema_de_rating_en_esta_lista, termino_la_lista, racha_de_dias_cumpliendo. Si un campo no aparece, ese logro no pasó.",
    "- primer_problema_de_rating_en_esta_lista es el primero de esa lista, no de su vida: di 'su primer 1300 de la lista'.",
    "- Di 'todos' solo si todos_cumplieron es true.",
    "- Escribe los nombres exactamente como vienen, sin agregar ni quitar tildes.",
    "- Usa solo números que aparezcan en los datos. No inventes cifras, fechas ni problemas, y no sumes.",
    "- El día ya terminó: si animas, habla de mañana.",
    "- No digas que alguien no resolvió nada si su resolvio_en_el_periodo es mayor que 0. Si resueltos_entre_todos_en_el_periodo es mayor que 0, nunca digas cero, nadie resolvió ni sin AC.",
    "- No hables de un período más largo que periodo.",
    ...(m.seSabeDeTodos || m.primerDia ? [] : ["- De quien tiene cumplio en null no se sabe si resolvió: no digas nadie ni hables de todo el grupo."]),
    ...(m.primerDia ? ["- Es el primer día del bot: todavía no hay con qué comparar. No digas si hoy hubo o no AC; presenta el reto y anima."] : []),
    ...(m.ventana > 1 ? ["- Es lunes y el fin de semana no hubo mensaje: los datos cubren sábado a lunes. Puedes quejarte de quien no hizo nada el finde."] : []),
    "- Sin comillas, sin emojis, sin hashtags. No repitas las líneas de datos (ya se muestran arriba).",
    `Tono: ${DESCRIPCION[tono]}.`,
    "Ejemplos que encajan con los datos de hoy (guía de estilo; no copies literal):",
    ...ejemplosDeHoy(m, tono).map((e) => `- ${e}`),
    'Responde solo JSON: {"frase": "..."}',
  ].join("\n");
  const user = JSON.stringify({ tono, datos });
  return { system, user, datos };
}

const COMILLAS = /["“”«»]/;
const sinTildes = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

type Datos = ReturnType<typeof datosDelDia>;

/** Valida la frase del LLM. Devuelve la frase limpia o el motivo del rechazo. */
export function validarFrase(raw: unknown, datos: Partial<Datos>): { ok: true; frase: string } | { ok: false; motivo: string } {
  if (typeof raw !== "string") return { ok: false, motivo: "sin frase" };
  let frase = raw.trim().replace(/^["“«']+|["”»']+$/g, "").trim();
  if (!frase) return { ok: false, motivo: "frase vacía" };
  if (frase.length > 300) return { ok: false, motivo: `muy larga (${frase.length})` };
  if (frase.split("\n").length > 2) return { ok: false, motivo: "más de 2 líneas" };
  if (COMILLAS.test(frase)) return { ok: false, motivo: "tiene comillas" };
  if (/[{}]/.test(frase)) return { ok: false, motivo: "dejó huecos sin llenar" };

  const permitidos = new Set(JSON.stringify(datos).match(/\d+/g) ?? []);
  const raros = (frase.match(/\d+/g) ?? []).filter((n) => !permitidos.has(n));
  if (raros.length) return { ok: false, motivo: `número que no está en los datos: ${raros.join(", ")}` };

  // Nombres escritos distinto (p. ej. "Salomón" por "Salomon"): se corrigen, no se rechazan.
  const personas = datos.personas ?? [];
  // También apodos que recortan el nombre ("Salo" → "Salomon"), si no hay ambigüedad.
  frase = frase.replace(/\p{L}+/gu, (w) => {
    const exacto = personas.find((x) => sinTildes(x.nombre) === sinTildes(w));
    if (exacto) return exacto.nombre;
    if (w.length < 4 || w[0] !== w[0].toUpperCase()) return w;
    const prefijo = personas.filter((x) => sinTildes(x.nombre).startsWith(sinTildes(w)));
    return prefijo.length === 1 ? prefijo[0].nombre : w;
  });

  // «Su primer 1300» suena a que es el primero de su vida: los datos solo saben de esta lista.
  frase = frase.replace(/\b(primer (?:problema )?(?:de )?(?:rating )?[1-3]\d00)\b(?! (?:de|en) (?:la|su|esta) lista)/giu, "$1 de la lista");

  // Afirmaciones que contradicen los datos.
  const f = sinTildes(frase);
  if (!datos.todos_cumplieron && /\b(todos|los tres|nadie fallo)\b/.test(f) && /(ac|cumpl|resolv)/.test(f) && !/\bno\b|\bni\b/.test(f))
    return { ok: false, motivo: "dice que todos cumplieron y no es así" };
  const cerraron = personas.filter((p) => "cerro_la_banda" in p);
  if (/banda/.test(f) && /(cerr|complet|subi)/.test(f)) {
    if (cerraron.length === 0) return { ok: false, motivo: "habla de una banda cerrada y nadie cerró" };
    if (/cerraron/.test(f) && cerraron.length < 2) return { ok: false, motivo: "dice que varios cerraron banda" };
  }
  if (/racha/.test(f) && !personas.some((p) => "racha_de_dias_cumpliendo" in p)) return { ok: false, motivo: "habla de una racha que no hay" };
  if (/\bprimer\b/.test(f) && /(rating|[1-3]\d00|problema de)/.test(f) && !personas.some((p) => "primer_problema_de_rating_en_esta_lista" in p))
    return { ok: false, motivo: "habla de un primer rating que no pasó" };

  // "Nadie resolvió" / "sin AC" contra lo que de verdad se resolvió.
  if (datos.primer_dia_del_bot && /(no hubo|sin|cero|ni un)/.test(f) && /\b(ac|problemas?)\b/.test(f)) return { ok: false, motivo: "juzga el primer día" };
  const CERO = /(no hubo (ningun )?ac|cero (problemas|ac)|ni (un|una|uno) (solo |sola )?(ac|problema|solucion)|ni una solucion|sin (un solo )?ac\b|sin resolver nada|nadie (resolvio|se movio)|no resolvio nada|ni uno|sin actividad|sin mover un dedo|no hicieron nada)/;
  const resolvio = (p: (typeof personas)[number]) => (p.resolvio_en_el_periodo ?? 0) > 0;
  // A quien cumplió no se le reclama: su nombre no puede ir junto a un reproche.
  const cumplieron = new Set(datos.cumplieron ?? []);
  for (const oracion of frase.split(/[.!?;]+/)) {
    const o = sinTildes(oracion);
    if (CERO.test(o)) {
      const nombrados = personas.filter((p) => new RegExp(`\\b${sinTildes(p.nombre)}\\b`).test(o));
      if (nombrados.length === 0 && (datos.resueltos_entre_todos_en_el_periodo ?? 0) > 0) return { ok: false, motivo: "dice que nadie resolvió y sí hubo" };
      if (nombrados.length === 0 && personas.some((p) => p.cumplio === null)) return { ok: false, motivo: "dice que nadie resolvió y no se sabe de todos" };
      if (nombrados.length > 0 && nombrados.every(resolvio)) return { ok: false, motivo: `niega lo que resolvió: ${nombrados.map((p) => p.nombre).join(", ")}` };
    }
    if (!/(vas a|ponte|se tomo|sin resolver|descans|dormid|pereza|apoyar desde la tribuna|alcanza)/.test(o)) continue;
    const nombrados = personas.filter((p) => new RegExp(`\\b${sinTildes(p.nombre)}\\b`).test(o)).map((p) => p.nombre);
    if (nombrados.length === 1 && /(se tomo (el|la) |sin resolver|descans|dormid|tribuna)/.test(o) && personas.some((p) => p.nombre === nombrados[0] && resolvio(p)))
      return { ok: false, motivo: `niega lo que resolvió: ${nombrados[0]}` };
    if (nombrados.length === 1 && cumplieron.has(nombrados[0])) return { ok: false, motivo: `le reclama a ${nombrados[0]}, que cumplió` };
  }
  return { ok: true, frase };
}
