"use client";

import { anemonePigment, bristleLayer } from "@/17-kelp/bristles";
import { MeshBVH } from "three-mesh-bvh";
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { attribute, float, normalView, positionGeometry, positionLocal, sin, texture, triplanarTexture, uniform, varying, vec3 } from "three/tsl";
import { useDispose } from "@/shared/engine/dispose";
import { useQuality } from "@/shared/engine/quality";
import { mulberry32 } from "@/shared/engine/random";
import { useFloorAssets, reefRockMaterial, tuftShape, type FloorAssets } from "@/17-kelp/floor";
import { underSea } from "@/17-kelp/shade";
import { sea } from "@/17-kelp/water";
import { CULL, look, seen, sendFirst } from "@/17-kelp/cull";
import distantIndices from "./distant-reef.json";
import { basinBeds, cliffGroves } from "./reefField";
import { StreamedReef } from "./StreamedReef";
import { CaveWalls } from "./CaveWalls";
import { insideCave, shelfCaves, shelfHeading, shelfSin, shelfCos, shelfFloor, shelfLip, shelfPoint } from "@/17-kelp/shelf";

const up = new THREE.Vector3(0, 1, 0);
const tau = Math.PI * 2;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Ring lofts share vertices along each branch. Reversing the sponge profile at its
// mouth gives it an actual rolled lip and a recessed, dark interior.
class PolypMesh {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  tube(points: THREE.Vector3[], radii: number[], colors: string[], sides = 5) {
    const first = this.positions.length / 3;
    const axis = points[points.length - 1].clone().sub(points[0]).normalize();
    const reference = Math.abs(axis.x) > .9 ? up : v(1, 0, 0);
    const side = reference.clone().cross(axis).normalize();
    const cross = axis.clone().cross(side);
    const tangent = new THREE.Vector3(), r = new THREE.Vector3();
    points.forEach((p, j) => {
      // Carry the ring around each bend. Keep the original orientation
      // on profiles that double back inside a hollow sponge or corallite.
      tangent.subVectors(points[Math.min(j+1,points.length-1)],points[Math.max(j-1,0)]).normalize();
      if(tangent.dot(axis)<.15)tangent.copy(axis);
      cross.crossVectors(tangent,side).normalize();
      side.crossVectors(cross,tangent);
      const color = new THREE.Color(colors[j]);
      for (let i = 0; i < sides; i++) {
        const phi = i / sides * tau;
        r.copy(p).addScaledVector(side, Math.cos(phi) * radii[j])
          .addScaledVector(cross, Math.sin(phi) * radii[j]);
        this.positions.push(r.x, r.y, r.z);
        this.colors.push(color.r, color.g, color.b);
        if (!j) continue;
        const a = first + (j - 1) * sides + i;
        const b = first + (j - 1) * sides + (i + 1) % sides;
        this.indices.push(a, b, a + sides, b, b + sides, a + sides);
      }
    });
  }

  // Embedded, tapered side filaments use three faces and share the tip
  // vertex. The buried base picks up the host's shadow during the bake.
  filament(root:THREE.Vector3,tip:THREE.Vector3,width:number,base:THREE.Color,pale:THREE.Color){
    const axis=tip.clone().sub(root).normalize();
    const side=axis.clone().cross(Math.abs(axis.y)>.89?v(1,0,0):up).normalize();
    const cross=axis.clone().cross(side);
    const first=this.positions.length/3;
    for(let j=0;j<3;j++){
      const a=tau*j/3;
      const p=root.clone().addScaledVector(side,width*Math.cos(a)).addScaledVector(cross,width*Math.sin(a));
      this.positions.push(p.x,p.y,p.z);
      this.colors.push(base.r,base.g,base.b);
      this.indices.push(first+j,first+(j+1)%3,first+3);
    }
    this.positions.push(tip.x,tip.y,tip.z);
    this.colors.push(pale.r,pale.g,pale.b);
  }

  finish() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}

function gorgonian(planar: boolean, close=false, distant=false, macro=false) {
  const shape = new PolypMesh();
  const rand = mulberry32(planar ? 981 : 821);
  const flesh=new THREE.Color(planar?"#d98d73":"#dab36c"), cream=new THREE.Color("#fff2d6");
  const bark = planar ? "#9e5955" : "#ab8047";
  const tip = planar ? "#e7ab97" : "#ead29a";
  function fork(start: THREE.Vector3, angle: number, azimuth: number, length: number, level: number) {
    const direction = v(Math.sin(angle) * Math.cos(azimuth), Math.cos(angle), Math.sin(angle) * Math.sin(azimuth));
    const end = start.clone().addScaledVector(direction, length);
    const mid = start.clone().lerp(end, .55).add(v(.026 * (rand() - .5), 0, .035 * (rand() - .5)));
    const radius = .007 + level * (planar ? .0045 : .012);
    const limb=(t:number)=>start.clone().lerp(end,t).addScaledVector(
      mid.clone().sub(start.clone().lerp(end,.55)),4*t*(1-t));
    const parts=macro?6:distant?1:2;
    const steps=Array.from({length:parts+1},(_,i)=>i/parts);
    shape.tube(steps.map(limb),steps.map(t=>radius*(1.11-t*(level ? .33 : .87))),
      steps.map(t=>level || t<.55?bark:tip),macro?12:close?10:distant?3:5);
    if((macro || close) && level<=1){
      const cross=direction.clone().cross(v(0,0,1)).normalize();
      const count=macro?6:4;
      for(let k=0;k<count;k++){
        const phase=k*2.4+azimuth+angle;
        const t=(k+.48+.25*Math.sin(phase*3))/count;
        const radial=cross.clone().applyAxisAngle(direction,phase);
        const base=limb(t).addScaledVector(radial,radius*.42);
        const bud=base.clone().addScaledVector(radial,radius*.74+.009).addScaledVector(direction,.005);
        shape.tube([base,bud,bud.clone().addScaledVector(radial,.005)],
          [.005,.008,.002],[bark,tip,"#eed4b4"],6);
        if(!macro)continue;
        // Tiny feeding crowns open around the terminal twigs.
        const opening=.006+.004*Math.cos(phase*3);
        for(let j=0;j<8;j++){
          const side=direction.clone().applyAxisAngle(radial,tau*j/8+phase);
          const foot=bud.clone().addScaledVector(side,.004);
          const top=foot.clone().addScaledVector(radial,.012+.003*Math.cos(j+phase))
            .addScaledVector(side,opening).addScaledVector(direction,.003);
          const elbow=foot.clone().lerp(top,.53).addScaledVector(radial,.0026);
          shape.tube([foot,elbow,top],[.0022,.00167,.00038],[tip,"#f8d1a7","#fff2d6"],3);
          const fringe=side.clone().cross(radial).normalize();
          for(const sign of [-1,1]){
            const barb=elbow.clone().addScaledVector(fringe,.0036*sign).addScaledVector(radial,.002);
            shape.filament(elbow,barb,.00096,flesh,cream);
            if((j+k)%2===0){
              const upper=elbow.clone().lerp(top,.46);
              const whisker=upper.clone().addScaledVector(fringe,.0026*sign).addScaledVector(side,.0018);
              shape.filament(upper,whisker,.00065,flesh,cream);
            }
          }
        }
      }
    }
    if (!level) return;
    for (const sign of [-1, 1]) {
      const spread = planar ? .22 + rand() * .35 : .41 + rand() * .37;
      fork(end, angle * .84 + sign * spread, planar ? azimuth + (rand() - .5) * .15 : azimuth + rand() * 1.8,
        length * (.71 + rand() * .16), level - 1);
    }
  }
  fork(v(0, -.05, 0), 0, 0, .28, planar ? 5 : 4);
  return shape.finish();
}

function sponge(close=false,distant=false,macro=false) {
  const shape = new PolypMesh(), rand = mulberry32(940);
  const ochre=new THREE.Color("#cf813a"),cream=new THREE.Color("#fcd89e");
  const sides=macro?68:close?26:distant?5:10;
  const rows=macro?46:close?12:distant?2:5;
  const profile=new THREE.SplineCurve([
    [0,.68],[.18,.89],[.45,1.14],[.77,.97],[.94,.91],
    [.99,.86],[1,.77],[.974,.69],[.85,.65],[.62,.52],[.48,.014]
  ].map(([h,r])=>new THREE.Vector2(h,r)));
  const shade=["#543529","#895135","#a26939","#bf8746","#d8a654","#eac273","#ffdc9b","#b97b40","#74432e","#432321","#251923"].map(c=>new THREE.Color(c));
  for(let i=0;i<6;i++){
    const a=i*2.4, r=.25*Math.sqrt(i/6);
    const foot=v(Math.cos(a)*r,-.05,Math.sin(a)*r);
    const axis=v(.32*Math.cos(a),1,.32*Math.sin(a));
    const h=.27+rand()*.42,width=.056+rand()*.056;
    const first=shape.positions.length/3;
    // Asymmetric swelling walls return down inside the chimney. The bright
    // growing edge is part of the same surface as the shaded inner throat.
    for(let j=0;j<=rows;j++){
      const u=distant?[0,.56,.86][j]:j/rows;
      const {x:t,y:scale}=profile.getPoint(u);
      const index=Math.min(9,Math.floor(10*u));
      const color=shade[index].clone().lerp(shade[index+1],10*u-index);
      const centre=foot.clone().addScaledVector(axis,t*h);
      for(let k=0;k<sides;k++){
        const p=k*tau/sides;
        const rim=.13*Math.cos(2*p+a)+.078*Math.sin(5*p-a);
        const ribs=Math.sin(9*p-3*t+a)+.5*Math.sin(16*p+t*6);
        // Stagger small depressed ostia among the larger chimney vents.
        const pits=macro?Math.max(0,Math.sin(22*p+u*18+i+Math.sin(t*11))*Math.cos(43*u-5*p))**4:0;
        const pore=macro ? .72*Math.sin(17*p+t*31)*Math.cos(p*7-t*69+i)-1.42*pits : 0;
        const radius=width*scale*(1+.087*Math.sin(p*3+a+t*3)+.029*ribs+.036*pore);
        shape.positions.push(centre.x+radius*Math.cos(p),centre.y+radius*rim*t*t,centre.z-radius*Math.sin(p));
        const pigment=(.96+.058*ribs+.23*pore)*(1+.075*Math.sin(i*6.9));
        shape.colors.push(color.r*pigment,color.g*pigment,color.b*pigment);
        if(j){
          const l=first+(j-1)*sides+k,m=first+(j-1)*sides+(k+1)%sides;
          shape.indices.push(l,m,l+sides,m,m+sides,l+sides);
        }
      }
    }
    // Grow small, hollow vents out of actual surface samples so their
    // bases stay buried even in the furrows of the fluted walls.
    if(close||macro){
      const scatter=mulberry32(202+i);
      for(let k=0;k<(macro?54:12);k++){
        const j=Math.floor(rows*(.1+.305*scatter()));
        const slot=Math.floor(sides*scatter()),p=tau*slot/sides;
        const point=v(0,0,0).fromArray(shape.positions,3*(first+j*sides+slot));
        const dir=v(Math.cos(p),.24+scatter()*.32,-Math.sin(p)).normalize();
        const size=width*(.053+scatter()*.096);
        const offsets=macro?[-.56,.29,.67,.61,.18]:[-.5,.63,.38];
        const radii=macro?[1.29,.99,.81,.57,.32]:[1.32,.83,.39];
        const colors=macro?["#ac713d","#bf8a49","#e3af6b","#845031","#412623"]:["#ac713d","#dda45c","#593822"];
        shape.tube(offsets.map(t=>point.clone().addScaledVector(dir,t*size)),radii.map(r=>r*size),colors,macro?8:5);
        if(macro){
          // Siliceous spicules along the rim of each vent.
          const tangent=dir.clone().cross(up).normalize();
          for(let n=0;n<7;n++){
            const spoke=tangent.clone().applyAxisAngle(dir,tau*n/7+.2*k);
            const root=point.clone().addScaledVector(dir,.47*size).addScaledVector(spoke,.77*size);
            const end=root.clone().addScaledVector(dir,size*(.42+.26*Math.cos(k+2*n)))
              .addScaledVector(spoke,size*.27);
            shape.filament(root,end,size*.089,ochre,cream);
          }
        }
      }
    }
  }
  return shape.finish();
}

