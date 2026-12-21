// Mountain Pass / Troll Hall. A snowy shelf folds back above the ravine.
// The only crossing is the old stone span between the beacon fires.
import { floor, inFrontOf, paintGround, prop, shadow, shelter } from './outside-kit.mjs';

const deep = '#202947', shale = '#374f73', blue = '#667a9c', frost = '#d2dce9', sun = '#fff9ca';
const powder = [.32,'#eef4f7',['#ffffff','#d2dce9','#f5f8fc'],6];
const rime = ['#9fd6f2','#d2dce9','#bccad3'];
const grit = ['#9eadc1','#7b90ab','#bccad3'];
const dark = ['#243253','#2b4267','#171f3d'];
export const surfaces = {
  mountain: [powder,[.46,frost,rime],[.58,'#9eadc1',grit],[.65,blue,grit],[1,'#8394a1',grit,6]],
  rift: [powder,[.43,frost,rime],[.5,'#86bbdc',rime],[.57,'#5378a0',grit],[.64,shale,dark],[.8,'#2b4267',dark],[1,deep,dark,5]],
};

// Broken strata and a shelf of snow. Crags in the same group have
// different summit heights but catch the same light from the upper left.
function peak(k,x,y,w,h) {
  const { poly, path, line, int, rect, pick }=k;
  const p=(a,b)=>[x+a*w,y-b*h];
  const t=int(-38,22)/100;
  const top=p(t,1), ridge=p(.15,.44);
  poly([p(-1,0),p(-.8,.45),top,p(.5,.73),p(.77,.32),p(1,0),p(.17,-.15),p(-.63,-.1)],shale,deep);
  poly([p(-1,0),p(-.78,.45),top,ridge,p(.05,-.1),p(-.59,-.08)],blue,deep);
  poly([p(-.92,.04),p(-.78,.43),top,p(-.47,.29)],'#9eadc1');
  poly([top,p(.53,.73),p(.78,.3),p(.53,.18),ridge],'#496187');
  path([top,ridge,p(.04,-.04)],deep,2);
  for(let j=0;j<33;j++) {
    const a=int(-65,65)/100, b=int(1,43)/100;
    line(...p(a,b),...p(a+a*.14,b-.08),pick(a<0?[shale,'#9eadc1']:[deep,'#496187']),int(1,3));
  }
  const snow=[p(-.82,.4),p(-.42,.77),top,p(.51,.74),p(.71,.47),p(.32,.58),p(.26,.33),p(.01,.56),p(-.23,.47),p(-.21,.67),p(-.57,.41),p(-.48,.56)];
  poly(snow,frost,shale);
  poly([top,p(.51,.74),p(.69,.49),p(.33,.6),p(.26,.35),p(.02,.59)],'#9eadc1');
  poly([p(-.78,.45),p(-.43,.78),top,p(.01,.66),p(-.31,.78)],'#ffffff');
  path(snow.slice(0,3),sun,2);
  for(let i=0;i<7;i++) rect(x+int(-w*.67,w*.52),y+int(-4,2),int(4,14),2,frost);
}

function fir(k,h) {
  const { poly, line, oval, int, path, rect }=k;
  oval(0,0,14,4,shale); line(0,0,0,-h*.76,deep,11);
  line(-2,-2,-2,-32,'#895853',5);line(-4,-3,-4,-30,'#ce9464',2);
  for(let i=0;i<5;i++) {
    const y=-17-i*h*.155,r=h*(.31-.047*i), top=[0,y-h*.31];
    const p=(u,v)=>[r*u,y+r*v];
    const branches=[p(-1,0),p(-.5,-.04),p(-.61,.2),p(-.26,.15),p(0,.35),p(.43,.13),p(.7,.14),p(.58,-.06),p(1,.04),top];
    poly(branches,'#193f42',deep);
    poly([p(-.9,-.05),p(-.1,.16),p(.4,-.14),top],'#316555');
    const cap=[p(-.94,-.1),p(-.36,-.17),p(-.17,.01),p(.26,-.2),p(.37,-.09),p(.94,-.03),top];
    poly(cap,'#9eadc1',shale);poly([top,...cap.slice(0,4)],'#eef4f7');
    path([cap[0],top],sun,2);
    for(let j=0;j<10;j++) {
      const x=int(-r*.65,r*.62);
      rect(x,y+int(-6,2),int(1,4),int(1,3),x>2?'#86bbdc':'#ffffff');
    }
  }
}

function ice(k) {
  const {int,poly,line,cross,oval}=k;
  oval(3,0,21,6,blue);
  for(const x of [-12,13,0,-6,8]) {
    const h=x===0?43:int(10,28), y=int(0,4);
    const tip=[x*1.7,y-h];
    poly([[x-6,y],[x*1.55-4,y-h*.71],tip,[x*1.6+6,y-h*.72],[x+4,y],[x,y+3]],'#226fab',shale);
    poly([[x-5,y],[x*1.55-4,y-h*.71],tip,[x*1.6,y-h*.58],[x,y+2]],'#66dbf3');
    line(x-4,y-2,...tip,'#e9fff3');
  }
  cross(0,-41,'#ffffff',3);
}

