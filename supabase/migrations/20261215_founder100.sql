-- RiftSense v2.7.0: FOUNDER 100 (rewards for the first 100 players).
-- Run once in Supabase > SQL Editor. Safe to run again.
--
-- One row per founder (numbers 1-100). The app never writes the table directly: it calls
-- public.claim_founder(), which hands out the next free number while spots are left.
-- A claim gives 30 days of the Premium package (pro_until) and the permanent FOUNDER badge.

create table if not exists public.founder_claims (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  number      int not null unique check (number between 1 and 100),
  claimed_at  timestamptz not null default now(),
  pro_until   timestamptz not null
);

alter table public.founder_claims enable row level security;

drop policy if exists "founder_claims: read own" on public.founder_claims;
create policy "founder_claims: read own" on public.founder_claims
  for select to authenticated using (auth.uid() = user_id);

-- Spots taken (for everyone, also signed out) + your own claim.
create or replace function public.founder_status()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'taken', (select count(*) from public.founder_claims),
    'total', 100,
    'number', (select number from public.founder_claims where user_id = auth.uid()),
    'pro_until', (select pro_until from public.founder_claims where user_id = auth.uid())
  );
$$;

create or replace function public.claim_founder()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not exists (select 1 from public.founder_claims where user_id = auth.uid()) then
    lock table public.founder_claims in exclusive mode;
    select count(*) + 1 into n from public.founder_claims;
    if n <= 100 then
      insert into public.founder_claims (user_id, number, pro_until)
      values (auth.uid(), n, now() + interval '30 days');
    end if;
  end if;
  return public.founder_status();
end $$;

revoke all on function public.claim_founder() from public, anon;
grant execute on function public.founder_status() to anon, authenticated;
grant execute on function public.claim_founder() to authenticated;
