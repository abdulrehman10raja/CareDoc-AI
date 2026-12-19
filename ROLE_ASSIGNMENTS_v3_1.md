# ROLE_ASSIGNMENTS_v3_1

## Page 1

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 CAREDOC AI / TEAM EXECUTION GUIDE


 Five builders. One presentation lead.
 Revised allocation • v3.1 role update • Pak Angels Agentic AI Hackathon

 This replaces the member assignments in the previous v3.0 work-division handout and any conflicting role
 references in the v3.0 PRD, implementation playbook and agent instructions. Product scope, APIs, database
 schema and safety requirements remain unchanged.

   Constraint                     Agreed decision

   Deadline                       10 hours including testing, release and presentation

   Development                    Google Antigravity; one shared GitHub repository

   Application                    Next.js App Router, TypeScript, Tailwind CSS; Vercel

   AI and data                    Groq API, Zod, Supabase Free PostgreSQL

   Demo                           Fictional Riverside PDF only; source-grounded answers

 Final team allocation

   Member / role                    Primary ownership                                         Effort allocation

   01 Platform & integration        Scaffold, APIs, orchestration, deployment, E2E            6.5h build + 2.5h QA
                                    coordination

   02 Database & reliability        Supabase, security, atomic writes, stage timeline         6.5h build + 2.5h QA

   03 PDF & RAG                     Parsing, retrieval, citations, evidence drawer            6.5h build + 2.5h QA

   04 AI & safety                   Groq agents, verification, chat, AI tests               6.5h build + 2.5h QA

   05 Presentation & video only     Slides, script, recording, editing, rehearsal             9h presentation/media

   06 Frontend & UX                 All main pages, chat UI, API adapter, browser QA          6.5h build + 2.5h QA

 All reserve the final hour for release or presentation support. Five members code; Member 5 does not code, test the
 software, configure services or deploy. Time allocations are estimates, not identical technical difficulty.
 Core product goal
 Upload the fictional PDF → parse source evidence → extract, verify and simplify → show patient-friendly
 dashboard → answer document-based questions with citations. CareDoc is not a diagnostic or prescribing
 tool.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                           1
```

## Page 2

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 01 / ROLE BRIEF


 Platform, backend & integration lead
 feature/platform | 10 hours allocated

 Own the shared foundation, backend API, stage orchestration, integration and Vercel release. Coordinate
 E2E testing; other owners implement their own tests.

 Detailed responsibilities

   Work package                     What to implement / deliver

   Scaffold & contracts             Initialize Next.js, TypeScript and Tailwind; pin dependencies, freeze Zod contracts and
                                    typed mock DocView; create dev and five technical feature branches.

   Server & API                     Configure server-only env, session cookie, Origin checks and API error envelope.
                                    Implement session create/reset, upload, document GET, stage advance, chat and health.

   Stage orchestration              Wire M2 leases/persistence, M3 parser/retrieval and M4 AI stages. Handle versioned
                                    state, busy/retry/failure and reload.

   Integration & E2E                Connect M6 frontend and M2/M3 components; coordinate Playwright end-to-end
                                    tests, run full workflow and track defects with owners.

   Deployment & release             Review PRs, configure Vercel environment, deploy with authorization, document setup
                                    and limitations; give M5 approved URL and results.

 Owned files / folders
 src/contracts/ | src/app/api/ | src/server/platform/ | tests/e2e/ (orchestration) | package.json, lockfile, .env.example,
 README setup
 Individual schedule

   Time                         Task

   0:00–0:45                    Scaffold, contracts, repo, credentials

   0:45–2:45                    API routes, sessions, error handling

   2:45–4:30                    Parser, database and stage integration

   4:30–6:00                    Chat wiring, frontend integration, E2E

   6:00–8:30                    Preview, production, critical fixes

   8:30–10:00                   Release checks, README and final URL

 Definition of done
 • Seven API operations wired to real services; upload/advance/chat/reset work across reloads.
 • Deployed build passes critical gates and three live runs; no secrets or simulated live outputs.
 Handoff: M2 supplies DB and stage events; M3 parser/evidence; M4 agents; M6 live UI; M5 receives release link.
 One-time Antigravity instruction / working brief
 Read AGENTS.md, v3 docs and ROLE_ASSIGNMENTS_v3_1.md. Own platform, freeze contracts, implement seven
 operations, connect typed services, coordinate E2E, run checks and report blockers. Do not take over other members’
 modules.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                  2
```

