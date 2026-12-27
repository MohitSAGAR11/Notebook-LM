import { createApp } from "../../src/app.js";
import { createSessionToken } from "../../src/auth/session.js";

/**
 * The real HTTP app on a free port.
 * `call(path, { token, method, json, form, headers })` -> { status, body, headers }
 */
export async function startApp(ctx) {
  const server = await new Promise((resolve) => {
    const listening = createApp(ctx).listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const call = async (path, { token, method = "GET", json, form, headers = {}, signal } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
      signal,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };

  return {
    call,
    base,
    tokenFor: (user) => createSessionToken(ctx, user.id),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
