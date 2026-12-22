// Ironwake. A chain of curtain walls across a rough strait. Copper roofs,
// white salt lines and the Keeper's navy and gold pennants lead inland.
import { prop, floor } from './outside-kit.mjs';

export const size = [47, 33];
export const route = [
  [4,24], [9,24], [13,24], [13,19], [13,14], [11,10], [17,9],
  [22,9], [26,9], [26,16], [25,21], [30,21], [34,21], [39,18], [41,19],
];
export const safe = [19,9];
// Route index, north corner of the landmark, optional enemy seat.
export const stops = [
  [2,[16,22],[14,24]], [5,[8,12]], [7,[25,7],[23,9]], [10,[22,23]], [13,[42,16],[40,16]],
];

const inYard = (x,y) => x>=21 && x<=30 && y>=18 && y<=25;
const fort = (x,y) => Math.abs(x-39)<=5 && Math.abs(y-18)<=5 && Math.abs(x-39)+Math.abs(y-18)<=8;
export function land(x,y) {
  return (x>=2 && x<=9 && y>=23 && y<=26)     // jetty
    || (x>=10 && x<=17 && y>=21 && y<=28)   // lock
    || (x>=11 && x<=14 && y>=14 && y<=20)   // causeway
    || (x>=7 && x<=16 && y>=6 && y<=13)     // winch room
    || (x>=17 && x<=28 && y>=7 && y<=11)    // floodwall
    || (x>=24 && x<=28 && y>=12 && y<=17)
    || inYard(x,y) || (x>=31 && x<=35 && y>=19 && y<=22) || fort(x,y);
}

export function bank(x,y,side) {
  if (x>=35 && fort(x,y)) return side===1 ? 'battery-front' : 'battery-flank';
  if (x>=31) return 'gangway';
  if (x>=21 && y>=18) return side===1 ? 'parade' : 'parade-flank';
  if (x>=17 && y<18) return side===1 ? 'floodwall' : 'east-wall';
  if (y<14) return x<14 ? 'winch' : 'winch-flank';
  if (y<21) return 'causeway';
  if (x<10) return 'jetty';
  return side===1 ? 'sea-lock' : 'spillway';
}

const ink='#10172b', navy='#243253', blue='#2b4267', steel='#5378a0', grey='#8394a1';
const pearl='#bccad3', white='#eef4f7', cream='#fff4b5', gold='#ffcf54', ochre='#b67b1d';
const rust='#72402b', tar='#39283a', oak='#a05c32', honey='#d8995a';
const dark='#114351', jade='#166774', patina='#22a39d', foam='#6fd8cf', sky='#c5ebff';
const sides=[-1,1];

export function surface(x,y) {
  if (!land(x,y)) return 'strait';
  if (x<10 && y>20 || x>30 && x<34) return 'deck';
  if (fort(x,y)) return fort(x-1,y)&&fort(x+1,y)&&fort(x,y-1)&&fort(x,y+1)?'battery':'brass';
  if (inYard(x,y) && (x===21 || x===30 || y===18 || y===25)) return 'brass';
  if ((y>=14 && y<=20 && (x===11 || x===14)) || (x>=17 && y===11)) return 'gutter';
  return 'granite';
}

