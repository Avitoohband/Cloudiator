// Sunbreak Summit. The processional road winds through a garden of cypress
// and fallen capitals to the sanctuary on the upper terrace.
import { floor, inFrontOf, paintGround, prop, shelter } from './outside-kit.mjs';

const umber='#683743', ochre='#b46c3c', gold='#f2b43d', lemon='#ffeb91', ivory='#fff2cf';
const cream='#f5dba4', shade='#b38b79', ink='#39283a', teal='#16716f', dark='#0d4747';
const turf=[.31,'#95a550',['#c5ac62','#95a550','#cab573']];
const chip=['#e2c288','#eac591','#fbe3b0'];
const dust=['#d89b68','#bf8060','#d69f70'];
export const surfaces={
  'sunbreak-summit':[turf,[.44,'#cab573',turf[2]],[.58,'#ddb982',chip],[1,'#f2d4a2',chip]],
  foothills:[turf,[.39,'#c5ac62',turf[2]],[.44,'#ffdc98',chip],[.5,'#bb8362',dust],
    [.6,'#93552a',dust],[.72,'#b5694a',dust],[.89,'#c88a60',dust],[1,'#d89b68',dust,6]],
};

// Ashlar courses, with a projecting lip to catch the sun.
function block({poly,diamond,line},x,y,r,h,cap=ivory,left=cream,right=shade) {
  const a=[x-r,y-r*.5], b=[x,y], c=[x+r,y-r*.5];
  const up=([u,v])=>[u,v-h];
  poly([a,b,up(b),up(a)],left,umber);
  poly([b,c,up(c),up(b)],right,umber);
  diamond(x,y-r*.5-h,r,r*.5,cap,umber);
  line(...up(a),...up(b),ivory,2);
}

function pillar(k,x,y,h,r,broken=false) {
  const {rect,line,diamond,oval,poly,int}=k;
  block(k,x,y,r*1.54,6);
  block(k,x,y-8,r*1.3,6);
  const foot=y-r*.55-14;
  rect(x-r,foot-h,2*r,h,umber);
  rect(x-r+1,foot-h,2*r-2,h,shade);
  rect(x-r+1,foot-h,1.27*r,h,cream);
  for(let i=-r+3;i<r-1;i+=4) {
    rect(x+i,foot-h,2,h,i<1?'#ce9d74':'#936051');
    rect(x+i-1,foot-h,1,h,i<1?ivory:'#eac591');
  }
  for(const v of [foot,foot-6,foot-h+1]) {
    oval(x,v,r+1,5,umber);oval(x,v-2,r+1,4,gold);oval(x-3,v-4,r-2,2,lemon);
  }
  const crown=foot-h;
  if(broken) {
    for(let i=-r;i<r;i+=4)rect(x+i,crown-int(1,8),4,6,i<0?cream:shade);
    oval(x,crown-5,r-2,3,ivory);
    line(x+3,crown-1,x-2,crown+8,umber);
    line(x-2,crown+8,x+4,crown+13,umber);
    return;
  }
  for(const s of [-1,1]) {
    poly([[x,crown+3],[x+s*(r+6),crown-9],[x+s*r,crown+5]],ochre,umber);
    oval(x+s*r,crown-3,6,6,umber);oval(x+s*r,crown-4,5,5,gold);
    oval(x+s*r,crown-4,3,3,ochre);oval(x+s*r-1,crown-5,2,2,lemon);
  }
  block(k,x,crown-1,r*1.52,6);
  diamond(x,crown-8,5,5,teal,umber);
}

// Rays and mosaic inlay use the same compass rose on wall and pavement.
function disk({oval,poly,line,diamond},x,y,r,squash) {
  const at=(i,d)=>[x+r*d*Math.cos(i*Math.PI/16),y+r*squash*d*Math.sin(i*Math.PI/16)];
  for(let i=0;i<32;i+=2) {
    const tip=at(i,i%4===0?1:.78);
    poly([at(i-1,.44),tip,at(i+1,.44)],gold,umber);
    line(...at(i-1,.44),...tip,lemon,2);
  }
  for(const [s,c] of [[.52,umber],[.49,lemon],[.435,ochre],[.39,gold],[.33,'#ffdf61']])oval(x,y,r*s,r*s*squash,c);
  diamond(x,y,r*.29,r*.32*squash,teal,umber);
  diamond(x,y,r*.16,r*.18*squash,lemon);
  line(...at(18,.43),...at(22,.43),ivory,2);
}

