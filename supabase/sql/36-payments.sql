-- Patch 2.0 (M42): the Supporter shop on PayPal. Reapplicable on M41 for local iteration (create table if not exists, add column if
-- not exists, drop policy if exists, create or replace, seeds on conflict do nothing); deploy only the separately generated migration
-- M42, completed from this file (committed M01-M41 are immutable). Local only: M42 is generated after M41 (plan Task 14), and the hosted
-- push, the payment and game-command deploys, the 2.0 client, the sandbox and the live go each wait for Avi's go, in the release order
-- of batch-2 ruling R1. Plan docs/superpowers/plans/2026-11-17-2.0-payments.md ("Global Constraints") with Avi's decisions of
-- 2026-11-16/17. Each task adds its section; a later section that restates a function already restated here edits that statement in
-- place. Every function is security invoker with an empty search path, and each restated function is copied from its latest source
-- (01-35) and changed only as its section says (same signature, language, volatility, revokes and grants). No SECURITY DEFINER; every
-- CHECK after the functions it calls. Prices live only in public.paid_catalog; nothing paid gives combat power. No secret is stored here:
-- the PayPal credentials live in Edge secrets (and the git-ignored .env.edge.local locally) only.
--
-- 1. Paid catalog, orders, entitlements and order functions (Task 1).
--    - public.paid_catalog: the server-owned price list in USD minor units, seeded supporter-banner 299 (once per account), camp-dog
--      399 (once per account) and bag-slots 199 or 300 renown (at most 3 per account). public.payment_settings: one row, the checkout
--      switch (off until the operator turns it on) and the environment (fake, sandbox or live; the Edge refuses to act when its
--      PAYPAL_ENV differs). A signed-in player reads the whole price list and only checkout_enabled (a player_read policy using (true)
--      for authenticated); visitors nothing; the backend (service_role) reads both; only the operator changes them.
--    - public.payment_orders: one PayPal purchase, its price, currency and environment frozen at reservation; at most one order in
--      flight (created, open, capturing, pending) per account and SKU (payment_orders_in_flight). Its owner reads it through 01-identity's
--      owner_read recipe, column by column: exactly what the Supporter shop reads (never the account, environment or update time).
--      private.payment_provider_orders: the order's PayPal record (PayPal order and capture ids, unique per environment; the stable
--      create and capture keys sent as PayPal-Request-Id; the approval link; the reconciler's check time). private.payment_events
--      (verified webhook events: id, type, order and time only) and private.payment_reversals (a refund or reversal PayPal reported
--      for a capture, kept for a capture that completes later). The three are backend only (no client role, a backend_only policy).
--    - public.entitlements: the ledger of paid items (source paypal with its order, renown, or coupon with its redemption): at most one
--      active entitlement per account, SKU and slot (slot 1 for a cosmetic, 1 to 3 for bag slots), one per order. Owner-read like the
--      orders, whole. private.guard_entitlement refuses every delete and every update but active to revoked (with its time and
--      reason), even the database owner's.
--    - public.gladiators gains look_banner ('none', 'arena' or 'supporter'; null until the player chooses) and look_pet ('camp-dog' or
--      null). Nothing writes them in this section; a signed-in player reads its own row whole, as before.
--    - The order functions, for the payment Edge functions only (EXECUTE for service_role). Each takes the account advisory lock
--      (hashtextextended(owner_id::text,0)) before it reads the order, and samples database time (clock_timestamp()) after it:
--      * public.reserve_payment_order(actor_id, sku): in order: not-found (no gladiator), invalid (unknown SKU), paused (checkout off);
--        then the SKU's order in flight: created or open and at most 3 hours old, or capturing or pending, is answered as it is; created
--        or open older than that, or of another environment (never capturable here), is cancelled; then the SKU's latest order held for
--        review in this environment is answered as it is, so a payment in review is never paid twice; then owned (the SKU's active
--        entitlements at its max_per_account), daily-limit (10 orders created by the account in the last 24 hours); then a new created
--        order at the catalog price with fresh create and capture keys. Answer {ok:true, order:{id, sku, amountMinor, currency,
--        environment, status, providerOrderId, approvalUrl, createKey}} or {ok:false, code}; a refusal writes nothing.
--      * public.attach_payment_order(order_id, provider_order_id, approval_url): created to open with the PayPal order id (^[A-Za-z0-9_-]
--        {1,128}$, unique per environment) and approval link; the same values again answer {ok:true}; anything else raises.
--      * public.begin_payment_capture(order_id, actor_id default null): a non-null actor must own the order and an unknown order is
--        {ok:false, code:'not-found'}; open to capturing answers {providerOrderId, captureKey, amountMinor, currency} once; any other
--        status answers {status} only (a second start never gets the key; the reconciler resumes with the key its due rows carry).
--      * public.payment_order_facts(order_id): the order's OrderFacts {orderId, ownerId, sku, status, amountMinor, currency, environment,
--        providerOrderId, captureId}, or null for an unknown order.
--    - private.receipted_command_kinds() is restated from 34-items.sql with the three payments commands the merged game-command Edge
--      function serves with a receipt: buy-bag-slots, redeem-coupon and set-looks (23 kinds, sorted as RECEIPTED_KINDS; batch-2 ruling
--      R4), so the daily action cap charges them too. Nothing else changes.
begin;

