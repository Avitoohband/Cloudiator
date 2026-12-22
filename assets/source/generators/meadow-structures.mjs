// Ported from Codex's approved Meadow preview, 20 Dec 2026, `.superpowers/design/camp-meadow/buildings.js` (`drawBuilding`),
// `.superpowers/design/camp-meadow/environment.js` (`pillar`, `flagStyle`, `fortressTower`, `pool`) and
// `.superpowers/design/camp-meadow/world.js` (the gate sprite). Meadow camp, 2.0.4, Task 3.
// The preview's drawing code is copied verbatim. Edits: canvas construction goes through `sprite` and `ink` from
// meadow-kit.mjs (Node pixel contexts, not DOM canvases); the gate sprite, inline in world.js `createWorld`, is wrapped in
// `gateSprite()` with a canvas 24 px taller (272), so the near pillar's foot is drawn whole; the functions are exported. Every seed is fixed in the preview code (no Math.random), so the output is
// deterministic. `pillar` is copied with them because `flagStyle`, `pool` and the gate sprite draw with it. Patch 2.0.6 redrew
// the water of `pool` to run (12 frames); its stone is the preview's.
// `renderMeadowStructures()` turns the sprites into camp prop frames (art only: Task 6 places them).
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- buildings.js, lines 1-415 (verbatim)
// Camp courtyard study. All units are native 1x pixels. Origin is the middle of the footprint.
function drawBuilding(ctx,kind) {
  const forge=kind==='forge', herbs=kind==='healer', arms=kind==='armorer', market=herbs||arms, lodge=kind==='barracks', tent=kind==='tent';
  const I='#37202a',B='#482631',W='#613334',O='#844037',A='#a8633f',C='#cf8c4d',H='#f5bf69',Y='#ffde84',F='#fff9ca',
    ST='#8b6355',SL='#af8970',SN='#d8b088',SM='#edc998',SW='#ffdfa7',G='#bc772a',GD='#f2b734',
    R='#8b2b33',P='#b93034',V='#e05339',T='#f47745',D='#313547',S='#42465a',M='#626579',L='#90a3af',E='#cde5d7',K='#284936',
    TK='#1b4146',TE='#265461',JA='#2b766e',MI='#52ac8d',MT='#8bd09a';
  const theme=arms?[R,P,V,T]:herbs?['#214c3b','#328253','#66ad5b','#aece66']:lodge?[TK,TE,JA,MI]:tent?['#732639','#9b3239','#d94834','#f27b41']:[D,S,M,L];
  let seed=153+kind.charCodeAt(1);
  const r=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed/4294967296*n)|0},choose=arr=>arr[r(arr.length)],q=Math.round;
  const box=(x,y,w,h,c)=>{ctx.fillStyle=c;ctx.fillRect(q(x),q(y),q(w),q(h))};
  const dot=(x,y,c)=>box(x,y,1,1,c);
  function path(points,c,n=1) {
    for(let j=1;j<points.length;j++){
      const [x0,y0]=points[j-1],[x,y]=points[j],steps=Math.max(Math.abs(x-x0),Math.abs(y-y0),1);
      for(let f=0;f<=steps;f++)box(x0+(x-x0)*f/steps-(n>>1),y0+(y-y0)*f/steps-(n>>1),n,n,c);
    }
  }
  function poly(points,c,edge) {
    const yy=points.map(p=>q(p[1])),n=points.length;
    for(let y=Math.min(...yy);y<Math.max(...yy);y++){
      const cuts=[];
      for(let j=0;j<n;j++){
        const [x0,y0]=points[j],[x1,y1]=points[(j+1)%n];
        if((y0<=y&&y1>y)||(y0>y&&y1<=y))cuts.push(q(x0+(x1-x0)*(y-y0)/(y1-y0)));
      }
      cuts.sort((a,b)=>a-b);
      for(let j=0;j<cuts.length;j+=2)box(cuts[j],y,cuts[j+1]-cuts[j]+1,1,c);
    }
    if(edge)path([...points,points[0]],edge);
  }
  function oval(x,y,rx,ry,c) {
    for(let i=-ry;i<=ry;i++) {
      const n=Math.floor(Math.sqrt(1-(i/ry)**2)*rx+.33);box(x-n,y+i,2*n+1,1,c);
    }
  }
  const gem=(x,y,a,b,c,o)=>poly([[x,y-b],[x+a,y],[x,y+b],[x-a,y]],c,o);
  const s=(side,u,z)=>[side*u,40-u/2-z];
  function face(side,a,b,z,h,c,edge) {
    poly([s(side,a,z),s(side,b,z),s(side,b,z+h),s(side,a,z+h)],c,edge);
  }
  const rail=(side,a,b,z,c,n)=>path([s(side,a,z),s(side,b,z)],c,n);
  function timber(x,y,h,w=5){
    box(x-(w>>1),y-h,w,h,I);box(x-(w>>1)+1,y-h+1,w-2,h-2,W);
    box(x-(w>>1)+1,y-h+2,1,h-4,C);
    for(let v=3;v<h-2;v+=13){box(x-(w>>1),y-v,w,2,B);dot(x-(w>>1)+1,y-v,H)}
  }
  function lamp(x,y) {
    oval(x,y,12,12,'#ff9c2413');oval(x,y,8,8,'#ffad3633');
    box(x,y-12,1,9,I);gem(x,y,6,9,I);box(x-4,y-4,9,10,W);box(x-3,y-4,7,9,'#ff7625');
    box(x-2,y-4,4,8,Y);box(x-2,y-3,2,6,F);box(x-4,y,9,1,G);box(x-5,y-5,11,1,B);box(x-4,y+5,9,1,A);dot(x,y+7,H);
  }
  function plant(x,y,n,flowers=false){
    oval(x,y,10,4,'#341d2e5c');
    for(let i=0;i<n;i++) {
      let X=x+r(18)-9,Y=y-r(11)-1;
      oval(X,Y,4,4,K);oval(X-1,Y-1,3,3,'#46854b');box(X-3,Y-3,4,2,'#93be52');dot(X-1,Y-4,'#e7df64');
      if(flowers&&i%2===1){const f=choose(['#df5075','#bd819a','#ffffd0','#fa9a45']);box(X-2,Y,5,2,f);box(X-1,Y-1,3,4,f);dot(X,Y,Y%2?YV:H)}
    }
  }
  const YV='#fffc95';
  function barrel(x,y) {
    oval(x+3,y+1,12,4,'#3f252e66');oval(x,y-3,9,4,I);box(x-9,y-19,19,16,I);
    box(x-8,y-19,16,17,W);box(x-7,y-19,10,16,A);box(x-6,y-19,5,15,C);
    for(let v=-5;v<6;v+=4)box(x+v,y-18,1,16,W);
    for(let j of [5,14]){const a=[[x-9,y-j-2],[x-4,y-j],[x+3,y-j+1],[x+9,y-j-2]];path(a,I,3);path(a,S,2);path(a.slice(0,2),L)}
    oval(x,y-19,9,4,I);oval(x,y-19,8,3,C);oval(x,y-19,6,2,W);path([[x-6,y-17],[x-1,y-20]],A)
  }
  function shield(x,y,col) {
    const outline=[[0,-12],[11,-9],[10,3],[7,8],[0,14],[-7,8],[-10,4],[-11,-9]];
    const layer=(scale,c,o)=>poly(outline.map(([i,j])=>[x+q(i*scale),y+q(j*scale)]),c,o);
    layer(1,I,I);layer(.91,GD);layer(.76,W);layer(.66,col);
    path([[x-9,y-7],[x,y-10],[x+8,y-8]],Y);path([[x-6,y-4],[x,y],[x+6,y-4]],GD,2);gem(x,y,3,7,GD);gem(x,y,2,4,Y);dot(x,y,F)
  }
  function flag(x,y,theme) {
    box(x-1,y,3,26,I);box(x,y,1,24,C);gem(x,y+3,2,3,GD,I);
    poly([[x+2,y+4],[x+11,y+2],[x+19,y+4],[x+29,y+3],[x+22,y+9],[x+29,y+15],[x+20,y+16],[x+10,y+14],[x+2,y+16]],theme[1],I);
    poly([[x+3,y+5],[x+10,y+3],[x+14,y+4],[x+13,y+13],[x+11,y+13],[x+3,y+15]],theme[2]);
    path([[x+2,y+5],[x+10,y+3],[x+19,y+5],[x+26,y+4]],H);
    gem(x+8,y+9,3,4,Y);box(x+18,y+5,2,10,theme[0])
  }
  function blades(x,y) {
    const sword=(off,d)=>{
      let a=x+off;
      const pts=[[a-3*d,y-5],[a+1*d,y-35],[a+5*d,y-41],[a+7*d,y-36],[a+1*d,y-5]];
      poly(pts,M,I);path([pts[0],[a+2*d,y-34],pts[2]],E,2);dot(a+5*d,y-40,F);
      box(a-6,y-10,12,4,I);box(a-5,y-9,10,2,GD);box(a-2,y-7,4,7,W);gem(a-1,y-2,3,2,GD,B);
    };
    oval(x,y,22,7,'#38212677');timber(x-15,y,22);timber(x+15,y,36);
    const bar=[[x-19,y-18],[x+17,y-36]];path(bar,I,5);path(bar,A,3);path(bar,C);
    sword(-9,-1);sword(-1,1);sword(9,1);
    path([[x-18,y-6],[x+16,y-22]],W,4);path([[x-18,y-8],[x+16,y-24]],C);
  }
  // Ochre stone footing, bonded masonry, wooden braces and shaded eaves.
  function wall(side){
    const lit=side<0,masonry=forge||lodge;
    const cast=lit?SN:ST;
    face(side,0,80,0,62,cast,I);
    for(let row=0;row<10;row++){
      const pitch=masonry?13:22;
      for(let i=-(row&1)*7;i<80;i+=pitch) {
        const from=Math.max(i,1),to=Math.min(i+pitch-1,79),base=row*6;
        const col=base<11||forge?(lit?choose([SN,SL,SL,SN]):choose([ST,'#795349','#956750'])):
          (lit?choose([SN,SM,SW,SM]):choose([SL,SN,'#c89a70']));
        face(side,from,to,base+1,5,col);rail(side,from,to,base+6,lit?SN:ST);
        if(to-from>5)rail(side,from+1,from+3,base+5,lit?SW:SN)
      }
    }
    for(const z of [9,53,60]){
      rail(side,0,80,z,I,5);rail(side,0,80,z,lit?A:B,3);rail(side,0,80,z+1,lit?H:C)
    }
    for(const u of [2,19,41,61,78]){
      face(side,u-2,u+2,4,52,lit?A:W,B);face(side,u,u+1,5,50,lit?C:A);
      for(const n of [37,47,50])dot(...s(side,u,n),H);
      for(const k of [-1,1]){
        if((u===2&&k<0)||(u===78&&k>0))continue;
        const diagonal=[s(side,u,35),s(side,u+10*k,52)];
        path(diagonal,B,4);path(diagonal,lit?C:O,2)
      }
      face(side,u-3,u+3,1,7,lit?ST:'#74504b',B);rail(side,u-3,u+3,8,lit?SW:SN,2)
    }
    face(side,0,80,45,15,'#36172b4d');
  }
  function windowAt(d,u) {
    face(d,u-7,u+7,16,24,I,W);face(d,u-5,u+5,17,21,O);
    for(let j=-4;j<=4;j++){
      const p=s(d,u+j,19);
      box(p[0],p[1]-15,1,15,choose([H,Y,H,'#ffad42']));
      box(p[0],p[1]-4,1,4,V);
    }
    face(d,u,u+1,18,20,W);for(const z of [17,25,34,38])rail(d,u-6,u+6,z,I);
    rail(d,u-9,u+9,15,W,3);rail(d,u-9,u+9,16,H)
  }
  function roof(){
    const pitch=market?37:46;
    const ridge=(along,down)=>[-40+along-down,-80-pitch+along/2+down*(pitch/40+.5)];
    const clay=['#5f2e31','#944232','#c65b36','#e47c41','#ffa859','#ffd185'],
    colors=market?clay:lodge?['#1e353d','#214953','#286568','#32827b','#59b697','#98d7b0']:['#292332','#303241','#42465c','#555673','#6b7896','#9cb0b4'];
    const L=ridge(-6,45),N=ridge(-6,0),Q=ridge(86,0),R=ridge(86,45),U=[86,-60];
    poly([[0,-19],[40,-80-pitch+40],[80,-59]],market?SL:lodge?SN:ST,I);
    for(let k=5;k<=76;k+=6)path([s(1,k,58),s(1,k,58+q((1-Math.abs(k-40)/40)*(pitch-3)))],forge?'#62505a':ST);
    path([[0,-19],[80,-59]],I,5);path([[0,-21],[80,-61]],A,2);
    for(const a of [14,26,40,54,66]) {
      const b=q(55+(1-Math.abs(a-40)/40)*pitch);path([s(1,a,59),s(1,a,b)],B,4);path([s(1,a-1,59),s(1,a-1,b)],A)
    }
    const aa=forge?M:market?P:JA;
    oval(40,-61,11,12,I);oval(40,-61,10,11,C);oval(40,-61,8,9,aa);
    path([[36,-60],[45,-64]],Y,2);path([[40,-68],[40,-55]],Y,2);gem(40,-61,2,3,F);
    path([R,Q,U],I,7);path([R,Q,U],W,5);path([R,Q,U],C,2);
    for(let k=-6;k<84;k+=6){const p=ridge(k,45);box(p[0]-2,p[1],5,5,B);box(p[0]-1,p[1],3,4,C)}
    poly([N,L,R,Q],colors[1],I);
    for(let j=8;j>=0;j--){
      const y=j*5;
      for(let a=-6-4*(j%2);a<86;a+=8){
        const m=Math.max(-6,a),n=Math.min(86,a+8),h=(m+n)/2;
        const index=choose([2,3,3,3,2,3,3,4]);
        const shape=[ridge(m,y-.25),ridge(n,y-.25),ridge(n,y+4.5),ridge(h+1,y+5),ridge(m+1,y+5),ridge(m,y+4.5)];
        poly(shape,colors[index],colors[1]);path([ridge(m+1,y+.75),ridge(m+1,y+4)],colors[index+1]);path([ridge(m+2,y+4),ridge(n-1,y+4)],colors[2]);
        if(r(4)===0)dot(...ridge(h,y+2),colors[5])
      }
    }
    path([L,R,Q,N,L],I,5);path([L,R,Q,N,L],W,3);
    path([Q,N,L,R],market?Y:lodge?MT:LITE);
    path([R,Q],H,2);
    for(let j=-6;j<86;j+=5) {
      const [x,y]=ridge(j,0);box(x-1,y-4,5,5,colors[1]);box(x,y-3,3,3,colors[3]);dot(x,y-3,colors[5]);
    }
    if(!forge){
      const [x,y]=ridge(28,0);
      flag(q(x),q(y-26),theme);
    }
  }
  const LITE='#b3b8ba';
  function hearth(){
    // Pear-shaped stone oven in the shaded left bay.
    for(let dx=-26;dx<=26;dx++){
      const x=40+dx,cap=26+15*Math.sqrt(1-dx*dx/676);
      let [X,Y]=s(-1,x,5);
      box(X,Y-cap,1,cap,I);
      if(Math.abs(dx)>19)continue;
      box(X,Y-cap+6,1,cap-7,'#7c2a2b');box(X,Y-cap+12,1,cap-13,'#cf4423');
      for(const [set,col] of [[8,'#ff7524'],[14,'#ffae29'],[20,'#ffdf4d'],[23,'#ffffae']]){
        let k=Math.max(1,cap-set-r(9)-Math.abs(dx)*.3);
        box(X,Y-k-2,1,k,col);
      }
    }
    for(let j=0;j<12;j++){
      const v=(u,dist)=>s(-1,40+dist*Math.cos(u*Math.PI/12),30+dist*.66*Math.sin(u*Math.PI/12));
      poly([v(j,20),v(j+1,20),v(j+1,27),v(j,27)],choose([SL,ST,SN]),W);path([v(j,20),v(j+1,20)],T)
    }
    for(const u of [14,61])for(let j=0;j<5;j++)face(-1,u,u+5,5+j*5,5,SL,W);
    for(let i=0;i<42;i++){
      const u=r(38)+21;
      dot(...s(-1,u,r(23)+9),choose([Y,F,V]))
    }
    for(let i=0;i<4;i++)rail(-1,24+i*8,33+i*8,8+r(3),B,3);
    rail(-1,11,68,4,I,5);rail(-1,10,68,6,C,2);rail(-1,17,65,7,Y);
    oval(-39,1,29,26,'#ff772524');
    // Overhanging chimney.
    let x=-44,y=-142;
    poly([[x-12,y],[x+1,y+6],[x+1,-78],[x-12,-84]],SL,I);
    poly([[x+1,y+6],[x+13,y],[x+13,-84],[x+1,-78]],ST,I);
    for(let j=5;j<57;j+=6){
      path([[x-12,y+j],[x+1,y+j+6],[x+13,y+j]],W);box(x-8+j%4,y+j-3,1,5,ST);
      box(x+7-j%4,y+j-3,1,5,W);dot(x-10,y+j-2,SN)
    }
    for(const h of [0,6,52]){
      const a=[[x-14,y+h],[x+1,y+h+7],[x+15,y+h]];
      path(a,I,4);path(a,W,2);path(a.slice(0,2),C)
    }
    gem(x,y-2,16,8,SN,I);gem(x,y-2,11,5,I);gem(x,y,7,2,V);
    for(const [a,b,n] of [[0,-7,3],[4,-11,4],[10,-13,4],[19,-17,3]])
      oval(x+a,y+b,n,n-1,'#fff2cb88');
    const ax=-65,ay=27;
    oval(ax+2,ay+1,19,6,'#3a18247a');
    oval(ax,ay-4,13,5,B);box(ax-13,ay-16,27,13,B);
    for(let j=-12;j<13;j+=4)box(ax+j,ay-16,3,12,j<0?A:W);
    oval(ax,ay-16,13,5,H);oval(ax,ay-16,11,4,A);
    poly([[-81,8],[-51,5],[-51,10],[-59,10],[-61,16],[-56,17],[-56,19],[-73,19],[-73,17],[-69,15],[-70,12]],S,I);
    poly([[-85,7],[-55,1],[-50,5],[-68,9]],L,I);path([[-81,7],[-55,2]],E);
    path([[-66,5],[-57,-3]],W,3);path([[-57,-7],[-52,-2]],D,5);path([[-57,-7],[-52,-2]],L,2)
  }

  function shop(){
    // An angled sunshade on the shop front. The short drops form scalloped edges.
    const f=(i,z,d=0)=>[-i-d,40-i/2-z+d/2];
    poly([f(6,2),f(6,48),f(74,48),f(74,2)],I,W);
    for(let i=0;i<14;i++){
      const u=6+i*5;
      if(u+5>74)break;
      face(-1,u,u+4,4,39,choose([B,W,'#572d2a']));
    }
    const bottle=(x,y,hue)=>{
      box(x-3,y-6,7,6,I);oval(x,y-6,3,3,I);box(x-1,y-11,3,5,I);
      box(x-2,y-6,5,5,hue);box(x-1,y-7,3,4,hue);box(x-2,y-6,1,3,'#ffffd6');
      box(x,y-9,1,3,SW);box(x-1,y-11,3,2,C);dot(x+1,y-2,W)
    };
    if(herbs){
      for(let j=0;j<2;j++){
        const z=14+j*15;
        rail(-1,10,70,z,W,4);rail(-1,10,70,z+1,H,2);
        for(let a=13;a<70;a+=9) {
          const [x,y]=s(-1,a,z+2);
          bottle(x,y,choose([V,'#fa6f85','#f79f34','#41af8f','#c981fc','#ffeb79']))
        }
      }
    }else{
      for(const [u,col] of [[19,R],[40,TE],[62,P]])shield(...s(-1,u,28),col)
    }
    // Shop table and wares.
    const plane=(l,h,z,hue)=>poly([f(l,z,3),f(h,z,3),f(h,z,18),f(l,z,18)],hue,B);
    poly([f(11,0,18),f(71,0,18),f(71,15,18),f(11,15,18)],C,B);
    poly([f(11,0,3),f(11,0,18),f(11,15,18),f(11,15,3)],W,B);
    for(let j=12;j<71;j+=6){path([f(j,1,18),f(j,14,18)],A,2);path([f(j+1,1,18),f(j+1,14,18)],H)}
    plane(9,73,16,H);path([f(9,15,18),f(73,15,18)],W,3);
    for(let j=0;j<3;j++)path([f(9,16,4+j*6),f(73,16,4+j*6)],C);
    if(herbs){
      for(let u=16;u<68;u+=8){
        if(u===40)plant(...f(u,17,8),7,true);
        else bottle(...f(u,17,11),choose(['#ff7673','#66dbf3','#aece55','#ff9062']));
      }
    }else{
      for(let u=24;u<=63;u+=18){
        const [x,y]=f(u,18,9);
        oval(x,y-6,8,9,I);oval(x,y-6,7,8,M);oval(x-2,y-7,5,7,L);
        box(x-6,y-7,12,6,D);box(x-6,y-7,6,4,I);box(x-1,y-9,2,9,Y);
        path([[x-8,y-9],[x-3,y-8],[x+5,y-10]],SW,2);dot(x-3,y-12,F);
        path([[x-4,y-14],[x-2,y-17],[x+3,y-16],[x+6,y-13]],B,4);
        path([[x-4,y-14],[x-2,y-17],[x+3,y-16],[x+6,y-13]],P,3);dot(x-2,y-18,T)
      }
    }
    for(const a of [10,71])timber(...f(a,1,18),50,4);
    for(let a=4;a<76;a+=8){
      const dyed=(a-4)%16===0;
      const [l,m,n,o]=dyed?theme:[A,SN,SW,F];
      const a0=f(a,64),a1=f(a+8,64),v0=f(a,54,21),v1=f(a+8,54,21);
      poly([a0,a1,f(a+8,53,13),v1,v0,f(a,53,13)],n,l);
      path([a0,f(a,53,13),v0],m,2);path([f(a+2,64),f(a+2,53,13),f(a+2,54,21)],o);
      poly([v0,v1,f(a+8,47,21),f(a+4,45,21),f(a+1,47,21)],m,l);
      path([v0,v1],o,2);path([f(a+8,48,21),f(a+4,46,21),f(a+1,48,21)],H);
    }
    if(herbs){
      for(const u of [10,22,71]) {
        const [x,y]=f(u,48,21);
        for(let j=0;j<19;j++){
          const d=r(3)-1;
          box(x+d,y+j,1,2,'#4b6a28');
          if(j%3===0){box(x+d-(j%2?0:3),y+j,4,2,'#93bf3d');dot(x+d,y+j-1,'#eeed60')}
        }
      }
      plant(-95,19,9,true);plant(-29,46,10,true);
    }else lamp(-90,-20);
  }
  function lodgeDoor(){
    poly([s(-1,26,3),s(-1,26,36),s(-1,40,52),s(-1,54,36),s(-1,54,3)],A,B);
    poly([s(-1,29,3),s(-1,29,36),s(-1,40,47),s(-1,51,36),s(-1,51,3)],B,I);
    for(const j of [30,34,38,42,46])face(-1,j,j+3,7,27,O);
    for(const z of [35,10])rail(-1,29,51,z,C,2);
    for(let j=0;j<3;j++){
      const pn=10-2*j,b=4*j;
      path([[-56-b,12+b/2-pn],[-24-b,28+b/2-pn]],I,5);
      path([[-56-b,11+b/2-pn],[-24-b,27+b/2-pn]],SL,3);
      path([[-56-b,10+b/2-pn],[-24-b,26+b/2-pn]],SW)
    }
    gem(-40,5,3,4,H,W);
    lamp(-25,-3);lamp(-57,-19);
  }
  function tentArt(){
    const red=[R,'#a12f40','#c33836','#e35137','#f2793e','#fc9f49'],flax=[O,A,'#d79657','#efbf79','#ffdc8d','#ffedb4'];
    // A double-peaked, stretched canvas pavilion, ridge along the right-hand plane.
    const ridge=[[-35,-120],[0,-95],[35,-120]];
    const outline=[[-83,-37],[-53,-22],[-31,-11],[0,5],[30,-10],[55,-23],[83,-37]];
    const apex=[ridge[0],ridge[0],ridge[1],ridge[1],ridge[2],ridge[2]];
    for(let u=0;u<6;u++){
      const [x,y]=outline[u],[X,Q]=outline[u+1];
      poly([[x,y],[X,Q],[X,Q+32],[x,y+32]],u<3?'#8c3a38':'#7b3038',B);
      for(let i=x;i<X;i++){
        let v=(i-x)/(X-x),offset=q(y+v*(Q-y));
        box(i,offset,1,31,(u<3?red:flax)[q((Math.cos(v*3*Math.PI)+1)*(u<3?1.2:.72))+1]);
      }
    }
    for(let u=0;u<6;u++){
      const [x,y]=outline[u],[X,Q]=outline[u+1],cap=apex[u];
      const folds=[0,.28,.5,.72,1];
      for(let j=0;j<4;j++){
        const a=folds[j],b=folds[j+1];
        const pt=(f,t)=>[q(cap[0]+(x+(X-x)*f-cap[0])*t),q(cap[1]+(y+(Q-y)*f-cap[1])*(t+.11*Math.sin(t*Math.PI)))];
        const pal=(u%3===1)?flax:red;
        poly([cap,pt(a,.64),pt(a,1),pt(b,1),pt(b,.64)],pal[(u<3?2:1)+[0,1,2,1][j]]);
        if(j===0)path([cap,pt(a,.64),pt(a,1)],pal[0]);
      }
      if(u===1||u===3){
        const p=u===1?2:4;
        poly([apex[u],apex[u+1],outline[p]],u===1?'#f1773b':'#b5332c',R);
        path([apex[u+1],outline[p]],H)
      }
      path([[x,y],[X,Q]],B,4);path([[x,y-1],[X,Q-1]],H,2);
      for(let i=x;i<X-3;i+=6){
        const yy=y+(Q-y)*(i-x)/(X-x);
        gem(i+2,yy+3,2,4,H,G)
      }
    }
    for(let x of [-35,35])flag(x,-146,theme);
    for(let i=0;i<outline.length;i+=3){
      const [x,y]=outline[i];
      timber(x,y+34,37,4);
      if(i!==3){
        path([[x,y-3],[x+q(x*.22),y+34]],B,2);path([[x+1,y-4],[x+q(x*.22)+1,y+33]],Y);
        timber(x+q(x*.22),y+35,9,3);
      }
    }
    for(const k of [-1,1]){
      const edge=[k*35,-120];
      for(let j=1;j<3;j++)path([edge,[k*(32-j*8),-11-j*2]],k<0?'#d85237':'#a42f2e',3);
      path([edge,[k*72,-34]],'#f77e48');
      path([edge,[k*42,-24]],'#faac5d');
      path([[0,-93],[k*4,-43],[k*23,-8]],'#772434');
      for(const off of [4,9,16])path([[k*5,5-off],[k*78,-32-off]],off===9?G:H,2);
      for(let x=8;x<78;x+=9){gem(k*x,-7-x/2,3,4,Y,R);dot(k*x,-7-x/2,R)}
      for(let x=9;x<80;x+=16)path([[k*x,10-x/2],[k*x,33-x/2]],'#733335')
    }
    path([[35,-119],[36,-75],[40,-35],[35,12]],B,2);path([[34,-119],[35,-75],[39,-35],[34,12]],H)
    shield(35,-45,P);
    poly([[-43,-47],[-17,30],[-72,3]],I,B);
    poly([[-43,-47],[-51,0],[-69,4]],'#492431');
    poly([[-65,1],[-39,14],[-32,9],[-60,-5]],O,I);
    poly([[-65,-6],[-39,8],[-32,2],[-60,-12]],TE,W);
    path([[-63,-7],[-39,5],[-35,3]],MI,2);
    poly([[-55,-6],[-50,-4],[-43,-8],[-48,-10]],SM);
    lamp(-44,-21);
    path([[-71,4],[-43,-47],[-17,30]],R,6);path([[-71,4],[-43,-47],[-17,30]],H,2);
    path([[-64,2],[-43,-41],[-21,25]],C);
    poly([[-57,9],[-32,21],[-51,31],[-76,18]],V,B);path([[-58,11],[-36,22],[-50,29],[-72,18],[-58,11]],Y);
    lamp(-10,1);barrel(24,34);plant(56,20,12);
  }

  poly([[-85,0],[-16,-43],[62,-30],[105,-2],[106,16],[37,52],[-2,51],[-80,13]],'#35223865');
  poly([[-88,2],[-15,-41],[81,-12],[94,5],[6,49],[-12,44]],'#281d2940');
  if(tent){tentArt();return}
  wall(-1);wall(1);
  for(let x of [11,30,51,70])windowAt(1,x);
  if(lodge){windowAt(-1,11);windowAt(-1,70);lodgeDoor()}
  roof();
  if(market)shop();
  if(forge){
    hearth();blades(45,29);
    barrel(12,40);barrel(70,13);
    lamp(-8,-6);
    path([[26,-64],[38,-62],[45,-69]],I,6);path([[24,-65],[38,-63],[44,-70]],L,3);
    box(33,-63,8,6,M);box(30,-58,15,2,M);
  }
  if(lodge){
    shield(40,-64,TE);shield(40,-3,TE);barrel(68,11);blades(-5,48);
    plant(-73,10,8);plant(32,34,11)
  }
  if(herbs){
    barrel(73,11);plant(74,-9,12,true);plant(10,38,16,true);
    plant(51,18,16,true);plant(24,35,10,true);plant(-2,47,8,true);
    for(let j=0;j<5;j++) {
      const x=-69+j*10,y=-57+j*5;
      plant(x,y,6,true);
      for(let k=0;k<15;k++)box(x+q(Math.sin(k)),y+k,2,2,choose([K,'#8cbd47','#488443']))
    }
    lamp(6,-4);
    // Leaf-shaped medallion.
    poly([[34,-54],[30,-61],[35,-68],[49,-70],[45,-57]],JA,K);path([[32,-54],[43,-66]],Y,2);
  }
  if(arms){
    for(const [x,y] of [[-44,-115],[46,-69]]) {
      box(x-2,y-9,5,11,W);gem(x,y-11,4,6,GD,I);gem(x,y-12,2,3,Y)
    }
    shield(40,-63,P);shield(19,-4,P);shield(60,-24,JA);barrel(-3,50);
    blades(46,31);plant(73,11,10);
  }
}

