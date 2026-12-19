import * as THREE from "three/webgpu";
import { cos, fwidth, max, sin, smoothstep, vec3 } from "three/tsl";
import { mulberry32 } from "../shared/engine/random";

// Pigment islands, tiny pale stinging patches and fine folds travel with
// the rest pose. Roll off their contrast as the projected skin recedes.
export function anemonePigment(base: THREE.Node<"vec3">, local: THREE.Node<"vec3">) {
  const p = local.mul(630);
  const footprint = fwidth(p);
  const contrast = smoothstep(.76, 3.8, max(footprint.x, max(footprint.y, footprint.z))).oneMinus();
  // Warp the high frequencies with a slower tissue fold. Clusters of pale
  // cells fade into the surrounding pigment through a darker basal ring.
  const fold = sin(p.z.mul(.123).add(p.x.mul(.17)).sub(p.y.mul(.085)));
  const vein = sin(p.x.add(p.z.mul(.47)).add(sin(p.y.mul(.32)).mul(1.8)).add(fold));
  const islands = cos(p.z.sub(p.x.mul(.71)).add(fold.mul(2.3))).mul(sin(p.y.add(vein)));
  const colony = fold.mul(.42).add(.58);
  const spots = smoothstep(.74, .98, islands).mul(colony).mul(.56);
  const ring = smoothstep(.38, .68, islands).mul(colony).mul(.21);
  const folds = sin(p.y.mul(1.48).add(vein).sub(p.x.mul(.29)));
  const variation = folds.mul(.095).add(vein.mul(.076)).add(islands.mul(.14)).sub(ring);
  return base.mul(variation.mul(contrast).add(1)).add(vec3(.6,.54,.32).mul(spots.mul(contrast)));
}

// Sample the actual crown mesh. Stratifying by face gives the dense little
// tentacle tips more hairs per unit area than the broad sides of the stalk.
export function bristleLayer(source: THREE.BufferGeometry, count: number, length: number, seed: number, down = false) {
  const rand = mulberry32(seed);
  const { position, normal, color } = source.attributes;
  const faces = (source.index?.count ?? position.count) / 3;
  const points: number[] = [], colors: number[] = [], indices: number[] = [];
  const root = new THREE.Vector3(), axis = new THREE.Vector3(), tint = new THREE.Vector3();
  const scratch = new THREE.Vector3(), side = new THREE.Vector3(), across = new THREE.Vector3();
  const pearl = new THREE.Vector3(1, .89, .66);
  for (let i = 0; i < count; i++) {
    const face = 3 * Math.floor((i + rand()) * faces / count);
    const u = Math.sqrt(rand()), v = rand() * u;
    root.setScalar(0);
    axis.setScalar(0);
    tint.setScalar(0);
    for (let j = 0; j < 3; j++) {
      const k = source.index?.getX(face + j) ?? face + j;
      const w = j === 0 ? 1 - u : j === 1 ? u - v : v;
      root.addScaledVector(scratch.fromBufferAttribute(position, k), w);
      axis.addScaledVector(scratch.fromBufferAttribute(normal, k), w);
      if (color) tint.addScaledVector(scratch.fromBufferAttribute(color, k), w);
    }
    if (root.y < .06 || axis.lengthSq() < .01) continue;
    axis.normalize();
    // Two short cilia for each longer guard filament. The longer hairs
    // bow in a shared current, with local variations in twist and length.
    // The densest short undercoat uses three faces per strand to keep the
    // nearest pass within the same triangle budget as the original fringe.
    const guard = !down && i % 3 === 0;
    const rings = guard ? 3 : 1;
    // Cilia on the same patch of tissue lean and grow together.
    const patch = Math.sin((root.x + root.y * .74) * 1.74 / length) * Math.cos((root.z - root.y) * .82 / length);
    const h = length * (1 + patch * .27) * (down ? .34 + .56 * rand() : guard ? .79 + .43 * rand() : .27 + .37 * rand());
    const radius = length * (down ? .043 + .037 * rand() : guard ? .079 + .027 * rand() : .043 + .029 * rand());
    const bend = h * (.23 + .37 * rand());
    const twist = h * (rand() - .5) * .29;
    side.set(1 + rand() * .5, .12 + rand() * .45, rand() - .24 + patch * .67);
    side.addScaledVector(axis, -side.dot(axis)).normalize();
    across.crossVectors(axis, side);
    const base = points.length / 3;
    // A sheltered strand inherits the shade of the tentacle it grows on.
    const exposure = .46 + .54 * Math.min(1, tint.x + tint.y + tint.z);
    const glint = exposure * (down ? .22 : guard ? .71 : .4) + .14 * rand();
    for (let ring = 0; ring <= rings; ring++) {
      const t = ring / rings, tip = ring === rings;
      const r = tip ? 0 : radius * (ring === 0 ? 1 : ring === 1 ? .59 : .43);
      for (let j = 0; j < (tip ? 1 : 3); j++) {
        const angle = j * Math.PI * 2 / 3;
        scratch.copy(root).addScaledVector(axis, t === 0 ? -radius * .74 : h * t)
          .addScaledVector(side, r * Math.cos(angle) + t * t * bend)
          .addScaledVector(across, r * Math.sin(angle) + t * (1 - t) * twist)
          .toArray(points, points.length);
        if (color) scratch.copy(tint).multiplyScalar(.64 + .36 * t).lerp(pearl, glint * t * t)
          .toArray(colors, colors.length);
      }
      if (ring === 0) continue;
      const first = base + (ring - 1) * 3;
      for (let j = 0; j < 3; j++) {
        const a = first + j, b = first + (j + 1) % 3;
        if (tip) indices.push(a, b, first + 3);
        else indices.push(a, b, a + 3, b, b + 3, a + 3);
      }
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  if (color) mesh.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}
