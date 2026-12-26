-- Bodhi (बोधि) — Supabase Schema for Phases 1, 2 & 3
-- Run this SQL in your Supabase Dashboard -> SQL Editor (or via supabase db query)
-- Covers:
--   1. Google OAuth user profiles (public.users_profile)
--   2. Kaushal shared skill-stack cache (public.kaushal_stacks) + per-user progress & certificates
--   3. Griha shared task/guide cache (public.griha_guides) + per-user progress
--
-- Security:
--   - RLS is enabled on EVERY table.
--   - User-owned tables use `TO authenticated` + `(select auth.uid()) = user_id` (and WITH CHECK on writes).
--   - Shared cache tables (kaushal_stacks, griha_guides) are readable by authenticated & anon users
--     so repeated skill/task requests never waste LLM tokens; writes happen server-side via service_role.

-- 1. User Profiles (populated from Google OAuth)
create table if not exists public.users_profile (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  avatar_url text not null default '',
  role text not null default 'learner' check (role in ('learner', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.users_profile enable row level security;

create policy "users_profile_select_own" on public.users_profile
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "users_profile_insert_own" on public.users_profile
  for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "users_profile_update_own" on public.users_profile
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- 2. Kaushal: Shared Cached Tech Skill Stacks (0 tokens on repeat requests!)
create table if not exists public.kaushal_stacks (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  level text not null default 'beginner',
  language text not null default 'en-IN',
  modules_json jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  usage_count integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists idx_kaushal_stacks_slug on public.kaushal_stacks (slug);
create index if not exists idx_kaushal_stacks_usage on public.kaushal_stacks (usage_count desc);

alter table public.kaushal_stacks enable row level security;

create policy "kaushal_stacks_public_read" on public.kaushal_stacks
  for select to anon, authenticated
  using (true);

-- 3. Kaushal: Per-User Module Progress & Quiz Scores
create table if not exists public.kaushal_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  stack_slug text not null references public.kaushal_stacks (slug) on delete cascade,
  passed_modules jsonb not null default '[]'::jsonb,
  quiz_scores jsonb not null default '{}'::jsonb,
  final_test_score integer,
  updated_at timestamptz not null default now(),
  unique (user_id, stack_slug)
);

create index if not exists idx_kaushal_progress_user on public.kaushal_progress (user_id);

alter table public.kaushal_progress enable row level security;

create policy "kaushal_progress_select_own" on public.kaushal_progress
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "kaushal_progress_insert_own" on public.kaushal_progress
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "kaushal_progress_update_own" on public.kaushal_progress
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 4. Kaushal: Verifiable Basics Certificates
create table if not exists public.kaushal_certificates (
  cert_id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  learner_name text not null,
  stack_slug text not null references public.kaushal_stacks (slug) on delete cascade,
  stack_title text not null,
  score integer not null check (score >= 70 and score <= 100),
  issued_at timestamptz not null default now()
);

create index if not exists idx_kaushal_certs_user on public.kaushal_certificates (user_id);

alter table public.kaushal_certificates enable row level security;

create policy "kaushal_certs_select_own" on public.kaushal_certificates
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "kaushal_certs_insert_own" on public.kaushal_certificates
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- 5. Griha: Shared Cached Recipes & Safe Home Guides (0 tokens on repeat requests!)
create table if not exists public.griha_guides (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  task_type text not null check (task_type in ('general', 'recipe', 'repair')),
  title text not null,
  risk_level text not null default 'safe' check (risk_level in ('safe', 'low_risk', 'refused')),
  reviewed boolean not null default false,
  guide_json jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  usage_count integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists idx_griha_guides_slug on public.griha_guides (slug);
create index if not exists idx_griha_guides_type on public.griha_guides (task_type);

alter table public.griha_guides enable row level security;

create policy "griha_guides_public_read" on public.griha_guides
  for select to anon, authenticated
  using (true);

-- 6. Griha: Per-User Task Completion & Feedback
create table if not exists public.griha_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  guide_slug text not null references public.griha_guides (slug) on delete cascade,
  checked_steps jsonb not null default '[]'::jsonb,
  completed boolean not null default false,
  feedback text not null default '',
  updated_at timestamptz not null default now(),
  unique (user_id, guide_slug)
);

create index if not exists idx_griha_progress_user on public.griha_progress (user_id);

alter table public.griha_progress enable row level security;

create policy "griha_progress_select_own" on public.griha_progress
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "griha_progress_insert_own" on public.griha_progress
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "griha_progress_update_own" on public.griha_progress
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
