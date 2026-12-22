// The Cinder Aerie. From a clutch of broken shells at the hatch stair,
// cross a suspended spine and climb through the clouds to Veyr's nest.
import { floor, prop } from './outside-kit.mjs';
import { paintSignalLantern } from './raid-art.mjs';

export const size = [39,41];
export const route = [
  [6,32], [11,32], [16,31], [18,28], [21,26], [24,23], [28,19],
  [30,16], [30,13], [27,10], [23,11], [19,13], [15,12], [11,10], [10,8],
];
export const safe = [8,31];
export const stops = [
  [2,[19,29],[17,31]], [5,[24,23]], [8,[33,11],[31,13]], [13,[8,12],[13,8]],
];

const nest=(x,y)=>Math.hypot(x-11,y-10)<6.95;
const stair=(x,y)=>Math.hypot(x-17,y-31)<5.65;
export const bridge=(x,y)=>Math.abs(x+y-47)<=2 && Math.abs(x-y-1)<=7;
export function land(x,y){
  return (Math.hypot(x-6,y-32)<4.4 || x>=8 && x<=15 && y>=30 && y<=33)
    || stair(x,y) || (x>=18 && x<=22 && y>=25 && y<=29 && x-y<=-4)
    || (x>=26 && x<=32 && y<=20 && y>=13 && x-y>=6)
    || (x>=24 && x<=35 && y>=7 && y<=17 && Math.abs(x-30)+Math.abs(y-12)<=8)
    || (x>=13 && x<=26 && Math.abs(y-(12+Math.cos((x-18)*.45)))<=2.2)
    || nest(x,y);
}

export function bank(x,y,side){
  if(y>=25){
    if (x<=9) return y<=29?'saddle':'roost-base';
    if (x<=14) return 'ascent';
    return side===1 && x<=19?'hatch':'hatch-spur';
  }
  if (x<=17) return y<=12?'pinnacles':x<12?'nest-base':'nest-spur';
  if (x<=25) return 'ridge';
  if (y<=15) return 'signal';
  return side===1 && x<=32?'landing':'landing-spur';
}

const night='#1a1423', dark='#292332', cliff='#39283a', plum='#513d45', shale='#75525a';
const red='#81201c', vermilion='#d9471c', fire='#ff8b21', flame='#ffcb42', light='#fff4b5';
const ivory='#f4e8cb', bone='#d4b98a', root='#72402b', bark='#a05c32', tan='#d8995a';
const sides=[-1,1];

export function surface(x,y){
  if(!land(x,y)) return 'updraft';
  if(nest(x,y))return 'brushwood';
  if((y<=14 && x>=17 && x<=24) || (x>=10 && x<=13 && y>=30))return 'tread';
  return land(x-1,y)&&land(x+1,y)&&land(x,y-1)&&land(x,y+1)?'scoria':'rim';
}

function flakes(k,c){
  const {rect,poly,int,pick}=k;
  rect(-32,-16,64,32,c);
  for(let i=0;i<10;i++){
    const x=int(-27,24),y=int(-13,11),w=int(3,10),h=int(2,6);
    poly([[x-w,y],[x+2,y-h],[x+w,y-1],[x+w-3,y+h/2],[x-3,y+h]],pick([plum,'#614146',shale,c,c]));
    if(i%2===0)k.line(x-w,y+1,x-5,y+3,cliff);
  }
}
export const surfaces={
  updraft:({rect,line,int,pick})=>{
    rect(-32,-16,64,32,'#292d4a');
    for(let i=0;i<8;i++){
      const x=int(-32,20),y=int(-12,12);
      line(x,y,x+int(4,12),y-1,i>1?'#343851':'#434261');
    }
    for(let i=0;i<3;i++)rect(int(-22,22),int(-10,11),2,1,pick(['#8c3441','#75525a','#cbad9e']));
  },
  scoria:k=>flakes(k,'#614146'),
  rim:k=>{
    flakes(k,cliff);
    k.path([[-27,-1],[-11,2],[2,-4],[7,-2],[23,-7]],night,3);
    k.path([[-26,-2],[-10,1],[2,-5],[8,-3],[22,-7]],vermilion,2);
    k.line(-9,0,3,-5,fire);
  },
  tread:k=>{
    flakes(k,plum);
    for(let i=-12;i<=12;i+=8){
      const p=[[i-16,-8-i/2],[i+15,8-i/2]];
      k.path(p,night,7);k.path(p,shale,5);
      k.line(i-12,-7-i/2,i+11,4-i/2,'#b17857',2);
    }
  },
  brushwood:({rect,line,int,pick})=>{
    rect(-32,-16,64,32,'#53363a');
    for(let i=0;i<20;i++){
      const x=int(-27,16),y=int(-11,12),w=int(5,18),h=int(-7,9);
      line(x,y,x+w,y+h,pick([cliff,plum,'#614146',root]),3);
      if(i%4===0)line(x,y-1,x+w,y+h-1,bark);
    }
  },
};

