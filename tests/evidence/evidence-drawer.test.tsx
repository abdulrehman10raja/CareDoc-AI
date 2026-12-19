import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { Evidence } from "../../src/contracts";
import {
  EvidenceDrawer,
  formatEvidenceFieldLabel,
  resolveDrawerEvidence,
} from "../../src/components/evidence";

const sampleEvidence: Evidence[] = [
  {
    id: "p1-r2-name",
    page: 1,
    section: "Discharge Medications",
    quote: "Metformin",
    rowId: "p1-r2",
    field: "name",
    ambiguous: false,
    ambiguityReason: null,
  },
  {
    id: "p1-r2-dosage",
    page: 1,
    section: "Discharge Medications",
    quote: "500 mg",
    rowId: "p1-r2",
    field: "dosage",
    ambiguous: false,
    ambiguityReason: null,
  },
  {
    id: "p1-r4-frequency",
    page: 1,
    section: "Discharge Medications",
    quote: "Every 4-6 hours as needed for shortness of breath",
    rowId: "p1-r4",
    field: "frequency",
    ambiguous: true,
    ambiguityReason: "Text extends across duration column boundary",
  },
  {
    id: "p2-b1",
    page: 2,
    section: "Activity and Diet",
    quote:
      "Rest as needed; gradually resume normal activity over the next 1-2 weeks as tolerated.",
    rowId: null,
    field: null,
    ambiguous: false,
    ambiguityReason: null,
  },
];

describe("EvidenceDrawer helpers", () => {
  test("resolveDrawerEvidence preserves order, deduplicates, and reports missing IDs", () => {
    const result = resolveDrawerEvidence(
      ["p2-b1", "p1-r2-dosage", "p2-b1", "foreign-id"],
      sampleEvidence,
    );

    expect(result.items.map((i) => i.id)).toEqual(["p2-b1", "p1-r2-dosage"]);
    expect(result.missingIds).toEqual(["foreign-id"]);
  });

  test("formatEvidenceFieldLabel formats medication fields cleanly", () => {
    expect(formatEvidenceFieldLabel("name")).toBe("Medication Name");
    expect(formatEvidenceFieldLabel("dosage")).toBe("Dosage");
    expect(formatEvidenceFieldLabel("frequency")).toBe("Frequency");
    expect(formatEvidenceFieldLabel("duration")).toBe("Duration");
    expect(formatEvidenceFieldLabel(null)).toBeNull();
  });
});

describe("EvidenceDrawer component", () => {
  test("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={false}
        evidenceIds={["p1-r2-name"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toBe("");
  });

  test("renders multiple evidence records with page numbers, sections, and medication metadata", () => {
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-r2-name", "p1-r2-dosage", "p2-b1"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("3 citations from uploaded document");
    expect(html).toContain("Page 1");
    expect(html).toContain("Page 2");
    expect(html).toContain("Discharge Medications");
    expect(html).toContain("Activity and Diet");
    expect(html).toContain("Row p1-r2");
    expect(html).toContain("Medication Name");
    expect(html).toContain("Dosage");
    expect(html).toContain("Metformin");
    expect(html).toContain("500 mg");
    expect(html).toContain(
      "Rest as needed; gradually resume normal activity over the next 1-2 weeks as tolerated.",
    );
    expect(html).toContain("Source excerpt");
  });

  test("distinguishes ambiguous evidence and displays ambiguity reason", () => {
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-r2-dosage", "p1-r4-frequency"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain("1 flagged ambiguous");
    expect(html).toContain('data-ambiguous="true"');
    expect(html).toContain('data-ambiguous="false"');
    expect(html).toContain("Ambiguous source");
    expect(html).toContain("Needs review:");
    expect(html).toContain("Text extends across duration column boundary");
    expect(html).toContain(
      "Every 4-6 hours as needed for shortness of breath",
    );
  });

  test("renders empty state when no evidence IDs are provided", () => {
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={[]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain("0 citations from uploaded document");
    expect(html).toContain("No source evidence available");
    expect(html).not.toContain("Metformin");
  });

  test("reports missing citation IDs without fabricating evidence", () => {
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["other-doc-id"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain("1 referenced citation could not be resolved");
    expect(html).toContain("other-doc-id");
    expect(html).toContain("No source evidence available");
  });

  test("renders long quotations with wrapping classes without truncating original text", () => {
    const longQuote = "Patient instructed to monitor blood glucose daily. ".repeat(
      35,
    ).trim();
    const longEvidence: Evidence[] = [
      {
        id: "p1-b99",
        page: 1,
        section: "Follow-up Instructions",
        quote: longQuote,
        rowId: null,
        field: null,
        ambiguous: false,
        ambiguityReason: null,
      },
    ];

    const html = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-b99"]}
        evidence={longEvidence}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain(longQuote);
    expect(html).toContain("whitespace-pre-wrap");
    expect(html).toContain("break-words");
    expect(html).toContain("[overflow-wrap:anywhere]");
  });

  test("supports collapsed and expanded drawer states", () => {
    const collapsedHtml = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-r2-name"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
        expanded={false}
      />,
    );

    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain("Expand");
    expect(collapsedHtml).toContain("Drawer collapsed.");
    expect(collapsedHtml).not.toContain('aria-label="Evidence citations"');

    const expandedHtml = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-r2-name"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
        expanded={true}
      />,
    );

    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain("Collapse");
    expect(expandedHtml).toContain('aria-label="Evidence citations"');
    expect(expandedHtml).toContain("Metformin");
  });

  test("renders loading and error states when supplied", () => {
    const loadingHtml = renderToStaticMarkup(
      <EvidenceDrawer
        open={true}
        evidenceIds={["p1-r2-name"]}
        evidence={sampleEvidence}
        onClose={vi.fn()}
        loading={true}
        error="Unable to load evidence."
      />,
    );

    expect(loadingHtml).toContain("Loading source evidence...");
    expect(loadingHtml).toContain("Retrieving source quotations...");
    expect(loadingHtml).toContain("Unable to load evidence.");
  });
});