// ---- environment.js, lines 85-186 and 206-230 (verbatim)
function pillar(g,x,y,z,k=1){
 const {rect,line,poly,path,diamond}=ink(g);
 function row(high,width,depth,left,right,top){
  const w=width*k,u=y-high*k,d=depth*k;
  poly([[x-w,u],[x,u+w*.5],[x,u+w*.5+d],[x-w,u+d]],left,'#613f3c');
  poly([[x+w,u],[x,u+w*.5],[x,u+w*.5+d],[x+w,u+d]],right,'#4a3338');
  diamond(x,u,w,w*.5,top,'#754b3d');
  line(x-w+1,u,x,u+w*.5-1,'#ffe3a5')
 }
 row(9,15,8,'#bb8362','#835450','#f6cc93');
 row(14,13,6,'#e0a979','#9f6954','#ffe7a7');
 row(z-7,10,z-20,'#f5cf93','#bd8060','#ffedba');
 for(const i of [-7,-3,4,7])line(x+i*k,y-k*(z-14),x+i*k,y-k*12,i<0?'#d89e72':'#965849',2);
 row(z-4,13,6,'#dfa66a','#a35f49','#ffe295');
 row(z+1,16,6,'#ffdb98','#ad7252','#fff2c5');
}
function flagStyle(id,reverse=false){
 return sprite(84,139,42,131,g=>{
  const {rect,line,dot,diamond,poly,path}=ink(g);
  const [deep,rim,body,lit]=id?['#132c36','#114351','#197073','#2daba0']:['#511e36','#812635','#bb3935','#ea5b3e'];
  if(reverse)g.scale(-1,1);
  pillar(g,0,0,23,.81);
  rect(-3,-108,7,87,'#382031');rect(-2,-105,4,83,'#945029');rect(-2,-106,2,84,'#f8ba56');
  for(const y of [-30,-88,-104,-111]){rect(-5,y,11,5,'#4c2830');rect(-4,y+1,9,3,'#e99431');rect(-4,y+1,4,2,'#ffef92')}
  diamond(0,-118,6,12,'#eb9733','#6c382b');line(0,-129,0,-109,'#ffe893');line(0,-124,-4,-117,'#fff4b2',2);
  let A=[[-3,-102],[-35,-88],[-35,-42],[-19,-38],[-3,-55]];
  poly(A,body,deep);poly([[-24,-91],[-31,-88],[-31,-45],[-24,-43]],rim);line(-9,-97,-9,-56,lit,3);
  path([[-31,-88],[-31,-45],[-19,-42],[-6,-56],[-6,-97]],'#ffd884',2);
  line(-39,-88,4,-107,deep,4);line(-38,-89,3,-107,'#ffc35f',2);
  diamond(-19,-68,8,13,'#f7be4c');diamond(-19,-68,5,10,deep);diamond(-19,-68,3,5,'#ffe18a');
  for(let i=0;i<3;i++)line(-25+i*6,-41-i,-25+i*6,-36-i,'#ffd27d');
 })
}
function fortressTower(red=true){
 return sprite(152,228,76,192,g=>{
  const {rect,line,poly,path,dot,oval,diamond,int,pick}=ink(g);
  const shade='#513d45',hi='#ffe1a0';
  function slab(y,w,h,light,dark,cap){
   for(const side of [-1,1]){
    const x=side*w;
    poly([[0,y],[x,y-w/2],[x,y-w/2+h],[0,y+h]],side===1?dark:light,shade);
    line(2*side,y,2*side,y+h-2,side===1?'#965e47':hi);
   }
   diamond(0,y-w/2,w,w/2,cap,shade);
   line(-w+1,y-w/2,0,y,hi)
  }
  slab(1,55,15,'#ae8064','#724d49','#dea676');
  slab(-6,51,10,'#d69f70','#95584a','#d4a370');
  slab(-103,44,96,'#e2ae79','#ac7258','#f4cf8a');
  for(const side of [-1,1]){
   const tile=(x,d)=>[side*x,d-x/2];
   for(let y=-102;y< -6;y+=8){
    line(...tile(0,y),...tile(44,y),side===-1?'#bf8b68':'#895853');
    for(let x=5+(y%16===-6?7:0);x<44;x+=13){
     line(...tile(x,y),...tile(x,y+8),side===-1?'#be8860':'#84534c');
     if(int(0,3)===1)line(...tile(x-4,y+2),...tile(x-1,y+2),side===-1?'#ffe6ab':'#ce946c')
    }
   }
   for(const x of [3,40]){
    line(...tile(x,-107),...tile(x,-10),shade,6);line(...tile(x,-103),...tile(x,-9),side===-1?'#f4c18a':'#ce9464',5);
    line(...tile(x-1,-103),...tile(x-1,-9),side===-1?'#ffdf99':'#f0b67b')
   }
   for(const x of [14,29]){
    const z=side*x,y=-80-x/2;
    poly([[z-5,y+20],[z-5,y],[z,y-7],[z+5,y],[z+5,y+20]],'#4e3037','#733b35');rect(z-3,y,7,19,'#ff983b');rect(z-2,y+1,3,15,'#ffe687');
    line(z,y-3,z,y+18,shade);line(z-5,y+7,z+5,y+7,shade);line(z-6,y+20,z+6,y+20,'#f1c881',3)
   }
  }
  for(const y of [-94,-42,-10])for(const side of [-1,1]){
     const band=h=>[side*47,y+h-23.5];
     poly([[0,y],band(0),band(6),[0,y+6]],side===-1?'#f4ca8e':'#985c4c',shade);
     line(0,y,...band(0),side===-1?'#ffeab5':'#f3be85');
     line(0,y+6,...band(6),'#613a37');
    }
    for(const side of [-1,1])for(let j=0;j<2;j++){
     const q=(x,h)=>[x*side,h-x/2],v=11+j*21;
     const points=[q(v-3,-19),q(v-3,-31),q(v,-35),q(v+3,-31),q(v+3,-19)];
     poly(points,side===1?'#4d3440':'#654144','#58333b');
     line(...q(v-1,-31),...q(v-1,-20),'#ffc05d',2);line(...q(v,-28),...q(v,-20),'#ffeb91');
     line(...q(v-5,-18),...q(v+5,-18),hi,2)
    }
  for(let i=0;i<5;i++)for(const k of [-1,1])rect(k*(5+i*10)-3,-101-(5+i*10)/2,6,9,'#765043');
  slab(-111,55,10,'#e9ba80','#99665a','#fce3a7');
  const cols=red?['#702337','#aa3f32','#d35c38','#fe8c4c']:['#233c47','#2b5962','#3a8080','#60b4a1'];
  const crest=[0,-178];
  poly([[-61,-138],crest,[0,-107]],cols[2],shade);poly([crest,[61,-138],[0,-107]],cols[1],shade);
  for(let i=1;i<=7;i++){
   const w=Math.round(61*i/7),h=Math.round(71*i/7);
   for(const k of [-1,1]){
    line(0,-178+h,k*w,-178+h-w/2,cols[0],3);line(0,-179+h,k*w,-179+h-w/2,cols[k<0?3:2]);
    for(let x=4;x<w-2;x+=6)line(x*k,-180+h-x*.5,(x-2)*k,-185+h-x*.5,cols[k<0?1:0])
   }
  }
  for(const [x,y] of [[-62,-138],[0,-107],[62,-138]]){
   line(...crest,x,y,shade,4);line(...crest,x,y,'#edaa46',2);line(...crest,x-1,y-1,hi);
   diamond(x,y-2,4,6,'#df8b38','#773533');dot(x-1,y-4,hi)
  }
  diamond(0,-178,6,11,'#f6be51','#6c3d3b');line(0,-187,0,-171,hi,2);
  poly([[-10,-88],[11,-89],[11,-50],[0,-37],[-10,-49]],cols[1],shade);
  path([[-8,-87],[-8,-49],[0,-41],[9,-51],[9,-88]],hi);diamond(0,-66,6,10,'#f0ab43');diamond(0,-66,3,6,'#fff0a6')
 })
}