## Page 3

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 02 / ROLE BRIEF


 Supabase database & reliability engineer
 feature/database | 10 hours allocated

 Own PostgreSQL persistence, isolation and atomic processing. Also build the actual stage timeline
 component, using the events your database stores.

 Detailed responsibilities

   Work package                    What to implement / deliver

   Supabase setup                  Create Free project, set server-only URL/service role key, apply agreed migration with
                                   authorization. No public document storage.

   Schema & repository             Create sessions, documents, evidence/chunks, summaries, chat and stage events per
                                   playbook; indexes, constraints and typed repository.

   Session & atomic writes         Hash tokens; enforce expiry and ownership; restricted grants/RLS; leases, version
                                   checks, transactional claim/commit/fail, idempotent chat and daily budget.

   StageTimeline UI                Implement accessible component in agreed props; display actual
                                   parse/extract/verify/repair/simplify events, failures and retries; no fabricated progress.
                                   Coordinate styling with M6.

   Cleanup & tests                 Implement reset cascade and expiry; test stale leases, concurrent access, quota,
                                   cross-session access, persistence and timeline behavior.

 Owned files / folders
 supabase/migrations/ | src/server/db/ | src/components/stages/ | tests/db/ | timeline component tests
 Individual schedule

   Time                        Task

   0:00–0:45                   Supabase setup, schema and timeline props

   0:45–2:45                   Migration, repository, sessions

   2:45–4:30                   Atomic operations, quota, timeline

   4:30–6:00                   Integrate routes and timeline with M1/M6

   6:00–8:30                   Security, concurrency, UI and persistence tests

   8:30–10:00                  Cleanup, regression, release support

 Definition of done
 • Migration applied, persistence and atomic operations verified; cross-session tests pass.
 • StageTimeline integrated with actual events; no fake progress.
 Handoff: M1 uses repository/leases; M4 uses budget reservation; M6 embeds StageTimeline; M1 coordinates release
 tests.
 One-time Antigravity instruction / working brief
 Read v3 specs and ROLE_ASSIGNMENTS_v3_1.md. Own database and StageTimeline only. Use transactional SQL/CAS,
 owner checks, restricted grants and real event props. Test security, expiry, quota, concurrency and component behavior.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                    3
```

## Page 4

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 03 / ROLE BRIEF


 PDF processing, RAG & evidence
 engineer
 feature/document-rag | 10 hours allocated

 Own document intelligence, retrieval and source validation. Also build the evidence drawer UI directly from
 the same evidence contract.

 Detailed responsibilities

   Work package                    What to implement / deliver

   PDF parser                      Inspect both Riverside pages; verify Node/Vercel compatible unpdf/PDF.js. Reject
                                   unsupported, encrypted or unreadable files.

   Page and table extraction       Use coordinates, headers, row IDs and page numbers; preserve medication names, exact
                                   numbers/units and same-row associations. Flag overlapping or clipped fields.

   Chunking & retrieval            Generate page-bounded evidence, lexical search with exact medicine boost, section
                                   ranking, same-row expansion and no-support behavior. No fake embeddings.

   Evidence validation             Resolve IDs only inside current document; check quotes, row and ambiguity; share
                                   parsed fixtures with M4 and M1.

   EvidenceDrawer UI & tests       Show page, section, exact excerpt and matched/uncertain status; loading/errors,
                                   accessible focus/keyboard. Coordinate with M6. Test citations, parser and irrelevant
                                   queries.

 Owned files / folders
 src/server/documents/ | src/components/evidence/ | tests/documents/ | evidence component tests
 Individual schedule

   Time                        Task

   0:00–0:45                   Fixture inspection, parser spike, drawer props

   0:45–2:45                   Page/table parsing, ambiguity checks

   2:45–4:30                   Retrieval, evidence resolver, drawer

   4:30–6:00                   Wire parser/chat and UI with M1/M4/M6

   6:00–8:30                   Deployed parsing/citation/drawer tests

   8:30–10:00                  Regression support, documented limitations

 Definition of done
 • Riverside rows and page 2 extracted; ambiguous fields flagged.
 • Retrieval abstains when unsupported; citations resolve to original evidence; drawer is accessible and integrated.
 Handoff: M1 calls parser/retrieval; M4 consumes evidence; M6 embeds EvidenceDrawer.
 One-time Antigravity instruction / working brief
 Read v3 specs and ROLE_ASSIGNMENTS_v3_1.md. Implement parser/retrieval/evidence and EvidenceDrawer using
 agreed contracts. Preserve original source, flag uncertainty, test and hand off typed functions and UI. Never infer
 unreadable clinical data.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                              4
```

