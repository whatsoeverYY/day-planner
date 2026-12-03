begin;

alter table public.planner_activity_types
  add column show_duration boolean not null default false;

grant insert (show_duration), update (show_duration)
  on table public.planner_activity_types to authenticated;

create or replace trigger planner_activity_types_edit
before update of name, tone, show_duration on public.planner_activity_types
for each row execute function planner_private.check_catalog_edit();

commit;
