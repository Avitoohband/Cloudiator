// Ruined Outpost / Raider Stronghold. Two breaches, a raiders' camp
// tucked into the ruined keep, and the old paved patrol road around it.
import { floor, inFrontOf, paintGround, prop, shadow, shelter, stand } from './outside-kit.mjs';
import { hedgeStyle, treeStyle } from './meadow-nature.mjs';

const grit = ['#dda455','#a8633f','#c08962','#af8559'];
const earth = [.31,'#c58b4d',grit];
const dust = ['#edc998','#d69f70','#e1b27a'];
export const surfaces = {
  outpost: [earth, [.45,'#c99560',grit], [.64,'#d8ac6e',dust], [1,'#e4c38c',dust]],
  steppe: [earth, [.52,'#af8559',grit], [.68,'#a2a858',grit], [1,'#97b955',['#bfd559','#75904f','#a9c66d']]],
};

const ink = '#402933', timber = '#844037', sun = '#ffde84';
function skull({ oval, rect, poly }, x, y) {
  for (const s of [-1,1]) {
    poly([[x+s*4,y],[x+s*11,y-4],[x+s*13,y-11],[x+s*14,y-3],[x+s*7,y+2]],'#ffd884',ink);
  }
  oval(x,y,8,7,ink); oval(x,y-1,7,6,'#ffe6ab');
  rect(x-4,y+3,9,6,ink); rect(x-3,y+2,7,6,'#ffc371');
  for (const s of [-1,1]) {
    rect(x+s*3-1,y-2,3,4,ink); rect(x+s*2,y+5,1,4,ink);
  }
  rect(x,y+1,1,3,ink);
}

// Each masonry course keeps both exposed faces, even on a collapsed end.
function block({ line, poly }, x, y, w, d, h, tone=0) {
  const p=(u,v,z=0)=>[x+u-v,y+(u+v)/2-z];
  const light=['#ce946c','#bf8b68','#ae8064'][tone], dark=['#84534c','#754b3d','#684338'][tone];
  poly([p(0,d),p(w,d),p(w,d,h),p(0,d,h)],light,'#654144');
  poly([p(w,d),p(w,0),p(w,0,h),p(w,d,h)],dark,'#513d45');
  poly([p(0,d,h),p(w,d,h),p(w,0,h),p(0,0,h)],tone===2?'#af8970':'#eac591','#895853');
  line(...p(0,d,h),...p(w,d,h),'#ffe6ab');
  line(...p(w,d,h),...p(w,0,h),'#d89e72');
  if(w>10 && h>6) {
    line(...p(2,d,h-3),...p(6,d,h-3),'#eab87c');
    line(...p(w,3,h-4),...p(w,8,h-4),'#9f6954');
    line(...p(2,d,1),...p(w-1,d,1),'#895853');
    line(...p(w,d-1,1),...p(w,0,1),'#513d45');
    if(tone===1) line(...p(6,1,h),...p(9,6,h),'#af8970');
  }
}

function curtain(axis, broken) {
  return prop('wall-'+axis+(broken?'-gap':''), k=>{
    const along = axis==='x';
    const x=along?-8:8;
    const brick=(i,y,w,h,t)=>block(k,x+(along?i:-i),-12+i/2-y,along?w:16,along?16:w,h,t);
    for(let j=0;j<(broken ? 1 : 4);j++) {
      if(j%2) brick(0,j*10,32,10,k.int(0,2));
      else for(const i of [0,16]) brick(i,j*10,16,10,k.int(0,2));
    }
    if(broken) brick(1,10,14,6,2);
    else {
      brick(0,40,32,5,0);
      brick(0,45,15,12,1);
    }
  });
}

function post(k,x,y,h) {
  const { rect, line, oval }=k;
  rect(x-5,y-h,11,h,ink); rect(x-4,y-h,7,h-2,timber);
  rect(x-4,y-h,2,h-3,'#dda455');
  for(const z of [y-9,y-h+4]) {
    rect(x-6,z,13,5,ink); line(x-5,z+1,x+4,z+1,'#c99560',2);
  }
  oval(x,y-h,5,3,ink); oval(x,y-h-1,4,2,sun);
}

