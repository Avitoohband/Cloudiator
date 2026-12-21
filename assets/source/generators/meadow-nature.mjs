// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/environment.js` (`leaves`,
// `treeStyle`, `hedgeStyle`) and `.superpowers/design/camp-meadow/meadow.js` (`openGrounds`, and from `meadowGround` its
// `dust` patch, the practice rings' dots, the slate steps and the wildflower patch). Meadow camp, 2.0.4, Task 4.
// The preview's drawing code is copied verbatim. Edits: canvas construction goes through `sprite` and `ink` from
// meadow-kit.mjs (Node pixel contexts, not DOM canvases), the functions are exported, and `treeStyle`'s canvas is 8 px
// taller at the top (h + 20 tall with the trunk's foot h + 9 down, not h + 12 and h + 1): with these seeds some crowns
// reach up to 3 px above the preview's canvas, which cut their tops flat. Nothing is drawn differently. The preview's
// `tree()` (world.js) adds each tree's soft ground shadow separately; it is not part of these sprites. `meadowGround` paints
// one big ground canvas from a single random sequence (seed 8855); here each of its pieces is a sprite of its own, centred on its
// preview point, with its own seed `hashSeed(name)`, like the trees (the preview seeds each tree with a random number).
// `openGrounds` is copied whole and run with recording stand-ins for its tree and bush calls, so the frames below are
// exactly the kinds, types and sizes its explicit lists use. Output is deterministic (no Math.random).
// `renderMeadowNature()` turns the sprites into camp prop frames (art only: Task 6 places them).
import { hashSeed } from '../tools/random.mjs';
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';
import { timberRun } from './meadow-furnishings.mjs';
import { fortressTower, pool } from './meadow-structures.mjs';

