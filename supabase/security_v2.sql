-- =====================================================================
-- STYL OPS HUB — security v2 (run once in Supabase → SQL Editor; safe to run again)
--
-- Moves the team's permission rules INTO the database, so they hold even if someone
-- bypasses the app and talks to the database directly with their own login:
--   1. Read rules per role   (employees only see their own deals, leave reasons are private, …)
--   2. Write rules per role  (a trigger refuses changes a role isn't allowed to make)
--   3. Private leave details (reason / comments / decision note) split into leavep:<id>
--   4. Change history        (every update and delete is kept in hub_kv_history → nothing is lost)
--   5. Server-side timestamps for the app's "download only what changed" sync
-- The server functions (Netlify) use the service role and are not affected.
-- Everything runs in one transaction: if any line fails, nothing changes.
-- =====================================================================
begin;

-- ─────────────────────────────────────────────────────────────
-- 1. Who am I? (helpers used by the rules below)
-- ─────────────────────────────────────────────────────────────
create or replace function public.hub_me()
returns text language sql stable security definer set search_path = public as $$
  select a.member_id
  from hub_accounts a
  join hub_kv k on k.key = 'member:' || a.member_id
  where a.user_id = auth.uid()
    and coalesce(k.value->>'active', 'true') <> 'false'
    and coalesce(k.value->>'removed', 'false') <> 'true'
  limit 1;
$$;

create or replace function public.hub_member(p_id text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from hub_kv where key = 'member:' || p_id;
$$;

create or replace function public.hub_role()
returns text language sql stable security definer set search_path = public as $$
  select public.hub_member(public.hub_me())->>'role';
$$;

create or replace function public.hub_is_lead()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.hub_role() in ('admin', 'manager'), false);
$$;

-- admins manage everyone; managers manage people who report to them
create or replace function public.hub_manages(p_target text)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.hub_role()
    when 'admin' then true
    when 'manager' then coalesce(public.hub_member(p_target)->>'reportsTo', '') = public.hub_me()
    else false end;
$$;

-- who may approve this person's leave: admins (not their own), and managers for employees
-- who report to them or who have no manager set
create or replace function public.hub_can_approve_for(p_target text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_target is distinct from public.hub_me() and case public.hub_role()
    when 'admin' then true
    when 'manager' then (
      coalesce(public.hub_member(p_target)->>'reportsTo', '') = public.hub_me()
      or (coalesce(public.hub_member(p_target)->>'role', '') = 'employee'
          and coalesce(public.hub_member(public.hub_member(p_target)->>'reportsTo')->>'role', '') not in ('admin', 'manager')))
    else false end;
$$;

revoke all on function public.hub_me(), public.hub_member(text), public.hub_role(), public.hub_is_lead(),
  public.hub_manages(text), public.hub_can_approve_for(text) from public, anon;
grant execute on function public.hub_me(), public.hub_member(text), public.hub_role(), public.hub_is_lead(),
  public.hub_manages(text), public.hub_can_approve_for(text) to authenticated;

-- ─────────────────────────────────────────────────────────────
-- 2. Read rules
-- ─────────────────────────────────────────────────────────────
drop policy if exists hub_kv_read on public.hub_kv;
create policy hub_kv_read on public.hub_kv for select to authenticated using (
  (select public.hub_is_member()) and (
    case split_part(key, ':', 1)
      -- sales deals: managers/admins see all; employees only the deals they own or created
      when 'deal'   then (select public.hub_is_lead()) or value->>'owner' = (select public.hub_me()) or value->>'createdBy' = (select public.hub_me())
      -- private leave details: the person themself and managers/admins
      when 'leavep' then (select public.hub_is_lead()) or value->>'user' = (select public.hub_me())
      -- sign-in log: admins all, managers their team, employees their own
      when 'hist'   then (select public.hub_role()) = 'admin' or value->>'user' = (select public.hub_me()) or public.hub_manages(value->>'user')
      -- meetings: the people in it, whoever scheduled it, and managers/admins
      when 'meet'   then (select public.hub_is_lead()) or value->>'createdBy' = (select public.hub_me()) or coalesce(value->'people', '[]'::jsonb) ? (select public.hub_me())
      -- activity about deals/meetings follows the same rule as the item (it can mention deal values)
      when 'act'    then (select public.hub_is_lead()) or value->>'user' = (select public.hub_me()) or coalesce(value->'ref'->>'type', '') not in ('deal', 'meet')
      -- everything else (team list, presence, clients, tasks, OKRs, leave dates, chat) is shared with the team
      else true
    end));

-- writes: must be an active member; the detailed checks are in the trigger below
drop policy if exists hub_kv_insert on public.hub_kv;
drop policy if exists hub_kv_update on public.hub_kv;
drop policy if exists hub_kv_delete on public.hub_kv;
create policy hub_kv_insert on public.hub_kv for insert to authenticated with check ((select public.hub_is_member()));
create policy hub_kv_update on public.hub_kv for update to authenticated using ((select public.hub_is_member())) with check ((select public.hub_is_member()));
create policy hub_kv_delete on public.hub_kv for delete to authenticated using ((select public.hub_is_member()));

-- ─────────────────────────────────────────────────────────────
-- 3. Write rules (trigger) — refuses anything a role isn't allowed to do
-- ─────────────────────────────────────────────────────────────
create or replace function public.hub_kv_a_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  me     text := public.hub_me();
  role   text := public.hub_role();
  lead   boolean := role in ('admin', 'manager');
  admin  boolean := role = 'admin';
  k      text := coalesce(new.key, old.key);
  prefix text := split_part(k, ':', 1);
  v      jsonb := case when tg_op = 'DELETE' then null else new.value end;
  o      jsonb := case when tg_op = 'INSERT' then null else old.value end;
  op     text := tg_op;
begin
  -- server (service role), SQL editor and the trigger's own writes have no signed-in user: allowed
  if auth.uid() is null or current_setting('hub.internal', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if me is null then raise exception 'Not an active team member' using errcode = '42501'; end if;

  -- an upsert on an existing key arrives as INSERT first: let the UPDATE step do the checks
  if op = 'INSERT' and exists (select 1 from hub_kv where key = new.key) then
    return new;
  end if;
  if op = 'UPDATE' and new.key <> old.key then raise exception 'Keys cannot be renamed' using errcode = '42501'; end if;

  if prefix in ('member', 'meta') then
    if not admin then raise exception 'Only admins can change the team list' using errcode = '42501'; end if;

  elsif prefix = 'presence' then
    if k <> 'presence:' || me then raise exception 'You can only update your own status' using errcode = '42501'; end if;

  elsif prefix = 'hist' then
    if op <> 'INSERT' or v->>'user' is distinct from me then
      if not admin then raise exception 'Sign-in history cannot be changed' using errcode = '42501'; end if;
    end if;

  elsif prefix = 'act' then
    if op <> 'INSERT' or v->>'user' is distinct from me then
      if not admin then raise exception 'The activity log cannot be changed' using errcode = '42501'; end if;
    end if;

  elsif prefix = 'msg' then
    if op = 'INSERT' then
      if v->>'user' is distinct from me then raise exception 'Messages must be sent as yourself' using errcode = '42501'; end if;
      if v->>'channel' = 'announcements' and not lead then raise exception 'Only managers and admins can post announcements' using errcode = '42501'; end if;
    elsif not (admin or o->>'user' = me) then
      raise exception 'You can only change your own messages' using errcode = '42501';
    end if;

  elsif prefix = 'client' then
    if op = 'DELETE' then
      if not admin then raise exception 'Only admins can delete clients' using errcode = '42501'; end if;
    elsif not lead then raise exception 'Only managers and admins can change clients' using errcode = '42501';
    end if;

  elsif prefix = 'deal' then
    if op = 'DELETE' then
      if not lead then raise exception 'Only managers and admins can delete deals' using errcode = '42501'; end if;
    elsif op = 'INSERT' then
      if not lead and (v->>'owner' is distinct from me or v->>'createdBy' is distinct from me) then
        raise exception 'New deals must be yours' using errcode = '42501'; end if;
    else
      if not (lead or o->>'owner' = me or o->>'createdBy' = me) then raise exception 'Not your deal' using errcode = '42501'; end if;
      if not lead and v->>'owner' is distinct from o->>'owner' then raise exception 'Only managers can reassign deals' using errcode = '42501'; end if;
    end if;

  elsif prefix = 'task' then
    if op = 'DELETE' then
      if not (lead or o->>'createdBy' = me) then raise exception 'You cannot delete this task' using errcode = '42501'; end if;
    elsif op = 'INSERT' then
      if v->>'createdBy' is distinct from me then raise exception 'Tasks must be created as yourself' using errcode = '42501'; end if;
    else
      if not (admin or o->>'assignee' = me or o->>'createdBy' = me or public.hub_manages(o->>'assignee')) then
        raise exception 'You cannot change this task' using errcode = '42501'; end if;
      -- approving (marking an approved task done) is for admins, or the assignee's manager — never yourself
      if v->>'approvedBy' is distinct from o->>'approvedBy' and v->>'approvedBy' is not null
         and not (v->>'approvedBy' = me and (admin or (public.hub_manages(o->>'assignee') and o->>'assignee' <> me))) then
        raise exception 'You cannot approve this task' using errcode = '42501'; end if;
    end if;

  elsif prefix = 'okr' then
    if not (lead or (coalesce(o->>'owner', me) = me and coalesce(v->>'owner', me) = me)) then
      raise exception 'You can only change your own objectives' using errcode = '42501'; end if;

  elsif prefix = 'leave' then
    if op = 'DELETE' then
      if not admin then raise exception 'Leave records cannot be deleted' using errcode = '42501'; end if;
    elsif op = 'INSERT' then
      if v->>'user' is distinct from me or v->>'status' is distinct from 'pending' then
        raise exception 'Leave requests must be your own and start as pending' using errcode = '42501'; end if;
    else
      if v->>'user' is distinct from o->>'user' then raise exception 'Leave cannot be moved to someone else' using errcode = '42501'; end if;
      if v->>'status' is distinct from o->>'status' then
        if v->>'status' = 'cancelled' and (o->>'user' = me or admin) then null;            -- withdraw your own / admin cancels
        elsif v->>'status' in ('approved', 'rejected') and o->>'status' = 'pending' and public.hub_can_approve_for(o->>'user') then null;
        else raise exception 'You cannot make this leave decision' using errcode = '42501';
        end if;
      elsif not (o->>'user' = me or lead) then
        raise exception 'You cannot change this leave request' using errcode = '42501';
      elsif not lead and o->>'status' <> 'pending'
        and (v - 'reason' - 'comments' - 'decisionNote' - 'updatedAt' - 'updatedBy')
            is distinct from (o - 'reason' - 'comments' - 'decisionNote' - 'updatedAt' - 'updatedBy') then
        raise exception 'A decided leave can only get comments — cancel it and request again to change it' using errcode = '42501';
      end if;
    end if;

  elsif prefix = 'leavep' then
    if not admin then raise exception 'Private leave details are saved automatically' using errcode = '42501'; end if;

  elsif prefix = 'meet' then
    if op = 'DELETE' then
      if not admin then raise exception 'Only admins can delete meetings' using errcode = '42501'; end if;
    elsif op = 'INSERT' then
      if v->>'createdBy' is distinct from me then raise exception 'Meetings must be scheduled as yourself' using errcode = '42501'; end if;
    elsif not (lead or o->>'createdBy' = me) then
      raise exception 'Only whoever scheduled the meeting (or a manager) can change it' using errcode = '42501';
    end if;

  else
    if not admin then raise exception 'Unknown data type' using errcode = '42501'; end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ─────────────────────────────────────────────────────────────
-- 4. Private leave details: reason / comments / decision note live in leavep:<id>
--    (only the person and managers/admins can read that row)
-- ─────────────────────────────────────────────────────────────
create or replace function public.hub_kv_b_leave_split()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  priv jsonb := '{}'::jsonb;
  f    text;
begin
  if new.key not like 'leave:%' then return new; end if;
  foreach f in array array['reason', 'comments', 'decisionNote'] loop
    if new.value ? f then priv := priv || jsonb_build_object(f, new.value->f); end if;
  end loop;
  if priv <> '{}'::jsonb then
    perform set_config('hub.internal', 'on', true);    -- this write is the database's own, not the user's
    insert into hub_kv (key, value, updated_at)
    values ('leavep:' || substr(new.key, 7), priv || jsonb_build_object('id', substr(new.key, 7), 'user', new.value->'user'), now())
    on conflict (key) do update set value = hub_kv.value || excluded.value, updated_at = now();
    perform set_config('hub.internal', 'off', true);
  end if;
  new.value := new.value - 'reason' - 'comments' - 'decisionNote';
  return new;
end $$;

-- ─────────────────────────────────────────────────────────────
-- 5. Server clock for "updated_at" (the app syncs only what changed since its last check)
-- ─────────────────────────────────────────────────────────────
create or replace function public.hub_kv_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- BEFORE triggers run in name order: guard → leave split → timestamp
drop trigger if exists hub_kv_a_guard on public.hub_kv;
create trigger hub_kv_a_guard before insert or update or delete on public.hub_kv
  for each row execute function public.hub_kv_a_guard();
drop trigger if exists hub_kv_b_leave_split on public.hub_kv;
create trigger hub_kv_b_leave_split before insert or update on public.hub_kv
  for each row execute function public.hub_kv_b_leave_split();
drop trigger if exists hub_kv_touch on public.hub_kv;
create trigger hub_kv_touch before insert or update on public.hub_kv
  for each row execute function public.hub_kv_touch();
create index if not exists hub_kv_updated_at_idx on public.hub_kv (updated_at);

-- move the private details of leave already in the database
update public.hub_kv set value = value where key like 'leave:%' and (value ? 'reason' or value ? 'comments' or value ? 'decisionNote');

-- ─────────────────────────────────────────────────────────────
-- 6. Change history: the old version of every changed or deleted item is kept
--    (status pings and sign-in entries are skipped — they change constantly)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.hub_kv_history (
  id          bigint generated always as identity primary key,
  key         text not null,
  old_value   jsonb,
  action      text not null check (action in ('UPDATE', 'DELETE')),
  changed_by  text,
  changed_at  timestamptz not null default now()
);
create index if not exists hub_kv_history_key_idx on public.hub_kv_history (key, changed_at desc);
alter table public.hub_kv_history enable row level security;
revoke all on public.hub_kv_history from anon, authenticated;
grant select on public.hub_kv_history to authenticated;
drop policy if exists hub_kv_history_read on public.hub_kv_history;
create policy hub_kv_history_read on public.hub_kv_history for select to authenticated
  using ((select public.hub_is_developer()) or (select public.hub_is_admin()));

create or replace function public.hub_kv_history_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.key like 'presence:%' or old.key like 'hist:%' then return null; end if;
  if tg_op = 'UPDATE' and new.value = old.value then return null; end if;
  insert into hub_kv_history (key, old_value, action, changed_by)
  values (old.key, old.value, tg_op, coalesce(public.hub_me(), case when auth.uid() is null then 'server' else auth.uid()::text end));
  return null;
end $$;
drop trigger if exists hub_kv_history_log on public.hub_kv;
create trigger hub_kv_history_log after update or delete on public.hub_kv
  for each row execute function public.hub_kv_history_log();

-- keep history for 1 year
create or replace function public.hub_purge_old_history()
returns void language sql security definer set search_path = public as $$
  delete from hub_kv_history where changed_at < now() - interval '365 days';
$$;
revoke all on function public.hub_purge_old_history() from public, anon, authenticated;

-- trigger functions are never called directly
revoke all on function public.hub_kv_a_guard(), public.hub_kv_b_leave_split(), public.hub_kv_history_log() from public, anon, authenticated;

commit;

select 'security v2 ready' as status,
       (select count(*) from pg_trigger where tgrelid = 'public.hub_kv'::regclass and not tgisinternal) as triggers;