function stones({ rect, line, path, diamond, int, pick }, hue, trim) {
  rect(-32,-16,64,32,'#293847');
  diamond(0,0,31,15,hue);
  path([[-30,0],[0,-15],[29,0]],trim,2);
  line(-14,-7,14,7,'#3a4e60');
  line(-13,-7,15,7,trim);
  line(-14,7,0,0,'#3a4e60');
  for(let i=0;i<14;i++)rect(int(-22,20),int(-9,10),int(1,4),1,pick([trim,'#445b6d',hue]));
}
export const surfaces = {
  strait: ({rect,int,path,pick})=>{
    rect(-32,-16,64,32,'#1a4269');
    for(let i=0;i<22;i++){
      const x=int(-34,24),y=int(-15,14);
      rect(x,y,int(3,18),int(1,3),pick(['#194c77','#1c5483','#243253','#194c77']));
    }
    for(let i=0;i<4;i++){
      const x=int(-17,8),y=int(-8,7);
      path([[x,y+1],[x+4,y],[x+8,y],[x+13,y+1]],i===0?'#3d96c8':'#2169a1');
    }
  },
  granite:k=>stones(k,'#617689','#8d8e99'),
  battery:k=>stones(k,'#516976','#748394'),
  brass:k=>{
    stones(k,blue,steel);
    k.diamond(0,0,24,12,navy,ochre);
    k.diamond(0,0,17,8,jade,gold);
    k.diamond(0,0,7,3,cream);
  },
  gutter:k=>{
    stones(k,blue,grey);
    for(let i=-10;i<=10;i+=5)k.line(i-8,-4-i/2,i+8,4-i/2,ink,3);
  },
  deck:({rect,line,int})=>{
    rect(-32,-16,64,32,rust);
    for(let i=-16;i<16;i+=6){
      line(i-17,-8-i/2,i+16,8-i/2,tar,6);
      line(i-17,-8-i/2,i+16,8-i/2,oak,5);
      line(i-16,-10-i/2,i+16,6-i/2,honey);
      const n=int(-9,9);
      line(i+n,n/2-i/2,i+n+5,n/2-i/2+2,rust);
    }
  },
};

// Stonework drops into a scalloped line of white water. The anchor is
// the middle of the first tile, 32px in from the rear end of the quay.
export function edge({poly,line,path,rect,int,pick},s) {
  const p=(u,v)=>[s*(u-32),u/2+v], w=32;
  const face=(u,v,a,b,c)=>poly([p(u,v),p(a,v),p(a,b),p(u,b)],c);
  face(0,0,w,42,ink);
  for(let j=0;j<4;j++)for(let i=-(j%2)*10;i<w;i+=20){
    const a=Math.max(i,0),b=Math.min(w,i+19);
    face(a,10*j,b,10*j+9,j>2?dark:s>0?pick([blue,'#374f73']):navy);
    line(...p(a,10*j),...p(b,10*j),s>0?'#496187':blue);
  }
  for(let i=0;i<w;i+=32){
    face(i+6,14,i+25,23,ink);
    face(i+9,16,i+22,20,dark);
    for(let t=0;t<3;t++)face(i+10+t*5,14,i+11+t*5,22,steel);
    face(i,1,i+4,41,blue);
    line(...p(i,3),...p(i,36),grey,2);
    line(...p(i+5,4),...p(i+5,34),ink,2);
    face(i,30,i+5,35,ochre);
  }
  face(0,-1,w,6,navy);
  line(...p(0,0),...p(w,0),pearl,2);
  line(...p(0,5),...p(w,5),steel,2);
  for(let u=0;u<w;u+=2){
    const [x,y]=p(u,int(38,44));
    rect(x-5,y,10,4,'#226fab');
    rect(x-3,y-1,int(3,10),2,pick([sky,foam,'#44a6dc']));
    if(int(0,4)===1)path([[x,y-3],[x+s*4,y-6],[x+s*6,y-9]],white);
  }
}

function flag({poly,line,path},x,y,h=38){
  line(x,y,x,y-h,ink,5);line(x-1,y,x-1,y-h,honey,2);
  const t=y-h;
  poly([[x,t],[x+18,t-4],[x+29,t-1],[x+50,t-6],[x+39,t+5],[x+48,t+12],[x+27,t+17],[x+16,t+13],[x,t+17]],jade,ink);
  path([[x,t+1],[x+18,t-3],[x+29,t],[x+47,t-4]],foam,2);
  path([[x,t+15],[x+16,t+11],[x+28,t+15],[x+43,t+11]],gold,2);
  line(x+8,t+1,x+8,t+13,cream,3);
  line(x+4,t+8,x+19,t+5,cream,2);
}

