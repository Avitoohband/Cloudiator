# Sound settings (Cloudiator 2.0)

Proposal for Avi’s 2026-11-25 mockup review. The [clickable mockup](../../../.superpowers/design/2026-11-25-audio/index.html) uses archived game captures and runs silently.

## Why

Future Updates says “Adjust music and sound effects separately, with volume and mute controls for each. Settings will be remembered on each device.” Avi’s 2026-11-01 choice, recorded in [idea 47](2026-10-29-next-patch-ideas.md), was separate music and sound-effects sliders, independent mutes and preferences that can differ on phone and desktop. The entry records the decision in prose. The [roadmap](../../ROADMAP.md) carries the same plan.

Cloudiator is silent today. Music can distinguish camp, the Arena and dungeons. Short sounds can reinforce actions players already see, like a critical hit or drinking a potion. The game’s words come from the [Wiki draft](../../game-info/wiki.draft.json) and the existing Settings and replay panels.

## Goals and scope

- Give music and effects their own volume and mute controls. Remember the choices in the browser, in the same spirit as menu size and names and titles.
- **Recommended** · Start silent on a new browser. Offer direct opt-in, a fast way to go quiet and clear feedback when the browser needs a fresh gesture to start.
- **Recommended** · Load audio on demand. Leave the first camp paint, sign-in, results and replay controls independent of playback and asset availability.
- Non-goals include voice acting, chat audio, account sync, weapon-specific sound packs, music selection, multiple themes per scene and audio in embedded Wiki videos. Campaign tracks and sound packs need their own approval. Sounds never carry information required to play.

## What players do

1. **Recommended** · Open **Settings**. A **Sound** section sits after **Menu** and before **Names and titles**. It shows **Sound is off**, **Turn sound on**, and both channels. Move either slider or mute a channel while sound is off to prepare the mix. Default music is **30%** and effects **60%**, both individually unmuted.
2. **Recommended** · Press **Turn sound on** to start the current scene’s mix. The button changes to **Turn sound off**. Each row keeps its volume when muted. Unmuting restores the chosen volume. A slider at 0% is silent and leaves its row’s mute choice alone.
3. **Recommended** · The speaker in camp’s corner and the scene header toggles overall sound. It shares the Settings state. Turning it back on restores both channels exactly as set. Use a slashed speaker when sound is off or is effectively silent on both channels. The status distinguishes the case where the browser paused playback.
4. **Recommended** · Returning to this browser restores the mix and whether sound was on. The first deliberate activation of a game control can unlock saved-on sound. If the browser still blocks it, a short line in Settings offers **Start sound**. On the header, that same retry replaces the normal toggle until playback is available. The rest of the game is usable throughout.
5. **Recommended** · Camp plays its own loop. Arena and tournament battle views, including practice and friend spars, play the Arena loop. Use the dungeon loop throughout a dungeon and that dungeon’s room and boss replays. Expeditions use effects only for this release. Return to camp to play its loop again. Browsing a menu, Results or a schedule choice does not switch the track. Switching quickly applies only the latest scene and never stacks loops.

### Exact proposed strings

| Place | Text |
| --- | --- |
| Settings heading and channel names | `Sound`, `Music`, `Sound effects` |
| Overall state | `Sound is off`, `Sound is on` |
| Overall action in Settings and the header button’s accessible name/title | `Turn sound on`, `Turn sound off` |
| Channel mute action | `Mute`, `Unmute` |
| Accessible channel controls | `Music volume`, `Sound effects volume`, `Mute music`, `Unmute music`, `Mute sound effects`, `Unmute sound effects` |
| Volume value and slider value text | `{volume}%`, e.g. `30%`, `60%`, `0%` |
| Browser requires a gesture | `Sound paused by your browser.`, `Start sound` (also the header button’s accessible name/title) |

**Recommended** · Reuse Settings’ existing “Saved in this browser. Changes apply at once.” line. The dashed outlines and **NEW** key in the mockup are review annotations.

### Desktop and phone

- **Recommended** · On desktop the existing Settings panel scrolls, with a full-width range in each row, its exact percentage, and a mute button at the right. The speaker has its own space beside the camp corner controls, and lives in the scene header during battle and dungeon views.
- **Recommended** · On a 360 px phone the Settings sheet scrolls internally. Use two short rows, each with a full-width slider below its label, value and mute button. Keep press targets at least 44 × 44 CSS px. Fit the speaker into the existing corner cluster when there is room. Put it on the nearest free header row if the gift, Messages, account and Game Info already occupy the first row. Keep the scene’s Back button, replay counter and safe-area margins clear.
- **Recommended** · Native ranges work with touch and arrow keys. Focus stays on the pressed button when the label changes. Use the visible percentage and accessible slider value, and announce the blocked notice once. Speaker shape and text convey state without relying on colour. Use short gain fades, with no flashing or motion required.

## Sound list and event ownership

The events below trigger local presentation. Combat logs, rewards and progression already have owners.