## Page 5

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 04 / ROLE BRIEF


 Agentic AI & healthcare safety engineer
 feature/agents | 10 hours allocated

 Own the four Groq AI roles, the verification/repair workflow and safety behavior. No direct clinical
 decision-making.

 Detailed responsibilities

   Work package                     What to implement / deliver

   Provider & schemas               Configure server-only Groq model, Zod output, timeouts, bounded retry and injected
                                    AI budget.

   Specialist Agent                 Extract source-supported medications, dose, frequency, duration, follow-ups,
                                    precautions and other care.

   Verifier Agent                   Check evidence IDs, exact values and same-row associations with deterministic checks;
                                    one targeted repair and recheck; flag unresolved fields.

   Simplifier Agent                 Explain supported content plainly; preserve medical numbers, units, timing and
                                    conditions. No invented instructions.

   Chat Agent & safety              Use document-scoped evidence/history; grounded/not found/refused/urgent/error
                                    outputs; reject diagnosis, treatment changes and injection; emit real events.

   Evaluation                       Test extraction, correction, refusal, source citations, missing info and prompt injection.
                                    Provide verified test results to M1 and M5.

 Owned files / folders
 src/server/ai/ | tests/agents/ | AI safety fixtures/assertions
 Individual schedule

   Time                         Task

   0:00–0:45                    Groq model and JSON smoke test

   0:45–2:45                    Provider, Specialist and Verifier

   2:45–4:30                    Repair, Simplifier and chat/safety

   4:30–6:00                    Integrate M1/M3; clinical-value tests

   6:00–8:30                    Live tests, safety regression, fixes

   8:30–10:00                   Release review and results handoff

 Definition of done
 • All four agents use real provider; structured output and bounded correction work.
 • Unsupported claims remain uncertain; clinical values preserved; safety and refusal tests pass.
 Handoff: M3 provides evidence; M2 provides budget/events persistence through M1; M6 displays status; M5 uses
 approved demo language.
 One-time Antigravity instruction / working brief
 Read v3 specs and ROLE_ASSIGNMENTS_v3_1.md. Own AI and safety only; implement four roles, exact source checks,
 repair and safe RAG chat. Run actual unit/live tests and disclose limitations.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                     5
