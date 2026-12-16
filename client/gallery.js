function newSurface(w,h){let c=document.createElement('canvas');c.width=w;c.height=h;return c}
const big=$('#face'),frame=$('#tilt'),distance=$('#distance'),spin=$('#spin')
let preview=wallet.active,chosen=35,section=-1,autoRotate=!low,manual=false,targetX=0,targetY=0,tiltX=0,tiltY=0,clock=0,lastDraw=0,brush,deckLoaded=false,needFrame=true
const editions=$$('#collection .editions button'),filters=[],wall=['#39231a','#172d50','#401528','#103b31']
const indexOfSuit=c=>Math.floor(c/13)
function finishTerms(){
 const metal=preview===4,label=metal?'浮雕光影':'视差全息'
 if(editions[2])editions[2].textContent=label
 $('#depthTitle').textContent=metal?'光影强度':'视差强度'
 distance.setAttribute('aria-label',$('#depthTitle').textContent)
 $('#carry').textContent=['普通','闪箔',label][wardrobe]+' · '+(preview===wallet.active?'整副手牌':'试穿预览')
}
function applyFinish(style){
 wardrobe=style;save('deckFinish',style)
 handCache.clear();painters.clear();spotlight=null
 editions.forEach((el,i)=>el.setAttribute('aria-pressed',i===style))
 $('#depthLabel').hidden=style!==2
 spin.hidden=style===0
 $('#corner').hidden=style!==2
 finishTerms()
 pickCard(chosen)
}
// The atelier fetches the suit on show and the five covers when it opens, and redraws as they arrive.
let galleryNeed=[]
const coverCards=[6,10,18,30,50]
function galleryKeys(){
 const k=[],g=indexOfSuit(chosen)*13
 for(let j=g;j<g+13;j++)k.push(...assets.faceKeys(j,preview))
 coverCards.forEach((c,i)=>k.push(...assets.faceKeys(c,i)))
 return k
}
function renderCovers(){
 $$('#books button').forEach((b,i)=>{const kids=[...b.children];kids[0]=portrait(coverCards[i],108,0,i)(0,0,0);b.replaceChildren(...kids)})
}
assets.onArrive(k=>{
 if(collection.hidden||!galleryNeed.includes(k)||!assets.ready(galleryNeed))return
 galleryNeed=[];section=-1;renderCovers();pickCard(chosen)
})
function pickCard(i){
 chosen=(i+52)%52
 // Closed, the atelier draws nothing and fetches nothing; opening it redraws (showBook → browseSkin).
 if(collection.hidden){section=-1;return}
 galleryNeed=galleryKeys();if(assets.ready(galleryNeed))galleryNeed=[]
 const group=indexOfSuit(chosen),item=CATALOG[chosen]
 $('#seal').textContent=item.suit+' '+item.rank
 $('#cardName').textContent=item.title
 $('#where').textContent=String(chosen+1).padStart(2,'0')+' / 52'
 big.setAttribute('aria-label',item.suit+' '+item.rank+' '+item.title)
 if(!deckLoaded)return
 if(section!==group){
  section=group
  collection.style.setProperty('--wall',wall[group])
  collection.style.setProperty('--accent',colors[group])
  filters.forEach((b,i)=>b.setAttribute('aria-pressed',i===group))
  $('#leaves').replaceChildren()
  for(let j=group*13;j<group*13+13;j++){
   let v=CATALOG[j],b=document.createElement('button')
   b.setAttribute('aria-label',v.suit+' '+v.rank+' '+v.title);b.dataset.title=v.title
   b.onclick=()=>pickCard(j)
   b.append(portrait(j,180,0,preview)())
   $('#leaves').append(b)
  }
 }
 $$('#leaves button').forEach((b,k)=>b.setAttribute('aria-pressed',k===chosen%13))
 const W=Math.min(512,Math.max(300,2*Math.ceil(frame.clientWidth*devicePixelRatio/2)))
 big.width=W;big.height=W*1.5
 brush=portrait(chosen,W,wardrobe,preview)
 needFrame=true;paintLarge()
}
function paintLarge(){
 if(!brush)return
 let ctx=big.getContext('2d')
 ctx.clearRect(0,0,big.width,big.height)
 ctx.drawImage(brush(tiltX,tiltY,separation/100),0,0)
 big.style.transform=wardrobe?'rotateY('+tiltX*16+'deg) rotateX('+(-tiltY*13)+'deg)':'none'
 needFrame=false
}
function showBook(){
 if(!deckLoaded)return
 hover='';cardFocus=-1;down='';collection.hidden=false
 $('main').inert=true
 stopEffects();orchestra.scene()
 autoRotate=!low;spin.textContent=autoRotate?'暂停转动':'自动转动'
 renderCovers();browseSkin(wallet.active)
 $('#playGame').textContent=(screen==='board'||screen==='night')?'返回牌桌 →':'返回主厅 →'
 $('#playGame').focus({preventScroll:true})
}
function toGame(){
 if(!deckLoaded)return
 collection.hidden=true;$('main').inert=false
 brush=null;manual=false
 orchestra.scene();startMusic()
}
function setupBook(){
 if(A.meridian)collection.style.setProperty('--leather','url("'+A.meridian+'")')
 deckLoaded=true
 for(let i=0;i<4;i++){
  let b=document.createElement('button'),icon=newSurface(11,11),ctx=icon.getContext('2d')
  ctx.fillStyle=colors[i]
  icons[i].forEach((row,y)=>[...row].forEach((v,x)=>{if(v==='1')ctx.fillRect(x,y,1,1)}))
  b.append(icon,CATALOG[i*13].suit);b.onclick=()=>pickCard(i*13+chosen%13)
  $('.suits').append(b);filters.push(b)
 }
 $('#previous').onclick=()=>pickCard(chosen-1);$('#following').onclick=()=>pickCard(chosen+1)
 $('#playGame').onclick=toGame
 editions.forEach((b,i)=>b.onclick=()=>applyFinish(i))
 distance.value=separation;$('output').textContent=separation+'%'
 distance.oninput=()=>{separation=Number(distance.value);save('separation',separation);$('output').textContent=separation+'%';handCache.clear();needFrame=true}
 spin.textContent=autoRotate?'暂停转动':'自动转动'
 let corner=0
 $('#corner').onclick=()=>{
  manual=false;autoRotate=false;spin.textContent='自动转动'
  const pose=[[1,1],[-1,1],[-1,-1],[1,-1]][corner]
  corner=(corner+1)%4
  tiltX=targetX=pose[0];tiltY=targetY=pose[1];paintLarge()
 }
 spin.onclick=()=>{autoRotate=!autoRotate;spin.textContent=autoRotate?'暂停转动':'自动转动';targetX=tiltX;targetY=tiltY}
 const steer=e=>{
  manual=true
  let r=frame.getBoundingClientRect()
  targetX=Math.max(-1,Math.min(1,(e.clientX-r.left)*2/r.width-1))
  targetY=Math.max(-1,Math.min(1,(e.clientY-r.top)*2/r.height-1))
 }
 frame.onpointerdown=e=>{frame.setPointerCapture(e.pointerId);steer(e)}
 frame.onpointermove=steer
 frame.onpointerup=frame.onpointerleave=frame.onpointercancel=()=>{manual=false}
 let timer
 window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!collection.hidden)pickCard(chosen)},160)})
 suites.forEach((z,i)=>{
  const b=document.createElement('button'),tag=document.createElement('span')
  b.append(waitingFace(108),tag)
  tag.textContent=z[0];b.onclick=()=>browseSkin(i);$('#books').append(b)
 })
 $('#applySet').onclick=()=>{
  if(wallet.owns.includes(preview)){equipSkin(preview);browseSkin(preview);return}
  $('#orderName').textContent=suites[preview][0]+' · 全套 52 张'
  $('#orderPrice').textContent='花费 '+suites[preview][2]+' 枚体验币，购买后剩余 '+(credit()-suites[preview][2])+' 枚'
  $('#purchaseArt').replaceChildren(...[6,chosen,chosen===36?22:36].map(c=>portrait(c,184,0,preview)()))
  $('#order').showModal();$('#reject').focus()
 }
 $('#reject').onclick=()=>$('#order').close()
 $('#buy').onclick=()=>{
  if(!$('#order').open)return
  const ok=equipSkin(preview,true);$('#order').close()
  if(ok){browseSkin(preview);$('#license').textContent='已解锁并装备整套卡面。'}
  else $('#license').textContent='体验币不足'
 }
 $('#order').onclose=()=>($('#applySet').disabled?document.querySelectorAll("#books button")[preview]:$('#applySet')).focus()
 $('main').inert=false
 applyFinish(wardrobe);brush=null

}
function deckLoop(time){
 if(document.hidden||time-lastDraw<14)return
 let dt=Math.min(50,time-lastDraw);lastDraw=time
 if(autoRotate&&!manual&&wardrobe){
  clock+=dt*.00124;targetX=.98*Math.sin(clock);targetY=.63*Math.cos(clock+.2)
 }
 if(needFrame||wardrobe&&(Math.abs(targetX-tiltX)>.001||Math.abs(targetY-tiltY)>.001)){
  const q=1-Math.exp(-dt/59);tiltX+=(targetX-tiltX)*q;tiltY+=(targetY-tiltY)*q
  paintLarge()
 }
}
function bookKeys(e){
 if($('#order').open)return
 if(e.ctrlKey||e.altKey||e.metaKey)return
 if(e.key==='Escape'){toGame();return}
 if(e.target===distance)return
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
  e.preventDefault();pickCard(chosen+(e.key==='ArrowLeft'?-1:1))
 }
}
function browseSkin(i){
 preview=i;section=-1;finishTerms()
 const owned=wallet.owns.includes(i),used=i===wallet.active
 $$('#books button').forEach((b,j)=>b.setAttribute('aria-pressed',i===j))
 $('#credit').textContent='✦  '+credit()+' 体验币'
 $('#license').textContent=(used?'已装备':owned?'已拥有':'试穿中')+'  ·  '+suites[i][0]+'  /  52 张'
 $('#applySet').textContent=used?'使用中':owned?'装备整套':'解锁整套  ✦ '+suites[i][2]
 $('#applySet').disabled=used
 pickCard(chosen)
}
