-- Patch 2.0.2, the Christmas deer on the Winter pass and an early pass sale end (Avi, 2026-12-03; docs/ROADMAP.md, 2.0.2;
-- docs/superpowers/specs/2026-12-03-patch-2-0-2-design.md, goal 3). Reapplicable source. Committed M01-M47 are immutable; deploy only
-- the separately generated migration M48 (supabase/migrations/*_christmas_deer.sql).
-- Precedent: 40-season-pass.sql (M44), which fixed the Winter pass's reward set at four rewards and its date rule.
--
-- What. A Christmas deer pet (SKU, milestone and look id christmas-deer) is the Winter pass's last reward on the cosmetic ($4.99)
-- track at 25 claimed days (Avi chose 25 over 28 so a few missed days are forgiven). The Ember hound stays at 21 and the free track
-- is unchanged; the deer has no combat bonus. The pass sale may end before the pass does: this year it is published with
-- sales_end_at 2027-01-01T00:00:00Z, the end of 31 December. The pass still lasts 28 days, and claims still end 7 days after it.
-- 1. Catalog: entitlement_products_check, from 49-crossovers.sql, admits christmas-deer as a season reward; its product row.
-- 2. Dates: season_passes_check, from 40-season-pass.sql, replaces sales_end_at=ends_at-48h with sales_end_at>starts_at and
--    sales_end_at<=ends_at-48h. ends_at=starts_at+672h and claims_end_at=ends_at+168h are unchanged. The sale phase, checkout
--    (reserve_payment_order) and the read already use sales_end_at, so they follow an early end unchanged.
-- 3. Rewards: season_pass_milestones_check, from 40-season-pass.sql, admits ('cosmetic',25,'christmas-deer'), and the Winter pass
--    gets that milestone. The insert names no status: on a published pass the milestone guard refuses it (published tracks and
--    milestones are immutable), so the transaction fails instead of shipping a pass without the deer. Push M48 before publishing.
-- 4. Ownership: entitlements_season_origin_check, from 40-season-pass.sql, counts christmas-deer as a Season pass grant;
--    gladiators_look_pet_check, from 40-season-pass.sql, admits it as a pet.
-- 5. Restatements, each from its latest source with only the deer added where the Ember hound is listed: clear_unowned_season_looks
--    and revoke_entitlement (40-season-pass.sql), set_looks (49-crossovers.sql), project_character (51-hard-mode.sql), and the owner
--    read public.owner_state (51-hard-mode.sql), whose list of owned looks names the Ember hound too. guard_season_pass
--    (40-season-pass.sql) publishes only a complete pass, which now has five milestones, not four.
-- Each function's ACL as its last ACL statement states it: guard_season_pass (40-season-pass.sql) and revoke_entitlement
-- (36-payments.sql) the database owner only; clear_unowned_season_looks (40-season-pass.sql), set_looks and project_character
-- (41-skins.sql) EXECUTE for service_role. CREATE OR REPLACE VIEW keeps owner_state's grants; as in every earlier owner_state
-- restatement, none is restated (01-identity.sql's grant would drop the service role's later table privileges).
-- Locks: each ALTER TABLE drop/add constraint takes ACCESS EXCLUSIVE on its table (entitlement_products, season_passes,
-- season_pass_milestones, entitlements, gladiators) while it checks the existing rows; the milestone insert locks the pass row; the
-- view's replacement takes ACCESS EXCLUSIVE on the view; replacing the functions locks no table. Edge: the shared contracts
-- (SEASON_REWARDS, PET_LOOKS) admit the deer; game-command's claim-season-reward and set-looks checks read them, so game-command
-- needs a deploy.
--
-- The function and view restatements sit in the SQL56 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after
-- older sources (SQL36 and SQL40-51 restate these; AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- 1. The deer is a season reward product. Latest source: 49-crossovers.sql (entitlement_products_check).
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku='skin:copper-lantern'
    else false end);
insert into private.entitlement_products(sku,product_type) values('christmas-deer','season-reward') on conflict (sku) do nothing;

-- 2. The sale may end early: after the start, at the latest 48 hours before the end. Latest source: 40-season-pass.sql.
alter table private.season_passes drop constraint if exists season_passes_check,
  add constraint season_passes_check check (
    (status='draft' and starts_at is null and sales_end_at is null and ends_at is null and claims_end_at is null)
    or (starts_at is not null and sales_end_at is not null and ends_at is not null and claims_end_at is not null
      and isfinite(starts_at) and starts_at=date_trunc('day',starts_at,'UTC')
      and ends_at=starts_at+interval '672 hours' and sales_end_at>starts_at and sales_end_at<=ends_at-interval '48 hours'
      and claims_end_at=ends_at+interval '168 hours'));

-- 3. The deer at 25 claimed days on the cosmetic track. Latest source: 40-season-pass.sql. A published pass refuses the insert.
alter table private.season_pass_milestones drop constraint if exists season_pass_milestones_check,
  add constraint season_pass_milestones_check check (milestone_id=reward_sku and (track_id,required_days,reward_sku) in
    (('free',7,'oak-banner'),('free',21,'pine-banner'),('cosmetic',7,'ember-banner'),('cosmetic',21,'ember-hound'),
    ('cosmetic',25,'christmas-deer')));
insert into private.season_pass_milestones(season_id,track_id,milestone_id,required_days,reward_sku)
  select season.id,'cosmetic','christmas-deer',25,'christmas-deer' from private.season_passes season
  where season.access_sku='season-pass-winter'
  on conflict do nothing;

-- 4. A Season pass grant of the deer, and the deer as a pet. Latest source: 40-season-pass.sql.
alter table public.entitlements drop constraint if exists entitlements_season_origin_check,
  add constraint entitlements_season_origin_check check (
    (source='season-pass')=(season_claim_id is not null)
    and (source='season-pass')=(sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer'))
    and (requires_access_sku is null or source='season-pass')
    and season_access_key=coalesce(requires_access_sku,'')
    and (left(sku,12)<>'season-pass-' or source='paypal'));
alter table public.gladiators drop constraint if exists gladiators_look_pet_check,
  add constraint gladiators_look_pet_check check (look_pet in ('camp-dog','ember-hound','christmas-deer'));

-- BEGIN SQL56 RESTATEMENTS
-- Latest source: 40-season-pass.sql (private.guard_season_pass). A complete pass has five milestones. ACL as that file states it.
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
  if old.status in ('published','hidden') and ((to_jsonb(old)-'status') is distinct from (to_jsonb(new)-'status')
      or (old.status <> new.status and (old.status<>'published' or new.status<>'hidden' or old.claims_end_at>private.season_pass_now()))) then
    raise exception 'published Season pass definitions are immutable';
  end if;
  if old.status='draft' and new.status<>'draft' then
    if new.status<>'published' or (select count(*) from private.season_pass_milestones milestone where milestone.season_id=old.id)<>5 then
      raise exception 'publish a complete Season pass';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_season_pass() from public,anon,authenticated,service_role;

-- Latest source: 40-season-pass.sql (private.clear_unowned_season_looks). A worn deer is cleared once it is no longer owned.
-- ACL as that file states it.
create or replace function private.clear_unowned_season_looks(owner uuid) returns void
language sql volatile security invoker set search_path='' as $$
  with current_choice as (
    select gladiator.id,
      gladiator.look_banner in ('oak-banner','pine-banner','ember-banner')
        and not private.owns_payment_look($1,gladiator.look_banner) as clear_banner,
      gladiator.look_pet in ('ember-hound','christmas-deer') and not private.owns_payment_look($1,gladiator.look_pet) as clear_pet
    from public.gladiators gladiator where gladiator.owner_id=$1
  ) update public.gladiators gladiator
    set look_banner=case when current_choice.clear_banner then 'none' else gladiator.look_banner end,
      look_pet=case when current_choice.clear_pet then null else gladiator.look_pet end
    from current_choice where gladiator.id=current_choice.id and (current_choice.clear_banner or current_choice.clear_pet)
$$;
revoke all on function private.clear_unowned_season_looks(uuid) from public,anon,authenticated,service_role;
grant execute on function private.clear_unowned_season_looks(uuid) to service_role;

-- Latest source: 40-season-pass.sql (private.revoke_entitlement). Revoking the deer clears it. ACL as 36-payments.sql states it.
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
  elsif left(revoked_sku,12)='season-pass-' or revoked_sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer') then
    perform private.clear_unowned_season_looks(account);
  end if;
end $$;
revoke all on function private.revoke_entitlement(uuid) from public,anon,authenticated,service_role;

-- Latest source: 49-crossovers.sql (public.set_looks). The deer may be worn when owned. ACL as 41-skins.sql states it.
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
revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;

-- Latest source: 51-hard-mode.sql (private.project_character). An owned, worn deer is shown. ACL as 41-skins.sql states it.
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
      'pet',case when g.look_pet in ('camp-dog','ember-hound','christmas-deer') and private.owns_payment_look(g.owner_id,g.look_pet) then g.look_pet end,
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
revoke all on function private.project_character(uuid) from public,anon,authenticated,service_role;
grant execute on function private.project_character(uuid) to service_role;

-- Latest source: 51-hard-mode.sql (public.owner_state). The deer is listed among owned looks. Its grants are kept.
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
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer') or starts_with(e.sku,'skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;
-- END SQL56 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
