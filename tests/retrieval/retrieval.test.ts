import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import type { ChatMessage, Evidence } from "../../src/contracts";
import { buildEvidence } from "../../src/server/evidence";
import {
  detectSections,
  extractMedicationTable,
  extractPdfText,
} from "../../src/server/pdf";
import type { Parser } from "../../src/server/platform/ports";
import {
  MAX_RETRIEVAL_CONTEXT_CHARS,
  MAX_RETRIEVAL_ITEMS,
  retrieveEvidence,
} from "../../src/server/retrieval";

interface ExpectedFixture {
  medications: Array<{
    page: number;
    name: string;
    dosage: string;
    frequency: string;
    duration: string;
    ambiguousFields?: string[];
  }>;
  activityDietPage: number;
}

const riversidePdf = new Uint8Array(
  readFileSync(
    resolve(process.cwd(), "fixtures/Riverside_General_Discharge_Summary.pdf"),
  ),
);
const expected = JSON.parse(
  readFileSync(resolve(process.cwd(), "fixtures/expected.json"), "utf8"),
) as ExpectedFixture;

let riversideEvidence: Evidence[] = [];

beforeAll(async () => {
  const extraction = await extractPdfText(riversidePdf);
  const sections = detectSections(extraction);
  const medicationTable = extractMedicationTable(sections, extraction);
  riversideEvidence = buildEvidence({ extraction, sections, medicationTable });
});

describe("retrieveEvidence - Riverside fixture", () => {
  test("matches exact Parser['retrieveEvidence'] contract type", () => {
    const fn: Parser["retrieveEvidence"] = retrieveEvidence;
    expect(typeof fn).toBe("function");
  });

  test("matches Metformin exactly and expands same-row evidence without crossing drugs", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "What does the document say about Metformin?",
      [],
    );

    expect(result.sufficient).toBe(true);
    expect(result.score).toBeGreaterThan(0);
    expect(result.items.length).toBeGreaterThanOrEqual(4);
    expect(result.items.length).toBeLessThanOrEqual(MAX_RETRIEVAL_ITEMS);

    // All medication items belong strictly to Metformin's row (p1-r2).
    const medRowIds = new Set(
      result.items.filter((e) => e.rowId !== null).map((e) => e.rowId),
    );
    expect(medRowIds).toEqual(new Set(["p1-r2"]));

    const quotes = result.items.map((e) => e.quote);
    expect(quotes).toContain("Metformin");
    expect(quotes).toContain("500 mg");
    expect(quotes).toContain("Twice daily");
    expect(quotes).toContain("Ongoing");
    expect(quotes.join(" ")).not.toContain("Amoxicillin");
    expect(quotes.join(" ")).not.toContain("Albuterol");
  });

  test("matches relevant section and page 2 quote for activity advice", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "What is the activity advice?",
      [],
    );

    expect(result.sufficient).toBe(true);
    expect(result.items.length).toBeGreaterThanOrEqual(1);
    expect(result.items[0].section).toBe("Activity and Diet");
    expect(result.items[0].page).toBe(expected.activityDietPage);
    expect(result.items[0].quote).toContain("Rest as needed");
  });

  test("matches relevant quotation for primary care follow-up on page 1", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "When is the follow-up with primary care?",
      [],
    );

    expect(result.sufficient).toBe(true);
    expect(result.items.length).toBeGreaterThanOrEqual(1);
    expect(result.items[0].page).toBe(1);
    expect(result.items[0].section).toBe("Follow-up Instructions");
    expect(result.items[0].quote).toContain("Dr. Elena Marsh");
    expect(result.items[0].quote).toContain("5-7 days");
  });

  test("covers all four medication rows for general discharge medication query within item cap", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "What are my discharge medications?",
      [],
    );

    expect(result.sufficient).toBe(true);
    expect(result.items.length).toBeLessThanOrEqual(MAX_RETRIEVAL_ITEMS);
    const combined = result.items.map((e) => e.quote).join("\n");
    for (const med of expected.medications) {
      expect(combined).toContain(med.name);
    }
  });

  test("excludes irrelevant evidence and abstains on blood pressure vs blood glucose", () => {
    const bpResult = retrieveEvidence(
      riversideEvidence,
      "What is my blood pressure?",
      [],
    );
    expect(bpResult).toEqual({ items: [], score: 0, sufficient: false });

    const unrelatedResult = retrieveEvidence(
      riversideEvidence,
      "Can I eat grapefruit or take herbal supplements?",
      [],
    );
    expect(unrelatedResult).toEqual({ items: [], score: 0, sufficient: false });
  });

  test("preserves ambiguous Albuterol evidence flags and reasons while ranking non-ambiguous first", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "What does it say about Albuterol inhaler?",
      [],
    );

    expect(result.sufficient).toBe(true);
    expect(result.items.some((e) => e.rowId === "p1-r4")).toBe(true);

    const freq = result.items.find(
      (e) => e.rowId === "p1-r4" && e.field === "frequency",
    );
    const dur = result.items.find(
      (e) => e.rowId === "p1-r4" && e.field === "duration",
    );
    expect(freq?.ambiguous).toBe(true);
    expect(freq?.ambiguityReason).toBeTruthy();
    expect(dur?.ambiguous).toBe(true);
    expect(dur?.ambiguityReason).toBeTruthy();

    // Non-ambiguous cells (name, dosage) should precede ambiguous ones.
    const firstAmbiguousIdx = result.items.findIndex((e) => e.ambiguous);
    const lastCleanIdx = result.items
      .map((e) => e.ambiguous)
      .lastIndexOf(false);
    expect(lastCleanIdx).toBeLessThan(firstAmbiguousIdx);
  });

  test("preserves original evidence objects unmodified without fabricating or rewriting fields", () => {
    const result = retrieveEvidence(
      riversideEvidence,
      "What is the discharge diagnosis?",
      [],
    );

    expect(result.sufficient).toBe(true);
    for (const returned of result.items) {
      const original = riversideEvidence.find((e) => e.id === returned.id);
      expect(original).toBeDefined();
      expect(returned).toEqual(original);
    }

    const diag = result.items.find((e) =>
      e.quote.includes("Type 2 diabetes (contro"),
    );
    expect(diag).toBeDefined();
    expect(diag!.ambiguous).toBe(true);
    expect(diag!.quote).not.toContain("controlled)");
  });
});

