# Potions place and automatic stamina potions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, Avi's method for 2.0.3) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a Potions section in My gladiator, a switch that drinks stamina potions at an activity's start instead of resting, and the Schedule, notice and Results words that go with it.

**Architecture:** the server drinks inside `private.boundary_snapshot` (phase 5) before the frozen snapshot is written, using one helper shared with `boundary_check_stamina` (phase 6) for "rest reason and cost", so a potion is only drunk when it makes the activity run. A new owner setting and command follow `set_tournament_opt_in`. The client's stamina walk simulates the same drink for previews.

**Tech Stack:** Postgres (Supabase, SQL sources + generated migration), Deno Edge (game-command), Next.js/React client, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-potions-place-design.md`

## Global Constraints

- Allowance: at most 2 stamina potions a game day (`STAMINA_POTION.perGameDay`), +30 each (`STAMINA_POTION.restore`), capped at the maximum. One game day = 3 slots; a slot is 4,800,000 ms.
- Texts verbatim from the spec (switch label, help, Schedule line, Results line, health saved line).
- SQL source `supabase/sql/68-potions-place.sql` with a `-- BEGIN/END SQL68 RESTATEMENTS` block and `[68,'potions-place']` appended to `restatementChain` in `tests/db/economy.test.ts`; migration M59 by the AGENTS.md workflow (lint before pull, replay, fingerprint byte-equal, access audit).
- Never edit a committed migration. `npm run test:db` only while nothing else browses or edits. No build and browser run at once.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage by name.

## Review Focus

1. A Training past its daily limit, a locked hard mode, an unready raid or an under-level dungeon with low stamina and the switch on: no potion drunk (the shared helper).
2. Catch-up: a day row dated after the slot's game day counts as that day's (as the manual drink) and keeps its later day; never moved backwards.
3. Potions reserved (pending build, market listing) are never drunk; two stacks of 1 can give a 2-potion drink.
4. Arena evening with a drink: pairing and `accept_pairing` see the post-drink stamina (the snapshot), the debit leaves the right stamina.
5. The Worn equipment jumps (`openBattlePlan`, the Plan a build request) still land on Worn equipment after the section is added.

---

### Task 1: Server rules (SQL68)

**Files:** Create `supabase/sql/68-potions-place.sql`, `tests/db/auto-stamina-potions.test.ts`. Modify `tests/db/economy.test.ts` (chain), `tests/db/access-matrix.test.ts` and `scripts/access-audit.sql` expectations if they enumerate functions/columns, `tests/performance/capacity-model.ts` only if a table is added (none planned).

**Interfaces — Produces:**
- `public.gladiators.auto_stamina_potions boolean not null default false`
- `public.activities.stamina_potions_drunk smallint not null default 0 check (stamina_potions_drunk between 0 and 2)`
- `private.boundary_rest_and_cost(requested jsonb, snapshot jsonb, rules_version text, has_plan_origin boolean, gladiator_id uuid, target bigint) returns table(rest_reason text, cost bigint, kind text)` — the `chosen`/`priced` logic of `boundary_check_stamina`, verbatim.
- `private.boundary_stamina_drink(gid uuid, target bigint, cost bigint, stamina bigint, maximum bigint) returns integer` — units drunk (0-2); consumes units, writes `stamina_potion_days`, raises `gladiators.stamina_current`.
- `public.set_auto_stamina_potions(actor_id uuid, operation_id uuid, input jsonb) returns jsonb` — command `{kind:'set-auto-stamina-potions', operationId, enabled}`; value `{enabled, receivedAtMs}`.
- `public.owner_state` gains `autoStaminaPotions` (boolean).

- [ ] Step 1: write `tests/db/auto-stamina-potions.test.ts` cases: off rests as today; on + 1 potion enough → drinks 1 (activity runs, snapshot `starting.stamina.current` = post-drink, `stamina_potions_drunk`=1, day row 1, one unit gone); needs 2 → 2; 1 left in allowance and needs 2 → 0; Training past limit → 0; cost above maximum → 0; reserved/pending-build units untouched; two stacks of 1 → 2 drunk; bot directive → 0; day row on a later game day → 0 and unchanged; Arena evening with a drink pairs (snapshot stamina ≥ arena cost) and the debit leaves `post-drink − cost`; command set / same-value no-op without receipt / receipt replay / `processing`; `owner_state.autoStaminaPotions`.
- [ ] Step 2: run it: `node node_modules/vitest/vitest.mjs run --config vitest.db.config.ts tests/db/auto-stamina-potions.test.ts` (or the repo's db test command for one file). Expected: FAIL (missing column/function).
- [ ] Step 3: write SQL68: columns; helper (verbatim move of the CTE logic); `boundary_check_stamina` restated to use the helper (no behaviour change); drink function; `boundary_snapshot` restated: build the snapshot jsonb in a variable, call the helper with it, call the drink when `bot_directive is null and g.auto_stamina_potions and cost > stamina`, write the post-drink stamina into the snapshot and `stamina_potions_drunk` into the activity insert; command; `owner_state` restated with the key; grants (activities column select for its owner as the other columns; functions to service_role only); replay block.
- [ ] Step 4: apply locally (psql fallback per AGENTS.md), rerun the new file → PASS; then the affected files: potions, health-potions, economy, activities, tournaments, parties, raids, hard-mode, rotations, access-matrix → PASS.
- [ ] Step 5: commit `feat: drink stamina potions at an activity's start when the switch is on (SQL68, 2.0.3)`.

