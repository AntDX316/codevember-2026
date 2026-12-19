import * as THREE from "three/webgpu";
import { MeshBVH } from "three-mesh-bvh";
import type { FloorAssets, Stone } from "./floor";
import { floorAt } from "./kelp";

export const fullStone = (s:Stone) => s.size > .55 && Math.hypot(s.x-.5,s.z-3)<9;

export function stoneTransform(s:Stone){
  return new THREE.Matrix4().compose(new THREE.Vector3(s.x,s.y-s.size*.18,s.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),s.turn),
    new THREE.Vector3(s.size*1.3,s.size,s.size*1.2));
}

// The opening rocks have fixed LODs. Cast only against the triangles actually
// drawn under each holdfast and keep the uppermost surface, including overlaps.
const cache=new WeakMap<THREE.BufferGeometry,MeshBVH>();
export function openingSurface(assets:FloorAssets,stones:Stone[],terrain=floorAt,full=fullStone){
  type Rock={tree:MeshBVH;inverse:THREE.Matrix4;world:THREE.Matrix4;normal:THREE.Matrix3};
  const cells=new Map<number,Rock[]>();
  for(const s of stones){
    const scan=assets.rocks[s.kind];
    const geometry=full(s)?scan.geometry:scan.light;
    let tree=cache.get(geometry);
    if(!tree){
      const geo=new THREE.BufferGeometry();
      geo.setAttribute("position",geometry.getAttribute("position"));
      geo.setIndex(geometry.index!.clone());
      tree=new MeshBVH(geo);
      cache.set(geometry,tree);
    }
    const world=stoneTransform(s);
    const rock={tree,world,inverse:world.clone().invert(),normal:new THREE.Matrix3().getNormalMatrix(world)};
    const box=tree.geometry.boundingBox!.clone().applyMatrix4(world);
    for(let i=Math.floor(box.min.x);i<=box.max.x;i++)for(let j=Math.floor(box.min.z);j<=box.max.z;j++){
      const id=i*256+j, list=cells.get(id);
      if(list)list.push(rock);else cells.set(id,[rock]);
    }
  }
  const ray=new THREE.Ray(), down=new THREE.Vector3(0,-1,0);
  return (x:number,z:number)=>{
    let y=terrain(x,z);
    const normal=new THREE.Vector3(terrain(x-.04,z)-terrain(x+.04,z),.08,
      terrain(x,z-.04)-terrain(x,z+.04)).normalize();
    const candidates=cells.get(Math.floor(x)*256+Math.floor(z));
    if(candidates)for(const rock of candidates){
      ray.origin.set(x,8,z).applyMatrix4(rock.inverse);
      ray.direction.copy(down);
      const hit=rock.tree.raycastFirst(ray,THREE.FrontSide);
      if(!hit?.face)continue;
      const height=hit.point.applyMatrix4(rock.world).y;
      if(height>y){
        y=height;
        normal.copy(hit.face.normal).applyNormalMatrix(rock.normal);
      }
    }
    return {y,normal};
  };
}
