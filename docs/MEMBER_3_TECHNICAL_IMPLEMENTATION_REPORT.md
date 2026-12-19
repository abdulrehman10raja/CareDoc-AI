# CareDoc-AI — Member 3 Technical Implementation Report

**Role:** Member 3 — PDF Processing, RAG & Evidence Engineer  
**Branch:** `feature/document-rag`  
**Date:** December 18, 2026  

---

## 1. Introduction

CareDoc-AI is a Next.js App Router TypeScript prototype that ingests fictional medical discharge summaries and prescriptions, extracts structured clinical instructions with deterministic verification, and answers user questions with source-linked citations. Document parsing and retrieval remain strictly separated from LLM generation so clinical values, units, and uncertainty flags stay anchored to original PDF excerpts.

Under `ROLE_ASSIGNMENTS_v3_1.md` and Member 1's repository scaffold, Member 3 owns four subsystems on branch `feature/document-rag`:

- **PDF processing (`src/server/pdf/`):** Serverless PDF validation, coordinate text extraction, section detection, and geometry-based medication-table parsing.
- **Evidence processing (`src/server/evidence/`):** Contract-validated `Evidence` generation and document-scoped citation resolution (`resolveEvidence`).
- **Lexical retrieval (`src/server/retrieval/`):** Deterministic BM25/IDF retrieval (`retrieveEvidence`) matching `Parser["retrieveEvidence"]` in `src/server/platform/ports.ts`.
- **Citation UI (`src/components/evidence/`):** Accessible `EvidenceDrawer` React component implementing `EvidenceDrawerProps`.

All modules use TypeScript strict mode and existing dependencies without modifying `src/contracts/`, `src/server/platform/`, or other members' files.

---

## 2. PDF Processing

The PDF pipeline in `src/server/pdf/` transforms raw `Uint8Array` bytes into coordinate-preserving page text, logical sections, and structured medication rows without OCR, disk I/O, or hardcoded fixture data.

### 2.1 Validation and Text Extraction (`src/server/pdf/extract.ts`)

`extractPdfText(bytes: Uint8Array)` enforces platform safety and complexity bounds before and during parsing:

| Constraint | Constant | Limit | Rejection Error Code |
|---|---|---|---|
| Input type / header | `PDF_SIGNATURE` | Non-empty `Uint8Array` starting with `%PDF-` | `NOT_PDF` |
| Maximum file size | `MAX_PDF_BYTES` | 3 MiB (`3,145,728` bytes) | `FILE_TOO_LARGE` |
| Maximum pages | `MAX_PDF_PAGES` | 10 pages (checked before page loop) | `DOCUMENT_TOO_COMPLEX` |
| Maximum extracted text | `MAX_EXTRACTED_CHARS` | 40,000 cumulative characters | `DOCUMENT_TOO_COMPLEX` |
| Extractable text | Visible character check | At least one non-whitespace character | `NO_TEXT` |
| Encrypted / corrupt files | `mapPdfJsError` | `PasswordException` / invalid PDF structure | `UNSUPPORTED_PDF` / `CORRUPT_PDF` |

The extractor copies `bytes` into a new `Uint8Array` so PDF.js cannot detach caller buffers across repeated calls. It loads the document via `unpdf`'s `getDocumentProxy` (`disableFontFace: true`, `useSystemFonts: false`, `enableXfa: false`, `isOffscreenCanvasSupported: false`, `isImageDecoderSupported: false`, `verbosity: 0`), iterates pages sequentially, and captures viewport dimensions alongside each `TextItem`'s exact `str`, `x`, `y`, `width`, `height`, `fontSize`, `dir`, and `hasEOL`. Zero-length EOL-only items are omitted from `page.items` while `hasEOL` newlines are retained in `page.text`. Resources are always released in `finally` blocks (`page.cleanup()`, `await pdf.cleanup()`, `await pdf.loadingTask.destroy()`) without masking primary `PdfExtractionError` faults.

### 2.2 Line Grouping and Section Detection (`src/server/pdf/sections.ts`)

`groupPageLines(page)` clusters `PdfTextItem` records by Y baseline using a font-scaled tolerance (`clamp(refFont * 0.35, 2, 4)` pt), sorting lines top-to-bottom and items left-to-right. Line strings preserve raw characters; a single space is inserted only between non-overlapping items separated by at least `max(1.5, prevFontSize * 0.2)` pt, preventing silent separation of overlapping cells.

