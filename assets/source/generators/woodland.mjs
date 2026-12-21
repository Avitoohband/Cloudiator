// Woodland Path / Wolf Den. The trail crosses the brook on a timber
// causeway, then turns back up the bank to the hollow under the roots.
import { hedgeStyle, treeStyle } from './meadow-nature.mjs';
import { floor, inFrontOf, paintGround, prop, shadow, shelter, stand } from './outside-kit.mjs';

const turf = [.26, '#82aa55', ['#a9c66d','#729543','#70973f','#95b864']];
const sand = ['#eac591','#c99560','#d69f70'];
const ripples = ['#7cded6','#197073','#68b19b'];
export const surfaces = {
  woodland: [turf, [.41,'#a2a858',sand], [.5,'#c5ac62',sand], [.65,'#d8ac6e',sand], [1,'#e1b27a',sand]],
  brook: [turf, [.38,'#619342',turf[2]], [.45,'#397b44',turf[2]], [.51,'#684338',sand],
    [.57,'#184a3c',ripples], [.63,'#98d7b0',ripples], [.83,'#52ac8d',ripples,7], [1,'#229d96',ripples,8]],
};

function crag({ poly, line, oval, rect, int, pick }, x, y, w, h) {
  const p = (a,b) => [x+w*a,y+h*b];
  poly([p(-1,-.1),p(-.73,-.85),p(.26,-1),p(.82,-.73),p(1,-.08),p(.2,.13),p(-.6,.09)],'#354144','#193339');
  poly([p(-.97,-.12),p(-.71,-.84),p(.1,-.55),p(-.03,0),p(-.6,.08)],'#78726b');
  poly([p(.12,-.54),p(.81,-.74),p(.56,-.26),p(.02,-.06)],'#4f5d69');
  line(...p(-.92,-.16),...p(-.7,-.8),'#b5a07a',2);
  poly([p(-.74,-.85),p(-.19,-1),p(.29,-1.02),p(.8,-.74),p(.1,-.54)],'#70973f','#265251');
  for(let i=0;i<w*1.5;i++) {
    const a=int(-w*.65,w*.7)/w,b=-.8+a*.1+int(-12,12)/100;
    const [u,v]=p(a,b);
    oval(u,v,3,2,pick(['#397b44','#729543','#8cb348']));
    rect(u-2,v-2,3,1,pick(['#bfd559','#e8e580','#8cb348']));
    if(i%11===0) line(u,v,u-1,v+int(4,11),'#397b44',2);
  }
}

function hollow(k) {
  const { oval, poly, path, line, rect, dot, int } = k;
  oval(6,5,107,28,'#19333966');
  for(const s of [-1,1]) crag(k,s*54,-12,48,s===1?76:58);
  crag(k,-8,-40,61,64);
  poly([[-64,5],[-44,-49],[-10,-64],[29,-59],[56,3],[23,13],[-35,13]],'#1b3540');
  poly([[-38,6],[-33,-26],[-14,-42],[14,-38],[32,-20],[39,6]],'#10172b');
  for(const s of [-1,1]) {
    crag(k,s*57,10,26,53);
    crag(k,s*84,9,25,22);
    for(let j=0;j<3;j++) {
      const a = [[-10+s*13,-79],[30*s,-60+j*4],[(52+j*8)*s,-26],[s*(44+j*14),2],[s*(56+j*17),16]];
      path(a,'#402933',8); path(a,'#73422e',5); path(a.map(([x,y])=>[x-2,y-2]),'#b77645',2);
    }
    line(s*5,-20,s*12,-22,'#e9792d',3); rect(s*9,-22,2,3,'#ffe893');
  }
  crag(k,-4,-44,41,27);
  for(let j=0;j<8;j++) {
    const x = int(-40,37),y = int(10,20);
    line(x,y,x+6,y+2,'#694137',3); line(x,y-1,x+6,y+1,'#f4ca8e',2);
    dot(x,y,'#fff2cf'); rect(x+6,y,2,3,'#ffe1a0');
  }
}

