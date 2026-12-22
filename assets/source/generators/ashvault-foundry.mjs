// Ashvault Foundry. Two furnace aisles fold around the central casting
// trench. Molten metal runs under the gantry to the master smelter.
import { floor, prop, shelter } from './outside-kit.mjs';
import { back, backToFront, edges, face, glow, masonry, rim, slab, stone } from './dungeon-kit.mjs';

const soot='#100e20', coal='#2e2433', iron='#434261', steel='#8394a1', grey='#4f5d69';
const rust='#7f4529', brass='#d8995a', glint='#ffe195', red='#bd3429', fire='#ff7524', hot='#ffcb42', white='#fff4b5';
const plate=[soot,'#292d4a',grey,steel], brick=[soot,'#39283a','#564352','#93552a'];
const copper=[soot,rust,'#c67e35',glint];

export const surfaces={
  slag:[[1,'#241c30',[coal,'#343851','#39283a']]],
  cast:k=>{
    slab(k,[iron,'#59534c','#837c71','#b0a89b']);
    for(const [x,y] of [[-20,0],[20,0],[0,10],[0,-10]]) {
      k.rect(x-1,y,3,2,grey);k.rect(x-1,y-1,2,1,'#dcd5c8');
    }
  },
  iron:k=>{
    slab(k,plate);
    k.line(-26,0,0,13,brass);k.line(0,13,26,0,rust);
    for(let i=-14;i<=14;i+=7)k.line(i-4,2,i+4,-2,steel,2);
  },
  pour: k=>{
    k.rect(-32,-16,64,32,fire);
    for(let i=0;i<37;i++){
      const x=k.int(-38,30),y=k.int(-20,16);
      k.line(x,y,x+16,y+8,k.pick([hot,hot,white,'#ff983b','#e05339']),k.int(1,3));
    }
  },
  grate:k=>{
    k.rect(-32,-16,64,32,'#e05339');
    for(let j=0;j<20;j++)k.rect(k.int(-23,19),k.int(-12,12),7,3,hot);
    for(let i=-48;i<=48;i+=16) {
      k.line(i-32,-16,i+32,16,soot,4);
      k.line(i-32,-17,i+32,15,iron,2);
      k.line(i-32,-18,i+32,14,steel);
    }
    k.line(-16,8,16,-8,soot,4);k.line(-16,7,16,-9,steel);
    k.path([[-32,0],[0,-16],[32,0],[0,16],[-32,0]],soot,4);
  },
};

function pipe({path},points,w=11) {
  for(const [off,width,c] of [[0,w+4,soot],[0,w,rust],[-2,w-4,brass],[-3,2,glint]]) {
    path(points.map(([x,y])=>[x+off*.5,y+off]),c,width);
  }
}

function cog({line,oval,rect},x,y,r) {
  const p=(i,t)=>[x+r*t*Math.cos(i*Math.PI/6),y+r*t*Math.sin(i*Math.PI/6)];
  for(let i=0;i<12;i++) {
    line(...p(i,.8),...p(i,1.16),soot,10);
    line(...p(i,.8),...p(i,1.16),brass,7);
  }
  for(const [t,c] of [[1,soot],[.92,brass],[.72,rust],[.59,soot],[.34,brass],[.16,coal]])oval(x,y,r*t,r*t,c);
  for(let i=0;i<12;i+=2) {
    line(...p(i,.3),...p(i,.7),rust,4);
    line(...p(i,.3),...p(i,.9),brass,2);rect(...p(i,.82),2,2,glint);
  }
}

function sparks({rect,int,pick},x,y,w,h) {
  for(let i=0;i<w;i++)rect(x+int(-w,w),y-int(3,h),2,int(1,5),pick([hot,white,fire,red]));
}

