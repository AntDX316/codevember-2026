import * as THREE from "three/webgpu";
import { attribute, cameraProjectionMatrix, cameraViewMatrix, exp, modelWorldMatrix, positionGeometry, positionWorld, texture3D, uniform, varying, vec3, vec4 } from "three/tsl";
import { labCenter, labGround, shelfCos, shelfSin } from "@/17-kelp/shelf";

// A 20 cm irradiance grid in station coordinates. Each light touches just
// its own neighbourhood at assembly time. All bays share one filtered lookup.
export function stationLighting(){
  const width=120,height=40,depth=120;
  const pixels=new Uint8Array(width*height*depth*4);
  const field=new THREE.Data3DTexture(pixels,width,height,depth);
  field.minFilter=field.magFilter=THREE.LinearFilter;
  field.needsUpdate=true;
  const power=uniform(0);
  const local=positionWorld.sub(vec3(labCenter.x,labGround,labCenter.z));
  const coord=vec3(local.x.mul(shelfCos).add(local.z.mul(shelfSin)),
    local.y,local.z.mul(shelfCos).sub(local.x.mul(shelfSin)))
    .add(vec3(12,1,14)).div(vec3(24,8,24));
  const sample=texture3D(field,coord,0);
  const spill=sample.rgb.mul(power.mul(1.05).add(.86));
  const contact=sample.a.mul(-.66).add(1);
  const centres:number[]=[], tints:number[]=[];
  function deposit(x:number,y:number,z:number,radius:number,color:THREE.Color|null,intensity:number){
    const cx=(x+12)*5-.5,cy=(y+1)*5-.5,cz=(z+14)*5-.5,r=radius*5;
    for(let k=Math.max(0,Math.ceil(cz-r));k<=Math.min(depth-1,cz+r);k++){
      for(let j=Math.max(0,Math.ceil(cy-r));j<=Math.min(height-1,cy+r);j++){
        const yz=(k-cz)**2+(j-cy)**2;
        for(let i=Math.max(0,Math.ceil(cx-r));i<=Math.min(width-1,cx+r);i++){
          const d2=(yz+(i-cx)**2)/(r*r);
          if(d2>=1)continue;
          const f=255*intensity*(1-d2)**2/(1+6*d2);
          const b=4*((k*height+j)*width+i);
          if(!color){pixels[b+3]=Math.max(pixels[b+3],Math.min(255,f));continue;}
          pixels[b]=Math.min(255,pixels[b]+Math.round(color.r*f));
          pixels[b+1]=Math.min(255,pixels[b+1]+Math.round(color.g*f));
          pixels[b+2]=Math.min(255,pixels[b+2]+Math.round(color.b*f));
        }
      }
    }
  }
  function fixture(x:number,y:number,z:number,radius:number,tone:string,intensity:number,halo=0){
    const color=new THREE.Color(tone);
    deposit(x,y,z,radius,color,intensity);
    if(halo){
      centres.push(x,y,z,halo);
      tints.push(color.r,color.g,color.b);
    }
  }
  function shadow(x:number,y:number,z:number,radius:number){
    deposit(x,y,z,radius,null,1);
  }

  // Depth-tested scattering around individual bulbs. The quads face the
  // camera and move slightly toward it to clear their recessed housings.
  function halos(){
    const quad=new THREE.PlaneGeometry(1,1);
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position",quad.attributes.position);
    geometry.setIndex(quad.index);
    geometry.setAttribute("bulb",new THREE.InstancedBufferAttribute(new Float32Array(centres),4));
    geometry.setAttribute("tint",new THREE.InstancedBufferAttribute(new Float32Array(tints),3));
    geometry.instanceCount=centres.length/4;
    const material=new THREE.MeshBasicNodeMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending});
    const bulb=attribute("bulb","vec4");
    const centre=cameraViewMatrix.mul(modelWorldMatrix).mul(vec4(bulb.xyz,1));
    const plane=positionGeometry.xy;
    const offset=vec4(plane.mul(bulb.w),bulb.w.mul(.13),0);
    material.vertexNode=cameraProjectionMatrix.mul(centre.add(offset));
    const radial=varying(plane);
    const r2=radial.dot(radial);
    const attenuation=exp(varying(centre.z).mul(.069).min(0));
    const veil=exp(r2.mul(-23)).mul(.24).add(exp(r2.mul(-155)).mul(.46));
    material.outputNode=vec4(varying(attribute("tint","vec3")).mul(veil).mul(attenuation).mul(power.mul(.84).add(.74)),1);
    const mesh=new THREE.Mesh(geometry,material);
    mesh.frustumCulled=false;
    mesh.renderOrder=3;
    return mesh;
  }
  return {field,power,spill,contact,fixture,shadow,halos};
}
