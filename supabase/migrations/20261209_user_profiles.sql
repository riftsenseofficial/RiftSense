-- RiftSense v2.5.0: "Personalizuj svoje okruženje" (one-time form after the first sign-in).
-- Run once in Supabase > SQL Editor. Safe to run again (IF NOT EXISTS / OR REPLACE / DROP POLICY IF EXISTS).
--
-- One row per auth user. The desktop app writes only its own row (RLS). Package / admin data
-- stays in public.profiles (written by the server), never here.

create table if not exists public.user_profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  email             text,
  full_name         text check (full_name is null or char_length(full_name) <= 120),
  birth_date        date check (birth_date is null or (birth_date > date '1900-01-01' and birth_date <= current_date)),
  games             text[] not null default '{}'
                    check (games <@ array['lol', 'tft', 'valorant', 'cs2']::text[]),
  primary_server    text check (primary_server is null or primary_server in ('EUNE', 'EUW', 'NA')),
  promo_code        text check (promo_code is null or char_length(promo_code) <= 32),
  marketing_opt_in  boolean not null default false,
  -- Riot ID (Name#TAG): filled automatically when the League client runs, or typed in the header.
  riot_id           text check (riot_id is null or char_length(riot_id) <= 40),
  onboarded_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create or replace function public.user_profiles_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists user_profiles_touch on public.user_profiles;
create trigger user_profiles_touch before update on public.user_profiles
  for each row execute function public.user_profiles_touch();

alter table public.user_profiles enable row level security;

drop policy if exists "user_profiles: read own" on public.user_profiles;
create policy "user_profiles: read own" on public.user_profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "user_profiles: insert own" on public.user_profiles;
create policy "user_profiles: insert own" on public.user_profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists "user_profiles: update own" on public.user_profiles;
create policy "user_profiles: update own" on public.user_profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- No delete policy: the row goes away with the auth user (on delete cascade).

grant select, insert, update on public.user_profiles to authenticated;
