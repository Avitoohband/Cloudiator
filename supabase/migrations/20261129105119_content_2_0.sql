SET local check_function_bodies = off;

-- supabase/sql/40-season-pass.sql
create table private.entitlement_products (
  sku text primary key,
  product_type text not null,
  constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku='skin:copper-lantern'
    else false end)
);

insert into private.entitlement_products(sku,product_type) values
  ('supporter-banner','existing-paid'),('camp-dog','existing-paid'),('bag-slots','existing-paid'),
  ('season-pass-winter','season-pass'),('oak-banner','season-reward'),('pine-banner','season-reward'),
  ('ember-banner','season-reward'),('ember-hound','season-reward');

alter table private.entitlement_products enable row level security;

revoke all on private.entitlement_products from public,anon,authenticated,service_role;

alter table public.paid_catalog drop constraint paid_catalog_sku_check,
  add constraint paid_catalog_entitlement_product_fk foreign key (sku) references private.entitlement_products(sku),
  add constraint paid_catalog_product_check check (sku in ('supporter-banner','camp-dog','bag-slots')
    or ((left(sku,12)='season-pass-' or starts_with(sku,'skin:')) and max_per_account=1 and renown_price is null));

insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort)
  values('season-pass-winter',499,'USD',null,1,4);

create table private.season_passes (
  id uuid primary key default gen_random_uuid(),
  title text not null constraint season_passes_title_check check (title='Winter pass'),
  version smallint not null default 1 constraint season_passes_version_check check (version>0),
  status text not null default 'draft' constraint season_passes_status_check check (status in ('draft','published','hidden')),
  access_sku text not null unique references public.paid_catalog(sku) constraint season_passes_access_sku_check check (left(access_sku,12)='season-pass-'),
  starts_at timestamptz,
  sales_end_at timestamptz,
  ends_at timestamptz,
  claims_end_at timestamptz,
  unique (id,access_sku),
  constraint season_passes_check check ((status='draft' and starts_at is null and sales_end_at is null and ends_at is null and claims_end_at is null)
    or (starts_at is not null and sales_end_at is not null and ends_at is not null and claims_end_at is not null
      and isfinite(starts_at) and starts_at=date_trunc('day',starts_at,'UTC')
      and ends_at=starts_at+interval '672 hours' and sales_end_at=ends_at-interval '48 hours'
      and claims_end_at=ends_at+interval '168 hours')),
  exclude using gist (tstzrange(starts_at,claims_end_at,'[)') with &&) where (status in ('published','hidden'))
);

create index season_passes_started_idx on private.season_passes (starts_at desc) where status in ('published','hidden');

create table private.season_pass_tracks (
  season_id uuid not null references private.season_passes(id),
  track_id text not null constraint season_pass_tracks_track_id_check check (track_id in ('free','cosmetic')),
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
  constraint season_pass_milestones_check check (milestone_id=reward_sku and (track_id,required_days,reward_sku) in
    (('free',7,'oak-banner'),('free',21,'pine-banner'),('cosmetic',7,'ember-banner'),('cosmetic',21,'ember-hound')))
);

create table private.season_pass_days (
  owner_id uuid not null references auth.users(id),
  season_id uuid not null references private.season_passes(id),
  utc_day date not null,
  claimed_at timestamptz not null,
  receipt_id uuid not null unique references public.operation_receipts(receipt_id),
  primary key (owner_id,season_id,utc_day),
  constraint season_pass_days_check check (utc_day=(claimed_at at time zone 'UTC')::date)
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
  constraint season_pass_reward_claims_check check ((track_id='cosmetic')=(access_sku is not null) and (track_id='cosmetic')=(qualifying_entitlement_id is not null))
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

drop policy player_read on public.paid_catalog;

create policy player_read on public.paid_catalog for select to authenticated using (sku in ('supporter-banner','camp-dog','bag-slots'));

create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;

create or replace function public.reserve_payment_order(actor_id uuid, sku text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c public.paid_catalog%rowtype; s public.payment_settings%rowtype; o public.payment_orders%rowtype; now_ms bigint;
  answer uuid; new_id uuid; seasonal boolean; timed_skin boolean; existing_order boolean;
  sale_event_id text; sale_at timestamptz; refusal text;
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
  timed_skin:=private.is_event_skin_sku(c.sku);
  select * into s from public.payment_settings x where x.singleton;
  if not found or (not timed_skin and not s.checkout_enabled) then return jsonb_build_object('ok',false,'code','paused'); end if;
  -- Prefer the existing uncertain capture. Unpaid seasonal orders may be replaced when their price changes.
  -- If a superseded provider order completed later, return its review before exposing a replacement approval.
  select * into o from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
    and x.status in ('created','open','capturing','pending') for update;
  existing_order:=found;
  if timed_skin then
    if existing_order then
      perform 1 from private.payment_provider_orders x where x.order_id=o.id for update;
    end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
    sale_at:=private.cosmetic_event_now();
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    select * into s from public.payment_settings x where x.singleton;
    select offer.event_id into sale_event_id from private.cosmetic_event_offers offer where offer.sku=c.sku;
    refusal:=private.event_sale_refusal(sale_event_id,sale_at);
    if refusal<>'allowed' then
      if refusal='expired' and existing_order and o.status in ('created','open') then
        update private.payment_provider_orders provider set event_expired=true where provider.order_id=o.id;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
      end if;
      return jsonb_build_object('ok',false,'code',refusal);
    end if;
  end if;
  if existing_order then
    if o.status in ('created','open') and (now_ms - o.created_at_ms > 10800000 or o.environment <> s.environment
        or ((seasonal or timed_skin) and (o.amount_minor,o.currency) is distinct from (c.amount_minor,c.currency))) then
      update public.payment_orders x set status='cancelled', updated_at_ms=greatest(x.updated_at_ms,now_ms),
        closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    else
      answer := o.id;
    end if;
  end if;
  -- A payment of this SKU held for review in this environment: answered instead of a second, payable order.
  if answer is null or ((seasonal or timed_skin) and o.status in ('created','open')) then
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
    insert into private.payment_provider_orders(order_id,environment,create_key,capture_key,cosmetic_event_id)
      values(new_id,s.environment,gen_random_uuid(),gen_random_uuid(),sale_event_id);
    answer := new_id;
  end if;
  return (select jsonb_build_object('ok',true,'order',jsonb_build_object('id',x.id,'sku',x.sku,'amountMinor',x.amount_minor,
      'currency',x.currency,'environment',x.environment,'status',x.status,'providerOrderId',p.provider_order_id,
      'approvalUrl',case when not (seasonal or timed_skin) or x.status='open' then p.approval_url end,'createKey',p.create_key))
    from public.payment_orders x left join private.payment_provider_orders p on p.order_id=x.id where x.id=answer);
end $$;

create or replace function public.attach_payment_order(order_id uuid, provider_order_id text, approval_url text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid; o public.payment_orders%rowtype; p private.payment_provider_orders%rowtype; now_ms bigint;
  timed_skin boolean; sale_at timestamptz; refusal text;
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
  timed_skin:=private.is_event_skin_sku(o.sku);
  if timed_skin then
    perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
    sale_at:=private.cosmetic_event_now();
    refusal:=private.event_sale_refusal(p.cosmetic_event_id,sale_at);
    if o.environment is distinct from (select settings.environment from public.payment_settings settings where settings.singleton) then
      refusal:='conflict';
    end if;
    if p.provider_order_id is not null and p.provider_order_id<>attach_payment_order.provider_order_id then
      return jsonb_build_object('ok',false,'code','conflict');
    end if;
    if refusal='allowed' and (not exists(select 1 from public.paid_catalog catalog_row where catalog_row.sku=o.sku
        and catalog_row.amount_minor=o.amount_minor and catalog_row.currency=o.currency)
      or exists(select 1 from public.payment_orders related_order where related_order.owner_id=account
        and related_order.sku=o.sku and related_order.environment=o.environment and related_order.status='review')) then
      refusal:='conflict';
    end if;
    if o.status='cancelled' or (o.status in ('created','open') and refusal<>'allowed') then
      -- Keep the verified provider identity for status checks, even when the
      -- sale closes between reservation and the provider's create response.
      if p.provider_order_id is null then
        update private.payment_provider_orders x set provider_order_id=attach_payment_order.provider_order_id where x.order_id=o.id;
      end if;
      if o.status in ('created','open') and refusal in ('expired','conflict') then
        if refusal='expired' then
          update private.payment_provider_orders x set event_expired=true where x.order_id=o.id;
        end if;
        now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
      end if;
      return jsonb_build_object('ok',false,'code',case when p.event_expired then 'expired'
        when refusal='allowed' then 'conflict' else refusal end);
    end if;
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
  if o.status <> 'created' or (p.provider_order_id is not null and not timed_skin) then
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
  timed_skin boolean; sale_at timestamptz; refusal text;
begin
  select x.owner_id into account from public.payment_orders x where x.id=begin_payment_capture.order_id;
  if not found or (begin_payment_capture.actor_id is not null and account <> begin_payment_capture.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=begin_payment_capture.order_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  seasonal:=left(o.sku,12)='season-pass-';
  timed_skin:=private.is_event_skin_sku(o.sku);
  if o.environment is distinct from (select s.environment from public.payment_settings s where s.singleton)
    or (o.status <> 'open' and not ((seasonal or timed_skin) and o.status='capturing' and begin_payment_capture.actor_id is null)) then
    return jsonb_build_object('status',o.status);
  end if;
  -- A coupon can grant while capture is in progress. If PayPal reopens the order, check ownership again before another capture.
  -- bag_slots_committed counts capturing and pending orders, so this open order is not included.
  if o.status='open' and ((case when o.sku='bag-slots' then private.bag_slots_committed(account)>=(
      select catalog.max_per_account from public.paid_catalog catalog where catalog.sku=o.sku)
    else exists(select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.status='active') end)
    or ((seasonal or timed_skin) and (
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
  if timed_skin then
    perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
    sale_at:=private.cosmetic_event_now();
    refusal:=private.event_sale_refusal(p.cosmetic_event_id,sale_at);
    if refusal<>'allowed' then
      if o.status='capturing' then return jsonb_build_object('status','capturing'); end if;
      if refusal='expired' then
        now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        update private.payment_provider_orders x set event_expired=true where x.order_id=o.id;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
        return jsonb_build_object('status','cancelled');
      end if;
      return jsonb_build_object('ok',false,'code',refusal);
    end if;
    if o.status='capturing' and p.event_capture_authorized_at_ms is null then
      return jsonb_build_object('status','capturing');
    end if;
    if p.event_capture_authorized_at_ms is null then
      update private.payment_provider_orders x
        set event_capture_authorized_at_ms=floor(extract(epoch from sale_at)*1000)::bigint where x.order_id=o.id;
    end if;
    if o.status='capturing' then
      return jsonb_build_object('status','capturing','providerOrderId',p.provider_order_id,'captureKey',p.capture_key,
        'amountMinor',o.amount_minor,'currency',o.currency);
    end if;
  end if;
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

create or replace function public.set_looks(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  banner text; pet text; skin text; looks jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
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
  if c-array['banner','pet','skin','kind','operationId'] <> '{}'::jsonb or not (c ?| array['banner','pet','skin'])
    or c->>'kind' is distinct from 'set-looks' or c->>'operationId' is distinct from operation_id::text
    or (c ? 'banner' and (jsonb_typeof(c->'banner') <> 'string'
      or c->>'banner' not in ('none','arena','supporter','oak-banner','pine-banner','ember-banner')))
    or (c ? 'pet' and (jsonb_typeof(c->'pet') <> 'string' or c->>'pet' not in ('none','camp-dog','ember-hound')))
    or (c ? 'skin' and (jsonb_typeof(c->'skin') not in ('null','string')
      or c->>'skin' not in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern'))) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  banner:=case when c ? 'banner' then c->>'banner' else g.look_banner end;
  pet:=case when c ? 'pet' then nullif(c->>'pet','none') else g.look_pet end;
  skin:=case when c ? 'skin' then c->>'skin' else g.look_skin end;
  if (c ? 'banner' and banner='arena' and not exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner'))
    or (c ? 'banner' and banner not in ('none','arena')
      and not private.owns_payment_look(actor_id,case banner when 'supporter' then 'supporter-banner' else banner end))
    or (c ? 'pet' and pet is not null and not private.owns_payment_look(actor_id,pet)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if c ? 'skin' and skin is not null and not private.owns_payment_look(actor_id,'skin:'||skin) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  looks:=jsonb_build_object('banner',coalesce(banner,'none'),'pet',coalesce(pet,'none'));
  if c ? 'skin' then looks:=looks||jsonb_build_object('skin',skin); end if;
  if (g.look_banner,g.look_pet,g.look_skin) is not distinct from (banner,pet,skin) then
    return jsonb_build_object('ok',true,'value',looks);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set look_banner=banner,look_pet=pet,look_skin=skin,
    look_skin_refund=case when g.look_skin is not distinct from skin then g.look_skin_refund end
    where id=g.id;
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
      when 'heavy-boots' then 'feet-heavy' else case when i.item->>'catalogVersion'='v2' then split_part(i.item->>'catalogId',':',1) end end as silhouette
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
      'pet',case when g.look_pet in ('camp-dog','ember-hound') and private.owns_payment_look(g.owner_id,g.look_pet) then g.look_pet end,
      'skin',case when g.look_skin is not null and private.owns_payment_look(g.owner_id,'skin:'||g.look_skin) then g.look_skin end),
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

create or replace function public.payment_orders_due(batch integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  pass_at_time timestamptz:=private.season_pass_now();
  event_at_time timestamptz:=private.cosmetic_event_now();
  row_limit integer:=greatest(0,least(coalesce(batch,0),20));
begin
  return (with current_settings as materialized (
      select s.environment from public.payment_settings s where s.singleton
    ), closed_pass_skus as materialized (
      select season.access_sku from private.season_passes season where season.status<>'draft' and season.claims_end_at<=pass_at_time
    ), closed_event_ids as materialized (
      select sale.id from private.cosmetic_events sale where sale.status<>'draft' and sale.ends_at<=event_at_time
    ), sweep as materialized (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings)
        and ((o.status in ('paid','review') and p.capture_id is not null)
          or (o.status='capturing' and (o.sku in (select access_sku from closed_pass_skus)
            or p.cosmetic_event_id in (select id from closed_event_ids)))
          or (o.status in ('cancelled','failed') and p.cosmetic_event_id is not null and p.provider_order_id is not null))
        and o.updated_at_ms>now_ms-15552000000 and coalesce(p.checked_at_ms,o.updated_at_ms)<=now_ms-86400000
      order by due_at_ms,o.id
      limit least(10,greatest(1,row_limit/2),row_limit)
    ), unfinished as (
      select o.id, coalesce(p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings) and o.status in ('created','open','capturing','pending')
        and not (o.status='capturing' and (o.sku in (select access_sku from closed_pass_skus)
          or (p.cosmetic_event_id is not null and p.cosmetic_event_id in (select id from closed_event_ids))))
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

-- supabase/sql/41-skins.sql
insert into private.entitlement_products(sku,product_type) values
  ('skin:ashroad-ronin','skin'),('skin:threadstep-ninja','skin'),('skin:bellgrove-guardian','skin')
  on conflict (sku) do nothing;

insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort) values
  ('skin:ashroad-ronin',299,'USD',null,1,20),
  ('skin:threadstep-ninja',299,'USD',null,1,21),
  ('skin:bellgrove-guardian',299,'USD',null,1,22)
  on conflict (sku) do nothing;

alter table public.entitlements drop constraint if exists entitlements_skin_source_check;

alter table public.entitlements add constraint entitlements_skin_source_check
  check (not starts_with(sku,'skin:') or source='paypal');

alter table public.gladiators add column if not exists look_skin text;
alter table public.gladiators drop constraint if exists gladiators_look_skin_check,
  add constraint gladiators_look_skin_check check (look_skin in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian'));

alter table public.gladiators add column if not exists look_skin_refund text;
alter table public.gladiators drop constraint if exists gladiators_look_skin_refund_check,
  add constraint gladiators_look_skin_refund_check check (look_skin_refund is null or
    (look_skin_refund in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian') and look_skin is null));

create or replace function public.supporter_shop_v2(actor_id uuid) returns jsonb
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

revoke all on function public.supporter_shop_v2(uuid) from public,anon,authenticated,service_role;

grant execute on function public.supporter_shop_v2(uuid) to service_role;

create or replace function private.clear_revoked_skin() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.gladiators g set
    look_skin=null,
    look_skin_refund=case when new.revoke_reason='refund' then g.look_skin end
    where g.owner_id=new.owner_id and 'skin:'||g.look_skin=new.sku
      and not exists(select 1 from public.entitlements e
        where e.owner_id=new.owner_id and e.sku=new.sku and e.status='active');
  return null;
end $$;

revoke all on function private.clear_revoked_skin() from public,anon,authenticated,service_role;

drop trigger if exists clear_revoked_skin on public.entitlements;

create trigger clear_revoked_skin after update of status on public.entitlements
  for each row when (old.status='active' and new.status='revoked' and starts_with(new.sku,'skin:'))
  execute function private.clear_revoked_skin();

drop policy if exists owner_read on public.payment_orders;

create policy owner_read on public.payment_orders for select to authenticated
  using (owner_id=(select auth.uid()) and sku in ('supporter-banner','camp-dog','bag-slots'));

revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;

revoke all on function private.project_character(uuid) from public,anon,authenticated,service_role;

grant execute on function private.project_character(uuid) to service_role;

notify pgrst,'reload schema';

-- supabase/sql/42-pve30.sql
insert into private.rules_versions(version,active) values ('v4',false) on conflict (version) do nothing;

create or replace function private.pve30_expedition_level(destination text,rules text) returns integer
language sql immutable security invoker set search_path='' as $$
  select case destination when 'woodland' then 1 when 'outpost' then 5 when 'mountain' then 10
    else case when rules='v4' then case destination when 'slatewater-ford' then 15 when 'cinderstep-pass' then 20
      when 'stormglass-ridge' then 25 when 'sunbreak-summit' then 30 end end end
$$;

create or replace function private.pve30_dungeon_level(destination text,rules text) returns integer
language sql immutable security invoker set search_path='' as $$
  select case destination when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12
    else case when rules='v4' then case destination when 'siltgate-cistern' then 17 when 'ashvault-foundry' then 22
      when 'skychain-bastion' then 27 end end end
$$;

create or replace function private.pve30_training_allowance(level bigint) returns bigint
language sql immutable strict security invoker set search_path='' as $$
  select case when level>=30 then 140 else 10+4*level end
$$;

create or replace function private.pve30_allocation_valid(allocation jsonb,earned bigint) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare attrs text[]:=array['strength','agility','vitality','endurance','precision']; k text; total numeric:=0;
begin
  if jsonb_typeof(allocation) is distinct from 'object' or not allocation ?& attrs
    or earned is null or earned not between 10 and 140 then return false; end if;
  if (select count(*) from jsonb_object_keys(allocation))<>5 then return false; end if;
  foreach k in array attrs loop
    if not private.safe_integer(allocation->k) then return false; end if;
    total:=total+(allocation->>k)::numeric;
  end loop;
  return total<=earned;
end $$;

create or replace function private.pve30_arena_allocations(allocation jsonb) returns jsonb
language sql immutable strict security invoker set search_path='' as $$
  with weights as (
    select k,ord,(allocation->>k)::numeric::bigint as points
    from unnest(array['strength','vitality','precision']) with ordinality as keys(k,ord)
  ), total as (
    select sum(value::text::numeric)::bigint as spent from jsonb_each(allocation)
  ), ranked as (
    select k,points*130/spent as whole,
      row_number() over(order by points*130%spent desc,ord) as rank,
      sum(points*130) over()/spent-sum(points*130/spent) over() as leftover
    from weights cross join total where spent>130
  )
  select allocation||coalesce((select jsonb_object_agg(k,whole+case when rank<=floor(leftover) then 1 else 0 end) from ranked),'{}'::jsonb)
$$;

create or replace function private.pve30_arena_attributes(input jsonb) returns jsonb
language sql immutable strict security invoker set search_path='' as $$
  with build as (
    select private.pve30_arena_allocations(input->'build'->'allocations') as allocation,input->'build'->>'classId' as class
  ), attributes as (
    select a.key,
      5+a.value::numeric+coalesce((select sum(round((item->'stats'->'attributes'->>a.key)::numeric,2))
        from jsonb_array_elements(input->'items') item where item->>'catalogVersion'<>'v2'),0) as amount,
      case when build.class='berserker' and a.key='strength' then 1.10
        when build.class='guardian' and a.key in ('vitality','endurance') then 1.05
        when build.class='duelist' and a.key in ('agility','precision') then 1.05 else 1 end as multiplier
    from build cross join lateral jsonb_each_text(build.allocation) a
  )
  select jsonb_object_agg(key,round(amount*multiplier,2)) from attributes
$$;

create or replace function private.pve30_index_league(level bigint,earned bigint,peak numeric) returns text
language sql immutable strict security invoker set search_path='' as $$
  select case when i>=108 then 'champion' when i>=100 then 'diamond' when i>=80 then 'platinum'
    when i>=60 then 'gold' when i>=25 then 'silver' else 'bronze' end
  from (select 2*level+div(earned,5)+floor(peak/10) as i) score
$$;

create or replace function private.pve30_apply_xp(level bigint,xp bigint,award bigint) returns jsonb
language plpgsql stable strict security invoker set search_path='' as $$
declare current_level bigint:=level; progress numeric:=xp::numeric+award;
begin
  if level not between 1 and 30 or xp<0 or award<0 then raise exception 'invalid progression'; end if;
  while current_level<30 and progress>=100*current_level loop
    progress:=progress-100*current_level;
    current_level:=current_level+1;
  end loop;
  return jsonb_build_object('level',current_level,'xp',case when current_level=30 then 0 else progress end);
end $$;

create or replace function private.pve30_week_start(slot_index bigint) returns bigint
language sql immutable strict security invoker set search_path='' as $$
  -- UNIX Thursday is three days after Monday. Both day and week boundaries are also slot boundaries.
  select (floor((slot_index*4800000::numeric+259200000)/604800000)*604800000-259200000)::bigint
$$;

create or replace function private.pve30_item_templates()
returns table(template text,tier integer,slot text,damage numeric,interval_ms integer,weight integer,armor numeric)
language sql immutable security invoker set search_path='' as $$
  values
    ('slatewater-axe',15,'weapon',20::numeric,1400,6,0),('reedstring-bow',15,'weapon',20,1100,3,0),
    ('ford-buckler',15,'offHand',0,0,5,6.5),('silt-hood',15,'head',0,0,1,4),
    ('ford-coat',15,'body',0,0,5,8),('reedwalk-boots',15,'feet',0,0,2,3),
    ('siltgate-blade',17,'weapon',18,1000,4,0),('canal-pike',17,'weapon',27,1200,6,0),
    ('sluice-shield',17,'offHand',0,0,5,7),('cistern-helm',17,'head',0,0,4,6.5),
    ('sluiceplate',17,'body',0,0,11,12),('mooring-boots',17,'feet',0,0,4,4),
    ('cinderstep-axe',20,'weapon',24,1175,6,0),('embercord-bow',20,'weapon',31,1100,3,0),
    ('ashwood-shield',20,'offHand',0,0,5,7.5),('kiln-hood',20,'head',0,0,1,6),
    ('cinderweave-coat',20,'body',0,0,5,12),('cinderstep-boots',20,'feet',0,0,2,4),
    ('bellows-blade',22,'weapon',23,1000,4,0),('ashvault-spear',22,'weapon',33,1200,6,0),
    ('clinker-shield',22,'offHand',0,0,5,8),('bellows-helm',22,'head',0,0,4,7),
    ('ashvault-plate',22,'body',0,0,11,13),('rivet-boots',22,'feet',0,0,4,4.5),
    ('stormglass-axe',25,'weapon',29,1125,6,0),('ridgewire-bow',25,'weapon',36,1100,3,0),
    ('stormglass-shield',25,'offHand',0,0,5,8.5),('ridge-hood',25,'head',0,0,1,7),
    ('windbreak-coat',25,'body',0,0,5,12.5),('ridgewalk-boots',25,'feet',0,0,2,4.5),
    ('chainward-blade',27,'weapon',27,1000,4,0),('skychain-spear',27,'weapon',40,1200,6,0),
    ('bastion-shield',27,'offHand',0,0,5,9),('skychain-helm',27,'head',0,0,4,7.5),
    ('chainward-plate',27,'body',0,0,11,14),('chainstep-boots',27,'feet',0,0,4,5),
    ('sunbreak-blade',30,'weapon',30,1000,4,0),('horizon-bow',30,'weapon',41,1100,3,0),
    ('summit-shield',30,'offHand',0,0,5,9),('sunbreak-helm',30,'head',0,0,4,8),
    ('summit-plate',30,'body',0,0,11,14),('crest-boots',30,'feet',0,0,4,5)
$$;

create or replace function private.pve30_item_matches(item jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select exists(select 1 from private.pve30_item_templates() t
    left join (values ('reedstring-bow',15),('canal-pike',21),('embercord-bow',28),('ashvault-spear',27),
      ('ridgewire-bow',33),('skychain-spear',31),('horizon-bow',29)) original(template,damage)
      on original.template=t.template
    cross join lateral (values (t.damage),(original.damage)) d(damage)
    cross join (values ('common',1.00),('uncommon',1.15),('rare',1.30)) r(rarity,factor)
    where d.damage is not null
      and item->>'catalogVersion'='v2' and item->>'catalogId'=t.template||':'||t.tier||':'||r.rarity
      and item->'tier'=to_jsonb(t.tier) and item->>'rarity'=r.rarity and item->'quantity'='1'::jsonb
      and item->>'binding'='bound' and item->>'origin'='expedition'
      and item->'stats'=jsonb_build_object('damage',round(d.damage*r.factor,2),'intervalMs',t.interval_ms,
        'weight',t.weight,'armor',round(t.armor*r.factor,2),
        'attributes','{"strength":0,"agility":0,"vitality":0,"endurance":0,"precision":0}'::jsonb))
$$;

create or replace function private.pve30_weapon(item jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select case when item->>'catalogVersion'='v2' then exists(
    select 1 from private.pve30_item_templates() t where t.slot='weapon'
      and item->>'catalogId'=t.template||':'||t.tier||':'||(item->>'rarity'))
    else coalesce(item->>'catalogId' ~ '^(sword|axe|spear|bow):',false) end
$$;

create or replace function private.pve30_valid_loot(loot jsonb,drop_level bigint,salvage bigint,gear_limit integer) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare item jsonb; gears integer:=0; salvage_granted numeric:=0;
begin
  if jsonb_typeof(loot) is distinct from 'array' then return false; end if;
  if jsonb_array_length(loot)>gear_limit+1 then return false; end if;
  for item in select value from jsonb_array_elements(loot) loop
    if jsonb_typeof(item) is distinct from 'object' or not (item ?& array['catalogId','catalogVersion','origin','quantity'])
      or item-array['catalogId','catalogVersion','origin','quantity']<>'{}'::jsonb
      or item->>'origin' is distinct from 'expedition' or not private.safe_integer(item->'quantity',1) then return false; end if;
    if item->>'catalogId'='salvage' and item->>'catalogVersion'='v1' then
      salvage_granted:=salvage_granted+(item->>'quantity')::numeric;
    elsif item->>'catalogVersion'='v2' and item->'quantity'='1'::jsonb and exists (
      select 1 from private.pve30_item_templates() t cross join (values ('common'),('uncommon'),('rare')) r(rarity)
      where t.tier=drop_level and item->>'catalogId'=t.template||':'||t.tier||':'||r.rarity) then
      gears:=gears+1;
    else return false; end if;
  end loop;
  return gears<=gear_limit and salvage_granted=salvage;
end $$;

create or replace function private.pve30_solo_plan_valid(activity_id uuid,choice jsonb,plan jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare activity public.activities%rowtype; depth_value integer; room_xp integer:=0; room_gold integer:=0;
  boss_xp integer; boss_gold integer; salvage integer;
  fights integer:=3; interval_ms bigint:=1200000; encounter jsonb; stage jsonb; step integer:=0; wins integer:=0;
  shown integer:=0; won boolean:=true; fallen boolean:=false; full_clear boolean; expected_xp integer; expected_gold integer;
begin
  select * into activity from public.activities where id=activity_id;
  if not found then return false; end if;
  if activity.resolved_kind='deep' then
    fights:=4;
    interval_ms:=960000;
    if choice->'depth' is null or choice->'depth' not in ('15','20','25','30') then return false; end if;
    depth_value:=(choice->>'depth')::integer;
    select d.room_xp,d.room_gold,d.boss_xp,d.boss_gold,d.salvage into room_xp,room_gold,boss_xp,boss_gold,salvage
      from (values (15,65,4,430,22,6),(20,90,5,600,28,8),(25,120,6,810,35,10),(30,150,7,1050,42,12))
        d(depth,room_xp,room_gold,boss_xp,boss_gold,salvage) where d.depth=depth_value;
  else
    select d.tier,d.xp,d.gold,d.salvage into depth_value,boss_xp,boss_gold,salvage
      from (values ('slatewater-ford',15,300,20,3),('cinderstep-pass',20,500,25,4),
        ('stormglass-ridge',25,750,30,5),('sunbreak-summit',30,950,35,6))
        d(destination,tier,xp,gold,salvage) where d.destination=choice->>'expeditionId';
  end if;
  if depth_value is null or boss_xp is null or jsonb_array_length(plan->'encounters') not between 1 and fights then return false; end if;
  for encounter in select value from jsonb_array_elements(plan->'encounters') loop
    step:=step+1;
    if not won or fallen or encounter->'index' is distinct from to_jsonb(step)
      or encounter->'dependsOn' is distinct from coalesce(to_jsonb(nullif(step-1,0)),'null'::jsonb)
      or encounter->'revealOffsetMs' is distinct from to_jsonb(step*interval_ms)
      or encounter->'battleLog'->>'rulesVersion' is distinct from 'v4'
      or encounter->'battleLog'->'participants'->0->>'gladiatorId' is distinct from activity.gladiator_id::text
      or jsonb_typeof(encounter->'success') is distinct from 'boolean' then return false; end if;
    won:=encounter->'battleLog'->>'winnerId'=activity.gladiator_id::text;
    if encounter->'success' is distinct from to_jsonb(won) then return false; end if;
    if won then wins:=wins+1; end if;
    fallen:=activity.resolved_kind='deep' and encounter->'battleLog'->'finalHp'->0='0'::jsonb;
  end loop;
  full_clear:=step=fights and won;
  if (won and not fallen and step<>fights) or plan->'success' is distinct from to_jsonb(full_clear) then return false; end if;
  for stage in select value from jsonb_array_elements(plan->'stages') loop
    if stage->>'kind'='encounter' then
      encounter:=plan->'encounters'->shown;
      shown:=shown+1;
      if encounter is null or stage->'battleLog' is distinct from encounter->'battleLog'
        or stage->'revealedAtMs' is distinct from to_jsonb(activity.starts_at_ms+shown*interval_ms) then return false; end if;
    elsif stage ? 'battleLog' then return false;
    end if;
  end loop;
  if shown<>step then return false; end if;
  if activity.resolved_kind='deep' and step=4 and exists(
    select 1 from jsonb_array_elements(plan->'encounters'->3->'battleLog'->'events') e
    where e->>'kind'='attack' and e->>'defenderId'=activity.gladiator_id::text
      and (e->>'damage')::numeric>floor((plan->'encounters'->3->'battleLog'->'participants'->0->>'maxHealth')::numeric*.3))
    then return false; end if;
  expected_xp:=least(wins,fights-1)*room_xp+case when full_clear then boss_xp else 0 end;
  expected_gold:=least(wins,fights-1)*room_gold+case when full_clear then boss_gold else 0 end;
  return plan->'rewards'->'xp'=to_jsonb(expected_xp) and plan->'rewards'->'money'=to_jsonb(expected_gold)
    and private.pve30_valid_loot(plan->'rewards'->'loot',depth_value,case when full_clear then salvage else 0 end,case when full_clear then 1 else 0 end);
end $$;

create or replace function private.pve30_grant_valid(grant_input jsonb,loot jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare plan jsonb:=grant_input->'plan'; entry jsonb; salvage_expected bigint:=0; salvage_accounted bigint:=0;
  converted bigint:=0; sale numeric:=0; units bigint; expected jsonb; awarded jsonb;
begin
  if jsonb_typeof(plan) is distinct from 'object' or jsonb_typeof(loot) is distinct from 'array'
    or jsonb_typeof(plan->'retained') is distinct from 'array' or jsonb_typeof(plan->'stacked') is distinct from 'array'
    or jsonb_typeof(plan->'overflow') is distinct from 'array'
    or jsonb_typeof(coalesce(plan->'boundOverflow','[]'::jsonb)) is distinct from 'array'
    or not private.safe_integer(plan->'overflowMoney')
    or (plan ? 'overflowSalvage' and not private.safe_integer(plan->'overflowSalvage')) then return false; end if;
  select coalesce(sum((x->>'quantity')::numeric),0) into salvage_expected
    from jsonb_array_elements(loot) x where x->>'catalogId'='salvage' and x->>'catalogVersion'='v1';
  select coalesce(jsonb_object_agg(id,n),'{}'::jsonb) into expected from (
    select x->>'catalogId' as id,count(*) as n from jsonb_array_elements(loot) x
      where x->>'catalogVersion'='v2' group by x->>'catalogId') by_id;
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId'='salvage' and entry->>'catalogVersion'='v1' and private.safe_integer(entry->'quantity',1) then
      salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
    elsif not private.pve30_item_matches(entry) then return false; end if;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    if not private.safe_integer(entry->'quantity',1) then return false; end if;
    salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'overflow') loop
    if entry->>'catalogId' is distinct from 'salvage' or not private.safe_integer(entry->'quantity',1)
      or entry->'unitValue' is distinct from '4'::jsonb or not private.safe_integer(entry->'money') then return false; end if;
    if (entry->>'money')::numeric<>(entry->>'quantity')::numeric*4 then return false; end if;
    salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
    sale:=sale+(entry->>'money')::numeric;
  end loop;
  for entry in select value from jsonb_array_elements(coalesce(plan->'boundOverflow','[]'::jsonb)) loop
    if jsonb_typeof(entry) is distinct from 'object' or entry-array['catalogId','catalogVersion','salvage']<>'{}'::jsonb
      or entry->>'catalogVersion' is distinct from 'v2' or not private.safe_integer(entry->'salvage',3)
      or expected->(entry->>'catalogId') is null then return false; end if;
    units:=case split_part(entry->>'catalogId',':',3) when 'common' then 3 when 'uncommon' then 4 when 'rare' then 5 end;
    if units is null or entry->'salvage' is distinct from to_jsonb(units) then return false; end if;
    converted:=converted+units;
  end loop;
  select coalesce(jsonb_object_agg(id,n),'{}'::jsonb) into awarded from (
    select x->>'catalogId' as id,count(*) as n
    from jsonb_array_elements((plan->'retained')||coalesce(plan->'boundOverflow','[]'::jsonb)) x
    where x->>'catalogVersion'='v2' group by x->>'catalogId') by_id;
  return awarded=expected and converted=coalesce((plan->>'overflowSalvage')::numeric,0)
    and salvage_expected+converted=salvage_accounted and sale=(plan->>'overflowMoney')::numeric;
end $$;

create or replace function private.pve30_dungeon_reward_valid(site text,mode text,level bigint,wins jsonb,outcome jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare pay record; rooms integer; boss boolean; over_band boolean; xp integer; gold integer;
begin
  select * into pay from (values (17,21,255,430,537,5,105,18),(22,26,280,380,475,6,110,20),(27,30,315,310,387,7,115,22))
    r(tier,band,room_xp,boss_xp,challenge_xp,room_gold,boss_gold,salvage) where r.tier=private.pve30_dungeon_level(site,'v4');
  if not found or level is null then return false; end if;
  boss:=wins @> '[4]'::jsonb;
  rooms:=jsonb_array_length(wins)-boss::int;
  over_band:=level>pay.band;
  xp:=rooms*pay.room_xp+case when boss then case when mode='challenge' then pay.challenge_xp else pay.boss_xp end else 0 end;
  gold:=rooms*pay.room_gold+case when boss then pay.boss_gold else 0 end;
  if over_band then xp:=xp/2; gold:=gold/2; end if;
  return outcome->'overLevel'=to_jsonb(over_band) and outcome->'rewards'->'xp'=to_jsonb(xp)
    and outcome->'rewards'->'money'=to_jsonb(gold)
    and private.pve30_valid_loot(outcome->'rewards'->'loot',pay.tier,
      case when boss then pay.salvage+case when mode='challenge' then 3 else 0 end else 0 end,jsonb_array_length(wins));
end $$;

alter table public.activities drop constraint if exists activities_resolved_kind_check,
  add constraint activities_resolved_kind_check
  check (resolved_kind in ('training','rest','expedition','arena','tournament','dungeon','deep','raid'));

alter table public.activities add column if not exists dungeon_mode text,
  add column if not exists dungeon_challenge_fallback boolean not null default false;

alter table public.activities drop constraint if exists pve30_activity_dungeon_mode_check,
  add constraint pve30_activity_dungeon_mode_check check (dungeon_mode in ('standard','challenge'));

alter table private.dungeon_parties add column if not exists dungeon_mode text not null default 'standard';

alter table private.dungeon_parties drop constraint if exists pve30_party_mode_check,
  add constraint pve30_party_mode_check check (dungeon_mode in ('standard','challenge'));

alter table private.dungeon_runs add column if not exists dungeon_mode text not null default 'standard';

alter table private.dungeon_runs drop constraint if exists dungeon_runs_dungeon_id_check,
  drop constraint if exists dungeon_runs_check,
  drop constraint if exists pve30_dungeon_run_id_check,
  add constraint dungeon_runs_dungeon_id_check check (private.pve30_dungeon_level(dungeon_id,'v4') is not null),
  add constraint pve30_dungeon_run_id_check check (dungeon_mode in ('standard','challenge')
    and (not (assignment ? 'difficulty') or assignment->'difficulty'='"hard"'::jsonb)
    and run_id ~ ('^dungeon:'||slot_index||':'||dungeon_id||case when assignment->>'difficulty'='hard' then ':hard' else '' end
      ||case when dungeon_mode='challenge' then ':challenge:' else ':' end||'[1-9][0-9]*$'));

do $$
declare existing text;
begin
  select c.conname into existing from pg_catalog.pg_constraint c
    where c.conrelid='private.friend_spars'::regclass and c.contype='c'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%rules_version%' and pg_catalog.pg_get_constraintdef(c.oid) like '%recipe%';
  if existing is null then raise exception 'missing accepted spar constraint'; end if;
  execute format('alter table private.friend_spars drop constraint %I',existing);
end $$;

alter table private.friend_spars add constraint friend_spars_retained_recipe_check check (
  (accepted_at is null and replay_expires_at is null and rules_version is null and seed is null and recipe is null
    and log is null and attempts=0 and lease_token is null)
  or (accepted_at is not null and accepted_at>=created_at and accepted_at<expires_at
    and replay_expires_at is not null and replay_expires_at=accepted_at+interval '168 hours'
    and rules_version is not null and rules_version in ('v1','v3','v4')
    and seed is not null and seed~'^[0-9a-f]{64}$'
    and jsonb_typeof(recipe) is not distinct from 'array'
    and (case when jsonb_typeof(recipe)='array' then jsonb_array_length(recipe)=2 else false end)));

alter table public.item_firsts drop constraint if exists item_firsts_catalog_id_check;

alter table public.item_firsts add constraint item_firsts_catalog_id_check
  check (catalog_id ~ '^[a-z][a-z-]*:(1|5|10|15|17|20|22|25|27|30):(common|uncommon|rare|renown)$');

create table if not exists private.deep_bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  slot_index bigint not null constraint deep_bookings_slot_index_check check (slot_index between 1 and 1876499843 and slot_index%3=1),
  week_start_ms bigint not null constraint deep_bookings_check check (week_start_ms=private.pve30_week_start(slot_index)),
  depth smallint not null constraint deep_bookings_depth_check check (depth in (15,20,25,30)),
  version bigint not null default 1 constraint deep_bookings_version_check check (version between 1 and 9007199254740991),
  status text not null default 'planned' constraint deep_bookings_status_check check (status in ('planned','cancelled','started','rested')),
  created_at_ms bigint not null constraint deep_bookings_check1 check (created_at_ms<slot_index*4800000),
  unique (owner_id,slot_index)
);

create unique index if not exists deep_bookings_planned_owner_week_idx on private.deep_bookings(owner_id,week_start_ms) where status='planned';

create index if not exists deep_bookings_gladiator_idx on private.deep_bookings(gladiator_id);

create index if not exists deep_bookings_slot_idx on private.deep_bookings(slot_index,id);

create table if not exists private.deep_attempts (
  owner_id uuid not null,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  week_start_ms bigint not null,
  slot_index bigint not null constraint deep_attempts_slot_index_check check (slot_index between 1 and 1876499843 and slot_index%3=1),
  depth smallint not null constraint deep_attempts_depth_check check (depth in (15,20,25,30)),
  activity_id uuid unique references public.activities(id) on delete set null,
  started_at_ms bigint not null,
  primary key (owner_id,week_start_ms),
  constraint deep_attempts_check check (week_start_ms=private.pve30_week_start(slot_index))
);

create index if not exists deep_attempts_gladiator_idx on private.deep_attempts(gladiator_id);

create index if not exists deep_attempts_slot_idx on private.deep_attempts(slot_index,owner_id);

alter table private.deep_bookings enable row level security;

alter table private.deep_attempts enable row level security;

revoke all on private.deep_bookings,private.deep_attempts from public,anon,authenticated,service_role;

grant select,insert,delete on private.deep_bookings,private.deep_attempts to service_role;

grant update(depth,version,status,created_at_ms) on private.deep_bookings to service_role;

drop policy if exists backend_only on private.deep_bookings;

create policy backend_only on private.deep_bookings to service_role using(true) with check(true);

drop policy if exists backend_only on private.deep_attempts;

create policy backend_only on private.deep_attempts to service_role using(true) with check(true);

create or replace function public.deep_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g uuid; target bigint; week_ms bigint; booking jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select id into g from public.gladiators where owner_id=actor_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if private.active_rules_version()<>'v4' then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  target:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
  week_ms:=private.pve30_week_start(target);
  select jsonb_build_object('depth',b.depth,'slotIndex',b.slot_index,'version',b.version,'status',b.status)||private.hard_mode_field(b.difficulty)
    into booking from private.deep_bookings b where b.owner_id=actor_id and b.gladiator_id=g and b.slot_index=target and b.status<>'cancelled';
  return jsonb_build_object('ok',true,'value',jsonb_build_object('slotIndex',target,'weekStartMs',week_ms,
    'attemptUsed',exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms),'booking',booking));
end $$;

create or replace function public.deep_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare kind text:=input->>'kind'; target bigint; depth_value integer; expected bigint; now_ms bigint; week_ms bigint;
  g public.gladiators%rowtype; booked private.deep_bookings%rowtype; prior public.operation_receipts%rowtype;
  digest bytea; receipt uuid:=gen_random_uuid(); outcome jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text or kind is null or kind not in ('plan-deep','cancel-deep')
    or input-array['kind','operationId','slotIndex','depth','expectedVersion','difficulty']<>'{}'::jsonb
    or not private.safe_integer(input->'slotIndex',1)
    or (input ? 'expectedVersion' and not private.safe_integer(input->'expectedVersion',1))
    or (kind='plan-deep' and (input->'depth' is null or input->'depth' not in ('15','20','25','30') ))
    or (kind='cancel-deep' and input ?| array['depth','difficulty'])
    or (input ? 'difficulty' and input->'difficulty' is distinct from '"hard"'::jsonb) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  target:=(input->>'slotIndex')::numeric::bigint;
  depth_value:=(input->>'depth')::numeric::integer;
  expected:=(input->>'expectedVersion')::numeric::bigint;
  if target>1876499843 or target%3<>1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  digest:=sha256(convert_to(input::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=deep_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform private.lock_dungeon_party_slot(target);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=deep_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found or exists(select 1 from private.bots b where b.gladiator_id=g.id) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if now_ms>=target*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
  if target is distinct from private.schedule_effective_slot('afternoon',now_ms) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if private.active_rules_version()<>'v4' then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  week_ms:=private.pve30_week_start(target);
  select b.* into booked from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target for update;
  if (booked.status='planned' and expected is distinct from booked.version)
    or (expected is not null and booked.version is distinct from expected) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if kind='cancel-deep' then
    if booked.status is distinct from 'planned' then return jsonb_build_object('ok',false,'code','not-found'); end if;
    update private.deep_bookings set status='cancelled',version=version+1 where id=booked.id returning * into booked;
  else
    if input ? 'difficulty' and not private.hard_mode_available(g.id,depth_value::text,target,'v4') then
      return jsonb_build_object('ok',false,'code','unavailable'); end if;
    if g.level<depth_value then return jsonb_build_object('ok',false,'code','level-required'); end if;
    if private.raid_slot_conflict(g.id,target,null) or exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.gladiator_id=g.id and m.slot_index=target and m.status='accepted' and p.status='open') then
      return jsonb_build_object('ok',false,'code','already-in-party');
    end if;
    if exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms)
      or exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.week_start_ms=week_ms
        and b.status='planned' and b.slot_index<>target) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
    insert into private.deep_bookings as b(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms,difficulty)
      values(actor_id,g.id,target,week_ms,depth_value,now_ms,input->>'difficulty')
      on conflict(owner_id,slot_index) do update
        set depth=excluded.depth,created_at_ms=excluded.created_at_ms,version=b.version+1,status='planned',difficulty=excluded.difficulty
      returning * into booked;
  end if;
  outcome:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('depth',booked.depth,
    'slotIndex',booked.slot_index,'version',booked.version,'status',booked.status)||private.hard_mode_field(booked.difficulty));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,input,digest,outcome);
  return outcome;
end $$;

create or replace function private.pve30_bind_deep(activity uuid,now_ms bigint) returns void
language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; b private.deep_bookings%rowtype; frozen jsonb;
begin
  select * into a from public.activities where id=activity;
  if a.requested->>'kind' is distinct from 'deep' then return; end if;
  select s.snapshot into frozen from private.activity_snapshots s where s.activity_id=a.id and s.rules_version='v4';
  select * into b from private.deep_bookings where id=(frozen->>'deepBookingId')::uuid for update;
  if not found or b.gladiator_id<>a.gladiator_id or b.slot_index<>a.slot_index
    or b.status is distinct from 'planned' or b.depth is distinct from (a.requested->>'depth')::integer
    or b.difficulty is distinct from a.requested->>'difficulty'
    or (b.difficulty='hard' and frozen->'choice' is distinct from a.requested)
    then raise exception 'invalid Deep booking'; end if;
  if a.resolved_kind='deep' then
    insert into private.deep_attempts(owner_id,gladiator_id,week_start_ms,slot_index,depth,activity_id,started_at_ms)
      values(b.owner_id,b.gladiator_id,b.week_start_ms,b.slot_index,b.depth,a.id,now_ms);
    update private.deep_bookings set status='started' where id=b.id;
  elsif a.resolved_kind='rest' and a.fallback then
    update private.deep_bookings set status='rested' where id=b.id;
  else raise exception 'invalid Deep start'; end if;
end $$;

revoke all on function public.deep_read(uuid),public.deep_command(uuid,uuid,jsonb),
  private.pve30_expedition_level(text,text),private.pve30_dungeon_level(text,text),private.pve30_training_allowance(bigint),
  private.pve30_allocation_valid(jsonb,bigint),private.pve30_arena_allocations(jsonb),private.pve30_arena_attributes(jsonb),
  private.pve30_index_league(bigint,bigint,numeric),private.pve30_apply_xp(bigint,bigint,bigint),private.pve30_week_start(bigint),
  private.pve30_item_templates(),private.pve30_item_matches(jsonb),private.pve30_weapon(jsonb),private.pve30_valid_loot(jsonb,bigint,bigint,integer),
  private.pve30_solo_plan_valid(uuid,jsonb,jsonb),private.pve30_dungeon_reward_valid(text,text,bigint,jsonb,jsonb),
  private.pve30_grant_valid(jsonb,jsonb),
  private.pve30_bind_deep(uuid,bigint) from public,anon,authenticated;

grant execute on function public.deep_read(uuid),public.deep_command(uuid,uuid,jsonb),
  private.pve30_expedition_level(text,text),private.pve30_dungeon_level(text,text),private.pve30_training_allowance(bigint),
  private.pve30_allocation_valid(jsonb,bigint),private.pve30_arena_allocations(jsonb),private.pve30_arena_attributes(jsonb),
  private.pve30_index_league(bigint,bigint,numeric),private.pve30_apply_xp(bigint,bigint,bigint),private.pve30_week_start(bigint),
  private.pve30_item_templates(),private.pve30_item_matches(jsonb),private.pve30_weapon(jsonb),private.pve30_valid_loot(jsonb,bigint,bigint,integer),
  private.pve30_solo_plan_valid(uuid,jsonb,jsonb),private.pve30_dungeon_reward_valid(text,text,bigint,jsonb,jsonb),
  private.pve30_grant_valid(jsonb,jsonb),
  private.pve30_bind_deep(uuid,bigint) to service_role;

create table if not exists private.pve30_activation (
  singleton boolean primary key default true constraint pve30_activation_singleton_check check(singleton),
  activation_slot bigint not null constraint pve30_activation_activation_slot_check check(activation_slot>=0),
  activated_at_ms bigint not null constraint pve30_activation_activated_at_ms_check check(activated_at_ms>=0),
  result jsonb not null constraint pve30_activation_result_check check(jsonb_typeof(result)='object')
);

alter table private.pve30_activation enable row level security;

revoke all on private.pve30_activation from public,anon,authenticated,service_role;

create table if not exists public.pve30_adjustments (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  adjustment jsonb not null constraint pve30_adjustments_adjustment_check check(jsonb_typeof(adjustment)='object')
);

alter table public.pve30_adjustments enable row level security;

revoke all on public.pve30_adjustments from public,anon,authenticated,service_role;

grant select on public.pve30_adjustments to authenticated,service_role;

drop policy if exists owner_read on public.pve30_adjustments;

create policy owner_read on public.pve30_adjustments for select to authenticated using (
  gladiator_id in (select g.id from public.gladiators g where g.owner_id=(select auth.uid()))
);

create or replace function private.pve30_normalize_allocations(allocation jsonb, budget bigint) returns jsonb
language plpgsql immutable strict security invoker set search_path='' as $$
declare attrs text[]:=array['strength','agility','vitality','endurance','precision'];
  spent bigint; normalized jsonb;
begin
  if budget not between 0 and 140 or jsonb_typeof(allocation)<>'object' then
    raise exception using errcode='23514',message='invalid level-30 allocation budget';
  end if;
  if not allocation ?& attrs or (select count(*) from jsonb_object_keys(allocation))<>5
    or exists(select 1 from unnest(attrs) a where jsonb_typeof(allocation->a) is distinct from 'number'
      or (allocation->>a) !~ '^[0-9]{1,10}$') then
    raise exception using errcode='23514',message='invalid allocation at level-30 cutover';
  end if;
  select sum((allocation->>a)::bigint) into spent from unnest(attrs) a;
  if spent<=budget then return allocation; end if;
  with shares as (
    select name,ord,(allocation->>name)::bigint*budget as numerator
    from unnest(attrs) with ordinality as inputs(name,ord)
  ), ranked as (
    select name,numerator/spent as whole,
      row_number() over(order by numerator%spent desc,ord) as rank,
      budget-sum(numerator/spent) over() as remaining
    from shares
  )
  select jsonb_object_agg(name,whole+case when rank<=remaining then 1 else 0 end)
    into normalized from ranked;
  return normalized;
end $$;

revoke all on function private.pve30_normalize_allocations(jsonb,bigint) from public,anon,authenticated,service_role;

create or replace function private.activate_pve30() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare previous jsonb; response jsonb; activated_ms bigint; published bigint; target_slot bigint;
  record_owner record; lock_owner record; worn record; allocation jsonb; equipment jsonb; new_build jsonb;
  spent bigint; next_level bigint; next_xp bigint; next_earned bigint; max_stamina bigint; bonus_endurance numeric;
  allocation_changed boolean; gear_changed boolean; queue_invalid boolean; cancel_queue boolean; bot boolean;
  adjusted bigint:=0; adjusted_bots bigint:=0;
begin
  select published_slot into published from private.coordinator where singleton for update;
  select result into previous from private.pve30_activation where singleton;
  if found then return previous||jsonb_build_object('replayed',true); end if;
  if current_setting('transaction_isolation')<>'read committed' or private.active_rules_version() is distinct from 'v3'
    or not exists(select 1 from private.rules_versions where version='v4' and not active) then
    raise exception using errcode='55000',message='level-30 activation requires v3, retained v4 and read committed';
  end if;
  perform pg_advisory_xact_lock(1600001,1);
  for lock_owner in select distinct hashtextextended(g.owner_id::text,0) as key from public.gladiators g order by key loop
    perform pg_advisory_xact_lock(lock_owner.key);
  end loop;
  if exists(select from private.boundaries where status<>'complete') or exists(
    select from public.activities a where a.status<>'completed'
      and coalesce(a.resolved_kind,a.requested->>'kind') in ('training','expedition','dungeon','deep')
  ) then
    raise exception using errcode='55000',message='level-30 activation requires a settled boundary';
  end if;
  activated_ms:=private.planning_now_ms();
  target_slot:=coalesce(published+1,greatest(1,activated_ms/4800000));
  if published is not null and target_slot<=activated_ms/4800000 then
    raise exception using errcode='55000',message='publish the current boundary before activating level 30';
  end if;
  insert into public.attribute_resets(gladiator_id,granted_at_ms)
    select g.id,activated_ms from public.gladiators g where not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    on conflict(gladiator_id) do nothing;
  -- Preserve older training/title history while clamping the spendable budget below.
  insert into public.title_counters as prior_counter(gladiator_id,counter,value)
    select g.id,'trainings',greatest(0,g.earned_points-10) from public.gladiators g
    where not exists (select from private.bots b where b.gladiator_id=g.id)
    on conflict(gladiator_id,counter) do update set value=greatest(prior_counter.value,excluded.value);

  for record_owner in
    select g.*, b.version,b.current_build,b.pending_build from public.gladiators g
    join public.builds b on b.gladiator_id=g.id order by g.id for update of g,b
  loop
    next_level:=least(record_owner.level,30);
    next_xp:=case when next_level=30 then 0 else record_owner.xp end;
    next_earned:=least(record_owner.earned_points,140);
    allocation:=private.pve30_normalize_allocations(record_owner.current_build->'allocations',next_earned);
    select sum(value::bigint) into spent from jsonb_each_text(allocation);
    if spent is null then raise exception using errcode='23514',message='missing level-30 allocation'; end if;
    equipment:=record_owner.current_build->'equipment';
    bonus_endurance:=0;
    for worn in
      select e.key as position,e.value as instance_id,i.item
      from jsonb_each_text(equipment) e left join public.item_instances i
        on i.id=e.value::uuid and i.gladiator_id=record_owner.id where e.value is not null
    loop
      if worn.item is null or worn.item->'reservation'->>'kind' is distinct from 'equipment'
        or worn.item->>'catalogVersion' not in ('v1','v2') then
        raise exception using errcode='55000',message='unexpected equipment at level-30 activation';
      end if;
      if (worn.item->>'tier')::bigint>next_level then
        equipment:=jsonb_set(equipment,array[worn.position],'null'::jsonb);
        update public.item_instances set item=jsonb_set(item,'{reservation}','null'::jsonb) where id=worn.instance_id::uuid;
      else
        bonus_endurance:=bonus_endurance+coalesce((worn.item->'stats'->'attributes'->>'endurance')::numeric,0);
      end if;
    end loop;
    allocation_changed:=allocation is distinct from record_owner.current_build->'allocations';
    gear_changed:=equipment is distinct from record_owner.current_build->'equipment';
    queue_invalid:=record_owner.pending_build is not null and (
      private.pve30_normalize_allocations(record_owner.pending_build->'build'->'allocations',next_earned)
        is distinct from record_owner.pending_build->'build'->'allocations'
      or exists(select from jsonb_each_text(record_owner.pending_build->'build'->'equipment') e
        join public.item_instances i on i.id=e.value::uuid and i.gladiator_id=record_owner.id
        where (i.item->>'tier')::bigint>next_level));
    if (next_level,next_xp,next_earned) is not distinct from (record_owner.level,record_owner.xp,record_owner.earned_points)
      and not allocation_changed and not gear_changed and not queue_invalid then continue; end if;

    cancel_queue:=record_owner.pending_build is not null;
    if cancel_queue then
      update public.reservations set status='refunded' where gladiator_id=record_owner.id and status='held'
        and operation_id=(record_owner.pending_build->>'operationId')::uuid;
      delete from public.pending_build_items where gladiator_id=record_owner.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null'::jsonb)
        where gladiator_id=record_owner.id and item->'reservation'->>'kind'='pending-build';
      delete from private.pending_build_preparations where gladiator_id=record_owner.id;
    end if;
    if allocation_changed or gear_changed then
      new_build:=record_owner.current_build||jsonb_build_object(
        'version',record_owner.version+1,'allocations',allocation,'equipment',equipment);
      max_stamina:=floor(90+2*round((5+(allocation->>'endurance')::numeric+bonus_endurance)
        *case when new_build->>'classId'='guardian' then 1.05 else 1 end,2));
    else
      new_build:=record_owner.current_build;
      max_stamina:=record_owner.stamina_maximum;
    end if;
    if cancel_queue or allocation_changed or gear_changed then
      update public.builds set version=version+1,current_build=new_build,pending_build=null where gladiator_id=record_owner.id;
    end if;
    update public.gladiators set level=next_level,xp=next_xp,earned_points=next_earned,unspent_points=next_earned-spent,
      stamina_maximum=max_stamina,stamina_current=least(stamina_current,max_stamina) where id=record_owner.id;
    perform private.project_character(record_owner.id);
    bot:=exists(select from private.bots b where b.gladiator_id=record_owner.id);
    if bot then adjusted_bots:=adjusted_bots+1;
    else
      adjusted:=adjusted+1;
      insert into public.pve30_adjustments(gladiator_id,adjustment)
      values(record_owner.id,jsonb_strip_nulls(jsonb_build_object(
        'oldLevel',case when record_owner.level>30 then record_owner.level end,
        'oldEarned',case when record_owner.earned_points>140 then record_owner.earned_points end,
        'adjustedAllocation',allocation_changed,'removedGear',gear_changed,'canceledBuild',cancel_queue)));
    end if;
  end loop;

  update private.rules_versions set active=false where version='v3';
  update private.rules_versions set active=true where version='v4';
  update public.world_revision_state set revision=revision+1 where singleton;
  response:=jsonb_build_object('ok',true,'version','v4','activationSlot',target_slot,'activatedAtMs',activated_ms,
    'adjusted',adjusted,'adjustedBots',adjusted_bots,'replayed',false);
  insert into private.pve30_activation(singleton,activation_slot,activated_at_ms,result)
    values(true,target_slot,activated_ms,response);
  return response;
end $$;

revoke all on function private.activate_pve30() from public,anon,authenticated,service_role;

create or replace function private.guard_pve30_progression() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.active_rules_version()='v4' and (new.level>30 or (new.level=30 and new.xp<>0)
    or new.earned_points>140 or new.unspent_points>new.earned_points) then
    raise exception using errcode='23514',message='level-30 progression cap exceeded';
  end if;
  return new;
end $$;

revoke all on function private.guard_pve30_progression() from public,anon,authenticated;

grant execute on function private.guard_pve30_progression() to service_role;

drop trigger if exists guard_pve30_progression on public.gladiators;

create trigger guard_pve30_progression before insert or update of level,xp,earned_points,unspent_points
  on public.gladiators for each row execute function private.guard_pve30_progression();

create or replace function private.rules_at_least_v2(version text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(version in ('v2','v3','v4'),false)
$$;

create or replace function public.friends_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; id_key text; target uuid;
  actor_gladiator uuid; peer_owner uuid; peer_gladiator uuid; owner_a uuid; owner_b uuid;
  link_row private.friend_links%rowtype; spar_row private.friend_spars%rowtype; prior public.operation_receipts%rowtype;
  guard_row record; at_time timestamptz; party_slot bigint; receipt uuid:=gen_random_uuid(); digest bytea;
  row_id uuid; status text; result jsonb; combat_version text; first_build jsonb; second_build jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  id_key:=case kind
    when 'send-friend-request' then 'targetGladiatorId'
    when 'remove-friend' then 'targetGladiatorId'
    when 'block-player' then 'targetGladiatorId'
    when 'unblock-player' then 'targetGladiatorId'
    when 'send-spar-invite' then 'targetGladiatorId'
    when 'respond-to-friend-request' then 'requestId'
    when 'cancel-friend-request' then 'requestId'
    when 'respond-to-spar-invite' then 'sparId'
    when 'cancel-spar-invite' then 'sparId'
  end;
  if id_key is null or jsonb_typeof(input->id_key) is distinct from 'string'
    or input->>id_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or exists(select 1 from jsonb_object_keys(input) as field(name) where field.name not in ('kind','operationId',id_key,'decision'))
    or (kind in ('respond-to-friend-request','respond-to-spar-invite') and coalesce(decision,'') not in ('accept','decline'))
    or (kind not in ('respond-to-friend-request','respond-to-spar-invite') and input ? 'decision') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  target:=(input->>id_key)::uuid;
  digest:=sha256(convert_to(input::text,'UTF8'));

  -- A committed retry may outlive the relationship or invitation. Authorize the receipt by account and payload only.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=friends_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if id_key='targetGladiatorId' then
    select g.owner_id,g.id into peer_owner,peer_gladiator from public.gladiators g where g.id=target;
  elsif id_key='requestId' then
    select case when f.owner_low=actor_id then f.owner_high else f.owner_low end,
      case when f.sender_id=actor_id then f.recipient_gladiator_id else f.sender_gladiator_id end
      into peer_owner,peer_gladiator
    from private.friend_links f where f.id=target and actor_id in (f.owner_low,f.owner_high);
  else
    select case when s.sender_id=actor_id then s.recipient_id else s.sender_id end,
      case when s.sender_id=actor_id then s.recipient_gladiator_id else s.sender_gladiator_id end
      into peer_owner,peer_gladiator
    from private.friend_spars s where s.id=target and actor_id in (s.sender_id,s.recipient_id);
  end if;
  if peer_owner is null or peer_owner=actor_id then
    return jsonb_build_object('ok',false,'code',case when id_key='targetGladiatorId' then 'player-unavailable' else 'expired' end);
  end if;

  -- Guard the imminent slot and the next one, in case the cutoff passes while waiting on accounts.
  if kind in ('remove-friend','block-player') then
    party_slot:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
    perform private.lock_dungeon_party_slot(party_slot);
    perform private.lock_dungeon_party_slot(party_slot+3);
  end if;

  -- Scope both account guards in the existing market/boundary order. The population fence pins the active rule switch.
  if kind='respond-to-spar-invite' and decision='accept' then perform pg_advisory_xact_lock_shared(1600001,1); end if;
  for guard_row in
    select g.owner_id from public.gladiators g where g.id in (actor_gladiator,peer_gladiator) order by g.id
  loop
    perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
  end loop;
  -- The same operation may have committed while waiting for the account locks.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=friends_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform 1 from public.gladiators g where g.id in (actor_gladiator,peer_gladiator) order by g.id for update;
  if not exists(select 1 from public.gladiators g where g.id=actor_gladiator and g.owner_id=actor_id)
    or not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not exists(select 1 from public.gladiators g where g.id=peer_gladiator and g.owner_id=peer_owner)
    or not private.friend_eligible(peer_gladiator) then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
  if kind not in ('block-player','unblock-player') and private.friend_pair_blocked(actor_id,peer_owner) then
    return jsonb_build_object('ok',false,'code','player-unavailable');
  end if;
  owner_a:=least(actor_id,peer_owner);
  owner_b:=greatest(actor_id,peer_owner);
  select f.* into link_row from private.friend_links f where f.owner_low=owner_a and f.owner_high=owner_b for update;
  if id_key='sparId' then
    select s.* into spar_row from private.friend_spars s where s.id=target and s.owner_low=owner_a and s.owner_high=owner_b for update;
  elsif kind='send-spar-invite' then
    select s.* into spar_row from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null for update;
  end if;
  at_time:=clock_timestamp();

  case kind
    when 'send-friend-request' then
      if link_row.accepted_at is not null then
        row_id:=link_row.id;
        status:='accepted';
      elsif link_row.expires_at>at_time then
        -- Crossed requests surface the original invitation. Only an explicit response can accept it.
        row_id:=link_row.id;
        status:='pending';
      else
        if (select count(*) from private.friend_links f where f.accepted_at is not null
            and actor_id in (f.owner_low,f.owner_high))>=100 then
          return jsonb_build_object('ok',false,'code','friends-full');
        end if;
        if (select count(*) from private.friend_links f where f.sender_id=actor_id and actor_id in (f.owner_low,f.owner_high)
              and f.accepted_at is null and f.expires_at>at_time)>=20
          or (select count(*) from private.friend_links f where f.sender_id<>peer_owner and peer_owner in (f.owner_low,f.owner_high)
              and f.accepted_at is null and f.expires_at>at_time)>=40 then
          return jsonb_build_object('ok',false,'code','requests-full');
        end if;
        if not private.friend_send_allowed(actor_id,peer_owner,'friend',at_time) then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        delete from private.friend_links f where f.id=link_row.id;
        insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
          values(owner_a,owner_b,actor_id,actor_gladiator,peer_gladiator,at_time,at_time+interval '168 hours') returning id into row_id;
        insert into private.social_send_limits(sender_id,recipient_id,kind,created_at) values(actor_id,peer_owner,'friend',at_time);
        status:='pending';
      end if;

    when 'respond-to-friend-request','cancel-friend-request' then
      if link_row.id is distinct from target or link_row.accepted_at is not null or link_row.expires_at<=at_time
        or (kind='cancel-friend-request' and link_row.sender_id<>actor_id)
        or (kind='respond-to-friend-request' and link_row.sender_id=actor_id)
        or link_row.sender_gladiator_id is distinct from (case when link_row.sender_id=actor_id then actor_gladiator else peer_gladiator end)
        or link_row.recipient_gladiator_id is distinct from (case when link_row.sender_id=actor_id then peer_gladiator else actor_gladiator end) then
        return jsonb_build_object('ok',false,'code','expired');
      end if;
      row_id:=link_row.id;
      if decision='accept' then
        if (select count(*) from private.friend_links f where owner_a in (f.owner_low,f.owner_high) and f.accepted_at is not null)>=100
          or (select count(*) from private.friend_links f where owner_b in (f.owner_low,f.owner_high) and f.accepted_at is not null)>=100 then
          return jsonb_build_object('ok',false,'code','friends-full');
        end if;
        update private.friend_links f set accepted_at=at_time where f.id=link_row.id;
        status:='accepted';
      else
        insert into private.social_send_limits(sender_id,recipient_id,kind,event,created_at)
          values(link_row.sender_id,case when link_row.sender_id=actor_id then peer_owner else actor_id end,'friend','cooldown',at_time);
        delete from private.friend_links f where f.id=link_row.id;
        status:='closed';
      end if;

    when 'remove-friend' then
      if link_row.accepted_at is null then return jsonb_build_object('ok',false,'code','expired'); end if;
      delete from private.friend_links f where f.id=link_row.id returning f.id into row_id;
      delete from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null;
      perform private.on_dungeon_party_friendship_change(actor_id,peer_owner,false,private.planning_now_ms());
      status:='closed';

    when 'block-player' then
      select b.id into row_id from private.friend_blocks b where b.blocker_id=actor_id and b.blocked_id=peer_owner;
      if row_id is null then
        if (select count(*) from private.friend_blocks b where b.blocker_id=actor_id)>=500 then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        insert into private.friend_blocks(blocker_id,blocked_id,created_at) values(actor_id,peer_owner,at_time) returning id into row_id;
      end if;
      delete from private.friend_links f where f.id=link_row.id;
      -- Blocked pairs lose their open invites. The accepted recipe and log age out at their original expiry.
      delete from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null;
      perform private.on_dungeon_party_friendship_change(actor_id,peer_owner,true,private.planning_now_ms());
      status:='blocked';

    when 'unblock-player' then
      delete from private.friend_blocks b where b.blocker_id=actor_id and b.blocked_id=peer_owner returning b.id into row_id;
      if row_id is null then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
      status:='unblocked';

    when 'send-spar-invite' then
      if link_row.accepted_at is null then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
      if spar_row.expires_at>at_time then
        row_id:=spar_row.id;
      else
        if (select count(*) from private.friend_spars s where s.recipient_id=peer_owner and s.accepted_at is null and s.expires_at>at_time)>=10 then
          return jsonb_build_object('ok',false,'code','requests-full');
        end if;
        if not private.friend_send_allowed(actor_id,peer_owner,'spar',at_time) then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        delete from private.friend_spars s where s.id=spar_row.id;
        insert into private.friend_spars(sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
          values(actor_id,peer_owner,actor_gladiator,peer_gladiator,at_time,at_time+interval '24 hours') returning id into row_id;
        insert into private.social_send_limits(sender_id,recipient_id,kind,created_at) values(actor_id,peer_owner,'spar',at_time);
      end if;
      status:='pending';

    when 'respond-to-spar-invite','cancel-spar-invite' then
      if spar_row.id is null or spar_row.accepted_at is not null or spar_row.expires_at<=at_time or link_row.accepted_at is null
        or (kind='cancel-spar-invite' and spar_row.sender_id<>actor_id)
        or (kind='respond-to-spar-invite' and spar_row.recipient_id<>actor_id)
        or spar_row.sender_gladiator_id is distinct from (case when spar_row.sender_id=actor_id then actor_gladiator else peer_gladiator end)
        or spar_row.recipient_gladiator_id is distinct from (case when spar_row.sender_id=actor_id then peer_gladiator else actor_gladiator end)
        then return jsonb_build_object('ok',false,'code','expired'); end if;
      row_id:=spar_row.id;
      if decision='accept' then
        combat_version:=case private.active_rules_version() when 'v1' then 'v1' when 'v2' then 'v1' when 'v3' then 'v3' when 'v4' then 'v4' end;
        first_build:=private.friend_spar_build(spar_row.sender_gladiator_id);
        second_build:=private.friend_spar_build(spar_row.recipient_gladiator_id);
        if first_build is null or second_build is null or combat_version is null then
          return jsonb_build_object('ok',false,'code','unavailable');
        end if;
        update private.friend_spars s set accepted_at=at_time,replay_expires_at=at_time+interval '168 hours',
          rules_version=combat_version,seed=encode(extensions.gen_random_bytes(32),'hex'),recipe=jsonb_build_array(first_build,second_build)
          where s.id=spar_row.id;
        status:='accepted';
      else
        insert into private.social_send_limits(sender_id,recipient_id,kind,event,created_at)
          values(spar_row.sender_id,spar_row.recipient_id,'spar','cooldown',at_time);
        delete from private.friend_spars s where s.id=spar_row.id;
        status:='closed';
      end if;
  end case;

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',row_id,'status',status));
  -- The action-cap trigger rolls the entire transaction back if the receipt would exceed today's cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

create or replace function public.dungeon_party_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; keys text[]; id_key text;
  actor_gladiator uuid; target_gladiator uuid; target_owner uuid; expected_version bigint;
  party_id uuid; invite_id uuid; target_slot bigint; dungeon text; minimum_level integer; run_mode text:='standard'; current_rules text; difficulty text;
  party_row private.dungeon_parties%rowtype; invite_row private.dungeon_party_members%rowtype;
  prior public.operation_receipts%rowtype; guard_row record;
  now_ms bigint; day_start timestamptz; digest bytea; receipt uuid:=gen_random_uuid(); result jsonb;
  result_id uuid; result_status text; raid_reason text; raid_choice boolean;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  keys:=case kind
    when 'create-dungeon-party' then array['dungeonId','slotIndex','targetGladiatorId']
    when 'invite-to-dungeon-party' then array['partyId','expectedVersion','targetGladiatorId']
    when 'answer-dungeon-party-invite' then array['inviteId','expectedVersion','decision']
    when 'cancel-dungeon-party-invite' then array['partyId','inviteId','expectedVersion']
    when 'leave-dungeon-party' then array['partyId','expectedVersion']
    when 'cancel-dungeon-party' then array['partyId','expectedVersion']
  end;
  if keys is null or not (input ?& keys) or input-(keys||array['kind','operationId']||case when kind='create-dungeon-party' then array['dungeonMode','difficulty'] else '{}'::text[] end)<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  foreach id_key in array array['partyId','inviteId','targetGladiatorId'] loop
    if input ? id_key and (jsonb_typeof(input->id_key) is distinct from 'string'
      or input->>id_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  end loop;
  if kind='create-dungeon-party' then
    dungeon:=input->>'dungeonId';
    difficulty:=input->>'difficulty';
    if input ? 'difficulty' and input->'difficulty' is distinct from '"hard"'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    run_mode:=coalesce(input->>'dungeonMode','standard');
    if (input ? 'dungeonMode' and jsonb_typeof(input->'dungeonMode') is distinct from 'string')
      or run_mode not in ('standard','challenge') then return jsonb_build_object('ok',false,'code','invalid'); end if;
    minimum_level:=private.dungeon_party_required_level(dungeon);
    if minimum_level is null or jsonb_typeof(input->'slotIndex') is distinct from 'number'
      or input->>'slotIndex' !~ '^[0-9]{1,10}$' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target_slot:=(input->>'slotIndex')::bigint;
    if target_slot not between 1 and 1876499843 or target_slot%3<>1 then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  else
    if jsonb_typeof(input->'expectedVersion') is distinct from 'number' or input->>'expectedVersion' !~ '^[1-9][0-9]{0,15}$'
      or (kind='answer-dungeon-party-invite' and coalesce(decision,'') not in ('accept','decline')) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    expected_version:=(input->>'expectedVersion')::bigint;
  end if;
  party_id:=(input->>'partyId')::uuid;
  invite_id:=(input->>'inviteId')::uuid;
  target_gladiator:=(input->>'targetGladiatorId')::uuid;
  digest:=sha256(convert_to(input::text,'UTF8'));

  -- A committed result is independent of cutoff, live friendship or the roster's current version.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=dungeon_party_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if kind<>'create-dungeon-party' then
    if kind='answer-dungeon-party-invite' then
      select m.party_id into party_id from private.dungeon_party_members m
        where m.id=invite_id and m.owner_id=actor_id and m.gladiator_id=actor_gladiator;
    end if;
    select p.slot_index into target_slot from private.dungeon_parties p where p.id=party_id
      and ((kind in ('answer-dungeon-party-invite','leave-dungeon-party') and exists(
        select 1 from private.dungeon_party_members m where m.party_id=p.id and m.owner_id=actor_id and m.gladiator_id=actor_gladiator))
        or (kind not in ('answer-dungeon-party-invite','leave-dungeon-party') and p.leader_owner_id=actor_id and p.leader_gladiator_id=actor_gladiator));
    if not found then return jsonb_build_object('ok',false,'code','expired'); end if;
  end if;

  perform pg_advisory_xact_lock_shared(1600001,1);
  perform private.lock_dungeon_party_slot(target_slot);
  if kind='create-dungeon-party' then
    select p.* into party_row from private.dungeon_parties p
      where p.leader_gladiator_id=actor_gladiator and p.slot_index=target_slot and p.status='open' for update;
  else
    select p.* into party_row from private.dungeon_parties p where p.id=party_id for update;
    dungeon:=party_row.dungeon_id;
    run_mode:=party_row.dungeon_mode;
    difficulty:=party_row.difficulty;
    minimum_level:=private.dungeon_party_required_level(dungeon);
  end if;
  raid_choice:=private.raid_level(dungeon) is not null;
  if dungeon='ironwake-redoubt' then perform private.lock_dungeon_party_slot(target_slot+1); end if;
  for guard_row in select g.owner_id from public.gladiators g
    where g.id in (actor_gladiator,target_gladiator,party_row.leader_gladiator_id) order by g.id
  loop
    perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
  end loop;
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=dungeon_party_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform 1 from public.gladiators g where g.id in (actor_gladiator,target_gladiator,party_row.leader_gladiator_id) order by g.id for update;
  if invite_id is not null then
    select m.* into invite_row from private.dungeon_party_members m where m.party_id=party_row.id and m.id=invite_id for update;
  elsif target_gladiator is not null and party_row.id is not null then
    select m.* into invite_row from private.dungeon_party_members m
      where m.party_id=party_row.id and m.gladiator_id=target_gladiator and m.status in ('pending','accepted') for update;
  end if;
  now_ms:=private.planning_now_ms();
  if now_ms>=target_slot*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
  if target_slot is distinct from private.schedule_effective_slot('afternoon',now_ms) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  current_rules:=private.active_rules_version();
  if not private.rules_at_least_v2(current_rules) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if current_rules<>'v4' and input ? 'dungeonMode' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (not raid_choice and private.pve30_dungeon_level(dungeon,current_rules) is null)
    or (raid_choice and current_rules<>'v4') or (dungeon='ironwake-redoubt' and run_mode<>'standard')
    or (run_mode='challenge' and (current_rules<>'v4' or minimum_level<17))
    then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if (kind='create-dungeon-party' or (kind='answer-dungeon-party-invite' and decision='accept'))
    and exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target_slot and b.status='planned')
    then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if raid_choice and (kind in ('create-dungeon-party','invite-to-dungeon-party') or (kind='answer-dungeon-party-invite' and decision='accept'))
    and not private.raid_admission_enabled(target_slot) then return jsonb_build_object('ok',false,'code','disabled'); end if;
  if kind='create-dungeon-party' or (kind='answer-dungeon-party-invite' and decision='accept') then
    if difficulty='hard' and (raid_choice or not private.hard_mode_available(actor_gladiator,dungeon,target_slot,current_rules))
      then return jsonb_build_object('ok',false,'code','unavailable'); end if;
    if private.raid_slot_conflict(actor_gladiator,target_slot,party_row.id)
      or (dungeon='ironwake-redoubt' and private.raid_slot_conflict(actor_gladiator,target_slot+1,party_row.id))
      then return jsonb_build_object('ok',false,'code','already-in-party'); end if;
    if dungeon='ironwake-redoubt' then
      if private.raid_tournament_conflict(actor_gladiator,target_slot) then return jsonb_build_object('ok',false,'code','tournament-conflict'); end if;
      raid_reason:=private.raid_week_refusal(actor_id,target_slot);
      if raid_reason is not null then return jsonb_build_object('ok',false,'code',raid_reason); end if;
    end if;
  end if;
  if not exists(select 1 from public.gladiators g where g.id=actor_gladiator and g.owner_id=actor_id)
    or not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if kind<>'create-dungeon-party' and party_row.status is distinct from 'open' then
    return jsonb_build_object('ok',false,'code','expired');
  end if;

  if kind in ('create-dungeon-party','invite-to-dungeon-party') then
    select g.owner_id into target_owner from public.gladiators g where g.id=target_gladiator;
    if target_owner is null or target_owner=actor_id or not private.dungeon_party_active(target_gladiator,now_ms)
      or not private.friends_are_accepted(actor_id,target_owner) then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
    if not private.dungeon_party_active(actor_gladiator,now_ms) then return jsonb_build_object('ok',false,'code','not-found'); end if;
    if (select g.level from public.gladiators g where g.id=actor_gladiator)<minimum_level then
      return jsonb_build_object('ok',false,'code','level-required');
    end if;
    if (select g.level from public.gladiators g where g.id=target_gladiator)<minimum_level then
      return jsonb_build_object('ok',false,'code','player-unavailable');
    end if;
    if party_row.id is not null and party_row.dungeon_id=dungeon and party_row.dungeon_mode=run_mode and party_row.difficulty is not distinct from difficulty and invite_row.id is not null then
      result_id:=invite_row.id;
      result_status:=invite_row.status;
    else
      if kind='create-dungeon-party' and exists(select 1 from private.dungeon_party_members m
        where m.gladiator_id=actor_gladiator and m.slot_index=target_slot and m.status='accepted') then
        return jsonb_build_object('ok',false,'code','already-in-party');
      end if;
      if (kind='create-dungeon-party' and party_row.id is not null)
        or (kind='invite-to-dungeon-party' and party_row.version is distinct from expected_version)
        or (select count(*) from private.dungeon_party_members m where m.party_id=party_row.id and m.status in ('pending','accepted'))>=3 then
        return jsonb_build_object('ok',false,'code','conflict');
      end if;
      if exists(select 1 from private.dungeon_party_members m
        where m.gladiator_id=target_gladiator and m.slot_index=target_slot and m.status='accepted') then
        return jsonb_build_object('ok',false,'code','player-unavailable');
      end if;
      day_start:=to_timestamp((now_ms-now_ms%14400000)/1000.0);
      if (select count(*) from private.social_send_limits l where l.sender_id=actor_id and l.kind='dungeon-party'
        and l.event='send' and l.created_at>=day_start and l.created_at<day_start+interval '4 hours')>=6
        or (select count(*) from private.dungeon_party_members m where m.owner_id=target_owner
          and m.slot_index=target_slot and m.status='pending')>=10 then
        return jsonb_build_object('ok',false,'code','daily-limit');
      end if;
      if kind='create-dungeon-party' then
        insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms,dungeon_mode,difficulty)
          values(actor_gladiator,actor_id,dungeon,target_slot,now_ms,run_mode,difficulty) returning id into party_id;
        insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms,accepted_at_ms)
          values(party_id,actor_gladiator,actor_id,target_slot,'accepted',now_ms,now_ms);
      else
        update private.dungeon_parties p set version=p.version+1 where p.id=party_row.id;
      end if;
      insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms)
        values(party_id,target_gladiator,target_owner,target_slot,'pending',now_ms) returning id into result_id;
      insert into private.social_send_limits(sender_id,recipient_id,kind,created_at)
        values(actor_id,target_owner,'dungeon-party',to_timestamp(now_ms/1000.0));
      result_status:='pending';
    end if;
  else
    if kind in ('answer-dungeon-party-invite','cancel-dungeon-party-invite')
      and (invite_row.status is distinct from 'pending'
        or (kind='answer-dungeon-party-invite' and (invite_row.owner_id is distinct from actor_id
          or not private.friends_are_accepted(actor_id,party_row.leader_owner_id)))) then
      return jsonb_build_object('ok',false,'code','expired');
    end if;
    if party_row.version is distinct from expected_version then return jsonb_build_object('ok',false,'code','conflict'); end if;
    case kind
      when 'answer-dungeon-party-invite' then
        result_id:=invite_row.id;
        if decision='accept' then
          if exists(select 1 from private.dungeon_party_members m
            where m.gladiator_id=actor_gladiator and m.slot_index=target_slot and m.status='accepted') then
            return jsonb_build_object('ok',false,'code','already-in-party');
          end if;
          if (select g.level from public.gladiators g where g.id=actor_gladiator)<minimum_level then
            return jsonb_build_object('ok',false,'code','level-required');
          end if;
          if not private.dungeon_party_active(actor_gladiator,now_ms)
            or not private.dungeon_party_active(party_row.leader_gladiator_id,now_ms)
            or (select g.level from public.gladiators g where g.id=party_row.leader_gladiator_id)<minimum_level
            or not exists(select 1 from private.dungeon_party_members m
              where m.party_id=party_row.id and m.gladiator_id=party_row.leader_gladiator_id and m.status='accepted')
            or exists(select 1 from private.dungeon_party_members m where m.party_id=party_row.id and m.status='accepted'
              and private.friend_pair_blocked(actor_id,m.owner_id)) then
            return jsonb_build_object('ok',false,'code','player-unavailable');
          end if;
          update private.dungeon_party_members m set status='accepted',accepted_at_ms=now_ms where m.id=invite_row.id;
          result_status:='accepted';
        else
          update private.dungeon_party_members m set status='declined',resolved_at_ms=now_ms where m.id=invite_row.id;
          result_status:='closed';
        end if;
      when 'cancel-dungeon-party-invite' then
        update private.dungeon_party_members m set status='withdrawn',resolved_at_ms=now_ms where m.id=invite_row.id;
        result_id:=invite_row.id;
        result_status:='closed';
      when 'leave-dungeon-party' then
        if actor_gladiator=party_row.leader_gladiator_id then return jsonb_build_object('ok',false,'code','conflict'); end if;
        update private.dungeon_party_members m set status='left',resolved_at_ms=now_ms where m.party_id=party_row.id
          and m.gladiator_id=actor_gladiator and m.owner_id=actor_id and m.status='accepted';
        if not found then return jsonb_build_object('ok',false,'code','expired'); end if;
        result_id:=party_row.id;
        result_status:='closed';
      when 'cancel-dungeon-party' then
        perform private.close_dungeon_party(party_row.id,now_ms);
        result_id:=party_row.id;
        result_status:='cancelled';
    end case;
    if kind<>'cancel-dungeon-party' then update private.dungeon_parties p set version=p.version+1 where p.id=party_row.id; end if;
  end if;

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',result_id,'status',result_status)||private.hard_mode_field(difficulty));
  -- The receipt trigger atomically refuses the entire command at the shared action cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

create or replace function public.dungeon_parties_read(actor_id uuid,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  now_ms bigint:=private.planning_now_ms();
  next_slot bigint:=private.schedule_effective_slot('afternoon',now_ms);
  current_slot bigint:=now_ms/4800000; actor_gladiator uuid;
  party jsonb; invites jsonb; candidates jsonb; departure jsonb; role_preview boolean;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.rules_at_least_v2(private.active_rules_version()) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  role_preview:=private.active_rules_version() in ('v3','v4') and exists(
    select 1 from private.coordinator c where c.singleton and next_slot>=c.pve_roles_from_slot);
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'partyId',p.id,'dungeonId',p.dungeon_id,
    'slotIndex',p.slot_index,'version',p.version,'inviterName',leader.name,'createdAtMs',m.invited_at_ms)
    order by m.invited_at_ms desc,m.id desc),'[]'::jsonb)
    into invites
  from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
    join public.gladiators leader on leader.id=p.leader_gladiator_id
  where m.owner_id=actor_id and m.gladiator_id=actor_gladiator and m.slot_index=next_slot
    and m.status='pending' and p.status='open' and (target_id is null or m.id=target_id)
    and private.friends_are_accepted(actor_id,p.leader_owner_id);
  if private.active_rules_version()='v4' then
    select coalesce(jsonb_agg(i.value||jsonb_build_object('dungeonMode',p.dungeon_mode)||private.hard_mode_field(p.difficulty) order by i.n),'[]'::jsonb)
      into invites from jsonb_array_elements(invites) with ordinality i(value,n)
      join private.dungeon_parties p on p.id=(i.value->>'partyId')::uuid;
  end if;
  if target_id is not null then
    if jsonb_array_length(invites)=0 then return jsonb_build_object('ok',false,'code','expired'); end if;
    return jsonb_build_object('ok',true,'value',jsonb_build_object(
      'slotIndex',next_slot,'party',null,'invites',invites,'friends','[]'::jsonb,'departure',null));
  end if;

  select jsonb_build_object('id',p.id,'dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'version',p.version,'members',(
    select jsonb_agg(jsonb_build_object('inviteId',m.id,'gladiatorId',m.gladiator_id,'name',peer.name,
      'status',case when m.gladiator_id=p.leader_gladiator_id then 'leader' else m.status end)
      ||case when role_preview and m.status='accepted' then jsonb_build_object('pveRole',nullif(private.json_project(
        private.pve_role_for_choice(m.gladiator_id,private.pve_choice_for_slot(m.gladiator_id,p.slot_index)),array['id','level']),'{}'::jsonb))
        else '{}'::jsonb end order by (m.gladiator_id=p.leader_gladiator_id) desc,m.invited_at_ms,m.id)
    from private.dungeon_party_members m join public.gladiators peer on peer.id=m.gladiator_id
    where m.party_id=p.id and m.status in ('pending','accepted')
      and not private.friend_pair_blocked(actor_id,m.owner_id)))
    into party
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
    and mine.status='accepted' and p.status='open' and not private.friend_pair_blocked(actor_id,p.leader_owner_id);

  if private.active_rules_version()='v4' and party is not null then
    party:=party||(select jsonb_build_object('dungeonMode',p.dungeon_mode)||private.hard_mode_field(p.difficulty) from private.dungeon_parties p where p.id=(party->>'id')::uuid);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',peer.id,'name',peer.name,'level',peer.level)
    order by lower(peer.name),peer.id),'[]'::jsonb) into candidates
  from private.friend_links f join public.gladiators peer
    on peer.owner_id=(case when f.owner_low=actor_id then f.owner_high else f.owner_low end)
  where actor_id in (f.owner_low,f.owner_high) and f.accepted_at is not null
    and private.friend_eligible(peer.id) and not private.friend_pair_blocked(actor_id,peer.owner_id);

  select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,
    'activityId',case when a.status in ('active','completed') and run_member.activity_id is not null then a.id end,
    'status',case
      when a.status in ('active','completed') and run_member.activity_id is not null then
        case when exists(select 1 from jsonb_array_elements(j.input->'pinnedParties'->'groups') pin
          where (pin.value->'activityIds') ? a.id::text) then 'entering' else 'regrouped' end
      when a.status in ('active','completed') or b.status='complete' then 'rest'
      else 'preparing' end)
    ||private.hard_mode_field(p.difficulty)
    ||case when a.published_at_ms<=now_ms and a.rest_reason='hard-locked' then '{"restReason":"hard-locked"}'::jsonb
      when a.published_at_ms<=now_ms and p.difficulty='hard' and a.dungeon_challenge_fallback then '{"challengeFallback":true}'::jsonb
      else '{}'::jsonb end
    ||case when b.status='complete' and a.status in ('active','completed') and run_member.activity_id is not null
      and b.pve_version='pve-v1' then jsonb_build_object('members',(
        select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',entry.value->'gladiatorId','name',entry.value->'name',
          'pveRole',nullif(private.json_project(nullif(frozen.snapshot->'pve'->'role','null'::jsonb),array['id','level']),'{}'::jsonb))
          order by entry.n),'[]'::jsonb)
        from jsonb_array_elements(run.assignment->'seats') with ordinality entry(value,n)
        join private.activity_snapshots frozen on frozen.activity_id=(entry.value->>'activityId')::uuid
        join public.gladiators peer on peer.id=(entry.value->>'gladiatorId')::uuid
        where entry.value->>'kind'='human' and not private.friend_pair_blocked(actor_id,peer.owner_id))) else '{}'::jsonb end
    into departure
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    left join private.boundaries b on b.slot_index=p.slot_index
    left join public.activities a on a.slot_index=p.slot_index and a.gladiator_id=actor_gladiator
    left join private.dungeon_run_members run_member on run_member.activity_id=a.id
    left join private.dungeon_runs run on run.run_id=run_member.run_id
    left join private.jobs j on j.id=run.grouping_job_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=current_slot
    and mine.status='accepted' and p.status='open';

  -- The original departure query owns normal dungeon assignments. Raid reservations use the same public party consent.
  if departure is null or departure->>'dungeonId' in ('ironwake-redoubt','cinder-aerie') then
    select jsonb_build_object('dungeonId',b.content,'slotIndex',b.slot_index,
      'activityId',case when a.published_at_ms<=now_ms and a.resolved_kind='raid' then a.id end,
      'status',case when a.published_at_ms<=now_ms and a.resolved_kind='raid' then 'entering'
        when a.published_at_ms<=now_ms then 'rest' else 'preparing' end)
      into departure
    from private.dungeon_party_members mine join private.raid_bookings b on b.party_id=mine.party_id
    join private.dungeon_parties p on p.id=b.party_id
    left join public.activities a on a.gladiator_id=mine.gladiator_id and a.slot_index=current_slot
    where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.status='accepted' and p.status='open'
      and (b.slot_index=current_slot or (b.content='ironwake-redoubt' and b.slot_index=current_slot-1 and b.status='started'
        and exists(select 1 from private.raid_runs r join private.raid_run_members m on m.run_id=r.id
          where r.booking_id=b.id and m.gladiator_id=actor_gladiator)))
    order by b.slot_index desc limit 1;
  end if;
  if departure is null and party is null then
    select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'activityId',null,'status','cancelled')||private.hard_mode_field(p.difficulty)
      into departure
    from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
      and mine.status='cancelled' and mine.accepted_at_ms is not null and p.status='cancelled'
    order by p.cancelled_at_ms desc,p.id limit 1;
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object(
    'slotIndex',next_slot,'party',party,'invites',invites,'friends',candidates,'departure',departure)
    ||case when role_preview then jsonb_build_object('ownPveRole',nullif(private.json_project(
      private.pve_role_for_choice(actor_gladiator,private.pve_choice_for_slot(actor_gladiator,next_slot)),array['id','level']),'{}'::jsonb))
      else '{}'::jsonb end);
end $$;

create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; booking_id uuid; booking_week_start bigint; selected record; plan_origin jsonb; raid_cost bigint; raid_segment integer;
begin
  select * into b from private.boundaries where slot_index=target;
  -- A multi-slot coordinator transaction can already hold an account guard from an earlier phase.
  -- Try the slot without waiting. The existing phase barrier retries the freeze on contention.
  if target%3=1 and private.rules_at_least_v2(b.rules_version)
    and not private.lock_dungeon_party_slot(target,false) then return 'extension'; end if;
  if ((target%3=1 and b.raid_recipe_version=1) or (target%3=2 and exists(select 1 from private.raid_runs r
    where r.content='ironwake-redoubt' and r.start_slot_index=target-1))) and not
    private.lock_dungeon_party_slot(target+case when target%3=1 then 1 else 0 end,false) then return 'extension'; end if;
  for m in select bm.gladiator_id,bm.owner_id from private.boundary_members bm where bm.slot_index=target
    and not exists(select 1 from public.activities a where a.gladiator_id=bm.gladiator_id and a.slot_index=target) order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    select * into g from public.gladiators where id=m.gladiator_id for update;
    select j.* into preparation from private.jobs j where j.dedupe_key='prepare:'||target||':'||m.gladiator_id and j.status='completed';
    prep:=preparation.result;
    if private.rules_at_least_v2(b.rules_version) and (preparation.rules_version is distinct from b.rules_version
      or preparation.slot_index is distinct from target or not private.valid_preparation(preparation.id,prep)) then
      raise exception 'invalid boundary preparation';
    end if;
    select d.directive into bot_directive from private.bot_slot_duty d where d.slot_index=target and d.gladiator_id=m.gladiator_id;
    selected_party:=null; party_leader:=null; booking_id:=null; booking_week_start:=null; plan_origin:=null;
    if bot_directive is null then
      select r.* into selected from private.resolve_schedule_slot(m.gladiator_id,m.owner_id,target,b.rules_version,b.rotations_enabled) r;
      schedule_version:=selected.schedule_version; choice:=selected.choice;
      selected_party:=selected.party_id; party_leader:=selected.party_leader;
      booking_id:=selected.deep_booking_id; booking_week_start:=selected.deep_week_start;
      if b.rotations_enabled then
        plan_origin:=jsonb_build_object('source',selected.source,'revision',selected.source_revision,
          'rotationDay',selected.rotation_day,'baseChoice',selected.base_choice,'dayChoice',selected.day_choice);
      end if;
    else
      -- Bot Arena intent resolves with the same affordability check, outside the human pairing pool.
      schedule_version:=1;
      choice:=jsonb_build_object('kind',case when bot_directive in ('on-call','training') then 'training'
        when bot_directive='arena' then 'arena' else 'rest' end);
    end if;
    if schedule_version is null or choice is null or prep is null then raise exception 'missing boundary input'; end if;
    raid_segment:=case when choice->>'kind'='raid' then (choice->>'segment')::integer end;
    raid_cost:=case raid_segment when 1 then ceil((case when choice->>'content'='ironwake-redoubt' then 60 else 40 end)
      * (1+(prep->'derived'->>'overload')::double precision))::bigint when 2 then 0 end;
    -- SQL34 B3: the build's health-potion share and the units held, frozen at the cutoff (v3 only, never a bot's).
    potion:=case when bot_directive is null and raid_segment is distinct from 2 then private.frozen_health_potion(m.gladiator_id,b.rules_version) end;
    -- Task 9b: the fights can drink at most the requested kind's most (an Arena choice on a tournament evening, opted in at the cutoff,
    -- may enter a bracket); the frozen count is min(held, that most), the units set aside below, and a most of 0 freezes nothing.
    if potion is not null then
      most:=case when raid_segment=1 then case when choice->>'content'='ironwake-redoubt' then 5 else 4 end
        when choice->>'kind'='arena' and private.economy_tournament_slot(target) and g.tournament_opt_in
        then greatest(private.health_potion_most('arena',null),private.health_potion_most('tournament',null))
        else private.health_potion_most(choice->>'kind',null) end;
      potion:=case when most>0 then jsonb_set(potion,'{count}',to_jsonb(least((potion->>'count')::bigint,most))) end;
    end if;
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,schedule_version,status)
      values(m.gladiator_id,target,target*4800000,(target+1)*4800000,choice,schedule_version,'preparing') returning id into activity;
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version,plan_origin) values(activity,jsonb_build_object(
      'activityId',activity,'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
      'choice',choice,'scheduleVersion',schedule_version,'build',(prep->'snapshot')-'targetPriority','derived',prep->'derived','costs',
      (prep->'costs')||case when raid_cost is null then '{}'::jsonb else jsonb_build_object('raid',raid_cost) end,
      'trainingPoints',prep->'trainingPoints','starting',jsonb_build_object(
        'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'level',g.level,'xp',g.xp,
        'earnedPoints',g.earned_points,'unspentPoints',g.unspent_points,'league',g.league,'rating',g.rating,
        'peakStrength',g.peak_strength,'tournamentOptIn',g.tournament_opt_in))
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
      ||case when b.rules_version='v4' then jsonb_build_object('progressionPolicy','pve30',
        'contentCatalogVersion','v2') else '{}'::jsonb end
      ||case when choice ? 'difficulty' then jsonb_build_object('hardModeEligible',
        coalesce(choice->'difficulty'='"hard"'::jsonb and b.rules_version='v4' and b.pve_version='pve-v1' and target%3=1
          and private.hard_mode_unlocked(m.gladiator_id,coalesce(choice->>'dungeonId',choice->>'depth')),false)) else '{}'::jsonb end
      ||case when booking_id is not null then jsonb_build_object('deepBookingId',booking_id,'deepWeekStartMs',booking_week_start) else '{}'::jsonb end
      ||case when selected_party is not null then jsonb_build_object('dungeonPartyId',selected_party,
        'dungeonPartyLeader',party_leader) else '{}'::jsonb end
      ||case when bot_directive is not null then jsonb_build_object('botDirective',bot_directive) else '{}'::jsonb end
      ||case when bot_directive='arena' then jsonb_build_object('botArena',jsonb_build_object('name',g.name,
        'snapshot',prep->'arenaFighter','strengthCents',(prep->>'arenaStrength')::numeric*100)) else '{}'::jsonb end
      ||case when potion is not null then jsonb_build_object('healthPotion',potion) else '{}'::jsonb end
      ||case when b.pve_version='pve-v1' and bot_directive is null and (choice->>'kind' in ('expedition','dungeon','deep') or raid_segment=1)
        then jsonb_build_object('pve',private.pve_snapshot(m.gladiator_id,target,g.level::integer,prep->'snapshot',b.rules_version)) else '{}'::jsonb end
       ||case when b.dungeon_targeting_version=1 and bot_directive is null and (choice->>'kind'='dungeon' or raid_segment=1) then
         jsonb_build_object('dungeonTargetingVersion',1,'targetPriority',coalesce(prep->'snapshot'->'targetPriority','"lowest-health"'::jsonb))
         else '{}'::jsonb end,
      encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,plan_origin);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with chosen as (
    select a.id,a.gladiator_id,a.slot_index,a.requested,s.snapshot,s.rules_version,case when private.rules_at_least_v2(s.rules_version) and a.requested->>'kind'='training'
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind,
      case when a.requested ? 'difficulty' and (a.requested->'difficulty' is distinct from '"hard"'::jsonb
        or s.snapshot->'hardModeEligible' is distinct from 'true'::jsonb)
        then 'hard-locked'
      when s.plan_origin is not null and a.requested->>'kind' is distinct from 'raid' then private.rotation_entry_reason(a.requested,private.slot_phase(target),s.rules_version,
        (s.snapshot->'starting'->>'level')::bigint,(s.snapshot->>'deepBookingId')::uuid) end as rest_reason
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,c.requested,c.rules_version,c.rest_reason,case
      when c.rest_reason is not null then null
      when c.kind='raid' and ((c.requested->'segment'='1'::jsonb and not private.raid_ready(c.gladiator_id,c.requested,c.slot_index))
        or (c.requested->'segment'='2'::jsonb and not private.raid_continuing(c.gladiator_id,c.slot_index))) then null
      when c.kind='dungeon' and (c.rules_version='v4' or c.snapshot ? 'dungeonPartyId') and not coalesce(
        (c.snapshot->'starting'->>'level')::integer>=private.pve30_dungeon_level(c.requested->>'dungeonId',c.rules_version),false)
        then null
      when c.kind='expedition' and c.rules_version='v4' and not coalesce(
        (c.snapshot->'starting'->>'level')::integer>=private.pve30_expedition_level(c.requested->>'expeditionId','v4'),false)
        then null
      when c.kind='deep' and (c.rules_version is distinct from 'v4' or c.requested->'depth' not in ('15','20','25','30')
        or (c.snapshot->'starting'->>'level')::integer<(c.requested->>'depth')::integer
        or not exists(select 1 from private.deep_bookings b where b.id=(c.snapshot->>'deepBookingId')::uuid and b.status='planned'
          and not exists(select 1 from private.deep_attempts a where a.owner_id=b.owner_id and a.week_start_ms=b.week_start_ms)))
        then null
      when private.rules_at_least_v2(c.rules_version) then (c.snapshot->'costs'->>c.kind)::numeric::bigint
      when c.kind<>'dungeon' then (c.snapshot->'costs'->>c.kind)::bigint end as cost,
      (c.snapshot->'starting'->'stamina'->>'current')::bigint as stamina
    from chosen c
  ), resolved as (
    select p.*,case when p.rest_reason is not null then true
      when (p.kind in ('dungeon','deep','raid') or (p.kind='expedition' and p.rules_version='v4')) and p.cost is null then true
      else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,rest_reason=r.rest_reason,stamina_debit=case when r.fallback then 0 else r.cost end,
    dungeon_mode=case when r.kind='dungeon' and not r.fallback and r.rules_version='v4'
      then coalesce(r.requested->>'dungeonMode','standard') end
  from resolved r where r.id=a.id;
  return null;
end $$;

create or replace function private.boundary_start(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare a record; now_ms bigint:=private.planning_now_ms();
begin
  -- Check every member before any debit so an unsupported executor never leaves a partially started slot.
  if exists(select 1 from public.activities x where x.slot_index=target and x.status='preparing' and not private.activity_executor_ready(x.resolved_kind)) then
    return 'integration';
  end if;
  -- Exception 1: a member's jobs can reference another member's rows (an Arena battle job is anchored to side 0, whichever
  -- side comes first), so every account lock is held before the first such foreign key takes KEY SHARE on those rows.
  -- Task 23.8: the characters resting at this boundary take their account locks in the same gladiator-ordered pass.
  for a in select locked.owner_id from (
      select bm.gladiator_id,bm.owner_id from public.activities x
        join private.boundary_members bm on bm.slot_index=target and bm.gladiator_id=x.gladiator_id
        where x.slot_index=target and x.status='preparing'
      union all
      select g.id,g.owner_id from public.character_rests r join public.gladiators g on g.id=r.gladiator_id
        where r.through_slot=target and g.processed_slot_index=target-1
          and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      union all
      select g.id,g.owner_id from private.bot_slot_duty d join public.gladiators g on g.id=d.gladiator_id
        where d.slot_index=target and d.directive='off-duty' and g.processed_slot_index=target-1) locked
    order by locked.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(a.owner_id::text,0));
  end loop;
  perform private.raid_start_bookings(target);
  for a in select x.id,x.gladiator_id,x.stamina_debit,x.debited,bm.owner_id from public.activities x
    join private.boundary_members bm on bm.slot_index=target and bm.gladiator_id=x.gladiator_id
    where x.slot_index=target and x.status='preparing' order by x.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(a.owner_id::text,0));
    perform 1 from public.gladiators where id=a.gladiator_id for update;
    perform private.pve30_bind_deep(a.id,private.planning_now_ms());
    if not a.debited then update public.gladiators set stamina_current=stamina_current-a.stamina_debit where id=a.gladiator_id; end if;
    perform private.prepare_activity_jobs(a.id);
    update public.activities set debited=true,status='active',published_at_ms=now_ms where id=a.id;
    update public.gladiators set processed_slot_index=target where id=a.gladiator_id and processed_slot_index=target-1;
  end loop;
  -- Task 23.8: a resting character's checkpoint advances with the cohort's.
  update public.gladiators g set processed_slot_index=target from public.character_rests r
    where r.gladiator_id=g.id and r.through_slot=target and g.processed_slot_index=target-1
      and not exists(select 1 from private.bots b where b.gladiator_id=g.id);
  update public.gladiators g set processed_slot_index=target from private.bot_slot_duty d
    where d.gladiator_id=g.id and d.slot_index=target and d.directive='off-duty' and g.processed_slot_index=target-1;
  return private.boundary_published(target);
end $$;

create or replace function private.activity_executor_ready(kind text) returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(kind in ('training','rest','expedition','arena','tournament','dungeon','deep','raid'),false)
$$;

create or replace function private.health_potion_most(kind text, rounds integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case health_potion_most.kind when 'expedition' then 3 when 'dungeon' then 4 when 'deep' then 4 when 'arena' then 3
    when 'tournament' then coalesce(health_potion_most.rounds,30) else 0 end
$$;

create or replace function private.grouping_input(target bigint,dungeon text,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with scope as (select split_part(dungeon,':',1) as destination,
    case when split_part(dungeon,':',2)='challenge' or split_part(dungeon,':',3)='challenge' then 'challenge' else 'standard' end as mode,
    nullif(split_part(dungeon,':',2),'')='hard' as hard),
  eligible as (
    select a.id as activity_id,a.gladiator_id,g.name,s.snapshot
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      join public.gladiators g on g.id=a.gladiator_id cross join scope sc
    where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=sc.destination and s.rules_version=rules and coalesce(a.dungeon_mode,'standard')=sc.mode
      and coalesce(s.snapshot->'choice'->>'difficulty'='hard',false)=coalesce(sc.hard,false)
  ), pinned as (
    select array_agg(e.activity_id order by e.activity_id) as activity_ids,
      (array_agg(e.activity_id order by e.activity_id) filter(where e.snapshot->'dungeonPartyLeader'='true'::jsonb))[1] as leader_activity_id
    from eligible e where e.snapshot ? 'dungeonPartyId'
    group by e.snapshot->>'dungeonPartyId' having count(*) between 2 and 3
  ), pins as (
    select jsonb_agg(jsonb_build_object('activityIds',p.activity_ids,'leaderActivityId',p.leader_activity_id)
      order by p.activity_ids[1]) as groups from pinned p
  )
  select jsonb_build_object('kind','dungeon-grouping','slotIndex',target,'dungeonId',split_part(dungeon,':',1),'rulesVersion',rules,
    'entrants',(select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',e.gladiator_id,'activityId',e.activity_id,'name',e.name,
      'level',e.snapshot->'starting'->'level','build',e.snapshot->'build')
      ||case when e.snapshot ? 'dungeonTargetingVersion' then jsonb_build_object('targetPriority',e.snapshot->'targetPriority')
        else '{}'::jsonb end order by e.gladiator_id),'[]'::jsonb) from eligible e))
    ||case when exists(select 1 from private.boundaries b where b.slot_index=target and b.rules_version=rules
      and b.dungeon_targeting_version=1) then '{"dungeonTargetingVersion":1}'::jsonb else '{}'::jsonb end
    ||private.hard_mode_field(case when split_part(dungeon,':',2)='hard' then 'hard' end)
    ||case when split_part(dungeon,':',2)='challenge' or split_part(dungeon,':',3)='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when pins.groups is not null then jsonb_build_object('pinnedParties',jsonb_build_object('version',1,'groups',pins.groups))
      else '{}'::jsonb end
  from pins
$$;

create or replace function private.boundary_pair(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; season bigint; l text; now_ms bigint:=private.planning_now_ms(); seed text; input jsonb; dungeon text; has_arena boolean;
  required_level integer; grouping_key text; run_mode text; hard boolean; humans integer; automatic_humans integer; pool jsonb; chosen uuid[]; used uuid[]:='{}'::uuid[];
begin
  select * into b from private.boundaries where slot_index=target;
  select exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and not (s.snapshot ? 'botDirective')
    and (a.resolved_kind='arena' or (private.rules_at_least_v2(b.rules_version) and a.requested->>'kind'='arena' and a.resolved_kind='rest'))) into has_arena;
  if not has_arena and not exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing'
    and a.resolved_kind='dungeon') then return null; end if;
  if has_arena then
    season:=private.season_index(target);
    if season is null then return 'epoch'; end if;
    for l in select distinct s.snapshot->'starting'->>'league' from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      where a.slot_index=target and a.status='preparing' and not (s.snapshot ? 'botDirective')
        and (a.resolved_kind='arena' or (private.rules_at_least_v2(b.rules_version) and a.requested->>'kind'='arena' and a.resolved_kind='rest'))
        and not exists(select 1 from private.jobs j where j.dedupe_key='pair:'||target||':'||(s.snapshot->'starting'->>'league')) loop
      seed:=encode(extensions.gen_random_bytes(32),'hex');
      input:=jsonb_set(private.pairing_input(target,l,season,b.rules_version),'{tournament,bracketSeed}',
        to_jsonb(encode(extensions.digest(seed||':bracket','sha256'),'hex')));
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','pair:'||target||':'||l,target,null,null,input,seed,b.rules_version,now_ms)
        on conflict (dedupe_key) do nothing;
    end loop;
  end if;
  if private.rules_at_least_v2(b.rules_version) and not exists(select 1 from private.jobs j where j.slot_index=target and j.kind='pair'
    and j.input->>'kind'='dungeon-grouping') then
    -- The coordinator commits all grouping jobs together.
    if b.rules_version='v4' then
      with willing as (
        select a.id,a.requested->>'dungeonId' as dungeon,s.snapshot->>'dungeonPartyId' as pinned_party,
          count(*) over(partition by a.requested->>'dungeonId',s.snapshot->'choice'->>'difficulty',s.snapshot->>'dungeonPartyId') as cohort
        from public.activities a join private.activity_snapshots s on s.activity_id=a.id
        where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon' and a.dungeon_mode='challenge'
      )
      update public.activities a set dungeon_mode='standard',dungeon_challenge_fallback=true
        from willing w where a.id=w.id and w.cohort=1;
    end if;
    -- Resume the same batch, even after one pool has been accepted.
    -- Hardest first gives the only level-12 bot to Troll Hall when eligible. Each dungeon uses the global vacancy cap.
    for dungeon,required_level,run_mode,hard in
      select d.id,d.required_level,m.mode,h.hard from (values (1,'skychain-bastion',27),(2,'ashvault-foundry',22),
        (3,'siltgate-cistern',17),(4,'troll-hall',12),(5,'raider-stronghold',7),(6,'wolf-den',3)) d(priority,id,required_level)
      cross join (values ('standard'),('challenge')) m(mode)
      cross join (values (false),(true)) h(hard)
      where ((d.required_level<17 and m.mode='standard') or (d.required_level>=17 and b.rules_version='v4'))
        and (not h.hard or (b.rules_version='v4' and b.pve_version='pve-v1'))
      order by h.hard,d.priority,m.mode desc loop
      grouping_key:=dungeon||case when hard then ':hard' else '' end||case when run_mode='challenge' then ':challenge' else '' end;
      input:=private.grouping_input(target,grouping_key,b.rules_version);
      humans:=jsonb_array_length(input->'entrants');
      continue when humans=0;
      select humans-coalesce(sum(jsonb_array_length(pin.value->'activityIds')),0)::integer into automatic_humans
        from jsonb_array_elements(input->'pinnedParties'->'groups') pin;
      select coalesce(jsonb_agg(candidate.entry order by candidate.id),'[]'::jsonb),coalesce(array_agg(candidate.id),'{}') into pool,chosen
      from (
        select a.gladiator_id as id,jsonb_build_object('gladiatorId',a.gladiator_id,'activityId',a.id,'name',g.name,
          'level',s.snapshot->'starting'->'level','role',d.role) as entry
        from private.bot_slot_duty d join public.activities a on a.slot_index=d.slot_index and a.gladiator_id=d.gladiator_id
        join private.activity_snapshots s on s.activity_id=a.id join public.gladiators g on g.id=a.gladiator_id
        where run_mode='standard' and d.slot_index=target and d.directive='on-call' and a.status='preparing' and s.rules_version=b.rules_version
          and a.gladiator_id<>all(used) and (s.snapshot->'starting'->>'level')::int>=required_level
          and (s.snapshot->'starting'->'stamina'->>'current')::bigint>=(s.snapshot->'costs'->>'dungeon')::numeric
        -- Selected bots must fit the automatic rosters even when all of them form one strength band.
        order by a.gladiator_id limit least(3*((humans+2)/3)-humans,3*((automatic_humans+2)/3)-automatic_humans)
      ) candidate;
      used:=used||chosen;
      if jsonb_array_length(pool)>0 then input:=input||jsonb_build_object('bots',pool); end if;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','party:'||target||':'||grouping_key,target,null,null,input,encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,now_ms)
        on conflict (dedupe_key) do nothing;
    end loop;
  end if;
  if exists(select 1 from private.jobs j where j.kind='pair' and j.slot_index=target and j.status='operator') then return 'operator'; end if;
  if exists(select 1 from private.jobs j where j.kind='pair' and j.slot_index=target and j.status<>'completed') then return 'pairing'; end if;
  if has_arena then
    -- Only entries written by accepted complete pairing jobs may promote a preliminary Rest.
    update public.activities a set resolved_kind='tournament',
      stamina_debit=case when private.rules_at_least_v2(t.rules_version) then 0 else (s.snapshot->'costs'->>'tournament')::bigint end,
      fallback=case when private.rules_at_least_v2(t.rules_version) then false else a.fallback end
      from private.tournament_entries e join private.tournaments t on t.id=e.tournament_id join private.activity_snapshots s on s.activity_id=e.activity_id
      where t.slot_index=target and a.id=e.activity_id and a.status='preparing'
        and (a.resolved_kind='arena' or (private.rules_at_least_v2(t.rules_version) and private.rules_at_least_v2(s.rules_version) and a.resolved_kind='rest'));
    if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='arena'
      and not exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.snapshot->>'botDirective'='arena')
      and not exists(select 1 from private.arena_assignment_sides x where x.activity_id=a.id)) then
      raise exception 'unpaired arena entrant';
    end if;
    if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='tournament'
      and not exists(select 1 from private.tournament_entries e where e.activity_id=a.id)) then
      raise exception 'unbracketed tournament entrant';
    end if;
  end if;
  if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
    and not exists(select 1 from private.bot_slot_duty d where d.slot_index=target and d.gladiator_id=a.gladiator_id and d.directive='on-call')
    and not exists(select 1 from private.dungeon_run_members m where m.activity_id=a.id)) then
    raise exception 'ungrouped dungeon entrant';
  end if;
  return null;
end $$;

create or replace function private.accept_grouping(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; dungeon text; expected jsonb; scoped jsonb; entrant jsonb; pool jsonb; next_bot integer:=0;
  run jsonb; seat jsonb; run_number bigint; seat_number bigint; gid text;
  seen text[]:='{}'::text[]; has_human boolean; has_filler boolean; now_ms bigint;
  mode text; grouping_key text; human_count integer; expected_runs integer; pinned_seats integer; pins jsonb; pin jsonb; pin_size integer; supplied_humans jsonb; targeting jsonb; frozen_targeting jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found or j.kind is distinct from 'pair' or not private.rules_at_least_v2(j.rules_version)
    or j.gladiator_id is not null or j.activity_id is not null or j.slot_index%3<>1
    or j.input->>'kind' is distinct from 'dungeon-grouping' or j.input->'slotIndex' is distinct from to_jsonb(j.slot_index)
    or j.input->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(j.input->'entrants') is distinct from 'array'
    or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'runs') is distinct from 'array' then return false; end if;
  dungeon:=j.input->>'dungeonId';
  mode:=coalesce(j.input->>'dungeonMode','standard');
  grouping_key:=dungeon||case when j.input->>'difficulty'='hard' then ':hard' else '' end||case when mode='challenge' then ':challenge' else '' end;
  pool:=coalesce(j.input->'bots','[]'::jsonb);
  if jsonb_typeof(pool) is distinct from 'array' then return false; end if;
  if private.pve30_dungeon_level(dungeon,j.rules_version) is null or mode not in ('standard','challenge')
    or (j.input ? 'difficulty' and (j.rules_version<>'v4' or j.input->'difficulty' is distinct from '"hard"'::jsonb))
    or (mode='challenge' and (j.rules_version<>'v4' or private.pve30_dungeon_level(dungeon,j.rules_version)<17
      or jsonb_array_length(pool)>0))
    or j.dedupe_key is distinct from 'party:'||j.slot_index||':'||grouping_key
    or result-'runs'<>'{}'::jsonb or jsonb_array_length(result->'runs') not between 1 and jsonb_array_length(j.input->'entrants')
    then return false; end if;

  select to_jsonb(b.dungeon_targeting_version) into frozen_targeting from private.boundaries b
    where b.slot_index=j.slot_index and b.rules_version=j.rules_version;
  targeting:=j.input->'dungeonTargetingVersion';
  if targeting is distinct from frozen_targeting
    or (targeting is not null and (targeting<>'1'::jsonb or j.rules_version not in ('v3','v4'))) then return false; end if;
  -- Retained jobs omit this extension. New pinned jobs must agree with phase-6 survivors.
  if j.input ? 'pinnedParties' then
    if (j.input->'pinnedParties') is distinct from (private.grouping_input(j.slot_index,grouping_key,j.rules_version)->'pinnedParties')
      then return false; end if;
    pins:=j.input->'pinnedParties'->'groups';
    if jsonb_array_length(result->'runs')<jsonb_array_length(pins) then return false; end if;
  end if;

  if mode='challenge' then
    select coalesce(sum(jsonb_array_length(value->'activityIds')),0)::integer into pinned_seats
      from jsonb_array_elements(coalesce(pins,'[]'::jsonb));
    expected_runs:=coalesce(jsonb_array_length(pins),0)+(jsonb_array_length(j.input->'entrants')-pinned_seats+2)/3;
    if jsonb_array_length(result->'runs')<>expected_runs then return false; end if;
  end if;

  -- The job froze names. Compare its identities/builds/levels to the preparing activity snapshots, never the live build or name.
  select coalesce(jsonb_object_agg(value->>'gladiatorId',value),'{}'::jsonb) into expected
    from jsonb_array_elements(j.input->'entrants') where jsonb_typeof(value->'gladiatorId')='string'
      and jsonb_typeof(value->'name')='string';
  if (select count(*) from jsonb_object_keys(expected))<>jsonb_array_length(j.input->'entrants') then return false; end if;
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,
    'level',s.snapshot->'starting'->'level','build',s.snapshot->'build')
    ||case when s.snapshot ? 'dungeonTargetingVersion' then jsonb_build_object('dungeonTargetingVersion',s.snapshot->'dungeonTargetingVersion',
      'targetPriority',s.snapshot->'targetPriority') else '{}'::jsonb end),'{}'::jsonb) into scoped
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=j.slot_index and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=j.rules_version
      and coalesce(a.dungeon_mode,'standard')=mode
      and s.snapshot->'choice'->'difficulty' is not distinct from j.input->'difficulty';

  -- Validate the whole proposal before the first insert, including a bad seat in a later run.
  for run,run_number in select value,ordinality from jsonb_array_elements(result->'runs') with ordinality loop
    if jsonb_typeof(run) is distinct from 'object' or jsonb_typeof(run->'seats') is distinct from 'array' then return false; end if;
    if run-array['runId','seats','dungeonMode','dungeonTargetingVersion','difficulty']<>'{}'::jsonb
      or run->'difficulty' is distinct from j.input->'difficulty'
      or run->'dungeonTargetingVersion' is distinct from targeting
      or (j.rules_version<>'v4' and run ? 'dungeonMode')
      or (run ? 'dungeonMode' and run->>'dungeonMode' is distinct from mode) or jsonb_array_length(run->'seats')<>3
      or run->'runId' is distinct from to_jsonb('dungeon:'||j.slot_index||':'||grouping_key||':'||run_number) then return false; end if;
    pin:=pins->((run_number-1)::integer);
    pin_size:=coalesce(jsonb_array_length(pin->'activityIds'),0);
    if pin is not null then
      select jsonb_agg(pinned.value->'activityId' order by (pinned.value->>'activityId') collate "C") into supplied_humans
        from jsonb_array_elements(run->'seats') pinned where pinned.value->>'kind'='human';
      if supplied_humans is distinct from pin->'activityIds'
        or (pin->>'leaderActivityId' is not null and run->'seats'->0->>'activityId' is distinct from pin->>'leaderActivityId')
        or (pin_size=2 and run->'seats'->2->>'kind' is distinct from 'hireling') then return false; end if;
    end if;
    has_human:=false;
    human_count:=0;
    has_filler:=false;
    for seat,seat_number in select value,ordinality from jsonb_array_elements(run->'seats') with ordinality loop
      if jsonb_typeof(seat) is distinct from 'object' or seat->'seat' is distinct from to_jsonb(seat_number-1) then return false; end if;
      if seat->>'kind'='human' then
        if has_filler or jsonb_typeof(seat->'gladiatorId') is distinct from 'string' then return false; end if;
        gid:=seat->>'gladiatorId';
        entrant:=expected->gid;
        if entrant is null or gid=any(seen) or seat-array['kind','seat'] is distinct from entrant
          or (scoped->gid)->'dungeonTargetingVersion' is distinct from targeting
          or (targeting is not null and not coalesce(entrant->'targetPriority' in ('"lowest-health"'::jsonb,'"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false))
          or (targeting is null and entrant ? 'targetPriority')
          or entrant-array['gladiatorId','name'] is distinct from (scoped->gid)-'dungeonTargetingVersion' then return false; end if;
        seen:=array_append(seen,gid);
        has_human:=true;
        human_count:=human_count+1;
      elsif seat->>'kind'='bot' then
        gid:=seat->>'gladiatorId';
        if not has_human or seat ? 'targetPriority' or gid=any(seen) or pool->next_bot is null or seat-array['kind','seat'] is distinct from pool->next_bot
          or not exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
            where a.id::text=seat->>'activityId' and a.gladiator_id::text=gid and a.slot_index=j.slot_index and a.status='preparing'
              and a.resolved_kind in ('rest','training') and s.snapshot->>'botDirective'='on-call' and s.rules_version=j.rules_version)
          then return false; end if;
        seen:=array_append(seen,gid);
        next_bot:=next_bot+1;
        has_filler:=true;
      elsif seat->>'kind'='hireling' then
        if not has_human or (pin is null and next_bot<jsonb_array_length(pool)) or seat-array['kind','seat','role']<>'{}'::jsonb or seat->>'role' is null
          or seat->>'role' not in ('guard','striker','skirmisher') then return false; end if;
        has_filler:=true;
      else return false;
      end if;
    end loop;
    if not has_human or (mode='challenge' and human_count<2) then return false; end if;
  end loop;
  if next_bot<>jsonb_array_length(pool) or cardinality(seen)-next_bot<>jsonb_array_length(j.input->'entrants') then return false; end if;

  now_ms:=private.planning_now_ms();
  for run in select value from jsonb_array_elements(result->'runs') loop
    insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms,dungeon_mode)
      values(run->>'runId',j.id,j.slot_index,dungeon,encode(extensions.digest(j.seed||':'||(run->>'runId'),'sha256'),'hex'),run,now_ms,mode);
    insert into private.dungeon_run_members(activity_id,run_id,seat)
      select (value->>'activityId')::uuid,run->>'runId',(ordinality-1)::smallint
      from jsonb_array_elements(run->'seats') with ordinality where value->>'kind'='human';
  end loop;
  -- The accepted pool is immutable. Replace the preliminary Training/Rest price, retaining the original request and snapshot.
  update public.activities a set resolved_kind='dungeon',stamina_debit=(s.snapshot->'costs'->>'dungeon')::numeric::bigint,fallback=false
    from jsonb_array_elements(pool) bot join private.activity_snapshots s on s.activity_id=(bot->>'activityId')::uuid
    where a.id=s.activity_id;
  return true;
end $$;

create or replace function private.valid_preparation(job uuid,result jsonb) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare j private.jobs%rowtype; k text; v jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found then return false; end if;
  if jsonb_typeof(result) is distinct from 'object' or result->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(result->'snapshot') is distinct from 'object' or jsonb_typeof(result->'derived') is distinct from 'object'
    or jsonb_typeof(result->'costs') is distinct from 'object' then return false; end if;
  -- Type guards precede enumeration and casts; SQL expression evaluation order is not a validation boundary.
  if j.rules_version='v4' then
    if (select count(*) from jsonb_object_keys(result->'costs'))<>7
      or not private.safe_integer(result->'costs'->'deep',45)
      or not private.safe_integer(result->'costs'->'dungeon',40)
      or not private.safe_integer(j.input->'earnedPoints',10)
      or not private.safe_integer(j.input->'level',1) or jsonb_typeof(j.input->'peakStrength') is distinct from 'number'
      then return false; end if;
    if (j.input->>'earnedPoints')::numeric>140 or (j.input->>'level')::numeric>30
      or not private.pve30_allocation_valid(j.input->'build'->'allocations',(j.input->>'earnedPoints')::numeric::bigint)
      or result->'trainingPoints' is distinct from to_jsonb(case
        when (j.input->>'earnedPoints')::numeric<private.pve30_training_allowance((j.input->>'level')::numeric::bigint) then 1 else 0 end)
      or result->>'league' is distinct from private.pve30_index_league((j.input->>'level')::numeric::bigint,
        (j.input->>'earnedPoints')::numeric::bigint,(j.input->>'peakStrength')::numeric)
      or result->'arenaFighter'->'attributes' is distinct from private.pve30_arena_attributes(j.input)
      then return false; end if;
  elsif result->'costs' ? 'dungeon' then
    if not private.rules_at_least_v2(j.rules_version) or (select count(*) from jsonb_object_keys(result->'costs'))<>6
      or not private.safe_integer(result->'costs'->'dungeon') then return false; end if;
  elsif (select count(*) from jsonb_object_keys(result->'costs'))<>5 then return false;
  end if;
  if private.rules_at_least_v2(j.rules_version) then
    if not private.safe_integer(to_jsonb(j.slot_index)) or not private.safe_integer(j.input->'slotIndex')
      or not private.safe_integer(j.input->'trainingActivitiesEarlierInDay')
      or jsonb_typeof(result->'trainingAllowed') is distinct from 'boolean' then return false; end if;
    -- Integral JSON numbers can retain decimal spelling (301.0); numeric preserves safe_integer's accepted domain.
    if (j.input->>'slotIndex')::numeric<>j.slot_index
      or (j.input->>'trainingActivitiesEarlierInDay')::numeric>j.slot_index%3 then return false; end if;
    if result->'trainingAllowed' is distinct from to_jsonb((j.input->>'trainingActivitiesEarlierInDay')::numeric<2) then return false; end if;
  end if;
  foreach k in array array['training','rest','expedition','arena','tournament'] loop
    v:=result->'costs'->k;
    if jsonb_typeof(v) is distinct from 'number' then return false; end if;
    if v::text::numeric not between 0 and 9007199254740991 or trunc(v::text::numeric)<>v::text::numeric then return false; end if;
  end loop;
  if (result->'costs'->>'rest')::numeric<>0 or jsonb_typeof(result->'trainingPoints') is distinct from 'number'
    or jsonb_typeof(result->'staminaMaximum') is distinct from 'number' then return false; end if;
  if (result->>'trainingPoints')::numeric not between 0 and 1000000000 or trunc((result->>'trainingPoints')::numeric)<>(result->>'trainingPoints')::numeric
    or (result->>'staminaMaximum')::numeric not between 1 and 9007199254740991
    or trunc((result->>'staminaMaximum')::numeric)<>(result->>'staminaMaximum')::numeric then return false; end if;
  if result->'snapshot'->>'rulesVersion' is distinct from j.rules_version or result->'snapshot'->>'classId' is distinct from j.input->'build'->>'classId'
    or result->'snapshot'->>'stance' is distinct from j.input->'build'->>'stance'
    or result->'snapshot'->'allocations' is distinct from j.input->'build'->'allocations' then return false; end if;
  -- The strategy worker echoes saved metadata. Once stamped work drains after rollback, the earlier worker
  -- can omit this metadata on unstamped boundaries even if an owner retains a saved choice.
  if (j.input->'build' ? 'targetPriority' and not coalesce(j.input->'build'->'targetPriority'
      in ('"lowest-health"'::jsonb,'"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false))
    or ((result->'snapshot' ? 'targetPriority' or exists(select 1 from private.boundaries b
          where b.slot_index=j.slot_index and b.rules_version=j.rules_version and b.dungeon_targeting_version=1))
      and result->'snapshot'->'targetPriority' is distinct from j.input->'build'->'targetPriority') then return false; end if;
  foreach k in array array['weapon','offHand','head','body','feet'] loop
    if result->'snapshot'->'equipment'->k->>'id' is distinct from j.input->'build'->'equipment'->>k then return false; end if;
  end loop;
  -- Section 5: a v3 preparation may also place in Platinum or Diamond (RULES_V3.leagues); a v1 or v2 one only in the four.
  if result->'league' is null or result->'league' not in ('"bronze"'::jsonb,'"silver"'::jsonb,'"gold"'::jsonb,'"champion"'::jsonb)
      and not (j.rules_version in ('v3','v4') and result->'league' in ('"platinum"'::jsonb,'"diamond"'::jsonb))
    or jsonb_typeof(result->'arenaStrength') is distinct from 'number' then return false; end if;
  if (result->>'arenaStrength')::numeric not between 0 and 9007199254740991
    or trunc((result->>'arenaStrength')::numeric*100)<>(result->>'arenaStrength')::numeric*100 then return false; end if;
  if jsonb_typeof(result->'arenaFighter') is distinct from 'object' or jsonb_typeof(result->'npcTemplate') is distinct from 'object'
    or result->'arenaFighter'->>'rulesVersion' is distinct from j.rules_version or result->'npcTemplate'->>'rulesVersion' is distinct from j.rules_version
    or result->'arenaFighter'->>'classId' is distinct from j.input->'build'->>'classId'
    or result->'arenaFighter'->>'stance' is distinct from j.input->'build'->>'stance'
    or result->'npcTemplate'->'classId' is distinct from 'null'::jsonb or result->'npcTemplate'->>'stance' is distinct from 'balanced' then return false; end if;
  -- Section 2: a v3 Arena fighter and its NPC template each carry the Arena aim, a JSON number from 0 to 0.05
  -- (RULES_V3.combat.maximumArenaHitBonus); a v1 or v2 one never has the key. The type guard precedes the cast.
  foreach k in array array['arenaFighter','npcTemplate'] loop
    if j.rules_version in ('v3','v4') then
      if jsonb_typeof(result->k->'arenaHitBonus') is distinct from 'number' then return false; end if;
      if (result->k->>'arenaHitBonus')::numeric not between 0 and 0.05 then return false; end if;
    elsif result->k ? 'arenaHitBonus' then return false;
    end if;
  end loop;
  return true;
end $$;

create or replace function private.planning_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; b public.builds%rowtype; s public.schedules%rowtype;
  now_ms bigint; slot bigint; receipt uuid:=gen_random_uuid(); result jsonb; err text; fee bigint; available bigint;
  inventory jsonb; ids jsonb; next_build jsonb; effective bigint; next_version bigint; required_level integer;
  part record; parts jsonb; next_schedule jsonb; target_priority jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=planning_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'expectedVersion') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (c->>'expectedVersion')::numeric not between 1 and 9007199254740991 or trunc((c->>'expectedVersion')::numeric)<>(c->>'expectedVersion')::numeric
    then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms(); slot:=now_ms/4800000;
  -- A transient processing result is not retained: this exact operation may succeed after catch-up.
  if g.processed_slot_index<slot then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into b from public.builds where gladiator_id=g.id for update;
  select * into s from public.schedules where gladiator_id=g.id for update;
  perform 1 from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  if (c->>'expectedVersion')::bigint <> (case when kind in ('edit-schedule','edit-day-schedule') then s.version else b.version end) then err:='conflict';
  elsif kind='edit-schedule' then
    if (select count(*) from jsonb_object_keys(c))<>5 or not(c ?& array['kind','operationId','expectedVersion','phase','choice'])
      or c->>'phase' is null or c->>'phase' not in ('morning','afternoon','evening') or jsonb_typeof(c->'choice') is distinct from 'object' then err:='invalid';
    -- Arena only in the evening (RULES_V1.schedule.arenaPhases).
    elsif c->'choice'->>'kind'='arena' and c->>'phase'<>'evening' then err:='invalid';
    elsif c->'choice'->>'kind' in ('rest','training','arena') and (select count(*) from jsonb_object_keys(c->'choice'))=1 then null;
    elsif c->'choice'->>'kind'='expedition' and (select count(*) from jsonb_object_keys(c->'choice'))=2 and c->'choice' ? 'expeditionId' then
      required_level:=private.pve30_expedition_level(c->'choice'->>'expeditionId',private.active_rules_version());
      if required_level is null or g.level<required_level then err:='invalid'; end if;
    elsif c->'choice'->>'kind'='dungeon' and c->'choice' ? 'dungeonId' and ((c->'choice') - array['kind','dungeonId','dungeonMode','difficulty'])='{}'::jsonb
      and (not (c->'choice' ? 'dungeonMode') or
        (private.active_rules_version()='v4' and c->'choice'->'dungeonMode' in ('"standard"','"challenge"')
          and (c->'choice'->>'dungeonMode'='standard' or private.pve30_dungeon_level(c->'choice'->>'dungeonId','v4')>=17))) then
      required_level:=private.pve30_dungeon_level(c->'choice'->>'dungeonId',private.active_rules_version());
      if c->>'phase'<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
        or required_level is null or g.level<required_level then err:='invalid'; end if;
    else err:='invalid'; end if;
    if err is null then
      effective:=private.schedule_effective_slot(c->>'phase',now_ms); next_version:=s.version+1;
      if c->'choice' ? 'difficulty' and (c->'choice'->'difficulty' is distinct from '"hard"'::jsonb
        or not private.hard_mode_available(g.id,c->'choice'->>'dungeonId',effective,private.active_rules_version())) then
        return jsonb_build_object('ok',false,'code','unavailable'); end if;
      update public.schedules set version=next_version,schedule=jsonb_set(schedule,array[c->>'phase'],c->'choice') where gladiator_id=g.id;
      insert into public.schedule_revisions values(g.id,next_version,c->>'phase',c->'choice',now_ms,effective);
      result:=jsonb_build_object('version',next_version,'receivedAtMs',now_ms,'effectiveSlotIndex',effective,'effectiveAtMs',effective*4800000);
    end if;
  elsif kind='edit-day-schedule' then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','expectedVersion','day'])
      or jsonb_typeof(c->'day') is distinct from 'object' then err:='invalid';
    elsif (select count(*) from jsonb_object_keys(c->'day'))<>3 or not(c->'day' ?& array['morning','afternoon','evening']) then err:='invalid';
    else
      -- Each part's choice exactly as edit-schedule checks one; any refused part refuses the whole day.
      for part in select e.key as phase,e.value as choice from jsonb_each(c->'day') e loop
        if jsonb_typeof(part.choice) is distinct from 'object' then err:='invalid';
        elsif part.choice->>'kind'='arena' and part.phase<>'evening' then err:='invalid';
        elsif part.choice->>'kind' in ('rest','training','arena') and (select count(*) from jsonb_object_keys(part.choice))=1 then null;
        elsif part.choice->>'kind'='expedition' and (select count(*) from jsonb_object_keys(part.choice))=2 and part.choice ? 'expeditionId' then
          required_level:=private.pve30_expedition_level(part.choice->>'expeditionId',private.active_rules_version());
          if required_level is null or g.level<required_level then err:='invalid'; end if;
        elsif part.choice->>'kind'='dungeon' and part.choice ? 'dungeonId' and (part.choice-array['kind','dungeonId','dungeonMode','difficulty'])='{}'::jsonb
          and (not (part.choice ? 'dungeonMode') or
            (private.active_rules_version()='v4' and part.choice->'dungeonMode' in ('"standard"','"challenge"')
              and (part.choice->>'dungeonMode'='standard' or private.pve30_dungeon_level(part.choice->>'dungeonId','v4')>=17))) then
          required_level:=private.pve30_dungeon_level(part.choice->>'dungeonId',private.active_rules_version());
          if part.phase<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
            or required_level is null or g.level<required_level then err:='invalid'; end if;
        else err:='invalid'; end if;
        if err is null and part.choice ? 'difficulty' and (part.choice->'difficulty' is distinct from '"hard"'::jsonb
          or not private.hard_mode_available(g.id,part.choice->>'dungeonId',private.schedule_effective_slot(part.phase,now_ms),private.active_rules_version()))
          then err:='unavailable'; end if;
      end loop;
      -- A day with no change is invalid (values are compared, not their key order).
      if err is null and not exists(select 1 from jsonb_each(c->'day') e where e.value is distinct from s.schedule->e.key) then err:='invalid'; end if;
    end if;
    if err is null then
      -- One version for the day; a revision, at its own next occurrence, only for each part whose choice changes.
      next_version:=s.version+1; next_schedule:=s.schedule; parts:='{}'::jsonb;
      for part in select p.phase,c->'day'->p.phase as choice from unnest(array['morning','afternoon','evening']) with ordinality p(phase,n) order by p.n loop
        if part.choice is distinct from s.schedule->part.phase then
          effective:=private.schedule_effective_slot(part.phase,now_ms);
          next_schedule:=jsonb_set(next_schedule,array[part.phase],part.choice);
          insert into public.schedule_revisions values(g.id,next_version,part.phase,part.choice,now_ms,effective);
          parts:=parts||jsonb_build_object(part.phase,jsonb_build_object('effectiveSlotIndex',effective,'effectiveAtMs',effective*4800000));
        else
          parts:=parts||jsonb_build_object(part.phase,null);
        end if;
      end loop;
      update public.schedules set version=next_version,schedule=next_schedule where gladiator_id=g.id;
      result:=jsonb_build_object('version',next_version,'receivedAtMs',now_ms,'parts',parts);
    end if;
  elsif kind='queue-build' then
    -- SQL34 B3: an optional health-potion share, one of 0 (never), 25, 40 and 60; any other value is invalid.
    -- SQL35 section 6: an optional freeReset, exactly true (the free attribute reset); any other value is invalid. The reset needs v3
    -- active and the gladiator's grant unused (public.attribute_resets, read under the account lock): without one it is invalid.
    if c-array['kind','operationId','expectedVersion','classId','stance','allocation','equipment','healthPotionBelow','freeReset','targetPriority']<>'{}'::jsonb
      or (c ? 'targetPriority' and not coalesce(c->'targetPriority' in ('"lowest-health"'::jsonb,'"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false))
      or prep is null or prep='null'::jsonb or (c ? 'healthPotionBelow'
      and not coalesce(c->'healthPotionBelow' in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false))
      or (c ? 'freeReset' and c->'freeReset' is distinct from 'true'::jsonb) then err:='invalid';
    elsif c ? 'targetPriority' and (coalesce(private.active_rules_version(),'') not in ('v3','v4')
      or not exists(select 1 from private.coordinator c0 where c0.singleton and c0.dungeon_targeting_from_slot<=slot+1))
      then return jsonb_build_object('ok',false,'code','unavailable');
    elsif c ? 'freeReset' and (coalesce(private.active_rules_version(),'') not in ('v3','v4')
      or not exists(select 1 from public.attribute_resets r where r.gladiator_id=g.id and r.used_at_ms is null)) then err:='invalid';
    elsif private.active_rules_version()='v4' and (prep->'snapshot'->>'rulesVersion' is distinct from 'v4'
      or not private.pve30_allocation_valid(c->'allocation',g.earned_points)) then err:='invalid';
    else
      select coalesce(jsonb_agg(item order by id),'[]'::jsonb) into inventory from public.item_instances where gladiator_id=g.id;
      if prep->'baseline' is distinct from jsonb_build_object('currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
        'earnedPoints',g.earned_points,'level',g.level,'inventory',inventory) then err:='conflict';
      else
        fee:=(prep->>'fee')::bigint;
        select w.money-coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'
          and r.operation_id is distinct from (b.pending_build->>'operationId')::uuid),0) into available from public.wallets w where w.gladiator_id=g.id;
        -- Fixed class and points: the class and every attribute are compared to the CURRENT build (b.current_build), never to the
        -- pending one, so a pending build may still be revised down to the current values (not below) and cancelled.
        -- SQL35 section 6: with the free reset the class is still fixed, but an attribute may go down to 0 (its floor is zero, in a
        -- revision too), and the points together stay within the points earned.
        if c->>'classId' is distinct from b.current_build->>'classId'
          or (not c ? 'freeReset' and exists(select 1 from jsonb_each(b.current_build->'allocations') a
            where jsonb_typeof(c->'allocation'->a.key) is distinct from 'number' or (c->'allocation'->a.key) < a.value))
          or (c ? 'freeReset' and (exists(select 1 from jsonb_each(b.current_build->'allocations') a
              where jsonb_typeof(c->'allocation'->a.key) is distinct from 'number' or (c->'allocation'->a.key) < '0'::jsonb)
            or (select sum(case when jsonb_typeof(c->'allocation'->a.key)='number' then (c->'allocation'->>a.key)::numeric end)
              from jsonb_each(b.current_build->'allocations') a)>g.earned_points
            -- Fix round 1: a reset build takes at least one point back from the CURRENT build, else it would spend the reset for nothing.
            or not exists(select 1 from jsonb_each(b.current_build->'allocations') a where (c->'allocation'->a.key) < a.value))) then err:='invalid';
        -- No build change costs gold any more (it was fee not in (0,100,200)); a null fee is refused too.
        elsif fee is distinct from 0 then err:='invalid';
        elsif available<fee then err:='insufficient-funds'; end if;
      end if;
    end if;
    if err is null then
      next_version:=b.version+1; effective:=slot+1;
      -- SQL34 B3: the build carries the share sent, else the current build's, else 40 (a build without one is 40).
      next_build:=jsonb_build_object('version',next_version,'classId',c->'classId','stance',c->'stance','allocations',c->'allocation','equipment',c->'equipment',
        'healthPotionBelow',coalesce(to_jsonb((c->>'healthPotionBelow')::numeric::integer),case when coalesce(b.current_build->'healthPotionBelow'
          in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false) then b.current_build->'healthPotionBelow' end,'40'::jsonb));
      -- Omitting the option preserves a prior preference even when its editor is unavailable.
      target_priority:=coalesce(c->'targetPriority',b.pending_build->'build'->'targetPriority',b.current_build->'targetPriority');
      if target_priority is not null then next_build:=next_build||jsonb_build_object('targetPriority',target_priority); end if;
      select coalesce(jsonb_agg(value order by value),'[]'::jsonb) into ids from jsonb_each(c->'equipment') where value<>'null'::jsonb;
      update public.reservations r set status='refunded' where r.gladiator_id=g.id and r.operation_id=(b.pending_build->>'operationId')::uuid and r.status='held';
      delete from public.pending_build_items where gladiator_id=g.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null') where gladiator_id=g.id and item->'reservation'->>'kind'='pending-build';
      insert into public.reservations(gladiator_id,operation_id,money,status) values(g.id,planning_command.operation_id,fee,'held');
      insert into public.pending_build_items select value::text::uuid,g.id,planning_command.operation_id from jsonb_array_elements_text(ids);
      update public.item_instances set item=jsonb_set(item,'{reservation}',jsonb_build_object('kind','pending-build','referenceId',planning_command.operation_id))
        where gladiator_id=g.id and id in (select item_id from public.pending_build_items where gladiator_id=g.id) and item->'reservation'='null'::jsonb;
      result:=jsonb_build_object('build',next_build,'effectiveSlotIndex',effective,'reservedMoney',fee,'reservedItemIds',ids,'operationId',operation_id)
        -- SQL35 section 6: a free-reset build says so; private.apply_pending_build spends the grant when it takes effect.
        ||case when c ? 'freeReset' then '{"freeReset":true}'::jsonb else '{}'::jsonb end;
      update public.builds set version=next_version,pending_build=result where gladiator_id=g.id;
      insert into private.pending_build_preparations values(g.id,operation_id,prep->'snapshot',(prep->>'staminaMaximum')::bigint,now_ms)
        on conflict(gladiator_id) do update set operation_id=excluded.operation_id,snapshot=excluded.snapshot,stamina_maximum=excluded.stamina_maximum,received_at_ms=excluded.received_at_ms;
    end if;
  elsif kind='cancel-build' then
    if (select count(*) from jsonb_object_keys(c))<>3 then err:='invalid';
    else
      update public.reservations r set status='refunded' where r.gladiator_id=g.id and r.operation_id=(b.pending_build->>'operationId')::uuid and r.status='held';
      delete from public.pending_build_items where gladiator_id=g.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null') where gladiator_id=g.id and item->'reservation'->>'kind'='pending-build';
      delete from private.pending_build_preparations where gladiator_id=g.id;
      update public.builds set version=version+1,pending_build=null where gladiator_id=g.id;
      result:=jsonb_build_object('buildVersion',b.version+1);
    end if;
  else err:='invalid'; end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;

create or replace function private.apply_pending_build(gid uuid,boundary_slot bigint) returns boolean
language plpgsql security invoker set search_path='' as $$
declare actor uuid; b public.builds%rowtype; prep private.pending_build_preparations%rowtype; fee bigint; receipt uuid; total bigint; live_level bigint; live_earned bigint;
begin
  if gid is null or boundary_slot is null or boundary_slot<0 then raise exception 'invalid boundary'; end if;
  select owner_id into actor from public.gladiators where id=gid;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  perform 1 from public.gladiators where id=gid for update;
  select * into b from public.builds where gladiator_id=gid for update;
  if b.pending_build is null or (b.pending_build->>'effectiveSlotIndex')::bigint>boundary_slot then return false; end if;
  select * into prep from private.pending_build_preparations where gladiator_id=gid;
  if not found or prep.operation_id<>(b.pending_build->>'operationId')::uuid then raise exception 'missing pending preparation'; end if;
  if exists(select 1 from private.boundaries boundary where boundary.slot_index=boundary_slot and boundary.rules_version='v4') then
    select g.level,g.earned_points into live_level,live_earned from public.gladiators g where g.id=gid;
    if not private.pve30_allocation_valid(b.pending_build->'build'->'allocations',live_earned)
      or exists(select 1 from public.pending_build_items pi join public.item_instances i on i.id=pi.item_id
        where pi.gladiator_id=gid and (i.gladiator_id<>gid or (i.item->>'tier')::numeric>live_level
          or (i.item->>'catalogVersion'='v2' and not private.pve30_item_matches(i.item))))
      then raise exception 'invalid capped pending build'; end if;
  end if;
  select money into fee from public.reservations where gladiator_id=gid and operation_id=prep.operation_id and status='held' for update;
  if not found then raise exception 'missing held fee'; end if;
  update public.wallets set money=money-fee where gladiator_id=gid;
  update public.reservations set status='consumed' where gladiator_id=gid and operation_id=prep.operation_id;
  select receipt_id into receipt from public.operation_receipts where owner_id=actor and operation_id=prep.operation_id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(gid,receipt,-fee,0,'build');
  update public.item_instances set item=jsonb_set(item,'{reservation}',case when id in (select item_id from public.pending_build_items where gladiator_id=gid)
    then jsonb_build_object('kind','equipment','referenceId',gid) else 'null'::jsonb end)
    where gladiator_id=gid and (item->'reservation'->>'kind' in ('equipment','pending-build') or id in (select item_id from public.pending_build_items where gladiator_id=gid));
  select sum(value::text::bigint) into total from jsonb_each(b.pending_build->'build'->'allocations');
  update public.gladiators set stamina_maximum=prep.stamina_maximum,stamina_current=least(stamina_current,prep.stamina_maximum),unspent_points=earned_points-total where id=gid;
  -- SQL35 section 6: a free-reset build spends the gladiator's grant as it takes effect: used at this time, in this boundary's slot. The
  -- queue checked the grant unused; one pending build at a time and nothing else spends it, so a missing grant is a broken invariant.
  if b.pending_build->'freeReset'='true'::jsonb then
    update public.attribute_resets set used_at_ms=private.planning_now_ms(),used_slot=boundary_slot where gladiator_id=gid and used_at_ms is null;
    if not found then raise exception 'missing free reset'; end if;
  end if;
  update public.builds set current_build=pending_build->'build',pending_build=null where gladiator_id=gid;
  delete from public.pending_build_items where gladiator_id=gid;
  delete from private.pending_build_preparations where gladiator_id=gid;
  return true;
end $$;

create or replace function private.prepare_activity_jobs(activity uuid) returns void language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; simulation uuid; terminal uuid; reveal uuid;
  seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; entry private.tournament_entries%rowtype;
  t private.tournaments%rowtype; bout private.tournament_bouts%rowtype; first_reveal integer;
  run private.dungeon_runs%rowtype; anchor record; most integer;
begin
  select * into a from public.activities where id=activity;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind not in ('training','rest','expedition','arena','tournament','dungeon','deep','raid') then raise exception 'unsupported activity executor'; end if;
  -- SQL34 B3 (Task 9b): its kind (and a bracket's rounds) now known, the activity keeps set aside only what its fights may drink, and
  -- nothing when they drink none (a fallback to Rest). Its player cannot act in between: its commands answer processing until the slot
  -- starts.
  most:=case when a.resolved_kind='raid' and a.requested->'segment'='1'::jsonb then
    case when a.requested->>'content'='ironwake-redoubt' then 5 else 4 end
    else private.health_potion_most(a.resolved_kind,(select bracket.rounds from private.tournament_entries bracket_entry
      join private.tournaments bracket on bracket.id=bracket_entry.tournament_id where bracket_entry.activity_id=a.id)) end;
  if most=0 then delete from public.potion_set_asides set_aside where set_aside.activity_id=a.id;
  else update public.potion_set_asides set_aside set units=most where set_aside.activity_id=a.id and set_aside.units>most; end if;
  insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
    values('settlement','settlement:'||a.id,a.slot_index,a.gladiator_id,a.id,
      jsonb_build_object('activityId',a.id,'gladiatorId',a.gladiator_id,'slotIndex',a.slot_index,'resolvedKind',a.resolved_kind,'endsAtMs',a.ends_at_ms),
      s.seed,s.rules_version,a.ends_at_ms) on conflict(dedupe_key) do nothing;
  select id into terminal from private.jobs where dedupe_key='settlement:'||a.id;
  if a.resolved_kind='raid' then
    perform private.raid_prepare_jobs(a.id,terminal);
  elsif a.resolved_kind in ('expedition','deep') then
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('simulation','expedition:'||a.id,a.slot_index,a.gladiator_id,a.id,s.snapshot,s.seed,s.rules_version,a.starts_at_ms)
      on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='expedition:'||a.id;
    insert into private.job_dependencies values(terminal,simulation) on conflict do nothing;
  elsif a.resolved_kind='dungeon' then
    if s.snapshot->>'botDirective'='on-call' then
      select r.* into run from private.dungeon_runs r where r.slot_index=a.slot_index
        and r.assignment->'seats' @> jsonb_build_array(jsonb_build_object('kind','bot','activityId',a.id));
    else
      select r.* into run from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
        where m.activity_id=a.id and r.slot_index=a.slot_index;
    end if;
    if not found then raise exception 'ungrouped dungeon entrant'; end if;
    select anchor_activity.id,anchor_activity.gladiator_id,anchor_activity.starts_at_ms,f.rules_version into anchor
      from private.dungeon_run_members m join public.activities anchor_activity on anchor_activity.id=m.activity_id
      join private.activity_snapshots f on f.activity_id=anchor_activity.id
      where m.run_id=run.run_id and m.seat=0 and anchor_activity.slot_index=run.slot_index and anchor_activity.resolved_kind='dungeon';
    if not found then raise exception 'missing dungeon run anchor'; end if;
    -- Any member may be visited first. Phase 8 already holds every member's account lock before this shared FK insert.
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('simulation','dungeon:'||run.run_id,run.slot_index,anchor.gladiator_id,anchor.id,
        private.pve_dungeon_simulation_input(run,anchor.starts_at_ms,anchor.rules_version),
        run.seed,anchor.rules_version,anchor.starts_at_ms) on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='dungeon:'||run.run_id;
    insert into private.job_dependencies values(terminal,simulation) on conflict do nothing;
  elsif a.resolved_kind='arena' then
    -- Bot Arena attendance has only its private terminal. Any opponent and reveal belong to the human's bout.
    if s.snapshot->>'botDirective'='arena' then return; end if;
    -- SQL35 section 3: the activity has a side in each of its bouts (one in v1 and v2, three in a v3 evening), visited in round order.
    -- Each bout gets its own simulation, shared with its other side's activity; a v3 bout's input also names its round, and the worker
    -- allows a human side a drink in round r while its frozen count is at least r (batch-2 ruling R2).
    if not exists(select 1 from private.arena_assignment_sides own_seat where own_seat.activity_id=a.id) then
      raise exception 'unpaired arena entrant';
    end if;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('simulation','arena:'||x.battle_id,x.slot_index,(x.assignment->'sides'->0->>'gladiatorId')::uuid,
          (x.assignment->'sides'->0->>'activityId')::uuid,
          jsonb_build_object('kind','arena','battleId',x.battle_id,'slotIndex',x.slot_index,'rulesVersion',s.rules_version,
            'startsAtMs',a.starts_at_ms,'revealAtMs',a.starts_at_ms+3600000,
            -- SQL34 B3: each human side carries its activity snapshot's frozen healthPotion, the key only when there is one.
            'assignment',jsonb_set(x.assignment,'{sides}',(select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
              then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
              from jsonb_array_elements(x.assignment->'sides') with ordinality potion_seat(value,n)
              left join private.activity_snapshots potion_snapshot on potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid)),
            'names',(select jsonb_agg(g.name order by e.ordinality) from jsonb_array_elements(x.assignment->'sides') with ordinality e(value,ordinality)
              join public.gladiators g on g.id=(e.value->>'gladiatorId')::uuid))
            ||case when s.rules_version in ('v3','v4') then jsonb_build_object('round',x.round) else '{}'::jsonb end,
          x.seed,s.rules_version,a.starts_at_ms)
        on conflict(dedupe_key) do nothing;
    end loop;
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('reveal','arena-reveal:'||a.id,a.slot_index,a.gladiator_id,a.id,jsonb_build_object('activityId',a.id,'ordinal',1),
        s.seed,s.rules_version,a.starts_at_ms+3600000) on conflict(dedupe_key) do nothing;
    select id into reveal from private.jobs where dedupe_key='arena-reveal:'||a.id;
    -- The reveal and the settlement wait for every bout of the activity, and the settlement for the reveal.
    insert into private.job_dependencies(job_id,prerequisite_id)
      select waiting.id,bout_simulation.id from private.arena_assignment_sides own_seat
        join private.jobs bout_simulation on bout_simulation.dedupe_key='arena:'||own_seat.battle_id
        cross join (values(reveal),(terminal)) waiting(id)
      where own_seat.activity_id=a.id
      union all select terminal,reveal
      on conflict do nothing;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,0,a.starts_at_ms,jsonb_build_object(
      'id',a.id::text||':0','kind','staging','revealedAtMs',a.starts_at_ms,'startedAtMs',a.starts_at_ms,'endsAtMs',a.starts_at_ms+3600000,
      'label','Warming up')) on conflict(activity_id,ordinal) do nothing;
  elsif a.resolved_kind='tournament' then
    select * into entry from private.tournament_entries where activity_id=a.id;
    if not found then raise exception 'unbracketed tournament entrant'; end if;
    select * into t from private.tournaments where id=entry.tournament_id;
    if entry.rank=1 then
      for bout in select * from private.tournament_bouts where tournament_id=t.id and not bye order by round,position loop
        insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
          values('simulation','tournament-bout:'||bout.id,t.slot_index,a.gladiator_id,a.id,
            jsonb_build_object('kind','tournament-bout','tournamentId',t.id,'boutId',bout.id),bout.seed,t.rules_version,t.starts_at_ms)
          on conflict(dedupe_key) do nothing;
        insert into private.job_dependencies(job_id,prerequisite_id)
          select child.id,parent.id from private.jobs child
          join jsonb_array_elements_text(bout.parent_bout_ids) pid(value) on true
          join private.jobs parent on parent.dedupe_key='tournament-bout:'||pid.value
          where child.dedupe_key='tournament-bout:'||bout.id
          on conflict do nothing;
        -- Exception 4: the bout's one reveal, due at its stored reveal time, after its bout and its fought parents' reveals.
        insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
          values('reveal','tournament-reveal:'||bout.id,t.slot_index,a.gladiator_id,a.id,
            jsonb_build_object('kind','tournament-reveal','tournamentId',t.id,'boutId',bout.id),s.seed,t.rules_version,bout.reveal_at_ms)
          on conflict(dedupe_key) do nothing;
        insert into private.job_dependencies(job_id,prerequisite_id)
          select r.id,p.id from private.jobs r join private.jobs p on p.dedupe_key='tournament-bout:'||bout.id
          where r.dedupe_key='tournament-reveal:'||bout.id
          union all
          select r.id,p.id from private.jobs r
          join jsonb_array_elements_text(bout.parent_bout_ids) pid(value) on true
          join private.jobs p on p.dedupe_key='tournament-reveal:'||pid.value
          where r.dedupe_key='tournament-reveal:'||bout.id
          on conflict do nothing;
      end loop;
    end if;
    -- Exception 5: this entrant's settlement (and, from rank 1, every entrant's settlement created so far) waits for the
    -- final's bout and its reveal.
    insert into private.job_dependencies(job_id,prerequisite_id)
      select st.id,f.id from private.tournament_entries te join private.jobs st on st.dedupe_key='settlement:'||te.activity_id
      join private.jobs f on f.dedupe_key in ('tournament-bout:'||t.id||':'||t.rounds||':0','tournament-reveal:'||t.id||':'||t.rounds||':0')
      where te.tournament_id=t.id and (entry.rank=1 or te.activity_id=a.id)
      on conflict do nothing;
    -- Staging from the start until the reveal of the entrant's first fought bout: round one, or round two after a bye.
    first_reveal:=case when exists(select 1 from private.tournament_bouts o where o.tournament_id=t.id and o.round=1 and o.bye
      and o.result->>'winnerId'=a.gladiator_id::text) then 1 else 0 end;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,0,a.starts_at_ms,jsonb_build_object(
      'id',a.id::text||':0','kind','staging','revealedAtMs',a.starts_at_ms,'startedAtMs',a.starts_at_ms,
      'endsAtMs',(t.reveal_at_ms->>first_reveal)::bigint,'label','Tournament staging')) on conflict(activity_id,ordinal) do nothing;
  end if;
end $$;

create or replace function private.accept_job_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; p jsonb; stage jsonb; ordinal integer:=0;
  child uuid; previous uuid; terminal uuid; offset_ms bigint; new_content boolean; destination text;
  recipe jsonb; pve_enabled boolean; safe_log jsonb;
begin
  select * into j from private.jobs where id=job;
  if j.input->>'kind'='raid-segment' then return private.raid_accept_segment(job,result); end if;
  select * into a from public.activities where id=j.activity_id;
  if a.resolved_kind='arena' then return private.accept_arena_result(job,result); end if;
  if a.resolved_kind='tournament' then return private.accept_tournament_result(job,result); end if;
  if a.resolved_kind is null or a.resolved_kind not in ('expedition','deep') then return false; end if;
  if a.resolved_kind='deep' and j.rules_version<>'v4' then return false; end if;
  destination:=case when a.resolved_kind='deep' then 'deep-'||(a.requested->>'depth') else a.requested->>'expeditionId' end;
  if a.resolved_kind='expedition' and j.rules_version='v4' and private.pve30_expedition_level(destination,'v4') is null then return false; end if;
  new_content:=j.rules_version='v4' and (a.resolved_kind='deep' or private.pve30_expedition_level(destination,'v4')>=15);
  select s.snapshot into recipe from private.activity_snapshots s where s.activity_id=a.id;
  pve_enabled:=coalesce(recipe ? 'pve',false);
  if pve_enabled and recipe->'pve'->>'version' is distinct from 'pve-v1' then return false; end if;
  if j.kind='simulation' then
    if (pve_enabled and j.input is distinct from recipe) or (not pve_enabled and j.input ? 'pve')
      or jsonb_typeof(result) is distinct from 'object' or result ?| array['pve','pveVersion','roleXp']
      or result->>'activityId' is distinct from a.id::text
      or result->>'rulesVersion' is distinct from j.rules_version or result->>'catalogVersion' is distinct from (case when new_content then 'v2' else 'v1' end)
      or result->>'expeditionId' is distinct from (case when new_content then destination else j.input->'choice'->>'expeditionId' end)
      or (new_content and j.input->'choice' is distinct from a.requested)
      or result->'difficulty' is distinct from j.input->'choice'->'difficulty'
      or (result ? 'difficulty' and (a.resolved_kind<>'deep' or not pve_enabled or result->'difficulty' is distinct from '"hard"'::jsonb))
      or jsonb_typeof(result->'success') is distinct from 'boolean' or jsonb_typeof(result->'encounters') is distinct from 'array'
      or jsonb_typeof(result->'stages') is distinct from 'array' or jsonb_typeof(result->'rewards') is distinct from 'object'
      or jsonb_typeof(result->'rewards'->'loot') is distinct from 'array'
      or not private.safe_integer(result->'rewards'->'money') or not private.safe_integer(result->'rewards'->'xp')
      then return false; end if;
    if jsonb_array_length(result->'encounters') not between 1 and (case when a.resolved_kind='deep' then 4 else 3 end) or jsonb_array_length(result->'stages') not between (case when a.resolved_kind='deep' then 3 else 4 end) and (case when a.resolved_kind='deep' then 10 else 8 end) then return false; end if;
    if a.resolved_kind<>'deep' and result->'success'='false'::jsonb and result->'rewards'<>'{"money":0,"xp":0,"loot":[]}'::jsonb then return false; end if;
    if new_content and private.pve30_solo_plan_valid(a.id,j.input->'choice',result) is not true then return false; end if;
    -- Validate the entire plan's stage schedule before any write, so invalid results cannot leave partial children.
    offset_ms:=-1;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      if jsonb_typeof(stage) is distinct from 'object' or jsonb_typeof(stage->'label') is distinct from 'string' or jsonb_typeof(stage->'id') is distinct from 'string'
        or coalesce(stage->>'kind','') not in ('depart','travel','exploration','encounter','return')
        or not private.safe_integer(stage->'revealedAtMs') or not private.safe_integer(stage->'startedAtMs') or not private.safe_integer(stage->'endsAtMs') then return false; end if;
      if (stage->>'revealedAtMs')::bigint<a.starts_at_ms or (stage->>'revealedAtMs')::bigint>a.ends_at_ms
        or (stage->>'revealedAtMs')::bigint<offset_ms or stage->'startedAtMs'<>stage->'revealedAtMs'
        or (stage->>'endsAtMs')::bigint<(stage->>'startedAtMs')::bigint or (stage->>'endsAtMs')::bigint>a.ends_at_ms then return false; end if;
      offset_ms:=(stage->>'revealedAtMs')::bigint;
      if not pve_enabled and stage ? 'battleLog' then
        if private.pve_log_has_extension(stage->'battleLog') then return false; end if;
        perform private.safe_battle_log(stage->'battleLog');
      end if;
    end loop;
    if pve_enabled then
      if not private.pve_expedition_plan_valid(result,a,recipe,j.rules_version) then return false; end if;
    elsif exists(select 1 from jsonb_array_elements(result->'encounters') e
      where private.pve_log_has_extension(e->'battleLog')) then return false; end if;
    insert into private.expedition_plans values(a.id,result);
    select id into terminal from private.jobs where dedupe_key='settlement:'||a.id;
    previous:=j.id;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('reveal','expedition-reveal:'||a.id||':'||ordinal,a.slot_index,a.gladiator_id,a.id,
          jsonb_build_object('activityId',a.id,'ordinal',ordinal),j.seed,j.rules_version,(stage->>'revealedAtMs')::bigint) returning id into child;
      insert into private.job_dependencies values(child,previous),(terminal,child);
      previous:=child;ordinal:=ordinal+1;
    end loop;
    return true;
  elsif j.kind='reveal' then
    if j.due_at_ms>private.planning_now_ms() or not private.dependencies_ready(j.id) then return false; end if;
    select plan into p from private.expedition_plans where activity_id=a.id;
    stage:=p->'stages'->((j.input->>'ordinal')::integer);
    if stage is null then return false; end if;
    if stage ? 'battleLog' then
      if pve_enabled then
        begin
          safe_log:=private.safe_pve_log(stage->'battleLog',jsonb_build_object(a.gladiator_id::text,recipe->'pve'->'role'),false);
        exception when data_exception then return false;
        end;
      else safe_log:=private.safe_battle_log(stage->'battleLog'); end if;
    end if;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,(j.input->>'ordinal')::integer,j.due_at_ms,
      jsonb_build_object('id',stage->'id','kind',stage->'kind','revealedAtMs',stage->'revealedAtMs','startedAtMs',stage->'startedAtMs',
        'endsAtMs',stage->'endsAtMs','label',stage->'label')||case when stage ? 'battleLog' then jsonb_build_object('battleLog',safe_log) else '{}'::jsonb end);
    return true;
  end if;
  return false;
end $$;

create or replace function public.expedition_settlement_input(activity_id uuid,lease_token uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  select jsonb_build_object('jobId',j.id,'state',o.state,'rewards',p.rewards,'rulesVersion',p.rules_version) into result
    from public.activities a join private.jobs j on j.dedupe_key='settlement:'||a.id
    join public.gladiators g on g.id=a.gladiator_id
    join lateral (
      select e.plan->'rewards' as rewards,e.plan->'rulesVersion' as rules_version
        from private.expedition_plans e where a.resolved_kind in ('expedition','deep') and e.activity_id=a.id
      union all
      select private.hard_mode_dungeon_rewards(g.owner_id,a.slot_index,member.outcome),d.plan->'rulesVersion'
        from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
        join private.dungeon_results d using(run_id)
        cross join lateral jsonb_array_elements(d.plan->'outcomes') member(outcome)
        where a.resolved_kind='dungeon' and m.activity_id=a.id and r.slot_index=a.slot_index
          and r.dungeon_id=a.requested->>'dungeonId'
          and member.outcome->>'activityId'=a.id::text and member.outcome->>'gladiatorId'=a.gladiator_id::text
      union all
      select private.raid_settlement_input(a.id)->'rewards','"v4"'::jsonb
        where a.resolved_kind='raid' and private.raid_settlement_input(a.id) is not null
    ) p on true
    join public.owner_state o on o.owner_id=g.owner_id
    where a.id=expedition_settlement_input.activity_id and j.lease_token=expedition_settlement_input.lease_token and j.status='leased'
      and j.lease_until_ms>private.planning_now_ms();
  return result;
end $$;

create or replace function private.expedition_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb;
begin
  select * into a from public.activities where id=activity;
  select * into g from public.gladiators where id=a.gladiator_id;
  select plan into p from private.expedition_plans where activity_id=activity;
  if p is null or prepared->'rewards' is distinct from p->'rewards' then raise exception 'invalid expedition preparation'; end if;
  if prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if not private.safe_integer(prepared->'progression'->'level',1) or not private.safe_integer(prepared->'progression'->'xp') then raise exception 'invalid progression'; end if;
  if p->>'rulesVersion'='v4' and prepared->'progression' is distinct from
    private.pve30_apply_xp(g.level,g.xp,(p->'rewards'->>'xp')::bigint) then raise exception 'invalid capped progression'; end if;
  if p->>'catalogVersion'='v2' and (private.pve30_grant_valid(prepared->'grant',p->'rewards'->'loot') is not true
    or exists (
    select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') entry
    where not exists(select 1 from public.item_instances i where i.id=(entry->>'itemId')::uuid
      and i.gladiator_id=g.id and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')))
    then raise exception 'invalid catalog v2 grant'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  update public.gladiators set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where id=g.id;
  update public.wallets set money=money+(p->'rewards'->>'money')::bigint+(applied->>'overflowMoney')::bigint where gladiator_id=g.id;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'retained') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',e->'quantity'));
  end loop;
  select coalesce(jsonb_agg(entry||jsonb_build_object('catalogVersion','v1')),'[]'::jsonb) into overflow
    from jsonb_array_elements(applied->'overflow') entry;
  return jsonb_build_object('result',case when (p->>'success')::boolean then 'victory' else 'defeat' end,'success',p->'success',
    'rewards',jsonb_build_object('money',p->'rewards'->'money','xp',p->'rewards'->'xp','renown',0,'attributePoints',0,'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000 then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000)
      else jsonb_build_object('state','expired') end);
end $$;

create or replace function private.dungeon_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb; dungeon jsonb; member_outcome jsonb; expected_rewards jsonb;
begin
  select * into a from public.activities where id=activity;
  select * into g from public.gladiators where id=a.gladiator_id;
  -- Only read shared frozen rows. The core already holds this member's account and settlement locks.
  select d.plan,member.outcome,jsonb_build_object('id',r.dungeon_id,'terminalFight',d.plan->'fights'->-1->'ordinal',
      'partyWon',d.plan->'fights'->-1->'won')
      ||case when d.plan->>'rulesVersion'='v4' then jsonb_build_object('dungeonMode',r.dungeon_mode,'challengeFallback',a.dungeon_challenge_fallback)
        else '{}'::jsonb end||private.hard_mode_field(r.assignment->>'difficulty')
    into p,member_outcome,dungeon
    from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
    join private.dungeon_results d using(run_id)
    cross join lateral jsonb_array_elements(d.plan->'outcomes') member(outcome)
    where m.activity_id=a.id and r.slot_index=a.slot_index and r.dungeon_id=a.requested->>'dungeonId'
      and member.outcome->>'activityId'=a.id::text and member.outcome->>'gladiatorId'=a.gladiator_id::text;
  if not found or a.resolved_kind is distinct from 'dungeon' then raise exception 'invalid dungeon preparation'; end if;
  expected_rewards:=private.hard_mode_dungeon_rewards(g.owner_id,a.slot_index,member_outcome);
  if prepared->'rewards' is distinct from expected_rewards then
    -- A concurrently settled boss can claim the week after the worker reads its inventory baseline.
    if member_outcome ? 'hardLoot' and prepared->'rewards' is not distinct from
      jsonb_set(member_outcome->'rewards','{loot}',member_outcome->'hardLoot') then return null; end if;
    raise exception 'invalid dungeon preparation';
  end if;
  if prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if not private.safe_integer(prepared->'progression'->'level',1) or not private.safe_integer(prepared->'progression'->'xp') then raise exception 'invalid progression'; end if;
  if p->>'rulesVersion'='v4' and prepared->'progression' is distinct from
    private.pve30_apply_xp(g.level,g.xp,(member_outcome->'rewards'->>'xp')::bigint) then raise exception 'invalid capped progression'; end if;
  if p->>'catalogVersion'='v2' and (private.pve30_grant_valid(prepared->'grant',expected_rewards->'loot') is not true
    or exists (
    select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') entry
    where not exists(select 1 from public.item_instances i where i.id=(entry->>'itemId')::uuid
      and i.gladiator_id=g.id and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')))
    then raise exception 'invalid catalog v2 grant'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  if member_outcome ? 'hardLoot' then
    insert into private.hard_mode_dungeon_claims(owner_id,week_start_ms)
      values(g.owner_id,private.pve30_week_start(a.slot_index)) on conflict do nothing;
  end if;
  update public.gladiators set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where id=g.id;
  update public.wallets set money=money+(member_outcome->'rewards'->>'money')::bigint+(applied->>'overflowMoney')::bigint where gladiator_id=g.id;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'retained') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',e->'quantity'));
  end loop;
  select coalesce(jsonb_agg(entry||jsonb_build_object('catalogVersion','v1')),'[]'::jsonb) into overflow
    from jsonb_array_elements(applied->'overflow') entry;
  return jsonb_build_object('result',member_outcome->'result','success',member_outcome->'success','dungeon',dungeon,
    'rewards',jsonb_build_object('money',member_outcome->'rewards'->'money','xp',member_outcome->'rewards'->'xp','renown',0,'attributePoints',0,'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000 then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000)
      else jsonb_build_object('state','expired') end);
end $$;

create or replace function private.settle_rewards(activity uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; points bigint := 0; earned bigint; level_at_settlement bigint;
begin
  select * into a from public.activities where id=activity;
  if a.resolved_kind='arena' then return private.arena_rewards(activity); end if;
  if a.resolved_kind='tournament' then return private.tournament_rewards(activity); end if;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind='training' then
    select earned_points,level into earned,level_at_settlement from public.gladiators where id=a.gladiator_id;
    points := least((s.snapshot->>'trainingPoints')::bigint,case when s.rules_version='v4'
      then greatest(0,private.pve30_training_allowance(level_at_settlement)-earned) else 1000000000-earned end);
    update public.gladiators set earned_points=earned_points+points,unspent_points=unspent_points+points where id=a.gladiator_id;
  elsif a.resolved_kind='rest' then
    -- Rest restores the current maximum at slot completion; no build change has occurred inside the slot.
    update public.gladiators set stamina_current=stamina_maximum where id=a.gladiator_id;
  else
    raise exception 'unsupported settlement';
  end if;
  -- Training and Rest have no replay; the canonical contract offers no non-replay state yet (Task 10/13 gate).
  return jsonb_build_object('rewards',jsonb_build_object('money',0,'renown',0,'xp',0,'attributePoints',points,'items','[]'::jsonb,'overflowMoney',0),
    'result','completed','success',true,'replayExpiry',jsonb_build_object('state','expired'));
end $$;

create or replace function private.settle_activity_core(activity_id uuid,lease_token uuid,prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; j private.jobs%rowtype; owner uuid; now_ms bigint; receipt uuid:=gen_random_uuid();
  settlement jsonb; operation uuid:=gen_random_uuid(); result_summary jsonb; outcome jsonb; inserted integer; failure text; grant_id text;
  bot_activity boolean; role_xp jsonb;
begin
  if settle_activity_core.activity_id is null or settle_activity_core.lease_token is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select g.owner_id into owner from public.activities x join public.gladiators g on g.id=x.gladiator_id where x.id=settle_activity_core.activity_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
  perform 1 from public.gladiators g join public.activities x on x.gladiator_id=g.id where x.id=settle_activity_core.activity_id for update of g;
  perform 1 from public.wallets w join public.activities x on x.gladiator_id=w.gladiator_id where x.id=settle_activity_core.activity_id for update of w;
  perform 1 from public.item_instances i join public.activities x on x.gladiator_id=i.gladiator_id where x.id=settle_activity_core.activity_id order by i.id for update of i;
  perform 1 from private.arena_ratings r join private.arena_assignment_sides s on s.activity_id=settle_activity_core.activity_id
    join private.arena_assignments x on x.battle_id=s.battle_id join public.activities y on y.id=s.activity_id
    where x.kind<>'bot' and r.gladiator_id=y.gladiator_id and r.league=x.league and r.season_index=x.season_index for update of r;
  perform 1 from private.arena_ratings r join private.tournament_entries e on e.activity_id=settle_activity_core.activity_id
    join private.tournaments t on t.id=e.tournament_id
    where r.gladiator_id=e.gladiator_id and r.league=t.league and r.season_index=t.season_index for update of r;
  select * into a from public.activities where id=settle_activity_core.activity_id for update;
  select * into j from private.jobs where dedupe_key='settlement:'||a.id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if j.status='completed' then
    -- A lost response retries with the same token and receives the committed receipt, never a second grant.
    if j.lease_token=settle_activity_core.lease_token then return j.result||jsonb_build_object('newGrants',0,'replayed',true); end if;
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if j.status<>'leased' or j.lease_token is distinct from settle_activity_core.lease_token or j.lease_until_ms<=now_ms then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if a.status<>'active' or now_ms<a.ends_at_ms then return jsonb_build_object('ok',false,'code','processing'); end if;
  if not private.dependencies_ready(j.id) or a.slot_index>coalesce((select published_slot from private.coordinator where singleton),-1)
    or exists(select 1 from public.activities earlier where earlier.slot_index<a.slot_index and earlier.status<>'completed') then
    return jsonb_build_object('ok',false,'code','processing'); end if;
  bot_activity:=exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.snapshot ? 'botDirective');
  if not bot_activity and a.resolved_kind in ('arena','tournament')
    and not exists(select 1 from private.settled_slots s where s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index) then
    if a.resolved_kind='arena' then failure:=private.arena_settlement_failure(a.id); else failure:=private.tournament_settlement_failure(a.id); end if;
    if failure is not null then
      -- Fail closed before any grant or checkpoint: neither the frozen nor the live value is used.
      update private.jobs set status='operator',lease_token=null,lease_owner=null,lease_until_ms=null,last_failure=failure where id=j.id;
      update private.job_attempts set finished_at_ms=now_ms,outcome='failed',failure_code=failure where job_attempts.job_id=j.id and attempt=j.attempts;
      return jsonb_build_object('ok',false,'code','operator');
    end if;
  end if;
  insert into private.settled_slots(gladiator_id,slot_index,activity_id,receipt_id,resolved_kind,settled_at_ms)
    values(a.gladiator_id,a.slot_index,a.id,receipt,a.resolved_kind,now_ms) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then
    -- The permanent checkpoint already exists: finish the job with that receipt and grant nothing.
    select s.receipt_id into receipt from private.settled_slots s where s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0,'replayed',true)
      ||case when bot_activity then '{}'::jsonb else jsonb_build_object('receiptId',receipt) end;
  elsif bot_activity then
    -- Keep the permanent activity history for Training caps and recover ordinary Rest. Publish no grant or result.
    if a.resolved_kind='rest' then
      update public.gladiators set stamina_current=stamina_maximum where id=a.gladiator_id;
    end if;
    update public.activities set status='completed',settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0);
  elsif a.resolved_kind='raid' and private.raid_is_afternoon_checkpoint(a.id) then
    perform private.raid_checkpoint_afternoon(a.id);
    update public.activities set status='completed',settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0);
  else
    if a.resolved_kind in ('expedition','dungeon','deep','raid') then
      if a.resolved_kind='raid' then settlement:=private.raid_settlement_result(a.id,prepared);
      elsif a.resolved_kind='dungeon' then settlement:=private.dungeon_rewards(a.id,prepared);
      else settlement:=private.expedition_rewards(a.id,prepared); end if;
      if settlement is null then
        -- Raise in a subtransaction at the RPC wrapper: every tentative write/guard rolls back before stale return.
        raise exception 'stale preparation' using errcode='P0002';
      end if;
    else settlement:=private.settle_rewards(a.id); end if;
    if a.resolved_kind='tournament' then
      -- Exception 7: the placement grant's one identity, kept with this activity's receipt; the summary whitelist drops it.
      grant_id:=settlement->'placement'->>'id';
      if grant_id is null then raise exception 'missing placement grant'; end if;
    end if;
    if a.resolved_kind='deep' then
      settlement:=settlement||jsonb_build_object('deep',jsonb_build_object('depth',a.requested->'depth')
        ||private.hard_mode_field(a.requested->>'difficulty'));
    end if;
    settlement:=private.safe_settlement(settlement)||case when a.resolved_kind='raid'
      then private.json_project(settlement,array['raid','roleXp','pveGearFallback']) else '{}'::jsonb end;
    result_summary:=settlement||jsonb_build_object('activityId',a.id,'resolvedKind',a.resolved_kind,'receiptId',receipt,'settledAtMs',now_ms);
    if a.resolved_kind in ('expedition','dungeon','deep') then
      role_xp:=private.pve_award_role_xp(a);
      if role_xp ? 'tooEasy' then
        result_summary:=result_summary||jsonb_build_object('roleXpTooEasy',true);
      elsif role_xp is not null then
        result_summary:=result_summary||jsonb_build_object('roleXp',role_xp);
      end if;
      if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id
        and s.snapshot->'pve'->>'version'='pve-v1' and s.snapshot->'pve'->'gearFallback'='true'::jsonb) then
        result_summary:=result_summary||jsonb_build_object('pveGearFallback',true);
      end if;
    end if;
    if a.resolved_kind in ('expedition','arena','tournament','dungeon','deep','raid') then
      -- SQL34 B3: the health potions this activity's fights drank (in its stored logs) leave the bag, after the reward plan's
      -- inventory baseline was checked: from the unreserved stacks outside a pending build still held, never a listed one, never
      -- more than are held, never failing the settlement.
      if a.resolved_kind<>'raid' then perform private.consume_health_potions(a.gladiator_id,private.activity_potions_drunk(a.id)); end if;
      insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(owner,operation,receipt,a.gladiator_id,jsonb_build_object('kind','activity-settlement','activityId',a.id)
          ||case when grant_id is null then '{}'::jsonb else jsonb_build_object('grantId',grant_id) end,
          extensions.digest(a.id::text,'sha256'),result_summary);
      insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
        values(a.gladiator_id,receipt,(settlement->'rewards'->>'money')::bigint+(settlement->'rewards'->>'overflowMoney')::bigint,
          (settlement->'rewards'->>'renown')::bigint,a.resolved_kind);
    end if;
    update public.activities set status='completed',receipt_id=receipt,summary=result_summary,settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'receiptId',receipt,'newGrants',1,'summary',result_summary);
  end if;
  -- SQL34 B3 (Task 9b): the activity has ended, however its settlement ends (a grant, a checkpoint already written, a bot's): its
  -- set-aside goes, after its drinks were taken above, in this transaction.
  if not private.raid_is_afternoon_checkpoint(a.id) then delete from public.potion_set_asides released where released.activity_id=a.id; end if;
  update private.jobs set status='completed',result=outcome,completed_at_ms=now_ms where id=j.id;
  update private.job_attempts set finished_at_ms=now_ms,outcome='completed' where job_attempts.job_id=j.id and attempt=j.attempts;
  return outcome;
end $$;

create or replace function private.accept_dungeon_result(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  j private.jobs%rowtype; run private.dungeon_runs%rowtype; anchor record; frozen_plan jsonb;
  f jsonb; stage jsonb; outcome jsonb; reward jsonb; loot jsonb; log jsonb; ref jsonb;
  next_stage integer:=0; fight_count integer; stage_count integer; fight_ordinal integer:=0; member_count integer;
  stage_ms bigint; start_ms bigint; end_ms bigint; previous_end bigint;
  members_seen text[]:='{}'::text[]; terminals uuid[]; bot_terminals uuid[]; entered jsonb; wins jsonb; prior_job uuid; reveal_job uuid;
  bot_seats jsonb; boss jsonb; entry jsonb; unit jsonb; armor_total double precision; armor_count integer; targeting jsonb;
  frozen_input jsonb; frozen_roles jsonb; previous_log jsonb; pve_enabled boolean; bridge_kind text;
  member_level bigint; level_limit bigint;
begin
  select * into j from private.jobs where id=job;
  if not found then return false; end if;
  select * into run from private.dungeon_runs r where r.run_id=j.input->>'runId' and r.slot_index=j.slot_index;
  if not found then return false; end if;
  select a.id,a.gladiator_id,a.starts_at_ms,a.ends_at_ms,s.rules_version,s.seed into anchor
    from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
    join private.activity_snapshots s on s.activity_id=a.id
    where m.run_id=run.run_id and m.seat=0 and a.slot_index=run.slot_index and a.resolved_kind='dungeon';
  if not found or j.activity_id is distinct from anchor.id or j.gladiator_id is distinct from anchor.gladiator_id
    or j.rules_version is distinct from anchor.rules_version then return false; end if;

  frozen_input:=private.pve_dungeon_simulation_input(run,anchor.starts_at_ms,anchor.rules_version);
  pve_enabled:=coalesce(frozen_input->>'pveVersion'='pve-v1',false);
  if frozen_input ? 'pveVersion' and not pve_enabled then return false; end if;
  if pve_enabled then frozen_roles:=private.pve_dungeon_roles(frozen_input->'seats'); end if;

  if j.kind='simulation' and j.input->>'kind'='dungeon' then
    targeting:=run.assignment->'dungeonTargetingVersion';
    if (targeting is not null and (targeting<>'1'::jsonb or anchor.rules_version not in ('v3','v4')))
      or exists(select 1 from jsonb_array_elements(run.assignment->'seats') seat
        left join private.activity_snapshots frozen on seat->>'kind'='human' and frozen.activity_id=(seat->>'activityId')::uuid
        where seat->>'kind'='human' and (frozen.activity_id is null
          or frozen.snapshot->'dungeonTargetingVersion' is distinct from targeting
          or seat->'targetPriority' is distinct from frozen.snapshot->'targetPriority'
          or frozen.snapshot->'choice'->'difficulty' is distinct from frozen_input->'difficulty')) then return false; end if;
    if j.dedupe_key<>'dungeon:'||run.run_id or j.seed<>run.seed or j.due_at_ms<>anchor.starts_at_ms
      or j.input is distinct from frozen_input
      or jsonb_typeof(result) is distinct from 'object' or result->'runId' is distinct from to_jsonb(run.run_id)
      or result->'rulesVersion' is distinct from to_jsonb(anchor.rules_version)
      or result->'dungeonId' is distinct from to_jsonb(run.dungeon_id) or result->>'catalogVersion' is distinct from
        (case when anchor.rules_version='v4' and private.pve30_dungeon_level(run.dungeon_id,'v4')>=17 then 'v2' else 'v1' end)
      or coalesce(result->>'dungeonMode','standard') is distinct from run.dungeon_mode
      or result->'difficulty' is distinct from frozen_input->'difficulty'
      or (frozen_input ? 'difficulty' and not pve_enabled)
      or jsonb_typeof(result->'fights') is distinct from 'array' or jsonb_typeof(result->'stages') is distinct from 'array'
      or jsonb_typeof(result->'outcomes') is distinct from 'array'
      or result ?| array['pve','pveVersion','roleXp'] then return false; end if;
    fight_count:=jsonb_array_length(result->'fights'); stage_count:=jsonb_array_length(result->'stages');
    if fight_count not between 1 and 4 or stage_count not between 4 and 10
      or (pve_enabled and stage_count<>2*fight_count+2) then return false; end if;
    select coalesce(jsonb_agg(s),'[]'::jsonb) into bot_seats from jsonb_array_elements(run.assignment->'seats') s where s->>'kind'='bot';
    for f in select * from jsonb_array_elements(result->'fights') loop
      fight_ordinal:=fight_ordinal+1;
      if f->'ordinal' is distinct from to_jsonb(fight_ordinal)
        or f->>'kind' is distinct from (case when fight_ordinal=4 then 'major' else 'room' end)
        or f->'offsetMs' is distinct from to_jsonb(fight_ordinal*960000)
        or jsonb_typeof(f->'won') is distinct from 'boolean' then return false; end if;
      begin
        if pve_enabled then log:=private.safe_pve_log(f->'log',frozen_roles,true);
        else log:=private.safe_party_log(f->'log'); end if;
      exception when data_exception then return false;
      end;
      if log->>'battleId'<>run.run_id||':fight:'||fight_ordinal or log->>'rulesVersion'<>anchor.rules_version
        or f->'won' is distinct from to_jsonb(log->'winnerSide'='0'::jsonb) then return false; end if;
      if pve_enabled then
        if not private.pve_dungeon_roster_valid(log,frozen_input->'seats',previous_log,fight_ordinal,run.dungeon_mode)
          or (fight_ordinal<fight_count and not (f->'won'='true'::jsonb))
          or (fight_ordinal=fight_count and fight_count<4 and f->'won'='true'::jsonb and exists(
            select 1 from jsonb_array_elements(log->'participants') with ordinality fighter(val,n)
            where fighter.val->>'side'='0' and (log->'finalHp'->>(fighter.n::integer-1))::numeric>0)) then return false; end if;
        previous_log:=log;
      end if;
      if fight_ordinal=4 and (result->>'catalogVersion'='v2' or frozen_input ? 'difficulty') and exists (
        select 1 from jsonb_array_elements(log->'events') event
        join jsonb_array_elements(log->'participants') attacker on attacker->'id'=event->'attackerId' and attacker->>'role'='major'
        join jsonb_array_elements(log->'participants') defender on defender->'id'=event->'defenderId'
        where event->>'kind'='attack' and (event->>'damage')::numeric>floor((defender->>'maxHealth')::numeric*.3))
        then return false; end if;
      -- Every visible marker must match the human seat and that seat's immutable plan.
      if exists(select 1 from jsonb_array_elements(log->'events') attack where attack ? 'targetReason'
        and (targeting is null or not exists(select 1 from jsonb_array_elements(run.assignment->'seats') seat
          join jsonb_array_elements(log->'participants') participant on participant->'seat'=seat->'seat'
            and participant->'gladiatorId'=seat->'gladiatorId' and participant->>'role'='gladiator'
            and participant->'id'=seat->'gladiatorId'
          where seat->>'kind'='human' and participant->'id'=attack->'attackerId'
            and seat->'targetPriority'=attack->'targetReason'))) then return false; end if;
      -- A bot starts the first fight and can fall thereafter. Its frozen identity cannot be presented as another role or seat.
      if exists(select 1 from jsonb_array_elements(log->'participants') p
        where p->>'role'='bot' and not exists(select 1 from jsonb_array_elements(bot_seats) s
          where p->'seat'=s->'seat' and p->'gladiatorId'=s->'gladiatorId' and p->'name'=s->'name'))
        or exists(select 1 from jsonb_array_elements(bot_seats) s where
          exists(select 1 from jsonb_array_elements(log->'participants') p where p->>'role'<>'bot'
            and ((p->'side'='0'::jsonb and p->'seat'=s->'seat') or p->'id'=s->'gladiatorId' or p->'gladiatorId'=s->'gladiatorId'))
          or (fight_ordinal=1 and not exists(select 1 from jsonb_array_elements(log->'participants') p
            where p->>'role'='bot' and p->'seat'=s->'seat'))) then return false; end if;
    end loop;
    if pve_enabled and exists(
      select 1 from jsonb_array_elements(frozen_input->'seats') seat
      where seat->>'kind'='human' and (
        (select count(*) from jsonb_array_elements(result->'fights') f0 cross join lateral jsonb_array_elements(f0->'log'->'events') e
          where e->>'kind'='potion' and e->'drinkerId'=seat->'gladiatorId')>coalesce((seat->'healthPotion'->>'count')::integer,0)
        or exists(select 1 from jsonb_array_elements(result->'fights') f0 cross join lateral jsonb_array_elements(f0->'log'->'events') e
          where e->>'kind'='potion' and e->'drinkerId'=seat->'gladiatorId'
            and e->'belowPercent' is distinct from seat->'healthPotion'->'belowPercent'))) then return false; end if;
    -- SQL35 section 2: the entry boss a v3 plan froze before room 1 (DungeonRunPlan.boss), exactly entryArmor, averageArmor, maxHp
    -- and damage; a v2 plan never has one. entryArmor is the party's armor logged in fight 1, by seat, one per seat of the run;
    -- averageArmor the mean of least(35, armor) (RULES_V3.dungeon.armorCap) over those seats, or in Troll Hall over the gladiators'
    -- seats only (its armorSource human-entry-seats), summed in seat order in double precision as the worker computes it; maxHp and
    -- damage are positive safe integers equal to the major's logged maxHealth and weaponDamage in fight 4 when the party reached it.
    -- Type and range guards precede the casts.
    if anchor.rules_version in ('v3','v4') then
      boss:=result->'boss';
      if jsonb_typeof(boss) is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(boss) k) is distinct from array['averageArmor','damage','entryArmor','maxHp']
        or jsonb_typeof(boss->'entryArmor') is distinct from 'array' or jsonb_typeof(boss->'averageArmor') is distinct from 'number'
        or not private.safe_integer(boss->'maxHp',1) or not private.safe_integer(boss->'damage',1) then return false; end if;
      select jsonb_agg(p->'armor' order by (p->>'seat')::numeric) into entry
        from jsonb_array_elements(result->'fights'->0->'log'->'participants') p where p->'side'='0'::jsonb;
      if boss->'entryArmor' is distinct from entry or jsonb_array_length(entry) is distinct from jsonb_array_length(run.assignment->'seats')
        or (boss->>'averageArmor')::numeric not between 0 and 35 then return false; end if;
      armor_total:=0; armor_count:=0;
      for unit in select p from jsonb_array_elements(result->'fights'->0->'log'->'participants') p
        where p->'side'='0'::jsonb and (run.dungeon_id in ('wolf-den','raider-stronghold') or p->>'role'='gladiator') order by (p->>'seat')::numeric loop
        armor_total:=armor_total+least(35::numeric,(unit->>'armor')::numeric)::double precision; armor_count:=armor_count+1;
      end loop;
      if armor_count=0 or (boss->>'averageArmor')::double precision<>armor_total/armor_count then return false; end if;
      if fight_count=4 and (not exists(select 1 from jsonb_array_elements(result->'fights'->3->'log'->'participants') p where p->>'role'='major')
        or exists(select 1 from jsonb_array_elements(result->'fights'->3->'log'->'participants') p where p->>'role'='major'
          and (p->'maxHealth' is distinct from boss->'maxHp' or p->'weaponDamage' is distinct from boss->'damage'))) then return false; end if;
    elsif result ? 'boss' then return false;
    end if;

    fight_ordinal:=0; previous_end:=anchor.starts_at_ms;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      if stage->>'id' is distinct from run.run_id||':'||next_stage
        or coalesce(stage->>'kind','') not in ('depart','room','major','exploration','travel','return')
        or jsonb_typeof(stage->'label') is distinct from 'string' or stage->>'label'=''
        or not private.safe_integer(stage->'revealedAtMs') or not private.safe_integer(stage->'startedAtMs')
        or not private.safe_integer(stage->'endsAtMs') then return false; end if;
      stage_ms:=(stage->>'revealedAtMs')::numeric; start_ms:=(stage->>'startedAtMs')::numeric; end_ms:=(stage->>'endsAtMs')::numeric;
      if stage_ms<previous_end or stage_ms>start_ms or start_ms>end_ms or end_ms>anchor.ends_at_ms then return false; end if;
      if next_stage=0 then
        if stage->>'kind'<>'depart' or stage_ms<>anchor.starts_at_ms or start_ms<>anchor.starts_at_ms then return false; end if;
      elsif next_stage=stage_count-1 then
        if stage->>'kind'<>'return' or stage_ms<>anchor.ends_at_ms or start_ms<>anchor.ends_at_ms then return false; end if;
      elsif stage->>'kind'='depart' then return false;
      end if;
      if pve_enabled then
        if stage ? 'battleLog' or (next_stage between 1 and stage_count-2 and
          ((next_stage % 2=1) is distinct from (stage->>'kind' in ('room','major')))) then return false; end if;
        if next_stage=0 and end_ms<>anchor.starts_at_ms+960000 then return false; end if;
        if next_stage between 1 and stage_count-2 and next_stage%2=0 then
          f:=result->'fights'->(fight_ordinal-1);
          bridge_kind:=case when fight_ordinal=4 and f->'won'='true'::jsonb then 'travel'
            when f->'won'='false'::jsonb or not exists(
              select 1 from jsonb_array_elements(f->'log'->'participants') with ordinality fighter(val,n)
              where fighter.val->>'side'='0' and (f->'log'->'finalHp'->>(fighter.n::integer-1))::numeric>0
            ) then 'return' else 'exploration' end;
          if stage->>'kind' is distinct from bridge_kind or stage_ms<>previous_end or start_ms<>stage_ms
            or end_ms<>(case when bridge_kind='exploration' then anchor.starts_at_ms+(fight_ordinal+1)*960000 else anchor.ends_at_ms end)
            then return false; end if;
        end if;
      end if;
      if stage->>'kind' in ('room','major') then
        f:=result->'fights'->fight_ordinal;
        fight_ordinal:=fight_ordinal+1;
        ref:=stage->'fight';
        if f is null or stage->'kind' is distinct from f->'kind'
          or ref->'runId' is distinct from to_jsonb(run.run_id) or ref->'ordinal' is distinct from to_jsonb(fight_ordinal)
          or stage_ms<>anchor.starts_at_ms+fight_ordinal*960000 or start_ms<>stage_ms
          or end_ms<>start_ms+(f->'log'->>'durationMs')::numeric then return false; end if;
      elsif stage ? 'fight' then return false;
      end if;
      previous_end:=end_ms; next_stage:=next_stage+1;
    end loop;
    if fight_ordinal<>fight_count then return false; end if;

    select count(*)::integer,array_agg(st.id order by m.seat) into member_count,terminals
      from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
      left join private.jobs st on st.dedupe_key='settlement:'||a.id and st.kind='settlement'
        and st.activity_id=a.id and st.gladiator_id=a.gladiator_id and st.slot_index=run.slot_index
      where m.run_id=run.run_id and a.slot_index=run.slot_index and a.resolved_kind='dungeon';
    if member_count not between 1 and 3 or jsonb_array_length(result->'outcomes')<>member_count
      or array_position(terminals,null) is not null then return false; end if;
    -- Bots have internal terminals, but the member outcomes and reward checks below remain human-only.
    select coalesce(array_agg(st.id),'{}') into bot_terminals from jsonb_array_elements(bot_seats) s
      left join private.jobs st on st.dedupe_key='settlement:'||(s->>'activityId') and st.kind='settlement'
        and st.activity_id=(s->>'activityId')::uuid and st.gladiator_id=(s->>'gladiatorId')::uuid
        and st.slot_index=run.slot_index and st.due_at_ms=anchor.ends_at_ms;
    if array_position(bot_terminals,null) is not null then return false; end if;
    for outcome in select * from jsonb_array_elements(result->'outcomes') loop
      reward:=outcome->'rewards';
      if jsonb_typeof(outcome->'activityId') is distinct from 'string' or jsonb_typeof(outcome->'gladiatorId') is distinct from 'string'
        or outcome->>'activityId'=any(members_seen)
        or not exists(select 1 from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
          where m.run_id=run.run_id and m.activity_id::text=outcome->>'activityId' and a.gladiator_id::text=outcome->>'gladiatorId')
        or coalesce(outcome->>'result','') not in ('victory','defeat') or jsonb_typeof(outcome->'success') is distinct from 'boolean'
        or jsonb_typeof(outcome->'overLevel') is distinct from 'boolean'
        or outcome->'success' is distinct from to_jsonb(outcome->>'result'='victory')
        or not private.safe_integer(reward->'xp') or not private.safe_integer(reward->'money')
        or jsonb_typeof(reward->'loot') is distinct from 'array' then return false; end if;
      -- Check ordinals against the accepted fight log identities and winners; the executor still owns all reward amounts.
      select coalesce(jsonb_agg(fight.val->'ordinal' order by fight.n),'[]'::jsonb),
        coalesce(jsonb_agg(fight.val->'ordinal' order by fight.n) filter(where fight.val->'won'='true'::jsonb),'[]'::jsonb)
        into entered,wins from jsonb_array_elements(result->'fights') with ordinality fight(val,n)
        where exists(select 1 from jsonb_array_elements(fight.val->'log'->'participants') p
          where p->>'role'='gladiator' and p->'gladiatorId'=outcome->'gladiatorId');
      if outcome->'entered' is distinct from entered or outcome->'won' is distinct from wins
        or outcome->'success' is distinct from to_jsonb(wins @> '[4]'::jsonb) then return false; end if;
      if result->>'catalogVersion'='v2' and private.pve30_dungeon_reward_valid(run.dungeon_id,run.dungeon_mode,
        (select (seat.value->>'level')::bigint from jsonb_array_elements(run.assignment->'seats') seat
          where seat.value->>'activityId'=outcome->>'activityId'),wins,outcome) is not true then return false; end if;
      if frozen_input ? 'difficulty' and result->>'catalogVersion'='v1' then
        select (seat.value->>'level')::bigint into member_level from jsonb_array_elements(run.assignment->'seats') seat
          where seat.value->>'activityId'=outcome->>'activityId' and seat.value->>'kind'='human';
        level_limit:=case run.dungeon_id when 'wolf-den' then 8 when 'raider-stronghold' then 12 end;
        if member_level is null or outcome->'overLevel' is distinct from to_jsonb(coalesce(member_level>level_limit,false))
          then return false; end if;
      end if;
      if not private.hard_mode_dungeon_loot_valid(outcome,frozen_input->'difficulty') then return false; end if;
      for loot in select * from jsonb_array_elements(reward->'loot') loop
        if jsonb_typeof(loot->'catalogId') is distinct from 'string' or loot->>'catalogId'=''
          or loot->>'catalogVersion' is distinct from (case when loot->>'catalogId'='salvage' then 'v1' else result->>'catalogVersion' end)
          or loot->>'origin' is distinct from 'expedition' or not private.safe_integer(loot->'quantity',1) then return false; end if;
      end loop;
      members_seen:=array_append(members_seen,outcome->>'activityId');
    end loop;

    insert into private.dungeon_results(run_id,simulation_job_id,plan,created_at_ms)
      values(run.run_id,j.id,result,private.planning_now_ms()) on conflict(run_id) do nothing;
    if not found then return false; end if;
    prior_job:=j.id; next_stage:=0;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('reveal','dungeon-reveal:'||run.run_id||':'||next_stage,run.slot_index,anchor.gladiator_id,anchor.id,
          jsonb_build_object('kind','dungeon-reveal','runId',run.run_id,'ordinal',next_stage),anchor.seed,j.rules_version,
          (stage->>'revealedAtMs')::numeric::bigint) on conflict(dedupe_key) do nothing;
      select id into reveal_job from private.jobs where dedupe_key='dungeon-reveal:'||run.run_id||':'||next_stage;
      insert into private.job_dependencies values(reveal_job,prior_job) on conflict do nothing;
      prior_job:=reveal_job; next_stage:=next_stage+1;
    end loop;
    insert into private.job_dependencies(job_id,prerequisite_id)
      select id,prior_job from unnest(terminals||bot_terminals) t(id) on conflict do nothing;
    return true;

  elsif j.kind='reveal' and j.input->>'kind'='dungeon-reveal' then
    if j.seed<>anchor.seed or not private.safe_integer(j.input->'ordinal')
      or j.due_at_ms>private.planning_now_ms() or not private.dependencies_ready(j.id) then return false; end if;
    if (j.input->>'ordinal')::numeric>9 then return false; end if;
    next_stage:=(j.input->>'ordinal')::numeric;
    if j.dedupe_key<>'dungeon-reveal:'||run.run_id||':'||next_stage then return false; end if;
    select d.plan into frozen_plan from private.dungeon_results d where d.run_id=run.run_id;
    stage:=frozen_plan->'stages'->next_stage;
    if stage is null or j.due_at_ms<>(stage->>'revealedAtMs')::numeric then return false; end if;
    ref:=stage->'fight';
    stage:=private.json_project(stage,array['kind','label','revealedAtMs','startedAtMs','endsAtMs']);
    if ref is not null then
      fight_ordinal:=(ref->>'ordinal')::numeric;
      f:=frozen_plan->'fights'->(fight_ordinal-1);
      begin
        if pve_enabled then log:=private.safe_pve_log(f->'log',frozen_roles,true);
        else log:=private.safe_party_log(f->'log'); end if;
      exception when data_exception then return false;
      end;
      insert into public.dungeon_fights(run_id,ordinal,reveal_at_ms,log)
        values(run.run_id,fight_ordinal,j.due_at_ms,log) on conflict(run_id,ordinal) do nothing;
      stage:=stage||jsonb_build_object('fight',jsonb_build_object('runId',run.run_id,'ordinal',fight_ordinal));
    end if;
    -- Shared reveal: only KEY SHARE on the activity FKs after the reveal job row. Member settlements wait on it.
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage)
      select m.activity_id,next_stage,j.due_at_ms,stage||jsonb_build_object('id',m.activity_id::text||':'||next_stage)
      from private.dungeon_run_members m where m.run_id=run.run_id order by m.seat
      on conflict(activity_id,ordinal) do nothing;
    return true;
  end if;
  return false;
end $$;

create or replace function private.safe_settlement(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r jsonb:=value->'rewards'; e jsonb; items jsonb:='[]'::jsonb; expiry jsonb; k text; result jsonb;
  overflow jsonb:='[]'::jsonb; total numeric:=0; dungeon jsonb:=value->'dungeon'; bouts jsonb:='[]'::jsonb; bout_number integer:=0;
begin
  if jsonb_typeof(value) is distinct from 'object' or jsonb_typeof(r) is distinct from 'object'
    or coalesce(value->>'result','') not in ('completed','victory','defeat') or jsonb_typeof(value->'success') is distinct from 'boolean'
    or jsonb_typeof(r->'items') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
  foreach k in array array['money','renown','xp','attributePoints','overflowMoney'] loop
    if not private.safe_integer(r->k) then raise exception 'invalid settlement outcome'; end if;
  end loop;
  for e in select * from jsonb_array_elements(r->'items') loop
    if jsonb_typeof(e) is distinct from 'object' or jsonb_typeof(e->'catalogId') is distinct from 'string'
      or jsonb_typeof(e->'catalogVersion') is distinct from 'string' or e->>'catalogId'='' or e->>'catalogVersion'=''
      or (case when e->>'catalogVersion'='v2' then not exists(
        select 1 from private.pve30_item_templates() t where e->'tier'=to_jsonb(t.tier)
          and e->>'catalogId'=t.template||':'||t.tier||':'||(e->>'rarity') and e->'quantity'='1'::jsonb)
        else e->'tier' not in ('1'::jsonb,'5'::jsonb,'10'::jsonb) or e->'tier' is null end)
      or coalesce(e->>'rarity','') not in ('common','uncommon','rare') or not private.safe_integer(e->'quantity',1) then raise exception 'invalid settlement outcome'; end if;
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  if jsonb_typeof(value->'replayExpiry') is distinct from 'object' then raise exception 'invalid settlement outcome'; end if;
  if value->'replayExpiry'->>'state'='available' then
    if not private.safe_integer(value->'replayExpiry'->'expiresAtMs') then raise exception 'invalid settlement outcome'; end if;
    expiry:=jsonb_build_object('state','available','expiresAtMs',value->'replayExpiry'->'expiresAtMs');
  elsif value->'replayExpiry'->>'state'='expired' then expiry:=jsonb_build_object('state','expired');
  else raise exception 'invalid settlement outcome'; end if;
  result:=jsonb_build_object('result',value->'result','success',value->'success','replayExpiry',expiry,
    'rewards',jsonb_build_object('money',r->'money','renown',r->'renown','xp',r->'xp','attributePoints',r->'attributePoints','overflowMoney',r->'overflowMoney','items',items));
  if r ? 'overflow' then
    if jsonb_typeof(r->'overflow') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
    for e in select * from jsonb_array_elements(r->'overflow') loop
      if jsonb_typeof(e) is distinct from 'object' or jsonb_typeof(e->'catalogId') is distinct from 'string'
        or jsonb_typeof(e->'catalogVersion') is distinct from 'string' or e->>'catalogId'='' or e->>'catalogVersion'=''
        or not private.safe_integer(e->'quantity',1) or not private.safe_integer(e->'unitValue') or not private.safe_integer(e->'money')
        then raise exception 'invalid settlement outcome'; end if;
      if (e->>'quantity')::numeric*(e->>'unitValue')::numeric<>(e->>'money')::numeric then raise exception 'invalid settlement outcome'; end if;
      total:=total+(e->>'money')::numeric;
      overflow:=overflow||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion',
        'quantity',e->'quantity','unitValue',e->'unitValue','money',e->'money'));
    end loop;
    if total<>(r->>'overflowMoney')::numeric then raise exception 'invalid settlement outcome'; end if;
    result:=jsonb_set(result,'{rewards,overflow}',overflow);
  end if;
  if value ? 'ratingDelta' then
    if not private.safe_integer(value->'ratingDelta',-9007199254740991) then raise exception 'invalid settlement outcome'; end if;
    result:=result||jsonb_build_object('ratingDelta',value->'ratingDelta');
  end if;
  if value->>'arenaMode'='unranked' then result:=result||jsonb_build_object('arenaMode','unranked'); end if;
  if r ? 'overflowSalvage' then
    if not private.safe_integer(r->'overflowSalvage') or (r->>'overflowSalvage')::numeric>20 then raise exception 'invalid Salvage conversion'; end if;
    result:=jsonb_set(result,'{rewards,overflowSalvage}',r->'overflowSalvage');
  end if;
  if r ? 'boundOverflow' then
    if jsonb_typeof(r->'boundOverflow') is distinct from 'array' then raise exception 'invalid Salvage conversion'; end if;
    if jsonb_array_length(r->'boundOverflow')>4 or exists(select 1 from jsonb_array_elements(r->'boundOverflow') x
      where jsonb_typeof(x) is distinct from 'object' or x-array['catalogId','catalogVersion','salvage']<>'{}'::jsonb
        or x->>'catalogVersion' is distinct from 'v2' or jsonb_typeof(x->'catalogId') is distinct from 'string'
        or x->'salvage' is null or x->'salvage' not in ('3','4','5')) then raise exception 'invalid Salvage conversion'; end if;
    result:=jsonb_set(result,'{rewards,boundOverflow}',r->'boundOverflow');
  end if;
  if value ? 'deep' then
    if jsonb_typeof(value->'deep') is distinct from 'object' or value->'deep'->'depth' is null
      or value->'deep'->'depth' not in ('15','20','25','30') then raise exception 'invalid Deep outcome'; end if;
    result:=result||jsonb_build_object('deep',jsonb_build_object('depth',value->'deep'->'depth')
      ||private.hard_mode_field(value->'deep'->>'difficulty'));
  end if;
  if value ? 'dungeon' then
    if jsonb_typeof(dungeon) is distinct from 'object'
      or private.pve30_dungeon_level(dungeon->>'id','v4') is null
      or not coalesce(dungeon->'terminalFight' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb),false)
      or jsonb_typeof(dungeon->'partyWon') is distinct from 'boolean' then raise exception 'invalid dungeon outcome'; end if;
    result:=result||jsonb_build_object('dungeon',jsonb_build_object('id',dungeon->'id',
      'terminalFight',dungeon->'terminalFight','partyWon',dungeon->'partyWon')
      ||case when dungeon->>'dungeonMode' in ('standard','challenge') and jsonb_typeof(dungeon->'challengeFallback')='boolean'
        then jsonb_build_object('dungeonMode',dungeon->'dungeonMode','challengeFallback',dungeon->'challengeFallback') else '{}'::jsonb end
      ||private.hard_mode_field(dungeon->>'difficulty'));
  end if;
  -- SQL35 section 4: a v3 evening's bouts as private.arena_rewards writes them: one to three, rounds 1, 2, 3 in order, each with its
  -- opponent's kind, its result, its renown and its nominal rating change.
  if value ? 'bouts' then
    if jsonb_typeof(value->'bouts') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
    if jsonb_array_length(value->'bouts') not between 1 and 3 then raise exception 'invalid settlement outcome'; end if;
    for e in select b.value from jsonb_array_elements(value->'bouts') with ordinality b(value,n) order by b.n loop
      bout_number:=bout_number+1;
      if jsonb_typeof(e) is distinct from 'object' or e->'round' is distinct from to_jsonb(bout_number)
        or jsonb_typeof(e->'kind') is distinct from 'string' or e->>'kind' not in ('human','npc','bot')
        or jsonb_typeof(e->'result') is distinct from 'string' or e->>'result' not in ('victory','defeat')
        or not private.safe_integer(e->'renown') or not private.safe_integer(e->'ratingDelta',-9007199254740991) then
        raise exception 'invalid settlement outcome';
      end if;
      bouts:=bouts||jsonb_build_array(jsonb_build_object('round',bout_number,'kind',e->'kind','result',e->'result','renown',e->'renown',
        'ratingDelta',e->'ratingDelta'));
    end loop;
    result:=result||jsonb_build_object('bouts',bouts);
  end if;
  -- SQL35 section 4 (Task 16 fix round 1): a rated v3 evening's rating before it, beside its bouts only.
  if value ? 'ratingBefore' then
    if not (value ? 'bouts') or not private.safe_integer(value->'ratingBefore') then raise exception 'invalid settlement outcome'; end if;
    result:=result||jsonb_build_object('ratingBefore',value->'ratingBefore');
  end if;
  return result;
end $$;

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
  -- SQL34 B1: a potion row holds a whole 1 to 10.
  if new.item->>'catalogId' in ('stamina-potion','health-potion') and (case when jsonb_typeof(new.item->'quantity')='number'
    then (new.item->>'quantity')::numeric not between 1 and 10 or trunc((new.item->>'quantity')::numeric)<>(new.item->>'quantity')::numeric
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
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak)
    ||private.json_project(plan,array['overflowSalvage','boundOverflow']);
end $$;

create or replace function public.forge_upgrade(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; item jsonb; target uuid;
  receipt uuid:=gen_random_uuid(); now_ms bigint; was integer; cost integer; spendable bigint; remaining integer; s record; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=forge_upgrade.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['itemId','kind','operationId']
    or c->>'kind' is distinct from 'forge-upgrade' or c->>'operationId' is distinct from operation_id::text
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
  -- A CATALOG_V1 weapon below FORGE.maxUpgrade (3); the guard keeps an upgrade a whole 1 to 3.
  if not (coalesce(item->>'catalogId','') ~ '^(sword|axe|spear|bow):(1|5|10):(common|uncommon|rare|renown)$' or (private.pve30_weapon(item) and private.pve30_item_matches(item))) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  was:=coalesce((item->>'upgrade')::numeric,0)::integer;
  if was>=3 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if item->'reservation'->>'kind' is not distinct from 'listing' then return jsonb_build_object('ok',false,'code','conflict'); end if;
  cost:=(array[2,4,6])[was+1];
  select coalesce(sum((i.item->>'quantity')::bigint),0) into spendable from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
  if spendable<cost then return jsonb_build_object('ok',false,'code','insufficient-funds'); end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('itemId',target,'upgrade',was+1,
    'salvageSpent',cost,'salvageLeft',spendable-cost));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  remaining:=cost;
  for s in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id loop
    exit when remaining=0;
    if s.quantity<=remaining then
      delete from public.item_instances where id=s.id;
      remaining:=remaining-s.quantity;
    else
      update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(s.quantity-remaining)) where i.id=s.id;
      remaining:=0;
    end if;
  end loop;
  update public.item_instances i set item=i.item||jsonb_build_object('upgrade',was+1) where i.id=target;
  return result;
end $$;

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
  if not (coalesce(item->>'catalogId','') ~ '^(sword|axe|spear|bow|round-shield|leather-hood|iron-helmet|light-armor|heavy-armor|light-boots|heavy-boots):(1|5|10):(common|uncommon|rare|renown)$' or private.pve30_item_matches(item)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  -- SALVAGE_YIELD (domain/forge.ts): byTier 1, 5, 10 -> 1, 2, 3; byRarity uncommon 1, rare 2 (common and renown 0).
  units:=(case when item->>'catalogVersion'='v2' then 3 else (array[1,2,3])[array_position(array['1','5','10'],split_part(item->>'catalogId',':',2))] end)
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

create or replace function private.prune_friend_social() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp();
  published bigint:=(select c.published_slot from private.coordinator c where c.singleton);
  horizon_ms bigint:=floor(extract(epoch from at_time-interval '168 hours')*1000)::bigint;
begin
  delete from private.friend_links f where f.id in (
    select pending.id from private.friend_links pending where pending.accepted_at is null and pending.expires_at<=at_time
    order by pending.expires_at,pending.id limit 250 for update skip locked);
  delete from private.friend_spars s where s.id in (
    select pending.id from private.friend_spars pending where pending.accepted_at is null and pending.expires_at<=at_time
    order by pending.expires_at,pending.id limit 250 for update skip locked);
  delete from private.friend_spars s where s.id in (
    select kept.id from private.friend_spars kept where kept.accepted_at is not null and kept.replay_expires_at<=at_time
    order by kept.replay_expires_at,kept.id limit 250 for update skip locked);
  delete from private.social_send_limits l where l.id in (
    select spent.id from private.social_send_limits spent where spent.created_at<=at_time-interval '24 hours'
    order by spent.created_at,spent.id limit 500 for update skip locked);

  -- Accepted consent survives a coordinator backlog until its snapshots have been published.
  delete from private.dungeon_parties p where p.id in (
    select stale.id from private.dungeon_parties stale
    where stale.slot_index<=horizon_ms/4800000 and (stale.status='cancelled' or stale.slot_index<=(
      select c.published_slot from private.coordinator c where c.singleton))
    -- A raid can finish in the next slot. Never let party expiry erase a pending final settlement or live replay.
    and not exists(select 1 from private.raid_bookings b join private.raid_runs r on r.booking_id=b.id
      where b.party_id=stale.id and (
        r.start_slot_index+case when r.content='ironwake-redoubt' then 2 else 1 end>horizon_ms/4800000
        or r.start_slot_index+case when r.content='ironwake-redoubt' then 1 else 0 end>published
        or exists(select 1 from private.raid_run_members m left join public.activities a
          on a.id=case when r.content='ironwake-redoubt' then m.evening_activity_id else m.afternoon_activity_id end
          where m.run_id=r.id and (a.id is null or a.status<>'completed'))))
    order by stale.slot_index,stale.id limit 250 for update skip locked);
  delete from private.dungeon_party_members m where m.id in (
    select stale.id from private.dungeon_party_members stale
    where (stale.status='pending' and stale.slot_index<=horizon_ms/4800000) or stale.resolved_at_ms<=horizon_ms
    order by stale.slot_index,stale.id limit 500 for update skip locked);
  -- Keep attempts through all catch-up in their week and through the replay window.
  delete from private.deep_bookings where id in (
    select b.id from private.deep_bookings b where b.slot_index<
      coalesce((select c.published_slot from private.coordinator c where c.singleton),0)-126
      order by b.slot_index,b.id limit 250 for update skip locked);
  -- No row lock in this subquery: a locking clause needs UPDATE, which service_role does not hold on deep_attempts (its rows
  -- are never updated). A concurrent prune waits on the delete and then skips the rows it removed (observed 2026-11-26).
  delete from private.deep_attempts where (owner_id,week_start_ms) in (
    select a.owner_id,a.week_start_ms from private.deep_attempts a where
      a.week_start_ms+604800000<coalesce((select c.published_slot from private.coordinator c where c.singleton),0)*4800000
      and a.slot_index<coalesce((select c.published_slot from private.coordinator c where c.singleton),0)-126
      order by a.slot_index,a.owner_id limit 250);
  delete from private.home_invites i where i.id in (
    select expired.id from private.home_invites expired where expired.expires_at<=at_time
    order by expired.expires_at,expired.id limit 250 for update skip locked);
  delete from private.raid_bookings b where b.id in (
    select stale.id from private.raid_bookings stale where stale.party_id is null
      and stale.slot_index+2<=horizon_ms/4800000 and (stale.status='cancelled' or stale.slot_index+1<=published)
      and not exists(select 1 from private.raid_runs r join private.raid_run_members m on m.run_id=r.id
        left join public.activities a on a.id=m.evening_activity_id where r.booking_id=stale.id
          and (a.id is null or a.status<>'completed'))
    order by stale.slot_index,stale.id limit 250 for update skip locked);
  delete from private.raid_weeks w where (w.owner_id,w.content,w.week_start_ms) in (
    select stale.owner_id,stale.content,stale.week_start_ms from private.raid_weeks stale
      where stale.week_start_ms+604800000<=least(horizon_ms,published*4800000-604800000)
        and stale.pending_run_id is null
      order by stale.week_start_ms,stale.owner_id,stale.content limit 250 for update skip locked);
end $$;

create or replace function private.season_prizes(version text, league text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case
    when version='v1' and league in ('bronze','silver','gold','champion') then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when version in ('v3','v4') and league in ('platinum','diamond') then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when private.rules_at_least_v2(version) then case league
      when 'bronze' then '[{"money":200,"renown":100,"title":"champion","badge":"gold"},{"money":120,"renown":60,"title":null,"badge":"silver"},{"money":80,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'silver' then '[{"money":300,"renown":100,"title":"champion","badge":"gold"},{"money":180,"renown":60,"title":null,"badge":"silver"},{"money":120,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'gold' then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'champion' then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    end
  end
$$;

create or replace function private.accept_pairing(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; frozen jsonb; expected jsonb; bracketed jsonb:='{}'::jsonb; routed jsonb:='{}'::jsonb; seen jsonb:='{}'::jsonb;
  e jsonb; s jsonb; x jsonb; r jsonb; gid text; human boolean; keys text[]; sides integer; league_id text; season bigint;
  now_ms bigint:=private.planning_now_ms(); partitioned boolean; bracket jsonb; tid text;
  opponent jsonb; human_strength_cents numeric;
  eligible jsonb:='{}'::jsonb; has_bracket boolean:=false; calendar boolean; required_route text; required_reason text;
  evening boolean; bout_round text; prefix text:=''; seat_key text; met jsonb:='{}'::jsonb; pair_key text;
begin
  select * into j from private.jobs where id=job;
  -- SQL35 section 3: a v3 job pairs an evening of three bouts per regular entrant.
  evening:=coalesce(j.rules_version in ('v3','v4'),false);
  partitioned:=j.input ? 'tournament';
  keys:=case when partitioned then array['assignments','tournament'] else array['assignments'] end;
  if j.kind is distinct from 'pair' or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'assignments') is distinct from 'array'
    or (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from keys then return false; end if;
  league_id:=j.input->>'league';
  season:=private.season_index(j.slot_index);
  if season is null or j.input->>'seasonId' is distinct from season::text then return false; end if;
  -- The frozen values of every Arena request of this slot and league: resolved Arena, or Rest by step 6.
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,'kind',a.resolved_kind,
      'rating',sn.snapshot->'starting'->'rating','strength',p.result->'arenaStrength','fighter',p.result->'arenaFighter','npc',p.result->'npcTemplate',
      'costs',sn.snapshot->'costs','snapshot',sn.snapshot,'requested',a.requested,'snapshotVersion',sn.rules_version,
      'preparationVersion',p.rules_version,'preparationResultVersion',p.result->'rulesVersion',
      'preparationSlot',p.slot_index,'preparationInputSlot',p.input->'slotIndex')),'{}'::jsonb) into frozen
    from public.activities a join private.activity_snapshots sn on sn.activity_id=a.id
    join private.jobs p on p.dedupe_key='prepare:'||a.slot_index||':'||a.gladiator_id and p.status='completed'
    where a.slot_index=j.slot_index and a.status='preparing' and a.requested->>'kind'='arena' and a.resolved_kind in ('arena','rest')
      and not (sn.snapshot ? 'botDirective') and sn.snapshot->'starting'->>'league'=league_id;
  select coalesce(jsonb_object_agg(f.key,f.value),'{}'::jsonb) into expected from jsonb_each(frozen) f where f.value->>'kind'='arena';
  if private.rules_at_least_v2(j.rules_version) then
    if not partitioned or not private.safe_integer(to_jsonb(j.slot_index)) then return false; end if;
    -- The frozen pool and cutoff opt-in must agree with the job that the worker actually received. This reconstructs
    -- only private frozen activity/preparation data, never the character's current opt-in or latest schedule.
    if j.input is distinct from jsonb_set(private.pairing_input(j.slot_index,league_id,season,j.rules_version),
      '{tournament,bracketSeed}',to_jsonb(encode(extensions.digest(j.seed||':bracket','sha256'),'hex'))) then return false; end if;
    calendar:=private.economy_tournament_slot(j.slot_index);
    for gid,x in select key,value from jsonb_each(frozen) loop
      if x->'snapshotVersion' is distinct from to_jsonb(j.rules_version) or x->'preparationVersion' is distinct from to_jsonb(j.rules_version)
        or x->'preparationResultVersion' is distinct from to_jsonb(j.rules_version) or x->'fighter'->'rulesVersion' is distinct from to_jsonb(j.rules_version)
        or x->'preparationSlot' is distinct from to_jsonb(j.slot_index) or x->'preparationInputSlot' is distinct from to_jsonb(j.slot_index)
        or x->'snapshot'->'rulesVersion' is distinct from to_jsonb(j.rules_version)
        or x->'snapshot'->'slotIndex' is distinct from to_jsonb(j.slot_index)
        or x->'snapshot'->'cutoffMs' is distinct from to_jsonb(j.slot_index*4800000)
        or x->'snapshot'->'activityId' is distinct from x->'activityId'
        or x->'snapshot'->'gladiatorId' is distinct from to_jsonb(gid)
        or x->'snapshot'->'choice' is distinct from x->'requested'
        or x->'snapshot'->'choice'->>'kind' is distinct from 'arena'
        or x->'snapshot'->'starting'->'league' is distinct from to_jsonb(league_id)
        or jsonb_typeof(x->'snapshot'->'starting'->'tournamentOptIn') is distinct from 'boolean'
        or not private.safe_integer(x->'snapshot'->'starting'->'stamina'->'current')
        or not private.safe_integer(x->'costs'->'arena') or x->'costs'->'tournament' is distinct from '0'::jsonb then return false; end if;
      -- Validate numeric types above before casting. Whole-number JSON spellings such as 25.0 remain valid.
      if (x->>'kind'='arena') is distinct from
        ((x->'snapshot'->'starting'->'stamina'->>'current')::numeric >= (x->'costs'->>'arena')::numeric) then return false; end if;
      if calendar and x->'snapshot'->'starting'->'tournamentOptIn'='true'::jsonb then
        eligible:=eligible||jsonb_build_object(gid,true);
      end if;
    end loop;
    has_bracket:=(select count(*) from jsonb_object_keys(eligible))>=2;
  end if;
  if partitioned then
    if jsonb_typeof(result->'tournament') is distinct from 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(result->'tournament') k) is distinct from array['bracket','routes']
      or jsonb_typeof(result->'tournament'->'routes') is distinct from 'array' then return false; end if;
    for r in select value from jsonb_array_elements(result->'tournament'->'routes') loop
      if jsonb_typeof(r) is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(r) k)
          is distinct from array['activityId','gladiatorId','league','reason','route','staminaDebit']
        or jsonb_typeof(r->'gladiatorId') is distinct from 'string' then return false; end if;
      gid:=r->>'gladiatorId'; x:=frozen->gid;
      if x is null or routed ? gid or r->'activityId' is distinct from x->'activityId' or r->'league' is distinct from to_jsonb(league_id)
        then return false; end if;
      if private.rules_at_least_v2(j.rules_version) then
        -- Derive the required route from the complete eligible pool: a valid smaller bracket, or all-Rest suppression,
        -- is still invalid. Non-bracket entrants retain the preliminary ordinary-Arena affordability decision.
        required_route:=case when has_bracket and eligible ? gid then 'tournament' else x->>'kind' end;
        required_reason:=case when required_route='tournament' then 'bracket' when required_route='rest' then 'insufficient-stamina'
          when not calendar then 'not-tournament-slot' when x->'snapshot'->'starting'->'tournamentOptIn'='false'::jsonb then 'opted-out'
          else 'too-few-entrants' end;
        if r->>'route' is distinct from required_route or r->>'reason' is distinct from required_reason then return false; end if;
      elsif (x->>'kind'='rest') is distinct from (r->>'route'='rest') then return false; end if;
      -- Rest is exactly step 6's fallback at no cost; a bracket costs the frozen tournament price, regular Arena the Arena price.
      if not coalesce((r->>'route'='rest' and r->'reason'='"insufficient-stamina"'::jsonb and r->'staminaDebit'='0'::jsonb)
          or (r->>'route'='tournament' and r->'reason'='"bracket"'::jsonb and r->'staminaDebit'=x->'costs'->'tournament')
          or (r->>'route'='arena' and r->>'reason' in ('not-tournament-slot','opted-out','insufficient-stamina','too-few-entrants')
            and r->'staminaDebit'=x->'costs'->'arena'),false) then return false; end if;
      routed:=routed||jsonb_build_object(gid,true);
      if r->>'route'='tournament' then
        bracketed:=bracketed||jsonb_build_object(gid,jsonb_build_object('activityId',x->'activityId','rating',x->'rating','fighter',x->'fighter'));
        expected:=expected-gid;
      end if;
    end loop;
    if (select count(*) from jsonb_object_keys(routed))<>(select count(*) from jsonb_object_keys(frozen)) then return false; end if;
    bracket:=result->'tournament'->'bracket';
    if not private.valid_bracket(j.id,bracket,bracketed) then return false; end if;
  end if;
  for e in select value from jsonb_array_elements(result->'assignments') loop
    if jsonb_typeof(e) is distinct from 'object' or e->'kind' is null or e->'kind' not in ('"human"'::jsonb,'"npc"'::jsonb)
      or jsonb_typeof(e->'sides') is distinct from 'array' then return false; end if;
    human:=e->>'kind'='human';
    -- PL/pgSQL ends an IF condition at its first THEN, so the kind-dependent shape is computed first.
    keys:=case when human then array['battleId','kind','league','seasonId','sides','slotIndex']
      else array['battleId','kind','league','opponent','seasonId','sides','slotIndex'] end;
    -- SQL35 section 3: a v3 bout also names its round of the evening, a JSON 1, 2 or 3, which its battle id carries after the slot.
    if evening then
      keys:=case when human then array['battleId','kind','league','round','seasonId','sides','slotIndex']
        else array['battleId','kind','league','opponent','round','seasonId','sides','slotIndex'] end;
      bout_round:=case when jsonb_typeof(e->'round')='number' and e->>'round' in ('1','2','3') then e->>'round' end;
      if bout_round is null then return false; end if;
      prefix:='r'||bout_round||':';
    end if;
    sides:=case when human then 2 else 1 end;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(e) k) is distinct from keys
      or e->'slotIndex' is distinct from to_jsonb(j.slot_index) or e->'league' is distinct from to_jsonb(league_id)
      or e->'seasonId' is distinct from to_jsonb(season::text) or jsonb_array_length(e->'sides')<>sides then return false; end if;
    for s in select value from jsonb_array_elements(e->'sides') loop
      if jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(s->'gladiatorId') is distinct from 'string'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(s) k) is distinct from array['activityId','fighter','gladiatorId','rating','strength']
        then return false; end if;
      gid:=s->>'gladiatorId';
      x:=expected->gid;
      -- An entrant is a side once (v3: once in each round).
      seat_key:=case when evening then bout_round||':'||gid else gid end;
      if x is null or seen ? seat_key or s->'activityId' is distinct from x->'activityId' or s->'rating' is distinct from x->'rating'
        or s->'strength' is distinct from x->'strength' or s->'fighter' is distinct from x->'fighter' then return false; end if;
      seen:=seen||jsonb_build_object(seat_key,true);
    end loop;
    if human then
      if e->'battleId' is distinct from to_jsonb('arena:'||j.slot_index||':'||prefix||(e->'sides'->0->>'gladiatorId')||':'||(e->'sides'->1->>'gladiatorId')) then
        return false;
      end if;
      -- v3: no two bouts of the evening between the same pair.
      if evening then
        pair_key:=least(e->'sides'->0->>'gladiatorId',e->'sides'->1->>'gladiatorId')||':'||greatest(e->'sides'->0->>'gladiatorId',e->'sides'->1->>'gladiatorId');
        if met ? pair_key then return false; end if;
        met:=met||jsonb_build_object(pair_key,true);
      end if;
    else
      gid:=e->'sides'->0->>'gladiatorId';
      if e->'battleId' is distinct from to_jsonb('arena:'||j.slot_index||':'||prefix||gid||':npc') or jsonb_typeof(e->'opponent') is distinct from 'object' then
        return false;
      end if;
      if (select array_agg(k order by k collate "C") from jsonb_object_keys(e->'opponent') k) is distinct from array['id','snapshot']
        or e->'opponent'->'id' is distinct from to_jsonb('npc:'||gid) or e->'opponent'->'snapshot' is distinct from expected->gid->'npc' then
        return false;
      end if;
    end if;
  end loop;
  -- Complete: every regular-Arena entrant appeared, each exactly once (v3: once in each of the three rounds); duplicates were refused
  -- above.
  if (select count(*) from jsonb_object_keys(seen))<>(case when evening then 3 else 1 end)*(select count(*) from jsonb_object_keys(expected))
    then return false; end if;
  for e in select value from jsonb_array_elements(result->'assignments') with ordinality as proposed(value,position) order by position loop
    if private.rules_at_least_v2(j.rules_version) and e->>'kind'='npc' then
      gid:=e->'sides'->0->>'gladiatorId';
      human_strength_cents:=(expected->gid->>'strength')::numeric*100;
      -- All prior boundaries have settled before this phase. This slot cannot reveal until all pairing jobs complete.
      select jsonb_build_object('id',d.gladiator_id,'name',s.snapshot->'botArena'->'name','snapshot',s.snapshot->'botArena'->'snapshot') into opponent
      from private.bot_slot_duty d
      join public.activities a on a.slot_index=d.slot_index and a.gladiator_id=d.gladiator_id
      join private.activity_snapshots s on s.activity_id=a.id
      left join private.bot_arena_history h on h.bot_id=d.gladiator_id and h.human_id=gid::uuid and h.last_slot<j.slot_index
      where d.slot_index=j.slot_index and d.directive='arena' and a.status='preparing' and a.resolved_kind='arena'
        and s.rules_version=j.rules_version and s.snapshot->'starting'->>'league'=league_id
        and 4*(s.snapshot->'botArena'->>'strengthCents')::numeric between 3*human_strength_cents and 5*human_strength_cents
        -- SQL35 section 3: one bout a slot for a bot, or in a v3 evening one a round and never two against the same human.
        and not exists(select 1 from private.arena_assignments used where used.slot_index=j.slot_index and used.kind='bot'
          and (used.assignment->'opponent'->>'id')::uuid=d.gladiator_id
          and (not evening or used.round=(e->>'round')::smallint or used.assignment->'sides'->0->>'gladiatorId'=gid))
      order by h.last_slot nulls first,d.gladiator_id limit 1;
      if found then
        e:=e||jsonb_build_object('kind','bot','opponent',opponent,'battleId','arena:'||j.slot_index||':'
          ||case when evening then 'r'||(e->>'round')||':' else '' end||gid||':bot:'||(opponent->>'id'));
      end if;
    end if;
    -- SQL35 section 3: the bout's round (1 for every v1 and v2 bout).
    insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms,round)
      values(e->>'battleId',j.id,j.slot_index,league_id,season,e->>'kind',
        encode(extensions.digest(j.seed||':'||(e->>'battleId'),'sha256'),'hex'),e,now_ms,coalesce((e->>'round')::smallint,1));
    insert into private.arena_assignment_sides(activity_id,battle_id,side)
      select (side.value->>'activityId')::uuid,e->>'battleId',(side.ordinality-1)::smallint
      from jsonb_array_elements(e->'sides') with ordinality side(value,ordinality);
  end loop;
  if jsonb_typeof(bracket)='object' then
    tid:=bracket->>'id';
    insert into private.tournaments(id,pairing_job_id,slot_index,league,season_index,rules_version,starts_at_ms,settles_at_ms,size,rounds,reveal_at_ms,created_at_ms)
      values(tid,j.id,j.slot_index,league_id,season,j.rules_version,(bracket->>'startsAtMs')::bigint,(bracket->>'settlesAtMs')::bigint,
        (bracket->>'size')::integer,(bracket->>'rounds')::integer,bracket->'revealAtMs',now_ms);
    -- The display name is frozen with the entry: every bout log of the tournament carries the same names (decision 7).
    insert into private.tournament_entries(tournament_id,gladiator_id,activity_id,rank,rating,fighter,name)
      select tid,(t.value->>'gladiatorId')::uuid,(t.value->>'activityId')::uuid,(t.value->>'rank')::integer,(t.value->>'rating')::bigint,t.value->'fighter',g.name
      from jsonb_array_elements(bracket->'entries') t join public.gladiators g on g.id=(t.value->>'gladiatorId')::uuid;
    insert into private.tournament_bouts(id,tournament_id,round,position,parent_bout_ids,placed,bye,reveal_at_ms,seed,result)
      select o.value->>'id',tid,(o.value->>'round')::integer,(o.value->>'position')::integer,o.value->'parentBoutIds',nullif(o.value->'placed','null'::jsonb),
        (o.value->>'bye')::boolean,(o.value->>'revealAtMs')::bigint,
        case when (o.value->>'bye')::boolean then null else encode(extensions.digest(j.seed||':'||(o.value->>'id'),'sha256'),'hex') end,
        nullif(o.value->'result','null'::jsonb)
      from jsonb_array_elements(bracket->'bouts') o;
  end if;
  return true;
end $$;

create or replace function private.accept_arena_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; x private.arena_assignments%rowtype; seat private.arena_assignment_sides%rowtype;
  log jsonb; now_ms bigint; human boolean; sides integer; side jsonb; fighter jsonb; p jsonb; o jsonb;
  expected_id text; expected_gid jsonb; won boolean; delta numeric; bot boolean; gain bigint; evening_bouts integer; logged_bouts integer;
begin
  select * into j from private.jobs where id=job for update;
  now_ms:=private.planning_now_ms();
  if not found or j.status is distinct from 'leased' or j.lease_until_ms<=now_ms or j.due_at_ms>now_ms or not private.dependencies_ready(j.id) then
    return false;
  end if;
  select * into a from public.activities where id=j.activity_id;
  if a.resolved_kind is distinct from 'arena' then return false; end if;
  if j.kind='simulation' then
    select * into x from private.arena_assignments where battle_id=j.input->>'battleId';
    if not found or j.dedupe_key is distinct from 'arena:'||x.battle_id or jsonb_typeof(result) is distinct from 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from array['battleId','log','outcomes']
      or result->>'battleId' is distinct from x.battle_id or jsonb_typeof(result->'outcomes') is distinct from 'array' then
      return false;
    end if;
    begin
      log:=private.safe_battle_log(result->'log');
    exception when others then
      return false;
    end;
    human:=x.kind='human';
    bot:=x.kind='bot';
    -- SQL35 section 3: a bot bout's input assignment is the stored one with each human side's frozen healthPotion, exactly as
    -- private.prepare_activity_jobs writes it (a v3 human may hold one).
    if bot and (not private.rules_at_least_v2(j.rules_version) or j.input->'assignment' is distinct from jsonb_set(x.assignment,'{sides}',
      (select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
          then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
        from jsonb_array_elements(x.assignment->'sides') with ordinality potion_seat(value,n)
        left join private.activity_snapshots potion_snapshot on potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid)))
      then return false; end if;
    -- SQL35 section 3 (batch-2 ruling R2): a v3 bout's input names its assignment's round, and every potion drink in its log is a human
    -- side's whose frozen healthPotion has the drink's share and a count of at least that round (never the NPC's or the bot's).
    if j.rules_version in ('v3','v4') and (j.input->'round' is distinct from x.assignment->'round'
      or exists(select 1 from jsonb_array_elements(log->'events') drink where drink->>'kind'='potion' and not exists(
        select 1 from jsonb_array_elements(j.input->'assignment'->'sides') allowed
        where allowed->>'gladiatorId'=drink->>'drinkerId' and jsonb_typeof(allowed->'healthPotion')='object'
          and allowed->'healthPotion'->'belowPercent'=drink->'belowPercent'
          and case when jsonb_typeof(allowed->'healthPotion'->'count')='number' then (allowed->'healthPotion'->>'count')::numeric>=x.round end))) then
      return false;
    end if;
    sides:=case when human then 2 else 1 end;
    if log->>'battleId' is distinct from x.battle_id or log->>'rulesVersion' is distinct from j.rules_version
      or jsonb_array_length(result->'outcomes')<>sides
      or log->>'winnerId' not in (log->'participants'->0->>'id',log->'participants'->1->>'id')
      or (log->'events'->-1)->>'kind' is distinct from 'victory' or (log->'events'->-1)->>'winnerId' is distinct from log->>'winnerId' then
      return false;
    end if;
    -- Humans and bots use frozen public identities. The NPC uses npc:<entrant> with a null gladiatorId.
    for i in 0..1 loop
      p:=log->'participants'->i;
      if i<sides then
        side:=x.assignment->'sides'->i;
        fighter:=side->'fighter';
        expected_id:=side->>'gladiatorId';
        expected_gid:=side->'gladiatorId';
        if p->'name' is distinct from j.input->'names'->i then return false; end if;
      else
        fighter:=x.assignment->'opponent'->'snapshot';
        expected_id:=x.assignment->'opponent'->>'id';
        expected_gid:=case when bot then x.assignment->'opponent'->'id' else 'null'::jsonb end;
        if (bot and p->'name' is distinct from x.assignment->'opponent'->'name')
          or coalesce(p->>'name','')='' then return false; end if;
      end if;
      if p->>'id' is distinct from expected_id or p->'gladiatorId' is distinct from expected_gid
        or p->'classId' is distinct from fighter->'classId' or p->'stance' is distinct from fighter->'stance'
        or p->'attributes' is distinct from fighter->'attributes' or p->'maxHealth' is distinct from fighter->'maxHealth'
        or p->'initialHealth' is distinct from fighter->'maxHealth' or p->'armor' is distinct from fighter->'armor'
        or p->'weaponDamage' is distinct from fighter->'weaponDamage' or p->'attackIntervalMs' is distinct from fighter->'attackIntervalMs'
        or p->'equipmentSilhouettes' is distinct from fighter->'equipmentSilhouettes'
        or p->'arenaHitBonus' is distinct from fighter->'arenaHitBonus'
        or (bot and p->'efficiencyBasisPoints' is distinct from to_jsonb(floor((fighter->>'efficiency')::double precision*10000+0.5))) then
        return false;
      end if;
    end loop;
    -- SQL35 section 4: a v3 human bout's gain, K 12 from both sides' frozen ratings (the logged winner's against the other side's).
    if j.rules_version in ('v3','v4') and human then
      gain:=private.evening_rating_gain(
        (select (s.value->>'rating')::bigint from jsonb_array_elements(x.assignment->'sides') s where s.value->>'gladiatorId'=log->>'winnerId'),
        (select (s.value->>'rating')::bigint from jsonb_array_elements(x.assignment->'sides') s where s.value->>'gladiatorId' is distinct from log->>'winnerId'));
    end if;
    -- One outcome per side, in assignment order, consistent with the logged winner and the frozen ratings.
    for i in 0..sides-1 loop
      o:=result->'outcomes'->i;
      side:=x.assignment->'sides'->i;
      if jsonb_typeof(o) is distinct from 'object' or jsonb_typeof(o->'rewards') is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(o) k)
          is distinct from array['activityId','gladiatorId','ratingAfter','ratingBefore','ratingDelta','result','rewards','success']
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(o->'rewards') k)
          is distinct from array['attributePoints','items','money','overflowMoney','renown','xp']
        or o->'gladiatorId' is distinct from side->'gladiatorId' or o->'activityId' is distinct from side->'activityId' then
        return false;
      end if;
      won:=log->>'winnerId'=side->>'gladiatorId';
      if o->'result' is distinct from to_jsonb(case when won then 'victory' else 'defeat' end) or o->'success' is distinct from to_jsonb(won)
        or o->'rewards'->'money' is distinct from '0'::jsonb or o->'rewards'->'xp' is distinct from '0'::jsonb
        or o->'rewards'->'attributePoints' is distinct from '0'::jsonb or o->'rewards'->'overflowMoney' is distinct from '0'::jsonb
        or o->'rewards'->'items' is distinct from '[]'::jsonb or not private.safe_integer(o->'rewards'->'renown')
        or o->'ratingBefore' is distinct from side->'rating' or not private.safe_integer(o->'ratingAfter')
        or not private.safe_integer(o->'ratingDelta',-9007199254740991) then
        return false;
      end if;
      if j.rules_version in ('v3','v4') then
        -- SQL35 section 4: a bout of a v3 evening (RULES_V3.arenaEvening; domain arena.ts arenaOutcomes). A human bout pays 5 for the
        -- win and 1 for the loss and changes each side by the K-12 gain, plus for the winner and minus for the loser (zero-sum, the
        -- nominal change), its ratingAfter the side's frozen rating plus that change, floored at 0 (eveningRating of the one bout).
        -- A bot bout pays 1 and 0; a sentinel bout pays a win 1, or 2 when its frozen reward seed's first draw is below one half, and
        -- a loss 0; neither changes a rating.
        if human then
          if o->'rewards'->'renown' is distinct from to_jsonb(case when won then 5 else 1 end)
            or o->'ratingDelta' is distinct from to_jsonb(case when won then gain else -gain end)
            or o->'ratingAfter' is distinct from to_jsonb(greatest(0,(side->>'rating')::bigint+case when won then gain else -gain end)) then
            return false;
          end if;
        elsif o->'rewards'->'renown' is distinct from to_jsonb(case when not won then 0 when bot then 1
            else 1+case when private.seeded_first_draw(x.seed||':renown-rounding')<0.5 then 1 else 0 end end)
          or o->'ratingDelta' is distinct from '0'::jsonb or o->'ratingAfter' is distinct from side->'rating' then
          return false;
        end if;
      else
        -- V2 human-vs-human renown is 10/2. A fifth, floored, is 2/0. The other currencies are checked above.
        if bot and o->'rewards'->'renown' is distinct from to_jsonb((case when won then 10 else 2 end)/5) then return false; end if;
        delta:=(o->>'ratingAfter')::numeric-(o->>'ratingBefore')::numeric;
        if (o->>'ratingDelta')::numeric<>delta or (not human and delta<>0) or (human and won and delta<0) or (human and not won and delta>0) then
          return false;
        end if;
      end if;
    end loop;
    -- The base sanitizer drops every extra worker field. Only the validated opponent gets the public tag.
    if bot then log:=jsonb_set(log,'{participants,1,botTeam}','"ludus-nimbus"'::jsonb); end if;
    insert into private.arena_results(battle_id,simulation_job_id,log,outcomes,created_at_ms) values(x.battle_id,j.id,log,result->'outcomes',now_ms);
    return true;
  elsif j.kind='reveal' then
    -- SQL35 section 4: a v3 evening reveals all its bouts at minute 60 (plan decision D4), one bout stage a round (ordinal = round),
    -- each its own bout's frozen log labelled from this side ("Bout r of n: victory"), revealed and started together; a bot bout's
    -- stage is unranked and records the bot's last meeting with this human. Every bout's log must be in before any stage is written.
    if j.rules_version in ('v3','v4') then
      select count(*),count(r.log) into evening_bouts,logged_bouts from private.arena_assignment_sides own_seat
        left join private.arena_results r on r.battle_id=own_seat.battle_id where own_seat.activity_id=a.id;
      if evening_bouts=0 or logged_bouts<>evening_bouts or (j.input->>'ordinal')::integer is distinct from 1 then return false; end if;
      for seat in select own_seat.* from private.arena_assignment_sides own_seat
          join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
          where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
        select * into x from private.arena_assignments where battle_id=seat.battle_id;
        bot:=x.kind='bot';
        select r.log into log from private.arena_results r where r.battle_id=seat.battle_id;
        insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,x.round,j.due_at_ms,jsonb_build_object(
          'id',a.id::text||':'||x.round,'kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
          'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,
          'label','Bout '||x.round||' of '||evening_bouts||': '||case when log->>'winnerId'=a.gladiator_id::text then 'victory' else 'defeat' end,'battleLog',log)
          ||case when bot then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end);
        if bot then
          insert into private.bot_arena_history as h(human_id,bot_id,last_slot)
            values(a.gladiator_id,(x.assignment->'opponent'->>'id')::uuid,x.slot_index)
            on conflict(human_id,bot_id) do update set last_slot=excluded.last_slot where h.last_slot<excluded.last_slot;
        end if;
      end loop;
      return true;
    end if;
    -- The side's bout stage at minute 60: the battle's one frozen log, labelled from this side's perspective (exception 8).
    select * into seat from private.arena_assignment_sides where activity_id=a.id;
    select * into x from private.arena_assignments where battle_id=seat.battle_id;
    bot:=x.kind='bot';
    select r.log into log from private.arena_results r where r.battle_id=seat.battle_id;
    if log is null or (j.input->>'ordinal')::integer is distinct from 1 then return false; end if;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,1,j.due_at_ms,jsonb_build_object(
      'id',a.id::text||':1','kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
      'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,
      'label',case when log->>'winnerId'=a.gladiator_id::text then 'Bout: victory' else 'Bout: defeat' end,'battleLog',log)
      ||case when bot then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end);
    if bot then
      insert into private.bot_arena_history as h(human_id,bot_id,last_slot)
        values(a.gladiator_id,(x.assignment->'opponent'->>'id')::uuid,x.slot_index)
        on conflict(human_id,bot_id) do update set last_slot=excluded.last_slot where h.last_slot<excluded.last_slot;
    end if;
    return true;
  end if;
  return false;
end $$;

create or replace function private.accept_tournament_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; t private.tournaments%rowtype; o private.tournament_bouts%rowtype; e private.tournament_entries%rowtype;
  log jsonb; now_ms bigint; sides text[]; final boolean; keys text[]; winner text; loser text; p jsonb; fighter jsonb; label text; perspective text;
begin
  select * into j from private.jobs where id=job for update;
  now_ms:=private.planning_now_ms();
  if not found or j.status is distinct from 'leased' or j.lease_until_ms<=now_ms or j.due_at_ms>now_ms or not private.dependencies_ready(j.id) then
    return false;
  end if;
  select * into o from private.tournament_bouts where id=j.input->>'boutId' and tournament_id=j.input->>'tournamentId';
  if not found or o.bye then return false; end if;
  select * into t from private.tournaments where id=o.tournament_id;
  if j.kind='simulation' then
    final:=o.round=t.rounds;
    keys:=case when final then array['boutId','log','outcomes'] else array['boutId','log'] end;
    if o.result is not null or j.dedupe_key is distinct from 'tournament-bout:'||o.id or j.input->>'kind' is distinct from 'tournament-bout'
      or jsonb_typeof(result) is distinct from 'object' then
      return false;
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from keys or result->>'boutId' is distinct from o.id then
      return false;
    end if;
    begin
      log:=private.safe_battle_log(result->'log');
    exception when others then
      return false;
    end;
    -- The bout's two entrants, in order: its round-one placement, otherwise its parents' stored winners.
    if o.round=1 then
      sides:=array[o.placed->>0,o.placed->>1];
    else
      sides:=array[(select x.result->>'winnerId' from private.tournament_bouts x where x.id=o.parent_bout_ids->>0),
        (select x.result->>'winnerId' from private.tournament_bouts x where x.id=o.parent_bout_ids->>1)];
    end if;
    if sides[1] is null or sides[2] is null or log->>'battleId' is distinct from o.id or log->>'rulesVersion' is distinct from t.rules_version
      or log->>'winnerId' is null or log->>'winnerId' not in (sides[1],sides[2])
      or (log->'events'->-1)->>'kind' is distinct from 'victory' or (log->'events'->-1)->>'winnerId' is distinct from log->>'winnerId' then
      return false;
    end if;
    -- Each participant is its frozen entry: id and gladiatorId, the name frozen at acceptance and the frozen fighter at full health.
    for i in 0..1 loop
      p:=log->'participants'->i;
      select * into e from private.tournament_entries x where x.tournament_id=t.id and x.gladiator_id::text=sides[i+1];
      if not found then return false; end if;
      fighter:=e.fighter;
      if p->>'id' is distinct from sides[i+1] or p->>'gladiatorId' is distinct from sides[i+1] or p->'name' is distinct from to_jsonb(e.name)
        or p->'classId' is distinct from fighter->'classId' or p->'stance' is distinct from fighter->'stance'
        or p->'attributes' is distinct from fighter->'attributes' or p->'maxHealth' is distinct from fighter->'maxHealth'
        or p->'initialHealth' is distinct from fighter->'maxHealth' or p->'armor' is distinct from fighter->'armor'
        or p->'weaponDamage' is distinct from fighter->'weaponDamage' or p->'attackIntervalMs' is distinct from fighter->'attackIntervalMs'
        or p->'equipmentSilhouettes' is distinct from fighter->'equipmentSilhouettes'
        or p->'arenaHitBonus' is distinct from fighter->'arenaHitBonus' then
        return false;
      end if;
    end loop;
    winner:=log->>'winnerId';
    loser:=case when winner=sides[1] then sides[2] else sides[1] end;
    if final then
      if not private.valid_tournament_outcomes(t.id,o.id,winner,loser,result->'outcomes') then return false; end if;
    end if;
    -- Write once (09 exception 10): null to this result.
    update private.tournament_bouts x set result=jsonb_build_object('winnerId',winner,'loserId',loser,'log',log) where x.id=o.id and x.result is null;
    if not found then return false; end if;
    if final then
      insert into private.tournament_results(tournament_id,final_job_id,outcomes,created_at_ms) values(t.id,j.id,result->'outcomes',now_ms);
    end if;
    return true;
  elsif j.kind='reveal' then
    if j.dedupe_key is distinct from 'tournament-reveal:'||o.id or j.input->>'kind' is distinct from 'tournament-reveal' or o.result is null
      or j.due_at_ms is distinct from o.reveal_at_ms then
      return false;
    end if;
    log:=o.result->'log';
    winner:=o.result->>'winnerId';
    label:=case when o.round=t.rounds then 'Final' when o.round=t.rounds-1 then 'Semifinal' when o.round=t.rounds-2 then 'Quarterfinal'
      else 'Round '||o.round end;
    -- Exception 4: both entrants' bout stages, each labelled from its own perspective, and the bout's public result.
    for e in select x.* from jsonb_array_elements(log->'participants') with ordinality q(value,ordinality)
      join private.tournament_entries x on x.tournament_id=t.id and x.gladiator_id::text=q.value->>'gladiatorId' order by q.ordinality loop
      perspective:=case when e.gladiator_id::text=winner then 'victory' else 'defeat' end;
      insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(e.activity_id,o.round,j.due_at_ms,jsonb_build_object(
        'id',e.activity_id::text||':'||o.round,'kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
        'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,'label',label||': '||perspective,'battleLog',log));
    end loop;
    insert into public.tournament_bout_results(bout_id,tournament_id,ordinal,round,position,reveal_at_ms,result)
      values(o.id,t.id,t.size-(t.size>>(o.round-1))+o.position,o.round,o.position,j.due_at_ms,jsonb_build_object(
        'participants',(select jsonb_agg(jsonb_build_object('gladiatorId',x.gladiator_id,'name',x.name,'classId',x.fighter->'classId') order by q.ordinality)
          from jsonb_array_elements(log->'participants') with ordinality q(value,ordinality)
          join private.tournament_entries x on x.tournament_id=t.id and x.gladiator_id::text=q.value->>'gladiatorId'),
        'winnerId',winner,'bye',false,'battleLog',log));
    return true;
  end if;
  return false;
end $$;

create or replace function private.pairing_input(target bigint,league_id text,season bigint,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with requested as (
    select a.id as activity_id,a.gladiator_id,a.resolved_kind,s.snapshot,jsonb_build_object('gladiatorId',a.gladiator_id,'activityId',a.id,
      'seasonId',season::text,'league',league_id,'slotIndex',target,'rating',s.snapshot->'starting'->'rating','fighter',p.result->'arenaFighter') as entrant
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    join private.jobs p on p.dedupe_key='prepare:'||target||':'||a.gladiator_id and p.status='completed'
    where a.slot_index=target and a.status='preparing' and a.requested->>'kind'='arena' and a.resolved_kind in ('arena','rest')
      and not (s.snapshot ? 'botDirective') and s.snapshot->'starting'->>'league'=league_id),
  entrants as (select * from requested where resolved_kind='arena'),
  -- SQL35 section 3: the first slot of the job version's history window, v3 54 slots back (RULES_V3.matchmaking.recentPairingSlots),
  -- v1 and v2 18 as before.
  window_start as (select target-case when rules in ('v3','v4') then 54 else 18 end as slot),
  history as (
    select x.slot_index,x.battle_id as id,x.assignment->'sides'->0->>'gladiatorId' as a,x.assignment->'sides'->1->>'gladiatorId' as b
    from private.jobs pj join private.arena_assignments x on x.pairing_job_id=pj.id
    where pj.kind='pair' and pj.slot_index between (select slot from window_start) and target-1 and x.kind='human'
    union all
    select t.slot_index,o.id,case when o.round=1 then o.placed->>0 else o.result->>'winnerId' end,
      case when o.round=1 then o.placed->>1 else o.result->>'loserId' end
    from private.tournaments t join private.tournament_bouts o on o.tournament_id=t.id
    where t.slot_index between (select slot from window_start) and target-1 and not o.bye)
  select jsonb_build_object('slotIndex',target,'league',league_id,'seasonId',season::text,'rulesVersion',rules,'historyFromSlot',(select slot from window_start),
    'entrants',coalesce((select jsonb_agg(e.entrant order by e.gladiator_id) from entrants e),'[]'::jsonb),
    'recent',coalesce((select jsonb_agg(jsonb_build_object('slotIndex',h.slot_index,'gladiatorIds',jsonb_build_array(h.a,h.b)) order by h.slot_index,h.id)
      from history h where h.a in (select e.gladiator_id::text from entrants e) and h.b in (select e.gladiator_id::text from entrants e)),'[]'::jsonb),
    'tournament',jsonb_build_object(
      'rested',coalesce((select jsonb_agg(r.entrant order by r.gladiator_id) from requested r where r.resolved_kind='rest'),'[]'::jsonb),
      'candidates',coalesce((select jsonb_agg(jsonb_build_object('gladiatorId',r.gladiator_id,'choice',r.snapshot->'choice',
        'stamina',r.snapshot->'starting'->'stamina'->'current',
        'costs',jsonb_build_object('arena',r.snapshot->'costs'->'arena','tournament',r.snapshot->'costs'->'tournament'),
        'optIn',jsonb_build_array(jsonb_build_object('enabled',r.snapshot->'starting'->'tournamentOptIn','receivedAtMs',target*4800000-1)))
        order by r.gladiator_id) from requested r),'[]'::jsonb)))
$$;

create or replace function private.safe_battle_log(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; participants jsonb:='[]'::jsonb; events jsonb:='[]'::jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; maxima numeric[]:='{}'::numeric[]; drinkers text[]:='{}'::text[]; drinker integer; v3 boolean;
begin
  if private.pve_log_has_extension(value) then raise exception 'PvE extension in legacy battle log' using errcode='22023'; end if;
  if jsonb_typeof(value) is distinct from 'object' or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array' or jsonb_typeof(value->'finalHp') is distinct from 'array'
    then raise exception 'invalid battle log'; end if;
  if jsonb_array_length(value->'participants')<>2 or jsonb_array_length(value->'finalHp')<>2
    or not private.safe_integer(value->'durationMs') or not private.safe_integer(value->'finalHp'->0) or not private.safe_integer(value->'finalHp'->1)
    then raise exception 'invalid battle log'; end if;
  foreach k in array array['battleId','rulesVersion','winnerId','victoryReason'] loop
    if jsonb_typeof(value->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
  end loop;
  if value->>'victoryReason' not in ('defeat','health-fraction','tie-break')
    or value->'tieBreakReason' is null or value->'tieBreakReason' not in ('null'::jsonb,'"simultaneous-defeat"'::jsonb,'"equal-health-fraction"'::jsonb) then raise exception 'invalid battle log'; end if;
  v3:=value->>'rulesVersion' in ('v3','v4');
  for p in select * from jsonb_array_elements(value->'participants') loop
    foreach k in array array['id','name','stance'] loop
      if jsonb_typeof(p->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
    end loop;
    if p->>'stance' not in ('balanced','offensive','defensive') or p->'classId' is null
      or p->'classId' not in ('null'::jsonb,'"berserker"'::jsonb,'"guardian"'::jsonb,'"duelist"'::jsonb)
      or p->'gladiatorId' is null or jsonb_typeof(p->'gladiatorId') not in ('null','string')
      or jsonb_typeof(p->'attributes') is distinct from 'object' or jsonb_typeof(p->'equipmentSilhouettes') is distinct from 'array'
      then raise exception 'invalid battle log'; end if;
    foreach k in array array['maxHealth','initialHealth','attackIntervalMs','efficiencyBasisPoints'] loop
      if not private.safe_integer(p->k,1) then raise exception 'invalid battle log'; end if;
    end loop;
    foreach k in array array['armor','weaponDamage'] loop
      if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'invalid battle log'; end if;
    end loop;
    -- SQL35 section 2: a v3 participant's Arena aim, a JSON number from 0 to 0.05 (fractional, so never in the positive-integer
    -- whitelist above); a v1 or v2 participant never has the key.
    if v3 then
      if jsonb_typeof(p->'arenaHitBonus') is distinct from 'number' then raise exception 'invalid battle log'; end if;
      if (p->>'arenaHitBonus')::numeric not between 0 and 0.05 then raise exception 'invalid battle log'; end if;
    elsif p ? 'arenaHitBonus' then raise exception 'invalid battle log';
    end if;
    foreach k in array array['strength','agility','vitality','endurance','precision'] loop
      if jsonb_typeof(p->'attributes'->k) is distinct from 'number' then raise exception 'invalid battle log'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p->'equipmentSilhouettes') s where jsonb_typeof(s)<>'string') then raise exception 'invalid battle log'; end if;
    -- SQL34 B3: each participant's id and maximum health, for its potion event.
    ids:=array_append(ids,p->>'id'); maxima:=array_append(maxima,(p->>'maxHealth')::numeric);
    projected:=private.json_project(p,array['id','gladiatorId','name','classId','stance','maxHealth','initialHealth','armor','weaponDamage','attackIntervalMs','efficiencyBasisPoints','equipmentSilhouettes']
      ||case when v3 then array['arenaHitBonus'] else '{}'::text[] end);
    participants:=participants||jsonb_build_array(projected||jsonb_build_object('attributes',private.json_project(p->'attributes',array['strength','agility','vitality','endurance','precision'])));
  end loop;
  for e in select * from jsonb_array_elements(value->'events') loop
    if not private.safe_integer(e->'sequence') or not private.safe_integer(e->'elapsedMs') then raise exception 'invalid battle log'; end if;
    if e->>'kind'='attack' then
      foreach k in array array['attackerId','defenderId'] loop
        if jsonb_typeof(e->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
      end loop;
      foreach k in array array['hit','critical','defend','evade'] loop
        if jsonb_typeof(e->k) is distinct from 'boolean' then raise exception 'invalid battle log'; end if;
      end loop;
      foreach k in array array['damage','healthBefore','healthAfter'] loop
        if not private.safe_integer(e->k) then raise exception 'invalid battle log'; end if;
      end loop;
      projected:=private.json_project(e,array['kind','sequence','elapsedMs','attackerId','defenderId','hit','critical','defend','evade','damage','healthBefore','healthAfter']);
    elsif e->>'kind'='victory' then
      foreach k in array array['winnerId','loserId','reason'] loop
        if jsonb_typeof(e->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
      end loop;
      projected:=private.json_project(e,array['kind','sequence','elapsedMs','winnerId','loserId','reason']);
    elsif e->>'kind'='potion' then
      -- SQL34 B3: a health-potion drink, exactly these keys: a participant drinks at most once, at a health above 0 and below its
      -- share of its maximum, and heals up to that maximum. Type guards come before the arithmetic.
      if (select array_agg(potion_key order by potion_key collate "C") from jsonb_object_keys(e) potion_key) is distinct from array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence']
        or jsonb_typeof(e->'drinkerId') is distinct from 'string' then raise exception 'invalid battle log'; end if;
      drinker:=array_position(ids,e->>'drinkerId');
      if drinker is null or e->>'drinkerId'=any(drinkers) or not coalesce(e->'belowPercent' in ('25'::jsonb,'40'::jsonb,'60'::jsonb),false)
        or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1) then raise exception 'invalid battle log'; end if;
      if (e->>'healthBefore')::numeric*100>=(e->>'belowPercent')::numeric*maxima[drinker]
        or (e->>'healthAfter')::numeric<=(e->>'healthBefore')::numeric or (e->>'healthAfter')::numeric>maxima[drinker] then
        raise exception 'invalid battle log';
      end if;
      drinkers:=array_append(drinkers,e->>'drinkerId');
      projected:=private.json_project(e,array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence']);
    else raise exception 'invalid battle log'; end if;
    events:=events||jsonb_build_array(projected);
  end loop;
  result:=private.json_project(value,array['battleId','rulesVersion','durationMs','winnerId','victoryReason','finalHp','tieBreakReason']);
  return result||jsonb_build_object('participants',participants,'events',events);
end $$;

create or replace function private.safe_party_log(value jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  participants jsonb:='[]'::jsonb; events jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; sides integer[]:='{}'::integer[]; roles text[]:='{}'::text[];
  duration bigint; elapsed bigint; previous_ms bigint:=0; event_count integer; seq integer:=0;
  attacker integer; defender integer; side integer; party_count integer:=0; hp_index integer:=0;
  participant_keys constant text[]:=array['id','gladiatorId','name','classId','stance','maxHealth','initialHealth',
    'armor','weaponDamage','attackIntervalMs','efficiencyBasisPoints','equipmentSilhouettes','side','role','seat'];
  attribute_keys constant text[]:=array['strength','agility','vitality','endurance','precision'];
  attack_keys constant text[]:=array['kind','sequence','elapsedMs','attackerId','defenderId','hit','critical','defend','evade',
    'damage','healthBefore','healthAfter','sweep','targetReason'];
  victory_keys constant text[]:=array['kind','sequence','elapsedMs','winnerSide','reason'];
  -- SQL34 B3: a health-potion drink's keys (sorted), each party unit's maximum, starting and final health, and the drinkers.
  potion_keys constant text[]:=array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence'];
  maxima numeric[]:='{}'::numeric[]; initials numeric[]:='{}'::numeric[]; finals numeric[]:='{}'::numeric[];
  drinkers text[]:='{}'::text[]; drinker integer; drinks integer:=0; v3 boolean;
  priority_reporters text[]:='{}'::text[]; group_hp numeric[]; live_hp numeric[];
  intervals numeric[]:='{}'::numeric[]; base_damage numeric[]:='{}'::numeric[];
begin
  if private.pve_log_has_extension(value) then raise exception 'PvE extension in legacy party log' using errcode='22023'; end if;
  if jsonb_typeof(value) is distinct from 'object'
    or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array'
    or jsonb_typeof(value->'finalHp') is distinct from 'array'
    or octet_length(value::text)>4000000 then
    raise exception 'invalid party log' using errcode='22023';
  end if;
  event_count:=jsonb_array_length(value->'events');
  if jsonb_array_length(value->'participants') not between 2 and 12
    or jsonb_array_length(value->'finalHp')<>jsonb_array_length(value->'participants')
    -- SQL34 B3: 9,361 events besides the drinks and at most one drink for each of at most 6 party units; the exact bound (one
    -- drink a drinker) is checked after the events.
    or event_count not between 1 and 9367
    or not private.safe_integer(value->'durationMs')
    or jsonb_typeof(value->'battleId') is distinct from 'string' or value->>'battleId'=''
    or jsonb_typeof(value->'rulesVersion') is distinct from 'string' or value->>'rulesVersion'=''
    or not coalesce(value->'winnerSide' in ('0'::jsonb,'1'::jsonb),false)
    or coalesce(value->>'victoryReason','') not in ('defeat','health-fraction','tie-break')
    or not coalesce(value->'tieBreakReason' in ('null'::jsonb,'"simultaneous-defeat"'::jsonb,'"equal-health-fraction"'::jsonb),false)
    or ((value->>'victoryReason'='tie-break') is distinct from (value->'tieBreakReason'<>'null'::jsonb)) then
    raise exception 'invalid party log' using errcode='22023';
  end if;
  duration:=(value->>'durationMs')::numeric;
  if duration>120000 then raise exception 'invalid party log' using errcode='22023'; end if;
  v3:=value->>'rulesVersion' in ('v3','v4');

  for p in select * from jsonb_array_elements(value->'participants') loop
    foreach k in array array['id','name','stance','role'] loop
      if jsonb_typeof(p->k) is distinct from 'string' or p->>k='' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
    end loop;
    if p->>'id'=any(ids)
      or p->>'stance' not in ('balanced','offensive','defensive')
      or not coalesce(p->'classId' in ('null'::jsonb,'"berserker"'::jsonb,'"guardian"'::jsonb,'"duelist"'::jsonb),false)
      or coalesce(jsonb_typeof(p->'gladiatorId'),'') not in ('null','string')
      or not coalesce(p->'side' in ('0'::jsonb,'1'::jsonb),false)
      or not coalesce(p->'seat' in ('null'::jsonb,'0'::jsonb,'1'::jsonb,'2'::jsonb),false)
      or (p->'side'='0'::jsonb and p->>'role' not in ('gladiator','bot','hireling'))
      or (p->'side'='1'::jsonb and (p->>'role' not in ('monster','major') or p->'seat'<>'null'::jsonb))
      or (p->>'role'='bot' and (p->'seat'='null'::jsonb or p->>'gladiatorId' is distinct from p->>'id'))
      or jsonb_typeof(p->'attributes') is distinct from 'object'
      or jsonb_typeof(p->'equipmentSilhouettes') is distinct from 'array' then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array array['maxHealth','initialHealth','efficiencyBasisPoints'] loop
      if not private.safe_integer(p->k,1) then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    if not private.safe_integer(p->'attackIntervalMs',250)
      or not private.safe_integer(value->'finalHp'->hp_index) then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    -- SQL34 B3: the final health is bounded by the maximum here, and by the starting health after the events for a unit that
    -- did not drink (a drinker may end above a lower starting health).
    if (p->>'initialHealth')::numeric>(p->>'maxHealth')::numeric
      or (value->'finalHp'->>hp_index)::numeric>(p->>'maxHealth')::numeric then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array array['armor','weaponDamage'] loop
      if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    -- SQL35 section 2: a v3 participant's Arena aim, a JSON number from 0 to 0.05 (fractional, so never in the positive-integer
    -- whitelist above); a v1 or v2 participant never has the key.
    if v3 then
      if jsonb_typeof(p->'arenaHitBonus') is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
      if (p->>'arenaHitBonus')::numeric not between 0 and 0.05 then raise exception 'invalid party log' using errcode='22023'; end if;
    elsif p ? 'arenaHitBonus' then raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array attribute_keys loop
      if jsonb_typeof(p->'attributes'->k) is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p->'equipmentSilhouettes') s where jsonb_typeof(s)<>'string') then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    side:=(p->>'side')::numeric;
    if side=0 then party_count:=party_count+1; end if;
    ids:=array_append(ids,p->>'id'); sides:=array_append(sides,side); roles:=array_append(roles,p->>'role');
    maxima:=array_append(maxima,(p->>'maxHealth')::numeric); initials:=array_append(initials,(p->>'initialHealth')::numeric);
    finals:=array_append(finals,(value->'finalHp'->>hp_index)::numeric);
    intervals:=array_append(intervals,(p->>'attackIntervalMs')::numeric);
    base_damage:=array_append(base_damage,(p->>'weaponDamage')::numeric);
    hp_index:=hp_index+1;
    projected:=private.json_project(p,participant_keys||case when v3 then array['arenaHitBonus'] else '{}'::text[] end)||jsonb_build_object('attributes',private.json_project(p->'attributes',attribute_keys));
    participants:=participants||jsonb_build_array(projected);
  end loop;
  if party_count not between 1 and 6 or cardinality(ids)-party_count not between 1 and 6 then
    raise exception 'invalid party log' using errcode='22023';
  end if;

  live_hp:=initials; group_hp:=initials;
  for e in select * from jsonb_array_elements(value->'events') loop
    if e->'sequence' is distinct from to_jsonb(seq) or not private.safe_integer(e->'elapsedMs') then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    elapsed:=(e->>'elapsedMs')::numeric;
    if elapsed<previous_ms or elapsed>duration then raise exception 'invalid party log' using errcode='22023'; end if;
    if elapsed>previous_ms then group_hp:=live_hp; end if;
    if e ? 'targetReason' and e->>'kind' is distinct from 'attack' then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    if seq=event_count-1 then
      if e->>'kind' is distinct from 'victory' or e->'winnerSide' is distinct from value->'winnerSide'
        or e->'reason' is distinct from value->'victoryReason' or elapsed<>duration then
        raise exception 'invalid party log' using errcode='22023';
      end if;
    elsif e->>'kind'='potion' then
      -- SQL34 B3: a health-potion drink, exactly these keys: a party unit (side 0) drinks at most once, at a health above 0 and below
      -- its share of its maximum, and heals up to that maximum. Type guards come before the arithmetic.
      if (select array_agg(potion_key order by potion_key collate "C") from jsonb_object_keys(e) potion_key) is distinct from potion_keys
        or jsonb_typeof(e->'drinkerId') is distinct from 'string' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      drinker:=array_position(ids,e->>'drinkerId');
      if drinker is null or sides[drinker]<>0 or e->>'drinkerId'=any(drinkers)
        or not coalesce(e->'belowPercent' in ('25'::jsonb,'40'::jsonb,'60'::jsonb),false)
        or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1) then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      if (e->>'healthBefore')::numeric*100>=(e->>'belowPercent')::numeric*maxima[drinker]
        or (e->>'healthAfter')::numeric<=(e->>'healthBefore')::numeric or (e->>'healthAfter')::numeric>maxima[drinker] then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      live_hp[drinker]:=(e->>'healthAfter')::numeric;
      drinkers:=array_append(drinkers,e->>'drinkerId'); drinks:=drinks+1;
    else
      if e->>'kind' is distinct from 'attack'
        or jsonb_typeof(e->'attackerId') is distinct from 'string'
        or jsonb_typeof(e->'defenderId') is distinct from 'string' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      attacker:=array_position(ids,e->>'attackerId'); defender:=array_position(ids,e->>'defenderId');
      if attacker is null or defender is null or sides[attacker]=sides[defender]
        or (e->'sweep'='true'::jsonb and roles[attacker]<>'major') then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      foreach k in array array['hit','critical','defend','evade','sweep'] loop
        if jsonb_typeof(e->k) is distinct from 'boolean' then raise exception 'invalid party log' using errcode='22023'; end if;
      end loop;
      foreach k in array array['damage','healthBefore','healthAfter'] loop
        if not private.safe_integer(e->k) then raise exception 'invalid party log' using errcode='22023'; end if;
      end loop;
      if e ? 'targetReason' then
        -- Selectors use the health at the start of the timestamp group, including when another attack lands first.
        if not v3 or roles[attacker]<>'gladiator' or group_hp[attacker]<=0 or group_hp[defender]<=0
          or not coalesce(e->'targetReason' in ('"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false)
          or e->>'attackerId'=any(priority_reporters)
          or not exists(select 1 from generate_subscripts(ids,1) u(i) where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0)
          or exists(select 1 from generate_subscripts(ids,1) u(i) where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0
            and (case e->>'targetReason' when 'hardest-hitter' then base_damage[u.i]>=base_damage[defender]
              else intervals[u.i]<=intervals[defender] end)) then
          raise exception 'invalid party log' using errcode='22023';
        end if;
        priority_reporters:=array_append(priority_reporters,e->>'attackerId');
      end if;
      live_hp[defender]:=(e->>'healthAfter')::numeric;
    end if;
    previous_ms:=elapsed; seq:=seq+1;
  end loop;
  -- SQL34 B3: at most 9,361 events besides the drinks, and a unit that did not drink ends at or below its starting health.
  if event_count-drinks>9361 then raise exception 'invalid party log' using errcode='22023'; end if;
  for i in 1..cardinality(ids) loop
    if finals[i]>initials[i] and not ids[i]=any(drinkers) then raise exception 'invalid party log' using errcode='22023'; end if;
  end loop;
  -- Aggregate in log order without copying a growing JSONB array for every event.
  select jsonb_agg(private.json_project(entry.val,case when entry.n=event_count then victory_keys
      when entry.val->>'kind'='potion' then potion_keys else attack_keys end) order by entry.n)
    into events from jsonb_array_elements(value->'events') with ordinality entry(val,n);
  return private.json_project(value,array['battleId','rulesVersion','durationMs','winnerSide','victoryReason','finalHp','tieBreakReason'])
    ||jsonb_build_object('participants',participants,'events',events);
end $$;

create or replace function private.arena_settlement_failure(activity uuid) returns text language plpgsql stable security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb; live bigint;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening's bouts, all simulated, then every rated bout against the live rating.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version in ('v3','v4')) then
    if not exists(select 1 from private.arena_assignment_sides own_seat where own_seat.activity_id=activity) then return 'arena-unassigned'; end if;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=activity order by own_bout.round,own_seat.battle_id loop
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      if o is null or o->>'activityId' is distinct from a.id::text or o->>'gladiatorId' is distinct from a.gladiator_id::text then
        return 'arena-unsimulated';
      end if;
    end loop;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=activity order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      continue when x.kind='bot';
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      select r.rating into live from private.arena_ratings r where r.gladiator_id=a.gladiator_id and r.league=x.league and r.season_index=x.season_index;
      if live is null or live is distinct from (x.assignment->'sides'->(seat.side::integer)->>'rating')::bigint
        or live is distinct from (o->>'ratingBefore')::bigint then
        return 'rating-mismatch';
      end if;
    end loop;
    return null;
  end if;
  select * into seat from private.arena_assignment_sides where activity_id=activity;
  if not found then return 'arena-unassigned'; end if;
  select * into x from private.arena_assignments where battle_id=seat.battle_id;
  select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
  if o is null or o->>'activityId' is distinct from a.id::text or o->>'gladiatorId' is distinct from a.gladiator_id::text then
    return 'arena-unsimulated';
  end if;
  if x.kind='bot' then return null; end if;
  select r.rating into live from private.arena_ratings r where r.gladiator_id=a.gladiator_id and r.league=x.league and r.season_index=x.season_index;
  if live is null or live is distinct from (x.assignment->'sides'->(seat.side::integer)->>'rating')::bigint
    or live is distinct from (o->>'ratingBefore')::bigint then
    return 'rating-mismatch';
  end if;
  return null;
end $$;

create or replace function private.arena_rewards(activity uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb;
  human boolean; won boolean; after bigint;
  rated private.arena_assignments%rowtype; before bigint; deltas bigint:=0; evening_renown bigint:=0; wins integer:=0; losses integer:=0;
  won_bouts integer:=0; bouts jsonb:='[]'::jsonb; results_ordinal integer;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version in ('v3','v4')) then
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      if o is null or o->>'activityId' is distinct from a.id::text then raise exception 'missing arena outcome'; end if;
      won:=o->>'result'='victory';
      evening_renown:=evening_renown+(o->'rewards'->>'renown')::bigint;
      won_bouts:=won_bouts+case when won then 1 else 0 end;
      if x.kind<>'bot' then
        rated:=x;
        before:=(o->>'ratingBefore')::bigint;
        deltas:=deltas+(o->>'ratingDelta')::bigint;
        if x.kind='human' then
          wins:=wins+case when won then 1 else 0 end;
          losses:=losses+case when won then 0 else 1 end;
        end if;
      end if;
      bouts:=bouts||jsonb_build_array(jsonb_build_object('round',x.round,'kind',x.kind,'result',o->'result','renown',o->'rewards'->'renown',
        'ratingDelta',o->'ratingDelta'));
    end loop;
    if jsonb_array_length(bouts)=0 then raise exception 'missing arena outcome'; end if;
    if rated.battle_id is not null then
      after:=greatest(0,before+deltas);
      update private.arena_ratings set rating=after,human_wins=human_wins+wins,human_losses=human_losses+losses,
        evening_human_wins=evening_human_wins+wins,evening_human_losses=evening_human_losses+losses
        where gladiator_id=a.gladiator_id and league=rated.league and season_index=rated.season_index;
      if not found then raise exception 'missing arena rating'; end if;
      update public.gladiators set rating=after where id=a.gladiator_id and league=rated.league and rating is distinct from after;
    end if;
    update public.wallets set renown=renown+evening_renown where gladiator_id=a.gladiator_id;
    results_ordinal:=jsonb_array_length(bouts)+1;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,results_ordinal,a.ends_at_ms,jsonb_build_object(
      'id',a.id::text||':'||results_ordinal,'kind','return','revealedAtMs',a.ends_at_ms,'startedAtMs',a.ends_at_ms,'endsAtMs',a.ends_at_ms,
      'label','Results credited'));
    return jsonb_build_object('rewards',jsonb_build_object('money',0,'renown',evening_renown,'xp',0,'attributePoints',0,'items','[]'::jsonb,'overflowMoney',0),
      'result',case when 2*won_bouts>jsonb_array_length(bouts) then 'victory' else 'defeat' end,'success',2*won_bouts>jsonb_array_length(bouts),
      'ratingDelta',case when rated.battle_id is null then 0 else after-before end,
      'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000
        then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000) else jsonb_build_object('state','expired') end,
      'bouts',bouts)
      -- Task 16 fix round 1: a rated evening keeps its frozen rating before it (the Arena card's "1015 → 1016").
      ||case when rated.battle_id is null then '{}'::jsonb else jsonb_build_object('ratingBefore',before) end;
  end if;
  select * into seat from private.arena_assignment_sides where activity_id=activity;
  select * into x from private.arena_assignments where battle_id=seat.battle_id;
  select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
  if o is null or o->>'activityId' is distinct from a.id::text then raise exception 'missing arena outcome'; end if;
  human:=x.kind='human';
  won:=o->>'result'='victory';
  after:=(o->>'ratingAfter')::bigint;
  if x.kind<>'bot' then
    update private.arena_ratings set rating=after,
      human_wins=human_wins+case when human and won then 1 else 0 end,
      human_losses=human_losses+case when human and not won then 1 else 0 end
      where gladiator_id=a.gladiator_id and league=x.league and season_index=x.season_index;
    if not found then raise exception 'missing arena rating'; end if;
    update public.gladiators set rating=after where id=a.gladiator_id and league=x.league and rating is distinct from after;
  end if;
  update public.wallets set renown=renown+(o->'rewards'->>'renown')::bigint where gladiator_id=a.gladiator_id;
  insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,2,a.ends_at_ms,jsonb_build_object(
    'id',a.id::text||':2','kind','return','revealedAtMs',a.ends_at_ms,'startedAtMs',a.ends_at_ms,'endsAtMs',a.ends_at_ms,
    'label','Results credited'));
  return jsonb_build_object('rewards',o->'rewards','result',o->'result','success',o->'success','ratingDelta',o->'ratingDelta',
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000
      then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000) else jsonb_build_object('state','expired') end)
    ||case when x.kind='bot' then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end;
end $$;

create or replace function private.close_season(season bigint,now_ms bigint) returns integer
language plpgsql security invoker set search_path='' as $$
declare s public.seasons%rowtype; rules jsonb:=private.season_rules(); minimum bigint; award record; prize jsonb;
  balance public.wallets%rowtype; credit_money bigint; credit_renown bigint; receipt uuid; awarded integer:=0;
  demoted record; lifted record; placed_league text; lower_league text;
begin
  if season is null or now_ms is null then raise exception 'invalid season close'; end if;
  select * into s from public.seasons where season_index=season for update;
  if not found then raise exception 'unknown season'; end if;
  if s.closed_at_ms is not null then return 0; end if;
  minimum:=(rules->>'minimumHumanBouts')::bigint;
  -- Every rating row of the season, ranked and flagged, with the character's name at close.
  insert into public.season_standings(season_index,league,rank,gladiator_id,name,rating,human_wins,human_losses,promoted,inactive,
      reward_eligible,award_place)
    with rated as (
      select r.league,private.league_rank(r.league) as league_order,r.gladiator_id,g.name,r.rating,r.human_wins,r.human_losses,
        r.human_wins+r.human_losses>=minimum as qualifies
      from private.arena_ratings r join public.gladiators g on g.id=r.gladiator_id where r.season_index=season
    ), flagged as (
      -- One pass per character (window aggregates): promoted when its highest league this season is above this row's, and
      -- eligible when this row qualifies and is its highest qualifying league.
      select x.*,
        max(x.league_order) over character_rows>x.league_order as promoted,
        x.qualifies and x.league_order=max(case when x.qualifies then x.league_order end) over character_rows as eligible
      from rated x window character_rows as (partition by x.gladiator_id)
    ), ranked as (
      select f.*,
        row_number() over (partition by f.league order by f.rating desc,f.human_wins desc,f.human_losses,f.gladiator_id) as standing,
        row_number() over (partition by f.league,f.eligible order by f.rating desc,f.human_wins desc,f.human_losses,f.gladiator_id) as eligible_rank
      from flagged f
    )
    select season,k.league,k.standing,k.gladiator_id,k.name,k.rating,k.human_wins,k.human_losses,k.promoted,
      k.human_wins+k.human_losses=0,k.eligible,case when k.eligible and k.eligible_rank<=3 then k.eligible_rank end
    from ranked k;
  -- Pay each award once, in gladiator_id order, under its account lock and wallet row; credit up to the wallet maximum.
  for award in select x.gladiator_id,x.league,x.award_place as place,g.owner_id from public.season_standings x
    join public.gladiators g on g.id=x.gladiator_id
    where x.season_index=season and x.award_place is not null order by x.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(award.owner_id::text,0));
    select * into balance from public.wallets where gladiator_id=award.gladiator_id for update;
    if not found then raise exception 'missing wallet'; end if;
    prize:=private.season_prizes(s.rules_version,award.league)->(award.place-1);
    if prize is null then raise exception 'unknown season prizes'; end if;
    credit_money:=least((prize->>'money')::bigint,9007199254740991-balance.money);
    credit_renown:=least((prize->>'renown')::bigint,9007199254740991-balance.renown);
    receipt:=gen_random_uuid();
    insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(award.owner_id,gen_random_uuid(),receipt,award.gladiator_id,
        jsonb_build_object('kind','season-award','seasonIndex',season,'league',award.league,'place',award.place),
        extensions.digest('season:'||season||':'||award.gladiator_id,'sha256'),
        jsonb_build_object('seasonIndex',season,'league',award.league,'place',award.place,'money',credit_money,'renown',credit_renown,
          'title',prize->'title','badge',prize->'badge'));
    update public.wallets set money=money+credit_money,renown=renown+credit_renown where gladiator_id=award.gladiator_id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(award.gladiator_id,receipt,credit_money,credit_renown,'season');
    insert into private.season_awards(season_index,gladiator_id,league,place,money,renown,title,badge,receipt_id,awarded_at_ms)
      values(season,award.gladiator_id,award.league,award.place,credit_money,credit_renown,prize->>'title',prize->>'badge',receipt,now_ms);
    awarded:=awarded+1;
  end loop;
  -- SQL35 section 5: a season opened under v3 demotes after its awards, in this transaction (plan decision D6; the domain's
  -- league-demotion.ts seasonDemotions with RULES_V3.leagueDemotion). A record is a human gladiator's rating row of this season in its
  -- current league: its regular-Arena human bouts (the evening counters, never a tournament's) and wins, and its promotion season. In
  -- each league above Bronze with at least 20 active members (a bout) and at least 10 eligible ones (60 bouts, not promoted in this
  -- season or the one before), a member drops one league when at most floor(eligible / 10) eligible peers, itself included, have a
  -- win rate at or below its own (cross-multiplied counts: a tie at the quota stays, a strictly lower rate can drop).
  if s.rules_version in ('v3','v4') then
    for demoted in
      with members as (
        select g.id as gladiator_id,g.owner_id,g.league,r.evening_human_wins as wins,r.evening_human_wins+r.evening_human_losses as bouts,
          st.promoted_season
        from public.gladiators g join private.arena_ratings r on r.gladiator_id=g.id and r.league=g.league and r.season_index=season
        left join private.league_state st on st.gladiator_id=g.id
        where g.league<>'bronze' and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      ), active_leagues as (
        select m.league from members m where m.bouts>0 group by m.league having count(*)>=20
      ), eligible as (
        select m.* from members m join active_leagues l on l.league=m.league
        where m.bouts>=60 and (m.promoted_season is null or season>m.promoted_season+1)
      ), pools as (
        select e.league,count(*)/10 as quota from eligible e group by e.league having count(*)>=10
      )
      select e.gladiator_id,e.owner_id,e.league,e.wins,e.bouts from eligible e join pools p on p.league=e.league
      where (select count(*) from eligible o where o.league=e.league and o.wins::numeric*e.bouts<=e.wins::numeric*o.bouts)<=p.quota
      order by e.gladiator_id
    loop
      perform pg_advisory_xact_lock(hashtextextended(demoted.owner_id::text,0));
      select g.league into placed_league from public.gladiators g where g.id=demoted.gladiator_id for update;
      if placed_league is distinct from demoted.league then raise exception 'league changed during season close'; end if;
      lower_league:=(array['bronze','silver','gold','platinum','diamond','champion'])[private.league_rank(demoted.league)-1];
      insert into private.league_demotions(gladiator_id,season_index,from_league,to_league)
        values(demoted.gladiator_id,season,demoted.league,lower_league);
      -- SQL35 section 7 (Task 16 fix round 1): the public mark beside the archive, and the owner's notice with the counts the rule read.
      insert into public.season_demotions(season_index,league,gladiator_id,to_league) values(season,demoted.league,demoted.gladiator_id,lower_league);
      insert into public.league_demotion_notices(gladiator_id,season_index,from_league,to_league,wins,bouts,demoted_at_ms)
        values(demoted.gladiator_id,season,demoted.league,lower_league,demoted.wins,demoted.bouts,now_ms);
      update public.gladiators set league=lower_league where id=demoted.gladiator_id;
      insert into private.league_state(gladiator_id,capped_league,demoted_season) values(demoted.gladiator_id,lower_league,season)
        on conflict (gladiator_id) do update set capped_league=excluded.capped_league,demoted_season=excluded.demoted_season;
      update private.league_demotions set applied_at_ms=now_ms where gladiator_id=demoted.gladiator_id and season_index=season;
    end loop;
    -- Then each cap its gladiator earned back (the domain's repromotionAllowed): demoted in an earlier season, still in its capped
    -- league, 60 regular-Arena human bouts there this season, at least half of them won (RULES_V3.leagueDemotion.returnWinRate), and
    -- its index league (private.index_league_v3, from its stored level, earned points and historical gear) above the cap. The
    -- league itself rises at the gladiator's next boundary (private.boundary_recompute_leagues).
    -- Section 6 (controller ruling on Task 14's review, Minor 4): a lift raises the cap ONE league (the proposal's "the next
    -- threshold"), never two at once: the cap moves to the league above it, so the next boundary places the gladiator there, and a
    -- further league needs another earned lift; the cap goes (null) when that league is its index league, which no cap then holds.
    for lifted in
      select st.gladiator_id,g.owner_id,st.capped_league,case when s.rules_version='v4'
    then private.pve30_index_league(g.level,g.earned_points,g.peak_strength)
    else private.index_league_v3(g.level,g.earned_points,g.peak_strength) end as index_league
      from private.league_state st join public.gladiators g on g.id=st.gladiator_id
        join private.arena_ratings r on r.gladiator_id=st.gladiator_id and r.league=st.capped_league and r.season_index=season
      where st.capped_league is not null and st.demoted_season<season and g.league=st.capped_league
        and r.evening_human_wins+r.evening_human_losses>=60 and 2*r.evening_human_wins>=r.evening_human_wins+r.evening_human_losses
        and private.league_rank(case when s.rules_version='v4'
    then private.pve30_index_league(g.level,g.earned_points,g.peak_strength)
    else private.index_league_v3(g.level,g.earned_points,g.peak_strength) end)>private.league_rank(st.capped_league)
      order by st.gladiator_id
    loop
      perform pg_advisory_xact_lock(hashtextextended(lifted.owner_id::text,0));
      update private.league_state set capped_league=case when private.league_rank(lifted.index_league)>private.league_rank(lifted.capped_league)+1
        then (array['bronze','silver','gold','platinum','diamond','champion'])[private.league_rank(lifted.capped_league)+1] end
        where gladiator_id=lifted.gladiator_id;
    end loop;
  end if;
  update public.seasons set closed_at_ms=now_ms where season_index=season;
  return awarded;
end $$;

notify pgrst,'reload schema';

-- supabase/sql/43-strategy.sql
alter table private.coordinator add column if not exists dungeon_targeting_from_slot bigint;
alter table private.coordinator drop constraint if exists coordinator_dungeon_targeting_from_slot_check,
  add constraint coordinator_dungeon_targeting_from_slot_check check(dungeon_targeting_from_slot>=1);

alter table private.boundaries add column if not exists dungeon_targeting_version smallint;

alter table private.boundaries drop constraint if exists boundaries_dungeon_targeting_version_check;

alter table private.boundaries add constraint boundaries_dungeon_targeting_version_check
  check(dungeon_targeting_version is null or (dungeon_targeting_version=1 and rules_version in ('v3','v4')));

alter table public.world_revision_state add column if not exists dungeon_targeting_from_slot bigint;
alter table public.world_revision_state drop constraint if exists world_revision_state_dungeon_targeting_from_slot_check,
  add constraint world_revision_state_dungeon_targeting_from_slot_check check(dungeon_targeting_from_slot>=1);

create or replace function private.mirror_dungeon_targeting_release() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.world_revision_state set dungeon_targeting_from_slot=new.dungeon_targeting_from_slot,
    revision=revision+1 where singleton;
  return new;
end $$;

revoke all on function private.mirror_dungeon_targeting_release() from public,anon,authenticated,service_role;

drop trigger if exists mirror_dungeon_targeting_release on private.coordinator;

create trigger mirror_dungeon_targeting_release after update of dungeon_targeting_from_slot on private.coordinator
for each row when (old.dungeon_targeting_from_slot is distinct from new.dungeon_targeting_from_slot)
execute function private.mirror_dungeon_targeting_release();

create or replace function public.advance_boundary(target_slot bigint,coordinator_token uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c private.coordinator%rowtype; b private.boundaries%rowtype; now_ms bigint; wait text; rules text;
begin
  if target_slot is null or coordinator_token is null or target_slot<1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into c from private.coordinator where singleton for update;
  now_ms:=private.planning_now_ms();
  if c.lease_token is distinct from coordinator_token or c.lease_until_ms<=now_ms then return jsonb_build_object('ok',false,'code','conflict'); end if;
  -- Never ahead of database time, never out of chronological order.
  if target_slot>now_ms/4800000 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if c.published_slot is not null and target_slot<=c.published_slot then
    return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',9,'status','complete','replayed',true);
  end if;
  if c.published_slot is not null and target_slot<>c.published_slot+1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if c.published_slot is null then update private.coordinator set published_slot=target_slot-1,updated_at_ms=now_ms where singleton; end if;
  -- A job whose final lease expired without a further claim must reach operator state before the barriers look.
  perform private.sweep_exhausted_leases(now_ms);
  rules:=private.active_rules_version();
  insert into private.boundaries(slot_index,cutoff_ms,rules_version,opened_at_ms,updated_at_ms,dungeon_targeting_version,pve_version,rotations_enabled,raid_recipe_version)
    values(target_slot,target_slot*4800000,rules,now_ms,now_ms,
      case when rules in ('v3','v4') and target_slot>=c.dungeon_targeting_from_slot then 1 end,
      case when rules in ('v3','v4') and target_slot>=c.pve_roles_from_slot then 'pve-v1' end,
      coalesce(rules='v4' and target_slot>=c.rotations_from_slot
        and (c.rotations_off_from_slot is null or target_slot<c.rotations_off_from_slot),false),
      case when rules='v4' and target_slot>=c.raids_from_slot and target_slot>=c.pve_roles_from_slot then 1 end) on conflict do nothing;
  select * into b from private.boundaries where slot_index=target_slot for update;
  while b.phase<9 loop
    if exists(select 1 from private.boundary_work w where w.slot_index=target_slot and w.phase=b.phase and w.status='pending') then wait:='extension';
    elsif b.phase=1 then wait:=private.boundary_settle_previous(target_slot);
    elsif b.phase=2 then wait:=private.boundary_close_season(target_slot);
    elsif b.phase=3 then wait:=private.boundary_apply_changes(target_slot);
    elsif b.phase=4 then wait:=private.boundary_recompute(target_slot);
    elsif b.phase=5 then wait:=private.boundary_snapshot(target_slot);
    elsif b.phase=6 then wait:=private.boundary_check_stamina(target_slot);
    elsif b.phase=7 then wait:=private.boundary_pair(target_slot);
    else wait:=private.boundary_start(target_slot);
    end if;
    if wait is not null then
      update private.boundaries set status='waiting',wait_reason=wait,last_error=null,updated_at_ms=now_ms where slot_index=target_slot;
      return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',b.phase,'status','waiting','wait',wait);
    end if;
    b.phase:=b.phase+1;
    update private.boundaries set phase=b.phase,status=case when b.phase=9 then 'complete' else 'running' end,wait_reason=null,last_error=null,
      updated_at_ms=now_ms,completed_at_ms=case when b.phase=9 then now_ms end where slot_index=target_slot;
  end loop;
  update private.coordinator set published_slot=target_slot,updated_at_ms=now_ms where singleton;
  return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',9,'status','complete');
end $$;

notify pgrst,'reload schema';

-- supabase/sql/44-homes.sql
create table if not exists private.home_settings (
  singleton boolean primary key default true constraint home_settings_singleton_check check (singleton),
  enabled boolean not null
);

insert into private.home_settings(singleton,enabled) values(true,true) on conflict(singleton) do nothing;

create table if not exists private.home_tiers (
  tier integer primary key constraint home_tiers_tier_check check (tier between 1 and 3),
  gold integer not null constraint home_tiers_check check (gold >= 0 and (tier <> 1 or gold = 0)),
  spots integer not null constraint home_tiers_check1 check (spots = tier * 2),
  quote_revision bigint not null constraint home_tiers_quote_revision_check check (quote_revision between 1 and 9007199254740991)
);

insert into private.home_tiers(tier,gold,spots,quote_revision)
  values (1,0,2,1),(2,60,4,1),(3,150,6,1) on conflict(tier) do nothing;

create table if not exists private.home_trophies (
  trophy_id text primary key,
  title_id text not null unique,
  display_order integer not null unique constraint home_trophies_display_order_check check (display_order > 0),
  unique(trophy_id,title_id)
);

insert into private.home_trophies(trophy_id,title_id,display_order) values
  ('wanderer','wanderer',1),('bloodied','bloodied',2),('den-breaker','den-breaker',3),
  ('warlords-end','warlords-end',4),('kingslayer','kingslayer',5),('finalist','finalist',6),('victor','victor',7)
  on conflict(trophy_id) do nothing;

create table if not exists private.homes (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  tier integer not null references private.home_tiers(tier),
  revision bigint not null default 1 constraint homes_revision_check check (revision between 1 and 9007199254740991),
  invitations_enabled boolean not null default false,
  unique(gladiator_id,tier)
);

create index if not exists homes_tier on private.homes(tier);

create table if not exists private.home_placements (
  gladiator_id uuid not null,
  tier integer not null,
  spot integer not null constraint home_placements_check check (spot between 1 and 6 and spot <= tier * 2),
  trophy_id text not null,
  title_id text not null,
  primary key(gladiator_id,spot),
  unique(gladiator_id,trophy_id),
  foreign key (gladiator_id,tier) references private.homes(gladiator_id,tier) on delete cascade on update cascade,
  foreign key (trophy_id,title_id) references private.home_trophies(trophy_id,title_id),
  foreign key (gladiator_id,title_id) references public.gladiator_titles(gladiator_id,title_id)
);

create index if not exists home_placements_catalog on private.home_placements(trophy_id,title_id);

create index if not exists home_placements_earned on private.home_placements(gladiator_id,title_id);

create table if not exists private.home_invites (
  id uuid primary key default gen_random_uuid(),
  host_gladiator_id uuid not null references private.homes(gladiator_id) on delete cascade,
  recipient_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  friend_link_id uuid not null references private.friend_links(id) on delete cascade,
  sent_at timestamptz not null,
  expires_at timestamptz not null,
  unique(host_gladiator_id,recipient_gladiator_id),
  constraint home_invites_check check (host_gladiator_id <> recipient_gladiator_id and expires_at = sent_at + interval '48 hours')
);

create index if not exists home_invites_friend_link on private.home_invites(friend_link_id);

create index if not exists home_invites_inbox on private.home_invites(recipient_gladiator_id,sent_at desc,id desc);

create index if not exists home_invites_expiry on private.home_invites(expires_at,id);

do $$
declare table_name text;
begin
  foreach table_name in array array['home_settings','home_tiers','home_trophies','homes','home_placements','home_invites'] loop
    execute format('alter table private.%I enable row level security',table_name);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',table_name);
    execute format('grant select on private.%I to service_role',table_name);
    execute format('drop policy if exists backend_only on private.%I',table_name);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',table_name);
  end loop;
end $$;

grant insert on private.homes to service_role;

grant update(tier,revision,invitations_enabled) on private.homes to service_role;

grant insert,delete on private.home_placements,private.home_invites to service_role;

grant update(expires_at) on private.home_invites to service_role;

alter table private.social_send_limits drop constraint if exists social_send_limits_kind_check;

alter table private.social_send_limits add constraint social_send_limits_kind_check
  check (kind in ('friend','spar','dungeon-party','home-invite'));

create or replace function public.homes_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind';
  action text:=input->>'action';
  uuid_pattern constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  allowed text[]; purchase boolean; targeting boolean; pair_action boolean; invite_key text;
  actor_gid uuid; other_gid uuid; other_owner uuid; host_gid uuid; guest_gid uuid;
  guard record; friend_link uuid; invite_row private.home_invites%rowtype; this_home private.homes%rowtype;
  current_tier integer; quote private.home_tiers%rowtype; available_gold numeric; spent integer:=0;
  expected_tier integer; slot integer; source_slot integer; wanted_trophy text; title_proof text;
  old_trophy text; old_title text; at_time timestamptz; open_home boolean; result_status text; result_id uuid;
  digest bytea; prior public.operation_receipts%rowtype; receipt uuid; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;

  purchase:=kind in ('build-home','upgrade-home');
  targeting:=kind='send-home-invite';
  pair_action:=kind in ('send-home-invite','decline-home-invite','revoke-home-invite');
  allowed:=case kind
    when 'build-home' then array['expectedTier','quoteRevision']
    when 'upgrade-home' then array['expectedTier','quoteRevision']
    when 'edit-home-trophy' then array['expectedRevision','action','spot','trophyId']
    when 'set-home-invitations' then array['enabled']
    when 'send-home-invite' then array['targetGladiatorId']
    when 'decline-home-invite' then array['inviteId']
    when 'revoke-home-invite' then array['inviteId']
  end;
  if allowed is null or exists(select 1 from jsonb_object_keys(input) as field(name)
      where field.name <> all(allowed || array['kind','operationId'])) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if purchase then
    if jsonb_typeof(input->'expectedTier') is distinct from 'number'
      or (case when kind='build-home' then input->>'expectedTier'<>'0' else input->>'expectedTier' not in ('1','2') end)
      or jsonb_typeof(input->'quoteRevision') is distinct from 'number'
      or input->>'quoteRevision' !~ '^[1-9][0-9]{0,15}$' then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    expected_tier:=(input->>'expectedTier')::integer;
  elsif kind='edit-home-trophy' then
    if coalesce(action,'') not in ('place','move','swap','put-away')
      or jsonb_typeof(input->'spot') is distinct from 'number' or input->>'spot' !~ '^[1-6]$'
      or jsonb_typeof(input->'expectedRevision') is distinct from 'number' or input->>'expectedRevision' !~ '^[1-9][0-9]{0,15}$'
      or (action='put-away' and input ? 'trophyId')
      or (action<>'put-away' and (jsonb_typeof(input->'trophyId') is distinct from 'string' or input->>'trophyId' !~ '^[a-z-]{1,24}$')) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    slot:=(input->>'spot')::integer;
    wanted_trophy:=input->>'trophyId';
  elsif kind='set-home-invitations' then
    if jsonb_typeof(input->'enabled') is distinct from 'boolean' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    open_home:=(input->>'enabled')::boolean;
  else
    invite_key:=case when targeting then 'targetGladiatorId' else 'inviteId' end;
    if jsonb_typeof(input->invite_key) is distinct from 'string' or input->>invite_key !~ uuid_pattern then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  end if;

  digest:=sha256(convert_to(input::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=homes_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if not exists(select 1 from private.home_settings s where s.singleton and s.enabled) then
    return jsonb_build_object('ok',false,'code','disabled');
  end if;
  select g.id into actor_gid from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gid) then return jsonb_build_object('ok',false,'code','not-found'); end if;

  -- Resolve identities first, then acquire the same account locks in the same gladiator order as Friends.
  host_gid:=actor_gid;
  if targeting then
    guest_gid:=(input->>'targetGladiatorId')::uuid;
    other_gid:=guest_gid;
  elsif pair_action then
    select i.* into invite_row from private.home_invites i where i.id=(input->>'inviteId')::uuid
      and ((kind='decline-home-invite' and i.recipient_gladiator_id=actor_gid)
        or (kind='revoke-home-invite' and i.host_gladiator_id=actor_gid));
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    host_gid:=invite_row.host_gladiator_id;
    guest_gid:=invite_row.recipient_gladiator_id;
    other_gid:=case when kind='decline-home-invite' then host_gid else guest_gid end;
  end if;
  if pair_action then
    select g.owner_id into other_owner from public.gladiators g where g.id=other_gid;
    if other_owner is null or other_owner=actor_id or not private.friend_eligible(other_gid) then
      return jsonb_build_object('ok',false,'code',case when targeting then 'player-unavailable' else 'not-found' end);
    end if;
  end if;
  for guard in select g.owner_id from public.gladiators g where g.id in (actor_gid,other_gid) order by g.id loop
    perform pg_advisory_xact_lock(hashtextextended(guard.owner_id::text,0));
  end loop;
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=homes_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if not exists(select 1 from private.home_settings s where s.singleton and s.enabled) then
    return jsonb_build_object('ok',false,'code','disabled');
  end if;
  perform 1 from public.gladiators g where g.id=actor_gid and g.owner_id=actor_id for update;
  if not found or not private.friend_eligible(actor_gid) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select h.* into this_home from private.homes h where h.gladiator_id=host_gid for update;
  current_tier:=coalesce(this_home.tier,0);

  if purchase then
    select t.* into quote from private.home_tiers t where t.tier=expected_tier+1;
    if quote.quote_revision is distinct from (input->>'quoteRevision')::bigint then
      return jsonb_build_object('ok',false,'code','conflict');
    end if;
    if current_tier=expected_tier+1 then
      return jsonb_build_object('ok',true,'value',jsonb_build_object('status','unchanged'));
    end if;
    if current_tier<>expected_tier then return jsonb_build_object('ok',false,'code','conflict'); end if;
    if kind='build-home' then
      insert into private.homes(gladiator_id,tier) values(actor_gid,1);
      result_status:='built';
    else
      select w.money-coalesce((select sum(r.money) from public.reservations r
          where r.gladiator_id=actor_gid and r.status='held'),0)
        into available_gold from public.wallets w where w.gladiator_id=actor_gid for update;
      if available_gold is null or available_gold<quote.gold then
        return jsonb_build_object('ok',false,'code','insufficient-funds');
      end if;
      spent:=quote.gold;
      update public.wallets w set money=w.money-spent where w.gladiator_id=actor_gid;
      update private.homes h set tier=quote.tier,revision=h.revision+1 where h.gladiator_id=actor_gid;
      result_status:='upgraded';
    end if;
  elsif kind='edit-home-trophy' then
    if current_tier=0 or slot>current_tier*2 then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if this_home.revision<>(input->>'expectedRevision')::bigint then return jsonb_build_object('ok',false,'code','conflict'); end if;
    select p.trophy_id,p.title_id into old_trophy,old_title from private.home_placements p
      where p.gladiator_id=actor_gid and p.spot=slot;
    if action<>'put-away' then
      select t.title_id into title_proof from private.home_trophies t join public.gladiator_titles awarded
        on awarded.title_id=t.title_id and awarded.gladiator_id=actor_gid where t.trophy_id=wanted_trophy;
      if not found then return jsonb_build_object('ok',false,'code','trophy-unavailable'); end if;
      select p.spot into source_slot from private.home_placements p where p.gladiator_id=actor_gid and p.trophy_id=wanted_trophy;
    end if;
    if (action='put-away' and old_trophy is null) or source_slot=slot then
      return jsonb_build_object('ok',true,'value',jsonb_build_object('status','unchanged'));
    end if;
    if (action='place' and source_slot is not null)
      or (action='move' and (source_slot is null or old_trophy is not null))
      or (action='swap' and (source_slot is null or old_trophy is null)) then
      return jsonb_build_object('ok',false,'code','conflict');
    end if;
    delete from private.home_placements p where p.gladiator_id=actor_gid and p.spot in (slot,source_slot);
    if action<>'put-away' then
      insert into private.home_placements(gladiator_id,tier,spot,trophy_id,title_id)
        values(actor_gid,current_tier,slot,wanted_trophy,title_proof);
    end if;
    if action='swap' then
      insert into private.home_placements(gladiator_id,tier,spot,trophy_id,title_id)
        values(actor_gid,current_tier,source_slot,old_trophy,old_title);
    end if;
    update private.homes h set revision=h.revision+1 where h.gladiator_id=actor_gid;
    result_status:=case action when 'place' then 'placed' when 'move' then 'moved' when 'swap' then 'swapped' else 'stored' end;
  elsif kind='set-home-invitations' then
    if current_tier=0 then return jsonb_build_object('ok',false,'code','not-found'); end if;
    if this_home.invitations_enabled=open_home then
      return jsonb_build_object('ok',true,'value',jsonb_build_object('status','unchanged'));
    end if;
    update private.homes h set invitations_enabled=open_home where h.gladiator_id=actor_gid;
    if not open_home then delete from private.home_invites i where i.host_gladiator_id=actor_gid; end if;
    result_status:=case when open_home then 'opened' else 'closed' end;
  else
    if not coalesce(this_home.invitations_enabled,false) then
      return jsonb_build_object('ok',false,'code',case when targeting then 'unavailable' else 'not-found' end);
    end if;
    if not private.friend_eligible(other_gid)
      or not exists(select 1 from public.gladiators g where g.id=other_gid and g.owner_id=other_owner)
      or not private.friends_are_accepted(actor_id,other_owner) then
      return jsonb_build_object('ok',false,'code',case when targeting then 'player-unavailable' else 'not-found' end);
    end if;
    select f.id into friend_link from private.friend_links f where f.owner_low=least(actor_id,other_owner)
      and f.owner_high=greatest(actor_id,other_owner) and f.accepted_at is not null for share;
    if not found then
      return jsonb_build_object('ok',false,'code',case when targeting then 'player-unavailable' else 'not-found' end);
    end if;

    select i.* into invite_row from private.home_invites i
      where i.host_gladiator_id=host_gid and i.recipient_gladiator_id=guest_gid for update;
    at_time:=clock_timestamp();
    if targeting then
      if invite_row.friend_link_id=friend_link and invite_row.sent_at<=at_time and invite_row.expires_at>at_time then
        return jsonb_build_object('ok',true,'value',jsonb_build_object('id',invite_row.id,'status','unchanged'));
      end if;
      if (select count(*) from private.home_invites i where i.host_gladiator_id=host_gid and i.expires_at>at_time)>=5 then
        return jsonb_build_object('ok',false,'code','invite-open-limit');
      end if;
      if (select count(*) from private.social_send_limits e where e.sender_id=actor_id and e.kind='home-invite'
          and e.event='send' and e.created_at>at_time-interval '24 hours')>=5 then
        return jsonb_build_object('ok',false,'code','invite-limit');
      end if;
      if exists(select 1 from private.social_send_limits e where e.sender_id=actor_id and e.recipient_id=other_owner
          and e.kind='home-invite' and e.event='send' and e.created_at>at_time-interval '24 hours') then
        return jsonb_build_object('ok',false,'code','invite-pair-limit');
      end if;
      delete from private.home_invites i where i.id=invite_row.id;
      insert into private.home_invites(host_gladiator_id,recipient_gladiator_id,friend_link_id,sent_at,expires_at)
        values(host_gid,guest_gid,friend_link,date_trunc('milliseconds',at_time),
          date_trunc('milliseconds',at_time)+interval '48 hours') returning id into result_id;
      insert into private.social_send_limits(sender_id,recipient_id,kind,created_at)
        values(actor_id,other_owner,'home-invite',at_time);
      result_status:='invited';
    else
      if invite_row.id is distinct from (input->>'inviteId')::uuid or invite_row.friend_link_id is distinct from friend_link
        or not (invite_row.sent_at<=at_time and at_time<invite_row.expires_at) then
        return jsonb_build_object('ok',false,'code','not-found');
      end if;
      delete from private.home_invites i where i.id=invite_row.id;
      result_id:=invite_row.id;
      result_status:=case when kind='decline-home-invite' then 'declined' else 'revoked' end;
    end if;
  end if;

  receipt:=gen_random_uuid();
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',
    jsonb_strip_nulls(jsonb_build_object('status',result_status,'id',result_id)));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gid,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  if spent>0 then
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(actor_gid,receipt,-spent,0,'home-upgrade');
  end if;
  return result;
end $$;

create or replace function private.home_display(holder uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('spot',p.spot,'trophyId',p.trophy_id) order by p.spot),'[]'::jsonb)
  from private.home_placements p where p.gladiator_id=holder
$$;

create or replace function private.live_home_invites(actor_gid uuid,outgoing boolean,at_time timestamptz)
returns table(id uuid,host_gid uuid,host_name text,guest_gid uuid,guest_name text,tier integer,sent_at timestamptz,expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select i.id,host.id,host.name,guest.id,guest.name,h.tier,i.sent_at,i.expires_at
  from private.home_invites i
  join private.homes h on h.gladiator_id=i.host_gladiator_id and h.invitations_enabled
  join public.gladiators host on host.id=i.host_gladiator_id
  join public.gladiators guest on guest.id=i.recipient_gladiator_id
  join private.friend_links f on f.id=i.friend_link_id and f.accepted_at is not null
    and f.owner_low=least(host.owner_id,guest.owner_id) and f.owner_high=greatest(host.owner_id,guest.owner_id)
  where ((outgoing and i.host_gladiator_id=actor_gid) or (not outgoing and i.recipient_gladiator_id=actor_gid))
    and i.sent_at<=at_time and i.expires_at>at_time and private.friend_eligible(host.id) and private.friend_eligible(guest.id)
    and not private.friend_pair_blocked(host.owner_id,guest.owner_id)
$$;

create or replace function public.homes_read(actor_id uuid,pane text,cursor text default null,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  actor_gid uuid; actor_created_ms bigint; at_time timestamptz; cursor_time timestamptz; cursor_id uuid;
  oldest timestamptz; attempts integer; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if pane is null or pane not in ('owner','notifications','visit')
    or (pane='visit')<>(target_id is not null) or (pane<>'notifications' and cursor is not null) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if cursor is not null then
    if cursor !~* '^[0-9]{1,16}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if split_part(cursor,':',1)::bigint>9007199254740991 then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    cursor_time:=to_timestamp(split_part(cursor,':',1)::bigint/1000.0);
    cursor_id:=split_part(cursor,':',2)::uuid;
  end if;
  if not exists(select 1 from private.home_settings s where s.singleton and s.enabled) then
    if pane='notifications' then
      return jsonb_build_object('ok',true,'value',jsonb_build_object('rows','[]'::jsonb,'nextCursor',null,
        'unread',jsonb_build_object('count',0,'latestAtMs',null)));
    end if;
    return jsonb_build_object('ok',false,'code','disabled');
  end if;
  select g.id,g.created_at_ms into actor_gid,actor_created_ms from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gid) then return jsonb_build_object('ok',false,'code','not-found'); end if;

  -- Share the existing attempt budget without updating presence, rest signals or participation.
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,1));
  at_time:=clock_timestamp();
  delete from private.command_attempts a where a.actor_id=homes_read.actor_id and a.attempted_at<=at_time-interval '1 minute';
  select count(*),min(a.attempted_at) into attempts,oldest from private.command_attempts a
    where a.actor_id=homes_read.actor_id and not a.is_creation;
  if attempts>=60 then
    return jsonb_build_object('ok',false,'code','rate-limited',
      'retryAfterMs',greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-at_time))*1000)::integer));
  end if;
  insert into private.command_attempts(actor_id,is_creation,attempted_at) values(actor_id,false,at_time);

  if pane='visit' then
    -- Authorization and the allowlisted room fields use the same database statement and snapshot.
    with sampled as materialized (select clock_timestamp() as checked_at)
    select jsonb_build_object('hostName',v.host_name,'tier',v.tier,'placements',private.home_display(v.host_gid),
      'expiresAtMs',floor(extract(epoch from v.expires_at)*1000)::bigint,
      'serverTimeMs',floor(extract(epoch from s.checked_at)*1000)::bigint)
    into result from sampled s
    cross join lateral private.live_home_invites(actor_gid,false,s.checked_at) v
    where v.id=target_id and exists(select 1 from private.home_settings hs where hs.singleton and hs.enabled)
      and exists(select 1 from public.gladiators viewer where viewer.id=v.guest_gid and viewer.owner_id=actor_id);
    if result is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  elsif pane='owner' then
    select jsonb_build_object('tier',coalesce(h.tier,0),'revision',coalesce(h.revision,0),
      'invitationsEnabled',coalesce(h.invitations_enabled,false),
      'gold',greatest(0,w.money-coalesce((select sum(r.money) from public.reservations r
        where r.gladiator_id=g.id and r.status='held'),0)),
      'nextUpgrade',case when t.tier is not null then
        jsonb_build_object('tier',t.tier,'gold',t.gold,'spots',t.spots,'quoteRevision',t.quote_revision) end,
      'earnedTrophyIds',(select coalesce(jsonb_agg(c.trophy_id order by c.display_order),'[]'::jsonb)
        from private.home_trophies c join public.gladiator_titles earned on earned.title_id=c.title_id and earned.gladiator_id=g.id),
      'placements',private.home_display(g.id),
      'openInvites',(select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'targetGladiatorId',v.guest_gid,'name',v.guest_name,
        'expiresAtMs',floor(extract(epoch from v.expires_at)*1000)::bigint) order by v.sent_at desc,v.id desc),'[]'::jsonb)
        from (select i.* from private.live_home_invites(g.id,true,at_time) i order by i.sent_at desc,i.id desc limit 5) v))
    into result from public.gladiators g join public.wallets w on w.gladiator_id=g.id
    left join private.homes h on h.gladiator_id=g.id
    left join private.home_tiers t on t.tier=coalesce(h.tier,0)+1
    where g.id=actor_gid and g.owner_id=actor_id and private.friend_eligible(g.id);
    if result is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  else
    with scoped as (
      select v.*,floor(extract(epoch from v.sent_at)*1000)::bigint as sent_ms
      from private.live_home_invites(actor_gid,false,at_time) v
      where exists(select 1 from private.home_settings hs where hs.singleton and hs.enabled)
    ), visible as (
      select v.*,row_number() over (order by v.sent_at desc,v.id desc) as ordinal from scoped v
      where cursor is null or (v.sent_at,v.id)<(cursor_time,cursor_id)
      order by v.sent_at desc,v.id desc limit 21
    ), marker as (
      select greatest(actor_created_ms,coalesce((select n.seen_ms from public.notification_marks n where n.owner_id=actor_id),0)) as seen
    )
    select jsonb_build_object(
      'rows',coalesce(jsonb_agg(jsonb_build_object('id',v.id,'hostName',v.host_name,'sentAtMs',v.sent_ms,
        'expiresAtMs',floor(extract(epoch from v.expires_at)*1000)::bigint) order by v.ordinal)
        filter (where v.ordinal<=20),'[]'::jsonb),
      'nextCursor',case when count(*)>20 then max(v.sent_ms::text||':'||v.id::text) filter(where v.ordinal=20) end,
      'unread',(select jsonb_build_object('count',count(*),'latestAtMs',max(u.sent_ms))
        from scoped u cross join marker m where u.sent_ms>m.seen))
    into result from visible v;
  end if;
  return jsonb_build_object('ok',true,'value',result);
end $$;

revoke all on function private.home_display(uuid),private.live_home_invites(uuid,boolean,timestamptz),
  public.homes_command(uuid,uuid,jsonb),public.homes_read(uuid,text,text,uuid) from public,anon,authenticated,service_role;

grant execute on function private.home_display(uuid),private.live_home_invites(uuid,boolean,timestamptz),
  public.homes_command(uuid,uuid,jsonb),public.homes_read(uuid,text,text,uuid) to service_role;

-- supabase/sql/45-pioneer.sql
create table if not exists private.pioneer_launch (
  singleton boolean primary key constraint pioneer_launch_singleton_check check (singleton)
);

alter table private.pioneer_launch enable row level security;

revoke all on private.pioneer_launch from public,anon,authenticated,service_role;

grant select on private.pioneer_launch to service_role;

drop policy if exists backend_only on private.pioneer_launch;

create policy backend_only on private.pioneer_launch for select to service_role using (true);

create table if not exists private.signup_source_codes (
  code text collate "C" primary key constraint signup_source_codes_code_check check (char_length(code) between 1 and 40 and code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  active boolean not null default true
);

alter table private.signup_source_codes enable row level security;

revoke all on private.signup_source_codes from public,anon,authenticated,service_role;

grant select on private.signup_source_codes to service_role;

drop policy if exists backend_only on private.signup_source_codes;

create policy backend_only on private.signup_source_codes for select to service_role using (true);

insert into private.signup_source_codes(code) values
  ('yt-profile'),('yt-trailer'),('ig-bio'),('tiktok-bio'),('reddit-webgames-01'),
  ('reddit-playmygame'),('itch-page'),('indiedb-page'),('reddit-ad-01')
on conflict (code) do nothing;

create table if not exists private.signup_sources (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  code text collate "C" not null references private.signup_source_codes(code)
);

create index if not exists signup_sources_code_idx on private.signup_sources(code);

alter table private.signup_sources enable row level security;

revoke all on private.signup_sources from public,anon,authenticated,service_role;

grant insert on private.signup_sources to service_role;

drop policy if exists backend_only on private.signup_sources;

create policy backend_only on private.signup_sources for insert to service_role with check (true);

create or replace function private.pioneer_launched() returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.pioneer_launch where singleton)
$$;

revoke all on function private.pioneer_launched() from public,anon,authenticated,service_role;

grant execute on function private.pioneer_launched() to service_role;

create or replace function private.grant_pioneer(launch_ms bigint) returns integer
language plpgsql security invoker set search_path='' as $$
declare granted integer;
begin
  if launch_ms is null or launch_ms<0 then
    raise exception using errcode='22023',message='invalid Pioneer launch time';
  end if;
  if exists(select 1 from private.rules_switches s where s.version='v3' and s.switched_at_ms<>launch_ms) then
    raise exception using errcode='55000',message='Pioneer cutoff differs from the v3 switch';
  end if;
  if not exists(select 1 from jsonb_array_elements(private.title_rules()) r(rule)
    where r.rule->>'id'='pioneer' and r.rule->>'measure'='pioneer-release' and r.rule->'threshold'='1'::jsonb) then
    raise exception using errcode='55000',message='missing Pioneer release rule';
  end if;
  insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source)
    select g.id,'pioneer',launch_ms,'release' from public.gladiators g
    where g.created_at_ms<launch_ms and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    order by g.id
  on conflict (gladiator_id,title_id) do nothing;
  get diagnostics granted=row_count;
  return granted;
end $$;

create or replace function private.signup_source_report(week_start date) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  week_start_ms bigint; week_end_ms bigint;
  as_of_ms bigint:=floor(extract(epoch from statement_timestamp())*1000)::bigint;
  launch_ms bigint; covered_from bigint; covered_until bigint; counts jsonb:='[]'::jsonb;
begin
  if week_start is null or not isfinite(week_start) or extract(isodow from week_start)<>1 then
    raise exception using errcode='22023',message='signup report requires a UTC Monday';
  end if;
  week_start_ms:=extract(epoch from (week_start::timestamp at time zone 'UTC'))::bigint*1000;
  week_end_ms:=week_start_ms+604800000;
  select r.switched_at_ms into launch_ms from private.rules_switches r
    where r.version='v3' and private.pioneer_launched();

  if launch_ms is not null then
    covered_from:=greatest(week_start_ms,launch_ms);
    covered_until:=least(week_end_ms,as_of_ms);
    if covered_from>=covered_until or covered_from<=as_of_ms-7776000000 then
      covered_from:=null;
      covered_until:=null;
    else
      with cohort as (
        select s.code,g.owner_id,g.created_at_ms,g.created_at_ms<=as_of_ms-691200000 as mature
        from private.signup_sources s join public.gladiators g on g.id=s.gladiator_id
        where g.created_at_ms>=covered_from and g.created_at_ms<covered_until
          and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      ), by_code as (
        select c.code,count(*) as signups,count(*) filter (where c.mature) as matured,
          count(*) filter (where c.mature and exists(
            select 1 from public.operation_receipts r
            where r.owner_id=c.owner_id
              and r.created_at>=to_timestamp((c.created_at_ms+604800000)/1000.0)
              and r.created_at<to_timestamp((c.created_at_ms+691200000)/1000.0)
              and r.result->'ok'='true'::jsonb
              and r.request->>'kind' in (
                'edit-schedule','edit-day-schedule','queue-build','cancel-build','set-tournament-opt-in',
                'buy-shop','sell-item','discard-item','create-listing','cancel-listing','buy-listing','buy-back',
                'claim-daily-reward','claim-season-day','claim-season-reward','drink-stamina-potion','salvage-item','forge-upgrade',
                'send-spar-invite','respond-to-spar-invite','cancel-spar-invite','create-dungeon-party',
                'invite-to-dungeon-party','answer-dungeon-party-invite','cancel-dungeon-party-invite',
                'leave-dungeon-party','cancel-dungeon-party'
              )
          )) as day_seven_active
        from cohort c group by c.code
      )
      select coalesce(jsonb_agg(jsonb_build_object('code',b.code,'signups',b.signups,
        'matureSignups',b.matured,'daySevenActive',b.day_seven_active) order by b.code),'[]'::jsonb)
      into counts from by_code b;
    end if;
  end if;

  return jsonb_build_object('cohortStartMs',week_start_ms,'cohortEndMs',week_end_ms,
    'asOfMs',as_of_ms,'coverageStartMs',covered_from,'coverageEndMs',covered_until,'rows',counts);
end $$;

create or replace function private.purge_signup_sources(batch_size integer) returns integer
language plpgsql security invoker set search_path='' as $$
declare cutoff_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint-7776000000; purged integer;
begin
  if batch_size is null or batch_size not between 1 and 1000 then
    raise exception using errcode='22023',message='invalid signup source purge batch size';
  end if;
  with due as (
    select s.gladiator_id from private.signup_sources s join public.gladiators g on g.id=s.gladiator_id
    where g.created_at_ms<=cutoff_ms
    order by g.created_at_ms,s.gladiator_id limit batch_size
    for update of s skip locked
  )
  delete from private.signup_sources s using due where s.gladiator_id=due.gladiator_id;
  get diagnostics purged=row_count;
  return purged;
end $$;

revoke all on function private.grant_pioneer(bigint),private.signup_source_report(date),private.purge_signup_sources(integer)
  from public,anon,authenticated,service_role;

alter table public.gladiator_titles drop constraint if exists gladiator_titles_source_check;

alter table public.gladiator_titles add constraint gladiator_titles_source_check
  check (source in ('history','result','season','shop','market','sale','joined','award','release'));

create or replace function private.title_rules() returns jsonb language sql immutable security invoker set search_path='' as $$
  select '[
    {"id":"founder","measure":"founder","threshold":1,"tier":null},
    {"id":"pioneer","measure":"pioneer-release","threshold":1,"tier":null},
    {"id":"old-guard","measure":"days-in-camp","threshold":100,"tier":null},
    {"id":"bannerman","measure":"banner","threshold":1,"tier":null},
    {"id":"game-master","measure":"award","threshold":1,"tier":null},
    {"id":"high-ground","measure":"award","threshold":1,"tier":null},
    {"id":"wanderer","measure":"expeditions-won","threshold":10,"tier":1},
    {"id":"pathfinder","measure":"expeditions-won","threshold":50,"tier":2},
    {"id":"trailblazer","measure":"expeditions-won","threshold":200,"tier":3},
    {"id":"wolfbane","measure":"woodland-won","threshold":25,"tier":null},
    {"id":"raiders-bane","measure":"outpost-won","threshold":25,"tier":null},
    {"id":"troll-slayer","measure":"mountain-won","threshold":25,"tier":null},
    {"id":"den-breaker","measure":"wolf-den-clears","threshold":1,"tier":null},
    {"id":"warlords-end","measure":"raider-stronghold-clears","threshold":1,"tier":null},
    {"id":"kingslayer","measure":"troll-hall-clears","threshold":1,"tier":null},
    {"id":"dungeoneer","measure":"dungeon-clears","threshold":25,"tier":null},
    {"id":"tiro","measure":"trainings","threshold":10,"tier":1},
    {"id":"disciplined","measure":"trainings","threshold":100,"tier":2},
    {"id":"doctore","measure":"trainings","threshold":400,"tier":3},
    {"id":"bloodied","measure":"arena-wins","threshold":1,"tier":1},
    {"id":"crowd-pleaser","measure":"arena-wins","threshold":25,"tier":2},
    {"id":"lion","measure":"arena-wins","threshold":100,"tier":3},
    {"id":"invictus","measure":"arena-best-streak","threshold":5,"tier":null},
    {"id":"finalist","measure":"tournament-finals","threshold":1,"tier":null},
    {"id":"victor","measure":"tournament-wins","threshold":1,"tier":null},
    {"id":"triumphator","measure":"tournament-wins","threshold":5,"tier":null},
    {"id":"medalist","measure":"season-top-three","threshold":1,"tier":null},
    {"id":"champion","measure":"season-firsts","threshold":1,"tier":null},
    {"id":"thrice-crowned","measure":"season-firsts","threshold":3,"tier":null},
    {"id":"collector","measure":"items-owned","threshold":10,"tier":1},
    {"id":"curator","measure":"items-owned","threshold":40,"tier":2},
    {"id":"antiquarian","measure":"items-owned","threshold":100,"tier":3},
    {"id":"tempered","measure":"tiers-of-one","threshold":3,"tier":null},
    {"id":"connoisseur","measure":"rarities-of-one","threshold":3,"tier":null},
    {"id":"rare-find","measure":"rare-items","threshold":1,"tier":null},
    {"id":"moneyed","measure":"gold-earned","threshold":1000,"tier":1},
    {"id":"patrician","measure":"gold-earned","threshold":4000,"tier":2},
    {"id":"croesus","measure":"gold-earned","threshold":12000,"tier":3},
    {"id":"aerie-rescuer","measure":"prince-tavin-rescued","threshold":1,"tier":null}
  ]'::jsonb
$$;

create or replace function private.award_titles(gid uuid, at_ms bigint, activity uuid, source text, detail jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare measures jsonb; held boolean; gained text[]; first_title text;
begin
  measures:=private.title_measures(award_titles.gid,award_titles.at_ms);
  if measures is null then return 0; end if;
  held:=exists(select 1 from public.gladiator_titles t where t.gladiator_id=award_titles.gid);
  with granted as (
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      select award_titles.gid,r.rule->>'id',award_titles.at_ms,award_titles.activity,award_titles.source,award_titles.detail
      from jsonb_array_elements(private.title_rules()) with ordinality r(rule,ord)
      where (r.rule->>'measure') not in ('award','pioneer-release')
        and (r.rule->>'measure'<>'prince-tavin-rescued' or private.raid_quest_step(award_titles.gid)=4)
        and (measures->>(r.rule->>'measure'))::bigint>=(r.rule->>'threshold')::bigint
      order by r.ord
    on conflict do nothing
    returning title_id
  )
  select coalesce(array_agg(g.title_id),'{}'::text[]) into gained from granted g;
  if not held and cardinality(gained)>0 then
    select r.rule->>'id' into first_title from jsonb_array_elements(private.title_rules()) with ordinality r(rule,ord)
      where r.rule->>'id'=any(gained)
      order by r.rule->>'id'='founder' desc,(r.rule->>'tier')::integer desc nulls last,r.ord
      limit 1;
    update public.gladiators set worn_title=first_title where id=award_titles.gid;
  end if;
  return cardinality(gained);
end $$;

create or replace function public.create_gladiator(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare command jsonb := input->'command'; allocation jsonb; total numeric; value jsonb; stat jsonb;
  existing public.operation_receipts%rowtype; result jsonb; gid uuid := gen_random_uuid(); receipt uuid := gen_random_uuid();
  weapon_id uuid := gen_random_uuid(); body_id uuid := gen_random_uuid(); now_ms bigint; slot bigint; item jsonb; item_id uuid; n integer := 0;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(*) from jsonb_object_keys(input)) <> (case when input ? 'sourceCode' then 5 else 4 end)
    or not (input ?& array['command','starterItems','staminaMaximum','peakStrength'])
    or jsonb_typeof(command) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- One account lock covers all its operation IDs. Name's unique index also serializes different accounts.
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  if exists(select 1 from public.gladiators g join private.bots b on b.gladiator_id=g.id where g.owner_id=actor_id) then
    return jsonb_build_object('ok',false,'code','unauthenticated');
  end if;
  select * into existing from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=create_gladiator.operation_id;
  if found then
    if existing.request <> command then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return existing.result;
  end if;
  -- Gladiator appearance (M24): an optional sixth key, exactly a valid look.
  if (select count(*) from jsonb_object_keys(command)) <> (case when command ? 'appearance' then 6 else 5 end)
    or not (command ?& array['kind','operationId','name','classId','allocation'])
    or (command ? 'appearance' and private.valid_appearance(command->'appearance') is not true)
    or command->>'kind' is distinct from 'create-character' or command->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(command->'name') is distinct from 'string' or command->>'name' <> btrim(command->>'name')
    or not (command->>'name' ~ '^[A-Za-z0-9 _-]{3,20}$')
    or jsonb_typeof(command->'classId') is distinct from 'string' or command->>'classId' not in ('berserker','guardian','duelist') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  allocation := command->'allocation';
  if jsonb_typeof(allocation) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(*) from jsonb_object_keys(allocation)) <> 5
    or not (allocation ?& array['strength','agility','vitality','endurance','precision']) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  total := 0;
  for value in select v from jsonb_each(allocation) e(k,v) loop
    if jsonb_typeof(value) <> 'number' or value::text::numeric < 0 or value::text::numeric > 10 or trunc(value::text::numeric) <> value::text::numeric then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    total := total + value::text::numeric;
  end loop;
  if total <> 10 or jsonb_typeof(input->'staminaMaximum') is distinct from 'number'
    or jsonb_typeof(input->'starterItems') is distinct from 'array' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (input->>'staminaMaximum')::numeric not between 90 and 122
    or trunc((input->>'staminaMaximum')::numeric) <> (input->>'staminaMaximum')::numeric
    or jsonb_array_length(input->'starterItems') <> 2 then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  -- Catalog rolls come only from the backend's canonical v1 domain catalog, never from the player's command.
  for item in select * from jsonb_array_elements(input->'starterItems') loop
    if jsonb_typeof(item) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(item)) <> 6 or not (item ?& array['catalogId','catalogVersion','tier','rarity','stats','binding'])
      or item->>'catalogId' is distinct from (case when n=0 then 'sword:1:common' else 'light-armor:1:common' end)
      or item->>'catalogVersion' is distinct from 'v1' or item->'tier' is distinct from '1'::jsonb
      or item->>'rarity' is distinct from 'common' or item->>'binding' is distinct from 'tradable'
      or jsonb_typeof(item->'stats') is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    stat := item->'stats';
    if (select count(*) from jsonb_object_keys(stat)) <> 5 or not (stat ?& array['damage','armor','weight','intervalMs','attributes'])
      or jsonb_typeof(stat->'attributes') is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(stat->'attributes')) <> 5
      or not ((stat->'attributes') ?& array['strength','agility','vitality','endurance','precision']) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    for value in select v from jsonb_each(stat-'attributes') e(k,v) union all select v from jsonb_each(stat->'attributes') e(k,v) loop
      if jsonb_typeof(value) is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
      if value::text::numeric not between 0 and 1000000000 or trunc(value::text::numeric*100) <> value::text::numeric*100 then
        return jsonb_build_object('ok',false,'code','invalid'); end if;
    end loop;
    if trunc((stat->>'intervalMs')::numeric) <> (stat->>'intervalMs')::numeric then return jsonb_build_object('ok',false,'code','invalid'); end if;
    n := n+1;
  end loop;
  if input->'peakStrength' is distinct from '28'::jsonb then return jsonb_build_object('ok',false,'code','invalid'); end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  slot := now_ms / 4800000;
  begin
    -- The look as sent, or null (the legacy look) when the command has none.
    insert into public.gladiators(id,owner_id,name,stamina_current,stamina_maximum,processed_slot_index,created_at_ms,orientation_end_ms,peak_strength,appearance)
      values(gid,actor_id,command->>'name',(input->>'staminaMaximum')::bigint,(input->>'staminaMaximum')::bigint,slot,now_ms,(slot+1)*4800000,(input->>'peakStrength')::numeric,
        command->'appearance');
    insert into public.builds(gladiator_id,current_build) values(gid,jsonb_build_object('version',1,'classId',command->>'classId','stance','balanced','allocations',allocation,
      'equipment',jsonb_build_object('weapon',weapon_id,'body',body_id,'offHand',null,'head',null,'feet',null)));
    insert into public.schedules(gladiator_id,schedule) values(gid,'{"morning":{"kind":"training"},"afternoon":{"kind":"expedition","expeditionId":"woodland"},"evening":{"kind":"rest"}}');
    insert into public.wallets(gladiator_id) values(gid);
    n := 0;
    for item in select * from jsonb_array_elements(input->'starterItems') loop
      item_id := case when n=0 then weapon_id else body_id end;
      insert into public.item_instances(id,gladiator_id,item) values(item_id,gid,item || jsonb_build_object('id',item_id,'ownerId',gid,'quantity',1,'origin','starter',
        'reservation',jsonb_build_object('kind','equipment','referenceId',gid)));
      n := n+1;
    end loop;
    result := jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('gladiatorId',gid));
  exception when unique_violation then
    gid := null;
    result := jsonb_build_object('ok',false,'code','conflict');
  end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,command,sha256(convert_to(command::text,'UTF8')),result);
  if gid is not null then
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(gid,receipt,100,0,'creation');
    -- Validate metadata independently of the canonical command. The registry admits only canonical, active codes.
    if jsonb_typeof(input->'sourceCode')='string' and char_length(input->>'sourceCode') between 1 and 40
      and private.pioneer_launched() then
      insert into private.signup_sources(gladiator_id,code)
        select gid,c.code from private.signup_source_codes c
        where c.active and c.code=(input->>'sourceCode') collate "C";
    end if;
  end if;
  return result;
end $$;

create or replace function private.switch_to_rules_v3() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare prior jsonb; result jsonb; switched_at bigint;
begin
  perform 1 from private.coordinator where singleton for update;
  select s.result into prior from private.rules_switches s where s.version='v3';
  if found then
    if not private.pioneer_launched() then
      raise exception using errcode='55000',message='v3 switch predates Pioneer';
    end if;
    return prior||jsonb_build_object('replayed',true);
  end if;

  if exists(select 1 from private.boundaries where status<>'complete') then
    raise exception using errcode='55000',message='open boundary';
  end if;
  if private.active_rules_version() is distinct from 'v2' then
    raise exception using errcode='55000',message='unexpected rules version';
  end if;
  if not exists(select 1 from private.rules_versions where version='v3') then
    raise exception using errcode='55000',message='missing v3';
  end if;
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception using errcode='55000',message='unsupported transaction isolation';
  end if;

  -- Section 6: the population fence (21-economy.sql's): every gladiator creation (public.create_gladiator, private.create_bot) holds
  -- this lock shared from before its account lock to its commit, so taking it exclusively waits for the creations under way and holds
  -- new ones until this transaction commits, when v3 is active: such a gladiator is created after the switch and has no reset.
  perform pg_advisory_xact_lock(1600001,1);
  switched_at:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  -- A separate READ COMMITTED statement after the fence wait sees every gladiator committed by then (plan decision D7): each one that is
  -- not a bot gets its one free attribute reset, granted now.
  insert into public.attribute_resets(gladiator_id,granted_at_ms)
    select g.id,switched_at from public.gladiators g where not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    on conflict (gladiator_id) do nothing;

  update private.rules_versions set active=false where version='v2';
  update private.rules_versions set active=true where version='v3';
  perform private.grant_pioneer(switched_at);
  -- Finish character writes before the global revision lock. Their own revision triggers stay deferred.
  set constraints public.project_changed_character immediate;
  set constraints public.project_changed_character deferred;
  result:=jsonb_build_object('ok',true,'version','v3','switchedAtMs',switched_at,'replayed',false);
  insert into private.rules_switches(version,switched_at_ms,result) values('v3',switched_at,result);
  insert into private.pioneer_launch(singleton) values(true) on conflict (singleton) do nothing;
  -- mirror_rules_version copies the version at commit. The switch invalidates once alongside changed-profile increments.
  update public.world_revision_state set revision=revision+1 where singleton;
  return result;
end $$;

create or replace function private.cleanup_tick() returns jsonb language plpgsql security invoker set search_path='' as $$
declare now_ms bigint; v_result jsonb; failure text;
begin
  if not coalesce((select enabled from private.scheduler where singleton),false) then return jsonb_build_object('ok',true,'skipped','disabled'); end if;
  now_ms:=private.planning_now_ms();
  begin
    perform private.purge_signup_sources(500);
    -- Only reap dates strictly before today whose last slot is already published.
    delete from private.schedule_day_overrides o using (
      select p.gladiator_id,p.game_day_index from private.schedule_day_overrides p
      where p.game_day_index<least(now_ms/14400000,
        coalesce((select (c.published_slot+1)/3 from private.coordinator c where c.singleton),0))
      order by p.game_day_index,p.gladiator_id limit 500
    ) expired where o.gladiator_id=expired.gladiator_id and o.game_day_index=expired.game_day_index;
    v_result:=private.cleanup_history(now_ms);
  exception when others then
    -- The whole call rolled back. Keep only the SQLSTATE: raw messages can carry data.
    failure:=sqlstate;
    v_result:=jsonb_build_object('ok',false,'code','cleanup-failed','sqlstate',failure);
  end;
  insert into private.operations_events(at_ms,source,ok,sqlstate,detail)
    values(now_ms,'cleanup',failure is null,failure,case when failure is null then v_result end);
  return v_result;
end $$;

revoke all on function private.title_rules(),private.award_titles(uuid,bigint,uuid,text,jsonb),
  public.create_gladiator(uuid,uuid,jsonb),private.switch_to_rules_v3(),private.cleanup_tick()
  from public,anon,authenticated,service_role;

grant execute on function private.title_rules(),private.award_titles(uuid,bigint,uuid,text,jsonb),
  public.create_gladiator(uuid,uuid,jsonb) to service_role;

notify pgrst,'reload schema';

-- supabase/sql/46-roles.sql
alter table private.coordinator add column if not exists pve_roles_from_slot bigint;
alter table private.coordinator drop constraint if exists coordinator_pve_roles_from_slot_check,
  add constraint coordinator_pve_roles_from_slot_check check(pve_roles_from_slot>=1);

alter table private.boundaries add column if not exists pve_version text;
alter table private.boundaries drop constraint if exists boundaries_check1,
  add constraint boundaries_check1 check(pve_version is null or (pve_version='pve-v1' and rules_version in ('v3','v4')));

create table if not exists private.pve_role_selection (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  revision bigint not null constraint pve_role_selection_revision_check check(revision between 1 and 9007199254740991),
  effective_slot_index bigint not null constraint pve_role_selection_effective_slot_index_check check(effective_slot_index>=1),
  choice jsonb not null constraint pve_role_selection_choice_check check(jsonb_typeof(choice)='object' and choice ? 'roleId' and octet_length(choice::text)<=1024),
  previous_slot_index bigint constraint pve_role_selection_check check(previous_slot_index>=1 and previous_slot_index<effective_slot_index),
  previous_choice jsonb constraint pve_role_selection_previous_choice_check check(jsonb_typeof(previous_choice)='object' and previous_choice ? 'roleId' and octet_length(previous_choice::text)<=1024),
  constraint pve_role_selection_check1 check((previous_slot_index is null)=(previous_choice is null))
);

create table if not exists private.pve_role_presets (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  role_id text not null constraint pve_role_presets_role_id_check check(role_id in ('tank','summoner','buffer','ranger')),
  preset jsonb not null constraint pve_role_presets_preset_check check(jsonb_typeof(preset)='object' and octet_length(preset::text)<=1024),
  primary key(gladiator_id,role_id)
);

create table if not exists private.pve_role_progress (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  role_id text not null constraint pve_role_progress_role_id_check check(role_id in ('tank','summoner','buffer','ranger')),
  xp smallint not null constraint pve_role_progress_xp_check check(xp between 0 and 100),
  primary key(gladiator_id,role_id)
);

do $$
declare table_name text;
begin
  foreach table_name in array array['pve_role_selection','pve_role_presets','pve_role_progress'] loop
    execute format('alter table private.%I enable row level security',table_name);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',table_name);
    execute format('grant select,insert,update on private.%I to service_role',table_name);
    execute format('drop policy if exists backend_only on private.%I',table_name);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',table_name);
  end loop;
end $$;

create or replace function private.pve_role_level(xp integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case when xp>=100 then 5 when xp>=60 then 4 when xp>=30 then 3 when xp>=10 then 2 else 1 end
$$;

create or replace function private.pve_valid_role(role jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_typeof(role)='object' and role-array['id','level','ability']='{}'::jsonb
    and role->'level' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb,'5'::jsonb)
    and (case role->>'id'
      when 'tank' then role->>'ability'='stand-firm' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='shield-line')
      when 'summoner' then role->>'ability'='call-ember-spirit' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='call-frost-spirit')
      when 'buffer' then role->>'ability'='rally' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='ward')
      when 'ranger' then role->>'ability'='longshot' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='split-shot')
      else false end),false)
$$;

create or replace function private.pve_choice_for_slot(gid uuid, target bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when p.effective_slot_index<=target then p.choice
    when p.previous_slot_index<=target then p.previous_choice end
  from private.pve_role_selection p where p.gladiator_id=gid
$$;

create or replace function private.pve_role_for_choice(gid uuid, choice jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when choice->>'roleId' is not null then jsonb_build_object('id',choice->'roleId',
    'ability',choice->'abilityId','level',private.pve_role_level((select xp from private.pve_role_progress progress
      where progress.gladiator_id=gid and progress.role_id=choice->>'roleId'))) end
$$;

create or replace function private.pve_gear(gid uuid, equipment jsonb, at_level integer, rules text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare slot_names constant text[]:=array['weapon','offHand','head','body','feet'];
  uuid_pattern constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  slot_name text; item_id text; item_row jsonb; template_id text; catalog_slot text;
  result jsonb:='{}'::jsonb; seen uuid[]:='{}'::uuid[]; worn jsonb; two_handed boolean:=false;
begin
  if jsonb_typeof(equipment) is distinct from 'object' or not(equipment ?& slot_names)
    or equipment-slot_names<>'{}'::jsonb then return null; end if;
  select b.current_build->'equipment' into worn from public.builds b where b.gladiator_id=gid;
  foreach slot_name in array slot_names loop
    if equipment->slot_name='null'::jsonb then
      result:=result||jsonb_build_object(slot_name,null);
      continue;
    end if;
    item_id:=equipment->>slot_name;
    if jsonb_typeof(equipment->slot_name) is distinct from 'string' or item_id !~ uuid_pattern then return null; end if;
    if item_id::uuid=any(seen) then return null; end if;
    seen:=array_append(seen,item_id::uuid);
    select i.item into item_row from public.item_instances i
      where i.id=item_id::uuid and i.gladiator_id=gid and i.item->>'ownerId'=gid::text and i.item->>'id'=item_id
        and ((i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id))
          or (i.item->'reservation'->>'kind'='equipment' and i.item->'reservation'->>'referenceId'=gid::text
            and worn->>slot_name=item_id));
    if not found or coalesce(item_row->>'catalogVersion','') not in ('v1','v2')
      or item_row->'quantity' is distinct from '1'::jsonb
      or not private.safe_integer(item_row->'tier',1) or coalesce(item_row->>'catalogId','') !~ '^[a-z-]+:[1-9][0-9]*:(common|uncommon|rare|renown)$'
      then return null; end if;
    if (item_row->>'tier')::numeric>at_level or split_part(item_row->>'catalogId',':',2)<>item_row->>'tier' then return null; end if;
    template_id:=split_part(item_row->>'catalogId',':',1);
    if item_row->>'catalogVersion'='v2' then
      if rules is distinct from 'v4' or not private.pve30_item_matches(item_row) then return null; end if;
      select t.slot into catalog_slot from private.pve30_item_templates() t where t.template=template_id;
    else
      catalog_slot:=case
        when template_id in ('sword','axe','spear','bow') then 'weapon'
        when template_id='round-shield' then 'offHand'
        when template_id in ('leather-hood','iron-helmet') then 'head'
        when template_id in ('light-armor','heavy-armor') then 'body'
        when template_id in ('light-boots','heavy-boots') then 'feet'
      end;
    end if;
    if catalog_slot is distinct from slot_name then return null; end if;
    if slot_name='weapon' then
      two_handed:=template_id ~ '(^|-)(bow|pike|spear)$';
    end if;
    if slot_name='offHand' and two_handed then return null; end if;
    result:=result||jsonb_build_object(slot_name,item_row);
  end loop;
  return result;
end $$;

create or replace function private.pve_snapshot(gid uuid, target bigint, at_level integer, worn jsonb, rules text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare choice jsonb; role jsonb; result jsonb; gear jsonb;
begin
  choice:=private.pve_choice_for_slot(gid,target);
  role:=case when at_level>=3 then private.pve_role_for_choice(gid,choice) end;
  if role is not null and not private.pve_valid_role(role) then
    raise exception 'invalid PvE choice' using errcode='22023';
  end if;
  result:=jsonb_build_object('version','pve-v1','role',role);
  if role is null or choice->>'gearMode'<>'custom' then return result; end if;
  gear:=private.pve_gear(gid,choice->'equipment',at_level,rules);
  if gear is null then return result||'{"gearFallback":true}'::jsonb; end if;
  return result||jsonb_build_object('build',(worn-'targetPriority')||jsonb_build_object('equipment',gear,'stance',choice->'stance'));
end $$;

create or replace function public.pve_roles_read(actor_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare owner_gid uuid; owner_level integer; state private.pve_role_selection%rowtype; presets jsonb; progress jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id,g.level into owner_gid,owner_level from public.gladiators g where g.owner_id=actor_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select s.* into state from private.pve_role_selection s where s.gladiator_id=owner_gid;
  select coalesce(jsonb_object_agg(p.role_id,p.preset),'{}'::jsonb) into presets
    from private.pve_role_presets p where p.gladiator_id=owner_gid;
  select jsonb_object_agg(available.role_id,jsonb_build_object('xp',coalesce(p.xp,0),'level',private.pve_role_level(p.xp)))
    into progress from unnest(array['tank','summoner','buffer','ranger']) available(role_id)
    left join private.pve_role_progress p on p.gladiator_id=owner_gid and p.role_id=available.role_id;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('revision',coalesce(state.revision,0),'level',owner_level,
    'roleId',state.choice->'roleId','effectiveSlotIndex',state.effective_slot_index,'presets',presets,'progress',progress));
end $$;

create or replace function public.pve_roles_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare owner_row public.gladiators%rowtype; prior public.operation_receipts%rowtype; state private.pve_role_selection%rowtype;
  required_keys text[]:=array['kind','operationId','expectedRevision','roleId'];
  selected_role text; selected_preset jsonb; old_preset jsonb; choice jsonb; role_level integer;
  now_slot bigint; effective bigint; published bigint; revision bigint; receipt uuid:=gen_random_uuid();
  earlier_slot bigint; earlier_choice jsonb; reply jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=pve_roles_command.operation_id;
  if found then
    if prior.request is distinct from input then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  if input->>'kind' is distinct from 'save-pve-role' or input->>'operationId' is distinct from operation_id::text
    or not(input ?& required_keys) or not private.safe_integer(input->'expectedRevision') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if input->'roleId' is distinct from 'null'::jsonb then
    selected_role:=input->>'roleId';
    if selected_role is null or selected_role not in ('tank','summoner','buffer','ranger')
      or not coalesce(input->>'gearMode' in ('worn','custom'),false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    required_keys:=required_keys||array['abilityId','gearMode'];
    if input->>'gearMode'='custom' then
      required_keys:=required_keys||array['stance','equipment'];
      if not coalesce(input->>'stance' in ('balanced','offensive','defensive'),false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    end if;
  end if;
  if not(input ?& required_keys) or input-required_keys<>'{}'::jsonb then return jsonb_build_object('ok',false,'code','invalid'); end if;

  select g.* into owner_row from public.gladiators g where g.owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_slot:=private.planning_now_ms()/4800000;
  if owner_row.processed_slot_index<now_slot then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  effective:=now_slot+1;
  select coalesce(c.published_slot,0) into published from private.coordinator c where c.singleton;
  select s.* into state from private.pve_role_selection s where s.gladiator_id=owner_row.id;
  if (input->>'expectedRevision')::bigint<>coalesce(state.revision,0) then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if state.effective_slot_index>effective then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  choice:=jsonb_build_object('roleId',selected_role);
  if selected_role is not null then
    select private.pve_role_level(p.xp) into role_level from private.pve_role_progress p
      where p.gladiator_id=owner_row.id and p.role_id=selected_role;
    if owner_row.level<3 or not private.pve_valid_role(jsonb_build_object('id',selected_role,
      'level',coalesce(role_level,1),'ability',input->'abilityId')) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    select p.preset into old_preset from private.pve_role_presets p
      where p.gladiator_id=owner_row.id and p.role_id=selected_role;
    selected_preset:=jsonb_build_object('abilityId',input->'abilityId','gearMode',input->'gearMode');
    if input->>'gearMode'='custom' then
      if private.pve_gear(owner_row.id,input->'equipment',owner_row.level::integer,private.active_rules_version()) is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
      selected_preset:=selected_preset||jsonb_build_object('stance',input->'stance','equipment',input->'equipment');
    elsif old_preset ? 'equipment' then
      selected_preset:=selected_preset||jsonb_build_object('stance',old_preset->'stance','equipment',old_preset->'equipment');
    end if;
    choice:=choice||selected_preset;
  end if;
  if choice=coalesce(state.choice,'{"roleId":null}'::jsonb) then return public.pve_roles_read(actor_id); end if;

  -- Two states suffice: another staged choice for the same slot overwrites that choice only.
  -- Moving to a later slot may replace the predecessor once its own slot was published.
  earlier_slot:=state.previous_slot_index; earlier_choice:=state.previous_choice;
  if state.effective_slot_index<effective then
    if earlier_slot>published then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
    earlier_slot:=state.effective_slot_index; earlier_choice:=state.choice;
  end if;
  revision:=coalesce(state.revision,0)+1;
  if revision>9007199254740991 then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if selected_role is not null then
    insert into private.pve_role_presets(gladiator_id,role_id,preset) values(owner_row.id,selected_role,selected_preset)
      on conflict(gladiator_id,role_id) do update set preset=excluded.preset;
  end if;
  insert into private.pve_role_selection(gladiator_id,revision,effective_slot_index,choice,previous_slot_index,previous_choice)
    values(owner_row.id,revision,effective,choice,earlier_slot,earlier_choice) on conflict(gladiator_id) do update
    set revision=excluded.revision,effective_slot_index=excluded.effective_slot_index,choice=excluded.choice,
      previous_slot_index=excluded.previous_slot_index,previous_choice=excluded.previous_choice;
  reply:=public.pve_roles_read(actor_id)||jsonb_build_object('receiptId',receipt);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,owner_row.id,input,sha256(convert_to(input::text,'UTF8')),reply);
  return reply;
end $$;

create or replace function private.pve_dungeon_simulation_input(run private.dungeon_runs, starts_ms bigint, rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('kind','dungeon','runId',(run).run_id,'slotIndex',(run).slot_index,'rulesVersion',rules,
    'dungeonId',(run).dungeon_id,'startsAtMs',starts_ms,
    'seats',(select coalesce(jsonb_agg(
      (entry.value-array['healthPotion','pve'])
      ||case when jsonb_typeof(frozen.snapshot->'healthPotion')='object'
        then jsonb_build_object('healthPotion',frozen.snapshot->'healthPotion') else '{}'::jsonb end
      ||case when b.pve_version is not null and jsonb_typeof(frozen.snapshot->'pve')='object'
        then jsonb_build_object('pve',frozen.snapshot->'pve') else '{}'::jsonb end order by entry.n),'[]'::jsonb)
      from jsonb_array_elements((run).assignment->'seats') with ordinality entry(value,n)
      left join private.activity_snapshots frozen on entry.value->>'kind'='human' and frozen.activity_id=(entry.value->>'activityId')::uuid))
    ||private.hard_mode_field((run).assignment->>'difficulty')
    ||case when (run).dungeon_mode='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when (run).assignment ? 'dungeonTargetingVersion'
      then jsonb_build_object('dungeonTargetingVersion',(run).assignment->'dungeonTargetingVersion') else '{}'::jsonb end
    ||case when b.pve_version is not null then jsonb_build_object('pveVersion',b.pve_version) else '{}'::jsonb end
  from (select 1) requested
  left join private.boundaries b on b.slot_index=(run).slot_index and b.rules_version=rules
$$;

revoke all on function private.pve_role_level(integer),private.pve_valid_role(jsonb),private.pve_choice_for_slot(uuid,bigint),
  private.pve_role_for_choice(uuid,jsonb),private.pve_gear(uuid,jsonb,integer,text),private.pve_snapshot(uuid,bigint,integer,jsonb,text),
  private.pve_dungeon_simulation_input(private.dungeon_runs,bigint,text),
  public.pve_roles_read(uuid),public.pve_roles_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

grant execute on function private.pve_role_level(integer),private.pve_valid_role(jsonb),private.pve_choice_for_slot(uuid,bigint),
  private.pve_role_for_choice(uuid,jsonb),private.pve_gear(uuid,jsonb,integer,text),private.pve_snapshot(uuid,bigint,integer,jsonb,text),
  private.pve_dungeon_simulation_input(private.dungeon_runs,bigint,text),
  public.pve_roles_read(uuid),public.pve_roles_command(uuid,uuid,jsonb) to service_role;

create or replace function private.pve_log_has_extension(value jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(value ? 'pveVersion',false)
    or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(value->'participants')='array'
      then value->'participants' else '[]'::jsonb end) p where p ?| array['pveRole','elements'])
    or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(value->'events')='array'
      then value->'events' else '[]'::jsonb end) e
      where e->>'kind'='ability' or e ?| array['pveAbility','elemental','protection'])
$$;

create or replace function private.safe_pve_log(value jsonb,frozen_roles jsonb,party boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.safe_pve_log(value,frozen_roles,party,false)
$$;

create or replace function private.pve_dungeon_roles(seats jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(seat->>'gladiatorId',seat->'pve'->'role'),'{}'::jsonb)
  from jsonb_array_elements(seats) seat where seat->>'kind'='human'
$$;

create or replace function private.pve_dungeon_roster_valid(log jsonb,seats jsonb,previous_log jsonb,fight integer,mode text) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare p jsonb; s jsonb; previous jsonb; seat_number integer; party_position integer:=0; remaining numeric;
  previous_seat integer:=-1; enemies_started boolean:=false;
  recovery double precision:=case when mode='challenge' then .175 else .20 end;
begin
  for p in select * from jsonb_array_elements(log->'participants') loop
    if p->>'side'='1' then
      if p->'gladiatorId' is distinct from 'null'::jsonb or p->>'role' is distinct from (case when fight=4 then 'major' else 'monster' end)
        or p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
      enemies_started:=true;
      continue;
    end if;
    if enemies_started or not private.safe_integer(p->'seat') or (p->>'seat')::numeric not between 0 and 2 then return false; end if;
    seat_number:=(p->>'seat')::integer; s:=seats->seat_number;
    if seat_number<=previous_seat or p->'seat' is distinct from s->'seat'
      or p->>'role' is distinct from (case s->>'kind' when 'human' then 'gladiator' else s->>'kind' end)
      or (s->>'kind' in ('human','bot') and (p->'gladiatorId' is distinct from s->'gladiatorId'
        or p->'id' is distinct from s->'gladiatorId' or p->'name' is distinct from s->'name'))
      or (s->>'kind'='hireling' and (p->>'id' is distinct from 'hired:'||seat_number or p->'gladiatorId' is distinct from 'null'::jsonb)) then
      return false;
    end if;
    if previous_log is null then
      if seat_number<>party_position or p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
    else
      select prior.val,(previous_log->'finalHp'->>(prior.n::integer-1))::numeric into previous,remaining
        from jsonb_array_elements(previous_log->'participants') with ordinality prior(val,n)
        where prior.val->>'side'='0' and prior.val->'id'=p->'id' and (previous_log->'finalHp'->>(prior.n::integer-1))::numeric>0;
      if not found or (previous-array['initialHealth']) is distinct from (p-array['initialHealth']) then return false; end if;
      if (p->>'initialHealth')::numeric<>least((p->>'maxHealth')::numeric,remaining+floor((p->>'maxHealth')::double precision*recovery)::numeric)
        then return false; end if;
    end if;
    previous_seat:=seat_number; party_position:=party_position+1;
  end loop;
  if previous_log is null then return party_position=jsonb_array_length(seats); end if;
  return party_position=(select count(*) from jsonb_array_elements(previous_log->'participants') with ordinality prior(val,n)
    where prior.val->>'side'='0' and (previous_log->'finalHp'->>(prior.n::integer-1))::numeric>0);
end $$;

create or replace function private.pve_expedition_plan_valid(value jsonb,activity public.activities,recipe jsonb,rules text) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare encounters jsonb:=value->'encounters'; stages jsonb:=value->'stages'; encounter jsonb; stage jsonb; bridge jsonb;
  log jsonb; p jsonb; previous jsonb; frozen_roles jsonb; won boolean;
  encounter_count integer; index integer:=0; expected_ms bigint; duration numeric; drinks integer:=0;
  deep boolean:=activity.resolved_kind='deep'; fallen boolean;
  interval_ms bigint:=case when deep then 960000 else 1200000 end;
  expected_fights integer:=case when deep then 4 else 3 end;
  recovery double precision:=case when deep then .15 else .20 end;
begin
  if recipe->'pve'->>'version' is distinct from 'pve-v1' or not (recipe->'pve' ? 'role')
    or coalesce(rules,'') not in ('v3','v4') then return false; end if;
  frozen_roles:=jsonb_build_object(activity.gladiator_id::text,recipe->'pve'->'role');
  encounter_count:=jsonb_array_length(encounters);
  if jsonb_array_length(stages)<>2*encounter_count+2 then return false; end if;
  stage:=stages->0;
  if stage->>'id' is distinct from activity.id::text||':0' or stage->>'kind' is distinct from 'depart'
    or stage->'revealedAtMs' is distinct from to_jsonb(activity.starts_at_ms)
    or stage->'endsAtMs' is distinct from to_jsonb(activity.starts_at_ms+interval_ms) or stage ? 'battleLog' then return false; end if;
  for encounter in select * from jsonb_array_elements(encounters) loop
    index:=index+1; expected_ms:=activity.starts_at_ms+index*interval_ms;
    stage:=stages->(2*index-1); bridge:=stages->(2*index);
    if encounter->'index' is distinct from to_jsonb(index) or encounter->'dependsOn' is distinct from
      (case when index=1 then 'null'::jsonb else to_jsonb(index-1) end)
      or encounter->'revealOffsetMs' is distinct from to_jsonb(index*interval_ms)
      or jsonb_typeof(encounter->'success') is distinct from 'boolean'
      or stage->'battleLog' is distinct from encounter->'battleLog'
      or stage->>'kind' is distinct from 'encounter' or stage->>'id' is distinct from activity.id::text||':'||(2*index-1)
      or stage->'revealedAtMs' is distinct from to_jsonb(expected_ms) then return false; end if;
    log:=private.safe_pve_log(encounter->'battleLog',frozen_roles,false);
    p:=log->'participants'->0; duration:=(log->>'durationMs')::numeric;
    won:=log->>'winnerId'=activity.gladiator_id::text;
    fallen:=deep and log->'finalHp'->0='0'::jsonb;
    if log->>'battleId' is distinct from activity.id::text||':encounter:'||index or log->>'rulesVersion' is distinct from rules
      or p->>'id' is distinct from activity.gladiator_id::text
      or coalesce(log->'participants'->1->>'id','') !~ ('^creature:[a-z][a-z0-9-]*:'||index||'$')
      or log->'participants'->1->'gladiatorId' is distinct from 'null'::jsonb
      or log->'participants'->1->'initialHealth' is distinct from log->'participants'->1->'maxHealth'
      or encounter->'playerStartingHp' is distinct from p->'initialHealth'
      or (index<encounter_count and (not won or fallen)) or encounter->'success' is distinct from to_jsonb(won)
      or (index=encounter_count and (value->'success' is distinct from to_jsonb(won and index=expected_fights)
        or (won and not fallen and index<>expected_fights)))
      or stage->'endsAtMs' is distinct from to_jsonb(expected_ms+duration) then return false; end if;
    if previous is null then
      if p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
    elsif (p-'initialHealth') is distinct from ((previous->'participants'->0)-'initialHealth')
      or (p->>'initialHealth')::numeric<>least((p->>'maxHealth')::numeric,
        (previous->'finalHp'->>0)::numeric+floor((p->>'maxHealth')::double precision*recovery)::numeric) then return false; end if;
    if bridge->>'id' is distinct from activity.id::text||':'||(2*index)
      or bridge->>'kind' is distinct from (case when won and index=expected_fights then 'travel'
        when not won or fallen then 'return' else 'exploration' end)
      or bridge->'revealedAtMs' is distinct from stage->'endsAtMs' or bridge ? 'battleLog'
      or bridge->'endsAtMs' is distinct from to_jsonb((case when won and not fallen and index<expected_fights then expected_ms+interval_ms else activity.ends_at_ms end))
      then return false; end if;
    if exists(select 1 from jsonb_array_elements(log->'events') e where e->>'kind'='potion'
      and e->'belowPercent' is distinct from recipe->'healthPotion'->'belowPercent') then return false; end if;
    drinks:=drinks+(select count(*) from jsonb_array_elements(log->'events') e where e->>'kind'='potion');
    previous:=log;
  end loop;
  if drinks>coalesce((recipe->'healthPotion'->>'count')::integer,0) then return false; end if;
  stage:=stages->(2*encounter_count+1);
  return stage->>'id' is not distinct from activity.id::text||':'||(2*encounter_count+1)
    and stage->>'kind' is not distinct from 'return' and stage->'revealedAtMs' is not distinct from to_jsonb(activity.ends_at_ms)
    and stage->'endsAtMs' is not distinct from to_jsonb(activity.ends_at_ms) and not (stage ? 'battleLog');
exception when data_exception then return false;
end $$;

create or replace function private.pve_award_role_xp(activity public.activities) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare entry private.activity_snapshots%rowtype; recipe jsonb; role jsonb; role_key text; entry_level numeric;
  plan jsonb; wins jsonb; destination text; minimum_level integer; maximum_level integer;
  earned integer; previous integer; credited integer; next_level integer;
begin
  select * into entry from private.activity_snapshots s where s.activity_id=activity.id;
  if not found or entry.rules_version not in ('v3','v4') or entry.snapshot ? 'botDirective'
    or entry.snapshot->>'gladiatorId' is distinct from activity.gladiator_id::text
    or entry.snapshot->>'activityId' is distinct from activity.id::text
    or entry.snapshot->'choice'->>'kind' is distinct from activity.resolved_kind
    or not private.safe_integer(entry.snapshot->'starting'->'level',3) then return null; end if;
  recipe:=entry.snapshot->'pve'; role:=recipe->'role'; role_key:=role->>'id';
  if recipe->>'version' is distinct from 'pve-v1' or not coalesce(private.pve_valid_role(role),false) then return null; end if;
  entry_level:=(entry.snapshot->'starting'->>'level')::numeric;

  if activity.resolved_kind in ('expedition','deep') then
    if activity.resolved_kind='deep' then
      if entry.rules_version<>'v4' or entry.snapshot->'choice'->'depth' not in ('15','20','25','30') then return null; end if;
      minimum_level:=(entry.snapshot->'choice'->>'depth')::integer;
      destination:='deep-'||minimum_level;
    else
      destination:=entry.snapshot->'choice'->>'expeditionId';
      minimum_level:=private.pve30_expedition_level(destination,entry.rules_version);
    end if;
    select p.plan into plan from private.expedition_plans p where p.activity_id=activity.id;
    if destination is null or minimum_level is null or entry_level<minimum_level
      or plan->>'activityId' is distinct from activity.id::text or plan->>'rulesVersion' is distinct from entry.rules_version
      or plan->>'expeditionId' is distinct from destination then return null; end if;
    if (destination='woodland' and entry_level>8) or (destination='outpost' and entry_level>12) then
      return jsonb_build_object('tooEasy',true);
    end if;
    select count(*) into earned from jsonb_array_elements(plan->'stages') s
      where s->>'kind'='encounter' and s->'battleLog'->>'pveVersion'='pve-v1'
        and s->'battleLog'->>'winnerId'=activity.gladiator_id::text;
  elsif activity.resolved_kind='dungeon' then
    select d.plan,r.dungeon_id into plan,destination
      from private.dungeon_run_members m join private.dungeon_results d on d.run_id=m.run_id
      join private.dungeon_runs r on r.run_id=m.run_id join private.jobs j on j.id=d.simulation_job_id
      where m.activity_id=activity.id and r.slot_index=activity.slot_index and j.input->>'pveVersion'='pve-v1';
    if not found or plan->>'rulesVersion' is distinct from entry.rules_version
      or destination is distinct from entry.snapshot->'choice'->>'dungeonId' then return null; end if;
    minimum_level:=private.pve30_dungeon_level(destination,entry.rules_version);
    if minimum_level is null or entry_level<minimum_level then return null; end if;
    maximum_level:=case destination when 'wolf-den' then 8 when 'raider-stronghold' then 12
      when 'siltgate-cistern' then 21 when 'ashvault-foundry' then 26 when 'skychain-bastion' then 30 end;
    if entry_level>maximum_level then return jsonb_build_object('tooEasy',true); end if;
    select o->'won' into wins from jsonb_array_elements(plan->'outcomes') o where o->>'activityId'=activity.id::text
      and o->>'gladiatorId'=activity.gladiator_id::text;
    select coalesce(sum(case when w='4'::jsonb then 4 else 2 end),0) into earned from jsonb_array_elements(wins) w;
  end if;
  if coalesce(earned,0)=0 then return null; end if;

  select progress.xp into previous from private.pve_role_progress progress
    where progress.gladiator_id=activity.gladiator_id and progress.role_id=role_key for update;
  previous:=coalesce(previous,0); credited:=least(10,earned,100-previous);
  if credited<=0 then return null; end if;
  insert into private.pve_role_progress(gladiator_id,role_id,xp) values(activity.gladiator_id,role_key,previous+credited)
    on conflict(gladiator_id,role_id) do update set xp=excluded.xp;
  next_level:=private.pve_role_level(previous+credited);
  return jsonb_build_object('roleId',role_key,'amount',credited,'level',next_level,
    'leveledUp',next_level>private.pve_role_level(previous));
end $$;

revoke all on function private.pve_log_has_extension(jsonb),private.safe_pve_log(jsonb,jsonb,boolean),private.pve_dungeon_roles(jsonb),
  private.pve_dungeon_roster_valid(jsonb,jsonb,jsonb,integer,text),private.pve_expedition_plan_valid(jsonb,public.activities,jsonb,text),
  private.pve_award_role_xp(public.activities) from public,anon,authenticated;

grant execute on function private.pve_log_has_extension(jsonb),private.safe_pve_log(jsonb,jsonb,boolean),private.pve_dungeon_roles(jsonb),
  private.pve_dungeon_roster_valid(jsonb,jsonb,jsonb,integer,text),private.pve_expedition_plan_valid(jsonb,public.activities,jsonb,text),
  private.pve_award_role_xp(public.activities) to service_role;

-- supabase/sql/48-rotations.sql
alter table private.coordinator add column if not exists rotations_from_slot bigint;
alter table private.coordinator drop constraint if exists coordinator_rotations_from_slot_check,
  add constraint coordinator_rotations_from_slot_check check (rotations_from_slot between 3 and 1876499843 and rotations_from_slot%3=0);

alter table private.coordinator add column if not exists rotations_off_from_slot bigint;
alter table private.coordinator drop constraint if exists coordinator_check,
  add constraint coordinator_check check (rotations_off_from_slot is null or (rotations_off_from_slot between 3 and 1876499843 and rotations_off_from_slot%3=0
    and rotations_from_slot is not null and rotations_off_from_slot>rotations_from_slot));

alter table private.boundaries add column if not exists rotations_enabled boolean not null default false;
alter table private.boundaries drop constraint if exists boundaries_check2,
  add constraint boundaries_check2 check (not rotations_enabled or rules_version='v4');

alter table public.schedules add column if not exists rotation_version bigint not null default 0;
alter table public.schedules drop constraint if exists schedules_rotation_version_check,
  add constraint schedules_rotation_version_check check (rotation_version between 0 and 9007199254740991);

alter table public.activities add column if not exists rest_reason text;

alter table public.activities drop constraint if exists activities_rest_reason_check,
  add constraint activities_rest_reason_check check (rest_reason is null or
    (rest_reason in ('level','disabled','lockout','hard-locked') and resolved_kind is not distinct from 'rest'));

alter table private.activity_snapshots add column if not exists plan_origin jsonb;
alter table private.activity_snapshots drop constraint if exists activity_snapshots_plan_origin_check,
  add constraint activity_snapshots_plan_origin_check check (plan_origin is null or jsonb_typeof(plan_origin)='object');

create table if not exists private.schedule_rotations (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  version bigint not null constraint schedule_rotations_version_check check (version between 1 and 9007199254740991),
  active_days jsonb,
  active_anchor bigint,
  active_version bigint,
  pending_days jsonb,
  pending_anchor bigint,
  pending_effective_slot bigint,
  pending_version bigint,
  saved_days jsonb,
  changes_day bigint not null constraint schedule_rotations_changes_day_check check (changes_day between 0 and 625499947),
  changes_used smallint not null constraint schedule_rotations_changes_used_check check (changes_used between 1 and 20),
  constraint schedule_rotations_check check (case when active_days is null then active_anchor is null and active_version is null
    else jsonb_typeof(active_days)='array' and active_anchor is not null and active_anchor between 1 and 625499947
      and active_version is not null and active_version between 1 and version end),
  constraint schedule_rotations_check1 check (case when pending_effective_slot is null then pending_days is null and pending_anchor is null and pending_version is null
    else pending_effective_slot between 3 and 1876499843 and pending_effective_slot%3=0
      and pending_version is not null and pending_version between 1 and version
      and (case when pending_days is null then pending_anchor is null
        else jsonb_typeof(pending_days)='array' and pending_anchor is not null and pending_anchor between 1 and pending_effective_slot/3 end) end),
  constraint schedule_rotations_saved_days_check check (saved_days is null or jsonb_typeof(saved_days)='array')
);

create table if not exists private.schedule_day_overrides (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  game_day_index bigint not null constraint schedule_day_overrides_game_day_index_check check (game_day_index between 0 and 625499947),
  -- Each present phase contains its normalized choice and the version of that exact change.
  pins jsonb not null constraint schedule_day_overrides_pins_check check (jsonb_typeof(pins)='object' and pins<>'{}'::jsonb
    and (pins-array['morning','afternoon','evening'])='{}'::jsonb),
  primary key (gladiator_id,game_day_index)
);

create index if not exists schedule_day_overrides_expiry_idx on private.schedule_day_overrides(game_day_index,gladiator_id);

alter table private.schedule_rotations enable row level security;

alter table private.schedule_day_overrides enable row level security;

revoke all on private.schedule_rotations,private.schedule_day_overrides from public,anon,authenticated,service_role;

grant select,insert,update on private.schedule_rotations to service_role;

grant select,insert,update,delete on private.schedule_day_overrides to service_role;

drop policy if exists backend_only on private.schedule_rotations;

create policy backend_only on private.schedule_rotations to service_role using (true) with check (true);

drop policy if exists backend_only on private.schedule_day_overrides;

create policy backend_only on private.schedule_day_overrides to service_role using (true) with check (true);

create or replace function private.rotation_choice_reason(choice jsonb,phase text,rules text,at_level bigint) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare kind text:=choice->>'kind'; required_level integer;
begin
  if jsonb_typeof(choice) is distinct from 'object' or kind is null then return 'disabled'; end if;
  case kind
    when 'training','rest','arena' then
      if choice-'kind'<>'{}'::jsonb or (kind='arena' and phase<>'evening') then return 'disabled'; end if;
    when 'expedition' then
      if jsonb_typeof(choice->'expeditionId') is distinct from 'string'
        or choice-array['kind','expeditionId']<>'{}'::jsonb then return 'disabled'; end if;
      required_level:=private.pve30_expedition_level(choice->>'expeditionId',rules);
      if required_level is null then return 'disabled'; end if;
    when 'dungeon' then
      if phase<>'afternoon' or rules not in ('v2','v3','v4')
        or jsonb_typeof(choice->'dungeonId') is distinct from 'string'
        or choice-array['kind','dungeonId','dungeonMode','difficulty']<>'{}'::jsonb
        or (choice ? 'difficulty' and (rules<>'v4' or choice->'difficulty' is distinct from '"hard"'::jsonb)) then return 'disabled'; end if;
      required_level:=private.pve30_dungeon_level(choice->>'dungeonId',rules);
      if required_level is null or (choice ? 'dungeonMode' and (rules<>'v4'
        or not coalesce((choice->'dungeonMode') in ('"standard"'::jsonb,'"challenge"'::jsonb),false)
        or (choice->>'dungeonMode'='challenge' and required_level<17))) then return 'disabled'; end if;
    when 'deep' then
      if phase<>'afternoon' or rules<>'v4' or choice-array['kind','depth','difficulty']<>'{}'::jsonb
        or (choice ? 'difficulty' and choice->'difficulty' is distinct from '"hard"'::jsonb)
        or not coalesce((choice->'depth') in ('15'::jsonb,'20'::jsonb,'25'::jsonb,'30'::jsonb),false) then return 'disabled'; end if;
      required_level:=(choice->>'depth')::integer;
    else return 'disabled';
  end case;
  return case when at_level<required_level then 'level' end;
end $$;

create or replace function private.rotation_entry_reason(choice jsonb,phase text,rules text,at_level bigint,booking_id uuid) returns text
language plpgsql stable security invoker set search_path='' as $$
declare reason text:=private.rotation_choice_reason(choice,phase,rules,at_level);
begin
  if reason is not null or choice->>'kind' is distinct from 'deep' then return reason; end if;
  if not exists(select 1 from private.deep_bookings b where b.id=booking_id and b.status='planned'
    and not exists(select 1 from private.deep_attempts a where a.owner_id=b.owner_id and a.week_start_ms=b.week_start_ms))
    then return 'lockout'; end if;
  return null;
end $$;

create or replace function private.rotation_plan_for_slot(plan private.schedule_rotations,target bigint)
returns table(day_plan jsonb,rotation_day integer,version bigint)
language sql immutable security invoker set search_path='' as $$
  with selected as (
    select case when target>=(plan).pending_effective_slot then (plan).pending_days else (plan).active_days end as days,
      case when target>=(plan).pending_effective_slot then (plan).pending_anchor else (plan).active_anchor end as anchor,
      case when target>=(plan).pending_effective_slot then (plan).pending_version else (plan).active_version end as rev
  ), ordinal as (select days,rev,((target/3-anchor)%3)::integer as n from selected where target/3>=anchor)
  select days->n,n+1,rev from ordinal
$$;

create or replace function private.resolve_schedule_slot(gid uuid,owner uuid,target bigint,rules text,use_rotations boolean)
returns table(schedule_version bigint,choice jsonb,base_choice jsonb,day_choice jsonb,source text,source_revision bigint,
  rotation_day integer,party_id uuid,party_leader boolean,deep_booking_id uuid,deep_week_start bigint)
language plpgsql stable security invoker set search_path='' as $$
declare part text:=private.slot_phase(target); plan private.schedule_rotations%rowtype;
  template record; pinned jsonb; booked private.deep_bookings%rowtype; party record; booked_raid record;
begin
  select r.version,r.choice into schedule_version,choice from public.schedule_revisions r
    where r.gladiator_id=gid and r.phase=part and r.effective_slot_index<=target
    order by r.effective_slot_index desc,r.version desc limit 1;
  source:='daily'; source_revision:=schedule_version;
  if use_rotations then
    select p.* into plan from private.schedule_rotations p where p.gladiator_id=gid;
    select t.* into template from private.rotation_plan_for_slot(plan,target) t;
    if found then
      rotation_day:=template.rotation_day; choice:=template.day_plan->part;
      source:='rotation'; source_revision:=template.version;
    end if;
    select o.pins->part into pinned from private.schedule_day_overrides o where o.gladiator_id=gid and o.game_day_index=target/3;
  end if;
  base_choice:=choice;
  if pinned is not null then
    day_choice:=pinned->'choice'; choice:=day_choice; source:='override'; source_revision:=(pinned->>'version')::bigint;
  end if;

  -- A started evening is durable, even if new raid admissions are closed. The private date pin and
  -- rotation remain intact beneath the reservation. A forecast can also show an evening still held
  -- by a planned afternoon. An opened evening boundary requires an actual started afternoon.
  if part='evening' then
    select rr.content,rr.mode,coalesce(dp.version,rb.version) as version into booked_raid
      from private.raid_run_members rm join private.raid_runs rr on rr.id=rm.run_id
      join private.raid_bookings rb on rb.id=rr.booking_id left join private.dungeon_parties dp on dp.id=rb.party_id
      where rm.gladiator_id=gid and rr.start_slot_index=target-1 and rr.content='ironwake-redoubt';
    if found then
      choice:=jsonb_build_object('kind','raid','content',booked_raid.content,'mode',booked_raid.mode,'segment',2);
      source:='raid'; source_revision:=booked_raid.version;
      return next;
      return;
    end if;
  end if;
  if rules='v4' and part in ('afternoon','evening') then
    select rb.content,rb.mode,coalesce(dp.version,rb.version) as version into booked_raid
      from private.raid_slot_claims rc join private.raid_bookings rb on rb.id=rc.booking_id
      left join private.boundaries departure on departure.slot_index=rb.slot_index
      left join private.dungeon_parties dp on dp.id=rb.party_id
      where rc.gladiator_id=gid and rc.slot_index=target and rb.status='planned' and rb.created_at_ms<rb.slot_index*4800000
        and (part='afternoon' or not exists(select 1 from private.boundaries opened where opened.slot_index=target))
        and (case when departure.slot_index is not null then departure.raid_recipe_version=1
          else private.raid_admission_enabled(rb.slot_index) end);
    if found then
      choice:=jsonb_build_object('kind','raid','content',booked_raid.content,'mode',booked_raid.mode,
        'segment',case when part='afternoon' then 1 else 2 end);
      source:='raid'; source_revision:=booked_raid.version;
      return next;
      return;
    end if;
  end if;
  if part='afternoon' and private.rules_at_least_v2(rules) then
    select p.id,p.leader_gladiator_id=gid as is_leader,p.dungeon_id,p.dungeon_mode,p.version,p.difficulty into party
      from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.slot_index=target and m.gladiator_id=gid and m.owner_id=owner
        and m.status='accepted' and m.accepted_at_ms<target*4800000 and p.status='open'
        and private.raid_level(p.dungeon_id) is null;
    if found then
      party_id:=party.id; party_leader:=party.is_leader; source:='party'; source_revision:=party.version;
      choice:=jsonb_build_object('kind','dungeon','dungeonId',party.dungeon_id)
        ||case when rules='v4' then jsonb_build_object('dungeonMode',party.dungeon_mode) else '{}'::jsonb end
        ||private.hard_mode_field(party.difficulty);
    elsif rules='v4' then
      select d.* into booked from private.deep_bookings d where d.owner_id=owner and d.gladiator_id=gid
        and d.slot_index=target and d.status='planned' and d.created_at_ms<target*4800000;
      if found then
        deep_booking_id:=booked.id; deep_week_start:=booked.week_start_ms; source:='deep'; source_revision:=booked.version;
        choice:=jsonb_build_object('kind','deep','depth',booked.depth)||private.hard_mode_field(booked.difficulty);
      end if;
    end if;
  end if;
  return next;
end $$;

create or replace function private.rotation_calendar_value(actor uuid,now_ms bigint) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare g public.gladiators%rowtype; c private.coordinator%rowtype; plan private.schedule_rotations%rowtype;
  v_activity public.activities%rowtype; origin jsonb; historical_party boolean; rules text; v_available boolean; effective boolean;
  now_slot bigint:=now_ms/4800000; today bigint:=now_slot/3; next_morning bigint:=(today+1)*3;
  v_day bigint; v_slot bigint; part text; pattern record; resolved record; slot_status text;
  days jsonb:='[]'::jsonb; slots jsonb; slot_value jsonb; active jsonb; pending jsonb;
begin
  select a.* into g from public.gladiators a where a.owner_id=actor
    and not exists(select 1 from private.bots b where b.gladiator_id=a.id);
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select s.* into c from private.coordinator s where s.singleton;
  select p.* into plan from private.schedule_rotations p where p.gladiator_id=g.id;
  rules:=private.active_rules_version();
  v_available:=coalesce(rules='v4' and c.rotations_from_slot<=next_morning and now_slot<coalesce(c.rotations_off_from_slot,1876499844),false);
  active:=case when not v_available then null when plan.pending_effective_slot<=now_slot then plan.pending_days else plan.active_days end;
  pending:=case when v_available and plan.pending_effective_slot>now_slot
    and plan.pending_effective_slot<coalesce(c.rotations_off_from_slot,1876499844)
    then jsonb_build_object('effectiveSlot',plan.pending_effective_slot,'days',plan.pending_days) end;
  for v_day in select generate_series(today,today+3) loop
    slots:='[]'::jsonb;
    effective:=coalesce(rules='v4' and c.rotations_from_slot<=v_day*3 and v_day*3<coalesce(c.rotations_off_from_slot,1876499844),false);
    select p.* into pattern from private.rotation_plan_for_slot(plan,case when effective then v_day*3 end) p;
    for v_slot in select generate_series(v_day*3,v_day*3+2) loop
      part:=private.slot_phase(v_slot);
      if v_slot>now_slot then
        select r.* into resolved from private.resolve_schedule_slot(g.id,actor,v_slot,rules,effective) r;
        slot_value:=jsonb_build_object('slotIndex',v_slot,'phase',part,'choice',resolved.choice,
          'baseChoice',resolved.base_choice,'dayChoice',resolved.day_choice,'source',resolved.source,'status','future',
          'editable',v_available and effective and c.rotations_off_from_slot is null and g.level>=5 and resolved.source not in ('party','deep','raid'),
          'restReason',case when resolved.choice->>'difficulty'='hard' and not private.hard_mode_available(g.id,
            coalesce(resolved.choice->>'dungeonId',resolved.choice->>'depth'),v_slot,rules) then 'hard-locked'
            when resolved.choice is not null and resolved.source<>'raid' then private.rotation_entry_reason(resolved.choice,part,rules,g.level,resolved.deep_booking_id) end);
      else
        select a.* into v_activity from public.activities a where a.gladiator_id=g.id and a.slot_index=v_slot;
        select s.plan_origin,s.snapshot ? 'dungeonPartyId' into origin,historical_party
          from private.activity_snapshots s where s.activity_id=v_activity.id;
        slot_status:=case when v_activity.status='preparing' or g.processed_slot_index<v_slot then 'processing'
          when v_slot=now_slot then 'running' else 'ended' end;
        slot_value:=jsonb_build_object('slotIndex',v_slot,'phase',part,'choice',v_activity.requested,
          'baseChoice',case when origin is not null then origin->'baseChoice'
            when coalesce(v_activity.requested->>'kind','') not in ('deep','raid') and not coalesce(historical_party,false) then v_activity.requested end,
          'dayChoice',origin->'dayChoice','source',coalesce(origin->>'source',case when v_activity.requested->>'kind' in ('deep','raid') then v_activity.requested->>'kind'
            when historical_party then 'party' else 'daily' end),'status',slot_status,
          'restReason',v_activity.rest_reason,'resolvedKind',v_activity.resolved_kind);
      end if;
      slots:=slots||jsonb_build_array(slot_value);
    end loop;
    days:=days||jsonb_build_array(jsonb_build_object('dayIndex',v_day,'rotationDay',pattern.rotation_day,'slots',slots));
  end loop;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('available',v_available,'unlocked',g.level>=5,
    'version',coalesce(plan.version,0),'dayIndex',today,'nextMorningSlot',next_morning,'active',active,
    'pending',pending,'saved',plan.saved_days,'days',days));
end $$;

create or replace function public.schedule_rotations_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz; oldest timestamptz; attempts integer;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,1));
  at_time:=clock_timestamp();
  delete from private.command_attempts a where a.actor_id=schedule_rotations_read.actor_id and a.attempted_at<=at_time-interval '1 minute';
  select count(*),min(a.attempted_at) into attempts,oldest from private.command_attempts a
    where a.actor_id=schedule_rotations_read.actor_id and not a.is_creation;
  if attempts>=60 then return jsonb_build_object('ok',false,'code','rate-limited',
    'retryAfterMs',greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-at_time))*1000)::integer)); end if;
  insert into private.command_attempts(actor_id,is_creation,attempted_at) values(actor_id,false,at_time);
  return private.rotation_calendar_value(actor_id,private.planning_now_ms());
end $$;

create or replace function public.rotation_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare kind text:=input->>'kind'; intent text:=input->>'intent'; keys text[]; part text;
  g public.gladiators%rowtype; c private.coordinator%rowtype; plan private.schedule_rotations%rowtype;
  prior public.operation_receipts%rowtype; request_hash bytea; receipt uuid:=gen_random_uuid(); reply jsonb;
  wanted bigint; now_slot bigint; today bigint; next_morning bigint; revised bigint;
  date_pins jsonb; choice jsonb; proposed jsonb; normalized jsonb:='[]'::jsonb; one_day jsonb; previous_template jsonb;
  selected_source text; existing_pin jsonb; unchanged boolean:=false;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' or input->>'operationId' is distinct from operation_id::text
    then return jsonb_build_object('ok',false,'code','invalid'); end if;

  -- A committed reply remains valid after a cutoff, rules switch, or another edit.
  request_hash:=sha256(convert_to(input::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=rotation_command.operation_id;
  if found then
    if prior.request_digest is distinct from request_hash then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  keys:=case kind
    when 'save-rotation' then array['kind','operationId','expectedVersion','effectiveSlot','days']
    when 'set-rotation-enabled' then array['kind','operationId','expectedVersion','effectiveSlot','intent']
    when 'set-day-override' then array['kind','operationId','expectedVersion','slotIndex','choice'] end;
  if keys is null or not input ?& keys or input-keys<>'{}'::jsonb
    or not private.safe_integer(input->'expectedVersion') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='set-day-override' then
    if not private.safe_integer(input->'slotIndex',1) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    wanted:=(input->>'slotIndex')::numeric::bigint;
  else
    if not private.safe_integer(input->'effectiveSlot',1) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    wanted:=(input->>'effectiveSlot')::numeric::bigint;
    if wanted%3<>0 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  end if;
  if wanted>1876499843 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='set-rotation-enabled' and not coalesce(intent in ('pause','keep','restart','cancel-start'),false)
    then return jsonb_build_object('ok',false,'code','invalid'); end if;

  perform pg_advisory_xact_lock_shared(1600001,1);
  if kind='set-day-override' and wanted%3 in (1,2) then perform private.lock_dungeon_party_slot(wanted); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=rotation_command.operation_id;
  if found then
    if prior.request_digest is distinct from request_hash then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  select a.* into g from public.gladiators a where a.owner_id=actor_id
    and not exists(select 1 from private.bots b where b.gladiator_id=a.id) for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_slot:=private.planning_now_ms()/4800000; today:=now_slot/3; next_morning:=(today+1)*3;
  if g.processed_slot_index<now_slot then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select s.* into c from private.coordinator s where s.singleton;
  if private.active_rules_version() is distinct from 'v4' or c.rotations_from_slot is null
    or c.rotations_from_slot>next_morning or wanted<c.rotations_from_slot or c.rotations_off_from_slot is not null
    then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if g.level<5 then return jsonb_build_object('ok',false,'code','level-required'); end if;
  select p.* into plan from private.schedule_rotations p where p.gladiator_id=g.id;
  if (input->>'expectedVersion')::numeric::bigint<>coalesce(plan.version,0)
    or wanted<=now_slot or (kind<>'set-day-override' and wanted<>next_morning) then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if wanted/3>today+3 then return jsonb_build_object('ok',false,'code','invalid'); end if;

  if plan.pending_effective_slot<=now_slot then
    if coalesce(c.published_slot,0)<plan.pending_effective_slot then
      return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
    end if;
    plan.active_days:=plan.pending_days;
    plan.active_anchor:=plan.pending_anchor;
    plan.active_version:=case when plan.pending_days is not null then plan.pending_version end;
    plan.pending_days:=null; plan.pending_anchor:=null; plan.pending_effective_slot:=null; plan.pending_version:=null;
  end if;
  revised:=coalesce(plan.version,0)+1;
  if kind='save-rotation' then
    proposed:=input->'days';
    if jsonb_typeof(proposed) is distinct from 'array' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if jsonb_array_length(proposed)<>3 then return jsonb_build_object('ok',false,'code','invalid'); end if;
    previous_template:=coalesce(plan.pending_days,plan.active_days,plan.saved_days);
    for day_number in 0..2 loop
      one_day:=proposed->day_number;
      if jsonb_typeof(one_day) is distinct from 'object' or not one_day ?& array['morning','afternoon','evening']
        or (one_day-array['morning','afternoon','evening'])<>'{}'::jsonb
        then return jsonb_build_object('ok',false,'code','invalid'); end if;
      foreach part in array array['morning','afternoon','evening'] loop
        choice:=one_day->part;
        if choice->>'kind'='dungeon' and choice->>'dungeonMode'='standard' then
          choice:=choice-'dungeonMode'; one_day:=jsonb_set(one_day,array[part],choice);
        end if;
        if choice->>'kind'='deep' or private.rotation_choice_reason(choice,part,'v4',30) is not null
          then return jsonb_build_object('ok',false,'code','invalid'); end if;
        if choice ? 'difficulty' and not private.hard_mode_unlocked(g.id,choice->>'dungeonId') then
          return jsonb_build_object('ok',false,'code','unavailable'); end if;
        if private.rotation_choice_reason(choice,part,'v4',g.level)='level' and choice is distinct from (previous_template->day_number->part)
          then return jsonb_build_object('ok',false,'code','level-required'); end if;
      end loop;
      normalized:=normalized||jsonb_build_array(one_day);
    end loop;
    unchanged:=normalized=coalesce(plan.pending_days,case when plan.pending_effective_slot is null then plan.active_days end,'null'::jsonb);
    if not unchanged then
      plan.pending_days:=normalized; plan.saved_days:=normalized;
      plan.pending_anchor:=coalesce(plan.active_anchor,plan.pending_anchor,wanted/3);
      plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
    end if;
  elsif kind='set-rotation-enabled' then
    case intent
      when 'pause' then
        if plan.active_days is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        unchanged:=plan.pending_effective_slot is not null and plan.pending_days is null;
        if not unchanged then
          plan.pending_days:=null; plan.pending_anchor:=null;
          plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
        end if;
      when 'restart' then
        if plan.active_days is not null or plan.saved_days is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        unchanged:=plan.pending_effective_slot is not null;
        if not unchanged then
          plan.pending_days:=plan.saved_days; plan.pending_anchor:=wanted/3;
          plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
        end if;
      when 'keep','cancel-start' then
        if (intent='keep' and (plan.active_days is null or plan.pending_days is not null))
          or (intent='cancel-start' and (plan.active_days is not null or plan.pending_days is null))
          or plan.pending_effective_slot is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        plan.pending_days:=null; plan.pending_anchor:=null; plan.pending_effective_slot:=null; plan.pending_version:=null;
    end case;
  else
    part:=private.slot_phase(wanted);
    choice:=nullif(input->'choice','null'::jsonb);
    if choice is not null then
      if choice->>'kind'='dungeon' and choice->>'dungeonMode'='standard' then choice:=choice-'dungeonMode'; end if;
      if choice->>'kind'='deep' or private.rotation_choice_reason(choice,part,'v4',30) is not null
        then return jsonb_build_object('ok',false,'code','invalid'); end if;
    end if;
    select r.source into selected_source from private.resolve_schedule_slot(g.id,actor_id,wanted,'v4',true) r;
    if selected_source in ('party','deep','raid') then return jsonb_build_object('ok',false,'code','conflict'); end if;
    select o.pins into date_pins from private.schedule_day_overrides o where o.gladiator_id=g.id and o.game_day_index=wanted/3;
    existing_pin:=date_pins->part->'choice';
    unchanged:=choice is not distinct from existing_pin;
    if not unchanged and choice ? 'difficulty' and not private.hard_mode_available(g.id,choice->>'dungeonId',wanted,'v4')
      then return jsonb_build_object('ok',false,'code','unavailable'); end if;
    if not unchanged and private.rotation_choice_reason(choice,part,'v4',g.level)='level'
      then return jsonb_build_object('ok',false,'code','level-required'); end if;
  end if;

  if unchanged then return jsonb_build_object('ok',true,'value',jsonb_build_object('version',coalesce(plan.version,0),'effectiveSlot',wanted)); end if;
  if revised>9007199254740991 then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if plan.changes_day=today and plan.changes_used>=20 then return jsonb_build_object('ok',false,'code','daily-limit'); end if;

  if kind='set-day-override' then
    -- The last slot of a departed date must be published before its input can disappear.
    if date_pins is null then
      delete from private.schedule_day_overrides o where o.gladiator_id=g.id
        and o.game_day_index<today and o.game_day_index*3+2<=coalesce(c.published_slot,-1);
      if (select count(*) from private.schedule_day_overrides o where o.gladiator_id=g.id)>=4
        then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
    end if;
    date_pins:=coalesce(date_pins,'{}'::jsonb);
    if choice is null then date_pins:=date_pins-part;
    else date_pins:=jsonb_set(date_pins,array[part],jsonb_build_object('choice',choice,'version',revised)); end if;
    if date_pins='{}'::jsonb then
      delete from private.schedule_day_overrides o where o.gladiator_id=g.id and o.game_day_index=wanted/3;
    else
      insert into private.schedule_day_overrides(gladiator_id,game_day_index,pins) values(g.id,wanted/3,date_pins)
        on conflict(gladiator_id,game_day_index) do update set pins=excluded.pins;
    end if;
  end if;

  insert into private.schedule_rotations(gladiator_id,version,active_days,active_anchor,active_version,
    pending_days,pending_anchor,pending_effective_slot,pending_version,saved_days,changes_day,changes_used)
    values(g.id,revised,plan.active_days,plan.active_anchor,plan.active_version,plan.pending_days,plan.pending_anchor,
      plan.pending_effective_slot,plan.pending_version,plan.saved_days,today,case when plan.changes_day=today then plan.changes_used+1 else 1 end)
    on conflict(gladiator_id) do update set version=excluded.version,active_days=excluded.active_days,active_anchor=excluded.active_anchor,
      active_version=excluded.active_version,pending_days=excluded.pending_days,pending_anchor=excluded.pending_anchor,
      pending_effective_slot=excluded.pending_effective_slot,pending_version=excluded.pending_version,saved_days=excluded.saved_days,
      changes_day=excluded.changes_day,changes_used=excluded.changes_used;
  update public.schedules s set rotation_version=revised where s.gladiator_id=g.id;
  reply:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('version',revised,'effectiveSlot',wanted));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,jsonb_build_object('kind',kind,'operationId',operation_id),request_hash,reply);
  return reply;
end $$;

revoke all on function private.rotation_choice_reason(jsonb,text,text,bigint),
  private.rotation_entry_reason(jsonb,text,text,bigint,uuid),
  private.rotation_plan_for_slot(private.schedule_rotations,bigint),private.resolve_schedule_slot(uuid,uuid,bigint,text,boolean),
  private.rotation_calendar_value(uuid,bigint),public.schedule_rotations_read(uuid),public.rotation_command(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;

grant execute on function private.rotation_choice_reason(jsonb,text,text,bigint),
  private.rotation_entry_reason(jsonb,text,text,bigint,uuid),
  private.rotation_plan_for_slot(private.schedule_rotations,bigint),private.resolve_schedule_slot(uuid,uuid,bigint,text,boolean),
  private.rotation_calendar_value(uuid,bigint),public.schedule_rotations_read(uuid),public.rotation_command(uuid,uuid,jsonb)
  to service_role;

notify pgrst,'reload schema';

-- supabase/sql/49-crossovers.sql
create table if not exists private.cosmetic_events (
  id text primary key constraint cosmetic_events_id_check check (id ~ '^[a-z][a-z0-9-]{2,39}$'),
  title text not null constraint cosmetic_events_title_check check (char_length(title) between 1 and 80 and title !~ '[[:cntrl:]]'),
  preview text not null constraint cosmetic_events_preview_check check (char_length(preview) between 1 and 140 and preview !~ '[[:cntrl:]]'),
  title_id text constraint cosmetic_events_title_id_check check (title_id in ('vigil-keeper')),
  objective text constraint cosmetic_events_objective_check check (objective in ('expedition-days-v1')),
  required_days smallint constraint cosmetic_events_required_days_check check (required_days=3),
  status text not null default 'draft' constraint cosmetic_events_status_check check (status in ('draft','published','cancelled')),
  starts_at timestamptz,
  ends_at timestamptz,
  published_at timestamptz,
  message_id bigint unique,
  approval_ref text constraint cosmetic_events_approval_ref_check check (char_length(btrim(approval_ref)) between 1 and 250),
  checkout_paused boolean not null default true,
  promotion_hidden boolean not null default false,
  changed_at timestamptz not null default clock_timestamp(),
  constraint cosmetic_events_check check ((title_id is null and objective is null and required_days is null)
    or (title_id is not null and objective is not null and required_days is not null)),
  constraint cosmetic_events_check1 check ((starts_at is null and ends_at is null) or (starts_at is not null and ends_at is not null
    and isfinite(starts_at) and isfinite(ends_at) and starts_at>=to_timestamp(0)
    and starts_at=date_trunc('milliseconds',starts_at) and ends_at=date_trunc('milliseconds',ends_at)
    and extract(epoch from ends_at-starts_at) between 86400 and 2592000)),
  constraint cosmetic_events_check2 check ((status='draft' and published_at is null and message_id is null) or
    (status<>'draft' and starts_at is not null and published_at is not null and published_at<=starts_at
      and message_id is not null and message_id>0 and approval_ref is not null))
);

create unique index if not exists cosmetic_events_live_title_idx on private.cosmetic_events(title_id)
  where status<>'cancelled';

create table if not exists private.cosmetic_event_offers (
  event_id text not null references private.cosmetic_events(id),
  sku text primary key references public.paid_catalog(sku)
);

create index if not exists cosmetic_event_offers_event_idx on private.cosmetic_event_offers(event_id);

create table if not exists private.event_title_days (
  event_id text not null references private.cosmetic_events(id),
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  game_day bigint not null constraint event_title_days_game_day_check check (game_day>=0),
  activity_id uuid not null,
  scheduled_finish_ms bigint not null constraint event_title_days_scheduled_finish_ms_check check (scheduled_finish_ms>=0),
  primary key(event_id,gladiator_id,game_day)
);

create index if not exists event_title_days_gladiator_idx on private.event_title_days(gladiator_id);

alter table private.cosmetic_events enable row level security;

alter table private.cosmetic_event_offers enable row level security;

alter table private.event_title_days enable row level security;

revoke all on private.cosmetic_events,private.cosmetic_event_offers,private.event_title_days from public,anon,authenticated,service_role;

grant select on private.cosmetic_events,private.cosmetic_event_offers to service_role;

grant select,insert on private.event_title_days to service_role;

drop policy if exists backend_read on private.cosmetic_events;

create policy backend_read on private.cosmetic_events for select to service_role using (true);

drop policy if exists backend_read on private.cosmetic_event_offers;

create policy backend_read on private.cosmetic_event_offers for select to service_role using (true);

drop policy if exists backend_read on private.event_title_days;

create policy backend_read on private.event_title_days for select to service_role using (true);

drop policy if exists backend_insert on private.event_title_days;

create policy backend_insert on private.event_title_days for insert to service_role with check (true);

alter table public.game_messages drop constraint if exists game_messages_action_check;

alter table public.game_messages add constraint game_messages_action_check check (
  action is null or action='change-look' or (action='open-event' and kind='admin' and recipient_id is null));

create or replace function private.cosmetic_event_now() returns timestamptz
language sql volatile security invoker set search_path='' as $$
  select clock_timestamp()
$$;

create or replace function private.guard_cosmetic_event() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='DELETE' then
    if old.status<>'draft' then raise exception using errcode='55000',message='published event history is permanent'; end if;
    return old;
  end if;
  if new.id<>old.id or (old.status<>'draft' and
    ((new.title,new.preview,new.title_id,new.objective,new.required_days,new.approval_ref,new.starts_at,new.ends_at,new.published_at,new.message_id)
      is distinct from (old.title,old.preview,old.title_id,old.objective,old.required_days,old.approval_ref,old.starts_at,old.ends_at,old.published_at,old.message_id)
      or (new.status<>old.status and (new.status<>'cancelled' or old.status<>'published' or private.cosmetic_event_now()>=old.starts_at)))) then
    raise exception using errcode='55000',message='published event terms are immutable';
  end if;
  return new;
end $$;

drop trigger if exists guard_cosmetic_event on private.cosmetic_events;

create trigger guard_cosmetic_event before update or delete on private.cosmetic_events
  for each row execute function private.guard_cosmetic_event();

create or replace function private.guard_cosmetic_event_offer() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  if tg_op<>'INSERT' and exists(select 1 from private.cosmetic_events e where e.id=old.event_id and e.status='published') then
    raise exception using errcode='55000',message='published event offers are immutable';
  end if;
  if tg_op<>'DELETE' and not exists(select 1 from private.cosmetic_events e where e.id=new.event_id and e.status='draft') then
    raise exception using errcode='55000',message='event offers can only be added to a draft';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists guard_cosmetic_event_offer on private.cosmetic_event_offers;

create trigger guard_cosmetic_event_offer before insert or update or delete on private.cosmetic_event_offers
  for each row execute function private.guard_cosmetic_event_offer();

create or replace function private.stage_cosmetic_event(event_id text, starts_at timestamptz, ends_at timestamptz, approval_ref text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  if stage_cosmetic_event.starts_at is null or stage_cosmetic_event.ends_at is null
    or stage_cosmetic_event.starts_at<private.cosmetic_event_now() or nullif(btrim(stage_cosmetic_event.approval_ref),'') is null then
    raise exception using errcode='22023',message='invalid event window or approval';
  end if;
  update private.cosmetic_events e set starts_at=stage_cosmetic_event.starts_at,ends_at=stage_cosmetic_event.ends_at,
    approval_ref=stage_cosmetic_event.approval_ref,changed_at=private.cosmetic_event_now()
  where e.id=event_id and e.status='draft';
  if not found then raise exception using errcode='55000',message='event is not an approved draft'; end if;
end $$;

create or replace function private.publish_cosmetic_event(event_id text) returns bigint
language plpgsql security invoker set search_path='' as $$
declare cfg private.cosmetic_events%rowtype; at_time timestamptz; announcement bigint; offers integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  at_time:=private.cosmetic_event_now();
  select * into cfg from private.cosmetic_events e where e.id=event_id;
  if found and cfg.status='published' then return cfg.message_id; end if;
  if not found or cfg.status<>'draft' or cfg.starts_at is null or at_time>cfg.starts_at or cfg.approval_ref is null then
    raise exception using errcode='55000',message='event is not ready to publish';
  end if;
  if exists(select 1 from private.cosmetic_events e where e.status='published' and e.ends_at>at_time and e.published_at<cfg.ends_at) then
    raise exception using errcode='55000',message='another event overlaps this publication';
  end if;
  select count(*) into offers from private.cosmetic_event_offers o where o.event_id=cfg.id;
  if offers>3 or (offers=0 and cfg.title_id is null) or exists(
    select 1 from private.cosmetic_event_offers o
    left join private.entitlement_products p on p.sku=o.sku
    left join public.paid_catalog c on c.sku=o.sku
    where o.event_id=cfg.id and (p.product_type is distinct from 'event-skin' or c.currency is distinct from 'USD' or c.max_per_account is distinct from 1)
  ) then raise exception using errcode='55000',message='event offer is not registered'; end if;
  announcement:=private.post_message('admin',cfg.title,cfg.preview,jsonb_build_array(jsonb_build_object('p',cfg.preview)),'open-event');
  update private.cosmetic_events e set status='published',published_at=at_time,message_id=announcement,changed_at=at_time
    where e.id=cfg.id;
  return announcement;
end $$;

create or replace function private.cancel_cosmetic_event(event_id text) returns void
language plpgsql security invoker set search_path='' as $$
declare announcement bigint; at_time timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  at_time:=private.cosmetic_event_now();
  update private.cosmetic_events e set status='cancelled',checkout_paused=true,promotion_hidden=true,changed_at=at_time
  where e.id=event_id and e.status='published' and at_time<e.starts_at returning message_id into announcement;
  if not found then raise exception using errcode='55000',message='event cannot be cancelled'; end if;
  perform private.hide_message(announcement);
end $$;

create or replace function private.replace_cancelled_cosmetic_event(cancelled_id text, replacement_id text,
  starts_at timestamptz, ends_at timestamptz, approval_ref text) returns void
language plpgsql security invoker set search_path='' as $$
declare cfg private.cosmetic_events%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  select * into cfg from private.cosmetic_events e where e.id=cancelled_id and e.status='cancelled';
  if not found then raise exception using errcode='55000',message='event is not cancelled'; end if;
  insert into private.cosmetic_events(id,title,preview,title_id,objective,required_days)
  values(replacement_id,cfg.title,cfg.preview,cfg.title_id,cfg.objective,cfg.required_days);
  update private.cosmetic_event_offers o set event_id=replacement_id where o.event_id=cancelled_id;
  perform private.stage_cosmetic_event(replacement_id,starts_at,ends_at,approval_ref);
end $$;

create or replace function private.set_cosmetic_event_checkout_paused(event_id text, paused boolean) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  update private.cosmetic_events e set checkout_paused=paused,changed_at=private.cosmetic_event_now()
  where e.id=event_id and e.status='published' and not e.promotion_hidden;
  if not found then raise exception using errcode='55000',message='event checkout is unavailable'; end if;
end $$;

create or replace function private.hide_cosmetic_event(event_id text) returns void
language plpgsql security invoker set search_path='' as $$
declare announcement bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  update private.cosmetic_events e set promotion_hidden=true,checkout_paused=true,changed_at=private.cosmetic_event_now()
  where e.id=event_id and e.status='published' returning message_id into announcement;
  if not found then raise exception using errcode='55000',message='event promotion is unavailable'; end if;
  perform private.hide_message(announcement);
end $$;

create or replace function private.crossover_activity_title() returns trigger
language plpgsql security invoker set search_path='' as $$
declare cfg private.cosmetic_events%rowtype; version text; departed_on bigint; credited integer; finish_time timestamptz;
begin
  if new.resolved_kind not in ('expedition','deep') or new.summary->'success' is distinct from 'true'::jsonb
    or new.receipt_id is null or new.settled_at_ms is null or not new.debited then return null; end if;
  if not exists(select 1 from private.settled_slots s where s.gladiator_id=new.gladiator_id and s.slot_index=new.slot_index
    and s.activity_id=new.id and s.receipt_id=new.receipt_id and s.resolved_kind=new.resolved_kind and s.settled_at_ms=new.settled_at_ms)
    or exists(select 1 from private.bots b where b.gladiator_id=new.gladiator_id) then return null; end if;
  select s.rules_version into version from private.activity_snapshots s where s.activity_id=new.id and not (s.snapshot ? 'botDirective');
  if not found then return null; end if;
  if new.resolved_kind='deep' then
    if version='v4' and new.requested->'depth'='30'::jsonb and new.summary->'deep'->'depth'='30'::jsonb then
      insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      values(new.gladiator_id,'maximus',new.settled_at_ms,new.id,'result',null) on conflict do nothing;
    end if;
    return null;
  end if;

  perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
  finish_time:=to_timestamp(new.ends_at_ms::double precision/1000);
  select * into cfg from private.cosmetic_events e where e.status='published' and e.objective='expedition-days-v1'
    and e.starts_at<=finish_time and finish_time<e.ends_at;
  if not found or exists(select 1 from public.gladiator_titles t where t.gladiator_id=new.gladiator_id and t.title_id=cfg.title_id) then
    return null;
  end if;
  departed_on:=new.starts_at_ms/14400000;
  insert into private.event_title_days(event_id,gladiator_id,game_day,activity_id,scheduled_finish_ms)
  values(cfg.id,new.gladiator_id,departed_on,new.id,new.ends_at_ms) on conflict do nothing;
  if not found then return null; end if;
  select count(*) into credited from private.event_title_days d where d.event_id=cfg.id and d.gladiator_id=new.gladiator_id;
  if credited>=cfg.required_days then
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
    values(new.gladiator_id,cfg.title_id,new.settled_at_ms,new.id,'result',null) on conflict do nothing;
  end if;
  return null;
end $$;

drop trigger if exists titles_on_crossover_activity on public.activities;

create trigger titles_on_crossover_activity after update of status on public.activities for each row
  when (old.status is distinct from 'completed' and new.status='completed') execute function private.crossover_activity_title();

create or replace function private.purge_event_title_days(batch_limit integer) returns integer
language plpgsql security invoker set search_path='' as $$
declare limit_rows integer:=greatest(1,least(1000,coalesce(batch_limit,100))); purged integer; at_time timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator-cosmetic-events',0));
  at_time:=private.cosmetic_event_now();
  with due as (
    select d.event_id,d.gladiator_id,d.game_day
    from private.event_title_days d join private.cosmetic_events e on e.id=d.event_id
    where extract(epoch from (at_time-e.ends_at))>=7776000
      and exists(select 1 from private.coordinator c where c.singleton and c.published_slot>=floor(extract(epoch from e.ends_at)/4800))
      and not exists(select 1 from public.activities a where a.status<>'completed' and a.resolved_kind='expedition'
        and a.ends_at_ms>=floor(extract(epoch from e.starts_at)*1000) and a.ends_at_ms<floor(extract(epoch from e.ends_at)*1000))
      and not exists(select 1 from public.gladiator_titles t where t.gladiator_id=d.gladiator_id and t.title_id=e.title_id)
    order by e.ends_at,d.event_id,d.gladiator_id,d.game_day limit limit_rows
  )
  delete from private.event_title_days d using due
    where (d.event_id,d.gladiator_id,d.game_day)=(due.event_id,due.gladiator_id,due.game_day);
  get diagnostics purged=row_count;
  return purged;
end $$;

revoke all on function private.cosmetic_event_now(),private.crossover_activity_title(),
  private.stage_cosmetic_event(text,timestamptz,timestamptz,text),private.publish_cosmetic_event(text),
  private.cancel_cosmetic_event(text),private.set_cosmetic_event_checkout_paused(text,boolean),
  private.replace_cancelled_cosmetic_event(text,text,timestamptz,timestamptz,text),
  private.guard_cosmetic_event(),private.guard_cosmetic_event_offer(),
  private.hide_cosmetic_event(text),private.purge_event_title_days(integer) from public,anon,authenticated,service_role;

grant execute on function private.cosmetic_event_now(),private.crossover_activity_title() to service_role;

insert into private.entitlement_products(sku,product_type) values('skin:copper-lantern','event-skin') on conflict (sku) do nothing;

alter table public.paid_catalog add constraint paid_catalog_copper_lantern_price_check
  check (sku<>'skin:copper-lantern' or amount_minor=299);

insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort)
  values('skin:copper-lantern',299,'USD',null,1,23) on conflict (sku) do nothing;

do $$
declare refund_checks text[];
begin
  select array_agg(c.conname::text) into refund_checks from pg_catalog.pg_constraint c
  join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attname='look_skin_refund' and not a.attisdropped
  where c.conrelid='public.gladiators'::regclass and c.contype='c' and a.attnum=any(c.conkey);
  if coalesce(cardinality(refund_checks),0)<>1 then
    raise exception using errcode='55000',message='expected one look_skin_refund check';
  end if;
  execute format('alter table public.gladiators drop constraint %I',refund_checks[1]);
end $$;

alter table public.gladiators drop constraint gladiators_look_skin_check,
  add constraint gladiators_look_skin_check
    check (look_skin in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern')),
  add constraint gladiators_look_skin_refund_check
    check (look_skin_refund is null or
      (look_skin_refund in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern') and look_skin is null));

create or replace function private.is_event_skin_sku(sku text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce($1='skin:copper-lantern',false)
$$;

revoke all on function private.is_event_skin_sku(text) from public,anon,authenticated,service_role;

grant execute on function private.is_event_skin_sku(text) to service_role;

create or replace function private.event_sale_refusal(sale_event_id text, at_time timestamptz) returns text
language sql stable security invoker set search_path='' as $$
  select coalesce((select case
    when e.status<>'published' or $2<e.starts_at then 'invalid'
    when $2>=e.ends_at then 'expired'
    when e.checkout_paused or e.promotion_hidden
      or not exists(select 1 from public.payment_settings settings where settings.singleton and settings.checkout_enabled) then 'paused'
    else 'allowed' end
    from private.cosmetic_events e where e.id=$1),'invalid')
$$;

revoke all on function private.event_sale_refusal(text,timestamptz) from public,anon,authenticated,service_role;

grant execute on function private.event_sale_refusal(text,timestamptz) to service_role;

alter table private.payment_provider_orders
  add column if not exists cosmetic_event_id text references private.cosmetic_events(id),
  add column if not exists event_capture_authorized_at_ms bigint,
  add column if not exists event_expired boolean not null default false,
  drop constraint if exists payment_provider_event_state_check,
  add constraint payment_provider_event_state_check check (
    (cosmetic_event_id is not null or (event_capture_authorized_at_ms is null and not event_expired))
    and (event_capture_authorized_at_ms is null or (event_capture_authorized_at_ms>=0 and provider_order_id is not null and not event_expired)));

create index if not exists payment_provider_event_idx on private.payment_provider_orders(cosmetic_event_id,order_id)
  where cosmetic_event_id is not null;

create or replace function private.guard_payment_provider_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'UPDATE' and ((new.order_id,new.environment,new.create_key,new.capture_key,new.cosmetic_event_id)
      is distinct from (old.order_id,old.environment,old.create_key,old.capture_key,old.cosmetic_event_id)
    or (old.provider_order_id is not null and new.provider_order_id is distinct from old.provider_order_id)
    or (old.capture_id is not null and new.capture_id is distinct from old.capture_id)
    or (old.approval_url is not null and new.approval_url is distinct from old.approval_url)
    or (old.event_expired and not new.event_expired)
    or (old.event_capture_authorized_at_ms is not null and new.event_capture_authorized_at_ms is not null
      and new.event_capture_authorized_at_ms<>old.event_capture_authorized_at_ms)) then
    raise exception 'a PayPal record keeps its order, environment, keys and ids';
  end if;
  if exists (select 1 from public.payment_orders x where x.id=new.order_id and x.environment<>new.environment) then
    raise exception 'a PayPal record has its order''s environment';
  end if;
  if tg_op='INSERT' and not exists(
    select 1 from public.payment_orders orders where orders.id=new.order_id and (
      (new.cosmetic_event_id is null and not private.is_event_skin_sku(orders.sku))
      or (new.cosmetic_event_id is not null and private.is_event_skin_sku(orders.sku) and exists(
        select 1 from private.cosmetic_event_offers offer where offer.event_id=new.cosmetic_event_id and offer.sku=orders.sku))
    )) then
    raise exception 'a timed PayPal order must bind its registered event offer';
  end if;
  return new;
end $$;

create or replace function public.crossovers_read(actor_id uuid, message_id bigint default null,
  before_order uuid default null, order_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=private.cosmetic_event_now(); cfg private.cosmetic_events%rowtype; gid uuid;
  event_value jsonb; owned boolean; credited integer; offers jsonb; recent jsonb:='[]'::jsonb; returned jsonb; more uuid;
begin
  select e.* into cfg from private.cosmetic_events e join public.game_messages m on m.id=e.message_id
  where e.status='published' and not e.promotion_hidden and not m.hidden and m.action='open-event' and m.kind='admin'
    and m.recipient_id is null and (e.message_id=crossovers_read.message_id or (crossovers_read.message_id is null and at_time<e.ends_at))
  order by e.published_at desc,e.id limit 1;
  if found then
    if actor_id is not null and cfg.title_id is not null then
      select g.id into gid from public.gladiators g where g.owner_id=actor_id;
      if gid is not null then
        select exists(select 1 from public.gladiator_titles t where t.gladiator_id=gid and t.title_id=cfg.title_id) into owned;
        select case when owned then cfg.required_days else count(*)::integer end into credited
          from private.event_title_days d where d.event_id=cfg.id and d.gladiator_id=gid;
      end if;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('sku',p.sku,'amountMinor',p.amount_minor,'currency',p.currency,
      'owned',actor_id is not null and private.owns_payment_look(actor_id,p.sku)) order by p.sort,p.sku),'[]'::jsonb) into offers
    from private.cosmetic_event_offers o join public.paid_catalog p on p.sku=o.sku where o.event_id=cfg.id;
    event_value:=jsonb_build_object('id',cfg.id,'messageId',cfg.message_id,'title',cfg.title,'preview',cfg.preview,
      'startMs',floor(extract(epoch from cfg.starts_at)*1000)::bigint,'endMs',floor(extract(epoch from cfg.ends_at)*1000)::bigint,
      'phase',case when at_time<cfg.starts_at then 'announced' when at_time<cfg.ends_at then 'active' else 'ended' end,
      'checkoutOpen',private.event_sale_refusal(cfg.id,at_time)='allowed','offers',offers,'titleId',cfg.title_id,
      'days',credited,'earned',coalesce(owned,false));
  end if;

  if actor_id is not null then
    with owner_orders as not materialized (
      select o.id,o.created_at_ms,
        jsonb_build_object('id',o.id,'sku',o.sku,'createdAtMs',o.created_at_ms,
          'amountMinor',o.amount_minor,'currency',o.currency,'paidAtMs',o.paid_at_ms,'closedAtMs',o.closed_at_ms,
          'status',case when o.status in ('created','open','cancelled') and
            (p.event_expired or (o.status in ('created','open') and at_time>=e.ends_at and p.event_capture_authorized_at_ms is null))
            then 'expired' else o.status end) as view
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      join private.cosmetic_events e on e.id=p.cosmetic_event_id where o.owner_id=actor_id
    ), page as (
      select o.* from owner_orders o where before_order is null or exists(
        select 1 from owner_orders anchor where anchor.id=before_order and (o.created_at_ms,o.id)<(anchor.created_at_ms,anchor.id))
      order by o.created_at_ms desc,o.id desc limit 21
    ), numbered as (
      select *,row_number() over(order by created_at_ms desc,id desc) as n from page
    )
    select coalesce((select jsonb_agg(p.view order by p.n) from numbered p where p.n<=20),'[]'::jsonb),
      (select o.view from owner_orders o where o.id=crossovers_read.order_id),
      (select p.id from numbered p where p.n=20 and exists(select 1 from numbered tail where tail.n=21))
    into recent,returned,more;
  end if;
  return jsonb_build_object('serverNowMs',floor(extract(epoch from at_time)*1000)::bigint,
    'event',event_value,'orders',recent,'returnOrder',returned,'nextOrderCursor',more);
end $$;

revoke all on function public.crossovers_read(uuid,bigint,uuid,uuid) from public,anon,authenticated,service_role;

grant execute on function public.crossovers_read(uuid,bigint,uuid,uuid) to service_role;

insert into private.cosmetic_events(id,title,preview,title_id,objective,required_days)
values ('lantern-vigil','Lantern Vigil','Win expeditions to earn Vigil Keeper. Copper Lantern goes on sale when the event starts.',
  'vigil-keeper','expedition-days-v1',3) on conflict (id) do nothing;

insert into private.cosmetic_event_offers(event_id,sku)
select 'lantern-vigil','skin:copper-lantern' where not exists(select 1 from private.cosmetic_event_offers where sku='skin:copper-lantern')
  and exists(select 1 from private.cosmetic_events where id='lantern-vigil' and status='draft') on conflict (sku) do nothing;

-- supabase/sql/50-raids.sql
alter table private.coordinator add column if not exists raids_from_slot bigint;
alter table private.coordinator drop constraint if exists coordinator_raids_from_slot_check,
  add constraint coordinator_raids_from_slot_check check (raids_from_slot>=1);

alter table private.boundaries add column if not exists raid_recipe_version integer;
alter table private.boundaries drop constraint if exists boundaries_raid_recipe_version_check,
  add constraint boundaries_raid_recipe_version_check check (raid_recipe_version=1);

create or replace function private.raid_level(content text) returns integer
language sql immutable strict security invoker set search_path='' as $$
  select case content when 'ironwake-redoubt' then 27 when 'cinder-aerie' then 30 end
$$;

create table if not exists private.raid_bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  party_id uuid unique references private.dungeon_parties(id) on delete cascade,
  content text not null constraint raid_bookings_content_check check (private.raid_level(content) is not null),
  mode text not null,
  slot_index bigint not null constraint raid_bookings_slot_index_check check (slot_index between 1 and 1876499843 and slot_index%3=1),
  version integer not null default 1 constraint raid_bookings_version_check check (version>0),
  status text not null default 'planned' constraint raid_bookings_status_check check (status in ('planned','started','rested','cancelled')),
  created_at_ms bigint not null constraint raid_bookings_check check (created_at_ms>=0 and created_at_ms<slot_index*4800000),
  constraint raid_bookings_check1 check ((content='ironwake-redoubt' and mode in ('solo','party')) or (content='cinder-aerie' and mode in ('standard','challenge'))),
  constraint raid_bookings_check2 check ((party_id is null)=(mode='solo'))
);

create index if not exists raid_bookings_owner on private.raid_bookings(owner_id);

create index if not exists raid_bookings_gladiator on private.raid_bookings(gladiator_id);

create index if not exists raid_bookings_slot on private.raid_bookings(slot_index,id);

create unique index if not exists raid_bookings_one_planned on private.raid_bookings(owner_id,slot_index) where status='planned';

create table if not exists private.raid_slot_claims (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  slot_index bigint not null constraint raid_slot_claims_slot_index_check check (slot_index>=1),
  booking_id uuid not null references private.raid_bookings(id) on delete cascade,
  primary key (gladiator_id,slot_index)
);

create index if not exists raid_slot_claims_booking on private.raid_slot_claims(booking_id,slot_index);

create table if not exists private.raid_runs (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references private.raid_bookings(id) on delete cascade,
  start_slot_index bigint not null constraint raid_runs_start_slot_index_check check (start_slot_index%3=1 and start_slot_index>=1),
  content text not null constraint raid_runs_content_check check (private.raid_level(content) is not null),
  mode text not null,
  week_start_ms bigint not null,
  seed text not null constraint raid_runs_seed_check check (seed ~ '^[0-9a-f]{64}$'),
  seats jsonb not null constraint raid_runs_seats_check check (jsonb_typeof(seats)='array' and jsonb_array_length(seats) between 1 and 3),
  afternoon jsonb,
  evening jsonb,
  constraint raid_runs_check check ((content='ironwake-redoubt' and mode in ('solo','party')) or (content='cinder-aerie' and mode in ('standard','challenge'))),
  constraint raid_runs_check1 check (week_start_ms=private.pve30_week_start(start_slot_index)),
  constraint raid_runs_check2 check (evening is null or (content='ironwake-redoubt' and afternoon is not null))
);

create index if not exists raid_runs_start on private.raid_runs(start_slot_index,id);

create table if not exists private.raid_run_members (
  run_id uuid not null references private.raid_runs(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  seat integer not null constraint raid_run_members_seat_check check (seat between 0 and 2),
  afternoon_activity_id uuid not null unique references public.activities(id) on delete cascade,
  evening_activity_id uuid unique references public.activities(id) on delete set null,
  quest_ready boolean not null default false,
  primary key (run_id,gladiator_id),
  unique (run_id,seat)
);

create index if not exists raid_run_members_gladiator on private.raid_run_members(gladiator_id,run_id);

create table if not exists private.raid_weeks (
  owner_id uuid not null references auth.users(id) on delete cascade,
  content text not null constraint raid_weeks_content_check check (private.raid_level(content) is not null),
  week_start_ms bigint not null,
  starts_used integer not null default 0 constraint raid_weeks_starts_used_check check (starts_used between 0 and 2),
  cleared boolean not null default false,
  attempt_reveals_at_ms bigint,
  pending_run_id uuid,
  chest_activity_id uuid,
  primary key (owner_id,content,week_start_ms),
  constraint raid_weeks_check check ((content='ironwake-redoubt' and chest_activity_id is null) or
    (content='cinder-aerie' and starts_used=0 and not cleared and pending_run_id is null)),
  constraint raid_weeks_check1 check (not cleared or (starts_used>0 and pending_run_id is null and attempt_reveals_at_ms is not null))
);

create index if not exists raid_weeks_expiry on private.raid_weeks(week_start_ms,owner_id);

create table if not exists private.raid_quest_progress (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  accepted_at_ms bigint,
  skychain_activity_id uuid,
  rescue_activity_id uuid,
  turned_in_at_ms bigint,
  constraint raid_quest_progress_check check (rescue_activity_id is null or (accepted_at_ms is not null and skychain_activity_id is not null)),
  constraint raid_quest_progress_check1 check (turned_in_at_ms is null or (rescue_activity_id is not null and turned_in_at_ms>=accepted_at_ms))
);

do $$
declare relation text;
begin
  foreach relation in array array['raid_bookings','raid_slot_claims','raid_runs','raid_run_members','raid_weeks','raid_quest_progress'] loop
    execute format('alter table private.%I enable row level security',relation);
    execute format('revoke all on table private.%I from public,anon,authenticated,service_role',relation);
    execute format('grant select,insert,delete on table private.%I to service_role',relation);
    execute format('drop policy if exists backend_only on private.%I',relation);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',relation);
  end loop;
end $$;

create or replace function private.raid_final_plan(r private.raid_runs) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case when (r).content='ironwake-redoubt' then (r).evening else (r).afternoon end
$$;

create or replace function private.raid_accept_segment(job uuid,result jsonb) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare j private.jobs%rowtype; r private.raid_runs%rowtype; a public.activities%rowtype; segment integer; stage jsonb;
  frozen_roles jsonb; offsets integer[]; idx integer; limit_idx integer; stages jsonb:='[]'::jsonb;
  previous jsonb; saved jsonb; active jsonb; unit jsonb; member jsonb; outcome jsonb; loot jsonb; cue jsonb; log jsonb;
  expected_crew integer; actual_crew integer; won boolean; boss_entered boolean; paid boolean; prior_cue_ms integer;
  guard_row record; slot_end bigint; end_state boolean; raid_cleared boolean; settled_count integer;
begin
  select x.* into j from private.jobs x where x.id=job;
  if not found or j.kind<>'simulation' or j.rules_version<>'v4' or j.input->>'kind'<>'raid-segment'
    or j.input->'segment' not in ('1','2') then return false; end if;
  select x.* into r from private.raid_runs x where x.id=(j.input->>'runId')::uuid for update;
  if not found or j.seed is distinct from r.seed then return false; end if;
  segment:=(j.input->>'segment')::integer;
  if j.input is distinct from private.raid_segment_input(r,segment) or j.dedupe_key<>('raid:'||r.id||':'||segment)
    or j.slot_index<>r.start_slot_index+segment-1 or j.due_at_ms<>j.slot_index*4800000
    or (segment=1 and r.afternoon is not null) or (segment=2 and (r.content<>'ironwake-redoubt' or r.afternoon is null or r.evening is not null))
    then return false; end if;
  select x.* into a from private.raid_run_members m join public.activities x
    on x.id=case when segment=1 then m.afternoon_activity_id else m.evening_activity_id end
    where m.run_id=r.id and m.seat=0;
  if not found or j.activity_id is distinct from a.id or j.gladiator_id is distinct from a.gladiator_id
    or a.status<>'active' or a.resolved_kind<>'raid' then return false; end if;
  if jsonb_typeof(result) is distinct from 'object'
    or (result-array['runId','recipeVersion','content','mode','segment','stages','carry','outcomes'])<>'{}'::jsonb
    or result->'runId' is distinct from to_jsonb(r.id) or result->'recipeVersion' is distinct from '1'::jsonb
    or result->>'content' is distinct from r.content or result->>'mode' is distinct from r.mode
    or result->'segment' is distinct from to_jsonb(segment) or jsonb_typeof(result->'stages') is distinct from 'array'
    or jsonb_typeof(result->'carry') is distinct from 'object' then return false; end if;
  previous:=case when segment=2 then r.afternoon->'carry' end;
  active:=previous->'units';
  end_state:=coalesce((previous->>'defeated')::boolean,false);
  offsets:=case when r.content='ironwake-redoubt' then array[960000,2400000,3840000,6240000,8640000]
    else array[960000,1920000,2880000,3840000] end;
  idx:=case when segment=1 then 1 else 4 end;
  limit_idx:=case when r.content='cinder-aerie' then 4 when segment=1 then 3 else 5 end;
  slot_end:=a.ends_at_ms-r.start_slot_index*4800000;
  if jsonb_array_length(result->'stages')>limit_idx-idx+1
    or (jsonb_array_length(result->'stages')=0) is distinct from end_state then return false; end if;
  frozen_roles:=private.pve_dungeon_roles(r.seats);
  for stage in select t.value from jsonb_array_elements(result->'stages') t loop
    if end_state or jsonb_typeof(stage) is distinct from 'object'
      or (stage-array['ordinal','offsetMs','won','log','cues'])<>'{}'::jsonb
      or stage->'ordinal' is distinct from to_jsonb(idx) or stage->'offsetMs' is distinct from to_jsonb(offsets[idx])
      or jsonb_typeof(stage->'won') is distinct from 'boolean' or jsonb_typeof(stage->'cues') is distinct from 'array'
      or jsonb_array_length(stage->'cues')>512 then return false; end if;
    log:=private.safe_pve_log(stage->'log',frozen_roles,true,r.content='cinder-aerie' and idx=4);
    won:=log->'winnerSide'='0'::jsonb;
    if coalesce(won,false) is distinct from (stage->>'won')::boolean
      or log->>'rulesVersion' is distinct from 'v4'
      or log->>'battleId' is distinct from (r.id||':fight:'||idx)
      or (log->>'durationMs')::integer+offsets[idx]>slot_end then return false; end if;
    expected_crew:=case when active is null then jsonb_array_length(r.seats)
      else (select count(*) from jsonb_array_elements(active) s where (s->>'hp')::numeric>0) end;
    select count(*) into actual_crew from jsonb_array_elements(log->'participants') p where p->'side'='0'::jsonb;
    if actual_crew<>expected_crew or exists (
      select 1 from jsonb_array_elements(log->'participants') p where p->'side'='0'::jsonb and not exists(
        select 1 from jsonb_array_elements(r.seats) s where p->'seat'=s->'seat' and
          ((s->>'kind'='human' and p->>'role'='gladiator' and p->'id'=s->'gladiatorId'
            and p->'gladiatorId'=s->'gladiatorId' and p->'name'=s->'name')
            or (s->>'kind'='hireling' and p->>'role'='hireling' and p->>'id'='hired:'||(s->>'seat')
              and p->'gladiatorId'='null'::jsonb))
          and (case when active is null then p->'initialHealth'=p->'maxHealth'
            else exists(select 1 from jsonb_array_elements(active) old_unit where old_unit->'id'=p->'id' and old_unit->'hp'=p->'initialHealth') end)))
      then return false; end if;
    if exists(select 1 from jsonb_array_elements(log->'events') e
      join jsonb_array_elements(log->'participants') source on source->'id'=e->'attackerId' and source->>'role'='major'
      join jsonb_array_elements(log->'participants') target on target->'id'=e->'defenderId'
      where e->>'kind'='attack' and (e->>'damage')::numeric>floor((target->>'maxHealth')::numeric*.3)) then return false; end if;
    prior_cue_ms:=-1;
    for cue in select t.value from jsonb_array_elements(stage->'cues') t loop
      if jsonb_typeof(cue) is distinct from 'object' or (cue-array['elapsedMs','cue'])<>'{}'::jsonb
        or not private.safe_integer(cue->'elapsedMs') or (cue->>'elapsedMs')::integer<prior_cue_ms
        or (cue->>'elapsedMs')::integer>(log->>'durationMs')::integer
        or idx<>cardinality(offsets)
        or (r.content='ironwake-redoubt' and coalesce(cue->>'cue','') not in ('chain-warning','chain-sweep'))
        or (r.content='cinder-aerie' and coalesce(cue->>'cue','') not in ('breath-warning','breath','wing-warning','wing-sweep','guard-open','guard-close'))
      then return false; end if;
      prior_cue_ms:=(cue->>'elapsedMs')::integer;
    end loop;
    select jsonb_agg(jsonb_build_object('id',crew.id,'hp',coalesce((
      select case when won and idx<cardinality(offsets) and (log->'finalHp'->>(fighter.n::int-1))::int>0
        then least((fighter.val->>'maxHealth')::int,(log->'finalHp'->>(fighter.n::int-1))::int+floor(
          (fighter.val->>'maxHealth')::double precision*(case when r.content='ironwake-redoubt' then .15 when r.mode='challenge' then .175 else .2 end)::double precision)::int)
        else (log->'finalHp'->>(fighter.n::int-1))::int end
      from jsonb_array_elements(log->'participants') with ordinality fighter(val,n) where fighter.val->>'id'=crew.id),0))
      order by crew.n) into active
      from (select s.n,case when s.val->>'kind'='human' then s.val->>'gladiatorId' else 'hired:'||(s.val->>'seat') end as id
        from jsonb_array_elements(r.seats) with ordinality s(val,n)) crew;
    if not won or not exists(select 1 from jsonb_array_elements(active) s where (s->>'hp')::numeric>0) then end_state:=true; end if;
    stages:=stages||jsonb_build_array(stage||jsonb_build_object('log',log));
    idx:=idx+1;
  end loop;
  if idx<=limit_idx and not end_state then return false; end if;
  if result->'carry'->'units' is distinct from active
    or result->'carry'->'defeated' is distinct from to_jsonb(end_state)
    or jsonb_typeof(result->'carry'->'members') is distinct from 'array' then return false; end if;
  saved:=coalesce(r.afternoon->'stages','[]'::jsonb)||stages;
  raid_cleared:=coalesce(saved->-1->'ordinal'=to_jsonb(cardinality(offsets)) and saved->-1->'won'='true'::jsonb,false);
  expected_crew:=(select count(*) from jsonb_array_elements(r.seats) s where s->>'kind'='human');
  if jsonb_array_length(result->'carry'->'members')<>expected_crew then return false; end if;
  for unit in select t.value from jsonb_array_elements(r.seats) t where t.value->>'kind'='human' loop
    select a0.value into member from jsonb_array_elements(result->'carry'->'members') a0
      where a0.value->'gladiatorId'=unit->'gladiatorId';
    if member->'activityId' is distinct from unit->'activityId'
      or (member-array['gladiatorId','activityId','entered','won','potionsUsed'])<>'{}'::jsonb
      or member->'entered' is distinct from coalesce((select jsonb_agg(s->'ordinal' order by s->'ordinal')
        from jsonb_array_elements(saved) s where (s->'log'->'participants') @> jsonb_build_array(jsonb_build_object('id',unit->'gladiatorId'))),'[]'::jsonb)
      or member->'won' is distinct from coalesce((select jsonb_agg(s->'ordinal' order by s->'ordinal')
        from jsonb_array_elements(saved) s where s->'won'='true'::jsonb
          and (s->'log'->'participants') @> jsonb_build_array(jsonb_build_object('id',unit->'gladiatorId'))),'[]'::jsonb)
      or member->'potionsUsed' is distinct from to_jsonb((select count(*) from jsonb_array_elements(saved) s
        cross join lateral jsonb_array_elements(s->'log'->'events') e where e->>'kind'='potion' and e->'drinkerId'=unit->'gladiatorId'))
      or (member->>'potionsUsed')::int>coalesce((unit->'healthPotion'->>'count')::int,0)
      or exists(select 1 from jsonb_array_elements(saved) s cross join lateral jsonb_array_elements(s->'log'->'events') e
        where e->>'kind'='potion' and e->'drinkerId'=unit->'gladiatorId'
          and e->'belowPercent' is distinct from unit->'healthPotion'->'belowPercent') then return false; end if;
    if segment=1 and r.content='ironwake-redoubt' then continue; end if;
    if jsonb_typeof(result->'outcomes') is distinct from 'array' or jsonb_array_length(result->'outcomes')<>expected_crew then return false; end if;
    select a0.value into outcome from jsonb_array_elements(result->'outcomes') a0
      where a0.value->'gladiatorId'=unit->'gladiatorId';
    if (outcome-array['bossEntered','result','rewards']) is distinct from member then return false; end if;
    boss_entered:=(member->'entered') @> jsonb_build_array(cardinality(offsets));
    paid:=raid_cleared and (case when r.content='ironwake-redoubt' then jsonb_array_length(member->'entered')>0 else boss_entered end);
    if outcome->'bossEntered' is distinct from to_jsonb(boss_entered)
      or outcome->>'result' is distinct from (case when paid then 'victory' else 'defeat' end) then return false; end if;
    loot:=outcome->'rewards';
    if paid then
      if (loot-array['xp','money','loot'])<>'{}'::jsonb
        or loot->'xp' is distinct from to_jsonb(case when r.content='ironwake-redoubt' then 1250 else 0 end)
        or loot->'money' is distinct from to_jsonb(case when r.content='ironwake-redoubt' then 75 else 60 end)
        or private.pve30_valid_loot(loot->'loot',private.raid_level(r.content),8,1) is not true then return false; end if;
    elsif loot is distinct from '{"xp":0,"money":0,"loot":[]}'::jsonb then return false; end if;
  end loop;
  if segment=1 and r.content='ironwake-redoubt' and result ? 'outcomes' then return false; end if;
  if segment=2 then
    -- All accounts are fenced before closing the weekly attempt. A later admission sees the committed clear immediately.
    for guard_row in select g.owner_id from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
      where m.run_id=r.id order by m.gladiator_id loop
      perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
    end loop;
    if j.status<>'leased' or j.lease_until_ms<=private.planning_now_ms() then return false; end if;
    update private.raid_weeks w set pending_run_id=null,cleared=raid_cleared,
      attempt_reveals_at_ms=a.ends_at_ms from private.raid_run_members m
      join public.gladiators g on g.id=m.gladiator_id where m.run_id=r.id and w.owner_id=g.owner_id
      and w.content=r.content and w.week_start_ms=r.week_start_ms and w.pending_run_id=r.id;
    get diagnostics settled_count=row_count;
    if settled_count<>expected_crew then raise exception 'missing raid weekly checkpoint'; end if;
    update private.raid_runs x set evening=result||jsonb_build_object('stages',stages) where x.id=r.id;
  else
    if j.status<>'leased' or j.lease_until_ms<=private.planning_now_ms() then return false; end if;
    update private.raid_runs x set afternoon=result||jsonb_build_object('stages',stages) where x.id=r.id;
  end if;
  return true;
exception when data_exception then return false;
end $$;

grant update(status,version) on private.raid_bookings to service_role;

grant update(afternoon,evening) on private.raid_runs to service_role;

grant update(evening_activity_id) on private.raid_run_members to service_role;

grant update(starts_used,cleared,attempt_reveals_at_ms,pending_run_id,chest_activity_id) on private.raid_weeks to service_role;

grant update(accepted_at_ms,skychain_activity_id,rescue_activity_id,turned_in_at_ms) on private.raid_quest_progress to service_role;

insert into private.home_trophies(trophy_id,title_id,display_order)
  values('aerie-rescuer','aerie-rescuer',8) on conflict(trophy_id) do nothing;

create or replace function private.raid_admission_enabled(target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select private.active_rules_version()='v4' and exists(select 1 from private.coordinator c
    where c.singleton and target>=c.raids_from_slot and target>=c.pve_roles_from_slot)
$$;

create or replace function private.raid_week_refusal(owner uuid,target bigint) returns text
language sql volatile security invoker set search_path='' as $$
  select case when w.pending_run_id is not null or w.attempt_reveals_at_ms>least(target*4800000,private.planning_now_ms()) then 'processing'
    when w.cleared then 'raid-cleared' when w.starts_used>=2 then 'raid-attempts-used' end
  from private.raid_weeks w where w.owner_id=owner and w.content='ironwake-redoubt'
    and w.week_start_ms=private.pve30_week_start(target)
$$;

create or replace function private.raid_slot_conflict(gid uuid,target bigint,party uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    where c.gladiator_id=gid and c.slot_index=target and (party is null or b.party_id is distinct from party))
$$;

create or replace function private.raid_tournament_conflict(gid uuid,target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.tournament_entries e join private.tournaments t on t.id=e.tournament_id
    where e.gladiator_id=gid and t.slot_index=target+1)
$$;

create or replace function private.raid_add_claims(booking uuid,gid uuid,first_slot bigint,content text) returns void
language sql volatile security invoker set search_path='' as $$
  insert into private.raid_slot_claims(gladiator_id,slot_index,booking_id)
    select gid,s,booking from generate_series(first_slot,first_slot+case when content='ironwake-redoubt' then 1 else 0 end) s
  on conflict(gladiator_id,slot_index) do nothing
$$;

create or replace function private.raid_party_changed() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.raid_level(new.dungeon_id) is null then return new; end if;
  if tg_op='INSERT' then
    insert into private.raid_bookings(owner_id,gladiator_id,party_id,content,mode,slot_index,created_at_ms)
      values(new.leader_owner_id,new.leader_gladiator_id,new.id,new.dungeon_id,
        case when new.dungeon_id='ironwake-redoubt' then 'party' else new.dungeon_mode end,new.slot_index,new.created_at_ms);
  elsif old.status='open' and new.status='cancelled' then
    delete from private.raid_slot_claims c using private.raid_bookings b where c.booking_id=b.id and b.party_id=new.id and b.status='planned';
    update private.raid_bookings b set status='cancelled',version=b.version+1 where b.party_id=new.id and b.status='planned';
  end if;
  return new;
end $$;

create or replace function private.raid_continuing(gid uuid,target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
    where m.gladiator_id=gid and r.content='ironwake-redoubt' and r.start_slot_index=target-1)
$$;

create or replace function private.raid_ready(gid uuid,choice jsonb,target bigint) returns boolean
language sql volatile security invoker set search_path='' as $$
  select exists(select 1 from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    join public.gladiators g on g.id=c.gladiator_id
    where c.gladiator_id=gid and c.slot_index=target and b.slot_index=target and b.status='planned'
      and b.content=choice->>'content' and b.mode=choice->>'mode' and g.level>=private.raid_level(b.content)
      and (b.content<>'ironwake-redoubt' or (private.raid_week_refusal(g.owner_id,target) is null
        and not private.raid_tournament_conflict(g.id,target))))
$$;

create or replace function private.raid_start_bookings(target bigint) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare bk private.raid_bookings%rowtype; members jsonb; seats jsonb; created_run_id uuid; n integer; hired text; week_ms bigint;
begin
  if target%3=2 then
    update private.raid_run_members m set evening_activity_id=a.id
    from private.raid_runs r,public.activities a where r.id=m.run_id and r.content='ironwake-redoubt'
      and r.start_slot_index=target-1 and a.gladiator_id=m.gladiator_id and a.slot_index=target
      and a.resolved_kind='raid' and m.evening_activity_id is null;
    return;
  end if;
  if target%3<>1 then return; end if;
  week_ms:=private.pve30_week_start(target);
  for bk in select b.* from private.raid_bookings b where b.slot_index=target and b.status='planned' order by b.id loop
    select coalesce(jsonb_agg(h.seat order by h.n),'[]'::jsonb) into members from (
      select row_number() over(order by (a.gladiator_id=bk.gladiator_id) desc,a.gladiator_id)-1 as n,
        jsonb_build_object('kind','human','activityId',a.id,'gladiatorId',a.gladiator_id,'name',g.name,
          'level',s.snapshot->'starting'->'level','build',s.snapshot->'build',
          'pve',coalesce(s.snapshot->'pve','{"version":"pve-v1","role":null}'::jsonb),
          'targetPriority',coalesce(s.snapshot->'targetPriority','"lowest-health"'::jsonb))
          ||case when s.snapshot ? 'healthPotion' then jsonb_build_object('healthPotion',s.snapshot->'healthPotion') else '{}'::jsonb end as seat
      from private.raid_slot_claims c join public.activities a on a.gladiator_id=c.gladiator_id and a.slot_index=c.slot_index
      join private.activity_snapshots s on s.activity_id=a.id join public.gladiators g on g.id=a.gladiator_id
      where c.booking_id=bk.id and c.slot_index=target and a.resolved_kind='raid'
    ) h;
    n:=jsonb_array_length(members);
    if (bk.mode='solo' and n<>1) or (bk.mode<>'solo' and n not between 2 and 3) then
      update public.activities a set resolved_kind='rest',fallback=true,stamina_debit=0
        from private.raid_slot_claims c where c.booking_id=bk.id and a.gladiator_id=c.gladiator_id
          and a.slot_index=target and c.slot_index=target and a.resolved_kind='raid';
      update private.raid_bookings b set status='rested' where b.id=bk.id;
      delete from private.raid_slot_claims c where c.booking_id=bk.id;
      continue;
    end if;
    select jsonb_agg(h.value||jsonb_build_object('seat',h.ord-1) order by h.ord) into seats
      from jsonb_array_elements(members) with ordinality h(value,ord);
    if n=2 then
      select h.role into hired from (values (1,'guard','defensive'),(2,'striker','offensive'),(3,'skirmisher','balanced')) h(ord,role,stance)
      where not exists(select 1 from jsonb_array_elements(seats) s where s->'build'->>'stance'=h.stance)
      order by h.ord limit 1;
      seats:=seats||jsonb_build_array(jsonb_build_object('kind','hireling','seat',2,'role',hired));
    end if;
    created_run_id:=gen_random_uuid();
    insert into private.raid_runs(id,booking_id,start_slot_index,content,mode,week_start_ms,seed,seats)
      values(created_run_id,bk.id,target,bk.content,bk.mode,week_ms,encode(extensions.digest('raid:'||created_run_id::text,'sha256'),'hex'),seats);
    insert into private.raid_run_members(run_id,gladiator_id,seat,afternoon_activity_id,quest_ready)
      select created_run_id,(h->>'gladiatorId')::uuid,(h->>'seat')::integer,(h->>'activityId')::uuid,
        bk.content='cinder-aerie' and private.raid_quest_step((h->>'gladiatorId')::uuid)=2
      from jsonb_array_elements(seats) h where h->>'kind'='human';
    if bk.content='ironwake-redoubt' then
      insert into private.raid_weeks as w(owner_id,content,week_start_ms,starts_used,pending_run_id)
        select g.owner_id,bk.content,week_ms,1,created_run_id from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
        where m.run_id=created_run_id
      on conflict(owner_id,content,week_start_ms) do update set starts_used=w.starts_used+1,pending_run_id=excluded.pending_run_id,
        attempt_reveals_at_ms=null
        where w.starts_used<2 and not w.cleared and w.pending_run_id is null;
      if exists(select 1 from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
        where m.run_id=created_run_id and not exists(select 1 from private.raid_weeks w
          where w.owner_id=g.owner_id and w.content=bk.content and w.week_start_ms=week_ms and w.pending_run_id=created_run_id)) then
        raise exception 'raid attempt not bound';
      end if;
    end if;
    update private.raid_bookings b set status='started' where b.id=bk.id;
    delete from private.raid_slot_claims c where c.booking_id=bk.id and (c.slot_index=target or not exists(
      select 1 from private.raid_run_members m where m.run_id=created_run_id and m.gladiator_id=c.gladiator_id));
  end loop;
  return;
end $$;

create or replace function private.raid_segment_input(r private.raid_runs,segment integer) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('kind','raid-segment','recipeVersion',1,'content',(r).content,'mode',(r).mode,
    'segment',segment,'startSlotIndex',(r).start_slot_index,'slotIndex',(r).start_slot_index+segment-1,
    'runId',(r).id,'rulesVersion','v4','seed',(r).seed,'seats',(r).seats)
    ||case when segment=2 then jsonb_build_object('carry',(r).afternoon->'carry') else '{}'::jsonb end
$$;

create or replace function private.raid_prepare_jobs(activity uuid,terminal uuid) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare r private.raid_runs%rowtype; a public.activities%rowtype; anchor uuid; anchor_gladiator uuid; segment integer; simulation uuid;
begin
  select * into a from public.activities x where x.id=activity;
  select x.* into r from private.raid_run_members m join private.raid_runs x on x.id=m.run_id
    where a.id in (m.afternoon_activity_id,m.evening_activity_id);
  if not found then raise exception 'unbound raid activity'; end if;
  segment:=case when a.slot_index=r.start_slot_index then 1 else 2 end;
  select case when segment=1 then m.afternoon_activity_id else m.evening_activity_id end,m.gladiator_id
    into anchor,anchor_gladiator from private.raid_run_members m where m.run_id=r.id and m.seat=0;
  if anchor is null or (segment=2 and r.afternoon is null) then raise exception 'raid segment not ready'; end if;
  insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
    values('simulation','raid:'||r.id||':'||segment,a.slot_index,anchor_gladiator,anchor,
      private.raid_segment_input(r,segment),r.seed,'v4',a.starts_at_ms) on conflict(dedupe_key) do nothing;
  select j.id into simulation from private.jobs j where j.dedupe_key='raid:'||r.id||':'||segment;
  insert into private.job_dependencies(job_id,prerequisite_id) values(terminal,simulation) on conflict do nothing;
end $$;

create or replace function private.raid_member_changed() returns trigger
language plpgsql security invoker set search_path='' as $$
declare booking private.raid_bookings%rowtype;
begin
  select * into booking from private.raid_bookings b where b.party_id=new.party_id and b.status='planned';
  if not found then return new; end if;
  if new.status='accepted' then
    perform private.raid_add_claims(booking.id,new.gladiator_id,booking.slot_index,booking.content);
  elsif tg_op='UPDATE' and old.status='accepted' then
    delete from private.raid_slot_claims c where c.booking_id=booking.id and c.gladiator_id=new.gladiator_id;
  end if;
  return new;
end $$;

drop trigger if exists raid_party_changed on private.dungeon_parties;

create trigger raid_party_changed after insert or update of status on private.dungeon_parties
  for each row execute function private.raid_party_changed();

drop trigger if exists raid_member_changed on private.dungeon_party_members;

create trigger raid_member_changed after insert or update of status on private.dungeon_party_members
  for each row execute function private.raid_member_changed();

create or replace function private.raid_quest_step(gid uuid) returns integer
language sql stable security invoker set search_path='' as $$
  select coalesce((select case when q.turned_in_at_ms is not null then 4 when q.rescue_activity_id is not null then 3
    when q.accepted_at_ms is not null and q.skychain_activity_id is not null then 2
    when q.accepted_at_ms is not null then 1 else 0 end from private.raid_quest_progress q where q.gladiator_id=gid),0)
$$;

create or replace function private.raid_skychain_proof(activity uuid,gid uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.dungeon_run_members m
    join private.dungeon_runs r using(run_id) join private.dungeon_results d using(run_id)
    cross join lateral jsonb_array_elements(d.plan->'outcomes') e
    where m.activity_id=activity and r.dungeon_id='skychain-bastion' and e->>'activityId'=activity::text
      and e->>'gladiatorId'=gid::text and (e->'won') @> '[4]'::jsonb)
$$;

create or replace function private.raid_record_skychain() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.raid_skychain_proof(new.id,new.gladiator_id) then
    insert into private.raid_quest_progress(gladiator_id,skychain_activity_id) values(new.gladiator_id,new.id)
      on conflict(gladiator_id) do update set skychain_activity_id=excluded.skychain_activity_id
      where private.raid_quest_progress.skychain_activity_id is null;
  end if;
  return new;
end $$;

drop trigger if exists raid_record_skychain on public.activities;

create trigger raid_record_skychain after update of status on public.activities
  for each row when (old.status is distinct from 'completed' and new.status='completed' and new.resolved_kind='dungeon'
    and (new.requested->>'dungeonId')='skychain-bastion') execute function private.raid_record_skychain();

insert into private.raid_quest_progress(gladiator_id,skychain_activity_id)
  select distinct on (a.gladiator_id) a.gladiator_id,a.id from public.activities a
  where a.status='completed' and a.resolved_kind='dungeon' and (a.requested->>'dungeonId')='skychain-bastion'
    and private.raid_skychain_proof(a.id,a.gladiator_id)
  order by a.gladiator_id,a.slot_index,a.id
on conflict(gladiator_id) do update set skychain_activity_id=excluded.skychain_activity_id
  where private.raid_quest_progress.skychain_activity_id is null;

create or replace function public.raids_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g public.gladiators%rowtype; booked private.raid_bookings%rowtype; quest private.raid_quest_progress%rowtype;
  prior public.operation_receipts%rowtype; now_ms bigint; target bigint; digest bytea; receipt uuid:=gen_random_uuid();
  command jsonb:=input; action text:=input->>'kind'; keys text[]; reason text; value jsonb; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(command) is distinct from 'object'
    or command->>'operationId' is distinct from operation_id::text then return jsonb_build_object('ok',false,'code','invalid'); end if;
  keys:=case action when 'plan-solo-raid' then array['slotIndex'] when 'cancel-raid' then array['slotIndex','expectedVersion']
    when 'accept-quest' then array['questId'] when 'finish-quest' then array['questId'] end;
  if keys is null or not (command ?& keys) or (command-(keys||array['kind','operationId']))<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid'); end if;
  if action in ('plan-solo-raid','cancel-raid') then
    if not private.safe_integer(command->'slotIndex',1) or (command->>'slotIndex')::numeric>1876499843
      or (action='cancel-raid' and not private.safe_integer(command->'expectedVersion',1)) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(command->>'slotIndex')::numeric::bigint;
    if target%3<>1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  elsif command->>'questId' is distinct from 'save-prince-tavin' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  digest:=sha256(convert_to(command::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=raids_command.operation_id;
  if found then
    if prior.request_digest is distinct from digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  if target is not null then
    perform private.lock_dungeon_party_slot(target);
    perform private.lock_dungeon_party_slot(target+1);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=raids_command.operation_id;
  if found then
    if prior.request_digest is distinct from digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select * into g from public.gladiators x where x.owner_id=actor_id for update;
  if not found or not private.friend_eligible(g.id) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if target is not null then
    if now_ms>=target*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
    if target is distinct from private.schedule_effective_slot('afternoon',now_ms) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if action='cancel-raid' then
      select b.* into booked from private.raid_bookings b where b.owner_id=actor_id and b.slot_index=target
        and b.mode='solo' and b.status='planned' for update;
      if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
      if booked.version<>(command->>'expectedVersion')::numeric then return jsonb_build_object('ok',false,'code','conflict'); end if;
      update private.raid_bookings b set status='cancelled',version=b.version+1 where b.id=booked.id returning * into booked;
      delete from private.raid_slot_claims c where c.booking_id=booked.id;
    else
      if not private.raid_admission_enabled(target) then return jsonb_build_object('ok',false,'code','disabled'); end if;
      if g.level<27 then return jsonb_build_object('ok',false,'code','level-required'); end if;
      if not private.dungeon_party_active(g.id,now_ms) then return jsonb_build_object('ok',false,'code','not-found'); end if;
      reason:=private.raid_week_refusal(actor_id,target);
      if reason is not null then return jsonb_build_object('ok',false,'code',reason); end if;
      if private.raid_tournament_conflict(g.id,target) then return jsonb_build_object('ok',false,'code','tournament-conflict'); end if;
      if private.raid_slot_conflict(g.id,target,null) or private.raid_slot_conflict(g.id,target+1,null) or exists(
        select 1 from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target and b.status='planned')
        or exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
          where m.gladiator_id=g.id and m.slot_index=target and m.status='accepted' and p.status='open') then
        return jsonb_build_object('ok',false,'code','already-in-party'); end if;
      insert into private.raid_bookings(owner_id,gladiator_id,content,mode,slot_index,created_at_ms)
        values(actor_id,g.id,'ironwake-redoubt','solo',target,now_ms) returning * into booked;
      perform private.raid_add_claims(booked.id,g.id,target,booked.content);
    end if;
    value:=jsonb_build_object('slotIndex',target,'version',booked.version,'status',booked.status);
  else
    if action='accept-quest' then
      if g.level<27 then return jsonb_build_object('ok',false,'code','level-required'); end if;
      if not private.raid_admission_enabled(private.schedule_effective_slot('afternoon',now_ms)) then
        return jsonb_build_object('ok',false,'code','disabled'); end if;
      insert into private.raid_quest_progress(gladiator_id,accepted_at_ms) values(g.id,now_ms)
        on conflict(gladiator_id) do update set accepted_at_ms=excluded.accepted_at_ms
        where private.raid_quest_progress.accepted_at_ms is null;
    else
      select q.* into quest from private.raid_quest_progress q where q.gladiator_id=g.id for update;
      if quest.rescue_activity_id is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
      if quest.turned_in_at_ms is null then
        update private.raid_quest_progress q set turned_in_at_ms=now_ms where q.gladiator_id=g.id;
        perform private.set_title_count(g.id,'prince-tavin-rescued',1);
        perform private.award_titles(g.id,now_ms,quest.rescue_activity_id,'result',null);
      end if;
    end if;
    value:=jsonb_build_object('questStep',private.raid_quest_step(g.id));
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',value);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,command,digest,result);
  return result;
end $$;

create or replace function private.raid_settlement_input(activity uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('runId',r.id,'content',r.content,'mode',r.mode,'startSlotIndex',r.start_slot_index,
    'weekStartMs',r.week_start_ms,'questReady',m.quest_ready,'outcome',o.value,'afternoonActivityId',m.afternoon_activity_id,
    'runWon',coalesce(final.plan->'stages'->-1->'won'='true'::jsonb and
      final.plan->'stages'->-1->>'ordinal'=case when r.content='ironwake-redoubt' then '5' else '4' end,false),
    'rewards',case when r.content='cinder-aerie' and w.chest_activity_id is not null and w.chest_activity_id<>activity
      then '{"xp":0,"money":0,"loot":[]}'::jsonb else o.value->'rewards' end)
  from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
  join public.gladiators g on g.id=m.gladiator_id
  left join private.raid_weeks w on w.owner_id=g.owner_id and w.content=r.content and w.week_start_ms=r.week_start_ms
  cross join lateral (select private.raid_final_plan(r) as plan) final
  cross join lateral jsonb_array_elements(final.plan->'outcomes') o
  where (case when r.content='ironwake-redoubt' then m.evening_activity_id else m.afternoon_activity_id end)=activity
    and o.value->>'activityId'=m.afternoon_activity_id::text and o.value->>'gladiatorId'=m.gladiator_id::text
$$;

create or replace function private.raid_settlement_result(activity uuid,prepared jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; snapshot jsonb; info jsonb; gifts jsonb; applied jsonb;
  items jsonb:='[]'::jsonb; entry jsonb; overflow jsonb; skill jsonb; role_key text; previous integer; credit integer; next_level integer;
  member jsonb; middle_used integer; total_used integer; awarded_xp bigint; end_ms bigint; chest boolean; held public.potion_set_asides%rowtype;
begin
  select * into a from public.activities x where x.id=activity;
  select * into g from public.gladiators x where x.id=a.gladiator_id;
  info:=private.raid_settlement_input(activity);
  if info is null then return null; end if;
  gifts:=info->'rewards'; member:=info->'outcome';
  if prepared->'rewards' is distinct from gifts or
    prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if prepared->'progression' is distinct from private.pve30_apply_xp(g.level,g.xp,(gifts->>'xp')::bigint)
    or private.pve30_grant_valid(prepared->'grant',gifts->'loot') is not true
    or exists(select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') x
      where not exists(select 1 from public.item_instances i where i.id=(x->>'itemId')::uuid and i.gladiator_id=g.id
        and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')) then raise exception 'invalid raid rewards'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  -- XP past level 30 is not credited. The receipt shows the amount actually applied to progression.
  awarded_xp:=least((gifts->>'xp')::bigint,greatest(0,100*(30*29/2-g.level*(g.level-1)/2)-g.xp));
  update public.gladiators x set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where x.id=g.id;
  update public.wallets x set money=x.money+(gifts->>'money')::bigint+(applied->>'overflowMoney')::bigint where x.gladiator_id=g.id;
  for entry in select r.value from jsonb_array_elements(prepared->'grant'->'plan'->'retained') r loop
    items:=items||jsonb_build_array(private.json_project(entry,array['catalogId','catalogVersion','tier','rarity','quantity']));
  end loop;
  for entry in select r.value from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') r loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',entry->'quantity'));
  end loop;
  select coalesce(jsonb_agg(r.value||'{"catalogVersion":"v1"}'::jsonb),'[]') into overflow
    from jsonb_array_elements(applied->'overflow') r;
  chest:=(gifts->>'money')::int>0;
  select e.snapshot into snapshot from private.activity_snapshots e where e.activity_id=(info->>'afternoonActivityId')::uuid;
  if info->>'content'='cinder-aerie' then
    if chest then
      insert into private.raid_weeks as w(owner_id,content,week_start_ms,chest_activity_id)
        values(g.owner_id,'cinder-aerie',(info->>'weekStartMs')::bigint,a.id)
      on conflict(owner_id,content,week_start_ms) do update set chest_activity_id=excluded.chest_activity_id
        where w.chest_activity_id is null;
      if not found then raise exception 'duplicate Cinder Aerie chest'; end if;
    end if;
    if info->'questReady'='true'::jsonb and member->'bossEntered'='true'::jsonb and member->>'result'='victory' then
      update private.raid_quest_progress q set rescue_activity_id=a.id where q.gladiator_id=g.id
        and q.accepted_at_ms is not null and q.skychain_activity_id is not null and q.rescue_activity_id is null;
    end if;
    middle_used:=0;
    credit:=case when chest then 2*(jsonb_array_length(member->'won')-1)+4 else 0 end;
  else
    select (e->>'potionsUsed')::int into middle_used from private.raid_runs r
      cross join lateral jsonb_array_elements(r.afternoon->'carry'->'members') e
      where r.id=(info->>'runId')::uuid and e->>'gladiatorId'=g.id::text;
    credit:=jsonb_array_length(member->'won');
  end if;
  total_used:=(member->>'potionsUsed')::int-middle_used;
  select s.* into held from public.potion_set_asides s where s.activity_id=(info->>'afternoonActivityId')::uuid;
  if total_used<0 or total_used>coalesce(held.units,0) then raise exception 'invalid raid potion checkpoint'; end if;
  if private.consume_health_potions(g.id,total_used)<>total_used then raise exception 'missing reserved raid potions'; end if;
  delete from public.potion_set_asides s where s.activity_id=(info->>'afternoonActivityId')::uuid;
  delete from private.raid_slot_claims c where c.gladiator_id=g.id and c.slot_index=a.slot_index;
  role_key:=snapshot->'pve'->'role'->>'id';
  if credit>0 and role_key is not null then
    select x.xp into previous from private.pve_role_progress x where x.gladiator_id=g.id and x.role_id=role_key for update;
    previous:=coalesce(previous,0); credit:=least(10,credit,100-previous);
    if credit>0 then
      insert into private.pve_role_progress(gladiator_id,role_id,xp) values(g.id,role_key,previous+credit)
        on conflict(gladiator_id,role_id) do update set xp=excluded.xp;
      next_level:=private.pve_role_level(previous+credit);
      skill:=jsonb_build_object('roleId',role_key,'amount',credit,'level',next_level,'leveledUp',next_level>private.pve_role_level(previous));
    end if;
  end if;
  end_ms:=a.ends_at_ms;
  return jsonb_build_object('result',member->'result','success',member->>'result'='victory',
    'raid',private.json_project(info,array['content','mode','startSlotIndex'])||jsonb_build_object('chest',chest,
      'chestStatus',case when chest then 'opened' when info->'runWon'='false'::jsonb then 'lost'
        when member->'bossEntered'='false'::jsonb then 'missed-boss' else 'already-opened' end),
    'rewards',jsonb_build_object('money',gifts->'money','xp',awarded_xp,'renown',0,'attributePoints',0,
      'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)
      ||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<end_ms+604800000
      then jsonb_build_object('state','available','expiresAtMs',end_ms+604800000) else jsonb_build_object('state','expired') end)
    ||case when skill is null then '{}'::jsonb else jsonb_build_object('roleXp',skill) end
    ||case when snapshot->'pve'->'gearFallback'='true'::jsonb then '{"pveGearFallback":true}'::jsonb else '{}'::jsonb end;
end $$;

create or replace function private.raid_is_afternoon_checkpoint(activity uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
    where m.afternoon_activity_id=activity and r.content='ironwake-redoubt')
$$;

create or replace function private.raid_checkpoint_afternoon(activity uuid) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare member uuid; used integer; held integer; available integer;
begin
  select m.gladiator_id,(o->>'potionsUsed')::int into member,used from private.raid_run_members m
    join private.raid_runs r on r.id=m.run_id cross join lateral jsonb_array_elements(r.afternoon->'carry'->'members') o
    where m.afternoon_activity_id=activity and o->>'activityId'=activity::text and r.content='ironwake-redoubt';
  if not found then raise exception 'missing raid afternoon plan'; end if;
  select s.units into held from public.potion_set_asides s where s.activity_id=activity;
  available:=coalesce(held,0)-used;
  if available<0 or private.consume_health_potions(member,used)<>used then raise exception 'invalid raid afternoon potion hold'; end if;
  if available=0 then delete from public.potion_set_asides s where s.activity_id=activity;
  else update public.potion_set_asides s set units=available where s.activity_id=activity; end if;
end $$;

create or replace function public.raids_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare gid uuid; slot bigint; week_ms bigint; book jsonb; active uuid; history jsonb; raid_week private.raid_weeks%rowtype;
  aerie_week private.raid_weeks%rowtype; now_ms bigint:=private.planning_now_ms(); rested text;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into gid from public.gladiators g where g.owner_id=actor_id;
  if not found or not private.friend_eligible(gid) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  slot:=private.schedule_effective_slot('afternoon',now_ms); week_ms:=private.pve30_week_start(slot);
  select * into raid_week from private.raid_weeks w where w.owner_id=actor_id and w.content='ironwake-redoubt' and w.week_start_ms=week_ms;
  select * into aerie_week from private.raid_weeks w where w.owner_id=actor_id and w.content='cinder-aerie' and w.week_start_ms=week_ms;
  select jsonb_build_object('content',b.content,'mode',b.mode,'slotIndex',b.slot_index,'version',coalesce(p.version,b.version)) into book
    from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    left join private.dungeon_parties p on p.id=b.party_id where c.gladiator_id=gid and c.slot_index=slot
      and b.slot_index=slot and b.status='planned';
  select coalesce(m.evening_activity_id,m.afternoon_activity_id) into active
    from private.raid_run_members m join private.raid_runs r on r.id=m.run_id join public.activities a on a.id=m.afternoon_activity_id
    left join public.activities terminal on terminal.id=case when r.content='ironwake-redoubt' then m.evening_activity_id else a.id end
    where m.gladiator_id=gid and a.published_at_ms is not null and terminal.status is distinct from 'completed'
    order by r.start_slot_index desc limit 1;
  select coalesce(jsonb_agg(x.result order by x.slot_index desc),'[]') into history from (
    select a.slot_index,jsonb_build_object('activityId',a.id,'content',a.summary->'raid'->'content','mode',a.summary->'raid'->'mode',
      'startSlotIndex',a.summary->'raid'->'startSlotIndex','result',a.summary->'result','chestStatus',a.summary->'raid'->'chestStatus',
      'rewards',private.json_project(a.summary->'rewards',array['xp','money','overflowSalvage','boundOverflow'])
        ||jsonb_build_object('loot',a.summary->'rewards'->'items'),
      'replayExpiresAtMs',a.ends_at_ms+604800000) as result
    from public.activities a where a.gladiator_id=gid and a.status='completed' and a.resolved_kind='raid'
      and a.summary ? 'raid' and a.settled_at_ms<=now_ms
    order by a.slot_index desc limit 20) x;
  select case when a.requested->>'content'='ironwake-redoubt' then 'raid' else 'aerie' end into rested
    from public.activities a where a.gladiator_id=gid and a.slot_index between now_ms/4800000-1 and now_ms/4800000
      and a.requested->>'kind'='raid' and a.fallback and a.resolved_kind='rest' and a.published_at_ms<=now_ms
    order by a.slot_index desc limit 1;
  if not private.raid_admission_enabled(slot) and book is null and active is null and history='[]'::jsonb
    then return jsonb_build_object('ok',false,'code','disabled'); end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('slotIndex',slot,'weekStartMs',week_ms,'resetAtMs',week_ms+604800000,
    'raid',jsonb_build_object('startsUsed',coalesce(raid_week.starts_used,0),
      'cleared',coalesce(raid_week.cleared and raid_week.attempt_reveals_at_ms<=now_ms,false)),
    'aerie',jsonb_build_object('chestTaken',aerie_week.chest_activity_id is not null),
    'booking',book,'questStep',private.raid_quest_step(gid),'activeActivityId',active,'results',history,'rested',rested));
end $$;

create or replace function public.raid_run_read(actor_id uuid,activity_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare r private.raid_runs%rowtype; end_ms bigint; now_ms bigint:=private.planning_now_ms(); result jsonb; history jsonb;
  state text;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select x.* into r from private.raid_run_members m join private.raid_runs x on x.id=m.run_id
    join public.activities a on a.id=m.afternoon_activity_id join public.gladiators g on g.id=m.gladiator_id
    where g.owner_id=actor_id and raid_run_read.activity_id in (m.afternoon_activity_id,m.evening_activity_id)
      and a.published_at_ms is not null and a.starts_at_ms<=now_ms;
  if not found then return jsonb_build_object('ok',false,'code',case when exists(
    select 1 from public.activities a join public.gladiators g on g.id=a.gladiator_id
      where a.id=raid_run_read.activity_id and g.owner_id=actor_id and a.resolved_kind='raid'
        and a.published_at_ms<=now_ms and now_ms>=a.ends_at_ms+604800000
    ) then 'replay-expired' else 'not-found' end); end if;
  end_ms:=(r.start_slot_index+case when r.content='ironwake-redoubt' then 2 else 1 end)*4800000;
  if now_ms>=end_ms+604800000 then return jsonb_build_object('ok',false,'code','replay-expired'); end if;
  select coalesce(jsonb_agg(case when visible.in_fight_ms>=(s.value->'log'->>'durationMs')::int then s.value
    else s.value||jsonb_build_object('won',null,'cues',(
      select coalesce(jsonb_agg(c.value order by c.n),'[]') from jsonb_array_elements(s.value->'cues') with ordinality c(value,n)
      where (c.value->>'elapsedMs')::int<=visible.in_fight_ms),
      'log',((s.value->'log')-array['winnerSide','victoryReason','tieBreakReason','finalHp'])||jsonb_build_object('durationMs',120000,'events',(
        select coalesce(jsonb_agg(e.value order by e.n),'[]') from jsonb_array_elements(s.value->'log'->'events') with ordinality e(value,n)
        where (e.value->>'elapsedMs')::int<=visible.in_fight_ms))) end order by (s.value->>'ordinal')::int),'[]') into history
    from jsonb_array_elements(coalesce(r.afternoon->'stages','[]')||coalesce(r.evening->'stages','[]')) s
    cross join lateral (select now_ms-r.start_slot_index*4800000-(s.value->>'offsetMs')::int as in_fight_ms) visible
    where visible.in_fight_ms>=0;
  if now_ms>=end_ms then
    result:=private.raid_final_plan(r);
    if result is not null then state:=case when result->'stages'->-1->'won'='true'::jsonb
      and result->'stages'->-1->>'ordinal'=(case when r.content='ironwake-redoubt' then '5' else '4' end)
      then 'victory' else 'defeat' end; end if;
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('activityId',activity_id,'runId',r.id,
    'content',r.content,'mode',r.mode,'startSlotIndex',r.start_slot_index,'stage',coalesce(state,'active'),'stages',history,'endAtMs',end_ms));
end $$;

create or replace function private.dungeon_party_required_level(dungeon text) returns integer
language sql immutable security invoker set search_path='' as $$
  select coalesce(private.raid_level(dungeon),private.pve30_dungeon_level(dungeon,'v4'))
$$;

create or replace function private.boundary_apply_changes(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; starts_at bigint:=target*4800000;
  idle_ms bigint:=(private.idle_rules()->>'afterMs')::bigint;
begin
  select * into b from private.boundaries where slot_index=target for update;
  if not b.members_frozen then
    -- A never-started character whose creation committed after an earlier cohort froze joins this cohort; its
    -- orientation simply extends to this cutoff. A participating straggler is an inconsistency for the operator.
    for m in select g.id,g.owner_id from public.gladiators g where g.processed_slot_index<target-1
      and not exists(select 1 from public.activities a where a.gladiator_id=g.id) order by g.id loop
      perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
      update public.gladiators set processed_slot_index=target-1,orientation_end_ms=target*4800000
        where id=m.id and processed_slot_index<target-1;
    end loop;
    if exists(select 1 from public.gladiators where processed_slot_index<target-1) then return 'straggler'; end if;
    -- Task 23.8: a character whose owner's last signal (or its creation, when later) is RULES_V1.idle before this boundary's
    -- scheduled start rests at home instead of joining the cohort. Each one the first read finds idle is read again under its
    -- owner's rate lock (consume_command_rate's), so a signal committed while the boundary waited counts.
    for m in select g.id,g.owner_id from public.gladiators g left join private.owner_signals s on s.owner_id=g.owner_id
      where g.processed_slot_index=target-1 and not exists(select 1 from private.bots bot where bot.gladiator_id=g.id)
        and starts_at-greatest(s.last_signal_ms,g.created_at_ms)>=idle_ms
        and (target%3<>2 or not private.raid_continuing(g.id,target)) order by g.id loop
      perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,1));
      if (select starts_at-greatest(s.last_signal_ms,g.created_at_ms) from public.gladiators g
        left join private.owner_signals s on s.owner_id=g.owner_id where g.id=m.id)>=idle_ms then
        -- A rest that reached the previous slot continues; any other starts here, without a signal.
        insert into public.character_rests as r(gladiator_id,since_slot,through_slot,signalled_at_ms) values(m.id,target,target,null)
          on conflict (gladiator_id) do update set since_slot=case when r.through_slot=target-1 then r.since_slot else excluded.since_slot end,
            signalled_at_ms=case when r.through_slot=target-1 then r.signalled_at_ms end,through_slot=excluded.through_slot;
      end if;
    end loop;
    insert into private.boundary_members(slot_index,gladiator_id,owner_id)
      select target,g.id,g.owner_id from public.gladiators g where g.processed_slot_index=target-1
        and not exists(select 1 from private.bots bot where bot.gladiator_id=g.id)
        and not exists(select 1 from public.character_rests r where r.gladiator_id=g.id and r.through_slot=target)
      on conflict do nothing;
    perform private.freeze_bot_duty(target);
    insert into private.boundary_members(slot_index,gladiator_id,owner_id)
      select target,g.id,g.owner_id from private.bot_slot_duty d join public.gladiators g on g.id=d.gladiator_id
      where d.slot_index=target and d.directive<>'off-duty' on conflict do nothing;
    update private.boundaries set members_frozen=true,member_count=(select count(*) from private.boundary_members where slot_index=target)
      where slot_index=target;
  end if;
  for m in select bm.gladiator_id,bm.owner_id from private.boundary_members bm where bm.slot_index=target order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    perform 1 from public.gladiators where id=m.gladiator_id for update;
    -- Repeat-safe: an already-applied or later-effective pending build returns false.
    perform private.apply_pending_build(m.gladiator_id,target);
  end loop;
  return null;
end $$;

create or replace function private.safe_pve_log(value jsonb,frozen_roles jsonb,party boolean,aerie_boss boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  p jsonb; e jsonb; info jsonb; frozen jsonb; extension jsonb; projected jsonb;
  extensions jsonb[]:='{}'::jsonb[]; public_events jsonb[]:='{}'::jsonb[]; base_events jsonb[]:='{}'::jsonb[];
  ids text[]:='{}'::text[]; sides integer[]:='{}'::integer[]; roles text[]:='{}'::text[];
  abilities text[]:='{}'::text[]; attack_elements text[]:='{}'::text[]; stances text[]:='{}'::text[];
  maxima numeric[]:='{}'::numeric[]; live_hp numeric[]:='{}'::numeric[]; group_hp numeric[];
  intervals numeric[]:='{}'::numeric[]; casts numeric[]:='{}'::numeric[];
  cast_targets integer[]:='{}'::integer[]; linked_count integer[]:='{}'::integer[];
  sides_hp numeric[]:=array[0::numeric,0::numeric]; sides_max numeric[]:=array[0::numeric,0::numeric];
  unit_count integer; event_count integer; seat_index integer:=0; unit_side integer; event_index integer:=0;
  attacker integer; defender integer; source integer; winner integer; expected_element text;
  elapsed numeric; previous_ms numeric:=0; duration numeric; delta numeric; damage numeric; after_hp numeric;
  last_kind text; last_defender integer; reason text;
begin
  if jsonb_typeof(value) is distinct from 'object' or value->>'pveVersion' is distinct from 'pve-v1'
    or coalesce(value->>'rulesVersion','') not in ('v3','v4') or jsonb_typeof(frozen_roles) is distinct from 'object'
    or jsonb_typeof(value->'events') is distinct from 'array' or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'finalHp') is distinct from 'array' or octet_length(value::text)>4200000
    or not private.safe_integer(value->'durationMs') then
    raise exception 'invalid PvE log' using errcode='22023';
  end if;
  unit_count:=jsonb_array_length(value->'participants'); event_count:=jsonb_array_length(value->'events');
  duration:=(value->>'durationMs')::numeric;
  if unit_count not between 2 and (case when party then 12 else 2 end)
    or jsonb_array_length(value->'finalHp')<>unit_count or event_count not between 1 and 9520 or duration>120000 then
    raise exception 'invalid PvE log bounds' using errcode='22023';
  end if;

  for p in select * from jsonb_array_elements(value->'participants') loop
    if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'id') is distinct from 'string'
      or p->>'id'='' or p->>'id'=any(ids) or not private.safe_integer(p->'maxHealth',1)
      or not private.safe_integer(p->'initialHealth',1) or not private.safe_integer(p->'attackIntervalMs',250)
      or (p->>'initialHealth')::numeric>(p->>'maxHealth')::numeric
      or (party and not coalesce(p->'side' in ('0'::jsonb,'1'::jsonb),false)) then
      raise exception 'invalid PvE participant' using errcode='22023';
    end if;
    unit_side:=case when party then (p->>'side')::integer else seat_index end;
    frozen:=frozen_roles->(p->>'id');
    if (unit_side=0 and (not party or p->>'role'='gladiator')) then
      if p->>'gladiatorId' is distinct from p->>'id' or frozen is null
        or p->'pveRole' is distinct from nullif(frozen,'null'::jsonb)
        or (frozen is distinct from 'null'::jsonb and not private.pve_valid_role(frozen)) then
        raise exception 'PvE role differs from frozen selection' using errcode='22023';
      end if;
    elsif p ? 'pveRole' or frozen is not null then
      raise exception 'unexpected PvE role' using errcode='22023';
    end if;
    if p ? 'elements' then
      info:=p->'elements';
      if jsonb_typeof(info) is distinct from 'object' or info-array['attack','resistances']<>'{}'::jsonb
        or (party and p->>'role' in ('bot','hireling')) then
        raise exception 'invalid PvE elements' using errcode='22023';
      end if;
      if info ? 'attack' and (jsonb_typeof(info->'attack') is distinct from 'object'
        or (info->'attack')-array['element','basisPoints']<>'{}'::jsonb
        or coalesce(info->'attack'->>'element','') not in ('ember','frost','storm')
        or not private.safe_integer(info->'attack'->'basisPoints',1)
        or (info->'attack'->>'basisPoints')::numeric>10000) then
        raise exception 'invalid PvE attack profile' using errcode='22023';
      end if;
      if info ? 'resistances' then
        if jsonb_typeof(info->'resistances') is distinct from 'object' then
          raise exception 'invalid PvE resistance profile' using errcode='22023';
        end if;
        if exists(select 1 from jsonb_each(info->'resistances') r
          where r.key not in ('ember','frost','storm') or (r.value<>'-1500'::jsonb and
            (not private.safe_integer(r.value) or case when jsonb_typeof(r.value)='number' then r.value::numeric>3500 else true end))) then
          raise exception 'invalid PvE resistance' using errcode='22023';
        end if;
      end if;
    end if;
    ids:=array_append(ids,p->>'id'); sides:=array_append(sides,unit_side);
    roles:=array_append(roles,p->>'role'); stances:=array_append(stances,p->>'stance');
    abilities:=array_append(abilities,p->'pveRole'->>'ability');
    attack_elements:=array_append(attack_elements,p->'elements'->'attack'->>'element');
    maxima:=array_append(maxima,(p->>'maxHealth')::numeric); live_hp:=array_append(live_hp,(p->>'initialHealth')::numeric);
    intervals:=array_append(intervals,(p->>'attackIntervalMs')::numeric);
    casts:=array_append(casts,null::numeric); cast_targets:=array_append(cast_targets,null::integer); linked_count:=array_append(linked_count,0);
    extensions:=array_append(extensions,private.json_project(p,array['pveRole','elements']));
    seat_index:=seat_index+1;
  end loop;

  group_hp:=live_hp;
  for e in select * from jsonb_array_elements(value->'events') loop
    if jsonb_typeof(e) is distinct from 'object' or e->'sequence' is distinct from to_jsonb(event_index)
      or not private.safe_integer(e->'elapsedMs') then raise exception 'invalid PvE event' using errcode='22023'; end if;
    elapsed:=(e->>'elapsedMs')::numeric;
    if elapsed<previous_ms or elapsed>duration then raise exception 'invalid PvE event time' using errcode='22023'; end if;
    if elapsed>previous_ms then group_hp:=live_hp; end if;
    extension:='{}'::jsonb;
    if e->>'kind'='ability' then
      source:=array_position(ids,e->>'casterId');
      if event_index=event_count-1 or source is null or sides[source]<>0 or group_hp[source]<=0
        or abilities[source] is null or e->>'ability' is distinct from abilities[source]
        or elapsed<2*intervals[source] or mod(elapsed,intervals[source])<>0
        or (casts[source] is not null and elapsed-casts[source]<7000)
        or e-array['kind','sequence','elapsedMs','casterId','ability','targetId']<>'{}'::jsonb then
        raise exception 'invalid PvE cast' using errcode='22023';
      end if;
      defender:=array_position(ids,e->>'targetId');
      if abilities[source] in ('longshot','split-shot') then
        if defender is null or sides[defender]<>1 or group_hp[defender]<=0
          or (abilities[source]='split-shot' and not exists(select 1 from generate_subscripts(ids,1) u(i)
            where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0)) then
          raise exception 'invalid PvE ranged target' using errcode='22023';
        end if;
      elsif e ? 'targetId' then raise exception 'unexpected PvE cast target' using errcode='22023';
      end if;
      casts[source]:=elapsed; cast_targets[source]:=defender; linked_count[source]:=0;
      public_events:=array_append(public_events,e);
    else
      if event_index=event_count-1 then
        if e->>'kind' is distinct from 'victory' or elapsed<>duration
          or e->>'reason' is distinct from value->>'victoryReason'
          or (party and e->'winnerSide' is distinct from value->'winnerSide')
          or (not party and (e->'winnerId' is distinct from value->'winnerId'
            or e->>'loserId' is distinct from ids[3-array_position(ids,value->>'winnerId')])) then
          raise exception 'invalid PvE victory' using errcode='22023';
        end if;
      elsif e->>'kind'='potion' then
        defender:=array_position(ids,e->>'drinkerId');
        if defender is null or sides[defender]<>0 or last_kind is distinct from 'attack'
          or defender is distinct from last_defender or elapsed<>previous_ms
          or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1)
          or (e->>'healthBefore')::numeric is distinct from live_hp[defender]
          or (e->>'healthAfter')::numeric>maxima[defender] then
          raise exception 'invalid PvE drink' using errcode='22023';
        end if;
        live_hp[defender]:=(e->>'healthAfter')::numeric;
      elsif e->>'kind'='attack' then
        attacker:=array_position(ids,e->>'attackerId'); defender:=array_position(ids,e->>'defenderId');
        if attacker is null or defender is null or sides[attacker]=sides[defender]
          or group_hp[attacker]<=0 or group_hp[defender]<=0
          or (not party and e ?| array['sweep','targetReason']) or not private.safe_integer(e->'damage')
          or not private.safe_integer(e->'healthBefore') or not private.safe_integer(e->'healthAfter') then
          raise exception 'invalid PvE attack' using errcode='22023';
        end if;
        damage:=(e->>'damage')::numeric; after_hp:=(e->>'healthAfter')::numeric;
        if (e->>'healthBefore')::numeric is distinct from live_hp[defender]
          or after_hp<>greatest(0,live_hp[defender]-damage) or (e->'hit'='false'::jsonb and
            (damage<>0 or e->'critical'<>'false'::jsonb or e ?| array['elemental','protection']))
          or e->'evade' is distinct from to_jsonb(e->'hit'='false'::jsonb)
          or e->'defend' is distinct from to_jsonb(e->'hit'='true'::jsonb and stances[defender]='defensive')
          or (roles[attacker]='major' and damage>floor(maxima[defender]*0.3)) then
          raise exception 'invalid PvE health transition' using errcode='22023';
        end if;
        expected_element:=attack_elements[attacker];
        -- Veyr has a temporary Ember attack profile only for the fourth turn of the authored six-turn pattern.
        if aerie_boss and party and sides[attacker]=1 and roles[attacker]='major' and ids[attacker]='enemy:3:0'
          and e->'sweep'='true'::jsonb and mod(elapsed,6*intervals[attacker])=4*intervals[attacker] then
          expected_element:='ember';
        end if;
        if e ? 'pveAbility' then
          info:=e->'pveAbility'; source:=array_position(ids,info->>'sourceId');
          if jsonb_typeof(info) is distinct from 'object' or info-array['sourceId','ability']<>'{}'::jsonb
            or source is null or sides[source]<>sides[attacker] or casts[source] is null
            or abilities[source] is null or info->>'ability' is distinct from abilities[source] then
            raise exception 'invalid linked PvE attack' using errcode='22023';
          end if;
          delta:=elapsed-casts[source];
          case abilities[source]
            when 'rally' then
              if delta not between 0 and 3999 then raise exception 'expired rally' using errcode='22023'; end if;
            when 'longshot','split-shot' then
              if source<>attacker or delta<>0 or linked_count[source]>=(case when abilities[source]='longshot' then 1 else 2 end)
                or ((linked_count[source]=0) is distinct from (defender=cast_targets[source])) then
                raise exception 'invalid linked ranger hit' using errcode='22023';
              end if;
              linked_count[source]:=linked_count[source]+1;
            when 'call-ember-spirit','call-frost-spirit' then
              if source<>attacker or delta<>(linked_count[source]+1)*1000 or linked_count[source]>=2
                or e->'critical' is distinct from 'false'::jsonb then
                raise exception 'invalid linked spirit hit' using errcode='22023';
              end if;
              linked_count[source]:=linked_count[source]+1;
              expected_element:=case when abilities[source]='call-ember-spirit' then 'ember' else 'frost' end;
            else raise exception 'invalid PvE attack ability' using errcode='22023';
          end case;
        end if;
        if e ? 'elemental' then
          info:=e->'elemental';
          if jsonb_typeof(info) is distinct from 'object' or info-array['element','damage']<>'{}'::jsonb
            or e->'hit' is distinct from 'true'::jsonb or expected_element is null
            or info->>'element' is distinct from expected_element or not private.safe_integer(info->'damage')
            or (info->>'damage')::numeric>damage
            or (e->'pveAbility'->>'ability' in ('call-ember-spirit','call-frost-spirit') and info->'damage'<>e->'damage') then
            raise exception 'invalid PvE elemental component' using errcode='22023';
          end if;
        elsif expected_element is not null and e->'hit'='true'::jsonb then
          raise exception 'missing PvE elemental component' using errcode='22023';
        end if;
        if e ? 'protection' then
          info:=e->'protection'; source:=array_position(ids,info->>'sourceId');
          if jsonb_typeof(info) is distinct from 'object' or info-array['sourceId','ability','prevented']<>'{}'::jsonb
            or source is null or sides[source]<>sides[defender] or sides[source]<>0 or casts[source] is null
            or e->'hit' is distinct from 'true'::jsonb or not private.safe_integer(info->'prevented',1)
            or coalesce(info->>'ability','') not in ('stand-firm','shield-line','ward')
            or info->>'ability' is distinct from abilities[source]
            or (abilities[source]='stand-firm' and (source<>defender or elapsed-casts[source]>=2500))
            or (abilities[source]='shield-line' and e->'sweep' is distinct from 'true'::jsonb)
            or elapsed-casts[source]>=4000
            or (roles[attacker]='major' and damage+(info->>'prevented')::numeric>floor(maxima[defender]*0.3)) then
            raise exception 'invalid PvE protection' using errcode='22023';
          end if;
        end if;
        live_hp[defender]:=after_hp; last_defender:=defender;
        extension:=private.json_project(e,array['elemental','pveAbility','protection']);
      else raise exception 'invalid PvE event kind' using errcode='22023';
      end if;
      if e->>'kind'<>'attack' and e ?| array['pveAbility','elemental','protection'] then
        raise exception 'invalid PvE event extension' using errcode='22023';
      end if;
      base_events:=array_append(base_events,(e-array['elemental','pveAbility','protection'])
        ||jsonb_build_object('sequence',cardinality(base_events)));
      public_events:=array_append(public_events,extension);
    end if;
    last_kind:=e->>'kind'; event_index:=event_index+1; previous_ms:=elapsed;
  end loop;

  if value->'finalHp' is distinct from to_jsonb(live_hp) then raise exception 'invalid PvE final health' using errcode='22023'; end if;
  for i in 1..unit_count loop
    sides_hp[sides[i]+1]:=sides_hp[sides[i]+1]+live_hp[i];
    sides_max[sides[i]+1]:=sides_max[sides[i]+1]+maxima[i];
  end loop;
  winner:=case when party and value->'winnerSide' in ('0'::jsonb,'1'::jsonb) then (value->>'winnerSide')::integer+1
    when not party then array_position(ids,value->>'winnerId') end;
  if winner is null or sides_max[1]=0 or sides_max[2]=0 then raise exception 'invalid PvE winner' using errcode='22023'; end if;
  reason:=value->>'victoryReason';
  if (reason='defeat' and (sides_hp[winner]=0 or sides_hp[3-winner]<>0 or value->'tieBreakReason' is distinct from 'null'::jsonb))
    or (reason='health-fraction' and (sides_hp[3-winner]=0 or sides_hp[winner]*sides_max[3-winner]<=sides_hp[3-winner]*sides_max[winner]
      or value->'tieBreakReason' is distinct from 'null'::jsonb))
    or (reason='tie-break' and (sides_hp[1]*sides_max[2]<>sides_hp[2]*sides_max[1] or value->>'tieBreakReason' is distinct from
      (case when sides_hp[1]=0 then 'simultaneous-defeat' else 'equal-health-fraction' end))) then
    raise exception 'inconsistent PvE win reason' using errcode='22023';
  end if;

  begin
    projected:=(value-'pveVersion')||jsonb_build_object('events',base_events,'participants',(
      select jsonb_agg(p0.value-array['pveRole','elements'] order by p0.n)
      from jsonb_array_elements(value->'participants') with ordinality p0(value,n)));
    if party then projected:=private.safe_party_log(projected); else projected:=private.safe_battle_log(projected); end if;
  exception when raise_exception then raise exception 'invalid PvE battle fields' using errcode='22023';
  end;
  return projected||jsonb_build_object('pveVersion','pve-v1','participants',(
    select jsonb_agg(p0.value||extensions[p0.n] order by p0.n)
    from jsonb_array_elements(projected->'participants') with ordinality p0(value,n)), 'events',(
    select jsonb_agg(case when public_events[e0.n]->>'kind'='ability' then public_events[e0.n]
      else projected->'events'->(e0.base_index::integer-1)||public_events[e0.n]||jsonb_build_object('sequence',e0.n-1) end order by e0.n)
    from (select n,count(*) filter(where public_events[n]->>'kind' is distinct from 'ability') over(order by n) as base_index
      from generate_subscripts(public_events,1) u(n)) e0));
end $$;

drop trigger if exists titles_on_ledger on public.wallet_ledger;

create trigger titles_on_ledger after insert on public.wallet_ledger for each row
  when (new.money_delta>0 and new.reason in ('expedition','arena','tournament','dungeon','season','npc-sale','raid'))
  execute function private.titles_on_ledger();

create or replace function private.title_measures(gid uuid, at_ms bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select '{"expeditions-won":0,"woodland-won":0,"outpost-won":0,"mountain-won":0,"trainings":0,"arena-wins":0,"arena-streak":0,
      "arena-best-streak":0,"tournament-finals":0,"tournament-wins":0,"season-top-three":0,"season-firsts":0,"gold-v1":0,"gold-v2":0,
      "dungeon-clears":0,"wolf-den-clears":0,"raider-stronghold-clears":0,"troll-hall-clears":0,
      "items-owned":0,"rare-items":0,"tiers-of-one":0,"rarities-of-one":0,"prince-tavin-rescued":0}'::jsonb
    ||coalesce((select jsonb_object_agg(c.counter,c.value) from public.title_counters c where c.gladiator_id=g.id),'{}'::jsonb)
    ||jsonb_build_object(
      'gold-earned',coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v2'),0)
        +coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v1'),0)/4,
      'days-in-camp',floor((title_measures.at_ms-g.created_at_ms)::numeric/86400000)::bigint,
      'founder',case when g.created_at_ms<private.founder_cutoff_ms()
        and not exists(select 1 from private.bots r where r.gladiator_id=g.id) then 1 else 0 end,
      'banner',case when exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner') then 1 else 0 end)
  from public.gladiators g where g.id=title_measures.gid
$$;

revoke all on function
  private.raid_level(text),
  private.raid_final_plan(private.raid_runs),
  private.raid_accept_segment(uuid, jsonb),
  private.raid_admission_enabled(bigint),
  private.raid_week_refusal(uuid, bigint),
  private.raid_slot_conflict(uuid, bigint, uuid),
  private.raid_tournament_conflict(uuid, bigint),
  private.raid_add_claims(uuid, uuid, bigint, text),
  private.raid_party_changed(),
  private.raid_continuing(uuid, bigint),
  private.raid_ready(uuid, jsonb, bigint),
  private.raid_start_bookings(bigint),
  private.raid_segment_input(private.raid_runs, integer),
  private.raid_prepare_jobs(uuid, uuid),
  private.raid_member_changed(),
  private.raid_quest_step(uuid),
  private.raid_skychain_proof(uuid, uuid),
  private.raid_record_skychain(),
  public.raids_command(uuid, uuid, jsonb),
  private.raid_settlement_input(uuid),
  private.raid_settlement_result(uuid, jsonb),
  private.raid_is_afternoon_checkpoint(uuid),
  private.raid_checkpoint_afternoon(uuid),
  public.raids_read(uuid),
  public.raid_run_read(uuid, uuid),
  private.safe_pve_log(jsonb, jsonb, boolean, boolean)
  from public,anon,authenticated,service_role;

grant execute on function
  private.raid_level(text),
  private.raid_final_plan(private.raid_runs),
  private.raid_accept_segment(uuid, jsonb),
  private.raid_admission_enabled(bigint),
  private.raid_week_refusal(uuid, bigint),
  private.raid_slot_conflict(uuid, bigint, uuid),
  private.raid_tournament_conflict(uuid, bigint),
  private.raid_add_claims(uuid, uuid, bigint, text),
  private.raid_continuing(uuid, bigint),
  private.raid_ready(uuid, jsonb, bigint),
  private.raid_start_bookings(bigint),
  private.raid_segment_input(private.raid_runs, integer),
  private.raid_prepare_jobs(uuid, uuid),
  private.raid_quest_step(uuid),
  private.raid_skychain_proof(uuid, uuid),
  public.raids_command(uuid, uuid, jsonb),
  private.raid_settlement_input(uuid),
  private.raid_settlement_result(uuid, jsonb),
  private.raid_is_afternoon_checkpoint(uuid),
  private.raid_checkpoint_afternoon(uuid),
  public.raids_read(uuid),
  public.raid_run_read(uuid, uuid),
  private.safe_pve_log(jsonb, jsonb, boolean, boolean)
  to service_role;

notify pgrst,'reload schema';

-- supabase/sql/51-hard-mode.sql
do $$
begin
  if to_regclass('private.schedule_rotations') is null or to_regclass('private.cosmetic_events') is null
    or to_regclass('private.raid_bookings') is null then
    raise exception 'Hard mode requires SQL48 rotations, SQL49 crossovers and SQL50 raids';
  end if;
end $$;

alter table private.deep_bookings add column if not exists difficulty text;
alter table private.deep_bookings drop constraint if exists deep_bookings_difficulty_check,
  add constraint deep_bookings_difficulty_check check (difficulty='hard');

grant update (difficulty) on private.deep_bookings to service_role;

alter table private.dungeon_parties add column if not exists difficulty text;

alter table private.dungeon_parties drop constraint if exists dungeon_parties_difficulty_check,
  add constraint dungeon_parties_difficulty_check
  check (difficulty is null or (difficulty='hard' and dungeon_id not in ('ironwake-redoubt','cinder-aerie')));

create table if not exists private.hard_mode_unlocks (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  content_key text not null constraint hard_mode_unlocks_content_key_check check (content_key in ('15','20','25','30','wolf-den','raider-stronghold','troll-hall',
    'siltgate-cistern','ashvault-foundry','skychain-bastion')),
  primary key (gladiator_id,content_key)
);

create table if not exists private.hard_mode_dungeon_claims (
  owner_id uuid not null references auth.users(id) on delete cascade,
  week_start_ms bigint not null,
  primary key (owner_id,week_start_ms)
);

alter table private.hard_mode_unlocks enable row level security;

alter table private.hard_mode_dungeon_claims enable row level security;

revoke all on private.hard_mode_unlocks,private.hard_mode_dungeon_claims from public,anon,authenticated,service_role;

grant select,insert on private.hard_mode_unlocks,private.hard_mode_dungeon_claims to service_role;

drop policy if exists backend_read on private.hard_mode_unlocks;

drop policy if exists backend_write on private.hard_mode_unlocks;

drop policy if exists backend_read on private.hard_mode_dungeon_claims;

drop policy if exists backend_write on private.hard_mode_dungeon_claims;

create policy backend_read on private.hard_mode_unlocks for select to service_role using (true);

create policy backend_write on private.hard_mode_unlocks for insert to service_role with check (true);

create policy backend_read on private.hard_mode_dungeon_claims for select to service_role using (true);

create policy backend_write on private.hard_mode_dungeon_claims for insert to service_role with check (true);

create or replace function private.hard_mode_content_key(kind text,summary jsonb) returns text
language sql immutable security invoker set search_path='' as $$
  select case when summary->'success'='true' and summary->>'result'='victory' then
    case when kind='deep' and not (summary->'deep' ? 'difficulty') then summary->'deep'->>'depth'
      when kind='dungeon' and not (summary->'dungeon' ? 'difficulty')
        and summary->'dungeon'->'terminalFight'='4' and summary->'dungeon'->'partyWon'='true'
        then summary->'dungeon'->>'id' end end
$$;

create or replace function private.hard_mode_record_clear() returns trigger
language plpgsql volatile security invoker set search_path='' as $$
declare content text;
begin
  if new.status='completed' and old.status is distinct from 'completed'
    and not coalesce(new.requested ? 'difficulty',false) then
    content:=private.hard_mode_content_key(new.resolved_kind,new.summary);
    if content is not null and not exists(select 1 from private.bots b where b.gladiator_id=new.gladiator_id) then
      insert into private.hard_mode_unlocks(gladiator_id,content_key) values(new.gladiator_id,content) on conflict do nothing;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists hard_mode_normal_clear on public.activities;

create trigger hard_mode_normal_clear after update of status on public.activities
for each row when (new.resolved_kind in ('deep','dungeon')) execute function private.hard_mode_record_clear();

insert into private.hard_mode_unlocks(gladiator_id,content_key)
  select a.gladiator_id,win.content from public.activities a
  join private.settled_slots s on s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index
    and s.activity_id=a.id and s.receipt_id=a.receipt_id
  cross join lateral (select private.hard_mode_content_key(a.resolved_kind,a.summary) as content) win
  where a.status='completed' and a.resolved_kind in ('deep','dungeon') and win.content is not null
    and not coalesce(a.requested ? 'difficulty',false)
    and not exists(select 1 from private.bots b where b.gladiator_id=a.gladiator_id)
  on conflict do nothing;

create or replace function private.hard_mode_field(difficulty text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case when difficulty='hard' then '{"difficulty":"hard"}'::jsonb else '{}'::jsonb end
$$;

create or replace function private.hard_mode_unlocked(gid uuid,content text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.hard_mode_unlocks u where u.gladiator_id=gid and u.content_key=content)
$$;

create or replace function private.hard_mode_available(gid uuid,content text,target bigint,rules text) returns boolean
language sql stable security invoker set search_path='' as $$
  select coalesce(rules='v4' and target%3=1 and exists(select 1 from private.coordinator c
    where c.singleton and target>=c.pve_roles_from_slot) and private.hard_mode_unlocked(gid,content),false)
$$;

create or replace function private.hard_mode_read(actor uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g uuid; target bigint; week_ms bigint;
begin
  if actor is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select id into g from public.gladiators where owner_id=actor;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  target:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
  if private.active_rules_version() is distinct from 'v4' or not exists(select 1 from private.coordinator c
    where c.singleton and target>=c.pve_roles_from_slot) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  week_ms:=private.pve30_week_start(target);
  return jsonb_build_object('ok',true,'value',jsonb_build_object(
    'unlockedDepths',coalesce((select jsonb_agg(u.content_key::integer order by u.content_key) from private.hard_mode_unlocks u
      where u.gladiator_id=g and u.content_key in ('15','20','25','30')),'[]'::jsonb),
    'unlockedDungeons',coalesce((select jsonb_agg(u.content_key order by u.content_key) from private.hard_mode_unlocks u
      where u.gladiator_id=g and private.pve30_dungeon_level(u.content_key,'v4') is not null),'[]'::jsonb),
    'dungeonBonusWeekStartMs',(select c.week_start_ms from private.hard_mode_dungeon_claims c where c.owner_id=actor and c.week_start_ms=week_ms)));
end $$;

create or replace function public.hard_mode_read(actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.hard_mode_read(actor_id)
$$;

create or replace function private.hard_mode_dungeon_loot_valid(outcome jsonb,difficulty jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare normal jsonb:=outcome->'rewards'->'loot'; better jsonb:=outcome->'hardLoot'; changed integer:=0;
  base jsonb; alternative jsonb;
begin
  if difficulty is distinct from '"hard"'::jsonb or outcome->'success' is distinct from 'true'::jsonb
    or outcome->'overLevel' is distinct from 'false'::jsonb then return better is null; end if;
  -- A full Hard clear claims the scheduled week even when its loot roll has no upgrade.
  if better is null then return false; end if;
  if jsonb_typeof(better) is distinct from 'array' or jsonb_typeof(normal) is distinct from 'array' then return false; end if;
  if jsonb_array_length(normal)<>jsonb_array_length(better) then return false; end if;
  for idx in 0..jsonb_array_length(normal)-1 loop
    base:=normal->idx; alternative:=better->idx;
    if base is distinct from alternative then
      changed:=changed+1;
      if changed>1 or idx<>1 or normal->0->>'catalogId' is distinct from 'salvage' or coalesce(base->>'catalogId','') !~ ':common$'
        or alternative is distinct from (base||jsonb_build_object('catalogId',regexp_replace(base->>'catalogId',':common$',':rare')))
        then return false; end if;
    end if;
  end loop;
  return true;
end $$;

create or replace function private.hard_mode_dungeon_rewards(owner uuid,target bigint,outcome jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when outcome ? 'hardLoot' and not exists(select 1 from private.hard_mode_dungeon_claims c
    where c.owner_id=owner and c.week_start_ms=private.pve30_week_start(target))
    then jsonb_set(outcome->'rewards','{loot}',outcome->'hardLoot') else outcome->'rewards' end
$$;

revoke all on function private.hard_mode_content_key(text,jsonb),private.hard_mode_record_clear(),private.hard_mode_field(text),
  private.hard_mode_unlocked(uuid,text),private.hard_mode_available(uuid,text,bigint,text),private.hard_mode_read(uuid),
  public.hard_mode_read(uuid),private.hard_mode_dungeon_loot_valid(jsonb,jsonb),private.hard_mode_dungeon_rewards(uuid,bigint,jsonb)
  from public,anon,authenticated,service_role;

grant execute on function private.hard_mode_content_key(text,jsonb),private.hard_mode_field(text),
  private.hard_mode_unlocked(uuid,text),private.hard_mode_available(uuid,text,bigint,text),private.hard_mode_read(uuid),
  public.hard_mode_read(uuid),private.hard_mode_dungeon_loot_valid(jsonb,jsonb),private.hard_mode_dungeon_rewards(uuid,bigint,jsonb)
  to service_role;

create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'rotationVersion',s.rotation_version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots,
    'skin',case when entitled.owned ? ('skin:'||g.look_skin) then g.look_skin end,'refundedSkin',g.look_skin_refund),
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
    else '{}'::jsonb end as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id
  cross join lateral (
    select (count(*) filter (where e.sku='bag-slots'))::integer as bag_slots,
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where (e.sku in
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound') or starts_with(e.sku,'skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;

notify pgrst,'reload schema';

-- supabase/sql/52-clock-volatility.sql
create or replace function public.gladiator_history_page(gladiator_id uuid, history_kind text, after_ms bigint default null,
  after_entry text default null)
returns table(kind text, entry_id text, activity_id uuid, fought_at_ms bigint, settled_at_ms bigint, result text, success boolean,
  replay_expires_at_ms bigint, arena_mode text, league text, tournament_id text, round text, place integer, expedition_id text,
  opponent jsonb)
language plpgsql volatile security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_page.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  if coalesce(history_kind not in ('arena','tournament','expedition'),true) then
    raise exception using errcode='22023', message='history: the kind is arena, tournament or expedition';
  end if;
  if (after_ms is null)<>(after_entry is null) then
    raise exception using errcode='22023', message='history: a cursor needs both after_ms and after_entry';
  end if;
  if char_length(after_entry)>80 then
    raise exception using errcode='22023', message='history: a cursor id is at most 80 characters';
  end if;
  return query
  select h.kind,h.entry_id,h.activity_id,h.fought_at_ms,h.settled_at_ms,h.result,h.success,h.replay_expires_at_ms,h.arena_mode,h.league,
    h.tournament_id,h.round,h.place,h.expedition_id,h.opponent
  from (
    select d.gladiator_id,d.kind,case when b.bout is null then d.activity_id::text else d.activity_id::text||':'||(b.bout->>'round') end as entry_id,
      d.activity_id,d.fought_at_ms,r.reveal_at_ms as settled_at_ms,
      case when b.bout is null then r.summary->>'result' else b.bout->>'result' end as result,
      case when b.bout is null then (r.summary->'success')='true'::jsonb else b.bout->>'result'='victory' end as success,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end as replay_expires_at_ms,
      case when d.kind='arena' and m.mode='unranked' then 'unranked' end as arena_mode,
      d.league,null::text as tournament_id,null::text as round,null::integer as place,d.expedition_id,
      -- The bout's other participant, while the replay is kept: exactly two, exactly one of them this gladiator (an NPC has no id).
      case when k.kept and d.kind='arena' then (select case when jsonb_array_length(l.ps)=2
          and (select count(*) from jsonb_array_elements(l.ps) q where q->>'gladiatorId'=d.gladiator_id::text)=1 then
          (select jsonb_build_object('name',q->>'name','npc',q->>'gladiatorId' is null)
            ||case when m.mode='unranked' and q->>'gladiatorId' is not null and q->>'botTeam'='ludus-nimbus'
              then jsonb_build_object('botTeam','ludus-nimbus') else '{}'::jsonb end
            from jsonb_array_elements(l.ps) q where q->>'gladiatorId' is distinct from d.gladiator_id::text
              and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
        from (select s.stage->'battleLog'->'participants' as ps from public.activity_stages s
          where s.activity_id=d.activity_id and s.stage->>'kind'='bout' and jsonb_typeof(s.stage->'battleLog'->'participants')='array'
            and s.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
            and (b.bout is null or s.ordinal=(b.bout->>'round')::integer)
          order by s.ordinal desc limit 1) l) end as opponent
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    cross join lateral (select case when b.bout is null then r.summary->>'arenaMode' else b.bout->>'arenaMode' end as mode) m
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where d.gladiator_id=gladiator_history_page.gladiator_id and d.kind=history_kind
    union all
    select p.gladiator_id,'tournament',b.bout_id,p.activity_id,b.reveal_at_ms,r.reveal_at_ms,
      case when b.result->>'winnerId'=p.gladiator_id::text then 'victory' else 'defeat' end,b.result->>'winnerId'=p.gladiator_id::text,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end,
      null::text,v.league,p.tournament_id,
      case when jsonb_typeof(v.bracket->'rounds')<>'number' then 'Round '||b.round
        when b.round=(v.bracket->>'rounds')::integer then 'Final' when b.round=(v.bracket->>'rounds')::integer-1 then 'Semifinal'
        when b.round=(v.bracket->>'rounds')::integer-2 then 'Quarterfinal' else 'Round '||b.round end,
      p.place,null::text,
      case when k.kept then (select jsonb_build_object('name',q->>'name','npc',false) from jsonb_array_elements(b.result->'participants') q
        where q->>'gladiatorId' is distinct from p.gladiator_id::text and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_views v on v.id=p.tournament_id
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where p.gladiator_id=gladiator_history_page.gladiator_id and history_kind='tournament'
  ) h
  where after_ms is null or h.fought_at_ms<after_ms or (h.fought_at_ms=after_ms and h.entry_id>after_entry)
  order by h.fought_at_ms desc,h.entry_id
  limit 20;
end $$;

create or replace function public.gladiator_history_tally(gladiator_id uuid)
returns table(arena bigint, arena_won bigint, tournament bigint, tournament_won bigint, expedition bigint, expedition_won bigint)
language plpgsql volatile security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_tally.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  return query
  select count(*) filter (where x.kind='arena'),count(*) filter (where x.kind='arena' and x.won),
    count(*) filter (where x.kind='tournament'),count(*) filter (where x.kind='tournament' and x.won),
    count(*) filter (where x.kind='expedition'),count(*) filter (where x.kind='expedition' and x.won)
  from (
    select d.kind,case when b.bout is null then r.summary->>'result' else b.bout->>'result' end='victory' as won
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    where d.gladiator_id=gladiator_history_tally.gladiator_id
    union all
    select 'tournament',b.result->>'winnerId'=p.gladiator_id::text
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    where p.gladiator_id=gladiator_history_tally.gladiator_id
  ) x;
end $$;
