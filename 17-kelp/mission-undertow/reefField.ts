import { mulberry32 } from "@/shared/engine/random";
import { shelfFloor, labCenter, shelfPoint, shelfLip, shelfSin, shelfCos } from "@/17-kelp/shelf";

import { SURFACE } from "@/17-kelp/water";

const outsideLab=(x:number,z:number)=>Math.hypot(x-labCenter.x,z-labCenter.z)>13;

export const CELL = 5.4;
export const SEGMENTS = 24;

type Species = "giant" | "feather" | "paddle";
function kelpCrown(x: number, z: number, ground: number, random: () => number, species: Species = "giant") {
  const feather = species === "feather", paddle = species === "paddle";
  const stems = [];
  const height = (SURFACE - ground - .24) * (.72 + random() * .36) * (paddle ? .57 : 1);
  const phase = random() * 2 * Math.PI;
  for (let stem = 0; stem < (species === "giant" ? 4 : 1); stem++) {
    const angle = phase + stem * 2.4;
    const reach = height * (stem === 0 ? 1 : .54 + random() * .46);
    const spread = .45 + random() * .8;
    const points = [];
    for (let node = 0; node <= SEGMENTS; node++) {
      const fraction = node / SEGMENTS;
      const arch = Math.sin(fraction * Math.PI * .8) * spread;
      const turn = angle + .4 * Math.sin(fraction * 5 + phase);
      const canopy = Math.max(0, ground + reach * fraction - SURFACE + .32);
      points.push({
        x: x + Math.cos(turn) * arch + fraction * fraction * .9 + canopy,
        y: Math.min(SURFACE - .25, ground + reach * fraction),
        z: z + Math.sin(turn) * arch + .19 * Math.sin(fraction * 6 + phase) * fraction,
        phase: random() * 60,
        // Alternating feather fronds and squat, broad paddle rosettes.
        angle: turn + node * (feather ? Math.PI + .41 : 2.39996),
        tilt: feather ? .48 : paddle ? -.32 : .06,
        length: (.45 + random() * .46) * (feather ? 1.28 : paddle ? .82 : 1),
        width: (.044 + random() * .04) * (feather ? .78 : paddle ? 1.86 : 1),
        radius: .021 - .011 * Math.min(1, fraction * 3)
      });
    }
    stems.push(points);
  }
  return { x, z, ground, height, stems, canopy: false };
}

// Holdfasts bite into the steep upper terrace. Leave the centre of the
// descent open and turn the stipes seaward before buoyancy takes over.
const cliffBands = [-46,-38,-31,-24,-17,-10,-6,6,12,19,27,34,42,49];
export const cliffGroves = cliffBands.flatMap((centre,band) => {
  const random = mulberry32(1981+band);
  return Array.from({length:3+band%3},(_,index)=>{
    // Vary the strata within each stand. Giant plants occupy the deeper
    // ledges, with short understorey stems closer to the lip.
    const giant = index===0 && Math.abs(centre)>=10 && band%3!==0;
    const side = centre + (index===0 ? 0 : (random()-.5)*4.2);
    const offset = giant ? 3.65+random()*.39 : 2.5+random()*.96;
    const root = shelfPoint(shelfLip(side)+offset,side);
    const ground = shelfFloor(root.x,root.z)-.21;
    const crown = kelpCrown(root.x,root.z,ground,random);
    const reach = giant ? 6.1+random()*1.7 : 2.6+random()*2;
    const scale = giant ? 5 : 1.4+random()*.65;
    crown.height = SURFACE-.26-ground;
    crown.stems.forEach((stem,j)=>{
      const rise = crown.height*(j === 0 ? 1 : .68+random()*.33);
      const spread = j*(giant ? .84 : .48);
      stem.forEach((point,n)=>{
        const t = n/SEGMENTS;
        const bend = (reach+spread)*(1-(1-t)**(giant ? 6 : 8));
        const canopy = Math.max(0,t-.84)**2*(giant ? 95 : 39);
        point.x += shelfSin*bend+canopy;
        point.z -= shelfCos*bend;
        point.y = Math.min(SURFACE-.26,ground+rise*t*(1.15-.15*t)*(1-.76*(1-t)**9));
        point.radius *= scale;
        point.length *= scale;
        point.width *= scale;
      });
    });
    return {...crown,giant,basin:false};
  });
});

