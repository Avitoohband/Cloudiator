// Cinderstep Pass. A switchback cut through columnar basalt, with an
// abandoned sulphur tramway below the vent.
import { floor, inFrontOf, paintGround, prop, shelter } from './outside-kit.mjs';

const ink='#1a1423', coal='#2e2433', shade='#343851', rock='#564352', rim='#a29cab';
const heat='#ff8b21', melt='#ffcb42', flare='#fff4b5', red='#d9471c';
const slag=[.29,'#564352',['#75525a','#434261','#4b4b55']];
const trail=['#d49967','#995333','#bb8362'];
const flow=[red,'#ff7524',melt];
export const surfaces={
  'cinderstep-pass':[slag,[.43,'#75525a',slag[2]],[.56,'#93552a',trail],[.68,'#b46c3c',trail],[1,'#bb7753',trail]],
  magma:[slag,[.38,coal,slag[2]],[.46,ink,[coal,shade]],[.52,'#81201c',flow],[.59,red,flow],
    [.66,heat,flow],[.71,flare,flow],[.78,melt,flow,7],[.9,heat,flow,9],[1,'#eb5b27',flow,10]],
};

function column({poly,path,line,int,rect,pick},x,y,r,h,hot) {
  const p=(u,v,z=0)=>[x+u*r,y+v*r*.5-z];
  const cap=[[-1,-.34],[-.22,-1],[.83,-.6],[1,.36],[.23,1],[-.8,.58]];
  for(const i of [2,3,4,5]) {
    const a=cap[i],b=cap[(i+1)%6];
    poly([p(...a),p(...a,h),p(...b,h),p(...b)], [ink,ink,coal,shade,rock,'#75525a'][i],ink);
    line(...p(...a),...p(...a,h-2),i===5?rim:'#151c33',2);
    for(let j=1;j<h;j+=int(8,20)) {
      const [u,v]=p(...a,j);
      rect(u+1,v,int(1,3),int(3,8),i>3?coal:rock);
    }
    if(hot) {
      line(...p(...a),...p(...b),red,3);
      line(...p(...a),...p(...b),heat);
      line(...p(...a),...p(...a,h*int(1,5)*.13),red,2);
    }
  }
  poly(cap.map(a=>p(...a,h)),pick([rock,'#75525a','#59534c']),ink);
  path([p(-.8,.58,h),p(-1,-.34,h),p(-.22,-1,h),p(.83,-.6,h)],hot?'#f79f34':rim,2);
  path([p(-.36,-.87,h),p(-.2,-.18,h),p(.13,0,h),p(.08,.87,h)],coal,2);
  for(let i=0;i<r/3;i++)rect(x+int(-r*.6,r*.6),y-h+int(-r*.22,r*.22),int(1,5),2,pick([rim,coal]));
}

function pipes(k,h,hot) {
  k.oval(6,4,61,19,'#1a142380');
  for(const [x,y,w,t] of [[-36,-10,17,.68],[-9,-13,19,1],[24,-8,21,.81],[43,3,16,.47],[-30,9,23,.42],[6,14,21,.61],[28,22,11,.23],[-4,30,12,.17]]) {
    column(k,x,y,w,h*t*k.int(65,118)/100,hot);
  }
}

function plume({oval,int,rect,pick},x,y,r,n) {
  for(let j=0;j<n;j++) {
    const size=r*(.6+.11*j);
    const a=x+j*2+int(-6,6),b=y-j*r*.67;
    for(let i=0;i<7;i++) {
      const u=a+int(-size,size),v=b+int(-size*.43,size*.43),w=int(size*.35,size*.74);
      oval(u,v,w,w*.91,j<2?'#b33039':coal);
      oval(u-2,v-3,w*.94,w*.74,j<2?red:rock);
      oval(u-3,v-w*.49,w*.78,w*.45,j<2?heat:j<4?'#75525a':'#78726b');
      rect(u-w*.58,v-w*.9,w*.59,2,pick([rim,'#af8970']));
    }
  }
}

