# Verification gate order

Approved by Avi on 2026-10-14 as a persistent project override for the Superpowers `verification-before-completion` skill. See the "Build and browser output separation" section of `AGENTS.md`.

## The rule

A Next.js build or export and a browser check must not use the same output directory at the same time.
- The Playwright development server runs with `CLOUDIATOR_BROWSER_TEST=true`, so its output is `.next/browser-test/dev`.
- The isolated production build (`CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build`) writes `.next/browser-test` and removes the `dev` output inside it.
- The ordinary `npm run build` writes `.next` and `out/`.

## Safe order in one worktree

1. `npm test` and `npm run typecheck` (no Next output).
2. `node assets/source/build-assets.mjs --check`.
3. `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 npm run build`, then `npm run verify:static -- --origin http://127.0.0.1:54321`. Since Task 24.1 a production export without a Supabase URL fails (`scripts/build-headers.mjs`), so the gate builds `out/` for the local stack's API origin and the scan requires that origin in `connect-src`.
4. The development browser suite (`npx playwright test`, or a private config on its own port). Wait until it has finished and its dev server has exited.
5. The isolated production gate, only after step 4: the `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true` build, `npm run verify:static -- .next/browser-test`, then `PLAYWRIGHT_STATIC=true PLAYWRIGHT_STATIC_ROOT=.next/browser-test npx playwright test`.
6. `git diff --check`.

Never start a build in a worktree whose development browser run or dev server is still active. Run the gate steps in that worktree one after another. Do not edit source files in a worktree while its browser suite runs (Task 23.5 lesson; approved by Avi on 2026-10-20).

## Static script policy

`scripts/build-headers.mjs` allows executable inline scripts by their build-time
SHA-256 hashes in one site-wide `script-src` policy. It scans every exported HTML
file after excluding the development gallery, hashes UTF-8 script text with HTML
newline/null normalization, and deduplicates the sorted hash list. External scripts
use the existing `'self'` source. Inert JSON/data scripts contribute no hash.
Import maps and speculation rules receive hashes because CSP controls their inline
processing. The existing style policy retains `'unsafe-inline'`.

The builder fails on inline event handler attributes, malformed script markup and
SVG/MathML script elements that require foreign-content parsing. These conditions
are checked before writing `_headers` or removing the gallery. `verify-static`
requires every executable inline script hash, rejects unused hashes and pins every
other directive, header and path rule to the generated values.

The size guard assumes Cloudflare Pages permits 2,000 bytes per `_headers` line.
The repository contains no provider limit reference, and this value was assumed
under the task's offline constraint. The guard counts indentation, header name,
value and terminating newline. An oversized site-wide policy fails the build and
requires a reviewed per-route policy. The export's actual line size must be checked
with the production build.

The production browser gate serves `_headers` and records CSP violations on every
page. Its CSP cases check exported script coverage, rendering, and rejection of an
injected script and event handler. Framework scripts created at runtime receive
permission only when their exact text is already present in the build-time hash
list. Check the installed Next.js CSP guide and client source when upgrading, and
run the production browser gate to exercise hydration and navigation.

## Local browser setup preflight

Avi approved this scoped Verification Before Completion / The Gate Function
guidance on 2026-11-01. Before starting the full gate, resolve the selected private
config in both development and static modes and check every referenced local
server/helper entrypoint and its dependencies. Keep the strict project, worker,
retry and repetition settings, and save setup hashes before the first run.

