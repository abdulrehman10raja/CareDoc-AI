import type {
  PdfExtractedPage,
  PdfExtractionResult,
  PdfLine,
  PdfSection,
  PdfSectionKind,
  PdfTextItem,
} from "./types";

interface KnownSectionSpec {
  kind: PdfSectionKind;
  id: string;
  title: string;
  patterns: RegExp[];
}

const KNOWN_SECTIONS: readonly KnownSectionSpec[] = [
  {
    kind: "hospital_course",
    id: "hospital-course",
    title: "Hospital Course",
    patterns: [/^hospital\s+course:?$/i],
  },
  {
    kind: "discharge_medications",
    id: "discharge-medications",
    title: "Discharge Medications",
    patterns: [
      /^discharge\s+medications:?$/i,
      /^medications(?:\s+on\s+discharge)?:?$/i,
    ],
  },
  {
    kind: "follow_up_instructions",
    id: "follow-up-instructions",
    title: "Follow-up Instructions",
    patterns: [
      /^follow[\s-]+up\s+instructions:?$/i,
      /^follow[\s-]+up:?$/i,
    ],
  },
  {
    kind: "precautions_and_warning_signs",
    id: "precautions-and-warning-signs",
    title: "Precautions and Warning Signs",
    patterns: [
      /^precautions\s+and\s+warning\s+signs:?$/i,
      /^warning\s+signs(?:\s+and\s+precautions)?:?$/i,
      /^precautions:?$/i,
    ],
  },
  {
    kind: "activity_and_diet",
    id: "activity-and-diet",
    title: "Activity and Diet",
    patterns: [/^activity\s+and\s+diet:?$/i, /^diet\s+and\s+activity:?$/i],
  },
];

function joinLineItemsText(items: PdfTextItem[]): string {
  let result = "";
  let prevRight: number | null = null;
  let prevFontSize = 0;

  for (const item of items) {
    if (item.str.length === 0) {
      continue;
    }

    if (
      prevRight !== null &&
      result.length > 0 &&
      !/\s$/.test(result) &&
      !/^\s/.test(item.str)
    ) {
      const spaceThreshold = Math.max(1.5, prevFontSize * 0.2);
      if (item.x - prevRight >= spaceThreshold) {
        result += " ";
      }
    }

    result += item.str;
    prevRight = item.x + item.width;
    if (item.fontSize > 0) {
      prevFontSize = item.fontSize;
    }
  }

  return result;
}

function createLine(pageNumber: number, items: PdfTextItem[]): PdfLine {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const nonSpace = sorted.filter((item) => item.str.trim().length > 0);
  const geometryItems = nonSpace.length > 0 ? nonSpace : sorted;

  const minX = Math.min(...geometryItems.map((item) => item.x));
  const maxX = Math.max(...geometryItems.map((item) => item.x + item.width));
  const avgY =
    geometryItems.reduce((sum, item) => sum + item.y, 0) / geometryItems.length;
  const maxHeight = Math.max(...geometryItems.map((item) => item.height));
  const maxFontSize = Math.max(...geometryItems.map((item) => item.fontSize));

  return {
    pageNumber,
    y: avgY,
    x: minX,
    width: Math.max(0, maxX - minX),
    height: maxHeight,
    fontSize: maxFontSize,
    items: sorted,
    text: joinLineItemsText(sorted),
  };
}

/**
 * Groups extracted PDF text items on a page into baseline-aligned lines
 * sorted top-to-bottom, with items inside each line sorted left-to-right.
 */
export function groupPageLines(page: PdfExtractedPage): PdfLine[] {
  const items = page.items.filter((item) => item.str.length > 0);
  if (items.length === 0) {
    return [];
  }

  const ordered = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const clusters: { anchorY: number; fontSize: number; items: PdfTextItem[] }[] =
    [];

  for (const item of ordered) {
    const itemFont = item.fontSize > 0 ? item.fontSize : 10;
    const match = clusters.find((cluster) => {
      const refFont = Math.max(cluster.fontSize, itemFont);
      const tolerance = Math.min(4, Math.max(2, refFont * 0.35));
      return Math.abs(item.y - cluster.anchorY) <= tolerance;
    });

    if (match) {
      match.items.push(item);
      if (item.fontSize > match.fontSize) {
        match.fontSize = item.fontSize;
      }
    } else {
      clusters.push({
        anchorY: item.y,
        fontSize: itemFont,
        items: [item],
      });
    }
  }

  return clusters
    .map((cluster) => createLine(page.pageNumber, cluster.items))
    .filter((line) => line.text.trim().length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
}

function matchSectionHeader(
  line: PdfLine,
): { kind: PdfSectionKind; id: string; title: string } | null {
  const normalized = line.text.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > 80) {
    return null;
  }

  for (const spec of KNOWN_SECTIONS) {
    if (spec.patterns.some((pattern) => pattern.test(normalized))) {
      return {
        kind: spec.kind,
        id: spec.id,
        title: spec.title,
      };
    }
  }

  return null;
}

function createSection(
  id: string,
  kind: PdfSectionKind,
  title: string,
  rawHeading: string | null,
  headingLine: PdfLine | null,
  startPage: number,
): PdfSection {
  return {
    id,
    kind,
    title,
    rawHeading,
    headingLine,
    startPage,
    endPage: startPage,
    pages: [startPage],
    lines: [],
    text: "",
  };
}

function appendLineToSection(section: PdfSection, line: PdfLine): void {
  section.lines.push(line);
  if (!section.pages.includes(line.pageNumber)) {
    section.pages.push(line.pageNumber);
  }
  section.endPage = Math.max(section.endPage, line.pageNumber);
}

/**
 * Detects document sections across extracted pages while preserving page numbers,
 * original text/coordinates, and section context across page breaks.
 */
export function detectSections(extraction: PdfExtractionResult): PdfSection[] {
  const sections: PdfSection[] = [];
  let current: PdfSection | null = null;

  for (const page of extraction.pages) {
    const lines = groupPageLines(page);

    for (const line of lines) {
      const header = matchSectionHeader(line);
      if (header) {
        current = createSection(
          header.id,
          header.kind,
          header.title,
          line.text.trim(),
          line,
          line.pageNumber,
        );
        sections.push(current);
        continue;
      }

      if (!current) {
        current = createSection(
          "document-header",
          "document_header",
          "Document Header",
          null,
          null,
          line.pageNumber,
        );
        sections.push(current);
      }

      appendLineToSection(current, line);
    }
  }

  return sections.map((section) => ({
    ...section,
    text: section.lines.map((line) => line.text).join("\n"),
  }));
}
