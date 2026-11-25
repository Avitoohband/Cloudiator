SET local check_function_bodies = off;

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
--      (verified webhook events: id, type, order, outcome kind and times) and private.payment_reversals (a refund or reversal PayPal reported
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
--        {ok:false, code:'not-found'}; an open order for an owned cosmetic or a full bag-slot allowance is cancelled before capture;
--        open to capturing answers {providerOrderId, captureKey, amountMinor, currency} once; any other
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
--    - private.guard_payment_order (before insert, update or delete of public.payment_orders): a new order starts created without
--      payment or close times, and only eligible cancelled/failed orders can be deleted (section 7). The account, item, price and environment never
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
--      then database time; 3) a settled (environment, eventId) for this order: its current status, nothing written; 4) refused with
--      {ok:false, code:'conflict'} and nothing written: another environment or PayPal order than the order's, another capture than the
--      order's own or a capture bound to another order, a capture outcome (completed, refunds, reversal, dispute) without a capture id,
--      a completion without the frozen amount and currency, or any outcome but mismatch and conflict naming another amount or
--      currency; 5) the gladiator (for no key update) and the account's entitlements (for update) are locked, and the event row is
--      written (a concurrent delivery of a settled event then answers as known); 6) the transition, its grant checked under the lock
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
--        conflict       an audit only (section 7); no status, entitlement, look or capture change.
--        anything else  unchanged (the event row is still kept).
--      A status change stamps updated_at_ms, paid_at_ms (to paid) and closed_at_ms (to cancelled, failed, refunded, reversed) with
--      database time, never backwards, and binds the outcome's capture to an order that has none. A verified full refund or reversal
--      also binds the capture when a cancelled/failed status stays unchanged, so its accounting record survives cleanup. Answer {ok:true, orderId (the
--      outcome's, verbatim), status}.
-- 3. Bag capacity and the owner's Looks (Task 3).
--    - Active bag-slot entitlements add ten slots each to the base 60. Refunds keep the inventory intact. New rows require room,
--      so a refunded bag can still top up stacks, sell reward overflow and settle jobs while it is over capacity.
--    - owner_state reads the same capacity and includes Looks from the gladiator and its owner's active entitlements.
-- 4. Renown bag slots (Task 4).
--    - buy_bag_slots uses available renown and shares the three-slot limit with PayPal and coupons. A created or open PayPal
--      bag-slot order is cancelled on purchase or owned; a capturing or pending order reserves one of the slots.
-- 5. Looks and their public projection (Task 4).
--    - set_looks checks ownership under the account lock, uses the free-change budget only for a changed choice and receipts it.
--    - The public actor shows only owned looks. Ownership changes and the gladiator's stored choices are published at commit.
-- 6. Coupons (Task 5).
--    - Only the normalized code's SHA-256 digest is stored. A redemption receipt keeps only the command kind and operation id.
--    - Redemption locks the account and checks the UTC-day failure budget. Every submitted code counts as a miss when the
--      account has no gladiator, without looking up the code. Otherwise lock the gladiator and then the coupon before granting.
--    - A grant closes the account's created or open PayPal order for that SKU when it fills the SKU's allowance.
--    - Operator issuance returns the code once and rejects notes containing a stored code. Operators can revoke coupons and
--      take back individual entitlements and their equipped looks.
-- 7. Reconciliation and record retention (Task 8).
--    - Retry unfinished orders, and rotate paid/review captures within 180 days of the last status change. The Edge acknowledges a
--      checked row explicitly. Conflicts are visible as audit-only, and a later real delivery of the same event can still settle.
--    - A rolling verified webhook budget and bounded cleanup, plus operator-only dispatch through Vault and pg_net.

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
-- the reconciler's last check. A conflict without a webhook event id leaves only its first observation time here.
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
alter table private.payment_provider_orders add column if not exists first_conflict_at_ms bigint;
-- A known environment (Task 2, Minor 3); section 2's guard holds it equal to its order's.
alter table private.payment_provider_orders drop constraint if exists payment_provider_orders_environment_check;
alter table private.payment_provider_orders add constraint payment_provider_orders_environment_check check (environment in ('fake','sandbox','live'));
alter table private.payment_provider_orders enable row level security;
revoke all on private.payment_provider_orders from public,anon,authenticated,service_role;
grant select,insert,update on private.payment_provider_orders to service_role;
drop policy if exists backend_only on private.payment_provider_orders;
create policy backend_only on private.payment_provider_orders to service_role using (true) with check (true);

-- Verified provider events, once per environment and event id. A conflict is an audit, and preserves the first audit time on settlement.
create table if not exists private.payment_events (
  environment text,
  event_id text,
  event_type text not null,
  order_id uuid,
  received_at_ms bigint not null,
  primary key (environment, event_id)
);
alter table private.payment_events add column if not exists outcome_kind text, add column if not exists audit_at_ms bigint;
alter table private.payment_events drop constraint if exists payment_events_outcome_kind_check;
alter table private.payment_events add constraint payment_events_outcome_kind_check check (outcome_kind in
  ('completed','pending','declined','not-approved','cancelled','full-refund','partial-refund','reversal','dispute','mismatch','conflict'));
alter table private.payment_events drop constraint if exists payment_events_environment_check;
alter table private.payment_events add constraint payment_events_environment_check check (environment in ('fake','sandbox','live'));
alter table private.payment_events enable row level security;
revoke all on private.payment_events from public,anon,authenticated,service_role;
grant select,insert,delete on private.payment_events to service_role;
grant update (outcome_kind,audit_at_ms,received_at_ms) on private.payment_events to service_role;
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
-- the webhook or the reconciler). Cancel an owned SKU under the account lock before returning a capture key. Open to capturing
-- once, answering the stored PayPal order id, the stable capture key and the frozen price. Other statuses and an open order of
-- another environment (which reserve may cancel) answer {status} only. Another account's or an unknown order is not-found.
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
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if o.status <> 'open' or o.environment is distinct from (select s.environment from public.payment_settings s where s.singleton) then
    return jsonb_build_object('status',o.status);
  end if;
  -- A coupon can grant while capture is in progress. If PayPal reopens the order, check ownership again before another capture.
  -- bag_slots_committed counts capturing and pending orders, so this open order is not included.
  if (case when o.sku='bag-slots' then private.bag_slots_committed(account)>=(
      select catalog.max_per_account from public.paid_catalog catalog where catalog.sku=o.sku)
    else exists(select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.status='active') end) then
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
      closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    return jsonb_build_object('status','cancelled');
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

-- An order starts created and moves only along the transition table. Keep the account, item, frozen price, environment and payment
-- time once paid. Only retainable unpaid terminal orders may be deleted (section 7).
-- Creation and update times are left to the functions (greatest(...)) and the table's check, so operator SQL may still age an order.
create or replace function private.guard_payment_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'INSERT' then
    if new.status is distinct from 'created' or new.paid_at_ms is not null or new.closed_at_ms is not null then
      raise exception 'a payment order starts created without payment or close times';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status not in ('cancelled','failed')
      or old.updated_at_ms >= floor(extract(epoch from clock_timestamp())*1000)::bigint - 7776000000
      or exists (select 1 from private.payment_provider_orders p join private.payment_reversals r
        on r.environment=p.environment and r.capture_id=p.capture_id where p.order_id=old.id) then
      raise exception 'only unpaid cancelled or failed payment orders older than 90 days can be deleted';
    end if;
    return old;
  end if;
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
  if (new.paid_at_ms is distinct from old.paid_at_ms and new.status <> 'paid')
    or (new.closed_at_ms is distinct from old.closed_at_ms and new.status not in ('cancelled','failed','refunded','reversed')) then
    raise exception 'a payment order can record payment or close times only in the corresponding state';
  end if;
  return new;
end $$;
revoke all on function private.guard_payment_order() from public,anon,authenticated;
grant execute on function private.guard_payment_order() to service_role;
drop trigger if exists guard_payment_order on public.payment_orders;
create trigger guard_payment_order before insert or update or delete on public.payment_orders
  for each row execute function private.guard_payment_order();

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
  prior_event private.payment_events%rowtype; event_outcome text; granted boolean; free_slot smallint; revoked_sku text;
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
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  -- Only a settled event for this order can short-circuit. Rows from before section 7 have no kind and are re-evaluated.
  if fact_event is not null and outcome->>'environment'=o.environment then
    select * into prior_event from private.payment_events x where x.environment=o.environment and x.event_id=fact_event;
    if found then
      if prior_event.order_id is distinct from o.id then return jsonb_build_object('ok',false,'code','conflict'); end if;
      if prior_event.outcome_kind <> 'conflict' then
        return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',o.status);
      end if;
    end if;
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
  -- The grant check, under the lock: any entitlement of this order (a review order can keep one), regardless of its status.
  granted := exists (select 1 from public.entitlements e where e.order_id=o.id);
  event_outcome := case when fact_kind='mismatch' and (granted or o.status not in ('created','open','capturing','pending'))
    then 'conflict' else fact_kind end;
  -- An audit can be promoted by a real outcome for the same event and order; retain its first audit time. A concurrent delivery
  -- for another order never claims this id, even if it passed the initial read before the first insert committed.
  if fact_event is not null then
    insert into private.payment_events as e(environment,event_id,event_type,order_id,received_at_ms,outcome_kind,audit_at_ms)
      values(o.environment,fact_event,outcome->>'eventType',o.id,now_ms,event_outcome,case when event_outcome='conflict' then now_ms end)
      on conflict (environment,event_id) do update set outcome_kind=excluded.outcome_kind, received_at_ms=excluded.received_at_ms,
        audit_at_ms=coalesce(e.audit_at_ms,excluded.audit_at_ms)
      where e.order_id=excluded.order_id and (e.outcome_kind is null or (e.outcome_kind='conflict' and excluded.outcome_kind<>'conflict'));
    if not found then
      if not exists (select 1 from private.payment_events e where e.environment=o.environment and e.event_id=fact_event and e.order_id=o.id) then
        return jsonb_build_object('ok',false,'code','conflict');
      end if;
      return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',o.status);
    end if;
  elsif event_outcome='conflict' and p.first_conflict_at_ms is null then
    update private.payment_provider_orders x set first_conflict_at_ms=now_ms where x.order_id=o.id;
  end if;
  if event_outcome='conflict' then return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',o.status); end if;
  select * into c from public.paid_catalog k where k.sku=o.sku;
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
    next_status := 'review';
  end if;
  if next_status <> o.status then
    update public.payment_orders x set status=next_status, updated_at_ms=greatest(x.updated_at_ms,now_ms),
      paid_at_ms=case when next_status='paid' then greatest(x.updated_at_ms,now_ms) else x.paid_at_ms end,
      closed_at_ms=case when next_status in ('cancelled','failed','refunded','reversed') then greatest(x.updated_at_ms,now_ms)
        else x.closed_at_ms end
      where x.id=o.id;
  end if;
  -- Reported full refunds and reversals must still be retained for accounting when the cancelled/failed status does not change.
  if fact_capture is not null and p.capture_id is null and (next_status <> o.status or fact_kind in ('full-refund','reversal')) then
    update private.payment_provider_orders x set capture_id=fact_capture where x.order_id=o.id;
  end if;
  return jsonb_build_object('ok',true,'orderId',outcome->>'orderId','status',next_status);
end $$;
revoke all on function public.apply_payment_outcome(jsonb) from public,anon,authenticated;
grant execute on function public.apply_payment_outcome(jsonb) to service_role;

-- 3. Bag capacity and the owner's Looks.

-- The account's active bag-slot entitlements add ten slots each. Callers already serialize writes via the existing locks.
create or replace function private.bag_capacity(gid uuid) returns integer
language sql stable security invoker set search_path='' as $$
  select 60+10*count(*)::integer
  from public.gladiators g join public.entitlements e on e.owner_id=g.owner_id
  where g.id=gid and e.sku='bag-slots' and e.status='active'
$$;
revoke all on function private.bag_capacity(uuid) from public,anon,authenticated;
grant execute on function private.bag_capacity(uuid) to service_role;

-- SQL34: keep the potion and upgrade checks and use the receiving gladiator's capacity for new rows.
create or replace function private.guard_inventory_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.id<>old.id or (new.item-array['ownerId','reservation','quantity','upgrade'])<>(old.item-array['ownerId','reservation','quantity','upgrade'])
      or (old.item->>'binding'='bound' and new.gladiator_id<>old.gladiator_id)
      or (old.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>old.item->'quantity') then raise exception 'immutable item'; end if;
    -- SQL34 B5: an upgrade only appears at 1 or rises by exactly 1 (the check below caps it at 3); it never falls or disappears.
    if new.item->'upgrade' is distinct from old.item->'upgrade' then
      if jsonb_typeof(new.item->'upgrade') is distinct from 'number' then raise exception 'immutable item'; end if;
      if (new.item->>'upgrade')::numeric<>coalesce((old.item->>'upgrade')::numeric,0)+1 then raise exception 'immutable item'; end if;
    end if;
  end if;
  if new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>'1'::jsonb then raise exception 'immutable item'; end if;
  -- SQL34 B1: a potion row holds a whole 1 to 10.
  if new.item->>'catalogId' in ('stamina-potion','health-potion') and (case when jsonb_typeof(new.item->'quantity')='number'
    then (new.item->>'quantity')::numeric not between 1 and 10 or trunc((new.item->>'quantity')::numeric)<>(new.item->>'quantity')::numeric
    else true end) then raise exception 'immutable item'; end if;
  -- SQL34 B5: an upgrade is a whole 1 to 3, on a weapon only (CATALOG_V1's sword, axe, spear and bow), on insert too.
  if new.item ? 'upgrade' then
    if jsonb_typeof(new.item->'upgrade') is distinct from 'number' then raise exception 'immutable item'; end if;
    if (new.item->>'upgrade')::numeric not in (1,2,3) or coalesce(new.item->>'catalogId','') !~ '^(sword|axe|spear|bow):' then
      raise exception 'immutable item';
    end if;
  end if;
  if tg_op='INSERT' or new.gladiator_id<>old.gladiator_id then
    -- All production callers already hold the sorted account/character locks (including future market transfers).
    perform 1 from public.gladiators where id=new.gladiator_id for update;
    if (select count(*) from public.item_instances where gladiator_id=new.gladiator_id)>=private.bag_capacity(new.gladiator_id) then raise exception 'inventory full'; end if;
  end if;
  return new;
end $$;

-- SQL34: check the capacity only for plans that place new rows.
create or replace function private.apply_inventory_plan(gid uuid, prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; baseline jsonb; plan jsonb:=prepared->'plan'; entry jsonb; row_item jsonb;
  item_id uuid; ids jsonb:='[]'::jsonb; peak numeric; total integer; stack_limit integer;
begin
  select owner_id into g.owner_id from public.gladiators where id=gid;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(g.owner_id::text,0));
  select * into g from public.gladiators where id=gid for update;
  perform 1 from public.wallets where gladiator_id=gid for update;
  perform 1 from public.item_instances where gladiator_id=gid order by id for update;
  select jsonb_build_object('items',coalesce(jsonb_object_agg(id::text,item->'quantity'),'{}'),'peakStrength',g.peak_strength)
    into baseline from public.item_instances where gladiator_id=gid;
  if prepared->'baseline' is distinct from baseline then return null; end if;
  if jsonb_typeof(plan) is distinct from 'object' or jsonb_typeof(plan->'retained') is distinct from 'array'
    or jsonb_typeof(plan->'stacked') is distinct from 'array' or plan->'rejected' is distinct from '[]'::jsonb
    or jsonb_typeof(prepared->'peakStrength') is distinct from 'number'
    or jsonb_typeof(plan->'overflowMoney') is distinct from 'number' then raise exception 'invalid inventory plan'; end if;
  peak:=(prepared->>'peakStrength')::numeric;
  if peak<g.peak_strength or peak>9007199254740991 or trunc(peak*100)<>peak*100
    or (plan->>'overflowMoney')::numeric not between 0 and 9007199254740991
    or trunc((plan->>'overflowMoney')::numeric)<>(plan->>'overflowMoney')::numeric then raise exception 'invalid inventory plan'; end if;
  select count(*) into total from public.item_instances where gladiator_id=gid;
  -- A refunded bag can be over capacity. Plans that only stack items or sell overflow still apply.
  if jsonb_array_length(plan->'retained')>0 and total+jsonb_array_length(plan->'retained')>private.bag_capacity(g.id)
    then return null; end if;
  -- Check every changed stack before mutation, so reservation changes cannot partially apply a plan. SQL34 B1: a stack is salvage
  -- (999 in all) or a potion (10 in all), each limited by its own catalog id.
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    select item into row_item from public.item_instances where id=(entry->>'itemId')::uuid and gladiator_id=gid;
    if not found or row_item->>'catalogId' not in ('salvage','stamina-potion','health-potion') or row_item->'reservation' is distinct from 'null'::jsonb
      or exists(select 1 from public.pending_build_items where public.pending_build_items.item_id=(entry->>'itemId')::uuid) then return null; end if;
    stack_limit:=case row_item->>'catalogId' when 'salvage' then 999 else 10 end;
    if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity')::numeric not between 1 and stack_limit
      or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric
      or (row_item->>'quantity')::numeric+(entry->>'quantity')::numeric>stack_limit then raise exception 'invalid inventory plan'; end if;
  end loop;
  -- SQL34 B1: a retained potion row holds a whole 1 to 10.
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId' in ('stamina-potion','health-potion') and (jsonb_typeof(entry->'quantity') is distinct from 'number'
      or (entry->>'quantity')::numeric not between 1 and 10 or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric)
      then raise exception 'invalid inventory plan'; end if;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    update public.item_instances set item=jsonb_set(item,'{quantity}',to_jsonb((item->>'quantity')::integer+(entry->>'quantity')::integer))
      where id=(entry->>'itemId')::uuid and gladiator_id=gid;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    item_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(item_id,gid,entry||jsonb_build_object('id',item_id,'ownerId',gid,'reservation',null));
    ids:=ids||jsonb_build_array(item_id);
  end loop;
  update public.gladiators set peak_strength=peak where id=gid;
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak);
end $$;