/** Patch 2.0.6: the fountain's water runs. Frames in one loop, and how long each shows (Avi, 22 Dec 2026: "Normal"). */
export const FOUNTAIN_FRAMES = 12;
export const FOUNTAIN_FRAME_MS = 90;
/** The loop's frame names: the placed `fountain` is its first frame, the one reduced motion keeps. */
export const FOUNTAIN_NAMES = Array.from({ length: FOUNTAIN_FRAMES }, (_, frame) => (frame === 0 ? 'fountain' : `fountain/${frame}`));
/**
 * The camp fountain at a frame of its loop. The stone, the pillars and the finial are the preview's calls in the preview's order;
 * the water is redrawn as a function of the frame, and every motion repeats a whole number of times in the loop. Only opaque
 * pixels inside the basins move, so every frame crops to the same size and anchor.
 */
function pool(frame = 0) {
  const DEEP = '#50bcb8', WATER = '#6dd3c5', FALL = '#7cded6', MINT = '#8bf6d0', PALE = '#cde5d7', FOAM = '#d9f6d1', WHITE = '#efffd7', SPLASH = '#e9fff3';
  const TAU = Math.PI * 2, frac = v => v - Math.floor(v), t = frac(frame / FOUNTAIN_FRAMES);
  return sprite(185, 170, 92, 113, g => {
    const { oval, rect, line, int, dot, diamond } = ink(g);
    // One pixel ring of an ellipse, drawn only where `keep` allows; `gap` breaks it so it reads as a ripple, not a hoop.
    const ring = (x, y, rx, ry, c, gap, keep = () => true) => {
      const n = Math.ceil(TAU * rx * 1.2);
      for (let i = 0; i < n; i += 1) {
        const a = i / n * TAU;
        if (gap(i / n)) continue;
        const px = Math.round(x + Math.cos(a) * rx), py = Math.round(y + Math.sin(a) * ry);
        if (keep(px, py)) dot(px, py, c);
      }
    };
    function basin(y, w) {
      const h = Math.round(w * 0.47);
      for (const [d, c] of [[8, '#6a4243'], [6, '#a16a52'], [3, '#c99262'], [1, '#ffda8e'], [0, '#98604e']]) oval(0, y + d, w, h, c);
      oval(0, y, w - 1, h - 1, '#fbe3b0'); oval(0, y, w - 6, h - 4, '#8b6456'); oval(0, y + 2, w - 8, h - 6, '#486a71');
      oval(-2, y + 3, w - 11, h - 8, DEEP); oval(-3, y + 4, w - 15, h - 10, WATER);
      for (let n = 0; n < 14; n += 1) { const a = n / 7 * Math.PI; line(Math.cos(a) * w, y + Math.sin(a) * h, Math.cos(a) * (w - 6), y + Math.sin(a) * (h - 4), '#946455'); }
    }
    basin(2, 78);
    const inLower = (x, y) => Math.hypot(x + 3, (y - 6) * 2.35) < 60;
    // Where the six streams land: 12 px out from the rim they leave at x = 9 + 15i, y = -19 - 4i.
    const falls = [-1, 1].flatMap(sign => [0, 1, 2].map(i => ({ sign, i, x: sign * (i * 15 + 21), y: -19 - i * 4 + 41 - i * 3 })));
    // Slow rings travel out from every landing spot over the whole pool.
    for (const f of falls) for (const k of [0, 0.5]) {
      const p = frac(t + k + f.i * 0.29 + (f.sign > 0 ? 0.13 : 0));
      const r = 7 + p * 17;
      ring(f.x, f.y + 1, r, r * 0.46, p < 0.4 ? PALE : MINT, u => frac(u * 5 + f.i * 0.2) < 0.2 + p * 0.55, inLower);
    }
    // The preview's glints, each drifting a pixel or two and fading in and out in its own time.
    for (let i = 0; i < 56; i += 1) {
      const a = int(-61, 61), d = int(-22, 22), w = int(1, 8), phase = frac(i * 0.381966);
      if (Math.hypot(a, 2 * d) >= 58) continue;
      const s = Math.sin((t + phase) * TAU);
      if (s < -0.35) continue;
      const width = Math.max(1, Math.round(w * (0.45 + 0.55 * s)));
      rect(a + Math.round(Math.cos((t + phase) * TAU) * 1.4), d, width, 1, s > 0.45 ? FOAM : MINT);
    }
    pillar(g, 0, 4, 38, 1); basin(-37, 39);
    // The upper pool wells up around the pillar and runs to the rim.
    const inUpper = (x, y) => Math.hypot(x + 2, (y + 33) * 2.3) < 23;
    for (const k of [0, 1 / 3, 2 / 3]) {
      const p = frac(t + k), r = 11 + p * 13;
      ring(-1, -34, r, r * 0.45, p < 0.6 ? FOAM : MINT, u => frac(u * 6 + k) < 0.25 + p * 0.4, inUpper);
    }
    pillar(g, 0, -37, 28, 0.9); diamond(0, -75, 10, 18, '#9d5c2c', '#683743'); diamond(-1, -78, 8, 13, '#ffc95a'); diamond(-2, -79, 4, 9, '#fff7b0');
    for (const f of falls) {
      const { sign, i } = f, x0 = i * 15 + 9, y0 = -19 - i * 4, drop = 41 - i * 3;
      const at = u => [sign * (x0 + u * 12), y0 + u * u * drop];
      const own = i * 0.37 + (sign > 0 ? 0.19 : 0);
      // The stream: a body that never breaks, and bright beads that run down it twice in a loop.
      const steps = 46;
      for (let n = 0; n <= steps; n += 1) {
        const u = n / steps, [x, y] = at(u);
        rect(x, y, 3, 3, FALL);
      }
      for (let n = 0; n <= steps; n += 1) {
        const u = n / steps, [x, y] = at(u);
        // The beads are packed closer at the rim and stretch on the way down, as falling water speeds up.
        const bead = frac(Math.pow(u, 0.8) * 2.5 - t * 2 + own), lead = sign > 0 ? 1 : 0;
        if (bead < 0.5) rect(x + lead, y, 2, 1, bead < 0.32 ? WHITE : FOAM);
        else if (bead < 0.74) dot(x + lead + (sign > 0 ? 1 : 0), y, FOAM);
      }
      // Where it lands: a foam patch that breathes, and four drops thrown up in turn.
      const beat = Math.sin((t * 2 + own) * TAU);
      oval(f.x, f.y, 7 + (beat > 0.2 ? 1 : 0), 2, PALE);
      oval(f.x + (beat > 0 ? 1 : -1), f.y, 5 + (beat > 0.2 ? 1 : 0), 2, SPLASH);
      for (let k = 0; k < 4; k += 1) {
        const p = frac(t * 2 + own + k * 0.25), side = k % 2 ? 1 : -1, reach = 5 + (k * 7 + i * 3) % 5;
        const y = f.y - 1 - Math.sin(p * Math.PI) * (5 + (k + i) % 3 * 2);
        if (p < 0.85) dot(f.x + side * (2 + p * reach), y, p < 0.6 ? SPLASH : PALE);
      }
    }
  });
}

