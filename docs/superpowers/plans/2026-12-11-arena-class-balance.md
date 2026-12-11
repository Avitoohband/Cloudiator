# Arena Class Balance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Arena only, armor counts half, health is 175 + 5.25 per Vitality, and the Duelist deals 30% more damage.

**Architecture:** Three new Arena values in `RULES_V4`, applied in `makeFighter`'s Arena path and frozen into each Arena fighter
snapshot when it is prepared. No new rules version, no migration, no database change; PvE and v1-v3 stay byte-identical.
Player texts that state Arena numbers read the v4 values.

**Tech Stack:** TypeScript domain (`supabase/functions/_shared/domain`, run by Deno Edge functions and the Next.js client),
Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-arena-class-balance-design.md`

## Global Constraints

- Values: `arenaResources: { healthBase: 175, healthPerVitality: 5.25 }`, `arenaArmorFactor: 0.5`, `arenaClassDamage: { duelist: 1.3 }`.
- Order inside the Arena path, matching the simulation: health `Math.floor(175 + 5.25 × Vitality)`; armor = today's Arena armor
  (gear plus weapon Guard) × 0.5, then `Math.round(x * 100) / 100`; a Duelist's `baseDamage` × 1.3, then `Math.round(x * 100) / 100`.
- Only `context === 'arena'` with `isRulesV4(rules)`. Expedition fighters and every v1, v2 and v3 fighter are unchanged.
- The 70% damage cap (`maximumArmorReduction`) and every PvE number stay unchanged.
- No database migration and no Edge contract change. Release steps are not part of this plan (each needs Avi's go).
- Player words: "Arena and tournaments", Armor (not Armour), no internal names in texts, the Wiki or the changelog.

## Review Focus

1. A bout prepared before the deploy and fought after it: its frozen fighter (old numbers, `rulesVersion: 'v4'`) must still
   validate and fight unchanged (Task 1 test).
2. The NPC stand-in made from a new fighter: 85% of the new health and the same halved armor (Task 1 test).
3. A fighter with no armor and no weapon: armor 0, never NaN or -0 (Task 1 test).
4. Practice in the browser builds both fighters with the active rules, so it shows the new health (Task 2 test).
5. Texts under v3 rules (retained, for old seasons' screens) keep v3's numbers; under v4 they show the new ones (Task 2 test).

---

### Task 1: The Arena values in v4's fighter build

**Files:**
- Modify: `supabase/functions/_shared/domain/rules-v4.ts`, `supabase/functions/_shared/domain/combat.ts:39-67`
- Test: `tests/domain/arena-balance.test.ts` (new)

**Interfaces:**
- Produces: `RULES_V4.arenaResources` `{ healthBase: 175, healthPerVitality: 5.25 }`, `RULES_V4.arenaArmorFactor: 0.5`,
  `RULES_V4.arenaClassDamage: { duelist: 1.3 }` (typed through `RulesV4 = typeof RULES_V4`).

- [ ] **Step 1: Write the failing tests** in `tests/domain/arena-balance.test.ts`. Build one valid level 10, 20 and 30 build per
  class (reuse the builders in `tests/domain/combat-v3.test.ts` or `arena.test.ts`; Guardian in heavy armor with a shield, Berserker
  with an axe, Duelist with a sword). `BASE = { ...RULES_V4, arenaResources: RULES_V3.arenaResources, arenaArmorFactor: 1, arenaClassDamage: {} }`.
  - `'v4 Arena health is 175 + 5.25 per Vitality'`: `maxHealth === Math.floor(175 + 5.25 * attributes.vitality)` for every build.
  - `'v4 Arena armor counts half'`: `arena.armor === Math.round(makeFighter(b, 'arena', BASE).armor * 0.5 * 100) / 100`.
  - `'a Duelist deals 30% more base damage in the Arena, the others unchanged'`: Duelist `Math.round(base.baseDamage * 1.3 * 100) / 100`;
    Berserker and Guardian `baseDamage` equal BASE's.
  - `'expedition fighters and v3 Arena fighters are unchanged'`: `makeFighter(b, 'expedition', RULES_V4)` deep-equals
    `makeFighter(b, 'expedition', BASE)`; under `RULES_V3` an Arena fighter's `maxHealth === Math.floor(123 + 3.25 * vitality)`
    and its armor is not halved.
  - `'a fighter frozen before the change still fights'` (Review Focus 1): a v4 Arena snapshot from BASE passes `validFighter(s, RULES_V4)`
    and `simulateBattle` with it and a new fighter returns a log whose participants keep the old snapshot's `maxHealth` and `armor`.
  - `'the NPC stand-in follows the new fighter'` (Review Focus 2): `makeFallback(f).maxHealth === Math.floor(f.maxHealth * 0.85)`
    (check `rules.arena.npcHealthDamageMultiplier` is 0.85) and `.armor === f.armor`.
  - `'no armor and no weapon gives armor 0'` (Review Focus 3): `Object.is(fighter.armor, 0)`.
- [ ] **Step 2: Run** `node node_modules/vitest/vitest.mjs run tests/domain/arena-balance.test.ts`. Expected: FAIL on health,
  armor and Duelist damage; the unchanged-fighter cases pass.
- [ ] **Step 3: Implement.** Add the three values to `RULES_V4`. In `makeFighter`, after today's Arena numbers are computed and only
  for `context === 'arena' && isRulesV4(rules)`: armor × `arenaArmorFactor` and the class's `arenaClassDamage` factor on `baseDamage`,
  each rounded as in Global Constraints (`+ 0` to avoid `-0`). Health already reads `rules.arenaResources`.
- [ ] **Step 4: Run** the new test, then `tests/domain/combat.test.ts tests/domain/combat-v3.test.ts tests/domain/arena*.test.ts
  tests/rules-version.test.ts`, then the whole unit suite. Expected: the new test passes; any old test that pins a v4 Arena
  number is updated to the new value with a `Ruling:` line (never a v1-v3 or PvE expectation).
- [ ] **Step 5: Re-run the simulation with the build itself:** `node ../logs/arena-balance-20261211/arena-class-balance.mts baseline --n 2000 > ../logs/arena-balance-20261211/after-build.txt`.
  Expected: every class pair between 40% and 60% at levels 10, 20 and 30 (the spec's 43-56%).
- [ ] **Step 6: Database acceptance.** Settle Edge, then `CLOUDIATOR_EDGE_ENV=.env.edge.fake.local node scripts/test-db.mjs tests/db/arena.test.ts`
  (its logs come from the domain's `makeFighter`). Expected: PASS, Edge container start time unchanged.
- [ ] **Step 7: Commit** `rules-v4.ts`, `combat.ts`, the new test and any updated test: `feat: Arena balance: armor counts half, more health, Duelist hits harder`.

### Task 2: Arena numbers in the texts, the Wiki and the changelog

**Files:**
- Modify: `src/features/character/stat-numbers.ts:43-60`, `src/features/character/creation-points.ts:62-70`,
  `src/features/character/profile-card.ts` (`STAT_HELP_V3` Armor), `src/features/character/class-bonus.ts` (`CLASS_MEANING.duelist`),
  `docs/game-info/wiki.draft.json` ("123 + 3.25"), `docs/game-info/wiki-2.0.3-pending.md`, `docs/CHANGELOG.md`
- Test: `tests/features/stat-numbers.test.ts`, `tests/features/balance-v3-texts.test.ts`, the practice unit test that builds
  practice fighters (find with `grep -rln practice tests/features tests/domain`)

**Interfaces:**
- Consumes: Task 1's `RULES_V4` values.

- [ ] **Step 1: Write the failing tests.**
  - Under `RULES_V4`: Health numbers line ends `Arena and tournaments: base 175, plus 5.25 for each Vitality.`; Vitality's line is
    `Each point adds <PvE per Vitality> health, 5.25 in the Arena.`; the creation hint `+<PvE> health per point, 5.25 in the Arena`.
  - Under `RULES_V3`: the same lines still say 123 and 3.25 (Review Focus 5).
  - The v4 Armor help contains `Armor counts half in the Arena and tournaments.`
  - `CLASS_MEANING.duelist === 'From points and gear alike: faster, and hits more often. 30% more damage in the Arena.'`
  - Practice (Review Focus 4): a practice fighter built under the active v4 rules has `maxHealth === Math.floor(175 + 5.25 * vitality)`.
- [ ] **Step 2: Run** those test files. Expected: FAIL on the v4 lines and the Duelist sentence.
- [ ] **Step 3: Implement.** Add v4 variants (`STAT_NUMBERS_V4`, `ATTRIBUTE_NUMBERS_V4`, `ATTRIBUTE_HINTS_V4`, v4 Armor help)
  chosen with `isRulesV4(rules)` before the v3 check, reading `RULES_V4.arenaResources`. Wiki draft: replace "123 + 3.25" with
  "175 + 5.25" and add one sentence: armor counts half in the Arena and tournaments, and the Duelist deals 30% more damage there.
  `wiki-2.0.3-pending.md`: a section "## Arena balance [Arena]" in player words. CHANGELOG 2.0.3: move the Arena balance bullet from
  Planned to Built (≤ 240 characters, plain text).
- [ ] **Step 4: Run** the Step 1 files, `tests/static.test.ts tests/domain/patch.test.ts`, the whole unit suite, `tsc --noEmit`,
  then the browser specs that read these texts (`grep -rlE "Arena and tournaments|in the Arena" tests/browser`, including
  `profile-card.spec.ts`). Expected: PASS; look at one screenshot of the Attributes help.
- [ ] **Step 5: Commit** the texts, docs and tests: `feat: Arena balance numbers in the help texts, Wiki and changelog`.
