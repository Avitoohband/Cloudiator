// Stormglass Ridge. The spine doubles back through a thunderhead.
// Wind, quartz growth and the torn streamers all rake to screen right.
import { floor, inFrontOf, paintGround, prop, shelter } from './outside-kit.mjs';

const night='#10172b', deep='#171f3d', indigo='#243253', slate='#374f73', blue='#226fab';
const copper='#b46c3c', gold='#f2b43d', brass='#ffe195', ice='#c5ebff', spark='#e9fff3';
const seam=['#496187','#374f73','#667a9c'];
const base=[.27,'#496187',seam];
const fog=['#202947','#243253','#171f3d'];
export const surfaces={
  'stormglass-ridge':[base,[.41,'#5378a0',seam],[.53,'#667a9c',seam],[1,'#7b90ab',['#9eadc1','#667a9c','#8394a1']]],
  squall:[base,[.4,slate,seam],[.46,blue,seam],[.5,'#86bbdc',seam],[.55,indigo,fog],[.66,night,fog],[1,deep,fog,10]],
};

function thunderhead({oval,rect,int,pick},high) {
  const [a,b,c,d]=high?[indigo,slate,'#496187','#7b90ab']:[deep,'#202947',indigo,slate];
  for(let i=0;i<25;i++) {
    const x=int(-80,75), y=i*2-24+Math.abs(x)*.24, r=int(16,40);
    oval(x,y,r*1.43,r*.66,a);
    oval(x-3,y-3,r*1.3,r*.65,c);
    oval(x-1,y+2,r*1.29,r*.61,b);
    oval(x+9,y+9,r*1.16,r*.44,a);
    rect(x-r*.8,y-r*.67,r*.55,2,d);
    rect(x-r-17,y-r*.38,int(12,47),1,c);
  }
  for(let i=0;i<23;i++)rect(int(-134,84),int(14,53),int(9,52),int(1,3),pick([a,b,c]));
}

function arc({path,line,int,cross},points) {
  path(points,'#6a4fb8',9);path(points,'#44a6dc',5);path(points,spark,2);
  for(const [x,y] of points.slice(1,-1)) {
    const s=int(0,1)?1:-1;
    path([[x,y],[x+14*s,y+4],[x+19*s,y+16],[x+35*s,y+23]],'#8edcf4');
    cross(x,y,spark,3);line(x-6,y,x+6,y,ice);
  }
}

// Drop below a cut tile. Uneven faces end in long prismatic splinters.
function cliff({poly,line,int,pick},large) {
  const h=large?77:52;
  for(let i=-32;i<32;i+=8) {
    const y=13-Math.abs(i)/2,z=13-Math.abs(i+8)/2,m=int(h*.54,h);
    const tail=[i-8,y+m];
    poly([[i,y-6],[i+8,z-6],[i+8,z+m*.62],tail,[i,y+m*.45]],pick([night,indigo,deep]),night);
    poly([[i,y],[i+6,z],[i,y+m*.53],tail],i<0?slate:indigo);
    line(i+1,y,i+1,y+m*.25,pick([blue,'#5378a0',slate]),2);
    line(i,y,i+7,z,'#86bbdc',2);
  }
  poly([[-32,-1],[0,-7],[32,-1],[0,13]],'#496187');
}

function crystal({poly,line,path,cross,int},x,y,r,h,violet=false) {
  const [a,b,c,d]=violet?['#434261','#6a4fb8','#9b7ee0','#c981fc']:[indigo,blue,'#44a6dc','#8edcf4'];
  const p=(u,v)=>[x+r*u+h*.29*v,y-v*h+r*.25*u];
  const l=p(-.9,.78),m=p(-.14,.62),t=p(.12,1),e=p(.86,.73);
  poly([p(-1,0),l,t,e,p(.9,0),p(0,-.07)],a,night);
  poly([p(-.94,0),l,m,p(-.22,.01)],b);
  poly([p(-.85,.2),l,m,p(-.56,.18)],c);
  poly([m,e,p(.6,.24),p(-.11,.16)],b);
  poly([l,t,m],spark);poly([t,e,m],d);poly([p(.76,.47),e,t],c);
  path([p(-.96,.12),l,t,e],d,2);
  line(...m,...p(-.23,.06),d,2);
  line(...p(-.86,.52),...p(-.28,.57),ice,2);
  if(h>67) {
    cross(...p(-.7,.68),spark,5);
    for(let j=0;j<8;j++)line(...p(-.64,.39-j*.019),...p(-.26,.44-j*.019),int(0,2)?c:d);
  }
}

