# Forge steps, rarity steps, rerolls and more uses for salvage (2.1) — design

Status: **approved by Avi 2026-12-26** ("Approve it (Recommended)"), with Claude's calls as written. Builder check done. Patch 2.1. Idea 253 in the [ideas log](2026-10-29-next-patch-ideas.md).
Builds on the approved [Forge past +3 design](2026-12-12-forge-past-3-design.md) (12 Dec) and changes only what is said
here; everything else in it stays (copper and iron as bound bag items, salvage by level, materials from salvage and the top
places, half the copper and iron back, the Arena counting at most +3). Mockup approved by Avi 2026-12-26 ("Looks good (Recommended)"), private page:
https://claude.ai/artifact/DSKCuuekgSzTnMmq1c22Ac (source in the parent `logs/forge-design-20261226/mockup/`).

## Intent

Avi, 26 Dec: "the upgrades will cost a little more, like from 1 to 2 and 2 to 3 level, and we will have more levels. At max
level, there could be an upgrade for the rarity ... it takes off the level of the weapon. Let's say if the weapon is level 6 and
we want to upgrade it to rarity, so it gets 1 or 2 level down ... the rarity should cost much more. Like if the weapon is rare,
it costs much more than common or uncommon. And the salvages, now people can stack like 900,000 of salvages, and it costs
nothing to upgrade. So there should be more use to the salvages."

**Why:** salvage has no use once a weapon is +3. Today +1, +2 and +3 cost 2, 4 and 6 salvage (12 in all), a bag slot holds
999 and the shop pays 4 gold each, so salvage piles up. Production, 26 Dec (one read-only count on Avi's go;
parent `logs/forge-design-20261226/`): 35 players hold 28,339 salvage; the 10 level 30 players hold 25,223,
the biggest pile is 4,218; players of level 20 or more gained about 35 salvage a day (median) to 72 (top tenth), counted as what
they hold over their account's age; 29 weapons are at +3 and 1 at +1. Players at level 30 also need a long goal. Costlier steps, a rarity step
that costs much more, and rerolls give salvage a steady use and give every weapon a path from common to the top.

## Decisions (Avi, 26 Dec 2026, from the session's question forms)

1. **Copies go to the rarity step** ("Copies go to rarity (Recommended)"). +4 to +6 cost salvage plus copper or iron, with no
   copies. *Superseded 2026-12-26:* idea 218's copies for +4, +5 and +6 move here. A rarity step costs a lot of salvage plus
   copies of the same weapon, more for each higher rarity.
