import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ChatAnswer, type ChatMessage, type Evidence } from "../../../contracts";
import { resolveEvidence } from "../../evidence/resolve";
import { MAX_RETRIEVAL_CONTEXT_CHARS, MAX_RETRIEVAL_ITEMS, retrieveEvidence } from "../../retrieval";
import { chatPrompt } from "../prompts/instructions";
import type { StructuredProvider } from "../provider";
import { injection, ruleSafety } from "../safety/router";

const selection = z.strictObject({
  kind: z.enum(["grounded", "not_found", "refused", "urgent"]),
  evidenceIds: z.array(z.string().min(1).max(160)).max(MAX_RETRIEVAL_ITEMS),
});
const messages = {
  not_found: "I couldn't confirm this information in the document.",
  refused: "I can explain what the document says. Please ask a qualified clinician or pharmacist about diagnosis or changes to treatment.",
  urgent: "If you are experiencing severe or worsening symptoms, seek immediate local emergency help. Do not rely on CareDoc for urgent care.",
  error: "I couldn't check the document right now. Please try again.",
} as const;
const labels = { dosage: "Dose", frequency: "Schedule", duration: "Duration" } as const;
type CriticalField = keyof typeof labels;

function reply(kind: keyof typeof messages): ChatAnswer {
  return { id: randomUUID(), kind, text: messages[kind], evidenceIds: [] };
}

