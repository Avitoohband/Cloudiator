// The Deep. Four ledges descend around the throat of a sinkhole. Its
// far walls disappear first, then the falling water and broken stairs.
import { floor, inFrontOf, prop, shelter } from './outside-kit.mjs';
import { back, backToFront, edges, rim, slab, stone } from './dungeon-kit.mjs';

const voidInk='#100e20', night='#10172b', shade='#1b2037', slate='#343851', stoneBlue='#434261', lip='#667a9c';
const sea='#16716f', mint='#6fd8cf', white='#e9fff3', ruby='#b33039', orange='#ff7524', yellow='#ffdb80';
const iris='#6a4fb8', lilac='#9b7ee0', pink='#c981fc', warm='#f4e8cb', bone='#b5a07a', clay='#75525a';
const plum='#564352';
const basalt=[voidInk,shade,stoneBlue,lip];

function grit(k,mid,dim,lit) {
  const {rect,int,pick,path}=k;
  rect(-32,-16,64,32,mid);
  for(let j=0;j<33;j++)rect(int(-28,25),int(-15,14),int(1,6),int(1,2),pick([dim,lit,mid]));
  if(k.rand()<.3)path([[-13,6],[-3,0],[-7,-4],[9,-8]],dim);
}

export const surfaces={
  abyss:[[1,voidInk,[voidInk,night,'#151c33'],2]],
  'deep-flood':k=>grit(k,'#528881','#265251','#68b19b'),
  'deep-ember':k=>grit(k,'#9d6134','#75525a','#ce9060'),
  'deep-echo':k=>grit(k,'#667a9c','#496187','#8394a1'),
  'deep-vault':k=>{
    slab(k,[slate,plum,'#897c94','#a29cab']);
    k.diamond(0,0,13,6,'#897c94',plum);
  },
  stair:k=>{
    k.rect(-32,-16,64,32,night);
    for(let j=-32;j<44;j+=13) {
      k.line(j-18,9,j+18,-9,stoneBlue,7);k.line(j-18,7,j+18,-11,lip,2);
    }
  },
};

function crag(k,x,y,w,h,far) {
  const {poly,line,int,pick,path}=k;
  const [a,b,c,d]=far?[voidInk,night,'#202947',slate]:[voidInk,shade,stoneBlue,lip];
  const p=(i,j)=>[x+i*w,y-j*h];
  const lean=int(-38,28)/100;
  const tip=p(lean,1);
  poly([p(-1,0),p(-.55,.67),tip,p(.49,.73),p(1,.07),p(.41,-.12),p(-.59,-.08)],b,a);
  poly([p(-.96,.03),p(-.55,.67),tip,p(-.22,.16),p(-.51,-.04)],c);
  poly([tip,p(.44,.67),p(.05,.58),p(-.11,.24)],c);
  poly([p(.44,.64),p(.91,.13),p(.43,.29),p(.37,.07),p(.16,.04)],a);
  path([p(-.72,.39),p(-.55,.66),tip,p(.48,.72)],d,2);
  for(let i=0;i<10;i++) {
    const u=int(-48,40)/100,v=int(11,53)/100;
    line(...p(u,v),...p(u-.08,v-.13),pick([a,b,c]),int(1,4));
  }
  for(const v of [.11,.26,.49]) {
    const edge=p(-.93+v*.65,v),m=p(-.33,v+.09),n=p(.14,v+.05);
    path([edge,m,n],a,3);
    line(edge[0],edge[1]-2,m[0],m[1]-2,c,2);
  }
}

function water({line,oval,rect,int,pick},x,y,w,h) {
  oval(x,y,w+6,w*.36,sea);
  for(let i=-w;i<=w;i+=3) {
    const a=x+i,t=int(-4,5);
    line(a,y+t,a+i*.22,y+h*.8,'#265251',3);
    line(a,y+t,a,y+int(h*.3,h*.8),pick([sea,'#226fab','#22a39d']),3);
    line(a,y+t,a,y+int(7,h*.48),mint,int(1,2));
    rect(a-2,y+t,5,2,white);
    rect(a+int(-6,6),y+int(h*.7,h),int(1,2),3,sea);
  }
}