function waterfall(k) {
  const { oval, poly, line, rect, int, pick, cross } = k;
  for(const [x,y,r,h] of [[-64,-30,47,64],[8,-38,61,83],[62,-19,48,72],[-49,-12,32,45]]) crag(k,x,y,r,h);
  oval(0,6,74,20,'#16716f'); oval(-4,5,67,16,'#6dd3c5');
  poly([[-39,-85],[5,-99],[43,-81],[35,-69],[-30,-69]],'#22a39d','#184a3c');
  for(let i=0;i<24;i++) rect(int(-19,18),int(-88,-80),int(2,7),1,pick(['#8edcf4','#6fd8cf']));
  for(let i=-31;i<36;i++) {
    const y=-81+Math.floor(Math.abs(i+4)*.26);
    const c=pick(['#8edcf4','#66dbf3','#7cded6','#cde5d7','#6fd8cf']);
    line(i,y,i-3,3,'#197073',2);
    line(i,y,i-3,int(-32,3),i%11<5?c:'#44a6dc',2);
    line(i,y-1,i-1,y+int(0,16),'#e9fff3');
    rect(i-2,int(-46,2),1,int(4,14),c);
  }
  for(let i=0;i<84;i++) {
    const x=int(-53,44), y=int(-5,11);
    oval(x,y,int(2,9),int(1,4),pick(['#8edcf4','#e9fff3','#cde5d7']));
    rect(x,int(-28,-4),2,2,'#fff9ca');
    rect(x-9,int(14,22),int(4,13),1,'#98d7b0');
  }
  for(const s of [-1,1]) {
    crag(k,65*s,0,28,60);
    crag(k,84*s,7,21,28);
    cross(s*43,12, '#fff9ca',3);
  }
}

// Planks lie under the actors. Separate knotted posts stand on both banks.
function bridge({ line, poly, int, pick }) {
  const plank = (u,v,h=0) => [(u-v)*32,(u+v)*16-h];
  poly([plank(-4,1),plank(4,1),plank(4,1.2,-6),plank(-4,1.2,-6)],'#19333988');
  for(const v of [-1.07,1.07]) line(...plank(-4,v),...plank(4,v),'#402933',8);
  for(let i=-16;i<16;i++) {
    const u=i/4, d=int(116,128)/100, p=(a,b)=>plank(u+a,b);
    poly([p(0,d),p(0,-d),p(.25,-d),p(.25,d)],pick(['#a8633f','#b77645','#c7874a']),'#482631');
    line(...p(.04,d),...p(.04,-d),'#eab87c');
    line(...p(.15,.6),...p(.15,int(-9,3)/10),'#895035');
    for(const s of [-1,1]) line(...p(.13,s*.94),...p(.18,s*.94),'#482631',2);
  }
}

function rushes({int,line,oval,rect,pick}) {
  for(let j=0;j<12;j++){
    const x=int(-17,18),y=int(-4,4),h=int(8,24),u=x+int(-6,6);
    oval(x,y,6,1,'#98d7b0');
    line(x,y,u,y-h,'#184a3c',2); line(x-1,y-1,u-1,y-h,pick(['#8cb348','#bfd559']));
    if(j%3===0) { rect(u-1,y-h-6,3,8,'#694137'); rect(u-1,y-h-6,1,6,'#f4a862'); }
  }
}

function toadstools({int,rect,oval,line}) {
  oval(0,0,22,6,'#19333966');
  for(const x of [-14,5,-5,14]) {
    const y=int(-3,3), r=int(4,8);
    line(x,y,x+1,y-r,'#694137',5); line(x-1,y-1,x,y-r,'#ffe6ab',3);
    oval(x,y-r,r+1,4,'#703143'); oval(x,y-r-2,r,4,'#e05339');
    rect(x-4,y-r-5,4,2,'#ffd884'); rect(x+1,y-r-3,2,2,'#fff9ca');
  }
}