// A timber lookout lashed onto the original stone plinth.
function tower(k) {
  const { line, poly, diamond, rect, path }=k;
  block(k,0,-29,58,58,15,2); block(k,0,-45,58,58,6,0);
  for(const s of [-1,1]) {
    for(const [a,b] of [[-4,-72],[-52,-24]]) {
      line(0,a,43*s,b,ink,7); line(0,a,43*s,b,'#ac7258',4); line(0,a-2,43*s,b-2,'#f4c18a');
    }
    post(k,s*43,-17,89);
  }
  post(k,0,4,98);
  block(k,0,-115,55,55,9,2);
  for(const s of [-1,1]) {
    for(let i=0;i<7;i++) {
      const x=8*i*s, y=-66-i*4;
      line(x,y,x,y-18,ink,8); line(x,y-1,x,y-17,s===-1?'#b77645':timber,6);
      line(x-2,y-4,x-2,y-14,'#e2ae79');
    }
    line(0,-84,53*s,-110,ink,5);line(0,-86,53*s,-112,'#ffde84',2);
    post(k,s*44,-106,32);
  }
  post(k,0,-84,41);
  diamond(0,-136,65,32,ink);
  for(const s of [-1,1]){
    poly([[0,-172],[s*65,-136],[0,-104]],s===1?'#812635':'#d94834',ink);
    for(let j=1;j<5;j++) {
      const u=j*13;
      line(0,-171,s*u,-105-u/2,s===1?'#b33039':'#f47745',2);
    }
    line(0,-108,s*62,-139,'#ffb948',3);
    line(0,-170,s*64,-136,'#ffe1a0',2);
  }
  poly([[-12,-85],[12,-85],[11,-55],[0,-46],[-11,-55]],'#9b3239',ink);
  path([[-9,-80],[-9,-56],[0,-50],[9,-56],[9,-80]],'#ffba34');
  skull(k,0,-68);
  rect(-2,-199,4,29,ink); diamond(0,-199,4,7,'#ffba34',ink);
  poly([[2,-197],[23,-192],[42,-195],[34,-186],[43,-181],[19,-177],[2,-181]],'#d94834',ink);
  line(3,-196,23,-191,'#ffde84',2); line(20,-190,24,-179,'#9b3239',3);
}

function pavilion(k) {
  const { line,poly,path,diamond,rect,oval }=k;
  oval(4,6,104,31,'#513d4566');
  poly([[-97,-5],[0,-50],[90,-4],[0,39]],ink);
  poly([[-95,-5],[-84,-54],[0,-20],[0,37]],'#bd3429',ink);
  poly([[0,37],[0,-20],[80,-54],[91,-5]],'#812635',ink);
  for(const s of [-1,1]) for(let j=0;j<7;j++) {
    const x=13*j*s,y=33-j*6;
    line(x,y,x*.9,y-48,s===-1?'#e05339':'#702337',4);
    line(x,y,x+s*12,y-6,'#ffd663',3);
  }
  poly([[-70,6],[-41,-38],[-10,32]],'#37202a',ink);
  poly([[-62,8],[-44,-12],[-18,28]],'#703143');
  for(const s of [-1,1]){
    poly([[0,-113],[s*104,-53],[0,-7]],s===-1?'#e05339':'#9b3239',ink);
    for(let j=0;j<6;j++) {
      const a=j*17,b=a+17;
      if(j%2===0)poly([[0,-112],[a*s,-8-a*.44],[b*s,-8-b*.44]],s===-1?'#bb3935':'#812635');
      line(0,-112,a*s,-8-a*.44,s===-1?'#fa6f39':'#c33836',2);
      poly([[s*a,-8-a*.44],[s*b,-8-b*.44],[s*(a+9),-3-a*.44]],'#bc772a',ink);
    }
    path([[0,-7],[s*102,-53],[0,-113]],'#ffcc7f',3);
    line(0,-14,s*96,-57,'#ffba34');
    line(s*87,-51,s*113,5,ink,2);line(s*86,-51,s*112,4,'#ffe1a0');
    post(k,s*99,-2,55);
  }
  post(k,0,39,61);
  for(const s of [-1,1]) {
    poly([[-40, -29],[-40+s*19,-21],[-40+s*34,-66],[-40+s*33,-35],[-40+s*19,-11],[-40,-18]],'#ffe1a0',ink);
  }
  skull(k,-40,-23);
  rect(-3,-135,7,24,ink); diamond(0,-121,8,15,'#efa834',ink);
  diamond(0,-123,3,8,'#fff4b2');
}

