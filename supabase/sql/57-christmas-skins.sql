-- Patch 2.0.2, three Christmas skins on sale each December through a yearly event (Avi, 2026-12-03, design A; docs/ROADMAP.md,
-- 2.0.2; docs/superpowers/specs/2026-12-03-patch-2-0-2-design.md). Reapplicable source. Committed M01-M48 are immutable; deploy only
-- the separately generated migration M49 (supabase/migrations/*_christmas_skins.sql).
-- Precedent: 49-crossovers.sql (M44), which sells the Copper Lantern through one event, Lantern Vigil, with each SKU in one event.
--
-- What. Saturnalia Reveler, Frostbell Legionary and Yule Night Watch (skin:saturnalia-reveler, skin:frostbell-legionary,
-- skin:yule-night-watch) are event skins at $2.99 USD, one per account, looks only. They are sold only while a published
-- christmas-<year> event (title Christmas, 1 December 00:00 to 1 January 00:00 UTC) is on sale, and owners keep wearing them all
-- year. Each December an operator inserts that year's draft, copies the three offers from the previous year, stages the window and
-- publishes it on Avi's go (docs/operations/payments.md, Christmas skins each December). One published event at a time is unchanged.
-- 1. Catalog: entitlement_products_check, from 56-christmas-deer.sql, lists the four event skins; three event-skin product rows;
--    three paid_catalog rows (299 USD, no renown price, one per account, sort 24-26); paid_catalog_copper_lantern_price_check, from
--    49-crossovers.sql, becomes paid_catalog_event_skin_price_check, the same $2.99 for all four event skins.
-- 2. Looks: gladiators_look_skin_check and gladiators_look_skin_refund_check, from 49-crossovers.sql, admit the three ids.
-- 3. Events: the window CHECK of private.cosmetic_events (49-crossovers.sql, inline; M44 named it cosmetic_events_check1) becomes
--    cosmetic_events_window_check with the same predicate and an upper bound of 2,678,400 s (31 days: 1 December to 1 January).
--    private.cosmetic_event_offers is keyed by (event_id,sku) instead of sku, so next year's event offers the same SKUs;
--    cosmetic_event_offers_event_idx goes (the key's prefix) and cosmetic_event_offers_sku_idx indexes the paid_catalog foreign key.
--    Settlement (apply_payment_outcome), the provider guard, the reconciler and the event read already key every order by the event
--    it bound at reservation; only reserve_payment_order looked an offer up by its SKU alone.
-- 4. Functions outside replay: private.is_event_skin_sku, from 49-crossovers.sql, names the four event skins; the new
--    private.event_offer_for(sku,at_time) picks the event a reservation binds: published events first, then those started by
--    at_time, the latest start first, then the rest by id; null when no event offers the SKU. After 31 December the ended Christmas
--    event still answers (its sale says expired) until the next year's event starts.
-- 5. The dormant 2026 draft: christmas-2026, title Christmas, the Messages preview below, no title rule, checkout paused, and its
--    three offers. Nothing is on sale until it is staged and published. SQL49's seed insert (on conflict (sku)) is history only.
-- Restatements, each from its latest source with only the Christmas skins added: public.reserve_payment_order (49-crossovers.sql)
-- binds the event private.event_offer_for picks, instead of the one offer a SKU had; public.set_looks (56-christmas-deer.sql) admits
-- the three ids.
-- Each function's ACL as its last ACL statement states it: is_event_skin_sku (49-crossovers.sql), and the new event_offer_for,
-- EXECUTE for service_role only; reserve_payment_order as 36-payments.sql states it; set_looks as 41-skins.sql states it.
-- Locks: each ALTER TABLE takes ACCESS EXCLUSIVE on its table (entitlement_products, paid_catalog, gladiators, cosmetic_events,
-- cosmetic_event_offers) while it checks the existing rows or rebuilds the key; the index changes lock cosmetic_event_offers; the
-- inserts lock their rows; replacing the functions locks no table. Edge: game-command, payment-checkout, payment-webhook and
-- payment-reconcile bundle the shared skins domain (SKINS, EVENT_SKIN_SKUS; Task 7), so each needs a deploy.
--
-- The two restatements sit in the SQL57 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older
-- sources (SQL36, SQL40, SQL41, SQL49 and SQL56 restate them; AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- 1. The Christmas skins are event-skin products at $2.99, one per account. Latest sources: 56-christmas-deer.sql
--    (entitlement_products_check) and 49-crossovers.sql (the Copper Lantern's price check, now for every event skin).
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')
    else false end);
insert into private.entitlement_products(sku,product_type)
  values('skin:saturnalia-reveler','event-skin'),('skin:frostbell-legionary','event-skin'),('skin:yule-night-watch','event-skin')
  on conflict (sku) do nothing;
alter table public.paid_catalog drop constraint if exists paid_catalog_copper_lantern_price_check,
  drop constraint if exists paid_catalog_event_skin_price_check,
  add constraint paid_catalog_event_skin_price_check
  check (sku not in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch') or amount_minor=299);
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort)
  values('skin:saturnalia-reveler',299,'USD',null,1,24),('skin:frostbell-legionary',299,'USD',null,1,25),
    ('skin:yule-night-watch',299,'USD',null,1,26)
  on conflict (sku) do nothing;

-- 2. The Christmas skins may be worn, and a refunded one is remembered. Latest source: 49-crossovers.sql.
alter table public.gladiators drop constraint if exists gladiators_look_skin_check,
  add constraint gladiators_look_skin_check
    check (look_skin in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern','saturnalia-reveler',
      'frostbell-legionary','yule-night-watch')),
  drop constraint if exists gladiators_look_skin_refund_check,
  add constraint gladiators_look_skin_refund_check
    check (look_skin_refund is null or
      (look_skin_refund in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern','saturnalia-reveler',
        'frostbell-legionary','yule-night-watch') and look_skin is null));

-- 3. A December window (31 days) and one offer of a SKU per event. Latest source: 49-crossovers.sql (the window CHECK, inline in
--    its CREATE TABLE, and the offer key). The window CHECK is named so a later source can replace it.
alter table private.cosmetic_events drop constraint if exists cosmetic_events_check1,
  drop constraint if exists cosmetic_events_window_check,
  add constraint cosmetic_events_window_check check ((starts_at is null and ends_at is null) or (starts_at is not null and ends_at is not null
    and isfinite(starts_at) and isfinite(ends_at) and starts_at>=to_timestamp(0)
    and starts_at=date_trunc('milliseconds',starts_at) and ends_at=date_trunc('milliseconds',ends_at)
    and extract(epoch from ends_at-starts_at) between 86400 and 2678400));
alter table private.cosmetic_event_offers drop constraint if exists cosmetic_event_offers_pkey,
  add constraint cosmetic_event_offers_pkey primary key (event_id,sku);
drop index if exists private.cosmetic_event_offers_event_idx;
create index if not exists cosmetic_event_offers_sku_idx on private.cosmetic_event_offers(sku);

-- 4. Functions outside replay. Latest source: 49-crossovers.sql (private.is_event_skin_sku), ACL as that file states it.
-- Keep the pre-registered event SKU list aligned with the product check and
-- Edge's art allowlist. Runtime checkout needs no entitlement catalog grants.
create or replace function private.is_event_skin_sku(sku text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce($1 in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch'),false)
$$;
revoke all on function private.is_event_skin_sku(text) from public,anon,authenticated,service_role;
grant execute on function private.is_event_skin_sku(text) to service_role;

-- New: the event whose offer a reservation of the SKU binds at at_time. Published events first, then those started by at_time, the
-- latest start first, then the rest by id; null when no event offers the SKU. EXECUTE for service_role only.
create or replace function private.event_offer_for(sku text, at_time timestamptz) returns text
language sql stable security invoker set search_path='' as $$
  select offer.event_id from private.cosmetic_event_offers offer join private.cosmetic_events sale on sale.id=offer.event_id
  where offer.sku=$1
  order by sale.status='published' desc,case when sale.starts_at<=$2 then sale.starts_at end desc nulls last,sale.id collate "C"
  limit 1
$$;
revoke all on function private.event_offer_for(text,timestamptz) from public,anon,authenticated,service_role;
grant execute on function private.event_offer_for(text,timestamptz) to service_role;

-- 5. The dormant 2026 draft: Christmas, the Messages preview, no title rule, checkout paused (the default), and its three offers.
--    It sells nothing until it is staged and published.
insert into private.cosmetic_events(id,title,preview)
  values('christmas-2026','Christmas','Three Christmas skins, on sale until 31 December. They come back next December, and you keep the ones you buy.')
  on conflict (id) do nothing;
insert into private.cosmetic_event_offers(event_id,sku)
  select 'christmas-2026',skin.sku from (values('skin:saturnalia-reveler'),('skin:frostbell-legionary'),('skin:yule-night-watch')) skin(sku)
  where exists(select 1 from private.cosmetic_events e where e.id='christmas-2026' and e.status='draft')
  on conflict (event_id,sku) do nothing;

-- BEGIN SQL57 RESTATEMENTS
-- Latest source: 49-crossovers.sql (public.reserve_payment_order). A reservation binds the event private.event_offer_for picks.
-- ACL as 36-payments.sql states it.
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
    sale_event_id:=private.event_offer_for(c.sku,sale_at);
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
revoke all on function public.reserve_payment_order(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_payment_order(uuid,text) to service_role;

-- Latest source: 56-christmas-deer.sql (public.set_looks). The Christmas skins may be worn when owned. ACL as 41-skins.sql states it.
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
    or (c ? 'pet' and (jsonb_typeof(c->'pet') <> 'string' or c->>'pet' not in ('none','camp-dog','ember-hound','christmas-deer')))
    or (c ? 'skin' and (jsonb_typeof(c->'skin') not in ('null','string')
      or c->>'skin' not in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern','saturnalia-reveler',
        'frostbell-legionary','yule-night-watch'))) then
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
revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;
-- END SQL57 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
