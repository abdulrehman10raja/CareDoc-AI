import { getDocumentProxy } from "unpdf";
import type { PDFDocumentProxy, PDFPageProxy, TextItem } from "unpdf/pdfjs";
import {
  MAX_EXTRACTED_CHARS,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  PdfExtractionError,
  type PdfExtractedPage,
  type PdfExtractionResult,
  type PdfTextItem,
} from "./types";

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"

function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_SIGNATURE.length) {
    return false;
  }
  for (let i = 0; i < PDF_SIGNATURE.length; i++) {
    if (bytes[i] !== PDF_SIGNATURE[i]) {
      return false;
    }
  }
  return true;
}

function isTextItem(item: unknown): item is TextItem {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    typeof (item as { str: unknown }).str === "string" &&
    "transform" in item &&
    Array.isArray((item as { transform: unknown }).transform) &&
    (item as { transform: unknown[] }).transform.length >= 6
  );
}

function finiteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function mapPdfJsError(error: unknown): PdfExtractionError {
  if (error instanceof PdfExtractionError) {
    return error;
  }

  const name =
    typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : "";

  if (name === "PasswordException" || /password/i.test(message)) {
    return new PdfExtractionError(
      "UNSUPPORTED_PDF",
      "Password-protected PDFs are not supported.",
      { cause: error },
    );
  }

  return new PdfExtractionError(
    "CORRUPT_PDF",
    "The PDF file is invalid or could not be parsed.",
    { cause: error },
  );
}

async function releaseDocument(pdf: PDFDocumentProxy): Promise<void> {
  try {
    await pdf.cleanup();
  } catch {
    // Preserve any primary extraction error instead of failing during cleanup.
  }
  try {
    await pdf.loadingTask.destroy();
  } catch {
    // Preserve any primary extraction error instead of failing during destroy.
  }
}

function validatePdfBytes(bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array)) {
    throw new PdfExtractionError(
      "NOT_PDF",
      "PDF input must be a Uint8Array.",
    );
  }
  if (bytes.byteLength === 0) {
    throw new PdfExtractionError("NOT_PDF", "PDF file is empty.");
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfExtractionError(
      "FILE_TOO_LARGE",
      "PDF file exceeds the 3 MB size limit.",
    );
  }
  if (!hasPdfSignature(bytes)) {
    throw new PdfExtractionError(
      "NOT_PDF",
      "File does not begin with a valid PDF header.",
    );
  }
}

/**
 * Extracts text and positional coordinates page by page from raw PDF bytes
 * using the serverless unpdf/PDF.js runtime.
 */
export async function extractPdfText(
  bytes: Uint8Array,
): Promise<PdfExtractionResult> {
  validatePdfBytes(bytes);

  // Copy into a dedicated buffer so PDF.js cannot detach caller-owned memory.
  const pdfCopy = new Uint8Array(bytes);

  let pdf: PDFDocumentProxy;
  try {
    pdf = await getDocumentProxy(pdfCopy, {
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      verbosity: 0,
    });
  } catch (error) {
    throw mapPdfJsError(error);
  }

  try {
    const pageCount = pdf.numPages;
    if (!Number.isInteger(pageCount) || pageCount < 1) {
      throw new PdfExtractionError(
        "CORRUPT_PDF",
        "PDF contains no valid pages.",
      );
    }
    if (pageCount > MAX_PDF_PAGES) {
      throw new PdfExtractionError(
        "DOCUMENT_TOO_COMPLEX",
        "PDF exceeds the 10-page limit.",
      );
    }

    const pages: PdfExtractedPage[] = [];
    let totalCharacters = 0;
    let hasVisibleText = false;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      let page: PDFPageProxy | undefined;
      try {
        page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();

        const items: PdfTextItem[] = [];
        const textParts: string[] = [];

        for (const rawItem of content.items) {
          if (!isTextItem(rawItem)) {
            continue;
          }

          const eolSuffix = rawItem.hasEOL ? "\n" : "";
          const segmentLength = rawItem.str.length + eolSuffix.length;
          totalCharacters += segmentLength;
          if (totalCharacters > MAX_EXTRACTED_CHARS) {
            throw new PdfExtractionError(
              "DOCUMENT_TOO_COMPLEX",
              "Extracted text exceeds the 40,000-character limit.",
            );
          }

          if (segmentLength > 0) {
            textParts.push(rawItem.str + eolSuffix);
          }

          if (!hasVisibleText && /\S/.test(rawItem.str)) {
            hasVisibleText = true;
          }

          // Skip synthetic empty EOL-only items from coordinate items list.
          if (rawItem.str.length === 0) {
            continue;
          }

          const [, , c, d, e, f] = rawItem.transform;
          items.push({
            str: rawItem.str,
            x: finiteOrZero(e),
            y: finiteOrZero(f),
            width: Math.max(0, finiteOrZero(rawItem.width)),
            height: Math.max(0, finiteOrZero(rawItem.height)),
            fontSize: Math.hypot(finiteOrZero(c), finiteOrZero(d)),
            dir: typeof rawItem.dir === "string" ? rawItem.dir : "ltr",
            hasEOL: Boolean(rawItem.hasEOL),
          });
        }

        pages.push({
          pageNumber,
          width: finiteOrZero(viewport.width),
          height: finiteOrZero(viewport.height),
          items,
          text: textParts.join(""),
        });
      } catch (error) {
        throw mapPdfJsError(error);
      } finally {
        try {
          page?.cleanup();
        } catch {
          // Preserve primary error if page cleanup fails.
        }
      }
    }

    if (!hasVisibleText) {
      throw new PdfExtractionError(
        "NO_TEXT",
        "PDF contains no extractable text.",
      );
    }

    return {
      pageCount,
      totalCharacters,
      pages,
    };
  } finally {
    await releaseDocument(pdf);
  }
}
