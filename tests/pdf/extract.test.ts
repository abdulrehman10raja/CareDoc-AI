import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  extractPdfText,
  MAX_EXTRACTED_CHARS,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  PdfExtractionError,
} from "../../src/server/pdf";

interface ExpectedFixture {
  fictional_test_only: boolean;
  sha256: string;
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

/**
 * Builds a minimal, spec-compliant PDF byte buffer in memory for edge-case tests.
 */
function buildSyntheticPdf(pageStreams: string[]): Uint8Array {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  // Object 1: Catalog, Object 2: Pages, Object 3: Font
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(""); // placeholder for /Pages (2 0 obj)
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

function buildEncryptedPdf(): Uint8Array {
  const parts = [
    "%PDF-1.4\n",
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n",
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /O (12345678901234567890123456789012) /U (12345678901234567890123456789012) /P -4 >>\nendobj\n",
  ];
  let body = parts[0];
  const offsets = [0];
  for (let i = 1; i < parts.length; i++) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += parts[i];
  }
  const xrefOffset = Buffer.byteLength(body, "latin1");
  let xref = `xref\n0 5\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body + xref + trailer, "latin1"));
}

describe("extractPdfText - Riverside fixture", () => {
  test("extracts two pages with accurate page numbers, text, and coordinates", async () => {
    const result = await extractPdfText(riversidePdf);

    expect(result.pageCount).toBe(expected.pages);
    expect(result.pages).toHaveLength(2);
    expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(result.totalCharacters).toBeGreaterThan(0);
    expect(result.totalCharacters).toBeLessThanOrEqual(MAX_EXTRACTED_CHARS);

    const page1 = result.pages[0];
    const page2 = result.pages[1];

    expect(page1.width).toBeGreaterThan(0);
    expect(page1.height).toBeGreaterThan(0);
    expect(page2.width).toBeGreaterThan(0);
    expect(page2.height).toBeGreaterThan(0);

    // Every extracted text item preserves finite positional coordinates.
    for (const page of result.pages) {
      expect(page.items.length).toBeGreaterThan(0);
      for (const item of page.items) {
        expect(item.str.length).toBeGreaterThan(0);
        expect(Number.isFinite(item.x)).toBe(true);
        expect(Number.isFinite(item.y)).toBe(true);
        expect(Number.isFinite(item.width)).toBe(true);
        expect(Number.isFinite(item.height)).toBe(true);
        expect(item.width).toBeGreaterThanOrEqual(0);
        expect(item.height).toBeGreaterThanOrEqual(0);
      }
    }

    // Verify expected medications appear on page 1 without reconstructing text.
    for (const med of expected.medications) {
      const targetPage = result.pages[med.page - 1];
      expect(targetPage.text).toContain(med.name);
      expect(targetPage.text).toContain(med.dosage);
      expect(targetPage.text).toContain(med.frequency);
      expect(targetPage.text).toContain(med.duration);
    }

    // Verify follow-up and other care phrases on page 1.
    const page1Lower = page1.text.toLowerCase();
    for (const item of expected.followUps) {
      const keyword = item.split(" ")[0].toLowerCase();
      expect(page1Lower).toContain(keyword);
    }
    expect(page1.text).toContain("Dr. Elena Marsh");
    expect(page1.text).toContain("October 3, 2026");
    for (const care of expected.otherCarePage1) {
      expect(page1Lower).toContain(care.slice(0, 8).toLowerCase());
    }
    expect(page1.text).toContain("Complete the full 7-day course of antibiotics");
    expect(page1.text).toContain("Home blood glucose monitoring twice daily");

    // Verify page 2 activity & diet text is extracted on page 2.
    const activityPage = result.pages[expected.activityDietPage - 1];
    expect(activityPage.text).toContain("Rest as needed");
    expect(activityPage.text).toContain("diabetic diet");

    // Verify clipped diagnosis header is preserved verbatim (never reconstructed).
    if (expected.clippedDiagnosisHeader) {
      expect(page1.text).toContain("Type 2 diabetes (contro");
      expect(page1.text).not.toContain("Type 2 diabetes (controlled)");
    }

    // Verify medication table column header coordinates are ordered left-to-right.
    const headers = ["Medication", "Dosage", "Frequency", "Duration"].map(
      (label) => page1.items.find((item) => item.str === label),
    );
    expect(headers.every(Boolean)).toBe(true);
    const [medH, doseH, freqH, durH] = headers as NonNullable<
      (typeof headers)[number]
    >[];
    expect(medH.y).toBeCloseTo(doseH.y, 1);
    expect(doseH.y).toBeCloseTo(freqH.y, 1);
    expect(freqH.y).toBeCloseTo(durH.y, 1);
    expect(medH.x).toBeLessThan(doseH.x);
    expect(doseH.x).toBeLessThan(freqH.x);
    expect(freqH.x).toBeLessThan(durH.x);

    // Verify last-row item coordinates preserve the physical horizontal overlap.
    const albuterolFreq = page1.items.find(
      (item) =>
        item.str === "Every 4-6 hours as needed for shortness of breath",
    );
    const albuterolDur = page1.items.find(
      (item) => item.str === "As needed" && Math.abs(item.y - (albuterolFreq?.y ?? 0)) < 1,
    );
    expect(albuterolFreq).toBeDefined();
    expect(albuterolDur).toBeDefined();
    expect(albuterolFreq!.x + albuterolFreq!.width).toBeGreaterThan(
      albuterolDur!.x,
    );
  });

  test("does not detach caller Uint8Array across repeated calls", async () => {
    const copy = new Uint8Array(riversidePdf);
    const first = await extractPdfText(copy);
    const second = await extractPdfText(copy);
    expect(copy.byteLength).toBe(riversidePdf.byteLength);
    expect(second).toEqual(first);
  });
});

describe("extractPdfText - validation and limits", () => {
  test("rejects empty file", async () => {
    await expect(extractPdfText(new Uint8Array(0))).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "NOT_PDF",
    } satisfies Partial<PdfExtractionError>);
  });

  test("rejects non-PDF bytes without %PDF- signature", async () => {
    const bytes = new TextEncoder().encode("not a pdf document");
    await expect(extractPdfText(bytes)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "NOT_PDF",
    });
  });

  test("rejects corrupt PDF structure", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.4\ncorrupt-body");
    await expect(extractPdfText(bytes)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "CORRUPT_PDF",
    });
  });

  test("rejects password-protected PDF", async () => {
    const encrypted = buildEncryptedPdf();
    await expect(extractPdfText(encrypted)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "UNSUPPORTED_PDF",
    });
  });

  test("rejects files larger than 3 MB", async () => {
    const oversized = new Uint8Array(MAX_PDF_BYTES + 1);
    oversized.set([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
    await expect(extractPdfText(oversized)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "FILE_TOO_LARGE",
    });
  });

  test("accepts up to 10 pages and rejects 11 pages", async () => {
    const tenPages = buildSyntheticPdf(
      Array.from({ length: MAX_PDF_PAGES }, (_, idx) => `BT /F1 12 Tf 72 720 Td (Page ${idx + 1}) Tj ET`),
    );
    const okResult = await extractPdfText(tenPages);
    expect(okResult.pageCount).toBe(MAX_PDF_PAGES);
    expect(okResult.pages.map((p) => p.pageNumber)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);

    const elevenPages = buildSyntheticPdf(
      Array.from({ length: MAX_PDF_PAGES + 1 }, (_, idx) => `BT /F1 12 Tf 72 720 Td (Page ${idx + 1}) Tj ET`),
    );
    await expect(extractPdfText(elevenPages)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "DOCUMENT_TOO_COMPLEX",
    });
  });

  test("rejects PDF with no extractable text or whitespace-only text", async () => {
    const blankPdf = buildSyntheticPdf(["q 0 0 100 100 re f Q"]);
    await expect(extractPdfText(blankPdf)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "NO_TEXT",
    });

    const whitespaceOnlyPdf = buildSyntheticPdf(["BT /F1 12 Tf 72 720 Td (     ) Tj ET"]);
    await expect(extractPdfText(whitespaceOnlyPdf)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "NO_TEXT",
    });
  });

  test("rejects PDF whose extracted text exceeds 40,000 characters", async () => {
    const chunk = "A".repeat(80);
    const linesPerPage = 70; // 5,600 chars per page, well inside 612x792 MediaBox
    const pageStream = [
      "BT /F1 6 Tf",
      ...Array.from(
        { length: linesPerPage },
        (_, i) => `1 0 0 1 36 ${770 - i * 10} Tm (${chunk}) Tj`,
      ),
      "ET",
    ].join("\n");

    // 8 pages * 5,600 chars = 44,800 chars (> 40,000) while staying under 10 pages and 3 MB.
    const largeTextPdf = buildSyntheticPdf(Array.from({ length: 8 }, () => pageStream));
    await expect(extractPdfText(largeTextPdf)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "DOCUMENT_TOO_COMPLEX",
    });
  });
});
