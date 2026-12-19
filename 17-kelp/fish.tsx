"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import {
  Fn,
  abs,
  attribute,
  cameraPosition,
  color,
  cos,
  float,
  max,
  mix,
  mx_noise_float,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  sin,
  smoothstep,
  transformNormalToView,
  varying,
  vec3,
  vec4
} from "three/tsl";
import * as THREE from "three/webgpu";
import { useDispose } from "../shared/engine/dispose";
import { scenePhase } from "../shared/engine/quality";
import { BANDS, bandOf, kelpColumns } from "./avoid";
import { CULL, look, seen, sendFirst } from "./cull";
import { lehmer } from "../shared/engine/random";
import { floorAt } from "./kelp";
import { stirs, type Stir } from "./stir";
import { shelfCos, shelfSin, shelfStart } from "./shelf";
import { underSea } from "./shade";
import type { School } from "./versions";
import { SURFACE, haze, sea, stirred, through } from "./water";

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

// Fish: two shapes, built here, a bony fish and a shark, each bent side to side as it swims, its fins working,
// stretched deep or slender and painted by its kind, with eyes and gill covers. A school follows a leader along a slow loop, each fish
// keeping its own place round it; solitary fish keep to their own patch. All of them dart from the pointer.

type Kind = {
  size: [number, number];
  deep: number;
  speed: number;
  // How far round the leader a school spreads, and whether each fish keeps to its own patch instead.
  spread: number;
  solo: boolean;
  height: [number, number];
  tone: (x: any, y: any, z: any, hue: any) => any;
  shine: number;
  // How much wider than usual a school's loop runs, and how far from the middle solitary fish keep their patches: the
  // big fish keep their distance, out in the haze.
  orbit?: number;
  reach?: number;
  // Where a school's loop, or a solitary fish's patch, is centred, if not the middle: every big fish keeps far out ahead of
  // the eye's start, the way the forest is mostly looked at, seen only as a shape in the haze; only small fish come near.
  centre?: [number, number];
  shape?: "fish" | "shark";
};

const silverSides = (x: any, y: any, back: string, belly: string) => mix(color(belly), color(back), smoothstep(-0.01, 0.045, y)) as any;

const KINDS: Record<School["kind"], Kind> = {
  sardine: {
    size: [0.13, 0.18],
    deep: 0.8,
    speed: 1.3,
    spread: 1.3,
    solo: false,
    height: [2.5, 6],
    shine: 1,
    tone: (x, y) =>
      silverSides(x, y, "#1d4a5a", "#d8e2e6").mul(
        smoothstep(0.004, 0.0, abs(y.sub(0.012)))
          .mul(sin(x.mul(80)).mul(0.5).add(0.5))
          .mul(-0.5)
          .add(1)
      )
  },
  garibaldi: { size: [0.26, 0.34], deep: 1.7, speed: 0.4, spread: 0, solo: true, height: [0.4, 1.6], shine: 0.2, tone: () => color("#ff6a10").mul(1.1) },
  bass: {
    size: [0.4, 0.55],
    deep: 1.15,
    speed: 0.5,
    spread: 0,
    solo: true,
    reach: 5,
    centre: [-1, -15],
    height: [1, 4],
    shine: 0.3,
    tone: (x, y, z) =>
      silverSides(x, y, "#3c4428", "#a8a68a").mul(
        smoothstep(0.1, 0.4, mx_noise_float(vec3(x.mul(14), y.mul(30), z)))
          .mul(0.35)
          .add(0.75)
      )
  },
  chromis: { size: [0.08, 0.11], deep: 1.4, speed: 1, spread: 1.1, solo: false, height: [1.5, 4], shine: 0.6, tone: (x, y) => mix(color("#3aa0e8"), color("#6ad8c8"), smoothstep(0.03, -0.03, y)) },
  tang: { size: [0.17, 0.22], deep: 2.2, speed: 0.6, spread: 2.5, solo: false, height: [0.8, 2.5], shine: 0.3, tone: () => color("#ffd800") },
  clown: {
    size: [0.08, 0.1],
    deep: 1.4,
    speed: 0.35,
    spread: 0,
    solo: true,
    height: [0.3, 0.8],
    shine: 0.3,
    tone: (x) => {
      const band = (c: number) => smoothstep(0.03, 0.02, abs(x.sub(c))) as any;
      const white = max(max(band(0.22), band(-0.02)), band(-0.3)) as any;
      const edge = max(max(smoothstep(0.045, 0.03, abs(x.sub(0.22))), smoothstep(0.045, 0.03, abs(x.sub(-0.02)))), smoothstep(0.045, 0.03, abs(x.sub(-0.3)))).sub(white) as any;
      return mix(mix(color("#ff7010"), color("#101010"), edge), color("#ffffff"), white);
    }
  },
  parrot: {
    size: [0.45, 0.6],
    deep: 1.4,
    speed: 0.45,
    spread: 0,
    solo: true,
    height: [0.6, 2],
    shine: 0.3,
    tone: (x, y, z, hue) => mix(color("#1ab5a0"), color("#e86aa0"), smoothstep(0.2, 0.6, mx_noise_float(vec3(x.mul(12), y.mul(20), hue.mul(10)))))
  },
  cod: {
    size: [0.16, 0.24],
    deep: 0.85,
    speed: 0.8,
    spread: 1.6,
    solo: false,
    height: [1, 4],
    shine: 0.5,
    tone: (x, y) =>
      silverSides(x, y, "#5a5a48", "#c8ccc4").mul(
        smoothstep(0.2, 0.5, mx_noise_float(vec3(x.mul(30), y.mul(40), 1)))
          .mul(0.2)
          .add(0.9)
      )
  },
  jack: {
    size: [0.14, 0.2],
    deep: 1.25,
    speed: 1.1,
    spread: 1.4,
    solo: false,
    height: [5, 7.6],
    shine: 1,
    tone: (x, y) => mix(silverSides(x, y, "#2a5a8a", "#e0eaf0"), color("#ffd040"), smoothstep(-0.32, -0.42, x))
  },
  mahi: {
    size: [0.9, 1.2],
    deep: 1.3,
    speed: 0.9,
    spread: 0,
    solo: true,
    height: [4, 7],
    shine: 0.7,
    tone: (x, y, z) => mix(mix(color("#f0d020"), color("#2a9a6a"), smoothstep(-0.02, 0.06, y)), color("#3a8ad0"), smoothstep(0.4, 0.7, mx_noise_float(vec3(x.mul(18), y.mul(25), z.mul(5)))).mul(0.5))
  },
  seabass: {
    size: [1.4, 1.9],
    deep: 1.25,
    speed: 0.35,
    spread: 0,
    solo: true,
    height: [0.9, 3],
    reach: 7,
    centre: [2, -21],
    shine: 0.2,
    tone: (x, y, z) =>
      mix(color("#3a3a34"), color("#5a564a"), smoothstep(0.02, -0.06, y)).mul(
        smoothstep(0.55, 0.7, mx_noise_float(vec3(x.mul(16), y.mul(16), z.mul(4))))
          .mul(-0.45)
          .add(1)
      )
  },
  shark: {
    shape: "shark",
    size: [2, 2.7],
    deep: 1,
    speed: 0.6,
    spread: 5,
    solo: false,
    orbit: 1.1,
    centre: [4, -24],
    height: [1.5, 5],
    shine: 0.15,
    tone: (x, y, z) =>
      mix(color("#d8d4c8"), color("#6a6458"), smoothstep(-0.04, 0.02, y)).mul(
        smoothstep(0.6, 0.75, mx_noise_float(vec3(x.mul(30), y.mul(30), z.mul(6))))
          .mul(-0.4)
          .add(1)
      )
  },
  // Far out in the haze, seen only as shapes: a few big sharks on a wide loop, and a great school of jacks.
  farshark: {
    shape: "shark",
    size: [2.6, 3.4],
    deep: 1,
    speed: 0.5,
    spread: 7,
    solo: false,
    orbit: 1.4,
    centre: [8, -31],
    height: [2, 6],
    shine: 0,
    tone: () => color("#3a3c3a")
  },
  farjack: { size: [0.3, 0.42], deep: 1.2, speed: 0.9, spread: 2.5, solo: false, orbit: 1.2, centre: [0, -24], height: [3.5, 7], shine: 0.6, tone: (x, y) => silverSides(x, y, "#2a4a60", "#b8c4c8") },
  yellowtail: {
    size: [0.55, 0.75],
    deep: 0.9,
    speed: 0.9,
    spread: 3,
    solo: false,
    orbit: 1,
    centre: [-3, -19],
    height: [3, 6],
    shine: 0.8,
    tone: (x, y) => mix(silverSides(x, y, "#3a5a70", "#e0e6ea"), color("#ffd040"), max(smoothstep(-0.32, -0.42, x), smoothstep(0.006, 0, abs(y.sub(0.005)))))
  }
};

