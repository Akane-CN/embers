function newSurface(w,h){let c=document.createElement('canvas');c.width=w;c.height=h;return c}
const big=$('#face'),frame=$('#tilt'),distance=$('#distance'),spin=$('#spin')
let preview=wallet.active,chosen=35,section=-1,autoRotate=!low,manual=false,targetX=0,targetY=0,tiltX=0,tiltY=0,clock=0,lastDraw=0,brush,deckLoaded=false,needFrame=true
const editions=$$('#collection .editions button'),filters=[],wall=['#39231a','#172d50','#401528','#103b31']
const indexOfSuit=c=>Math.floor(c/13)
function finishTerms(){
 const metal=preview===4,label=metal?t('浮雕光影','Relief'):t('视差全息','Parallax holo')
 if(editions[2])editions[2].textContent=label
 $('#depthTitle').textContent=metal?t('光影深浅','Relief depth'):t('视差深浅','Parallax depth')
 distance.setAttribute('aria-label',$('#depthTitle').textContent)
 $('#carry').textContent=[t('素本','Plain'),t('鎏箔','Foil'),label][wardrobe]+' · '+(preview===wallet.active?t('整副手牌','Whole hand'):t('试披预览','Try-on preview'))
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
 $('#seal').textContent=label(chosen)
 $('#cardName').textContent=cardTitle(chosen)||label(chosen)
 $('#where').textContent=String(chosen+1).padStart(2,'0')+' / 52'
 big.setAttribute('aria-label',label(chosen)+' '+cardTitle(chosen))
 if(!deckLoaded)return
 if(section!==group){
  section=group
  collection.style.setProperty('--wall',wall[group])
  collection.style.setProperty('--accent',colors[group])
  filters.forEach((b,i)=>b.setAttribute('aria-pressed',i===group))
  $('#leaves').replaceChildren()
  for(let j=group*13;j<group*13+13;j++){
   let v=CATALOG[j],b=document.createElement('button')
   b.setAttribute('aria-label',label(j)+' '+cardTitle(j));b.dataset.title=cardTitle(j)||label(j)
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
 autoRotate=!low;spin.textContent=autoRotate?t('止旋','Pause spin'):t('自旋','Auto spin')
 renderCovers();browseSkin(wallet.active)
 bookText();$('#playGame').textContent=(screen==='board'||screen==='night')?t('重返牌桌 →','Back to the table →'):t('重返主厅 →','Back to the hall →')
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
 spin.textContent=autoRotate?t('止旋','Pause spin'):t('自旋','Auto spin')
 let corner=0
 $('#corner').onclick=()=>{
  manual=false;autoRotate=false;spin.textContent=t('自旋','Auto spin')
  const pose=[[1,1],[-1,1],[-1,-1],[1,-1]][corner]
  corner=(corner+1)%4
  tiltX=targetX=pose[0];tiltY=targetY=pose[1];paintLarge()
 }
 spin.onclick=()=>{autoRotate=!autoRotate;spin.textContent=autoRotate?t('止旋','Pause spin'):t('自旋','Auto spin');targetX=tiltX;targetY=tiltY}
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
  tag.textContent=skinName(i);b.onclick=()=>browseSkin(i);$('#books').append(b)
 })
 $('#applySet').onclick=()=>{
  if(wallet.owns.includes(preview)){equipSkin(preview);browseSkin(preview);return}
  $('#orderName').textContent=skinName(preview)+t(' · 全套 52 张',' · Full set of 52')
  // Over Fiber too, when the player has a node and the shop sells that way: the shop locks the set for this wallet.
  const fiberOk=pilgrim.fiberReady();$('#buyFiber').hidden=!fiberOk;$('#buyFiber').textContent=t('经 Fiber 付款','Pay over Fiber')
  $('#orderPrice').textContent=suites[preview][2]+' EMB'+(fiberOk?t('　·　运营方商店：L1 一笔交易，或从你的节点经 Fiber 付款','  ·  the operator\'s shop: one L1 transaction, or pay over Fiber from your node'):t('　·　运营方商店，L1 一笔交易','  ·  the operator\'s shop, one L1 transaction'))
  $('#purchaseArt').replaceChildren(...[6,chosen,chosen===36?22:36].map(c=>portrait(c,184,0,preview)()))
  $('#order').showModal();$('#reject').focus()
 }
 $('#reject').onclick=()=>$('#order').close()
 $('#buyFiber').onclick=()=>{
  if(!$('#order').open)return
  $('#order').close()
  const set=preview
  $('#license').textContent=t('正在向运营方商店下单…','Taking the shop\'s offer…')
  pilgrim.buySet(set,z=>{$('#license').textContent=z},true).then(ok=>{if(ok&&wallet.owns.includes(set)){equipSkin(set);browseSkin(set)}})
 }
 $('#buy').onclick=()=>{
  if(!$('#order').open)return
  $('#order').close()
  const set=preview
  $('#license').textContent=t('正在连接链上商店…','Reaching the shop on chain…')
  pilgrim.buySet(set,z=>{$('#license').textContent=z}).then(ok=>{if(ok&&wallet.owns.includes(set)){equipSkin(set);browseSkin(set)}})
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
 $('#credit').textContent=pilgrim.coinText()
 $('#license').textContent=(used?t('已披挂','Equipped'):owned?t('已纳入','Owned'):t('试披中','Trying on'))+'  ·  '+skinName(i)+'  /  52'+t(' 张','')
 $('#applySet').textContent=used?t('正使用','In use'):owned?t('披挂整套','Equip set'):t('购入整套  ','Buy the set  ')+suites[i][2]+' EMB'
 $('#applySet').disabled=used
 pickCard(chosen)
}

// The atelier's fixed words, in the page's language (4.6 wrote them in Chinese; also after a language switch).
function bookText(){
 // Tolerant lookups: a missing element (or the QA scripts' small DOM) skips that word.
 const $=q=>{try{return document.querySelector(q)}catch{return null}},$$=q=>{try{return [...document.querySelectorAll(q)]}catch{return []}}
 const set=(q,z)=>{const e=$(q);if(e)e.textContent=z}
 collection.setAttribute('lang',htmlLang());collection.setAttribute('aria-label',t('卡面工坊','Card Atelier'))
 const mark=$('#collection .wordmark');if(mark?.lastChild)mark.lastChild.textContent=t('卡面工坊','Card Atelier')
 set('#playGame',(screen==='board'||screen==='night')?t('重返牌桌 →','Back to the table →'):t('重返主厅 →','Back to the hall →'))
 const foot=$$('#collection footer span')
 if(foot[0])foot[0].textContent=t('移动指针或滑动大图细察肌理　·　← → 切换牌面','Move the pointer or swipe the card to see its finish  ·  ← → to change cards')
 const note=$$('#order p');if(note[1])note[1].textContent=t('卡面以代币形式存进你的钱包，只改变卡牌外观，不影响规则。','The set is a token in your wallet. It changes how the cards look, never the rules.')
 set('#reject',t('罢手','Cancel'));set('#buy',t('以 EMB 购入','Buy with EMB'))
 if(editions[0])editions[0].textContent=t('素本','Plain');if(editions[1])editions[1].textContent=t('鎏箔','Foil')
 const corner=$('#corner');if(corner){corner.textContent=t('极限倾角','Extreme tilt');corner.title=t('依序鉴赏四处极限倾角','Show the four largest tilts in turn')}
 for(const [q,z] of [['#previous',t('上一张','Previous')],['#following',t('下一张','Next')],['#face',t('大图','Large view')],['#books',t('卡面系列','Card sets')],['#collection .suits',t('择取花色','Choose a suit')],['#collection .editions',t('肌理','Finish')]])$(q)?.setAttribute('aria-label',z)
 filters.forEach((b,i)=>{if(b.lastChild)b.lastChild.textContent=t(['日轮','新月','荆棘','圣骸'][i],['Sol','Luna','Spina','Ossa'][i])})
 if(deckLoaded&&!collection.hidden){finishTerms();browseSkin(preview)}
}