function rune(k,x,y,w,h) {
  const {poly,path,line,diamond}=k;
  poly([[x-w,y],[x-w,y-h],[x,y-h-8],[x+w,y-h],[x+w,y],[x,y+6]],shale,deep);
  poly([[x-w+1,y],[x-w+1,y-h],[x-2,y-h+4],[x-2,y+4]],blue);
  line(x-w+2,y-h,x-w+2,y,'#bccad3',2);
  for(const z of [y-5,y-h+4]) path([[x-w,z],[x,z+5],[x+w,z]],deep,3);
  const mid=y-h/2;
  diamond(x,mid,w*.67,h*.29,deep);diamond(x,mid,w*.42,h*.2,'#66dbf3');
  diamond(x,mid,w*.21,h*.12,shale);line(x,mid-h*.18,x,mid+h*.18,'#e9fff3');
  diamond(x,y-h,w+2,w/2,frost,shale);line(x-w,y-h,x,y-h-w/2,sun,2);
}

function hall(k) {
  const {poly,diamond,oval,line,path,rect}=k;
  oval(0,4,111,22,'#2b426766');
  peak(k,-60,-18,53,103);peak(k,56,-20,59,112);
  poly([[-65,0],[-62,-98],[0,-155],[63,-97],[65,0]],deep);
  poly([[-40,4],[-36,-52],[0,-81],[36,-52],[40,4]],'#10172b');
  for (const s of [-1,1]) {
    const a=(u,v)=>[u*s,v];
    const light=s<0?'#8394a1':'#496187';
    poly([a(29,-50),a(41,-68),a(49,-9),a(26,0)],'#702339');
    for(let i=0;i<8;i++) {
      const y=-47+i*6;
      line(...a(32,y),...a(36,y+1),'#ff983b',2);
    }
    rune(k,57*s,-2,16,84);
    poly([a(0,-167),a(55,-130),a(57,-82),a(38,-45),a(0,-66)],light,deep);
    poly([a(5,-118),a(45,-127),a(40,-88),a(21,-87)],deep);
    poly([a(12,-108),a(38,-113),a(27,-98),a(16,-99)],'#ff7625');
    line(...a(16,-105),...a(29,-106),'#ffffae',4);
    path([a(6,-116),a(46,-128),a(54,-121)],shale,8);
    line(...a(6,-119),...a(47,-132),frost,3);
    poly([a(38,-75),a(60,-87),a(61,-60),a(31,-40)],shale,deep);
    poly([a(15,-65),a(26,-69),a(27,-43)],'#ffe1a0',deep);
    poly([a(49,-117),a(82,-126),a(102,-159),a(98,-117),a(77,-96),a(51,-89)],'#e1b27a',deep);
    poly([a(51,-116),a(85,-126),a(101,-157),a(91,-117),a(56,-100)],'#fff2cf');
    for(let j=0;j<3;j++) line(...a(51+j*6,-117-j*2),...a(57+j*6,-91-j*2),[deep,'#d78b43','#fff195'][j],4);
    peak(k,88*s,5,34,38);
    line(...a(0,7),...a(37,1),blue,5);line(...a(0,5),...a(37,-1),frost,2);
  }
  poly([[-6,-119],[7,-118],[21,-78],[0,-67],[-20,-77]],shale,deep);
  poly([[-6,-119],[0,-104],[-2,-73],[-20,-78]],'#9eadc1');
  line(-13,-80,-6,-77,deep,4);line(13,-80,6,-77,deep,4);
  poly([[-57,-127],[-44,-150],[-5,-172],[24,-168],[57,-137],[40,-140],[27,-131],[12,-136],[-29,-132]],frost,shale);
  path([[-56,-129],[-43,-150],[-6,-172],[24,-168]],sun,3);
  diamond(0,-137,14,22,deep);diamond(0,-137,10,17,'#ff983b');diamond(0,-137,5,12,'#ffffae');
  rect(-21,-5,43,2,shale);
}


function beacon(k) {
  const { oval,poly,line,rect,int }=k;
  rune(k,0,0,12,28);
  poly([[-10,-22],[-19,-36],[19,-36],[10,-22]],deep,shale);
  for(const y of [-24,-35]) line(-15,y,15,y,'#d78b43',3);
  oval(0,-36,16,5,'#d9471c');
  for(const [w,h,c] of [[14,30,'#d9471c'],[10,24,'#ff983b'],[6,17,'#fff195']]) {
    poly([[-w,-34],[-w,-37-h*.7],[-w*.4,-37-h*.4],[2,-37-h],[w,-42],[w,-34]],c);
    rect(int(-10,10),int(-78,-62),2,3,c);
  }
}

