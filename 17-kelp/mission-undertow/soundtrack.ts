import { hasOptionalMedia } from "@/shared/engine/optionalMedia";

// The original recordings stay with the portfolio. Build small mono PCM
// clips locally so a clean checkout has the same audio triggers and fades.
const urls=new Map<string,string>();
export function soundUrl(name:string){
  const recording=`/assets/mission-undertow/${name}.mp3`;
  if(new URLSearchParams(location.search).get("audio")==="local" && hasOptionalMedia(recording))
    return recording;
  const existing=urls.get(name);
  if(existing)return existing;
  const fin=name.startsWith("fin-")?Number(name.slice(-1)):0;
  const durations:Record<string,number>={
    water:8, "breath-swim":6, "boat-pass":8, "distant-drone":8,
    bubbles:2.4, "opening-signal":1.6
  };
  const rate=16000, count=Math.floor((durations[name]??(fin?1.2:.96))*rate);
  const wav=new ArrayBuffer(44+count*2), header=new DataView(wav);
  function tag(offset:number,text:string){
    for(let i=0;i<text.length;i++)header.setUint8(offset+i,text.charCodeAt(i));
  }
  tag(0,"RIFF");header.setUint32(4,wav.byteLength-8,true);tag(8,"WAVEfmt ");
  header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true);
  header.setUint32(24,rate,true);header.setUint32(28,rate*2,true);
  header.setUint16(32,2,true);header.setUint16(34,16,true);tag(36,"data");header.setUint32(40,count*2,true);
  let bass=0,mid=0;
  const tau=2*Math.PI;
  for(let i=0;i<count;i++){
    const t=i/rate, u=i/count, noise=Math.random()*2-1;
    bass+=.038*(noise-bass);
    mid+=.29*(noise-mid);
    const wave=(hz:number)=>Math.sin(t*tau*hz);
    let sample:number;
    if(name==="water")sample=.43*bass+.018*wave(61);
    else if(name==="distant-drone")sample=.23*wave(46)+.19*wave(46.25)+.05*wave(93);
    else if(name==="breath-swim"){
      const inhale=Math.max(0,Math.sin(tau*u))**1.6;
      const exhale=Math.max(0,-Math.sin(tau*u))**1.3;
      sample=.218*(mid-bass)*inhale+.637*bass*exhale*(.8+.2*wave(14));
    }else if(fin)sample=(.28*bass+.03*mid)*Math.sin(Math.PI*u**(.55+.14*fin))**3;
    else if(name==="boat-pass"){
      const phase=tau*(91*t-1.8*t*t);
      sample=.48*bass+.12*Math.sin(phase)+.055*Math.sin(2.03*phase);
    }else if(name==="bubbles"){
      const age=t%.137;
      sample=.14*Math.sin(tau*age*(290+110*wave(2)+age*1200))*Math.exp(-age*34);
    }else{
      // Two short carrier tones stand in for a radio transmission.
      const age=t%.34;
      sample=.105*wave(t<.34?475:690)*Math.exp(-age*15);
    }
    const fade=Math.min(1,i/320,(count-i)/480);
    header.setInt16(44+2*i,Math.max(-1,Math.min(1,sample*fade))*32767,true);
  }
  const url=URL.createObjectURL(new Blob([wav],{type:"audio/wav"}));
  urls.set(name,url);
  return url;
}
