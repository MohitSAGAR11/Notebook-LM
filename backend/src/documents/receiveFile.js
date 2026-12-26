import multer from "multer";
import { badRequest, HttpError } from "../lib/errors.js";
import { cleanFileName, extensionOf } from "./fileName.js";
import { UPLOAD_EXTENSIONS, UPLOAD_MAX_BYTES } from "./limits.js";

const FIELD = "file";
const MAX_TEXT_FIELDS = 5;
const MAX_FIELD_BYTES = 1024;
const MEGABYTE = 1024 * 1024;

const TOO_LARGE = `That file is over the ${UPLOAD_MAX_BYTES / MEGABYTE} MB limit.`;
const WRONG_TYPE = `That file type isn't supported. Use ${UPLOAD_EXTENSIONS.join(", ")}.`;

// Kept in memory: the server's disk is temporary, and nothing is left behind.
const parseMultipart = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8", // browsers send file names as UTF-8
  limits: { fileSize: UPLOAD_MAX_BYTES, files: 1, fields: MAX_TEXT_FIELDS, fieldSize: MAX_FIELD_BYTES },
  fileFilter: (_req, file, done) => {
    const isSupported = UPLOAD_EXTENSIONS.includes(extensionOf(cleanFileName(file.originalname)));
    done(isSupported ? null : badRequest(WRONG_TYPE, { code: "unsupported_type" }), isSupported);
  },
}).single(FIELD);

/**
 * Read the one file out of a multipart request.
 * @returns {Promise<{ name: string, buffer: Buffer }>} with a name that is safe to show
 */
export function receiveFile(req, res) {
  return new Promise((resolve, reject) => {
    parseMultipart(req, res, (err) => {
      if (err) return reject(toUploadError(err));
      if (!req.file) return reject(badRequest("Choose a file to upload."));
      resolve({ name: cleanFileName(req.file.originalname), buffer: req.file.buffer });
    });
  });
}

function toUploadError(err) {
  if (err instanceof HttpError) return err;
  if (err.code === "LIMIT_FILE_SIZE") return new HttpError(413, TOO_LARGE, { code: "file_too_large" });
  if (err.code === "LIMIT_FILE_COUNT") return badRequest("Upload one file at a time.");
  return badRequest("The upload couldn't be read. Try again.", { cause: err }); // malformed or cut off
}
