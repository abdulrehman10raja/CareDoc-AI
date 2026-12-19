const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "what",
  "when",
  "where",
  "who",
  "which",
  "whom",
  "whose",
  "how",
  "why",
  "my",
  "me",
  "i",
  "you",
  "your",
  "it",
  "its",
  "this",
  "that",
  "these",
  "those",
  "they",
  "them",
  "their",
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "by",
  "from",
  "about",
  "as",
  "or",
  "and",
  "can",
  "could",
  "should",
  "would",
  "will",
  "shall",
  "may",
  "might",
  "please",
  "tell",
  "say",
  "says",
  "said",
  "show",
  "give",
  "find",
  "document",
  "report",
  "summary",
  "pdf",
  "file",
  "have",
  "has",
  "had",
  "if",
  "any",
  "there",
  "here",
  "some",
]);

/**
 * Generic question-framing nouns that should not block sufficiency when all
 * specific clinical/domain terms in the query already matched.
 */
export const QUERY_FRAMING_TERMS = new Set([
  "advice",
  "info",
  "information",
  "detail",
  "details",
  "status",
  "mention",
  "mentioned",
  "state",
  "stated",
]);

/**
 * Narrow, non-speculative lexical synonyms allowed for query expansion.
 * Never infers diagnoses, doses, or unrelated medical concepts.
 */
const SAFE_SYNONYMS: Record<string, readonly string[]> = {
  medicine: ["medication", "medications"],
  medicines: ["medication", "medications"],
  medication: ["medicine", "medications"],
  medications: ["medicine", "medication"],
  dose: ["dosage"],
  dosage: ["dose"],
  appointment: ["follow", "up", "visit"],
  appointments: ["follow", "up", "visit"],
  followup: ["follow", "up"],
  visit: ["follow", "up", "appointment"],
  precaution: ["precautions", "warning", "signs"],
  precautions: ["precaution", "warning", "signs"],
  warning: ["warnings", "precautions"],
  warnings: ["warning", "precautions"],
  sugar: ["glucose"],
  glucose: ["sugar"],
  dietary: ["diet"],
};

export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * Tokenizes normalized text into alphanumeric/decimal terms while preserving
 * negation tokens, numbers, and units.
 */
export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  const matches = normalized.match(/[a-z0-9]+(?:\.[0-9]+)?/g);
  return matches ?? [];
}

/**
 * Extracts meaningful query terms after removing function stopwords while
 * keeping negation words, numbers, and clinical/medical tokens.
 */
export function extractContentTokens(text: string): string[] {
  const tokens = tokenize(text);
  return tokens.filter((token) => !STOPWORDS.has(token));
}

/**
 * Expands content tokens with safe, tightly scoped query synonyms without
 * altering the original query token list used for coverage gating.
 */
export function expandWithSafeSynonyms(tokens: readonly string[]): string[] {
  const expanded = new Set<string>(tokens);
  for (const token of tokens) {
    const synonyms = SAFE_SYNONYMS[token];
    if (synonyms) {
      for (const synonym of synonyms) {
        expanded.add(synonym);
      }
    }
  }
  return [...expanded];
}

/**
 * Extracts adjacent two-token phrases for exact phrase bonus scoring.
 */
export function extractBigrams(tokens: readonly string[]): string[] {
  const bigrams: string[] = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.push(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return bigrams;
}
