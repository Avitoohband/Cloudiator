# Release evidence

Cloudiator’s record of release measurements, test environments and open issues. The original Task 23 evidence is organized
by lane.

## 2.0 capacity at 200 players (2026-11-30)

**Avi’s decision (2026-11-30).** Proceed with the 2.0 release for the current 21 players on the Free plan. Codex will speed up the game tick in parallel. Review Supabase Pro (about $25/month) when the game reaches roughly 40 players or the physical database nears 400 MB. Upgrading requires Avi’s explicit go. [Weekly capacity check](runbook.md#weekly-20-capacity-check) · [Supabase pricing](https://supabase.com/pricing)

The local Design stack replayed M01–M45. `node scripts/resource-report.mjs --players 200 --viewers 200 --slots 6` ran the
worker simulation and the local capacity suite. The fixture ran 200 characters through six measured slots on mixed schedules
and three on the new-character schedule, with warm-up and the real Edge worker. The database projection uses measured local
row sizes and retention windows. The traffic model combines local Data API response sizes, 200 modeled viewers and 10
commands per player per day. The dispatch ceiling assumes maximum worker dispatches throughout the month. These are local
timings and projections against Cloudiator’s operating budgets.

Both suites passed (2/2 simulation and 5/5 database). The report exited 1 because budget checks failed. The Edge start time matched before and after (`2026-11-30T07:25:23.526613345Z`). [Report JSON](../../../logs/p20-capacity-20261130/report.json) · [Suite log](../../../logs/p20-capacity-20261130/suites.log) · [Exit and Edge record](../../../logs/p20-capacity-20261130/run.txt)

| Metric | Used | Budget | Share | Verdict |
| --- | ---: | ---: | ---: | --- |
| Boundary publication after the tick fix, worst of six v4 windows | 62.6 s | 120 s | 52.2% | OK |
| Database at 90 days, mixed schedules | 1.652 GB | 500 MiB | 315.1% | Blocker |
| Database at 90 days, new-character schedule | 1.462 GB | 500 MiB | 278.8% | Blocker |
| Database after one year, mixed / new-character schedules | 2.683 / 2.285 GB | 500 MiB | 511.7% / 435.9% | Risk |
| Gzip client egress, 30–31 days | 6.093–6.231 GB | 3 GB | 203.1–207.7% | Blocker |
| Raw client egress, 30–31 days | 30.113–30.805 GB | 3 GB | 1,003.8–1,026.8% | Blocker |
| Raw egress with backend traffic, 30–31 days | 36.343–37.178 GB | 3 GB | 1,211.4–1,239.3% | Blocker |
| Projected worker and command invocations, 30–31 days | 150,906–155,923 | 300,000 | 50.3–52.0% | Pass |
| Invocations at the dispatch ceiling, 30–31 days | 336,000–347,200 | 300,000 | 112.0–115.7% | Blocker |
| Worst worker workload, tournament bout batch | 192.3 ms | 2,000 ms | 9.6% | Pass |
| Season close, 4 leagues × 500 rows | 48.6 ms | 43,950 ms | 0.1% | Pass |
| Standings page / one row, at 1,000 rows | 4.6 / 4.3 ms | 750 ms | 0.6% / 0.6% | Pass |

Before the tick fix, the worst v1 boundary was 301.563 s (251.3% of budget) on the new-character schedule. The longest mixed-schedule boundary took 242.2 s. The v1 re-measurement on `92931cc` brought the worst window to 62.847 s (52.4%), with stable Edge. The first v4 run on `271fbc7` met the timing target at 62.833 s worst and failed the suite on an aggregate deferral assertion at slot 301. [Before the fix](../../../logs/p20-capacity-20261130/report.json) · [v1 re-measurement](../../../logs/p20-tick-20261130/measure-v1/report.json) · [First v4 report](../../../logs/p20-tick-20261130/measure-v4/report.json) · [First v4 suite log](../../../logs/p20-tick-20261130/measure-v4/suites.log)

The v4 rerun on `6f5a9e4` ran `node scripts/resource-report.mjs --rules v4 --players 200 --viewers 200 --slots 6`. Slots 300–305 published in 62.1, 62.6, 62.6, 62.1, 62.5 and 62.6 s. The worst was 62.623 s, within the 96 s headroom target. All six windows settled 200 predecessor activities by publication. The split counters recorded zero unprocessed jobs and four coordinator-busy deferrals, one in slot 302 and three in slot 305. The suite passed 1/1, the command exited 0 and Edge `StartedAt` matched before and after. The other budget rows above are from the original v1 measurement. [v4 rerun report](../../../logs/p20-tick-20261130/measure-v4b/report.json) · [Suite log](../../../logs/p20-tick-20261130/measure-v4b/suites.log) · [Exit and Edge record](../../../logs/p20-tick-20261130/measure-v4b/run.txt)

Task 23.3’s 50-character worst boundary was 61.6 s after M19. Task 23.7’s M21 follow-up projected 409.8 MiB at 90 days for
50 characters on mixed schedules. The resource blockers above apply to the 200-player scenario and its planning budgets. [50-character baseline](#budgets) · [M21 follow-up](#task-237-the-database-re-measured-m21)

Compare due jobs, dispatch capacity and processing time per tick before tuning SQL. [Scheduled queue diagnostics](../../AGENTS.md#postgres-scheduled-queue-diagnostics--persistent-project-override)

## Lane A: capacity

**Status (Task 23.7, 2026-10-19): the database is within its 500 MB budget at 90 days in both scenarios; after a year it is a
named risk, with the after-launch compaction plan. Egress fails only under a hosted condition (Task 24), and the dispatch
ceiling is a named risk.** Task 23.3 measured the database as a blocker against 250 MB. Avi then chose A + C + D (the
[database budget design](../superpowers/specs/2026-10-19-database-budget-design.md)), and Task 23.7 built A.1 and D ("Task
23.7: the database re-measured" below).
- The boundary-latency blocker this measurement found is fixed (M19, corrected by M20; "Boundary latency" below), but with
  **zero headroom**: at 50 all-expedition characters the cutoff tick is exactly full, and a 51st character would bring the
  121.6 s publication back (derived, not measured). It is a named risk (risk 5).
- Task 23.3, measured on 2026-10-19 on the local stack. Nothing here is a hosted measurement: hosted CPU, compression and billing
  are Task 24 checks.

### Task 23.7: the database re-measured (M21)

Avi's decision (2026-10-19):
- The internal database budget is 500 MB (524,288,000 bytes), and the health report warns at 400 MB.
- Completed jobs' payloads are emptied once their slot has settled (M21; `docs/operations/migrations.md`).
- Idle characters pausing (C) is Task 23.8, built and reviewed since (M22). These figures do not count it: every character
  stays active.

**Command and run.**
- `node scripts/resource-report.mjs` (50 players, 50 viewers, 4 slots), 18:30:56–18:33:24 UTC on the M01–M21 replay.
- The Edge container's start time was unchanged (18:30:24). Both suites passed (2/2 and 4/4).
- Exit 1 only because of the egress lines with backend traffic (risk 2, a Task 24 condition, as before).
- An earlier run on the source-applied database (17:56–17:58) agrees with it within 0.1 % on every database figure.
- Raw client egress came out at 80.7–82.7 % in this run, against 76.4–78.3 % at 17:56: run-to-run variance of the egress
  measurement, which the trim does not touch (it runs after the reads are measured). It sits at the risk line, as before.

| Database (50 characters, all active every slot, 10 commands a day) | Task 23.3 | After M21 | Share of 500 MB | Verdict |
|---|---|---|---|---|
| 90 days, mixed schedules | 445.4 MiB | 409.8 MiB | 82.0 % | under the budget; risk (over 80 %) |
| One year, mixed schedules | 685.2 MiB | 649.7 MiB | 129.9 % | **risk** (after-launch compactions) |
| 90 days, new-character schedule | 376.2 MiB | 346.1 MiB | 69.2 % | ok |
| One year, new-character schedule | 568.5 MiB | 539.3 MiB | 107.9 % | **risk** (after-launch compactions) |

- **The trim** saves about 35 MiB (mixed) and 29 MiB (new-character schedule) at 90 days.
  - A job row is modeled at 2,109 B with its payloads and 867 B compacted (mixed; 2,061 and 866 B on the new-character
    schedule). The fixed columns, the seed and the seven indexes stay.
  - A job keeps its payloads for 20 slots: 19 behind the checkpoint, plus the hourly tick's lag
    (`JOB_PAYLOAD_SLOTS` in `tests/performance/capacity-model.ts`).
  - The detail class at 90 days falls from 139.5 to 104.2 MiB (mixed), and from 111.3 to 81.8 MiB.
- **Cross-check (in the test only).** The capacity case compacts the run's settled slots through `private.cleanup_history`:
  three calls, of 757, 278 and 0 jobs, in 31, 5 and 1 ms. The unsettled last slot's 280 jobs keep their payloads. The case
  then rewrites `private.jobs` with `VACUUM FULL`. Per row, for that mix of 1,035 compacted and 280 full rows:
  - modeled live size 943 B;
  - measured live size 910 B;
  - file growth 829 B, 12 % under the model (the rebuilt indexes are fuller than the model's 75 %).
  The case asserts the file growth within 25 % of the model.
- **The gate.**
  - `CAPACITY_GATE=1` now enforces both 90-day figures. The one-year figures are recorded and reported as a risk, never a
    blocker.
  - The release gate passed end to end (`npm run verify`, exit 0; "Release gate (Task 23.6)", the Task 23.7 run).
- **The 400 MB warning** (419,430,400 bytes):
  - At the mixed worst case it comes before day 90: 409.8 MiB is 429.7 million bytes.
  - On the new-character schedule it comes after about 5½ months: about 2.6 months past day 90, at 21 MiB a month of
    permanent rows.
  - Real figures are lower by every idle or unscheduled character.
  - The warning is the trigger for the structural compactions: settled slots as per-character ranges, and command receipts
    older than 90 days as a fingerprint (Avi's decision, 2026-10-19: after launch).
- **Physical size** can run above the modeled figures until autovacuum reuses the space a compaction frees. The health
  report's warning and alert read the physical `pg_database_size`.

### How it was measured

- **Command:** `node scripts/resource-report.mjs` (defaults `--players 50 --viewers 50 --slots 4`). It discovers the local
  stack in memory, refuses anything that is not loopback, and runs two suites:
  - `tests/performance/simulation.test.ts` (pure code, also in `npm test`);
  - `tests/db/capacity.test.ts` (also in `npm run test:db`).
  The arithmetic is in `tests/performance/capacity-model.ts`, pinned by `tests/performance/capacity-model.test.ts`.
- **Gate** (controller ruling, 2026-10-19): `tests/db/capacity.test.ts` enforces the database budget at 90 days (both
  scenarios), the invocation budget and the raw-egress budget only with `CAPACITY_GATE=1`. Since Task 23.7 the one-year
  database figures are recorded and reported as a risk, never enforced.
  - Without the flag (a plain `npm run test:db`), the case still measures and records every number and checks the run itself.
    A plain run therefore never fails on a budget.
  - The boundary-publication check (every window under 120 s) has been on since the fix, at up to 50 characters (spec §10.4's
    load). With `--players` above 50 the windows are still recorded, and the report's boundary line gives their verdict.
  - The cadence case (`publishes within 120 s after a slot of expeditions …`) always runs 50 characters, whatever `--players`
    is (fix round 1).
  - The measured sections are printed on the console only in a report run (or with `CLOUDIATOR_MEASUREMENTS=1`); a plain
    `npm test` or `npm run test:db` prints none of them (fix round 1), and since Task 23.6 neither does the gate's
    `CAPACITY_GATE=1` run, whose failed checks name their numbers (C23). A measurement the suites did not produce is reported
    as `missing` and fails the report, never `ok`.
  - Task 23.6's release gate runs the file with the flag. Since Task 23.7 it passes: at 90 days the database is at 82.0 % and
    69.2 % of 500 MB. The one-year figures (129.9 % and 107.9 %) remain a named risk, with the structural compactions after
    launch (risk 1; "Gate of record" below).
  - The report's verdicts and exit code do not depend on the flag.
- **Environment:**
  - 13th Gen Intel Core i9-13900K (32 logical cores, 32 GiB), Windows 11 Pro 10.0.26200;
  - Node 22.19.0 (V8 12.4);
  - PostgreSQL 17.11 in the Supabase CLI 2.120.0 stack (M01–M19 replayed), Docker Desktop.
  - The recorded run is 12:53–12:55 UTC (exit 1: the database budget), with the Edge container's start time unchanged
    (12:31:44.11).
  - Pre-fix runs (M18) at 11:55–11:57 and 12:07–12:09 recorded the same verdicts but the boundary's.
- **Measurement world (scenario 1, the upper bound):**
  - 50 real characters (real creation, then placed at historical slots by the operator, as the Arena tests do);
  - three rotating schedules with no Rest: Arena / Arena / Woodland, Woodland / Arena / Training, Training / Arena / Arena;
  - every character opted in and starting rested, so no slot of the run falls back to Rest.
  Each regular slot mixes 17 Arena, 17 Woodland expedition and 16 Training. Slot 301 (Saturday 17:20 UTC) is a tournament
  slot, where all 50 enter one Bronze bracket.
- **Scenario 2 (the default):** the same 50 characters on the new-character schedule, Training / Woodland / Rest.
- **Cadence:**
  - a warm-up slot, then the measured slots;
  - each ticked every minute of database time for all 80 minutes, 300 ms into the minute;
  - each tick runs pg_cron's `private.cron_tick()` and the real private Edge worker through pg_net, and waits until every
    invocation answers.
  That is 400 ticks (67.3 s of wall time) for scenario 1 and 320 ticks (22.7 s) for scenario 2.
- **What the run counts:** dispatches per tick, revision changes per tick, and rows added per slot in every table.
- **Row sizes** are modeled from the live rows:
  - the tuple as `pg_column_size(row)` gives it (TOAST values compressed);
  - plus a line pointer;
  - plus one entry per index at 75 % leaf fill;
  - then a 20 % allowance for autovacuum's equilibrium.
  The `VACUUM FULL` cross-check (tables with at least 200 rows) puts the live estimate within 15 % of the compact file size
  per row. Examples (modeled live / compact): jobs 1,761 / 1,819 B; activities 788 / 852 B; receipts 860 / 931 B; settled slots
  229 / 246 B. The run's own file growth per row is 1.6 to 2.7 times larger, because of dead row versions and first pages.
- **Read sizes** are real local Data API responses of the app's own read adapters (`src/lib/api/reads.ts`), as a visitor
  (anon) and as a signed-in player. Bodies are compressed with node zlib (gzip level 6, brotli quality 5), and headers are
  counted uncompressed. Local Kong does not compress, so hosted compression is a Task 24 check.

### The report

Task 23.3's output of `node scripts/resource-report.mjs` (exit 1: the database budget), before M21 and against the 250 MB
budget (Task 23.7's re-measured database figures are above), condensed. The `measured` block (every table's
rows and row sizes, the per-tick record) is left out. Database figures are bytes; read sizes are raw / gzip / brotli body
bytes, before their headers.

```json
{
  "ok": false,
  "target": "local",
  "options": {"players":50,"viewers":50,"slots":4},
  "database": {"bytesPerSlot":1297693,"steadyStateBytes":466985714,"atOneYearBytes":718527796,"budgetBytes":262144000,"permanentBytesPerMonth":27399294,"defaultSchedule":{"bytesPerSlot":1034846,"steadyStateBytes":394485422,"atOneYearBytes":596105288,"permanentBytesPerMonth":21953234}},
  "invocations": {"perSlot":{"regularPerSlot":21.5,"tournamentPerSlot":23.5,"weighted":21.5},"perMonth":{"30d":{"worker":11628,"commands":30000,"total":41628,"ceiling":246000},"31d":{"worker":12015,"commands":31000,"total":43015,"ceiling":254200}},"budget":300000},
  "egress": {
    "perRead": {
      "revision": {"visitor":[115,114,83],"player":[115,114,82]},
      "world": {"visitor":[29069,3975,3691],"player":[29069,3975,3692]},
      "ownerStarter": {"visitor":[0,0,0],"player":[2611,882,830]},
      "timelineArena": {"visitor":[17150,1614,1375],"player":[17152,1616,1376]},
      "timelineOwn": {"visitor":[12945,1659,1470],"player":[13443,1998,1773]},
      "timelineTraining": {"visitor":[318,296,233],"player":[320,298,235]},
      "timelineTournament": {"visitor":[18955,1980,1677],"player":[19360,2280,1937]},
      "profile": {"visitor":[655,394,369],"player":[655,394,369]},
      "recent": {"visitor":[18775,3545,3206],"player":[18775,3545,3206]},
      "seasons": {"visitor":[81,81,67],"player":[81,81,67]},
      "standings": {"visitor":[8897,1880,1741],"player":[8897,1880,1741]},
      "standingOf": {"visitor":[215,198,172],"player":[215,198,172]},
      "tournament": {"visitor":[60252,10203,9301],"player":[60252,10203,9301]},
      "tournamentLog": {"visitor":[12844,1341,1128],"player":[12844,1341,1128]},
      "market": {"visitor":[24107,2862,2533],"player":[24107,2862,2533]},
      "command": {"visitor":[0,0,0],"player":[116,116,96]},
      "authLookup": {"visitor":[0,0,0],"player":[1446,426,381]},
      "authRefresh": {"visitor":[0,0,0],"player":[2646,1326,1281]},
      "owner": {"visitor":[0,0,0],"player":[26908,3036,2840]}
    },
    "perMonthPlayers": {"30d":{"raw":1289869463,"gzip":310796279,"brotli":293174249},"31d":{"raw":1323088333,"gzip":319054334,"brotli":300984719}},
    "perMonthViewers": {"30d":{"raw":1023625646,"gzip":245800877,"brotli":230675923},"31d":{"raw":1047969722,"gzip":251892419,"brotli":236403115}},
    "perMonthBackend": {"30d":{"raw":1075160697,"gzip":194266707,"brotli":181493579},"31d":{"raw":1107204008,"gzip":200370102,"brotli":187236429}},
    "budget": 3000000000
  },
  "worker": {"worstCombatMs":6.7,"batch5Ms":18.4,"bracket50Ms":2.7,"tournamentBatch5Ms":185.8},
  "seasonClose": {"ms50":11,"ms500":26},
  "standings": {"pageMs":4.5,"oneRowMs":4.5},
  "boundary": {"targetMs":120000,"publishedMs":{"mixed":[[300,61600],[301,61587],[302,61547],[303,61578]],"defaultSchedule":[[300,61494],[301,61510],[302,61503]]}},
  "budgets": [
    ["database at 90 days, mixed schedules",178.1,"blocker"],
    ["database after one year, mixed schedules",274.1,"blocker"],
    ["database at 90 days, new-character schedule",150.5,"blocker"],
    ["database after one year, new-character schedule",227.4,"blocker"],
    ["invocations, 30-day month",13.9,"ok"],
    ["invocations, 31-day month",14.3,"ok"],
    ["invocations at the dispatch ceiling, 30-day month",82,"risk"],
    ["invocations at the dispatch ceiling, 31-day month",84.7,"risk"],
    ["egress raw, players and viewers, 30-day month",77.1,"ok"],
    ["egress raw, players and viewers, 31-day month",79,"ok"],
    ["egress gzip, players and viewers, 30-day month",18.6,"ok"],
    ["egress gzip, players and viewers, 31-day month",19,"ok"],
    ["egress raw with backend traffic, 30-day month",113,"blocker"],
    ["egress raw with backend traffic, 31-day month",115.9,"blocker"],
    ["boundary publication at 50 characters (worst window)",51.3,"ok"],
    ["worker worst 120 s fight",0.3,"ok"],
    ["worker batch of 5",0.9,"ok"],
    ["worker 50-entrant bracket",0.1,"ok"],
    ["worker tournament bout batch",9.3,"ok"],
    ["season close, 4 leagues x 50",0,"ok"],
    ["season close, 4 leagues x 500",0.1,"ok"],
    ["standings page at 1,000 rows (Data API)",0.6,"ok"],
    ["one standing row at 1,000 rows (Data API)",0.6,"ok"]
  ]
}
```

### Budgets

| Budget | Used | Limit | Share | Verdict |
|---|---|---|---|---|
| Database at 90 days, mixed schedules (Task 23.7, M21) | 409.8 MiB (Task 23.3: 445.4) | 500 MiB | 82.0 % (Task 23.3: 178.1 % of 250) | risk, under the budget |
| Database after one year, mixed schedules (Task 23.7, M21) | 649.7 MiB (Task 23.3: 685.2) | 500 MiB | 129.9 % (Task 23.3: 274.1 % of 250) | **risk** (after-launch compactions; Avi's decision) |
| Database at 90 days, new-character schedule (Task 23.7, M21) | 346.1 MiB (Task 23.3: 376.2) | 500 MiB | 69.2 % (Task 23.3: 150.5 % of 250) | ok |
| Database after one year, new-character schedule (Task 23.7, M21) | 539.3 MiB (Task 23.3: 568.5) | 500 MiB | 107.9 % (Task 23.3: 227.4 % of 250) | **risk** (after-launch compactions; Avi's decision) |
| Boundary publication at 50 characters (worst of 7 windows) | 61.6 s (before M19: 121.6 s) | 120 s | 51.3 % (before: 101.3 %) | **risk: zero headroom** (fixed by M19 at exactly 50; a 51st all-expedition character steps back to about 121.6 s, derived; risk 5) |
| Egress raw, players and viewers, 31-day month | 2.371 GB | 3 GB | 79.0 % | ok, at the risk line |
| Egress gzip, players and viewers, 31-day month | 0.571 GB | 3 GB | 19.0 % | ok |
| Egress raw with backend traffic, 31-day month | 3.478 GB | 3 GB | 115.9 % | **blocker if hosted counts it uncompressed** |
| Invocations, 31-day month (10 commands a player a day) | 43,015 | 300,000 | 14.3 % | ok |
| Invocations at the dispatch ceiling, 31-day month | 254,200 | 300,000 | 84.7 % | risk |
| Worker: worst 120 s fight / batch of 5 / bracket / bout batch | 6.7 / 18.4 / 2.7 / 185.8 ms | 2,000 ms | ≤ 9.3 % | ok (this machine) |
| Season close, 4 × 50 / 4 × 500 rows | 11.0 / 26.0 ms | 43,950 ms | ≤ 0.1 % | ok |
| Standings page / one row at 1,000 rows (Data API) | 4.5 / 4.5 ms | 750 ms | 0.6 % | ok |

For the 30-day month:
- raw egress is 77.1 %, and 113.0 % with backend traffic;
- the dispatch ceiling is 82.0 %;
- invocations are 13.9 %.

### Database

**Retention windows** (14-operations.sql's matrix):
- detail: 126 slots (7 days);
- summaries: 1,620 slots (90 days);
- permanent: settled slots, receipts (a settlement receipt compacted at 90 days), season archives;
- operational: the dispatch log for 48 hours, cron's run log for 7 days, pg_net for 6 hours.

A week has 124 regular slots and 2 tournament slots; a tournament slot's rows are its own window plus its settlement.

**Per slot (scenario 2), the main rows:**

| Table (class) | Rows | Modeled bytes/row | Bytes/slot |
|---|---|---|---|
| jobs (detail) | 250 | 2,052 | 513 KB |
| activity_stages (detail) | 133 | 952 | 127 KB |
| expedition_plans (detail) | 17 | 5,484 | 91 KB |
| activity_snapshots (detail) | 50 | 1,802 | 90 KB |
| activities (summary) | 50 | 903 | 45 KB |
| recent_results (summary) | 50 | 506 | 25 KB |
| settled_slots (permanent) | 50 | 274 | 14 KB |
| operation_receipts, settlement (permanent) | 17 | 1,016, then 306 compacted | 17 KB |

**Arithmetic at 90 days** (scenario 2; scenario 1 in brackets):
- **Detail** (126 × the detail bytes a slot): 111.3 MiB (139.5). Jobs alone are about 62 MiB: 250 × 126 × 2,052 B.
- **Summaries** (1,620 × the summary bytes a slot): 117.0 MiB (130.5). Activities are about 70 MiB: 50 × 1,620 × 903 B; recent
  results about 39 MiB.
- **Permanent:** 47.3 MiB (74.3). Settled slots are about 21 MiB: 50 × 1,620 × 274 B.
- **Commands** (10 a player a day): 80.8 MiB.
  - Receipts: 50 × 10 × 90 × 787 B, permanent, never compacted.
  - 90-day rows: one beside each receipt, at the largest of a listing with its offer, a ledger row or a superseded schedule
    revision (1,095 B).
- **System:** 15.8 MiB.
  - The catalogs, extensions and empty tables. The local catalog is bloated by tests, so this is conservative.
  - Cron's 7-day run log, pg_net's 6 hours, and Auth's rows for 50 accounts.
- **Player state** with a full 60-item inventory each: 3.5 MiB. **Seasons:** 0.1 MiB.

**After one year:** permanent rows grow by 20.9 MiB a month (26.1 in scenario 1), and command receipts by about 11.3 MiB a
month at 10 commands. A season adds 37 KB.

**Command-rate sensitivity** (scenario 2, 90 days / one year):

| Commands a player a day | 90 days | One year |
|---|---|---|
| 0 | 295.4 MiB | 384.5 MiB |
| 5 | 335.8 | 476.5 |
| 10 | 376.2 | 568.5 |
| 20 | 457.0 | 752.5 |

Even with no commands and no autovacuum allowance (÷ 1.2), the year is over budget. This budget is Avi's decision (controller
ruling: retention and database sizing are not changed in Task 23.3).

### Boundary latency (spec §10.4, Global Constraints)

**Observed before M19** (M18; runs at 11:40–11:57, both scenarios):

| Run | Publication after the cutoff |
|---|---|
| Scenario 1, slots 300 / 301 / 302 / 303 | 121.6 / 121.6 / 61.8 / 121.6 s |
| Scenario 2, slots 300 / 301 / 302 | 61.6 / 61.6 / 121.6 s |

Every boundary whose previous slot had expeditions took a third tick.
- An expedition's settlement job depends on its last reveal, the "Arrive at camp" stage, which falls due exactly at the next
  cutoff.
- The cutoff tick's `dispatch_workers()` counted only dependency-ready jobs: 50 reveals at an all-expedition cutoff, so three
  invocations.
- `runWorker` claims settlements before reveals, so the released settlements waited for minute 1 and preparation for minute 2.

**Fixed by M19** (`supabase/sql/15-release.sql`, third part; `docs/operations/migrations.md`, M19):
- `dispatch_workers()` also counts a settlement whose every unfinished prerequisite is a claimable due reveal.
- `claim_jobs(…,'settlement',…)` leases such a settlement together with those reveals, reveals first and never split across the
  cap. The unchanged worker completes the reveal, then settles.
- Unchanged: the five invocations per scheduled minute and their per-scheduled-minute accounting (Task 23.2).

| After M19 (12:53–12:55 run) | Publication after the cutoff |
|---|---|
| Scenario 1, slots 300 / 301 / 302 / 303 | 61.6 / 61.6 / 61.5 / 61.6 s |
| Scenario 2, slots 300 / 301 / 302 | 61.5 / 61.5 / 61.5 s |

- In scenario 1 the cutoff tick now dispatches 4 invocations for 67 claimable jobs (it was 3 for 50), and settles all 50
  activities of the previous slot.
- The dedicated cadence test (`tests/db/capacity.test.ts`, 50 characters) publishes the post-expedition boundary at 61.5 s (it
  was 121.6 s): 5 invocations for 100 jobs, all 50 settled in the cutoff tick. The Arena-only boundaries stay at 61.6 s.

**Headroom: none at 50 all-expedition characters** (Task 23.3 review, Important 1).
- On the new-character schedule every character runs Woodland in the same slot, so the next cutoff tick carries two simple
  jobs per character: the final "Arrive at camp" reveal and the settlement it releases.
- That tick can take at most 5 invocations (the per-minute ceiling) × 20 simple jobs (`WORKER_LIMITS.simple`) = **100 jobs**.
  At 50 characters it is exactly full: the cadence test measures `claimableSimple: 100, dispatched: 5`.
- A **51st** character leaves one reveal and its settlement for minute 1, and preparation for minute 2: publication about
  **121.6 s** (101 % of the target), as before M19. This is derived from the mechanism measured before M19, not measured.
- The mixed schedules of scenario 1 put about a third of the characters on an expedition per slot (67 claimable jobs at the
  cutoff, 4 invocations), so they have room; only a cohort that all goes on expedition together reaches the edge.
- Risk 5 below names the watch and the mitigation options.

**M20 (fix round 1).** When several settlements share one due reveal (every tournament entrant's settlement waits on the
final's reveal), M19's claim listed that reveal once per settlement: it counted against the cap once per settlement and, under
a hash-join plan, came back after the first settlement. M20 lists it once, before them. It changes nothing in the windows
above (expedition settlements each wait on their own reveal); `docs/operations/migrations.md`, M20.

### Egress

**Measured responses** (raw bytes / gzip / requests):

| Read | Size |
|---|---|
| revision | 115 / 114 B / 1 |
| world (50 actors, its two revision checks) | 29,069 / 3,975 / 4 |
| owner, full inventory | 26,908 / 3,036 / 1 |
| owner, starter inventory | 2,611 / 882 / 1 |
| arena timeline | 17,150 / 1,614 / 3 |
| own expedition timeline | 13,443 / 1,998 / 4 |
| results page | 18,775 / 3,545 / 1 |
| market page (50 offers) | 24,107 / 2,862 / 1 |
| standings page | 8,897 / 1,880 / 2 |
| standing row | 215 / 198 / 2 |
| profile | 655 / 394 / 1 |
| seasons | 81 / 81 / 1 |
| tournament view, late, 50 entrants (C10) | 60,252 / 10,203 / 7 |
| tournament log (mean of 49) | 12,844 / 1,341 / 2 |
| command (preflight and response) | 116 / 116 / 2 |
| the function's session lookup in Auth | 1,446 / 426 / 1 |

Headers are about 470 bytes a response.

**Usage model**, per person with the camp visible 30 minutes a day:
- **Polls:** 2 revision reads a minute.
- **Re-reads:** the world (and, for a player, the owner state, the standings page and its own row; the panel is assumed open
  all session) at every revision change it sees. The run measured 9.5 changes in a regular slot and 7.5 in a tournament slot,
  plus one for the slot index. A split factor of 1.040 covers commits that straddle a poll.
- **Arena timelines:** the camp reads each Arena entrant's timeline once per slot whose minute-60 to minute-80 window the
  session overlaps: 17 entrants × (30 + 20) / 80.
- **Entry loads.**
- **A player's own traffic:** 10 commands a day with their preflights, and one session refresh a day.
- **Tournaments:** the 9 tournament days a month at 30/80 coverage, each with 16 view reads (camp and panel) and all 49 logs
  (676,254 B raw incl. headers).

**Month** (31 days, 9 tournaments):
- players 1.323 GB raw (0.319 gzip);
- 50 visitors 1.048 GB raw (0.252 gzip);
- together 2.371 GB raw (79.0 %), 0.571 GB gzip (19.0 %).

**Backend traffic (an estimate):** the worker's own Data API responses (claimed job inputs, tournament graph reads, owner state
for expedition settlements), plus each command's session lookup, owner read and RPC responses. That is 1.107 GB raw
(0.200 gzip) a month; it counts only if hosted egress includes Edge-to-API traffic (Task 24).
- Within it, each tournament bout's fenced read returns the whole stored graph with every earlier log.
- At 50 entrants that is about 12 MB for the final when every bout runs to the 120 s cap.

**Always-on visitors:** 50 of them, round the clock, would need 24.9 GB raw (7.0 gzip) a month. The raw budget leaves room
beside the players for 3 always-on visitors.

### Invocations

- **Worker:** the real worker dispatches measured 21.5 a regular slot and 23.5 a tournament slot in scenario 1 (17.3 in
  scenario 2). That is 12,015 a 31-day month (11,628 for 30 days).
- **Commands:** 10 a player a day, each with its CORS preflight (no `Access-Control-Max-Age`): 31,000.
- **Total:** 43,015 (14.3 %).
- **Ceiling:** the dispatch ceiling of 5 a scheduled minute is 223,200 a 31-day month (216,000 for 30 days). Plus commands it
  is 254,200 (84.7 %), reached only if work were due every minute.

### Worker, season close and standings

- **Worker** (the budget is 1,500 ms: cpuMs 2,000 less 25 %):
  - worst 120 s fight (961 events): 6.7 ms at worst, the cold first run included;
  - five of them: 18.4 ms;
  - five long Mountain expeditions: 10.5 ms;
  - the 50-entrant pairing job (partition, bracket, graph check): 2.7 ms;
  - five final-bout jobs, each parsing a 12.2 MB graph read: 185.8 ms.
  This machine is fast. Hosted Edge CPU is C4, a Task 24 check.
- **Season close (C14),** one statement with its commit-time projections:
  - 4 leagues × 50 rows, 12 awards: 11.0 ms;
  - 4 × 500 rows, 12 awards: 26.0 ms.
  The budget is 43,950 ms (what the 120 s boundary target leaves after a 61.4 s publication, less 25 %). The synchronous close
  stays.
- **Standings (C13)** at 1,000 rows of one league and season, through the Data API as a visitor:
  - a page and one row each take 4.5 ms (medians of 15);
  - their plans execute in 1.9 ms and 1.8 ms;
  - both evaluate the window over the whole league-season (WindowAgg over `arena_standings_rank_idx`, 6,688 shared buffer
    hits).
  Recommendation: no rank cache now. Revisit when one league-season passes about 10,000 rows, or when the plan's execution
  passes 100 ms.

### Risks and mitigations

1. **Database (Task 23.7: within the budget at 90 days; the year is a risk).**
   - Avi chose A + C + D on 2026-10-19: the trim of settled jobs' payloads (M21), idle characters pausing (Task 23.8) and a
     500 MB budget with a 400 MB warning.
   - At 90 days the database is at 82.0 % and 69.2 % of 500 MB; after one year at 129.9 % and 107.9 %. The structural
     compactions wait until after launch, when the warning appears ("Task 23.7: the database re-measured").
   - Task 23.3's finding, kept for the record, follows.

   The 7-day detail and 90-day summaries of 50 characters with an activity every slot
   already exceed 250 MB, and permanent rows add about 21 MB a month. Options for Avi, none built (the ruling keeps retention
   and sizing unchanged here):
   - delete or empty completed jobs' inputs and results once their slot settles (about −60 MiB);
   - keep `recent_results` 7 days, or one completion copy only (about −35 MiB);
   - shorten summaries to 30 days (about −78 MiB);
   - fold settled slots into per-character ranges, and drop compacted settlement receipts that a settled slot guards
     (the year's growth; this reverses a Task 22 ruling);
   - stop scheduling characters whose owner has not signed in for N days;
   - or raise the internal budget toward the free plan's 500 MB.
2. **Egress.**
   - Raw client egress is at 79.0 % (77.1 % in a 30-day month), within a point of the risk line, and it rests on stated
     assumptions (the standings panel open all session, 16 tournament view reads, 10 commands a day). Compressed it is about
     19 %.
   - With backend traffic: 115.9 % raw, but about 26 % compressed. A blocker only if hosted is uncompressed and bills
     Edge-to-API traffic.
   - Task 24 verifies both.
   - Code options (none built): the bout input could carry only its parents' results rather than the whole graph; delta world
     reads; `Access-Control-Max-Age` on the command function.
   - Visitor reads stay unthrottled and monitored (Decision 2); only about 3 always-on visitors fit raw.
3. **Dispatch ceiling (risk).** It is reached only if work were due every minute. The health report and the hosting dashboard
   watch invocations.
4. **Command receipts (carried from Task 22).** 787 B each, permanent: about 11 MiB a month at 10 commands a player a day.
   Part of risk 1.
5. **Boundary latency: fixed at 50 characters with zero headroom (risk).**
   - Measured: 61.5–61.6 s in every window after M19 (51.3 %).
   - At 50 all-expedition characters the cutoff tick is exactly full: 5 invocations × 20 simple jobs = 100 jobs, the 50 final
     reveals and the 50 settlements they release.
   - A 51st character steps publication back to about 121.6 s (101 %): one pair waits for minute 1 and preparation for minute 2.
     This is derived, not measured.
   - **Watch:** the number of active characters (those with an activity in a slot). Since M21 (Task 23.7) the health report
     counts them for the current slot as `cohort.activeCharacters`. Its `boundaries` section (a boundary still waiting after
     the second tick) and `jobs.overdue` show the symptom.
   - **Mitigation options when active characters approach 50 (none built):**
     - make the final reveal fall due before the cutoff, so an earlier tick completes it and the cutoff tick carries only the
       settlements (100 characters fit);
     - fold the final reveal into the settlement job (one job per character at the cutoff);
     - or raise the cutoff tick's capacity: a larger simple batch, or more invocations in the cutoff minute, within the
       invocation budget (risk 3).
   - The idle pause (a character whose owner has sent no activity signal for 14 days leaves the boundary cohort) reduces the
     active cohort. Avi approved it on 2026-10-19 (the database budget design, C). Task 23.8 built it (M22) and Task 23.9
     shows it in the camp, both reviewed; the health report counts the resting characters as `cohort.restingCharacters`.
   - Hosted dispatch spacing is still C4 (Task 24).

## Lane B: render cost

Task 23.4, measured 2026-10-19 on branch `claude/task-23-ui`.

### How it was measured

- **Harness:** `tests/performance/fps.spec.ts`, run with its own config:
  `PLAYWRIGHT_PERF_PORT=3300 npx playwright test --config tests/performance/playwright.perf.config.ts`.
  It never runs in the development or production gates: their `testDir` is `tests/browser`.
- **Build:** the development fixture build (`next dev` with `NEXT_PUBLIC_FIXTURE_ENABLED=true`), so the camp's test hook can set up the scene.
- **Browser:** headed Google Chrome 155.0.8059.80 (Playwright 1.64, `channel: 'chrome'`).
- **WebGL renderer:** `ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 (0x00002684) Direct3D11 vs_5_0 ps_5_0, D3D11)`.
- **Machine:** Intel Core i9-13900K; the display runs at 2560×1440, 170 Hz. The frame rate is capped by vsync, so 170 fps is the ceiling here, not 60.
- **Desktop project:** Playwright's Desktop Chrome device, a 1280×720 viewport.
- **Sampler:** a `requestAnimationFrame` loop injected with `addInitScript` records every frame's timestamp. Each phase uses the definitions in `src/lib/frame-stats.ts`, which the `?perf=1` overlay shares:
  - **mean fps:** frames divided by elapsed time;
  - **p5 fps:** the rate of the 95th-percentile frame interval, by nearest rank;
  - **frames over 16.7 ms and over 33.3 ms:** shares of intervals above each budget by more than 1 ms. The 1 ms allows for timer jitter, since rAF timestamps are coarsened and vsync drifts.
- **The path** (plan Decision 9):
  1. The fixture camp holds `createDemoWorld(now, 50, 6)`'s crowd. That is 50 gladiators in camp and 6 away, joined by the camp's 6 ambient NPCs.
  2. The current slot's 13 Arena entrants fight at minute 60.
  3. The `completed` tournament's 8 entrants are moved into the same slot, so its final is in a ring and the eliminated spectate.
  4. The camp shows 14 ring fights: 6 in the rings, the rest queued.
  5. Phases follow:
     - 6 s of overview;
     - 6 s of panning on every frame;
     - 6 s at the maximum zoom (3.00×) over the arena;
     - 20 open/close cycles of the replay scene and the expedition scene;
     - 6 s of camp afterwards.
- **Pixel 7 project:** Pixel 7 emulation (412×839 CSS px, touch) with 4× CPU throttling through CDP `Emulation.setCPUThrottlingRate`. It runs on the same desktop GPU, so it is **indicative only**.

### Results

| Phase | Desktop mean | Desktop p5 | Desktop >16.7 ms | Desktop >33.3 ms | Pixel 7, 4× CPU mean | Pixel 7 p5 | Pixel 7 >16.7 ms | Pixel 7 >33.3 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Camp overview (default zoom) | 170.1 | 166.7 | 0.0% | 0.0% | 155.8 | 84.7 | 0.0% | 0.0% |
| Pan | 170.1 | 166.7 | 0.0% | 0.0% | 160.9 | 85.5 | 0.0% | 0.0% |
| Arena at maximum zoom, fights and spectators | 169.9 | 166.7 | 0.0% | 0.0% | 169.6 | 166.7 | 0.0% | 0.0% |
| 20 replay and expedition scene cycles | 160.0 | 166.7 | 1.2% | 0.6% | 123.2 | 56.8 | 4.0% | 2.6% |
| Camp after the cycles | 170.1 | 166.7 | 0.0% | 0.0% | 170.1 | 166.7 | 0.0% | 0.0% |

- **Frame counts:**
  - desktop: 1,020–1,023 per 6 s phase, and 4,656 over the 29.1 s of cycles;
  - Pixel 7: 937–1,022 per 6 s phase, and 4,892 over 39.7 s of cycles.
- **Long frames in the cycles phase** come from each scene's start: a new Phaser game and its art. The camp is paused under the scene and is the same afterwards: ready, one canvas, and no lost WebGL context after 40 scene starts.
- **Desktop target (60 fps):** met in every phase. The harness checks it softly, at a mean of at least 59 on the camp phases.
- **Mobile target (at least 30 fps on the test device):** not measured. The Pixel 7 emulation runs on this desktop's GPU, so it says nothing about a phone's GPU.
  - It stays a named launch blocker until Avi's phone is measured with `?perf=1` on the deployed production build (Task 24, plan Decision 2).
  - The overlay shows the same four numbers per phase and over the last 10 s, with the WebGL renderer (Task 24.1b below), so
    that measurement can be added to this table.

### Render-cost changes this measurement covers

- **Opaque scene (C8).** The camp's Phaser loop stops updating and drawing under an opaque scene, and resumes after.
  - Before the change, the camp issued 7,852 WebGL draw calls a second (desktop) and 664 (Pixel 7 project) under the replay scene. Now it issues none.
- **Culling and hidden tabs (R8, unchanged).** Actors outside the camera view stay hidden. A hidden tab draws nothing.

### Read volume measured by the browser specs

The `tests/browser/read-render.spec.ts` checks:

| Read | Before | Now |
| --- | --- | --- |
| Arena timelines for a slot's 13 entrants (5 human pairs) | 13 | 8: one per pair, NPC bout or boutless entrant |
| Owner reads for a tab return to a changed revision | 2 | 1 |
| Owner reads for a creation and its revision change | 3: confirm, refresh, next poll | 2: confirm, revision change. The new world loads at once, not at the next poll. |
| `/replay/` deep link: world loads | 1 per revision change | 0. It polls only the revision. |
| `/replay/` deep link: owner reads | 1 per revision change or tab return | 1 |
| "Being prepared" re-reads, each with an owner refresh when the revision has no published slot | every 30 s for the whole slot | every 30 s for 3 minutes after the cutoff, then after 60 s, 120 s, 240 s and every 5 minutes |
| "Being prepared" with a published slot (C5) | owner refresh plus tournament read per retry, and "No tournament matches" from +300 s even while unpublished | tournament read only; "being prepared" until the slot is published, then one read at once |
| Tournament logs cached by the gateway | unbounded for the session | at most 64, least recently used dropped first |
| A failed ring log | asked again after 30 s of display time (never with a held clock) | after 2 s, then 4, 8 and 16 s, then every 30 s, by real time |
| Late joiner, 50-entrant bracket (Task 13.9 measure, unchanged) | 8 of 34 revealed bout logs | 8 of 34 |

### Tasks 23.9 and 23.10: the resting screens and short slot times

UI only, on Task 23.8's contract: no database, SQL or Edge change. Both are built and reviewed, and integrated in
`claude/task-23` (`docs/implementation/task-23.9-report.md`, `task-23.10-report.md`).
- **Task 23.9: the presence and the resting screens.**
  - A player's page sends a presence (`{kind: 'presence'}`, no receipt) once its gladiator is shown, then every 6 hours
    while the page is visible.
  - Others see a resting gladiator as "Resting at home: back when {name}'s owner returns."
  - The owner sees "Resting at home: back on your schedule at {time}" on My gladiator, its own Gladiators row and its own
    profile card; "Resting at home." while its return is not known yet.
  - Screenshots at 360 px were sent to Avi on 2026-10-20. Avi kept the resting wording and asked for shorter slot times.
- **Task 23.10: short slot times** (Avi's decision, 2026-10-20).
  - One rule, `slotTimeText`, for the Schedule panel's estimates and saved message, the Build panel's effective time and
    the owner's resting line. It gives `4:20 AM` on the same local day, `tomorrow 4:20 AM`, a short weekday within the
    week (`Sat 4:20 AM`), else the short month and day (`Oct 26, 4:20 AM`), never seconds.
  - The time is kept on one line (`d75e3fc`): its pieces are joined by no-break spaces, checked at 360 px.

### Task 24.1b: the `?perf=1` overlay for the device run (23.4 M3)

UI only, branch `claude/task-24-ui` (`14e56ba`). Plan Decision 11; it lands before Avi's phone run (Task 24.11).
- **What it shows, once a second:**
  1. the phase, its age and the frames of the last second (`camp · 42 s · 60 fps`);
  2. the phase's mean and p5 rates and its frame count;
  3. the phase's shares of frames over 16.7 ms and over 33.3 ms;
  4. the last 10 seconds, whatever the phase (`10 s: mean … · p5 … · >33.3 ms …%`);
  5. the WebGL renderer, wrapped onto as many lines as it needs (it was cut short before).
- **Phases.** `loading`, then `camp` from camp-ready. Each scene open starts `replay` or `expedition`; another scene or replay
  stage is a new phase, and closing it starts `camp` again. `camp unavailable` if the camp view fails. Pan and zoom are not
  phases: for those, read the 10 s line after at least 10 s of each.
- **How it counts.** `FrameMeter` (`src/lib/frame-stats.ts`) does constant work per frame. It fills two 1 ms histograms:
  one per phase, and one for the frames whose intervals ended in the last 10 s. The rolling window is a ring of at most
  5,000 frames. Memory is fixed: about 130 KB. Before, it sorted up to 200,000 intervals every second, counted from the
  overlay's mount.
- **Accuracy, tested** against the sort-based `frameStats` (the FPS harness's definitions, unchanged) on 40 seeded random sets
  and 15 adversarial sets (bucket edges, the exact budget-plus-jitter thresholds, nearest-rank boundaries, invalid values):
  - frame count, mean and both over-budget shares are equal;
  - the 95th-percentile interval is within 1 ms (the mean of the 1 ms bucket holding the nearest-rank interval).
  - An interval of 2 s or more falls in one top bucket, so a p95 that long reads as at most 0.5 fps.
- **Browser check** (`read-render.spec.ts`, both projects): the phase restarts at the replay's open and at its close; the
  renderer line at 360 px is the whole string, `white-space: normal` and not clipped; this machine's renderer takes two lines.
  Before the fix, the same check read `nowrap`, clipped, one line. Off without `?perf=1`, as before.

### Task 24.1b: the `__next.*.txt` prefetch 404s (23.5 M7)

**Observed** (`npm run build` on this Windows host, then `scripts/serve-static.mjs` and Chrome, 2026-10-21). The `/replay/` and
`/expedition/` pages prefetch the camp for their links to `/game/`. Two of those requests fail:
- 200: `/__next._tree.txt`, `/__next.__PAGE__.txt`, `/game/__next._tree.txt`;
- **404: `/game/__next.game.__PAGE__.txt`** (twice), each with a console error.
- After a click on the link, the page lands on `/game/` through a fallback read of `/game/index.txt` (200).

**Cause: a Windows-only path separator in Next 16.4.0's export.** The client names a segment file with
`convertSegmentPathToStaticExportFilename(segmentPath)`, which replaces each `/` with `.`, giving `__next.game.__PAGE__.txt`.
The export builds `segmentPath` from `path.relative` over the build's segment folder (`next/dist/export/index.js`,
`collectSegmentPaths`). On Windows that gives `game\__PAGE__`, so the backslash survives the replacement, and `path.join`
writes `out/game/__next.game/__PAGE__.txt`, a folder.
- **Affected:** every route below the root (`/game/`, `/replay/`, `/expedition/`, `/auth/callback/`, `/_not-found/`), and only
  their page segment: 5 of this build's 18 exported segment files. The `_tree` and `_full` files and the root's `__PAGE__`
  are named alike either way. Replayed with POSIX path rules, the same code gives `__next.game.__PAGE__.txt`, the name
  the client asked for.
- **Not `trailingSlash`.** The client strips the route's trailing slash before adding the file name, and the export writes
  the files into the route's own folder, so `/game/` and `out/game/` agree.

**Tested: with the POSIX names the requests succeed.** A copy of `out` with only those 5 files renamed to the POSIX names (what
the same Next code writes on Linux), served and probed the same way, answered every `.txt` request with 200. The click on
the link used the prefetch: no `index.txt` fallback. The only 404 left in either run is `/favicon.ico`, a separate gap: the
export has no favicon.

**Effect:** harmless. A failed segment prefetch is a cache miss. Navigation still works, at the cost of one 404, one console
error and one extra read per prefetch.

**Hosting.**
- The Pages Git integration (Decision 3) builds on Linux, as does CI (`ubuntu-24.04`), so their exports should carry the
  POSIX names. Expected, not yet observed: no export has been built on Linux in this task.
- Any static host serves these names as ordinary files, and `serve-static.mjs` serves the POSIX copy. Cloudflare Pages is
  not verified for them yet.
- A Windows-built export (this host's production gate, or a direct upload from Windows) keeps the 404s.

**Decision:** no change. No documented Next option renames segment files. Turning prefetch off for the links
(`prefetch={false}`) would only hide the defect and lose the working prefetch on the Linux build.

**To check on the deployed origin (Task 24.2 or 24.8):** loading `/replay/` and `/expedition/` gives no `__next.*.txt` 404.
Deploy only exports built by the Pages integration.

## Release gate (Task 23.6)

**Status (gate of record, 2026-10-20): passed.** The gate exited 0 at `d75e3fc`, the finished branch with Tasks 23.7–23.10
built and reviewed: 12 of 12 steps passed ("Gate of record" below). No known blocker is listed.
**Status (after the final fix wave, 2026-10-20): passed.** The final fix wave changed `src` (an unknown slot time renders
safely) and added one catch-up test; `npm run verify` then passed 12 of 12 again at `7260b59` (units 1254, `test:db` 300 with
the Edge start time unchanged, development 541/0/35, production 34/0/542). Its first run exited 1 on two gate issues carried
to Task 24 preparation ([fix-wave report](../implementation/task-23-fix-wave.md)).
**Status (Task 23.8): passed.** `npm run verify` exited 0 on the M01–M22 replay at `46f176e` ("Task 23.8 runs" below, run 2;
run 1 failed on one browser flake). The database budget is no longer a known blocker.
**Status (Task 23.7): passed.** `npm run verify` exited 0 on the M01–M21 replay ("Task 23.7 run" below): the database budget
blocker is resolved at 90 days. Task 23.6's status, kept for the record:
**blocked by the database budget, as expected; every other step passed in the final run.** `npm run verify` exits 2
(known blockers only): its single failure is the capacity case's database budget, owned by Task 23.7 (Avi's decision
A + C + D). The gate names the blocker and never counts it as a pass. Nothing was pushed: the controller pushes after the Task
23 final review and records the first GitHub Actions run then.

### Environment

- 13th Gen Intel Core i9-13900K (32 logical cores, 32 GiB), Windows 11 Pro 25H2 (10.0.26200).
- Node 22.19.0, npm 11.8.0, git 2.41.0.windows.3.
- Next.js 16.4.0, Phaser 4.2.1, vitest 5.0.3, Playwright 1.64.0 with Google Chrome 155.0.8059.80 (`channel: 'chrome'`), Deno 2.9.6.
- Supabase CLI 2.120.0, PostgreSQL 17.11 (M01–M20 applied), Docker Desktop 4.94.0 with Engine 29.8.2.
- Branch `claude/task-23` at `a2ed84a` (lanes A and B integrated) with the Task 23.6 changes, uncommitted during the runs.
- Command: `npm run verify -- --config node_modules/.cache/pw-claude.config.mjs --json <scratchpad>/verify-<n>.json`, the
  private Playwright configuration (port 3200 for the dev server and for the static host), beside another worktree's dev
  server on 3400 and this worktree's `supabase functions serve`.

### Commands and results

Four end-to-end runs on 2026-10-19 (UTC) before the review. Runs 1 and 2 ran the first version of the gate. Run 3 added the
access-time refresh of the Edge files, a host-fault rerun (removed in fix round 1) and separate browser results; run 4 the
refresh of folders too. Run 5, after fix round 1, is under "Fix round 1" below. Browser counts are passed / failed / skipped.

| Step | Run 1 (15:08–15:25) | Run 2 (15:26–15:44) | Run 3 (15:52–16:11) | Run 4 (16:17–16:33) |
|---|---|---|---|---|
| `npm test` | 1,197 passed | 1,197 passed | 1,203 passed | 1,204 passed |
| `npm run typecheck` (tsc, deno check, deno test 2/2) | passed | passed | passed | passed |
| `node assets/source/build-assets.mjs --check` | passed | passed | passed | passed |
| `npm run build` (`_headers` written, gallery removed) | passed | passed | passed | passed |
| `npm run verify:static` (91 assets) | passed | passed | passed | passed |
| Edge settled before the database tests | read 612 files; 32 s; not recreated | read 612 files; 34 s; recreated while settling | refreshed 612 files, read 612; 34 s; recreated while settling | refreshed 735 files and folders, read 612; 34 s; recreated while settling |
| `CAPACITY_GATE=1 npm run test:db` | **blocked**: 276 passed, 1 blocked | **blocked**: 276, 1 | **blocked**: 276, 1 | **blocked**: 276, 1 |
| Edge start time across the database run | unchanged (15:08:28) | unchanged (15:26:53) | unchanged (15:52:49) | unchanged (16:17:14) |
| `npx playwright test` (development) | 527 / 0 / 31 | 526 / **1** / 31 | 527 / 0 / 31 | 527 / 0 / 31 |
| `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build` | passed | passed | passed | passed |
| `npm run verify:static -- .next/browser-test` (91 assets) | passed | passed | passed | passed |
| Production browser gate | 29 / **1** / 528 | 30 / 0 / 528 | 30 / 0 / 528 | 30 / 0 / 528 |
| `git diff --check` | clean | clean | clean | clean |
| Exit | 1 | 1 | 2 (blocked) | 2 (blocked) |

- **The blocker, every run:** the capacity case's four database checks and nothing else in it. Database at 90 days: 177.7–178.6 %
  (mixed schedules) and 150.6–151.3 % (new-character schedule) of the 250 MB budget; after one year 273.7–274.5 % and
  227.7–228.2 %. Its invocation and raw-egress checks passed. No budget constant was changed.
- **Run 1, production:** `[desktop] expedition.spec.ts:761` timed out at 5 s with the page still on "Loading the expedition…".
  Its trace shows the framework chunk `turbopack-….js` failed with `net::ERR_NO_BUFFER_SPACE` (Windows WSAENOBUFS, before any
  request was sent), so the page never hydrated: an infrastructure fault ("Flake triage").
- **Run 2, development:** `[desktop] release.spec.ts:517` (the contrast check) waited 45 s for the fixture camp at about 15:37,
  while Docker Desktop failed. The production run then reused the output folder and deleted the trace; since run 3 each
  browser step keeps its own results.
- **Docker, run 2 (observed, cause unknown):** at about 15:36 the local stack's containers restarted with Docker Desktop (its
  processes and the containers started again at 15:43), and `supabase functions serve` exited with it. The gate never starts,
  stops or resets Docker or the stack. Once the stack was healthy, `npx supabase functions serve --env-file .env.edge.local`
  was started again in this worktree, its output to a file in the task's scratchpad; the worker answered at 15:45:35.

### What the gate adds

- **`scripts/verify.mjs` (`npm run verify`):** the order of `docs/operations/verification-gates.md`; every step whose input is
  valid runs after a failure; one summary; exit 0 (passed), 2 (known blockers only), 1 (anything else).
  `tests/scripts/verify.test.ts` pins the order against the guide, the environments, the classifications and the reruns.
- **Security headers (Decision 7):** `scripts/build-headers.mjs` writes `_headers` after `next build` and removes
  `assets/gallery.html` (Decision 2). The policy is exactly Decision 7; `connect-src` adds only the build's Supabase origin,
  which must be `https://<project>.supabase.co` (or loopback `http` for a local build). These runs' exports have no Supabase
  URL, so `connect-src 'self'`.
- **Scanner (C27):** `scripts/verify-static.mjs` also requires `_headers` to be exactly the generated file for an allowed origin,
  refuses the gallery, any JWT (three base64url segments after `eyJ`) and `service_role` base64- or base64url-encoded at each of
  its three byte alignments. The real exports passed (91 assets each): no false positive.
- **Static host:** `scripts/serve-static.mjs` applies the export's `_headers` as Cloudflare Pages does, never serves `_headers`,
  refuses an export without it, and takes its port from `CLOUDIATOR_STATIC_PORT`.

### Content Security Policy

- **No violation** in any production run: 30 tests in each of the four gate runs, 5 more full production runs, 40 repeats of the
  C21 case and a 300-test stress run (8 workers, 10 repeats). The policy needed no change and no `'unsafe-eval'`: Phaser's
  `new Function('return this')` fallback sits behind `typeof globalThis === 'object'`, which Chrome satisfies.
- **The listener** (`tests/browser/fixtures.ts`, every spec's `test`; `tests/harness.test.ts` checks that no spec bypasses it)
  records each page's `securitypolicyviolation` events and Chrome's console reports and fails the test on any.
  - RED: against the previous static host (no headers), `tests/browser/csp.spec.ts` failed 4 of 6 (no policy header; the blocked
    `fetch` recorded nothing).
  - A temporary test that made a violation without opting out failed with both records ("Connecting to
    'https://csp-probe.invalid/' violates … connect-src 'self'"). Since fix round 1 this is a committed case:
    `csp.spec.ts` "fails a test whose page breaks the policy" runs under `test.fail()`. With the teardown check removed it
    failed ("Expected to fail, but passed") on both projects; with the check it passes.
- **Recorded exception:** `'unsafe-inline'` for scripts and styles: a static export has no per-request nonce (Next.js
  content-security-policy guide, "How nonces work"), and its framework scripts are inline.

### Edge recreations (C22)

**Observed cause and tested once (controller, before this task):** NTFS last-access updates are on; a read of Edge source not
read within an hour makes the CLI watcher report "File change detected … (WRITE)" and recreate the container. A pre-read, a
settle, then `test:db` passed 275/275 with the start time unchanged.

**Observed in this task** (container start times, UTC):

| Time | What happened |
|---|---|
| 14:37:54 | Recreated as I first read Edge source files (no run active). |
| 15:06:30 | Recreated during a development-server stress run of `market.spec.ts` (Next compiles modules of `supabase/functions/_shared`). |
| 15:08:28 | Recreated in run 1 before its pre-read (the unit tests and type checks read Edge source). |
| 15:24:47 | Five Edge files' access times updated during run 1's production build, 16 minutes after its full pre-read (no recreation visible). |
| 15:26:53 | Recreated while run 2 settled: its pre-read updated 573 files' access times, 18 minutes after run 1's. |
| 16:10:57 | Recreated after run 3's database run, during its production build: the watcher reported the folder `_shared` (a listing updated its access time; run 3 refreshed files only). |

**Finding (observed):** a read (or a folder listing) does not refresh an access time younger than an hour, so a full pre-read
leaves such entries unrefreshed, and they change on the next read once they pass the hour. One read during `test:db` then
recreates the container mid-run, whatever the pre-read did. Zero-length files never change (a read reads no data).

**Newly tested (Task 23.6),** with the serve log in this task's scratchpad:
- Setting every file's access time to now raised 37 detections and one recreation (15:46:19); a full read one minute later raised
  none, and later unit and type-check runs raised none.
- With folders included (735 entries, then counting the contents of 21 junctions; since fix round 1 the links are skipped: 714 entries; through a handle that asks only for attribute writes, since the watcher holds the folders
  open), the refresh raised 34 detections and one recreation (16:15:15); a full listing and read 40 s later raised none.
  Modification times were checked unchanged entry by entry, and `git status` was identical before and after.
- The gate runs: runs 3 and 4 refreshed, then settled through one recreation, then kept the start time through the database run.
  Run 4's whole gate raised 33 detections, all from its refresh while settling, and none afterwards: not in the database run, the development suite or either build.

### Flake triage

- **C21, `[mobile] shell.spec.ts:42` (production, first run after a build).** Not reproduced: 5 full production runs, 40 repeats on
  mobile (4 workers), and 10 repeats in the 8-worker stress run all passed; the four gate runs passed it too. No artifact of the
  original failure exists. **Likely cause, not proven:** run 1's production step, which ran straight after a development suite
  as C21's first run did, failed its first expedition page because a framework chunk failed with `net::ERR_NO_BUFFER_SPACE`
  and the page never hydrated; C21's assertions are the same kind of first-page wait. Socket sampling every 5 s during runs
  2–4 found at most 1,488 `TIME_WAIT` sockets against 16,384 dynamic ports, so port exhaustion is not supported, and the host
  error's cause is unknown. **Changes (no product code):** `tests/browser/host-faults.ts` and the browser fixture name a request
  that failed in the host's network stack on a failed test. Since fix round 1, `npm run verify` labels such a failure a
  probable host fault in its summary, beside the test's own first error, and the gate still fails; nothing is rerun (runs
  3 and 4 had a rerun, which never fired). Each browser step keeps its traces (`test-results/development`,
  `test-results/production`).
- **`[mobile] market.spec.ts:463`** (the purchased row still listed 5 s after "Purchase confirmed", once, in the integration dry
  run). Not reproduced: 40 repeats on mobile at 8 workers, the whole spec 8 times at 16 workers (256 cases, 16 of this one), and
  the four gate runs. The failure record shows the row on 14 polls over 5 s. The row leaves only when the re-read after the
  purchase answers, and reading `MarketPanel.tsx` found no stale-read path (each read has a generation, and an older one is
  dropped). Its trace was not kept. No change.
- **`[desktop] release.spec.ts:517`** (run 2, above): coincided with Docker Desktop's failure; it passed in runs 1, 3 and 4.

### Harness noise (C23)

- The ten console calls of the gate suites (`arena.test.ts:629`, `recovery.test.ts:397, 494`, `restore-world.test.ts:170`,
  `tournaments.test.ts:1077, 1106, 1635`, `tests/performance/harness.ts:170`, `read-render.spec.ts:348`,
  `tournament.spec.ts:652`) now go through `tests/fixtures/measurements.ts`: printed only with `CLOUDIATOR_MEASUREMENTS=1`, or in
  a `scripts/resource-report.mjs` run. The capacity sections no longer print under `CAPACITY_GATE=1`; the failed checks name
  their numbers. `tests/harness.test.ts` keeps new console calls out.
- `NO_COLOR` is removed from the gate's child processes (Playwright sets `FORCE_COLOR=1`, and Node warns when both are set).
  vitest's caching hint is off (`fsModuleCache: false`, its default, stated). `git diff --check` runs with
  `core.safecrlf=false`, which silences only the line-ending notices of a Windows checkout.
- What remains in the gate's output is each tool's own report: vitest, Deno's test lines, the Next build, Playwright's list.

### Rule retention across migrations (R6)

- `tests/rule-retention.test.ts` checks every migration's top-level statements. None deletes, truncates, drops, retypes or renames
  in-progress state (jobs and their dependencies, snapshots, boundaries and their cohorts and work, plans, assignments,
  tournaments, entries and bouts, pending preparations, settled slots, activities and stages). The only top-level backfills are
  the two reviewed ones (M05 peak strength, M18 published slot). `private.rules_versions` only ever gets
  `insert … on conflict do nothing`. A dropped guard trigger is replaced in the same migration. Every seeded rules version
  (`v1`) has the worker's executors for every job kind. It passes on all 20 migrations; its synthetic cases show each rule fires.
- `tests/db/rule-retention.test.ts` checks the migrated catalog. The four `rules_version` columns (snapshots, boundaries, jobs,
  tournaments) each have a validated foreign key with NO ACTION to `private.rules_versions`; nothing deletes a version row on its
  own; and the worker has executors for every stored version and job kind. RED with a planted version row `v99` and a planted
  table with an unpinned `rules_version` column; both were removed, leaving only `v1`.
- Limit: this checks the migrations and the catalog, not an in-progress world replayed through a migration (pg_cron exists only
  in the `postgres` database, so a scratch database cannot replay M03). The runtime guards (`guard_job`, the per-version
  executors) are covered by the existing activity tests.

### Dependency audit

- `npm audit`: 0 vulnerabilities in 152 dependencies (30 production, 85 development, 79 optional, 33 peer).
- `npm ls --all`: exit 0. Two extraneous packages in this worktree's `node_modules` only (`@emnapi/runtime@1.11.3`,
  `@img/sharp-wasm32@0.35.5`, not in the lockfile; `npm ci` removes them, not run here because it also deletes the private
  configurations in `node_modules/.cache`). 94 unmet optional dependencies, all other platforms' binaries.
- `package-lock.json` (version 3): 152 entries, each with an integrity hash and resolved from `registry.npmjs.org`. Every direct
  dependency is pinned to an exact version equal to the lockfile's.
- The workflow's actions are pinned to full commit SHAs (fix round 1), each resolved with read-only `gh api` lookups
  (`repos/<action>/commits/<tag>`). The latest v4 release and the v4 major tag resolved to the same commit for each action:
  `actions/checkout` v4.4.0 `11d5960a…77262`, `actions/setup-node` v4.4.0 `49933ea5…20020`, `actions/upload-artifact` v4.6.2
  `ea165f8d…fa02`. `tests/workflow.test.ts` requires a 40-character SHA and a `# vX.Y.Z` comment on every `uses:`.

### CI workflow

`.github/workflows/checks.yml` runs on pushes, pull requests and by hand, with read-only permissions, on `ubuntu-24.04`: Node
22.19.0, `npm ci`, a fresh local stack (`npx supabase start` with the documented exclusions, so every migration replays; its
output, which holds the local keys, goes to a file in `RUNNER_TEMP`), a random worker secret written to `.env.edge.local`
without printing it, `npx supabase functions serve` in the background, then `npm run verify -- --json "$RUNNER_TEMP/verify.json"`,
and the results and traces as an artifact. Validated locally: the YAML parses (PyYAML 6.0.3), and `tests/workflow.test.ts`
checks the order, that every `npm run` script and `node` file it calls exists, and that it prints no credential. **Not run:**
the controller pushes and records the first run. No known blocker remains: Task 23.8 emptied `KNOWN_BLOCKERS`, so any failed
step exits 1. Exit 2 is reserved for named known blockers, and none is listed. **Since Task 24.0d** the release-gate step sets
`CLOUDIATOR_CI=github`, and the gate does not run the development browser suite there: it reports the step as `not run on CI`,
never silently ("The second CI run and the development browser step (Task 24.0d)", below). Every other step runs. **Since Task
24.2c** `verify.json` says it at its top level too: `notRun` lists the step (empty when every step ran) and `resultLine` is the
summary's result line, so a reader that never opens `results` does not see a bare pass.

### The first CI run and the CI render exception (Tasks 24.0 and 24.0c)

**Run 39452911203** (2026-10-20, the gate from 15:57 to 17:10 UTC; the push of `codex/gladiator-arena`, then at `0d4a1b0`):
**exit 1, one step failed.** The development browser suite: **51 failed, 490 passed, 35 skipped** in 63 min 49 s. Every other
step passed: `npm test` 1,251 (3 Windows-only cases skipped), typecheck, the asset check, the build and its scan, the Edge
settle (612 files read, 31 s, not recreated), `CAPACITY_GATE=1 npm run test:db` **300 passed** with the Edge start time
unchanged, the isolated production build and its scan, the **production gate 34 passed** (59 s), and `git diff --check`.

- **Observed:** 48 of the 51 failures were test timeouts while the camp or a scene rendered: 46 at 30 s (for example a
  `page.screenshot` still waiting at `arena.spec.ts:119`), and `release.spec.ts:89` and `:253` at their own 240 s.
  **Attributed (the controller):** the GitHub-hosted runner has no GPU, so Chrome renders WebGL in software. A case passed on both projects took a median 1.8
  times as long on the desktop project as on the mobile one (187 cases over 3 s; for example 29.0 s against 13.7 s).
- **Three failures, in two tests, were not timeouts**, and these tests are not render-bound: `seasons.spec.ts:170` "fits
  the standings sheet at 360 px" on both projects (the archived table 342 px wide in its 332 px box: the runner's
  `system-ui` font is wider than Segoe UI), and `seasons.spec.ts:239` on desktop (live mode: 4 season view reads, expected
  5; its counters were read once after a fixed 500 ms). Task 24.0c fix round 1 fixed both and left them untagged: the table
  has slack at 360 px (checked with Verdana forced: 315 px of 332), and the test polls for its counts.
- **Ruling (the controller's CI exception, 2026-10-20):** CI's development browser step leaves out the render-bound tests.
  The local `npm run verify` stays the gate of record and still runs every test. No test's assertions changed.
- **Mechanism (Task 24.0c; removed by Task 24.0d, below, which keeps the tags):** the render-bound tests carry the Playwright tag `@render`. `.github/workflows/checks.yml` sets
  `CLOUDIATOR_CI_RENDER=exclude` on the release-gate step only. `playwright.config.ts` (through `scripts/ci-render.mjs`) then
  gives the desktop and mobile projects `grepInvert` for the tag in the development suite; never in the production gate, and
  never without the variable. Any other value is refused. `scripts/verify.mjs` lists the tagged tests (`--list --grep`, no
  test runs) and ends the browser step's summary line with "excluded N render-bound tests (CI, no GPU)", never silently.
- **What is tagged: 74 tests (148 with both projects, of 582 listed).** The 40 render-bound tests behind the 48 timeouts (a
  tag covers both projects), 32 tests of the same describe blocks (for the top-level market and visitor cases, the same
  file) that passed in the run but used at least two-thirds of their timeout in either project (20 s of 30 s; 156 s of 180 s
  for `release.spec.ts:518`), and two cases that have not run on CI yet and screenshot the camp or a scene like their
  failing neighbours: Task 24.0b's Arena card case and Task 24.0c's expedition stage-time case. The list, with each reason,
  is in [the Task 24.0c report](../implementation/task-24.0c-report.md).
- **Risk, not tagged:** 13 passing tests outside those describe blocks also used two-thirds of their 30 s on that run (the
  slowest: `inventory.spec.ts` 28.8 s, the live Tournaments panel 28.0 s, `live-camp.spec.ts` 27.0 s). They may still time
  out on a later run; they are listed in the report.
- **Observed afterwards:** run 39588134783 (below) was the first with the exception. It excluded 148 runs, still failed 50
  development tests, and led the controller to the ruling that replaces this mechanism (Task 24.0d).

### The second CI run and the development browser step (Task 24.0d)

**Run 39588134783** (2026-10-21, the push of `codex/gladiator-arena` at `f3e7bf1`; the gate ran from 10:57 to 12:00 UTC):
**exit 1, two steps failed** (`Result: FAILED (2 steps failed)`). Every other step passed: typecheck, the asset check, the build
and its scan, the Edge settle (612 files read, not recreated), `CAPACITY_GATE=1 npm run test:db` **312 passed** with the Edge
start time unchanged (7 min 33 s), the isolated production build and its scan, the **production gate 34 passed** (1.7 min), and
`git diff --check`.

- **unit: 1 failed, 1,380 passed, 10 skipped (of 1,391).** `tests/domain/expedition-view.test.ts` "is the short slot time against
  the display time, with its exact instant as the machine-readable time": `expect(markup).not.toContain('04:20')`. **Observed:**
  the assertion reads the whole markup, and the `dateTime` attribute is the instant in UTC, `2026-10-20T04:20:00.000Z` on the
  runner (UTC), against `01:20Z` in Asia/Jerusalem, where the development host passes. **Tested (Task 24.0d):** `TZ=UTC npx
  vitest run tests/domain/expedition-view.test.ts` failed with that message before the change. The file now pins its zone
  (`process.env.TZ`, restored afterwards, as `tests/domain/slot-time.test.ts` does) and checks the shown text only; it passed
  under `TZ=UTC`, Asia/Jerusalem, America/Los_Angeles, Pacific/Auckland and Asia/Kolkata.
- **browser (development suite): 50 failed, 355 passed, 29 skipped in 52.0 min**, with the 148 `@render` runs already left out
  (its summary line said so). The failures are in 19 of the files (tournament 7; read-render 5; full-screen 5; scenes 4;
  live-camp 4; planning, market, identity, arena 3 each; seasons, replay, management 2 each; one each in visitor, shell,
  retention, release, inventory, expedition and camp). **40 were 30 s test timeouts**; 10 were assertions on timing-sensitive
  state (a poll count, a focus, a rail reveal, a replay attribute). **Attributed (the controller):** the free runner is too
  slow for the development suite in general (`next dev` compiles each route on demand), not only for WebGL. Not tested on the
  runner.
- **Ruling (the controller, 2026-10-21):** CI's release gate does not run the development browser step, and says so. The
  production gate and every other step still run on CI; the local `npm run verify` runs everything and is the gate of record.
- **Mechanism (Task 24.0d).** `.github/workflows/checks.yml` sets `CLOUDIATOR_CI=github` on the release-gate step only (any other
  value is refused before the gate starts; GitHub's own `CI` and `GITHUB_ACTIONS` change nothing). `scripts/verify.mjs` then marks
  the `browser` step `not run on CI` without running it: its summary line reads "development browser suite not run on CI (runner
  too slow); the local gate of record runs it", and the result line is `Result: PASSED (development browser suite not run on
  CI); exit 0` (beside failures: `FAILED (1 step failed; development browser suite not run on CI)`). Never a bare PASSED. The
  exit code is 0 when everything else passes. Tested with a fake runner (`tests/scripts/verify.test.ts`, "the CI exception"); the
  real gate was not run in CI mode.
- **The Task 24.0c exclusion is removed:** `scripts/ci-render.mjs`, the `grepInvert` in `playwright.config.ts` and the count in
  `scripts/verify.mjs` are gone. No test's assertions changed. The 74 `@render` tests (72 annotations, 148 runs) remain tagged as documentation of which tests are
  render-bound, and as a manual filter: `npx playwright test --list --grep @render` lists 148 of the 582 tests, and
  `--grep-invert @render` the other 434.
- **Time zone (Task 24.0d).** Besides the unit test above, the 360 px stage-time test of `tests/browser/expedition.spec.ts`
  depended on the host zone (found in the Task 24.0c review). **Observed:** under a scratch host zone of Europe/Berlin it failed
  (the fixture's first stages start at 11:20 PM on 9 October there, the display time is after midnight, so those starts read
  "Oct 9, 11:20 PM" and their wider rows shift the label edges: 3 distinct left edges instead of 1); UTC, America/New_York,
  Asia/Tokyo and Asia/Jerusalem passed. **Tested:** the test now sits in its own describe with `timezoneId: 'Asia/Jerusalem'` and
  `locale: 'en-US'`, and passed under all five host zones, Berlin included.
- **Not yet observed:** a CI run with this change. The controller pushes and records it.

### Device metrics and the budget arithmetic

- Device metrics are Lane B's ("Lane B: render cost"): desktop at the 170 Hz vsync ceiling in every phase; the Pixel 7 emulation
  with 4× CPU throttling is indicative only. The mobile 30 fps target is unmeasured.
- The budget arithmetic is Lane A's ("Lane A: capacity"); the four gate runs reproduce its database shares (above).

### Before the public release

- **Task 23.7:** done (M21). The database budget is met at 90 days, and the gate passes ("Task 23.7 run" below).
- **Tasks 23.8–23.10:** done and reviewed. Idle characters rest at home (M22), the camp shows the presence and the resting
  screens (23.9), and slot times are short (23.10). The gate of record passes ("Gate of record" below).
- **Task 24 blockers:**
  1. mobile 30 fps on the device (`?perf=1` on the deployed production build);
  2. hosted CPU and dispatch spacing (C4);
  3. hosted egress and compression (Lane A, risk 2);
  4. CORS parity: the hosted `GAME_ALLOWED_ORIGINS` and Auth redirects for the exact Pages origin;
  5. the remote export rehearsal (`scripts/export-db.ps1 -Remote`, then the restore check).
- **Also open:** a passing GitHub Actions run (the first, 39452911203, failed only in the development browser step; the second,
  39588134783, in that step and one unit test: "The first CI run and the CI render exception" and "The second CI run and the
  development browser step" above; Task 24.0d answers both, and its own run is not yet observed); the hosted `connect-src` origin (the
  production build sets `NEXT_PUBLIC_SUPABASE_URL`, and the scanner then names that origin); Lane A's risk 5 (boundary headroom
  at 50 characters).

### Fix round 1 (Task 23.6 review)

The review found three Important issues in the gate's verdicts and one in its doc test. All four are fixed, each with a
RED-then-GREEN test, and the gate was run end to end once more (run 5).

- **The known blocker could hide real database failures (Important 1).** vitest's JSON reporter does not show a failed
  describe-level hook (its tests are only skipped) or an unhandled error, so exit 2 could cover them. The database step now
  reads `scripts/vitest-gate-reporter.mjs`, which writes every module error, every failed suite with its own errors, every
  failed test, and the unhandled errors. `blocked` now needs every failed test to be a database-budget check with a finite
  share of at least 1, every failed suite to enclose one and have no error of its own, and no module or unhandled error.
  - On a real vitest run, a scratch capacity test failing beside a failing `beforeAll` and an unhandled error: the old
    classifier said `blocked`; the new one says `failed` with both reasons.
- **The refresh followed links and swallowed its own guard (Important 2).** The handle now opens with
  `FILE_FLAG_OPEN_REPARSE_POINT`. Links are skipped and never descended into, every entry is checked to be under the resolved
  `supabase/functions`, and any failure (including a changed modification time) fails the Edge step as an infrastructure
  fault with its reason.
  - In a scratch folder, the junction test failed on the old behaviour (7 entries touched, through the link) and passes now
    (5 entries, 1 link skipped, the target's access time unchanged).
- **The host-fault rerun was decided by co-occurrence (Important 3).** Removed. A failed test whose context saw a host
  network fault is labelled "probable host fault" in the summary beside its own first error, and fails the gate (exit 1).
  The database rerun on a changed Edge start time stays, fixed at exactly one (the `--db-retries` option is gone).
- **The doc test depended on unapproved edits (Important 4).** `docs/operations/verification-gates.md` is back to the
  approved a2ed84a text, except the "Database tests and the local Edge runtime" section. Avi approved extending that section
  on 2026-10-19 with the last-access refresh, and the test now checks the approved "Safe order" list and that section.
- **Minors taken:** the blocker needs a finite share of at least 1; the comment at `tests/db/capacity.test.ts:21` is
  corrected; a committed `test.fail()` CSP case; the JWT scan catches tokens after `%20`, `\n`, `\t`, `\u0022` and `\x22`
  (the real exports still pass, 91 assets each); the actions are SHA-pinned.

**Run 5 (16:58–17:15 UTC, after fix round 1): exit 2 (blocked); every step passed except the known blocker.**

| Step | Run 5 |
|---|---|
| `npm test` | 1,216 passed |
| typecheck, assets, build, `verify:static` (91 assets) | passed |
| Edge settled | 714 files and folders refreshed, 21 links skipped (the junctions in `supabase/functions/node_modules`), 612 files read; 34 s; recreated while settling (16:17:14 → 16:58:48) |
| `CAPACITY_GATE=1 npm run test:db` | **blocked**: 276 passed, 1 blocked (90 days 178.4 % / 151.0 %, one year 274.3 % / 227.8 %); Edge start time unchanged (16:58:48) |
| Development browser suite | 527 / 0 / 33 (the new `test.fail()` CSP case is production-only: skipped on both projects) |
| Production build, its scan (91 assets), production gate | passed; 32 / 0 / 528 (the `test.fail()` case passed on both projects) |
| `git diff --check` | clean |

The watcher logged 33 detections in the whole run, all from the refresh while settling; the container's start time was the
same at the end of the run.

### Task 23.7 run

`npm run verify -- --config node_modules/.cache/pw-claude.config.mjs --json <scratchpad>/verify-1.json`, 18:13–18:29 UTC on
2026-10-19, on branch `claude/task-23` at `51875a7` with the Task 23.7 changes uncommitted, the database the clean M01–M21
replay. **Exit 0 (passed): every step passed, and no known blocker was hit.**

| Step | Task 23.7 run |
|---|---|
| `npm test` | 1,218 passed |
| typecheck, assets, build, `verify:static` | passed |
| Edge settled | 714 files and folders refreshed, 21 links skipped, 612 files read; 35 s; recreated while settling (17:59:30 → 18:13:32) |
| `CAPACITY_GATE=1 npm run test:db` | **passed**: 284 passed (the database at 90 days under 100 % in both scenarios); Edge start time unchanged (18:13:32) |
| Development browser suite | 527 / 0 / 33 |
| Production build, its scan, production gate | passed; 32 / 0 / 528 |
| `git diff --check` | clean |

`scripts/verify.mjs` still listed the database budget as a known blocker (`KNOWN_BLOCKERS`, owner Task 23.7) at that run. It
no longer fired: the case's only database checks are now the two 90-day shares, both under 1. **Task 23.8 retired it**
(`8db6700`): the list is empty, so a 90-day budget failure is an ordinary failure (exit 1). The mechanism and its tests stay,
the tests with their own fixture list (`tests/scripts/verify.test.ts`).

### Task 23.8 runs

`npm run verify -- --config node_modules/.cache/pw-claude.config.mjs --json <scratchpad>/verify-<n>.json` on 2026-10-20, on
branch `claude/task-23` at `46f176e` (M22 committed, clean tree), the database the clean M01–M22 replay.

| Step | Run 1 (08:11–08:31 UTC) | Run 2 (08:32–08:50 UTC) |
|---|---|---|
| `npm test` | 1,222 passed | 1,222 passed |
| typecheck, assets, build, `verify:static` | passed | passed |
| Edge settled | 714 refreshed, 21 links skipped, 612 files read; 35 s; recreated while settling | 714 refreshed, 21 links skipped, 612 files read; 36 s; recreated while settling |
| `CAPACITY_GATE=1 npm run test:db` | **passed**: 299; Edge start time unchanged | **passed**: 299; Edge start time unchanged |
| Development browser suite | **failed**: 526 / 1 / 33 | **passed**: 527 / 0 / 33 |
| Production build, its scan, production gate | passed; 32 / 0 / 528 | passed; 32 / 0 / 528 |
| `git diff --check` | clean | clean |
| Exit | 1 | **0 (passed)** |

Run 1's one failure was `[mobile] release.spec.ts:517` ("meets 4.5:1 contrast on panel text and 3:1 on controls"). In the
expedition scene, "Returned to camp" was measured at text alpha 0.03 (ratio 1.09). The text was caught while fading in:
`settled()` (release.spec.ts:39) waits only for the animations already running when it is called.
- Run alone with `--repeat-each=6` on both projects, it passed 12/12.
- Task 23.8 changes no scene or style.
- It is recorded as a load-timing flake for the final review's flake triage, not as product evidence; the gate's no-rerun
  rule stands, so run 2 is a whole new run.

### Gate of record (d75e3fc, 2026-10-20)

`node scripts/verify.mjs --config node_modules/.cache/pw-claude.config.mjs` on branch `claude/task-23` at `d75e3fc` (Tasks
23.1–23.10 integrated; M01–M22, no migration since Task 23.8), with no other worktree's browser suite running. **Exit 0
(passed): 12 of 12 steps.**

| Step | Gate of record |
|---|---|
| `npm test` | 1,251 passed |
| `npm run typecheck` (tsc, deno check, deno test) | passed |
| `node assets/source/build-assets.mjs --check` | passed |
| `npm run build`, `npm run verify:static` | passed |
| Edge settled | 714 files and folders refreshed; settled through one recreation before the run |
| `CAPACITY_GATE=1 npm run test:db` | **passed**: 299; the Edge container's start time unchanged across the run |
| Development browser suite | 541 / 0 / 35 |
| Production build, its scan, production gate | passed; 34 / 0 / 542 |
| `git diff --check` | clean |

**The earlier integration run at `81a57d7`** (23.9 integrated, before 23.10): 11 of 12 steps passed. The development suite
had one failure, `[desktop] retention.spec.ts:157` ("keeps offering a replay until its expiry by server time"), beside a
probable host fault (`net::ERR_NO_BUFFER_SPACE`), while another worktree's browser suite (Task 23.10's) ran at the same time.
Run alone it passed 3/3. It is recorded as a probable host fault, not product evidence; the gate's no-rerun rule stands,
and the run above, with no other browser suite active, is the gate of record.

## Task 24: the hosted launch

Sanitized evidence of the deployment checklist (`docs/operations/deployment.md`); names, counts, codes and origins only.
The full step log is the Task 24 ledger. Task 24 closed on 2026-10-27 (see "Closing the bench and the public launch
(24.12)"). One item stays open: the hosted export (24.10: checks done, the export not yet run; see "Hosted recovery
(24.10)"); the first production weekly export is its first hosted test.

### Gate of record (1b4fdbf, 2026-10-24)

`node scripts/verify.mjs --config node_modules/.cache/pw-claude.config.mjs` at `1b4fdbf` (Next.js 16.4.3; the hosted
restore tooling; six test-race fixes), on a quiet host, with the local stack on the linked project's service versions
(PostgREST v14.18). **Exit 0, 12 of 12:** unit, typecheck, assets, build, static, Edge settled, `test:db` 317 passed with the
Edge start time unchanged, development browser suite 547 passed / 57 skipped, the browser build and its scan, the
production gate 34 passed, `git diff --check`.

The nine runs before it used plain `npm run verify`, the repository config: 16 browser workers on this 32-core host and a
30 s test budget. They failed on load and host faults (an Android emulator and a game sharing the GPU, `ERR_NO_BUFFER_SPACE`,
native `0xC0000005` crashes). Each failing test passed alone; six that also showed real timing races were fixed
(`8ca535f`, `ad1c10d`, `11235af`, `13d27e3`, `db99bf6`, `1b4fdbf`). The gate of record runs with the private two-worker
config, as on 2026-10-20.

**The local Data API version.** After `supabase link`, `supabase start` builds the local stack from the linked project's
versions in `supabase/.temp` (PostgREST v14.18, as hosted) instead of the CLI's default v16.4. PostgREST 14.18 runs a
deadlock victim's rolled-back transaction again, so the residual purchase-versus-boundary deadlock completes the purchase
once instead of answering `processing`; `tests/db/market.test.ts` accepts either and proves exactly one sale (`13d27e3`).

### Bench (`uukrqribdfqovahzjsrx`, `https://bench.cloudiator-arena.pages.dev`)

- Seeded 2026-10-23 21:20 UTC: 50 accounts and characters, all on the Woodland expedition; epoch 373499; scheduler on.
- First night: 6 boundaries with 50 members each, publication p50 62.5 s, p95 62.9 s, max 63.0 s, 0 over 120 s; at most 5
  dispatches in any minute (0 over the budget); 2,550 job attempts, 0 failed, 0 expired; 155 worker responses, all 200;
  `duplicateGrants` 0; health without alerts; database 29.5 MB of 500 MB.
- Deployed checks on `1b4fdbf`: 9 of 9 (Google only, sign-up open).

### Production (`djkblzbnritgbmctsvob`, `https://cloudiator-arena.pages.dev`)

| Step | Result |
|---|---|
| Project | Free organization, Central EU (Frankfurt), Postgres 17.11.0.003, PostgREST v14.18; signing key ECC (P-256) (Decision 9) |
| Data API, Auth | `public` only, max rows 50, auto-expose off; Google only (Email and Phone off), sign-ups on, CAPTCHA off, token expiry 3600 s; site URL and the one redirect `/auth/callback/` |
| Migrations | `db push`: the 22 migrations M01–M22, `migration list` 22 local and remote |
| Parity with the bench | schema fingerprint 1,157 rows each, 3 differing rows all bench activity data; access audit 583 rows, identical |
| Edge | `GAME_ALLOWED_ORIGINS` the site; worker secret and both Vault names set together; both functions deployed (Docker bundler) |
| Probes | site preflight 204 with `Max-Age 7200`, foreign preflight 403, worker without its secret 401, unauthenticated command 401 |
| Client | `release` fast-forwarded to `1b4fdbf`; Pages build success; deployed checks 9 of 9 |
| Activation | 2026-10-25: epoch 373525 (guard: no gladiator, next full slot), scheduler on (guard: both Vault names), cleanup tick ok |
| First boundary | 373525 published in 40 ms (no members); health without alerts, `slotsBehind` 0, `duplicateGrants` 0, 15 MB |

### Real journey (24.8, production, 2026-10-25)

Avi on his own desktop and phone (Decision 8), Claude reading `scripts/hosted-checks.sql` through the Management API.

| Check | Result |
|---|---|
| Desktop Google sign-in, create, reload `/game/` | the same gladiator, still signed in |
| Schedule edit, reload | the change persists |
| Phone, same account | the same gladiator, no second one |
| Accounts | 2 accounts, 2 with a character, 0 with more than one, identities `google` only (`persistedCharactersForNewGoogleAccount` = 1 each) |
| Two-account trade at P = 11 | 1 sale; buyer paid 11; seller received 11 in one credit; fee 0 (5 % of 11 floored), fee right; the item has one owner, the buyer (`twoAccountTrade {owners: 1, feeCorrect: true}`) |
| First boundary with members | slot 373529, 2 members, published in 2.69 s (0 over 120 s); prepare jobs 2 completed, 0 failed |
| Grants | `duplicateGrants` 0 (`completedRealBoundary.duplicateGrants` = 0); health without alerts, `slotsBehind` 0 |

Avi's decisions from this run, for the next change (not yet built): Arena only in the evening for now, tournaments move to
the evening slot, a minimum sale fee of 1 gold; and UI notes on character creation, the schedule and equipped gear.

## Launch feedback (M23), 2026-10-26

The change built from those decisions ([design](../superpowers/specs/2026-10-25-launch-feedback-design.md), plan
`docs/superpowers/plans/2026-10-25-launch-feedback.md`): creation points, one save for the whole day with Arena only in the
evening and the running-part notice, tournaments at 18:40 UTC, the gear view, and the 1-gold minimum market fee with a
lowest price of 2. Seven tasks, each with a spec and quality review (three needed one fix round), a whole-branch review and
one fix wave. Production was pre-approved by Avi ("approved for production once it passes"); the rules changed in place
under the runbook's M23 exception.

**Gate of record (1724a79).** `node scripts/verify.mjs --config node_modules/.cache/pw-claude.config.mjs` on a quiet host:
**exit 0, 12 of 12**, `test:db` 334 passed with the capacity gate on and the Edge start time unchanged.

| Step | Bench (`uukrqribdfqovahzjsrx`) | Production (`djkblzbnritgbmctsvob`) |
|---|---|---|
| Pre-check (`scripts/launch-feedback-check.sql`) | all 0, no open boundary | all 0, no open boundary |
| `db push --dry-run` | only `20261025201936_launch_feedback` | only `20261025201936_launch_feedback` |
| `db push` | applied | applied (Monday 08:05 UTC, outside Wed/Sat 17:20–20:00) |
| Functions | `game-worker`, `game-command` deployed (Docker bundler; `--use-api` cannot bundle the import map) | both deployed, Edge source identical to `1724a79` |
| Post-check | all 0 | all 0 |
| Parity | 23 migrations, functions digest `6f6616377df7245d90060a410f7a23b4` = local | 23 migrations, digest `6f6616377df7245d90060a410f7a23b4` = local; bench marker absent |
| Client | `bench` fast-forwarded to `1724a79`; deployed checks 9 of 9 | `release` fast-forwarded to `1724a79`; deployed checks 9 of 9 |
| Health | boundary 373542 under M23: 50 members, prepare/simulation/reveal/settlement 0 failed, `boundaries open` 0, `duplicateGrants` 0 | 0 failed jobs, `boundaries open` 0, `duplicateGrants` 0 |

Before 24.11 the bench's 50 characters moved from the all-Woodland seed plan to camp plans (deployment.md, 24.11 step 0).

## Waiting expedition monsters, 2026-10-26

Avi on the bench: "in the wood expedition, I didn't see the monster or enemies they fight with". Encounter battles last
5 s on average (2–12 s, bench data), three per 80-minute trip, so a creature was on screen under 1% of the time. Avi approved
the mockup ("approved, build the monsters too"; [design](../superpowers/specs/2026-10-26-waiting-monsters-design.md)): each
encounter's creature now waits idling at its spot, named over its head, until its fight; a beaten one fades, a winner stays.
Client only (no migration, no Edge change: `supabase/` unchanged since `1724a79`). One task with a spec and quality review
and one fix round (the mockup's name label).

- Gate of record at `84f2d44`: **exit 0, 12 of 12**, `test:db` 334 passed with the Edge start time unchanged.
- Bench: `bench` fast-forwarded to `84f2d44`; deployed checks 9 of 9.
- Production (Avi's go in chat, 2026-10-26): `release` fast-forwarded to `84f2d44`; Pages build live; deployed checks 9 of 9.

## Gladiator appearance at creation (M24), 2026-10-27

Avi, 2026-10-26: "I want option to change the look of my gladiator, male, female, white, black, hair, long short".
Approved mockup, then "approved, build it" ([design](../superpowers/specs/2026-10-26-gladiator-appearance-design.md),
plan `docs/superpowers/plans/2026-10-26-gladiator-appearance.md`): a "Choose a look" step at creation (body male/female;
hair short/long/ponytail/bald; 5 skin tones, 6 hair colours, 12 clothes colours; Random look; live preview), stored on
the gladiator (`appearance`, `null` = the legacy look, no backfill) and drawn in the camp, expeditions and replays. New
code-generated art (female body and clothes, long hair, ponytail) on the same skeleton; Avi kept the art as drawn. Six
tasks with spec and quality reviews, a whole-branch review and one fix wave (content-addressed atlas image names, with
the 84f2d44 images kept at their old paths for open tabs), plus Codex's polish (6b63209, 6dc5047, d86ec71, 4cf873a,
754e78f). Two mobile gate failures were fixed at their cause first (189a702, 86af8c8).

- Gate of record at `86af8c8`: **exit 0, 12 of 12**, `test:db` 344 passed with the Edge start time unchanged.
- Bench: M24 pushed just after a boundary; both functions deployed; `bench` → `86af8c8`; deployed checks 9 of 9 (a first
  run right after the build went live saw a mixed-version moment; a rerun two minutes later passed); 50 actors with
  `appearance: null`; a visitor's replay read `world_actor_reads?select=gladiator_id,appearance:actor->appearance` → 200;
  a bench gladiator set to female/ponytail drew that look in a hosted replay; the old-path atlas equals the 84f2d44 bytes.
- Production (Avi's go in chat, 2026-10-27): M24 pushed mid-slot (no open boundary) — 8 actors, all `appearance: null`;
  both functions deployed from `86af8c8`; `release` → `86af8c8`; deployed checks 9 of 9; 24 migrations, functions digest
  `a1d376a5235b0833f326b623cdfd1371` = local; 0 failed jobs, `duplicateGrants` 0; old-path atlas sha `9f4d3fdf…` = 84f2d44.

## Hosted budgets (24.9), 2026-10-27

Production, about two days after activation (2026-10-25), 9 accounts and 8 characters; read by Claude through the
Management API (`scripts/hosted-checks.sql`) and from the organization's usage page and the worker's invocation list in the
dashboard (Avi's signed-in Chrome, read only). The bench numbers are in the Task 24 bench section above.

| Measure (last 24 h unless stated) | Result | Budget |
|---|---|---|
| Dispatches | 87; at most 2 in any minute; 0 minutes over | 5 per minute |
| Boundaries | 18; latency p50 5.5 s, p95 61.5 s, max 61.8 s; 0 over 120 s | 120 s |
| Job attempts since launch | prepare 142, simulation 49, reveal 390, settlement 140; 0 failed, 0 expired | 0 failed |
| Job p95 | prepare 639 ms, simulation 561 ms, reveal 1,690 ms, settlement 2,623 ms | recorded |
| Worker responses (pg_net, retained 23) | all 200; 0 timed out, 0 without a status | — |
| `game-worker` invocations (dashboard) | 85 in 24 h; 0 with a 5xx status (so no CPU-limit 546) | 0 |
| Commands | 61 receipts in 24 h, 108 since launch | — |
| `duplicateGrants` | 0 | 0 |

Usage page, billing cycle 15 Oct – 15 Nov 2026, the whole organization (production and bench), Free plan:

| Resource | Used | Included | Month projection (production, from the peak day) |
|---|---|---|---|
| Egress | 0.048 GB (peak day about 16 MB) | 5 GB | about 0.5 GB (10 %) |
| Edge Function invocations | 1,642 (peak day about 609) | 500,000 | about 18,000 (4 %) |
| Database size | production 35.5 MB, bench 99.7 MB | 0.5 GB per project | production 7 % now; `pg_database_size` 21 MB, up from 15 MB at activation |
| Monthly active users | 9 | 50,000 | — |

No budget is near 80 %. The dashboard's Free-plan quotas (5 GB egress, 500,000 invocations) are higher than the 3 GB and
300,000 the plan budgeted for (C6), so those budgets keep their margin. Egress per service and Edge-to-API billing were not
separated (the totals are under 1 % of the quota, so the question does not change any decision). Re-read the database size
at 14 days, after the cleanup job's retention has run for a full window.

## Hosted recovery (24.10), 2026-10-27: checks done, hosted export still open

The hosted export and the bench disaster-restore rehearsal (deployment checklist 24.10 steps 3 to 5) did **not** run. What
was proven instead, on the bench, by Claude, with no credential unless stated:

- **Local rehearsal** (step 1, 2026-10-24, the Task 24 ledger): export through `host.docker.internal` with
  `sslmode=disable`, exit 0 (56 tables, 1,059 rows, 22 migrations); its restore check exit 0 (`duplicateGrants` 0,
  `lostItems` 0, resume `replayed`, 0 mismatches); the hosted-restore load into a reset local database exit 0, and a second
  run refused with `target-not-fresh` (runbook "Hosted restore", "Tested locally").
- **CA** (step 2): Database settings → SSL configuration gives `Supabase Root 2021 CA` (self-signed root, valid until
  2031-04-26). Saved as `<private folder>\<bench-ref>-ca.crt` and copied to `/root/.postgresql/root.crt` in the local
  container.
- **Which host**: the direct host `db.<bench-ref>.supabase.co` resolves to IPv6 only; it is unreachable from this PC (TCP 5432)
  and does not resolve inside the container. The session pooler (IPv4, port 5432, user `postgres.<bench-ref>`) is this
  PC's export path.
- **TLS**: through the session pooler with `sslmode=verify-full` and that CA, the handshake and the host-name check pass (a
  probe with an unknown user reached the pooler's own `FATAL` after TLS). With `channel_binding=require` the pooler offers no
  channel-binding method, so authentication is plain SCRAM-SHA-256.
- **Dump preconditions**: the hosted `postgres` has `SELECT` on every relation outside the system schemas (0 without), and the
  server is PostgreSQL 17.11, the same as the container's `pg_dump`.
- **CLI**: `db query --linked` and `db push --linked --dry-run` connect without the database password (the CLI's temporary
  login role), so the bench reset should not prompt for one (the reset itself did not run).
- **The export**: four attempts with the passwords supplied, through a guarded one-run wrapper (not committed). Each stopped
  at its connection probe, before anything was written, with `password authentication failed for user "postgres"`
  (bench pooler log; the wrapper's message keeps no host, address or password). The bench's `pg_stat_statements` records
  one `postgres` password change, by `supabase_admin` at project creation (2026-10-23 10:25 UTC), and none since. The
  dashboard resets tried during the session never reached the database. Nothing changed on the bench: the scheduler stayed
  on, and its data and Vault secrets were untouched.

**Still to run:** steps 3 to 5 once the operator has a working database password. Reset it under Database settings → Reset
password, typing the new password in the box, and wait until the change shows as saved. If the bench is deleted first (24.12),
the first production weekly export (`verify-full` through the session pooler, the same CA) becomes the hosted test of the
export, and the restore check on that backup the hosted test of the restore.

## Keyboard focus while commands are pending, 2026-10-27

Release `1b57ba5`, client only (no migration, Edge function or art change), on top of `86af8c8`:
- Codex `b3ba441`, `e07fdc5`, `b8aa588`: Build, Market, Inventory and Shop command buttons are `aria-disabled` while
  their command is sent (the `86af8c8` Schedule pattern). They keep the keyboard focus and ignore repeated activation.
- Claude `1b57ba5`, from the review of those three: busy Build buttons looked fully available (only the schedule actions
  and the inventory panel styled `aria-disabled`). The rule now covers the whole planning form, and every busy button dims to
  `.7`. The contrast helper skips `aria-disabled` buttons as it skips disabled ones (inactive controls, WCAG 1.4.3). The
  busy-focus tests assert the `not-allowed` cursor and `.7` opacity; they failed before the fix on Build and List for sale,
  desktop and mobile.

Gate of record at `1b57ba5` (`node scripts/verify.mjs --config node_modules/.cache/pw-claude.config.mjs`), exit 0, 12/12:
db 344 passed with the Edge container unchanged; dev browser 683 passed, 57 skipped; production gate 34 passed.
`bench` and `release` fast-forwarded from `86af8c8` (production with Avi's go in chat); production served the new CSS from
15:30:07 UTC. Deployed checks without `@attested`, run after the build was live: bench 9/9 and production 9/9.
`fixedRoutesReload` desktop and mobile showed 5 of 5 routes, and the favicon 404 was recorded, not failed. `anonDenied` 14 of 14,
`shippedAssetsClean` 44 assets (25 JavaScript), 0 problems. Production after the release: scheduler on, published slot = current slot
373565, 0 open boundaries.

The review's follow-up said that Enter in a Build attribute field leaves the focus on `<body>` while the command runs. Checked
afterwards, this was not reproduced. The busy fieldset disables the field, the shell's rescue moves the focus to the "My gladiator"
panel at once, and the "Build queued." result takes it when the command settles. No focus drop is recorded. The browser test
"keeps the focus in the panel when Enter in an attribute field sends the build, then gives it to the result" now pins this
(passed 3 times each on desktop and mobile). No code change was needed.

## Mobile frame rate (24.11), 2026-10-27

Avi's phone: Android, GPU `ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)` (Snapdragon 8 Gen 2 class), opened from the
Claude app's in-app browser (Chrome engine), at release `1b57ba5`. Bench first, with its 50 seeded gladiators on camp plans,
the 24.9 worst case for actors on screen. The overlay (`?perf=1`) read from Avi's screenshots:

| Phase (bench camp) | Age | fps | Mean | p5 | Frames | > 16.7 ms | > 33.3 ms | Last 10 s |
|---|---|---|---|---|---|---|---|---|
| Overview | 30 s | 60 | 63.2 | 60.0 | 1,908 | 0.4 % | 0.0 % | mean 60.9, p5 60.0, > 33.3 ms 0.0 % |
| Maximum zoom | 40 s | 61 | 64.8 | 60.0 | 2,604 | 0.5 % | 0.0 % | mean 69.5, p5 60.0, > 33.3 ms 0.1 % |

Production (`<pages-origin>/game/?perf=1`): "same result for both" (Avi). No production screenshot was kept, so its numbers are
not recorded separately. Every measured phase holds 60 fps at p5, twice the 30 fps floor, with the bigger atlas of the
appearance release (decoded about 22.5 MB). C24 (diagonal speed, atlas split) stays closed. Not measured on the phone:
the pan phase, and the replay and expedition scenes (each has fewer actors than the 50-gladiator camp).

## Closing the bench and the public launch (24.12), 2026-10-27

The public game: **https://cloudiator-arena.pages.dev** (production `djkblzbnritgbmctsvob`, release `1b57ba5`).

### Closing the bench

| Step | Result |
|---|---|
| Bench project `uukrqribdfqovahzjsrx` | Deleted (Avi). Its API host no longer answers (`/auth/v1/health`: no connection). |
| Google | The "Cloudiator bench" client deleted and `uukrqribdfqovahzjsrx.supabase.co` removed from the authorized domains (Avi). The production authorize redirect still reaches Google's sign-in page with no client error, so the production client is intact. |
| Pages | The 3 Preview variables deleted; preview branches **None**; production branch `release` with automatic deployments (Avi). |
| Bench worktree | `Cloudiator-bench` removed (Claude). Its `node_modules/supabase` junction was removed first, alone, so the shared CLI it pointed to stayed intact. |
| `bench` branch | Still on GitHub: deleting it needs Avi's yes. |
| Bench alias | `https://bench.cloudiator-arena.pages.dev` still serves the last bench build (200) with no backend behind it. Removing it is a Cloudflare deployment deletion (Avi's). |

### Production at close

`scripts/hosted-checks.sql` through the Management API (`db query --linked`), 2026-10-27 about 18:35 UTC:

| Check | Result |
|---|---|
| Parity | 24 migrations (`20261012050952` … `20261026160844`, M01–M24); bench marker absent |
| Scheduler | on, 5 dispatches a minute at most, epoch 373525; slot 373567 current and published; 0 open boundaries; no coordinator error; every character processed to 373567 |
| Boundaries, last 24 h | 18, publication p50 5.3 s, p95 61.8 s, max 62.0 s, 0 over 120 s |
| Dispatch, last 24 h | 86 dispatches in 80 minutes, at most 2 in a minute, 0 minutes over the budget |
| Jobs, last 24 h | prepare 144, simulation 49, reveal 392, settlement 144: all completed, 0 failed, 0 expired, 0 unfinished |
| `duplicateGrants` | 0 (every way a grant could be recorded twice) |
| Players | 9 accounts, 8 with a gladiator, 0 with more than one; identities Google only |

### Limits that come with the URL

- The Google sign-in screen names `djkblzbnritgbmctsvob.supabase.co`, not the game (a custom domain is paid; plan question 9).
- The Google consent screen stayed in Testing at launch (2026-10-25; the launch notes, and the 24.8 trade's second account
  had to be a listed test user), not "In production" as the checklist's consent-screen step asks: publishing needs a
  privacy page (later work). Until then only accounts on its test-user list can sign in. Check the Audience page before
  sharing the URL widely.
- Free tier (plan question 11, accepted): no automatic backups, and the project can pause. Supabase's current documentation
  ([Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing), read 2026-10-27) pauses a free project
  after about a week without enough user database activity and sends a warning e-mail first. The daily health check and the
  weekly export cover it ([runbook, "Free-tier pausing"](runbook.md#free-tier-pausing)).
- The hosted export has not run yet (24.10); the first production weekly export is its first hosted test.
- The frame rate was measured on one phone (Adreno 740, 60 fps); slower phones are not measured.

## Game messages, notifications, free look change, fixed builds, gold and bigger beds (M25), 2026-10-29

The next patch after the appearance release ([design](../superpowers/specs/2026-10-27-game-messages-design.md), plan
`docs/superpowers/plans/2026-10-28-game-messages.md`, Tasks 1 to 7c built and Task 8 the release): a messages inbox beside
the corner chip with patch notes (the first offers a free, unlimited look change), notifications of the player's own
results, a build step that shows the points left and no longer lets a class change or a lower attribute through, the
currency called gold in every word a player reads, and bigger camp beds (Punchy's request). One migration, M25
(`20261028165017_messages.sql`), and one changed Edge function, `game-command`. Every build task had a spec and quality
review; the whole-branch review led to one fix wave (`9573f59`). Avi's go in chat, 2026-10-29: "mark old results as seen, go
for production". Released: `d996d59` = Tasks 1 to 7c, the review fixes (`9573f59`), the docs (`59cc837`) and a test-only
race fix (`d996d59`); `release` fast-forwarded from `1b57ba5`, and `origin/codex/gladiator-arena` is at `d996d59` too.

### Gate of record (`d996d59`)

`node scripts/verify.mjs --config node_modules/.cache/pw-claude.config.mjs`: **exit 0, 12 of 12** on the third run. The first
two runs did not pass for reasons outside the product code (infrastructure and a test race); they are not product evidence.

| Run | Result | Cause and fix |
|---|---|---|
| 1 (about 07:30 UTC) | `edge` failed (the container was recreated while the gate waited for it to settle, and the worker gave no answer in 300 s); `db` was skipped because it needs `edge`; the other ten steps passed | Infrastructure. Found afterwards: the local containers had lost their host ports after a Docker Desktop restart, and Windows had reserved TCP 54232–54331, which covers the database port 54322. Fix: a PC reboot (at 07:45) cleared the reserved range, and a local `supabase stop` and `start` restored the ports. |
| 2 | 11 of 12: `edge` settled in 35 s, `db` 390 of 390 passed with the Edge container unchanged, unit, typecheck, assets, build, static, browser-build, browser-static, production and diff passed; `browser` had 1 failure | The known test race at `planning.spec.ts:368` (mobile): the schedule's colour contrast was sampled before the buttons' enabled waits. Fix, test only, `d996d59` (the same move at `:406` too): the contrast is sampled after the waits; `--repeat-each 3` passed 156 of 156. |
| 3 (at `d996d59`) | **12 of 12:** unit 1,741 (94 files), typecheck, `assets --check`, build, static, `edge` settled in 36 s, `db` 390 passed (28 files) with the Edge container unchanged, `browser` in 13 min 36 s, browser-build, browser-static, production, diff | — |

### Hosted pre-check

Read-only, Thursday 2026-10-29 08:41 UTC (outside Wednesday and Saturday 17:20–20:00 UTC):

| Check | Result |
|---|---|
| `boundaries_open` | 0 |
| Pending builds that change the class or lower an attribute | 0 |
| Gladiators whose XP and level do not equal their completed results' XP (the notifications' Level-up line derives from them) | 0 |
| Gladiators | 10 |

### Release steps (production `djkblzbnritgbmctsvob`, UTC)

| Step | Result |
|---|---|
| 1. `db push --dry-run`, `db push` | The dry run listed exactly `20261028165017_messages.sql`; M25 applied 08:41:44–08:41:48. |
| 2. Schema fingerprint and access audit against the local M01–M25 replay | Fingerprint: hosted 1,207 lines, local 1,210. The only differing lines are platform default ACLs (the `realtime` default-ACL wording; `supabase_functions` exists only locally) and live seed lines (`seed-retention`, `seed-retention-jobs`, `seed-owner-signals` 10): **0 game-schema differences**. Access audit: hosted 602 rows, **0 findings**; local 638 rows, the 36 extra being platform-default rows for `supabase_functions`; 0 differing rows in `public` and `private`. |
| 3. Mark the old results as seen (Avi's decision; the final review's Minor 1) | One operator statement with the same clock and merge as `see_notifications`, run before the client: before, 10 owners, 10 of them with new results, 318 new results; after, 0 owners with new results, 0 new results; `notification_marks` 10. |
| 4. `functions deploy game-command --project-ref djkblzbnritgbmctsvob` | Script 803 kB, about 08:42–08:43. |
| 5. `release` fast-forwarded `1b57ba5` to `d996d59` | Pushed 08:43:27; the new client was live at 08:44:37 (the new bed atlas `camp/props.b2b178ef35.png` answered 200). |
| 6. Deployed automatic checks (`tests/browser/playwright.deployed.config.ts`, `--grep-invert @attested`) | 9 passed; the evidence block is below. |
| 7. The three patch notes, posted with `private.post_message` | Posted word for word from the spec (runbook, "Posting a game message"); the table below. |

Deployed evidence, desktop and mobile projects:

| Project | Check | Evidence |
|---|---|---|
| desktop | `fixedRoutesReload` | 5 of 5 routes loaded and reloaded with 200; problems 0; favicon 404 on 1 load (recorded) |
| mobile | `fixedRoutesReload` | 5 of 5 routes loaded and reloaded with 200; problems 0; favicon 404 on 1 load (recorded) |
| desktop | `securityHeaders` | connect-src origin `https://djkblzbnritgbmctsvob.supabase.co`; 6 paths checked against `_headers`; 0 problems |
| desktop | `connectSrc` | connect-src exactly `'self' https://djkblzbnritgbmctsvob.supabase.co` on 5 of 5 routes |
| desktop | `compression` | 30 of 30 responses `br` or `gzip` |
| desktop | `cors` | site preflight 204 (grant the site, Max-Age 7200); foreign preflight 403 (no grant); worker without its secret 401 `unauthenticated` |
| desktop | `anonDenied` | 19 of 19 anonymous probes refused as expected (the 14 earlier ones and 5 new M25 probes) |
| desktop | `authProvidersGoogleOnly` | `GET /auth/v1/settings` 200; Google only, sign-up open |
| desktop | `shippedAssetsClean` | scanned 44 assets, 25 of them JavaScript; 0 problems |

### The three patch notes

| id | Title | Blocks | `published_at_ms` | Posted (UTC) |
|---|---|---|---|---|
| 1 | Evening Arena, waiting monsters, clearer menus | 5 | 1793263579347 | 2026-10-29 08:46:19 |
| 2 | New: choose your gladiator's look | 2, with the `change-look` action | 1793263583304 | 2026-10-29 08:46:23 |
| 3 | Messages, gold, fixed builds and bigger beds | 6, with the credit to Punchy | 1793263588662 | 2026-10-29 08:46:28 |

All three are visible. Read-back afterwards: each of the 10 owners has 3 unread messages, and 0 owners have new results.

### Known effects and open items

- **Tabs still open on `1b57ba5` lose the camp art** when the camp scene next reloads ("The camp art could not load…") until
  the tab is reloaded. This follows from the hashed atlas image names (only `camp/props` changed).
- **Avi's in-game journey** (the attested checks) is not done yet. It also exercises the hosted Notifications read (the
  embedded count) once.
- **Retained rules:** M25 changes no rules version (no executor change), so there was nothing to retain (runbook,
  "Retained-rule deployments").
- **Runbook:** the anonymous-probe count of the deployed checks is now 19 (it was 14).


## Patch 1.4 released — 2026-10-31

Avi explicitly approved all four named writes: M26 only, reviewed client, exact reviewed note and linked patch record. All completed in order. Production `djkblzbnritgbmctsvob`; site https://cloudiator-arena.pages.dev. [Approved wording](../implementation/PATCH-1.4-RELEASE-REVIEW-2026-10-31.md).

### Gate and scope

Full gate `b7d3651`, 19:49:56.725–20:35:17.068 UTC: **12/12 passed, exit 0, no omitted steps**. Unit 1,994/111 files; DB 405/30 files with Edge unchanged; development browser 1,029 passed/71 skipped; static browser 34 passed/1,066 skipped; typechecks/assets/builds/scans passed. Source/tests unchanged through client candidate `26dd0d7116a1429f4a6b134559f44766b25f9478`; subsequent changes documentation only. Supabase diff exactly M26, `19-patches.sql`, `20-profile-card.sql`; no previous migration or Edge change/deployment, no package download. Earlier failed/aborted gates preserved in [checkpoint](../implementation/PATCH-1.4-GATE-2026-10-31.md).

Windows Tcpip event 4231 remains unresolved: it recurred during the final passing gate without an ERR_NO_BUFFER_SPACE marker or browser failure. No permanent host fix claimed.

### Production sequence and read-backs (UTC)

| Step | Result |
| --- | --- |
| Preflight 20:58:11.317432 | 25 migrations ending M25 `20261028165017`; open boundaries 0; search schemas `{public,extensions}`. Saturday exclusion ended 20:00 UTC. Visible notes 1–4 matched exact seed titles. Aggregate **19 registered accounts / 18 created gladiators**; not an active count, no identities recorded. |
| M26 | Dry-run listed only `20261030055918_patch_1_4.sql`; migration-only push with `--skip-vault` succeeded 20:58 UTC. No Vault update authorized. |
| Read-back 20:58:35.908214 | 26 migrations ending `20261030055918`; null-profile count 0. Six seed links: 1.0→null, 1.1→1, 1.2→2, 1.2.1→null, 1.3→3, 1.3.1→4. Latest patch 1.3.1 before recording 1.4. |
| Schema/access | All differences classified below; zero application schema/ACL drift, zero audit findings. |
| Client | Release fast-forward to `26dd0d7116a1429f4a6b134559f44766b25f9478`; Pages deployment `b49e262c-9dfe-453c-96dd-5989b39c379b` served it. |
| Automatic acceptance | **9 passed**, 45.2 s, one Chrome worker; **22 internal denial probes**, not 22 Playwright cases; attested excluded, no sign-in. |
| Exact note | Note **5** published **21:03:56.750** (`1793480636750` ms), read-back matched approved exact note. |
| Record | Patch **1.4**, **21:04:00.468** (`1793480640468` ms), linked note 5; 14 features matched CHANGELOG exactly; revision latest_patch 1.4. |
| Inbox sample | Oldest sampled account unread 0→1, delta 1; no identity recorded. |
| Anonymous browser 21:06:51 | Clean live camp loaded client/history code 1.4, revision 1.4, zero Reload offer buttons. |

First ad-hoc post-record probe incorrectly assumed the revision response was an array. Inspection of reads.ts showed .single(); the probe was corrected to read an object and rerun passed. This was a probe correction, no application/data change. This anonymous check is not an authenticated journey. Avi's signed-in human journey and attested checks remain pending.

### Fingerprint and access differences

Fingerprint **1,240 local / 1,237 hosted**: all **11 difference lines** are expected platform/live-state differences. Realtime platform default ACL pair differs by postgres INSERT/SELECT grant options (2 lines); three local-only supabase_functions defaults (3); live/clean retention pair (2), jobs-retention pair (2), owner-signals 18 hosted/0 clean pair (2). Only the three local-only entries change totals. No application schema/ACL drift. Every difference follows (<= local only, => hosted only):

```text
=> defacl|supabase_admin|realtime|r|{postgres=a*r*wdDxtm/supabase_admin,dashboard_user=arwdDxtm/supabase_admin}
=> seed-retention|1|373514|372020|1|1
=> seed-retention-jobs|1|373622
=> seed-owner-signals|18
<= defacl|supabase_admin|realtime|r|{postgres=arwdDxtm/supabase_admin,dashboard_user=arwdDxtm/supabase_admin}
<= defacl|supabase_admin|supabase_functions|S|{postgres=rwU/supabase_admin,anon=rwU/supabase_admin,authenticated=rwU/supabase_admin,service_role=rwU/supabase_admin}
<= defacl|supabase_admin|supabase_functions|f|{postgres=X/supabase_admin,anon=X/supabase_admin,authenticated=X/supabase_admin,service_role=X/supabase_admin}
<= defacl|supabase_admin|supabase_functions|r|{postgres=arwdDxtm/supabase_admin,anon=arwdDxtm/supabase_admin,authenticated=arwdDxtm/supabase_admin,service_role=arwdDxtm/supabase_admin}
<= seed-retention|1|-1|-1|0|0
<= seed-retention-jobs|1|-1
<= seed-owner-signals|0
```

Access **648 local / 612 hosted**, findings **0**. All 36 local-only rows are platform defaults: three API roles × (eight table privileges + three sequence privileges + one function privilege). No application relation/column/sequence/function/schema/default/membership/policy differs. These are the runbook accepted platform exception; nothing of ours is created by supabase_admin in supabase_functions. Every audit difference follows:

```text
<= platform-default | supabase_admin:supabase_functions:functions | anon | EXECUTE |
<= platform-default | supabase_admin:supabase_functions:functions | authenticated | EXECUTE |
<= platform-default | supabase_admin:supabase_functions:functions | service_role | EXECUTE |
<= platform-default | supabase_admin:supabase_functions:sequences | anon | SELECT |
<= platform-default | supabase_admin:supabase_functions:sequences | anon | UPDATE |
<= platform-default | supabase_admin:supabase_functions:sequences | anon | USAGE |
<= platform-default | supabase_admin:supabase_functions:sequences | authenticated | SELECT |
<= platform-default | supabase_admin:supabase_functions:sequences | authenticated | UPDATE |
<= platform-default | supabase_admin:supabase_functions:sequences | authenticated | USAGE |
<= platform-default | supabase_admin:supabase_functions:sequences | service_role | SELECT |
<= platform-default | supabase_admin:supabase_functions:sequences | service_role | UPDATE |
<= platform-default | supabase_admin:supabase_functions:sequences | service_role | USAGE |
<= platform-default | supabase_admin:supabase_functions:tables | anon | DELETE |
<= platform-default | supabase_admin:supabase_functions:tables | anon | INSERT |
<= platform-default | supabase_admin:supabase_functions:tables | anon | MAINTAIN |
<= platform-default | supabase_admin:supabase_functions:tables | anon | REFERENCES |
<= platform-default | supabase_admin:supabase_functions:tables | anon | SELECT |
<= platform-default | supabase_admin:supabase_functions:tables | anon | TRIGGER |
<= platform-default | supabase_admin:supabase_functions:tables | anon | TRUNCATE |
<= platform-default | supabase_admin:supabase_functions:tables | anon | UPDATE |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | DELETE |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | INSERT |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | MAINTAIN |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | REFERENCES |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | SELECT |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | TRIGGER |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | TRUNCATE |
<= platform-default | supabase_admin:supabase_functions:tables | authenticated | UPDATE |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | DELETE |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | INSERT |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | MAINTAIN |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | REFERENCES |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | SELECT |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | TRIGGER |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | TRUNCATE |
<= platform-default | supabase_admin:supabase_functions:tables | service_role | UPDATE |
```

M25 precedent in this file: fingerprint 1,210 local/1,207 hosted, same realtime/functions/live-state differences; audit 638/602, same 36 platform rows. M26 adds **30 fingerprint lines and 10 audit rows on both sides**. See [runbook](runbook.md#release-access-audit) and scripts/schema-fingerprint.sql comparison notes.

### Deployed evidence

Installed Playwright CLI, config `tests/browser/playwright.deployed.config.ts`, `--grep-invert @attested`, one worker; actual origins `https://cloudiator-arena.pages.dev`, `https://djkblzbnritgbmctsvob.supabase.co`. No credential supplied; public bundle key kept in memory; trace/screenshots/video off, no UI/trace flag.

```text
deployed evidence | desktop | fixedRoutesReload | 5 of 5 routes loaded and reloaded with 200; problems 0; favicon: /favicon.ico answered 404 on 1 load (recorded, not failed)
deployed evidence | desktop | securityHeaders | connect-src origin https://djkblzbnritgbmctsvob.supabase.co; 6 paths checked against _headers; 0 problems
deployed evidence | desktop | connectSrc | connect-src exactly 'self' https://djkblzbnritgbmctsvob.supabase.co on 5 of 5 routes
deployed evidence | desktop | compression | 34 of 34 responses br or gzip
deployed evidence | desktop | cors | site preflight 204 (grant the site, Max-Age 7200); foreign preflight 403 (no grant); worker without its secret 401 unauthenticated
deployed evidence | desktop | anonDenied | 22 of 22 anonymous probes refused as expected
deployed evidence | desktop | authProvidersGoogleOnly | GET /auth/v1/settings 200; Google only, sign-up open
deployed evidence | desktop | shippedAssetsClean | scanned 48 assets, 29 of them JavaScript; 0 problems
deployed evidence | mobile | fixedRoutesReload | 5 of 5 routes loaded and reloaded with 200; problems 0; favicon: /favicon.ico answered 404 on 1 load (recorded, not failed)
```

### Follow-up and limits

Combined **1.3.1 + 1.4 patch clip and feature posts** reminder sent; no new video requested, made or published. Next 1.5 Arena replays (preserve/resume Task 5 uncommitted work), then 1.5.1 NPC re-review/art approval, then 1.6 economy (at most two Training slots per game day). The go covers 1.4 only; each future production release needs a fresh explicit go.

### Separate GitHub CI result

The [release-gate workflow](https://github.com/Avitoohband/Cloudiator/actions/runs/41241478227) for shipped commit `26dd0d7`
completed with **failure**: `tests/assets/camp-beds.test.ts:113`, "draws the sleeping gladiator entirely on the bed, in both
sleep frames", exceeded the default **5,000 ms** test timeout. It reported 1,983 unit passes, 10 CI skips and one failure;
the geometry assertions did not report a mismatch. This is the previously noted under-load timeout case, not a demonstrated
gameplay regression. Its remaining CI stages passed, including 405 DB tests and the static-browser gate. CI intentionally
omits the development-browser stage; the earlier **12/12 local gate** and nine deployed checks remain distinct results.

Avi has been asked whether to rerun CI once with its normal pinned dependency installs or carry the timeout into 1.5. That
choice is pending; no rerun or test-budget change has been made. No local package was installed/downloaded; the approved
client release triggered the normal GitHub/Pages build pipelines and their pinned dependency setup. The aggregate CI
metadata is saved in `github-ci-initial.json` beside this release's temporary evidence.


## Patch 1.5 released — 2026-11-01

Client e570696 / Cloudflare 39b7ea33-74c6-40f7-81ef-b685c4c77520 is live; no schema/Edge change. Local 12/12, both CI runs, nine deployed checks and 22 anonymous denials passed. Note 6 (08:19:17.027 UTC), linked 1.5 record (08:23:14.302 UTC), exact ten features/latest_patch 1.5/unread +1 readbacks and fresh anonymous post-record probe passed. Required post-next-boundary health after 09:20 UTC is pending; no full-operational completion claim.

[Detailed reproducible evidence, preserved failures, scopes and next steps](../implementation/PATCH-1.5-RELEASED-2026-11-01.md). Clip/feature-post reminder sent; no media creation.


### Patch1.5 required next-boundary health - 2026-11-01

Passed09:22:11.417UTC: publishedSlot373651, zero open boundaries, zero alerts;142 hosted-check rows. Exact health.mjs SELECT through installedCLI ManagementAPI using verified existingclaude link; no production write or printed secret. Private evidence: C:/Users/Avi_OP_PC/AppData/Local/Temp/Cloudiator-Codex-p15-boundary-health-20261101-ba79c1ae/. This closes the earlier pending health follow-up; signed-in human checks remain unverified. NPC1.5.1 preparation/review/measurements are documented in docs/implementation/PATCH-1.5.1-READINESS-2026-11-01.md; its full gate/publication remain pending.

## Patch 1.6 released — 2026-11-05

The economy patch: M27, both functions, the client and the irreversible economy switch, then the patch note and record. Avi
gave each production write its own go (the M27 push on 2026-11-04, "do it automatically if needed"; functions and client
12:24 UTC; the switch 14:23 UTC, "Go now"; note and record 14:27 UTC). Raw outputs: `logs/p16-release-20261105/` (outside the
repository); the step-by-step ledger: `.superpowers/sdd/2026-10-30-economy-1-6/progress.md`.

| Step | Evidence |
| --- | --- |
| Warning a day ahead | Message 8 (admin), posted by Avi 2026-11-04 ~12:43 UTC, visible; the switch ran more than 24 hours later. |
| Gate of record | 12/12 on 55ea870 (2026-11-04 10:47–11:18 UTC): db 497 (Edge unchanged), browser 1,230, production 34. 94abb63 adds only the dated CHANGELOG (not bundled; patch tests 9/9). |
| M27 | 12:22:42 UTC, `db push --skip-vault --yes` from `claude/` detached at 55ea870, after the 12:00 UTC cutoff (the 10:40 window was missed while a permission prompt waited). Before: list ended at M26; dry run listed only `20261104081033_patch_1_6.sql`; boundaries open 0; no other transaction visible in `pg_stat_activity` (hosted visibility untested). About 5 s, no deadlock retry. |
| M27 read-backs | Rules v1 active, v2 inactive, world v1; switch check active v1, `v2_row` true, `switched` false, `copy_matches` true. Fingerprint hosted 1,270 / local 1,273: 11 differing lines, all the accepted platform/live-state kind (realtime default-ACL pair, three local-only `supabase_functions` defaults, `seed-retention`, `seed-retention-jobs`, `seed-owner-signals` 20/0); 0 game-schema lines; `seed-rules|v1|t`, `seed-rules|v2|f`. Access audit hosted 614 / local 650: the 36 local-only rows are all `platform-default` `supabase_functions`; 0 hosted-only; 0 findings. |
| Functions | `game-worker` 12:30:31 UTC (864 kB) and `game-command` 12:30:44 UTC (811 kB), default Docker bundler (local edge-runtime v1.77.4), `verify_jwt` false from `config.toml`, 0 CRLF files. Probes: site preflight 204 with the exact origin and Max-Age 7200; another origin 403; worker without its secret 401 `unauthenticated`. |
| Client | `release` 9e41cae → 94abb63 at 12:32:24 UTC. Pages deployment 7e26de8e-ddf8-4d77-baa7-3dcb9e0d1546 (success 12:33:41 UTC; baseline 43258204-1a66-41b6-b7b5-05…); the canonical page's 29 asset paths equal the deployment URL's, 12 new against the baseline; the bundle carries `1.6` and `rules_version`. Deployed checks 9 passed (desktop and phone routes 5/5, headers, connect-src, compression 33/33, CORS, anonymous denials 22/22, Google-only auth, 47 assets clean). CI `release-gate` success for the `release` push (run 42028006935) and the branch push (42027954278). |
| Post-functions health | 13:23 UTC: the 13:20 boundary (slot 373726, 20 members, 63.4 s) ran on the new functions; boundaries open 0; coordinator without error; every job kind failed 0, expired 0, unfinished 0; HTTP errors 0; `duplicateGrants` 0. |
| Economy switch | Final pre-check 14:23:55 UTC: open boundary 0, active v1, retained v2, no switch, copy matches, held 0, 20 wallets, 16,436 gold. `select private.switch_to_economy_v2();` once at 14:24:16.614 UTC (34 minutes after the announced 13:50 UTC, before the 14:40 cutoff): `ok`, not replayed, v2, 20 scanned, 20 cut, 16,436 → 4,112. |
| Switch read-back | Every boolean true (`one_audit`, `audit_matches_result`, `active_is_v2`, `mirror_is_v2`, `ledger_matches_audit`, `receipts_match_audit`, `each_receipt_matches`, `each_receipt_at_least_quarter`); 20 receipts, wallets, ledger rows and linked rows; ledger delta −12,324 = 4,112 − 16,436; 20 exact-quarter receipts (held 0); the audit equals the returned JSON. Revision printed `16365:373726:1793888407302`. **Not observed:** the counter before the switch was not read, so "above the pre-read" rests on the unconditional increment in the committed function (`21-economy.sql:740`). |
| Patch note and record | Message 9 (patch-notes, "A new economy: slower levels and prizes by league", the file Avi approved on 2026-11-04) at 14:27:24.812 UTC; `record_patch('1.6', …, 9)` at 14:27:46.337 UTC with the 10 CHANGELOG features word for word. Read-back: message 9 visible, patch 1.6 with 10 features and message 9, `latest_patch` 1.6, `rules_version` v2. |
| First v2 boundary | 14:43 UTC: slot 373727 published (20 members, 64.3 s), every job of that slot `v2`; prepare 20 and the simulations completed, reveals and settlement pending within the slot; failed 0, `duplicateGrants` 0. The first v2 settlement follows at the 16:00 UTC boundary. |
| First v2 settlements | 17:33 UTC (read-only): slots 373727 and 373728 ran wholly on v2 and settled, 20 settlement jobs each, every job completed; boundaries 373728 and 373729 published (20 members, 64.3 s and 62.6 s), boundaries open 0, coordinator without error, every job kind failed 0, expired 0, unfinished 0, HTTP errors 0, `duplicateGrants` 0. |

Open: Avi's signed-in check of the live game.

## Patch 1.7 released — 2026-11-06

Wearable titles: M28 with its one-time history back-fill, the `game-command` function and the client, then the patch note
and record. Avi's go 2026-11-06 ("Go now"; the note "OK as written"; Champion/Medalist "Keep for now"). Raw outputs:
`logs/p17-release-20261106/` (outside the repository); the ledger: `.superpowers/sdd/2026-10-30-titles-1-7/progress.md`;
the controller's 37 rulings: [PATCH-1.7-RULINGS-2026-11-06](../implementation/PATCH-1.7-RULINGS-2026-11-06.md).

| Step | Evidence |
| --- | --- |
| Gate of record | 12/12 on `084e20a` (2026-11-06 ~14:25–15:20 UTC) with Avi's native32 choice: `--browser-shards 32` and the TcpPortRandomizationWin Chrome flag (private overlay `node_modules/.cache/pw-design-tcp.config.mjs`); browser and production 1,372/1,372 case identities; db 544 with the Edge container unchanged. Two earlier runs: 11/12 (read-render C6, a real Task 12 regression, fixed in `084e20a`) and 11/12 (a Windows ERR_NO_BUFFER_SPACE host fault). Only docs changed after `084e20a`. |
| Reviews | 12 tasks each with a spec + quality review (fix rounds where needed); a final whole-branch review: ready to release, 0 Critical/Important; its fix wave `5e677c1`; a test hardened against this PC's antivirus (`271c1a6`). |
| M28 | `20261106064426_patch_1_7.sql` pushed 18:11:33 UTC (`db push --skip-vault --yes`, ~7 s, no retry) from `claude/` detached at `ca79f26`, inside the 17:40–18:20 UTC window. Before: list ended at M27; dry run listed only M28; boundaries open 0; Season 0 `ends_at_ms` 1795339200000; no other transaction in `pg_stat_activity`. |
| Back-fill | `{ok, replayed:false, gladiators 21, founders 21, titles 119, worn 21}`; live counts equal: 21 gladiators, 21 made before the Season 0 end, 21 wearing a title, 119 titles held; 0 profiles whose `titles_earned` differs from their held titles; 7 title triggers enabled. |
| Fingerprint and access | Fingerprint hosted 1,353 / local M01–M28 replay 1,356: only the accepted kinds — realtime default-ACL pair, three local-only `supabase_functions` defaults, `seed-rules` v1\|f v2\|t (after 1.6's switch) vs v1\|t v2\|f, `seed-retention`, `seed-retention-jobs`, `seed-owner-signals` 21/0; 0 game-schema lines. Access audit hosted 635 / local 671: the 36 local-only rows are all `platform-default` `supabase_functions`; 0 hosted-only; 0 findings. |
| Edge | `game-command` deployed 18:12 UTC (814 kB; 0 CRLF; `game-worker` unchanged since 1.6). Probes: site preflight 204 with the exact origin and Max-Age 7200; another origin 403; worker without its secret 401 `unauthenticated`. |
| Client | `release` 94abb63 → `e27b73f` at 18:13:21 UTC; Pages deployment 51187ca7-da58-4f48-96d2-475a70785c93 (success); the canonical page's 17 asset paths equal the deployment's, 6 new; the bundle carries `1.7`. Deployed checks 9 passed (desktop and phone routes 5/5, headers, connect-src, compression 33/33, CORS, anonymous denials 26/26 incl. the four title probes, Google-only auth, 47 assets clean). CI: the release-push run failed on the runner (`toomanyrequests: Rate exceeded` pulling Docker images) and was re-run; the branch run is separate. |
| Note and record | Message 10 (patch-notes, "Wearable titles: show what your gladiator has done", 8 blocks, 827 characters, the Founder line for a release before 22 Nov) at 18:16:59 UTC; `record_patch('1.7', …, 10)` at 18:17:17 UTC with the 7 CHANGELOG features in the spec's order. Read-back: message 10 visible; patch 1.7, 7 features, message 10; `latest_patch` 1.7; rules v2. |

| First boundary with the triggers | 18:43 UTC (read-only): slot 373748 published (21 members, 63.8 s); boundaries open 0; coordinator without error; prepare/simulation/reveal/settlement failed 0, expired 0, unfinished 0 (settlements ran through the title triggers); HTTP errors 0; `duplicateGrants` 0; back-fill counts unchanged and consistent (119 titles, 0 profile mismatches, 7 triggers enabled). |

Open: Avi's signed-in look at the live game; the 1.7 clip and its feature posts (on Avi's go).

## Patch 1.7.1 released — 2026-11-06

Hand-given titles. Avi's go 2026-11-06 21:58 UTC ("Go now"; Patch history "Show it"). Plan: [2026-11-06-hand-given-titles-1-7-1](../superpowers/plans/2026-11-06-hand-given-titles-1-7-1.md); ledger `.superpowers/sdd/2026-11-06-hand-given-titles-1-7-1/progress.md`; raw outputs `logs/p171-release-20261106/`.

| Step | Evidence |
| --- | --- |
| Gate of record | 12/12 on `f9916cc` (native32: db 556, browser and production 1,378/1,378); two task reviews and a final whole-branch review (ready to release). |
| M29 | `20261106200416_patch_1_7_1.sql` (SHA-256 `bec1b530…`, LF) pushed 21:59:26 UTC (`--skip-vault`, ~4 s, no retry) after: list ended at M28; dry run only M29; boundaries open 0; no other transaction. Read-back: one source CHECK naming `award`; `title_rules()` 33; `give_title` ACL `{postgres=X/postgres}`; 0 profile mismatches. Fingerprint hosted 1,354 / local 1,357 and audit 635 / 671: only the accepted platform/live/`seed-rules` lines and 36 platform-default rows; 0 game-schema lines; 0 findings. |
| Edge | `game-command` deployed 22:00 UTC (815 kB; only `_shared/domain/titles.ts` and type-only `_shared/contracts/reads.ts` changed since 1.7; `game-worker` untouched). Probes 204/403/401. |
| Client | `release` e27b73f → `8828d0a` at 22:00:48 UTC; Pages 38a60f91-38e8-4fef-9eb5-a2ce252f4a77; canonical == deployment (17 paths, 3 new); bundle carries `1.7.1`. Deployed checks 9 passed (26 anonymous denials; 48 assets clean). |
| Record | `record_patch('1.7.1', 'Hand-given titles', …, null)` at ~22:03:30 UTC (no note); `latest_patch` 1.7.1. |
| Grants | `give_title` Indigo → `game-master` and Tommy → `high-ground` (22:04 UTC; ids read by exact name, Avi's go): both `{ok, given:true, worn}`. Read-back: exactly two `award` rows (null activity), both worn; the camp actors show the titles; profiles 11 and 9 titles; 0 mismatches. |

## Patch 1.8 M30 applied — 2026-11-08

Avi explicitly approved M30 with `--skip-vault` after the quiet-window and exact dry-run checks. The linked `claude` checkout was clean and detached at gate candidate `7804b1eeb3f91561cc98ba5d2a9f4190c944f1f8`. That candidate passed all 12 steps, including 2,578 unit tests, 633 DB tests and both native Chrome shard inventories. Release evidence is in parent `logs/p18-m30-production-20261108/`.

- Before the push, the production ref matched the linked project, `release` matched `8828d0a`, and the complete history matched M01–M29. The M29 catalog and access digests matched the documented baseline. The structured dry run listed only `20261107212314_patch_1_8.sql`, with no roles or seeds to apply.
- The first immediate guard stopped at a migration history read with SQLSTATE `XX000`, before any push. The repeated checks passed. The 10:40 UTC slot was fully published, both cron jobs were active, and the read showed no open boundary, failed attempts in the last 24 hours, overdue/operator jobs, alerts or other transactions older than five seconds. The migration push ran once, from 11:00:46 to 11:00:49 UTC, using the sealed LF file (SHA-256 `48f936823b62ab7cf465cd88dc152b11b3b5f93efdb3aebd0a607f1812a10c3f`).
- Readback matched all 30 versions. The hosted fingerprint has 1,480 rows, with three live seed rows checked by shape and counted separately from the digest. The access audit matched all 676 expected rows with zero findings. Expected digests derive from the pinned local M29-to-M30 change applied to the previously verified hosted M29 catalog. Readback confirmed v2, a current and healthy scheduler, 37 title rules, 630 bot routines, zero registered bots and zero dungeon runs or public dungeon fights.
- Before the worker deployment, production had active `game-worker` v3 and `game-command` v7. The live client and patch record were 1.7.1.

## Patch 1.8 worker deployed — 2026-11-08

Avi separately approved the `game-worker` deployment from gate candidate `7804b1eeb3f91561cc98ba5d2a9f4190c944f1f8`. The bundle used cached Docker Edge Runtime v1.77.4 with `--network-id none`. Deployment completed at 11:14:14 UTC. Evidence is in parent `logs/p18-m30-production-20261108/`.

- Metadata confirmed active worker v4 replacing v3 and active command v7 with its baseline timestamp. Both worker OPTIONS and POST probes returned `401 unauthenticated`.
- Production readback showed M30, active rules v2 and a current scheduler with both cron jobs active. There were zero alerts, open boundaries, overdue jobs, operator jobs or failed attempts in the last 24 hours. The first two coordinator ticks after deployment succeeded.
- At this checkpoint, the live client and patch record were 1.7.1.

## Patch 1.8 command deployed — 2026-11-08

Avi separately approved the `game-command` deployment from gate candidate `7804b1eeb3f91561cc98ba5d2a9f4190c944f1f8`. The bundle used cached Docker Edge Runtime v1.77.4 with `--network-id none`. Deployment completed at 11:40:07 UTC. Evidence is in parent `logs/p18-m30-production-20261108/` under `command-*` and `functions-after-command.json`.

- Metadata confirmed active command v8 replacing v7 and active worker v4 with its prior timestamp.
- The canonical site OPTIONS probe returned 204 with the exact allowed origin and a 7,200-second max age. The foreign OPTIONS probe returned 403 with no origin grant. The unauthenticated POST returned `401 unauthenticated`.
- Production readback showed M30, active rules v2 and a current scheduler with both cron jobs active. There were zero alerts, open boundaries, overdue jobs, operator jobs or failed attempts in the last 24 hours.
- The client preflight confirmed that production `release` at `8828d0a3863b6319ff32081ffbcc820227828762` is an ancestor of the exact candidate. It retained the successful Pages UUID `38a60f91-38e8-4fef-9eb5-a2ce252f4a77` and the canonical HTML digests and 17 Next asset paths for each of `/` and `/game/`. The production-origin build and six-route static scan passed in native Windows execution, with 112 assets scanned. The initial managed build stopped on `EPERM` when Next created a generated expedition directory. Neither build modified tracked files.
- At this checkpoint, the live client and patch record were 1.7.1.

## Patch 1.8 client deployed — 2026-11-08

Avi separately approved the client fast-forward. Production `release` moved from `8828d0a3863b6319ff32081ffbcc820227828762` to exact gate candidate `7804b1eeb3f91561cc98ba5d2a9f4190c944f1f8`, verified at 13:52:09 UTC. Evidence is in parent `logs/p18-m30-production-20261108/`.

- The exact-SHA Pages check `128751206386` succeeded for deployment `62eb6655-ae04-4289-89e2-8bcb78fa342e`. Success was first observed at 13:55:15 UTC. The canonical site and `https://62eb6655.cloudiator-arena.pages.dev` matched byte for byte on HTML and 23 distinct Next assets across `/`, `/game/` and `/dungeon/`. Both `/` and `/game/` had changed HTML and Next asset paths compared with the pre-push baseline. See `client-push-result.json`, `client-pages-first-success.json` and `client-content-proof.json`.
- Read-only production checks confirmed M30, active rules v2 and published slot 373780 with both cron jobs active. Open boundaries, overdue jobs, operator jobs, alerts and failed attempts in the last 24 hours were all zero. The patch record is 1.7.1. See `client-after-health.json`.
- All 10 anonymous deployed checks passed in 58.6 seconds. The 26 base probes and eight M30 private probes were denied as expected. Both M30 public fight counts returned 200 and zero rows. The [exact-SHA GitHub release run](https://github.com/Avitoohband/Cloudiator/actions/runs/42486998287) passed, verified at 14:09:40 UTC. The default GitHub workflow omits the development browser step; the native gate of record ran all 12 steps. See `client-deployed-checks.log` and `client-check-status.json`.

## Patch 1.8 bot registration preflight — 2026-11-08

- Aggregate production preflight found one conflicting gladiator display name, zero conflicts with reserved Auth identities and zero registered bots. An exact comparison against the unique normalized name confirmed that the planned Ash label is the only one occupied. No player records were returned. No registration was attempted; Avi was asked whether to prepare a forward migration for a different bot label. See `bot-registration-production-preflight.json` and `bot-label-availability.json` in the same evidence directory.
- A separate aggregate check found Cinder, Ember and Flint available at 14:06 UTC. Cinder was recommended; no label change was made. The current client and Edge functions use persisted participant names. If Avi approves a new label, the catalog needs a forward migration and the roster shot in the unpublished trailer needs to be updated before release. See `bot-label-alternatives.json`.
- The proposed linked SQL fallback passed rehearsal on local M30 with rules v1. It registered five benched bots and exactly 22 bound items, produced the same counts on repeat and returned both counts to zero after rollback. See `bot-registration-local-proof.json`. Bot registration, bot activation, the patch note and the patch record require separate production approvals.

## Patch 1.8 Cinder correction verified locally — 2026-11-08

Avi chose Cinder. The reviewed forward M31 migration changes one catalog value and retains the `ash` key.
The full 12-step release gate passed on `5905f93`; the exact local regression and registration rehearsal passed.
The post-gate catalog matched the replay. The hosted read-only M30 catalog and ACL matched their baseline, with
zero bots, zero reserved Auth identities and no Cinder collision. M31 is ready for its separate production go.
The client, game functions and in-game patch record are at the prior release checkpoint. [Migration evidence](migrations.md#patch-18-rollout-correction-m31-cinder).

## Patch 1.8 Cinder correction applied — 2026-11-08

Avi separately approved M31 with `--skip-vault` after the native gate passed. The fresh quiet-window and
structured dry run checks passed, and the one production push listed only
`20261108141935_patch_1_8_bot_label.sql` with empty seed and role lists. At 15:37:52 UTC, readback confirmed
31 migrations, the expected 1,480-row catalog fingerprint and unchanged 676-row access audit, 37 title rules,
630 routine cells, zero registered bots, and a healthy scheduler at published slot 373781. All five planned
labels and reserved identities were available. The in-game record still displays 1.7.1. Next is the separately
approved registration of Tullia, Grit, Cinder, Rufus and Pip, all benched. [Migration evidence](migrations.md#patch-18-rollout-correction-m31-cinder).

The exact linked registration statement and aggregate readback were reviewed separately. The local M31 v2
rehearsal registered five benched actors with 22 bound items, validated the same state on retry, and rolled
back to its original empty roster. The direct registrar needs a reachable direct database host; the reviewed
linked transaction uses the same identities and registrar function. See `bot-registration-local-v2-proof.json`.

## Patch 1.8 Ludus Nimbus registered — 2026-11-08

Avi approved registration alone. After slot 373782 published, fresh M31/v2 health, target, catalog, name and
Auth checks passed. The linked operator ran the reviewed single transaction once at 16:02:22 UTC. The
16:02:46 UTC aggregate readback found all five members, five off-duty camp actors and five off-duty public
profiles. It confirmed five banned system identities with no login methods, 22 bound equipped starter items,
five zero-balance wallets and zero wallet ledger rows, Founder titles, ranked ratings or tournament entries.
Active bots were zero. The scheduler reported no alerts, failures or open boundaries.

The separate activation statement was independently reviewed and rehearsed locally under v2. It activated all
five in one transaction, preserved the current off-duty projections, and rolled back to the original state.
Its SHA-256 is `827bef91915f9665020545e7dee71881711647c5bacfb299201f8945ac7ccf47`. The activation statement
rechecks the production quiet window and frozen slot under locks. It requires its own go before execution.
Evidence is in parent `logs/p18-m31-20261108/`, including `register-readback-summary.json` and
`bot-activation-local-proof.json`.

## Patch 1.8 Ludus Nimbus activated — 2026-11-08

Avi approved activation alone in the 18:20–18:59 Israel window and confirmed it could continue during his
break. Fresh M31/v2 health, frozen-slot and five-member roster checks passed. The sealed linked transaction
activated all five together. Aggregate readback at 16:20:45 UTC confirmed five active registry rows,
five safe identities, 22 starter items, no ranked or tournament effects and a healthy scheduler. The five
camp actors and profiles retained their off-duty display for the already-published slot 373782.

The first eligible dungeon boundary is slot 373783 at 17:20 UTC (19:20 Israel time). The 45-human cap,
dungeon eligibility and demand determine assignments. The in-game patch record showed 1.7.1 at this checkpoint.
The trailer still needs its
00:40.000–00:41.867 roster shot refreshed for Cinder. Readback and the exact draft are in parent
`logs/p18-m31-20261108/`.

## Patch 1.8 notification published — 2026-11-08

Avi approved the exact “Dungeons: team up in the afternoon” notification. The guarded linked publication
verified the live release ref, five active bots, the quiet window and absence of the note. The local
rollback rehearsal verified exact content and duplicate prevention. Production readback verified one
visible message with the exact title, preview, nine body blocks and null action. It is message 11,
published at 16:29:29.644 UTC. Evidence and payload hashes are in parent `logs/p18-m31-20261108/`.
The linked patch record requires separate approval.

## Patch 1.8 history record published — 2026-11-08

Avi separately approved the exact history record “Party dungeons and Ludus Nimbus” and its link to
notification 11. The local rollback rehearsal proved the ordered feature list, the public 1.8
revision and the visible note link under the anonymous read role. In production, the guarded write
verified the live client, the quiet window and exact note 11. Readback found one 1.8 record,
seven exact features in order, and one link to the visible message. The public revision reports
1.8. The recorded release time is 16:37:31.865 UTC. Evidence is in parent `logs/p18-m31-20261108/`.

The existing Messages and Patch History views use that link for the version badge and the note button.
Closing and reopening an already open panel fetches the new link.

## Patch 1.8.1 client deployed — 2026-11-11

- The November 9 native gate stopped during a Windows shutdown. The unchanged November 10 retry passed 12/12 for `f1be5c93a017c1593727a0cc5a8290c78b3b788c`, with 2,578 unit tests, 634 database tests and all 1,400 case identities accounted for in each browser phase. The Edge start time stayed stable through the database tests.
- Following Avi's client approval, pause after testing and request to continue, `release` advanced from `7804b1e` to `f1be5c9`. Git readback confirmed the exact SHA at 07:03:35 UTC. The new Pages UUID `b7626f26-ead1-4968-a771-b091480837bd` passed. The canonical site matched its HTML and 23 distinct Next assets for `/`, `/game/` and `/dungeon/`. The `/game/` assets changed from baseline and contain the new Attack speed hint and 1.8.1 client version.
- Seven read-only public smoke checks passed in 34.8 seconds. The direct installed Node launcher retained the intended filter after the Windows command wrapper split it on the first attempt. The exact GitHub release run `42976735480` was still in progress when Pages passed.
- The 1.8.1 history statement was generated from the finalized changelog for separate approval. It uses one feature and no message link. Its SHA-256 is `038011087e539c25635323d291743370ca91f00367f6ad384fef621dd2e536c4`. Evidence is in parent `logs/profile-stat-help-20261109/`.
- Avi separately approved publication. The linked owner operation verified the project, deployed client SHA and prior history state, then recorded the entry once at 07:12:56.009 UTC. Readback confirmed one 1.8.1 row titled “Clearer gladiator stats,” its exact feature, a null message link, the 1.8 link to message 11 and public revision 1.8.1. See `patch-history-preflight.json`, `patch-history-tool-hashes.json` and `patch-history-readback.json` in the same evidence directory.

## Hotfix: stuck Deep settlement — 2026-12-04

- Symptom: from 3 Dec 22:40 UTC every player command answered "The world is processing the latest results" (a player's report,
  4 Dec). Health: `boundary-behind`, `boundary-waiting` (`waitReason: operator`) and `operator-jobs`: settlement
  `e91aaf4b-13de-4e25-88c2-40f7ef1a7c81` (slot 374236, rules v4) failed three times with `execution-failed`. No lock waits.
- Cause, from read-only reads and a local replay of the worker's own input: the job settled the first Deep trip on live. The
  worker's grant planner succeeded, but `private.pve30_grant_valid` returned false because `private.pve30_item_matches`
  rejected the drop `stormglass-shield:25:uncommon`: the worker's catalog gave armor 9.77 (float `Math.round` of 8.5 x 1.15
  = 9.775), SQL expects 9.78 (`numeric round`). `settle_expedition` raised, the RPC error became `execution-failed`. Only
  `windbreak-coat:25:uncommon` (14.37 against 14.38) has the same defect. That trip was the only plan dropping either item, and
  no bag held one.
- Fix `c0ff3930` on `claude/hotfix-2.0.1-deep` from `release` `7f52bb81`: exact decimal rarity scaling in `catalog-v2.ts`.
  A before/after dump of the whole v2 catalog differs only in those two armor values. A domain test and a DB test (all 126
  PvE drops through the worker's grant planner into `pve30_item_matches`) failed on the two items before the fix and passed
  after it. Full vitest 4,563 passed, typecheck passed, `tests/db/pve30.test.ts` 48/48.
- Avi made a new scoped access token (90 days; projects cloudiator and cloudiator-staging; Edge Functions, function secrets,
  Database and Migrations read and write; project settings, advisors, logs, database config and pooling read only) and
  saved it himself in the vault. Before deploying, the live sources were compared: game-command v14 came from `644eaf9`,
  whose functions equal the release's; game-worker v8's folder differed from the hotfix tree only by 2.0.1's QEL title and
  the fix.
- On Avi's go, CLI 2.120.0 deployed from the hotfix worktree: game-worker v8 -> v9 (13:34:25 UTC), game-command v14 -> v15
  (13:34:35 UTC). `select private.resume_operator_job('e91aaf4b-…')` answered `{"ok":true}` at 13:34:55 UTC; attempt 4
  completed, the shield is in the bag with armor 9.78, and operator jobs are 0.
- Catch-up: slot 374237 published at about 13:43 UTC. Each expedition's reveal steps clear one per tick, so each behind slot
  takes several minutes; 10 slots remained then. Evidence: parent `logs/hotfix-20261204-deep/`.
- Cleared: published caught up with the current slot 374249 at 15:33 UTC; every gladiator (27) was processed to it, so
  commands and the daily reward work again. Health showed no alerts at 15:36:07 UTC (`health-final.json`; the watch log is
  `health-watch.txt`). No attempt failed during the catch-up. The hotfix push to `release` (`ecb44b6a`) served Pages
  deployment `d428b6d4` (check: success; the canonical `/game/` asset list equals that deployment's). Its release gate failed
  only the 3 known desktop Game Info timeouts on the GPU-less runner (fix `51f561ce`, not in `release` yet); `test:db` passed
  1,096 there.

## Patch 2.0.2 released — 2026-12-05

Each production step on Avi's go in the release form. Scripts, outputs and audits: parent `logs/p202-release-20261205/` (its
`README.md` and `go-times.txt`); build ledger, gate logs and the rulings list: parent `logs/p202-sdd-20261205/`.

- **Gate.** `npm run verify` on `075eccf4` (private config, ports 3500, fake Edge env): 11 of 12 stages passed; the database stage
  passed 1,132 and failed `payments-edge.test.ts` in `beforeAll` with `ECONNREFUSED 127.0.0.1:54399` (the fake PayPal fixture was
  not running). Serialized rerun with the fixture: 23/23 (Edge StartedAt unchanged). `claude/2.0` then merged `release`
  (`1c3e1d1e`, tree identical: the hotfix commits were already cherry-picked) and repointed the M51 evidence (`6a4bc499`,
  docs only; `npm test` 4,632/4,632).
- **Access.** `supabase link` was refused: the CLI's stored login answered "Invalid access token", and the scoped vault token
  (4 Dec) lacks `api_gateway_keys_read`. Migrations therefore used `db push` / `migration list` with `--db-url` (vault
  database password, in-process, scrubbed from outputs); the Edge deploy used the scoped vault token, as the hotfix did.
- **Migrations** (13:41–13:47 UTC, slot 374266 at 21–27 min, no open boundary), each a structured dry run listing exactly that
  file with no seeds or roles, a `--skip-vault` push, linked history with none pending, and a hosted access audit against a
  local migration-only replay (`audit-ref/`): M48, M49, M50 and M51 each **AUDIT MATCH** (36 platform-default rows only,
  0 findings). Read-backs: Winter pass 5 then 7 rewards while a draft; 3 Christmas skin products, `christmas-2026` a paused
  draft with 3 offers; `place_daily_units` EXECUTE for `service_role` (and the owner); `valid_game_info_document` at 40,000.
- **Edge** (13:48 UTC, from an LF blob export of `6a4bc499`): game-command v16, game-info v6, season-pass v4, crossovers v4,
  payment-checkout/webhook/reconcile v4; game-worker "No change found" (stays v9, the hotfix build). Probes: site preflight
  204 with the site origin and max-age 7200, foreign origin 403, worker without the secret 401.
- **Client.** `release` fast-forwarded `ecb44b6a..6a4bc499` (includes `51f561ce`). Cloudflare Pages success at 14:18:44 UTC,
  fresh deployment `dc5a9985` (before `d428b6d4`); canonical `/` and `/game/` and the 24 asset paths equal the deployment's,
  12 paths new against 2.0.1. Deployed checks: 10 automatic passed; the 3 attested ones need Avi's hosted rows, as in 2.0.1.
  GitHub `release-gate` on `6a4bc499`: **success** (run 47529544697), the first green release gate since `51f561ce`.
- **Christmas skins** (`christmas-2026`): staged with `date_trunc('minute', now()) + 6 minutes` (the runbook's bare
  `now() + 5 minutes` failed `cosmetic_events_window_check` in a rolled-back local run; payments.md now rounds), published
  (announcement message 15), checkout unpaused; on sale 14:41:00 UTC to 2027-01-01 00:00 UTC. Read back at 14:41:31 UTC:
  phase `active`, checkout open, 3 offers at $2.99.
- **Winter pass** published: starts 2026-12-06 00:00 UTC, sale ends 2027-01-01, ends 2027-01-03, claims end 2027-01-10;
  7 rewards.
- **Game Info.** Wiki v16 (stages a, b and c of `wiki-2.0.2-pending.md`: 25 topics, 24,815 bytes) and Future Updates v6
  (20 entries, 5,212 bytes), both checked first by the local `valid_game_info_document`. The repo drafts now equal them.
- **Patch history.** `record_patch('2.0.2', …)` with the changelog's 15 lines word for word and patch note message 16.

## Schedule switch and potions in one slot deployed — 2026-12-06

Avi's go (2026-12-06 form): "Both when ready". Candidate `0a0c53a7` (claude/2.0: potion stack 999 + SQL60/M52 `011349aa`, schedule
switch `21424cbf`/`f47b14ca`). Evidence: parent `logs/p203-release-20261206/` (go-times.txt, gate.log, audit, deploy and Pages files).

- **Gate:** `npm run verify` on `0a0c53a7` with the fake payment env: PASSED 12/12 (db 1,158 passed, Edge container unchanged).
- **Pre-check 11:06:53 UTC:** slot 374282, 26 min in, published, open boundaries 0, long transactions 0, 10 split potion groups.
- **Edge 11:07:01-11:07:16 UTC** (exit 0, export `edge-0a0c53a7`, 85 LF blobs): game-command and game-worker deployed; the other six
  "No change found". Edge first, then M52 at once (the old Edge would refuse a merged stack over 10).
- **M52 11:07:18-11:07:23 UTC** (`20261206090558_potion_stack.sql`, push-one: dry run exactly that file, seeds 0, roles 0; history 52,
  none pending): AUDIT M52 MATCH (1,174 hosted vs 1,210 local, 36 platform-default, 0 findings). Read-back: guard allows 999, split
  potion groups 0, biggest potion stack 53, open boundaries 0.
- **Client 11:07:58 UTC:** release `7afb14ea..0a0c53a7`. Pages deployment `38f6e772-3a02-4433-85ee-685315fc2fe9` success; canonical
  `/` and `/game/` asset paths (24) equal the deployment's; 3 new paths vs the baseline, whose JS holds "Use rotation" and
  "Use Regular schedule".
- **Not done:** the Wiki/Future Updates drafts (schedule text rewritten, potions still "up to 10" in the Wiki) are not published.

## Codes for any shop item and the Winter pass extended (M53) — 2026-12-08

Avi's go (2026-12-08 form): "Go, all four in order (Recommended)": client, M53, the Winter pass dates, the Wiki. Candidate
`a4a7fc24` (claude/2.0: SQL61 `6b1eb585`, client `48f4577c`, M53 `d1e49261`, docs). Evidence: parent
`logs/p204-m53-20261208/` (generation, replays, gate) and `logs/p204-release-20261208/` (go-times.txt, push, audit, Pages).

- **Gate** on `a4a7fc24` (`npm run verify`, fake payment env): PASSED 12/12, unit 4,658, db 1,163.
- **Client 13:09:26 UTC:** release `c0c98535..a4a7fc24` (fast-forward). Pages deployment `3c6d3db5` live at 13:12:10 UTC;
  canonical `/` and `/game/` asset paths equal the deployment's.
- **M53 13:13:05-13:13:07 UTC** (`20261208113219_codes_any_item.sql`, push-one: dry run exactly that file, no seeds or
  roles): AUDIT M53 MATCH (1,174 hosted vs 1,210 local, 36 platform-default, 0 findings). Read-back: last migration
  20261208113219, legacy coupon check gone, 92-day pass allowed, the pass guard allows an extension, long transactions 0.
- **Winter pass 13:13:42 UTC** (`p204-pass-extend`, one published row, start 6 Dec unchanged): sale ends 2027-01-02,
  pass ends 2027-02-01, claims end 2027-02-08 (00:00 UTC each, so sold until 1 January, runs until 31 January).
- **Regression and hotfix.** After the extension the client refused the pass for every player: it read at most 28 days
  left or claimed, and the pass now had 55 left. Every test pass ran exactly 28 days, so the gate could not see it.
  Fix `97d0a6ed` (at most 92, SQL61's longest pass): the new case failed first and passed after; unit 4,659, typecheck
  clean, supporter-shop and season-pass browser specs 50 passed. Avi's go "Deploy the fix now" at 13:24:34 UTC; Pages
  deployment `4cb70ef9` live at 13:27:50 UTC, canonical paths equal. In game: "Ends 1 February 2027", "3 of 57 days".
  The pass was unreadable for about 14 minutes.
- **Wiki, published by 13:32 UTC** (in-game editor, signed in as the owner): before editing, the server draft matched the repo draft
  apart from whitespace and the four planned edits. Season pass (sale and run dates, "While a pass runs") and Supporter
  shop (a code can hold any shop item) saved, published and read back after a reload. Future Updates not published.
- **Not done:** Indigo's Winter pass code is Avi's to issue in his own terminal (`issue-indigo-code.ps1`).

## Game Info published — 2026-12-08

Avi's go: "Publish both now (Recommended)". The Game Info MCP credential is not in this environment, so Claude used the in-game editor in the in-app browser, signed in by Avi as the owner (about 10:45-10:57 UTC).

- **Before editing:** the saved server drafts of both tabs matched the published text of `ccb19907` (25 Wiki topics, 20 Future Updates), apart from whitespace, so no unpublished edit went out with this one.
- **Wiki:** three topics changed, as in `fda4f61c`: Your daily schedule (the In use switch, `f47b14ca`), Potions (one bag slot, up to 999) and Shops and Marketplace (one Quantity and Max for Sell or salvage). Saved, then published.
- **Future Updates:** 14 plans added, More pets and Filters for Messages and Notifications updated, and "Same every day or a 3-day rotation" removed because it is live. Before saving, all 33 entries in the editor matched the repo draft (title, text, patch). Saved, then published.
- **Readback after reload:** Wiki 25 topics with the three new texts; Future Updates 33 plans, the removed plan gone, More pets names the cloud calf.
- **Differs from the repo draft:** the editor gives new entries generated ids and adds them at the end, so production lists the 14 new plans last. Their text matches the repo.

## Sell or salvage several, Showoff fix and two focus fixes deployed — 2026-12-08

Avi's go (2026-12-07 form): "Release after the gate (Recommended)". Client only, no database or Edge change. Candidate
`c0c98535` (claude/2.0): one Sell or salvage box with a shared Quantity and Max (`e08b3c8c`, `5ef8bfc8`), the level-30
Showoff card's worn gear (`4b55a763`), and two fixes the gate found. Evidence: parent `logs/salvage-many-20261207/`.

- **Gate runs.** Run 1: infrastructure (Docker down). Run 2 on `5876907d`: 11/12, mobile `release.spec.ts` "dismissed by
  keyboard (Enter on Not now)": the creation dialog dismissed itself on the native close event, which arrives after
  close(), so an offer pressed in between was undone (isolated 20/20 failing). Fixed `ae313106` (dismissal in close());
  new case failed first on both projects; 13 creation specs 416 passed. Run 3 on `668a2069`: 11/12, `raids.spec.ts`
  Cancel raid focus on both projects: the focus check's frame could come before React drew the list (isolated 1 of 6).
  Fixed `c0c98535` (check from an effect after the outcome is drawn); new case failed 1 of 4 first, 40/40 after; raid
  and schedule specs 70 passed. Run 4 on `c0c98535`: PASSED 12/12 (db 1,158 passed; one db run discarded and rerun
  because the Edge container was recreated, as the gate guide requires).
- **Client 08:12:40 UTC:** release `0a0c53a7..c0c98535` (fast-forward). Pages deployment
  `f47e6e86-6616-411c-be97-970c7ddcaa6d` success at 08:14:57 UTC; canonical `/` and `/game/` asset paths (24) equal the
  deployment's; 3 new paths vs the baseline, one of whose JS holds "Sell or salvage" and "Raid cancelled".
- **Release-branch CI:** the `release-gate` run on `c0c98535` (run 48017444477) completed with success.
- **Not done:** the Wiki and Future Updates drafts are not published.

## 2.0.2 film fixes deployed — 2026-12-05

Four client bugs seen while filming the 2.0.2 patch film, fixed in `7afb14ea` and pushed to `release` on Avi's go
("Push now") at 22:00 UTC: the Save Prince Tavin bar for players who finished the quest, the dark Add friend hover on
gladiator cards, the menu rail left out by Open the Season pass, and the Christmas deer's Pets card with no owned state.
No database or Edge change.

- **Tests.** Each fix with a browser test watched failing first. Affected browser specs 444 passed / 50 skipped (desktop
  and mobile); unit 4,638/4,638; typecheck clean; an independent read-only review found no Critical or Important issue
  (one deferred minor: a failed camp raid read hides the quest bar until the next slot).
- **Gate** on `7afb14ea` (`verify.mjs`, private config): 11 of 12 stages passed (browser 2,666 dev cases, production 54,
  builds, static, typecheck, unit, diff). The database stage had 1,131 passed and 1 failed: `restore-hosted.test.ts`
  compares the local migration history (47 rows, to M47) with the 51 migration files; M48-M51 were applied to the local
  schema from source, not through history. Environment, not the change; a clean local reset is pending. The 23
  payment Edge cases were skipped because the run did not select the fake payment env; no payment code changed.
  Edge container unchanged during the run.
- **Pages.** Fresh deployment `d26fbe30-7517-448d-b85d-1f10c598062a` for `7afb14ea`, check success at 22:03:57 UTC. The
  canonical `/` and `/game/` HTML and the 24 `/_next/static` paths equal the deployment's; against the pre-push baseline
  two paths changed (one script chunk, one stylesheet), and both contain the fixes. The earlier docs-only push
  (`e112674c`) never deployed: its Pages build stayed "Building" during Cloudflare's Pages incident, and the live site
  stayed byte-identical to `6a4bc499` until this deployment.

## Owner Codes tab (M54) and the ad links (M55) released — 2026-12-09

Avi's go (2026-12-09 form): "Release all 4 now (Recommended)": M54, M55, the game-info Edge function, the client.
Candidate `a4ada2fe` (claude/2.0: Codes tab and M54, ad links `1fd79353` with M55, focus fix `d62f058b`, docs). Evidence:
parent `logs/p205-codes-tab-20261208/`, `logs/p205-m55-20261209/` (generation, replay, gates) and
`logs/p205-release-20261209/` (go-times.txt, pushes, audits, Edge, Pages).

- **Gate** on `d62f058b` (`npm run verify`, fake payment env): 11 of 12 stages passed (unit 4,677, db 1,178 with the
  Edge container unchanged, production 54). Browser 2,725 passed and 1 failed: `viewer.spec.ts:194` mobile with
  `net::ERR_NO_BUFFER_SPACE`, a host fault; it passed 5/5 alone (`viewer-rerun.log`). The first gate on `1fd79353` had
  found a real Codes tab race (Keep could lose focus when an earlier update's effects were still due); `d62f058b` fixed
  it with a test that failed 6/6 first and passed 10/10 after. The candidate adds only docs on top of `d62f058b`.
- **M54 12:37:35-12:37:38 UTC** (`20261208201504_owner_codes.sql`, push-one: dry run exactly that file, no seeds or
  roles): AUDIT M54 MATCH (1,178 hosted vs 1,214 local, 36 platform-default, 0 findings).
- **M55 12:37:50-12:37:52 UTC** (`20261209100203_ad_links.sql`): AUDIT M55 MATCH (same counts). Read-back: last
  migration 20261209100203, the owner codes function and `created_by` column present, the backend may create codes,
  both ad codes registered and active (11 codes), long transactions 0.
- **Edge 12:38:06-12:38:11 UTC:** game-info v6 to v7 (12:38:13); the other seven functions unchanged.
- **Client 12:38:32 UTC:** release `97d0a6ed..a4ada2fe` (fast-forward). Pages deployment `3cd6967d` live at 12:40:47 UTC;
  canonical `/` and `/game/` HTML and asset paths equal the deployment's and differ from the pre-push baseline.
  `/game/p/yt-ad-01/` and `/game/p/google-search-01/` answer 200 (404 before). `release-gate` CI on `a4ada2fe`: success
  (run 48303726005).
- **After release:** the Google Search ad was published by Avi at about 13:05 UTC and links to
  `/game/p/google-search-01/`; the YouTube ad (`yt-ad-01`) is still to be set up by Avi.

## The welcome gift (M56, patch 2.0.3) released — 2026-12-09

Avi's go (2026-12-09 form): "Go, all three at 22:25 (Recommended)": M56, the game-command Edge function, the client, at
20:25 UTC, after Wednesday's 17:20-20:00 UTC tournament hours (M56 record, Release). Candidate `41e3aea3` (claude/2.0: the
welcome gift plan `27bb237`, final review fixes `41a839e8`, the item grid scroll fix `cb39b497`, docs). Evidence: parent
`logs/p205-m56-20261209/` (generation, replay, gates, RULINGS.md, ledger) and `logs/p205-gift-release-20261209/`
(go-times.txt, push, audits, Edge, Pages).

- **Gate** on `41e3aea3` (`npm run verify`, fake payment env, 4 browser shards): 12 of 12 stages passed (db 1,194 with the
  Edge container unchanged, browser and production 2,902 of 2,902 case identities). The first gate on `27bb237` was cut off
  by a host restart in stage 8.
- **Before the push 20:25:36 UTC:** last migration 20261209100203, no gift table, view or function, the two new ad codes
  absent, 11 codes, long transactions 0.
- **M56 20:25:44-20:25:46 UTC** (`20261209151038_welcome_gift.sql`, push-one: dry run exactly that file, no seeds or roles):
  AUDIT M56 MATCH (1,184 hosted vs 1,220 local, 36 platform-default as for M55, 0 findings). The local M55-to-M56 audit delta
  was exactly the record's five grants and the `owner_read` policy. Read-back: last migration 20261209151038, table, view and
  function present, `meta-ad-01` and `google-games-01` registered and active (13 codes), long transactions 0.
- **Edge 20:26:02-20:26:08 UTC:** game-command v17 to v18 (20:26:07); the other seven functions unchanged.
- **Client 20:26:16 UTC:** release `a4ada2fe..41e3aea3` (fast-forward). Pages deployment `394adc0e` live at 20:28:56 UTC;
  canonical `/` and `/game/` HTML and asset paths equal the deployment's and differ from the pre-push baseline; the live
  bundle carries the Welcome gift card. `/game/p/meta-ad-01/` and `/game/p/google-games-01/` answer 200 (404 before).
  `release-gate` CI on `41e3aea3`: success (run 48397658498, 20:55 UTC).
- **Patch 2.0.3 recorded 2026-12-10 06:04 UTC** (Avi: "send it, but make sure those messages are brief. the youtube video
  of the patch should conclude it"): one transaction posted patch note message 17 ("Patch 2.0.3: a welcome gift", two short
  paragraphs) and recorded 2.0.3 in Patch history with the changelog's two lines (longest 204 characters). The changelog's
  2.0.3 section stays in progress: the rest of 2.0.3 joins it, and the patch video concludes it.
- **Game Info published 2026-12-10** (Avi: "Publish both now", after reviewing the list): from the live documents (Wiki v20,
  Future Updates v8), not the repo drafts, which held stray carriage returns in four Wiki topics. Wiki v22 (25 topics, 25,670
  bytes) adds the welcome gift to Start in camp; Future Updates v10 (36 plans, 10,850 bytes) adds One place for your potions,
  account-bound gear in Marketplace › Sell, Sort up or down and Easier parties, gives More pets the tiny dinosaur, and drops
  Drink stamina potions automatically (now in the Potions place); the welcome gift is not listed. The repo drafts now equal
  the published documents; `game-info.spec.ts` 52 passed.
- **Not yet done:** the Meta and Google games ads.

## Codes for any item, Cosmetics, sort and the Aerie fix (M57, patch 2.0.3) released — 2026-12-10

Avi's go (2026-12-10 form): "Go at 19:45 Israel (Recommended)": M57, then the client, at 17:45 UTC, 20-60 minutes after the
17:20 UTC slot cutoff (Thursday, no tournament). No Edge function changed since `41e3aea3`. Candidate `b3259e4a` (claude/2.0:
Wear and Cosmetics small points `27ae1d7f`, SQL65 `7c3e8a2e`, M57 `1b028e98`, the Codes picker `ef6fe601`..`b3259e4a`).
Evidence: parent `logs/p205-m57-20261210/` (generation, replay, locks), `logs/codes-picker-20261210/` (ledger, review) and
`logs/p205-codes-release-20261210/` (go-times.txt, push, audits, Pages; the release helpers copied from the M56 release with
hashes in copied-from.txt and adapted-hashes.txt).

- **Gate** on `b3259e4a` (`npm run verify`, fake payment env, 4 browser shards): 12 of 12 stages passed (db 1,198 with the
  Edge container unchanged, browser and production 2,936 of 2,936 case identities).
- **Local references:** the M56 and M57 migration-only audits are equal (1,220 rows each); M57 changes no grant.
- **Push folder:** 57 migrations from git blobs of the candidate, only M57 new against the M56 folder, no CRLF file. The
  helper's CRLF check had counted newlines since an earlier copy (it reported 57); it now uses `tr -cd '\r'`, tested on a CR
  file.
- **Before the push 17:44:59 UTC:** last migration 20261209151038, the coupons key on `paid_catalog`, the entitlements check
  without coded rewards, `owner_codes` and `redeem_coupon` without the season rewards, long transactions 0.
- **M57 17:45:06-17:45:09 UTC** (`20261210122330_codes_season_rewards.sql`, push-one: dry run exactly that file, no seeds or
  roles; history 57, none pending): AUDIT M57 MATCH (1,184 hosted vs 1,220 local, 36 platform-default, 0 findings); the hosted
  M57 audit file equals the hosted M56 one byte for byte. Read-back 17:45:17 UTC: `coupons_sku_product_fk` on
  `private.entitlement_products`, the widened check, both functions carry the season rewards, long transactions 0.
- **Client 17:45:27 UTC:** release `41e3aea3..b3259e4a` (fast-forward). Pages deployment `38500cc8` succeeded at 17:48:51
  UTC; canonical `/` and `/game/` HTML and asset paths equal the deployment's and differ from the pre-push baseline (which
  equalled the M56 release's). The live bundle carries the Cosmetics tab and the Codes picker's text.
  `release-gate` CI on `b3259e4a`: success (run 48608043589, 18:07 UTC).
- **Game Info published 2026-12-10 20:05 UTC** (Avi: "Publish both now (Recommended)"): the live documents (Wiki v22,
  Future Updates v10) equalled the files they were published from (Future Updates in jsonb's key order), so the new documents
  were built from the repo drafts by `make-gi.mjs` with exactly the copy in `wiki-2.0.3-pending.md`. Wiki v24 (25 topics, 26,393
  bytes) adds Confirm trip to Raids and the dragon, the sort arrow to Gear and builds and Shops and Marketplace, and Wear in
  Cosmetics to Titles and profiles, Supporter shop and Season pass; the six topics' published carriage returns are unchanged.
  Future Updates v12 (36 plans, 10,883 bytes) drops Sort up or down, Wear your rewards and the Aerie Confirm sentence, and
  publishes the plans recorded on 10 December (Resting at home, the updated day-plan tiles and Aerie plans). Read-back equals
  both files; static 65 and `game-info.spec.ts` 52 passed on the drafts.
- **Not yet done:** the 2.0.3 patch video concludes the patch.

## Fairer Arena, Potions place, notices and quicker buttons (M58, M59, patch 2.0.3) released — 2026-12-16

Avi's go (12 Dec forms, moved by the 16 Dec forms): the built part of 2.0.3 in the order M58, M59, the Edge functions, the
client, then Game Info and the patch note, at 19:10 Israel (17:10 UTC), 2.5 h after the 14:40 UTC slot and 90 min before
18:40, if the gate passes. Candidate `34ee7df3` (claude/2.0: Codex's 2.0.3 design docs, Level sort rarest first `40667a57`,
gate test fixes `5de344e2` and `34ee7df3`). Evidence: parent `logs/p206-release-20261212/` (RUNBOOK.md, go-times.txt, gate
logs, push folders, audits, Edge export, Pages and Game Info files; helpers copied from the p205 releases with hashes in
copied-from.txt).

- **Gate** on `34ee7df3` (run 7, `npm run verify` with `--config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4`):
  12 of 12 stages passed (db 1,200 with the Edge container unchanged; browser and production 3,012 of 3,012 case
  identities). Runs 5 and 6 on the same candidate failed one browser case each on a Windows `net::ERR_NO_BUFFER_SPACE` host
  fault (trip-replay, scenes); both had left out `--config`, so Chrome ran without Avi's approved TcpPortRandomizationWin
  workaround that the passing p205 gate used. Run 4 (`93cb469b`) failed on Level-sort tie-order tests, fixed in `34ee7df3`.
- **Local references:** migration-only audits M57 1,220, M58 1,227, M59 1,230 rows; M59 adds only three service_role
  EXECUTE rows (`boundary_rest_and_cost`, `boundary_stamina_drink`, `set_auto_stamina_potions`).
- **M58 17:10:21-17:10:27 UTC** (`20261211122512_bug_notices.sql`) and **M59 17:10:40-17:10:43 UTC**
  (`20261211175950_potions_place.sql`), push-one each: dry run exactly that file, no seeds or roles; history 59, none pending;
  AUDIT M58 MATCH (1,191 hosted vs 1,227 local) and AUDIT M59 MATCH (1,194 vs 1,230), 36 platform-default, 0 findings.
- **Edge 17:10:58-17:11:18 UTC** from the verified LF export `edge-34ee7df3`: game-command v19, game-worker v11, game-info v8;
  the CLI found no change in season-pass, crossovers and the three payment functions (still v4).
- **Client 17:11:39 UTC:** release `b3259e4a..34ee7df3` (fast-forward). Pages deployment `23643f01` succeeded at 17:13:40
  UTC; canonical `/` and `/game/` asset paths (23) equal the deployment's and differ from the pre-push baseline.
- **Game Info 17:14:52-17:15:01 UTC:** the live Wiki v24 and Future Updates v12 equalled the p205 published files; Wiki v26
  (25 topics, 28,240 bytes) and Future Updates v14 (36 plans, 11,368 bytes) published from `make-gi.mjs` output with the copy
  in `wiki-2.0.3-pending.md`. Patch note 17:15:16 UTC: message 18, 17 features. The repo drafts now equal both documents.
- **Not yet done:** `release-gate` CI on `34ee7df3` was still running at 17:17 UTC; the 2.0.3 patch video concludes the
  patch (clips session asked 17:16 UTC).

## Gear looks, level 17 armor, weapon skins and dyes (M60, M61, patch 2.0.4 part 1) released — 2026-12-18

Avi's go (18 Dec form, "Built part first (Recommended)"): 2.0.4 releases in parts. Part 1 is the gear looks, the level 17
armor fix, and the weapon skins and dyes; the rest of 2.0.4 follows as later parts. Candidate `f109539d` (claude/2.0, exactly
what went live). Evidence: parent `logs/p206-release-204-20261218/` (RUNBOOK.md, go-times.txt, push folders, audits, Edge
export, Pages and Game Info files).

- **Gate** on `f109539d` (parent `logs/p206-skins-dyes-20261217/gate-final-*/`): 11 of 12 stages passed. One desktop case
  (`arena.spec.ts:735`, a setup precondition) failed under load and passed 3 of 3 alone; Avi accepted it.
- **M60 21:02 Israel (19:02 UTC)** (`20261217052112_level_17_armor.sql`) and **M61 21:03 Israel (19:03 UTC)**
  (`20261217165847_weapon_skins_dyes.sql`), one at a time: each dry run named only its file; history read back; hosted access
  audit matched the local reference (M60 1,195 hosted rows, M61 1,214, +19). Before M60 the armor read 12 and 4; after it 12.5
  and 4.25; M61 read back its dye stock, dye colors, `supporter_shop_v3` and 27 new catalog rows. Nobody was in an activity.
- **Edge 21:18 Israel (19:18 UTC)** from the verified export `edge-f109539d`: game-command v20, game-worker v12,
  payment-checkout, payment-webhook and payment-reconcile v5, all ACTIVE; game-info (v8), season-pass and crossovers
  unchanged.
- **Client about 23:18 Israel:** release `34ee7df3..f109539d` (fast-forward). The Cloudflare Pages check succeeded
  (deployment `0edd6af4`, commit f109539); the 27 live asset paths equal the deployment's and differ from the 23 before.
  Avi's phone check: fine.
- **Game Info about 23:25 Israel (21:28 UTC):** Wiki v28 (25 topics, 29,873 bytes) from `wiki-2.0.4-pending.md`; Future Updates
  v18 (36 entries, 11,321 bytes) with the gear looks, level 17 armor and weapon skins and dyes entries removed and the newer
  plans kept. Patch note "Gear looks, weapon skins and dyes" (2.0.4, 7 features, message 19). The repo drafts now equal both
  documents.
- **Not yet done:** the rest of 2.0.4 (camp menus remake, emotes, class change and points reset with live stats, Messages and
  Notifications filters, Season pass Wear, the potions shop keeper on phones, trophy close-up, practice dummy in level 15 to 30
  gear), then the pet coats build. The patch video concludes 2.0.4 after its last part.

## Live stats, trophy close-up, practice dummy gear and message filters (patch 2.0.4 part 2) released — 2026-12-19

Avi's go (19 Dec, about 01:10 Israel): "skip questions, do recommendations, just go for releasing next batch". Client only:
no migration and no Edge deploy (`git diff origin/release 3bd71b23 -- supabase/` empty). Candidate `3bd71b23` (claude/2.0,
exactly what went live). Evidence: parent `logs/p206-release-204p2-20261219/` (RUNBOOK.md, gate logs, Pages and Game Info files).

- **Gate:** the first run on `8b7395ff` failed (parent `gate1-failed/`): two database cases from local migration history that
  lacked M60 and M61 (a local `db reset` fixed both, 9 of 9), and 22 development browser cases, mostly phone Plan a build tests
  written for five visible attribute rows plus a real contrast and accessible-name defect in the new attribute picker. Fixed in
  `3bd71b23` and reviewed. The rerun on `3bd71b23` passed 12 of 12 (database 1,251; browser 3,118 of 3,118 case identities in
  both modes); the Edge container start time was unchanged.
- **Client about 08:19 Israel (06:19 UTC):** release `f109539d..3bd71b23` (fast-forward). The Cloudflare Pages check succeeded
  at 06:20:45 UTC (deployment `9ba689cb`, commit 3bd71b2); the 27 live asset paths equal the deployment's and differ from
  part 1's.
- **Game Info about 08:22 Israel (06:22 UTC):** live Wiki v28 and Future Updates v18 matched part 1 before the publish (Future by entry
  content; the stored key order differs). Wiki v30 (25 topics, 30,969 bytes) from `wiki-2.0.4-part-2-pending.md`; Future
  Updates v20 (35 entries, 10,717 bytes). The 2.0.4 patch record now reads "Gear looks, skins and dyes, live stats and filters"
  with 12 features, and the note "Patch 2.0.4 part 2: live stats, trophies and filters" is message 20. The repo drafts now
  equal both documents.
- **Not yet done:** part 3 (camp menus and the schedule picture cards; Codex drawing the cards' missing art), part 4 (the
  paid class change and points reset, emotes, Season pass Wear), then the pet coats build. The clips session was asked to
  make and publish the 2.0.4 patch video and the brief posts.

## Camp menus, schedule picture cards, sell or salvage many and Try other points (patch 2.0.4 part 3) released — 2026-12-21

Avi's go (21 Dec morning form, "Release now (Recommended)"): put part 3 live, publish its Wiki and Future Updates changes and
patch note, and tell the clips session for the patch video. Client only: no migration (`git diff origin/release 0dc6465a --
supabase/migrations` empty); the one `supabase/` change is a type-only line in `_shared/contracts/reads.ts`, so no Edge
deploy. Candidate `0dc6465a` (claude/2.0, exactly what went live). Evidence: parent `logs/p206-release-204p3-20261221/`
(RUNBOOK.md, Pages and Game Info files, go-times.txt) and the gate in parent `logs/p206-part3-gate-20261221/`.

- **Gate:** passed 12 of 12 on `0dc6465a` (database 1,251; browser 3,320 of 3,320 case identities in both modes); the Edge
  container start time was unchanged.
- **Client about 07:49 Israel (05:49 UTC):** release `3343fbc3..0dc6465a` (fast-forward). The Cloudflare Pages check succeeded
  at 05:52:30 UTC (deployment `e6c490c5`, commit 0dc6465); the 27 live asset paths and both pages' HTML equal the
  deployment's, and the assets differ from the fixes release's.
- **Game Info:** live Wiki v32 equalled the candidate's draft before the publish. Wiki v34 (25 topics, 32,985 bytes) from
  `wiki-2.0.4-part-3-pending.md`; Future Updates v24 (36 plans, 10,938 bytes: cleaner-menus, schedule-picture-tiles,
  sell-or-salvage-many and try-other-points removed; meadow-camp, feedback-follow-ups and class-change-and-reset keep 2.0.4).
  The 2.0.4 patch record now reads "Gear looks, skins and dyes, new menus and picture cards" with 20 features, and the note
  "Patch 2.0.4 part 3: new menus and picture cards" is message 23. The repo drafts now equal both documents.
- **Not yet done:** the Meadow camp (its own small release after its final review fixes and full gate), part 4 (feedback
  follow-ups, the paid class change and points reset, emotes, Season pass Wear), then the pet coats build. The clips session
  was told part 3 is live, for the patch video.

## Season close fix (M62, 2.0.4 hotfix) released — 2026-12-21

Avi's go (21 Dec morning, form): "Fix the freeze first (Recommended)", "Yes, replay and roll back (Recommended)" for the
read-only diagnosis, then "Yes, push when it passes (Recommended)". Database only: M62 (record in
[migrations.md](migrations.md)); no Edge deploy; the client files equal `0dc6465a`'s. Evidence: parent
`logs/p206-release-seasonfix-20261221/`.

- **Production 10:09 Israel (08:09 UTC):** M62 pushed with `--db-url --skip-vault`; the dry run named only
  `20261221075035_season_close.sql` (no seeds, no roles); linked history and the state read (`v2_platinum`, `v2_diamond` true)
  read back; hosted audit 1,214 rows, equal to M61's. Nobody was in an activity (the world was stopped).
- **Client:** release `0dc6465a..84f3f551` (fast-forward). The Cloudflare Pages check succeeded at 08:13:39 UTC; the 27 live
  asset paths equal the ones before the push.
- **Recovery:** boundary 374533 closed season 1 (6 awards) and opened season 2 under v4 at 08:11 UTC; the coordinator then
  published the missed slots in order, about one every 10 minutes (374538 at 09:02 UTC).
- **Players:** a "Known bug" notice ran during the freeze; the "Fixed" notice, an Admin message about the freeze and the
  apology gift (patch 2.0.5) follow once the world has caught up.

## The Meadow camp (patch 2.0.4) released — 2026-12-21

Avi's go (21 Dec ~07:58 form, "Yes, when it passes (Recommended)"; 21 Dec afternoon: "I want the meadow released today if
possible"): put the Meadow camp live when its full gate passes, publish its Wiki line and Future Updates change and a brief patch
note, and tell the clips session. Client only: no migration and no Edge change since the season-close fix release 84f3f551.
Candidate `b435d7d7` (claude/2.0, exactly what went live). Evidence: parent `logs/p206-release-204meadow-20261221/` (RUNBOOK.md,
Pages and Game Info files, go-times.txt) and the gate in parent `logs/p206-meadow-gate3-20261221/`.

- **Gates:** the first two Meadow gates (7465c2bc, then ced28b5c with the M62 merge) each failed one browser case in both modes,
  `arena.spec.ts` "puts a fighter still walking in on its ring spot": the test counted a fighter crossing another ring's spot
  as arrived (the Meadow forecourt sends some walk-in paths across other rings' spots). Test-only fix `b435d7d7` counts against
  the fighter's own ring spot; arena.spec.ts then passed 83 of 83 (1 skipped). The third gate passed 12 of 12 on `b435d7d7`
  (database 1,229; browser 3,340 of 3,340 case identities in both modes); the Edge container start time was unchanged.
- **Client 12:50 UTC (14:50 Israel):** release `84f3f551..b435d7d7` (fast-forward). The Cloudflare Pages check succeeded at
  12:51:46 UTC (deployment `7a8b231c`); the 27 live asset paths and both pages' HTML equal the deployment's, and the assets
  differ from the previous release's.
- **Game Info:** live Wiki v34 and Future Updates v24 equalled the drafts before the publish. Wiki v36 (25 topics, 33,130 bytes)
  from `wiki-2.0.4-meadow-pending.md`; Future Updates v26 (35 plans, 10,629 bytes: meadow-camp removed;
  feedback-follow-ups and class-change-and-reset keep 2.0.4 for part 4). The 2.0.4 patch record now reads "Gear looks, skins
  and dyes, new menus and the Meadow camp" with 20 features, and the note "Patch 2.0.4: the Meadow camp" is message 25. The
  repo drafts now equal both documents.
- **Same day, before it:** the season-close freeze fix (M62, release 84f3f551) and its catch-up finished at 11:21 UTC; the Known
  bug notice was ended, a Fixed notice posted for 24 hours and the Admin message "The frozen day is over" (message 24) sent.
- **Not yet done:** 2.0.5 (the frozen-day gift and notices copied to Messages), 2.0.6 (idle gladiators spread over the camp and
  four small fixes), part 4 (feedback follow-ups, the paid class change and points reset, emotes, Season pass Wear). The clips
  session was told Meadow is live, for the part 3 patch film.

## A gift after the frozen day (patch 2.0.5, M63) released — 2026-12-21

Avi's go (21 Dec ~20:10 form): "Go, database at 21:00 (Recommended)" and "Yes, both (Recommended)" for the patch note and the
Future Updates publish. Candidate `73c5d227` (claude/2.0.5-gifts: the gift build, its final review fixes 56ced733 and the test
fix 73c5d227). Evidence: parent `logs/p206-release-205gift-20261221/` (RUNBOOK.md, go-times.txt, audit, Pages and Game Info
files) and the gates in parent `logs/gift-20261221/gate1/` and `gate2/`.

- **Gates:** gate 1 passed 12 of 12 on `bb3fabbe` (database 1,248; browser 3,368 of 3,368 in both modes). Gate 2 on `73c5d227`
  passed 11 of 12 (browser 3,370 of 3,370 in both modes); its database stage failed one case, `restore-hosted.test.ts`, because
  the kit's `prep-audit-refs.sh` had run just before it and left the local database at M62 plus M63 applied by psql, without
  M63's history row (62 entries, not 63). Environment, not product: after `db reset --local` (63 entries) the full
  `CAPACITY_GATE=1 npm run test:db` passed 1,250 with 23 skipped; the Edge container start time was unchanged throughout.
  Lesson: run the kit's audit-reference reset after the gate, not before it.
- **Database 21:01 Israel (19:01 UTC):** M63 pushed with `--db-url --skip-vault`; record in [migrations.md](migrations.md).
  The world slot was published and no boundary was open; no transaction was running.
- **Edge 21:01:** `game-command` v21 ACTIVE; every other function unchanged (`functions-before.txt`, `functions-after.txt`).
- **Client:** release `b435d7d7..73c5d227` (fast-forward). The Cloudflare Pages check succeeded at 19:13:21 UTC, deployment
  `8eb734d0-1b64-413b-a7e7-3054e3ef0963`; the live asset paths equal the deployment's (27) and differ from the ones before (4 new).
- **Game Info:** Future Updates v28 published (38 plans, 11,723 bytes: camp spread, the first three new maps, new maps later);
  the live v26 read back equal to the kit's copy first. Wiki unchanged (v36). Patch note "Patch 2.0.5: a gift after the frozen
  day" is message 26, with 3 features; latest patch 2.0.5.

## A livelier camp, new maps and clearer party plans (patch 2.0.6) released — 2026-12-23

Avi's go by form: "Go as soon as it passes (Recommended)" (23 Dec 07:51 Israel, account 2) and again "Yes, go when it passes
(Recommended)" (09:06 Israel, account 1, after the handover). Client only: no database update, no Edge deploy, no payment
change. Candidate `29306501` (claude/2.0.6: the 23 tasks, their reviews and two test-only fixes). Evidence: parent
`logs/p206-release-206-20261223/` (RUNBOOK.md, GO.txt, go-times.txt, Pages and Game Info files) and the gates in parent
`logs/p206-gate-206-20261223/` (`failed-a7125bbb/`, `failed-a0d939c3/`, then the passing run).

- **Gates:** gate 1 on `a7125bbb` passed 11 of 12: one mobile case (`clock.spec.ts:71`) timed out because the open account menu
  covered the full-height sheet's close button; test-only fix `a0d939c3` closes the menu first. Gate 2 on `a0d939c3` passed 11
  of 12: one desktop case (`sound.spec.ts:314`) missed its last sound, because six gear changes in 0.6 s reach the engine's limit
  of four effects at a time and the fifth is dropped (proven by slowing playback: the old helper failed, the new one passed).
  Test-only fix `29306501` reads the sounds once the last has ended. Gate 3 on `29306501` passed 12 of 12: unit, typecheck,
  assets, build, static, Edge, database 1,250 passed, browser 3,748 of 3,748 in both modes; the Edge container start time
  stayed `2026-12-21T20:12:12.861126358Z`. Ruling: the four-sound limit stays, since a player cannot press that fast.
- **Client 10:20:30 Israel (08:20 UTC):** release `73c5d227..29306501` (fast-forward). The Cloudflare Pages check succeeded at
  08:23:37 UTC, deployment `6e85c917-1d48-49bb-b41e-5e14c3a7332e`; the live asset paths equal the deployment's (29) and differ
  from the ones before (17 new, 15 gone). A visitor look at the live camp: the spread crowd, the moving water, no console errors.
- **Game Info 08:24 UTC:** the live Wiki v36 and Future Updates v28 read back first (latest patch 2.0.5, one editor). Wiki v38
  published (25 topics, 34,349 bytes: the camp bar and Find, booked afternoons, the item card and its sounds, party invites,
  raids to watch, phone menu height). Future Updates v30 published (34 plans, 10,786 bytes): the six 2.0.6 plans left, and the
  feedback follow-ups and the class change and points reset lost their old 2.0.4 tag (no number yet). Patch note "A livelier
  camp, new maps and clearer party plans" is message 30, with 17 features; latest patch 2.0.6. The repo drafts now equal the
  published documents.
- **Rollback:** no server change, so rollback is the 2.0.5 deployment in Pages.
- **CI release gate on `29306501`: failed** (run 51285346958, 08:20 UTC): 11 of 12 stages passed (database 1,250); the production
  browser stage (`--workers=1`) failed one case, desktop `game-info.spec.ts:204` (the Wiki topic list and Alt/Ctrl/Meta arrow
  keys), at the 30 s limit (31.4 s). The same case timed out on CI for `3bd71b23`, `3343fbc3`, `0dc6465a` and `b435d7d7` (with
  `game-info.spec.ts:40` once) and passed for `84f3f551` and `73c5d227`; it passes in every local gate. A CI-only timeout older
  than 2.0.6, on the GPU-less runner; not a product failure. Open: find why that case is slow there.
- **Next:** the clips session was told 2.0.6 is live, for the film covering 2.0.5 and 2.0.6. 2.0.7 (pets) builds from here.

## Patch 2.0.7: picture memory of a trip with a pet at 360 px (2026-12-24)

Measured locally at Task 14 on `claude/2.0.7` at `9d495352` (built, not released), for the controller's ruling on the pets
atlas. Nothing was split or changed. Evidence: parent `logs/pets-20261222/task14-logs/memory/` (the probe `zz-pet-memory.spec.ts`, the
per-scenario JSON lists and screenshots, `summarize.cjs` and `summary-head.txt`).

**Method.** A temporary Playwright probe (not committed) ran on the development server, mobile project (Pixel 7) at a 360×740
viewport, one fresh browser context per scenario, so nothing came from a cache. It recorded every image response of the page,
read each PNG's width and height from its IHDR chunk, and counted each distinct image once (the camp fetches a PNG and then
shows the same bytes from a `blob:` URL; that is one picture). Decoded bytes = width × height × 4 per image, summed. The scenes
were read through their debug hooks after they were ready and had run 4 s more. The trips are the Woodland Path sample at
minute 9 of a live route (a look that draws nothing from the `pets` atlas); the dungeon is the three-player Wolf Den run of
`dungeon.spec.ts` (a camp dog, a tabby cat and an owl), read the same way; the camp is the fixture camp (two pets drawn).

**Before (2.0.6, `d22d34e0`).** Not run: a second worktree would need its own `node_modules`, and none may be installed. Taken
from the code and the art at `d22d34e0` instead. The trip scene's preload is the same at both commits (`lookAtlasKeys` of the
look, `creatures`, `effects`, the map's tiles and props); 2.0.6 draws no pet on a trip, and the five files the 2.0.7 trip loads
without a pet have the same hashed names at `d22d34e0` (`git show d22d34e0:public/assets/manifest.json` and each PNG's IHDR read
by `git show`). So a 2.0.6 trip decodes the measured 2.0.7 no-pet set. The 2.0.6 camp is `campAtlasKeys` at `d22d34e0` (it also
loaded `pets`, then 3584×3584, and the camp's own animals, 512×512) plus the icons the page shows, from the same IHDRs. At 2.0.6
a look with a weapon skin or dye from the `pets` atlas also loaded it on a trip: 114.56 + 51.38 = 165.94 MB.

| Page at 360 px | 2.0.6 (from the files) | 2.0.7 (measured) | Change |
|---|---|---|---|
| Trip, no pet row, or the pet stayed in camp | 114.56 MB | 114.56 MB | none |
| Trip with an owl along | 114.56 MB | 116.92 MB | +2.36 MB (`owl` 1024×576) |
| Trip with a camp dog along (any pet but the owl) | 114.56 MB | 171.45 MB | +56.89 MB (+49.7 %; `pets` 3584×3968) |
| Dungeon, three members' pets (dog, cat, owl) | 114.56 MB | 173.81 MB | +59.24 MB (+51.7 %; both) |
| Camp (fixture, two pets drawn) | 163.05 MB | 167.52 MB | +4.47 MB (`pets` grew from 3584×3584; the animals' atlas left) |

The five pictures every trip loads: `looks` 3520×3520 (49.56 MB), `gladiators` 3072×3328 (40.89 MB), `creatures` 1536×3520
(21.63 MB), `woodland` 1022×534 (2.18 MB), `effects` 384×192 (0.29 MB); the dungeon sample uses the same five. A trip with a
pet that is not the owl now decodes about what the camp does: 171.45 MB against 163.05 MB for the 2.0.6 camp phones run today
(+8.40 MB, +5.2 %) and 167.52 MB for the 2.0.7 camp; the heaviest page measured, the three-pet dungeon, is 173.81 MB (+10.76 MB
over the 2.0.6 camp). Not measured: a real phone (memory, reloads, frame rate), the GPU copies of these textures, The Deep and
replays (same trip scene), and a trip page reached from the camp without a reload.

## Your pets, and something with a red tail (patch 2.0.7, M64) released — 2026-12-24

Avi's go by form, 24 Dec about 07:10 Israel: "Today 13:00 Israel (Recommended)" (M64 in the 11:00-11:40 UTC slot, then Edge,
client, Wiki, Future Updates and the patch note as drafted), the fox "Yes, release as is (Recommended)", reduced motion "Keep it
(Recommended)", and a read-only season read and a phone check after. Run by the session timer at 12:57 Israel, steps A-F of the
kit. Candidate `8706ebc3` (claude/2.0.7). Evidence: parent `logs/p207-release-20261224/` (RUNBOOK.md, go-times.txt and the
files below) and the gate in parent `logs/p207-gate-20261224/`.

- **Gate:** 12 of 12 on `8706ebc3` (24 Dec 02:06-04:55 Israel): unit, typecheck, assets, build, static, Edge, database 1,297
  passed, browser 3,812 of 3,812 case identities in both modes; the Edge container start time stayed
  `2026-12-21T20:12:12.861126358Z`.
- **Checks before (12:57 Israel, read-only):** functions game-command v21, game-info v8, game-worker v12, payments v5,
  season-pass v4, crossovers v4, all ACTIVE; `m64-state` M63 with 63 migrations and every M64 object absent (38 price-list rows);
  `catchup` published = current slot 374606, no error, no open boundary; seasons 0 and 1 closed, 2 open (labels Season 1, 2 and
  the current Season 3); `activity` empty; the live site served the 29 expected asset paths. origin/release `29306501` was an
  ancestor of the candidate.
- **M64 11:00 UTC:** see the M64 record in `migrations.md`: dry run, push (about 3 s), history 64, `AUDIT M64 MATCH` (1,253 hosted
  rows, no finding rows), `m64-state` after as expected (10 functions, 4 triggers, 33 rows at sort 70-102, 71 in all).
- **Edge 11:01 UTC:** game-command v22, game-info v9, game-worker v13, payment-checkout, payment-webhook and payment-reconcile v6,
  all ACTIVE; season-pass v4 and crossovers v4 unchanged.
- **Client 11:01 UTC:** release `29306501..8706ebc3` (fast-forward). The Cloudflare Pages check succeeded at 11:03:14 UTC,
  deployment `8448223d-72e6-43d5-b4bc-4deb00193615`; the live asset paths equal the deployment's (30) and differ from the ones
  before. A visitor look at the live camp: the camp opens, no console errors.
- **Game Info 11:04 UTC:** the live Wiki v38 and Future Updates v30 read back equal to the kit's copies first (latest patch 2.0.6,
  one editor). Wiki v40 published (26 topics, 36,965 bytes: the new Pets topic and five edits). Future Updates v32 published
  (31 plans, 9,328 bytes: the three 2.0.7 plans left; no other plan was tagged 2.0.7). Both read back equal to the published
  files. Patch note "Patch 2.0.7: your pets and their coats" is message 31, with 10 features; latest patch 2.0.7. The repo
  drafts now equal the published documents.
- **Rollback:** M64 has no down migration; the 2.0.6 client works on M64, so a client rollback is the 2.0.6 deployment
  (`6e85c917`) in Pages, with the Edge bundles of `29306501` only together with it and on Avi's go.
- **Next:** the video session was told 2.0.7 is live, with the changelog, the Pets topic and the season labels. Avi's phone check of
  a dungeon with pets follows. 2.0.8 (armor made for her) is planned next.
- **After:** Avi's phone check of a dungeon with pets: "Done, looks good (Recommended)". Future Updates v34 published 11:15 UTC on his go
  ("Yes, publish it (Recommended)"): 35 plans, 10,490 bytes, every plan with a patch number (ideas 239 and 240).

## Patch 2.0.8: picture memory with her armor at 360 px (2026-12-24)

Measured locally at Task 6 on `claude/2.0.8` at `7e11300b` (built, not released), with her sheet
`actors/her.dc3516e8a9.png` (3072×3072, 37.75 MB decoded). Evidence: parent `logs/her-armor-20261224/memory/` (the probe
`zz-her-memory.spec.ts`, never committed; the per-scenario JSON lists and screenshots; `summarize.cjs`, the 2.0.7 summarizer
unchanged but for its first comment line; `summary.txt`; `provenance.sha256` of both scripts), and the run log
`logs/her-armor-20261224/memory-run.log`. The four scenarios were run again with the hashed copy of the probe (`rerun/`,
`summary-rerun.txt`, `memory-rerun.log`): the same totals to the byte.

**Method.** As for 2.0.7: a temporary Playwright probe copied from the 2.0.7 one, run on the development server with the
private config, mobile project (Pixel 7) at a 360×740 viewport, one fresh browser context per scenario (nothing from a cache). It
recorded every image response, read each PNG's width and height from its IHDR chunk and counted each distinct picture once (a PNG
and the `blob:` URL of the same bytes are one picture). Decoded bytes = width × height × 4 per picture, summed. The camp is the
fixture camp: with women in armor it was measured only after Camilla's and Junia's sprites drew from her sheet (`actorLayers`
textures `her`), then 6 s more. The camp without women in armor is the same fixture camp with her sheet's request refused, so
Camilla, Junia and the crowd's women wear the shared cut, drawn from atlases the camp loads anyway; every other picture is the
camp's own. The trips are the 2.0.7 Woodland Path sample at minute 9 with a camp dog along: the trip's own look (the timeline's
male sample), and the same trip walked by a woman in the level 30 set (a public actor on the activity with Camilla's set and
looks; her layers `her-body`, `her-gear-summit-plate` and others).

| Page at 360 px | 2.0.7 (measured then) | 2.0.8 (measured) | Change |
|---|---|---|---|
| Camp (fixture), no woman in her cut | 167.52 MB | 169.78 MB | +2.26 MB (camp props 2043×1744, was 2039×1470) |
| Camp (fixture), women in her cut | 167.52 MB | 207.53 MB | +40.01 MB (+23.9 %; her sheet 37.75 MB and the props) |
| Trip with a camp dog along | 171.45 MB | 171.45 MB | none |
| Trip with a camp dog along, walked by a woman in armor | 171.45 MB | 209.19 MB | +37.75 MB (+22.0 %; her sheet) |

Raw totals: 169,779,224, 207,527,960, 171,446,096 and 209,194,832 bytes. The camp atlas changed in 2.0.8: Task 13's new camp pieces
replaced `camp/props.adead8803c.png` (2039×1470, 11.99 MB) with `camp/props.28b6baa101.png` (2043×1744, 14.25 MB); every other
camp and trip picture has its 2.0.7 name and size. Her sheet decodes to 37,748,736 bytes, under the plan's 40 MB line, so it
stays one untrimmed sheet (the trimmed fallback was not needed). It loads only where a woman in armor is drawn. A trip walked by
a woman in armor (209.19 MB) is now the heaviest page measured; the 2.0.7 heaviest was the three-pet dungeon, 173.81 MB. Not
measured: a real phone (memory, reloads, frame rate), the GPU copies of these textures, and a dungeon, raid or the Deep with a
woman in armor.

**Task 15 (weapons, shields and bows fit her body), measured again.** Her sheet gained a fill layer under each of his 38
weapons, shields and bows (outline ink only), and now packs a frame that repeats another's pixels into that frame's cell: 4,970
frames in 2,050 cells, `actors/her.3d4a29bba2.png` (3072×2752, 33,816,576 bytes decoded, was 37,748,736). Same probe and
summarizer, their hashes checked against `provenance.sha256` before the run, on the development server with the private
config. Evidence: parent `logs/her-armor-20261224/gear/memory/` (JSON lists, screenshots, `summary.txt`, `run.log`,
`provenance.sha256` of both scripts and the new sheet and table).

| Page at 360 px | 2.0.8 at Task 6 | 2.0.8 at Task 15 | Change |
|---|---|---|---|
| Camp (fixture), no woman in her cut | 169.78 MB | 169.78 MB | none |
| Camp (fixture), women in her cut | 207.53 MB | 203.60 MB | −3.93 MB (her sheet) |
| Trip with a camp dog along | 171.45 MB | 171.45 MB | none |
| Trip with a camp dog along, walked by a woman in armor | 209.19 MB | 205.26 MB | −3.93 MB (her sheet) |

Raw totals: 169,779,224, 203,595,800, 171,446,096 and 205,262,672 bytes. Every other picture has the same name and size. Her
frame table `actors/her.json`, which the client bundles, grew from 548,629 to 1,219,787 bytes (18,255 to 31,525 gzip).

## Armor made for her (patch 2.0.8, M65) released — 2026-12-25

Avi's go by form, 25 Dec about 08:50 Israel: "Go A-F at 09:00 (Recommended)" (M65 in the 07:00-07:40 UTC slot, then game-command,
client, Wiki, Future Updates, patch note and the video session), Future Updates "Publish both (Recommended)" (the two plans recorded
since v34 published as well) and the Camp Advisor "Yes, right after (Recommended)"; the gladiator's spelling in the game differed from
the note, and Avi confirmed it by form before the give. Steps A-G of the kit. Candidate `95c02f9b` (claude/2.0). Evidence: parent
`logs/p208-release-20261225/` (RUNBOOK.md, REPORT.md, go-times.txt and the files below) and the gate in parent
`logs/gate-2.0.8-20261225-0150/`.

- **Gate:** on `f276f45d` (25 Dec 01:50-04:34 Israel) 11 of 12 steps passed: unit, typecheck, assets, build, static, Edge, database
  1,307 passed, the production browser run 3,840 of 3,840 case identities, diff; the Edge container start time stayed
  `2026-12-21T20:12:12.861126358Z`. The development browser run failed one case on desktop and mobile: a Wiki test expected every
  topic on one 25-row page, stale since the 2.0.7 records added the 26th topic. Fixed test-only in `95c02f9b` (the product code is
  the same as the gated `f276f45d`): `game-info.spec.ts` 66 of 66 in development mode, unit 5,769 of 5,769, diff check clean.
- **Checks before (08:51 Israel, read-only):** functions game-command v22, game-info v9, game-worker v13, payments v6, season-pass
  v4, crossovers v4, all ACTIVE; `m65-state` M64 with 64 migrations and every M65 object absent; the pet-line check 0; `catchup`
  published = current slot 374621, no error, no open boundary; `activity` empty; the live site served the 30 expected asset paths.
  origin/release `8706ebc3` was an ancestor of the candidate.
- **M65 07:00 UTC:** see the M65 record in `migrations.md`: pet-line check 0, dry run, push (about 3 s), history 65,
  `AUDIT M65 MATCH` (1,256 hosted rows, no finding rows), pet-line check 0 again, `m65-state` after as expected.
- **Edge 07:01 UTC:** game-command v23 ACTIVE; game-info v9, game-worker v13, the payments v6, season-pass v4 and crossovers v4
  unchanged (the other bundles carry the changed domain files but use none of the changed parts).
- **Client 07:01 UTC:** release `8706ebc3..95c02f9b` (fast-forward). The Cloudflare Pages check succeeded at 07:04 UTC, deployment
  `ec33d0ae-f052-4271-82d6-201d94698391`; the live asset paths equal the deployment's (31) and differ from the ones before. A
  visitor look at the live camp: it opens, no console errors.
- **Game Info 07:04 UTC:** the live Wiki v40 and Future Updates v34 read back equal to the kit's copies first (latest patch 2.0.7,
  one editor). Wiki v42 published (26 topics, 37,156 bytes: seven text edits). Future Updates v36 published (36 plans, 10,566 bytes:
  the three 2.0.8 plans left, two plans recorded since v34 added). Both read back equal to the published files. Patch note
  "Patch 2.0.8: armor made for her" is message 32, with 6 features; latest patch 2.0.8.
- **Camp Advisor 07:07 UTC:** given with the owner-run `private.give_title` after a read-only lookup: one holder, worn; the
  gladiator is not named in this public repo.
- **Rollback:** M65 has no down migration; the 2.0.7 client works on M65 (it shows nothing for a title id it does not know), so a
  client rollback is the 2.0.7 deployment (`8448223d`) in Pages, with game-command v22's bundle (`8706ebc3`) only together with it and
  on Avi's go.
- **Next:** the video session was told 2.0.8 is live, with the changelog. Avi's phone check: "Done, looks good". 2.0.9 (small
  requests) is planned next.

## Follow-ups, stat help, market history and Activities (patch 2.0.9, M66) released — 2026-12-26

Avi's go by form, 26 Dec about 07:25 Israel: "Go A-F at 09:20 (Recommended)" (M66 in the 07:00-07:40 UTC slot, then game-info,
game-command, client, Wiki, Future Updates, patch note and the video session) and Future Updates "Publish it too (Recommended)"
(the draft file, with the class change sentence recorded since v38). Steps A-F of the kit. Candidate `0131dff1` (claude/2.0.9,
then claude/2.0). Evidence: parent `logs/p209p1-release-20261226/` (RUNBOOK.md, REPORT.md, go-times.txt and the files below) and
the gate in parent `logs/gate-2.0.9p1-20261226-0013/`.

- **Gate:** on `dfa368ed` (26 Dec 00:13-03:16 Israel) 11 of 12 steps passed: unit, typecheck, assets, build, static, Edge, database
  1,332 passed, the production browser run 3,934 of 3,934 case identities, diff; the Edge container start time stayed
  `2026-12-21T20:12:12Z`. The development browser run failed 4 cases: the rail snapshot (desktop and mobile) and the phone Shop row
  did not know the new Activities button, and the known friends clock race (`pauseAt` 100 ms ahead, from 4 Dec) hit once. The
  two tests were updated test-only in `0131dff1` (the product code is the same as the gated `dfa368ed`): the three specs 128 passed
  and 8 skipped in development mode, unit 5,893 of 5,893, diff check clean.
- **Checks before (09:08 Israel, read-only):** functions game-command v23, game-info v9, game-worker v13, payments v6, season-pass
  v4, crossovers v4, all ACTIVE; `m66-state` M65 with 65 migrations and every M66 object absent (85 closed listings, 71 price-list
  rows); `backfill-pre` 85 rows, 0 that would fail, 1,519 ms; `catchup` published = current slot 374639, no error, no open
  boundary; `activity` empty; the live site served the 31 expected asset paths. origin/release `95c02f9b` and origin/claude/2.0
  `b35e0bf4` were ancestors of the candidate.
- **M66 07:20 UTC:** see the M66 record in `migrations.md`: backfill check 0, dry run, push (about 3 s), history 66,
  `AUDIT M66 MATCH` (1,281 hosted rows, no finding rows), `backfill-post` 85 = 85, `m66-state` after as expected.
- **Edge 07:20-07:21 UTC:** game-info v10, then game-command v24, both ACTIVE; game-worker v13, the payments v6, season-pass v4 and
  crossovers v4 unchanged (game-worker bundles the changed database file but never calls its two new methods; the others carry
  only contract types).
- **Client 07:21 UTC:** release `95c02f9b..0131dff1` (fast-forward). The Cloudflare Pages check succeeded at 07:27 UTC, deployment
  `5c0c191f-baa3-489e-b77f-3d5177b03949`; the live asset paths equal the deployment's (31) and differ from the ones before. A
  visitor look at the live camp: it opens, no console errors. claude/2.0 was then fast-forwarded to `0131dff1`.
- **Game Info 07:28 UTC:** the live Wiki v42 and Future Updates v38 read back equal to the kit's copies first (latest patch 2.0.8,
  one editor). Wiki v44 published (26 topics, 38,433 bytes: nine text edits, with the two Pets sentences that both began "A pet
  that stays" merged into one, as the final review asked). Future Updates v40 published (31 plans, 9,135 bytes: the shipped plans
  left, messages between friends replaced the Player messages filter). Both read back equal to the published files. Patch note
  "Patch 2.0.9: follow-ups, stat help, market history and Activities" is message 33, with 9 features; latest patch 2.0.9.
- **Rollback:** M66 has no down migration; the 2.0.8 client and functions work on M66, so a client rollback is the 2.0.8
  deployment (`ec33d0ae`) in Pages, with the 2.0.8 function bundles (`95c02f9b`, game-command first) only on Avi's go.
- **Next:** the video session was told 2.0.9 is live, with the changelog. The plans for part 2 (class change, points reset, house
  skins) moved to 2.1 (Avi, 2026-12-26), and Future Updates v42 (08:04 UTC, Avi's go: "Publish now (Recommended)") shows
  them as 2.1: the same 31 plans, 9,131 bytes, read back equal. The 2.0.8 film went public the same morning (CHANGELOG "Videos").
- **Future Updates v44 (13:14 UTC, Avi's go: "Publish now (Recommended)"):** the forge plan rewritten for the approved 2.1
  Forge design (rarity steps, rerolls and more uses for salvage, idea 253, `ccba927e`): saved as v43, published as v44, 31 plans,
  9,761 bytes; the live reads and drafts read back equal to the repo draft, and the Wiki stayed at v44.
- **Future Updates v46 (13:44 UTC, Avi's go: "Publish now (Recommended)"):** the plan to group Future Updates by patch (idea 254,
  `a2f43b5b`) added: saved as v45, published as v46, 32 plans, 10,065 bytes; the live reads and drafts read back equal to the repo
  draft, and the Wiki stayed at v44.
- **Future Updates v48 (14:11 UTC, Avi's go: "Publish now (Recommended)"):** two plans from a player's feedback added (a full bag's
  Sell or Salvage choice with a tray, and up to 100 potions per purchase; ideas 255-256, `f094a901`): saved as v47, published as
  v48, 34 plans, 10,572 bytes; the live reads and drafts read back equal to the repo draft, and the Wiki stayed at v44.
- **Future Updates v50 (16:31 UTC, Avi's go: "Publish now (Recommended)"):** the 2.1 easier menus plan added ("Bigger, easier
  menus", ideas 257-259) and the map plan updated (idea 242), from the two designs Avi approved (`2531af02`): saved as v49,
  published as v50, 35 plans, 11,125 bytes; the live reads and drafts read back equal to the repo draft, and the Wiki stayed at
  v44. A first attempt passed the file's full path, which the publisher reads relative to its own folder; it stopped before
  connecting, and nothing was written.
- **Future Updates v52 (18:02 UTC, Avi's go: "Publish now (Recommended)"):** Avi's game review picks for 2.1 (ideas
  262-271) and the redrawn outfits with the character finish (ideas 260, 261, 267), with related entries merged, from the
  repo draft at `9cdc4698`: saved as v51, published as v52, 39 plans, 13,089 bytes; the live reads and drafts read back equal
  to the repo draft, and the Wiki stayed at v44.
