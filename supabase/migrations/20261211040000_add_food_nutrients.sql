begin;

-- Both values describe the listed serving. NULL means unknown, distinct from 0 g.
alter table public.planner_foods
  add column protein_grams double precision
    check (protein_grams >= 0 and protein_grams < 'Infinity'::double precision),
  add column carbs_grams double precision
    check (carbs_grams >= 0 and carbs_grams < 'Infinity'::double precision);

grant update (protein_grams, carbs_grams) on table public.planner_foods to authenticated;

commit;
