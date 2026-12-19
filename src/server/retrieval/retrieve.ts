import type { ChatMessage, Evidence } from "../../contracts";
import {
  expandWithSafeSynonyms,
  extractBigrams,
  extractContentTokens,
  normalizeText,
  QUERY_FRAMING_TERMS,
  tokenize,
} from "./tokenize";

export const MAX_RETRIEVAL_ITEMS = 6;
export const MAX_RETRIEVAL_CONTEXT_CHARS = 12_000;

const ANAPHORIC_REFERENCE_PATTERN =
  /\b(?:it|its|this|that|these|those|they|them|the\s+drug|the\s+medicine|the\s+medication)\b/i;

const BARE_FOLLOWUP_TERMS = new Set([
  "dose",
  "dosage",
  "frequency",
  "duration",
  "often",
  "long",
  "much",
  "side",
  "effects",
]);

export interface RetrievalOptions {
  maxItems?: number;
  maxContextChars?: number;
}

export interface RetrievalResult {
  items: Evidence[];
  score: number;
  sufficient: boolean;
}

interface IndexedEvidence {
  item: Evidence;
  quoteTokens: string[];
  quoteTermFreq: Map<string, number>;
  sectionTokens: Set<string>;
  fieldTokens: Set<string>;
  normalizedQuote: string;
  normalizedSection: string;
}

interface ScoredCandidate {
  indexed: IndexedEvidence;
  score: number;
  matchedCoreCount: number;
  matchedHistoryCount: number;
  matchedSpecificCount: number;
  matchedSectionCount: number;
  matchedMedicationName: boolean;
}

function buildIndex(items: readonly Evidence[]): {
  entries: IndexedEvidence[];
  idf: Map<string, number>;
  avgDocLen: number;
} {
  const entries: IndexedEvidence[] = [];
  const docFreq = new Map<string, number>();
  let totalLen = 0;

  for (const item of items) {
    const quoteTokens = tokenize(item.quote);
    const sectionTokens = new Set(extractContentTokens(item.section));
    const fieldTokens = new Set(
      item.field ? extractContentTokens(item.field) : [],
    );

    const quoteTermFreq = new Map<string, number>();
    for (const token of quoteTokens) {
      quoteTermFreq.set(token, (quoteTermFreq.get(token) ?? 0) + 1);
    }

    const docTerms = new Set<string>([
      ...quoteTermFreq.keys(),
      ...sectionTokens,
      ...fieldTokens,
    ]);
    for (const term of docTerms) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }

    totalLen += quoteTokens.length;
    entries.push({
      item,
      quoteTokens,
      quoteTermFreq,
      sectionTokens,
      fieldTokens,
      normalizedQuote: normalizeText(item.quote),
      normalizedSection: normalizeText(item.section),
    });
  }

  const docCount = entries.length;
  const idf = new Map<string, number>();
  for (const [term, df] of docFreq) {
    // Smoothed BM25-style IDF so unique/rare terms carry higher weight.
    idf.set(term, Math.log(1 + (docCount - df + 0.5) / (df + 0.5)));
  }

  return {
    entries,
    idf,
    avgDocLen: docCount > 0 ? totalLen / docCount : 1,
  };
}

/**
 * Resolves bounded user-turn context ONLY when the current question uses an
 * anaphoric reference (e.g., "it") or asks a bare follow-up field question.
 * Assistant messages are never treated as factual evidence.
 */
function resolveHistorySubjectTokens(
  question: string,
  currentContentTokens: readonly string[],
  history: readonly ChatMessage[],
  knownDocTerms: ReadonlySet<string>,
): string[] {
  if (history.length === 0 || currentContentTokens.length === 0) {
    return [];
  }

  const hasAnaphora = ANAPHORIC_REFERENCE_PATTERN.test(question);
  const isBareFieldFollowUp =
    currentContentTokens.length <= 3 &&
    currentContentTokens.every((t) => BARE_FOLLOWUP_TERMS.has(t));

  if (!hasAnaphora && !isBareFieldFollowUp) {
    return [];
  }

  const recentUsers = history
    .slice(-6)
    .filter((msg) => msg.role === "user")
    .slice(-2);

  const resolved: string[] = [];
  for (const msg of recentUsers) {
    for (const token of extractContentTokens(msg.text)) {
      if (
        knownDocTerms.has(token) &&
        !QUERY_FRAMING_TERMS.has(token) &&
        !BARE_FOLLOWUP_TERMS.has(token) &&
        !currentContentTokens.includes(token)
      ) {
        resolved.push(token);
      }
    }
  }
  return [...new Set(resolved)];
}