// Shattered volcanic glass hanging down, with a thin hot seam on the lit lip.
export function edge({poly,line,path,int,pick,rect},s){
  const point=(u,z)=>[s*(u-32),u/2+z],w=32;
  poly([point(0,0),point(w,0),point(w,43),point(0,43)],night);
  for(let i=0;i<w;i+=16){
    const h=int(57,128), tip=point(i+int(3,15),h);
    const a=point(i,0),b=point(i+16,0),c=point(i+int(4,13),int(18,43));
    poly([a,b,point(i+16,43),tip,point(i,45)],pick([night,'#171f3d',dark]),night);
    poly([a,b,c,tip,point(i,41)],s>0?'#343851':dark);
    poly([a,b,c],pick([plum,shale,cliff]));
    path([a,point(i+3,12),c,tip],s>0?'#434261':'#313547');
    if(int(1,4)===1){
      const v=point(i+4,int(22,57));
      path([b,c,v],red,4);path([b,c,v],fire);
      rect(v[0],v[1]+5,2,4,flame);
      rect(v[0]-3,v[1]+21,2,3,vermilion);
    }
    path([a,point(i+8,int(1,6)),b],dark,3);
    line(...a,...point(i+11,0),int(0,2)===0?fire:shale,2);
  }
}

function plume({poly,line,rect,int},x,y,r,h){
  for(const [t,c] of [[1,red],[.83,vermilion],[.63,fire],[.44,flame],[.24,light]]){
    const p=(u,v)=>[x+r*t*u,y-h*t*v];
    poly([p(-1,.18),p(-.83,.58),p(-.48,.47),p(-.19,.84),p(.28,1),p(.16,.67),
      p(.49,.39),p(.88,.68),p(1,.27),p(.66,.07),p(.08,0),p(-.55,.04)],c);
  }
  for(let i=0;i<6;i++){
    const u=x+int(-r,r),v=y-int(.6*h,1.4*h);
    line(u,v,u+2,v-4,i%2?flame:vermilion,2);
    rect(u-3,v-7,2,2,fire);
  }
}

// A curled talon. Uneven ridges give the ivory a knuckle at its root.
function claw({poly,path,line},x,y,s,h,w){
  const p=(a,b)=>[x+s*w*a,y-h*b];
  poly([p(-.27,0),p(-.15,.25),p(.1,.49),p(.47,.71),p(.73,1),p(.76,.6),
    p(.56,.32),p(.34,.14),p(.28,-.04)],'#99746c',night);
  poly([p(-.2,.04),p(.06,.45),p(.48,.72),p(.7,.96),p(.57,.57),p(.23,.19),p(.1,0)],bone);
  path([p(-.13,.21),p(.12,.48),p(.48,.71),p(.71,.96)],ivory,3);
  for(let i=0;i<3;i++)line(...p(-.22+i*.069,.11+.089*i),...p(.31+i*.051,.04+.085*i),shale,2);
}

