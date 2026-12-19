import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { Evidence as EvidenceSchema, type Evidence } from "../../src/contracts";
import {
  buildEvidence,
  EvidenceProcessingError,
  EvidenceResolutionError,
  MAX_EVIDENCE_ITEMS,
  MAX_TOTAL_EVIDENCE_CHARS,
  resolveEvidence,
} from "../../src/server/evidence";
import {
  detectSections,
  extractMedicationTable,
  extractPdfText,
} from "../../src/server/pdf";

interface ExpectedFixture {
  pages: number;
  medications: Array<{
    page: number;
    name: string;
    dosage: string;
    frequency: string;
    duration: string;
    ambiguousFields?: string[];
  }>;
  followUps: string[];
  otherCarePage1: string[];
  warningCount: number;
  activityDietPage: number;
  clippedDiagnosisHeader: boolean;
}

const riversidePdf = new Uint8Array(
  readFileSync(
    resolve(process.cwd(), "fixtures/Riverside_General_Discharge_Summary.pdf"),
  ),
);
const expected = JSON.parse(
  readFileSync(resolve(process.cwd(), "fixtures/expected.json"), "utf8"),
) as ExpectedFixture;

function makeEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: "p1-b1",
    page: 1,
    section: "Hospital Course",
    quote: "Patient stabilized on hospital day 3.",
    rowId: null,
    field: null,
    ambiguous: false,
    ambiguityReason: null,
    ...overrides,
  };
}

describe("resolveEvidence", () => {
  const docAEvidence: Evidence[] = [
    makeEvidence({
      id: "p1-b1",
      page: 1,
      section: "Hospital Course",
      quote: "Presented with community-acquired pneumonia.",
    }),
    makeEvidence({
      id: "p1-r2-dosage",
      page: 1,
      section: "Discharge Medications",
      quote: "500 mg",
      rowId: "p1-r2",
      field: "dosage",
    }),
    makeEvidence({
      id: "p1-r4-frequency",
      page: 1,
      section: "Discharge Medications",
      quote: "Every 4-6 hours as needed for shortness of breath",
      rowId: "p1-r4",
      field: "frequency",
      ambiguous: true,
      ambiguityReason: "Text extends across duration column boundary",
    }),
    makeEvidence({
      id: "p2-b1",
      page: 2,
      section: "Activity and Diet",
      quote: "Rest as needed; gradually resume normal activity.",
    }),
  ];

  const docBEvidence: Evidence[] = [
    makeEvidence({
      id: "docB-p1-b1",
      page: 1,
      section: "Hospital Course",
      quote: "Unrelated document evidence.",
    }),
  ];

  test("resolves valid IDs in requested order while preserving all fields", () => {
    const requested = ["p2-b1", "p1-r2-dosage", "p1-r4-frequency"];
    const resolved = resolveEvidence(requested, docAEvidence);

    expect(resolved).toHaveLength(3);
    expect(resolved.map((e) => e.id)).toEqual(requested);

    expect(resolved[0].page).toBe(2);
    expect(resolved[0].section).toBe("Activity and Diet");
    expect(resolved[0].quote).toBe(
      "Rest as needed; gradually resume normal activity.",
    );

    expect(resolved[1].rowId).toBe("p1-r2");
    expect(resolved[1].field).toBe("dosage");
    expect(resolved[1].quote).toBe("500 mg");

    expect(resolved[2].ambiguous).toBe(true);
    expect(resolved[2].ambiguityReason).toBe(
      "Text extends across duration column boundary",
    );
  });

  test("returns empty array when requested IDs is empty and source is valid", () => {
    expect(resolveEvidence([], docAEvidence)).toEqual([]);
  });

  test("rejects unknown evidence IDs", () => {
    expect(() =>
      resolveEvidence(["p1-b1", "nonexistent-id"], docAEvidence),
    ).toThrowError(EvidenceResolutionError);

    try {
      resolveEvidence(["nonexistent-id"], docAEvidence);
    } catch (error) {
      expect(error).toBeInstanceOf(EvidenceResolutionError);
      expect((error as EvidenceResolutionError).code).toBe(
        "UNKNOWN_EVIDENCE_ID",
      );
      expect((error as EvidenceResolutionError).evidenceId).toBe(
        "nonexistent-id",
      );
    }
  });

  test("rejects IDs belonging to a different document evidence array", () => {
    expect(() =>
      resolveEvidence([docBEvidence[0].id], docAEvidence),
    ).toThrowError(EvidenceResolutionError);

    try {
      resolveEvidence(["docB-p1-b1"], docAEvidence);
    } catch (error) {
      expect((error as EvidenceResolutionError).code).toBe(
        "UNKNOWN_EVIDENCE_ID",
      );
    }
  });

  test("deduplicates repeated requested IDs while preserving first-seen order", () => {
    const resolved = resolveEvidence(
      ["p2-b1", "p1-b1", "p2-b1", "p1-r2-dosage", "p1-b1"],
      docAEvidence,
    );

    expect(resolved.map((e) => e.id)).toEqual([
      "p2-b1",
      "p1-b1",
      "p1-r2-dosage",
    ]);
  });

  test("rejects duplicate IDs in the source evidence array", () => {
    const duplicatedSource: Evidence[] = [
      makeEvidence({ id: "p1-b1", quote: "First quote" }),
      makeEvidence({ id: "p1-b1", quote: "Conflicting second quote" }),
    ];

    expect(() =>
      resolveEvidence(["p1-b1"], duplicatedSource),
    ).toThrowError(EvidenceResolutionError);

    try {
      resolveEvidence([], duplicatedSource);
    } catch (error) {
      expect(error).toBeInstanceOf(EvidenceResolutionError);
      expect((error as EvidenceResolutionError).code).toBe(
        "DUPLICATE_EVIDENCE_ID",
      );
      expect((error as EvidenceResolutionError).evidenceId).toBe("p1-b1");
    }
  });
});

