// The close-up battle replay scene. Phaser is injected (loaded lazily in the browser) so this module
// stays importable during the static build. Each frame it reads the replay position and draws
// `stageAt`, which derives every pose, effect and label from the authoritative log. The scene keeps
// no clock of its own, so pausing, seeking and both speeds always match the textual log.
import type * as PhaserNS from 'phaser';
import type { BattleLog } from '@contracts/events';
import type { AssetManifest, CloseupTheme } from './assets';
import { atlasLayer } from './actors';
import { backdropFor, planStage, stageAt, stageLayout, type FighterLook, type FighterPose, type LabelPose, type StageLayer, type StageLayout, type StagePlan } from './battle-stage';
import { dyeWait } from './dye-looks';
import { dyeDetailsNow, keepDyeDetails, loadDyeDetails, type DyeDetails } from './dye-swap';
import { acquireDyedTexture, dyedTextureKey, releaseTextures } from './dye-textures';
import { POTION_ART } from './potion-art';
import type { LookMap } from './replay-looks';
import { serverNowMs } from './server-clock';

type Phaser = typeof PhaserNS;
type Sprite = PhaserNS.GameObjects.Sprite;
type Text = PhaserNS.GameObjects.Text;

export type BattleSceneDeps = {
  manifest: AssetManifest;
  atlasData: Record<string, unknown>;
  assetBase: string;
  log: BattleLog;
  /**
   * The looks the replay settled on (`loadLooks`), by gladiator id; one that is absent or null is the legacy look. The fighters
   * are built once from them in `create()` and never re-skinned: the host mounts the scene only after they have settled. 2.0.4:
   * the one exception is a dye's end (`endsAtMs`), when the stage plans the looks again and redraws a fighter without it.
   */
  looks?: LookMap;
  /** Replay position in log milliseconds (the replay controller's clock). */
  position: () => number;
  reducedMotion?: boolean;
  /** A tournament bout: staged in the tournament arena instead of the Arena (Task 28). */
  tournament?: boolean;
  onReady: () => void;
  onError: (reason: 'assets' | 'error', message: string) => void;
};

export type BattleDebugState = {
  ready: boolean;
  disposed: boolean;
  failed: boolean;
  reducedMotion: boolean;
  backdrop: CloseupTheme;
  positionMs: number;
  view: { width: number; height: number };
  layout: StageLayout;
  fighters: { id: string; name: string; kind: string; atlas: string; action: string; animation: string; frame: number; frames: string[];
    x: number; y: number; scaleX: number; scaleY: number; depth: number;
    layers: { id: string; tint: number | null; atlas: string; dye?: string; texture: string; visible: boolean }[] }[];
  effects: { sequence: number; effect: string; frameName: string; target: 0 | 1; x: number; y: number; flip: boolean; scale: number; visible: boolean }[];
  labels: { text: string; target: 0 | 1; x: number; y: number; alpha: number; color: string; potion: boolean }[];
  shake: { x: number; y: number };
  flash: number;
};

export type BattleSceneHandle = {
  setReducedMotion(reduced: boolean): void;
  /** Stops drawing. Idempotent; also runs when the game destroys the scene. */
  dispose(): void;
  debug(): BattleDebugState;
};

