# Tick speed at 200 characters

2026-11-30 · `design-f` / `codex/2.0-tick-speed` · base `claude/2.0` at `5d2a8bb`

Avi decided to release 2.0 for 21 players while the tick work proceeds in parallel. The acceptance target for the tick work is publication under 120 s at 200 characters, with a working target of at most 96 s to leave 20% headroom. Keep the schedule, rule versions, outcome calculation and publication barriers intact.

## Where the time goes

The 2026-11-30 run used `node scripts/resource-report.mjs --players 200 --viewers 200 --slots 6` on M01–M45 with the real local Edge worker. Both suites passed and the Edge runtime stayed up. `suites.log` records the suite results. `report.json` contains the window timings and work counts. Both are under `C:/Avi/Studies/Projects/Cloudiator/logs/p20-capacity-20261130/`.

| Slot | Mixed schedules | New-character schedule |
| --- | ---: | ---: |
| 300 | 181.875 s | 181.544 s |
| 301 | 242.194 s | 181.565 s |
| 302 | 242.053 s | 301.563 s |
| 303 | 181.832 s | |
| 304 | 241.851 s | |
| 305 | 181.876 s | |

The 50-character baseline was 61.6 s. At 200, the final tick begins at +180, +240 or +300 s. The publication timestamp is another 1.544–2.194 s into that tick. Revision-changing ticks took up to 2.702 s through the worker responses. The fixture advances the database clock by a minute per tick and waits for the real HTTP responses before advancing again. The publication timestamp is sampled during boundary advancement before the final SQL phases and commit. This measures the cadence and the recorded boundary timestamp. A client poll or a read immediately after commit would measure visibility separately. [Capacity fixture](../../../tests/fixtures/capacity.ts) · [Boundary advancement](../../../supabase/sql/50-raids.sql) · [50-character baseline](../../operations/release-evidence.md)

- The minute tick coordinates, sweeps market expiry and dispatches through `pg_net`. Dispatch allows five worker calls per minute and sizes the simple lane at 20 jobs per call. `claim_jobs` caps a simple claim at 20 and can lease a final expedition reveal with its settlement. The worker runs only one pass through its 20-job allowance. [Minute tick](../../../supabase/sql/14-operations.sql) · [Dispatch](../../../supabase/sql/37-friends.sql) · [Claims](../../../supabase/sql/24-dungeons.sql) · [Worker](../../../supabase/functions/_shared/backend/jobs.ts)
- Phase 1 waits for previous activities to settle. Phase 4 then creates 200 preparation jobs and waits for them before snapshot, stamina, pairing and publication. At the 100-job ceiling, 200 previous settlements plus 200 preparations take four ticks. After an expedition-heavy mixed slot, 267 cutoff jobs plus 200 preparations take five ticks. After the all-Woodland slot, 200 final reveals plus 200 settlements consume the first four ticks and 200 preparations consume the next two. At that cutoff, five workers claimed 100 jobs and finished 50 of 200 settlements. [Settlement barrier](../../../supabase/sql/03-activities-jobs.sql) · [Preparation barrier](../../../supabase/sql/35-balance.sql)
- The worker completes jobs serially within each claim. A regular settlement typically makes two RPCs, and an expedition settlement reads state, renews its lease and submits the prepared grant. These requests, coordination and per-character SQL can extend a busy tick. The saved report does not break its tick durations down by RPC or SQL statement. [Worker database](../../../supabase/functions/_shared/backend/database.ts)

## Plan and expected gains

