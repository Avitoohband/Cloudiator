// Slatewater Ford. A mill on a tongue of gravel splits the river at the shallows.
import { floor, inFrontOf, paintGround, prop, shadow, shelter } from './outside-kit.mjs';

const moss = [.26,'#82aa55',['#a6bd62','#729543','#70973f','#95b864']];
const silt = ['#edd3a8','#c19e5f','#d8b088'];
const wave = ['#6fd8cf','#16716f','#52ac8d'];
export const surfaces = {
  'slatewater-ford': [moss,[.43,'#afb361',silt],[.57,'#cab573',silt],[1,'#ddb982',silt]],
  millrace: [moss,[.36,'#619342',moss[2]],[.44,'#397b44',moss[2]],[.5,'#684338',silt],
    [.56,'#265251',wave],[.62,'#d9f6d1',wave],[.75,'#68b19b',wave,6],[.91,'#229d96',wave,9],
    [1,'#197073',['#229d96','#16716f','#229d96'],9]],
};

const bark='#432b32', wood='#995333', straw='#f4c47c', foam='#e9fff3';

function mill({poly,path,rect,line,oval,int,pick,diamond}) {
  oval(5,7,108,33,'#13364d70');
  // Pier, stone plinth, two half-timbered walls.
  for(let i=0;i<15;i++) {
    const x=-88+i*6, y=13+i*3;
    line(x,y,x+33,y-17,bark,7);
    line(x,y-2,x+33,y-19,i%3?wood:'#b77645',5);
    line(x-2,y-4,x+31,y-21,straw);
  }
  for(const x of [-82,-8]) {
    const y=(x+82)/2+17;
    rect(x-4,y-22,9,31,bark); rect(x-3,y-22,3,29,wood); oval(x,y-22,5,3,straw);
  }
  poly([[-69,2],[-69,-76],[-35,-112],[5,-40],[5,38]],'#ffe1a0',bark);
  poly([[5,38],[5,-41],[78,-78],[78,1]],'#b87943',bark);
  for(const s of [-1,1]) {
    const p=(a,h)=>[5+a*s,38-a*.5-h];
    for(let j=0;j<3;j++) for(let i=0;i<5;i++) {
      const a=i*15,h=j*7;
      poly([p(a,h),p(a+15,h),p(a+15,h+7),p(a,h+7)],pick(['#78726b','#8394a1','#59534c']),bark);
      line(...p(a+1,h+6),...p(a+13,h+6),'#b0a89b');
    }
    for(const d of [0,24,50,72]) {
      line(...p(d,18),...p(d,81),bark,6);
      line(...p(d,20),...p(d,79),wood,3);
    }
    for(const h of [20,55,76]) {
      line(...p(0,h),...p(73,h),bark,6);line(...p(0,h+2),...p(73,h+2),'#bf8050',2);
    }
    for(const d of [3,53]) {
      poly([p(d,31),p(d+16,31),p(d+16,48),p(d,48)],'#ffdc87',bark);
      for(const h of [30,40,49]) line(...p(d,h),...p(d+16,h),bark,2);
      line(...p(d+8,31),...p(d+8,48),bark,2);
      line(...p(d,58),...p(d+16,74),bark,3);
    }
  }
  poly([[-45,13],[-45,-31],[-23,-20],[-23,24]],bark);
  for(let i=-42;i<-25;i+=4)line(i,-27+(i+42)/2,i,10+(i+42)/2,wood,3);
  rect(-30,-3,3,3,'#ffe092');
  // Gable and hand-laid pan tiles, stagger the joints on each course.
  path([[-76,-72],[-34,-131],[11,-30],[84,-67]],bark,11);
  line(-34,-116,-34,-60,bark,5);
  oval(-34,-82,11,13,bark);oval(-34,-82,8,10,'#ffc84d');
  line(-34,-92,-34,-72,wood,3);line(-42,-86,-26,-78,wood,3);
  const r=(u,v)=>[-35+u+v*.46,-135-u/2+v];
  for(let j=10;j>=0;j--) {
    for(let i=0;i<81;i+=10) {
      const u=Math.max(0,i-(j%2)*5), t=Math.min(79,i+10-(j%2)*5), v=9*j;
      if(t<=u)continue;
      poly([r(u,v),r(t,v),r(t,v+10),r(u,v+10)],pick(['#cf4423','#e05339','#bd3429','#c65b36']),'#81201c');
      line(...r(u+1,v+1),...r(u+4,v+8),'#ff9062',2);
    }
  }
  for(const [a,b] of [[[-79,-71],[-35,-136]],[[-35,-136],[12,-34]],[[-35,-136],[44,-175]]]) {
    line(...a,...b,bark,8);line(...a,...b,'#e9792d',5);line(a[0],a[1]-2,b[0],b[1]-2,'#ffda8e',2);
  }
  rect(34,-195,18,39,bark);rect(36,-193,10,35,'#c65b36');
  for(let i=0;i<6;i++)rect(35,-192+i*6,15,2,wood);
  rect(31,-199,24,8,bark);rect(32,-198,22,4,'#ffcf82');
  // Two rims of the wheel in the plane of the right wall, paddles between them.
  const w=(i,d=0,r=1)=>{
    const a=i*Math.PI/8, x=35*r*Math.cos(a);
    return [45+d+x,-16+d/2-x/2+42*r*Math.sin(a)];
  };
  for(const d of [0,16]) {
    for(let i=0;i<16;i++) {
      const a=w(i,d),b=w(i+1,d);
      if(i%2===0){line(...a,...w(i,d,0),bark,6);line(...a,...w(i,d,0),'#bf8050',3);}
      line(...a,...b,bark,9);line(...a,...b,wood,5);line(...a,...b,straw);
      if(d===0)poly([w(i,0,1.15),w(i,16,1.15),w(i,16,.91),w(i,0,.91)],i<6?wood:'#dda455',bark);
      else rect(a[0]-1,a[1]-1,3,3,'#ffdb80');
    }
    oval(...w(0,d,0),10,11,bark);oval(...w(0,d,0),7,8,'#dda455');
  }
  diamond(61,-8,4,6,bark);
  for(let j=0;j<52;j++) {
    const x=int(22,82),y=39-(x-42)*.34+int(-4,6);
    rect(x,y,int(2,12),2,pick([foam,'#8edcf4','#6fd8cf']));
    if(j%2)rect(x,y-int(2,19),2,2,foam);
  }
}

