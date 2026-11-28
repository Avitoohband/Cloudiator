# PvE build and preparation tips

The class coverage run found that light two-handed builds often lost too much Health across expeditions. At Sunbreak, changing the Duelist's point mix and bringing a Health potion made a substantial difference. Some older bows also outperformed their higher-tier replacements. Players should be able to see what to prepare before they commit a slot. [Coverage evidence](../../balance/2026-11-27-class-coverage.md)

This draft uses three places players already visit. The class tip helps when they spend points, the role tip helps when they choose gear, and **Preparation** sits beside the activity they are about to schedule. Keep the existing class bonuses, point buttons, role descriptions, requirements, encounter previews, and controls. The tips suggest actions. Scheduling and gear still use their existing rules.

[Clickable screenshot-backed mockup](../../../.superpowers/design/2026-11-27-build-tips/mockup.html)

## Class tips

Show one **PvE build tip** in **My gladiator → Worn equipment → Plan a build**, directly under the points counter and suggested-split button. Keep it visible when all points are spent, since players can plan their next Training points or change their gear. The tip follows the gladiator's class. Give the creation dialog's existing starter split its current purpose. The draft adds advice for later points through the build screen.

| Class | Exact new text under `PvE build tip` |
| --- | --- |
| Guardian | `Build Vitality and Endurance. A shield helps in long fights.` |
| Berserker | `Build Strength for damage. Add Vitality for longer runs and Endurance for your gear.` |
| Duelist | `Build Agility and Precision. Add Vitality for longer runs and Endurance for your gear.` |

## PvE roles picker

Add one **Gear tip** at the top of the selected role's existing **PvE build** fieldset. In **No role**, put it beneath the selected detail heading. Read the tip when switching between roles, independently of save state. Keep the existing bow warning next to the gear controls when the effective Ranger build has no bow.

| Role | Exact new text under `Gear tip` |
| --- | --- |
| No role | `A one-handed weapon and shield can help you last through several fights.` |
| Tank | `Keep your shield and armor within your load limit.` |
| Summoner | `Compare attack speed as well as damage. Bring enough armor to finish the fight.` |
| Buffer | `Bring enough armor to stay in the fight. Ward helps your party take less damage.` |
| Ranger | `Compare damage and attack speed before switching bows. Check how much protection your armor gives you.` |

When an eligible weapon is equipped, show its current **Attack interval** next to the existing **Damage** value. The value format is `{seconds} s`, rounded to two decimal places with insignificant trailing zeros removed using the current locale. The base interval describes the weapon. The derived damage includes the Forge level and rolled stats, as in the existing readout. The existing load and efficiency values remain the place to check armor cost.

## Before departure

Place one locally expandable **Preparation** row in the afternoon activity card, after the chosen expedition's preview, after the selected dungeon mode, or below the selected Deep depth and before **Plan The Deep**. The example shows the expanded state for review. The proposed default is collapsed until opened. Keep it open while the player changes destinations, depths, or dungeon modes in this session. Display a standard and a Party challenge line by selected mode. Show the same Deep preparation line at each unlocked depth. Advise for the chosen run, using the current owner's preparation settings. **Preparation** is optional and can be read without a scheduled departure.

| Activity or state | Exact new text inside `Preparation` |
| --- | --- |
| Expedition | `Health carries between fights. Bring Health potions and gear that helps you survive the last fight.` |
| Slatewater Ford, Duelist | `For a Duelist using a spear or bow, try a level-10 Iron helmet and level-5 Heavy armor from the Gold shop.` |
| Standard dungeon | `Bring a build that can survive the boss. Health potions can help you reach it.` |
| Party challenge | `Plan who will protect the party and who will deal damage. Bring Health potions for the boss.` |
| The Deep | `Wear armor that helps you reach the last fight. Carry Health potions for the run.` |
| Potions enabled | `You drink a Health potion below {percent}% Health.` |
| Potions disabled | `Your battle plan has Health potions turned off.` |
| Nothing available | `You have no Health potions available.` |
| One available | `You have 1 Health potion available.` |
| Two or more available | `You have {count} Health potions available.` |

