begin;

alter table public.planner_activity_types add column archived_at timestamptz;
alter table public.planner_habit_types
  add column archived_at timestamptz,
  add column pauses jsonb not null default '[]'::jsonb;

-- Reapplying the owner setup must not bring back permanently deleted defaults.
create table planner_private.initialized_catalogs (
  user_id uuid primary key references auth.users (id) on delete cascade
);
revoke all on table planner_private.initialized_catalogs from public, anon, authenticated, service_role;
insert into planner_private.initialized_catalogs (user_id)
  select user_id from planner_private.owner
  union select user_id from public.planner_activity_types
  union select user_id from public.planner_habit_types;
create or replace function planner_private.seed_owner_item_catalog()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into planner_private.initialized_catalogs values (new.user_id) on conflict do nothing;
  if found then perform planner_private.seed_item_catalog(new.user_id); end if;
  return new;
end;
$$;

-- The catalog is the owner of these records. Only the lifecycle function can
-- delete a catalog row; the existing grants do not permit direct deletes.
alter table public.planner_events
  drop constraint planner_events_activity_type_fkey,
  add constraint planner_events_activity_type_fkey foreign key (user_id, activity)
    references public.planner_activity_types (user_id, id) on delete cascade;
alter table public.planner_checkins
  drop constraint planner_checkins_habit_type_fkey,
  add constraint planner_checkins_habit_type_fkey foreign key (user_id, habit)
    references public.planner_habit_types (user_id, id) on delete cascade;
alter table public.planner_challenges
  drop constraint planner_challenges_habit_type_fkey,
  add constraint planner_challenges_habit_type_fkey foreign key (user_id, habit_id)
    references public.planner_habit_types (user_id, id) on delete cascade;

create function planner_private.check_catalog_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.archived_at is not null then
    raise exception 'Catalog item is archived' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function planner_private.check_catalog_edit() from public, anon, authenticated, service_role;
create trigger planner_activity_types_edit before update of name, tone on public.planner_activity_types
for each row execute function planner_private.check_catalog_edit();
create trigger planner_habit_types_edit before update of name on public.planner_habit_types
for each row execute function planner_private.check_catalog_edit();

-- Writers share a parent-row lock with other writers. Archive/purge takes an
-- exclusive lock on that same row before checking counts or changing data.
create function planner_private.check_event_activity()
returns trigger language plpgsql set search_path = '' as $$
declare
  previous_activity text;
  activity record;
begin
  if tg_op = 'UPDATE' then previous_activity := old.activity; end if;
  for activity in
    select archived_at from public.planner_activity_types
    where user_id = new.user_id and id in (new.activity, previous_activity)
    order by id for share
  loop
    if activity.archived_at is not null then
      raise exception 'Activity type is archived' using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function planner_private.check_event_activity() from public, anon, authenticated, service_role;
create trigger planner_events_activity before insert or update on public.planner_events
for each row execute function planner_private.check_event_activity();

create function planner_private.check_challenge_habit()
returns trigger language plpgsql set search_path = '' as $$
declare
  archived timestamptz;
begin
  if new.habit_id is not null then
    select archived_at into archived from public.planner_habit_types
    where user_id = new.user_id and id = new.habit_id for share;
    if archived is not null then
      raise exception 'Habit is archived' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function planner_private.check_challenge_habit() from public, anon, authenticated, service_role;
create trigger planner_challenges_habit before insert or update on public.planner_challenges
for each row execute function planner_private.check_challenge_habit();

create or replace function planner_private.check_checkin_date()
returns trigger language plpgsql set search_path = '' as $$
declare
  target public.planner_checkins;
  habit_row public.planner_habit_types;
begin
  -- Account and catalog purges cascade even when the habit is in the bin.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  if tg_op = 'DELETE' then target := old; else target := new; end if;
  select * into habit_row from public.planner_habit_types
  where user_id = target.user_id and id = target.habit for share;
  if habit_row.archived_at is not null then
    raise exception 'Habit is archived' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.checkin_date > (statement_timestamp() at time zone 'Asia/Shanghai')::date then
    raise exception 'Check-in date cannot be in the future' using errcode = '23514';
  end if;
  if new.checkin_date < habit_row.start_date or exists (
    select 1 from jsonb_array_elements(habit_row.pauses) pause
    where new.checkin_date > (pause->>'from')::date
      and ((pause->>'to') is null or new.checkin_date < (pause->>'to')::date)
  ) then
    raise exception 'Habit was inactive on this date' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger planner_checkins_date on public.planner_checkins;
