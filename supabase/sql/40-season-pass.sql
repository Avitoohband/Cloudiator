-- Patch 2.0 Season pass. Apply after the current M42 payment definitions and SQL38's command kinds.
-- The Winter pass ships dormant. Set the approved UTC dates and publish it as a separate operator action.
begin;

create table private.entitlement_products (
  sku text primary key,
  product_type text not null,
  check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound')
    else false end)
);
insert into private.entitlement_products(sku,product_type) values
  ('supporter-banner','existing-paid'),('camp-dog','existing-paid'),('bag-slots','existing-paid'),
  ('season-pass-winter','season-pass'),('oak-banner','season-reward'),('pine-banner','season-reward'),
  ('ember-banner','season-reward'),('ember-hound','season-reward');
alter table private.entitlement_products enable row level security;
revoke all on private.entitlement_products from public,anon,authenticated,service_role;
-- Catalog writes are operator-only. The direct Supporter shop reads retain their original three-product catalog.
alter table public.paid_catalog drop constraint paid_catalog_sku_check,
  add constraint paid_catalog_entitlement_product_fk foreign key (sku) references private.entitlement_products(sku),
  add constraint paid_catalog_product_check check (sku in ('supporter-banner','camp-dog','bag-slots')
    or (left(sku,12)='season-pass-' and max_per_account=1 and renown_price is null));
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort)
  values('season-pass-winter',499,'USD',null,1,4);

create table private.season_passes (
  id uuid primary key default gen_random_uuid(),
  title text not null check (title='Winter pass'),
  version smallint not null default 1 check (version>0),
  status text not null default 'draft' check (status in ('draft','published','hidden')),
  access_sku text not null unique references public.paid_catalog(sku) check (left(access_sku,12)='season-pass-'),
  starts_at timestamptz,
  sales_end_at timestamptz,
  ends_at timestamptz,
  claims_end_at timestamptz,
  unique (id,access_sku),
  check ((status='draft' and starts_at is null and sales_end_at is null and ends_at is null and claims_end_at is null)
    or (starts_at is not null and sales_end_at is not null and ends_at is not null and claims_end_at is not null
      and isfinite(starts_at) and starts_at=date_trunc('day',starts_at,'UTC')
      and ends_at=starts_at+interval '672 hours' and sales_end_at=ends_at-interval '48 hours'
      and claims_end_at=ends_at+interval '168 hours')),
  exclude using gist (tstzrange(starts_at,claims_end_at,'[)') with &&) where (status in ('published','hidden'))
);
create index season_passes_started_idx on private.season_passes (starts_at desc) where status in ('published','hidden');

create table private.season_pass_tracks (
  season_id uuid not null references private.season_passes(id),
  track_id text not null check (track_id in ('free','cosmetic')),
  primary key (season_id,track_id)
);

create table private.season_pass_milestones (
  season_id uuid not null,
  track_id text not null,
  milestone_id text not null,
  required_days smallint not null,
  reward_sku text not null unique references private.entitlement_products(sku),
  primary key (season_id,track_id,milestone_id),
  unique (season_id,milestone_id),
  unique (season_id,track_id,milestone_id,reward_sku),
  foreign key (season_id,track_id) references private.season_pass_tracks(season_id,track_id),
  check (milestone_id=reward_sku and (track_id,required_days,reward_sku) in
    (('free',7,'oak-banner'),('free',21,'pine-banner'),('cosmetic',7,'ember-banner'),('cosmetic',21,'ember-hound')))
);

create table private.season_pass_days (
  owner_id uuid not null references auth.users(id),
  season_id uuid not null references private.season_passes(id),
  utc_day date not null,
  claimed_at timestamptz not null,
  receipt_id uuid not null unique references public.operation_receipts(receipt_id),
  primary key (owner_id,season_id,utc_day),
  check (utc_day=(claimed_at at time zone 'UTC')::date)
);
create index season_pass_days_season_idx on private.season_pass_days(season_id);

create table private.season_pass_reward_claims (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  season_id uuid not null,
  track_id text not null,
  milestone_id text not null,
  reward_sku text not null,
  access_sku text,
  -- Initial qualifying access is kept for audit. A future purchase can satisfy the same stable access SKU.
  qualifying_entitlement_id uuid,
  access_key text generated always as (coalesce(access_sku,'')) stored,
  claimed_at timestamptz not null,
  receipt_id uuid not null unique references public.operation_receipts(receipt_id),
  unique (owner_id,season_id,track_id,milestone_id),
  unique (id,owner_id,reward_sku,access_key),
  foreign key (season_id,track_id,milestone_id,reward_sku)
    references private.season_pass_milestones(season_id,track_id,milestone_id,reward_sku),
  foreign key (season_id,access_sku) references private.season_passes(id,access_sku),
  check ((track_id='cosmetic')=(access_sku is not null) and (track_id='cosmetic')=(qualifying_entitlement_id is not null))
);
create index season_pass_reward_claims_milestone_idx on private.season_pass_reward_claims(season_id,track_id,milestone_id,reward_sku);

