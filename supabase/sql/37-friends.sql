-- Cloudiator 2.0 Friends and free spar, reapplicable source after M42.
-- The scheduled game worker drains accepted spars independently of boundary jobs and activities.
begin;

-- BEGIN SQL37 RESTATEMENTS
-- SQL36's latest action-cap list, extended by the nine social mutations. Reads use the attempt budget only.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['block-player','buy-back','buy-bag-slots','buy-listing','buy-shop','cancel-build','cancel-friend-request',
    'cancel-listing','cancel-spar-invite','change-appearance','claim-daily-reward','create-character','create-listing',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade','queue-build','redeem-coupon',
    'remove-friend','respond-to-friend-request','respond-to-spar-invite','salvage-item','sell-item','send-feedback',
    'send-friend-request','send-spar-invite','set-looks','set-tournament-opt-in','unblock-player','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL37 RESTATEMENTS

create table if not exists private.friend_links (
  id uuid primary key default gen_random_uuid(),
  owner_low uuid not null references auth.users(id) on delete cascade,
  owner_high uuid not null references auth.users(id) on delete cascade,
  sender_id uuid not null,
  sender_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  recipient_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  unique(owner_low,owner_high),
  check (owner_low<owner_high and sender_id in (owner_low,owner_high)),
  check (sender_gladiator_id<>recipient_gladiator_id and created_at<expires_at),
  check (accepted_at is null or accepted_at>=created_at and accepted_at<expires_at)
);
create index if not exists friend_links_low_feed on private.friend_links(owner_low,id);
create index if not exists friend_links_high_feed on private.friend_links(owner_high,id);
create index if not exists friend_links_pending_expiry on private.friend_links(expires_at,id) where accepted_at is null;
create index if not exists friend_links_sender_gladiator on private.friend_links(sender_gladiator_id);
create index if not exists friend_links_recipient_gladiator on private.friend_links(recipient_gladiator_id);

create table if not exists private.friend_blocks (
  id uuid not null unique default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null,
  primary key (blocker_id,blocked_id),
  check (blocker_id<>blocked_id)
);
create index if not exists friend_blocks_owner_feed on private.friend_blocks(blocker_id,id);
create index if not exists friend_blocks_blocked on private.friend_blocks(blocked_id);

create table if not exists private.friend_spars (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  owner_low uuid generated always as (least(sender_id,recipient_id)) stored,
  owner_high uuid generated always as (greatest(sender_id,recipient_id)) stored,
  sender_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  recipient_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  replay_expires_at timestamptz,
  rules_version text references private.rules_versions(version),
  seed text,
  recipe jsonb,
  log jsonb,
  ready_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 3),
  lease_token uuid,
  lease_expires_at timestamptz,
  check (sender_id<>recipient_id and sender_gladiator_id<>recipient_gladiator_id and created_at<expires_at),
  check ((accepted_at is null and replay_expires_at is null and rules_version is null and seed is null and recipe is null
      and log is null and attempts=0 and lease_token is null)
    or (accepted_at is not null and accepted_at>=created_at and accepted_at<expires_at
      and replay_expires_at is not null and replay_expires_at=accepted_at+interval '168 hours'
      and rules_version is not null and rules_version in ('v1','v3')
      and seed is not null and seed~'^[0-9a-f]{64}$'
      and jsonb_typeof(recipe) is not distinct from 'array'
      and (case when jsonb_typeof(recipe)='array' then jsonb_array_length(recipe)=2 else false end))),
  check ((lease_token is null)=(lease_expires_at is null)),
  check ((log is null and ready_at is null)
    or (jsonb_typeof(log) is not distinct from 'object' and ready_at is not null and accepted_at is not null
      and ready_at>=accepted_at and ready_at<replay_expires_at and lease_token is null))
);
create unique index if not exists friend_spars_one_pending on private.friend_spars(owner_low,owner_high) where accepted_at is null;
create index if not exists friend_spars_pair on private.friend_spars(owner_low,owner_high);
create index if not exists friend_spars_sender_feed on private.friend_spars(sender_id,id);
create index if not exists friend_spars_recipient_feed on private.friend_spars(recipient_id,id);
create index if not exists friend_spars_sender_gladiator on private.friend_spars(sender_gladiator_id);
create index if not exists friend_spars_recipient_gladiator on private.friend_spars(recipient_gladiator_id);
create index if not exists friend_spars_rules on private.friend_spars(rules_version);
create index if not exists friend_spars_pending_expiry on private.friend_spars(expires_at,id) where accepted_at is null;
create index if not exists friend_spars_replay_expiry on private.friend_spars(replay_expires_at,id) where accepted_at is not null;
create index if not exists friend_spars_worker_queue on private.friend_spars(attempts,accepted_at,id)
  where accepted_at is not null and log is null and attempts<3;

