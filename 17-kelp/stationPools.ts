import * as THREE from "three/webgpu";
import { shelfCos, shelfSin } from "./shelf";

// In station coordinates, shared by the physical lamps and their projected footprints.
export const stationLamps = [
  [-7.2, 1.8], [-7.2, -1.4], [0, -.9], [6.5, -4.9],
  [8.1, 3.4], [8.1, .8], [-.25, -8.4], [0, 4.7]
] as const;
export const poolSpan = 32;

// Bake the stationary light once. The seabed samples this through its own normals
// and albedo so the light follows the relief even as the diver's floor mesh moves.
export function stationPools() {
  const size = 512;
  const values = new Uint8Array(size * size);
  for (const [x,z] of stationLamps) {
    const cx = size * (.5 + (x*shelfCos - z*shelfSin)/poolSpan);
    const cy = size * (.5 + (x*shelfSin + z*shelfCos)/poolSpan);
    const radius = 6 * size / poolSpan;
    for (let y=Math.floor(cy-radius); y<=cy+radius; y++) {
      for (let i=Math.floor(cx-radius); i<=cx+radius; i++) {
        const d2 = ((i+.5-cx)**2 + (y+.5-cy)**2) * (poolSpan/size)**2;
        // Hot core plus a broad, softer halo from scattered light.
        const falloff = .68*Math.exp(-d2*.74)+.32*Math.exp(-d2*.145);
        const pixel = y*size+i;
        values[pixel] = Math.min(255, values[pixel] + Math.round(255*falloff));
      }
    }
  }
  const map = new THREE.DataTexture(values,size,size,THREE.RedFormat);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
