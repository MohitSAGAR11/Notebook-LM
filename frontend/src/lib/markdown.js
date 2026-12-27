// Answers are untrusted text. They become HTML, get sanitised, and are then
// read back as a plain tree that React draws, so nothing the model writes is
// ever inserted as HTML.
import { Marked } from "marked";
import DOMPurify from "dompurify";
import { splitMarkers } from "./sources.js";

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const ALLOWED_TAGS = [
  "p", "br", "hr", "strong", "em", "del", "sup", "sub", "code", "pre", "blockquote", "a",
  "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tr", "th", "td",
];
const ALLOWED_ATTR = ["href", "start", "align"];
// "[1]" in code is code, and in a link it is part of the link's own words.
const LITERAL_TAGS = new Set(["code", "pre", "a"]);
// Between these tags white space means nothing, and React rejects it.
const ROW_TAGS = new Set(["table", "thead", "tbody", "tr"]);
const HEADING = /^h([1-6])$/;
const HEADING_OFFSET = 2; // the question is an h2
const LOWEST_HEADING = 6;

// Markdown reads "[1]: address" and "[1](address)" as links. In an answer "[1]"
// is a citation, and a document must not be able to point it somewhere else.
const parser = new Marked({ gfm: true, breaks: false }).use({
  tokenizer: {
    def: () => undefined,
    link: (src) => (/^\[\d+\]\(/.test(src) ? undefined : false),
  },
});

export const markdownToHtml = (text) => parser.parse(text ?? "", { async: false });

function tagFor(tagName) {
  const tag = tagName.toLowerCase();
  const level = HEADING.exec(tag)?.[1];
  return level ? `h${Math.min(LOWEST_HEADING, Number(level) + HEADING_OFFSET)}` : tag;
}

const isNotBlank = (child) => typeof child !== "string" || child.trim() !== "";

/**
 * An answer's links are written by a model that has read other people's text.
 * Words can hide where a link goes, and an address can carry data out, so a
 * link becomes plain text with its address in view.
 */
function linkAsText(node, children) {
  const href = node.getAttribute("href");
  const isBareAddress = children.length === 1 && children[0] === href;
  return href && !isBareAddress ? [...children, ` (${href})`] : children;
}

function attributesOf(node) {
  const found = ALLOWED_ATTR.map((name) => [name, node.getAttribute(name)]).filter(([, value]) => value);
  return Object.fromEntries(found);
}

/**
 * Read a sanitised DOM fragment as plain data, with `[n]` markers picked out.
 * @param {Node} parent
 * @param {Record<number, number>} numbers see fileCitations
 */
export function toTree(parent, numbers, isLiteral = false) {
  return [...parent.childNodes].flatMap((node) => {
    if (node.nodeType === TEXT_NODE) return isLiteral ? [node.data] : splitMarkers(node.data, numbers);
    if (node.nodeType !== ELEMENT_NODE) return [];
    const tag = tagFor(node.tagName);
    const children = toTree(node, numbers, isLiteral || LITERAL_TAGS.has(tag));
    if (tag === "a") return linkAsText(node, children);
    return [{ tag, attrs: attributesOf(node), children: ROW_TAGS.has(tag) ? children.filter(isNotBlank) : children }];
  });
}

export function parseAnswer(text, numbers) {
  const fragment = DOMPurify.sanitize(markdownToHtml(text), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    RETURN_DOM_FRAGMENT: true,
  });
  return toTree(fragment, numbers);
}
