begin;

alter table public.planner_foods
  add column net_amount double precision,
  add column net_unit text,
  add constraint planner_food_serving_measurement check (
    (net_amount is null and net_unit is null)
    or (
      unit in ('份', '个') and net_unit is not null and net_unit in ('克', 'ml')
      and net_amount is not null and net_amount > 0 and net_amount < 'Infinity'::double precision
    )
  );

alter table public.planner_meal_entries
  add column base_net_amount double precision,
  add column net_amount double precision,
  add column net_unit text,
  add column by_net boolean not null default false,
  add constraint planner_entry_serving_measurement check (
    (base_net_amount is null and net_amount is null and net_unit is null and not by_net)
    or (
      unit in ('份', '个') and net_unit is not null and net_unit in ('克', 'ml')
      and base_net_amount is not null and base_net_amount > 0 and base_net_amount < 'Infinity'::double precision
      and net_amount is not null and net_amount > 0 and net_amount < 'Infinity'::double precision
    )
  );

grant update (net_amount, net_unit) on public.planner_foods to authenticated;
-- Preserve the original quantity and measurement unit on historical entries.
grant update (net_amount, by_net) on public.planner_meal_entries to authenticated;

commit;
