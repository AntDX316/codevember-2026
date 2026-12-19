import * as THREE from "three/webgpu";

// One mipmapped sheet shared by every monitor and identification plate.
// Draw once, off the render loop. The gutters prevent adjacent tiles bleeding.
export function labDisplays(){
  const sheet=document.createElement("canvas");
  sheet.width=1024;
  sheet.height=512;
  const ctx=sheet.getContext("2d")!;
  const ink="#071d25", aqua="#77e6dd", white="#e4f4ec", gold="#ffc265";
  function label(text:string,x:number,y:number,size:number,color=white){
    ctx.fillStyle=color;
    ctx.font=`bold ${size}px monospace`;
    ctx.fillText(text,x,y);
  }
  function bar(x:number,y:number,w:number,h:number,color:string){
    ctx.fillStyle=color;
    ctx.fillRect(x,y,w,h);
  }
  function trace(points:number[][],color:string,width=2){
    ctx.beginPath();
    for(const [x,y] of points)ctx.lineTo(x,y);
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  bar(0,0,1024,512,ink);
  for(let tile=0;tile<2;tile++){
    ctx.save();ctx.translate(tile*512,0);
    label(tile?"OCEANOGRAPHY / CTD":"BATHYMETRY / 02",18,33,21);
    bar(17,46,477,2,aqua);
    label("LIVE",433,33,19,aqua);
    for(let i=0;i<14;i++)bar(18+i*24,59,1,172,"#214956");
    for(let i=0;i<8;i++)bar(18,60+i*24,313,1,"#214956");
    if(tile){
      for(let i=0;i<3;i++){
        trace(Array.from({length:150},(_,n)=>[20+n*2,86+i*53+
          Math.sin(n*.13+i)*7+Math.sin(n*.55)*3-19*Math.exp(-(((n%36)-16)**2)/5)]),[gold,aqua,white][i]);
      }
    }else{
      for(let row=0;row<15;row++){
        trace(Array.from({length:80},(_,n)=>[20+n*3.9,104+row*8+
          8*Math.sin(n*.14+row*.31)-43*Math.exp(-(((n-27+row*.54)/12)**2))]),row===6?gold:aqua,1.6);
      }
    }
    const readings=tile?["11.2 C","34.6 PSU","4.3 BAR"]:["52.6 M","023 DEG","ECHO 02"];
    readings.forEach((value,i)=>{
      label(value,352,87+58*i,24,i===2?gold:white);
      bar(353,98+58*i,120,6,"#245662");
      bar(353,98+58*i,96-i*18,6,aqua);
    });
    ctx.restore();
  }
  ctx.translate(0,256);
  bar(0,0,512,256,"#18333c");
  bar(18,16,476,7,gold);
  label("ECHO 02",26,140,106);
  label("MARINE RESEARCH",31,196,31,aqua);
  for(let i=0;i<29;i++)bar(32+i*15,214,9,12,i<19?gold:white);
  ctx.translate(512,0);
  bar(0,0,512,256,"#db9a34");
  label("AIRLOCK",30,123,102,ink);
  label("PRESSURE SEAL",33,184,43,ink);
  for(let i=0;i<15;i++)trace([[27+i*32,239],[45+i*32,207]],ink,15);
  const map=new THREE.CanvasTexture(sheet);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

export function displayFace(tile:number){
  const face=new THREE.PlaneGeometry(1,1);
  const uv=face.getAttribute("uv");
  for(let i=0;i<uv.count;i++){
    uv.setXY(i,(tile%2+.012+.976*uv.getX(i))*.5,
      (1-Math.floor(tile/2)+.024+.952*uv.getY(i))*.5);
  }
  return face;
}