```

## Page 6

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 05 / ROLE BRIEF


 Presentation & video production lead
 No coding branch required; presentation assets only | 10 hours allocated

 Own the entire storytelling and media package. This member does not build, debug, test, configure or deploy
 the application. Prepare everything possible before the final build is ready.

 Detailed responsibilities

   Work package                     What to implement / deliver

   Story & script                   Study PRD; craft clear pitch: problem, solution, users, four agent roles, evidence, safety,
                                    impact and limitations. Prepare narration and speaking cues.

   Presentation slides              Create a polished 6–8 slide deck: title, problem, solution, workflow, live demo, measured
                                    results, limitations, team/closing. Use brand colors and readable text.

   Storyboard & rehearsal           Plan shots, screen order, narration, transitions, timing and demo questions. Rehearse
                                    delivery; ask developers for approved screenshots/actual results.

   Video shooting                   Record stable application walkthrough once M1 releases it; capture real upload, agent
                                    activity, dashboard, citation and safety refusal. Record clean voiceover and backup.

   Editing & submission assets      Edit 3–4 minute video unless organizer rules differ; add captions, branding, credits and
                                    closing. Export 1080p, check playback/audio, provide accessible video and deck links to
                                    M1.

 Owned files / folders
 Presentation deck | script | storyboard | video assets | docs/demo/ (media files or links only; no application code)
 Individual schedule

   Time                          Task

   0:00–1:00                     Review product, plan story and script

   1:00–3:00                     Design presentation slides and visuals

   3:00–5:00                     Storyboard, narration, rehearsal

   5:00–7:30                     Prepare recording setup, refine deck, obtain actual results from developers

   7:30–8:30                     Shoot final demo and backup recording

   8:30–10:00                    Edit, export, playback check, share final media

 Definition of done
 • Presentation deck, narration script and clear 3–4 minute final video; backup available.
 • All six credited; only fictional data, actual results and accurate limitations shown.
 Handoff: M1 provides deployed URL and release confirmation; M2–4/M6 provide actual metrics and approved feature
 descriptions; M1 submits technical artifacts.
 One-time Antigravity instruction / working brief
 No coding prompt is needed. Use the PRD, implementation plan and this revised role brief to prepare slides, storyboard,
 narration, recording and final video. Do not claim untested features or medical approval.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                  6
```

## Page 7

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 MEMBER 06 / ROLE BRIEF


 Frontend & premium UI/UX engineer
 feature/frontend | 10 hours allocated

 Own the main user experience and visual quality. Integrate M2 timeline and M3 evidence drawer rather than
 building them twice.

 Detailed responsibilities

   Work package                    What to implement / deliver

   Design & landing                Create teal/white design tokens, accessible reusable UI, responsive navigation, hero,
                                   product explanation, disclaimer and clear upload CTA.

   Upload & progress               Drag/drop, client validation, fixture mode, real processing states; use M2 StageTimeline.
                                   Show error, busy, retry and reset states.

   Dashboard                       Render supported medication fields, follow-ups, precautions, other care and uncertainty.
                                   Integrate M3 EvidenceDrawer; no invented badges.

   Chat & API adapter              Build cited chat, suggested prompts, composer and safety states. Connect typed seven
                                   API operations; sequential advance, reload/resume, session reset, chat request IDs.

   Browser QA & handoff            Test desktop/mobile, keyboard, real upload-to-chat/reset, errors and stale mocks; help
                                   M1 with E2E tests. Supply M5 screenshots and final demo resolution.

 Owned files / folders
 src/app/ pages, layouts and styles (not API) | src/components/ except evidence/ and stages/ | src/lib/api-client.ts |
 tests/ui/
 Individual schedule

   Time                        Task

   0:00–0:45                   Design tokens and props with M2/M3

   0:45–2:45                   Landing, upload, processing shell

   2:45–4:30                   Dashboard, chat, typed adapter

   4:30–6:00                   Live API, drawer and timeline integration

   6:00–8:30                   Responsive, browser QA, polish

   8:30–10:00                  Visual fixes, screenshots, release support

 Definition of done
 • Premium responsive UI; actual upload, summary, evidence, chat and reset work.
 • No stale mock results or fake progress; keyboard and mobile tested.
 Handoff: M1 provides APIs; M2 owns StageTimeline; M3 owns EvidenceDrawer; M5 receives approved visual assets.
 One-time Antigravity instruction / working brief
 Read v3 specs and ROLE_ASSIGNMENTS_v3_1.md. Own frontend only. Use M2 StageTimeline and M3 EvidenceDrawer
 props, typed mocks only in labeled dev, then connect real APIs. Test accessibility, responsive layout, real states and full
 flow.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                   7