function egg(k,x,y,r,broken=false){
  const {poly,path,line,int,oval}=k;
  const p=(u,v)=>[x+r*u,y-r*v];
  const crown=broken?[[-.93,1.45],[-.51,.99],[-.25,1.64],[.12,1.21],[.46,1.54],[.71,1.19],[.93,1.51]]
    :[[-.85,1.79],[-.57,2.34],[-.21,2.63],[.2,2.61],[.57,2.29],[.9,1.65]];
  poly([...crown.map(a=>p(...a)),p(1,.81),p(.82,.39),p(.47,.1),p(-.27,0),p(-.74,.27),p(-.98,.73)],'#99746c',night);
  poly([...crown.slice(0,-1).map(a=>p(...a)),p(.68,.69),p(.31,.18),p(-.37,.11),p(-.84,.51),p(-.96,.91)],bone);
  poly([p(-.9,1.39),p(-.52,broken?1:2.22),p(-.12,broken?1.18:2.53),
    p(.22,broken?1:2.39),p(-.03,1.14),p(-.44,.44),p(-.78,.61)],ivory);
  if(broken){
    path(crown.map(a=>p(...a)),light,3);
  }else{
    const split=[[.2,2.6],[-.17,1.96],[.18,1.71],[-.27,1.39],[.09,.89],[-.31,.48],[-.2,.1]].map(a=>p(...a));
    path(split,red,6);path(split,fire,4);path(split,light,2);
    path([p(-.15,1.4),p(-.5,1.31),p(-.61,1.62),p(-.86,1.56)],vermilion,2);
  }
  for(let i=0;i<16;i++){
    const u=int(19,74)/100,v=int(50,broken?93:161)/100;
    line(...p(u,v),...p(u-.08,v-.02),i%2?ivory:'#a8693a',2);
  }
  oval(x-r*.44,y-r*.73,r*.08,r*.1,light);
}

function brambles({line,poly,pick,int},x,y,w,h,n,front=false){
  for(let j=0;j<n;j++){
    const t=int(0,314)/100+(front?0:Math.PI);
    const u=x+w*Math.cos(t),v=y+h*Math.sin(t)+int(-7,6);
    const a=-Math.sin(t)*int(12,43),b=Math.cos(t)*int(7,19);
    const c=pick([root,bark,shale,'#53363a',cliff]);
    poly([[u-a,v-b],[u,v-6],[u+a,v+b-4],[u,v+6]],c,night);
    line(u-a,v-b,u,v-5,pick([tan,shale,red]),2);
    if(j%3===0)line(u,v-5,u+a*.7,v+b*.8-5,vermilion,2);
  }
}

function perch(k){
  const {oval,line,poly}=k;
  oval(-19,4,105,29,night);oval(-22,-3,99,29,red);
  for(const s of sides){
    claw(k,-25+s*51,-7,s,134,58);
    plume(k,-25+s*62,-17,20,78);
  }
  brambles(k,-22,-19,88,23,42);
  plume(k,-22,-16,45,118);
  egg(k,-50,-13,27);egg(k,-8,-12,36);
  egg(k,34,-5,20,true);
  brambles(k,-22,-7,86,21,56,true);
  for(const s of sides){
    claw(k,-21+s*71,9,s,66,45);
    plume(k,-23+s*57,6,11,42);
  }
  for(let i=0;i<5;i++){
    const x=-79+i*27;
    poly([[x,14],[x+9,6],[x+15,14],[x+9,25]],red,night);
    line(x+8,12,x+9,18,flame,3);
  }
}

function stairway(k){
  const {poly,line,path,oval}=k;
  oval(0,4,106,29,night);
  for(const s of sides)claw(k,s*51,-12,s,111,53);
  for(let i=0;i<9;i++){
    const y=16-i*11,w=72-i*3;
    poly([[-w,y],[0,y+13],[w,y],[w,y-8],[0,y+5],[-w,y-8]],cliff,night);
    poly([[-w,y-8],[-w+9,y-16],[w-9,y-16],[w,y-8],[0,y+5]],shale,night);
    path([[-w,y-8],[0,y+5],[w,y-8]],i%3===0?flame:tan,2);
    line(-w+8,y-6,-w+20,y-4,ivory,2);
  }
  plume(k,-5,-86,26,54);egg(k,-4,-78,29,true);
  for(const s of sides){
    for(let i=0;i<6;i++){
      const x=s*(79-i*5),y=10-16*i;
      claw(k,x,y,s,32,28);
      line(x-3,y,x+4,y-1,vermilion,4);
    }
  }
}

