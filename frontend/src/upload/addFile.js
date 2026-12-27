import { packUpload } from "../../../backend/src/shared/uploadFormat.js";

/**
 * Adds a file to the library. It is read and prepared here in the browser: the
 * server is far too small for a book, and this way the file itself stays with
 * its owner. Only its text and vectors are sent.
 *
 * What was made of a file is remembered for as long as the page holds the file,
 * so sending it again after a failure doesn't repeat minutes of work.
 *
 * @param {{ read: Function, embed: Function, check: Function, send: Function, now?: () => number }} deps
 */
export function createAdder({ read, embed, check, send, now = Date.now }) {
  const passagesOf = remember((file, { limits, signal, onPhase }) => {
    const show = byPercent((progress, page, pages) => onPhase({ name: "reading", page, pages, progress }));
    onPhase({ name: "reading", page: 0, pages: null, progress: 0 });
    return read(file, { maxCharacters: limits.maxCharacters, signal, onPage: (page, pages) => show(page / pages, page, pages) });
  });

  const vectorsOf = remember((file, { passages, signal, onPhase }) => {
    let start = null; // of the passages: how long the download before them took says nothing about the rest
    const show = byPercent((progress, step) => {
      if (step === "passages") start ??= now();
      onPhase({ name: "preparing", step, progress, ...(start && { spentMs: now() - start }) });
    });
    onPhase({ name: "preparing", step: "model", progress: 0 });
    return embed(passages, { signal, onProgress: ({ step, fraction }) => show(fraction, step) });
  });

  async function vectorsIfPossible(file, wish, options) {
    if (wish === "skip") return null;
    try {
      return await vectorsOf(file, options);
    } catch (err) {
      const canServerDoIt = wish === "wanted" && err.name !== "AbortError";
      if (canServerDoIt) return null; // only more slowly
      throw err;
    }
  }

  /**
   * @param {File} file
   * @param {{ limits: { maxCharacters: number }, signal: AbortSignal, onPhase: (phase: object) => void }} options
   * @returns {Promise<{ document: object }>}
   */
  return async (file, { limits, signal, onPhase }) => {
    const { passages, room, contentHash } = await passagesOf(file, { limits, signal, onPhase });
    const { vectors: wish } = await check({ name: file.name, passages: passages.length, room, contentHash }, signal);
    const vectors = await vectorsIfPossible(file, wish, { passages, signal, onPhase });

    const rows = passages.map(({ heading, page, text }) => [heading, page, text]);
    const body = new Blob(packUpload({ name: file.name, bytes: file.size, passages: rows }, vectors));
    const show = byPercent((progress) => onPhase({ name: "sending", progress }));
    onPhase({ name: "sending", progress: 0 });
    return send(body, { signal, onProgress: show, onSent: () => onPhase({ name: "saving", since: now() }) });
  };
}

/** Does `work` once for each file, unless it fails. */
function remember(work) {
  const results = new WeakMap();
  return async (file, options) => {
    if (!results.has(file)) results.set(file, await work(file, options));
    return results.get(file);
  };
}

/** Passes a share on only when its percentage changes, because every report draws the page again. */
function byPercent(report) {
  let last = "";
  return (share, ...rest) => {
    const now = `${Math.floor(share * 100)} ${rest.at(0) ?? ""}`;
    if (now === last) return;
    last = now;
    report(share, ...rest);
  };
}