-- A send consumes budget. A later explicit decline/cancel starts its own cooldown even if the send event has aged out.
create table if not exists private.social_send_limits (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('friend','spar')),
  event text not null default 'send' check (event in ('send','cooldown')),
  created_at timestamptz not null,
  check (sender_id<>recipient_id)
);
create index if not exists social_send_limits_sender_time on private.social_send_limits(sender_id,kind,event,created_at);
create index if not exists social_send_limits_recipient on private.social_send_limits(recipient_id);
create index if not exists social_send_limits_expiry on private.social_send_limits(created_at,id);

do $$
declare table_name text;
begin
  foreach table_name in array array['friend_links','friend_blocks','friend_spars','social_send_limits'] loop
    execute format('alter table private.%I enable row level security',table_name);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',table_name);
    execute format('grant select,insert,delete on private.%I to service_role',table_name);
    execute format('drop policy if exists backend_only on private.%I',table_name);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',table_name);
  end loop;
end $$;
-- UPDATE privileges on at least one column also allow the internal row locks on these tables.
grant update(accepted_at) on private.friend_links to service_role;
grant update(created_at) on private.social_send_limits to service_role;
grant update(accepted_at,replay_expires_at,rules_version,seed,recipe,log,ready_at,attempts,lease_token,lease_expires_at)
  on private.friend_spars to service_role;

create or replace function private.guard_friend_spar() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if row(new.id,new.sender_id,new.recipient_id,new.sender_gladiator_id,new.recipient_gladiator_id)
    is distinct from row(old.id,old.sender_id,old.recipient_id,old.sender_gladiator_id,old.recipient_gladiator_id)
    or (old.accepted_at is not null
      and row(new.created_at,new.expires_at,new.accepted_at,new.replay_expires_at,new.rules_version,new.seed,new.recipe)
      is distinct from row(old.created_at,old.expires_at,old.accepted_at,old.replay_expires_at,old.rules_version,old.seed,old.recipe))
    or (old.log is not null and row(new.log,new.ready_at) is distinct from row(old.log,old.ready_at)) then
    raise exception 'immutable friend spar' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function private.guard_friend_spar() from public,anon,authenticated,service_role;
drop trigger if exists guard_friend_spar on private.friend_spars;
create trigger guard_friend_spar before update on private.friend_spars for each row execute function private.guard_friend_spar();

create or replace function private.friend_eligible(gladiator uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.gladiators g where g.id=gladiator
    and not exists(select 1 from private.bots bot where bot.gladiator_id=g.id))
$$;

create or replace function private.friend_pair_blocked(first_owner uuid,second_owner uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.friend_blocks b where
    (b.blocker_id=first_owner and b.blocked_id=second_owner) or (b.blocker_id=second_owner and b.blocked_id=first_owner))
$$;

