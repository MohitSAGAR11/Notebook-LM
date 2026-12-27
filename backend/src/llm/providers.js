/**
 * The free providers, in the order they are tried: OpenRouter's free models can
 * take half a minute, so it comes last. Each speaks the same chat completions
 * format. Free models and limits change often: override them with
 * the *_MODEL variables and LLM_DAILY_LIMITS (checked December 2026).
 */
const CLOUD_TIMEOUT_MS = 30_000; // per provider, while a person waits
const LOCAL_TIMEOUT_MS = 120_000; // a local model on a CPU is slow

// Reasoning models spend the token limit on thinking first, and an exhausted
// limit means an empty reply. Every request gets this much on top.
const REASONING_HEADROOM_TOKENS = 2048;
const REASONING_BUDGET_TOKENS = 1024;

const OPENROUTER_FALLBACK_MODEL = "openrouter/free"; // routes to any free model that is up

const PROVIDERS = [
  {
    name: "groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    defaultModel: "openai/gpt-oss-120b",
    defaultDailyLimit: 100,
    extras: (model, limit) => ({
      max_completion_tokens: limit,
      // Groq answers 400 to a reasoning setting the model doesn't know.
      ...(model.includes("gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {}),
    }),
  },
  {
    name: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-3.5-flash-lite",
    defaultDailyLimit: 500,
    extras: (_model, limit) => ({ max_tokens: limit }),
  },
  {
    name: "openrouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
    defaultDailyLimit: 50,
    extras: (model, limit) => ({
      models: [...new Set([model, OPENROUTER_FALLBACK_MODEL])],
      max_tokens: limit,
      reasoning: { max_tokens: REASONING_BUDGET_TOKENS },
    }),
  },
];

/**
 * @typedef {object} ChainEntry
 * @property {string} name
 * @property {string} url
 * @property {string} [apiKey]
 * @property {string} model
 * @property {number} timeoutMs
 * @property {number} [dailyLimit] undefined means no limit
 * @property {(model: string, limit: number) => object} extras provider-specific body fields
 */

/** Providers that are set up, in order. @returns {ChainEntry[]} */
export function buildChain({ llm, isProduction }) {
  const cloud = PROVIDERS.filter(({ name }) => llm[name]?.apiKey).map(
    ({ name, url, defaultModel, defaultDailyLimit, extras }) => ({
      name,
      url,
      extras,
      apiKey: llm[name].apiKey,
      model: llm[name].model ?? defaultModel,
      timeoutMs: CLOUD_TIMEOUT_MS,
      dailyLimit: llm.dailyLimits?.[name] ?? defaultDailyLimit,
    }),
  );
  if (isProduction || !llm.ollama?.model) return cloud;
  const ollama = {
    name: "ollama",
    url: `${llm.ollama.url.replace(/\/+$/, "")}/v1/chat/completions`,
    extras: (_model, limit) => ({ max_tokens: limit }),
    model: llm.ollama.model,
    timeoutMs: LOCAL_TIMEOUT_MS,
    dailyLimit: llm.dailyLimits?.ollama,
  };
  return [...cloud, ollama];
}

/** @param {ChainEntry} entry @param {{ messages: object[], maxTokens: number, temperature: number }} request */
export function buildRequest(entry, { messages, maxTokens, temperature }) {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(entry.apiKey ? { Authorization: `Bearer ${entry.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: entry.model,
      messages,
      temperature,
      ...entry.extras(entry.model, maxTokens + REASONING_HEADROOM_TOKENS),
    }),
  };
}
