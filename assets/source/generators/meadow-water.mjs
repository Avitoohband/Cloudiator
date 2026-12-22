// The approved 21 Dec 2026 study (preview/water.js, boats.js and crossing.js, landing B).
// One stamp per game pixel. All coordinates in the scene use worldToScreen(x,y)
// directly, including over the sea beyond the camp's 46 x 46 walk grid.
import { ink, sprite } from './meadow-kit.mjs';
import { meadowBoat, paintBoat } from './meadow-boats.mjs';
import { toPropCanvas } from '../tools/pixel-context.mjs';
import { PALETTE } from '../tools/palette.mjs';

const p = {
  flat: '#338e9e', foam: '#a6efe1',
  tip: '#f5ffe3', sky: '#baf4ea', lit: '#fffbd2',
};
const breaks = [3,5,9,15,23,32,43,54];
const swells = ['#2c8094', '#308799', '#328b9c', p.flat, '#36919f', '#3a96a3', '#41a0aa'];
const shallows = ['#266e83', '#509fa6', '#71d4c5', '#59bfba', '#46adb1', '#3ca0a8', '#3897a4', '#3592a1'];

// Only water uses the extra intermediate tones. Adding these to the default snap
// palette would move pixels on unrelated sheets including older camp paintings.
const existing = new Set(Object.values(PALETTE).map(c => c.toLowerCase()));
const reflection = ['#336e82', '#387d8b', '#45878f', '#61979a', '#75a8a0'];
const inks = [...Object.values(p), ...reflection, ...swells, ...shallows, '#216b82', '#2f8192', '#58b5b6', '#8bdfd3',
  '#204456', '#56a5ac', '#befbe3', '#fb8d3d', '#ec7243', '#fff4c1', '#226367', '#85c3a3'];
export const WATER_INKS = Object.fromEntries(inks.filter(c => !existing.has(c)).map(c => ['water-' + c.slice(1), c]));
const palette = { ...PALETTE, ...WATER_INKS };
const tau = Math.PI * 2;
const sequence = (count, draw) => Array.from({ length: count }, (_, i) => draw(i));
function frame(name, { ctx, ax, ay }) {
  return { name, canvas: toPropCanvas(ctx, palette), anchorX: ax, anchorY: ay };
}

// A small sample of seaTile's stepped, horizontal facets. Project the two
// 32,16 lattice vectors into periodic u,v. Keep the outer samples at WATER_BG
// so even neighbours at different phases meet the plain sea exactly. The
// outermost transparent pixels let that same colour through at the four tips.
function wave(i) {
  return sprite(64, 32, 32, 0, g => {
    g.translate(-32,0);
    const { rect, dot } = ink(g);
    const phase = tau * i / 8;
    for (let y = 1; y < 31; y++) for (let x = 1; x < 63; x++) {
      const d = Math.abs(2*x - 63) + 2*Math.abs(2*y - 31);
      if (d >= 64) continue;
      const u = tau * ((x >> 1) + 2*(y >> 1)) / 32;
      const v = tau * (2*(y >> 1) - (x >> 1)) / 32;
      const facet = .84*Math.sin(u + 2*v + phase) + .59*Math.cos(3*u + 2*v - phase)
        + .38*Math.sin(4*u + 6*v + phase) + .28*Math.sin(7*u + 9*v);
      dot(x, y, swells[3 + Math.round(facet * Math.min(1, Math.max(0, (60-d)/10)))]);
    }
    const f = .5 - .5*Math.cos(phase), w = 3 + f*6;
    const x = Math.round(31 + 3*Math.sin(phase)), y = Math.round(14 - 1.3*Math.cos(phase));
    const rim = swells[4 + Math.round(f*2)];
    rect(x-w-3,y+3,2*w+3,1,swells[1]);
    rect(x-w+2,y+2,w*1.6,1,swells[2]);
    rect(x-w,y,w*.65,1,rim);
    rect(x-w*.45,y-1,w*.9,1,rim);
    rect(x+w*.4,y,w*.67,1,rim);
    if (f > .45) rect(x-w*.3,y-1,1+4*f,1,f > .86 ? '#58b5b6' : swells[6]);
    rect(22+3*Math.cos(phase),19,4+2*Math.sin(phase),1,swells[5]);
    rect(36,9,4+3*Math.cos(phase),1,swells[4]);
  });
}

