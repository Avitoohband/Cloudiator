# Schedule rotations implementation plan

> For implementers, use test-driven development and verification before completion. Leave changes unstaged for Claude’s integration.

**Goal** — Add a three-game-day Schedule rotation and four-date one-off calendar in Cloudiator 2.0.

**Architecture** — Keep versioned, owner-scoped rotation and exact-slot pin state in Postgres. Resolve the effective choice before the existing dated-party and Deep precedence, then keep the v4 slot, combat and reward pipeline in place. Expose a bounded authenticated calendar through `game-command` and place the editor in Schedule.

**Spec** — [Approved rotations design](../specs/2026-11-26-rotations-design.md) and [approved copy](../../../.superpowers/design/2026-11-26-rotations/README.md).

## Constraints

- Level 5 unlock, three days and nine choices, changes at next game morning, Today plus next three game days, and 20 meaningful accepted changes per game day. Use v4, the existing two-Training ceiling, existing event cutoffs and current combat and reward paths.
- Use only `supabase/sql/48-rotations.sql` for new SQL. Restate full changed definitions from their latest SQL40–46 source. Coordinate collisions with SQL47 and SQL49 at integration. Claude owns migrations, DB and browser execution, the Git index and commits.
- Offline only. Use the installed runners, the guarded Vitest unit configuration and no dotenv reads. Add tests before production changes. For DB and browser cases, stage executable Red cases and give Claude the runtime protocol.

## Task 1 — Balance gate

- [x] Pin deterministic v4 source and input seeds. Run the rotations simulation and produce `docs/balance/2026-11-26-rotations-sim.md` and `.json`, including paired equivalent schedules and representative population, grouping, reward, stamina, Training, Deep and tournament cohorts. Compare equivalent frozen Arena and default Battle plan outcomes. All seven gate counters were zero before production implementation began.

## Task 2 — Planning transport and domain

- [x] Write and run failing unit tests for strict rotation command shapes and the Edge route. Add `supabase/functions/_shared/contracts/rotations.ts` with fixed shape types, validation and a `ScheduleRotationsRead` contract. Add three `GameCommand` kinds `save-rotation`, `set-rotation-enabled`, `set-day-override`. Route through `public.rotation_command(actor_id, operation_id, input)` and guarded `POST /game-command` with `{kind:'read-rotations'}` calling `public.schedule_rotations_read(actor_id)`. Add `GameGateway.readRotations` and a default in `tests/browser/live-routes.ts`.
- [x] Run the same tests and verify existing command transports and reads. Verify a four-date calendar, frozen slot shapes, and that level, disabled activity and lockout fallbacks retain their owner-only reasons.

## Task 3 — SQL48 and DB regressions

- [x] Write `tests/db/rotations.test.ts` for initial and legacy reads, exact cutoffs and wrap, stale CAS, no-op and same-operation replay, independent pins, booking precedence, pause/keep/restart and task-specific cap. Include service-role execution, two-account projection and denied direct reads/writes, booked → pin and pin → booked, and v4 boundary selection when running state is frozen. Use `q.json(object)` for structured parameters. Add the active signatures and storage to the access matrix and capacity model.
- [x] Implement private `schedule_rotations` and `schedule_day_overrides`, approved cutoff and bounded cleanup, SQL plan validation and canonical resolver, receipt budget and ACLs. Integrate with the latest SQL46 boundary snapshot, SQL rules fence and dated bookings. Preserve historical job payloads, mutually exclusive bookings and exact rules for fallback. Ensure historical fixture restores retain newer definitions. Run offline SQL checks.
- [ ] Claude runs the source-applied DB tests, then migration-only replay, ACL audit and 50-character timing checks on the integrated head.

## Task 4 — Schedule UI and deterministic art

- [x] Write `tests/browser/rotations.spec.ts` first. Use the existing desktop and 360 px project setup and explicit production-static skip on the intercepted owner group. Cover the level gate, save and day persistence, one-off booked override, clear, pending pause, conflict, keyboard focus and ambiguous-save retries.
- [x] Add the editor and calendar under `src/features/schedule`, using the ordinary picker choice and forecast helpers and official booking redirects. Show immutable started slots and preserve a confirmed newer read if a stale save returns. Reuse the existing deterministic Schedule art. Run `node assets/source/build-assets.mjs --check`.
- [ ] Claude runs the browser cases at 1280 and 360 px and checks static-mode selection after the isolated build.

## Task 5 — Handoff

- [x] Run focused Red/Green evidence, the offline unit suite with probed named exclusions, and serialized `npm run typecheck`. Record excluded tests and all unexecuted gates separately.

## Handoff files and checks

- **SQL.** `supabase/sql/48-rotations.sql` uses the SQL42 stamina resolver, SQL43 owner view, SQL45 cleanup and SQL46 boundary advance, snapshot and receipt list as the restatement bases. Compare any overlapping SQL47 and SQL49 definitions when integrating. Merge receipt kinds, before-boundary features and the economy replay list from all three sources.
- **Edge and gateway.** `_shared/backend/commands.ts`, `_shared/backend/database.ts`, `_shared/contracts/{commands,reads,rotations}.ts`, `_shared/domain/schedule-choice.ts`, and `src/lib/api/{gateway,reads}.ts`. The separate owner marker keeps pre-SQL48 clients and fixtures on the existing schedule. The new calendar projection does not signal activity.
- **Client.** `src/features/schedule/{RotationsPanel.tsx,RotationsPanel.module.css,SchedulePanel.tsx,use-rotations.ts,rest-stamina.ts,stamina-text.ts}` and `src/features/shell/CampShell.tsx`.
- **Tests.** `tests/backend/{rotations,commands}.test.ts`, `tests/api/{live-routes,rested-read}.test.ts`, `tests/domain/rest-stamina.test.ts`, `tests/scripts/rotations-sql.test.mjs`, `tests/browser/{rotations.spec,live-routes}.ts`, `tests/db/{rotations,access-matrix,economy}.test.ts` and `tests/performance/capacity-model.ts`.
- **Balance.** `scripts/balance/{rotations,rotations.test}.mjs` and `docs/balance/2026-11-26-rotations-sim.{md,json}`. The recorded baseline is v4 with the battle plan and PvE roles. The offline model passed exact parity across 3,402 pairs and is separate from the concurrency and capacity gates.
- **Offline evidence.** `.superpowers/rotations-evidence/` contains the RED logs, the restricted suite results and the 120 named exclusions with reasons. TypeScript and all seven Edge entrypoints passed, six Edge tests passed, and the deterministic asset check passed for all 64 files.

Claude’s source-applied runtime run covers `tests/db/rotations.test.ts`, `access-matrix.test.ts`, `action-cap.test.ts`, `economy.test.ts`, `capacity.test.ts`, `pve30.test.ts` and `strategy.test.ts`. Include `tests/browser/rotations.spec.ts` for desktop and phone. Apply SQL48 with rollout off. The DB fixtures enable rotations in their controlled clocks. Keep the 120-second gate at 50 characters and verify migration-only replay, ACLs, schema fingerprint, and source lint before activation.

For a separately authorized rollout, take the exclusive rules fence `(1600001, 1)` and lock the singleton coordinator row in one transaction. Set `rotations_from_slot` to a future unopened game morning while active rules are v4, the enable field is empty, and the publication watermark and all opened boundaries precede the target. A stop uses `rotations_off_from_slot` under the same guards. The worker retains each opened boundary’s freeze decision.
