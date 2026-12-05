# More life in camp (Cloudiator 2.0)

**Planned change for 2.1 (Avi, 2026-12-05, idea 161):** the camp's own pettable animals go away and only players' named pets stay; clicking a pet shows its name, owner and a speech bubble. This design describes the 2.0 camp.

Avi approved the mockup and More life in camp for Patch 2.0 on 2026-11-25. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-camp-life/mockup.html).

## Why and scope

Future Updates includes a small rotating crowd behind the Arena spectators every evening and pettable cats, dogs, rabbits and birds. Avi’s earlier note was “Add more npcs. More guards” (idea 27). Idea 73 records Avi asking “Pets?” and distinguishes camp animals from the paid pet follower. Avi had previously chosen a small rotating crowd for every evening. The Wiki already tells players to “Click or tap an NPC in camp to hear a line from them”. A small animal reaction builds on that familiar action and gives players a reason to look around the camp between activities. [Future Updates](../../game-info/future-updates.draft.json) · [Ideas log](2026-10-29-next-patch-ideas.md) · [Roadmap](../../ROADMAP.md) · [Earlier crowd design](2026-11-08-evening-arena-crowd-design.md) · [Wiki draft](../../game-info/wiki.draft.json)

**Goals.** Have a cat, dog, rabbit and bird wander a few quiet parts of camp. Let anyone in camp pet an animal for a quick reaction. Show a few townsfolk behind the existing Arena spectator band in the evening. Keep the scene usable at 360 px and leave existing clicks, paths and camera gestures clear.

**Non-goals.** Collection, adoption, feeding, progression, rewards, achievements, new talks or guards, units that follow the player, and changes to Arena entry, combat or replay art. A camp dog has a plain coat distinct from the Supporter shop follower’s collar and tag. [Art source](../../../assets/source/README.md) · [PayPal plan](../plans/2026-11-08-cosmetic-payments-paypal-sandbox.md)

## Scene approach

Use safe map spots, short authored routes and existing camp lighting, depth and clock. Presentation has a fixed cost and works for visitors and signed-in players.

## Player flow

1. **Find an animal.** In camp, watch an animal amble, hop or peck along a short route. Its route uses quiet path edges or grass beside the well, tents or yard. The bird walks and hops along the ground so it stays tappable. On desktop, hovering or keyboard focus reveals the existing thin interaction ring treatment. A phone uses the sprite and a larger invisible tap target. Anyone who can visit camp can pet an animal.
2. **Pet it.** Click, tap, or use Enter or Space on the focused animal. It pauses there and plays one short reaction pose, with the matching small speech bubble for about 2 seconds. The ring remains while the pointer or focus is on the animal. After the bubble ends, it returns to its route. A tap on a different animal moves the single bubble there. Repeated presses on the same animal while the reaction is playing have no added effect. Click the ground or press Escape to dismiss the bubble sooner. Movement, zoom, menus and other targets retain priority. The bubble follows an animal during camera movement and dismisses if the animal moves out of view or a menu covers it.
3. **See the evening crowd.** Every evening, a few townsfolk appear in a second row beyond the back and sides of the existing Arena spectator band. Their mix and places stay stable within the same game day, including on reload, and rotate for the next game day. They face the ring even during a quiet evening. Existing player spectators retain all their seats and behavior. The town crowd disperses at the next morning. Townsfolk have no hover treatment, interaction or label. [Earlier crowd design](2026-11-08-evening-arena-crowd-design.md)
4. **Keep reduced motion playable.** With the camp’s existing reduced-motion setting, animals stand at their route's rest point, and townsfolk hold an idle frame. Petting changes to one still reaction pose and shows the same bubble. The scene never scrolls or zooms to a focused animal on its own.

### Exact player text

Each action is an accessible name on the animal’s scene control. The review key lists it visibly outside the game frame. The response is the only new visible copy inside camp. It appears both in the bubble and in a polite live announcement. [Wiki draft](../../game-info/wiki.draft.json)

| Animal | Action | Response | Pose |
| --- | --- | --- | --- |
| Cat | `Pet cat` | `The cat purrs.` | Low blink and tail curl |
| Dog | `Pet dog` | `The dog wags its tail.` | Sit and wag |
| Rabbit | `Pet rabbit` | `The rabbit twitches its nose.` | Sit and twitch |
| Bird | `Pet bird` | `The bird chirps.` | Short head raise |

## Data, scene and server

