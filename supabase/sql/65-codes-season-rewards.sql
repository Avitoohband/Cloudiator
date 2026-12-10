-- Patch 2.0.3: codes for any item, including the season rewards (idea 190, Avi, 2026-12-10).
-- Reapplicable source. Committed M01-M56 are immutable; deploy only the separately generated migration M57
-- (supabase/migrations/*_codes_season_rewards.sql), generated from this whole file and completed by hand.
--
-- Decision. Avi: "in the codes tab, should be able to generate everythin, lilke the dear it self. should be able to search in the drop
-- down(auto complete). should be able to sort(pets, banners, clothes, so on..)". Through the question form he approved the design and
-- its mockup ("Approve, build it"): docs/superpowers/specs/2026-12-10-codes-any-item-picker-design.md.
--
-- What.
-- 1. A code holds any product: private.coupons.sku references private.entitlement_products(sku) (coupons_sku_product_fk) in place of
--    public.paid_catalog(sku) (36-payments.sql's coupons_sku_fkey).
-- 2. A coupon may grant a season reward. entitlements_season_origin_check (latest source 61-codes-any-item.sql) accepts source
--    'coupon' beside 'season-pass' for the six rewards; such a grant has no requires_access_sku, so a pass refund never takes it.
-- 3. public.redeem_coupon (latest source 53-security-2.sql): a Winter Supporter code also gives the redeeming gladiator the title row,
--    once, as a pass claim writes it (source 'season-pass').
-- 4. public.season_pass_command (latest source 58-winter-pass-daily-reward.sql): a reward the player already owns, from a code or
--    bought, is claimed without a second grant (SQL58 did this for skins only; a second grant would hit entitlements_one_active).
-- 5. public.owner_codes (latest source 62-owner-codes.sql): `list` returns the six season rewards after the shop's items (onSale
--    false, pickable true, passEndsAtMs null) and `create` accepts them. The six are named in the function: the backend has no read on
--    private.entitlement_products, and the coupon's key still checks the product. Limits and refusals unchanged.
--
-- Relies on: 36-payments.sql (private.coupons, public.entitlements), 40-season-pass.sql (private.entitlement_products and the
-- season reward rows; 56 and 58 add the deer and Winter Supporter), 53-security-2.sql, 58 and 62 (the restated functions), 61 (the
-- check). No new table.
-- Locks: the coupons key and the entitlements check each take ACCESS EXCLUSIVE on their table briefly; checking the new key and
-- the widened check reads every row once (both tables are small).

begin;

-- 1. A code holds any product. Latest source: 36-payments.sql (coupons_sku_fkey).
alter table private.coupons drop constraint if exists coupons_sku_fkey,
  drop constraint if exists coupons_sku_product_fk,
  add constraint coupons_sku_product_fk foreign key (sku) references private.entitlement_products(sku);

-- 2. A coupon may grant a season reward. Latest source: 61-codes-any-item.sql section 2.
alter table public.entitlements drop constraint if exists entitlements_season_origin_check,
  add constraint entitlements_season_origin_check check (
    (source='season-pass')=(season_claim_id is not null)
    and (source<>'season-pass' or sku in ('oak-banner','pine-banner','winter-supporter','ember-banner','skin:frostbell-legionary',
      'ember-hound','christmas-deer'))
    and (sku not in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter')
      or source in ('season-pass','coupon'))
    and (requires_access_sku is null or source='season-pass')
    and season_access_key=coalesce(requires_access_sku,'')
    and (left(sku,12)<>'season-pass-' or source in ('paypal','coupon')));

-- tests/db/economy.test.ts reapplyEconomy() re-commits SQL53's block, which holds the older redeem_coupon, so its chain ends
-- with this block (sections 3 and 4).
-- BEGIN SQL65 RESTATEMENTS
-- 3. Winter Supporter by code gives its title. Latest source: 53-security-2.sql. ACL as 53 states it.
create or replace function public.redeem_coupon(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  command jsonb:=input->'command'; raw_code text; digest bytea; request jsonb;
  prior public.operation_receipts%rowtype; gid uuid; coupon private.coupons%rowtype;
  wrong_code text; now_ms bigint; today bigint;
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
  -- SQL65: Winter Supporter is a title. The redeeming gladiator holds it once, written as a Winter pass claim writes it (source
  -- 'season-pass': the owner read admits only the sources it knows), and keeps wearing what it wore.
  if coupon.sku='winter-supporter' then
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      values(gid,'winter-supporter',now_ms,null,'season-pass',null)
      on conflict do nothing;
  end if;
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
revoke all on function public.redeem_coupon(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.redeem_coupon(uuid,uuid,jsonb) to service_role;

-- 4. A claimed reward already owned grants nothing. Latest source: 58-winter-pass-daily-reward.sql. ACL as 58 states it.
create or replace function public.season_pass_command(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare command jsonb:=input->'command'; kind text; requested_season uuid; season private.season_passes%rowtype;
  milestone private.season_pass_milestones%rowtype; prior public.operation_receipts%rowtype;
  at_time timestamptz; today date; receipt uuid:=gen_random_uuid(); prior_receipt uuid;
  claim_id uuid; qualifying_access uuid; required_access text; result jsonb; value jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' or input-'command'<>'{}'::jsonb
      or jsonb_typeof(command) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select receipt_row.* into prior from public.operation_receipts receipt_row
    where receipt_row.owner_id=actor_id and receipt_row.operation_id=season_pass_command.operation_id;
  if found then
    if prior.request<>command then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  kind:=command->>'kind';
  if coalesce(kind,'') not in ('claim-season-day','claim-season-reward')
    or (select array_agg(key order by key collate "C") from jsonb_object_keys(command) key) is distinct from
      (case kind when 'claim-season-day' then array['gladiatorId','kind','operationId','seasonId']
        else array['gladiatorId','kind','milestoneId','operationId','seasonId'] end)
    or command->>'operationId' is distinct from operation_id::text
    or coalesce(command->>'seasonId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(command->>'gladiatorId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or (kind='claim-season-reward' and (jsonb_typeof(command->'milestoneId') is distinct from 'string'
      or command->>'milestoneId' collate "C" !~ '^[a-z0-9:-]{1,64}$')) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  requested_season:=(command->>'seasonId')::uuid;
  perform 1 from public.gladiators gladiator where gladiator.owner_id=actor_id
    and gladiator.id=(command->>'gladiatorId')::uuid for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select season_row.* into season from private.season_passes season_row where season_row.id=requested_season and season_row.status<>'draft';
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  at_time:=private.season_pass_now();
  today:=(at_time at time zone 'UTC')::date;
  value:=jsonb_build_object('seasonId',season.id);
  if kind='claim-season-day' then
    select day_row.receipt_id into prior_receipt from private.season_pass_days day_row
      where day_row.owner_id=actor_id and day_row.season_id=season.id and day_row.utc_day=today;
    if not found and (season.status<>'published' or at_time<season.starts_at or at_time>=season.ends_at) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  else
    select milestone_row.* into milestone from private.season_pass_milestones milestone_row
      where milestone_row.season_id=season.id and milestone_row.milestone_id=command->>'milestoneId';
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    select claim.receipt_id into prior_receipt from private.season_pass_reward_claims claim
      where claim.owner_id=actor_id and claim.season_id=season.id and claim.track_id=milestone.track_id
        and claim.milestone_id=milestone.milestone_id;
    if not found then
      if season.status<>'published' or at_time<season.starts_at or at_time>=season.claims_end_at
        or (select count(*) from private.season_pass_days day_row where day_row.owner_id=actor_id
          and day_row.season_id=season.id)<milestone.required_days then return jsonb_build_object('ok',false,'code','invalid'); end if;
      if milestone.track_id='cosmetic' then
        required_access:=season.access_sku;
        select entitlement.id into qualifying_access from public.entitlements entitlement
          where entitlement.owner_id=actor_id and entitlement.sku=required_access and entitlement.status='active' for update;
        if not found then return jsonb_build_object('ok',false,'code','invalid'); end if;
        -- Keep new writes behind the deadline even if this row lock waited.
        at_time:=private.season_pass_now();
        if at_time>=season.claims_end_at then return jsonb_build_object('ok',false,'code','invalid'); end if;
      end if;
    end if;
    value:=value||jsonb_build_object('milestoneId',milestone.milestone_id);
  end if;
  if prior_receipt is not null then
    return (select receipt_row.result from public.operation_receipts receipt_row where receipt_row.receipt_id=prior_receipt);
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',value);
  -- The character was verified under the account lock. The receipt and claim survive a character change.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,command,sha256(convert_to(command::text,'UTF8')),result);
  if kind='claim-season-day' then
    insert into private.season_pass_days(owner_id,season_id,utc_day,claimed_at,receipt_id)
      values(actor_id,season.id,today,at_time,receipt);
  else
    insert into private.season_pass_reward_claims(owner_id,season_id,track_id,milestone_id,reward_sku,access_sku,
      qualifying_entitlement_id,claimed_at,receipt_id) values(actor_id,season.id,milestone.track_id,milestone.milestone_id,
      milestone.reward_sku,required_access,qualifying_access,at_time,receipt) returning id into claim_id;
    -- SQL58: a skin the player already owns (bought with PayPal) is claimed without a second grant. SQL65: so is any reward the
    -- player already owns, such as one given by a code.
    if not exists(select 1 from public.entitlements owned
        where owned.owner_id=actor_id and owned.sku=milestone.reward_sku and owned.status='active') then
      insert into public.entitlements(owner_id,sku,slot,source,season_claim_id,requires_access_sku,season_access_key,granted_at_ms)
        values(actor_id,milestone.reward_sku,1,'season-pass',claim_id,required_access,coalesce(required_access,''),
          floor(extract(epoch from at_time)*1000)::bigint);
    end if;
    -- SQL58: Winter Supporter is a title. The claiming gladiator holds it once, as private.give_title writes a title row, and
    -- keeps wearing what it wore.
    if milestone.reward_sku='winter-supporter' then
      insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
        values((command->>'gladiatorId')::uuid,'winter-supporter',floor(extract(epoch from at_time)*1000)::bigint,null,'season-pass',null)
        on conflict do nothing;
    end if;
  end if;
  return result;
end $$;
revoke all on function public.season_pass_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.season_pass_command(uuid,uuid,jsonb) to service_role;
-- END SQL65 RESTATEMENTS

-- 5. The Codes tab lists and makes season reward codes. Latest source: 62-owner-codes.sql. ACL as 62 states it.
create or replace function public.owner_codes(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  act text; now_ms bigint; uses numeric; days numeric; note_text text; item_sku text; pass_ends timestamptz; expires_ms bigint;
  new_id uuid; new_code text; coupon private.coupons%rowtype;
  pass_now timestamptz:=private.season_pass_now(); event_now timestamptz:=private.cosmetic_event_now();
begin
  -- The caller first: a Game Info editor, never the MCP credential, for every action.
  if mcp is distinct from false or actor_id is null
    or not exists(select 1 from private.game_info_editors e where e.user_id=actor_id) then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input->'tab' is distinct from '"codes"'::jsonb
    or jsonb_typeof(input->'action') is distinct from 'string' then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  act:=input->>'action';

  if act='list' then
    if input-array['tab','action']<>'{}'::jsonb then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    return jsonb_build_object('ok',true,
      'items',(select coalesce(jsonb_agg(jsonb_build_object('sku',k.sku,
          'onSale',case when k.is_pass then k.selling
            when k.event_id is not null then private.event_sale_refusal(k.event_id,event_now) not in ('invalid','expired')
            else true end,
          'pickable',not k.is_pass or k.pass_ends is not null,
          'passEndsAtMs',(extract(epoch from k.pass_ends)*1000)::bigint) order by k.sort,k.sku collate "C"),'[]'::jsonb)
        from (select p.sku,p.sort,
            exists(select 1 from private.season_passes s where s.access_sku=p.sku) as is_pass,
            exists(select 1 from private.season_passes s where s.access_sku=p.sku and s.status='published'
              and s.starts_at<=pass_now and pass_now<s.sales_end_at) as selling,
            (select max(s.ends_at) from private.season_passes s where s.access_sku=p.sku and s.status='published'
              and s.ends_at>pass_now) as pass_ends,
            private.event_offer_for(p.sku,event_now) as event_id
          from public.paid_catalog p) k)
        -- SQL65: then the season rewards a code can give, never on sale and always pickable.
        ||(select coalesce(jsonb_agg(jsonb_build_object('sku',r.sku,'onSale',false,'pickable',true,'passEndsAtMs',null)
          order by r.at),'[]'::jsonb)
          from unnest(array['oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter']) with ordinality r(sku,at)),
      'codes',(select coalesce(jsonb_agg(private.owner_code_json(c) order by c.created_at_ms desc,c.id desc),'[]'::jsonb)
        from private.coupons c where c.id in (select n.id from private.coupons n order by n.created_at_ms desc,n.id desc limit 50)),
      'madeToday',(select count(*) from private.coupons c where c.created_by is not null and c.created_at_ms>=now_ms/86400000*86400000));
  end if;

  if act='create' then
    if input-array['tab','action','sku','maxRedemptions','validDays','note']<>'{}'::jsonb
      or not (input ?& array['sku','maxRedemptions','validDays','note'])
      or jsonb_typeof(input->'sku')<>'string' or jsonb_typeof(input->'note')<>'string'
      or jsonb_typeof(input->'maxRedemptions')<>'number' or jsonb_typeof(input->'validDays')<>'number'
      or (input->>'maxRedemptions')::numeric<>trunc((input->>'maxRedemptions')::numeric)
      or (input->>'validDays')::numeric<>trunc((input->>'validDays')::numeric) then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    uses:=(input->>'maxRedemptions')::numeric;
    days:=(input->>'validDays')::numeric;
    note_text:=regexp_replace(input->>'note','^[[:space:]]+|[[:space:]]+$','','g');
    item_sku:=input->>'sku';
    if uses not between 1 and 1000 then return '{"ok":false,"code":"invalid","reason":"uses"}'::jsonb; end if;
    if days not between 1 and 90 then return '{"ok":false,"code":"invalid","reason":"days"}'::jsonb; end if;
    if char_length(note_text) not between 1 and 200 then return '{"ok":false,"code":"invalid","reason":"note"}'::jsonb; end if;
    if not exists(select 1 from public.paid_catalog p where p.sku=item_sku)
      and not item_sku=any(array['oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter']) then
      return '{"ok":false,"code":"invalid","reason":"sku"}'::jsonb;
    end if;
    -- One maker at a time counts the day's codes: every editor shares the 50. The clock is read after the wait.
    perform pg_advisory_xact_lock(hashtextextended('owner-codes',0));
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    expires_ms:=now_ms+days::bigint*86400000;
    if exists(select 1 from private.season_passes s where s.access_sku=item_sku) then
      select max(s.ends_at) into pass_ends from private.season_passes s
        where s.access_sku=item_sku and s.status='published' and s.ends_at>private.season_pass_now();
      if pass_ends is null then return '{"ok":false,"code":"invalid","reason":"no-pass"}'::jsonb; end if;
      if expires_ms>(extract(epoch from pass_ends)*1000)::bigint then
        return '{"ok":false,"code":"invalid","reason":"after-pass-end"}'::jsonb;
      end if;
    end if;
    if (select count(*) from private.coupons c where c.created_by is not null and c.created_at_ms>=now_ms/86400000*86400000)>=50 then
      return '{"ok":false,"code":"rate-limited","reason":"daily-cap"}'::jsonb;
    end if;
    begin
      select made.coupon_id,made.code into new_id,new_code
        from private.create_coupon(null,item_sku,uses::integer,expires_ms,note_text) made;
    exception
      when raise_exception then
        if sqlerrm in ('coupon note contains a stored code','coupon note contains its code') then
          return '{"ok":false,"code":"invalid","reason":"note-code"}'::jsonb;
        end if;
        raise;
      when foreign_key_violation then return '{"ok":false,"code":"invalid","reason":"sku"}'::jsonb;
    end;
    update private.coupons c set created_by=actor_id where c.id=new_id returning c.* into coupon;
    return jsonb_build_object('ok',true,'code',new_code,'coupon',private.owner_code_json(coupon));
  end if;

  if act='cancel' then
    if input-array['tab','action','id']<>'{}'::jsonb or jsonb_typeof(input->'id') is distinct from 'string'
      or input->>'id' collate "C" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    select c.* into coupon from private.coupons c where c.id=(input->>'id')::uuid for update;
    if not found then return '{"ok":false,"code":"not-found"}'::jsonb; end if;
    -- The clock is read after the row lock: a redemption that held it may have used the code up.
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    if coupon.revoked_at_ms is not null or coupon.expires_at_ms<=now_ms or coupon.redemptions>=coupon.max_redemptions then
      return '{"ok":false,"code":"conflict"}'::jsonb;
    end if;
    update private.coupons c set revoked_at_ms=now_ms where c.id=coupon.id returning c.* into coupon;
    return jsonb_build_object('ok',true,'coupon',private.owner_code_json(coupon));
  end if;

  return '{"ok":false,"code":"invalid"}'::jsonb;
end $$;
revoke all on function public.owner_codes(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.owner_codes(uuid,boolean,jsonb) to service_role;

-- The Data API learns the replaced functions (SQL62's practice).
notify pgrst, 'reload schema';

commit;
