'use client';

import { useEffect, useRef } from 'react';
import type { PublicActor } from '@contracts/reads';
import { atlasLayer, layerTintKey, lookFor, visibleLayers, type Cut } from '@/game/actors';
import { loadAssetManifest, type FrameRect, type TilePoint } from '@/game/assets';
import { activeExtras, NO_EXTRAS } from '@/game/dye-looks';
import { applyDye, loadDyeDetails, type DyeDetails } from '@/game/dye-swap';
import { actorAtlasKeys, layerAtlas } from '@/game/gear-looks';
import { useDyeClock } from '../character/useDyeClock';
import { serverNowMs } from '../../game/server-clock';

export type HomeArtTier = 0 | 1 | 2 | 3;
type HomeActor = Pick<PublicActor, 'gladiatorId' | 'appearance' | 'equipmentSilhouettes' | 'looks' | 'botTeam'>;
type HomePlacement = { spot: number; trophyId: string };

const assets = loadAssetManifest();
const room = assets.homes;
const roomAtlas = assets.atlases[room.atlas];

export const HOME_ART_WIDTH = room.width;
export const HOME_ART_HEIGHT = room.height;

export function homeArtSpots(tier: HomeArtTier) {
  return room.tiers[tier].spots;
}

/**
 * The look the room draws at `nowMs`: the camp's, with the skin and (2.0.4) the worn extras still running; a bot wears neither.
 * 2.0.8 `cut`: her cut, or the shared one when her sheet did not load.
 */
export function homeActorLook(actor: HomeActor, nowMs: number = serverNowMs(), cut: Cut = 'her') {
  const bot = actor.botTeam === 'ludus-nimbus';
  return lookFor(actor.appearance ?? null, actor.gladiatorId, actor.equipmentSilhouettes, bot ? null : actor.looks?.skin, assets,
    bot ? NO_EXTRAS : activeExtras(actor.looks, nowMs), cut);
}

/** The layers the room draws, in draw order: awake or in bed, one side of each eyes copy for the pose's first south-east frame. */
function drawnLayers(look: ReturnType<typeof homeActorLook>, sleeping: boolean): string[] {
  const action = sleeping ? 'sleep' : 'idle';
  const shown = visibleLayers(look, action, `${action}/se/0`);
  return (sleeping ? look.sleepLayers : look.layers).filter(id => shown.has(id));
}

const images = new Map<string, Promise<HTMLImageElement>>();
function sheet(path: string): Promise<HTMLImageElement> {
  const cached = images.get(path);
  if (cached) return cached;
  const load = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(path));
    image.src = '/assets/' + path;
  }).catch(error => {
    images.delete(path);
    throw error;
  });
  images.set(path, load);
  return load;
}

/**
 * The atlases a home actor draws from: the base one, the looks atlas only when a tier gear layer is drawn, (2.0.4) the pets
 * atlas only when a weapon skin, an eyes copy or dye boots are, and (2.0.8) her sheet only when her cut of the armor is.
 */
export function atlasesFor(actor: HomeActor, sleeping: boolean, nowMs: number = serverNowMs(), cut: Cut = 'her'): string[] {
  const layers = drawnLayers(homeActorLook(actor, nowMs, cut), sleeping);
  return actorAtlasKeys(assets).filter(key => key === assets.actors.gladiator.atlas || layers.some(id => layerAtlas(id, assets) === key));
}

function drawFrame(ctx: CanvasRenderingContext2D, image: CanvasImageSource, f: FrameRect, x: number, y: number) {
  ctx.drawImage(image, f.x, f.y, f.w, f.h, x - f.anchorX, y - f.anchorY, f.w, f.h);
}

function drawGladiator(
  ctx: CanvasRenderingContext2D, sheets: ReadonlyMap<string, HTMLImageElement>, actor: HomeActor, at: TilePoint, sleeping: boolean,
  nowMs: number, details: DyeDetails | null, cut: Cut,
) {
  const look = homeActorLook(actor, nowMs, cut);
  const layers = drawnLayers(look, sleeping);
  // A dyed layer is repainted (no tint) once the dye details are here; without them it is drawn undyed and tinted.
  const dyes = details ? look.dyes : {};
  // Both source poses face SE. The home cot is mirrored so it runs down-left.
  const action = sleeping ? 'sleep' : 'idle';
  const scale = sleeping ? 1 : 0.75;
  const scratch = document.createElement('canvas');
  scratch.width = assets.pixelScale.actorWidth;
  scratch.height = assets.pixelScale.actorHeight;
  const tint = scratch.getContext('2d', { willReadFrequently: true });
  if (!tint) return;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.scale(sleeping ? -scale : scale, scale);
  // `layers` is already in draw order and holds the tier gear (looks atlas); a gear layer whose sheet has not loaded is not drawn.
  for (const id of layers) {
    const key = layerAtlas(id, assets);
    const image = sheets.get(key);
    const name = [atlasLayer(id), action, 'se', 0].join('/');
    const frame = assets.atlases[key].frames[name];
    if (!image || !frame) continue;
    const color = Object.hasOwn(dyes, atlasLayer(id)) ? dyes[atlasLayer(id)] : null;
    const layerTint = layerTintKey(id, dyes);
    if (!layerTint && !color) {
      drawFrame(ctx, image, frame, 0, 0);
      continue;
    }

    tint.globalCompositeOperation = 'source-over';
    tint.clearRect(0, 0, frame.w, frame.h);
    tint.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
    if (color && details) {
      // The review sheet's palette swap on the fresh crop (2.0.4), before any tint: a dyed layer takes none.
      const pixels = tint.getImageData(0, 0, frame.w, frame.h);
      applyDye(pixels.data, name, color, assets.actors.gladiator.dyes, details);
      tint.putImageData(pixels, 0, 0);
    }
    if (!layerTint) {
      ctx.drawImage(scratch, 0, 0, frame.w, frame.h, -frame.anchorX, -frame.anchorY, frame.w, frame.h);
      continue;
    }
    tint.globalCompositeOperation = 'multiply';
    tint.fillStyle = '#' + look.tint[layerTint].toString(16).padStart(6, '0');
    tint.fillRect(0, 0, frame.w, frame.h);
    tint.globalCompositeOperation = 'destination-in';
    tint.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
    ctx.drawImage(scratch, -frame.anchorX, -frame.anchorY);
  }
  ctx.restore();
}

