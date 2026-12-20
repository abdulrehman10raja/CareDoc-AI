import "server-only";
import { z } from "zod";
import type { GroqConfig } from "./config";

export class GroqError extends Error {
  constructor(readonly status: number, readonly retryAfter?: number) {
    super("Groq request failed");
  }
}

const completion = z.object({
  choices: z.array(z.object({
    finish_reason: z.literal("stop"),
    message: z.object({ content: z.string(), refusal: z.null().optional() }),
  })).length(1),
});

// Constrain each slot separately. The model cannot invent a slot, skip one,
// or select a different medication row. Decode back to the agent contract.
const analysisInput = z.object({
  slots: z.array(z.object({
    id: z.string(),
    sources: z.array(z.object({ id: z.string(), ambiguous: z.boolean().optional() })),
  })).min(1),
  proposals: z.array(z.object({ slot: z.string(), evidenceId: z.string().nullable() })).optional(),
  issues: z.array(z.unknown()).optional(),
});

function slotResponse(contents: string) {
  const data = JSON.parse(contents);
  const input = analysisInput.safeParse(data);
  if (!input.success) return;
  const { slots, proposals, issues } = input.data;
  const verifying = !!proposals && !issues;
  const shape: Record<string, z.ZodType> = {};
  const aliases = new Map(slots.map(({ id }, i) => [id, "s" + i]));
  for (const slot of slots) {
    shape[aliases.get(slot.id)!] = verifying
      ? z.enum(["supported", "unsupported", "ambiguous", "missing"])
      : z.enum(["none", ...slot.sources.filter(source => !source.ambiguous).map(source => source.id)]);
  }
  const format = z.strictObject(shape);
  const schema = z.toJSONSchema(format);
  delete schema.$schema;
  return {
    schema,
    contents: JSON.stringify({
      slots: data.slots.map((slot: { id: string }) => ({ ...slot, id: aliases.get(slot.id) })),
      proposals: data.proposals?.map((p: { slot: string }) => ({ ...p, slot: aliases.get(p.slot) ?? "unknown" })),
      issues: data.issues?.map((p: { slot: string }) => ({ ...p, slot: aliases.get(p.slot) ?? "unknown" })),
    }),
    instruction: verifying
      ? "Return an object keyed by slot ID. Each value is the verdict for that slot's exact proposed evidence ID and value. Never support a missing or duplicate proposal."
      : "Return an object keyed by slot ID. Each value is the selected evidence ID or the string none instead of null. For ambiguous:true always return none.",
    decode(text: string) {
      const result = format.safeParse(JSON.parse(text));
      if (!result.success) throw new GroqError(422);
      const claims = slots.map(({ id: slot }) => {
        const value = result.data[aliases.get(slot)!];
        if (!verifying) return { slot, evidenceId: value === "none" ? null : value };
        const matches = proposals.filter(item => item.slot === slot);
        const evidenceId = matches.length === 1 && value === "supported" ? matches[0].evidenceId : null;
        return { slot, status: value, evidenceId };
      });
      return JSON.stringify({ claims });
    },
  };
}

export async function groqCompletion(
  config: GroqConfig,
  prompt: string,
  contents: string,
  schema: z.core.JSONSchema.JSONSchema,
  maxTokens: number,
  signal: AbortSignal,
) {
  const slots = slotResponse(contents);
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    signal,
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${config.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.GROQ_MODEL,
      messages: [
        { role: "system", content: slots ? prompt + "\n" + slots.instruction : prompt },
        { role: "user", content: slots?.contents ?? contents },
      ],
      temperature: 0,
      reasoning_effort: "low",
      include_reasoning: false,
      max_completion_tokens: maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: "caredoc", strict: true, schema: slots?.schema ?? schema },
      },
    }),
  });
  if (!response.ok) {
    const header = response.headers.get("retry-after");
    const seconds = header?.trim() ? Number(header) : NaN;
    const retryAfter = response.status === 429 && Number.isFinite(seconds) &&
      seconds > 0 && Number.isSafeInteger(Math.ceil(seconds))
      ? Math.ceil(seconds)
      : undefined;
    await response.body?.cancel().catch(() => {});
    throw new GroqError(response.status, retryAfter);
  }
  const parsed = completion.safeParse(await response.json());
  if (!parsed.success) throw new GroqError(422);
  const text = parsed.data.choices[0].message.content;
  return { text: slots ? slots.decode(text) : text };
}
