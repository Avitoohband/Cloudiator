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
--        status answers {status} only (a second start never gets the key; the reconciler resumes with the key its due rows carry), and
--        so does an open order of another environment than payment_settings' (Task 2), which is never captured here.
--      * public.payment_order_facts(order_id): the order's OrderFacts {orderId, ownerId, sku, status, amountMinor, currency, environment,
--        providerOrderId, captureId}, or null for an unknown order.
--    - private.receipted_command_kinds() is restated from 34-items.sql with the three payments commands the merged game-command Edge
--      function serves with a receipt: buy-bag-slots, redeem-coupon and set-looks (23 kinds, sorted as RECEIPTED_KINDS; batch-2 ruling
--      R4), so the daily action cap charges them too. Nothing else changes.
--    - Task 2 added, in place (the Task 1 review's Minors 3 and 4): named CHECKs beside the tables (an order's positive USD amount,
--      known environment and updated_at_ms >= created_at_ms; the known environment of the PayPal records, events and reversals; an
--      entitlement's revoke_reason exactly when revoked and revoked_at_ms >= granted_at_ms), and begin_payment_capture's environment check.
-- 2. One settlement transition (Task 2).
--    - private.guard_payment_order (before update of public.payment_orders): the account, item, frozen price and environment never
--      change, nor the payment time once set; the status moves only as the table below allows (refunded and reversed are final; only
--      created, open, capturing and pending reach paid). private.guard_payment_provider_order (before insert or update of
--      private.payment_provider_orders): the order, environment and two stable keys never change, nor the PayPal order id, capture id
--      and approval link once set; its environment is its order's. (Times are not frozen: operator SQL may age an order; Task 8 owns
--      checked_at_ms.)
--    - public.apply_payment_outcome(outcome jsonb), for the payment Edge functions only (EXECUTE for service_role): every PayPal
--      outcome the checkout, webhook and reconciler settle (backend/payments.ts store.apply). outcome is exactly the merged contract's
--      PaymentOutcome {environment, orderId, providerOrderId, captureId, eventId, eventType, kind, amountMinor, currency}, kind one of
--      the merged Edge's 11 (the plan's 9 plus mismatch and conflict); anything else raises, writing nothing. In one transaction:
--      1) an unknown order: {ok:false, code:'not-found'}; 2) the account advisory lock, then the order and its PayPal record for update,
--      then database time; 3) a known (environment, eventId): its current status, nothing written; 4) refused with
--      {ok:false, code:'conflict'} and nothing written: another environment or PayPal order than the order's, another capture than the
--      order's own or a capture bound to another order, a capture outcome (completed, refunds, reversal, dispute) without a capture id,
--      a completion without the frozen amount and currency, or any outcome but mismatch and conflict naming another amount or
--      currency; 5) the gladiator (for no key update) and the account's entitlements (for update) are locked, and the event row is
--      written (a concurrent delivery of the same event then answers as known); 6) the transition, its grant checked under the lock
--      by the order's entitlement (any status), never by the order's status alone:
--        completed      created/open/capturing/pending -> refunded/reversed when payment_reversals holds the capture; review when the
--                       order already has an entitlement or the account holds max_per_account active ones (an owned cosmetic, 3 bag
--                       slots); else paid with one entitlement (source paypal, the lowest free slot). cancelled/failed -> the
--                       recorded refund or reversal, else review (money without a grant). paid (same capture), review, refunded,
--                       reversed: unchanged.
--        pending        created/open/capturing -> pending.        declined      open/capturing/pending -> failed.
--        not-approved   capturing -> open.                        cancelled     created/open -> cancelled.
--        full-refund,   the capture is recorded in payment_reversals (first kind kept); created/open/capturing/pending/paid/review
--        reversal       -> refunded/reversed (Medium 2 ruling of 2026-11-24 for the unpaid ones), revoking the order's active
--                       entitlement if any (reason refund/reversal, at database time, never before the grant) and taking a revoked
--                       Supporter Banner off (look_banner 'supporter' -> 'none') or a revoked camp dog (look_pet -> null).
--                       cancelled/failed/refunded/reversed: unchanged.
--        partial-refund, dispute   created/open/capturing/pending/paid -> review (a grant stays active).
--        mismatch       created/open/capturing/pending with no entitlement -> review (no grant); otherwise an audit as conflict.
--        conflict       an audit only: the event row (when there is one); no status, entitlement, look or capture change.
--        anything else  unchanged (the event row is still kept).
--      A status change stamps updated_at_ms, paid_at_ms (to paid) and closed_at_ms (to cancelled, failed, refunded, reversed) with
--      database time, never backwards, and binds the outcome's capture to an order that has none. Answer {ok:true, orderId (the
--      outcome's, verbatim), status}.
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
-- The snapshot's values (Task 2, from the Task 1 review's Minor 3): a positive USD price, a known environment, and an update time never
-- before the order's creation. Named, so a reapply replaces them.
alter table public.payment_orders drop constraint if exists payment_orders_amount_minor_check,
  drop constraint if exists payment_orders_currency_check, drop constraint if exists payment_orders_environment_check,
  drop constraint if exists payment_orders_updated_at_ms_check;
