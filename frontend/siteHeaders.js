import { readFileSync } from "node:fs";

const POLICY = "Content-Security-Policy";

/**
 * What Netlify sends with every page, from public/_headers. With them a preview
 * on this computer blocks what the real site would, and so do the browser tests.
 * @param {string} [api] the server's address, which has no https on this computer
 * @returns {Record<string, string>}
 */
export function siteHeaders(api = "") {
  const file = readFileSync(new URL("./public/_headers", import.meta.url), "utf8");
  const [, rules] = file.match(/^\/\*\r?\n((?:[ \t]+.*\r?\n)+)/m);
  const headers = Object.fromEntries(rules.trim().split(/\r?\n/).map((line) => line.trim().split(/:\s(.*)/).slice(0, 2)));
  const policy = headers[POLICY].replace("connect-src 'self'", `connect-src 'self' ${api}`).replace("; upgrade-insecure-requests", "");
  return { ...headers, [POLICY]: policy };
}
