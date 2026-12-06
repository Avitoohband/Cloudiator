-- Patch 2.0.3 (with the schedule switch), a potion stack holds 999, so each potion kind takes one bag slot (Avi, 2026-12-06).
-- Reapplicable source. Committed M01-M51 are immutable; deploy only the separately generated migration M52
-- (supabase/migrations/*_potion_stack.sql), generated from this whole file and completed by hand with the merge below.
--
-- Decision. Avi sent his bag (stamina potion x6, health potion x10, stamina potion x10, health potion x10) and said "this is wrong:
-- should be at the same slot". A potion stack was capped at 10 by design (34-items.sql B1). His choices, through the question form:
-- "999, like salvage" and "Merge at release". One purchase stays a whole 1 to 10 (POTION_BUY_LIMIT; only the stack limit changes).
--
-- What. Four functions are restated from their latest sources with the potion stack limit raised from 10 to 999; nothing else changes
-- but the comments that name the limit. private.guard_inventory_item() and private.apply_inventory_plan(uuid,jsonb) come from
-- 42-pve30.sql (its replay block); private.inventory_command(uuid,uuid,jsonb,text) comes from 36-payments.sql (a potion purchase tops
-- up the open stacks under 999, then opens rows of 999; its per-purchase check, (potion and quantity>10), stays);
-- private.place_daily_units(uuid,text,integer) comes from 58-winter-pass-daily-reward.sql section 5 (Day 7's potions). Each keeps its
-- security invoker, search_path='' and owner, and each ACL is restated as its source grants it (revoked from public, anon and
-- authenticated, then EXECUTE for service_role). The CHECK on public.item_instances already allows a quantity of 1 to 999, so no
-- constraint changes. The Edge's POTION_STACK becomes 999 (the catalog's stackLimit and the grant plan); POTION_BUY_LIMIT, 10,
-- bounds one purchase in the Edge parser and on the shop card.
--
-- Merge (once, at release, outside the replay block). Each gladiator's free catalog v1 potion rows of one kind (reservation JSON
-- null, not in public.pending_build_items) join in item-id order, the order the top-up fills: the lowest id keeps up to 999 of the
-- kind's total, the next id up to 999 of the rest, and so on; the rows left empty are deleted, so no unit is lost. A listed, otherwise
-- reserved or pending-build stack stays apart, as do rows of another catalog version and salvage. Only a quantity changes, which the
-- item guard allows on a potion row; the deleted rows are free, so the reserved-item guard does not refuse them. Health potions set
-- aside for a fight count units, not rows, so they are unchanged. A second run finds each kind already in full rows but the last and
-- changes nothing.
-- Locks: replacing the functions locks no table. The merge, one DO block, takes EXCLUSIVE on public.gladiators (no purchase, reward
-- or market move that locks a gladiator can run; plain reads still run) and SHARE ROW EXCLUSIVE on public.item_instances and
-- public.pending_build_items, as 22-titles.sql's backfill does, for one pass over the potion rows, and holds them to the commit.
-- Release (M52): deploy the Edge functions that carry POTION_STACK 999 and push M52 back to back, in a quiet window. Until both are
-- live, a purchase or grant that tops a potion stack up past 10 is refused (new Edge, old SQL), or, worse, an old Edge refuses every
-- grant plan for a gladiator whose merged stack holds more than 10 (planInventoryGrant's RangeError), so the Edge goes first.
--
-- The restatements sit in the SQL60 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older sources
-- (re-committing 34-36 and the SQL42 block restores 10 in three of them; AGENTS.md, the M34 lesson). The merge sits outside it:
-- historical replay runs no data step. Every statement is reapplicable.
begin;

-- BEGIN SQL60 RESTATEMENTS
-- From 42-pve30.sql (its replay block, the latest source; 43-59 do not restate it): a potion row holds a whole 1 to 999.
create or replace function private.guard_inventory_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.item->>'catalogVersion'='v2' and not private.pve30_item_matches(new.item) then raise exception 'invalid catalog v2 item'; end if;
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
  -- SQL34 B1, SQL60: a potion row holds a whole 1 to 999.
  if new.item->>'catalogId' in ('stamina-potion','health-potion') and (case when jsonb_typeof(new.item->'quantity')='number'
    then (new.item->>'quantity')::numeric not between 1 and 999 or trunc((new.item->>'quantity')::numeric)<>(new.item->>'quantity')::numeric
    else true end) then raise exception 'immutable item'; end if;
  -- SQL34 B5: an upgrade is a whole 1 to 3, on a weapon only (CATALOG_V1's sword, axe, spear and bow), on insert too.
  if new.item ? 'upgrade' then
    if jsonb_typeof(new.item->'upgrade') is distinct from 'number' then raise exception 'immutable item'; end if;
    if (new.item->>'upgrade')::numeric not in (1,2,3) or not private.pve30_weapon(new.item) then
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
revoke all on function private.guard_inventory_item() from public,anon,authenticated;
grant execute on function private.guard_inventory_item() to service_role;

-- From 42-pve30.sql (its replay block, the latest source): a potion stack takes up to 999 in all, and a retained potion row holds
-- a whole 1 to 999.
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
    or jsonb_typeof(plan->'overflowMoney') is distinct from 'number'
    or (plan ? 'overflowSalvage' and (not private.safe_integer(plan->'overflowSalvage') or (plan->>'overflowSalvage')::numeric>20)) then raise exception 'invalid inventory plan'; end if;
  peak:=(prepared->>'peakStrength')::numeric;
  if peak<g.peak_strength or peak>9007199254740991 or trunc(peak*100)<>peak*100
    or (plan->>'overflowMoney')::numeric not between 0 and 9007199254740991
    or trunc((plan->>'overflowMoney')::numeric)<>(plan->>'overflowMoney')::numeric then raise exception 'invalid inventory plan'; end if;
  select count(*) into total from public.item_instances where gladiator_id=gid;
  -- A refunded bag can be over capacity. Plans that only stack items or sell overflow still apply.
  if jsonb_array_length(plan->'retained')>0 and total+jsonb_array_length(plan->'retained')>private.bag_capacity(g.id)
    then return null; end if;
  -- Check every changed stack before mutation, so reservation changes cannot partially apply a plan. SQL34 B1: a stack is salvage
  -- (999 in all) or a potion (999 in all since SQL60), each limited by its own catalog id.
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    select item into row_item from public.item_instances where id=(entry->>'itemId')::uuid and gladiator_id=gid;
    if not found or row_item->>'catalogId' not in ('salvage','stamina-potion','health-potion') or row_item->'reservation' is distinct from 'null'::jsonb
      or exists(select 1 from public.pending_build_items where public.pending_build_items.item_id=(entry->>'itemId')::uuid) then return null; end if;
    stack_limit:=case row_item->>'catalogId' when 'salvage' then 999 else 999 end;
    if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity')::numeric not between 1 and stack_limit
      or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric
      or (row_item->>'quantity')::numeric+(entry->>'quantity')::numeric>stack_limit then raise exception 'invalid inventory plan'; end if;
  end loop;
  -- SQL34 B1, SQL60: a retained potion row holds a whole 1 to 999.
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId' in ('stamina-potion','health-potion') and (jsonb_typeof(entry->'quantity') is distinct from 'number'
      or (entry->>'quantity')::numeric not between 1 and 999 or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric)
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
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak)
    ||private.json_project(plan,array['overflowSalvage','boundOverflow']);
end $$;
revoke all on function private.apply_inventory_plan(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.apply_inventory_plan(uuid,jsonb) to service_role;

-- From 36-payments.sql (the latest source; 37-59 do not restate it): a potion purchase tops up stacks under 999 and opens rows of
-- 999; one purchase stays 1 to 10.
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
    -- SQL34 B1, SQL60: a potion's units fill that potion's open stacks (v1, unreserved, not pending, under 999) first, then rows of
    -- 999; one purchase is still a whole 1 to 10 (the check below).
    potion:=c->>'catalogId' in ('stamina-potion','health-potion');
    if potion then
      select coalesce(sum(999-(i.item->>'quantity')::integer),0) into room from public.item_instances i where i.gladiator_id=g.id
        and i.item->>'catalogId'=c->>'catalogId' and i.item->>'catalogVersion'='v1' and i.item->'reservation'='null'::jsonb
        and (i.item->>'quantity')::integer<999 and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
      new_rows:=(greatest(0,quantity-room)+998)/999;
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
revoke all on function private.inventory_command(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function private.inventory_command(uuid,uuid,jsonb,text) to service_role;

-- From 58-winter-pass-daily-reward.sql section 5 (the latest source): Day 7 potions fill stacks of up to 999.
create or replace function private.place_daily_units(gladiator_id uuid, catalog_id text, units integer) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare stack_limit integer; remaining integer:=place_daily_units.units; take integer; stack record; new_id uuid;
begin
  if place_daily_units.catalog_id is null or place_daily_units.catalog_id not in ('stamina-potion','health-potion','salvage')
    or place_daily_units.units is null or place_daily_units.units<0 then
    raise exception 'invalid daily supply' using errcode='22023';
  end if;
  stack_limit:=case place_daily_units.catalog_id when 'salvage' then 999 else 999 end;
  -- The open stacks in item-id order, as loot fills them.
  for stack in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i
      where i.gladiator_id=place_daily_units.gladiator_id and i.item->>'catalogId'=place_daily_units.catalog_id
        and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::bigint<stack_limit and i.item->'reservation'='null'::jsonb
        and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
      order by i.id loop
    exit when remaining=0;
    take:=least(remaining,stack_limit-stack.quantity);
    update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(stack.quantity+take)) where i.id=stack.id;
    remaining:=remaining-take;
  end loop;
  -- Then new rows of up to a full stack while the bag has a free slot.
  while remaining>0 and (select count(*) from public.item_instances i where i.gladiator_id=place_daily_units.gladiator_id)
      <private.bag_capacity(place_daily_units.gladiator_id) loop
    take:=least(remaining,stack_limit);
    new_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(new_id,place_daily_units.gladiator_id,jsonb_build_object(
      'catalogId',place_daily_units.catalog_id,'catalogVersion','v1','tier',1,'rarity','common',
      'stats',jsonb_build_object('damage',0,'armor',0,'weight',0,'intervalMs',0,
        'attributes',jsonb_build_object('strength',0,'agility',0,'vitality',0,'endurance',0,'precision',0)),
      'quantity',take,'origin',case place_daily_units.catalog_id when 'salvage' then 'expedition' else 'shop' end,
      'binding','tradable','id',new_id,'ownerId',place_daily_units.gladiator_id,'reservation',null));
    remaining:=remaining-take;
  end loop;
  return remaining;
end $$;
revoke all on function private.place_daily_units(uuid,text,integer) from public,anon,authenticated;
grant execute on function private.place_daily_units(uuid,text,integer) to service_role;
-- END SQL60 RESTATEMENTS

-- The one-time merge (Avi: "Merge at release"). Outside the replay block; M52 carries it verbatim, between these markers. It is one
-- DO block because CLI 2.120.0 applies a migration's statements in an implicit transaction, where a top-level LOCK TABLE is refused
-- (the first M52 replay); inside the block the locks hold to the end of the release transaction.
-- BEGIN SQL60 MERGE
do $$
begin
  lock table public.gladiators in exclusive mode;
  lock table public.item_instances,public.pending_build_items in share row exclusive mode;
  -- n numbers a gladiator's free v1 rows of one potion kind in item-id order; row n keeps what is left of the kind's total after the
  -- n-1 rows before it, up to 999. Rows left with nothing are deleted; the others change only their quantity, and only when it moves.
  with stacks as (
    select i.id,(i.item->>'quantity')::integer as quantity,
      row_number() over (partition by i.gladiator_id,i.item->>'catalogId' order by i.id) as n,
      sum((i.item->>'quantity')::integer) over (partition by i.gladiator_id,i.item->>'catalogId') as total
    from public.item_instances i
    where i.item->>'catalogId' in ('stamina-potion','health-potion') and i.item->>'catalogVersion'='v1'
      and i.item->'reservation'='null'::jsonb
      and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
  ), merged as (
    select s.id,s.quantity,least(999,greatest(0,s.total-999*(s.n-1)))::integer as quantity_after from stacks s
  ), emptied as (
    delete from public.item_instances i using merged m where i.id=m.id and m.quantity_after=0 returning i.id
  )
  update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(m.quantity_after))
    from merged m where i.id=m.id and m.quantity_after>0 and m.quantity_after<>m.quantity;
end $$;
-- END SQL60 MERGE

notify pgrst, 'reload schema';
commit;
