SET local check_function_bodies = off;

-- Cloudiator 2.0 Friends and free spar, reapplicable source after M42.
-- The scheduled game worker drains accepted spars independently of boundary jobs and activities.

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
-- Cloudiator 2.0: dated consent for an existing afternoon dungeon.

create or replace function private.dungeon_party_required_level(dungeon text) returns integer
language sql immutable strict security invoker set search_path='' as $$
  select case dungeon when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12 end
$$;

create table if not exists private.dungeon_parties (
  id uuid primary key default gen_random_uuid(),
  leader_gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  leader_owner_id uuid not null references auth.users(id) on delete cascade,
  dungeon_id text not null check (private.dungeon_party_required_level(dungeon_id) is not null),
  slot_index bigint not null check (slot_index between 1 and 1876499843 and slot_index%3=1),
  status text not null default 'open' check (status in ('open','cancelled')),
  version bigint not null default 1 check (version>0),
  created_at_ms bigint not null check (created_at_ms>=0),
  cancelled_at_ms bigint,
  unique (id,slot_index),
  check (created_at_ms<slot_index*4800000),
  check ((status='open' and cancelled_at_ms is null)
    or (status='cancelled' and cancelled_at_ms is not null and cancelled_at_ms between created_at_ms and slot_index*4800000-1))
);
create unique index if not exists dungeon_parties_one_open_leader on private.dungeon_parties(leader_gladiator_id,slot_index)
  where status='open';
create index if not exists dungeon_parties_leader on private.dungeon_parties(leader_gladiator_id);
create index if not exists dungeon_parties_owner on private.dungeon_parties(leader_owner_id);
create index if not exists dungeon_parties_slot on private.dungeon_parties(slot_index,id);

create table if not exists private.dungeon_party_members (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  slot_index bigint not null,
  status text not null check (status in ('pending','accepted','declined','withdrawn','left','cancelled')),
  invited_at_ms bigint not null check (invited_at_ms>=0),
  accepted_at_ms bigint,
  resolved_at_ms bigint,
  foreign key (party_id,slot_index) references private.dungeon_parties(id,slot_index) on delete cascade,
  check (invited_at_ms < slot_index*4800000),
  check (accepted_at_ms is null or accepted_at_ms between invited_at_ms and slot_index*4800000-1),
  check (resolved_at_ms is null or resolved_at_ms between coalesce(accepted_at_ms,invited_at_ms) and slot_index*4800000-1),
  check ((status='pending' and accepted_at_ms is null and resolved_at_ms is null)
    or (status='accepted' and accepted_at_ms is not null and resolved_at_ms is null)
    or (status in ('declined','withdrawn') and accepted_at_ms is null and resolved_at_ms is not null)
    or (status='left' and accepted_at_ms is not null and resolved_at_ms is not null)
    or (status='cancelled' and resolved_at_ms is not null))
);
create unique index if not exists dungeon_party_members_one_accepted on private.dungeon_party_members(gladiator_id,slot_index)
  where status='accepted';
create unique index if not exists dungeon_party_members_one_live_seat on private.dungeon_party_members(party_id,gladiator_id)
  where status in ('pending','accepted');
create index if not exists dungeon_party_members_party on private.dungeon_party_members(party_id,slot_index);
create index if not exists dungeon_party_members_gladiator on private.dungeon_party_members(gladiator_id);
create index if not exists dungeon_party_members_owner on private.dungeon_party_members(owner_id,slot_index);
create index if not exists dungeon_party_members_inbox on private.dungeon_party_members(owner_id,slot_index,invited_at_ms,id)
  where status='pending';
create index if not exists dungeon_party_members_pending_expiry on private.dungeon_party_members(slot_index,id) where status='pending';
create index if not exists dungeon_party_members_resolved_expiry on private.dungeon_party_members(resolved_at_ms,id)
  where resolved_at_ms is not null;

