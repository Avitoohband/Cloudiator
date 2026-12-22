// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/paint.js` (`landscape`: the
// basalt slab loop under the island's exposed south faces, lines 52-64, and the bridge by the expedition gate, lines 161-193),
// `.superpowers/design/camp-meadow/world.js` (`shadow`, line 13, and the shadow `tree()` lays under a tree that is not at the
// back, lines 53-57) and `.superpowers/design/camp-meadow/meadow.js` (`meadowGround`'s shadow under each cot, line 109).
// Meadow camp, 2.0.4, Task 6. The drawing code is copied verbatim. Edits:
// - canvas construction goes through `sprite` and `ink` from meadow-kit.mjs, and each sprite has its own seed `hashSeed(name)`
//   (the preview draws the whole landscape from one random sequence, seed 12741);
// - the slab loop runs over one tile of the edge, with staggered courses between tiles and full stones at the ends;
// - the bridge now lands on the timber dock from the approved water study (21 Dec 2026);
// - `globalAlpha` (shadows) becomes the fill colour's own alpha, and the skewed shadow's `transform(1, .08, .35, 1, 0, 0)` maps
//   each pixel of its oval rows (the pixel context has no skew); a ground shadow is a stipple, never solid, so its alpha is
//   capped below 128 before the palette snap.
// Each sprite becomes a ground decal (a walkable floor frame drawn under everyone); its origin is the anchor tile's north
// vertex, or for a shadow its tree's trunk or cot's head tile as the map places them. Output is deterministic.
import { pillar } from './meadow-structures.mjs';
import { paintBoat } from './meadow-boats.mjs';
import { hashSeed } from '../tools/random.mjs';
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- paint.js, landscape: the stacked basalt slabs on the exposed south faces (lines 52-64), one tile of an edge
/** One tile of slabs under the x = 1 (k=0) or y = 1 (k=1) side. Both runs finish at the south point. */
function cliffPiece(name, k, end = '') {
  return sprite(140, 120, 70, 8, g => {
    const { rand, int, pick, rect, line, oval, poly, pebble } = ink(g, hashSeed(name));
    const side = (t, z) => [(k ? t - 1 : 1 - t) * 32, (1 + t) * 16 + z];
    const stone = k ? ['#795960', '#987363', '#8a645a'] : ['#4d4355', '#685463', '#5b4858'];
    const first = end === 'start', last = end === 'end';
    // The grass diamond's right edge steps one column earlier than a rounded
    // line. Follow its two-pixel steps with the top course's mortar joint.
    function upperEdge(u, v, h) {
      const edge = [side(u, h)];
      if (!k && h === 0) for (let t = u; t < v; t += 1 / 16) {
        const [x, y] = side(t, h);
        edge.push([x - 1, y], [x - 1, y + 1]);
      }
      edge.push(side(v, h));
      return edge;
    }
    for (let i = 0; i < 5; i++) {
      const h = (4 - i) * 10;
      const shifted = i % 2 === 1;
      for (const t of [0, 0.5]) {
        const fill = pick(stone);
        // Each shifted course normally reaches back 1/4 tile onto its neighbour.
        // At an open end, lay a single long stone to the exact corner instead.
        if (first && shifted && t === 0.5) continue;
        const u = first && t === 0 ? 0 : t - (shifted ? 0.25 : 0);
        const v = first && shifted ? 0.75 : last && t === 0.5 ? 1 : u + 0.5;
        poly([...upperEdge(u, v, h), side(v, h + 12), side(u, h + 12)], fill, '#40384c');
        // Leave the vertical corner joint unbroken by the highlight.
        const a = first && u === 0 ? 1 / 32 : u;
        const b = last && v === 1 ? 31 / 32 : v;
        line(...side(a, h + 1), ...side(b, h + 1), k ? '#ca9f77' : '#806675');
        if (i === 0) {
          const [x, y] = side(t, 50);
          if (rand() < 0.62) {
            oval(x, y - 1, int(11, 25), int(3, 8), '#18566e');
            pebble(x, y - 4, 14, 7, '#6d6260', '#b4a180', '#443e51');
          }
          if (last && !k && t === 0.5) {
            // The shared foot needs the rock normally supplied by the next tile.
            // Paint it once, before laying the courses above it.
            const [cx, cy] = side(1, 50);
            oval(cx, cy - 1, 16, 6, '#18566e');
            pebble(cx, cy - 4, 13, 7, '#6d6260', '#b4a180', '#443e51');
          } else rect(x - 20, y + 6, 29, 1, '#abf6e6b5');
        }
      }
    }
  });
}

