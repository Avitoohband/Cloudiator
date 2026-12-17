// Home collections, isometric grounds under a 144 × 72 diamond with its door at (76,124).
// Original Cloudiator pixel art. The common camp doorway is unchanged.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom } from '../tools/random.mjs';

export function grounds(style=0) {
  if (!Number.isInteger(style) || style < 0 || style > 3) throw new RangeError('Expected a home style from 0 to 3.');
  const W=224, H=160, c=new PixelCanvas(W,H);
  const {int:r,pick,chance}=createRandom(98654+style);
  const dot=(x,y,k)=>c.set(x,y,k);
  const box=(x,y,w,h,k)=>{ for(let j=0;j<h;j++)for(let i=0;i<w;i++)dot(x+i,y+j,k) };
  const blob=(x,y,w,h,k)=>{for(let j=-h;j<=h;j++){
    const s=Math.round(w*Math.sqrt(1-j*j/(h*h+.1)));
    box(x-s,y+j,2*s+1,1,k);
  }};
  const line=(x,y,a,b,k,n=1)=>{const d=Math.max(Math.abs(x-a),Math.abs(y-b),1);
    for(let i=0;i<=d;i++)box(x+(a-x)*i/d,y+(b-y)*i/d,n,n,k)};
  const poly=(k,...pts)=>c.paint(c.mask().polygon(pts),k);
  const icy=style===2, dry=style===1,wild=style===3;
  const sky=[
    ['water2','sky1','water1','snow1'],
    ['fire3','gold2','fire2','gold1'],
    ['steel4','violet2','violet1','sky1'],
    ['teal2','teal1','sky1','snow2']
  ][style];
  // Two-pixel clusters and sparse screen dithering break up the horizon bands.
  const dith=[0,4,1,5,6,2,7,3];
  for(let y=0;y<73;y++)for(let x=0;x<W;x++){
    const j=Math.max(0,Math.min(3,Math.floor((y+3+dith[(x>>1)%4+4*(y%2)]+(x<80?3:0))/13)));
    dot(x,y,sky[j]);
  }
  const sparkle=(x,y,k,k2)=>{box(x-1,y,3,1,k);box(x,y-1,1,3,k);dot(x,y,k2)};
  if (icy){
    for(let i=0;i<76;i++)dot(r(0,223),r(0,38),pick(['steel2','sky1','white']));
    for(const [x,y] of [[31,8],[55,21],[171,14],[196,7],[209,25]])sparkle(x,y,'water1','white');
    blob(42,16,9,9,'snow1');blob(45,13,8,8,'violet2');
  } else if(dry){
    blob(36,24,19,19,'gold2');blob(36,24,16,16,'fire2');
    blob(36,24,13,13,'gold1');blob(36,24,11,11,'fire1');
  }
  for(let j=0;j<20;j++){
    const x=r(-13,215),y=r(5,38);
    if((dry||icy)&&Math.abs(x-37)<14)continue;
    const k=icy?'snow3':dry?'skin1':'snow1';
    const l=r(8,38);box(x,y,l,1,k);
    box(x+3,y-1,l*.4,1,k);
    if(j%2)box(x+9,y+2,l*.6,1,dry?'gold1':icy?'violet1':'snow2');
  }
  if (dry) {
    box(3,27,29,1,'gold1');box(41,30,23,1,'gold1');box(32,34,22,1,'fire2');
    for(const [x,y] of [[53,15],[59,18],[158,19],[166,15]]){
      box(x-2,y,2,1,'wood2');dot(x,y+1,'wood2');box(x+1,y,2,1,'wood2');
    }
  }
  function hill(y,amplitude,k){
    const p=r(0,99);
    for(let x=0;x<W;x++){
      const top=Math.floor(y+amplitude*(Math.sin((x+p)*.05)+.55*Math.sin(x*.119)+.14*Math.cos(x*.44))+r(0,1));
      box(x,top,1,86-top,k);
    }
  }
  hill(39,5,icy?'snow3':dry?'sand3':wild?'teal1':'grass3');
  if(icy){
    for(const [x,y,w] of [[2,27,24],[68,19,34],[195,16,31],[171,33,21],[29,30,29],[226,35,24]]){
      poly('snow3',[x-w,y+35],[x-6,y+5],[x,y],[x+w,y+35]);
      poly('water3',[x,y],[x+7,y+6],[x+13,y+15],[x+w,y+31],[x+w,y+35],[x+4,y+35]);
      poly('snow2',[x-w,y+35],[x-9,y+10],[x,y],[x-6,y+14],[x-12,y+17]);
      poly('steel1',[x-12,y+15],[x-6,y+5],[x,y],[x+6,y+6],[x+10,y+14],
        [x+4,y+9],[x+2,y+13],[x-2,y+6],[x-6,y+11],[x-5,y+8]);
      poly('snow3',[x,y],[x+6,y+6],[x+10,y+14],[x+4,y+9],[x+2,y+13],[x+2,y+7]);
      for(let n=0;n<10;n++){
        let i=r(1,7),b=r(4,13);line(x-i,y+i+b,x-i-r(1,3),y+i+b+3,pick(['steel2','snow2']));
      }
    }
  }
  hill(49,4,icy?'steel4':dry?'wood1':wild?'teal3':'leaf1');
  if(dry){
    // A far, broken aqueduct behind the orchard.
    for(let j=0;j<16;j++){
      const x=j*15-4,y=42-Math.floor(j*.55);
      box(x,y,15,3,'leather2');box(x,y,15,1,'sand2');box(x,y+3,4,28,'leather2');
      box(x,y+3,1,25,'sand3');box(x,y+3,7,2,'leather2');box(x+12,y+3,3,2,'leather2');
      box(x+7,y+3,1,1,'leather2');box(x+11,y+3,1,1,'leather2');box(x+4,y+5,1,2,'leather2');box(x+14,y+5,1,2,'leather2');
    }
    hill(56,4,'dskin2');hill(64,6,'troll3');
  } else {
    for(let x=-4;x<230;x+=r(2,6)){
      const y=r(46,60),k=icy?pick(['teal4','steel4']):wild?pick(['grass4','teal4']):pick(['leaf2','grass4']);
      if(icy)poly(k,[x-5,71],[x,y-r(1,12)],[x+6,70]);
      else{box(x,y,2,22,k);blob(x,y,r(3,9),r(5,12),k)}
    }
    hill(58,5,icy?'teal4':wild?'leaf3':'leaf2');
  }
  const floor=icy?['snow1','snow2','snow3','steel2']:dry?['sand2','sand3','sand4','troll2']:wild?
    ['grass2','grass3','leaf1','grass4']:['grass1','grass2','grass3','leaf1'];
  const groundH=x=>style===0?Math.round(23+Math.abs(x-112)*.5):Math.round(62+Math.abs(x-112)*.084+Math.sin(x*.17));
  for(let x=0;x<W;x++){
    const h=groundH(x);box(x,h,1,H-h,floor[1]);box(x,h,1,r(5,10),floor[2]);
    box(x,h+2,1,2,floor[3]);
    if(style===0)box(x,h+7,1,r(2,5),'grass3');
  }
  for(let n=0;n<350;n++){
    const x=r(-12,224),y=r(77,160),k=pick(floor.slice(0,3));
    const w=r(2,9);
    box(x,y,w,1,k);if(n%4===0)box(x+3,y-1,r(1,5),1,k);
  }
  for(let n=0;n<620;n++){
    const x=r(0,223),y=r(74,159),k=pick(floor);
    dot(x,y,k);if(n%2===0)dot(x+1,y,k);
    if(!icy&&chance(.19)){dot(x-1,y-1,k);dot(x+1,y-2,k);dot(x+2,y-1,k)}
  }
  // Perspective-matched palisade, two full wall runs behind the camp.
  if(style===0){
    for(let x=-2;x<225;x+=5){
      const y=84-Math.floor((112-Math.abs(112-x))/2);
      box(x,y-24,6,24,'wood4');box(x+1,y-24,4,24,'wood2');box(x+1,y-24,1,24,'wood1');
      box(x,y-25,5,2,'wood3');box(x+1,y-26,3,2,'wood1');box(x+1,y-24,3,1,'sand2');
      box(x+2,y-15+r(-4,4),1,r(1,6),'wood3');
      box(x,y-3,6,4,'wood3');box(x,y-3,6,1,'wood1');
      box(x,y+1,6,2,'leaf2');
      dot(x+2,y-2,'steel4');
    }
  }
  // The diagonal walk runs to the lower-left corner. Individual stone pavers for the villas.
  const path=icy?['snow3','steel2','steel1','steel4']:dry?['sand1','sand2','gold1','sand4']:
    wild?['wood1','sand3','sand2','wood3']:['sand2','sand1','sand1','sand4'];
  for(let y=118;y<H;y++){
    const mid=76-2*(y-124);
    box(mid-12+r(-1,1),y,25,1,path[3]);
    box(mid-10+r(-1,1),y,21,1,path[1]);
    for(let i=0;i<3;i++)box(mid+r(-9,8),y,r(1,3),1,pick(path.slice(0,3)));
  }
  function paving(x,y,a,b,high,face,dark){
    const rh=(u,v)=>[Math.round(x+u-v),Math.round(y+(u+v)/2)];
    const tile=[rh(-a,-b),rh(a,-b),rh(a,b),rh(-a,b)];
    poly(dark,...tile.map(([i,j])=>[i,j+1]));
    poly(face,...tile);
    line(...tile[0],...tile[3],high);
  }
  if(dry||icy){
    for(let n=0;n<10;n++){
      const x=78-n*9,y=123+4.5*n;
      for(let k of [-2.6,2.6])paving(x+k,y+k*.5,2.2,4.2,path[2],pick(path.slice(0,2)),path[3]);
    }
  }
  if(wild){
    for(let i=0;i<9;i++)paving(71-i*8+r(-1,1),126+i*4,4,2.9,'stone1',pick(['stone2','canvas2']),'wood3');
  }
  function canopy(x,y,w,h,ramp){
    const [sun,mid,shade,deep]=ramp;
    blob(x,y,w,h,deep);
    const count=Math.round(w*.8)+5;
    for(let i=0;i<count;i++){
      const a=(i/count)*Math.PI*2;
      blob(x+Math.round(Math.cos(a)*w*.75),y+Math.round(Math.sin(a)*h*.7),r(3,6),r(3,5),deep);
    }
    blob(x-1,y-2,w-1,h-1,shade);
    for(let n=0;n<19;n++){
      const u=r(-w+2,w-3),v=r(-h,h-2);
      if(u*u/(w*w)+v*v/(h*h)>.93)continue;
      const col=v>h*.15?shade:mid;
      blob(x+u,y+v,4,3,col);box(x+u-3,y+v-2,4,1,col===mid?sun:mid);
      box(x+u-2,y+v-3,3,1,col===mid?sun:mid);
    }
    for(let n=0;n<w*2;n++){
      const u=r(-w+1,w-2),v=r(-h,h-1),k=v>0?pick([mid,shade,deep]):pick([sun,mid,shade]);
      if(u*u/(w*w)+v*v/(h*h)<.88)box(x+u,y+v,r(1,3),1,k);
    }
  }
  const leaves=['grass1','grass2','leaf1','leaf3'],orchard=['sand2','troll1','troll2','troll3'];
  function trunk(x,y,h,slope=0){
    const a=x+slope,b=y-h;
    line(x-2,y-4,a-2,b,'wood4',5);line(x-1,y-3,a-1,b,'wood3',3);line(x-1,y-5,a-1,b,'wood1');
    line(x-1,y-5,x-5,y,'wood4',2);line(x,y-4,x+4,y-1,'wood3',2);
  }
  function tree(x,y,h,shape){
    blob(x+4,y,12,3,dry?'sand4':'grass4');
    trunk(x,y,h,2);
    if(shape==='cypress'){
      const top=y-h-8;
      for(let i=0;i<h;i++){
        const w=Math.max(1,Math.floor(Math.pow(i/h,.55)*6)+r(-1,1));
        box(x-w,top+i,2*w+1,1,'leaf3');box(x-w+1,top+i,w+1,1,'troll3');
        if(i%3)box(x-w+1,top+i,r(1,2),1,'troll2');
      }
      blob(x,top+h-1,5,3,'leaf3');return;
    }
    const pine=shape==='pine';
    for(const i of [-1,1])line(x,y-h+19,x+12*i,y-h+5,'wood4',2);
    const colors=pine?orchard:leaves;
    canopy(x-8,y-h+5,13,pine?6:10,colors);canopy(x+10,y-h+5,12,pine?6:10,colors);
    canopy(x,y-h-1,15,pine?6:12,colors);
  }
  function fir(x,y,h){
    blob(x+3,y,15,3,'snow3');
    box(x-2,y-16,5,17,'shadow');box(x-1,y-16,2,16,'steel4');
    poly('teal4',[x,y-h+1],[x-h*.18,y-h*.19],[x+h*.18,y-h*.19]);
    for(let k=4;k>=0;k--){
      const top=y-h+Math.floor(k*h*.14),len=Math.ceil(h*(.22+.02*k));
      const w=Math.floor((k*.04+.11)*h);
      for(let j=0;j<len;j++){
        const span=Math.floor((j/len)**1.2*w)+r(0,1);
        for(let n=-span;n<=span;n++){
          const step=top+j+Math.round(Math.abs(n)*.28);
          const wave=(Math.abs(n*7+k*3)%5)/30;
          const height=j/len+wave;
          const color=height<.76?(n<0?'snow2':'snow3'):height<.87?'steel4':'teal4';
          dot(x+n,step,color);
          if(n<0&&j<len*.65&&n+span<2)dot(x+n,step,'snow1');
        }
      }
    }
  }
  function pebbles(x,y,w){
    const base=icy?'steel4':dry?'wood3':'stone4',mid=icy?'snow3':dry?'sand4':'stone3',light=icy?'snow1':dry?'sand1':'stone1';
    blob(x+1,y,w+1,Math.ceil(w*.38),base);
    blob(x,y-1,w,Math.ceil(w*.49),mid);blob(x-1,y-3,w-1,Math.ceil(w*.25),light);
    line(x+1,y-2,x+w-1,y-4,base);
  }
  function fern(x,y,ramp=leaves){
    for(const side of [-1,1]){
      for(let i=0;i<4;i++){
        const k=side*r(3,7),h=r(2,8);
        line(x,y,x+k,y-h,ramp[3],2);line(x-1,y-2,x+k,y-h-1,pick(ramp.slice(0,3)));
      }
    }
  }
  function posy(x,y,pale,orange){
    const h=r(3,8);line(x,y,x+1,y-h,'leaf3');line(x,y-1,x-3,y-4,'grass4');
    box(x-1,y-h,4,2,orange);box(x,y-h-1,2,3,pale);dot(x+1,y-h,'gold2');
  }
  function flowers(x,y,w,n,kind){
    for(let i=0;i<n;i++){
      const u=x+r(-w,w),v=y+r(-3,3);
      if(kind==='pink')posy(u,v,'skin1','crimson1');
      else if(kind==='red')posy(u,v,'crimson1','crimson2');
      else posy(u,v,'snow1','canvas2');
    }
  }
  if(dry){
    tree(207,82,49,'pine');tree(5,88,65,'cypress');tree(20,96,45,'cypress');
    tree(221,100,51,'cypress');
    for(let n=0;n<12;n++)canopy(238-n*9,123-n*4,8,5,orchard);
    for(let n=0;n<7;n++)canopy(-6+n*8,108-n*4,7,5,orchard);
    for(let n=0;n<22;n++){
      const x=r(0,240),y=r(73,159);
      if(Math.abs(x+2*(y-124)-76)>18)box(x,y,2,1,'gold1');
    }
    for(const [x,y] of [[4,134],[26,122],[201,133],[143,155],[184,151]])fern(x,y,orchard);
    pebbles(192,150,7);pebbles(198,154,4);
    for(let n=0;n<6;n++)canopy(223+n*4,141+4*n,15,10,orchard);
    flowers(214,130,10,9,'red');flowers(7,118,10,8,'red');flowers(163,156,12,6,'red');
    for(let n=0;n<5;n++)canopy(106-10*n,164+Math.floor(n*.5),12,8,orchard);
    flowers(85,160,10,5,'red');
  } else if(icy){
    fir(25,83,39);fir(4,100,81);fir(35,91,29);fir(221,81,54);fir(197,87,41);fir(214,106,70);
    for(let j=0;j<28;j++){
      const x=r(0,223),y=r(0,128);
      if(j%4===0)sparkle(x,y,'water1','white');else dot(x,y,'white');
    }
    for(const [x,y,w] of [[1,126,8],[11,127,5],[36,116,3],[139,153,6],[153,155,4],[175,134,4],[203,146,9],[220,146,13],[224,152,9]])pebbles(x,y,w);
    const spire=(x,y,h,k)=>{
      poly('water3',[x-2,y],[x+k-4,y-h+4],[x+k,y-h],[x+k+3,y-h+3],[x+3,y]);
      poly('water1',[x-2,y],[x+k-4,y-h+4],[x+k,y-h],[x+k,y-h+6],[x,y-1]);
      line(x-2,y-3,x+k-3,y-h+4,'white');
      line(x+k-3,y-h+4,x+k,y-h+6,'sky1');
    };
    for(const [x,y] of [[13,127],[207,147],[164,155]]){
      spire(x-2,y,10,-5);spire(x+2,y,15,1);spire(x+5,y+1,9,5);blob(x+1,y,6,1,'steel1');
    }
    fir(224,171,52);
  } else if(wild){
    const cherry=['fire1','skin1','crimson1','crimson3'];
    const layers=[['teal1','grass2','grass4','teal4'],['grass2','grass3','leaf2','leaf3']];
    for(let i=0;i<15;i++){
      const x=i*17+r(-3,3),h=r(62,87),y=r(72,95);
      trunk(x,y,h,x<112?-11:11);
      canopy(x,y-h,19,15,pick(layers));
    }
    for(const x of [13,211]){
      const s=x<100?1:-1;
      line(x-6,0,x-6,99,'wood4',13);line(x-3,0,x-3,96,'wood3',6);
      line(x,70,x+24*s,21,'wood4',6);line(x+2,60,x+13*s,42,'wood2',2);
      for(let i=0;i<14;i++){
        const xp=x+s*r(-20,37),h=r(15,57);line(xp,0,xp,h,'leaf3');
        for(let j=0;j<h;j+=r(3,6))blob(xp+r(-1,1),j,1,2,pick(['grass2','leaf2','grass4']));
      }
      canopy(x+s*4,30,23,12,layers[1]);canopy(x+s*29,11,20,14,layers[0]);
      canopy(x+s*22,22,14,9,cherry);canopy(x,7,24,15,cherry);
      for(let n=0;n<7;n++)canopy(x+s*r(-5,24),r(77,102),11,9,leaves);
    }
    for(let n=0;n<16;n++)canopy(r(195,236),r(110,164),r(9,15),r(4,10),pick(layers));
    for(let n=0;n<6;n++)canopy(r(58,100),r(158,165),10,7,layers[1]);
    for(let n=0;n<14;n++){
      const x=r(0,223),y=r(88,160);
      if(Math.abs(x+2*(y-124)-76)>33)fern(x,y);
    }
    for(const [x,y] of [[6,128],[33,111],[197,113],[211,144],[174,148],[79,159]]){
      flowers(x,y,14,7,'pink');flowers(x,y-2,10,4,'cream');
    }
    for(const [x,y,z] of [[9,131,4],[15,135,3],[152,152,4],[159,153,3],[205,133,5]]){
      box(x-1,y-5,3,6,'canvas1');
      blob(x,y-5,z,2,'crimson2');blob(x-1,y-6,z-1,2,'crimson1');dot(x-2,y-6,'white');dot(x+1,y-7,'white');
    }
    for(let i=0;i<64;i++){
      const x=r(0,223),y=r(9,138);
      if(i%5===0)sparkle(x,y,'grass1','fire1');else dot(x,y,pick(['gold1','fire1','skin1']));
    }
  } else {
    for(const [x,y,h] of [[2,91,49],[21,70,39],[194,76,46],[222,93,69]])tree(x,y,h);
    for(const [x,y] of [[12,101],[26,98],[191,97],[211,110],[220,106],[209,151],[221,157],[78,160],[96,163]])
      canopy(x,y,12,7,leaves);
    for(const [x,y] of [[9,121],[29,129],[171,144],[194,139],[120,157],[196,120]])fern(x,y);
    pebbles(183,148,7);pebbles(193,153,4);pebbles(10,121,5);
    flowers(24,114,10,4,'cream');flowers(167,150,12,7,'cream');
    flowers(214,140,6,5,'red');flowers(79,155,12,5,'red');
  }
  return c;
}