function willow({path,poly,line,oval,rect,int,pick},s,light) {
  const leaves=light?['#265251','#4b8446','#8cb348','#ccdb75','#e8e580']
    :['#133c43','#1b5b4b','#397b44','#82aa55','#bfd559'];
  for(const sign of [-1,1]) {
    const p=[[0,1],[-8,-39*s],[sign*23,-72*s],[sign*48*s,-88*s]];
    path(p,bark,16);path(p,wood,10);path(p,'#ca8c58',3);
    poly([[-6,-25],[sign*14,-6],[sign*34,1],[sign*8,5],[-3,1]],wood,bark);
    line(0,-14,sign*24,0,'#e1b27a',2);
  }
  for(const [u,v,w] of [[-40,-77,34],[41,-81,37],[4,-109,51],[-22,-91,37],[27,-87,29]]) {
    const x=u*s, y=v*s, r=w*s;
    oval(x,y,r,r*.68,leaves[0]);
    for(let i=-r;i<r;i+=4) {
      const a=Math.sqrt(1-(i/r)**2), top=y-r*.73*a+int(-6,3);
      const end=y+(u===4?28:48)*s+int(-15,18)-a*7;
      const dx=int(-5,5), col=int(1,2);
      line(x+i,top,x+i+dx,end,leaves[0],6);
      line(x+i-1,top,x+i+dx-1,end-3,leaves[col],4);
      for(let j=top;j<end;j+=int(2,7)) {
        const k=col+(j<y?1:0)+(i<0&&j<y+8?1:0);
        rect(x+i+dx*(j-top)/(end-top)-2,j,int(2,5),int(3,8),leaves[pick([k,k,k-1])]);
      }
    }
    for(let j=0;j<r*2;j++) {
      const i=int(-r,r), h=y-r*.63*Math.sqrt(Math.max(0,1-(i/r)**2))+int(-7,4);
      oval(x+i,h,5,5,leaves[i>r*.4?2:3]);rect(x+i-4,h-5,5,2,leaves[i>r*.4?3:4]);
    }
  }
}

