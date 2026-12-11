begin;

alter table public.planner_foods
  add column note text not null default '';

grant update (note) on table public.planner_foods to authenticated;

commit;