do $$
declare table_name text;
begin
  foreach table_name in array array['dungeon_parties','dungeon_party_members'] loop
    execute format('alter table private.%I enable row level security',table_name);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',table_name);
    execute format('grant select,insert,delete on private.%I to service_role',table_name);
    execute format('drop policy if exists backend_only on private.%I',table_name);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',table_name);
  end loop;
end $$;
grant update(status,version,cancelled_at_ms) on private.dungeon_parties to service_role;
grant update(status,accepted_at_ms,resolved_at_ms) on private.dungeon_party_members to service_role;

-- The Friends limiter already retains events for longer than a game day.
alter table private.social_send_limits drop constraint if exists social_send_limits_kind_check;
alter table private.social_send_limits add constraint social_send_limits_kind_check check (kind in ('friend','spar','dungeon-party'));

-- Consent changes, friendship changes and the phase-5 freeze take the slot lock before account locks.
create or replace function private.lock_dungeon_party_slot(target bigint, wait_for_lock boolean default true) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare guard_key bigint:=hashtextextended('cloudiator:dungeon-party-slot:'||target,0);
begin
  if wait_for_lock then
    perform pg_advisory_xact_lock(guard_key);
    return true;
  end if;
  return pg_try_advisory_xact_lock(guard_key);
end
$$;

create or replace function private.dungeon_party_active(gladiator uuid, at_ms bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select private.friend_eligible(gladiator) and exists(
    select 1 from public.gladiators g left join private.owner_signals s on s.owner_id=g.owner_id
    where g.id=gladiator
      and g.orientation_end_ms<=private.schedule_effective_slot('afternoon',at_ms)*4800000
      and at_ms-greatest(s.last_signal_ms,g.created_at_ms)<(private.idle_rules()->>'afterMs')::bigint)
$$;

create or replace function private.close_dungeon_party(target uuid, at_ms bigint) returns void
language sql volatile security invoker set search_path='' as $$
  update private.dungeon_parties p set status='cancelled',version=p.version+1,cancelled_at_ms=at_ms where p.id=target;
  update private.dungeon_party_members m set status='cancelled',resolved_at_ms=at_ms
    where m.party_id=target and m.status in ('pending','accepted');
$$;

-- Called under the slot and account guards by Friends. A removal preserves an accepted seat.
create or replace function private.on_dungeon_party_friendship_change(
  first_owner uuid,second_owner uuid,blocked boolean,at_ms bigint
) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare party_row private.dungeon_parties%rowtype; next_slot bigint:=private.schedule_effective_slot('afternoon',at_ms);
begin
  for party_row in
    select p.* from private.dungeon_parties p
    where p.slot_index=next_slot and p.status='open' and exists(
      select 1 from private.dungeon_party_members first_seat join private.dungeon_party_members second_seat
        on second_seat.party_id=first_seat.party_id
      where first_seat.party_id=p.id and first_seat.owner_id=first_owner and second_seat.owner_id=second_owner
        and ((blocked and first_seat.status='accepted' and second_seat.status='accepted')
          or (p.leader_owner_id=first_owner and second_seat.status='pending')
          or (p.leader_owner_id=second_owner and first_seat.status='pending')))
    order by p.id for update
  loop
    if blocked and (select count(*) from private.dungeon_party_members m where m.party_id=party_row.id
      and m.owner_id in (first_owner,second_owner) and m.status='accepted')=2 then
      perform private.close_dungeon_party(party_row.id,at_ms);
    else
      update private.dungeon_party_members m set status='withdrawn',resolved_at_ms=at_ms
        where m.party_id=party_row.id and m.owner_id in (first_owner,second_owner) and m.status='pending';
      if found then update private.dungeon_parties p set version=p.version+1 where p.id=party_row.id; end if;
    end if;
  end loop;
end $$;

create or replace function public.dungeon_party_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; keys text[]; id_key text;
  actor_gladiator uuid; target_gladiator uuid; target_owner uuid; expected_version bigint;
  party_id uuid; invite_id uuid; target_slot bigint; dungeon text; minimum_level integer;
  party_row private.dungeon_parties%rowtype; invite_row private.dungeon_party_members%rowtype;
  prior public.operation_receipts%rowtype; guard_row record;
  now_ms bigint; day_start timestamptz; digest bytea; receipt uuid:=gen_random_uuid(); result jsonb;
  result_id uuid; result_status text;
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
  if keys is null or not (input ?& keys) or input-(keys||array['kind','operationId'])<>'{}'::jsonb then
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
    minimum_level:=private.dungeon_party_required_level(dungeon);
  end if;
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
  if not private.rules_at_least_v2(private.active_rules_version()) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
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
    if party_row.id is not null and party_row.dungeon_id=dungeon and invite_row.id is not null then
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
        insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms)
          values(actor_gladiator,actor_id,dungeon,target_slot,now_ms) returning id into party_id;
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

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',result_id,'status',result_status));
  -- The receipt trigger atomically refuses the entire command at the shared action cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

