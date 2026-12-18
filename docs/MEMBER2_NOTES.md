# Member 2 — Database & Reliability Notes (`feature/database`)

## 1. Task-to-Specification Checklist

| Task | Authoritative Reference | Implementation |
|---|---|---|
| Schema, indexes, FKs, RLS, grants, CHECKs | `docs/IMPLEMENTATION.md` §07, `docs/PRD.md` §08 (FR-15) | `supabase/migrations/001_init.sql`, `001_init.rollback.sql` |
| Atomic SQL RPCs (session/owner/expiry, leases, chat idempotency, budget, cleanup) | `docs/IMPLEMENTATION.md` §07–08, `src/server/platform/ports.ts` | `supabase/migrations/002_rpc.sql`, `002_rpc.rollback.sql` |
| Server-only Supabase client & `Repository` | `docs/IMPLEMENTATION.md` §08, `src/server/platform/ports.ts`, `src/contracts/index.ts` | `src/server/db/{client,fault,mapper,repository,index}.ts` |
| `StageTimeline` UI component & tests | `docs/IMPLEMENTATION.md` §13, `docs/PRD.md` §09, `ROLE_ASSIGNMENTS_v3_1.md` p.3 | `src/components/stages/{StageTimeline,index}.ts`, `tests/db/stage-timeline.test.tsx` |
| DB unit & integration tests | `docs/IMPLEMENTATION.md` §15, §21 (T08, T10, T11, T14, T16) | `tests/db/repository.unit.test.ts`, `tests/db/repository.integration.test.ts` |

## 2. Migration Apply Order & Test Project Warning

1. Apply `supabase/migrations/001_init.sql` in the Supabase SQL Editor.
2. Apply `supabase/migrations/002_rpc.sql` in the Supabase SQL Editor.
3. No `003_*.sql` migration was required.
4. **Separate test project warning:** `tests/db/repository.integration.test.ts` creates/deletes `sessions`, `documents`, `stage_events`, and `chat_messages`, and increments `ai_budget`. Always run integration tests against a **dedicated Supabase test project**, never a database containing demo or production data.

## 3. Verification Results (Test Project)

- **Unit & component suites (no credentials required):**
  - `tests/db/repository.unit.test.ts`: 11/11 passed.
  - `tests/db/stage-timeline.test.tsx`: 5/5 passed.
- **Live Supabase integration suite (`tests/db/repository.integration.test.ts`):**
  - 12/13 passed (ping, cross-session isolation, expiry, reset cascade, concurrent `claim_stage`, stale lease & version conflict, expired lease reclaim & terminal failure on attempt 2, reset during in-flight stage, chat ready-only / idempotency / changed-text rejection / 21st question `RATE_LIMIT`, concurrent `reserve_ai_call` budget cap, `cleanupExpired`, and wrong/missing service key `DbFault` without secret leaks).
  - 1/13 skipped (`anon-key direct table and RPC access is denied by RLS and privileges`) because `SUPABASE_ANON_KEY` was not set in `.env.local`.
- **Known limitations:**
  - `StageTimeline` was verified via `renderToStaticMarkup` in Vitest; a live browser visual check at `375px` and `1440px` has not been run yet (component is not mounted in `src/app/` pages owned by M5/M6).
  - `anon-key` RLS denial test requires `SUPABASE_ANON_KEY` in `.env.local` to execute.

## 4. Contract Ambiguities & Smallest Compatible Decisions (Flagged for M1)

1. **`documents` lease CHECK constraint vs `claim_chat` when `stage = 'ready'`**
   - *Decision:* `docs_lease_pair_chk` requires `lease_id` and `lease_until` to be both null or both non-null; `docs_failed_no_lease_chk` forbids any lease when `stage = 'failed'`, while allowing `stage = 'ready'` to hold a chat lease.
2. **`stage_events.stage` vs `documents.stage` in `claim_stage` and `fail_stage`**
   - *Decision:* `claim_stage` and `fail_stage` map `parsed -> extract`, `extracted -> verify`, and `verified -> simplify` when inserting `stage_events` rows so `DocView.parse()` always succeeds.
3. **`claim_chat` changed-text `requestId` conflict error code**
   - *Decision:* `claim_chat` raises `CAREDOC:VERSION_CONFLICT` when an existing `request_id` is reused with different `question` text.
4. **`CONFIG_MISSING` in `DbFault`**
   - *Decision:* Included `CONFIG_MISSING` in `DB_FAULT_CODES` so lazy Supabase initialization fails with `DbFault("CONFIG_MISSING")` only when invoked without `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.
5. **`release_chat` when lease/session is already gone**
   - *Decision:* `release_chat` clears the lease if the session/document/lease matches, and is a safe no-op otherwise so it never masks the original error caught in `src/server/platform/pipeline.ts`.

## 5. Exact Steps for M1 to Bind `createRepository()` in `src/server/platform/runtime.ts`

1. Import `createRepository` and `DbFault` from `../db` and `Fault`, `type Code` from `./core`.
2. Wrap the `Repository` returned by `createRepository()` so any thrown `DbFault` is translated to `new Fault(err.code as Code)` at the adapter boundary.
3. Assign `services.db = wrapDb(createRepository())` inside `src/server/platform/runtime.ts`.
4. Optionally add `cleanupExpired(limit?: number): Promise<number>` to `Repository` in `src/server/platform/ports.ts` if `/api/session` needs direct invocation (already awaited best-effort inside `createSession()` with a 500ms timeout).
5. Configure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` / Vercel server env (server-only, never `NEXT_PUBLIC_*`), and ensure `001_init.sql` and `002_rpc.sql` are applied.