// ---- environment.js, lines 1-84 (verbatim)
// Standalone scenery studies. Every object has a local root at the point it touches the ground.
const leaves=[
 ['#173738','#184a3c','#226140','#397b44','#619342','#8cb348','#bfd559','#e8e580'],
 ['#193339','#194641','#1c5948','#286c50','#3f8954','#68a755','#9ccc5e','#d5e986'],
 ['#482c40','#703143','#a34339','#ca542d','#e9792d','#f79e31','#ffd663','#ffeda4'],
 ['#45243f','#643045','#923958','#c34b60','#e87779','#fa9a8c','#ffc7b4','#fff2cf'],
 ['#1b3540','#193f42','#265251','#316555','#4a8057','#65995a','#97b955','#ccdb75'],
 ['#252e3d','#324345','#345748','#487640','#729543','#a4af45','#d8ce58','#f9e888']
];
function treeStyle(id,s,seed,cypress=false){
 const w=Math.round(cypress?30*s:65*s),h=Math.round((cypress?132:124)*s),v=leaves[id];
 return sprite(w*2+12,h+20,w+6,h+9,g=>{
  const {int,rand,pick,rect,dot,oval,line,poly,path}=ink(g,seed);
  const f=h*.39,wood='#402933',lit='#b77645';
  oval(0,-1,w*.29,5,v[0]);
  for(const k of [-1,1]){
   const p=[[k*w*.25,0],[k*6,-9],[k*6,-f*.65],[k*w*.51,-f*1.61]];
   path(p,wood,5);path(p,'#73422e',3);if(k<0)path(p.map(([x,y])=>[x-2,y-1]),lit);
  }
  const d=Math.round(Math.max(4,8*s));poly([[-d-4,-1],[-d,-13],[-d+1,-f*.54],[-d,-f*1.35],[d,-f],[d-2,-12],[d+4,-2],[2,2]],'#694137',wood);
  path([[-d-1,-2],[-d+2,-16],[-d+2,-f*.67],[-d,-f*1.19]],lit,2);path([[2,-1],[d-3,-12],[3,-24],[2,-36]],wood,2);
  for(let i=0;i<9;i++){let x=int(-d+1,d-2),y=int(-30,-6);line(x,y,x-1,y-int(2,11),pick(['#492f34','#895035','#905d3b']))}
  function cloud(x,y,r,a,col){
   for(let j=0;j<22;j++){
    const q=2*Math.PI*j/22,R=r*(.78+.12*rand()),X=x+R*Math.cos(q),Y=y+R*Math.sin(q)*a;
    oval(X,Y,r*.31,r*.31*a,v[0])
   }
   oval(x,y,r*.98,r*a*.98,v[1]);
   for(let pass=0;pass<3;pass++){
    const rr=r*(1-pass*.13);
    for(let j=0;j<28;j++){
     const q=rand()*Math.PI*2,k=Math.sqrt(rand()),X=x+(Math.cos(q)*rr*.76*k)-pass*r*.12,Y=y+(Math.sin(q)*a*rr*.74*k)-pass*r*.108;
     const size=rr*(rand()*.22+.14);
     const n=Math.max(1,Math.min(6,Math.round(col+pass-(X-x)/rr-(Y-y)/rr+rand()*.95-.7)));
     oval(X,Y,size,size*a,v[n]);
     rect(X-size*.5,Y-size*a,Math.round(size*.88)+1,1,v[n+1])
    }
   }
   for(let i=0;i<r*r*.28;i++){
    const z=rand()*6.283,j=Math.sqrt(rand()),u=j*Math.sin(z),a1=j*Math.cos(z);
    let X=x+r*a1,Y=y+r*u*a;
    let n=Math.max(1,Math.min(7,Math.round(col+1+rand()*2-2*u-a1)));
    const size=int(1,3);
    rect(X,Y,size,2,v[n]);rect(X+size,Y-1,2,1,v[n]);dot(X-1,Y-1,v[Math.min(7,n+1)]);
    if(i%6===0){rect(X,Y+2,2,1,v[Math.max(0,n-2)]);dot(X-1,Y-2,v[Math.min(7,n+2)])}
   }
  }
  if(cypress){
   for(let i=0;i<12;i++){
    const y=h*(.22+i*.065),r=w*(.74-.046*i);
    cloud(int(-1,1),-y,r,1,1.75+.11*i)
   }
   poly([[-4,-h+9],[0,-h+2],[4,-h+12]],v[3]);line(-2,-h+6,0,-h+2,v[6])
  }else{
   for(const [a,b,k,c] of [[0,.36,.39,1],[-.35,.46,.48,1.45],[.42,.5,.45,1.3],[.65,.55,.26,1.9],[-.62,.57,.27,2.25],[.21,.58,.39,2.25],[-.31,.66,.44,2.6],[.43,.72,.34,1.9],[-.02,.78,.47,2.75],[-.17,.88,.22,3.6]]){
     cloud(a*w+int(-3,3),-b*h+int(-2,2),k*w,.78,c)
   }
   if(id===0||id===5)for(let i=0;i<10;i++){
    const x=int(-.61*w,.61*w),y=int(-.83*h,-.4*h);
    oval(x,y,2,2,'#863d26');rect(x-1,y-2,3,3,'#eb5b27');dot(x-1,y-2,'#ffe07c')
   }
  }
 })
}
function hedgeStyle(id,seed,flowers){
 const v=leaves[id];
 return sprite(72,48,36,36,g=>{
  const {oval,dot,rand,int,line,rect,pick}=ink(g,seed);
  oval(2,-1,31,8,'#1c383755');
  for(let i=0;i<33;i++){
   const X=int(-26,26),Y=int(-8,3)-8*(1-Math.abs(X)/26),r=int(4,8);
   oval(X,Y,r,r*.81,v[0]);oval(X-1,Y-2,r-1,r*.71,v[pick([2,3])]);oval(X-2,Y-4,r-1,r*.49,v[pick([3,4,5])]);
   line(X-3,Y-7,X-1,Y-8,v[6],2)
  }
  for(let i=0;i<39;i++){
   let x=int(-27,27),y=int(-8,5)-7*(1-Math.abs(x)/26);
   line(x,y,x-1,y-3,v[5]);line(x+1,y+1,x+3,y-2,v[4]);dot(x-1,y-4,v[6]);
   if(i%3===0&&flowers){
    let n=pick(['#ffdd88','#fff1d3','#f88361','#ed6743']);
    rect(x-1,y-7,4,3,'#a43849');rect(x-2,y-7,5,2,n);rect(x,y-8,2,4,n);dot(x,y-7,'#ffba34')
   }
  }
 })
}