// The short star from spritesFor(). The quiet time between sparkles is left
// to the player of the sequence, so every frame on the sheet has content.
function shine(i) {
  return sprite(24, 14, 12, 7, g => {
    const { rect, cross } = ink(g);
    const s = [1,2,3,4,2,1][i], c = i===0 || i===5 ? p.foam : p.lit;
    rect(-s*2,0,4*s+1,1,c);
    rect(s+2,3,s,1,p.sky);
    if (s > 1) cross(0,0,c,s);
    if (s > 2) rect(-1,-1,3,3,c);
    if (i >= 4) rect(-s-3,-2,s+1,1,p.foam);
  });
}

// Scalloped bands and broken white caps from seaBed, baked into overlapping
// two-tile washes. The 64px period repeats along either diagonal. Use wider
// radii at the four corners and a 50px vertical return at both cliff ends.
function fringe(g, i, length, at, seed, scale = 1) {
  const { int, rand, rect, oval } = ink(g, seed);
  const phase = tau*i/4;
  for (let k = 0; k < length; k++) {
    const t = k*tau/64;
    const depth = scale*(.93 + .085*Math.sin(t+phase) + .045*Math.sin(3*t-phase) + rand()*.035);
    for (let j = breaks.length-1; j >= 0; j--) {
      const [a,b] = at(k,-3), [x,y] = at(k,breaks[j]*depth);
      rect(Math.min(x,a), Math.min(y,b), Math.abs(x-a)+1, Math.abs(y-b)+1, shallows[j]);
    }
  }
  for (let k = 0; k < length; k++) {
    const t = k*tau/64;
    const d = 6.5 + Math.sin(t+phase)*1.8 + Math.sin(3*t-phase)*1.3 + rand()*1.8;
    const [x,y] = at(k,d);
    oval(x,y,1,1.5+rand()*1.5,p.foam);
    if (rand()<.33) rect(...at(k,d+int(0,4)),int(2,7),int(1,2),p.tip);
    if (rand()<.24) rect(...at(k,d+int(5,11)),int(1,5),1,p.foam);
    if (rand()<.36) rect(...at(k,d-int(1,4)),int(1,4),1,'#509fa6');
    if (rand()<.39) rect(...at(k,rand()**1.7*39+10),int(2,9),1,rand()<.55?'#58b5b6':'#8bdfd3');
  }
}

function coast(edge, i) {
  const front = edge.startsWith('s'), right = edge.endsWith('e');
  const sign = right ? 1 : -1, dir = front ? 1 : -1;
  // The back edge meets the grass at z=0. The front edge meets the
  // exposed stones at z=50, 2px below the anchor's z=48.
  return sprite(82, 100, 38, front ? 20 : 70, g => {
    fringe(g,i,68,(k,d) => {
      const x = k-34;
      return [x, (front ? 2 : 8) + dir*(d-sign*x/2)];
    },front ? 904 : 63);
  });
}

function corner(edge, i) {
  if (edge === 'w' || edge === 'e') {
    const east = edge === 'e';
    return sprite(68, 132, 34, 41, g => {
      // Turn both strips round the cliff end. The lower corner also
      // has to clear the dark rocks at the foot of the basalt.
      const sign = east ? 1 : -1;
      const { int, rand, rect } = ink(g,211);
      const phase = tau*i/4;
      for (let y=-38;y<=88;y++) {
        const dy = Math.max(-y,y-50,0);
        const reach = Math.sqrt(1-(dy/39)**2);
        const swell = Math.sin(.19*y+phase)*1.2 + rand();
        for (let x=-4;x<reach*(53+swell);x++) {
          const r = Math.hypot(Math.max(x,0),dy*1.5) - swell;
          const c = shallows.find((_,j) => r < 1 + breaks[j]);
          if (c) rect(sign*(x-28),y,1,1,c);
        }
        if (dy>6) continue;
        const x = sign*(Math.round(8+swell)-28);
        rect(x-2,y,5,1,p.foam);
        if (rand()<.32) rect(x+sign*int(2,5),y,4,1,p.tip);
        if (rand()<.5) rect(x+sign*int(6,20),y,int(2,6),1,'#8bdfd3');
      }
    });
  }
  const north = edge === 'n';
  return sprite(40, 76, 17, north ? 54 : 9, g => {
    fringe(g,i,26,(k,d) => [k-13,north ? 8-d+Math.abs(k-13)/2 : 2+d-Math.abs(k-13)/2], 873);
  });
}

// A shallow, skewed shadow and the study's broken highlights, at the same
// waterline as each hull. Keep the clear water between the strokes.
function wake(g, radius, tilt, y, phase) {
  const { rect } = ink(g);
  for (let x=-radius-4;x<=radius+4;x++) {
    const z = y+tilt*x;
    const d = Math.sqrt(1-(x/(radius+4))**2);
    rect(x,z+3-9*d,1,18*d,'#2f8192');
    rect(x,z+2-6*d,1,12*d,'#216b82');
  }
  for (let i=0;i<18;i++) {
    const v = (phase/tau+.836*i)%1;
    const x = Math.sin(12.7*i)*radius - 3*v;
    const z = y+tilt*x + 2 + (i%2 ? 1 : -1)*(4+v*10);
    rect(x,z,3+i%7,1,v>.6 ? '#58b5b6' : i%3 ? p.foam : p.tip);
  }
}