function drum({poly,line,oval,rect},x,y,r,h,light,mid,shade){
  const d=Math.round(r*.36);
  oval(x,y,r+1,d+1,ink);
  rect(x-r-1,y-h,2*r+3,h,ink);
  oval(x,y-1,r,d,mid);rect(x-r,y-h,2*r+1,h,mid);
  poly([[x+2,y-h],[x+r,y-h],[x+r,y],[x+r*.72,y+d*.65],[x+2,y+d-1]],shade);
  line(x-r+4,y-h,x-r+4,y+1,light,2);
  oval(x,y-h,r+1,d+1,ink);oval(x,y-h,r,d,light);oval(x,y-h+2,r-2,d-2,mid);
}

function turret(k,x,y,rise,roof){
  const {line,poly,rect,path}=k;
  const band=(z,r,h,c=grey,b=blue,a=navy)=>drum(k,x,y-z,r,h,c,b,a);
  band(0,39,10);band(10,35,5);band(15,35,3,gold,ochre,rust);
  band(18,33,rise-18,pearl,'#617689','#374f73');
  for(let j=16;j<rise-7;j+=10){
    path([[x-32,y-j],[x-22,y-j+8],[x,y-j+11],[x+22,y-j+8],[x+32,y-j]],blue);
    for(let i=-30+(j%20);i<32;i+=19){
      const dy=11-Math.round(i*i/95);
      line(x+i,y-j+dy,x+i,y-j+dy-8,blue);
    }
  }

  for(const i of [-23,0,23]){
    const v=y-rise+22-i*i/90;
    rect(x+i-4,v,9,19,ink);
    rect(x+i-2,v+2,4,12,patina);
    line(x+i-2,v+2,x+i-2,v+10,cream);
    line(x+i-5,v+18,x+i+5,v+18,grey,2);
  }
  band(rise-10,37,9);band(rise-1,40,4,cream,gold,ochre);
  const t=y-rise;
  if(roof){
    for(let i=0;i<4;i++){
      const r=43-i*10, z=t-i*10;
      poly([[x-r,z],[x,z+12-i*3],[x+r,z],[x,z-31]],dark,ink);
      poly([[x-r+2,z],[x,z+10-i*3],[x,z-29]],jade);
      path([[x-r+2,z],[x,z-29],[x-7,z+7-i*3]],patina,2);
      line(x-r+3,z,x,z+10-i*3,foam,2);
    }
    flag(k,x,t-57,27);
  }else{
    for(const i of [-32,-16,0,16,32]){
      const v=t+9-Math.abs(i)/4;
      rect(x+i-7,v-12,14,15,ink);rect(x+i-6,v-10,12,11,blue);
      rect(x+i-6,v-11,12,3,pearl);
    }
  }

}

function gate(k){
  const {rect,line,poly,path,int,oval}=k;
  oval(0,0,125,28,'#10172b78');
  oval(0,8,80,28,'#1c5483');oval(0,8,72,22,jade);
  for(let i=0;i<32;i++)rect(int(-55,52),int(17,29),int(2,12),2,foam);
  rect(-65,-85,130,76,ink);
  for(let x=-48;x<=48;x+=12){
    rect(x,-66,6,51,steel);rect(x,-66,2,49,pearl);
    poly([[x-2,-31],[x+7,-31],[x+3,-18]],grey,ink);
  }
  for(let y=-60;y<-30;y+=19)rect(-53,y,106,4,blue);
  for(let x=-56;x<=56;x+=3){
    const y=int(-28,-19);
    rect(x,y,4,14-y,patina);rect(x,y,2,int(15,30),foam);
    oval(x,int(10,18),int(3,8),int(2,6),white);
  }
  rect(-81,-101,162,35,navy);rect(-74,-95,148,22,blue);
  for(let i=0;i<3;i++)rect(-70,-100+13*i,140,3,i===1?steel:gold);
  for(const s of sides){
    turret(k,s*78,-1,86,false);
    flag(k,s*78,-94);
    line(44*s,-98,13*s,-70,ink,6);
    line(44*s,-99,13*s,-71,grey,2);
  }
  k.diamond(0,-82,25,24,dark,ink);k.diamond(0,-82,21,20,jade,gold);
  for(let i=0;i<3;i++)path([[-9,-88+i*6],[0,-84+i*6],[9,-88+i*6]],cream,2);
}

