/**
 * Alta y cambios de cohortes, directo en la D1 remota de pacha-coach.
 *
 *   npm run cohorte -- listar
 *   npm run cohorte -- crear --nombre "Grupo X" --inicio 2026-12-07 [--hora 21:00] [--zona America/La_Paz]
 *                            [--meta 1] [--sin-envio 0,6] [--modo ensayo|activo] [--coach-de <id de otra cohorte>]
 *   npm run cohorte -- editar <id> [--nombre …] [--inicio …] [--hora …] [--zona …] [--meta …] [--sin-envio …] [--modo …]
 *
 * Una cohorte sin grupo (group_address vacío) solo manda reportes privados: sirve para alumnos individuales.
 * --coach-de copia la dirección del coach de otra cohorte. Las direcciones del grupo las da el hub
 * (`npm run contact` en pacha-hub) y se guardan con `editar <id> --grupo ct_…`. --local usa la D1 local.
 */
import { d1, q } from "./d1";

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Map<string, string | true>();
const posicionales: string[] = [];
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith("--")) {
    posicionales.push(rest[i]);
    continue;
  }
  const next = rest[i + 1];
  flags.set(rest[i].slice(2), next !== undefined && !next.startsWith("--") ? (i++, next) : true);
}
const local = flags.has("local");

function die(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

const texto = (f: string): string | undefined => {
  const v = flags.get(f);
  if (v === true) die(`--${f} necesita un valor`);
  return v;
};

function campos(): Record<string, unknown> {
  const c: Record<string, unknown> = {};
  const nombre = texto("nombre");
  if (nombre !== undefined) c.name = nombre;
  const inicio = texto("inicio");
  if (inicio !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) die("--inicio debe ser YYYY-MM-DD");
    c.fecha_inicio = inicio;
  }
  const hora = texto("hora");
  if (hora !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) die("--hora debe ser HH:MM");
    c.hora_envio = hora;
  }
  const zona = texto("zona");
  if (zona !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zona });
    } catch {
      die(`zona horaria inválida: ${zona}`);
    }
    c.zona_horaria = zona;
  }
  const meta = texto("meta");
  if (meta !== undefined) {
    if (!/^[1-9]\d?$/.test(meta)) die("--meta debe ser un entero positivo");
    c.meta_por_dia = Number(meta);
  }
  const sinEnvio = texto("sin-envio");
  if (sinEnvio !== undefined) {
    if (!/^([0-6](,[0-6])*)?$/.test(sinEnvio)) die("--sin-envio son días 0–6 separados por coma (0 = domingo)");
    c.dias_sin_envio = sinEnvio;
  }
  const modo = texto("modo");
  if (modo !== undefined) {
    if (modo !== "ensayo" && modo !== "activo") die("--modo es ensayo o activo");
    c.modo = modo;
  }
  const grupo = texto("grupo");
  if (grupo !== undefined) {
    if (grupo !== "ninguno" && !/^ct_[0-9a-f]{24}$/.test(grupo)) die("--grupo es una dirección ct_… del hub, o 'ninguno'");
    c.group_address = grupo === "ninguno" ? null : grupo;
  }
  const coachDe = texto("coach-de");
  if (coachDe !== undefined) {
    const r = d1<{ coach_address: string | null }>(`SELECT coach_address FROM cohorts WHERE id = ${Number(coachDe)}`, local).results[0];
    if (!r?.coach_address) die(`la cohorte ${coachDe} no existe o no tiene coach`);
    c.coach_address = r.coach_address;
  }
  return c;
}

if (cmd === "listar") {
  const r = d1(
    `SELECT c.id, c.name AS nombre, c.modo, c.hora_envio AS hora, c.zona_horaria AS zona, c.fecha_inicio AS inicio,
            c.dias_sin_envio AS sin_envio, c.group_address IS NOT NULL AS grupo, c.coach_address IS NOT NULL AS coach,
            (SELECT COUNT(*) FROM people p WHERE p.cohort_id = c.id) AS personas
       FROM cohorts c ORDER BY c.id`,
    local,
  );
  console.table(r.results);
} else if (cmd === "crear") {
  const c = campos();
  if (!c.name) die("falta --nombre");
  if (!c.fecha_inicio) die("falta --inicio YYYY-MM-DD");
  c.hora_envio ??= "21:00";
  c.zona_horaria ??= "America/La_Paz";
  c.modo ??= "ensayo";
  const cols = Object.keys(c);
  const r = d1<{ id: number }>(`INSERT INTO cohorts (${cols.join(", ")}) VALUES (${cols.map((k) => q(c[k])).join(", ")}) RETURNING id`, local);
  console.log(`✓ cohorte ${r.results[0].id} creada (${c.modo}${c.group_address ? "" : ", sin grupo: solo reportes privados"})`);
} else if (cmd === "editar") {
  const id = Number(posicionales[0]);
  if (!Number.isSafeInteger(id)) die("uso: editar <id> [--campo valor …]");
  const c = campos();
  if (!Object.keys(c).length) die("nada que cambiar");
  const r = d1(`UPDATE cohorts SET ${Object.entries(c).map(([k, v]) => `${k} = ${q(v)}`).join(", ")} WHERE id = ${id}`, local);
  if (!r.changes) die(`no existe la cohorte ${id}`);
  console.log(`✓ cohorte ${id} actualizada`);
} else {
  die("uso: cohorte listar | crear … | editar <id> …");
}
