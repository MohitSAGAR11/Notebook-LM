import { createSign, generateKeyPairSync } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

/**
 * Signs ID tokens the way Google does, with a key made for this test run, so
 * the real library's checks run without calling Google.
 */
export const CLIENT_ID = "test-client.apps.googleusercontent.com";
const KEY_ID = "test-key";
const HOUR_S = 3600;

const newKeyPair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const googleKeys = newKeyPair();
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** @param {object} [claims] overrides; set one to undefined to leave it out */
export function googleToken(claims = {}, { privateKey = googleKeys.privateKey, header = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-sub-1",
    email: "ada@x.com",
    email_verified: true,
    name: "Ada",
    picture: "https://lh3.googleusercontent.com/a/ada",
    iat: now,
    exp: now + HOUR_S,
    ...claims,
  };
  const signed = `${base64url({ alg: "RS256", kid: KEY_ID, typ: "JWT", ...header })}.${base64url(payload)}`;
  return `${signed}.${createSign("RSA-SHA256").update(signed).sign(privateKey, "base64url")}`;
}

export const strangersKey = () => newKeyPair().privateKey;

/** The real client, with Google's certificate download replaced by our key. */
export function offlineGoogleClient({ certsError } = {}) {
  const client = new OAuth2Client();
  const pem = googleKeys.publicKey.export({ type: "spki", format: "pem" });
  client.getFederatedSignonCertsAsync = async () => {
    if (certsError) throw certsError;
    return { certs: { [KEY_ID]: pem }, format: "PEM" };
  };
  return client;
}
