# Multilingual and account setup

## Supabase and Vercel

- Keep the existing Supabase project and its migrations. This upgrade requires no new database migration and no public RLS grants.
- Set the existing `SUPABASE_ANON_KEY` to the project's anon or publishable key for server-side Supabase Auth. Keep the service role key and Gemini API key server-only.
- Add `CAREDOC_ACCOUNT_SESSION_KEY` as a Vercel secret and in local `.env.local`. Generate an independent random value of at least 32 characters, for example using your password manager. Use stable values per environment. Rotation invalidates existing signed-in document sessions, which expire naturally.
- In Supabase Authentication, enable the Email provider. Configure the Site URL and add exact allowed redirect URLs for approved origins, including `/auth/confirm` and `/auth/confirm?mode=recovery`. For local development use the approved loopback URL and for deployment use the approved HTTPS origin. Keep Supabase's confirmation and recovery templates using the standard ConfirmationURL. Test mail delivery with an approved test mailbox. Links must be opened in the browser that started the request because it holds the PKCE verifier.
- Configure SMTP as needed for your team. Google OAuth is outside this change.

## Ownership and retention

The signed-in document cookie holds a random nonce separate from the guest cookie. The server validates the Supabase identity and binds the nonce to that identity before using the existing hashed-token repository. The same nonce under another identity resolves to a different session, and the guest path cannot use the account cookie. Document data is still scoped to one expiring session and stored under the existing deny-by-default RLS configuration. Account data shown in the browser comes from a no-store server endpoint. Logout discards account cookies. Reset removes the currently authorized analysis. Guest documents are never attached to an account. Recovery uses isolated, short-lived cookies.

## Translation safety

English verified claims remain canonical. The translation endpoint reads an authorized ready summary, submits only source-matched prose, checks exact numbers and units, and requests independent verification before it returns a translation. Original evidence, medication fields and statuses remain intact. Unapproved or failed translations fall back to the original wording. A workspace caches successful translations by language for the lifetime of the mounted document. Language changes do not rerun extraction. Document chat normalizes multilingual questions for lexical retrieval and localizes supported responses and safety outcomes. All model calls reserve the existing quota.

This fictional-only prototype does not diagnose or prescribe. Translations and source matching do not establish clinical accuracy.
