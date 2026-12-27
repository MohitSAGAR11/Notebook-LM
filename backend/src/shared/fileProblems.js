/** Why a file can't be used, in words for the person who added it. */
const MESSAGES = Object.freeze({
  cant_prepare: "This browser couldn't prepare that file for search. Try another browser, or a computer.",
  damaged: "That PDF couldn't be read. It may be damaged. Try exporting it again.",
  empty: "That file is empty.",
  locked: "That PDF is locked with a password. Remove the password and try again.",
  no_memory: "This device doesn't have enough free memory for that file. Try a computer, or a smaller file.",
  no_text: "That PDF has no text in it. If it's a scan, run text recognition (OCR) on it first.",
  not_text: "That isn't a text file, even though its name says so.",
  too_many_pages: "That PDF has too many pages. Split it into smaller files.",
  too_much_text: "That file has too much text. Split it into smaller files.",
  unreadable: "That file couldn't be opened. It may have been moved or changed. Choose it again.",
});

export class FileProblem extends Error {
  /** @param {keyof typeof MESSAGES} code */
  constructor(code, options) {
    super(MESSAGES[code], options);
    this.name = "FileProblem";
    this.code = code;
  }
}
