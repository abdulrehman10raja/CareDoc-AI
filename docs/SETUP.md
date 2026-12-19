# CareDoc AI • Member 1 handoff

This update targets feature/platform at 0d2b75b. Keep the existing package lock, .env.local, Vitest .mts configuration and frontend. The original v3 Markdown and fixtures are from the build pack. Follow ROLE_ASSIGNMENTS_v3_1.md wherever older roles conflict. The two-page fictional sample is served at /samples/riverside.pdf. expected.json is test data only.

## Check locally

Run npm run check and then npm run test:e2e with port 3199 free. Use npm run dev for manual testing. Production cookies require HTTPS. Configure secrets privately using .env.example and keep them server-side. Do not paste secrets in logs or agent prompts.

## Integration order

The runtime intentionally has an empty services object until teammate implementations are available. Add server-only adapters in src/server/platform/runtime.ts using ports.ts. Keep initialization lazy so missing credentials do not break builds. Translate typed module failures into Fault codes at the adapter boundary. Never return internal records or provider errors.

1. M2 provides Repository. Bind ping to real connectivity. Use newToken() and sha256(token) in session methods, persist only the hash and return UTC ISO expiry. All access and writes enforce active owner and fixed 3600-second expiry. Internal.view is a sanitized DocView. Check one document per session, leases, expected version, stage and ownership atomically, including failure and deletion paths. Lease attempt starts at 1. Enforce two attempts, 120-second leases, 20 distinct questions, duplicate ID and changed-text detection, daily atomic call reservations and reset cascades. Return generic NOT_FOUND on foreign data. Implement cleanup separately. Test against real Supabase before release.
2. M3 provides Parser. Enforce the full extracted text limit of 40,000 characters before evidence selection. Keep row and field links, detect ambiguity and return at most six same-document retrieved units. Validate with original fixtures. Confirm field names with M4.
3. M4 provides the Agents factory. Validate unknown candidate and issues internally. Call beforeProviderCall immediately before every real model invocation including repair and retries. Respect AbortSignal and timeoutMs. Handle at most one transient retry per call. Verify exact field, numeric, unit, row and context matches, preserve negation and reject unsupported chat. Only simplify prose. Confirm remaining issues become uncertain or missing after one repair. The platform handles stage sequencing and deadlines. Provider cancellation and budget enforcement depend on this adapter.
4. M6 uses docs/API_CONTRACTS.md. M2 delivers timeline, M3 delivers evidence drawer, M5 handles presentation. Replace temporary 503 assertions with live integration tests as each service becomes available.

## Scope of verification

Local isolated Next.js harness, minimal page, test doubles and actual fixture bytes. No live parser, database, provider, concurrent SQL, real UI, Vercel deployment or live release signoff. Before release check target Node runtime, quota, timeouts, origin handling behind hosting proxy, session isolation, expiration, busy/retry, stale workers, citations, safety and three consecutive live runs. Only use synthetic allowlisted data.
