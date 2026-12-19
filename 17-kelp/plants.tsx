"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { abs, attribute, cameraPosition, color, cos, cross, float, max, mix, mx_noise_float, normalize, positionGeometry, positionWorld, sin, smoothstep, texture, vec2, transformNormalToView, uniform, varying, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { useDispose } from "../shared/engine/dispose";
import { lehmer } from "../shared/engine/random";
import { NODES, type Forest } from "./kelp";
import { underSea } from "./shade";
import { SURFACE, sea } from "./water";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL's node types do not model every operator. */

// Merged from position and normal only, whatever else each part carries.
function merge(parts: THREE.BufferGeometry[]) {
  const bare = parts.map((p) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", p.getAttribute("position"));
    if (!p.getAttribute("normal")) p.computeVertexNormals();
    g.setAttribute("normal", p.getAttribute("normal"));
    if (p.getIndex()) g.setIndex(p.getIndex());
    return g.getIndex() ? g.toNonIndexed() : g;
  });
  return mergeGeometries(bare);
}

// The kelp as drawn: stipes as smooth tubes through the simulated points, a ruffled, corrugated blade on a float at
// every node, and a tangle of holdfast at each root. Four draws for the near plants and four for the far.

// The plants close in front of the start are drawn in fine detail, the ones out in the haze, never come near, coarsely:
// two sets of the same pieces, sharing the materials.
export function Kelp({ forest, blade, stipe, fine, active, dive=false }: { dive?:boolean; forest: Forest; blade: string; stipe: string; fine: number; active: boolean }) {
  const sets = useMemo(() => [build(forest, fine, true), build(forest, fine, false, dive)], [forest, fine, dive]);
  const colours = useMemo(() => ({ blade: uniform(new THREE.Color()), stipe: uniform(new THREE.Color()) }), []);
  colours.blade.value.set(blade);
  colours.stipe.value.set(stipe);
  const looks = useMemo(() => materials(colours,dive), [colours,dive]);
  const extras=useMemo(()=>dive?sets.map(set=>macroLeaves(set.leaf,fine<=.6)):[],[dive,sets,fine]);
  const meshes = useMemo(() => sets.map((built) => meshesOf(built, looks)), [sets, looks]);
  useDispose(...extras.map(e=>e.geometry),looks.macro,looks.epidermis,...sets.flatMap((b) => [b.tube, b.leaf, b.float, b.roots]), looks.stipe, looks.blade, looks.float, looks.root);

  // Every instanced piece's per-frame data is filled from the forest here, once a frame.
  useFrame(({camera}) => {
    if (!active) return;
    for (let i=0;i<sets.length;i++){
      const built=sets[i];
      fill(forest,built);
      extras[i]?.split(camera.position,built.sites.length);
    }
  });

  return (
    <>
      {extras.map((m,i)=><mesh key={`macro-${i}`} geometry={m.geometry} material={looks.macro} frustumCulled={false} dispose={null}/>)}
      {meshes.flatMap((m, i) => [m.stipes, m.blades, m.floats, m.roots].map((o, j) => <primitive key={i * 4 + j} object={o} />))}
    </>
  );
}

type Built = ReturnType<typeof build>;

// The first four plants stand in front of the start (see kelp.ts).
const NEAR = 4;