-- SQL35: a purchase must fit the new rows it opens. Potion top-ups open no rows.
create or replace function private.inventory_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; w public.wallets%rowtype; item jsonb; offer jsonb; result jsonb; applied jsonb;
  receipt uuid:=gen_random_uuid(); err text; quantity bigint; cost numeric; money_delta bigint:=0; renown_delta bigint:=0;
  remaining bigint; available numeric; target uuid; unit_value numeric;
  prepared_version text; active_version text; sold_ms bigint; potion boolean; room bigint; new_rows bigint;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=inventory_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'quantity') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (c->>'quantity')::numeric not between 1 and 999 or trunc((c->>'quantity')::numeric)<>(c->>'quantity')::numeric
    then return jsonb_build_object('ok',false,'code','invalid'); end if;
  quantity:=(c->>'quantity')::bigint;
  if kind='buy-shop' then
    if (select count(*) from jsonb_object_keys(c))<>5 or not(c ?& array['kind','operationId','catalogId','catalogVersion','quantity'])
      or jsonb_typeof(c->'catalogId') is distinct from 'string' or jsonb_typeof(c->'catalogVersion') is distinct from 'string'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
  elsif kind in ('sell-item','discard-item') then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','quantity'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid;
  else return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if g.processed_slot_index<private.planning_now_ms()/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  if kind='buy-shop' and c->>'catalogId'='banner' then
    offer:=prep->'offer';
    if quantity<>1 or prep->'cosmetic' is distinct from 'true'::jsonb or c->>'catalogVersion'<>'v1'
      or offer->>'catalogId' is distinct from 'banner' or offer->>'catalogVersion' is distinct from 'v1'
      or offer->>'currency' is distinct from 'renown' or jsonb_typeof(offer->'unitPrice') is distinct from 'number' then err:='invalid';
    elsif exists(select 1 from public.owned_cosmetics where gladiator_id=g.id and catalog_id='banner') then err:='conflict';
    else
      cost:=(offer->>'unitPrice')::numeric;
      select w.renown-coalesce(sum(r.renown),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if cost not between 1 and 9007199254740991 or trunc(cost)<>cost then err:='invalid';
      elsif cost>available then err:='insufficient-funds';
      else
        insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version) values(g.id,'banner','v1');
        renown_delta:=-cost::bigint;
        result:=jsonb_build_object('cosmeticId','banner','catalogVersion','v1','renownDebit',cost,'moneyDebit',0,'bound',true);
      end if;
    end if;
  elsif kind='buy-shop' then
    offer:=prep->'offer';
    -- SQL34 B1: a potion's units fill that potion's open stacks (v1, unreserved, not pending, under 10) first, then rows of 10.
    potion:=c->>'catalogId' in ('stamina-potion','health-potion');
    if potion then
      select coalesce(sum(10-(i.item->>'quantity')::integer),0) into room from public.item_instances i where i.gladiator_id=g.id
        and i.item->>'catalogId'=c->>'catalogId' and i.item->>'catalogVersion'='v1' and i.item->'reservation'='null'::jsonb
        and (i.item->>'quantity')::integer<10 and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
      new_rows:=(greatest(0,quantity-room)+9)/10;
    end if;
    if prep is null or prep='null'::jsonb or jsonb_typeof(offer) is distinct from 'object'
      or offer->>'catalogId' is distinct from c->>'catalogId' or offer->>'catalogVersion' is distinct from c->>'catalogVersion'
      or offer->>'currency' not in ('money','renown') or jsonb_typeof(offer->'unitPrice') is distinct from 'number'
      or jsonb_typeof(offer->'requiredLevel') is distinct from 'number' or (potion and quantity>10) then err:='invalid';
    elsif (offer->>'requiredLevel')::numeric>g.level or (offer->>'unitPrice')::numeric not between 1 and 9007199254740991
      or trunc((offer->>'unitPrice')::numeric)<>(offer->>'unitPrice')::numeric then err:='invalid';
    elsif not potion and (select count(*) from public.item_instances where gladiator_id=g.id)+quantity>private.bag_capacity(g.id) then err:='inventory-full';
    -- The bag counts the rows a potion purchase opens, not its units: a top-up that opens none fits a full bag (ruling R10).
    elsif potion and new_rows>0 and (select count(*) from public.item_instances where gladiator_id=g.id)+new_rows>private.bag_capacity(g.id) then err:='inventory-full';
    else
      cost:=(offer->>'unitPrice')::numeric*quantity;
      if cost>9007199254740991 then err:='invalid';
      else
        select (case when offer->>'currency'='money' then w.money else w.renown end)
          -coalesce(sum(case when offer->>'currency'='money' then r.money else r.renown end),0) into available
          from public.reservations r where r.gladiator_id=g.id and r.status='held';
        if cost>available then err:='insufficient-funds'; end if;
      end if;
    end if;
    if err is null then
      -- SQL34 B1: a potion plan holds exactly the units bought, in rows of that potion and top-ups of that potion's own stacks.
      if potion and (jsonb_typeof(prep->'plan'->'retained') is distinct from 'array' or jsonb_typeof(prep->'plan'->'stacked') is distinct from 'array'
        or prep->'plan'->'overflowMoney' is distinct from '0'::jsonb) then err:='invalid';
      elsif potion and (exists(select 1 from jsonb_array_elements(prep->'plan'->'retained') r where r->>'catalogId' is distinct from c->>'catalogId'
          or jsonb_typeof(r->'quantity') is distinct from 'number')
        or exists(select 1 from jsonb_array_elements(prep->'plan'->'stacked') s where jsonb_typeof(s->'quantity') is distinct from 'number'
          or not exists(select 1 from public.item_instances i where i.id::text=s->>'itemId' and i.gladiator_id=g.id and i.item->>'catalogId'=c->>'catalogId'))
        or (select coalesce(sum((r->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'retained') r)
          +(select coalesce(sum((s->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'stacked') s)<>quantity) then err:='invalid';
      elsif not potion and (jsonb_array_length(prep->'plan'->'retained')<>quantity or prep->'plan'->'stacked'<>'[]'::jsonb
        or prep->'plan'->'overflowMoney'<>'0'::jsonb) then err:='invalid';
      else
        applied:=private.apply_inventory_plan(g.id,prep);
        if applied is null then err:='conflict';
        else
          if offer->>'currency'='money' then money_delta:=-cost::bigint; else renown_delta:=-cost::bigint; end if;
          result:=jsonb_build_object('itemIds',applied->'itemIds','catalogId',c->'catalogId','catalogVersion',c->'catalogVersion','quantity',quantity,
            'currency',offer->'currency','moneyDebit',-money_delta,'renownDebit',-renown_delta,'bound',offer->>'currency'='renown','peakStrength',applied->'peakStrength');
        end if;
      end if;
    end if;
  else
    select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items where item_id=target)
      or quantity>(item->>'quantity')::bigint then err:='invalid';
    -- SQL34 B3 (Task 9b): never below the health potions set aside for a fight.
    elsif item->>'catalogId'='health-potion' and quantity>private.health_potion_spare(g.id) then err:='conflict';
    elsif kind='sell-item' then
      if item->>'origin'='renown' or item->>'binding'<>'tradable' or prep is null or prep='null'::jsonb
        or prep->>'catalogId' is distinct from item->>'catalogId' or prep->>'catalogVersion' is distinct from item->>'catalogVersion'
        or jsonb_typeof(prep->'unitValue') is distinct from 'number' then err:='invalid';
      else
        unit_value:=(prep->>'unitValue')::numeric;
        if item->>'catalogId'='salvage' then
          if prep ? 'rulesVersion' and not (prep->'rulesVersion'='"v1"'::jsonb or (jsonb_typeof(prep->'rulesVersion')='string' and private.rules_at_least_v2(prep->>'rulesVersion'))) then err:='invalid';
          else
            -- The legacy unstamped preparation carries v1's price. Only committed receipts replay across versions.
            prepared_version:=coalesce(prep->>'rulesVersion','v1');
            -- A separate read after the account guard sees any switch that committed while this sale waited.
            select private.active_rules_version() into active_version;
            if active_version is distinct from prepared_version then
              return jsonb_build_object('ok',false,'code','unavailable');
            elsif unit_value<>(case when active_version='v1' then 10 when private.rules_at_least_v2(active_version) then 4 end) then err:='invalid';
            end if;
          end if;
        -- SQL34 B1: a potion sells at CATALOG_V1.potions' npcSellValue, 8 (stamina) or 6 (health); another prepared value is a
        -- constant out of step with this source: unavailable, with no receipt.
        elsif item->>'catalogId' in ('stamina-potion','health-potion') then
          if unit_value<>(case item->>'catalogId' when 'stamina-potion' then 8 else 6 end) then
            return jsonb_build_object('ok',false,'code','unavailable');
          end if;
        end if;
        if err is null then
          cost:=unit_value*quantity;
          if unit_value not between 1 and 9007199254740991 or trunc(unit_value)<>unit_value or cost>9007199254740991
            or w.money::numeric+cost>9007199254740991 then err:='invalid'; else money_delta:=cost::bigint; end if;
        end if;
      end if;
    end if;
    if err is null then
      remaining:=(item->>'quantity')::bigint-quantity;
      if remaining=0 then delete from public.item_instances where id=target;
      else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(remaining)) where i.id=target; end if;
      result:=jsonb_build_object('itemId',target,'quantity',quantity,'remainingQuantity',remaining);
      if kind='sell-item' then result:=result||jsonb_build_object('moneyCredit',money_delta); end if;
    end if;
  end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is null and kind<>'discard-item' then
    update public.wallets set money=money+money_delta,renown=renown+renown_delta where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,money_delta,renown_delta,case kind when 'buy-shop' then 'shop-purchase' else 'npc-sale' end);
  end if;
  -- M34: a gear sale's snapshot, after its receipt; first the gladiator's sales of earlier game days go (none can be bought back).
  -- SQL34 B1: a potion, like salvage, has no buy back.
  if err is null and kind='sell-item' and item->>'catalogId' not in ('salvage','stamina-potion','health-potion') then
    sold_ms:=private.planning_now_ms();
    delete from public.npc_sales n where n.gladiator_id=g.id and n.sold_at_ms<sold_ms-sold_ms%14400000;
    insert into public.npc_sales(gladiator_id,item_id,item,price,sold_at_ms,sale_receipt_id) values(g.id,target,item,money_delta,sold_ms,receipt);
  end if;
  return result;
end $$;
revoke all on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  to service_role;

-- SQL34: a Marketplace transfer must fit in the buyer's bag.
create or replace function private.market_command(actor_id uuid,operation_id uuid,input jsonb,kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; s public.gladiators%rowtype; w public.wallets%rowtype; sw public.wallets%rowtype;
  l private.market_listings%rowtype; offered jsonb; result jsonb; err text; receipt uuid:=gen_random_uuid(); sale_receipt uuid:=gen_random_uuid();
  sale_request jsonb; target uuid; listing uuid; price bigint; fee bigint; now_ms bigint; buyer_gid uuid; seller_gid uuid; seller_owner uuid;
  listed_item uuid; account record; available numeric; baseline numeric; next_peak numeric;
  uuid_shape constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or kind is null
    or kind not in ('create-listing','cancel-listing','buy-listing') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='buy-listing' then
    -- Unlocked reads choose the lock set only (a listing's seller and item never change); all else is read under the locks.
    select x.id into buyer_gid from public.gladiators x where x.owner_id=actor_id;
    if jsonb_typeof(c->'listingId')='string' and c->>'listingId' ~ uuid_shape then
      select m.seller_gladiator_id,x.owner_id,m.item_id into seller_gid,seller_owner,listed_item
        from private.market_listings m join public.gladiators x on x.id=m.seller_gladiator_id where m.id=(c->>'listingId')::uuid;
    end if;
  end if;
  if buyer_gid is not null and seller_gid is not null then
    -- Both account locks in gladiator order, as boundary_start takes every member's: a purchase cannot deadlock a boundary.
    for account in select x.owner from (values (buyer_gid,actor_id),(seller_gid,seller_owner)) x(gid,owner) order by x.gid loop
      perform pg_advisory_xact_lock(hashtextextended(account.owner::text,0));
    end loop;
  else
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  end if;
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=market_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  -- Shape: invalid, never recorded. Whole prices from 2 to 1,000,000,000 (Decision 2; the lowest price 2 is launch feedback's).
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='create-listing' then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','price'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ uuid_shape
      or jsonb_typeof(c->'price') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (c->>'price')::numeric not between 2 and 1000000000 or trunc((c->>'price')::numeric)<>(c->>'price')::numeric then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid; price:=(c->>'price')::bigint;
  else
    if (select count(*) from jsonb_object_keys(c))<>3 or not(c ?& array['kind','operationId','listingId'])
      or jsonb_typeof(c->'listingId') is distinct from 'string' or c->>'listingId' !~ uuid_shape then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    listing:=(c->>'listingId')::uuid;
  end if;
  if kind='buy-listing' then
    -- Decision 8: the backend's historical-strength preparation for the buyer, checked against the baseline below.
    if jsonb_typeof(prep) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(prep))<>2 or jsonb_typeof(prep->'baselinePeakStrength') is distinct from 'number'
      or jsonb_typeof(prep->'nextPeakStrength') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    baseline:=(prep->>'baselinePeakStrength')::numeric; next_peak:=(prep->>'nextPeakStrength')::numeric;
    if baseline<0 or next_peak<baseline or next_peak>9007199254740991 or trunc(next_peak*100)<>next_peak*100 then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    if buyer_gid is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  end if;

  if kind='buy-listing' and seller_gid is not null then
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.gladiators where id=account.gid for update;
    end loop;
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.wallets where gladiator_id=account.gid for update;
    end loop;
    select * into g from public.gladiators where id=buyer_gid;
    select * into s from public.gladiators where id=seller_gid;
    select * into w from public.wallets where gladiator_id=buyer_gid;
    select * into sw from public.wallets where gladiator_id=seller_gid;
    -- The listed item only while the seller still owns it: a sold item belongs to an account whose lock is not held here.
    perform 1 from public.item_instances where gladiator_id=buyer_gid or (id=listed_item and gladiator_id=seller_gid) order by id for update;
    perform 1 from private.market_listings where id=listing for update;
  else
    select * into g from public.gladiators where owner_id=actor_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    select * into w from public.wallets where gladiator_id=g.id for update;
    perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  end if;
  now_ms:=private.planning_now_ms();
  -- A transient processing result is not retained: this exact operation may succeed after catch-up (either party, for a buy).
  if g.processed_slot_index<now_ms/4800000 or (s.id is not null and s.processed_slot_index<now_ms/4800000) then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  -- S-04 (2.0): buying from another player needs the buyer's gladiator at level 3 or higher. Decided after the processing check and
  -- before any receipt: the refusal is not retained, so the same operation buys once the gladiator reaches level 3.
  if kind='buy-listing' and g.level<3 then return jsonb_build_object('ok',false,'code','level-required'); end if;
  if kind<>'buy-listing' then perform private.expire_seller_listings(g.id,now_ms);
  elsif s.id is not null then perform private.expire_seller_listings(s.id,now_ms); end if;

  if kind='create-listing' then
    select i.item into offered from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif offered->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target)
      or offered->>'binding' is distinct from 'tradable' or offered->>'origin' is not distinct from 'renown' then err:='invalid';
    elsif (select count(*) from private.market_listings m where m.seller_gladiator_id=g.id and m.status='open')>=5 then err:='invalid';
    -- SQL34 B3 (Task 9b): a listing takes the whole stack, never below the health potions set aside for a fight.
    elsif offered->>'catalogId'='health-potion' and (offered->>'quantity')::bigint>private.health_potion_spare(g.id) then err:='conflict';
    else
      listing:=gen_random_uuid();
      result:=jsonb_build_object('listingId',listing,'expiresAtMs',now_ms+604800000);
    end if;
  else
    -- Only the seller's own listing row is locked by a cancel; a buy already holds its listing row.
    if kind='cancel-listing' then select * into l from private.market_listings m where m.id=listing and m.seller_gladiator_id=g.id for update;
    elsif s.id is not null then select * into l from private.market_listings m where m.id=listing; end if;
    if l.id is null then err:='not-found';
    elsif l.status='sold' then err:='sold';
    elsif l.status='expired' then err:='expired';
    elsif l.status<>'open' then err:='not-found';
    elsif kind='cancel-listing' then result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id);
    elsif l.seller_gladiator_id=g.id then err:='invalid';
    elsif (select count(*) from public.item_instances where gladiator_id=g.id)>=private.bag_capacity(g.id) then err:='inventory-full';
    else
      -- 5 % floored, at least 1 gold (launch feedback): no sale moves money for free.
      fee:=greatest(1,l.price*5/100);
      select w.money-coalesce(sum(r.money),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if l.price>available then err:='insufficient-funds';
      elsif sw.money::numeric+(l.price-fee)>9007199254740991 then err:='invalid';
      elsif baseline<>g.peak_strength then err:='conflict';
      else result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee);
      end if;
    end if;
  end if;

  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is not null then return result; end if;
  if kind='create-listing' then
    insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
      values(listing,g.id,target,price,now_ms,now_ms+604800000,'open');
    update public.item_instances set item=jsonb_set(item,'{reservation}',jsonb_build_object('kind','listing','referenceId',listing)) where id=target;
    insert into public.market_offers(id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms)
      values(listing,g.id,g.name,jsonb_build_object('catalogId',offered->'catalogId','catalogVersion',offered->'catalogVersion','tier',offered->'tier',
        'rarity',offered->'rarity','stats',offered->'stats','quantity',offered->'quantity')
        -- SQL34 B5: the listed weapon's forge upgrade travels with its public offer.
        ||case when offered ? 'upgrade' then jsonb_build_object('upgrade',offered->'upgrade') else '{}'::jsonb end,price,now_ms,now_ms+604800000);
  elsif kind='cancel-listing' then
    perform private.market_close_listing(l.id,'cancelled',receipt);
  else
    sale_request:=jsonb_build_object('kind','market-sale','listingId',l.id);
    insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(s.owner_id,gen_random_uuid(),sale_receipt,s.id,sale_request,sha256(convert_to(sale_request::text,'UTF8')),
        jsonb_build_object('ok',true,'receiptId',sale_receipt,'value',jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee,
          'moneyCredit',l.price-fee)));
    update public.wallets set money=money-l.price where gladiator_id=g.id;
    update public.wallets set money=money+(l.price-fee) where gladiator_id=s.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,-l.price,0,'market-purchase'),(s.id,sale_receipt,l.price-fee,0,'market-sale');
    -- Two UPDATEs (guard_reserved_item): release the listing reservation, then move the owner and item.ownerId together.
    update public.item_instances set item=jsonb_set(item,'{reservation}','null')
      where id=l.item_id and gladiator_id=s.id and item->'reservation'=jsonb_build_object('kind','listing','referenceId',l.id)
        and item->>'binding'='tradable' and item->>'origin' is distinct from 'renown';
    if not found then raise exception 'listed item unavailable'; end if;
    update public.item_instances set gladiator_id=g.id,item=jsonb_set(item,'{ownerId}',to_jsonb(g.id::text)) where id=l.item_id;
    update private.market_listings set status='sold',terminal_receipt_id=receipt,buyer_gladiator_id=g.id where id=l.id;
    delete from public.market_offers where id=l.id;
    update public.gladiators set peak_strength=next_peak where id=g.id and peak_strength<>next_peak;
  end if;
  return result;