function afloat(kind,i) {
  const sail = kind==='fishing', hull = meadowBoat(kind,i);
  return sprite(sail ? 124 : 100,sail ? 136 : 84,sail ? 62 : 50,hull.ay,g => {
    const { dot } = ink(g);
    // Reflect a few interrupted scanlines of the actual hull, mast and sail.
    const height = sail ? 36 : 26;
    for (let y=0;y<height;y+=2) {
      const x0 = Math.round(3*Math.sin(y*2.6+i));
      const row = hull.ay-Math.round(y*1.53);
      for (let x=0;x<hull.w;x++) {
        const k = 4*(row*hull.w+x);
        const a = hull.ctx.rgba;
        if (a[k+3] && Math.sin(x*.57+y*13+i) > y/height-.6) {
          dot(x-hull.ax+x0,y+7,reflection[Math.floor(a[k]/52)]);
        }
      }
    }
    wake(g,sail ? 47 : 34,sail ? .23 : -.22,0,tau*i/4);

    // Paint the hull last, over the wake.
    paintBoat(g,kind,i);
  });
}

// Ripples around a pair of piles or the longboat's keel. The placements are
// outboard of the dock. These stamps sit behind the wood, like the shore bands.
function landingWake(edge,i) {
  const keel = edge === 'keel';
  const w = keel ? 112 : 82, h = keel ? 88 : 68;
  return sprite(w,h,w/2,keel ? 51 : 34,g => {
    const { rect, oval, int, rand } = ink(g,1310);
    const phase = tau*i/4;
    if (keel) {
      wake(g,45,-.45,-19,phase);
      for (let j=0;j<42;j++) {
        const x = int(-40,40);
        const y = -.45*x + int(-7,8) + 2*Math.sin(phase+j);
        rect(x,y,int(3,12),1,j%3 ? '#2f8192' : reflection[j%5]);
      }
    } else {
      // Turn the shore wash in round the two open ends of the jetty.
      for (let x=-39;x<=39;x++) {
        const d = Math.sqrt(1-(x/40)**2);
        const y = -9-.5*x;
        rect(x,y-3*d,1,30*d,shallows[6]);
        rect(x,y-3*d,1,20*d,shallows[5]);
        rect(x,y-3*d,1,14*d,shallows[4]);
        if (rand()<.7) rect(x,y+4*d+Math.sin(x*.3+phase),1,2,p.foam);
      }
      oval(-6,-5,25,14,'#2f8192');
      for (const [x,y] of [[-14,-9],[2,-2]]) {
        oval(x,y,14,5,'#216b82');
        for (let k=0;k<10;k++) {
          const a=k*Math.PI/9;
          rect(x-2+14*Math.cos(a),y+5*Math.sin(a)+rand()*2+Math.cos(phase+k),int(2,6),1,k%3?p.foam:p.tip);
        }
        rect(x-6,y+9+Math.sin(phase),10,1,'#8bdfd3');
        for (let k=0;k<5;k++) rect(x+int(-7,3),y+8+k*3,7,1,'#2f8192');
      }
    }
  });
}

// Bake jump(), including both splashes, into a fixed waterline registration.
// The fish follows the parabola inside its frame. Never move the sprite's origin.
function fishArt(g,i) {
  const {poly,line,dot}=ink(g),a=Math.atan((i-3.5)*.54),bend=Math.sin(i*2.3)*2;
  const p=(x,y)=>[x*Math.cos(a)-y*Math.sin(a),y*Math.cos(a)+x*Math.sin(a)];
  const shape=(pts,c,s)=>poly(pts.map(t=>p(...t)),c,s);
  const dark='#204456';
  shape([[-7,-1],[-15,-6+bend],[-13,bend],[-15,5+bend],[-7,2]],'#ec7243',dark);
  shape([[-5,0],[-5,-8],[4,-4],[8,0]],'#e98644',dark);
  shape([[-10,0],[-4,-4],[2,-5],[7,-4],[12,0],[8,4],[1,5],[-5,3]],'#56a5ac',dark);
  shape([[-8,1],[0,0],[9,-1],[11,0],[6,3],[0,4]],'#fff4c1');
  line(...p(-5,-2),...p(4,-3),'#befbe3',2);
  shape([[-2,2],[-4,6],[1,3]],'#fb8d3d',dark);
  dot(...p(7,-2),dark);dot(...p(7,-1),dark);dot(...p(6,-2),'#ffffff');
}

