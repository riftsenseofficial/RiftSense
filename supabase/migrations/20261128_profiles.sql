-- RiftSense: player profiles in Supabase (package + admin flag), read by the desktop app right
-- after login. Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- Safe to run again (idempotent).
--
-- Security model (Row Level Security):
--   * a signed-in user can READ only their own row;
--   * the app may INSERT its own row (id + email) and UPDATE only riot_id / riot_platform;
--   * subscription_tier, subscription_expires_at and is_admin can be changed ONLY by the
--     service role (Paddle webhook / backend / dashboard), never from the app.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  riot_id text,
  riot_platform text,
  subscription_tier text not null default 'free'
    check (subscription_tier in ('free', 'basic', 'standard', 'premium')),
  subscription_expires_at timestamptz,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Column-level rights: the app can only ever touch these columns.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant insert (id, email) on public.profiles to authenticated;
grant update (riot_id, riot_platform) on public.profiles to authenticated;

drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists "profiles: insert own" on public.profiles;
create policy "profiles: insert own" on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "profiles: update own riot id" on public.profiles;
create policy "profiles: update own riot id" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- updated_at
create or replace function public.profiles_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.profiles_touch();

-- A profile row for every new account (sign-up), with the free package.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Accounts created before this migration.
insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;

-- Make someone admin (dashboard only), e.g.:
--   update public.profiles set is_admin = true where email = 'you@example.com';
