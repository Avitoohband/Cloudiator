// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/paint.js` (lines 2–38).
// The preview's low-resolution painting kit: one unit is one game pixel. Edits: `plane()` builds a Node pixel context
// (tools/pixel-context.mjs) instead of a DOM canvas, `sprite()` returns that context as `ctx` (with a JSDoc type for the
// TypeScript tests), `grad` and `halo` (canvas gradients, preview atmosphere only) are left out, and the functions are
// exported. `spriteFrame()` is new: it turns a sprite into a camp prop frame. Meadow camp, 2.0.4.
import { createPixelContext, toPropCanvas } from '../tools/pixel-context.mjs';

/** @typedef {ReturnType<typeof createPixelContext>} PixelContext */

const rndSeed=seed=>()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const plane=(w,h)=>createPixelContext(w,h);
/** @type {(width: number, height: number, x: number, y: number, fn: (ctx: PixelContext) => void) => { ctx: PixelContext, ax: number, ay: number, w: number, h: number }} */
const sprite=(width,height,x,y,fn)=>{
 const ctx=plane(width,height);ctx.translate(x,y);fn(ctx);
 return {ctx,ax:x,ay:y,w:width,h:height};
};
const ink=(g,seed=840)=>{
 const rand=rndSeed(seed),int=(a,b)=>Math.floor(a+rand()*(b-a+1)),pick=a=>a[int(0,a.length-1)],round=Math.round;
 function color(c){if(c)g.fillStyle=c}
 function dot(x,y,c){color(c);g.fillRect(round(x),round(y),1,1)}
 function rect(x,y,w,h,c){color(c);g.fillRect(round(x),round(y),round(w),round(h))}
 function line(x,y,a,b,c,w=1){
  color(c);const dx=a-x,dy=b-y,n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy)))),q=(w-1)>>1;
  for(let i=0;i<=n;i++)g.fillRect(round(x+i*dx/n)-q,round(y+i*dy/n)-q,w,w)
 }
 function path(points,c,w=1){color(c);for(let i=1;i<points.length;i++)line(...points[i-1],...points[i],null,w)}
 function poly(points,c,stroke){
  color(c);const n=points.length;let top=Infinity,btm=-Infinity;
  for(const p of points){top=Math.min(p[1],top);btm=Math.max(p[1],btm)}
  const cross=[];
  for(let y=Math.ceil(top);y<btm;y++){
   cross.length=0;
   for(let k=0;k<n;k++){const [a,h]=points[k],[b,j]=points[(k+1)%n];if((h>y)!==(j>y))cross.push(Math.round(a+(b-a)*(y-h)/(j-h)))}
   cross.sort((a,b)=>a-b);for(let i=0;i+1<cross.length;i+=2)g.fillRect(cross[i],y,cross[i+1]-cross[i]+1,1)
  }
  if(stroke)path([...points,points[0]],stroke)
 }
 function oval(x,y,w,h,c){
  color(c);x=round(x);y=round(y);h=Math.max(1,round(h));
  for(let k=-h;k<=h;k++){const r=round(w*Math.sqrt(1-(k/(h+.24))**2));g.fillRect(x-r,y+k,2*r+1,1)}
 }
 const diamond=(x,y,w,h,c,s)=>poly([[x-w,y],[x,y-h],[x+w,y],[x,y+h]],c,s);
 function pebble(x,y,w,h,c,e,s){oval(x,y,w,h,s);oval(x-1,y-1,w-1,h-1,c);line(x-w+2,y-h+1,x+1,y-h,e)}
 function cross(x,y,c,r=2){line(x-r,y,x+r,y,c);line(x,y-r,x,y+r,c)}
 return {rand,int,pick,rect,line,dot,oval,poly,diamond,path,pebble,cross}
};

export { rndSeed, sprite, ink };

/**
 * A preview sprite as a camp prop frame: the same record as props.mjs `finish()`, plus `name`. The sprite is snapped to
 * the palette (toPropCanvas), `anchorAt` is the sprite pixel that becomes the north vertex of the footprint's first
 * tile, and the frame is cropped to its content with a 1 px clear margin that always holds the anchor (like `cropFrame`).
 * `light` is kept as given; it may carry `at: [u, v]`, a tile-local offset (the placer's default is [0.5, 0.5]).
 * @param {string} name
 * @param {{ ctx: PixelContext }} art
 * @param {{ footprint: { w: number, d: number }, anchorAt: [number, number], sortY?: number, occludes?: boolean,
 *   walkable?: boolean, layer?: string, light?: { radius: number, color: string, at?: [number, number] } }} opts
 */
export function spriteFrame(name, art, { footprint, anchorAt, sortY, occludes, walkable, layer, light }) {
  const c = toPropCanvas(art.ctx);
  const ax = Math.round(anchorAt[0]);
  const ay = Math.round(anchorAt[1]);
  let minX = ax; let minY = ay; let maxX = ax; let maxY = ay;
  for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) if (c.opaque(x, y)) {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  const x0 = minX - 1;
  const y0 = minY - 1;
  return {
    name,
    canvas: c.crop(x0, y0, maxX - x0 + 2, maxY - y0 + 2),
    anchorX: ax - x0,
    anchorY: ay - y0,
    footprint: { w: footprint.w, d: footprint.d },
    sortY: sortY ?? (footprint.w + footprint.d) * 16,
    occludes: occludes ?? false,
    walkable: walkable ?? false,
    layer: layer ?? 'object',
    ...(light ? { light } : {}),
  };
}
