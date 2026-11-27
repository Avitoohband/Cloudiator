# Hard mode for The Deep and dungeons

**Design for Avi’s review.** On 2026-11-27 Avi chose an opt-in difficulty with better rewards for prepared players. Hard belongs in the existing Schedule picker. Normal is selected by default and retains the ordinary encounter, entry and reward rules. The targets below apply to specific prepared Hard fixtures. The existing Normal balance gates still govern the ordinary recipes. [Class coverage retune](../../balance/2026-11-27-class-coverage-retune.md) · [PvE-30 design](2026-11-26-pve30-design.md) · [Clickable mockup](../../../.superpowers/design/2026-11-27-hard-mode/mockup.html)

## Choose a run

| Surface | Proposed behavior |
| --- | --- |
| **Schedule → Afternoon → The Deep** | Pick an unlocked depth, then Normal or Hard under **Difficulty**. Show the Hard restriction at depths where it is locked. **Plan The Deep** books the selected depth and difficulty for that afternoon. Both difficulties use the same one weekly attempt and 45 base stamina plus ordinary overload. |
| **Schedule → Afternoon → Dungeon** | Pick a site, then Normal or Hard under **Difficulty**, above the existing party controls. The same choice appears at Wolf Den, Raider Stronghold, Troll Hall, Siltgate Cistern, Ashvault Foundry and Skychain Bastion. **Save schedule** saves the automatic preference. **Choose party** carries the exact site and difficulty into the dated invite. Both difficulties use the existing base stamina, room schedule and group size. |
| **Party challenge** | Keep it as the existing party format at Siltgate, Ashvault and Skychain. These sites offer Normal Standard, Normal Party challenge, Hard Standard and Hard Party challenge. Legacy sites use Standard at either difficulty. Standard can use the existing bot and hire rules. Party challenge needs two eligible humans, with a hired third as applicable. |
| **Switching sites or depths** | Start a different choice on Normal. Restore an existing saved or booked Hard choice when editing that same choice. Changing difficulty is a real draft change. A dated invite needs fresh acceptance if its difficulty or Party challenge setting changes. |

Hard unlocks after that gladiator wins a **Normal** boss at the same depth or site. Either existing Normal dungeon format counts. Keep current level, schedule, PvE rules availability and stamina eligibility, with no extra equipment check. Use a durable server-owned first-clear marker from settled results. Backfill only from authoritative durable wins. Historical temporary replay availability can differ, so a new Normal win also grants any missing unlock.

At cutoff, match parties or automatic entrants only on the same difficulty and eligible site. A lone eligible **Hard Party challenge** entrant has already opted into Hard and the shown fallback, so they may enter **Hard Standard** at that same site. They receive the actual Hard Standard reward recipe. An explicitly Hard run with failed level, unlock, slot or stamina checks follows the existing refusal or Rest handling with a private reason. The server never assigns Hard from a Normal choice, an old saved preference without the field, or an unaccepted invite.

Freeze difficulty, actual format, roster, fallbacks and the encounter version before the first fight. Keep ordinary logged stages and reveals. Carry the actual difficulty into the existing Results and replay summary, including when a Party challenge fell back to Standard. A booking, draft edit and cancellation do not consume The Deep attempt. A start uses the scheduled slot’s UTC week, including a delayed worker and catch-up.

## Boss pressure and targets

Start the Hard calibration with the normal room encounters, between-room recovery, enemy elements, potion handling, hire rules and targeting. Each Hard recipe adds pressure at its final boss, with health and action interval tested independently. Apply the 30% maximum-Health cap per boss hit and keep the authored visual cues. The proposals below are the first behavior choices to simulate.

| Site | Proposed Hard boss behavior |
| --- | --- |
| The Deep, depths 15 / 20 / 25 / 30 | After half Health, use the existing boosted hit every third boss action instead of every fourth. Tune base pressure by depth. |
| Wolf Den, Raider Stronghold, Troll Hall | Use the existing attacks. At half Health, shorten the boss action interval. Calibrate each site independently. |
| Siltgate Cistern | Use the existing sweep every third boss action instead of every fourth. |
| Ashvault Foundry | Start the existing recurring sweep at a higher Health threshold. Screen 60% as the first Hard candidate. |
| Skychain Bastion | Sweep every third boss action and retain the follow-up targeting the standing fighter with the lowest Health share. |

| Prepared Hard run | Full-clear target |
| --- | ---: |
| The Deep, Common kit | 50–95% |
| The Deep, mixed kit | 70–98% |
| Standard dungeon, 1 / 2 / 3 humans | 20–85% / 45–95% / 55–97% |
| Party challenge, 2 / 3 humans | 25–75% / 35–85% |

Use the previously proposed prepared bands. For Deep, match the original depth-specific potion supply and compare prepared Common and mixed kits at each depth. For dungeons, use the published coverage roster, builds and kit policy at the upper sites, and register equivalent at-level prepared builds for the legacy sites. Keep the no-role reference checks on Normal. Hold the tuning variables and seeds fixed for screening, repeat on fresh matched seeds, and report samples and Wilson intervals. An individual prepared cohort should have a lower clear rate on Hard than on the matching Normal run. Show this comparison even where the Hard point target is met. Check all class and role fixtures, phase transitions, same-time attacks, 25–65 second winning boss medians in upper dungeons, zero timeouts, the hit cap, and comparable replacement within 3 pp or 3.5 pp at Troll Hall. [Earlier prepared targets and fixtures](../../balance/2026-11-27-class-coverage-retune.md) · [Role limits](../../balance/2026-11-26-roles-sim.md)

## Better rewards and weekly budget