const LABEL_STYLE: Record<LabelPose['kind'], { color: string; size: number }> = {
  damage: { color: '#ffffff', size: 18 },
  critical: { color: '#ffe48f', size: 22 },
  guard: { color: '#8edcf4', size: 18 },
  miss: { color: '#d4d4d8', size: 16 },
  heal: { color: '#7dffa8', size: 22 },
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The loader key of the dye details (2.0.4). */
const DYE_DETAILS = 'dye-details';

export function createBattleScene(P: Phaser, deps: BattleSceneDeps): { scene: PhaserNS.Scene; handle: BattleSceneHandle } {
  const { manifest, log } = deps;
  let plan: StagePlan = planStage(log, manifest, deps.looks, serverNowMs());
  /** When the stage plans its looks again (the next dye end, checked at least hourly); Infinity with no dye. */
  let relookAt = Infinity;
  let details: DyeDetails | null = dyeDetailsNow(deps.assetBase);
  let detailsAsked = false;
  const hasDye = (p: StagePlan) => p.looks.some(look => look.layers.some(layer => layer.dye));
  const theme = backdropFor(log, manifest, { tournament: deps.tournament });
  const closeups = manifest.closeups;
  let ready = false;
  let disposed = false;
  let failed = false;
  let reducedMotion = !!deps.reducedMotion;
  let layout: StageLayout = stageLayout(manifest, 960, 372);
  let lastPosition = 0;
  let backdrop: PhaserNS.GameObjects.Image | null = null;
  let flashRect: PhaserNS.GameObjects.Rectangle | null = null;
  const shadows: PhaserNS.GameObjects.Ellipse[] = [];
  const fighters: { container: PhaserNS.GameObjects.Container; sprites: Sprite[]; pose: FighterPose | null }[] = [];
  const effectPool: Sprite[] = [];
  const effectInfo: { sequence: number; effect: string; frameName: string; target: 0 | 1 }[] = [];
  const labelPool: Text[] = [];
  const potionPool: PhaserNS.GameObjects.Image[] = [];
  const labelInfo: { text: string; target: 0 | 1; color: string; potion: boolean }[] = [];
  let shake = { x: 0, y: 0 };
  let flash = 0;

  class BattleScene extends P.Scene {
    constructor() { super({ key: 'battle' }); }

    init() {
      // Game.destroy emits DESTROY (never SHUTDOWN); the host also calls dispose() directly.
      this.events.once(P.Scenes.Events.DESTROY, dispose);
    }

    preload() {
      const keys = new Set([closeups.atlas, 'effects', ...plan.looks.flatMap(l => l.layers.map(layer => layer.atlas))]);
      for (const key of keys) {
        const def = manifest.atlases[key];
        this.load.atlas(key, `${deps.assetBase}${def.image}`, deps.atlasData[def.data] as object);
      }
      // A dyed fighter needs the dye details (the per-pixel exceptions of the palette swap), loaded once per page.
      if (!details && hasDye(plan)) this.load.json(DYE_DETAILS, `${deps.assetBase}${manifest.actors.gladiator.dyes.details}`);
      // Missing dye details leave the dyes undrawn; any other missing art fails the replay.
      this.load.on(P.Loader.Events.FILE_LOAD_ERROR, (file: PhaserNS.Loader.File) => { if (file.key !== DYE_DETAILS) this.fail('assets', `could not load ${file.key}`); });
    }

    create() {
      if (failed) return;
      try {
        if (plan.labels.some(label => label.kind === 'heal')) {
          const texture = this.textures.createCanvas('health-potion', 16, 16);
          if (!texture) { this.fail('assets', 'health-potion'); return; }
          const context = texture.getContext(), art = POTION_ART['health-potion'];
          art.rows.forEach((row, y) => [...row].forEach((pixel, x) => {
            if (pixel === '.') return;
            context.fillStyle = art.colors[pixel]; context.fillRect(x, y, 1, 1);
          }));
          texture.refresh();
        }
        this.cameras.main.setBackgroundColor('#1a1423');
        backdrop = this.add.image(0, 0, closeups.atlas, closeups.backdrops[theme]).setOrigin(0, 0).setScale(closeups.scale).setDepth(0);
        if (!details && this.cache.json.exists(DYE_DETAILS)) {
          details = this.cache.json.get(DYE_DETAILS) as DyeDetails;
          keepDyeDetails(deps.assetBase, details);
        }
        for (let i = 0; i < 2; i += 1) {
          shadows.push(this.add.ellipse(0, 0, 26 * closeups.scale, 6 * closeups.scale, 0x2e2433, 0.35).setDepth(1));
          const sprites = this.fighterSprites(plan.looks[i]);
          fighters.push({ container: this.add.container(0, 0, sprites), sprites, pose: null });
        }
        this.scheduleRelook(serverNowMs());
        this.askDetails(plan);
        flashRect = this.add.rectangle(0, 0, 10, 10, 0xffffff, 0).setOrigin(0, 0).setDepth(50);
        this.scale.on(P.Scale.Events.RESIZE, () => this.relayout());
        this.relayout();
        ready = true;
        this.draw(deps.position());
        deps.onReady();
      } catch (error) {
        this.fail('error', errorText(error));
      }
    }

    /** Whether a layer is drawn from its generated dyed texture: a running dye, the details known and its atlas loaded. */
    dyedLayer(look: FighterLook, layer: StageLayer): boolean {
      return look.kind !== 'creature' && !!layer.dye && !!details && this.textures.exists(layer.atlas);
    }

    /**
     * The sprites of one fighter: a dyed layer from its generated dyed texture (untinted, one count held), each by its atlas layer.
     * Past the game's cap of dyed textures a dyed layer draws from its atlas with the tint it takes undyed (`plainTint`).
     */
    fighterSprites(look: FighterLook): Sprite[] {
      const first = manifest.animations[look.animations.idle].frames[0];
      return look.layers.map(layer => {
        const dyed = this.dyedLayer(look, layer)
          ? acquireDyedTexture(this, layer.atlas, atlasLayer(layer.id), layer.dye!, manifest.actors.gladiator.dyes, details!) : null;
        const sprite = this.add.sprite(0, 0, dyed ?? layer.atlas, look.kind === 'creature' ? first : first.replace(/^body\//, `${atlasLayer(layer.id)}/`));
        const tint = dyed || !layer.dye ? layer.tint : layer.plainTint ?? null;
        if (tint !== null) sprite.setTint(tint);
        return sprite;
      });
    }

    /** Plans the looks again at the next dye end (checked at least hourly). */
    scheduleRelook(now: number) {
      const wait = dyeWait(plan.dyeEndsAtMs, now);
      relookAt = wait === null ? Infinity : now + wait;
    }

    /** A dyed fighter whose details did not come with the art asks for them once; the fighters are redrawn when they arrive. */
    askDetails(next: StagePlan) {
      if (details || detailsAsked || !hasDye(next)) return;
      detailsAsked = true;
      void loadDyeDetails(deps.assetBase).then(loaded => {
        details = loaded;
        if (ready && !disposed && !failed) this.relook(serverNowMs());
      }, () => { /* No details: the fighters stay undyed. */ });
    }

    /**
     * A dye ended (or the details arrived): the stage's looks are planned again and a fighter whose drawn layers changed gets new
     * sprites. The windows, effects and labels stay the log's: cosmetics never change the timing.
     */
    relook(now: number) {
      const next = planStage(log, manifest, deps.looks, now);
      this.askDetails(next);
      // A fighter keeps its sprites while every layer, tint and texture it would draw is the one it draws.
      const textureOf = (look: FighterLook, layer: StageLayer) => this.dyedLayer(look, layer) ? dyedTextureKey(atlasLayer(layer.id), layer.dye!) : layer.atlas;
      fighters.forEach((view, i) => {
        const look = next.looks[i], was = plan.looks[i];
        if (look.layers.length === view.sprites.length && look.layers.every((layer, k) =>
          layer.id === was.layers[k]?.id && layer.tint === was.layers[k]?.tint && view.sprites[k].texture.key === textureOf(look, layer))) return;
        const old = view.sprites.map(s => s.texture.key);
        const sprites = this.fighterSprites(next.looks[i]);
        view.container.removeAll(true);
        view.container.add(sprites);
        view.sprites = sprites;
        view.pose = null;
        releaseTextures(this, old);
      });
      plan = next;
      this.scheduleRelook(now);
      this.draw(deps.position());
    }

    fail(reason: 'assets' | 'error', message: string) {
      if (failed) return;
      failed = true;
      deps.onError(reason, message);
    }

    relayout() {
      const cam = this.cameras.main;
      layout = stageLayout(manifest, cam.width, cam.height);
      backdrop?.setPosition(layout.backdropX, layout.backdropY);
      flashRect?.setSize(cam.width, cam.height);
      layout.feet.forEach((f, i) => shadows[i]?.setPosition(f.x, f.y));
    }

    update() {
      if (!ready || failed || disposed) return;
      try {
        const now = serverNowMs();
        if (now >= relookAt) { this.relook(now); return; }
        this.draw(deps.position());
      } catch (error) {
        this.fail('error', errorText(error));
      }
    }

    draw(position: number) {
      lastPosition = position;
      const frame = stageAt(plan, position, layout, { reducedMotion });
      shake = frame.shake;
      flash = frame.flash;
      frame.fighters.forEach((pose, i) => {
        const view = fighters[i];
        if (view.pose?.animation !== pose.animation || view.pose.frame !== pose.frame) view.sprites.forEach((s, k) => s.setFrame(pose.frames[k]));
        // An eyes copy shows its back or its front side as the pose turns (the same list object while nothing changes).
        if (view.pose?.visible !== pose.visible) view.sprites.forEach((s, k) => s.setVisible(pose.visible[k]));
        // Shake moves the fighters, never the backdrop, so no edge of the stage ever shows.
        view.container.setPosition(pose.x + shake.x, pose.y + shake.y).setScale(pose.flip ? -closeups.scale : closeups.scale, closeups.scale).setDepth(pose.depth);
        view.pose = pose;
      });
      frame.effects.forEach((e, k) => {
        const sprite = effectPool[k] ?? (effectPool[k] = this.add.sprite(0, 0, 'effects', e.frameName).setScale(closeups.scale).setDepth(30));
        sprite.setFrame(e.frameName).setPosition(e.x + shake.x, e.y + shake.y).setFlipX(e.flip).setVisible(true);
        effectInfo[k] = { sequence: e.sequence, effect: e.effect, frameName: e.frameName, target: e.target };
      });
      for (let k = frame.effects.length; k < effectPool.length; k += 1) if (effectPool[k].visible) effectPool[k].setVisible(false);
      effectInfo.length = frame.effects.length;
      frame.labels.forEach((l, k) => {
        const text = labelPool[k] ?? (labelPool[k] = this.add.text(0, 0, '', { fontFamily: 'monospace', fontStyle: 'bold', stroke: '#1a1423', strokeThickness: 5 })
          .setOrigin(0.5, 1).setResolution(2).setDepth(40));
        const style = LABEL_STYLE[l.kind];
        if (text.text !== l.text) text.setText(l.text);
        const phone = layout.width <= 480;
        text.setColor(style.color).setFontSize(l.kind === 'heal' && phone ? 15 : style.size).setPosition(l.x, l.y).setAlpha(l.alpha).setVisible(true);
        if (l.kind === 'heal') {
          const potion = potionPool[k] ?? (potionPool[k] = this.add.image(0, 0, 'health-potion').setOrigin(0.5, 0).setDepth(40));
          potion.setPosition(l.x, l.y + 2).setScale(phone ? 22 / 16 : 2).setAlpha(l.alpha).setVisible(true);
        } else potionPool[k]?.setVisible(false);
        labelInfo[k] = { text: l.text, target: l.target, color: style.color, potion: potionPool[k]?.visible ?? false };
      });
      for (let k = frame.labels.length; k < labelPool.length; k += 1) if (labelPool[k].visible) labelPool[k].setVisible(false);
      labelInfo.length = frame.labels.length;
      for (let k = frame.labels.length; k < potionPool.length; k += 1) potionPool[k]?.setVisible(false);
      flashRect?.setFillStyle(0xffffff, flash);
    }
  }

  const scene = new BattleScene();

  function dispose() {
    disposed = true;
  }

  const handle: BattleSceneHandle = {
    setReducedMotion(reduced) { reducedMotion = reduced; },
    dispose,
    debug() {
      const live = ready && !disposed && !failed;
      const cam = live ? scene.cameras.main : null;
      return {
        ready, disposed, failed, reducedMotion, backdrop: theme, positionMs: lastPosition,
        view: { width: cam?.width ?? 0, height: cam?.height ?? 0 },
        layout,
        fighters: fighters.map((f, i) => ({
          id: log.participants[i].id, name: log.participants[i].name, kind: plan.looks[i].kind, atlas: plan.looks[i].atlas,
          action: f.pose?.action ?? 'idle', animation: f.pose?.animation ?? '', frame: f.pose?.frame ?? 0, frames: f.pose?.frames ?? [],
          x: f.container.x, y: f.container.y, scaleX: f.container.scaleX, scaleY: f.container.scaleY, depth: f.container.depth,
          layers: plan.looks[i].layers.map((l, k) => ({ ...l, texture: f.sprites[k]?.texture.key ?? '', visible: f.sprites[k]?.visible ?? false })),
        })),
        effects: effectInfo.map((e, k) => ({ ...e, x: effectPool[k].x, y: effectPool[k].y, flip: effectPool[k].flipX, scale: effectPool[k].scaleX, visible: effectPool[k].visible })),
        labels: labelInfo.map((l, k) => ({ ...l, x: labelPool[k].x, y: labelPool[k].y, alpha: labelPool[k].alpha })),
        shake: { ...shake },
        flash,
      };
    },
  };
  return { scene, handle };
}
