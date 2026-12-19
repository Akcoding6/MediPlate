-- MediPlate: patient <-> dietitian linking (12 Dec 2026).

-- A dietitian creates a short code for a new patient. Generated in the database so codes are
-- unique and only dietitian accounts can make them. No 0/O/1/I to avoid typing mistakes.
create or replace function public.create_care_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  new_code text;
begin
  if not exists (select 1 from profiles where id = auth.uid() and role = 'dietitian') then
    raise exception 'Only dietitian accounts can create codes';
  end if;
  loop
    new_code := '';
    for i in 1..6 loop
      new_code := new_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    begin
      insert into care_links (dietitian_id, code) values (auth.uid(), new_code);
      return new_code;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
end;
$$;
revoke execute on function public.create_care_code() from public, anon;
grant execute on function public.create_care_code() to authenticated;

-- Redeeming: normalise spaces/dashes the patient might type ("abc-123").
create or replace function public.redeem_care_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare link_id uuid;
begin
  update care_links
     set patient_id = auth.uid(), status = 'active', share_log = true
   where code = upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g'))
     and status = 'pending' and patient_id is null and dietitian_id <> auth.uid()
   returning id into link_id;
  if link_id is null then
    raise exception 'Invalid or already used code';
  end if;
  return link_id;
end;
$$;
revoke execute on function public.redeem_care_code(text) from public, anon;
grant execute on function public.redeem_care_code(text) to authenticated;

-- A patient may see the name of their own dietitian.
create policy "patient reads own dietitian" on public.profiles for select using (
  exists (select 1 from public.care_links l where l.patient_id = auth.uid() and l.dietitian_id = profiles.id and l.status = 'active')
);

-- A dietitian may see the name of linked patients even while sharing is paused
-- (so the dashboard can say who paused); the log itself stays hidden then.
create policy "dietitian reads linked patient name" on public.profiles for select using (
  exists (select 1 from public.care_links l where l.dietitian_id = auth.uid() and l.patient_id = profiles.id and l.status = 'active')
);

-- A revoked link stays revoked (a new code is needed to link again); pending is only left via
-- redeem_care_code().
create or replace function public.care_link_status_guard()
returns trigger language plpgsql as $$
begin
  if old.status = 'revoked' and new.status <> 'revoked' then
    raise exception 'This link was ended. Ask your dietitian for a new code.';
  end if;
  if old.status = 'active' and new.status = 'pending' then
    raise exception 'Not allowed';
  end if;
  return new;
end;
$$;
create trigger care_link_status_guard before update on public.care_links
  for each row execute function public.care_link_status_guard();