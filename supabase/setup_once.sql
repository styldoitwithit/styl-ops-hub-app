-- =====================================================================
-- STYL OPS HUB — ONE-TIME SETUP (run this whole file once in Supabase → SQL Editor)
--   Part 1: creates the shared data table hub_kv
--   Part 2: personal logins + security (same as hub_auth.sql)
--   Part 3: makes Sandhiya (Employee ID S2026DEV30) the first admin so she can sign up
-- Safe to run again.
-- =====================================================================

-- ── Part 1: shared data table ─────────────────────────────────────────
create table if not exists public.hub_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.hub_kv enable row level security;
create index if not exists hub_kv_key_prefix on public.hub_kv (key text_pattern_ops);

-- ── Part 2: logins + security ─────────────────────────────────────────
-- ─────────────────────────────────────────────────────────────
-- 1. Accounts (one per person)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.hub_accounts (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  employee_id   text not null unique check (employee_id ~ '^[A-Z0-9_-]{2,32}$'),
  member_id     text not null unique check (member_id ~ '^[a-z0-9-]{1,40}$'),
  email         text not null,
  phone         text check (phone is null or phone ~ '^\+?[0-9]{10,15}$'),
  is_developer  boolean not null default false,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);
comment on table public.hub_accounts is
  'STYL OPS HUB logins: Employee ID → Supabase Auth user → team member (hub_kv member:<id>). Written only by the server.';

alter table public.hub_accounts enable row level security;
revoke all on public.hub_accounts from anon;
revoke insert, update, delete on public.hub_accounts from authenticated;
grant select on public.hub_accounts to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 2. Helper checks used by the security rules
--    (security definer = they can look at the tables without being blocked by RLS)
-- ─────────────────────────────────────────────────────────────
create or replace function public.hub_is_developer()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from hub_accounts where user_id = auth.uid() and is_developer);
$$;

-- signed in + linked to a team member who is still active
create or replace function public.hub_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from hub_accounts a
    join hub_kv k on k.key = 'member:' || a.member_id
    where a.user_id = auth.uid()
      and coalesce(k.value->>'active', 'true') <> 'false'
      and coalesce(k.value->>'removed', 'false') <> 'true'
  );
$$;

create or replace function public.hub_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from hub_accounts a
    join hub_kv k on k.key = 'member:' || a.member_id
    where a.user_id = auth.uid()
      and k.value->>'role' = 'admin'
      and coalesce(k.value->>'active', 'true') <> 'false'
      and coalesce(k.value->>'removed', 'false') <> 'true'
  );
$$;

-- Server-only: find an existing login by email (e.g. someone who already uses Google sign-in
-- on the main web app). Not callable from the browser.
create or replace function public.hub_user_id_by_email(p_email text)
returns uuid language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;

revoke all on function public.hub_is_developer()            from public, anon;
revoke all on function public.hub_is_member()               from public, anon;
revoke all on function public.hub_is_admin()                from public, anon;
revoke all on function public.hub_user_id_by_email(text)    from public, anon, authenticated;
grant execute on function public.hub_is_developer() to authenticated;
grant execute on function public.hub_is_member()    to authenticated;
grant execute on function public.hub_is_admin()     to authenticated;
grant execute on function public.hub_user_id_by_email(text) to service_role;

drop policy if exists hub_accounts_read on public.hub_accounts;
create policy hub_accounts_read on public.hub_accounts for select to authenticated
  using (user_id = (select auth.uid()) or (select public.hub_is_developer()));

-- ─────────────────────────────────────────────────────────────
-- 3. Lock down the shared data table
-- ─────────────────────────────────────────────────────────────
drop policy if exists hub_kv_read   on public.hub_kv;
drop policy if exists hub_kv_insert on public.hub_kv;
drop policy if exists hub_kv_update on public.hub_kv;
drop policy if exists hub_kv_delete on public.hub_kv;

revoke all on public.hub_kv from anon;
grant select, insert, update, delete on public.hub_kv to authenticated;

create policy hub_kv_read on public.hub_kv for select to authenticated
  using ((select public.hub_is_member()));

-- team members (member:<id>) can only be added/changed/removed by admins
create policy hub_kv_insert on public.hub_kv for insert to authenticated
  with check ((select public.hub_is_member()) and (key not like 'member:%' or (select public.hub_is_admin())));
