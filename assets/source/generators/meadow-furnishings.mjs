// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/furnishings.js` (`timberRun`,
// `cotStyle`, `boundDummy`). Meadow camp, 2.0.4, Task 4.
// The preview's drawing code is copied verbatim. Edits: canvas construction goes through `sprite` and `ink` from
// meadow-kit.mjs (Node pixel contexts, not DOM canvases), and the functions are exported. Every seed is fixed in the
// preview code (no Math.random), so the output is deterministic. `halfRun()` and `renderMeadowFurnishings()` are new: they
// cut a timber run to the half run one fence tile shows, and turn the sprites into camp prop frames (art only: Task 6
// places the rails; this task's frames replace today's palisade, beds and dummies in place). Task 6 added `spanRun()`, the
// open run's other, post-less half (`rail-*-span`), so the near rail has the preview's post every second tile.
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- furnishings.js, lines 1-144 (verbatim)
// Hand-drawn pieces for the meadow. Shared timber, woven cloth and worn brass palette.
function timberRun(sign,closed,seed){
 return sprite(84,91,42,68,g=>{
  const {int,pick,line,poly,rect,oval,diamond,dot}=ink(g,483+seed*13);
  const p=(t,h)=>[sign*t,t*.5-h],dark='#4e332b',light='#e2a658';
  function beam(top,d,c,b){
   poly([p(-32,top),p(32,top),p(32,top-d),p(-32,top-d)],c,dark);
   line(...p(-32,top-1),...p(32,top-1),b)
  }
  if(closed){
   for(let a=-31;a<32;a+=8){
    const h=int(24,30),x=sign*a,y=a*.5;
    poly([p(a,0),p(a,h),p(a+3,h+5),p(a+6,h),p(a+6,0)],pick(['#945433','#aa683b','#b07342','#9c5b36']),dark);
    line(...p(a+1,1),...p(a+1,h),light);line(...p(a+5,2),...p(a+5,h-2),'#77432c');
    line(...p(a+1,h),...p(a+3,h+4),'#ffdc8b');line(...p(a+3,h+3),...p(a+5,h-1),'#c58b4d');
    line(...p(a+3,int(1,6)),...p(a+3,int(13,21)),'#7443338a');
    dot(...p(a+3,17),'#815038')
   }
   beam(20,5,'#7e472c','#c9854a');beam(6,4,'#814832','#c08b49')
  }else{
   beam(21,5,'#9d6134','#ffc371');beam(10,5,'#894e32','#dda455');
   for(let j=0;j<9;j++){const t=int(-31,26);line(...p(t,j%2?18:7),...p(t+int(2,6),j%2?18:7),'#693a2c90')}
  }
  for(const t of closed?[-31,1]:[-31]){
   const [x,y]=p(t,0),h=closed?39:29;
   rect(x-4,y-h,9,h+3,dark);rect(x-3,y-h+1,6,h+1,'#97522f');rect(x-3,y-h+1,3,h,'#bf7942');
   line(x-3,y-h,x-3,y-3,'#ecae5d');line(x+2,y-6,x+2,y-h+3,'#663728');
   diamond(x,y-h+1,5,3,'#f8be79',dark);line(x-1,y-h,x+2,y-h+1,'#b87943');
   for(const h1 of [19,7]){
    rect(x-4,y-h1-1,9,3,'#60352a');rect(x-3,y-h1,6,1,'#d89d58');dot(x-1,y-h1,'#ffe092')
   }
   oval(x,y+2,6,2,'#59483078')
  }
  for(let j=0;j<16;j++){
   const a=int(-31,32),x=sign*a,y=a*.5+int(-1,4);
   line(x,y,x+pick([-2,1,0]),y-int(1,5),pick(['#567034','#859938','#c9d156','#6c8d3f']));
   if(int(0,10)===0)rect(x-1,y-4,2,2,'#ffe696')
  }
 })
}
function cotStyle(id,cover=false){
 return sprite(106,84,42,49,g=>{
  const {line,poly,rect,diamond,dot,oval}=ink(g),dark='#49282a',wood='#9f5536',edge='#e39955';
  const P=(u,v,h=0)=>[12+u-v,-2+(u+v)/2-h];
  const flat=(u,v,a,b,h,c,e)=>poly([P(u,v,h),P(a,v,h),P(a,b,h),P(u,b,h)],c,e);
  const band=(u,h,c,w=1)=>line(...P(u,-12,h),...P(u,12,h),c,w);
  const post=(u,v,h)=>{
   const [x,y]=P(u,v);
   rect(x-3,y-h,7,h+12,dark);rect(x-2,y-h,5,h+10,wood);
   rect(x-2,y-h,2,h+9,edge);rect(x+1,y-h+2,1,h+8,'#6f382d');
   diamond(x,y-h,4,2,'#ffcc7f',dark);rect(x-2,y-h+3,5,2,'#553134');dot(x-1,y-h+3,'#e3ab55')
  };
  const [deep,mid,lit,thread]=[
   ['#21414b','#29645e','#408879','#e2c288'],
   ['#652d30','#a04438','#c66041','#ffe195'],
   ['#413854','#584960','#80627a','#eac591']
  ][id];
  if(!cover){
   oval(14,10,36,12,'#4a353653');
   post(-26,-13,14);post(26,-13,6);
   for(let v=-12;v<=12;v+=6){
    const [x,y]=P(-26,v);rect(x-3,y-12,7,19,dark);rect(x-2,y-11,5,16,wood);
    line(x-2,y-10,x-2,y,edge)
   }
   line(...P(-26,-13,13),...P(-26,13,13),dark,5);band(-26,14,edge,2);
   flat(-26,-13,26,13,-2,wood,dark);
   const side=(a,b,c,d)=>{
    poly([P(a,b,-1),P(a,b,-8),P(c,d,-8),P(c,d,-1)],wood,dark);
    line(...P(a,b,-2),...P(c,d,-2),edge);
    line(...P(a,b,-6),...P(c,d,-6),'#77392b')
   };
   side(-26,13,26,13);side(26,13,26,-13);
   flat(-25,-12,25,12,1,'#af8559',dark);
   flat(-25,-12,25,12,3,'#e3bd88','#8c5834');flat(-24,-11,24,10,3,'#f2d4a2');
   flat(-22,-10,-8,9,4,'#ac7852');
   flat(-22,-10,-9,10,6,'#fff0cd','#a87959');flat(-21,-8,-10,8,6,'#fff8db');
   band(-10,5,'#ddb982');line(...P(-21,9,6),...P(-11,9,6),'#ffd998');
   post(-26,13,13);post(26,-13,5);post(26,13,6);
   for(let v=-10;v<13;v+=6)dot(...P(26,v,-4),'#ffdc87')
  }
  const start=cover?5:2,raise=cover?7:4;
  flat(start,-12,24,12,raise,mid,deep);
  // Folded end and narrow woven stripes hang over the wooden rails.
  poly([P(start,12,raise),P(23,12,raise),P(23,12,-6),P(start,12,-6)],deep,dark);
  poly([P(24,12,raise),P(24,-12,raise),P(24,-12,-4),P(24,12,-4)],deep,dark);
  line(...P(start,12,raise),...P(23,12,raise),lit,2);
  for(const u of [start+2,start+4,17,20]){
   const c=u===20||u===start+2?thread:lit;band(u,raise,c);
   line(...P(u,12,raise-1),...P(u,12,-5),u===20||u===start+2?'#c99560':mid)
  }
  band(start,raise+1,deep,3);band(start,raise+2,lit,1);
  for(const v of [-8,0,8]){
   const [x,y]=P(10,v,raise);
   diamond(x,y,3,2,deep);diamond(x,y-1,2,1,lit)
  }
  for(let i=0;i<8;i++){
   const [x,y]=P(24,10-i*3,-4);rect(x,y,1,3,i%2?thread:mid)
  }
  post(26,13,6)
 })
}
function boundDummy(id){
 return sprite(80,90,40,74,g=>{
  const {line,rect,oval,path,poly,dot,int,pick}=ink(g,4401+id);
  const edge='#4b2d2a',grain='#b46c3c',wheat='#efbd56',rope='#76432d';
  const accent=id%2?'#2d6665':'#a7362f',hi=id%2?'#68b19b':'#ec6841';
  oval(1,0,19,6,'#30213454');oval(1,0,13,4,'#2f201861');
  function log(x,y,a,b,w){
   line(x,y,a,b,edge,w+2);line(x,y,a,b,grain,w);line(x,y-1,a,b-1,'#f4b85b',1)
  }
  log(-10,-6,13,5,5);log(12,-5,-13,6,5);log(0,-3,0,-47,6);
  for(const s of [-1,1])log(0,-12,s*10,3,3);
  for(const d of [0,3])rect(-4,-15+d,9,2,rope);
  log(-23,-39,22,-32,6);
  for(let s of [-1,1]){
   const x=s*16,y=-36+s*3;
   for(let j=0;j<11;j++){
    const h=int(-5,4);
    line(x-s*6,y+h,x+s*int(5,11),y+h+int(-3,3),pick(['#9b542e',wheat,'#ffdb80','#c7893b']))
   }
   rect(x-1,y-5,3,11,rope);rect(x,y-4,1,8,'#edb460');
   rect(x+s*3-1,y-4,3,10,edge);rect(x+s*3,y-3,1,8,'#cb8846')
  }
  for(let j=0;j<28;j++){
   const x=int(-8,8);
   line(x,-29,x+int(-2,2),-int(12,19),pick(['#995330','#c67e35',wheat,'#ffdb80']))
  }
  poly([[-10,-40],[3,-42],[12,-37],[9,-20],[2,-17],[-8,-20],[-11,-31]],'#945833',edge);
  poly([[-10,-39],[1,-41],[6,-37],[4,-20],[-8,-21]],'#c78647','#82412a');
  for(const y of [-23,-20]){line(-8,y,8,y+1,edge,2);line(-8,y-1,8,y,'#e9ac58')}
  // A face-on leather target is laced to the side presented to the trainee.
  for(const [w,h,c] of [[10,11,edge],[9,10,'#d59852'],[8,9,'#ffd890'],[7,8,accent],[5,6,'#fff2bf'],[3,4,accent],[1,2,hi]])oval(-4,-31,w,h,c);
  for(const [x,y] of [[-12,-35],[3,-35],[-10,-24],[1,-24]])dot(x,y,'#fff5a2');
  for(let i=0;i<12;i++){
   const x=int(-6,6);line(x,-49,x+int(-3,2),-int(55,61),pick(['#aa6429','#d28a33','#ffd673']))
  }
  oval(0,-48,8,9,edge);oval(0,-48,7,8,'#c18144');oval(-2,-49,5,6,'#f8c76d');
  line(-4,-52,1,-53,'#ffe6a3',2);line(-7,-46,6,-44,'#a26336');
  line(-4,-47,-4,-44,'#683c36',2);line(0,-47,0,-44,'#683c36',2);
  path([[-8,-54],[1,-55],[7,-53]],edge,4);line(-7,-54,6,-54,accent,3);
  line(-7,-55,4,-55,hi);line(7,-54,12,-49,accent,2);
  line(-6,-41,6,-41,edge,3);line(-5,-41,5,-41,'#f1a945')
 })
}