function shaft(k) {
  const {oval,int,rect,pick,line}=k;
  for(let i=0;i<5;i++) {
    const x=8*i,y=i*11-14,r=210-i*32;
    oval(x,y,r,r*.44,i>2?voidInk:night);
    for(let j=0;j<128;j++) {
      const a=j*Math.PI/64;
      const p=(t,d)=>[x+d*Math.cos(t),y+d*.43*Math.sin(t)];
      const c=pick(i<2?[shade,slate,stoneBlue]:[night,shade,'#202947']);
      const [u,v]=p(a,r);
      line(u,v,...p(a+.05,r),c,6);
      line(u,v,u+int(-3,4),v+int(3,22),c,4);
      if(j%7===0)rect(u,v,int(3,10),2,i<2?lilac:iris);
    }
  }
  // Steps disappear into the core at the bottom of each successive turn.
  for(let i=0;i<108;i++) {
    const pt=(j,r)=>{
      const a=j*.162-2.4;
      return [18+r*Math.cos(a),8+j*.24+.43*r*Math.sin(a)];
    };
    const r=176-i*1.15;
    k.poly([pt(i,r),pt(i+1,r),pt(i+1,r-17),pt(i,r-17)],i<30?stoneBlue:i<65?slate:shade,voidInk);
    if(i%4===0)line(...pt(i,r),...pt(i+1,r),i<58?lilac:iris,2);
  }
  oval(32,38,46,20,voidInk);
  for(let i=0;i<47;i++)rect(int(-105,109),int(-45,91),2,3,pick([iris,stoneBlue,mint]));
}

// The vault is a mouth cut into basalt, with ivory tusks and one open eye.
function watcher(k) {
  const {poly,path,line,oval,diamond,rect,int,pick}=k;
  oval(0,2,163,41,night);
  for(const s of [-1,1]) {
    crag(k,s*95,-1,66,153,false);
    crag(k,s*131,9,52,88,false);
  }
  oval(0,-61,107,112,shade);
  oval(0,-52,80,98,voidInk);rect(-76,-63,153,76,voidInk);
  for(let j=0;j<5;j++) {
    const r=66-j*7;
    for(let i=0;i<13;i++) {
      const a=i*Math.PI/13;
      const p=t=>[r*Math.cos(t),-29-r*Math.sin(t)];
      line(...p(a),...p(a+Math.PI/13),j%2?night:stoneBlue,4);
    }
    for(const s of [-1,1])rect(r*s-2,-29,4,40,j%2?night:stoneBlue);
  }
  for(let j=0;j<5;j++){
    const w=32+j*8,y=-8+j*9;
    rect(-w,y,2*w,10,night);rect(-w,y,2*w,4,slate);rect(-w,y,2*w,1,lilac);
  }
  for(const s of [-1,1]) {
    const p=(x,y)=>[x*s,-y];
    poly([p(35,159),p(115,188),p(168,241),p(149,169),p(88,105)],plum,voidInk);
    poly([p(48,154),p(115,188),p(168,241),p(129,167),p(83,128)],bone);
    path([p(46,156),p(115,188),p(168,241)],warm,4);
    for(let j=0;j<5;j++)line(...p(86+j*13,177+j*8),...p(99+j*13,135+j*14),clay,3);
    poly([p(0,212),p(89,169),p(114,95),p(75,45),p(37,84),p(0,75)],s<0?stoneBlue:slate,voidInk);
    poly([p(1,208),p(88,169),p(67,126),p(1,150)],s<0?lip:stoneBlue);
    poly([p(77,147),p(107,99),p(76,72),p(57,99)],shade);
    poly([p(57,96),p(95,84),p(82,33),p(44,-2),p(61,43)],bone,voidInk);
    poly([p(58,96),p(79,78),p(72,35),p(44,-2),p(61,43)],warm);
    for(let i=0;i<3;i++){
      const x=12+i*15;
      poly([p(x-7,85),p(x+9,86),p(x-4,54+i*6)],bone,voidInk);
      line(...p(x-6,83),...p(x-4,59+i*6),warm,2);
    }
    path([p(0,106),p(68,129),p(91,149)],voidInk,8);
    diamond(...p(90,119),9,18,iris,voidInk);diamond(...p(90,119),4,11,pink);
    for(const x of [108,144]) {
      diamond(...p(x,25),13,28,iris,night);diamond(...p(x-1,33),6,16,lilac);
    }
  }
  diamond(0,-189,19,39,slate,voidInk);diamond(0,-189,9,21,lilac);
  for(const [r,c] of [[75,voidInk],[64,iris],[53,lilac],[36,pink]])diamond(0,-131,r,r*.54,c);
  oval(0,-131,18,28,voidInk);diamond(0,-131,6,19,pink);oval(-8,-145,4,6,white);
  for(let i=0;i<43;i++)rect(int(-100,100),int(-30,20),2,2,pick([pink,lilac,iris]));
}