// Station-local X/Z. Keep the tall outcrops outside the patrol circuit,
// with smaller pockets of growth between the habitable modules.
export const basinBeds=[
  [-17,5,6.8],[-18,-4,7.4],[-15,-13,4.5],[-8,-18,6.4],[2,-19,7.8],
  [11,-18,5.8],[18,-10,7.6],[18,-1,6.4],[17,7,5.7],
  [-7,6,2.8],[-4.5,4.2,2.3],[4.1,4.3,2.5],[6.4,6.6,2.4],
  [-5.7,-6.7,3.6],[4,-9.8,3.1],[9.5,-7.8,2.4]
];
basinBeds.forEach(([x,z,size],i)=>{
  const random=mulberry32(63022+i);
  for(let j=0;j<(size>4?3:2);j++){
    const root=shelfPoint(52-z+(random()-.5)*size*.42,x+(random()-.5)*size*.5);
    const ground=shelfFloor(root.x,root.z);
    const crown=kelpCrown(root.x,root.z,ground,random,j===0?"giant":"feather");
    crown.height=size*(.74+random()*.83);
    crown.stems.length=j===0?2:1;
    for(const stem of crown.stems){
      const height=crown.height*(.72+random()*.28);
      const phase=random()*6.28;
      stem.forEach((p,n)=>{
        const t=n/SEGMENTS;
        p.x=root.x+t*(.055*height+.43*Math.sin(phase+4*t));
        p.y=ground+t*height;
        p.z=root.z+t*.51*Math.cos(phase+4*t);
        p.length*=Math.min(1.62,.63+.15*height);
        p.width*=1.25;
      });
    }
    cliffGroves.push({...crown,giant:false,basin:true});
  }
});

// Mature stands flank the shallow swim. The current runs mostly toward +X,
// so leave extra room for the floating fronds on the upstream side.
const stands = [
  [5.8,-7.2], [8.4,5.6], [11.8,-5.1], [14.6,7.9],
  [17.4,3.8], [19.6,-8.3], [22.7,-4.1], [24.1,6.4], [27.6,-9.5]
].map(([along,across])=>shelfPoint(along,across));

function surfaceStand(x:number,z:number,random:()=>number) {
  const ground=shelfFloor(x,z);
  const crown=kelpCrown(x,z,ground,random);
  crown.canopy=true;
  crown.height=SURFACE-ground-.32;
  const trail=3.8+random()*3.5, scale=1.85+random()*.89;
  const flow=.16+random()*.45;
  // Two long runners and a shorter stipe still growing up into the canopy.
  crown.stems.length=3;
  crown.stems.forEach((stem,j)=>{
    const angle=flow+(j===0?-.22:j===1?.25:.48);
    const dx=Math.cos(angle), dz=Math.sin(angle);
    const run=trail*(j===0?1:j===1?.76:.19);
    const rise=crown.height*(j===2?.7+random()*.18:1);
    const shoulder=j===2?.94:.59+random()*.09;
    const phase=random()*6.28;
    stem.forEach((point,i)=>{
      const t=i/SEGMENTS, u=Math.min(1,t/shoulder);
      const v=Math.max(0,(t-shoulder)/(1-shoulder));
      // Ease out of the ascent while the stipe turns into the current.
      const forward=.61*t+1.13*u**4+run*v;
      const lateral=(j-.85)*u*.81+.36*Math.sin(8*t+phase)*u;
      point.x=x+dx*forward-dz*lateral;
      point.z=z+dz*forward+dx*lateral;
      point.y=ground+rise*(1.25*u-.25*u**5)+.092*u**5*Math.sin(21*t+phase);
      point.radius*=scale*(1.18-.27*t);
      point.length*=scale*(.78+.31*Math.sin(t*Math.PI));
      point.width*=scale;
      // Alternating fronds fan across the surface instead of piercing it.
      if(v>0){
        point.angle=angle+(i%2?1:-1)*(1.04+random()*.64);
        point.tilt=-.21-random()*.31;
      }
    });
  });
  return crown;
}

