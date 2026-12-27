import { badRequest, HttpError } from "../lib/errors.js";

const LINGER_MS = 5_000;
const IDLE_MS = 30_000; // a phone that lost its connection shouldn't keep everyone else waiting

const cutOff = (cause) => badRequest("The upload couldn't be read. Try again.", { cause });
const tooSlow = () => new HttpError(408, "The upload took too long. Try again, or use a faster connection.");
const tooLarge = () =>
  new HttpError(413, "That file has more text than this server can take. Split it into smaller files.", {
    code: "file_too_large",
  });

/**
 * Hand over the body of an upload piece by piece as it arrives. Nothing of it
 * is collected here, and nothing touches the disk, so nothing is left behind.
 * @param {{ maxBytes: number, timeoutMs: number, onPiece: (piece: Buffer) => void, idleMs?: number, lingerMs?: number }} options
 *   whatever `onPiece` throws refuses the upload. `timeoutMs` is for all of it, `idleMs` for the wait for the next piece
 * @returns {Promise<void>} once everything has arrived
 */
export function receiveBody(req, res, { maxBytes, timeoutMs, onPiece, idleMs = IDLE_MS, lingerMs = LINGER_MS }) {
  return new Promise((resolve, reject) => {
    if (req.destroyed) return reject(cutOff());
    let size = 0;
    const stopWaiting = () => [whole, next].forEach(clearTimeout);
    const refuse = (err) => {
      stopWaiting();
      req.off("data", take).resume(); // the rest is thrown away as it comes
      // Hanging up at once could take the answer away from someone who is still sending.
      res.once("finish", () => setTimeout(() => req.destroy(), lingerMs).unref());
      reject(err);
    };
    const take = (piece) => {
      next.refresh();
      size += piece.length;
      if (size > maxBytes) return refuse(tooLarge());
      try {
        onPiece(piece);
      } catch (err) {
        refuse(err);
      }
    };
    const whole = setTimeout(() => refuse(tooSlow()), timeoutMs);
    const next = setTimeout(() => refuse(tooSlow()), idleMs);
    if (Number(req.headers["content-length"] ?? 0) > maxBytes) return refuse(tooLarge());

    req.on("data", take);
    req.once("end", resolve);
    req.once("error", (err) => reject(cutOff(err)));
    req.once("close", () => {
      stopWaiting();
      reject(cutOff()); // changes nothing when everything had arrived
    });
  });
}
