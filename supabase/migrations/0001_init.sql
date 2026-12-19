-- MediPlate initial schema (phase 0).
-- Run in the Supabase SQL editor of an EU-region project, or with the Supabase CLI.
-- Values marked [placeholder] still need medical review.

-- ---------- Profiles ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'patient' check (role in ('patient', 'dietitian')),
  display_name text,
  created_at timestamptz not null default now()
);

-- ---------- Goals (conditions) ----------
create table public.goals (
  id text primary key,
  name text not null,
  nutrient text not null,           -- column name in public.foods
  unit text not null,
  direction text not null check (direction in ('max', 'min', 'avoid')),
  default_target numeric,           -- [placeholder] until reviewed
  medically_reviewed boolean not null default false
);

insert into public.goals (id, name, nutrient, unit, direction, default_target) values
  ('salt',   'Less salt',         'salt_g',       'g',  'max',   6),
  ('chol',   'Lower cholesterol', 'sat_fat_g',    'g',  'max',   20),
  ('sugar',  'Blood sugar',       'carbs_g',      'g',  'max',   200),
  ('kidney', 'Kidney diet',       'potassium_mg', 'mg', 'max',   2000),
  ('gout',   'Gout',              'purines_mg',   'mg', 'max',   400),
  ('gluten', 'Gluten-free',       'contains_gluten', '', 'avoid', 0),
  ('fiber',  'More fibre',        'fiber_g',      'g',  'min',   30),
  ('preg',   'Pregnancy',         'folate_ug',    'µg', 'min',   400);

-- ---------- Foods ----------
create table public.foods (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('nevo', 'openfoodfacts', 'gs1', 'user')),
  source_id text not null,          -- NEVO code, barcode, ...
  barcode text,
  name text not null,
  name_en text,
  brand text,
  image_url text,
  serving_desc text,
  serving_g numeric,
  -- nutrients per 100 g / 100 ml; null = unknown (never count unknown as 0)
  salt_g numeric,
  sat_fat_g numeric,
  carbs_g numeric,
  sugars_g numeric,
  fiber_g numeric,
  protein_g numeric,
  potassium_mg numeric,
  phosphorus_mg numeric,
  purines_mg numeric,
  folate_ug numeric,
  contains_gluten boolean,
  verified boolean not null default false,
  created_by uuid references auth.users (id),
  updated_at timestamptz not null default now(),
  unique (source, source_id)
);
create index foods_barcode_idx on public.foods (barcode);
create index foods_name_idx on public.foods using gin (to_tsvector('dutch', name));

-- ---------- Care links (patient <-> dietitian) ----------
create table public.care_links (
  id uuid primary key default gen_random_uuid(),
  dietitian_id uuid not null references auth.users (id) on delete cascade,
  patient_id uuid references auth.users (id) on delete cascade,  -- null until the code is used
  code text not null unique,
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  share_log boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Patient targets ----------
create table public.patient_goals (
  patient_id uuid not null references auth.users (id) on delete cascade,
  goal_id text not null references public.goals (id),
  rank int not null default 0,              -- 0 = main goal
  target numeric,
  set_by uuid references auth.users (id),  -- null = patient / default
  updated_at timestamptz not null default now(),
  primary key (patient_id, goal_id)
);

-- ---------- Food log ----------
-- The app works offline first: every row has the app's own id (client_id), and a snapshot
-- of the product, so the log stays correct even if the product data changes later.
create table public.food_logs (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id text not null,
  food_id uuid references public.foods (id),    -- set once products live in our own database
  product jsonb not null,                       -- snapshot: name, brand, per100 values, unit
  eaten_on date not null default current_date,
  meal text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  grams numeric not null check (grams > 0),     -- grams or ml
  portion jsonb,                                -- e.g. {"label":"slice","count":2}
  group_id text,                                -- set when logged as part of a saved meal
  group_name text,
  created_at timestamptz not null default now(),
  unique (patient_id, client_id)
);
create index food_logs_patient_day_idx on public.food_logs (patient_id, eaten_on);

-- ---------- Saved meals ----------
create table public.saved_meals (
  patient_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id text not null,
  name text not null,
  items jsonb not null,                         -- [{key, product, amount}]
  updated_at timestamptz not null default now(),
  primary key (patient_id, client_id)
);

-- ---------- Products a user entered from the label ----------
-- Private to the user for now; a later step can share them (foods.source = 'user').
create table public.my_foods (
  patient_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  barcode text not null,                        -- real barcode or 'user-...'
  product jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (patient_id, barcode)
);

-- ---------- Own portion names (e.g. "my bowl" = 60 g) ----------
create table public.my_portions (
  patient_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  barcode text not null,
  label text not null,
  grams numeric not null check (grams > 0),
  primary key (patient_id, barcode, label)
);

-- ---------- Helpers ----------
create or replace function public.is_care_provider_of(patient uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from care_links
    where dietitian_id = auth.uid() and patient_id = patient and status = 'active' and share_log
  );
$$;

-- Patient enters a code from their dietitian.
create or replace function public.redeem_care_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare link_id uuid;
begin
  update care_links
     set patient_id = auth.uid(), status = 'active'
   where code = upper(trim(p_code)) and status = 'pending' and patient_id is null
   returning id into link_id;
  if link_id is null then
    raise exception 'Invalid or already used code';
  end if;
  return link_id;
end;
$$;

-- Create a profile row for every new user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id) values (new.id);
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Row level security ----------
alter table public.profiles enable row level security;
alter table public.goals enable row level security;
alter table public.foods enable row level security;
alter table public.care_links enable row level security;
alter table public.patient_goals enable row level security;
alter table public.food_logs enable row level security;
alter table public.saved_meals enable row level security;
alter table public.my_foods enable row level security;
alter table public.my_portions enable row level security;

