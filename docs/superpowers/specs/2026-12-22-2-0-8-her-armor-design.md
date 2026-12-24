# 2.0.8: armor made for her

*Avi* marks a decision he made; *mine* marks Claude's call. Look approved by Avi 22 December ("Looks good, build it (Recommended)"), and the
update: "2.0.8, right after pets (Recommended)". Mockup and its drawing code, outside the repo: `logs/female-armor-20261222/`
(`armor-her-and-owl.html`, `fem.mjs`). Idea 237. A plan is written when 2.0.7 is out.

## Why

A player can choose a female body and a hairstyle, but every armor and helmet is one drawing for both bodies. In a helmet or a hood she looks
exactly like him, and her hair is gone. After this patch her gladiator is recognizable as hers in every armor, at camp size.

**Not in this patch:** new items, new stats, a male version of anything, changes to full-body skins (they already have both cuts), a choice to
wear the other cut (the body decides).

## What she gets (*Avi*, all in the mockup)

- All nine armor looks: the two early sets (leather, iron) and the level 15, 17, 20, 22, 25, 27 and 30 sets; head, body and feet, in every
  pose, from the front and behind.
- **Head:** the same crown, crest and brow; the face is open, with her eyes and lips; the back is cut to a half helmet or half hood with a
  trim edge, and her own hair falls out behind in the style and color she chose (long, ponytail, short; bald shows none).
- **Body:** narrower shoulders and arms, one shaped chest plate, a waist, a flared skirt of the same plates or cloth. The early sets get a
  pleated skirt in her cloth color.
- **Feet:** the same boots, slimmer.
- Same item, stats and price. His looks do not change by one pixel. Each piece fits alone too: her helmet over plain clothes, her coat without
  a helmet (*mine*).
- It shows everywhere a gladiator is drawn: camp, Arena, replays, raids, profile, previews, dressing room, the hall (*mine*). Item icons in
  the bag stay one picture (*mine*).
- Bots and camp fighters with a female body wear it as well (*mine*).
- Dyes, weapon skins and season looks work on both.

## Approaches

- **A, chosen (*mine*).** Her own layers, drawn by the same generator from the same art: the original stamps are refitted row by row to her
  shape. Her hands and feet stay where his are, so weapons, shields and every pose are shared. *Superseded 2026-12-24: the shared weapons, shields and bows left 1-pixel slits over her slimmer body; Avi chose "Fix in 2.0.8 (Recommended)", so they get a fit for her body (plan Task 15). Poses stay shared.*
- **B.** Reshape his pictures while the game runs. No extra art, but no open face and no clean edges.
- **C.** A completely separate drawing for each set. Freest, but nine sets of art to keep in step with every later change.

## Rules for the builder

- New layers per template and early set, chosen in `layersFor` by `appearance.body`; the legacy look (no appearance) stays male. A piece
  without a female layer draws the shared one, so an older picture never breaks.
- Hair under a helmet is new: three tinted layers drawn after the coat and before the helmet. Head gear no longer hides hair for her; asleep
  and in full-body skins nothing changes.
- About 29 layers of 71 frames: roughly 32 MB in memory. They go on a sheet of their own, loaded only when a female gladiator in armor is on
  screen, and phone memory is measured with the camp full before the release; trimmed frames are the fallback (*mine*).
- The study draws every pose except lying down. Defeat, evade and sleep must be drawn and looked at, in both views.
- Dyes use the same ink keys as his armor, so each dye recolors her layers by the same table.
- Client and art only: no server change, no rules version.
- Before merge Avi gets a picture of every set from the finished art, beside the approved mockup.
