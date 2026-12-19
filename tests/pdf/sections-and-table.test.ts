import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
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

function buildSyntheticPdf(pageStreams: string[]): Uint8Array {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push("");
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  );

  let nextId = 4;
  for (const stream of pageStreams) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjectIds.push(pageId);

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  const kids = pageObjectIds.map((id) => `${id} 0 R`).join(" ");
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageObjectIds.length} >>\nendobj\n`;

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += obj;
  }

  const xrefOffset = Buffer.byteLength(body, "latin1");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body + xref + trailer, "latin1"));
}

describe("detectSections - Riverside fixture", () => {
  test("detects all expected clinical sections and preserves page 2 continuation", async () => {
    const extraction = await extractPdfText(riversidePdf);
    const sections = detectSections(extraction);

    const clinicalTitles = sections
      .filter((s) => s.kind !== "document_header")
      .map((s) => s.title);

    expect(clinicalTitles).toEqual([
      "Hospital Course",
      "Discharge Medications",
      "Follow-up Instructions",
      "Precautions and Warning Signs",
      "Activity and Diet",
    ]);

    const headerSection = sections.find((s) => s.kind === "document_header");
    expect(headerSection).toBeDefined();
    expect(headerSection!.startPage).toBe(1);
    expect(headerSection!.endPage).toBe(1);

    // Clipped diagnosis header must be preserved verbatim without reconstruction.
    if (expected.clippedDiagnosisHeader) {
      expect(headerSection!.text).toContain("Type 2 diabetes (contro");
      expect(headerSection!.text).not.toContain("Type 2 diabetes (controlled)");
    }

    const hospitalCourse = sections.find((s) => s.kind === "hospital_course");
    expect(hospitalCourse).toBeDefined();
    expect(hospitalCourse!.pages).toEqual([1]);
    expect(hospitalCourse!.text).toContain("Community-acquired pneumonia".toLowerCase());

    const followUps = sections.find(
      (s) => s.kind === "follow_up_instructions",
    );
    expect(followUps).toBeDefined();
    expect(followUps!.pages).toEqual([1]);
    expect(followUps!.text).toContain("Dr. Elena Marsh");
    expect(followUps!.text).toContain("October 3, 2026");

    const precautions = sections.find(
      (s) => s.kind === "precautions_and_warning_signs",
    );
    expect(precautions).toBeDefined();
    expect(precautions!.pages).toEqual([1]);
    const bulletLines = precautions!.lines.filter((line) =>
      line.text.trim().startsWith("•"),
    );
    expect(bulletLines).toHaveLength(expected.warningCount);

    // Activity and Diet header is on page 1, and its body continues onto page 2.
    const activityAndDiet = sections.find(
      (s) => s.kind === "activity_and_diet",
    );
    expect(activityAndDiet).toBeDefined();
    expect(activityAndDiet!.rawHeading).toBe("ACTIVITY AND DIET");
    expect(activityAndDiet!.headingLine?.pageNumber).toBe(1);
    expect(activityAndDiet!.startPage).toBe(1);
    expect(activityAndDiet!.endPage).toBe(expected.activityDietPage);
    expect(activityAndDiet!.pages).toEqual([1, 2]);
    expect(
      activityAndDiet!.lines.every(
        (line) =>
          line.pageNumber === 2 &&
          Number.isFinite(line.x) &&
          Number.isFinite(line.y),
      ),
    ).toBe(true);
    expect(activityAndDiet!.text).toContain("Rest as needed");
    expect(activityAndDiet!.text).toContain("diabetic diet");
  });
});

describe("extractMedicationTable - Riverside fixture", () => {
  test("extracts all four rows with stable IDs, exact values, and conservative ambiguity flags", async () => {
    const extraction = await extractPdfText(riversidePdf);
    const sections = detectSections(extraction);
    const table = extractMedicationTable(sections, extraction);

    expect(table.columns.map((c) => c.field)).toEqual([
      "medication",
      "dosage",
      "frequency",
      "duration",
    ]);
    expect(table.rows).toHaveLength(expected.medications.length);
    expect(table.rows.map((r) => r.rowId)).toEqual([
      "p1-r1",
      "p1-r2",
      "p1-r3",
      "p1-r4",
    ]);

    for (let i = 0; i < expected.medications.length; i++) {
      const exp = expected.medications[i];
      const row = table.rows[i];

      expect(row.pageNumber).toBe(exp.page);
      expect(row.pages).toEqual([exp.page]);
      expect(row.cells.medication.text).toBe(exp.name);
      expect(row.cells.dosage.text).toBe(exp.dosage);
      expect(row.cells.frequency.text).toBe(exp.frequency);
      expect(row.cells.duration.text).toBe(exp.duration);

      for (const field of [
        "medication",
        "dosage",
        "frequency",
        "duration",
      ] as const) {
        const cell = row.cells[field];
        expect(cell.bounds).not.toBeNull();
        expect(Number.isFinite(cell.bounds!.x)).toBe(true);
        expect(Number.isFinite(cell.bounds!.y)).toBe(true);
        expect(cell.bounds!.width).toBeGreaterThan(0);
      }

      if (exp.ambiguousFields && exp.ambiguousFields.length > 0) {
        expect(row.ambiguous).toBe(true);
        expect(row.cells.medication.ambiguous).toBe(false);
        expect(row.cells.dosage.ambiguous).toBe(false);
        for (const ambField of exp.ambiguousFields) {
          const cell =
            row.cells[ambField as "frequency" | "duration"];
          expect(cell.ambiguous).toBe(true);
          expect(cell.ambiguityReason).toBeTruthy();
        }
      } else {
        expect(row.ambiguous).toBe(false);
        expect(row.cells.medication.ambiguous).toBe(false);
        expect(row.cells.dosage.ambiguous).toBe(false);
        expect(row.cells.frequency.ambiguous).toBe(false);
        expect(row.cells.duration.ambiguous).toBe(false);
      }
    }

    // No fabricated or reconstructed text in Albuterol row.
    const albuterolRow = table.rows[3];
    expect(albuterolRow.cells.frequency.text).toBe(
      "Every 4-6 hours as needed for shortness of breath",
    );
    expect(albuterolRow.cells.duration.text).toBe("As needed");
  });
});

describe("extractMedicationTable - wrapped rows", () => {
  test("associates wrapped continuation lines with the correct row without mixing neighbors", async () => {
    const stream = [
      "BT",
      "/F1 10 Tf",
      "1 0 0 1 56 720 Tm (DISCHARGE MEDICATIONS) Tj",
      "/F1 8.5 Tf",
      "1 0 0 1 78 690 Tm (Medication) Tj",
      "1 0 0 1 200 690 Tm (Dosage) Tj",
      "1 0 0 1 290 690 Tm (Frequency) Tj",
      "1 0 0 1 470 690 Tm (Duration) Tj",
      // Row 1 with wrapped frequency and wrapped medication name
      "1 0 0 1 78 665 Tm (Cephalexin) Tj",
      "1 0 0 1 200 665 Tm (500 mg) Tj",
      "1 0 0 1 290 665 Tm (Take one capsule by mouth) Tj",
      "1 0 0 1 470 665 Tm (10 days) Tj",
      "1 0 0 1 290 654 Tm (every 6 hours with water) Tj",
      // Row 2 right below Row 1
      "1 0 0 1 78 630 Tm (Lisinopril) Tj",
      "1 0 0 1 200 630 Tm (10 mg) Tj",
      "1 0 0 1 290 630 Tm (Once daily) Tj",
      "1 0 0 1 470 630 Tm (Ongoing) Tj",
      "ET",
    ].join("\n");

    const pdfBytes = buildSyntheticPdf([stream]);
    const extraction = await extractPdfText(pdfBytes);
    const sections = detectSections(extraction);
    const table = extractMedicationTable(sections, extraction);

    expect(table.rows).toHaveLength(2);
    expect(table.rows[0].rowId).toBe("p1-r1");
    expect(table.rows[0].cells.medication.text).toBe("Cephalexin");
    expect(table.rows[0].cells.dosage.text).toBe("500 mg");
    expect(table.rows[0].cells.frequency.text).toBe(
      "Take one capsule by mouth every 6 hours with water",
    );
    expect(table.rows[0].cells.duration.text).toBe("10 days");

    expect(table.rows[1].rowId).toBe("p1-r2");
    expect(table.rows[1].cells.medication.text).toBe("Lisinopril");
    expect(table.rows[1].cells.dosage.text).toBe("10 mg");
    expect(table.rows[1].cells.frequency.text).toBe("Once daily");
    expect(table.rows[1].cells.duration.text).toBe("Ongoing");
  });
});