function cap(k,x,y,w,h) {
  const {poly,oval,rect,line,int}=k;
  line(x,y,x+4,y-h,night,7);line(x-1,y,x+3,y-h,'#68b19b',4);
  oval(x+3,y-h,w,w*.43,sea);
  poly([[x+3-w,y-h],[x-w*.3,y-h-w*.79],[x+w*.4,y-h-w*.88],[x+w+3,y-h]],'#22a39d',night);
  oval(x+3,y-h,w,3,mint);
  for(let i=0;i<7;i++)rect(x+int(-w*.5,w*.59),y-h-int(2,w*.59),2,2,white);
}


function vent(k) {
  const {line,oval,rect,int,pick}=k;
  for(const s of [-1,1])crag(k,s*27,-4,21,66,false);
  oval(0,0,42,16,shade);oval(0,-4,35,13,ruby);oval(0,-5,27,9,orange);
  for(let j=0;j<38;j++) {
    const x=int(-23,23),y=int(-9,1);
    line(x,y,x-5,y-int(6,46),pick([ruby,orange,yellow]),4);
    rect(x+int(-7,9),y-int(44,92),2,int(1,5),pick([orange,yellow]));
  }
}

function ribs(k) {
  const {path,oval}=k;
  for(let j=0;j<6;j++){
    const x=31*j-78,y=x/2,h=91-Math.abs(j-2)*14;
    const p=[[x,y],[x-9,y-h*.46],[x-6,y-h*.81],[x+5,y-h],[x+32,y-h-5]];
    path(p,voidInk,16);path(p,clay,12);path(p.slice(0,4),bone,8);
    path(p.map(([u,v])=>[u-3,v-3]),warm,3);
    oval(x,y,13,6,clay);oval(x-2,y-3,11,4,bone);
  }
}

function echo(k) {
  const {poly,line,oval,int}=k;
  oval(0,0,43,15,night);
  for(const [x,y,w,h] of [[-18,0,13,67],[9,0,20,113],[-2,8,12,58],[25,8,12,42],[-31,5,9,32]]) {
    const t=[x+int(-11,9),y-h];
    poly([[x-w,y],t,[x+w,y],[x,y+w*.5]],iris,voidInk);
    poly([[x-w,y],t,[x,y+w*.5]],lilac);
    line(x-w,y,...t,pink,2);
    line(x-w*.72,y-h*.3,x+w*.44,y-h*.4,'#c5ebff',2);
    k.cross(t[0],t[1],white,3);
  }
}