// One unit long, head at +x, built from rings round a body that is deepest a third back from the head, narrowing to a
// slim wrist before the tail. Each vertex carries 0 on the body and 1 on a fin, for the fins to be paler and let light
// through. Fins: a forked tail, a long fin down the back, one under the tail, and a pair at the gills and the belly.
function fishShape(along = 30, round = 16, dive = false) {
  const body = (u: number) => {
    // Height round the body from the snout back: rounded at the head, deepest at a third, a slim wrist at the tail.
    const head = Math.pow(Math.sin(Math.PI * 0.5 * Math.min(1, u / 0.32)), 0.75);
    const back = 1 - Math.pow(Math.max(0, (u - 0.32) / 0.68), 1.25) * 0.86;
    return 0.12 * head * back + 0.004;
  };
  const profile = (x: number) => body(Math.min(1, Math.max(0, (0.5 - x) / 0.86)));
  const pts: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= along; i++) {
    const u = i / along;
    const x = 0.5 - u * 0.86;
    const h = body(u);
    const w = h * (0.46 - u * 0.12);
    for (let j = 0; j <= round; j++) {
      const a = (j / round) * Math.PI * 2;
      // A little fuller below than above, as a belly.
      const y = Math.cos(a) * h * (Math.cos(a) < 0 ? 0.92 : 1);
      // Raised cornea and the lip of the gill plate catch a turning highlight.
      const eye = along > 60 ? 0.006 * Math.exp(-((x - 0.405) ** 2 + (y - 0.024) ** 2) / 0.00019) : 0;
      const lip = along > 60 ? 0.003 * Math.exp(-((x - 0.342 + 6 * y * y) ** 2) / 0.00011) : 0;
      pts.push(x, y, Math.sin(a) * (w + eye + lip));
    }
  }
  for (let i = 0; i < along; i++)
    for (let j = 0; j < round; j++) {
      const a = i * (round + 1) + j;
      const b = a + round + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  trunk.setIndex(idx);
  if (dive) closeBody(trunk, along, round);
  trunk.computeVertexNormals();
  return withFins(trunk, [
    // A forked tail.
    fan(
      [-0.34, 0, 0],
      [
        [-0.43, 0.02],
        [-0.55, 0.15],
        [-0.5, 0.12],
        [-0.45, 0.03],
        [-0.44, 0],
        [-0.45, -0.03],
        [-0.5, -0.12],
        [-0.55, -0.15],
        [-0.43, -0.02]
      ], along>60
    ),
    // A long fin down the back, spiny and taller in front, and one under the tail, both grown from the body's outline.
    median(
      (x) => profile(x),
      0.19,
      -0.25,
      (t) => 0.07 * (along>60?1-.075*Math.sin(t*Math.PI*11)**2:1) * Math.min(1, t / 0.1) * (1 - 0.35 * t) * Math.min(1, (1 - t) / 0.18),
      0.02, along>60?64:8
    ),
    median(
      (x) => -profile(x) * 0.92,
      -0.05,
      -0.25,
      (t) => -0.055 * Math.min(1, t / 0.25) * Math.min(1, (1 - t) / 0.4),
      0.03
    ),
    // A pair at the gills, splayed out, and a pair at the belly.
    side(
      [0.3, -0.03],
      [
        [0.3, -0.03],
        [0.2, -0.05],
        [0.16, -0.09],
        [0.22, -0.08]
      ],
      0.035,
      0.6,
      along > 60 ? 20 : 0
    ),
    side(
      [0.15, -0.085],
      [
        [0.15, -0.085],
        [0.06, -0.12],
        [0.1, -0.1]
      ],
      0.025,
      0.4,
      along > 60 ? 12 : 0
    )
  ], dive);
}