function oven(k,s,open) {
  const p=face(s);
  const {line,poly,oval,rect,int,pick}=k;
  masonry(k,p,64,92,brick,9);
  for(const u of [-48,48]) {
    line(...p(u,1),...p(u,99),soot,12);
    line(...p(u,2),...p(u,99),iron,8);
    for(let j=6;j<100;j+=16)rect(...p(u-2,j),4,3,brass);
  }
  pipe(k,[p(-64,84),p(64,84)]);
  if(!open) {
    pipe(k,[p(-30,0),p(-30,52),p(-16,66),p(15,66),p(28,53),p(28,0)],14);
    cog(k,...p(0,35),19);
    return;
  }
  for(const [w,c] of [[42,soot],[38,iron],[33,soot],[29,red],[25,fire],[21,hot]]) {
    poly([p(-w,0),p(-w,27),p(-w*.67,22+w),p(0,32+w),p(w*.67,22+w),p(w,27),p(w,0)],c);
  }
  for(let x=-22;x<=22;x+=5) {
    line(...p(x,1),...p(x,int(8,40)),pick([white,fire,hot]),4);
  }
  for(let u=-26;u<=26;u+=13)line(...p(u,0),...p(u,48),soot,5);
  for(const h of [10,29]) {
    line(...p(-33,h),...p(33,h),soot,7);
    for(let u=-30;u<=30;u+=15)oval(...p(u,h),2,2,brass);
  }
  glow(k,0,0,49,fire);
}

function smelter(k) {
  const {rect,line,poly,path,oval,diamond,int,pick}=k;
  oval(0,3,157,38,'#100e2099');
  for(const s of [-1,1]) {
    const p=(u,v)=>[s*u,-v];
    // Banded chimneys and a copper blast pipe on each flank.
    for(const [x,h,w] of [[120,129,19],[83,183,24]]) {
      rect(s*x-w,-h,w*2,h,soot);
      for(let j=0;j<h;j+=11) {
        rect(s*x-w+2,-j-10,w*2-4,10,coal);
        rect(s*x-w+2,-j-10,w*.91,10,iron);
        rect(s*x-w+4,-j-10,3,10,grey);
      }
      for(const j of [12,54,h-35,h]) {
        rect(s*x-w-4,-j-5,w*2+8,11,soot);
        rect(s*x-w-2,-j-3,w*2+4,6,rust);
        rect(s*x-w-1,-j-3,w,2,brass);
      }
      oval(s*x,-h-5,w+4,7,iron);oval(s*x,-h-6,w,5,soot);
      oval(s*x,-h-6,w*.7,3,red);
    }
    pipe(k,[p(51,106),p(125,106),p(146,84),p(146,15),p(100,0)],17);
    cog(k,...p(107,49),27);
    stone(k,s*111,4,40,14,brick);
  }
  for(const [r,col] of [[89,soot],[82,iron],[74,coal],[66,soot],[57,red],[51,fire],[43,hot]]) {
    poly([[-r,1],[-r,-64],[-r*.56,-103],[r*.56,-103],[r,-64],[r,1]],col);
  }
  for(let i=-40;i<41;i+=5)poly([[i,0],[i+int(-8,8),-int(22,92)],[i+8,0]],pick([fire,hot,white]));
  for(let x=-50;x<=50;x+=20) {
    rect(x-4,-85,9,84,soot);rect(x-3,-85,3,84,rust);
  }
  for(const s of [-1,1]) {
    const p=(u,v)=>[u*s,-v];
    poly([p(35,115),p(113,153),p(139,195),p(132,144),p(78,90)],rust,soot);
    poly([p(39,116),p(112,156),p(139,195),p(120,146),p(64,110)],brass);
    path([p(39,116),p(112,156),p(139,195)],glint,3);
    poly([p(0,180),p(60,152),p(83,95),p(49,62),p(0,52)],s<0?grey:iron,soot);
    poly([p(0,176),p(63,145),p(70,116),p(0,100)],s<0?steel:grey);
    poly([p(10,97),p(61,116),p(49,84),p(16,78)],soot);
    poly([p(16,95),p(52,107),p(40,90),p(21,87)],fire);
    line(...p(21,94),...p(44,100),white,4);
    path([p(2,102),p(70,126),p(62,146)],soot,9);
    line(...p(3,105),...p(65,127),brass,3);
    for(let i=0;i<4;i++)diamond(...p(15+i*12,61+i*2),5,11,brass,soot);
  }
  diamond(0,-119,17,67,brass,soot);diamond(0,-129,12,39,rust);
  diamond(0,-130,7,19,hot);
  rect(-61,-16,122,15,soot);rect(-58,-13,116,4,brass);
  for(let i=-30;i<=30;i+=3)line(i,-13,i*1.5,23,pick([fire,hot,white]),4);
  oval(0,24,52,9,fire);oval(0,22,46,6,hot);sparks(k,0,23,57,62);
}

