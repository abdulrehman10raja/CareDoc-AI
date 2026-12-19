import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createProvider, type Generate } from "../../src/server/ai/provider";
import { GroqError } from "../../src/server/ai/groq";
import { Fault } from "../../src/server/platform/core";

vi.mock("server-only", () => ({}));

const env = { GROQ_API_KEY: "gsk_test-only" };
const schema = z.strictObject({ accepted: z.boolean() });
const setup = (generate: Generate, timeoutMs = 1000, config: Readonly<Record<string, string | undefined>> = env) => {
  const beforeProviderCall = vi.fn(async () => {});
  const controller = new AbortController();
  const provider = createProvider({
    signal: controller.signal, timeoutMs, beforeProviderCall,
  }, { env: config, generate });
  return {
    run: () => provider.generate(schema, "instructions", { untrusted: "data" }),
    beforeProviderCall, controller,
  };
};

describe("Groq provider call control", () => {
  test("validates structured JSON, passes an abort signal and reserves before invoking", async () => {
    const generate = vi.fn<Generate>().mockResolvedValue({ text: '{"accepted":true}' });
    const { run, beforeProviderCall } = setup(generate);
    await expect(run()).resolves.toEqual({ accepted: true });
    expect(beforeProviderCall).toHaveBeenCalledBefore(generate);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ GROQ_MODEL: "openai/gpt-oss-20b" }),
      "instructions", '{"untrusted":"data"}',
      expect.objectContaining({ type: "object" }), 8192, expect.any(AbortSignal),
    );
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

  test("preserves the budget when the provider is rate limited", async () => {
    const generate = vi.fn<Generate>().mockRejectedValue(new GroqError(429));
    const { run, beforeProviderCall } = setup(generate);
    await expect(run()).rejects.toMatchObject({ code: "RATE_LIMIT", message: "RATE_LIMIT" });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(beforeProviderCall).toHaveBeenCalledTimes(1);
  });

  test("enforces a timeout even when the transport ignores abort", async () => {
    const generate = vi.fn<Generate>().mockImplementation(() => new Promise(() => {}));
    const { run, beforeProviderCall } = setup(generate, 20);
    await expect(run()).rejects.toMatchObject({ code: "STAGE_TIMEOUT" });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls.every((call) => call[5].aborted)).toBe(true);
  });

  test("a cancelled stage cannot spend another call", async () => {
    const generate = vi.fn<Generate>();
    const { run, controller, beforeProviderCall } = setup(generate);
    controller.abort();
    await expect(run()).rejects.toMatchObject({ code: "STAGE_TIMEOUT" });
    expect(beforeProviderCall).not.toHaveBeenCalled();
  });
});
