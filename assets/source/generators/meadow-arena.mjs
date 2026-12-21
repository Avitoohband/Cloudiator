// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/arena.js` (`drawArena`) and
// `.superpowers/design/camp-meadow/paint.js` (the forecourt in `landscape`: `circle`, `stone`, `band` and the Meadow branch's
// `oval(0,736,352,176,'#886347')` with its three stone bands). Meadow camp, 2.0.4, Task 5.
// `drawArena` is copied verbatim; its local `rect`, `fill`, `line` and `oval` helpers draw through the Node pixel context
// (tools/pixel-context.mjs) that `sprite` from meadow-kit.mjs makes, and its seeds are fixed (no Math.random). The preview
// bakes it twice, `sprite(740,550,370,340,g=>drawArena(g,false))` (the back face: plinth, sand floor, entrance steps and
// carpet, the gallery, tiered seats, awnings, tribune and pillars) and `…drawArena(g,true)` (the front face: the low front
// stands and the gate pillars), both placed on the ring centre (world.js: screen (0, 736), vertex (23, 23)).
// `renderMeadowArena()` is new: it returns both faces. props.mjs cuts them into today's wall segments, the gate posts and
// the forecourt (`arenaSegment`, `arenaGatePost`, `arenaForecourt`). The forecourt is painted by the preview's whole-ground
// random sequence (`ink(g,12741)` after the water, shore and meadow); here it is a sprite of its own seeded by its frame
// name, `hashSeed('arena-forecourt')`, like the Task 4 decals. Its colours snap to the palette like every other sprite.
import { hashSeed } from '../tools/random.mjs';
import { ink, sprite } from './meadow-kit.mjs';