// ---- 21 Dec water study, preview/crossing.js, option B. Keep the study's absolute tile
// coordinates: z is measured down from the lawn. The tide meets the masonry at z = 50.
const dockPoint=(u,v,z=0)=>[Math.round((u-v)*32),Math.round((u+v)*16+z)];
const berth=dockPoint(47.22,23.2,50);
function drawCrossing(g,part){
 const {rand,int,pick,line,path,poly,diamond,rect,dot,oval}=ink(g,7632);
 const P=dockPoint;
 const slab=(a,b,c,d,z=0)=>[P(a,b,z),P(c,b,z),P(c,d,z),P(a,d,z)];
 const dark='#442938',beam='#744034',sun='#ffd191',brass='#e39b4e';
 function rope(A,B,drop=4,lit='#f7c67a'){
  const pts=Array.from({length:10},(_,i)=>{
   const t=i/9;return [A[0]+t*(B[0]-A[0]),A[1]+t*(B[1]-A[1])+4*t*(1-t)*drop]
  });
  path(pts,dark,3);path(pts,lit);
 }
 function lantern(x,y){
  rect(x-8,y-17,17,17,dark);rect(x-6,y-15,13,12,'#d27631');
  rect(x-4,y-14,8,10,'#ffcc58');rect(x-3,y-13,4,7,'#fffaaf');
  line(x+2,y-14,x+2,y-4,'#895134');
  diamond(x,y-17,11,5,'#d79544',dark);line(x-9,y-17,x,y-21,'#ffe689',2);
  diamond(x,y-23,3,4,sun,dark);rect(x-8,y-3,17,2,'#ffb654');
 }
 function pile(x,y,h,above,lamp=false){
  const s=y-above;
  rect(x-6,s,13,h+above,dark);rect(x-5,s,9,h+above-2,'#6e3830');
  rect(x-5,s,5,above+h-4,'#ac6034');line(x-5,s,x-5,y+h-9,'#efa75b',2);
  for(let k=0;k<7;k++)rect(x+int(-4,3),int(s,y+h-8),1,7,'#48273372');
  for(const v of [s+5,s+8,y+3]){
   rect(x-7,v,15,3,dark);rect(x-6,v,12,2,'#9f653a');rect(x-6,v,6,1,'#ffe294')
  }
  oval(x,s,7,4,dark);oval(x,s-1,6,3,'#e8ac62');oval(x,s-1,4,2,'#af633b');line(x-4,s-2,x,s-3,sun);
  if(lamp)lantern(x,s-1)
 }
 function span(end){
  const a=43,b=21.5,d=24.5;
  const both=['#d6ac7f','#e4bd89','#dfb489','#e9c597','#e7ba85','#d4ac88','#d9b58c'];
  for(let i=0;i<6;i++){
   for(let u=a-.32*(i%2);u<end;u+=.65){
    const v=Math.min(end,u+.65),s=Math.max(u,a),h=i*9;
    poly([P(s,d,h),P(v,d,h),P(v,d,h+9),P(s,d,h+9)],pick(['#86605b','#8f6459','#9c7863','#8a6763']),'#644952');
    line(...P(s,d,h+1),...P(v,d,h+1),'#c49672')
   }
  }
  {
   const [x,y]=P(45.22,24.5);
   for(let i=-18;i<=18;i++){
    const bottom=y+Math.round(i/2)+52,top=bottom-9-Math.round(Math.sqrt(324-i*i)*1.61);
    rect(x+i,top-4,1,7,'#553947');rect(x+i,top-2,1,6,i%7?'#d19970':'#996259');
    rect(x+i,top+4,1,bottom-top-4,'#423245');rect(x+i,bottom-4,1,5,'#1a4156')
   }
  }
  for(let t=a;t<end;t+=.475){
   const e=Math.min(end,t+.475);
   poly(slab(t,b,e,d),pick(both),'#97614d');
   line(...P(t+.04,b),...P(t+.04,d),'#ffe2a8');
   for(let k=0;k<5;k++){const [x,y]=P(t+rand()*(e-t),b+rand()*3);rect(x,y,3,1,'#ae6c4c72')}
  }
  for(const v of [b,d]){
   line(...P(a,v),...P(end,v),'#684445',5);line(...P(a,v,-2),...P(end,v,-2),'#ffe3a6',3)
  }
  for(const t of [44.26,45.74])for(const v of [21.58,24.42]){
   const [x,y]=P(t,v);pillar(g,x,y,22,.52);diamond(x,y-15,5,7,'#e99a43','#7b4434');line(x-3,y-16,x,y-20,'#ffec9d')
  }
 }

 if(part==='bridge'){
  span(46.14);
  // B. A stone abutment, a timber apron and lower boarding steps.
  const beamFace=(a,b,c,d,z,h,col)=>{
   poly([P(a,b,z),P(c,d,z),P(c,d,z+h),P(a,b,z+h)],col,dark);
   line(...P(a,b,z+1),...P(c,d,z+1),'#d38849')
  };
  beamFace(45.92,21.5,45.92,24.5,0,51,'#513949');
  for(const v of [20.87,22.24,23.82,25.14]){
   pile(...P(45.78,v,9),42,0);
   line(...P(46.29,v,41),...P(46.29,v+.48,11),dark,7);
   line(...P(46.29,v,41),...P(46.29,v+.48,11),beam,5)
  }
  beamFace(45.74,25.29,46.42,25.29,6,13,'#894631');
  for(let k=0;k<2;k++)beamFace(46.43,20.72,46.43,25.29,5+k*7,7,'#623433');
  function timber(a,c,b,d,z,n){
   for(let i=0;i<n;i++){
    const v=b+(d-b)*i/n,w=b+(d-b)*(i+1)/n;
    poly(slab(a,v,c,w,z),pick(['#bd7341','#d28c4c','#d79858','#b76c3c','#c57d44']),'#673431');
    line(...P(a,v,z-1),...P(c,v,z-1),'#ffca7c');
    for(let j=0;j<3;j++){
     const q=v+.04+rand()*(w-v-.06),t=a+rand()*(c-a)*.4;
     line(...P(t,q,z),...P(t+rand()*(c-t),q,z),'#723d2c6b')
    }
    for(const t of [a+.06,c-.07])dot(...P(t,(v+w)/2,z),dark)
   }
  }
  timber(45.72,46.43,20.71,25.29,5,19);
  for(let i=0;i<3;i++){
   const t=46.31+i*.12;
   beamFace(t+.12,22.53,t+.12,23.7,7+5*i,6,'#824533');
   timber(t,t+.12,22.53,23.7,7+5*i,4);
  }
  return;
 }
 const far=part==='dock-pennant',v=far?20.8:25.18;
 const a=P(45.83,v,-12),b=P(46.31,v,-13);
 pile(...P(45.83,v,5),46,24);rope(a,b,4);
 pile(...P(46.34,v,5),46,24,v>25);
 const post=far?21.82:24.6;
 pile(...P(46.28,post,5),far?13:46,17);
 rope(P(46.28,post,-6),P(46.34,v,-12),6);
 if(!far)return;
 // Gold-tipped harbour pennant on the taller outer mooring.
 const [xx,yy]=P(46.31,20.83);
 rect(xx-4,yy-73,8,55,dark);rect(xx-3,yy-73,5,53,'#bc7341');rect(xx-3,yy-73,2,55,'#ffd47b');
 diamond(xx,yy-75,5,8,brass,dark);
 poly([[xx+3,yy-70],[xx+18,yy-66],[xx+38,yy-66],[xx+30,yy-57],[xx+40,yy-50],[xx+16,yy-48],[xx+3,yy-52]],'#b33430',dark);
 path([[xx+3,yy-69],[xx+18,yy-65],[xx+37,yy-65]],'#ffbd62',2);
 diamond(xx+14,yy-58,5,7,'#fece63');diamond(xx+14,yy-58,2,4,'#873034');
 // A hanging brass lantern at the embarkation point.
 lantern(xx,yy-22);
}

