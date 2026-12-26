import { defineConfig, devices } from "@playwright/test";

const API_PORT = 3911;
const WEB_PORT = 3912;
const LLM_PORT = 3910;
const LLM_URL = `http://127.0.0.1:${LLM_PORT}`;
const SERVER_START_MS = 180_000; // the first run downloads the search models and seeds the demo

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  workers: 2,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  projects: [
    { name: "setup", testMatch: /.*\.setup\.js/ },
    { name: "app", testMatch: /.*\.spec\.js/, dependencies: ["setup"] },
  ],
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: [
    { command: "node e2e/fake-llm.mjs", url: LLM_URL, env: { FAKE_LLM_PORT: String(LLM_PORT) } },
    {
      command: "node src/index.js",
      cwd: "../backend",
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      timeout: SERVER_START_MS,
      env: {
        NODE_ENV: "test",
        PORT: String(API_PORT),
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? "", // empty: embedded Postgres
        SESSION_SECRET: "end-to-end-tests-only-0123456789abcdef",
        ALLOWED_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
        OLLAMA_URL: LLM_URL,
        OLLAMA_MODEL: "fake",
        OPENROUTER_API_KEY: "",
        GROQ_API_KEY: "",
        GEMINI_API_KEY: "",
        SYNC_INTERVAL_MINUTES: "0",
      },
    },
    {
      command: `npx vite build --outDir node_modules/.e2e-dist --emptyOutDir && npx vite preview --outDir node_modules/.e2e-dist --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      timeout: SERVER_START_MS,
      env: { VITE_API_URL: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
