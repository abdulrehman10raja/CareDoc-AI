export const MAX_PDF_BYTES = 3 * 1024 * 1024; // 3 MiB
export const MAX_PDF_PAGES = 10;
export const MAX_EXTRACTED_CHARS = 40_000;

export type PdfExtractionErrorCode =
  | "NOT_PDF"
  | "CORRUPT_PDF"
  | "UNSUPPORTED_PDF"
  | "FILE_TOO_LARGE"
  | "DOCUMENT_TOO_COMPLEX"
  | "NO_TEXT";

/**
 * Typed error raised when PDF validation or text extraction fails.
 * Messages intentionally avoid including raw document contents.
 */
export class PdfExtractionError extends Error {
  readonly code: PdfExtractionErrorCode;

  constructor(
    code: PdfExtractionErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PdfExtractionError";
    this.code = code;
  }
}

export interface PdfBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfTextItem {
  /** Exact raw text string extracted from the PDF without modification. */
  str: string;
  /** X coordinate in PDF user space (origin: bottom-left). */
  x: number;
  /** Y coordinate in PDF user space (origin: bottom-left). */
  y: number;
  /** Item width in PDF coordinate space. */
  width: number;
  /** Item height in PDF coordinate space. */
  height: number;
  /** Font size derived from the PDF text transformation matrix. */
  fontSize: number;
  /** Writing direction reported by PDF.js (e.g. "ltr", "rtl", "ttb"). */
  dir: string;
  /** Whether PDF.js marked an end-of-line after this item. */
  hasEOL: boolean;
}

export interface PdfExtractedPage {
  /** 1-based page number. */
  pageNumber: number;
  /** Unscaled page width in PDF points. */
  width: number;
  /** Unscaled page height in PDF points. */
  height: number;
  /** Extracted text items with positional coordinates in stream order. */
  items: PdfTextItem[];
  /** Exact page text joined directly from extracted items and PDF.js EOL markers. */
  text: string;
}

export interface PdfExtractionResult {
  pageCount: number;
  totalCharacters: number;
  pages: PdfExtractedPage[];
}

export interface PdfLine {
  pageNumber: number;
  y: number;
  x: number;
  width: number;
  height: number;
  fontSize: number;
  items: PdfTextItem[];
  text: string;
}

export type PdfSectionKind =
  | "document_header"
  | "hospital_course"
  | "discharge_medications"
  | "follow_up_instructions"
  | "precautions_and_warning_signs"
  | "activity_and_diet"
  | "other";

export interface PdfSection {
  /** Stable slug identifier for the section. */
  id: string;
  kind: PdfSectionKind;
  /** Normalized display title for the detected section. */
  title: string;
  /** Exact heading text from the PDF, or null for implicit leading content. */
  rawHeading: string | null;
  /** Heading line with coordinates when an explicit heading was matched. */
  headingLine: PdfLine | null;
  startPage: number;
  endPage: number;
  pages: number[];
  lines: PdfLine[];
  /** Raw section body text preserved directly from extracted lines. */
  text: string;
}

export type MedicationFieldName =
  | "medication"
  | "dosage"
  | "frequency"
  | "duration";

export interface MedicationTableColumn {
  field: MedicationFieldName;
  headerText: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MedicationTableCell {
  field: MedicationFieldName;
  /** Exact extracted cell text (null if no content appeared in this column). */
  text: string | null;
  pageNumber: number;
  bounds: PdfBoundingBox | null;
  items: PdfTextItem[];
  ambiguous: boolean;
  ambiguityReason: string | null;
}

export interface MedicationTableRow {
  /** Stable row identifier scoped by starting page (e.g. "p1-r1"). */
  rowId: string;
  pageNumber: number;
  pages: number[];
  y: number;
  rawText: string;
  cells: Record<MedicationFieldName, MedicationTableCell>;
  ambiguous: boolean;
}

export interface MedicationTableExtractionResult {
  columns: MedicationTableColumn[];
  rows: MedicationTableRow[];
  warnings: string[];
}
