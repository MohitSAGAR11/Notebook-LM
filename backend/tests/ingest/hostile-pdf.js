import { constants, deflateRawSync } from "node:zlib";

const ZLIB_HEADER = Buffer.from([0x78, 0x9c]);
const BLOCK_CHARACTERS = 1_000_000;
const PAGE_WITH_FONT = "<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F 5 0 R >> /XObject << /A 6 0 R >> >> >>";
const HELVETICA = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
const SHORT_TEXT = { stream: "BT /F 10 Tf 10 400 Td (hello) Tj ET" };

/** One small page that shows `characters` characters, 200 at a time. */
export const pdfFullOfText = (characters) =>
  assemble([PAGE_WITH_FONT, inflatesTo(`BT /F 1 Tf (${"a".repeat(199)} ) Tj ET\n`, characters / 200), HELVETICA]);

/** Thousands of lines on one page, a letter or so each. */
export const pdfFullOfLines = (lines) =>
  assemble([PAGE_WITH_FONT, inflatesTo("BT /F 10 Tf 1 0 0 1 0 700 Tm (a) Tj 0 -12 Td (b) Tj ET\n", lines / 2), HELVETICA]);

/** A few hundred KB whose font unpacks to `bytes`. The unpacked font lives outside the JavaScript heap. */
export function pdfWithHugeFont(bytes) {
  const font = "<< /Type /Font /Subtype /TrueType /BaseFont /X /FontDescriptor 6 0 R >>";
  const descriptor = "<< /Type /FontDescriptor /FontName /X /Flags 4 /FontFile2 7 0 R >>";
  return assemble([PAGE_WITH_FONT, SHORT_TEXT, font, descriptor, inflatesTo("\u0000\u0001\u0000\u0000", bytes / 4)]);
}

/** Forms that each draw the next one ten times: a billion letters from a 3 KB file. */
export function pdfThatNeverEnds() {
  const DEPTH = 9;
  const drawTenTimes = "/A Do ".repeat(10);
  const forms = Array.from({ length: DEPTH }, (_, i) => ({
    stream: i === DEPTH - 1 ? "BT /F 1 Tf (x) Tj ET" : drawTenTimes, // forms without text are skipped
    dict: `/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /Font << /F 5 0 R >> /XObject << /A ${7 + i} 0 R >> >>`,
  }));
  return assemble([PAGE_WITH_FONT, { stream: drawTenTimes }, HELVETICA, ...forms]);
}

/** A stream of `unit` repeated, built from identical compressed blocks so making it is instant. */
function inflatesTo(unit, times) {
  const perBlock = Math.floor(BLOCK_CHARACTERS / unit.length);
  const compress = (count, options) => deflateRawSync(Buffer.from(unit.repeat(count), "latin1"), options);
  const block = compress(perBlock, { finishFlush: constants.Z_FULL_FLUSH });
  const blocks = Array.from({ length: Math.floor(times / perBlock) }, () => block);
  return { stream: Buffer.concat([ZLIB_HEADER, ...blocks, compress(times % perBlock)]), dict: "/Filter /FlateDecode" };
}

/** The page is object 3; what follows it is numbered from 4. */
function assemble(objects) {
  const all = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 612 792] >>", ...objects];
  const parts = [Buffer.from("%PDF-1.5\n")];
  const offsets = [];
  let length = parts[0].length;
  const push = (data) => {
    const part = Buffer.from(data);
    parts.push(part);
    length += part.length;
  };
  all.forEach((object, i) => {
    offsets.push(length);
    push(`${i + 1} 0 obj\n`);
    if (typeof object === "string") push(object);
    else {
      push(`<< /Length ${object.stream.length} ${object.dict ?? ""} >>\nstream\n`);
      push(object.stream);
      push("\nendstream");
    }
    push("\nendobj\n");
  });
  const xref = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  push(`xref\n0 ${all.length + 1}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF`);
  return Buffer.concat(parts);
}
