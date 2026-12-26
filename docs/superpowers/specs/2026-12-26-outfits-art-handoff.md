# 2.1 outfits for Claude · 26 December 2026

All seven outfits keep `skin-<id>` and `skin-<id>-female` on `gladiators` (3072 × 3840), each with the same 71 poses and pivots. Each now has `skin-<id>-head`. Saturnalia and Yule retain their head keys. The other five are new, including Frostbell's open half helmet. Only Threadstep and Yule hide hair. Sleep restores hair and removes head pieces.

**No renderer change needed.** `src/game/actors.ts` already reads `skinHeads`. The Supporter Shop uses `SkinPortrait` → `ActorPortrait` (female, short hair, skin 4, hair color 1, idle SE 0). The pictures update with the atlas. Keep the eye order and the unchanged `pets` sleeve edges and belted Yule base. Yule's hood layer adds the outer cloak and holly over either lamp position.

Update the awake layer expectations in `tests/domain/scene-layout.test.ts` (Bellgrove, Threadstep, Frostbell) and `tests/domain/dye-looks.test.ts` (Ronin). Put each head after hair, replacing hair for Threadstep. Keep sleep expectations. Suggested copy for `supabase/functions/_shared/domain/skins.ts` follows.

| Outfit | Shop text |
| --- | --- |
| Ashroad Ronin | A wide straw hat shades a rust-red scarf and a layered, sand-colored split coat. |
| Threadstep Ninja | A teal knot fastens this slate wrap suit, and the hood and mask leave only the eyes showing. |
| Bellgrove Guardian | A crown of leaves and a brass bell complete the green shrine coat with pale sleeves. |
| Copper Lantern | A small lantern lights the copper buttons and trim of a dark, high-collared coat. |
| Saturnalia Reveler | A gold clasp fastens a red cloak over a striped white tunic, with a berry wreath to match. |
| Frostbell Legionary | A red crest tops fur-trimmed festival armor with gold bells at the belt. |
| Yule Night Watch | A sprig of holly pins a snowy pine-green cloak, with a lantern in hand or at the hip. |

[Review sheets](../../operations/art-review/outfits/) · `node assets/source/tools/review-sheets.mjs --outfits [dir]` uses the frozen 2531af02 crops. Stunned uses `hit/se/0`. Thrust and draw use both hands, so the shield stays hidden.

Build check passed for 80 files. All 349 asset tests passed. Every other atlas kept its hash, and all 1,349 non-outfit gladiator frames kept their pixels and coordinates.

## Fix round and integration (26 December 2026)

Avi approved the sheets with two fixes ("Looks good, fix 2 things (Recommended)"): the back of the Yule hood, and the eye band that showed at the back of the Ninja and Copper Lantern heads. Codex changed 30 rear head frames; every other frame kept its pixels, and 350 asset tests passed. Claude then updated the awake layer tests, the replay fighter's layers and the 2.0.7 golden's Ronin looks for the new head pieces, left the head pieces (which come off to sleep) out of the sleep marks' clearance check, and put the shop texts above into `skins.ts`.