function build(forest: Forest, fine: number, near: boolean, dive=false) {
  const random = lehmer(near ? 9173 : 9174);
  const stipes = forest.stipes.flatMap((s, i) => ((s.plant < NEAR) === near ? [i] : []));
  const segments = stipes.length * (NODES - 1);
  // The stipe: a tube of rings along each length between nodes, x the way along and y the way round.
  const rings = near ? (fine > 0.8 ? 7 : 4) : dive ? 4 : 2;
  const sides = near ? (fine > 0.8 ? 9 : 6) : dive ? 6 : 4;
  const tubePoints: number[] = [];
  const tubeIndex: number[] = [];
  for (let r = 0; r <= rings; r++) for (let s = 0; s <= sides; s++) tubePoints.push(r / rings, (s / sides) * Math.PI * 2, 0);
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < sides; s++) {
      const a = r * (sides + 1) + s;
      const b = a + sides + 1;
      tubeIndex.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const tube = new THREE.InstancedBufferGeometry();
  tube.setAttribute("position", new THREE.Float32BufferAttribute(tubePoints, 3));
  tube.setIndex(tubeIndex);
  // Rewritten whole every frame and sent once: left at the usual usage, as three's WebGPU backend sends an attribute
  // marked dynamic again for every pass it is drawn in, whether or not it has changed since.
  const ends = ["aP0", "aP1", "aP2", "aP3"].map((name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(segments * 4), 4);
    tube.setAttribute(name, a);
    return a;
  });
  tube.instanceCount = segments;

  // Blades: one or two at each node above the first few, each a strip x along and y across.
  const perNode = near && fine > 0.8 ? 2 : 1;
  const sites: { stipe: number; node: number; length: number; width: number; phase: number; cx: number; cz: number }[] = [];
  stipes.forEach((i) => {
    const s = forest.stipes[i];
    for (let k = 2; k < NODES; k++)
      for (let j = 0; j < perNode; j++) {
        // Young stipes carry small blades near their growing tip.
        const tip = k / (NODES - 1);
        const size = s.length < 6 ? 0.55 + 0.45 * (1 - tip) : 1;
        // Round the stipe from node to node, by the golden angle.
        const turn = k * 2.39996 + j * Math.PI + (random() - 0.5) * 0.8;
        sites.push({
          stipe: i,
          node: k,
          length: (0.45 + random() * 0.45) * size,
          width: (0.045 + random() * 0.035) * size,
          phase: random() * 100,
          cx: Math.cos(turn),
          cz: Math.sin(turn)
        });
      }
  });
  const along = near ? (fine > 0.8 ? 16 : fine > 0.6 ? 11 : 8) : dive ? 12 : 6;
  const across = near ? (fine > 0.8 ? 8 : 5) : dive ? 5 : 3;
  const leafPoints: number[] = [];
  const leafIndex: number[] = [];
  for (let a = 0; a <= along; a++) for (let c = 0; c <= across; c++) leafPoints.push(a / along, (c / across) * 2 - 1, 0);
  for (let a = 0; a < along; a++)
    for (let c = 0; c < across; c++) {
      const i = a * (across + 1) + c;
      const j = i + across + 1;
      leafIndex.push(i, j, i + 1, i + 1, j, j + 1);
    }
  const leaf = new THREE.InstancedBufferGeometry();
  leaf.setAttribute("position", new THREE.Float32BufferAttribute(leafPoints, 3));
  leaf.setIndex(leafIndex);
  // Rewritten whole every frame and sent once: left at the usual usage, as three's WebGPU backend sends an attribute
  // marked dynamic again for every pass it is drawn in, whether or not it has changed since.
  const make = (name: string, geometry: THREE.InstancedBufferGeometry) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(sites.length * 4), 4);
    geometry.setAttribute(name, a);
    return a;
  };
  const base = make("aBase", leaf);
  const axis = make("aAxis", leaf);
  const stream = make("aFlow", leaf);
  const out = make("aOut", leaf);
  leaf.instanceCount = sites.length;
  // The floats share the blades' placing.
  const sphere = near ? new THREE.SphereGeometry(1, 7, 5) : new THREE.SphereGeometry(1, 5, 4);
  const float_ = new THREE.InstancedBufferGeometry();
  float_.setAttribute("position", sphere.getAttribute("position"));
  float_.setAttribute("normal", sphere.getAttribute("normal"));
  float_.setIndex(sphere.getIndex());
  for (const [name, a] of [
    ["aBase", base],
    ["aAxis", axis],
    ["aOut", out]
  ] as const)
    float_.setAttribute(name, a);
  float_.instanceCount = sites.length;
  sphere.dispose();
  for (let i = 0; i < sites.length; i++) {
    base.array[i * 4 + 3] = sites[i].length;
    axis.array[i * 4 + 3] = sites[i].phase;
    stream.array[i * 4 + 3] = sites[i].width;
  }

  // Holdfasts, as giant kelp's grow: a cone of root-like haptera climbing the stipes' bases, each one thick where it leaves
  // the bundle and tapering as it arches out and down into the sand, forking twice on the way, so the plant stands on a
  // tangled mound rather than a few sticks. Finely made on the near plants, coarsely on the far.
  const pieces: THREE.BufferGeometry[] = [];
  const ring = near && fine > 0.8 ? 7 : near ? 5 : 4;
  const lengthwise = near && fine > 0.8 ? 12 : near ? 8 : 5;
  const grow = (from: THREE.Vector3, a: number, reach: number, rise: number, r0: number, r1: number, depth: number, plantY: number) => {
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const end = from.clone().addScaledVector(out, reach);
    end.y = plantY - 0.02 - random() * 0.02;
    // A low bulge on the way out and down, hugging the mound rather than standing off it.
    const mid = from.clone().lerp(end, 0.45);
    mid.y += rise;
    const curve = new THREE.CatmullRomCurve3([from, mid, end]);
    pieces.push(taperedTube(curve, Math.max(3, Math.round(lengthwise * (depth === 0 ? 1 : 0.6))), r0, r1, depth === 0 ? ring : Math.max(4, ring - 2)));
    if (depth >= 2) return;
    // Forks partway along, thinner, splaying further out.
    const forks = depth === 0 ? 2 : 1 + Math.floor(random() * 2);
    for (let f = 0; f < forks; f++) {
      const t = 0.4 + random() * 0.3;
      const at = curve.getPoint(t);
      const r = r0 + (r1 - r0) * t;
      grow(at, a + (random() - 0.5) * 1.3, reach * (0.4 + random() * 0.3), rise * 0.4, r * 0.75, Math.max(0.0012, r * 0.25), depth + 1, plantY);
    }
  };
  for (const plant of forest.plants.filter((_, i) => (i < NEAR) === near)) {
    const count = Math.round((near ? 70 + random() * 20 : 20) * plant.size);
    for (let r = 0; r < count; r++) {
      const a = random() * Math.PI * 2;
      // Higher up the bundle, the haptera start closer in and reach further, so the whole makes a cone.
      const up = Math.pow(random(), 1.6);
      const from = new THREE.Vector3(plant.x + Math.cos(a) * (0.05 - up * 0.03), plant.y + 0.01 + up * 0.15 * plant.size, plant.z + Math.sin(a) * (0.05 - up * 0.03));
      const reach = (0.1 + random() * 0.12 + up * 0.12) * plant.size;
      grow(from, a + (random() - 0.5) * 0.4, reach, 0.01 + random() * 0.025, (0.006 + random() * 0.005) * plant.size, 0.0018, 0, plant.y);
    }
  }
  const roots = merge(pieces);
  pieces.forEach((p) => p.dispose());

  return { stipes, tube, ends, leaf, float: float_, base, axis, stream, out, sites, roots };
}

