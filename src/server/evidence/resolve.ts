import type { Evidence } from "../../contracts";
import { EvidenceResolutionError } from "./errors";

/**
 * Resolves citation IDs strictly within the supplied document-scoped `evidence`
 * array.
 *
 * Behavior:
 * - Validates that `evidence` contains no duplicate IDs; throws
 *   `EvidenceResolutionError("DUPLICATE_EVIDENCE_ID")` if any duplicate source
 *   ID is present rather than resolving ambiguously.
 * - Rejects any requested ID not found in `evidence` with
 *   `EvidenceResolutionError("UNKNOWN_EVIDENCE_ID")`.
 * - Preserves the requested ID order.
 * - Deduplicates repeated IDs in `ids` while preserving first-occurrence order
 *   so callers (such as citation drawers) do not receive duplicate records.
 * - Returns original `Evidence` objects with all fields preserved intact.
 */
export function resolveEvidence(
  ids: string[],
  evidence: Evidence[],
): Evidence[] {
  if (!Array.isArray(ids) || !Array.isArray(evidence)) {
    throw new EvidenceResolutionError(
      "INVALID_EVIDENCE",
      "Both ids and evidence must be arrays.",
    );
  }

  const byId = new Map<string, Evidence>();
  for (const item of evidence) {
    if (!item || typeof item.id !== "string" || item.id.length === 0) {
      throw new EvidenceResolutionError(
        "INVALID_EVIDENCE",
        "Source evidence item is missing a valid id.",
      );
    }
    if (byId.has(item.id)) {
      throw new EvidenceResolutionError(
        "DUPLICATE_EVIDENCE_ID",
        `Duplicate evidence ID detected in source evidence: ${item.id}`,
        item.id,
      );
    }
    byId.set(item.id, item);
  }

  const resolved: Evidence[] = [];
  const seenRequested = new Set<string>();

  for (const id of ids) {
    if (typeof id !== "string" || id.length === 0) {
      throw new EvidenceResolutionError(
        "UNKNOWN_EVIDENCE_ID",
        "Requested evidence ID must be a non-empty string.",
        typeof id === "string" ? id : undefined,
      );
    }

    const match = byId.get(id);
    if (!match) {
      throw new EvidenceResolutionError(
        "UNKNOWN_EVIDENCE_ID",
        `Unknown evidence ID for current document: ${id}`,
        id,
      );
    }

    if (!seenRequested.has(id)) {
      seenRequested.add(id);
      resolved.push(match);
    }
  }

  return resolved;
}