function rope({line,path},a,b,sag,chain=false){
  const p=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t+sag*4*t*(1-t)];
  const steps=Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/9);
  if(!chain){
    const points=Array.from({length:steps+1},(_,i)=>p(i/steps));
    path(points,ink,4);path(points,honey,2);return;
  }
  for(let i=0;i<steps;i++){
    const u=p(i/steps),v=p((i+1)/steps);
    line(...u,...v,ink,9);
    line(...u,...v,i%2?steel:grey,i%2?4:7);
    line(u[0],u[1]-2,v[0],v[1]-2,pearl);
    if(i%2===0)line(...u,...v,ink,2);
  }
}

function winch(k){
  const {oval,line,rect,poly}=k;
  drum(k,0,6,96,14,grey,blue,navy);
  oval(0,-8,68,17,ink);oval(0,-6,64,14,'#1a4269');
  for(let i=0;i<30;i++)rect(k.int(-46,41),k.int(-15,0),k.int(3,9),1,foam);
  for(const s of sides){
    poly([[s*42,-65],[s*23,6],[s*83,15],[s*69,-58]],navy,ink);
    line(s*52,-59,s*34,4,steel,9);
    drum(k,s*57,10,26,15,pearl,steel,blue);
  }
  for(const s of sides){
    line(s*48,-52,s*58,3,ink,19);line(s*49,-51,s*59,3,steel,14);
    line(s*51,-41,s*66,1,pearl,3);
  }
  rect(-59,-84,118,53,ink);rect(-56,-80,112,47,rust);rect(-56,-78,112,18,oak);
  for(let i=-46;i<=44;i+=9){
    line(i,-82,i+12,-33,ink,9);line(i,-81,i+12,-35,steel,7);
    line(i-1,-79,i+1,-61,pearl,3);
  }
  rope(k,[-15,-54],[22,-3],4,true);
  for(const x of [-60,55]){
    oval(x,-59,31,41,ink);oval(x,-59,28,38,ochre);oval(x,-60,23,33,navy);
    for(let i=0;i<12;i++){
      const t=i*Math.PI/6;
      line(x,-59,x+28*Math.cos(t),-59+38*Math.sin(t),gold,3);
      if(x<0)line(x+29*Math.cos(t),-59+40*Math.sin(t),x+36*Math.cos(t),-59+49*Math.sin(t),oak,5);
    }
    oval(x,-59,10,14,ink);oval(x,-59,8,11,gold);oval(x+1,-56,4,6,rust);
  }
}

function canopy(k){
  const {line,poly,oval,rect,diamond,path}=k;
  oval(0,2,116,32,'#293847');
  for(const x of [-92,-48,48,92]){
    const y=Math.abs(x)===92?2:22;
    line(x,y,x,y-88,tar,9);line(x-2,y,x-2,y-88,honey,3);
    rect(x-5,y-9,11,6,gold);
  }
  poly([[-90,-76],[90,-76],[86,-7],[50,-18],[0,-5],[-84,-12]],dark,ink);
  for(const s of sides){
    poly([[s*92,-74],[s*41,-70],[s*71,-39],[s*43,8],[s*75,-5],[s*91,8]],jade,ink);
    path([[s*43,-70],[s*71,-39],[s*43,8]],foam,5);
    line(s*68,-40,s*92,-42,gold,4);
  }
  for(const x of [-36,36]){rect(x-4,-14,9,21,tar);rect(x-3,-12,4,18,honey);}
  diamond(0,-11,51,18,oak,ink);diamond(0,-15,51,18,honey,ink);
  diamond(1,-16,37,14,cream,tar);path([[-18,-15],[0,-14],[-3,-20],[17,-17]],oak,2);
  for(let i=-5;i<5;i++){
    const seg=(j,v)=>[j*(v?21:7),v?-67+12*Math.cos(j*.63):-109];
    const x=21*i,y=seg(i,1)[1];
    poly([seg(i,0),seg(i+1,0),seg(i+1,1),[x+11,y+14],seg(i,1)],i%2?patina:jade,ink);
    path([seg(i,1),[x+11,y+14],seg(i+1,1)],gold,3);
    line(...seg(i,0),...seg(i,1),foam);
  }
  line(-40,-110,40,-110,ochre,6);line(-40,-112,40,-112,gold,2);flag(k,-34,-110,30);
}

