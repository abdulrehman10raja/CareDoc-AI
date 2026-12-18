import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import {
  ApiError,
  ChatAnswer,
  ChatMessage,
  DocType,
  DocView,
  Evidence,
  Lang,
  Stage,
  StageEvent,
  Summary,
} from "../../contracts";
import { DbFault } from "./fault";

export type InternalDoc = {
  view: DocView;
  evidence: Evidence[];
  candidate?: unknown;
  verified?: Summary;
};

const RawPayload = z.object({
  id: z.uuid(),
  name: z.string(),
  type: DocType,
  language: Lang,
  stage: Stage,
  version: z.int().positive(),
  busy: z.boolean(),
  evidence: z.array(Evidence).max(120),
  candidate: z.unknown().nullable().optional(),
  verified: Summary.nullable().optional(),
  summary: Summary.nullable().optional(),
  error: ApiError.nullable().optional(),
  events: z.array(z.record(z.string(), z.unknown())).max(100),
  chat: z.array(z.record(z.string(), z.unknown())).max(100),
});

export function toIsoUtc(value: unknown): string {
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw new DbFault("INTERNAL_ERROR");
  }
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new DbFault("INTERNAL_ERROR");
  }
  return new Date(ms).toISOString();
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

function mapEvents(rawEvents: Record<string, unknown>[]): StageEvent[] {
  const mapped = rawEvents.map((e) =>
    StageEvent.parse({
      id: String(e.id),
      stage: e.stage,
      state: e.state,
      at: toIsoUtc(e.at),
      message: e.message,
      elapsedMs:
        e.elapsedMs === undefined
          ? (e.elapsed_ms ?? null)
          : (e.elapsedMs ?? null),
    }),
  );

  return mapped.sort((a, b) => {
    const timeDiff = Date.parse(a.at) - Date.parse(b.at);
    return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
  });
}

function mapChat(rawChat: Record<string, unknown>[]): ChatMessage[] {
  const mapped = rawChat.map((c) =>
    ChatMessage.parse({
      id: String(c.id),
      role: c.role,
      text: c.text,
      kind: c.kind ?? null,
      evidenceIds: c.evidenceIds ?? c.evidence_ids ?? [],
      at: toIsoUtc(c.at),
    }),
  );

  return mapped.sort((a, b) => {
    const timeDiff = Date.parse(a.at) - Date.parse(b.at);
    return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
  });
}

export function mapPayloadToInternal(payload: unknown): InternalDoc {
  const parsed = RawPayload.safeParse(payload);
  if (!parsed.success) {
    throw new DbFault("INTERNAL_ERROR");
  }

  const row = parsed.data;
  const isReady = row.stage === "ready";
  const events = mapEvents(row.events);
  const chat = mapChat(row.chat);

  const viewResult = DocView.safeParse({
    id: row.id,
    name: row.name,
    type: row.type,
    language: row.language,
    stage: row.stage,
    version: row.version,
    busy: row.busy,
    events,
    summary: isReady ? (row.summary ?? null) : null,
    evidence: isReady ? row.evidence : [],
    chat,
    error: row.error ?? null,
  });

  if (!viewResult.success) {
    throw new DbFault("INTERNAL_ERROR");
  }

  const internal: InternalDoc = {
    view: viewResult.data,
    evidence: row.evidence,
  };

  if (row.candidate !== null && row.candidate !== undefined) {
    internal.candidate = row.candidate;
  }
  if (row.verified !== null && row.verified !== undefined) {
    internal.verified = row.verified;
  }

  return internal;
}

export function mapChatAnswer(payload: unknown): ChatAnswer {
  const parsed = ChatAnswer.safeParse(payload);
  if (!parsed.success) {
    throw new DbFault("INTERNAL_ERROR");
  }
  return parsed.data;
}
