// Hand-painted exteriors. 2:1 axes match the game map and home projection.
import {PixelCanvas} from '../tools/canvas.mjs';
const ink='outline', dark='shadow', oak='wood1', wood='wood2', brown='wood3', bark='wood4', stone='stone3', iron='steel4',
 ivory='canvas1',cream='canvas2',straw='canvas3',gold='gold2',lemon='gold1',bronze='gold3',
 sky='water1', blue='water3',cyan='water2', white='snow1',ice='snow2',silver='snow3',
 orange='fire3',hot='fire1',red='crimson2',blaze='crimson1',wine='crimson3',ash='crimson4',leaf='grass2',lime='grass1',pine='leaf2',forest='leaf3';
const walls=[
 [cream,oak,wood,brown,bark,wood,oak,bark],
 ['stone1',ivory,cream,'sand4',brown,red,lemon,wine],
 ['steel1',ice,silver,iron,dark,blue,sky,'teal4'],
 ['sand1',cream,'sand3',wood,bark,pine,lime,forest]
];
const roofs=[
 ['sand1','sand2','sand3','sand4',brown,bark,oak],
 ['fire2',blaze,red,wine,ash,bronze,lemon],
 [white,sky,cyan,blue,'teal4',silver,white],
 [lime,leaf,'grass3',pine,forest,wood,'sand1']
];
function draw(c){
 const pix=(x,y,a)=>c.set(x,y,a);
 function box(x,y,w,h,a){c.paint(c.mask().rect(x,y,w,h),a)}
 function line(x,y,xx,yy,a,n=1){c.paint(c.mask().line(x,y,xx,yy,n),a)}
 function trail(points,a,n=1){for(let i=1;i<points.length;i++)line(...points[i-1],...points[i],a,n)}
 function poly(points,a,s){c.paint(c.mask().polygon(points),a);if(s)trail([...points,points[0]],s)}
 function oval(x,y,w,h,a,b){const mask=c.mask().ellipse(x,y,w,h);if(b)c.stamp(mask,a,b);else c.paint(mask,a)}
 function rhombus(x,y,w,h,a,b){poly([[x,y-h],[x+w,y],[x,y+h],[x-w,y]],a,b)}
 let seed=9831;
 function pick(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor((seed/4294967296)*n)}
 function lamp(x,y,style){
  const glow=style===2?sky:hot,bright=style===2?cyan:gold;
  line(x,y-7,x,y+4,ink);box(x-3,y-4,7,8,ink);box(x-2,y-3,5,6,bright);box(x-1,y-3,2,5,glow);
  line(x-3,y-4,x,y-6,bark);line(x,y-6,x+3,y-4,ink);line(x-2,y-4,x+1,y-4,bronze);line(x-2,y+3,x+2,y+3,bronze);pix(x-1,y-5,gold);pix(x,y-1,'white')
 }
 function crystal(x,y,h,r,side=1){
  const v=[x+side*r,y-h],w=[x-r+side*r,y-h+6],u=[x+r+side*r,y-h+6];
  poly([v,w,[x-r,y-2],[x,y],[x+r,y-1],u],blue,dark);
  poly([v,w,[x-r,y-3],[x-1,y-3],[x+side*r,y-h+5]],sky);
  poly([v,u,[x+side*r,y-h+7],w],white);
  line(x-1,y-3,x+side*r,y-h+7,cyan);pix(...v,white)
 }
 function planter(x,y,size=9){
  oval(x,y,size+1,3,forest);
  for (let i=-size;i<size;i+=3){
   const j=y-pick(4);
   oval(x+i,j-1,3,3,pine,forest);oval(x+i-1,j-2,2,2,'grass3');
   line(x+i-2,j-3,x+i,j-6,leaf);
   if(pick(2)){box(x+i-1,j-6,3,2,pick(2)?blaze:gold);pix(x+i,j-7,ivory);pix(x+i-1,j-6,lemon)}
  }
 }
 function ivy(x,y,len){
  let k=0;
  for(let j=0;j<len;j++){
   k=Math.max(-2,Math.min(k+pick(3)-1,2));pix(x+k,y+j,forest);
   if(j%3===0){const s=j%2?-1:1;box(x+k+(s===1?1:-3),y+j,3,2,pine);pix(x+k+2*s,y+j,leaf);pix(x+k+2*s,y+j+2,'grass3')}
   if(j%8===1){box(x+k-1,y+j,3,2,'crimson1');pix(x+k,y+j-1,'skin1');pix(x+k-1,y+j,hot)}
  }
 }
 function flame(x,y){
   poly([[x-3,y],[x-6,y-6],[x-4,y-4],[x-1,y-12],[x+3,y-4],[x+5,y-6],[x+4,y]],'fire4',wine);
   poly([[x-2,y],[x-3,y-5],[x-2,y-4],[x,y-9],[x+3,y-1]],orange);
   poly([[x-2,y-1],[x,y-6],[x+2,y]],'fire2');box(x-1,y-2,2,3,hot);pix(x-4,y-10,gold);pix(x+2,y-14,orange)
 }
 function standard(x,y,t){
  const fill=[brown,red,blue,pine][t],shade=[bark,wine,'teal4',forest][t],edge=[cream,gold,sky,lime][t];
  poly([[x-7,y+2],[x+7,y-5],[x+7,y+15],[x,y+25],[x-7,y+21]],fill,ink);
  poly([[x+4,y-3],[x+7,y-4],[x+7,y+15],[x+4,y+18]],shade);
  line(x-5,y+4,x-5,y+20,edge);line(x-5,y+20,x,y+23,edge);line(x,y+23,x+5,y+16,edge);
  line(x-9,y+2,x+9,y-7,bark,2);line(x-9,y+2,x+9,y-7,edge);rhombus(x,y+9,3,5,edge);pix(x,y+9,hot)
 }
 return {pix,box,line,trail,poly,oval,rhombus,pick,lamp,crystal,planter,ivy,flame,standard}
}
const fresh=()=>new PixelCanvas(224,160);
export function shell(t,tier=3){
 const c=fresh(),{pix,box,line,trail,poly,oval,rhombus,pick,lamp,crystal,planter,ivy,flame,standard}=draw(c);
 const [top,front,side,low,trim,fabric,bright,deep]=walls[t];
 poly([[37,106],[106,68],[192,102],[202,115],[116,149],[39,111]],t===2?'steel3':t===1?'wood3':'leaf3');
 for(let sideNo=0;sideNo<2;sideNo++){
  const left=sideNo===0,k=left?1:-1,x0=left?40:112,base=left?106:142;
  const at=(u,z)=>[x0+u,Math.round(base+u*k/2-z)];
  const rail=(a,b,z,col,n=1)=>line(...at(a,z),...at(b,z),col,n);
  function panel(a,b,z,h,col,o){poly([at(a,z),at(b,z),at(b,z+h),at(a,z+h)],col,o)}
  panel(0,72,0,45,left?front:side,ink);
  for(let j=0;j<7;j++){
   rail(0,71,j*6+1, left?side:low);
   for(let a=5+(j%2)*6;a<71;a+=13){
    if(t!==3)line(...at(a,j*6+1),...at(a,j*6+6),left?side:low);
    const p=pick(4);
    if(p===0&&a<62)rail(a+2,a+4+pick(5),j*6+3,left?top:front);
    if(p===2&&a<62)rail(a+1,a+4+pick(3),j*6+5,left?side:low)
   }
  }
  panel(0,72,0,7,low,trim);
  for(let a=3;a<72;a+=10){rail(a,Math.min(71,a+7),6,left?side:front);line(...at(a,1),...at(a,5),trim)}
  rail(0,72,8,left?bright:low,2);rail(0,72,7,trim);
  panel(0,72,35,9,trim);rail(0,72,37,bright);rail(0,72,39,trim);
  for(const a of (left?[0,21,47,68]:[0,22,46,68])){
   panel(a,a+4,2,37,t===1?cream:t===2?iron:brown,trim);
   line(...at(a+1,4),...at(a+1,37),left?top:side);
   for(const z of [3,32])panel(a-1,a+5,z,4,t===1?bronze:t===2?'steel3':wood,trim);
   rail(a-1,a+5,36,bright);
   if(t===3||t===0)for(const d of [-1,1]){
     if((a===0&&d===-1)||(a===68&&d===1)||(left&&((a===21&&d===1)||(a===47&&d===-1))))continue;
     line(...at(a+2,23),...at(a+2+10*d,36),bark,3);line(...at(a+2,24),...at(a+2+10*d,37),oak)
   }
  }
  function window(a){
    const b=a+6;
    panel(a,a+12,13,14,deep,ink);
    poly([at(a,26),at(b,32),at(a+12,26)],deep,ink);
    for(let i=1;i<=10;i++){
      const h=26+Math.floor((6-Math.abs(6-i))*.83);
      line(...at(i+a,15),...at(i+a,h-1),i<5?hot:gold);
      pix(...at(i+a,15+pick(4)),orange);
    }
    rail(a,a+12,22,trim);line(...at(b,14),...at(b,30),trim);
    panel(a-2,a+14,12,2,low,trim);rail(a-2,a+14,14,top);
    if(t===3){const [x,y]=at(b,13);planter(x,y+3,6)}
    if(t===2)rail(a-2,a+14,15,white);
  }
  if(left){window(7);window(53)}
  else{window(7);window(53);if(tier===1)window(30);else standard(...at(36,32),t)}
 }
 if(t===1){
  if(tier>=2)for(const [x,y] of [[51,117],[104,143]]){
   oval(x,y,7,3,bark);box(x-3,y-13,7,14,ink);box(x-2,y-12,5,12,bronze);box(x-1,y-11,2,10,lemon);
   poly([[x-6,y-16],[x+6,y-16],[x+3,y-11],[x-3,y-11]],gold,bark);box(x-7,y-17,15,2,bronze);flame(x,y-17)
  }
  if(tier===1)planter(48,115,8);
  planter(128,138,10);planter(167,120,9);
 }else if(t===2){
   for(const [x,y] of [[39,111],[107,144],[159,123]]){oval(x,y,11,3,ice);crystal(x-4,y,13,3,-1);if(tier>=2)crystal(x+1,y,20,4,1);crystal(x+6,y+1,10,3,1)}
   line(115,141,150,124,ice,2);line(115,140,150,123,white);
 }else if(t===3){
   planter(47,115,13);planter(109,143,13);planter(167,119,17);
   if(tier>1){planter(128,136,11);planter(182,110,8);ivy(42,67,27);ivy(114,102,22);ivy(163,79,13)}
 }else{planter(46,113,8);planter(120,141,11);planter(178,113,8)}
 return c
}