-- The feed redacts peer eligibility and reads only the actor's own published assignment.
create or replace function public.dungeon_parties_read(actor_id uuid,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  now_ms bigint:=private.planning_now_ms();
  next_slot bigint:=private.schedule_effective_slot('afternoon',now_ms);
  current_slot bigint:=now_ms/4800000; actor_gladiator uuid;
  party jsonb; invites jsonb; candidates jsonb; departure jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.rules_at_least_v2(private.active_rules_version()) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'partyId',p.id,'dungeonId',p.dungeon_id,
    'slotIndex',p.slot_index,'version',p.version,'inviterName',leader.name,'createdAtMs',m.invited_at_ms)
    order by m.invited_at_ms desc,m.id desc),'[]'::jsonb)
    into invites
  from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
    join public.gladiators leader on leader.id=p.leader_gladiator_id
  where m.owner_id=actor_id and m.gladiator_id=actor_gladiator and m.slot_index=next_slot
    and m.status='pending' and p.status='open' and (target_id is null or m.id=target_id)
    and private.friends_are_accepted(actor_id,p.leader_owner_id);
  if target_id is not null then
    if jsonb_array_length(invites)=0 then return jsonb_build_object('ok',false,'code','expired'); end if;
    return jsonb_build_object('ok',true,'value',jsonb_build_object(
      'slotIndex',next_slot,'party',null,'invites',invites,'friends','[]'::jsonb,'departure',null));
  end if;

  select jsonb_build_object('id',p.id,'dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'version',p.version,'members',(
    select jsonb_agg(jsonb_build_object('inviteId',m.id,'gladiatorId',m.gladiator_id,'name',peer.name,
      'status',case when m.gladiator_id=p.leader_gladiator_id then 'leader' else m.status end)
      order by (m.gladiator_id=p.leader_gladiator_id) desc,m.invited_at_ms,m.id)
    from private.dungeon_party_members m join public.gladiators peer on peer.id=m.gladiator_id
    where m.party_id=p.id and m.status in ('pending','accepted')
      and not private.friend_pair_blocked(actor_id,m.owner_id)))
    into party
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
    and mine.status='accepted' and p.status='open' and not private.friend_pair_blocked(actor_id,p.leader_owner_id);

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
    into departure
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    left join private.boundaries b on b.slot_index=p.slot_index
    left join public.activities a on a.slot_index=p.slot_index and a.gladiator_id=actor_gladiator
    left join private.dungeon_run_members run_member on run_member.activity_id=a.id
    left join private.dungeon_runs run on run.run_id=run_member.run_id
    left join private.jobs j on j.id=run.grouping_job_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=current_slot
    and mine.status='accepted' and p.status='open';

  if departure is null and party is null then
    select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'activityId',null,'status','cancelled')
      into departure
    from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
      and mine.status='cancelled' and mine.accepted_at_ms is not null and p.status='cancelled'
    order by p.cancelled_at_ms desc,p.id limit 1;
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object(
    'slotIndex',next_slot,'party',party,'invites',invites,'friends',candidates,'departure',departure));
