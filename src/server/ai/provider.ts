import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Fault } from "../platform/core";
import type { Services } from "../platform/ports";
import { providerConfig } from "./config";
import { groqCompletion, GroqError } from "./groq";

export type AgentContext = Parameters<NonNullable<Services["agents"]>>[0];
export type Generate = typeof groqCompletion;

export interface StructuredProvider {
  generate<T>(schema: z.ZodType<T>, prompt: string, input: unknown, maxTokens?: number): Promise<T>;
}

export interface ProviderOptions {
  env?: Readonly<Record<string, string | undefined>>;
  generate?: Generate;
}

const transientStatuses = new Set([408, 500, 502, 503, 504, 529]);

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

export function createProvider(context: AgentContext, options: ProviderOptions = {}): StructuredProvider {
  const config = providerConfig.safeParse(options.env ?? process.env);
  const started = performance.now();
  const send = options.generate ?? groqCompletion;
  return {
    async generate(schema, prompt, input, maxTokens = 8192) {
      if (!config.success) throw new Fault("CONFIG_MISSING");
      const settings = config.data;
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
      delete responseJsonSchema.$schema;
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
          response = await abortable(signal, () => send(settings, prompt, contents, responseJsonSchema, maxTokens, signal));
        } catch (error) {
          const status = error instanceof GroqError ? error.status : undefined;
          // Respect a short provider cooldown once, within the stage deadline.
          if (error instanceof GroqError && error.status === 429) {
            const wait = (error.retryAfter ?? Infinity) * 1000 + 4000;
            const deadline = context.stageTimeoutMs ?? 30000;
            if (attempt === 0 && performance.now() - started + wait + context.timeoutMs < deadline) {
              await abortable(context.signal, () => delay(wait, undefined, { signal: context.signal }));
              continue; // Reserve again before sending the retry.
            }
            throw new Fault("RATE_LIMIT", error.retryAfter);
          }
          const timeout = signal.aborted || status === 408 || status === 504;
          const transient = timeout || (status !== undefined && transientStatuses.has(status)) ||
            (error instanceof TypeError && error.message === "fetch failed");
          if (!context.signal.aborted && transient && attempt === 0) {
            await abortable(context.signal, () => delay(300, undefined, { signal: context.signal }));
            continue;
          }
          if (timeout || context.signal.aborted) throw new Fault("STAGE_TIMEOUT");
          throw new Fault("PROVIDER_UNAVAILABLE");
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
