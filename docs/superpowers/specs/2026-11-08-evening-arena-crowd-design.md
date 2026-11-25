# Evening Arena crowd

**Status.** Avi originally chose a small rotating crowd for every evening. On 2026-11-25 he approved it for Patch 2.0 in the [More life in camp mockup and design](2026-11-25-camp-life-design.md). Final art and exact placement still need implementation review.

Up to four decorative townsfolk on desktop and two on phones stand along the rear and outer sides of the Arena, behind the regular spectator positions. They face the ring and leave the front gate and walking paths clear. The arrangement changes with the game day and stays consistent within an evening, including on reload. They gather in the evening even when a bout is idle.

Superseded 2026-11-25: Avi chose the Patch 2.0 camp-life release with an upper limit of four townsfolk on desktop and two on phones over the original separate update after 1.8 with four townsfolk across devices.

The preview compares the current camp with two evening arrangements using a real tournament spectator capture from `7804b1e` and the shipped civilian sprites. The local artifact is `logs/arena-evening-crowd-mockup-20261108/index.html` in the parent project folder. Desktop mouse and keyboard controls and mobile touch and zoom passed in installed Chrome. The examples use the water carrier, healer, cook, porter and armorer. Their exact mix and placement are proposed.

Choose clear tiles beyond the player spectator band and reserve them against the gate approach, NPC posts, props and paths. Use the shared game clock to show the sprites during the evening phase. Reuse the scene's isometric depth and lighting, and keep the decorative sprites separate from named camp routines, Arena opponents and player spectators.

Verify the morning, afternoon and evening transitions, stable placement during an evening, rotation across game days, and unobstructed spectator seating and gate access. Capture the camp on desktop and mobile for review.