function bed(k,h,violet) {
  k.oval(4,1,58,17,'#10172b92');
  for(const [x,y,s] of [[-34,-5,.57],[7,-5,1],[-13,3,.78],[30,2,.6],[44,10,.36],[-44,11,.29],[-21,16,.21],[9,18,.33]]) {
    crystal(k,x,y,5+16*s,h*s,violet ? s>.55 : s===.57);
  }
}

function weathervane(k) {
  const {rect,diamond,line,oval,poly,path}=k;
  oval(3,0,18,7,deep);diamond(0,-6,15,8,slate,night);
  rect(-3,-83,7,78,night);rect(-2,-81,2,74,brass);
  for(const y of [-12,-25,-58,-79]) {oval(0,y,6,3,copper);oval(0,y-2,6,2,gold);}
  diamond(0,-90,6,13,gold,night);line(-5,-90,0,-102,brass,2);
  poly([[3,-76],[27,-70],[48,-74],[72,-65],[54,-66],[64,-57],[45,-60],[27,-53],[3,-58]],'#b33039',night);
  path([[3,-76],[27,-70],[48,-74],[72,-65]],'#ff9062',3);
  path([[3,-59],[29,-54],[45,-61],[63,-58]],copper,2);
  diamond(19,-65,9,5,brass);diamond(19,-65,4,3,'#bd3429');
  path([[2,-54],[26,-47],[51,-54]],'#ff9062',2);
}

function conductor(k) {
  const {oval,line,rect,path,diamond,poly,cross}=k;
  oval(9,1,82,25,'#10172b99');
  for(const [y,r] of [[-8,74],[-22,62],[-34,50],[-48,34]]) {
    oval(0,y+7,r,r*.32,night);oval(0,y+3,r,r*.32,copper);
    oval(0,y,r,r*.32,gold);oval(0,y-3,r-2,r*.32,slate);
    oval(-1,y-5,r*.76,r*.21,indigo);
    for(let i=-r+9;i<r;i+=12)rect(i,y+r*.31*Math.sqrt(1-(i/r)**2),4,4,brass);
  }
  poly([[-28,-46],[-10,-114],[10,-114],[27,-46],[0,-30]],indigo,night);
  poly([[-24,-45],[-9,-110],[-3,-85],[-6,-37]],'#667a9c');
  for(let i=0;i<6;i++) {
    const y=-56-i*8,r=25-2*i;
    oval(0,y,r,7,night);oval(0,y-3,r,6,copper);oval(-2,y-5,r-2,4,gold);
    oval(0,y-6,r-4,3,indigo);
    line(-r+4,y-6,-5,y-3,brass,2);
  }
  // Inclined meridians. Draw the far halves first, then the suspended glass.
  const ring=(tilt,t)=>[64*Math.cos(t),-151+26*Math.sin(t)+tilt*46*Math.cos(t)];
  for(const near of [false,true]) {
    for(const tilt of [-1,1]) {
      const curve=Array.from({length:51},(_,i)=>ring(tilt,Math.PI*(i/50+(near?0:1))));
      path(curve,night,10);path(curve,copper,7);path(curve,gold,4);
      path(curve.map(([x,y])=>[x-1,y-2]),brass,2);
      for(let i=0;i<51;i+=10){oval(...curve[i],5,5,copper);oval(...curve[i],3,3,brass);}
    }
    if(!near) {
      diamond(0,-153,30,65,blue,spark);
      poly([[-29,-153],[0,-216],[-3,-137]],spark);
      poly([[-3,-137],[0,-216],[28,-153]],'#6fd8cf');
      line(-3,-137,0,-95,ice,2);cross(-14,-163,spark,9);
    }
  }
  for(const s of [-1,1]){
    arc(k,[[s*113,-69],[s*88,-75],[s*97,-96],[s*74,-100],[s*64,-105]]);
    crystal(k,s*100-20,-2,15,69);
  }
}