alter table public.payment_orders add constraint payment_orders_amount_minor_check check (amount_minor > 0),
  add constraint payment_orders_currency_check check (currency = 'USD'),
  add constraint payment_orders_environment_check check (environment in ('fake','sandbox','live')),
  add constraint payment_orders_updated_at_ms_check check (updated_at_ms >= created_at_ms);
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
-- A known environment (Task 2, Minor 3); section 2's guard holds it equal to its order's.
alter table private.payment_provider_orders drop constraint if exists payment_provider_orders_environment_check;
alter table private.payment_provider_orders add constraint payment_provider_orders_environment_check check (environment in ('fake','sandbox','live'));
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
alter table private.payment_events drop constraint if exists payment_events_environment_check;
alter table private.payment_events add constraint payment_events_environment_check check (environment in ('fake','sandbox','live'));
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
alter table private.payment_reversals drop constraint if exists payment_reversals_environment_check;
alter table private.payment_reversals add constraint payment_reversals_environment_check check (environment in ('fake','sandbox','live'));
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
-- Task 2 (Minor 3), on insert too: a reason exactly when revoked, and a revocation never before its grant.
alter table public.entitlements drop constraint if exists entitlements_revocation_check,
  drop constraint if exists entitlements_revoked_at_ms_check;
alter table public.entitlements add constraint entitlements_revocation_check check ((status = 'revoked') = (revoke_reason is not null)),
  add constraint entitlements_revoked_at_ms_check check (revoked_at_ms is null or revoked_at_ms >= granted_at_ms);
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
-- price; any other status, or an open order of another environment than payment_settings' (Task 2, Minor 4: it is never captured here,
-- so it stays open for reserve to cancel), answers {status} only. Another account's or an unknown order is not-found.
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
  if o.status <> 'open' or o.environment is distinct from (select s.environment from public.payment_settings s where s.singleton) then
    return jsonb_build_object('status',o.status);
  end if;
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

-- 2. One settlement transition (Task 2).

