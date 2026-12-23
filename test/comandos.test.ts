import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { firmar } from "../src/adapters/hub";
import { parsearComando } from "../src/core/comandos";

const SECRET = "test-callback-secret";
const ITEMS = Array.from({ length: 35 }, (_, i) => ({
  key: `P${i + 1}`,
  label: ["1600", "1700", "1800", "1900", "2000"][i % 5],
  name: `Problema ${i + 1}`,
  url: `https://codeforces.com/p/${i + 1}`,
}));
const solved = (n: number) => JSON.stringify(ITEMS.slice(0, n).map((i) => i.key));

async function cmd(texto: string, remitente: string, chat_tipo: "private" | "group" = "private") {
  const body = JSON.stringify({ bot: "coach", update_id: 1, remitente, chat: chat_tipo === "private" ? remitente : "ct_grupo", chat_tipo, nombre: "X", texto });
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await worker.fetch(
    new Request("https://coach.test/hub/callback", { method: "POST", headers: { "x-pacha-timestamp": ts, "x-pacha-signature": await firmar(SECRET, ts, body) }, body }),
    env as never,
  );
  return { status: res.status, texto: res.status === 200 ? ((await res.json()) as { texto: string }).texto : null };
}

describe("parsearComando", () => {
  it("reconoce los 4 comandos, con o sin @bot", () => {
    expect(parsearComando("/progreso")).toBe("progreso");
    expect(parsearComando("/siguiente@pacha_coach_bot")).toBe("siguiente");
    expect(parsearComando("  /START hola")).toBe("start");
    expect(parsearComando("/silencio")).toBe("silencio");
    expect(parsearComando("/eco hola")).toBeNull();
    expect(parsearComando("hola @pacha_coach_bot")).toBeNull();
    expect(parsearComando("/progresoo")).toBeNull();
  });
});

