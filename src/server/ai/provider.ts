import "server-only";
import { ApiError, GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Fault } from "../platform/core";
import type { Services } from "../platform/ports";

export type AgentContext = Parameters<NonNullable<Services["agents"]>>[0];
export type Generate = (request: GenerateContentParameters) => Promise<{ text?: string }>;

export interface StructuredProvider {
  generate<T>(schema: z.ZodType<T>, prompt: string, input: unknown, maxTokens?: number): Promise<T>;
}

export interface ProviderOptions {
  env?: Readonly<Record<string, string | undefined>>;
  generate?: Generate;
}

const credentials = z.object({
  GEMINI_API_KEY: z.string().trim().min(1),
  GEMINI_MODEL: z.string().trim().regex(/^(?:models\/)?gemini-[a-z0-9.-]+$/i),
});
const transientStatuses = new Set([408, 429, 500, 502, 503, 504, 529]);

async function abortable<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  if (signal.aborted) throw new Fault("STAGE_TIMEOUT");
  let onAbort: () => void = () => {};
  try {
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Fault("STAGE_TIMEOUT"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return await Promise.race([operation(), cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function createGeminiProvider(context: AgentContext, options: ProviderOptions = {}): StructuredProvider {
  let send = options.generate;
  return {
    async generate(schema, prompt, input, maxTokens = 8192) {
      const config = credentials.safeParse(options.env ?? process.env);
      if (!config.success) throw new Fault("CONFIG_MISSING");
      if (!send) {
        const client = new GoogleGenAI({ apiKey: config.data.GEMINI_API_KEY, vertexai: false });
        send = (request) => client.models.generateContent(request);
      }
      const generate = send;
      for (let attempt = 0; attempt < 2; attempt++) {
        await abortable(context.signal, async () => {
          try {
            await context.beforeProviderCall();
          } catch (error) {
            throw error instanceof Fault ? error : new Fault("DB_UNAVAILABLE");
          }
        });
        const signal = AbortSignal.any([context.signal, AbortSignal.timeout(context.timeoutMs)]);
        let response: Awaited<ReturnType<Generate>>;
        try {
          response = await abortable(signal, () => generate({
            model: config.data.GEMINI_MODEL,
            contents: JSON.stringify(input),
            config: {
              systemInstruction: prompt,
              responseMimeType: "application/json",
              responseJsonSchema: z.toJSONSchema(schema, {
                // Gemini's decoder can reject large bounded arrays and nested
                // string limits. Zod still enforces all bounds after decoding.
                override: ({ jsonSchema }) => {
                  delete jsonSchema.minLength;
                  delete jsonSchema.maxLength;
                  delete jsonSchema.minItems;
                  delete jsonSchema.maxItems;
                },
              }),
              abortSignal: signal,
              httpOptions: { retryOptions: { attempts: 1 } },
              maxOutputTokens: maxTokens,
              temperature: 0,
            },
          }));
        } catch (error) {
          const status = error instanceof ApiError ? error.status : undefined;
          const timeout = signal.aborted || status === 408 || status === 504;
          const transient = timeout || (status !== undefined && transientStatuses.has(status)) ||
            (error instanceof TypeError && error.message === "fetch failed");
          if (!context.signal.aborted && transient && attempt === 0) {
            await abortable(context.signal, () => delay(300, undefined, { signal: context.signal }));
            continue;
          }
          if (timeout || context.signal.aborted) throw new Fault("STAGE_TIMEOUT");
          throw new Fault(status === 429 ? "RATE_LIMIT" : "PROVIDER_UNAVAILABLE");
        }
        try {
          const parsed = schema.safeParse(JSON.parse(response.text ?? ""));
          if (parsed.success) return parsed.data;
        } catch {
          // Provider content may contain source text and must not enter errors.
        }
        throw new Fault("PROVIDER_UNAVAILABLE");
      }
      throw new Fault("PROVIDER_UNAVAILABLE");
    },
  };
}
