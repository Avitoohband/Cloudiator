-- 2.0 event scheduling, cosmetic checkout and settled-activity titles. Source only.
begin;

create table if not exists private.cosmetic_events (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{2,39}$'),
  title text not null check (char_length(title) between 1 and 80 and title !~ '[[:cntrl:]]'),
  preview text not null check (char_length(preview) between 1 and 140 and preview !~ '[[:cntrl:]]'),
  title_id text check (title_id in ('vigil-keeper')),
  objective text check (objective in ('expedition-days-v1')),
  required_days smallint check (required_days=3),
  status text not null default 'draft' check (status in ('draft','published','cancelled')),
  starts_at timestamptz,
  ends_at timestamptz,
  published_at timestamptz,
  message_id bigint unique,
  approval_ref text check (char_length(btrim(approval_ref)) between 1 and 250),
  checkout_paused boolean not null default true,
  promotion_hidden boolean not null default false,
  changed_at timestamptz not null default clock_timestamp(),
  check ((title_id is null and objective is null and required_days is null)
    or (title_id is not null and objective is not null and required_days is not null)),
  check ((starts_at is null and ends_at is null) or (starts_at is not null and ends_at is not null
    and isfinite(starts_at) and isfinite(ends_at) and starts_at>=to_timestamp(0)
    and starts_at=date_trunc('milliseconds',starts_at) and ends_at=date_trunc('milliseconds',ends_at)
    and extract(epoch from ends_at-starts_at) between 86400 and 2592000)),
  check ((status='draft' and published_at is null and message_id is null) or
    (status<>'draft' and starts_at is not null and published_at is not null and published_at<=starts_at
      and message_id is not null and message_id>0 and approval_ref is not null))
);
create unique index if not exists cosmetic_events_live_title_idx on private.cosmetic_events(title_id)
  where status<>'cancelled';
-- message_id binds to an actual Admin/open-event row at read time. Its identity is retained even if old message rows are purged.
create table if not exists private.cosmetic_event_offers (
  event_id text not null references private.cosmetic_events(id),
  sku text primary key references public.paid_catalog(sku)
);
create index if not exists cosmetic_event_offers_event_idx on private.cosmetic_event_offers(event_id);
create table if not exists private.event_title_days (
  event_id text not null references private.cosmetic_events(id),
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  game_day bigint not null check (game_day>=0),
  activity_id uuid not null,
  scheduled_finish_ms bigint not null check (scheduled_finish_ms>=0),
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

-- SQL18's action CHECK, narrowed by the SQL28 recipient semantics for event broadcasts.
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

-- Operator routines take the exclusive event guard before sampling the database clock. They never take account locks.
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

-- Transfer pre-registered content from a cancelled, unused announcement into a newly scheduled draft.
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

-- Activity settlement already takes the account lock and writes the durable checkpoint before updating the activity.
-- The trigger sorts after titles_on_activity, preserving ordinary first-title auto-wear on the same result.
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

-- Operator maintenance only. Keep earned proof and wait until the ordered worker has passed the entire window.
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

-- Event skins are wearable products with independent sale authorization.
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku='skin:copper-lantern'
    else false end);
insert into private.entitlement_products(sku,product_type) values('skin:copper-lantern','event-skin') on conflict (sku) do nothing;
alter table public.paid_catalog add constraint paid_catalog_copper_lantern_price_check
  check (sku<>'skin:copper-lantern' or amount_minor=299);
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort)
  values('skin:copper-lantern',299,'USD',null,1,23) on conflict (sku) do nothing;

-- SQL41 named this two-column CHECK implicitly. Resolve that sole CHECK by its new column before replacing it.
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

-- Keep the pre-registered event SKU list aligned with the product check and
-- Edge's art allowlist. Runtime checkout needs no entitlement catalog grants.
create or replace function private.is_event_skin_sku(sku text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce($1='skin:copper-lantern',false)
$$;
revoke all on function private.is_event_skin_sku(text) from public,anon,authenticated,service_role;
grant execute on function private.is_event_skin_sku(text) to service_role;

-- Call under the shared event guard with a fresh time. Ended sales and paused
-- sales have different recovery paths for an order already in progress.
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

-- Keep a capture authorization next to the immutable provider order and request
-- keys. Historical purchases stay independent of sale state.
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

-- BEGIN SQL49 RESTATEMENTS
-- SQL36 provider binding guard.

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

-- SQL41 compatibility: the new event read serves event offers and history.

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

-- SQL40 payment paths. Timed skin checks are independent of the season rules.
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
-- END SQL49 RESTATEMENTS

-- The Edge function derives actor_id from verified Auth. Null is the public projection.
-- VOLATILE: the read samples the clock (db lint flagged STABLE with a volatile expression, 2026-11-27).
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

commit;
