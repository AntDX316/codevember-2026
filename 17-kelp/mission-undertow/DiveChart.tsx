"use client";

import { useEffect, useRef } from "react";

// A static bathymetric plate. Rasterize once per viewport, leaving the
// compositor to run the sonar sweep during WebGPU pipeline compilation.
function drawChart(canvas:HTMLCanvasElement){
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const scale=Math.min(1.5,devicePixelRatio,1920/w);
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  ctx.setTransform(scale,0,0,scale,0,0);
  const step=Math.max(4,w/300);
  const cols=Math.ceil(w/step)+1,rows=Math.ceil(h/step)+1;
  const field=new Float32Array(cols*rows);
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const x=(i*step-w/2)/Math.min(w,h),y=(j*step-h/2)/h;
    const channel=x+y*.48+.073*Math.sin(7*y+.7)+.028*Math.cos(16*y+3*x);
    const fold=Math.cos(9*x+5*y)+.31*Math.sin(19*y-12*x)+.16*Math.cos(27*x+34*y);
    field[j*cols+i]=Math.abs(channel)*24+fold+Math.sin(x*62+y*49)*.068+.045*Math.sin(120*y-41*x);
  }
  // Interpolate each contour across cell sides, collecting all equal depths
  // into a single path so the number of paint calls stays small.
  const paths=new Map<number,Path2D>();
  for(let j=0;j<rows-1;j++)for(let i=0;i<cols-1;i++){
    const k=j*cols+i,a=field[k],b=field[k+1],c=field[k+cols+1],d=field[k+cols];
    const low=Math.ceil(Math.min(a,b,c,d)), high=Math.max(a,b,c,d);
    for(let level=low;level<=high;level++){
      let path=paths.get(level);
      if(!path){path=new Path2D();paths.set(level,path);}
      let first=true;
      function hit(x:number,y:number){
        const u=(i+x)*step,v=(j+y)*step;
        if(first)path!.moveTo(u,v);else path!.lineTo(u,v);
        first=!first;
      }
      if((a<level)!==(b<level))hit((level-a)/(b-a),0);
      if((b<level)!==(c<level))hit(1,(level-b)/(c-b));
      if((c<level)!==(d<level))hit((level-d)/(c-d),1);
      if((d<level)!==(a<level))hit(0,(level-a)/(d-a));
    }
  }
  for(const [level,path] of paths){
    ctx.strokeStyle=level%5===0?"#76dedf55":"#67cfcd30";
    ctx.lineWidth=level%5===0?1.15:.75;
    ctx.stroke(path);
  }
}

export function DiveChart(){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current!;
    const observer=new ResizeObserver(()=>drawChart(canvas));
    observer.observe(canvas);
    return ()=>observer.disconnect();
  },[]);
  return <canvas className="ut-chart" ref={ref} aria-hidden="true"/>;
}
