import "server-only";
import { ApiError, GoogleGenAI, type GenerateContentParameters } from "@google/genai";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Fault } from "../platform/core";
import type { Services } from "../platform/ports";
import { providerConfig } from "./config";
import { groqCompletion, GroqError } from "./groq";

export type AgentContext = Parameters<NonNullable<Services["agents"]>>[0];
export type Generate = (request: GenerateContentParameters) => Promise<{ text?: string }>;

export interface StructuredProvider {
  generate<T>(schema: z.ZodType<T>, prompt: string, input: unknown, maxTokens?: number): Promise<T>;
}

export interface ProviderOptions {
  env?: Readonly<Record<string, string | undefined>>;
  generate?: Generate;
}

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
  return createProvider(context, { ...options, env: { ...(options.env ?? process.env), AI_PROVIDER: "gemini" } });
}

export function createProvider(context: AgentContext, options: ProviderOptions = {}): StructuredProvider {
  const config = providerConfig.safeParse(options.env ?? process.env);
  let send = options.generate;
  return {
    async generate(schema, prompt, input, maxTokens = 8192) {
      if (!config.success) throw new Fault("CONFIG_MISSING");
      const settings = config.data;
      if (settings.AI_PROVIDER === "gemini") {
        if (!/^(?:models\/)?gemini-[a-z0-9.-]+$/i.test(settings.GEMINI_MODEL)) throw new Fault("CONFIG_MISSING");
        if (!send) {
          const client = new GoogleGenAI({ apiKey: settings.GEMINI_API_KEY, vertexai: false });
          send = (request) => client.models.generateContent(request);
        }
      }
      const contents = JSON.stringify(input);
      const responseJsonSchema = z.toJSONSchema(schema, {
        // Provider decoders support a subset. Enforce all original bounds
        // with the same Zod schema after receiving the completed response.
        override: ({ jsonSchema }) => {
          delete jsonSchema.minLength;
          delete jsonSchema.maxLength;
          delete jsonSchema.minItems;
          delete jsonSchema.maxItems;
        },
      });
      if (settings.AI_PROVIDER === "groq") delete responseJsonSchema.$schema;
      const generate = (signal: AbortSignal) => {
        if (settings.AI_PROVIDER === "groq")
          return groqCompletion(settings, prompt, contents, responseJsonSchema, maxTokens, signal);
        return send!({
          model: settings.GEMINI_MODEL,
          contents,
          config: {
            systemInstruction: prompt,
            responseMimeType: "application/json",
            responseJsonSchema,
            abortSignal: signal,
            httpOptions: { retryOptions: { attempts: 1 } },
            maxOutputTokens: maxTokens,
            temperature: 0,
          },
        });
      };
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
          response = await abortable(signal, () => generate(signal));
        } catch (error) {
          const status = error instanceof ApiError || error instanceof GroqError ? error.status : undefined;
          // Never immediately spend another reservation on a Groq rate limit.
          if (error instanceof GroqError && status === 429) throw new Fault("RATE_LIMIT");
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
