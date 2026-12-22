// The raid's moving scene (2.0.6 Task 20): the real map with its props, the party walking room to room and fighting, the room's own foes,
// the Keeper and Veyr with their attacks, damage numbers and names over heads. It holds no fight logic: every frame it draws
// `raidPicture` (src/game/raid-stage.ts) at the raid clock the view hands it, with the shared painter (src/game/party-painter.ts).
import type * as PhaserNS from 'phaser';
import type { PartyCombatant } from '@contracts/events';
import type { RaidLiveFight } from '@contracts/raids';
import type { WorldSnapshot } from '@contracts/reads';
import type { AssetManifest, EffectId } from './assets';
import type { SceneBridge } from './bridge';
import type { ViewState } from './camera';
import { lookAtlasKeys } from './look-art';
import { mapBackdrop } from './map-backdrops';
import { createMapCamera, createMapLayer, NAME_LABEL_DEPTH, type MapCamera, type MapLayer } from './map-layer';
import { createPartyPainter, partyArt, partyLook, type PaintUnit, type PartyPainter } from './party-painter';
import { raidJourney, raidPicture, type RaidPicture, type RaidUnit } from './raid-stage';
import { type LookMap } from './replay-looks';
import type { RaidSite } from '../features/raids/raid-state';

type Phaser = typeof PhaserNS;

export type RaidSceneInput = {
  stages: readonly RaidLiveFight[]; ownId: string | null; ownName: string | null; replay: boolean; reduced: boolean;
  /** The picture waits (the looks are not here yet, or the page is hidden). */
  paused: boolean;
  /** The raid clock now: ms from the raid's start (smooth between the bar's steps in a replay, the display clock live). */
  time(): number;
  /** When the raid started (ms, server time): the light of the day follows it. */
  startMs: number;
  /** A counter that changes when the picture jumps (a seek, Next fight, a change of mode): the camera snaps. */
  jump: number;
  world: WorldSnapshot | null;
  /** The looks of the party's gladiators when they were read (fixed for a replay's opening). */
  snapshot: LookMap | null;
};
export type RaidSceneDebug = {
  ready: boolean; picture: RaidPicture | null; elapsedMs: number; displayNowMs: number; following: boolean; camera: ViewState; frames: number;
  labels: ReturnType<PartyPainter['labels']>;
  numbers: { target: string; text: string; rise: number; x: number; y: number; width: number; height: number }[];
  /** How many times a damage number's text was drawn again (style, text or colour changed), in all. */
  numberRedraws: number;
  /** The units a prop drawn in front still hides (none, once the props that cover a fighter have faded). */
  covered: string[];
};
export type RaidSceneHandle = { dispose(): void; ready(): boolean; debug(): RaidSceneDebug | null };
type SceneDeps = {
  manifest: AssetManifest; atlasData: Record<string, unknown>; assetBase: string; content: RaidSite; input: () => RaidSceneInput; bridge: SceneBridge;
  onReady(): void; onError(reason: 'assets' | 'error', message: string): void;
};

/** How long a hit's number shows, how far it rises, and how much of the end it fades over. */
const NUMBER_MS = 900, NUMBER_RISE = 22, NUMBER_FADE_MS = 300;
const MAX_NUMBERS = 12, NUMBER_GAP = 4;
const PHONE_WIDTH = 520;
/** The world the opening view shows (px): 560 x 300 on a desktop, 330 x 250 on a phone. */
const OPENING = { wide: 560, narrow: 330 };
const HEAD = 58, BOSS_HEAD = 80;
const hitStyle = (critical: boolean): PhaserNS.Types.GameObjects.Text.TextStyle => ({ fontFamily: 'system-ui, sans-serif', fontSize: critical ? '17px' : '14px',
  fontStyle: 'bold', stroke: '#16121d', strokeThickness: 3 });

