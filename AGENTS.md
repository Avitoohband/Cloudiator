<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Skill upkeep — Avi, all current and future skills

Avi's standing instruction, 2026-09-25. Applies to every skill used with Avi:
existing or future, project-specific or general, local or vendor-provided, and
across Codex, Claude, Cursor and other agents.

## When to propose an update

When Avi's feedback, a correction, a changed tool/workflow, a lesson from use,
or a concrete general improvement should change a skill's reusable guidance,
ask Avi in the same response. Name the relevant skill, section and precise
change, for example:

> Avi, shall I update [skill] — [section] — to [specific improvement]?

Group related updates to multiple skills into one question. Explain the
practical improvement briefly. Do not ask again when the skill already says
the right thing or nothing reusable needs changing.

## Existing authorization and scope

If Avi has already explicitly requested or approved that skill update, make
it and report the result without asking again. This standing rule itself is
authorized; it is not advance approval for all future substantive changes.

Continue already-authorized work while a proposed skill update awaits Avi.
Do not create an extra approval gate for routine task work, or use upkeep
permission as permission for paid generation, publication or unrelated actions.

A one-off exception belongs in the task record unless Avi wants it generalized.
Keep a proposed improvement, observed failure and tested fix distinct; do not
claim an untested mitigation is verified.

## After approval

Update the relevant SKILL.md and affected supporting guides, scripts or
templates; reconcile necessary mirrored rules or bibles. Validate the changed
material appropriately and follow the repository's commit/push policy.
Do not leave an approved durable change only in chat.

## Existing, vendor and future skills

Every newly authored skill must include a Skill upkeep section containing
this behavior or a durable link to this policy. Check for it before delivery.
When adopting or installing a third-party skill, keep this policy in the
agent/project instructions or a persistent local override. Do not rely on
editing generated package caches that an update may replace.

Repository-maintained vendor copies may include a clearly labeled local
upkeep section; preserve their unrelated execution instructions and provenance.
Use the same rule when a skill is renamed, replaced or moved.

The maintained source is indigo-channel-ops/.agents/SKILL-UPKEEP.md, currently:
C:\Users\Avi_OP_PC\Documents\Youtube Channel Videos\.agents\SKILL-UPKEEP.md.
User-level Codex and Claude instructions mirror this policy so it applies
outside this repository too; keep those copies consistent when it changes.

# Supabase CLI — persistent project override

Avi approved this local override on 2026-10-12 for the `supabase:supabase`
skill's **Supabase CLI** and **Making and Committing Schema Changes** sections.
Keep vendor skill caches unchanged; this project instruction survives package
updates and supplements their existing CLI discovery and migration workflow.

Observed with Supabase CLI **2.120.0**: `db query --local --file` rejects the
multi-statement identity SQL source with `cannot insert multiple commands into
a prepared statement`. Single-statement queries work. Check the installed
version and current `--help` before treating this as a continuing limitation.

For a multi-statement source, use the tested local-container `psql` fallback
documented in [the migration guide](docs/operations/migrations.md). Confirm
the named container belongs to the intended local test stack, pipe the source
to `docker exec -i ... psql -v ON_ERROR_STOP=1`, and check the exit status.
Never apply this fallback to an unrelated or hosted database. It iterates SQL
without adding migration history; CLI migration generation, inspection,
advisors and clean reset/replay remain separate required checks.

Keep status output, gateway configuration and credential-bearing files out of
diagnostic output. Record commands and sanitized results, never key values.

Avi approved on 2026-10-27 (Task 24.10 lesson): pass `--agent no` to any
`db query --output-format json` whose output a script parses. Observed with CLI
2.120.0: the CLI detects an agent session and then wraps the rows in an object
(`boundary`, `rows`, `warning`). In Avi's own PowerShell window it prints the
plain JSON array of rows. A script written against the agent-session shape
stopped there with an `ArgumentException`. Tested fix: the script passed
`--agent no` and parsed the plain array, and its read-only self-test then
passed in a normal window. `scripts/set-worker-secret.mjs` matches its count
with a pattern that reads both shapes, so it needs no change. The rule as a
general practice is adopted, not separately tested.

## Migration-only pushes — approved local guidance

Avi approved this **Supabase CLI** supplement on 2026-10-31. For a
migration-only release, pass `--skip-vault` to both `db push --dry-run` and
`db push`; keep Vault updates separately authorized. Check the installed
version and command help before use.

Observed: CLI **2.120.0** help states that `db push` updates Vault secrets
from `config.toml` before migrations unless `--skip-vault` is set. At approval
time, no default Vault write or hosted release with this flag had been tested;
the rule is adopted from the documented help, not a verified release fix.
See the [M26 release steps](docs/operations/migrations.md).