// The float mesh shares the full blade buffers. Partition those buffers in
// place so every float survives and no blade is drawn twice. The normal
// pass reads the prefix, the detailed pass gets a bounded copy of the tail.
export function macroLeaves(leaf:THREE.InstancedBufferGeometry, light:boolean) {
  const geometry=new THREE.InstancedBufferGeometry();
  const along=light?32:72, across=light?10:20, capacity=light?16:32;
  const points=[], indices=[];
  for(let i=0;i<=along;i++)for(let j=0;j<=across;j++){
    points.push(i/along,j*2/across-1,0);
    const a=i*(across+1)+j;
    if(i && j)indices.push(a-across-2,a-1,a-across-1,a-across-1,a-1,a);
  }
  // Small colonies of fringe algae. Each ribbon starts on a real grid
  // vertex and travels through exactly the same deformation as its host.
  const rand=lehmer(113438);
  for(const side of [-1,1]){
    for(let row=Math.ceil(along*.22);row<along-1;row++){
      if(rand()<.58)continue;
      const root=row*(across+1)+(side>0?across:0);
      const u=row/along;
      const height=.085+.14*rand();
      const width=.00075+.0009*rand();
      const k=points.length/3;
      points.push(u+width,side,0, u+width*.4,side,height*.52,
        u+width*1.2,side,height*.52, u+width*2.2,side,height);
      indices.push(root,k,k+1,k,k+2,k+1,k+1,k+2,k+3);
    }
  }
  geometry.setIndex(indices);
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
  geometry.instanceCount=0;
  const channels=["aBase","aAxis","aFlow","aOut"].map(name=>{
    const dst=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4);
    geometry.setAttribute(name,dst);
    return {src:leaf.getAttribute(name).array as Float32Array,dst};
  });
  const base=channels[0].src;
  const scores=new Float32Array(base.length/4), nearest:number[]=[];
  // The streamed field repacks its visible prefix when the camera moves.
  // Blade phases stay attached to their source stipes across those changes.
  const phases=channels[1].src;
  const retained=new Set<number>();
  const selected=new Uint8Array(scores.length);
  function split(eye:THREE.Vector3,count:number){
    nearest.length=0;
    for(let i=0;i<count;i++){
      const k=i*4;
      const range=(light?1.35:2.05)+base[k+3]*.72+(retained.has(phases[k+3]) ? .3 : 0);
      const d2=(eye.x-base[k])**2+(eye.y-base[k+1])**2+(eye.z-base[k+2])**2;
      scores[i]=d2/(range*range);
      if(scores[i]<1)nearest.push(i);
    }
    if(nearest.length>capacity){
      nearest.sort((a,b)=>scores[a]-scores[b]);
      nearest.length=capacity;
    }
    retained.clear();
    selected.fill(0,0,count);
    for(const i of nearest){
      selected[i]=1;
      retained.add(phases[4*i+3]);
    }
    let end=count;
    for(let i=count-1;i>=0;i--){
      if(!selected[i])continue;
      const tail=--end;
      for(const {src,dst} of channels)for(let j=0;j<4;j++){
        const v=src[4*i+j];
        dst.array[4*(count-1-tail)+j]=v;
        src[4*i+j]=src[4*tail+j];
        src[4*tail+j]=v;
      }
    }
    leaf.instanceCount=end;
    geometry.instanceCount=count-end;
    if(count>end)for(const {dst} of channels)dst.needsUpdate=true;
  }
  return {geometry,split};
}