export function scenery() {
  return [
    shelter('#197073'), shadow('leaf-shade',46,'#193f42'),
    ...[[4,.92],[1,1],[0,.84],[5,.93],[2,.81],[1,.73]].map(([id,s],i) =>
      stand('tree-oak/'+i, treeStyle(id,s,556+i,i===5))),
    stand('bramble',hedgeStyle(4,316,false)), stand('briar',hedgeStyle(1,7,true)),
    prop('wolf-den',hollow,3,3), prop('cascade',waterfall,3,3), floor('boardwalk',bridge),
    prop('moss', k=>crag(k,0,0,23,22)), prop('caps',toadstools), prop('rushes',rushes),
    prop('mooring',({rect,oval,line})=>{
      oval(0,0,9,4,'#184a3c');
      rect(-5,-26,11,27,'#402933');rect(-4,-26,6,25,'#b77645');rect(-4,-24,2,22,'#e2ae79');
      oval(0,-26,5,3,'#ffe1a0');oval(0,-26,3,1,'#895035');
      for(const y of [-20,-17,-14]) line(-6,y,6,y-1,'#dda455',2);
    }),
    ...[2,3].map(n=>prop('rope/'+n,({path})=>{
      const p=Array.from({length:n*8+1},(_,i)=>{
        const x=i*4-n*16;
        return [x,x/2-19+7*Math.sin(i*Math.PI/(n*8))];
      });
      path(p,'#402933',3); path(p,'#f4ca8e');
    },n-1,1)),
    floor('lilies',({oval,int,rect})=>{
      for(let i=0;i<7;i++) {
        const x=int(-20,20),y=int(-6,6);
        oval(x,y,7,3,'#16716f'); oval(x-1,y-2,6,2,'#8cb348'); rect(x-5,y-4,5,1,'#d5e986');
        if(i%4===0){oval(x,y-4,4,2,'#fa9a8c');rect(x-1,y-7,3,4,'#fff1d3');}
      }
    }),
    floor('tracks',({oval})=>{
      for(const [x,y] of [[-10,1],[4,-7],[13,6]]) {
        oval(x,y,4,2,'#b07342');
        for(let i=-1;i<=1;i++) oval(x+2+i*3,y-4+i,1,1,'#9d6134');
      }
    }),
  ];
}

export const size = [47,26];
export const route = [[5,16],[7,11],[11,10],[14,16],[25,16],[29,20],[32,15],[37,10],[42,10]];
export const safe = [6,21];

export function landscape(b, rand, gap, decals) {
  // The western shelf holds the full pack in the first Wolf Den room.
  // Widen the waterfall pool to the east of that shelf.
  const bank = (x,y) => {
    const centre = 19.5 + 2*Math.sin((y-16)*.36);
    const pool = Math.exp(-(((y-10)/3)**2));
    return Math.abs(x-centre) - 2.4 - (x < centre ? .3 : 3.4)*pool;
  };
  const water = (x,y) => bank(x,y) < 0;
  const surface = paintGround(b, 'woodland', 'brook', water, (x,y) =>
    gap(x,y) < 1.45 + .28*Math.sin(x*2+y) || [2,4,6,7].some(i => Math.hypot(x-route[i][0],y-route[i][1]) < 2.65));
  b.place('cascade',17,5);
  b.place('wolf-den',33,6);
  decals.push({frame:'boardwalk',x:19.5,y:16});
  for(const y of [15,17]) for(const x of [16,18,21,23]) b.place('mooring',x,y);
  for(const y of [15,17]) for(const [x,n] of [[16,2],[18,3],[21,2]]) b.place('rope/'+n,x+1,y);
  for(const [x,y] of [[9,10],[13,14],[27,18],[34,13],[39,10]]) decals.push({frame:'tracks',x,y});
  const grove = (x,y,i) => {
    b.place('tree-oak/'+i,x,y);
    decals.push({frame:'leaf-shade',x,y});
  };
  grove(44,12,1);
  for(let y=0;y<b.height;y++) for(let x=0;x<b.width;x++) {
    if(b.occupied[y][x]) continue;
    const d=gap(x,y), edge=bank(x,y);
    if(edge<0) {
      if(y===16 && x>=16 && x<=23) continue;
      b.block(x,y);
      if(Math.abs(y-16)>1 && !inFrontOf([[18,6]],x,y,120,60)) {
        if(edge>-.65 && rand.chance(.45)) b.place('rushes',x,y);
        else if(rand.chance(.095)) decals.push({frame:'lilies',x,y});
      }
      continue;
    }
    if(Math.hypot(x-12,y-9)<2.6 || d<2.4 || Math.hypot(x-safe[0],y-safe[1])<3 || (y===16 && x>=15 && x<=24)) continue;
    const fringe = Math.min(x,y,b.width-x-1,b.height-y-1)<2;
    const canopy = !inFrontOf([...route,safe,[18,6],[34,7],[19,16]],x,y,102,145);
    if(edge>.9 && canopy && rand.chance(fringe ? .48 : .24)) {
      const autumn = (x<12 && y>12) || (x>30 && y<8);
      grove(x,y,rand.pick([0,1,2,3,5,autumn?4:0]));
    } else if(rand.chance(edge<1 ? .54 : .27)) {
      b.place(rand.pick(edge<1?['rushes','moss']:['caps','bramble','briar','moss']),x,y);
    }
  }
  return surface;
}
