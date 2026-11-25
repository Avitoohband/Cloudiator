# More life in camp (Cloudiator 2.0)

Selected by Avi on 2026-11-25 from Future Updates. Proposal for mockup review. [Open the clickable mockup](../../../.superpowers/design/2026-11-25-camp-life/mockup.html).

## Why and scope

Future Updates promises “a small rotating crowd behind the Arena spectators every evening, and pettable cats, dogs, rabbits, and birds”. Avi’s earlier note was “Add more npcs. More guards” (idea 27). Idea 73 records Avi asking “Pets?” and distinguishes camp animals from the paid pet follower. Avi had previously chosen a small rotating crowd for every evening. The Wiki already tells players to “Click or tap an NPC in camp to hear a line from them”. A small animal reaction builds on that familiar action and gives players a reason to look around the camp between activities. [Future Updates](../../game-info/future-updates.draft.json) · [Ideas log](2026-10-29-next-patch-ideas.md) · [Roadmap](../../ROADMAP.md) · [Earlier crowd design](2026-11-08-evening-arena-crowd-design.md) · [Wiki draft](../../game-info/wiki.draft.json)

**Goals.** Have a cat, dog, rabbit and bird wander a few quiet parts of camp. Let anyone in camp pet an animal for a quick reaction. Show a few townsfolk behind the existing Arena spectator band in the evening. Keep the scene usable at 360 px and leave existing clicks, paths and camera gestures clear.

**Non-goals.** Collection, adoption, feeding, progression, rewards, achievements, new talks or guards, units that follow the player, and changes to Arena entry, combat or replay art. A camp dog has a plain coat distinct from the Supporter shop follower’s collar and tag. [Art source](../../../assets/source/README.md) · [PayPal plan](../plans/2026-11-08-cosmetic-payments-paypal-sandbox.md)

## Approaches

1. **Recommended · Scene decoration with short authored routes.** Use safe map spots and existing camp lighting, depth and clock. Presentation has a fixed cost and can work for visitors and signed-in players.
2. **Static animals on perches or benches.** Cheapest to draw and a useful reduced-motion behavior. All four species would lose the wandering Avi picked in Future Updates.
3. **NPCs with roaming pathfinding and named routines.** Can cover more of camp. It adds navigation work and makes decoration compete with interactive characters and buildings.

## Player flow

1. **Recommended · Find an animal.** In camp, watch an animal amble, hop or peck along a short route. Its route uses quiet path edges or grass beside the well, tents or yard. The bird walks and hops along the ground so it stays tappable. On desktop, hovering or keyboard focus reveals the existing thin interaction ring treatment. A phone uses the sprite and a larger invisible tap target. Anyone who can visit camp can pet an animal.
2. **Recommended · Pet it.** Click, tap, or use Enter or Space on the focused animal. It pauses there and plays one short reaction pose, with the matching small speech bubble for about 2 seconds. The ring remains while the pointer or focus is on the animal. After the bubble ends, it returns to its route. A tap on a different animal moves the single bubble there. Repeated presses on the same animal while the reaction is playing have no added effect. Click the ground or press Escape to dismiss the bubble sooner. Movement, zoom, menus and other targets retain priority. The bubble follows an animal during camera movement and dismisses if the animal moves out of view or a menu covers it.
3. **Recommended · See the evening crowd.** At the start of the evening, a few townsfolk appear in a second row beyond the back and sides of the existing Arena spectator band. Their mix and places stay stable within the same game day, including on reload, and rotate for the next game day. They face the ring even during a quiet evening. Existing player spectators retain all their seats and behavior. The town crowd disperses at the next morning. Townsfolk have no hover treatment, interaction or label. [Earlier crowd design](2026-11-08-evening-arena-crowd-design.md)
4. **Recommended · Keep reduced motion playable.** With the camp’s existing reduced-motion setting, animals stand at their route's rest point, and townsfolk hold an idle frame. Petting changes to one still reaction pose and shows the same bubble. The scene never scrolls or zooms to a focused animal on its own.

### Exact proposed player text

Each action is an accessible name on the animal’s scene control. The review key lists it visibly outside the game frame. The response is the only new visible copy inside camp. It appears both in the bubble and in a polite live announcement. [Wiki draft](../../game-info/wiki.draft.json)

| Animal | Action | Response | Pose |
| --- | --- | --- | --- |
| Cat | `Pet cat` | `The cat purrs.` | Low blink and tail curl |
| Dog | `Pet dog` | `The dog wags its tail.` | Sit and wag |
| Rabbit | `Pet rabbit` | `The rabbit twitches its nose.` | Sit and twitch |
| Bird | `Pet bird` | `The bird chirps.` | Short head raise |

