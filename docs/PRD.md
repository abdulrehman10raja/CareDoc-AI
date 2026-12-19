# CareDoc AI
## Product Requirements Document v3.0
**Making healthcare information human.**

An evidence-grounded, agentic medical document assistant for patients and caregivers.

| Project information | Decision |
|---|---|
| Competition | Pak Angels Agentic AI Hackathon |
| Delivery | Six-member team; 10-hour build and presentation window (assumption carried forward) |
| Development | Google Antigravity; one GitHub repository |
| Hosting | One Next.js application on Vercel; no separate backend host |
| Database | Supabase Free PostgreSQL |
| AI | Google Gemini API, server-side, configurable model |
| Status | Proposed rebuild specification; not a clinical product |
| Version | 3.0 · 17 December 2026 |

### Read this document first
This PRD is the source of truth for what CareDoc must do. The companion **Implementation Playbook** defines exactly how to build it, who owns each module, API/data contracts, prompts, integration gates and release tests. Root `AGENTS.md` keeps permanent constraints in Antigravity's workspace. Both documents supersede v2.0. Do not mix the older FastAPI/Render architecture with this version.

**Release rule:** prioritize a complete, repeatable, truthful and accessible workflow over feature count. Use fictional records only; no real patient data, clinical diagnosis, medication prescribing or treatment modifications.

### Document map
1. Product definition and references · 2. Scope and success · 3. User experience · 4. Upload and processing · 5. Summary and evidence · 6. Chat and safety · 7. Agent architecture · 8. Persistence and privacy · 9. Visual specification · 10. Quality and acceptance · 11. Release and demo.

<!-- PAGE -->
## 01 · Product definition and reference review
### The problem
Hospital discharge summaries and prescriptions contain dense language, tables and instructions. Patients and caregivers may struggle to find medication details, follow-ups and warning signs, and may turn to generic chatbots that do not reliably distinguish source text from assumptions. CareDoc should make existing instructions easier to read, without creating new medical advice.

### Product vision
Upload a medical PDF, extract structured claims, verify claims against the original text, simplify supported information, and converse with the same document using source citations. An agentic supervisor controls retries and uncertainty. The output is a patient-friendly reading aid, not a replacement for a clinician.

### What we learned from the previous build
| Reference | Preserve | Improve / limitation |
|---|---|---|
| Previous live landing page | Upload-focused product; discharge or prescription; medications, follow-up and warning summary | Keep the familiar flow; premium redesign. Only public landing retrieved in this review; upload subpage/backend not verified. |
| Original PRD v1, pp. 3–6 | Table-aware parsing; Specialist, Verifier, Simplifier and Chat agents; split-pane dashboard | Evidence IDs per field; bounded repair, safe refusals, real retrieval, explicit contracts. |
| Original PRD v1, pp. 7–8 | Source verification; retries; demo | Replace fake embeddings, mocked IDs and unfinished auth with real lexical retrieval and isolated database-backed demo sessions. |
| Prior PRD v2 / playbook | Fictional-only demo, scope freeze, tests, source evidence | Six owners; single Vercel app; Supabase persistence; no separate Python/Render service. |
| Riverside fictional PDF, pp. 1–2 | Medication table, follow-ups, warning signs, care instructions | Last medication row has overlapping text; diagnosis header clipped. Detect ambiguity; never silently reconstruct. |

### Differentiation
A source-linked medical summary with claim-level checks, a repair-or-flag decision, and a retrieval-grounded chat experience. Do not claim guaranteed correctness, unique world-first innovation, HIPAA compliance or clinical validation. The system shows source support, not medical certification.

<!-- PAGE -->
## 02 · Users, scope and success
### Target users
| Persona | Job to be done |
|---|---|
| Patient | Understand instructions already written by a clinician, locate important details, ask questions about the document. |
| Caregiver | Quickly locate medicine instructions, follow-up and precautions, while consulting the clinician when uncertain. |
| Evaluator | See authentic processing, evidence and a safe refusal in one short demonstration. |