end $$;
revoke all on function private.market_command(uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.market_command(uuid,uuid,jsonb,text) to service_role;

-- SQL28: a buy-back needs a slot for the returned item.
create or replace function public.buy_back(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; w public.wallets%rowtype; s public.npc_sales%rowtype; result jsonb; err text;
  receipt uuid:=gen_random_uuid(); now_ms bigint; day_start bigint; available numeric; baseline numeric; next_peak numeric;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=buy_back.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId','saleId']
    or c->>'kind' is distinct from 'buy-back' or c->>'operationId' is distinct from operation_id::text
    or not private.safe_integer(c->'saleId',1) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- The preparation: none (JSON null or absent), or exactly the scored item and the historical strength before and after. Nested
  -- checks, because jsonb_object_keys fails on a scalar and SQL does not promise the order of OR terms.
  if prep='null'::jsonb then prep:=null; end if;
  if prep is not null then
    if jsonb_typeof(prep) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(prep) k) is distinct from array['baselinePeakStrength','itemId','nextPeakStrength']
      or jsonb_typeof(prep->'itemId') is distinct from 'string'
      or coalesce(prep->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',true)
      or jsonb_typeof(prep->'baselinePeakStrength') is distinct from 'number'
      or jsonb_typeof(prep->'nextPeakStrength') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    baseline:=(prep->>'baselinePeakStrength')::numeric; next_peak:=(prep->>'nextPeakStrength')::numeric;
    if baseline<0 or next_peak<baseline or next_peak>9007199254740991 or trunc(next_peak*100)<>next_peak*100 then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  day_start:=now_ms-now_ms%14400000;
  select * into s from public.npc_sales n where n.id=(c->>'saleId')::bigint and n.gladiator_id=g.id for update;
  if not found then err:='not-found';
  elsif s.bought_back_at_ms is not null or s.sold_at_ms<day_start or s.sold_at_ms>=day_start+14400000
    or (select count(*) from public.npc_sales n where n.gladiator_id=g.id and n.sold_at_ms>=day_start
      and n.sold_at_ms<day_start+14400000 and n.id>s.id)>=10 then err:='expired';
  elsif exists(select 1 from public.item_instances i where i.id=s.item_id) then err:='conflict';
  elsif (select count(*) from public.item_instances i where i.gladiator_id=g.id)>=private.bag_capacity(g.id) then err:='inventory-full';
  else
    select w.money-coalesce(sum(r.money),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
    if s.price>available then err:='insufficient-funds';
    elsif prep is null or prep->>'itemId' is distinct from s.item_id::text or baseline<>g.peak_strength then err:='conflict';
    else result:=jsonb_build_object('itemId',s.item_id,'moneyDebit',s.price);
    end if;
  end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is null then
    insert into public.item_instances(id,gladiator_id,item) values(s.item_id,g.id,s.item);
    update public.npc_sales n set bought_back_at_ms=now_ms,buy_back_receipt_id=receipt where n.id=s.id;
    update public.wallets set money=money-s.price where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(g.id,receipt,-s.price,0,'npc-buy-back');
    update public.gladiators set peak_strength=next_peak where id=g.id and peak_strength<>next_peak;
  end if;
  return result;
end $$;
revoke all on function public.buy_back(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.buy_back(uuid,uuid,jsonb) to service_role;

-- SQL33: Day 7's salvage goes in an open stack or a free slot. Otherwise it is sold for gold.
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
    if stack is null and (select count(*) from public.item_instances i where i.gladiator_id=g.id)>=private.bag_capacity(g.id) then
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

-- SQL34: after freeing the salvaged item's slot, any new row must fit (R10).
create or replace function public.salvage_item(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; item jsonb; target uuid;
  receipt uuid:=gen_random_uuid(); now_ms bigint; units integer; stack uuid; room integer; placed integer; new_id uuid; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=salvage_item.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['itemId','kind','operationId']
    or c->>'kind' is distinct from 'salvage-item' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'itemId') is distinct from 'string'
    or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  target:=(c->>'itemId')::uuid;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  -- CATALOG_V1 gear only (template:tier:kind): salvage and the potions are never salvaged.
  if coalesce(item->>'catalogId','') !~ '^(sword|axe|spear|bow|round-shield|leather-hood|iron-helmet|light-armor|heavy-armor|light-boots|heavy-boots):(1|5|10):(common|uncommon|rare|renown)$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  -- SALVAGE_YIELD (domain/forge.ts): byTier 1, 5, 10 -> 1, 2, 3; byRarity uncommon 1, rare 2 (common and renown 0).
  units:=(array[1,2,3])[array_position(array['1','5','10'],split_part(item->>'catalogId',':',2))]
    +(case split_part(item->>'catalogId',':',3) when 'uncommon' then 1 when 'rare' then 2 else 0 end)
    -- upgradeRefund (domain/forge.ts): the sum of FORGE.salvageCosts [2, 4, 6] for the upgrades paid: +1 2, +2 6, +3 12.
    +(case coalesce((item->>'upgrade')::integer,0) when 1 then 2 when 2 then 6 when 3 then 12 else 0 end);
  -- The first open stack (as claim_daily_reward's Day 7 salvage finds it) takes what it can; the rest opens one row.
  select i.id,999-(i.item->>'quantity')::integer into stack,room from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::integer<999
    and i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
    order by i.id limit 1;
  placed:=least(units,coalesce(room,0));
  -- Ruling R10: refuse before writing if the bag is still full without the salvaged item and a new row is needed.
  if units>placed and (select count(*) from public.item_instances i where i.gladiator_id=g.id)-1>=private.bag_capacity(g.id) then
    return jsonb_build_object('ok',false,'code','inventory-full');
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('itemId',target,'salvage',units,
    'salvageOwned',units+(select coalesce(sum((i.item->>'quantity')::bigint),0) from public.item_instances i
      where i.gladiator_id=g.id and i.item->>'catalogId'='salvage')));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  delete from public.item_instances where id=target;
  if placed>0 then
    update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb((i.item->>'quantity')::integer+placed)) where i.id=stack;
  end if;
  if units>placed then
    new_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(new_id,g.id,jsonb_build_object('catalogId','salvage','catalogVersion','v1',
      'tier',1,'rarity','common','stats',jsonb_build_object('damage',0,'armor',0,'weight',0,'intervalMs',0,
        'attributes',jsonb_build_object('strength',0,'agility',0,'vitality',0,'endurance',0,'precision',0)),
      'quantity',units-placed,'origin','expedition','binding','tradable','id',new_id,'ownerId',g.id,'reservation',null));
  end if;
  return result;
end $$;
revoke all on function public.salvage_item(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.salvage_item(uuid,uuid,jsonb) to service_role;

-- SQL35: one owner-scoped entitlement read supplies capacity and Looks, using the view caller's table grants and RLS.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots),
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
  'staminaPotions',(select jsonb_build_object('drunkToday',case when p.game_day>=gd.today then p.drunk else 0 end,'nextGameDayAtMs',(gd.today+1)*14400000)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 as today) gd),
  -- B3 (Task 9b): the health potions the gladiator's activities set aside for their fights (0 when none).
  'healthPotionsSetAside',coalesce((select sum(sa.units) from public.potion_set_asides sa where sa.gladiator_id=g.id),0),
  -- SQL35 section 6: the free attribute reset (null without a grant), and when the reset build took effect (its slot's start).
  'attributeReset',case when ar.gladiator_id is null then null when ar.used_at_ms is not null then 'used'
    when b.pending_build->'freeReset'='true'::jsonb then 'pending' else 'available' end,
  'attributeResetUsedAtMs',ar.used_slot*4800000,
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
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id
  cross join lateral (
    select (count(*) filter (where e.sku='bag-slots'))::integer as bag_slots,
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where e.sku in ('supporter-banner','camp-dog')),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;

-- 4. Renown bag slots.

-- Only a PayPal order already in capture can still grant another slot. Callers hold the account advisory lock.
create or replace function private.bag_slots_committed(owner_id uuid) returns integer
language sql stable security invoker set search_path='' as $$
  select (select count(*) from public.entitlements e
    where e.owner_id=$1 and e.sku='bag-slots' and e.status='active')::integer
    + (select count(*) from public.payment_orders o
    where o.owner_id=$1 and o.sku='bag-slots' and o.status in ('capturing','pending'))::integer
$$;
revoke all on function private.bag_slots_committed(uuid) from public,anon,authenticated;
grant execute on function private.bag_slots_committed(uuid) to service_role;

-- Use buy_back's command and receipt pattern, and inventory_command's available-renown calculation for the Arena banner.
create or replace function public.buy_bag_slots(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  w public.wallets%rowtype; catalog public.paid_catalog%rowtype; now_ms bigint; available numeric; at_limit boolean; free_slot smallint;
  receipt uuid:=gen_random_uuid(); result jsonb; capacity integer;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=buy_bag_slots.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'buy-bag-slots' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if g.processed_slot_index<private.planning_now_ms()/4800000 then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  select * into catalog from public.paid_catalog p where p.sku='bag-slots';
  if catalog.renown_price is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
  at_limit:=private.bag_slots_committed(actor_id)>=catalog.max_per_account;
  if not at_limit then
    select * into strict w from public.wallets where gladiator_id=g.id for update;
    select w.renown-coalesce(sum(r.renown),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
    if available<catalog.renown_price then return jsonb_build_object('ok',false,'code','insufficient-funds'); end if;
  end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.payment_orders o set status='cancelled',updated_at_ms=greatest(o.updated_at_ms,now_ms),
    closed_at_ms=greatest(o.updated_at_ms,now_ms)
    where o.owner_id=actor_id and o.sku='bag-slots' and o.status in ('created','open');
  if at_limit then return jsonb_build_object('ok',false,'code','owned'); end if;
  select min(s)::smallint into free_slot from generate_series(1,catalog.max_per_account) s
    where not exists(select 1 from public.entitlements e where e.owner_id=actor_id
      and e.sku='bag-slots' and e.slot=s and e.status='active');
  insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) values(actor_id,'bag-slots',free_slot,'renown',now_ms);
  capacity:=private.bag_capacity(g.id);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,
    'value',jsonb_build_object('bagSlotsBought',(capacity-60)/10,'capacity',capacity));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  update public.wallets set renown=renown-catalog.renown_price where gladiator_id=g.id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
    values(g.id,receipt,0,-catalog.renown_price,'bag-slots');
  return result;
end $$;
revoke all on function public.buy_bag_slots(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.buy_bag_slots(uuid,uuid,jsonb) to service_role;

-- 5. Looks and their public projection.

-- Follow SQL32 change_appearance's free-change and receipt pattern. Match settlement's account-then-gladiator locking.
create or replace function public.set_looks(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  banner text; pet text; looks jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_looks.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  banner:=c->>'banner'; pet:=c->>'pet';
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['banner','kind','operationId','pet']
    or c->>'kind' is distinct from 'set-looks' or c->>'operationId' is distinct from operation_id::text
    or banner is null or banner not in ('none','arena','supporter') or pet is null or pet not in ('none','camp-dog') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if (banner='arena' and not exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner'))
    or (banner='supporter' and not exists(select 1 from public.entitlements e
      where e.owner_id=actor_id and e.sku='supporter-banner' and e.status='active'))
    or (pet='camp-dog' and not exists(select 1 from public.entitlements e
      where e.owner_id=actor_id and e.sku='camp-dog' and e.status='active')) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  looks:=jsonb_build_object('banner',banner,'pet',pet);
  pet:=nullif(pet,'none');
  -- A null banner still uses the Arena fallback. Choosing 'none' explicitly turns that fallback off.
  if (g.look_banner,g.look_pet) is not distinct from (banner,pet) then
    return jsonb_build_object('ok',true,'value',looks);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set look_banner=banner,look_pet=pet where id=g.id;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',looks);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;

-- SQL06: resolve a cosmetic entitlement's account to its gladiator; other projection sources retain their existing keys.
create or replace function private.project_changed_character() returns trigger language plpgsql security invoker set search_path='' as $$
declare gid uuid;
begin
  if tg_table_name='gladiators' then gid:=coalesce(new.id,old.id);
  elsif tg_table_name='activity_stages' then select gladiator_id into gid from public.activities where id=coalesce(new.activity_id,old.activity_id);
  elsif tg_table_name='entitlements' then select id into gid from public.gladiators where owner_id=new.owner_id;
  else gid:=coalesce(new.gladiator_id,old.gladiator_id); end if;
  if gid is not null then perform private.project_character(gid); end if;
  return null;
end $$;
revoke all on function private.project_changed_character() from public,anon,authenticated;
grant execute on function private.project_changed_character() to service_role;

-- Publish ownership changes even when the gladiator's equipped columns and titles stay the same.
drop trigger if exists project_changed_character on public.owned_cosmetics;
create constraint trigger project_changed_character after insert on public.owned_cosmetics
  deferrable initially deferred for each row when (new.catalog_id='banner') execute function private.project_changed_character();
drop trigger if exists project_changed_character on public.entitlements;
create constraint trigger project_changed_character after insert or update on public.entitlements
  deferrable initially deferred for each row when (new.sku in ('supporter-banner','camp-dog')) execute function private.project_changed_character();

-- SQL34: add the owned banner and pet to the shared world actor and profile actor.
create or replace function private.project_character(gid uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; b jsonb; a public.activities%rowtype; actor jsonb; silhouettes jsonb; awarded_prestige jsonb;
  resting boolean; idle boolean; card jsonb; registered_bot boolean; off_duty boolean:=false; returns_at bigint; bot_dungeon text;
begin
  select * into g from public.gladiators where id=gid;
  if not found then return; end if;
  select current_build into b from public.builds where gladiator_id=gid;
  if b is null then return; end if;
  -- Only an authoritative published activity is visible. Preparing snapshots remain private.
  select * into a from public.activities where gladiator_id=gid and status<>'preparing'
    and published_at_ms is not null and published_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
    order by slot_index desc limit 1;
  -- Task 23.8: resting in its processed slot, it shows no activity, whatever its latest one was.
  resting:=exists(select 1 from public.character_rests r where r.gladiator_id=gid and r.since_slot<=g.processed_slot_index
    and g.processed_slot_index<=r.through_slot);
  registered_bot:=exists(select 1 from private.bots r where r.gladiator_id=gid);
  if registered_bot then
    select d.directive='off-duty',d.returns_at_ms into off_duty,returns_at from private.bot_slot_duty d
      where d.gladiator_id=gid and d.slot_index=g.processed_slot_index;
    off_duty:=coalesce(off_duty,true);
    if not off_duty and a.resolved_kind='dungeon' then
      select r.dungeon_id into bot_dungeon from private.dungeon_runs r where r.slot_index=a.slot_index
        and r.assignment->'seats' @> jsonb_build_array(jsonb_build_object('kind','bot','activityId',a.id));
    end if;
  end if;
  idle:=resting or off_duty;
  select coalesce(jsonb_agg(silhouette order by silhouette),'[]'::jsonb) into silhouettes from (
    select case split_part(i.item->>'catalogId',':',1)
      when 'sword' then 'weapon-sword' when 'axe' then 'weapon-axe' when 'spear' then 'weapon-spear' when 'bow' then 'weapon-bow'
      when 'round-shield' then 'offhand-shield' when 'leather-hood' then 'head-hood' when 'iron-helmet' then 'head-helmet'
      when 'light-armor' then 'armor-light' when 'heavy-armor' then 'armor-heavy' when 'light-boots' then 'feet-light'
      when 'heavy-boots' then 'feet-heavy' end as silhouette
    from public.item_instances i where i.gladiator_id=gid
      and i.id in (select value::uuid from jsonb_each_text(b->'equipment') where value is not null)
  ) equipment where silhouette is not null;
  -- M24: the chosen look, null for the legacy look. M28: the worn title, null for none.
  actor:=jsonb_build_object('gladiatorId',g.id,'name',g.name,'classId',b->'classId','equipmentSilhouettes',silhouettes,'appearance',g.appearance,
    'looks',jsonb_build_object(
      'banner',case
        when (g.look_banner is null or g.look_banner='arena') and exists(
          select 1 from public.owned_cosmetics c where c.gladiator_id=gid and c.catalog_id='banner') then 'arena'
        when g.look_banner='supporter' and exists(select 1 from public.entitlements e
          where e.owner_id=g.owner_id and e.sku='supporter-banner' and e.status='active') then 'supporter' end,
      'pet',case when g.look_pet='camp-dog' and exists(select 1 from public.entitlements e
        where e.owner_id=g.owner_id and e.sku='camp-dog' and e.status='active') then 'camp-dog' end),
    'title',g.worn_title,'league',g.league,'level',g.level,
    'phase',private.slot_phase(case when idle then g.processed_slot_index else coalesce(a.slot_index,g.processed_slot_index) end),
    'location',case when idle then 'camp' when a.id is null then 'orientation'
      when a.resolved_kind='expedition' then 'expedition:'||(a.requested->>'expeditionId')
      when a.resolved_kind='dungeon' then 'dungeon:'||coalesce(a.requested->>'dungeonId',bot_dungeon) else a.resolved_kind end,
    'activityId',case when not idle and not (registered_bot and a.resolved_kind='arena') then a.id end,
    'activityStatus',case when idle then 'idle' when a.id is null then 'active' else a.status end,
    'startsAtMs',case when not idle then coalesce(a.starts_at_ms,g.created_at_ms) end,
    'endsAtMs',case when not idle then coalesce(a.ends_at_ms,g.orientation_end_ms) end,'visibleStage',null,'resting',resting);
  if registered_bot then
    actor:=actor||jsonb_build_object('botTeam','ludus-nimbus','botDuty',case when off_duty then 'off-duty' else 'on-duty' end,
      'botReturnsAtMs',returns_at);
  end if;
  insert into public.world_actors(gladiator_id,actor,processed_slot_index) values(gid,actor,g.processed_slot_index)
    on conflict(gladiator_id) do update set actor=excluded.actor,processed_slot_index=excluded.processed_slot_index
    where (world_actors.actor,world_actors.processed_slot_index) is distinct from (excluded.actor,excluded.processed_slot_index);
  -- Task 21: prestige, one entry per season award.
  select coalesce(jsonb_agg(jsonb_build_object('seasonIndex',x.season_index,'league',x.league,'place',x.place,'badge',x.badge,'title',x.title)
    order by x.season_index),'[]'::jsonb) into awarded_prestige from private.season_awards x where x.gladiator_id=gid;
  -- Task 11c: the profile card's build, from the CURRENT build only (never pending_build): the stance, the points and each worn item's
  -- public fields, never its id, owner, origin, binding or reservation; a slot with nothing worn is null.
  card:=jsonb_build_object('stance',b->'stance','allocations',b->'allocations','equipment',
    (select jsonb_object_agg(s.slot,(select jsonb_build_object('catalogId',i.item->'catalogId','catalogVersion',
       i.item->'catalogVersion','tier',i.item->'tier','rarity',i.item->'rarity','stats',i.item->'stats')
       ||case when i.item ? 'upgrade' then jsonb_build_object('upgrade',i.item->'upgrade') else '{}'::jsonb end
       from public.item_instances i where i.gladiator_id=gid and i.id=(b->'equipment'->>s.slot)::uuid))
     from unnest(array['weapon','offHand','head','body','feet']) as s(slot)));
  -- Combined combat strength/league score belongs to Task 16. Never label gear history as that score.
  -- M28: titles_earned, the count of the gladiator's titles (never which, how or when). SQL34 B6: titles, the earned ids sorted by id
  -- (never the award time, source or detail), and achievements, the four counts the Showoff card shows (never a counter's name).
  insert into public.public_profiles(gladiator_id,rating,prestige,build,joined_at_ms,titles_earned,titles,achievements)
    values(gid,g.rating,awarded_prestige,card,g.created_at_ms,(select count(*) from public.gladiator_titles t where t.gladiator_id=gid),
      (select coalesce(jsonb_agg(t.title_id order by t.title_id),'[]'::jsonb) from public.gladiator_titles t where t.gladiator_id=gid),
      jsonb_build_object(
        'arenaWins',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='arena-wins'),0),
        'dungeonClears',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='dungeon-clears'),0),
        'expeditionsWon',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='expeditions-won'),0),
        'bestTournament',case
          when coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='tournament-wins'),0)>=1 then 1
          when coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='tournament-finals'),0)>=1 then 2 end))
    on conflict(gladiator_id) do update
    set rating=excluded.rating,prestige=excluded.prestige,build=excluded.build,joined_at_ms=excluded.joined_at_ms,titles_earned=excluded.titles_earned,
      titles=excluded.titles,achievements=excluded.achievements
    where (public_profiles.rating,public_profiles.prestige,public_profiles.build,public_profiles.joined_at_ms,public_profiles.titles_earned,
      public_profiles.titles,public_profiles.achievements)
      is distinct from (excluded.rating,excluded.prestige,excluded.build,excluded.joined_at_ms,excluded.titles_earned,excluded.titles,excluded.achievements);
  -- Task 22 (exception 4b): only new or changed rows reach the upsert; an unchanged row is neither written nor locked.
  insert into public.recent_results(activity_id,gladiator_id,name,reveal_at_ms,summary)
    select p.activity_id,p.gladiator_id,p.name,p.reveal_at_ms,p.summary from (
      select x.id as activity_id,gid as gladiator_id,g.name as name,x.settled_at_ms as reveal_at_ms,jsonb_build_object('activityId',x.id,'resolvedKind',x.resolved_kind,
        'result',x.summary->'result','success',x.summary->'success','settledAtMs',x.settled_at_ms,
        'replayExpiry',case when x.summary->'replayExpiry'->>'state'='available' then jsonb_build_object('state','available','expiresAtMs',x.summary->'replayExpiry'->'expiresAtMs') else jsonb_build_object('state','expired') end)
        ||case when x.resolved_kind='dungeon' then jsonb_build_object('dungeon',jsonb_build_object(
          'id',x.summary->'dungeon'->'id','terminalFight',x.summary->'dungeon'->'terminalFight',
          'partyWon',x.summary->'dungeon'->'partyWon')) else '{}'::jsonb end
        ||case when x.resolved_kind='arena' and x.summary->>'arenaMode'='unranked'
          then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end as summary
      from public.activities x where x.gladiator_id=gid and x.status='completed' and x.summary is not null and x.settled_at_ms is not null
    ) p
    where not exists(select 1 from public.recent_results r where r.activity_id=p.activity_id
      and (r.name,r.summary,r.reveal_at_ms) is not distinct from (p.name,p.summary,p.reveal_at_ms))
    on conflict(activity_id) do update set name=excluded.name,summary=excluded.summary,reveal_at_ms=excluded.reveal_at_ms
    where (recent_results.name,recent_results.summary,recent_results.reveal_at_ms) is distinct from (excluded.name,excluded.summary,excluded.reveal_at_ms);
  -- Task 16: every league-season rating record of the character, as public standings (rating and human counters only).
  insert into public.arena_standings(gladiator_id,league,season_index,name,rating,human_wins,human_losses)
    select r.gladiator_id,r.league,r.season_index,g.name,r.rating,r.human_wins,r.human_losses from private.arena_ratings r where r.gladiator_id=gid
    on conflict(gladiator_id,league,season_index) do update set name=excluded.name,rating=excluded.rating,
      human_wins=excluded.human_wins,human_losses=excluded.human_losses
    where (arena_standings.name,arena_standings.rating,arena_standings.human_wins,arena_standings.human_losses)
      is distinct from (excluded.name,excluded.rating,excluded.human_wins,excluded.human_losses);
