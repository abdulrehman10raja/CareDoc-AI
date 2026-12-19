-- ============================================================================
-- ROLLBACK SCRIPT FOR 001_init.sql
-- WARNING: Destructive! Drops all CareDoc AI tables and data.
-- Do NOT run automatically or against shared/demo databases without approval.
-- ============================================================================

-- drop index if exists public.session_expiry;
-- drop index if exists public.chat_doc_at;
-- drop index if exists public.stage_doc_at;

-- drop table if exists public.ai_budget cascade;
-- drop table if exists public.chat_messages cascade;
-- drop table if exists public.stage_events cascade;
-- drop table if exists public.documents cascade;
-- drop table if exists public.sessions cascade;
