# Operator runbook

Task 22.4 (plan `docs/superpowers/plans/2026-10-18-task-22-retention-operations.md`, Decisions 8 and 9). This is the
owner-operated runbook for the Cloudiator backend: the health check, recovery, rules and scheduler changes, secret rotation,
the weekly export and its restore check, and the hosted budgets. There is no player-facing admin flow: everything here runs
as the database owner, from the operator's own shell or the hosting dashboard's SQL editor.

Ground rules for every section:
- Never print `supabase status`, keys, JWTs, connection strings or `.env*` contents. Secrets are named here, never shown.
- Connection strings live only in the operator's shell environment (`CLOUDIATOR_DB_URL`, `CLOUDIATOR_EXPORT_DB_URL`,
  `CLOUDIATOR_RESTORE_DB_URL`), never in a file in the repository, a command argument or a chat.
- Where this guide says "SQL", run it as the database owner (`postgres`) in the hosted SQL editor, or locally with
  `docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1` after checking the container's
  `com.supabase.cli.project` label is `Cloudiator` (see `docs/operations/environment.md`).

### Entering a connection string

Never type or paste a connection string into a command line. Windows PowerShell 5.1's PSReadLine saves every interactive
command line in plain text (`(Get-PSReadLineOption).HistorySavePath`, by default
`%APPDATA%\Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt`), and Git Bash keeps `~/.bash_history`. Read it
at a prompt that neither echoes it nor records it, set the variable for this session only, and remove it when done:

```powershell
$secure = Read-Host -AsSecureString 'Owner connection string'   # paste at the prompt; nothing is echoed or saved
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:CLOUDIATOR_DB_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); Remove-Variable secure, bstr }
# … the commands that need it …
Remove-Item Env:CLOUDIATOR_DB_URL
```

Use `CLOUDIATOR_EXPORT_DB_URL` in place of `CLOUDIATOR_DB_URL` for the export and `CLOUDIATOR_RESTORE_DB_URL` for a hosted
restore. In Git Bash the equivalent is
`read -rs CLOUDIATOR_DB_URL && export CLOUDIATOR_DB_URL`, then `unset CLOUDIATOR_DB_URL`. After pasting from the dashboard's
copy button, clear the clipboard. If a connection string ever reached a command line, delete that line from the history file
and rotate the database password in the dashboard.

## Payments