| Step | Change | Expected gain |
| --- | --- | --- |
| 1 | After a saturated settlement or preparation claim, allow 80 extra jobs per worker while coordination reports that phase waiting or is busy. Use up to four 20-job settlement claims to fit whole reveal bundles. Claim extra preparations one at a time so each can check the compute budget before leasing another. Start extra claims within 12 s of worker entry. Keep five dispatches per minute and keep the current dispatch sizing for the first measurement. | Up to 500 simple jobs of one blocking kind per tick across five workers, 25% above the worst observed 400-job predecessor wave. If that wave drains at cutoff and 200 preparations plus pairing finish at minute 1, the cadence falls from 180–300 s to at most 60 s. Allow roughly 5–20 s for the heavier tick and completion, giving a provisional worst-window estimate of 65–80 s and a 220–237 s saving against the 301.563 s baseline. |
| 2 | Measure the same 200-character load with the real local stack, including prior settlements finished at cutoff, dispatches, worker HTTP results, deferred work and worst boundary time. Repeat under the active v4 release rules with expeditions, dungeon parties and hired fighters, The Deep, a raid, three-bout Arena evenings and a tournament. | v1 published in at most 62.847 s. The v4 rerun passed with a worst window of 62.623 s, within the 96 s headroom target. Edge stayed stable. |
| 3 | If the refill runs into its time limit or exposes a new SQL bottleneck, profile tick wall time by claim, per-job completion and coordination. Inspect plans on the measured backlog and batch a confirmed hot statement or use a supported index when the plan shows unnecessary scanning. Consider adjusting the dispatch divisor after measuring monthly invocations with the current sizing. | Each full minute recovered saves 60 s. SQL or RPC savings within a tick depend on the profile. A divisor change can reduce calls and should still launch five workers for 400 due jobs. |

Doubling dispatches or shortening the scheduler interval would add invocation pressure at a load where the modeled dispatch ceiling already exceeds the planning budget. A single larger claim would lease more work at once and widen the number of jobs exposed to each interrupted invocation. Repeating the existing claim keeps each lease batch and each write fenced by the same database routines.

The 500-job figure assumes five saturated workers can use their full budgets. Bundle packing, lock contention and RPC latency can reduce it. When five workers each take 20 preparations on the first claim, the other 100 preparations add up to 100 single-job claims. The 12 s limit governs when a refill starts. The HTTP response also includes the last batch, coordination, any pairing it releases and the friend-spar pass. Measure these against the existing 30 s `pg_net` timeout. An already leased settlement refill finishes its reveals and settlements in order before the worker checks the compute budget for a new claim. A settlement is SQL work and a reveal invokes no domain simulation.

## Implementation checks

- Exercise the actual worker against the existing in-memory database port. Check the 100-job cap, bounded claim sizes and fenced reveal-before-settlement writes, including when the reveal exhausts the compute budget. Show that a saturated claim can continue while the coordinator is busy, and small batches use the ordinary budget.
- Stop refilling when a claim returns empty or the elapsed or compute limit has been reached. Show that a slow preparation leaves the tail unleased and that finishing preparation can release pairing in the same invocation. Keep the ordinary simple path and the existing pairing and combat limits.
- Run units and typecheck offline. Claude runs the real stack measurement. The default report keeps the v1 workloads and its separate 50-character v2 dungeon check. The v4 report measures the six release-workload boundaries and their worker activity. [Capacity test](../../../tests/db/capacity.test.ts) · [Rules fixture](../../../tests/fixtures/capacity.ts)

## Local re-measurement for Claude

Use the reviewed worker change in the local Design checkout serving Edge. Confirm the local schema is M01–M45 (`20261129131256_security_2.sql` is the last migration), with the local test worker already configured. The worker change uses the M45 schema as-is. Keep this checkout idle for the run and store logs outside `.next`. [Edge stability procedure](../../operations/verification-gates.md)

Claude measured `92931cc` under v1 at 200 characters. The worst of nine windows was **62.847 s**, 52.4% of the 120 s budget, down from 301.563 s. Edge stayed stable and worker and invocation results were unchanged. The report exited 1 because of the separate resource budgets. [v1 report](../../../../logs/p20-tick-20261130/measure-v1/report.json) · [Edge evidence](../../../../logs/p20-tick-20261130/measure-v1/run.txt)

Run the v4 workload with this command. The fixture commits v4 and the targeting, PvE roles, raids and rotations rollout slots before the worker runs. It restores the previous settings in `finally`. The v4 run scores boundary latency and records worker dispatches and workload counts. The v1 resource projections still use the default command.

