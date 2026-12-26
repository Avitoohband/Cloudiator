#!/usr/bin/env node
// Regenerates every shipped art file under public/assets from the generators in this folder.
//   node assets/source/build-assets.mjs          write files
//   node assets/source/build-assets.mjs --check  verify committed files are byte-identical
// Atlas images are named by their content (`actors/gladiators.<hash>.png`), and an image whose art changed is replaced by its
// new version (README "Atlas image names").
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packAtlas, phaserAtlasJson } from './tools/atlas.mjs';
import { decodePng, encodePng } from './tools/png.mjs';
import { PALETTE } from './tools/palette.mjs';
import { GLADIATOR_LAYERS, renderGladiator } from './generators/gladiator.mjs';
import { GEAR, GEAR_PAINTERS } from './generators/gear.mjs';
import { BOOT_PAINTERS, MARKERS, MATERIAL_PAINTERS, buildDyes, renderDyeIcons } from './generators/dyes.mjs';
import { HER_LAYERS, renderHerFrames } from './generators/her-armor.mjs';
import { HER_FILL_GEAR, herFillId, renderHerFills } from './generators/her-gear.mjs';
import { SKIN_EQUIPMENT, SKIN_EQUIPMENT_PAINTERS } from './generators/skin-equipment.mjs';
import { WEAPON_SKINS, WEAPON_SKIN_PAINTERS, renderWeaponSkinIcons } from './generators/weapon-skins.mjs';
import { FITTING_ROOM, renderFittingRoom } from './generators/fitting-room.mjs';
import { PET_COATS, renderLaterPetIcons, renderPetCoatIcons } from './generators/pet-coats.mjs';
import { CAT_RAMPS } from './generators/winged-cat.mjs';
import { COSTUME_LAYERS, SKIN_HEADS } from './generators/skins.mjs';
import { NPCS, renderNpcs } from './generators/npcs.mjs';
import { CREATURES, ENCOUNTER_CREATURES, renderCreatures } from './generators/creatures.mjs';
import { PETS, renderOwl, renderPets } from './generators/pets.mjs';
import { OWL } from './generators/owl.mjs';
import { FOX_INKS, FOX_TAIL_FILES, renderFoxTail } from './generators/fox-tail.mjs';
import { renderChristmasProps } from './generators/christmas.mjs';
import { renderHomes } from './generators/homes.mjs';
import { renderHouseSkins } from './generators/house-skins.mjs';
import { renderTileset } from './generators/tiles.mjs';
import { PROP_ANIMATIONS, arenaForecourt, arenaGatePost, arenaSegment, renderCampProps, renderExpeditionProps } from './generators/props.mjs';
import { OUTSIDE } from './generators/outside.mjs';
import { terrainTiles } from './generators/outside-kit.mjs';
import { meadowHomeEntrance, renderMeadowStructures } from './generators/meadow-structures.mjs';
import { renderMeadowFurnishings } from './generators/meadow-furnishings.mjs';
import { renderMeadowCampProps } from './generators/meadow-props.mjs';
import { CRATER_ANIMATION, renderCraterProps } from './generators/meadow-crater.mjs';
import { meadowGreenery, meadowGroundDecals, renderMeadowNature } from './generators/meadow-nature.mjs';
import { renderDockProps, renderMeadowGround } from './generators/meadow-ground.mjs';
import { WATER_INKS, waterFrames, waterScene } from './generators/meadow-water.mjs';
import { meadowForecourt, renderMeadowArena } from './generators/meadow-arena.mjs';
import { CAMP, CAMP_HOME, CAMP_LIFE_LAYOUT, arenaSegmentAnchors, buildCamp, buildExpedition, campChristmasProps, todayCampArena } from './generators/maps.mjs';
import { RAID_MAP_IDS, buildRaidMap, renderRaidProps, renderRaidTiles } from './generators/raid-maps.mjs';
import { renderRaidArt } from './generators/raid-art.mjs';
import { renderScheduleCards } from './generators/schedule-cards.mjs';
import { renderEffects, renderIcons } from './generators/effects.mjs';
import { renderMenuIcons } from './generators/menu-icons.mjs';
import { PVE_ITEMS, PVE_THEMES, artId, renderPveIcons } from './generators/pve30.mjs';
import { renderSeasonBanners, SEASON_LOOKS } from './generators/season-looks.mjs';
import { CLOSEUP, CLOSEUP_THEMES, renderCloseups } from './generators/closeups.mjs';
import { ATTACK_VARIANTS, CREATURE_ACTIONS, REQUIRED_ACTIONS, WALK_TILES_PER_SECOND } from './generators/poses.mjs';
import { ANCHOR } from './generators/rig.mjs';
import { auditFiles, contentName, isVersionOf } from './tools/content-names.mjs';
import { audioSources } from './audio.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const OUT = join(ROOT, 'public', 'assets');
const CHECK = process.argv.includes('--check');
const LICENSE = 'Project-original artwork generated from repository source (assets/source); owned by the Cloudiator project. No third-party assets.';