end $$;

revoke all on function private.dungeon_party_required_level(text),private.lock_dungeon_party_slot(bigint,boolean),
  private.dungeon_party_active(uuid,bigint),private.close_dungeon_party(uuid,bigint),
  private.on_dungeon_party_friendship_change(uuid,uuid,boolean,bigint),
  public.dungeon_party_command(uuid,uuid,jsonb),public.dungeon_parties_read(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.dungeon_party_required_level(text),private.lock_dungeon_party_slot(bigint,boolean),
  private.dungeon_party_active(uuid,bigint),private.close_dungeon_party(uuid,bigint),
  private.on_dungeon_party_friendship_change(uuid,uuid,boolean,bigint),
  public.dungeon_party_command(uuid,uuid,jsonb),public.dungeon_parties_read(uuid,uuid)
  to service_role;

-- BEGIN SQL38 RESTATEMENTS

-- SQL37's action-cap list including the dated party operations.

create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','buy-back','buy-bag-slots','buy-listing','buy-shop','cancel-build',
    'cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing',
    'cancel-spar-invite','change-appearance','claim-daily-reward','create-character','create-dungeon-party',
    'create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','queue-build','redeem-coupon','remove-friend',
    'respond-to-friend-request','respond-to-spar-invite','salvage-item','sell-item','send-feedback',
    'send-friend-request','send-spar-invite','set-looks','set-tournament-opt-in','unblock-player','wear-title']::text[]
$$;

-- SQL37 Friends mutations share the consent lock for removal and block.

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

-- SQL37's worker cleanup also ages out party consent and invites.

create or replace function private.prune_friend_social() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp();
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
    order by stale.slot_index,stale.id limit 250 for update skip locked);
  delete from private.dungeon_party_members m where m.id in (
    select stale.id from private.dungeon_party_members stale
    where (stale.status='pending' and stale.slot_index<=horizon_ms/4800000) or stale.resolved_at_ms<=horizon_ms
    order by stale.slot_index,stale.id limit 500 for update skip locked);
end $$;

-- Phase 5 from SQL35: preserve the repeating revision and overlay one accepted afternoon before freezing.