create or replace function private.friends_are_accepted(first_owner uuid,second_owner uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select not private.friend_pair_blocked(first_owner,second_owner)
    and exists(select 1 from private.friend_links f
      where f.owner_low=least(first_owner,second_owner) and f.owner_high=greatest(first_owner,second_owner) and f.accepted_at is not null)
$$;

create or replace function private.friend_send_allowed(sender uuid,recipient uuid,send_kind text,at_time timestamptz) returns boolean
language sql stable security invoker set search_path='' as $$
  select (select count(*) from private.social_send_limits s
      where s.sender_id=sender and s.kind=send_kind and s.event='send' and s.created_at>at_time-interval '24 hours')
      < (case send_kind when 'friend' then 10 when 'spar' then 5 else 0 end)
    and not exists(select 1 from private.social_send_limits s
      where s.sender_id=sender and s.recipient_id=recipient and s.kind=send_kind and s.event='cooldown'
        and s.created_at>at_time-interval '24 hours')
$$;

-- Read the effective build and equipped items under both account guards at acceptance. Pending builds never enter this recipe.
create or replace function private.friend_spar_build(gladiator uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('gladiatorId',g.id,'name',g.name,'appearance',g.appearance,
    'build',b.current_build,'level',g.level,'earnedPoints',g.earned_points,
    'items',(select coalesce(jsonb_agg(i.item order by i.id),'[]'::jsonb) from public.item_instances i
      where i.gladiator_id=g.id and i.id in (
        select e.value::uuid from jsonb_each_text(b.current_build->'equipment') e where e.value is not null)))
  from public.gladiators g join public.builds b on b.gladiator_id=g.id where g.id=gladiator
$$;

create or replace function public.friends_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; id_key text; target uuid;
  actor_gladiator uuid; peer_owner uuid; peer_gladiator uuid; owner_a uuid; owner_b uuid;
  link_row private.friend_links%rowtype; spar_row private.friend_spars%rowtype; prior public.operation_receipts%rowtype;
  guard_row record; at_time timestamptz; receipt uuid:=gen_random_uuid(); digest bytea;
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
        combat_version:=case private.active_rules_version() when 'v1' then 'v1' when 'v2' then 'v1' when 'v3' then 'v3' end;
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

-- A row and its notification share one authoritative state. Opening a shortcut rechecks the scoped row by ID.
create or replace function private.friend_rows(actor uuid,requested_pane text,at_time timestamptz)
returns table(row_id uuid,peer_owner uuid,row_status text,row_at timestamptz,frozen_name text)
language sql stable security invoker set search_path='' as $$
  select f.id,case when f.owner_low=actor then f.owner_high else f.owner_low end,
    case when f.accepted_at is not null then 'friend' when f.sender_id=actor then 'outgoing-request' else 'incoming-request' end,
    coalesce(f.accepted_at,f.created_at),null::text
  from private.friend_links f
  where (f.owner_low=actor or f.owner_high=actor)
    and ((requested_pane='friends' and f.accepted_at is not null)
      or (requested_pane='requests' and f.accepted_at is null and f.expires_at>at_time)
      or (requested_pane='notifications' and f.sender_id<>actor and f.accepted_at is null and f.expires_at>at_time))
  union all
  select b.id,b.blocked_id,'blocked',b.created_at,null::text
  from private.friend_blocks b where requested_pane='blocked' and b.blocker_id=actor
  union all
  select s.id,case when s.sender_id=actor then s.recipient_id else s.sender_id end,
    case when s.ready_at is not null then 'replay-ready'
      when s.attempts>=3 and (s.lease_expires_at is null or s.lease_expires_at<=at_time) then 'replay-failed'
      when s.accepted_at is not null then 'preparing'
      when s.sender_id=actor then 'outgoing-spar' else 'incoming-spar' end,
    coalesce(s.ready_at,s.accepted_at,s.created_at),s.recipe->(case when s.sender_id=actor then 1 else 0 end)->>'name'
  from private.friend_spars s
  where (s.sender_id=actor or s.recipient_id=actor)
    and ((s.accepted_at is null and s.expires_at>at_time
        and (requested_pane='spars' or (requested_pane='notifications' and s.recipient_id=actor)))
      or (s.replay_expires_at>at_time
        and (requested_pane='spars' or (requested_pane='notifications' and s.ready_at is not null))))
$$;

create or replace function public.friends_read(actor_id uuid,pane text,cursor text default null,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  actor_gladiator uuid; other_owner uuid; profile_status text:='available'; request_id uuid;
  at_time timestamptz:=clock_timestamp(); page jsonb; row_count integer; next_cursor text; cursor_ms bigint; cursor_id uuid;
  actor_joined_ms bigint; unread_notices jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if pane is null or pane not in ('friends','requests','spars','blocked','notifications','profile')
    or (cursor is not null and target_id is not null) or (pane='profile' and target_id is null) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if cursor is not null then
    if cursor !~* '^[0-9]{1,16}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    cursor_ms:=split_part(cursor,':',1)::bigint;
    cursor_id:=split_part(cursor,':',2)::uuid;
  end if;
  select g.id,g.created_at_ms into actor_gladiator,actor_joined_ms from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if pane='profile' then
    select g.owner_id into other_owner from public.gladiators g where g.id=target_id;
    if not private.friend_eligible(target_id) or other_owner=actor_id then
      profile_status:='unavailable';
    elsif exists(select 1 from private.friend_blocks b where b.blocker_id=actor_id and b.blocked_id=other_owner) then
      profile_status:='blocked';
    elsif private.friend_pair_blocked(actor_id,other_owner) then
      profile_status:='unavailable';
    else
      select case when f.accepted_at is not null then 'friend'
          when f.sender_id=actor_id then 'outgoing-request' else 'incoming-request' end,
        case when f.accepted_at is null then f.id end
        into profile_status,request_id
      from private.friend_links f where f.owner_low=least(actor_id,other_owner) and f.owner_high=greatest(actor_id,other_owner)
        and (f.accepted_at is not null or f.expires_at>at_time);
      profile_status:=coalesce(profile_status,'available');
    end if;
    return jsonb_build_object('ok',true,'value',jsonb_build_object('status',profile_status,'requestId',request_id));
  end if;

  -- Keep recent notifications first. The cursor retains the row's timestamp and ID even if the row closes before the next page.
  with scoped as (
    select r.row_id,r.row_status,r.peer_owner,floor(extract(epoch from r.row_at)*1000)::bigint as row_ms,
      g.id as gladiator_id,coalesce(r.frozen_name,g.name) as player_name
    from private.friend_rows(actor_id,pane,at_time) r join public.gladiators g on g.owner_id=r.peer_owner
    where (target_id is null or r.row_id=target_id) and private.friend_eligible(g.id)
      and (pane='blocked' or not private.friend_pair_blocked(actor_id,r.peer_owner))
  ), visible as (
    select q.*,row_number() over(order by q.row_ms desc,q.row_id desc) as ordinal
    from scoped q where (cursor is null or (q.row_ms,q.row_id)<(cursor_ms,cursor_id))
    order by q.row_ms desc,q.row_id desc limit 21
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',v.row_id,'status',v.row_status,'createdAtMs',v.row_ms,
      'player',jsonb_build_object('gladiatorId',v.gladiator_id,'name',v.player_name))
      || case when open_invite.id is null then '{}'::jsonb else
        jsonb_build_object('openSpar',jsonb_build_object('id',open_invite.id,'direction',open_invite.direction)) end
      order by v.ordinal)
    filter(where v.ordinal<=20),'[]'::jsonb),
    count(*),max(v.row_ms::text||':'||v.row_id::text) filter(where v.ordinal=20),
    case when pane='notifications' and cursor is null and target_id is null then (
      select jsonb_build_object('count',count(*),'newestAtMs',max(unread_row.row_ms))
      from scoped unread_row
      where unread_row.row_ms>greatest(actor_joined_ms,coalesce((
        select seen_mark.seen_ms from public.notification_marks seen_mark where seen_mark.owner_id=actor_id
      ),0))
    ) end
    into page,row_count,next_cursor,unread_notices from visible v
    left join lateral (
      -- Surface the live invite beside each friend even when it is beyond the current Spars page.
      select spar.id,case when spar.sender_id=actor_id then 'outgoing' else 'incoming' end as direction
      from private.friend_spars spar
      where pane='friends' and spar.owner_low=least(actor_id,v.peer_owner) and spar.owner_high=greatest(actor_id,v.peer_owner)
        and spar.accepted_at is null and spar.expires_at>at_time
    ) open_invite on true;
  if target_id is not null and row_count=0 then return jsonb_build_object('ok',false,'code','expired'); end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('rows',page,'nextCursor',case when row_count>20 then next_cursor end)
    || case when unread_notices is null then '{}'::jsonb else jsonb_build_object('notificationUnread',unread_notices) end);
