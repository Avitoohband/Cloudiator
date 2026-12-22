// Siltgate Cistern. Water pours from two arcades around a sunken court.
// Follow the brass sluice controls to the keeper's double spillway.
import { floor, prop, shelter } from './outside-kit.mjs';
import { back, backToFront, edges, face, glow, masonry, rim, slab, stone } from './dungeon-kit.mjs';

const black='#10172b', moss='#0d4747', green='#16716f', tide='#22a39d', spray='#6fd8cf', foam='#e9fff3';
const rust='#72402b', brass='#f2b43d', gleam='#ffe48f';
const block=[black,'#243253','#4f5d69','#8394a1'];
const wet=[black,moss,'#265251','#68b19b'];
const bronze=[black,rust,'#b87943',gleam];

export const surfaces={
  reservoir: [[1,'#114e59',['#16716f','#265251','#197073','#197073'],8]],
  limestone:k=>{
    slab(k,['#354144','#4f5d69','#8394a1','#bccad3']);
    if(k.rand()<.36)k.path([[-4,-11],[5,-5],[2,-2],[12,3]],'#4f5d69');
  },
  rimstone:k=>{
    slab(k,wet);
    k.diamond(0,0,16,8,green,moss);
    k.diamond(0,0,9,4,'#68b19b',moss);
  },
  sluice:k=>{
    slab(k,block);
    for(let i=-18;i<=18;i+=6) {
      k.line(i-8,-4,i+8,4,black,3);
      k.line(i-8,-6,i+8,2,'#68b19b');
    }
  },
};

function torrent({rect,oval,line,int,pick},x,y,r,h) {
  for(let i=-r;i<=r;i+=2) {
    const u=x+i,v=y-h+int(-6,3);
    const c=pick([tide,spray,green,'#44a6dc']);
    line(u,v,u+i*.18,y,c,3);
    line(u,v,u,v+int(2,h*.63),pick([spray,foam,'#8edcf4']),2);
    const j=int(1,10);
    rect(u,y-j-5,2,j,foam);
  }
  for(let i=0;i<30;i++) {
    const u=x+int(-r-10,r+10),v=y+int(-6,7);
    oval(u,v,int(3,9),int(2,5),pick([spray,'#8edcf4',foam]));
    rect(u,v-int(5,26),2,2,foam);
  }
}

function wheel({line,oval,rect},x,y,r) {
  const p=(a,t=1)=>[x+r*t*Math.cos(a),y+r*t*Math.sin(a)];
  for(let i=0;i<8;i++) {
    const a=i*Math.PI/4;
    line(x,y,...p(a,1.18),black,7);line(x,y,...p(a,1.17),brass,3);
    oval(...p(a,1.18),4,4,rust);oval(...p(a,1.18),2,2,gleam);
  }
  for(let i=0;i<32;i++) {
    const a=i*Math.PI/16,b=a+Math.PI/16;
    line(...p(a),...p(b),black,8);
    line(...p(a),...p(b),rust,6);line(...p(a,.94),...p(b,.94),brass,3);
    if(i%4===0)rect(...p(a),3,3,gleam);
  }
  oval(x,y,8,8,black);oval(x,y-1,6,6,brass);oval(x,y-1,3,3,rust);
}

function arcade(k,s,spill) {
  const p=face(s);
  const {poly,line,rect,oval,int,pick}=k;
  masonry(k,p,64,96,block);
  for(const u of [-32,32]) {
    const arc=(i,r)=>p(u+r*Math.cos(i*Math.PI/8),42+r*Math.sin(i*Math.PI/8));
    poly([p(u-22,0),p(u+22,0),...Array.from({length:9},(_,i)=>arc(i,22))],black);
    for(let i=0;i<8;i++) {
      poly([arc(i,21),arc(i,29),arc(i+1,29),arc(i+1,21)],i===4?brass:block[2],black);
      line(...arc(i,28),...arc(i+1,28),block[3]);
    }
    for(let i=-16;i<=16;i+=8){
      line(...p(u+i,0),...p(u+i,52),block[1],4);
      line(...p(u+i,0),...p(u+i,52),block[2]);
    }
    line(...p(u-22,35),...p(u+22,35),rust,6);
    line(...p(u-22,37),...p(u+22,37),brass,2);
    if(spill && u===32)torrent(k,s*u,u/2+5,16,27);
    else for(let j=0;j<8;j++)line(...p(u-19,j*2),...p(u+19,j*2),pick([moss,green]),2);
  }
  for(const u of [-62,0,62]) {
    line(...p(u,0),...p(u,89),black,9);line(...p(u,0),...p(u,89),green,5);
    for(const v of [12,65,89])oval(...p(u,v),6,4,brass);
  }
  for(let i=0;i<33;i++) {
    const u=int(-56,53),[x,y]=p(u,88);
    rect(x,y,3,int(6,29),moss);rect(x-1,y,2,int(2,17),'#397b44');
  }
}