describe("comandos por el callback", () => {
  /** Lo que pacha-coach le manda al hub (avisos al coach). */
  let enviados: { para: string; texto: string }[] = [];
  beforeEach(async () => {
    enviados = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo, init?: RequestInit) => {
      enviados.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    });
    await env.DB.exec("DELETE FROM snapshots; DELETE FROM sent_log; UPDATE people SET silenciado = 0; UPDATE people SET name = CASE id WHEN 1 THEN 'Andrea' WHEN 2 THEN 'Salomon' ELSE 'Mateo' END;");
    await env.DB.exec("UPDATE cohorts SET coach_address = 'ct_coach', group_address = 'ct_grupo' WHERE id = 1;");
    await env.DB.prepare("UPDATE people SET items_json = ?, address = 'ct_' || lower(name)").bind(JSON.stringify(ITEMS)).run();
    // Viernes 27 y lunes 30: Salomon va 5 → 7, Mateo 2 → 2.
    for (const [name, a, b] of [["Andrea", 8, 11], ["Salomon", 5, 7], ["Mateo", 2, 2]] as const) {
      const { id } = (await env.DB.prepare("SELECT id FROM people WHERE name = ?").bind(name).first<{ id: number }>())!;
      await env.DB.prepare("INSERT INTO snapshots (person_id, fecha, solved_json, solved, total) VALUES (?, '2026-11-27', ?, ?, 35), (?, '2026-11-30', ?, ?, 35)")
        .bind(id, solved(a), a, id, solved(b), b)
        .run();
    }
  });

  it("/start en privado reconoce a la persona y le da su próximo problema", async () => {
    const r = await cmd("/start", "ct_salomon");
    expect(r.texto).toContain("Hola Salomon 👋 Llevas 7/35.");
    expect(r.texto).toContain("👉 P8 · Problema 8 (1800)");
    expect(r.texto).toContain("https://codeforces.com/p/8");
  });

  it("escribirle al bot por privado lo habilita para el reporte privado; en el grupo no", async () => {
    await env.DB.exec("UPDATE people SET inicio_privado = NULL");
    const inicio = async () => (await env.DB.prepare("SELECT inicio_privado FROM people WHERE name = 'Salomon'").first<{ inicio_privado: string | null }>())!.inicio_privado;
    await cmd("/progreso", "ct_salomon", "group");
    expect(await inicio()).toBeNull();
    await cmd("/start", "ct_salomon");
    expect(await inicio()).not.toBeNull();
  });

  it("/progreso en privado es completo", async () => {
    const r = await cmd("/progreso", "ct_mateo");
    expect(r.texto).toContain("📊 Mateo · 2/35 · día 21");
    expect(r.texto).toContain("3 días sin resolver");
    expect(r.texto).toContain("Bandas: 1600 1/7 · 1700 1/7");
    expect(r.texto).toContain("corte de las 21:00 del lunes");
  });

  it("/progreso en el grupo es 1 línea con el puesto", async () => {
    const r = await cmd("/progreso@pacha_coach_bot", "ct_mateo", "group");
    expect(r.texto).toBe("📊 Mateo · 2/35 · 🫠 3 días sin resolver · 3.º de 3");
  });

  it("/siguiente en el grupo da el link en una línea", async () => {
    expect((await cmd("/siguiente", "ct_andrea", "group")).texto).toBe("👉 Andrea: P12 (1700) https://codeforces.com/p/12");
  });

  it("/info explica la meta, la hora y el fin de semana", async () => {
    const r = await cmd("/info", "ct_andrea");
    expect(r.texto).toContain("al menos 1 problema por día");
    expect(r.texto).toContain("Los sábados y domingos no mando mensaje");
    expect(r.texto).toContain("El día cierra a las 21:00");
  });

  it("el coach recibe el ranking", async () => {
    const r = await cmd("/progreso", "ct_coach");
    expect(r.texto).toContain("1. Andrea · 11/35");
    expect(r.texto).toContain("3. Mateo · 2/35");
  });

  it("un desconocido en privado: 'no te tengo registrado'; en el grupo: silencio", async () => {
    expect((await cmd("/start", "ct_desconocido")).texto).toBe("No te tengo registrado 🤔 Escríbele al coach para que te agregue: t.me/pacha2880");
    expect(enviados).toEqual([{ para: "ct_coach", texto: "⚠️ X escribió /start en privado y no está registrado en ninguna cohorte." }]);
    // «maestro, dame uno al azar» llega como /azar: contesta, pero no es motivo para avisarle al coach otra vez.
    expect((await cmd("/azar", "ct_desconocido")).texto).toContain("No te tengo registrado");
    expect(enviados).toHaveLength(1);
    expect((await cmd("/progreso", "ct_desconocido", "group")).status).toBe(204);
  });

  describe("/start en el grupo", () => {
    it("registrado: su línea de progreso", async () => {
      expect((await cmd("/start@pacha_coach_bot", "ct_salomon", "group")).texto).toBe("📊 Salomon · 7/35 · le faltan 14 para ir al día · 2.º de 3");
    });
    it("no registrado: nada (204), pacha-rag ya contesta", async () => {
      expect((await cmd("/start", "ct_desconocido", "group")).status).toBe(204);
    });
    it("coach: ranking en una línea", async () => {
      expect((await cmd("/start", "ct_coach", "group")).texto).toBe("📋 Andrea 11/35 · Salomon 7/35 · Mateo 2/35");
    });
  });

  describe("/nombre", () => {
    const nombre = async (id: number) => (await env.DB.prepare("SELECT name FROM people WHERE id = ?").bind(id).first<{ name: string }>())!.name;
    it("sin argumento dice cómo te dice y cómo cambiarlo", async () => {
      expect((await cmd("/nombre", "ct_salomon")).texto).toBe("Te digo Salomon. Para cambiarlo: /nombre <cómo quieres que te diga>");
    });
    it("cambia el nombre (también desde el grupo) y desde ahí te dice así", async () => {
      expect((await cmd("/nombre@pacha_coach_bot  Javier ", "ct_salomon", "group")).texto).toBe("Listo, desde ahora te digo Javier 👋");
      expect(await nombre(2)).toBe("Javier");
      expect((await cmd("/progreso", "ct_salomon", "group")).texto).toMatch(/^📊 Javier · 7\/35/);
    });
    it("rechaza números, emojis y nombres de otro", async () => {
      expect((await cmd("/nombre Javier2", "ct_salomon")).texto).toContain("sin números");
      expect((await cmd("/nombre 🐥", "ct_salomon")).texto).toContain("sin números");
      expect((await cmd("/nombre mateo", "ct_salomon")).texto).toBe("Ya hay alguien a quien le digo mateo. Elige otro.");
      expect(await nombre(2)).toBe("Salomon");
    });
    it("acepta tildes y espacios", async () => {
      expect((await cmd("/nombre José María", "ct_salomon")).texto).toContain("José María");
    });
  });

  describe("/silencio", () => {
    it("en privado alterna el reporte privado y lo guarda en D1", async () => {
      const estado = async () => (await env.DB.prepare("SELECT silenciado FROM people WHERE name = 'Mateo'").first<{ silenciado: number }>())!.silenciado;
      expect((await cmd("/silencio", "ct_mateo")).texto).toContain("🔕");
      expect(await estado()).toBe(1);
      expect((await cmd("/silencio", "ct_mateo")).texto).toContain("🔔");
      expect(await estado()).toBe(0);
    });
    it("en el grupo responde 1 línea: es solo por privado, y no cambia nada", async () => {
      const r = await cmd("/silencio", "ct_mateo", "group");
      expect(r.texto).toBe("🔕 /silencio funciona solo por privado: escríbeme a mí directamente.");
      expect((await env.DB.prepare("SELECT silenciado FROM people WHERE name = 'Mateo'").first<{ silenciado: number }>())!.silenciado).toBe(0);
    });
    it("/info lo menciona", async () => {
      expect((await cmd("/info", "ct_mateo")).texto).toContain("/silencio");
    });
  });

  it("el texto libre y las menciones no son de pacha-coach (204)", async () => {
    expect((await cmd("hola @pacha_coach_bot qué tal", "ct_salomon", "group")).status).toBe(204);
    expect((await cmd("cómo resuelvo el P8?", "ct_salomon")).status).toBe(204);
  });
});
