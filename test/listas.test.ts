import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { responderComando } from "../src/comandos";
import { MAX_TELEGRAM, alAzar, buscarPersonas, parsearComando, separarRating, unir } from "../src/core/comandos";
import { personMetrics } from "../src/core/metrics";

const ITEMS = Array.from({ length: 10 }, (_, i) => ({
  key: `P${i + 1}`,
  label: ["1600", "1700", "1800", "1900", "2000"][i % 5],
  name: `Problema ${i + 1}`,
  url: `https://codeforces.com/p/${i + 1}`,
}));
const LUNES = "2026-11-30";
const PIE = "\n\n(corte de las 21:00 del lunes)";
const hub = { send: async () => {} } as never;

type Chat = { grupo?: string; rnd?: number };
/** Manda un comando: por privado, o en `grupo`. `rnd` fija el azar. */
const cmd = (texto: string, remitente: string, { grupo, rnd = 0 }: Chat = {}) =>
  responderComando(env.DB, hub, { texto, remitente, chat: grupo ?? remitente, chat_tipo: grupo ? "group" : "private", nombre: "X" }, () => rnd);

async function cohorte(id: number, name: string, grupo: string | null, coach: string | null = "ct_coach", activa = 1) {
  await env.DB.prepare(
    `INSERT INTO cohorts (id, name, group_address, coach_address, hora_envio, zona_horaria, modo, fecha_inicio, dias_sin_envio, activa)
     VALUES (?, ?, ?, ?, '21:00', 'America/La_Paz', 'activo', '2026-11-10', '0,6', ?)`,
  ).bind(id, name, grupo, coach, activa).run();
}