-- Table access for the app (rows are still limited by the policies below).
grant select on public.goals, public.foods to authenticated;
grant insert on public.foods to authenticated;
grant select on public.profiles, public.care_links to authenticated;
grant insert on public.care_links to authenticated;
grant select, insert, update, delete on public.patient_goals, public.food_logs,
  public.saved_meals, public.my_foods, public.my_portions to authenticated;
grant execute on function public.redeem_care_code(text) to authenticated;

-- profiles
create policy "own profile read" on public.profiles for select using (id = auth.uid() or public.is_care_provider_of(id));
-- (role can't be changed: only display_name is granted for update, see below)
create policy "own profile update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- goals: everyone signed in can read
create policy "goals read" on public.goals for select to authenticated using (true);

-- foods: read for signed-in users; users may add unverified foods
create policy "foods read" on public.foods for select to authenticated using (true);
create policy "foods add own" on public.foods for insert to authenticated
  with check (source = 'user' and verified = false and created_by = auth.uid());

-- care links
create policy "links read" on public.care_links for select using (dietitian_id = auth.uid() or patient_id = auth.uid());
create policy "dietitian creates code" on public.care_links for insert
  with check (dietitian_id = auth.uid() and exists (select 1 from public.profiles where id = auth.uid() and role = 'dietitian'));
create policy "patient toggles sharing" on public.care_links for update using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy "dietitian revokes" on public.care_links for update using (dietitian_id = auth.uid()) with check (dietitian_id = auth.uid());
-- Only these columns may be changed directly; linking happens via redeem_care_code().
revoke update on public.care_links from authenticated, anon;
grant update (share_log, status) on public.care_links to authenticated;
-- Users can't change their own role; dietitian accounts are set by an admin.
revoke update on public.profiles from authenticated, anon;
grant update (display_name) on public.profiles to authenticated;

-- patient goals
create policy "goals own read" on public.patient_goals for select using (patient_id = auth.uid() or public.is_care_provider_of(patient_id));
create policy "goals patient write" on public.patient_goals for all
  using (patient_id = auth.uid() and set_by is null) with check (patient_id = auth.uid() and set_by is null);
create policy "goals dietitian write" on public.patient_goals for all
  using (public.is_care_provider_of(patient_id)) with check (public.is_care_provider_of(patient_id) and set_by = auth.uid());

-- food logs
create policy "log own" on public.food_logs for all using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy "log dietitian read" on public.food_logs for select using (public.is_care_provider_of(patient_id));

-- saved meals, own products and own portions: only the user themself
create policy "meals own" on public.saved_meals for all using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy "my foods own" on public.my_foods for all using (patient_id = auth.uid()) with check (patient_id = auth.uid());
create policy "my portions own" on public.my_portions for all using (patient_id = auth.uid()) with check (patient_id = auth.uid());
