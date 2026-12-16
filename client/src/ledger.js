// A ledger stores a fixed opening key followed by engine tape bytes. Never deserialize mutable Run state.
// The engine is engine/embers-bridge (the repository's rules); offline it is inline (V4BIN), hosted a file (BRIDGE)
// fetched the first time a table opens.
const ledgerVM=(()=>{
 let vm,loading=null
 const decoder=new TextDecoder()
 function ready(){
  if(vm)return Promise.resolve(vm)
  if(typeof V4BIN==='string'){vm=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(V4BIN),c=>c.charCodeAt(0)))).exports;return Promise.resolve(vm)}
  return loading??=fetch(BRIDGE).then(r=>r.ok?r.arrayBuffer():Promise.reject(Error('Engine'))).then(b=>WebAssembly.instantiate(b))
   .then(x=>vm=x.instance.exports).catch(e=>{loading=null;throw e})
 }
 // The seed of an on-chain run (RULES §12): what the run contract will replay the tape from.
 function chainSeed(blockHash,outPoint){
  const input=new Uint8Array(vm.memory.buffer,vm.input(),72)
  input.set([83,69,69,68]);input.set(blockHash,4);input.set(outPoint,36)
  const p=vm.eval(72)
  return JSON.parse(decoder.decode(new Uint8Array(vm.memory.buffer,p,vm.size()))).seed
 }
 function resolve(tape,preview=0){
  if(!vm&&typeof V4BIN==='string')ready()
  if(!vm)throw Error('Engine not loaded')
  if(tape.length<44||tape.length>32768)throw Error('Tape length')
  const input=new Uint8Array(vm.memory.buffer,vm.input(),tape.length)
  input.set(tape);input[0]=preview
  const p=vm.eval(input.length)
  return JSON.parse(decoder.decode(new Uint8Array(vm.memory.buffer,p,vm.size())))
 }
 function opening(gear,deck,rate,seed,locked=0n){
  return [0,rate,deck,gear.length,...Array.from({length:8},(_,i)=>Number((locked>>BigInt(i*8))&255n)),...seed,...gear]
 }
 function unique(){
  const b=new Uint8Array(32)
  crypto.getRandomValues(b)
  return Array.from(b)
 }
 function day(){return new Date().toISOString().slice(0,10)}
 function daily(date){
  let h=2166136261
  for(const c of 'EMBERS / NIGHT / 04 / '+date)h=Math.imul(h^c.charCodeAt(0),16777619)
  return Array.from({length:32},()=>{h^=h<<13;h^=h>>>17;h^=h<<5;return h&255})
 }
 function index(tape){
  let n=44+tape[3],a=[n]
  if(n>tape.length||tape[3]>3)throw Error('Invalid opening')
  while(n<tape.length){
   const w={1:2,2:2,3:1,4:1,5:1,6:4,7:1,8:1,16:2,17:2,18:1,19:3,20:2,21:1,22:2,23:1,24:1,25:1,48:1}[tape[n]]
   if(!w||n+w>tape.length)throw Error('Invalid command')
   n+=w;a.push(n)
  }
  return a
 }
 function pack(tape){return btoa(String.fromCharCode(...tape)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')}
 function unpack(str){
  if(typeof str!=='string'||!/^[A-Za-z0-9_-]{58,43691}$/.test(str))throw Error('Invalid tape')
  const data=Array.from(atob(str.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));index(data);return data
 }
 return {resolve,ready,chainSeed,opening,unique,daily,day,pack,unpack,index,get loaded(){return !!vm}}
})()
