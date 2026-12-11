begin;

create table public.planner_foods (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80 and name ~ '[^[:space:]]'),
  amount double precision not null check (amount > 0 and amount < 'Infinity'::double precision),
  unit text not null check (unit in ('份', '个', '克', 'ml')),
  calories double precision not null check (calories >= 0 and calories < 'Infinity'::double precision),
  meals text[] not null check (
    cardinality(meals) between 1 and 4 and array_ndims(meals) = 1
    and meals <@ array['breakfast', 'lunch', 'dinner', 'snack']
  ),
  rating text not null check (rating in ('recommended', 'sometimes', 'avoid', 'unrated')),
  primary key (user_id, id)
);

-- Entries keep the serving used at confirmation, independently of the food list.
create table public.planner_meal_entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  meal_date date not null check (meal_date between date '0001-01-01' and date '9999-12-31'),
  meal text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  name text not null check (char_length(name) between 1 and 80 and name ~ '[^[:space:]]'),
  unit text not null check (unit in ('份', '个', '克', 'ml')),
  base_amount double precision not null check (base_amount > 0 and base_amount < 'Infinity'::double precision),
  base_calories double precision not null check (base_calories >= 0 and base_calories < 'Infinity'::double precision),
  amount double precision not null check (amount > 0 and amount < 'Infinity'::double precision),
  primary key (user_id, id)
);

create index planner_meal_entries_owner_date_idx on public.planner_meal_entries (user_id, meal_date, id);

create table public.planner_calorie_goals (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  calories bigint not null check (calories between 1 and 9007199254740991)
);

alter table public.planner_foods enable row level security;
alter table public.planner_meal_entries enable row level security;
alter table public.planner_calorie_goals enable row level security;

revoke all on table public.planner_foods, public.planner_meal_entries, public.planner_calorie_goals
  from public, anon, authenticated, service_role;
grant select, insert, delete on table public.planner_foods, public.planner_meal_entries to authenticated;
grant update (name, amount, unit, calories, meals, rating) on table public.planner_foods to authenticated;
grant update (meal_date, meal, amount) on table public.planner_meal_entries to authenticated;
grant select, insert, update, delete on table public.planner_calorie_goals to authenticated;

create policy planner_foods_owner
on public.planner_foods
for all
to authenticated
using ((select planner_private.is_owner()) and user_id = (select auth.uid()))
with check ((select planner_private.is_owner()) and user_id = (select auth.uid()));

create policy planner_meal_entries_owner
on public.planner_meal_entries
for all
to authenticated
using ((select planner_private.is_owner()) and user_id = (select auth.uid()))
with check (
  (select planner_private.is_owner()) and user_id = (select auth.uid())
  and meal_date <= (statement_timestamp() at time zone 'Asia/Shanghai')::date
);

create policy planner_calorie_goals_owner
on public.planner_calorie_goals
for all
to authenticated
using ((select planner_private.is_owner()) and user_id = (select auth.uid()))
with check ((select planner_private.is_owner()) and user_id = (select auth.uid()));

commit;