alter table private.season_passes enable row level security;
alter table private.season_pass_tracks enable row level security;
alter table private.season_pass_milestones enable row level security;
alter table private.season_pass_days enable row level security;
alter table private.season_pass_reward_claims enable row level security;
revoke all on private.season_passes,private.season_pass_tracks,private.season_pass_milestones,private.season_pass_days,
  private.season_pass_reward_claims from public,anon,authenticated,service_role;
grant select on private.season_passes,private.season_pass_milestones to service_role;
grant select,insert on private.season_pass_days,private.season_pass_reward_claims to service_role;
create policy backend_read on private.season_passes for select to service_role using (true);
create policy backend_read on private.season_pass_milestones for select to service_role using (true);
create policy backend_read on private.season_pass_days for select to service_role using (true);
create policy backend_insert on private.season_pass_days for insert to service_role with check (true);
create policy backend_read on private.season_pass_reward_claims for select to service_role using (true);
create policy backend_insert on private.season_pass_reward_claims for insert to service_role with check (true);

alter table public.entitlements drop constraint entitlements_sku_fkey,
  drop constraint entitlements_source_check,
  add column season_claim_id uuid unique,
  add column requires_access_sku text,
  add column season_access_key text not null default '',
  add constraint entitlements_account_sku_key unique (id,owner_id,sku),
  add constraint entitlements_product_fk foreign key (sku) references private.entitlement_products(sku),
  add constraint entitlements_season_claim_fk foreign key (season_claim_id,owner_id,sku,season_access_key)
    references private.season_pass_reward_claims(id,owner_id,reward_sku,access_key),
  add constraint entitlements_source_check check (source in ('paypal','renown','coupon','season-pass')),
  add constraint entitlements_season_origin_check check (
    (source='season-pass')=(season_claim_id is not null)
    and (source='season-pass')=(sku in ('oak-banner','pine-banner','ember-banner','ember-hound'))
    and (requires_access_sku is null or source='season-pass')
    and season_access_key=coalesce(requires_access_sku,'')
    and (left(sku,12)<>'season-pass-' or source='paypal'));
alter table private.season_pass_reward_claims add constraint season_pass_claim_access_fk
  foreign key (qualifying_entitlement_id,owner_id,access_sku) references public.entitlements(id,owner_id,sku);
create index season_pass_claim_access_idx on private.season_pass_reward_claims(qualifying_entitlement_id)
  where qualifying_entitlement_id is not null;
create index entitlements_season_access_history_idx on public.entitlements(owner_id,sku,status) where left(sku,12)='season-pass-';
alter table private.coupons add constraint coupons_legacy_sku_check check (sku in ('supporter-banner','camp-dog','bag-slots'));

alter table public.gladiators drop constraint gladiators_look_banner_check, drop constraint gladiators_look_pet_check,
  add constraint gladiators_look_banner_check check (look_banner in ('none','arena','supporter','oak-banner','pine-banner','ember-banner')),
  add constraint gladiators_look_pet_check check (look_pet in ('camp-dog','ember-hound'));

insert into private.season_passes(title,access_sku) values('Winter pass','season-pass-winter');
insert into private.season_pass_tracks(season_id,track_id)
  select season.id,track.id from private.season_passes season cross join (values ('free'),('cosmetic')) track(id);
insert into private.season_pass_milestones(season_id,track_id,milestone_id,required_days,reward_sku)
  select season.id,reward.track,reward.sku,reward.days,reward.sku from private.season_passes season cross join (values
    ('free','oak-banner',7),('free','pine-banner',21),('cosmetic','ember-banner',7),('cosmetic','ember-hound',21)) reward(track,sku,days);

create function private.season_pass_now() returns timestamptz
language sql volatile security invoker set search_path='' as $$
  select clock_timestamp()
$$;
revoke all on function private.season_pass_now() from public,anon,authenticated,service_role;
grant execute on function private.season_pass_now() to service_role;

