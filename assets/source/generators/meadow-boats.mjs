// Port of the approved 21 Dec 2026 water study, preview/boats.js.
// Keep the docked cargo roll clear of the top edge and give the oars a fourth pose.
import { ink, sprite } from './meadow-kit.mjs';

// Meadow's workboats. Origin at the middle of the waterline, y positive down.
// Each hull is drawn stern to bow, mirrored for the two boats facing left.
/** @param {'fishing' | 'row'} kind */
export function meadowBoat(kind, frame = 0) {
  const paint = g => paintBoat(g, kind, frame);
  return kind === 'fishing' ? sprite(118,110,59,92,paint) : sprite(100,68,50,48,paint);
}

// The third boat is painted straight onto the mooring sprite, under its ropes.
export function paintBoat(g, kind, frame = 0) {
  const sail=kind==='fishing',dock=kind==='moored',row=kind==='row';
  if(!sail)g.scale(-1,1);
  const {poly,path,line,dot,oval,rect,diamond}=ink(g);
  const dark='#412b34',brown='#794035',cedar='#af6037',oak='#d38b47',
        brass='#efae54',gold='#ffdb86',cream='#fff0bd',red='#b63735',sea='#226367';
  const wind=[0,1,0,-1][frame%4];
  const lift=(points,h)=>points.map(([x,y])=>[x,y-h]);
  const rim=sail?[[-48,-30],[-42,-22],[-30,-16],[-10,-9],[11,-4],[29,-2],[41,-5],[49,-15]]:
    dock?[[-43,-35],[-32,-23],[-13,-11],[10,0],[29,5],[40,4],[46,-3]]:
         [[-37,-23],[-30,-15],[-15,-9],[6,-4],[22,-3],[32,-6],[37,-13]];
  const back=sail?[[-48,-30],[-34,-36],[-15,-34],[12,-27],[34,-19],[47,-13],[49,-15]]:
    dock?[[-43,-35],[-29,-42],[-10,-38],[13,-28],[34,-15],[46,-3]]:
         [[-37,-23],[-26,-29],[-9,-27],[12,-21],[30,-15],[37,-13]];
  const keel=sail?[[-39,-15],[-30,-9],[-11,-1],[10,5],[28,9],[39,7],[44,1]]:
    dock?[[-33,-19],[-11,-3],[8,8],[28,15],[38,15],[42,11]]:
         [[-30,-10],[-18,-3],[6,4],[21,6],[28,5],[32,0]];
  function pole(a,b){
   line(...a,...b,dark,3);line(...a,...b,oak);line(a[0],a[1]-1,b[0],b[1]-1,gold)
  }
  function crate(x,y){
   poly([[x-9,y-4],[x,y],[x+8,y-4],[x+8,y-16],[x-9,y-16]],brown,dark);
   poly([[x-8,y-5],[x,y-1],[x,y-11],[x-8,y-15]],cedar);
   line(x-8,y-6,x,y-12,brass);line(x,y-2,x,y-12,brass);
   line(x+1,y-2,x+7,y-14,oak);line(x+7,y-5,x+7,y-14,oak);
   diamond(x,y-16,9,4,oak,dark);
   path([[x-8,y-16],[x,y-13],[x+7,y-16]],gold);line(x-4,y-18,x+4,y-15,brass)
  }
  function bundle(x,y,c,hi){
   // Rolled canvas with a pair of hide straps.
   line(x-7,y-4,x+5,y+1,dark,8);line(x-7,y-5,x+5,y,c,6);
   line(x-8,y-7,x+5,y-2,hi,2);
   for(const i of [-5,2]){
    line(x+i,y-5+i*.4,x+i-1,y+1+i*.4,brown,2);dot(x+i,y-4+i*.4,gold)
   }
   oval(x+6,y,4,4,dark);oval(x+6,y,3,3,hi);oval(x+6,y,2,2,c);dot(x+6,y,cream)
  }
  function angler(x,y){
   g.save();g.translate(x,y);
   // Boots, tunic, turned-up cuffs, sun hat.
   poly([[-5,-3],[3,-5],[9,-2],[7,3],[-4,1]],'#503d48',dark);
   poly([[-5,-1],[-5,-9],[-2,-12],[3,-11],[5,-4],[3,-1]],sea,dark);
   rect(-4,-9,3,6,'#438881');line(-4,-10,2,-10,'#85c3a3');
   rect(-3,-17,8,7,dark);rect(0,-16,5,5,'#c77849');
   rect(3,-15,2,3,'#f8b266');dot(3,-14,dark);dot(5,-13,gold);
   rect(-1,-10,5,2,red);line(-1,-10,2,-10,'#ff8253');
   oval(0,-16,8,2,dark);oval(-1,-17,7,2,brass);
   oval(-1,-19,4,3,brown);oval(-2,-20,3,2,brass);rect(-4,-21,4,1,gold);
   line(-5,-18,2,-18,red);rect(-7,-17,5,1,cream);
   path([[-3,-7],[-1,-4],[5,-5]],dark,4);
   path([[-3,-7],[-1,-4],[5,-5]],'#d99658',2);
   rect(-4,-8,3,3,cream);rect(4,-6,3,2,'#ffbf7a');g.restore()
  }
  function oar(far){
   const x=far?8:3,y=far?-19:-7;
   const end=far?[30+wind*2,-35-wind]:[-21+2*wind,11+wind];
   // Lift the blades clear of the water on the return stroke.
   const a=end[0],b=end[1]-(frame%4===2?3:0);
   line(x,y,a,b,dark,3);line(x,y,a,b,brass);
   const d=far?1:-1;
   poly([[a-d*7,b+d*5],[a-d*4,b+d*1],[a+d*2,b-d*2],[a+d*4,b],[a-d*2,b+d*5]],oak,dark);
   line(a-d*4,b+d*3,a+d,b,gold)
  }
  poly([...rim,...keel.slice().reverse()],brown,dark);
  poly([...rim,...lift(keel,3).reverse()],cedar,dark);
  path(lift(keel,4),oak);
  path(lift(rim,-3),dock?sea:'#9c3330',3);
  path(lift(rim,-5),brass);
  for(const [x,y] of rim.slice(1,-1)){dot(x,y+3,gold);dot(x,y+4,brown)}
  poly([...back,...rim.slice().reverse()],'#663834',dark);
  path(lift(back,1),dark,3);path(lift(back,2),gold);path(lift(back,1),oak);
  path(lift(back,-3),'#965135');
  const seats=sail?[[-37,-29],[-23,-24],[-5,-19],[12,-14],[27,-11]]:
    dock?[[-26,-32],[-10,-23],[5,-16],[19,-9],[30,-4]]:
         [[-25,-21],[-11,-17],[4,-14],[18,-11]];
  for(const [x,y] of seats){
   const r=Math.abs(x)>20?8:11;
   line(x+r,y-r*.6,x-r,y+r*.6,dark,5);line(x+r,y-r*.6,x-r,y+r*.6,oak,3);
   line(x+r,y-r*.6-1,x-r,y+r*.6-1,brass)
  }
  if(sail){
   // Stays, hardwood mast and lateen yard.
   path([[-45,-30],[5,-83],[46,-12]],'#6c4238');
   line(5,-83,46,-12,'#e0b36d');
   rect(3,-87,5,72,dark);rect(4,-85,3,70,cedar);rect(4,-83,1,67,gold);
   diamond(5,-87,3,3,brass,brown);dot(4,-88,cream);
   poly([[3,-85],[-5,-86],[-11,-84+wind],[-23,-85+wind*2],[-13,-80+wind],[-6,-78],[3,-78]],red,'#743037');
   path([[3,-84],[-5,-85],[-11,-83+wind],[-18,-84+wind*2]],'#ff9460');
   diamond(-3,-82,2,2,gold);
   // Curved gores are drawn independently so the leech can breathe.
   const cloth=(u,v)=>{
    const x=27-46*u+(9+38*u)*v+Math.sin(v*Math.PI)*(5+wind*1.5);
    const y=-79+35*u+(57-33*u)*v+5*Math.sin(u*Math.PI)*v;
    return [x,y]
   };
   const wedge=(a,b,c,d,fill,edge)=>{
    const p=[];
    for(let i=0;i<=10;i++)p.push(cloth(a+(b-a)*i/10,c));
    for(let i=1;i<=10;i++)p.push(cloth(b,c+(d-c)*i/10));
    for(let i=9;i>=0;i--)p.push(cloth(a+(b-a)*i/10,d));
    for(let i=9;i>=0;i--)p.push(cloth(a,c+(d-c)*i/10));
    poly(p,fill,edge)
   };
   wedge(0,1,0,1,'#daa563',dark);
   const folds=['#ffe5a6','#fff2c6','#fff0bc','#ffe5a0','#f8ce82'];
   for(let i=0;i<5;i++){
    wedge(.012+i*.195,.012+(i+1)*.195,.02,.94,folds[i],'#e8b972')
   }
   wedge(.02,.977,.76,.89,'#bd4033','#933333');
   wedge(.02,.98,.70,.73,'#da6638');
   wedge(.83,.93,.015,.75,red);
   pole([-22,-42],[30,-83]);
   for(const u of [.07,.45,.84,.96]){
    const [x,y]=cloth(u,0);line(x-2,y-3,x+1,y+1,brown,2);line(x-3,y-3,x,y+1,gold)
   }
   // Fishing line over the stern.
   path([[-23,-29],[-40,-47],[-54,-52+wind]],dark,2);
   path([[-23,-30],[-40,-48],[-54,-53+wind]],brass);
   line(-54,-51+wind,-56,-10,'#fff0bdad');
   rect(-57,-13,3,4,red);rect(-57,-13,3,2,cream);
   angler(-30,-23);
   crate(-11,-11);
   bundle(16,-10,sea,'#65aea0')
  }else if(row){
   oar(true);
   bundle(-22,-22,'#8e3136','#ec6c41');
   angler(-5,-13);
   oval(17,-12,5,5,dark);rect(13,-16,9,8,cedar);
   oval(17,-16,5,2,brass);oval(17,-16,3,1,brown);
   rect(14,-16,3,2,'#abcad1');line(16,-16,19,-20,'#82aeb6',2);
   dot(13,-12,gold)
  }else{
   crate(-22,-26);crate(-5,-16);
   bundle(-16,-39,'#9a3434','#eb7144');
   bundle(12,-14,sea,'#72b4a2');
   pole([-21,-23],[25,-4]);pole([-24,-22],[21,-4]);
   line(18,-7,25,-4,cedar,3);line(18,-8,25,-5,gold);
   oval(30,-4,6,3,brown);oval(30,-5,5,2,brass);oval(30,-5,3,1,brown)
  }
  path(rim,dark,3);path(lift(rim,1),oak,2);path(lift(rim,1),gold);
  for(const [x,y] of rim.slice(1,-1)){
   line(x-1,y-2,x+1,y+1,brown,2);line(x-1,y-2,x,y,brass);dot(x-1,y-2,cream)
  }
  const [x,y]=rim.at(-1);
  line(x-5,y+9,x+1,y-3,dark,4);line(x-5,y+9,x+1,y-3,oak,2);
  diamond(x+1,y-3,3,3,brass,brown);dot(x,y-4,cream);
  if(row)oar(false);
  if(dock){
   // A pair of hide shields identifies the expedition longboat.
   for(const [u,v] of [[-10,-7],[4,-1]]){
    oval(u,v,6,7,dark);oval(u,v-1,5,6,brass);oval(u,v,4,5,red);
    diamond(u,v,2,4,gold,brown);dot(u,v-1,cream)
   }
  }
}
