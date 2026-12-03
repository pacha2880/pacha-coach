/** Quien escribe la frase del día. Hoy Groq; en tests, un falso. */
export interface PhraseWriter {
  write(system: string, user: string): Promise<{ frase: unknown; tokens?: number }>;
}

export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** Groq por su API compatible con OpenAI, con `fetch` y sin SDK. */
export function groqWriter(apiKey: string, model: string, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): PhraseWriter {
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  return {
    async write(system, user) {
      // gpt-oss a veces falla el modo JSON (400 json_validate_failed): un reintento y, si no, al banco.
      for (let intento = 0; ; intento++) {
        try {
          return await llamar(system, user);
        } catch (e) {
          if (intento === 0 && e instanceof Error && e.message.includes("json_validate_failed")) continue;
          throw e;
        }
      }
    },
  };

  async function llamar(system: string, user: string): Promise<{ frase: unknown; tokens?: number }> {
      const res = await f(GROQ_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          response_format: { type: "json_object" },
          temperature: 0.7,
          max_completion_tokens: 1024,
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
      });
      if (!res.ok) {
        const detalle = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`groq ${res.status}${detalle ? `: ${detalle}` : ""}`);
      }
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } };
      const content = json.choices?.[0]?.message?.content ?? "";
      let frase: unknown;
      try {
        frase = (JSON.parse(content) as { frase?: unknown }).frase;
      } catch {
        throw new Error("groq devolvió JSON inválido");
      }
      return { frase, tokens: json.usage?.total_tokens };
  }
}
