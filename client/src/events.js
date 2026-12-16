let pickVariant=0,playVariant=0,lastPick=-Infinity,shortcutFocus='',keyboard=false,trial=[],pending='',viewOnly=false
function begin(m,load=gear){
 s=fresh(m,m=='tutorial'?[]:load,seed);setScene('board');dealIn(s.hand);persist();audio('deal')
}
function persist(){save('session',s&&['board','altar'].includes(s.phase)?s:null)}
function settleMove(){
 let a=motion.act;motion=null;hover='';cardFocus=-1;lifts={}
 const held=shownHand().filter(c=>!s.pick.includes(c));commit(s,a);dealIn(s.hand.filter(c=>!held.includes(c)),held);persist()
 if(s.phase=='board'){
 revealAt=now
 if(a=='play'&&s.last?.fx.length)flash(s.last.fx.map(([i,x])=>item(i)+' '+x).join('    /    ')+'    '+handScore(s.last),1450)
 return
 }
 if(s.phase=='altar'){setScene('altar');return}
 historyList.unshift(JSON.parse(JSON.stringify(s)));historyList.length=Math.min(20,historyList.length);save('history',historyList);record=page=0
 if(s.phase=='won'&&s.mode!='tutorial'){light=true;save('light',true)}
 setScene('end')
}
function tick(){
 if(!motion)return
 let u=now-motion.start,m=motion
 // Each scoring beat and the final impact are visual only.
 if(u>=m.impact&&!m.shown){m.shown=true;m.caption=m.result}
 if(u>=m.time)settleMove()
}
function perform(act){
 let v=score(s,s.pick,true),dark=s.pick.filter(c=>s.dark.includes(c))
 let result=act=='play'?type(v.t)+'   '+handScore(v):act=='discard'?t('已弃置','Discarded'):t('已焚尽','Removed')
 if(dark.length)result=dark.map(label).join(' · ')+'    /    '+result
 const play=act==='play',delay=low?0:play?56:45,travel=low?0:(play?316:375)+(dark.length?145:0)
 const countAt=travel+(s.pick.length-1)*delay+32,beat=108,heavy=play&&(v.t>=4||s.pts+v.pts>=goals[s.room]||s.burn>0)
 const impact=low?0:play?countAt+v.use.length*beat+164:countAt
 motion={act,start:now,countAt,beat,heavy,caption:t('定算中…','Resolving…'),result,score:v,delay,travel,impact,time:low?360:impact+(play?(heavy?820:655):45)}
 // One gesture per hand, irrespective of its score, number of cards or motion settings.
 if(play)audio('cast'+(playVariant++%3))
 else audio(act==='page'?'burn':'sweep')
 if(!native)$('#sr').textContent=motion.caption
}
function keyAction(k){
 if(pilgrim.owns(k)){pilgrim.act(k);return}
 if(motion){if(k=='fast')settleMove();return}
 if(dialog){
 if(dialog==='inspect'){
  if(k==='inspectPrev'||k==='inspectNext'){examine(loupe.i+(k==='inspectNext'?1:-1));return}
  if(k==='flip'||k==='turnSurface'){flipOver();return}
  if(k==='cancel'){loupe=null;pop('')}
  return
 }
 if(k=='cancel'){if(dialog=='replace')setScene(s.phase);pop('');return}
 if(k=='abandon'){let d=dialog;s=null;persist();pop('');if(d=='exit')setScene('hall');else keyAction(pending);return}
 if(k=='pause'){persist();setScene('hall');return}
 if(dialog==='settings'&&k.startsWith('lang-')){const l=k.slice(5);if(languages.some(([id])=>id===l)){lang=l;en=lang==='en';save('lang',lang);if(!native){document.documentElement.lang=htmlLang();bookText()}}return}
 if(dialog==='settings'&&k==='tuneAuto'){switchTune(0);return}
 if(dialog==='settings'&&(k==='tunePrev'||k==='tuneNext')){
  switchTune(k==='tuneNext'?1:-1)
  return
 }
 if(dialog==='settings'&&k==='musicToggle'){
  musicOn=!musicOn;save('musicOn',musicOn)
  if(musicOn)startMusic();else orchestra?.sleep()
  return
 }
 if(dialog==='settings'&&k.startsWith('fx-')&&fxModes.includes(k.slice(3))){
  fxMode=k.slice(3);save('fxMode',fxMode);stopEffects()
  return
 }
 if(k=='low'){low=!low;save('low',low);return}
 if(k=='payBurn'){pop('');if(spend(s,'burn')){persist();burnAt=now;audio('burn');flash(t('已添火　/　倍率 +','Stoked  /  mult +')+s.burn*3,920)}return}
 if(k=='pay'){spend(s,choice);persist();audio('lower');pop('');return}
 if(k=='usePage'){pop('');perform('page');return}
 if(k=='trade'||k=='sign'){trial=[];pop(k=='sign'?'confirmCell':'trade');return}
 if(k=='entryCase'){ckb=(ckb+1)%entryStates().length;return}
 if(k=='entryReset'){ckb=0;return}
 if(k.startsWith('test')){let c=testHand[+k.slice(4)];trial=trial.includes(c)?trial.filter(v=>v!=c):[...trial,c];return}
 if(k=='ckbStart'){begin('ckb');return}
 if(k=='claimPay'){payment=3;pop('');return}
 if(k!='sound')return
 }
 if(k==='musicBadge'){
  if(mute){mute=false;save('mute',false)}
  if(!musicOn){musicOn=true;save('musicOn',true)}
  startMusic();return
 }
 if(k=='sound'){mute=!mute;save('mute',mute);if(mute)stopSounds();else startMusic();return}
 if(k==='vlaunch'||k==='vcatalog'){night.enter(k==='vcatalog');return}
 if(screen==='night'&&!['lens','settings','collection','lang','sound'].includes(k)){night.act(k);return}
 if(k=='inspect'){
  let i=hover.startsWith('card')?Number(hover.slice(4)):shownHand().indexOf(s.pick.at(-1))
  examine(i<0?0:i);return
 }
 if(k=='lens'){cycleLens();return}
 if(k=='collection'){showBook();return}
 if(k=='settings'||k==='settingsMusic'){pop('settings');return}
 if(k=='lang'){pop('settings');return}
 if(k.startsWith('lang-')){const l=k.slice(5);if(languages.some(([id])=>id===l)){lang=l;en=lang==='en';save('lang',lang);if(!native){document.documentElement.lang=htmlLang();bookText()}}return}
 if(k=='rewind'){
 try{rewind=reconstruct(recent());cursor=0;setScene('replay')}catch{flash(t('残卷复算不符，无法重演','Local tape mismatch'))}return
 }
 if(k=='stepBack'||k=='stepNext'){cursor=(cursor+(k=='stepBack'?-1:1)+rewind.length)%rewind.length;audio('lower',.74);return}
 if(k=='backTape'){setScene('scroll');return}
 if(k=='seedNext'){seed=({109:647,647:1893,1893:3581})[seed]||109;return}
 if(k=='home'||k=='returnHall'){if(s&&['won','lost'].includes(s.phase))s=null;setScene('hall');return}
 // The classic modes play the deployed rules on the table; the chain screens are pilgrim.js.
 if(k==='quick'||k==='continue'||k==='practice'){night.enter(false,'classic');return}
 if(k=='tutorial'){night.tutorial();return}
 if(k=='ckb'){night.enter(false,'chain');return}
 if(k=='relics'||k=='duel'||k=='fiber'){pilgrim.open(k=='fiber'?'rewards':k);return}
 if(k=='fs'){pilgrim.sheetOpen('fs');return}
 if(k=='scroll'||k=='review'){night.archive('classic');return}
 if(k=='continue'){if(s.phase==='board')audio('deal');seed=s.seed;setScene(s.phase);dealIn(s.hand);return}
 if(k=='practice'||k=='relics'||k=='ckb'){seed=109;gear=[];mode=k=='ckb'?'ckb':'practice';setScene('gear');return}
 if(k=='duel'||k=='flag'){stage=k=='flag'?4:0;fair=false;duelCase=k=='flag'?(flag===4?4:2):0;setScene('duel');return}
 if(k=='fiber'||k=='settle'){chain=k=='fiber'?1:0;relic=payment=0;setScene(k);return}
 if(k=='memory'){let i=historyList.findIndex(v=>v.mode!='tutorial'&&v.phase=='won');if(i<0)return flash(t('近二十卷残卷中未见此局','No matching tape in recent history'));record=i;page=0;setScene('scroll');return}
 if(k=='scroll'||k=='review'){record=page=0;setScene('scroll');return}
 if(k=='album'){album=0;setScene(k);return}
 if(k=='albumPrev'||k=='albumNext'){album=(album+(k=='albumPrev'?2:1))%3;return}
 if(['exit','fs','deck','help','proofRun','query'].includes(k)){pop(k);return}
 if(k.startsWith('gear')){let i=+k.slice(4);gear=gear.includes(i)?gear.filter(v=>v!=i):[...gear,i];audio('lower');return}
 if(k.startsWith('proof')){source=+k.slice(5);pop('proof');return}
 if(k=='begin'){ckb=0;if(mode=='ckb')pop('entry');else begin('practice');return}
 if(k=='retry'||k=='reset'){seed=s.seed;if(s.mode=='ckb'){gear=s.gear.slice();mode='ckb';ckb=0;setScene('gear');pop('entry')}else begin(s.mode,s.gear);return}
 if(k.startsWith('choose')||k=='skip'){
 if(!altar(s,k=='skip'?6:3+Number(k.slice(6))))return flash(t('已立誓约，或誓位已满','Already bound or slots full'))
 audio('deal');setScene('board');dealIn(s.hand);persist();revealAt=now;return
 }
 if(k=='advance'){stage=(stage+1)%5;if(stage==4){if(!fair&&[2,4].includes(duelCase)){flag=duelCase;save('flag',flag)}}return}
 if(k=='scenario'){duelCase=(duelCase+1)%5;return}
 if(k=='fair'){fair=!fair;stage=duelCase=0;return}
 if(k.startsWith('tape')){source=+k.slice(4);pop('tape');return}
 if(k=='chainNext'){chain=(chain+1)%chainStates().length;relic=payment=0;return}
 if(k=='claim'){if(!relic){relic=1;audio('lower')}else{source=0;pop('proof')}return}
 if(k=='payNext'){payment=(payment+1)%payStates().length;return}
 if(k=='prevRecord'){record=(record+1)%historyList.length;page=0;return}
 if(k=='prevPage'||k=='nextPage'){let len=Math.ceil(recent().log.length/5);page=(page+(k=='prevPage'?-1:1)+len)%len;return}
 if(k=='challenge'){let r=recent();seed=r.seed;begin(r.mode=='tutorial'?'tutorial':'practice',r.gear);return}
 if(k=='export'){
 let r=recent(),a=document.createElement('a');a.href='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify({version:'AC-P0.2',offline:true,mode:r.mode,seed:r.seed,gear:r.gear,tape:r.log},null,2));a.download='Embers-local.json';a.click();return
 }
 if(screen!='board')return
 if(k==='byRank'||k==='bySuit'){changeSort(k==='byRank'?'rank':'suit');return}
 if(k.startsWith('info')){source=[...s.gear,...Array(s.prayer).fill(3),...(s.vow?[5]:[])][+k.slice(4)];pop('info');return}
 if(k.startsWith('card')){
 let c=shownHand()[+k.slice(4)];if(c==null)return
 toast='';if(s.pick.includes(c))s.pick=s.pick.filter(x=>x!=c)
 else if(s.pick.length<5){s.pick.push(c);lifts[c]={time:now}}
 else return flash(t('至多择取五张','Up to five cards'))
 // A burst of taps is one action to the ear. No queued or trailing clicks.
 const time=native?now:performance.now()
 if(time-lastPick>380)audio(s.pick.includes(c)?'lift'+(pickVariant++%2):'lower')
 lastPick=time
 persist();return
 }
 if(k=='clear'){s.pick=[];persist();return}
 if(k=='extra'||k=='stoke'){
 if(k=='extra'&&s.extra||k=='stoke'&&s.stoke>=2)return flash(t('本场次数已尽','Limit reached'))
 if(s.e<(k=='extra'?5:3))return flash(t('余火不足','Insufficient fire'))
 choice=k;pop('spend');return
 }
 if(k=='discard'&&!s.dis)return flash(t('已无弃牌之机','No discards left'))
 if(!s.pick.length)return flash(t('请先择牌','Select cards first'))
 if(k=='page'){
 if(s.pick.length>2||s.pick.some(c=>s.dark.includes(c)))return flash(t('择取一至两张明牌','Choose one or two visible cards'))
 pop('page');return
 }
 if(k=='burn'){
 if(s.burn==3)return flash(t('此手已三度添火','Stoke limit reached'))
 if(s.e<costs[s.burn])return flash(t('余火不足','Not enough fire'))
 pop(k);return
 }
 if(k=='play'||k=='discard')perform(k)
}
function press(k){
 if(!hits.some(h=>h.k==k))return
 keyAction(k)
 if(!native){
  orchestra.scene()
  if(!['sound','musicToggle','collection'].includes(k))startMusic()
 }
}
function hotkey(e){
 if(e.altKey||e.metaKey||e.ctrlKey)return
 let k=e.key.toLowerCase()
 if(k=='tab'){keyboard=true;return}
 if(e.repeat){e.preventDefault();return}
 // An open wallet or CKBFS sheet closes first.
 if(k=='escape'&&pilgrim.sheet){e.preventDefault();pilgrim.closeSheet();return}
 if(dialog){
 if(k=='escape'){e.preventDefault();press('cancel');return}
 if(dialog==='inspect'&&['f','arrowleft','arrowright'].includes(k)){e.preventDefault();keyAction(k==='f'?'flip':k==='arrowleft'?'inspectPrev':'inspectNext');return}
 if(k=='tab'||k=='enter'||k==' ')return
 e.preventDefault();return
 }
 if(screen==='night'){night.keys(e,k);return}
 if(k=='escape'){
 e.preventDefault()
 if(screen=='replay'){press('backTape');return}
 if(motion)press('fast')
 else if(screen=='board'&&s.pick.length){s.pick=[];persist()}
 else press(['board','altar'].includes(screen)?'exit':'home')
 return
 }
 if(screen=='replay'&&(k=='arrowleft'||k=='arrowright')){e.preventDefault();press(k=='arrowleft'?'stepBack':'stepNext');return}
 if(screen!='board')return
 let button=e.target?.dataset?.k
 if(k=='enter'&&keyboard&&button&&!button.startsWith('card')&&hover===button&&!motion)return
 let cmd=/^[1-8]$/.test(k)?'card'+(+k-1):({v:'lens',i:'inspect',r:'byRank',t:'bySuit',d:'discard',s:'burn',enter:motion?'fast':'play','?':'help'})[k]
 if(cmd){
 e.preventDefault();keyboard=true
 if(!motion&&cmd.startsWith('card')&&hits.some(h=>h.k===cmd))shortcutFocus=cmd
 press(cmd)
 }
}
function accessibleLabel(h){
 const k=h.k
 if(/^(gear|proof|choose)\d+$/.test(k)){
  const i=Number(k.at(-1))+(k.startsWith('choose')?3:0)
  return h.z+' · '+item(i)
 }
 if(k==='chainNext'||k==='payNext')return h.z+' · '+(k==='chainNext'?'CKB L1':'Fiber EMB')
 if(k==='tape0'||k==='tape1')return h.z+' · '+(k==='tape0'?t('甲','A'):t('乙','B'))
 return h.z
}
if(!native){
 document.documentElement.lang=htmlLang()
 let root=$('#hits'),stamp='',live='',lastHand='',longPress,held=false
 function sync(){
 const movable=screen==='board'&&!motion&&!dialog,draggable=movable||(screen==='night'&&night.canOrbit()&&!dialog)
 root.style.cursor=draggable?(orbitDrag?'grabbing':'grab'):'default'
 root.style.touchAction=draggable?'none':'auto'
 const hand=movable?shownHand():[]
 let z=en+'|'+screen+'|'+dialog+'|'+fxMode+'|'+hits.map(h=>h.k+(h.k.startsWith('card')?'':h.z)+(h.k==='deck'?'':h.x)).join('|')
 if(z!==stamp){
 let old=document.activeElement?.dataset?.k
 let had=root.getAttribute('role')=='dialog'
 if(dialog&&!had)focusBack=old
 stamp=z;lastHand='';root.replaceChildren()
 root.setAttribute('role',dialog?'dialog':'group');root.setAttribute('aria-label',dialog?spoken[0]||dialog:screen)
 for(let h of hits){
 let b=document.createElement('button');b.dataset.k=h.k;b.setAttribute('aria-label',accessibleLabel(h))
 if(/^(gear|choose)\d+$/.test(h.k)){
  const i=+h.k.at(-1)
  b.setAttribute('aria-description',desc(i+(h.k.startsWith('choose')?3:0)))
  if(h.k.startsWith('gear'))b.setAttribute('aria-pressed',String(gear.includes(i)))
 }
 if(h.k.startsWith('fx-'))b.setAttribute('aria-pressed',String(h.k.slice(3)===fxMode))

 Object.assign(b.style,{left:h.x/12.8+'%',top:h.y/7.2+'%',width:h.w/12.8+'%',height:h.h/7.2+'%'})
 b.onpointerenter=e=>{if(!keyboard&&e.pointerType!=='touch')hover=h.k}
 b.onpointerleave=()=>{if(!keyboard&&hover==h.k)hover='';clearTimeout(longPress)}
 if(h.k.startsWith('vhand')){
  b.setAttribute('aria-pressed',String(night.isSelected(+h.k.slice(5))))
  b.style.webkitTouchCallout='none'
  b.oncontextmenu=e=>{e.preventDefault();clearTimeout(longPress);night.examine(+h.k.slice(5));refresh()}
 }
 b.onpointerdown=e=>{if(h.k.startsWith('vhand')&&e.pointerType==='touch')longPress=setTimeout(()=>{held=true;night.examine(+h.k.slice(5));refresh()},460);keyboard=false;down=h.k;if(e.pointerType!=='touch')hover=h.k;held=false;if(h.k.startsWith('card')&&e.pointerType=='touch')longPress=setTimeout(()=>{held=true;cardFocus=+h.k.slice(4);examine(cardFocus);refresh()},460)}
 b.onfocus=()=>{if(keyboard)hover=h.k}
 b.onblur=()=>{if(hover==h.k)hover=''}
 b.onclick=()=>{if(held){held=false;hover='';return}
  const over=!keyboard&&(h.k.startsWith('card')||h.k.startsWith('vhand'))&&hover===h.k
  press(h.k);if(!keyboard&&!over)hover='';refresh()
 }
 if(h.k==='turnSurface')bindRotate(b)
 if(h.k.startsWith('card')){
  b.style.webkitTouchCallout='none'
  b.oncontextmenu=e=>{e.preventDefault();clearTimeout(longPress);if(!motion&&!dialog){examine(+h.k.slice(4));refresh()}}
 }
 root.append(b)
 }
 let focus=dialog&&!had?root.querySelector('[data-k="cancel"]'):root.querySelector('[data-k="'+(had&&!dialog?focusBack:old)+'"]')
 if(!shortcutFocus&&focus&&(keyboard||dialog))focus.focus({preventScroll:true})
 }
 // A pick or reorder changes the contents of the slots, never their pointer targets.
 const handState=movable?[hand,sortMode,s.dark,s.pick,s.burn,s.e,s.gear,s.lamp,s.vow,s.prayer].join('|'):''
 if(movable&&handState!==lastHand){
  lastHand=handState
  const set=(b,k,v)=>{if(b.getAttribute(k)!==v)b.setAttribute(k,v)}
  for(let i=0;i<hits.length;i++){
   const h=hits[i],b=root.children[i]
   if(h.k.startsWith('card')){
    const c=hand[+h.k.slice(4)]
    set(b,'aria-pressed',String(s.pick.includes(c)))
    set(b,'aria-label',h.z)
    set(b,'aria-description',cardInfo(c).slice(1).join(' · '))
   }
   if(h.k==='byRank'||h.k==='bySuit')set(b,'aria-pressed',String(sortMode===(h.k==='byRank'?'rank':'suit')))
  }
 }
 // Keep keyboard focus and pointer capture while the projected deck moves.
 const pile=hits.find(h=>h.k==='deck')
 if(pile){
  const b=root.querySelector('[data-k="deck"]')
  Object.assign(b.style,{left:pile.x/12.8+'%',top:pile.y/7.2+'%',width:pile.w/12.8+'%',height:pile.h/7.2+'%'})
 }
 if(shortcutFocus){
 const card=root.querySelector('[data-k="'+shortcutFocus+'"]')
 if(card){card.focus({preventScroll:true});aimX=aimY=0;hover=shortcutFocus}
 shortcutFocus=''
 }
 let v=screen=='board'?modeText(s.mode)+' '+boss(s.room)+' '+s.pts+'/'+goals[s.room]+' '+s.e+' E '+handScore(score(s,s.pick)):screen
 if(screen==='board'){
 v+=' · '+s.hands+t(' 次出牌',' hands')+' · '+s.dis+t(' 次弃牌',' discards')
 if(motion)v+=' · '+motion.caption
 }else if(screen!=='replay')v=spoken.join(' · ')
 if(now<until&&screen==='board')v+=' · '+toast
 if(screen=='replay'){let f=rewind[cursor];v=[cursor+1,rewind.length,...describe(f.action),f.e+' E',f.total].join(' ')}
 if(dialog)v=spoken.join(' · ')
 if(live!=v){$('#sr').textContent=v;live=v}
 }
 function refresh(){draw(performance.now());orchestra.scene();sync()}
 root.onpointerdown=e=>{
  if(e.target!==root||e.button!==0||!collection.hidden)return
  if(startOrbit(e.clientX,e.clientY,e.pointerId)){
   hover='';keyboard=false
   root.setPointerCapture(e.pointerId)
  }
 }
 root.onlostpointercapture=e=>endOrbit(e.pointerId)
 window.onpointermove=e=>{
 if(orbitDrag?.id===e.pointerId&&orbitDrag){
  const r=root.getBoundingClientRect(),{x,y}=orbitDrag
  shiftOrbit(x+(e.clientX-x)*1280/r.width,y+(e.clientY-y)*720/r.height,e.pointerId)
  return
 }
 if(e.pointerType=='mouse'){keyboard=false;hover=e.target.dataset?.k||''
 if(hover.startsWith('card')||hover.startsWith('vhand')||hover.startsWith('vslot')||hover.startsWith('vlot')||hover.startsWith('vtile')||hover.startsWith('vitem')||hover.startsWith('vgear')||hover.startsWith('vpick')||hover.startsWith('vbook')){
 let r=e.target.getBoundingClientRect();aimX=2*(e.clientX-r.left)/r.width-1;aimY=2*(e.clientY-r.top)/r.height-1
 }}}
 window.onpointerup=window.onpointercancel=e=>{endOrbit(e.pointerId);down='';clearTimeout(longPress);cardFocus=-1}
 window.onkeydown=e=>{
 if(!collection.hidden){bookKeys(e);return}
 if(dialog&&e.key=='Tab'&&root.children.length){
 let all=[...root.children],i=all.indexOf(document.activeElement);e.preventDefault();keyboard=true;all[(i+(e.shiftKey?-1:1)+all.length)%all.length].focus();return
 }
 hotkey(e);if(e.defaultPrevented)refresh()
 }
 g=$('canvas').getContext('2d',{alpha:false})
 // The hosted page (src/intro.js) has already started the music and the hall's artwork.
 if(!HOSTED){document.addEventListener('visibilitychange',()=>{if(document.hidden)stopSounds();else startMusic()});orchestra.enable()}
 let arrived=0
 // Offline every picture is inline and is decoded before the curtain lifts; hosted, only the hall's, and the rest on
 // demand (src/assets.js).
 const pictures=HOSTED?assets.boot:assets.images()
 const progress=$('#loadingFill')
 Promise.all(pictures.map(k=>assets.image(k).then(im=>{
  if(!im)throw Error('Artwork '+k)
  if(!HOSTED)progress.style.width=(100*++arrived/pictures.length)+'%'
 }))).then(()=>{
 if(HOSTED)(window.requestIdleCallback||setTimeout)(()=>{soundsAhead();setTimeout(assets.settle,900)});else assets.settle()
 // A wallet connected before is restored as the earlier page did: the chain code loads once the hall is up.
 if(HOSTED&&localStorage.getItem('ccc-connection-info'))setTimeout(()=>pilgrim.load().catch(()=>{}),1500)
 setupBook();orchestra.scene();since=performance.now();document.querySelector('#boot').remove();let last=-100
 function loop(time){if(!collection.hidden)deckLoop(time);else if(time-last>=(low&&!motion?100:(screen==='board'||screen==='night')?14:30)){refresh();last=time}requestAnimationFrame(loop)}
 requestAnimationFrame(loop)
 }).catch(e=>{$('#boot').textContent='暂时无法载入牌桌，请刷新重试';console.error(e)})
}