// Paired shark fins have a rounded leading edge, a thin trailing edge and a swept,
// slightly drooping tip. Cross sections taper in chord and thickness toward the tip.
function sharkFoils(rootX: number, rootY: number, halfWidth: number, span: number, chord: number, sections: number, sides: number) {
  const pts: number[] = [];
  for (const side of [-1, 1]) {
    const point = (t: number, angle: number) => {
      const c = chord * Math.pow(1 - 0.996 * t, 0.68);
      const along = (1 - Math.cos(angle)) * 0.5;
      return [
        rootX - span * (0.26 * t + 0.55 * t * t) - along * c,
        rootY - span * t * 0.22 + c * 0.085 * Math.sin(angle) * (1 - 0.6 * along),
        side * (halfWidth + span * t)
      ];
    };
    for (let ring = 0; ring < sections; ring++) {
      for (let j = 0; j < sides; j++) {
        const a = point(ring / sections, j * Math.PI * 2 / sides);
        const b = point((ring + 1) / sections, j * Math.PI * 2 / sides);
        const c = point((ring + 1) / sections, (j + 1) * Math.PI * 2 / sides);
        const d = point(ring / sections, (j + 1) * Math.PI * 2 / sides);
        if (side > 0) pts.push(...a, ...c, ...b, ...a, ...d, ...c);
        else pts.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    }
  }
  return pts;
}

// A shark, one unit long, head at +x: a long body with a pointed snout, a tall fin on the back and a small one behind
// it, broad fins swept back from the gills, and a tail with a long upper lobe.
function sharkShape(along = 34, round = 16, sculpted = false) {
  const height = (u: number) => {
    const nose = Math.pow(Math.min(1, u / 0.3), 0.6);
    const tail = 1 - Math.pow(Math.max(0, (u - 0.3) / 0.7), 1.2) * 0.9;
    return { nose, h: 0.075 * nose * tail + 0.003 };
  };
  const top = (x: number) => height(Math.min(1, Math.max(0, (0.5 - x) / 0.84))).h;
  const pts: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= along; i++) {
    const u = i / along;
    const x = 0.5 - u * 0.84;
    const { nose, h } = height(u);
    const w = h * (sculpted ? 0.88 + 0.42 * Math.exp(-((u - 0.13) ** 2) / 0.024) : 0.85);
    for (let j = 0; j <= round; j++) {
      const a = (j / round) * Math.PI * 2;
      // Flat underneath, the snout sloping down to it.
      const c = Math.cos(a);
      const y = c > 0 ? c * h : c * h * 0.7;
      const jawY = y - (1 - nose) * 0.01;
      const eye = along > 60 ? 0.004 * Math.exp(-((x - 0.42) ** 2 + (jawY - 0.014) ** 2) / 0.0001) : 0;
      const gills = along > 60 && x > 0.25 && x < 0.34
        ? 0.002 * Math.cos((x - 0.3) * Math.PI / 0.008) * Math.exp(-(jawY ** 2) / 0.00065) : 0;
      pts.push(x, jawY, Math.sin(a) * (w + eye + gills));
    }
  }
  for (let i = 0; i < along; i++)
    for (let j = 0; j < round; j++) {
      const a = i * (round + 1) + j;
      const b = a + round + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  trunk.setIndex(idx);
  if (sculpted) closeBody(trunk, along, round);
  trunk.computeVertexNormals();
  return withFins(trunk, [
    fan(
      [-0.32, 0.005, 0],
      [
        [-0.36, 0.02],
        [-0.47, 0.13],
        [-0.5, 0.15],
        [-0.47, 0.09],
        [-0.42, 0.01],
        [-0.4, -0.02],
        [-0.44, -0.07],
        [-0.38, -0.04]
      ], along>60
    ),
    // The tall fin on the back, swept back, a small second one behind it, and one underneath, grown from the body.
    median(top, 0.13, -0.05, (t) => 0.13 * Math.min(t / 0.55, (1 - t) / 0.45) ** 0.8, 0.5, along>60?48:8),
    median(top, -0.17, -0.235, (t) => 0.035 * Math.min(t / 0.5, (1 - t) / 0.5), 0.4),
    median(
      (x) => -top(x) * 0.7,
      -0.14,
      -0.215,
      (t) => -0.03 * Math.min(t / 0.5, (1 - t) / 0.5),
      0.4
    ),
    ...(sculpted
      ? [
          sharkFoils(0.22, -0.018, 0.034, 0.18, 0.132, along > 60 ? 18 : along > 30 ? 8 : 3, along > 60 ? 16 : along > 30 ? 8 : 4),
          sharkFoils(-0.1, -0.023, 0.021, 0.058, 0.064, along > 30 ? 5 : 2, along > 30 ? 6 : 4)
        ]
      : [side([0.2, -0.04], [[0.21, -0.04], [0.06, -0.09], [0.03, -0.12], [0.12, -0.05]], 0.06, 0.25)])
  ], sculpted);
}

// A flat fin in the body's middle plane, fanned from a root point out round its edge.
function fan(root: number[], edge: number[][], detailed=false) {
  if(detailed){
    const outline=new THREE.SplineCurve(edge.map(([x,y])=>new THREE.Vector2(x,y)));
    const membrane:number[]=[];
    const point=(ray:number,t:number)=>{
      const end=outline.getPoint(ray/60);
      return [root[0]+(end.x-root[0])*t,root[1]+(end.y-root[1])*t,
        .005*Math.sin(ray*Math.PI/3)*Math.sin(t*Math.PI)+.007*t*t];
    };
    for(let ray=0;ray<60;ray++){
      for(let j=0;j<4;j++){
        const a=point(ray,j/4),b=point(ray,(j+1)/4),c=point(ray+1,(j+1)/4);
        membrane.push(...a,...b,...c);
        if(j)membrane.push(...a,...c,...point(ray+1,j/4));
      }
    }
    return membrane;
  }
  const pts: number[] = [];
  for (let i = 0; i < edge.length - 1; i++) pts.push(root[0], root[1], 0, edge[i][0], edge[i][1], 0, edge[i + 1][0], edge[i + 1][1], 0);
  return pts;
}

// A fin in the body's middle plane along its back or belly, from x0 to x1: its base follows the body's outline (from
// edge, a little inside it so no gap shows), and it stands tall(t) out from it, t running 0 to 1 along the base, its
// tips swept back by sweep times their height.
function median(edge: (x: number) => number, x0: number, x1: number, tall: (t: number) => number, sweep: number, steps=8) {
  const pts: number[] = [];
  const at = (k: number) => {
    const t = k / steps;
    const x = x0 + (x1 - x0) * t;
    const base = edge(x) * 0.85;
    const h = tall(t);
    return { x, base, tipX: x - Math.abs(h) * sweep, tip: edge(x) + h };
  };
  for (let k = 0; k < steps; k++) {
    const a = at(k);
    const b = at(k + 1);
    pts.push(a.x, a.base, 0, b.x, b.base, 0, b.tipX, b.tip, 0, a.x, a.base, 0, b.tipX, b.tip, 0, a.tipX, a.tip, 0);
  }
  return pts;
}

// A pair of fins on the flanks: the outline given in x and y, splayed out by spread at its tip and tipped down by droop.
function side(root: number[], outline: number[][], spread: number, droop: number, rays = 0) {
  const pts: number[] = [];
  for (const s of [-1, 1]) {
    const at = (p: number[]) => {
      const far = Math.hypot(p[0] - root[0], p[1] - root[1]) / 0.1;
      return [p[0], p[1] - far * droop * 0.02, s * (0.025 + far * spread)];
    };
    if (rays) {
      // A bowed web with raised rays from the shoulder to the scalloped margin.
      const edge = new THREE.SplineCurve(outline.slice(1).map(([x, y]) => new THREE.Vector2(x, y)));
      const point = (ray: number, t: number) => {
        const end = edge.getPoint(ray / rays);
        const q = at([end.x, end.y]);
        const rib = 0.003 * Math.cos(ray * Math.PI);
        return [root[0] + (q[0] - root[0]) * t, root[1] + (q[1] - root[1] + rib) * t,
          s * (0.025 + (0.015 + rib) * Math.sin(t * Math.PI)) + (q[2] - s * 0.025) * t];
      };
      for (let i = 0; i < rays; i++) {
        for (let j = 0; j < 4; j++) {
          const a = point(i, j / 4), c = point(i + 1, (j + 1) / 4);
          pts.push(...a, ...point(i, (j + 1) / 4), ...c);
          if (j) pts.push(...a, ...c, ...point(i + 1, j / 4));
        }
      }
      continue;
    }
    for (let i = 1; i < outline.length - 1; i++) pts.push(...at(outline[0]), ...at(outline[i]), ...at(outline[i + 1]));
  }
  return pts;
}

// Share the longitudinal seam for smooth normals. Close the open rings at
// the snout and tail with fans, preserving the winding of the flank.
function closeBody(trunk: THREE.BufferGeometry, along: number, round: number) {
  const index = Array.from(trunk.getIndex()!.array, i => i % (round + 1) === round ? i - round : i);
  const tail = along * (round + 1);
  for (let i = 1; i < round - 1; i++) index.push(0, i, i + 1, tail, tail + i + 1, tail + i);
  trunk.setIndex(index);
}

// Kept indexed, so each point of the body is posed once however many triangles share it.
function withFins(trunk: THREE.BufferGeometry, fins: number[][], weld = false) {
  const body = new THREE.BufferGeometry();
  body.setAttribute("position", trunk.getAttribute("position"));
  body.setAttribute("normal", trunk.getAttribute("normal"));
  body.setAttribute("aFin", new THREE.Float32BufferAttribute(new Float32Array(trunk.getAttribute("position").count), 1));
  body.setIndex(trunk.getIndex());
  const parts = [body];
  for (const f of fins) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(f, 3));
    const fin = weld ? mergeVertices(g, 1e-7) : g;
    const n = fin.getAttribute("position").count;
    fin.computeVertexNormals();
    fin.setAttribute("aFin", new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
    if (!weld) fin.setIndex(Array.from({ length: n }, (_, i) => i));
    parts.push(fin);
  }
  return mergeGeometries(parts);
}