See [Coupon operations](payments.md#coupon-operations) to issue a coupon or revoke a coupon or entitlement.

### Weekly PayPal dispute check

In the PayPal dashboard, list disputes opened in the last 7 days. For each dispute, match every capture ID to its
Cloudiator order and confirm each matching order is flagged for `review`. If an expected flag is missing, record the
PayPal case, capture and Cloudiator order IDs in the restricted accounting record, verify webhook delivery, and
escalate to Avi for manual review. [Payment review and incidents](payments.md#review-and-incidents).

## Health check

```powershell
npm run health                                   # the local stack, discovered in memory
# The hosted database: set CLOUDIATOR_DB_URL as in "Entering a connection string", then
npm run health -- --remote
Remove-Item Env:CLOUDIATOR_DB_URL
```

`scripts/health.mjs` prints `private.health_report(private.planning_now_ms())` as JSON from one read-only transaction
(`statement_timeout` 30 s, `lock_timeout` 5 s). Exit `0` healthy, `1` alerts, `2` failure. The fields are listed in
`docs/operations/migrations.md` ("Operator health report"). Run it daily, after every deployment, after a pause and after any
recovery below.

`cohort.activeCharacters` (M21) counts the characters with an activity in the current slot. Boundary latency has no headroom
at 50 such characters (`docs/operations/release-evidence.md`, risk 5): as it approaches 50, plan one of that risk's
mitigations before a boundary publishes later than 120 s. In the first minutes of a slot, before its boundary has run, the
count can still be 0.

`cohort.restingCharacters` (M22) counts the characters resting at home in the current slot: their owners have sent no
activity signal for 14 days (spec §4.3). They are outside the boundary cohort, so they add neither latency nor rows. Like
`activeCharacters`, it can read 0 early in a slot, before its boundary has run.

### Alerts and what to do

| Alert | Meaning | Action |
|---|---|---|
| `boundary-behind` | The next slot is more than 10 minutes late, or nothing is published while the scheduler is on. | Check `scheduler.enabled` and `coordinator.lastError`/`lastFailedSlot` in the report. Check the hosted project is not paused (see "Free-tier pausing"). If `lastError` is set, a boundary failed in isolation: see `boundary-waiting`. Catch-up runs at most 6 boundaries per tick, so a long pause shows `slotsBehind` falling by up to 6 a minute. |
| `boundary-waiting` | A boundary has been open more than 10 minutes. The report gives its phase and `waitReason`. | `preparation`/`pairing`/`settlement`/`integration`/`straggler`: jobs are not draining; see `overdue-jobs` and `operator-jobs`. `extension`: registered boundary work (for example a season close) is still pending. `operator`: an operator job holds it; see "Manual recovery". `error`: the report holds only the SQLSTATE; fix the cause (a deterministic data error, a missing rules version) and let the next tick retry. `epoch`: the season epoch is not set (`docs/operations/migrations.md`, M09 and M16 notes). |
| `operator-jobs` | Jobs retained after three failures (or three expired leases). The report lists their ids and `lastFailure` codes. | "Manual recovery after three failures" below. |
| `overdue-jobs` | A pending job is more than 10 minutes past due, or a lease expired more than 10 minutes ago without a reclaim. | The worker is not being invoked or is failing before it claims: check the scheduler, the Vault secrets and the Edge `GAME_WORKER_SECRET` match (see "Secret rotation"), and the function-invocation budget. `dispatch.lastAtMs` and `lastHour` show whether pg_net dispatched at all. |
| `cleanup-stale` | The scheduler is on and no cleanup succeeded for 26 hours (or ever). | Right after enabling the scheduler this is expected until minute 23; run `select private.cleanup_tick();` once. Otherwise look at `events.cleanup` and `cleanup-failures`. |
| `cleanup-failures` | The last three or more cleanup ticks failed. | The events carry only a SQLSTATE. `55P03` (lock timeout) means cleanup kept yielding to boundaries (it gives up a lock after 500 ms); it should clear when the backlog of boundaries ends. Anything else: run `select private.cleanup_history(private.planning_now_ms());` as the owner in a transaction you roll back, read the error there, fix the cause. |
| `cleanup-backlog` | Cleanup has reported `more` for 24 hours. | Usually a long pause: each hourly call handles at most 3 slots per pass. If `blockedSlot` is set, an unfinished activity or job in that slot stops it: resolve the job first (see `operator-jobs`). |
| `tick-failures` | Market-sweep or dispatch failures in the last hour, aggregated with their SQLSTATEs. | A sweep failure for one seller does not stop the others; repeated failures for the same SQLSTATE point to a data problem in that seller's listings. Dispatch failures usually mean pg_net or Vault problems. |
| `database-size` | Warning from 80 % of the 500 MB budget (400 MB; Avi's decision, 2026-10-19), alert from 100 %, both on the physical database size. | Check `resources.largestTables`. Confirm cleanup is running (the 7-day detail and 90-day summary passes free most space, and the trim of settled jobs' payloads keeps `private.jobs` small). The warning is the trigger for the after-launch compactions of the database budget design (`docs/superpowers/specs/2026-10-19-database-budget-design.md`: settled slots as per-character ranges, command receipts older than 90 days as a fingerprint); plan that task when it appears. At 100 % the free plan's 500 MB is reached: plan the paid tier or a retention change before writes fail. |

### Failure codes of the health CLI

On exit `2` the CLI prints `{"ok":false,"code":…}` and, when the database gave one, a `sqlstate`. Nothing else of an error is
printed, by design.

| Code | Meaning | Action |
|---|---|---|
| `usage` | An argument other than `--remote`. | Run `npm run health` or `npm run health -- --remote`. |
| `invalid-url` | `CLOUDIATOR_DB_URL` is not a plain `postgres://` or `postgresql://` URL: whitespace, a fragment, no user, a socket path, a `,` (host list) or more than one `@` in the authority, an unusual or percent-encoded host, a nested database path, a port outside 1–65535, or a query parameter other than `sslmode` (`disable`, `allow`, `prefer`, `require`, `verify-full`). | Percent-encode special characters in the password (`@` as `%40`, `:` as `%3A`). Use the direct database host, one host only. |
| `remote-not-allowed` | The host is not loopback (`127.0.0.1`, `localhost`, `::1`) and `--remote` was not given. | Add `--remote` if the hosted database is intended. |
| `remote-needs-url` | `--remote` without `CLOUDIATOR_DB_URL`. | Set the variable in the shell first. |
| `discovery-failed` | Local discovery could not read the local stack (the CLI failed, or its output was unusable). | Start the local stack (`docs/operations/environment.md`); see `docs/operations/local-runtime.md` if Docker does not start. |
| `discovery-not-local` | The local CLI reported a database that is not on a loopback host. | Refused on purpose: the default mode only reports on this checkout's local stack. Check the CLI configuration; use `CLOUDIATOR_DB_URL` with `--remote` for a hosted database. |
| `connection-failed` | Network or TLS failure: refused, DNS, unreachable, timed out, connection closed or a broken pipe. | Check the host, port and that the project is not paused. With `sslmode=verify-full`, check the CA (see "Connections and TLS"). |
| `auth-failed` | SQLSTATE `28P01`/`28000`: wrong user or password. | Copy the owner connection string again from the dashboard. |
| `database-missing` | SQLSTATE `3D000`: the database name in the URL does not exist. | Use `postgres`. |
| `report-missing` | SQLSTATE `42883`/`3F000`: `private.health_report` or the `private` schema is missing. | Migration M16 is not applied there (`docs/operations/migrations.md`). |
| `permission-denied` | SQLSTATE `42501`: the role may not run the report (it is owner-only). | Connect as the database owner, not `service_role` or a client role. |
| `timeout` | SQLSTATE `57014`: the report exceeded 30 s. | Retry; if repeated, the database is overloaded or very large (see `database-size`). |
| `lock-timeout` | SQLSTATE `55P03`: a lock was not granted within 5 s. | Retry after the current boundary finishes. |
| `query-failed` | Any other SQLSTATE (shown). | Look the SQLSTATE up; run the report in the SQL editor to see the message. |
| `report-invalid` | The report returned no `alerts` array. | The function is not the M16 version; check the migration history. |
| `report-failed` | Anything else (no detail by design). | Run the report in the SQL editor: `select private.health_report(private.planning_now_ms());`. |

### Connections and TLS

`scripts/health.mjs` and `scripts/export-db.ps1 -Remote` parse the connection string once (`scripts/operator-db.mjs`) and
hand the drivers only the parsed host, port, user, password and database, so the loopback guard and the driver can never read
different hosts. For a non-loopback host without `sslmode`, TLS is `require`: **the connection is encrypted but the server
certificate is not verified**. To verify the hosted server:
- Download the project's CA certificate from the hosting dashboard's database settings (SSL configuration).
- Health (postgres.js): add `?sslmode=verify-full` to `CLOUDIATOR_DB_URL` and set `NODE_EXTRA_CA_CERTS` to the CA file's
  path for that shell.
- Export (libpq inside the local container, running as root): copy the CA to the path libpq reads by default,
  `docker cp <ca file> supabase_db_Cloudiator:/root/.postgresql/root.crt` (create the directory first with
  `docker exec supabase_db_Cloudiator mkdir -p /root/.postgresql`), and add `?sslmode=verify-full`. The copy lasts until the
  container is recreated.

**Which connection string.** The hosted project's direct database host may resolve to IPv6 only, and the export's `pg_dump`
runs inside a Docker container, which often has no IPv6 route. If the direct string gives `connection-failed` (health) or
`schema-dump-failed` (export), use the dashboard's session-pooler connection string instead (session mode, port 5432; its
user has the form `postgres.<project ref>`). The transaction pooler (port 6543) is not suitable for `pg_dump`.

Checked on the bench (Task 24.10, 2026-10-27; release-evidence "Hosted recovery (24.10)"): the dashboard's CA is
`Supabase Root 2021 CA`, and `verify-full` with it passes through the session pooler, which offers no channel binding
(plain SCRAM-SHA-256). The direct host is IPv6 only and unreachable from the operator's PC and its Docker container, so use
the session-pooler string there. A full hosted export with a working password has not run yet. The bench is deleted
(24.12): for production, download its own CA from the production dashboard before the first weekly export and expect the
same `Supabase Root 2021 CA` name; a different name is a reason to stop and check, not to switch to `require`.

## Manual recovery after three failures

A job that fails three times (or whose lease expires three times) stays in `operator` status with a short `last_failure` code;
its boundary waits (`waitReason: operator`). Its seed and input are immutable, so a retry recomputes exactly the same result.

1. Read the job ids and failure codes from the health report (`jobs.operator`), or:
   `select id, kind, slot_index, attempts, last_failure from private.jobs where status = 'operator' order by slot_index;`
   and the attempts: `select attempt, outcome, failure_code, finished_at_ms - claimed_at_ms as ms from private.job_attempts where job_id = '<id>' order by attempt;`
2. **Fix deterministic errors first.** A code such as `unsupported-rules`, `unsupported-executor`, `invalid-input` or an
   invalid result will fail again with the same input: deploy the missing executor (see "Retained-rule deployments") or fix
   the data or code that produced it. Only transient causes (timeouts, an outage, `lease-expired`) can be resumed as they are.
3. Resume: `select private.resume_operator_job('<id>');` returns `{"ok":true}` and sets the job back to `pending` with three
   more attempts. It answers `{"ok":false,"code":"invalid"}` for a job that is not in `operator` status.
4. The next tick dispatches a worker; run the health check until `operator-jobs` and `boundary-waiting` clear.

Never delete or edit a job, a settled slot or a receipt to "unstick" a boundary: the guards refuse it, and the settled-slot
guard is what prevents a second grant.

## The economy switch (1.6)

This is release step **2.5** of the [adopted economy release procedure](../superpowers/specs/2026-10-30-economy-1-6-design.md).
Applying M27/source only prepares the inactive `v2` and its worker support. Activation is a separate, irreversible gold cut:
obtain Avi's explicit go naming the quarter-gold activation, at least 24 hours after the approved, filled warning, and run
between boundaries at the announced time. Keep the earlier **post-functions next-completed-boundary jobs and health check**;
it proves the deployed workers before activation and is not replaced by any switch readback below. Use the established
linked-project and owner-connection checks for the intended environment. There is no undo function or automatic retry loop.
Complete the migration, both function deployments/probes, that earlier health check, and verification of the exact new
client live before requesting the separate activation go.

1. As the database owner, run [`scripts/economy-switch-check.sql`](../../scripts/economy-switch-check.sql). It is one
   read-only, aggregate-only SELECT. Retain its `checked_at_ms`, `open_boundary`, `active_version`, `v2_row`, `switched`,
   `wallets`, `money_now`, `money_after_cut`, `held` and `copy_matches`. Before a first activation expect no open boundary,
   active `v1`, a retained `v2`, no switch audit, and a matching public copy. These money totals are advisory at that timestamp:
   real commands can change them before the cut; equality with the later audit is **not** an activation condition.
2. In a new owner transaction at **READ COMMITTED** (the usual autocommit statement is sufficient), invoke exactly once:

   ```sql
   select private.switch_to_economy_v2();
   ```

   Wait for commit and retain the returned JSON. The function locks the coordinator, checks committed replay/refusals, then
   takes the exclusive population fence `(1600001,1)`. Creation takes the shared counterpart before any account lock: an
   earlier creator finishes before enumeration; a later one starts with the ordinary 100 gold after activation. The switch
   takes accounts by ascending gladiator ID, then gladiator and wallet rows, and rereads both money and held fees after waits.
   Each wallet retains held money plus `ceil(spendable/4)`; zero-cut wallets still count in scanned totals. All account locks
   survive until commit. Rules/public revision publication is last, never inside the wallet loop. Arbitrary owner DML or a
   dump restore is outside this protocol and must not run concurrently.

   SQLSTATE `55000` refuses an `open boundary`, `unexpected rules version`, `missing v2`, or `unsupported transaction
   isolation`. Any refusal, cancellation, deadlock or failed readback stops the procedure: report the actual state, diagnose,
   and obtain any separately required go before a deliberate later call. A failed transaction rolls back cuts, receipts,
   ledgers, rules, mirror/revision and audit together. A committed replay returns the original result with `replayed:true`
   without cutting again, including wallets created after the original commit. Do not describe a replay as a fresh cut.
3. Immediately after commit, as the database owner, run [`scripts/economy-switch-readback.sql`](../../scripts/economy-switch-readback.sql)
   and reconcile it with the saved returned JSON. It is one read-only SELECT with one row: the immutable audit, the active
   version and public mirror, the economy-cut ledger, and the cut receipts by **receipt identity**, not timestamps. Retain the
   whole row. `tests/db/economy.test.ts` runs it in a read-only transaction after a switch with a held fee and after one
   without.
   - Every boolean column is true:
     - `one_audit`: exactly one audit;
     - `audit_matches_result`: its timestamp, `wallets_scanned`, `wallets_cut`, `money_before` and `money_after` equal its
       stored result, with `replayed:false` there;
     - `active_is_v2` and `mirror_is_v2`: the active version and the public mirror;
     - `ledger_matches_audit`: the ledger count (`ledger_rows`) equals `wallets_cut`, and its signed delta (`ledger_delta`)
       equals `money_after-money_before`;
     - `receipts_match_audit`: `cut_receipts`, `linked_ledger_rows`, `distinct_receipts` and `distinct_wallets` all equal
       `wallets_cut`, and `linked_delta` equals `ledger_delta`;
     - `each_receipt_matches`: each cut receipt's request, digest, ledger row and cut, as before;
     - `each_receipt_at_least_quarter`: each cut wallet kept at least a quarter, rounded up:
       `(result->>'moneyAfter')::bigint >= ((result->>'moneyBefore')::bigint+3)/4`.
   - The audit's values equal the saved returned JSON (`switchedAtMs`, `walletsScanned`, `walletsCut`, `moneyBefore`,
     `moneyAfter`).
   - `exact_quarter_receipts` counts the cut receipts left with exactly that quarter. A wallet that held no gold for a queued
     fee is always cut to exactly a quarter, so the count equals `wallets_cut` when the precheck's `held` was 0; a receipt
     above an exact quarter is always a wallet that kept held gold.
   - `revision` is printed only: its first number must be above the one in `select revision from public.world_revision` read
     just before step 2, even if no wallet was cut.

   Zero-cut wallets have no cut receipt/ledger but are included in the audited scanned count and money totals. After commands
   resume, do not compare historic `money_after` with the live sum of wallets; the stored result/audit and its uniquely linked
   receipt/ledger deltas remain the authoritative reconciliation.
4. After these immediate checks succeed, promptly publish the approved, truthful patch note and patch record through the
   existing owner-only publication workflow. Publication must accurately distinguish a completed activation from a refusal
   or an already-committed replay; never announce an unverified cut. Retain the readbacks with the release record.
5. **After publication**, separately observe the next completed boundary and its jobs using `v2` and run the health check.
   Record the boundary slot and confirm every job of that slot has `rules_version='v2'`, with no unexpected operator/failure
   state or growing backlog. This mandatory follow-up does not delay the prompt post-commit patch note, and immediate audit
   checks do not replace it. Existing `v1` snapshots/jobs continue to settle with retained `v1` rewards and salvage values.

## Retained-rule deployments