// ---- world.js, lines 154-171: the gate sprite, inline in createWorld there, wrapped in a function here. Its canvas is 272 px
// tall, not 248: the preview's canvas cut off the near pillar's foot (hidden there behind the gate tower), and the game draws
// the arch over everything. The origin (128, 216) is unchanged (controller ruling, 21 Dec 2026).
 // Paired gatehouses with a stone bridge across the centre.
function gateSprite(){
 return sprite(256,272,128,216,g=>{
  const {line,poly,path,rect,dot,diamond}=ink(g);
  function edge(t,r){return [Math.round(t),Math.round(-.5*t+r)]}
  for(let j=0;j<12;j++){
   let a=j*Math.PI/12,b=(j+1)*Math.PI/12;
   const V=(t,r,h)=>edge(Math.cos(t)*r,-54-Math.sin(t)*h);
   poly([V(a,72,68),V(b,72,68),V(b,72,51),V(a,72,51)],'#73433d','#522b35');
   poly([V(a,87,82),V(b,87,82),V(b,65,58),V(a,65,58)],j%2?'#f6c37f':'#dc995f','#774438');
   line(...V(a,86,81),...V(b,86,81),'#ffeca9',2)
  }
  for(const s of [-1,1]){
   const x=70*s,y=-x/2;
   pillar(g,x,y+10,75,1.33);
   for(let j=0;j<4;j++)line(...edge(s*65,-52-j*2),...edge(s*87,-52-j*2),'#6a3842')
  }
  diamond(0,-123,17,25,'#704035','#4e2c39');diamond(0,-124,14,22,'#efac45');diamond(0,-124,10,17,'#91312b');diamond(0,-124,6,9,'#ffe399')
 })
}

