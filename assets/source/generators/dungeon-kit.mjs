// Shared projection and brushes. Each dungeon chooses its own plan,
// masonry, lights and elevation. A unit here is a game pixel.
import { floor } from './outside-kit.mjs';

export const face = side => (u,h,d=0) => [side*(u+d),u/2-h-d/2];

export function stone({poly,line,diamond},x,y,r,h,[dark,shade,mid,light]) {
  poly([[x-r,y],[x,y+r/2],[x,y+r/2-h],[x-r,y-h]],mid,dark);
  poly([[x+r,y],[x,y+r/2],[x,y+r/2-h],[x+r,y-h]],shade,dark);
  diamond(x,y-h,r,r/2,light,dark);
  line(x-r+1,y-h,x,y+r/2-h,light,2);
}

export function slab(k,[dark,shade,mid,light]) {
  k.rect(-32,-16,64,32,dark);
  k.diamond(0,0,31,15,shade);
  k.diamond(0,0,30,14,mid);
  k.path([[-29,0],[0,-14],[29,0]],light);
  for(let i=0;i<17;i++) k.rect(k.int(-18,16),k.int(-6,6),k.int(1,4),1,k.pick([shade,light,mid]));
}

export function masonry(k,p,w,h,[dark,shade,mid,light],row=12) {
  const {poly,line,pick,int}=k;
  for(let j=0;j<h;j+=row) {
    for(let i=-w-(j/row%2)*row;i<w;i+=2*row) {
      const a=Math.max(-w,i),b=Math.min(w,i+2*row),v=Math.min(h,j+row);
      poly([p(a,j),p(b,j),p(b,v),p(a,v)],pick([shade,mid,mid]),dark);
      line(...p(a+1,v-2),...p(b-1,v-2),light);
      line(...p(a+1,j+1),...p(b-1,j+1),shade);
      const x=int(a+1,b-4);
      line(...p(x,j+4),...p(x+3,j+4),pick([dark,shade,light]));
    }
  }
  poly([p(-w,h),p(-w,h,14),p(w,h,14),p(w,h)],light,dark);
  poly([p(w,h),p(w,h,14),p(w,0,14),p(w,0)],shade,dark);
  line(...p(-w,h-5),...p(w,h-5),dark,3);
  for(let i=-w;i<w;i+=16)line(...p(i,h),...p(i,h,14),mid);
}

// Stamps at the two exposed edges of a raised tile.
export function edges(name,paint) {
  return [-1,1].map(s=>floor(name+'/'+s,k=>{
    const point=(u,h)=>[s*u,16-u/2+h];
    paint(k,point,s);
  }));
}

export function rim(list,name,x,y,raised) {
  if(!raised(x+1,y))list.push({frame:name+'/1',x,y});
  if(!raised(x,y+1))list.push({frame:name+'/-1',x,y});
}

export function glow(k,x,y,r,colour) {
  for(const [size,alpha] of [[1,'16'],[.82,'22'],[.6,'30'],[.39,'44'],[.21,'66']])
    k.oval(x,y,r*size,r*size*.5,colour+alpha);
}

// A wall behind the walkable area can be baked into the ground. Freestanding
// structures on the near side stay separate, with normal actor occlusion.
export function back(list,frame,x,y) {
  list.push({frame,x,y});
}

export function backToFront(a,b) {
  return (a.x+a.y)-(b.x+b.y) || a.x-b.x;
}