function cannon(k,x,y,s){
  const {oval,line,poly,rect,path}=k;
  drum(k,x,y,42,15,pearl,steel,blue);
  poly([[x-28,y-37],[x+28,y-37],[x+38,y-9],[x-38,y-9]],rust,ink);
  for(const i of [-26,22]){
    oval(x+i,y-16,11,14,ink);oval(x+i,y-16,8,11,oak);oval(x+i,y-16,4,6,gold);
  }
  for(let i=0;i<=50;i++){
    const u=x+s*i,v=y-29-i*.45;
    if(!i || i===10 || i===43 || i===49)oval(u,v,16,19,ink);
    const band=i===9||i===10||i===42||i>=48;
    oval(u,v,14,17,band?ochre:navy);oval(u-2,v-3,11,14,band?gold:steel);
    rect(u-4,v-15,4,3,band?cream:pearl);
  }
  for(const i of [5,32,46]){
    const u=x+i*s,v=y-29-i*.45;
    path([[u,v-18],[u-s*6,v-9],[u-s*7,v+6],[u,v+16]],ink,6);
    path([[u,v-18],[u-s*6,v-9],[u-s*7,v+6],[u,v+16]],ochre,4);
    line(u,v-18,u-s*6,v-9,cream,3);
  }
  line(x+6*s,y-39,x+36*s,y-52,grey,4);line(x+7*s,y-40,x+34*s,y-52,pearl,2);
  oval(x+s*51,y-52,11,14,ink);oval(x+s*51,y-52,7,10,'#1b2037');
}

function battery(k){
  const {oval,line,rect,path,poly}=k;
  oval(28,12,103,29,'#10172b88');
  // The gold flukes face the player, to the right of the combat markers.
  const x=37;
  drum(k,x,6,78,19,grey,blue,navy);
  drum(k,x,-12,70,8,cream,ochre,rust);
  drum(k,x,-20,62,13,pearl,steel,navy);
  for(const s of sides){
    const col=x+65*s;
    rect(col-9,-110,18,99,ink);rect(col-7,-108,14,95,steel);rect(col-6,-106,3,93,pearl);
    for(let i=-97;i<-10;i+=28)rect(col-10,i,21,5,gold);
    rope(k,[col,-98],[x,-90],29,true);
    k.diamond(col,-110,12,19,jade,ink);k.diamond(col,-112,8,15,foam);k.diamond(col-2,-115,3,9,cream);
  }
  const arc=[[-54,-65],[-38,-43],[-20,-34],[0,-29],[20,-34],[38,-43],[54,-65]].map(([u,y])=>[u+x,y]);
  for(const [w,c] of [[22,ink],[18,ochre],[12,gold]]){
    path(arc,c,w);line(x,-115,x,-27,c,w);line(x-35,-94,x+35,-94,c,w-4);
  }
  for(const s of sides){
    for(let i=0;i<4;i++)oval(x+s*(15+i*10),-32-i*6,2,2,rust);
    for(let i=0;i<3;i++)line(x+16*s,-58-9*i,x+27*s,-60-9*i,steel,2);
  }
  line(x-5,-111,x-5,-30,cream,4);line(x-34,-97,x+34,-97,cream,3);
  for(const s of sides){
    const pts=[[62,-83],[65,-47],[51,-57],[32,-58]].map(([u,v])=>[x+s*u,v]);
    poly(pts,gold,ink);line(...pts[0],...pts[3],cream,3);
    line(...pts[2],...pts[1],ochre,3);
  }
  for(const [r,c] of [[22,ink],[19,gold],[12,ochre],[10,ink],[8,blue]])oval(x,-124,r,r,c);
  path([[x-15,-126],[x-11,-135],[x-4,-139],[x+4,-139]],cream,3);
  k.diamond(x,-94,12,14,jade,ink);k.diamond(x-2,-96,6,8,foam);
}