- **Presentation only.** Add a camp art manifest section with species, maps’ short route waypoints and safe rear crowd posts. Each animal has a stable scene-only key, idle and movement poses, a reaction pose, an anchor and a text key. Keep scenery out of world actor lists, snapshots and writes. Use a bounded cosmetic pool with per-scene lifetime. Petting keeps its timer in memory, sends no request and creates no receipt, entitlement, item, XP, stamina or currency transaction.
- **Clock and rotation.** Use the existing camp display clock anchored to the world clock. Resolve the actual game-day ID and morning/afternoon/evening boundaries from shared scheduling rules. This is the four-hour game day, with 80-minute phases, including Tournament evenings. Use a deterministic rotation over approved crowd arrangements derived from the current game-day ID. A resync or a tab returning from the background computes the current phase and arrangement directly. Advance across missed evenings without playing them back. Before clock sync, the town crowd stays absent.
- **Placement.** Derive the official spectator band from the existing Arena map and seat code. Approve four decorative posts farther back along the rear and side arcs, outside the spectator spots, Arena gate, station tiles, routes, merchants, seasonal props and combat areas. Keep all posts and animal paths outside the arena ring, and reserve neither a spectator seat nor a walkability cell. At each update, skip or cull decorative sprites that would cover a real actor’s hit area or a named NPC’s post. The shared scene depth and lighting place animals below raised props, behind walls where applicable and under the evening tint. Crowd culling has no effect on any real actor.
- **Input and lifecycle.** Use the camp’s drag/pinch guard for mouse and touch and the shell’s overlay conventions for a clamped, non-intercepting reaction bubble. Prefer existing character, stall and NPC hits where bounds overlap. Mirror the small set of eligible on-screen animals into stable keyboard controls, using `Pet …` names. Freeze an animal while it has keyboard focus. If it becomes occluded or the scene closes, restore focus to the camp once and clear the reaction. Do not announce animals appearing, wandering or disappearing.
- **Launch data.** Ship the scene configuration with the art manifest. Launch requires no SQL changes. The earlier `40-camp-life.sql` suggestion is available for a separate future decision if remote configuration becomes necessary.

### Original art requirements

All art uses the deterministic source pipeline and its palette, transparent borders, anchors, mirrors, nearest-neighbor scaling and manifest content names. [Art source](../../../assets/source/README.md)

| Asset | Planned frames |
| --- | --- |
| Camp cat | 2 idle, 4 walk, 2 purr/low-blink per authored facing |
| Camp dog | Plain coat with no follower collar, 2 idle, 4 walk, 2 sit/wag per authored facing. Reuse the existing dog rig/shapes where they fit |
| Camp rabbit | 2 idle, 4 hop, 2 sit/nose-twitch per authored facing |
| Camp bird | 2 idle/peck, 3 hop, 2 head-raise/chirp per authored facing |
| Town crowd | Reuse existing civilian idle frames and modest palette variants. Start with water carrier, healer, cook, porter and armorer silhouettes. No separate crowd texture or effects sheet |

## Phone and desktop

- **Approved limits.** At most four animals and four decorative townsfolk rendered at once on desktop. On phones, including at 360 px, render at most two animals and two townsfolk. These caps cover new scenery only. Different route cells or a later game day expose all four animal species on a phone. Rank eligible actors by stable route priority and camera visibility, and prefer to keep a focused or reacting animal until it is no longer eligible. No pop-in from tiny camera changes. Cull offscreen scenery and pause animation while the tab or camp is hidden.
- Keep a frame point for each route and use elapsed-time interpolation and existing frame timing with no per-frame pathfinding, allocation, network work or React list rebuild. Share art atlases and update keyboard bounds only as eligibility changes or when needed for a visible focus ring. Use existing camp lighting and depth behavior. Phones get a 44 × 44 CSS px interaction target where safe, and ambiguous touches defer to existing targets. Use a stable DOM focus target with a visible focus ring equivalent to desktop hover.
- Before implementation review, measure an existing busy 360 px camp and the same seeded camp plus the caps on a representative low-end phone. Compare median and p95 frame time, long frames on pan and pinch, texture setup and tap targeting. Review targets are p95 frame-time increase under 2 ms and no new long frames over 50 ms in the steady-state pan sample. If the budget fails, simplify the idle and movement frames or reduce the count before increasing scope. Verify repeated evening sync, no over-cap frames, no collision with seasonal overlays, near-wall occlusion, full spectator seats, no bout, menu overlap, reduced motion, keyboard and touch. Inspect all four animal poses at actual zoom on desktop and 360 px.

## Superseded options

- Superseded 2026-11-25: Avi chose short routes over static animals as the normal scene and over full NPC pathfinding. The static reduced-motion behavior remains available.
- Superseded 2026-11-25: Avi chose up to four animals and four townsfolk on desktop and two of each on phones over three of each on desktop and one of each on phones.
- Superseded 2026-11-25: Avi chose a short line and reaction pose over a heart and pose with a screen-reader-only line.
- Superseded 2026-11-25: Avi chose a crowd every evening over a crowd shown only during spectator or bout activity.

Review generated art and route placement in the existing gallery and real camp before release. Update the Wiki’s **Camp life** entry at launch.
