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

export async function groqCompletion(
  config: GroqConfig,
  prompt: string,
  contents: string,
  schema: z.core.JSONSchema.JSONSchema,
  maxTokens: number,
  signal: AbortSignal,
) {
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
        { role: "system", content: prompt },
        { role: "user", content: contents },
      ],
      temperature: 0,
      reasoning_effort: "low",
      include_reasoning: false,
      max_completion_tokens: maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: "caredoc", strict: true, schema },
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
  return { text: parsed.data.choices[0].message.content };
}
