-- Supabase CLI 2.120.0, db pull daily_reward --local --schema public,private --diff-engine pg-delta --yes.
-- Generated from supabase/sql/33-daily-reward.sql on M01-M38. Completed from the source: its statements in its order. The draft
-- dropped and recreated public.owner_state (restating its ACL), wrote the CHECK streak_day between 1 and 7 as its deparsed AND,
-- added the two foreign keys after the function and the policy after the view, restated the new table's and function's grants
-- role by role, and left out the schema reload. The function body equals the source's, character for character; the view is the
-- source's, replaced in place (its ACL kept). No backfill or seed. Supabase owns the transaction.
SET local check_function_bodies = off;

-- Patch 2.0 (M39): the daily reward. Reapplicable on M38 for local iteration (create table if not exists, drop policy if exists, create
-- or replace); deploy only the separately generated migration M39, completed from this file (committed M01-M38 are immutable). Local
-- only: M39 is generated after M38, and the hosted push, the game-command deploy and the 2.0 client each wait for Avi's go (the release
-- order goes in the M39 record, docs/operations/migrations.md). Plan docs/superpowers/plans/2026-11-16-2.0-tournaments-and-daily-reward.md
-- (Global Constraints, Task 4) with Avi's decisions of 2026-11-16: one claim per real UTC day, a new day at 00:00 UTC (database time
-- decides, never the client); days 1 to 6 pay 10, 10, 15, 15, 20 and 20 gold; day 7 pays 1 salvage and 2 renown, then the streak
-- repeats from day 1; a missed day restarts at day 1. No other game number changes: prices, fees, limits, the salvage value and the
-- catalog stay as they are. Every function is security invoker with an empty search path; the new one is the backend's only.
--
-- 1. public.daily_rewards: one row per gladiator that has claimed: the UTC day of its last claim (floor(ms / 86,400,000)), that
--    claim's streak day (1 to 7) and its receipt. Row security on; a signed-in player reads its own gladiator's row (owner_read, the
--    owned_cosmetics recipe); the backend reads, inserts and updates it through public.claim_daily_reward; no client role writes.
-- 2. public.claim_daily_reward(actor_id, operation_id, input): the command claim-daily-reward, exactly {kind, operationId}; the
--    server decides the day, the streak and the reward. Shaped like public.buy_back (28-feedback-buyback.sql): the account lock, the
--    receipt replay, the exact shape, the caller's own gladiator, processing while the world is behind. One claim per gladiator (one
--    per account: owner_id is unique on public.gladiators) and UTC day of private.planning_now_ms(); a second is daily-limit. Each
--    refusal writes nothing, so a refused operation may be sent again (on the next UTC day). A success writes one receipt, the wallet
--    credit, one public.wallet_ledger row with reason daily-reward (private.titles_on_ledger's trigger WHEN does not list it, so daily
--    gold counts toward no gold-earned title) and the streak row. Day 7's salvage behaves like expedition loot: it joins the first open
--    salvage stack by item id (catalog v1, quantity under 999, not reserved, not in a pending build), else takes a free slot as a new
--    expedition salvage item (the loot item, so it stacks with loot), else (a full bag of 60) it is sold for the active rules' salvage
--    value (10 gold under v1, 4 under v2: salvageSellValue).
-- 3. public.owner_state is restated from 28-feedback-buyback.sql (its latest source; 29-32 do not restate it) with exactly one added
--    key, dailyReward, by the read's database time (statement_timestamp(), as currentActivity's): the day a claim now pays (or
--    today's claim's day), whether a day was missed, the next 00:00 UTC and today's claim's value (null before it).
--
-- Lock order: public.claim_daily_reward takes the account advisory lock first (hashtextextended(owner_id::text,0)), then reads its
-- receipt, then follows sell-item and buy_back exactly: the gladiator row, the processing check, the wallet, the items by id, and last
-- the gladiator's daily_rewards row, all for update. Two concurrent claims of one account serialize on the account lock: the second
-- sees the first's committed row and is daily-limit.


-- 1. The streak.