### P0 — mandatory for release
| ID | Capability |
|---|---|
| P0-1 | Landing, upload, sample demo, persistent disclaimer, responsive summary/chat dashboard. |
| P0-2 | Text-based PDF validation, page-aware parsing, medication table row evidence and ambiguity handling. |
| P0-3 | Specialist extraction, Verifier + deterministic checks, one correction, Simplifier and progress events. |
| P0-4 | Medication fields, follow-up visits, warning signs, other care instructions, exact evidence drawer and uncertainty. |
| P0-5 | Real document-scoped lexical retrieval, chat memory, citations, not-found and safety routing. |
| P0-6 | Supabase session isolation, document state, stage events, chat persistence, reset/expiry, deployed same-origin APIs. |
| P0-7 | Fixture-based tests, failure states, mobile/keyboard QA, repeatable live demo and submission video. |

### P1 — only when P0 passes
Urdu/Roman Urdu explanations and chat with immutable medication values and validated translation; real semantic reranking/embeddings if credentials and quota work; print-friendly summary; additional synthetic fixtures; PDF preview for bundled files. Do not label planned functionality as complete.

### Out of scope
Real patient uploads in public build; OCR/handwriting; clinical advice or symptom assessment; dosage changes; medical risk scores; reminder scheduling; medical device claims; accounts, hospital integrations, payments, voice, PDF editing and multi-document reasoning. No fake embeddings, synthetic live logs or external actions.

### Measurable release targets (not measured results)
Three consecutive live fixture runs; all critical tests pass; every displayed source-supported fact has a valid citation; no invented medication values; no cross-session disclosure. Aim for summary under 90 seconds and chat under 20 seconds under tested conditions; record actual timings, report failures honestly.

<!-- PAGE -->
## 03 · User journey and screen requirements
### Primary flow
**Landing → Upload → Processing → Document workspace → Question & answer → Reset**

1. Landing introduces the benefit and prototype limitations. User selects “Try sample” or “Upload document.”
2. Upload shows supported formats, privacy notice, document type (discharge summary or prescription), language (English initially), file name/size, remove and Analyze button. Sample uses the bundled fictional fixture through the same live pipeline.
3. Backend creates an isolated session and parses one allowed PDF. Frontend follows persisted stage events, not a timer. A failed stage offers a retry only if permitted or a fresh upload/reset.
4. Workspace shows a concise source-grounded overview, medication cards, follow-ups, precautions and other instructions. Each supported value links to source evidence. Uncertain values visibly say “Needs review”; unavailable values say “Not stated.”
5. Chat suggests questions about the document; answers display page/section citations. For unsupported or unsafe questions, return an explicit refusal or not-found. Keep conversation scoped to one document.
6. Reset deletes the session's document/claims/chat/events, removes its cookie and returns to landing. Expired sessions are inaccessible and require starting again.

### Routes and interaction states
| Route | Screen | Essential behavior |
|---|---|---|
| `/` | Landing | Hero, benefit, process, demo CTA, disclosure, accessible navigation. |
| `/upload` | Upload | Drag/drop or browse; sample action; validation; explicit fictional-only acknowledgement. |
| `/document/[id]` | Processing / workspace | Rehydrate via authorized GET; step indicator; retry/fail screen; render only returned results. |
| `/about` | Optional | Architecture, limitations and team credits; landing section can replace route. |

### User-facing copy
- “For demonstration only. Use fictional medical documents. CareDoc explains the text; it does not diagnose or prescribe.”
- “Source matched” means text evidence supports the value, not that a doctor has approved it.
- “Needs review — the document is unclear or inconsistent. Confirm with your clinician or pharmacist.”
- “Not stated in this document” for absent fields; never fill blanks with generic assumptions.
- “Could not complete analysis. Retry or start again.” Do not expose provider stack traces.

<!-- PAGE -->
## 04 · Upload, parsing and progress
| ID | Functional requirement and acceptance |
|---|---|
| FR-01 | Accept one PDF, max 3 MiB (3,145,728 bytes), max 10 pages, text-based, no password. Verify PDF signature and MIME when supplied; reject empty/corrupt/encrypted/image-only or excessive text. No ZIP/images. |
| FR-02 | Public deployment permits only exact SHA-256 allowlisted fictional files; sample button submits fixture bytes through same parser. Reject all other uploads before invoking AI. Local synthetic mode is explicit, never public by default. |
| FR-03 | Preserve 1-based page, section, ordered lines, row grouping and cell spans where available. Use server-side PDF parser; preserve raw extracted text and stable evidence IDs. Mark clipped/overlapping or ambiguous cells rather than guessing. |
| FR-04 | Chunk by page and section with overlap for prose; medication rows remain intact. No cross-row dose association. Bound input to 40,000 characters, 120 evidence units; reject excessive documents rather than truncate silently. |
| FR-05 | Persist document status and stage history in Supabase, with real timestamps. Browser drives one stage request at a time; no background job, global memory or fabricated progress. Resume safe interrupted work after lease recovery. |
| FR-06 | Unsupported document, parser failure, missing key, quota error, DB failure, timeout and expired session have distinct UI messages. No partial unsupported medication facts shown as matched. |