function standard(k) {
  const { rect, line, poly, diamond, path, oval }=k;
  oval(3,0,14,5,'#513d4566');
  post(k,0,0,92);
  diamond(0,-97,6,11,'#ffba34',ink);
  poly([[-18,-74],[17,-86],[16,-45],[7,-27],[2,-35],[-6,-24],[-16,-31]],'#b33039',ink);
  path([[-14,-70],[-13,-35],[-6,-30],[0,-40],[7,-34],[13,-45],[14,-80]],'#ffba34');
  rect(-11,-70,5,31,'#e05339');
  skull(k,0,-56);
  line(-22,-73,21,-88,ink,5);line(-22,-74,21,-89,'#ffcc7f',2);
}

function rubble(k) {
  for(let j=0;j<9;j++)block(k,k.int(-23,20),k.int(-10,4),k.int(5,14),k.int(4,12),k.int(3,10),k.int(0,2));
}

function paving({poly,path,int}) {
  for(let j=-2;j<=2;j++) for(let i=-2;i<=2;i++) {
    if(int(0,6)<Math.abs(j)+Math.abs(i)) continue;
    const x=16*(i-j),y=8*(i+j);
    const pts=[[x-15,y],[x,y-7],[x+15,y],[x,y+7]];
    poly(pts,int(0,3)?'#e1b471':'#eac591','#c99560');
    path(pts.slice(0,3),'#f5cf93');
    if(int(0,4)===0)path([[x-6,y+4],[x-1,y+1],[x-3,y],[x+2,y-4]],'#c99560');
  }
}

function stakes(k) {
  for(const x of [-19,-10,0,10,19]) {
    const y=k.int(-4,4), u=x*1.5, h=k.int(23,35);
    k.line(x,y,u,y-h,ink,7);k.line(x,y,u,y-h,'#895035',5);k.line(x-2,y,u-2,y-h,'#ce9464');
    k.poly([[u-4,y-h],[u,y-h-10],[u+4,y-h]],'#eac591',ink);
  }
  k.line(-24,-6,24,-6,ink,6); k.line(-24,-8,24,-8,'#d69f70',2);
}

export function scenery() {
  return [
    shelter('#bb3935'), shadow('tower-shade',70,'#513d45'),shadow('scrub-shade',34,'#513d45'),
    prop('watchtower',tower,2,2), prop('war-tent',pavilion,3,3), prop('standard',standard),
    curtain('x',false), curtain('y',false), curtain('x',true), curtain('y',true),
    prop('loose-blocks',rubble), prop('stakes',stakes), floor('paving',paving),
    stand('broom',hedgeStyle(5,77,false)),stand('sumac',treeStyle(2,.78,223)),stand('olive',treeStyle(5,.72,421)),
    prop('column',k=>{
      for(let i=0;i<6;i++) block(k,0,-15-i*10,26,26,10,i%3);
      block(k,0,-73,32,32,7);block(k,-4,-80,14,19,8);
      k.line(-10,-55,-11,-27,'#84534c',3);
    }),
    prop('supplies',k=>{
      for(const [x,y] of [[-10,-8],[12,2],[-11,6]]) {
        k.oval(x+4,y+5,19,8,'#513d4566');
        block(k,x,y-11,18,18,18,2);
        for(let i=-2;i<=2;i++) {
          k.line(x-9+i*4,y-23+i*2,x+8+i*4,y-15+i*2,'#684338');
          k.line(x-9+i*4,y-22+i*2,x+8+i*4,y-14+i*2,'#e2ae79');
        }
        for(const s of [-1,1]) {
          k.line(x,y+5,x+s*17,y-19,ink,3);
          k.line(x,y+4,x+s*17,y-20,'#dda455',2);
          k.line(x,y-9,x+s*17,y-3,ink,3);
          k.line(x,y-10,x+s*17,y-4,'#dda455',2);
        }
      }
    }),
  ];
}