- Keep current room payouts, boss XP, gold and Salvage, base gear chance, reward tiers, above-level reductions, binding and current loot pools for the chosen format. Give Hard better boss gear rarity when it applies. The first proposed bonus moves 10 percentage points of conditional gear probability from Common to Rare, retaining the Uncommon share. It uses the existing gear roll and awards one item at most. Test this bonus and smaller increases before setting the shipped figures.
- A Hard Deep win may use the rarity bonus on its final gear roll within the existing shared attempt. A dungeon bonus applies to the owner’s first **eligible Hard boss win** settled for that scheduled UTC week across all dungeons. Eligibility uses the existing full reward and participation rules. Record the claim during the same settlement even if the base gear roll misses. Later Hard wins still pay the usual rewards for their actual format. A loss does not use the bonus. The first eligible settlement claims it if catch-up runs settle out of order.
- Keep ordinary and Hard choices in the same slot and stamina budget. Re-run matched seven- and 28-day calendars with normal, alternating and intensive Hard play, above-level fixtures, competing raids and other scheduled activities. Require at most +10% expected net gold plus sellable Salvage per stamina and per calendar against the current ordinary schedule, after potions and bag overflow. Keep the approved ordinary XP-per-slot gate, annual throughput model and existing attempt limits. Report usable, Rare and duplicate drops separately, including tradable legacy rewards and bound upper drops. Add no new payout if the candidate fails economy review. [PvE-30 economy and calendar gates](2026-11-26-pve30-design.md)
- For any implementation, protect booking, boss unlock and weekly reward writes with the existing locks and receipts. Use an owner-and-UTC-week idempotency key for the bonus in the reward transaction. Validate real participation, eligible full rewards and the frozen fight result before claiming. Include concurrent boss settlements, retries, a full bag, cutoff races, Monday rollover, no-user-play plans and old jobs without difficulty. Preserve exact Normal Battle Plan and Arena parity.

## Exact proposed player text

Keep existing activity names, approved base hints, mode text and controls. Show changed Hard details below its selected difficulty. The mockup outlines new strings.

| Location or state | Exact new text |
| --- | --- |
| Difficulty selector | `Difficulty` · `Normal` · `Hard` |
| Locked Hard Deep | `Win this depth on Normal to unlock Hard.` |
| Locked Hard dungeon | `Win this dungeon on Normal to unlock Hard.` |
| Either Deep difficulty | `Both difficulties share your weekly attempt.` |
| Hard Deep boss | `The final boss hits harder more often after half Health.` |
| Hard Wolf Den boss | `The Alpha of the Den attacks faster after half Health.` |
| Hard Raider Stronghold boss | `The Raider Warlord attacks faster after half Health.` |
| Hard Troll Hall boss | `The Troll King attacks faster after half Health.` |
| Hard Siltgate boss | `The Sluicekeeper sweeps more often.` |
| Hard Ashvault boss | `The Bellows Heart starts hitting the whole party sooner.` |
| Hard Skychain boss | `The Chain Marshal sweeps more often and still follows up on the weakest fighter.` |
| Hard Deep reward | `A Hard win can drop higher-rarity gear.` |
| Hard dungeon reward available | `Your first Hard dungeon boss win each week can drop higher-rarity gear when you qualify for full rewards.` |
| Hard dungeon reward used | `Your weekly Hard dungeon bonus is used. This run gives the usual boss loot.` |
| Hard dungeon above the full rewards band | `Better gear requires full dungeon rewards.` |
| Hard Party challenge selected | `Needs 2 players. A lone player falls back to Standard on Hard.` |
| Dated Hard invite | `All players must accept this difficulty.` |
| Private Hard refusal | `Hard was locked at departure. Your gladiator rested.` |
| Hard Party challenge fallback | `You entered Standard on Hard because fewer than 2 players could join.` |

Reuse the **Difficulty**, **Normal** and **Hard** strings on the accepted party, started run and Results. Display multiple eligible choices as actual radio inputs with a group name. Keep the lock reason beside the group. Changing difficulty updates the summary in place and leaves keyboard focus in the group. Let the panel scroll to reach booking controls at 360 px. The existing screen and battle settings remain available.

## Open questions for Avi

1. **Party challenge placement.** Keep it as an independent party format at either difficulty (**recommended**), or turn it into a middle difficulty. The independent choice preserves the current party consent and lets prepared solos choose Hard.
2. **Hard unlock.** Require one Normal boss win at the same site or depth (**recommended**), or unlock both difficulties at the same level. A Normal win demonstrates the route before a player spends a weekly attempt on its harder boss.
3. **Dungeon reward budget.** Share one rarity bonus across all dungeon sites each week (**recommended**), or grant one per site. A shared bonus lets players choose their reward route and limits extra Rare supply.

## Mockup evidence

The embedded 1280 × 720 and 360 × 740 screenshots are from the signed-in camp fixture at `c0e2343e`. The Deep screen uses its real depth picker capture. The dungeon variants use the real Skychain Schedule screen as their shared background and redraw the activity details for the selected site. A solid mask covers all replaced controls and clipped Party challenge labels. Choose the captured size, change depth or dungeon, try the lock and weekly reward states, and use the plan and invite actions for an in-page preview.

Chrome checked all four depths and six dungeon choices at both exact viewport sizes. The phone viewport measured 360 pixels with no horizontal overflow. The review covered radio keyboard focus, default Normal selection, both Party challenge fallbacks, the shared Deep attempt, automatic plan and invite previews, lock and bonus states, and the outline toggle. The phone sheet scrolls vertically to the plan and party actions. [Browser readback](../../../.superpowers/hard-mode-review/qa.json)