-- 1. Paid catalog, orders, entitlements and order functions.

-- The price list. Prices are USD minor units; renown_price is the bag slots' renown alternative; sort is the shop's order.
create table if not exists public.paid_catalog (
  sku text primary key check (sku in ('supporter-banner','camp-dog','bag-slots')),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null check (currency = 'USD'),
  renown_price integer check (renown_price > 0),
  max_per_account smallint not null check (max_per_account between 1 and 3),
  sort smallint not null
);
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort) values
  ('supporter-banner',299,'USD',null,1,1),('camp-dog',399,'USD',null,1,2),('bag-slots',199,'USD',300,3,3)
  on conflict (sku) do nothing;
alter table public.paid_catalog enable row level security;
revoke all on public.paid_catalog from public,anon,authenticated,service_role;
grant select (sku,amount_minor,currency,renown_price,max_per_account,sort) on public.paid_catalog to authenticated;
grant select on public.paid_catalog to service_role;
drop policy if exists player_read on public.paid_catalog;
create policy player_read on public.paid_catalog for select to authenticated using (true);

-- The checkout switch and the environment: one row. Checkout starts off; a pause stops new orders only.
create table if not exists public.payment_settings (
  singleton boolean primary key default true check (singleton),
  checkout_enabled boolean not null default false,
  environment text not null default 'fake' check (environment in ('fake','sandbox','live'))
);
insert into public.payment_settings(singleton) values (true) on conflict (singleton) do nothing;
alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from public,anon,authenticated,service_role;
grant select (checkout_enabled) on public.payment_settings to authenticated;
grant select on public.payment_settings to service_role;
drop policy if exists player_read on public.payment_settings;
create policy player_read on public.payment_settings for select to authenticated using (true);

-- One PayPal purchase. amount_minor, currency and environment are the reservation's snapshot; the timestamps are database time.
create table if not exists public.payment_orders (
  id uuid primary key,
  owner_id uuid not null references auth.users(id),
  sku text not null references public.paid_catalog(sku),
  amount_minor integer not null,
  currency text not null,
  environment text not null,
  status text not null check (status in ('created','open','capturing','pending','paid','failed','cancelled','refunded','reversed','review')),
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  paid_at_ms bigint,
  closed_at_ms bigint
);
create unique index if not exists payment_orders_in_flight on public.payment_orders(owner_id, sku)
  where status in ('created','open','capturing','pending');
-- The account's orders by time: the daily order limit and the Supporter shop's latest orders.
create index if not exists payment_orders_owner_created on public.payment_orders(owner_id, created_at_ms);
alter table public.payment_orders enable row level security;
revoke all on public.payment_orders from public,anon,authenticated,service_role;
grant select (id,sku,amount_minor,currency,status,created_at_ms,paid_at_ms,closed_at_ms) on public.payment_orders to authenticated;
grant select,insert,update on public.payment_orders to service_role;
drop policy if exists owner_read on public.payment_orders;
create policy owner_read on public.payment_orders for select to authenticated using (owner_id = (select auth.uid()));