function sanctuary(k) {
  const {poly,line,diamond,oval,path}=k;
  oval(7,1,146,52,'#68374355');
  for(let j=0;j<4;j++)block(k,0,65-j*9,131-j*5,8);
  // A frontal portico above a diamond platform. The sanctuary doors
  // are set back behind two ranks of freestanding fluted columns.
  poly([[-81,-11],[-81,-119],[0,-170],[81,-119],[81,-11],[0,18]],umber,ink);
  poly([[-66,-4],[-66,-108],[0,-154],[66,-108],[66,-4],[0,19]],ochre,ink);
  oval(0,-72,43,46,ink);
  poly([[-43,-71],[43,-71],[43,3],[0,26],[-43,3]],ink);
  for(const s of [-1,1]) {
    poly([[s*37,-86],[s*37,0],[s*11,13],[s*11,-70]],teal,dark);
    for(let j=0;j<3;j++)line(s*14,-62+j*27,s*35,-73+j*27,gold,3);
    diamond(s*22,-37,6,10,lemon,ink);
    pillar(k,s*92,-5,82,11);
    pillar(k,s*66,16,98,13);
  }
  for(let j=0;j<7;j++) {
    const y=61-6*j,w=57-3*j;
    poly([[-w,y-7],[w,y-7],[w,y],[-w,y]],shade,umber);
    line(-w,y-6,w,y-6,ivory,3);
  }
  for(const s of [-1,1]) {
    // Gilt eagles' wings fan out from the sun on the pediment.
    for(let j=0;j<5;j++) {
      const a=116+j*10, y=-110-11*j;
      poly([[s*20,-132],[s*a,y-29],[s*(a-18),y-5],[s*36,-102]],gold,umber);
      line(s*35,-126,s*a,y-29,lemon,3);
    }
  }
  poly([[-106,-105],[0,-182],[106,-105]],teal,ink);
  poly([[-97,-105],[0,-165],[97,-105]],dark,ochre);
  path([[-110,-105],[0,-184],[110,-105]],umber,12);
  path([[-110,-107],[0,-186],[110,-107]],gold,8);
  path([[-110,-110],[0,-189],[110,-110]],lemon,3);
  line(-104,-105,104,-105,umber,14);
  line(-104,-109,104,-109,cream,7);
  line(-104,-112,104,-112,ivory,2);
  for(let j=-90;j<=90;j+=12)diamond(j,-104,4,4,gold,umber);
  disk(k,0,-163,83,1);
  for(const s of [-1,1]) {
    block(k,78*s,32,17,9,lemon,ochre,umber);
    diamond(78*s,2,11,20,teal,dark);diamond(78*s,-3,5,12,lemon);
  }
}

function fountain(k) {
  const {oval,rect,line,poly,int}=k;
  oval(6,4,76,29,'#68374366');
  for(const [y,r] of [[0,66],[-42,38],[-75,20]]) {
    if(y) {
      poly([[-14,y+30],[-8,y],[8,y],[14,y+30],[0,y+35]],cream,umber);
      rect(0,y+3,7,27,shade);
    }
    oval(0,y+3,r,r*.39,umber);oval(0,y,r,r*.38,shade);
    oval(-3,y-6,r,r*.36,cream);oval(0,y-9,r-1,r*.36,ivory);
    oval(0,y-9,r-6,r*.34,teal);oval(0,y-7,r-10,r*.29,'#6fd8cf');
    for(let i=-r+12;i<r-10;i+=12)rect(i,y-10+int(-4,4),8,2,'#e9fff3');
    if(y)for(const s of [-1,1]) {
      const x=s*(r-8);
      line(x,y-3,x,y+28,'#44a6dc',6);line(x-2,y-4,x-2,y+27,'#e9fff3',2);
      oval(x,y+29,10,3,ivory);
    }
  }
  diamondFinial(k,0,-95);
}

function diamondFinial({diamond,line},x,y) {
  diamond(x,y,10,18,gold,umber);
  line(x-8,y,x,y-15,ivory,2);
  diamond(x,y,5,10,teal);
}


function cypress({oval,rect,int,pick,line},h) {
  const w=h*.19;
  oval(11,2,w*1.49,10,'#68374366');
  rect(-5,-33,11,35,ink);rect(-4,-33,5,34,ochre);
  const foliage=[dark,'#1b5b4b','#397b44','#619342','#8cb348','#ccdb75'];
  for(let y=15;y<h;y+=4) {
    const r=w*Math.sin(Math.PI*((y-10)/(h-4))**.68)**.57;
    oval(0,-y,r,7,dark);
    oval(-r*.18,-y-3,r*.78,6,foliage[1]);
    for(let i=0;i<r*1.25;i++) {
      const x=int(-r+1,r-2);
      const tone=(x<0?2:0)+(y>h*.76?1:0)+pick([0,1,2]);
      line(x,-y,x*.89,-y-int(3,9),foliage[tone],int(2,4));
    }
  }
}

