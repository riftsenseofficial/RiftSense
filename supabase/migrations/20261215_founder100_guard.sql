-- RiftSense v2.8.1: FOUNDER 100 guard (run AFTER 20261215_founder100.sql).
-- Run once in Supabase > SQL Editor. Safe to run again.
--
-- What changes:
--   * The app can no longer claim a spot by itself. claim_founder() is closed; a spot is handed out
--     only by the RiftSense server (service role), after it has checked with the Riot API that the
--     player owns a real League account (level + a profile icon they had to set for the check).
--   * One Riot account = one founder spot, forever: the Riot account is remembered in
--     founder_riot_accounts even if the RiftSense account is deleted later.
--   * Only accounts with a confirmed e-mail, not banned, and not from a throwaway e-mail domain.
--   * Numbers: the first free number 1..100 (a deleted founder's number is given out again
--     instead of colliding with count + 1).

-- 1) The Riot account on each claim -----------------------------------------------------------
alter table public.founder_claims add column if not exists riot_puuid text;
alter table public.founder_claims add column if not exists riot_id text;
create unique index if not exists founder_claims_riot_puuid_key
  on public.founder_claims (riot_puuid) where riot_puuid is not null;

-- The app only ever reads its own row; it never writes the table.
revoke insert, update, delete on public.founder_claims from anon, authenticated;

-- 2) Riot accounts that were ever used for a spot (no FK: survives account deletion) ------------
create table if not exists public.founder_riot_accounts (
  riot_puuid  text primary key,
  user_id     uuid not null,
  riot_id     text,
  claimed_at  timestamptz not null default now()
);
alter table public.founder_riot_accounts enable row level security;
revoke all on public.founder_riot_accounts from anon, authenticated;

insert into public.founder_riot_accounts (riot_puuid, user_id, riot_id, claimed_at)
select riot_puuid, user_id, riot_id, claimed_at from public.founder_claims where riot_puuid is not null
on conflict (riot_puuid) do nothing;

-- 3) Throwaway e-mail domains (add more any time: insert into public.founder_blocked_domains values ('x.com');)
create table if not exists public.founder_blocked_domains (
  domain text primary key check (domain = lower(domain))
);
alter table public.founder_blocked_domains enable row level security;
revoke all on public.founder_blocked_domains from anon, authenticated;

insert into public.founder_blocked_domains (domain) values
  ('10minutemail.com'), ('10minutemail.net'), ('20minutemail.com'), ('33mail.com'), ('anonbox.net'),
  ('burnermail.io'), ('byom.de'), ('discard.email'), ('discardmail.com'), ('dispostable.com'),
  ('dropmail.me'), ('emailondeck.com'), ('fakeinbox.com'), ('fakemail.net'), ('getairmail.com'),
  ('getnada.com'), ('guerrillamail.biz'), ('guerrillamail.com'), ('guerrillamail.de'), ('guerrillamail.info'),
  ('guerrillamail.net'), ('guerrillamail.org'), ('guerrillamailblock.com'), ('harakirimail.com'), ('inboxbear.com'),
  ('incognitomail.org'), ('jetable.org'), ('mail.tm'), ('mail-temp.com'), ('mailcatch.com'),
  ('maildrop.cc'), ('mailinator.com'), ('mailinator.net'), ('mailnesia.com'), ('mailpoof.com'),
  ('mintemail.com'), ('mohmal.com'), ('moakt.com'), ('mytemp.email'), ('mytrashmail.com'),
  ('nada.email'), ('sharklasers.com'), ('spam4.me'), ('spambox.us'), ('spamgourmet.com'),
  ('temp-mail.io'), ('temp-mail.org'), ('tempail.com'), ('tempinbox.com'), ('tempmail.com'),
  ('tempmail.dev'), ('tempmail.net'), ('tempmail.plus'), ('tempmailo.com'), ('tempr.email'),
  ('throwawaymail.com'), ('tmail.ws'), ('tmpmail.net'), ('tmpmail.org'), ('trash-mail.com'),
  ('trashmail.com'), ('trashmail.de'), ('trashmail.net'), ('yopmail.com'), ('yopmail.fr'),
  ('yopmail.net'), ('emailfake.com'), ('fexpost.com'), ('fextemp.com'), ('linshiyouxiang.net'),
  ('grr.la'), ('pokemail.net'), ('spamex.com'), ('mailbox.in.ua'), ('cuvox.de'),
  ('armyspy.com'), ('dayrep.com'), ('einrot.com'), ('fleckens.hu'), ('gustr.com'),
  ('jourrapide.com'), ('rhyta.com'), ('superrito.com'), ('teleworm.us'), ('mail.gw'),
  ('1secmail.com'), ('1secmail.net'), ('1secmail.org'), ('kzccv.com'), ('qiott.com'),
  ('wuuvo.com'), ('icznn.com'), ('ezztt.com'), ('vjuum.com'), ('laafd.com'), ('txcct.com')