-- One row per gladiator that has claimed, updated in place by each claim: the UTC day of the last claim, its streak day and its
-- receipt (whose result the owner read shows as today's claim). It goes with the gladiator (truncated with it in local tests).
create table if not exists public.daily_rewards (
  gladiator_id uuid primary key references public.gladiators(id),
  claim_day bigint not null check (claim_day >= 0),
  streak_day smallint not null check (streak_day between 1 and 7),
  receipt_id uuid not null unique references public.operation_receipts(receipt_id)
);
alter table public.daily_rewards enable row level security;
revoke all on public.daily_rewards from public,anon,authenticated,service_role;
grant select on public.daily_rewards to authenticated;
grant select,insert,update on public.daily_rewards to service_role;
drop policy if exists owner_read on public.daily_rewards;
create policy owner_read on public.daily_rewards for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- 2. The claim.

-- public.claim_daily_reward(actor_id, operation_id, input): the command claim-daily-reward, {kind, operationId} and nothing else. In
-- order: no actor is unauthenticated; no operation or a command that is not an object is invalid; the account lock; the receipt
-- replay (a replay returns the stored result, another body under the same operation is conflict, both before the shape check); exactly
-- the keys kind and operationId, kind claim-daily-reward and operationId the call's own (as text), else invalid; the caller's own
-- gladiator for update (not-found without one: the command names no gladiator); processing while the world is behind (the same
-- operation succeeds after catch-up); the wallet, every item by id and the streak row, all for update. Today is
-- floor(private.planning_now_ms() / 86,400,000), so 00:00 UTC starts a new day (a slot boundary: 18 slots a day). A claim on a day
-- at or before the row's is daily-limit. The day is 1 without a row or when the last claim was before yesterday, else the streak day
-- after yesterday's (7 is followed by 1). Days 1 to 6 pay 10, 10, 15, 15, 20 and 20 gold; day 7 pays 2 renown and 1 salvage, placed
-- as section 2 of the header says (a new item's stats are CATALOG_V1.salvage.stats). A wallet the reward would carry past
-- 9,007,199,254,740,991 is invalid. Every refusal writes nothing. A success writes the receipt (the command as sent and its digest),
-- the placed salvage, the wallet credit, one ledger row (money gold plus the salvage's sale, renown, reason daily-reward) and the
-- streak row (today, the day, the receipt).
-- Result: {ok:true, receiptId, value:{day, gold, renown, salvage, salvageSoldFor, nextDayAtMs}}: gold is the day's gold (0 on day 7),
-- salvage the units placed (0 or 1), salvageSoldFor the gold a full bag sold it for, nextDayAtMs the next 00:00 UTC; the wallet gains
-- gold + salvageSoldFor. Backend only (EXECUTE for service_role).
create or replace function public.claim_daily_reward(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; w public.wallets%rowtype;
  d public.daily_rewards%rowtype; receipt uuid:=gen_random_uuid(); now_ms bigint; today bigint; streak integer; pay_gold bigint;
  pay_renown bigint; placed integer:=0; sold_for bigint:=0; stack uuid; new_id uuid; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=claim_daily_reward.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'claim-daily-reward' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select * into d from public.daily_rewards r where r.gladiator_id=g.id for update;
  today:=now_ms/86400000;
  if d.gladiator_id is not null and d.claim_day>=today then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  streak:=case when d.gladiator_id is null or d.claim_day<today-1 then 1 else d.streak_day%7+1 end;
  pay_gold:=(array[10,10,15,15,20,20,0])[streak];
  pay_renown:=case when streak=7 then 2 else 0 end;
  -- Day 7's salvage, decided before anything is written: the first open stack by item id, else a free slot, else sold.
  if streak=7 then
    select i.id into stack from public.item_instances i where i.gladiator_id=g.id and i.item->>'catalogId'='salvage'
      and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::bigint<999 and i.item->'reservation'='null'::jsonb
      and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id limit 1;
    if stack is null and (select count(*) from public.item_instances i where i.gladiator_id=g.id)>=60 then
      sold_for:=case private.active_rules_version() when 'v1' then 10 else 4 end;
    else
      placed:=1;
    end if;
  end if;
  if w.money::numeric+pay_gold+sold_for>9007199254740991 or w.renown::numeric+pay_renown>9007199254740991 then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('day',streak,'gold',pay_gold,'renown',pay_renown,
    'salvage',placed,'salvageSoldFor',sold_for,'nextDayAtMs',(today+1)*86400000));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if placed=1 and stack is not null then
    update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb((i.item->>'quantity')::bigint+1)) where i.id=stack;
  elsif placed=1 then
    new_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(new_id,g.id,jsonb_build_object('catalogId','salvage','catalogVersion','v1',
      'tier',1,'rarity','common','stats',jsonb_build_object('damage',0,'armor',0,'weight',0,'intervalMs',0,
        'attributes',jsonb_build_object('strength',0,'agility',0,'vitality',0,'endurance',0,'precision',0)),
      'quantity',1,'origin','expedition','binding','tradable','id',new_id,'ownerId',g.id,'reservation',null));
  end if;
  update public.wallets set money=money+pay_gold+sold_for,renown=renown+pay_renown where gladiator_id=g.id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
    values(g.id,receipt,pay_gold+sold_for,pay_renown,'daily-reward');
  insert into public.daily_rewards(gladiator_id,claim_day,streak_day,receipt_id) values(g.id,today,streak,receipt)
    on conflict (gladiator_id) do update set claim_day=excluded.claim_day,streak_day=excluded.streak_day,receipt_id=excluded.receipt_id;
  return result;
end $$;
revoke all on function public.claim_daily_reward(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_daily_reward(uuid,uuid,jsonb) to service_role;

-- 3. public.owner_state: 28-feedback-buyback.sql's view (no later source restates it), with exactly one added key and the join it
--    reads:
--   - dailyReward, from the gladiator's daily_rewards row (left join d) and today, the UTC day of the read's database time
--     (floor(statement_timestamp() ms / 86,400,000)): {day: today's claim's streak day when claimed today, the next streak day after
--     yesterday's claim (7 is followed by 1), else 1; missed: a claim before yesterday (false without a row); nextDayAtMs: the next
--     00:00 UTC; claimed: today's claim's value from its receipt, else null}.
-- Every other key is unchanged. create or replace keeps the grants; the WITH clause restates security_invoker.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60,
  'buyBack',coalesce((select jsonb_agg(jsonb_build_object('saleId',x.id,'item',x.item,'price',x.price,'soldAtMs',x.sold_at_ms,
      'expiresAtMs',x.sold_at_ms-x.sold_at_ms%14400000+14400000) order by x.id desc)
    from (select n.id,n.item,n.price,n.sold_at_ms,n.bought_back_at_ms from public.npc_sales n where n.gladiator_id=g.id
      and n.sold_at_ms/14400000=floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 order by n.id desc limit 10) x
    where x.bought_back_at_ms is null),'[]'::jsonb),
  'dailyReward',(select jsonb_build_object('day',case when d.claim_day>=utc.today then d.streak_day when d.claim_day=utc.today-1 then d.streak_day%7+1 else 1 end,
      'missed',coalesce(d.claim_day<utc.today-1,false),'nextDayAtMs',(utc.today+1)*86400000,
      'claimed',case when d.claim_day>=utc.today then (select r.result->'value' from public.operation_receipts r where r.receipt_id=d.receipt_id) end)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/86400000 as today) utc),
  'ownedCosmetics',coalesce((select jsonb_agg(jsonb_build_object('catalogId',c.catalog_id,'catalogVersion',c.catalog_version,'binding',c.binding) order by c.catalog_id) from public.owned_cosmetics c where c.gladiator_id=g.id),'[]'::jsonb),
  'progression',jsonb_build_object('level',g.level,'xp',g.xp,'earnedAttributePoints',g.earned_points,'unspentAttributePoints',g.unspent_points,'league',g.league,'peakStrength',g.peak_strength,'rating',g.rating),
  'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'tournamentOptIn',g.tournament_opt_in,'processedSlotIndex',g.processed_slot_index,
  'currentActivity',case when rest.gladiator_id is null then coalesce((select jsonb_build_object('id',a.id,'kind',coalesce(a.resolved_kind,a.requested->>'kind'),
      'status',case when a.status='completed' then 'completed' when a.status='preparing' then 'queued'
        when extract(epoch from statement_timestamp())*1000<a.ends_at_ms then 'active' else 'processing' end,
      'startsAtMs',a.starts_at_ms,'endsAtMs',a.ends_at_ms,
      'label',case coalesce(a.resolved_kind,a.requested->>'kind') when 'training' then 'Training'
        when 'rest' then case when a.fallback then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'arena' then 'Arena' else 'Tournament' end)
    from public.activities a where a.gladiator_id=g.id order by a.slot_index desc limit 1),
    jsonb_build_object('id',g.id,'kind','orientation','status',case when extract(epoch from statement_timestamp())*1000<g.orientation_end_ms then 'active' else 'processing' end,
      'startsAtMs',g.created_at_ms,'endsAtMs',g.orientation_end_ms,'label','Orientation')) end,
  'restingUntilSlot',case when rest.signalled_at_ms is not null then rest.through_slot+1 end,
  'wornTitle',g.worn_title,
  'titles',coalesce((select jsonb_agg(jsonb_build_object('id',t.title_id,'earnedAtMs',t.earned_at_ms,'activityId',t.activity_id,
      'source',t.source,'detail',t.detail) order by t.earned_at_ms,t.title_id)
    from public.gladiator_titles t where t.gladiator_id=g.id),'[]'::jsonb),
  'titleProgress',coalesce((select jsonb_object_agg(c.counter,c.value) from public.title_counters c where c.gladiator_id=g.id),'{}'::jsonb)
    ||jsonb_build_object('gold-earned',
      coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v2'),0)
      +coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v1'),0)/4,
      'days-in-camp',(floor(extract(epoch from statement_timestamp())*1000)::bigint-g.created_at_ms)/86400000),
  'inbox',jsonb_build_object(
    'unread',(select count(*) from public.game_messages m where not m.hidden and m.published_at_ms>g.created_at_ms
      and (m.recipient_id is null or m.recipient_id=g.owner_id)
      and not exists(select 1 from public.message_reads r where r.owner_id=g.owner_id and r.message_id=m.id)),
    'readIds',coalesce((select jsonb_agg(r.message_id order by r.message_id) from public.message_reads r
      join public.game_messages m on m.id=r.message_id and not m.hidden where r.owner_id=g.owner_id),'[]'::jsonb),
    'sinceMs',g.created_at_ms,
    'newNotifications',(select count(*) from public.activities a where a.gladiator_id=g.id and a.status='completed'
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms))) as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id;

notify pgrst, 'reload schema';
