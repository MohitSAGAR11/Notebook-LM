import { forbidden, unauthorized, unavailable } from "../lib/errors.js";
import { normalizeEmail } from "./principals.js";

const NOT_CONFIGURED = "Google sign-in isn't set up on this server yet.";
const UNREACHABLE = "Couldn't reach Google to check your sign-in. Try again in a moment.";
const REFUSED = "Google sign-in didn't work. Try signing in again.";
const NO_VERIFIED_EMAIL = "Your Google account has no verified email address, so you can't sign in with it.";

const ASCII_ONLY = /^[\x21-\x7e]+$/;

/**
 * Checks Google Identity Services ID tokens: signature, audience, issuer and
 * expiry (by google-auth-library), then that Google verified the email.
 * @param {{ googleClientId?: string }} config
 * @param {{ client?: import("google-auth-library").OAuth2Client }} [deps]
 */
export function createGoogleVerifier({ googleClientId }, { client } = {}) {
  let ready = client;
  // Imported on first use to keep the server's start fast. One client is kept,
  // because it caches Google's certificates.
  const getClient = async () => (ready ??= new (await import("google-auth-library")).OAuth2Client());
  return {
    /** @param {string} credential */
    async verifyIdToken(credential) {
      // The library skips the audience check when it is given none, so a
      // missing client id has to stop here.
      if (!googleClientId) throw unavailable(NOT_CONFIGURED, { code: "google_not_configured" });
      return toIdentity(await readClaims(await getClient(), credential, googleClientId));
    },
  };
}

async function readClaims(client, idToken, audience) {
  try {
    await client.getFederatedSignonCertsAsync(); // cached; fetched apart so an outage isn't a refusal
  } catch (err) {
    console.warn(`[auth] Google certificates unavailable: ${err.message}`);
    throw unavailable(UNREACHABLE, { cause: err });
  }
  try {
    const ticket = await client.verifyIdToken({ idToken, audience });
    return ticket.getPayload();
  } catch (err) {
    // The library's messages quote the token and its claims after the first colon.
    console.warn(`[auth] Google token refused: ${String(err.message).split(":")[0]}`);
    throw unauthorized(REFUSED);
  }
}

function toIdentity(claims) {
  // Permissions compare lower-cased addresses, and some non-ASCII letters
  // lower-case to ASCII ones: an address with a Kelvin sign would become a
  // different person's address with a "k".
  const email = ASCII_ONLY.test(claims.email ?? "") ? normalizeEmail(claims.email) : null;
  if (!claims.sub || !email || claims.email_verified !== true) throw forbidden(NO_VERIFIED_EMAIL);
  return {
    sub: claims.sub,
    email,
    emailVerified: true,
    name: claims.name ?? null,
    picture: claims.picture ?? null,
    hostedDomain: claims.hd?.toLowerCase() ?? null,
  };
}