// Blade-space striations and shallow puckers. The mip chain filters the
// smallest ridges at grazing angles and keeps them attached during sway.
function epidermis(){
  const w=1024,h=128, texels=new Uint8Array(w*h*4);
  const random=lehmer(6584);
  for(let x=0;x<w;x++){
    const wave=Math.sin(x*.042)*.86+Math.sin(x*.095)*.28;
    for(let y=0;y<h;y++){
      const offset=4*(x+y*w);
      const t=y-h*.5;
      const fibre=t*(1.9-.00025*x)+wave;
      const pits=Math.sin(fibre*.31)*Math.sin(x*.39+wave+t*.24);
      const grain=random()-.5;
      texels[offset]=128+60*Math.sin(fibre)+46*pits+32*grain;
      texels[offset+1]=128+77*pits+50*grain;
      texels[offset+2]=128+42*Math.cos(fibre)+39*pits+40*grain;
      texels[offset+3]=128;
    }
  }
  // Irregular elongated blisters run in rows on both sides of the midrib.
  // Bake their slopes into the existing texture, with a darker recessed rim.
  const add=(at:number,d:number)=>{texels[at]=Math.max(0,Math.min(255,texels[at]+d));};
  for(const side of [-1,1])for(let row=0;row<6;row++){
    for(let cx=random()*18;cx<w;cx+=11+random()*18){
      if(random()<.14)continue;
      const cy=h*.5+side*(7+row*9+Math.sin(cx*.035+row)*2+random()*3);
      const rx=4+random()*7, ry=2+random()*3;
      for(let y=Math.max(0,Math.floor(cy-ry));y<=Math.min(h-1,cy+ry);y++){
        for(let x=Math.max(0,Math.floor(cx-rx));x<=Math.min(w-1,cx+rx);x++){
          const a=(x-cx)/rx, b=(y-cy)/ry, d=a*a+b*b;
          if(d>=1)continue;
          const at=4*(x+y*w), slope=(1-d)*(1-1.7*d);
          add(at,240*b*slope);
          add(at+1,195*a*slope);
          add(at+2,42*(1-d)*(1-3*d));
        }
      }
    }
  }
  // Flecks grow in small colonies. Store the pale rims and dark centres in
  // alpha so the existing normal sample carries weathering as well.
  for(let cluster=0;cluster<74;cluster++){
    const cx=random()*w, cy=random()*h;
    for(let spot=0;spot<12;spot++){
      const x0=cx+(random()-.5)*38, y0=cy+(random()-.5)*20;
      const r=.9+random()**3*4.6;
      for(let y=Math.max(0,Math.ceil(y0-r));y<=Math.min(h-1,y0+r);y++){
        for(let x=Math.max(0,Math.ceil(x0-r));x<=Math.min(w-1,x0+r);x++){
          const d=((x-x0)**2+(y-y0)**2)/(r*r);
          if(d>=1)continue;
          const at=4*(x+y*w)+3;
          texels[at]=Math.max(0,Math.min(255,texels[at]+(1-d)*(d*375-112)));
        }
      }
    }
  }
  // Weathering follows the outer margins, from pinprick-sized pits to
  // branching beads of pale growth. Both relief and colour mip together.
  for(const side of [-1,1])for(let patch=0;patch<28;patch++){
    let x=random()*w, y=h*.5+side*(.26+random()*.2)*h;
    const turn=random()*Math.PI*2;
    for(let step=0;step<22;step++){
      const r=.6+random()*1.72;
      for(let j=Math.ceil(y-r);j<=y+r;j++)for(let i=Math.ceil(x-r);i<=x+r;i++){
        if(i<0 || i>=w || j<0 || j>=h)continue;
        const dx=(i-x)/r,dy=(j-y)/r;
        const dome=1-dx*dx-dy*dy;
        if(dome<=0)continue;
        const at=4*(i+j*w);
        add(at,dy*dome*220);
        add(at+1,dx*dome*220);
        add(at+3,dome*133);
      }
      x+=1.8+random()*2;
      y+=Math.sin(turn+step*.25)*1.6+random()-.5;
    }
  }
  const map=new THREE.DataTexture(texels,w,h);
  map.wrapS=map.wrapT=THREE.MirroredRepeatWrapping;
  map.generateMipmaps=true;
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.anisotropy=4;
  map.needsUpdate=true;
  return map;
}

