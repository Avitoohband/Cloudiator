-- Cloudiator 2.0.3, SQL63 (M55): the ad test's two campaign codes (Avi, 2026-12-09: "go ahead, add the ad links"; the week-1 test
-- is YouTube Promote and Google Search, $25 each). A character made after arriving by /game/p/yt-ad-01/ or /game/p/google-search-01/
-- is counted for that ad: character creation records a sign-up source only for a code in this registry, active (SQL45), and quietly
-- drops any other. The client issues the same codes (src/features/promo/source.ts, a page per code under src/app/game/p/);
-- tests/domain/promo-source-registry.test.ts keeps the browser codes, the SQL45 and SQL63 seeds and docs/operations/promo-sources.md
-- equal.
-- Data only: no definition, grant or table, so tests/db/economy.test.ts reapplyEconomy() and the capacity model need no change
-- (private.signup_source_codes is already classed). Reapplicable (on conflict do nothing).
-- Relies on: 45-pioneer.sql (private.signup_source_codes).
-- Locks: ROW EXCLUSIVE on private.signup_source_codes for the two inserts.

begin;

insert into private.signup_source_codes(code) values
  ('yt-ad-01'),('google-search-01')
on conflict (code) do nothing;

commit;
