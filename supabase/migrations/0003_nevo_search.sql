-- MediPlate 0003: generic foods from NEVO (RIVM), searchable from the app (12 Dec 2026).

alter table public.foods add column if not exists food_group text;

-- NEVO data is public reference data: the app may read it without an account too.
-- (Signed-in users keep reading all foods via the policy from 0001; foods added by
-- users stay invisible to anonymous visitors.)
grant select on public.foods to anon;
drop policy if exists "foods read nevo" on public.foods;
create policy "foods read nevo" on public.foods for select to anon using (source = 'nevo');

-- Search NEVO by name (Dutch or English): every word must occur. Shorter, simpler names
-- first ("Appel" before "Appelmoes met suiker").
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
