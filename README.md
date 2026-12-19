# CareDoc AI

CareDoc AI is a Next.js demonstration that turns a fictional discharge PDF into a source-linked summary and document Q&A. It uses Supabase for expiring document sessions, a PDF parser for evidence, and Gemini or Groq for document-grounded processing. The public demo accepts the bundled Riverside PDF only.

## Local setup

1. Install dependencies with `npm ci`.
2. Copy `.env.example` to `.env.local`. Configure an approved test Supabase project and one AI provider. Keep credentials out of Git and out of client-side variables.
3. Use a dedicated Supabase project with the migrations in `supabase/migrations/` applied in order.
4. Run `npm run dev`. Open the local app and choose **Try the Riverside sample**.
5. Confirm that the file is fictional, then select **Analyze document**. The workspace can reload from its authorized URL and reset the session when finished.

## AI provider selection

Gemini remains the default when `AI_PROVIDER` is absent. Set `GEMINI_API_KEY` and `GEMINI_MODEL` for that option. For Groq, set `AI_PROVIDER=groq`, `GROQ_MODEL=openai/gpt-oss-20b` (or `openai/gpt-oss-120b`) and a server-only `GROQ_API_KEY`. Only the selected provider receives the fictional evidence and question data. There is no automatic failover. Never enter personal information in chat.

Restart the local server after changes. For a Vercel preview, set the variables in Preview and create a new preview deployment. After the budget resets, verify the fictional sample before promoting a change. To roll back, restore `AI_PROVIDER=gemini` with its credentials and restart or redeploy.

Both providers use the same Supabase daily call budget. A single analysis can use several calls. `AI_QUOTA` means the app has no reservations left until 00:00 UTC. Reset the failed session and re-upload after rollover. `RATE_LIMIT` is separate. Health checks do not invoke the model or validate credentials with the provider.

Run the opt-in local API workflow from PowerShell with `$env:CAREDOC_LIVE_API="1"; npm.cmd test -- tests/agents/live-api.test.ts` using an approved test database. It reserves real calls and cleans up its own sessions.

## Release configuration

Link the Vercel project through the authorized team account. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the chosen AI provider settings as server-side variables. See [account configuration](docs/MULTILINGUAL_AUTH.md) for authentication. For hosted use, set `PUBLIC_DEMO=true`, `ALLOW_LOCAL_SYNTHETIC=false`, `SESSION_TTL_SECONDS=3600`, and `MAX_DAILY_AI_CALLS=60`. Configure the appropriate Preview and Production environments before deploying.

Check `/api/health`, then validate a fresh Riverside upload, persisted stage updates, source citations, document chat, isolation, and reset. Use the existing Vercel project and keep production access restricted to fictional PDFs.

## Verification

- `npm run check` runs lint, type checking, unit/regression tests, and the production build.
- After building, run the browser checks with `npm run test:e2e`. The scaffold cases expect missing configuration. Set `SUPABASE_URL=invalid-for-scaffold-tests` for that local run. The workspace browser tests use an isolated API fixture.
- To test an approved hosted deployment, set `CAREDOC_BROWSER_ORIGIN` to its CareDoc-AI Vercel origin, set `CAREDOC_BROWSER_LIVE=1`, and run `npm run test:e2e -- --grep "live hosted Riverside"`. This opt-in check runs the real hosted workflow and counts against the application AI budget.

CareDoc explains the supplied fictional text. It does not diagnose, prescribe, or verify clinical accuracy. A source match means the extracted detail can be traced back to the document. The [implementation playbook](docs/IMPLEMENTATION.md) describes the eligibility limits and acceptance checks.
