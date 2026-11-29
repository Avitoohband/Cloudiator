# Cloudiator 2.0 sound effects pack

Research date 2026-11-29. The [sound manifest](../../../src/features/audio/sound-manifest.ts) defines six effects. The [audio design](2026-11-25-audio-design.md#data-rules-and-release-fit) gives the six shipped files a combined budget of 200 KiB and calls for a single broadly supported format and versioned, self-hosted paths.

## Recommended pack — RPG Sound Pack by artisticdude

- **Download page** · [OpenGameArt — RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack)
- **Archive** · `rpg_sound_pack.zip`, approximately **12.5 MB** (about 11.9 MiB). The listing rounds its size, so the exact byte count is unverified. [Publisher's listing](https://lpc.opengameart.org/content/rpg-sound-pack), [ZIP link](https://opengameart.org/sites/default/files/rpg_sound_pack.zip), [index size reference](https://github.com/Mcamento8/open-game-sfx-index/blob/main/SOURCES.md)
- **License** · The author's listing names CC0 under **License(s)**. The full CC0 1.0 Universal text is on Creative Commons. Any license notice inside the archive remains unverified. [Pack license declaration](https://opengameart.org/content/rpg-sound-pack), [CC0 1.0 legal text](https://creativecommons.org/publicdomain/zero/1.0/legalcode.en)
- **Source format** · The author lists WAV for all 95 sound effects. [Author's format declaration](https://opengameart.org/content/rpg-sound-pack)

Paths below are relative to the pack's folder. The file names and durations come from a public index of the extracted pack. The Ogg previews are conversions of the original WAV files. [File index](https://github.com/Mcamento8/open-game-sfx-index/blob/main/previews/oga-rpg-pack.md), [original bottle and ringing-metal paths](https://github.com/tapiwamakandigona/emberdelve/blob/main/PROVENANCE.md#sfx-all-ogg-vorbis-q5-441-khz-mono-unless-noted)

| Manifest effect | Source WAV | Approx. duration | Proposed use |
| --- | --- | ---: | --- |
| `hit` | `inventory/metal-small2.wav` | 0.332 s | Short metal contact. |
| `crit` | `inventory/metal-small3.wav` | 0.458 s | Brighter metal impact. Check that it reads distinctly from `hit`. |
| `potion` | `inventory/bottle.wav` | 0.479 s | Bottle handling as a potion cue. Try adding `inventory/bubble.wav` (0.456 s, WAV) if the glass cue needs a liquid accent. A literal sip remains unverified. |
| `ui-click` | `interface/interface1.wav` | 0.186 s | Short interface click. |
| `reward` | `inventory/metal-ringing.wav` | 0.517 s | Bright metallic ring as a claim cue. |
| `level-up` | `battle/magic1.wav` | 0.875 s | Short magic cue as a level-up accent. Check that it sounds celebratory and distinct from `reward`. |

The potion and level-up choices repurpose sounds from the same pack. The level-up cue is a spell effect and the bottle cue is tagged as glass Foley. Selection is based on published metadata. Listening in-game is still needed to confirm those choices and the distinction between the two impacts. [Sound descriptions](https://soundza.com/packs/rpg-sound-pack), [file index](https://github.com/Mcamento8/open-game-sfx-index/blob/main/previews/oga-rpg-pack.md)

## Shipping estimate

The six proposed clips total about 2.85 seconds. At 64 kbps mono MP3, that is about 22 KiB of encoded audio before file overhead, with room under the 200 KiB budget. Check the actual encoded total and playback on target browsers before shipping, then self-host the six versioned MP3s. The archive was neither downloaded nor auditioned during this research. [MP3 decoding example](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData)
