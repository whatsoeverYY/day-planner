begin;

-- Existing calorie-only goals and their dates stay intact. A current goal
-- needs at least one target, while a history row with all targets null clears it.
alter table public.planner_calorie_goals
  alter column calories drop not null,
  add column protein_grams double precision
    check (protein_grams > 0 and protein_grams < 'Infinity'::double precision),
  add column carbs_grams double precision
    check (carbs_grams > 0 and carbs_grams < 'Infinity'::double precision),
  add constraint planner_calorie_goals_has_target
    check (calories is not null or protein_grams is not null or carbs_grams is not null);

alter table public.planner_calorie_goal_history
  add column protein_grams double precision
    check (protein_grams > 0 and protein_grams < 'Infinity'::double precision),
  add column carbs_grams double precision
    check (carbs_grams > 0 and carbs_grams < 'Infinity'::double precision);

create or replace function planner_private.track_calorie_goal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  goal public.planner_calorie_goals%rowtype;
begin
  if tg_op = 'DELETE' then
    -- A cascading account deletion must not create a fresh history row.
    if not exists (select 1 from auth.users where id = old.user_id) then
      return null;
    end if;
    goal.user_id := old.user_id;
  else
    goal := new;
  end if;

  insert into public.planner_calorie_goal_history
    (user_id, effective_date, calories, protein_grams, carbs_grams)
  values
    (goal.user_id, (statement_timestamp() at time zone 'Asia/Shanghai')::date,
     goal.calories, goal.protein_grams, goal.carbs_grams)
  on conflict (user_id, effective_date) do update set
    calories = excluded.calories,
    protein_grams = excluded.protein_grams,
    carbs_grams = excluded.carbs_grams;
  return null;
end;
$$;

-- Like base_calories, these snapshots are insert-only for authenticated users.
-- Historical entries have no reliable nutrient values and stay null.
alter table public.planner_meal_entries
  add column base_protein_grams double precision
    check (base_protein_grams >= 0 and base_protein_grams < 'Infinity'::double precision),
  add column base_carbs_grams double precision
    check (base_carbs_grams >= 0 and base_carbs_grams < 'Infinity'::double precision);

commit;