const files = new Map(); // relative path -> { bytes, generator, inputs }
const src = name => `assets/source/${name}`;
const COMMON = [src('build-assets.mjs'), src('tools/canvas.mjs'), src('tools/palette.mjs'), src('tools/pixel-context.mjs'), src('tools/atlas.mjs'), src('tools/png.mjs'), src('tools/random.mjs'), src('tools/content-names.mjs')];
const emitJson = (path, data, generator, inputs = []) => files.set(path, { bytes: Buffer.from(`${JSON.stringify(data)}\n`), generator, inputs });
/** The committed bytes at `path` (under public/assets) when they decode to exactly these pixels, else null. */
function samePixels(path, sheet) {
  const existing = join(OUT, path);
  if (!existsSync(existing)) return null;
  try {
    const old = readFileSync(existing);
    const decoded = decodePng(old);
    return decoded.width === sheet.width && decoded.height === sheet.height && Buffer.from(decoded.rgba).equals(Buffer.from(sheet.data)) ? old : null;
  } catch { return null; }
}
/** Content-addressed versions of atlas images that this build no longer writes; writing removes them. */
const superseded = [];
/**
 * Emits an atlas image under its content-addressed name (`actors/gladiators.<hash>.png`) and returns that name. PNG bytes
 * depend on the zlib build, so committed bytes are kept when their pixels are unchanged, and hashes and names stay stable
 * across Node versions: a committed version of the image first, then the image's old unhashed path (the build that first
 * named images by content kept their bytes this way).
 */
function emitAtlasImage(path, sheet, generator, inputs = []) {
  const folder = posix.dirname(path);
  const versions = existsSync(join(OUT, folder)) ? readdirSync(join(OUT, folder)).map(name => posix.join(folder, name)).filter(file => isVersionOf(path, file)).sort() : [];
  let bytes = null;
  for (const candidate of [...versions, path]) if ((bytes = samePixels(candidate, sheet))) break;
  bytes ??= encodePng(sheet.width, sheet.height, sheet.data);
  const image = contentName(path, bytes);
  files.set(image, { bytes, generator, inputs });
  superseded.push(...versions.filter(file => file !== image));
  return image;
}

const atlases = {};
const artwork = new Map();
const animations = {};
/**
 * Packs one atlas: its image under its content-addressed name (`path` is that name without the hash), and its frame table at
 * `path` with `.json`, which names the image. The table is bundled into the client (src/game/assets.ts), so its name is fixed.
 */
function addAtlas(key, path, frames, kind, generator, opts, inputs = []) {
  const { sheet, frames: rects } = packAtlas(frames, opts);
  const image = emitAtlasImage(path, sheet, generator, inputs);
  const json = phaserAtlasJson(posix.basename(image), sheet, rects);
  for (const f of frames) if (f.meta) json.frames[f.name].meta = f.meta;
  const data = path.replace(/\.png$/, '.json');
  emitJson(data, json, generator, inputs);
  atlases[key] = { image, data, width: sheet.width, height: sheet.height, kind };
  artwork.set(key, new Map(frames.map(f => [f.name, f.canvas])));
}
// Actor frames stand on the rig's anchor (32, 58), unless a frame carries its own (the gladiator's sleep frames, Task 11b).
const actorFrames = list => list.map(f => ({ ...f, anchorX: f.anchorX ?? ANCHOR.x, anchorY: f.anchorY ?? ANCHOR.y }));
const propFrames = list => list.map(({ name, canvas, anchorX, anchorY, ...meta }) => ({ name, canvas, anchorX, anchorY, meta }));

