/** Fechas como 'YYYY-MM-DD'. La aritmética va en UTC para no depender del reloj local. */

export function addDays(fecha: string, n: number): string {
  const d = new Date(fecha + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** a - b en días. */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000);
}

/** 0 = domingo … 6 = sábado. */
export function weekday(fecha: string): number {
  return new Date(fecha + "T00:00:00Z").getUTCDay();
}

/** Fecha y hora locales de `now` en la zona IANA dada. */
export function localNow(now: Date, timeZone: string): { fecha: string; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { fecha: `${get("year")}-${get("month")}-${get("day")}`, hhmm: `${get("hour")}:${get("minute")}` };
}

/** Si a esta hora ya toca el mensaje de hoy, devuelve el día que cierra; si no, null. */
export function dueFecha(now: Date, horaEnvio: string, timeZone: string): string | null {
  const { fecha, hhmm } = localNow(now, timeZone);
  return hhmm >= horaEnvio ? fecha : null;
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Cuándo termina, con su preposición: con el día si falta poco («el 11 de enero»), si no el mes («en agosto de 2027»). */
export function cuandoTermina(fecha: string, hoy: string): string {
  if (diffDays(fecha, hoy) > CERCA_DIAS) return `en ${mesAnio(fecha)}`;
  const [, m, d] = fecha.split("-").map(Number);
  return `el ${d} de ${MESES[m - 1]}`;
}
export const CERCA_DIAS = 60;

/** '2027-08-14' → 'agosto de 2027' */
export function mesAnio(fecha: string): string {
  const [y, m] = fecha.split("-");
  return `${MESES[Number(m) - 1]} de ${y}`;
}
