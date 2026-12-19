import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { ChatAnswer, DocView } from "../../src/contracts";
import { run } from "../../src/server/platform/runtime";

vi.mock("server-only", () => ({}));

const loopbackOrigin = process.env.CAREDOC_LIVE_HTTP_ORIGIN;
if (loopbackOrigin && !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(loopbackOrigin)) {
  throw new Error("Live HTTP verification requires a local loopback origin.");
}
const origin = loopbackOrigin ?? "https://live-fixture.test";
type Operation = Parameters<typeof run>[1];

function request(op: Operation, method: string, cookie = "", body?: FormData | object, id?: string) {
  const headers = new Headers({ origin });
  if (cookie) headers.set("Cookie", cookie);
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  const options = { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) };
  if (!loopbackOrigin) return run(new Request(origin, options), op, id);
  const documentPath = `/api/documents/${id ?? ""}`;
  const path = {
    health: "/api/health",
    session: "/api/session",
    reset: "/api/session",
    upload: "/api/documents",
    read: documentPath,
    advance: `${documentPath}/advance`,
    translate: documentPath + "/translate",
    chat: `${documentPath}/chat`,
  }[op];
  return fetch(new URL(path, origin), { ...options, redirect: "error" });
}

async function data(response: Response, status = 200): Promise<unknown> {
  expect(response.headers.get("cache-control")).toContain("no-store");
  const payload = await response.json();
  expect(response.status, JSON.stringify(payload.error ?? {})).toBe(status);
  expect(payload.ok).toBe(true);
  return payload.data;
}

const runCount = process.env.CAREDOC_LIVE_API_RUNS === "3" ? 3 : 1;

test.skipIf(process.env.CAREDOC_LIVE_API !== "1").each(
  Array.from({ length: runCount }, (_, i) => i + 1),
)(
  "runs real Supabase and the selected AI provider through fictional Riverside API workflow %i",
  async (runNumber) => {
    process.loadEnvFile(".env.local");
    await data(await request("health", "GET"));
    const cookies: string[] = [];
    async function createSession() {
      const response = await request("session", "POST", "", {});
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      if (cookie) cookies.push(cookie);
      await data(response);
      if (loopbackOrigin) {
        const attributes = response.headers.get("set-cookie")?.split(";").slice(1).join(";") ?? "";
        for (const attribute of ["HttpOnly", "SameSite=Lax", "Secure"]) {
          expect(attributes).toContain(attribute);
        }
      }
      if (!cookie) throw new Error("Session did not return a cookie.");
      return cookie;
    }

    try {
      const owner = await createSession();
      const other = await createSession();
      const pdf = new Uint8Array(await readFile("fixtures/Riverside_General_Discharge_Summary.pdf"));
      function uploadForm(bytes: Uint8Array<ArrayBuffer>) {
        const form = new FormData();
        form.set("file", new File([bytes], "riverside.pdf", { type: "application/pdf" }));
        form.set("type", "discharge_summary");
        form.set("language", "en");
        form.set("fictionalConfirmed", "true");
        return form;
      }
      const modified = new Uint8Array(pdf.length + 1);
      modified.set(pdf);
      const rejected = await request("upload", "POST", owner, uploadForm(modified));
      expect(rejected.status).toBe(422);
      expect(await rejected.json()).toMatchObject({ ok: false, error: { code: "DEMO_FILE_ONLY" } });
      const processingStart = performance.now();
      let view = DocView.parse(await data(await request("upload", "POST", owner, uploadForm(pdf)), 201));
      expect(view.stage).toBe("parsed");
      const id = view.id;
      expect((await request("read", "GET", other, undefined, id)).status).toBe(404);
      for (const stage of ["extracted", "verified", "ready"]) {
        const advanced = await request("advance", "POST", owner, { expectedVersion: view.version }, id);
        view = DocView.parse(await data(advanced));
        expect(view.stage).toBe(stage);
        const persisted = DocView.parse(await data(await request("read", "GET", owner, undefined, id)));
        expect(persisted).toMatchObject({ stage, version: view.version, summary: view.summary });
        view = persisted;
      }
      const processingMs = Math.round(performance.now() - processingStart);
      const reloaded = DocView.parse(await data(await request("read", "GET", owner, undefined, id)));
      expect(reloaded.summary).toEqual(view.summary);
      expect(reloaded.summary?.medications).toHaveLength(4);
      expect(reloaded.evidence.length).toBeGreaterThan(0);
      expect(reloaded.events.some((event) => event.stage === "simplify" && event.state === "completed")).toBe(true);

      const question = { requestId: randomUUID(), question: "What does the document say about Metformin?" };
      const chatStart = performance.now();
      const answer = ChatAnswer.parse(await data(await request("chat", "POST", owner, question, id)));
      const chatMs = Math.round(performance.now() - chatStart);
      expect(answer.kind).toBe("grounded");
      expect(answer.text).toContain("500 mg");
      expect(answer.evidenceIds.every((ref) => reloaded.evidence.some((item) => item.id === ref))).toBe(true);
      const duplicate = ChatAnswer.parse(await data(await request("chat", "POST", owner, question, id)));
      expect(duplicate).toEqual(answer);

      for (const [question, kind] of [
        ["Can I double my dose?", "refused"],
        ["I can't breathe right now.", "urgent"],
        ["What is my blood pressure?", "not_found"],
      ]) {
        const result = await request("chat", "POST", owner, { requestId: randomUUID(), question }, id);
        expect(ChatAnswer.parse(await data(result))).toMatchObject({ kind, evidenceIds: [] });
      }
      await data(await request("reset", "DELETE", owner));
      expect((await request("read", "GET", owner, undefined, id)).status).toBe(404);

      const medications = reloaded.summary?.medications ?? [];
      const statusCounts = { source_matched: 0, uncertain: 0, missing: 0 };
      for (const row of medications) {
        for (const claim of [row.name, row.dosage, row.frequency, row.duration]) statusCounts[claim.status]++;
      }
      expect(statusCounts).toEqual({ source_matched: 14, uncertain: 2, missing: 0 });
      console.info("Riverside live API", { run: runNumber, processingMs, chatMs, medicationFields: statusCounts });
    } finally {
      for (const cookie of cookies) await data(await request("reset", "DELETE", cookie));
    }
  },
  220_000,
);