// ----------------------------------------------------------------- actors
// The dye pass uses the original rig and slot cuts. Keep both original actor
// pages byte-identical, and put optional cosmetics on the companion page.
const cosmetics = { ...WEAPON_SKIN_PAINTERS, ...BOOT_PAINTERS, ...SKIN_EQUIPMENT_PAINTERS };
const gladiator = renderGladiator({ ...GEAR_PAINTERS, ...cosmetics, ...MATERIAL_PAINTERS });
const selectFrames = painters => gladiator.gearFrames.filter(f => Object.hasOwn(painters, f.name.split('/')[0]));
const gearFrames = selectFrames(GEAR_PAINTERS);
const cosmeticFrames = selectFrames(cosmetics);
// Her cut (2.0.8): her 32 layers, each piece keyed by the shared layer it stands in for and her hair under a helmet by the
// hair layer it follows. Her sheet is packed after every other sheet; her pieces go through the dye pass as his do.
const herFrames = renderHerFrames();
const herMaterialFrames = renderHerFrames(MARKERS).map(f => ({ ...f, name: 'material-' + f.name }));
// Task 15: her fill under each weapon, shield and bow he draws (her-gear.mjs), so his piece over her slimmer body leaves no
// slit. Not dyed: it is outline ink only.
const herFillFrames = renderHerFills();
const her = {
  atlas: 'her',
  layers: [...HER_LAYERS.map(({ id, tint }) => (tint ? { id, tint } : { id })), ...Object.keys(HER_FILL_GEAR).map(id => ({ id: herFillId(id) }))],
  pieces: Object.fromEntries(HER_LAYERS.filter(l => ['head', 'body', 'feet'].includes(l.slot)).map(l => [l.shared, l.id])),
  helmHair: Object.fromEntries(HER_LAYERS.filter(l => l.slot === 'hair').map(l => [l.id.replace('her-helm-', ''), l.id])),
  base: { body: 'her-body', cloth: 'her-cloth' },
  skirt: 'her-skirt',
  fills: Object.fromEntries(Object.keys(HER_FILL_GEAR).map(id => [id, herFillId(id)])),
};
const dyes = buildDyes([...gearFrames, ...cosmeticFrames, ...herFrames], [...selectFrames(MATERIAL_PAINTERS), ...herMaterialFrames], her.pieces);
const RIG = [src('generators/rig.mjs'), src('generators/poses.mjs'), src('generators/outfits.mjs')];
const gearSources = ['pve30', 'gladiator', 'skins', 'gear-armor', 'gear-hands', 'gear-inks', 'plain-weapons'].map(name => src(`generators/${name}.mjs`));
const dyeSources = [...RIG, ...gearSources, src('generators/gear.mjs')];
const HER_ARMOR = src('generators/her-armor.mjs'), HER_RIG = src('generators/her-rig.mjs'), HER_GEAR = src('generators/her-gear.mjs');
emitJson(dyes.art.details, dyes.details, src('generators/dyes.mjs'), [...dyeSources, src('generators/skin-equipment.mjs'), HER_ARMOR, HER_RIG]);
addAtlas('gladiators', 'actors/gladiators.png', actorFrames(gladiator.frames), 'actor', src('generators/gladiator.mjs'), { columns: 48 },
  [...RIG, ...['skins', 'skin-heads', 'her-rig', 'plain-weapons', 'gear-hands', 'gear-inks'].map(name => src(`generators/${name}.mjs`))]);
Object.assign(animations, gladiator.animations);
const npcs = renderNpcs();
addAtlas('npcs', 'actors/npcs.png', actorFrames(npcs.frames), 'actor', src('generators/npcs.mjs'), { columns: 24 }, RIG);
Object.assign(animations, npcs.animations);
const creatures = renderCreatures();
addAtlas('creatures', 'actors/creatures.png', actorFrames(creatures.frames), 'actor', src('generators/creatures.mjs'), { columns: 24 }, [...RIG, src('generators/pve30.mjs')]);
Object.assign(animations, creatures.animations);
const pets = renderPets();
// Keep the original 12-column strip at its old coordinates. Fill the rows
// alongside it first so the combined actor texture stays below 4096 px.
const petColumns = 12, columns = 56, companionFrames = [];
let nextCosmetic = 0;
for (let i = 0; i < pets.frames.length; i += petColumns) {
  const end = nextCosmetic + columns - petColumns;
  companionFrames.push(...pets.frames.slice(i, i + petColumns), ...cosmeticFrames.slice(nextCosmetic, end));
  nextCosmetic = end;
}
companionFrames.push(...cosmeticFrames.slice(nextCosmetic));
addAtlas('pets', 'actors/pets.png', actorFrames(companionFrames), 'actor', src('generators/pets.mjs'), { columns },
  [...dyeSources, ...['pet-coats', 'skin-equipment', 'weapon-skins', 'dyes', 'winged-cat'].map(name => src(`generators/${name}.mjs`))]);
Object.assign(animations, pets.animations);
const owlPet = renderOwl();
addAtlas('owl', 'actors/owl.png', actorFrames(owlPet.frames), 'actor', src('generators/owl.mjs'), { columns: 16 },
  [...RIG, src('generators/pets.mjs'), src('generators/pet-coats.mjs')]);
Object.assign(animations, owlPet.animations);

// ----------------------------------------------------------------- camp
addAtlas('camp', 'camp/tiles.png', renderTileset('camp'), 'tiles', src('generators/tiles.mjs'), { columns: 8, padding: 2 });
// Meadow camp (2.0.4): the halls, pavilion, towers, gate, fountain and flags ported from Codex's preview (Task 3); the
// timber fence, field cots and straw dummies (Task 4; today's `dummy` stays for the training schedule card); the trees,
// bushes and ground decals (Task 4); the Meadow Arena cut from the preview's two Arena faces into `arena-meadow/<index>`
// (today's segment geometry), `arena-meadow-gate-<side>` and the `arena-forecourt` ground decal (Task 5). Task 6 places
// them all in the Meadow layout, with the island's cliffs, the gate's bridge and the trees' and cots' ground shadows.
// Today's `arena-wall/<index>` stays in the atlas for the fitting room's camp backdrop, which keeps today's look.
// 2.0.8: the seats, table, fire, torches, racks, barrel and well are the Meadow ones (meadow-props.mjs).
const MEADOW_ART = [src('generators/meadow-structures.mjs'), src('generators/meadow-kit.mjs'),
  src('generators/meadow-furnishings.mjs'), src('generators/meadow-nature.mjs'), src('generators/meadow-ground.mjs'),
  src('generators/meadow-props.mjs')];
