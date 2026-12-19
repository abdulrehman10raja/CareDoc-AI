import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createAgents } from "../../src/server/ai";
import { createProvider } from "../../src/server/ai/provider";
import { config, Fault } from "../../src/server/platform/core";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const env = {
  AI_PROVIDER: "groq",
  GROQ_API_KEY: "gsk_" + "test-only",
  GROQ_MODEL: "openai/gpt-oss-20b",
};
const schema = z.strictObject({ answer: z.string().max(4) });
const completion = (content: string, finish_reason = "stop") =>
  Response.json({ choices: [{ message: { content }, finish_reason }] });

function setup(settings: Record<string, string> = env) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const beforeProviderCall = vi.fn(async () => {});
  const context = { beforeProviderCall, signal: new AbortController().signal, timeoutMs: 1000 };
  const generate = vi.fn();
  const options = { env: settings, generate };
  const provider = createProvider(context, options);
  return {
    fetch, beforeProviderCall, generate, agents: createAgents(context, options),
    run: () => provider.generate(schema, "instructions", { question: "test" }, 1024),
  };
}

describe("server-side Groq provider with mocked HTTP", () => {
  test("uses the selected credentials for platform validation and the agent factory", async () => {
    expect(config({
      NODE_ENV: "test", SUPABASE_URL: "https://example.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test", ...env,
    }).MAX_DAILY_AI_CALLS).toBe(60);
    const { agents, fetch, beforeProviderCall, generate } = setup({
      ...env, GEMINI_API_KEY: "unused-key", GEMINI_MODEL: "gemini-test",
    });
    fetch.mockResolvedValue(completion('{"claims":[]}'));
    await expect(agents.extract([])).resolves.toMatchObject({ claims: [] });
    expect(beforeProviderCall).toHaveBeenCalledBefore(fetch);
    expect(generate).not.toHaveBeenCalled();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init).toMatchObject({
      method: "POST", redirect: "error", cache: "no-store", signal: expect.any(AbortSignal),
      headers: { Authorization: "Bearer " + env.GROQ_API_KEY },
    });
    expect(JSON.stringify(init)).not.toContain("unused-key");
    const payload = JSON.parse(String(init?.body));
    expect(payload).toMatchObject({
      model: env.GROQ_MODEL, include_reasoning: false,
      messages: [{ role: "system" }, { role: "user", content: '{"slots":[]}' }],
      response_format: { type: "json_schema", json_schema: { strict: true, schema: {
        additionalProperties: false, required: ["claims"],
        properties: { claims: { items: { additionalProperties: false, required: ["slot", "evidenceId"] } } },
      } } },
    });
    expect(payload.response_format.json_schema.schema).not.toHaveProperty("$schema");
  });

  test.each([{ GROQ_API_KEY: "" }, { GROQ_MODEL: "unknown" }, { AI_PROVIDER: "typo" }])(
    "rejects invalid configuration before spending budget", async (override) => {
      const { run, beforeProviderCall, fetch } = setup({ ...env, ...override });
      await expect(run()).rejects.toMatchObject({ code: "CONFIG_MISSING" });
      expect(beforeProviderCall).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  test("a new provider cannot bypass the shared quota", async () => {
    const { run, beforeProviderCall, fetch, generate } = setup();
    beforeProviderCall.mockRejectedValue(new Fault("AI_QUOTA"));
    await expect(run()).rejects.toMatchObject({ code: "AI_QUOTA" });
    expect(fetch).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  test("reserves again for a single transient retry", async () => {
    const { run, beforeProviderCall, fetch } = setup();
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(completion('{"answer":"yes"}'));
    await expect(run()).resolves.toEqual({ answer: "yes" });
    expect(beforeProviderCall).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall.mock.invocationCallOrder[1]).toBeLessThan(fetch.mock.invocationCallOrder[1]);
  });

  test.each([
    ["invalid", "stop"], ['{"answer":"too long"}', "stop"], ['{"answer":"yes"}', "length"],
  ])("rejects malformed, unvalidated or truncated replies", async (text, reason) => {
    const { run, fetch } = setup();
    fetch.mockResolvedValue(completion(text, reason));
    await expect(run()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test.each([[429, "RATE_LIMIT"], [401, "PROVIDER_UNAVAILABLE"]] as const)(
    "sanitizes provider HTTP %i without fallback", async (status, code) => {
      const { run, fetch, generate } = setup();
      fetch.mockResolvedValue(new Response("private response", { status }));
      await expect(run()).rejects.toMatchObject({ code, message: code });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
    },
  );
});