function cutter(k){
  const {oval,line,path,poly}=k;
  oval(0,15,110,24,'#243253');
  for(let i=0;i<80;i++){
    const x=k.int(-112,112);
    line(x,31-Math.abs(x)*.25,x+13,30-Math.abs(x)*.25,k.pick([foam,sky,'#3d96c8']),2);
  }
  poly([[-117,-29],[-43,-12],[24,-10],[103,-26],[80,10],[11,26],[-67,14]],tar,ink);
  for(let i=0;i<4;i++)path([[-112+i*13,-24+10*i],[-43,i*9-7],[19,i*9-4],[98-5*i,-21+9*i]],i===0?gold:oak,4);
  line(-100,-20,-135,-46,honey,4);
  for(const [x,h,w] of [[32,107,45],[-30,143,56]]){
    rope(k,[x,-h],[-112,-26],8);rope(k,[x,-h],[90,-20],7);
    line(x,0,x,-h,tar,6);line(x-1,-4,x-1,-h,honey,2);
    flag(k,x,-h+3,22);
    const y= -h+6;
    line(x-w,y,x+w,y+10,tar,6);
    poly([[x-w+4,y],[x+w,y+8],[x+w-14,y+38],[x+w-10,-40],[x-13,-29],[x-w,-44],[x-w-9,y+37]],'#e6bd78',ink);
    poly([[x-w+4,y+1],[x+w-6,y+9],[x+w-19,y+32],[x+w-13,-48],[x-11,-37],[x-w,-46],[x-w-8,y+37]],'#f4e8cb');
    path([[x-w+5,y+3],[x-w-5,y+36],[x-w+3,-46]],white,4);
    k.diamond(x-11,y+37,14,21,jade);k.diamond(x-11,y+37,6,10,gold);
  }
  for(const x of [-30,32]){
    line(x+23,-73,x+23,-49,'#e6bd78',2);
    line(x-31,-72,x-31,-49,'#e6bd78',2);
  }
  for(let i=-3;i<=3;i++)oval(i*16,6,4,4,ink);
}

function beacon(k){
  drum(k,0,0,23,7,pearl,steel,blue);
  drum(k,0,-7,16,26,grey,blue,navy);
  drum(k,0,-32,20,6,cream,gold,rust);
  k.oval(0,-55,28,29,'#6fd8cf42');
  k.poly([[-12,-56],[0,-79],[12,-56],[6,-38],[-6,-38]],patina,ink);
  k.diamond(0,-56,8,17,foam);k.diamond(-2,-56,4,12,white);
}