-- An order keeps its account, item, frozen price and environment, and its payment time once paid; its status moves only along the
-- transition table (the header's section 2), so nothing moves an order to paid except from created, open, capturing or pending.
-- Creation and update times are left to the functions (greatest(...)) and the table's check, so operator SQL may still age an order.
create or replace function private.guard_payment_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (new.id,new.owner_id,new.sku,new.amount_minor,new.currency,new.environment)
      is distinct from (old.id,old.owner_id,old.sku,old.amount_minor,old.currency,old.environment)
    or (old.paid_at_ms is not null and new.paid_at_ms is distinct from old.paid_at_ms) then
    raise exception 'a payment order keeps its account, item, price, environment and payment time';
  end if;
  if new.status <> old.status and not (case old.status
      when 'created' then new.status in ('open','pending','paid','cancelled','review','refunded','reversed')
      when 'open' then new.status in ('capturing','pending','paid','failed','cancelled','review','refunded','reversed')
      when 'capturing' then new.status in ('open','pending','paid','failed','review','refunded','reversed')
      when 'pending' then new.status in ('paid','failed','review','refunded','reversed')
      when 'paid' then new.status in ('review','refunded','reversed')
      when 'cancelled' then new.status in ('review','refunded','reversed')
      when 'failed' then new.status in ('review','refunded','reversed')
      when 'review' then new.status in ('refunded','reversed')
      else false end) then
    raise exception 'payment order % cannot move from % to %', old.id, old.status, new.status;
  end if;
  return new;
end $$;
revoke all on function private.guard_payment_order() from public,anon,authenticated;
grant execute on function private.guard_payment_order() to service_role;
drop trigger if exists guard_payment_order on public.payment_orders;
create trigger guard_payment_order before update on public.payment_orders for each row execute function private.guard_payment_order();

-- An order's PayPal record keeps its order, environment and stable keys, and its PayPal order id, capture id and approval link once
-- set; on every insert and update its environment is its order's (which never changes). checked_at_ms is the reconciler's (Task 8).
create or replace function private.guard_payment_provider_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'UPDATE' and ((new.order_id,new.environment,new.create_key,new.capture_key)
      is distinct from (old.order_id,old.environment,old.create_key,old.capture_key)
    or (old.provider_order_id is not null and new.provider_order_id is distinct from old.provider_order_id)
    or (old.capture_id is not null and new.capture_id is distinct from old.capture_id)
    or (old.approval_url is not null and new.approval_url is distinct from old.approval_url)) then
    raise exception 'a PayPal record keeps its order, environment, keys and ids';
  end if;
  if exists (select 1 from public.payment_orders x where x.id=new.order_id and x.environment<>new.environment) then
    raise exception 'a PayPal record has its order''s environment';
  end if;
  return new;
end $$;
revoke all on function private.guard_payment_provider_order() from public,anon,authenticated;
grant execute on function private.guard_payment_provider_order() to service_role;
drop trigger if exists guard_payment_provider_order on private.payment_provider_orders;
create trigger guard_payment_provider_order before insert or update on private.payment_provider_orders
  for each row execute function private.guard_payment_provider_order();

-- public.apply_payment_outcome(outcome): every PayPal outcome the payment Edge functions settle (backend/payments.ts store.apply), in one
-- transaction; see the header's section 2 for the order of steps and the transition table. Answers {ok:true, orderId (the outcome's,
-- verbatim), status}, or {ok:false, code:'conflict'|'not-found'} having written nothing; a malformed outcome raises.
create or replace function public.apply_payment_outcome(outcome jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare fact_kind text; fact_capture text; fact_event text; account uuid; o public.payment_orders%rowtype;
  p private.payment_provider_orders%rowtype; c public.paid_catalog%rowtype; now_ms bigint; next_status text; recorded_kind text;
  granted boolean; free_slot smallint; revoked_sku text;
begin
  -- Exactly a PaymentOutcome (supabase/functions/_shared/contracts/payments.ts).
  if jsonb_typeof(outcome) is distinct from 'object' or (select count(*) from jsonb_object_keys(outcome)) <> 9
    or not outcome ?& array['environment','orderId','providerOrderId','captureId','eventId','eventType','kind','amountMinor','currency']
    or jsonb_typeof(outcome->'environment') <> 'string'
    or jsonb_typeof(outcome->'orderId') <> 'string'
    or outcome->>'orderId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or jsonb_typeof(outcome->'providerOrderId') not in ('string','null')
    or jsonb_typeof(outcome->'captureId') not in ('string','null') or coalesce(outcome->>'captureId','x') !~ '^[A-Za-z0-9_-]{1,128}$'
    or jsonb_typeof(outcome->'eventId') not in ('string','null') or coalesce(outcome->>'eventId','x') !~ '^[A-Za-z0-9_-]{1,128}$'
    or jsonb_typeof(outcome->'eventType') not in ('string','null') or char_length(coalesce(outcome->>'eventType','x')) not between 1 and 128
    or (jsonb_typeof(outcome->'eventId') = 'string') <> (jsonb_typeof(outcome->'eventType') = 'string')
    or jsonb_typeof(outcome->'kind') <> 'string'
    or outcome->>'kind' not in ('completed','pending','declined','not-approved','cancelled','full-refund','partial-refund','reversal',
      'dispute','mismatch','conflict')
    or jsonb_typeof(outcome->'amountMinor') not in ('number','null')
    or jsonb_typeof(outcome->'currency') not in ('string','null') then
    raise exception 'invalid payment outcome';
  end if;
  fact_kind := outcome->>'kind'; fact_capture := outcome->>'captureId'; fact_event := outcome->>'eventId';
  select x.owner_id into account from public.payment_orders x where x.id=(outcome->>'orderId')::uuid;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  -- The lock order of every payment step: the account lock first, then the order and its PayPal record (below, the gladiator and the
  -- account's entitlements); database time is sampled after the lock.
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=(outcome->>'orderId')::uuid for update;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  -- A known event: the order's status, nothing written.
  if fact_event is not null and exists (select 1 from private.payment_events x
      where x.environment=outcome->>'environment' and x.event_id=fact_event) then
    return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',o.status);
  end if;
  -- Refused, nothing written: another environment or PayPal order; another capture than the order's own, or one bound to another
  -- order; a capture outcome without its capture; a completion without the order's frozen amount and currency, or any outcome naming
  -- another amount or currency (a mismatch or conflict carries PayPal's own, so it is not compared).
  if outcome->>'environment' is distinct from o.environment
    or outcome->>'providerOrderId' is distinct from p.provider_order_id
    or (fact_capture is not null and p.capture_id is not null and fact_capture <> p.capture_id)
    or (fact_capture is not null and exists (select 1 from private.payment_provider_orders x
      where x.environment=o.environment and x.capture_id=fact_capture and x.order_id<>o.id))
    or (fact_kind in ('completed','full-refund','reversal','partial-refund','dispute') and fact_capture is null)
    or (fact_kind not in ('mismatch','conflict') and (
      (fact_kind = 'completed' and (jsonb_typeof(outcome->'amountMinor') <> 'number' or jsonb_typeof(outcome->'currency') <> 'string'))
      or (jsonb_typeof(outcome->'amountMinor') = 'number' and (outcome->>'amountMinor')::numeric <> o.amount_minor)
      or (jsonb_typeof(outcome->'currency') = 'string' and outcome->>'currency' <> o.currency))) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  perform 1 from public.gladiators g where g.owner_id=account for no key update;
  perform 1 from public.entitlements e where e.owner_id=account order by e.id for update;
  -- The event, once per environment and id: a delivery of the same event that waited on its key answers as a known event.
  if fact_event is not null then
    insert into private.payment_events(environment,event_id,event_type,order_id,received_at_ms)
      values(o.environment,fact_event,outcome->>'eventType',o.id,now_ms) on conflict do nothing;
    if not found then return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',o.status); end if;
  end if;
  select * into c from public.paid_catalog k where k.sku=o.sku;
  -- The grant check, under the lock: any entitlement of this order (a review order can keep one), not its status.
  granted := exists (select 1 from public.entitlements e where e.order_id=o.id);
  next_status := o.status;
  if fact_kind = 'completed' then
    if o.status in ('created','open','capturing','pending','cancelled','failed') then
      select x.kind into recorded_kind from private.payment_reversals x where x.environment=o.environment and x.capture_id=fact_capture;
      if recorded_kind is not null then
        next_status := case recorded_kind when 'full-refund' then 'refunded' else 'reversed' end;
      elsif o.status in ('cancelled','failed') or granted or (select count(*) from public.entitlements e
          where e.owner_id=account and e.sku=o.sku and e.status='active') >= c.max_per_account then
        next_status := 'review';
      else
        next_status := 'paid';
        select min(s)::smallint into free_slot from generate_series(1,c.max_per_account) s
          where not exists (select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.slot=s and e.status='active');
        insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms) values(account,o.sku,free_slot,'paypal',o.id,now_ms);
      end if;
    end if;
  elsif fact_kind = 'pending' then
    if o.status in ('created','open','capturing') then next_status := 'pending'; end if;
  elsif fact_kind = 'declined' then
    if o.status in ('open','capturing','pending') then next_status := 'failed'; end if;
  elsif fact_kind = 'not-approved' then
    if o.status = 'capturing' then next_status := 'open'; end if;
  elsif fact_kind = 'cancelled' then
    if o.status in ('created','open') then next_status := 'cancelled'; end if;
  elsif fact_kind in ('full-refund','reversal') then
    -- Kept by capture, so a completion arriving after it grants nothing.
    insert into private.payment_reversals(environment,capture_id,kind,recorded_at_ms) values(o.environment,fact_capture,fact_kind,now_ms)
      on conflict do nothing;
    if o.status in ('created','open','capturing','pending','paid','review') then
      next_status := case fact_kind when 'full-refund' then 'refunded' else 'reversed' end;
      update public.entitlements e set status='revoked', revoked_at_ms=greatest(now_ms,e.granted_at_ms),
          revoke_reason=case fact_kind when 'full-refund' then 'refund' else 'reversal' end
        where e.order_id=o.id and e.status='active' returning e.sku into revoked_sku;
      -- The revoked item is taken off: the Supporter Banner shows None, the camp dog goes.
      if revoked_sku = 'supporter-banner' then
        update public.gladiators g set look_banner='none' where g.owner_id=account and g.look_banner='supporter';
      elsif revoked_sku = 'camp-dog' then
        update public.gladiators g set look_pet=null where g.owner_id=account and g.look_pet='camp-dog';
      end if;
    end if;
  elsif fact_kind in ('partial-refund','dispute') then
    if o.status in ('created','open','capturing','pending','paid') then next_status := 'review'; end if;
  elsif fact_kind = 'mismatch' then
    if o.status in ('created','open','capturing','pending') and not granted then next_status := 'review'; end if;
  end if;
  if next_status <> o.status then
    update public.payment_orders x set status=next_status, updated_at_ms=greatest(x.updated_at_ms,now_ms),
      paid_at_ms=case when next_status='paid' then greatest(x.updated_at_ms,now_ms) else x.paid_at_ms end,
      closed_at_ms=case when next_status in ('cancelled','failed','refunded','reversed') then greatest(x.updated_at_ms,now_ms)
        else x.closed_at_ms end
      where x.id=o.id;
    -- The order's own capture, once known, is bound to it (never another order's, never in place of its own).
    if fact_capture is not null and p.capture_id is null then
      update private.payment_provider_orders x set capture_id=fact_capture where x.order_id=o.id;
    end if;
  end if;
  return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',next_status);
end $$;
revoke all on function public.apply_payment_outcome(jsonb) from public,anon,authenticated;
grant execute on function public.apply_payment_outcome(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