function lock(k) {
  const {line,path,poly,rect,oval,diamond,int}=k;
  oval(0,1,151,37,moss);
  for(const s of [-1,1]){
    const p=(x,y)=>[s*x,y];
    poly([p(45,-120),p(127,-95),p(133,2),p(43,9)],block[2],black);
    for(let i=0;i<8;i++)line(...p(56,-110+i*14),...p(124,-92+i*13),block[1],2);
    oval(88*s,-59,28,32,black);
    rect(88*s-28,-59,57,65,black);
    for(let i=-19;i<=19;i+=9)line(s*88+i,-81,s*88+i,-6,block[2],4);
    line(...p(59,-58),...p(117,-58),brass,4);
    torrent(k,88*s,8,23,52);
    for(const x of [52,129]) {
      for(let j=0;j<8;j++)stone(k,s*x,6-j*14,15,14,j%3?block:wet);
      stone(k,s*x,-105,20,9,bronze);
      diamond(x*s,-130,9,18,green,black);diamond(x*s,-131,5,11,spray);
    }
  }
  rect(-46,-122,93,133,black);
  for(let x=-36;x<=36;x+=9) {
    rect(x,-94,6,102,block[2]);rect(x,-94,2,101,block[3]);
  }
  for(const y of [-25,-63,-93]) {
    rect(-46,y,92,11,black);rect(-45,y+1,90,7,rust);
    for(let x=-40;x<=40;x+=10)oval(x,y+4,2,2,brass);
  }
  for(const s of [-1,1])path([[0,-152],[48*s,-119],[48*s,9]],black,12);
  poly([[-58,-112],[0,-161],[58,-112],[0,-66]],green,black);
  poly([[-58,-112],[0,-161],[0,-66]],'#265251');
  path([[-59,-112],[0,-161],[59,-112]],brass,7);
  path([[-59,-115],[0,-164],[59,-115]],gleam,2);
  wheel(k,0,-114,32);
  for(let i=0;i<42;i++)rect(int(-130,130),int(17,28),int(2,11),1,spray);
}

function pillar(k,valve) {
  const {oval,rect,line,diamond}=k;
  oval(5,2,26,10,'#10172b77');
  stone(k,0,0,22,9,block);stone(k,0,-9,17,37,wet);
  stone(k,0,-43,21,7,bronze);
  if(valve) {
    rect(-5,-78,11,34,black);wheel(k,0,-68,18);
  } else {
    glow(k,0,-61,41,'#ffad42');
    oval(0,-64,10,15,rust);oval(0,-65,8,14,'#ff8b21');oval(-1,-64,5,11,'#fff4b5');
    for(const j of [-1,1])line(j*6,-76,j*6,-52,black,2);
    diamond(0,-79,14,5,brass,black);oval(0,-86,3,5,brass);
  }
}


