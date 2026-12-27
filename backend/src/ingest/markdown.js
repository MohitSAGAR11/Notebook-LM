const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
const FENCE = /^ {0,3}(```|~~~)/;
const MAX_HEADING = 200; // longer than this is a paragraph that happens to start with #
const PATH_SEPARATOR = " > ";
// Google Docs exports put each image at the end of the file as base64. The label
// must exclude everything that ^ matches after. If it could run past the end of
// its line, a file of "[" lines would be searched to the end once per line: hours.
const IMAGE_DEFINITION = /^\[[^\]\r\n\u2028\u2029]+\]:[ \t]*<?data:.*$/gm;
const INLINE_IMAGE_DATA = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g;

/** Embedded images are base64 text that would drown out the words. */
export const withoutImages = (markdown) => markdown.replace(IMAGE_DEFINITION, "").replace(INLINE_IMAGE_DATA, "");

/**
 * Split markdown on its headings. A section's heading includes its parents
 * ("Travel policy > Meals"), so a passage still says what it is about on its own.
 * @param {string} markdown
 * @returns {{ heading: string | null, page: null, text: string }[]}
 */
export function splitMarkdown(markdown) {
  const blocks = toBlocks(withoutImages(markdown.replace(/\r\n?/g, "\n")).split("\n"));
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

/** Drop the anchor Google Docs adds ("{#hotels}"), closing hashes and bold or code marks. */
function cleanHeading(raw) {
  return dropClosingHashes(dropAnchor(raw.trimEnd())).replace(/\*\*|__|`/g, "").trim();
}

// These two walk the title by hand, because the patterns for them retry from
// every character, and a file can hold thousands of headings built to be slow.
function dropAnchor(title) {
  const start = title.lastIndexOf("{#");
  const isAnchor = start >= 0 && title.indexOf("}", start) === title.length - 1;
  return isAnchor ? title.slice(0, start).trimEnd() : title;
}

function dropClosingHashes(title) {
  let end = title.length;
  while (title[end - 1] === "#") end -= 1;
  const rest = title.slice(0, end);
  return end < title.length && rest !== rest.trimEnd() ? rest.trimEnd() : title;
}