function volcano(k) {
  const {oval,poly,path,line,rect,int,pick}=k;
  plume(k,-9,-147,21,7);
  // Radial faces broken by ledges and runnels of incandescent rock.
  const outer=[[-183,1],[-148,23],[-92,20],[-72,45],[-17,37],[28,53],[69,19],[108,28],[172,-2]];
  const top=[[-74,-126],[-62,-112],[-39,-118],[-25,-103],[-2,-111],[22,-100],[43,-114],[63,-110],[76,-128]];
  for(let i=0;i<8;i++) {
    const [x,y]=top[i],[a,b]=outer[i];
    const m=[x*.8+a*.2,y*.48+b*.52];
    poly([[a,b],m,top[i],top[i+1],outer[i+1]],shade,ink);
    poly([[a,b],[x-2,y],m,[a+17,b-12]],i<5?'#75525a':coal);
    poly([top[i+1],outer[i+1],[a+21,b-9]],i<4?rock:coal);
    line(x,y,...m,i<5?'#bb8362':rock,3);
  }
  for(const [x,y,w] of [[-103,22,13],[-32,48,6],[22,57,15],[139,19,6]]) {
    const p=[[x*.36,-119],[x*.4,-91],[x*.61,-76],[x*.62,-40],[x-7,-8],[x,y]];
    path(p,'#81201c',w+12);path(p,red,w+7);path(p,heat,w);path(p,melt,w*.5|1);
    line(...p[2],...p[3],flare,3);
    oval(x,y,w*1.8,w*.43,melt);
  }
  for(const [x,y,r,h] of [[-136,6,29,48],[103,16,26,35],[-63,34,23,42],[57,35,24,61],[-5,43,17,24]])column(k,x,y,r,h,true);
  oval(0,-127,77,25,ink);oval(0,-130,74,22,'#81201c');oval(0,-129,67,18,red);
  oval(-5,-128,58,15,melt);oval(-6,-129,37,9,flare);
  for(let i=-68;i<72;i+=6) {
    const y=-130+15*Math.sqrt(Math.max(0,1-(i/70)**2));
    rect(i,y,int(4,10),int(4,11),pick([red,heat,melt]));
    rect(i,y-2,7,2,flare);
  }
  for(let i=0;i<18;i++) {
    const x=int(-50,42),y=int(-35,-9);
    poly([[x,-126],[x+y/3,-127+y],[x+10,-124]],pick([heat,melt,flare]));
  }
  for(let i=0;i<109;i++) {
    const x=int(-103,109),y=int(-215,-73);
    rect(x,y,int(1,3),int(2,5),pick([melt,heat,red]));
  }
}

function cart({line,oval,poly,rect,int,diamond}) {
  const p=(u,v,h=0)=>[(u-v)*31,(u+v)*15-h];
  for(let i=-3.4;i<=3.4;i+=.42) {
    line(...p(i,-.82),...p(i,.82),'#472813',8);
    line(...p(i,-.82,3),...p(i,.82,3),'#995333',3);
  }
  for(const y of [-.54,.54]) {
    line(...p(-3.5,y,3),...p(3.5,y,3),ink,6);
    line(...p(-3.5,y,6),...p(3.5,y,6),rim,3);
  }
  for(const i of [-1,1]) {
    const a=p(i*.63,.58,11);
    oval(...a,10,12,ink);oval(...a,7,9,'#78726b');oval(...a,5,7,coal);oval(...a,2,3,'#ffb247');
  }
  diamond(0,-51,57,29,ink,rim);
  for(let i=0;i<38;i++) {
    const [x,y]=p(int(-8,8)*.1,int(-5,5)*.1,55);
    diamond(x,y,9,11,shade,coal);line(x-9,y,x,y-11,i%3?rim:heat,2);
  }
  for(const side of [0,1]) {
    const q=(s,h)=>side?p(.84+h*.005,s,h):p(s,.48+h*.005,h);
    const w=side ? .69 : 1.09;
    poly([q(-w,21),q(w,21),q(w,52),q(-w,52)],side?coal:rock,ink);
    for(const h of [21,34,52]) {
      line(...q(-w,h),...q(w,h),ink,5);line(...q(-w,h+1),...q(w,h+1),rim);
      for(const j of [-1,1])rect(...q(j*w*.8,h),3,3,'#f2b43d');
    }
  }
}


function vent(k) {
  const {oval,line,int,rect,pick}=k;
  plume(k,0,-27,11,5);
  for(const s of [-1,1])column(k,14*s,1,11,18,true);
  oval(0,0,26,8,ink);oval(0,-2,21,6,red);oval(0,-4,17,5,melt);
  for(let i=0;i<28;i++) {
    const x=int(-14,14);
    line(x,-4,x+int(-5,5),-int(6,32),pick([red,heat,melt,flare]),3);
    rect(x+int(-9,12),int(-73,-18),2,3,pick([heat,flare]));
  }
}

