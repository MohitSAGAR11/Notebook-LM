const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
const FENCE = /^ {0,3}(```|~~~)/;
const MAX_HEADING = 200; // longer than this is a paragraph that happens to start with #
const PATH_SEPARATOR = " > ";
// Google Docs exports put each image at the end of the file as base64.
const IMAGE_DEFINITION = /^\[[^\]]+\]:\s*<?data:.*$/gm;
const INLINE_IMAGE_DATA = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g;

/**
 * Split markdown on its headings. A section's heading includes its parents
 * ("Travel policy > Meals"), so a passage still says what it is about on its own.
 * @param {string} markdown
 * @returns {{ heading: string | null, page: null, text: string }[]}
 */
export function splitMarkdown(markdown) {
  const text = markdown.replace(/\r\n?/g, "\n").replace(IMAGE_DEFINITION, "").replace(INLINE_IMAGE_DATA, "");
  const blocks = toBlocks(text.split("\n"));
  return blocks.flatMap((block, i) => toSection(block, blocks[i + 1]));
}

/** One block per heading: its parents and title, and the lines under it. */
function toBlocks(lines) {
  let block = { level: 0, path: [], lines: [] };
  let isInFence = false;
  const blocks = [];
  for (const line of lines) {
    const match = isInFence ? null : HEADING.exec(line);
    if (FENCE.test(line)) isInFence = !isInFence;
    if (!match || match[2].length > MAX_HEADING) {
      block.lines.push(line);
      continue;
    }
    blocks.push(block);
    const level = match[1].length;
    const parents = block.path.filter((heading) => heading.level < level);
    block = { level, path: [...parents, { level, title: cleanHeading(match[2]) }], lines: [] };
  }
  return [...blocks, block];
}

function toSection(block, next) {
  const text = block.lines.join("\n").trim();
  if (text) return [{ heading: joinPath(block.path), page: null, text }];
  // The titles of parents live on in their children's headings. A heading with
  // neither text nor children would vanish, so keep it as text.
  const hasChildren = next !== undefined && next.level > block.level;
  if (block.path.length === 0 || hasChildren) return [];
  return [{ heading: joinPath(block.path.slice(0, -1)), page: null, text: block.path.at(-1).title }];
}

const joinPath = (path) => path.map((heading) => heading.title).filter(Boolean).join(PATH_SEPARATOR) || null;

const cleanHeading = (raw) =>
  raw
    .replace(/\s*\{#[^}]*\}\s*$/, "") // anchors in Google Docs exports
    .replace(/\s+#+\s*$/, "")
    .replace(/\*\*|__|`/g, "")
    .trim();