// ---- camp prop frames (new)
export { drawBuilding, pillar, flagStyle, fortressTower, pool, gateSprite };

/** world.js `building()`: a hall or pavilion sprite, 226 × 230 with its origin at the middle of the footprint. */
const hall = kind => sprite(226, 230, 113, 168, c => drawBuilding(c, kind));
const HALL = { footprint: { w: 3, d: 3 }, anchorAt: [113, 120], occludes: true };
const barracks = () => spriteFrame('hall-barracks', hall('barracks'), { ...HALL, light: { radius: 2, color: 'fire2', at: [1.2, 1.3] } });

/**
 * The Meadow halls, pavilion, towers, gate, fountain and flags as camp prop frames. `anchorAt` is the sprite pixel on the
 * north vertex of the footprint's first tile: the sprite's origin (its ground centre) less the footprint centre's offset.
 * The redrawn gate ships as `gate-tower` and `gate-arch-meadow` beside today's placed `gate-pillar` and `gate-arch`: at
 * today's pillar tiles the tower hides the gate station, so Task 6 chooses the tower tiles and swaps them in (controller
 * ruling, 21 Dec 2026). The arch keeps today's gate-arch flags, and its sprite origin lands on the centre of its middle
 * tile. Lights are tile-local (`at`; the placer's default is the first tile's centre): the forge's hearth and the training
 * hall's window.
 */