create function private.guard_season_pass() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.status<>'draft' then raise exception 'create the Season pass as a draft'; end if;
    return new;
  elsif tg_op='DELETE' then
    if old.status<>'draft' then raise exception 'published Season pass definitions are permanent'; end if;
    return old;
  end if;
  if old.status in ('published','hidden') and ((to_jsonb(old)-'status') is distinct from (to_jsonb(new)-'status')
      or (old.status <> new.status and (old.status<>'published' or new.status<>'hidden' or old.claims_end_at>private.season_pass_now()))) then
    raise exception 'published Season pass definitions are immutable';
  end if;
  if old.status='draft' and new.status<>'draft' then
    if new.status<>'published' or (select count(*) from private.season_pass_milestones milestone where milestone.season_id=old.id)<>4 then
      raise exception 'publish a complete Season pass';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_season_pass() from public,anon,authenticated,service_role;
create trigger guard_season_pass before insert or update or delete on private.season_passes
  for each row execute function private.guard_season_pass();

create function private.guard_season_pass_track() returns trigger
language plpgsql security invoker set search_path='' as $$
declare season_status text;
begin
  if tg_op<>'INSERT' then
    select season.status into season_status from private.season_passes season where season.id=old.season_id for update;
    if season_status<>'draft' then raise exception 'published Season pass tracks and milestones are immutable'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  select season.status into season_status from private.season_passes season where season.id=new.season_id for update;
  if season_status<>'draft' then raise exception 'published Season pass tracks and milestones are immutable'; end if;
  return new;
end $$;
revoke all on function private.guard_season_pass_track() from public,anon,authenticated,service_role;
create trigger guard_season_pass_track before insert or update or delete on private.season_pass_tracks
  for each row execute function private.guard_season_pass_track();
create trigger guard_season_pass_milestone before insert or update or delete on private.season_pass_milestones
  for each row execute function private.guard_season_pass_track();

create function private.owns_payment_look(owner uuid, look_sku text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.entitlements entitlement where entitlement.owner_id=$1 and entitlement.sku=$2
    and entitlement.status='active' and (entitlement.requires_access_sku is null or exists(
      select 1 from public.entitlements active_access where active_access.owner_id=$1
        and active_access.sku=entitlement.requires_access_sku and active_access.status='active')))
$$;
revoke all on function private.owns_payment_look(uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.owns_payment_look(uuid,text) to service_role;

-- Clear selections as part of the access revocation. Repurchase restores ownership and leaves the player to reselect a look.
create function private.clear_unowned_season_looks(owner uuid) returns void
language sql volatile security invoker set search_path='' as $$
  with current_choice as (
    select gladiator.id,
      gladiator.look_banner in ('oak-banner','pine-banner','ember-banner')
        and not private.owns_payment_look($1,gladiator.look_banner) as clear_banner,
      gladiator.look_pet='ember-hound' and not private.owns_payment_look($1,gladiator.look_pet) as clear_pet
    from public.gladiators gladiator where gladiator.owner_id=$1
  ) update public.gladiators gladiator
    set look_banner=case when current_choice.clear_banner then 'none' else gladiator.look_banner end,
      look_pet=case when current_choice.clear_pet then null else gladiator.look_pet end
    from current_choice where gladiator.id=current_choice.id and (current_choice.clear_banner or current_choice.clear_pet)
$$;
revoke all on function private.clear_unowned_season_looks(uuid) from public,anon,authenticated,service_role;
grant execute on function private.clear_unowned_season_looks(uuid) to service_role;

-- Restrict the legacy catalog read without changing its column grants. SQL36 may temporarily restate this policy in historical tests.
-- BEGIN SQL40 RESTATEMENTS
drop policy player_read on public.paid_catalog;
create policy player_read on public.paid_catalog for select to authenticated using (sku in ('supporter-banner','camp-dog','bag-slots'));

create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','buy-back','buy-bag-slots','buy-listing','buy-shop','cancel-build',
    'cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing',
    'cancel-spar-invite','change-appearance','claim-daily-reward','claim-season-day','claim-season-reward','create-character','create-dungeon-party',
    'create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','queue-build','redeem-coupon','remove-friend',
    'respond-to-friend-request','respond-to-spar-invite','salvage-item','sell-item','send-feedback',
    'send-friend-request','send-spar-invite','set-looks','set-tournament-opt-in','unblock-player','wear-title']::text[]
$$;