2. **A rarity step can be taken at any step from +3, and takes 2 steps off** ("Any step, minus 2"; "the minimum is 3 ofc
   cause go back to 1"). A +3 weapon becomes +1, a +6 becomes +4.
3. **More uses for salvage** ("Reroll a weapon's stats (Recommended)", "House upgrades take salvage", "weapon skill\bonuses
   later on"): rerolls at the Forge now; house upgrades take salvage, in the 2.1 house work; weapon skills or bonuses later.
4. **Approach A** ("A: Forge design + houses (Recommended)"): this Forge design; the house salvage cost goes with the 2.1 house
   skins work, on the same Home screen.
5. **A reroll rolls a small damage roll** ("A small damage roll (Recommended)"): from 2.1 every weapon has a damage roll of
   -5% to +5%; new drops roll it, weapons held before 2.1 start at 0%; a reroll spends salvage to roll it again, at a rising cost;
   the Arena counts it like other weapon stats.
6. Steps cost a little more than today; a rarity step costs much more, and more for each higher rarity (Avi's words above).
7. **Big piles drain over weeks** ("No, piles drain over weeks (Recommended)"), not on day one: about ten times the salvage first
   proposed on rarity steps and rerolls; copies and copper or iron still stop a top weapon on day one.
8. Prices are sized from production's real salvage (Avi allowed the read-only count: "Yes, read only (Recommended)").
9. **Steps grow with rarity, in PvE only** ("Yes, in PvE only (Recommended)"): outside the Arena a step's damage is the level's
   step damage times the weapon's rarity factor, so a rarity step is worth about 13–15% at +6 instead of about 6%. The Arena keeps
   today's fixed increment (at most +3), so it stays fair. Uncommon and rare weapons already upgraded get a little stronger in
   PvE at release.

## Goals

- Every step +1 to +6 costs more salvage than today; +4 to +6 also take copper or iron as approved on 12 Dec.
- A weapon at +3 or higher can take a rarity step: common to uncommon, uncommon to rare, and on to Epic and Legendary once
  they exist (idea 239, also 2.1). It costs salvage and copies of the same weapon and takes 2 steps off.
- Weapons get a damage roll of -5% to +5% that a reroll changes for salvage.
- Salvage stays useful for a long time: rerolls have no end, and rarity steps cost thousands.

## Non-goals

- Armor: upgrades, rarity steps and rolls for armor come with the armor upgrade design (12 Dec: its own design next).
- The house salvage cost (decision 4: the 2.1 house work) and weapon skills or bonuses (decision 3: later, no patch yet).
- Epic and Legendary themselves: their stat factor, drops and names come from their own design (idea 239). This design only
  lets a rarity step reach them once they exist.
- Turning a salvage stockpile into copper, iron or copies. Selling salvage to the shop and the Market stays as today.

## Anti-goals (a failure even if it works)

- A newer player meets a Legendary +6 at full strength in the Arena.
- A big salvage pile reaches the top on day one. (The biggest pile today, 4,218, buys one common-to-rare +6 path, 2,254, and
  only with the copies, copper and iron in hand; Epic then takes weeks.)
- A player loses salvage, copper or iron this design says comes back, or gets more back than they spent (old prices).
- A copy that holds upgrades or rerolls is used up without the player being told what they lose.

## The numbers (starting values; a simulation tunes them before release and Avi approves the final set)

| | Today | 2.1 |
|---|---|---|
| Steps +1, +2, +3 | 2, 4, 6 salvage | **4, 8, 12** salvage |
| Steps +4, +5, +6 | none (12 Dec plan: 8, 10, 12 salvage + copper/iron + copies) | **20 salvage + 4 copper · 30 salvage + 4 iron · 40 salvage + 8 iron**, no copies |
| Rarity step (from +3 or higher; the weapon drops 2 steps) | none | to Uncommon **600 salvage + 1 copy** · to Rare **1,500 + 2 copies** · to Epic **4,000 + 3 copies** · to Legendary **10,000 + 4 copies** |
| Damage roll | none (a new drop has its catalog stats) | **-5% to +5%** in whole percents, even odds; weapons held before 2.1 start at 0% |
| Reroll | none | **50 salvage, then 50 more for each reroll of the same weapon** (50, 100, 150 …), at most 500 a reroll |

- **A copy** is another weapon of the same kind and level (same template and level, any rarity), in the bag, not worn and not
  listed on the Market. *Claude's call (after the builder check):* a copy must be at +0 and never rerolled, so nothing invested
  is lost by surprise; its natural damage roll does not matter. The picker greys out the others and says "Salvage it first to get
  its upgrades back." Weapons bought with renown can neither take a rarity step nor serve as a copy (they are their own line,
  not a rarity).
- **After a rarity step** the weapon keeps its name, level and damage roll and becomes the next rarity. *Claude's call:* its own
  stored damage is multiplied by the new factor over the old (today common ×1, uncommon ×1.15, rare ×1.3), rounded as rarity
  stats are today; it never moves to a newer catalog base, so weapons kept from before a retune (their lower stored damage)
  get no free change.
- **Damage** = the weapon's stored damage × (1 + roll / 100), rounded to 2 decimals as rarity stats are today (half away from
  zero), plus the steps' damage. Outside the Arena each step adds the level's step damage (`forge.damagePerUpgrade`, or the
  two-handed PvE progression) times the weapon's rarity factor (decision 9), rounded the same way; in the Arena a step adds
  today's fixed increment, counted up to +3.
- **Who rolls:** *Claude's call:* gear drops (expeditions, dungeons, raids, chests) roll the damage roll; weapons bought in shops
  or with renown, gifts, codes and weapons held before 2.1 start at 0%. Any weapon can be rerolled; rerolls cost salvage only.
- **Binding:** *Claude's call:* a weapon upgraded past +3 or given a rarity step becomes bound, like copper and iron (12 Dec,
  decision 9), so gold on the Market cannot buy the copper, iron or copies inside it. Up to +3, upgraded weapons stay tradable
  as today.
- **Salvaging a weapon** gives its own yield at its current rarity and level (12 Dec table), all the salvage its current steps
  cost **at the price paid** (steps made before 2.1 return 2, 4, 6), and half the copper and iron its current steps took. Steps
  removed by a rarity step, the rarity step's salvage and copies, and reroll salvage are not returned.
- **The Arena:** steps count as at most +3 (12 Dec). *Claude's call:* rarity counts up to Rare; an Epic or Legendary weapon
  counts as Rare in the Arena until the Epic and Legendary design decides. The damage roll counts (decision 5).
- **Pace check (proposed):** a daily level 30 player takes one weapon from a dropped common +0 to rare +6 in about 6–8 weeks,
  counted from level 30 (*Claude's call:* as on 12 Dec, the simulation may change any starting number, copies and drop chances
  included; Avi approves the final set); the 12 Dec check (+6 in about 3–4 weeks on a weapon that is already rare) is re-run
  with the new costs. The simulation also starts one player with today's biggest pile (4,218 salvage) and reports how far it gets in the first week (anti-goal 2).
  The sum by hand: common +0 to rare +6 is 24 (+1 to +3) + 600 (Uncommon) + 20 (+2, +3) + 1,500 (Rare) + 110 (+2 to +6) =
  **2,254 salvage**, 3 copies, 4 copper and 12 iron: about 32 days at 72 salvage a day and 64 days at 35.