export function scenery(){
  return [
    prop('sluice-gate',gate,2,1),prop('chain-winch',winch,2,2),
    prop('floodwall-tower',k=>{
      for(const s of sides)turret(k,s*66,9,58,false);
      turret(k,0,5,65,true);
      for(const s of sides)flag(k,66*s,-51,42);
    },2,2),
    prop('command-canopy',canopy,2,2),prop('keeper-anchor',battery,2,2),
    floor('whitecaps',({int,line,oval,poly,pick})=>{
      for(let i=0;i<8;i++){
        const x=int(-118,105),y=int(-36,34),w=int(17,41);
        poly([[x-w,y],[x,y-8],[x+8,y-11],[x+w,y+1],[x,y+6]],'#1d5c90');
        for(let j=0;j<9;j++){
          const u=int(-w,w),v=y-9+Math.abs(u)/3;
          line(x+u,v,x+u+8,v+1,pick(['#3d96c8','#2169a1',sky]),2);
        }
        oval(x+8,y-9,6,3,'#8edcf4');
      }
    }),
    prop('cutter',cutter,3,2),
    prop('watch',k=>turret(k,0,0,67,true),2,2),
    prop('offshore-watch',k=>{
      k.oval(0,3,53,21,'#3d96c8');
      for(let i=0;i<45;i++){
        const a=k.rand()*Math.PI*2;
        k.rect(48*Math.cos(a)-4,4+18*Math.sin(a),k.int(3,10),2,sky);
      }
      turret(k,0,0,67,true);
    },2,2),
    prop('gun-port',k=>{turret(k,0,0,60,false);cannon(k,0,-64,-1);},2,2),
    prop('deck-gun',k=>cannon(k,0,0,1),2,2),
    prop('beacon',beacon,1,1,{light:{radius:3,color:foam}}),
    prop('breakwater',k=>{
      for(const s of sides)turret(k,100*s,0,50,false);
      k.rect(-95,-49,190,56,navy);
      for(let x=-90;x<90;x+=18){
        k.rect(x,-46,17,47,blue);k.rect(x,-47,17,5,pearl);
        k.rect(x+4,-30,9,15,ink);k.rect(x+4,-30,2,15,grey);
        k.rect(x,-7,17,4,steel);
      }
      k.rect(-98,-44,196,2,gold);
    },3,3),
    prop('mooring',k=>{
      for(const s of sides)drum(k,s*34,s*17,11,31,honey,oak,rust);
      rope(k,[-34,-39],[34,-5],16);rope(k,[-34,-31],[34,3],16);
    }),
    floor('compass',({oval,poly,line})=>{
      for(const [r,c] of [[174,ink],[170,ochre],[167,gold],[164,navy],[148,cream],[146,jade],[141,navy],[137,'#3a4e60']])oval(0,0,r,r/2,c);
      for(let i=0;i<16;i++){
        const t=i*Math.PI/8;
        const p=(r,d=0)=>[r*Math.cos(t+d),r*.5*Math.sin(t+d)];
        poly([p(24),p(112,-.2),p(126),p(112,.2)],i%2===0?'#445b6d':'#3f5567','#334c5a');
        line(...p(117),...p(130),steel,2);
      }
      for(let i=0;i<64;i++){
        const t=Math.PI*i/32;
        const p=(r,d=0)=>[r*Math.cos(t+d),r*.5*Math.sin(t+d)];
        line(...p(152),...p(161),i%4===0?gold:steel,3);
        if(i%8===0){
          const r=i%16===0?199:163;
          poly([p(r),p(114,-.19),p(120),p(114,.19)],ochre,ink);
          poly([p(r-3),p(115,-.18),p(120)],gold);
        }
      }
    }),
  ];
}

export const props=[
  ['cutter',6,21],['whitecaps',4,10],['whitecaps',19,16],['whitecaps',34,8],['whitecaps',17,31],['whitecaps',39,28],['mooring',3,26],['mooring',7,26],['mooring',7,23],
  ['beacon',10,27],['deck-gun',15,27],['offshore-watch',9,19],
  ['beacon',11,18],['beacon',14,17],['breakwater',7,6],['watch',13,6],
  ['beacon',15,13],['gun-port',17,7],['beacon',19,11],['deck-gun',27,12],
  ['beacon',28,16],['gun-port',21,18],['breakwater',27,17],
  ['beacon',29,24],['deck-gun',28,22],['beacon',21,20],['mooring',32,22],
  ['watch',34,16],['gun-port',36,22],['gun-port',38,13],
  ['beacon',39,23],['beacon',44,20],['deck-gun',41,22],['compass',39,18],
];
