-- Bodhi (बोधि) — Supabase Schema Migration 002:
-- Per-user isolated Parikshan (Spaces), Source Texts, Files, LLM Chat/Artifacts & Bodhi Tutor sessions.
-- Run this SQL in Supabase Dashboard -> SQL Editor AFTER `001_bodhi_supabase_schema.sql`.
-- Also optionally create a PRIVATE Storage bucket named `bodhi-files` in Supabase Storage
-- for backing up uploaded PDFs, generated HTML/PDF/DOCX/CSV/MD files, and audio episodes.

-- 1. Parikshan Spaces (per-user isolated metadata + chat history + generated artifacts + exam packs)
create table if not exists public.spaces (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  accent text not null default '#f6b25e',
  default_language text not null default 'en-IN',
  meta_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_spaces_user on public.spaces (user_id, updated_at desc);

alter table public.spaces enable row level security;

create policy "spaces_select_own" on public.spaces
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "spaces_insert_own" on public.spaces
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "spaces_update_own" on public.spaces
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "spaces_delete_own" on public.spaces
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 2. Extracted source text per Space (owned strictly by user_id)
create table if not exists public.space_source_texts (
  space_id text not null references public.spaces (id) on delete cascade,
  source_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  filename text not null default 'source.pdf',
  extracted_text text not null default '',
  created_at timestamptz not null default now(),
  primary key (space_id, source_id)
);

create index if not exists idx_source_texts_user on public.space_source_texts (user_id);

alter table public.space_source_texts enable row level security;

create policy "source_texts_select_own" on public.space_source_texts
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "source_texts_insert_own" on public.space_source_texts
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "source_texts_update_own" on public.space_source_texts
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "source_texts_delete_own" on public.space_source_texts
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Uploaded PDFs & generated files metadata (mirrors private `bodhi-files` storage bucket)
create table if not exists public.space_files (
  id text primary key,
  space_id text not null references public.spaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('source_pdf', 'export', 'audio')),
  filename text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0,
  storage_path text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_space_files_user on public.space_files (user_id, space_id);

alter table public.space_files enable row level security;

create policy "space_files_select_own" on public.space_files
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "space_files_insert_own" on public.space_files
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "space_files_delete_own" on public.space_files
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 4. Bodhi Tutor sessions (per-user isolated)
create table if not exists public.tutor_sessions (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Tutor Session',
  language text not null default 'en-IN',
  session_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tutor_sessions_user on public.tutor_sessions (user_id, updated_at desc);

alter table public.tutor_sessions enable row level security;

create policy "tutor_sessions_select_own" on public.tutor_sessions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "tutor_sessions_insert_own" on public.tutor_sessions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "tutor_sessions_update_own" on public.tutor_sessions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "tutor_sessions_delete_own" on public.tutor_sessions
  for delete to authenticated
  using ((select auth.uid()) = user_id);