Show one threshold line and one inventory line when their inputs are known. If potions are turned off and available, show the off line first and the available count second. Link the threshold line to the existing **Health potion** field in **My gladiator → Worn equipment → Plan a build**, using that existing name as the accessible link text. The ordinary panel keyboard model applies. The inline contents follow the DOM order on both widths. Selecting a different destination or mode updates its tip without moving focus. Opening and closing **Preparation** does not affect the draft or save button.

The Slatewater-only Duelist line follows the starter-armor ruling on 2026-11-27. It follows the expedition tip in the same collapsed disclosure. The held selection and fresh confirmation use the named Gold shop pieces, tier-10 Light boots and two Health potions. [Starter armor evidence](../../balance/2026-11-27-slatewater-starter.md)

## Keep the tips accurate

- Use the retained rules version that the live camp is displaying. Compare weapons with the same catalog lookup and equipment eligibility checks used by the role editor, and derive damage and interval with the normal combat stats. Neither tier nor a hard-coded weapon name is a proxy for damage. Resolve the current worn or editable role preset through existing gear selection and fallback, preserving the current preview's distinction between draft and saved loadout.
- Read the potion threshold from the saved battle plan with `healthPotionBelowOf`. Count owned Health potion units minus the set-aside count from the owner read. The line is a current inventory count, not a departure reservation or a predicted use count. Leave it out until the read is known. Use the selected activity's retained mode and depth IDs to show the tip. The phrasing has no balance coefficients or promised clear rates.
- Use the existing role names and diagram values. Keep buff and potion help tied to reviewed rule behavior. If future changes alter who can drink, role behavior, or Health carry, update the matching tip and its fixture in the same change. Future numerical recommendations should cite a held and fresh prepared cohort at the named rules version and activity, with a test for stale values.
- When this design is approved, verify desktop and 360 px phone at each entry point, every role and class variant, switch mode and depth in-place, selected role vs worn gear, weapon upgrades and older stronger items, and enabled, off, zero, one, and several potion states. Exercise Escape and keyboard return focus through the existing menus. Keep the existing previews, actions, locked states, and approved text visible.

## Avi's decisions

1. **Class tips.** Decided 2026-11-27: Avi approved the recommended answer. Place guidance beside the existing point buttons.
2. **Activity tips.** Decided 2026-11-27: Avi approved the recommended answer. Use one collapsed **Preparation** row.

## Mockup check

The HTML embeds ten screenshots from the signed-in camp fixture at `c0e2343e`. The desktop canvas is 1280 × 720. The phone viewport and its screenshot are both 360 × 740. The screenshots show Duelist, Ranger, Sunbreak Summit, Skychain Bastion, and Depth 30. The captured Skychain mode row clipped its original label. The mockup covers that whole row and redraws the existing checkbox and text so the proposed mode-specific tips can be reviewed in place. The other overlays make room by shifting screenshot strips inside the affected panel.

Headless Chrome checked all ten views at the real viewport sizes and the panels were inspected at both widths. The review controls switch screens and widths, toggle the new-text outlines, open and close Preparation, switch dungeon mode, and follow the Health potion link into the class view. The fixture server was stopped after capture. The other class and role copy variants above specify what the eventual UI will render.

## Implementation checks

Four unit tests reproduced the missing behavior before implementation. The focused unit run passed 11 tests. Development Playwright passed 72 cases across desktop and an actual 360 px viewport, including the 14 new cases. The isolated production export passed. Its browser run passed two public Deep cases and skipped 34 development-only cases, including all 14 new tip cases. The local browser fixtures are stopped. [Unit cases](../../../tests/features/build-tips.test.ts) · [Browser cases](../../../tests/browser/build-tips.spec.ts) · [Development results](../../../.superpowers/build-tips-implementation/browser-final.log) · [Static check](../../../.superpowers/build-tips-implementation/browser-static.log)
