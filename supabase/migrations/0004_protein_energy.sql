-- MediPlate 0004: protein and calories as optional extras (12 Dec 2026).

-- energy for NEVO foods (kcal per 100 g; NEVO column ENERCC)
alter table public.foods add column if not exists energy_kcal numeric;

-- the new trackers, so patient_goals can reference them; targets are [placeholder]
insert into public.goals (id, name, nutrient, unit, direction, default_target) values
  ('protein', 'Protein',  'protein_g',   'g',    'min', 60),
  ('energy',  'Calories', 'energy_kcal', 'kcal', 'max', 2000)
on conflict (id) do nothing;

-- recreate the search so its result includes the new column
drop function if exists public.search_nevo(text, int);
create or replace function public.search_nevo(q text, max_rows int default 20)
returns setof public.foods
language sql stable security invoker set search_path = public as $$
  with words as (
    select w from unnest(regexp_split_to_array(lower(trim(q)), '\s+')) as w where w <> ''
  )
  select f.*
    from foods f
   where f.source = 'nevo'
     and (select count(*) from words) > 0
     and not exists (
       select 1 from words
        where position(words.w in lower(f.name || ' ' || coalesce(f.name_en, ''))) = 0
     )
   order by
     -- 1. the first word typed is the first word of the name ("Appel m schil" before "Appelflap")
     (select w from words limit 1) in (split_part(lower(f.name), ' ', 1), split_part(lower(coalesce(f.name_en, '')), ' ', 1)) desc,
     -- 2. every word typed starts a word in the name ("apple" is not "pineapple")
     not exists (
       select 1 from words
        where position(' ' || words.w in ' ' || regexp_replace(lower(f.name || ' ' || coalesce(f.name_en, '')), '[(),/-]', ' ', 'g')) = 0
     ) desc,
     -- 3. shorter, simpler names first
     length(f.name)
   limit least(max_rows, 50);
$$;
grant execute on function public.search_nevo(text, int) to anon, authenticated;
