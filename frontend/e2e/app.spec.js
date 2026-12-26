import { expect, test } from "@playwright/test";
import { API, documentsFor, hiddenFrom } from "./company.js";

const PAY_QUESTION = "How do pay rises work here?";
const PAY_BANDS = "Salary Bands and Pay Review Guidance 2026";

const lastTurn = (page) => page.locator(".turn").last();

async function askAs(page, persona, question) {
  await page.goto(`/#/ask?as=${persona}`);
  await page.getByLabel("Your question").fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(lastTurn(page).getByRole("group", { name: "Sources for this answer" })).toBeVisible();
}

/** Every response body the page received, to check what reached the browser and not only what is drawn. */
function recordResponses(page) {
  const bodies = [];
  page.on("response", async (res) => {
    if (res.url().startsWith(API)) bodies.push(await res.text().catch(() => ""));
  });
  return bodies;
}

test("the landing page opens the demo as a person", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.locator('a[href="#/ask?as=intern"]').first().click();
  await expect(page.getByLabel("Your question")).toBeVisible();
});

test("the same question gives a different answer to a different person, and nothing leaks", async ({ page }) => {
  const received = recordResponses(page);
  await askAs(page, "intern", PAY_QUESTION);
  await expect(page.getByText(PAY_BANDS)).toHaveCount(0);
  for (const { title } of hiddenFrom("intern")) {
    expect(received.filter((body) => body.includes(JSON.stringify(title).slice(1, -1))), title).toEqual([]);
  }

  await page.getByRole("button", { name: /^View as/ }).click();
  await page.locator(".account__person", { hasText: "HR" }).click();
  await expect(page.locator(".turn")).toHaveCount(0);
  await page.getByRole("button", { name: /^Ask again as/ }).click();
  await expect(lastTurn(page).getByRole("group", { name: "Sources for this answer" })).toBeVisible();
  await expect(page.getByText(PAY_BANDS).first()).toBeVisible();
});

test("a citation opens the exact passage and closes with Escape", async ({ page }) => {
  await askAs(page, "hr", PAY_QUESTION);
  await lastTurn(page).getByRole("button", { name: /^Source 1/ }).first().click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByRole("region", { name: "Passage" })).not.toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});

for (const persona of ["intern", "finance"]) {
  test(`the library shows ${persona} exactly the documents they may open`, async ({ page }) => {
    const response = page.waitForResponse((res) => res.url().endsWith("/api/documents") && res.ok());
    await page.goto(`/#/library?as=${persona}`);
    const { documents } = await (await response).json();
    expect(documents.map((d) => d.title).sort()).toEqual(documentsFor(persona).map((d) => d.title).sort());
  });
}

test("a reply is posted once, exactly as approved, even on a double click", async ({ page }) => {
  await page.goto("/#/actions?as=intern");
  await page.getByLabel("Channel").selectOption({ label: "#support" });
  await page.locator(".pg-thread").first().click();
  await page.getByRole("button", { name: /draft/i }).first().click();
  const text = "We take returns within 45 days. Please send photos first.";
  await page.getByLabel("Reply text").fill(text);
  await expect(page.getByText("nothing is sent to Slack").first()).toBeVisible();

  const approvals = [];
  page.on("request", (req) => req.url().endsWith("/approve") && approvals.push(req.postDataJSON()));
  await page.getByRole("button", { name: /approve/i }).first().dblclick();
  const history = page.getByRole("region", { name: "Your replies" });
  await expect(history.getByText("Approved, not sent (demo)")).toHaveCount(1);
  await expect(history.getByText(text)).toHaveCount(1);
  expect(approvals).toEqual([{ text }]);
});

test("the other pages load real data without errors", async ({ page }) => {
  const problems = [];
  page.on("pageerror", (err) => problems.push(err.message));
  page.on("console", (msg) => msg.type() === "error" && problems.push(msg.text()));
  for (const route of ["conflicts", "quality", "gaps", "sources"]) {
    await page.goto(`/#/${route}?as=ceo`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});