export function scenery() {
  return [
    shelter('#6a4fb8'),prop('storm-engine',conductor,3,3,{light:{radius:5,color:'water1'}}),
    prop('gale-vane',weathervane),
    ...[124,67,96,48].map((h,i)=>prop('prism/'+i,k=>bed(k,h,i%2))),
    ...[0,1].map(i=>floor('cliff/'+i,k=>cliff(k,i))),
    ...[0,1,2,3].map(i=>floor('squall/'+i,k=>thunderhead(k,i>1))),
    // Long forked flashes break across the distant cloud layers.
    ...[
      [[-42,-56],[-3,-27],[-19,-13],[11,1],[4,13],[44,55]],
      [[60,-58],[28,-35],[33,-23],[-6,-6],[7,5],[-40,28],[-61,53]],
      [[-22,-41],[7,-19],[-2,-3],[21,14],[2,19],[28,47]],
    ].map((bolt,i)=>floor('lightning/'+i,k=>{
      const [x,y]=bolt[2],s=i===1?-1:1;
      k.path([[x,y],[x-26*s,y+9],[x-22*s,y+22],[x-47*s,y+38]],'#86bbdc',2);
      arc(k,bolt);
    })),
    ...[23,34].map((h,i)=>prop('splinter/'+i,k=>{
      k.oval(1,3,18,6,night);
      crystal(k,-5,3,8,h,i===1);
      crystal(k,7,4,5,15,i===0);
    })),
    floor('quartz-vein',({path,diamond,int,pick})=>{
      path([[-26,9],[-6,1],[-11,-5],[5,-3],[23,-12]],indigo,3);
      path([[-26,9],[-6,1],[-11,-5],[5,-3],[23,-12]],'#8edcf4');
      for(let i=0;i<7;i++)diamond(int(-26,23),int(-7,8),int(2,6),3,pick([blue,'#86bbdc',slate]),indigo);
    }),
    floor('wind',({path,rect})=>{
      path([[-64,0],[-9,0],[10,-5],[32,-5],[38,0],[38,5],[34,9],[28,9],[25,6]],'#86bbdc',2);
      rect(-33,-6,30,1,ice);rect(-19,5,36,1,ice);rect(44,3,15,1,'#86bbdc');
    }),
  ];
}

export function landscape(b,rand,gap,decals,{route,safe,searches,fightTiles}) {
  const top=[19,12];
  const width=(x,y)=>4+.48*Math.sin(x*1.4+y)+.61*Math.cos(x-y*.75);
  const drop=(x,y)=>gap(x,y)>width(x,y) && Math.hypot(x-19,y-13)>4.8 && Math.hypot(x-10,y-17)>5.5;
  const ground=paintGround(b,'stormglass-ridge','squall',drop,(x,y)=>gap(x,y)<1.66+.25*Math.sin(x-y)
    || fightTiles.some(([a,c])=>Math.hypot(x-a,y-c)<2.72));
  b.place('storm-engine',18,11);
  for(const [x,y] of [[5,20],[8,14],[11,19],[19,16],[21,22],[28,17],[25,9],[30,9],[34,3]])b.place('gale-vane',x,y);
  const clear=[...route,...searches,safe,top,...fightTiles.map(([x,y])=>[x+1,y-1])];
  const ledges=[],tails=[];
  // Lay cloudbanks from back to front below both cliffs.
  for(let n=0;n<b.width+b.height;n++)for(let x=0;x<b.width;x++){
    const y=n-x;
    if(!b.inside(x,y) || b.occupied[y][x])continue;
    const d=gap(x,y);
    if(drop(x,y)) {
      b.block(x,y);
      const margin=Math.min(x,y,37-x,31-y);
      if(margin>=2 && d>6.1 && Math.hypot(x-19,y-13)>6 && rand.chance(.24)) {
        decals.push({frame:'squall/'+rand.pick([0,1,1,2,3]),x,y});
      }
      continue;
    }
    if(drop(x+1,y) || drop(x,y+1))ledges.push({frame:'cliff/'+rand.int(0,1),x,y});
    if(d<2.08 || Math.hypot(x-6,y-29)<2.85 || Math.hypot(x-19,y-12)<2.66)continue;
    if(rand.chance(.39) && !inFrontOf(clear,x,y,112,128))b.place('prism/'+rand.int(0,3),x,y);
    else if(rand.chance(.29) && !inFrontOf(clear,x,y,51,54))b.place('splinter/'+rand.int(0,1),x,y);
    else if(rand.chance(.59))tails.push({frame:'quartz-vein',x,y});
  }
  for(const [x,y,i] of [[4,9,0],[15,4,1],[16,28,2],[25,26,1],[33,20,0]])decals.push({frame:'lightning/'+i,x,y});
  decals.push(...ledges,...tails);
  for(const [x,y] of [[3,13],[9,6],[18,5],[9,28],[16,25],[26,23],[34,16],[32,24]])decals.push({frame:'wind',x,y});
  return ground;
}
