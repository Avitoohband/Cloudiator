// What draws a unit of a party scene: its layered sprite in its own look (gear, skin, dyes, eyes, body), a raid foe or boss from the raid
// art, its name and health bar and its hit effects. Moved out of dungeon-scene.ts (2.0.6 Task 20) so the raid view draws the same way;
// the dungeon's pictures do not change. The painter holds no game logic: a scene hands it the units of the picture and it draws them.
import type * as PhaserNS from 'phaser';
import type { PartyRole } from '@contracts/events';
import type { PublicActor } from '@contracts/reads';
import type { DyeId } from '@domain/dyes';
import type { ActionId, AssetManifest, Direction, EffectId } from './assets';
import { atlasLayer, equippedWeapon, eyeShownLayers, layersFor, lookFor, tintFor, type Cut } from './actors';
import { frameIndex, NPC_CLOTH } from './battle-stage';
import { activeExtras, dyeWait, NO_EXTRAS, nextDyeEndMs } from './dye-looks';
import { dyeDetailsNow, keepDyeDetails, type DyeDetails } from './dye-swap';
import { drawnLayer, dyedTextureKey, releaseTextures } from './dye-textures';
import { clearOfLabel, type LabelBox } from './expedition-creatures';
import { layerAtlas } from './gear-looks';
import type { Point } from './iso';
import { drawsDye, dyesDrawn, loadLookArt, lookArtReady, lookAtlasKeys, type DrawnLook } from './look-art';
import { NAME_LABEL_DEPTH, NAME_LABEL_STYLE } from './map-layer';
import { replayLookOf, type LookMap, type ReplayLook } from './replay-looks';
import { serverNowMs } from './server-clock';
import { YOU_GOLD, YOU_RING, YOU_TAG_STYLE } from './you-mark';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;

/** What a scene must know to draw someone: who they are and how they look. */
export type PaintLook = { id: string; gladiatorId: string | null; role: PartyRole; silhouettes: readonly string[] } & ReplayLook;
/**
 * One unit of a picture. A dungeon creature is `creature`; a raid's foe is `foe` (a key of `raidArt.foes`) and its boss `pose` (one frame
 * of the raid art atlas). `own` is the viewer's own gladiator: the gold ring and "You" in place of its name.
 */
export type PaintUnit = PaintLook & {
  name: string; feet: Point; facing: Direction; scale: number; tint: number | null; creature: string | null;
  action: ActionId; animationMs: number; alpha: number; hp: number | null; max: number | null;
  foe?: string | null; pose?: string | null; own?: boolean;
  /** A foe drawn in a plain look (its art is missing): its bar is the foes' red. */
  hostile?: boolean;
};
export type PaintImpact = { target: string; effect: EffectId; elapsedMs: number; sweep: boolean };
export type PainterOptions = {
  /** Where the health bar goes: under the feet (the dungeon) or over the head under the name (the raid). */
  bar: 'feet' | 'head';
  /** Whether an ordinary creature's name shows (the dungeon hides it, since a group shares the space with fight effects). */
  creatureNames: boolean;
};

/** The loader key of the dye details (2.0.4). */
export const DYE_DETAILS = 'dye-details';
/** The tint of a major's sweep and of a major itself in the dungeon. */
export const MAJOR_TINT = 0xe69e90;
/** The head bar under a name tag (raid view): its width, the gap below the text and what it adds under the tag's bottom edge. */
const HEAD_BAR_WIDTH = 38, HEAD_BAR_GAP = 3, HEAD_BAR_DROP = HEAD_BAR_GAP + 4;

/** A party member's look: the replay's fixed snapshot when it has one, else the public actor's (2.0.4: its worn extras too; a bot wears none). */
export function partyLook(actor: PublicActor | undefined, gladiatorId: string | null, snapshot?: LookMap): ReplayLook {
  if (snapshot) return replayLookOf(gladiatorId ? snapshot.get(gladiatorId) : null);
  const bot = actor?.botTeam === 'ludus-nimbus';
  return { appearance: actor?.appearance ?? null, skin: bot ? null : actor?.looks?.skin ?? null, ...(!bot && actor?.looks ? { extras: actor.looks } : {}) };
}

