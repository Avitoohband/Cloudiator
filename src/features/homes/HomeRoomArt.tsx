'use client';

import { useEffect, useRef } from 'react';
import type { PublicActor } from '@contracts/reads';
import { lookFor } from '@/game/actors';
import { loadAssetManifest, type FrameRect, type TilePoint } from '@/game/assets';
import { actorAtlasKeys, layerAtlas } from '@/game/gear-looks';

export type HomeArtTier = 0 | 1 | 2 | 3;
type HomeActor = Pick<PublicActor, 'gladiatorId' | 'appearance' | 'equipmentSilhouettes' | 'looks' | 'botTeam'>;
type HomePlacement = { spot: number; trophyId: string };

const assets = loadAssetManifest();
const room = assets.homes;
const roomAtlas = assets.atlases[room.atlas];
const tintKeys = new Map(assets.actors.gladiator.layers.map(layer => [layer.id, layer.tint]));

export const HOME_ART_WIDTH = room.width;
export const HOME_ART_HEIGHT = room.height;

export function homeArtSpots(tier: HomeArtTier) {
  return room.tiers[tier].spots;
}

export function homeActorLook(actor: HomeActor) {
  const skin = actor.botTeam === 'ludus-nimbus' ? null : actor.looks?.skin;
  return lookFor(actor.appearance ?? null, actor.gladiatorId, actor.equipmentSilhouettes, skin, assets);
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

/** The atlases a home actor draws from: the base one, and the looks atlas only when a tier gear layer is drawn. */
function atlasesFor(actor: HomeActor, sleeping: boolean): string[] {
  const look = homeActorLook(actor);
  return actorAtlasKeys(assets).filter(key => key === assets.actors.gladiator.atlas
    || (sleeping ? look.sleepLayers : look.layers).some(id => layerAtlas(id, assets) === key));
}

function drawFrame(ctx: CanvasRenderingContext2D, image: CanvasImageSource, f: FrameRect, x: number, y: number) {
  ctx.drawImage(image, f.x, f.y, f.w, f.h, x - f.anchorX, y - f.anchorY, f.w, f.h);
}

function drawGladiator(
  ctx: CanvasRenderingContext2D, sheets: ReadonlyMap<string, HTMLImageElement>, actor: HomeActor, at: TilePoint, sleeping: boolean,
) {
  const look = homeActorLook(actor);
  const layers = sleeping ? look.sleepLayers : look.layers;
  // Both source poses face SE. The home cot is mirrored so it runs down-left.
  const action = sleeping ? 'sleep' : 'idle';
  const scale = sleeping ? 1 : 0.75;
  const scratch = document.createElement('canvas');
  scratch.width = assets.pixelScale.actorWidth;
  scratch.height = assets.pixelScale.actorHeight;
  const tint = scratch.getContext('2d');
  if (!tint) return;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.scale(sleeping ? -scale : scale, scale);
  // `layers` is already in draw order and holds the tier gear (looks atlas); a gear layer whose sheet has not loaded is not drawn.
  for (const id of layers) {
    const key = layerAtlas(id, assets);
    const image = sheets.get(key);
    const frame = assets.atlases[key].frames[[id, action, 'se', 0].join('/')];
    if (!image || !frame) continue;
    const layerTint = tintKeys.get(id);
    if (!layerTint) {
      drawFrame(ctx, image, frame, 0, 0);
      continue;
    }

    tint.globalCompositeOperation = 'source-over';
    tint.clearRect(0, 0, frame.w, frame.h);
    tint.drawImage(image, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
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
  useEffect(() => {
    let live = true;
    const draw = async () => {
      const [image, sheets] = await Promise.all([
        sheet(roomAtlas.image),
        actor ? Promise.all(atlasesFor(actor, sleeping).map(async key => [key, await sheet(assets.atlases[key].image).catch(() => null)] as const)) : null,
      ]);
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
        pieces.push({ depth: point.y, draw: () => drawGladiator(ctx, gladiators, actor, point, sleeping) });
      }
      pieces.sort((a, b) => a.depth - b.depth);
      for (const piece of pieces) piece.draw();
    };
    void draw().catch(() => { /* The room's accessible controls and trophy list remain available. */ });
    return () => { live = false; };
  }, [tier, placements, actor, sleeping]);

  return <canvas ref={canvas} width={room.width} height={room.height} aria-hidden="true"
    data-testid="home-room-art" data-tier={tier} data-actor={actor ? sleeping ? 'sleep' : 'visitor' : undefined}
    style={{ display: 'block', width: '100%', height: 'auto', imageRendering: 'pixelated', background: '#261e18' }} />;
}

export function HomeTrophyArt({ trophy }: { trophy: string }) {
  const frame = roomAtlas.frames[room.trophies[trophy]];
  if (!frame) return null;
  return <span aria-hidden="true" style={{
    display: 'inline-block', flexShrink: 0, width: frame.w, height: frame.h, imageRendering: 'pixelated',
    backgroundImage: 'url(/assets/' + roomAtlas.image + ')', backgroundPosition: -frame.x + 'px ' + -frame.y + 'px',
  }} />;
}
