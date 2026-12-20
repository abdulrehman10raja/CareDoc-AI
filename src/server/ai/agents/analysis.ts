import { createHash } from "node:crypto";
import { z } from "zod";
import { Summary, type Claim, type Evidence, type Medication } from "../../../contracts";
import { resolveEvidence } from "../../evidence/resolve";
import { Fault } from "../../platform/core";
import type { StructuredProvider } from "../provider";
import { correctionPrompt, specialistPrompt, verifierPrompt } from "../prompts/instructions";
import { injection } from "../safety/router";

const fields = ["name", "dosage", "frequency", "duration"] as const;
type Field = (typeof fields)[number];
type Section = "overview" | "followUps" | "precautions" | "otherCare";
type Slot = { id: string; sources: Evidence[] } & ({ section: Section } | { rowId: string; field: Field });

const slotId = z.string().min(1).max(180);
const entry = z.strictObject({
  slot: slotId,
  value: z.string().min(1).max(2000).nullable(),
  evidenceId: z.string().min(1).max(160).nullable(),
});
const selections = z.strictObject({
  claims: z.array(entry.omit({ value: true })).max(300),
});
export const candidateSchema = z.strictObject({
  claims: z.array(entry).max(300),
  corrected: z.boolean(),
});
type Candidate = z.infer<typeof candidateSchema>;
type Proposal = z.infer<typeof entry>;
const verdicts = z.strictObject({
  claims: z.array(z.strictObject({
    slot: slotId,
    status: z.enum(["supported", "unsupported", "ambiguous", "missing"]),
    evidenceId: z.string().min(1).max(160).nullable(),
  })).max(300),
});
const issuesSchema = z.array(z.strictObject({
  slot: slotId,
  kind: z.enum(["omitted", "unsupported", "duplicate", "unverified", "unknown"]),
})).max(600);
type Issue = z.infer<typeof issuesSchema>[number];

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

function sectionFor(item: Evidence): Section | null {
  const text = item.quote.replace(/^[\s•*-]+/, "");
  if (/fictional sample document|no real patient.*represented/i.test(text)) return null;
  if (/^document header$/i.test(item.section) &&
    !/^(?:discharge summary|prescription|(?:admitting|discharge) diagnosis)\b/i.test(text)) return null;
  if (/follow.?up/i.test(item.section)) {
    // Follow-up headings can include self-care tasks in addition to visits and tests.
    if (/^(?:(?:complete|finish)\b.*\b(?:course|antibiotics?)\b|(?:check|monitor)\s+(?:your\s+)?(?:blood|glucose|temperature|pulse)\b|(?:home )?blood (?:glucose|sugar|pressure)\s+monitoring\b)/i.test(text))
      return "otherCare";
    return "followUps";
  }
  if (/warning|precaution/i.test(item.section)) return "precautions";
  if (/header|hospital course|overview|diagnos/i.test(item.section)) return "overview";
  return "otherCare";
}

function sourceSlots(items: Evidence[]): Slot[] {
  try {
    resolveEvidence([], items);
  } catch {
    throw new Fault("INTERNAL_ERROR");
  }
  const rows = new Map<string, Evidence[]>();
  const prose: Record<Section, Slot[]> = { overview: [], followUps: [], precautions: [], otherCare: [] };
  const seenProse = new Set<string>();
  for (const item of items) {
    if (item.rowId !== null) {
      const row = rows.get(item.rowId) ?? [];
      row.push(item);
      rows.set(item.rowId, row);
      continue;
    }
    const section = sectionFor(item);
    if (section === null) continue;
    const key = JSON.stringify([section, normalize(item.quote)]);
    if (seenProse.has(key)) continue;
    seenProse.add(key);
    prose[section].push({ id: `p:${item.id}`, section, sources: [item] });
  }
  if (rows.size > 30 || Object.values(prose).some((group) => group.length > 40))
    throw new Fault("DOCUMENT_TOO_COMPLEX");
  return [
    ...Object.values(prose).flat(),
    ...Array.from(rows, ([rowId, row]) => fields.map((field) => ({
      id: `m:${rowId}:${field}`, rowId, field,
      sources: row.filter((item) => item.field === field),
    }))).flat(),
  ];
}

function checkedSource(slot: Slot, proposal: Proposal | undefined) {
  if (!proposal?.value || !proposal.evidenceId) return undefined;
  const source = slot.sources.find((item) => item.id === proposal.evidenceId);
  if (!source || source.ambiguous || injection.test(source.quote)) return undefined;
  if (slot.sources.some((item) => item.ambiguous || normalize(item.quote) !== normalize(source.quote)))
    return undefined;
  if ("rowId" in slot && (source.rowId !== slot.rowId || source.field !== slot.field)) return undefined;
  return normalize(source.quote) === normalize(proposal.value) ? source : undefined;
}

function stableId(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function groupBySlot<T extends { slot: string }>(entries: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of entries) {
    const group = groups.get(item.slot) ?? [];
    group.push(item);
    groups.set(item.slot, group);
  }
  return groups;
}

function readSelectedClaims(result: z.infer<typeof selections>, slots: Slot[]): Proposal[] {
  const sourceBySlot = new Map(slots.map((slot) => [slot.id, slot.sources]));
  return result.claims.map((item) => ({
    ...item,
    value: sourceBySlot.get(item.slot)?.find((source) => source.id === item.evidenceId)?.quote ?? null,
  }));
}