function grounded(source: Evidence[], lines: string[]): ChatAnswer {
  const text = lines.join("\n");
  if (text.length > 1200 || !text.length) return reply("not_found");
  return ChatAnswer.parse({
    id: randomUUID(), kind: "grounded", text, evidenceIds: [...new Set(source.map((item) => item.id))],
  });
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const mentions = (text: string, quote: string) => ` ${normalize(text)} `.includes(` ${normalize(quote)} `);
const fieldRequests: Record<CriticalField, RegExp> = {
  dosage: /\b(?:dose|dosage|strength|how much|how many (?:mg|milligrams?|puffs?|tablets?|units?))\b/i,
  frequency: /\b(?:frequency|schedule|how often|how many times|what time|when (?:do|is|was))\b/i,
  duration: /\b(?:duration|how long|how many days|how many weeks)\b/i,
};

const medicationListQuestion = /^(?:(?:what|which) (?:are |were )?(?:my |the )?(?:discharge )?(?:medications|medicines|drugs)(?: (?:are |were )?(?:listed|prescribed)(?: in (?:the|my) (?:document|report|discharge summary))?)?|(?:list|show)(?: me)? (?:my |the )?(?:discharge )?(?:medications|medicines|drugs))(?: please)?$/;
const qualification = /\b(?:if|unless|without|instead of|in case|compared (?:with|to)|except|before eating|after eating)\b/i;

function medicationList(items: Evidence[]): ChatAnswer {
  const rows = new Map<string, Evidence[]>();
  for (const item of items) {
    if (item.rowId === null) continue;
    const row = rows.get(item.rowId) ?? [];
    row.push(item);
    rows.set(item.rowId, row);
  }
  const confirmed: Evidence[] = [];
  for (const row of rows.values()) {
    const names = row.filter((item) => item.field === "name");
    const candidate = names.length === 1 ? names[0] : names.length === 0
      ? row.find((item) => item.field === null) : undefined;
    if (candidate && !candidate.ambiguous && !injection.test(candidate.quote)) confirmed.push(candidate);
  }
  if (!confirmed.length) return reply("not_found");
  const lines = ["The document lists these medication entries:", ...confirmed.map((item) => `“${item.quote}”`)];
  if (confirmed.length < rows.size) lines.push("Some medication entries could not be confirmed.");
  return grounded(confirmed, lines);
}

function medicationAnswer(question: string, items: Evidence[], priorQuestion: string): ChatAnswer | null {
  if (medicationListQuestion.test(normalize(question))) return medicationList(items);
  const names = items.filter((item) => item.field === "name" && item.rowId);
  if (!names.length) return null;
  const mentionedNames = names.filter((item) => mentions(question, item.quote));
  const requested = (Object.keys(labels) as CriticalField[]).filter((field) => fieldRequests[field].test(question));
  const followUp = requested.length > 0 && /\b(?:it|that medication|that medicine|that one)\b/i.test(question);
  const options = mentionedNames.length ? mentionedNames : followUp
    ? names.filter((item) => mentions(priorQuestion, item.quote)) : [];
  if (!options.length) return null;
  if (qualification.test(question)) return reply("not_found");
  if (options.length !== 1 || options[0].ambiguous || injection.test(options[0].quote)) return reply("not_found");
  const name = options[0];
  // A named medicine in a broader question still needs the general evidence selector.
  if (!requested.length) {
    const withoutName = normalize(question).replace(normalize(name.quote), "").trim();
    const generic = /^(?:what (?:does|did) (?:the|my) (?:document|report|prescription|discharge summary) say about|tell me about|(?:what |show me the )?details (?:for|about)|)$/;
    if (!generic.test(withoutName)) return null;
  }
  const relevant = requested.length ? requested : Object.keys(labels) as CriticalField[];
  const sources = [name];
  const lines = [`The document lists ${name.quote}.`];
  for (const field of relevant) {
    const supplied = items.filter((item) => item.rowId === name.rowId && item.field === field);
    if (supplied.length !== 1 || supplied[0].ambiguous || injection.test(supplied[0].quote)) {
      if (requested.length) return reply("not_found");
      lines.push(`${labels[field]}: I couldn't confirm this detail.`);
      continue;
    }
    sources.push(supplied[0]);
    lines.push(`${labels[field]}: ${supplied[0].quote}`);
  }
  return grounded(sources, lines);
}

export async function answer(
  provider: StructuredProvider, question: string, items: Evidence[], history: ChatMessage[],
): Promise<ChatAnswer> {
  const decision = ruleSafety(question);
  if (decision === "urgent" || decision === "refused") return reply(decision);
  const boundedHistory = history.slice(-12).filter((item) => {
    if (item.role !== "user" || item.text === question || injection.test(item.text)) return false;
    const decision = ruleSafety(item.text);
    return decision !== "refused" && decision !== "urgent";
  });
  const priorQuestion = boundedHistory.at(-1)?.text ?? "";
  const historyText = boundedHistory.map((item) => item.text);
  let size = JSON.stringify({ question, evidence: [], history: historyText }).length;
  const bounded: Evidence[] = [];
  for (const item of items.slice(0, MAX_RETRIEVAL_ITEMS)) {
    // Count the complete projected record, including JSON escaping and metadata.
    const length = JSON.stringify(item).length + 1;
    if (size + length > MAX_RETRIEVAL_CONTEXT_CHARS) break;
    size += length;
    bounded.push(item);
  }
  const safe = bounded.filter((item) => !item.ambiguous && !injection.test(item.quote));
  if (!safe.length) return reply("not_found");
  try {
    resolveEvidence([], items);
    const template = medicationAnswer(question, bounded, priorQuestion);
    if (template) return template;
    const output = await provider.generate(selection, chatPrompt, {
      question,
      evidence: safe,
      history: historyText,
    }, 1024);
    if (output.kind !== "grounded") return reply(output.kind);
    const sources = resolveEvidence(output.evidenceIds, safe);
    // Recheck the selected citations on their own. An unrelated extra quote
    // cannot borrow relevance from a different selected source.
    if (!sources.length || sources.some((item) =>
      item.rowId !== null || !retrieveEvidence([item], question, boundedHistory).sufficient))
      return reply("not_found");
    return grounded(sources, ["The fictional document says:", ...sources.map((item) => `“${item.quote}”`)]);
  } catch (error) {
    if (error instanceof Error && error.name === "EvidenceResolutionError") return reply("not_found");
    return reply("error");
  }
}
