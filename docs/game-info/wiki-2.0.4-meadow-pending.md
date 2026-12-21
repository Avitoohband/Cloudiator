# Wiki change to make when the 2.0.4 Meadow camp ships

**Applied 2026-12-21** with the Meadow release (b435d7d7): published as Wiki v36 (25 topics, 33,130 bytes) and Future Updates v26 (35 plans, 10,629 bytes: meadow-camp removed), with Avi's go ("Yes, when it passes (Recommended)"). `wiki.draft.json` and `future-updates.draft.json` now equal the published documents. Kit: parent `logs/p206-release-204meadow-20261221/`.

Pending: apply at the Meadow release, on Avi's go. Staged 2026-12-21 at Task 9. Nothing here is published, and `wiki.draft.json` is NOT edited yet: the release step applies this edit to the draft, publishes it with Avi's go, and then marks this file Applied.

Order: the Meadow text is applied after part 3's (`wiki-2.0.4-part-3-pending.md`). Part 3 ships first and alone; this file stands apart from it. The release gate is not run for this staging. Meadow's full gate runs in the design worktree after Avi approves the captures and Meadow merges into claude/2.0.

## Size check (measured 21 December)

- `wiki.draft.json` today: 32,197 bytes on disk (31,083 bytes compact). Limit 40,000 bytes.
- Part 3's staged growth: +1,536 bytes compact (about 33,733 on disk, 32,619 compact).
- This edit: +145 bytes (one added sentence pair, plain ASCII).
- After part 3 and this edit: about 33,878 bytes on disk (32,764 compact). Within the limit.
- "Start in camp" body (limit 4,000 characters): 594 today, 750 after part 3, 895 after this edit.
- Remeasure after applying: `node -e "const d=JSON.parse(require('fs').readFileSync('docs/game-info/wiki.draft.json','utf8'));console.log(Buffer.byteLength(JSON.stringify(d)),Math.max(...d.entries.map(e=>e.body.length)))"`.

## Future Updates mark for release

- Remove the `meadow-camp` entry when this ships (it is kept by part 3).

## Wiki text (player words; the find must match once; the topic is the id in brackets)

- **Start in camp** (`start`). Replace:

  > Visitors can explore the camp without signing in.

  with:

  > Visitors can explore the camp without signing in. The camp has a timber fence, open paths, new Arena stands and halls, and beds with woven blankets. Every spot, shop and control works as before.

It does not touch part 3's find ("You can move the camp camera"), so both edits apply cleanly in either order; the Meadow text sits at the end of the topic, after part 3's Find my gladiator sentence, and does not contradict it.
