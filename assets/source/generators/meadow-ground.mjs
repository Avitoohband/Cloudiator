// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/paint.js` (`landscape`: the
// basalt slab loop under the island's exposed south faces, lines 52-64, and the bridge by the expedition gate, lines 161-193),
// `.superpowers/design/camp-meadow/world.js` (`shadow`, line 13, and the shadow `tree()` lays under a tree that is not at the
// back, lines 53-57) and `.superpowers/design/camp-meadow/meadow.js` (`meadowGround`'s shadow under each cot, line 109).
// Meadow camp, 2.0.4, Task 6. The drawing code is copied verbatim. Edits:
// - canvas construction goes through `sprite` and `ink` from meadow-kit.mjs, and each sprite has its own seed `hashSeed(name)`
//   (the preview draws the whole landscape from one random sequence, seed 12741);
// - the slab loop runs over one tile of the edge (t = 0 and 0.5, the odd rows a quarter tile back, as in the preview), in tile
//   coordinates local to the tile whose outer side the piece hangs under; the map repeats the piece along the edge;
// - the bridge keeps what lies within 96 px of the map's east edge, x = 46 (1.5 tiles at a constant screen height): the planks,
//   arches and posts that start before x = 47.5. The far shore, its deck and its speckles (x 52.76 on) are left out;
// - `globalAlpha` (shadows) becomes the fill colour's own alpha, and the skewed shadow's `transform(1, .08, .35, 1, 0, 0)` maps
//   each pixel of its oval rows (the pixel context has no skew); a ground shadow is a stipple, never solid, so its alpha is
//   capped below 128 before the palette snap.
// Each sprite becomes a ground decal (a walkable floor frame drawn under everyone); its origin is the anchor tile's north
// vertex, or for a shadow its tree's trunk or cot's head tile as the map places them. Output is deterministic.
import { hashSeed } from '../tools/random.mjs';
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- paint.js, landscape: the stacked basalt slabs on the exposed south faces (lines 52-64), one tile of an edge
/** One tile of slabs under the edge of tile (0, 0): `k` 0 under its x = 1 side (the island's x edge), 1 under its y = 1 side. */
function cliffPiece(name, k) {
 return sprite(140, 120, 70, 8, g => {
 const {rand,int,pick,rect,line,oval,poly,pebble}=ink(g,hashSeed(name));
 const P=(a,b)=>[(a-b)*32,(a+b)*16];
  let side=(a,z=0)=>[...(k===0?P(1,a):P(a,1))].map((n,i)=>i?n+z:n);
  for(let i=0;i<5;i++){
   for(let t=0;t<.99;t+=.5){
    const h=(4-i)*10,u=t-.25*(i%2),v=u+.5;
    poly([side(u,h),side(v,h),side(v,h+12),side(u,h+12)],pick(k?['#795960','#987363','#8a645a']:['#4d4355','#685463','#5b4858']),'#40384c');
    line(...side(u,h+1),...side(v,h+1),k?'#ca9f77':'#806675');
    if(i===0){const [x,y]=side(t,50);if(rand()<.62){oval(x,y-1,int(11,25),int(3,8),'#18566e');pebble(x,y-4,14,7,'#6d6260','#b4a180','#443e51')}
     rect(x-20,y+6,29,1,'#abf6e6b5')}
   }
  }
 });
}

// ---- paint.js, landscape: the bridge by the expedition gate (lines 168-193), from x = 43 to 47.5, local to tile (43, 21)
function gateBridge() {
 return sprite(320, 240, 140, 40, g => {
 const {pick,rect,line,poly,diamond}=ink(g,hashSeed('gate-bridge'));
 const P=(a,b)=>[(a-43-(b-21))*32,(a-43+b-21)*16];
 const shape=(a,b,c,d)=>[P(a,b),P(c,b),P(c,d),P(a,d)];
 const stone=['#d6ac7f','#e4bd89','#dfb489','#e9c597','#e7ba85','#d4ac88','#d9b58c'];
 const CUT=47.5;
 for(let i=0;i<21;i++){
  const a=43+i*.48,b=a+.47;
  if(a>=CUT)break;
  const pt=(v,y)=>P(v,y);
  const edge=[pt(a,24.5),pt(b,24.5)];poly([...edge, ...edge.slice().reverse().map(([x,y])=>[x,y+50])],'#967665','#6b5158');
  for(let h=0;h<50;h+=9){
   const [sx,sy]=edge[0],[dx,dy]=edge[1];
   poly([[sx,sy+h],[dx,dy+h],[dx,dy+h+9],[sx,sy+h+9]],pick(['#86605b','#8f6459','#9c7863','#8a6763']),'#644952');
   line(sx,sy+h+1,dx,dy+h+1,'#c49672')
  }
  poly(shape(a,21.5,b,24.5),pick(stone),'#855846');
  for(let j=0;j<3;j++)line(...P(a,21.5+j+.2),...P(b,21.5+j+.2),'#d69a6c');
  for(const y of [21.5,24.35]){const A=P(a,y),B=P(b,y);line(...A,...B,'#78524a',6);line(A[0],A[1]-3,B[0],B[1]-3,'#ffe5a1',3)}
 }
 for(let n=0;n<5;n++){
  if(45.2+1.63*n>=CUT)break;
  const [x,y]=P(45.2+1.63*n,24.53);
  for(let k=-18;k<=18;k++){
   const top=y+Math.round(k/2+43-Math.sqrt(18**2-k**2)*1.61);
   rect(x+k,top-3,1,6,'#664655');
   rect(x+k,top,1,6,'#c09174');
   rect(x+k,top+6,1,y+Math.ceil(k/2)+49-top-6,'#433547');
   rect(x+k,Math.round(y+k/2)+50,2,2,'#22556a')
  }
 }
 for(let n=0;n<6;n++)for(const v of [21.56,24.4]){
  if(44.3+1.7*n>=CUT)continue;
  const [x,y]=P(44.3+1.7*n,v);
  poly([[x-6,y-2],[x,y+1],[x,y-16],[x-6,y-19]],'#f1b47c','#6d4040');
  poly([[x+6,y-2],[x,y+1],[x,y-16],[x+6,y-19]],'#ae6647','#6d4040');
  diamond(x,y-18,9,5,'#ffd58c','#794039');diamond(x,y-22,4,6,'#e69e41','#7b4434')
 }
 });
}

