import type {
  ApiError,
  ChatAnswer,
  ChatMessage,
  DocView,
  Evidence,
  Lang,
  StageEvent,
  Summary,
} from "../../contracts";
import type { upload } from "./core";
type Metadata = Awaited<ReturnType<typeof upload>>["metadata"];
type Session = { id: string; expiresAt: string };
type Internal = {
  view: DocView;
  evidence: Evidence[];
  candidate?: unknown;
  verified?: Summary;
};
type Lease = { leaseId: string; doc: Internal };
type Patch =
  | { stage: "extracted"; candidate: unknown }
  | { stage: "verified"; verified: Summary }
  | { stage: "ready"; summary: Summary };
export interface Repository {
  ping(): Promise<boolean>;
  createSession(boundToken?: string): Promise<{ token: string; expiresAt: string }>;
  getSession(token: string): Promise<Session | null>;
  deleteSession(sessionId: string): Promise<void>;
  createDocument(
    owner: string,
    meta: Metadata,
    evidence: Evidence[],
    events: StageEvent[],
  ): Promise<DocView>;
  getDocument(owner: string, id: string): Promise<Internal | null>;
  claimStage(
    owner: string,
    id: string,
    version: number,
  ): Promise<Lease & { attempt: number }>;
  commitStage(
    owner: string,
    id: string,
    lease: string,
    version: number,
    patch: Patch,
    events: StageEvent[],
  ): Promise<DocView>;
  failStage(
    owner: string,
    id: string,
    lease: string,
    version: number,
    error: ApiError,
    terminal: boolean,
  ): Promise<void>;
  claimChat(
    owner: string,
    id: string,
    requestId: string,
    question: string,
  ): Promise<Lease | { existing: ChatAnswer }>;
  commitChat(
    owner: string,
    id: string,
    requestId: string,
    lease: string,
    answer: ChatAnswer,
  ): Promise<ChatAnswer>;
  releaseChat(
    owner: string,
    id: string,
    requestId: string,
    lease: string,
    error: ApiError,
  ): Promise<void>;
  reserveAiCall(limit: number): Promise<boolean>;
}
export interface Parser {
  parsePdf(
    bytes: Uint8Array,
  ): Promise<{ pageCount: number; evidence: Evidence[]; warnings: string[] }>;
  retrieveEvidence(
    items: Evidence[],
    question: string,
    history: ChatMessage[],
  ): { items: Evidence[]; score: number; sufficient: boolean };
}
export interface Agents {
  translateSummary?(summary: Summary, language: Exclude<Lang, "en">): Promise<{ texts: Record<string, string>; fallback: boolean }>;
  normalizeQuestion?(question: string): Promise<{ kind: "allow" | "refused" | "urgent"; english: string }>;
  translateAnswer?(text: string, language: Exclude<Lang, "en">): Promise<string | undefined>;
  extract(items: Evidence[]): Promise<unknown>;
  verify(
    candidate: unknown,
    items: Evidence[],
  ): Promise<{ summary: Summary; issues: unknown[] }>;
  correct(
    candidate: unknown,
    issues: unknown[],
    items: Evidence[],
  ): Promise<unknown>;
  simplify(summary: Summary, lang: "en"): Promise<Summary>;
  routeSafety(question: string): Promise<"allow" | "refused" | "urgent">;
  answer(
    question: string,
    items: Evidence[],
    history: ChatMessage[],
  ): Promise<ChatAnswer>;
}
export interface Services {
  db?: Repository;
  parser?: Parser;
  agents?: (context: {
    signal: AbortSignal;
    timeoutMs: number;
    stageTimeoutMs?: number;
    beforeProviderCall: () => Promise<void>;
  }) => Agents;
}
