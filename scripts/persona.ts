/**
 * Alta, cambios y baja de personas, directo en la D1 remota de pacha-coach.
 *
 *   npm run persona -- listar [--cohorte 1]
 *   npm run persona -- agregar --nombre Ana --lista <token> [--cf handle] [--vjudge handle] [--telegram <id>] [--apodos Anita,Ani] [--cohorte 1]
 *   npm run persona -- editar <id> [--nombre …] [--lista …] [--cf …] [--vjudge …] [--telegram <id>] [--apodos …] [--cohorte …]
 *   npm run persona -- quitar <id> --confirmar
 *
 * --lista lee la lista de contest-generator y la copia en D1: el bot da sus problemas y su avance sin esperar al corte.
 * --apodos reemplaza los que tenía: son otros nombres con los que se puede preguntar por la persona.
 * --telegram pide al hub la dirección opaca (ct_…) de su chat privado y la guarda en people.address:
 * pacha-coach nunca guarda el id de Telegram. --local usa la D1 local en vez de la remota (también en el hub).
 */
import { contestGeneratorSource } from "../src/adapters/lists";
import { d1, direccionHub, q } from "./d1";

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
const texto = (f: string): string | undefined => {
  const v = flags.get(f);
  if (v === true) die(`--${f} necesita un valor`);
  return v;
};

function die(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function entero(v: string | undefined, nombre: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isSafeInteger(n)) die(`${nombre} debe ser un entero`);
  return n;
}

function validar(campos: Record<string, unknown>) {
  const nombre = campos.name as string | undefined;
  if (nombre !== undefined && !/^\p{L}[\p{L} '-]{1,19}$/u.test(nombre)) die("el nombre debe tener de 2 a 20 letras");
  for (const a of ((campos.apodos as string | undefined) ?? "").split(",").filter(Boolean))
    if (!/^\p{L}[\p{L} '-]{1,19}$/u.test(a)) die(`apodo inválido: «${a}» (de 2 a 20 letras, separados por comas)`);
  const lista = campos.list_token as string | undefined;
  if (lista !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(lista)) die("token de lista inválido");
}

async function camposDeFlags(): Promise<Record<string, unknown>> {
  const campos: Record<string, unknown> = {};
  if (flags.has("nombre")) campos.name = texto("nombre");
  if (flags.has("lista")) campos.list_token = texto("lista");
  if (flags.has("cf")) campos.cf = texto("cf");
  if (flags.has("vjudge")) campos.vjudge = texto("vjudge");
  if (flags.has("apodos")) campos.apodos = texto("apodos")!.split(",").map((a) => a.trim()).filter(Boolean).join(",");
  if (flags.has("cohorte")) campos.cohort_id = entero(texto("cohorte"), "--cohorte");
  const tg = entero(texto("telegram"), "--telegram");
  if (tg !== undefined) {
    if (tg <= 0) die("--telegram es el id de un usuario (positivo), no de un grupo");
    campos.address = direccionHub(tg, local);
  }
  validar(campos);
  if (campos.list_token) {
    const lista = await contestGeneratorSource("https://problemshunter.onrender.com").fetchList(campos.list_token as string).catch((e) => die(`no pude leer esa lista: ${e.message}`));
    if (!lista.items.length) die("esa lista está vacía");
    campos.items_json = JSON.stringify(lista.items);
    campos.avance_json = JSON.stringify(lista.solved);
    console.log(`  lista de ${lista.items.length} problemas, empieza con ${lista.items[0].key}`);
  }
  return campos;
}

if (cmd === "listar") {
  const cohorte = entero(texto("cohorte"), "--cohorte");
  const { results } = d1(
    `SELECT p.id, p.cohort_id AS cohorte, p.name AS nombre, p.apodos, p.cf, p.vjudge, p.list_token AS lista,
            CASE WHEN p.address IS NULL THEN '' ELSE 'sí' END AS privado, p.silenciado
       FROM people p ${cohorte !== undefined ? `WHERE p.cohort_id = ${cohorte}` : ""} ORDER BY p.cohort_id, p.id`,
    local,
  );
  console.table(results);
} else if (cmd === "agregar") {
  const campos = await camposDeFlags();
  if (!campos.name || !campos.list_token) die("agregar necesita --nombre y --lista");
  campos.cohort_id ??= 1;
  const cols = Object.keys(campos);
  const { results } = d1(
    `INSERT INTO people (${cols.join(", ")}) VALUES (${cols.map((c) => q(campos[c])).join(", ")}) RETURNING id`,
    local,
  );
  console.log(`✓ ${campos.name} agregada/o con id ${(results[0] as { id: number }).id}`);
} else if (cmd === "editar") {
  const id = entero(posicionales[0], "el id");
  if (id === undefined) die("editar necesita el id (ver: npm run persona -- listar)");
  const campos = await camposDeFlags();
  if (!Object.keys(campos).length) die("nada que cambiar");
  const set = Object.entries(campos).map(([c, v]) =>
    // La misma lista otra vez (le cambiaron problemas): si ya tenía cortes, siguen valiendo.
    c === "avance_json" ? `${c} = CASE WHEN list_token = ${q(campos.list_token)} AND avance_json IS NULL THEN NULL ELSE ${q(v)} END` : `${c} = ${q(v)}`,
  ).join(", ");
  if (!d1(`UPDATE people SET ${set} WHERE id = ${id}`, local).changes) die(`no existe la persona ${id}`);
  console.log(`✓ persona ${id} actualizada (${Object.keys(campos).join(", ")})`);
} else if (cmd === "quitar") {
  const id = entero(posicionales[0], "el id");
  if (id === undefined) die("quitar necesita el id");
  if (!flags.has("confirmar")) die("quitar borra a la persona y su historial de snapshots: repite con --confirmar");
  d1(`DELETE FROM snapshots WHERE person_id = ${id}`, local);
  if (!d1(`DELETE FROM people WHERE id = ${id}`, local).changes) die(`no existe la persona ${id}`);
  console.log(`✓ persona ${id} quitada`);
} else {
  die("uso: npm run persona -- listar|agregar|editar|quitar [opciones] (ver el encabezado de scripts/persona.ts)");
}
