// Props cut from one picture along a straight vertical edge: the Meadow Arena's stands and floor, and the timber rails. Each piece is a
// frame of its own, with a transparent column around its art. Where a join falls between two screen pixels, the texture filter blends each
// piece's edge with that column, so both pieces are part-transparent there and up to a quarter of the ground shows through: a line down
// the Arena floor at any zoom or pan that is not on whole pixels (2.0.6). So at a joined side a piece draws exactly to its last art
// column, and the columns after it in the atlas's texture repeat that column, for the filter to blend with. The pieces' art, place and
// depth, and the number of draws, are unchanged. An open side keeps its transparent column, which softens the outline.
import type * as PhaserNS from 'phaser';
import type { AtlasDef, FrameRect, MapData } from './assets';
import { worldToScreen } from './iso';

export type JoinedSides = { left: boolean; right: boolean };
/** `width` columns of the atlas from `to` that repeat column `from`, over the frame's rows. */
export type JoinBleed = { frame: string; from: number; to: number; width: number; y: number; height: number };

/** The props the generator cuts from one picture (assets/source/generators/props.mjs: arenaCut and the rails). */
const CUT = /^(arena-meadow|rail-[xy])/;
/** The generator leaves one transparent column on each side of a frame's art. */
const MARGIN = 1;
/** Zoomed out to the limit, a pixel that only touches a piece's edge samples up to a column past it and blends the next one in. */
const BLEED = 2;

/** The sides of each cut frame at which another cut prop's art goes on in the next column. */
export function joinedSides(props: MapData['props'], frames: Record<string, FrameRect>): Map<string, JoinedSides> {
  const pieces = props.filter(p => CUT.test(p.frame)).map(p => {
    const f = frames[p.frame];
    const s = worldToScreen(p.x, p.y);
    const [left, top] = [s.x - f.anchorX, s.y - f.anchorY];
    return { frame: p.frame, start: left + MARGIN, end: left + f.w - MARGIN, top, bottom: top + f.h };
  });
  const joined = new Map<string, JoinedSides>();
  const join = (frame: string, side: keyof JoinedSides) => joined.set(frame, { ...(joined.get(frame) ?? { left: false, right: false }), [side]: true });
  for (const a of pieces) for (const b of pieces) {
    if (a.end === b.start && a.top < b.bottom && b.top < a.bottom) { join(a.frame, 'right'); join(b.frame, 'left'); }
  }
  return joined;
}

/** The columns of its frame that a slice draws: up to a joined side's last art column, never into the transparent one after it. */
export function sliceColumns(slice: { left: number; width: number }, frame: { w: number; anchorX: number }, joined: JoinedSides | undefined): { x: number; width: number } {
  const x = slice.left + frame.anchorX;
  if (!joined) return { x, width: slice.width };
  const [first, end] = [joined.left ? MARGIN : 0, joined.right ? frame.w - MARGIN : frame.w];
  const from = Math.min(end, Math.max(first, x));
  return { x: from, width: Math.max(0, Math.min(end, x + slice.width) - from) };
}

/** The atlas columns that must repeat an edge column of a joined frame. */
export function joinBleeds(frames: Record<string, FrameRect>, joined: ReadonlyMap<string, JoinedSides>, atlasWidth: number): JoinBleed[] {
  return [...joined].flatMap(([frame, sides]) => {
    const { x, y, w, h } = frames[frame];
    const bleeds: JoinBleed[] = [];
    if (sides.left) {
      const to = Math.max(0, x + MARGIN - BLEED);
      bleeds.push({ frame, from: x + MARGIN, to, width: x + MARGIN - to, y, height: h });
    }
    if (sides.right) {
      const to = x + w - MARGIN;
      bleeds.push({ frame, from: to - 1, to, width: Math.min(atlasWidth, to + BLEED) - to, y, height: h });
    }
    return bleeds;
  });
}

/**
 * Writes the repeated columns into the atlas's texture on the graphics card (the image itself, which clicks and hidden tiles read, is
 * untouched). Call it once the atlas is loaded, and again after a WebGL context restore, which uploads the image afresh.
 */
export function bleedJoins(scene: PhaserNS.Scene, atlas: AtlasDef, joined: ReadonlyMap<string, JoinedSides>): void {
  const source = scene.textures.get(atlas.key).source[0];
  const texture = source.glTexture;
  if (!joined.size || !texture) return; // No WebGL texture: Phaser's canvas renderer draws the image itself.
  const { gl, glTextureUnits, glWrapper } = scene.renderer as PhaserNS.Renderer.WebGL.WebGLRenderer;
  const strip = document.createElement('canvas');
  const pen = strip.getContext('2d')!;
  // As Phaser uploads a texture, so its record of what is bound and set stays true.
  glTextureUnits.bind(texture, 0);
  glWrapper.updateTexturing({ texturing: { flipY: texture.flipY, premultiplyAlpha: texture.pma } });
  for (const { from, to, width, y, height } of joinBleeds(atlas.frames, joined, atlas.width)) {
    strip.width = width; strip.height = height; // This clears it, too.
    for (let i = 0; i < width; i += 1) pen.drawImage(source.image as CanvasImageSource, from, y, 1, height, i, 0, 1, height);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, to, texture.flipY ? atlas.height - y - height : y, gl.RGBA, gl.UNSIGNED_BYTE, strip);
  }
}
