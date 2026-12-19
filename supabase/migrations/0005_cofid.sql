-- MediPlate 0005: UK generic foods from CoFID 2021 (McCance and Widdowson's, OHID,
-- Open Government Licence v3.0), next to the Dutch NEVO foods (12 Dec 2026).

-- allow the new source
alter table public.foods drop constraint if exists foods_source_check;
alter table public.foods add constraint foods_source_check
  check (source in ('nevo', 'cofid', 'openfoodfacts', 'gs1', 'user'));

-- anyone may read the public reference foods (NEVO and CoFID), not foods added by users
drop policy if exists "foods read nevo" on public.foods;
drop policy if exists "foods read reference" on public.foods;
create policy "foods read reference" on public.foods for select to anon using (source in ('nevo', 'cofid'));

-- Search one reference database by name: every word must occur.
-- Order: the first word typed is the first word of the name (also as plural: "apple" ->
-- "Apples, eating, raw"), then every word starts a word, then the plain food, then shorter names.
create or replace function public.search_generic(q text, src text, max_rows int default 20)
returns setof public.foods
language sql stable security invoker set search_path = public as $$
  with words as (
    select w from unnest(regexp_split_to_array(lower(trim(q)), '\s+')) as w where w <> ''
  )
  select f.*
    from foods f
   cross join lateral (
     select regexp_replace(lower(f.name || ' ' || coalesce(f.name_en, '')), '[(),/-]', ' ', 'g') as plain,
            split_part(regexp_replace(lower(f.name), '[(),/-]', ' ', 'g'), ' ', 1) as first1,
            split_part(regexp_replace(lower(coalesce(f.name_en, '')), '[(),/-]', ' ', 'g'), ' ', 1) as first2
   ) n
   where f.source = src and src in ('nevo', 'cofid')
     and (select count(*) from words) > 0
     and not exists (select 1 from words where position(words.w in n.plain) = 0)
   order by
     -- plural: "apples" -> apple, "tomatoes" -> tomato
     (select w from words limit 1) in (n.first1, n.first2, regexp_replace(n.first1, 's$', ''), regexp_replace(n.first2, 's$', ''),
                                       regexp_replace(n.first1, 'es$', ''), regexp_replace(n.first2, 'es$', '')) desc,
     not exists (select 1 from words where position(' ' || words.w in ' ' || n.plain) = 0) desc,
     -- the plain food before dishes: "Apples, eating, raw" before "Apple sauce" (CoFID: food, then details)
     trim(lower(q)) in (trim(lower(split_part(f.name, ',', 1))), regexp_replace(trim(lower(split_part(f.name, ',', 1))), 's$', ''),
                        regexp_replace(trim(lower(split_part(f.name, ',', 1))), 'es$', '')) desc,
     -- the everyday kind of a plain food: chicken eggs, raw fruit and vegetables
     case when lower(f.name) like 'eggs, chicken, whole%' then 2 when lower(f.name) like '%, raw%' then 1 else 0 end desc,
     length(f.name)
   limit least(max_rows, 50);
$$;
grant execute on function public.search_generic(text, text, int) to anon, authenticated;
