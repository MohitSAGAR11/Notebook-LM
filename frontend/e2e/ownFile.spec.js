// Someone without an account brings their own file. Google's part is a stand-in.
import { expect, test } from "@playwright/test";
import { API, documentsFor } from "./company.js";

const LEASE = "# Rent\n\nThe monthly rent for the flat in Harbour Street is 940 euros.\n\n# Pets\n\nOne cat is allowed.";
const lastTurn = (page) => page.locator(".turn").last();
const asFile = (name, text) => ({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });

async function addFile(page, file) {
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(page.locator(".intake__done")).toContainText(`“${file.name}” is ready`);
}

async function ask(page, question) {
  await page.getByLabel("Your question").fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
}

test("a visitor asks about their own file without an account, then deletes it", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: "Open the app" }).first().click();
  await page.getByRole("button", { name: "Use my own file" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ask your own files" })).toBeVisible();
  await addFile(page, asFile("Lease.md", LEASE));

  await ask(page, "What is the monthly rent for the flat?");
  await expect(lastTurn(page)).toContainText("940 euros");
  await expect(page.getByText("is ready")).toHaveCount(0); // they have read it already
  await lastTurn(page).getByRole("button", { name: /^Source 1/ }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Lease.md");
  await page.keyboard.press("Escape");

  // Nothing of the demo company is within reach, and nothing in the menu leads there.
  await ask(page, "How do pay rises work here?");
  await expect(page.locator(".turn")).toHaveCount(2);
  await expect(lastTurn(page)).toContainText("couldn't find an answer");
  await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link")).toHaveCount(4);
  await page.goto("/#/library");
  await expect(page.locator(".doc-row")).toHaveCount(1);
  await expect(page.getByText(documentsFor("intern")[0].title)).toHaveCount(0);

  const token = await page.evaluate(() => sessionStorage.getItem("brain.token"));
  await page.getByRole("button", { name: "Delete and leave" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("Your files are deleted.")).toBeVisible();
  const after = await request.get(`${API}/documents`, { headers: { Authorization: `Bearer ${token}` } });
  expect(after.status()).toBe(401);
});

test("a reload keeps the visit, and a link to a demo person doesn't throw the file away", async ({ page }) => {
  await page.goto("/#/ask?as=guest");
  await addFile(page, asFile("Notes.md", "# Bins\n\nThe bins go out on Thursday."));
  await page.reload();
  await expect(page.getByText("Answers only use the 1 file you added.")).toBeVisible();
  await page.goto("/#/ask?as=intern");
  await expect(page.getByText("You're using your own files. Leave first")).toBeVisible();
  await page.goto("/#/library");
  await expect(page.locator(".doc-row")).toHaveCount(1);
});

test("when a visit has ended, coming back says what happened to the files", async ({ page, request }) => {
  await page.goto("/#/ask?as=guest");
  await addFile(page, asFile("Notes.md", "# Bins\n\nThe bins go out on Thursday."));
  const token = await page.evaluate(() => sessionStorage.getItem("brain.token"));
  await request.delete(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } });
  await page.reload();
  await expect(page.getByText("Your visit is over and your files are deleted.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use my own file" })).toBeVisible();
});

test("a demo person's library leads to trying an own file", async ({ page }) => {
  await page.goto("/#/library?as=hr");
  await page.getByRole("link", { name: "try it without an account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ask your own files" })).toBeVisible();
  await page.goto("/#/library");
  await expect(page.getByText("Upload a file, then ask about it.")).toBeVisible();
});