-- The order's PayPal record: provider order and capture ids (unique per environment), the stable request keys, the approval link and
-- the reconciler's last check.
create table if not exists private.payment_provider_orders (
  order_id uuid primary key references public.payment_orders(id) on delete cascade,
  environment text not null,
  provider_order_id text,
  capture_id text,
  create_key uuid not null,
  capture_key uuid not null,
  approval_url text check (char_length(approval_url) <= 512),
  checked_at_ms bigint,
  unique (environment, provider_order_id),
  unique (environment, capture_id)
);
alter table private.payment_provider_orders enable row level security;
revoke all on private.payment_provider_orders from public,anon,authenticated,service_role;
grant select,insert,update on private.payment_provider_orders to service_role;
drop policy if exists backend_only on private.payment_provider_orders;
create policy backend_only on private.payment_provider_orders to service_role using (true) with check (true);

-- Verified provider events, once per environment and event id: its type, its order and when it arrived, nothing else.
create table if not exists private.payment_events (
  environment text,
  event_id text,
  event_type text not null,
  order_id uuid,
  received_at_ms bigint not null,
  primary key (environment, event_id)
);
alter table private.payment_events enable row level security;
revoke all on private.payment_events from public,anon,authenticated,service_role;
grant select,insert,delete on private.payment_events to service_role;
drop policy if exists backend_only on private.payment_events;
create policy backend_only on private.payment_events to service_role using (true) with check (true);

-- A full refund or a reversal PayPal reported for a capture, kept so a completion that arrives after it grants nothing.
create table if not exists private.payment_reversals (
  environment text,
  capture_id text,
  kind text not null check (kind in ('full-refund','reversal')),
  recorded_at_ms bigint not null,
  primary key (environment, capture_id)
);
alter table private.payment_reversals enable row level security;
revoke all on private.payment_reversals from public,anon,authenticated,service_role;
grant select,insert on private.payment_reversals to service_role;
drop policy if exists backend_only on private.payment_reversals;
create policy backend_only on private.payment_reversals to service_role using (true) with check (true);

-- The entitlement ledger: what an account owns from PayPal, renown or a coupon, slot by slot.
create table if not exists public.entitlements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  sku text not null references public.paid_catalog(sku),
  slot smallint not null check (slot between 1 and 3),
  source text not null check (source in ('paypal','renown','coupon')),
  order_id uuid unique references public.payment_orders(id),
  redemption_id uuid unique,
  status text not null default 'active' check (status in ('active','revoked')),
  granted_at_ms bigint not null,
  revoked_at_ms bigint,
  revoke_reason text check (revoke_reason in ('refund','reversal','operator')),
  check ((source = 'paypal') = (order_id is not null)),
  check ((source = 'coupon') = (redemption_id is not null)),
  check (sku = 'bag-slots' or slot = 1),
  check ((status = 'revoked') = (revoked_at_ms is not null))
);
create unique index if not exists entitlements_one_active on public.entitlements(owner_id, sku, slot) where status = 'active';
alter table public.entitlements enable row level security;
revoke all on public.entitlements from public,anon,authenticated,service_role;
grant select on public.entitlements to authenticated;
grant select,insert,update on public.entitlements to service_role;
drop policy if exists owner_read on public.entitlements;
create policy owner_read on public.entitlements for select to authenticated using (owner_id = (select auth.uid()));

-- An entitlement is never deleted and changes only once, from active to revoked with its time and reason; every other column stays.
create or replace function private.guard_entitlement() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'DELETE' then raise exception 'an entitlement is never deleted'; end if;
  if old.status <> 'active' or new.status <> 'revoked' or new.revoked_at_ms is null or new.revoke_reason is null
    or (to_jsonb(new) - array['status','revoked_at_ms','revoke_reason']) <> (to_jsonb(old) - array['status','revoked_at_ms','revoke_reason']) then
    raise exception 'an entitlement changes only from active to revoked';
  end if;
  return new;
