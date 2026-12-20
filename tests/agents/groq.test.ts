import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createAgents } from "../../src/server/ai";
import { createProvider } from "../../src/server/ai/provider";
import { config, failure, Fault } from "../../src/server/platform/core";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const env = {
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
  const options = { env: settings };
  const provider = createProvider(context, options);
  return {
    fetch, beforeProviderCall, agents: createAgents(context, options),
    run: () => provider.generate(schema, "instructions", { question: "test" }, 1024),
  };
}

describe("server-side Groq provider with mocked HTTP", () => {
  test("reports Groq's retry delay without retrying or spending another reservation", async () => {
    const { run, fetch, beforeProviderCall } = setup();
    fetch.mockResolvedValue(new Response(null, { status: 429, headers: { "Retry-After": "78.4" } }));
    const result = await run().then(() => { throw new Error("Expected a rate limit"); }, failure);
    expect(result.status).toBe(429);
    expect(result.headers.get("Retry-After")).toBe("79");
    expect(beforeProviderCall).toHaveBeenCalledTimes(1);
  });
  test("waits for a short cooldown and reserves exactly one retry", async () => {
    const { run, fetch, beforeProviderCall } = setup();
    fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "1" } }))
      .mockResolvedValue(completion('{"answer":"yes"}'));
    const start = performance.now();
    await expect(run()).resolves.toEqual({ answer: "yes" });
    expect(performance.now() - start).toBeGreaterThanOrEqual(1000);
    expect(beforeProviderCall).toHaveBeenCalledTimes(2);
    expect(beforeProviderCall.mock.invocationCallOrder[1]).toBeLessThan(fetch.mock.invocationCallOrder[1]);
  }, 8000);

  test("restricts each slot to its own clear evidence and restores original IDs", async () => {
    const { agents, fetch } = setup();
    const items = ["first", "second"].map((id, index) => ({
      id, quote: "Instruction " + index, section: "Activity", page: 1,
      field: null, rowId: null, ambiguous: index === 1, ambiguityReason: null,
    }));
    fetch.mockResolvedValueOnce(completion('{"s0":"first","s1":"none"}'))
      .mockResolvedValueOnce(completion('{"s0":"supported","s1":"ambiguous"}'));
    const candidate = await agents.extract(items);
    expect(candidate).toMatchObject({ claims: [
      { slot: "p:first", evidenceId: "first", value: "Instruction 0" },
      { slot: "p:second", evidenceId: null, value: null },
    ] });
    const { summary } = await agents.verify(candidate, items);
    expect(summary.otherCare).toMatchObject([
      { status: "source_matched", evidenceIds: ["first"] },
      { status: "uncertain", value: null },
    ]);
    for (const invalid of ['{"s0":"first"}', '{"s0":"second","s1":"none"}', '{"s0":"first","s1":"second"}']) {
      fetch.mockResolvedValueOnce(completion(invalid));
      await expect(agents.extract(items)).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    }
  });

  test("uses the selected credentials for platform validation and the agent factory", async () => {
    expect(config({
      NODE_ENV: "test", SUPABASE_URL: "https://example.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test", ...env,
    }).MAX_DAILY_AI_CALLS).toBe(60);
    const { agents, fetch, beforeProviderCall } = setup();
    fetch.mockResolvedValue(completion('{"claims":[]}'));
    await expect(agents.extract([])).resolves.toMatchObject({ claims: [] });
    expect(beforeProviderCall).toHaveBeenCalledBefore(fetch);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init).toMatchObject({
      method: "POST", redirect: "error", cache: "no-store", signal: expect.any(AbortSignal),
      headers: { Authorization: "Bearer " + env.GROQ_API_KEY },
    });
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

  test.each([{ GROQ_API_KEY: "" }, { GROQ_MODEL: "unknown" }])(
    "rejects invalid configuration before spending budget", async (override) => {
      const { run, beforeProviderCall, fetch } = setup({ ...env, ...override });
      await expect(run()).rejects.toMatchObject({ code: "CONFIG_MISSING" });
      expect(beforeProviderCall).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  test("a new provider cannot bypass the shared quota", async () => {
    const { run, beforeProviderCall , fetch } = setup();
    beforeProviderCall.mockRejectedValue(new Fault("AI_QUOTA"));
    await expect(run()).rejects.toMatchObject({ code: "AI_QUOTA" });
    expect(fetch).not.toHaveBeenCalled();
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
    "sanitizes provider HTTP %i without exposing the response", async (status, code) => {
      const { run, fetch } = setup();
      fetch.mockResolvedValue(new Response("private response", { status }));
      await expect(run()).rejects.toMatchObject({ code, message: code });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});