function terrace({line,poly,rect,pick,int},s) {
  const p=(u,v)=>[s*u,v-u*.5+12];
  for(let j=0;j<4;j++) {
    const start=j%2?-8:0;
    for(let x=start;x<32;x+=16) {
      const a=Math.max(0,x),b=Math.min(32,x+16), y=10*j;
      poly([p(a,y),p(a,y+10),p(b,y+10),p(b,y)],s===1?pick(['#995333','#b5694a','#9d6134']):pick(['#c88a60','#ce9464','#b87943']),umber);
      line(...p(a+1,y+1),...p(b,y+1),s===1?'#c88a60':'#eac591');
    }
  }
  line(...p(0,1),...p(32,1),umber,7);
  line(...p(0,0),...p(32,0),cream,5);
  line(...p(0,-3),...p(32,-3),ivory,2);
  for(let i=0;i<10;i++) {
    const x=int(1,31);
    rect(...p(x,int(35,38)),3,int(2,4),'#b87943');
  }
}

function flowers({oval,line,rect,int,pick},red) {
  for(let j=0;j<19;j++) {
    const x=int(-35,35),y=int(-7,9);
    oval(x,y,10,5,'#4f6234');oval(x-1,y-5,8,6,'#70973f');
    line(x-6,y-7,x-1,y-10,'#bfd559',2);
    const c=red?pick(['#b33039','#df5075','#e05339']):pick([gold,'#ff983b','#ffdf61']);
    oval(x,y-9,6,4,c);rect(x-4,y-13,5,3,red?'#fa9a8c':lemon);
    rect(x-1,y-11,3,3,ivory);
  }
}

function sandstone(k,h) {
  const {poly,line,oval,rect,int,pick}=k;
  oval(8,4,71,23,'#68374355');
  const strata=h>100 ? [[-43,-3,32,71],[0,0,43,h],[41,11,28,91],[-21,16,34,39]]
    : h>60 ? [[-35,-3,39,51],[0,4,57,h],[48,11,26,49],[-7,14,39,29]]
      : [[15,-3,52,h],[-33,6,33,44],[-2,13,26,22]];
  for(const [x,y,w,z] of strata) {
    const p=(u,v)=>[x+w*u,y-z*v];
    poly([p(-1,0),p(-.7,.8),p(-.34,1),p(.49,.97),p(.82,.59),p(1,0),p(.12,-.14)],'#995333',umber);
    poly([p(-.98,0),p(-.7,.8),p(-.34,1),p(.13,.68),p(.09,-.12)],'#d69f70');
    poly([p(-.7,.8),p(-.34,1),p(.49,.97),p(.76,.81),p(.13,.68)],'#f6cc93',ochre);
    line(...p(-.66,.82),...p(-.34,.99),ivory,2);
    for(let i=0;i<z*.5;i++) {
      const v=int(2,65)/100,u=int(-68,65)/100;
      rect(...p(u,v),int(2,9),int(1,3),u<.07?pick([cream,'#bf8060']):pick([ochre,'#7a432a']));
    }
    // Split the cliff into shelves. Broken caps shed chips to the ledge below.
    for(const v of [.34,.62]) {
      const l=p(-1.06+v*.3,v),m=p(.14,v-.1),r=p(1.06-v*.33,v+.05);
      k.path([l,m,r],umber,4);
      line(l[0],l[1]-3,m[0],m[1]-3,'#efbd7d',3);
      line(m[0],m[1]-3,r[0],r[1]-3,'#bf8050',3);
      line(l[0],l[1]-1,l[0]+int(5,15),l[1]+1,ivory);
    }
    k.path([p(-.42,.94),p(-.14,.88),p(-.2,.84),p(.13,.68),p(.08,.55)],ochre,2);
    for(let i=0;i<6;i++) {
      const [u,v]=p(int(-65,65)/100,int(-6,6)/100);
      k.diamond(u,v,int(4,8),4,ochre,umber);
      rect(u-3,v-3,6,2,cream);
    }
  }
}