// ---- arena.js, lines 1-451 (verbatim)
// Cloudiator · arena study. The elliptical base is 6.5 tiles in radius.
// Bake once for each face. World dimensions are 1 art pixel per canvas pixel.
function drawArena(ctx, front) {
  ctx.save();
  const P=Math.PI, cos=Math.cos, sin=Math.sin, round=Math.round;
  let seed=front?8197:2933;
  function rand(n){ seed=(1664525*seed+1013904223)>>>0;return Math.floor(seed/4294967296*n) }
  const pick=a=>a[rand(a.length)];
  let ink;
  function rect(x,y,w,h,c){
    if(c!==ink)ctx.fillStyle=ink=c;
    ctx.fillRect(round(x),round(y),round(w),round(h));
  }
  const dot=(x,y,c)=>rect(x,y,1,1,c);
  function line(a,b,c,w=1){
    const dx=b[0]-a[0],dy=b[1]-a[1],n=Math.ceil(Math.max(Math.abs(dx),Math.abs(dy),1)),m=w>>1;
    for(let i=0;i<=n;i++)rect(a[0]+i*dx/n-m,a[1]+i*dy/n-m,w,w,c);
  }
  const path=(a,c,w=1)=>a.slice(1).forEach((p,i)=>line(a[i],p,c,w));
  function fill(pts,c,border){
    const p=pts.map(([x,y])=>[round(x),round(y)]),ys=p.map(q=>q[1]),bottom=Math.max(...ys);
    for(let y=Math.min(...ys);y<=bottom;y++){
      const xs=[];
      for(let i=0;i<p.length;i++){
        const [x1,y1]=p[i],[x2,y2]=p[(i+1)%p.length];
        if((y1<=y&&y2>y)||(y2<=y&&y1>y))xs.push(round(x1+(x2-x1)*(y-y1)/(y2-y1)));
      }
      xs.sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i+=2)rect(xs[i-1],y,xs[i]-xs[i-1]+1,1,c);
    }
    path([...p,p[0]],border||c)
  }
  function oval(x,y,w,h,c){
    for(let i=-h;i<=h;i++){
      const z=round(w*Math.sqrt(1-(i/h)**2));rect(x-z,y+i,2*z+1,1,c)
    }
  }
  const pt=(r,a,z=0)=>[sin(a)*r,-cos(a)*r*.5-z];
  function arc(r,z,a,b,c,w=1){
    const n=Math.max(2,Math.ceil(Math.abs(b-a)*r/5));
    path(Array.from({length:n+1},(_,i)=>pt(r,a+(b-a)*i/n,z)),c,w)
  }
  function face(r,z,R,Z,a,b,c,edge){
    const steps=Math.ceil((Math.abs(b-a)*R)/9);
    for(let i=0;i<steps;i++){
      const u=a+(b-a)*i/steps,v=a+(b-a)*(i+1)/steps;
      fill([pt(r,u,z),pt(r,v,z),pt(R,v,Z),pt(R,u,Z)],c)
    }
    if(edge){arc(r,z,a,b,edge);arc(R,Z,a,b,edge)}
  }
  const sable='#392233', cacao='#573036',dark='#6d3d3b', deep='#855048', sepia='#a66d52',
    clay='#c38658',sienna='#d49967', biscuit='#e7b47e',light='#f1cb91', marble='#ffe1a5',sun='#fff3cd',
    bronze='#ad592a',gold='#ec952d',gilt='#ffc84d',butter='#fff495',wine='#702334',red='#b33039', scarlet='#e44235',
    ruby='#fa6f39',navy='#1b414b', jade='#166774', lagoon='#2e9094', mint='#70ccab';
  const earth=[clay,sienna,'#d99662',biscuit,'#e8ab74'], pale=[biscuit,light,'#edc28b','#f5d19b',marble];
  const cloth=(blue)=>blue?[navy,jade,lagoon,mint]:[wine,red,scarlet,ruby];
  const gem=(x,y,w,h,c,l)=>fill([[x,y-h],[x+w,y],[x,y+h],[x-w,y]],c,l);
  function sunSigil(x,y,s){
    for(let i=0;i<8;i++){
      const a=i*P/4;
      line([x+cos(a)*s*.4,y+sin(a)*s*.4],[x+cos(a)*s,y+sin(a)*s],i%2?gold:gilt)
    }
    oval(x,y,Math.ceil(.6*s),Math.ceil(.6*s),bronze);
    oval(x,y,round(.46*s),round(.46*s),gilt);
    dot(x-1,y-1,butter);dot(x,y,marble);
  }
  function banner(x,y,w,h,blue){
    const [shade,tint,mid,hi]=cloth(blue);
    fill([[x-w,y],[x+w,y],[x+w,y+h-6],[x,y+h],[x-w,y+h-6]],tint,sable);
    for(let i=-w+1;i<w;i++){
      const j=round(h-1-6*Math.abs(i)/w),tone=i<=-w+2||i>=w-3?shade:i<0?mid:tint;
      rect(x+i,y+1,1,j,tone);
      if(Math.abs(i)===w-2)rect(x+i,y+1,1,j,gold);
      if(i===-w+3||i===2)rect(x+i,y+1,1,h-7,hi);
      dot(x+i,y+j-2,gilt)
    }
    if(w>=7)sunSigil(x,y+round(h*.40),w-4);else gem(x,y+round(h*.4),2,4,gilt);
    rect(x-w-2,y-2,w*2+5,3,dark);rect(x-w-2,y-2,w*2+4,1,gilt);
    rect(x-1,y+h,3,3,gold);dot(x,y+h+3,gilt)
  }
  function pennant(x,y,h,blue,span){
    const [shade,tint,mid,hi]=cloth(blue),v=y-h;
    rect(x-1,v,3,h,sable);rect(x-1,v,1,h,gold);
    gem(x,v,3,5,gold,dark);rect(x-1,v-2,1,4,butter);
    for(let i=1;i<=span;i++){
      const j=i/span,k=round(v+4+1.8*sin(j*P*2.4)+2*j);
      const height=round(15-7*j-(i>span-6?6-Math.abs(span-i-3)*2:0));
      const shadeVal=sin(j*P*2.6);
      rect(x+i,k,1,height+1,shade);rect(x+i,k+1,1,height-2,shadeVal<-.4?tint:mid);
      dot(x+i,k,shadeVal<-.6?mid:hi);dot(x+i,k+height-1,j<.55?gold:hi);
      if(i===2||i===3)rect(x+i,k,1,height,gilt);
    }
    gem(x+10,v+13,3,4,gilt)
  }
  function ivy(x,y,n){
    for(let i=0;i<n;i++){
      const xx=x+rand(n)-n/2,yy=y+rand(5);
      for(let k=0;k<rand(11)+2;k++){
        const u=xx+rand(5)-2,v=yy+k*2;
        rect(u-2,v,5,3,'#42443b');rect(u-1,v,3,2,pick(['#456344','#5f7a40','#75904f']));
        rect(u-1,v,2,1,k<3?'#b2be54':'#8eaa58');
        if(rand(14)===1)dot(u,v+1,scarlet)
      }
    }
  }
  function fire(x,y){
    oval(x,y+6,12,4,cacao);oval(x,y+5,12,4,bronze);oval(x,y+4,11,3,gold);
    rect(x-8,y+4,16,3,red);
    fill([[x-8,y+4],[x-10,y-6],[x-6,y-3],[x-6,y-10],[x-2,y-7],[x+1,y-19],[x+4,y-6],[x+8,y-10],[x+7,y+2],[x+5,y+5]],ruby,'#cf4932');
    fill([[x-6,y+3],[x-8,y-3],[x-4,y-1],[x-3,y-6],[x,y-4],[x+1,y-12],[x+4,y-1],[x+6,y-5],[x+5,y+4]],gilt);
    fill([[x-4,y+4],[x-4,y],[x-1,y+2],[x+1,y-6],[x+3,y+4]],'#fffbc1');
    rect(x-12,y+7,25,2,cacao);rect(x-11,y+6,20,1,gilt);
    rect(x-4,y-17,2,2,gold);dot(x+5,y-21,gilt)
  }
  function floor(){
    oval(0,0,294,147,'#edbf80');
    // Light from the upper left, with a broken cast shadow inside the bowl.
    for(let i=0;i<5;i++){
      const r=294-i*26;
      oval(3,5,r,round(r/2)-3,['#d89b68','#e2aa6e','#eab577','#edbd7d','#eec182'][i]);
    }
    for(let i=0;i<900;i++){
      const a=rand(6283)*.001,r=Math.sqrt(rand(10000)/10000)*279;
      oval(...pt(r,a),2+rand(13),1+rand(4),r<175?pick(['#eab87c','#efc182','#f2c687','#efbf80']):pick(['#e2ab70','#e6b074','#eab477']));
    }
    for(let i=0;i<120;i++){
      const a=P*1.2+i*.0103;
      const shell=286-19-16*sin((a-3.75)*2.2)-((i%16)<4?14:0);
      fill([pt(292,a),pt(292,a+.011),pt(shell,a+.011),pt(shell,a)],'#c88a60')
    }
    for(let i=0;i<6;i++)face(285-i*3,0,282-i*3,0,0,2*P,['#a0644f','#bb7753','#c1885d','#ce9060','#d49b63','#dfaa6e'][i]);
    for(const [r,w,col] of [[265,2,'#f8cf89'],[259,2,'#c9874d'],[254,1,'#fbd793'],[233,2,'#f8cf8d'],[227,1,'#c7874a'],[223,1,'#f9d094'],[109,2,'#f3c989'],[96,1,'#daa05e'],[93,3,'#f9cf87'],[85,1,'#d99b5d'],[49,2,'#ffe29d'],[44,1,'#ce8f57'],[38,3,'#f7d28d']])arc(r,0,0,P*2,col,w);
    for(let i=0;i<80;i++){
      const d=P*2/80,a=i*d;
      const u=(r,j)=>pt(r,a+d*j);
      path([u(236,0),u(236,.8),u(249,.8),u(249,.25),u(242,.25),u(242,.51)],'#f9cf86',2)
    }
    for(let i=0;i<24;i++){
      const a=i*P/12,rr=i%2?72:85;
      fill([pt(50,a-.115),pt(rr,a),pt(50,a+.115),pt(58,a)],'#fada94');
      fill([pt(54,a-.07),pt(rr-4,a),pt(56,a)],'#dfa159')
    }
    for(let i=0;i<8;i++){
      const a=i*P/4;
      fill([pt(14,a-.4),pt(i%2?25:37,a),pt(14,a+.4)],'#fff0b1');
    }
    oval(0,0,13,6,'#ce8c50');oval(0,-1,11,5,'#fed894');oval(0,-1,6,3,'#ffd18c');
    for(let i=0;i<6400;i++){
      const a=rand(6283)*.001,r=Math.sqrt(rand(10000)/10000)*283;
      const [x,y]=pt(r,a),col=r<166?pick(['#da9b5d','#dca05e','#fbd499','#e1b077','#ffd998']):pick(['#f4c47c','#bf8050','#db9c58','#e1b471']);
      rect(x,y,1+rand(4),1,col);if(i%6===0)rect(x+1,y+1,1+rand(2),1,'#fad28d')
    }
  }
  // Each arched bay has its own intrados and individual sandstone voussoirs.
  function bay(a,b,r,z,H,far,double=false){
    const at=(u,v)=>pt(r,a+(b-a)*u,z+v), panel=(u,v,h,j,c,l)=>fill([at(u,h),at(v,h),at(v,j),at(u,j)],c,l);
    const lit=(sin(a)<0)===far;
    const skin=lit?biscuit:sienna, shade=lit?sienna:clay;
    panel(0,1,0,H,skin,dark);
    for(let k=0;k<H-2;k+=7){
      const u=k%2?.32:.62;
      line(at(0,k),at(1,k),shade);line(at(u,k),at(u,k+6),shade);
    }
    const rise=double?10:Math.min(17,H*.46),spring=H-rise-6,w=double?.305:.31;
    const rim=(p,s=.01,v=0)=>at(.5+(w+s)*cos(p),spring+rise*sin(p)+v);
    const opening=[at(.5-w,0),at(.5+w,0),...Array.from({length:17},(_,k)=>rim(k*P/16))];
    fill(opening,dark,cacao);fill(opening.map(([x,y])=>[x+round(sin(a)*2),y+2]),sable);
    const shade2=far?'#793741':'#603342';
    panel(.24,.76,1,spring-2,shade2);
    for(let k=0;k<8;k++){
      const d=P/8,p=k*d,q=p+d;
      fill([rim(p,0),rim(q,0),rim(q,.11,4),rim(p,.11,4)],lit?pick(pale):pick(earth),sepia);
      line(rim(p,.11,4),rim(q,.11,4),lit?marble:light);
    }
    panel(.43,.57,H-8,H-2,marble,dark);
    for(const u of [0,.91]){
      panel(u,u+.09,0,H,shade,sepia);
      line(at(u+.02,0),at(u+.02,H),lit?sun:light,2);
      panel(u-.01,u+.1,0,5,skin,dark);
      for(const k of [spring-1,H-4]){
        panel(u-.025,u+.12,k,k+3,biscuit,dark);
        line(at(u-.025,k+3),at(u+.12,k+3),marble)
      }
    }
    if(far){
      for(let i=0;i<5;i++){
        const u=.25+.12*i;
        line(at(u,0),at(u,spring-1),cacao,2)
      }
      line(at(.2,spring-1),at(.8,spring-1),bronze);
    }else{
      for(let i=0;i<7;i++){
        const u=.24+.084*i,v=spring+Math.floor(Math.sqrt(1-((i-3)/3)**2)*rise)-2;
        line(at(u,1),at(u,v),dark,3);line(at(u-.013,1),at(u-.013,v),sepia)
      }
      for(const j of [4,14])line(at(.22,j),at(.78,j),sable,2)
    }
  }
  function ledge(r,d,h,dir,a,b){
    face(r,h-5,r,h-1,a,b,dark,sable);
    face(r+dir*d,h-4,r+dir*d,h,a,b,sienna,sepia);
    face(r,h,r+dir*d,h,a,b,marble,dark);
    arc(r+dir*d,h,a,b,sun);
    const tiles=Math.ceil(Math.abs(b-a)*r/19);
    for(let j=0;j<=tiles;j++){
      const k=a+(b-a)*j/tiles;
      line(pt(r,k,h),pt(r+dir*d,k,h),clay);
      line(pt(r+dir*d,k,h-4),pt(r+dir*d,k,h-1),deep)
    }
  }
  function gallery(){
    const unit=P/19;
    face(330,0,330,105,-P/2,P/2,deep,dark);
    for(let i=-9;i<=9;i++){
      const a=(i-.5)*unit,b=(i+.5)*unit;
      bay(a,b,329,36,42,true);
      bay(a,(a+b)/2,329,78,29,true,true);bay((a+b)/2,b,329,78,29,true,true)
    }
    ledge(329,8,79,-1,-P/2,P/2);
    ledge(331,12,109,-1,-P/2,P/2);
    for(let j=-9;j<=9;j++){
      const a=unit*(j+.5);
      const [x,y]=pt(326,a,109);
      if(j%2===0){gem(x,y-4,4,7,gold,dark);dot(x-1,y-7,butter)}
      if([3.5,6.5,8.5].includes(Math.abs(j+.5)))pennant(x,y,j===3?34:29,Math.abs(j+.5)==6.5,29);
      if(j>0&&j%2===1||j<0&&j%2===0){
        const [bx,by]=pt(320,a,103);
        banner(bx,by,Math.round(4+7*cos(a)),36,Math.abs(j+.5)==5.5)
      }
    }
  }
  function awnings(){
    const unit=P/19;
    for(const s of [-1,1]){
      for(const [i,j,blue] of [[1.5,3.5,false],[5.5,7.5,true]]){
        const a=s*i*unit,b=s*j*unit;
        // Two-tone silk awnings and scalloped valances.
        for(let n=0;n<12;n++){
          const p=a+(b-a)*n/12,q=a+(b-a)*(n+1)/12;
          const c=cloth(blue),m=pt(287,(p+q)/2,62);
          fill([pt(322,p,78),pt(322,q,78),pt(287,q,68),pt(287,p,68)],n%2===0?light:c[2],n%2===0?biscuit:c[1]);
          fill([pt(287,q,68),pt(287,p,68),pt(287,p,65),m,pt(287,q,65)],n%2===0?sienna:c[1],dark);
          line(pt(287,p,68),pt(287,q,68),gilt)
        }
        for(const k of [a,b]){
          const [x,y]=pt(287,k,68);
          rect(x-2,y,4,46,cacao);rect(x-1,y,1,46,gold);gem(x,y-2,3,5,gilt,dark)
        }
      }
    }
  }
  function spectator(x,y){
    x=round(x);y=round(y);
    const [shade,c,edge]=pick([[wine,red,scarlet],[navy,jade,mint],[dark,biscuit,marble],[dark,light,sun],[bronze,gold,gilt],['#433451','#765878','#bf8198']]);
    const [skin,tone]=pick([['#f5ab76','#b5694a'],['#da845d','#9d4c3d'],['#a76042','#663536']]);
    const hair=pick([sable,cacao,dark,'#3e2e34','#8b4b30',bronze]);
    rect(x-5,y-7,11,8,sable);rect(x-6,y-5,13,5,sable);
    rect(x-4,y-6,9,6,shade);rect(x-4,y-6,6,6,c);line([x+3,y-6],[x-2,y],edge,2);
    rect(x-4,y-14,9,7,sable);rect(x-3,y-15,7,9,sable);rect(x-3,y-13,7,6,tone);rect(x-2,y-13,4,5,skin);
    rect(x-3,y-14,7,3,hair);rect(x-4,y-13,2,4,hair);rect(x+2,y-14,2,4,hair);
    if(rand(4)===1){rect(x-4,y-12,9,2,c);rect(x-2,y-12,3,1,edge)}
    dot(x-2,y-10,sable);dot(x+1,y-10,sable);
    if(rand(6)===0){line([x-5,y-4],[x-9,y-12],tone,2);rect(x-10,y-14,3,3,skin)}
  }
  function tribune(){
    // Portcullis and honorary box on the north axis.
    rect(-64,-257,129,114,cacao);
    rect(-64,-252,129,60,wine);rect(-57,-246,115,51,sable);
    for(let i=-3;i<=3;i++)rect(i*16-6,-244,13,51,'#582532');
    rect(-46,-220,93,77,deep);
    rect(-39,-218,79,75,'#422431');
    oval(0,-177,34,30,sable);rect(-34,-177,69,35,sable);
    for(let i=-4;i<=4;i++){
      const t=round(Math.sqrt(1-(i/5)**2)*27);
      rect(i*7-2,-176-t,4,35+t,'#684338');rect(i*7-2,-176-t,1,35+t,'#a66642')
    }
    for(const y of [-170,-151]){
      rect(-32,y,65,6,sable);rect(-32,y+1,65,2,deep);
      for(let i=-4;i<=4;i++)dot(i*7,y+1,gold)
    }
    for(let i=0;i<15;i++){
      const p=P*i/15,q=p+P/15;
      const g=(r,a)=>[cos(a)*r,-177-sin(a)*r*.90];
      fill([g(33,p),g(33,q),g(41,q),g(41,p)],pick(pale),sepia);
    }
    for(const x of [-58,-39,39,58]){
      rect(x-6,-256,13,116,dark);
      rect(x-5,-253,11,111,sienna);rect(x-5,-253,6,111,marble);
      for(const k of [-3,0,3])rect(x+k,-250,1,107,k===3?sepia:biscuit);
      for(const y of [-255,-216,-182,-149]){
        rect(x-9,y,19,8,cacao);rect(x-8,y+1,17,6,biscuit);rect(x-8,y+1,12,2,sun);rect(x-7,y+5,14,1,bronze)
      }
    }
    for(let i=-2;i<=2;i++)spectator(i*14,-214);
    for(const x of [-49,49])banner(x,-246,8,44,false);
    rect(-70,-219,141,9,cacao);rect(-69,-218,139,6,clay);rect(-69,-218,136,2,marble);
    for(const x of [-29,29]){rect(x-3,-254,7,35,sienna);rect(x-2,-253,4,34,marble)}
    const tri=(w,h,y,c,l)=>fill([[-w,y],[0,y-h],[w,y]],c,l);
    tri(76,34,-253,sienna,sable);tri(70,31,-254,marble,dark);tri(60,25,-256,red,bronze);
    tri(54,22,-257,wine,gold);
    for(let i=0;i<5;i++)for(const d of [-1,1])fill([[6*d,-262-i],[d*(37-i*4),-260-i*3],[d*(28-i*3),-258-i*3]],gilt,bronze);
    oval(0,-266,12,12,dark);oval(0,-266,11,11,red);sunSigil(0,-266,10);
    rect(-74,-256,149,8,sable);rect(-73,-255,147,6,clay);rect(-72,-255,145,2,sun);rect(-70,-251,140,2,gilt);
    for(let i=-11;i<=11;i++)rect(i*6-1,-248,4,3,marble);
    for(const x of [-64,64])pennant(x,-260,36,false,28);
    gem(0,-288,5,9,gilt,cacao);
    for(let i=0;i<4;i++){
      const w=35+i*3;rect(-w,-145+i*3,2*w+1,4,dark);rect(-w+1,-145+i*3,2*w,2,light)
    }
  }
  function pillar(x,y,h,blue,large=false){
    const w=large?17:12;
    const r=(z,b,t,c)=>rect(x-b,y-z,2*b+1,t,c);
    r(h,w,h,sable);r(h-1,w-1,h-2,sepia);
    rect(x-w+1,y-h+2,w+3,h-4,biscuit);rect(x-w+1,y-h+2,2,h-5,light);
    for(let k=10;k<h-9;k+=8)r(k,w-1,1,clay);
    for(const k of [9,h,h-7]){
      r(k,w+2,8,cacao);r(k-1,w+1,5,sienna);r(k-1,w,2,marble);r(k-5,w,1,sepia)
    }
    r(h+6,w+3,8,dark);r(h+5,w+2,5,light);r(h+5,w+2,2,sun);
    r(h+10,w-3,5,cacao);r(h+9,w-4,3,bronze);
    if(large)banner(x,y-h+13,w-5,h-24,blue);
    else sunSigil(x,y-h+20,6);
    fire(x,y-h-17)
  }
  function tieredSeats(){
    for(let n=0;n<3;n++){
      const r=320-n*12,z=44-n*12;
      face(r+11,z,r,z,-P/2,P/2,clay,dark);
      face(r,z,r,z-14,-P/2,P/2,deep,dark);
      for(let i=-32;i<=32;i++){
        if(Math.abs(i)<5||Math.abs(i)%9===5||rand(12)===1)continue;
        const a=(i+rand(6)*.03)*P/66;
        spectator(...pt(r+3,a,z+rand(3)))
      }
      arc(r,z,-P/2,P/2,light,3);arc(r,z+1,-P/2,P/2,marble);
    }
    for(const i of [-23,-14,-5,5,14,23]){
      const a=i*P/66;
      for(let j=0;j<8;j++){
        const z=55-j*5,r=328-j*5.75;
        face(r,z,r,z-5,a-.029,a+.029,sepia,dark);
        face(r,z,r+5.75,z,a-.029,a+.029,light,dark);
      }
    }
    face(286,20,286,0,-P/2,P/2,sienna,deep);
    for(let y=0;y<3;y++){
      const h=6*y;
      arc(286,h,-P/2,P/2,sepia);
      for(let j=0;j<40;j++){
        const a=-P/2+(j+y%2*.5)*P/40;
        line(pt(286,a,h),pt(286,a,h+6),sepia)
      }
    }
    ledge(297,13,22,-1,-P/2,P/2);
    arc(286,11,-P/2,P/2,red,3);arc(286,13,-P/2,P/2,gold);
    for(let i=-6;i<=6;i++){
      if(Math.abs(i)<2)continue;
      const a=i*.22;
      const [x,y]=pt(288,a);
      rect(x-4,y-24,9,25,dark);rect(x-3,y-22,7,21,clay);rect(x-3,y-23,4,21,biscuit);
      rect(x-6,y-24,13,3,marble);
      gem(x,y-11,3,5,scarlet,deep)
    }
  }
  function foreground(){
    const end=P-Math.asin(70/294);
    for(let s of [-1,1]){
      const start=s*P/2,stop=s*end;
      // Cut down the front gallery to keep all six rings visible.
      face(294,0,294,39,start,stop,sienna,sable);
      face(294,39,318,39,start,stop,biscuit,deep);
      face(318,0,318,39,start,stop,deep,sable);
      const d=(stop-start)/8;
      for(let i=0;i<8;i++){
        const a=start+d*i,b=a+d;
        bay(a,b,318,1,36,false);
        if(i%3===1){
          const [x,y]=pt(321,(a+b)*.5,34);
          banner(x,y,5+i,29,i===4)
        }
      }
      ledge(317,8,6,1,start,stop);
      ledge(315,7,41,1,start,stop);
      face(294,39,314,39,start,stop,sienna,sepia);
      for(let i=0;i<16;i++){
        const a=start+d*i/2;
        line(pt(295,a,39),pt(314,a,39),light);
        if(i%2===0)line(pt(295,a,39),pt(314,a,39),sepia)
      }
      face(295,39,295,45,start,stop,sepia,sable);
      ledge(287,10,46,1,start,stop);
      for(let i=0;i<8;i++){
        const a=start+d*(i+.1),[x,y]=pt(322,a);
        if(i%3===0)ivy(round(x),round(y-40),15);
        const [u,v]=pt(292,a,46);
        rect(u-4,v-2,9,4,clay);rect(u-3,v-3,8,2,marble);
      }
      // White stone cheek blocks and open center aisle.
      fill([pt(287,stop),pt(322,stop),pt(322,stop,41),pt(287,stop,46)],sepia,dark);
      pillar(s*81,158,71,false,true);
      pillar(s*302,35,68,true,true);
      ivy(s*297,5,10);
    }
  }
  function entrance(){
    const ramp=(x,y)=>[x*(.9+.18*y/24),143+y];
    for(let j=0;j<4;j++){
      const y=j*6,w=65;
      for(let i=0;i<8;i++){
        const u=-w+i*16.25,v=u+16.25;
        fill([ramp(u,y),ramp(v,y),ramp(v,y+6),ramp(u,y+6)],pick(earth),deep);
        line(ramp(u+1,y+1),ramp(v-1,y+1),light)
      }
    }
    fill([ramp(-48,0),ramp(48,0),ramp(48,24),ramp(-48,24)],wine,cacao);
    fill([ramp(-40,1),ramp(40,1),ramp(40,23),ramp(-40,23)],red,scarlet);
    for(let s of [-1,1]){
      line(ramp(s*44,1),ramp(s*44,23),gold);
      line(ramp(s*39,1),ramp(s*39,23),gilt);
      for(let j=0;j<4;j++)gem(s*42,146+j*6,2,1,gold);
      for(let i=0;i<4;i++){
        fill([[s*8,156],[s*(32-i*4),151+i*2],[s*(29-i*4),153+i*2]],gold,bronze)
      }
    }
    gem(0,155,14,7,bronze,gilt);gem(0,155,10,5,wine,gold);
    oval(0,155,5,3,gilt);rect(-2,154,4,1,butter);
    for(let i=-45;i<=45;i+=3)rect(i,167,2,2+rand(2),pick([gilt,gold,bronze]));
  }
  if(front){
    foreground()
  }else{
    // Paved plinth with a sunlit bevel and long shadows to the right.
    oval(11,14,333,165,'#77503988');oval(4,7,330,164,'#55364566');
    oval(0,0,330,165,dark);oval(0,-2,329,165,clay);
    face(283,0,330,1,0,2*P,biscuit,deep);
    for(let j=0;j<120;j++)line(pt(282,j*P/60),pt(330,j*P/60,1),sepia);
    arc(327,1,0,2*P,marble,2);
    floor();
    fill([[-176,-112],[-138,-128],[-91,-128],[-59,-146],[55,-141],[135,-109],[114,-98],[99,-104],[-18,-107],[-36,-118],[-124,-106],[-158,-99]],'#76373b24');
    for(const s of [-1,1]){
      fill([[s*61-13,-138],[s*61+11,-138],[s*61+48,-112],[s*61+24,-110]],'#69273933');
    }
    entrance();gallery();tieredSeats();awnings();tribune();
    for(const s of [-1,1]){
      pillar(62*s,-136,39,false);
      pillar(315*s,3,107,true,true)
    }
  }
  ctx.restore();
}

