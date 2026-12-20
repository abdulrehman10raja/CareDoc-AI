import { expect, test, type Page } from "@playwright/test";
import type { Claim, DocView } from "../../src/contracts";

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
      overview: [{ ...name, id: "overview", value: "Discharge document", evidenceIds: ["name"] }], medications: [{ id: "med", rowId: "row-1", name, dosage: { ...ambiguous, id: "dose" }, frequency: { ...unavailable, id: "frequency" }, duration: { ...unavailable, id: "duration" } }],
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
  const sections = page.getByRole("navigation", { name: "Summary sections" });
  await sections.getByRole("link", { name: "Follow-up" }).click();
  await expect(page).toHaveURL(/#followUps$/);
  await expect(page.locator("#followUps")).toBeInViewport();
  await sections.getByRole("link", { name: "Medications" }).click();
  await expect(page.locator("#medications")).toBeInViewport();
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
  await expect(page.getByRole("button", { name: "Browse files" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("fictional test") });
  await expect(page.getByRole("alert").filter({ hasText: "Choose a nonempty PDF" })).toBeVisible();
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Analyze document" })).toBeDisabled();
});

test("live hosted Riverside browser workflow", async ({ page, browser }) => {
  test.skip(process.env.CAREDOC_BROWSER_LIVE !== "1", "Opt-in live verification");
  test.setTimeout(180_000);
  try {
    await uploadSample(page);
    await expect(page.getByText("Metformin", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Needs review", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "View source", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: question }).click();
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByRole("log")).toContainText("500 mg", { timeout: 35_000 });
    await page.reload();
    await expect(page.getByRole("log")).toContainText("500 mg");
    const id = new URL(page.url()).pathname.split("/").at(-1);
    const outsider = await browser.newContext();
    try {
      const response = await outsider.request.get(new URL(`/api/documents/${id}`, page.url()).href);
      expect(response.status()).toBe(404);
    } finally { await outsider.close(); }
  } finally {
    if (await page.getByRole("button", { name: "Reset session" }).count()) {
      await page.getByRole("button", { name: "Reset session" }).click();
      await expect(page.getByRole("heading", { name: "Upload a document" })).toBeVisible();
    }
  }
});

test("switches a ready summary between languages without advancing it again", async ({ page }) => {
  await fixture(page);
  let translations = 0;
  await page.route(`**${path}/translate`, (route) => {
    translations++;
    return route.fulfill({ json: { ok: true, data: {
      texts: { overview: "ڈسچارج دستاویز" }, fallback: false,
    } } });
  });
  await uploadSample(page);
  let advanceCount = 0;
  page.on("request", (request) => { if (request.url().endsWith("/advance")) advanceCount++; });
  await page.locator("header select").selectOption("ur");
  await expect(page.getByText("ڈسچارج دستاویز", { exact: true })).toBeVisible();
  await expect(page.getByText("Metformin", { exact: true }).first()).toBeVisible();
  await page.locator("header select").selectOption("en");
  await expect(page.locator(".summary-column").getByText("Discharge document", { exact: true })).toBeVisible();
  await page.locator("header select").selectOption("ur");
  await expect(page.getByText("ڈسچارج دستاویز", { exact: true })).toBeVisible();
  expect(translations).toBe(1);
  expect(advanceCount).toBe(0);
});