function ladle(k) {
  const {line,poly,oval,rect}=k;
  for(const s of [-1,1])for(let j=0;j<10;j++) {
    const x=(44-j*2)*s,y=-48-j*11;
    oval(x,y,6,9,soot);oval(x-1,y,4,7,steel);oval(x,y,3,6,coal);
    line(x,y-6,x+2*s,y+6,iron,3);
  }
  poly([[-47,-57],[46,-89],[35,-28],[-13,-12]],iron,soot);
  for(let i=0;i<4;i++) {
    line(-39+i*6,-49+i*10,42-i*2,-78+i*12,soot,5);
    line(-39+i*6,-50+i*10,42-i*2,-79+i*12,brass,2);
  }
  for(const [w,c] of [[47,soot],[42,fire],[37,hot]]) {
    for(let i=-w;i<w;i++)rect(i,-81-i*.35,2,17,c);
  }
  for(let i=-46;i<-26;i++)line(i,-60,i-3,13,i%4?fire:hot,3);
  oval(-37,12,30,7,hot);oval(-37,11,19,4,white);sparks(k,-37,10,25,43);
  cog(k,11,-43,13);
}


export function scenery() {
  return [
    shelter('#b33039'),prop('master-smelter',smelter,4,3,{light:{color:'fire3',radius:6}}),
    prop('pouring-crane',k=>{
      k.rect(24,-165,23,148,soot);k.rect(27,-165,11,145,iron);
      k.line(36,-93,-12,-156,soot,15);k.line(35,-93,-12,-156,rust,8);
      k.rect(-43,-166,102,15,soot);k.rect(-40,-163,95,7,grey);
      for(let j=-38;j<58;j+=10)k.rect(j,-162,3,3,brass);
      ladle(k);
    },1,1,{light:{color:'fire2',radius:3}}),
    ...[-1,1].flatMap(s=>[0,1].map(i=>floor('kiln/'+(s===1?'east':'west')+'/'+i,k=>oven(k,s,i)))),
    ...edges('channel',({line,poly},p,s)=>{
      poly([p(0,-1),p(32,-1),p(32,21),p(0,21)],s===1?coal:iron,soot);
      for(const i of [0,16,31])line(...p(i,0),...p(i,20),soot,3);
      for(const j of [2,15])line(...p(0,j),...p(32,j),rust,3);
      line(...p(0,-1),...p(32,-1),brass,2);
    }),
    floor('cooling',({line,int,pick})=>{
      for(let i=0;i<11;i++) {
        const x=int(-25,18),y=int(-9,9);
        line(x,y,x+int(4,16),y+5,pick([coal,iron,rust]),3);
      }
    }),
    floor('conduit',k=>{
      for(let i=0;i<2;i++) {
        const p=face(1),v=-4+i*11;
        pipe(k,[p(-65,v),p(65,v)],9);
        for(let x=-60;x<=56;x+=26)k.line(...p(x,v-6),...p(x,v+6),soot,3);
      }
    }),
    floor('casting-ring',k=>{
      for(let j=0;j<32;j++){
        const p=(i,r)=>[Math.cos(i*Math.PI/16)*r,Math.sin(i*Math.PI/16)*r*.5];
        const r=j%2?115:129;
        k.poly([p(j,91),p(j,r),p(j+1,r),p(j+1,91)],iron,soot);
        k.line(...p(j,95),...p(j+1,95),brass,3);
        k.oval(...p(j+.5,105),4,3,steel);
      }
    }),
    prop('anvil',k=>{
      stone(k,0,1,28,12,brick);stone(k,0,-11,23,5,copper);
      k.poly([[-29,-46],[34,-46],[30,-32],[12,-30],[16,-15],[-15,-15],[-9,-30]],grey,soot);
      k.line(-28,-45,34,-45,steel,5);k.line(-17,-13,18,-13,soot,4);
      k.line(17,-49,38,-66,brass,4);k.line(9,-57,23,-43,soot,9);
      k.line(7,-58,21,-44,steel,3);
    }),
    prop('feed',k=>{
      stone(k,0,3,24,10,plate);
      k.rect(-14,-56,28,54,soot);k.rect(-11,-54,14,49,rust);
      for(const h of [-47,-31,-16]){k.rect(-16,h,32,7,iron);k.rect(-16,h,26,2,steel);}
      stone(k,0,-54,22,7,copper);cog(k,0,-64,16);
    }),
    prop('ingots',k=>{
      for(const [x,y] of [[0,-7],[-12,0],[12,1],[0,7],[0,-3]]) {
        stone(k,x,y,13,7,copper);k.line(x-4,y-7,x+4,y-7,rust,2);
      }
    }),
    prop('coals',k=>{
      stone(k,0,0,23,16,plate);k.oval(0,-15,18,8,red);
      for(let i=0;i<16;i++) {
        const x=k.int(-15,15);k.line(x,-16,x+4,-k.int(19,34),k.pick([fire,hot,white]),4);
      }
      sparks(k,0,-16,21,45);
    },1,1,{light:{color:'fire2',radius:2.5}}),
  ];
}