-- SQL36 latest payment, owner read and Looks definitions.
create or replace function public.reserve_payment_order(actor_id uuid, sku text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c public.paid_catalog%rowtype; s public.payment_settings%rowtype; o public.payment_orders%rowtype; now_ms bigint;
  answer uuid; new_id uuid; seasonal boolean;
begin
  if reserve_payment_order.actor_id is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(reserve_payment_order.actor_id::text,0));
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if not exists (select 1 from public.gladiators g where g.owner_id=reserve_payment_order.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  select * into c from public.paid_catalog k where k.sku=reserve_payment_order.sku;
  if not found then return jsonb_build_object('ok',false,'code','invalid'); end if;
  seasonal:=left(c.sku,12)='season-pass-';
  select * into s from public.payment_settings x where x.singleton;
  if not found or not s.checkout_enabled then return jsonb_build_object('ok',false,'code','paused'); end if;
  -- Prefer the existing uncertain capture. Unpaid seasonal orders may be replaced when their price changes.
  -- If a superseded provider order completed later, return its review before exposing a replacement approval.
  select * into o from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
    and x.status in ('created','open','capturing','pending') for update;
  if found then
    if o.status in ('created','open') and (now_ms - o.created_at_ms > 10800000 or o.environment <> s.environment
        or (seasonal and (o.amount_minor,o.currency) is distinct from (c.amount_minor,c.currency))) then
      update public.payment_orders x set status='cancelled', updated_at_ms=greatest(x.updated_at_ms,now_ms),
        closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    else
      answer := o.id;
    end if;
  end if;
  -- A payment of this SKU held for review in this environment: answered instead of a second, payable order.
  if answer is null or (seasonal and o.status in ('created','open')) then
    select coalesce((select x.id from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
      and x.status='review' and x.environment=s.environment order by x.created_at_ms desc, x.id desc limit 1),answer) into answer;
  end if;
  if answer is null then
    if seasonal and not exists(select 1 from private.season_passes season
        cross join (select private.season_pass_now() as at_time) sample
        where season.access_sku=c.sku and season.status='published' and sample.at_time>=season.starts_at and sample.at_time<season.sales_end_at) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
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
      'approvalUrl',case when not seasonal or x.status='open' then p.approval_url end,'createKey',p.create_key))
    from public.payment_orders x left join private.payment_provider_orders p on p.order_id=x.id where x.id=answer);
end $$;

-- PayPal creation happens outside the account lock. Recheck the price before attaching an approval a buyer can follow.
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
  if left(o.sku,12)='season-pass-' and (o.status='cancelled' or (o.status in ('created','open') and (
    not exists(select 1 from public.paid_catalog catalog_row where catalog_row.sku=o.sku
      and catalog_row.amount_minor=o.amount_minor and catalog_row.currency=o.currency)
    or exists(select 1 from public.payment_orders related_order where related_order.owner_id=account
      and related_order.sku=o.sku and related_order.environment=o.environment and related_order.status='review')))) then
    -- Retain the verified provider identity for reconciliation without returning its approval URL.
    if p.provider_order_id is null then
      update private.payment_provider_orders x set provider_order_id=attach_payment_order.provider_order_id where x.order_id=o.id;
    end if;
    if o.status<>'cancelled' then
      now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
      update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
        closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    end if;
    return jsonb_build_object('ok',false,'code','conflict');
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