function span(k){
  const {poly,line,path,int,pick,oval}=k;
  // The entire arched bridge is one low, passable prop.
  for(const s of sides){
    poly([[0,37],[s*214,36],[s*187,107],[s*153,79],[s*90,61],[0,57]],cliff,night);
    for(let j=0;j<7;j++){
      const x=s*(56+j*22),y=58+j*j*.68;
      poly([[x-10,y-12],[x+11,y-13],[x+s*9,y+20]],shale,night);
      poly([[x-9,y-11],[x+2,y-12],[x+s*9,y+19]],bone);
      line(x-9,y-7,x+s*9,y+18,bone);
    }
  }
  for(let i=-14;i<=14;i++){
    const x=i*15,y=-16*Math.pow(i/14,2);
    poly([[x-8,y-53],[x+7,y-53],[x+8,y+45],[x+3,y+50],[x-8,y+47]],pick([plum,'#614146',shale]),night);
    for(let j=0;j<9;j++){
      const u=x+int(-6,6),v=y+int(-52,38);
      line(u,v,u+1,v+int(2,14),pick([plum,'#614146',cliff,shale]));
    }
    for(const z of [-44,36])oval(x,y+z,3,3,night);
  }
  for(const d of [-1,1]){
    const y=44*d;
    for(const s of sides){
      const x=s*182;
      claw(k,x,y-8,s, d<0?66:83,52);
      for(let j=0;j<3;j++)line(x-9,y-j*5,x+14,y-5-j*5,bark,4);
      plume(k,x,y-6,17,58);
    }
    for(let i=-8;i<=8;i++){
      const x=i*21,h=i*i*.8;
      line(x,y-18-h,x,y-h*.22,night,7);
      line(x-2,y-18-h,x-2,y-h*.22,bone,2);
    }
    const rope=Array.from({length:21},(_,i)=>[(i-10)*18,y-18-(i-10)**2*.56]);
    path(rope,night,9);path(rope,root,6);path(rope,tan,2);
    for(let i=0;i<20;i+=2){
      const [u,v]=rope[i];
      line(u-2,v+3,u+2,v-3,ivory,2);
      line(u+4,v+3,u+8,v-3,bone,2);
    }
    const rim=rope.map(([x,v])=>[x,y+(v-y+18)*.28]);
    path(rim,night,7);path(rim,shale,4);
    for(let j=0;j<20;j+=2)line(...rim[j],...rim[j+1],fire,2);
  }
}

// Tavin's lantern is the existing trophy drawing. Hang it intact from
// a bracket or the lintel rather than baking a substitute into the door.
function lit(name,paint,points,w=1,d=1){
  const f=prop(name,paint,w,d,{light:{color:flame,radius:3}});
  for(const [x,y] of points)paintSignalLantern(f.canvas,f.anchorX+16*(w-d)+x,f.anchorY+8*(w+d)+y);
  return f;
}

function signal(k){
  const {poly,line,path,rect,oval}=k;
  oval(0,3,113,23,night);
  for(const s of sides){
    poly([[0,0],[s*89,8],[s*81,-59],[s*58,-116],[0,-151]],cliff,night);
    poly([[s*72,-6],[s*101,-3],[s*89,-86],[s*53,-123]],plum,night);
    path([[s*101,-6],[s*87,-85],[s*51,-118]],red,3);
    claw(k,68*s,1,s,117,59);
    path([[s*53,2],[s*43,-87],[0,-130]],night,17);
    path([[s*53,2],[s*43,-87],[0,-130]],vermilion,10);
    path([[s*53,2],[s*43,-87],[0,-130]],flame,3);
  }
  poly([[-45,1],[-34,-84],[0,-112],[34,-84],[45,1]],night);
  for(const s of sides){
    for(let i=0;i<4;i++){
      const x=s*(i*9+6);
      line(x,0,x,-97+i*8,plum,7);line(x-s*3,0,x-s*3,-97+i*8,shale);
    }
    for(const y of [-55,-19]){
      rect(s<0?-41:3,y,38,7,night);
      line(s*5,y,s*39,y,bark,2);
      for(const x of [10,23,35])oval(s*x,y+3,2,2,flame);
    }
    k.diamond(10*s,-38,5,9,tan,night);
    plume(k,81*s,1,17,53);
  }
  k.diamond(0,-101,24,29,night,fire);
  k.diamond(0,-101,18,21,red,flame);
  line(0,-124,0,-109,ivory,2);
  for(const s of sides)line(-53*s,-4,0,5,bone,4);
}

