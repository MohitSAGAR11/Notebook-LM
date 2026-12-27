import { randomBytes } from "node:crypto";
import { availableParallelism } from "node:os";
import { z } from "zod";

const MIN_SECRET_LENGTH = 32;
const DEFAULT_ORIGINS = "http://localhost:5173,https://rag-notebook-lm.netlify.app";

const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => value || undefined);
const flag = (fallback) =>
  z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? fallback : value === "true"));
const list = z
  .string()
  .default("")
  .transform((value) => value.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean));

const optionalList = optionalText.pipe(list.optional());

const EnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  RENDER_EXTERNAL_URL: optionalText,
  ALLOWED_ORIGINS: z.string().default(DEFAULT_ORIGINS),
  DATABASE_URL: optionalText,
  PGLITE_DIR: optionalText,
  SESSION_SECRET: optionalText,
  ENCRYPTION_KEY: optionalText,
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_PICKER_API_KEY: optionalText,
  GOOGLE_SERVICE_ACCOUNT_JSON: optionalText,
  ADMIN_EMAILS: list,
  COMPANY_DOMAINS: list,
  DEMO_MODE: flag(true),
  GUEST_MODE: flag(undefined),
  SLACK_BOT_TOKEN: optionalText,
  SLACK_SIGNING_SECRET: optionalText,
  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(30),
  RERANK_ENABLED: flag(undefined),
  MIN_RERANK_SCORE: z.coerce.number().optional(),
  OPENROUTER_API_KEY: optionalText,
  OPENROUTER_MODEL: optionalText,
  GROQ_API_KEY: optionalText,
  GROQ_MODEL: optionalText,
  GEMINI_API_KEY: optionalText,
  GEMINI_MODEL: optionalText,
  OLLAMA_MODEL: optionalText, // local development only
  OLLAMA_URL: z.string().default("http://127.0.0.1:11434"),
  LLM_DAILY_LIMITS: optionalText, // JSON, e.g. {"openrouter":50,"groq":100}
  LLM_PRIVATE_PROVIDERS: optionalList, // e.g. "groq,gemini"
  LLM_VISITOR_SHARE_PERCENT: optionalText.pipe(z.coerce.number().int().min(0).max(100).optional()),
});

/**
 * Read and validate the environment once. Everything else takes `config`.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadConfig(env = process.env) {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${problems}`);
  }
  const e = parsed.data;
  if (e.SESSION_SECRET && e.SESSION_SECRET.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }

  return Object.freeze({
    env: e.NODE_ENV,
    // On Render even without the setting: the embedded database needs more memory than the server has.
    isProduction: e.NODE_ENV === "production" || Boolean(e.RENDER_EXTERNAL_URL),
    port: e.PORT,
    // Render's own balancer, Cloudflare in front of it, and the connection itself.
    trustedProxies: e.RENDER_EXTERNAL_URL ? 3 : 1,
    externalUrl: e.RENDER_EXTERNAL_URL,
    allowedOrigins: e.ALLOWED_ORIGINS.split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
    databaseUrl: e.DATABASE_URL,
    pgliteDir: e.PGLITE_DIR,
    // Without a configured secret, sessions simply end when the server restarts.
    sessionSecret: e.SESSION_SECRET ?? randomBytes(MIN_SECRET_LENGTH).toString("hex"),
    hasStableSessions: Boolean(e.SESSION_SECRET),
    encryptionKey: e.ENCRYPTION_KEY,
    googleClientId: e.GOOGLE_CLIENT_ID,
    googlePicker: pickerSettings(e),
    googleServiceAccountJson: e.GOOGLE_SERVICE_ACCOUNT_JSON,
    adminEmails: e.ADMIN_EMAILS,
    companyDomains: e.COMPANY_DOMAINS,
    demoMode: e.DEMO_MODE,
    guestMode: e.GUEST_MODE ?? e.DEMO_MODE, // a private server shouldn't let strangers in by accident
    slack: Object.freeze({ botToken: e.SLACK_BOT_TOKEN, signingSecret: e.SLACK_SIGNING_SECRET }),
    syncIntervalMinutes: e.SYNC_INTERVAL_MINUTES,
    // Reranking one question takes about 3 CPU-seconds, so half a minute on a
    // tenth of a CPU. Servers with a single CPU or less go without it.
    rerankEnabled: e.RERANK_ENABLED ?? availableParallelism() > 1,
    minRerankScore: e.MIN_RERANK_SCORE,
    llm: Object.freeze({
      openrouter: { apiKey: e.OPENROUTER_API_KEY, model: e.OPENROUTER_MODEL },
      groq: { apiKey: e.GROQ_API_KEY, model: e.GROQ_MODEL },
      gemini: { apiKey: e.GEMINI_API_KEY, model: e.GEMINI_MODEL },
      ollama: { url: e.OLLAMA_URL, model: e.OLLAMA_MODEL },
      dailyLimits: parseLimits(e.LLM_DAILY_LIMITS),
      privateProviders: e.LLM_PRIVATE_PROVIDERS,
      visitorSharePercent: e.LLM_VISITOR_SHARE_PERCENT,
    }),
  });
}

/** Google's file window needs the project number, which every client ID starts with. */
function pickerSettings({ GOOGLE_CLIENT_ID: clientId, GOOGLE_PICKER_API_KEY: apiKey }) {
  const appId = /^(\d+)-/.exec(clientId ?? "")?.[1];
  return appId && apiKey ? Object.freeze({ apiKey, appId }) : null;
}

function parseLimits(raw) {
  if (!raw) return Object.freeze({});
  try {
    return Object.freeze(z.record(z.string(), z.number().int().min(0)).parse(JSON.parse(raw)));
  } catch (err) {
    throw new Error(`LLM_DAILY_LIMITS must be JSON like {"openrouter":50}: ${err.message}`, { cause: err });
  }
}