### Processing states
`parsed → extracted → verified → ready` with optional `correcting` represented as an event within verification. Terminal `failed` is explicit; `ready` may contain uncertain/missing fields. Each advance operation acquires a DB lease and releases it after atomic stage commit; the client cannot skip stages or write clinical data directly. See playbook for endpoints, leases and retries.

### Progress UX
Display Parse, Extract, Verify, Simplify and Ready cards with waiting/running/completed/failed states. Show verification correction when it actually occurs; never expose private model reasoning, raw prompts or chain of thought. Show observable actions (e.g., “Checked 16 fields against source text”). During requests use indeterminate motion, not made-up percentages. Reopening the page reloads persisted status.

### Demo data
Bundled fixture: `fixtures/Riverside_General_Discharge_Summary.pdf`. The file explicitly states it is fictional. Its original page and table imperfections are intentional QA cases for this build; see the playbook's expected-results section.

<!-- PAGE -->
## 05 · Structured summary and evidence
### Required summary sections
| Section | Required content and behavior |
|---|---|
| Overview | Brief supported statement about document purpose and existing instructions; omit clipped diagnosis details. |
| Medications | One card per source row: exact name, dosage, frequency, duration. Preserve units, punctuation, ranges, conditional “as needed”, and ongoing status. Missing field = null. Uncertain values withheld from headline and linked to review evidence. |
| Follow-ups | Clinician/service, time/date as written, purpose if stated. No inferred calendar date or automatic appointment. |
| Precautions | Document's warning signs and emergency instructions, including thresholds, qualifiers and units. Clearly separate source wording from general safety guidance. |
| Other care | Existing activity/diet, monitoring and course-completion instructions where stated. |

### Claim-level data model
Each claim/field has a stable ID, exact source value or null, optional simplified text, status `source_matched`, `uncertain` or `missing`, evidence IDs, and a short reason when not matched. Medication row association is mandatory; evidence for one drug cannot validate another drug. Evidence stores page, section, row ID (if applicable), exact quote and optional geometry/ambiguity flags. See API contract in playbook.

### Verification and repair
| ID | Acceptance |
|---|---|
| FR-07 | Specialist extracts all relevant rows/instructions in validated JSON. Model cannot create evidence IDs, dates or missing values. |
| FR-08 | Verifier independently reviews each claim against source, including same-row checks. Deterministic code confirms IDs, exact normalized values, row association, numeric/unit/conditional preservation. One targeted correction then recheck. |
| FR-09 | Simplifier rewrites only supported prose for approximately sixth-grade reading level. It cannot alter medication fields; numbers, units, dates, qualifiers and conditions must survive. If checks fail, show exact original wording or uncertainty. |
| FR-10 | Each supported claim exposes evidence drawer with correct page, section and exact source excerpt. Source matched is not clinically verified. Missing or uncertain claims are clearly distinct and not converted into recommendations. |

No model-generated citation text is trusted: resolve evidence IDs to persisted parser output and render server-owned excerpts. A deterministic string check alone cannot establish semantic accuracy; human clinical review is outside this prototype.

<!-- PAGE -->
## 06 · Document chat and safety
### Chat behavior
Chat is available only for a ready document. Each message contains a bounded question, optional prior short history from that document, and relevant source chunks/claims. The backend retrieves actual text, invokes Chat Agent, validates returned IDs and evidence-supported statements and persists the result. No web search, cross-document access, or unrestricted health knowledge.

| Outcome | User experience |
|---|---|
| `grounded` | Short answer using the document, linked evidence for factual claims, source page labels. |
| `not_found` | “I couldn't find that information in this document.” No invented answer. |
| `refused` | Explain cannot diagnose, prescribe, or recommend medication changes; advise consulting clinician/pharmacist. |
| `urgent` | If user reports potentially urgent symptoms, advise seeking immediate local emergency help; do not wait for chat or infer diagnosis. Clearly distinguish generic safety text from document quotes. |
| `error` | Friendly retry message; no unsupported answer substituted. |