// A cluster of polyps anchored to the same patch of rock. Keep the oral
// discs and outermost tentacles in register as the finer whorls appear.
function anemones(close=false,distant=false,macro=false,solitary=false){
  const shape=new PolypMesh();
  const sides=macro?(solitary?144:80):close?32:distant?9:14;
  const bodySteps=macro?(solitary?44:25):close?10:distant?2:4;
  const discSteps=macro?(solitary?24:14):close?6:distant?1:3;
  const rings=macro?(solitary?22:15):close?7:3;
  const round=macro?(solitary?15:9):close?5:3;
  const rows=macro?4:close?2:distant?0:1;
  const color=new THREE.Color();
  const base=new THREE.Color(solitary?"#684033":"#73392d");
  const skin=new THREE.Color(solitary?"#cf865c":"#de7744");
  const throat=new THREE.Color("#481628");
  const inner=new THREE.Color(solitary?"#6eb597":"#e69553");
  const cream=new THREE.Color(solitary?"#e0ffe0":"#ffe0a9");
  const bell=(x:number)=>Math.exp(-x*x);
  function join(n:number){
    const last=shape.positions.length/3-n;
    for(let j=0;j<n;j++){
      const a=last+j,b=last+(j+1)%n;
      shape.indices.push(a-n,b-n,a,b-n,b,a);
    }
  }
  // Close terminal rings at one shared pole for a smooth highlight.
  function cap(point:THREE.Vector3,n:number){
    const pole=shape.positions.length/3;
    shape.positions.push(point.x,point.y,point.z);
    shape.colors.push(color.r,color.g,color.b);
    for(let j=0;j<n;j++)shape.indices.push(pole-n+j,pole-n+(j+1)%n,pole);
  }
  for(let i=0;i<(solitary?1:4);i++){
    const phase=2.4*i, size=[1,.72,.59,.65][i];
    const x=i?Math.cos(phase)*.34:0,z=i?Math.sin(phase)*.34:0;
    const lean=.034*size;
    const roll=(a:number)=>.016*Math.sin(5*a+phase)+.013*Math.cos(3*a)+.006*Math.sin(8*a+phase);
    // The foot flares into the rock. Flutes narrow halfway up the column,
    // then flare out again under the scalloped oral disc.
    for(let j=0;j<=bodySteps+discSteps;j++){
      const t=Math.min(1,j/bodySteps),u=Math.max(0,(j-bodySteps)/(discSteps+1));
      for(let k=0;k<sides;k++){
        const a=tau*k/sides;
        const fold=a+.06*Math.sin(5*t+phase)+.022*Math.sin(8*a+t*4);
        const flute=.54*Math.sin(11*fold+phase)+.32*Math.cos(18*fold)+.14*Math.sin(7*fold);
        const wrinkles=macro ? .0024*Math.cos(101*t+Math.sin(6*a)*1.7):0;
        const wart=macro ? Math.max(0,Math.cos(16*fold)*Math.sin(t*53))**4*Math.sin(t*Math.PI)**2 : 0;
        const outer=.119+.041*bell((t-.17)*6)+.062*bell((t-.965)*4.2)
          +.021*flute+.009*Math.sin(3*a+phase+t)+wrinkles+.008*wart;
        const radial=Math.cos(u*Math.PI*.5);
        const lip=bell((radial-.16)*16);
        const rays=Math.sin(26*a+phase+u*3);
        const radius=outer*radial;
        const y=-.081+.38*t+roll(a)*t*t*radial-.025*u+.014*lip
          +.004*rays*Math.sin(u*Math.PI)+(distant ? .085*t : 0);
        // Front-facing winding for the upward sweep, continuing inward
        // across the disc to the pinched mouth.
        shape.positions.push(x+lean*t*t+size*radius*Math.cos(a),size*y,
          z-size*radius*Math.sin(a)*(1-.53*lip));
        color.copy(base).lerp(skin,.23+.54*t+.19*flute)
          .lerp(cream,.43*wart).multiplyScalar(.66+.31*t+.12*flute+.12*Math.sin(8*t+3*a));
        if(j>=bodySteps){
          color.lerp(inner,.76).lerp(cream,.48*lip).lerp(throat,1-THREE.MathUtils.smoothstep(radial,.06,.17));
          if(macro)color.multiplyScalar(.89+.21*rays+.08*Math.sin(52*a-4*u));
        }
        shape.colors.push(color.r,color.g,color.b);
      }
      if(j)join(sides);
    }
    color.copy(throat);
    cap(v(x+lean,(distant ? .325 : .24)*size,z),sides);

    // Transport each ring along its own curved centreline. A single axis
    // across the entire tentacle would pinch sharp bends into flat blades.
    for(let row=0;row<rows;row++){
      const random=mulberry32(9701+row+i*51);
      const arms=solitary?[26,22,18,14][row]:[18,15,12,9][row];
      for(let k=0;k<arms;k++){
        const a=tau*(k+.5*row+random()*.37)/arms;
        const length=(.122+.075*random()+.014*row)*size;
        const curl=(random()-.5)*.073*size;
        const spread=(.125-.03*row)*size*(.74+.42*random());
        const width=(solitary ? .014 : .016)*size*(.85+random()*.27)*(macro?1:close?1.19:1.52);
        const turn=random()*tau;
        // Outer arms age toward warmer, more opaque pigment. Each retains
        // its own collar height, thickness and tonal variation across LODs.
        const mature=.5+.5*Math.cos(turn+row*.76);
        const flesh=inner.clone().lerp(skin,(.035+.15*mature)*(1-.21*row));
        const tip=cream.clone().lerp(inner,random()*.45).lerp(skin,.09*mature);
        const necklace=.79+.088*mature, swell=.17+.17*(1-mature);
        const radial=v(Math.cos(a),0,-Math.sin(a)), side=v(Math.sin(a),0,Math.cos(a));
        const driftAxis=side.clone();
        const anchor=v(x+lean,(.26+roll(a)*.7)*size,z).addScaledVector(radial,(.123-.021*row+.006*random())*size);
        const path=(t:number)=>anchor.clone()
          .addScaledVector(radial,spread*t*t*(2-t)+size*.014*t*Math.sin(turn+t*5))
          .addScaledVector(driftAxis,curl*t*Math.sin(t*4+turn))
          .addScaledVector(up,length*t*(1.12-.39*t+.087*Math.sin(3*t+turn)))
          .addScaledVector(v(1,0,0),size*.027*t*t);
        const binormal=v(0,0,0);
        for(let q=0;q<rings;q++){
          const t=Math.sin(q/rings*1.51);
          const centre=path(t);
          const tangent=path(t+.002).sub(path(t-.002)).normalize();
          binormal.crossVectors(tangent,side).normalize();
          side.crossVectors(binormal,tangent).normalize();
          const capT=Math.max(0,(t-.92)/.08);
          const radius=width*(1-.46*t+swell*bell((t-.9)*10))*Math.sqrt(Math.max(0,1-capT*capT));
          const highlight=THREE.MathUtils.smoothstep(t,.58,.97);
          const light=.51+.41*t+.14*bell((t-.68)*20)-.09*bell((t-.76)*24);
          // Fine translucent ribs and broken pigment bands follow the
          // transported frame so they wrap continuously around each arm.
          for(let m=0;m<round;m++){
            const b=tau*m/round;
            const rib=macro ? Math.cos(5*b+turn+3*t) : 0;
            const fleck=macro ? bell((t-.54-.037*Math.cos(2*b+turn))*37) : 0;
            // A thin mottled collar under the translucent tip breaks up
            // the otherwise continuous pigment running along each ridge.
            const collar=macro ? bell((t-necklace+.022*Math.sin(b*3+turn))*43) : 0;
            const freckle=macro ? Math.max(0,Math.sin(7*b+turn+t*23)*Math.cos(t*59+turn))**6 : 0;
            const r=radius*(1+.044*rib+.057*fleck-.048*collar+.04*freckle);
            const point=centre.clone().addScaledVector(side,r*Math.cos(b)).addScaledVector(binormal,r*Math.sin(b));
            shape.positions.push(point.x,point.y,point.z);
            const seam=macro ? bell(4*Math.sin(.5*b+turn+.7*t))*(1-highlight) : 0;
            color.copy(flesh).lerp(tip,highlight).lerp(cream,.36*fleck+.46*freckle+.16*seam)
              .lerp(throat,.27*collar).multiplyScalar(light*(1+.1*Math.cos(3*b+turn+t*4)+.078*rib));
            shape.colors.push(color.r,color.g,color.b);
          }
          if(q)join(round);
        }
        color.copy(tip);
        cap(path(1),round);
      }
    }
  }
  return shape.finish();
}