end $$;
revoke all on function private.guard_entitlement() from public,anon,authenticated;
grant execute on function private.guard_entitlement() to service_role;
drop trigger if exists guard_entitlement on public.entitlements;
create trigger guard_entitlement before update or delete on public.entitlements for each row execute function private.guard_entitlement();

-- The gladiator's looks (chosen under Looks from Task 4 on): null until chosen.
alter table public.gladiators add column if not exists look_banner text check (look_banner in ('none','arena','supporter'));
alter table public.gladiators add column if not exists look_pet text check (look_pet = 'camp-dog');

-- public.reserve_payment_order(actor_id, sku): the checkout's create step reserves one order (see the header for the order of checks).
-- The account lock serializes it with every other payment step of the account, so two reservations converge on one order and an
-- order moved to review while it waits is seen. Answers the order with its PayPal record; createKey is the PayPal-Request-Id of the
-- provider create on every retry.
create or replace function public.reserve_payment_order(actor_id uuid, sku text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c public.paid_catalog%rowtype; s public.payment_settings%rowtype; o public.payment_orders%rowtype; now_ms bigint;
  answer uuid; new_id uuid;
begin
  if reserve_payment_order.actor_id is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(reserve_payment_order.actor_id::text,0));
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if not exists (select 1 from public.gladiators g where g.owner_id=reserve_payment_order.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  select * into c from public.paid_catalog k where k.sku=reserve_payment_order.sku;
  if not found then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into s from public.payment_settings x where x.singleton;
  if not found or not s.checkout_enabled then return jsonb_build_object('ok',false,'code','paused'); end if;
  -- The SKU's order in flight (payment_orders_in_flight allows one).
  select * into o from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
    and x.status in ('created','open','capturing','pending') for update;
  if found then
    if o.status in ('created','open') and (now_ms - o.created_at_ms > 10800000 or o.environment <> s.environment) then
      update public.payment_orders x set status='cancelled', updated_at_ms=greatest(x.updated_at_ms,now_ms),
        closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    else
      answer := o.id;
    end if;
  end if;
  -- A payment of this SKU held for review in this environment: answered instead of a second, payable order.
  if answer is null then
    select x.id into answer from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
      and x.status='review' and x.environment=s.environment order by x.created_at_ms desc, x.id desc limit 1;
  end if;
  if answer is null then
    if (select count(*) from public.entitlements e where e.owner_id=reserve_payment_order.actor_id and e.sku=c.sku
        and e.status='active') >= c.max_per_account then
      return jsonb_build_object('ok',false,'code','owned');
    end if;
    if (select count(*) from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id
        and x.created_at_ms > now_ms - 86400000) >= 10 then
      return jsonb_build_object('ok',false,'code','daily-limit');
    end if;
    new_id := gen_random_uuid();
    insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
      values(new_id,reserve_payment_order.actor_id,c.sku,c.amount_minor,c.currency,s.environment,'created',now_ms,now_ms);
    insert into private.payment_provider_orders(order_id,environment,create_key,capture_key)
      values(new_id,s.environment,gen_random_uuid(),gen_random_uuid());
    answer := new_id;
  end if;
  return (select jsonb_build_object('ok',true,'order',jsonb_build_object('id',x.id,'sku',x.sku,'amountMinor',x.amount_minor,
      'currency',x.currency,'environment',x.environment,'status',x.status,'providerOrderId',p.provider_order_id,
      'approvalUrl',p.approval_url,'createKey',p.create_key))
    from public.payment_orders x left join private.payment_provider_orders p on p.order_id=x.id where x.id=answer);
end $$;
revoke all on function public.reserve_payment_order(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_payment_order(uuid,text) to service_role;

-- public.attach_payment_order(order_id, provider_order_id, approval_url): after PayPal created the order, created to open with its
-- PayPal order id and approval link. The same values again answer {ok:true}; an unknown order, another status, other values, a malformed
-- id or a PayPal order id already stored in this environment raise (the Edge answers unavailable).
create or replace function public.attach_payment_order(order_id uuid, provider_order_id text, approval_url text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid; o public.payment_orders%rowtype; p private.payment_provider_orders%rowtype; now_ms bigint;
begin
  select x.owner_id into account from public.payment_orders x where x.id=attach_payment_order.order_id;
  if not found then raise exception 'unknown payment order'; end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=attach_payment_order.order_id for update;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  if not found then raise exception 'payment order % has no provider record', o.id; end if;
  if attach_payment_order.provider_order_id is null or attach_payment_order.provider_order_id !~ '^[A-Za-z0-9_-]{1,128}$'
    or attach_payment_order.approval_url is null or attach_payment_order.approval_url = '' then
    raise exception 'invalid provider order for payment order %', o.id;
  end if;
  if o.status = 'open' and p.provider_order_id = attach_payment_order.provider_order_id
    and p.approval_url = attach_payment_order.approval_url then
    return jsonb_build_object('ok',true);
  end if;
  if o.status <> 'created' or p.provider_order_id is not null then
    raise exception 'payment order % is not waiting for its provider order', o.id;
  end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update private.payment_provider_orders x set provider_order_id=attach_payment_order.provider_order_id,
    approval_url=attach_payment_order.approval_url where x.order_id=o.id;
  update public.payment_orders x set status='open', updated_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.attach_payment_order(uuid,text,text) from public,anon,authenticated;
grant execute on function public.attach_payment_order(uuid,text,text) to service_role;

-- public.begin_payment_capture(order_id, actor_id): the checkout's capture step (actor: the signed-in buyer) or the server's (no actor:
-- the webhook or the reconciler). Open to capturing once, answering the stored PayPal order id, the stable capture key and the frozen
-- price; any other status answers {status} only. Another account's or an unknown order is not-found.
create or replace function public.begin_payment_capture(order_id uuid, actor_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid; o public.payment_orders%rowtype; p private.payment_provider_orders%rowtype; now_ms bigint;
begin
  select x.owner_id into account from public.payment_orders x where x.id=begin_payment_capture.order_id;
  if not found or (begin_payment_capture.actor_id is not null and account <> begin_payment_capture.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=begin_payment_capture.order_id for update;
  if o.status <> 'open' then return jsonb_build_object('status',o.status); end if;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  if p.provider_order_id is null then raise exception 'open payment order % has no provider order', o.id; end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.payment_orders x set status='capturing', updated_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
  return jsonb_build_object('providerOrderId',p.provider_order_id,'captureKey',p.capture_key,'amountMinor',o.amount_minor,
    'currency',o.currency);
end $$;
revoke all on function public.begin_payment_capture(uuid,uuid) from public,anon,authenticated;
grant execute on function public.begin_payment_capture(uuid,uuid) to service_role;

-- public.payment_order_facts(order_id): the order's OrderFacts (supabase/functions/_shared/contracts/payments.ts), read after the
-- account lock so an outcome in progress is seen whole; null for an unknown order. No key and no time leave through it.
create or replace function public.payment_order_facts(order_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid;
begin
  select x.owner_id into account from public.payment_orders x where x.id=payment_order_facts.order_id;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  return (select jsonb_build_object('orderId',x.id,'ownerId',x.owner_id,'sku',x.sku,'status',x.status,'amountMinor',x.amount_minor,
      'currency',x.currency,'environment',x.environment,'providerOrderId',p.provider_order_id,'captureId',p.capture_id)
    from public.payment_orders x left join private.payment_provider_orders p on p.order_id=x.id where x.id=payment_order_facts.order_id);
end $$;
revoke all on function public.payment_order_facts(uuid) from public,anon,authenticated;
grant execute on function public.payment_order_facts(uuid) to service_role;

-- The receipted player commands' kinds, sorted: RECEIPTED_KINDS (supabase/functions/_shared/backend/commands.ts). A new receipted
-- command is added to both (tests/db/action-cap.test.ts compares them).
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['buy-back','buy-bag-slots','buy-listing','buy-shop','cancel-build','cancel-listing','change-appearance','claim-daily-reward',
    'create-character','create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'queue-build','redeem-coupon','salvage-item','sell-item','send-feedback','set-looks','set-tournament-opt-in','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;

notify pgrst, 'reload schema';
commit;
