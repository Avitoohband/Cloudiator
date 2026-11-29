SET local check_function_bodies = off;

-- Cloudiator 2.0 payment and gameplay security hardening.
-- Apply after 52-clock-volatility.sql and pve30-weapon-retune.sql.

-- S-2.0-04: only the database owner can audit or change the live payment setting.
create or replace function private.live_payment_provenance_violations() returns bigint
language sql stable security invoker set search_path='' as $$
  select (select count(*) from public.entitlements e
      left join public.payment_orders o on o.id=e.order_id
      where e.source='paypal' and e.status='active' and o.environment is distinct from 'live')
    +(select count(*) from public.payment_orders o
      where o.environment<>'live' and o.status in ('created','open','capturing','pending','review'))
$$;
revoke all on function private.live_payment_provenance_violations() from public,anon,authenticated,service_role;

create or replace function private.guard_live_payment_settings() returns trigger
language plpgsql volatile security invoker set search_path='' as $$
begin
  if new.environment<>'live' then return new; end if;
  -- Closing checkout must stay available during an incident.
  if tg_op='UPDATE' then
    if old.environment='live' and not new.checkout_enabled then return new; end if;
  end if;
  if private.live_payment_provenance_violations()<>0 then
    raise exception 'live payments require remediation of test-backed grants and unresolved test orders';
  end if;
  return new;
end $$;
revoke all on function private.guard_live_payment_settings() from public,anon,authenticated,service_role;

drop trigger if exists guard_live_payment_settings on public.payment_settings;
create trigger guard_live_payment_settings before insert or update on public.payment_settings
  for each row execute function private.guard_live_payment_settings();

-- Fail before a deployment accepts already-live data that would fail a fresh cutover.
do $$
begin
  if exists (select 1 from public.payment_settings s where s.singleton and s.environment='live')
    and private.live_payment_provenance_violations()<>0 then
    raise exception 'live payments require remediation of test-backed grants and unresolved test orders';
  end if;
end $$;

-- S-2.0-05: a failed paid/review sweep retries after ten minutes without advancing its successful check.
alter table private.payment_provider_orders add column if not exists sweep_retry_at_ms bigint;
alter table private.payment_provider_orders drop constraint if exists payment_provider_orders_sweep_retry_at_ms_check,
  add constraint payment_provider_orders_sweep_retry_at_ms_check check (sweep_retry_at_ms is null or sweep_retry_at_ms>=0);

create or replace function public.mark_payment_check_failed(order_id uuid) returns void
language sql volatile security invoker set search_path='' as $$
  with sampled as materialized (select floor(extract(epoch from clock_timestamp())*1000)::bigint as now_ms)
  update private.payment_provider_orders p
    set sweep_retry_at_ms=sampled.now_ms+600000
    from public.payment_settings s,public.payment_orders o,sampled
    where p.order_id=$1 and o.id=p.order_id and s.singleton and p.environment=s.environment
      and o.status in ('paid','review') and p.capture_id is not null
      and (p.checked_at_ms is null or p.checked_at_ms<=sampled.now_ms-600000);
$$;
revoke all on function public.mark_payment_check_failed(uuid) from public,anon,authenticated,service_role;
grant execute on function public.mark_payment_check_failed(uuid) to service_role;

-- S-2.0-06: private owner projections share the command window, with no activity or receipt write.
create or replace function public.consume_read_rate(actor_id uuid) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz; oldest timestamptz; attempts integer;
begin
  if actor_id is null then return -1; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,1));
  if exists(select 1 from public.gladiators g join private.bots b on b.gladiator_id=g.id
    where g.owner_id=actor_id) then return -1; end if;
  at_time:=clock_timestamp();
  delete from private.command_attempts a where a.actor_id=consume_read_rate.actor_id and a.attempted_at<=at_time-interval '1 minute';
  select count(*),min(a.attempted_at) into attempts,oldest from private.command_attempts a
    where a.actor_id=consume_read_rate.actor_id and not a.is_creation;
  if attempts>=60 then
    return greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-at_time))*1000)::integer);
  end if;
  insert into private.command_attempts(actor_id,is_creation,attempted_at) values(actor_id,false,at_time);
  return null;
end $$;
revoke all on function public.consume_read_rate(uuid) from public,anon,authenticated;
grant execute on function public.consume_read_rate(uuid) to service_role;

-- S-2.0-08: reuse the owner-keyed coupon miss counter and its existing service-only access.
-- The old UTC-day buckets cannot identify misses in a four-hour game day. The first miss under
-- the new clock replaces the previous bucket.
do $$
begin
  if exists (select 1 from pg_catalog.pg_attribute
      where attrelid='private.coupon_failures'::regclass and attname='utc_day' and not attisdropped) then
    alter table private.coupon_failures rename column utc_day to game_day;
  end if;
end $$;

alter table private.coupon_failures
  drop constraint if exists coupon_failures_failures_check,
  drop constraint if exists coupon_failures_game_day_check,
  add constraint coupon_failures_failures_check check (failures between 1 and 20),
  add constraint coupon_failures_game_day_check check (game_day>=0);

-- BEGIN SQL53 RESTATEMENTS
-- S-2.0-07: latest definition in 50-raids.sql. Existing runs and jobs retain their seed.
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
      values(created_run_id,bk.id,target,bk.content,bk.mode,week_ms,encode(extensions.gen_random_bytes(32),'hex'),seats);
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

-- S-2.0-08: latest definition in 36-payments.sql. The redemption grammar stays unchanged.
create or replace function private.create_coupon(provided_code text, sku text, max_redemptions integer, expires_at_ms bigint, note text)
returns table(coupon_id uuid, code text)
language plpgsql volatile security invoker set search_path='' as $$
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
    if provided_code is not null and char_length(replace(candidate,'-',''))<16 then
      raise exception 'custom coupon codes require at least 16 alphanumeric characters';
    end if;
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


-- S-2.0-05: last successful sweep vs. retry timing (latest SQL49 and SQL36).
-- An in-progress retry still runs past the normal 180-day horizon. Sort it by its next eligibility so a
-- persistently failing row yields its place to other due captures.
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
      select o.id, coalesce(p.sweep_retry_at_ms-86400000,p.checked_at_ms,o.updated_at_ms) as due_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.environment=(select environment from current_settings)
        and ((o.status in ('paid','review') and p.capture_id is not null)
          or (o.status='capturing' and (o.sku in (select access_sku from closed_pass_skus)
            or p.cosmetic_event_id in (select id from closed_event_ids)))
          or (o.status in ('cancelled','failed') and p.cosmetic_event_id is not null and p.provider_order_id is not null))
        and ((p.sweep_retry_at_ms is not null and p.sweep_retry_at_ms<=now_ms)
          or (p.sweep_retry_at_ms is null and o.updated_at_ms>now_ms-15552000000
            and coalesce(p.checked_at_ms,o.updated_at_ms)<=now_ms-86400000))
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

create or replace function public.mark_payment_checked(order_id uuid) returns void
language sql volatile security invoker set search_path='' as $$
  update private.payment_provider_orders p
    set checked_at_ms=greatest(p.checked_at_ms,floor(extract(epoch from clock_timestamp())*1000)::bigint),
      sweep_retry_at_ms=null
    from public.payment_settings s where p.order_id=$1 and s.singleton and p.environment=s.environment;
$$;

-- S-2.0-08: latest redemption body from SQL36. Valid redemptions and receipt replays bypass the miss budget.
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

-- END SQL53 RESTATEMENTS

notify pgrst, 'reload schema';
