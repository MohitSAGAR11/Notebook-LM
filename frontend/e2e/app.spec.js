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

test("the front page explains how to use the site", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "How to use it" }).click();
  const guide = page.getByRole("region", { name: "How to use it" });
  await expect(guide.getByRole("listitem")).toHaveCount(5);
  await guide.getByRole("link", { name: "Try it as the intern" }).click();
  await expect(page.getByLabel("Your question")).toBeVisible();
});

test("the guide is one click from the question box, and every page it names opens", async ({ page }) => {
  await page.goto("/#/ask?as=intern");
  await page.getByRole("link", { name: "See how to use this site" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How to use this" })).toBeFocused();
  const pages = page.getByRole("region", { name: "What each page is for" }).getByRole("link");
  const hrefs = await pages.evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(hrefs).toEqual(["#/ask", "#/library", "#/conflicts", "#/actions", "#/quality", "#/gaps"]);
  for (const href of hrefs) {
    await page.goto(`/${href}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("There is no page at this address")).toHaveCount(0);
  }
});

test("nothing sticks out sideways on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const address of ["/", "/#/ask?as=intern", "/#/guide", "/#/library"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), address).toBeLessThanOrEqual(320);
  }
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

test("a restricted document's title leaves the tab together with the person who could open it", async ({ page }) => {
  const { title } = hiddenFrom("intern").find((d) => documentsFor("hr").includes(d));
  await page.goto("/#/library?as=hr");
  await page.locator(".doc-row", { hasText: title }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect.poll(() => page.title()).toContain(title);

  await page.getByRole("button", { name: /^View as/ }).click();
  await page.locator(".account__person", { hasText: /intern/i }).click();
  await expect(page.getByText("This document didn't open")).toBeVisible();
  expect(await page.title()).not.toContain(title);
  await expect(page.getByText(title)).toHaveCount(0);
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

test("a reply that would show a public channel a restricted document can't be approved", async ({ page }) => {
  await page.goto("/#/actions?as=finance");
  await page.getByLabel("Channel").selectOption({ label: "#support" });
  await page.locator(".pg-thread", { hasText: "Mossgate Outdoors" }).click();
  await page.getByRole("button", { name: /draft a reply/i }).click();
  await expect(page.getByText("This reply can't be posted")).toBeVisible();
  await expect(page.getByText(/People outside #support can read it too, and “.+” (isn't|aren't) open to all of them/)).toBeVisible();
  await expect(page.getByLabel("Reply text")).toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: /approve|post this reply/i })).toHaveCount(0);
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