export function reefCell(col: number, row: number) {
  const random = mulberry32(Math.imul(col + 113, 73856093) ^ Math.imul(row - 71, 19349663));
  const x = (col + .12 + random() * .76) * CELL;
  const z = (row + .12 + random() * .76) * CELL;
  const ground = shelfFloor(x, z);
  const rockCount = 4 + Math.floor(random() * 5);
  const rocks = Array.from({ length: rockCount }, (_, index) => {
    const angle = random() * Math.PI * 2;
    const radius = index === 0 ? 0 : random() * CELL * .6;
    const rx = x + Math.cos(angle) * radius;
    const rz = z + Math.sin(angle) * radius;
    return {
      x: rx, z: rz, ground: shelfFloor(rx, rz), size: index === 0 ? .65 + random() * .9 : .17 + random() ** 2 * .85,
      kind: Math.floor(random() * 10), turn: random() * Math.PI * 2
    };
  }).filter(rock => Math.hypot(rock.x, rock.z) > 16 && outsideLab(rock.x,rock.z));
  const outsideClearing = Math.hypot(x, z) > 10 || z < -4.8;
  const crowns = outsideClearing && ground > -2 && random() > .09 ? [kelpCrown(x, z, ground, random)] : [];
  const cover = Array.from({ length: 36 }, (_, index) => {
    const px = (col + random()) * CELL, pz = (row + random()) * CELL;
    const weed = index % 4 === 0;
    // Compute the local terrain gradient once as this cell enters the field.
    const dx = weed ? shelfFloor(px-.045,pz)-shelfFloor(px+.045,pz) : 0;
    const dz = weed ? shelfFloor(px,pz-.045)-shelfFloor(px,pz+.045) : 0;
    return { x: px, z: pz, y: shelfFloor(px, pz), dx, dz, size: weed ? .16 + random() ** 2 * .85 : .02 + random() ** 2 * .11, angle: random() * Math.PI * 2, weed };
  }).filter(patch => Math.hypot(patch.x, patch.z) > 13 && outsideLab(patch.x,patch.z)
    && (!patch.weed || patch.y > -2 || patch.y < -33));

  // Keep the original random sequence for the terrain. Scatter three satellites
  // in separate quadrants, leaving gaps for swimming through the tall canopy.
  const corner = Number(x / CELL - col > .5) + 2 * Number(z / CELL - row > .5);
  for (let i = 0; i < 4; i++) {
    if (i === corner || random() < .13) continue;
    const px = (col + ((i & 1) + .15 + random() * .7) / 2) * CELL;
    const pz = (row + ((i >> 1) + .15 + random() * .7) / 2) * CELL;
    const py = shelfFloor(px, pz);
    if (Math.hypot(px, pz) > 12 && py > -2) {
      crowns.push(kelpCrown(px, pz, py, random, random() < .66 ? "feather" : "paddle"));
    }
  }
  // A separate seed keeps existing rocks, clearings and smaller plants stable.
  const canopyRandom=mulberry32(Math.imul(col+117,16777619)^Math.imul(row-54,374761393));
  for(const root of stands){
    if(Math.floor(root.x/CELL)===col && Math.floor(root.z/CELL)===row)
      crowns.push(surfaceStand(root.x,root.z,canopyRandom));
  }
  if(Math.hypot(x,z)>18 && ground>-.8 && canopyRandom()<.24 &&
    !stands.some(root=>Math.hypot(root.x-x,root.z-z)<7)){
    const px=x+1.45, pz=z-.85;
    if(shelfFloor(px,pz)>-1)crowns.push(surfaceStand(px,pz,canopyRandom));
  }
  return { x, z, crowns, rocks, cover };
}

export type ReefCell = ReturnType<typeof reefCell>;