// ---- camp prop frames (new)
export { timberRun, cotStyle, boundDummy };

/**
 * The height of the closed palisade's top beam above its run line (`beam(20, 5, …)` in `timberRun`): its top row. The
 * Christmas lights hang along it (christmas.mjs).
 */
export const TOP_BEAM = 20;
/** The dummy's leather target: the centre of its rings (`oval(-4, -31, …)` in `boundDummy`), from the sprite's origin. */
export const DUMMY_TARGET = [-4, -31];
/**
 * How far the dummy's art stands left of its tile's centre, less 2 px down: the preview (`meadowPose`) stands a trainee
 * 42 px left of the dummy, 32 px at full reach, and 2 px higher; the game's dummy tile (x + 1, y − 1) is 64 px right of the
 * practice station on the same row. 22 would copy the trainee at rest; the strike test (tests/assets/meadow-art.test.ts)
 * tunes it so the furthest practice strike reaches the leather target. Tuned to 34: the furthest strike (practice frame 2,
 * a low follow-through) comes within 3 px of the target's lowest ring for 33 to 43; 34 stands the dummy 30 px right of the
 * trainee, next to the preview's 32, and brings the chest-height wind-up (frame 1) 1 px nearer than 33 does.
 */
export const DUMMY_SHIFT = 34;

