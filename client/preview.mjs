// Render the actual controller's envelopes at the same 32 kHz clock for the listening page.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const plan=Function('const native=true;'+fs.readFileSync('src/soundtrack.js','utf8')+';return scorePlan')()
const rate=32000, raw={}
for(const [k,name] of [[0,'chapel'],[3,'crown'],[4,'vigil']]){
 const b=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-i','audio/'+name+'.mp3','-f','f32le','-ac','2','-ar',String(rate),'-'],{maxBuffer:40000000})
 raw[k]=new Float32Array(b.buffer,b.byteOffset,b.length/4)
}
const transitions=[],seconds=40,samples=new Float32Array(rate*seconds*2)
let before=null,starts=[]
for(const [next,time] of [[0,0],[3,8.21],[4,20.07],[0,31.55]]){
 const f=plan.transition(before?before.gains(time):plan.zero(),next,time,time)
 console.log(next,'from',f.start,'to',f.end)
 const env=Array.from({length:65},(_,j)=>f.atUnit(j/64))
 transitions.push({time,env,f})
 before=f
}
let seq=-1
for(let j=0;j<samples.length/2;j++){
 const t=j/rate
 if(seq+1<transitions.length&&t>=transitions[seq+1].time)seq++
 const {f,env}=transitions[seq]
 const x=Math.min(64,Math.max(0,(t-f.start)/f.duration*64))
 const k=Math.min(63,Math.floor(x))
 for(const i of [0,3,4]){
  const g=env[k][i]+(env[k+1][i]-env[k][i])*(x-k)
  if(i===f.to&&t>=f.start)starts[i]=f.start
  const p=Math.round((t-starts[i])*rate)
  if(!g||!(p>=0))continue
  const w=Math.min(1,(seconds-t)/1.25)
  const a=g*(.5-.5*Math.cos(Math.PI*w))
  samples[j*2]+=a*raw[i][2*p]
  samples[j*2+1]+=a*raw[i][2*p+1]
 }
}
assert(samples.every(Number.isFinite))
const peaks=[]
for(let i=0;i<94;i++){
 let sq=0,n=0
 for(let j=Math.floor(samples.length*i/94);j<Math.floor(samples.length*(i+1)/94);j++){sq+=samples[j]**2;n++}
 peaks.push(Math.sqrt(sq/n))
}
const max=Math.max(...peaks)
fs.mkdirSync('preview',{recursive:true})
fs.writeFileSync('preview/wave.json',JSON.stringify(peaks.map(x=>Math.round(6+86*(x/max)**.78))))
execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','f32le','-ar','32000','-ac','2','-i','-','-ar','44100','-c:a','libmp3lame','-b:a','192k','-metadata','title=Embers · 主厅、战斗与结算','-metadata','artist=César da Rocha / Embers','-metadata','comment='+fs.readFileSync('credits.txt','utf8').split('Music based on ')[1],'output/Embers-Transitions.mp3'],{input:Buffer.from(samples.buffer)})
