export type Env = {
  DB: D1Database;
  LLM_MODEL: string;
  HUB_URL: string;
  LISTS_URL: string;
  GROQ_API_KEY?: string;
  HUB_API_KEY?: string;
  HUB_CALLBACK_SECRET?: string;
};