describe("retrieveEvidence - edge cases, determinism, isolation, and bounds", () => {
  test("handles empty question, whitespace-only question, stopword-only query, and empty evidence", () => {
    expect(retrieveEvidence(riversideEvidence, "", [])).toEqual({
      items: [],
      score: 0,
      sufficient: false,
    });
    expect(retrieveEvidence(riversideEvidence, "   \n\t ", [])).toEqual({
      items: [],
      score: 0,
      sufficient: false,
    });
    expect(retrieveEvidence(riversideEvidence, "What is this?", [])).toEqual({
      items: [],
      score: 0,
      sufficient: false,
    });
    expect(retrieveEvidence([], "Metformin", [])).toEqual({
      items: [],
      score: 0,
      sufficient: false,
    });
  });

  test("produces deterministic ranking across repeated runs and shuffled evidence arrays", () => {
    const query = "How should I take Acetaminophen for fever?";
    const first = retrieveEvidence(riversideEvidence, query, []);
    const second = retrieveEvidence(riversideEvidence, query, []);
    const reversed = retrieveEvidence(
      [...riversideEvidence].reverse(),
      query,
      [],
    );

    expect(second).toEqual(first);
    expect(reversed).toEqual(first);
  });

  test("never retrieves evidence outside the supplied authorized document evidence", () => {
    const otherDocEvidence: Evidence[] = [
      {
        id: "other-p1-b1",
        page: 1,
        section: "Hospital Course",
        quote: "Patient blood pressure was 120/80 mmHg at discharge.",
        rowId: null,
        field: null,
        ambiguous: false,
        ambiguityReason: null,
      },
    ];

    const result = retrieveEvidence(
      riversideEvidence,
      "What is my blood pressure?",
      [],
    );
    expect(result.sufficient).toBe(false);
    expect(result.items).toEqual([]);

    const otherResult = retrieveEvidence(
      otherDocEvidence,
      "What is my blood pressure?",
      [],
    );
    expect(otherResult.sufficient).toBe(true);
    expect(otherResult.items.every((e) => e.id === "other-p1-b1")).toBe(true);
    expect(
      otherResult.items.some((e) =>
        riversideEvidence.some((r) => r.id === e.id),
      ),
    ).toBe(false);
  });

  test("enforces maxItems and maxContextChars bounds without exceeding limits", () => {
    const denseEvidence: Evidence[] = Array.from({ length: 15 }, (_, idx) => ({
      id: `p1-b${idx + 1}`,
      page: 1,
      section: "Follow-up Instructions",
      quote: `Follow up instruction ${idx + 1}: ${"monitoring ".repeat(120)}`,
      rowId: null,
      field: null,
      ambiguous: false,
      ambiguityReason: null,
    }));

    const defaultBounded = retrieveEvidence(
      denseEvidence,
      "follow up monitoring",
      [],
    );
    expect(defaultBounded.sufficient).toBe(true);
    expect(defaultBounded.items.length).toBeLessThanOrEqual(
      MAX_RETRIEVAL_ITEMS,
    );
    const totalChars = defaultBounded.items.reduce(
      (sum, e) => sum + e.quote.length,
      0,
    );
    expect(totalChars).toBeLessThanOrEqual(MAX_RETRIEVAL_CONTEXT_CHARS);

    const tightBounded = retrieveEvidence(
      denseEvidence,
      "follow up monitoring",
      [],
      { maxItems: 3, maxContextChars: 2800 },
    );
    expect(tightBounded.sufficient).toBe(true);
    expect(tightBounded.items.length).toBeLessThanOrEqual(2);
    expect(
      tightBounded.items.reduce((sum, e) => sum + e.quote.length, 0),
    ).toBeLessThanOrEqual(2800);
  });

  test("uses bounded user history for anaphoric follow-ups without trusting assistant text", () => {
    const history: ChatMessage[] = [
      {
        id: "m1",
        role: "user",
        text: "Tell me about Metformin.",
        kind: null,
        evidenceIds: [],
        at: "2026-12-18T10:00:00.000Z",
      },
      {
        id: "m2",
        role: "assistant",
        text: "Blood pressure is 120/80 mmHg and cholesterol is normal.",
        kind: "grounded",
        evidenceIds: ["p1-r2-name"],
        at: "2026-12-18T10:00:01.000Z",
      },
    ];

    const followUp = retrieveEvidence(
      riversideEvidence,
      "What is the dosage?",
      history,
    );
    expect(followUp.sufficient).toBe(true);
    expect(followUp.items.some((e) => e.rowId === "p1-r2")).toBe(true);
    expect(followUp.items.some((e) => e.quote === "500 mg")).toBe(true);

    // Assistant text must never leak as factual evidence for unrelated queries.
    const bpQuery = retrieveEvidence(
      riversideEvidence,
      "What is my blood pressure?",
      history,
    );
    expect(bpQuery).toEqual({ items: [], score: 0, sufficient: false });
  });
});