/** `resueltos` null = todavía sin snapshot. */
async function persona(id: number, cohort: number, name: string, resueltos: number[] | null, { fecha = LUNES, terminado = null as string | null } = {}) {
  await env.DB.prepare("INSERT INTO people (id, cohort_id, name, list_token, address, items_json, terminado_en) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, cohort, name, `tokenDePrueba${id}`, `ct_p${id}`, resueltos ? JSON.stringify(ITEMS) : null, terminado)
    .run();
  if (!resueltos) return;
  await env.DB.prepare("INSERT INTO snapshots (person_id, fecha, solved_json, solved, total) VALUES (?, ?, ?, ?, 10)")
    .bind(id, fecha, JSON.stringify(resueltos.map((n) => `P${n}`)), resueltos.length)
    .run();
}

const TODOS = ITEMS.map((_, i) => i + 1);

beforeEach(async () => {
  await env.DB.exec("DELETE FROM snapshots; DELETE FROM sent_log; DELETE FROM people; DELETE FROM cohorts;");
  await cohorte(1, "Grupo A", "ct_grupo_a");
  await persona(1, 1, "Andrea", [1, 2, 3]);
  await persona(2, 1, "José Pérez", [1]);
  await persona(3, 1, "Mateo", [2, 7]); // ya no le queda ninguno de 1700
});

describe("piezas", () => {
  const p = personMetrics({ id: 1, name: "Ana", items: ITEMS, history: [{ fecha: LUNES, solved: ["P1", "P2"] }], dataOk: true }, LUNES, 21, 1);
  it("pendientes son los sin resolver, en orden, y siguiente es el primero", () => {
    expect(p.pendientes.map((i) => i.key)).toEqual(["P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10"]);
    expect(p.siguiente).toBe(p.pendientes[0]);
  });
  it("alAzar elige con el rnd que recibe y filtra por rating", () => {
    expect(alAzar(p, null, () => 0)?.key).toBe("P3");
    expect(alAzar(p, null, () => 0.999)?.key).toBe("P10");
    expect(alAzar(p, "1800", () => 0.5)?.key).toBe("P8");
    expect(alAzar(p, "3500", () => 0)).toBeNull();
  });
  it("/azar es un comando y separa rating y nombre en cualquier orden", () => {
    expect(parsearComando("/azar@pacha_coach_bot 1700")).toBe("azar");
    expect(separarRating("José Pérez 1700")).toEqual({ nombre: "José Pérez", rating: "1700" });
    expect(separarRating("1700 todos")).toEqual({ nombre: "todos", rating: "1700" });
    expect(separarRating("")).toEqual({ nombre: "", rating: null });
    expect(separarRating("999999")).toEqual({ nombre: "999999", rating: null });
  });
  it("buscarPersonas: la exacta gana; si no, por palabra completa", () => {
    const g = ["Javier", "Javier Pérez", "Ana-María", "Javiera"].map((name) => ({ name }));
    const n = (x: string) => buscarPersonas(g, x).map((y) => y.name);
    expect(n("JAVIER")).toEqual(["Javier"]);
    expect(n("perez")).toEqual(["Javier Pérez"]);
    expect(n("maria")).toEqual(["Ana-María"]);
    expect(n("javi")).toEqual([]);
    expect(n("-")).toEqual([]);
  });
  it("unir no corta lo que cabe justo, y si corta deja el pie y el aviso", () => {
    const b = { cabeza: "", entradas: ["a".repeat(100), "b".repeat(100)], sep: "\n", pie: "(pie)" };
    expect(unir([b], 206)).toBe(`${b.entradas[0]}\n${b.entradas[1]}(pie)`);
    const corto = unir([b], 205);
    expect(corto.length).toBeLessThanOrEqual(205);
    expect(corto).toMatch(/^a{100}\(pie\)\n\n✂️ Hay más/);
  });
});

describe("todos", () => {
  const SIGUIENTES = `📋 Próximo problema de cada uno
Andrea (faltan 7): P4 · Problema 4 (1900)
https://codeforces.com/p/4
José Pérez (faltan 9): P2 · Problema 2 (1700)
https://codeforces.com/p/2
Mateo (faltan 8): P1 · Problema 1 (1600)
https://codeforces.com/p/1${PIE}`;

  it("/siguiente todos: igual para un alumno y el coach, en el grupo y por privado", async () => {
    expect(await cmd("/siguiente todos", "ct_p1")).toBe(SIGUIENTES);
    expect(await cmd("/siguiente TODOS", "ct_p1", { grupo: "ct_grupo_a" })).toBe(SIGUIENTES);
    expect(await cmd("/siguiente", "ct_coach")).toBe(SIGUIENTES);
    expect(await cmd("/siguiente", "ct_coach", { grupo: "ct_grupo_a" })).toBe(SIGUIENTES);
  });
  it("/azar todos con rating: link por persona, y a quien se le agotó se le dice", async () => {
    expect(await cmd("/azar todos 1700", "ct_p1", { rnd: 0.9 })).toBe(`🎲 Un problema de 1700 al azar para cada uno
Andrea (faltan 7): P7 · Problema 7 (1700)
https://codeforces.com/p/7
José Pérez (faltan 9): P7 · Problema 7 (1700)
https://codeforces.com/p/7
Mateo (faltan 8): ya no le queda ninguno de 1700. Le quedan de: 1600, 1800, 1900, 2000.${PIE}`);
  });
  it("/progreso todos: el ranking; en el grupo, 1 línea", async () => {
    expect(await cmd("/progreso todos", "ct_p2")).toBe(`📋 Día 21\n1. Andrea · 3/10\n2. Mateo · 2/10\n3. José Pérez · 1/10${PIE}`);
    expect(await cmd("/progreso todos", "ct_p2", { grupo: "ct_grupo_a" })).toBe("📋 Andrea 3/10 · Mateo 2/10 · José Pérez 1/10");
  });
  it("dice quién terminó, de quién no hay lista y qué datos son más viejos", async () => {
    await persona(4, 1, "Luis", TODOS, { terminado: "2026-11-20" });
    await persona(5, 1, "Eva", TODOS);
    await persona(6, 1, "Nico", null);
    await persona(7, 1, "Sol", [1, 2, 3, 4, 5, 6, 7, 8, 9], { fecha: "2026-11-27" });
    await persona(8, 1, "Teo", [1], { fecha: "2026-11-12" });
    for (const c of ["/siguiente todos", "/azar todos"]) {
      const r = await cmd(c, "ct_p1");
      expect(r).toContain("\n🏁 Luis: ya terminó la lista\n🏁 Eva: ya terminó la lista\n❔ Nico: todavía no tengo su lista\n");
      expect(r).toContain("Sol (falta 1, datos del viernes): P10 · Problema 10 (2000)\nhttps://codeforces.com/p/10\n");
      expect(r).toContain("Teo (faltan 9, datos del 12/11): ");
    }
    const r = await cmd("/progreso todos", "ct_p1");
    expect(r).toContain("1. Eva · 10/10 · 🏁 terminó la lista\n2. Sol · 9/10 · datos del viernes\n");
    expect(r).toContain("\n🏁 Luis terminó la lista\n❔ Nico · todavía no tengo su lista\n\n(corte");
    const linea = await cmd("/progreso todos", "ct_p1", { grupo: "ct_grupo_a" });
    expect(linea).toContain("Eva 10/10 🏁 terminó · ");
    expect(linea).toContain("Nico sin datos · Luis 10/10 🏁 terminó");
  });
  it("una cohorte grande no pasa de 4096, corta entre personas y avisa", async () => {
    const letras = "abcdefghijklmnopqrstuvwxyz";
    for (let i = 0; i < 80; i++) await persona(10 + i, 1, `Alumno ${letras[i % 26]}${letras[Math.floor(i / 26)]}`, [1]);
    for (const c of ["/siguiente todos", "/azar todos"]) {
      const r = (await cmd(c, "ct_coach"))!;
      expect(r.length).toBeLessThanOrEqual(MAX_TELEGRAM);
      expect(r.length).toBeGreaterThan(3800);
      expect(r).toMatch(/https:\/\/codeforces\.com\/p\/\d+\n\n\(corte de las 21:00 del lunes\)\n\n✂️ Hay más, pero no cabe en un mensaje\. Pregúntame por un nombre\.$/);
    }
  });
});

describe("por nombre", () => {
  it("con y sin tilde ni mayúsculas, exacto o por palabra: siempre con link", async () => {
    const esperado = `👉 José Pérez: P2 · Problema 2 (1700)\nhttps://codeforces.com/p/2${PIE}`;
    for (const n of ["José Pérez", "jose perez", "JOSÉ", "pérez"]) expect(await cmd(`/siguiente ${n}`, "ct_p1")).toBe(esperado);
    expect(await cmd("/siguiente jose", "ct_p1", { grupo: "ct_grupo_a" })).toBe("👉 José Pérez: P2 (1700) https://codeforces.com/p/2");
    expect(await cmd("/azar jose 1700", "ct_p1", { rnd: 0.9 })).toBe(`🎲 José Pérez: P7 · Problema 7 (1700)\nhttps://codeforces.com/p/7${PIE}`);
    expect(await cmd("/azar jose", "ct_p1", { grupo: "ct_grupo_a" })).toBe("🎲 José Pérez: P2 · Problema 2 (1700) https://codeforces.com/p/2");
  });
  it("/progreso de otra persona va en tercera persona", async () => {
    const r = await cmd("/progreso mateo", "ct_p1");
    expect(r).toContain("📊 Mateo · 2/10 · día 21\n📉 Le faltan 8 para ir a 1 por día desde el día 1\n🗓 A este ritmo termina en ");
    expect(r).toContain("corte de las 21:00 del lunes");
    expect(await cmd("/progreso mateo", "ct_p1", { grupo: "ct_grupo_a" })).toBe("📊 Mateo · 2/10 · le faltan 8 para ir al día · 2.º de 3");
  });
  it("su propio nombre responde lo mismo que sin argumento", async () => {
    for (const c of ["/siguiente", "/progreso", "/azar"])
      for (const chat of [{}, { grupo: "ct_grupo_a" }]) expect(await cmd(`${c} andrea`, "ct_p1", chat)).toBe(await cmd(c, "ct_p1", chat));
  });
  it("nombre que no existe: lista a los que puede ver", async () => {
    for (const c of ["/siguiente", "/progreso", "/azar"]) expect(await cmd(`${c} Pedro`, "ct_p1")).toBe("No conozco a «Pedro». Están: Andrea, José Pérez, Mateo.");
    expect((await cmd(`/siguiente ${"x".repeat(4000)}`, "ct_p1"))!.length).toBeLessThan(200);
  });
  it("varias personas con ese nombre: responde por todas, con su puesto real", async () => {
    await persona(4, 1, "José Luis", [1, 2, 3, 4]);
    const r = await cmd("/siguiente jose", "ct_p1");
    expect(r).toContain("José Pérez (faltan 9)");
    expect(r).toContain("José Luis (faltan 6)");
    expect(r).not.toContain("Andrea");
    expect(await cmd("/progreso jose", "ct_p1")).toBe(`📋 Día 21\n1. José Luis · 4/10\n4. José Pérez · 1/10${PIE}`);
  });
  it("quien terminó, quien no tiene lista y quien tiene datos viejos", async () => {
    await persona(4, 1, "Luis", TODOS, { terminado: "2026-11-20" });
    await persona(5, 1, "Nico", null);
    await persona(6, 1, "Sol", [1], { fecha: "2026-11-27" });
    for (const c of ["/siguiente", "/azar", "/azar 1700"]) {
      expect(await cmd(`${c} luis`, "ct_p1")).toBe(`🏁 Luis ya terminó la lista${PIE}`);
      expect(await cmd(`${c} nico`, "ct_p1")).toBe("❔ Todavía no tengo la lista de Nico: la leo en el corte de las 21:00.");
      expect(await cmd(`${c} sol`, "ct_p1")).toContain("(corte de las 21:00 del viernes)");
    }
    expect(await cmd("/progreso luis", "ct_p1")).toContain("🏁 Ya terminó la lista");
    expect(await cmd("/progreso luis", "ct_p1", { grupo: "ct_grupo_a" })).toBe("🏁 Luis · 10/10 · ya terminó la lista");
    expect(await cmd("/progreso nico", "ct_p1")).toContain("Todavía no tengo la lista de Nico");
    expect(await cmd("/siguiente nico", "ct_p5")).toBe("❔ Todavía no tengo tu lista: la leo en el corte de las 21:00.");
  });
  it("quien no tiene lista y pregunta por sí mismo no recibe «ya terminaste»", async () => {
    await persona(5, 1, "Nico", null);
    const falta = "❔ Todavía no tengo tu lista: la leo en el corte de las 21:00.";
    for (const c of ["/siguiente", "/progreso"]) {
      expect(await cmd(c, "ct_p5"), c).toBe(falta);
      expect(await cmd(c, "ct_p5", { grupo: "ct_grupo_a" }), c).toBe("❔ Todavía no tengo la lista de Nico: la leo en el corte de las 21:00.");
    }
    const start = await cmd("/start", "ct_p5");
    expect(start).toContain(`Hola Nico 👋\n${falta}`);
    expect(start).not.toContain("0/0");
  });
});

describe("nombres y números raros", () => {
  it("apóstrofo recto o el del celular", async () => {
    await persona(4, 1, "D'Angelo", [1]);
    for (const n of ["D'Angelo", "d’angelo", "D´ANGELO"]) expect(await cmd(`/siguiente ${n}`, "ct_p1")).toContain("👉 D'Angelo: P2 · Problema 2 (1700)\nhttps://codeforces.com/p/2");
  });
  it("un número larguísimo no deja la respuesta fuera del límite de Telegram", async () => {
    for (const c of ["/azar", "/azar todos"]) expect((await cmd(`${c} ${"9".repeat(4080)}`, "ct_p1"))!.length).toBeLessThan(200);
  });
  it("quien terminó la lista va aparte, sin puesto", async () => {
    await persona(4, 1, "Luis", TODOS, { terminado: "2026-11-20" });
    expect(await cmd("/progreso todos", "ct_p1")).toContain("3. José Pérez · 1/10\n🏁 Luis terminó la lista\n\n(corte");
    expect(await cmd("/progreso todos", "ct_p1", { grupo: "ct_grupo_a" })).toBe("📋 Andrea 3/10 · Mateo 2/10 · José Pérez 1/10 · Luis 10/10 🏁 terminó");
  });
});

describe("apodos", () => {
  beforeEach(async () => {
    await env.DB.prepare("UPDATE people SET apodos = 'Teo,Matías' WHERE id = 3").run();
  });
  it("se pregunta por el apodo y contesta con el nombre, en los tres comandos y con rating", async () => {
    for (const quien of ["ct_p1", "ct_coach"])
      for (const c of ["/azar", "/siguiente", "/progreso"]) {
        const esperado = await cmd(`${c} mateo`, quien, { grupo: "ct_grupo_a" });
        expect(esperado).toContain("Mateo");
        for (const a of ["Teo", "TEO", "matias"]) expect(await cmd(`${c} ${a}`, quien, { grupo: "ct_grupo_a" }), a).toBe(esperado);
      }
    expect(await cmd("/azar teo 1800", "ct_p1")).toBe(await cmd("/azar mateo 1800", "ct_p1"));
  });
  it("el nombre de alguien le gana al apodo de otro, y nadie puede ponerse un apodo ajeno", async () => {
    await persona(4, 1, "Teo", [1]);
    expect(await cmd("/siguiente teo", "ct_p1")).toContain("👉 Teo: ");
    expect(await cmd("/nombre Matias", "ct_p1")).toContain("Ya hay alguien");
    expect(await cmd("/nombre Matias", "ct_p3")).not.toContain("Ya hay alguien");
  });
  it("sin apodos no coincide con nadie de más", () => {
    expect(buscarPersonas([{ name: "Ana", apodos: "" }], "")).toEqual([]);
  });
});

describe("detalles que se notan", () => {
  it("/siguiente y /progreso ignoran el rating en vez de buscar a alguien que se llame «1700»", async () => {
    for (const c of ["/siguiente", "/progreso"]) expect(await cmd(`${c} 1700`, "ct_p1")).toBe(await cmd(c, "ct_p1"));
    expect(await cmd("/siguiente mateo 1700", "ct_p1")).toBe(await cmd("/siguiente mateo", "ct_p1"));
  });
  it("el puesto es el mismo en /progreso y en /progreso todos: no cuenta a quien no tiene lista", async () => {
    await persona(4, 1, "Nico", null);
    await persona(5, 1, "Zoe", []);
    expect(await cmd("/progreso", "ct_p5", { grupo: "ct_grupo_a" })).toContain("4.º de 4");
    expect(await cmd("/progreso todos", "ct_p5")).toContain("4. Zoe · 0/10");
  });
  it("con datos viejos, lo propio dice el corte de esos datos y no el de la cohorte", async () => {
    await persona(4, 1, "Sol", [1], { fecha: "2026-11-27" });
    for (const c of ["/siguiente", "/progreso", "/azar"]) expect(await cmd(c, "ct_p4"), c).toContain("(corte de las 21:00 del viernes");
  });
});

describe("/azar de uno mismo", () => {
  it("con y sin rating, siempre con link", async () => {
    expect(await cmd("/azar", "ct_p1")).toBe("🎲 P4 · Problema 4 (1900)\nhttps://codeforces.com/p/4\n\n(corte de las 21:00 del lunes; si ya lo resolviste, pide otro)");
    expect(await cmd("/azar 1700", "ct_p1")).toContain("🎲 P7 · Problema 7 (1700)\nhttps://codeforces.com/p/7");
    expect(await cmd("/azar 2000", "ct_p1", { grupo: "ct_grupo_a", rnd: 0.9 })).toBe("🎲 Andrea: P10 · Problema 10 (2000) https://codeforces.com/p/10");
  });
  it("rating agotado: dice de cuáles quedan", async () => {
    expect(await cmd("/azar 1700", "ct_p3")).toBe(`Ya no te queda ninguno de 1700. Te quedan de: 1600, 1800, 1900, 2000.${PIE}`);
    // En el grupo va con el nombre, lo pida Mateo o lo pida otra persona.
    for (const [c, quien] of [["/azar 1700", "ct_p3"], ["/azar mateo 1700", "ct_p1"]])
      expect(await cmd(c, quien, { grupo: "ct_grupo_a" })).toBe("Mateo: ya no le queda ninguno de 1700. Le quedan de: 1600, 1800, 1900, 2000.");
  });
  it("lista terminada, sin lista y no registrado", async () => {
    await persona(4, 1, "Luis", TODOS);
    await persona(5, 1, "Nico", null);
    expect(await cmd("/azar", "ct_p4")).toBe(`🏁 Ya no te queda nada en la lista. Pídele otra al coach.${PIE}`);
    expect(await cmd("/azar", "ct_p4", { grupo: "ct_grupo_a" })).toBe("🏁 Luis ya terminó la lista");
    expect(await cmd("/azar", "ct_p5")).toBe("❔ Todavía no tengo tu lista: la leo en el corte de las 21:00.");
    expect(await cmd("/azar", "ct_nadie")).toContain("No te tengo registrado");
    expect(await cmd("/azar todos", "ct_nadie", { grupo: "ct_grupo_a" })).toBeNull();
  });
});

describe("quién ve a quién", () => {
  beforeEach(async () => {
    await cohorte(2, "Grupo B", "ct_grupo_b");
    await persona(20, 2, "Bruno", [1, 2]);
    await persona(21, 2, "Mateo Ruiz", [1]);
    await cohorte(3, "Individual", null);
    await persona(30, 3, "Inés", [1]);
    await cohorte(4, "De otro coach", "ct_grupo_d", "ct_otro");
    await persona(40, 4, "Diego", [1]);
    await cohorte(5, "Vieja", "ct_grupo_v", "ct_coach", 0);
    await persona(50, 5, "Viejo", [1]);
  });

  it("un alumno no ve a otra cohorte", async () => {
    expect(await cmd("/siguiente bruno", "ct_p1")).toBe("No conozco a «bruno». Están: Andrea, José Pérez, Mateo.");
    for (const c of ["/siguiente", "/progreso", "/azar"]) expect(await cmd(`${c} todos`, "ct_p1")).not.toMatch(/Bruno|Ruiz|Inés|Diego|Viejo/);
  });
  it("un alumno individual solo se ve a sí mismo, aunque haya otros en su cohorte", async () => {
    await persona(31, 3, "Iván", [1]);
    expect(await cmd("/siguiente ivan", "ct_p30")).toBe("No conozco a «ivan». Están: Inés.");
    for (const c of ["/siguiente", "/progreso", "/azar"]) expect(await cmd(`${c} todos`, "ct_p30")).toBe(await cmd(c, "ct_p30"));
  });
  it("en el grupo de otra cohorte, un alumno solo puede ver lo suyo", async () => {
    const enB = { grupo: "ct_grupo_b" };
    for (const a of ["todos", "mateo", "bruno"]) expect(await cmd(`/siguiente ${a}`, "ct_p1", enB)).toBe("Este no es el grupo de tu cohorte: por los demás, pregúntame por privado.");
    expect(await cmd("/siguiente", "ct_p1", enB)).toBe("👉 Andrea: P4 (1900) https://codeforces.com/p/4");
  });
  it("coach por privado: un bloque por cohorte activa suya, con su nombre", async () => {
    const r = (await cmd("/siguiente todos", "ct_coach"))!;
    expect(r).toMatch(/^📋 Próximo problema de cada uno\n\n👥 Grupo A\nAndrea \(faltan 7\)/);
    expect(r).toContain("(corte de las 21:00 del lunes)\n\n👥 Grupo B\nBruno (faltan 8)");
    expect(r).toContain("👥 Individual\nInés");
    expect(r).not.toMatch(/Diego|Viejo|otro coach|Vieja/);
    expect(await cmd("/progreso", "ct_coach")).toMatch(/^👥 Grupo A\n📋 Día 21\n1\. Andrea[\s\S]*\n\n👥 Grupo B\n📋 Día 21\n1\. Bruno/);
    expect(await cmd("/start", "ct_coach")).toBe(await cmd("/progreso todos", "ct_coach"));
  });
  it("coach en un grupo: solo la cohorte de ese grupo", async () => {
    expect(await cmd("/progreso", "ct_coach", { grupo: "ct_grupo_b" })).toBe("📋 Bruno 2/10 · Mateo Ruiz 1/10");
    const r = await cmd("/azar todos", "ct_coach", { grupo: "ct_grupo_b" });
    expect(r).toContain("Bruno");
    expect(r).not.toMatch(/Andrea|👥/);
  });
  it("coach en un grupo sin cohorte suya activa: 1 línea y nada de otras", async () => {
    for (const grupo of ["ct_grupo_x", "ct_grupo_d", "ct_grupo_v"])
      for (const c of ["/siguiente", "/progreso todos", "/azar 1700", "/start"]) expect(await cmd(c, "ct_coach", { grupo })).toBe("Este grupo no tiene cohorte: pregúntame por privado.");
    expect(await cmd("/siguiente pedro", "ct_coach", { grupo: "ct_grupo_x" })).toBe("No conozco a «pedro».");
  });
  it("coach con un nombre: de cualquiera de sus cohortes activas", async () => {
    expect(await cmd("/siguiente ines", "ct_coach")).toContain("👉 Inés: P2 · Problema 2 (1700)\nhttps://codeforces.com/p/2");
    expect(await cmd("/siguiente ruiz", "ct_coach")).toContain("👉 Mateo Ruiz: P2");
    expect(await cmd("/siguiente diego", "ct_coach")).toBe("No conozco a «diego». Están: Andrea, José Pérez, Mateo, Bruno, Mateo Ruiz, Inés.");
    expect(await cmd("/siguiente pedro", "ct_coach", { grupo: "ct_grupo_b" })).toBe("No conozco a «pedro». Están: Bruno, Mateo Ruiz.");
  });
  it("coach con un nombre repetido en dos cohortes: responde por los dos", async () => {
    await persona(22, 2, "Andrea", [1]);
    const r = await cmd("/azar andrea", "ct_coach");
    expect(r).toContain("👥 Grupo A\nAndrea (faltan 7)");
    expect(r).toContain("👥 Grupo B\nAndrea (faltan 9)");
    expect(r).not.toMatch(/Bruno|José/);
  });
  it("coach en un grupo: el nombre es primero el de ese grupo, aunque haya un tocayo en otra cohorte", async () => {
    const enB = { grupo: "ct_grupo_b" };
    // En Grupo A hay un «Mateo» exacto; en Grupo B, «Mateo Ruiz».
    expect(await cmd("/siguiente mateo", "ct_coach", enB)).toBe("👉 Mateo Ruiz: P2 (1700) https://codeforces.com/p/2");
    expect(await cmd("/progreso mateo", "ct_coach", enB)).toMatch(/^📊 Mateo Ruiz · 1\/10/);
    expect(await cmd("/siguiente andrea", "ct_coach", enB)).toBe("👉 Andrea: P4 (1900) https://codeforces.com/p/4");
  });
  describe("con la lista ya asignada, da problemas sin esperar al primer corte", () => {
    const enN = { grupo: "ct_grupo_n" };
    const url = (n: number) => `https://codeforces.com/p/${n}`;
    beforeEach(async () => {
      await cohorte(6, "Nueva", "ct_grupo_n");
      await persona(60, 6, "Nora", null);
      await persona(61, 6, "Omar", null);
      await env.DB.prepare("UPDATE people SET items_json = ? WHERE id = 60").bind(JSON.stringify(ITEMS)).run();
    });

    it("el coach o un compañero preguntan por ella en el grupo", async () => {
      for (const quien of ["ct_coach", "ct_p61"]) {
        expect(await cmd("/siguiente nora", quien, enN)).toBe(`👉 Nora: P1 (1600) ${url(1)}`);
        expect(await cmd("/azar nora 1700", quien, enN)).toBe(`🎲 Nora: P2 · Problema 2 (1700) ${url(2)}`);
      }
    });
    it("ella misma, en el grupo y en privado, y en /start", async () => {
      expect(await cmd("/siguiente", "ct_p60", enN)).toBe(`👉 Nora: P1 (1600) ${url(1)}`);
      expect(await cmd("/siguiente", "ct_p60")).toBe(`👉 P1 · Problema 1 (1600)\n${url(1)}\n\n(antes del primer corte; si ya lo resolviste, cuenta en el próximo corte)`);
      expect(await cmd("/azar", "ct_p60")).toContain("(antes del primer corte; si ya lo resolviste, pide otro)");
      const inicio = await cmd("/start", "ct_p60");
      expect(inicio).toMatch(/^Hola Nora 👋\nHoy te toca:\n👉 P1/);
    });
    it("«todos» da el de quien tiene lista y avisa del que no", async () => {
      const r = await cmd("/siguiente todos", "ct_coach", enN);
      expect(r).toContain(`Nora (faltan 10): P1 · Problema 1 (1600)\n${url(1)}`);
      expect(r).toContain("❔ Omar: todavía no tengo su lista");
      expect(r!.endsWith("(antes del primer corte)")).toBe(true);
    });
    it("/progreso cuenta lo último que leyó el cron", async () => {
      await env.DB.prepare("UPDATE cohorts SET fecha_inicio = '2026-12-23' WHERE id = 6").run();
      await env.DB.prepare("UPDATE people SET avance_json = '[\"P1\",\"P2\"]' WHERE id = 60").run();
      const ya = new Date("2026-12-23T23:00:00Z");
      const p = (texto: string, remitente: string, chat?: string) =>
        responderComando(env.DB, hub, { texto, remitente, chat: chat ?? remitente, chat_tipo: chat ? "group" : "private", nombre: "X" }, () => 0, ya);
      expect(await p("/progreso", "ct_p60", "ct_grupo_n")).toMatch(/^📊 Nora · 2\/10 · va al día/);
      expect(await p("/progreso", "ct_coach", "ct_grupo_n")).toBe("📋 Nora 2/10 · Omar sin datos");
      const privado = await p("/progreso", "ct_p60");
      expect(privado).toMatch(/^📊 Nora · 2\/10 · día 1\n/);
      expect(privado).toContain("(antes del primer corte)");
      expect(await p("/siguiente", "ct_p60", "ct_grupo_n")).toContain("P3 (1800)");
      expect(await p("/start", "ct_p60")).toContain("Llevas 2/10.");
    });
    it("si el cron todavía no la leyó, /progreso lo dice", async () => {
      expect(await cmd("/progreso nora", "ct_coach", enN)).toBe("Todavía no tengo datos de Nora: el primer corte es a las 21:00.");
    });
  });

  it("si le cambian la lista después de un corte, da la nueva y no le cuenta lo de la anterior", async () => {
    const nuevos = ["X", "Y"].map((k) => ({ key: k, label: "1500", name: k, url: `https://codeforces.com/p/${k}` }));
    await env.DB.prepare("UPDATE people SET items_json = ?, terminado_en = ? WHERE id = 1").bind(JSON.stringify(nuevos), LUNES).run();
    const g = { grupo: "ct_grupo_a" };
    expect(await cmd("/siguiente andrea", "ct_coach", g)).toBe("👉 Andrea: X (1500) https://codeforces.com/p/X");
    expect(await cmd("/progreso andrea", "ct_coach", g)).toBe("❔ Todavía no medí el avance de Andrea en esta lista: empiezo en el corte de las 21:00.");
    expect(await cmd("/progreso", "ct_p1")).toBe("❔ Todavía no medí tu avance en esta lista: empiezo en el corte de las 21:00.");
    const ranking = await cmd("/progreso todos", "ct_coach");
    expect(ranking).toContain("❔ Andrea · todavía sin corte");
    expect(ranking).toContain("1. Mateo · 2/10");
  });

  it("lista cambiada y ya leída por el cron: el avance es el de la nueva, con el ritmo desde hoy", async () => {
    const nuevos = ["X", "Y"].map((k) => ({ key: k, label: "1500", name: k, url: "" }));
    await env.DB.prepare("UPDATE people SET items_json = ?, avance_json = '[\"X\"]', terminado_en = ? WHERE id = 1").bind(JSON.stringify(nuevos), LUNES).run();
    expect(await cmd("/progreso andrea", "ct_coach", { grupo: "ct_grupo_a" })).toMatch(/^📊 Andrea · 1\/2 · va al día/);
    expect(await cmd("/progreso mateo", "ct_coach")).toContain("corte de las 21:00 del lunes");
  });

  it("cuenta lo resuelto después del corte, sin sumar todavía el día en curso ni inventar rachas", async () => {
    const MARTES = new Date("2026-12-01T22:21:00Z"); // 18:21 en Bolivia
    const p = (texto: string, remitente: string, grupo?: string, now = MARTES) =>
      responderComando(env.DB, hub, { texto, remitente, chat: grupo ?? remitente, chat_tipo: grupo ? "group" : "private", nombre: "X" }, () => 0, now);
    const leer = (id: number, solved: string[]) =>
      env.DB.prepare("UPDATE people SET hoy_json = ? WHERE id = ?").bind(JSON.stringify({ solved, leido: "2026-12-01T22:18:00.000Z" }), id).run();
    await env.DB.prepare("UPDATE cohorts SET fecha_inicio = '2026-11-26' WHERE id = 1").run(); // el lunes fue el día 5
    await env.DB.prepare("INSERT INTO snapshots (person_id, fecha, solved_json, solved, total) VALUES (2, '2026-11-29', '[\"P1\"]', 1, 10), (3, '2026-11-29', '[\"P2\"]', 1, 10)").run();
    expect(await p("/progreso", "ct_p3", "ct_grupo_a")).toBe("📊 Mateo · 2/10 · le faltan 3 para ir al día · 2.º de 3");
    await leer(1, ["P1", "P2", "P3"]);
    await leer(2, ["P1"]);
    expect(await p("/progreso todos", "ct_p3")).toContain("(corte de las 21:00 del lunes)"); // falta leer a Mateo
    await leer(3, ["P2", "P7", "P1"]);
    expect(await p("/progreso", "ct_coach", "ct_grupo_a")).toBe("📋 Andrea 3/10 · Mateo 3/10 · José Pérez 1/10");
    expect(await p("/progreso", "ct_p3", "ct_grupo_a")).toBe("📊 Mateo · 3/10 · 🔥 2 días seguidos · 2.º de 3");
    expect(await p("/progreso", "ct_p3")).toContain("📉 Te faltan 2 para ir a 1 por día desde el día 1");
    expect(await p("/progreso", "ct_p3")).toContain("(leído a las 18:18)");
    expect(await p("/progreso todos", "ct_p3")).toContain("(leído a las 18:18)");
    expect(await p("/siguiente", "ct_p3")).toContain("👉 P3 ");
    // José no resolvió ni el lunes ni hoy: sigue igual que en el corte.
    expect(await p("/progreso", "ct_p2", "ct_grupo_a")).toBe("📊 José Pérez · 1/10 · le faltan 4 para ir al día · 3.º de 3");
    // Y resolver hoy no le inventa una racha con el lunes, en que no hizo nada.
    await leer(2, ["P1", "P4"]);
    expect(await p("/progreso", "ct_p2", "ct_grupo_a")).toBe("📊 José Pérez · 2/10 · le faltan 3 para ir al día · 3.º de 3");
  });

  it("una cohorte sin primer corte lo dice y no rompe a las demás", async () => {
    await cohorte(6, "Nueva", "ct_grupo_n");
    await persona(60, 6, "Nora", null);
    const sin = "Todavía no tengo datos: el primer corte es a las 21:00.";
    for (const c of ["/siguiente", "/progreso", "/azar"]) {
      const r = await cmd(c, "ct_coach");
      expect(r).toContain("Andrea");
      expect(r!.endsWith(`👥 Nueva\n${sin}`)).toBe(true);
      expect(await cmd(c, "ct_coach", { grupo: "ct_grupo_n" })).toBe(sin);
      expect(await cmd(c, "ct_p60")).toBe(sin);
    }
    expect(await cmd("/siguiente nora", "ct_coach")).toBe("Todavía no tengo datos de Nora: el primer corte es a las 21:00.");
  });
});

it("/info menciona /azar, los nombres y «todos»", async () => {
  const r = await cmd("/info", "ct_p1");
  expect(r).toContain("/azar 1700");
  expect(r).toContain("un nombre o «todos»");
});