Avi approved structured migration checks on 2026-11-08. For scripted
migration-only dry runs and pushes, use `--agent no --output-format json`.
Before pushing, require `dryRun` true, `upToDate` false, exactly the approved
migration filename, and empty `seeds` and `roles`. After the push, verify the
applied migration against linked history. CLI 2.120.0 printed the dry-run
filename on stderr in text mode. The JSON checks and linked history readback
passed for M30. See the [M30 release evidence](docs/operations/release-evidence.md#patch-18-m30-applied--2026-11-08).

Avi approved on 2026-12-05 (2.0.2 release lesson): when `supabase link` is
refused for production, run `db push` (dry run and push) and `migration list`
with `--db-url` instead, built from the production database password read from
Avi's DPAPI vault inside the script; scrub it from saved output and never print
it. Deploy Edge functions with the scoped vault access token and
`--project-ref`. Check the installed version and help before use.
Observed with CLI 2.120.0: `link` failed first because the CLI's stored login
answered "Invalid access token", then because the scoped vault token lacks
`api_gateway_keys_read`. Tested: M48-M51 each passed the structured dry run,
push, history check and hosted access audit over `--db-url`, and the Edge
deploy with the scoped token succeeded. See the
[2.0.2 release evidence](docs/operations/release-evidence.md#patch-202-released--2026-12-05)
and parent `logs/p202-release-20261205/step3.ps1`.

## Auth time limits in Edge — approved local guidance

Avi approved this supplement on 2026-11-29 for the `supabase:supabase` skill's
**Verify your work**. To bound how long an Edge function waits for Supabase
Auth (`getUser`), pass the time limit through the client's own transport:
create the verifier client with `global: { fetch }` set to a fetch that
combines the caller's signal with `AbortSignal.timeout(...)`. A timer or
signal held outside that fetch does not cancel the SDK's request.
Observed while fixing S-2.0-02 (2.0 security review): the installed `getUser`
could be cancelled only through a custom fetch. Tested fix:
`supabase/functions/_shared/backend/auth-admission.ts` (`authFetch`, five
seconds), pinned by `tests/backend/auth-admission.test.ts`. The rule as a
general practice is adopted, not separately tested.

Avi approved two test-fixture rules on 2026-11-29 (same section, 2.0 security
run lessons). (1) When an Edge function admits a request before a stubbed Auth
verifier runs, the test request still sends the player's bearer and game
origin, as the client does. (2) A DB test that reads through the Data API with
a feature switch or rules version turned on commits that setting, then
restores the previous value in `finally`; a rolled-back fixture is invisible
to the Edge request's own connection. Observed: the SQL53 run's focused DB
stage failed three cases (a Hard read with rules v4 still inactive, and two
coupon-cosmetic captures sent without a bearer, refused 401 by admission).
Tested fix (f50a9be): the fixtures send the bearer and commit and restore the
settings; the focused run passed 174/174 and the full run 1,094/1,094. The
rules as a general practice are adopted, not separately tested.

## Managed Windows Supabase CLI — approved local guidance

Avi approved this supplement on 2026-11-07 for **Supabase CLI**. If managed
version or help calls fail while writing the home-directory telemetry file,
set `SUPABASE_TELEMETRY_DISABLED=1` for that process. If Windows script policy
blocks the PowerShell launcher, start the installed `npx.cmd` command directly
with the same `--offline --no-install` flags. Use a hidden launcher for Edge.

Observed with CLI 2.120.0: the telemetry write returned `EPERM`, and the
PowerShell Edge launcher was refused by script policy. Tested separately:
the process-scoped opt-out let version and help succeed, and the direct
offline launcher served the verified Design bind with the worker's own 401.
See [local runtime recovery](docs/operations/local-runtime.md).

Avi approved on 2026-11-12 (M33 lesson): in a Windows PowerShell 5.1 script,
the CLI's update notice on stderr aborts a version check run under
`$ErrorActionPreference = 'Stop'`, so run the version call with `Continue`;
and write docker `--format` label templates with escaped quotes
(`'{{index .Config.Labels \"com.supabase.cli.project\"}}'`), because PowerShell
5.1 drops plain inner quotes ("function \"com\" not defined"). Observed while
generating M33 with CLI 2.120.0; tested fix: the M33-M35 `generate.ps1` and
`replay.ps1` scripts. Adopted as guidance, not separately tested.

Avi approved on 2026-12-03 (Sandbox repeat lesson): Windows PowerShell 5.1
puts a BOM in front of text piped into a native command, even when
`$OutputEncoding` is BOM-less UTF-8. Pass paths as arguments instead of piping
them, and have scripts that read piped text strip a leading BOM. Observed:
`git hash-object --stdin-paths` failed on the first piped path while building
the staging update kit (`scripts/staging/update-2-0.ps1`). Tested fix: the kit
passes the paths as arguments and its reader strips a BOM. The rule as a general
practice is adopted, not separately tested.

## Windows Docker startup — approved local guidance

Avi approved this extension on 2026-10-14 for **Supabase CLI**. Before retrying
local Supabase startup, distinguish a stopped daemon from a failed Docker
Desktop startup. Inspect the bounded diagnostic fields in Docker's
`backend.error.json`; never print raw settings, credentials or status output.

Observed on Docker Desktop4.94.0: Windows error1920 while renaming an orphaned
`docker-secrets-engine/engine.sock` prevented startup. After the documented
Docker force-stop confirmed no Desktop/backend processes, metadata proved its
parent contained only one zero-byte AF_UNIX reparse-point socket. Preserving
that exact directory under a fresh sibling backup name and launching Desktop
hidden restored Engine29.8.2. The backup remains intact; no database volume,
VM disk, settings or credentials were deleted or reset.

Use this recovery only for the matching diagnostic and verified socket-only
directory. Verify resolved paths and stopped processes before renaming; never
overwrite a backup, follow a socket/reparse target or broaden to AppData/VM
directories. Confirm daemon availability, then verify the intended local
Cloudiator stack before resuming tests. An unknown error or directory contents
requires further diagnosis. See [local runtime recovery](docs/operations/local-runtime.md)
for the exact guards, observed evidence and limits; vendor caches are unchanged.

## Generated migration completion — approved local guidance

Avi approved this supplement on 2026-11-08 for **Making and Committing
Schema Changes**. Lint the source-applied local schema with
`db lint --local --schema public,private --fail-on warning` before `db pull`.
Repeat lint after the clean migration-only replay. The first M30 replay
exposed 12 lint warnings after generation. The corrected replay passed lint.
The pre-generation placement is an approved workflow change based on that
observation. See the [migration guide](docs/operations/migrations.md#sql-source-iteration-and-deployment-artifact).

Avi approved this extension on 2026-10-12 for **Making and Committing Schema
Changes**. With CLI **2.120.0** and its `migra` diff, Task 6 generation omitted
function/table ACLs and existing-character data backfills, and placed triggers
before their private functions. The first clean replay exposed inherited
client mutation privileges; completing the uncommitted draft from the tested
source made all 26 database/Auth/Edge tests pass. Task 7 also observed omitted
function ACLs and initialization/scheduler statements. These are recorded
version-specific observations, not a claim that every generated diff omits
the same statements.

Before committing a generated draft, compare it with the tested source for
grants/revocations, RLS and invoker-view settings, function/trigger/constraint
dependency order (each trigger and CHECK constraint after the functions it
calls), required data backfills, and initialization statements. Complete
omissions in that draft. If the generator re-emits unchanged functions, confirm their bodies match the previous migration. Then clean-reset/replay the migrations alone and inspect the replayed database: function bodies/search_path, role ACLs, policies, triggers and invoker-view settings. Run
the owning and affected access-denial tests, lint and advisors. Reapplying
source after reset is not migration-artifact proof. Never edit an already
committed migration; generate a new one for subsequent corrections. Follow
the exact local workflow and evidence in [the migration guide](docs/operations/migrations.md).
Avi approved on 2026-10-20 (Task 23.1 lesson): when `db pull` or `db diff` reports no change for a
privilege-only source change (grants and revokes), create the file with `supabase migration new` and
complete it verbatim from the tested source; after every migration, run the access audit
(`scripts/access-audit.sql` and `tests/db/access-matrix.test.ts`). The `migration new` completion was
tested in Task 23.1; the rule as a general practice is adopted, not separately tested.
Avi approved one more rule on 2026-10-14: restore any test-only function
stand-in from the `pg_get_functiondef` text captured before it was installed,
never by replaying a migration or source statement through a shell tool that
may rewrite line endings, and verify byte equality afterwards; otherwise the
next generated draft can re-emit an unchanged function.
Avi approved the corresponding trigger rule on 2026-11-07. If a test commits
historical trigger DDL, capture the installed `pg_get_triggerdef(oid, false)`
before the fixture, restore it transactionally in `finally`, and compare the
canonical definitions byte for byte.
Observed in 1.8 Task 6A: an M28 fixture replaced the dungeon ledger predicate.
Tested separately: the seven captured definitions were restored and matched
after all 287 affected DB tests passed.
See [schema fixture restoration](docs/operations/migrations.md#fixtures-that-temporarily-replace-schema).
Avi approved the dollar-quote rule on 2026-11-07 for **Making and Committing
Schema Changes**. When composing SQL in JavaScript, use a replacement callback
or slice for a body containing dollar quotes. Assert that the delimiters are
intact before applying the source. Observed in 1.8 Task 6C: replacement-string
substitution collapsed `$$` to `$`. Tested separately: a callback preserved
the delimiters and the corrected local psql transaction passed.
Avi approved on 2026-10-27 (M24 lesson): check that every CHECK constraint
comes after the functions it calls. Observed with CLI 2.120.0: the generated M24
draft added `gladiators_appearance_check` before creating
`private.valid_appearance`, and on an M23-shaped schema it stopped with
`function private.valid_appearance(jsonb) does not exist` (`check_function_bodies
= off` does not cover a CHECK). Tested fix for M24: the function statement moved,
unchanged, before the column, and `tests/db/appearance.test.ts` pins the order;
see the M24 record in [the migration guide](docs/operations/migrations.md). The
rule as a general practice is adopted, not separately tested.
Avi approved on 2026-10-29 (M25 lesson): before committing a generated
migration, compare the replayed database's schema fingerprint
(`scripts/schema-fingerprint.sql`, which includes every constraint definition)
with the fingerprint of the tested source applied on the previous migrations;
they must be byte-equal. Observed with CLI 2.120.0: the generated M25 draft
emitted the source's `between … and …` inside an AND as deparsed text that
re-parses as one flat AND, a different stored (though equivalent) CHECK
expression, and the fingerprints differed by two lines. Tested fix for M25:
restate the source's CHECK expression in the draft; the replay then matched the
source byte for byte (1,210 lines); see the M25 record in
[the migration guide](docs/operations/migrations.md). The rule as a general
practice is adopted, not separately tested.
Avi approved on 2026-11-12 (M34 lesson): a new source that restates a
definition from SQL21-25 must also be appended to the chain that
`tests/db/economy.test.ts` `reapplyEconomy()` re-commits, and every new table
must be classed in `tests/performance/capacity-model.ts` `TABLE_CLASSES`.
Observed with M34: the first full `npm run test:db` failed 13 cases because
`reapplyEconomy()` re-committed SQL21-25 and silently restored the older
`inventory_command`, `titles_on_ledger` and `owner_state` for every later file,
and the capacity model lacked the two new tables. Tested fix: the chain ends
with `28-feedback-buyback.sql`, both tables are classed, and the rerun passed
662/662. Also: a CASE inside a plpgsql IF condition needs parentheses. The
rule as a general practice is adopted, not separately tested.
Avi approved on 2026-12-09 (M54 lesson): when a new source grants a privilege
that a source `reapplyEconomy()` re-commits revokes, end the chain with those
grants too. Take a replay block from a source by its exact section heading
(or its replay markers) and assert it holds only the expected statements.
Observed with M54: re-committing SQL36 and SQL53 revoked service_role's
INSERT on `private.coupons` and EXECUTE on `private.create_coupon`, and the
2.0.3 gate failed 11 owner-codes and access-matrix cases. The first fix's
regex matched SQL62's header comment instead and replayed `begin; alter …`
with no commit, so a pooled connection held `private.coupons` in an open
transaction and every later hook timed out. Tested fix `3d4ec9d7`: anchored to
the section heading, checked to be only grants; the next gate's database stage
passed 1,175/1,175. The rule as a general practice is adopted, not separately tested.
Avi approved on 2026-12-11 (M59 lesson): a new source that restates
`public.owner_state` with a new key also adds that key to the owner read's key
list in `tests/db/notifications.test.ts`; one that restates
`private.receipted_command_kinds()` (a new command under the daily action
cap) makes that function, from its own replay block, the last step of
`reapplyEconomy()`'s chain, after SQL64's. Run both files with the owning
feature's database tests before the full gate. Observed with M59: the affected
files passed 313/313 on the replay, yet `economy.test.ts` and
`action-cap.test.ts` failed 2 cases (SQL64's close dropped
`set-auto-stamina-potions`) and the full `npm run test:db` failed the key list
(1,218/1,219). Tested fix: the chain closes with SQL68's function and the key
list names `autoStaminaPotions`; the next full run passed 1,223/1,223. The rule
as a general practice is adopted, not separately tested.
Avi approved on 2026-12-06 (M52 lesson): a migration that locks tables puts
the `LOCK TABLE` and its data step inside one `DO` block. Observed with CLI
2.120.0: the first M52 replay ran the migration in an implicit transaction,
refused a top-level `LOCK TABLE` ("LOCK TABLE can only be used in transaction
blocks") and rolled M52 back. Tested fix: the merge moved into one `DO` block in
SQL60 and M52, and both clean replays then passed and matched the source. See
the M52 record in [the migration guide](docs/operations/migrations.md). The rule
as a general practice is adopted, not separately tested.
Avi approved on 2026-11-26 (season pass lesson): DB test fixtures pass
structured values to `jsonb` parameters with Postgres.js `q.json(object)`,
never `JSON.stringify(...)`, which Postgres.js serializes again into a JSON
string. Observed: the first Design run of `tests/db/season-pass.test.ts`
failed 11 of 14 cases (commands returned `invalid`, settlement raised
`invalid payment outcome`) because its helpers double-encoded payloads.
Tested fix `81d2a32`: the helpers use `q.json`, and the rerun passed 14/14.
The rule as a general practice is adopted, not separately tested.
Avi approved on 2026-11-26 for `supabase:supabase`, **Verify your work** (skins
lesson): when a read returns JSON fields or objects that can be missing, test the
read with explicit `null` values and with the missing path, and pin the exact
shape every client consumer expects. Observed: the skins change made the visitor
looks read return `{ appearance, skin }` (a legacy gladiator gives
`{ appearance: null, skin: null }`, not `null`), which broke
`tests/db/appearance.test.ts` in the full DB run. Tested fix `46ab2ef`: the shape
is pinned for found, legacy and missing gladiators, and the consumers were
audited. The rule as a general practice is adopted, not separately tested.

Avi approved three more rules on 2026-11-26 (2.0 merge lessons; each observed
once and fixed, the rules as general practice adopted, not separately tested):
- **A new foreign key means checking the test resets.** When a table gets a
  foreign key to another table, audit every test reset or `TRUNCATE` helper that
  empties the referenced table and reset both. Observed: Homes added
  `home_invites`, and all 16 Friends DB tests failed at setup because the
  Friends reset truncated only the referenced table. Tested fix in the Homes
  merge: the reset empties both tables.
- **A new category means checking the live lists.** When a change adds a title
  source, an activity kind or another enumerated category, update every live enum
  list and catalog filter that names the set, and keep historical migration tests
  pinned to the set they shipped with. Observed: the Pioneer title's release
  source broke two awards tests, fixed by updating the live lists while the
  historical pins stayed. Avi extended this rule on 2026-11-26: it covers database
  CHECK constraints that list ids, levels or tiers too. Observed: PvE-30's item
  levels 15-30 broke `public.item_firsts_catalog_id_check` (it admitted levels 1,
  5 and 10), so a level-30 drop failed its settlement job. Tested fix: SQL42
  widens the check, and `tests/db/pve30.test.ts` "admits every v2 item tier"
  failed first and passes.
- **Parenthesize JSON extraction before subtracting keys.** In SQL, `-` binds
  before `->`, so `a->'k' - 'x'` subtracts from the text `'k'`. Write
  `(a->'k') - 'x'`. Observed: `planning_command` failed to parse a schedule save
  that set a dungeon mode. Tested fix (`01c120f`): the extraction is
  parenthesized, and an offline check guards the source.

Avi approved three more rules on 2026-11-26 (PvE-30 DB run lessons; each
observed once and fixed, the rules as general practice adopted, not separately
tested):
- **Row locks need update rights.** A locking clause (`FOR UPDATE`,
  `FOR UPDATE SKIP LOCKED` and the other `FOR ...` locks) needs UPDATE on at
  least one column of the locked table, in addition to SELECT. When the role that
  runs the statement holds no UPDATE there, drop the lock or grant a narrow
  column UPDATE on purpose, and run each new cleanup in a DB test as the role that
  calls it. Observed: SQL42's cleanup of old The Deep attempts locked
  `private.deep_attempts`, where `service_role` holds SELECT, INSERT and DELETE
  only, and every Friends spar claim failed with 42501. Tested fix: the subquery
  has no lock, and the Friends and restore-world tests passed 23/23.
- **Fire deferred triggers in tests that roll back.** A fixture that rolls back
  and then reads what a deferred constraint trigger writes must run
  `set constraints all immediate` first, because deferred triggers fire only at
  commit. Observed: the level-30 activation test read the rules version that the
  SQL21 mirror trigger copies at commit. Tested fix: the test sets constraints
  immediate and passes.
- **Seed every new owner-readable table in the access test.** Each table a
  signed-in player can read gets a seeded row for both accounts in the access
  matrix's owner-isolation case, so the check that one account never sees
  another's rows is not vacuous. Observed: `public.pve30_adjustments` had no
  seed, so the case failed by name. Tested fix: a seeded row; the access matrix
  passed 42/42.

Avi approved two more rules on 2026-11-27 (2.0 batch-2 merge lessons):
- **Check shared definitions in apply order, including unmerged branches.** Before a SQL source merges, list every
  object it redefines (functions, views, triggers, constraints) and compare with every other source in apply order,
  including sources still on unmerged branches. A later source that restates an object must start from the latest
  earlier definition and keep its behaviour. Observed: rotations' SQL48 restated five objects that raids' SQL47 also
  changed and applied after it, so it would have dropped the raid changes. Tested fix: the raid source became SQL50 and
  restates each shared object from SQL48 plus the raid changes (8edf2c3).
- **A function that reads the clock is VOLATILE.** A database function that samples the clock (clock_timestamp,
  statement_timestamp, or helpers built on them such as planning_now_ms and cosmetic_event_now) must be VOLATILE; an
  offline check in the SQL source tests guards this so a build without a database catches it. Observed three times
  (two PvE-30 helpers and crossovers_read). Tested fix: each was marked VOLATILE and db lint passed. The offline check
  is built (`tests/sql-clock-volatility.test.ts`, 2.0 merge 81f1493).

Avi approved one more rule on 2026-11-29 (2.0 Hard-mode DB run lessons):
- **Name every CHECK and guard an optional column.** In a SQL source, add a column without an inline check, then
  `drop constraint if exists <name>, add constraint <name> check (...)`, so a later source can replace it by name. A
  check on a column that may be null starts with `<column> is null or`. Observed: SQL48's inline check on `rest_reason`
  (it also reads `resolved_kind`) was auto-named `activities_check1`, so SQL51's drop by name missed it and every
  Hard-locked rest was refused; SQL51's `difficulty` check on `dungeon_parties` had no null guard and refused every
  Normal raid party. Tested fix: the named SQL48 check and the guarded SQL51 check passed the full DB run (1,076/1,076,
  81f1493). The rule as a general practice is adopted, not separately tested.
- **Check generated renames.** Search every generated draft for a column dropped and added in the same table; if
  the source renames it, replace the pair with the source's guarded `rename column`, then prove values and ordinal
  survive with a populated rollback check (a row on the previous migration, apply the draft in a transaction, read the
  row and `pg_attribute`, roll back). Approved by Avi on 2026-11-29. Observed with CLI 2.120.0 (pg-delta): the M45
  draft dropped and re-added `coupon_failures.utc_day` as `game_day`, which would erase its values. Tested fix: the
  guarded rename kept the row (20421|7) at ordinal 2, and the replays matched the source (M45, 5c1ecee).

# Postgres concurrency — persistent project override

Avi approved this supplement on 2026-10-13 for the
`supabase:supabase-postgres-best-practices` skill's **Concurrency & Locking**
category. Keep vendor caches unchanged; this project instruction survives
plugin updates and supplements the short-transaction/queue guidance.

For a time-limited mutation, acquire the established guard locks first, then
sample current database time with `clock_timestamp()` (or a verified helper
that uses it). Revalidate the current lease token, status and expiry under the
lock before accepting new work. A timestamp captured before a lock wait,
`now()` or `statement_timestamp()` is not a fresh post-wait expiry check.
Keep immutable committed receipt replay separate from authorizing a new write.
Return the authoritative renewed expiry to the worker and use that response.

Add a regression that holds the row lock, starts the contender while its lease
is valid, lets expiry pass before releasing the lock, and proves completion
and renewal cannot use pre-wait time. Distinguish the observed defect from
newly tested fixes and migration-only replay evidence. See
[the lease guide](docs/operations/job-leases.md) for the exact scope and
verification checklist. Task 9's final verification was still pending when
this approved guidance was added; do not treat this note as a passed test.

# Postgres scheduled queue diagnostics — persistent project override

Avi approved this supplement on 2026-11-30 for the
`supabase:supabase-postgres-best-practices` skill's **Monitoring & Diagnostics**
section.

Before tuning SQL in a scheduled job queue, compare the number of due jobs,
dispatch capacity (workers × jobs per claim × tick cadence, accounting for
multiple claims per worker), and measured processing time per tick.

In the 200-player capacity run, dispatch cadence accounted for 300 of the
301.6 s worst boundary publication time. With the tick fix, Claude measured
62.8 s worst under v1 and 62.6 s under v4. The v4 rerun passed 1/1 and Edge
stayed stable. The guidance is adopted.
[200-player capacity evidence](docs/operations/release-evidence.md#20-capacity-at-200-players-2026-11-30)

Avi approved this extension on 2026-11-30 for **Monitoring & Diagnostics**.
Keep deferral counts split by cause before aggregating scheduled queue measurements.
The first v4 capacity run recorded one deferral in slot 301. The combined counter
left its cause unknown because it counted both exhausted retries against a busy
coordinator and claimed jobs skipped at the compute limit.
The tested fix (`6f5a9e4`) reports the two causes separately by tick. The offline
tests passed. Claude's v4 rerun passed 1/1 and reported four coordinator-busy
deferrals and zero unprocessed jobs. The first run's slot 301 cause is unknown.

# Build and browser output separation — persistent project override

Avi approved this override on 2026-10-14 for the Superpowers
`verification-before-completion` skill's **The Gate Function**. Keep vendor
caches unchanged; this project instruction survives plugin updates and
supplements the skill's run-the-full-command-before-claiming rule.

A Next.js build or export and a browser check must never share an output
directory at the same time. Either give them separate, non-overlapping output
directories, or run them one after the other in the same worktree. The
Playwright dev server and the isolated production build both use
`.next/browser-test` (`CLOUDIATOR_BROWSER_TEST=true` in `next.config.ts`), so
a build started while a development browser run is active deletes the dev
server's `.next/browser-test/dev` output underneath it.

Observed 2026-10-14 (Codex, Task 15 integration): a build during a browser
run removed `.next/browser-test/dev` and caused 12 infrastructure failures.
A serialized 22-case rerun then passed, and the root build-then-browser
production gate passed 8 cases. Infrastructure failures caused by overlapping
output are not product evidence: rerun serialized before reporting.

Follow the exact gate order in
[the verification gate guide](docs/operations/verification-gates.md). Avi
approved its database-test rule on 2026-10-14: run `npm run test:db` only
while nothing else builds, browses or edits in the worktree that serves Edge,
compare the Edge container's start time before and after, and discard and
rerun a run during which it was recreated. Avi extended it on 2026-10-19:
first refresh the last-access times of the Edge source and wait for a settled
runtime (`npm run verify` does this), because the host's NTFS last-access
updates otherwise make the Edge watcher recreate the container mid-run. Never
change the host's last-access setting. Separate
worktrees each have their own `.next` and may run in parallel on their own
Playwright ports.

Avi approved on 2026-11-12 (gate lesson): production builds always refuse the
fixture preview, so every browser case that opens `?mode=fixture` or uses the
camp harness skips the production run (`PLAYWRIGHT_STATIC === 'true'`), and
each task that adds or changes such a case runs the affected specs once in
production mode during its task check, serialized after the isolated build.
Observed: the `6d19c54` gate failed stage 11 on 15 such cases without the
skip; tested fix `fb98bf0` (46 skipped; the `722a0f1` gate passed 12/12). The
task-check run is adopted, not yet tested on a new task. See
[the gate guide](docs/operations/verification-gates.md#fixture-only-browser-cases-in-the-production-run).

Avi approved on 2026-11-25 (M43 lesson): when CPU-heavy jobs run on the host
(simulations, builds or test runs in other worktrees), a browser case that
fails in the default parallel run is not yet product evidence. Rerun the same
specs serially (`--workers=1`) and run the failing cases alone; keep every log.
Report a product failure only if the case also fails serially. Observed: the
M43 dev stage failed three `dungeon.spec.ts` map cases twice in parallel (map
not ready within 5 s) while a Codex balance simulation ran; tested: the cases
passed alone and the serial run passed 50/50. The rule as a general practice
is adopted, not separately tested. See
[the gate guide](docs/operations/verification-gates.md#parallel-browser-failures-under-host-load).

Avi approved on 2026-11-26 (1.9.4 lesson): keep logs, evidence and temporary
files outside the whole `.next` folder (for example under the parent `logs/` or a
dot folder at the worktree root), because a build or export may clear `.next`
mid-run. Observed: the 1.9.4 front-door build kept files under `.next`, a nested
export cleared the tree, and the run failed; tested fix: with the files moved
outside `.next`, the rerun finished. The rule as a general practice is adopted,
not separately tested.

# React effects/state (async data) — persistent project override

Avi approved this correctness supplement to `vercel:react-best-practices` on
2026-10-26. Keep vendor caches unchanged.

Scope reload-preservation flags to the record version that set them. Add a
regression where a background update arrives before the conflict response.

Observed 2026-10-26: an unscoped flag survived a same-version reload and kept a
stale conflict alert on the next background version. Tested fix `6dc5047` scopes
the guard to the command's expected version; the ordered
[planning regression](tests/browser/planning.spec.ts) failed before the fix and
passed afterward on desktop and mobile.

Avi approved on 2026-12-09 (Codes tab lesson): an effect that carries out a
request kept in a ref (such as "focus this button") must check its own render's
state and act only in the render that applied the change. An earlier
background update's effects can still be due when a click handler sets the ref,
and React runs them first, against the old screen. Observed in the
2026-12-09 gate (mobile, loaded host): Keep left focus on the code's row. Tested
fix `d62f058b`: the focus effect waits for a render with the confirm closed.
Reproduce such gaps on purpose: slow `Date.now` during the background update's
render so it outlasts React's time slice, and press the button from a
MutationObserver on that update's text. The test failed 6/6 before the fix and
passed 10/10 after; see `tests/browser/owner-codes.spec.ts`. The rule as a
general practice is adopted, not separately tested.

Avi approved on 2026-11-25 (**Client-Side Data Fetching**, season pass lesson):
a stale response must never overwrite a verified final status (paid, refunded)
for the same record, while a newer replacement record can still take over.
Test both orders: the stale read arriving after the final status, and a
replacement record arriving during a check. Observed: an independent review of
the season pass shop found that a stale `pending` order read could hide
**Continue to PayPal** after a verified refund. Tested fix (season pass branch
`3c8bc83`): the regressions `keeps a verified refund settled when a stale
pending snapshot arrives for the same order` and `checks a replacement pending
order discovered by a mounted shop read` failed first and pass with the fix
(unit level; the DB and browser runs were still pending). The rule as a
general practice is adopted, not separately tested.

Avi approved on 2026-11-26 (skins lesson): when a background refresh can remove
or replace a control that has keyboard focus, test where focus goes next, and
test that a refresh never moves focus the player has already moved elsewhere.
Observed in the skins refund flow, where it was fixed. The rule as a general
practice is adopted, not separately tested.

Avi approved three more rules on 2026-11-26 (2.0 browser run lessons; each
observed once and fixed, the rules as general practice adopted, not separately
tested):
- **Escape in a picker inside a menu calls `preventDefault()`.** React's root
  listener and the camp shell's document Escape handler share the document, so
  `stopPropagation()` alone does not stop the shell from closing the menu; the
  shell skips an event that is `defaultPrevented`. Test that Escape closes only
  the picker and returns focus to its opener. Observed: Escape in the PvE-30
  level picker closed the whole Schedule menu. Tested fix (`fa0fb8d`): the picker
  also prevents default, and `tests/browser/pve30.spec.ts` passed 22/22.
- **Find a dropdown nested in its label by role and name.** In browser tests use
  `getByRole('combobox', { name, exact: true })` for a `<select>` wrapped in its
  `<label>`: an exact `getByLabel` match fails there because the label's text also
  includes the options. Observed: the roles preset test found no Weapon field.
  Tested fix (`a2f7b68`): role-and-name lookups, and the roles spec passed 18/18.
- **Command checks keep only the command under test.** A test that records sent
  game commands filters by the expected kind, because the camp also sends its
  own `presence` command with an operation id. Observed: the roles save check
  received a presence command first. Tested fix (`a2f7b68`): the recorder keeps
  only `save-pve-role`.

# Verification modes and offline checks — persistent project overrides

Avi approved these supplements on 2026-11-01 for Verification Before Completion,
“The Gate Function”. Keep vendor skill caches unchanged.

## Browser groups that need development transport

Give each new sibling describe group its own static-mode guard when its setup
needs routed backend reads or development-only hooks. A guard in another
sibling group is not inherited. Key this guard to the gate's `PLAYWRIGHT_STATIC`
flag (`process.env.PLAYWRIGHT_STATIC === 'true'`). Keep supported static cases active and retain
the development assertions; verify both applicable behavior and mode selection.

Observed: Away and signed-in My bouts groups used unavailable setup in the
isolated export. Tested correction: precise group guards retained development
behavior and supported static checks. Full release evidence stays in the
[gate handoff](docs/implementation/PATCH-1.5-GATE-2026-11-01.md).

Avi approved this extension on 2026-11-26 (season pass lesson). When a change
makes the camp start a new background request, update the shared browser fixture
(`tests/browser/live-routes.ts`) with a default answer for it in the same change,
then check wildcard routes that could swallow it and any counters that assert
"no command was sent" (count only the command endpoint's POSTs). Run the specs
that use strict live transports, not only the feature's own. Observed: the
season pass's new `GET /functions/v1/season-pass` failed 62 cases in older specs
("Unexpected live transport request"). Tested fix `8210fb4`: the shared fixture
answers it, a management route matches only `game-command`, six specs count only
POSTs; the rerun of ten specs passed 256 with 6 skipped. The rule as a general
practice is adopted, not separately tested.

## Deno verification when downloads are not approved

Use the project's `npm run typecheck`; a cache miss stops for separately approved
preparation. A frozen lock is not an offline guarantee. Validate no-download
claims with a cold local fixture that observes dependency requests.

Observed on native Windows Deno 2.9.6: `deno check --cached-only --frozen` still requested
loopback HTTP/npm dependencies from local entrypoints. Tested alternative:
`deno test --cached-only --frozen --no-run --check` retained local type checking,
refused cold dependency misses with zero dependency requests, caught a type
error and did not execute top-level code. In source `26b824f`, the real project's
`npm run typecheck` passed both function checks and all 3 Edge tests with zero Download
statuses; these targeted results are separate from a full release gate. The
actual Edge tests still run afterward. For an already installed tool upgrade, run the existing project offline
boundary tests against the binary the project actually uses; proceed when the
same invariants pass, or report the boundary failure. Installing or downgrading
a binary still needs its own authorization.
See the [gate guide](docs/operations/verification-gates.md) and
[boundary tests](tests/scripts/deno-offline.test.ts). CI dependency preparation
is a separate install stage, using the frozen config/lock and existing pinned
entrypoints, requiring its own applicable authorization.

Avi approved this extension on 2026-11-25 for `superpowers:verification-before-completion`,
**The Gate Function**. Put workspace-local Deno caches in a dot-prefixed folder,
such as `.deno-cache`, and point `DENO_DIR` to it.

In the Sound run, TypeScript included 189 dependency declaration files from
`deno-cache` in its project file list. After renaming the folder to `.deno-cache`
and pointing `DENO_DIR` to it, TypeScript found zero files under the evidence
directory and `npm run typecheck` passed with all six Edge tests. Adopted, not
yet tested elsewhere. See the [Sound run log](../logs/p20-sound-20261125/codex-run.log)
and [typecheck log](../logs/p20-sound-20261125/codex-evidence/typecheck.log).

Avi approved this extension on 2026-11-26 (homes build lesson). In a side worktree
whose `node_modules` is a read-only junction to an installed worktree, if the
typecheck's Deno step stops at a cached-only miss of an npm package that is
already installed, rerun the same Deno checks and tests with
`--node-modules-dir=manual --cached-only --frozen`, so Deno uses the installed
modules and downloads nothing. Report both runs. If the package is not installed,
the miss still stops for separately approved preparation. Observed: the homes
build's `npm run typecheck` stopped at `@supabase/supabase-js` 2.117.3 in the
automatic resolver. Tested once: the manual-mode rerun passed the six Edge
entrypoint checks and all six Deno tests with no download. The rule as a general
practice is adopted, not separately tested. See the
[homes evidence](../design-h/.superpowers/homes-evidence/README.md).

## Vitest runs that must avoid dotenv files

Avi approved this supplement on 2026-11-25 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

When a Vitest run must avoid loading `.env` files, create a temporary `.mjs`
wrapper in the worktree root that imports the normal config and sets `envDir: false`.
Run the requested tests with the installed runner, then remove the wrapper.

```js
import config from './vitest.config.ts';
export default { ...config, envDir: false };
```

Use `npx.cmd --offline --no-install vitest run <test-files> --config <wrapper> --configLoader runner --cache=false`.
Check the entry point and tests for any separate dotenv reads. The wrapper controls Vite's loader.

Observed during payments Task 13 by inspecting installed Vite 8.3.4: the default
loader checks `.env`, `.env.local` and the mode-specific variants. The npm offline
flags control package resolution and leave that loader active. Tested fix: Vite's
`envDir: false` takes the empty-list branch for dotenv paths, and the temporary
wrapper preserved the normal config for Vitest 5.0.3. The Task 13 run for docs
commit `706120f` passed `tests/domain/patch.test.ts` (6/6) and
`tests/patch-statement.test.ts` (3/3). Adopted, not yet tested elsewhere.

## Restricted unit runs

Avi approved this supplement on 2026-11-25 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Before a sandboxed or offline unit run, or a run with the `.env` loader off,
list the cases that start subprocesses such as Playwright, open loopback
sockets, or read dotenv fixtures. Exclude them by name from the restricted run
and run them separately where allowed. Report each exclusion by name with its
reason and the result of its separate run if it was run.

The Friends and Parties suites included release-gate tests that invoke
Playwright, server tests that bind loopback sockets, and tests that read dotenv
fixtures directly. Both runs used test-name filters and `envDir: false`. The
restricted Friends run passed 3,917 with 19 named exclusions. The restricted
Parties run passed 3,937 with 22 named exclusions, and an earlier Parties run
also exercised the local loopback fixtures. The saved runners list the filters.
Adopted, not yet tested elsewhere. See the
[Friends evidence](../logs/p20-friends-20261125/codex-evidence/README.md) and
[Parties evidence](../logs/p20-parties-20261125/codex-evidence/README.md).

Avi approved this extension on 2026-11-26 (PvE to level 30 lesson). Before the
full restricted run, probe the exclusion filter against nested `describe` groups
(list the matched cases, for example with `--reporter=verbose` on a dry probe
file or Vitest's list mode) and confirm every named exclusion is caught. After the
run, compare the exact list of skipped or excluded cases with the planned list;
any difference discards the run. Observed: a PvE-30 filter missed nested suites,
so Playwright-reporter and dotenv fixtures ran; that result was discarded and the
corrected run passed 3,912 with 107 verified exclusions. The rule as a general
practice is adopted, not separately tested.

Avi approved this addition on 2026-11-27 (raids build lesson): when you build
the exact exclusion list from `vitest list --no-staticParse --json`, keep Vitest's
` > ` separators between the describe and test names, because the exclusion
filter matches the full name with them. Observed: the raids build's
separator-aware filter excluded all 22 intended cases. Adopted as guidance, not
separately tested.

Avi approved this addition on 2026-11-27 (new-maps lesson): a test-name filter
applies only after Vitest has loaded the file, so before a restricted run list
the test files that touch blocked paths while their modules load (loopback,
junctions, dotenv, home-directory caches) and exclude those files by path.
Observed in the new-maps run, where name-only exclusions came too late for such
files. Adopted as guidance, not separately tested.

Avi approved on 2026-11-26 (Windows probe lesson): put the test-name exclusion
regexes in the temporary Vitest config, not on the command line, because `npx`
on Windows strips regex anchors such as `^` from arguments. Probe the filter
with `vitest list --no-staticParse` against that same config before the run.
Observed during a 2.0 restricted run: the anchors were stripped from
command-line regexes. The rule as a general practice is adopted, not separately
tested.

# Managed Windows unit retries — persistent project override

Avi approved this supplement on 2026-11-07 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Preserve a managed run when unchanged loopback or junction fixtures fail with
`EACCES` or `EPERM`. Check the failing fixtures and rerun the same complete
offline suite in narrowly approved native execution with the same inputs. Keep
both logs and base the verdict on the complete native result.

Observed in Patch 1.8 Task 2: ten loopback and two junction tests failed under
managed execution. Tested separately: all 2,409 passed in the native offline
retry with matching source hashes. See the [gate guide](docs/operations/verification-gates.md).

Avi approved the SSR-cache extension on 2026-11-07 and the managed retry
first on 2026-11-08. If managed Vitest fails before collection with `ENOENT`
in its isolated SSR cache, preserve the log and rerun the unchanged offline
command in managed execution with `TEMP` and `TMP` inside the task's workspace
evidence folder. If it still fails for the same reason, use a narrowly approved
native retry with that folder. Task 6A's managed cache open failed and its
native retry passed 33 focused tests. Task 8's default managed cache open also
failed. Its managed retry with workspace-local temp passed all 84 focused
tests.

# Asynchronous browser probes — persistent project override

Avi approved this supplement on 2026-11-01 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Await relevant asynchronous probe listeners before capturing one final snapshot.
Derive both the summary and the verdict from that same snapshot.

Observed: a probe summary captured counters before a response listener finished,
while its verdict used later values. Tested separately: the corrected fresh 1.5
anonymous probe awaited the revision listener and passed using one final snapshot;
see the [release evidence](docs/implementation/PATCH-1.5-RELEASED-2026-11-01.md).

# Worker and database parity - persistent project override

Avi approved this supplement on 2026-12-04 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

When the Edge worker and SQL each compute the same value (catalog stats, rewards, grant plans)
and SQL checks the worker's result, both sides use exact decimal arithmetic with the same
rounding (SQL `numeric round`: half away from zero), never float `Math.round` against SQL
`round`. A database test sends every case the worker can produce (every catalog entry and
rarity) through the SQL check, the way settlement does.

Observed on live 2.0.1, 2026-12-04: 8.5 x 1.15 = 9.775 became 9.77 in the worker's catalog and
9.78 in `private.pve30_item_matches`. The first Deep trip that dropped
`stormglass-shield:25:uncommon` failed settlement three times, went to operator status and held
every player's commands for about 15 hours. Tested fix `c0ff3930`: exact decimal rarity
scaling. The new test over all 126 PvE drops failed on the two affected items before the fix and
passed after it, and the live job then settled. See the
[hotfix evidence](docs/operations/release-evidence.md#hotfix-stuck-deep-settlement--2026-12-04).
The rule as general practice is adopted, not separately tested.

# Benchmark provenance - persistent project override

Avi approved this supplement on 2026-11-01 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Save benchmark script and setup hashes before the first sample. Retain raw
samples, protocol changes and explicit exclusions. Do not infer missing initial
provenance from a later script or journal.

Observed: the first18 usable NPC benchmark samples lacked an initial script
hash; later attempt journals contain hashes. The proposed upfront guard is
adopted guidance and has not yet been tested. This documentation change does
not retroactively verify the missing hash.

# Pages deployment proof - persistent project override

Avi approved this supplement on 2026-11-01 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Require a fresh Cloudflare Pages deployment UUID, the exact candidate SHA and a
successful check; compare canonical production HTML and Next asset paths with
that deployment and the pre-push baseline. A GitHub check suite's branch label
alone does not identify the deployed branch. See [deployment.md](docs/operations/deployment.md#pages-proof-after-a-client-push).

Observed: the live 1.5 deployment retained its feature-branch suite label.
Tested separately: its canonical/deployment content comparison passed. New-release
use of this guidance is still pending; this note does not clear 1.5.1's failed gate.

# Audit reader provenance - persistent project override

Avi explicitly approved this supplement on 2026-11-02 for
`superpowers:verification-before-completion`, **The Gate Function**. Keep the
vendor skill cache unchanged.

Retain the code for each audit reader beside its output, and hash the saved
reader before invoking it. Keep source, report and closure readers identifiable
as separate artifacts; do not infer their provenance from a later copy or log.

Observed: the C2 audit retained stage and report-pair audit outputs without the
generator/reader source beside them. Tested today: the fresh saved input,
report-pair and closure readers were hashed before invocation, executed, and
passed. This improves reproducibility for the audit without changing the gate
or its result. Approval and evidence: parent `logs/P151-9E41-APPROVED-AUDIT-READER-GUIDANCE-20261102.md`.

# Browser helper preflight - persistent project override

Avi approved this supplement on 2026-11-01 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

Before a full gate, resolve the chosen config in both browser modes and verify
its referenced local helpers and their dependencies exist. Copying the config
alone is insufficient. Retain setup hashes before starting; see the
[gate guide](docs/operations/verification-gates.md#local-browser-setup-preflight).

Observed: the copied NPC config referenced a missing static-server helper.
Tested correction: the verified helper was restored, both-mode preflight and
the supplemental static checks passed, and the next full run's static phase
passed. That full run still failed on a separate Windows transport error.

Avi approved this extension on 2026-11-29 for worktrees that share a read-only
`node_modules` junction. Before a development browser run, check the junction's
resolved target (`Get-Item -LiteralPath node_modules | Select-Object LinkType, Target`).
If the target is outside the Turbopack root, save the original `next.config.ts`
bytes and hash, then temporarily set `turbopack.root` to the absolute common
parent of the worktree and the junction target before starting Playwright.
Restore the original bytes in cleanup after the run, including after failure,
and verify the restored hash.

During the 2.0 gate triage in `design-f` on 2026-11-29, we observed that the
development server could not resolve `next/package.json` through the junction
to Design's `node_modules`, so Playwright could not start the browser cases.
The tested fix set the temporary root at the `Cloudiator` parent and let all 19
affected specs run serially on desktop and mobile. The three repaired specs
then passed with 108 passes and 32 expected skips, and the original config was
restored byte for byte. The general practice is adopted as guidance based on
this run.
See the [triage evidence](codex-evidence/p20-gate-serial/README.md).

# New tables and historical replay - persistent project override

Avi approved this supplement on 2026-11-11 for
`superpowers:verification-before-completion`, **The Gate Function**.

Before the full gate for a migration that adds tables, verify each new table's
capacity classification and review historical SQL replay lists for additive or
seeding sources that must be excluded. Run the owning focused regressions first.

Observed in the 1.9 gate: Game Info's three tables lacked capacity classes, and
the economy fixture tried to reapply its create-and-seed source. Tested fixes:
fixed-storage projection and the explicit economy replay chain passed their
focused regressions and the next 638-case database stage. This preflight is
new guidance for future migrations.

# Detail cards that apply an item - persistent project override

Avi approved this supplement on 2026-11-11 for
`superpowers:verification-before-completion`, **The Gate Function**. Keep vendor
skill caches unchanged.

When a detail card shows stats and can apply an item, test two same-name
instances with different IDs and stats. Check that the displayed values and
submitted instance agree as hover or keyboard focus changes, and that pointer
movement preserves focus on an active keyboard action.

Observed on 2026-11-11 (1.9 inventory): choosing one Spear and inspecting
another could leave an action for the first beside the second's stats. The
first correction still moved keyboard focus on hover. The tests reproduced both
failures. Tested fix: the corrected desktop and 360px mobile runs passed,
including the exact queued instance and two-handed off-hand behavior; see
`equipment-choice-red.log`, `equipment-mixed-red.log` and
`integration-recheck.log` in parent `logs/inventory-implementation-20261111/`.
The combined gate on `2727cff` then passed 12/12. The rule as reusable guidance
is approved for future runs.

# Release preconditions on production data - persistent project override

Avi approved this supplement on 2026-12-02 for
`superpowers:verification-before-completion`, **The Gate Function**. Keep vendor
skill caches unchanged.

Before release day, check with read-only production queries that every state a
release step waits for actually occurs (for example a slot with no unfinished
PvE work). If it never occurs, change the step or the code before release day.

Observed in the 2.0 release (2026-12-02): `private.activate_pve30()` required
zero unfinished Training, expedition, dungeon or Deep work, but every one of the
last 18 production slots had 3 to 15, so the evening wait ended without the
switch. Tested fix: M47 (`55-pve30-in-flight.sql`) lets the switch run with work
in progress and caps it at level 30 and 140 points; 1,118/1,118 DB tests passed
locally and the hosted switch ran at 17:45 UTC. The precheck itself is adopted,
not yet tested on a release.

# Widened limits in live data - persistent project override

Avi approved this supplement on 2026-12-08 for
`superpowers:verification-before-completion`, **The Gate Function**. Keep vendor
skill caches unchanged.

Before a production data change that widens a limit (a longer pass, a bigger
stack, a higher cap), find every client parser and display that reads the field,
and add a test that feeds them the widened live values. It must fail first if a
reader still holds the old bound. Ship that client before the data change.

Observed in the M53 release (2026-12-08): the database accepted a 28-92 day
pass, but the client still read at most 28 days left or claimed, because every
test pass ran exactly 28 days. Extending the live Winter pass to 57 days made it
unavailable for every player for about 14 minutes. Tested fix: `97d0a6ed` reads
up to 92 days; its test failed first and passed after, and the live pass then
showed "3 of 57 days". The rule as a general practice is adopted, not yet
tested on a release.

# Browser timeouts only on the GitHub runner - persistent project override

Avi approved this supplement on 2026-12-02 for `superpowers:systematic-debugging`,
**Phase 1: Root Cause Investigation** (gather evidence). Keep vendor skill caches
unchanged.

When a browser case times out only on the GPU-less GitHub runner, first read the
failed trace's step times and the runner's `?perf=1` renderer line and frame rate.
Change no timeout or retry first. Each step taking about a second with no hang means the
camp is drawn by SwiftShader and composited in software. Every camp frame is then
read back on the page's main thread. Reproduce locally with Chrome args
`--use-angle=swiftshader --disable-gpu-compositing`. Pin Chrome to 4 CPUs, and pin its
GPU process again after launch, because it resets its own affinity.

Observed 2026-12-02: six release runs (`00afe078` to `7f52bb81`) failed only
desktop Game Info cases at 30 s. The runner showed SwiftShader at 3 fps on desktop.
Tested once: the emulation reproduced the failure with two workers and passed 54/54
with one. The one-worker fix is `51f561ce`. Its CI trial on branch
`claude/ci-one-worker`, run `46971885028`, passed: desktop Game Info took 9.3–19.8 s. See [the gate guide](docs/operations/verification-gates.md#the-production-browser-gate-on-the-github-runner).
The rule as a general practice is adopted, not separately tested.

# Recording future plans (Avi, 2026-11-12)

Every decided future plan (a new feature or idea, an item moved between
patches, a patch renamed) goes into three places in the same session:
`docs/ROADMAP.md`, the ideas log
(`docs/superpowers/specs/2026-10-29-next-patch-ideas.md`) and the in-game
Future Updates draft (`docs/game-info/future-updates.draft.json`; at most 40
entries and 14,000 bytes while production runs 1.9.x, 24,000 bytes once 2.0's
M40 is live (Avi, 2026-11-21), 40,000 bytes once 2.0.2's M51 is live (Avi,
2026-12-05), so merge related entries rather than drop a plan).
The Wiki gets it when it ships. Avi: "anytime we are adding something for the
future, it should be in the wiki". The Claude skill `cloudiator-record-plans`
(`~/.claude/skills/cloudiator-record-plans/SKILL.md`) has the details. Editing
the drafts is routine; publishing them to production needs Avi's go. (Codex: follow the same three-place rule; the skill file is Claude's.)

# Read-only node_modules junctions in side worktrees — persistent project override

Avi approved this supplement on 2026-11-24 for `superpowers:verification-before-completion`,
**The Gate Function**. Keep vendor skill caches unchanged.

In a side worktree whose `node_modules` is a junction to the Design worktree's, run the unit suite as
`npx.cmd --offline --no-install vitest run --cache=false --configLoader runner`, with `TEMP` and `TMP` inside
the task's evidence folder and a process-local `safe.directory` for that worktree (`GIT_CONFIG_COUNT=1`,
`GIT_CONFIG_KEY_0=safe.directory`, `GIT_CONFIG_VALUE_0=C:/Avi/Studies/Projects/Cloudiator/<worktree>`).
Run `npm run typecheck` after the unit suite, never overlapping it. Never modify the junction or its
target to make a run pass.

Observed 2026-11-24 (Codex, design-g, the Showoff looks change): Vitest's default bundled config loader
tried to write under the read-only junction and failed before collection; a restore-manifest test's Git
subprocess rejected the worktree's ownership; an overlapping typecheck lost its temporary inputs. Tested
fix: with the runner loader, the disabled cache and the process-local safe.directory, the unchanged full
suite passed 3,877/3,877, and the serialized typecheck passed. Evidence: parent
`logs/p20-showoff-looks-20261124/codex-evidence/README.md`.

Avi approved this extension on 2026-11-25 for `superpowers:verification-before-completion`,
**The Gate Function**. Use forward slashes in the Windows `safe.directory` value
shown above. In the Sound and Parties runs, Git rejected the backslash form for
the restore-manifest ownership check. With the process-local forward-slash
value, the Sound unit suite passed 3,963/3,963 and the Parties capacity and
restore retry passed 31/31. Adopted, not yet tested elsewhere. See the
[Sound handoff](../logs/p20-sound-20261125/codex-last.txt) and
[Parties evidence](../logs/p20-parties-20261125/codex-evidence/README.md).

Avi approved this extension on 2026-11-24. If a parallel unit run fails because a fixture removed a
temporary directory while the reporter was still discovering files (`ENOENT` under the run's temporary
folder), keep the failing log and rerun the unchanged command once with `VITEST_MAX_WORKERS=1`; base the
verdict on that complete run. Observed 2026-11-24 (Codex, design-g, the review polish batch): earlier
parallel runs hit the race; the one-worker rerun passed 3,906/3,906. Adopted; not yet tested elsewhere.
Evidence: parent `logs/p20-codex-polish-20261124/codex-evidence/README.md`.

# Per-instance failure counters in browser test doubles — persistent project override

Avi approved this supplement on 2026-11-25 for `superpowers:test-driven-development`,
**Good Tests**. Keep vendor skill caches unchanged.

When several components can call the same browser API, such as
`AudioContext.resume()`, keep the test double's simulated failure count per API
instance. A shared counter lets one component use up another's simulated failure.

In the Sound run, Phaser's audio manager consumed one of the shared denials
when Settings opened. Cloudiator's first retry then succeeded and the **Start
sound** action disappeared. The fix disabled Phaser's unused audio manager and
made the double reject the first `resume()` for each audio context in
`tests/browser/sound.spec.ts:168`. The browser rerun passed 169 tests with one
skipped, including the recovery case on desktop and mobile. Adopted, not yet
tested elsewhere. See the [Sound fix handoff](../logs/p20-sound-20261125/codex-fix1-last.txt)
and [browser log](../logs/p20-sound-20261125/browser-fix1.log).

# PL/pgSQL record names and table aliases — persistent project override

Avi approved this supplement on 2026-11-25 for the `supabase:supabase` skill's **Making and Committing
Schema Changes**. Keep vendor skill caches unchanged.

Inside a PL/pgSQL function, never give a table or subquery alias the same name as a record variable of
that function (for example `p` for both a `record` and `public.paid_catalog p`). Every code branch a
change adds or edits gets its own direct database test that executes it; a clean apply of the source
proves nothing about branches that never ran.

Observed 2026-11-25 (payments Task 5 review fixes): the SQL36 source applied cleanly, but the new
ownership recheck in `begin_payment_capture` raised `record "p" has no field "max_per_account"` at run
time, so every checkout start answered 503 (33 of 162 focused DB tests failed). Tested fix: the alias
clash was removed and a direct case for an open bag-slot order with fewer than three slots was added; the
focused run passed 163/163 and the full DB suite 889/889. The rule as general practice is adopted, not
separately tested.

# Forward-ports into the hash-based CSP export — persistent project override

Avi approved this supplement on 2026-11-26 for `superpowers:verification-before-completion`,
**The Gate Function**. When a forward-port (a release line merged into the next
version) adds pages to the static export, check that every exported page's
inline-script hashes appear in its Content-Security-Policy and that the header
stays within the host's size limit. Observed: the 1.9.4 front-door pages merged
into 2.0 (`750bf4e`) added pages to the hash-based CSP export. The rule as a
general practice is adopted, not separately tested.

# Screenshot-backed mockups — persistent project override

Avi approved these two supplements on 2026-11-26 for `superpowers:brainstorming`,
**Visual Companion**, and `superpowers:verification-before-completion`, **The Gate
Function** (suggested by Codex from the 2.0 batch-2 designs). Keep vendor skill
caches unchanged.

- **Mask what the design replaces.** In a mockup drawn over a real app screenshot,
  cover every label, health bar or control that the new design removes or renames,
  then check the result at both target widths (1280 × 720 and 360 px). Observed:
  old battle labels showed through the new raid viewer until they were masked.
- **Check the real phone width.** When capturing a 360 px view in headless Chrome,
  read the page's actual viewport width; if the browser clamps it, render the page
  inside a fixed-width 360 px frame. Observed: a cropped phone capture of the
  rotations mockup, corrected with a fixed-width frame.

Both rules as general practice are adopted, not separately tested.

Avi approved a third supplement on 2026-11-27 (build-tips mockup lesson): when you
capture screenshots while other edits run in parallel in the same worktree, render
from a sealed local copy of the source taken before the capture, and if Turbopack
cannot resolve shared dependencies from a linked `node_modules`, use the installed
Webpack build instead. Observed in the build-tips mockup captures. Adopted as
guidance, not separately tested.
