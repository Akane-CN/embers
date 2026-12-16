// Smoke test the exact offline script against canvas and minimal DOM/event stubs.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createCanvas,Image} from '@napi-rs/canvas'
const html=fs.readFileSync('output/Embers-V4.6.html','utf8'),code=html.split('<script>')[1].split('</script>')[0]
const all=new Map(),values=new Map([['embers.offline.mute','false']])
let resolve,loop
const played=[]
class Music {
 constructor(src){assert(src.startsWith('data:audio/mpeg'));this.paused=true}
 async play(){this.paused=false}
 pause(){this.paused=true}
}
const sources=[]
const listeners={}
const param=()=>({events:[],value:0,
 cancelScheduledValues(t){this.events=this.events.filter(x=>x[1]<t)},
 setValueAtTime(v,t){this.events.push([v,t])},
 setTargetAtTime(v,t){this.events.push([v,t])},
 linearRampToValueAtTime(v,t){assert(Number.isFinite(v)&&v>=0&&v<=1.00001);this.events.push([v,t])}})
class MusicContext {
 constructor(opts){if(!opts)return new Mixer();this.state='running'}
 get currentTime(){return fakeTime/1000}
 async resume(){this.state='running'}
 async suspend(){this.state='suspended'}
 createGain(){return {gain:param(),connect(){},disconnect(){}}}
 async decodeAudioData(bytes){
  assert(bytes.byteLength>1200000)
  const d=({1648063:68.5714,1648066:68.5714,1559040:64.87,2059338:85.714,1792372:74.697,2524107:126.13})[bytes.byteLength]
  assert(d)
  const x=new Float32Array(321)
  return {duration:d,sampleRate:32000,length:Math.round(32000*d),numberOfChannels:2,getChannelData(){return x}}
 }
 createBufferSource(){return {connect(g){this.g=g},disconnect(){},start(t){this.at=t;sources.push(this)},stop(){this.stopped=true}}}
}
class Mixer {
 createGain(){return {gain:{},connect(){}}}
 createBuffer(channels,len,hz){assert.equal(hz,24000);const pcm=new Float32Array(len);return {getChannelData:()=>pcm}}
 createBufferSource(){return {playbackRate:{},connect(){},start(){played.push(this.buffer)},stop(){this.onended()}}}
}
const ready=new Promise(r=>resolve=r)
function el(k='button'){
 const o=k==='canvas'?createCanvas(1920,1080):{}
 return Object.assign(o,{dataset:{},style:{setProperty(){}},clientWidth:310,children:[],attrs:{},
 append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},
 getAttribute(k){return this.attrs[k]},setAttribute(k,v){this.attrs[k]=String(v)},
 focus(){doc.activeElement=this},showModal(){this.open=true},close(){this.open=false;queueMicrotask(()=>this.onclose?.())},
 remove(){resolve()},querySelector(q){return this.children.find(c=>c.dataset.k===q.split('"')[1])}
 })
}
for(const [,id] of html.matchAll(/ id="([^"]+)"/g))all.set('#'+id,el(id==='face'?'canvas':'div'))
for(const q of ['main','output','.suits','canvas'])all.set(q,el(q))
const find=q=>{assert(all.has(q),q);return all.get(q)}
find('#collection').hidden=true
const finishes=[el(),el(),el()]
const doc={documentElement:{},addEventListener(k,fn){listeners[k]=fn},createElement:el,querySelector:find,querySelectorAll(q){return q.includes('.editions')?finishes:find(q.split(' ')[0]).children}}
let fakeTime=2000
const idle=[]
const env={AudioContext:Mixer,performance:{now:()=>fakeTime},document:doc,window:{addEventListener(){},AudioContext:MusicContext,setTimeout,requestIdleCallback:fn=>idle.push(fn)},Audio:Music,localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},requestAnimationFrame:fn=>loop=fn,Image,innerWidth:1440,innerHeight:900,devicePixelRatio:1,matchMedia:()=>({matches:false})}
const state=Function(...Object.keys(env),code+'\nreturn ()=>({night,ledgerVM,wallet,s,screen,chosen,preview,wardrobe,owns:wallet.owns,fxBank,mute,voices,orchestra,scorePlan,fxMode,musicOn,hover,shown:shownHand,painters})')(...Object.values(env))
let timer;await Promise.race([ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Boot failed')),12000)})]);clearTimeout(timer)
loop(2000)
const press=k=>find('#hits').children.find(b=>b.dataset.k===k).onclick()

const frame=(ms=700)=>{fakeTime+=ms;loop(fakeTime)}
const button=k=>find('#hits').children.find(b=>b.dataset.k===k)
const choose=k=>{assert(button(k),'missing '+k);press(k);frame(85)}
const key=k=>{const e={key:k,preventDefault(){this.defaultPrevented=true}};env.window.onkeydown(e);assert(e.defaultPrevented);frame(90)}
const {night,ledgerVM:vm}=state()
const {orchestra:o,scorePlan:P}=state()
const cases=JSON.parse(fs.readFileSync('qa/cases.json'))
const settle=async(ms=4000)=>{await new Promise(r=>setTimeout(r,0));frame(ms);await new Promise(r=>setTimeout(r,0))}
const check=i=>{
 assert.equal(o.current,i,o.label())
 assert.equal(o.disabled,false)
 const active=sources.filter(s=>!s.stopped)
 assert.equal(active.length,1,o.label()+" "+fakeTime+" started "+active.map(x=>x.at).join(","))
 assert.equal(active[0].g.gain.events.at(-1)[0],1)
 assert.equal(active[0].loop,true)
 if(i===3){assert(Math.abs(active[0].loopStart-60/7)<.001);assert(Math.abs(active[0].loopEnd-480/7)<.001)}
}
await settle()
check(0);choose('vlaunch');frame();check(0)
choose('vstart');await settle();check(3)
const opening=sources.length
choose('settings');choose('musicToggle');frame(120);choose('musicToggle');await settle();check(3)
choose('cancel');choose('collection');frame();find('#playGame').onclick();frame()
assert.equal(o.current,3)
doc.hidden=true;listeners.visibilitychange()
doc.hidden=false;listeners.visibilitychange()
await settle();check(3);assert.equal(sources.length,opening)
choose('vmenu');choose('vquit');assert.equal(o.current,3)
choose('vok');await settle();check(4)
choose('settings');choose('tuneNext');await settle();check(5)
choose('tuneAuto');await settle();check(4)
choose('cancel');choose('vhome');await settle();check(0)
console.log('Hall, Nocturne, intermission, Atelier, switch tab, resume, seal, manual and automatic OK')
choose('vlaunch');night.open(cases.p3);frame(55);await settle()
check(3)
choose('vcash');await settle();check(4)
assert.equal(night.state.status,1)
choose('vnew');await settle();check(0)
night.open(cases.p3);frame(55);await settle();choose('vmore');await settle()
check(3);assert(night.musicState.intermission)
const count=sources.length
choose('vleave');await settle();check(3);assert.equal(sources.length,count)
choose('vmenu');choose('vhome');await settle();check(0)
// Classic play: the deployed rules (v0.3) on the same table.
choose('quick');await settle();check(0)
choose('vstart');await settle();check(3)
assert.equal(night.state.ruleset,3)
choose('vhand0');choose('vplay');frame(200)
assert.equal(o.current,3)
await settle()
choose('vmenu');choose('vquit');choose('vok');await settle();check(4)
choose('vnew');await settle();check(0)
choose('vstart');await settle();check(3)
choose('vmenu');choose('vhome');await settle();check(0)
console.log('Cash out, endless, auction, classic on the deployed rules, last card motion gate, seal, new run, pause OK')
const stage=(page,idx)=>P.cue(page,{inRun:false,ended:false},idx,idx,4)
for(const [p,idx,t] of [['settle',0,4],['altar',1,3],['gear',1,0],['replay',2,3],['replay',3,4],['duel',0,0],['duel',1,3],['duel',4,4]])assert.equal(stage(p,idx),t)
let weights=[1,0,0,0,0,0]
for(let j=0;j<675;j++){
 const to=[3,4,0,2,3,0,4,1,5][j%9]
 const q=P.transition(weights,to,j,j*.149)
 assert.deepEqual(q.gains(j),weights)
 for(let k=0;k<=40;k++){
  const w=q.atUnit(k/40)
  assert(w.every(v=>v>=0&&Number.isFinite(v)))
  assert(Math.abs(Math.hypot(...w)-1)<.00001)
 }
 weights=q.atUnit((j*13%100)/100)
}
console.log('675 interrupted fades maintained continuous gain. Other scene states OK')
