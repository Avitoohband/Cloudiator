-- Patch 2.0.4: weapon skins and dyes (idea 206). Players buy and wear 12 weapon skins and color their armor and weapon for 30 days.
-- Reapplicable source. Committed M01-M60 are immutable; deploy only the separately generated migration M61
-- (supabase/migrations/*_weapon_skins_dyes.sql), generated from this file and completed by hand.
--
-- Decisions. Design: docs/superpowers/specs/2026-12-17-skins-and-dyes-build-design.md (Avi approved it on 17 Dec 2026, "Approve
-- it"), on top of the approved docs/superpowers/specs/2026-12-15-skins-and-dyes-design.md (15 Dec preview, 16 Dec answers).
-- - Avi, 16 Dec: a dye is used when the player chooses and lasts 30 days from then; the same color again adds 30 days. The game
--   chooses the colors of four themed packs (metals, royal, nature, night-and-day). Codes can give a weapon skin, a dye or a pack.
-- - Avi, 17 Dec ("Armor and weapon"): one running color covers both; the player puts it on the armor, the weapon or both.
-- - Avi, 16 Dec ("Weapon and shield"): two eyes show the weapon and the shield over a full-body skin, for everyone to see.
-- - Claude's calls while planning (17 Dec): one weapon skin is worn at a time; running colors and the dye stock belong to the account;
--   a refunded dye that was already used takes its 30 days back off that color, never below now.
--
-- What.
-- 1. public.dye_stock: one row per dye unit an account holds (from PayPal, renown or a code), unused until the player uses it, then
--    used; a refund or reversal revokes it. public.dye_colors: one row per color an account has used, with its end. Both are the
--    account's, read by its owner through public.owner_state only.
-- 2. private.guard_dye_stock: a unit is never deleted; its identity and origin never change; it is used once and revoked once.
-- 3. public.gladiators: the worn weapon skin, armor dye and weapon dye, and the two eyes (show weapon, show shield; off by default).
-- 4. The price list: 12 weapon skins ($2.49, one each), 11 dyes ($0.99 or 200 renown) and 4 packs of 3 ($1.99), with their product
--    registry rows and the three constraints that pin their names and prices. An entitlement never holds a dye
--    (entitlements_no_dye_check): dyes repeat, so they live in the stock.
-- 5. private.clear_revoked_weapon_skin: a refunded or revoked weapon skin comes off the gladiator (as private.clear_revoked_skin,
--    41-skins.sql, does for full-body skins).
-- 6. private.grant_dyes and private.dye_pack_colors; public.buy_dye (buy-dye: one dye for its renown price, as public.buy_bag_slots
--    in 36-payments.sql); public.use_dye (use-dye: start a color for 30 days, or add 30 days to a running one; time sampled after
--    the locks); public.supporter_shop_v3 (the shop read with the new items; v2 hides them from the 2.0.3 client).
-- 7. Replay block (re-committed by tests/db/economy.test.ts reapplyEconomy()): private.project_changed_character (dye_colors),
--    private.project_character (the public look's weapon skin, running dyes with their end and the eyes), public.set_looks (the new
--    keys; an ended dye counts as none), public.owner_state (the same extras, the dye stock and the running colors),
--    public.apply_payment_outcome (a dye order adds units to the stock; a refund revokes them and takes used days back),
--    public.redeem_coupon (a dye code adds units and is never "owned"), public.supporter_shop_v2 (hides the new items) and, last,
--    private.receipted_command_kinds (buy-dye and use-dye count toward the daily action cap).
-- 8. The deferred projection trigger on public.dye_colors, so a color's start, extension or refund republishes the look.
--
-- Release order: this database change first, then the Edge (game-command) that sends buy-dye, use-dye and the new look keys and
-- reads supporter_shop_v3, then the client. The 2.0.3 client keeps working against it: v2 hides the new items, and its look readers
-- ignore keys they do not know.
-- Relies on: 36-payments.sql (orders, entitlements, coupons, buy_bag_slots), 40-season-pass.sql (private.entitlement_products,
-- private.owns_payment_look), 41-skins.sql, 49-crossovers.sql, 56-christmas-deer.sql, 57-christmas-skins.sql, 58-winter-pass-daily-
-- reward.sql, 61-codes-any-item.sql, 65-codes-season-rewards.sql and 68-potions-place.sql (the restated sources, named at each),
-- 32-security-fixes.sql (private.charge_free_change), 02 (private.planning_now_ms).
-- Locks: ADD COLUMN on public.gladiators takes ACCESS EXCLUSIVE briefly (constant defaults, no rewrite; the new CHECKs read every
-- row once). The constraint restatements on private.entitlement_products, public.paid_catalog and public.entitlements take ACCESS
-- EXCLUSIVE briefly and read every row once (all three are small).

begin;

-- 1. The dye stock and the running colors.
-- One row per dye unit. Its origin is exactly one of a PayPal order, a code's redemption or a buy-dye receipt. Unused, then used
-- once (its time and the use-dye receipt), or revoked once by a refund or reversal of its order (its time and reason).
create table if not exists public.dye_stock (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  color text not null check (color in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')),
  source text not null check (source in ('paypal','renown','coupon')),
  order_id uuid references public.payment_orders(id),
  redemption_id uuid references private.coupon_redemptions(id),
  granted_receipt_id uuid,
  granted_at_ms bigint not null,
  status text not null default 'unused' check (status in ('unused','used','revoked')),
  used_at_ms bigint,
  used_receipt_id uuid,
  revoked_at_ms bigint,
  revoke_reason text check (revoke_reason in ('refund','reversal')),
  check ((source = 'paypal') = (order_id is not null)),
  check ((source = 'coupon') = (redemption_id is not null)),
  check ((source = 'renown') = (granted_receipt_id is not null)),
  check ((status = 'revoked') = (revoked_at_ms is not null)),
  check ((status = 'revoked') = (revoke_reason is not null)),
  check (status <> 'used' or used_at_ms is not null),
  check (revoked_at_ms is null or revoked_at_ms >= granted_at_ms)
);
-- use-dye takes the oldest unused unit of a color; the owner read counts unused units by color.
create index if not exists dye_stock_owner_color on public.dye_stock(owner_id, color, status, granted_at_ms);
-- A payment outcome looks up its order's units (the grant check and the refund); a code's units name their redemption.
create index if not exists dye_stock_order on public.dye_stock(order_id);
create index if not exists dye_stock_redemption on public.dye_stock(redemption_id);
-- One row per color an account has used: the color runs while ends_at_ms is after the server time.
create table if not exists public.dye_colors (
  owner_id uuid not null references auth.users(id),
  color text not null check (color in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')),
  ends_at_ms bigint not null,
  primary key (owner_id, color)
);
-- The owner reads its own stock and colors through public.owner_state (a security_invoker view), so a signed-in player reads the
-- columns that view uses, of its own rows only (the entitlements' owner_read recipe). Only the backend writes them.
alter table public.dye_stock enable row level security;
revoke all on public.dye_stock from public,anon,authenticated,service_role;
grant select (owner_id,color,status) on public.dye_stock to authenticated;
grant select,insert,update on public.dye_stock to service_role;
drop policy if exists owner_read on public.dye_stock;
create policy owner_read on public.dye_stock for select to authenticated using (owner_id = (select auth.uid()));
alter table public.dye_colors enable row level security;
revoke all on public.dye_colors from public,anon,authenticated,service_role;
grant select (owner_id,color,ends_at_ms) on public.dye_colors to authenticated;
grant select,insert,update on public.dye_colors to service_role;
drop policy if exists owner_read on public.dye_colors;
create policy owner_read on public.dye_colors for select to authenticated using (owner_id = (select auth.uid()));

-- 2. A dye unit is never deleted. Its identity and origin never change, and its status moves only unused to used, unused to revoked or
-- used to revoked: the use's time and receipt are set once (and kept by a later revocation), the revocation's time and reason once.
create or replace function private.guard_dye_stock() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'DELETE' then raise exception 'a dye is never deleted'; end if;
  if (to_jsonb(new) - array['status','used_at_ms','used_receipt_id','revoked_at_ms','revoke_reason'])
      <> (to_jsonb(old) - array['status','used_at_ms','used_receipt_id','revoked_at_ms','revoke_reason'])
    or (old.status,new.status) not in (('unused','used'),('unused','revoked'),('used','revoked'))
    or ((old.status = 'used' or new.status = 'revoked')
      and (new.used_at_ms,new.used_receipt_id) is distinct from (old.used_at_ms,old.used_receipt_id))
    or (new.status = 'used' and new.used_receipt_id is null) then
    raise exception 'a dye is used once and revoked once';
  end if;
  return new;
end $$;
revoke all on function private.guard_dye_stock() from public,anon,authenticated,service_role;
drop trigger if exists guard_dye_stock on public.dye_stock;
create trigger guard_dye_stock before update or delete on public.dye_stock for each row execute function private.guard_dye_stock();

-- 3. What the gladiator wears: one weapon skin, a running color on the armor and on the weapon, and the two eyes.
alter table public.gladiators add column if not exists look_weapon_skin text
  check (look_weapon_skin in ('firebird-sword','firebird-axe','firebird-spear','firebird-bow','frostglass-sword','frostglass-axe',
    'frostglass-spear','frostglass-bow','wildthorn-sword','wildthorn-axe','wildthorn-spear','wildthorn-bow'));
alter table public.gladiators add column if not exists look_armor_dye text
  check (look_armor_dye in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald'));
alter table public.gladiators add column if not exists look_weapon_dye text
  check (look_weapon_dye in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald'));
alter table public.gladiators add column if not exists look_show_weapon boolean not null default false;
alter table public.gladiators add column if not exists look_show_shield boolean not null default false;

-- 4. The price list. Latest source: 58-winter-pass-daily-reward.sql (entitlement_products_check), with the three new product types,
-- each pinned to its names.
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer',
      'winter-supporter')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')
    when 'weapon-skin' then sku in ('weapon-skin:firebird-sword','weapon-skin:firebird-axe','weapon-skin:firebird-spear',
      'weapon-skin:firebird-bow','weapon-skin:frostglass-sword','weapon-skin:frostglass-axe','weapon-skin:frostglass-spear',
      'weapon-skin:frostglass-bow','weapon-skin:wildthorn-sword','weapon-skin:wildthorn-axe','weapon-skin:wildthorn-spear',
      'weapon-skin:wildthorn-bow')
    when 'dye' then sku in ('dye:bronze','dye:silver','dye:white','dye:black','dye:blue','dye:platinum','dye:gold','dye:crimson',
      'dye:jade','dye:violet','dye:emerald')
    when 'dye-pack' then sku in ('dye-pack:metals','dye-pack:royal','dye-pack:nature','dye-pack:night-and-day')
    else false end);
insert into private.entitlement_products(sku,product_type) values
  ('weapon-skin:firebird-sword','weapon-skin'),('weapon-skin:firebird-axe','weapon-skin'),('weapon-skin:firebird-spear','weapon-skin'),
  ('weapon-skin:firebird-bow','weapon-skin'),('weapon-skin:frostglass-sword','weapon-skin'),('weapon-skin:frostglass-axe','weapon-skin'),
  ('weapon-skin:frostglass-spear','weapon-skin'),('weapon-skin:frostglass-bow','weapon-skin'),('weapon-skin:wildthorn-sword','weapon-skin'),
  ('weapon-skin:wildthorn-axe','weapon-skin'),('weapon-skin:wildthorn-spear','weapon-skin'),('weapon-skin:wildthorn-bow','weapon-skin'),
  ('dye:bronze','dye'),('dye:silver','dye'),('dye:white','dye'),('dye:black','dye'),('dye:blue','dye'),('dye:platinum','dye'),
  ('dye:gold','dye'),('dye:crimson','dye'),('dye:jade','dye'),('dye:violet','dye'),('dye:emerald','dye'),
  ('dye-pack:metals','dye-pack'),('dye-pack:royal','dye-pack'),('dye-pack:nature','dye-pack'),('dye-pack:night-and-day','dye-pack')
  on conflict (sku) do nothing;
-- Latest source: 41-skins.sql (paid_catalog_product_check). A weapon skin is $2.49, one each, PayPal only; a dye $0.99 or 200 renown,
-- bought any number of times (max_per_account 1 counts entitlements, and a dye is never one); a pack $1.99, PayPal only. The dye's
-- price is compared null-safely: a CHECK passes when its expression is null, so renown_price=200 alone would admit no renown price.
alter table public.paid_catalog drop constraint if exists paid_catalog_product_check,
  add constraint paid_catalog_product_check check (sku in ('supporter-banner','camp-dog','bag-slots')
    or ((left(sku,12)='season-pass-' or starts_with(sku,'skin:')) and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'weapon-skin:') and amount_minor=249 and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'dye:') and amount_minor=99 and max_per_account=1 and renown_price is not distinct from 200)
    or (starts_with(sku,'dye-pack:') and amount_minor=199 and max_per_account=1 and renown_price is null));
-- The shop's order: weapon skins by theme then kind (30-41), dyes in the art's order (50-60), then the packs (61-64).
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort) values
  ('weapon-skin:firebird-sword',249,'USD',null,1,30),
  ('weapon-skin:firebird-axe',249,'USD',null,1,31),
  ('weapon-skin:firebird-spear',249,'USD',null,1,32),
  ('weapon-skin:firebird-bow',249,'USD',null,1,33),
  ('weapon-skin:frostglass-sword',249,'USD',null,1,34),
  ('weapon-skin:frostglass-axe',249,'USD',null,1,35),
  ('weapon-skin:frostglass-spear',249,'USD',null,1,36),
  ('weapon-skin:frostglass-bow',249,'USD',null,1,37),
  ('weapon-skin:wildthorn-sword',249,'USD',null,1,38),
  ('weapon-skin:wildthorn-axe',249,'USD',null,1,39),
  ('weapon-skin:wildthorn-spear',249,'USD',null,1,40),
  ('weapon-skin:wildthorn-bow',249,'USD',null,1,41),
  ('dye:bronze',99,'USD',200,1,50),
  ('dye:silver',99,'USD',200,1,51),
  ('dye:white',99,'USD',200,1,52),
  ('dye:black',99,'USD',200,1,53),
  ('dye:blue',99,'USD',200,1,54),
  ('dye:platinum',99,'USD',200,1,55),
  ('dye:gold',99,'USD',200,1,56),
  ('dye:crimson',99,'USD',200,1,57),
  ('dye:jade',99,'USD',200,1,58),
  ('dye:violet',99,'USD',200,1,59),
  ('dye:emerald',99,'USD',200,1,60),
  ('dye-pack:metals',199,'USD',null,1,61),
  ('dye-pack:royal',199,'USD',null,1,62),
  ('dye-pack:nature',199,'USD',null,1,63),
  ('dye-pack:night-and-day',199,'USD',null,1,64)
  on conflict (sku) do nothing;
-- Latest source: 61-codes-any-item.sql (entitlements_skin_source_check). A weapon skin comes from PayPal or a code, as a skin does.
alter table public.entitlements drop constraint if exists entitlements_skin_source_check;
alter table public.entitlements add constraint entitlements_skin_source_check
  check ((not starts_with(sku,'skin:') or source in ('paypal','coupon') or (source='season-pass' and sku='skin:frostbell-legionary'))
    and (not starts_with(sku,'weapon-skin:') or source in ('paypal','coupon')));
-- Dyes repeat and run out, so they live in public.dye_stock: an entitlement never holds one.
alter table public.entitlements drop constraint if exists entitlements_no_dye_check;
alter table public.entitlements add constraint entitlements_no_dye_check
  check (not (starts_with(sku,'dye:') or starts_with(sku,'dye-pack:')));

-- 5. A refunded or revoked weapon skin comes off the gladiator. The payment outcome and the operator revocation both hold the account
-- lock, then the gladiator lock, before revoking (41-skins.sql); the deferred projector publishes the look.
create or replace function private.clear_revoked_weapon_skin() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.gladiators g set look_weapon_skin=null
    where g.owner_id=new.owner_id and 'weapon-skin:'||g.look_weapon_skin=new.sku
      and not exists(select 1 from public.entitlements e
        where e.owner_id=new.owner_id and e.sku=new.sku and e.status='active');
  return null;
end $$;
revoke all on function private.clear_revoked_weapon_skin() from public,anon,authenticated,service_role;
drop trigger if exists clear_revoked_weapon_skin on public.entitlements;
create trigger clear_revoked_weapon_skin after update of status on public.entitlements
  for each row when (old.status='active' and new.status='revoked' and starts_with(new.sku,'weapon-skin:'))
  execute function private.clear_revoked_weapon_skin();

-- 6. Granting, buying and using dyes; the shop read with the new items.

-- The three colors of a pack, null for any other name.
create or replace function private.dye_pack_colors(sku text) returns text[]
language sql immutable security invoker set search_path='' as $$
  select case $1
    when 'dye-pack:metals' then array['bronze','silver','gold']
    when 'dye-pack:royal' then array['platinum','crimson','violet']
    when 'dye-pack:nature' then array['jade','emerald','blue']
    when 'dye-pack:night-and-day' then array['black','white','silver'] end
$$;
revoke all on function private.dye_pack_colors(text) from public,anon,authenticated,service_role;
grant execute on function private.dye_pack_colors(text) to service_role;

-- Adds a dye's one unit or a pack's three to the account's stock, unused, from one origin (the order, the redemption or the buy-dye
-- receipt); answers how many. Its callers hold the account lock.
create or replace function private.grant_dyes(owner uuid, sku text, source text, order_id uuid, redemption_id uuid, receipt_id uuid,
  at_ms bigint) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare colors text[]; added integer;
begin
  colors:=case when starts_with(grant_dyes.sku,'dye:') then array[substr(grant_dyes.sku,5)] else private.dye_pack_colors(grant_dyes.sku) end;
  if colors is null then raise exception 'not a dye or a dye pack'; end if;
  insert into public.dye_stock(owner_id,color,source,order_id,redemption_id,granted_receipt_id,granted_at_ms)
    select grant_dyes.owner,x.color,grant_dyes.source,grant_dyes.order_id,grant_dyes.redemption_id,grant_dyes.receipt_id,grant_dyes.at_ms
    from unnest(colors) with ordinality as x(color,position) order by x.position;
  get diagnostics added = row_count;
  return added;
end $$;
revoke all on function private.grant_dyes(uuid,text,text,uuid,uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function private.grant_dyes(uuid,text,text,uuid,uuid,uuid,bigint) to service_role;

-- buy-dye {color}: one dye for its renown price (public.buy_bag_slots' command, receipt and available-renown pattern). Dyes repeat,
-- so it never cancels an open PayPal order for the same dye.
create or replace function public.buy_dye(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  w public.wallets%rowtype; price integer; available numeric; now_ms bigint; unused integer;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=buy_dye.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['color','kind','operationId']
    or c->>'kind' is distinct from 'buy-dye' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'color') is distinct from 'string'
    or c->>'color' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if g.processed_slot_index<private.planning_now_ms()/4800000 then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  select p.renown_price into price from public.paid_catalog p where p.sku='dye:'||(c->>'color');
  if price is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into strict w from public.wallets where gladiator_id=g.id for update;
  select w.renown-coalesce(sum(r.renown),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
  if available<price then return jsonb_build_object('ok',false,'code','insufficient-funds'); end if;
  now_ms:=private.planning_now_ms();
  perform private.grant_dyes(actor_id,'dye:'||(c->>'color'),'renown',null,null,receipt,now_ms);
  select count(*)::integer into unused from public.dye_stock s where s.owner_id=actor_id and s.color=c->>'color' and s.status='unused';
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('color',c->>'color','unused',unused));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  update public.wallets set renown=renown-price where gladiator_id=g.id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(g.id,receipt,0,-price,'dye');
  return result;
end $$;
revoke all on function public.buy_dye(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.buy_dye(uuid,uuid,jsonb) to service_role;

-- use-dye {color}: uses the oldest unused unit of the color. A running color gets 30 more days from its end; otherwise the color
-- starts now and ends in 30 days. Locks: the account, the gladiator, the unit, then the color's row; only then is the server time
-- sampled, so a color that ends while this waits starts fresh (docs/operations/job-leases.md's post-wait rule).
create or replace function public.use_dye(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  unit public.dye_stock%rowtype; now_ms bigint; ends bigint; unused integer; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=use_dye.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['color','kind','operationId']
    or c->>'kind' is distinct from 'use-dye' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'color') is distinct from 'string'
    or c->>'color' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select * into unit from public.dye_stock s
    where s.owner_id=actor_id and s.color=c->>'color' and s.status='unused'
    order by s.granted_at_ms, s.id limit 1 for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform 1 from public.dye_colors d where d.owner_id=actor_id and d.color=unit.color for update;
  now_ms:=private.planning_now_ms();
  insert into public.dye_colors as d(owner_id,color,ends_at_ms) values(actor_id,unit.color,now_ms+2592000000)
    on conflict (owner_id,color) do update
      set ends_at_ms=case when d.ends_at_ms>now_ms then d.ends_at_ms+2592000000 else now_ms+2592000000 end
    returning d.ends_at_ms into ends;
  update public.dye_stock set status='used',used_at_ms=now_ms,used_receipt_id=receipt where id=unit.id;
  select count(*)::integer into unused from public.dye_stock s where s.owner_id=actor_id and s.color=unit.color and s.status='unused';
  result:=jsonb_build_object('ok',true,'receiptId',receipt,
    'value',jsonb_build_object('color',unit.color,'endsAtMs',ends,'unused',unused));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.use_dye(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.use_dye(uuid,uuid,jsonb) to service_role;

-- The shop read for the 2.0.4 client: public.supporter_shop_v2 (latest source 49-crossovers.sql) with the weapon skins, dyes and
-- packs and their orders, which v2 now hides from the 2.0.3 client (it refuses items it does not know and a dye's renown price).
create or replace function public.supporter_shop_v3(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;
revoke all on function public.supporter_shop_v3(uuid) from public,anon,authenticated;
grant execute on function public.supporter_shop_v3(uuid) to service_role;

-- 7. Definitions older sources in the reapplyEconomy() chain would undo, each restated from its latest source.
-- BEGIN SQL70 RESTATEMENTS
-- Latest source: 36-payments.sql (private.project_changed_character; 40-season-pass.sql only recreates the entitlements trigger).
-- An account's running colors (public.dye_colors) republish its gladiator, as its entitlements do. ACL as 36 states it.
create or replace function private.project_changed_character() returns trigger language plpgsql security invoker set search_path='' as $$
declare gid uuid;
begin
  if tg_table_name='gladiators' then gid:=coalesce(new.id,old.id);
  elsif tg_table_name='activity_stages' then select gladiator_id into gid from public.activities where id=coalesce(new.activity_id,old.activity_id);
  elsif tg_table_name in ('entitlements','dye_colors') then select id into gid from public.gladiators where owner_id=new.owner_id;
  else gid:=coalesce(new.gladiator_id,old.gladiator_id); end if;
  if gid is not null then perform private.project_character(gid); end if;
  return null;
end $$;
revoke all on function private.project_changed_character() from public,anon,authenticated;
grant execute on function private.project_changed_character() to service_role;

-- Latest source: 56-christmas-deer.sql (private.project_character). The public look adds the owned, worn weapon skin, each worn dye
-- whose color still runs with its end (so every screen stops drawing it then, and the next projection drops it), and the two eyes.
-- ACL as 41-skins.sql states it.
create or replace function private.project_character(gid uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; b jsonb; a public.activities%rowtype; actor jsonb; silhouettes jsonb; awarded_prestige jsonb;
  resting boolean; idle boolean; card jsonb; registered_bot boolean; off_duty boolean:=false; returns_at bigint; bot_dungeon text;
  dye_now bigint;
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
      when 'heavy-boots' then 'feet-heavy' else case when i.item->>'catalogVersion'='v2' then split_part(i.item->>'catalogId',':',1) end end as silhouette
    from public.item_instances i where i.gladiator_id=gid
      and i.id in (select value::uuid from jsonb_each_text(b->'equipment') where value is not null)
  ) equipment where silhouette is not null;
  -- 2.0.4: a worn dye shows while its color runs.
  dye_now:=private.planning_now_ms();
  -- M24: the chosen look, null for the legacy look. M28: the worn title, null for none.
  actor:=jsonb_build_object('gladiatorId',g.id,'name',g.name,'classId',b->'classId','equipmentSilhouettes',silhouettes,'appearance',g.appearance,
    'looks',jsonb_build_object(
      'banner',case
        when (g.look_banner is null or g.look_banner='arena') and exists(
          select 1 from public.owned_cosmetics c where c.gladiator_id=gid and c.catalog_id='banner') then 'arena'
        when g.look_banner in ('supporter','oak-banner','pine-banner','ember-banner') and private.owns_payment_look(g.owner_id,
          case g.look_banner when 'supporter' then 'supporter-banner' else g.look_banner end) then g.look_banner end,
      'pet',case when g.look_pet in ('camp-dog','ember-hound','christmas-deer') and private.owns_payment_look(g.owner_id,g.look_pet) then g.look_pet end,
      'skin',case when g.look_skin is not null and private.owns_payment_look(g.owner_id,'skin:'||g.look_skin) then g.look_skin end,
      'weaponSkin',case when g.look_weapon_skin is not null
        and private.owns_payment_look(g.owner_id,'weapon-skin:'||g.look_weapon_skin) then g.look_weapon_skin end,
      'showWeapon',g.look_show_weapon,'showShield',g.look_show_shield)
      ||coalesce((select jsonb_build_object('armorDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
        where d.owner_id=g.owner_id and d.color=g.look_armor_dye and d.ends_at_ms>dye_now),'{}'::jsonb)
      ||coalesce((select jsonb_build_object('weaponDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
        where d.owner_id=g.owner_id and d.color=g.look_weapon_dye and d.ends_at_ms>dye_now),'{}'::jsonb),
    'title',g.worn_title,'league',g.league,'level',g.level,
    'phase',private.slot_phase(case when idle then g.processed_slot_index else coalesce(a.slot_index,g.processed_slot_index) end),
    'location',case when idle then 'camp' when a.id is null then 'orientation'
      when a.resolved_kind='expedition' then 'expedition:'||(a.requested->>'expeditionId')
      when a.resolved_kind='deep' then 'deep:'||(a.requested->>'depth')
      when a.resolved_kind='dungeon' then 'dungeon:'||coalesce(a.requested->>'dungeonId',bot_dungeon) else a.resolved_kind end,
    'activityId',case when not idle and not (registered_bot and a.resolved_kind='arena') then a.id end,
    'activityStatus',case when idle then 'idle' when a.id is null then 'active' else a.status end,
    'startsAtMs',case when not idle then coalesce(a.starts_at_ms,g.created_at_ms) end,
    'endsAtMs',case when not idle then coalesce(a.ends_at_ms,g.orientation_end_ms) end,'visibleStage',null,'resting',resting);
  if not idle and a.resolved_kind in ('deep','dungeon') then
    actor:=actor||private.hard_mode_field(a.requested->>'difficulty');
  end if;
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
          'partyWon',x.summary->'dungeon'->'partyWon')||private.hard_mode_field(x.summary->'dungeon'->>'difficulty')) else '{}'::jsonb end
        ||case when x.resolved_kind='deep' and jsonb_typeof(x.summary->'deep')='object'
          then jsonb_build_object('deep',x.summary->'deep') else '{}'::jsonb end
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
revoke all on function private.project_character(uuid) from public,anon,authenticated,service_role;
grant execute on function private.project_character(uuid) to service_role;

-- Latest source: 57-christmas-skins.sql (public.set_looks). 2.0.4 adds weaponSkin (an owned one, else not-found), armorDye and
-- weaponDye (a color that runs, else not-found; one running color may be on both), showWeapon and showShield (JSON booleans). A worn
-- dye whose color has ended counts as none on both sides of the "unchanged?" comparison: when nothing else changes, clearing it
-- writes the columns with no free change and no receipt; the next real change clears it too. The value adds the extras
-- public.owner_state shows. Time is sampled after the account and gladiator locks (dye colors change only under the account lock).
-- ACL as 41-skins.sql states it.
create or replace function public.set_looks(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  banner text; pet text; skin text; weapon_skin text; armor_dye text; weapon_dye text; show_weapon boolean; show_shield boolean;
  stored_armor_dye text; stored_weapon_dye text; now_ms bigint; looks jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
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
  if c-array['banner','pet','skin','weaponSkin','armorDye','weaponDye','showWeapon','showShield','kind','operationId'] <> '{}'::jsonb
    or not (c ?| array['banner','pet','skin','weaponSkin','armorDye','weaponDye','showWeapon','showShield'])
    or c->>'kind' is distinct from 'set-looks' or c->>'operationId' is distinct from operation_id::text
    or (c ? 'banner' and (jsonb_typeof(c->'banner') <> 'string'
      or c->>'banner' not in ('none','arena','supporter','oak-banner','pine-banner','ember-banner')))
    or (c ? 'pet' and (jsonb_typeof(c->'pet') <> 'string' or c->>'pet' not in ('none','camp-dog','ember-hound','christmas-deer')))
    or (c ? 'skin' and (jsonb_typeof(c->'skin') not in ('null','string')
      or c->>'skin' not in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern','saturnalia-reveler',
        'frostbell-legionary','yule-night-watch')))
    or (c ? 'weaponSkin' and (jsonb_typeof(c->'weaponSkin') not in ('null','string')
      or c->>'weaponSkin' not in ('firebird-sword','firebird-axe','firebird-spear','firebird-bow','frostglass-sword','frostglass-axe',
        'frostglass-spear','frostglass-bow','wildthorn-sword','wildthorn-axe','wildthorn-spear','wildthorn-bow')))
    or (c ? 'armorDye' and (jsonb_typeof(c->'armorDye') not in ('null','string')
      or c->>'armorDye' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')))
    or (c ? 'weaponDye' and (jsonb_typeof(c->'weaponDye') not in ('null','string')
      or c->>'weaponDye' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')))
    or (c ? 'showWeapon' and jsonb_typeof(c->'showWeapon') <> 'boolean')
    or (c ? 'showShield' and jsonb_typeof(c->'showShield') <> 'boolean') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- A stored dye counts only while its color runs.
  stored_armor_dye:=case when exists(select 1 from public.dye_colors d where d.owner_id=actor_id and d.color=g.look_armor_dye
    and d.ends_at_ms>now_ms) then g.look_armor_dye end;
  stored_weapon_dye:=case when exists(select 1 from public.dye_colors d where d.owner_id=actor_id and d.color=g.look_weapon_dye
    and d.ends_at_ms>now_ms) then g.look_weapon_dye end;
  banner:=case when c ? 'banner' then c->>'banner' else g.look_banner end;
  pet:=case when c ? 'pet' then nullif(c->>'pet','none') else g.look_pet end;
  skin:=case when c ? 'skin' then c->>'skin' else g.look_skin end;
  weapon_skin:=case when c ? 'weaponSkin' then c->>'weaponSkin' else g.look_weapon_skin end;
  armor_dye:=case when c ? 'armorDye' then c->>'armorDye' else stored_armor_dye end;
  weapon_dye:=case when c ? 'weaponDye' then c->>'weaponDye' else stored_weapon_dye end;
  show_weapon:=case when c ? 'showWeapon' then (c->'showWeapon')::boolean else g.look_show_weapon end;
  show_shield:=case when c ? 'showShield' then (c->'showShield')::boolean else g.look_show_shield end;
  if (c ? 'banner' and banner='arena' and not exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner'))
    or (c ? 'banner' and banner not in ('none','arena')
      and not private.owns_payment_look(actor_id,case banner when 'supporter' then 'supporter-banner' else banner end))
    or (c ? 'pet' and pet is not null and not private.owns_payment_look(actor_id,pet)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if c ? 'skin' and skin is not null and not private.owns_payment_look(actor_id,'skin:'||skin) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  if c ? 'weaponSkin' and weapon_skin is not null and not private.owns_payment_look(actor_id,'weapon-skin:'||weapon_skin) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  if (c ? 'armorDye' and armor_dye is not null and not exists(select 1 from public.dye_colors d where d.owner_id=actor_id
      and d.color=armor_dye and d.ends_at_ms>now_ms))
    or (c ? 'weaponDye' and weapon_dye is not null and not exists(select 1 from public.dye_colors d where d.owner_id=actor_id
      and d.color=weapon_dye and d.ends_at_ms>now_ms)) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  looks:=jsonb_build_object('banner',coalesce(banner,'none'),'pet',coalesce(pet,'none'));
  if c ? 'skin' then looks:=looks||jsonb_build_object('skin',skin); end if;
  looks:=looks||jsonb_build_object('weaponSkin',case when weapon_skin is not null
      and private.owns_payment_look(actor_id,'weapon-skin:'||weapon_skin) then weapon_skin end,
    'showWeapon',show_weapon,'showShield',show_shield)
    ||coalesce((select jsonb_build_object('armorDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
      where d.owner_id=actor_id and d.color=armor_dye),'{}'::jsonb)
    ||coalesce((select jsonb_build_object('weaponDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
      where d.owner_id=actor_id and d.color=weapon_dye),'{}'::jsonb);
  if (g.look_banner,g.look_pet,g.look_skin,g.look_weapon_skin,stored_armor_dye,stored_weapon_dye,g.look_show_weapon,g.look_show_shield)
      is not distinct from (banner,pet,skin,weapon_skin,armor_dye,weapon_dye,show_weapon,show_shield) then
    -- Nothing the player sees changes; a worn dye that has ended comes off without a free change or a receipt.
    if (g.look_armor_dye,g.look_weapon_dye) is distinct from (armor_dye,weapon_dye) then
      update public.gladiators set look_armor_dye=armor_dye,look_weapon_dye=weapon_dye where id=g.id;
    end if;
    return jsonb_build_object('ok',true,'value',looks);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set look_banner=banner,look_pet=pet,look_skin=skin,
    look_skin_refund=case when g.look_skin is not distinct from skin then g.look_skin_refund end,
    look_weapon_skin=weapon_skin,look_armor_dye=armor_dye,look_weapon_dye=weapon_dye,
    look_show_weapon=show_weapon,look_show_shield=show_shield
    where id=g.id;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',looks);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;

-- Latest source: 68-potions-place.sql (public.owner_state). The looks add the owned, worn weapon skin, the eyes, each worn dye whose
-- color still runs ({color,endsAtMs}, else absent) and the dye stock ({unused:{color:units}, running:{color:endsAtMs}}); owned lists
-- the weapon skins. The view samples the server time itself (a signed-in reader has no private.planning_now_ms). Its grants are kept.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'rotationVersion',s.rotation_version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots,
    'skin',case when entitled.owned ? ('skin:'||g.look_skin) then g.look_skin end,'refundedSkin',g.look_skin_refund,
    'weaponSkin',case when entitled.owned ? ('weapon-skin:'||g.look_weapon_skin) then g.look_weapon_skin end,
    'showWeapon',g.look_show_weapon,'showShield',g.look_show_shield,
    'dyes',jsonb_build_object('unused',dyed.unused,'running',dyed.running))
    ||case when dyed.running ? g.look_armor_dye then jsonb_build_object('armorDye',
      jsonb_build_object('color',g.look_armor_dye,'endsAtMs',dyed.running->g.look_armor_dye)) else '{}'::jsonb end
    ||case when dyed.running ? g.look_weapon_dye then jsonb_build_object('weaponDye',
      jsonb_build_object('color',g.look_weapon_dye,'endsAtMs',dyed.running->g.look_weapon_dye)) else '{}'::jsonb end,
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
        when 'rest' then case when a.fallback and a.rest_reason is null then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'deep' then 'The Deep'
        when 'raid' then case when a.requested->>'content'='cinder-aerie' then 'The Cinder Aerie' else 'Raid' end
        when 'arena' then 'Arena' else 'Tournament' end)
      ||case when a.resolved_kind in ('deep','dungeon') and a.requested->>'difficulty'='hard' then '{"difficulty":"hard"}'::jsonb else '{}'::jsonb end
      ||case when a.rest_reason is not null then jsonb_build_object('restReason',a.rest_reason)
      when a.requested->>'kind'='deep' and a.resolved_kind='rest' and a.fallback
        then '{"deepRested":true}'::jsonb else '{}'::jsonb end
    from public.activities a where a.gladiator_id=g.id order by a.slot_index desc limit 1),
    jsonb_build_object('id',g.id,'kind','orientation','status',case when extract(epoch from statement_timestamp())*1000<g.orientation_end_ms then 'active' else 'processing' end,
      'startsAtMs',g.created_at_ms,'endsAtMs',g.orientation_end_ms,'label','Orientation')) end,
  'restingUntilSlot',case when rest.signalled_at_ms is not null then rest.through_slot+1 end,
  'wornTitle',g.worn_title,
  'titles',coalesce((select jsonb_agg(jsonb_build_object('id',t.title_id,'earnedAtMs',t.earned_at_ms,'activityId',t.activity_id,
      'source',t.source,'detail',t.detail) order by t.earned_at_ms,t.title_id)
    from public.gladiator_titles t where t.gladiator_id=g.id and (t.source<>'season-pass' or entitled.owned ? t.title_id)),'[]'::jsonb),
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
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon','deep','raid') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms))) || coalesce((select jsonb_build_object('progressionCapAdjustment',p.adjustment)
      from public.pve30_adjustments p where p.gladiator_id=g.id),'{}'::jsonb) || case when exists(select 1 from public.world_revision_state r where r.singleton and r.rules_version='v4')
    then '{"rulesVersion":"v4"}'::jsonb else '{}'::jsonb end
  ||case when exists(select 1 from public.world_revision_state release where release.singleton and release.rules_version in ('v3','v4')
    and release.dungeon_targeting_from_slot<=g.processed_slot_index+1) then '{"dungeonTargetingAvailable":true}'::jsonb
    else '{}'::jsonb end
  ||jsonb_build_object('autoStaminaPotions',g.auto_stamina_potions) as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id
  cross join lateral (
    select (count(*) filter (where e.sku='bag-slots'))::integer as bag_slots,
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where (e.sku in
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter')
        or starts_with(e.sku,'skin:') or starts_with(e.sku,'weapon-skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled
  cross join lateral (
    select coalesce((select jsonb_object_agg(u.color,u.units) from (select x.color,count(*)::integer as units from public.dye_stock x
        where x.owner_id=g.owner_id and x.status='unused' group by x.color) u),'{}'::jsonb) as unused,
      coalesce((select jsonb_object_agg(r.color,r.ends_at_ms) from public.dye_colors r where r.owner_id=g.owner_id
        and r.ends_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint),'{}'::jsonb) as running
  ) dyed;

-- Latest source: 49-crossovers.sql (public.apply_payment_outcome). 2.0.4: a dye or pack order's grant is its units in the stock
-- (private.grant_dyes, one or three, never an entitlement), and they count as the order's grant. A full refund or reversal revokes the
-- order's units; each used one takes its 30 days back off its color, never below now, so days other dyes added stay. A weapon skin
-- is an entitlement, taken off by private.clear_revoked_weapon_skin. ACL as 36-payments.sql states it.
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
  -- The grant check, under the lock: any entitlement or dye unit of this order (a review order can keep one), regardless of its status.
  granted := exists (select 1 from public.entitlements e where e.order_id=o.id)
    or exists (select 1 from public.dye_stock s where s.order_id=o.id);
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
      elsif (left(o.sku,12)='season-pass-' and not exists(select 1 from private.season_passes season
          where season.access_sku=o.sku and season.status<>'draft' and private.season_pass_now()<season.claims_end_at))
        or (private.is_event_skin_sku(o.sku) and not exists(
          select 1 from private.cosmetic_event_offers offer
            join private.cosmetic_events sale on sale.id=offer.event_id
          where offer.sku=o.sku and sale.id=p.cosmetic_event_id and sale.status='published'
            and p.event_capture_authorized_at_ms>=floor(extract(epoch from sale.starts_at)*1000)::bigint
            and p.event_capture_authorized_at_ms<floor(extract(epoch from sale.ends_at)*1000)::bigint))
        or o.status in ('cancelled','failed') or granted or (select count(*) from public.entitlements e
          where e.owner_id=account and e.sku=o.sku and e.status='active') >= c.max_per_account then
        next_status := 'review';
      else
        next_status := 'paid';
        if starts_with(o.sku,'dye:') or starts_with(o.sku,'dye-pack:') then
          perform private.grant_dyes(account,o.sku,'paypal',o.id,null,null,now_ms);
        else
          select min(s)::smallint into free_slot from generate_series(1,c.max_per_account) s
            where not exists (select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.slot=s and e.status='active');
          insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms) values(account,o.sku,free_slot,'paypal',o.id,now_ms);
        end if;
      end if;
    end if;
  elsif fact_kind = 'pending' then
    if o.status in ('created','open','capturing') then next_status := 'pending'; end if;
  elsif fact_kind = 'declined' then
    if o.status in ('open','capturing','pending') then next_status := 'failed'; end if;
  elsif fact_kind = 'not-approved' then
    if o.status='capturing' then
      next_status:='open';
      -- The capture call itself can definitively decline to start. A mere
      -- status read does not reset a timed authorization.
      if p.event_capture_authorized_at_ms is not null then
        update private.payment_provider_orders x set event_capture_authorized_at_ms=null where x.order_id=o.id;
      end if;
    end if;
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
      elsif left(revoked_sku,12)='season-pass-' then
        perform private.clear_unowned_season_looks(account);
      end if;
      -- A dye or pack order: its units are revoked, and each used one takes its 30 days back off its color, never below now.
      with gone as (
        update public.dye_stock s set status='revoked', revoked_at_ms=greatest(now_ms,s.granted_at_ms),
            revoke_reason=case fact_kind when 'full-refund' then 'refund' else 'reversal' end
          where s.order_id=o.id and s.status in ('unused','used')
          returning s.color, s.used_at_ms is not null as was_used)
      update public.dye_colors d set ends_at_ms=greatest(now_ms, d.ends_at_ms - 2592000000*n.used)
        from (select gone.color, count(*) filter (where gone.was_used) as used from gone group by gone.color) n
        where d.owner_id=account and d.color=n.color and n.used>0;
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

-- Latest source: 65-codes-season-rewards.sql (public.redeem_coupon). 2.0.4: a dye or pack code adds its units to the stock, unused
-- (private.grant_dyes), is never refused as owned and never closes an open PayPal order (dyes repeat); a weapon skin code grants its
-- entitlement as any other item does. ACL as 65 states it.
create or replace function public.redeem_coupon(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  command jsonb:=input->'command'; raw_code text; digest bytea; request jsonb;
  prior public.operation_receipts%rowtype; gid uuid; coupon private.coupons%rowtype;
  wrong_code text; now_ms bigint; today bigint;
  max_slots smallint; free_slot smallint; redemption uuid; receipt uuid; capacity integer; result jsonb; dye boolean;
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

  -- No gladiator means a miss regardless of the code. Skip its lookup, including any wait on a matching row.
  select g.id into gid from public.gladiators g where g.owner_id=actor_id for no key update;
  if gid is not null then
    if digest is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
    select c.* into coupon from private.coupons c where c.code_digest=digest for update;
  end if;
  -- Check expiry after the coupon lock. Both the ordinary miss and its limit decision come after classification.
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if gid is null or coupon.id is null or coupon.expires_at_ms<=now_ms or coupon.revoked_at_ms is not null
    or coupon.redemptions>=coupon.max_redemptions then
    wrong_code:='not-found';
  elsif exists(select 1 from private.coupon_redemptions r where r.coupon_id=coupon.id and r.owner_id=actor_id) then
    wrong_code:='redeemed';
  end if;

  if wrong_code is not null then
    today:=private.planning_now_ms()/14400000;
    insert into private.coupon_failures as f(owner_id,game_day,failures) values(actor_id,today,1)
      on conflict (owner_id) do update set game_day=excluded.game_day,
        failures=case when f.game_day=excluded.game_day then f.failures+1 else 1 end
      where f.game_day<>excluded.game_day or f.failures<20;
    if not found then
      return jsonb_build_object('ok',false,'code','coupon-wrong-code-limit');
    end if;
    return jsonb_build_object('ok',false,'code',wrong_code);
  end if;
  dye:=starts_with(coupon.sku,'dye:') or starts_with(coupon.sku,'dye-pack:');
  if coupon.sku='bag-slots' then
    select p.max_per_account into strict max_slots from public.paid_catalog p where p.sku=coupon.sku;
    if private.bag_slots_committed(actor_id)>=max_slots then return jsonb_build_object('ok',false,'code','owned'); end if;
    select min(s)::smallint into free_slot from generate_series(1,max_slots) s
      where not exists(select 1 from public.entitlements e where e.owner_id=actor_id
        and e.sku=coupon.sku and e.slot=s and e.status='active');
  elsif dye then
    free_slot:=null;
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
  if dye then
    perform private.grant_dyes(actor_id,coupon.sku,'coupon',null,redemption,null,now_ms);
  else
    insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
      values(actor_id,coupon.sku,free_slot,'coupon',redemption,now_ms);
  end if;
  -- SQL65: Winter Supporter is a title. The redeeming gladiator holds it once, written as a Winter pass claim writes it (source
  -- 'season-pass': the owner read admits only the sources it knows), and keeps wearing what it wore.
  if coupon.sku='winter-supporter' then
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      values(gid,'winter-supporter',now_ms,null,'season-pass',null)
      on conflict do nothing;
  end if;
  if not dye and (coupon.sku<>'bag-slots' or private.bag_slots_committed(actor_id)>=max_slots) then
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
revoke all on function public.redeem_coupon(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.redeem_coupon(uuid,uuid,jsonb) to service_role;

-- Latest source: 49-crossovers.sql (public.supporter_shop_v2). 2.0.4: the 2.0.3 client refuses items it does not know and a dye's
-- renown price, so v2 hides the weapon skins, dyes and packs and their orders (public.supporter_shop_v3 lists them). ACL as
-- 41-skins.sql states it.
create or replace function public.supporter_shop_v2(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
      and not (starts_with(o.sku,'weapon-skin:') or starts_with(o.sku,'dye:') or starts_with(o.sku,'dye-pack:'))
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)
        and not (starts_with(k.sku,'weapon-skin:') or starts_with(k.sku,'dye:') or starts_with(k.sku,'dye-pack:'))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;

-- The daily action cap counts the two new commands (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 68-potions-place.sql, with buy-dye and use-dye added in their sorted places.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-dye','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-auto-stamina-potions','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','use-dye','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL70 RESTATEMENTS

-- 8. A color's start, extension or refund republishes its account's gladiator (the deferred projector, as 36-payments.sql publishes
-- an entitlement): the public look carries each worn dye's end.
drop trigger if exists project_dye_colors on public.dye_colors;
create constraint trigger project_dye_colors after insert or update on public.dye_colors
  deferrable initially deferred for each row execute function private.project_changed_character();

notify pgrst, 'reload schema';
commit;
