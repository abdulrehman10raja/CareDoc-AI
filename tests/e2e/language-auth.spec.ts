import { expect, test } from "@playwright/test";

test("defaults to English and preserves Urdu and Roman Urdu across navigation", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  const selector = page.locator("header select");
  await expect(selector).toHaveValue("en");
  await selector.selectOption("ur");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("ڈسچارج");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/upload");
  await expect(selector).toHaveValue("ur");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("دستاویز");
  await selector.selectOption("roman_ur");
  await page.reload();
  await expect(selector).toHaveValue("roman_ur");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Document upload karein");
});

test("protects the account screen and offers the guest path", async ({ page }) => {
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByRole("link", { name: "Continue as a guest" }).click();
  await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
});

test("shows password, handles invalid sign-in, and confirms a reset email request", async ({ page }) => {
  await page.route("**/api/auth/sign-in", (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: { code: "AUTH_REJECTED", message: "auth rejected", retryable: false } } }));
  await page.route("**/api/auth/forgot-password", (route) =>
    route.fulfill({ json: { ok: true, data: { confirmation: true } } }));
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill("test@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fictional-test-password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/account request could not be completed/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
  await page.goto("/forgot-password");
  await page.getByLabel("Email address").fill("test@example.test");
  await expect(page.getByLabel("Email address")).toHaveValue("test@example.test");
  await page.getByRole("button", { name: "Send reset email" }).click();
  await expect(page.getByText("Check your email to continue.")).toBeVisible();
});

test("pending email offers resend without forwarding the password", async ({ page }) => {
  await page.route("**/api/auth/sign-in", route => route.fulfill({
    status: 403, json: { ok: false, error: { code: "EMAIL_UNCONFIRMED", message: "confirm", retryable: false } },
  }));
  await page.route("**/api/auth/resend", route => {
    expect(route.request().postDataJSON()).toEqual({ email: "fixture@example.test" });
    return route.fulfill({ json: { ok: true, data: { confirmation: true } } });
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill("fixture@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fictional-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Confirm your email");
  await page.getByRole("button", { name: "Resend confirmation email" }).click();
  await expect(page.getByRole("status")).toContainText("newest confirmation link");
});