// ---- meadow.js, lines 129-178 (verbatim)
function openGrounds({g,tree,bush,add,shadow,glow}){
 const {rand,pick,int,line,rect,oval}=ink(g,5913);
 const P=(u,v)=>[(u-v)*32,(u+v)*16];
 const side=(k,u,v)=>[P(u,v),P(v,u),P(46-u,v),P(v,46-u)][k];
 const rails=[0,1,2,3].map(k=>[0,1,2,3].map(i=>timberRun(k%2?1:-1,k<2,i)));
 for(let k=0;k<4;k++){
  for(let j=0;j<20;j++){
   if(k===2&&(j===9||j===10))continue;
   const [x,y]=side(k,2.95,4+j*2);
   line(x-32*(k%2?1:-1)+3,y-15,x+32*(k%2?1:-1)+4,y+16,'#38482b4f',7);
   add(rails[k][j%4],x,y,y+1,'','arena',{rail:true});
  }
  // Broken stands of trees punctuate the fence, with long open sections along the near side.
  for(const n of (k===0?[5,13,26,36,42]:k===1?[6,12,29,40]:k===2?[7,13,32,40]:[5,11,38,42])){
   for(let i=0;i<(k<2?3:2);i++){
    const [x,y]=side(k,2.2+rand()*.52,n+i*1.22);
    tree(x,y,pick([0,1,4,5,1]),pick([.73,.86,.94]),i===1&&n%2===0,true)
   }
  }
  for(let j=0;j<18;j++){
   const n=4+j*2+rand()*1.7;
   if(k===2&&Math.abs(n-23)<4)continue;
   const [x,y]=side(k,2.2,n);
   if(j%4===0)bush(x,y,j%3===0,4);
   else for(let l=0;l<12;l++){
    const u=x+int(-20,20),v=y+int(-6,6);
    line(u,v,u-int(-2,2),v-int(1,6),'#5e7734')
   }
  }
 }
 const watch=fortressTower(false);
 for(const [a,b] of [[3.1,3.1],[3.1,42.7],[42.7,3.1]]){
  const [x,y]=P(a,b);shadow(x,y,43,17);add(watch,x,y,y+13,'watch','gate')
 }
 // Keep the brightly coloured signature trees. Concentrate shade in the corners.
 for(const [x,y,t,s,n] of [
  [-20,205,3,1.16],[-102,245,1,.84],[109,225,4,.94],[161,250,0,.92,1],[243,326,2,.9],
  [-801,659,0,1.01],[-898,634,1,1.01],[-932,677,4,1],[-1051,699,3,.91],[-1110,772,5,1.08],
  [-601,719,3,.94],[-893,748,1,.91,1],
  [521,761,2,1.04],[638,742,1,.95],[826,750,4,.97],[876,737,0,1.1],[1054,701,3,1],[1011,784,4,.87,1],[1160,713,0,.98],[994,871,1,.83],
  [-358,1167,1,.88],[-282,1212,5,1.05],[-160,1301,0,1.14],[-24,1327,4,1.15],[139,1326,0,1.05],[229,1231,1,1.04],[139,1167,3,1],[326,1179,4,.92,1],
  [333,1118,0,.93],[34,1241,5,.9],[-947,806,4,.8,1],[-12,1150,1,.9,1]
 ]){
  tree(x,y,t,s,!!n);
  if(x%3===0)bush(x+int(-25,25),y+6,true,1)
 }
 for(const [x,y] of [[-617,686],[-887,680],[742,753],[-937,798],[171,1174],[112,1176],[-304,1213],[407,307],[-560,739],[549,770],[-456,1170],[-459,1161],[-90,243]])bush(x,y,true,4);
 const spring=pool();shadow(0,332,80,38,.16);add(spring,0,332,343,'spring','market');
 glow(0,315,82,'water')
}

