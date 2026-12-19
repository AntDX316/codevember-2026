"use client";

import {useMemo} from "react";
import * as THREE from "three/webgpu";
import {attribute, mix, normalMap, positionWorld, smoothstep, texture, uv, vec2, vec3} from "three/tsl";
import {useDispose} from "@/shared/engine/dispose";
import {aperture,bedding,shelfCaves,shelfFloor} from "@/17-kelp/shelf";
import {underSea} from "@/17-kelp/shade";
import {mineralDetail,type FloorAssets} from "@/17-kelp/floor";

export function CaveWalls({assets}:{assets:FloorAssets}){
  const caves=useMemo(()=>{
    const root=new THREE.Group(), owned:THREE.BufferGeometry[]=[];
    const material=new THREE.MeshStandardNodeMaterial({side:THREE.BackSide,roughness:.93});
    const cover=attribute("rockCover","float");
    material.maskNode=cover.greaterThan(-.42);
    const stoneUV=uv().mul(vec2(8,4));
    const stone=texture(assets.rockDiffuse,stoneUV).rgb;
    const strata=positionWorld.y.mul(4).add(positionWorld.x.mul(.32)).sin().mul(.095).add(.88);
    const micro=mineralDetail(assets,stoneUV.mul(5.7));
    const tone=stone.mul(micro.grain).mul(strata).mul(mix(.92,.32,smoothstep(0,9,cover)));
    material.colorNode=tone;material.normalNode=normalMap(texture(assets.rockNormal,stoneUV).rgb.add(vec3(micro.slope,0)));
    underSea(material,tone,{caustics:false});
    for(const cave of shelfCaves){
      const lod=new THREE.LOD();
      lod.position.set(cave.x,cave.y,cave.z);
      for(const [segments,range] of [[132,0],[84,14],[48,32]]){
        const geo=new THREE.SphereGeometry(1,segments,segments/2);
        geo.scale(cave.rx,cave.ry,cave.rz);
        const p=geo.getAttribute("position"), depth=new Float32Array(p.count);
        for(let i=0;i<p.count;i++){
          const x=p.getX(i),z=p.getZ(i);
          const y=p.getY(i)*aperture(cave.x+x,cave.z+z)+bedding(cave.x+x,cave.z+z)+cave.base-cave.y;
          const cover=shelfFloor(cave.x+x,cave.z+z)-cave.y-y;
          // Fractured bedding protrudes inside the chamber and meets the mouth flush.
          const seam=Math.sin(y*3.1+x*.64+.5*Math.sin(z*1.7));
          const ledge=.14*Math.max(0,1-2.8*Math.abs(seam));
          const exposed=Math.min(1,Math.max(0,cover));
          const scale=1-exposed*(ledge+.04*(1+Math.cos(x*2+z*1.4)))/Math.max(1,Math.hypot(x,y,z));
          p.setXYZ(i,x*scale,y*scale,z*scale);
          depth[i]=shelfFloor(cave.x+x*scale,cave.z+z*scale)-cave.y-y*scale;
        }
        geo.computeVertexNormals();
        geo.setAttribute("rockCover",new THREE.BufferAttribute(depth,1));
        lod.addLevel(new THREE.Mesh(geo,material),range,.12);owned.push(geo);
      }
      root.add(lod);
    }
    return {root,owned:[material,...owned]};
  },[assets]);
  useDispose(...caves.owned);
  return <primitive object={caves.root}/>;
}
