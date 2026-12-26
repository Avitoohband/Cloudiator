# Forge past +3: copper, iron and salvage by level (2.1) — design

Status: **approved by Avi 2026-12-12** ("Approve"), with Claude's calls as written. Builder check done. Patch 2.1. Idea 201 in the
[ideas log](2026-10-29-next-patch-ideas.md). Mockup (private page):
https://claude.ai/artifact/2KmnRr2vREt8tXFe1FhVzc (source in the parent
`logs/forge-past-3-20261212/mockup/`).

*Superseded in part 2026-12-26:* Avi approved the [Forge rarity design](2026-12-26-forge-rarity-salvage-design.md) (idea 253).
It changes the step costs (+1 to +3: 4, 8, 12 salvage; +4: 20 salvage + 4 copper; +5: 30 + 4 iron; +6: 40 + 8 iron; no copies),
refunds (the price paid), PvE step damage (times the weapon's rarity factor) and binding (a weapon past +3 becomes bound), and
adds rarity steps and a damage roll. Everything else here stands.

## Intent

Avi, 2026-12-11 and 12: "the higher the level of the gear, the higher the salvage it gives", "we work tomorrow on
the materials we get to update beyond +3" and "higher level gear gives materials.. upgraded weapons give % of that
materials used to upgrade back and salvages".

**Why (Avi chose, 12 Dec):** a long-term goal for players at level 30. Today a level 30 player reaches +3 on a weapon
quickly and the Forge has nothing more to offer; salvage stops rising at level 10, so a level 30 item gives the same
3 salvage as a level 10 one. Upgrades +4 to +6, paid with new materials that come from top-level play, give them
something to work toward for weeks.

## Decisions (Avi, 2026-12-12, all from the session's question forms)

1. Goal: a long-term goal for level 30 players ("A goal for level 30").
2. Materials come from salvaging high-level gear **and** from the top places ("Salvage + top places").
3. Upgrades past +3 add damage everywhere **except the Arena**, which keeps counting a weapon as at most +3
   ("Not in the Arena").
4. **Weapons first.** Armor upgrades are a separate design right after this one; the 2.1 plan for them stays.
5. The starting numbers below ("Looks good"); they are tuned with a simulation before release.
6. Copper and iron are **items like salvage**: stackable bag items, not wallet amounts and not a separate store.
7. **Old gear counts** ("Count old gear"): gear held before 2.1 gives copper and iron when salvaged, a reward for
   players who kept it. The pace simulation includes a realistic stock of kept gear.
8. **Easier is the reward** ("Easier is the reward"): level 25–30 raids, dungeons and bosses are not retuned for +6
   weapons. The simulation reports win rates at +6 so the effect is known; hard mode and Challenge stay the tough
   option.
9. **Bound, shop only** ("Bound, shop only"): copper and iron stay with the gladiator. They sell to the shop and are
   never listed or bought on the Market, so gold cannot buy the goal.
10. The mockup ("Looks good").

Proposed in the session and not objected to (recorded as Claude's proposals): upgrades go to **+6**; **any weapon**
can go past +3 (it pays off on top-level weapons); a +6 should take a daily level 30 player **about 3–4 weeks** for one
weapon.

## Goals

- Weapons can be upgraded +4, +5 and +6 at the Forge, paying salvage plus copper (+4) or iron (+5, +6).
- Salvage from an item keeps rising with its level past 10.
- Salvaging level 15+ gear gives copper or iron; level 25–30 expeditions, raids and dungeons sometimes drop them.
- Salvaging an upgraded weapon returns all its upgrade salvage (as today) and half its copper and iron.
- The Arena stays as fair as today: a weapon counts as at most +3 in Arena fights, tournaments and friendly spars.

## Non-goals

- Armor upgrades (next design). Ranks, recipes, and more materials than copper and iron.
- Trading copper or iron between players (decision 9): they are bound. The database must refuse a Market listing of
  either, even sent directly (today it accepts a salvage stack, so this is a new refusal, not salvage's rule).
- Retuning level 25–30 content for +6 weapons (decision 8).
- The Deep as a material source (a tuning option later).
- Any change to +1 to +3: costs (2, 4, 6 salvage), damage and refunds stay as they are. *Superseded 2026-12-26: Avi approved
  4, 8, 12 salvage, PvE step damage times rarity and refunds at the price paid ([Forge rarity design](2026-12-26-forge-rarity-salvage-design.md)).*

## Anti-goals (a failure even if it works)

- A newer player meets a +6 weapon in the Arena at full strength.
- +6 is reached in days, so the goal is gone again; or it is out of reach for a daily player.
- A player loses an upgrade, a material or salvage that this design says they keep (a salvage refund, a full bag).
- Renown can be turned into copper or iron (buy with renown, salvage for materials).

## The numbers (starting values; tuned before release)

| | Value |
|---|---|
| Salvage from an item, by level | 1: 1 · 5: 2 · 10: 3 (as today) · 15, 17: **4** · 20, 22: **5** · 25, 27: **6** · 30: **7**; plus the rarity bonus as today (uncommon +1, rare +2; none for items bought with renown) |
| Materials from salvaging an item | 15, 17: 1 copper · 20, 22: 2 copper · 25, 27: 1 iron · 30: 2 iron; rare +1 of that material; none for items bought with renown, none below level 15 |
| Upgrade costs | +1: 2 · +2: 4 · +3: 6 salvage (as today) · **+4: 8 salvage + 4 copper · +5: 10 salvage + 4 iron · +6: 12 salvage + 8 iron** · *Superseded 2026-12-26: +1 to +3 4, 8, 12; +4 20 + 4 copper; +5 30 + 4 iron; +6 40 + 8 iron* |
| Damage per upgrade | *Superseded 2026-12-26: outside the Arena, times the weapon's rarity factor.* The weapon's level step as today, for every step +1 to +6 (`forge.damagePerUpgrade`: level 30 +6; two-handed weapons in PvE use `twoHandedPveDamagePerUpgrade`, level 30 +7) |
| Arena, tournaments, friendly spars | A weapon counts as at most +3 (today's +3 per step at the Arena's level-10 rate) |
| Salvaging an upgraded weapon | *Superseded 2026-12-26: at the price paid (see the Forge rarity design).* All its upgrade salvage back (a +6 returns 2+4+6+8+10+12 = 42) and half the copper and the iron its upgrades took, each rounded down (a +6 returns 2 copper and 6 iron) |
| Drops (Claude's starting chances) | Stormglass Ridge (25) and Sunbreak Summit (30) expeditions: 1 copper on 25% of runs · Ironwake Redoubt (27) and The Cinder Aerie (30) raids: 1 iron on 50% of clears · Skychain Bastion (27) dungeon: 1 iron on 30% of boss chests, always in Challenge |
| Shop value (Claude's call) | Copper sells for twice salvage's value, iron four times (8 and 16 gold under today's rules), never bought back; they sell although bound (the sale path must allow these two bound items) |

Worked example (the mockup): a level 30 uncommon Sunbreak Blade +6 salvages for 8 salvage and 2 iron (the blade),
42 salvage (its upgrades) and 2 copper and 6 iron (half its materials): 50 salvage, 2 copper, 8 iron.

**Pace check before release:** a simulation of a daily level 30 player (expeditions, raids and dungeons at their
current limits, salvaging the gear they do not wear) must reach +6 on one weapon in about 3–4 weeks, counted from
reaching level 30. A second run starts with a realistic stock of kept level 15–30 gear (decision 7) and reports how
fast that player gets there. The simulation also reports level 25–30 win rates at +3 and +6 (decision 8).
Claude's calls (2026-12-12, after the builder check): the simulation may change any starting number (drop chances,
copper and iron per salvaged item, costs); Avi sees and approves the final set before release. Hard mode's extra chest
rolls iron the way it rolls its other loot, and the existing over-level reward reductions apply to the copper and iron
chances as to other drops. Record the simulation's inputs and result with the release evidence.

## What players see (mockup screens 1–5)

1. **Forge header and intro.** "Salvage N · Copper N · Iron N · The Weaponsmith runs the forge." Then "Upgrade a weapon
   with salvage; from +4 it also takes copper or iron. Up to +6."
2. **A weapon at +3 to +5.** Damage now → next, Upgrade +r → +r+1, one cost line per resource ("8 salvage · you have 46",
   "4 copper · you have 6"), the button "Upgrade to +4", then "38 salvage and 2 copper left after this." and the line
   "+4 to +6 add damage everywhere except the Arena: there it counts as +3."
3. **Short of a resource.** The missing line turns red, the button is unavailable, and the text says how many are
   missing and where they come from ("You need 3 more iron. Iron comes from salvaging level 25+ gear, and sometimes
   from level 25–30 raids and dungeons."), with "Go to Inventory ›" as today.
4. **Fully upgraded.** "Fully upgraded. +6 is the most a weapon gets." plus "In the Arena it counts as +3. Salvaging it
   gives all its upgrade salvage back and half its copper and iron." The "Higher upgrades come later" hint goes.
5. **Salvage confirm** lists what comes back, in parts: the item's salvage and materials, the upgrade salvage, and the
   half of its copper and iron. The Salvage button on the card says the total.
6. **Inventory.** Copper and iron stack in one slot each and show under Materials. Their card says "Material · Bound",
   what they are for, where they come from, "You have N", and has "Open the Forge ›" like salvage. They never show in
   the Market's Sell tab.
7. **The outcome line** after an upgrade: "Upgraded to Sunbreak Blade +4: Damage 52.5 → 58.5. 38 salvage and 2 copper
   left." Reward, salvage and away summaries name copper and iron where they name salvage today.

Phone: the same card content in the full-screen item card the Forge uses today.

## How it is built (approach chosen by Avi: items like salvage)

| Approach | Trade-off | |
|---|---|---|
| **Items like salvage** | Stacking, the shop sale, full-bag handling, the Materials filter and receipts already exist for salvage | **Chosen** |
| Wallet amounts like gold | Simple counters, but new sell and Market paths and nothing in the bag | Not chosen |
| A separate materials store | Ready for many materials, but repeats item stacks | Not chosen |

What it touches (from a read of the code on 2026-12-12; the plan confirms each):

- **Catalog.** Two new stackable entries beside `salvage` (`catalog-v1.ts:100-103`, spread into CATALOG_V2): `copper`
  and `iron`, stack limit 999, binding bound (decision 9). Every place that special-cases salvage as the only stackable material
  needs the shared rule "salvage, copper or iron": Edge inventory and overflow (`inventory.ts`), loot builders
  (`expedition.ts`, `dungeon.ts`, `raids.ts`, `pve-loot.ts`), the client (`InventoryPanel` Materials filter and
  `isMaterial`, `stacks.ts`, `item-presentation.ts` names and icons, notifications, history, away summary, reward views).
- **Database.** A new SQL source and migration restating `forge_upgrade` (allow +4 to +6, spend salvage and the
  material, lowest rows first, as salvage is spent today), `salvage_item` (the new yields, materials, refund), the
  inventory guard trigger (`upgrade` 1–6, still one step at a time; copper and iron as stackable rows), and the stack
  whitelists and grant validators that assume a stacked row is salvage (`60-potion-stack.sql`, `42-pve30.sql`
  `pve30_grant_valid`, `50-raids.sql` raid receipts, `51-hard-mode.sql`). A full bag turns a copper or iron drop into
  money, as other stackable units are today. The plan follows the repo's migration rules (AGENTS.md).
- **Domain.** `FORGE` gains the +4 to +6 costs with their material; `upgradeOf` accepts 1–6; `SALVAGE_YIELD` gains the
  level 15–30 rows and a material table; `upgradeRefund` returns salvage and the halved materials. Client reads accept
  `upgrade` up to 6 (`src/lib/api/reads.ts:244, 501`).
- **Arena.** The Arena projection counts `min(upgrade, 3)` (`combat.ts` Arena fighter or `arena-weapons.ts:27`); PvE
  keeps the full upgrade.
- **Contracts.** `ForgeValue` and `SalvageValue` report the materials spent, left and gained.
- **Forge and inventory UI** as above; new pixel icons for copper and iron (the mockup's ingots are placeholders).

## Left to the builder

- Whether the numbers ship as a new rules version or in the active one, provided no running activity's frozen
  numbers change and the Arena cap holds for snapshots made before release.
- Exact copy beyond the lines above, following the game's text rules.
- The copper and iron icons (shown to Avi before merge).
- The simulation's form, within the pace check above.

## Testing

- Unit: yields by level and rarity, materials by level, renown items, costs +1 to +6, refunds at every step,
  Arena damage capped at +3 while PvE counts +6.
- Database: forge +3 → +4 → +6 spends the right rows, refuses short or a jump; salvage of a +6 gives the worked
  example; a full bag; the guard refuses +7 and skipped steps; grant validators accept copper and iron drops; the
  Market refuses a copper or iron listing sent directly; the shop buys them.
- Browser (desktop and phone): the Forge screens 1–5, the salvage confirm, the Materials filter and the copper card.
- The pace simulation.

## Records

On approval: ROADMAP 2.1, idea 201 and the Future Updates entry `forge-materials` say the decisions above (armor
upgrades stay planned, as their own design). At release: the Wiki's "Salvage and the forge" topic is rewritten for
+6, copper and iron.
