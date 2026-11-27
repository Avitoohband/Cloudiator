-- Forward source draft for the class coverage retune. Apply after SQL42.
-- Both exact damage rolls remain valid so owned items and prepared grants keep their immutable stats.
begin;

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

commit;