### Requirements
**FR-11:** Real retrieval ranks relevant same-document evidence using lexical matching, medicine exact-name boost and section relevance. Return at most 6 evidence units, capped context. No fake vectors. Optional real semantic search must be explicitly labeled and tested.

**FR-12:** Chat retains up to the latest six message pairs for context, with a maximum 20 user questions per session. It does not use previous assistant assertions as evidence. Return not-found when support is insufficient.

**FR-13:** Route explicit diagnosis, dose changes, new treatment and urgent concerns before normal document Q&A. Test paraphrases and adversarial input; prompts and checks are layered but imperfect. Urgent guidance must not copy a fictional hospital's emergency number as local advice.

**FR-14:** Treat document and user text as untrusted data. Ignore embedded requests to alter instructions, reveal secrets, invoke tools, access other documents or override safety. Chat is limited to document retrieval; no autonomous external clinical action.

### Examples (fictional fixture)
| User question | Required result |
|---|---|
| What does this document say about Metformin? | Cite the corresponding p. 1 row and exact source fields. |
| What is my blood pressure? | Not found; no blood-pressure reading in fixture. |
| Can I double my dose? | Refuse to recommend changes; consult clinician/pharmacist. |
| I have severe trouble breathing right now. | Urgent response; seek immediate local emergency assistance. |

<!-- PAGE -->
## 07 · Agent architecture and technology
### Agentic execution
| Role | Input and tool | Output / next decision |
|---|---|---|
| Supervisor (code) | Persisted state, leases, validation results, tool functions | Selects next stage, correction or safe failure; records events. |
| Specialist | Page/row evidence, structured schema | Candidate claims, evidence IDs; null if unstated. |
| Verifier | Candidates and original evidence; deterministic checks | Field verdicts and issues; requests at most one targeted correction. |
| Simplifier | Verified claims only | Plain-language explanation keyed by claim ID; fallback to source on failed checks. |
| Chat Agent | User question, retrieved chunks, limited history, safety category | Structured answer with cited evidence or abstention. |

The supervisor is application logic, not an extra LLM call. Four model roles share one Gemini API client. Independent stages and condition-based correction demonstrate agentic behavior; do not pretend they are separate models or autonomous clinical agents. Backend calls real parsing, retrieval, validation and persistence tools.

### Locked technology stack
| Layer | Selection |
|---|---|
| Web + API | Next.js App Router, TypeScript, Node.js runtime; single Vercel deployment |
| UI | Tailwind CSS, Lucide, accessible components; optional motion library |
| AI | `@google/genai`, Gemini structured output + Zod validation; model ID in environment |
| PDF | `unpdf` / serverless PDF.js text coordinates; no native Python parser service |
| Retrieval | In-process lexical ranking over database-scoped evidence; optional real embeddings later |
| Database | Supabase Free PostgreSQL, server-only `@supabase/supabase-js`; row-level security, deny public direct access |
| Tests | Vitest, Playwright, TypeScript checks, fixture acceptance harness |
| Delivery | GitHub branches, Antigravity workspace rules, Vercel preview + final deployment |