### Task 2: Migration M59

- [ ] Lint the source-applied schema (`db lint --local --schema public,private --fail-on warning`), generate with `db diff`/`db pull`, complete omissions from SQL68 (grants, order: functions before CHECKs/triggers), clean reset + replay migrations only, lint again, schema fingerprint byte-equal with source on M58, access audit, the Task 1 db tests on the replay. Record M59 in `docs/operations/migrations.md`. Commit.

### Task 3: Command through game-command

**Files:** `supabase/functions/_shared/contracts/commands.ts` (type + parse), `supabase/functions/_shared/backend/commands.ts` (route, mutating list), `supabase/functions/_shared/backend/database.ts` (RPC), tests in `tests/backend/commands.test.ts` and the contracts tests. Mirror `set-tournament-opt-in` exactly.
- [ ] RED test: the command parses, routes to `set_auto_stamina_potions`, its refusals map as opt-in's. GREEN. `npm run typecheck` (Deno, offline). Commit.

### Task 4: Owner read, gateway and fixture

**Files:** `supabase/functions/_shared/contracts/reads.ts` (`autoStaminaPotions?: boolean`), `src/lib/api/reads.ts` (parse; absent → false), `src/lib/api/gateway.ts` if commands are typed there, `src/lib/api/fixture-gateway.ts` (state + command), the activities read used by Results (add `stamina_potions_drunk` → `potionsDrunk` on the owner's rested/finished rows). Tests: `tests/api/owner-read.test.ts`, the Results read test. Commit.

### Task 5: Preview walk and texts

**Files:** `src/features/schedule/rest-stamina.ts`, `src/features/schedule/stamina-text.ts`, callers (SchedulePanel, CampShell notice, RotationsPanel) pass `{ auto, potions, drunkToday }`; tests `tests/domain/stamina-notices.test.ts` + a new walk test.
- Walk state gains `potions` and `drunk` (reset at `index % 3 === 0`); `paid` drinks the fewest (1, 2) when auto is on; outcome/verdict `{kind:'potion', needs, has, potions, after}`; a `stamina` outcome with auto on carries `reason: 'no-potion' | 'daily-limit'`; merge key includes potions and drunk.
- `slotMark` potion → `{ tone: 'quiet', text: '🧪 A stamina potion will be drunk first: needs N, will have H (H2 after it).', hint: 'Stamina after: A' }` (two: "2 stamina potions"); stamina with reason → hint starts "You have no stamina potion to drink. " / "2 of 2 stamina potions drunk this game day. ".
- `nextSlotNotice` → null for a potion verdict. Commit.

### Task 6: The Potions section

**Files:** `src/features/character/CharacterPanel.tsx` (section `{ id: 'potions', name: 'Potions' }` after `level`), new `src/features/character/PotionsSection.tsx` (+ module CSS), `src/features/shell/CampShell.tsx` (`setGladiatorSection(3)` → `PLAN_SECTION`), the health share command built from pending/current build (reuse BuildPanel's command shape), browser test `tests/browser/potions.spec.ts` (switch posts the command, state lines, health change posts queue-build with only the share changed, Worn equipment jumps), unit tests for any text helpers. Update browser tests that count 5 sections. Commit.

### Task 7: Results line

`stamina-text.ts` `drankBeforeText(name, kindName, potions, gain)` → "Aster drank a stamina potion before the Expedition: +30 stamina." / "drank 2 stamina potions … +60 stamina."; shown in ResultsPanel for the owner's own activity with `potionsDrunk > 0`. Tests: domain text + Results render. Commit.

### Task 8: Docs and full gate

CHANGELOG 2.0.3 Built bullet (≤240 chars), `docs/game-info/wiki-2.0.3-pending.md` (Potions section, the switch), ROADMAP built, Future Updates entry left until release. Full unit, tsc, Deno typecheck, `npm run test:db` (alone), affected browser specs serialized. Final whole-branch review (fresh reviewer). Commit.