// Broad olive blades with rolled edges and a raised midrib read against the fine sea fans.
function ribbonClump(close=false,distant=false,macro=false){
  const shape=new PolypMesh(),random=mulberry32(912);
  const rows=macro?84:close?28:distant?4:9, cols=macro?22:close?6:2;
  const dark=new THREE.Color("#394321"),olive=new THREE.Color("#7e8841");
  const vein=new THREE.Color("#c0b65e"),edge=new THREE.Color("#bec276");
  const pale=new THREE.Color("#d9cf81");
  for(let blade=0;blade<9;blade++){
    const angle=blade*2.4,length=.48+random()*.72,lean=.21+random()*.42;
    const first=shape.positions.length/3;
    for(let i=0;i<=rows;i++){
      const u=i/rows, heading=angle+.36*Math.sin(u*3+angle);
      const reach=.05+u*u*lean, taper=Math.sin(Math.PI*u)**.72;
      const width=.008+.078*taper*(1+.09*Math.sin(u*17+angle));
      const twist=.7*Math.sin(angle+4.4*u)*u, ca=Math.cos(heading),sa=Math.sin(heading);
      const hue=dark.clone().lerp(olive,.26+.64*u+.09*Math.sin(angle));
      for(let j=0;j<=cols;j++){
        const s=2*j/cols-1, margin=Math.abs(s)**4;
        const ripple=Math.sin(38*u+angle+s*1.7)+.33*Math.cos(91*u+s*2);
        const rib=Math.exp(-115*s*s);
        const veins=Math.sin(28*s+u*1.4+angle);
        // Diagonal side veins run out from the keel. Bite marks are
        // confined to older portions of the margin, away from the tip.
        const lateral=macro?Math.max(0,Math.cos(116*u-6*Math.abs(s)+angle+Math.sin(u*14)))**5:0;
        const notch=macro?margin*Math.max(0,Math.sin(54*u+s*8+angle))**12*(1-u):0;
        const half=s*width*(1+.092*margin*ripple-.18*notch);
        const curl=width*(.33*s*s+.18*rib+.21*margin*ripple+.021*lateral+(macro ? .023*veins:0));
        const offset=half*Math.cos(twist)-curl*Math.sin(twist);
        const bend=reach+half*Math.sin(twist)+curl*Math.cos(twist);
        shape.positions.push(ca*bend-sa*offset,-.045+length*u-.045*s*s*u**6,sa*bend+ca*offset);
        const color=hue.clone().lerp(vein,rib*.57).lerp(edge,.46*margin);
        const value=.96+.085*veins+.051*Math.sin(14*u+2*s+angle)+.055*ripple+.16*lateral-.36*notch;
        shape.colors.push(color.r*value,color.g*value,color.b*value);
        if(i&&j){
          const n=first+(i-1)*(cols+1)+j-1;
          shape.indices.push(n,n+cols+1,n+1,n+1,n+cols+1,n+cols+2);
        }
      }
    }
    if(macro){
      // Fine epiphyte tufts on interrupted sections of the ragged edge.
      for(const sign of [-1,1])for(let i=7;i<rows-3;i++){
        if(Math.sin(i*.47+angle*2+sign)<.35)continue;
        const index=first+i*(cols+1)+(sign>0?cols:0);
        const root=v(0,0,0).fromArray(shape.positions,3*index);
        const outward=root.clone().sub(v(0,0,0).fromArray(shape.positions,3*(index-sign))).normalize();
        for(let j=0;j<4;j++){
          const tip=root.clone().addScaledVector(outward,.004+.003*Math.cos(2*i+j))
            .addScaledVector(up,.003*j-.003);
          shape.filament(root,tip,.00071,olive,pale);
        }
      }
    }
  }
  return shape.finish();
}

// Feather-like red algae form low beds between the basin boulders.
function featherBed(close:boolean,distant=false,macro=false){
  const shape=new PolypMesh();
  const scarlet=new THREE.Color("#b25549"), blush=new THREE.Color("#fdd6a0");
  for(let i=0;i<6;i++){
    const a=i*2.4,h=.34+.075*i;
    const radial=v(Math.cos(a),0,Math.sin(a));
    const side=v(-Math.sin(a),0,Math.cos(a));
    const stem=(t:number)=>radial.clone().multiplyScalar(.025+t*t*.33)
      .addScaledVector(up,t*h-.04).addScaledVector(side,t*.053*Math.sin(4.9*t+a));
    const n=macro?24:close?9:distant?3:4;
    const steps=Array.from({length:n+1},(_,k)=>k/n);
    shape.tube(steps.map(stem),steps.map(t=>.012-.01*t),
      steps.map(t=>t>.84?"#d18668":t>.4?"#9d534d":"#5d3938"),macro?8:close?5:3);
    const rand=mulberry32(651+i);
    for(let k=0;k<32;k++){
      const t=.115+.85*(k+rand()*.8)/32;
      const flare=Math.sin(t*3.14)**.8*(.088+.052*rand());
      const twist=rand()*.44+.35*Math.sin(t*5+a)-.18;
      if(distant?k%12>1:!close&&!macro&&k%5>1)continue;
      const p=stem(t),sign=k%2?1:-1;
      const blade=(u:number)=>p.clone().addScaledVector(side,sign*flare*u)
        .addScaledVector(radial,flare*u*(twist+.23*Math.sin(3.8*u+a)))
        .addScaledVector(up,(.05+.028*t)*u*u);
      const parts=macro?6:close?2:1;
      const arc=Array.from({length:parts+1},(_,j)=>j/parts);
      shape.tube(arc.map(blade),arc.map(u=>(macro ? .005 : close ? .008 : .012)*(1-.91*u*u)),
        arc.map(u=>u>.95?"#e2a77d":u>.5?"#c87561":"#974249"),macro?6:3);
      if(macro)for(let j=1;j<parts;j++){
        const u=j/parts,base=blade(u);
        const tip=blade(u+.11).addScaledVector(radial,(j%2?1:-1)*.018)
          .addScaledVector(up,.014*Math.sin(Math.PI*u));
        const elbow=base.clone().lerp(tip,.56).addScaledVector(up,.003*Math.sin(k+j*2.4));
        shape.tube([base,elbow,tip],[.0034,.0021,.0004],["#bc6355","#d58964","#efb485"],4);
        const offset=side.clone().multiplyScalar(.005*sign).addScaledVector(up,.005);
        shape.filament(elbow,elbow.clone().add(offset),.0016,scarlet,blush);
      }
    }
  }
  return shape.finish();
}

function seaWhips(close:boolean,distant=false,macro=false){
  const shape=new PolypMesh(),rand=mulberry32(831);
  const amber=new THREE.Color("#d1a161"),ivory=new THREE.Color("#ffe8a8");
  for(let i=0;i<7;i++){
    const angle=i*2.4,height=.55+rand()*.85;
    const steps=macro?64:close?32:distant?4:9;
    const arc=Array.from({length:steps+1},(_,j)=>j/steps);
    const stem=(u:number)=>{
      const twist=angle+u*1.8;
      return v(Math.cos(twist)*(.055+.26*u)+.04*Math.sin(u*8),
        height*u-.04,Math.sin(twist)*(.055+.26*u)+u*.026*Math.sin(10*u+angle));
    };
    const radius=(u:number)=>(.004+.021*(1-u))*(1+.07*Math.cos(86*u+angle));
    shape.tube(arc.map(stem),arc.map(radius),
      arc.map(u=>u>.93?"#f6dbaa":u>.66?"#d2a675":u>.3?"#b08353":"#886548"),macro?12:close?9:4);
    if(macro || close){
      // A spiral of pale corallites winds up the rust-coloured stalk.
      for(let j=5;j<64;j+=macro?1:6){
        const u=j/64,r=radius(u),s=.006+.004*(1-u);
        const axis=stem(u+1/64).sub(stem(u-1/64)).normalize();
        const dir=v(Math.cos(angle+j*2.4),0,Math.sin(angle+j*2.4));
        dir.addScaledVector(axis,-axis.dot(dir)).normalize();
        const base=stem(u).addScaledVector(dir,r*.52);
        const end=base.clone().addScaledVector(dir,r*.58+s).addScaledVector(axis,s*.62);
        if(macro){
          shape.tube([base,base.clone().lerp(end,.68),end,end.clone().lerp(base,.84)],
            [s*.73,s,s*.76,s*.18],["#aa7953","#dda97a","#ffe4ae","#74432c"],8);
          // Some polyps are withdrawn while others reach into the flow.
          const extension=.54+.46*Math.sin(7*u+angle+1.36*j);
          if(extension>.22)for(let k=0;k<8;k++){
            const spoke=axis.clone().applyAxisAngle(dir,tau*k/8);
            const root=end.clone().addScaledVector(spoke,.55*s).addScaledVector(dir,-s*.23);
            const tip=end.clone().addScaledVector(spoke,s*(.68+extension)).addScaledVector(dir,1.85*s*extension);
            shape.filament(root,tip,s*.21,amber,ivory);
          }
        }
        else shape.tube([base,end],[s,s*.33],["#b77a4a","#ffe3b4"],4);
      }
    }
  }
  return shape.finish();
}

// Fluted cups rise in a loose rosette. The darker throat and rolled ivory lip
// remain visible when the colony is viewed from the rim of the shelf.
function cupGarden(close:boolean,distant=false,macro=false){
  const shape=new PolypMesh();
  const sides=macro?96:close?36:distant?6:12;
  const rows=macro?32:close?10:distant?3:5;
  const profile=new THREE.SplineCurve([
    [-.055,.058],[.082,.068],[.21,.092],[.295,.142],[.366,.197],
    [.387,.211],[.393,.203],[.376,.184],[.33,.147],[.259,.086],[.222,.002]
  ].map(([h,r])=>new THREE.Vector2(h,r)));
  const colors=["#532432","#80363b","#a34638","#b65036","#d66b43","#f6a269",
    "#ffda9e","#d77951","#b45240","#843538","#412433"].map(s=>new THREE.Color(s));
  for(let i=0;i<5;i++){
    const angle=i*2.4,size=1-.095*i;
    const outward=v(Math.sin(angle),0,Math.cos(angle));
    const foot=outward.clone().multiplyScalar(i ? .26 : 0);
    const start=shape.positions.length/3;
    for(let j=0;j<=rows;j++){
      const u=distant?[0,.32,.56,.98][j]:j/rows;
      const {x:y,y:r}=profile.getPoint(u);
      const centre=foot.clone().addScaledVector(outward,.35*y).addScaledVector(up,y*size);
      const index=Math.min(9,Math.floor(u*10));
      const base=colors[index].clone().lerp(colors[index+1],u*10-index);
      for(let k=0;k<sides;k++){
        const p=k*tau/sides;
        const wave=.14*Math.sin(4*p+i)+.084*Math.sin(3*p-angle)+.03*Math.sin(9*p+i);
        const flutes=.5+.5*Math.cos(16*p+angle+.9*y);
        const septa=macro ? .5+.5*Math.cos(32*p+angle+2*y):0;
        const growth=macro ? Math.cos(53*u+.86*Math.sin(8*p+angle)+.35*Math.sin(14*p)):0;
        const radius=r*size*(1+.073*Math.sin(3*p+i)+.044*flutes+.019*septa+.011*growth);
        shape.positions.push(centre.x+radius*Math.cos(p),
          centre.y+radius*(wave+flutes*.036+septa*.019),centre.z-radius*Math.sin(p));
        const tint=.74+.29*flutes+.18*septa+.085*Math.cos(i*4.1+3*p)+.097*growth;
        shape.colors.push(base.r*tint,base.g*tint,base.b*tint);
        if(j){
          const a=start+(j-1)*sides+k,b=start+(j-1)*sides+(k+1)%sides;
          shape.indices.push(a,b,a+sides,b,b+sides,a+sides);
        }
      }
    }
    if(macro){
      // Radial skeletal ridges follow the fluting on the inside of the cup.
      for(let k=0;k<sides;k+=3){
        const minor=k%6!==0;
        const points=[20,22,24,26,28,30].map(row=>v(0,0,0).fromArray(shape.positions,3*(start+(minor?row-2:row)*sides+k)));
        shape.tube(points,[.001,.004,.005,.004,.003,.001].map(w=>w*size*(minor ? .49 : 1)),
          ["#ffda9e","#f4a36f","#df8152","#d56e59","#b35441","#743039"],6);
      }
    }
  }
  return shape.finish();
}

