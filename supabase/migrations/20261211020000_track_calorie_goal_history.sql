begin;

-- Keep existing clients' writes in sync while installing the trigger and backfilling.
lock table public.planner_calorie_goals in share row exclusive mode;

create table public.planner_calorie_goal_history (
  user_id uuid not null references auth.users (id) on delete cascade,
  effective_date date not null check (effective_date between date '0001-01-01' and date '9999-12-31'),
  -- A null value clears the target from this date onward.
  calories bigint check (calories between 1 and 9007199254740991),
  primary key (user_id, effective_date)
);

alter table public.planner_calorie_goal_history enable row level security;
revoke all on table public.planner_calorie_goal_history from public, anon, authenticated, service_role;
grant select on table public.planner_calorie_goal_history to authenticated;

create policy planner_calorie_goal_history_owner
on public.planner_calorie_goal_history
for select
to authenticated
using ((select planner_private.is_owner()) and user_id = (select auth.uid()));

-- Previously a single target applied to every date, with no start date recorded.
insert into public.planner_calorie_goal_history (user_id, effective_date, calories)
select user_id, date '0001-01-01', calories
from public.planner_calorie_goals;

create function planner_private.track_calorie_goal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  goal_user uuid;
  goal_calories bigint;
begin
  if tg_op = 'DELETE' then
    goal_user := old.user_id;
    -- A cascading account deletion must not create a fresh history row.
    if not exists (select 1 from auth.users where id = goal_user) then
      return null;
    end if;
  else
    goal_user := new.user_id;
    goal_calories := new.calories;
  end if;

  insert into public.planner_calorie_goal_history (user_id, effective_date, calories)
  values (goal_user, (statement_timestamp() at time zone 'Asia/Shanghai')::date, goal_calories)
  on conflict (user_id, effective_date) do update set calories = excluded.calories;
  return null;
end;
$$;
revoke all on function planner_private.track_calorie_goal() from public, anon, authenticated, service_role;

create trigger planner_calorie_goals_track_history
after insert or update or delete on public.planner_calorie_goals
for each row execute function planner_private.track_calorie_goal();

commit;