// Vertical striations on the exposed, north bank of the cut.
function lip({poly,line,int,pick}) {
  for(let i=-32;i<32;i+=4) {
    const y=16-Math.abs(i)/2,h=int(25,53);
    const c=pick([shale,shale,'#2b4267','#496187']);
    poly([[i,y-3],[i+4,y-3],[i+4,y+h-12],[i,y+h]],c);
    line(i,y,i,y+int(6,19),blue,2);
    line(i+2,y+int(9,19),i+2,y+h-5,deep);
    if(i%12===0) poly([[i-1,y],[i+4,y],[i+1,y+int(13,23)]],'#86bbdc');
    line(i,y,i+3,y,frost,2);
  }
  poly([[-32,0],[0,-11],[32,0],[0,15]],'#eef4f7');
}

function span({poly,line,int,pick}) {
  const p=(x,y,h=0)=>[32*(x-y),16*(x+y)+h];
  poly([p(1.3,-4),p(1.3,4),p(1.3,4,24),p(1.3,-4,24)],deep,shale);
  for(let j=-8;j<8;j++) {
    const y=j*.5;
    poly([p(1.3,y),p(1.3,y+.5),p(1.3,y+.5,16),p(1.3,y,16)],shale,deep);
    for(let i=-1;i<=1;i++){
      const x=i*.88-.44;
      poly([p(x,y),p(x+.88,y),p(x+.88,y+.5),p(x,y+.5)],pick([blue,'#8394a1','#7b90ab']),shale);
      line(...p(x,y),...p(x,y+.48),frost);
      for(let n=0;n<9;n++) {
        const u=int(1,7)*.1+x,v=int(1,4)*.1+y;
        line(...p(u,v),...p(u+.08,v),pick(['#9eadc1',blue]));
      }
    }
    for(const s of [-1,1])line(...p(s*1.24,y),...p(s*1.24,y+.5),frost,3);
  }
}

export function scenery() {
  return [
    shelter('#b33039'), shadow('blue-shade',40,'#496187'), floor('stone-span',span), floor('ice-lip',lip),
    prop('troll-hall',hall,3,3),prop('ice',ice),
    prop('fire-beacon',beacon,1,1,{light:{radius:3,color:'fire2',at:[-.14,-.14]}}),
    prop('waystone',k=>rune(k,0,0,14,58)),
    ...[84,112,64].map((h,i)=>prop('fir/'+i,k=>fir(k,h))),
    ...[106,71,132,44,39].map((h,i)=>prop('crag/'+i,k=>peak(k,0,0,[46,38,58,33,43][i],h))),
    prop('scree',k=>{for(const [x,y,w,h] of [[-9,-6,14,10],[7,-2,10,9],[-1,4,6,4]]) peak(k,x,y,w,h);}),
  ];
}

export const size=[26,42];
export const route=[[18,36],[13,34],[7,31],[8,25],[19,25],[19,15],[12,14],[9,8],[14,5]];
export const safe=[21,33];

export function landscape(b,rand,gap,decals) {
  const rift=(x,y)=>Math.abs(y-20-.9*Math.sin((x-19)*.63)) < 2.35+Math.max(0,10-x)*.39;
  const surface=paintGround(b,'mountain','rift',rift,(x,y)=>gap(x,y)<1.66+.24*Math.sin(x*3+y)
    || [2,4,6,7].some(i=>Math.hypot(x-route[i][0],y-route[i][1])<2.65));
  for(let y=10;y<20;y++) for(let x=0;x<b.width-1;x++) {
    if(!rift(x,y) && (rift(x,y+1) || rift(x+1,y))) decals.push({frame:'ice-lip',x,y});
  }
  decals.push({frame:'stone-span',x:19,y:20});
  b.place('troll-hall',5,4);
  for(const x of [18,20]) for(const y of [17,22]) b.place('fire-beacon',x,y);
  for(const [x,y] of [[7,9],[10,5],[4,30],[10,29],[15,12],[14,28],[17,32],[5,26]]) b.place('waystone',x,y);
  for(let y=0;y<b.height;y++) for(let x=0;x<b.width;x++) {
    if(b.occupied[y][x]) continue;
    if(rift(x,y) || (x>=18 && x<=20 && y>16 && y<24)) {
      if(x!==19) b.block(x,y);
      continue;
    }
    const d=gap(x,y);
    if(d>3.8 && (y<23 || x>11)) b.block(x,y);
    if(d<2.65 || Math.hypot(x-21,y-33)<3.3) continue;
    const rim=Math.min(x,b.width-1-x,y,b.height-1-y);
    const clear=inFrontOf([...route,[6,5],safe,[19,20],[19,17],[19,22]],x,y,97,148);
    const alpine=y<19 || x<5 || x>22;
    if(!rand.chance(rim<2 ? .79 : .43))continue;
    if(clear || rand.chance(.32)) b.place(rand.pick(clear?['scree','scree','ice']:['ice','scree','crag/3']),x,y);
    else {
      const type=rand.pick(alpine?['crag/0','crag/1','crag/2','crag/3','fir/2','fir/0','crag/4']:['fir/0','fir/1','fir/2','crag/1']);
      b.place(type,x,y);
      decals.push({frame:'blue-shade',x,y});
    }
  }
  return surface;
}