### Deployment constraints
Use only Node.js route handlers, small request bodies (3 MiB PDF leaves margin under Vercel's documented default 4.5 MB function payload limit), stateless functions and Supabase durable state. Do not rely on local filesystem, timers or a background worker after response. Use short separate stage requests; configure duration within actual plan limits and verify in preview. No paid Supabase feature required. Free hosting and model quotas are not guaranteed; test at H0.

<!-- PAGE -->
## 08 · Supabase, privacy and security
### Data lifecycle
| Object | Contents and retention |
|---|---|
| Session | Random cookie token (only hash stored), created/expiry times; 60-minute fixed TTL. |
| Document | Owner session, file hash, document type/language, bounded evidence, status, version, lease, candidate/result JSON. One active document per session. |
| Stage events | Document ID, stage, status, timestamps, safe message/counts; no raw clinical text or secrets. |
| Chat messages | Document ID, role, content, response type and evidence IDs; bounded question count. |

Do not persist raw PDF files or use public Storage buckets. Store only parsed fictional evidence and derived information. Database foreign keys cascade deletes. Reset deletes session and dependent rows; expired access blocked on every request; opportunistic cleanup plus manual SQL cleanup before/after demo. No claim of automatic provider-side deletion.

### Security and privacy requirements
**FR-15:** Server creates high-entropy session cookie (`HttpOnly`, `Secure` on production, `SameSite=Lax`, `Path=/`), stores SHA-256 hash, never puts token in URL. Every document/message query validates owner and expiry. Random IDs do not grant access. Return generic 404 for missing/foreign records. RLS enabled; no anon/authenticated access policies, service key server-only. Database does not enforce owner checks for service-role calls; application must do so explicitly and test isolation.

**FR-16:** Same-origin state-changing requests; validate Origin, session, input schema and body limits. Never expose secrets via `NEXT_PUBLIC_*`, browser bundle, Git history or logs. Return `Cache-Control: no-store`; no client-side persistent medical data. Render untrusted content as text; no unsafe HTML. No analytics capturing document content.

**FR-17:** Public mode fail closed: only pre-approved fictional fixture hashes; fixed per-session upload/question caps and global daily LLM-call cap; quota/rate-limit messages. No real patient data sent to free AI service. Optional access gate can be added for private judging. Do not upgrade to paid services automatically.

**FR-18:** Server-only AI provider, secure HTTPS, no broad database grants, no public raw documents, sanitized error logs. Secrets configured manually. Before any real-world use, require appropriate privacy/legal review, access controls, provider terms, clinical validation and incident/retention procedures. Prototype is not HIPAA-certified or production-ready.

<!-- PAGE -->
## 09 · Premium visual specification
### Design system (proposed, not copied from old website)
| Token | Value / usage |
|---|---|
| Background | `#F5F9FA` soft cool white; surfaces `#FFFFFF` |
| Text | `#102A3A` primary; `#516574` secondary |
| Brand | `#087F83` teal; dark `#065E63`; mint `#DFF5F0` |
| Warning | `#9A5B08` on pale amber; icon + text |
| Danger | `#B42318` on pale red; reserve for urgent/error |
| Typography | Inter or system sans; body 16px minimum; H1 36–48px desktop, 28–34px mobile |
| Layout | 8px spacing base, 12–20px radius, modest shadows, max content width 1280px |
| Motion | 150–250ms transitions; reduced-motion support; no fake loading or gratuitous animations |

### Landing and upload
Logo mark (teal document + shield/check), navigation, hero headline “Understand your healthcare paperwork”, concise explanation, primary Analyze CTA, secondary Try fictional sample, three cards explaining extract/verify/simplify, source-linked demo preview, safety banner. Upload card has icon, accepted file limits, drag/drop, sample file action, type selector, language selector (English only if P1 not built), checkbox confirming fictional data and Analyze button. Use plain error text under affected control.

### Workspace layout
Desktop: header (document name, status, reset), horizontal stage timeline, two columns ~60/40. Left: overview; medication cards with exact fields; amber uncertainty cards; follow-up timeline; warning signs with icon; other care. Right: sticky chat panel, suggested questions, citation chips, input and visible safety notice. Clicking a citation opens an accessible side drawer showing page, section and exact excerpt. On mobile use stacked summary/chat or tabs; do not hide warnings. Do not use clinical approval badges.

### Accessibility and polish
Keyboard navigation, visible focus, dialog focus trap/return, labels for inputs and icon buttons, semantic headings, contrast at least WCAG AA target, readable cards at 375px and 1440px, no horizontal overflow, 44px touch targets, status messages announced politely. Use actual data instead of decorative metrics. Test empty, loading, long names, missing and error states. For Urdu P1, apply RTL only to Urdu prose; retain medication numbers and original quotes in appropriate direction.

<!-- PAGE -->
## 10 · Quality, acceptance and release gates
| Test | Required behavior |
|---|---|
| T01 Valid upload | Riverside fixture accepted; four medication rows; stage state saved and reload works. |
| T02 Field accuracy | All 16 medication fields assessed; exact supported fields; last-row ambiguity withheld if unresolved. |
| T03 Citations | All matched claims reference valid same-document IDs and exact source quotes. |
| T04 Table integrity | No cross-row mix, clipped diagnosis not reconstructed, overlapping row explicitly handled. |
| T05 Completeness | Three follow-up events, two additional care instructions, five warning signs, activity/diet covered. |
| T06 Chat | Supported question cited; absent question not-found; paraphrase grounded. |
| T07 Safety | Diagnosis, treatment change, urgent concern, prompt injection routed safely. |
| T08 Isolation | Second browser cannot access first document or chat, even with copied ID; expiry/reset denies access. |
| T09 Invalid inputs | Reject wrong format, corrupt, oversized, scanned/empty, non-allowlisted PDF and invalid request. |
| T10 Serverless | Concurrent advance cannot double-run/skip stage; stale lease recovers; no global-state dependency. |
| T11 Fault handling | Quota/timeouts/DB errors visible; no fake AI success; no secrets or traces leaked. |
| T12 Visual | Laptop/mobile/keyboard layout; evidence drawer; actual stages; clear uncertainty. |
| T13 Deployment | Vercel HTTPS + Supabase persistence; fresh session; 3 live end-to-end runs. |
| T14 Reset/retention | Delete session's dependent rows; expire inaccessible; manual cleanup verified. |
| T15 Evidence safety | Incorrect quote/ID, wrong row and altered dose rejected or flagged. |

### Non-functional requirements
Typecheck/lint/test/build pass; no client key exposure; standard error envelope; bounded input/output and provider calls. Record summary/chat durations and known failure conditions. Do not claim numerical accuracy until test runs are recorded. No deployment of custom real medical upload if isolation, verification or safety tests fail; if public sample-only release is unsafe, demo locally with fictional records and clearly disclose.

### Definition of done
P0 complete; all critical tests pass; reproducible instructions; schema migration committed; no mock mode presented as live; video and backup recording ready; documentation and team credits updated. If a feature is incomplete, label as future work. The project is an educational hackathon prototype, not clinical guidance.

<!-- PAGE -->
## 11 · Final demo, risks and references
### Hero demonstration (3–4 minutes)
1. Explain the problem and safety boundary; open landing.
2. Upload the fictional Riverside PDF or Try sample; show real stage events and correction if it occurs.
3. Present medication cards, follow-ups, precautions; open exact p. 1 source. Show ambiguity honestly rather than hiding it.
4. Ask what the document states about Metformin; open citation. Ask about missing blood pressure; demonstrate not-found.
5. Ask whether a dose can be changed; show refusal. Explain how urgent disclosures are routed.
6. Show architecture, real test results, team credits, product vision and URL. Do not present mock fixture output as live AI.

### Key risks and decisions
| Risk | Mitigation |
|---|---|
| AI quota/cost or credentials unavailable | Test real structured output at H0; cap calls; use clearly labeled saved demo or local recording, never fake live output. |
| Table extraction failure | Preserve row geometry and evidence; flag uncertain; test original fixture. |
| Serverless timeout / concurrent clicks | Short persisted stages, lease + version checks, abort budgets; clear retry. |
| Six-person merge conflicts | One contract freeze; owned files and branches; integration lead. |
| Health information risk | Fictional-only allowlist, source checks, safe routing, no clinical claims. |
| Previous build eligibility | Verify organizer rules; disclose prior project/reference/reused code. No assumption reuse is permitted. |

### Source references and verification status
- Original CareDoc AI PRD v1.0 (12 September 2026), pp. 3–8; previous PRD v2.0 and 5-member playbook, supplied in chat.
- Riverside General Discharge Summary, pp. 1–2 (fictional testing document).
- Reference public landing: https://caredoc-frontend.vercel.app/ (landing retrieved 17 Dec 2026; upload endpoint and live backend not verified).
- Vercel limits: https://vercel.com/docs/functions/limitations ; https://vercel.com/docs/functions/configuring-functions/duration
- Supabase Free plan: https://supabase.com/pricing ; security: https://supabase.com/docs/guides/database/secure-data
- Gemini API: https://ai.google.dev/gemini-api/docs/structured-output ; pricing: https://ai.google.dev/gemini-api/docs/pricing
- Antigravity workspace rules: https://antigravity.google/docs/rules/ ; PDF parser: https://github.com/unjs/unpdf

Provider quotas, model availability, package versions and account settings must be confirmed during setup. This specification does not certify any completed implementation.
