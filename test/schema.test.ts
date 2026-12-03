import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("migraciones y seed", () => {
  it("crea la cohorte de prueba con sus 3 personas", async () => {
    const c = await env.DB.prepare("SELECT * FROM cohorts").all<any>();
    expect(c.results).toHaveLength(1);
    expect(c.results[0]).toMatchObject({
      name: "Cohorte demo",
      hora_envio: "21:00",
      zona_horaria: "America/La_Paz",
      meta_por_dia: 1,
      modo: "ensayo",
      fecha_inicio: "2026-11-10",
    });
    const p = await env.DB.prepare("SELECT name, list_token FROM people ORDER BY id").all<any>();
    expect(p.results.map((r) => r.name)).toEqual(["Andrea", "Salomon", "Mateo"]);
  });

  it("no acepta un modo inválido", async () => {
    await expect(
      env.DB.prepare("UPDATE cohorts SET modo = 'loco' WHERE id = 1").run(),
    ).rejects.toThrow();
  });
});
