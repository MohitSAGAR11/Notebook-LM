// Someone signed in with Google. The account is played back, because a test can't sign in at Google.
import { expect, test } from "@playwright/test";
import { API } from "./company.js";

const ADA = {
  id: "u1", email: "ada@example.com", name: "Ada Example", pictureUrl: null, isAdmin: false, isDemo: false,
  isGuest: false, guestExpiresAt: null, personaKey: null, title: null, canUpload: true,
};

async function signedIn(page, onDelete) {
  await page.addInitScript(() => sessionStorage.getItem("test.started") ?? (sessionStorage.setItem("test.started", "1"), sessionStorage.setItem("brain.token", "a-token")));
  await page.route(`${API}/me`, (route) => (route.request().method() === "DELETE" ? onDelete(route) : route.fulfill({ json: { user: ADA } })));
  await page.route(`${API}/documents`, (route) => route.fulfill({ json: { documents: [] } }));
  await page.route(`${API}/suggestions`, (route) => route.fulfill({ json: { suggestions: [] } }));
  await page.goto("/#/ask");
  await page.getByRole("button", { name: "Your account: Ada Example" }).click();
}

const CORS = { "access-control-allow-origin": "*" };

test("an account is deleted only after a second question, and a failure says so", async ({ page }) => {
  const answers = [{ status: 500, json: { error: "The server had a problem." }, headers: CORS }, { status: 204, headers: CORS }];
  let deletions = 0;
  await signedIn(page, (route) => {
    deletions += 1;
    return route.fulfill(answers.shift());
  });
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("button", { name: "Keep my account" })).toBeFocused();
  await page.getByRole("button", { name: "Keep my account" }).click();
  await expect(page.getByRole("button", { name: "Delete my account" })).toBeFocused();
  expect(deletions).toBe(0);

  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("Your account wasn't deleted")).toBeVisible();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("Your account is deleted, with your files and your saved questions.")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("brain.token"))).toBeNull();
});

test("signing out is in the same menu, which closes with Escape", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signedIn(page, (route) => route.abort());
  await expect(page.getByRole("heading", { level: 1, name: "Ask your documents" })).toBeVisible();
  await expect(page.getByText("Signed in as ada@example.com")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.keyboard.press("Escape");
  await expect(page.getByText("Signed in as ada@example.com")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Your account: Ada Example" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Start here" })).toBeVisible();
});
