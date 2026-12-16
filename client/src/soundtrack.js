// All times are seconds on the audio clock. A score decision never changes a run.
const tunes=[
 ['chapel','12A · 空王座','12A · The Vacant Throne'],
 ['march','12B · 王旗进军','12B · Banner of Ash'],
 ['pursuit','12C · 赤鬃疾驰','12C · Scarlet Pursuit'],
 ['crown','12D · 焚冠之战','12D · Crown in Flames'],
 ['vigil','12E · 余烬挽歌','12E · Vigil by the Fire'],
 ['oath','12 · Fantasy Choir 2','12 · Fantasy Choir 2']
]
const scorePlan=(()=>{
 const beat=60/112
 const limit=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x))
 const zero=()=>tunes.map(()=>0)
 // 12D has a concert ending with a long rest. Land on the brass pickup, four bars in.
 function loop(i,duration){
  return i===3&&duration>32*4*beat?[4*4*beat,32*4*beat]:[0,duration]
 }
 function cue(page,sub,stage,cursor,total){
  if(page==='board'||page==='altar')return 3
  if(page==='end'||page==='settle')return 4
  if(page==='duel')return stage===4?4:stage?3:0
  if(page==='replay')return total>0&&cursor+1===total?4:3
  if(page==='night'&&sub.inRun)return sub.ended?4:3
  return 0
 }
 // Spherical interpolation keeps levels stable even when a third cue interrupts a fade.
 function transition(from,to,at,offset){
  const norm=Math.hypot(...from),main=from.indexOf(Math.max(...from))
  const entry=norm<.002,downbeat=!entry&&to===3&&main===0&&norm>.8
  const wait=downbeat?((beat-(offset%beat))%beat):0
  const start=at+wait, duration=entry?(to===3?.24:.82):to===4?6*beat:to===3?4*beat:to===0?2.55:1.65
  const theta=entry?0:Math.acos(limit(from[to]/norm)),den=Math.sin(theta)
  function atUnit(z){
   z=limit(z)
   if(z===0)return from.slice()
   if(z===1)return from.map((_,i)=>+(i===to))
   const u=z*z*(3-2*z)
   if(entry||den<.00001)return from.map((v,i)=>v*(1-u)+(i===to?u:0))
   const scale=norm+(1-norm)*u
   const a=scale*Math.sin((1-u)*theta)/den/norm,b=scale*Math.sin(u*theta)/den
   return from.map((v,i)=>v*a+(i===to?b:0))
  }
  return {start,duration,end:start+duration,main,to,atUnit,gains:t=>atUnit((t-start)/duration)}
 }
 return {beat,zero,cue,loop,transition}
})()
function createSoundtrack(){
 const {cue,loop,transition,zero}=scorePlan
 const files=new Map(),live=new Map()
 let ctx,bus,fade,trim=1,muting=0,trimEnd=0,trimStart=0,trimBase=1
 let phase=0,override=-1,desired=0,generation=0,target=-1,requested=-1
 let asleep=true,loading=false,ready=false,failure=false,oldDevice=false
 const permitted=()=>!mute&&musicOn&&!document.hidden
 const clock=()=>ctx?ctx.currentTime:performance.now()/1000
 const timeline=t=>fade?fade.gains(t):zero()
 const sourceURL=i=>bgmFiles[tunes[i][0]]
 const label=()=>lang==='zh'?tunes[desired][1]:tr(tunes[desired][2])
 const gainAt=t=>trimEnd<=t?trim:trimBase+(trim-trimBase)*Math.max(0,(t-trimStart)/(trimEnd-trimStart))
 function setup(){
  if(ctx||oldDevice)return
  try{
   const AudioEngine=window.AudioContext||window.webkitAudioContext
   try{ctx=new AudioEngine({sampleRate:32000})}catch{ctx=new AudioEngine()}
   bus=ctx.createGain()
   bus.gain.value=.31*trim
   bus.connect(ctx.destination)
  }catch{ctx=null;oldDevice=true}
 }
 function lower(v){
  if(trim===v)return
  const at=clock()
  trimBase=gainAt(at);trimStart=at;trimEnd=at+(v<trim?.52:.87);trim=v
  if(ctx&&!asleep){
   const a=bus.gain
   a.cancelScheduledValues(at);a.setValueAtTime(.31*trimBase,at);a.linearRampToValueAtTime(.31*v,trimEnd)
  }
 }
 function remove(i){
  const v=live.get(i)
  if(!v)return
  live.delete(i)
  if(v.media){v.media.pause();v.media.removeAttribute('src');v.media.load()}
  else{
   try{v.source.stop()}catch{}
   v.source.disconnect();v.amp.disconnect()
  }
  if(![0,3,4].includes(i)&&i!==desired)files.delete(i)
 }
 function recycle(){
  if(!fade||clock()<fade.end)return
  for(const i of live.keys())if(i!==target)remove(i)
 }
 async function decode(i){
  const url=sourceURL(i)
  let bytes
  if(url.startsWith('data:')){
   const b64=url.slice(url.indexOf(',')+1)
   if(typeof Uint8Array.fromBase64==='function')bytes=Uint8Array.fromBase64(b64).buffer
   else{
    const str=atob(b64),v=new Uint8Array(str.length)
    for(let k=0;k<str.length;k++)v[k]=str.charCodeAt(k)
    bytes=v.buffer
   }
  }else{
   const abort=new AbortController(),alarm=setTimeout(()=>abort.abort(),22000)
   try{
    const res=await fetch(url,{signal:abort.signal})
    if(!res.ok)throw Error('music '+res.status)
    bytes=await res.arrayBuffer()
   }finally{clearTimeout(alarm)}
  }
  const clip=await ctx.decodeAudioData(bytes)
  const [start,end]=loop(i,clip.duration)
  // Tiny ramps only at the splice, to remove clicks from a cut between non-zero samples.
  const n=Math.round(clip.sampleRate*.004),a=Math.round(start*clip.sampleRate),b=Math.min(clip.length,Math.round(end*clip.sampleRate))
  for(let c=0;c<clip.numberOfChannels;c++){
   const x=clip.getChannelData(c)
   for(let j=0;j<n;j++){
    const f=.5-.5*Math.cos(Math.PI*j/n)
    x[b-1-j]*=f;x[a+j]*=f
    if(a)x[j]*=f
   }
  }
  return clip
 }
 function buffer(i){
  if(!files.has(i)){
   const p=decode(i).catch(e=>{files.delete(i);throw e})
   files.set(i,p)
  }
  return files.get(i)
 }
 function warm(i){
  if(ctx&&permitted()&&!files.has(i))buffer(i).catch(()=>{})
 }
 function playBuffer(i,clip){
  const at=clock()+.017,from=timeline(at)
  // A cancelled, not-yet-audible voice must not start later in the wrong scene.
  for(const [k,v] of live)if(v.born>at||from[k]<.00001)remove(k)
  const base=live.get(0)
  fade=transition(from,i,at,base?Math.max(0,at-base.born):0)
  target=i
  if(!live.has(i)){
   const source=ctx.createBufferSource(),amp=ctx.createGain()
   source.buffer=clip;source.loop=true
   const [lo,hi]=loop(i,clip.duration)
   source.loopStart=lo;source.loopEnd=hi
   amp.gain.value=0
   source.connect(amp);amp.connect(bus)
   source.start(fade.start)
   live.set(i,{source,amp,born:fade.start})
  }
  for(const [k,v] of live){
   const a=v.amp.gain
   a.cancelScheduledValues(at)
   a.setValueAtTime(from[k],at)
   if(fade.start>at)a.setValueAtTime(from[k],fade.start)
   for(let j=1;j<=64;j++)a.linearRampToValueAtTime(fade.atUnit(j/64)[k],fade.start+fade.duration*j/64)
  }
 }
 function direct(i,id){
  const start=()=>{
   if(id!==generation||asleep||!permitted()){
    if(!live.has(i))m.pause()
    return
   }
   failure=false;loading=false;target=i
   const at=clock(),from=timeline(at)
   live.set(i,{media:m,born:at})
   fade=transition(from,i,at,0)
  }
  const m=live.get(i)?.media||new Audio(sourceURL(i))
  m.loop=true;m.volume=0
  m.play().then(start).catch(()=>{if(id===generation){loading=false;failure=true;requested=-1}})
 }
 function request(i){
  if(asleep||!permitted()||requested===i)return
  requested=i
  const id=++generation
  failure=false
  if(target===i&&live.has(i)){loading=false;return}
  loading=true
  if(!ctx){direct(i,id);return}
  buffer(i).then(clip=>{
   if(id!==generation||asleep||!permitted()){
    if(![0,3,4].includes(i)&&desired!==i&&!live.has(i))files.delete(i)
    return
   }
   playBuffer(i,clip);loading=false
   if(i===0)warm(3)
   if(i===3)warm(4)
  }).catch(()=>{
   if(id!==generation)return
   failure=true;loading=false;requested=-1
  })
 }
 function wake(){
  if(!ready||!permitted())return
  setup()
  if(asleep){
   asleep=false;clearTimeout(muting)
   if(ctx){
    const at=clock()
    bus.gain.cancelScheduledValues(at)
    bus.gain.setTargetAtTime(.31*trim,at,.038)
   }else for(const v of live.values())v.media.play().catch(()=>{})
  }
  if(ctx&&ctx.state!=='running')ctx.resume().catch(()=>{})
  request(desired)
 }
 function sleep(quick=false){
  if(asleep&&!quick)return
  asleep=true;generation++;requested=-1;loading=false
  clearTimeout(muting)
  if(!ctx){for(const v of live.values())v.media.pause();return}
  const at=clock()
  bus.gain.cancelScheduledValues(at)
  if(quick)bus.gain.setValueAtTime(0,at)
  else bus.gain.setTargetAtTime(0,at,.013)
  const suspend=()=>{if(asleep&&ctx.state==='running')ctx.suspend().catch(()=>{})}
  if(quick)suspend();else muting=setTimeout(suspend,95)
 }
 function scene(){
  const nocturne=screen==='night'?night.musicState:null
  const next=cue(screen,nocturne,stage,cursor,rewind.length)
  const intermission=screen==='altar'||nocturne?.intermission
  lower(!collection.hidden ? .58 : intermission ? .67 : 1)
  if(next!==phase){
   phase=next;override=-1;desired=next
   if(!asleep)request(next)
  }
  if(!ctx&&!asleep&&fade){
   const t=clock(),g=timeline(t)
   for(const [k,v] of live){
    const m=v.media
    m.volume=.31*g[k]*gainAt(t)
    if(k===3&&m.currentTime>=128*scorePlan.beat)m.currentTime-=112*scorePlan.beat
   }
  }
  recycle()
 }
 function choose(dir){
  override=dir?(desired+dir+tunes.length)%tunes.length:-1
  desired=override<0?phase:override
  wake()
 }
 function enable(){
  ready=true;scene()
  if(permitted())wake()
  const unlock=()=>{if(permitted()&&(!ctx||ctx.state!=='running'||asleep||failure))wake()}
  for(const k of ['pointerdown','pointerup','keydown'])window.addEventListener(k,unlock,{capture:true,passive:true})
  window.addEventListener('pagehide',()=>sleep(true))
  window.addEventListener('pageshow',wake)
 }
 return {enable,wake,sleep,scene,choose,label,
  get disabled(){return failure},get pending(){return loading},
  get locked(){return !asleep&&ctx&&ctx.state!=='running'},
  get current(){return desired},get manual(){return override>=0},
  get section(){return phase===3?t('战斗','Battle'):phase===4?t('结算','Ending'):t('主厅','Hall')}}
}
const orchestra=native?null:createSoundtrack()
function startMusic(){orchestra?.wake()}
function switchTune(dir){orchestra?.choose(dir)}