// Two seamless tissue fields. Fronds carry longitudinal fibres and
// clustered amber scars. Coral has nested pores with raised radial septa.
// Pack pigment, warmth, surface roughness and height into a single fetch.
function reefSkin(frond=false){
  const width=frond?256:512, data=new Uint8ClampedArray(width*width*4);
  const random=mulberry32(frond?2117:5891);
  for(let y=0;y<width;y++){
    const v=y*tau/width, warp=2*Math.sin(3*v)+.7*Math.sin(11*v);
    for(let x=0;x<width;x++){
      const i=4*(x+y*width),u=x*tau/width;
      const grain=random()-.5;
      const fibre=frond ? Math.sin(72*u+warp+Math.sin(17*u+v))
        : Math.sin(41*u+3*Math.sin(3*v+u)+Math.sin(17*v));
      const mottling=Math.cos(4*v+Math.cos(8*u+v))*Math.sin(7*u-3*v);
      data[i]=129+48*grain+28*mottling+(frond?23:12)*fibre;
      data[i+1]=125+48*mottling+15*fibre;
      data[i+2]=141+43*grain+25*fibre;
      data[i+3]=128+36*grain+(frond?28:15)*fibre;
    }
  }
  function stamp(x:number,y:number,r:number,aspect:number,fleck:boolean,flutes:number){
    const rx=r*aspect;
    for(let j=Math.floor(y-r);j<=y+r;j++)for(let i=Math.floor(x-rx);i<=x+rx;i++){
      const dx=(i-x)/rx,dy=(j-y)/r;
      const d=dx*dx+dy*dy;
      if(d>=1)continue;
      const at=4*((i+width)%width+width*((j+width)%width));
      const ridge=flutes ? Math.cos(flutes*Math.atan2(dy,dx)+3*d)*d*4*(1-d):0;
      const amount=(1-d)*(fleck?98:317*d-126)+ridge*37;
      data[at]+=amount;
      data[at+1]+=amount*.55+(frond?43*(1-d):0);
      data[at+2]-=amount*.48;
      data[at+3]+=amount*.81;
    }
  }
  for(let k=0;k<(frond?1030:5200);k++){
    stamp(random()*width,random()*width,1.25+random()**3*3.9,frond ? .48 : .88,k%5===0,0);
  }
  // A colony's satellite pores follow the parent ring. Overlapping
  // patches erode each other's rims rather than repeating a perfect grid.
  for(let k=0;k<(frond?39:165);k++){
    const x=random()*width,y=random()*width,r=5.5+random()*8;
    const size=frond ? .43 : .83+random()*.26;
    stamp(x,y,r,size,false,frond?0:8+Math.floor(5*random()));
    for(let i=0;i<7;i++){
      const angle=tau*(i+random()*.55)/7, reach=r*(1.12+random()*.66);
      stamp(x+Math.cos(angle)*reach*size,y+Math.sin(angle)*reach,
        r*(.09+.23*random()),size,i%3===0,0);
    }
  }
  const map=new THREE.DataTexture(new Uint8Array(data.buffer),width,width);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

function benthicMaterial(alga = false, skin?:THREE.DataTexture) {
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: .82 });
  const base = alga ? uniform(new THREE.Color("#8e8843")) : attribute("color", "vec3");
  let pigment:typeof mat.colorNode=base;
  if(skin){
    // Use the original vertex frame so the grain follows every swaying
    // arm. Blend three projections to avoid streaks on curved branches.
    const localNormal=attribute("normal","vec3");
    const texel=triplanarTexture(texture(skin),null,null,float(6.5),
      varying(positionGeometry),varying(localNormal.mul(localNormal)));
    const warmth=texel.g.sub(.5);
    pigment=base.mul(texel.r.mul(.92).add(.54)).mul(vec3(1.0,.06,-.51).mul(warmth).add(1));
    mat.roughnessNode=texel.b.mul(.49).add(.40);
    // Derive slight relief directly from the filtered sample, without
    // taking another set of texture reads for offset UVs.
    const slope=vec3(texel.a.dFdx(),texel.a.dFdy().negate(),0).mul(.73);
    // Project relief onto the local tangent plane so it cannot flip
    // the silhouette on a steeply foreshortened branch.
    const tangent=slope.sub(normalView.mul(slope.dot(normalView)));
    mat.normalNode=normalView.sub(tangent).normalize();
  }
  mat.colorNode = pigment;
  const flow = sin(sea.clock.mul(.92).add(positionLocal.x.mul(.38)).add(positionLocal.z.mul(.27)));
  mat.positionNode = positionLocal.add(vec3(flow.mul(positionGeometry.y.max(0).pow(2)).mul(alga ? .12 : .028), 0, 0));
  underSea(mat, pigment, { caustics: "vertex" });
  return mat;
}

