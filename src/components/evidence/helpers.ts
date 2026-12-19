import type { Evidence } from "../../contracts";

export interface ResolvedDrawerEvidence {
  items: Evidence[];
  missingIds: string[];
}

const FIELD_LABELS: Record<string, string> = {
  name: "Medication Name",
  dosage: "Dosage",
  frequency: "Frequency",
  duration: "Duration",
};

/**
 * Resolves `evidenceIds` strictly against the supplied document-scoped
 * `evidence` array in requested order, deduplicating repeated IDs and
 * recording any missing IDs without fabricating records.
 */
export function resolveDrawerEvidence(
  evidenceIds: readonly string[],
  evidence: readonly Evidence[],
): ResolvedDrawerEvidence {
  const byId = new Map<string, Evidence>();
  for (const item of evidence) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }

  const items: Evidence[] = [];
  const missingIds: string[] = [];
  const seen = new Set<string>();

  for (const id of evidenceIds) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);

    const match = byId.get(id);
    if (match) {
      items.push(match);
    } else {
      missingIds.push(id);
    }
  }

  return { items, missingIds };
}

export function formatEvidenceFieldLabel(field: string | null): string | null {
  if (!field) {
    return null;
  }
  return FIELD_LABELS[field] ?? field;
}
