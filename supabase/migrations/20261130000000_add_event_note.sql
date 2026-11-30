begin;

alter table public.planner_events
  add column note text not null default '';

grant update (note) on table public.planner_events to authenticated;

commit;