create or replace function public.begin_payment_capture(order_id uuid, actor_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid; o public.payment_orders%rowtype; p private.payment_provider_orders%rowtype; now_ms bigint; seasonal boolean; guard_end timestamptz;
begin
  select x.owner_id into account from public.payment_orders x where x.id=begin_payment_capture.order_id;
  if not found or (begin_payment_capture.actor_id is not null and account <> begin_payment_capture.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=begin_payment_capture.order_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  seasonal:=left(o.sku,12)='season-pass-';
  if o.environment is distinct from (select s.environment from public.payment_settings s where s.singleton)
    or (o.status <> 'open' and not (seasonal and o.status='capturing' and begin_payment_capture.actor_id is null)) then
    return jsonb_build_object('status',o.status);
  end if;
  -- A coupon can grant while capture is in progress. If PayPal reopens the order, check ownership again before another capture.
  -- bag_slots_committed counts capturing and pending orders, so this open order is not included.
  if o.status='open' and ((case when o.sku='bag-slots' then private.bag_slots_committed(account)>=(
      select catalog.max_per_account from public.paid_catalog catalog where catalog.sku=o.sku)
    else exists(select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.status='active') end)
    or (seasonal and (
      not exists(select 1 from public.paid_catalog catalog_row where catalog_row.sku=o.sku
        and catalog_row.amount_minor=o.amount_minor and catalog_row.currency=o.currency)
      or exists(select 1 from public.payment_orders related_order where related_order.owner_id=account
        and related_order.sku=o.sku and related_order.environment=o.environment and related_order.status='review')))) then
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
      closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    return jsonb_build_object('status','cancelled');
  end if;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  if p.provider_order_id is null then raise exception 'payable order % has no provider order', o.id; end if;
  if seasonal then
    select season.claims_end_at into guard_end from private.season_passes season where season.access_sku=o.sku and season.status<>'draft';
    if guard_end is null or private.season_pass_now()>=guard_end then
      if o.status='open' then
        now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
        return jsonb_build_object('status','cancelled');
      end if;
      return jsonb_build_object('status',o.status);
    end if;
    if o.status='capturing' then
      return jsonb_build_object('status','capturing','providerOrderId',p.provider_order_id,'captureKey',p.capture_key,
        'amountMinor',o.amount_minor,'currency',o.currency);
    end if;
  end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.payment_orders x set status='capturing', updated_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
  return jsonb_build_object('providerOrderId',p.provider_order_id,'captureKey',p.capture_key,'amountMinor',o.amount_minor,
    'currency',o.currency);
end $$;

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
      elsif (left(o.sku,12)='season-pass-' and not exists(select 1 from private.season_passes season
          where season.access_sku=o.sku and season.status<>'draft' and private.season_pass_now()<season.claims_end_at))
        or o.status in ('cancelled','failed') or granted or (select count(*) from public.entitlements e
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
      elsif left(revoked_sku,12)='season-pass-' then
        perform private.clear_unowned_season_looks(account);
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
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where e.sku in
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound')
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;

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
    or banner is null or banner not in ('none','arena','supporter','oak-banner','pine-banner','ember-banner')
    or pet is null or pet not in ('none','camp-dog','ember-hound') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if (banner='arena' and not exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner'))
    or (banner not in ('none','arena') and not private.owns_payment_look(actor_id,case banner when 'supporter' then 'supporter-banner' else banner end))
    or (pet<>'none' and not private.owns_payment_look(actor_id,pet)) then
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

drop trigger if exists project_changed_character on public.entitlements;
create constraint trigger project_changed_character after insert or update on public.entitlements
  deferrable initially deferred for each row when (new.sku<>'bag-slots') execute function private.project_changed_character();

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
        when g.look_banner in ('supporter','oak-banner','pine-banner','ember-banner') and private.owns_payment_look(g.owner_id,
          case g.look_banner when 'supporter' then 'supporter-banner' else g.look_banner end) then g.look_banner end,
      'pet',case when g.look_pet in ('camp-dog','ember-hound') and private.owns_payment_look(g.owner_id,g.look_pet) then g.look_pet end),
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
  elsif left(revoked_sku,12)='season-pass-' or revoked_sku in ('oak-banner','pine-banner','ember-banner','ember-hound') then
    perform private.clear_unowned_season_looks(account);
  end if;
end $$;
-- A provider-uncertain capturing order remains observable after grace, without taking an unfinished slot every ten minutes.
create or replace function public.payment_orders_due(batch integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  pass_at_time timestamptz:=private.season_pass_now();
  row_limit integer:=greatest(0,least(coalesce(batch,0),20));
begin
  return (with current_settings as materialized (
      select s.environment from public.payment_settings s where s.singleton
    ), closed_pass_skus as materialized (
      select season.access_sku from private.season_passes season where season.status<>'draft' and season.claims_end_at<=pass_at_time
    ), sweep as materialized (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings)
        and ((o.status in ('paid','review') and p.capture_id is not null)
          or (o.status='capturing' and o.sku in (select access_sku from closed_pass_skus)))
        and o.updated_at_ms>now_ms-15552000000 and coalesce(p.checked_at_ms,o.updated_at_ms)<=now_ms-86400000
      order by due_at_ms,o.id
      limit least(10,greatest(1,row_limit/2),row_limit)
    ), unfinished as (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings) and o.status in ('created','open','capturing','pending')
        and not (o.status='capturing' and o.sku in (select access_sku from closed_pass_skus))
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

-- END SQL40 RESTATEMENTS

-- One read snapshot. The Edge verifies the owner, and sends null for a visitor. Only sanitized metadata leaves either path.
create function public.season_pass_state(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare season private.season_passes%rowtype; at_time timestamptz:=private.season_pass_now();
  today date; phase text; day_count integer:=0; remaining integer:=0; claimed_today boolean:=false;
  access text; available boolean; catalog public.paid_catalog%rowtype; ready_character boolean;
  reward_metadata jsonb; owner_rewards jsonb; progress jsonb;
begin
  today:=(at_time at time zone 'UTC')::date;
  select candidate.* into season from private.season_passes candidate
    where candidate.status in ('published','hidden') and candidate.starts_at<=at_time order by candidate.starts_at desc limit 1;
  if not found or season.status='hidden' then
    return jsonb_build_object('season',null,'progress',null,'phase','empty','checkoutOpen',false,'remainingDays',0,'utcDay',today);
  end if;
  select catalog_row.* into strict catalog from public.paid_catalog catalog_row where catalog_row.sku=season.access_sku;
  phase:=case when at_time<season.sales_end_at then 'sale' when at_time<season.ends_at then 'active'
    when at_time<season.claims_end_at then 'grace' else 'archived' end;
  available:=phase='sale' and coalesce((select settings.checkout_enabled from public.payment_settings settings where settings.singleton),false);
  if phase in ('sale','active') then remaining:=(season.ends_at at time zone 'UTC')::date-today; end if;
  if actor_id is not null then
    select count(*)::integer,coalesce(bool_or(day_row.utc_day=today),false) into day_count,claimed_today
      from private.season_pass_days day_row where day_row.owner_id=actor_id and day_row.season_id=season.id;
    if claimed_today and remaining>0 then remaining:=remaining-1; end if;
    select coalesce((select entitlement.status from public.entitlements entitlement
      where entitlement.owner_id=actor_id and entitlement.sku=season.access_sku and left(entitlement.sku,12)='season-pass-'
      order by (entitlement.status='active') desc limit 1),'none') into access;
    ready_character:=exists(select 1 from public.gladiators gladiator where gladiator.owner_id=actor_id);
  end if;
  with rewards as (
    select milestone.track_id, milestone.required_days,
      jsonb_build_object('track',milestone.track_id,'milestoneId',milestone.milestone_id,
        'requiredDays',milestone.required_days,'sku',milestone.reward_sku) as metadata,
      access='active' or milestone.track_id='free' as track_owned,
      claim.id is not null as has_claim,
      entitlement.status='active' as active_reward
    from private.season_pass_milestones milestone
    left join private.season_pass_reward_claims claim on claim.owner_id=actor_id and claim.season_id=milestone.season_id
      and claim.track_id=milestone.track_id and claim.milestone_id=milestone.milestone_id
    left join public.entitlements entitlement on entitlement.season_claim_id=claim.id
    where milestone.season_id=season.id
  ) select jsonb_agg(metadata order by track_id='cosmetic',required_days),
    jsonb_agg(metadata||jsonb_build_object('claimed',coalesce(active_reward and track_owned,false),
      'claimable',coalesce(ready_character and phase in ('sale','active','grace') and track_owned and not has_claim
        and day_count>=required_days,false)) order by track_id='cosmetic',required_days)
    into reward_metadata,owner_rewards from rewards;
  if actor_id is not null then
    progress:=jsonb_build_object('claimedDays',day_count,'claimedToday',claimed_today,'access',access,'rewards',owner_rewards,
      'dayClaimable',ready_character and phase in ('sale','active') and not claimed_today);
  end if;
  return jsonb_build_object('season',jsonb_build_object('id',season.id,'title',season.title,'sku',season.access_sku,
    'startsAt',to_char(season.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'salesEndAt',to_char(season.sales_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt',to_char(season.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'claimsEndAt',to_char(season.claims_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'amountMinor',catalog.amount_minor,'currency',catalog.currency,'rewards',reward_metadata),
    'progress',progress,'phase',phase,'checkoutOpen',available,'remainingDays',remaining,'utcDay',today);
end $$;
revoke all on function public.season_pass_state(uuid) from public,anon,authenticated,service_role;
grant execute on function public.season_pass_state(uuid) to service_role;

create function public.season_pass_command(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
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
      or command->>'milestoneId' collate "C" !~ '^[a-z0-9-]{1,64}$')) then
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
    insert into public.entitlements(owner_id,sku,slot,source,season_claim_id,requires_access_sku,season_access_key,granted_at_ms)
      values(actor_id,milestone.reward_sku,1,'season-pass',claim_id,required_access,coalesce(required_access,''),
        floor(extract(epoch from at_time)*1000)::bigint);
  end if;
  return result;
end $$;
revoke all on function public.season_pass_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.season_pass_command(uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