export function HomeRoomArt({ tier, placements, sleeper, visitor }: {
  tier: HomeArtTier;
  placements: readonly HomePlacement[];
  sleeper?: HomeActor | null;
  visitor?: HomeActor | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const actor = tier ? visitor ?? sleeper : null;
  const sleeping = Boolean(actor && !visitor);
  // 2.0.4: the room draws the worn dyes until their end (it is drawn again then).
  const nowMs = useDyeClock([actor?.looks]);
  useEffect(() => {
    let live = true;
    const draw = async () => {
      const dyed = !!actor && Object.keys(homeActorLook(actor, nowMs).dyes).length > 0;
      const sheetsOf = (cut: Cut) => actor
        ? Promise.all(atlasesFor(actor, sleeping, nowMs, cut).map(async key => [key, await sheet(assets.atlases[key].image).catch(() => null)] as const)) : null;
      const [image, herSheets, details] = await Promise.all([
        sheet(roomAtlas.image),
        sheetsOf('her'),
        dyed ? loadDyeDetails('/assets/').catch(() => null) : null,
      ]);
      // 2.0.8 (ruling R5): when her sheet did not load, she is drawn in the shared cut, from the sheets that cut needs.
      const cut: Cut = herSheets?.some(([key, loaded]) => key === assets.actors.gladiator.her.atlas && loaded === null) ? 'shared' : 'her';
      const sheets = cut === 'her' ? herSheets : await sheetsOf('shared');
      const gladiators = sheets && new Map(sheets.filter((entry): entry is readonly [string, HTMLImageElement] => entry[1] !== null));
      if (!live) return;
      const ctx = canvas.current?.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      const scene = room.tiers[tier];
      drawFrame(ctx, image, roomAtlas.frames[scene.backdrop], 0, 0);
      const stand = scene.stand && roomAtlas.frames[scene.stand];
      if (!stand) return;
      const pieces = scene.spots.map(spot => ({
        depth: spot.standY,
        draw: () => {
          drawFrame(ctx, image, stand, spot.standX, spot.standY);
          const trophy = placements.find(placement => placement.spot === spot.spot);
          const frame = trophy && roomAtlas.frames[room.trophies[trophy.trophyId]];
          if (frame) drawFrame(ctx, image, frame, spot.standX, spot.standY - 15);
        },
      }));
      if (actor && gladiators?.has(assets.actors.gladiator.atlas)) {
        const point = sleeping ? room.sleep : room.visitor;
        pieces.push({ depth: point.y, draw: () => drawGladiator(ctx, gladiators, actor, point, sleeping, nowMs, details, cut) });
      }
      pieces.sort((a, b) => a.depth - b.depth);
      for (const piece of pieces) piece.draw();
    };
    void draw().catch(() => { /* The room's accessible controls and trophy list remain available. */ });
    return () => { live = false; };
  }, [tier, placements, actor, sleeping, nowMs]);

  return <canvas ref={canvas} width={room.width} height={room.height} aria-hidden="true"
    data-testid="home-room-art" data-tier={tier} data-actor={actor ? sleeping ? 'sleep' : 'visitor' : undefined}
    style={{ display: 'block', width: '100%', height: 'auto', imageRendering: 'pixelated', background: '#261e18' }} />;
}

export function HomeTrophyArt({ trophy, scale = 1 }: { trophy: string; scale?: number }) {
  const frame = roomAtlas.frames[room.trophies[trophy]];
  if (!frame) return null;
  return <span aria-hidden="true" style={{
    display: 'inline-block', flexShrink: 0, width: frame.w * scale, height: frame.h * scale, imageRendering: 'pixelated',
    backgroundImage: 'url(/assets/' + roomAtlas.image + ')', backgroundSize: roomAtlas.width * scale + 'px ' + roomAtlas.height * scale + 'px',
    backgroundPosition: -frame.x * scale + 'px ' + -frame.y * scale + 'px',
  }} />;
}
