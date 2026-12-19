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