function scoreEntry(
  indexed: IndexedEvidence,
  coreTerms: readonly string[],
  specificTerms: readonly string[],
  expandedTerms: readonly string[],
  historyTerms: readonly string[],
  bigrams: readonly string[],
  idf: ReadonlyMap<string, number>,
  avgDocLen: number,
): ScoredCandidate {
  const k1 = 1.2;
  const b = 0.75;
  const docLen = Math.max(1, indexed.quoteTokens.length);
  const normLen = 1 - b + b * (docLen / Math.max(1, avgDocLen));

  const coreSet = new Set(coreTerms);
  const specificSet = new Set(specificTerms);
  let score = 0;
  let matchedCoreCount = 0;
  let matchedHistoryCount = 0;
  let matchedSpecificCount = 0;
  let matchedSectionCount = 0;
  let matchedMedicationName = false;

  for (const term of expandedTerms) {
    const termIdf = idf.get(term) ?? 0;
    if (termIdf <= 0) {
      continue;
    }

    const isCore = coreSet.has(term);
    const isSpecific = specificSet.has(term);
    const termWeight = isCore ? 1.0 : 0.65;

    const tf = indexed.quoteTermFreq.get(term) ?? 0;
    const inSection = indexed.sectionTokens.has(term);
    const inField = indexed.fieldTokens.has(term);

    if (tf > 0) {
      const bm25 = (tf * (k1 + 1)) / (tf + k1 * normLen);
      score += termIdf * bm25 * termWeight;
    }

    if (inSection) {
      score += termIdf * 0.85 * termWeight;
      if (isCore) {
        matchedSectionCount++;
      }
    }

    if (inField) {
      score += termIdf * 0.6 * termWeight;
    }

    if (
      indexed.item.rowId !== null &&
      indexed.item.field === "name" &&
      tf > 0 &&
      isCore
    ) {
      // Exact medication-name matches strongly anchor the row.
      score += termIdf * 1.6;
      matchedMedicationName = true;
    }

    if (tf > 0 || inSection || inField) {
      if (isCore) {
        matchedCoreCount++;
      }
      if (isSpecific) {
        matchedSpecificCount++;
      }
    }
  }

  // Lower-weighted boost from follow-up subject tokens resolved from prior user turns.
  for (const term of historyTerms) {
    const termIdf = idf.get(term) ?? 0;
    if (termIdf <= 0) {
      continue;
    }
    const tf = indexed.quoteTermFreq.get(term) ?? 0;
    const inSection = indexed.sectionTokens.has(term);
    if (tf > 0 || inSection) {
      matchedHistoryCount++;
    }
    if (tf > 0) {
      score += termIdf * 0.6;
      if (indexed.item.rowId !== null && indexed.item.field === "name") {
        score += termIdf * 0.8;
        matchedMedicationName = true;
      }
    }
  }

  // Exact bigram phrase bonus in quote or section (never spans across unrelated records).
  for (const phrase of bigrams) {
    if (indexed.normalizedQuote.includes(phrase)) {
      score += 1.5;
    }
    if (indexed.normalizedSection.includes(phrase)) {
      score += 1.0;
    }
  }

  // Prefer concise, exact medication-name/field cells over generic full-row blobs on ties.
  if (score > 0 && indexed.item.rowId !== null && indexed.item.field !== null) {
    score += 0.05;
  }

  // Slight preference for non-ambiguous evidence when lexical relevance is otherwise tied.
  if (score > 0 && !indexed.item.ambiguous) {
    score += 0.02;
  }

  return {
    indexed,
    score,
    matchedCoreCount,
    matchedHistoryCount,
    matchedSpecificCount,
    matchedSectionCount,
    matchedMedicationName,
  };
}

function compareCandidates(a: ScoredCandidate, b: ScoredCandidate): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  if (a.indexed.item.ambiguous !== b.indexed.item.ambiguous) {
    return Number(a.indexed.item.ambiguous) - Number(b.indexed.item.ambiguous);
  }
  if (a.indexed.item.page !== b.indexed.item.page) {
    return a.indexed.item.page - b.indexed.item.page;
  }
  return a.indexed.item.id.localeCompare(b.indexed.item.id);
}