function longboat(g){
 g.save();
 g.translate(...berth);
 paintBoat(g,'moored');
 g.restore();
 const {path}=ink(g);
 for(const [v,X,Y] of [[21.82,37,-33],[24.6,-42,1]]){
  const [x,y]=dockPoint(46.28,v,-5),u=berth[0]+X,w=berth[1]+Y;
  const pts=Array.from({length:10},(_,i)=>{const t=i/9;return [x+(u-x)*t,y+(w-y)*t+t*(1-t)*17]});
  path(pts,'#422538',3);path(pts,'#ecb86c')
 }
}

// The arch, timbers and boarding steps are one continuous ground stamp. The two
// sets of posts and the tied boat are complete objects overlapping that stamp.
function gateBridge(){
 return sprite(328,232,148,48,g=>{
  g.translate(-704,-1024); // north vertex of (43,21)
  drawCrossing(g,'bridge');
 });
}

// The three anchors are blocked tiles flanking the walkable exit. The artwork
// overhangs the sea. Lantern coordinates include the camp scene's 24px lift.
export const DOCK_PROPS = [
  { name: 'dock-pennant', x: 45, y: 20, lamp: [815,1040] },
  { name: 'dock-lantern', x: 45, y: 25, lamp: [677,1104] },
  { name: 'dock-longboat', x: 45, y: 24 },
];

