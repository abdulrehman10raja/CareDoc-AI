import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ChatAnswer, Evidence, StageEvent, Summary } from "../../src/contracts";
import { cleanupExpired, createRepository, DbFault } from "../../src/server/db";

const SUPABASE_URL = process.env.SUPABASE_URL?.trim() ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY?.trim() ?? "";

const hasSupabaseEnv = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);

const syntheticEvidence: Evidence[] = [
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

const syntheticSummary: Summary = {
  overview: [
    {
      id: "ov-1",
      value: "Metformin",
      simplified: "Take Metformin as directed.",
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

const testRunId = randomUUID().slice(0, 8);

describe.skipIf(!hasSupabaseEnv)(
  "Supabase repository integration tests (requires dedicated test project)",
  () => {
    const repo = createRepository(process.env);
    const admin = hasSupabaseEnv
      ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
          auth: { persistSession: false },
        })
      : null;

    const createdSessionIds: string[] = [];

    afterAll(async () => {
      for (const id of createdSessionIds) {
        await repo.deleteSession(id).catch(() => {});
      }
    });

    async function newSession() {
      const { token } = await repo.createSession();
      const session = await repo.getSession(token);
      expect(session).not.toBeNull();
      createdSessionIds.push(session!.id);
      return { token, id: session!.id };
    }

    async function newParsedDoc(sessionId: string) {
      const events: StageEvent[] = [
        {
          id: randomUUID(),
          stage: "parse",
          state: "completed",
          at: new Date().toISOString(),
          message: "parse completed",
          elapsedMs: 50,
        },
      ];
      return repo.createDocument(
        sessionId,
        {
          name: `test-${testRunId}-riverside.pdf`,
          fileHash: "f50df2953ca0d9da62062c554dd62ca5b420054b2024c27c88d1a63dc0f9a957",
          type: "discharge_summary",
          language: "en",
        },
        syntheticEvidence,
        events,
      );
    }

    test("ping succeeds against live database", async () => {
      await expect(repo.ping()).resolves.toBe(true);
    });

    test.skipIf(!SUPABASE_ANON_KEY)(
      "anon-key direct table and RPC access is denied by RLS and privileges",
      async () => {
        const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: { persistSession: false },
        });
        const tableResults = await Promise.all(
          [
            "sessions",
            "documents",
            "stage_events",
            "chat_messages",
            "ai_budget",
          ].map((table) => anon.from(table).select("*").limit(1)),
        );
        for (const { error } of tableResults) {
          expect(error).not.toBeNull();
        }

        const dummyUuid = "00000000-0000-4000-8000-000000000000";
        const rpcs: Array<[string, Record<string, unknown>]> = [
          ["get_document", { p_session_id: dummyUuid, p_doc_id: dummyUuid }],
          [
            "create_document",
            {
              p_session_id: dummyUuid,
              p_name: "a.pdf",
              p_file_hash: "a".repeat(64),
              p_doc_type: "prescription",
              p_language: "en",
              p_evidence: [],
              p_events: [],
            },
          ],
          ["claim_stage", { p_session_id: dummyUuid, p_doc_id: dummyUuid, p_expected_version: 1 }],
          [
            "commit_stage",
            {
              p_session_id: dummyUuid,
              p_doc_id: dummyUuid,
              p_lease_id: dummyUuid,
              p_expected_version: 1,
              p_next_stage: "extracted",
              p_candidate: {},
              p_verified: null,
              p_summary: null,
              p_events: [],
            },
          ],
          [
            "fail_stage",
            {
              p_session_id: dummyUuid,
              p_doc_id: dummyUuid,
              p_lease_id: dummyUuid,
              p_expected_version: 1,
              p_error: {},
              p_terminal: false,
            },
          ],
          ["claim_chat", { p_session_id: dummyUuid, p_doc_id: dummyUuid, p_request_id: dummyUuid, p_question: "hi" }],
          ["commit_chat", { p_session_id: dummyUuid, p_doc_id: dummyUuid, p_request_id: dummyUuid, p_lease_id: dummyUuid, p_answer: {} }],
          ["release_chat", { p_session_id: dummyUuid, p_doc_id: dummyUuid, p_request_id: dummyUuid, p_lease_id: dummyUuid, p_error: {} }],
          ["reserve_ai_call", { p_limit: 1 }],
          ["cleanup_expired", { p_limit: 1 }],
        ];

        const rpcResults = await Promise.all(
          rpcs.map(([fn, args]) => anon.rpc(fn, args)),
        );
        for (const { error } of rpcResults) {
          expect(error).not.toBeNull();
        }
      }, 30000);

    test("cross-session access returns null / NOT_FOUND", async () => {
      const s1 = await newSession();
      const s2 = await newSession();
      const doc = await newParsedDoc(s1.id);

      await expect(repo.getDocument(s2.id, doc.id)).resolves.toBeNull();
      await expect(repo.claimStage(s2.id, doc.id, 1)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    test("expiry blocks session and document access", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);

      const { error: expireErr } = await admin!
        .from("sessions")
        .update({
          created_at: new Date(Date.now() - 3_660_000).toISOString(),
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .eq("id", s1.id);
      expect(expireErr).toBeNull();

      await expect(repo.getSession(s1.token)).resolves.toBeNull();
      await expect(repo.getDocument(s1.id, doc.id)).resolves.toBeNull();
      await expect(repo.claimStage(s1.id, doc.id, 1)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    test("reset cascades all dependent rows", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);

      await repo.deleteSession(s1.id);
      await expect(repo.getDocument(s1.id, doc.id)).resolves.toBeNull();

      const { count } = await admin!
        .from("stage_events")
        .select("id", { count: "exact", head: true })
        .eq("document_id", doc.id);
      expect(count).toBe(0);
    });

    test("concurrent claim_stage gives exactly one winner", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);

      const results = await Promise.allSettled([
        repo.claimStage(s1.id, doc.id, 1),
        repo.claimStage(s1.id, doc.id, 1),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(DbFault);
      expect((err as DbFault).code).toBe("BUSY");
    });

    test("stale-lease commit and wrong version are rejected", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);

      await expect(repo.claimStage(s1.id, doc.id, 99)).rejects.toMatchObject({
        code: "VERSION_CONFLICT",
      });

      await repo.claimStage(s1.id, doc.id, 1);
      await expect(
        repo.commitStage(
          s1.id,
          doc.id,
          randomUUID(),
          1,
          { stage: "extracted", candidate: { ok: true } },
          [],
        ),
      ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    });

    test("expired lease can be reclaimed and terminal failure triggers after attempt 2", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);

      const claim1 = await repo.claimStage(s1.id, doc.id, 1);
      expect(claim1.attempt).toBe(1);

      await admin!
        .from("documents")
        .update({ lease_until: new Date(Date.now() - 10_000).toISOString() })
        .eq("id", doc.id);

      const claim2 = await repo.claimStage(s1.id, doc.id, 1);
      expect(claim2.attempt).toBe(2);

      await repo.failStage(
        s1.id,
        doc.id,
        claim2.leaseId,
        1,
        { code: "STAGE_TIMEOUT", message: "stage timeout", retryable: true },
        false,
      );

      const afterFail = await repo.getDocument(s1.id, doc.id);
      expect(afterFail?.view.stage).toBe("failed");
    });

    test("reset during an in-flight stage makes commit fail", async () => {
      const s1 = await newSession();
      const doc = await newParsedDoc(s1.id);
      const claim = await repo.claimStage(s1.id, doc.id, 1);

      await repo.deleteSession(s1.id);

      await expect(
        repo.commitStage(
          s1.id,
          doc.id,
          claim.leaseId,
          1,
          { stage: "extracted", candidate: { ok: true } },
          [],
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    test(
      "chat only when ready, idempotency, changed-text rejection, and 21st question limit",
      async () => {
        const s1 = await newSession();
        const doc = await newParsedDoc(s1.id);

        await expect(
          repo.claimChat(s1.id, doc.id, randomUUID(), "Too early"),
        ).rejects.toMatchObject({ code: "NOT_READY" });

      const c1 = await repo.claimStage(s1.id, doc.id, 1);
      await repo.commitStage(
        s1.id,
        doc.id,
        c1.leaseId,
        1,
        { stage: "extracted", candidate: { ok: true } },
        [],
      );
      const c2 = await repo.claimStage(s1.id, doc.id, 2);
      await repo.commitStage(
        s1.id,
        doc.id,
        c2.leaseId,
        2,
        { stage: "verified", verified: syntheticSummary },
        [],
      );
      const c3 = await repo.claimStage(s1.id, doc.id, 3);
      await repo.commitStage(
        s1.id,
        doc.id,
        c3.leaseId,
        3,
        { stage: "ready", summary: syntheticSummary },
        [],
      );

      const req1 = randomUUID();
      const claim = await repo.claimChat(s1.id, doc.id, req1, "Question 1");
      expect("leaseId" in claim).toBe(true);
      if (!("leaseId" in claim)) return;

      const answer: ChatAnswer = {
        id: randomUUID(),
        kind: "grounded",
        text: "Metformin is listed.",
        evidenceIds: ["p1-r1-name"],
      };
      await repo.commitChat(s1.id, doc.id, req1, claim.leaseId, answer);

      const dup = await repo.claimChat(s1.id, doc.id, req1, "Question 1");
      expect("existing" in dup).toBe(true);

      await expect(
        repo.claimChat(s1.id, doc.id, req1, "Changed text"),
      ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });

      for (let i = 2; i <= 20; i += 1) {
        const rid = randomUUID();
        const cl = await repo.claimChat(s1.id, doc.id, rid, `Question ${i}`);
        if ("leaseId" in cl) {
          await repo.commitChat(s1.id, doc.id, rid, cl.leaseId, {
            id: randomUUID(),
            kind: "not_found",
            text: "Not found.",
            evidenceIds: [],
          });
        }
      }

      await expect(
        repo.claimChat(s1.id, doc.id, randomUUID(), "Question 21"),
      ).rejects.toMatchObject({ code: "RATE_LIMIT" });
    },
    30_000,
    );

    test("daily budget cap holds under concurrent reservations", async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data: row } = await admin!
        .from("ai_budget")
        .select("calls")
        .eq("day", today)
        .maybeSingle();
      const current = row?.calls ?? 0;
      const cap = current + 3;

      const results = await Promise.all(
        Array.from({ length: 6 }, () => repo.reserveAiCall(cap)),
      );
      const granted = results.filter(Boolean).length;
      expect(granted).toBe(3);
    });

    test("cleanupExpired deletes only expired sessions", async () => {
      const active = await newSession();
      const expired = await newSession();

      const { error: expireErr } = await admin!
        .from("sessions")
        .update({
          created_at: new Date(Date.now() - 3_660_000).toISOString(),
          expires_at: new Date(Date.now() - 60_000).toISOString(),
        })
        .eq("id", expired.id);
      expect(expireErr).toBeNull();

      const deletedCount = await cleanupExpired(50, process.env);
      expect(deletedCount).toBeGreaterThanOrEqual(1);
      await expect(repo.getSession(expired.token)).resolves.toBeNull();
      await expect(repo.getSession(active.token)).resolves.not.toBeNull();
    });

    test("wrong or missing service key gives clean DbFault without leaking secrets", async () => {
      const missingRepo = createRepository({ NODE_ENV: "test" });
      await expect(missingRepo.createSession()).rejects.toMatchObject({
        code: "CONFIG_MISSING",
      });

      const fakeSecret = "wrong-service-key-sentinel-99999";
      const badRepo = createRepository({
        NODE_ENV: "test",
        SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: fakeSecret,
      });

      await expect(badRepo.ping()).resolves.toBe(false);
      try {
        await badRepo.createSession();
        expect.unreachable("Expected createSession to throw DbFault");
      } catch (err) {
        expect(err).toBeInstanceOf(DbFault);
        const fault = err as DbFault;
        expect(["INTERNAL_ERROR", "DB_UNAVAILABLE"]).toContain(fault.code);
        expect(fault.message).not.toContain(fakeSecret);
        expect(fault.message).not.toContain(SUPABASE_URL);
      }
    });
  },
);