end $$;

-- Bounded cleanup runs on the same worker tick as claims. Live reads and responses enforce expiry without waiting for cleanup.
create or replace function private.prune_friend_social() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp();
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
end $$;

-- The private worker can finish an accepted spar while either player blocks the other. Reads enforce the block.
create or replace function public.claim_friend_spars(batch_limit integer) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare work_row private.friend_spars%rowtype; at_time timestamptz; claimed jsonb:='[]'::jsonb; token uuid;
begin
  if batch_limit is null or batch_limit not between 1 and 5 then return claimed; end if;
  perform private.prune_friend_social();
  at_time:=clock_timestamp();
  for work_row in
    select s.* from private.friend_spars s where s.accepted_at is not null and s.log is null and s.attempts<3
      and s.replay_expires_at>at_time and (s.lease_expires_at is null or s.lease_expires_at<=at_time)
    order by s.attempts,s.accepted_at,s.id limit batch_limit for update skip locked
  loop
    at_time:=clock_timestamp();
    continue when work_row.replay_expires_at<=at_time;
    token:=gen_random_uuid();
    update private.friend_spars s set lease_token=token,lease_expires_at=at_time+interval '120 seconds',attempts=s.attempts+1
      where s.id=work_row.id;
    claimed:=claimed||jsonb_build_array(jsonb_build_object('id',work_row.id,'leaseToken',token,'rulesVersion',work_row.rules_version,
      'seed',work_row.seed,'sides',work_row.recipe));
  end loop;
  return claimed;