create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; party_dungeon text;
begin
  select * into b from private.boundaries where slot_index=target;
  -- A multi-slot coordinator transaction can already hold an account guard from an earlier phase.
  -- Try the slot without waiting. The existing phase barrier retries the freeze on contention.
  if target%3=1 and private.rules_at_least_v2(b.rules_version)
    and not private.lock_dungeon_party_slot(target,false) then return 'extension'; end if;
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
    selected_party:=null;
    if bot_directive is null then
      -- Historical authority: latest revision effective by this slot, never the mutable latest-plan row.
      select r.version,r.choice into schedule_version,choice from public.schedule_revisions r where r.gladiator_id=m.gladiator_id
        and r.phase=private.slot_phase(target) and r.effective_slot_index<=target order by r.effective_slot_index desc,r.version desc limit 1;
    else
      -- Bot Arena intent resolves with the same affordability check, outside the human pairing pool.
      schedule_version:=1;
      choice:=jsonb_build_object('kind',case when bot_directive in ('on-call','training') then 'training'
        when bot_directive='arena' then 'arena' else 'rest' end);
    end if;
    if schedule_version is null or prep is null then raise exception 'missing boundary input'; end if;
    if target%3=1 and bot_directive is null and private.rules_at_least_v2(b.rules_version) then
      select p.id,p.leader_gladiator_id=m.gladiator_id,p.dungeon_id into selected_party,party_leader,party_dungeon
      from private.dungeon_party_members consent join private.dungeon_parties p on p.id=consent.party_id
      where consent.slot_index=target and consent.gladiator_id=m.gladiator_id and consent.owner_id=m.owner_id
        and consent.status='accepted' and consent.accepted_at_ms<b.cutoff_ms and p.status='open';
      if found then choice:=jsonb_build_object('kind','dungeon','dungeonId',party_dungeon); end if;
    end if;
    -- SQL34 B3: the build's health-potion share and the units held, frozen at the cutoff (v3 only, never a bot's).
    potion:=case when bot_directive is null then private.frozen_health_potion(m.gladiator_id,b.rules_version) end;
    -- Task 9b: the fights can drink at most the requested kind's most (an Arena choice on a tournament evening, opted in at the cutoff,
    -- may enter a bracket); the frozen count is min(held, that most), the units set aside below, and a most of 0 freezes nothing.
    if potion is not null then
      most:=case when choice->>'kind'='arena' and private.economy_tournament_slot(target) and g.tournament_opt_in
        then greatest(private.health_potion_most('arena',null),private.health_potion_most('tournament',null))
        else private.health_potion_most(choice->>'kind',null) end;
      potion:=case when most>0 then jsonb_set(potion,'{count}',to_jsonb(least((potion->>'count')::bigint,most))) end;
    end if;
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,schedule_version,status)
      values(m.gladiator_id,target,target*4800000,(target+1)*4800000,choice,schedule_version,'preparing') returning id into activity;
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version) values(activity,jsonb_build_object(
      'activityId',activity,'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
      'choice',choice,'scheduleVersion',schedule_version,'build',prep->'snapshot','derived',prep->'derived','costs',prep->'costs',
      'trainingPoints',prep->'trainingPoints','starting',jsonb_build_object(
        'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'level',g.level,'xp',g.xp,
        'earnedPoints',g.earned_points,'unspentPoints',g.unspent_points,'league',g.league,'rating',g.rating,
        'peakStrength',g.peak_strength,'tournamentOptIn',g.tournament_opt_in))
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
      ||case when selected_party is not null then jsonb_build_object('dungeonPartyId',selected_party,
        'dungeonPartyLeader',party_leader) else '{}'::jsonb end
      ||case when bot_directive is not null then jsonb_build_object('botDirective',bot_directive) else '{}'::jsonb end
      ||case when bot_directive='arena' then jsonb_build_object('botArena',jsonb_build_object('name',g.name,
        'snapshot',prep->'arenaFighter','strengthCents',(prep->>'arenaStrength')::numeric*100)) else '{}'::jsonb end
      ||case when potion is not null then jsonb_build_object('healthPotion',potion) else '{}'::jsonb end,
      encode(extensions.gen_random_bytes(32),'hex'),b.rules_version);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

-- Phase 6 from SQL35: a dropped unlock follows the existing unaffordable dungeon path.