// beat is the phase of each fish's tail stroke, effort how hard it is swimming (0 hanging still, 1 flat out), and curve
// how much its body curls into a turn.
// Seconds each school swims before it is first shown, to settle into its shape.
const WARM = 4;
const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const visitPass = new THREE.Vector3();
// Where a visiting school swirls: a couple of metres in front of the eye's start and a little above it.
const VISIT = [1.9, 1.8, 5.0];
const scratchLoop = new THREE.Vector3();
// Reused by every school's step, so a frame of swimming makes no garbage.
const leadAt = new THREE.Vector3();
const aheadAt = new THREE.Vector3();
const towardFish = new THREE.Vector3();

type Fish = {
  kind: Kind;
  count: number;
  position: Float32Array;
  velocity: Float32Array;
  heading: Float32Array;
  slot: Float32Array;
  home: Float32Array;
  size: Float32Array;
  beat: Float32Array;
  effort: Float32Array;
  curve: Float32Array;
};

// The basin has no kelp columns to steer around. Four solitary sharks cruise at
// different depths, with two loose groups of large jacks crossing against them.
const basinSchools: School[] = [{ kind: "farshark", count: 4 }, { kind: "farjack", count: 12 }];

class Shoal {
  fish: Fish;
  time = 0;
  phase: number;
  // Whether this school comes by the eye's start, and how long the forest has been on screen.
  visit: boolean;
  seen = 0;
  private random: () => number;
  constructor(school: School, seed: number, visit = false, readonly basin = false) {
    this.visit = visit;
    const kind = KINDS[school.kind];
    const random = (this.random = lehmer(seed));
    const n = school.count;
    const fish: Fish = {
      kind,
      count: n,
      position: new Float32Array(n * 3),
      velocity: new Float32Array(n * 3),
      heading: new Float32Array(n * 3),
      slot: new Float32Array(n * 3),
      home: new Float32Array(n * 3),
      size: new Float32Array(n),
      beat: new Float32Array(n),
      effort: new Float32Array(n),
      curve: new Float32Array(n)
    };
    this.phase = random() * 10;
    for (let i = 0; i < n; i++) {
      // A place in the school: in a squashed ball, thicker in the middle.
      const d = new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).normalize().multiplyScalar(Math.cbrt(random()) * kind.spread);
      fish.slot.set([d.x, d.y, d.z], i * 3);
      const a = random() * Math.PI * 2;
      const r = kind.reach ? kind.reach * (0.6 + random() * 0.4) : 2 + random() * 9;
      const hx = Math.cos(a) * r + (kind.centre?.[0] ?? 0);
      const hz = Math.sin(a) * r - 1 + (kind.centre?.[1] ?? 0);
      const hy = floorAt(hx, hz) + kind.height[0] + random() * (kind.height[1] - kind.height[0]);
      fish.home.set([hx, hy, hz], i * 3);
      fish.position.set([hx, hy, hz], i * 3);
      fish.heading.set([1, 0, 0], i * 3);
      fish.size[i] = kind.size[0] + random() * (kind.size[1] - kind.size[0]);
      fish.beat[i] = random() * Math.PI * 2;
    }
    this.fish = fish;
    if (basin) {
      for (let i = 0; i < n; i++) fish.size[i] = kind.shape === "shark" ? 3.6 + random() * 1.3 : 1.25 + random() * 0.7;
      this.cruise(0);
    } else {
      for (let k = 0; k < WARM * 30; k++) this.step(1 / 30, []);
    }
  }

  // Oval tracks parallel to the lip. Their inshore legs run broadside to
  // the diver. Differentiate the track for continuous heading through turns.
  private cruise(delta: number) {
    const f = this.fish;
    const shark = f.kind.shape === "shark";
    for (let i = 0; i < f.count; i++) {
      const j = i * 3;
      const lane = shark ? i : Math.floor(i / 6);
      const omega = shark ? 0.064 + lane * 0.004 : -0.097;
      const a = this.time * omega + (shark ? lane * Math.PI / 2 : lane * Math.PI + (i % 6) * 0.18);
      const span = shark ? 18 + lane : 15 + f.slot[j] * 0.28;
      const radius = shark ? 7 : 6;
      const along = (shark ? 55 + lane : 54 + f.slot[j + 2] * 0.24) - radius * Math.cos(a);
      const across = span * Math.sin(a);
      const rise = 1.6 * a + (shark ? i * 0.7 : lane);
      const y = (shark ? -5.8 - 4.3 * lane : -8.7 - 7 * lane + (i % 2 ? 0.58 : -0.58) + f.slot[j + 1] * 0.14) + Math.sin(rise);
      f.position[j] = shelfStart.x + along * shelfSin + across * shelfCos;
      f.position[j + 1] = y;
      f.position[j + 2] = shelfStart.z - along * shelfCos + across * shelfSin;
      const forward = radius * Math.sin(a) * omega, lateral = span * Math.cos(a) * omega;
      const vertical = 1.6 * Math.cos(rise) * omega;
      const speed = Math.hypot(forward, lateral, vertical);
      f.heading[j] = (forward * shelfSin + lateral * shelfCos) / speed;
      f.heading[j + 1] = vertical / speed;
      f.heading[j + 2] = (-forward * shelfCos + lateral * shelfSin) / speed;
      f.curve[i] = omega ** 3 * span * radius * 0.4 / (speed * speed);
      f.effort[i] = 0.35 + 0.28 * speed;
      f.beat[i] += delta * Math.PI * 2 * (0.25 + speed / f.size[i]);
    }
  }

  // Where the leader is: a slow loop through the forest, rising and falling.
  leader(t: number, out: THREE.Vector3) {
    const o = this.fish.kind.orbit ?? 1;
    const s = (0.05 * this.fish.kind.speed) / o;
    const a = t * s + this.phase;
    if (this.visit) {
      // A visit: four seconds after the forest is on screen, and again every minute and a quarter, the school leaves its
      // loop, comes right up in front of the eye's start and swirls there, a couple of metres off, then goes back.
      // Timed from when the forest is shown, not from its first frame, which may come long before behind the loader.
      const since = (((this.seen + t - this.time - 4) % 75) + 75) % 75;
      const w = ease(0, 4, since) * (1 - ease(19, 25, since));
      if (w > 0) {
        const turn = since * 0.38;
        const pass = visitPass.set(VISIT[0] + Math.cos(turn) * 1.1, VISIT[1] + Math.sin(turn * 1.3) * 0.3, VISIT[2] + Math.sin(turn) * 0.7);
        const loop = this.loop(a, o, scratchLoop);
        return out.copy(loop).lerp(pass, w);
      }
    }
    return this.loop(a, o, out);
  }

  private loop(a: number, o: number, out: THREE.Vector3) {
    const [cx, cz] = this.fish.kind.centre ?? [0, 0];
    return out.set(
      (Math.cos(a) * 6 + Math.sin(a * 2.3) * 1.5) * o + cx,
      (this.fish.kind.height[0] + this.fish.kind.height[1]) / 2 + Math.sin(a * 1.7) * 1.2,
      (Math.sin(a) * 4.5 + Math.cos(a * 1.3) * 1.5) * o - 1 + cz
    );
  }

  step(delta: number, stirs: Stir[], diver?: THREE.Vector3) {
    if (!(delta > 1e-5)) return;
    this.time += delta;
    if (this.basin) return this.cruise(delta);
    const f = this.fish;
    const k = f.kind;
    const lead = this.leader(this.time, leadAt);
    const ahead = this.leader(this.time + 0.5, aheadAt).sub(lead);
    // How the leader is going, for each fish to match.
    const lvx = ahead.x / 0.5;
    const lvy = ahead.y / 0.5;
    const lvz = ahead.z / 0.5;
    const turn = Math.atan2(ahead.z, ahead.x);
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const toP = towardFish;
    for (let i = 0; i < f.count; i++) {
      const o = i * 3;
      let tx: number;
      let ty: number;
      let tz: number;
      // The speed it would like to be going: the school's, or along its own wandering path.
      let wx = lvx;
      let wy = lvy;
      let wz = lvz;
      if (k.solo) {
        // Its own patch, wandered slowly round.
        const rate = 0.15 * k.speed;
        const w = this.time * rate + i * 7.1;
        tx = f.home[o] + Math.sin(w) * 1.2;
        ty = f.home[o + 1] + Math.sin(w * 0.7) * 0.3;
        tz = f.home[o + 2] + Math.cos(w * 1.3) * 1.2;
        wx = Math.cos(w) * 1.2 * rate;
        wy = Math.cos(w * 0.7) * 0.21 * rate;
        wz = -Math.sin(w * 1.3) * 1.56 * rate;
      } else {
        const sx = f.slot[o];
        const sz = f.slot[o + 2];
        const w = this.time * 0.6 + i;
        tx = lead.x + sx * c - sz * s + Math.sin(w) * 0.15;
        ty = lead.y + f.slot[o + 1] + Math.sin(w * 1.3) * 0.1;
        tz = lead.z + sx * s + sz * c + Math.cos(w * 0.9) * 0.15;
      }
      const px = f.position[o];
      const py = f.position[o + 1];
      const pz = f.position[o + 2];
      // Steered to match that speed while easing toward its place: well damped, so a fish swims steadily along with its
      // school instead of springing at a point and swinging its head about round it.
      let ax = (tx - px) * 0.9 + (wx - f.velocity[o]) * 1.6;
      let ay = (ty - py) * 0.9 + (wy - f.velocity[o + 1]) * 1.8;
      let az = (tz - pz) * 0.9 + (wz - f.velocity[o + 2]) * 1.6;
      if (diver) {
        toP.set(px-diver.x, py-diver.y, pz-diver.z);
        const distance = toP.length();
        const reach = 2.4 + Math.min(1, f.size[i]);
        if (distance < reach) {
          const escape = 18 * (1-distance/reach) ** 2 / Math.max(.01,distance);
          ax += toP.x * escape;
          ay += toP.y * escape * .65;
          az += toP.z * escape;
        }
      }
      // Away from the pointer's line through the water, and from bursts.
      for (const st of stirs) {
        const fade = Math.exp(-st.age * 2);
        if (st.burst > 0) {
          toP.set(px - st.at.x, py - st.at.y, pz - st.at.z);
        } else {
          toP.set(px - st.origin.x, py - st.origin.y, pz - st.origin.z);
          const along = toP.dot(st.dir);
          if (along <= 0) continue;
          toP.addScaledVector(st.dir, -along);
        }
        const d = toP.length() + 1e-3;
        const reach = st.burst > 0 ? 2.2 : 1.1;
        if (d < reach) {
          const push = (14 * fade * (1 - d / reach)) / d;
          ax += toP.x * push;
          ay += toP.y * push * 0.5;
          az += toP.z * push;
        }
      }
      // Round the kelp, not through it: near a plant's stipes at this height, pushed out from their middle, harder the
      // closer, and whatever of its speed heads inward taken away, so it slides round the outside.
      if (kelpColumns.plants) {
        const band = bandOf(py);
        const cols = kelpColumns.data;
        for (let pl = 0; pl < kelpColumns.plants; pl++) {
          const at = (pl * BANDS + band) * 4;
          const spread = cols[at + 2];
          if (spread < 0) continue;
          const dx = px - cols[at];
          const dz = pz - cols[at + 1];
          const reach = spread + 0.3 + f.size[i];
          const d2 = dx * dx + dz * dz;
          if (d2 > reach * reach) continue;
          const d = Math.sqrt(d2) + 1e-4;
          const push = (10 * (1 - d / reach)) / d;
          ax += dx * push;
          az += dz * push;
          const inward = (f.velocity[o] * dx + f.velocity[o + 2] * dz) / d;
          if (inward < 0) {
            ax -= (dx / d) * inward * 4;
            az -= (dz / d) * inward * 4;
          }
        }
      }
      let vx = f.velocity[o] + ax * delta;
      let vy = f.velocity[o + 1] + ay * delta;
      let vz = f.velocity[o + 2] + az * delta;
      const speed = Math.hypot(vx, vy, vz);
      const most = k.speed * 3.5;
      if (speed > most) {
        vx *= most / speed;
        vy *= most / speed;
        vz *= most / speed;
      }
      f.velocity[o] = vx;
      f.velocity[o + 1] = vy;
      f.velocity[o + 2] = vz;
      const nx = px + vx * delta;
      let ny = py + vy * delta;
      const nz = pz + vz * delta;
      ny = Math.min(SURFACE - 0.4, Math.max(floorAt(nx, nz) + 0.25, ny));
      f.position[o] = nx;
      f.position[o + 1] = ny;
      f.position[o + 2] = nz;
      // The tail beats as fast as the fish is going: a body length and a half a stroke, never quite still, so a fish
      // hanging in the water only fans gently and one dashing off thrashes. Effort eases, so strokes never jerk.
      const size = f.size[i];
      const lengths = speed / size;
      const want = Math.min(1, 0.15 + lengths / 2.5);
      f.effort[i] += (want - f.effort[i]) * (1 - Math.exp(-delta * 3));
      f.beat[i] = (f.beat[i] + delta * Math.PI * 2 * Math.min(8, 0.6 + lengths * 0.9)) % (Math.PI * 200);
      const was0 = f.heading[o];
      const was2 = f.heading[o + 2];
      // Turn toward where it is going, gently, and stay level.
      if (speed > 0.02) {
        const h = 1 - Math.exp(-delta * 5);
        let hx = f.heading[o] + (vx / speed - f.heading[o]) * h;
        let hy = f.heading[o + 1] + ((vy / speed) * 0.5 - f.heading[o + 1]) * h;
        let hz = f.heading[o + 2] + (vz / speed - f.heading[o + 2]) * h;
        const l = Math.hypot(hx, hy, hz) || 1;
        hx /= l;
        hy /= l;
        hz /= l;
        f.heading[o] = hx;
        f.heading[o + 1] = hy;
        f.heading[o + 2] = hz;
      }
      // Curled into the turn by how fast it is turning.
      const yaw = (was2 * f.heading[o] - was0 * f.heading[o + 2]) / delta;
      const curl = Math.max(-0.5, Math.min(0.5, yaw * 0.12));
      f.curve[i] += (curl - f.curve[i]) * (1 - Math.exp(-delta * 6));
    }
  }
}