function gust(k){
  const {int,pick,line,oval}=k;
  for(let i=0;i<25;i++){
    const x=int(-106,105),y=int(-25,25)-.14*x,w=int(16,58),h=int(6,22);
    oval(x,y,w,h,'#434261');
    oval(x,y+2,w,h-2,pick(['#343851','#434261','#564352']));
    line(x-w,y+3,x+w+9,y-2,'#343851',4);
  }
  for(let j=0;j<4;j++){
    const x=-108+j*61,y=int(-10,17)-x*.12;
    oval(x,y,45,15,'#564352');
    oval(x,y-4,44,14,'#434261');
    for(let i=0;i<8;i++){
      const u=x+int(-24,24),v=y+int(11,17);
      line(u,v,u+int(13,47),v-int(1,3),i%3?'#75525a':'#8c3441',2);
    }
    line(x+9,y+13,x+48,y+11,'#d78b43');
  }
  for(let j=0;j<16;j++){
    const x=int(-135,120),y=int(-38,38);
    line(x,y,x+int(19,66),y-int(1,7),'#555673',2);
  }
}

function snag(k){
  const {poly,path,line,int}=k;
  for(const s of sides){
    const p=(x,y)=>[s*x,-y];
    poly([p(-14,2),p(3,61),p(47,83),p(65,129),p(56,80),p(86,90),p(109,112),p(94,78),
      p(54,67),p(19,40),p(16,13),p(51,0),p(9,3),p(4,-9)],cliff,night);
    path([p(6,13),p(14,44),p(57,73),p(87,83),p(109,112)],s<0?tan:red,3);
    path([p(50,74),p(62,107),p(65,128)],vermilion,3);
    path([p(11,70),p(42,109),p(46,164)],night,8);
    path([p(14,70),p(45,109),p(46,164)],root,3);
    plume(k,86*s,-86,13,47);
    for(let i=0;i<12;i++){
      const x=s*int(53,91),y=-int(63,127);
      line(x,y,x+int(4,11),y-4,i%3?red:fire,2);
    }
  }
  poly([[-31,6],[-12,-44],[-19,-83],[-8,-142],[13,-179],[1,-114],[13,-62],[1,-30],[24,5]],dark,night);
  path([[-20,2],[-6,-53],[-14,-80],[-6,-132],[12,-176]],shale,3);
  path([[3,-26],[4,-56],[-7,-82],[-1,-95]],red,6);
  path([[2,-39],[3,-56],[-8,-81],[-2,-95]],fire,2);
  plume(k,-11,-13,14,52);
}

function updraft(k){
  const {poly,path,line,rect,int,pick}=k;
  for(const [x,y,h,w] of [[-54,25,53,19],[-12,1,131,37],[49,-22,54,20]]){
    poly([[x-w,y],[x,y-h],[x+w,y-8],[x+4,y+36]],'#343851',night);
    poly([[x-w,y],[x,y-h],[x-8,y],[x+4,y+36]],'#564352');
    path([[x-w,y],[x,y-h],[x-8,y]],'#75525a',2);
    for(let i=0;i<6;i++){
      const u=x+int(-35,26),v=y-int(-25,57);
      line(u,v,u+6,v-10,pick([fire,red,shale]),2);
      rect(u+8,v-14,2,2,flame);
    }
  }
  for(let i=0;i<12;i++){
    const x=int(-116,61),y=int(4,24);
    line(x,y,x+int(18,62),y-4,i%2?'#434261':'#75525a',3);
  }
}