export function renderMeadowStructures() {
  return [
    spriteFrame('hall-forge', hall('forge'), { ...HALL, light: { radius: 2, color: 'fire2', at: [0.9, 2.1] } }),
    spriteFrame('hall-armorer', hall('armorer'), HALL),
    spriteFrame('hall-healer', hall('healer'), HALL),
    barracks(),
    spriteFrame('pavilion', hall('tent'), HALL),
    spriteFrame('tower-watch', fortressTower(false), { footprint: { w: 2, d: 2 }, anchorAt: [76, 160], occludes: true }),
    spriteFrame('gate-tower', fortressTower(true), { footprint: { w: 1, d: 1 }, anchorAt: [76, 176], occludes: true, light: { radius: 4, color: 'fire2' } }),
    spriteFrame('gate-arch-meadow', gateSprite(), { footprint: { w: 1, d: 3 }, anchorAt: [160, 184], occludes: true, walkable: true, layer: 'foreground', sortY: 9999 }),
    ...FOUNTAIN_NAMES.map((name, frame) => spriteFrame(name, pool(frame), { footprint: { w: 3, d: 3 }, anchorAt: [92, 65], occludes: true })),
    spriteFrame('flag-teal', flagStyle(1, true), { footprint: { w: 1, d: 1 }, anchorAt: [42, 115], occludes: true }),
    spriteFrame('flag-crimson', flagStyle(0, true), { footprint: { w: 1, d: 1 }, anchorAt: [42, 115], occludes: true }),
  ];
}

/** The training hall's record under the home entrance's name; the placer adds `interact: 'home'` (Task 6). */
export function meadowHomeEntrance() {
  return { ...barracks(), name: 'home-entrance' };
}
