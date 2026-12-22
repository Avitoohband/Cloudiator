import type * as PhaserNS from 'phaser';

// The "You" mark (2.0.6 Task 16): a gold ring at the feet of the viewer's own gladiator and a gold "You" tag in place of its name.
// The camp (src/game/camp-scene.ts) and the raid view (src/game/party-painter.ts) draw it from these values, so the two cannot drift.

/** The gold of the ring and of the tag's plate. */
export const YOU_GOLD = 0xffd34d;
/** The ring's size and the width of its line (art px). */
export const YOU_RING = { width: 46, height: 22, line: 3 } as const;
/** The tag's lettering: dark on the gold plate. */
export const YOU_TAG_STYLE: PhaserNS.Types.GameObjects.Text.TextStyle = {
  fontFamily: 'monospace', fontSize: '10px', fontStyle: 'bold', color: '#2a1d05',
  backgroundColor: `#${YOU_GOLD.toString(16)}`, padding: { x: 4, y: 1 },
};