test("the upload box and the way out fit a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#/ask?as=guest");
  await expect(page.getByText("Drop a file here, or choose one")).toBeVisible();
  await page.getByRole("button", { name: "Delete and leave" }).click();
  await expect(page.getByRole("button", { name: "Stay" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Stay" }).click();
  await expect(page.getByRole("button", { name: "Delete and leave" })).toBeFocused();
});

/** Google's two scripts, reduced to what the button uses. The person picks the document "House rules". */
const ACCOUNTS = `window.google = { ...window.google, accounts: { oauth2: {
  hasGrantedAllScopes: () => true,
  initTokenClient: ({ callback, scope }) => ({ requestAccessToken: () => callback({ access_token: "drive-token", scope }) }),
} } };`;
const PICKER = `(() => {
  let callback;
  const chain = { setVisible: (on) => on && callback({ action: "picked", docs: [{ id: "doc1", name: "House rules", mimeType: "application/vnd.google-apps.document" }] }), dispose() {} };
  for (const name of ["setIncludeFolders", "setMode", "setMimeTypes", "addView", "setOAuthToken", "setDeveloperKey", "setAppId", "setOrigin", "build"]) chain[name] = () => chain;
  chain.setCallback = (next) => { callback = next; return chain; };
  const picker = { DocsView: function () { return chain; }, PickerBuilder: function () { return chain; }, ViewId: {}, DocsViewMode: {}, Action: { PICKED: "picked", CANCEL: "cancel", ERROR: "error" } };
  window.gapi = { load: (_name, { callback: ready }) => { window.google = { ...window.google, picker }; ready(); } };
})();`;

async function withGoogle(page) {
  const script = (body) => (route) => route.fulfill({ contentType: "text/javascript", body });
  await page.route("https://accounts.google.com/gsi/client", script(ACCOUNTS));
  await page.route("https://apis.google.com/js/api.js", script(PICKER));
  await page.route(`${API}/config`, async (route) => {
    const response = await route.fetch();
    const google = { googleClientId: "123-abc.apps.googleusercontent.com", googlePicker: { apiKey: "browser-key", appId: "123" } };
    await route.fulfill({ response, json: { ...(await response.json()), ...google } });
  });
}

test("a document from Google Drive is added without its token reaching our server", async ({ page }) => {
  await withGoogle(page);
  const exports = [];
  await page.route("https://www.googleapis.com/**", (route) => {
    exports.push({ url: route.request().url(), auth: route.request().headers().authorization });
    return route.fulfill({ body: "# Quiet hours\n\nQuiet hours start at ten in the evening.", headers: { "access-control-allow-origin": "*" } });
  });
  const sentToUs = [];
  page.on("request", (req) => req.url().startsWith(API) && sentToUs.push(JSON.stringify(req.headers()) + (req.postData() ?? "")));

  await page.goto("/#/ask?as=guest");
  await page.getByRole("button", { name: "Add from Google Drive" }).click();
  await expect(page.locator(".intake__done")).toContainText("“House rules.md” is ready");
  expect(exports.filter((e) => e.auth)).toEqual([
    { url: "https://www.googleapis.com/drive/v3/files/doc1/export?mimeType=text%2Fmarkdown", auth: "Bearer drive-token" },
  ]);
  expect(sentToUs.filter((sent) => sent.includes("drive-token"))).toEqual([]);
  await ask(page, "When do quiet hours start in the evening?");
  await expect(lastTurn(page)).toContainText("ten in the evening");
});

test("asking a question while Google Drive is still sending doesn't lose the file", async ({ page }) => {
  await withGoogle(page);
  const arrived = Promise.withResolvers();
  await page.route("https://www.googleapis.com/**", async (route) => {
    await arrived.promise;
    return route.fulfill({ body: "# Quiet hours\n\nQuiet hours start at ten.", headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/#/ask?as=guest");
  await page.getByRole("button", { name: "Add from Google Drive" }).click();
  await expect(page.getByText("Getting “House rules” from Google Drive…")).toBeVisible();
  await ask(page, "When do quiet hours start?");
  await expect(page.locator(".turn")).toHaveCount(1);
  arrived.resolve();
  await expect(page.getByText("“House rules.md” is ready. Only you can see it.")).toBeVisible();
  await page.goto("/#/library");
  await expect(page.locator(".doc-row")).toHaveCount(1);
});