`detectSections(extraction)` scans lines across pages for `Hospital Course`, `Discharge Medications`, `Follow-up Instructions`, `Precautions and Warning Signs`, and `Activity and Diet`, while keeping leading metadata under `document_header`. On `fixtures/Riverside_General_Discharge_Summary.pdf`, clipped diagnosis text (`"Resolving pneumonia; Type 2 diabetes (contro"`) is preserved verbatim, and `ACTIVITY AND DIET` carries its section context from page 1 (`y = 73.3`) across the page break to page 2 (`startPage: 1`, `endPage: 2`, `pages: [1, 2]`).

### 2.3 Medication-Table Extraction (`src/server/pdf/medication-table.ts`)

`extractMedicationTable(sections, extraction)` locates column headers (`Medication`, `Dosage`, `Frequency`, `Duration`) inside `discharge_medications` and maps rows geometrically:

- **Column assignment:** Whitespace-only spacer items are excluded from bounding-box geometry so inter-column spacers never cause false overlaps. Content items map to columns by left-alignment (`item.x >= col.x - 12`).
- **Wrapped continuations:** Lines without a `medication` item (within `max(fontSize * 3, 30)` pt vertically) or with only a tight `medication` wrap (`verticalGap <= fontSize * 1.6`) attach to the active row without mixing neighboring rows.
- **Stable row IDs and ambiguity checks:** Rows receive page-scoped IDs (`p1-r1`–`p1-r4`). Lines are checked for column-boundary crossing (`itemMaxRight > nextCol.x - 1.0`), horizontal cell overlap (`itemMaxRight > nextItem.x - 1.0`), unaligned items, and page clipping (`maxRight > page.width`). On `Albuterol inhaler` (`p1-r4`), `frequency` (`x = 301.2`, `width = 189.46`) crosses `duration` (`x = 466.8`) and overlaps `"As needed"`, so both cells are flagged `ambiguous: true` with explicit `ambiguityReason` strings, while `Amoxicillin-clavulanate`, `Metformin`, and `Acetaminophen` remain `ambiguous: false`.

---

## 3. Evidence Processing

The evidence layer (`src/server/evidence/`) bridges PDF layout output and the frozen `Evidence` Zod contract in `src/contracts/index.ts`.

### 3.1 Evidence Generation (`src/server/evidence/build.ts`)

`buildEvidence({ extraction, sections, medicationTable })` emits validated `Evidence` items and enforces all shared contract bounds (`MAX_EVIDENCE_ITEMS = 120`, `MAX_EVIDENCE_QUOTE_CHARS = 2000`, `MAX_TOTAL_EVIDENCE_CHARS = 40_000`, `page` in `1..10`, non-empty unique `id`s):

- **Medication rows:** For each `MedicationTableRow`, `buildMedicationRowEvidence` emits a row summary record (`id: rowId`, `field: null`, `quote: row.rawText`) plus individual cell records (`${rowId}-name`, `${rowId}-dosage`, `${rowId}-frequency`, `${rowId}-duration`). Mapping the PDF `medication` column to contract field `"name"` satisfies `checkSummary()` in `src/server/platform/pipeline.ts`, which requires `norm(evidence.quote) === norm(claim.value)` and matching `rowId` for every `source_matched` medication field. Ambiguity flags and reasons are preserved on both the affected cell records and the parent row record.
- **Prose and header blocks:** Non-medication sections group contiguous non-bullet prose lines within `fontSize * 2.0` vertical spacing into paragraph units, while keeping bulleted lines (`•`, `- `, `* `, numbered items) and `document_header` lines separate. Any block exceeding `750` characters is split on whitespace boundaries with a `100`-character overlap (`pN-bM`).
- **Clipping detection:** `detectLineClipping` checks `item.x + item.width > page.width` for every line. On the Riverside fixture, the page 1 line containing `"Type 2 diabetes (contro"` extends to `x = 612.75` on a `612`-point page and is automatically flagged `ambiguous: true` (`"Text extends beyond page boundary and may be clipped."`) without modifying the quote.

### 3.2 Document-Scoped Citation Resolution (`src/server/evidence/resolve.ts`)

`resolveEvidence(ids: string[], evidence: Evidence[]): Evidence[]` resolves citations strictly inside the supplied document array:

1. Scans `evidence` to build an `id -> Evidence` map, rejecting missing/invalid IDs (`INVALID_EVIDENCE`) and throwing `EvidenceResolutionError("DUPLICATE_EVIDENCE_ID")` if any duplicate source ID exists rather than resolving ambiguously.
2. Resolves each requested ID strictly against that map, throwing `EvidenceResolutionError("UNKNOWN_EVIDENCE_ID")` for unknown or cross-document IDs.
3. Preserves the requested ID order while deduplicating repeated requested IDs on first occurrence so UI citation drawers do not render duplicate cards.
4. Returns original `Evidence` objects untouched.

