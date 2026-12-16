// Waiting, made into part of the night (the web build). Three things:
//  · the boot curtain gets rising embers, a line of lore that changes while it fills, and, when the
//    game is read from CKB (ckbfs/app/), each transaction as it lands;
//  · a veil — embers, a turning sigil, the same lines — when a new scene's pictures have not arrived
//    within a moment of entering it, lifted as soon as they have;
//  · a small sigil in the corner when a picture inside a scene takes long.
const veil=(()=>{
 const onChain=/\/ckbfs\/app\//.test(location.pathname)
 const still=matchMedia('(prefers-reduced-motion: reduce)').matches
 const lore=()=>[
  t('守窗人点亮第一盏灯','The Warden lights the first lamp'),
  t('契页从灰里浮起','Pages rise out of the ash'),
  t('余火在牌桌下等你','The embers wait beneath the table'),
  t('讨债人还在路上','The Collector is still on the road'),
  t('每一张牌都对过它的指纹','Every card checked against its fingerprint'),
 ]
 const css=document.createElement('style')
 css.textContent=`
#boot .motes,#veil .motes{position:absolute;inset:0;pointer-events:none}
#boot .motes{z-index:0}#boot .foyer{position:relative;z-index:1}
#boot .lore,#veil .lore{font:clamp(12px,1.05vw,16px) Georgia,'Songti SC',serif;letter-spacing:.14em;color:#e9cfa0b8;min-height:1.6em;transition:opacity .5s}
#boot .chain,#veil .chain{font:clamp(10px,.82vw,13px) ui-monospace,Menlo,Consolas,monospace;color:#c8ab82;min-height:1.5em;letter-spacing:.04em;white-space:nowrap}
#boot .chain b,#veil .chain b{color:#fed99f;font-weight:normal}#boot .chain i,#veil .chain i{color:#8fcf7a;font-style:normal}
#veil{position:fixed;inset:0;z-index:25;display:grid;place-content:center;justify-items:center;gap:18px;background:radial-gradient(ellipse at 50% 45%,#1b0f0ccc,#05040aee 70%);opacity:0;pointer-events:none;transition:opacity .35s ease}
#veil.on{opacity:1;pointer-events:auto}
#veil .sigil{position:relative;width:min(16vh,120px);aspect-ratio:1;border-radius:50%;background:conic-gradient(from 0deg,#fed99f00,#f0a04b 25%,#fed99f00 50%,#8b532c88 75%,#fed99f00);-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2px));mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2px));animation:veilspin 1.6s linear infinite;filter:drop-shadow(0 0 10px #f0a04b)}
#veil .glyph{position:absolute;margin-top:calc(min(16vh,120px)/2 - .62em);font:min(6vh,44px) Georgia,'Songti SC',serif;color:#fed99f;text-shadow:0 0 18px #f0a04b99;animation:veilbreathe 2.4s ease-in-out infinite}
#veil .stack{position:relative;display:grid;place-items:center}
@keyframes veilspin{to{transform:rotate(360deg)}}@keyframes veilbreathe{50%{opacity:.55}}
#waitmark{position:fixed;right:14px;bottom:14px;z-index:24;width:26px;height:26px;border-radius:50%;background:conic-gradient(#f0a04b,#fed99f00 70%);-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1px));mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1px));animation:veilspin 1.1s linear infinite;opacity:0;transition:opacity .3s;pointer-events:none}
#waitmark.on{opacity:.85}
@media (prefers-reduced-motion: reduce){#veil .sigil,#waitmark{animation-duration:6s}}`
 document.head.append(css)

 // ---- embers on a canvas, drawn only while it is shown ----
 // The canvas lives in a shadow root: the game finds its own table with querySelector('canvas'), and
 // the boot curtain comes before it in the page.
 function sky(){
  const host=document.createElement('div');host.className='motes'
  const c=document.createElement('canvas');c.style.cssText='display:block;width:100%;height:100%'
  host.attachShadow({mode:'open'}).append(c)
  return {host,canvas:c}
 }
 // One soft glow per hue, drawn once: each ember is a stamp of it, not a gradient made every frame.
 const glows=[22,30,38,46].map(h=>{
  const c=document.createElement('canvas');c.width=c.height=64
  const x=c.getContext('2d'),q=x.createRadialGradient(32,32,0,32,32,32)
  q.addColorStop(0,`hsla(${h+18},100%,82%,1)`);q.addColorStop(.25,`hsla(${h},100%,58%,.5)`);q.addColorStop(1,`hsla(${h},100%,40%,0)`)
  x.fillStyle=q;x.fillRect(0,0,64,64);return c
 })
 function motes(canvas){
  const g=canvas.getContext('2d'),list=[]
  let on=false,w=0,h=0,raf=0
  const fit=()=>{const r=canvas.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);w=r.width;h=r.height;canvas.width=w*d;canvas.height=h*d;g.setTransform(d,0,0,d,0,0)}
  const add=(x,y,burst)=>{const a=burst?Math.random()*6.283:-1.571+(Math.random()-.5)*.7,v=burst?1+Math.random()*2.6:.3+Math.random()*.7
   list.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,r:.6+Math.random()*2,life:1,fade:burst?.015+Math.random()*.02:.003+Math.random()*.004,hue:22+Math.random()*22,wob:Math.random()*6.3})}
  let last=0
  function draw(time){
   // A canvas that has left the page (the boot curtain, once lifted) stops on its own.
   if(!on||!canvas.isConnected){on=false;return}
   raf=requestAnimationFrame(draw)
   if(time-last<32)return
   last=time
   g.clearRect(0,0,w,h)
   if(!still&&list.length<90&&Math.random()<.6)add(Math.random()*w,h+8,false)
   g.globalCompositeOperation='lighter'
   for(let i=list.length-1;i>=0;i--){
    const m=list[i];m.wob+=.05;m.x+=(m.vx+Math.sin(m.wob)*.25)*2;m.y+=m.vy*2;m.vy-=.008;m.life-=m.fade*1.1
    if(m.life<=0||m.y<-20){list.splice(i,1);continue}
    const r=m.r*(.6+m.life*.6)*5
    g.globalAlpha=Math.min(1,m.life);g.drawImage(glows[Math.min(3,Math.floor((m.hue-22)/6))],m.x-r,m.y-r,r*2,r*2)
   }
   g.globalAlpha=1
  }
  addEventListener('resize',()=>on&&fit())
  return {
   start(){if(on)return;on=true;fit();raf=requestAnimationFrame(draw)},
   stop(){on=false;cancelAnimationFrame(raf);g.clearRect(0,0,w,h)},
   burst(x,y,n=20){for(let i=0;i<n;i++)add(x??w/2,y??h/2,true)},
  }
 }

 // ---- lines that change ----
 function murmur(el){
  let i=Math.floor(Math.random()*5),timer=0
  const show=()=>{el.style.opacity=0;setTimeout(()=>{el.textContent=lore()[i++%5];el.style.opacity=1},300)}
  return {start(){if(!timer){show();timer=setInterval(show,2600)}},stop(){clearInterval(timer);timer=0}}
 }

 // ---- transactions read from CKB, as the service worker reports them ----
 const chainLines=new Set()
 function chainLine(m){
  const b=document.createElement('b');b.textContent='#'+Number(m.block).toLocaleString('en-US')
  const frag=[b,` · ${m.hash.slice(0,8)}…${m.hash.slice(-4)} · ${Math.round(m.bytes/1024)} KB `]
  const ok=document.createElement('i');ok.textContent='✓';frag.push(ok)
  for(const el of chainLines)el.replaceChildren(...frag.map(x=>typeof x==='string'?x:x.cloneNode(true)))
 }
 if(onChain&&navigator.serviceWorker)navigator.serviceWorker.addEventListener('message',e=>{
  const m=e.data||{}
  if(m.type==='ckbfs-tx'){chainLine(m);bootMotes?.burst(undefined,undefined,10);veilMotes?.burst(undefined,undefined,10)}
 })

 // ---- the boot curtain ----
 let bootMotes=null
 const boot=document.querySelector('#boot')
 if(boot){
  const {host,canvas}=sky();boot.prepend(host)
  bootMotes=motes(canvas);bootMotes.start()
  const foyer=boot.querySelector('.foyer'),line=document.createElement('div');line.className='lore'
  foyer?.append(line)
  const words=murmur(line);words.start()
  if(onChain){const ch=document.createElement('div');ch.className='chain';ch.textContent=t('正在从 CKB 读取…','Reading from CKB…');foyer?.append(ch);chainLines.add(ch)}
  new MutationObserver((_,obs)=>{if(!boot.isConnected){bootMotes.stop();words.stop();obs.disconnect()}}).observe(document.body,{childList:true})
 }

 // ---- the veil and the corner mark ----
 const el=document.createElement('div');el.id='veil';el.setAttribute('role','status');el.setAttribute('aria-live','polite')
 const vsky=sky(),stack=document.createElement('div');stack.className='stack'
 const sig=document.createElement('div');sig.className='sigil';const gl=document.createElement('div');gl.className='glyph';gl.textContent='烬'
 stack.append(sig,gl)
 const vline=document.createElement('div');vline.className='lore'
 const vchain=document.createElement('div');vchain.className='chain'
 el.append(vsky.host,stack,vline);if(onChain){el.append(vchain);chainLines.add(vchain)}
 const mark=document.createElement('div');mark.id='waitmark';mark.setAttribute('aria-hidden','true')
 const veilMotes=motes(vsky.canvas),vwords=murmur(vline)
 let mounted=false,shown=false,since=0,clearSince=0,shownAt=0,lastScreen=null,changedAt=-1e9,giveUp=0
 function mount(){if(!mounted){document.body.append(el,mark);mounted=true}}
 function setShown(on){
  if(on===shown)return
  shown=on;el.classList.toggle('on',on)
  if(on){shownAt=performance.now();veilMotes.start();vwords.start()}
  else setTimeout(()=>{if(!shown){veilMotes.stop();vwords.stop()}},400)
 }
 function tick(){
  if(document.querySelector('#boot'))return
  mount()
  const now=performance.now(),sc=typeof screen==='string'?screen:null
  // The first scene (the hall, as the curtain lifts) is never veiled: only the ones entered after.
  if(sc!==lastScreen){changedAt=lastScreen===null?-1e9:now;lastScreen=sc}
  // The atelier is a page of its own, with its own placeholders.
  const n=now<giveUp||(typeof collection!=='undefined'&&!collection.hidden)?0:assets.waiting(700)
  if(n){if(!since)since=now;clearSince=0}else{since=0;if(!clearSince)clearSince=now}
  // A new scene still waiting for its pictures after a moment: veil it until they come.
  if(!shown&&n&&since-changedAt<1800&&now-since>320)setShown(true)
  if(shown&&((!n&&now-clearSince>220)||now-shownAt>14000)){if(n)giveUp=now+20000;setShown(false)}
  mark.classList.toggle('on',!shown&&!!n&&now-since>900)
 }
 setInterval(tick,100)
 return {get shown(){return shown}}
})()
