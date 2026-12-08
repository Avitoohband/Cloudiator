-- Patch 2.0.3: the owner Codes tab in Game Info, where a Game Info editor makes, lists and cancels redeem codes (Avi, 2026-12-08).
-- Reapplicable source. Committed M01-M53 are immutable; deploy only the separately generated migration M54
-- (supabase/migrations/*_owner_codes.sql), generated from this whole file and completed by hand.
--
-- Decision. Avi, after a PowerShell issuing script failed on his machine: "I should have a way to generate redeem code for those
-- items to give players. It shouldn't be something complicated like a PowerShell script. It should be like in-game menu or dashboard
-- for admins to generate redeem codes." Through the question form he chose "Codes only" and "Inside Game Info", and approved the
-- design and its mockup (docs/superpowers/specs/2026-12-08-owner-codes-tab-design.md, idea 183).
--
-- What.
-- 1. private.coupons.created_by: the editor who made a code in the tab; null for a code the operator script made, and after the
--    account's deletion. Indexed for its foreign key, with the creation time the day's count reads.
-- 2. The backend makes codes. service_role gets EXECUTE on private.create_coupon (latest source 53-security-2.sql, unchanged) and
--    INSERT on private.coupons. It reaches them only through public.owner_codes: private is not in the Data API. A cancel is
--    owner_codes' own guarded update (service_role already has UPDATE), so private.revoke_coupon stays the operator's.
-- 3. public.owner_codes(actor_id, mcp, input), the backend's alone, invoker like every function here (no SECURITY DEFINER: the
--    access matrix pins that). Only a private.game_info_editors account with mcp false; the MCP credential never. Actions:
--    - {tab:'codes', action:'list'}: every public.paid_catalog item by sort (sku, onSale, pickable, passEndsAtMs), the 50 newest
--      codes (id, sku, maxRedemptions, redemptions, expiresAtMs, revokedAtMs, createdAtMs, note, byScript) and madeToday. Never a
--      code or a digest.
--    - {tab:'codes', action:'create', sku, maxRedemptions 1-1000, validDays 1-90, note 1-200 after trimming}: a generated code,
--      returned once with its coupon. At most 50 tab-made codes a UTC day across editors (an advisory lock serializes the count;
--      script-made codes do not count). A Season pass SKU only while a published pass for it has ends_at in the future, and the
--      code ends at or before it.
--    - {tab:'codes', action:'cancel', id}: an active code (not cancelled, not ended, not used up) is cancelled once.
--    Refusals: forbidden; invalid, with reason uses | days | note | note-code | sku | no-pass | after-pass-end for a field;
--    rate-limited with reason daily-cap; not-found; conflict. An item is on sale unless it is a Season pass without a published pass
--    whose sale runs, or an event skin whose event is not running (private.event_sale_refusal invalid or expired); an item off sale
--    can still be given.
--
-- Relies on: 36-payments.sql (private.coupons and its backend_only policy), 53-security-2.sql (private.create_coupon),
-- 61-codes-any-item.sql (a code for any paid_catalog item), 40-season-pass.sql (private.season_pass_now) and 61 (private.season_passes
-- dates), 49-crossovers.sql (private.event_sale_refusal, private.cosmetic_event_now), 57-christmas-skins.sql (private.event_offer_for),
-- 26-game-info.sql (private.game_info_editors). Restates no definition from SQL21-25, so tests/db/economy.test.ts reapplyEconomy()
-- needs no change. No new table.
-- Locks: the ALTER TABLE takes ACCESS EXCLUSIVE on private.coupons briefly (a nullable column without a default: no rewrite).

begin;

-- 1. Who made a code in the tab.
alter table private.coupons add column if not exists created_by uuid references auth.users(id) on delete set null;
create index if not exists coupons_created_by_idx on private.coupons(created_by,created_at_ms);

-- 2. The backend makes codes, through public.owner_codes only.
grant insert on private.coupons to service_role;
grant execute on function private.create_coupon(text,text,integer,bigint,text) to service_role;

-- 3. A code as the tab shows it: never the code, never its digest.
create or replace function private.owner_code_json(c private.coupons) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',c.id,'sku',c.sku,'maxRedemptions',c.max_redemptions,'redemptions',c.redemptions,
    'expiresAtMs',c.expires_at_ms,'revokedAtMs',c.revoked_at_ms,'createdAtMs',c.created_at_ms,'note',c.note,'byScript',c.created_by is null)
$$;
revoke all on function private.owner_code_json(private.coupons) from public,anon,authenticated;
grant execute on function private.owner_code_json(private.coupons) to service_role;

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
          from public.paid_catalog p) k),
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
    if not exists(select 1 from public.paid_catalog p where p.sku=item_sku) then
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

notify pgrst, 'reload schema';
commit;
