/** Un problema de la lista de una persona. `label` es su banda de rating ("1600"). */
export type Item = { key: string; label: string; name: string; url: string };

/** Lo que el núcleo sabe de una persona: su lista y sus snapshots hasta hoy, en orden. */
export type PersonInput = {
  id: number;
  name: string;
  items: Item[];
  /** Snapshots en orden ascendente de fecha. El último es el de hoy si `dataOk`. */
  history: { fecha: string; solved: string[] }[];
  /** false si hoy no se pudo leer su lista: ese día no se le acusa. */
  dataOk: boolean;
  /** Su lista todavía no tiene corte: `history` es lo último que leyó el cron. */
  sinCorte?: boolean;
  /** Hora local 'HH:MM' en que el cron leyó su lista después del último corte (solo para los comandos). */
  leido?: string;
  /** Resolvió algo después del último corte: el día en curso, que es la fecha del último de `history`. */
  hoy?: string;
  /** Fecha en que terminó la lista, si la terminó antes de hoy. Sale del ranking. */
  terminadoEn?: string | null;
  /** Si ya terminó una lista y esta es otra: su primer día, y cuántos de esta ya traía resueltos de la anterior. */
  otraLista?: { desde: string; yaResueltos: number } | null;
};

export type CohortInput = {
  fecha: string; // día de la cohorte que cierra hoy, 'YYYY-MM-DD'
  fechaInicio: string;
  metaPorDia: number;
  people: PersonInput[];
  /** Días de la semana sin mensaje (0 = domingo … 6 = sábado). El mensaje siguiente los cubre. */
  diasSinEnvio?: number[];
};

export type Tono = "alegre" | "motivador" | "decepcionado" | "enojado" | "competitivo" | "sarcastico";
export const TONOS: Tono[] = ["alegre", "motivador", "decepcionado", "enojado", "competitivo", "sarcastico"];
