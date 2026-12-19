import { createHash } from "node:crypto";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DocView, type Evidence, type Summary } from "../../src/contracts";
import {
  createRepository,
  DB_FAULT_CODES,
  DbFault,
} from "../../src/server/db";
import { mapRpcError } from "../../src/server/db/fault";
import {
  generateSessionToken,
  hashSessionToken,
  mapChatAnswer,
  mapPayloadToInternal,
  toIsoUtc,
} from "../../src/server/db/mapper";

const sampleEvidence: Evidence[] = [
  {
    id: "p1-r1-name",
    page: 1,
    section: "Discharge Medications",
    quote: "Metformin",
    rowId: "p1-r1",
    field: "name",
    ambiguous: false,
    ambiguityReason: null,
  },
];

const sampleSummary: Summary = {
  overview: [
    {
      id: "ov-1",
      value: "Metformin",
      simplified: "Take Metformin as prescribed.",
      status: "source_matched",
      evidenceIds: ["p1-r1-name"],
      reason: null,
    },
  ],
  medications: [
    {
      id: "med-1",
      rowId: "p1-r1",
      name: {
        id: "p1-r1-name",
        value: "Metformin",
        simplified: null,
        status: "source_matched",
        evidenceIds: ["p1-r1-name"],
        reason: null,
      },
      dosage: {
        id: "p1-r1-dosage",
        value: null,
        simplified: null,
        status: "missing",
        evidenceIds: [],
        reason: "Not stated",
      },
      frequency: {
        id: "p1-r1-frequency",
        value: null,
        simplified: null,
        status: "missing",
        evidenceIds: [],
        reason: "Not stated",
      },
      duration: {
        id: "p1-r1-duration",
        value: null,
        simplified: null,
        status: "missing",
        evidenceIds: [],
        reason: "Not stated",
      },
    },
  ],
  followUps: [],
  precautions: [],
  otherCare: [],
};

describe("DbFault and mapRpcError", () => {
  test("maps all CAREDOC: RPC error codes to DbFault", () => {
    for (const code of DB_FAULT_CODES) {
      const fault = mapRpcError({ message: `CAREDOC:${code}` });
      expect(fault).toBeInstanceOf(DbFault);
      expect(fault.code).toBe(code);
      expect(fault.message).toBe(code);
    }
  });

  test("maps unknown CAREDOC: codes to INTERNAL_ERROR", () => {
    const fault = mapRpcError({ message: "CAREDOC:SOMETHING_ELSE" });
    expect(fault).toBeInstanceOf(DbFault);
    expect(fault.code).toBe("INTERNAL_ERROR");
  });

  test("maps constraint, validation, and PostgREST schema errors to INTERNAL_ERROR without leaking messages", () => {
    for (const code of ["22P02", "23505", "23514", "42501", "PGRST116", "PGRST202"]) {
      const fault = mapRpcError({
        message: `sensitive detail for ${code}`,
        code,
      });
      expect(fault).toBeInstanceOf(DbFault);
      expect(fault.code).toBe("INTERNAL_ERROR");
      expect(fault.message).toBe("INTERNAL_ERROR");
      expect(fault.message).not.toContain("sensitive");
    }
  });

  test("maps connection and timeout errors to DB_UNAVAILABLE without leaking messages", () => {
    for (const err of [
      { message: "connection failure at secret_host", code: "08006" },
      { message: "canceling statement due to statement timeout", code: "57014" },
      { message: "connect ETIMEDOUT 10.0.0.1:5432", code: "ETIMEDOUT" },
      new TypeError("fetch failed: secret_host"),
    ]) {
      const fault = mapRpcError(err);
      expect(fault).toBeInstanceOf(DbFault);
      expect(fault.code).toBe("DB_UNAVAILABLE");
      expect(fault.message).toBe("DB_UNAVAILABLE");
      expect(fault.message).not.toContain("secret_host");
    }
  });
});

describe("createRepository lazy configuration", () => {
  test("does not throw on creation when env is missing, fails only when used", async () => {
    const repo = createRepository({ NODE_ENV: "test" });
    await expect(repo.createSession()).rejects.toMatchObject({
      code: "CONFIG_MISSING",
    });
    await expect(repo.ping()).resolves.toBe(false);
  });

  test("rejects non-HTTPS SUPABASE_URL with CONFIG_MISSING", async () => {
    const repo = createRepository({
      NODE_ENV: "test",
      SUPABASE_URL: "http://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
    });
    await expect(repo.createSession()).rejects.toMatchObject({
      code: "CONFIG_MISSING",
    });
  });
});

