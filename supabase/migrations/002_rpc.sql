-- CareDoc AI v3.0 — Atomic Database RPC Functions
-- Explicit schema names, fixed search_path, row locks (FOR UPDATE), and service_role-only EXECUTE.
-- Do NOT run automatically against shared/remote databases without explicit approval.

create or replace function public._build_doc_payload(p_doc_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id,
    'name', d.name,
    'type', d.doc_type,
    'language', d.language,
    'stage', d.stage,
    'version', d.version,
    'busy', (d.lease_id is not null and d.lease_until > now()),
    'evidence', d.evidence,
    'candidate', d.candidate,
    'verified', d.verified,
    'summary', d.summary,
    'error', d.error,
    'events', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id::text,
          'stage', e.stage,
          'state', e.state,
          'at', e.at,
          'message', e.message,
          'elapsedMs', e.elapsed_ms
        )
        order by e.at asc, e.id asc
      )
      from (
        select id, stage, state, at, message, elapsed_ms
        from public.stage_events
        where document_id = d.id
        order by at asc, id asc
        limit 100
      ) e
    ), '[]'::jsonb),
    'chat', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id::text,
          'role', c.role,
          'text', c.text,
          'kind', c.kind,
          'evidenceIds', c.evidence_ids,
          'at', c.at
        )
        order by c.at asc, c.id asc
      )
      from (
        select id, role, text, kind, evidence_ids, at
        from public.chat_messages
        where document_id = d.id
        order by at asc, id asc
        limit 100
      ) c
    ), '[]'::jsonb)
  )
  from public.documents d
  where d.id = p_doc_id;
$$;