---

## 4. Retrieval and Ranking

The retrieval module (`src/server/retrieval/`) implements real, deterministic lexical RAG without external vector databases, fake embeddings, or network calls. `retrieveEvidence(items, question, history, options)` matches the `Parser["retrieveEvidence"]` contract in `src/server/platform/ports.ts`.

### 4.1 Tokenization and Safe Normalization (`src/server/retrieval/tokenize.ts`)

- Applies Unicode NFKC normalization and lowercasing (`normalizeText`).
- Tokenizes alphanumeric and decimal values (`/[a-z0-9]+(?:\.[0-9]+)?/g`) so doses, temperatures, and hyphenated drug names (e.g., `500`, `101.5`, `amoxicillin`, `clavulanate`, `follow`, `up`) are preserved.
- Removes common function stopwords while retaining negation words (`no`, `not`, `avoid`, etc.), numbers, and clinical terms.
- Separately tracks generic `QUERY_FRAMING_TERMS` (`advice`, `info`, `information`, `details`, etc.) so framing words do not penalize multi-term coverage, and applies a narrow `SAFE_SYNONYMS` map (`medicine`/`medication`, `dose`/`dosage`, `appointment`/`follow-up`, `warning`/`precaution`, `sugar`/`glucose`).

### 4.2 Scoring, Sufficiency Gating, and Expansion (`src/server/retrieval/retrieve.ts`)

For non-empty inputs, `retrieveEvidence` builds a per-document inverted index and computes smoothed BM25-style IDF weights (`log(1 + (N - df + 0.5) / (df + 0.5))`). Each candidate `Evidence` item is scored using:

- **Quote BM25 score (`k1 = 1.2`, `b = 0.75`):** Weighted `1.0` for original query terms and `0.65` for synonym expansions.
- **Metadata boosts:** `+0.85 * idf` for `section` matches, `+0.6 * idf` for `field` matches, and `+1.6 * idf` when a core query term matches `rowId !== null && field === "name"`.
- **Exact phrase bigrams:** `+1.5` for consecutive specific query-term bigrams in `quote` and `+1.0` in `section`.
- **Follow-up subject resolution:** When `question` uses anaphora (`it`, `this`, `that`, etc.) or is a bare field question (`"What is the dosage?"`), `resolveHistorySubjectTokens` inspects up to the two most recent user turns from the bounded `history` slice (`history.slice(-6)`) and boosts known document entities (`0.6x`, `+0.8x` on medication `name`). Assistant messages are never treated as factual evidence.
- **Deterministic sorting:** Candidates are ranked by `score` descending, non-ambiguous before ambiguous, `page` ascending, and `id` lexicographically.

To prevent false-positive partial matches (such as matching `"blood"` in `"blood glucose"` for `"What is my blood pressure?"`), `isSufficientMatch` enforces multi-term coverage (`>= 60%` or `>= 2` specific terms with `>= 50%` coverage, or a medication/section match when all specific terms exist in the document), otherwise returning `{ items: [], score: 0, sufficient: false }`.

During bounded selection (`maxItems = 6`, `maxContextChars = 12,000`), `selectBoundedEvidence` expands name-matched medication rows to include sibling cells (non-ambiguous first) without crossing into unmatched drug rows. For broad medication queries, row summaries (`field === null`) are prioritized so all four Riverside rows fit within 6 items.

---

## 5. EvidenceDrawer UI

`EvidenceDrawer` (`src/components/evidence/EvidenceDrawer.tsx`) is a `"use client"` component built with React 19, Tailwind CSS v4 utility classes (teal/white clinical palette with amber warning states), and `lucide-react` icons. It implements the normative `EvidenceDrawerProps` contract (`open`, `evidenceIds`, `evidence`, `onClose`) alongside optional `loading`, `error`, `title`, `defaultExpanded`, `expanded`, and `onExpandedChange` props.

To preserve client/server separation, `EvidenceDrawer` uses client-safe helpers in `src/components/evidence/helpers.ts` (`resolveDrawerEvidence`, `formatEvidenceFieldLabel`) rather than server imports:

