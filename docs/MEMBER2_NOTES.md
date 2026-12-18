# Member 2 — Database & Reliability Notes (`feature/database`)

## 1. Task-to-Specification Checklist

| Task | Authoritative Reference | Implementation |
|---|---|---|
| Schema, indexes, FKs, RLS, grants, CHECKs | `docs/IMPLEMENTATION.md` §07, `docs/PRD.md` §08 (FR-15) | `supabase/migrations/001_init.sql`, `001_init.rollback.sql` |
| Atomic SQL RPCs (session/owner/expiry, leases, chat idempotency, budget, cleanup) | `docs/IMPLEMENTATION.md` §07–08, `src/server/platform/ports.ts` | `supabase/migrations/002_rpc.sql`, `002_rpc.rollback.sql` |
| Server-only Supabase client & `Repository` | `docs/IMPLEMENTATION.md` §08, `src/server/platform/ports.ts`, `src/contracts/index.ts` | `src/server/db/{client,fault,mapper,repository,index}.ts` |
| `StageTimeline` UI component & tests | `docs/IMPLEMENTATION.md` §13, `docs/PRD.md` §09, `ROLE_ASSIGNMENTS_v3_1.md` p.3 | `src/components/stages/{StageTimeline,index}.ts`, `tests/db/stage-timeline.test.tsx` |
| DB unit & skipped integration tests | `docs/IMPLEMENTATION.md` §15, §21 (T08, T10, T11, T14, T16) | `tests/db/repository.unit.test.ts`, `tests/db/repository.integration.test.ts` |

## 2. Contract Ambiguities & Smallest Compatible Decisions (Flagged for M1)

1. **`documents` lease CHECK constraint vs `claim_chat` when `stage = 'ready'`**
   - *Ambiguity:* Migration instructions specify no lease when `stage` is `ready` or `failed`, while RPC instructions specify `claim_chat` / `commit_chat` / `release_chat` only run when `stage = 'ready'` and reuse the document's `lease_id` / `lease_until` to serialize chat requests.
   - *Decision:* `docs_lease_pair_chk` requires `lease_id` and `lease_until` to be both null or both non-null; `docs_failed_no_lease_chk` forbids any lease when `stage = 'failed'`, while allowing `stage = 'ready'` to hold a chat lease.

2. **`stage_events.stage` vs `documents.stage` in `claim_stage` and `fail_stage`**
   - *Ambiguity:* `documents.stage` uses past-tense (`parsed`, `extracted`, `verified`, `ready`, `failed`), whereas `StageEvent.stage` in `src/contracts/index.ts` requires action verbs (`parse`, `extract`, `verify`, `correct`, `simplify`).
   - *Decision:* `claim_stage` and `fail_stage` map `parsed -> extract`, `extracted -> verify`, and `verified -> simplify` when inserting `stage_events` rows so `DocView.parse()` always succeeds.

3. **`claim_chat` changed-text `requestId` conflict error code**
   - *Ambiguity:* `INVALID_INPUT` is not in the `DbFault` code list (`NOT_FOUND`, `BUSY`, `VERSION_CONFLICT`, `RESET_REQUIRED`, `NOT_READY`, `RATE_LIMIT`, `CONFIG_MISSING`, `DB_UNAVAILABLE`, `INTERNAL_ERROR`).
   - *Decision:* `claim_chat` raises `CAREDOC:VERSION_CONFLICT` when an existing `request_id` is reused with different `question` text.

4. **`CONFIG_MISSING` in `DbFault`**
   - *Decision:* Included `CONFIG_MISSING` in `DB_FAULT_CODES` so lazy Supabase initialization fails with `DbFault("CONFIG_MISSING")` only when a DB method is called without `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.

5. **`release_chat` when lease/session is already gone**
   - *Decision:* `release_chat` clears the lease if the session/document/lease matches, and is a safe no-op otherwise so it never masks the original error caught in `src/server/platform/pipeline.ts`.

## 3. Exact Steps for M1 to Bind `createRepository()` in `src/server/platform/runtime.ts`

1. Import `createRepository` and `DbFault` from `../db` and `Fault`, `type Code` from `./core`.
2. Wrap the `Repository` returned by `createRepository()` with a lightweight Proxy (or method wrapper) that catches `DbFault` and rethrows `new Fault(err.code as Code)` so `api.ts` / `safeError()` maps DB errors to the exact HTTP status codes (`404`, `409`, `429`, `503`, `500`).
3. Assign `db: wrapDb(createRepository())` inside `const services: Services = { ... }` in `src/server/platform/runtime.ts`.
4. Ensure `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured in `.env.local` / Vercel server env, and apply `supabase/migrations/001_init.sql` then `002_rpc.sql` in the Supabase SQL Editor after team approval.
