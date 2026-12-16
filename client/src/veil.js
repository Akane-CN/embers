// Waiting, made part of the night (the web build), in the language of the CKBFS loader:
//  · the boot curtain: embers in three depths, a gilded divider whose jewels light as the hall's
//    pictures arrive, a line of lore between hairlines, and on chain (ckbfs/app/) a ledger line naming
//    each transaction read;
//  · a veil over a newly entered scene whose pictures have not come within a moment: the scene blurred
//    and dimmed, a card back turning in the light, the same lore; lifted as soon as they come;
//  · a small jewel pulsing in the corner when a picture inside a scene takes long.
const veil=(()=>{
 const onChain=/\/ckbfs\/app\//.test(location.pathname)
 const still=matchMedia('(prefers-reduced-motion: reduce)').matches
 const lore=()=>[
  t('守窗人已点亮第一盏灯','The Warden lights the first lamp'),
  t('契页自灰烬深处浮起','Pages rise out of the ash'),
  t('讨债人仍行在来时的长路上','The Collector is still on the road'),
  t('每一页皆已核验其古老指纹','Every page checked against its fingerprint'),
  t('长夜漫漫，余火未熄','The night is long; the fire is not out'),
  t('彩窗铭记着每一位踏入圣堂的来客','The rose window remembers every guest'),
  t('圣骸缄默，唯有烛火作答','The relics keep silent; the candles answer'),
  t('余火正于牌桌之下静候着你','The embers wait beneath the table'),
 ]
 const roman=n=>{let s='';for(const [k,r] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']])while(n>=k){s+=r;n-=k}return s}
 const css=document.createElement('style')
 css.textContent=`
#boot .motes,#veil .motes{position:absolute;inset:0;pointer-events:none}
#boot .motes{z-index:0}#boot .foyer{position:relative;z-index:1}
#boot .rail{display:none}
.gild{width:100%;height:auto;overflow:visible;display:block}
.gild .base{stroke:#c9a46a3a;stroke-width:1}
.gild .lit{stroke:url(#veilGild);stroke-width:1.4;filter:url(#veilHalo);transition:stroke-dashoffset .5s cubic-bezier(.3,.7,.3,1)}
.gild .orn{fill:none;stroke:#c9a46a80;stroke-width:1}
.gild .node{fill:#05040a;stroke:#c9a46a66;stroke-width:1;transition:fill .5s,stroke .5s;transform-box:fill-box;transform-origin:center}
.gild .node.on{fill:#ffd99a;stroke:#fff1cf;filter:url(#veilHalo);animation:gildpop .6s cubic-bezier(.2,1.6,.4,1) both}
.gild .ring{fill:none;stroke:#ffd99a;stroke-width:1;opacity:0;transform-box:fill-box;transform-origin:center}
.gild .ring.go{animation:gildring .9s ease-out both}
.gild .head{fill:#fff6df;filter:url(#veilHalo);transition:opacity .4s}
@keyframes gildpop{0%{transform:scale(.4)}100%{transform:scale(1)}}
@keyframes gildring{0%{opacity:.9;transform:scale(.6)}100%{opacity:0;transform:scale(3.2)}}
.lore{display:flex;align-items:center;gap:1em;width:100%;font:italic clamp(12px,1.02vw,16px) Georgia,'Songti SC',serif;letter-spacing:.12em;color:#d9bf93c0;min-height:1.7em}
.lore::before,.lore::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,transparent,#c9a46a55)}
.lore::after{background:linear-gradient(270deg,transparent,#c9a46a55)}
.lore span,#boot .lore span{font:inherit;letter-spacing:inherit;color:inherit;transition:opacity .7s ease,filter .7s ease;white-space:nowrap}
.lore span.out{opacity:0;filter:blur(4px)}
.ledger{font:clamp(10px,.78vw,12.5px) ui-monospace,'SF Mono',Menlo,Consolas,monospace;letter-spacing:.08em;color:#a8916c;min-height:1.6em;white-space:nowrap}
.ledger b{color:#f3d39a;font-weight:normal}
#veil{position:fixed;inset:0;z-index:25;display:grid;place-content:center;justify-items:center;gap:clamp(14px,2.6vh,30px);background:radial-gradient(ellipse at 50% 46%,#1a0e0a99,#05040ad9 72%);-webkit-backdrop-filter:blur(10px) saturate(.7) brightness(.75);backdrop-filter:blur(10px) saturate(.7) brightness(.75);opacity:0;pointer-events:none;transition:opacity .45s ease}
#veil.on{opacity:1;pointer-events:auto}
#veil .stage{position:relative;width:min(20vh,150px);aspect-ratio:2/3;perspective:900px}
#veil .card{position:absolute;inset:0;border-radius:7px;background:#1a0e0e center/cover no-repeat;box-shadow:0 0 0 1px #d3af6b55,0 0 36px #f0a04b40,0 24px 40px #000c;transform-style:preserve-3d;animation:veilturn 3.2s cubic-bezier(.45,.05,.55,.95) infinite}
#veil .card::after{content:"";position:absolute;inset:0;border-radius:7px;background:linear-gradient(115deg,transparent 30%,#fff3d055 46%,#ffd99a33 52%,transparent 66%);background-size:250% 100%;mix-blend-mode:screen;animation:veilsheen 3.2s ease-in-out infinite}
#veil .floor{position:absolute;left:-30%;right:-30%;bottom:-22%;height:18%;border-radius:50%;background:radial-gradient(ellipse,#f0a04b38,transparent 70%);filter:blur(6px);animation:veilfloor 3.2s ease-in-out infinite}
#veil .lore,#veil .ledger{width:min(520px,80vw)}#veil .ledger{text-align:center}
@keyframes veilturn{0%{transform:translateY(0) rotateY(0)}50%{transform:translateY(-7%) rotateY(180deg)}100%{transform:translateY(0) rotateY(360deg)}}
@keyframes veilsheen{0%,100%{background-position:120% 0}50%{background-position:-20% 0}}
@keyframes veilfloor{0%,100%{opacity:1;transform:scaleX(1)}50%{opacity:.55;transform:scaleX(.8)}}
#waitmark{position:fixed;right:18px;bottom:18px;z-index:24;width:12px;height:12px;transform:rotate(45deg);background:#ffd99a;box-shadow:0 0 10px #f0a04b,0 0 24px #f0a04b88;opacity:0;transition:opacity .3s;pointer-events:none;animation:gildbeat 1.4s ease-in-out infinite}
#waitmark.on{opacity:.9}
@keyframes gildbeat{0%,100%{transform:rotate(45deg) scale(.75)}50%{transform:rotate(45deg) scale(1.05)}}
@media (prefers-reduced-motion: reduce){#veil .card,#veil .card::after,#veil .floor,#waitmark{animation:none}}`
 document.head.append(css)

 // ---- embers in three depths, on a canvas in a shadow root (the game finds its table with
 // querySelector('canvas'), and the boot curtain comes before it in the page) ----
 function sky(){
  const host=document.createElement('div');host.className='motes'
  const c=document.createElement('canvas');c.style.cssText='display:block;width:100%;height:100%'
  host.attachShadow({mode:'open'}).append(c)
  return {host,canvas:c}
 }
 const sprite=stops=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d'),q=x.createRadialGradient(32,32,0,32,32,32);for(const [o,col] of stops)q.addColorStop(o,col);x.fillStyle=q;x.fillRect(0,0,64,64);return c}
 const sparks=[20,28,36,44].map(h=>sprite([[0,`hsla(${h+20},100%,90%,1)`],[.18,`hsla(${h+8},100%,66%,.75)`],[.5,`hsla(${h},100%,48%,.18)`],[1,`hsla(${h},100%,40%,0)`]]))
 const bokeh=sprite([[0,'hsla(32,90%,70%,.35)'],[.72,'hsla(32,90%,62%,.22)'],[.86,'hsla(36,95%,74%,.3)'],[1,'hsla(32,90%,60%,0)']])
 function motes(canvas,{density=1}={}){
  const g=canvas.getContext('2d'),list=[]
  let on=false,w=0,h=0,raf=0,last=0
  const fit=()=>{const r=canvas.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);w=r.width;h=r.height;canvas.width=w*d;canvas.height=h*d;g.setTransform(d,0,0,d,0,0)}
  function add(kind,x,y,power=1){
   const near=kind==='spark',far=kind==='far'
   const a=near&&power>1?Math.random()*6.283:-1.571+(Math.random()-.5)*(near?1.4:.6)
   const v=near?.6+Math.random()*2.2*power:far?.12+Math.random()*.25:.08+Math.random()*.12
   list.push({kind,x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,r:far?.5+Math.random()*1.1:near?.9+Math.random()*1.9:10+Math.random()*18,life:1,fade:near?.008+Math.random()*.014:far?.0016+Math.random()*.0024:.0012+Math.random()*.0015,wob:Math.random()*6.3,flick:3+Math.random()*6,hue:Math.floor(Math.random()*4)})
  }
  function draw(now){
   // A canvas that has left the page (the boot curtain, once lifted) stops on its own.
   if(!on||!canvas.isConnected){on=false;return}
   raf=requestAnimationFrame(draw)
   if(now-last<30)return
   const dt=Math.min(3,(now-last)/16.7);last=now
   g.clearRect(0,0,w,h)
   if(!still){
    if(list.length<110*density&&Math.random()<.35*density)add('far',Math.random()*w,h+6)
    if(Math.random()<.05*density)add('spark',w*(.3+Math.random()*.7),h+6)
    if(Math.random()<.008&&list.filter(m=>m.kind==='bokeh').length<5*density)add('bokeh',Math.random()*w,h+30)
   }
   g.globalCompositeOperation='lighter'
   for(let i=list.length-1;i>=0;i--){
    const m=list[i]
    m.wob+=.02*dt;m.x+=(m.vx+Math.sin(m.wob)*(m.kind==='far'?.18:.3))*dt;m.y+=m.vy*dt
    if(m.kind==='spark'){m.vy-=.006*dt;m.vx*=.995}
    m.life-=m.fade*dt
    if(m.life<=0||m.y<-40){list.splice(i,1);continue}
    const r=m.kind==='bokeh'?m.r:m.r*5*(.6+.4*m.life)
    g.globalAlpha=Math.min(1,m.life*1.4)*(m.kind==='bokeh'?.5:.72+.28*Math.sin(now/1000*m.flick+m.wob))
    g.drawImage(m.kind==='bokeh'?bokeh:sparks[m.hue],m.x-r,m.y-r,r*2,r*2)
   }
   g.globalAlpha=1
  }
  addEventListener('resize',()=>on&&fit())
  return {
   start(){if(on)return;on=true;fit();for(let i=0;i<40*density;i++)add('far',Math.random()*w,Math.random()*h);raf=requestAnimationFrame(draw)},
   stop(){on=false;cancelAnimationFrame(raf);list.length=0;g.clearRect(0,0,w,h)},
   burst(x,y,n=8,power=1){if(!still&&on)for(let i=0;i<n;i++)add('spark',x??w/2,y??h/2,power)},
  }
 }

 // ---- the gilded divider: one jewel per thing awaited ----
 const NS='http://www.w3.org/2000/svg'
 const node=(tag,attrs)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);return e}
 function gild(n,onLight){
  const svg=node('svg',{class:'gild',viewBox:'0 0 600 44','aria-hidden':'true'})
  svg.innerHTML='<defs><linearGradient id="veilGild" x1="0" x2="1"><stop offset="0" stop-color="#8b532c"/><stop offset=".55" stop-color="#f0b86a"/><stop offset="1" stop-color="#fff1cf"/></linearGradient><filter id="veilHalo" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>'
  for(const [x,s] of [[40,-1],[560,1]]){
   svg.append(node('path',{class:'orn',d:`M${x} 22 l${s*9} -6 l${s*9} 6 l${-s*9} 6 z`}),node('path',{class:'orn',d:`M${x+s*18} 22 q${s*7} -9 ${s*15} -5 M${x+s*18} 22 q${s*7} 9 ${s*15} 5`}),node('circle',{class:'orn',cx:x+s*36,cy:22,r:1.6}))
  }
  svg.append(node('path',{class:'orn',d:'M300 9 l4 4 l-4 4 l-4 -4 z'}),node('line',{class:'base',x1:40,y1:22,x2:560,y2:22}))
  const lit=node('line',{class:'lit',x1:40,y1:22,x2:560,y2:22,'stroke-dasharray':520,'stroke-dashoffset':520});svg.append(lit)
  const gems=[]
  for(let i=0;i<n;i++){
   const x=70+460*(n===1?.5:i/(n-1)),ring=node('circle',{class:'ring',cx:x,cy:22,r:5}),gem=node('path',{class:'node',d:`M${x} 16.5 l5.5 5.5 l-5.5 5.5 l-5.5 -5.5 z`})
   svg.append(ring,gem);gems.push({x,gem,ring})
  }
  const head=node('circle',{class:'head',cx:40,cy:22,r:2.6,opacity:0});svg.append(head)
  let litCount=0
  return {svg,set(f){
   f=Math.max(0,Math.min(1,f))
   lit.setAttribute('stroke-dashoffset',String(520*(1-f)));head.setAttribute('cx',String(40+520*f));head.setAttribute('opacity',f>.005&&f<.995?1:0)
   const want=Math.min(n,Math.floor(f*n+1e-6))
   while(litCount<want){
    const g=gems[litCount++];g.gem.classList.add('on');g.ring.classList.add('go')
    const m=svg.getScreenCTM();if(m)onLight?.(m.a*g.x+m.e,m.d*22+m.f)
   }
  }}
 }

 // ---- lore, one line at a time, between hairlines ----
 function murmur(el){
  const span=document.createElement('span');el.replaceChildren(span)
  let i=Math.floor(Math.random()*8),timer=0
  const next=()=>{const all=lore();return all[i++%all.length]}
  const show=()=>{span.classList.add('out');setTimeout(()=>{span.textContent=next();span.classList.remove('out')},700)}
  return {start(){if(!timer){span.textContent=next();timer=setInterval(show,4200)}},stop(){clearInterval(timer);timer=0}}
 }

 // ---- on chain, the transactions the service worker reads ----
 const ledgers=new Set()
 let page=0
 function ledger(m){
  page++
  const head=lang==='zh'?`第 ${roman(page)} 页　区块 `:lang==='ja'?`第 ${roman(page)} 頁　ブロック `:`Page ${roman(page)} · block `
  const sep=lang==='en'?' · ':'　'
  for(const el of ledgers){const b=document.createElement('b');b.textContent='#'+Number(m.block).toLocaleString('en-US');el.replaceChildren(head,b,sep+`${m.hash.slice(0,8)}…${m.hash.slice(-4)}`)}
 }
 if(onChain&&navigator.serviceWorker)navigator.serviceWorker.addEventListener('message',e=>{
  const m=e.data||{}
  if(m.type==='ckbfs-tx')ledger(m)
 })

 // ---- the boot curtain ----
 const boot=document.querySelector('#boot')
 if(boot){
  const {host,canvas}=sky();boot.prepend(host)
  const bootMotes=motes(canvas);bootMotes.start()
  const foyer=boot.querySelector('.foyer'),rail=boot.querySelector('.rail'),fill=boot.querySelector('#loadingFill')
  const divider=gild(assets.boot.length,(x,y)=>bootMotes.burst(x,y,7,1))
  rail?rail.after(divider.svg):foyer?.append(divider.svg)
  // The page's own progress (src/intro.js) still drives the rail; the divider follows it.
  const follow=()=>divider.set((parseFloat(fill?.style.width)||0)/100)
  if(fill)new MutationObserver(follow).observe(fill,{attributes:true,attributeFilter:['style']})
  follow()
  const line=document.createElement('div');line.className='lore';foyer?.append(line)
  const words=murmur(line);words.start()
  if(onChain){
   const l=document.createElement('div');l.className='ledger';foyer?.append(l);ledgers.add(l)
   // Coming from the loader, which faded to black: the curtain rises out of it.
   boot.animate([{opacity:0},{opacity:1}],{duration:900,easing:'ease-out'})
  }
  new MutationObserver((_,obs)=>{if(!boot.isConnected){bootMotes.stop();words.stop();obs.disconnect()}}).observe(document.body,{childList:true})
 }

 // ---- the veil and the corner mark ----
 const el=document.createElement('div');el.id='veil';el.setAttribute('role','status');el.setAttribute('aria-live','polite')
 const vsky=sky(),stage=document.createElement('div');stage.className='stage'
 const card=document.createElement('div');card.className='card'
 const floor=document.createElement('div');floor.className='floor'
 stage.append(floor,card)
 const vline=document.createElement('div');vline.className='lore'
 el.append(vsky.host,stage,vline)
 if(onChain){const l=document.createElement('div');l.className='ledger';el.append(l);ledgers.add(l)}
 const mark=document.createElement('div');mark.id='waitmark';mark.setAttribute('aria-hidden','true')
 const veilMotes=motes(vsky.canvas,{density:.5}),vwords=murmur(vline)
 let mounted=false,shown=false,since=0,clearSince=0,shownAt=0,lastScreen=null,changedAt=-1e9,giveUp=0
 function mount(){if(!mounted){document.body.append(el,mark);mounted=true}}
 function setShown(on){
  if(on===shown)return
  shown=on;el.classList.toggle('on',on)
  if(on){
   shownAt=performance.now()
   if(typeof A!=='undefined'&&A.back)card.style.backgroundImage=`url("${A.back}")`
   veilMotes.start();vwords.start()
  }else setTimeout(()=>{if(!shown){veilMotes.stop();vwords.stop()}},500)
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
  if(shown&&((!n&&now-clearSince>260)||now-shownAt>14000)){if(n)giveUp=now+20000;setShown(false)}
  mark.classList.toggle('on',!shown&&!!n&&now-since>900)
 }
 setInterval(tick,100)
 return {get shown(){return shown}}
})()
