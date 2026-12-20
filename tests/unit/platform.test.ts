import { test, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { mockDocView as view } from "../mockDocView";
import { handle } from "../../src/server/platform/api";
import { advance, chat } from "../../src/server/platform/pipeline";
import {
  config,
  Fault,
  failure,
  newToken,
  sha256,
  sampleHash,
  upload,
  readToken,
} from "../../src/server/platform/core";
import type { Repository, Services } from "../../src/server/platform/ports";

const origin = "https://demo.invalid";
const env: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  SUPABASE_URL: "https://db.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "test",
  GROQ_API_KEY: "gsk_test-only",
};
const token = newToken(),
  expiresAt = new Date(Date.now() + 3599000).toISOString();
function req(body?: object, auth = true) {
  return new Request(origin, {
    method: body ? "POST" : "GET",
    headers: {
      origin,
      "Content-Type": "application/json",
      cookie: auth ? "caredoc_session=" + token : "",
    },
    body: JSON.stringify(body),
  });
}
function dbWith(part: Partial<Repository> = {}): Repository {
  return {
    getSession: async () => ({ id: "owner", expiresAt }),
    ...part,
  } as Repository;
}
const pdf = readFileSync("fixtures/Riverside_General_Discharge_Summary.pdf");
function form(data: Uint8Array) {
  const f = new FormData();
  f.set(
    "file",
    new File([new Uint8Array(data)], "sample.pdf", { type: "application/pdf" }),
  );
  f.set("type", "discharge_summary");
  f.set("language", "en");
  f.set("fictionalConfirmed", "true");
  return new Request(origin, {
    method: "POST",
    body: f,
    headers: { origin, cookie: "caredoc_session=" + token },
  });
}
test("public fixture matches original", async () => {
  expect(sha256(readFileSync("public/samples/riverside.pdf"))).toBe(sampleHash);
  expect((await upload(form(pdf), env)).metadata.fileHash).toBe(sampleHash);
});
test("changed PDF rejected", async () => {
  await expect(
    upload(form(Buffer.concat([pdf, Buffer.from("x")])), env),
  ).rejects.toMatchObject({ code: "DEMO_FILE_ONLY" });
});
test("hosted uploads accept only the exact bytes of an approved synthetic PDF", async () => {
  // A PDF comment changes the fixture hash without adding any patient data.
  const approved = Buffer.concat([pdf, Buffer.from("\n% synthetic test copy\n")]);
  const settings = {
    ...env, VERCEL: "1", APPROVED_SYNTHETIC_PDF_SHA256: sha256(approved).toUpperCase(),
  };
  await expect(upload(form(approved), settings)).resolves.toMatchObject({
    metadata: { fileHash: sha256(approved) },
  });
  await expect(upload(form(Buffer.concat([approved, Buffer.from("x")])), settings))
    .rejects.toMatchObject({ code: "DEMO_FILE_ONLY" });
  await expect(upload(form(pdf), { ...settings, APPROVED_SYNTHETIC_PDF_SHA256: "*" }))
    .rejects.toMatchObject({ code: "CONFIG_MISSING" });
});
test("signature and size", async () => {
  await expect(upload(form(Buffer.from("abc")), env)).rejects.toMatchObject({
    code: "NOT_PDF",
  });
  await expect(
    upload(form(new Uint8Array(3145729)), env),
  ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
});
test("token format, randomness and hashing", () => {
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(token).not.toEqual(newToken());
  expect(sha256(token)).not.toBe(token);
  expect(readToken(req())).toBe(token);
});
test("config rejects missing and excessive limits", () => {
  expect(() => config({ NODE_ENV: "test" })).toThrow();
  expect(() => config({ ...env, MAX_DAILY_AI_CALLS: "61" })).toThrow();
});
test("recording budget applies only to the configured UTC date and expires without redeploy", () => {
  vi.useFakeTimers();
  try {
    const recording = { ...env, AI_RECORDING_DAY_UTC: "2026-12-20" };
    vi.setSystemTime(new Date("2026-12-19T23:59:59.999Z"));
    expect(config(recording).MAX_DAILY_AI_CALLS).toBe(60);
    vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    expect(config(recording).MAX_DAILY_AI_CALLS).toBe(100);
    expect(config({ ...env, AI_RECORDING_DAY_UTC: "*" }).MAX_DAILY_AI_CALLS).toBe(60);
    expect(config(env).MAX_DAILY_AI_CALLS).toBe(60);
    vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
    expect(config(recording).MAX_DAILY_AI_CALLS).toBe(60);
    expect(config({ ...recording, MAX_DAILY_AI_CALLS: "35" }).MAX_DAILY_AI_CALLS).toBe(35);
  } finally { vi.useRealTimers(); }
});

test("the shared quota reports the UTC rollover and provider rate limits stay separate", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-19T23:59:59.500Z"));
    expect(failure(new Fault("AI_QUOTA")).headers.get("Retry-After"))
      .toBe("Sun, 20 Dec 2026 00:00:00 GMT");
    expect(failure(new Fault("RATE_LIMIT")).headers.get("Retry-After")).toBe("60");
  } finally {
    vi.useRealTimers();
  }
});
test("cookie protected and token absent from JSON", async () => {
  const res = await handle(
    req({}, false),
    "session",
    { db: dbWith({ createSession: async () => ({ token, expiresAt }) }) },
    "",
    env,
  );
  expect(res.status).toBe(200);
  for (const k of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"])
    expect(res.headers.get("set-cookie")).toContain(k);
  expect(await res.text()).not.toContain(token);
});
test("reuses valid session", async () => {
  const res = await handle(req({}), "session", { db: dbWith() }, "", env);
  expect(await res.json()).toEqual({ ok: true, data: { expiresAt } });
});
test("foreign and expired inaccessible", async () => {
  const getDocument = vi.fn(async () => null);
  const db = dbWith({ getDocument });
  expect((await handle(req(), "read", { db }, view.id, env)).status).toBe(404);
  expect(getDocument).toHaveBeenCalledWith("owner", view.id);
  db.getSession = async () => ({
    id: "owner",
    expiresAt: "2000-01-01T00:00:00Z",
  });
  expect((await handle(req(), "read", { db }, view.id, env)).status).toBe(404);
  expect(getDocument).toHaveBeenCalledTimes(1);
});
test("reset deletes only current session", async () => {
  const deleteSession = vi.fn();
  const res = await handle(
    new Request(origin, { method: "DELETE", headers: req().headers }),
    "reset",
    { db: dbWith({ deleteSession }) },
    "",
    env,
  );
  expect(deleteSession).toHaveBeenCalledWith("owner");
  expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
});
test("health hides errors", async () => {
  const res = await handle(
    req(),
    "health",
    {
      db: dbWith({
        ping: async () => {
          throw Error("secret");
        },
      }),
    },
    "",
    env,
  );
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("secret");
});
const summary = {
  overview: [],
  medications: [],
  precautions: [],
  followUps: [],
  otherCare: [],
};
function services(): Services {
  return {
    parser: { parsePdf: vi.fn(), retrieveEvidence: vi.fn() },
    agents: () => ({
      extract: async () => ({}),
      verify: async () => ({ summary, issues: [] }),
      correct: vi.fn(),
      simplify: async (s) => s,
      routeSafety: async () => "refused",
      answer: vi.fn(),
    }),
  };
}
test("lease conflict maps to 409", async () => {
  const db = dbWith({
    claimStage: async () => {
      throw new Fault("VERSION_CONFLICT");
    },
  });
  const res = await handle(
    req({ expectedVersion: 1 }),
    "advance",
    { ...services(), db },
    view.id,
    env,
  );
  expect(res.status).toBe(409);
});
const lease = { leaseId: "lease", attempt: 1, doc: { view, evidence: [] } };
test("commits extraction under claimed version", async () => {
  const commitStage = vi.fn(async () => ({
    ...view,
    version: 2,
    stage: "extracted" as const,
  }));
  const db = dbWith({ claimStage: async () => lease, commitStage });
  expect((await advance(services(), db, 60, "owner", view.id, 1)).stage).toBe(
    "extracted",
  );
  expect(commitStage).toHaveBeenCalledWith(
    "owner",
    view.id,
    "lease",
    1,
    { stage: "extracted", candidate: {} },
    expect.any(Array),
  );
});
test("quota denied before provider, lease released", async () => {
  const s = services(),
    factory = s.agents!;
  s.agents = (c) => ({
    ...factory(c),
    extract: async () => {
      await c.beforeProviderCall();
      return {};
    },
  });
  const failStage = vi.fn();
  const db = dbWith({
    claimStage: async () => lease,
    reserveAiCall: async () => false,
    failStage,
  });
  await expect(advance(s, db, 60, "owner", view.id, 1)).rejects.toMatchObject({
    code: "AI_QUOTA",
  });
  expect(failStage).toHaveBeenCalledOnce();
});
test("duplicate question returns stored answer", async () => {
  const existing = {
    id: "a",
    kind: "refused" as const,
    text: "test",
    evidenceIds: [],
  };
  const db = dbWith({ claimChat: async () => ({ existing }) });
  expect(
    await chat(services(), db, 60, "owner", view.id, {
      requestId: view.id,
      question: "test",
    }),
  ).toEqual(existing);
});
test("refusal bypasses retrieval", async () => {
  const s = services();
  const db = dbWith({
    claimChat: async () => ({
      ...lease,
      doc: { ...lease.doc, view: { ...view, stage: "ready", summary } },
    }),
    commitChat: async (a, b, c, d, result) => result,
  });
  expect(
    (
      await chat(s, db, 60, "owner", view.id, {
        requestId: view.id,
        question: "test",
      })
    ).kind,
  ).toBe("refused");
  expect(s.parser?.retrieveEvidence).not.toHaveBeenCalled();
});

test("fictional upload through all stages, one correction, reload and cited chat with doubles", async () => {
  const s = services();
  const item = {
    id: "p1",
    page: 1,
    section: "test",
    quote: "example",
    rowId: null,
    field: null,
    ambiguous: false,
    ambiguityReason: null,
  };
  const parser = s.parser!;
  parser.parsePdf = async () => ({
    pageCount: 2,
    evidence: [item],
    warnings: [],
  });
  parser.retrieveEvidence = () => ({
    items: [item],
    score: 1,
    sufficient: true,
  });
  const verify = vi
    .fn()
    .mockResolvedValueOnce({ summary, issues: ["test"] })
    .mockResolvedValue({ summary, issues: [] });
  const correct = vi.fn(async () => ({ fixed: true }));
  const factory = s.agents!;
  s.agents = (c) => ({
    ...factory(c),
    verify,
    correct,
    routeSafety: async () => "allow",
    answer: async () => ({
      id: "server",
      text: "example",
      kind: "grounded",
      evidenceIds: ["p1"],
    }),
  });
  let current = view;
  const internal = () => ({
    view: current,
    evidence: [item],
    candidate: { test: true },
    verified: summary,
  });
  s.db = dbWith({
    createDocument: async () => current,
    getDocument: async () => internal(),
    claimStage: async () => ({ ...lease, doc: internal() }),
    commitStage: async (_a, _b, _c, v, patch, events) => {
      current = {
        ...current,
        version: v + 1,
        stage: patch.stage,
        events: [...current.events, ...events],
        summary: patch.stage === "ready" ? patch.summary : null,
        evidence: patch.stage === "ready" ? [item] : [],
      };
      return current;
    },
    claimChat: async () => ({ ...lease, doc: internal() }),
    commitChat: async (a, b, c, d, result) => result,
  });
  expect((await handle(form(pdf), "upload", s, "", env)).status).toBe(201);
  for (const stage of ["extracted", "verified", "ready"]) {
    const res = await handle(
      req({ expectedVersion: current.version }),
      "advance",
      s,
      view.id,
      env,
    );
    expect((await res.json()).data.stage).toBe(stage);
  }
  expect(correct).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledTimes(2);
  expect(
    (await (await handle(req(), "read", s, view.id, env)).json()).data.version,
  ).toBe(4);
  const result = await handle(
    req({ requestId: view.id, question: "example?" }),
    "chat",
    s,
    view.id,
    env,
  );
  expect((await result.json()).data.evidenceIds).toEqual(["p1"]);
});
