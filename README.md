# CareDoc AI

CareDoc AI is a Next.js demonstration that turns a fictional discharge PDF into a source-linked summary and document Q&A. It uses Supabase for expiring document sessions, a PDF parser for evidence, and Gemini for document-grounded processing. The public demo accepts the bundled Riverside PDF only.

## Local setup

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env.local`. Configure the server settings for an approved test Supabase project and Gemini model. Keep credentials out of Git and out of client-side variables.
3. Use a dedicated Supabase project with the migrations in `supabase/migrations/` applied in order.
4. Run `npm run dev`. Open the local app and choose **Try the Riverside sample**.
5. Confirm that the file is fictional, then select **Analyze document**. The workspace can reload from its authorized URL and reset the session when finished.

## Release configuration

Link the Vercel project through the authorized team account. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, and `GEMINI_MODEL` as server-side variables. `SUPABASE_ANON_KEY` is used by the optional database permission regression. For hosted use, set `PUBLIC_DEMO=true`, `ALLOW_LOCAL_SYNTHETIC=false`, `SESSION_TTL_SECONDS=3600`, and `MAX_DAILY_AI_CALLS=60`. Configure the appropriate Preview and Production environments before deploying.

Check `/api/health`, then validate a fresh Riverside upload, persisted stage updates, source citations, document chat, isolation, and reset. Use the existing Vercel project and keep production access restricted to fictional PDFs.

## Verification

- `npm run check` runs lint, type checking, unit/regression tests, and the production build.
- After building, run the browser checks with `npm run test:e2e`. The scaffold cases expect missing configuration. Set `SUPABASE_URL=invalid-for-scaffold-tests` for that local run. The workspace browser tests use an isolated API fixture.
- To test an approved hosted deployment, set `CAREDOC_BROWSER_ORIGIN` to its CareDoc-AI Vercel origin, set `CAREDOC_BROWSER_LIVE=1`, and run `npm run test:e2e -- --grep "live hosted Riverside"`. For a protected preview, configure an authorized Vercel automation credential in the local process as `VERCEL_AUTOMATION_BYPASS_SECRET`. Keep it out of the repository and revoke temporary credentials after the test. This opt-in check runs the real hosted workflow and counts against the application AI budget.

CareDoc explains the supplied fictional text. It does not diagnose, prescribe, or verify clinical accuracy. A source match means the extracted detail can be traced back to the document. The [implementation playbook](docs/IMPLEMENTATION.md) describes the eligibility limits and acceptance checks.
