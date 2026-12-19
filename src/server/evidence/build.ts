import { Evidence as EvidenceSchema, type Evidence } from "../../contracts";
import type {
  MedicationFieldName,
  MedicationTableExtractionResult,
  MedicationTableRow,
  PdfExtractedPage,
  PdfExtractionResult,
  PdfLine,
  PdfSection,
} from "../pdf";
import { EvidenceProcessingError } from "./errors";

export const MAX_EVIDENCE_ITEMS = 120;
export const MAX_EVIDENCE_QUOTE_CHARS = 2000;
export const MAX_TOTAL_EVIDENCE_CHARS = 40_000;

const TARGET_CHUNK_CHARS = 750;
const CHUNK_OVERLAP_CHARS = 100;
const MAX_AMBIGUITY_REASON_CHARS = 600;
const MAX_SECTION_TITLE_CHARS = 200;

const CONTRACT_MEDICATION_FIELD: Record<
  MedicationFieldName,
  "name" | "dosage" | "frequency" | "duration"
> = {
  medication: "name",
  dosage: "dosage",
  frequency: "frequency",
  duration: "duration",
};

export interface BuildEvidenceInput {
  extraction: PdfExtractionResult;
  sections: PdfSection[];
  medicationTable: MedicationTableExtractionResult;
}

interface ProseBlock {
  pageNumber: number;
  text: string;
  ambiguous: boolean;
  ambiguityReason: string | null;
}

function buildPageMap(
  extraction: PdfExtractionResult,
): Map<number, PdfExtractedPage> {
  const map = new Map<number, PdfExtractedPage>();
  for (const page of extraction.pages) {
    map.set(page.pageNumber, page);
  }
  return map;
}

function detectLineClipping(
  line: PdfLine,
  pageMap: Map<number, PdfExtractedPage>,
): string | null {
  const page = pageMap.get(line.pageNumber);
  if (!page || page.width <= 0) {
    return null;
  }

  for (const item of line.items) {
    if (item.str.trim().length === 0) {
      continue;
    }
    if (item.x + item.width > page.width) {
      return "Text extends beyond page boundary and may be clipped.";
    }
  }
  return null;
}

function isBulletLine(text: string): boolean {
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith("•") ||
    /^[-*]\s+/.test(trimmed) ||
    /^\d+[.)]\s+/.test(trimmed)
  );
}

function clampReason(reason: string | null): string | null {
  if (!reason) {
    return null;
  }
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.length <= MAX_AMBIGUITY_REASON_CHARS
    ? trimmed
    : trimmed.slice(0, MAX_AMBIGUITY_REASON_CHARS);
}

function splitLongText(text: string): string[] {
  if (text.length <= TARGET_CHUNK_CHARS) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    const maxEnd = Math.min(text.length, start + TARGET_CHUNK_CHARS);
    if (maxEnd === text.length) {
      chunks.push(text.slice(start));
      break;
    }

    // Prefer breaking on whitespace so words are not split mid-token.
    let breakAt = text.lastIndexOf(" ", maxEnd);
    if (breakAt <= start + Math.floor(TARGET_CHUNK_CHARS / 2)) {
      breakAt = maxEnd;
    }

    const piece = text.slice(start, breakAt).trimEnd();
    if (piece.length > 0) {
      chunks.push(piece);
    }

    const nextStart = Math.max(start + 1, breakAt - CHUNK_OVERLAP_CHARS);
    const spaceAfterOverlap = text.indexOf(" ", nextStart);
    start =
      spaceAfterOverlap !== -1 && spaceAfterOverlap < breakAt
        ? spaceAfterOverlap + 1
        : nextStart;
  }

  return chunks;
}

function groupLinesIntoBlocks(
  lines: PdfLine[],
  pageMap: Map<number, PdfExtractedPage>,
  preserveIndividualLines: boolean,
): ProseBlock[] {
  const blocks: ProseBlock[] = [];
  let active: {
    pageNumber: number;
    lines: string[];
    lastY: number;
    lastFontSize: number;
    ambiguous: boolean;
    reasons: string[];
  } | null = null;

  const flush = () => {
    if (!active) {
      return;
    }
    const text = active.lines.join(" ").trim();
    if (text.length > 0) {
      blocks.push({
        pageNumber: active.pageNumber,
        text,
        ambiguous: active.ambiguous,
        ambiguityReason: active.reasons.length
          ? clampReason(active.reasons.join("; "))
          : null,
      });
    }
    active = null;
  };

  for (const line of lines) {
    const trimmed = line.text.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const clipReason = detectLineClipping(line, pageMap);
    const bullet = isBulletLine(trimmed);
    const fontSize = Math.max(line.fontSize, 8);

    const canMerge =
      active !== null &&
      !preserveIndividualLines &&
      !bullet &&
      !isBulletLine(active.lines[0]) &&
      active.pageNumber === line.pageNumber &&
      Math.abs(line.fontSize - active.lastFontSize) <= 1.0 &&
      active.lastY - line.y >= 0 &&
      active.lastY - line.y <= fontSize * 2.0 &&
      !active.ambiguous &&
      clipReason === null;

    if (canMerge && active) {
      active.lines.push(trimmed);
      active.lastY = line.y;
    } else {
      flush();
      active = {
        pageNumber: line.pageNumber,
        lines: [trimmed],
        lastY: line.y,
        lastFontSize: line.fontSize,
        ambiguous: clipReason !== null,
        reasons: clipReason ? [clipReason] : [],
      };
    }
  }

  flush();
  return blocks;
}