create policy hub_kv_update on public.hub_kv for update to authenticated
  using ((select public.hub_is_member()) and (key not like 'member:%' or (select public.hub_is_admin())))
  with check ((select public.hub_is_member()) and (key not like 'member:%' or (select public.hub_is_admin())));
create policy hub_kv_delete on public.hub_kv for delete to authenticated
  using ((select public.hub_is_member()) and (key not like 'member:%' or (select public.hub_is_admin())));

-- keys are short and values bounded, so one bad client can't fill the database
alter table public.hub_kv drop constraint if exists hub_kv_key_len;
alter table public.hub_kv add constraint hub_kv_key_len check (char_length(key) between 1 and 200);
alter table public.hub_kv drop constraint if exists hub_kv_value_size;
alter table public.hub_kv add constraint hub_kv_value_size check (pg_column_size(value) < 200000);

-- ─────────────────────────────────────────────────────────────
-- 4. Audit log (written only by the server; readable only by developers)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.hub_auth_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  event       text not null check (event in (
                'login_success', 'login_failed', 'login_locked',
                'signup', 'signup_failed', 'password_reset_requested', 'password_changed',
                'logout', 'account_deleted', 'push_enabled')),
  employee_id text,
  user_id     uuid,
  ip          text,
  user_agent  text,
  detail      text
);
create index if not exists hub_auth_events_created_idx  on public.hub_auth_events (created_at desc);
create index if not exists hub_auth_events_emp_idx      on public.hub_auth_events (employee_id, event, created_at desc);
create index if not exists hub_auth_events_ip_idx       on public.hub_auth_events (ip, event, created_at desc);

alter table public.hub_auth_events enable row level security;
revoke all on public.hub_auth_events from anon;
revoke insert, update, delete on public.hub_auth_events from authenticated;
grant select on public.hub_auth_events to authenticated;
drop policy if exists hub_auth_events_dev_read on public.hub_auth_events;
create policy hub_auth_events_dev_read on public.hub_auth_events for select to authenticated
  using ((select public.hub_is_developer()));

-- keep the log small: delete entries older than 180 days
create or replace function public.hub_purge_old_auth_events()
returns void language sql security definer set search_path = public as $$
  delete from hub_auth_events where created_at < now() - interval '180 days';
$$;
revoke all on function public.hub_purge_old_auth_events() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- 5. Phone notifications (Web Push) — one row per device
-- ─────────────────────────────────────────────────────────────
create table if not exists public.hub_push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  endpoint   text not null unique check (endpoint ~ '^https://'),
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists hub_push_user_idx on public.hub_push_subscriptions (user_id);
alter table public.hub_push_subscriptions enable row level security;
revoke all on public.hub_push_subscriptions from anon;
revoke insert, update on public.hub_push_subscriptions from authenticated;
grant select, delete on public.hub_push_subscriptions to authenticated;
drop policy if exists hub_push_own_read on public.hub_push_subscriptions;
drop policy if exists hub_push_own_delete on public.hub_push_subscriptions;
create policy hub_push_own_read   on public.hub_push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy hub_push_own_delete on public.hub_push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));

-- ── Part 3: first admin (can then add everyone else on the Team page) ──
insert into public.hub_kv (key, value) values (
  'member:sandhiya',
  jsonb_build_object(
    'id', 'sandhiya', 'name', 'Sandhiya', 'role', 'admin',
    'title', 'Administrator', 'dept', 'Management', 'reportsTo', '',
    'active', true, 'color', '#4d6b5a', 'phone', '',
    'email', 'sandhiya.styl@gmail.com', 'employeeId', 'S2026DEV30',
    'joined', to_char(now(), 'YYYY-MM-DD'))
)
on conflict (key) do update
  set value = public.hub_kv.value || jsonb_build_object('role', 'admin', 'active', true,
              'email', 'sandhiya.styl@gmail.com', 'employeeId', 'S2026DEV30'),
      updated_at = now();

-- check: should show one row → Sandhiya | admin | S2026DEV30
select key, value->>'name' as name, value->>'role' as role, value->>'employeeId' as employee_id
from public.hub_kv where key = 'member:sandhiya';