export function Fishes({ schools, active, seed, avoidDiver=false }: { schools: School[]; active: boolean; seed: number; avoidDiver?:boolean }) {
  // Full detail for the big fish; the small and the far, a few pixels long, are drawn with fewer rings.
  const shapes = useMemo(() => ({
    fish: fishShape(30, 16, avoidDiver),
    shark: sharkShape(34,16,avoidDiver),
    small: fishShape(22, 12),
    tiny: fishShape(14, 8, avoidDiver),
    far: sharkShape(16, 8, avoidDiver),
    closeShark: avoidDiver ? sharkShape(96, 48, true) : null,
    closeFish: avoidDiver ? fishShape(72, 40, true) : null
  }), [avoidDiver]);
  const built = useMemo(
    () =>
      (avoidDiver ? schools.concat(basinSchools) : schools).map((school, n) => {
        // The first school of sardines comes by the eye's start.
        const shoal = new Shoal(school, seed * 31 + n * 977 + 5, n === schools.findIndex((s) => s.kind === "sardine"), n >= schools.length);
        const kind = shoal.fish.kind;
        const far = !!kind.centre;
        const small = kind.size[1] < 0.45 || far;
        // The far ones, a few pixels long, coarse; small fish near enough to come by the eye, finer.
        const shark = kind.shape === "shark";
        const shape = shark ? (far || avoidDiver ? shapes.far : shapes.shark)
          : far || avoidDiver ? shapes.tiny : small ? shapes.small : shapes.fish;
        // Each fish's own seed (its fins' rhythm, its hue), kept with it when the fish in view are packed to the front.
        const seeds = new Float32Array(school.count);
        for (let i = 0; i < school.count; i++) seeds[i] = Math.random() * 100;
        // How far any point of a fish reaches from its middle, per metre of its length: the shape's own extent, made deep
        // as the kind is, its sides swung out by the tail's beat and its turns (posed(), below).
        let rx = 0;
        let ry = 0;
        let rz = 0;
        const shapePoints = shape.getAttribute("position");
        for (let i = 0; i < shapePoints.count; i++) {
          rx = Math.max(rx, Math.abs(shapePoints.getX(i)));
          ry = Math.max(ry, Math.abs(shapePoints.getY(i)));
          rz = Math.max(rz, Math.abs(shapePoints.getZ(i)));
        }
        const reach = Math.hypot(rx, ry * kind.deep, rz * 1.4 + 0.4);

        const A = attribute("aAt", "vec4") as any;
        const H = attribute("aFacing", "vec4") as any;
        // Swims by a wave running down the body to the tail, as hard and as fast as the fish is going (the beat's phase
        // and strength come from the processor), and curls into its turns.
        const fin = attribute("aFin", "float") as any;
        const S = attribute("aSwim", "vec4") as any;
        const posed = (p: any, n: any) => {
          // How far back along the body, 0 at the snout and 1 at the root of the tail, and on into the tail fin.
          const back = float(0.5).sub(p.x).div(0.86).clamp(0, 1.25) as any;
          // The wave runs back down the body about a body length long, barely moving the head, swelling sharply toward the
          // tail, which sways about a tenth of a length each way at full effort; the tail fin follows the bend on through.
          const envelope = back.mul(back).mul(0.85).add(back.mul(0.1)).add(0.05) as any;
          const beat = sin(S.x.sub(back.mul(5.6))) as any;
          const bend = beat
            .mul(envelope)
            .mul(S.y.mul(0.11))
            .add(S.z.mul(p.x.sub(0.1).mul(p.x.sub(0.1)))) as any;
          // The paired fins row in and out from the flanks, hardest when the fish hangs still and holds its place by them.
          const row = float(1.15).sub(S.y) as any;
          const out = fin.mul(smoothstep(0.02, 0.05, abs(p.z))).mul(
            sin(sea.clock.mul(3.1).add(H.w.mul(2)))
              .mul(row)
              .mul(shark ? 0.08 : 0.35)
          ) as any;
          const local = vec3(p.x, p.y.mul(kind.deep), p.z.mul(out.add(1)).add(bend)) as any;
          const f = normalize(H.xyz.add(vec3(1e-4, 0, 0))) as any;
          const level = normalize(vec3(f.z.negate(), 0, f.x).add(vec3(0, 0, 1e-4))) as any;
          // Leaning a little into its turns.
          const roll = S.z.mul(-0.9).clamp(-0.35, 0.35) as any;
          const flat = level.cross(f) as any;
          const side = level.mul(cos(roll)).add(flat.mul(sin(roll))) as any;
          const up = side.cross(f) as any;
          const turned = f.mul(local.x).add(up.mul(local.y)).add(side.mul(local.z)) as any;
          const nl = vec3(n.x, n.y.div(kind.deep), n.z) as any;
          return { position: A.xyz.add(turned.mul(A.w)), normal: normalize(f.mul(nl.x).add(up.mul(nl.y)).add(side.mul(nl.z))) };
        };
        const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.35 + (1 - kind.shine) * 0.4, metalness: 0, side: THREE.DoubleSide });
        const swum = posed(positionGeometry, attribute("normal", "vec3"));
        material.positionNode = swum.position;
        const normal = varying(swum.normal) as any;
        material.normalNode = transformNormalToView(normal) as any;
        const local = varying(positionGeometry) as any;
        const finned = varying(fin) as any;
        // An eye, dark with a pale ring, and the curve of the gill cover behind it, darker; a shark's slits instead.
        const eyeAt = shark ? vec3(0.42, 0.014, 0) : vec3(0.405, 0.024, 0);
        const eyeSize = shark ? 0.008 : 0.015;
        const fromEye = local.xy.sub(eyeAt.xy).length() as any;
        const side = smoothstep(0.004, 0.012, abs(local.z)).mul(finned.oneMinus()) as any;
        const pupil = smoothstep(eyeSize * 0.62, eyeSize * 0.5, fromEye).mul(side) as any;
        const ring = smoothstep(eyeSize, eyeSize * 0.85, fromEye)
          .mul(side)
          .sub(pupil)
          .max(0) as any;
        const gill = shark
          ? smoothstep(0.003, 0.0015, abs(local.x.sub(0.3).mod(0.016).sub(0.008)))
              .mul(smoothstep(0.34, 0.33, local.x))
              .mul(smoothstep(0.25, 0.26, local.x))
              .mul(smoothstep(0.03, 0.02, abs(local.y)))
          : smoothstep(0.004, 0.0015, abs(local.x.sub(float(0.335).sub(local.y.mul(local.y).mul(6))))).mul(smoothstep(0.075, 0.05, abs(local.y)));
        // Scales on a bony fish: rows of them, each row set half a scale over, each scale's rounded edge lying back
        // toward the tail, a little darker, and its face catching the light. Only drawn where a fish is big enough on
        // screen for them to show, so far ones never shimmer.
        const scaled = shark
          ? float(1)
          : (() => {
              const sy = local.y.mul(52) as any;
              const row = sy.floor() as any;
              const sx = local.x.mul(44).add(row.mod(2).mul(0.5)) as any;
              const cell = vec3(sx.fract(), sy.fract(), 0) as any;
              const d = cell.xy
                .sub(vec3(1, 0.5, 0).xy)
                .mul(vec3(1, 1.15, 0).xy)
                .length() as any;
              const edge = smoothstep(0.78, 0.92, d).mul(smoothstep(1.05, 0.95, d)) as any;
              const face = smoothstep(0.95, 0.2, d).mul(0.08) as any;
              const close = smoothstep(9, 3, positionWorld.sub(cameraPosition).length().div(A.w))
                .mul(finned.oneMinus())
                .mul(smoothstep(0.42, 0.36, local.x)) as any;
              return float(1).add(face.sub(edge.mul(0.22)).mul(close));
            })();
        let skin = kind.tone(local.x, local.y, local.z, H.w.fract()).mul(scaled) as any;
        if (avoidDiver && shark) {
          // Countershading wraps around the jaw and flanks; broken dorsal saddles and
          // a curved mouth seam resolve as the animal passes within a few body lengths.
          const range = positionWorld.sub(cameraPosition).length().div(A.w.max(0.001));
          const close = smoothstep(2, 10, range).oneMinus();
          const mottling = mx_noise_float(local.mul(vec3(20, 43, 25)).add(H.w));
          const back = smoothstep(-0.032, 0.027, local.y.add(mottling.mul(0.008)));
          const saddles = smoothstep(0.2, 0.85, cos(local.x.mul(40).add(mottling.mul(1.8)))).mul(back);
          const mouthY = local.x.sub(0.403).pow2().mul(2.9).sub(0.018);
          const mouth = smoothstep(0.0013, 0.0042, abs(local.y.sub(mouthY))).oneMinus()
            .mul(smoothstep(0.357, 0.376, local.x)).mul(smoothstep(0.447, 0.478, local.x).oneMinus()).mul(side);
          skin = mix(color("#c1c9be"), color("#546360"), back)
            .mul(float(1).sub(saddles.mul(0.2)).add(mottling.mul(close).mul(0.08)))
            .mul(float(1).sub(mouth.mul(close).mul(0.8)));
        }
        // Fins paler and a little see-through at their edges.
        const body = mix(skin, skin.mul(0.8).add(0.04), finned.mul(0.6)) as any;
        const tone = mix(mix(body.mul((gill as any).mul(-0.35).add(1)), color("#d8d0b0").mul(skin.add(0.3)), ring.mul(0.6)), color("#050505"), pupil) as any;
        // Beyond a few body lengths the basin fish read primarily in silhouette.
        // Keep the water extinction intact and let the skin resolve on approach.
        const reflectance = shoal.basin
          ? mix(float(1), float(0.09), smoothstep(5, 14, positionWorld.sub(cameraPosition).length()))
          : float(1);
        const albedo = shoal.basin ? tone.mul(reflectance) : tone;
        material.colorNode = albedo;
        // Silver sides flash as a fish turns its flank to the light.
        const V = normalize(cameraPosition.sub(positionWorld)) as any;
        const flash = pow(max(normal.dot(normalize(V.add(sea.toSun))), 0), 12)
          .mul(kind.shine)
          .mul(sea.power)
          .mul(0.4) as any;
        const sheen = sea.sun.mul(flash).add(haze(normal).mul(kind.shine * 0.25));
        underSea(material, albedo, { normal, caustics: false, through: albedo.mul(finned).mul(0.08), extra: shoal.basin ? sheen.mul(reflectance) : sheen });
        const batch = (profile: THREE.BufferGeometry) => {
          const geometry = new THREE.InstancedBufferGeometry();
          for (const name of ["position", "normal", "aFin"]) geometry.setAttribute(name, profile.getAttribute(name));
          geometry.setIndex(profile.getIndex());
          const channel = (name: string) => {
            const attr = new THREE.InstancedBufferAttribute(new Float32Array(school.count * 4), 4);
            geometry.setAttribute(name, attr);
            return attr;
          };
          const at = channel("aAt"), facing = channel("aFacing"), swim = channel("aSwim");
          geometry.instanceCount = 1;
          const mesh = new THREE.Mesh(geometry, material);
          mesh.frustumCulled = false;
          return { mesh, geometry, at, facing, swim, count: 0, warmed: false };
        };
        const closeProfile = shark ? shapes.closeShark : shapes.closeFish;
        const batches = [batch(shape)];
        if (closeProfile) batches.push(batch(shark ? shapes.shark : shapes.fish),batch(closeProfile));
        return { shoal, material, batches, seeds, reach, close: new Uint8Array(school.count) };
      }),
    [schools, shapes, seed, avoidDiver]
  );
  useDispose(...Object.values(shapes), ...built.flatMap((b) => [b.material, ...b.batches.map(batch => batch.geometry)]));

  // Stepped and sent once the eye is placed for the frame (see cull.ts): only the fish that may be in view are packed to
  // the front of the buffers and drawn. Each dive LOD warms once, then skips empty draws and uploads.
  const camera = useThree((state) => state.camera);
  useFrame((_, raw) => {
    if (!active) return;
    const delta = Math.min(raw, 1 / 20);
    const live = scenePhase.current === "live";
    look(camera);
    for (const { shoal, batches, close, seeds, reach } of built) {
      if (live) shoal.seen += delta;
      shoal.step(delta, stirs, avoidDiver ? camera.position : undefined);
      const f = shoal.fish;
      for (const batch of batches) batch.count = 0;
      for (let i = 0; i < f.count; i++) {
        const x = f.position[i * 3], y = f.position[i * 3 + 1], z = f.position[i * 3 + 2];
        if (!seen(x, y, z, f.size[i] * reach)) continue;
        if (batches.length > 1) {
          const size = shoal.basin ? Math.min(1, f.size[i]) : f.size[i];
          const nearRange = Math.max(1.6, size * 11) * (close[i] === 2 ? 1.16 : 1);
          const midRange = Math.max(4, size * 24) * (close[i] > 0 ? 1.16 : 1);
          const dx = x - camera.position.x, dy = y - camera.position.y, dz = z - camera.position.z;
          const squared=dx*dx+dy*dy+dz*dz;
          close[i]=squared<nearRange*nearRange?2:squared<midRange*midRange?1:0;
        }
        const batch = batches[close[i]];
        const a = batch.at.array, h = batch.facing.array, w = batch.swim.array;
        const o = batch.count++ * 4;
        w[o] = f.beat[i];
        w[o + 1] = f.effort[i];
        w[o + 2] = f.curve[i];
        a[o] = f.position[i * 3];
        a[o + 1] = f.position[i * 3 + 1];
        a[o + 2] = f.position[i * 3 + 2];
        a[o + 3] = f.size[i];
        h[o] = f.heading[i * 3];
        h[o + 1] = f.heading[i * 3 + 1];
        h[o + 2] = f.heading[i * 3 + 2];
        h[o + 3] = seeds[i];
      }
      for (const batch of batches) {
        const { at, facing, swim, geometry, count, mesh } = batch;
        if (avoidDiver) {
          mesh.visible = count > 0 || !batch.warmed;
          if (!mesh.visible) continue;
          batch.warmed = true;
        }
        if (count === 0) at.array[3] = 0;
        sendFirst(at, count);
        sendFirst(facing, count);
        sendFirst(swim, count);
        geometry.instanceCount = Math.max(1, count);
      }
    }
  }, CULL);

  return (
    <>
      {built.flatMap((b) => b.batches.map(({ mesh }) => <primitive key={mesh.uuid} object={mesh} />))}
    </>
  );
}