/**
 * A timber run cut to the half run t ∈ [−32, 0) that one fence tile shows, with its post at t = −31 kept whole (the post,
 * its cap and its foot shadow reach 5 px further back, to t = −37, where the tile behind draws the same post's other side
 * or, for a rail, only the beams). Neighbouring tiles join at t = 0: the tile in front starts there with its own post.
 * Sign +1 runs along x, −1 along y. The run's line is the tile's middle line, where today's palisade stood.
 */
function halfRun(sign, closed, seed) {
  const art = timberRun(sign, closed, seed);
  const { rgba, canvas: { width, height } } = art.ctx;
  for (let x = 0; x < width; x += 1) {
    const t = sign * (x - art.ax);
    if (t >= -37 && t < 0) continue;
    for (let y = 0; y < height; y += 1) rgba.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  return art;
}
export { halfRun };

/**
 * The open run's post-less half, t ∈ [0, 32) (controller ruling 6, 21 Dec 2026): the preview's open run is 64 px with one post,
 * so a near rail alternates `rail-*` (the post half) and this span, and has the preview's post every second tile.
 */
function spanRun(sign, seed) {
  const art = timberRun(sign, false, seed);
  const { rgba, canvas: { width, height } } = art.ctx;
  for (let x = 0; x < width; x += 1) {
    const t = sign * (x - art.ax);
    if (t >= 0 && t < 32) continue;
    for (let y = 0; y < height; y += 1) rgba.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  return art;
}

/**
 * One fence tile. The run's t = 0 point (the sprite's origin) is the far end of the tile's middle line: g(1, 0.5) along x,
 * g(0.5, 1) along y, 16 px across and 24 px below the north vertex; so `anchorAt` is the origin less (±16, 24).
 */
const fence = (name, sign, closed) => spriteFrame(name, halfRun(sign, closed, 0), { footprint: { w: 1, d: 1 }, anchorAt: [42 - sign * 16, 68 - 24], occludes: true });
/** The rail's span tile: the run's half t ∈ [0, 32), whose tile's north vertex lies one tile (±32, 16) further along the run. */
const span = (name, sign) => spriteFrame(name, spanRun(sign, 0), { footprint: { w: 1, d: 1 }, anchorAt: [42 + sign * 16, 68 - 24 + 16], occludes: true });
/** A cot or its blanket: 2 × 1 along x, a walkable floor prop. The preview's sleeper (cot point − (5, 4)) is the head tile's centre. */
const cot = (name, id, cover) => spriteFrame(name, cotStyle(id, cover), { footprint: { w: 2, d: 1 }, anchorAt: [37, 29], layer: 'floor', walkable: true, sortY: 0 });
/**
 * A straw dummy on the tile up and right of its practice station (x + 1, y − 1); it does not hide anyone. Drawn DUMMY_SHIFT to
 * the left, its feet stand 30 px right of the station's and 2 px lower, so it sorts at its tile's centre row (sortY 16, the
 * station's own row) and the gladiator striking it draws in front, as in the preview; the default (32) drew it over the sword.
 */
const dummy = (name, id) => spriteFrame(name, boundDummy(id), { footprint: { w: 1, d: 1 }, anchorAt: [40 + DUMMY_SHIFT, 56], sortY: 16 });

/**
 * The Meadow fence, cots, blankets and dummies as camp prop frames. `palisade-*` (the far, closed fence) and `rail-*` (the
 * near, open one) are one tile of a run each (`rail-*-span` the open run's post-less tile); the blankets (`bedroll-*-cover`) are drawn over a sleeper's legs (Task 7).
 * `dummy-crimson` and `dummy-teal` are the preview's targets 0 and 1.
 */
export function renderMeadowFurnishings() {
  return [
    fence('palisade-x', 1, true),
    fence('palisade-y', -1, true),
    fence('rail-x', 1, false),
    fence('rail-y', -1, false),
    span('rail-x-span', 1),
    span('rail-y-span', -1),
    cot('bedroll-teal', 0, false),
    cot('bedroll-crimson', 1, false),
    cot('bedroll-teal-cover', 0, true),
    cot('bedroll-crimson-cover', 1, true),
    dummy('dummy-crimson', 0),
    dummy('dummy-teal', 1),
  ];
}