| Sound | Recommended trigger and character |
| --- | --- |
| Camp music | One quiet, loopable instrumental cue while in camp, with menus open or closed. |
| Arena music | One rhythmic instrumental cue for an Arena, tournament, practice or friend-spar battle. |
| Dungeon music | One lower, restrained cue for the dungeon view and its room or boss replays. |
| Hit | One short contact sound on a recorded hit as it comes into view. A dodge or miss is quiet in this release. |
| Crit | A sharper alternative on a recorded critical hit. Choose one effect for the hit event. |
| Potion | A short drink sound for a health potion in a playback event or a confirmed stamina potion use. Deduplicate the latter by the drink operation ID. |
| UI click | A quiet click on a deliberate activation of an opted-in game control, such as opening a menu. Omit pointer movement, camera drags, key repeat, slider steps and the mute button. |
| Reward | A short chime after a confirmed daily reward claim or when a newly earned activity reward is first presented. Suppress old, inspected and fixture rewards. |
| Level-up | A distinct chime the first time the current owner sees an authoritative increase to their level. Prefer this chime if the same result also earned a reward. |

**Recommended** · Take hits, crits and health potions from the applied groups in [one-on-one replay](../../../src/game/replay.ts) and [party replay](../../../src/game/party-replay.ts). Emit only for newly crossed events during continuous forward play, with a cursor per playback instance. Seek, skip-to-result, load, tab resume and chapter changes establish a fresh cursor without playing earlier events. **Watch again** explicitly starts a new pass. Use the same trigger for live playback where it advances through a revealed log. Prevent audio from revealing hidden results or replay rewards from looking newly earned. Current confirmed hooks include [stamina drink](../../../src/features/inventory/useStaminaDrink.ts) and [daily reward claim](../../../src/features/daily-reward/DailyRewardButton.tsx). Take activity reward and level-up cues from actually presented new owner results, including **While you were away**. Establish a baseline on sign-in or initial state load, do not alert for an initial high level, and deduplicate by owner plus reward/activity or level. Keep a bounded in-memory set for the visible session. Sound absence never affects a claim.

## Data, rules and release fit

- **Recommended** · Use a versioned browser key `cloudiator.audio.v1` for `{ soundOn, musicVolume, musicMuted, effectsVolume, effectsMuted }`. Save booleans and integer percentages in the range 0–100. Parse each field independently and use its default for unknown or invalid input. Keep an in-memory fallback if browser storage throws. Share updates across Settings and the speaker immediately, and use storage events to carry preferences across tabs without unlocking playback in another tab. Clearing browser data restores defaults.
- **Recommended** · Server tables, commands, RLS, quotas, the worker, combat logs and versioned rules need no changes. Read the same revealed events under every supported rules version, including older replays. Audio is an optional client release after 2.0’s M42 baseline. It does not consume SQL source 37+ or an M43+ migration. Asset names live in a small client manifest and contain no owner data.
- **Recommended** · Start no audio loads or decodes through the first paint. Keep the early code to preferences, controls and a small trusted-gesture listener. Create or resume one shared audio context synchronously in the enabling gesture, before awaiting downloads. After opt-in and an eligible gesture, load and decode only the current scene’s music when its channel is audible. Fetch each effect on first use or in a bounded idle warm-up after opt-in. Play a preloaded effect at the next valid trigger if its first cue was missed. Skip and cancel obsolete loads across scene changes. If a channel is muted or at zero, hold new loads for that channel. If sound is off, both channels are inaudible, or the browser denies playback, leave pending playback dormant. Catch codec, asset and playback failures without blocking game UI or retrying in a loop.
- **Recommended** · Use one loop at a time and a short fade-out/fade-in on scene changes. Discard outgoing decoded loops, use an independent gain per channel and cap polyphony at four voices. At fast replay speeds allow up to four combat cue groups a second, prioritizing potion and crit over ordinary hits. Drop overflow. Pause on hidden tabs, avoid simultaneous playback in blurred/background tabs, and resume from the visible scene after browser interruptions without playing a backlog. These limits also bound click spam, repeated scenes, malformed logs and rapid slider or mute changes.

## Asset plan

| Part | Options and decision |
| --- | --- |
| Three music loops | **Recommended** · First check Avi’s existing Suno originals for suitable, loopable instrumental cues and verify that the rights cover use in the game. Avi’s video music comes from his own Suno account. Each Suno download uses his plan, so Avi chooses the originals and authorizes any download. New Suno generations or a supplied/licensed instrumental pack are alternatives. |
| Six effect cues | **Recommended** · Use a small, free pack with clear commercial-game and redistribution terms for hit, crit and potion. For the simple UI click, reward and level-up stings, choose either fitting pack cues or short sounds synthesized in code at playback. Compare them at game volume before choosing. |
| Format and ownership | **Recommended** · Promise a maximum 600 KiB download per music loop (target 35–45 s), with up to 200 KiB combined for effects. Self-host versioned files and use a single broadly supported format selected by target-browser testing. Retain source, author, asset ID, license, attribution and any proof of permitted use before committing assets. Keep uncompressed originals out of the shipped game. |

**Recommended** · Before implementation review, check silent startup with empty storage, separate mute and 0% behavior, reload and storage failure, gesture blocked and retry, one loop across fast scene changes, hidden-tab resume, and audio silence on seeks and replay result skips. Measure audio resource timing on a fresh load and an opted-in load. Listen on mobile Safari and a desktop keyboard setup once Avi has chosen assets.

## Avi’s decisions

1. **Recommended** · Start off everywhere, with music at 30% and effects at 60%. Or start on after the first game action on each new browser.
2. **Recommended** · Put the quick mute in camp and scene headers. Or keep it in Settings first and review header space after launch.
3. **Recommended** · Review existing Avi-owned Suno originals plus a small licensed effects pack. Or agree on new music first, and choose packed versus code-generated effects separately. This design and its mockup use no audio assets.
