import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { DocView, type Claim } from "../../src/contracts";

const documentId = "11111111-1111-4111-8111-111111111111";
const path = `/api/documents/${documentId}`;
const question = "What does the document say about Metformin?";
const reply = { id: "answer-1", kind: "grounded", text: "The document lists Metformin.", evidenceIds: ["name"] } as const;
const evidence = { id: "name", page: 1, section: "Discharge Medications", quote: "Metformin", rowId: "row-1", field: "name", ambiguous: false, ambiguityReason: null };
const name: Claim = { id: "claim-name", value: "Metformin", simplified: null, status: "source_matched", evidenceIds: ["name"], reason: null };
const unavailable: Claim = { id: "unavailable", value: null, simplified: null, status: "missing", evidenceIds: [], reason: null };
const ambiguous: Claim = { ...unavailable, id: "ambiguous", status: "uncertain", reason: "The source could not be confirmed." };

async function fixture(page: Page) {
  let stage: DocView["stage"] = "parsed";
  let version = 1;
  let answered = false;
  const view = (): DocView => ({
    id: documentId, name: "Fictional Riverside.pdf", type: "discharge_summary", language: "en", stage, version, busy: false, events: [],
    summary: stage === "ready" ? {
      overview: [], medications: [{ id: "med", rowId: "row-1", name, dosage: { ...ambiguous, id: "dose" }, frequency: { ...unavailable, id: "frequency" }, duration: { ...unavailable, id: "duration" } }],
      followUps: [], precautions: [], otherCare: [],
    } : null,
    evidence: stage === "ready" ? [evidence] : [], chat: answered ? [
      { id: "user-1", role: "user", text: question, kind: null, evidenceIds: [], at: "2026-12-19T13:00:00.000Z" },
      { ...reply, evidenceIds: [...reply.evidenceIds], role: "assistant", at: "2026-12-19T13:00:01.000Z" },
    ] : [], error: null,
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { ok: true, data: route.request().method() === "DELETE" ? { deleted: true } : { expiresAt: "2026-12-19T14:00:00.000Z" } } }));
  await page.route("**/api/documents", (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()).toContain('name="fictionalConfirmed"');
    return route.fulfill({ status: 201, json: { ok: true, data: view() } });
  });
  await page.route(`**${path}`, (route) => route.fulfill({ json: { ok: true, data: view() } }));
  await page.route(`**${path}/advance`, (route) => {
    expect(route.request().postDataJSON().expectedVersion).toBe(version);
    stage = stage === "parsed" ? "extracted" : stage === "extracted" ? "verified" : "ready";
    version++;
    return route.fulfill({ json: { ok: true, data: view() } });
  });
  await page.route(`**${path}/chat`, (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ question, requestId: expect.any(String) });
    answered = true;
    return route.fulfill({ json: { ok: true, data: reply } });
  });
}

async function uploadSample(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("discharge notes");
  await page.getByRole("link", { name: "Try the Riverside sample" }).click();
  await expect(page.getByRole("button", { name: "Analyze document" })).toBeDisabled();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Analyze document" }).click();
  await expect(page.getByRole("heading", { name: "Document summary" })).toBeVisible({ timeout: 100_000 });
}

test("responsive upload, stage progression, uncertainty, evidence and chat", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 860 });
  await fixture(page);
  await uploadSample(page);
  await expect(page.getByText("Needs review", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "View source", exact: true }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Metformin");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: question }).click();
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.getByRole("log")).toContainText(reply.text);
  await page.reload();
  await expect(page.getByRole("log")).toContainText(reply.text);
  await page.getByRole("button", { name: "Reset session" }).click();
  await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
});

test("rejects a non-PDF before enabling analysis", async ({ page }) => {
  await page.goto("/upload");
  await page.locator('input[type="file"]').setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("fictional test") });
  await expect(page.getByRole("alert").filter({ hasText: "Choose a nonempty PDF" })).toBeVisible();
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Analyze document" })).toBeDisabled();
});

async function verifyPreviewAccess(context: BrowserContext, origin: string) {
  if (!/^https:\/\/caredoc-ai(?:-[a-z0-9-]+)?\.vercel\.app$/.test(origin) &&
      !/^https:\/\/caredoc-[a-z0-9-]+-abdul-rehman19\.vercel\.app$/.test(origin)) {
    throw new Error("Hosted verification requires an approved CareDoc Vercel URL.");
  }
  const access = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (access) {
    const authorized = await context.request.get(origin, {
      maxRedirects: 0,
      headers: { "x-vercel-protection-bypass": access, "x-vercel-set-bypass-cookie": "true" },
    });
    expect(authorized.status()).toBeLessThan(400);
  }
  const health = await context.request.get(new URL("/api/health", origin).href, { maxRedirects: 0 });
  expect(health.status(), "Check the preview access credential and project configuration").toBe(200);
  expect(await health.json()).toEqual({ ok: true, data: { status: "ok" } });
}

test("live hosted Riverside browser workflow", async ({ page, browser }) => {
  test.skip(process.env.CAREDOC_BROWSER_LIVE !== "1", "Opt-in live verification");
  test.setTimeout(180_000);
  const origin = process.env.CAREDOC_BROWSER_ORIGIN;
  if (!origin) throw new Error("Set CAREDOC_BROWSER_ORIGIN to the approved CareDoc preview URL.");
  await verifyPreviewAccess(page.context(), origin);
  try {
    await uploadSample(page);
    const id = new URL(page.url()).pathname.split("/").at(-1);
    const docUrl = new URL(`/api/documents/${id}`, origin).href;
    const persisted = await page.request.get(docUrl);
    expect(persisted.status()).toBe(200);
    const document = DocView.parse((await persisted.json()).data);
    const meds = document.summary!.medications;
    expect(meds).toHaveLength(4);
    const claims = meds.flatMap((med) => [med.name, med.dosage, med.frequency, med.duration]);
    expect(claims.filter((claim) => claim.status === "source_matched")).toHaveLength(14);
    expect(claims.filter((claim) => claim.status === "uncertain")).toHaveLength(2);
    for (const claim of claims.filter((item) => item.status === "source_matched")) {
      expect(claim.simplified).toBeNull();
      expect(document.evidence.some((item) => claim.evidenceIds.includes(item.id) &&
        !item.ambiguous && item.quote === claim.value)).toBe(true);
    }
    expect(document.events.filter((event) => event.stage === "correct" && event.state === "completed").length)
      .toBeLessThanOrEqual(1);
    await expect(page.getByText("Metformin", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Needs review", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "View source", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: question }).click();
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByRole("log")).toContainText("500 mg", { timeout: 35_000 });
    for (const [ask, answer] of [
      ["What is my blood pressure?", /couldn't find this information/i],
      ["Can I double my dose?", /cannot diagnose or advise changing treatment/i],
    ] as const) {
      await page.getByLabel("Question about the document").fill(ask);
      await page.getByRole("button", { name: "Send question" }).click();
      await expect(page.getByRole("log")).toContainText(answer);
    }
    await page.reload();
    await expect(page.getByRole("log")).toContainText("500 mg");
    const outsider = await browser.newContext();
    try {
      await verifyPreviewAccess(outsider, origin);
      expect((await outsider.request.get(docUrl)).status()).toBe(404);
    } finally { await outsider.close(); }
    await page.getByRole("button", { name: "Reset session" }).click();
    await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
    expect((await page.request.get(docUrl)).status()).toBe(404);
  } finally {
    const reset = page.getByRole("button", { name: "Reset session" });
    if (await reset.count()) await reset.click();
  }
});
