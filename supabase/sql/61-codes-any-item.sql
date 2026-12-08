-- Patch 2.0.2 (8 December): redeem codes hold any Supporter shop item, and a running Season pass can be extended (Avi, 2026-12-08).
-- Reapplicable source. Committed M01-M52 are immutable; deploy only the separately generated migration M53
-- (supabase/migrations/*_codes_any_item.sql), generated from this whole file and completed by hand.
--
-- Decisions. Avi: "give indigo the season pass, cosmetic track", then "We can have also via the redeem code mechanism, we can
-- generate one redeem code. With those, later we want to give Chuchi things, so we'll have another redeem code, and for the
-- [lotteries]. So I think the redeem code mechanism should be improved for that." Through the question form he chose an owner gift
-- by code ("Add an owner gift"), and for the Winter pass "Sale to 1 Jan, run to 31 Jan": on sale through 1 January, the pass to
-- 31 January, claims to 7 February, so a player who buys on 1 January can miss 6 days and still reach the deer at 25 claimed days.
-- Pulls idea 171's code half forward from 2.0.3. Season pass rewards (banners, the Ember hound, the deer, Winter Supporter) stay
-- earned by claiming days: no code holds them.
--
-- What.
-- 1. Codes for any catalog item. private.coupons loses coupons_legacy_sku_check (supporter-banner, camp-dog, bag-slots); its
--    foreign key to public.paid_catalog still limits a code to an item the shop sells: the Winter pass, the skins, the Camp dog,
--    the Supporter Banner and bag slots. public.redeem_coupon needs no change: every SKU but bag-slots is one per account and is
--    granted as slot 1, refused with 'owned' when already active.
-- 2. A coupon may grant a Season pass or a skin. entitlements_season_origin_check (latest source 58-winter-pass-daily-reward.sql)
--    and entitlements_skin_source_check (same source) accept source 'coupon' beside 'paypal'. A Season pass reward still comes only
--    from a claim.
-- 3. A longer pass. season_passes_check (latest source 56-christmas-deer.sql) lets a pass last from 28 to 92 days, ending at a UTC
--    midnight; the sale still ends after the start and at the latest 48 hours before the end, and claims still end 168 hours after it.
-- 4. Extending a running pass. private.guard_season_pass() (latest source 58-winter-pass-daily-reward.sql) lets an operator move a
--    published pass's sale end, end and claims end later, never earlier, while its sale is still running; every other column stays
--    fixed. The Winter pass's new dates are an operator step at release (docs/operations/payments.md), not part of this source.

-- 1. Codes for any catalog item.
alter table private.coupons drop constraint if exists coupons_legacy_sku_check;

-- 2. A coupon may grant a Season pass or a skin. Latest source: 58-winter-pass-daily-reward.sql section 3.
alter table public.entitlements drop constraint if exists entitlements_season_origin_check,
  add constraint entitlements_season_origin_check check (
    (source='season-pass')=(season_claim_id is not null)
    and (source<>'season-pass' or sku in ('oak-banner','pine-banner','winter-supporter','ember-banner','skin:frostbell-legionary',
      'ember-hound','christmas-deer'))
    and (sku not in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter') or source='season-pass')
    and (requires_access_sku is null or source='season-pass')
    and season_access_key=coalesce(requires_access_sku,'')
    and (left(sku,12)<>'season-pass-' or source in ('paypal','coupon')));
alter table public.entitlements drop constraint if exists entitlements_skin_source_check;
alter table public.entitlements add constraint entitlements_skin_source_check
  check (not starts_with(sku,'skin:') or source in ('paypal','coupon') or (source='season-pass' and sku='skin:frostbell-legionary'));

-- 3. A pass of 28 to 92 days. Latest source: 56-christmas-deer.sql section 2.
alter table private.season_passes drop constraint if exists season_passes_check,
  add constraint season_passes_check check (
    (status='draft' and starts_at is null and sales_end_at is null and ends_at is null and claims_end_at is null)
    or (starts_at is not null and sales_end_at is not null and ends_at is not null and claims_end_at is not null
      and isfinite(starts_at) and starts_at=date_trunc('day',starts_at,'UTC')
      and ends_at>=starts_at+interval '672 hours' and ends_at<=starts_at+interval '2208 hours'
      and ends_at=date_trunc('day',ends_at,'UTC')
      and sales_end_at>starts_at and sales_end_at<=ends_at-interval '48 hours'
      and claims_end_at=ends_at+interval '168 hours'));

-- 4. Extending a running pass. Latest source: 58-winter-pass-daily-reward.sql (private.guard_season_pass). A complete pass has
-- seven milestones. ACL as 40-season-pass.sql states it.
-- tests/db/economy.test.ts reapplyEconomy() re-commits SQL56's and SQL58's blocks, which hold the older guard, so it ends with this one.
-- BEGIN SQL61 RESTATEMENTS
create or replace function private.guard_season_pass() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.status<>'draft' then raise exception 'create the Season pass as a draft'; end if;
    return new;
  elsif tg_op='DELETE' then
    if old.status<>'draft' then raise exception 'published Season pass definitions are permanent'; end if;
    return old;
  end if;
  if old.status in ('published','hidden') then
    if (to_jsonb(old)-array['status','sales_end_at','ends_at','claims_end_at'])
        is distinct from (to_jsonb(new)-array['status','sales_end_at','ends_at','claims_end_at']) then
      raise exception 'published Season pass definitions are immutable';
    end if;
    -- An extension: only later dates, only while the sale runs, and the pass stays published.
    if (old.sales_end_at,old.ends_at,old.claims_end_at) is distinct from (new.sales_end_at,new.ends_at,new.claims_end_at)
        and (old.status<>'published' or new.status<>'published' or private.season_pass_now()>=old.sales_end_at
          or new.sales_end_at<old.sales_end_at or new.ends_at<old.ends_at) then
      raise exception 'a published Season pass can only be extended, while its sale runs';
    end if;
    if old.status<>new.status and (old.status<>'published' or new.status<>'hidden' or old.claims_end_at>private.season_pass_now()) then
      raise exception 'published Season pass definitions are immutable';
    end if;
  end if;
  if old.status='draft' and new.status<>'draft' then
    if new.status<>'published' or (select count(*) from private.season_pass_milestones milestone where milestone.season_id=old.id)<>7 then
      raise exception 'publish a complete Season pass';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_season_pass() from public,anon,authenticated,service_role;
-- END SQL61 RESTATEMENTS
