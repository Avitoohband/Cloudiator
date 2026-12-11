# Arena class balance (patch 2.0.3, idea 198) — design

Status: 11 Dec 2026. Avi asked for it; Claude made the calls (Avi: "skip questions for now. do recommendations").

## Intent

Avi, 11 Dec: "we need to balance the guardian, he has a lot of hp in the arena, so we need to make berserk hit stronger maybe.
watch the logs from the fights and see where and how we can balance, berserk and duelist and guradian".

In the Arena the Guardian beats the Berserker 86-92% and the Duelist 99-100% at levels 10, 20 and 30 (the game's own combat
code, 2,000 fights a pairing; no production data read). The cause is armor: a Guardian's kit passes the Arena's 70% damage
cap (35.5 armor), so harder Berserker hits still land for 11-18. Avi's own idea (Berserker hits harder, Guardian has less
health) stops working once both wear heavy armor.

## Goals

- In the Arena only (Arena bouts, the evening Arena, tournaments, friend spars and practice, which all build Arena fighters):
  1. armor counts half;
  2. health is 175 + 5.25 per Vitality (today 123 + 3.25), so fights last about as long as now;
  3. the Duelist deals 30% more damage.
- Simulated with these values (`logs/arena-balance-20261211/final-opt3.txt`, script hash in `HASHES.txt`): Guardian vs
  Berserker 43-56%, Guardian vs Duelist 48-56%, Berserker vs Duelist 51-56% at levels 10, 20 and 30. These are run with
  `--pop`: each class is a small spread of nearby levels (10-14, 18-22, 26-30) and its two usual weapons, which evens out
  one exact build's hit-count steps (a single level 10 Guardian vs Berserker swings to about 80%). The build check
  (2.0.3 Task 1) re-ran it on the real code: 42-57% (`after-build-pop.txt`).
- Expeditions, dungeons, raids, the Deep and every PvE number stay exactly as they are.
- Every text that states an Arena number says the new one: Attributes help, creation points, the class picker, the Wiki.

## Non-goals

- Item stats, class attribute bonuses, league thresholds, rewards.
- Re-fighting or changing any bout already prepared, a tournament already under way, or a stored replay.

## Approaches

1. **A new rules version v5.** The textbook path for a rules change, but about 160 database checks and about 25 client checks
   compare with exactly `'v4'` (level 30, the Deep, raids, rotations, Hard mode, the evening Arena, the higher leagues). Each
   would first have to accept "v4 or later", restated across dozens of functions in one migration, as v3 did with
   `rules_at_least_v2`. Large, slow, and a mistake switches PvE features off.
2. **The Arena values in v4's Arena fighter build** (*chosen*). `makeFighter`'s Arena path applies them, and they are frozen
   into each Arena fighter when it is prepared, like every other Arena number. Nothing recomputes a frozen fighter: the engine
   checks only its shape, and the database never recomputes health or armor (`safe_battle_log` checks types only). So a bout
   already prepared keeps its numbers, and new ones use the new values. No migration, no switch, no database change.