export function renderDockProps() {
  return DOCK_PROPS.map(({ name, x, y, lamp }) => {
    const [u, v] = dockPoint(x, y);
    const art = sprite(320, 256, 96, 112, g => {
      g.translate(-u, -v);
      if (name === 'dock-longboat') longboat(g);
      else drawCrossing(g, name);
    });
    const dx = lamp && (lamp[0] - u) / 64;
    const dy = lamp && (lamp[1] + 24 - v) / 32;
    return spriteFrame(name, art, {
      footprint: { w: 1, d: 1 }, anchorAt: [art.ax, art.ay],
      sortY: name === 'dock-longboat' ? 96 : 48,
      ...(lamp ? { light: { color: 'fire2', radius: 1.8, at: [dx + dy, dy - dx] } } : {}),
    });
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
  const cliffs = (end = '') => [['island-cliff-x', 1], ['island-cliff-y', 0]].map(([name, k]) => {
    const art = cliffPiece(name, k, end);
    return spriteFrame(end ? `${name}-${end}` : name, art, { ...floor, anchorAt: [art.ax, art.ay] });
  });
  return [
    ...cliffs(),
    (() => { const art = gateBridge(); return spriteFrame('gate-bridge', art, { ...floor, anchorAt: [art.ax, art.ay] }); })(),
    ...sizes.map(name => {
      const [, kind, size] = name.split('/');
      const art = treeShadow(Number(size), kind === 'cypress');
      return spriteFrame(name, art, { ...floor, anchorAt: [art.ax, art.ay - 16] });
    }),
    spriteFrame('meadow-cot-shadow', cot, { ...floor, anchorAt: [cot.ax - COT_SHADOW_AT[0], cot.ay - COT_SHADOW_AT[1]] }),
    ...cliffs('start'),
    ...cliffs('end'),
  ];
}