// ---- meadowGround's pieces (meadow.js lines 86-99, 104-107, 113-118 and 122-126 verbatim, each wrapped in a sprite)
/** A worn dust patch `dust(x, y, w, h, kind)` centred on the sprite's origin; `ring` adds a sparring ring's dots. */
function dustPatch(name, w, h, kind, ring) {
 const X = Math.ceil(w * 1.27) + 3, Y = Math.ceil(h * 1.27) + 3;
 return sprite(2 * X + 1, 2 * Y + 1, X, Y, g => {
 const {rand,int,pick,rect,poly}=ink(g,hashSeed(name));
 const [x,y]=[0,0];
 function dust(x,y,w,h,kind=0){
  for(const [s,c] of [[1.12,'#a2a858'],[1.04,'#c2a564'],[.96,kind?'#d7a164':'#c19e5f'],[.88,kind?'#e3af73':'#cab573']]){
   const pts=[];
   for(let k=0;k<76;k++){
    const a=k*Math.PI/38,d=.97+rand()*.09+.043*Math.cos(5*a)-.03*Math.sin(7*a);
    pts.push([x+w*d*s*Math.cos(a),y+h*s*d*Math.sin(a)])
   }
   poly(pts,c)
  }
  for(let i=0;i<w*h*.075;i++){
   const f=rand()*6.283,d=Math.sqrt(rand()),a=x+w*Math.cos(f)*d,b=y+h*Math.sin(f)*d;
   rect(a,b,int(1,5),1,pick(['#ffc98277','#7d623938','#91563447','#fff0af71']))
  }
 }
 dust(x,y,w,h,kind);
 if(ring){
  for(let j=0;j<172;j++){
   const a=j*Math.PI/86;
   rect(x+Math.cos(a)*63,y+Math.sin(a)*31,2,1,'#ffda98')
  }
 }
 });
}
/** Five slate steps from the sprite's origin (the first step), running down and left (`dir` 1) or down and right (−1). */
function slateSteps(name, dir) {
 return sprite(116, 58, dir > 0 ? 88 : 28, 10, g => {
 const {int,pick,line,poly}=ink(g,hashSeed(name));
 const [x,y]=[0,0];
  for(let j=0;j<5;j++){
   const t=j*16,px=x+dir*(int(-4,4)-t),py=y+t*.5;
   const pts=[[-16,-4],[-7,-8],[8,-4],[19,4],[8,10],[-9,4]].map(([a,b])=>[px+a*dir,py+b]);
   poly(pts.map(([a,b])=>[a,b+2]),'#86634b');poly(pts,pick(['#cea678','#e4c38c','#e1bd8d']),'#a17f59');
   line(...pts[0],...pts[1],'#ffe1a6')
  }
 });
}
/** A wildflower patch `w` px in radius around the sprite's origin. */
function wildflowers(name, w) {
 return sprite(2 * w + 12, Math.ceil(.9 * w) + 14, w + 6, Math.ceil(.45 * w) + 9, g => {
 const {rand,pick,rect,line,dot}=ink(g,hashSeed(name));
 const [x,y]=[0,0];
  for(let n=0;n<47;n++){
   const a=rand()*6.28,len=rand()*w,px=x+Math.sin(a)*len,py=y+Math.cos(a)*len*.45;
   line(px,py,px-1,py-4,'#66833b');line(px+1,py,px+3,py-3,'#70973f');
   if(n%4===0){rect(px-2,py-6,3,2,pick(['#ffdf61','#fff5c0','#f5a366']));dot(px-1,py-6,'#ffe7a0')}
  }
 });
}

// ---- camp prop frames (new)
export { leaves, treeStyle, hedgeStyle, openGrounds, dustPatch, slateSteps, wildflowers };

/** A tree's size, rounded to the nearest of 0.8, 0.9, 1.0 and 1.1 (half-way rounds up), as in its frame name. */
export const treeSize = s => Math.min(1.1, Math.max(0.8, Math.round(s * 10) / 10));
/** The wildflower patch sizes; a patch of the preview's radius w uses the nearest (half-way rounds up). */
export const FLOWER_SIZES = [60, 90, 120];
const flowerFrame = w => `meadow-flowers/${Math.min(2, Math.max(0, Math.round((w - 60) / 30)))}`;

/**
 * The trees and bushes of the preview's explicit lists (`openGrounds`: the stands outside the fence, the corner and
 * signature trees, the bushes), as preview screen points (the trunk's foot) with the frame each uses, in the preview's order.
 * The random groves and the outer forest are not in them.
 */
