import { ApiError } from "@google/genai";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createGeminiProvider, type Generate } from "../../src/server/ai/provider";
import { Fault } from "../../src/server/platform/core";

vi.mock("server-only", () => ({}));

const env = { GEMINI_API_KEY: "test-only", GEMINI_MODEL: "gemini-test" };
const schema = z.strictObject({ accepted: z.boolean() });
const setup = (generate: Generate, timeoutMs = 1000, config: Readonly<Record<string, string | undefined>> = env) => {
  const beforeProviderCall = vi.fn(async () => {});
  const controller = new AbortController();
  const provider = createGeminiProvider({
    signal: controller.signal, timeoutMs, beforeProviderCall,
  }, { env: config, generate });
  return {
    run: () => provider.generate(schema, "instructions", { untrusted: "data" }),
    beforeProviderCall, controller,
  };
};

describe("Gemini provider", () => {
  test("validates structured JSON, passes an abort signal and reserves before invoking", async () => {
    const generate = vi.fn<Generate>().mockResolvedValue({ text: '{"accepted":true}' });
    const { run, beforeProviderCall } = setup(generate);
    await expect(run()).resolves.toEqual({ accepted: true });
    expect(beforeProviderCall).toHaveBeenCalledBefore(generate);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      model: "gemini-test", contents: '{"untrusted":"data"}',
      config: expect.objectContaining({
        systemInstruction: "instructions", responseMimeType: "application/json",
        abortSignal: expect.any(AbortSignal), httpOptions: { retryOptions: { attempts: 1 } },
        responseJsonSchema: expect.objectContaining({ type: "object" }),
      }),
    }));
  });

  test.each(["invalid JSON", '{"accepted":"yes"}', '{"accepted":true,"secret":"raw"}'])(
    "rejects invalid output without retrying",
    async (text) => {
      const generate = vi.fn<Generate>().mockResolvedValue({ text });
      await expect(setup(generate).run()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
      expect(generate).toHaveBeenCalledTimes(1);
    },
  );

  test("validates configuration before reserving or invoking", async () => {
    const generate = vi.fn<Generate>();
    const { run, beforeProviderCall } = setup(generate, 1000, {});
    await expect(run()).rejects.toMatchObject({ code: "CONFIG_MISSING" });
    expect(beforeProviderCall).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  test("quota prevents an invocation", async () => {
    const generate = vi.fn<Generate>();
    const { run, beforeProviderCall } = setup(generate);
    beforeProviderCall.mockRejectedValueOnce(new Fault("AI_QUOTA"));
    await expect(run()).rejects.toMatchObject({ code: "AI_QUOTA" });
    expect(generate).not.toHaveBeenCalled();
  });

  test("reserves separately for the rate-limit retry and sanitizes the final error", async () => {
    const generate = vi.fn<Generate>().mockRejectedValue(new ApiError({ status: 429, message: "private response" }));
    const { run, beforeProviderCall } = setup(generate);
    await expect(run()).rejects.toMatchObject({ code: "RATE_LIMIT", message: "RATE_LIMIT" });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall.mock.invocationCallOrder[1]).toBeLessThan(generate.mock.invocationCallOrder[1]);
  });

  test("enforces a timeout even when the transport ignores abort", async () => {
    const generate = vi.fn<Generate>().mockImplementation(() => new Promise(() => {}));
    const { run, beforeProviderCall } = setup(generate, 20);
    await expect(run()).rejects.toMatchObject({ code: "STAGE_TIMEOUT" });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls.every(([request]) => request.config?.abortSignal?.aborted)).toBe(true);
  });

  test("a cancelled stage cannot spend another call", async () => {
    const generate = vi.fn<Generate>();
    const { run, controller, beforeProviderCall } = setup(generate);
    controller.abort();
    await expect(run()).rejects.toMatchObject({ code: "STAGE_TIMEOUT" });
    expect(beforeProviderCall).not.toHaveBeenCalled();
  });
});