export function createRaidScene(P: Phaser, deps: SceneDeps): { scene: PhaserNS.Scene; handle: RaidSceneHandle } {
  const { manifest } = deps;
  const map = manifest.maps.find(item => item.id === deps.content);
  if (!map?.raid) throw new Error(`Missing raid map ${deps.content}`);
  const journey = raidJourney(map), tps = manifest.actors.gladiator.walk.tilesPerSecond;
  let redraws = 0, ready = false, disposed = false, failed = false, snap = true, jump: number | null = null, frames = 0;
  let layer: MapLayer | null = null, camera: MapCamera | null = null, picture: RaidPicture | null = null, lastTime = 0, lastLight = 0, current: RaidSceneInput | null = null;
  const texts: PhaserNS.GameObjects.Text[] = [];
  let shown: RaidDebugNumber[] = [];
  type RaidDebugNumber = RaidSceneDebug['numbers'][number];
  const look = new WeakMap<PhaserNS.GameObjects.Text, { critical: boolean; text: string; color: string }>();
  let combatants: { stages: readonly RaidLiveFight[]; byId: Map<string, PartyCombatant> } | null = null;

  const firstPicture = (input: RaidSceneInput) => raidPicture(journey, { content: deps.content, stages: input.stages, elapsedMs: input.time(), ownId: input.ownId,
    ownName: input.ownName, replay: input.replay, reduced: input.reduced, tilesPerSecond: tps });

  /** Who each unit is in the logs the read holds (their gear, bot or hired seat): the picture itself knows ids and names only. */
  function combatantsOf(input: RaidSceneInput) {
    if (combatants?.stages !== input.stages) {
      const byId = new Map<string, PartyCombatant>();
      for (const stage of input.stages) for (const unit of stage.log.participants) byId.set(unit.id, unit);
      combatants = { stages: input.stages, byId };
    }
    return combatants.byId;
  }

  function unitsOf(next: RaidPicture, input: RaidSceneInput): PaintUnit[] {
    const known = combatantsOf(input);
    return next.units.map((unit: RaidUnit): PaintUnit => {
      const logged = known.get(unit.id);
      const base = { id: unit.id, gladiatorId: unit.gladiatorId, name: unit.name, feet: unit.feet, facing: unit.facing, scale: 1, tint: null, creature: null,
        action: unit.action, animationMs: unit.animationMs, alpha: unit.alpha, hp: unit.hp, max: unit.max, own: unit.own };
      if (unit.boss) return { ...base, role: 'major', silhouettes: [], appearance: null, skin: null, pose: unit.pose, foe: null };
      if (unit.foe !== null || logged?.side === 1 || unit.role === 'monster') {
        // A foe without its own art is drawn in the plain grey of a hired hand rather than not at all.
        return { ...base, role: unit.foe ? 'monster' : 'hireling', silhouettes: logged?.equipmentSilhouettes ?? [], appearance: null, skin: null, foe: unit.foe,
          hostile: true };
      }
      const actor = unit.gladiatorId ? input.world?.actors.find(item => item.gladiatorId === unit.gladiatorId) : undefined;
      const fixed = unit.gladiatorId && input.snapshot?.has(unit.gladiatorId) ? input.snapshot : undefined;
      return { ...base, role: unit.role, silhouettes: logged?.equipmentSilhouettes ?? actor?.equipmentSilhouettes ?? [], ...partyLook(actor, unit.gladiatorId, fixed) };
    });
  }

  class RaidMapScene extends P.Scene {
    constructor() { super({ key: 'raid' }); }

    init() {
      this.events.once(P.Scenes.Events.DESTROY, dispose);
      const repaint = () => layer?.paint();
      this.renderer.on(P.Renderer.Events.RESTORE_WEBGL, repaint);
      this.events.once(P.Scenes.Events.DESTROY, () => this.renderer.off(P.Renderer.Events.RESTORE_WEBGL, repaint));
      this.events.on(P.Scenes.Events.WAKE, () => { snap = true; });
    }

    preload() {
      let art: { atlases: string[]; dyes: boolean };
      try {
        const input = deps.input();
        art = partyArt(unitsOf(firstPicture(input), input), manifest, Date.now());
      } catch { art = { atlases: lookAtlasKeys(manifest, []), dyes: false }; }
      for (const key of new Set([...art.atlases, manifest.raidArt.atlas, 'effects', map!.tilesAtlas, map!.propsAtlas])) {
        const atlas = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${atlas.image}`, deps.atlasData[atlas.data] as object);
      }
      painter.preloadDetails(this.load, art.dyes);
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (!painter.isDetailsFile(file)) fail('assets', `could not load ${file.key}`); });
    }

    create() {
      if (failed || disposed) return;
      try {
        this.cameras.main.setBackgroundColor(mapBackdrop(deps.content));
        layer = createMapLayer(P, this, manifest, map!);
        painter.adoptDetails();
        const width = this.scale.width, zoom = Math.round(100 * width / (width < PHONE_WIDTH ? OPENING.narrow : OPENING.wide)) / 100;
        camera = createMapCamera(P, this, { map: map!, zoom: Math.max(0.5, zoom), bridge: deps.bridge, reducedMotion: () => deps.input().reduced,
          live: () => ready && !disposed && !failed });
        const input = deps.input(), first = firstPicture(input);
        camera.start(first.follow);
        ready = true;
        this.tick();
        deps.onReady();
      } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    update() {
      if (!ready || disposed || failed || document.visibilityState === 'hidden' || deps.input().paused) return;
      try { this.tick(); } catch (error) { fail('error', error instanceof Error ? error.message : String(error)); }
    }

    tick() {
      const input = deps.input();
      current = input;
      const time = input.time();
      lastTime = time;
      picture = raidPicture(journey, { content: deps.content, stages: input.stages, elapsedMs: time, ownId: input.ownId, ownName: input.ownName,
        replay: input.replay, reduced: input.reduced, tilesPerSecond: tps });
      frames++;
      lastLight = input.startMs + time;
      layer?.update(lastLight, input.reduced);
      this.draw(picture, input);
      if (jump !== input.jump) { jump = input.jump; snap = true; }
      if (camera?.following()) camera.follow(picture.follow, snap);
      snap = false;
      // Every fighter is seen: a prop that covers any of them fades, not only one that covers the own gladiator.
      layer?.occlude(picture.units.map(unit => unit.feet));
    }

    draw(next: RaidPicture, input: RaidSceneInput) {
      const units = unitsOf(next, input);
      painter.paint(units, next.impacts.map(impact => ({ target: impact.target, effect: impact.effect as EffectId, elapsedMs: impact.elapsedMs, sweep: false })), input.reduced);
      this.drawNumbers(next, input.reduced);
    }

    /** The damage numbers: they rise and fade (still, and shown whole, with reduced motion). Numbers on one target stand side by side over its name. */
    drawNumbers(next: RaidPicture, reduced: boolean) {
      shown = [];
      const live = next.hits.slice(-MAX_NUMBERS).flatMap(hit => {
        const unit = next.units.find(value => value.id === hit.target);
        return unit ? [{ hit, unit }] : [];
      });
      const placed: { sprite: PhaserNS.GameObjects.Text; target: string; text: string; rise: number }[] = [];
      live.forEach(({ hit, unit }, index) => {
        const rise = reduced ? 0 : NUMBER_RISE * Math.min(1, hit.elapsedMs / NUMBER_MS);
        const alpha = reduced ? 1 : Math.max(0, Math.min(1, (NUMBER_MS - hit.elapsedMs) / NUMBER_FADE_MS));
        const text = hit.heal ? `+${hit.damage}` : `-${hit.damage}`;
        const mine = unit.foe === null && !unit.boss;
        const color = hit.heal ? '#7dffa8' : hit.critical ? '#ffe48f' : mine ? '#ff9b8a' : '#ffe08a';
        const sprite = texts[index] ?? (texts[index] = this.add.text(0, 0, '', hitStyle(false)).setOrigin(0.5, 1).setDepth(NAME_LABEL_DEPTH + 3).setResolution(2));
        // Style, text and colour are set only when they change: each change draws the text again and uploads its texture.
        const applied = look.get(sprite);
        if (applied?.critical !== hit.critical) { sprite.setStyle(hitStyle(hit.critical)); redraws++; look.set(sprite, { critical: hit.critical, text: '', color: '' }); }
        const now = look.get(sprite)!;
        if (now.text !== text) { sprite.setText(text); now.text = text; redraws++; }
        if (now.color !== color) { sprite.setColor(color); now.color = color; redraws++; }
        const top = painter.labelTop(unit.id) ?? unit.feet.y - (unit.boss ? BOSS_HEAD : HEAD) - 10;
        sprite.setData('top', top - 4 - rise).setAlpha(alpha).setVisible(true);
        placed.push({ sprite, target: hit.target, text, rise });
      });
      // Side by side over each target, in the order the hits landed, centred on it.
      const byTarget = new Map<string, typeof placed>();
      for (const item of placed) byTarget.set(item.target, [...(byTarget.get(item.target) ?? []), item]);
      for (const [target, row] of byTarget) {
        const unit = next.units.find(value => value.id === target)!;
        const total = row.reduce((sum, item) => sum + item.sprite.width, 0) + NUMBER_GAP * (row.length - 1);
        let left = Math.round(unit.feet.x) - total / 2;
        for (const item of row) {
          const x = Math.round(left + item.sprite.width / 2), y = Math.round(item.sprite.getData('top') as number);
          item.sprite.setPosition(x, y);
          shown.push({ target, text: item.text, rise: item.rise, x, y, width: item.sprite.width, height: item.sprite.height });
          left += item.sprite.width + NUMBER_GAP;
        }
      }
      for (let i = placed.length; i < texts.length; i++) texts[i].setVisible(false);
    }

    /** Paints the current picture again (new art arrived). */
    repaint() {
      if (picture && current && ready && !disposed && !failed) this.draw(picture, current);
    }
  }

  const scene = new RaidMapScene();
  const painter = createPartyPainter(P, scene, { manifest, atlasData: deps.atlasData, assetBase: deps.assetBase, repaint: () => scene.repaint(),
    options: { bar: 'head', creatureNames: true } });
  function fail(reason: 'assets' | 'error', message: string) {
    if (failed || disposed) return;
    failed = true;
    deps.onError(reason, message);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    camera?.dispose();
  }
  return { scene, handle: {
    dispose, ready: () => ready && !disposed && !failed,
    debug: () => ({ ready: ready && !disposed && !failed, picture, elapsedMs: lastTime, displayNowMs: lastLight, following: camera?.following() ?? true,
      camera: camera?.view() ?? { centerX: 0, centerY: 0, zoom: 1, viewWidth: 0, viewHeight: 0 }, frames, labels: painter.labels(), numbers: shown, numberRedraws: redraws,
      covered: picture && layer ? picture.units.filter(unit => layer!.hiding(unit.feet).some(id => !layer!.faded().includes(id))).map(unit => unit.id) : [] }),
  } };
}