function skiff({poly,line,rect,oval}) {
  oval(3,2,50,12,'#13464a'); oval(-19,8,34,7,'#16716f');
  poly([[-47,4],[-20,-12],[49,-34],[40,-12],[2,11],[-26,19]],wood,bark);
  poly([[-47,4],[-42,-6],[17,-34],[49,-34],[30,-18],[-21,8]],bark,'#ffda8e');
  for(let i=0;i<4;i++) {
    line(-36+i*16,-5-8*i,-18+i*16,4-8*i,'#bf8050',5);
    line(-36+i*16,-7-8*i,-18+i*16,2-8*i,straw);
  }
  line(-34,12,26,-11,'#d89b68',2);line(-17,-19,26,8,straw,3);
  poly([[21,7],[34,10],[43,18],[33,17]],wood,bark);
  rect(-48,15,16,2,foam); rect(20,1,15,2,'#6fd8cf');
}


function sedge({int,pick,line,oval,rect},wet) {
  for(let j=0;j<12;j++) {
    const x=int(-34,30),y=int(-9,10),h=int(10,wet?35:17);
    oval(x,y,11,4,wet?'#265251':'#397b44');
    for(let i=0;i<6;i++) {
      const u=x+int(-9,9),v=y-int(6,h);
      line(x,y,u,v,pick(['#397b44','#729543','#82aa55']),3);
      line(x-1,y-2,u-1,v,'#bfd559');
    }
    if(wet) {
      line(x,y,x+3,y-h-6,'#e7df64');rect(x+2,y-h-12,4,10,bark);rect(x+2,y-h-12,2,6,'#e2ae79');
    } else {
      oval(x,y-h,5,3,'#df5075');oval(x-2,y-h-3,3,3,'#fa9a8c'); rect(x-1,y-h-2,3,3,'#fff7b0');
    }
  }
}

export function scenery() {
  return [
    shelter('#16716f'),shadow('willow-shade',66,'#173c3d'),
    prop('watermill',mill,3,3),prop('skiff',skiff),
    ...[1,.8,.92,.68].map((s,i)=>prop('willow/'+i,k=>willow(k,s,i%2))),
    prop('cattails',k=>sedge(k,true)),floor('marsh-rose',k=>sedge(k,false)),
    prop('tide-pole',({rect,oval,line,path})=>{
      oval(0,0,10,5,'#265251');rect(-5,-59,10,59,bark);rect(-4,-57,5,55,wood);rect(-4,-57,2,55,straw);
      oval(0,-59,5,2,straw);
      for(let i=0;i<4;i++)rect(-6,-41+i*10,12,4,i%2?'#e05339':'#ffe3a5');
      line(-10,-48,25,-58,bark,5);line(-10,-50,25,-60,straw);
      path([[3,-36],[12,-47],[19,-55],[19,-36]],wood,2);
      oval(19,-37,9,12,bark);oval(19,-37,7,10,'#e05339');oval(17,-38,4,8,'#ffaa49');
      for(const y of [-43,-36,-29])rect(12,y,15,1,'#81201c');
    }),
    floor('lotus',({oval,rect,int,poly})=>{
      for(let i=0;i<11;i++){
        const x=int(-30,30),y=int(-10,10);
        oval(x,y,10,5,'#13464a');oval(x,y-2,9,4,'#82aa55');rect(x-6,y-5,7,1,'#ccdb75');
        poly([[x,y-2],[x+10,y-3],[x+9,y]],'#16716f');
        if(i%4===1) {
          oval(x,y-6,7,4,'#df5075');
          for(const s of [-1,0,1])poly([[x,y-6],[x+s*8,y-14],[x+s*6+2,y-6]],'#fff1d3');
          rect(x-2,y-8,5,3,'#ffce59');
        }
      }
    }),
    floor('swift',({rect,int,pick})=>{
      for(let i=0;i<12;i++)rect(int(-25,17),int(-9,9),int(3,16),1,pick(['#6fd8cf','#229d96','#8edcf4']));
    }),
    ...[0,1,2].map(i=>floor('shale/'+i,({rect,oval,int,pick})=>{
      for(const [u,v] of [[-16,0],[3,-7],[14,3],[-4,7]].slice(i%2)) {
        const x=u+int(-4,4), y=v+int(-3,3);
        const r=int(6,13);
        oval(x,y,r+3,5,'#98d7b0');oval(x,y-1,r,5,'#354144');oval(x-1,y-4,r-1,4,pick(['#b0a89b','#8394a1','#dcd5c8']));
        rect(x-r+2,y-7,r,2,'#ffeab5');rect(x+2,y+5,r,1,foam);
      }
    })),
  ];
}

