-- STYL OPS HUB — team sync table
-- Run once in Supabase → SQL Editor (project: styl-ops-hub).
-- Creates ONE new isolated table; it does not touch clients/tasks/prospects or any existing table.
--
-- Security note: the app signs people in with a shared Company ID + password (demo-style login),
-- so this table is readable/writable with the public (publishable) key. Use it for the team demo /
-- dummy data only. Before storing real client data, move to Supabase Auth with per-user RLS.

create table if not exists public.hub_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

comment on table public.hub_kv is
  'Key/value sync store for the STYL OPS HUB PWA (presence, messages, sales, clients, tasks). Isolated from the main app tables.';

alter table public.hub_kv enable row level security;

drop policy if exists hub_kv_read on public.hub_kv;
drop policy if exists hub_kv_insert on public.hub_kv;
drop policy if exists hub_kv_update on public.hub_kv;
drop policy if exists hub_kv_delete on public.hub_kv;

create policy hub_kv_read   on public.hub_kv for select to anon, authenticated using (true);
create policy hub_kv_insert on public.hub_kv for insert to anon, authenticated with check (true);
create policy hub_kv_update on public.hub_kv for update to anon, authenticated using (true) with check (true);
create policy hub_kv_delete on public.hub_kv for delete to anon, authenticated using (true);

create index if not exists hub_kv_key_prefix on public.hub_kv (key text_pattern_ops);