function isSufficientMatch(
  ranked: readonly ScoredCandidate[],
  specificTerms: readonly string[],
  coreTerms: readonly string[],
  historyTerms: readonly string[],
  idf: ReadonlyMap<string, number>,
): boolean {
  if (ranked.length === 0) {
    return false;
  }

  const best = ranked[0];
  if (best.score <= 0) {
    return false;
  }

  // Require direct query match unless a follow-up subject from bounded user
  // history anchored the top candidate and a query term matched in ranked items.
  const hasCoreMatch = ranked.some((c) => c.matchedCoreCount > 0);
  if (best.matchedCoreCount === 0) {
    if (
      historyTerms.length === 0 ||
      best.matchedHistoryCount === 0 ||
      !hasCoreMatch
    ) {
      return false;
    }
  }

  const effectiveTerms = specificTerms.length > 0 ? specificTerms : coreTerms;
  const termCount = effectiveTerms.length;
  if (termCount <= 1) {
    return best.score >= 0.4;
  }

  // For multi-term clinical queries (e.g. "blood pressure" vs "blood glucose"),
  // require either >= 60% term coverage on the top evidence unit (or >= 2 matched terms)
  // OR a section/medication-name match where missing terms are not absent clinical nouns.
  const coverage = best.matchedSpecificCount / termCount;
  if (best.matchedSpecificCount >= 2 && coverage >= 0.5) {
    return true;
  }
  if (coverage >= 0.6) {
    return true;
  }

  const missingTermsPresentInDoc = effectiveTerms.filter((t) =>
    idf.has(t),
  ).length;
  if (
    (best.matchedMedicationName || best.matchedSectionCount > 0) &&
    missingTermsPresentInDoc === effectiveTerms.length
  ) {
    return true;
  }

  // Check if combined top candidates cover all specific terms within the same row/section
  // (e.g. "Metformin dosage" across p1-r2-name + p1-r2-dosage).
  const topRowId = best.indexed.item.rowId;
  if (topRowId !== null) {
    const rowMatchedTerms = new Set<string>();
    for (const candidate of ranked) {
      if (candidate.indexed.item.rowId !== topRowId || candidate.score <= 0) {
        continue;
      }
      for (const term of effectiveTerms) {
        if (
          candidate.indexed.quoteTermFreq.has(term) ||
          candidate.indexed.sectionTokens.has(term) ||
          candidate.indexed.fieldTokens.has(term)
        ) {
          rowMatchedTerms.add(term);
        }
      }
    }
    if (rowMatchedTerms.size / termCount >= 0.6) {
      return true;
    }
  }

  return false;
}

function selectBoundedEvidence(
  ranked: readonly ScoredCandidate[],
  allEntries: readonly IndexedEvidence[],
  maxItems: number,
  maxContextChars: number,
): Evidence[] {
  const selected: Evidence[] = [];
  const selectedIds = new Set<string>();
  let usedChars = 0;

  const tryAdd = (item: Evidence): boolean => {
    if (selected.length >= maxItems || selectedIds.has(item.id)) {
      return false;
    }
    if (usedChars + item.quote.length > maxContextChars) {
      return false;
    }
    selected.push(item);
    selectedIds.add(item.id);
    usedChars += item.quote.length;
    return true;
  };

  // Detect whether any specific medication row matched strongly vs a generic
  // section-level query (e.g. "What are my discharge medications?").
  const matchedMedicationRows = new Set(
    ranked
      .filter((c) => c.matchedMedicationName && c.indexed.item.rowId !== null)
      .map((c) => c.indexed.item.rowId!),
  );
  const matchedSpecificRow = matchedMedicationRows.size > 0;
  const topScore = ranked[0].score;
  const minScoreFloor = topScore * 0.25;

  // For generic medication-section queries with no specific drug match, prioritize
  // row-level summaries (field === null) first so multiple medications fit inside 6 items.
  const orderedForSelection = matchedSpecificRow
    ? ranked
    : [...ranked].sort((a, b) => {
        const aIsRowSummary =
          a.indexed.item.rowId !== null && a.indexed.item.field === null;
        const bIsRowSummary =
          b.indexed.item.rowId !== null && b.indexed.item.field === null;
        if (aIsRowSummary !== bIsRowSummary) {
          return Number(bIsRowSummary) - Number(aIsRowSummary);
        }
        return compareCandidates(a, b);
      });

  for (const candidate of orderedForSelection) {
    if (selected.length >= maxItems) {
      break;
    }
    if (candidate.score <= 0 || candidate.score < minScoreFloor) {
      continue;
    }

    const item = candidate.indexed.item;
    // Never cross into an unmatched medication row when a specific drug matched.
    if (
      matchedSpecificRow &&
      item.rowId !== null &&
      !matchedMedicationRows.has(item.rowId)
    ) {
      continue;
    }

    tryAdd(item);

    // Same-row expansion: when a specific medication row is matched, include
    // its sibling cells and row context without crossing into another medication row.
    if (
      matchedSpecificRow &&
      item.rowId !== null &&
      candidate.matchedMedicationName
    ) {
      const siblings = allEntries
        .map((e) => e.item)
        .filter((e) => e.rowId === item.rowId && e.id !== item.id)
        .sort((a, b) => {
          // Prefer non-ambiguous fields first, then individual fields before row blob.
          if (a.ambiguous !== b.ambiguous) {
            return Number(a.ambiguous) - Number(b.ambiguous);
          }
          const aHasField = a.field !== null;
          const bHasField = b.field !== null;
          if (aHasField !== bHasField) {
            return Number(bHasField) - Number(aHasField);
          }
          return a.id.localeCompare(b.id);
        });

      for (const sibling of siblings) {
        if (!tryAdd(sibling)) {
          break;
        }
      }
    }
  }

  return selected;
}

