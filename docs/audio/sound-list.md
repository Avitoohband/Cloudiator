# Cloudiator sound list

All nine entries in the [sound manifest](../../src/features/audio/sound-manifest.ts) have empty file paths. The durations below are targets for Avi and Claude to use when auditioning sources.

| Sound ID | Where it plays | Target length | Loop | Suggested source |
| --- | --- | --- | --- | --- |
| `camp-music` | Camp, with menus open or closed | 35–45 s | Seamless | A quiet instrumental passage from one of Avi’s existing Suno songs |
| `arena-music` | Arena and tournament battles, including practice and friend spars | 35–45 s | Seamless | A rhythmic instrumental passage from one of Avi’s existing Suno songs |
| `dungeon-music` | Dungeon runs, room battles and boss replays | 35–45 s | Seamless | A restrained, low-register instrumental passage from one of Avi’s existing Suno songs |
| `hit` | A recorded ordinary hit during forward playback | 0.15–0.35 s | One shot | Licensed pack’s short impact |
| `crit` | A recorded critical hit during forward playback | 0.25–0.50 s | One shot | Licensed pack’s sharper impact |
| `potion` | A revealed health potion or confirmed stamina potion use | 0.35–0.70 s | One shot | Licensed pack’s small drink or bottle gulp |
| `ui-click` | Deliberate activation of a selected game control, such as a menu | 0.05–0.15 s | One shot | Licensed pack’s soft interface click |
| `reward` | Confirmed daily claim or the first presentation of a newly earned activity reward | 0.45–0.90 s | One shot | Licensed pack’s short reward chime |
| `level-up` | The first presentation of an authoritative increase in the owner’s level | 0.75–1.40 s | One shot | Licensed pack’s distinct ascending chime |

Expeditions use the effects bus without a music loop. In a result that earns a reward and increases the owner’s level, use the level-up cue.

For the selection pass, audition Avi’s existing Suno originals and a small effects pack together before downloading. Confirm commercial-game and redistribution rights. Record the source, author, asset ID, license, attribution and proof of permission before adding files. Target at most 600 KiB per music loop and 200 KiB for the effects combined. Use versioned, self-hosted files in a format verified on the target browsers. The sound manifest is independent of the generated art manifest.