end $$;
revoke all on function private.project_character(uuid) from public, anon, authenticated;
grant execute on function private.project_character(uuid) to service_role;

-- 6. Coupons.

create table if not exists private.coupons (
  id uuid primary key default gen_random_uuid(),
  code_digest bytea not null unique check (octet_length(code_digest)=32),
  sku text not null references public.paid_catalog(sku),
  max_redemptions integer not null check (max_redemptions between 1 and 100000),
  redemptions integer not null default 0 check (redemptions between 0 and max_redemptions),
  expires_at_ms bigint not null,
  revoked_at_ms bigint,
  created_at_ms bigint not null,
  note text not null check (char_length(note) between 1 and 200)
);
create index if not exists coupons_sku_idx on private.coupons(sku);
alter table private.coupons enable row level security;
revoke all on private.coupons from public,anon,authenticated,service_role;
grant select,update on private.coupons to service_role;
drop policy if exists backend_only on private.coupons;
create policy backend_only on private.coupons to service_role using (true) with check (true);

create table if not exists private.coupon_redemptions (
  id uuid primary key,
  coupon_id uuid not null references private.coupons(id),
  owner_id uuid not null references auth.users(id),
  redeemed_at_ms bigint not null,
  unique (coupon_id,owner_id)
);
create index if not exists coupon_redemptions_owner_idx on private.coupon_redemptions(owner_id);
alter table private.coupon_redemptions enable row level security;
revoke all on private.coupon_redemptions from public,anon,authenticated,service_role;
grant select,insert on private.coupon_redemptions to service_role;
drop policy if exists backend_only on private.coupon_redemptions;
create policy backend_only on private.coupon_redemptions to service_role using (true) with check (true);