/**
 * Performs deterministic, document-scoped lexical retrieval (IDF/BM25-style
 * term overlap, phrase bonuses, section/medication boosts, same-row medication
 * expansion, and conservative abstention when support is insufficient).
 *
 * Compatible with `Parser["retrieveEvidence"]` in `src/server/platform/ports.ts`.
 */
export function retrieveEvidence(
  items: Evidence[],
  question: string,
  history: ChatMessage[] = [],
  options: RetrievalOptions = {},
): RetrievalResult {
  const maxItems = Math.min(
    MAX_RETRIEVAL_ITEMS,
    Math.max(1, options.maxItems ?? MAX_RETRIEVAL_ITEMS),
  );
  const maxContextChars = Math.min(
    MAX_RETRIEVAL_CONTEXT_CHARS,
    Math.max(1, options.maxContextChars ?? MAX_RETRIEVAL_CONTEXT_CHARS),
  );

  if (!Array.isArray(items) || items.length === 0) {
    return { items: [], score: 0, sufficient: false };
  }

  const trimmedQuestion =
    typeof question === "string" ? question.trim() : "";
  if (trimmedQuestion.length === 0) {
    return { items: [], score: 0, sufficient: false };
  }

  const coreTerms = [...new Set(extractContentTokens(trimmedQuestion))];
  if (coreTerms.length === 0) {
    return { items: [], score: 0, sufficient: false };
  }

  const { entries, idf, avgDocLen } = buildIndex(items);
  const knownDocTerms = new Set(idf.keys());

  const historyTerms = resolveHistorySubjectTokens(
    trimmedQuestion,
    coreTerms,
    Array.isArray(history) ? history : [],
    knownDocTerms,
  );

  const specificTerms = coreTerms.filter(
    (term) => !QUERY_FRAMING_TERMS.has(term),
  );
  const expandedTerms = expandWithSafeSynonyms(coreTerms);
  const bigrams = extractBigrams(
    specificTerms.length >= 2 ? specificTerms : coreTerms,
  );

  const scored = entries
    .map((entry) =>
      scoreEntry(
        entry,
        coreTerms,
        specificTerms,
        expandedTerms,
        historyTerms,
        bigrams,
        idf,
        avgDocLen,
      ),
    )
    .filter((candidate) => candidate.score > 0)
    .sort(compareCandidates);

  if (
    !isSufficientMatch(
      scored,
      specificTerms,
      coreTerms,
      historyTerms,
      idf,
    )
  ) {
    return { items: [], score: 0, sufficient: false };
  }

  const selected = selectBoundedEvidence(
    scored,
    entries,
    maxItems,
    maxContextChars,
  );

  if (selected.length === 0) {
    return { items: [], score: 0, sufficient: false };
  }

  return {
    items: selected,
    score: Math.round(scored[0].score * 1000) / 1000,
    sufficient: true,
  };
}
