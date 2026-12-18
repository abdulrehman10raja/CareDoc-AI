-- CareDoc AI v3.0 — Initial Schema, Constraints, Indexes, and RLS
-- Do NOT run automatically against shared/remote databases without explicit approval.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint sessions_token_hash_len_chk check (char_length(token_hash) = 64),
  constraint sessions_expiry_after_create_chk check (expires_at > created_at)
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.sessions(id) on delete cascade,
  name text not null,
  file_hash text not null,
  doc_type text not null check (doc_type in ('discharge_summary', 'prescription')),
  language text not null check (language in ('en', 'ur', 'roman_ur')),
  stage text not null check (stage in ('parsed', 'extracted', 'verified', 'ready', 'failed')),
  version integer not null default 1 check (version >= 1),
  evidence jsonb not null,
  candidate jsonb,
  verified jsonb,
  summary jsonb,
  error jsonb,
  lease_id uuid,
  lease_until timestamptz,
  stage_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint docs_name_len_chk check (char_length(name) between 1 and 255),
  constraint docs_file_hash_len_chk check (char_length(file_hash) = 64),
  constraint docs_attempts_nonneg_chk check (stage_attempts >= 0),
  constraint docs_lease_pair_chk check (
    (lease_id is null and lease_until is null)
    or (lease_id is not null and lease_until is not null)
  ),
  -- Note: stage = 'ready' reuses the document lease for chat serialization (claim_chat/commit_chat),
  -- whereas stage = 'failed' must never hold a lease.
  constraint docs_failed_no_lease_chk check (
    stage <> 'failed' or (lease_id is null and lease_until is null)
  ),
  constraint docs_evidence_array_chk check (
    jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 120
  ),
  constraint docs_ready_summary_chk check (
    stage <> 'ready' or summary is not null
  )
);

create table if not exists public.stage_events (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  stage text not null check (stage in ('parse', 'extract', 'verify', 'correct', 'simplify')),
  state text not null check (state in ('running', 'completed', 'failed')),
  message text not null check (char_length(message) between 1 and 600),
  elapsed_ms integer check (elapsed_ms is null or elapsed_ms >= 0),
  at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  request_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  kind text check (kind is null or kind in ('grounded', 'not_found', 'refused', 'urgent', 'error')),
  evidence_ids jsonb not null default '[]'::jsonb,
  at timestamptz not null default now(),
  unique (document_id, request_id, role),
  constraint chat_text_len_chk check (
    (role = 'user' and char_length(text) between 1 and 600)
    or (role = 'assistant' and char_length(text) between 1 and 1200)
  ),
  constraint chat_evidence_array_chk check (
    jsonb_typeof(evidence_ids) = 'array' and jsonb_array_length(evidence_ids) <= 120
  )
);

create table if not exists public.ai_budget (
  day date primary key,
  calls integer not null default 0 check (calls >= 0)
);

create index if not exists stage_doc_at on public.stage_events(document_id, at, id);
create index if not exists chat_doc_at on public.chat_messages(document_id, at, id);
create index if not exists session_expiry on public.sessions(expires_at);

-- Row-Level Security: enabled on every table with no permissive policies.
alter table public.sessions enable row level security;
alter table public.documents enable row level security;
alter table public.stage_events enable row level security;
alter table public.chat_messages enable row level security;
alter table public.ai_budget enable row level security;

-- Restrict direct table privileges to service_role only.
revoke all on table public.sessions from public, anon, authenticated;
revoke all on table public.documents from public, anon, authenticated;
revoke all on table public.stage_events from public, anon, authenticated;
revoke all on table public.chat_messages from public, anon, authenticated;
revoke all on table public.ai_budget from public, anon, authenticated;

grant all on table public.sessions to service_role;
grant all on table public.documents to service_role;
grant all on table public.stage_events to service_role;
grant all on table public.chat_messages to service_role;
grant all on table public.ai_budget to service_role;
