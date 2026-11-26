-- Cloudiator 2.0 homes. Apply after PvE (SQL42) and Strategy (SQL43) on the integrated release head.
begin;

create table if not exists private.home_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null
);
insert into private.home_settings(singleton,enabled) values(true,true) on conflict(singleton) do nothing;

create table if not exists private.home_tiers (
  tier integer primary key check (tier between 1 and 3),
  gold integer not null check (gold >= 0 and (tier <> 1 or gold = 0)),
  spots integer not null check (spots = tier * 2),
  quote_revision bigint not null check (quote_revision between 1 and 9007199254740991)
);
insert into private.home_tiers(tier,gold,spots,quote_revision)
  values (1,0,2,1),(2,60,4,1),(3,150,6,1) on conflict(tier) do nothing;

create table if not exists private.home_trophies (
  trophy_id text primary key,
  title_id text not null unique,
  display_order integer not null unique check (display_order > 0),
  unique(trophy_id,title_id)
);
insert into private.home_trophies(trophy_id,title_id,display_order) values
  ('wanderer','wanderer',1),('bloodied','bloodied',2),('den-breaker','den-breaker',3),
  ('warlords-end','warlords-end',4),('kingslayer','kingslayer',5),('finalist','finalist',6),('victor','victor',7)
  on conflict(trophy_id) do nothing;

create table if not exists private.homes (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  tier integer not null references private.home_tiers(tier),
  revision bigint not null default 1 check (revision between 1 and 9007199254740991),
  invitations_enabled boolean not null default false,
  unique(gladiator_id,tier)
);
create index if not exists homes_tier on private.homes(tier);

create table if not exists private.home_placements (
  gladiator_id uuid not null,
  tier integer not null,
  spot integer not null check (spot between 1 and 6 and spot <= tier * 2),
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
  check (host_gladiator_id <> recipient_gladiator_id and expires_at = sent_at + interval '48 hours')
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
-- The column grant permits internal row locks before sampling expiry. No action updates the expiry of an existing grant.
grant update(expires_at) on private.home_invites to service_role;

-- The SQL38 constraint already accepts parties. Homes use this same rolling retention and budget store.
alter table private.social_send_limits drop constraint if exists social_send_limits_kind_check;
alter table private.social_send_limits add constraint social_send_limits_kind_check
  check (kind in ('friend','spar','dungeon-party','home-invite'));

-- BEGIN SQL44 RESTATEMENTS
-- SQL42 retains Season pass claims and adds Deep commands. Preserve both when registering Homes commands.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-home-invitations','set-looks','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;

-- SQL42 retains the social sweep and Deep attempt retention. Each pass also prunes a bounded page of expired invitations.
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
end $$;
-- END SQL44 RESTATEMENTS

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

commit;