function fish(i) {
  return sprite(152, 68, 76, 50, g => {
    const { oval, rect, line } = ink(g);
    function splash(x,age) {
      if (age >= 1) return;
      for (const r of [6+34*age,2+18*age]) {
        for (const side of [-1,1]) for (let j=0;j<9;j++) {
          const angle = t => [x+r*Math.cos(t*.337),side*r*.31*Math.sin(t*.337)];
          if ((j+Math.floor(age*7)+side)%5===0) continue;
          line(...angle(j),...angle(j+.95),age>.65 ? '#58b5b6' : side>0 ? p.tip : p.foam);
          if (j%3===0) {
            const [u,v]=angle(j);
            rect(u-2,v+2,6,1,'#2f8192');
          }
        }
      }
      for (let j=0;j<13;j++) {
        const f=age*(1.38+.14*(j%5));
        if (f>1) continue;
        const dx=(j%2?1:-1)*(6+j*2.2)*f, dy=-4*f*(1-f)*(6+(j*17)%16);
        rect(x+dx,dy,1+j%3,2+j%2,p.tip);
        if (f<.28) line(x+dx,dy,x+dx*.6,dy*.55,p.foam,2);
      }
    }
    splash(-34,.05+i*.14);
    if (i>=6) {
      splash(34,i===6 ? .16 : .49);
      return;
    }
    const f=(i+.18)/5.36;
    const x=Math.round(-34+68*f), y=Math.round(-128*f*(1-f));
    oval(x,3,12,3,'#216b82');
    rect(x-5,4,10,1,'#58b5b6');
    if (i===1 || i===2) for (let j=1;j<=4;j++) rect(x-9-j*4,y+6+j*3,2,2,p.tip);
    g.translate(x,y);
    fishArt(g,Math.round(f*7));
  });
}

const edges = {
  nw: coast, ne: coast, se: coast, sw: coast,
  n: corner, e: corner, s: corner, w: corner,
  pile: landingWake, keel: landingWake,
};

export function waterFrames() {
  // Tallest first for the atlas packer's shelves.
  return [
    ...sequence(8,i => frame('wave-'+i,wave(i))),
    ...sequence(6,i => frame('shine-'+i,shine(i))),
    ...Object.entries(edges).flatMap(([edge,draw]) =>
      sequence(4,i => frame('foam-'+edge+'-'+i,draw(edge,i)))),
    frame('sailboat',afloat('fishing',0)),
    ...sequence(4,i => frame('rowboat-'+i,afloat('row',i))),
    ...sequence(8,i => frame('fish-'+i,fish(i))),
  ].sort((a,b) => b.canvas.height-a.canvas.height);
}

// Closed drifts about the study's two fishing grounds. The tiny loops let a
// skipper row or tack without ever having to sail across the island.
function drift(frame, seconds, x, y, rx, ry) {
  const loop = sequence(16, j => {
    const t=tau*j/16, a=(x+rx*Math.sin(t))/64, b=(y+ry*Math.cos(t))/32;
    return [a+b,b-a].map(n => Math.round(n*1024)/1024);
  });
  return { frame, loop: [...loop,loop[0]], seconds };
}

export function waterScene({ width, height }) {
  const foam = [];
  const place = (edge,x,y) => foam.push({ edge,x,y });
  place('n',-.25,-.25);
  place('s',width+1.5,height+1.5);
  place('w',-.4375,height+.4375);
  place('e',width+.4375,-.4375);
  for (let t=1;t<width;t+=2) {
    place('ne',t-.25,-.25);
    place('sw',t+1.5,height+1.5);
  }
  for (let t=1;t<height;t+=2) {
    place('nw',-.25,t-.25);
    if (t<20 || t>26) place('se',width+1.5,t+1.5);
  }
  // Overlap the two stretches of wash as they turn in beneath the posts.
  place('se',width+1.5,21.75);
  place('se',width+1.5,27.25);
  place('pile',48,22.5);
  place('pile',48,26.25);
  place('pile',48,26.875);
  place('keel',49.375,25.375);
  return {
    foam,
    boats: [drift('sailboat',34,-1090,319,23,6),drift('rowboat',42,795,230,29,6)],
    fish: [
      [-4,24],[-6,10],[-9,18],[-4,36],
      [10,-5],[26,-8],[31,-4],[36,-6],
      [51,10],[54,18],[51,32],[50,39],
      [10,51],[20,54],[28,51],[37,52],
    ],
  };
}
