declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    TEST_MIGRATIONS: import("@cloudflare/vitest-plugin").D1Migration[];
    LLM_MODEL: string;
    HUB_URL: string;
    LISTS_URL: string;
    GROQ_API_KEY: string;
    HUB_API_KEY: string;
    HUB_CALLBACK_SECRET: string;
  }
}
