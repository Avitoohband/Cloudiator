-- Patch 2.0.4 hotfix: the season close (production, 2026-12-20 09:20 UTC to 2026-12-21).
-- Reapplicable source. Committed M01-M61 are immutable; deploy only the separately generated migration M62
-- (supabase/migrations/*_season_close.sql), generated from this whole file and completed by hand.
--
-- What happened. Season 1 opened on 2026-11-22 under rules v2, whose leagues are Bronze, Silver, Gold and Champion. The 2.0 switch to
-- v4 (2026-11-29) added Platinum and Diamond during that season, so the season holds rating rows in all six leagues. When it ended
-- (slot 374533), boundary phase 2 closed it: private.close_season looks up each award in private.season_prizes(season's version,
-- league), which knew Platinum and Diamond only for v3 and v4, returned null for (v2, platinum/diamond) and raised
-- 'unknown season prizes'. The coordinator keeps only the SQLSTATE (P0001) and retries every minute, so no slot was published after
-- 374532: no activity started and every gladiator stood at camp. Replayed in a rolled-back transaction on production (Avi's go):
-- phase 2, private.close_season line 42 at RAISE.
--
-- Fix. A v2 season pays Platinum and Diamond Gold's table, exactly as v3 and v4 do (RULES_V3.seasons.placementsByLeague; Avi chose
-- the fix on 2026-12-21). Rows in those leagues in a v2 season can only come from the switch during it. v1 seasons all closed before
-- 2.0 and keep four leagues; an unknown version or league still returns null and the close still refuses it. Nothing else changes:
-- a v2 season still demotes nobody (private.close_season demotes only seasons opened under v3 or v4).
--
-- After the release the coordinator closes season 1 at the next tick, opens season 2 under the active rules and catches up on the
-- missed slots in order (at most 6 boundaries a tick, each waiting for the previous slot to settle).
-- Relies on: 42-pve30.sql (the latest season_prizes, restated here with 'v2' added to its Platinum and Diamond case). Its replay
-- block is re-committed by tests/db/economy.test.ts reapplyEconomy().
-- Locks: CREATE OR REPLACE FUNCTION locks only the function's catalog row.

begin;

-- BEGIN SQL71 RESTATEMENTS
-- Latest source: 42-pve30.sql. Section change: 'v2' joins v3 and v4 in the Platinum and Diamond case.
create or replace function private.season_prizes(version text, league text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case
    when version='v1' and league in ('bronze','silver','gold','champion') then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when version in ('v2','v3','v4') and league in ('platinum','diamond') then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when private.rules_at_least_v2(version) then case league
      when 'bronze' then '[{"money":200,"renown":100,"title":"champion","badge":"gold"},{"money":120,"renown":60,"title":null,"badge":"silver"},{"money":80,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'silver' then '[{"money":300,"renown":100,"title":"champion","badge":"gold"},{"money":180,"renown":60,"title":null,"badge":"silver"},{"money":120,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'gold' then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'champion' then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    end
  end
$$;
revoke all on function private.season_prizes(text,text) from public,anon,authenticated;
grant execute on function private.season_prizes(text,text) to service_role;
-- END SQL71 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
