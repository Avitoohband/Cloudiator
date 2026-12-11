-- Patch 2.0.3: stronger level 30 armor (idea 195). Summit Shield, Summit Plate and Crest Boots had the level 27 pieces' armor.
-- Reapplicable source. Committed M01-M57 are immutable; deploy only the separately generated migration M58
-- (supabase/migrations/*_bug_notices.sql), generated from 66-bug-notices.sql and this whole file and completed by hand, this file's
-- data step included (the generator emits no data step).
--
-- Decision. Avi, 2026-12-11: "the level 30 shield has the same stats as the level 27, should be better", then "skip questions for
-- now. do recommendations". Claude's call: each slot's steps continued, Common armor Summit Shield 9 → 9.5, Summit Plate 14 → 15,
-- Crest Boots 5 → 5.5 (Uncommon ×1.15 and Rare ×1.30, rounded half away from zero as before), and pieces players already own rise
-- too. Sunbreak Helm (8) is already above the level 27 helm (7.5). The Arena is unchanged: it fights every level 30 piece with its
-- level 10 counterpart's stats (arenaTier10Item).
--
-- What.
-- 1. private.pve30_item_templates restated from pve30-weapon-retune.sql (the latest source) with the three new armor values.
-- 2. private.pve30_item_matches restated from the same file: the original armor stays valid beside the new one, as the retune kept
--    both weapon rolls, so loot and reward plans prepared before the release, and grants from the previous Edge, still settle.
-- 3. private.level_30_armor(item): the raised armor for one of these pieces that still has its original armor, else null.
-- 4. Trigger raise_level_30_armor, BEFORE INSERT on public.item_instances: such a piece is stored with the raised armor, whatever
--    granted it. It fires after guard_inventory_item (same timing: by name), which has already checked the original.
-- 5. Data step (outside the replay block; historical replay runs no data step): every owned piece with the original armor rises,
--    worn ones too. Both item guards refuse a stat change, so this one statement runs with them off; ALTER TABLE is transactional,
--    so a failure leaves them on, and its SHARE ROW EXCLUSIVE lock holds every other item write until the commit. The changed
--    characters' projection (a deferred constraint trigger) runs before the guards come back on, since PostgreSQL refuses to alter
--    a table with pending trigger events (found by tests/db/pve30.test.ts).
--
-- Release order: this database change first, then the Edge with the new catalog. The previous Edge's grants (original armor) stay
-- valid and are raised on insert; the new Edge's grants carry the raised armor, which only this source accepts.
-- Relies on: 42-pve30.sql and pve30-weapon-retune.sql (the restated functions), 04-inventory-shops.sql and 60-potion-stack.sql
-- (the guards). Its replay block is re-committed last by tests/db/economy.test.ts reapplyEconomy().
-- Locks: CREATE TRIGGER and the data step take SHARE ROW EXCLUSIVE on public.item_instances briefly.

begin;

-- BEGIN SQL67 RESTATEMENTS
-- 1. From pve30-weapon-retune.sql: only summit-shield (9 → 9.5), summit-plate (14 → 15) and crest-boots (5 → 5.5) differ.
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
    ('summit-shield',30,'offHand',0,0,5,9.5),('sunbreak-helm',30,'head',0,0,4,8),
    ('summit-plate',30,'body',0,0,11,15),('crest-boots',30,'feet',0,0,4,5.5)
$$;

-- 2. From pve30-weapon-retune.sql, with the original level 30 armor kept valid beside the new.
create or replace function private.pve30_item_matches(item jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select exists(select 1 from private.pve30_item_templates() t
    left join (values ('reedstring-bow',15),('canal-pike',21),('embercord-bow',28),('ashvault-spear',27),
      ('ridgewire-bow',33),('skychain-spear',31),('horizon-bow',29)) original(template,damage)
      on original.template=t.template
    left join (values ('summit-shield',9::numeric),('summit-plate',14),('crest-boots',5)) original_armor(template,armor)
      on original_armor.template=t.template
    cross join lateral (values (t.damage),(original.damage)) d(damage)
    cross join lateral (values (t.armor),(original_armor.armor)) a(armor)
    cross join (values ('common',1.00),('uncommon',1.15),('rare',1.30)) r(rarity,factor)
    where d.damage is not null and a.armor is not null
      and item->>'catalogVersion'='v2' and item->>'catalogId'=t.template||':'||t.tier||':'||r.rarity
      and item->'tier'=to_jsonb(t.tier) and item->>'rarity'=r.rarity and item->'quantity'='1'::jsonb
      and item->>'binding'='bound' and item->>'origin'='expedition'
      and item->'stats'=jsonb_build_object('damage',round(d.damage*r.factor,2),'intervalMs',t.interval_ms,
        'weight',t.weight,'armor',round(a.armor*r.factor,2),
        'attributes','{"strength":0,"agility":0,"vitality":0,"endurance":0,"precision":0}'::jsonb))
$$;
-- END SQL67 RESTATEMENTS

-- 3. The raised armor for a level 30 piece that still has its original armor; null for every other item.
create or replace function private.level_30_armor(item jsonb) returns numeric
language sql immutable security invoker set search_path='' as $$
  select round(l.armor*r.factor,2)
  from (values ('summit-shield',9::numeric,9.5::numeric),('summit-plate',14,15),('crest-boots',5,5.5)) l(template,original,armor)
  cross join (values ('common',1.00),('uncommon',1.15),('rare',1.30)) r(rarity,factor)
  where item->>'catalogVersion'='v2' and item->>'catalogId'=l.template||':30:'||r.rarity
    and item->'stats'->'armor'=to_jsonb(round(l.original*r.factor,2))
$$;
revoke all on function private.level_30_armor(jsonb) from public,anon,authenticated;
grant execute on function private.level_30_armor(jsonb) to service_role;

-- 4. Every new piece with the original armor is stored with the raised armor.
create or replace function private.raise_level_30_armor() returns trigger
language plpgsql security invoker set search_path='' as $$
declare raised numeric:=private.level_30_armor(new.item);
begin
  if raised is not null then new.item:=jsonb_set(new.item,'{stats,armor}',to_jsonb(raised)); end if;
  return new;
end $$;
revoke all on function private.raise_level_30_armor() from public,anon,authenticated,service_role;
drop trigger if exists raise_level_30_armor on public.item_instances;
create trigger raise_level_30_armor before insert on public.item_instances
  for each row execute function private.raise_level_30_armor();

-- 5. Owned pieces rise once. Rerunning changes nothing: a raised piece no longer has its original armor.
-- BEGIN SQL67 DATA STEP
alter table public.item_instances disable trigger guard_inventory_item;
alter table public.item_instances disable trigger guard_reserved_item;
update public.item_instances i set item=jsonb_set(i.item,'{stats,armor}',to_jsonb(private.level_30_armor(i.item)))
  where i.item->>'catalogId' ~ '^(summit-shield|summit-plate|crest-boots):30:' and private.level_30_armor(i.item) is not null;
-- The update queued the deferred character projection; a table with pending trigger events cannot be altered, so it runs now.
set constraints public.project_changed_character immediate;
alter table public.item_instances enable trigger guard_reserved_item;
alter table public.item_instances enable trigger guard_inventory_item;
-- END SQL67 DATA STEP

commit;