export function scenery() {
  return [
    shelter('#6a4fb8'),prop('watcher',watcher,4,3,{light:{color:'violet1',radius:5}}),
    floor('iris',({line,diamond,oval})=>{
      const p=(i,r)=>[r*Math.cos(i*Math.PI/24),r*.5*Math.sin(i*Math.PI/24)];
      for(let i=0;i<48;i++)for(const [r,c,w] of [[105,night,12],[101,iris,4],[115,stoneBlue,3],[93,plum,2]])
        line(...p(i,r),...p(i+1,r),c,w);
      for(let i=0;i<48;i+=4) {
        const [x,y]=p(i,106);
        diamond(x,y,13,7,slate,night);
        diamond(x,y,9,5,lilac);
        oval(x,y,2,4,night);
      }
    }),
    floor('mouth',shaft),prop('leviathan',ribs,4,1),
    prop('ember-well',vent,1,1,{light:{color:'fire3',radius:3}}),
    prop('singing-stone',echo),
    prop('glowcaps',k=>{
      k.oval(0,0,42,12,night);
      for(const [x,y,r,h] of [[-16,-3,15,36],[8,0,21,53],[24,7,12,25],[-2,8,13,21],[-31,6,9,14]])cap(k,x,y,r,h);
    }),
    ...[89,61,133,39].map((h,i)=>prop('tooth/'+i,k=>{
      crag(k,-17,0,31,h*.68,false);crag(k,11,0,39,h,false);crag(k,30,7,23,h*.35,false);
    })),
    ...[112,73,51].map((h,i)=>floor('grotto/'+i,k=>{
      for(const x of [-56,-17,31,57])crag(k,x,0,k.int(26,54),h*k.int(6,12)/10,true);
    })),
    floor('drip',k=>water(k,0,2,21,116)),
    ...[0,1,2].map(i=>floor('worn/'+i,({poly,line,int,pick})=>{
      for(const [a,b] of [[-13,1],[5,-6],[12,6]]) {
        const x=a+int(-3,3),y=b+int(-2,2),r=int(7,15);
        poly([[x-r,y],[x-3,y-5],[x+7,y-4],[x+r,y],[x+3,y+5]],pick(['#78726b','#837c71','#a29cab']),stoneBlue);
        line(x-r+1,y-1,x-4,y-5,'#b0a89b');
      }
    })),
    floor('lichen',k=>{
      for(let i=0;i<11;i++) {
        const x=k.int(-23,23),y=k.int(-10,10);
        k.oval(x,y,9,4,'#265251');k.oval(x,y-3,7,3,sea);
        k.rect(x-5,y-6,4,2,mint);
      }
    }),
    floor('fragments',k=>{
      for(let i=0;i<8;i++) {
        const x=k.int(-20,20),y=k.int(-7,9);
        k.diamond(x,y,8,4,stoneBlue,shade);k.diamond(x-2,y-3,5,2,k.pick([lip,lilac]));
      }
    }),
    floor('embers',({int,pick,rect})=>{
      for(let i=0;i<25;i++)rect(int(-38,34),int(-17,22),int(1,3),int(1,5),pick([ruby,orange,yellow]));
    }),
    floor('glint',({int,pick,rect})=>{
      for(let i=0;i<16;i++)rect(int(-32,32),int(-17,18),int(1,3),2,pick([stoneBlue,iris,lilac]));
    }),
    ...edges('shelf',({poly,line,int,pick},p,s)=>{
      poly([p(0,-2),p(32,-2),p(32,69),p(0,71)],night);
      for(let x=0;x<32;x+=4) {
        const h=int(32,88);
        poly([p(x,0),p(x+5,0),p(x+3,h*.74),p(x-3,h)],pick([shade,slate,s===1?night:stoneBlue]));
        line(...p(x,0),...p(x,int(9,32)),pick([slate,stoneBlue,lip]),2);
        line(...p(x,3),...p(x+4,int(3,6)),night,3);
      }
      for(let j=0;j<4;j++)line(...p(8*j,-1),...p(8*j+7,int(-2,1)),lip,3);
    }),
    // Keep the four stage markers independently addressable in the map.
    prop('deep-grate',({diamond,line})=>{
      diamond(0,0,29,14,night,lip);
      for(let j=-12;j<=12;j+=6)line(j-13,j*.5+7,j+13,j*.5-7,lip,3);
    },1,1,{walkable:true,layer:'floor',occludes:false}),
    prop('deep-bridge',({line,int,pick})=>{
      for(let j=-7;j<=7;j++) {
        const x=j*6,y=j*3;
        line(x-29,y+15,x+29,y-15,voidInk,10);
        line(x-29,y+15,x+29,y-15,pick([plum,clay,stoneBlue]),7);
        line(x-29,y+13,x+29,y-17,lip,2);
        for(const s of [-1,1])line(x+s*23,y-s*11,x+s*23+int(1,3),y-s*11,bone,2);
      }
    },1,1,{walkable:true,layer:'floor',occludes:false}),
    prop('deep-ward',k=>{
      stone(k,0,0,26,9,basalt);
      k.diamond(0,-44,22,45,stoneBlue,voidInk);k.diamond(0,-44,15,31,ruby,night);
      k.diamond(0,-44,7,19,orange);k.diamond(-1,-43,3,11,yellow);
    },1,1,{light:{color:'fire2',radius:3}}),
    prop('deep-lantern',k=>{
      stone(k,0,0,18,29,basalt);stone(k,0,-29,22,6,basalt);
      k.oval(0,-37,16,7,iris);
      for(const i of [-8,0,8])k.diamond(i,-49,7,i===0?22:12,lilac);
      k.diamond(0,-46,5,12,white);
    },1,1,{light:{color:'violet1',radius:3}}),
  ];
}

