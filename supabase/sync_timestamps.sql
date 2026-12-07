-- STYL OPS HUB — run once in Supabase → SQL Editor (safe to run again).
-- The app now downloads only rows changed since its last check, using hub_kv.updated_at.
-- This makes the database stamp that time itself, so a phone with a wrong clock can't hide its changes.

create or replace function public.hub_kv_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists hub_kv_touch on public.hub_kv;
create trigger hub_kv_touch
  before insert or update on public.hub_kv
  for each row execute function public.hub_kv_touch();

create index if not exists hub_kv_updated_at_idx on public.hub_kv (updated_at);

select 'sync timestamps ready' as status;
