import { hash } from "node:crypto";
import { cutSections, hashPassage, PASSAGE_LIMITS } from "../shared/passages.js";

export const CHUNK_LIMITS = PASSAGE_LIMITS;

/** In hex. @param {string} text */
export const sha256 = (text) => hash("sha256", text);

/** A passage with the hash that tells whether it is stored already. @param {import("../shared/passages.js").Passage} passage */
export const toChunk = ({ heading, page, text }) => ({ text, heading, page, hash: hashPassage({ heading, text }, sha256) });

/**
 * @param {import("../shared/passages.js").Passage[]} sections
 * @returns {{ text: string, heading: string | null, page: number | null, hash: string }[]}
 */
export const chunkSections = (sections) => cutSections(sections, sha256).map(toChunk);
