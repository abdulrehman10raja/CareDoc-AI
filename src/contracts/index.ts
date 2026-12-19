import { z } from "zod"

const text = (max: number) => z.string().min(1).max(max)
const id = text(160)
const refs = z.array(id).max(120)
export const Lang = z.enum(["en", "ur", "roman_ur"])
export const DocType = z.enum(["discharge_summary", "prescription"])
export const Match = z.enum(["source_matched", "uncertain", "missing"])
export const Stage = z.enum(["parsed", "extracted", "verified", "ready", "failed"])
export const Evidence = z.strictObject({
  id, page: z.int().min(1).max(10), section: text(200), quote: text(2000),
  rowId: id.nullable(), field: id.nullable(), ambiguous: z.boolean(),
  ambiguityReason: text(600).nullable()
})
export const Claim = z.strictObject({
  id, value: text(2000).nullable(), simplified: text(2000).nullable(),
  status: Match, evidenceIds: refs, reason: text(600).nullable()
}).refine(c => c.status !== "source_matched" || (c.value !== null && c.evidenceIds.length > 0))
export const Medication = z.strictObject({
  id, rowId: id, name: Claim, dosage: Claim, frequency: Claim, duration: Claim
})
const section = z.array(Claim).max(40)
export const Summary = z.strictObject({
  overview: section, medications: z.array(Medication).max(30),
  followUps: section, precautions: section, otherCare: section
})
export const StageEvent = z.strictObject({
  id, stage: z.enum(["parse","extract","verify","correct","simplify"]),
  state: z.enum(["running","completed","failed"]), at: z.iso.datetime(),
  message: text(600), elapsedMs: z.int().nonnegative().nullable()
})
export const ChatKind = z.enum(["grounded","not_found","refused","urgent","error"])
export const ChatAnswer = z.strictObject({
  id, kind: ChatKind, text: text(1200), evidenceIds: refs
}).refine(a => a.kind !== "grounded" || a.evidenceIds.length > 0)
export const ChatMessage = z.strictObject({
  id, role: z.enum(["user","assistant"]), text: text(1200),
  kind: ChatKind.nullable(), evidenceIds: refs, at: z.iso.datetime()
}).refine(m => m.role !== "user" || m.text.length <= 600)
export const ApiError = z.strictObject({
  code: text(80), message: text(600), retryable: z.boolean()
})
export const DocView = z.strictObject({
  id: z.uuid(), name: text(255), type: DocType, language: Lang,
  stage: Stage, version: z.int().positive(), busy: z.boolean(),
  events: z.array(StageEvent).max(100), summary: Summary.nullable(),
  evidence: z.array(Evidence).max(120), chat: z.array(ChatMessage).max(100),
  error: ApiError.nullable()
}).refine(d => d.stage === "ready" ? d.summary !== null : d.summary === null && !d.evidence.length)
export const ChatRequest = z.strictObject({
  question: z.string().trim().min(1).max(600), requestId: z.uuid(), language: Lang.optional()
})
export const AdvanceRequest = z.strictObject({ expectedVersion: z.int().positive() })
export const SessionRequest = z.strictObject({})
export const UploadFields = z.strictObject({
  type: DocType, language: Lang, fictionalConfirmed: z.literal("true")
})
export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError }

export type Lang = z.infer<typeof Lang>
export type DocType = z.infer<typeof DocType>
export type Match = z.infer<typeof Match>
export type Stage = z.infer<typeof Stage>
export type Evidence = z.infer<typeof Evidence>
export type Claim = z.infer<typeof Claim>
export type Medication = z.infer<typeof Medication>
export type Summary = z.infer<typeof Summary>
export type StageEvent = z.infer<typeof StageEvent>
export type ChatKind = z.infer<typeof ChatKind>
export type ChatAnswer = z.infer<typeof ChatAnswer>
export type ChatMessage = z.infer<typeof ChatMessage>
export type ApiError = z.infer<typeof ApiError>
export type DocView = z.infer<typeof DocView>
export type ChatRequest = z.infer<typeof ChatRequest>
export type AdvanceRequest = z.infer<typeof AdvanceRequest>
export type SessionRequest = z.infer<typeof SessionRequest>
export type UploadFields = z.infer<typeof UploadFields>