/**
 * How a unit is drawn at `nowMs`: a hireling in the neutral NPC grey; a gladiator with its skin and (2.0.4) its worn extras
 * (weapon skin, eyes, the dyes still running); a bot in its plain look. 2.0.8 `cut`: her cut (her layers from her sheet), or the
 * shared one while her sheet is not in.
 */
export function partyUnitLook(unit: Pick<PaintLook, 'id' | 'role' | 'gladiatorId' | 'appearance' | 'skin' | 'extras' | 'silhouettes'>, manifest: AssetManifest,
  nowMs: number, cut: Cut = 'her'): DrawnLook & { dyes: Readonly<Record<string, DyeId>> } {
  if (unit.role === 'hireling') {
    const layers = layersFor(unit.silhouettes);
    return { layers, sleepLayers: layers, tint: { ...tintFor(unit.id), cloth: NPC_CLOTH }, dyes: {} };
  }
  const gladiator = unit.role === 'gladiator';
  const look = lookFor(unit.appearance, unit.gladiatorId ?? unit.id, unit.silhouettes, gladiator ? unit.skin : null, manifest,
    gladiator ? activeExtras(unit.extras, nowMs) : NO_EXTRAS, cut);
  return { layers: look.layers, sleepLayers: look.layers, tint: look.tint, dyes: look.dyes };
}

/** The actor atlases a picture's units draw from (2.0.4: the pets atlas only when someone wears a weapon skin, eyes or dye boots), and whether the dye details are needed. */
export function partyArt(units: readonly (PaintUnit)[], manifest: AssetManifest, nowMs: number): { atlases: string[]; dyes: boolean } {
  const looks = units.filter(unit => !unit.creature && !unit.foe && !unit.pose).map(unit => partyUnitLook(unit, manifest, nowMs));
  return { atlases: lookAtlasKeys(manifest, looks), dyes: looks.some(drawsDye) };
}

/** The art a creature-like unit is drawn from: a dungeon creature's, or a raid foe's (the raid art atlas). */
type FoeArt = { atlas: string; animations: Record<string, { se?: string; ne?: string } | undefined> };
function foeArtOf(manifest: AssetManifest, unit: Pick<PaintUnit, 'creature' | 'foe'>): FoeArt | null {
  if (unit.creature) {
    const creature = manifest.actors.creatures.find(value => value.id === unit.creature);
    return creature ? { atlas: creature.atlas, animations: creature.animations as FoeArt['animations'] } : null;
  }
  const foe = unit.foe ? manifest.raidArt.foes[unit.foe] : null;
  return foe?.animations ? { atlas: manifest.raidArt.atlas, animations: foe.animations } : null;
}

/** A drawn unit; `eyes` caches, per body frame, the layers an eyes look shows (null without eyes). */
type Painted = { container: PhaserNS.GameObjects.Container; layers: { id: string; prefix: string; sprite: Sprite }[];
  label: PhaserNS.GameObjects.Text; bar: PhaserNS.GameObjects.Graphics; key: string; eyes: Map<string, ReadonlySet<string>> | null;
  ring: PhaserNS.GameObjects.Ellipse | null; fill: number | null };

export type PartyPainter = {
  /** Draws the units (and drops the ones no longer in the picture), then the hit effects on them. */
  paint(units: readonly PaintUnit[], impacts: readonly PaintImpact[], reduced: boolean): void;
  /** Whether a dye ended (or the hourly check is due) since the last paint: the picture is to be painted again with the looks of now. */
  relookDue(): boolean;
  /** The dye details once loaded. */
  details(): DyeDetails | null;
  /** Queues the dye details for the scene's preload when a picture draws a dye and they are not known yet. */
  preloadDetails(load: PhaserNS.Loader.LoaderPlugin, wanted: boolean): void;
  /** Whether a loader file is the dye details (their failure is not fatal). */
  isDetailsFile(file: PhaserNS.Loader.File): boolean;
  /** Takes the dye details the scene loaded (call from create()). */
  adoptDetails(): void;
  /** The names (or "You") and health bars drawn now: what the raid's damage numbers must clear, and a scene's test hook. */
  labels(): { id: string; text: string; own: boolean; ring: boolean; fill: number | null; visible: boolean;
    /** The tag's box in screen px: the name and, in the raid view, the health bar under it. */
    box: { left: number; top: number; right: number; bottom: number } }[];
};

