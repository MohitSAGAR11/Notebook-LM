import { HttpError } from "../../lib/errors.js";

const BAD_GATEWAY = 502;

/**
 * A Google Drive request that failed. The message is written for the admin and
 * never contains credentials, file names or file content.
 */
export class DriveError extends HttpError {
  /**
   * @param {string} message
   * @param {{ driveStatus?: number | null, reason?: string | null, isTransient?: boolean }} [details]
   */
  constructor(message, { driveStatus = null, reason = null, isTransient = false } = {}) {
    super(BAD_GATEWAY, message, { code: "drive_error" });
    this.name = "DriveError";
    this.driveStatus = driveStatus;
    this.reason = reason;
    this.isTransient = isTransient;
  }
}

// https://developers.google.com/workspace/drive/api/guides/handle-errors
const RETRYABLE_403 = new Set(["userRateLimitExceeded", "rateLimitExceeded"]);
const MESSAGES = {
  accessNotConfigured: "The Google Drive API isn't turned on for this Google Cloud project. Turn it on and try again.",
  exportSizeLimitExceeded: "This Google Doc is too large for Google to export.",
  dailyLimitExceeded: "This Google Cloud project has used up its Drive requests for today.",
};

export const unreachable = () =>
  new DriveError("Google Drive couldn't be reached. Try again in a few minutes.", { reason: "unreachable", isTransient: true });

export const badCredentials = () =>
  new DriveError(
    "Google didn't accept the service account key. It may have been deleted. Create a new key and connect the folder again.",
    { driveStatus: 401, reason: "invalidCredentials" },
  );

/** @param {Response} response a response that isn't ok; its body is read here */
export async function errorFromResponse(response) {
  const { status } = response;
  const reason = readReason(await response.text().catch(() => ""));
  if (status === 401) return badCredentials();
  if (status === 429 || (status === 403 && RETRYABLE_403.has(reason))) {
    return new DriveError("Google Drive is limiting requests right now. Try again in a few minutes.", {
      driveStatus: status,
      reason,
      isTransient: true,
    });
  }
  if (status >= 500) return new DriveError(unreachable().message, { driveStatus: status, reason, isTransient: true });
  if (status === 404) {
    return new DriveError("Google Drive can't find this, or it isn't shared with the app.", { driveStatus: status, reason });
  }
  const message = MESSAGES[reason] ?? `Google Drive refused the request (${status}${reason ? `, ${reason}` : ""}).`;
  return new DriveError(message, { driveStatus: status, reason });
}

/** Only the machine-readable reason: Google's messages can quote file names. */
function readReason(body) {
  try {
    const reason = JSON.parse(body)?.error?.errors?.[0]?.reason;
    return /^\w{1,64}$/.test(reason ?? "") ? reason : null;
  } catch {
    return null; // an HTML error page from a proxy has no reason to give
  }
}