create or replace function public.get_document(
  p_session_id uuid,
  p_doc_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc_id uuid;
begin
  if p_session_id is null or p_doc_id is null then
    return null;
  end if;

  select d.id
  into v_doc_id
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now();

  if not found then
    return null;
  end if;

  return public._build_doc_payload(v_doc_id);
end;
$$;

create or replace function public.create_document(
  p_session_id uuid,
  p_name text,
  p_file_hash text,
  p_doc_type text,
  p_language text,
  p_evidence jsonb,
  p_events jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session_id uuid;
  v_doc_id uuid;
  v_event jsonb;
begin
  if p_session_id is null
     or p_name is null or char_length(p_name) not between 1 and 255
     or p_file_hash is null or char_length(p_file_hash) <> 64
     or p_doc_type not in ('discharge_summary', 'prescription')
     or p_language not in ('en', 'ur', 'roman_ur')
     or p_evidence is null or jsonb_typeof(p_evidence) <> 'array'
     or jsonb_array_length(p_evidence) > 120
     or p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'CAREDOC:INTERNAL_ERROR';
  end if;

  select id
  into v_session_id
  from public.sessions
  where id = p_session_id
    and expires_at > now()
  for update;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if exists (
    select 1
    from public.documents
    where session_id = p_session_id
  ) then
    raise exception 'CAREDOC:RESET_REQUIRED';
  end if;

  insert into public.documents (
    session_id,
    name,
    file_hash,
    doc_type,
    language,
    stage,
    version,
    evidence
  )
  values (
    p_session_id,
    p_name,
    p_file_hash,
    p_doc_type,
    p_language,
    'parsed',
    1,
    p_evidence
  )
  returning id into v_doc_id;

  for v_event in
    select value from jsonb_array_elements(p_events)
  loop
    insert into public.stage_events (
      id,
      document_id,
      stage,
      state,
      message,
      elapsed_ms,
      at
    )
    values (
      coalesce(nullif(v_event->>'id', '')::uuid, gen_random_uuid()),
      v_doc_id,
      v_event->>'stage',
      v_event->>'state',
      v_event->>'message',
      case
        when v_event->>'elapsedMs' is null then null
        else (v_event->>'elapsedMs')::integer
      end,
      coalesce((v_event->>'at')::timestamptz, now())
    );
  end loop;

  return public._build_doc_payload(v_doc_id);
end;
$$;

create or replace function public.claim_stage(
  p_session_id uuid,
  p_doc_id uuid,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_lease_id uuid;
  v_attempts integer;
  v_event_stage text;
begin
  if p_session_id is null or p_doc_id is null or p_expected_version is null or p_expected_version < 1 then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if v_doc.stage in ('ready', 'failed') then
    raise exception 'CAREDOC:NOT_READY';
  end if;

  if v_doc.version <> p_expected_version then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  if v_doc.lease_id is not null and v_doc.lease_until > now() then
    raise exception 'CAREDOC:BUSY';
  end if;

  v_event_stage := case v_doc.stage
    when 'parsed' then 'extract'
    when 'extracted' then 'verify'
    when 'verified' then 'simplify'
    else null
  end;

  if v_event_stage is null then
    raise exception 'CAREDOC:NOT_READY';
  end if;

  v_lease_id := gen_random_uuid();
  v_attempts := v_doc.stage_attempts + 1;

  update public.documents
  set lease_id = v_lease_id,
      lease_until = now() + interval '120 seconds',
      stage_attempts = v_attempts,
      updated_at = now()
  where id = p_doc_id;

  insert into public.stage_events (
    document_id,
    stage,
    state,
    message,
    elapsed_ms,
    at
  )
  values (
    p_doc_id,
    v_event_stage,
    'running',
    v_event_stage || ' started',
    null,
    now()
  );

  return jsonb_build_object(
    'leaseId', v_lease_id,
    'attempt', v_attempts,
    'doc', public._build_doc_payload(p_doc_id)
  );
end;
$$;

create or replace function public.commit_stage(
  p_session_id uuid,
  p_doc_id uuid,
  p_lease_id uuid,
  p_expected_version integer,
  p_next_stage text,
  p_candidate jsonb,
  p_verified jsonb,
  p_summary jsonb,
  p_events jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_event jsonb;
begin
  if p_session_id is null or p_doc_id is null or p_lease_id is null
     or p_expected_version is null or p_expected_version < 1
     or p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'CAREDOC:INTERNAL_ERROR';
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if v_doc.version <> p_expected_version then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  if v_doc.lease_id is distinct from p_lease_id or v_doc.lease_until is null or v_doc.lease_until <= now() then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  if not (
    (v_doc.stage = 'parsed' and p_next_stage = 'extracted')
    or (v_doc.stage = 'extracted' and p_next_stage = 'verified')
    or (v_doc.stage = 'verified' and p_next_stage = 'ready' and p_summary is not null)
  ) then
    raise exception 'CAREDOC:NOT_READY';
  end if;

  update public.documents
  set stage = p_next_stage,
      version = v_doc.version + 1,
      candidate = case when p_next_stage = 'extracted' then p_candidate else candidate end,
      verified = case when p_next_stage = 'verified' then p_verified else verified end,
      summary = case when p_next_stage = 'ready' then p_summary else summary end,
      error = null,
      lease_id = null,
      lease_until = null,
      stage_attempts = 0,
      updated_at = now()
  where id = p_doc_id;

  for v_event in
    select value from jsonb_array_elements(p_events)
  loop
    insert into public.stage_events (
      id,
      document_id,
      stage,
      state,
      message,
      elapsed_ms,
      at
    )
    values (
      coalesce(nullif(v_event->>'id', '')::uuid, gen_random_uuid()),
      p_doc_id,
      v_event->>'stage',
      v_event->>'state',
      v_event->>'message',
      case
        when v_event->>'elapsedMs' is null then null
        else (v_event->>'elapsedMs')::integer
      end,
      coalesce((v_event->>'at')::timestamptz, now())
    );
  end loop;

  return public._build_doc_payload(p_doc_id);
end;
$$;

create or replace function public.fail_stage(
  p_session_id uuid,
  p_doc_id uuid,
  p_lease_id uuid,
  p_expected_version integer,
  p_error jsonb,
  p_terminal boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_is_terminal boolean;
  v_event_stage text;
begin
  if p_session_id is null or p_doc_id is null or p_lease_id is null
     or p_expected_version is null or p_error is null then
    raise exception 'CAREDOC:INTERNAL_ERROR';
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if v_doc.version <> p_expected_version or v_doc.lease_id is distinct from p_lease_id then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  v_is_terminal := coalesce(p_terminal, false) or (v_doc.stage_attempts >= 2);
  v_event_stage := case v_doc.stage
    when 'parsed' then 'extract'
    when 'extracted' then 'verify'
    when 'verified' then 'simplify'
    else 'extract'
  end;

  update public.documents
  set lease_id = null,
      lease_until = null,
      error = p_error,
      stage = case when v_is_terminal then 'failed' else stage end,
      updated_at = now()
  where id = p_doc_id;

  insert into public.stage_events (
    document_id,
    stage,
    state,
    message,
    elapsed_ms,
    at
  )
  values (
    p_doc_id,
    v_event_stage,
    'failed',
    coalesce(nullif(left(p_error->>'message', 600), ''), 'stage failed'),
    null,
    now()
  );
end;
$$;

create or replace function public.claim_chat(
  p_session_id uuid,
  p_doc_id uuid,
  p_request_id uuid,
  p_question text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_user_text text;
  v_asst public.chat_messages%rowtype;
  v_question_count integer;
  v_lease_id uuid;
begin
  if p_session_id is null or p_doc_id is null or p_request_id is null
     or p_question is null or char_length(p_question) not between 1 and 600 then
    raise exception 'CAREDOC:INTERNAL_ERROR';
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if v_doc.stage <> 'ready' then
    raise exception 'CAREDOC:NOT_READY';
  end if;

  select text
  into v_user_text
  from public.chat_messages
  where document_id = p_doc_id
    and request_id = p_request_id
    and role = 'user';

  if found and v_user_text is distinct from p_question then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  select *
  into v_asst
  from public.chat_messages
  where document_id = p_doc_id
    and request_id = p_request_id
    and role = 'assistant';

  if found then
    return jsonb_build_object(
      'existing',
      jsonb_build_object(
        'id', v_asst.id::text,
        'kind', v_asst.kind,
        'text', v_asst.text,
        'evidenceIds', v_asst.evidence_ids
      )
    );
  end if;

  if v_doc.lease_id is not null and v_doc.lease_until > now() then
    raise exception 'CAREDOC:BUSY';
  end if;

  if v_user_text is null then
    select count(*)::integer
    into v_question_count
    from public.chat_messages
    where document_id = p_doc_id
      and role = 'user';

    if v_question_count >= 20 then
      raise exception 'CAREDOC:RATE_LIMIT';
    end if;

    insert into public.chat_messages (
      document_id,
      request_id,
      role,
      text,
      kind,
      evidence_ids,
      at
    )
    values (
      p_doc_id,
      p_request_id,
      'user',
      p_question,
      null,
      '[]'::jsonb,
      now()
    );
  end if;

  v_lease_id := gen_random_uuid();

  update public.documents
  set lease_id = v_lease_id,
      lease_until = now() + interval '120 seconds',
      updated_at = now()
  where id = p_doc_id;

  return jsonb_build_object(
    'leaseId', v_lease_id,
    'doc', public._build_doc_payload(p_doc_id)
  );
end;
$$;

create or replace function public.commit_chat(
  p_session_id uuid,
  p_doc_id uuid,
  p_request_id uuid,
  p_lease_id uuid,
  p_answer jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
  v_answer_id uuid;
begin
  if p_session_id is null or p_doc_id is null or p_request_id is null
     or p_lease_id is null or p_answer is null then
    raise exception 'CAREDOC:INTERNAL_ERROR';
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if not found then
    raise exception 'CAREDOC:NOT_FOUND';
  end if;

  if v_doc.stage <> 'ready' then
    raise exception 'CAREDOC:NOT_READY';
  end if;

  if v_doc.lease_id is distinct from p_lease_id or v_doc.lease_until is null or v_doc.lease_until <= now() then
    raise exception 'CAREDOC:VERSION_CONFLICT';
  end if;

  v_answer_id := coalesce(nullif(p_answer->>'id', '')::uuid, gen_random_uuid());

  insert into public.chat_messages (
    id,
    document_id,
    request_id,
    role,
    text,
    kind,
    evidence_ids,
    at
  )
  values (
    v_answer_id,
    p_doc_id,
    p_request_id,
    'assistant',
    p_answer->>'text',
    p_answer->>'kind',
    coalesce(p_answer->'evidenceIds', '[]'::jsonb),
    now()
  );

  update public.documents
  set lease_id = null,
      lease_until = null,
      updated_at = now()
  where id = p_doc_id;

  return jsonb_build_object(
    'id', v_answer_id::text,
    'kind', p_answer->>'kind',
    'text', p_answer->>'text',
    'evidenceIds', coalesce(p_answer->'evidenceIds', '[]'::jsonb)
  );
end;
$$;

create or replace function public.release_chat(
  p_session_id uuid,
  p_doc_id uuid,
  p_request_id uuid,
  p_lease_id uuid,
  p_error jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents%rowtype;
begin
  if p_session_id is null or p_doc_id is null or p_request_id is null or p_lease_id is null then
    return;
  end if;

  select d.*
  into v_doc
  from public.documents d
  join public.sessions s on s.id = d.session_id
  where d.id = p_doc_id
    and s.id = p_session_id
    and s.expires_at > now()
  for update of d;

  if found and v_doc.lease_id is not distinct from p_lease_id then
    update public.documents
    set lease_id = null,
        lease_until = null,
        updated_at = now()
    where id = p_doc_id;
  end if;
end;
$$;

create or replace function public.reserve_ai_call(
  p_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date;
  v_calls integer;
begin
  if p_limit is null or p_limit <= 0 then
    return false;
  end if;

  v_day := (now() at time zone 'utc')::date;

  insert into public.ai_budget (day, calls)
  values (v_day, 1)
  on conflict (day) do update
    set calls = public.ai_budget.calls + 1
    where public.ai_budget.calls < p_limit
  returning calls into v_calls;

  return found;
end;
$$;

create or replace function public.cleanup_expired(
  p_limit integer default 50
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_deleted integer;
begin
  v_limit := greatest(1, least(coalesce(p_limit, 50), 500));

  with target as (
    select id
    from public.sessions
    where expires_at <= now()
    order by expires_at asc
    limit v_limit
  ),
  deleted as (
    delete from public.sessions s
    using target t
    where s.id = t.id
    returning s.id
  )
  select count(*)::integer into v_deleted from deleted;

  return coalesce(v_deleted, 0);
end;
$$;

-- Restrict EXECUTE on all RPCs to service_role only.
revoke all on function public._build_doc_payload(uuid) from public, anon, authenticated;
revoke all on function public.get_document(uuid, uuid) from public, anon, authenticated;
revoke all on function public.create_document(uuid, text, text, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.claim_stage(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.commit_stage(uuid, uuid, uuid, integer, text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fail_stage(uuid, uuid, uuid, integer, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.claim_chat(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.commit_chat(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.release_chat(uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.reserve_ai_call(integer) from public, anon, authenticated;
revoke all on function public.cleanup_expired(integer) from public, anon, authenticated;

grant execute on function public.get_document(uuid, uuid) to service_role;
grant execute on function public.create_document(uuid, text, text, text, text, jsonb, jsonb) to service_role;
grant execute on function public.claim_stage(uuid, uuid, integer) to service_role;
grant execute on function public.commit_stage(uuid, uuid, uuid, integer, text, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.fail_stage(uuid, uuid, uuid, integer, jsonb, boolean) to service_role;
grant execute on function public.claim_chat(uuid, uuid, uuid, text) to service_role;
grant execute on function public.commit_chat(uuid, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.release_chat(uuid, uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.reserve_ai_call(integer) to service_role;
grant execute on function public.cleanup_expired(integer) to service_role;
