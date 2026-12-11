# Emotes and gestures (patch 2.0.4, idea 199) — design

Status: draft, 11 Dec 2026. Avi asked for it; Claude made the calls marked *recommended* (Avi: "skip questions for now. do
recommendations"). The look of the dances is in the preview (https://claude.ai/artifact/XvbxZvn1jCBhzKQqfd3uv4) and waits
for Avi's notes; nothing below depends on how a single dance moves.

## Intent

Avi, 11 Dec: "i want to make those into the game gestures, and emotes that the player can choose to do after winning,
killing a boss and so on. we will sell those in the supported shop. make modern dances like ganggam style, make it rain, the
fortnite dance, and more. also the handstand emote."

A player picks one emote. When their gladiator wins, the gladiator performs it at the end of the replay, so the winner can
show off and everyone watching the replay sees it. Emotes are a new Supporter shop item and change nothing in fights.

## Goals

- Nine emotes. Six dances: Pony Ride, Coin Shower, Camp Groove, The Swing, Robot and Disco Point. Then Handstand, plus two free
  gestures, Crowd Bow and Flex. The names are our own: no song, game or brand names in the game, and no music from them.
- Prices (*recommended*): each dance $1.99, Handstand $1.99, all six dances together $6.99 (Dance pack), Crowd Bow and Flex
  free for everyone.
- One worn emote per gladiator, chosen in My gladiator › Worn equipment › Cosmetics (a new Emote slot with Wear and Take
  off) and from the shop card.
- It plays when the wearer wins: Arena bouts (and practice and friend spars, which use the same replay), tournament bouts, and
  a dungeon boss falling (every gladiator on the winning side with an emote performs theirs, in the party replay and on the
  dungeon map).
- It works with every skin and every appearance colour, as the other actions do.

## Non-goals (2.0.4)

- Dancing in the camp on demand: 2.1 (already in the roadmap).
- Raids: the raid screen draws no gladiators today, so there is nothing to dance. When raids draw gladiators, emotes join.
- Live camp ring bouts and expeditions: they draw fighters from the camp's own look and do not read replay looks; 2.1 with the
  camp emotes.
- Sound or music for emotes.

## Anti-goals

- A bigger download for players who never see an emote.
- An emote that hides or delays the result: the result panel and its buttons appear exactly when they do today.
- Anything that changes a fight, a reward or a ranking.

## Approaches

1. **Emotes as new gladiator actions in the main atlas.** Simplest code, but every player downloads every emote's frames in
   every scene: about 280 extra 64 px frames per 8-frame emote (35 layers each), roughly doubling the gladiator atlas.
2. **A separate emotes atlas, loaded only when a fighter in the scene wears an emote** (*recommended, chosen*). It is drawn by the
   same rig, painters and 35 layers, so skins and colours work unchanged. A replay or dungeon scene loads it during its preload
   only when one of its fighters wears an emote. A player whose replays never include an emote never downloads it.
3. **Pre-rendered video or GIF clips.** Rejected: they cannot follow each gladiator's colours, hair and skin.

## How it works

**Ownership (server).** Paid emotes are account entitlements, like skins: SKUs `emote:pony-ride`, `emote:coin-shower`,
`emote:camp-groove`, `emote:the-swing`, `emote:robot`, `emote:disco-point`, `emote:handstand` and the pack
`emote-pack:dances`. Each is a product with type `emote` (and `emote-pack`) in `private.entitlement_products` and a row in
`public.paid_catalog` (one per account, no Renown price). `private.owns_payment_look` counts the pack as owning each of the
six dances. Free emotes (`crowd-bow`, `flex`) need no entitlement. A refunded emote (or pack) takes the worn emote off when
the wearer no longer owns it, as `private.clear_revoked_skin` does for skins. Owner codes (Game Info › Codes) can grant every
emote SKU and the pack, as for every other item.

**Wearing.** `set-looks` gains an optional `emote` field: `'none'` or one of the nine ids. `public.set_looks` checks that the
emote is owned (free ones always pass) and stores it in a new `public.gladiators.look_emote` column (null = none, checked
against the nine ids). The change uses the same daily free-change budget as the other looks.

**Who sees it.** `private.project_character` adds `emote` to `looks` (`{banner, pet, skin, emote}`), so it reaches
`world_actors` and every reader of public looks; `public.owner_state` returns it with the owner's looks and lists the owned emote SKUs
in `owned`. The client's `PaidLooks`/`OwnerLooks` types, `publicLooksOf`/`ownerLooksOf`, and the replay looks read
(`readLooks`, which selects `actor->looks->>emote`) carry it. `ReplayLook` becomes `{appearance, skin, emote}`.

**Replays.** In `planStage` the winner's victory window uses the worn emote's animation, looping until the replay closes,
instead of the plain victory pose. The plain victory pose is used when the winner wears none, when the emotes atlas did not
load in time, or when the emote is unknown to this build. `PartyReplay` and the dungeon scene do the same for each unit on the
winning side. With reduced motion, the emote shows a single held key frame, no loop. The victory sparkle and the result panel
keep their current timing.

**Art.** A new `EMOTE_ACTIONS` keyframe set (front view only, which is how replays draw fighters), drawn from the preview's
poses after Avi's notes. It is built into an `emotes` atlas with all gladiator layers, including the costume layers, so every
skin dances. Coin Shower adds a held coin stack (an `outfits.mjs` held prop) and falling coins (an effect animation).

**Shop.** A new Emotes tab between Pets and Cosmetics. The Dance pack card comes first, then the nine emotes. Each card shows
the player's own gladiator, in their look, performing the emote in a loop, with its price, or Free and Wear. A bought emote
shows Wear or Worn, as skins do.

**Docs and the game's Wiki.** The 2.0.4 changelog lists emotes as built. The Wiki gets an Emotes section at release, and the
Future Updates entry `emotes` leaves at release.

## Migration

SQL68 (`supabase/sql/68-emotes.sql`) restates `set_looks`, `project_character`, `owner_state`, `owns_payment_look`, the product
and catalog checks, and adds the column and its check. M59 is generated from it under the AGENTS.md migration rules, including
the `reapplyEconomy()` restatement chain, the access audit and the schema fingerprint. A client build that ships before M59 is
safe: the shop shows the Emotes tab only when the catalog lists emote SKUs, and a set-looks call with an emote is refused as
invalid by the older database.

## Before the build

- Avi's notes on the dance preview. First note (Avi, 11 Dec 2026: "the fortnnite dance should do turn to the left side as well"):
  Camp Groove turns too. Its loop plays once facing right, then the same steps facing left (the frames mirrored), and repeats.
  The updated preview and shop mockup were republished the same day; Avi answered "Looks good" (11 Dec 2026).
- Avi's look at the clickable mockup of the shop's Emotes tab and the Cosmetics Emote slot, drawn over real app screenshots
  (the UI-review rule): https://claude.ai/artifact/MoqWkjaXegYtJgsQhfxVXe (made 11 Dec).

## Left to the builder

Frame counts and timings per emote (the preview has 6 to 11 frames each), the atlas packing, the card's exact layout
after the mockup, and the reduced-motion key frame for each emote.