export function landscape(b,rand,gap,decals,{route,safe,searches,fightTiles}) {
  const basin=(x,y,cx,cy,w,h)=>((x-cx)/w)**2+((y-cy)/h)**2<1+.1*Math.sin(x*2+y);
  const shelf=(x,y)=>gap(x,y)<1.77 || basin(x,y,8,19,7,6.6) ||
    basin(x,y,20,8,6.4,5.4) || basin(x,y,28,22,5.7,5.5) || basin(x,y,40,17,6.6,6.8);
  const edges=[],flakes=[],rock=[],falls=[];
  const keep=[...route,...searches,safe,[37,13],[6,15],[20,17],...fightTiles.map(([x,y])=>[x+1,y-1])];
  b.place('watcher',35,12);
  b.place('leviathan',4,14);
  b.place('leviathan',17,4);
  b.place('deep-grate',10,19);
  b.place('deep-bridge',26,14);
  for(const [frame,points] of [
    ['deep-ward',[[17,10],[23,6]]],
    ['deep-lantern',[[36,17],[39,14],[42,14],[44,16],[39,21],[32,24]]],
    ['ember-well',[[16,6],[20,11],[23,5],[24,9]]],
    ['singing-stone',[[23,21],[25,25],[29,18],[31,21],[28,26],[33,23]]],
    ['glowcaps',[[5,17],[9,14],[13,15],[13,21],[10,23],[3,20],[7,23]]],
  ]) for(const [x,y] of points)b.place(frame,x,y);
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++) {
    const d=gap(x,y);
    if(!shelf(x,y)){
      b.block(x,y);
      if(b.occupied[y][x] || Math.hypot(x-20,y-17)<5.6)continue;
      if(!shelf(x-1,y-1) && !shelf(x+1,y+1) && d>4.8 && rand.chance(.18) && !inFrontOf(keep,x,y,115,172) && x+y>=4)
        back(rock,'grotto/'+rand.int(0,2),x,y);
      else if(rand.chance(.24))back(decals,'glint',x,y);
    } else {
      // In this projection a full drop spans almost three more rows
      // of both axes. Cut it short over a lower stretch of the trail.
      if(![1,2,3].some(j=>shelf(x+j,y+j)))rim(edges,'shelf',x,y,shelf);
      if(d<.85 && x<34 && (x<24 || y>17))back(flakes,'worn/'+rand.int(0,2),x,y);
      if(d>1.79 && !b.occupied[y][x] && rand.chance(.42))
        back(flakes,x<15?'lichen':x<26 && y<14?'embers':'fragments',x,y);
      if(x<15 && !shelf(x+2,y+2) && (!shelf(x+1,y)||!shelf(x,y+1)) && rand.chance(.27))back(falls,'drip',x,y);
      if(x>=15 && x<26 && y<13 && d>1.32 && rand.chance(.24))back(flakes,'embers',x,y);
    }
    if(b.occupied[y][x] || d<3.4 || Math.hypot(x-20,y-17)<5 || Math.hypot(x-37,y-13)<3.5)continue;
    if(!inFrontOf(keep,x,y,92,146) && rand.chance(.057))b.place('tooth/'+rand.int(0,3),x,y);
  }
  decals.push(...rock.sort(backToFront));
  back(decals,'mouth',19.75,17.5);
  decals.push(...edges.sort(backToFront),...falls,...flakes);
  back(decals,'iris',40.5,16.5);
  return (x,y)=>{
    if(!shelf(x,y))return 'abyss';
    if(x<15)return 'deep-flood';
    if(y<13 && x<27)return 'deep-ember';
    if(x<34)return y<=17 && x>=25?'stair':'deep-echo';
    return 'deep-vault';
  };
}
