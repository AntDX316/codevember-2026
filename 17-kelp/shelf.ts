import { floorAt } from "./kelp";

export const shelfHeading = 23 * Math.PI / 180;
export const shelfSin = Math.sin(shelfHeading), shelfCos = Math.cos(shelfHeading);
export const shelfStart = { x: -.10, z: 7.29 };
export const terraces = [[0, 2.3, 2.4], [2, 6, 23], [5.5, 10, 8.6]] as const;
export const lipWaves = [[.18,.9],[.07,2.8],[.72,.32]] as const;

export function shelfPoint(along: number, across: number) {
  return { x: shelfStart.x + along*shelfSin + across*shelfCos, z: shelfStart.z - along*shelfCos + across*shelfSin };
}
export function shelfLip(across: number) {
  return 30 + lipWaves.reduce((sum,[frequency,height])=>sum+Math.sin(across*frequency)*height,0);
}
export function distancePastLip(x: number,z: number) {
  const dx=x-shelfStart.x, dz=z-shelfStart.z;
  return dx*shelfSin-dz*shelfCos-shelfLip(dx*shelfCos+dz*shelfSin);
}
export function shelfFloor(x: number,z: number) {
  const distance=distancePastLip(x,z);
  let height=floorAt(x,z);
  for(const [start,end,drop] of terraces){
    const t=Math.max(0,Math.min(1,(distance-start)/(end-start)));
    height-=drop*t*t*(3-2*t);
  }
  return height;
}
const shelfDrop=terraces.reduce((total,terrace)=>total+terrace[2],0);
export function descentFraction(x:number,y:number,z:number){
  const past=distancePastLip(x,z);
  if(past<0)return 0;
  const rimHeight=floorAt(x-past*shelfSin,z+past*shelfCos);
  return Math.max(0,Math.min(1,(rimHeight-y)/shelfDrop));
}
export const labCenter=shelfPoint(52,0);
export const labGround=shelfFloor(labCenter.x,labCenter.z);

// Fold the rock beds across the entire wall. The same vertical deformation
// drives the cut, the lining, and the navigable cross section.
export function bedding(x:number,z:number){
  const u=x*shelfCos+z*shelfSin;
  return .55*Math.sin(u*1.12)+.24*Math.sin(x*2.73+z*.54)+.13*Math.sin(z*4.1-x*3.23);
}
export function aperture(x:number,z:number){
  return .74+.20*Math.sin(x*1.37+z*.82)+.11*Math.sin(z*2.6-x*1.7);
}

// Chambers intersect the escarpment halfway up their mouths. These same volumes
// cut the rendered seabed, line the interiors, and bound the diver's movement.
export const shelfCaves = [
  {across:-14,offset:3.7,rx:4.8,ry:3.1,rz:4.3},
  {across:3,offset:4.45,rx:5.2,ry:3.4,rz:5.8},
  {across:22,offset:5.8,rx:3.9,ry:2.6,rz:5.4},
].map(({across,offset,...radii})=>{
  const {x,z}=shelfPoint(shelfLip(across)+offset,across);
  return {x,z,across,y:shelfFloor(x,z),base:shelfFloor(x,z)-bedding(x,z),...radii};
});

export function insideCave(x:number,y:number,z:number,padding=0){
  return shelfCaves.some(c=>((x-c.x)/(c.rx+padding))**2+((y-c.base-bedding(x,z))/(c.ry*aperture(x,z)+padding))**2+((z-c.z)/(c.rz+padding))**2<1);
}

export function swimHeight(x:number,y:number,z:number,surface:number){
  const floor=shelfFloor(x,z)+.4;
  for(const c of shelfCaves){
    const slice=1-((x-c.x)/(c.rx-.22))**2-((z-c.z)/(c.rz-.22))**2;
    if(slice<=0)continue;
    const middle=c.base+bedding(x,z);
    const half=Math.sqrt(slice)*(c.ry*aperture(x,z)-.22), ceiling=middle+half;
    if(floor<=ceiling || y<=ceiling+.20){
      return Math.max(Math.min(floor,middle-half),Math.min(y,floor<=ceiling?surface:ceiling));
    }
  }
  return Math.max(floor,Math.min(surface,y));
}