```powershell
node.exe scripts/resource-report.mjs --rules v4 --players 200 --viewers 200 --slots 6
```

| Slot | Fixture coverage at 200 characters |
| --- | --- |
| 299, warm-up | Rest only. The next window measures settling these activities. |
| 300 | 140 expeditions across Woodland, Outpost, Mountain, Slatewater Ford, Cinderstep Pass and Stormglass Ridge, plus Training and Rest. |
| 301 | 20 booked Wolf Den duos with hired fighters, a Skychain Bastion cohort, 20 depth-15 Deep attempts and the afternoon Ironwake Redoubt segment. |
| 302 | Ironwake Redoubt's evening segment, a 20-player Bronze tournament and three completed bouts per regular Arena entrant. |
| 303 | The morning mix resumes after the tournament, raid and Arena settlements. |
| 304 | The Wolf Den parties and their hires return. The Skychain Bastion cohort can fall back to Rest if stamina is short. The first afternoon's one-off bookings have ended. |
| 305 | A regular Arena evening with three completed bouts per entrant. |

Each report window gives the frozen rules version, resolved activities, predecessor settlements by cutoff and publication, first ticks, dispatch and job counts, worker HTTP status, deferrals and the activity-specific counts in the table above. The test writes the report before checking coverage and the 120 s limit.

Claude's first v4 run on `271fbc7` published all six windows in 61.989–62.833 s with stable Edge. The suite stopped at slot 301's first deferral. Its aggregate shows one deferral at slot 301, two at 302 and one at 305. It discarded the individual worker counters needed to determine their causes. The worker counts a coordination request that is still busy after three retries and a claimed job skipped at the compute limit in the same field. A scheduled raid checkpoint does not increment that field. [First v4 report](../../../../logs/p20-tick-20261130/measure-v4/report.json) · [Suite log](../../../../logs/p20-tick-20261130/measure-v4/suites.log)

The rerun reports both causes in `deferralTicks`, with the minute since each cutoff. It checks that all claimed jobs have an outcome. Exhausted retries against a busy coordinator are allowed because they leave no unprocessed lease. Settlement completeness and the 96 s publication target still apply. Any compute-skipped job fails the suite.

Claude's v4 rerun on `6f5a9e4` passed 1/1 and exited 0. The worst window took **62.623 s** (52.2% of 120 s), with all six windows under the 96 s target and all 200 predecessor activities settled by publication in every window. Edge `StartedAt` stayed at `2026-11-30T10:16:44.814662725Z`. [v4 rerun report](../../../../logs/p20-tick-20261130/measure-v4b/report.json) · [Suite log](../../../../logs/p20-tick-20261130/measure-v4b/suites.log) · [Exit and Edge record](../../../../logs/p20-tick-20261130/measure-v4b/run.txt)

| Slot | Publication | Coordinator-busy deferrals | Unprocessed jobs |
| --- | ---: | ---: | ---: |
| 300 | 62.063 s | 0 | 0 |
| 301 | 62.558 s | 0 | 0 |
| 302 | 62.614 s | 1 | 0 |
| 303 | 62.080 s | 0 | 0 |
| 304 | 62.547 s | 0 | 0 |
| 305 | 62.623 s | 3 | 0 |

```powershell
Set-Location -LiteralPath 'C:/Avi/Studies/Projects/Cloudiator/design'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
Remove-Item Env:CAPACITY_GATE -ErrorAction SilentlyContinue
$edge = 'supabase_edge_runtime_Cloudiator'
$dbProject = docker inspect -f '{{index .Config.Labels \"com.supabase.cli.project\"}}' supabase_db_Cloudiator
if ($LASTEXITCODE -ne 0 -or $dbProject -cne 'Cloudiator') { throw 'Wrong local database' }
$edgeMounts = docker inspect -f '{{range .Mounts}}{{println .Source}}{{end}}' $edge
if ($LASTEXITCODE -ne 0 -or (($edgeMounts -join "`n") -replace '\\','/') -notmatch '(?im)/Cloudiator/design/supabase/functions/?\s*$') { throw 'Wrong Edge worktree' }
$migration = docker exec supabase_db_Cloudiator psql -U postgres -d postgres -Atc 'select max(version) from supabase_migrations.schema_migrations'
if ($LASTEXITCODE -ne 0 -or $migration -ne '20261129131256') { throw 'Wrong local migration baseline' }