// ---- world.js: shadow (line 13) and the tree's ground shadow (tree(), lines 53-57); meadow.js line 109: the cot's
/** `#rrggbb` with the alpha `a` (0-1) as two hex digits: the preview's globalAlpha on a solid fill. */
const withAlpha = (c, a) => c + Math.round(a * 255).toString(16).padStart(2, '0');
/** The skewed oval: canvas transform (1, .08, .35, 1) after translate(x, y), each pixel of the oval's rows mapped once. */
function skewOval(g, x, y, ox, oy, w, h, c) {
 const seen = new Set();
 g.fillStyle = c;
 const X=Math.round(ox),Y=Math.round(oy),H=Math.max(1,Math.round(h));
 for(let k=-H;k<=H;k++){
  const r=Math.round(w*Math.sqrt(1-(k/(H+.24))**2));
  for(let i=X-r;i<=X+r;i++){
   const px=Math.round(x+i+.35*(Y+k)),py=Math.round(y+.08*i+(Y+k));
   if(seen.has(`${px},${py}`))continue;
   seen.add(`${px},${py}`);g.fillRect(px,py,1,1)
  }
 }
}
/** Caps a sprite's alpha below 128, so the palette snap stipples it: a ground shadow is never solid. */
function stipple(art) {
 const { rgba } = art.ctx;
 for (let i = 3; i < rgba.length; i += 4) rgba[i] = Math.min(rgba[i], 127);
 return art;
}
/** The ground shadow `tree(x, y, type, size, narrow)` lays under a tree that is not at the back, around its trunk's foot. */
function treeShadow(size, narrow) {
 return stipple(sprite(160, 64, 40, 28, g => {
 const {oval}=ink(g,hashSeed(`meadow-tree-shadow/${narrow}/${size}`));
 const shadow=(x,y,w,h,a=.2)=>{oval(x+5,y+2,w,h,withAlpha('#281c3c',a));oval(x+2,y+1,w*.68,h*.62,withAlpha('#301e30',a))};
 const [x,y]=[0,0];
   const w=(narrow?19:46)*size;
    shadow(x,y,w*.68,w*.26,.21);
    skewOval(g,x,y,24*size,4,w,w*.39,withAlpha('#354144',.26));
 }));
}
/** meadowGround's shadow under a cot, `oval(x + 12, y + 9, 38, 15)` from the cot's preview point. */
function cotShadow() {
 return stipple(sprite(96, 40, 48, 20, g => {
 const {oval}=ink(g,hashSeed('meadow-cot-shadow'));
 oval(0,0,38,15,'#72522933');
 }));
}

// ---- camp prop frames (new)
export { cliffPiece, gateBridge, treeShadow, cotShadow };

/** A tree shadow's frame: by kind and the size in the tree's own frame name (`meadow-tree/<type>/<size>`). */
export const treeShadowFrame = treeFrame => {
  const [kind, , size] = treeFrame.split('/');
  return `meadow-tree-shadow/${kind === 'meadow-cypress' ? 'cypress' : 'tree'}/${size}`;
};
/** The cot's preview point is (5, 20) px from its head tile's north vertex (the bedroll's anchorAt), the shadow 12 and 9 on. */
const COT_SHADOW_AT = [17, 29];

/**
 * The Meadow ground decals of this module as camp prop frames, for the tree frames `treeFrames` the map places: the island
 * cliffs along its x and y edges (`island-cliff-x` hangs under a tile's y = 1 side, `island-cliff-y` under its x = 1 side),
 * the gate bridge (anchored on tile (43, 21)), a shadow for each placed tree's kind and size, and the cot shadow (anchored on
 * the bed's head tile).
 * @param {string[]} treeFrames
 */
export function renderMeadowGround(treeFrames) {
  const floor = { footprint: { w: 1, d: 1 }, layer: 'floor', walkable: true, sortY: 0 };
  const sizes = [...new Set(treeFrames.map(treeShadowFrame))].sort();
  const cot = cotShadow();
  return [
    ...[['island-cliff-x', 1], ['island-cliff-y', 0]].map(([name, k]) => {
      const art = cliffPiece(name, k);
      return spriteFrame(name, art, { ...floor, anchorAt: [art.ax, art.ay] });
    }),
    (() => { const art = gateBridge(); return spriteFrame('gate-bridge', art, { ...floor, anchorAt: [art.ax, art.ay] }); })(),
    ...sizes.map(name => {
      const [, kind, size] = name.split('/');
      const art = treeShadow(Number(size), kind === 'cypress');
      return spriteFrame(name, art, { ...floor, anchorAt: [art.ax, art.ay - 16] });
    }),
    spriteFrame('meadow-cot-shadow', cot, { ...floor, anchorAt: [cot.ax - COT_SHADOW_AT[0], cot.ay - COT_SHADOW_AT[1]] }),
  ];
}