describe("session token hashing", () => {
  test("generates 32-byte hex tokens and hashes deterministically with SHA-256", () => {
    const tokenA = generateSessionToken();
    const tokenB = generateSessionToken();

    expect(tokenA).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenB).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenA).not.toBe(tokenB);

    const expected = createHash("sha256").update(tokenA).digest("hex");
    expect(hashSessionToken(tokenA)).toBe(expected);
  });
});

describe("DTO mapping and DocView schema validity", () => {
  const docId = "11111111-1111-4111-8111-111111111111";

  test("normalizes Postgres +00:00 timestamps to UTC Z ISO strings", () => {
    expect(toIsoUtc("2026-12-18T16:20:08.123456+00:00")).toBe(
      "2026-12-18T16:20:08.123Z",
    );
  });

  test("withholds evidence and summary from DocView before ready stage while keeping internal fields", () => {
    const internal = mapPayloadToInternal({
      id: docId,
      name: "riverside.pdf",
      type: "discharge_summary",
      language: "en",
      stage: "extracted",
      version: 2,
      busy: true,
      evidence: sampleEvidence,
      candidate: { raw: "internal-candidate" },
      verified: sampleSummary,
      summary: sampleSummary,
      error: null,
      events: [
        {
          id: "evt-2",
          stage: "extract",
          state: "completed",
          at: "2026-12-18T10:00:05+00:00",
          message: "extract completed",
          elapsed_ms: 420,
        },
        {
          id: "evt-1",
          stage: "parse",
          state: "completed",
          at: "2026-12-18T10:00:00+00:00",
          message: "parse completed",
          elapsed_ms: 120,
        },
      ],
      chat: [],
    });

    expect(DocView.parse(internal.view)).toEqual(internal.view);
    expect(internal.view.evidence).toEqual([]);
    expect(internal.view.summary).toBeNull();
    expect(internal.view.busy).toBe(true);
    expect(internal.view.events.map((e) => e.id)).toEqual(["evt-1", "evt-2"]);
    expect("candidate" in internal.view).toBe(false);
    expect("verified" in internal.view).toBe(false);

    expect(internal.evidence).toEqual(sampleEvidence);
    expect(internal.candidate).toEqual({ raw: "internal-candidate" });
    expect(internal.verified).toEqual(sampleSummary);
  });

  test("exposes evidence, summary, and ordered chat (including pending user row) when ready", () => {
    const internal = mapPayloadToInternal({
      id: docId,
      name: "riverside.pdf",
      type: "discharge_summary",
      language: "en",
      stage: "ready",
      version: 4,
      busy: false,
      evidence: sampleEvidence,
      candidate: { raw: "hidden" },
      verified: sampleSummary,
      summary: sampleSummary,
      error: null,
      events: [],
      chat: [
        {
          id: "msg-2",
          role: "user",
          text: "What is my dose?",
          kind: null,
          evidence_ids: [],
          at: "2026-12-18T10:02:00+00:00",
        },
        {
          id: "msg-1",
          role: "assistant",
          text: "The document lists Metformin.",
          kind: "grounded",
          evidence_ids: ["p1-r1-name"],
          at: "2026-12-18T10:01:00+00:00",
        },
      ],
    });

    expect(DocView.parse(internal.view)).toEqual(internal.view);
    expect(internal.view.evidence).toEqual(sampleEvidence);
    expect(internal.view.summary).toEqual(sampleSummary);
    expect(internal.view.chat.map((c) => c.id)).toEqual(["msg-1", "msg-2"]);
    expect(internal.view.chat[1]?.kind).toBeNull();
  });

  test("validates ChatAnswer and rejects malformed payloads", () => {
    const answer = mapChatAnswer({
      id: "ans-1",
      kind: "not_found",
      text: "I couldn't find this information in the document.",
      evidenceIds: [],
    });
    expect(answer.kind).toBe("not_found");

    expect(() =>
      mapPayloadToInternal({ id: "not-a-uuid" }),
    ).toThrowError(DbFault);
  });
});
