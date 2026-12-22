// Skychain Bastion. Four halls inside a suspended keep surround the
// great bell shaft. Bridges and hanging chains trace different arcs.
import { floor, prop, shelter } from './outside-kit.mjs';
import { back, backToFront, edges, face, masonry, rim, slab, stone } from './dungeon-kit.mjs';

const night='#10172b', navy='#171f3d', ink='#243253', slate='#374f73', dusk='#496187';
const azure='#226fab', sky='#44a6dc', frost='#8edcf4', snow='#eef4f7';
const plum='#434261', violet='#6a4fb8', lilac='#9b7ee0', copper='#b46c3c', gold='#f2b43d', light='#ffe48f';
const basalt=[night,ink,slate,dusk], marble=[ink,dusk,'#7b90ab','#bccad3'], gilt=[night,'#93552a',gold,light];

function carpet(k) {
  k.rect(-32,-16,64,32,'#434261');
  k.diamond(0,0,30,15,violet);
  k.diamond(0,0,22,11,'#434261',lilac);
  k.diamond(0,0,16,8,violet);k.diamond(0,0,6,3,lilac);
}

export const surfaces={
  shaft:[[1,navy,[navy,navy,ink],6]],
  gallery:k=>{
    slab(k,marble);
    k.diamond(0,0,16,8,'#7b90ab',dusk);
    k.diamond(0,0,6,3,'#bccad3');
  },
  velvet:carpet,
  span:k=>{
    slab(k,basalt);
    for(const x of [-1,1])for(const y of [-1,1]) {
      k.line(0,12*y,x*25,0,gold,2);
      k.line(0,9*y,x*19,0,dusk);
    }
    k.diamond(0,0,8,4,sky,ink);
  },
};

function lancet(k,s) {
  const {line,poly,path,diamond,oval}=k,p=face(s);
  masonry(k,p,64,128,basalt,16);
  for(const [w,c] of [[54,night],[49,dusk],[45,navy],[40,azure]]) {
    poly([p(-w,13),p(-w,75),p(-w*.65,75+w*.68),p(0,75+w),p(w*.65,75+w*.68),p(w,75),p(w,13)],c);
  }
  // Leaded glass, a star over three lances.
  for(const x of [-26,0,26]) {
    poly([p(x-10,17),p(x-10,61),p(x,76),p(x+10,61),p(x+10,17)],sky,night);
    path([p(x-6,18),p(x-6,59),p(x,69),p(x+7,59)],frost,3);
    for(let j=25;j<65;j+=16)poly([p(x,j-9),p(x-8,j),p(x,j+9),p(x+8,j)],j===41?gold:lilac,ink);
    line(...p(x-13,13),...p(x-13,67),ink,3);
  }
  for(const [w,c] of [[29,night],[26,gold],[22,azure],[18,violet]]) {
    poly(Array.from({length:16},(_,i)=>p(Math.cos(i*Math.PI/8)*w,87+Math.sin(i*Math.PI/8)*w)),c);
  }
  poly(Array.from({length:16},(_,i)=>{
    const r=i%2?8:i%4?14:24;
    return p(r*Math.cos(i*Math.PI/8),87+r*Math.sin(i*Math.PI/8));
  }),light,night);
  diamond(...p(0,87),5,9,snow);
  for(const x of [-59,59]){
    line(...p(x,0),...p(x,143),night,11);line(...p(x,0),...p(x,143),dusk,6);
    for(const y of [13,69,125,139])oval(...p(x,y),7,3,gold);
    diamond(...p(x,151),6,12,light,night);
  }
  line(...p(-53,7),...p(53,7),gold,3);
}

function cable(k,start,end,n,bow) {
  const {path,line}=k;
  const p=t=>[start[0]+(end[0]-start[0])*t,start[1]+(end[1]-start[1])*t+4*t*(1-t)*bow];
  for(let i=0;i<n;i++) {
    const [x,y]=p(i/n),[u,v]=p((i+1)/n);
    const angle=Math.atan2(v-y,u-x);
    const edge=Array.from({length:17},(_,j)=>{
      const a=(Math.hypot(u-x,v-y)*.65+3)*Math.cos(j*Math.PI/8),b=(i%2?3:7)*Math.sin(j*Math.PI/8);
      return [(x+u)/2+a*Math.cos(angle)-b*Math.sin(angle),(y+v)/2+a*Math.sin(angle)+b*Math.cos(angle)];
    });
    path(edge,night,8);path(edge,slate,5);path(edge.slice(8),i%4===0?gold:'#bccad3',2);
    line(x,y-1,x+2,y-1,snow,2);
  }
}