export function portal(t){
 const c=fresh(),{pix,box,line,trail,poly,oval,rhombus,pick,lamp,crystal,planter,ivy,flame,standard}=draw(c);
 const [top,front,side,low,trim,fabric,bright,deep]=walls[t];
 const a=(s,z)=>[76+s,Math.round(124+s/2-z)];
 const beam=(l,r,z,col,w=1)=>line(...a(l,z),...a(r,z),col,w);
 for(let j=2;j>=0;j--){
  const dx=-j*4-1,dy=j*2-2;
  const slab=[[63+dx,117+dy],[89+dx,130+dy],[85+dx,132+dy],[59+dx,119+dy]];
  poly(slab.map(([x,y])=>[x,y+2]),low,trim);poly(slab,side,trim);line(...slab[3],...slab[2],top)
 }
 for(let x=-11;x<=11;x++){
  const h=27+Math.round(Math.sqrt(121-x*x)*.87);
  line(...a(x,3),...a(x,h),trim);pix(...a(x,h),ink);pix(...a(x,h-1),bright);
  if(Math.abs(x)<=8){
    line(...a(x,4),...a(x,h-4),Math.abs(x)%4===0?trim:t===0?wood:fabric);
    if((x+8)%4===1)line(...a(x,5),...a(x,h-5),t===0?oak:t===1?blaze:t===2?cyan:'grass3')
  }
 }
 for(const s of [-10,10]){line(...a(s,4),...a(s,26),top);for(const z of [4,24])beam(s-1,s+1,z,bright,2)}
 for(const z of [7,23]){beam(-8,8,z,trim,2);beam(-7,7,z+1,bronze)}
 rhombus(76,96,3,4,bright,trim);
 if(t===1){oval(76,109,4,5,bronze,bark);oval(76,108,3,3,lemon);box(75,109,3,4,bronze)}
 if(t===2){rhombus(76,108,4,7,sky,dark);rhombus(76,108,2,4,white,blue)}
 if(t===3){ivy(67,88,13);ivy(85,97,17);line(72,108,80,108,lime);rhombus(76,108,3,5,lime,forest)}
 box(81,111,3,3,bronze);pix(81,111,hot);
 lamp(60,94,t);lamp(92,110,t);
 return c
}
export function canopy(t,tier=3){
 const c=fresh(),{pix,box,line,trail,poly,oval,rhombus,pick,lamp,crystal,planter,ivy,flame,standard}=draw(c);
 const [high,sun,mid,muted,deep,metal,edging]=roofs[t];
 const [top,front,side,low,trim,fabric,bright,shade]=walls[t];
 const rise=[26,26,37,32][t],peak=81-rise;
 const L=[33,59],R=[119,102],P=[76,peak],B=[154,peak-39],E=[197,63];
 const point=(u,v)=>[Math.round(P[0]+u+v),Math.round(P[1]-.5*u+v*(.5+rise/43))];
 const tri=[[40,65],[76,peak],[112,101]];
 poly(tri,t===1?ivory:t===2?ice:cream,trim);
 poly([[46,65],[76,peak+5],[105,94]],deep,trim);
 line(41,62,111,97,trim,4);line(41,62,111,97,edging);
 const steps=t===3?9:8;
 // The visible plane has individually shaded rows and a hand-cut drip edge.
 poly([P,B,E,R],deep,ink);
 for(let row=steps-1;row>=0;row--){
  const v=row*43/steps,n=(row+1)*43/steps;
  for(let j=-(row%2)*4;j<78;j+=8){
   const l=Math.max(0,j),r=Math.min(j+8,78),d=(l+r)/2,bump=t===3?2:1;
   const a=point(l,v),b=point(r,v),e=point(l,n),f=point(r,n);
   const q=pick(10),body=q<2?muted:q<4?sun:mid;
   poly([a,b,f,point(d,n+bump),e],body,deep);
   line(...point(l+1,v+.25),...point(l+1,n-.35),q===0?mid:sun);
   line(...point(l+1,n-.5),...point(r-1,n-.5),muted);
   if(t===1){line(...point(l+1,v+1),...point(l+1,n-1),blaze,2);if(q%2===0)pix(...point(l+2,n-1),orange)}
   if(t===2&&((row===0||q===3)||(row===7&&q%2===0))){
     poly([a,b,point(r,n-2),point(d,n-1),point(l,n-1)],ice);
     line(...point(l,n-2),...point(r-1,n-2),white)
   }
   if(t===3){
    line(...point(d,v+2),...point(d,n-.2),q<3?pine:leaf);
    if(q===3)pix(...point(d,n),lime)
   }
  }
 }
 // Ridge tiles and carved eaves.
 for(const [a,b] of [[P,B],[L,P],[P,R],[R,E]]){
  line(...a,...b,ink,5);line(...a,...b,deep,3);
  line(a[0],a[1]-1,b[0],b[1]-1,metal,2);
  line(a[0],a[1]-1,b[0],b[1]-1,edging)
 }
 for(let j=0;j<=78;j+=6){
  const [x,y]=point(j,0);
  line(x,y-3,x+2,y+1,deep);pix(x+1,y-2,high);
  const [a,b]=point(j,43);
  box(a-1,b,3,4,trim);box(a-1,b,3,2,metal);pix(a-1,b,edging);
 }
 if(t===0){
  line(76,peak+3,76,79,brown,4);line(75,peak+3,75,78,oak);
  for(const k of [57,63,89,95]){
   const y=81+(k-76)/2;
   line(k,y-3,k,y-(95-Math.abs(k-76)*1.5-peak)/2,brown,2)
  }
  oval(76,69,7,7,bronze,bark);oval(76,69,5,5,'teal4');rhombus(76,68,3,4,lemon);
 }
 if(t===1){
  // Cast brass wings above the lintel.
  for(const s of [-1,1]){
   for(let i=0;i<3;i++){
    const pts=[[4,0],[11,-3],[22,-6],[17,-1],[12,1],[6,3]].map(([u,v])=>[76+s*(u-i*3),Math.round(69+v+i*3+s*(u-i*3)*.5)]);
    poly(pts,bronze,bark);trail(pts.slice(0,3),lemon);trail(pts.slice(3,5),gold);
   }
  }
  oval(76,69,7,8,gold,bark);oval(76,69,5,6,orange);rhombus(76,68,3,5,hot,lemon);
  if(tier>1)for(const [x,y] of [L,P,R,B,E]){box(x-2,y-6,5,8,bronze);rhombus(x,y-7,3,5,gold,bark);pix(x,y-9,hot)}
 }
 if(t===2){
  const path=[[58,65],[70,65],[76,52],[81,70],[95,84]];
  trail(path,cyan,2);rhombus(76,65,8,13,blue,dark);rhombus(76,65,5,9,sky,silver);rhombus(76,64,2,6,white);
  for(const [a,b] of [[L,P],[P,R],[P,B],[R,E]]){line(a[0],a[1]-2,b[0],b[1]-2,white,3)}
  for(let v=3;v<78;v+=5+pick(5)){
   let [x,y]=point(v,43);const len=3+pick(9);
   poly([[x-3,y],[x,y+len],[x+3,y-3]],sky);line(x-2,y,x,y+len-1,white)
  }
  for(let v=0;v<35;v+=6){const x=34+v,y=60-Math.round(v*.35);line(x,y,x,y+pick(6)+2,sky,2);pix(x,y,white)}
  if(tier>1)for(const [x,y] of [P,R,L])crystal(x,y+1,12,3,0)
 }
 if(t===3){
  function clump(x,y,r){
   oval(x,y,r,r*.69,pine,forest);
   for(let i=0;i<9;i++){
    const xx=x+pick(2*r)-r,yy=y+pick(r)-r/2;
    oval(xx,yy,4,3,'grass3');line(xx-2,yy,xx+1,yy-2,leaf,2);pix(xx-1,yy-2,lime);
    if(i%3===1){box(xx,yy-1,4,3,blaze);box(xx+1,yy-2,2,4,'skin1');pix(xx+1,yy,hot)}
   }
  }
  oval(76,67,9,10,wood,bark);oval(76,67,7,8,'teal4',oak);oval(75,67,5,6,lemon);
  line(75,61,75,73,brown);line(70,64,80,69,brown);
  for(const [x,y,r] of [[43,57,8],[57,54,6],[80,49,6],[93,71,6],[118,98,9],[141,89,6],[166,76,9],[189,65,8]])clump(x,y,r);
  for(const x of (tier===1?[39,111,186]:[34,39,53,57,99,111,116,124,135,153,178,186])){
   const y=x<76?60-(x-33)/4:x<=119?50+(x-76)*1.2:102-(x-119)*.5;
   ivy(x,Math.round(y),7+pick(15))
  }
 }
 if((t===0||t===3)&&tier>1){
  // Stone flue, slate cap and separate puffs of smoke.
  const x=153,y=t===3?27:31;
  poly([[x-7,y],[x-7,y+16],[x+2,y+21],[x+2,y+3]],'stone2',dark);
  poly([[x+2,y+4],[x+2,y+21],[x+8,y+18],[x+8,y+1]],iron,dark);
  for(let z=6;z<17;z+=5)line(x-6,y+z,x+1,y+z+3,stone);
  rhombus(x,y+1,11,5,iron,ink);rhombus(x,y-2,11,5,'stone1',dark);rhombus(x,y-2,6,3,dark);
  for(const [u,v,r] of [[0,-9,3],[4,-13,4],[9,-17,3],[17,-20,2]])oval(x+u,y+v,r,r-1,ice)
 }
 // The middle tier adds a lit attic and a carved gable on the long side.
 if((t!==0&&tier===2)||(t===0&&tier===3)){
  const cap=[139,24],back=[120,15],left=[122,56],right=[156,39];
  poly([[109,49],[125,74],[155,59],[143,34]],deep,ink);
  poly([[125,73],[153,59],[153,38],cap,[125,53]],front,ink);
  line(125,72,153,58,trim,3);line(124,71,154,56,bright);
  for(const x of [127,151])line(x,70-(x-127)/2,x,49-(x-127)/2,trim,2);
  poly([back,cap,left,[107,48]],mid,ink);
  for(let j=0;j<5;j++){
    const x=120-j*3,y=16+j*6;
    line(x,y,x+17,y+8,muted,2);line(x+1,y-1,x+18,y+7,sun);
    for(let i=3+(j%2)*4;i<15;i+=8)line(x+i,y+i/2,x+i-3,y+i/2+5,deep);
  }
  for(const a of [back,left,right]){
    line(...cap,...a,ink,5);line(...cap,...a,metal,3);
    line(139,23,a[0],a[1]-1,edging);
  }
  rhombus(139,24,3,5,bright,deep);
  // A lancet with inset panels and a split wooden mullion.
  for(let i=-8;i<=8;i++){
    const top=39+Math.abs(i)-Math.floor(i/2),base=62-Math.floor(i/2);
    line(139+i,top,139+i,base,trim);
    if(Math.abs(i)<7&&i!==0){
      line(139+i,top+3,139+i,base-2,i<0?hot:gold);
      pix(139+i,base-3,orange);
    }
  }
  line(131,55,147,47,trim,2);line(131,66,147,58,shade,2);
  if(t===1){rhombus(139,51,4,5,gold,wine);pix(139,51,hot);flame(139,22)}
  if(t===2){crystal(139,25,15,4,0);line(122,56,122,65,sky,2);line(155,40,155,47,white,2);rhombus(139,51,3,5,white,blue)}
  if(t===3){ivy(122,55,15);ivy(154,40,15);planter(138,66,6)}
 }
 if(t!==0&&tier===3){
  // Great hall. An attached sun tower, snow spire, or vine-wrapped turret.
  const x=169,y=116,light=t===2?ice:ivory,body=t===2?'steel2':t===3?oak:cream,side=t===2?'steel3':t===3?brown:'sand4';
  const walltop=t===2?58:t===3?54:48;
  poly([[151,walltop],[169,walltop+8],[169,y+7],[151,y-2]],body,trim);
  poly([[169,walltop+8],[187,walltop],[187,y-2],[169,y+7]],side,trim);
  for(let i=walltop+5;i<y-5;i+=6){
    line(152,i,168,i+8,side);line(170,i+8,186,i,low);
    const s=(i-walltop)%12<6?5:12;
    line(152+s,i+s/2,152+s,i+s/2+5,side)
  }
  for(const k of [151,168,185]){
    const h=k===168?8:0;
    box(k,walltop+h,3,y-walltop-2,trim);box(k+1,walltop+h,2,y-walltop-4,light);
  }
  for(const z of [walltop+3,walltop+8,y-6]){
   trail([[149,z],[169,z+10],[189,z]],trim,3);trail([[149,z-1],[169,z+9],[189,z-1]],edging,2)
  }
  for(const u of [160,178]){
    const v=walltop+22;
    poly([[u-4,v+17],[u-4,v],[u,v-5],[u+4,v],[u+4,v+17]],deep,trim);
    box(u-2,v,5,16,orange);box(u-2,v+3,5,12,hot);box(u,v-1,1,17,trim);box(u-3,v+7,7,1,trim);
    line(u-4,v+16,u+4,v+16,metal,2)
  }
  const height=t===2?13:t===3?18:21;
  poly([[146,walltop],[x,height],[x,walltop+12]],mid,ink);
  poly([[x,height],[192,walltop],[x,walltop+12]],muted,ink);
  for(let j=1;j<=4;j++){
    const frac=j/5,w=Math.round(23*frac),h=Math.round(height+(walltop-height)*frac);
    trail([[x-w,h],[x,h+Math.round(12*frac)],[x+w,h]],deep);
  }
  for(const k of [[146,walltop],[x,walltop+12],[192,walltop]])line(x,height,...k,edging,2);
  trail([[146,walltop],[169,walltop+12],[192,walltop]],deep,3);
  trail([[146,walltop-1],[169,walltop+11],[192,walltop-1]],edging);
  if(t===2){
    crystal(169,16,12,3,0);crystal(154,walltop+3,11,3,-1);crystal(184,walltop+3,11,3);
    for(let i=0;i<6;i++)line(153+i*6,walltop+4+Math.round((i>2?5-i:i)*3),153+i*6,walltop+9+Math.round((i>2?5-i:i)*3)+pick(5),white);
    crystal(180,122,17,4);crystal(172,124,10,3,-1);
  } else if(t===3){
    // A pair of sprouting leaves on the turret, planter boxes and an ivy trellis.
    trail([[169,21],[169,12],[165,8]],forest,3);
    poly([[169,14],[163,13],[157,6],[165,7],[168,9]],leaf,forest);
    line(159,7,168,13,lime);
    poly([[169,15],[172,7],[181,4],[179,10],[175,14]],pine,forest);
    line(169,15,179,6,lime);line(173,11,177,11,leaf);
    for(const j of [1,2,3,4]){
      const w=Math.round(23*j/5),h=Math.round(height+(walltop-height)*j/5);
      line(169-w,h-1,169,h+Math.round(12*j/5)-1,leaf);
      pix(170-w,h-1,lime);
    }
    for(const [a,b,h] of [[149,56,34],[165,64,18],[171,64,42],[187,56,54]])ivy(a,b,h);
    for(const [a,b] of [[159,97],[179,96]]){
      box(a-6,b-2,13,6,bark);box(a-5,b-1,11,4,wood);planter(a,b,5);
    }
    planter(175,123,14);planter(154,119,8);
  } else {
    box(x-1,4,3,19,bark);box(x,4,1,16,lemon);rhombus(x,4,2,3,gold);
    poly([[170,6],[178,4],[191,8],[186,10],[192,15],[180,12],[170,15]],red,wine);
    line(170,6,178,4,lemon);rhombus(177,9,2,3,gold);
    standard(159,94,1);planter(177,123,9)
  }
 }
 return c;
}

