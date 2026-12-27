// Hash addresses. The host serves one index.html, and Back keeps working.

const PAGES = {
  ask: { title: "Ask" },
  library: { title: "Library" },
  conflicts: { title: "Conflicts" },
  actions: { title: "Actions" },
  quality: { title: "Quality" },
  gaps: { title: "Gaps" },
  sources: { title: "Sources" },
  guide: { title: "How to use this" },
};
const ALIASES = { desk: "ask" }; // links to version 1
const PERSONA = /^[a-z0-9-]{1,40}$/;
const SITE = "Notebook-LLM";

const missing = Object.freeze({ name: "missing", id: null, as: null, passage: null });

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return null; // a cut-off or mistyped address
  }
}

/** @returns {{ name: string, id: string | null, as: string | null, passage: string | null }} */
export function parseRoute(hash) {
  const [path, query = ""] = hash.split("?");
  if (!path.startsWith("#/") || path === "#/") return { ...missing, name: "landing" };

  const [first, second] = path.slice(2).split("/");
  const name = Object.hasOwn(ALIASES, first) ? ALIASES[first] : first;
  if (!Object.hasOwn(PAGES, name)) return missing;

  const params = new URLSearchParams(query);
  const wanted = params.get("as")?.toLowerCase() ?? "";
  const route = { name, id: null, as: PERSONA.test(wanted) ? wanted : null, passage: params.get("p") };
  if (name !== "library" || !second) return route;

  const id = decode(second);
  return id === null ? missing : { ...route, name: "document", id };
}

/** The same address without the demo person, so a reload doesn't switch back to them. */
export function withoutPersona(hash) {
  const [path, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);
  params.delete("as");
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

/** A plain page of its own (public/privacy), because Google asks for its address. */
export const PRIVACY_HREF = "/privacy/";

/** The question page as someone in particular: a demo person, or a guest with their own file. */
export const askAsHref = (key) => `#/ask?as=${key}`;

export function documentHref(documentId, chunkId) {
  const base = `#/library/${encodeURIComponent(documentId)}`;
  return chunkId ? `${base}?p=${encodeURIComponent(chunkId)}` : base;
}

export function titleFor(route) {
  if (route.name === "landing") return `${SITE} · Ask your company's documents`;
  if (route.name === "document") return `Document · ${SITE}`;
  return `${PAGES[route.name]?.title ?? "Page not found"} · ${SITE}`;
}
