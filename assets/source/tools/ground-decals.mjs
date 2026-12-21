// Ground decals (Meadow, 2.0.4): floor images from a map's props atlas that lie on the ground under every prop and actor,
// listed in `map.groundDecals` (the Arena forecourt first; Task 6 places them, the scene draws them from Task 7).

/**
 * Draws a map's ground decals in list order through `draw(atlasKey, frame, sx, sy)`, each anchored on the north vertex of its
 * tile: screen ((x - y) * 32, (x + y) * 16). render-map.mjs calls it after the ground tiles and before the props.
 */
export function drawGroundDecals(map, draw) {
  for (const decal of map.groundDecals ?? []) draw(map.propsAtlas, decal.frame, (decal.x - decal.y) * 32, (decal.x + decal.y) * 16);
}
