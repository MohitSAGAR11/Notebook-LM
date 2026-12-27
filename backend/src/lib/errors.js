/** An error whose message is safe to show to the person using the app. */
export class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message shown to the user
   * @param {{ code?: string, cause?: unknown }} [options]
   */
  constructor(status, message, { code, cause } = {}) {
    super(message, { cause });
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message, options) => new HttpError(400, message, options);
export const unauthorized = (message = "Sign in to continue.") => new HttpError(401, message);
export const forbidden = (message = "You don't have access to do that.") => new HttpError(403, message);
export const notFound = (message = "Not found.") => new HttpError(404, message);
export const unavailable = (message, options) => new HttpError(503, message, options);

/**
 * Validate untrusted input against a Zod schema, or throw a readable 400.
 * @template T
 * @param {import("zod").ZodType<T>} schema
 * @param {unknown} input
 * @returns {T}
 */
export function parseInput(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const field = issue.path.join(".");
  throw badRequest(field ? `${field}: ${issue.message}` : issue.message, { code: "invalid_input" });
}
