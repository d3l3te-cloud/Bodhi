-- Bodhi (बोधि) — Fix Supabase 403 "permission denied for table ... (42501)"
-- Run this in Supabase Dashboard -> SQL Editor once!
-- Ensures the server-side `service_role` can read/write all Bodhi tables cleanly.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to service_role;

-- Ensure anon/authenticated can read shared cache tables (RLS policies still apply!)
grant select on table public.kaushal_stacks, public.griha_guides to anon, authenticated;