export function meadowGreenery() {
  const list = [];
  const tree = (x, y, type = 0, size = 1, narrow = false) => { list.push({ x, y, frame: `meadow-${narrow ? 'cypress' : 'tree'}/${type}/${treeSize(size).toFixed(1)}` }); };
  const bush = (x, y, flower = true, palette = 0) => { list.push({ x, y, frame: `meadow-bush/${palette}/${flower ? 1 : 0}` }); };
  const ignore = () => {};
  sprite(1, 1, 0, 0, g => openGrounds({ g, tree, bush, add: ignore, shadow: ignore, glow: ignore }));
  return list;
}

/**
 * meadowGround's decals as preview screen points with their frames, in its painting order: the training yard, the four
 * practice dusts (left of each target, `archeryLine` x − 31), the two sparring rings, the eight slate step runs (the first
 * step's point; `meadow-steps-sw` runs down and left, `dir` 1) and the 21 wildflower patches (by radius).
 */
export function meadowGroundDecals() {
  const archeryLine = [[-666,492],[-528,430],[-408,480],[-267,484]];
  const steps = [[392,403,1],[627,476,1],[803,607,1],[-365,328,1],[-730,727,-1],[-511,775,-1],[-177,1117,1],[785,860,1]];
  const flowers = [[-551,647,109],[586,743,129],[119,1077,76],[-787,567,110],[-807,929,66],[-46,1139,66],[810,730,109],[-201,913,57],[504,848,80],[-109,306,54],[208,349,105],[-549,945,36],[-871,759,57],[-1094,742,118],[290,882,53],[-415,871,49],[122,939,54],[154,532,48],[418,569,46],[944,677,110],[-517,295,74]];
  return [
    { x: -275, y: 373, frame: 'meadow-yard' },
    ...archeryLine.map(([x, y]) => ({ x: x - 31, y, frame: 'meadow-dust' })),
    ...[[-602, 573], [-427, 576]].map(([x, y]) => ({ x, y, frame: 'meadow-ring' })),
    ...steps.map(([x, y, dir]) => ({ x, y, frame: dir > 0 ? 'meadow-steps-sw' : 'meadow-steps-se' })),
    ...flowers.map(([x, y, w]) => ({ x, y, frame: flowerFrame(w) })),
  ];
}

/** A tree, cypress or bush frame from its name; seeded by its name. */
function greenery(name) {
  const [kind, a, b] = name.split('/');
  const art = kind === 'meadow-bush' ? hedgeStyle(Number(a), hashSeed(name), b === '1') : treeStyle(Number(a), Number(b), hashSeed(name), kind === 'meadow-cypress');
  return spriteFrame(name, art, { footprint: { w: 1, d: 1 }, anchorAt: [art.ax, art.ay - 16], occludes: true });
}
/** A ground decal: centred on its tile's centre, a walkable floor prop drawn under everyone. */
const decal = (name, art) => spriteFrame(name, art, { footprint: { w: 1, d: 1 }, anchorAt: [art.ax, art.ay - 16], layer: 'floor', walkable: true, sortY: 0 });

/** The decal sprites by frame name. */
export const DECALS = {
  'meadow-flowers/0': () => wildflowers('meadow-flowers/0', FLOWER_SIZES[0]),
  'meadow-flowers/1': () => wildflowers('meadow-flowers/1', FLOWER_SIZES[1]),
  'meadow-flowers/2': () => wildflowers('meadow-flowers/2', FLOWER_SIZES[2]),
  'meadow-steps-se': () => slateSteps('meadow-steps-se', -1),
  'meadow-steps-sw': () => slateSteps('meadow-steps-sw', 1),
  'meadow-yard': () => dustPatch('meadow-yard', 208, 95, 1, false),
  'meadow-dust': () => dustPatch('meadow-dust', 65, 28, 1, false),
  'meadow-ring': () => dustPatch('meadow-ring', 79, 38, 1, true),
};

/**
 * The Meadow trees, cypresses and bushes (one frame for each kind, type and size `meadowGreenery()` uses, by name) and
 * the ground decals, as camp prop frames. Trees and bushes stand on their tile's centre (the sprite's origin, the trunk's
 * foot, is 16 px below the north vertex) and occlude.
 */
export function renderMeadowNature() {
  const names = [...new Set(meadowGreenery().map(p => p.frame))].sort();
  return [...names.map(greenery), ...Object.entries(DECALS).map(([name, art]) => decal(name, art()))];
}