function spire(k){
  const {line,poly,oval,int}=k;
  for(const [x,h,w] of [[21,86,27],[-16,131,27],[-34,59,22],[7,71,26]]){
    const p=(a,b)=>[x+w*a,-h*b];
    poly([p(-1,.12),p(-.7,.65),p(.36,1),p(1,.17),p(.3,0)],night,night);
    poly([p(-.92,.14),p(-.65,.65),p(.36,1),p(.17,.61),p(.32,.05)],plum);
    poly([p(-.62,.67),p(.36,1),p(.15,.66)],shale);
    line(...p(-.6,.67),...p(.36,1),fire,2);
    k.path([p(.32,.91),p(.56,.63),p(.27,.54),p(.42,.23)],red,3);
    for(let i=0;i<8;i++)oval(x+int(-16,13),int(-8,1),int(2,6),3,cliff);
  }
}

function roost(k){
  const {oval,line,path,pick,poly,int}=k;
  oval(0,0,200,102,night);
  brambles(k,0,0,191,90,140);
  for(let i=0;i<18;i++){
    const t=Math.PI*i/9;
    const p=(r,d=0)=>[r*Math.cos(t+d),r*.5*Math.sin(t+d)];
    poly([p(129,-.2),p(214,-.05),p(157,.19),p(127,.2)],cliff,night);
    path([p(140,-.18),p(214,-.05),p(181,.04)],pick([tan,red,fire]),3);
    line(...p(149,-.09),...p(200,-.04),shale,3);
  }
  for(const s of sides)for(let j=0;j<4;j++)plume(k,s*(87+j*28),-68+j*11,17,48+j*6);
  oval(0,0,151,72,root);oval(0,0,147,68,'#53363a');
  for(let i=0;i<390;i++){
    const t=k.rand()*Math.PI*2,r=int(42,143);
    line(Math.cos(t)*r,Math.sin(t)*r*.45,Math.cos(t+.12)*r,Math.sin(t+.12)*r*.45,pick([plum,'#614146',cliff]),2);
  }
  brambles(k,0,0,186,85,144,true);
  for(const s of sides)for(let j=0;j<4;j++)plume(k,s*(106+j*22),86-j*9,9,21+j*5);
}

export function scenery(){
  return [
    prop('hatch-stair',stairway,2,2),
    prop('ash-bridge',span,1,1,{walkable:true,occludes:false,sortY:0}),
    lit('signal-door',signal,[[0,-92]],2,2),
    prop('ashwing-perch',perch,2,2),
    floor('roost',roost),floor('gust',gust),floor('thermal',updraft),
    prop('snag',snag,2,2),prop('spire',spire),
    prop('talons',k=>{
      for(const s of sides)claw(k,28*s,0,s,89,43);
      plume(k,0,0,23,68);
    }),
    prop('shells',k=>{
      brambles(k,0,-9,42,16,22);
      egg(k,15,-5,21,true);egg(k,-14,-1,15);
      brambles(k,0,-1,44,10,24,true);
    }),
    lit('signal-lamp',k=>{
      k.oval(0,0,22,7,night);
      k.line(-12,0,-12,-60,night,7);k.line(-14,-1,-14,-61,bark,3);
      k.line(-18,-57,21,-60,root,6);k.line(-18,-59,21,-62,tan,2);
      k.oval(10,-34,20,21,'#ff8b2142');k.line(10,-59,10,-45,night,3);
      claw(k,-11,3,-1,39,22);
    },[[10,-29]]),
  ];
}

export const props=[
  ['snag',4,34],['shells',4,30],['signal-lamp',8,35],['talons',8,29],
  ['spire',11,33],['signal-lamp',13,30],['snag',14,34],['shells',16,35],
  ['talons',15,27],['signal-lamp',18,26],['spire',20,35],['shells',22,28],
  ['gust',6,23],['gust',12,20],['gust',20,21],['gust',27,28],['gust',32,27],
  ['thermal',9,23],['thermal',21,7],['thermal',30,31],['thermal',20,19],
  ['snag',30,18],['shells',34,16],['talons',27,15],['signal-lamp',31,10],
  ['spire',28,7],['spire',24,9],['signal-lamp',23,13],['shells',19,11],
  ['gust',21,6],['gust',13,3],['gust',5,19],['gust',31,33],
  ['snag',14,6],['talons',11,5],['spire',6,8],['shells',6,11],
  ['signal-lamp',16,13],['roost',11,10],['spire',8,6],
];
