# Potions place and automatic stamina potions (2.0.3)

Avi, 2026-12-08 (idea 184): "one place to mange potions for stamina and health, auto consume for both. if stamina consume
sholuld remove the message of the 'not enough stamina'. if potions of stamina gonna be consumed, write in the hint of the not
enough stamina." He chose 2.0.3. On 2026-12-11 he approved the clickable mockup ("Looks good",
https://claude.ai/artifact/UeZ24jer3g666qSmvCLAme) and chose:

- **Where:** its own **Potions** section in My gladiator, after Level and stamina. My gladiator then has 6 sections. The quick
  Drink beside the stamina bar in Level and stamina stays.
- **Health timing:** a health potion change made in the Potions section counts **from the next activity**, as a change in Plan a
  build does today (it is the same battle-plan setting).

## Why

Players lose activities to "Resting (not enough stamina)" while they hold stamina potions, and the potions live in two places
(Inventory's card and Plan a build's health setting). One place, and a switch that drinks for you, keeps the plan running.

## What the player gets

1. **My gladiator › Potions** (section 3 of 6):
   - **Stamina potion ×N** with its line (`+30 stamina · K of 2 drunk this game day`) and **Drink · +30** (the existing
     drink command).
   - A switch **Drink one by itself before an activity**, with the help line "When your next activity needs more stamina than
     your gladiator has, it drinks a stamina potion instead of resting. These count toward the 2 a game day." When on, a state
     line: what the next activity will do (drinks one first), or why it can't (no stamina potion; 2 of 2 drunk this game day,
     with the next game day's time).
   - **Health potion ×N** with "In a fight: Never drink one / Below 25% / 40% / 60% health" — the battle plan's
     `healthPotionBelow`. A change queues the battle plan with only that share changed (no fee: class and points unchanged)
     and says "Saved. It counts from your next activity, as a battle plan change does."
   - "Need more? Shops › Potions (the Healer, for gold)."
2. **Schedule:** a part that would rest for stamina, when the switch is on and a potion can be drunk, reads
   `🧪 A stamina potion will be drunk first: needs 30, will have 12 (42 after it).` then `Stamina after: 12`. No amber warning,
   and the corner "Not enough stamina for your next …" notice is not shown. With the switch on but no drink possible, the
   warning and notice come back, the hint starting with the reason ("You have no stamina potion to drink." / "2 of 2 stamina
   potions drunk this game day.").
3. **Results:** the owner's line for an activity that drank: `Aster drank a stamina potion before the Expedition: +30 stamina.`
   (two: "drank 2 stamina potions … +60 stamina").

## Rules (server)

- The setting is `gladiators.auto_stamina_potions` (default off), changed by a new command `set-auto-stamina-potions`
  `{enabled}` that follows `set_tournament_opt_in` (receipt, the same-value no-op, the shared free-change budget, the
  `processing` refusal).
- **When it drinks:** at a slot boundary, while the activity's snapshot is taken (`boundary_snapshot`, phase 5). The snapshot
  is frozen and Arena pairing, the tournament split and the debit all read its stamina, so the drink happens before the
  snapshot is written and the snapshot holds the stamina after the drink.
- **Only when it makes the activity run:** the drink uses the same "would it run, and what does it cost" rule as
  `boundary_check_stamina` (phase 6): the Training allowance, hard-mode lock, rotation entry reason, raid readiness, level and
  Deep checks. A shared helper computes `(rest_reason, cost)` for both phases, so the two can never disagree and a potion is
  never drunk for an activity that rests for another reason. It drinks the fewest potions (1, else 2) with which
  `min(maximum, stamina + 30·n) >= cost`; if none does, it drinks none.
- **Allowance:** the same 2 a game day as the manual drink (`public.stamina_potion_days`), counted on the boundary slot's game
  day (`slot / 3`). A day row dated that game day or later counts as that day's and keeps its later day, exactly as the manual drink counts it.
- **Which potions:** unreserved stamina-potion units not in a pending build, first stacks by id (as the manual drink).
- **Who:** human gladiators only (never a bot directive), any activity kind whose cost is known.
- **Tournament evenings:** a gladiator opted into the tournament whose Arena would rest for stamina still drinks at the cutoff,
  although the bracket would take them at 0 stamina. Avi, 2026-12-11, from the final review: "Keep drinking". The +30 stays, and
  it covers an evening when no bracket forms.
- **Record:** `public.activities.stamina_potions_drunk` (0-2) on the activity row, readable by its owner; the Results line reads
  it. No receipt (the boundary is not a command).
- The owner read gains `autoStaminaPotions: boolean`.

## Client preview

`rest-stamina.ts`'s walk (used by Schedule, the corner notice and Rotations) simulates the same drink when the switch is on:
potions owned (unreserved), drunk this game day (reset at each game day start in the walk), and the +30 capped at maximum. A
new verdict `{ kind: 'potion', needs, has, potions, after }`; `slotMark` and `nextSlotNotice` handle it as above. The server
stays the authority: a preview can differ if potions are sold or drunk meanwhile.

## Approaches considered

- **Drink in phase 6 (`boundary_check_stamina`)**, where every rest reason is known: rejected, the snapshot is frozen by
  trigger and Arena pairing (`pairing_input`, `accept_pairing`), the worker's tournament split and others read its stamina;
  each would need restating to add the drink.
- **Drink in phase 5 with a partial check** (only the cost): rejected, it would waste potions on a Training over its limit, a
  locked hard mode or an unready raid.
- **Chosen:** phase 5 with the shared helper (above).

## Non-goals

- No automatic health potions beyond today's battle-plan setting (they already drink themselves in fights).
- The "Drink a stamina potion" button on the stamina notice (Future Updates "Quicker buttons") is a separate 2.0.3 item.
- No change to the manual drink, its allowance or its texts.

## Builder's calls (Claude, *recommended*)

- Section id `potions`; the hard-coded `setGladiatorSection(3)` calls become `PLAN_SECTION`.
- The health select builds the queue-build command from the pending build if any, else the current build, keeping its
  `freeReset` flag; refused or busy states reuse the battle plan's texts.
- SQL source `68-potions-place.sql` (with its replay block and `reapplyEconomy()` entry), migration M59, game-command v19.