node.exe --input-type=module -e "import {prepareEdge} from './scripts/verify.mjs'; const p = prepareEdge('supabase/functions'); if (!p.ok) { console.error(p.reason); process.exit(1); }"
if ($LASTEXITCODE -ne 0) { throw 'Edge pre-read failed' }
$before = docker inspect -f '{{.State.StartedAt}}' $edge
if ($LASTEXITCODE -ne 0 -or -not $before) { throw 'Edge not found' }
Start-Sleep -Seconds 30
if ((docker inspect -f '{{.State.StartedAt}}' $edge) -ne $before) { throw 'Retry after Edge settles' }
node.exe --input-type=module -e "const r = await fetch('http://127.0.0.1:54321/functions/v1/game-worker', {signal:AbortSignal.timeout(5000)}); if (r.status !== 401 || (await r.json()).code !== 'unauthenticated') process.exit(1)"
if ($LASTEXITCODE -ne 0) { throw 'Worker probe failed' }

$evidence = New-Item -ItemType Directory -Path ('../logs/p20-tick-v4-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$reportPath = Join-Path $evidence.FullName 'report.json'
$suitesPath = Join-Path $evidence.FullName 'suites.log'
$run = Start-Process -WindowStyle Hidden -Wait -PassThru -FilePath (Get-Command node.exe).Source `
  -WorkingDirectory (Get-Location).Path `
  -ArgumentList @('scripts/resource-report.mjs','--rules','v4','--players','200','--viewers','200','--slots','6') `
  -RedirectStandardOutput $reportPath -RedirectStandardError $suitesPath
$after = docker inspect -f '{{.State.StartedAt}}' $edge
"exit $($run.ExitCode), Edge before $before, after $after" | Set-Content -LiteralPath (Join-Path $evidence.FullName 'run.txt')
if ($LASTEXITCODE -ne 0 -or $after -ne $before) { throw 'Discard this measurement. Edge restarted.' }
if ($run.ExitCode -notin 0,1) { throw 'Capacity report did not complete' }
Get-Content -LiteralPath $suitesPath
$report = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json
$windows = @($report.measured.windows)
$windows | Format-Table slot, rulesVersion, publishedMs, settledInCutoffTick, settledByPublication, maxWorkMs, dispatched, deferred, statusesOk
if (-not $report.ok -or $windows.Count -ne 6 -or $report.measured.workerIssues -ne 0 -or ($windows | Where-Object {
  $busy = [int] ($_.deferralTicks | Measure-Object -Property coordinatorBusy -Sum).Sum
  $_.rulesVersion -ne 'v4' -or $null -eq $_.publishedMs -or $_.publishedMs -gt 96000 -or $_.settledByPublication -ne 200 -or
    -not $_.statusesOk -or $_.deferred -ne $busy -or ($_.deferralTicks | Where-Object unprocessedJobs -gt 0)
})) { throw 'Boundary headroom or worker check failed' }
```

Confirm the v4 capacity test passed in `suites.log`. Exit 1 on v4 means the suite failed, the timing was missing, or a window exceeded the 96 s headroom target. Compare cutoff settlements and worst publication time with the saved v1 run, allowing for the different workload. Then run the affected DB regression files serially on settled Edge and compare its start time before and after that run too.

```powershell
npm.cmd run test:db -- tests/db/activities.test.ts tests/db/arena.test.ts tests/db/dungeons.test.ts tests/db/expeditions.test.ts tests/db/tournaments.test.ts
```

If the Arena case publishes earlier, check whether its minute-1 assertion about remaining simple work still describes a pending boundary. Keep its settlement, preparation, pairing, publication and simulation ordering checks and the per-minute dispatch formula.