end $$;

create or replace function public.complete_friend_spar(spar_id uuid,lease_token uuid,result jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  work_row private.friend_spars%rowtype; at_time timestamptz; safe_log jsonb; first_id text; second_id text;
  last_event jsonb; invalid_result jsonb:=jsonb_build_object('ok',false,'code','invalid-result');
begin
  select s.* into work_row from private.friend_spars s where s.id=spar_id for update;
  at_time:=clock_timestamp();
  if work_row.accepted_at is null or work_row.log is not null or lease_token is null
    or work_row.lease_token is distinct from lease_token or work_row.lease_expires_at<=at_time or work_row.replay_expires_at<=at_time then
    return jsonb_build_object('ok',false,'code','lease-lost');
  end if;
  if jsonb_typeof(result) is distinct from 'object' or pg_column_size(result)>1000000
    or jsonb_typeof(result->'events') is distinct from 'array' then return invalid_result; end if;
  if jsonb_array_length(result->'events') not between 1 and 5000 then return invalid_result; end if;
  begin
    safe_log:=private.safe_battle_log(result);
  exception when raise_exception then
    return invalid_result;
  end;
  first_id:=work_row.sender_gladiator_id::text;
  second_id:=work_row.recipient_gladiator_id::text;
  last_event:=safe_log->'events'->(-1);
  if safe_log is distinct from result
    or safe_log->>'battleId' is distinct from work_row.id::text
    or safe_log->>'rulesVersion' is distinct from work_row.rules_version
    or safe_log->'participants'->0->>'id' is distinct from first_id
    or safe_log->'participants'->1->>'id' is distinct from second_id
    or safe_log->'participants'->0->>'gladiatorId' is distinct from first_id
    or safe_log->'participants'->1->>'gladiatorId' is distinct from second_id
    or safe_log->'participants'->0->>'name' is distinct from work_row.recipe->0->>'name'
    or safe_log->'participants'->1->>'name' is distinct from work_row.recipe->1->>'name'
    or safe_log->>'winnerId' not in (first_id,second_id)
    or last_event->>'kind' is distinct from 'victory'
    or last_event->>'winnerId' is distinct from safe_log->>'winnerId'
    or last_event->>'loserId' is distinct from (case when safe_log->>'winnerId'=first_id then second_id else first_id end)
    or last_event->>'reason' is distinct from safe_log->>'victoryReason'
    or last_event->'elapsedMs' is distinct from safe_log->'durationMs'
    or exists(select 1 from jsonb_array_elements(safe_log->'events') with ordinality as entry(event,n)
      where entry.n<jsonb_array_length(safe_log->'events') and entry.event->>'kind' is distinct from 'attack') then
    return invalid_result;
  end if;
  at_time:=clock_timestamp();
  if work_row.lease_expires_at<=at_time or work_row.replay_expires_at<=at_time then
    return jsonb_build_object('ok',false,'code','lease-lost');
  end if;
  update private.friend_spars s set log=safe_log,ready_at=at_time,lease_token=null,lease_expires_at=null where s.id=work_row.id;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.friend_spar_replay(actor_id uuid,spar_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp(); kept private.friend_spars%rowtype;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select s.* into kept from private.friend_spars s
  where s.id=spar_id and actor_id in (s.sender_id,s.recipient_id) and s.replay_expires_at>at_time
    and not private.friend_pair_blocked(s.sender_id,s.recipient_id)
    and private.friend_eligible(s.sender_gladiator_id) and private.friend_eligible(s.recipient_gladiator_id);
  if not found then return jsonb_build_object('ok',false,'code','replay-expired'); end if;
  if kept.log is null then
    return jsonb_build_object('ok',false,'code',case when kept.attempts>=3
      and (kept.lease_expires_at is null or kept.lease_expires_at<=at_time) then 'unavailable' else 'processing' end);
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('id',kept.id,'log',kept.log,
    'looks',jsonb_build_object(kept.sender_gladiator_id::text,kept.recipe->0->'appearance',
      kept.recipient_gladiator_id::text,kept.recipe->1->'appearance')));
end $$;

-- Restate SQL15's scheduler dispatch so spar-only work gets the existing worker tick even between world jobs.
-- Each HTTP invocation has a separate five-spar batch. Cleanup runs in the scheduler without starting an idle worker.
create or replace function private.dispatch_workers() returns jsonb language plpgsql security invoker set search_path='' as $$
declare url text; secret text; now_ms bigint; minute_start bigint; simple integer; combat integer; released integer; spent integer;
  budget integer; wanted integer; request bigint; requests jsonb:='[]'::jsonb;
  spar_time timestamptz; spar_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('cloudiator:dispatch',3));
  now_ms:=private.planning_now_ms();
  minute_start:=now_ms-now_ms%60000;
  perform private.prune_friend_social();
  select decrypted_secret into url from vault.decrypted_secrets where name='game_worker_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name='game_worker_secret';
  if url is null or secret is null then return jsonb_build_object('ok',true,'dispatched',0,'reason','unconfigured'); end if;
  select count(*) filter (where kind<>'simulation'),count(*) filter (where kind='simulation'),
    count(*) filter (where kind='settlement' and not private.dependencies_ready(id)) into simple,combat,released from private.jobs
    where due_at_ms<=now_ms and (status='pending' or (status='leased' and lease_until_ms<=now_ms and attempts<max_attempts))
      and (private.dependencies_ready(id) or (kind='settlement' and private.released_by_due_reveals(id,now_ms)));
  select count(*) into spent from private.dispatch_log where dispatched_at_ms>=minute_start and dispatched_at_ms<minute_start+60000;
  select max_dispatch_per_minute into budget from private.scheduler where singleton;
  budget:=coalesce(budget,5);
  spar_time:=clock_timestamp();
  select count(*) into spar_count from (
    select 1 from private.friend_spars spar
    where spar.accepted_at is not null and spar.log is null and spar.attempts<3 and spar.replay_expires_at>spar_time
      and (spar.lease_expires_at is null or spar.lease_expires_at<=spar_time)
    limit budget*5
  ) claimable_spars;
  wanted:=greatest(0,least(budget-spent,
    greatest(ceil(simple/20.0)::integer+ceil(combat/5.0)::integer,ceil(spar_count/5.0)::integer)));
  for i in 1..wanted loop
    request:=net.http_post(url,'{}'::jsonb,'{}'::jsonb,
      jsonb_build_object('Authorization','Bearer '||secret,'Content-Type','application/json'),30000);
    insert into private.dispatch_log(dispatched_at_ms,request_id,claimable_simple,claimable_combat) values(now_ms,request,simple,combat);
    requests:=requests||to_jsonb(request);
  end loop;
  return jsonb_build_object('ok',true,'dispatched',wanted,'requestIds',requests,'claimableSimple',simple,'claimableCombat',combat,
    'releasedSettlements',released,'claimableSpars',spar_count);
