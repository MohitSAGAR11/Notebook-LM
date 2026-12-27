import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { siteHeaders } from "./siteHeaders.js";

/**
 * Leaves the engine of the search model out of the build. It is 15 MB, and
 * Netlify warns that files over 10 MB can make a deploy fail. Browsers fetch it
 * from a CDN instead, see src/upload/modelFiles.js.
 */
const withoutEngine = {
  name: "without-engine",
  enforce: "post",
  generateBundle(_options, bundle) {
    for (const name of Object.keys(bundle)) {
      if (name.endsWith(".wasm")) delete bundle[name];
    }
  },
};

export default defineConfig({
  plugins: [react(), withoutEngine],
  worker: { format: "es" }, // the upload's worker loads its large parts when it needs them
  preview: { headers: siteHeaders(process.env.VITE_API_URL) },
  server: {
    port: 5173,
    fs: { allow: [".", "../backend/src/shared"] },
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
});