3. **Tune classes or items** (Avi's first idea). Rejected by the simulation, as above.

Cost of approach 2: v4's Arena numbers differ from 2.0's release. That is safe because v4's Arena results live only in frozen
snapshots and stored logs, which are never recomputed. Decided: the PvE side of v4 is pinned by tests so it cannot move.

## How it works

- `RULES_V4` gains `arenaResources: { healthBase: 175, healthPerVitality: 5.25 }` (overriding v3's), `arenaArmorFactor: 0.5`
  and `arenaClassDamage: { duelist: 1.3 }`. v1, v2 and v3 are unchanged.
- In `makeFighter`, only when the context is `arena` and the rules are v4:
  - health is `floor(175 + 5.25 × Vitality)`;
  - armor is the Arena armor (gear plus the weapon's Guard) × 0.5, rounded to 2 decimals;
  - a Duelist's base damage is × 1.3, rounded to 2 decimals.
  The 70% damage cap is unchanged. These are exactly the simulation's steps.
- The NPC stand-in and matchmaking strength read the frozen fighter, so they follow on their own. Leagues come from level,
  points and gear, not strength.
- *Superseded 2026-12-11: Avi chose "Count armor in it".* This spec first said matchmaking stays unchanged because strength
  (health × damage) rises for everyone once. The final review showed it does not: strength never counted armor, so it rose
  ×1.5 for armored classes and ×1.9 for the Duelist, and pairing by nearest strength kept handing a Guardian lower-level
  opponents. Under v4 the Arena strength estimate (`estimateArenaStrength`, the pairing, the evening and the bot window,
  all from the stored `arenaStrength`) is now divided by the share of a reference attacker's damage that reaches the
  fighter: `(1 − armor reduction, capped at 70%) × incoming stance × hit chance of Precision 5 against its Agility ÷ the
  same against Agility 5`. Dungeon grouping (`estimateArenaStrengthCents`) keeps the old estimate. Standings' "Current
  combat strength" rises for armored, defensive and nimble gladiators. Strength-matched fights, both usual weapons per class
  (`logs/arena-balance-20261211/matchmaking.mts`, 100 fights a pair):

  | Pairing by | Levels | Guardian beats Berserker | Guardian beats Duelist | Berserker beats Duelist |
  |---|---|---|---|---|
  | today's strength, 2.0 Arena | 14-26 | 100% | 99.8% | 41.8% |
  | today's strength, 2.0.3 Arena | 14-26 | 97.5% | 87.7% | 26.5% |
  | armor only | 14-26 | 89.1% | 45.1% | 15.8% |
  | armor and stance | 14-26 | 40.9% | 18.4% | 27.3% |
  | **armor, stance and dodging (built)** | 10-14 / 14-26 / 26-30 | 49.7 / 50.4 / 49.3% | 51.8 / 50.1 / 48.1% | 50.5 / 49.8 / 48.0% |

  No database change: SQL stores and compares the worker's `arenaStrength` and checks only its format, so the release's quiet
  window (below) also keeps a boundary from pairing a strength stored before the deploy with one computed after it.
- Per-kit fights at equal level (final review, `nominal.mts`/`combos.mts`): the weapon decides more than the class. A sword
  Guardian beats an axe Berserker 75-80%, a sword Guardian beats a sword Berserker 39%, an axe Guardian beats a sword
  Berserker 25%. Avi chose on 2026-12-11 to tune the Arena axe in 2.0.3.
- *Arena weapons, decided 2026-12-11: Avi chose "Strength per second" and "Leave the bow".* Strength added 0.5 damage to
  every hit, so fast weapons got more from it: the axe lost to the sword 61-83% for every class
  (`logs/arena-balance-20261211/weapons-now.txt`), and no axe numbers suited both a Berserker (high Strength) and a
  Guardian (low Strength) (`axe-grid.txt`). In the v4 Arena, `makeFighter` now adds Strength's damage for each second of the
  weapon's own swing (its Arena profile interval, before Agility): `weapon damage + 0.5 × Strength × interval ÷ 1 s`,
  rounded to cents when the interval is not 1 s, before the class bonus. `RULES_V4.arenaWeapons` retunes the tier-10 axe
  (20 → 19 damage, 9.5 → 7.5 Guard) and spear (24 → 21 damage, 13.5 → 10 Guard); the sword, the bow and the old v1 tiers 1
  and 5 keep v3's numbers. Expeditions, dungeons and v1-v3 keep Strength per hit. Built code, same class and level
  (`weapons-built.txt`, 100 fights × 5 levels a cell): a Guardian's or Berserker's weapons win 39-59% against each other; a
  Duelist (no shield) does best with the bow (a sword beats it 29-31%), as Avi chose. Strength-matched pairing with both
  usual weapons per class (`matchmaking-built.txt`): 45.5-54.2% for every pairing at levels 10-30. Equal-level population
  (`after-weapons-pop.txt`, `--pop`): Guardian beats Berserker 52 / 41 / 37% at L10 / L20 / L30, Guardian beats Duelist
  64 / 64 / 58%, Berserker beats Duelist 58 / 62 / 61%; the Duelist lost ground because its spear lost damage. A 40%
  Duelist bonus gives 49 / 54 / 46% and 51 / 53 / 49%; a flat Guardian bonus cannot follow the Berserker's rise with level.
  The bow as a PvE Ranger weapon is idea 200 for 2.1.
- *Superseded 2026-12-11: Avi chose "Raise to 40%".* The Duelist's Arena damage bonus is 40%
  (`arenaClassDamage: { duelist: 1.4 }`), not the 30% (1.3) this spec names above; the class help text and the changelog
  say 40%. Built code (`after-duelist-pop.txt`, `--pop`): Guardian beats Berserker 52 / 41 / 37%, Guardian beats Duelist
  49 / 54 / 46%, Berserker beats Duelist 51 / 53 / 49% at L10 / L20 / L30; strength-matched fights
  (`matchmaking-final.txt`) 43.8-54.3% for every pairing.
- Practice runs in the browser with the same `makeFighter`, so it matches after the client release.
- Texts: `stat-numbers.ts`, `creation-points.ts`, `profile-card.ts` (Armor help: Arena armor counts half),
  `class-bonus.ts` (Duelist: 30% more damage in the Arena), the Wiki draft's "123 + 3.25" and the 2.0.3 Wiki pending section.
  The changelog moves the bullet to Built.

## Release (each step needs Avi's go)

Deploy the Edge functions that build Arena fighters (`game-worker`, `game-command`) in a quiet window, with no Arena boundary
being prepared, so an evening never pairs one fighter frozen before the deploy with one frozen after. Then release the client.
No database push.

## Checks

- Unit: `makeFighter` Arena values for each class at levels 10, 20 and 30 match the simulation's fighters (health, armor,
  base damage); expedition fighters are byte-identical to before for every class; v1, v2 and v3 fighters are unchanged.
- The win rates above, re-run with the build's own `makeFighter` (no simulation overrides, `--pop`), within 40-60% for each pair.
- Battle logs from new fighters pass the database's acceptance (`accept_arena_result`).
- Browser: the Attributes help and class picker show the new numbers.
