"use client";

import { useMemo } from "react";
import { Fn, attribute, cameraPosition, float, fwidth, length, max, mix, mod, normalize, positionGeometry, sin, cos, smoothstep, varying, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { useDispose } from "../shared/engine/dispose";
import { lehmer } from "../shared/engine/random";
import type { Stone } from "./floor";
import { floorAt } from "./kelp";
import { shelfFloor, shelfPoint } from "./shelf";
import { SURFACE, abyss, sea, through } from "./water";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL's node types do not model every operator. */

// Bubbles: threads of them rising from cracks in the rocks, coming in puffs and stopping a while, each bubble wobbling
// as it goes, growing as the water above it thins, carried off by the current and gone at the surface. All of it on the
// graphics card: every bubble's place is worked out from the time, nothing kept or sent each frame. Each writes depth, so
// it stays sharp where it is in focus rather than blurred with the water behind it.

const PER = 120;
// Where the eye starts, and the level way it looks from there.
const START = [0.9, 7.6];
const LOOK = (() => {
  const x = 2.9 - 0.9;
  const z = 1.5 - 7.6;
  const l = Math.hypot(x, z);
  return [x / l, z / l];
})();

export function Bubbles({ stones, fine, dive=false }: { stones: Stone[]; fine: number; dive?:boolean }) {
  const { mesh, material } = useMemo(() => {
    const random = lehmer(4409);
    // From the tops of rocks in front of the start, where they are seen.
    const near = stones.filter((s) => s.size > 0.5 && Math.hypot(s.x - 0.5, s.z - 2) < 10 && s.z < 6.5);
    const sources: number[] = [];
    for (let i = 0, n = Math.min(near.length, Math.round(10 * fine)); i < n; i++) {
      const s = near.splice(Math.floor(random() * near.length), 1)[0];
      const a = random() * Math.PI * 2;
      sources.push(s.x + Math.cos(a) * s.size * 0.2, s.y + s.size * 0.6, s.z + Math.sin(a) * s.size * 0.2, random() * 100);
    }
    // More from the floor far off to the left and right of the start view, so they rise at the sides of the picture too.
    const wide = Math.round(6 * fine);
    for (let i = 0; i < wide; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const ahead = 10 + random() * 5;
      const across = side * (6 + random() * 3.5);
      const x = START[0] + LOOK[0] * ahead - LOOK[1] * across;
      const z = START[1] + LOOK[1] * ahead + LOOK[0] * across;
      sources.push(x, floorAt(x, z) + 0.05, z, random() * 100);
    }
    if (dive) {
      // Vents along the approach and on both sides of the descent. Root each on its
      // actual terrace, including where the bottom is well below the original bed.
      for (const [along, across] of [[18, -2.5], [24, 4], [28, -5], [36, 6], [39, -6], [42, 2.7], [46, -10], [51, 12]]) {
        const { x, z } = shelfPoint(along, across);
        sources.push(x, shelfFloor(x, z) + .04, z, random() * 100);
      }
    }
    const streams = sources.length / 4;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const from: number[] = [];
    const own: number[] = [];
    for (let i = 0; i < streams; i++)
      for (let j = 0; j < PER; j++) {
        from.push(sources[i * 4], sources[i * 4 + 1], sources[i * 4 + 2], sources[i * 4 + 3]);
        // Size, how fast it rises (the big ones faster), where it is in its rise, and its own wobble.
        const size = 0.008 + random() ** 3 * 0.026;
        const speed = 0.24 + size * 7 + random() * 0.04;
        const period = dive ? (SURFACE - sources[i * 4 + 1]) / speed : 100;
        own.push(size, speed, random() * period, random() * 100);
      }
    geometry.setAttribute("aFrom", new THREE.InstancedBufferAttribute(new Float32Array(from), 4));
    geometry.setAttribute("aOwn", new THREE.InstancedBufferAttribute(new Float32Array(own), 4));
    geometry.instanceCount = streams * PER;

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: true, blending: THREE.AdditiveBlending, alphaTest: 0.5 });
    const F = attribute("aFrom", "vec4") as any;
    const O = attribute("aOwn", "vec4") as any;
    const t = sea.clock as any;
    const tall = float(SURFACE).sub(F.y) as any;
    const rise = tall.div(O.y) as any;
    const age = mod(t.add(O.z), rise) as any;
    const up = age.mul(O.y) as any;
    // A stream puffs and rests: a bubble let go while it rests is never drawn.
    const born = t.sub(age) as any;
    const on = smoothstep(-0.25, 0.15, sin(born.mul(0.21).add(F.w)).mul(0.6).add(sin(born.mul(0.83).add(F.w.mul(1.7))).mul(0.4))) as any;
    // Swelling a little as it rises into shallower water, and gone at the surface.
    const size = O.x.mul(up.div(tall).mul(0.5).add(1)).mul(on).mul(smoothstep(tall, tall.sub(0.12), up)).mul(smoothstep(0, 0.05, up)) as any;
    const wobble = O.x.mul(1.6).add(0.01) as any;
    const w = age.mul(O.x.mul(-120).add(8)).add(O.w) as any;
    const centre = vec3(
      F.x.add(sin(w).mul(wobble)).add(sea.drift.x.mul(age)),
      F.y.add(up),
      F.z.add(cos(w.mul(0.8)).mul(wobble)).add(sea.drift.y.mul(age))
    ) as any;
    const toEye = normalize(cameraPosition.sub(centre)) as any;
    const right = normalize(vec3(toEye.z, 0, toEye.x.negate())) as any;
    // Up across the bubble as seen, so the quad's face is toward the eye.
    const upward = normalize(toEye.cross(right)) as any;
    // The bigger ones flatten as they rise, wider than tall.
    const squash = smoothstep(0.02, 0.035, O.x).mul(0.3) as any;
    const g = positionGeometry as any;
    material.positionNode = centre.add(right.mul(g.x.mul(size).mul(squash.add(1)))).add(upward.mul(g.y.mul(size).mul(float(1).sub(squash)))) as any;
    material.colorNode = Fn(() => {
      // A bubble is mostly its silver rim, where light glances off it, with a bright spot from the surface above and
      // a faint one below where the light comes out through it.
      const uv = vec2(g.x, g.y) as any;
      const r = length(uv) as any;
      const disc = smoothstep(1, 0.95, r) as any;
      const rim = smoothstep(0.72, 0.9, r).mul(disc) as any;
      const spot = smoothstep(0.2, 0.06, length(uv.sub(vec2(-0.3, 0.4)))) as any;
      const under = smoothstep(0.3, 0.05, length(uv.sub(vec2(0.15, -0.55)))).mul(0.35) as any;
      const d = length(centre.sub(cameraPosition)) as any;
      const lit = sea.shallow.mul(0.9).add(sea.sun.mul(sea.power).mul(0.22)) as any;
      const shine = rim.mul(0.9).add(spot.mul(1.6)).add(under).add(disc.mul(0.08)) as any;
      // Far ones a speck; near ones not in the eye's face.
      const fade = smoothstep(0.25, 0.7, d) as any;
      return vec4(lit.mul(shine).mul(through(max(d, 0))).mul(fade), 1);
    })() as any;
    // Cut to the round, so each writes depth only where it is and the blur for focus treats it at its own distance.
    material.opacityNode = smoothstep(1, 0.95, vec2(g.x, g.y).length()) as any;
    if (dive) {
      material.blending = THREE.NormalBlending;
      material.depthWrite = false;
      material.alphaTest = .004;
      // Rising gas expands with decreasing pressure. The shared eddy bends the
      // column, then each bubble spirals away at its own rate as the column opens.
      const expansion = tall.add(10).div(tall.sub(up).add(10)).pow(1 / 3);
      const spread = up.mul(.035).min(.56);
      const swirl = up.mul(1.32).sub(t.mul(.32)).add(F.w);
      const turn = w.mul(.17).add(O.w);
      const drift = vec2(sin(swirl), cos(swirl.mul(.7))).mul(spread.mul(.55))
        .add(vec2(sin(turn), cos(turn.mul(.84))).mul(spread));
      const pos = centre.add(vec3(drift.x, 0, drift.y));
      const distance = cameraPosition.sub(pos).length();
      const radius = O.x.mul(expansion).mul(on).mul(smoothstep(0, .08, up))
        .mul(smoothstep(0, .23, tall.sub(up))).mul(smoothstep(.13, .42, distance))
        .mul(float(1).sub(smoothstep(14, 24, distance)));
      const view = cameraPosition.sub(pos).div(distance.max(.0001));
      const horizontal = vec3(view.z, 0, view.x.negate());
      const axis = horizontal.div(horizontal.length().max(.0001));
      const vertical = view.cross(axis);
      // Looking up into a flattened bubble reveals its round underside.
      const flatten = squash.mul(float(1).sub(view.y.mul(view.y)));
      const tilt = flatten.mul(.52).mul(sin(w.mul(.91)));
      const flex = flatten.mul(.35).mul(cos(w.mul(1.7)));
      const wide = flatten.mul(.66).add(1).add(flex);
      const high = float(1).sub(flatten).sub(flex);
      const x = g.x.mul(wide);
      const y = g.y.mul(1.07).mul(high).add(x.mul(tilt));
      material.positionNode = pos.add(axis.mul(x.mul(radius))).add(vertical.mul(y.mul(radius)));

      // Transform just the sky and sun directions at the corners. The fragment
      // only needs their projection in the bubble's tilted tangent frame.
      const sky = varying(vec3(axis.y, vertical.y, view.y)).setInterpolation("flat") as any;
      const sun = varying(vec3(axis.dot(sea.toSun), vertical.dot(sea.toSun), view.dot(sea.toSun))).setInterpolation("flat") as any;
      const profile = varying(vec4(wide, high, tilt, flatten)).setInterpolation("flat") as any;
      const light = varying(through(distance.mul(.64)).mul(float(1).sub(abyss(pos.y).mul(.91)))).setInterpolation("flat") as any;

      const u = g.x, v = g.y.mul(1.07);
      // Dented underside and domed top, with the reflection following the
      // deformed normal. The critical angle for water to air is about 49°.
      const cap = v.add(profile.w.mul(.43).mul(u.mul(u).sub(.30)));
      const rr = u.mul(u).add(cap.mul(cap));
      const front = float(1).sub(rr).max(0).sqrt();
      const dy = cap.div(profile.y);
      const dx = u.add(profile.w.mul(.86).mul(u).mul(cap)).div(profile.x).sub(dy.mul(profile.z));
      const normal = normalize(vec3(dx, dy, front)) as any;
      const ray = normal.mul(normal.z.mul(2)).sub(vec3(0, 0, 1));
      const skyY = ray.dot(sky);
      const pixel = fwidth(rr).clamp(.016, .45);
      const edge = float(1).sub(smoothstep(float(1).sub(pixel), 1, rr));
      const silver = float(1).sub(smoothstep(float(.66).sub(pixel.mul(.4)), float(.66).add(pixel.mul(.4)), normal.z));
      const window = smoothstep(.44, .82, skyY);
      const glint = ray.dot(sun).max(0).pow(76).mul(sea.power);
      const bounce = smoothstep(.78, 1, skyY.negate()).mul(smoothstep(.10, .54, rr)).mul(.28);
      const reflection = mix(sea.deep.mul(.25), sea.shallow.mul(1.26), skyY.mul(.5).add(.5))
        .add(sea.sun.mul(window.mul(.47).add(glint.mul(2.2))).add(vec3(.43, .84, 1).mul(bounce)));
      material.colorNode = reflection.mul(light);
      material.opacityNode = edge.mul(silver.mul(.57).add(glint).add(bounce).add(.026).min(.94));
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    return { mesh, material };
  }, [stones, fine, dive]);
  useDispose(mesh.geometry, material);
  return <primitive object={mesh} />;
}
