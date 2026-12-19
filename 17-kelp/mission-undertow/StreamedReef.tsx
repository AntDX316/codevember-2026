"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { positionGeometry, positionLocal, positionWorld, sin, smoothstep, texture, uniform, vec3 } from "three/tsl";
import { useDispose } from "@/shared/engine/dispose";
import { useQuality } from "@/shared/engine/quality";
import { bladeTone, lump, reefRockMaterial, tuftShape, useFloorAssets, type FloorAssets } from "@/17-kelp/floor";
import { look, seen } from "@/17-kelp/cull";
import { underSea } from "@/17-kelp/shade";
import { materials as kelpMaterials, macroLeaves } from "@/17-kelp/plants";
import { LOOKS } from "@/17-kelp/versions";
import { sea, SURFACE } from "@/17-kelp/water";
import { openingSurface } from "@/17-kelp/anchors";
import { shelfFloor } from "@/17-kelp/shelf";
import { CELL, SEGMENTS, cliffGroves, reefCell, type ReefCell } from "./reefField";

function strip(along: number, across: number, tube: boolean) {
  const vertices = [], indices = [];
  for (let i = 0; i <= along; i++) {
    for (let j = 0; j <= across; j++) {
      vertices.push(i / along, tube ? j / across * Math.PI * 2 : j / across * 2 - 1, 0);
      if (i && j) {
        const d = i * (across + 1) + j;
        indices.push(d - across - 2, d - 1, d - across - 1, d - across - 1, d - 1, d);
      }
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry;
}

function attribute(geometry: THREE.BufferGeometry, name: string, capacity: number) {
  const buffer = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  geometry.setAttribute(name, buffer);
  return buffer;
}

function kelpPool(lod: number, radius: number, looks: ReturnType<typeof kelpMaterials>, light: boolean) {
  const stride = [1, 1, 2, 4][lod], stems = [4, 4, 3, 2][lod];
  const widthScale = [1, 1, 1.2, 1.6][lod];
  const cellCount = (Math.ceil(2 * radius / CELL) + 2) ** 2;
  // Up to three satellites and one mature three-stipe stand per cell.
  const capacity = (cellCount * (stems + 3 + Math.min(3, stems))
    + cliffGroves.length * stems) * SEGMENTS / stride;
  const tube = strip([light ? 2 : 5, light ? 1 : 2, 1, 1][lod], [light ? 5 : 9, 5, 4, 3][lod], true);
  const leaf = strip([light ? 10 : 26, light ? 7 : 12, light ? 5 : 6, 3][lod], [light ? 5 : 10, light ? 3 : 5, light ? 2 : 3, 1][lod], false);
  const ends = ["aP0", "aP1", "aP2", "aP3"].map(name => attribute(tube, name, capacity));
  const leaves = ["aBase", "aAxis", "aFlow", "aOut"].map(name => attribute(leaf, name, capacity));
  const bladder = new THREE.InstancedBufferGeometry();
  const shape = new THREE.SphereGeometry(1, lod === 0 && !light ? 10 : 6, lod === 0 && !light ? 7 : 4);
  bladder.setAttribute("position", shape.getAttribute("position"));
  bladder.setAttribute("normal", shape.getAttribute("normal"));
  bladder.setIndex(shape.index);
  for (const name of ["aBase", "aAxis", "aOut"]) bladder.setAttribute(name, leaf.getAttribute(name));
  const meshes = [new THREE.Mesh(tube, looks.stipe), new THREE.Mesh(leaf, looks.blade)];
  if (lod <= 1) meshes.push(new THREE.Mesh(bladder, looks.float));
  const extra=lod===0 && looks.macro ? macroLeaves(leaf,light) : undefined;
  if(extra)meshes.push(new THREE.Mesh(extra.geometry,looks.macro));
  for (const mesh of meshes) { mesh.frustumCulled = false; mesh.geometry.instanceCount = 0; }
  let tubes = 0, blades = 0;
  return {
    meshes, geometries: [tube, leaf, bladder, shape, extra?.geometry],
    reset() { tubes = 0; blades = 0; },
    add(crown: ReefCell["crowns"][number], eye: THREE.Vector3, closeRadius = 0) {
      for (let stem = 0; stem < Math.min(stems, crown.stems.length); stem++) {
        const points = crown.stems[stem];
        for (let node = 0; node < SEGMENTS; node += stride) {
          // The two nearest tiers use identical node spacing. Split them at
          // individual nodes, keeping distant parts of tall plants cheaper.
          const p = points[node];
          const d2 = (eye.x - p.x) ** 2 + (eye.y - p.y) ** 2 + (eye.z - p.z) ** 2;
          if (closeRadius > 0) {
            // Account for blades that reach the camera ahead of the stalk.
            const reach = closeRadius + p.length*.8;
            if ((d2 < reach * reach) !== (lod === 0)) continue;
          }
          // Reject individual segments above or behind the mask, leaving
          // clearance for the next control point, blade flutter and camera drift.
          const end=points[node+stride];
          const span=Math.sqrt((end.x-p.x)**2+(end.y-p.y)**2+(end.z-p.z)**2);
          const bound=1.15 + Math.sqrt(d2)*.071 + Math.max(span*1.1,p.length*1.22);
          if (!seen(p.x,p.y,p.z,bound)) continue;
          for (let offset = 0; offset < 4; offset++) {
            const point = points[Math.min(SEGMENTS, Math.max(0, node + (offset - 1) * stride))];
            ends[offset].setXYZW(tubes, point.x, point.y, point.z, point.radius);
          }
          tubes++;
          if (node === 0) continue;
          const next = points[node + 1], before = points[node - 1];
          leaves[0].setXYZW(blades, p.x, p.y, p.z, p.length);
          leaves[1].setXYZW(blades, next.x - before.x, next.y - before.y, next.z - before.z, p.phase);
          leaves[2].setXYZW(blades, .16, .04, .08, p.width * widthScale);
          leaves[3].setXYZW(blades, Math.cos(p.angle), p.tilt, Math.sin(p.angle), 0);
          blades++;
        }
      }
    },
    flush(eye:THREE.Vector3) {
      tube.instanceCount = tubes; leaf.instanceCount = bladder.instanceCount = blades;
      extra?.split(eye,blades);
      for (const [buffers, count] of [[ends, tubes], [leaves, blades]] as const) {
        for (const buffer of buffers) {
          buffer.clearUpdateRanges();
          if (count) { buffer.addUpdateRange(0, count * 4); buffer.needsUpdate = true; }
        }
      }
    }
  };
}

// Both resolutions trace the same scalloped, cupped blades. The centre
// ridge and rolled margins only need geometry within a few metres.
function rosette(close: boolean) {
  const rows = close ? 44 : 8, columns = close ? 8 : 2;
  const vertices: number[] = [], indices = [], tissue = [];
  for (let blade = 0; blade < 9; blade++) {
    const first=vertices.length/3;
    const angle = blade * 2.4, spread = .18 + blade * .076;
    const twist = .43 * Math.sin(3.73 * blade) + .24;
    for (let i = 0; i <= rows; i++) {
      const u = i / rows;
      const turn = angle + twist * u, c = Math.cos(turn), s = Math.sin(turn);
      const width = (.018 + .13 * Math.sin(Math.PI * u ** 1.4)) * (1 + .15 * Math.sin(26 * u + angle));
      for (let j = 0; j <= columns; j++) {
        const v = 2 * j / columns - 1;
        const edge = v ** 4;
        const scallop = Math.sin(34 * u + 3.7 * v + angle);
        const notch = close ? Math.max(0, Math.sin(angle * 7 + 51 * u + v * 4)) ** 6 * u : 0;
        const across = v * width * (1 + edge * (.067 * scallop - .21 * notch));
        // Folded side ribs run diagonally out from the raised central keel.
        const rib = close ? .045 * Math.sin(55*u - Math.abs(v)*6 + angle) * (1-edge) : 0;
        const keel = .12 * Math.exp(-28 * v * v) + rib;
        const reach = spread * u * u + width * (keel + .3 * v * v
          + .16 * v * Math.sin(angle + u * 10) + .16 * edge * scallop);
        const height = u * (1.1 - .46 * spread) - .38 * spread * u ** 3;
        const k = vertices.length / 3;
        vertices.push(c * reach - s * across, height + .14 * across * u * Math.cos(angle + 7 * u), s * reach + c * across);
        tissue.push(v, u, blade / 8);
        if (i && j) indices.push(k - columns - 2, k - 1, k, k, k - columns - 1, k - columns - 2);
      }
    }
    // Fine curled tufts at the edges of mature outer fronds.
    if(close && blade>2)for(const side of [-1,1]){
      for(let i=13;i<rows-1;i++){
        const phase=angle+side+i*2.79;
        if(Math.sin(phase)<.65)continue;
        const root=first+i*(columns+1)+(side>0?columns:0);
        const k=vertices.length/3;
        const turn=angle+twist*i/rows;
        const size=.017+.009*Math.cos(phase);
        const x=vertices[root*3],y=vertices[root*3+1],z=vertices[root*3+2];
        for(const [lift,offset] of [[0,.002],[.54,.001],[.54,.0022],[1,0]]){
          const bend=.47*size*lift*lift;
          vertices.push(x+size*lift*Math.cos(turn)-side*bend*Math.sin(turn),
            y+offset+size*lift*.56,z+size*lift*Math.sin(turn)+side*bend*Math.cos(turn));
          tissue.push(side*(1+lift*.6),i/rows,blade/8);
        }
        indices.push(root,k,k+1,k,k+2,k+1,k+1,k+2,k+3);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("bladeTissue", new THREE.Float32BufferAttribute(tissue, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeField(assets: FloorAssets, light: boolean, groves=cliffGroves) {
  function plantCell(col:number,row:number){
    const cell=reefCell(col,row);
    if(!cell.rocks.length)return cell;
    const sample=openingSurface(assets,cell.rocks.map(r=>({...r,y:r.ground})),shelfFloor,()=>true);
    for(const patch of cell.cover){
      if(!patch.weed)continue;
      const hit=sample(patch.x,patch.z);
      if(hit.y<=patch.y)continue;
      patch.y=hit.y;
      const scale=.09/Math.max(.08,hit.normal.y);
      patch.dx=hit.normal.x*scale;
      patch.dz=hit.normal.z*scale;
    }
    for(const crown of cell.crowns){
      const hit=sample(crown.x,crown.z);
      const lift=hit.y-crown.ground;
      if(lift<=0)continue;
      crown.ground+=lift;
      crown.height-=lift;
      for(const stem of crown.stems)for(let i=0;i<=SEGMENTS;i++){
        stem[i].y+=lift*(1-i/SEGMENTS)-(i===0?.035:0);
      }
    }
    return cell;
  }
  const looks = kelpMaterials({ blade: uniform(new THREE.Color(LOOKS.forest.blade)), stipe: uniform(new THREE.Color(LOOKS.forest.stipe)) },true);
  for (const material of [looks.stipe, looks.blade, looks.float, looks.macro]) {
    if(!material)continue;
    const p = material.positionNode as typeof positionGeometry;
    const lift = p.y.max(0).mul(.052);
    const wave = sea.surge.add(p.x.mul(.3)).add(p.z.mul(.37)).add(p.y.mul(.17));
    // Share the same travelling swell across stipes, floats and blades.
    // Fade uplift at the waterline so the leaf edges stay submerged.
    const afloat = smoothstep(SURFACE-1.45,SURFACE-.25,p.y);
    const heave = sin(wave.add(.74)).mul(afloat).mul(.105).min(p.y.negate().add(SURFACE-.018));
    material.positionNode = p.add(vec3(sin(wave).mul(lift), heave, sin(wave.add(1.4)).mul(lift).mul(.55)));
  }
  const ranges = light ? [3.2, 6.5, 16, 40] : [4.4, 9.5, 24, 54];
  // Hold the finer silhouette for another metre when moving away.
  const previous = new WeakMap<ReefCell["crowns"][number], number>();
  // A swaying canopy can reach the diver before its anchor does.
  const closeReach = Math.min(ranges[1], ranges[0] + 3);
  const pools = ranges.map((radius, lod) => kelpPool(lod, lod === 0 ? closeReach : radius+1, looks, light));
  const tints = [uniform(new THREE.Color("#c88a8a")), uniform(new THREE.Color("#8a9a5a"))];
  const rocks = assets.rocks.slice(0, 10).map(rock => {
    const material = reefRockMaterial(rock, tints, assets);
    return [rock.geometry, rock.light].map(g => {
      const mesh = new THREE.InstancedMesh(g, material, 8 * (Math.ceil(2 * 26 / CELL) + 3) ** 2);
      mesh.count = 0; mesh.frustumCulled = false; return mesh;
    });
  });
  const group = new THREE.Group();
  group.add(...pools.flatMap(pool => pool.meshes), ...rocks.flat());
  const pebbleMaterial = new THREE.MeshStandardNodeMaterial({ roughness: .85 });
  const shore = texture(assets.rockDiffuse, positionWorld.xz.mul(1.4)).rgb;
  pebbleMaterial.colorNode = shore;
  underSea(pebbleMaterial, shore, { caustics: "vertex" });
  const grassMaterial = new THREE.MeshStandardNodeMaterial({ roughness: .6, side: THREE.DoubleSide });
  const pigment = sin(positionWorld.x.mul(.86).add(positionWorld.z.mul(.47))).mul(.5).add(.5);
  const olive = bladeTone(vec3(.07, .13, .025).add(vec3(.17, .013, .008).mul(pigment)),grassMaterial);
  grassMaterial.colorNode = olive;
  grassMaterial.positionNode = positionLocal.add(vec3(sin(sea.clock.mul(.8).add(positionLocal.z).add(positionLocal.x.mul(.77))).mul(positionGeometry.y.pow(2)).mul(.12), 0, 0));
  underSea(grassMaterial, olive, { through: olive.mul(.65), caustics: "vertex" });
  const pebble = new THREE.InstancedMesh(lump(1), pebbleMaterial, 36 * 64);
  const grass = new THREE.InstancedMesh(tuftShape(10, 1427, .055, false), grassMaterial, 9 * 64);
  const detailedGrass = new THREE.InstancedMesh(tuftShape(10, 1427, .055, true), grassMaterial, 9 * 16);
  const broad = new THREE.InstancedMesh(rosette(false), grassMaterial, 9 * 64);
  const detailedBroad = new THREE.InstancedMesh(rosette(true), grassMaterial, 9 * 16);
  const cover = [pebble, grass, detailedGrass, broad, detailedBroad];
  const instances = [...rocks.flat(), ...cover];
  group.add(...cover);
  for (const mesh of cover) { mesh.count = 0; mesh.frustumCulled = false; }
  const object = new THREE.Object3D();
  const up=new THREE.Vector3(0,1,0), normal=new THREE.Vector3();
  let cells = new Map<string, ReefCell>();
  const lastPosition=new THREE.Vector3(Infinity,Infinity,Infinity);
  const lastOrientation=new THREE.Quaternion();
  const lastProjection=new THREE.Matrix4();
  function update(camera:THREE.Camera) {
    const {x,y,z}=camera.position;
    // Repack at most once per 0.6 m or 4° of travel. Inflate each bound by
    // both tolerances so a turn can never reveal the edge of a cached view.
    if(lastPosition.distanceToSquared(camera.position)<.36 &&
       lastOrientation.angleTo(camera.quaternion)<.07 &&
       lastProjection.equals(camera.projectionMatrix))return;
    lastPosition.copy(camera.position);
    lastOrientation.copy(camera.quaternion);
    lastProjection.copy(camera.projectionMatrix);
    look(camera);
    const next = new Map<string, ReefCell>();
    const radius = ranges[3];
    for (const pool of pools) pool.reset();
    for (const mesh of instances) mesh.count = 0;
    function drawCrown(crown: ReefCell["crowns"][number], range:number, giant=false) {
      const prior=previous.get(crown) ?? 3;
      const extra=giant ? 4 : 0;
      const near=range<ranges[1]+extra+(prior===1 ? 1 : 0);
      const tier=near ? 1 : range<ranges[2]+extra+(prior<=2 ? 1 : 0) ? 2 : 3;
      previous.set(crown,tier);
      if (range<closeReach+extra) {
        pools[0].add(crown,camera.position,ranges[0]);
        pools[1].add(crown,camera.position,ranges[0]);
      } else pools[tier].add(crown,camera.position);
    }
    // The giant kelp leans several metres away from its roots. Measure
    // distance along the curved stalks so a nearby tip gets full detail.
    function drawStand(crown: ReefCell["crowns"][number], giant:boolean) {
      if (!seen(crown.x, crown.ground+crown.height*.5, crown.z, crown.height*.5+(giant ? 14 : 9))) return;
      let d2 = Infinity;
      for (const stem of crown.stems) for (let i=0;i<=SEGMENTS;i+=2) {
        const p=stem[i];
        d2=Math.min(d2,(p.x-x)**2+(p.y-y)**2+(p.z-z)**2);
      }
      const range=Math.sqrt(d2);
      if (range<=radius) drawCrown(crown,range,giant);
    }
    for(const crown of groves) drawStand(crown,crown.giant);
    for (let col = Math.floor((x - radius) / CELL); col <= Math.floor((x + radius) / CELL); col++) {
      for (let row = Math.floor((z - radius) / CELL); row <= Math.floor((z + radius) / CELL); row++) {
        const key = col + "," + row, cell = cells.get(key) ?? plantCell(col, row);
        next.set(key, cell);
        for (const crown of cell.crowns) {
          if(crown.canopy){drawStand(crown,true);continue;}
          // Distance to the vertical span keeps the tips detailed near the
          // surface and prevents full-detail draws from deep below the shelf.
          const top = crown.ground + crown.height;
          const range = Math.hypot(x - crown.x, z - crown.z, Math.max(0, crown.ground - y, y - top));
          if (range > radius || !seen(crown.x, top - crown.height / 2, crown.z, 3 + crown.height / 2 + range * .071)) continue;
          drawCrown(crown,range);
        }
        const distance = Math.hypot(cell.x - x, cell.z - z);
        if (distance > 26) continue;
        if (distance < 16) {
          for (const patch of cell.cover) {
            const range=Math.hypot(x-patch.x,y-patch.y,z-patch.z);
            if(!seen(patch.x,patch.y,patch.z,.6+patch.size*2+range*.071))continue;
            const near = range < (light ? 3 : 5);
            const mesh = !patch.weed ? pebble : patch.angle < 3.6
              ? (near ? detailedGrass : grass) : (near ? detailedBroad : broad);
            object.position.set(patch.x,patch.y,patch.z);
            if (patch.weed) {
              normal.set(patch.dx,.09,patch.dz).normalize();
              object.position.addScaledVector(normal,-.025-.075*patch.size);
              object.quaternion.setFromUnitVectors(up,normal);
              object.rotateY(patch.angle);
            } else object.rotation.set(0,patch.angle,0);
            object.scale.set(patch.size, patch.size * (patch.weed ? 1.5 : .72), patch.size * .87);
            object.updateMatrix(); mesh.setMatrixAt(mesh.count++, object.matrix);
          }
        }
        for (const rock of cell.rocks) {
          const reach = Math.hypot(rock.x - x, rock.z - z);
          if (reach > Math.min(25, 9 + rock.size * 17)) continue;
          const range=Math.hypot(reach,y-rock.ground);
          if(!seen(rock.x,rock.ground,rock.z,.6+rock.size*1.5+range*.071))continue;
          const mesh = rocks[rock.kind][range < Math.min(8,rock.size*11) ? 0 : 1];
          object.position.set(rock.x, rock.ground - rock.size * .18, rock.z);
          object.rotation.set(0,rock.turn,0); object.scale.set(rock.size * 1.3, rock.size, rock.size * 1.2);
          object.updateMatrix(); mesh.setMatrixAt(mesh.count++, object.matrix);
        }
      }
    }
    cells = next;
    for (const pool of pools) pool.flush(camera.position);
    for (const mesh of instances) {
      mesh.instanceMatrix.clearUpdateRanges();
      if (mesh.count) {
        mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
  return { group, update, owned: [...pools.flatMap(pool => pool.geometries), ...Object.values(looks), ...instances, ...rocks.map(pair => pair[0].material), ...cover.map(mesh => mesh.geometry), pebbleMaterial, grassMaterial] };
}

export function StreamedReef({groves}:{groves:typeof cliffGroves}) {
  const { tier } = useQuality();
  const detailed = useRef(tier !== "low").current;
  const assets = useFloorAssets(detailed);
  const field = useMemo(() => makeField(assets, !detailed, groves), [assets, detailed, groves]);
  useDispose(...field.owned);
  useFrame(({ camera }) => field.update(camera), -.5);
  return <primitive object={field.group} />;
}
