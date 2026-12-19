import "server-only";
import { z } from "zod";
import type {
  ApiError,
  ChatAnswer,
  DocView,
  Evidence,
  StageEvent,
} from "../../contracts";
import type { Repository } from "../platform/ports";
import { getSupabaseAdmin } from "./client";
import { DbFault, mapRpcError } from "./fault";
import {
  generateSessionToken,
  hashSessionToken,
  mapChatAnswer,
  mapPayloadToInternal,
  toIsoUtc,
} from "./mapper";

const SESSION_TTL_MS = 3600 * 1000;
const CLEANUP_TIMEOUT_MS = 500;

const ClaimStagePayload = z.object({
  leaseId: z.uuid(),
  attempt: z.int().positive(),
  doc: z.unknown(),
});

const ClaimChatPayload = z.union([
  z.object({
    existing: z.unknown(),
  }),
  z.object({
    leaseId: z.uuid(),
    doc: z.unknown(),
  }),
]);

export async function cleanupExpired(
  limit = 50,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const client = getSupabaseAdmin(env);
  const { data, error } = await client.rpc("cleanup_expired", {
    p_limit: limit,
  });
  if (error) {
    throw mapRpcError(error);
  }
  return typeof data === "number" ? data : 0;
}

async function bestEffortCleanup(env: NodeJS.ProcessEnv): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      cleanupExpired(50, env),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CLEANUP_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Best-effort cleanup must not block or fail session creation.
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createRepository(
  env: NodeJS.ProcessEnv = process.env,
): Repository & { currentDocumentId(sessionId: string): Promise<string | null> } {
  const db = () => getSupabaseAdmin(env);

  return {
    async ping(): Promise<boolean> {
      try {
        const client = db();
        const { error } = await client
          .from("ai_budget")
          .select("day")
          .limit(1);
        return !error;
      } catch {
        return false;
      }
    },

    async createSession(boundToken?: string): Promise<{ token: string; expiresAt: string }> {
      const client = db();
      const token = boundToken ?? generateSessionToken();
      const tokenHash = hashSessionToken(token);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

      const { error } = await client.from("sessions").insert({
        token_hash: tokenHash,
        expires_at: expiresAt,
      });

      if (error) {
        throw mapRpcError(error);
      }

      await bestEffortCleanup(env);
      return { token, expiresAt };
    },

    async getSession(
      token: string,
    ): Promise<{ id: string; expiresAt: string } | null> {
      if (!/^[a-f0-9]{64}$/.test(token)) {
        return null;
      }

      const client = db();
      const tokenHash = hashSessionToken(token);
      const nowIso = new Date().toISOString();

      const { data, error } = await client
        .from("sessions")
        .select("id, expires_at")
        .eq("token_hash", tokenHash)
        .gt("expires_at", nowIso)
        .maybeSingle();

      if (error) {
        throw mapRpcError(error);
      }
      if (!data) {
        return null;
      }

      return {
        id: String(data.id),
        expiresAt: toIsoUtc(data.expires_at),
      };
    },

    async currentDocumentId(sessionId) {
      const { data, error } = await db().from("documents").select("id").eq("session_id", sessionId).maybeSingle();
      if (error) throw mapRpcError(error);
      return data ? String(data.id) : null;
    },

    async deleteSession(sessionId: string): Promise<void> {
      const client = db();
      const { error } = await client
        .from("sessions")
        .delete()
        .eq("id", sessionId);

      if (error) {
        throw mapRpcError(error);
      }
    },

    async createDocument(
      owner: string,
      meta,
      evidence: Evidence[],
      events: StageEvent[],
    ): Promise<DocView> {
      const client = db();
      const { data, error } = await client.rpc("create_document", {
        p_session_id: owner,
        p_name: meta.name,
        p_file_hash: meta.fileHash,
        p_doc_type: meta.type,
        p_language: meta.language,
        p_evidence: evidence,
        p_events: events,
      });

      if (error) {
        throw mapRpcError(error);
      }

      return mapPayloadToInternal(data).view;
    },

    async getDocument(owner: string, id: string) {
      const client = db();
      const { data, error } = await client.rpc("get_document", {
        p_session_id: owner,
        p_doc_id: id,
      });

      if (error) {
        throw mapRpcError(error);
      }
      if (data === null || data === undefined) {
        return null;
      }

      return mapPayloadToInternal(data);
    },

    async claimStage(owner: string, id: string, version: number) {
      const client = db();
      const { data, error } = await client.rpc("claim_stage", {
        p_session_id: owner,
        p_doc_id: id,
        p_expected_version: version,
      });

      if (error) {
        throw mapRpcError(error);
      }

      const parsed = ClaimStagePayload.safeParse(data);
      if (!parsed.success) {
        throw new DbFault("INTERNAL_ERROR");
      }

      return {
        leaseId: parsed.data.leaseId,
        attempt: parsed.data.attempt,
        doc: mapPayloadToInternal(parsed.data.doc),
      };
    },

    async commitStage(
      owner: string,
      id: string,
      lease: string,
      version: number,
      patch,
      events: StageEvent[],
    ): Promise<DocView> {
      const client = db();
      const { data, error } = await client.rpc("commit_stage", {
        p_session_id: owner,
        p_doc_id: id,
        p_lease_id: lease,
        p_expected_version: version,
        p_next_stage: patch.stage,
        p_candidate: patch.stage === "extracted" ? patch.candidate : null,
        p_verified: patch.stage === "verified" ? patch.verified : null,
        p_summary: patch.stage === "ready" ? patch.summary : null,
        p_events: events,
      });

      if (error) {
        throw mapRpcError(error);
      }

      return mapPayloadToInternal(data).view;
    },

    async failStage(
      owner: string,
      id: string,
      lease: string,
      version: number,
      errorBody: ApiError,
      terminal: boolean,
    ): Promise<void> {
      const client = db();
      const { error } = await client.rpc("fail_stage", {
        p_session_id: owner,
        p_doc_id: id,
        p_lease_id: lease,
        p_expected_version: version,
        p_error: errorBody,
        p_terminal: terminal,
      });

      if (error) {
        throw mapRpcError(error);
      }
    },

    async claimChat(
      owner: string,
      id: string,
      requestId: string,
      question: string,
    ) {
      const client = db();
      const { data, error } = await client.rpc("claim_chat", {
        p_session_id: owner,
        p_doc_id: id,
        p_request_id: requestId,
        p_question: question,
      });

      if (error) {
        throw mapRpcError(error);
      }

      const parsed = ClaimChatPayload.safeParse(data);
      if (!parsed.success) {
        throw new DbFault("INTERNAL_ERROR");
      }

      if ("existing" in parsed.data) {
        return { existing: mapChatAnswer(parsed.data.existing) };
      }

      return {
        leaseId: parsed.data.leaseId,
        doc: mapPayloadToInternal(parsed.data.doc),
      };
    },

    async commitChat(
      owner: string,
      id: string,
      requestId: string,
      lease: string,
      answer: ChatAnswer,
    ): Promise<ChatAnswer> {
      const client = db();
      const { data, error } = await client.rpc("commit_chat", {
        p_session_id: owner,
        p_doc_id: id,
        p_request_id: requestId,
        p_lease_id: lease,
        p_answer: answer,
      });

      if (error) {
        throw mapRpcError(error);
      }

      return mapChatAnswer(data);
    },

    async releaseChat(
      owner: string,
      id: string,
      requestId: string,
      lease: string,
      errorBody: ApiError,
    ): Promise<void> {
      const client = db();
      const { error } = await client.rpc("release_chat", {
        p_session_id: owner,
        p_doc_id: id,
        p_request_id: requestId,
        p_lease_id: lease,
        p_error: errorBody,
      });

      if (error) {
        throw mapRpcError(error);
      }
    },

    async reserveAiCall(limit: number): Promise<boolean> {
      const client = db();
      const { data, error } = await client.rpc("reserve_ai_call", {
        p_limit: limit,
      });

      if (error) {
        throw mapRpcError(error);
      }

      return Boolean(data);
    },
  };
}