```

## Page 8

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 TEAM COORDINATION / SHARED SCHEDULE


 The ten-hour execution plan
 Work in parallel. Integrate small increments early. Member 5 works on presentation assets independently;
 never blocks the technical critical path.

   Time                 Shared goal                                                       Release gate

   0:00–0:45            M1 freezes contracts; M2/M4 check credentials; M3 inspects        Scaffold, lockfile, typed fixtures.
                        PDF; M6 agrees UI props; M5 plans pitch.

   0:45–2:45            M1 APIs; M2 schema; M3 parser; M4 agents; M6 UI; M5               Independent modules compile.
                        deck.

   2:45–4:30            Wire PDF → DB → extract → verify → simplify; M2 timeline;         Real upload to dashboard.
                        M3 drawer; M6 dashboard; M5 script.

   4:30–6:00            Chat, evidence, uncertainty, session security and errors. M5      Core MVP complete; feature
                        rehearses.                                                        freeze if late.

   6:00–7:30            Preview deploy; developers run tests; M1 coordinates              Critical tests pass; no new
                        repeated full-flow runs. M5 prepares recording.                   features.

   7:30–8:30            Production signoff by developers; M5 records demo and             Stable deployed build or
                        backup.                                                           disclosed local fallback.

   8:30–10:00           M5 edits/exports; developers final checks; M1 submits             Submit before deadline.
                        URL/repo/media.

 Dependency handoffs

   Pair                   Agree before coding                               Handoff

   M1 / M2                Session, lease, version                           Typed DB repository

   M1 / M3                Validation and evidence shape                     Parser/retrieval functions

   M3 / M4                Source evidence and ambiguity                     Parsed fixtures and resolver

   M1 / M4                Stage and chat contracts                          AI functions and safety results

   M1 / M6                Seven API operations                              Live typed client

   M2 / M6                Timeline event props                              StageTimeline

   M3 / M6                Evidence drawer props                             EvidenceDrawer

   M1 / M5                Release and actual results                        Approved URL and demo facts

 Scope and release priorities
 If behind schedule, remove optional Urdu, semantic embeddings, dark mode, print, PDF preview, marketing extras and
 motion. Never remove source evidence, uncertainty, session isolation or medical safety. Public Vercel mode accepts only
 the supplied fictional fixture.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                    8
```

## Page 9

```text
CAREDOC AI / SIX-MEMBER WORK DIVISION



 TEAM COORDINATION / HANDOFF & RELEASE


 Working rules and final checks
 GitHub and Antigravity workflow
 One repository: main (release) → dev (integration) → five technical feature branches: platform, database,
 document-rag, agents, frontend. M5 needs no code branch. Add ROLE_ASSIGNMENTS_v3_1.md at
 repository root and instruct all agents to follow it over older role references. Keep all product and technical
 requirements from v3.0.
 • No direct commits to main, broad refactors or overwriting teammates’ modules. M1 approves contract changes; M2
 owns migrations.
 • Small PRs to dev. Run lint, typecheck, unit tests and production build; report actual results and blockers. Never present
 mocks as live output.
 • Handoff includes branch, commit SHA, changed files, run commands, tests run, remaining issues and next dependency.
 M5 delivers media separately.
 Release readiness checklist

   Owner             Required verification or deliverable

   M1                Seven APIs, origin checks, E2E coordination, three live runs, Vercel release, README and submission.

   M2                RLS/restricted grants, ownership, atomic writes, quota, reset, expiry, persistence and real timeline.

   M3                Table accuracy, ambiguity flags, page evidence, relevant retrieval, evidence drawer.

   M4                Structured extraction, correction, locked clinical values, refusals and grounded chat.

   M5                Slide deck, presentation script, recorded/edited video, playback check and credits only.

   M6                Live upload/dashboard/chat/reset, desktop/mobile, keyboard, errors, no stale mocks.

 Suggested video sequence (3–4 minutes)

   Time                       Scene

   0:00–0:25                  Brand, problem, solution.

   0:25–1:10                  Upload fictional Riverside PDF and show actual processing.

   1:10–2:05                  Dashboard, medication cards, follow-ups and evidence/uncertainty.

   2:05–2:55                  Document-grounded question, citation and unsafe request refusal.

   2:55–3:40                  Architecture, actual results, limitations, credits and closing.

 Submission: M1 handles Vercel URL, GitHub, README/setup and test results; M5 delivers video and presentation. No
 real patient records, claims of clinical approval or invented outcomes. Check organizer rules for prior-work disclosure and
 video limits.




V3.1 ROLE UPDATE • Internal team handout • 10-hour hackathon                                                                   9
```
