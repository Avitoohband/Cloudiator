-- Task 22.4: counts and invariants of a restored Cloudiator database (plan 2026-10-18-task-22-retention-operations,
-- Decision 9 and the Review Focus "A restore into a separate database"). One read-only statement that prints one JSON object:
--   counts      rows of every public and private table plus auth.users, compared with the export manifest
--               (scripts/restore-compare.mjs); the manifest counts the COPY rows of the data dump itself.
--   invariants  {name: {ok, violations}} for the grant, ledger and ownership guards:
--     settledSlotsUnique         private.settled_slots: one row per (gladiator, slot), one per activity and per receipt
--     completedActivitiesGuarded every completed activity has its settled_slots guard (the permanent grant guard)
--     ledgerReceiptsUnique       one ledger row per receipt, and every ledger receipt exists
--     walletReconciliation       wallets.money = coalesce(checkpoint.money,0) + sum(ledger.money_delta), and renown alike
--                                (Decision 3's invariant with the folded part in private.wallet_checkpoints)
--     itemsSingleOwner           each item names its own row and owner; a pending build or open listing only holds an
--                                item its own character owns; an item is in at most one open listing
--     inventoryCap               no character holds more than 90 items, including after bag-slot refunds
--     seasonAwardsUnique         one award per (season, character), per (season, league, place) and per receipt
--     foreignKeys                no orphan row under any public or private foreign key (the data load bypasses them)
--     guardsIntact               the grant and ownership guard triggers exist and no public/private trigger is disabled
--     friendPairsConsistent      the social tables are present as a set; links are canonical, bound to their players and unblocked
--     friendlySparReplaysConsistent  spar ownership, consent, frozen inputs and seven-day lifetime agree. Pending invites require an unblocked pair.
--     dungeonPartiesConsistent   party ownership, cutoff consent, unique active seats, capacity and private relation grants agree
--     livePaymentProvenance      a restored live database must have no active test-backed PayPal grant or unresolved test order
-- It is read-only, so tests/db/restore-world.test.ts also runs it against the local database.
with tables as (
  select n.nspname||'.'||c.relname as name, format('%I.%I',n.nspname,c.relname) as ident
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where c.relkind='r' and (n.nspname in ('public','private') or (n.nspname='auth' and c.relname='users'))
), counts as (
  select name, (xpath('/row/n/text()',query_to_xml(format('select count(*) as n from %s',ident),false,true,'')))[1]::text::bigint as n
  from tables
), foreign_keys as (
  -- One orphan count per constraint, MATCH SIMPLE: a row with a null key column references nothing.
  select (xpath('/row/n/text()',query_to_xml(format('select count(*) as n from %s c where %s and not exists (select 1 from %s p where %s)',
      con.conrelid::regclass,
      (select string_agg(format('c.%I is not null',a.attname),' and ' order by k.i)
         from unnest(con.conkey) with ordinality as k(attnum,i) join pg_catalog.pg_attribute a on a.attrelid=con.conrelid and a.attnum=k.attnum),
      con.confrelid::regclass,
      (select string_agg(format('p.%I = c.%I',pa.attname,ca.attname),' and ' order by k.i)
         from unnest(con.conkey,con.confkey) with ordinality as k(child,parent,i)
         join pg_catalog.pg_attribute ca on ca.attrelid=con.conrelid and ca.attnum=k.child
         join pg_catalog.pg_attribute pa on pa.attrelid=con.confrelid and pa.attnum=k.parent)),false,true,'')))[1]::text::bigint as orphans
  from pg_catalog.pg_constraint con
  where con.contype='f' and con.connamespace in ('public'::regnamespace,'private'::regnamespace)
), guards(relation,trigger) as (
  values ('private.settled_slots','guard_frozen'),('public.operation_receipts','guard_receipt'),
    ('private.wallet_checkpoints','guard_wallet_checkpoint'),('private.jobs','guard_job'),
    ('public.item_instances','guard_inventory_item'),('public.item_instances','guard_reserved_item'),
    ('private.market_listings','guard_market_listing'),('private.season_awards','guard_frozen'),
    ('private.arena_ratings','guard_arena_rating'),('public.seasons','guard_season')
), unreconciled as (
  select w.gladiator_id from public.wallets w
  left join private.wallet_checkpoints cp on cp.gladiator_id=w.gladiator_id
  left join (select l.gladiator_id,sum(l.money_delta) as money,sum(l.renown_delta) as renown from public.wallet_ledger l group by l.gladiator_id) l
    on l.gladiator_id=w.gladiator_id
  where w.money<>coalesce(cp.money,0)+coalesce(l.money,0) or w.renown<>coalesce(cp.renown,0)+coalesce(l.renown,0)
), social_schema as (
  select count(*) as present from tables where name in
    ('private.friend_links','private.friend_blocks','private.friend_spars','private.social_send_limits')
), social_state as (
  -- Older backups have none of these tables. Counts still compare against the export manifest, and a partial set fails.
  select case when present=0 then 0 when present<>4 then 1 else
    (xpath('/row/n/text()',query_to_xml($friend_links$
      select
        (select count(*) from private.friend_links f
         left join public.gladiators s on s.id=f.sender_gladiator_id
         left join public.gladiators r on r.id=f.recipient_gladiator_id
         where f.owner_low>=f.owner_high or f.sender_id not in (f.owner_low,f.owner_high)
           or s.owner_id is distinct from f.sender_id
           or r.owner_id is distinct from case when f.sender_id=f.owner_low then f.owner_high else f.owner_low end
           or f.expires_at<=f.created_at or (f.accepted_at is not null and (f.accepted_at<f.created_at or f.accepted_at>=f.expires_at))
           or exists (select 1 from private.friend_blocks b
             where (b.blocker_id,b.blocked_id) in ((f.owner_low,f.owner_high),(f.owner_high,f.owner_low))))
        +(select count(*)-count(distinct (owner_low,owner_high)) from private.friend_links)
        +(select count(*)-count(distinct (blocker_id,blocked_id)) from private.friend_blocks)
        +(select count(*) from private.friend_blocks where blocker_id=blocked_id) as n
    $friend_links$,false,true,'')))[1]::text::bigint end as friend_pairs_consistent,
    case when present<>4 then 0 else
    (xpath('/row/n/text()',query_to_xml($friend_spars$
      select count(*) + (select count(*) from (values ('guard_friend_spar')) expected(trigger_name)
        where not exists(select 1 from pg_catalog.pg_trigger
          where tgrelid='private.friend_spars'::regclass and tgname=expected.trigger_name and tgenabled<>'D')) as n
      from private.friend_spars f
      left join public.gladiators s on s.id=f.sender_gladiator_id
      left join public.gladiators r on r.id=f.recipient_gladiator_id
      where f.sender_id=f.recipient_id or s.owner_id is distinct from f.sender_id or r.owner_id is distinct from f.recipient_id
        or f.expires_at<=f.created_at
        or (f.accepted_at is null and
          (f.replay_expires_at is not null or f.recipe is not null or f.rules_version is not null or f.seed is not null
           or f.log is not null or f.ready_at is not null))
        or (f.accepted_at is not null and
          (f.accepted_at<f.created_at or f.accepted_at>=f.expires_at
           or f.replay_expires_at is distinct from f.accepted_at+interval '168 hours'
           or (case when jsonb_typeof(f.recipe)='array' then jsonb_array_length(f.recipe)<>2 else true end)
           or f.recipe->0->>'gladiatorId' is distinct from f.sender_gladiator_id::text
           or f.recipe->1->>'gladiatorId' is distinct from f.recipient_gladiator_id::text
           or f.rules_version is null or f.rules_version not in ('v1','v3')
           or f.seed is null or f.seed!~'^[0-9a-f]{64}$'))
        or (f.log is null)<>(f.ready_at is null)
        or (f.log is not null and (f.ready_at<f.accepted_at or f.ready_at>=f.replay_expires_at
          or f.log->>'battleId' is distinct from f.id::text or f.log->>'rulesVersion' is distinct from f.rules_version))
        or (f.accepted_at is null and exists (select 1 from private.friend_blocks b
          where (b.blocker_id,b.blocked_id) in ((f.sender_id,f.recipient_id),(f.recipient_id,f.sender_id))))
    $friend_spars$,false,true,'')))[1]::text::bigint end as friendly_spar_replays_consistent
  from social_schema
), party_schema as (
  select count(*) as present from tables where name in ('private.dungeon_parties','private.dungeon_party_members')
), party_state as (
  select case when present=0 then 0 when present<>2 then 1 else
    (xpath('/row/n/text()',query_to_xml($dungeon_parties$
      select
        (select count(*) from private.dungeon_parties party
         left join public.gladiators leader on leader.id=party.leader_gladiator_id
         where leader.owner_id is distinct from party.leader_owner_id or party.slot_index%3<>1
           or party.created_at_ms>=party.slot_index*4800000
           or (party.status='open' and (
             (select count(*) from private.dungeon_party_members member where member.party_id=party.id
               and member.gladiator_id=party.leader_gladiator_id and member.status='accepted')<>1
             or (select count(*) from private.dungeon_party_members member where member.party_id=party.id
               and member.status in ('pending','accepted'))>3))
           or (party.status='cancelled' and exists(select 1 from private.dungeon_party_members member
             where member.party_id=party.id and member.status in ('pending','accepted'))))
        +(select count(*) from private.dungeon_party_members member
          join private.dungeon_parties party on party.id=member.party_id
          left join public.gladiators gladiator on gladiator.id=member.gladiator_id
          where gladiator.owner_id is distinct from member.owner_id or member.slot_index<>party.slot_index
            or member.invited_at_ms<party.created_at_ms or member.invited_at_ms>=member.slot_index*4800000
            or (member.status='accepted' and member.accepted_at_ms is null)
            or (member.accepted_at_ms is not null and (member.accepted_at_ms<member.invited_at_ms
              or member.accepted_at_ms>=member.slot_index*4800000)))
        +(select count(*)-count(distinct (gladiator_id,slot_index)) from private.dungeon_party_members where status='accepted')
        +(select count(*) from pg_catalog.pg_class relation
          where relation.oid in ('private.dungeon_parties'::regclass,'private.dungeon_party_members'::regclass)
            and (not relation.relrowsecurity or has_table_privilege('anon',relation.oid,'SELECT,INSERT,UPDATE,DELETE')
              or has_table_privilege('authenticated',relation.oid,'SELECT,INSERT,UPDATE,DELETE')
              or has_any_column_privilege('anon',relation.oid,'SELECT,INSERT,UPDATE,REFERENCES')
              or has_any_column_privilege('authenticated',relation.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) as n
    $dungeon_parties$,false,true,'')))[1]::text::bigint end as dungeon_parties_consistent
  from party_schema
), payment_schema as (
  select count(*) as present from tables where name in ('public.payment_settings','public.payment_orders','public.entitlements')
), payment_state as (
  -- Also read backups from before SQL53 by checking the ledger directly.
  select case when present=0 then 0 when present<>3 then 1 else
    (xpath('/row/n/text()',query_to_xml($payment_provenance$
      select case when not exists (select 1 from public.payment_settings where singleton) then 1
        when exists (select 1 from public.payment_settings where singleton and environment='live') then
          (select count(*) from public.entitlements e left join public.payment_orders o on o.id=e.order_id
            where e.source='paypal' and e.status='active' and o.environment is distinct from 'live')
          +(select count(*) from public.payment_orders o
            where o.environment<>'live' and o.status in ('created','open','capturing','pending','review'))
        else 0 end as n
    $payment_provenance$,false,true,'')))[1]::text::bigint end as live_payment_provenance
  from payment_schema
), v as (
  select
    (select (count(*)-count(distinct (gladiator_id,slot_index)))+(count(*)-count(distinct activity_id))+(count(*)-count(distinct receipt_id))
       from private.settled_slots) as settled_slots_unique,
    (select count(*) from public.activities a where a.status='completed' and not exists(select 1 from private.settled_slots s
       where s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index and s.activity_id=a.id)) as completed_activities_guarded,
    (select count(*)-count(distinct receipt_id) from public.wallet_ledger)
      +(select count(*) from public.wallet_ledger l where not exists(select 1 from public.operation_receipts o where o.receipt_id=l.receipt_id))
      as ledger_receipts_unique,
    (select count(*) from unreconciled)
      +(select count(*) from private.wallet_checkpoints cp where not exists(select 1 from public.wallets w where w.gladiator_id=cp.gladiator_id))
      as wallet_reconciliation,
    (select count(*) from public.item_instances i where i.item->>'ownerId' is distinct from i.gladiator_id::text or i.item->>'id' is distinct from i.id::text)
      +(select count(*) from public.pending_build_items p where not exists(select 1 from public.item_instances i
          where i.id=p.item_id and i.gladiator_id=p.gladiator_id))
      +(select count(*) from private.market_listings m where m.status='open' and not exists(select 1 from public.item_instances i
          where i.id=m.item_id and i.gladiator_id=m.seller_gladiator_id))
      +(select count(*)-count(distinct item_id) from private.market_listings where status='open') as items_single_owner,
    -- Refunds may reduce the current bag capacity while leaving valid item rows in place.
    (select count(*) from (select gladiator_id from public.item_instances group by gladiator_id having count(*)>90) x) as inventory_cap,
    (select (count(*)-count(distinct (season_index,gladiator_id)))+(count(*)-count(distinct (season_index,league,place)))
       +(count(*)-count(distinct receipt_id)) from private.season_awards) as season_awards_unique,
    (select coalesce(sum(orphans),0) from foreign_keys) as foreign_keys,
    -- A listed guard that is missing, plus every disabled trigger (a disabled listed guard counts once).
    (select count(*) from guards g where not exists(select 1 from pg_catalog.pg_trigger t
       where t.tgrelid=to_regclass(g.relation) and t.tgname=g.trigger))
      +(select count(*) from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
          where not t.tgisinternal and t.tgenabled='D' and c.relnamespace in ('public'::regnamespace,'private'::regnamespace)) as guards_intact
)
select jsonb_build_object(
  'counts',(select jsonb_object_agg(name,n) from counts),
  'invariants',jsonb_build_object(
    'settledSlotsUnique',jsonb_build_object('ok',settled_slots_unique=0,'violations',settled_slots_unique),
    'completedActivitiesGuarded',jsonb_build_object('ok',completed_activities_guarded=0,'violations',completed_activities_guarded),
    'ledgerReceiptsUnique',jsonb_build_object('ok',ledger_receipts_unique=0,'violations',ledger_receipts_unique),
    'walletReconciliation',jsonb_build_object('ok',wallet_reconciliation=0,'violations',wallet_reconciliation),
    'itemsSingleOwner',jsonb_build_object('ok',items_single_owner=0,'violations',items_single_owner),
    'inventoryCap',jsonb_build_object('ok',inventory_cap=0,'violations',inventory_cap),
    'seasonAwardsUnique',jsonb_build_object('ok',season_awards_unique=0,'violations',season_awards_unique),
    'foreignKeys',jsonb_build_object('ok',foreign_keys=0,'violations',foreign_keys),
    'guardsIntact',jsonb_build_object('ok',guards_intact=0,'violations',guards_intact),
    'friendPairsConsistent',jsonb_build_object('ok',friend_pairs_consistent=0,'violations',friend_pairs_consistent),
    'friendlySparReplaysConsistent',jsonb_build_object('ok',friendly_spar_replays_consistent=0,'violations',friendly_spar_replays_consistent),
    'dungeonPartiesConsistent',jsonb_build_object('ok',dungeon_parties_consistent=0,'violations',dungeon_parties_consistent),
    'livePaymentProvenance',jsonb_build_object('ok',live_payment_provenance=0,'violations',live_payment_provenance)))::text as restore_check
from v cross join social_state cross join party_state cross join payment_state;