// Jellyfish drifting in the water column: a pulsing bell, glowing faintly at its rim, trailing fine tentacles.
export function Jellies({ count }: { count: number }) {
  const { mesh, material } = useMemo(() => {
    const random = lehmer(6061);
    const bell = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
    const strands: THREE.BufferGeometry[] = [bell];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const pts: number[] = [];
      const segs = 12;
      const r = 0.85;
      for (let s = 0; s < segs; s++) {
        const y0 = -(s / segs) * 3.2;
        const y1 = -((s + 1) / segs) * 3.2;
        const w = 0.03;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        pts.push(x - w, y0, z, x + w, y0, z, x + w, y1, z, x - w, y0, z, x + w, y1, z, x - w, y1, z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      g.computeVertexNormals();
      strands.push(g);
    }
    const shape = merge(strands);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", shape.getAttribute("position"));
    geometry.setAttribute("normal", shape.getAttribute("normal"));
    const at: number[] = [];
    for (let i = 0; i < count; i++) {
      const a = random() * Math.PI * 2;
      const r = 1.5 + random() * 10;
      at.push(Math.cos(a) * r, 2.5 + random() * 4.5, Math.sin(a) * r - 1, 0.07 + random() * 0.12);
    }
    geometry.setAttribute("aAt", new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    geometry.instanceCount = count;
    shape.dispose();
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const A = attribute("aAt", "vec4") as any;
    const p = positionGeometry as any;
    const t = sea.clock as any;
    const seed = A.x.mul(13.1).add(A.z.mul(7.7)) as any;
    const pulse = sin(t.mul(1.6).add(seed)) as any;
    const isBell = p.y.greaterThan(-0.01).select(1, 0) as any;
    // The bell squeezes and opens; the tentacles trail and wave below.
    const squeeze = float(1).sub(pulse.mul(0.12).mul(isBell)) as any;
    const trail = p.y.negate().max(0) as any;
    const wave = (vec3 as any)(
      (sin as any)(t.mul(0.9).add(seed).add(trail.mul(1.6)))
        .mul(trail)
        .mul(0.12),
      0,
      (cos as any)(t.mul(0.7).add(seed).add(trail.mul(1.3)))
        .mul(trail)
        .mul(0.12)
    ) as any;
    const local = vec3(p.x.mul(squeeze), p.y.mul(isBell.mul(pulse.mul(0.15).add(0.85)).add(isBell.oneMinus())), p.z.mul(squeeze)).add(wave) as any;
    const drift = vec3(sin(t.mul(0.05).add(seed)).mul(1.5), sin(t.mul(0.08).add(seed.mul(1.3))).mul(0.8), cos(t.mul(0.04).add(seed)).mul(1.5)) as any;
    const centre = A.xyz.add(drift) as any;
    material.positionNode = centre.add(local.mul(A.w)) as any;
    const shell = varying(p) as any;
    material.colorNode = Fn(() => {
      const rim = smoothstep(0.3, 0.05, shell.y).mul(isBell) as any;
      const body = isBell.mul(0.25).add(rim.mul(0.9)).add(isBell.oneMinus().mul(0.35)) as any;
      const tint = mix(color("#ff9ad8"), color("#8ad8ff"), (mx_noise_float(centre.mul(0.3)) as any).mul(0.5).add(0.5)) as any;
      const d = positionWorld.sub(cameraPosition).length() as any;
      const lit = sea.shallow
        .mul(0.4)
        .add(sea.sun.mul(sea.power).mul(0.1))
        .add(tint.mul(sea.glow.mul(0.6).add(0.1)))
        .add(tint.mul(stirred(centre).mul(4))) as any;
      return vec4(lit.mul(body).mul(through(d)).mul(0.6), 1);
    })() as any;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return { mesh, material };
  }, [count]);
  useDispose(mesh.geometry, material);
  return <primitive object={mesh} />;
}