function bell(k) {
  const {line,oval,poly,path,diamond}=k;
  for(const s of [-1,1]) {
    cable(k,[s*199,-106],[s*22,-166],10,34);
    cable(k,[s*164,36],[s*22,-166],12,58);
  }
  oval(0,-165,24,26,night);oval(0,-165,19,22,gold);oval(0,-165,12,15,night);
  for(const [w,c] of [[64,night],[60,copper],[50,gold]]) {
    poly([[-w,-35],[-w*.64,-68],[-w*.58,-116],[-w*.36,-136],[0,-149],
      [w*.36,-136],[w*.58,-116],[w*.64,-68],[w,-35]],c);
  }
  poly([[22,-129],[34,-110],[38,-68],[58,-36],[6,-36],[12,-95]],'#93552a');
  path([[-19,-126],[-26,-108],[-28,-69],[-38,-52]],light,6);
  for(const [h,r] of [[-134,31],[-117,36],[-66,41],[-48,54]]) {
    line(-r,h,r,h,night,8);line(-r,h-1,r,h-1,copper,5);line(-r,h-2,r,h-2,light,2);
  }
  diamond(0,-91,19,27,navy,night);diamond(0,-91,14,20,azure,gold);diamond(0,-91,7,13,frost);
  oval(0,-33,66,20,night);oval(0,-34,65,17,light);oval(0,-30,59,14,copper);
  oval(0,-28,53,10,night);oval(0,-23,14,17,copper);oval(-4,-27,9,11,gold);
}

function throne(k) {
  const {oval,poly,rect,diamond,path,line}=k;
  oval(1,4,146,44,'#10172b88');
  for(let j=0;j<4;j++)stone(k,0,1-j*10,117-j*8,10,j===2?gilt:marble);
  for(const s of [-1,1]) {
    const p=(x,y)=>[s*x,-y];
    for(let i=0;i<7;i++) {
      const h=201-20*i,v=143-i*7;
      const chain=[p(24,122-i*12),p(v-32,h-31),p(v,h),p(v-11,h-40),p(53,82-i*10)];
      poly(chain,night,night);
      poly([p(23,118-i*12),p(v-32,h-33),p(v-4,h-10),p(v-15,h-40),p(47,82-i*10)],i<2?gold:'#bccad3');
      line(...p(47,104-i*12),...p(v-14,h-33),i<2?light:snow,3);
    }
    for(let j=0;j<7;j++)stone(k,s*61,-38-j*13,16,13,j%3?basalt:gilt);
    diamond(...p(61,148),13,25,gold,night);diamond(...p(61,148),7,17,azure);
  }
  poly([[-48,-30],[-48,-144],[0,-208],[48,-144],[48,-30]],ink,night);
  poly([[-35,-39],[-35,-136],[0,-187],[35,-136],[35,-39]],violet,night);
  path([[-44,-34],[-44,-144],[0,-202],[44,-144],[44,-34]],gold,6);
  diamond(0,-149,20,39,night,gold);diamond(0,-149,11,26,sky);diamond(0,-149,5,17,snow);
  for(const s of [-1,1]) {
    rect(39*s-9,-81,18,50,slate);
    diamond(39*s,-81,14,14,gold,night);
    diamond(39*s,-81,6,7,light);
  }
  rect(-33,-63,67,28,plum);rect(-33,-64,67,10,lilac);
  for(let i=0;i<8;i++) {
    const w=48+i*2,y=-38+i*11;
    rect(-w,y,2*w,11,ink);rect(-w,y,2*w,5,'#bccad3');
    rect(-25,y,51,11,plum);rect(-25,y,51,5,violet);
    for(const s of [-1,1])line(s*26,y,s*26,y+10,gold,3);
  }
}

function spire(k,lamp) {
  const {diamond,oval,poly,line}=k;
  oval(7,1,34,10,'#10172b66');
  stone(k,0,0,27,12,marble);
  for(let j=0;j<(lamp?3:6);j++)stone(k,0,-12-16*j,17,16,j===2?marble:basalt);
  const h=lamp?-60:-108;
  stone(k,0,h,25,9,gilt);
  if(lamp) {
    diamond(0,h-27,13,28,azure,night);diamond(-2,h-29,8,23,frost);diamond(-4,h-30,4,13,snow);
  } else {
    poly([[-24,h-13],[0,h-84],[24,h-13],[0,h-1]],navy,night);
    poly([[-23,h-14],[0,h-82],[0,h-2]],azure);
    for(const s of [-1,1])line(s*23,h-14,0,h-83,gold,2);
    diamond(0,h-88,5,14,light);
    poly([[-15,h+6],[15,h+6],[15,h+58],[0,h+74],[-15,h+58]],violet,night);
    diamond(0,h+33,10,20,gold,night);diamond(0,h+33,5,12,navy);
  }
}


