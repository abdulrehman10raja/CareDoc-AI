import { test, expect } from "@playwright/test";
test("homepage loads", async ({ page }) => {
  expect((await page.goto("/"))?.status()).toBe(200);
});
const doc = "documents/11111111-1111-4111-8111-111111111111";
for (const [method, path] of [
  ["POST", "session"],
  ["DELETE", "session"],
  ["GET", "health"],
  ["POST", "documents"],
  ["GET", doc],
  ["POST", doc + "/advance"],
  ["POST", doc + "/chat"],
]) {
  test(
    method + " " + path + " without adapters",
    async ({ request, baseURL }) => {
      const res = await request.fetch("/api/" + path, {
        method,
        headers: { Origin: baseURL! },
        data: method === "POST" ? {} : undefined,
      });
      expect(res.headers()["cache-control"]).toContain("no-store");
      if (method === "DELETE") {
        expect(res.status()).toBe(200);
        expect(await res.json()).toEqual({ ok: true, data: { deleted: true } });
      } else {
        expect(res.status()).toBe(503);
        expect(await res.json()).toMatchObject({
          ok: false,
          error: { code: "CONFIG_MISSING" },
        });
      }
    },
  );
}
test("cross-origin session mutation fails", async ({ request }) => {
  const res = await request.post("/api/session", {
    headers: { Origin: "https://different.invalid" },
    data: {},
  });
  expect(res.status()).toBe(400);
});
test("malformed document ID", async ({ request }) => {
  expect((await request.get("/api/documents/demo")).status()).toBe(404);
});

test("mobile navigation opens the FAQ and returns to upload", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.click();
  await page.getByRole("link", { name: "FAQs" }).click();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  const first = page.locator("#faq summary").first();
  await expect(first).toBeInViewport();
  await first.click();
  await expect(page.locator("#faq details").first()).toContainText("Never upload personal health information");
  await expect(page.locator("#faq details p").first()).toBeVisible();
  await page.getByRole("link", { name: "Upload a PDF", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
});