describe("buildEvidence - Riverside fixture", () => {
  test("generates schema-valid, deterministic evidence preserving exact text, page numbers, and ambiguity", async () => {
    const extraction = await extractPdfText(riversidePdf);
    const sections = detectSections(extraction);
    const medicationTable = extractMedicationTable(sections, extraction);

    const evidenceFirst = buildEvidence({
      extraction,
      sections,
      medicationTable,
    });
    const evidenceSecond = buildEvidence({
      extraction,
      sections,
      medicationTable,
    });

    // Deterministic IDs and records.
    expect(evidenceSecond).toEqual(evidenceFirst);

    // Within shared contract limits and every item passes Zod strict Evidence schema.
    expect(evidenceFirst.length).toBeGreaterThan(0);
    expect(evidenceFirst.length).toBeLessThanOrEqual(MAX_EVIDENCE_ITEMS);
    const totalChars = evidenceFirst.reduce((sum, e) => sum + e.quote.length, 0);
    expect(totalChars).toBeLessThanOrEqual(MAX_TOTAL_EVIDENCE_CHARS);

    for (const item of evidenceFirst) {
      expect(EvidenceSchema.parse(item)).toEqual(item);
    }

    // All medication rows and fields match expected values and preserve rowId/field.
    for (let i = 0; i < expected.medications.length; i++) {
      const exp = expected.medications[i];
      const rowId = `p${exp.page}-r${i + 1}`;
      const rowEvidence = resolveEvidence(
        [
          rowId,
          `${rowId}-name`,
          `${rowId}-dosage`,
          `${rowId}-frequency`,
          `${rowId}-duration`,
        ],
        evidenceFirst,
      );

      expect(rowEvidence[0].rowId).toBe(rowId);
      expect(rowEvidence[0].field).toBeNull();
      expect(rowEvidence[1].quote).toBe(exp.name);
      expect(rowEvidence[1].field).toBe("name");
      expect(rowEvidence[2].quote).toBe(exp.dosage);
      expect(rowEvidence[2].field).toBe("dosage");
      expect(rowEvidence[3].quote).toBe(exp.frequency);
      expect(rowEvidence[3].field).toBe("frequency");
      expect(rowEvidence[4].quote).toBe(exp.duration);
      expect(rowEvidence[4].field).toBe("duration");

      if (exp.ambiguousFields && exp.ambiguousFields.length > 0) {
        expect(rowEvidence[0].ambiguous).toBe(true);
        expect(rowEvidence[3].ambiguous).toBe(true);
        expect(rowEvidence[3].ambiguityReason).toBeTruthy();
        expect(rowEvidence[4].ambiguous).toBe(true);
        expect(rowEvidence[4].ambiguityReason).toBeTruthy();
      } else {
        for (const item of rowEvidence) {
          expect(item.ambiguous).toBe(false);
          expect(item.ambiguityReason).toBeNull();
        }
      }
    }

    // Page 2 Activity and Diet evidence keeps section context and page: 2.
    const activityEvidence = evidenceFirst.filter(
      (e) => e.section === "Activity and Diet",
    );
    expect(activityEvidence.length).toBeGreaterThan(0);
    expect(
      activityEvidence.every((e) => e.page === expected.activityDietPage),
    ).toBe(true);
    expect(
      activityEvidence.some((e) => e.quote.includes("Rest as needed")),
    ).toBe(true);

    // Clipped diagnosis text is preserved verbatim and marked ambiguous, never reconstructed.
    if (expected.clippedDiagnosisHeader) {
      const clipped = evidenceFirst.find((e) =>
        e.quote.includes("Type 2 diabetes (contro"),
      );
      expect(clipped).toBeDefined();
      expect(clipped!.page).toBe(1);
      expect(clipped!.ambiguous).toBe(true);
      expect(clipped!.ambiguityReason).toBeTruthy();
      expect(
        evidenceFirst.some((e) =>
          e.quote.includes("Type 2 diabetes (controlled)"),
        ),
      ).toBe(false);
    }

    // Round-trip resolution through resolveEvidence preserves exact records.
    const allIds = evidenceFirst.map((e) => e.id);
    expect(resolveEvidence(allIds, evidenceFirst)).toEqual(evidenceFirst);
  });

  test("rejects when generated evidence exceeds the 120-item contract limit", () => {
    const manyLines = Array.from({ length: 121 }, (_, idx) => ({
      pageNumber: 1,
      y: 750 - idx * 5,
      x: 56,
      width: 100,
      height: 8,
      fontSize: 8,
      items: [],
      text: `• Instruction item ${idx + 1}`,
    }));

    expect(() =>
      buildEvidence({
        extraction: {
          pageCount: 1,
          totalCharacters: 2000,
          pages: [
            {
              pageNumber: 1,
              width: 612,
              height: 792,
              items: [],
              text: "many bullets",
            },
          ],
        },
        sections: [
          {
            id: "follow-up-instructions",
            kind: "follow_up_instructions",
            title: "Follow-up Instructions",
            rawHeading: "FOLLOW-UP INSTRUCTIONS",
            headingLine: null,
            startPage: 1,
            endPage: 1,
            pages: [1],
            lines: manyLines,
            text: manyLines.map((l) => l.text).join("\n"),
          },
        ],
        medicationTable: { columns: [], rows: [], warnings: [] },
      }),
    ).toThrowError(EvidenceProcessingError);
  });
});