export function scenery() {
  return [
    shelter('#16716f'),prop('sun-temple',sanctuary,4,4),prop('spring',fountain,2,2),
    ...[92,124,74].map((h,i)=>prop('cypress/'+i,k=>cypress(k,h))),
    ...[93,58,131].map((h,i)=>prop('sandstone/'+i,k=>sandstone(k,h))),
    ...[1,-1].map(s=>floor('retaining-wall/'+(s===1?'east':'south'),k=>terrace(k,s))),
    ...[0,1].map(i=>floor('oleander/'+i,k=>flowers(k,i===0))),
    prop('half-column',k=>{
      k.oval(6,1,33,14,'#68374366');
      pillar(k,0,7,23,13,true);
      block(k,19,18,12,7);
    }),
    prop('standard',k=>{
      const {line,poly,diamond,oval}=k;
      oval(8,2,29,10,'#68374366');
      pillar(k,0,9,61,12);
      diamondFinial(k,0,-104);
      line(-15,-75,44,-46,umber,6);line(-15,-77,44,-48,gold,3);
      poly([[9,-63],[37,-49],[37,-9],[23,-4],[9,-23]],teal,dark);
      diamond(23,-34,10,14,gold,umber);
      diamond(23,-34,6,8,lemon);
      line(10,-62,10,-24,lemon,2);line(35,-48,35,-11,'#6fd8cf',2);
    }),
    floor('mosaic',k=>{
      for(const [r,c] of [[95,ochre],[93,cream],[89,teal],[85,gold],[82,ivory],[78,'#eac591']])k.oval(0,0,r,r*.5,c);
      for(let i=0;i<36;i++){
        const a=i*Math.PI/18;
        k.diamond(87*Math.cos(a),43*Math.sin(a),4,2,lemon);
      }
      disk(k,0,0,77,.5);
      k.oval(0,0,79,39,'#f2d4a291');
    }),
    ...[0,1,2].map(i=>floor('pavers/'+i,({diamond,line,int,pick})=>{
      for(const [x,y] of [[-15,0],[0,-8],[15,0],[0,8]]) {
        if(int(0,4)===0)continue;
        diamond(x,y,14,7,pick(['#f4ca8e','#eac591',cream]),'#ddb982');
        line(x-12,y,x,y-6,ivory);
      }
    })),
    floor('petals',({int,rect,pick})=>{
      for(let i=0;i<38;i++)rect(int(-28,27),int(-11,10),int(1,4),2,pick([gold,lemon,ivory,'#e05339']));
    }),
  ];
}

export function landscape(b,rand,gap,decals,{route,safe,searches,fightTiles}) {
  // Three stepped gardens. Keep their terrace fronts straight and aligned
  // with the two grid axes, breaking the wall only at the road.
  const low=(x,y)=>gap(x,y)>3.8 && !(
    (x>8 && x<31 && y>27 && y<37) ||
    (x>4 && x<15 && y>12 && y<29) ||
    (x>12 && x<28 && y>4 && y<20));
  const ground=paintGround(b,'sunbreak-summit','foothills',low,(x,y)=>gap(x,y)<2.05 ||
    fightTiles.some(([a,c])=>Math.hypot(x-a,y-c)<3.3));
  b.place('sun-temple',15,3);
  b.place('spring',11,24);
  const standards=[[23,29],[16,29],[13,35],[7,26],[11,20],[7,14],[13,12],[18,18],[25,17],[26,10],[22,6]];
  for(const [x,y] of standards)b.place('standard',x,y);
  const clear=[safe,...route,...searches,[16.5,4.5],[11.5,24.5],...standards,...fightTiles.map(([x,y])=>[x+1,y-1])];
  const walls=[],hedges=[];
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++) {
    const d=gap(x,y);
    if(!low(x,y)) {
      if(low(x+1,y))walls.push({frame:'retaining-wall/east',x,y});
      if(low(x,y+1))walls.push({frame:'retaining-wall/south',x,y});
    } else b.block(x,y);
    if(b.occupied[y][x])continue;
    if(d<1.47) {
      if(rand.chance(.82))decals.push({frame:'pavers/'+rand.int(0,2),x,y});
      continue;
    }
    if(d<2.48 || Math.hypot(x-29,y-34)<2.87 || Math.hypot(x-16.5,y-4.5)<3.71)continue;
    if(low(x,y)) {
      if(d>5.4 && rand.chance(.103) && !inFrontOf(clear,x,y,128,161))b.place('sandstone/'+rand.int(0,2),x,y);
      else if(rand.chance(.23))hedges.push({frame:'petals',x,y});
    } else {
      if(rand.chance(.215) && !inFrontOf(clear,x,y,64,147))b.place('cypress/'+rand.int(0,2),x,y);
      else if(rand.chance(.13) && !inFrontOf(clear,x,y,69,82))b.place('half-column',x,y);
      if(rand.chance(.45))hedges.push({frame:'oleander/'+rand.int(0,1),x,y});
    }
  }
  decals.push(...walls,...hedges);
  for(const [x,y] of fightTiles)decals.push({frame:'mosaic',x:x+.5,y:y-.5});
  return ground;
}
