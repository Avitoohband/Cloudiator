// Preserve the Decorate choices when the tier changes. Each choice refers to
// a style id, and the same door choice supplies both faces of the doorway.
import { WIDTH, HEIGHT, classicLayers } from './homes.mjs';
import { grounds } from './house-grounds.mjs';
import { shell, portal, canopy } from './house-exterior.mjs';
import { houseInterior } from './house-interior.mjs';
import { renderHouseIcons } from './house-icons.mjs';

// The numeric order is the palette order of the approved painters.
const houses = [
  ['classic', 'Classic Lodge'],
  ['firebird', 'Firebird Villa'],
  ['frostglass', 'Frostglass Keep'],
  ['wildthorn', 'Wildthorn Cottage'],
];
const outside = { width: 224, height: 160, order: ['style', 'door', 'roof'] };
const inside = { width: WIDTH, height: HEIGHT, order: ['style', 'door', 'rug', 'banner', 'furniture'] };

export function renderHouseSkins() {
  const frames = renderHouseIcons();
  const styles = {};

  // Keep only the painted rectangle in the atlas. The entry is its placement
  // on the full scene, independent of the style chosen for any other part.
  function add(frame, canvas) {
    const { minX, minY, maxX, maxY } = canvas.opaqueMask().bounds();
    // Classic has no rug until tier 2 and no wall banners until tier 3.
    const empty = !Number.isFinite(minX);
    const tile = empty ? canvas.crop(0, 0, 1, 1) : canvas.crop(minX, minY, maxX - minX + 1, maxY - minY + 1);
    frames.push({ name: frame, canvas: tile, anchorX: 0, anchorY: 0 });
    return { frame, x: empty ? 0 : minX, y: empty ? 0 : minY };
  }

  for (const [index, [id, name]] of houses.entries()) {
    const tiers = [null]; // The unbuilt plot stays room/0.
    styles[id] = { name, icon: index ? 'icon/' + id : null, tiers };
    const land = grounds(index);
    const door = portal(index);
    for (const tier of [1, 2, 3]) {
      const base = land.crop(0, 0, outside.width, outside.height).blit(shell(index, tier), 0, 0);
      const exterior = { style: base, door, roof: canopy(index, tier) };
      const classic = index === 0 ? classicLayers(tier) : null;
      tiers.push({
        outside: Object.fromEntries(outside.order.map(part =>
          [part, add(`outside/${id}/${tier}/${part}`, exterior[part])])),
        inside: Object.fromEntries(inside.order.map(part =>
          [part, add(`inside/${id}/${tier}/${part}`, classic ? classic[part] : houseInterior(index, part, tier))])),
      });
    }
  }
  // The designer positions the mirrored sleep pivot below the pillow point,
  // and steps the guest in from the edge. Preserve the original room anchors.
  const sleepOffset = { x: -2, y: 10 };
  const visitorOffset = { x: -10, y: 0 };
  return { frames, art: { outside, inside, sleepOffset, visitorOffset, styles } };
}