- **What a rarity step is worth:** steps add flat damage (level 30: +6 a step), so a rarity step raises only the weapon's own
  damage. At +6 a level 30 Sunbreak Blade (common 30) would be 66 as common, 70.5 as uncommon and 75 as rare: each rarity step
  about +6%. With decision 9 (steps × rarity, PvE only) it is 66, 75.9 and 85.8: about +15% and +13%.

## What players see (mockup approved 2026-12-26)

The Forge card gains two actions beside Upgrade:

```
Sunbreak Blade +6 · Uncommon · level 30         Damage 76.59 (roll +2%)
[ Upgrade ]  Fully upgraded. +6 is the most a weapon gets.
[ Make it Rare ]  1,500 salvage · you have 3,410
                  2 copies of Sunbreak Blade (level 30) · you have 1   ← red: "You need 1 more copy."
                  It goes from +6 to +4. Damage 76.59 → 70.98 now, 86.58 back at +6
[ Reroll ]        Damage roll +2% (it can be -5% to +5%)
                  150 salvage · the next reroll costs 200
```

- The rarity step opens a confirm that lists the copies it uses (by name, level and rarity), the salvage, "+6 → +4", the damage
  before and after, and "This can't be undone."
- The reroll shows the new roll at once ("Damage roll -1% → +4%"); the new roll replaces the old (*Claude's call*, no keep-old).
- Item cards show "Roll +2%" beside the damage; the damage tooltip (the 2.0.9 stat help) adds a "Damage roll +2%" row. Its
  existing "Its roll" row stays for older weapons whose stored damage differs from today's catalog.
- Phone: the same content in the full-screen item card the Forge uses today.
- The approved mockup also shows (*Claude's calls*, matching the rules above): a weapon past +3 says Bound on its card; a fully
  upgraded card has no Upgrade box, and its Upgrade row reads "+6 of 6 · the most"; actions not in use fold to one line (after
  Rare: "Make it Epic · 4,000 salvage + 3 copies"); copies are marked "copy" on their tiles, and Make it Rare stays greyed with
  the reason while copies are short; the result shows under the list ("Made the Sunbreak Blade Rare: +6 → +4, Damage 76.59 →
  70.98. 2 copies used; 1,910 salvage left."); the confirm adds that salvaging the weapon later won't return the 2 steps taken off.

## How it is built (follows the 12 Dec approach: items like salvage, one SQL source and migration)

What it adds to the 12 Dec touch list (a read of the code on 26 Dec; the plan confirms each):

- **Item instance:** a damage roll (-5 to 5) and a reroll count on weapons; a record of the salvage, copper and iron each held
  step cost, so refunds pay the price paid. Drops (`pve-loot.ts`, expedition, dungeon and raid loot) roll the damage roll.
- **Rarity step:** a new Forge command that checks the step (+3 or higher), the copies, the salvage, then changes the weapon's
  catalog id to the next rarity (`template:level:rarity`), lowers its step by 2, uses up the copies and the salvage, and writes
  a receipt. The inventory guard allows a rarity change only through this command.
- **Reroll:** a Forge command that charges the next reroll's cost and rolls the server's random roll.
- **Domain:** `FORGE` costs +1 to +6 as above; a `RARITY_STEP` table; the roll's damage in `forgedDamage`, `arenaWeaponProfile`
  and the stat help; `forgeDamage` times the rarity factor outside the Arena (the stat help's "Forge upgrades" row shows it); `upgradeRefund` from the recorded spend; Arena rarity cap.
- **Database:** `forge_upgrade` with the new costs; new `forge_rarity_step` and `forge_reroll`; `salvage_item` refunds from the
  recorded spend; receipts and the action limits as for `forge_upgrade`.
- **UI:** the Forge card's two new actions and confirm, the copy picker, the roll on item cards.

## Left to the builder

- How the spend record and the roll are stored, and whether the numbers ship as a new rules version, provided no running
  activity's frozen numbers change and the Arena caps hold for snapshots made before release.
- Copy text beyond the lines above, following the game's text rules.
- The simulation's form, within the pace check above.

## Testing

- Unit: step costs +1 to +6; rarity step costs, the +3 minimum and the drop of 2 steps; damage with roll, rarity and steps;
  refunds at the price paid (a step made before 2.1 and one made after); the Arena caps (steps +3, rarity Rare); a step's
  damage times the rarity factor in PvE and the fixed increment in the Arena, including an uncommon +3 kept from before 2.1.
- Database: a rarity step spends the right salvage and copies, refuses below +3, refuses a copy that is worn, listed, upgraded or
  rerolled, or of another kind or level; a reroll's rising cost; a salvage after a rarity step returns only what this design says.
- Browser (desktop and phone): the Forge card's actions, the confirm, the copy picker, the roll on item cards.
- The pace simulation.

## Records

On approval: ROADMAP 2.1 (Forge materials and armor upgrades), idea 253, and the Future Updates entry `forge-materials`
(copies move to the rarity step; costlier steps; rerolls; house upgrades take salvage). The 12 Dec design gets a "Superseded
2026-12-26" note on its +4 to +6 costs. At release: the Wiki's "Salvage and the forge" topic is rewritten.