export function materials(colours: { blade: any; stipe: any }, dive=false) {
  const map=dive?epidermis():undefined;
  // The stipe, along a Catmull-Rom curve through the four points round each length, round in section.
  const stipeAt = () => {
    const [P0, P1, P2, P3] = ["aP0", "aP1", "aP2", "aP3"].map((n) => attribute(n, "vec4") as any);
    const t = positionGeometry.x as any;
    const a = P1.xyz.mul(2) as any;
    const b = P2.xyz.sub(P0.xyz) as any;
    const c = P0.xyz.mul(2).sub(P1.xyz.mul(5)).add(P2.xyz.mul(4)).sub(P3.xyz) as any;
    const d = P1.xyz.mul(3).sub(P0.xyz).sub(P2.xyz.mul(3)).add(P3.xyz) as any;
    const centre = a.add(b.mul(t)).add(c.mul(t.mul(t))).add(d.mul(t.mul(t).mul(t))).mul(0.5) as any;
    const T = normalize(b.add(c.mul(t.mul(2))).add(d.mul(t.mul(t).mul(3))).add(vec3(0, 1e-5, 0))) as any;
    const ref = abs(T.y).greaterThan(0.95).select(vec3(1, 0, 0), vec3(0, 1, 0)) as any;
    const side = normalize(cross(T, ref)) as any;
    const bi = cross(side, T) as any;
    const n = side.mul(cos(positionGeometry.y)).add(bi.mul(sin(positionGeometry.y))) as any;
    const radius = mix(P1.w, P2.w, t) as any;
    return { position: centre.add(n.mul(radius)), normal: n };
  };
  const stipeMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0 });
  // Each shape is built once and its position and normal read from the same nodes, so the vertex shader works it out once.
  const stipe = stipeAt();
  stipeMaterial.positionNode = stipe.position;
  const stipeNormal = varying(stipe.normal) as any;
  stipeMaterial.normalNode = transformNormalToView(stipeNormal) as any;
  let stipeColour = colours.stipe as any;
  if(map){
    // Long fibres curve with each segment. Fade at joins and around the
    // tube seam so the end rings always agree as their frames rotate.
    const st = varying(positionGeometry.xy) as any;
    const envelope = sin(st.x.mul(Math.PI)).mul(sin(st.y.mul(.5)));
    const proximity = smoothstep(.35,2.5,positionWorld.sub(cameraPosition).length()).oneMinus();
    const skin = texture(map,vec2(st.x,st.y.div(2*Math.PI))).sub(.5);
    const fine = envelope.mul(proximity);
    stipeColour=stipeColour.mul(skin.b.mul(.68).add(skin.a.mul(.82)).mul(fine).add(1));
    stipeMaterial.roughnessNode=skin.g.mul(fine).mul(.4).add(.57);
  }
  stipeMaterial.colorNode = stipeColour;
  underSea(stipeMaterial, stipeColour, { normal: stipeNormal, through: stipeColour.mul(0.3) });

  // A blade: a long tapering strip from its float, curving out from the stipe then streaming the way the water goes past
  // it, fluttering, twisted a little, its edges ruffled and its face pocked in rows, as giant kelp's are.
  const bladeAt = (macro=false) => {
    const B = attribute("aBase", "vec4") as any;
    const A = attribute("aAxis", "vec4") as any;
    const F = attribute("aFlow", "vec4") as any;
    const O = attribute("aOut", "vec4") as any;
    const u = positionGeometry.x as any;
    const w = positionGeometry.y as any;
    const L = B.w as any;
    const axis = normalize(A.xyz.add(vec3(0, 1e-4, 0))) as any;
    const outward = normalize(O.xyz) as any;
    const start = normalize(axis.mul(0.55).add(outward.mul(0.85))) as any;
    const carried = normalize(axis.mul(0.45).add(outward.mul(0.3)).add(F.xyz.mul(2.2)).add(vec3(0, 0.12, 0))) as any;
    const phase = A.w as any;
    const P1 = start.mul(L.mul(0.35)) as any;
    const P2 = carried.mul(L) as any;
    const one = u.oneMinus() as any;
    let centre: any = P1.mul(one.mul(u).mul(2)).add(P2.mul(u.mul(u)));
    const T = normalize(P1.mul(one.mul(2)).add(P2.sub(P1).mul(u.mul(2)))) as any;
    const flat = normalize(cross(axis, outward).add(vec3(1e-4, 0, 0))) as any;
    let N: any = normalize(cross(T, flat));
    // A slow twist down the blade and a flutter that runs from base to tip.
    const twist = sin(u.mul(2.6).add(phase)).mul(0.7) as any;
    let across: any = normalize(cross(N, T));
    const turned = across.mul(cos(twist)).add(N.mul(sin(twist))) as any;
    N = N.mul(cos(twist)).sub(across.mul(sin(twist)));
    across = turned;
    const flutter = sin(sea.clock.mul(1.7).add(phase).sub(u.mul(6))).mul(L.mul(0.04)).mul(u) as any;
    centre = centre.add(N.mul(flutter));
    // Lance-shaped, on a short stalk.
    const W = F.w.mul(smoothstep(0, 0.09, u)).mul(max(sin(u.mul(0.92).add(0.06).mul(Math.PI)), 0).pow(0.7)) as any;
    // Ruffled edges, and pocks in rows across the face.
    const freq = L.mul(38) as any;
    const ruffle = W.mul(0.42).mul(w.mul(w)).mul(sin(u.mul(freq).add(phase.mul(3)))) as any;
    const pock = W.mul(0.05).mul(sin(u.mul(freq.mul(2.7))).mul(cos(w.mul(9)))) as any;
    const bulge = ruffle.add(pock) as any;
    const rib=macro?abs(w).oneMinus().pow(9):float(0);
    const ridge=macro?rib.mul(W).mul(.115):0;
    // Ragged older margins with alternating teeth and occasional deep bites.
    const edgePhase = u.mul(116).add(phase).add(w.mul(2)).add(sin(u.mul(21).add(phase)).mul(1.8));
    const tooth = sin(edgePhase).mul(.062);
    const nick = smoothstep(.76,1,sin(u.mul(49).add(phase.mul(3)).add(w.mul(5))));
    const scallop=macro?abs(w).pow(5).mul(tooth.sub(nick.mul(.20))).add(1):1;
    let placed = B.xyz.add(centre).add(across.mul(w.mul(W).mul(scallop))).add(N.mul(bulge.add(ridge))) as any;
    if(macro){
      const hair=positionGeometry.z;
      const lean=sin(phase.add(u.mul(37))).mul(.63);
      const lift=hair.mul(W).mul(lean.mul(.45).add(.94));
      placed=placed.add(across.mul(lift.mul(w))).add(N.mul(lift.mul(lean.add(hair))));
    }
    // Never up through the surface: the canopy lies flat along it.
    const position = vec3(placed.x, placed.y.min(SURFACE - 0.015), placed.z);
    // The slope of the ruffle tips the normal.
    const dW = W.mul(0.84).mul(w).mul(sin(u.mul(freq).add(phase.mul(3)))).add(W.mul(-0.45).mul(sin(u.mul(freq.mul(2.7))).mul(sin(w.mul(9))))) as any;
    const dU = W.mul(0.42).mul(w.mul(w)).mul(freq).mul(cos(u.mul(freq).add(phase.mul(3)))) as any;
    // Tilt the two shoulders of the midrib into the light.
    const slope=macro?dW.sub(rib.mul(w.sign()).mul(W)):dW;
    const normal = normalize(N.sub(across.mul(slope.div(max(W, 0.004)))).sub(T.mul(dU.div(max(L, 0.1))).mul(0.3)));
    return { position, normal, across, tangent:T };
  };
  const bladeMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0, side: THREE.DoubleSide });
  const blade = bladeAt();
  bladeMaterial.positionNode = blade.position;
  const leafUv = varying(positionGeometry.xy) as any;
  // Close up, the blade's veins: fine ridges running from the stalk to the tip, drawing together toward each end, with a
  // crinkle across them. They tip the normal and darken a little, so they show in light coming through the blade.
  // Only within a couple of metres, where they are wider than a pixel.
  const bladeAcross = varying(blade.across) as any;
  const close = smoothstep(2.6, 0.9, positionWorld.sub(cameraPosition).length()) as any;
  const veinPhase = leafUv.y.mul(float(30).sub(leafUv.x.mul(8))).add(sin(leafUv.x.mul(9)).mul(0.5)) as any;
  const vein = smoothstep(0.55, 0.95, cos(veinPhase)) as any;
  const crinkle = sin(leafUv.x.mul(170).add(leafUv.y.mul(6))).mul(0.5) as any;
  const relief = bladeAcross.mul(crinkle.mul(.08).sub(sin(veinPhase).mul(.28)).mul(close));
  const bladeNormal = normalize(varying(blade.normal).add(relief)) as any;
  bladeMaterial.normalNode = transformNormalToView(bladeNormal) as any;
  // Colour is keyed to the blade phase, so it survives LOD repacking.
  const age = dive ? varying(sin((attribute("aAxis","vec4") as any).w.mul(8.79)).mul(.5).add(.5)) as any : undefined;
  const tint = dive ? colours.blade.mul(mix(vec3(.86,1.04,.96),vec3(1.14,.93,.75),age)) : colours.blade;
  const tone = Fn_tone(leafUv, tint).mul(float(1).sub(vein.mul(close).mul(0.16))) as any;
  bladeMaterial.colorNode = tone;
  underSea(bladeMaterial, tone, { normal: bladeNormal, through: tone.mul(vec3(1.25, 1.05, 0.55)).mul(0.9), caustics: "vertex" });

  let macro:THREE.MeshStandardNodeMaterial|undefined;
  if(map){
    macro=new THREE.MeshStandardNodeMaterial({side:THREE.DoubleSide,roughness:.42});
    const detailed=bladeAt(true);
    macro.positionNode=detailed.position;
    const grainUv=vec2(leafUv.x.mul(.74).add(age.mul(.26)),leafUv.y.mul(.5).add(.5));
    const fine=texture(map,grainUv).sub(.5);
    const range=positionWorld.sub(cameraPosition).length();
    const strength=smoothstep(.45,2.2,range).oneMinus();
    // A second, offset scale of the same mipmapped tissue resolves tiny
    // pores under the mask. Distort it along the primary growth ridges.
    const cellUv=grainUv.mul(vec2(4.7,3.3)).add(vec2(age.mul(3.6),sin(leafUv.x.mul(28)).mul(.037)));
    const cell=texture(map,cellUv).sub(.5).mul(smoothstep(.22,1.21,range).oneMinus());
    const grain=fine.add(cell.mul(.61));
    const ribNormal=varying(detailed.normal).add(relief);
    const textureNormal=normalize(ribNormal.add(bladeAcross.mul(grain.x.mul(.44).mul(strength)))
      .add((varying(detailed.tangent) as any).mul(grain.y.mul(.32).mul(strength))));
    macro.normalNode=transformNormalToView(textureNormal);
    const erosion=smoothstep(.3,1,leafUv.x).mul(.44).add(age.mul(.55)).add(.25);
    const scar=fine.w.mul(erosion).mul(strength);
    const fringe = smoothstep(0,.17,varying(positionGeometry.z));
    const tissue=tone.mul(grain.z.mul(.61).mul(strength).add(1)).mul(vec3(.68,1,1.12).mul(scar).add(1))
      .mul(vec3(.45,.76,.64).mul(fringe).add(1));
    // The axial rib is waxier and thicker than the ragged margin.
    const midrib=smoothstep(.02,.16,abs(leafUv.y)).oneMinus().mul(strength);
    macro.roughnessNode=scar.mul(.14).add(.42).sub(midrib.mul(.12)).add(cell.w.mul(.21));
    macro.colorNode=tissue;
    underSea(macro,tissue,{normal:textureNormal,through:tissue.mul(vec3(1.25,1.05,.55)).mul(midrib.mul(-.39).add(.9))});
  }

  // The floats: small glossy bladders where each blade meets the stipe.
  const floatMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.3, metalness: 0 });
  const floatAt = () => {
    const B = attribute("aBase", "vec4") as any;
    const A = attribute("aAxis", "vec4") as any;
    const O = attribute("aOut", "vec4") as any;
    const axis = normalize(A.xyz.add(vec3(0, 1e-4, 0))) as any;
    const along = normalize(axis.mul(0.55).add(normalize(O.xyz).mul(0.85))) as any;
    const flat = normalize(cross(axis, O.xyz).add(vec3(1e-4, 0, 0))) as any;
    const third = cross(along, flat) as any;
    const s = B.w.mul(0.05).add(0.012) as any;
    const p = positionGeometry as any;
    return { position: B.xyz.add(along.mul(p.y.mul(s.mul(1.5)).add(s))).add(flat.mul(p.x.mul(s))).add(third.mul(p.z.mul(s))), normal: normalize(along.mul(dive?p.y.div(1.5):p.y).add(flat.mul(p.x)).add(third.mul(p.z))) };
  };
  const bladder = floatAt();
  floatMaterial.positionNode = bladder.position;
  const floatNormal = varying(bladder.normal) as any;
  floatMaterial.normalNode = transformNormalToView(floatNormal) as any;
  let floatColour = (colours.blade as any).mul(vec3(1.15, 1.05, 0.7)) as any;
  if(dive){
    const pole=varying(positionGeometry.y) as any;
    // Skin gathers into a darker neck where the gas bladder joins the stipe.
    const shoulder=smoothstep(.72,.99,abs(pole));
    const furrow=cos((varying(positionGeometry.x) as any).mul(24).add(pole.mul(2)));
    const near=smoothstep(.48,2.5,positionWorld.sub(cameraPosition).length()).oneMinus();
    const pleats=furrow.mul(.10).sub(.23).mul(shoulder).mul(near);
    floatColour=floatColour.mul(mix(vec3(.49,.52,.34),vec3(1.14,1.08,.83),smoothstep(-.95,.65,pole))).mul(pleats.add(1));
    floatMaterial.roughnessNode=pleats.mul(-.53).add(.27);
  }
  floatMaterial.colorNode = floatColour;
  underSea(floatMaterial, floatColour, { normal: floatNormal, through: floatColour.mul(0.6), caustics: "vertex" });

  const rootMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
  // Older haptera darker, younger ones paler, mottled over a few centimetres.
  const rootColour = (colours.stipe as any).mul(mx_noise_float(positionWorld.mul(28)).mul(0.25).add(0.85)).mul(vec3(1, 0.97, 0.9)) as any;
  rootMaterial.colorNode = rootColour;
  underSea(rootMaterial, rootColour);
  return { macro, epidermis:map, stipe: stipeMaterial, blade: bladeMaterial, float: floatMaterial, root: rootMaterial };
}