Every boundary, snapshot and job records its rules version (`private.rules_versions`, today `v1` and `v2`; the economy
source retains `v2` inactive until the separately approved switch, and from M41 the balance source retains `v3` inactive
until [the rules switch](#the-rules-switch-20)). A job always
runs with the executors of its own version (`DEFAULT_EXECUTORS` in `supabase/functions/_shared/backend/jobs.ts`); a worker
without that version fails it with `unsupported-rules`, and after three attempts it waits for an operator.
An accepted friendly spar freezes its combat version. Its foreign key pins that rules row until the spar's seven-day
expiry cleanup deletes the spar.

To ship changed rules:
1. Add the new version (for example `v2`) alongside the old one in the worker's executor registry and deploy the Edge
   function. **Keep `v1`** until no unfinished job, boundary, snapshot or kept spar uses it.
2. For 1.6, M27 already seeds `v2` inactive; verify that row instead of inserting it again. Add any later inactive version
   through its reviewed migration.
3. For 1.6, use [The economy switch](#the-economy-switch-16), including its separate activation go. Do not manually flip the
   active flags: that bypasses the population fence, gold cut and audit. Boundaries opened afterwards use `v2`; jobs already
   created keep `v1`. Later version transitions need their own reviewed procedure: for 2.0, [The rules switch
   (2.0)](#the-rules-switch-20) below.
4. Never delete a `rules_versions` row. Remove `v1`'s executors only when
   `select count(*) from private.jobs where rules_version = 'v1' and status <> 'completed';` is `0`, no boundary is open,
   and `select count(*) from private.friend_spars where rules_version = 'v1';` is `0`.

M25 (game messages, 2026-10-29) changed no rules version (no executor change), so there was nothing to retain.

### The rules switch (2.0)

M41 (`supabase/sql/35-balance.sql`, section 1) retains `v3` **inactive** beside `v2` and adds the owner-only
`private.switch_to_rules_v3()`. Applying M41 changes no rule: every boundary stays `v2` until the switch. The switch changes
no wallet, build or gladiator (v2 and v3 share the economy); it changes the rules that every boundary opened afterwards
freezes, the items plan's v3 data included (health potions are frozen and the forge adds damage only in v3 fights). There
is no undo function.

It also grants the 2.0 free attribute reset (SQL35 section 6, balance plan decision D7): after its refusals it takes the
population fence of the economy switch (advisory lock `1600001,1`, exclusive: gladiator creations under way commit first,
and later ones wait for the switch's commit and are created under `v3` without a reset), then inserts one
`public.attribute_resets` row for every gladiator then in camp that is not a bot, in the same transaction. A player uses it
through Plan a build; it is spent when that build takes effect at its boundary.

Conditions for the rules switch (batch-2 ruling R1, balance plan decision D9).

1. Apply M40, M41 and M42 in order, each with its own `db push --dry-run --skip-vault --agent no --output-format json`.
   Require `dryRun` true, `upToDate` false, exactly the expected migration file, and empty `seeds` and `roles`.
   With Avi's go, push each migration with `--skip-vault` and verify linked history before proceeding.
   See the [M42 release order](migrations.md#payments-m42-verified-locally-only).
2. Deploy `game-command`, `game-worker`, `payment-checkout`, `payment-webhook` and `payment-reconcile`. Verify the
   worker's `DEFAULT_EXECUTORS` holds `v3` alongside `v1` and `v2` so the first v3 boundary can run. Avi sets the
   required Edge and Vault secrets. Explicitly set the hosted `payment_settings.environment` to match Edge
   `PAYPAL_ENV` and keep checkout closed. Before switching environments, pause checkout, settle in-flight orders
   and review outstanding cases in the old environment. [Payments runbook](payments.md#checkout-and-prices)
3. Release the 2.0 client.
4. Get Avi's explicit go naming the rules switch.
5. Use a quiet window after `select count(*) from private.boundaries where status <> 'complete';` returns `0`.

Before the switch, run this read-only aggregate and record the result in the release record. It counts non-bot gladiators
whose v3 index league is above their current league.

```sql
select count(*)
from public.gladiators g
where not exists (select 1 from private.bots b where b.gladiator_id = g.id)
  and private.league_rank(private.index_league_v3(g.level, g.earned_points, g.peak_strength))
      > private.league_rank(g.league);
```

As the database owner, in a **READ COMMITTED** transaction (an autocommit statement is enough), run exactly once:

```sql
select private.switch_to_rules_v3();
```

Retain the returned JSON, `{"ok":true,"version":"v3","switchedAtMs":…,"replayed":false}`. The function locks the coordinator
(no boundary step runs meanwhile), sets `v2` inactive and `v3` active, advances the world revision once (the public copy of
the version follows at commit) and stores its result in `private.rules_switches`. A second call answers that stored result
with `"replayed":true` and changes nothing. SQLSTATE `55000` refuses an `open boundary`, an `unexpected rules version` (the
active version is not `v2`), a `missing v3` (M41 not applied) and an `unsupported transaction isolation`; a refusal changes
nothing. Diagnose it; never flip `private.rules_versions` by hand.

Readback (read-only): `select version, active from private.rules_versions order by version;` shows `v3` alone active;
`select rules_version from public.world_revision;` shows `v3`; `private.rules_switches` holds one row;
`select count(*) from public.attribute_resets;` equals the count of non-bot gladiators read just before the switch
(`select count(*) from public.gladiators g where not exists (select 1 from private.bots b where b.gladiator_id = g.id);`),
plus any created while the switch waited at the fence. Record the granted reset count in the release record.
A deadlock or foreign-key abort changes nothing; run it again (the grant
insert share-locks every gladiator row until commit, so a concurrent `select … for update` waits, a command locking two gladiators
can deadlock with it (40P01), and an account deletion committed meanwhile aborts it (23503)). The next boundary records
`v3`, while the jobs, snapshots and tournaments of earlier boundaries keep `v2` and complete with the v2 executors, so keep
`v1` and `v2` deployed. [Retained-rule procedure](#retained-rule-deployments)

Players notice nothing at the switch itself but the free attribute reset, which the 2.0 client offers from the next owner
read (My gladiator's Overview and Plan a build): a dungeon choice and a salvage sale answer the same under `v2` and `v3` (a
salvage sale prepared under `v2` that waits across the switch answers `unavailable` once and is prepared again). An open
older tab words the rules by its version until it is reloaded.

After the rules switch and the PayPal sandbox test pass, open live checkout only with Avi's explicit go. Verify that
the hosted environment matches the live PayPal configuration before enabling checkout.
[Sandbox test procedure](payments.md#fake-and-sandbox-environments)

### Exception: the launch feedback rules changed in place (M23)

The launch feedback (2026-10-25, [design](../superpowers/specs/2026-10-25-launch-feedback-design.md), "The change surface")
changes four `v1` rules in place, with no `v2`: Arena only in the evening (`RULES_V1.schedule.arenaPhases`), the tournament
at 18:40 UTC instead of 17:20 (`RULES_V1.tournament`), a market fee of at least 1 gold and a lowest listing price of 2. It is
Claude's call, stated to Avi with the design. It is safe only because no executor of a job that can be in flight at deploy
time reads any of them:
- the Arena part is checked when a schedule is saved (Edge `parseCommand` and SQL `planning_command`), never at a boundary;
- no tournament has ever formed (no schedule has used Arena), so no pairing, bout or settlement job holds the old hour;
- the fee and the price are checked in SQL when a listing is bought or created (`market_command`, M23).

Conditions, all required (plan Task 8):
1. Deploy outside Wednesday and Saturday 17:20–20:00 UTC, with no open boundary (hosted checks, `scheduler` / `boundaries
   open` = 0).
2. Right before `db push`, run the read-only check `scripts/launch-feedback-check.sql` as the database owner (one SELECT, one
   row; its header explains each column), through the Management API or pasted into the SQL editor:
   `npx supabase db query --linked --project-ref <ref> --file scripts/launch-feedback-check.sql`.
   If `arena_pickable_outside_evening`, `arena_in_saved_schedule_outside_evening`, `open_listings_below_2`,
   `tournaments_formed` or `open_boundary` is not 0, stop and ask Avi (his pre-approval covers the deploy as designed only).
   An Arena count here is what M23's backfill turns into Rest, but the design expected none.
   `arena_revisions_outside_evening_all_time` is information only: the backfill adds Rest revisions and removes none, so it
   never drops.
3. Deploy M23 before the Edge function ([migrations.md, M23](migrations.md#launch-feedback-evening-arena-the-day-save-and-the-1-gold-market-fee-m23),
   "Release"), then run the check again after the functions deploy. The same five columns must be 0. If one is not, stop and
   ask Avi. A non-zero Arena count then is a save that reached the previous Edge function and the previous `planning_command`
   while M23 was being applied. The remedy, with Avi's go: run the marked backfill span as the database owner, with no open
   boundary, then run the check again. The span is everything from `-- launch-feedback backfill: start` to
   `-- launch-feedback backfill: end` in `supabase/sql/16-launch-feedback.sql`, identical to M23's, one `do` statement. It
   is safe to rerun: it changes only what a boundary can still pick or the latest plan shows, and nothing the second time.

M23's backfill turns any morning or afternoon Arena a boundary could still pick into Rest, so a missed one cannot fail the
deploy. This exception covers these four rules only; any other rule change follows the steps above.

## Pausing and resuming the scheduler

pg_cron runs `cloudiator-coordinate` every minute and `cloudiator-cleanup` at minute 23. Both are inert while the scheduler is
disabled:

```sql
update private.scheduler set enabled = false where singleton;   -- pause
update private.scheduler set enabled = true  where singleton;   -- resume
select jobname, schedule, active from cron.job;                 -- both jobs present and active
```

While paused, nothing coordinates, dispatches, sweeps the market or cleans up; commands still work. A worker invoked by hand
still coordinates (`coordinate_work` does not read the flag), so do not invoke it while you want a full pause. After resuming,
catch-up processes the missed slots in order (at most 6 boundaries per tick), sweeps the expired listings once and returns
their items once; cleanup catches up hourly. Run the health check until `slotsBehind` is `0`. Do not unschedule the cron
jobs to pause: re-registration is a migration step.

## Posting a game message

Game messages (M25, [migrations.md](migrations.md#game-messages-notifications-the-look-change-and-fixed-builds-m25)) are
posted and hidden only by the database owner: `private.post_message` and `private.hide_message` may be executed by no client
role and not by `service_role`. On production they run through the linked CLI (`db query --linked`, the Management API, as the
read-only kits do), by Claude, **only after Avi's go in chat for that message**, like any production write
([deployment.md](deployment.md), ground rules). Each player-visible release adds posting its patch note to its release steps.

**Never before the client that shows messages is live** (the release's `game-command` Edge function and its Pages deploy, after
M25). A message counts as unread for every account whose gladiator is older than it, so one posted earlier would wait unseen,
and its **Change look** action needs the new Edge function. A gladiator created after a message sees it as read.

1. Write the one statement to a file outside the repository, for example `$env:TEMP\cloudiator-post.sql` (one statement per
   file: CLI 2.120.0's `db query --file` refuses several, AGENTS.md). Save it as UTF-8 without a byte-order mark (Windows
   PowerShell 5.1's `Set-Content -Encoding utf8` adds one), for example with
   `[IO.File]::WriteAllText($file, $statement, [Text.UTF8Encoding]::new($false))`. Dollar quotes keep apostrophes in the text
   as they are:
   ```sql
   select private.post_message(
     'patch-notes',                                      -- kind: patch-notes or admin
     $t$The title, 1 to 80 characters$t$,
     $t$The preview, 1 to 140 characters$t$,
     $b$[{"p": "A paragraph."}, {"li": "A bullet item."}]$b$::jsonb,  -- 1 to 20 blocks, {"p": text} or {"li": text}, at most 2,000 characters in all
     'change-look'                                       -- the action, or null for none
   ) as id;
   ```
   The text is shown to players word for word, as plain text: compare it with what Avi approved before posting.
2. After the linked-project check ([deployment.md](deployment.md), Part 2: `Get-Content -LiteralPath supabase\.temp\project-ref`
   prints production's ref) and Avi's go:
   `npx supabase db query --linked --project-ref <ref> --file $env:TEMP\cloudiator-post.sql`
   It answers the new message's id. The time is the database's at posting (`published_at_ms`, never back-dated). A bad kind,
   title, preview, action or body is refused by the table's constraints (SQLSTATE 23514) and stores nothing. The post raises
   the world revision, so open clients show the badge within one poll.
3. Several notes of one release are posted one after the other, oldest first, so the newest is on top (this patch: the launch
   note, then the look note, then the release note; spec "Settled after the builder check"). The first three notes were
   posted at the M25 release on 2026-10-29 (ids 1 to 3, in that order; release-evidence "Game messages, notifications, free
   look change, fixed builds, gold and bigger beds (M25), 2026-10-29").
4. Read back, read-only:
   `npx supabase db query --linked --project-ref <ref> "select id, kind, title, action, hidden, published_at_ms from public.game_messages order by id desc limit 5"`.

**Hiding a mistake** (after Avi's go):
`npx supabase db query --linked --project-ref <ref> "select private.hide_message(<id>) as hidden"` answers `true` when the
message was visible, `false` when it was already hidden or there is no such id. A hidden message stays stored and leaves every
list and count; its read marks stay and no longer count. Nothing deletes a message. To correct one, hide it and post the
corrected text as a new message.

Locally (a preview with representative messages), the same statements run as the owner through the psql fallback after the
container label check (ground rules above).

## Recording a patch

Every release records its patch on the server (M26; Patch A spec, "Patch numbers and the changelog"): the number, the title, the
release time and the patch note, and each feature, as `docs/CHANGELOG.md`'s section says them **word for word**. The menu under a
player's name shows the patch, Patch history lists them, and an open game whose build is behind the newest one offers a reload. A
release with new features takes the next second number (1.5); a fix-only release from `release` the next third number (1.4.1).
Every release gets a row, a fix too, with or without a patch note.

Patches are recorded only by the database owner: `private.record_patch(number, title, features, message_id)` may be executed by no
client role and not by `service_role`. On production it runs through the linked CLI, by Claude, **only after Avi's go in chat**,
like any production write ([deployment.md](deployment.md), ground rules).

**Never before the patch's client is live.** The open tabs learn the newest patch with their next revision read and offer a reload;
recorded earlier, the reload would bring the old client, and the notice would stay. Record the patch after the client's Pages deploy
is live and after its patch note is posted ("Posting a game message", which answers the note's id).

1. Finalize the patch's section in `docs/CHANGELOG.md` (its date in the heading, the "Built" and "Planned" sub-headings removed, the
   planned lines that did not ship taken out) and commit it with the release.
2. Write the statement: `node scripts/patch-statement.mjs <number> --message <note id>` (`--message` left out for a patch without
   a note). It reads the section from CHANGELOG.md, writes the one statement to `%TEMP%\cloudiator-patch-<number>.sql` (UTF-8
   without a byte-order mark) and prints its path. It refuses a number with no section, a section still in progress and a text
   holding `$t$` or `$f$` (the statement's own dollar quotes). Avi approves the statement with the patch note.
3. After the linked-project check ([deployment.md](deployment.md), Part 2: `Get-Content -LiteralPath supabase\.temp\project-ref`
   prints production's ref) and Avi's go:
   `npx supabase db query --linked --project-ref <ref> --file $env:TEMP\cloudiator-patch-<number>.sql`
   It answers the number. The release time is the database's at recording (`released_at_ms`, never back-dated). It refuses with
   SQLSTATE 23514 an empty list of features or one longer than 20, a number that is not above every recorded one, and a message that
   is not a visible patch note; a repeated number is 23505. The tables' constraints refuse a malformed number, a bad title (1-80
   characters) and a bad feature (1-240 characters). A refusal stores nothing.
4. Read back, read-only:
   `npx supabase db query --linked --project-ref <ref> "select latest_patch from public.world_revision"` answers the new number (the
   public revision read every client polls), and
   `npx supabase db query --linked --project-ref <ref> "select number, title, released_at_ms, message_id from public.patches order by sort_key desc limit 3"`
   shows the row.

**A correction** (a typo in a title or a feature) is a plain owner `update` of `public.patches` or `public.patch_features`, written
out and run the same way after Avi's go, with CHANGELOG.md corrected in the same commit. A patch is never deleted.

Locally, the same statement runs as the owner through the psql fallback after the container label check (ground rules above).

## Secret rotation

Names only; never print the values.
- **Database (Vault):** `game_worker_url` (the worker endpoint) and `game_worker_secret`, read by `private.dispatch_workers`.
  Without both, dispatch reports `unconfigured` and sends nothing.
- **Edge function secrets:** `GAME_WORKER_SECRET` (at least 32 characters; the worker refuses any request without it) and
  `GAME_ALLOWED_ORIGINS` (configuration, not a secret). Locally they live in the git-ignored `.env.edge.local`.
  `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected by the platform.

Rotating the worker secret on a live database (both sides must hold the same value): pause the scheduler, run
`node scripts/set-worker-secret.mjs --project-ref <ref>` from the worktree linked to that project (it generates a new value,
sets the Edge secret and both Vault secrets without displaying it, and confirms both Vault names), then resume and run the
health check as in step 5. It also serves after a restore, because it creates absent Vault names. The manual steps below are
the fallback when the script cannot run:
1. Pause the scheduler.
2. Generate a new value without displaying it into a private, git-ignored file outside the repository. Let node write the file,
   with its path as an argument: never redirect with `>`, which in Windows PowerShell 5.1 writes UTF-16LE that
   `supabase secrets set --env-file` cannot parse. (`wx` refuses to overwrite an existing file.)
   `node -e "require('fs').writeFileSync(process.argv[1], 'GAME_WORKER_SECRET=' + require('crypto').randomBytes(32).toString('base64url') + '\n', { flag: 'wx' })" <private file>`
3. Set the Edge secret from that file: `npx supabase secrets set --env-file <private file> --project-ref <ref>` (check the
   current `--help` first). The function picks it up on its next start.
4. Update Vault with the same value in the SQL editor:
   `select vault.update_secret((select id from vault.secrets where name = 'game_worker_secret'), '<value>');`
   `update_secret` changes an existing secret only: with no `game_worker_secret` row it updates nothing and reports no error,
   so check `select name, updated_at from vault.secrets where name = 'game_worker_secret';` shows the new time. The editor
   keeps query text in its history and in saved snippets. Run it in a new, unsaved query; never save it as a snippet;
   afterwards delete that query and its history entry, and clear the clipboard. Then delete the private file.
5. Resume the scheduler and run the health check: `overdue-jobs` must stay clear and `attempts24h` must grow. A mismatch shows
   as jobs that stop draining, not as a SQL failure.

The publishable key, the service-role key and the JWT secret are rotated in the hosting dashboard; afterwards update the
frontend build variable (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) and redeploy.

**After a restore, create both Vault secrets.** A restored database never carries Vault values (`vault.secrets` is in the
export exclusions), so it has no `game_worker_url` or `game_worker_secret` row and step 4's `update_secret` would silently
update nothing. `update_secret` is for rotation on a live database only. Pause the scheduler (the restored row keeps the
source's setting), then create both secrets by name in the SQL editor: the URL is the worker endpoint, and the secret is the
same value as the Edge function's `GAME_WORKER_SECRET` (if that value is not at hand, generate and set a new one with steps 2
and 3 first).

```sql
select vault.create_secret('<worker url>', 'game_worker_url');
select vault.create_secret('<worker secret>', 'game_worker_secret');
```

Follow step 4's editor rules for this query (new and unsaved, never a snippet, deleted with its history entry, clipboard
cleared, private file deleted). `select name from vault.secrets where name in ('game_worker_url', 'game_worker_secret');`
must list both names; then resume the scheduler and run the health check as in step 5. Without both secrets dispatch reports
`unconfigured` and sends nothing, which shows only as `overdue-jobs`.

## Weekly export and the restore check

Once a week (and before launch), export the hosted database to storage outside the free service, then prove the copy
restores. `.backups/` is git-ignored; keep the copies on encrypted storage the operator controls, because a backup contains
the players' accounts and their credential material, not only game state: `auth.users` with its password hashes, the
identities, and `auth.mfa_factors` with each factor's secret. Treat a backup like the database password.

### Export

```powershell
# Hosted: set CLOUDIATOR_EXPORT_DB_URL as in "Entering a connection string" (never an argument, never a command line), then
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/export-db.ps1 -Remote
Remove-Item Env:CLOUDIATOR_EXPORT_DB_URL
# Local stack (default):
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/export-db.ps1 [-OutDir .backups]
```

It writes `.backups/<UTC yyyyMMddTHHmmssZ>/`:
- `schema.dump`: `pg_dump --format=custom --schema-only` of the whole database (application, Auth and platform schemas).
- `data.dump`: `pg_dump --format=custom --data-only`, including `auth.users`.
- `manifest.json`: the git commit (and whether the tree was dirty), the server version, the applied migrations, the
  excluded table data, the row count of every public and private table plus `auth.users` (counted from the COPY rows of
  `data.dump` itself, so it describes exactly that file) and the SHA-256 of both dumps.

The tools are the PostgreSQL 17 `pg_dump`/`psql` inside the local container `supabase_db_Cloudiator` (label verified first),
so the local stack must be running even for a hosted export. In `-Remote` mode `scripts/operator-db.mjs` validates the URL
first, then runs `pg_dump` with only `PG*` variables (`docker exec -e PGHOST …` takes the values from the environment, never
from arguments) and discards libpq's error text, which names the host; a failure prints a short code
(`schema-dump-failed`, `data-dump-failed`, …). The remote mode has been exercised only up to the connection (an unreachable
host gives `schema-dump-failed` without printing it); Task 24 runs it against the hosted project. The schema and data dumps
are two `pg_dump` runs: export outside a deployment window so no migration lands between them.

**Excluded table data** (`EXPORT_DATA_EXCLUSIONS` in `scripts/restore-compare.mjs`, recorded in every manifest):
- `vault.secrets`: Vault ciphertext is bound to the source server's root key and would not decrypt elsewhere; create the
  two secrets by name after a restore ("Secret rotation", "After a restore, create both Vault secrets").
- `auth.sessions`, `auth.refresh_tokens`, `auth.mfa_amr_claims`, `auth.one_time_tokens`, `auth.flow_state`,
  `auth.saml_relay_states`: sign-in sessions, refresh tokens and short-lived sign-in flow tokens. They are bearer material
  with no game state, and the set is closed under its foreign keys. After a restore, players sign in again.

Export failure codes (exit `2`): `remote-needs-url`, `invalid-url` (and the other URL codes above), `remote-is-local` (a
loopback URL with `-Remote`: inside the container that host is the container itself, so use the default local mode), `backup-exists`,
`container-missing`, `container-not-verified`, `container-not-running`, `container-work-failed`, `exclusions-failed`,
`schema-dump-failed`, `data-dump-failed`, `facts-failed`, `copy-failed`, `manifest-failed`, `export-failed`. A failed run
removes the backup directory it created and its temporary files.

### Restore check

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restore-check.ps1 -Backup .backups/<stamp> [-Keep]
```

It restores the backup into a separate database named exactly `cloudiator_restore_check` inside the local container
`supabase_db_Cloudiator` (label `com.supabase.cli.project=Cloudiator` verified first). It refuses any other name (`-Database`
must be exactly that), drops and creates only that database, never touches the `postgres` database's data, roles or
extensions, never resets the stack and downloads nothing. Steps:
1. Verify the SHA-256 of both dumps against the manifest. A mismatch stops here with exit `1` and
   `{"ok":false,"code":"checksum-mismatch","checksums":{…}}`; nothing is restored.
2. `drop database if exists cloudiator_restore_check with (force)`, then create it from `template0`.
3. Restore the schema, then the data, each as one transaction with `psql -v ON_ERROR_STOP=1 --single-transaction` (any error
   stops and rolls back). The data loads with `session_replication_role = replica`, so no trigger or foreign-key trigger fires
   during the load; step 4 then checks every foreign key and guard explicitly.
4. `scripts/restore-invariants.sql` (read-only): the row count of every public and private table plus `auth.users`, and the
   invariants: settled slots unique per (character, slot), activity and receipt; every completed activity guarded by its
   settled slot; one ledger row per receipt and every ledger receipt present; wallets equal checkpoint plus ledger; every
   item names its owner, pending builds and open listings hold only their own character's items, one open listing per item;
   at most 90 items per character (bag-slot refunds keep items above the reduced capacity); season awards unique;
   no orphan under any public or private foreign key; the grant and ownership guard triggers present and no trigger disabled.
   For backups with Friends data, the audit checks relationship ownership and flags pending spar invites between blocked players.
   Kept spars between blocked players remain valid through their original seven-day expiry. The audit checks both frozen participants
   and the result guard. The report gives only counts and verdicts.
5. `scripts/restore-resume.sql` (it refuses to run in any database but `cloudiator_restore_check`):
   - **Structural replay** (`"replayCheck":"structural"`): it takes the coordinator lease exactly as
     `public.coordinate_work()` does, calls `public.advance_boundary(published_slot, token)` and releases the lease. It must
     answer `replayed`. For a published slot that function returns right after taking the coordinator row lock and reading
     the clock, before any phase or grant table, so this step only proves the checkpoint was restored and the lease and the
     function work; on its own it cannot show that no second grant happens.
   - **Guard probes** (`resume.probes`), each in a subtransaction that is always rolled back, on the latest settled slot at
     or below the published slot: a second settlement of that (character, slot) with a fresh activity and receipt must be
     refused by the `private.settled_slots` primary key (`primary-key`); deleting that settled slot must be refused by
     `guard_frozen` (`guard`); deleting an operation receipt must be refused by `guard_receipt` (`guard`). Anything else
     (`accepted`, `no-row`, or another SQLSTATE such as a foreign key's `23503`) fails the check. These probes are what show
     that the restored copy cannot grant a slot twice or lose its grant guards.
   - **Counts:** settled slots, receipts, ledger rows, items, awards and wallets before the replay and after the probes must
     be equal (`countsUnchanged`, `duplicateGrants: 0`, `lostItems: 0`).
6. Drop `cloudiator_restore_check` (unless `-Keep`; drop it later with the same `drop database … with (force)` statement,
   that exact name only), then print the report: `counts`, `mismatches`, `checksums`, `invariants`, `resume`,
   `duplicateGrants`, `lostItems`, the excluded entries and the database state. Exit `0` when everything matches, `1` when a
   check fails.

**The one exclusion list** (`RESTORE_EXCLUSIONS` in `scripts/restore-compare.mjs`; nothing else is ever left out, and no
error is suppressed): pg_cron can only be created in the database named by `cron.database_name` (`postgres`), so
`CREATE EXTENSION pg_cron` fails in `cloudiator_restore_check` with "can only create extension in database postgres". The
restore therefore leaves out exactly: the `pg_cron` extension and its comment, the `cron` schema's ACL (and the schema and its
comment if a dump lists them), and every entry inside the `cron` schema: its function and table ACLs, default privileges, the
`cron.job` schedule and `cron.job_run_details` data, and the two sequence values. The local run left out 15 schema entries
and 4 data entries. The schedules stay in the backup; a restore into a real `postgres` database (Task 24) keeps them.
`pg_net`, `supabase_vault`, `pgcrypto`, `uuid-ossp` and `pg_stat_statements` restore normally.

Restore-check failure codes (exit `2`): `database-not-allowed`, `backup-missing`, `manifest-missing`, `manifest-invalid`,
`file-missing`, `json-invalid`, `container-missing`, `container-not-verified`, `container-not-running`,
`container-work-failed`, `copy-failed`, `drop-failed`, `create-failed`, `list-failed`, `exclude-failed`, `sql-failed`,
`schema-restore-failed`, `data-restore-failed`, `invariants-failed`, `resume-failed`, `restore-check-failed`, and the
comparison module's own codes: `usage` (`scripts/restore-compare.mjs` was called with the wrong arguments, so the scripts in
the checkout do not match: use a clean checkout), `verify-failed` (the checksum step failed otherwise, for example on a backup
file it could not read: check the files' permissions, then rerun) and `compare-failed` (the report step failed otherwise, for
example on a work file it could not read: rerun the check). On a failure the script still drops the database (unless
`-Keep`) and removes its temporary files. A failed schema or data restore leaves psql's own error text on the console, and
that text can echo row values, for example `Failing row contains (…)` with an `auth.users` row: read it on the operator's
console only and never paste it into an issue, a chat or a log.

The resume status (`resume.status` in the report) must be `replayed`; any other status fails the check with exit `1`:
- `not-replayed`: the lease was taken but `advance_boundary` refused, and `resume.result` carries its code. `invalid` means
  the published slot is ahead of this machine's clock: correct the clock and rerun the check on the same backup. For any
  other code, do not trust the backup: run the health check on the source and export again.
- `no-published-slot`: the source never published a boundary, so there is nothing to replay. Locally, seed a world first
  ("Seeding a local world for the check" below). For the hosted database, enable the scheduler (after the season epoch),
  wait until the health check shows `slotsBehind` `0`, and export again.
- `lease-held`: the copy carries an unexpired coordinator lease, because the export caught a coordinator run (a lease lasts
  120 s). Rerun the check on the same backup two minutes later; if it persists, this machine's clock is behind the source's.

If a check fails, do not trust that backup: run `scripts/restore-invariants.sql` against the source inside a read-only
transaction to see whether the source itself violates the invariant, fix that first, and export again.

**What the check proves and what it does not.** It proves the files are intact, every row came back, the invariants hold in
the copy, the restored checkpoint is published and replays structurally, and the grant guards (the settled-slot primary key,
`guard_frozen` and `guard_receipt`) refuse a second settlement and a deletion in the copy. The replay alone is not that
proof; the guard probes are. It is a separate database in the
local cluster, so roles come from that cluster and pg_cron is absent. Restoring the hosted service itself (a new project,
migrations, the data, the Vault secrets, the cron jobs) is ["Hosted restore"](#hosted-restore) below.

**Seeding a local world for the check.** A fresh local database has no published boundary to replay. Build a small real world
first with `npm run test:db -- tests/db/restore-world.test.ts` (four characters, an open listing and a catch-up through
boundary 1009 that closes season 1); that file deliberately leaves its world in place. Follow the database-test rule in
`docs/operations/verification-gates.md`.

### Hosted restore

Task 24.10. When the hosted project is lost or damaged, rebuild it from the newest backup whose restore check passed. The data
goes into a **new** project at exactly the backup's migrations; `scripts/restore-hosted.ps1` refuses any project that
already has an account, an identity, a character, a season epoch or the scheduler on, or whose migrations differ from the
backup's, so it cannot overwrite a live database. The roles, the platform schemas, the migration history and both cron
schedules come from `db push`, not from the backup. Nobody signs in to the new project before step 3: a sign-in creates an
account, and the restore then refuses.

1. **New project [Avi]** ([deployment checklist](deployment.md), Part 2): create it, the Data API, Auth and the Google
   client. A new project has a new URL: the Google client needs the new authorized domain and redirect URI, and the client a
   new build with the new Pages variables (step 5).
2. **The backup's migrations [Claude after Avi's go].** Push from a worktree at the backup's commit (`manifest.json`
   `commit`), never from a newer checkout, whose extra migrations would make the restore refuse with `migrations-mismatch`:
   `git worktree add <path> <commit>`, then `npm ci` there (its lockfile pins that commit's CLI; without it `npx` would
   offer an unpinned download), check that its `supabase/migrations` holds exactly the manifest's `migrations` versions,
   have Avi link that worktree to the new project, then `db push --dry-run` and `db push` from it (Part 2, "Migrations";
   the line-endings check first).
3. **The data [Avi].** Copy the project's CA into the local container as for the export
   (["Connections and TLS"](#connections-and-tls)), set `CLOUDIATOR_RESTORE_DB_URL` at the secure prompt
   (["Entering a connection string"](#entering-a-connection-string)) plus `?sslmode=verify-full` (the session pooler if the
   direct host fails), then:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restore-hosted.ps1 -Backup '<private folder>\backups\<stamp>'
   "exit $LASTEXITCODE"
   Remove-Item Env:CLOUDIATOR_RESTORE_DB_URL
   ```
   It verifies the checksums, reads the project's facts (`scripts/restore-hosted-facts.sql`), keeps the data dump's listing
   to the public and private tables and sequences plus `auth.users` and `auth.identities` (`HOSTED_RESTORE_DATA` in
   `scripts/restore-compare.mjs`; a line it cannot read stops it), and loads them in one transaction:
   `scripts/restore-hosted-before.sql` (the refusal again, the game's triggers off, the rows the migrations seeded
   truncated), the data, `scripts/restore-hosted-after.sql` (the triggers on, the scheduler off). The hosted `postgres` may
   not set `session_replication_role` (permission denied on the bench, 2026-10-24), so the restore check's replica mode is
   not used; foreign keys stay checked, in the dump's own order. Then `scripts/restore-invariants.sql` and the facts run on
   the project.
   - Exit `0`: every table's rows equal the manifest's, `auth.identities` equals the dump's own rows, every invariant holds
     and the scheduler is off.
   - Exit `1`: the load committed, but a check after it failed or differed (the report, or `{"ok":false,…,"loaded":true}`).
     The project is no longer new: do not open the game; restore again into another new project.
   - Exit `2`: refused or failed before or during the load, which rolled back, so the project is as `db push` left it
     (`target-not-fresh`, `migrations-mismatch`, `checksum-mismatch`, `facts-failed`, `data-restore-failed`, and the URL
     and container codes of the export). A failed load adds `at`: psql's own file, line and SQLSTATE, never row text. A
     `data-restore-failed` without `at` can mean the connection dropped, possibly during the commit: before anything else,
     run `scripts/restore-hosted-facts.sql` in the SQL editor; 0 accounts and no epoch means the load rolled back.
   To investigate a load failure away from the hosted project, repeat it locally as in "Tested locally" below (the restore
   check loads as a superuser in replica mode, so it does not exercise this path). **Paste:** the exit line, `ok`, `counts`,
   `identities`, `mismatches`, `leftOut.entries`, and `at` on a failure. Left out, and reported: the other sign-in tables
   (audit log, MFA, OAuth, SSO, WebAuthn and Auth's own migration history), the platform's tables and the cron schedules
   (the new project's own stay). Players sign in again; their Google identity lands on the restored account.
4. **Later migrations [Claude after Avi's go].** If the release commit has migrations after the backup's, push them from
   the release worktree (re-linked by Avi) with Part 2's "Migrations" and "Parity"; they transform the restored data as on
   the live database. Then remove the backup-commit worktree.
5. **The rest of Part 2, roles as labelled there,** in Decision 2's order: the Edge secrets (on a new project
   `set-worker-secret.mjs` creates both Vault names, never `update_secret`; ["Secret rotation"](#secret-rotation)), the
   functions, the probes, the Pages variables and the client. For a live payments target, run the owner-only provenance
   audit in the [payments runbook](payments.md#checkout-and-prices) after applying SQL53 and before opening game or
   payment traffic. This also covers a restored backup whose database settings still point to a test environment.
6. **The scheduler [Avi]:** the restored season epoch stays; enable with the deployment checklist's Activation step 4
   statement (the epoch and both Vault names must exist), then `select private.cleanup_tick();`.
7. **Health:** the health check until `slotsBehind` is `0`. Catch-up replays every boundary since the backup at up to 6 a
   minute, then cleanup catches up hourly (["Free-tier pausing"](#free-tier-pausing)).

Tested locally (2026-10-24): the Task 22.4 restore world exported through `host.docker.internal`, the local database reset
to its 22 migrations (`db reset --local --no-seed`), then the restore through `host.docker.internal`: exit 0, every table's
rows and `auth.identities` equal, every invariant held, the triggers enabled, the scheduler off, both migration-made cron
jobs present; a second run refused with `target-not-fresh`. The local `postgres` is not a superuser either.
`tests/db/restore-hosted.test.ts` runs the facts, the refusal and the trigger handling in rolled-back transactions. The
bench rehearsal (deployment checklist, 24.10 step 5) is the hosted test.

## Free-tier pausing

The free tier can pause a project that looks inactive. pg_cron's own traffic runs inside the database and is not a guarantee
that the project counts as active; do not rely on the scheduler to keep it awake. A paused project serves nothing: the health
check fails with `connection-failed` and players cannot load the game.
- Check the project's status in the hosting dashboard during the weekly export and the daily health check. Which traffic
  counts as activity is the host's rule, not ours. Checked at Task 24.12 (2026-10-27, Supabase
  [Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing)): a free project pauses after about a
  week without enough user database activity; real requests from the app and opening the project in the dashboard count,
  and a warning e-mail comes first. Paid plans do not pause. Re-read that page if the warning e-mail arrives.
- **Launch policy (Avi, plan question 11, 2026-10-20):** accept pausing and no automatic backups on the free tier, covered
  by the daily health check and the weekly export, with no automatic upgrade. If the warning e-mail arrives, open the
  project in the dashboard and tell Avi; moving to a paid plan is his decision.
- After a restore from pause, run the health check. Catch-up processes the missed slots in order (tested in
  `tests/db/recovery.test.ts`), sweeps the listings that expired during the pause once and returns their items once; cleanup
  catches up hourly. Expect `boundary-behind` and possibly `cleanup-backlog` until it has caught up.
- A long pause (weeks) means a long catch-up at 6 boundaries a minute (a week is 126 slots, about 21 minutes); Avi
  accepted that for launch.

## Budgets in the hosting dashboard

Cloudiator’s planning budgets for the free tier are 500 MiB of database space (warning at 400 MiB), **3 GB monthly egress** and
**300,000 monthly Edge Function invocations**. The health report covers database size (`resources`, the `database-size` alert).
The Edge runtime omits per-request CPU (`cpu: "not available"`). Read egress, invocations and current plan allowances in the dashboard. [Supabase pricing](https://supabase.com/pricing)

- Open the organization's usage page in the Supabase dashboard for the current billing cycle.
- **Egress:** compare the cycle's total with 3 GB, and the daily trend with 3 GB divided by the days in the cycle (about
  100 MB a day). A sudden rise usually means a client polling too often or large replays being read.
- **Edge Function invocations:** compare with 300,000 (about 10,000 a day). Dispatch sends at most 5 worker invocations a
  minute (`private.scheduler.max_dispatch_per_minute`, at most 7,200 a day) and only for claimable work; the rest is player
  commands. If the trend crosses the daily share, lower `max_dispatch_per_minute` (1–5) and check for clients retrying commands.
- Record the three numbers with each weekly export.

### Weekly 2.0 capacity check

With each weekly production export, record the date, the number of human players with a gladiator, and the physical database
size. Read `resources.databaseBytes` from the production health check. [Health check](#health-check)

For the player count, Avi runs this read-only aggregate in the production SQL editor. Each account has one gladiator and
the filter excludes the game’s bots.

```sql
select count(*) as human_players
from public.gladiators as gladiator
where not exists (
  select 1
  from private.bots as bot
  where bot.gladiator_id = gladiator.id
);
```

Compare both totals with the previous week. When the game reaches roughly 40 human players or the physical database nears the 400 MB warning (400 MiB, 419,430,400 bytes), show Avi the readings and seek his explicit go for Supabase Pro, which starts at about $25/month. [2.0 capacity decision](release-evidence.md#20-capacity-at-200-players-2026-11-30) · [Supabase pricing](https://supabase.com/pricing)

## Release access audit

Task 23.1 (M17; `docs/operations/migrations.md`, "Task 23.1"). `scripts/access-audit.sql` is one SELECT over the catalog and
changes nothing. Each row is `section | object | grantee | privilege | detail`: every privilege PUBLIC, anon, authenticated and
service_role hold on the relations, columns, sequences, functions and schemas of `public` and `private`; the default
privileges of the role that owns those objects; role memberships; every policy (its detail is `permissive` or `restrictive`
and `md5:` of its USING and WITH CHECK expressions, so a changed policy body changes the row); any table without row
security, view without `security_invoker`, materialized view, SECURITY DEFINER function or function without
`search_path=""`; and, in the `platform-default` and `database` sections, the platform's own settings. Only policy rows
have a detail. A finding row names a view's options or a function's settings, never their values (Task 24.1). The file's
header describes each section. It needs PostgreSQL 17 (MAINTAIN). `tests/db/access-matrix.test.ts` holds the expectations.

Run it after deploying M17, after any later migration and before launch. The comparison needs no connection string, key or
password, and the two CSV files hold only catalog names, privileges and hashes. Work in Windows PowerShell, in the
repository root, one step after another:
1. **A work folder outside the repository**, new for this run:
   ```powershell
   $work = Join-Path ([IO.Path]::GetTempPath()) ('cloudiator-audit-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ'))
   New-Item -ItemType Directory -Path $work | Out-Null
   ```
2. **Local reference.** On the local stack, at the commit being deployed, with `migration list --local` showing the same
   migrations as the hosted project and no SQL source applied since the last `db reset --local --no-seed --yes` (a reset
   guarantees both and deletes local data), after the label check. `Set-Content -Encoding utf8` is used because `>` in
   Windows PowerShell 5.1 writes UTF-16.
   ```powershell
   (docker inspect -f '{{json .Config.Labels}}' supabase_db_Cloudiator | ConvertFrom-Json).'com.supabase.cli.project'   # must print Cloudiator
   'select current_schemas(false);' | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -At   # {public,extensions}
   Get-Content scripts/access-audit.sql -Raw | docker exec -i supabase_db_Cloudiator psql -U postgres -d postgres -v ON_ERROR_STOP=1 --csv |
     Set-Content -Encoding utf8 -LiteralPath (Join-Path $work 'local-access-audit.csv')
   "psql exit $LASTEXITCODE"                                                                                   # must print psql exit 0
   ```
3. **Hosted.** In the hosted SQL editor, as the database owner, run `select current_schemas(false);` and check that it prints
   the same schemas as step 2. The policy hashes come from deparsed expressions, which qualify names by the session's search
   path, so a different path changes every policy hash, not one. `current_schemas` lists the existing schemas the path
   resolves to; `show search_path` prints its text, which can differ in form while resolving to the same schemas (locally,
   observed 2026-10-20, it reads `"\$user", public, extensions`, with a stored backslash). Then, in a new query, run the whole
   of `scripts/access-audit.sql` (if the editor offers a row limit, choose none) and download the result as CSV into `$work`
   as `hosted-access-audit.csv`.
4. **Read both files.** `Import-Csv` reads a field the same way however the export quoted it:
   ```powershell
   $row = { '{0} | {1} | {2} | {3} | {4}' -f $_.section, $_.object, $_.grantee, $_.privilege, $_.detail }
   $local = @(Import-Csv -LiteralPath (Join-Path $work 'local-access-audit.csv') | ForEach-Object $row)
   $hosted = @(Import-Csv -LiteralPath (Join-Path $work 'hosted-access-audit.csv') | ForEach-Object $row)
   foreach ($name in 'local', 'hosted') { (Get-Content -LiteralPath (Join-Path $work "$name-access-audit.csv") -TotalCount 1) }
   "local: $($local.Count) rows; hosted: $($hosted.Count) rows"
   ```
   Both header lines must be `section,object,grantee,privilege,detail` (with or without quotes) and both counts above zero;
   otherwise the export is not the audit's, so download it again.
5. **Compare** them as sets of rows, case-sensitively, and list the differences by section:
   ```powershell
   $diff = @(Compare-Object -CaseSensitive $local $hosted | Sort-Object InputObject)
   $diff | ForEach-Object { '{0} {1}' -f $(if ($_.SideIndicator -eq '<=') { 'local only: ' } else { 'hosted only:' }), $_.InputObject }
   $diff | Group-Object { $_.InputObject.Split('|')[0].Trim() } | ForEach-Object { "$($_.Name): $($_.Count)" }
   $findings = 'rls-disabled', 'not-security-invoker', 'materialized-view', 'security-definer', 'search-path'
   @($local + $hosted) | Where-Object { $findings -contains $_.Split('|')[0].Trim() }                          # must print nothing
   ```
   - Any difference in `relation`, `column`, `sequence`, `function`, `schema`, `default`, `membership` or `policy`, or any row
     in a finding section (`rls-disabled`, `not-security-invoker`, `materialized-view`, `security-definer`, `search-path`)
     on either side, blocks the release until it is explained and fixed by a new migration.
   - A difference in `platform-default` or `database` is the hosted platform's state: record it in the release evidence and
     check that it touches nothing of ours.
6. **Record and clean up.** Record the two counts and every difference line in the release evidence, then remove the folder:
   `Remove-Item -LiteralPath $work -Recurse`.

Expected platform rows (accepted exception E; the local replay shows exactly these):
- `platform-default supabase_admin:<schema>:tables|sequences|functions` for `public`, `graphql`, `graphql_public` and
  `supabase_functions`: anon, authenticated and service_role receive every table privilege, SELECT, UPDATE and USAGE on
  sequences, and EXECUTE on functions. postgres cannot alter them, and nothing of ours is created by supabase_admin.
- `platform-default postgres:storage:tables|sequences|functions`: the same grants, in the platform's `storage` schema, where we
  create nothing.
- `database postgres`: CONNECT and TEMPORARY for PUBLIC (and therefore for anon, authenticated and service_role). No client role
  may CREATE.
- Also expected outside the platform sections: `schema public PUBLIC USAGE` (PostgreSQL's default), and service_role's pinned
  privileges (exception D: MAINTAIN on the eight M01 owner tables, MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on
  `owner_state`, and its `public` table and sequence defaults).
- Policy rows: every policy of ours is `permissive`, with command SELECT for anon and authenticated (`player_read` and
  `due_read` on the open projections, `owner_read` on owner data, which filters by `auth.uid()`) or ALL or SELECT for
  service_role (`backend_only`). Each `md5:` must equal the local reference's.

Not yet run against a hosted project (none exists before Task 24); Task 24 verifies the export format and the comparison.
Rehearsed locally in Task 24.1: steps 1, 2, 4, 5 and 6 with a "hosted" file made from the local one, re-quoted, with one row
changed and one added; step 5 listed exactly those three lines.

## Schema fingerprint and hosted checks

Task 24.1 (plan Decision 1). Two more read-only files, each one SELECT, for the hosted steps of Task 24; each file's header
lists its sections and how to run it (the hosted SQL editor as the database owner, no row limit, downloaded as CSV; or
locally through the container after the label check). Neither prints a secret, key, token or email.
- `scripts/schema-fingerprint.sql`: one `line` per function, relation, column, policy, trigger, constraint, index, schema ACL,
  default ACL and cron job, plus the seed counts. It is the fingerprint the migration replays compared since Task 13, with one
  caveat: since Task 24.1 its `fn`, `rel` and `cron` lines print names and md5 hashes (a function's settings and a view's options
  as their names and an md5 of their values, a cron job's command as an md5), so compare it only with an output of the same
  script, never with a scratch copy's lines from before. Compare the hosted output with a clean local replay of the same commit
  right after `db push`, as sets of lines (step 4 above reads a `line` column the same way), with the same
  `current_schemas(false)` on both sides.
- `scripts/hosted-checks.sql`: `section | item | value` rows for migration parity (and whether the database carries the bench
  marker: `absent`, or `present (comment)` or `present (schema)`, never any other comment text), the scheduler and epoch, dispatches per
  scheduled minute, job-attempt durations per kind, boundary publication latency, pg_net response codes, duplicate grants,
  one character per account and the trade fee and owner checks.
`tests/db/hosted-checks.test.ts` runs both inside a read-only transaction. Neither has been run against a hosted project yet:
the hosted owner's privileges on `vault.secrets`, `auth.users`, `auth.identities`, `net._http_response` and `cron.job` are
untested.

## Running the deployed checks

Task 24.2 (plan Decisions 1, 8 and 9). `tests/browser/deployed.spec.ts` checks the public origin with its own config,
`tests/browser/playwright.deployed.config.ts`; the release gate's config ignores it, so `npm run verify` never runs it. The
per-project deployment checklist (`docs/operations/deployment.md`, Tasks 24.5, 24.6 and 24.8) says when to run which set. No
check signs in or sends a credential: the worker is asked without its secret, and the Data API and Auth are asked anonymously
with the publishable key the deployed bundle carries (public by design; kept in memory, never printed; traces are off).

```powershell
$env:CLOUDIATOR_DEPLOYED_ORIGIN = 'https://cloudiator.pages.dev'        # required: the config refuses to load without it
$env:CLOUDIATOR_SUPABASE_ORIGIN = 'https://<project>.supabase.co'      # for connectSrc, cors, anonDenied, authProvidersGoogleOnly
npx playwright test --config tests/browser/playwright.deployed.config.ts --grep-invert '@attested'   # the automatic checks
npx playwright test --config tests/browser/playwright.deployed.config.ts                             # all, after the journey
```

Never pass `--trace` (in any form) or open the UI mode (`--ui`, which always records one): a trace records every request's
headers, the probes' `apikey` included, into `test-results/`. A flag would override the config's `trace: 'off'`, so the config
refuses to load with either (Task 24.2b). Any publishable key in a console error, an uncaught exception or a failed request's
message is masked as `<publishable key>` before it is printed.

After the list reporter's summary, the config's evidence reporter (`tests/browser/deployed-reporter.ts`, Task 24.2b) prints a
block `Deployed evidence (one line per check):` with one line for each check that ran, passing or failing, for the release
evidence. The list reporter shows no annotations, which hold the same text. The lines hold counts, statuses, codes, origins
and our own header values only:
```text
deployed evidence | desktop | fixedRoutesReload | 5 of 5 routes loaded and reloaded with 200; problems 0; favicon: /favicon.ico answered 404 on <n> loads (recorded, not failed)
deployed evidence | desktop | securityHeaders | connect-src origin https://<project>.supabase.co; 6 paths checked against _headers; 0 problems
deployed evidence | desktop | connectSrc | connect-src exactly 'self' https://<project>.supabase.co on 5 of 5 routes
deployed evidence | desktop | compression | <n> of <n> responses br or gzip
deployed evidence | desktop | cors | site preflight 204 (grant the site, Max-Age 7200); foreign preflight 403 (no grant); worker without its secret 401 unauthenticated
deployed evidence | desktop | anonDenied | 22 of 22 anonymous probes refused as expected
deployed evidence | desktop | authProvidersGoogleOnly | GET /auth/v1/settings 200; Google only, sign-up open
deployed evidence | desktop | shippedAssetsClean | scanned <n> assets, <m> of them JavaScript; 0 problems
```
The phone, `mobile`, has its own `fixedRoutesReload` line, and each attested check's line lists its values. `fixedRoutesReload` and
`securityHeaders` count a status other than 200, a page that does not render and a failed crawl among their problems, so
their line always prints (fix round 1). When the bundle carries no single publishable key, `anonDenied` and
`authProvidersGoogleOnly` give that as their line; any other check that stops before it measures anything (an unset
variable, a failed crawl) has no line, and its error names the cause. Copy the block into the release evidence.

- **Automatic** (`@automatic`): `fixedRoutesReload` (desktop and phone: each fixed route loads and reloads with 200 and no
  console error; a 404 for `/favicon.ico` is recorded, not failed: the site has no icon), `securityHeaders` (each route and a
  `/_next/static/` chunk carry exactly what the generated `_headers` gives that path), `connectSrc` (exactly `'self'` and the
  project), `compression` (every route's HTML and crawled chunk `br` or `gzip`), `cors` (the command preflight from the site:
  204 or 200, exactly the site's grant, never `*`, `Access-Control-Max-Age: 7200`; from another origin 403 with no grant; the
  worker without its secret 401 `unauthenticated`), `anonDenied` (22 anonymous probes from `tests/db/access-matrix.test.ts`
  that change nothing even if granted: backend-only and owner RPCs with null arguments, empty inserts, an update and a delete
  filtered on `is.null` of a NOT NULL primary-key column, and the unexposed `private` schema, a table read and a call of the
  STRICT `schedule_effective_slot` with null arguments; M25 added five of them: the RPCs `change_appearance`,
  `read_message` and `see_notifications` with null arguments, an empty insert into `game_messages`, and `private.post_message`
  through the unexposed `private` schema (so run the deployed checks only after M25 is on the project); M26 (patch 1.4) added three:
  empty inserts into `patches` and `patch_features`, and `private.record_patch` with null arguments through the unexposed `private` schema
  (so run them only after M26 is on the project); no function that acts without arguments, such as `cleanup_tick`, is
  called; `tests/deployed.test.ts` checks these rules against the migrations), `authProvidersGoogleOnly` (`/auth/v1/settings`: Google alone, sign-up open),
  `shippedAssetsClean` (the release scan's patterns, `scripts/release-scan.mjs`, over every asset the routes reference or load).
  Every page runs under the CSP-violation listener.
- **Attested** (`@attested`, Decision 8): after the real journey, Avi runs `scripts/hosted-checks.sql` and pastes the sanitized
  rows; set each variable from its row (a check fails, naming the variable and row, until it is set):
  `CLOUDIATOR_ATTEST_NEW_ACCOUNT_CHARACTERS` (`characters / account <hash>` of the new account, expected 1),
  `CLOUDIATOR_ATTEST_BOUNDARIES_COMPLETED` (`boundary-latency / last 24 h boundaries`, at least 1),
  `CLOUDIATOR_ATTEST_BOUNDARIES_OVER_120S` (0), `CLOUDIATOR_ATTEST_DUPLICATE_GRANTS` (`duplicate-grants / total`, 0),
  `CLOUDIATOR_ATTEST_TRADE_OWNERS` (the trade's `trades / sale <hash>` owners, 1), `CLOUDIATOR_ATTEST_TRADE_FEE_CORRECT`
  (its `fee right`, true).

**Local stand-in** (Task 24.2): serve an export with `scripts/serve-static.mjs` on a free port and point
`CLOUDIATOR_DEPLOYED_ORIGIN` at it, with `CLOUDIATOR_SUPABASE_ORIGIN=http://127.0.0.1:54321`. Expected to differ from hosted:
`compression` fails (the local host does not compress); `cors` fails (the local Kong gateway answers every preflight itself
with `*` and no Max-Age, before the function); `connectSrc` fails on the browser-test export (built without a project URL);
`anonDenied` and `authProvidersGoogleOnly` fail (a local build carries no publishable key), and the latter would also find
Google off. `fixedRoutesReload` fails on the `__next.*.txt` prefetch 404s (Task 23.5 M7) until that triage lands.

## Bench seed

Task 24.2b (plan Decision 4). The temporary bench project ("cloudiator-bench") gets its characters before activation: the
world for the 50-actor phone test (24.11) and the hosted 50-character boundary benchmark (24.9, all-expedition schedules like
Task 23.3's worst case). `scripts/bench-seed.mjs` writes the SQL on this machine, without any connection or credential, and
Avi runs it once in the bench project's SQL editor. It holds no password, key, token or real identity.

**When.** After the bench's migrations (24.4) and before its activation (24.7: the season epoch and the scheduler). Production
is created only after the bench is seeded (Decision 4), and the seed never runs there: an empty production project before
activation looks like an empty bench in every other way, so the seed refuses any database that a separate, bench-only step
has not marked as the bench (fix round 1).

1. **Mark the bench** (bench only, never production; the seed file never does this itself). In the SQL editor of the project
   whose name is `cloudiator-bench`, try the database comment first, since it creates no object:
   ```sql
   comment on database postgres is 'cloudiator-bench';
   ```
   If it is refused (`must be owner of database postgres`: the hosted owner may not own the database), create the marker schema
   instead; either marker suffices, and neither appears in `scripts/access-audit.sql` or `scripts/schema-fingerprint.sql`, which
   read `public` and `private` only:
   ```sql
   create schema cloudiator_bench_marker;
   ```
2. **Generate** the file in any worktree at the commit being rehearsed (Node 22.19, the project's version):
   ```powershell
   node scripts/bench-seed.mjs        # 50 characters, seed "bench": writes bench-seed.sql in the repository root (git-ignored)
   ```
   It prints the path, the count, the seed and the file's SHA-256, nothing else. The same options always write the same bytes
   (`--count 1-200`, `--seed`, `--out <file>` change them).
3. **Run** it: in the same project's SQL editor, a new query; paste the whole file and run it.
4. **Paste back** the one result row, counts, slot numbers and the seeding time only:
   `bench_accounts 50, accounts 50, characters 50, all_expedition_schedules 50, epoch_set false, scheduler_enabled false,
   all_expedition_from_slot <slot>, seeded_slot <S>, seeded_at_utc <YYYY-MM-DD HH:MI UTC>, first_member_boundary <S + 1>`.
   Record `seeded_slot` and `seeded_at_utc` in the release evidence: they date the window below. Every slot from
   `all_expedition_from_slot` on is an expedition for every character.
5. **A refusal** reads `bench seed refused: …` and saves nothing. Its reasons: `this database is not marked as the bench` (step 1
   was not done here: if this is the bench, mark it; if it is not, stop), and, each with a count, `accounts that are not bench
   seed accounts` (not the new bench project: stop), `bench seed accounts (already seeded)` (it ran before: nothing to do),
   `characters`, `the season epoch is set` and `the scheduler is enabled` (activation came first: the bench needs a new project
   or `db reset --linked`, Avi's call). Paste the message; it holds counts only. Any other failure also saves nothing (one DO
   block): `… schedule edit of Bench NNN failed: processing` means a slot boundary passed during the seed (run it again);
   `permission denied for table users` or `… identities` means the hosted owner may not write Auth rows (stop and report; there
   is no fallback without a new decision).

**The bench's season epoch (Task 24.7 on the bench).** Set it **at most at `first_member_boundary`**, even if that slot has
already passed. Creation records the creation slot as each character's processed slot, the coordinator starts at
`min(processed_slot_index) + 1`, and a boundary with members before the epoch waits for it (`wait_reason` `epoch`) forever: the
epoch cannot be changed once set (its row is guarded), so a later epoch stalls the bench for good. The rule "the epoch is the
next full slot, never in the past" applies only to the empty production project, which has no characters. Activate the bench
soon after seeding: the coordinator replays every boundary from `first_member_boundary` to the present, up to 6 a tick, before
it publishes the current one.

**Production must carry neither marker.** In production's parity step (24.4), the `bench marker` row of the `parity` section of
`scripts/hosted-checks.sql` must read `absent` (Task 24.2c). The fallback, if that kit cannot run, is this query as the database
owner, which must print `false`:
```sql
select coalesce(shobj_description((select oid from pg_database where datname = current_database()), 'pg_database'), '') = 'cloudiator-bench'
  or to_regnamespace('cloudiator_bench_marker') is not null as marked_as_bench;
```

What it creates, per character: an owner account inserted directly into `auth.users` and `auth.identities` (no SQL function of
the Auth server creates one, and every game table that names an owner references `auth.users`), shaped like the local
fixtures' accounts, with an address on the reserved `.invalid` domain (`bench-001@bench.invalid` and so on), an empty password
and a Google identity whose provider id is the account's UUID, which never equals a Google account's numeric subject; then,
through the game's own functions in the Edge handler's order, the rate checks (which record the owner's activity signal),
`create_gladiator` with the Edge function's prepared input, and two `edit_schedule` commands that put the morning and the
evening on Woodland (the afternoon already is). Classes rotate and allocations vary; endurance is 2 everywhere (104 stamina),
so each character goes on three expeditions, then rests once, all in step: three of every four boundaries follow an
all-expedition slot. The SQL takes an advisory lock and checks the marker and every other refusal before it writes anything.

Afterwards the accounts and characters stay until Avi deletes the bench project (24.12); none can sign in. Their owners'
activity signal is the seeding time (`seeded_at_utc`), and a character whose owner sends no signal for 14 days rests at home
(Task 23.8), so run 24.9's benchmark and 24.11's phone test within 14 days of `seeded_at_utc`.

Tested locally: `tests/db/bench-seed.test.ts` applies the generated file, as the SQL editor would (all statements in one
request), inside a transaction that first empties the local database, marks it (the comment, or the marker schema in one case;
both are transactional) and always rolls back: 50 accounts with the Auth admin API's null and empty columns, 50 characters with
50 owners, three receipts each, every phase on Woodland, no epoch, and `seeded_slot`, `seeded_at_utc` and
`first_member_boundary` as the database has them; a second run, an account of its own (with or without a character), the
epoch, the scheduler and an unmarked database each refuse and change nothing. `tests/scripts/bench-seed.test.ts` covers the
options, the determinism and the guards' order. Not yet run on a hosted project: the hosted owner's comment on the database,
its INSERT on the two Auth tables, and the hosted Auth server reading these accounts are untested.
