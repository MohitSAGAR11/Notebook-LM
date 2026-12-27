// A long file is read and prepared by the visitor's own browser, and only its text
// and numbers reach the server. The search model comes from this computer here.
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { SEARCH_MODEL, VECTOR_LENGTH } from "../../backend/src/shared/searchModel.js";
import { makePdf } from "../../backend/tests/ingest/pdf-fixture.js";
import { MODEL_FILES } from "../src/upload/modelFiles.js";
import { API } from "./company.js";

const CACHE = `../../backend/node_modules/@huggingface/transformers/.cache/${SEARCH_MODEL.name}/${SEARCH_MODEL.revision}`;
const ON_THIS_COMPUTER = {
  model: `${CACHE}/onnx/model_quantized.onnx`,
  tokenizer: `${CACHE}/tokenizer.json`,
  tokenizerConfig: `${CACHE}/tokenizer_config.json`,
  engine: "../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
};
const FROM_ANYWHERE = { "access-control-allow-origin": "*" };
const MODEL_HOSTS = /huggingface\.co|cdn\.jsdelivr\.net/;

const KEEPER = "The keeper of the lighthouse painted the door green in the spring of 1931.";
const KEEPER_PAGE = 215;
const vectorBytes = (pages) => pages * VECTOR_LENGTH * Float32Array.BYTES_PER_ELEMENT; // each page is one passage

/** A book about ships, apart from one page. */
const bookOf = (count) => ({
  name: "Harbour history.pdf",
  mimeType: "application/pdf",
  buffer: makePdf(
    Array.from({ length: count }, (_, i) =>
      i + 1 === KEEPER_PAGE
        ? ["The lighthouse", "", KEEPER]
        : [`Ship ${i + 1}`, "", `Ship number ${i + 1} carried ${(i + 3) * 40} barrels of salt across the sea.`],
    ),
  ),
});
const SHORT = bookOf(30); // more than the server prepares without asking the browser first
const LONG = bookOf(230); // more than the server ever prepares for a guest, and than a page shows at once

async function serveModel(page) {
  const loaded = new Set();
  await page.route(MODEL_HOSTS, (route) => {
    const [name] = Object.entries(MODEL_FILES).find(([, { url }]) => url === route.request().url());
    loaded.add(name);
    return route.fulfill({ path: fileURLToPath(new URL(ON_THIS_COMPUTER[name], import.meta.url)), headers: FROM_ANYWHERE });
  });
  return loaded;
}

const openAsGuest = (page) => page.goto("/#/ask?as=guest");
const choose = (page, file) => page.locator('input[type="file"]').setInputFiles(file);
const expectReady = (page, file) => expect(page.locator(".intake__done")).toContainText(`“${file.name}” is ready`);
const sendingOf = (page) => page.waitForRequest((request) => request.url() === `${API}/documents` && request.method() === "POST");
const sizeOf = async (sending) => (await (await sending).sizes()).requestBodySize;

async function askAboutTheDoor(page) {
  await page.getByLabel("Your question").fill("Who painted the door of the lighthouse green?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".turn").last()).toContainText("The keeper of the lighthouse painted the door");
}

test("a long PDF is prepared in the browser, and an answer leads to the right place in it", async ({ page }) => {
  const loaded = await serveModel(page);
  await openAsGuest(page);
  const sending = sendingOf(page);
  await choose(page, LONG);
  await expectReady(page, LONG);
  expect([...loaded].sort()).toEqual(Object.keys(MODEL_FILES).sort());
  expect(await sizeOf(sending)).toBeGreaterThan(vectorBytes(230));

  await askAboutTheDoor(page);
  await page.locator(".turn").last().getByRole("button", { name: /^Source 1/ }).first().click();
  await page.getByRole("dialog").getByRole("link", { name: "Read the whole document" }).click();
  await expect(page.locator(".passage.is-target")).toContainText(KEEPER);
  await expect(page.locator(".passage.is-target")).toContainText(`${KEEPER_PAGE}`);
  await expect(page.locator(".passage.is-target")).toBeInViewport();
  await expect(page.getByText("Ship number 1 carried")).toHaveCount(0);
  await page.getByRole("button", { name: "Show earlier passages" }).click();
  await expect(page.getByText("Ship number 1 carried")).toHaveCount(1);
  await expect(page.locator(".passage")).toHaveCount(230);
  await expect(page.getByRole("button", { name: /Show (earlier|later) passages/ })).toHaveCount(0);
});

test("when the search model can't be loaded, the server prepares a shorter file, and a long one can be tried again", async ({ page }) => {
  await page.route(MODEL_HOSTS, (route) => route.abort());
  await openAsGuest(page);
  await choose(page, LONG);
  await expect(page.getByText("The search model couldn't be loaded.")).toBeVisible();
  await page.unroute(MODEL_HOSTS);
  await serveModel(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expectReady(page, LONG);

  await page.goto("/#/library");
  await page.getByRole("button", { name: "Upload a file" }).click();
  await page.evaluate(() => caches.delete("search-model"));
  await page.unroute(MODEL_HOSTS);
  await page.route(MODEL_HOSTS, (route) => route.abort());
  const sending = sendingOf(page);
  await choose(page, SHORT);
  await expectReady(page, SHORT);
  expect(await sizeOf(sending)).toBeLessThan(vectorBytes(30));
});

test("a file that is still being prepared can be cancelled", async ({ page }) => {
  await page.route(MODEL_HOSTS, () => {}); // never arrives
  await openAsGuest(page);
  await choose(page, LONG);
  await expect(page.getByText("Loading, 0%")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Drop a file here, or choose one")).toBeVisible();
  await page.goto("/#/library");
  await expect(page.getByText("Upload a file, then ask about it.")).toBeVisible();
});

test("a page that is still open after an update of the site says so instead of waiting for ever", async ({ page }) => {
  await openAsGuest(page);
  await page.route(/\/assets\/pdf\.worker/, (route) => route.fulfill({ status: 404 }));
  await choose(page, SHORT);
  await expect(page.getByText("reload the page and try again")).toBeVisible();
});
