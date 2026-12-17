// Smoke test the exact offline script against canvas and minimal DOM/event stubs.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createCanvas,Image} from '@napi-rs/canvas'
const html=fs.readFileSync('output/Embers-V4.6.html','utf8'),code=html.split('<script>')[1].split('</script>')[0]
const all=new Map(),values=new Map([['embers.offline.mute','true']])
let resolve,loop
const played=[]
class Music {
 constructor(src){assert(src.startsWith('data:audio/mpeg'));this.paused=true}
 async play(){this.paused=false}
 pause(){this.paused=true}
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
const doc={documentElement:{},addEventListener(){},createElement:el,querySelector:find,querySelectorAll(q){return q.includes('.editions')?finishes:find(q.split(' ')[0]).children}}
let fakeTime=2000
const idle=[]
const env={performance:{now:()=>fakeTime},document:doc,window:{addEventListener(){},AudioContext:Mixer,setTimeout,requestIdleCallback:fn=>idle.push(fn)},Audio:Music,localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},requestAnimationFrame:fn=>loop=fn,Image,innerWidth:1440,innerHeight:900,devicePixelRatio:1,matchMedia:()=>({matches:false})}
const state=Function(...Object.keys(env),code+'\nreturn ()=>({loupe,night,ledgerVM,wallet,s,screen,chosen,preview,wardrobe,owns:wallet.owns,fxBank,mute,voices,orchestra,scorePlan,fxMode,musicOn,hover,shown:shownHand,painters})')(...Object.values(env))
let timer;await Promise.race([ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Boot failed')),12000)})]);clearTimeout(timer)
loop(2000)
const press=k=>find('#hits').children.find(b=>b.dataset.k===k).onclick()

const frame=(ms=700)=>{fakeTime+=ms;loop(fakeTime)}
const button=k=>find('#hits').children.find(b=>b.dataset.k===k)
const choose=k=>{assert(button(k),'missing '+k);press(k);frame(85)}
const key=k=>{const e={key:k,preventDefault(){this.defaultPrevented=true}};env.window.onkeydown(e);assert(e.defaultPrevented);frame(90)}
const {night,ledgerVM:vm}=state()
choose('vlaunch');choose('vbook2');choose('vstart');frame()
const init=night.state.hash
key('1');frame()
assert.equal(button('vhand0').attrs['aria-pressed'],'true')
const [id]=night.selected,points=night.probe.value
key('r');key('t')
assert.deepEqual(night.selected,[id])
assert.equal(night.probe.value,points)
key('i');const opened=state().loupe.i;choose('inspectNext')
// Next, inside the open view, shows the next card (the open dialog once refused it).
assert.equal(state().loupe.i,(opened+1)%state().loupe.total);choose('cancel');key('enter');frame(2400)
assert.equal(night.state.total,points)
assert(!night.moving)
if(night.state.phase===0){
 choose('vmenu');choose('vhome');choose('vlaunch');choose('vresume');frame()
 assert.equal(night.state.total,points)
}
assert.notEqual(init,night.state.hash)
const a=night.tape,h=night.state.hash
assert.equal(vm.resolve(a).hash,h)
const coded='EN4.'+vm.pack(a)+'.'+h
const prev=values.get('embers.offline.nocturne4.1.save')
night.replay(coded);frame();assert.equal(night.state.hash,init);choose('vlast')
assert.equal(night.state.hash,h);assert.equal(prev,values.get('embers.offline.nocturne4.1.save'))
choose('vback');assert.equal(night.replaying,false)
night.replay(coded+'f');frame();assert.equal(night.replaying,false)
// An opening (Copper-Bound ledger, Rate I) whose first five cards clear the first fight under the repository's rules.
night.enter();night.open(vm.opening([0,1,2],2,0,Array(32).fill(83)));frame(1150)
if(state().shown===undefined)throw Error('missing classic')
for(let i=0;i<5;i++)choose('vhand'+i)
choose('vplay');frame(3200)
assert.equal(night.state.phase,1);choose('vlot4');choose('vbuy');frame()
choose('vitem0');choose('vpick0');choose('vpass');choose('vleave');frame()
assert.equal(night.state.cards.length,41)
assert.equal(night.state.rival.length,1)
assert.equal(values.has('embers.offline.session'),false)
choose('collection');assert.equal(find('#collection').hidden,false)
find('#playGame').onclick();frame()
assert.equal(state().screen,'night')
console.log('Packaged V4 engine, digit selection, aria, preview, sort, loupe, save/resume, read-only replay and hash rejection, purchase and pack, collector and Atelier OK')
