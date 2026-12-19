import { describe, expect, it, vi } from "vitest";
import { normalizeQuestion, preservesCriticalTokens, translateSummary } from "../../src/server/ai/translation";
import type { StructuredProvider } from "../../src/server/ai/provider";
import type { Summary } from "../../src/contracts";

const source = "Do not take more than 500 mg before 8:00.";
const urdu = "8:00 سے پہلے 500 mg سے زیادہ نہ لیں۔";
const summary: Summary = {
  overview: [{ id: "p", value: source, simplified: null, status: "source_matched", reason: null, evidenceIds: ["e"] }],
  followUps: [{ id: "hidden", value: null, simplified: null, status: "uncertain", reason: "Unclear", evidenceIds: ["e2"] }],
  medications: [], precautions: [], otherCare: [],
};
const provider = (generate: ReturnType<typeof vi.fn>) => ({ generate }) as unknown as StructuredProvider;

describe("multilingual verification", () => {
  it("requires the same numbers, units and target script", () => {
    expect(preservesCriticalTokens(source, "500 mg سے زیادہ 8:00 سے پہلے نہ لیں۔", "ur")).toBe(true);
    expect(preservesCriticalTokens(source, urdu.replace("500", "600"), "ur")).toBe(false);
    expect(preservesCriticalTokens(source, urdu, "roman_ur")).toBe(false);
    expect(preservesCriticalTokens(source, "500 mg se zyada 8:00 se pehle na lein.", "roman_ur")).toBe(true);
  });
  it("never translates uncertain claims or mutates original evidence", async () => {
    const clone = structuredClone(summary);
    const generate = vi.fn().mockResolvedValueOnce({ entries: [{ id: "p", text: "500 mg سے زیادہ 8:00 سے پہلے نہ لیں۔" }] })
      .mockResolvedValueOnce({ approved: ["p", "hidden", "invented"] });
    const result = await translateSummary(provider(generate), summary, "ur");
    expect(Object.keys(result.texts)).toEqual(["p"]);
    expect(result.fallback).toBe(false);
    expect(generate.mock.calls[0][2].entries).toEqual([{ id: "p", text: source }]);
    expect(summary).toEqual(clone);
  });
  it("falls back when the independent verifier rejects a negation change", async () => {
    const generate = vi.fn().mockResolvedValueOnce({ entries: [{ id: "p", text: "500 mg سے زیادہ 8:00 سے پہلے لیں۔" }] })
      .mockResolvedValueOnce({ approved: [] });
    await expect(translateSummary(provider(generate), summary, "ur")).resolves.toEqual({ texts: {}, fallback: true });
  });
  it("propagates a quota error so the workspace can display the original", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("AI_QUOTA"));
    await expect(translateSummary(provider(generate), summary, "ur")).rejects.toThrow("AI_QUOTA");
    expect(generate).toHaveBeenCalledOnce();
  });
  it("routes explicit bilingual emergency and treatment-change phrases without provider quota", async () => {
    const generate = vi.fn();
    await expect(normalizeQuestion(provider(generate), "مجھے سانس نہیں آ رہی")).resolves.toMatchObject({ kind: "urgent" });
    await expect(normalizeQuestion(provider(generate), "Kya main dose double karoon?")).resolves.toMatchObject({ kind: "refused" });
    expect(generate).not.toHaveBeenCalled();
  });

  it("normalizes a document question and refuses a normalized medication change", async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce({ kind: "allow", english: "What does the document say about Metformin 500 mg?" })
      .mockResolvedValueOnce({ kind: "allow", english: "Should I double my dose?" });
    await expect(normalizeQuestion(provider(generate), "Metformin 500 mg کے بارے میں کیا لکھا ہے؟")).resolves.toMatchObject({ kind: "allow" });
    await expect(normalizeQuestion(provider(generate), "Kya main double khuraak loon?")).resolves.toMatchObject({ kind: "refused" });
  });
});
