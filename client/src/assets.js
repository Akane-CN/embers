// Artwork and sound effects, fetched when a scene first draws or plays them (the web build). `A` maps each key to
// its file, or in the offline build to a data URL, so both builds take the same path. Nothing here decides *when*
// a group is worth fetching ahead of time: `assets.want(keys)` is the one place a loader can do that (CKBFS).
const assets=(()=>{
 const store={},wanted=new Map(),listeners=new Set()
 let epoch=0
 const isImage=k=>typeof A[k]==='string'&&(A[k].startsWith('data:image')||/\.webp(\?|$)/.test(A[k]))
 function image(k){
  if(store[k])return Promise.resolve(store[k])
  if(wanted.has(k))return wanted.get(k)
  if(!isImage(k))return Promise.resolve(null)
  const p=new Promise(res=>{
   const im=new Image()
   im.onload=()=>{store[k]=im;epoch++;for(const f of listeners)f(k);res(im)}
   // A failed file can be asked for again on the next draw.
   im.onerror=()=>{wanted.delete(k);res(null)}
   im.src=A[k]
  })
  wanted.set(k,p)
  return p
 }
 // When a scene last asked for each picture it still lacks: the transition veil (src/veil.js) waits on these.
 const asked=new Map()
 const miss=k=>{asked.set(k,performance.now());image(k)}
 // Reading a key that is not here yet asks for it and gives undefined: every drawing site skips what is missing.
 const I=new Proxy(store,{get(t,k){if(typeof k!=='string'||t[k])return t[k];if(isImage(k))miss(k);return undefined}})
 // quiet: a check for something shown as a back until it comes (the hall's fan), which no veil waits on.
 const ready=(keys,quiet)=>{let ok=true;for(const k of keys)if(!store[k]){if(isImage(k))quiet?image(k):miss(k);ok=false}return ok}
 // Pictures asked for in the last `ms` that have not arrived (and have not failed).
 const waiting=(ms=600)=>{const now=performance.now();let n=0;for(const [k,at] of asked){if(store[k]||now-at>ms*20)asked.delete(k);else if(now-at<=ms&&wanted.has(k))n++}return n}
 const want=keys=>Promise.all(keys.map(image))
 // Here, or already on its way: asks for nothing.
 const known=keys=>keys.every(k=>store[k]||wanted.has(k)||!isImage(k))
 // The sheets a card face is painted from: its illustration (and its print) for the house skin, a skin's sheet otherwise.
 function faceKeys(c,id,style){
  if(id===0)return style==null?['deck'+c]:['deck'+c,'print'+(c*3+style)]
  const s=Math.floor(c/13),r=c%13,court=r>=9&&r<=11,prefix=id===1?'garden':id===3?'ink':'silver'
  if(id===2)return []
  if(id===4&&(c===31||c===43))return ['silverDuo']
  return [court?(id===1?'court':prefix+'Court'):prefix+(s<2?'A':'B')]
 }
 // The files every scene's frame and the hall need before the curtain lifts.
 const boot=['logo','keeper','dusk','fire','duel','lamp','book','mirror','page','crown','metal','meridian','tallow','back','table']
 const images=()=>Object.keys(A).filter(isImage)
 let settled=false
 return {I,image,ready,want,known,waiting,faceKeys,boot,images,onArrive:f=>listeners.add(f),get epoch(){return epoch},get settled(){return settled},settle(){settled=true}}
})()
const I=assets.I