on conflict (domain) do nothing;

-- 4) The old self-service claim is closed (older app versions get an error and show "try again") --
create or replace function public.claim_founder()
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'founder_update_required' using errcode = '42501',
    hint = 'Update RiftSense: Founder status is activated with a Riot account check.';
end $$;

revoke all on function public.claim_founder() from public, anon, authenticated;

-- 5) The only way to get a spot: called by the RiftSense server with the service role key -------
-- Answers {"ok": true, "number": n, "pro_until": ...} or {"ok": false, "reason": "..."}; reasons:
--   bad_request, no_account, email_not_confirmed, email_blocked, banned, riot_used, full
create or replace function public.claim_founder_verified(p_user uuid, p_puuid text, p_riot_id text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  u       auth.users%rowtype;
  mine    public.founder_claims%rowtype;
  dom     text;
  holder  uuid;
  n       int;
  v_until timestamptz;
begin
  if p_user is null or coalesce(btrim(p_puuid), '') = '' then
    return json_build_object('ok', false, 'reason', 'bad_request');
  end if;

  select * into mine from public.founder_claims where user_id = p_user;
  if found then
    return json_build_object('ok', true, 'already', true, 'number', mine.number, 'pro_until', mine.pro_until);
  end if;

  select * into u from auth.users where id = p_user;
  if not found or coalesce((to_jsonb(u) ->> 'is_anonymous')::boolean, false) then
    return json_build_object('ok', false, 'reason', 'no_account');
  end if;
  if u.email is null or u.email_confirmed_at is null then
    return json_build_object('ok', false, 'reason', 'email_not_confirmed');
  end if;
  if u.banned_until is not null and u.banned_until > now() then
    return json_build_object('ok', false, 'reason', 'banned');
  end if;
  dom := lower(split_part(u.email, '@', 2));
  if dom = '' or exists (
    select 1 from public.founder_blocked_domains b where dom = b.domain or dom like '%.' || b.domain
  ) then
    return json_build_object('ok', false, 'reason', 'email_blocked');
  end if;

  -- One claim at a time: numbers and Riot accounts can't race.
  lock table public.founder_claims in exclusive mode;

  select * into mine from public.founder_claims where user_id = p_user;
  if found then
    return json_build_object('ok', true, 'already', true, 'number', mine.number, 'pro_until', mine.pro_until);
  end if;

  select user_id into holder from public.founder_riot_accounts where riot_puuid = p_puuid;
  if (holder is not null and holder <> p_user)
     or exists (select 1 from public.founder_claims c where c.riot_puuid = p_puuid and c.user_id <> p_user) then
    return json_build_object('ok', false, 'reason', 'riot_used');
  end if;

  select min(s) into n
  from generate_series(1, 100) as s
  where not exists (select 1 from public.founder_claims c where c.number = s);
  if n is null then
    return json_build_object('ok', false, 'reason', 'full');
  end if;

  v_until := now() + interval '30 days';
  insert into public.founder_claims (user_id, number, pro_until, riot_puuid, riot_id)
  values (p_user, n, v_until, p_puuid, left(p_riot_id, 40));
  insert into public.founder_riot_accounts (riot_puuid, user_id, riot_id)
  values (p_puuid, p_user, left(p_riot_id, 40))
  on conflict (riot_puuid) do nothing;

  return json_build_object('ok', true, 'already', false, 'number', n, 'pro_until', v_until);
end $$;

revoke all on function public.claim_founder_verified(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_founder_verified(uuid, text, text) to service_role;

-- Is this Riot account already used for a spot by someone else? (server only, checked before the icon step)
create or replace function public.founder_riot_taken(p_user uuid, p_puuid text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.founder_riot_accounts where riot_puuid = p_puuid and user_id <> p_user)
      or exists (select 1 from public.founder_claims where riot_puuid = p_puuid and user_id <> p_user);
$$;

revoke all on function public.founder_riot_taken(uuid, text) from public, anon, authenticated;
grant execute on function public.founder_riot_taken(uuid, text) to service_role;

-- founder_status() stays as it was (spots taken + your own number), readable by everyone.
grant execute on function public.founder_status() to anon, authenticated;
