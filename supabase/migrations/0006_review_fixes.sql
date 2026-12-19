-- MediPlate 0006: fixes from the code review (13 Dec 2026).
-- Safe to run more than once (drop ... if exists / create or replace / add column if not exists).
-- Run this BEFORE releasing the app version that uses profiles.region and delete_my_account().

-- ---------- ACC-1: dietitians can no longer insert care_links themselves ----------
-- Before: any dietitian could insert a row with status 'active', share_log true and any patient_id,
-- and so read a patient's log without their code or consent (also after the patient ended the link).
-- Codes are now only made by create_care_code() (0002). It is SECURITY DEFINER and owned by the
-- table owner, so it bypasses RLS and these grants and keeps working.
drop policy if exists "dietitian creates code" on public.care_links;
revoke insert on public.care_links from authenticated, anon;

-- ---------- ACC-2: only the patient pauses or resumes sharing ----------
-- Same guard as 0002, plus: the dietitian of a link may only end it (status -> 'revoked') and may
-- not change share_log. Before, a dietitian could turn sharing back on after the patient paused it.
-- The patient flows are unchanged: redeem_care_code() runs as the patient, and the patient's
-- switch and 'Stop sharing for good' are done by the patient.
create or replace function public.care_link_status_guard()
returns trigger language plpgsql as $$
begin
  if old.status = 'revoked' and new.status <> 'revoked' then
    raise exception 'This link was ended. Ask your dietitian for a new code.';
  end if;
  if old.status = 'active' and new.status = 'pending' then
    raise exception 'Not allowed';
  end if;
  if auth.uid() = old.dietitian_id and auth.uid() is distinct from old.patient_id
     and (new.share_log is distinct from old.share_log
          or (new.status is distinct from old.status and new.status <> 'revoked')) then
    raise exception 'Only the patient can turn sharing on or off';
  end if;
  return new;
end;
$$;
-- (the trigger care_link_status_guard from 0002 already calls this function)

-- ---------- ACC-9: the country the user shops in, so it comes back on a new phone ----------
-- null = not chosen yet (the app then uses 'uk').
alter table public.profiles add column if not exists region text check (region in ('uk', 'nl'));
-- The existing "own profile update" policy limits this to the user's own row.
grant update (region) on public.profiles to authenticated;

-- ---------- ACC-14: delete my account and all my data ----------
-- Deletes the signed-in user from auth.users. The on delete cascade foreign keys remove their
-- profile, food log, goals, saved meals, own products, own portions and care links.
-- Two references have no cascade and would block the delete, so they are cleared first:
-- goals a dietitian set for a patient (the patient keeps the target, now as their own) and
-- foods a user added (the food stays, without its author).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Not signed in';
  end if;
  update public.patient_goals set set_by = null where set_by = me;
  update public.foods set created_by = null where created_by = me;
  delete from auth.users where id = me;
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- SEA-2: hyphenated words in the generic food search ----------
-- Same function as 0005; only change: q is normalised like the food names
-- ('semi-skimmed milk' -> 'semi skimmed milk') before it is split into words, also in the
-- 'plain food first' ranking.
create or replace function public.search_generic(q text, src text, max_rows int default 20)
returns setof public.foods
language sql stable security invoker set search_path = public as $$
  with words as (
    select w from unnest(regexp_split_to_array(regexp_replace(lower(trim(q)), '[(),/-]', ' ', 'g'), '\s+')) as w where w <> ''
  )
  select f.*
    from foods f
   cross join lateral (
     select regexp_replace(lower(f.name || ' ' || coalesce(f.name_en, '')), '[(),/-]', ' ', 'g') as plain,
            split_part(regexp_replace(lower(f.name), '[(),/-]', ' ', 'g'), ' ', 1) as first1,
            split_part(regexp_replace(lower(coalesce(f.name_en, '')), '[(),/-]', ' ', 'g'), ' ', 1) as first2,
            trim(regexp_replace(regexp_replace(lower(split_part(f.name, ',', 1)), '[(),/-]', ' ', 'g'), '\s+', ' ', 'g')) as part1
   ) n
   where f.source = src and src in ('nevo', 'cofid')
     and (select count(*) from words) > 0
     and not exists (select 1 from words where position(words.w in n.plain) = 0)
   order by
     -- plural: "apples" -> apple, "tomatoes" -> tomato
     (select w from words limit 1) in (n.first1, n.first2, regexp_replace(n.first1, 's$', ''), regexp_replace(n.first2, 's$', ''),
                                       regexp_replace(n.first1, 'es$', ''), regexp_replace(n.first2, 'es$', '')) desc,
     -- the food itself before dishes made with it: "semi skimmed milk" -> "Milk, semi-skimmed" before "Custard, made up with ..."
     exists (select 1 from words where w in (n.first1, n.first2, regexp_replace(n.first1, 's$', ''), regexp_replace(n.first2, 's$', ''))) desc,
     not exists (select 1 from words where position(' ' || words.w in ' ' || n.plain) = 0) desc,
     -- the plain food before dishes: "Apples, eating, raw" before "Apple sauce" (CoFID: food, then details)
     -- (both sides normalised the same way, so 'stir fry' also matches 'Stir-fry, ...')
     trim(regexp_replace(regexp_replace(lower(q), '[(),/-]', ' ', 'g'), '\s+', ' ', 'g')) in (n.part1, regexp_replace(n.part1, 's$', ''), regexp_replace(n.part1, 'es$', '')) desc,
     -- the everyday kind of a plain food: chicken eggs, raw fruit and vegetables
     case when lower(f.name) like 'eggs, chicken, whole%' then 2 when lower(f.name) like '%, raw%' then 1 else 0 end desc,
     length(f.name)
   limit least(max_rows, 50);
$$;
grant execute on function public.search_generic(text, text, int) to anon, authenticated;