create trigger planner_checkins_date before insert or update or delete on public.planner_checkins
for each row execute function planner_private.check_checkin_date();

create function planner_private.catalog_lifecycle(p_kind text, p_id text, p_action text, p_expected jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account uuid := auth.uid();
  archived timestamptz;
  operation_time timestamptz;
  beijing_time timestamp;
  impact jsonb;
  total_events bigint := 0;
  future_events bigint := 0;
  total_checkins bigint := 0;
  total_challenges bigint := 0;
begin
  if not planner_private.is_owner() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('activity', 'habit')
    or p_action is null or p_action not in ('impact', 'archive', 'restore', 'purge') then
    raise exception 'Invalid catalog operation' using errcode = '22023';
  end if;

  if p_kind = 'activity' then
    select archived_at into archived from public.planner_activity_types
    where user_id = account and id = p_id for update;
  else
    select archived_at into archived from public.planner_habit_types
    where user_id = account and id = p_id for update;
  end if;
  if not found then
    if p_action = 'purge' then return null; end if;
    raise exception 'Catalog item does not exist' using errcode = 'P0002';
  end if;
  if (p_action = 'archive' and archived is not null) or (p_action = 'restore' and archived is null) then
    return null;
  end if;

  operation_time := clock_timestamp();
  beijing_time := operation_time at time zone 'Asia/Shanghai';
  if p_action = 'restore' then
    if p_kind = 'activity' then
      update public.planner_activity_types set archived_at = null where user_id = account and id = p_id;
    else
      update public.planner_habit_types set archived_at = null,
        pauses = jsonb_set(pauses, '{-1,to}', to_jsonb(beijing_time::date))
      where user_id = account and id = p_id;
    end if;
    return null;
  end if;

  if p_kind = 'activity' then
    select count(*), count(*) filter (where event_date + start_minute * interval '1 minute' > beijing_time)
      into total_events, future_events
    from public.planner_events where user_id = account and activity = p_id;
  else
    select count(*) into total_checkins from public.planner_checkins where user_id = account and habit = p_id;
    select count(*) into total_challenges from public.planner_challenges where user_id = account and habit_id = p_id;
  end if;
  impact := jsonb_build_object('events', total_events, 'futureEvents', future_events,
    'checkins', total_checkins, 'challenges', total_challenges);
  if p_action = 'impact' then return impact; end if;
  if impact is distinct from p_expected then
    raise exception 'CATALOG_IMPACT_CHANGED' using errcode = 'P0001';
  end if;

  if p_action = 'purge' then
    if p_kind = 'activity' then
      delete from public.planner_activity_types where user_id = account and id = p_id;
    else
      delete from public.planner_habit_types where user_id = account and id = p_id;
    end if;
  elsif p_kind = 'activity' then
    delete from public.planner_events where user_id = account and activity = p_id
      and event_date + start_minute * interval '1 minute' > beijing_time;
    update public.planner_activity_types set archived_at = operation_time where user_id = account and id = p_id;
  else
    update public.planner_habit_types set archived_at = operation_time,
      pauses = pauses || jsonb_build_object('from', beijing_time::date, 'to', null)
    where user_id = account and id = p_id;
  end if;
  return null;
end;
$$;
revoke all on function planner_private.catalog_lifecycle(text, text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function planner_private.catalog_lifecycle(text, text, text, jsonb) to authenticated;

create function public.planner_catalog_lifecycle(p_kind text, p_id text, p_action text, p_expected jsonb default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select planner_private.catalog_lifecycle(p_kind, p_id, p_action, p_expected);
$$;
revoke all on function public.planner_catalog_lifecycle(text, text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.planner_catalog_lifecycle(text, text, text, jsonb) to authenticated;

commit;
