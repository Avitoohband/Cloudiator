-- Patch 2.0.1, a third hand-given title: Quality Evaluation Lead (Avi, 2026-12-02; docs/ROADMAP.md, 2.0.1). Reapplicable source.
-- Committed M01-M45 are immutable; deploy only the separately generated migration M46 (supabase/migrations/*_quality_title.sql).
-- Precedent: 23-awards.sql (M29, patch 1.7.1), which added Game Master and High Ground.
--
-- TITLES_V1 (supabase/functions/_shared/domain/titles.ts) gains quality-evaluation-lead after high-ground: family Special, rule
-- line "Finds the bugs before they find you", measure `award`, threshold 1, untiered. Like the other hand-given titles, nobody
-- earns it by playing: no counter, trigger, settlement or back-fill produces the measure `award`, and private.award_titles
-- skips that measure (50-raids.sql). Only the owner gives it, with the existing private.give_title(gladiator_id, title_id),
-- which accepts any rule whose measure is `award`. public.wear_title wears it only for a gladiator that holds it.
--
-- 1. The rules: private.title_rules() restated from its latest source (50-raids.sql, itself from 45-pioneer.sql) with the one
--    new row; tests/db/titles.test.ts compares it with TITLES_V1. Its ACL is restated as 45-pioneer.sql states it (EXECUTE for
--    service_role only). Replacing the function locks no table.
--
-- The restatement sits in the SQL54 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older
-- title sources (AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- BEGIN SQL54 RESTATEMENTS
-- Latest source 50-raids.sql. TITLES_V1's 40 rules in catalog order: the three hand-given ones (measure `award`) after Bannerman.
create or replace function private.title_rules() returns jsonb language sql immutable security invoker set search_path='' as $$
  select '[
    {"id":"founder","measure":"founder","threshold":1,"tier":null},
    {"id":"pioneer","measure":"pioneer-release","threshold":1,"tier":null},
    {"id":"old-guard","measure":"days-in-camp","threshold":100,"tier":null},
    {"id":"bannerman","measure":"banner","threshold":1,"tier":null},
    {"id":"game-master","measure":"award","threshold":1,"tier":null},
    {"id":"high-ground","measure":"award","threshold":1,"tier":null},
    {"id":"quality-evaluation-lead","measure":"award","threshold":1,"tier":null},
    {"id":"wanderer","measure":"expeditions-won","threshold":10,"tier":1},
    {"id":"pathfinder","measure":"expeditions-won","threshold":50,"tier":2},
    {"id":"trailblazer","measure":"expeditions-won","threshold":200,"tier":3},
    {"id":"wolfbane","measure":"woodland-won","threshold":25,"tier":null},
    {"id":"raiders-bane","measure":"outpost-won","threshold":25,"tier":null},
    {"id":"troll-slayer","measure":"mountain-won","threshold":25,"tier":null},
    {"id":"den-breaker","measure":"wolf-den-clears","threshold":1,"tier":null},
    {"id":"warlords-end","measure":"raider-stronghold-clears","threshold":1,"tier":null},
    {"id":"kingslayer","measure":"troll-hall-clears","threshold":1,"tier":null},
    {"id":"dungeoneer","measure":"dungeon-clears","threshold":25,"tier":null},
    {"id":"tiro","measure":"trainings","threshold":10,"tier":1},
    {"id":"disciplined","measure":"trainings","threshold":100,"tier":2},
    {"id":"doctore","measure":"trainings","threshold":400,"tier":3},
    {"id":"bloodied","measure":"arena-wins","threshold":1,"tier":1},
    {"id":"crowd-pleaser","measure":"arena-wins","threshold":25,"tier":2},
    {"id":"lion","measure":"arena-wins","threshold":100,"tier":3},
    {"id":"invictus","measure":"arena-best-streak","threshold":5,"tier":null},
    {"id":"finalist","measure":"tournament-finals","threshold":1,"tier":null},
    {"id":"victor","measure":"tournament-wins","threshold":1,"tier":null},
    {"id":"triumphator","measure":"tournament-wins","threshold":5,"tier":null},
    {"id":"medalist","measure":"season-top-three","threshold":1,"tier":null},
    {"id":"champion","measure":"season-firsts","threshold":1,"tier":null},
    {"id":"thrice-crowned","measure":"season-firsts","threshold":3,"tier":null},
    {"id":"collector","measure":"items-owned","threshold":10,"tier":1},
    {"id":"curator","measure":"items-owned","threshold":40,"tier":2},
    {"id":"antiquarian","measure":"items-owned","threshold":100,"tier":3},
    {"id":"tempered","measure":"tiers-of-one","threshold":3,"tier":null},
    {"id":"connoisseur","measure":"rarities-of-one","threshold":3,"tier":null},
    {"id":"rare-find","measure":"rare-items","threshold":1,"tier":null},
    {"id":"moneyed","measure":"gold-earned","threshold":1000,"tier":1},
    {"id":"patrician","measure":"gold-earned","threshold":4000,"tier":2},
    {"id":"croesus","measure":"gold-earned","threshold":12000,"tier":3},
    {"id":"aerie-rescuer","measure":"prince-tavin-rescued","threshold":1,"tier":null}
  ]'::jsonb
$$;

revoke all on function private.title_rules() from public,anon,authenticated,service_role;
grant execute on function private.title_rules() to service_role;
-- END SQL54 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