create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with chosen as (
    select a.id,a.requested,s.snapshot,s.rules_version,case when private.rules_at_least_v2(s.rules_version) and a.requested->>'kind'='training'
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,case
      when c.kind='dungeon' and c.snapshot ? 'dungeonPartyId' and not coalesce(
        (c.snapshot->'starting'->>'level')::integer>=private.dungeon_party_required_level(c.requested->>'dungeonId'),false)
        then null
      when private.rules_at_least_v2(c.rules_version) then (c.snapshot->'costs'->>c.kind)::numeric::bigint
      when c.kind<>'dungeon' then (c.snapshot->'costs'->>c.kind)::bigint end as cost,
      (c.snapshot->'starting'->'stamina'->>'current')::bigint as stamina
    from chosen c
  ), resolved as (
    select p.*,case when p.kind='dungeon' and p.cost is null then true else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,stamina_debit=case when r.fallback then 0 else r.cost end
  from resolved r where r.id=a.id;
  return null;
end $$;

-- Phase 7 payload from SQL24: emit only eligible frozen activity identities, grouped in a stable order.
create or replace function private.grouping_input(target bigint,dungeon text,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with eligible as (
    select a.id as activity_id,a.gladiator_id,g.name,s.snapshot
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      join public.gladiators g on g.id=a.gladiator_id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=rules
  ), pinned as (
    select array_agg(e.activity_id order by e.activity_id) as activity_ids,
      (array_agg(e.activity_id order by e.activity_id) filter(where e.snapshot->'dungeonPartyLeader'='true'::jsonb))[1] as leader_activity_id
    from eligible e where e.snapshot ? 'dungeonPartyId'
    group by e.snapshot->>'dungeonPartyId' having count(*) between 2 and 3
  ), pins as (
    select jsonb_agg(jsonb_build_object('activityIds',p.activity_ids,'leaderActivityId',p.leader_activity_id)
      order by p.activity_ids[1]) as groups from pinned p
  )
  select jsonb_build_object('kind','dungeon-grouping','slotIndex',target,'dungeonId',dungeon,'rulesVersion',rules,
    'entrants',(select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',e.gladiator_id,'activityId',e.activity_id,'name',e.name,
      'level',e.snapshot->'starting'->'level','build',e.snapshot->'build') order by e.gladiator_id),'[]'::jsonb) from eligible e))
    ||case when pins.groups is not null then jsonb_build_object('pinnedParties',jsonb_build_object('version',1,'groups',pins.groups))
      else '{}'::jsonb end
  from pins
$$;

-- SQL35's hardest-first bot selection keeps the global cap and reserves seats only for automatic rosters.

create or replace function private.boundary_pair(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; season bigint; l text; now_ms bigint:=private.planning_now_ms(); seed text; input jsonb; dungeon text; has_arena boolean;
  required_level integer; humans integer; automatic_humans integer; pool jsonb; chosen uuid[]; used uuid[]:='{}'::uuid[];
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
    -- The coordinator commits all grouping jobs together. Resume the same batch, even after one pool has been accepted.
    -- Hardest first gives the only level-12 bot to Troll Hall when eligible. Each dungeon uses the global vacancy cap.
    for dungeon,required_level in select d.id,d.required_level from (values
      (1,'troll-hall',12),(2,'raider-stronghold',7),(3,'wolf-den',3)) d(priority,id,required_level) order by d.priority loop
      input:=private.grouping_input(target,dungeon,b.rules_version);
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
        where d.slot_index=target and d.directive='on-call' and a.status='preparing' and s.rules_version=b.rules_version
          and a.gladiator_id<>all(used) and (s.snapshot->'starting'->>'level')::int>=required_level
          and (s.snapshot->'starting'->'stamina'->>'current')::bigint>=(s.snapshot->'costs'->>'dungeon')::numeric
        -- Selected bots must fit the automatic rosters even when all of them form one strength band.
        order by a.gladiator_id limit least(3*((humans+2)/3)-humans,3*((automatic_humans+2)/3)-automatic_humans)
      ) candidate;
      used:=used||chosen;
      if jsonb_array_length(pool)>0 then input:=input||jsonb_build_object('bots',pool); end if;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','party:'||target||':'||dungeon,target,null,null,input,encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,now_ms)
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

-- SQL35's assignment verifier checks each immutable pinned roster before writing any run.