export function scenery() {
  return [
    shelter(violet),prop('marshal-seat',throne,3,3),prop('bell',bell),
    prop('pinnacle',k=>spire(k,false)),
    prop('soul-flame',k=>spire(k,true),1,1,{light:{radius:3,color:'water1'}}),
    ...[-1,1].map(s=>floor('lancet/'+s,k=>lancet(k,s))),
    ...[[112,56],[144,-32],[96,-32]].map(([x,y],i)=>floor('stay/'+i,k=>{
      cable(k,[-x,-y],[x,y],16,77);
      for(const s of [-1,1]){
        k.oval(s*x,s*y,11,9,night);k.oval(s*x,s*y,8,7,gold);k.oval(s*x,s*y,5,4,slate);
      }
    })),
    floor('starlight',k=>{
      for(let i=0;i<23;i++)k.rect(k.int(-45,46),k.int(-23,24),k.int(1,3),1,k.pick([dusk,azure,sky]));
      k.cross(0,0,frost,3);
    }),
    floor('mist',({oval,rect,int,pick})=>{
      for(let j=0;j<12;j++) {
        const x=int(-69,48),y=j*4-18,r=int(15,43);
        oval(x,y,r*1.6,r*.48,slate);
        oval(x+2,y+4,r*1.65,r*.52,ink);
        oval(x+7,y+9,r*1.7,r*.51,navy);
        rect(x-r,y-r*.4,r*.74,1,pick([dusk,azure]));
      }
    }),
    floor('star',k=>{
      for(let i=0;i<16;i++) {
        const p=(a,r)=>[Math.cos(a*Math.PI/8)*r,Math.sin(a*Math.PI/8)*r*.5];
        const r=i%2?91:119;
        k.poly([p(i-.88,67),p(i,r),p(i+.88,67)],i%2?lilac:gold,ink);
        k.line(...p(i-.88,67),...p(i,r),light,2);
        k.line(...p(i,67),...p(i+1,67),light,3);
      }
    }),
    ...edges('vault',({line,poly,diamond},p,s)=>{
      const col=s<0?slate:ink;
      poly([p(0,-1),p(32,-1),p(32,62),p(0,62)],col,night);
      for(let i=0;i<=32;i+=8)line(...p(i,17),...p(i,61),navy,4);
      for(const h of [0,12,56]) {
        line(...p(0,h),...p(32,h),night,6);line(...p(0,h-2),...p(32,h-2),h===0?light:dusk,2);
      }
      diamond(...p(16,31),7,15,night,dusk);diamond(...p(16,31),3,9,azure);
    }),
  ];
}

export function landscape(b,rand,gap,decals,{fightTiles}) {
  const room=(x,y)=> (x>=3 && x<=15 && y>=3 && y<=16 && Math.abs(x-8)+Math.abs(y-10)<12)
    || (x>=7 && x<=15 && y>=21 && y<=29) || (x>=21 && x<=30 && y>=21 && y<=29)
    || (x>=24 && x<=35 && y>=4 && y<=14);
  const deck=(x,y)=>room(x,y) || gap(x,y)<1.55;
  const below=[],walls=[];
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++) {
    if(deck(x,y))rim(below,'vault',x,y,deck);
    else {
      b.block(x,y);
      if(Math.min(x,y,38-x,34-y)>1 && !deck(x-2,y-2) && !deck(x+2,y+2) && !room(x+2,y-2) && !room(x-2,y+2) && gap(x,y)>4.1 && rand.chance(.22))
        back(decals,rand.chance(.55)?'mist':'starlight',x,y);
    }
  }
  for(const [s,x,y,n] of [[1,4,2,3],[-1,2,4,3],[-1,6,23,2],[1,14,20,1],
    [1,22,20,2],[1,26,3,3],[-1,23,5,3]]) {
    for(let i=0;i<n;i++)back(walls,'lancet/'+s,x+(s===1?4*i:0),y+(s===-1?4*i:0));
  }
  decals.push(...below.sort(backToFront));
  back(decals,'stay/0',18,29);
  back(decals,'stay/1',32,18);
  back(decals,'stay/2',7.5,18.5);
  decals.push(...walls.sort(backToFront));
  for(const [x,y] of fightTiles)back(decals,'star',x+.5,y-.5);
  b.place('marshal-seat',26,4);
  b.place('bell',19,15);
  for(const [x,y] of [[3,10],[14,6],[7,27],[15,21],[22,22],[30,24],[25,11],[34,6]])b.place('pinnacle',x,y);
  for(const [x,y] of [[5,9],[14,10],[9,16],[8,22],[9,28],[21,23],[22,28],[26,22],[26,29],[28,14],[32,14],[27,8],[35,8],[34,13]])
    b.place('soul-flame',x,y);
  return (x,y)=>!deck(x,y)?'shaft':!room(x,y)?'span':gap(x,y)<1.34 ||
    fightTiles.some(([a,c])=>Math.hypot(a+.5-x,c-.5-y)<2.93)?'velvet':'gallery';
}