export function scenery() {
  return [
    shelter('#bd3429'),prop('caldera',volcano,4,4,{light:{radius:6,color:'fire3'}}),
    prop('ore-tram',cart,3,1),prop('fumarole',vent,1,1,{light:{radius:2.8,color:'fire3'}}),
    ...[106,81,64,43].map((h,i)=>prop('basalt/'+i,k=>pipes(k,h,i%2===0))),
    floor('lava-crust',({int,line,poly,rect,pick})=>{
      for(let j=0;j<7;j++) {
        const x=int(-26,19),y=int(-9,9),r=int(3,15);
        poly([[x-r,y],[x,y-r/2],[x+r,y+2],[x+4,y+r/2]],pick([red,'#81201c',coal]),red);
        line(x-r,y,x,y-r/2,melt,2);rect(x+3,y+r/2,r,1,flare);
      }
    }),
    floor('crack',({path,line,rect,int,pick})=>{
      const points=[[-26,11],[-8,2],[-11,-2],[6,-3],[24,-13]];
      path(points,ink,7);path(points,'#81201c',4);path(points,red,2);
      for(let i=0;i<10;i++){
        const x=int(-18,19),y=-x*.46;
        rect(x,y,int(1,5),2,pick([melt,heat,red]));
        if(i%3===0)line(x,y,x-11,y-8,coal,2);
      }
    }),
    floor('scree',({int,diamond,pick,line})=>{
      for(let i=0;i<17;i++) {
        const x=int(-30,24), y=int(-9,10),r=int(2,9);
        diamond(x,y,r,r*.54,pick([rock,shade,coal]),coal);
        line(x-r,y,x,y-r*.54,pick([rim,'#bf8050','#75525a']));
      }
    }),
    prop('iron-beacon',({rect,diamond,line,oval})=>{
      oval(0,1,19,8,coal);rect(-7,-51,14,51,ink);rect(-5,-49,5,46,'#75525a');
      for(const h of [-8,-16,-42]){rect(-10,h,20,5,ink);rect(-9,h,13,2,'#b87943');}
      diamond(0,-55,14,23,rock,ink);diamond(0,-56,9,17,red,ink);diamond(0,-56,5,11,melt);
      line(-14,-55,0,-78,'#e1b27a',2);
    }),
  ];
}

export function landscape(b,rand,gap,decals,{route,safe,searches,fightTiles}) {
  const magma=(x,y)=>gap(x,y)>2.94 && (
    Math.abs(y-19-1.25*Math.sin(x*.54))<3.4 && x<24 ||
    Math.abs(y-9.3-1.2*Math.sin(x*.34))<1.9 && x>13 ||
    y>31+1.6*Math.sin(x*.48) || x>31+Math.cos(y*.71) ||
    Math.hypot(x-6,y-7)<5.2 || Math.abs(x-4-y*.14)<1.6 && y<20);
  const ground=paintGround(b,'cinderstep-pass','magma',magma,(x,y)=>
    gap(x,y)<1.65+.2*Math.cos(y+x*2) || fightTiles.some(([a,c])=>Math.hypot(x-a,y-c)<2.88));
  b.place('caldera',4,5);
  for(const [x,y] of [[14,23],[19,29],[19,2]]) b.place('ore-tram',x,y);
  for(const [x,y] of [[10,24],[18,23],[25,24],[26,16],[21,11],[12,10],[14,7],[25,3]])b.place('iron-beacon',x,y);
  const clear=[...route,...searches,safe,[6,7],[15,23],[22,29],[20,2],...fightTiles.map(([x,y])=>[x+1,y-1])];
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++){
    if(b.occupied[y][x])continue;
    const d=gap(x,y),lava=magma(x,y);
    if(lava || d>3.3 && !(x<17 && y>25 && y<31))b.block(x,y);
    if(d<2.53 || x+y<5 || Math.hypot(x-6,y-31)<3 || Math.hypot(x-6,y-7)<3.6)continue;
    const low=inFrontOf(clear,x,y,101,122);
    if(lava) {
      if(rand.chance(.23))decals.push({frame:'lava-crust',x,y});
      if(!low && rand.chance(.034))b.place('fumarole',x,y);
    } else if(!low && rand.chance(d>5 ? .44 : .21)) b.place('basalt/'+rand.int(0,3),x,y);
    else if(rand.chance(.47))decals.push({frame:rand.chance(.31)?'crack':'scree',x,y});
  }
  return ground;
}
