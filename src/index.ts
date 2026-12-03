import { httpHub, verificarCallback, type Hub, type HubUpdate } from "./adapters/hub";
import { responderComando } from "./comandos";
import { contestGeneratorSource } from "./adapters/lists";
import { groqWriter } from "./adapters/llm";
import type { Env } from "./env";
import { tick } from "./run";

function hubDe(env: Env): Hub {
  if (!env.HUB_API_KEY) return { send: async () => Promise.reject(new Error("falta HUB_API_KEY")) };
  return httpHub(env.HUB_URL, env.HUB_API_KEY);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true });

    if (url.pathname === "/hub/callback" && request.method === "POST") {
      if (!env.HUB_CALLBACK_SECRET) return new Response("callback sin configurar", { status: 503 });
      const v = await verificarCallback(request, env.HUB_CALLBACK_SECRET);
      if (!v.ok) return new Response(v.motivo, { status: 401 });
      let update: Partial<HubUpdate>;
      try {
        update = JSON.parse(v.body);
      } catch {
        return new Response("body inválido", { status: 400 });
      }
      // Solo /start, /info, /progreso y /siguiente. El texto libre y las menciones no son de pacha-coach.
      const texto = await responderComando(env.DB, hubDe(env), update);
      return texto ? Response.json({ texto }) : new Response(null, { status: 204 });
    }

    return new Response("no encontrado", { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      tick({
        db: env.DB,
        source: contestGeneratorSource(env.LISTS_URL),
        writer: env.GROQ_API_KEY ? groqWriter(env.GROQ_API_KEY, env.LLM_MODEL) : null,
        hub: hubDe(env),
        now: new Date(),
      }).then((r) => console.log(JSON.stringify({ tick: r }))),
    );
  },
} satisfies ExportedHandler<Env>;
