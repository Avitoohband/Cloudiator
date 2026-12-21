// A Node stand-in for the few Canvas 2D calls Codex's Meadow preview art makes (Meadow camp, 2.0.4), so the preview's
// drawing code runs in the asset build almost verbatim. Members: canvas {width, height}, fillStyle ('#rrggbb' or
// '#rrggbbaa'), fillRect, save, restore, translate and scale (the art only mirrors with scale(-1, 1)). Fills blend
// source-over in 8 bits; a rectangle's corners are rounded with Math.round after the transform, so every fill covers
// whole pixels. toPropCanvas then snaps the result to the palette as a hard-edged PixelCanvas.
import { PixelCanvas } from './canvas.mjs';
import { PALETTE, hexToRgba } from './palette.mjs';

const COLOUR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const PARSED = new Map();
/** '#rrggbb' or '#rrggbbaa' as [r, g, b, a]; anything else (a gradient, a colour name) is not drawn by the preview kit. */
function parseColour(style) {
  let rgba = PARSED.get(style);
  if (!rgba) {
    if (typeof style !== 'string' || !COLOUR.test(style)) throw new Error(`pixel context: unsupported fillStyle ${String(style)}`);
    const value = Number.parseInt(style.slice(1, 7), 16);
    rgba = [(value >> 16) & 255, (value >> 8) & 255, value & 255, style.length === 9 ? Number.parseInt(style.slice(7), 16) : 255];
    PARSED.set(style, rgba);
  }
  return rgba;
}

/** @param {number} width @param {number} height */
export function createPixelContext(width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const stack = [];
  let m = { sx: 1, sy: 1, tx: 0, ty: 0 };
  const ctx = {
    canvas: { width, height },
    fillStyle: '#000000',
    rgba,
    save() { stack.push({ ...m, fillStyle: ctx.fillStyle }); },
    restore() {
      const top = stack.pop();
      if (!top) return;
      ctx.fillStyle = top.fillStyle;
      m = { sx: top.sx, sy: top.sy, tx: top.tx, ty: top.ty };
    },
    translate(x, y) { m.tx += m.sx * x; m.ty += m.sy * y; },
    scale(sx, sy) { m.sx *= sx; m.sy *= sy; },
    fillRect(x, y, w, h) {
      const [r, g, b, a] = parseColour(ctx.fillStyle);
      if (a === 0) return;
      const xa = Math.round(m.sx * x + m.tx); const xb = Math.round(m.sx * (x + w) + m.tx);
      const ya = Math.round(m.sy * y + m.ty); const yb = Math.round(m.sy * (y + h) + m.ty);
      const x0 = Math.max(0, Math.min(xa, xb)); const x1 = Math.min(width, Math.max(xa, xb));
      const y0 = Math.max(0, Math.min(ya, yb)); const y1 = Math.min(height, Math.max(ya, yb));
      const sa = a / 255;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const i = (py * width + px) * 4;
          if (a === 255 || rgba[i + 3] === 0) { rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = a; continue; }
          // Source-over: out = src * sa + dst * da * (1 - sa), with straight (not premultiplied) 8-bit channels.
          const da = (rgba[i + 3] / 255) * (1 - sa);
          const oa = sa + da;
          rgba[i] = (r * sa + rgba[i] * da) / oa;
          rgba[i + 1] = (g * sa + rgba[i + 1] * da) / oa;
          rgba[i + 2] = (b * sa + rgba[i + 2] * da) / oa;
          rgba[i + 3] = oa * 255;
        }
      }
    },
  };
  return ctx;
}

/**
 * The context's pixels as a hard-edged, palette-only PixelCanvas. Alpha ≥ 128: opaque, the nearest palette colour by
 * squared RGB distance (a tie goes to the earlier palette entry). Alpha 38–127: that colour on a 50 % checkerboard
 * ((x + y) % 2 === 0). Alpha < 38: transparent.
 * @param {{ canvas: { width: number, height: number }, rgba: Uint8ClampedArray }} ctx
 * @param {Record<string, string>} [palette]
 */
export function toPropCanvas(ctx, palette = PALETTE) {
  const { width, height } = ctx.canvas;
  const inks = Object.values(palette).map(hexToRgba);
  const nearest = new Map();
  const out = new PixelCanvas(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const alpha = ctx.rgba[i + 3];
      if (alpha < 38 || (alpha < 128 && (x + y) % 2 !== 0)) continue;
      const r = ctx.rgba[i]; const g = ctx.rgba[i + 1]; const b = ctx.rgba[i + 2];
      const key = (r << 16) | (g << 8) | b;
      let ink = nearest.get(key);
      if (!ink) {
        let best = Infinity;
        for (const candidate of inks) {
          const d = (candidate[0] - r) ** 2 + (candidate[1] - g) ** 2 + (candidate[2] - b) ** 2;
          if (d < best) { best = d; ink = candidate; }
        }
        nearest.set(key, ink);
      }
      out.data.set(ink, i);
    }
  }
  return out;
}
