export type EvidenceErrorCode =
  | "UNKNOWN_EVIDENCE_ID"
  | "DUPLICATE_EVIDENCE_ID"
  | "INVALID_EVIDENCE"
  | "NO_TEXT"
  | "DOCUMENT_TOO_COMPLEX";

/**
 * Error thrown when resolving evidence IDs within a document fails
 * (e.g., unknown IDs, cross-document IDs, or duplicate source IDs).
 */
export class EvidenceResolutionError extends Error {
  readonly code: Extract<
    EvidenceErrorCode,
    "UNKNOWN_EVIDENCE_ID" | "DUPLICATE_EVIDENCE_ID" | "INVALID_EVIDENCE"
  >;
  readonly evidenceId?: string;

  constructor(
    code: Extract<
      EvidenceErrorCode,
      "UNKNOWN_EVIDENCE_ID" | "DUPLICATE_EVIDENCE_ID" | "INVALID_EVIDENCE"
    >,
    message: string,
    evidenceId?: string,
  ) {
    super(message);
    this.name = "EvidenceResolutionError";
    this.code = code;
    this.evidenceId = evidenceId;
  }
}

/**
 * Error thrown when converting parsed PDF sections/tables into Evidence records
 * violates shared contract constraints.
 */
export class EvidenceProcessingError extends Error {
  readonly code: Extract<
    EvidenceErrorCode,
    "INVALID_EVIDENCE" | "NO_TEXT" | "DOCUMENT_TOO_COMPLEX"
  >;

  constructor(
    code: Extract<
      EvidenceErrorCode,
      "INVALID_EVIDENCE" | "NO_TEXT" | "DOCUMENT_TOO_COMPLEX"
    >,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "EvidenceProcessingError";
    this.code = code;
  }
}