export function landscape(b,rand,gap,decals) {
  const trenches=(x,y)=>y>=13 && y<=15 || x>=17 && x<=19 && y<13 || x===26 && y>15;
  const deck=(x,y)=>gap(x,y)<2.65 || x>=2 && x<=34 && y>=16 && y<=24 ||
    x>=6 && x<=35 && y>=4 && y<=12 || x>=29 && x<=34 && y>=9 && y<=22;
  const walls=[],edges=[];
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++) {
    if(!deck(x,y)) {
      b.block(x,y);
      if(!trenches(x,y) && rand.chance(.18))back(decals,'cooling',x,y);
    } else rim(edges,'channel',x,y,deck);
  }
  for(const [s,x,y,n] of [[1,4,2,8],[-1,3,4,3],[-1,1,17,2],[1,5,15,1],[1,18,15,1],[1,27,15,1]]) {
    for(let i=0;i<n;i++)back(walls,'kiln/'+(s===1?'east':'west')+'/'+((i%3 || y===15 && x!==18)?1:0),x+(s===1?i*4:0),y+(s===-1?i*4:0));
  }
  decals.push(...edges.sort(backToFront),...walls.sort(backToFront));
  for(const [x,y] of [[10,24],[14,24],[18,24],[22,24],[29,24],[33,24],[21,5],[25,5]])back(decals,'conduit',x,y);
  back(decals,'casting-ring',13.5,7.5);
  b.place('master-smelter',8,3);
  for(const [frame,spots] of [
    ['pouring-crane',[[12,14],[23,13],[34,16]]],
    ['anvil',[[8,16],[18,17],[27,21],[28,6],[9,11]]],
    ['feed',[[4,16],[15,16],[20,22],[24,17],[29,14],[34,12],[21,11],[16,5],[8,6]]],
    ['coals',[[10,16],[16,22],[21,16],[30,21],[35,7],[24,11],[15,11],[8,9]]],
    ['ingots',[[9,22],[23,22],[33,18],[32,6],[25,6],[11,12]]],
  ])for(const [x,y] of spots)b.place(frame,x,y);
  return (x,y)=>{
    if(trenches(x,y))return deck(x,y)?'grate':'pour';
    if(!deck(x,y))return 'slag';
    return gap(x,y)<2.66?'cast':'iron';
  };
}
