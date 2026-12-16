// Sort only the displayed indices. Replays, draw order and the order of picks stay canonical.
let sortMode=read('handSort','deal')
if(!['deal','rank','suit'].includes(sortMode))sortMode='deal'
function shownHand(){
 const list=s.hand.slice()
 if(sortMode==='deal')return list
 return list.sort((a,b)=>{
  const x=s.dark.includes(a),y=s.dark.includes(b)
  if(x||y)return Number(x)-Number(y)
  const face=R(b)-R(a),suit=U(a)-U(b)
  return sortMode==='rank'?face||suit:suit||face
 })
}
function changeSort(mode){
 const before=shownHand()
 oldFan=new Map(before.map((c,i)=>[c,basePose(c,i,before.length)]))
 sortMode=sortMode===mode?'deal':mode;save('handSort',sortMode)
 orderAt=now;cardFocus=-1;hover='';toast=''
}
const poses=new Map()
function follow(c,hot,chosen,slide){
 let a=poses.get(c)
 if(!a){
  a={time:now-16,focus:0,selected:0,shift:0,yaw:0,tip:0}
  poses.set(c,a)
 }
 const dt=Math.max(0,now-a.time)
 a.time=now
 const ease=(key,value,tau)=>{
  a[key]+=(value-a[key])*(low?1:1-Math.exp(-dt/tau))
  if(Math.abs(a[key]-value)<.001)a[key]=value
 }
 ease('focus',+hot,hot?50:63);ease('selected',+chosen,58)
 ease('shift',slide,60)
 ease('yaw',hot&&!low?Math.max(-1,Math.min(1,aimX)):0,57)
 ease('tip',hot&&!low?Math.max(-1,Math.min(1,aimY)):0,57)
 return a
}
let wardrobe=read('deckFinish',2),separation=read('separation',85)
if(![0,1,2].includes(wardrobe))wardrobe=2
if(!Number.isFinite(separation))separation=85
separation=Math.max(0,Math.min(100,separation))
const handCache=new Map()
let spotlight,aimX=0,aimY=0
// Build each visible card's layers once, off the pointer path. Only visible faces enter the queue.
const painters=new Map()
let warming=false
function brushFor(c){
 const k=[wallet.active,wardrobe,c].join('/')
 if(!painters.has(k)){
  if(painters.size>=10)painters.delete(painters.keys().next().value)
  painters.set(k,{id:c,style:wardrobe,paint:portrait(c,184,wardrobe)})
 }
 return painters.get(k)
}
function warmHand(){
 if(warming||native||low||!wardrobe||typeof window.setTimeout!=='function')return
 warming=true
 const idle=window.requestIdleCallback?.bind(window)||((cb)=>window.setTimeout(()=>cb({timeRemaining:()=>10}),42))
 idle(budget=>{
  warming=false
  if((screen!=='board'&&screen!=='night')||dialog||motion||low||!wardrobe)return
  const pool=screen==='night'?night.pool():s.hand.filter(c=>!s.dark.includes(c))
  const next=pool.find(c=>!painters.has([wallet.active,wardrobe,c].join('/')))
  if(next==null)return
  // Don't interrupt a hover transition with an expensive illustration cut.
  if([...poses.values()].some(p=>now-p.time<120&&p.focus>.01&&p.focus<.96)){warmHand();return}
  if(budget.timeRemaining()>6||budget.didTimeout)brushFor(next)
  warmHand()
 },{timeout:200})
}
function handImage(c,hot,side=aimX,tip=aimY,strength=1){
 const key=c*3+wardrobe
 // A face is drawn (and kept) only once its files are here; until then the plain card stands in.
 if(!handCache.has(key)&&!assets.ready(assets.faceKeys(c,wallet.active,wallet.active===0?wardrobe:null)))return null
 if(!handCache.has(key)){
  let print=wallet.active===0?I['print'+key]:null
  if(!print){
   // Freeze a separate copy so a live texture cannot overwrite a resting hand.
   const defer=!native&&wallet.active&&wardrobe===2&&typeof window.setTimeout==='function'
   const brush=defer?{paint:portrait(c,184,1)}:brushFor(c),tile=newSurface(184,276)
   tile.getContext('2d').drawImage(brush.paint(0,0,separation/100),0,0)
   print=tile
  }
  handCache.set(key,print)
  warmHand()
 }
 if(hot&&!low&&wardrobe!==0){
  const painted=painters.get([wallet.active,wardrobe,c].join('/'))
  if(!painted&&!native&&typeof window.setTimeout==='function'){warmHand();return handCache.get(key)}
  spotlight=painted||brushFor(c)
  return spotlight.paint(side*.84+strength*.18*Math.sin(now/730),tip*.78+strength*.13*Math.cos(now/850),separation/100)
 }
 return handCache.get(key)
}
function playingCard(c,x,y,w,hide=false,sel=false,hot=false,angle=0){
 let h=w*1.5
 g.save();g.translate(x,y);g.rotate(angle)
 g.shadowColor=sel?'#ffae2c':hot?'#ffdf99':'#000b';g.shadowBlur=sel?21:hot?15:11;g.shadowOffsetY=sel||hot?0:6
 if(sel||hot){
  g.beginPath();g.roundRect(-w/2-2,-h/2-2,w+4,h+4,6);g.fillStyle=sel?'#ffda76':'#fff0cc';g.fill();g.shadowBlur=0
 }
 if(hide)art('back',0,0,w,h)
 else{
  let im=handImage(c,hot)
  if(im){g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(im,-w/2,-h/2,w,h)}
  else {g.restore();classicCard(c,x,y,w,hide,sel,hot,angle);return}
 }
 g.restore()
}