export function landscape(b,rand,gap,decals,{route,safe,searches,fightTiles}) {
  const bank=(x,y)=>Math.max(...fightTiles.map(([a,c])=>2.24-Math.hypot(x-a-.42,y-c+.42)),Math.min(Math.abs(x-12.5-2*Math.sin(y/3)-y*.08)-2.6,
    Math.abs(x-26.5-1.8*Math.sin(y/3+.65)+y*.14)-2.85,
    Math.hypot((x-18)*.72,(y-30)*1.3)-5));
  const water=(x,y)=>bank(x,y)<0;
  const ground=paintGround(b,'slatewater-ford','millrace',water,(x,y)=>
    gap(x,y)<1.47+.29*Math.sin(x+y*2) || fightTiles.some(([a,c])=>Math.hypot(x-a,y-c)<2.8));
  const millSite=[20,14];
  b.place('watermill',19,13);
  for(const [x,y] of [[12,13],[26,7],[18,28]]) b.place('skiff',x,y);
  for(const [x,y] of [[10,16],[15,19],[18,19],[22,22],[26,15],[30,9]]) b.place('tide-pole',x,y);
  const clear=[safe,...route,...searches,...fightTiles.map(([x,y])=>[x+1,y-1]),millSite];
  for(let y=0;y<b.height;y++) for(let x=0;x<b.width;x++) {
    if(b.occupied[y][x])continue;
    const d=gap(x,y),e=bank(x,y);
    if(e<.25 && d<1.06) {
      decals.push({frame:'shale/'+rand.int(0,2),x,y});
      continue;
    }
    if((e<0 && d>=1.3) || Math.min(x,y,41-x,29-y)<1)b.block(x,y);
    if(d<2.25 || Math.hypot(x-5,y-4)<2.8 || Math.hypot(x-20,y-14)<2.67) continue;
    if(e<1.1) {
      if(e>-.64 && rand.chance(.17)) b.place('cattails',x,y);
      else if(e<-.6 && rand.chance(.5)) decals.push({frame:rand.chance(.22)?'lotus':'swift',x,y});
      continue;
    }
    const fringe=Math.min(x,y,41-x,29-y)<3;
    if(!inFrontOf(clear,x,y,108,151) && rand.chance(fringe ? .194 : .1)) {
      b.place('willow/'+rand.int(0,3),x,y);
      if(x<40 && y<29)decals.push({frame:'willow-shade',x,y});
    } else if(rand.chance(.18))decals.push({frame:'marsh-rose',x,y});
  }
  return ground;
}