create table if not exists private.coupon_failures (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  utc_day bigint not null,
  failures smallint not null check (failures between 1 and 10)
);
alter table private.coupon_failures enable row level security;
revoke all on private.coupon_failures from public,anon,authenticated,service_role;
grant select,insert,update on private.coupon_failures to service_role;
drop policy if exists backend_only on private.coupon_failures;
create policy backend_only on private.coupon_failures to service_role using (true) with check (true);

-- Match ASCII codes independently of the database locale. Null denotes an invalid normalized code.
create or replace function private.coupon_code_digest(raw_code text) returns bytea
language sql immutable strict security invoker set search_path='' as $$
  select case when n.code collate "C" ~ '^[A-Z0-9][A-Z0-9-]{2,30}[A-Z0-9]$' then extensions.digest(n.code,'sha256') end
  from (select upper(replace(btrim($1),' ','') collate "C") as code) n
$$;
revoke all on function private.coupon_code_digest(text) from public,anon,authenticated;
grant execute on function private.coupon_code_digest(text) to service_role;

create or replace function public.redeem_coupon(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  command jsonb:=input->'command'; raw_code text; digest bytea; request jsonb;
  prior public.operation_receipts%rowtype; gid uuid; coupon private.coupons%rowtype;
  failure_day bigint; failures_today smallint; now_ms bigint; today bigint;
  max_slots smallint; free_slot smallint; redemption uuid; receipt uuid; capacity integer; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' or jsonb_typeof(command) is distinct from 'object'
    or operation_id is null or input-'command'<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  raw_code:=command->>'code';
  if command-array['kind','operationId','code']<>'{}'::jsonb or command->>'kind' is distinct from 'redeem-coupon'
    or command->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(command->'code') is distinct from 'string' or raw_code collate "C" !~ '^[A-Za-z0-9 -]{4,40}$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  digest:=private.coupon_code_digest(raw_code);
  request:=jsonb_build_object('kind','redeem-coupon','operationId',operation_id);

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r
    where digest is not null and r.owner_id=actor_id and r.operation_id=redeem_coupon.operation_id;
  if found then
    if prior.request is distinct from request or prior.request_digest is distinct from digest then
      return jsonb_build_object('ok',false,'code','conflict');
    end if;
    return prior.result;
  end if;

  -- An exhausted account need not look up a coupon. The account lock serializes access to its failure counter.
  select f.utc_day,f.failures into failure_day,failures_today from private.coupon_failures f where f.owner_id=actor_id;
  if digest is not null and failures_today=10 and failure_day=floor(extract(epoch from clock_timestamp())/86400)::bigint then
    return jsonb_build_object('ok',false,'code','daily-limit');
  end if;
  -- No gladiator means a miss regardless of the code. Skip its lookup, including any wait on a matching row.
  select g.id into gid from public.gladiators g where g.owner_id=actor_id for no key update;
  if gid is not null then
    if digest is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
    select c.* into coupon from private.coupons c where c.code_digest=digest for update;
  end if;
  -- Another account or the operator may have held the coupon lock past its expiry or midnight.
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  today:=now_ms/86400000;
  if failures_today=10 and failure_day=today then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  if gid is null or coupon.id is null or coupon.expires_at_ms<=now_ms or coupon.revoked_at_ms is not null
    or coupon.redemptions>=coupon.max_redemptions then
    insert into private.coupon_failures as f(owner_id,utc_day,failures) values(actor_id,today,1)
      on conflict (owner_id) do update set utc_day=excluded.utc_day,
        failures=case when f.utc_day=excluded.utc_day then f.failures+1 else 1 end;
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  if exists(select 1 from private.coupon_redemptions r where r.coupon_id=coupon.id and r.owner_id=actor_id) then
    return jsonb_build_object('ok',false,'code','redeemed');
  end if;
  if coupon.sku='bag-slots' then
    select p.max_per_account into strict max_slots from public.paid_catalog p where p.sku=coupon.sku;
    if private.bag_slots_committed(actor_id)>=max_slots then return jsonb_build_object('ok',false,'code','owned'); end if;
    select min(s)::smallint into free_slot from generate_series(1,max_slots) s
      where not exists(select 1 from public.entitlements e where e.owner_id=actor_id
        and e.sku=coupon.sku and e.slot=s and e.status='active');
  else
    if exists(select 1 from public.entitlements e where e.owner_id=actor_id and e.sku=coupon.sku and e.status='active') then
      return jsonb_build_object('ok',false,'code','owned');
    end if;
    free_slot:=1;
  end if;

  redemption:=gen_random_uuid();
  receipt:=gen_random_uuid();
  update private.coupons c set redemptions=c.redemptions+1 where c.id=coupon.id;
  insert into private.coupon_redemptions(id,coupon_id,owner_id,redeemed_at_ms) values(redemption,coupon.id,actor_id,now_ms);
  insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
    values(actor_id,coupon.sku,free_slot,'coupon',redemption,now_ms);
  if coupon.sku<>'bag-slots' or private.bag_slots_committed(actor_id)>=max_slots then
    update public.payment_orders o set status='cancelled',updated_at_ms=greatest(o.updated_at_ms,now_ms),
      closed_at_ms=greatest(o.updated_at_ms,now_ms)
      where o.owner_id=actor_id and o.sku=coupon.sku and o.status in ('created','open');
  end if;
  capacity:=private.bag_capacity(gid);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,
    'value',jsonb_build_object('sku',coupon.sku,'bagSlotsBought',(capacity-60)/10,'capacity',capacity));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,request,digest,result);
  return result;