export function scenery() {
  return [
    shelter(green),prop('keeper-lock',lock,4,2),
    prop('capstan',k=>pillar(k,true)),prop('cage-lamp',k=>pillar(k,false),1,1,{light:{color:'fire2',radius:3}}),
    ...[-1,1].flatMap(s=>[0,1].map(i=>floor('arcade/'+(s===1?'east':'west')+'/'+i,k=>arcade(k,s,i)))),
    ...edges('quay',({poly,line,int},p,s)=>{
      for(let j=0;j<3;j++)for(let i=0;i<2;i++){
        const a=i*16,b=a+16,h=j*9;
        poly([p(a,h),p(b,h),p(b,h+9),p(a,h+9)],j===2?moss:s===1?block[1]:block[2],black);
        line(...p(a,h+1),...p(b,h+1),j?green:block[3]);
      }
      for(let i=0;i<4;i++)line(...p(i*8,27),...p(i*8,28+int(1,6)),green,3);
      line(...p(0,-1),...p(32,-1),block[3],3);
    }),
    floor('whirlpool',({line,oval,int,pick})=>{
      for(let i=0;i<6;i++)oval(0,0,93-14*i,42-i*6,[green,moss,'#183849',block[1],'#151c33',black][i]);
      for(let j=0;j<8;j++) {
        const p=t=>[Math.cos(t+j)*t*16,Math.sin(t+j)*t*7];
        for(let i=0;i<66;i++){
          const t=i*.1;
          line(...p(t),...p(t+.1),pick([tide,green,t>4?spray:moss]),int(1,3));
        }
      }
    }),
    floor('current',({rect,int,pick})=>{
      for(let j=0;j<12;j++)rect(int(-27,13),int(-10,9),int(3,22),int(1,2),pick([green,tide,spray]));
    }),
    floor('lamplight',k=>glow(k,0,0,57,'#ffb245')),
    ...[-1,1].map(s=>prop('railing/'+s,({line,oval,diamond})=>{
      const p=face(s);
      for(const u of [-47,-32,-16,0,16,32,47]) {
        line(...p(u,1),...p(u,25),black,6);
        line(...p(u,2),...p(u,23),green,3);
        diamond(...p(u,13),6,5,brass,black);
      }
      for(const h of [1,23]) {
        line(...p(-48,h),...p(48,h),black,6);
        line(...p(-48,h+2),...p(48,h+2),brass,2);
      }
      for(const u of [-46,46])oval(...p(u,27),4,5,gleam);
    },s===1?3:1,s===1?1:3)),
    floor('lock-inlay',({line,oval,diamond})=>{
      for(let i=0;i<48;i++) {
        const p=(a,r)=>[r*Math.cos(a*Math.PI/24),r*.5*Math.sin(a*Math.PI/24)];
        for(const [r,c,w] of [[118,moss,8],[116,brass,2],[102,green,4],[99,gleam,1]])line(...p(i,r),...p(i+1,r),c,w);
        if(i%3===0)diamond(...p(i,110),6,3,brass,rust);
      }
    }),
  ];
}

export function landscape(b,rand,gap,decals) {
  const pool=(x,y)=>Math.abs(x-28)+Math.abs(y-20)<=8 && Math.abs(x-28)<=5 && Math.abs(y-20)<=5;
  const flag=(x,y)=>pool(x,y) || gap(x,y)<1.83 ||
    (x>=3 && x<=9 && y>=2 && y<=19) || (x>=5 && x<=18 && y>=16 && y<=22) ||
    (x>=14 && x<=22 && y>=6 && y<=12) || (x>=26 && x<=30 && y>=10 && y<=17);
  const sides=[],walls=[];
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++) {
    if(!flag(x,y)) {
      b.block(x,y);
      if(rand.chance(.34))back(decals,'current',x,y);
    } else rim(sides,'quay',x,y,flag);
  }
  for(const [x,y] of [[11,10],[19,24],[6,25],[32,6]])back(decals,'whirlpool',x,y);
  for(const [s,x,y,n] of [[-1,1,3,5],[1,3,1,3],[-1,12,3,3],[1,14,1,5]]) {
    for(let i=0;i<n;i++)back(walls,'arcade/'+(s===1?'east':'west')+'/'+(i%2),x+(s===1?4*i:0),y+(s===-1?4*i:0));
  }
  decals.push(...sides.sort(backToFront),...walls.sort(backToFront));
  back(decals,'lock-inlay',28.5,19.5);
  b.place('keeper-lock',23,15);
  for(const [s,x,y] of [[-1,9,6],[1,8,22],[1,12,22],[-1,30,11],[-1,33,19],[1,27,25]])
    b.place('railing/'+s,x,y);
  for(const [x,y] of [[4,9],[9,13],[17,17],[16,12],[21,6],[26,11],[30,14],[25,21],[30,23]]) {
    if(gap(x,y)>1.55)b.place('capstan',x,y);
  }
  for(const [x,y] of [[3,6],[8,11],[3,16],[7,20],[12,16],[15,22],[19,14],[15,7],[18,6],[23,8],[27,10],[29,15],[24,19],[31,17],[26,23],[32,20],[32,23]]) {
    if(gap(x,y)<1.35 || !flag(x,y))continue;
    b.place('cage-lamp',x,y);
    back(decals,'lamplight',x,y);
  }
  return (x,y)=>!flag(x,y)?'reservoir':
    ![flag(x-1,y),flag(x+1,y),flag(x,y-1),flag(x,y+1)].every(Boolean)?'rimstone':
    (y===14 && x>=16 || x===11 || x===24 && y<13)?'sluice':'limestone';
}