function meshesOf(built: Built, looks: ReturnType<typeof materials>) {
  const stipes = new THREE.Mesh(built.tube, looks.stipe);
  const blades = new THREE.Mesh(built.leaf, looks.blade);
  const floats = new THREE.Mesh(built.float, looks.float);
  const roots = new THREE.Mesh(built.roots, looks.root);
  for (const m of [stipes, blades, floats]) m.frustumCulled = false;
  return { stipes, blades, floats, roots };
}

// A tube along a curve, its radius running from r0 at the start to r1 at the end, with a rounded cap at the far end.
function taperedTube(curve: THREE.Curve<THREE.Vector3>, segments: number, r0: number, r1: number, radial: number) {
  const frames = curve.computeFrenetFrames(segments, false);
  const points: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, p);
    const r = r0 + (r1 - r0) * Math.pow(t, 0.8);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      points.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
    }
  }
  for (let i = 0; i < segments; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// The blade's own colour: darker toward the stalk and down the middle, finely streaked along its length, paler and
// thinner at the ruffled edges, with a little blotching.
function Fn_tone(uv: any, base: any): any {
  const u = uv.x as any;
  const w = uv.y as any;
  const streak = sin(w.mul(37).add(sin(u.mul(11)).mul(2))).mul(0.06).add(0.97) as any;
  const blotch = sin(u.mul(23).add(w.mul(3))).mul(sin(u.mul(7.3))).mul(0.08).add(1) as any;
  const middle = float(1).sub(abs(w).oneMinus().pow(6).mul(0.18)) as any;
  const edge = smoothstep(0.7, 1, abs(w)).mul(0.25).add(1) as any;
  const toTip = mix(float(0.6), float(1.12), smoothstep(0, 0.5, u)) as any;
  return base.mul(streak).mul(blotch).mul(middle).mul(edge).mul(toTip).mul(color("#ffffff"));
}

const tangent = new THREE.Vector3();
const outward = new THREE.Vector3();

// Plain loops with nothing made along the way: this runs for every length of stipe and every blade, every frame.
function fill(forest: Forest, built: Built) {
  const p = forest.chains.shown;
  const rel = forest.chains.stream;
  const e0 = built.ends[0].array as Float32Array;
  const e1 = built.ends[1].array as Float32Array;
  const e2 = built.ends[2].array as Float32Array;
  const e3 = built.ends[3].array as Float32Array;
  const last = NODES - 1;
  let o = 0;
  for (const i of built.stipes) {
    const first = i * NODES;
    const thick = forest.stipes[i].thick;
    for (let k = 0; k < last; k++) {
      const q0 = (first + Math.max(0, k - 1)) * 3;
      const q1 = (first + k) * 3;
      const q2 = (first + k + 1) * 3;
      const q3 = (first + Math.min(last, k + 2)) * 3;
      e0[o] = p[q0];
      e0[o + 1] = p[q0 + 1];
      e0[o + 2] = p[q0 + 2];
      e1[o] = p[q1];
      e1[o + 1] = p[q1 + 1];
      e1[o + 2] = p[q1 + 2];
      e2[o] = p[q2];
      e2[o + 1] = p[q2 + 1];
      e2[o + 2] = p[q2 + 2];
      e3[o] = p[q3];
      e3[o + 1] = p[q3 + 1];
      e3[o + 2] = p[q3 + 2];
      // Radius in the fourth place of the two middle points: thicker at the root, thinner up the stipe.
      e1[o + 3] = (0.016 - 0.007 * Math.min(1, k / 6)) * thick;
      e2[o + 3] = (0.016 - 0.007 * Math.min(1, (k + 1) / 6)) * thick;
      o += 4;
    }
  }
  for (const a of built.ends) a.needsUpdate = true;

  const b = built.base.array as Float32Array;
  const a = built.axis.array as Float32Array;
  const f = built.stream.array as Float32Array;
  const out = built.out.array as Float32Array;
  const sites = built.sites;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    const first = site.stipe * NODES;
    const q = (first + site.node) * 3;
    const before = (first + site.node - 1) * 3;
    const after = (first + Math.min(last, site.node + 1)) * 3;
    tangent.set(p[after] - p[before], p[after + 1] - p[before + 1], p[after + 2] - p[before + 2]).normalize();
    // Out to one side of the stipe, the site's own level direction squared to it. A little of the level way across the
    // stipe is added so it never runs out when the stipe lies along that direction: the side then turns smoothly
    // instead of flipping, as it did when it switched from one reference to another, which made the blades twitch.
    const tx = tangent.x;
    const ty = tangent.y;
    const tz = tangent.z;
    const d = site.cx * tx + site.cz * tz;
    outward.set(site.cx - tx * d - 0.3 * tz, -ty * d, site.cz - tz * d + 0.3 * tx).normalize();
    const j = i * 4;
    b[j+3]=site.length;
    a[j+3]=site.phase;
    f[j+3]=site.width;
    b[j] = p[q];
    b[j + 1] = p[q + 1];
    b[j + 2] = p[q + 2];
    a[j] = tangent.x;
    a[j + 1] = tangent.y;
    a[j + 2] = tangent.z;
    f[j] = rel[q];
    f[j + 1] = rel[q + 1];
    f[j + 2] = rel[q + 2];
    out[j] = outward.x;
    out[j + 1] = outward.y;
    out[j + 2] = outward.z;
  }
  built.base.needsUpdate = true;
  built.axis.needsUpdate = true;
  built.stream.needsUpdate = true;
  built.out.needsUpdate = true;
}