- **Citation cards:** Displays a `Page N` badge, `section` pill, optional `Row <rowId>` and formatted field label (`Medication Name`, `Dosage`, `Frequency`, `Duration`), and exact `quote` with `whitespace-pre-wrap break-words [overflow-wrap:anywhere]`.
- **Ambiguity distinction:** Marks `ambiguous === true` cards with amber styling (`data-ambiguous="true"`), an `"Ambiguous source"` badge, and a `"Needs review:"` callout showing `ambiguityReason`.
- **States & interactions:** Supports `open === false` (`null`), empty state (`"No source evidence available"`), missing-ID alerts, optional `loading`/`error` banners, drawer collapse/expand (`aria-expanded`), per-record `"Inspect details"` metadata toggle, `Escape`/backdrop close, and focus restoration.

---

## 6. System Workflow

```mermaid
flowchart TD
    U["Upload / Sample PDF Bytes (Uint8Array)"] --> V["extractPdfText(): Size <= 3 MiB, %PDF-, <= 10 pages, <= 40k chars"]
    V --> S["detectSections(): Baseline line grouping & cross-page sections"]
    S --> T["extractMedicationTable(): Header X/Y alignment & overlap checks"]
    T --> E["buildEvidence(): Schema-validated Evidence[] (<= 120 items)"]
    E --> DB["Persisted Document Evidence (M1/M2)"]
    Q["User Chat Question + History"] --> R["retrieveEvidence(): BM25/IDF, row expansion, sufficiency gate (<= 6 items)"]
    DB --> R
    R -->|insufficient| NF["Abstain: not_found"]
    R -->|sufficient| AI["Chat Agent Answer + Cited evidenceIds (M4)"]
    AI --> RES["resolveEvidence() / resolveDrawerEvidence()"]
    DB --> RES
    RES --> UI["EvidenceDrawer: Page, Section, Quote, Ambiguity Status"]
```

---

## 7. Implementation Details

### 7.1 Created Files and Exported Symbols

| File | Primary Exports | Responsibility |
|---|---|---|
| `src/server/pdf/types.ts` | `PdfExtractionError`, `PdfExtractionResult`, `PdfSection`, `MedicationTableRow`, limits | Typed errors, layout/table models, and bounds |
| `src/server/pdf/extract.ts` | `extractPdfText` | Validation, `unpdf` extraction, resource cleanup |
| `src/server/pdf/sections.ts` | `groupPageLines`, `detectSections` | Coordinate line clustering and cross-page sections |
| `src/server/pdf/medication-table.ts` | `extractMedicationTable` | Table column/row association and overlap checks |
| `src/server/pdf/index.ts` | Barrel exports | Public PDF module API |
| `src/server/evidence/errors.ts` | `EvidenceResolutionError`, `EvidenceProcessingError` | Typed resolution/processing error classes |
| `src/server/evidence/resolve.ts` | `resolveEvidence` | Strict document-scoped citation resolution |
| `src/server/evidence/build.ts` | `buildEvidence`, `MAX_EVIDENCE_ITEMS` | PDF-to-`Evidence` conversion & Zod validation |
| `src/server/evidence/index.ts` | Barrel exports | Public evidence module API |
| `src/server/retrieval/tokenize.ts` | `normalizeText`, `tokenize`, `extractContentTokens`, `expandWithSafeSynonyms`, `extractBigrams` | NFKC normalization and safe lexical tokenization |
| `src/server/retrieval/retrieve.ts` | `retrieveEvidence`, `MAX_RETRIEVAL_ITEMS`, `MAX_RETRIEVAL_CONTEXT_CHARS` | IDF/BM25 ranking, history resolution, sufficiency |
| `src/server/retrieval/index.ts` | Barrel exports | Public retrieval module API |
| `src/components/evidence/helpers.ts` | `resolveDrawerEvidence`, `formatEvidenceFieldLabel` | Client-safe citation lookup and formatting |
| `src/components/evidence/EvidenceDrawer.tsx` | `EvidenceDrawer`, `EvidenceDrawerProps` | Accessible citation drawer UI |
| `src/components/evidence/index.ts` | Barrel exports | Public UI component API |

### 7.2 Technology Stack and Key Decisions

- **Stack:** Next.js `16.5.3`, React `19.3.1`, TypeScript `^5` (`strict: true`), `unpdf ^3.1.0`, `zod ^4.6.7`, `tailwindcss 4.3.3`, `lucide-react ^1.94.0`, and `vitest ^5.1.2`.
- **Vitest compatibility without `server-only`:** Matching `src/server/platform/core.ts` and `pipeline.ts`, pure service modules omit `import "server-only"` so Vitest executes them directly in Node; `src/server/platform/runtime.ts` enforces `server-only` at the route boundary.
- **No `platform` coupling:** Typed PDF and evidence error `.code` values mirror `Fault` codes (`NOT_PDF`, `CORRUPT_PDF`, `UNSUPPORTED_PDF`, `FILE_TOO_LARGE`, `DOCUMENT_TOO_COMPLEX`, `NO_TEXT`) for translation in `runtime.ts`.