end $$;
revoke all on function public.redeem_coupon(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.redeem_coupon(uuid,uuid,jsonb) to service_role;

-- Operator only. Use scripts/issue-coupon.mjs to bind inputs. Return the canonical code once.
create or replace function private.create_coupon(provided_code text, sku text, max_redemptions integer, expires_at_ms bigint, note text)
returns table(coupon_id uuid, code text)
language plpgsql security invoker set search_path='' as $$
declare
  alphabet constant text:='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  random_bits bit(80); candidate text; digest bytea;
begin
  -- Match complete code tokens in prose, including a code surrounded by punctuation. Retired coupons still count.
  if exists(select 1
    from regexp_split_to_table(create_coupon.note collate "C",'[^A-Za-z0-9-]+') as t(token)
    join private.coupons c on c.code_digest=private.coupon_code_digest(btrim(t.token,'-'))) then
    raise exception 'coupon note contains a stored code';
  end if;
  loop
    candidate:=upper(replace(btrim(provided_code),' ','') collate "C");
    if candidate is null then
      -- Sixteen groups of five bits give one alphabet symbol each, using all 80 random bits.
      random_bits:=('x'||encode(extensions.gen_random_bytes(10),'hex'))::bit(80);
      candidate:='CAMP';
      for bit_offset in 0..15 loop
        if bit_offset%4=0 then candidate:=candidate||'-'; end if;
        candidate:=candidate||substr(alphabet,substring(random_bits from bit_offset*5+1 for 5)::integer+1,1);
      end loop;
    end if;
    digest:=private.coupon_code_digest(candidate);
    if digest is null then raise exception 'invalid coupon code'; end if;
    if strpos(upper(replace(note,' ','') collate "C"),candidate)>0 then
      raise exception 'coupon note contains its code';
    end if;
    insert into private.coupons as c(code_digest,sku,max_redemptions,expires_at_ms,created_at_ms,note)
      values(digest,create_coupon.sku,create_coupon.max_redemptions,create_coupon.expires_at_ms,
        floor(extract(epoch from clock_timestamp())*1000)::bigint,create_coupon.note)
      on conflict (code_digest) do nothing returning c.id into coupon_id;
    if found then
      code:=candidate;
      return next;
      return;
    end if;
    if provided_code is not null then raise exception 'coupon code already exists'; end if;
  end loop;
end $$;
revoke all on function private.create_coupon(text,text,integer,bigint,text) from public,anon,authenticated,service_role;

create or replace function private.revoke_coupon(coupon_id uuid) returns void
language sql security invoker set search_path='' as $$
  update private.coupons c set revoked_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint
    where c.id=$1 and c.revoked_at_ms is null
$$;
revoke all on function private.revoke_coupon(uuid) from public,anon,authenticated,service_role;

-- Apply the same lock order and per-item look clearing as settlement. Revoking a slot leaves any overflow items intact.
create or replace function private.revoke_entitlement(entitlement_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare account uuid; revoked_sku text;
begin
  select e.owner_id into account from public.entitlements e where e.id=entitlement_id;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  perform 1 from public.gladiators g where g.owner_id=account for no key update;
  update public.entitlements e set status='revoked',revoke_reason='operator',
    revoked_at_ms=greatest(e.granted_at_ms,floor(extract(epoch from clock_timestamp())*1000)::bigint)
    where e.id=entitlement_id and e.status='active' returning e.sku into revoked_sku;
  if revoked_sku='supporter-banner' then
    update public.gladiators g set look_banner='none' where g.owner_id=account and g.look_banner='supporter';
  elsif revoked_sku='camp-dog' then
    update public.gladiators g set look_pet=null where g.owner_id=account and g.look_pet='camp-dog';
  end if;
end $$;
revoke all on function private.revoke_entitlement(uuid) from public,anon,authenticated,service_role;

-- 7. Reconciliation and record retention.

create index if not exists payment_orders_reconcile_idx on public.payment_orders(environment,updated_at_ms)
  where status in ('created','open','capturing','pending','paid','review');
create index if not exists payment_orders_cleanup_idx on public.payment_orders(updated_at_ms,id)
  where status in ('cancelled','failed');
create index if not exists payment_events_cleanup_idx on private.payment_events(received_at_ms,environment,event_id);

-- Oldest eligible check first, reserving up to ten sweep slots so a full unfinished batch does not crowd out refunds.
-- An acknowledged capture waits a day before it is eligible again, giving the rest of that lane a turn. At ten completed sweep
-- checks per cron tick, 1,440 captures fit in a day. A backlog of N older eligible sweep rows takes ceil(N / 10) ticks at that rate.
-- The Edge prioritizes unfinished orders within its 60-second run. If a capture waits over an hour past its one-day cooldown,
-- reserve the first cron tick each hour for the sweep alone, so persistently slow unfinished checks cannot starve it. At one
-- acknowledgement per such tick, N older eligible rows take at most N hourly ticks once they are overdue (if the stack responds).
-- Selection does not advance a row skipped by the deadline or cap; only mark_payment_checked does.
create or replace function public.payment_orders_due(batch integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  row_limit integer:=greatest(0,least(coalesce(batch,0),20));
begin
  return (with current_settings as materialized (
      select s.environment from public.payment_settings s where s.singleton
    ), sweep as materialized (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings) and o.status in ('paid','review') and p.capture_id is not null
        and o.updated_at_ms>now_ms-15552000000 and coalesce(p.checked_at_ms,o.updated_at_ms)<=now_ms-86400000
      order by due_at_ms,o.id
      limit least(10,greatest(1,row_limit/2),row_limit)
    ), unfinished as (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings) and o.status in ('created','open','capturing','pending')
        and coalesce(p.checked_at_ms,o.updated_at_ms)<=now_ms-600000
        and not (now_ms%3600000<600000 and exists (select 1 from sweep where due_at_ms<=now_ms-90000000))
      order by due_at_ms,o.id
      limit (row_limit-(select count(*) from sweep))
    ), due as (
      select * from unfinished union all select * from sweep
    )
    select coalesce(jsonb_agg(jsonb_build_object('orderId',o.id,'ownerId',o.owner_id,'sku',o.sku,'status',o.status,
        'amountMinor',o.amount_minor,'currency',o.currency,'environment',o.environment,'providerOrderId',p.provider_order_id,
        'captureId',p.capture_id,'createdAtMs',o.created_at_ms,'captureKey',p.capture_key) order by d.due_at_ms,d.id),'[]'::jsonb)
    from due d join public.payment_orders o on o.id=d.id join private.payment_provider_orders p on p.order_id=d.id);
end $$;
revoke all on function public.payment_orders_due(integer) from public,anon,authenticated,service_role;
grant execute on function public.payment_orders_due(integer) to service_role;

create or replace function public.mark_payment_checked(order_id uuid) returns void
language sql volatile security invoker set search_path='' as $$
  update private.payment_provider_orders p
    set checked_at_ms=greatest(p.checked_at_ms,floor(extract(epoch from clock_timestamp())*1000)::bigint)
    from public.payment_settings s where p.order_id=$1 and s.singleton and p.environment=s.environment;
$$;
revoke all on function public.mark_payment_checked(uuid) from public,anon,authenticated,service_role;
grant execute on function public.mark_payment_checked(uuid) to service_role;

create table if not exists private.webhook_attempts (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default clock_timestamp()
);
create index if not exists webhook_attempts_time_idx on private.webhook_attempts(attempted_at);
alter table private.webhook_attempts enable row level security;
revoke all on private.webhook_attempts from public,anon,authenticated,service_role;
grant select,insert,delete on private.webhook_attempts to service_role;
drop policy if exists backend_only on private.webhook_attempts;
create policy backend_only on private.webhook_attempts to service_role using (true) with check (true);

-- The Edge applies its own pre-verification budget and only true reaches this shared budget. Reject false or null before locking
-- or writing, so unverified attempts cannot consume any of these 120 verified admissions in a rolling minute.
create or replace function public.consume_webhook_rate(verified boolean) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; oldest timestamptz; attempts integer;
begin
  if verified is distinct from true then return 60000; end if;
  perform pg_advisory_xact_lock(hashtextextended('cloudiator:payments:webhook-verified',1));
  now_at := clock_timestamp();
  delete from private.webhook_attempts a where a.attempted_at<=now_at-interval '1 minute';
  select count(*), min(a.attempted_at) into attempts, oldest from private.webhook_attempts a;
  if attempts>=120 then return greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-now_at))*1000)::integer); end if;
  insert into private.webhook_attempts(attempted_at) values(now_at);
  return null;