export { drawArena };

/** The Arena's two faces, as the preview bakes them: 740 × 550 px each, the ring centre on pixel `anchor`. */
export function renderMeadowArena() {
  const face = front => sprite(740, 550, 370, 340, g => drawArena(g, front)).ctx;
  return { back: face(false), front: face(true), anchor: [370, 340] };
}

/**
 * The forecourt around the Arena's plinth (paint.js lines 77-87 and 90, verbatim inside the sprite): a 720 × 368 sprite with
 * the ring centre, the preview's world point (0, 736), on pixel `anchor` (360, 184).
 */
export function meadowForecourt() {
  const art = sprite(720, 368, 360, 184 - 736, g => {
 const {int,pick,rect,line,oval,poly}=ink(g,hashSeed('arena-forecourt'));
 const circle=(a,r)=>[Math.cos(a)*r,736+Math.sin(a)*r*.5];
 const stone=['#d6ac7f','#e4bd89','#dfb489','#e9c597','#e7ba85','#d4ac88','#d9b58c'];
 function band(r,h,n,palette,off=0,border='#986d56'){
  for(let i=0;i<n;i++){
   const a=Math.PI*2*(i+off)/n,b=Math.PI*2*(i+off+1)/n;
   const pts=[circle(a,r),circle(b,r),circle(b,r+h),circle(a,r+h)];
   poly(pts,pick(palette),border);
   line(...circle(a,r+h-2),...circle(b,r+h-2),'#fff0bf77');
   if(h>12){const [x,y]=circle((a+b)/2,r+int(5,h-4));rect(x,y,int(2,5),1,'#6b423c35')}
  }
 }
  oval(0,736,352,176,'#886347');band(297,28,78,stone);band(325,22,88,stone,.5);band(347,6,94,['#cb9f72','#efc98c']);
  });
  return { ...art, anchor: [360, 184] };
}