---

## 8. Testing and Results

Checks were executed after final code edits using Vitest `v5.1.2`, ESLint `v9.39.5`, and `tsc --noEmit`.

| Suite / Check | Command | Scope | Result |
|---|---|---|---|
| PDF extraction & cleanup | `npx vitest run tests/pdf` | `extract.test.ts` (10), `cleanup.test.ts` (2), `sections-and-table.test.ts` (3) | **15 passed** |
| Evidence & drawer | `npx vitest run tests/evidence` | `evidence.test.ts` (8), `evidence-drawer.test.tsx` (10) | **18 passed** |
| Lexical retrieval | `npx vitest run tests/retrieval` | `retrieval.test.ts` (13) | **13 passed** |
| Full project suite | `npm test` | All 8 test files (includes 20 platform/contract tests) | **66 passed (8 files)** |
| ESLint (Member 3 files) | `npx eslint <all 21 Member 3 code/test files>` | 15 `src/` files and 6 `tests/` files | **0 errors, 0 warnings** |
| TypeScript strict check | `npx tsc --noEmit` | Full workspace typecheck | **0 errors in Member 3 files** |

**Known Verification Limitations:**
- `npm run typecheck` (`next typegen && tsc --noEmit`) failed during `next typegen` because Windows Application Control blocked `@next/swc-win32-x64-msvc/next-swc.win32-x64-msvc.node`. Direct `tsc --noEmit` passed across all Member 3 files, leaving only one pre-existing error in `src/app/layout.tsx` (`Cannot find name 'LayoutProps'`, which requires `next typegen`). `next build` was not run for the same reason.
- `jsdom`, `happy-dom`, and `@testing-library/react` are not installed, so `evidence-drawer.test.tsx` verifies rendered markup and controlled/uncontrolled props via `react-dom/server` `renderToStaticMarkup` rather than simulating browser click or `Escape` DOM events.

---

## 9. Challenges and Solutions

- **`unpdf` 3.1.0 API and Buffer Ownership:** `PDFDocumentProxy` in `unpdf` 3.1.0 lacks `pdf.destroy()` and `isEvalSupported`; cleanup uses `pdf.cleanup()` plus `pdf.loadingTask.destroy()`, and `new Uint8Array(bytes)` prevents PDF.js from detaching caller buffers.
- **PDF.js Spacer Tokens and Overlapping Cells:** `getTextContent()` emits synthetic `" "` spacer items (`height: 0`) that mask column gaps. Filtering whitespace-only items during geometry checks isolated true overlaps (e.g., Albuterol `frequency`/`duration`) while keeping spacer separation for prose lines.
- **Blood Pressure vs. Blood Glucose:** Naive matching on `"blood"` would falsely retrieve blood glucose/sugar items for `"What is my blood pressure?"`. Multi-term coverage gating paired with document-frequency checks ensures queries with absent clinical nouns abstain (`sufficient: false`).
- **Follow-Up History Without Cross-Row Leakage:** When `"What is the dosage?"` follows `"Metformin"`, `"dosage"` matches all four rows. Restricting selection to `matchedMedicationRows` when a drug name is anchored prevents unrelated rows from filling remaining context slots.

---

## 10. Integration Status and Conclusion

All Member 3 deliverables on `feature/document-rag`—PDF extraction, section detection, medication-table parsing, schema-validated evidence processing, `resolveEvidence`, deterministic `retrieveEvidence`, and `EvidenceDrawer`—are complete and verified with 46 Member 3 tests (66 total repository tests) and zero lint or TypeScript errors in Member 3 files.

**Remaining Integration Tasks:**
1. **Member 1 (`src/server/platform/runtime.ts`):** Wire `services.parser` to compose `extractPdfText`, `detectSections`, `extractMedicationTable`, `buildEvidence`, and `retrieveEvidence`, translating `PdfExtractionError` / `EvidenceProcessingError` codes into `Fault`.
2. **Member 4 (`src/server/ai/`):** Confirm medication field mapping (`name`, `dosage`, `frequency`, `duration`) and consume `resolveEvidence` / `retrieveEvidence` outputs in verification and chat flows.
3. **Member 6 (`src/app/`, `tests/e2e/`):** Embed `EvidenceDrawer` in the document workspace, apply shared Tailwind tokens once added to `globals.css`, and verify DOM interactions (`Escape`, click, focus) in Playwright E2E and Vercel runtime checks.