end $$;
revoke all on function public.consume_webhook_rate(boolean) from public,anon,authenticated,service_role;
grant execute on function public.consume_webhook_rate(boolean) to service_role;

-- Provider records cascade only from eligible orders. Orders linked to an entitlement or a recorded refund/reversal are accounting
-- records and survive. Keep paid/accounting rows and entitlements for the seven-year accounting policy; this job never purges them.
-- Keep reversal tombstones indefinitely: while an order can be completed later, deleting that capture fact could permit a grant.
grant delete on public.payment_orders to service_role;
create or replace function public.cleanup_payment_records() returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint; orders_deleted integer; events_deleted integer;
begin
  with stale_orders as (
    select o.id from public.payment_orders o
    where o.status in ('cancelled','failed') and o.updated_at_ms<now_ms-7776000000
      and not exists (select 1 from public.entitlements e where e.order_id=o.id)
      and not exists (select 1 from private.payment_provider_orders p join private.payment_reversals r
        on r.environment=p.environment and r.capture_id=p.capture_id where p.order_id=o.id)
    order by o.updated_at_ms,o.id limit 500 for update of o skip locked
  )
  delete from public.payment_orders o using stale_orders s where o.id=s.id;
  get diagnostics orders_deleted = row_count;
  with stale_events as (
    select e.environment,e.event_id from private.payment_events e where e.received_at_ms<now_ms-15552000000
    order by e.received_at_ms,e.environment,e.event_id limit 500 for update of e skip locked
  )
  delete from private.payment_events e using stale_events s where e.environment=s.environment and e.event_id=s.event_id;
  get diagnostics events_deleted = row_count;
  return jsonb_build_object('eventsDeleted',events_deleted,'ordersDeleted',orders_deleted);
