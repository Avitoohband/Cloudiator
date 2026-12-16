// Cutaway layers from the approved house designer. Keep the same projection as the classic rooms.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom, hashSeed } from '../tools/random.mjs';
import { WIDTH, HEIGHT, INK, homeBrush, project, prismAt } from './homes.mjs';

// All motifs are hand stamped on the same 2:1 grid as the game's cot and plinths.
const P = project;
const THEMES = [null,
  {trim:'gold2',bright:'gold1',muted:'gold3',base:'crimson3',mid:'crimson2',hot:'crimson1',deep:'crimson4',textile:'fire1',linen:'canvas1',rim:'wood4'},
  {trim:'water1',bright:'white',muted:'steel3',base:'teal4',mid:'water3',hot:'water2',deep:'shadow',textile:'teal1',linen:'snow1',rim:'outline'},
  {trim:'sand2',bright:'gold1',muted:'sand4',base:'leaf2',mid:'grass4',hot:'grass2',deep:'leaf3',textile:'grass1',linen:'canvas1',rim:'wood4'},
];
const W=5.18;
const west=(a,b,h1,h2)=>[P(0,a,h2),P(0,b,h2),P(0,b,h1),P(0,a,h1)];
const east=(a,b,h1,h2)=>[P(a,0,h2),P(b,0,h2),P(b,0,h1),P(a,0,h1)];
export function houseInterior(id, layer, level) {
  const c=new PixelCanvas(WIDTH,HEIGHT), b=homeBrush(c);
  const {line:L,poly:B,rect:R}=b;
  const {box,slab}=prismAt(b,P);
  const D=(x,y,n)=>c.set(x,y,INK[n]??n);
  const shade=(m,n)=>c.paint(m,INK[n]??n);
  const E=(x,y,a,r,n)=>shade(c.mask().ellipse(x,y,a,r),n);
  const random=createRandom(hashSeed('house-looks/'+id+'/'+layer)),{int:I,pick:pick,chance}=random;
  const T=THEMES[id];
  const frost=id===2, wild=id===3, fire=id===1;
  function mark(x,y,rows,map){
    rows.forEach((s,r)=>[...s].forEach((k,j)=>{if(map[k])D(x+j,y+r,map[k])}));
  }
  function diamond(x,y,r,s,n,edge){B([[x,y-s],[x+r,y],[x,y+s],[x-r,y]],n,edge)}
  function glint(x,y,n='white',q='water1'){
    R(x-1,y,3,1,q);R(x,y-2,1,5,q);D(x,y,n);
  }
  function flame(x,y){
    mark(x-4,y-9,['....a','....aa','..a.ab','..aaba','..abbb.a','.abbcbaa','.abbccba','abccdcba','abbcdcba','.abccba','..abba'],
      frost?{a:'water3',b:'water2',c:'water1',d:'white'}:{a:'fire4',b:'fire3',c:'gold2',d:'fire1'});
  }
  function lamp(x,y){
    R(x-4,y-3,9,3,'outline');R(x-3,y-2,7,2,T.muted);
    R(x-1,y,3,4,'outline');D(x,y+1,T.trim);
    flame(x,y-3);R(x-3,y-2,7,1,T.trim);
  }
  function plant(x,y,d=1){
    for(let i=0;i<d*12;i++){
      let a=x+I(-8,8)*d,b=y+I(-4,4)*d;
      const n=pick(['leaf2','leaf1','grass4','grass3']);
      E(a,b,I(3,6),I(2,5),n);R(a-2,b-2,3,1,pick(['grass2','grass3']));D(a+2,b-1,'grass1');
      if(chance(.17)){R(a-1,b,3,1,'crimson1');D(a,b+1,'crimson2');D(a,b-1,'fire1');D(a,b,'gold2')}
    }
  }
  function vine(x,y,h){
    for(let i=0;i<h;i++){
      const a=x+Math.round(Math.sin(i/3)*1.5),j=i%4<2?-1:1;
      D(a,y+i,'leaf3');D(a+1,y+i,'leaf1');
      if(i%2===0){R(a+j*2-1,y+i,3,2,pick(['leaf1','grass4','grass3']));D(a+j*3,y+i+1,'grass2');}
      if(i%9===5){R(a-1,y+i,3,1,'crimson1');D(a,y+i+1,'crimson2');D(a,y+i,'fire1')}
    }
  }
  function crystal(x,y,r,h){
    B([[x-r,y-1],[x-r,y-h*.6],[x,y-h],[x+r,y-h*.7],[x+r,y-1],[x,y+2]],'water3','teal4');
    B([[x,y+1],[x-r+1,y-h*.6],[x,y-h+1],[x+1,y-h*.6]],'water2');
    B([[x-r,y-h*.6],[x,y-h],[x+r-1,y-h*.7],[x+1,y-h*.47]],'water1');
    L([x-r,y-h*.6],[x,y-h],'white');
    L([x+1,y-h*.47],[x,y-1],'water1');
  }
  function outdoors(){
    if(fire){
      R(0,0,352,192,'crimson4');
      for(let y=0;y<78;y++)R(0,y,352,1,['gold1','sand2','fire3','fire4','crimson1','crimson2','crimson3','crimson4'][Math.min(7,Math.floor(y/9))]);
      for(let i=0;i<85;i++)R(I(0,351),I(0,32),I(2,24),1,pick(['gold2','sand2','fire1']));
      E(48,16,10,10,'fire1');
      for(let i=0;i<352;i++){
        const y=30+Math.round(Math.sin(i/21)*8+Math.cos(i/13)*2)+I(0,1);
        R(i,y,1,65-y,'crimson3');
      }
      for(let i=-1;i<31;i++){
        const x=i*12,y=31+I(0,7);
        R(x,y,10,39,'crimson4');R(x+1,y-2,8,2,'crimson3');R(x+6,y+3,2,3,'fire3');
      }
      R(0,58,352,134,'leather3');
      for(let j=0;j<16;j++)for(let i=0;i<21;i++){
        let x=-14+18*i+9*(j%2),y=58+9*j;
        R(x,y,17,8,pick(['wood3','leather2','wood3','leather2']));R(x,y,13,1,'wood2');
        R(x+I(1,10),y+I(2,6),3,1,'wood2');
      }
      for(const [x,y,h] of [[8,102,63],[32,72,35],[64,54,24],[344,108,76],[306,62,30],[322,78,47]]){
        E(x,y,15,5,'wood4');R(x-2,y-18,5,18,'wood4');
        for(let i=0;i<h-8;i++){
          let r=1+Math.round(8*Math.sin(i/h*2.5)**1.9)+I(-1,1);
          R(x-r,y-h+i,r*2+1,1,'leaf3');R(x-r,y-h+i,r,1,'leaf2');
          if(i%2)D(x-r+1,y-h+i,'grass4');
        }
      }
      for(let i=0;i<10;i++){
        for(let side=0;side<2;side++){let x=I(0,141);plant(side?351-x:x,137+x*.5+I(-4,4),1);}
      }
    } else if(frost){
      R(0,0,352,192,'teal4');
      for(let x=0;x<352;x++){
        let y=14+Math.round(Math.sin(x*.074)*5+Math.sin(x*.04)*10);
        R(x,0,1,69,'shadow');R(x,y,1,60,'teal4');R(x,y+I(1,2),1,4,'teal3');D(x,y+I(4,5),'teal2');
      }
      for(let i=0;i<57;i++)D(I(0,351),I(0,44),'snow2');
      E(303,19,10,10,'snow2');E(308,15,10,10,'shadow');
      for(let x=-20;x<410;x+=18){
        const h=I(18,48);B([[x-36,71],[x,h],[x+37,71]],'steel4');
        B([[x-36,71],[x,h],[x-2,h+10],[x+2,h+18],[x+2,71]],'steel3');
        B([[x-9,h+8],[x,h],[x+7,h+10],[x+1,h+7],[x-1,h+10],[x-2,h+6]],'snow2');
      }
      R(0,66,352,126,'teal4');
      for(let i=0;i<730;i++)R(I(0,351),I(67,191),I(1,13),1,pick(['water3','water3','steel4','teal3']));
      for(const side of [0,1]){
        const f=x=>side?351-x:x;
        for(let x=0;x<167;x++){
          const y=111+Math.floor(x*.5+6*Math.sin(x/11)+I(-1,1));
          R(f(x),y,1,90,'snow3');R(f(x),y,1,2,'snow1');R(f(x),y+3,1,6,'snow2');
        }
        for(let i=0;i<130;i++){let x=I(0,159);let y=I(128+x*.45,205);E(f(x),y,I(1,5),1,pick(['steel3','snow2','snow2']))}
        for(const [x,y] of [[17,136],[65,165],[124,190],[340,121],[283,176],[327,157]]){
          E(x,y,15,5,'steel3');crystal(x,y,5,I(16,31));crystal(x-6,y+2,3,I(9,17));crystal(x+6,y+2,4,I(11,17));glint(x-4,y-16);
        }
        for(let j=0;j<4;j++){
          const x=f(5+j*19),y=I(72,92)-j*8;
          E(x,y,12,4,'shadow');R(x-2,y-12,4,12,'wood4');
          for(let r=13;r>2;r-=3){
            const a=y-32+r*2;
            B([[x-r,a],[x,a-17],[x+r,a],[x,a+4]],'teal4','shadow');
            B([[x-r+1,a-1],[x,a-17],[x+r-1,a-2],[x+1,a-7]],'snow3');
            L([x-r+1,a-1],[x,a-16],'snow2');
          }
        }
      }
    } else {
      R(0,0,352,192,'leaf3');
      for(let i=0;i<85;i++)E(I(0,351),I(34,189),I(10,44),I(5,24),pick(['leaf2','grass4','leaf1']));
      for(let i=0;i<1040;i++)R(I(0,351),I(0,191),I(1,6),1,pick(['grass2','leaf1','leaf3','leaf2']));
      for(let i=0;i<12;i++){
        let x=I(0,351),y=I(20,86);
        E(x,y,12,5,'leaf3');R(x-6,0,13,y,'wood4');R(x-4,0,4,y-2,'wood3');
        L([x-4,y-5],[x-10,y],'wood4',2);
      }
      for (let i=0;i<60;i++)plant(I(0,351),I(0,29),2);
      for(let i=0;i<25;i++){plant(I(0,63),I(47,84),1);plant(I(295,351),I(40,81),1);}
      for(let i=0;i<30;i++){const x=I(0,122),y=136+x*.5+I(-5,5); plant(i%2?351-x:x,y,1);}
      for(const [x,y] of [[21,134],[33,140],[318,141],[309,143],[83,178],[260,179]]){
        E(x,y,7,2,'leaf3');R(x-1,y-8,3,8,'canvas2');R(x,y-6,1,5,'canvas1');E(x,y-8,6,3,'crimson3');E(x,y-9,5,3,'crimson1');D(x-1,y-11,'white');D(x+3,y-9,'canvas1');
      }
      for(let i=0;i<36;i++){let x=I(0,351),y=I(12,160);D(x,y,'gold1');if(i%4===1)glint(x,y,'fire1','grass1')}
    }
    B([[17,112],[176,33],[335,112],[176,193]],T.deep);
    B([[24,115],[176,37],[328,115],[176,191]],'outline');
    if(fire)for(const x of [17,335]){
      E(x,133,13,5,'wood4');R(x-5,116,11,16,'stone4');R(x-3,117,3,14,'sand3');
      R(x-7,130,15,4,'wood4');R(x-6,130,13,2,'sand3');R(x-9,115,19,5,'crimson4');
      flame(x-3,115);flame(x+3,115);flame(x,110);
      R(x-9,115,19,2,'gold2');R(x-6,117,14,1,'gold3');
    }
  }

  function floor(){
    const seam=wild?'wood4':frost?'gray4':'wood3';
    box(0,0,W,W,-3,6,wild?'wood2':frost?'steel3':'sand3',T.rim,'shadow','outline');
    const n=wild?14:9,step=W/n;
    for(let a=0;a<n;a++)for(let i=0;i<(wild?4:n);i++){
      const v=a*step,u=i*(wild?W/4:step),w=wild?W/4:step;
      const tile=wild?(a%2?'wood2':'leather2'):frost?((i+a)%2?'steel3':'steel4'):((i+a)%2?'sand3':'sand2');
      const light=wild?'wood1':frost?'snow3':'sand1';
      B(slab(u,v,w,step,3),tile,seam);
      for(let j=0;j<5;j++){
        const U=u+((w-.15)*I(0,99)/100),V=v+((step-.15)*I(0,99)/100);
        L(P(U,V,3),P(U+I(1,4)*.03,V,3),pick([tile,light,wild?'wood3':frost?'steel4':'sand3']));
      }
      L(P(u+.06,v+.04,3),P(u+w-.08,v+.04,3),light);
    }
    for(const side of [0,1]){
      const J=(x,y,z=3)=>side?P(x,y,z):P(y,x,z);
      for(const edge of [0,W-.3]){
        B([J(edge,0),J(edge,W),J(edge+.3,W),J(edge+.3,0)],T.base,T.deep);
        L(J(edge+.06,0),J(edge+.06,W),T.muted);
        L(J(edge+.24,0),J(edge+.24,W),T.trim);
        for(let t=.20;t<W-.2;t+=.25){
          const [x,y]=J(edge+.15,t);diamond(x,y,2,1,T.trim);
        }
      }
    }
  }
  function windows(){
    for(const center of [2.46,4.12]){
      const a=center-.42,b=center+.42;
      B(west(a,b,12,33),'outline','outline');B(west(a+.07,b-.07,13,32),frost?'teal3':wild?'grass2':'fire3',T.muted);
      let high=wild?'grass1':frost?'water1':'fire1';
      B(west(a+.11,b-.11,20,31),high);
      for(let j=0;j<10;j++)B(west(a+.1+j*.06,a+.18+j*.06,14,17+I(0,7)),frost?'water2':wild?'grass3':'gold2');
      for(const j of [-.2,.2])B(west(center+j-.025,center+j+.025,14,32),T.rim);
      for(const k of [18,26]){const p=west(a,b,k,k+1);L(...p.slice(0,2),T.rim)}
      const mid=(t,h)=>P(0,center+t,h);
      if(frost)B([mid(-.45,32),mid(0,38),mid(.45,32),mid(0,27)],'water1','steel1');
      if(fire){
        B([mid(-.41,32),mid(-.3,36),mid(-.08,37),mid(.25,36),mid(.4,32)],'fire2','wood4');
        B(west(a,b,32,33),T.rim);
      }
      if(wild){
        for(let i=0;i<8;i++){const [x,y]=mid(I(-40,40)/100,12);R(x-2,y-3,5,3,'leaf2');R(x,y-5,1,4,'grass1');R(x-1,y-4,3,2,pick(['crimson1','fire1','gold2']));}
      }
      B(west(a-.08,b+.08,10,12),T.trim,T.rim);
    }
  }
  function walls(){
    for(const [side,face] of [west,east].entries()){
      const brick=frost?['gray4','steel4','steel4']:fire?['leather2','dskin1','wood2']:['wood3','wood3','leather3'];
      B(face(0,W,3,41),T.rim,'outline');
      for(let j=0;j<5;j++)for(let k=0;k<10;k++){
        const a=k*(wild?1.7:.65)-.31*(j%2),u=Math.max(a,0),v=Math.min(a+(wild?1.7:.65),W);
        if(u>=W)break;
        B(face(u+.01,v,4+j*7,10+j*7),pick(brick));
        const edge=face(u+.04,v-.02,j*7+8,j*7+10);
        L(edge[0],edge[1],wild?'wood2':fire?'wood1':'gray3');
      }
      B(face(0,W,3,11),T.deep,'outline');
      B(face(0,W,10,12),T.muted);
      L(...face(0,W,11,12).slice(0,2),T.trim);
      B(face(0,W,37,42),fire?'crimson4':frost?'shadow':'wood4','outline');
      L(...face(0,W,39,40).slice(0,2),T.muted);
      L(...face(0,W,41,42).slice(0,2),T.trim);
      for(const a of [.05,1.51,3.21,4.97]){
        const [x,y]=side?[a,.02]:[.02,a];
        const col=(p,h,height,top,left,right)=>box(x+.08-p/2,y+.08-p/2,p,p,h,height,top,left,right,'outline');
        col(.24,3,6,T.trim,T.muted,T.deep);
        col(.16,9,29,T.muted,fire?'canvas1':frost?'snow3':'wood2',fire?'sand3':frost?'steel4':'wood3');
        col(.26,36,3,T.trim,T.muted,T.base);
        const [sx,sy]=P(x+.08,y+.08,17);
        L([sx-3,sy-17],[sx-3,sy+8],wild?'wood1':T.bright);
        R(sx-5,sy-19,10,1,T.trim);
      }
    }
    windows();
    for (const [x,y] of [[45,87],[132,45],[260,64],[310,84]]){
      if(frost)crystal(x,y,3,13);
      if(fire)lamp(x,y);
      if(wild){vine(x,y-19,11);vine(x-6,y-17,22)}
    }
    if(wild)for(const side of [0,1])for(let j=0;j<29;j++){
      const a=I(6,143),x=176+(side?1:-1)*a,y=Math.round(a*.5);
      let n=pick(['grass3','grass4','leaf2','leaf1']);
      E(x,y,6,3,n);R(x-2,y-2,4,1,'grass2');
      if(chance(.18))vine(x,y,I(3,13));
    }
    if(frost)for(let j=0;j<75;j++){
      const x=I(31,320),y=Math.round(Math.abs(x-176)*.5);
      R(x,y,3,1,'snow1');if(chance(.25))R(x,y,1,I(2,7),'water1');
    }
    if(level===3)for(const x of [36,316]){R(x-2,68,5,7,T.rim);diamond(x,67,3,5,T.trim,T.deep);D(x,65,T.bright)}
  }
  function door(){
    const m=4.03,pr=(a,z)=>P(m+a,0,z);
    const frame=(size,base,peak,n,edge)=>{
      let points=[pr(-size,4),pr(-size,base)];
      for(let k=1;k<12;k++)points.push(pr(-size*Math.cos(Math.PI*k/12),base+(peak-base)*Math.sin(Math.PI*k/12)));
      B([...points,pr(size,base),pr(size,4)],n,edge);
    };
    frame(.61,28,41,T.muted,'outline');
    frame(.55,27,39,T.trim,T.rim);
    frame(.47,26,37,T.deep,'outline');
    frame(.42,26,35,T.base,T.deep);
    for(let i=-2;i<=2;i++){
      B(east(m+.16*i-.068,m+.16*i+.068,6,31-Math.abs(i)),T.mid);
      L(pr(.16*i-.064,10),pr(.16*i-.064,27),T.hot);
    }
    for(const z of [9,24]){
      let q=east(m-.43,m+.43,z,z+2);
      B(q,T.muted,T.rim);
      for(const a of [-.33,.33])D(...pr(a,z+1),T.bright);
    }
    const [x,y]=pr(0,31);
    if(frost){diamond(x,y,6,8,'water2','snow1');glint(x,y)}
    if(fire){E(x,y,5,5,'gold3');E(x,y,4,4,'gold2');E(x-1,y,3,3,'fire1');}
    if(wild){B([[x-2,y+4],[x-5,y+1],[x-3,y-4],[x+4,y-7],[x+4,y-1],[x+1,y+4]],'grass2','gold1');L([x-3,y+4],[x+2,y-3],'leaf2');vine(x+15,y+4,20);}
    for(const a of [-.07,.14]){const [u,v]=pr(a,16);R(u-1,v-2,3,5,T.deep);R(u-1,v-2,3,3,T.trim);D(u-1,v-2,T.bright)}
    box(3.45,.01,1.2,.36,3,2,T.muted,T.base,T.deep);
    L(P(3.46,.35,5),P(4.62,.35,5),T.trim);
  }
  function emblem(x,y){
    if(fire) {
      for(let j=0;j<8;j++){
        const q=Math.PI*j/4;
        L([x+3*Math.cos(q),y+3*Math.sin(q)],[x+6*Math.cos(q),y+6*Math.sin(q)],T.trim);
      }
      E(x+.5,y+.5,3,3,'gold2');E(x+.5,y+.5,1.7,1.7,'fire1');
    }else if(frost){
      diamond(x,y,5,7,'teal4','snow1');diamond(x,y,2,4,'water1');D(x,y,'white');
    }else{
      mark(x-5,y-5,['.......aaa','....aaabbb','...aabbccb','..aabccbbb','.aabccbbba','.abccbbba','abccbbba','accbbbba','acbbbaa','caaa'],
        {a:T.trim,b:'grass2',c:'grass1'});
    }
  }
  function banner(){
    for(const m of [.8,2.38]){
      const q=(x,z)=>P(m+x,.03,z);
      const sheet=(w,b,h,n)=>{
        let bottom=fire?[q(w,b),q(.16,b+2),q(0,b-4),q(-.16,b+2),q(-w,b)]:frost?[q(w,b+3),q(0,b-4),q(-w,b+3)]:[q(w,b),q(w/2,b-3),q(0,b),q(-w/2,b-3),q(-w,b)];
        B([q(-w,h),q(w,h),...bottom],n);
      };
      sheet(.44,12,37,'outline');sheet(.40,13,36,T.trim);sheet(.355,14,36,T.base);sheet(.27,15,36,T.mid);
      for(const a of [-.23,.21])L(q(a,35),q(a,17),T.base);
      L(q(-.48,37),q(.48,37),T.rim,2);L(q(-.48,37),q(.48,37),T.trim);
      for(const a of [-.49,.49]){const [x,y]=q(a,37);E(x,y,2,2,T.trim);D(x,y-1,T.bright);}
      emblem(...q(0,25));
    }
  }

  function rug(){
    const u=3.04,v=2.97;
    const p=(a,b)=>P(u+a,v+b,4);
    const mat=(r,n,edge)=>{
      if(fire)B(slab(u-r,v-r,r*2,r*2,4),n,edge);
      if(frost)B([p(-r,-.4*r),p(-.4*r,-r),p(.4*r,-r),p(r,-.4*r),p(r,.4*r),p(.4*r,r),p(-.4*r,r),p(-r,.4*r)],n,edge);
      if(wild){const [x,y]=p(0,0);E(x,y,r*48,r*24,n)}
    };
    const r=frost?1.53:1.21;
    if(fire)for(let i=0;i<15;i++)for(let j of [-1,1]){const a=i*.158-1.1;L(p(a,j*r),p(a,j*(r+.13)),T.trim)}
    mat(r,T.deep,T.rim);mat(r-.05,T.trim);mat(r-.11,T.base);mat(r-.22,T.muted);mat(r-.26,T.mid);
    const [x,y]=p(0,0);
    for(let i=0;i<32;i++){
      const a=i*Math.PI/16;
      const t=(r-.16)/(fire?Math.abs(Math.sin(a))+Math.abs(Math.cos(a)):1);
      if(fire)diamond(x+t*56*Math.cos(a),y+t*28*Math.sin(a),1,1,T.bright);
      if(frost)diamond(x+t*39*Math.cos(a),y+t*19.5*Math.sin(a),2,1,T.bright);
      if(wild)diamond(x+t*48*Math.cos(a),y+t*24*Math.sin(a),2,1,T.bright);
    }
    if (fire) {
      for(let i=0;i<16;i++){
        const a=i*Math.PI/8, r=i%2?25:34;
        B([-.16,0,.16].map((b,j)=>[x+Math.cos(a+b)*(j===1?r:12),y+Math.sin(a+b)*(j===1?r:12)/2]),i%2?T.hot:T.trim);
      }
      E(x,y,15,8,T.base);E(x,y,12,6,T.trim);E(x,y,9,4,T.bright);
    } else if (frost) {
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4;
        const pt=(d,r)=>[x+Math.cos(a+d)*r,y+Math.sin(a+d)*r/2];
        B([pt(0,3),pt(-.26,12),pt(0,i%2?23:34),pt(.26,12)],'water2',T.trim);
        L(pt(0,5),pt(0,20),T.bright);
      }
      diamond(x,y,7,4,T.deep,T.bright);
    } else {
      for(let i=0;i<12;i++){
        const a=i*Math.PI/6;
        const pt=(d,r)=>[x+Math.cos(a+d)*r,y+Math.sin(a+d)*r/2];
        B([pt(0,6),pt(-.23,22),pt(0,35),pt(.24,22)],i%2?T.hot:T.base);
        L(pt(0,7),pt(0,31),T.textile);
      }
      E(x,y,13,7,T.deep);E(x,y,9,4,T.trim);E(x,y,6,3,T.mid);
    }
  }
  function furniture(){
    // A chimney with a projecting mantle and a warm or cold flame.
    const m=frost?'steel3':wild?'stone3':'stone2';
    const n=frost?'steel4':wild?'stone4':'stone3';
    const t=frost?'snow2':wild?'stone2':'stone1';
    const q=frost?'shadow':'stone5';
    const h=level===1?26:34;
    box(.25,.46,1.02,.97,3,4,n,q,q,'outline');
    box(.27,.58,.94,.79,7,h-7,t,n,q,'outline');
    for(let j=9;j<h;j+=6){
      L(P(.28,1.37,j),P(1.21,1.37,j),'stone5');
      const a=j%12===3 ? .95 : .48;
      L(P(a,1.37,j),P(a,1.37,j+5),m);
      L(P(1.21,1.37,j),P(1.21,.58,j),'outline');
    }
    const [fx,fy]=P(1.21,.99,10);
    const mouth=(x,y)=>[fx+x,fy+y];
    B([mouth(-10,6),mouth(-10,-7),mouth(-6,-15),mouth(4,-18),mouth(9,-18),mouth(9,-3)],T.muted,'outline');
    B([mouth(-8,4),mouth(-8,-6),mouth(-4,-14),mouth(4,-16),mouth(7,-15),mouth(7,-3)],T.deep,'outline');
    flame(fx-4,fy+2);flame(fx+4,fy-3);flame(fx,fy-4);
    L(mouth(-9,4),mouth(8,-4),'wood4',2);L(mouth(-7,3),mouth(6,-3),frost?'water1':'fire3');
    for(const j of [2,5,8,11,14])R(fx-8+j,fy+1-Math.round(j/2),1,4,'outline');
    box(.22,.52,1.09,.93,h-3,3,t,T.muted,n,'outline');
    L(P(.22,1.45,h),P(1.3,1.45,h),T.trim);
    box(.37,.62,.58,.35,h,7,t,m,n,'outline');
    B(slab(.44,.68,.44,.22,h+7),q,'outline');
    if(fire)for(const i of [0,1,2]){
      const [sx,sy]=P(.44+i*.17,.68,h+7);
      D(sx,sy,'fire3');
    }
    for(let i=0;i<3;i++){
      const [x,y]=P(.59+i*.21,1.15,h);
      if(frost)crystal(x,y,3,8+i%2*6);
      if(fire){R(x-1,y-6+i,3,6-i,'sand2');R(x-1,y-6+i,1,5-i,'canvas1');R(x,y-9+i,1,3,'fire3');D(x,y-8+i,'fire1')}
      if(wild&&i===1){plant(x,y,1);vine(x,y,10)}
    }
    // Preserve the height and exact feet-to-pillow axis of the original cot.
    B(slab(.35,1.5,1.22,2.53,3),'shadow');
    const frame=(u,v,w,d,a,b)=>box(u,v,w,d,a,b,T.trim,T.base,T.deep,T.rim);
    frame(.35,1.51,1.09,2.35,7,6);
    frame(.35,1.5,1.09,.12,13,15);
    box(.39,1.55,1.01,2.26,13,5,T.linen,'canvas2',m,T.rim);
    box(.50,1.69,.77,.44,18,3,T.linen,frost?'snow2':'cream','straw',T.rim);
    box(.37,2.18,1.06,1.60,16,4,T.mid,T.base,T.deep,T.rim);
    for(const a of [.42,.52,1.30,1.39])L(P(a,2.18,20),P(a,3.78,20),T.base);
    for(const v of [2.21,2.33,3.53,3.66])L(P(.37,v,20),P(1.43,v,20),T.trim);
    emblem(...P(.91,2.96,20));
    for(const [u,v] of [[.35,1.51],[1.34,1.51],[.35,3.75],[1.34,3.75]]){
      let h=v>2?18:29;
      frame(u,v,.11,.11,3,h);
      let [x,y]=P(u+.05,v+.05,h+4);
      if(frost)crystal(x,y,2,6);else{E(x,y,3,3,T.muted);E(x-1,y-1,2,2,T.trim);D(x-1,y-2,T.bright)}
    }
    if(wild)for(let i=0;i<9;i++){const [x,y]=P(.35+i*.12,1.51,28);R(x-1,y-2,4,4,'grass4');D(x,y-1,'grass2');if(i%2)R(x,y-2,2,2,'crimson1')}
    frame(.43,4.06,.82,.63,3,10);
    box(.43,4.06,.82,.63,10,3,T.mid,T.base,T.deep,T.rim);
    for(const a of [.56,1.12]){
      L(P(a,4.06,13),P(a,4.69,13),T.trim,2);L(P(a,4.69,13),P(a,4.69,4),T.muted,2);
    }
    const [x,y]=P(.82,4.69,9);
    R(x-2,y-2,5,5,T.trim);D(x,y,'outline');
  }
  if(layer==='style'){outdoors();floor();walls()}
  if(layer==='door')door();
  if(layer==='banner')banner();
  if(layer==='rug')rug();
  if(layer==='furniture')furniture();
  return c;
}