/**
 * Draws the units a scene hands it into `scene`. `repaint` is called when art that arrived at runtime (the pets atlas, the dye details) can
 * change a look: the scene paints its current picture again.
 */
export function createPartyPainter(P: Phaser, scene: PhaserNS.Scene, deps: {
  manifest: AssetManifest; atlasData: Record<string, unknown>; assetBase: string; options: PainterOptions; repaint(): void;
}): PartyPainter {
  const { manifest, options } = deps;
  const gladiator = manifest.actors.gladiator;
  const sprites = new Map<string, Painted>(), effects: Sprite[] = [];
  /** 2.0.4: the dye details once loaded; when the drawn looks next change by a dye's end (at least hourly); art loading at runtime. */
  let details: DyeDetails | null = dyeDetailsNow(deps.assetBase), relookAt = Infinity, loadingArt = false, artFailed = false;

  /** Drops a unit's sprites; a dyed texture nobody else draws goes with them. */
  const destroyView = (view: Painted) => {
    const textures = view.layers.map(item => item.sprite.texture.key);
    view.container.destroy(); view.label.destroy(); view.bar.destroy(); view.ring?.destroy();
    releaseTextures(scene, textures);
  };

  /**
   * A look whose art is not here yet is drawn in its plain look until its atlases (the pets atlas) load, and undyed until the dye
   * details load; then the picture is painted again. Art that failed to load is not asked for again. 2.0.8: a woman in armor whose
   * plain look still needs her sheet is drawn in the shared cut until it is in (and for good if it failed, ruling R5).
   */
  function lookNow(unit: PaintUnit, nowMs: number): DrawnLook & { dyes: Readonly<Record<string, DyeId>> } {
    const look = partyUnitLook(unit, manifest, nowMs);
    if (!lookArtReady(scene, manifest, look, details) && !loadingArt && !artFailed) {
      loadingArt = true;
      void loadLookArt(scene, manifest, deps.atlasData, deps.assetBase, look).then(loaded => { details ??= loaded; }, () => { artFailed = true; })
        .then(() => { loadingArt = false; deps.repaint(); });
    }
    if (lookArtReady(scene, manifest, { ...look, dyes: {} }, details)) return look;
    const plain = partyUnitLook({ ...unit, extras: undefined }, manifest, nowMs);
    return lookArtReady(scene, manifest, { ...plain, dyes: {} }, details) ? plain : partyUnitLook({ ...unit, extras: undefined }, manifest, nowMs, 'shared');
  }

  function drawUnit(unit: PaintUnit, labels: LabelBox[], reduced: boolean, nowMs: number) {
    const foeArt = foeArtOf(manifest, unit);
    const still = !!unit.pose;
    const creature = !!foeArt || still;
    const look = creature ? null : lookNow(unit, nowMs);
    const dyes = look ? dyesDrawn(look, details) : {};
    const layers = look ? look.layers : [''], atlasOf = (id: string) => foeArt?.atlas ?? (still ? manifest.raidArt.atlas : layerAtlas(id, manifest));
    const textureOf = (id: string) => creature ? atlasOf(id) : Object.hasOwn(dyes, atlasLayer(id)) ? dyedTextureKey(atlasLayer(id), dyes[atlasLayer(id)]) : atlasOf(id);
    const weapon = equippedWeapon(unit.silhouettes);
    const variant = unit.action === 'attack' && weapon ? gladiator.attackVariants[weapon] : undefined;
    const back = unit.facing === 'ne' || unit.facing === 'nw';
    let frame: string;
    if (still) frame = unit.pose!;
    else {
      const creatureAction = foeArt?.animations[unit.action];
      const directions = foeArt ? creatureAction ?? foeArt.animations.idle! : gladiator.animations[variant || unit.action];
      const animation = manifest.animations[back && directions.ne ? directions.ne : directions.se!];
      const milliseconds = reduced ? (unit.action === 'defeat' ? Number.MAX_SAFE_INTEGER : 0) : unit.animationMs;
      frame = animation.frames[frameIndex(animation, milliseconds)];
    }
    const lookKey = [...layers.map(textureOf), ...layers, look?.tint.skin, look?.tint.cloth, look?.tint.hair, unit.tint, unit.own ? 'own' : ''].join('|');
    let view = sprites.get(unit.id);
    if (view?.key !== lookKey) {
      const old = view;
      const art = layers.map(id => {
        const prefix = atlasLayer(id);
        const drawn = creature ? { texture: atlasOf(id), tint: null } : drawnLayer(scene, manifest, id, dyes, details);
        const sprite = scene.add.sprite(0, 0, drawn.texture, creature ? frame : frame.replace(/^body\//, `${prefix}/`));
        const tintKey = look ? drawn.tint : null;
        if (unit.tint !== null) sprite.setTint(unit.tint);
        else if (tintKey && look) sprite.setTint(look.tint[tintKey]);
        return { id, prefix, sprite };
      });
      if (old) destroyView(old);
      view = { key: lookKey, layers: art, container: scene.add.container(0, 0, art.map(item => item.sprite)),
        label: scene.add.text(0, 0, '', unit.own ? YOU_TAG_STYLE : NAME_LABEL_STYLE).setOrigin(0.5, 1).setDepth(NAME_LABEL_DEPTH).setResolution(2),
        bar: scene.add.graphics().setDepth(NAME_LABEL_DEPTH + 1), eyes: layers.some(id => atlasLayer(id) !== id) ? new Map() : null,
        ring: unit.own ? scene.add.ellipse(0, 0, YOU_RING.width, YOU_RING.height).setStrokeStyle(YOU_RING.line, YOU_GOLD) : null, fill: null };
      sprites.set(unit.id, view);
    }
    for (const { prefix, sprite } of view.layers) {
      const name = creature ? frame : frame.replace(/^body\//, `${prefix}/`);
      if (sprite.frame.name !== name) sprite.setFrame(name);
    }
    // An eyes look shows its weapon and shield behind or in front as the pose turns (cached per look and frame).
    if (view.eyes) {
      const suffix = frame.replace(/^body\//, '');
      let shown = view.eyes.get(suffix);
      if (!shown) view.eyes.set(suffix, shown = eyeShownLayers(layers, suffix));
      for (const { id, sprite } of view.layers) if (sprite.visible !== shown.has(id)) sprite.setVisible(shown.has(id));
    }
    const x = Math.round(unit.feet.x), y = Math.round(unit.feet.y);
    // A boss's picture faces the party as drawn; every other unit is mirrored when it faces west.
    const flipped = !still && (unit.facing === 'sw' || unit.facing === 'nw');
    view.container.setPosition(x, y).setDepth(y).setScale(flipped ? -unit.scale : unit.scale, unit.scale).setAlpha(unit.alpha);
    view.ring?.setPosition(x, y).setDepth(y - 0.6).setAlpha(unit.alpha);
    view.label.setText(unit.own ? 'You' : unit.role === 'bot' ? `${unit.name} · BOT` : unit.name).setAlpha(unit.alpha);
    const major = unit.role === 'major';
    // Show friendly names and the distinct major. Ordinary enemies in a tight group share the space with fight effects (the dungeon).
    const labelVisible = options.creatureNames || !foeArt || major;
    view.label.setVisible(labelVisible);
    const head = (still ? 80 : 58) * unit.scale, fallen = unit.action === 'defeat';
    if (labelVisible) {
      const lift = options.bar === 'head' ? (fallen ? 26 : head + 10) : fallen ? 20 : 45 * unit.scale;
      // A head bar hangs under the name: name and bar are one box, so no other tag or bar lies over either.
      const below = options.bar === 'head' ? HEAD_BAR_DROP : 0;
      const box = { x, y: y - lift + below, width: below ? Math.max(view.label.width, HEAD_BAR_WIDTH) : view.label.width, height: view.label.height + below };
      for (const above of labels) box.y = clearOfLabel(box, above);
      view.label.setPosition(box.x, box.y - below);
      labels.push(box);
    }
    view.bar.clear().setAlpha(unit.alpha);
    view.fill = unit.hp !== null && unit.max ? unit.hp / unit.max : null;
    if (unit.hp !== null && unit.max) {
      const full = options.bar === 'head' ? HEAD_BAR_WIDTH : 26, inner = full - 2;
      const barY = options.bar === 'head' ? view.label.y + HEAD_BAR_GAP : y + 4;
      view.bar.fillStyle(0x1a1423, 1).fillRect(x - full / 2, barY, full, 4);
      view.bar.fillStyle(foeArt || still || unit.hostile ? 0xd78175 : 0x8ad399, 1).fillRect(x - inner / 2, barY + 1, Math.round(inner * unit.hp / unit.max), 2);
    }
  }

  const boxOf = (view: Painted) => {
    const bar = options.bar === 'head' && view.fill !== null, width = bar ? Math.max(view.label.width, HEAD_BAR_WIDTH) : view.label.width;
    return { left: view.label.x - width / 2, right: view.label.x + width / 2, top: view.label.y - view.label.height, bottom: view.label.y + (bar ? HEAD_BAR_DROP : 0) };
  };

  return {
    paint(units, impacts, reduced) {
      const ids = new Set(units.map(unit => unit.id));
      for (const [id, view] of sprites) {
        if (ids.has(id)) continue;
        destroyView(view); sprites.delete(id);
      }
      const labels: LabelBox[] = [];
      const wallNow = serverNowMs();
      for (const unit of units) drawUnit(unit, labels, reduced, wallNow);
      const dyeEnd = nextDyeEndMs(units.filter(unit => unit.role === 'gladiator').map(unit => unit.extras), wallNow);
      const wait = dyeWait(dyeEnd, wallNow);
      relookAt = wait === null ? Infinity : wallNow + wait;
      let index = 0;
      if (!reduced) for (const impact of impacts) {
        const target = units.find(unit => unit.id === impact.target);
        if (!target) continue;
        const animation = manifest.animations[manifest.effects[impact.effect]];
        const name = animation.frames[frameIndex(animation, impact.elapsedMs)];
        const sprite = effects[index] ?? (effects[index] = scene.add.sprite(0, 0, 'effects', name).setDepth(NAME_LABEL_DEPTH + 2));
        sprite.setFrame(name).setPosition(target.feet.x, target.feet.y - 22 * target.scale).setVisible(true);
        if (impact.sweep) sprite.setTint(MAJOR_TINT); else sprite.clearTint();
        index++;
      }
      for (; index < effects.length; index += 1) effects[index].setVisible(false);
    },
    relookDue() {
      if (serverNowMs() < relookAt) return false;
      relookAt = Infinity;
      return true;
    },
    details: () => details,
    preloadDetails(load, wanted) {
      if (!details && wanted) load.json(DYE_DETAILS, `${deps.assetBase}${gladiator.dyes.details}`);
    },
    isDetailsFile: file => file.key === DYE_DETAILS,
    adoptDetails() {
      if (!details && scene.cache.json.exists(DYE_DETAILS)) {
        details = scene.cache.json.get(DYE_DETAILS) as DyeDetails;
        keepDyeDetails(deps.assetBase, details);
      }
    },
    labels: () => [...sprites].map(([id, view]) => ({ id, text: view.label.text, own: !!view.ring, ring: !!view.ring?.visible, fill: view.fill, visible: view.label.visible, box: boxOf(view) })),
  };
}