export const size = [34,32];
export const route = [[12,28],[12,22],[12,16],[8,11],[14,9],[21,9],[24,15],[22,21],[28,21]];
export const safe = [7,28];

export function landscape(b,rand,gap,decals) {
  const scrub=(x,y)=> (x<3 || y<3 || x>30 || (y>26 && (x<4 || x>18))) && Math.sin(x*.62)+Math.cos(y*.8)>-.7;
  const surface=paintGround(b,'outpost','steppe',scrub,(x,y)=>
    gap(x,y)<1.8 || (x>9 && x<15 && y>12 && y<19) || (x>19 && x<26 && y>18 && y<24));
  const put=(frame,x,y)=>{
    if(!b.tryPlace(frame,x,y)) throw Error('Outpost collision at '+x+','+y);
    if(frame==='watchtower') decals.push({frame:'tower-shade',x:x+.5,y:y+.5});
  };
  for(const [x,y] of [[4,4],[27,4],[4,24],[8,24],[17,24],[28,25],[16,14]]) put('watchtower',x,y);
  put('war-tent',17,16);
  for(const [x,y] of [[9,23],[16,23],[7,7],[17,6],[26,11],[26,18],[16,19]]) put('standard',x,y);
  for(const [x,y] of [[7,15],[7,19],[10,6],[21,6],[26,8],[20,14],[16,12],[13,20]]) put('column',x,y);
  for(const [x,y] of [[15,14],[15,17],[16,17],[20,16],[19,19],[6,12],[6,13],[19,6],[23,6],[27,18]]) put('supplies',x,y);
  for(const [x,y] of [[9,18],[8,18],[10,19],[18,12],[19,12],[22,13],[21,14],[16,7],[25,10],[24,10]]) put('stakes',x,y);
  for(const [x,y] of [...route.slice(1,-1),[12,25],[10,14],[17,9],[23,12],[23,18],[25,21]]) decals.push({frame:'paving',x,y});

  const wall=(axis,x,y,broken)=>put('wall-'+axis+(broken?'-gap':''),x,y);
  for(let x=6;x<27;x++) {
    wall('x',x,4,[9,10,11,12,18,24].includes(x));
    if(x<8 || x>18) wall('x',x,25,x>19 && x<25);
  }
  for(let y=6;y<24;y++) {
    wall('y',4,y,(y>8 && y<12) || y===18 || y===21);
    if(y<19 || y===23) wall('y',28,y,y>13);
  }
  for(let y=13;y<21;y++) if(y!==19 && y!==15 && y!==16) wall('y',14,y,y>15);
  for(let x=15;x<21;x++) if(x!==19) wall('x',x,20,x<18);
  for(let y=0;y<b.height;y++) for(let x=0;x<b.width;x++) {
    if(b.occupied[y][x]) continue;
    const exterior=x<4 || x>28 || y<4 || y>25;
    const entry=y>23 && x>=5 && x<16;
    const exit=x>26 && y>18 && y<24;
    if(exterior && !entry && !exit) b.block(x,y);
    if(gap(x,y)<2.65 || Math.hypot(x-7,y-28)<3) continue;
    if(!rand.chance(exterior ? .28 : .19)) continue;
    if(scrub(x,y) && !inFrontOf(route,x,y,100,128) && rand.chance(.32)) {
      b.place(rand.pick(['sumac','olive']),x,y);
      decals.push({frame:'scrub-shade',x,y});
    }
    else b.place(rand.pick(exterior?['loose-blocks','broom','broom','stakes']:['loose-blocks','supplies','broom']),x,y);
  }
  return surface;
}
