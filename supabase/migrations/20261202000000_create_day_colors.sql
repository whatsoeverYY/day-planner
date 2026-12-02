begin;

create table public.planner_day_colors (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day_date date not null check (isfinite(day_date)),
  tone text not null check (tone in ('purple', 'blue', 'orange', 'pink', 'teal', 'green', 'yellow')),
  primary key (user_id, day_date)
);

alter table public.planner_day_colors enable row level security;
revoke all on table public.planner_day_colors from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.planner_day_colors to authenticated;

create policy planner_day_colors_owner
on public.planner_day_colors
for all
to authenticated
using ((select planner_private.is_owner()) and user_id = (select auth.uid()))
with check ((select planner_private.is_owner()) and user_id = (select auth.uid()));

commit;