// Row and field are already on the slot. Keep full sources for local checks.
function promptSlots(slots: Slot[]) {
  return slots.map(({ sources, ...slot }) => ({
    ...slot,
    sources: sources.map(({ id, quote, ambiguous, ambiguityReason, section }) => ({
      id, quote,
      ...("section" in slot ? { section } : {}),
      ...(ambiguous ? { ambiguous, ambiguityReason } : {}),
    })),
  }));
}

function responseTokens(slots: Slot[]) {
  return Math.min(16384, 512 + slots.length * 42);
}

export async function extract(provider: StructuredProvider, items: Evidence[]): Promise<Candidate> {
  const slots = sourceSlots(items);
  const result = await provider.generate(selections, specialistPrompt, { slots: promptSlots(slots) }, responseTokens(slots));
  return { claims: readSelectedClaims(result, slots), corrected: false };
}

export async function verify(provider: StructuredProvider, candidate: unknown, items: Evidence[]) {
  const parsed = candidateSchema.safeParse(candidate);
  if (!parsed.success) throw new Fault("INTERNAL_ERROR");
  const slots = sourceSlots(items);
  const byId = new Set(slots.map((slot) => slot.id));
  const proposed = groupBySlot(parsed.data.claims);
  const review = await provider.generate(verdicts, verifierPrompt, {
    slots: promptSlots(slots), proposals: parsed.data.claims,
  }, responseTokens(slots));
  const reviewed = groupBySlot(review.claims);
  const issues: Issue[] = [];
  const summary: Summary = {
    overview: [], medications: [], followUps: [], precautions: [], otherCare: [],
  };
  const medications = new Map<string, Partial<Medication>>();
  for (const key of proposed.keys()) {
    if (!byId.has(key)) issues.push({ slot: key, kind: "unknown" });
  }
  for (const slot of slots) {
    const entries = proposed.get(slot.id) ?? [];
    const opinions = reviewed.get(slot.id) ?? [];
    const source = entries.length === 1 ? checkedSource(slot, entries[0]) : undefined;
    const matched = source && opinions.length === 1 &&
      opinions[0].status === "supported" && opinions[0].evidenceId === source.id;
    const claim: Claim = {
      id: stableId(slot.id),
      value: matched ? source.quote : null,
      simplified: null,
      status: "missing",
      evidenceIds: [],
      reason: "This information was not found in the document.",
    };
    const available = slot.sources.some((item) => !item.ambiguous && !injection.test(item.quote));
    const supplied = entries.some((item) => item.value !== null || item.evidenceId !== null);
    if (matched) {
      claim.status = "source_matched";
      claim.evidenceIds = [source.id];
      claim.reason = null;
    } else if (supplied || slot.sources.length) {
      claim.status = "uncertain";
      claim.evidenceIds = slot.sources.map((item) => item.id);
      claim.reason = available
        ? "This detail could not be confirmed from the document."
        : "This part of the document is unclear or cannot safely be read.";
    }
    if (!matched && (entries.length > 1 || supplied || available)) {
      issues.push({ slot: slot.id, kind: entries.length > 1 ? "duplicate"
        : source ? "unverified" : supplied ? "unsupported" : "omitted" });
    }
    if ("section" in slot) {
      summary[slot.section].push(claim);
    } else {
      const medication = medications.get(slot.rowId) ?? { id: stableId(`medication:${slot.rowId}`), rowId: slot.rowId };
      medication[slot.field] = claim;
      medications.set(slot.rowId, medication);
    }
  }
  summary.medications = z.array(Summary.shape.medications.element).parse([...medications.values()]);
  return {
    summary: Summary.parse(summary),
    issues,
    correctionCount: Number(parsed.data.corrected),
  };
}

export async function correct(
  provider: StructuredProvider, candidate: unknown, issues: unknown[], items: Evidence[],
): Promise<Candidate> {
  const parsed = candidateSchema.safeParse(candidate);
  const problems = issuesSchema.safeParse(issues);
  if (!parsed.success || !problems.success) throw new Fault("INTERNAL_ERROR");
  if (parsed.data.corrected || !problems.data.length) return parsed.data;
  const flagged = new Set(problems.data.map((issue) => issue.slot));
  const targets = sourceSlots(items).filter((slot) => flagged.has(slot.id));
  const retained = parsed.data.claims.filter((proposal) => !flagged.has(proposal.slot));
  if (!targets.length) return { claims: retained, corrected: false };
  const repairs = await provider.generate(selections, correctionPrompt, {
    slots: promptSlots(targets),
    issues: problems.data,
    proposals: parsed.data.claims.filter((proposal) => flagged.has(proposal.slot)),
  }, responseTokens(targets));
  const targetsById = new Map(targets.map((slot) => [slot.id, slot]));
  const originals = groupBySlot(parsed.data.claims);
  const proposed = groupBySlot(readSelectedClaims(repairs, targets));
  for (const [id, slot] of targetsById) {
    const entries = proposed.get(id) ?? [];
    const repaired = entries.length === 1 && checkedSource(slot, entries[0]);
    if (repaired) retained.push(entries[0]);
    else retained.push(...(originals.get(id) ?? []));
  }
  return { claims: retained, corrected: true };
}