end $$;
revoke all on function public.cleanup_payment_records() from public,anon,authenticated,service_role;
grant execute on function public.cleanup_payment_records() to service_role;

-- Owner only. The HTTP timeout leaves room for the Edge's 60-second run and final cleanup. Never return credentials.
create or replace function private.dispatch_payment_reconcile() returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare url text; secret text; request_id bigint;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name='payment_reconcile_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name='payment_reconcile_secret';
  if nullif(url,'') is null or nullif(secret,'') is null then
    return jsonb_build_object('ok',true,'dispatched',0,'reason','unconfigured');
  end if;
  request_id := net.http_post(url,'{}'::jsonb,'{}'::jsonb,
    jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),75000);
  return jsonb_build_object('ok',true,'dispatched',1,'requestId',request_id);
end $$;
revoke all on function private.dispatch_payment_reconcile() from public,anon,authenticated,service_role;

create or replace function private.recheck_payment_order(order_id uuid) returns bigint
language plpgsql volatile security invoker set search_path='' as $$
declare url text; secret text;
begin
  if order_id is null then raise exception 'missing payment order id'; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name='payment_reconcile_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name='payment_reconcile_secret';
  if nullif(url,'') is null or nullif(secret,'') is null then return null; end if;
  return net.http_post(url,jsonb_build_object('orderId',order_id),'{}'::jsonb,
    jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),75000);
end $$;
revoke all on function private.recheck_payment_order(uuid) from public,anon,authenticated,service_role;

select cron.schedule('cloudiator-payments-reconcile','*/10 * * * *','select private.dispatch_payment_reconcile()');

select public.refresh_projections();

notify pgrst, 'reload schema';