For a shared read-only `node_modules` junction, check the target and follow the [Browser helper preflight override](../../AGENTS.md#browser-helper-preflight---persistent-project-override) for a temporary shared Turbopack root.

The NPC config was copied without its ignored `serve-static-3800.mjs` helper,
so all four static shards could not start. Restoring the verified helper and
checking both modes passed the supplemental static suite; the next full run's
static phase also passed. Its separate Windows transport failure remains a
failed gate. Never splice supplemental checks or earlier partial runs into a
full-gate success.

## Deno dependency preparation and offline verification

`npm run typecheck` uses `deno test --cached-only --frozen --no-run --check` for
the two function entrypoints, then `deno test --cached-only --frozen` for Edge tests.
`--frozen` pins the lockfile; it does not prevent network dependency resolution.
Cache-only verification fails on an uncached dependency instead of fetching it.
Stop on a cache miss: preparing uncached dependencies is a separate installation
action requiring Avi's approval, not a verification retry without the offline flag.

On installed Deno 2.9.6, isolated cold-cache tests observed `deno check --cached-only`
still requesting loopback HTTP and npm dependencies imported by local entrypoints,
including with a frozen config/lock. The `test --no-run --check` alternative refused
those misses with zero fixture requests, rejected a deliberate type error and did
not execute a top-level throw. Both it and the original default check typecheck local
code; checking all remote code is a separate opt-in in their CLI help. No dependency
or binary version changed to work around this observed behavior.

CI explicitly prepares the three existing Deno entrypoints with the installed binary
(`npx --no-install deno cache --frozen --config supabase/functions/deno.json ...`)
after pinned `npm ci`, before starting Supabase or serving Edge. The later gate stays
cache-only. This workflow edit does not authorize remote installation or a push;
Avi explicitly approved normal remote pinned CI/Pages installs and CI container pulls for the planned releases on2026-11-01. New local package downloads remain unapproved. The two28556a1CI runs executed this preparation successfully; their unrelated bed-pixel timeouts are preserved in the1.5gate handoff.

## Managed Windows unit retries

Preserve the original log when an unchanged loopback or junction fixture
fails with `EACCES` or `EPERM` in managed execution. Verify the fixture and
keep the suite, offline switches and inputs intact. With narrowly scoped
native approval, rerun the entire suite and retain both results.

On 2026-11-07, the Patch 1.8 planner's managed unit run failed ten loopback
and two junction checks. A separate native retry with matching input hashes
passed all 2,409 tests. See parent `logs/p18-task2-20261107-ac712d8/`
for `full-units.log`, `full-units-native.log` and both source manifests.

Use the same evidence rule if managed Vitest fails before test collection
with `ENOENT` in its isolated SSR cache. Avi approved trying the unchanged
offline command in managed execution with `TEMP` and `TMP` inside the task's
workspace evidence folder before a narrowly approved native retry. The
default managed cache open failed in Patch 1.8 Tasks 6A and 8. Task 6A's
native retry passed 33 focused tests. Task 8's managed retry with workspace-local
temp passed 84. See parent `logs/p18-task6a-20261107-6128c0e/` and
`logs/p18-task8-dungeon-stage/`.

## Database tests and the local Edge runtime

Approved by Avi on 2026-10-14 as part of this override.
Extended with Avi's approval on 2026-10-19 (Task 23.6): the last-access refresh before the database tests.

- Run `npm run test:db` only while nothing else builds, runs a browser suite or edits files in the worktree whose `supabase functions serve` the Edge runtime uses.
- Record the Edge container's start time before and after the run:
  `docker inspect -f '{{.State.StartedAt}}' supabase_edge_runtime_Cloudiator`.
- If the start time changed, the container was recreated during the run. Discard that run as an infrastructure fault, and rerun once nothing else is active.
- With the fake payment env (`CLOUDIATOR_EDGE_ENV=.env.edge.fake.local`, `PAYPAL_ENV=fake`), `npm run test:db` starts the fake
  PayPal server itself on the checkout origin's port (54399) with that same env, checks `/health`, and stops it after the
  tests (`scripts/fake-paypal-session.mjs`). A fake already serving the port is reused and left running; anything else on
  the port stops the run before the tests. Approved by Avi on 2026-12-05 after the 2.0.2 gate: its database stage failed
  `payments-edge.test.ts` with `ECONNREFUSED 127.0.0.1:54399` because nobody had started the fixture, and a serialized
  rerun with it passed 23/23. Tested: `tests/scripts/fake-paypal-session.test.ts` (6 cases) and a focused
  `payments-edge.test.ts` run through the runner, 23/23 with no manual fixture and the Edge start time unchanged
  (parent `logs/p202-gatefix-20261205/`). A full gate with it is still to come.

**Observed (2026-10-14, Task 16 phases 2a and 2b).** The CLI killed and recreated the Edge container a few seconds into several DB runs. One in-network request was then refused (for example 123/124). The serve log showed "File change detected (WRITE)" for Edge source files that git showed unchanged, while vitest, `tsc` or `deno check` were reading them. Other recreations coincided with a build export or the dev server. The cause is not confirmed.

**Tested.** Every rerun with an unchanged start time passed (124/124, then 137/137). Keeping other work out of the serving worktree during the run is a precaution taken from these observations; it is not a proven fix.

**Observed cause (2026-10-19, controller).** NTFS last-access updates are enabled on the development host (system managed; NTFS updates an entry's access time at most about once an hour). A run that reads Edge source not read within the last hour updates its access time; the `supabase functions serve` watcher (CLI 2.120.0, which has no no-watch option) reports "File change detected … (WRITE)" for the unmodified file and recreates the container. Reading every file under `supabase/functions` reproduced a recreation within 20 s.

**Tested once (controller, 2026-10-19).** Every file under `supabase/functions` read, the runtime settled, then `test:db` passed 275/275 with the start time unchanged.

**Observed (Task 23.6, 2026-10-19): a read alone is not enough.** NTFS keeps a read's (or a folder listing's) access-time update only when the stored time is over an hour old. A full read at 15:08 left files read at about 14:23 unrefreshed; they changed at 15:24 and 15:26, when the next reads came after they passed the hour. A build's listing of the folder `_shared` recreated the container at 16:10:57. Such an entry read during a database run recreates the container mid-run, whatever the earlier read did.

**Mitigation in `npm run verify` (`scripts/verify.mjs`).** Before the database tests it prepares the Edge source, then settles the runtime:
1. On Windows it sets the last-access time of `supabase/functions` and of every folder and file under it to now: `SetFileTime` through a handle that asks only for attribute writes (so the watcher's open folders do not block it) and opens a link itself, never its target (`FILE_FLAG_OPEN_REPARSE_POINT`). A link (any reparse point: junction, symbolic link) is skipped and never descended into; every entry must lie under the resolved `supabase/functions`; every entry's modification time is checked unchanged (the dependency cache excepted, below). No content and no other timestamp changes, and no system setting (the last-access policy is the machine owner's choice).
2. It reads every file.
3. It waits until the container's start time has been stable for 30 s and the worker answers an unauthenticated request with its own refusal.

A refresh that fails (an error, an entry outside the folder, a changed modification time outside the dependency cache), or a worker that does not answer (for example after the stack restarted and `supabase functions serve` exited with it), fails the Edge step as an infrastructure fault with its reason, and the database tests do not run. The gate never starts, stops or resets the stack. Around the database run it compares the start time before and after: a changed start time discards the run (an infrastructure fault), and the run is repeated at most once, on a settled runtime. Only the database run is ever repeated; no browser step is.

**Observed 2026-10-20 (Task 24.0): the dependency cache changed during the walk.** A gate run failed its Edge step, and the database step did not run, because the modification time of `supabase/functions/node_modules/.deno` changed during the refresh walk. That folder is Deno's dependency cache (`nodeModulesDir: "auto"` in `deno.json`); the writer was not identified. The modification-time check exists to show that the refresh itself changes no source file, and a cache whose entries change during the walk cannot show that.

**Tested (Task 24.0, 2026-10-20; scratch folders).** The refresh still sets the access times of `supabase/functions/node_modules` and everything below it, but a modification-time change under `supabase/functions/node_modules` (Deno's dependency cache) is tolerated: it is reported in the Edge step note (how many entries, and the first five) and is no failure. It was tested with a simulated concurrent write to `node_modules/.deno`, to `node_modules` itself and to a file below it. The same change to any other entry, including a nested `node_modules` and a sibling whose name only starts with `node_modules`, still fails the Edge step with the entry's path: everywhere else it still fails the step. Links, the resolved-root check and the rest of the guard are unchanged. A cache entry that disappears or cannot be opened during the walk is not covered by this change and still fails the step. *(Superseded by Task 24.1, below: such a cache entry is now tolerated.)*

**Tested (Task 24.1, 2026-10-20; scratch folders).** A cache entry that vanishes during the refresh walk or the pre-read is tolerated too: it is reported in the Edge step note as gone or unreadable (how many, and the first five), and the walk does not descend into it. It was tested with a file below `node_modules/.deno`, with `.deno` and with `node_modules` itself removed right before the walk opened them, and with a cache file whose read failed. The same removal anywhere else (a folder, a file, `deno.json`, a nested `node_modules`, `node_modules_old`) fails the Edge step naming the entry (`cannot open: <path>: …`), and a failed read elsewhere fails it as `pre-read failed: <entry>: <code>`. An entry that exists but cannot be opened takes the same path; that case was not simulated separately. A junction named `node_modules` directly under the folder is still skipped as a link, with nothing tolerated and its target untouched (a pinned test, which failed when a mutation followed such a link).

**Observed in a scratch test (Task 24.1), not tested as a cause.** A folder listing can report a folder's modification time from before a recent change inside it: after the times of `_shared` were set and a folder was then created inside it, the walk read a stale time for `_shared` from the parent's listing and failed with `modification time changed`, although nothing changed during the walk; setting the times again after the creation removed it. If NTFS updates the listed time lazily, the Task 24.0 `.deno` change may have been such a stale listing rather than a concurrent writer. This is a hypothesis.

**Tested (Task 23.6, 2026-10-19).**
- Setting every file's access time to now raised 37 "File change detected … (WRITE)" lines and one recreation; a full read one minute later raised none and left the start time unchanged.
- With folders included it raised 34 lines and one recreation; a full listing and read 40 s later raised none.
- In a scratch folder: a junction inside is skipped and its target's access time is unchanged; a missing folder fails the refresh with its reason.
- The gate runs, each with the start time unchanged across the database run, are in `docs/operations/release-evidence.md`.

## Optional bounded browser lifetimes

`npm run verify -- --browser-shards 4 --results <fresh-unique-directory> --json <summary-file>`
keeps all twelve gate steps and their order. The default (`--browser-shards 1`) still runs each browser phase once.
For 2–32 shards, each eligible browser phase first discovers its full case manifest with Playwright `--list` and JSON,
then runs shards 1/N through N/N sequentially, each in a separate process with one worker, no retries and one repetition.
The CI exception still explicitly leaves out the development phase; the production phase remains required.

The controller must supply a fresh results root per gate. Under each phase, `inventory/` and `shard-K-of-N/` each retain
their own raw Playwright `report.json`, companion `identities.json` and `results/` directory; existing directories are refused
rather than overwritten. The companion uses the public Reporter API's actual `TestCase.id` as `spec.id` and the unique public
project name as `projectId`. Built-in JSON can merge multiple projects into one spec and keep the first project's ID; it
cannot alone prove exact cross-shard coverage. Ambiguous project names fail closed. Both reports must validate. The gate
summary retains both report paths and exact case identities, checks complete nonoverlapping coverage, and requires positive case evidence.
Missing/malformed reports, invalid outcomes, retries/repeats, discovery errors or nonzero exits fail the gate, including an
exit-zero ordinary browser process whose report is missing or failed. Expected failures and explicitly reported legitimate
skips remain valid controls. A host fault stays a failure with its existing label; no browser case or shard is retried.

This is an optional mitigation for observed `net::ERR_NO_BUFFER_SPACE` asset failures. A passing bounded diagnostic does
not establish system-wide port exhaustion, identify a leak or prove that sharding cures the host fault. No Windows setting,
application code, selection, fixture, assertion or timeout is changed by this option. Full gate evidence is still required.

## Release gate command of record (approved by Avi on 2026-12-16)

Every release gate runs with the private Chrome network overlay and four browser shards:

`node scripts/verify.mjs --config node_modules/.cache/pw-design-tcp.config.mjs --browser-shards 4 --results <fresh-unique-directory> --json <summary-file>`

The overlay is `pw-design.config.mjs` plus Avi's approved (2026-11-02) process-only `TcpPortRandomizationWin` Chrome
workaround; both live in `node_modules/.cache/`, which `npm ci` wipes, so check that the overlay loads (`node -e
"import('./node_modules/.cache/pw-design-tcp.config.mjs')"` lists the desktop and mobile projects) before the gate, and
copy the gate command into each release runbook with `--config` in it.

**Observed 2026-12-16 (2.0.3, candidate `34ee7df3`):** runs 5 and 6 left out `--config`, so Chrome ran on
`playwright.config.ts` without the workaround; each failed one browser case on a `net::ERR_NO_BUFFER_SPACE` host fault
(trip-replay, then scenes), with the PC kept quiet for run 6. **Tested:** run 7 on the same candidate with `--config`
passed 12 of 12 (3,012 of 3,012 browser and production case identities), as the 2026-12-10 gate with the same command had.
Two passes do not prove the overlay cures the host fault; a host fault still fails the gate and is never retried.

## 1.5.1 gate choice — native Windows supersedes Linux

The earlier Linux CI option is retained as failed history. Avi later chose native
Chrome with 32 sequential shards per browser mode and approved the test-only
`TcpPortRandomizationWin` workaround, preserving the original 17 disabled Chrome
features. No OS setting, SDK, package, test selection, assertion, timeout, retry,
per-test wait or CPU budget changed. Preserve all of those limits for any future
run; a process-only unit worker limit of one remains in force.

The earlier Linux trial is not cleared or waived: it reached its 120-minute
runner limit with only 2 of 8 development shards and 20 failed/timed-out cases.
That outcome remains failed history, not a product pass or a fixed Linux issue.
The subsequent fresh native 9e41 gate passed all 12 stages on 2026-11-02
18:17:13.665–19:11:03.740 UTC; see the [current verification hold](../implementation/PATCH-1.5.1-VERIFICATION-HOLD-2026-11-02.md)
for the complete accepted evidence and separate release follow-up. This records
the executed choice; it creates no new approval gate or Linux waiver.

The reviewed Linux trial configuration is preserved for the record: typed manual
`full_development_gate=true` on `checks.yml`, process-only unit worker limit one,
all12 controller steps and eight sequential shards per browser mode. Its merged
config retained the root browser/device/rendering/selection settings and the
native profile's90-second outer test timeout. Individual assertions, waits and
CPU budgets remained unchanged; the runner bound was120 minutes. These settings
describe the unsuccessful historical trial, not the governing choice now.

The ordinary push/PR/default-manual CI path still explicitly omits development.
Such CI is not complete local-gate evidence. Any future full run must be one
actual completed exact-candidate run with all twelve stages, `notRun` empty,
complete disjoint browser inventory unions, valid raw/identity reports, expected
CSP controls, an unchanged Edge guard and retained artifacts. Never splice runs.
Production build/deployment/live checks and following-boundary health remain
separate obligations.

## Fixture-only browser cases in the production run

Approved by Avi on 2026-11-12. Production builds always refuse the fixture preview: `next.config.ts` forces `NEXT_PUBLIC_FIXTURE_ENABLED` to `'false'` when `NODE_ENV` is `production`, so `?mode=fixture` shows "Fixture preview is unavailable in this build." and the camp debug hook `window.__cloudiatorCamp` is absent. The gate's production stage (step 5) runs every spec again against that build.

- A browser case that opens `?mode=fixture` or uses the camp harness must skip the production run, as the existing camp specs do: `test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The camp harness runs on the fixture preview only.')` (per file in a `beforeEach`, or as the first line of the case).
- Each task that adds or changes such a case runs the affected specs once in production mode during its task check, after a serialized `CLOUDIATOR_BROWSER_TEST=true NEXT_PUBLIC_FIXTURE_ENABLED=true npm run build` (never during a browser run): `PLAYWRIGHT_STATIC=true PLAYWRIGHT_STATIC_ROOT=.next/browser-test npx playwright test --config <private config> <specs>`. Every fixture-only case must report skipped, not failed or timed out. Record the counts in the task report.

**Observed 2026-11-12 (gate on `6d19c54`):** stages 1-10 and 12 passed, but stage 11 failed 15 production cases from `tests/browser/menu-pin.spec.ts` and the equip fixture-preview case in `tests/browser/equip-from-gladiator.spec.ts`; both opened `?mode=fixture` without the production skip. **Tested fix:** `fb98bf0` added the skip; the production-mode run of both specs reported 46 skipped, and the full gate on `722a0f1` passed 12/12. The task-check run above is adopted as a rule; it is not yet tested on a new task.

## Parallel browser failures under host load

Approved by Avi on 2026-11-25. Playwright runs `fullyParallel` with its default worker count, so a CPU-heavy job elsewhere on the host (a balance simulation, a build or a test run in another worktree) can slow WebGL scenes past an assertion's timeout.

- A case that fails in the parallel run while such a job runs is not product evidence yet. Rerun the same specs with `--workers=1`, and run the failing cases alone (`-g`). Keep every log beside the stage's evidence with a short note.
- Report a product failure only when the case also fails serially. A serial pass with an isolated pass is load timing; record both runs.

**Observed 2026-11-25 (M43 dev stage):** two default parallel runs each failed the same three `dungeon.spec.ts` cases (the map stayed at "Opening the dungeon map…" past 5 s; no page errors) while a Codex balance simulation ran. **Tested:** the two cases passed alone, both with and without the Sound `noAudio` setting, and the serial run of all three specs passed 50/50. The rule as a general practice is adopted, not separately tested.

## The production browser gate on the GitHub runner

Ruling of 2026-12-02 (Claude, systematic debugging of the red `release` runs; recorded for Avi's review). On the GitHub runner
(`CLOUDIATOR_CI=github`) the gate runs the production browser stage with one worker: `scripts/verify.mjs` adds
`--workers=1` there, and the summary line shows it. Tests, assertions, timeouts and retries are unchanged. The local
gate of record keeps Playwright's default worker count. A sharded run already uses one worker per shard.

- **Observed:** six `release` runs failed the production stage, from `43688408631` (`00afe078`) through `46946751241`
  (`7f52bb81`, both attempts). The release runs on `2886b6f8`, `c858a37a`, `ce34fcfd` and `1f1e15ec` failed the same way.
  Only desktop `tests/browser/game-info.spec.ts` cases failed, each at the 30 s test timeout. The mobile runs of the same
  cases passed. The one passing release run (`d30deed`) still took 17–29.5 s for them on desktop.
- **Not a hang:** the traces show every Playwright step finishing, but each one took about 1 s (a click took 5.3 s).
  The runner has no GPU. The `?perf=1` overlay on the runner reads
  `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) …), SwiftShader driver)`, at 3 fps on desktop and 9 fps on
  mobile. Chrome composites in software there, and its console logs `GPU stall due to ReadPixels`.
- **Why it is slow:** with software compositing, every frame of the WebGL camp is read back on the page's main thread. So
  each Playwright step waits for a camp frame. The camp canvas is the viewport, and Phaser ignores the device pixel ratio:
  1280 × 720 on desktop is 2.7 times the pixels of 412 × 839 on mobile. Two workers' camps share the runner's 4 vCPUs.
  The Game Info cases make about 35 steps each after the camp starts.
- **Reproduced on Windows:** Chrome with `--use-angle=swiftshader --disable-gpu-compositing` gives the runner's renderer
  string and the ReadPixels stall. With Chrome, its GPU process and the workers pinned to 4 logical CPUs, round trips grew from 2 ms
  (GPU compositing) to the length of a frame. The full production run with two workers then failed the same desktop case
  at the timeout (`… Task 21 item 9`), with `both Game Info tabs …` at 29.5 s. That is the runner's pattern. With one
  worker the whole run passed 54/54 in 2.7 min, faster than 3.4 min with two. The desktop Game Info cases took 8.5, 12.2
  and 18.2 s. Repeated five times with one worker, all 30 Game Info runs passed; the slowest desktop case took 18.4–19.8 s.
- **Tested on the runner (2026-12-02):** branch `claude/ci-one-worker` (`68ad90f5`) is `release` `7f52bb81` plus this
  change alone. Its run `46971885028` passed all twelve steps (`Result: PASSED (development browser suite not run on
  CI)`). The production stage ran `--workers=1`: 54 passed in 3 min 21 s, against 3 failed in 4 min 35 s in run
  `46946751241` on the same source. The desktop Game Info cases took 9.3, 13.5 and 19.8 s, against 31.9, 31.7 and 32.0 s
  (timed out). The slowest desktop case still uses two thirds of the 30 s budget: if it grows, read its trace before
  changing anything.
- **Not a product failure:** on this PC's GPU the camp runs at 171 fps, and a step's round trip takes 1–2 ms. A player
  whose browser composites in software would still find the page slow behind the camp. That is a possible product
  improvement, not part of this fix.
- **Evidence:** `.superpowers/ci-swiftshader-20261202/` in the Design worktree holds the probe, the emulation config,
  the pinning runner and every log.

## Widened limits in live data

Avi approved this rule on 2026-12-08 (AGENTS.md, "Widened limits in live data"). A gate run only proves the values its
tests use. Before a production data change widens a limit (a longer pass, a bigger stack, a higher cap), find every
client parser and display that reads the field, add a test with the widened live values that fails first, and ship
that client before the data change. In the M53 release every test pass ran exactly 28 days, so the gate passed. The
client then refused the extended 57-day Winter pass for about 14 minutes, until `97d0a6ed`; see
[the release record](release-evidence.md).

## Parallel work

Separate git worktrees have separate `.next` directories. They may run gates at the same time as long as each uses its own Playwright port and its own static server port.

## Evidence

- **Observed 2026-10-14 (Task 15 integration):** a build during a browser run removed `.next/browser-test/dev` and caused 12 infrastructure failures.
- **Tested fix:** the serialized 22-case rerun passed, and the root build-then-browser production gate passed 8 cases.
- **How to report:** a failure caused by overlapping output is an infrastructure fault, not product evidence. Rerun the gate in order before reporting results.
