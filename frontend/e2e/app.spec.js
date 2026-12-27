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

const SCREENS = { laptop: { width: 1366, height: 640 }, phone: { width: 375, height: 620 } };
const main = (page) => page.getByRole("main");
const topBar = (page) => page.getByRole("navigation", { name: "Main" });

for (const [name, viewport] of Object.entries(SCREENS)) {
  test(`opening the app is the first thing on offer, without scrolling, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const first = main(page).getByRole("link").first();
    await expect(first).toHaveAccessibleName("Open the app");
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(topBar(page).getByRole("link", { name: "Open the app" })).toBeInViewport({ ratio: 1 });
    await expect(topBar(page)).toHaveCSS("position", "fixed");

    await page.getByRole("heading", { name: "Built with" }).scrollIntoViewIfNeeded();
    await expect(first).not.toBeInViewport();
    await topBar(page).getByRole("link", { name: "Open the app" }).click(); // the bar stays while you read
    await expect(page.getByRole("heading", { level: 1, name: "Start here" })).toBeVisible();
    await expect(main(page).getByRole("button").first()).toHaveAccessibleName("Use my own file");
    await expect(main(page).getByRole("button").first()).toBeInViewport({ ratio: 1 });
  });
}

test("the demo is still one click from the front page", async ({ page }) => {
  await page.goto("/");
  await main(page).getByRole("link", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: /^View as/ })).toBeVisible();
  await expect(page.getByLabel("Your question")).toBeVisible();
});

test("the start screen also leads to every demo person", async ({ page }) => {
  await page.goto("/#/ask");
  const people = page.getByRole("region", { name: "Just looking? Try the demo" }).getByRole("button");
  await expect(people).toHaveCount(4);
  await people.filter({ hasText: "HR Manager" }).click();
  await expect(page.getByRole("button", { name: /^View as/ })).toContainText("Hana");
});

const menuName = (page, label) =>
  page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: label }).locator("span");

test("the menu names every page on a computer and a phone, and on hover where they don't fit", async ({ page }) => {
  await page.goto("/#/ask?as=intern");
  const account = page.getByRole("button", { name: /^View as/ });
  for (const width of [1366, 700, 375, 320]) {
    await page.setViewportSize({ width, height: 700 });
    for (const label of ["Home", "Ask", "Library", "Conflicts", "Actions", "Quality", "Gaps", "Guide"]) {
      await expect(menuName(page, label)).toHaveCSS("opacity", "1");
      await expect(menuName(page, label)).toBeInViewport({ ratio: 1 });
    }
    const [menu, person] = [await page.getByRole("navigation", { name: "Pages" }).boundingBox(), await account.boundingBox()];
    const isApart = person.x >= menu.x + menu.width || person.y >= menu.y + menu.height;
    expect(isApart, `menu and account at ${width}px`).toBe(true);
  }
  await page.setViewportSize({ width: 1100, height: 700 });
  await expect(menuName(page, "Conflicts")).toHaveCSS("opacity", "0");
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Conflicts" }).hover();
  await expect(menuName(page, "Conflicts")).toHaveCSS("opacity", "1");
});

test("someone with their own file always sees the names, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#/ask?as=guest");
  for (const label of ["Home", "Ask", "Library", "Guide"]) await expect(menuName(page, label)).toHaveCSS("opacity", "1");
});

test("the front page explains how to use the site", async ({ page }) => {
  await page.goto("/");
  await topBar(page).getByRole("link", { name: "How to use it" }).click();
  const guide = page.getByRole("region", { name: "How to use it" });
  await expect(guide.getByRole("listitem")).toHaveCount(4);
  await guide.getByRole("link", { name: "Open the app" }).click();
  await expect(page.getByRole("button", { name: "Use my own file" })).toBeVisible();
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

// Google asks for this address before anyone outside the test list may use the Drive button.
test("the privacy page is one click from the front page and from the sign-in screen", async ({ page }) => {
  for (const address of ["/", "/#/ask"]) {
    await page.goto(address);
    await page.getByRole("link", { name: "Privacy" }).click();
    await expect(page).toHaveURL(/\/privacy\/$/);
    await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Google sign-in and Google Drive" })).toBeVisible();
  }
  await page.getByRole("link", { name: "Back to Notebook-LLM" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("nothing sticks out sideways on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const address of ["/", "/privacy/", "/#/ask", "/#/ask?as=intern", "/#/guide", "/#/library"]) {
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
