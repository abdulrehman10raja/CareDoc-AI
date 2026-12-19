# API for Member 6

Use same-origin fetch, default cookies, no client storage of documents. All replies use Result<T> from src/contracts. Read data on ok, error.code on failure. JSON requests use application/json. Mutations require the browser Origin header. A setup 503 means the service has no active adapter or credentials.

| Operation | Input | Success |
|---|---|---|
| POST /api/session | {} | 200 expiresAt and HttpOnly cookie on creation |
| POST /api/documents | FormData file, type (discharge_summary or prescription), language en, fictionalConfirmed string true | 201 DocView |
| GET /api/documents/[id] | Document UUID | 200 DocView |
| POST /api/documents/[id]/advance | expectedVersion positive integer | 200 DocView |
| POST /api/documents/[id]/chat | question 1–600 characters and requestId UUID | 200 ChatAnswer |
| DELETE /api/session | No body | 200 deleted true, cookie cleared |
| GET /api/health | No body | 200 status ok when configured and DB reachable |

Send one advance at a time. On BUSY or VERSION_CONFLICT refetch and use bounded polling. Retain requestId for retries of the same question only. Reset before replacing a document. On 404 clear stale state and start over. On 429 respect the limit. Display 503/504 failures honestly. Do not emulate success. See implementation sections 5–8 for exact shapes and codes.