end $$;
revoke all on function private.dispatch_workers() from public,anon,authenticated,service_role;

revoke all on function private.friend_eligible(uuid),private.friend_pair_blocked(uuid,uuid),private.friends_are_accepted(uuid,uuid),
  private.friend_send_allowed(uuid,uuid,text,timestamptz),private.friend_spar_build(uuid),private.friend_rows(uuid,text,timestamptz),
  private.prune_friend_social(),public.friends_command(uuid,uuid,jsonb),public.friends_read(uuid,text,text,uuid),
  public.claim_friend_spars(integer),public.complete_friend_spar(uuid,uuid,jsonb),public.friend_spar_replay(uuid,uuid)
  from public,anon,authenticated;
grant execute on function private.friend_eligible(uuid),private.friend_pair_blocked(uuid,uuid),private.friends_are_accepted(uuid,uuid),
  private.friend_send_allowed(uuid,uuid,text,timestamptz),private.friend_spar_build(uuid),private.friend_rows(uuid,text,timestamptz),
  private.prune_friend_social(),public.friends_command(uuid,uuid,jsonb),public.friends_read(uuid,text,text,uuid),
  public.claim_friend_spars(integer),public.complete_friend_spar(uuid,uuid,jsonb),public.friend_spar_replay(uuid,uuid)
  to service_role;

notify pgrst,'reload schema';
commit;