function buildMedicationRowEvidence(
  row: MedicationTableRow,
  sectionTitle: string,
): Evidence[] {
  const records: Evidence[] = [];
  const rowReasons: string[] = [];

  for (const field of [
    "medication",
    "dosage",
    "frequency",
    "duration",
  ] as const) {
    const cell = row.cells[field];
    if (cell.ambiguous && cell.ambiguityReason) {
      rowReasons.push(`${CONTRACT_MEDICATION_FIELD[field]}: ${cell.ambiguityReason}`);
    }
  }

  if (row.rawText.trim().length > 0) {
    records.push({
      id: row.rowId,
      page: row.pageNumber,
      section: sectionTitle,
      quote: row.rawText,
      rowId: row.rowId,
      field: null,
      ambiguous: row.ambiguous,
      ambiguityReason: row.ambiguous
        ? clampReason(
            rowReasons.join("; ") || "Medication row has ambiguous boundaries.",
          )
        : null,
    });
  }

  for (const pdfField of [
    "medication",
    "dosage",
    "frequency",
    "duration",
  ] as const) {
    const cell = row.cells[pdfField];
    if (cell.text === null || cell.text.trim().length === 0) {
      continue;
    }
    const contractField = CONTRACT_MEDICATION_FIELD[pdfField];
    records.push({
      id: `${row.rowId}-${contractField}`,
      page: cell.pageNumber,
      section: sectionTitle,
      quote: cell.text,
      rowId: row.rowId,
      field: contractField,
      ambiguous: cell.ambiguous,
      ambiguityReason: cell.ambiguous
        ? clampReason(
            cell.ambiguityReason ?? "Medication cell boundaries are ambiguous.",
          )
        : null,
    });
  }

  return records;
}

function validateAndCheckLimits(items: Evidence[]): Evidence[] {
  if (items.length === 0) {
    throw new EvidenceProcessingError(
      "NO_TEXT",
      "No evidence items could be constructed from the extracted PDF.",
    );
  }
  if (items.length > MAX_EVIDENCE_ITEMS) {
    throw new EvidenceProcessingError(
      "DOCUMENT_TOO_COMPLEX",
      `Generated evidence count (${items.length}) exceeds the ${MAX_EVIDENCE_ITEMS}-item limit.`,
    );
  }

  let totalQuoteChars = 0;
  const seenIds = new Set<string>();
  const validated: Evidence[] = [];

  for (const raw of items) {
    if (raw.quote.length > MAX_EVIDENCE_QUOTE_CHARS) {
      throw new EvidenceProcessingError(
        "DOCUMENT_TOO_COMPLEX",
        `Evidence quote for ${raw.id} exceeds ${MAX_EVIDENCE_QUOTE_CHARS} characters.`,
      );
    }

    totalQuoteChars += raw.quote.length;
    if (totalQuoteChars > MAX_TOTAL_EVIDENCE_CHARS) {
      throw new EvidenceProcessingError(
        "DOCUMENT_TOO_COMPLEX",
        `Total evidence text exceeds ${MAX_TOTAL_EVIDENCE_CHARS} characters.`,
      );
    }

    if (seenIds.has(raw.id)) {
      throw new EvidenceProcessingError(
        "INVALID_EVIDENCE",
        `Duplicate generated evidence ID: ${raw.id}`,
      );
    }
    seenIds.add(raw.id);

    const parsed = EvidenceSchema.safeParse(raw);
    if (!parsed.success) {
      throw new EvidenceProcessingError(
        "INVALID_EVIDENCE",
        `Generated evidence ${raw.id} failed contract validation.`,
        { cause: parsed.error },
      );
    }

    validated.push(parsed.data);
  }

  return validated;
}

/**
 * Converts extracted PDF pages, detected sections, and medication-table rows
 * into validated, contract-compliant `Evidence` records without modifying or
 * reconstructing source text.
 */
export function buildEvidence(input: BuildEvidenceInput): Evidence[] {
  const { extraction, sections, medicationTable } = input;
  const pageMap = buildPageMap(extraction);
  const pageBlockCounters = new Map<number, number>();
  const evidence: Evidence[] = [];

  const nextBlockId = (pageNumber: number): string => {
    const next = (pageBlockCounters.get(pageNumber) ?? 0) + 1;
    pageBlockCounters.set(pageNumber, next);
    return `p${pageNumber}-b${next}`;
  };

  for (const section of sections) {
    const sectionTitle =
      section.title.slice(0, MAX_SECTION_TITLE_CHARS) || "Document";

    if (
      section.kind === "discharge_medications" &&
      medicationTable.rows.length > 0
    ) {
      for (const row of medicationTable.rows) {
        evidence.push(...buildMedicationRowEvidence(row, sectionTitle));
      }
      continue;
    }

    const blocks = groupLinesIntoBlocks(
      section.lines,
      pageMap,
      section.kind === "document_header",
    );

    for (const block of blocks) {
      const chunks = splitLongText(block.text);
      for (const chunk of chunks) {
        if (chunk.length === 0) {
          continue;
        }
        evidence.push({
          id: nextBlockId(block.pageNumber),
          page: block.pageNumber,
          section: sectionTitle,
          quote: chunk,
          rowId: null,
          field: null,
          ambiguous: block.ambiguous,
          ambiguityReason: block.ambiguityReason,
        });
      }
    }
  }

  return validateAndCheckLimits(evidence);
}
