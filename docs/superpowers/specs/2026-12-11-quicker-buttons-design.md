# Quicker buttons (2.0.3) — design

Approved by Avi on 2026-12-11 from the [clickable mockup](https://claude.ai/artifact/Cpj2ES2EheSbXTXqNVu5UA)
("Looks good", and "Drink a stamina potion" as the gold button). The mockup's source and real screenshots are in
`logs/quicker-buttons-20261211/` (parent folder, not in the repo). Decided on 2026-12-04 as ideas 152, 153 and 154 in the
[ideas log](2026-10-29-next-patch-ideas.md); Future Updates entry `quicker-buttons-2-0-3`.

## Why

Avi, 2026-12-04: the stamina notice should let the player drink a potion "instead of open schedule"; "there should be a
button that jumps to the attribute spent window"; and "after reading the story of tavin. Option to read it again, and all
the part back". Three places where the player has to go round the houses to do an obvious next thing.

## Goals

1. **Stamina notices.** Both notices (the next slot will rest; the running slot rests instead of its plan) get a gold
   **Drink a stamina potion** button, with **Open schedule** beside it as an outlined button. Under the buttons:
   "N stamina potions · D of 2 drunk this game day".
   - Shown only while the gladiator has an unreserved stamina potion and has drunk fewer than 2 that game day, and only
     on a stamina notice (heading "Stamina"). Never on the Training limit, Schedule or The Deep notices.
   - The drink is the existing `drink-stamina-potion` command, with the same retry and refusal handling as My gladiator ›
     Potions (`useStaminaDrink`).
   - After the drink the notice stays, until closed, and says: "You drank a stamina potion: +G stamina. Stamina A / M."
     then "Your next <Activity> will run." (before the slot) or "<Name> rests until this part ends and is ready for the
     next activity." (while resting).
   - If one potion is not enough, the next-slot notice keeps warning (its text comes from the fresh stamina) and offers
     another drink while the day allows.
   - With Drink one by itself switched on, the next-slot notice already stays away when he will drink; nothing changes.
   - **Superseded 2026-12-11 (final review C1): Avi chose "No Drink there (Recommended)" for the resting pop-up.** A rest
     refills stamina to the maximum when its part ends, so a drink there only spends a potion and one of the day's two
     drinks. The pop-up keeps Open schedule and says "Stamina refills to M when it ends: +G" under its words; only the
     next-slot notice offers Drink. **Final review I1:** that notice offers it only while the drinks still allowed (the
     potions held, up to the day's two) can bring the stamina to what the activity needs.
2. **Attributes and stats.** Under the attribute rows there is always a row: "N points to spend" with **Spend points ›**
   while points wait (today's row), otherwise "Change where your points go" with **Plan a build ›**. Both open Plan a
   build (Worn equipment), as Spend points does today. Not in the fixture preview (as today).
3. **Save Prince Tavin.** From the step where a story part has left the card (Tavin's message reached, step 2 and on,
   including after the quest is done), a **Read the story again ›** button sits under the quest steps. It shows the parts
   reached, one at a time, inside the quest card: "The story so far · Part P of N", dots, the part (title, text, Tavin's
   portrait on the meeting), **‹ Back** and **Next ›**, and **Close the story**. Parts: the watchkeeper's note (step 1+),
   Tavin's message (step 2+), Prince Tavin at the hatch (step 3+). N counts only the parts reached, so nothing is spoiled.
   The parts' action buttons (Read the note, Choose party, Meet Tavin) are not repeated in the reader.

## Non-goals

- No server, database or Edge change: every action reuses an existing command.
- No Drink button on the Schedule's own stamina marks, in Notifications, or for health potions.
- No new story text: the reader repeats the quest's existing words.

## Anti-goals

- A Drink button that shows when it cannot work (no potion, 2 drunk, a potion reserved by a pending build).
- A reader that reveals a part the player has not reached.
- A notice that vanishes silently after the drink, leaving the player unsure it worked.

## Approaches

1. **Client only, reusing the existing commands (chosen).** The notice calls the shared drink hook; the planner button
   calls the existing `spend` handler; the reader is client state in the quest card. Smallest change, no release-order
   dependency beyond 2.0.3's.
2. A server "drink and keep my plan" command that also re-plans the slot. Dropped: the boundary already runs the planned
   activity when stamina is enough at the slot, so the plain drink already saves the plan.
3. A separate dialog for the Tavin story. Dropped: the quest card already holds the parts; a dialog adds focus handling
   and a phone sheet for three short paragraphs.

## Left to the builder

- Where the "drank" confirmation lives in the shell (per slot and kind, cleared on dismiss) and how it is announced.
- Exact CSS (match `StaminaNotice`'s current look; the mockup is the reference, phone buttons at least 40 px high).
- Whether the reader's dots are buttons (the mockup shows them as markers only).
