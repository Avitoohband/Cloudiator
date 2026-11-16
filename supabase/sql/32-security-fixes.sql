-- Pre-2.0 security fixes (M38): the findings of the 2026-11-15 static security review (docs/security/2026-11-15-static-review.md) that
-- reproduced at runtime on the local stack, one section per finding, with Avi's decisions of 2026-11-16 (plan
-- docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, "Global Constraints"). Reapplicable on M37 for local iteration (create or
-- replace, if not exists, drop ... if exists); deploy only the separately generated migration M38, completed from this file (committed
-- M01-M37 are immutable). Local only until Avi's go; the release order goes in the M38 record (docs/operations/migrations.md). Every
-- function is security invoker with an empty search path, and each restated function is copied from its latest source and changed only
-- as its section says (same signature, language, revokes and grants). No game number, price, fee, limit, reward or rule changes beyond
-- what a section names.
--
-- S-01. Free changes (Task 2). The three free changes, wear-title (public.wear_title, 22-titles.sql), change-appearance
--    (public.change_appearance, 18-messages.sql) and set-tournament-opt-in (public.set_tournament_opt_in, 09-tournaments.sql), wrote a
--    permanent receipt even when nothing changed and had no budget beyond the per-minute command limit. Now:
--    - A change to what the gladiator already has (the worn title, none included; the look, compared as jsonb; the opt-in flag) answers
--      {ok:true, value:<today's value object>} with no receiptId key: no receipt, no update and no charge. It is decided after every
--      existing refusal (the opt-in: after processing). A retried operation id that holds no receipt is decided again (never conflict):
--      when another change came between, it applies.
--    - Every other accepted change is charged to one per-account budget shared by the three: 200 changes per game day
--      (floor(private.planning_now_ms() / 14,400,000)). private.free_changes keeps each account's game day and how many it used;
--      private.charge_free_change(actor_id) counts one (a new or other game day starts again at 1) or answers false at 200. Over it the
--      command answers {ok:false, code:'daily-limit'} (HTTP 409, the code send-feedback answers over its 5 a day) and writes nothing,
--      so the same operation may be sent again on the next game day. A replay of an existing receipt still answers from the receipt,
--      before any budget check.
--    The budget row is backend only (row security on, a backend_only policy for service_role as private.command_attempts has), deleted
--    with its account (on delete cascade), one row per account (a player table, kept).
--
-- The later sections (S-02 bounded history reads, S-03 Game Info rate budgets, S-04 Marketplace buying from level 3, S-06 the Game Info
-- audit trail, S-07 feedback text kept out of receipts) are added here by their tasks, each named in this header.
--
-- Lock order (S-01): the three commands take the account lock (pg_advisory_xact_lock(hashtextextended(actor_id::text,0))) first, as before;
-- charge_free_change then writes the account's one budget row under that lock, before the gladiator update and the receipt.
begin;

-- S-01. Free changes: no receipt for a change that changes nothing, and 200 changes a game day.
create table if not exists private.free_changes (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  game_day bigint not null check (game_day >= 0),
  used integer not null check (used between 1 and 200)
);
alter table private.free_changes enable row level security;
revoke all on private.free_changes from public, anon, authenticated, service_role;
grant select, insert, update on private.free_changes to service_role;
drop policy if exists backend_only on private.free_changes;
create policy backend_only on private.free_changes to service_role using (true) with check (true);

-- private.charge_free_change(actor_id): counts one free change for the account in the current game day (planning time / 14,400,000,
-- whole days from 0), answering true; with no row, or a row of another game day, the count starts again at 1. At 200 it answers false
-- and writes nothing. Its caller holds the account lock. Backend only (EXECUTE for service_role).
create or replace function private.charge_free_change(actor_id uuid) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare today bigint:=private.planning_now_ms()/14400000;
begin
  insert into private.free_changes as f(owner_id,game_day,used) values(charge_free_change.actor_id,today,1)
    on conflict (owner_id) do update set game_day=excluded.game_day,used=case when f.game_day=excluded.game_day then f.used+1 else 1 end
    where f.game_day<>excluded.game_day or f.used<200;
  return found;
end $$;
revoke all on function private.charge_free_change(uuid) from public,anon,authenticated;
grant execute on function private.charge_free_change(uuid) to service_role;

-- public.set_tournament_opt_in (09-tournaments.sql), unchanged except, after the processing refusal: the flag it already has is
-- {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.set_tournament_opt_in(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_tournament_opt_in.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['enabled','kind','operationId']
    or c->>'kind' is distinct from 'set-tournament-opt-in' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'enabled') is distinct from 'boolean' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- A transient processing result is not retained: after catch-up this exact operation applies to later tournaments.
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  -- S-01: the flag it already has changes nothing: today's value, no receipt and no charge.
  if g.tournament_opt_in is not distinct from (c->>'enabled')::boolean then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set tournament_opt_in=(c->>'enabled')::boolean where id=g.id and tournament_opt_in is distinct from (c->>'enabled')::boolean;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_tournament_opt_in(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_tournament_opt_in(uuid,uuid,jsonb) to service_role;

-- public.change_appearance (18-messages.sql), unchanged except, after the not-found refusal: the look it already has (jsonb equality,
-- so key order does not matter) is {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.change_appearance(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=change_appearance.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['appearance','kind','operationId']
    or c->>'kind' is distinct from 'change-appearance' or c->>'operationId' is distinct from operation_id::text
    or not private.valid_appearance(c->'appearance') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- S-01: the look it already has changes nothing: today's value, no receipt and no charge.
  if g.appearance is not distinct from c->'appearance' then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('appearance',c->'appearance','receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set appearance=c->'appearance' where id=g.id and appearance is distinct from c->'appearance';
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('appearance',c->'appearance','receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.change_appearance(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.change_appearance(uuid,uuid,jsonb) to service_role;

-- public.wear_title (22-titles.sql), unchanged except, after the unheld-title refusal: the title it already wears (none included) is
-- {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.wear_title(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; wanted text; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=wear_title.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId','titleId']
    or c->>'kind' is distinct from 'wear-title' or c->>'operationId' is distinct from operation_id::text
    or coalesce(jsonb_typeof(c->'titleId') not in ('null','string'),true)
    or coalesce(c->>'titleId' !~ '^[a-z][a-z-]{1,30}$',false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  wanted:=c->>'titleId';
  if wanted is not null and not exists(select 1 from public.gladiator_titles t where t.gladiator_id=g.id and t.title_id=wanted) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  now_ms:=private.planning_now_ms();
  -- S-01: the title it already wears (none included) changes nothing: today's value, no receipt and no charge.
  if g.worn_title is not distinct from wanted then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set worn_title=wanted where id=g.id and worn_title is distinct from wanted;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.wear_title(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.wear_title(uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