create or replace function private.accept_grouping(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; dungeon text; expected jsonb; scoped jsonb; entrant jsonb; pool jsonb; next_bot integer:=0;
  run jsonb; seat jsonb; run_number bigint; seat_number bigint; gid text;
  seen text[]:='{}'::text[]; has_human boolean; has_filler boolean; now_ms bigint;
  pins jsonb; pin jsonb; pin_size integer; supplied_humans jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found or j.kind is distinct from 'pair' or not private.rules_at_least_v2(j.rules_version)
    or j.gladiator_id is not null or j.activity_id is not null or j.slot_index%3<>1
    or j.input->>'kind' is distinct from 'dungeon-grouping' or j.input->'slotIndex' is distinct from to_jsonb(j.slot_index)
    or j.input->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(j.input->'entrants') is distinct from 'array'
    or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'runs') is distinct from 'array' then return false; end if;
  dungeon:=j.input->>'dungeonId';
  pool:=coalesce(j.input->'bots','[]'::jsonb);
  if jsonb_typeof(pool) is distinct from 'array' then return false; end if;
  if dungeon is null or dungeon not in ('wolf-den','raider-stronghold','troll-hall')
    or j.dedupe_key is distinct from 'party:'||j.slot_index||':'||dungeon
    or result-'runs'<>'{}'::jsonb or jsonb_array_length(result->'runs') not between 1 and jsonb_array_length(j.input->'entrants')
    then return false; end if;

  -- Retained jobs omit this extension. New pinned jobs must agree with phase-6 survivors.
  if j.input ? 'pinnedParties' then
    if (j.input->'pinnedParties') is distinct from (private.grouping_input(j.slot_index,dungeon,j.rules_version)->'pinnedParties')
      then return false; end if;
    pins:=j.input->'pinnedParties'->'groups';
    if jsonb_array_length(result->'runs')<jsonb_array_length(pins) then return false; end if;
  end if;

  -- The job froze names. Compare its identities/builds/levels to the preparing activity snapshots, never the live build or name.
  select coalesce(jsonb_object_agg(value->>'gladiatorId',value),'{}'::jsonb) into expected
    from jsonb_array_elements(j.input->'entrants') where jsonb_typeof(value->'gladiatorId')='string'
      and jsonb_typeof(value->'name')='string';
  if (select count(*) from jsonb_object_keys(expected))<>jsonb_array_length(j.input->'entrants') then return false; end if;
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,
    'level',s.snapshot->'starting'->'level','build',s.snapshot->'build')),'{}'::jsonb) into scoped
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=j.slot_index and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=j.rules_version;

  -- Validate the whole proposal before the first insert, including a bad seat in a later run.
  for run,run_number in select value,ordinality from jsonb_array_elements(result->'runs') with ordinality loop
    if jsonb_typeof(run) is distinct from 'object' or jsonb_typeof(run->'seats') is distinct from 'array' then return false; end if;
    if run-array['runId','seats']<>'{}'::jsonb or jsonb_array_length(run->'seats')<>3
      or run->'runId' is distinct from to_jsonb('dungeon:'||j.slot_index||':'||dungeon||':'||run_number) then return false; end if;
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
    has_filler:=false;
    for seat,seat_number in select value,ordinality from jsonb_array_elements(run->'seats') with ordinality loop
      if jsonb_typeof(seat) is distinct from 'object' or seat->'seat' is distinct from to_jsonb(seat_number-1) then return false; end if;
      if seat->>'kind'='human' then
        if has_filler or jsonb_typeof(seat->'gladiatorId') is distinct from 'string' then return false; end if;
        gid:=seat->>'gladiatorId';
        entrant:=expected->gid;
        if entrant is null or gid=any(seen) or seat-array['kind','seat'] is distinct from entrant
          or entrant-array['gladiatorId','name'] is distinct from scoped->gid then return false; end if;
        seen:=array_append(seen,gid);
        has_human:=true;
      elsif seat->>'kind'='bot' then
        gid:=seat->>'gladiatorId';
        if not has_human or gid=any(seen) or pool->next_bot is null or seat-array['kind','seat'] is distinct from pool->next_bot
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
    if not has_human then return false; end if;
  end loop;
  if next_bot<>jsonb_array_length(pool) or cardinality(seen)-next_bot<>jsonb_array_length(j.input->'entrants') then return false; end if;

  now_ms:=private.planning_now_ms();
  for run in select value from jsonb_array_elements(result->'runs') loop
    insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms)
      values(run->>'runId',j.id,j.slot_index,dungeon,encode(extensions.digest(j.seed||':'||(run->>'runId'),'sha256'),'hex'),run,now_ms);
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

-- END SQL38 RESTATEMENTS

notify pgrst,'reload schema';