## Data, scene and server

- **Recommended · Presentation only.** Add a camp art manifest section with species, maps’ short route waypoints and safe rear crowd posts. Each animal has a stable scene-only key, idle and movement poses, a reaction pose, an anchor and a text key. Keep scenery out of world actor lists, snapshots and writes. Use a bounded cosmetic pool with per-scene lifetime. Petting keeps its timer in memory, sends no request and creates no receipt, entitlement, item, XP, stamina or currency transaction.
- **Clock and rotation.** Use the existing camp display clock anchored to the world clock. Resolve the actual game-day ID and morning/afternoon/evening boundaries from shared scheduling rules. This is the four-hour game day, with 80-minute phases, including Tournament evenings. Use a deterministic rotation over approved crowd arrangements derived from the current game-day ID. A resync or a tab returning from the background computes the current phase and arrangement directly. Advance across missed evenings without playing them back. Before clock sync, the town crowd stays absent.
- **Placement.** Derive the official spectator band from the existing Arena map and seat code. Approve four decorative posts farther back along the rear and side arcs, outside the spectator spots, Arena gate, station tiles, routes, merchants, seasonal props and combat areas. Keep all posts and animal paths outside the arena ring, and reserve neither a spectator seat nor a walkability cell. At each update, skip or cull decorative sprites that would cover a real actor’s hit area or a named NPC’s post. The shared scene depth and lighting place animals below raised props, behind walls where applicable and under the evening tint. Crowd culling has no effect on any real actor.
- **Input and lifecycle.** Use the camp’s drag/pinch guard for mouse and touch and the shell’s overlay conventions for a clamped, non-intercepting reaction bubble. Prefer existing character, stall and NPC hits where bounds overlap. Mirror the small set of eligible on-screen animals into stable keyboard controls, using `Pet …` names. Freeze an animal while it has keyboard focus. If it becomes occluded or the scene closes, restore focus to the camp once and clear the reaction. Do not announce animals appearing, wandering or disappearing.
- **SQL source 40 and migration after M42.** Recommended launch has zero SQL changes. Reserve `40-camp-life.sql` for a later requirement to configure these cosmetics remotely, with a migration after M42 at the next available sequence. A future configuration could store only a versioned enable flag and validated layout ID, with public read-only projection and operator-only writes through the existing approved config surface. No per-player state or per-click writes in either design. Existing worlds can run without any camp life data.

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

- **Recommended starting budgets.** At most four animals and four decorative townsfolk rendered at once on desktop. At 360 px or with a lower scene budget, render at most two animals and two townsfolk. These caps cover new scenery only. Different route cells or a later game day expose all four animal species on a phone. Rank eligible actors by stable route priority and camera visibility, and prefer to keep a focused or reacting animal until it is no longer eligible. No pop-in from tiny camera changes. Cull offscreen scenery and pause animation while the tab or camp is hidden.
- Keep a frame point for each route and use elapsed-time interpolation and existing frame timing with no per-frame pathfinding, allocation, network work or React list rebuild. Share art atlases and update keyboard bounds only as eligibility changes or when needed for a visible focus ring. Use existing camp lighting and depth behavior. Phones get a 44 × 44 CSS px interaction target where safe, and ambiguous touches defer to existing targets. Use a stable DOM focus target with a visible focus ring equivalent to desktop hover.
- Before implementation review, measure an existing busy 360 px camp and the same seeded camp plus the caps on a representative low-end phone. Compare median and p95 frame time, long frames on pan and pinch, texture setup and tap targeting. Review targets are p95 frame-time increase under 2 ms and no new long frames over 50 ms in the steady-state pan sample. If the budget fails, simplify the idle and movement frames or reduce the count before increasing scope. Verify repeated evening sync, no over-cap frames, no collision with seasonal overlays, near-wall occlusion, full spectator seats, no bout, menu overlap, reduced motion, keyboard and touch. Inspect all four animal poses at actual zoom on desktop and 360 px.

## Decisions for Avi

| Decision | Options |
| --- | --- |
| How busy should camp feel? | **Recommended:** up to four animals and four townsfolk on desktop, two of each on a phone. Quiet option: three and three on desktop, one of each on a phone. |
| How should petting read? | **Recommended:** one short line and a pose. Quieter option: the pose plus a small heart, with the exact line still announced for screen readers. |
| When should the townsfolk show up? | **Recommended:** every evening, even when the Arena is quiet, as in the earlier crowd design. Smaller option: evenings with spectator or bout activity only. |

After mockup approval, review generated art and route placement in the existing gallery and real camp. Update the Wiki’s **Camp life** entry at launch.