const BOATS = src('generators/meadow-boats.mjs');
const CRATER_ART = src('generators/meadow-crater.mjs');
const ARENA_ART = src('generators/meadow-arena.mjs');
const arenaFaces = renderMeadowArena();
const campProps = [
  ...renderCampProps(),
  ...renderMeadowCampProps(),
  ...arenaSegmentAnchors().map(({ index, anchorTile }) => ({ name: `arena-wall/${index}`, ...arenaSegment(index, CAMP.arenaCentre, anchorTile) })),
  ...arenaSegmentAnchors().map(({ index, anchorTile }) => ({ name: `arena-meadow/${index}`, ...arenaSegment(index, CAMP.arenaCentre, anchorTile, arenaFaces) })),
  ...['left', 'right'].map(side => ({ name: `arena-meadow-gate-${side}`, ...arenaGatePost(side, arenaFaces, CAMP.arenaCentre) })),
  { name: 'arena-forecourt', ...arenaForecourt(arenaFaces, meadowForecourt()) },
  ...renderMeadowStructures(),
  ...renderMeadowFurnishings(),
  ...renderMeadowNature(),
  ...renderDockProps(),
  ...renderCraterProps(),
];
const meta = list => Object.fromEntries(list.map(({ name, canvas, anchorX, anchorY, ...m }) => [name, m]));
// The camp NPCs' posts (src/game/npcs.ts NPC_ROUTINES, every `{ x, y, at }` step): no tree or bush stands on one or hides it.
const NPC_SOURCE = 'src/game/npcs.ts';
const npcPosts = [...readFileSync(join(ROOT, NPC_SOURCE), 'utf8').matchAll(/\{ x: (\d+), y: (\d+), at: /g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
const camp = buildCamp(meta(campProps), {
  art: Object.fromEntries(campProps.map(f => [f.name, f])), greenery: meadowGreenery(), groundDecals: meadowGroundDecals(), npcPosts,
});
// A tree, cypress or bush the layout leaves out (no free tile near its preview point) ships no frame (final review, dead frames).
const placedGreenery = new Set(camp.props.map(p => p.frame));
// 2.0.7 Task 13: each tree the fox hides behind is a placed broad tree of the camp (a moved tree stops the build, not the camp).
for (const id of CAMP_LIFE_LAYOUT.foxTrees) {
  if (!camp.props.some(p => p.id === id && p.frame.startsWith('meadow-tree/'))) throw new Error(`fox tree ${id} is not a broad tree of the camp`);
}
for (let i = campProps.length - 1; i >= 0; i -= 1) {
  if (/^meadow-(tree|cypress|bush)\//.test(campProps[i].name) && !placedGreenery.has(campProps[i].name)) campProps.splice(i, 1);
}
// The ground decals this module draws: the island's cliffs, the gate's bridge, and a shadow for each placed tree's kind and size.
campProps.push(...renderMeadowGround(camp.props.map(p => p.frame).filter(f => /^meadow-(tree|cypress)\//.test(f))));
// The secret fox's tail (2.0.7), appended last so no earlier frame changes.
campProps.push(...renderFoxTail());
addAtlas('camp-props', 'camp/props.png', propFrames(campProps), 'props', src('generators/props.mjs'), { padding: 2, maxWidth: 2048 },
  [...MEADOW_ART, BOATS, ARENA_ART, CRATER_ART, src('generators/fox-tail.mjs'), ...FOX_TAIL_FILES]);
emitJson('camp/map.json', camp, src('generators/maps.mjs'),
  [src('generators/props.mjs'), src('generators/tiles.mjs'), src('generators/creatures.mjs'), src('tools/depth.mjs'), ...MEADOW_ART, BOATS, ARENA_ART, CRATER_ART, NPC_SOURCE]);
const WATER = src('generators/meadow-water.mjs');
const campWater = { atlas: 'camp-water', scene: 'camp/water-scene.json' };
addAtlas(campWater.atlas, 'camp/water.png', waterFrames(), 'environment', WATER, { maxWidth: 1024, padding: 2 },
  [src('generators/meadow-kit.mjs'), BOATS]);
emitJson(campWater.scene, waterScene(camp), WATER, [src('generators/maps.mjs'), src('generators/meadow-ground.mjs')]);
const christmas = renderChristmasProps();
addAtlas('camp-christmas', 'camp/christmas.png', propFrames(christmas), 'props', src('generators/christmas.mjs'), { padding: 2, maxWidth: 256 },
  [src('generators/props.mjs'), ...MEADOW_ART]);

// ----------------------------------------------------------------- expeditions
const expeditionMaps = {};
const expeditionIds = ['woodland', 'outpost', 'mountain', ...Object.keys(PVE_THEMES)];
for (const id of expeditionIds) {
  const pve30 = Boolean(PVE_THEMES[id]);
  const outside = OUTSIDE[id];
  const props = renderExpeditionProps(id);
  const inputs = [src('generators/tiles.mjs'), src('generators/outside.mjs'), src('generators/outside-kit.mjs'),
    src(`generators/${id}.mjs`), src('generators/maps.mjs'), src('generators/meadow-kit.mjs'), src('tools/pixel-context.mjs'),
    ...(['woodland', 'outpost'].includes(id) ? [src('generators/meadow-nature.mjs')] : []),
    ...(pve30 ? [src('generators/pve30.mjs'), src('generators/pve30-maps.mjs')] : []),
    ...(PVE_THEMES[id]?.rooms.length === 4 ? [src('generators/dungeon-kit.mjs')] : [])];
  expeditionMaps[id] = buildExpedition(id, meta(props));
  const terrain = terrainTiles(expeditionMaps[id], outside.surfaces);
  addAtlas(id, `expeditions/${id}.png`, [...terrain, ...propFrames(props)], 'environment', src('generators/props.mjs'), { padding: 2, maxWidth: 1024 }, inputs);
  emitJson(`expeditions/${id}-map.json`, expeditionMaps[id], src('generators/maps.mjs'),
    [...inputs, src('generators/props.mjs'), src('generators/creatures.mjs')]);
}
// The camp's own animations, and the crater's (its timings are with its drawing).
for (const [id, def] of Object.entries({ ...PROP_ANIMATIONS, 'crater-closed': CRATER_ANIMATION })) {
  for (const key of ['camp-props', ...expeditionIds]) {
    if (id !== 'campfire' && key !== 'camp-props') continue;
    animations[`prop-${key}-${id}`] = { atlas: key, frames: def.frames, durationsMs: def.durationsMs, loop: true };
  }
}

// ----------------------------------------------------------------- raid maps
const RAID_MAP_SOURCE = src('generators/raid-maps.mjs');
const RAID_ART_SOURCE = src('generators/raid-art.mjs');
for (const id of RAID_MAP_IDS) {
  const props = renderRaidProps(id);
  const map = buildRaidMap(id, meta(props));
  const inputs = [id, 'maps', 'tiles', 'outside-kit', 'meadow-kit', 'raid-art'].map(name => src(`generators/${name}.mjs`));
  addAtlas(id, `raids/${id}.png`, [...renderRaidTiles(id, map), ...propFrames(props)], 'environment',
    RAID_MAP_SOURCE, { padding: 2, maxWidth: 1024 }, inputs);
  emitJson(`raids/${id}-map.json`, map, RAID_MAP_SOURCE, inputs);
}
const { frames: raidArtFrames, animations: raidAnimations, ...raidArt } = renderRaidArt();
addAtlas(raidArt.atlas, 'raids/actors.png', raidArtFrames, 'raid', RAID_ART_SOURCE, { padding: 2 },
  [...RIG, ...['raid-foes', 'aerie-guards', 'ironwake-guards', 'ironwake-keeper', 'raid-cards'].map(name => src(`generators/${name}.mjs`))]);
Object.assign(animations, raidAnimations);

// ----------------------------------------------------------------- effects and icons
const effects = renderEffects();
addAtlas('effects', 'effects/combat.png', effects.frames, 'effects', src('generators/effects.mjs'), { columns: 8 });
Object.assign(animations, effects.animations);
const icons = renderIcons();
const moreIcons = [...renderPveIcons(), ...renderWeaponSkinIcons(), ...renderDyeIcons(), ...renderPetCoatIcons()];
// The later pets' coat icons and their own icons (the cats, 17 Dec; the owl, 22 Dec) go after the menu icons, so no earlier icon moves.
const laterPetIcons = renderLaterPetIcons({ 'winged-cat': CAT_RAMPS.Original, 'tabby-cat': CAT_RAMPS.Original, owl: OWL.Tawny });
// Keep the original twelve 16px columns when the 18px rail cells switch packing to shelves.
const menus = renderMenuIcons();
addAtlas('icons', 'ui/icons.png', [...icons.frames, ...moreIcons, ...menus.frames, ...laterPetIcons], 'icons', src('generators/effects.mjs'), { maxWidth: 12 * 16 },
  [...dyeSources, ...['pve-icons', 'season-looks', 'weapon-skins', 'dyes', 'pet-coats', 'menu-icons', 'winged-cat', 'owl'].map(name => src(`generators/${name}.mjs`))]);
// A second page for equipped looks keeps both textures below 4096 px. Banners retain their cells.
addAtlas(GEAR.atlas, 'ui/looks.png', [...renderSeasonBanners(), ...actorFrames(gearFrames)],
  'looks', src('generators/gear.mjs'), { maxWidth: 55 * 64 }, [...RIG, src('generators/season-looks.mjs'), ...gearSources]);

// ----------------------------------------------------------------- close-up battle backdrops
addAtlas('closeups', 'battle/closeups.png', [...renderCloseups(), ...renderFittingRoom(todayCampArena(meta(campProps)), campProps)],
  'backdrop', src('generators/closeups.mjs'), { maxWidth: CLOSEUP.width },
  ['pve30', 'fitting-room', 'maps', 'props', 'tiles'].map(name => src(`generators/${name}.mjs`)));

// Compose from this build's source frames, even on a clean checkout with no prior PNGs.
const cardInputs = new Set([src('tools/schedule-scene.mjs'), src('generators/card-scenery.mjs'), src('generators/pve30-props.mjs'),
  src('generators/raid-card-scenery.mjs'),
  'supabase/functions/_shared/domain/catalog-v1.ts', 'supabase/functions/_shared/domain/catalog-v2.ts']);
const { frames: cardFrames, ...scheduleCards } = renderScheduleCards((key, name) => {
  const canvas = artwork.get(key)?.get(name);
  if (!canvas) throw new Error(`Missing Schedule source frame ${key}:${name}`);
  const { generator, inputs } = files.get(atlases[key].image);
  cardInputs.add(generator);
  for (const input of inputs) cardInputs.add(input);
  return canvas;
}, raidArt);
addAtlas(scheduleCards.atlas, 'ui/schedule-cards.png', cardFrames, 'backdrop',
  src('generators/schedule-cards.mjs'), { maxWidth: 922, padding: 2 }, [...cardInputs]);

// ----------------------------------------------------------------- homes
const HOME_SOURCE = src('generators/homes.mjs');
const homes = renderHomes();
// The Meadow camp's house (2.0.4): the training hall's barracks under the name `home-entrance`, at the mockup's tile.
const entrance = meadowHomeEntrance();
addAtlas('camp-homes', 'camp/homes.png', propFrames([entrance]), 'props', src('generators/meadow-structures.mjs'), { columns: 1 },
  [src('generators/meadow-kit.mjs'), src('generators/maps.mjs')]);
const homeEntrance = { atlas: 'camp-homes', prop: {
  id: `home-entrance@${CAMP_HOME.x},${CAMP_HOME.y}`, frame: entrance.name, x: CAMP_HOME.x, y: CAMP_HOME.y, w: entrance.footprint.w, d: entrance.footprint.d,
  sortY: entrance.sortY, layer: entrance.layer, occludes: entrance.occludes, walkable: entrance.walkable, interact: 'home',
} };
const houseSkins = renderHouseSkins();
const houseSources = ['skins', 'grounds', 'exterior', 'interior', 'icons'].map(name => src(`generators/house-${name}.mjs`));
const roomFrames = [...homes.frames, ...houseSkins.frames].sort((a, b) => b.canvas.height - a.canvas.height);
addAtlas(homes.art.atlas, 'homes/room.png', roomFrames, 'backdrop', HOME_SOURCE, { padding: 2, maxWidth: 1536 },
  [src('generators/props.mjs'), RAID_ART_SOURCE, ...houseSources]);

// ----------------------------------------------------------------- her sheet (2.0.8)
// Her 32 layers and her 38 gear fills x 71 frames on a 48-column grid, untrimmed, loaded only when a woman in armor is drawn.
// A frame that repeats another's pixels (a blank one, a still pose) shares its cell, so the sheet stays under 3072 x 3072.
addAtlas(her.atlas, 'actors/her.png', actorFrames([...herFrames, ...herFillFrames]), 'actor', HER_ARMOR, { columns: 48, padding: 0, dedupe: true },
  [...dyeSources, HER_RIG, HER_GEAR, src('generators/weapon-skins.mjs')]);

// ----------------------------------------------------------------- manifest
const actionMap = (prefix, actions, ne) => Object.fromEntries(actions.map(a => [a, {
  se: `${prefix}/${a}/se`, ...(ne.includes(a) ? { ne: `${prefix}/${a}/ne` } : {}),
}]));
const HAND_WRITTEN = ['gallery.html'];
const audio = {};
const audioProvenance = Object.entries(audioSources).map(([id, { sha256, ...source }]) => {
  const file = `audio/${id}.${sha256.slice(0, 10)}.mp3`;
  const bytes = readFileSync(join(OUT, file));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error(`${file} does not match the approved audio hash in assets/source/audio.mjs`);
  }
  audio[id] = file;
  return {
    file, sha256, bytes: bytes.length, ...source, generator: src('audio.mjs'),
    inputs: [], command: 'FFmpeg, see assets/source/README.md',
  };
});
const provenance = [
  ...[...files.entries()].map(([file, { bytes, generator, inputs }]) => ({
    file, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
    source: 'generated', generator, inputs: [...new Set([...inputs, ...COMMON])].sort(), command: 'node assets/source/build-assets.mjs', license: LICENSE,
  })),
  ...HAND_WRITTEN.map(file => {
    const bytes = readFileSync(join(OUT, file));
    return { file, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, source: 'hand-written inspection tool', generator: 'assets/source/README.md', inputs: [], command: 'none (edit directly)', license: LICENSE };
  }),
  ...audioProvenance,
].sort((a, b) => a.file.localeCompare(b.file));

const manifest = {
  version: 1,
  generatedBy: 'assets/source/build-assets.mjs',
  artDirection: 'Colorful fantasy pixel art, angled isometric world (approved reference A); hard-edged single palette; nearest-neighbour scaling.',
  pixelScale: { tileWidth: 64, tileHeight: 32, actorWidth: 64, actorHeight: 64 },
  projection: { tileWidth: 64, tileHeight: 32, rule: 'tile (x, y) north vertex at screen ((x - y) * 32, (x + y) * 16); actors stand at tile centres (x + 0.5, y + 0.5)' },
  palette: { ...PALETTE, ...WATER_INKS, ...FOX_INKS },
  actions: REQUIRED_ACTIONS,
  directions: { se: { source: 'se', flipX: false }, sw: { source: 'se', flipX: true }, ne: { source: 'ne', flipX: false }, nw: { source: 'ne', flipX: true } },
  atlases,
  animations,
  actors: {
    gladiator: {
      atlas: 'gladiators',
      anchor: { x: ANCHOR.x, y: ANCHOR.y },
      layers: GLADIATOR_LAYERS,
      gear: GEAR,
      weaponSkins: { atlas: 'pets', items: WEAPON_SKINS },
      skinEquipment: SKIN_EQUIPMENT,
      dyes: dyes.art,
      skinLayers: COSTUME_LAYERS,
      skinHeads: SKIN_HEADS,
      her,
      animations: actionMap('gladiator', [...REQUIRED_ACTIONS, ...Object.values(ATTACK_VARIANTS)], ['idle', 'walk']),
      attackVariants: ATTACK_VARIANTS,
      walk: { tilesPerSecond: WALK_TILES_PER_SECOND },
      notes: 'Draw layers in listed order with identical frame suffixes (layerId/action/dir/index). Draw one body (body or body-female) and at most one hair layer (hair is short; hair-long, hair-ponytail; none when bald). Multiply-tint layers by their tint key (skin, cloth, hair) per player. Normal looks draw clothes and accent; two-handed weapons hide offhand-shield; head gear hides hair; head-helmet-crest requires head-helmet. A skin replaces clothes, accent and equipment by default. Use skinEquipment for optional weapon and shield layers. A matching weaponSkins item keeps its own palette. Use dyes only on the named regular layers. A skin named in skinHeads also draws its head piece layer (one layer for both bodies) after the hair layers; a head piece with hidesHair draws in place of the hair, and asleep the head piece comes off and the hair shows. Both looks draw held for carried props and the sleeper\'s eye cover. Frames stand on anchor, except sleep frames, which carry their own anchor at the bed\'s head tile centre; place each frame by its own pivot.',
    },
    npcs: NPCS.map(n => ({ id: n.id, name: n.name, role: n.role, atlas: 'npcs', animations: actionMap(`npc-${n.id}`, ['idle', 'walk', 'talk', 'tend'], ['idle', 'walk']) })),
    creatures: CREATURES.map(c => ({ id: c.id, name: c.name, expedition: c.expedition, atlas: 'creatures', animations: actionMap(`creature-${c.id}`, CREATURE_ACTIONS, []) })),
    encounterCreatures: { ...ENCOUNTER_CREATURES,
      ...Object.fromEntries(Object.keys(PVE_THEMES).map(id => [id, expeditionMaps[id].expedition.encounters.map(encounter => encounter.creature)])) },
    deepCreatures: Object.fromEntries([15, 20, 25, 30].map((depth, i) => [
      depth, (i ? PVE_THEMES.deep.alternateRooms.slice((i - 1) * 4, i * 4) : PVE_THEMES.deep.rooms).map(artId),
    ])),
  },
  pets: PETS.map(p => ({
    id: p.id, name: p.name, atlas: p.atlas ?? 'pets', anchor: { x: ANCHOR.x, y: ANCHOR.y },
    coats: PET_COATS[p.id],
    animations: actionMap(`pet-${p.id}`, ['idle', 'walk', 'sit'], ['idle', 'walk', 'sit']),
    walk: { tilesPerSecond: WALK_TILES_PER_SECOND },
  })),
  campWater,
  campSeasonal: {
    christmas: { atlas: 'camp-christmas', props: campChristmasProps(camp, meta(christmas)) },
  },
  homes: { ...homes.art, entrance: homeEntrance, skins: houseSkins.art },
  raidArt,
  scheduleCards,
  // 2.0.7: the camp's own cat, dog, rabbit and bird left (Avi: "the only pets are those players owns"); the evening crowd stays.
  campLife: CAMP_LIFE_LAYOUT,
  /** Catalog template id (prefix of a catalog variant id such as 'sword:1:common') to gladiator layer id; null = not drawn. */
  equipmentLayers: {
    sword: 'weapon-sword', axe: 'weapon-axe', spear: 'weapon-spear', bow: 'weapon-bow', 'round-shield': 'offhand-shield',
    'leather-hood': 'head-hood', 'iron-helmet': 'head-helmet', 'light-armor': 'armor-light', 'heavy-armor': 'armor-heavy',
    'light-boots': null, 'heavy-boots': null,
    ...Object.fromEntries(PVE_ITEMS.map(item => [item.id, item.layer])),
  },
  depthRule: 'actors: depth = screen y of the feet. floor props: under all actors. foreground props: over all actors. props with explicit slices (arena wall segments): each slice draws its column range at anchor screen y + slice.depthOffset. other object props one tile wide: depth = anchor screen y + sortY - 0.5. wider object props: drawn as 32px vertical slices, each at the screen y of the footprint front edge under the slice centre - 0.5. The 0.5 bias means actors win ties. Implemented by drawSlices in src/game/depth.ts.',
  effects: effects.effects,
  /** Side-on close-up fight view (reference panel A): a backdrop drawn at an integer scale behind two fighters. */
  closeups: {
    atlas: 'closeups', width: CLOSEUP.width, height: CLOSEUP.height, scale: CLOSEUP.scale, groundY: CLOSEUP.groundY, fighterX: CLOSEUP.fighterX,
    backdrops: Object.fromEntries(CLOSEUP_THEMES.map(theme => [theme, theme])),
    notes: 'Fighters stand on floor row groundY at fighterX (left faces se, right faces sw). Draw the backdrop, fighters and effects at the same integer scale so art pixels share one grid. Backdrops: an encounter uses the expedition of its creature, a tournament bout uses tournament, and every other bout uses arena; all share the floor row and the stand positions.',
  },
  icons: { ...icons.icons, ...Object.fromEntries([...moreIcons, ...laterPetIcons].map(frame => [frame.name, frame.name])) },
  menus: menus.art,
  fittingRoom: FITTING_ROOM,
  looks: SEASON_LOOKS,
  audio,
  maps: [
    { id: 'camp', data: 'camp/map.json', tilesAtlas: 'camp', propsAtlas: 'camp-props' },
    ...expeditionIds.map(id => ({ id, data: `expeditions/${id}-map.json`, tilesAtlas: id, propsAtlas: id })),
    ...RAID_MAP_IDS.map(id => ({ id, data: `raids/${id}-map.json`, tilesAtlas: id, propsAtlas: id })),
  ],
  provenance,
};

const sourceProvenance = {
  description: 'The asset build generates the artwork and records provenance for the shipped artwork, inspection gallery and approved audio. Use --check to verify generated files and the pinned hashes of the encoded audio.',
  approval: 'Avi approved code-generated original pixel art for Task 11 on 2026-10-12 (instead of image-generation or licensed packs).',
  license: 'See each file for its license.',
  references: ['docs/superpowers/specs/references/art-style-comparison.png (panel A)', 'docs/superpowers/specs/references/world-perspective-comparison.png (panel A)'],
  files: provenance,
};

const outputs = new Map([...files.entries()].map(([p, f]) => [join(OUT, p), f.bytes]));
outputs.set(join(OUT, 'manifest.json'), Buffer.from(`${JSON.stringify(manifest, null, 1)}\n`));
outputs.set(join(HERE, 'provenance.json'), Buffer.from(`${JSON.stringify(sourceProvenance, null, 2)}\n`));

function listFiles(dir) {
  return readdirSync(dir).flatMap(name => { const p = join(dir, name); return statSync(p).isDirectory() ? listFiles(p) : [p]; });
}
/** Repository-relative paths with forward slashes: the audit's one key space. */
const repo = path => relative(ROOT, path).split(sep).join('/');
const assetFile = file => repo(join(OUT, file));
const audit = () => auditFiles({
  outputs: new Map([...outputs].map(([path, bytes]) => [repo(path), bytes])),
  present: listFiles(OUT).map(repo),
  allowed: [...HAND_WRITTEN, ...Object.values(audio), '.gitattributes'].map(assetFile),
  read: file => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file)) : null),
});
const explain = ({ file, problem }) => ({
  missing: file, stale: file, orphan: `${file} (orphan: not produced by the generators)`,
})[problem];
if (CHECK) {
  const problems = audit();
  if (problems.length) {
    console.error(`Generated assets are stale or missing:\n  ${problems.map(explain).join('\n  ')}\nRun: node assets/source/build-assets.mjs`);
    process.exit(1);
  }
  console.log(`assets up to date (${outputs.size} files)`);
} else {
  for (const [path, bytes] of outputs) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); }
  // An atlas image whose art changed leaves its previous content-addressed version behind, which is not shipped again.
  for (const file of superseded) { rmSync(join(OUT, file)); console.log(`removed superseded ${file}`); }
  console.log(`wrote ${outputs.size} files`);
}