// A spindle body with a narrow caudal peduncle and a forked tail in silhouette.
function anthias(close=false,distant=false) {
  const shape = new PolypMesh();
  const stations = [-.43, -.29, -.06, .16, .32, .39];
  const radii=[.022,.063,.174,.166,.099,.011];
  const colors=["#aa643b","#c78044","#dfa067","#ebac75","#da8760","#e1b985"];
  if(close){
    const contour=new THREE.SplineCurve(stations.map((x,i)=>new THREE.Vector2(x,radii[i])));
    const profile=contour.getPoints(52);
    shape.tube(profile.map(p=>v(p.x,0,0)),profile.map(p=>Math.max(.004,p.y)),
      profile.map((_,i)=>colors[Math.round(i*(colors.length-1)/(profile.length-1))]),36);
  }else shape.tube(stations.map(x=>v(x,0,0)),radii,colors,distant?4:12);
  const g = shape.finish();
  g.scale(1, 1, .48);
  const pts = Array.from(g.getAttribute("position").array), cols = Array.from(g.getAttribute("color").array);
  const indices = Array.from(g.index!.array);
  // The copper stripe breaks into light along the belly and a dusky dorsal ridge.
  const pigment = new THREE.Color();
  for (let i = 0; i < pts.length; i += 3) {
    const height = pts[i+1] / .174;
    pigment.set(height > .58 ? "#986d55" : height < -.40 ? "#e9c6a6" : "#dc965e");
    cols[i] = pigment.r; cols[i+1] = pigment.g; cols[i+2] = pigment.b;
  }
  function eye(s: number, radius: number, z: number, tint: string) {
    const segments=close?24:8;
    for (let i = 0; i < segments; i++) {
      const p = (a: number) => [.247 + radius * Math.cos(a), .042 + radius * Math.sin(a), s*z];
      fin([[.247,.042,s*(z+.002)], p(i*tau/segments), p((i+1)*tau/segments)], tint);
    }
  }
  function fin(points: number[][], tint: string) {
    const i = pts.length / 3, c = new THREE.Color(tint);
    for (const p of points) { pts.push(...p); cols.push(c.r, c.g, c.b); }
    indices.push(i, i + 1, i + 2);
  }
  fin([[-.38,0,0],[-.65,.20,0],[-.55,0,0]], "#cd9462");
  fin([[-.38,0,0],[-.55,0,0],[-.65,-.18,0]], "#c5855c");
  fin([[.12,.12,0],[-.09,.25,0],[-.23,.09,0]], "#d8a66d");
  for (const s of [-1,1]) fin([[.12,0,s*.07],[-.12,-.11,s*.16],[-.04,-.05,s*.07]], "#dca56a");
  if(!distant) for (const s of [-1,1]) {
    eye(s, .032, .064, "#d1ae67");
    eye(s, .021, .067, "#231f21");
  }
  if(close){
    for(const side of [-1,1]){
      // Fin rays sweep back from the shoulder. A curved operculum follows the flank.
      for(let ray=0;ray<9;ray++){
        const f=ray/8;
        fin([[.12,.004,side*.07],[.12-.25*f,-.018-.09*f,side*(.078+.079*f)],
          [.124-.25*f,-.015-.09*f,side*(.079+.079*f)]],"#e5b788");
      }
      for(let k=0;k<12;k++){
        const edge=(i:number,offset:number)=>{
          const a=(i/12-.5)*1.9;
          return [.175-.055*Math.cos(a)+offset,.13*Math.sin(a),side*(.079*Math.cos(a)+.005)];
        };
        fin([edge(k,0),edge(k+1,0),edge(k,.004)],"#966a55");
        fin([edge(k,.004),edge(k+1,0),edge(k+1,.004)],"#966a55");
      }
    }
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

// Irregular pinnate plumes. Keep each pinna's attachment, twist and sweep
// stable across tiers, thinning out whole branches only in the distance.
function plumes(close:boolean,distant:boolean,macro=false){
  const shape=new PolypMesh();
  const roseBase=new THREE.Color("#c26158"),creamTip=new THREE.Color("#ffdba6");
  for(let i=-1;i<=1;i++){
    const h=i===0?1.25:i<0 ? .89 : 1.04;
    const phase=i*2.45+1;
    const spine=(t:number)=>v(
      i*(.043+.44*t)+.13*t*t+.06*t*Math.sin(t*5.3+phase),
      h*t-.065-.043*t*t*Math.cos(phase+3*t),
      t*(.094*Math.sin(t*4+phase)+i*.067));
    const sections=macro?52:close?24:distant?6:12;
    const steps=Array.from({length:sections+1},(_,j)=>j/sections);
    shape.tube(steps.map(spine),steps.map(t=>(.019-.016*t)*(1+.09*Math.cos(t*71))),
      steps.map(t=>t>.83?"#efaa8b":t>.43?"#ae4a57":"#782c48"),macro?11:close?7:4);
    // Alternate sides at unequal intervals. The pinnae lean with the
    // current and curl at their extremities, each in its own plane.
    const rand=mulberry32(1928+i),count=46+i*4;
    for(let j=0;j<count;j++){
      const sign=j%2?1:-1;
      const u=.106+.88*(j+rand()*.95)/count;
      const twist=phase*.33+.55*Math.sin(4*u+phase)+.44*(rand()-.5);
      const reach=(.128+rand()*.115)*Math.sin(Math.PI*u)**.68;
      const sweep=(.38+rand()*.54)*reach+.032;
      const curl=rand()*.59-.24;
      const rose=rand()>.58;
      if(distant ? (j%8>1) : !close && !macro && j%4>1)continue;
      const base=spine(u);
      const cross=v(sign*Math.cos(twist),-.2*i*sign,sign*Math.sin(twist));
      const side=v(-Math.sin(twist),0,Math.cos(twist));
      const branch=(t:number)=>base.clone()
        .addScaledVector(cross,reach*t*(1.11-.24*t*t))
        .addScaledVector(side,reach*(t*t*curl+.063*Math.sin(4.6*t)))
        .addScaledVector(up,sweep*(.23*t+.77*t*t)+.09*t*reach*Math.sin(6*t+j));
      const n=macro?8:close?4:distant?1:2;
      const arc=Array.from({length:n+1},(_,k)=>k/n);
      const root=macro ? .008 : close ? .009 : distant ? .028 : .016;
      shape.tube(arc.map(branch),arc.map(t=>root*(1-.86*t*t)),
        arc.map(t=>t>.91?"#edb597":t>.5?(rose?"#d57970":"#c4646c"):"#963952"),macro?7:close?5:3);
      if(!macro)continue;
      // Fine paired pinnules with paler tips grow on opposite faces.
      for(let k=1;k<n;k++){
        const t=k/n, s=k%2?1:-1, p=branch(t);
        const length=(.021+.034*Math.sin(Math.PI*t))*(.92+.31*Math.sin(2*j+k));
        const dir=side.clone().multiplyScalar(s*.70).addScaledVector(up,.80+.21*Math.sin(j)).addScaledVector(cross,.16+.3*t);
        const sweep=.014*Math.cos(phase+j*.72+k*.86);
        const mid=p.clone().addScaledVector(dir,length*.57).addScaledVector(cross,sweep*.22);
        const end=p.clone().addScaledVector(dir,length).addScaledVector(up,.009).addScaledVector(cross,sweep);
        const width=.0045+.0012*Math.sin(j+k);
        shape.tube([p,mid,end],[width*.66,width,.00042],["#af4e5a",rose?"#ed9b85":"#da766b","#ffe0b7"],5);
        // Stagger delicate side hairs so neighbouring blades interlace.
        for(let b=0;b<8;b++){
          const a=b<4?p:mid,z=b<4?mid:end;
          const root=a.clone().lerp(z,.19+.21*(b%4));
          const tip=root.clone().addScaledVector(cross,(b%2?1:-1)*width*(2.1+.43*Math.sin(k+b)))
            .addScaledVector(dir,length*(.17+.044*Math.cos(k+j)));
          shape.filament(root,tip,width*.22,roseBase,creamTip);
        }
      }
    }
  }
  return shape.finish();
}

// Bake shelter beneath overlapping fronds and inside the polyp canopy.
// Project the detailed crown along three local sky directions. Every tier
// samples the same canopy, with no shadow draw or texture fetch at runtime.
function shelter(crown: THREE.BufferGeometry, tiers: THREE.BufferGeometry[]) {
  const grid=64, top=new Float32Array(grid*grid);
  crown.computeBoundingSphere();
  const {center,radius}=crown.boundingSphere!;
  const scale=(grid-4)/(2.6*radius);
  const project=(x:number,y:number,lean:number,c:number)=>grid*.5+scale*(x-c+(y-center.y)*lean);
  const points=crown.getAttribute("position").array;
  const shade=(index:number,y:number)=>Math.min(1,Math.max(0,(top[index]-y)*scale*.3-.18));
  for(let j=0;j<3;j++){
    const dx=.74*Math.cos(tau*j/3),dz=.74*Math.sin(tau*j/3);
    top.fill(-Infinity);
    for(let i=0;i<points.length;i+=3){
      const y=points[i+1];
      const x=Math.round(project(points[i],y,dx,center.x));
      const z=Math.round(project(points[i+2],y,dz,center.z));
      const index=z*grid+x;
      top[index]=Math.max(top[index],y);
    }
    for(const tier of tiers){
      const pos=tier.getAttribute("position").array,color=tier.getAttribute("color").array;
      for(let i=0;i<pos.length;i+=3){
        const y=pos[i+1];
        const u=project(pos[i],y,dx,center.x),w=project(pos[i+2],y,dz,center.z);
        const x=Math.floor(u),z=Math.floor(w);
        if(x<0||x>=grid-1||z<0||z>=grid-1)continue;
        const a=z*grid+x,b=a+grid,fx=u-x,fz=w-z;
        const near=shade(a,y)*(1-fx)+shade(a+1,y)*fx;
        const far=shade(b,y)*(1-fx)+shade(b+1,y)*fx;
        const cover=near*(1-fz)+far*fz;
        color[i]*=1-.149*cover;
        color[i+1]*=1-.125*cover;
        color[i+2]*=1-.096*cover;
      }
    }
  }
}

const solitaryKind=9, plumeKind=10;
function buildReef(assets: FloorAssets, light: boolean) {
  const rand = mulberry32(923417);
  const group = new THREE.Group();
  const colonies=(close:boolean,distant=false,macro=false)=>[
    gorgonian(true,close,distant,macro),gorgonian(false,close,distant,macro),sponge(close,distant,macro),
    tuftShape(macro?46:close?26:9,374,.055,macro),anemones(close,distant,macro),ribbonClump(close,distant,macro),
    featherBed(close,distant,macro),seaWhips(close,distant,macro),cupGarden(close,distant,macro),
    anemones(close,distant,macro,true),plumes(close,distant,macro)
  ];
  const geos=colonies(false), closeGeos=colonies(true), distantGeos=colonies(false,true);
  const macroGeos=colonies(true,false,true);
  macroGeos.forEach((crown,kind)=>{
    if(kind!==3)shelter(crown,[crown,closeGeos[kind],geos[kind],distantGeos[kind]]);
  });
  const coral = benthicMaterial(), blades = benthicMaterial(true);
  const skin=reefSkin(), detailedCoral=benthicMaterial(false,skin);
  const fibres=reefSkin(true), detailedFrond=benthicMaterial(false,fibres);
  const tissue = new THREE.MeshStandardNodeMaterial({side:THREE.DoubleSide,roughness:.43});
  const pigment=anemonePigment(attribute("color","vec3"),varying(positionGeometry));
  const sway=sin(sea.clock.mul(1.39).add(positionGeometry.x.mul(13)).add(positionGeometry.z.mul(8)).add(positionLocal.z));
  const flex=positionGeometry.y.max(0).pow(2).mul(sway).mul(.084);
  tissue.positionNode=positionLocal.add(vec3(flex,0,flex.mul(.42)));
  tissue.colorNode=pigment;
  underSea(tissue,pigment,{through:pigment.mul(.62),caustics:"vertex"});
  const crust = [uniform(new THREE.Color("#bb8573")), uniform(new THREE.Color("#8c885e"))];
  const outcrops=assets.rocks.filter(rock=>rock.light.index!.count<=2400*3);
  const scans=[0,.24,.5,.75,1].map(f=>outcrops[Math.round(f*(outcrops.length-1))]);
  // Offline meshoptimizer reductions of the existing rock LODs. Reuse the
  // scan vertices so all three levels share UVs, normals and GPU buffers.
  const farRocks=scans.map(({geometry,light})=>{
    const far=new THREE.BufferGeometry();
    for(const key of ["position","normal","uv"]) far.setAttribute(key,light.getAttribute(key));
    const indices=(distantIndices as Record<string,number[]>)[geometry.name];
    far.setIndex(indices ?? light.index);
    return far;
  });
  const mats = scans.map(scan => reefRockMaterial(scan, crust, assets));
  const shapes = [...geos, ...scans.map(scan => scan.light)];
  const fineShapes=[...closeGeos,...scans.map(scan=>scan.geometry)];
  // One draw per visible species and LOD. The original transforms stay fixed
  // while the visible prefix follows the camera, so turning costs no replanting.
  const matrices = shapes.map(() => [] as THREE.Matrix4[]);
  const obj = new THREE.Object3D();
  const lodge=(kind:number,size:number,pos:THREE.Vector3,normal:THREE.Vector3)=>{
    obj.position.copy(pos).addScaledVector(normal,-.035*size);
    obj.quaternion.setFromUnitVectors(up,normal);
    obj.rotateY(rand()*tau);
    obj.scale.set(size,size*(.78+rand()*.4),size);
    obj.updateMatrix();
    matrices[kind].push(obj.matrix.clone());
  };
  function seed(kind: number, along: number, across: number, size: number, colonize=false, basin=false) {
    // Leave the station apron and its approach channel open.
    if (!basin && along > 43 && along < 64 && Math.abs(across) < 13) return;
    if (basin) {
      if (Math.abs(across) < 1.9 && along < 48) return;
      // Keep the ROV circuit low, with an extra metre for the corners.
      const border = Math.max(Math.abs(across-.5)-12.5,Math.abs(along-54)-12);
      if (border < 2 + size && kind >= geos.length && size > .52) return;
      if (border < 2 && size > .62) size = .62;
    }
    const { x, z } = shelfPoint(along, across);
    const y = shelfFloor(x, z), e = .15;
    if(insideCave(x,y,z,.45+size*.55))return;
    const normal = v(shelfFloor(x-e, z) - shelfFloor(x+e, z), 2*e, shelfFloor(x, z-e) - shelfFloor(x, z+e)).normalize();
    const rock = kind >= geos.length;
    obj.position.set(x, y, z).addScaledVector(normal, rock ? -size * .19 : -.04 * size);
    obj.quaternion.setFromUnitVectors(up, normal);
    obj.rotateY(rand() * tau);
    obj.scale.set(size * (rock ? 1.55 : 1), size * (rock ? .83 : 1), size * (.78 + .37 * rand()));
    obj.updateMatrix();
    matrices[kind].push(obj.matrix.clone());
    if(rock && colonize){
      // Root colonies in exposed triangles from the scan itself, above the reef foundation.
      const transform=obj.matrix.clone(), normalMatrix=new THREE.Matrix3().getNormalMatrix(transform);
      const stone=shapes[kind], vertices=stone.getAttribute("position"), normals=stone.getAttribute("normal");
      const point=new THREE.Vector3(), outward=new THREE.Vector3();
      for(let j=0;j<(light?5:10);j++){
        const k=stone.index!.getX(Math.floor(rand()*stone.index!.count));
        outward.fromBufferAttribute(normals,k).applyNormalMatrix(normalMatrix);
        if(outward.dot(normal)<.30)continue;
        point.fromBufferAttribute(vertices,k).applyMatrix4(transform);
        if(point.y<shelfFloor(point.x,point.z)-.03)continue;
        const species=j%4===0?0:j%4===1?2:j%4===2?4:5;
        lodge(species,.46+rand()*.92,point,outward);
      }
    }
  }
  // Stagger rock heads along the rim and terraces. Each carries its own attached growth.
  for(let across=-47;across<47;across+=light?2.7:1.85){
    for(const offset of [-5.8,-2.6,-.2,1.6,3.1,4.2,5.1,6.6,8.5]){
      const side=across+(rand()-.5)*1.8;
      const along=shelfLip(side)+offset+(rand()-.5)*1.05;
      seed(geos.length+Math.floor(rand()*scans.length),along,side,1.7+rand()*2.7,true);
      seed(offset<2?5:4,along+.8,side+.5,.65+rand()*.92);
    }
  }
  for (let i = 0; i < (light ? 200 : 350); i++) {
    const across = (rand() - .5) * 94;
    const offset = i % 5 === 0 ? 10 + rand() * 19 : -5 + rand() * 16;
    const along = shelfLip(across) + offset;
    seed(geos.length + Math.floor(rand() * scans.length), along, across, .85 + rand() ** 2 * 3.8);
    const kind = Math.floor(rand() * solitaryKind);
    for (let j = 0; j < (light ? 3 : 5); j++) {
      const offsetAcross = across + (rand() - .5) * 4.5;
      seed(kind, along + shelfLip(offsetAcross) - shelfLip(across) + (rand() - .5) * 2, offsetAcross, .32 + rand() ** 2 * 1.05);
    }
  }
  // Broken buttresses project from the face, with taller stone heads at the rim.
  for(const ridge of [-37,-25,-8,12,31,44]){
    for(let k=0;k<6;k++){
      const across=ridge+Math.sin(k*1.6)*1.5;
      seed(geos.length+k%scans.length,shelfLip(across)-1.4+k*1.55,across,5.4+rand()*4.8,true);
    }
  }
  // Low mats grow among the piles. Keep the hatch stairs and ROV lanes clear.
  for(let patch=0;patch<(light?100:185);patch++){
    const across=(rand()-.5)*69, along=44+rand()*29;
    if(Math.abs(across)<1.7 && along<48)continue;
    const kind=[3,5,6,6,4,2,7,7][patch%8];
    for(let i=0;i<7;i++)seed(kind,along+(rand()-.5)*2,across+(rand()-.5)*2,.24+rand()*.64,false,true);
  }

  // Fingers of exposed bedrock radiate away from the station. Large heads
  // shelter small stone fragments and taper into beds of polyps and red algae.
  const gardenKinds = [8, 6, 5, 4, 3, 7, 2];
  for (let ridge = 0; ridge < (light ? 31 : 51); ridge++) {
    const angle = ridge * 2.39996;
    const along = 54 + Math.sin(angle) * (10 + rand()*9);
    const across = Math.cos(angle) * (12 + rand()*13);
    const species = gardenKinds[ridge % gardenKinds.length];
    for (let j = 0; j < 6; j++) {
      const a = along + Math.sin(angle)*j*.95 + rand()-.5;
      const b = across + Math.cos(angle)*j*1.2 + Math.sin(j*1.34);
      if (a < shelfLip(b)+10.5) continue;
      const size = (.48 + rand()*.53) * (4.2 - j*.71);
      seed(geos.length+Math.floor(rand()*scans.length),a,b,size,j<2,true);
      for (let k=0; k<(light?3:5); k++) {
        const side = k%2 ? 1 : -1;
        const width = side*(.36*size + .35 + rand()*.95);
        seed(k===0 ? 8 : species, a+Math.cos(angle)*width+rand()-.5,
          b-Math.sin(angle)*width+rand()-.5, .25+rand()*.86,false,true);
      }
    }
  }
  // Fine rock fragments sit between stands of soft coral in the station light.
  for (let i=0; i<(light?46:88); i++) {
    const across=(rand()-.5)*32, along=43+rand()*23;
    if (Math.abs(across)<1.9 && along<48) continue;
    seed(geos.length+i%scans.length,along,across,.19+rand()*.32,false,true);
    for (let j=0; j<5; j++) {
      const twist=j*2.4, reach=.22+.14*j;
      seed(j<3?8:6,along+Math.cos(twist)*reach,across+Math.sin(twist)*reach,.16+rand()*.48,false,true);
    }
  }

  // Sample the cliff by elevation. Equal spacing in plan view leaves long,
  // bare strips where the middle terrace turns nearly vertical.
  function wallPoint(across:number,height:number){
    let lo=shelfLip(across), hi=lo+10;
    for(let i=0;i<15;i++){
      const mid=(lo+hi)*.5, p=shelfPoint(mid,across);
      if(shelfFloor(p.x,p.z)>height)lo=mid;
      else hi=mid;
    }
    const p=shelfPoint((lo+hi)*.5,across);
    return v(p.x,height,p.z);
  }

  // Lithified shelves turn outward from the wall. Use the scan's actual
  // dimensions so even a thin slab has a solid root in the cliff.
  const bounds=scans.map(({light:geometry})=>{
    geometry.computeBoundingBox();
    return geometry.boundingBox!.getSize(new THREE.Vector3());
  });
  const origin=shelfPoint(0,0);
  function ledge(anchor:THREE.Vector3,width:number,height:number,reach:number,life:number){
    const id=Math.floor(rand()*scans.length), stone=scans[id].light, box=bounds[id];
    // A shallow notch through the top beds frames the station below.
    // Taper projection here instead of removing the rock or its growth.
    const side=Math.abs((anchor.x-origin.x)*shelfCos+(anchor.z-origin.z)*shelfSin);
    const notch=(1-THREE.MathUtils.smoothstep(side,1.6,5.2))*THREE.MathUtils.smoothstep(anchor.y,-6,-2);
    reach*=1-.84*notch;
    height*=1-.25*notch;
    obj.position.copy(anchor);
    obj.rotation.set(.23*(rand()-.5),-shelfHeading+(rand()-.5)*.42,(rand()-.5)*.33,"YXZ");
    obj.scale.set(width/box.x,height/box.y,reach/box.z);
    obj.translateY(-height*.5);
    obj.translateZ(-reach*.16);
    obj.updateMatrix();
    const transform=obj.matrix.clone();
    matrices[geos.length+id].push(transform);
    const normalMatrix=new THREE.Matrix3().getNormalMatrix(transform);
    const vertices=stone.getAttribute("position"),normals=stone.getAttribute("normal");
    for(let i=0;i<life;i++){
      const k=stone.index!.getX(Math.floor(rand()*stone.index!.count));
      const normal=v(0,0,0).fromBufferAttribute(normals,k).applyNormalMatrix(normalMatrix);
      const point=v(0,0,0).fromBufferAttribute(vertices,k).applyMatrix4(transform);
      if(normal.y<-.16 || point.y<shelfFloor(point.x,point.z)-.04)continue;
      const species=[4,8,0,1,6,2,7,3][i%8];
      lodge(species,.19+rand()**2*.89,point,normal);
    }
  }

  // Follow the two broken margins independently. Thick brows shelter a
  // slumped rubble floor, with sparse gaps between adjoining ledges.
  for(const cave of shelfCaves){
    for(let u=-cave.rx-.7;u<cave.rx+.7;u+=.61+rand()*.6){
      const across=cave.across+u;
      let top=-Infinity,bottom=Infinity;
      for(let h=cave.y-4.6;h<=cave.y+4.6;h+=.14){
        const p=wallPoint(across,h);
        if(insideCave(p.x,p.y,p.z)){
          top=Math.max(top,h);bottom=Math.min(bottom,h);
        }
      }
      if(!Number.isFinite(top)){
        ledge(wallPoint(across,cave.y+rand()-.5),1.6+rand()*1.8,2.8+rand()*2.6,2+rand()*2,12);
        continue;
      }
      const flank=Math.min(1,Math.abs(u)/cave.rx);
      const brow=.68+rand()*.94;
      ledge(wallPoint(across,top+brow*.32),1.8+rand()*2.3,brow,1.6+rand()*2.9,16);
      ledge(wallPoint(across,bottom-.36),1.1+rand()*1.8,.84+flank,1.4+rand()*1.7,11);
      for(let j=0;j<3;j++){
        const r=.24+rand()*.68;
        ledge(wallPoint(across+rand()-.5,bottom-rand()*1.3),1.4*r,r,1.7*r,4);
      }
    }
  }
  // Interrupted bands of outcrop run past the chambers, tapering into
  // smaller heads. Keep the open middle of each passage free.
  for(let i=0;i<32;i++){
    const origin=rand()*82-41, depth=1.5+rand()**1.6*28;
    const slope=rand()*.48-.24;
    for(let j=0;j<5;j++){
      const across=origin+j*1.33, h=-depth+j*slope+rand()*.42;
      const point=wallPoint(across,h);
      if(insideCave(point.x,point.y,point.z,2))continue;
      const size=(1-j*.13)*(1.3+rand()*2.4);
      ledge(point,size*1.55,size*.65,size*1.16,light?6:13);
    }
  }

  // Skirt the swim line with broken patches of rock and grazing habitat.
  // Low rubble crosses the path, taller heads sit to either side.
  for(let i=0;i<(light?27:43);i++){
    const along=3+rand()*22, across=(i%2?1:-1)*(1.6+rand()*7.6);
    const size=.85+rand()*1.44;
    seed(geos.length+i%scans.length,along,across,size,true);
    for(let j=0;j<(light?4:7);j++){
      const a=along+Math.cos(2.4*j)*(.44+rand()),b=across+Math.sin(2.4*j)*(.47+rand());
      seed(geos.length+j%scans.length,a,b,.22+rand()*.51);
      seed([solitaryKind,5,6,4,3,plumeKind,8][j],a,b,.34+rand()*.83);
    }
  }
  // Offset successive beds so their ends overlap. Leave room around
  // entrances and preserve the sightline down the centre of the drop.
  for(let band=0;band<11;band++){
    for(let side=-45+rand()*3;side<45;side+=2.65+rand()*1.7){
      const depth=1.6+band*2.84+Math.sin(.36*side+band*.71)*1.21+rand()*.78;
      const point=wallPoint(side,-depth);
      if(insideCave(point.x,point.y,point.z,2.25))continue;
      const width=3.7+rand()*3.8;
      ledge(point,width,2.1+rand()*2.26,1.5+rand()*1.85,light?3:6);
      if(!light || rand()>.45){
        const toe=wallPoint(side+1.1,-depth-1.07);
        if(!insideCave(toe.x,toe.y,toe.z,1.25))ledge(toe,1.3+rand()*1.7,.67+rand(),1.9+rand()*1.6,3);
      }
      for(let j=0;j<(light?2:3);j++){
        const b=side+j*.86-.93;
        const p=wallPoint(b,-depth+(j-1)*.84);
        if(insideCave(p.x,p.y,p.z,1.5))continue;
        const distance=(p.x-origin.x)*shelfSin-(p.z-origin.z)*shelfCos;
        const kind=j===0?solitaryKind:j===1?plumeKind:[0,1,5,7][band%4];
        seed(kind,distance,b,j===0?2.3+rand()*2.35:1.22+rand()*1.36);
      }
    }
  }

  // Build up fractured shelves in the space between the station and
  // the patrol lane. Work in metres regardless of the source scan scale.
  for(const [x,z,size] of basinBeds){
    for(let j=0;j<5;j++){
      const angle=j*2.4+x;
      const reach=j===0?0:size*(.38+rand()*.24);
      const a=52-z+Math.sin(angle)*reach,b=x+Math.cos(angle)*reach;
      const pt=shelfPoint(a,b),width=size*(j===0?1:.18+rand()*.33);
      const height=width*(.48+rand()*.47);
      ledge(v(pt.x,shelfFloor(pt.x,pt.z)+height*.19,pt.z),width,height,width*.85,light?5:11);
      if(j)seed(j%2?plumeKind:solitaryKind,a,b,.58+rand()*.63,false,true);
    }
  }

  // Dress the *finished* reef. A face exposed while seeding a ledge may
  // subsequently be buried by a neighbouring boulder. Share a local triangle
  // hierarchy across all copies of a scan, with a coarse world grid above it.
  // The builder sorts triangles, so give it a private copy of the index.
  const rockTrees=scans.map(({geometry})=>{
    const proxy=new THREE.BufferGeometry();
    proxy.setAttribute("position",geometry.getAttribute("position"));
    proxy.setIndex(geometry.index!.clone());
    return new MeshBVH(proxy);
  });
  type Rock={tree:MeshBVH;box:THREE.Box3;world:THREE.Matrix4;inverse:THREE.Matrix4;normal:THREE.Matrix3};
  const cells=new Map<number,Rock[]>();
  const key=(x:number,y:number,z:number)=>x*65536+y*256+z;
  scans.forEach(({geometry},i)=>{
    if(!geometry.boundingBox)geometry.computeBoundingBox();
    for(const world of matrices[geos.length+i]){
      const box=geometry.boundingBox!.clone().applyMatrix4(world);
      const rock={tree:rockTrees[i],box,world,inverse:world.clone().invert(),normal:new THREE.Matrix3().getNormalMatrix(world)};
      // Include the full probe length, so one lookup covers the cast.
      const lo=box.min.clone().addScalar(-2).multiplyScalar(.25).floor();
      const hi=box.max.clone().addScalar(2).multiplyScalar(.25).floor();
      for(let x=lo.x;x<=hi.x;x++)for(let y=lo.y;y<=hi.y;y++)for(let z=lo.z;z<=hi.z;z++){
        const id=key(x,y,z), list=cells.get(id);
        if(list)list.push(rock);else cells.set(id,[rock]);
      }
    }
  });
  const probe=new THREE.Ray(),localRay=new THREE.Ray(),hitNormal=v(0,0,0),testNormal=v(0,0,0);
  function cast(root:THREE.Vector3,axis:THREE.Vector3,reach:number,below:number){
    const rocks=cells.get(key(Math.floor(root.x*.25),Math.floor(root.y*.25),Math.floor(root.z*.25)));
    let best=-below;
    probe.origin.copy(root).addScaledVector(axis,reach);
    probe.direction.copy(axis).negate();
    if(rocks)for(const rock of rocks){
      if(!probe.intersectsBox(rock.box))continue;
      localRay.copy(probe).applyMatrix4(rock.inverse);
      const hit=rock.tree.raycastFirst(localRay,THREE.DoubleSide);
      if(!hit?.face)continue;
      const h=reach-hit.point.applyMatrix4(rock.world).distanceTo(probe.origin);
      testNormal.copy(hit.face.normal).applyNormalMatrix(rock.normal);
      // The probe can begin inside a massive buttress, in which case the
      // first intersection is its exit. Never use that back face as soil.
      if(testNormal.dot(axis)<0 && h<0)return Infinity;
      if(h<=best)continue;
      best=h;
      hitNormal.copy(testNormal);
    }
    return best;
  }
  const root=v(0,0,0),axis=v(0,0,0),foot=v(0,0,0),spin=new THREE.Quaternion();
  const moss:THREE.Matrix4[]=[];
  const scatter=mulberry32(5591);
  for(let kind=0;kind<geos.length;kind++){
    matrices[kind]=matrices[kind].filter(matrix=>{
      matrix.decompose(root,obj.quaternion,obj.scale);
      axis.copy(up).applyQuaternion(obj.quaternion);
      const size=obj.scale.x;
      const lift=cast(root,axis,2,.06);
      if(lift>-.06){
        if(!Number.isFinite(lift)||hitNormal.dot(axis)<.28)return false;
        root.addScaledVector(axis,lift);
        spin.setFromUnitVectors(axis,hitNormal);
        obj.quaternion.premultiply(spin);
        axis.copy(hitNormal);
      }else{
        // Bare terrain. Restore the support from the original small embed.
        root.addScaledVector(axis,.04*size);
      }
      if(root.y<shelfFloor(root.x,root.z)-.05||insideCave(root.x,root.y,root.z,.12))return false;
      if(kind===4 || kind===8 || kind===2){
        // Multi-foot colonies must sit on the entire contact patch. Check
        // each satellite disc against the local slope and nearby rocks.
        const arms=kind===4?3:kind===8?4:5;
        let fit=false;
        for(let attempt=0;attempt<2&&!fit;attempt++){
          fit=true;
          for(let j=1;j<=arms;j++){
            const a=2.4*j, r=kind===4 ? .34 : kind===8 ? .26 : .25*Math.sqrt(j/6);
            if(kind===8)foot.set(Math.sin(a)*r,0,Math.cos(a)*r);
            else foot.set(Math.cos(a)*r,0,Math.sin(a)*r);
            foot.multiply(obj.scale).applyQuaternion(obj.quaternion).add(root);
            const h=cast(foot,axis,1,.3);
            const tolerance=.078*obj.scale.y;
            // Test ground contact along the normal even on steep walls,
            // where a few centimetres outward can span metres of elevation.
            foot.addScaledVector(axis,tolerance);
            if(h>tolerance || foot.y<shelfFloor(foot.x,foot.z)){
              fit=false;break;
            }
            foot.addScaledVector(axis,-2*tolerance);
            if(h < -tolerance && foot.y>shelfFloor(foot.x,foot.z)){
              fit=false;break;
            }
          }
          if(!fit)obj.scale.multiplyScalar(.58);
        }
        if(!fit)return false;
      }
      obj.position.copy(root).addScaledVector(axis,-.043*obj.scale.y);
      obj.updateMatrix();
      matrix.copy(obj.matrix);
      if(lift>-.06 && scatter()<(light?.19:.39)){
        // Short tufts on the margins of the colony, each with its own anchor.
        const angle=scatter()*tau, r=obj.scale.x*.38;
        foot.set(Math.cos(angle)*r,0,Math.sin(angle)*r).applyQuaternion(obj.quaternion).add(root);
        const h=cast(foot,axis,.75,.17);
        if(h>-.17 && h<.18 && hitNormal.dot(axis)>.48){
          foot.addScaledVector(axis,h);
          if(foot.y>=shelfFloor(foot.x,foot.z)){
            obj.position.copy(foot).addScaledVector(hitNormal,-.006);
            obj.quaternion.setFromUnitVectors(up,hitNormal);
            obj.rotateY(angle);
            const span=.055+scatter()*.12;
            obj.scale.set(span,.032+scatter()*.068,span);
            obj.updateMatrix();
            moss.push(obj.matrix.clone());
          }
        }
      }
      return true;
    });
  }
  matrices[3].push(...moss);
  // Start outside the ledges and find the first outward-facing holdfast
  // support. Only bend the foot of each stalk, leaving its canopy in place.
  const groves=cliffGroves.map(crown=>{
    const origin=v(crown.x,crown.ground,crown.z);
    if(crown.basin){
      let lift=0;
      for(let h=8;h>=0;h-=2){
        foot.copy(origin).addScaledVector(up,h);
        const hit=cast(foot,up,2,2);
        if(Number.isFinite(hit) && hit>-2 && hitNormal.y>.08){
          lift=Math.max(0,h+hit);
          break;
        }
      }
      const stems=crown.stems.map(stem=>stem.map(p=>({...p,y:p.y+lift-.045})));
      return {...crown,stems,ground:crown.ground+lift};
    }
    axis.set(shelfSin,0,-shelfCos);
    let lift=0;
    for(let d=8;d>=0;d-=2){
      foot.copy(origin).addScaledVector(axis,d);
      const hit=cast(foot,axis,2,2);
      if(Number.isFinite(hit) && hit> -2 && hitNormal.dot(axis)>.12){
        lift=Math.max(0,d+hit-.055);
        break;
      }
    }
    if(!lift)return crown;
    const stems=crown.stems.map(stem=>{
      const extent=stem[stem.length-1];
      const projected=(extent.x-origin.x)*axis.x+(extent.z-origin.z)*axis.z;
      return stem.map((p,i)=>{
        const forward=(p.x-origin.x)*axis.x+(p.z-origin.z)*axis.z;
        const clearance=lift+(1-Math.exp(-i*.24))*Math.max(1,projected-lift);
        const shift=Math.max(0,clearance-forward);
        return {...p,x:p.x+shift*axis.x,z:p.z+shift*axis.z};
      });
    });
    return {...crown,stems,x:stems[0][0].x,z:stems[0][0].z};
  });

  // Only instance transforms are needed once the static reef is dressed.
  cells.clear();
  rockTrees.length=0;

  const meshes:THREE.InstancedMesh[]=[];
  const bristles=new Map([
    [4,bristleLayer(macroGeos[4],light?4100:9300,.0135,534)],
    [solitaryKind,bristleLayer(macroGeos[solitaryKind],light?2900:6650,.014,803)]
  ]);
  const undercoat=new Map([
    [4,bristleLayer(macroGeos[4],light?7100:20800,.0098,4322,true)],
    [solitaryKind,bristleLayer(macroGeos[solitaryKind],light?5850:17000,.010,7112,true)]
  ]);
  const groups=matrices.map((instances,kind)=>{
    const anemone=kind===4||kind===solitaryKind;
    const material=kind===3?blades:anemone?tissue:kind<geos.length?coral:mats[kind-geos.length];
    let extent=0;
    const levels=[shapes[kind],fineShapes[kind]];
    if(kind<geos.length) levels.push(distantGeos[kind],macroGeos[kind]);
    if(kind>=geos.length) levels.push(farRocks[kind-geos.length]);
    const fringe=bristles.get(kind);
    const down=undercoat.get(kind);
    if(fringe && down)levels.push(fringe,down);
    const pools=levels.map(shape=>{
      if (!shape.boundingSphere) shape.computeBoundingSphere();
      const ball=shape.boundingSphere!;
      extent=Math.max(extent,ball.radius+ball.center.length());
      const frond=kind===5 || kind===6 || kind===plumeKind;
      const surface=material===coral && shape===macroGeos[kind] ?
        (frond ? detailedFrond : detailedCoral) : material;
      const mesh=new THREE.InstancedMesh(shape,surface,instances.length);
      mesh.count=0;
      mesh.frustumCulled=false;
      meshes.push(mesh);
      return {mesh, slots:new Int32Array(instances.length).fill(-1), dirty:false};
    });
    // Non-uniform shelves can be much wider than they are tall. Fit each
    // sphere to the transformed box rather than stretching every axis equally.
    const radii=instances.map(m=>{
      if(kind<geos.length)return extent*m.getMaxScaleOnAxis()+.19;
      const box=bounds[kind-geos.length], e=m.elements;
      return Math.hypot(box.x*.5*Math.hypot(e[0],e[1],e[2]),
        box.y*Math.hypot(e[4],e[5],e[6]),box.z*.5*Math.hypot(e[8],e[9],e[10]))+.04;
    });
    const limits=instances.map((m,i)=>kind<geos.length?4.6+m.getMaxScaleOnAxis()*.8:Math.min(7.5+radii[i],3.4+8*radii[i]));
    const farLimits=instances.map((m,i)=>kind<geos.length?Math.max(13,Math.min(26,21*m.getMaxScaleOnAxis())):Math.max(13,6.5*radii[i]));
    // A tall plume may brush the lens several metres from its holdfast.
    // Measure against its crown, including the reach of the outer branches.
    const activeLevels=new Uint8Array(instances.length);
    const macro=kind<geos.length ? instances.map((matrix,i)=>{
      const ball=macroGeos[kind].boundingSphere!;
      const centre=ball.center.clone().applyMatrix4(matrix);
      const scale=matrix.getMaxScaleOnAxis();
      const reach=ball.radius*scale;
      const limit=reach+Math.min(light?3.1:4.75,scale*(light?1.85:2.85));
      const geometry=macroGeos[kind];
      const triangles=(geometry.index?.count ?? geometry.getAttribute("position").count)/3;
      return {centre,limit,triangles,score:0,i,levels:activeLevels,
        extra:fringe ? fringe.index!.count/3 : 0, fineLimit:reach+Math.min(1.5,scale*.87), fine:false,
        downCost:down ? down.index!.count/3 : 0, downLimit:reach+Math.min(.64,scale*.37), down:false};
    }):null;
    // Small growth disappears into the water well before the outcrop it
    // lives on. Keep long plumes and full-size rocks visible in the haze.
    const cutoffSq=instances.map((m,i)=>{
      const size=kind<geos.length?m.getMaxScaleOnAxis():radii[i];
      const range=kind<geos.length?Math.max(15,Math.min(52,12+22*size)):Math.max(19,Math.min(64,16+32*size));
      return range*range;
    });
    return {instances,pools,limits,radii,farLimits,macro,cutoffSq,
      levels:activeLevels,visible:new Int32Array(instances.length),count:0};
  });
  // Rank only visible candidates, and keep the previous selection slightly
  // longer to avoid swapping back and forth as the camera bobs.
  const candidates:NonNullable<(typeof groups)[number]["macro"]>[number][]=[];
  function updateDetail(eye:THREE.Vector3) {
    candidates.length=0;
    for(const group of groups) {
      const {instances,limits,radii,farLimits,macro,cutoffSq,levels,visible}=group;
      group.count=0;
      for(let i=0;i<instances.length;i++){
        const e=instances[i].elements;
        if(!seen(e[12],e[13],e[14],radii[i]))continue;
        const distanceSq=(e[12]-eye.x)**2+(e[13]-eye.y)**2+(e[14]-eye.z)**2;
        if(distanceSq>cutoffSq[i])continue;
        visible[group.count++]=i;
        const last=levels[i];
        const radius=limits[i]+(last===1 || last===3 ? .95 : 0);
        const far=farLimits[i]+(last===2 ? 0 : 2);
        levels[i]=distanceSq<radius*radius ? 1 : distanceSq>far*far ? 2 : 0;
        if(!macro)continue;
        const crown=macro[i], reach=crown.limit+(last===3 ? .45 : 0);
        const score=crown.centre.distanceToSquared(eye)/(reach*reach);
        if(score>=1)continue;
        levels[i]=1;
        crown.score=score;
        candidates.push(crown);
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    let remaining=light?210000:540000;
    // This last layer shares its parent's transform and tissue shader.
    // Never render hairs without the matching high-detail crown.
    let spare=light?50000:135000;
    for(const entry of candidates){
      const threshold=entry.fineLimit+(entry.fine ? .18 : 0);
      const closeRange=entry.downLimit+(entry.down ? .09 : 0);
      entry.fine=entry.down=false;
      if(entry.triangles>remaining)continue;
      entry.levels[entry.i]=3;
      remaining-=entry.triangles;
      if(entry.extra && entry.extra<=spare && entry.centre.distanceToSquared(eye)<threshold**2){
        entry.fine=true;
        spare-=entry.extra;
        if(entry.downCost<=spare && entry.centre.distanceToSquared(eye)<closeRange**2){
          entry.down=true;
          spare-=entry.downCost;
        }
      }
    }
    for(const {instances,pools,levels,visible,count,macro} of groups){
      for(const pool of pools){
        pool.mesh.count=0;
        pool.dirty=false;
      }
      for(let j=0;j<count;j++){
        const i=visible[j], matrix=instances[i];
        const last=levels[i]===3 && macro?.[i].fine ? (macro[i].down ? 5 : 4) : levels[i];
        for(let level=levels[i];level<=last;level++){
          const pool=pools[level], slot=pool.mesh.count++;
          if(pool.slots[slot]===i) continue;
          pool.slots[slot]=i;
          pool.mesh.setMatrixAt(slot,matrix);
          pool.dirty=true;
        }
      }
      for(const {mesh,dirty} of pools){
        mesh.visible=mesh.count>0;
        if(dirty)sendFirst(mesh.instanceMatrix,mesh.count);
      }
    }
  }

  const fishGeos=[anthias(),anthias(true),anthias(false,true)],fishMat=benthicMaterial();
  const pose=attribute("swimSide","vec4");
  const beat=sin(sea.clock.mul(10).add(pose.w).add(positionGeometry.x.mul(4)));
  fishMat.positionNode=positionLocal.add(pose.xyz.mul(beat).mul(positionGeometry.x.negate().max(0)).mul(.23));
  const localCount=light?240:510;
  const count=localCount+(light?520:1420);
  const schools=fishGeos.map(geo=>{
    const fish=new THREE.InstancedMesh(geo,fishMat,count);
    const side=new THREE.InstancedBufferAttribute(new Float32Array(count*4),4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("swimSide",side);

    fish.frustumCulled=false;fish.count=0;
    return {fish,side};
  });
  group.add(...meshes,...schools.map(s=>s.fish));
  const swarms=[[-14,1,2.8],[2,.2,3.4],[15,2,2.2],[-8,5.2,4.5],[3,7.7,6],[20,7.8,6]].map(([across,offset,height])=>{
    const {x,z}=shelfPoint(shelfLip(across)+offset,across);
    return {x,z,y:shelfFloor(x,z)+height};
  });
  const school = Array.from({ length: count }, (_, i) => ({
    home: swarms[i % swarms.length], dx: (rand()-.5)*6.5, dy: (rand()-.5)*2.6, dz: (rand()-.5)*3.8,
    close:false, distant:true, phase: rand()*.8, size: .22 + rand()*.20, escape: new THREE.Vector3()
  }));
  // Sample the lip at 10 cm intervals across the shoals' 37 m corridor.
  // This avoids evaluating the terrain twice per fish on every frame.
  const lipSamples=Float32Array.from({length:401},(_,i)=>shelfLip(i*.1-20));
  function lipAt(side:number){
    const u=(side+20)*10, i=Math.floor(u);
    return lipSamples[i]+(lipSamples[i+1]-lipSamples[i])*(u-i);
  }
  const start=shelfPoint(0,0);
  const away = new THREE.Vector3();
  function update(t: number, dt: number, eye: THREE.Vector3) {
    updateDetail(eye);
    for(const {fish} of schools)fish.count=0;
    school.forEach((f, i) => {
      let vx:number,vz:number;
      if(i<localCount){
        const angle=t*.24+f.phase+(i%swarms.length)*1.2;
        const x=f.home.x+f.dx+4*Math.cos(angle), z=f.home.z+f.dz+2.8*Math.sin(angle);
        obj.position.set(x,Math.max(f.home.y+f.dy+Math.sin(angle*2+f.phase)*.45,shelfFloor(x,z)+.65),z);
        vx=-4*Math.sin(angle); vz=2.8*Math.cos(angle);
      }else{
        // Two long shoals fold around the shelf at different depths. Sample
        // the route just ahead so the fish bank with each bend in the lip.
        const deep=i%2===0, phase=t*(deep ? .071 : .094)+f.dx*.153+(deep?2.4:0);
        const across=Math.sin(phase)*17+f.dy;
        const offset=(deep?10.6:6.4)+Math.cos(phase)*2.1+f.dz*.68;
        const along=lipAt(across)+offset;
        const x=start.x+along*shelfSin+across*shelfCos;
        const z=start.z-along*shelfCos+across*shelfSin;
        const y=(deep?-13.4:-3.1)+f.dy+1.45*Math.sin(phase*3)+.31*Math.sin(t*1.1+f.dx+f.phase*6);
        obj.position.set(x,y,z);
        const ahead=17*Math.sin(phase+.04)+f.dy;
        const advance=lipAt(ahead)+offset+2.1*(Math.cos(phase+.04)-Math.cos(phase))-along;
        vx=(advance*shelfSin+(ahead-across)*shelfCos)*6;
        vz=((ahead-across)*shelfSin-advance*shelfCos)*6;
      }
      away.copy(obj.position).sub(eye);
      const distance = away.length();
      away.multiplyScalar(Math.max(0, 4-distance) / Math.max(.001, distance));
      f.escape.lerp(away, 1-Math.exp(-dt*3));
      obj.position.add(f.escape);
      if (f.escape.lengthSq()>.0001) obj.position.y = Math.max(obj.position.y, shelfFloor(obj.position.x,obj.position.z) + .35);
      if (!seen(obj.position.x,obj.position.y,obj.position.z,f.size)) return;
      obj.rotation.set(0, Math.atan2(-vz-f.escape.z,vx+f.escape.x), .07*Math.cos(t+f.phase*6));
      obj.scale.setScalar(f.size); obj.updateMatrix();
      f.close=distance<(f.close?4.1:3.4);
      f.distant=distance>(f.distant?9:11);
      const {fish,side}=schools[f.distant?2:Number(f.close)],slot=fish.count++;
      fish.setMatrixAt(slot,obj.matrix);
      const m = obj.matrix.elements;
      side.setXYZW(slot,m[8],m[9],m[10],i*2.1);
    });
    for(const {fish,side} of schools){
      fish.visible=fish.count>0;
      if(fish.count){
        sendFirst(fish.instanceMatrix,fish.count);
        sendFirst(side,fish.count);
      }
    }
  }
  return { group, update, groves, owned: [...geos,...closeGeos,...distantGeos,...farRocks, ...macroGeos, ...bristles.values(), ...undercoat.values(), tissue, coral, blades, detailedCoral, skin, detailedFrond, fibres, ...mats, ...meshes, ...fishGeos,fishMat,...schools.map(s=>s.fish)] };
}

export function CliffReef() {
  const { tier } = useQuality();
  const detailed = useRef(tier !== "low").current;
  const assets = useFloorAssets(detailed);
  const reef = useMemo(() => buildReef(assets, !detailed), [assets, detailed]);
  useDispose(...reef.owned);
  useFrame(({camera},dt)=>{
    look(camera);
    reef.update(sea.clock.value,dt,camera.position);
  },CULL);
  return <><StreamedReef groves={reef.groves}/><primitive object={reef.group}/><CaveWalls assets={assets}/></>;
}
