const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)]
// The card atelier's overlay; the music and the effects ask whether it is open from the first frame.
const collection=typeof document=='undefined'?null:$('#collection')
function read(k,d){try{return JSON.parse(localStorage.getItem('embers.offline.'+k))??d}catch{return d}}
function save(k,v){try{localStorage.setItem('embers.offline.'+k,JSON.stringify(v))}catch{}}
// Three languages: Chinese and English as the code writes them (a pack may override any: STRINGS), Japanese from the
// pack's dictionary (JA, packs/<name>/client/strings.json) keyed by the English. `en` stays the English switch the
// drawing code reads; Japanese lays out like Chinese.
let lang=read('lang',null)??(read('en',false)?'en':'zh'),en=lang==='en',mute=read('mute',false),low=read('low',matchMedia('(prefers-reduced-motion:reduce)').matches),s=read('session',null),historyList=read('history',[]),light=read('light',false),flag=read('flag',false)
let screen='hall',dialog='',gear=[],mode='practice',frozen=false,fast=false,notice,detail=-1,stage=0,duelCase=0,fair=false,record=0,chain=0,relic=0,payment=0,album=0,ckb=0,prev='',ac,seed=109
// Japanese is keyed by the English; "English@Chinese" gives one context its own Japanese.
const tr=(z,c)=>lang==='ja'&&typeof z==='string'?(JA[z+'@'+c]??JA[z]??z):z
// A pack's own Chinese or English for a text of the code, keyed like the Japanese (most packs have none).
const ownZh=Object.keys(STRINGS.zh).length>0,ownEn=Object.keys(STRINGS.en).length>0
const own=(d,z,e,fallback)=>typeof e==='string'?d[e+'@'+z]??d[e]??fallback:fallback
const t0=(a,b)=>lang==='ja'?(Array.isArray(b)?b.map((x,i)=>tr(x,a[i])):tr(b,a)):en?(ownEn?(Array.isArray(b)?b.map((x,i)=>own(STRINGS.en,a[i],x,x)):own(STRINGS.en,a,b,b)):b):(ownZh?(Array.isArray(a)?a.map((x,i)=>own(STRINGS.zh,x,b[i],x)):own(STRINGS.zh,a,b,a)):a)
// A pack's terms: words it replaces in every text the page shows, per language (strings.json "terms"), cached.
const terms=STRINGS.terms||{},termCache=new Map()
const term=x=>{const list=terms[lang];if(!list||typeof x!=='string')return x;const k=lang+'\u0000'+x;let v=termCache.get(k);if(v===undefined){v=list.reduce((y,[a,b])=>y.split(a).join(b),x);termCache.set(k,v)}return v}
const t=Object.keys(terms).length?(a,b)=>{const r=t0(a,b);return Array.isArray(r)?r.map(term):term(r)}:t0
// Languages are chosen in Options (the top bar's language button opens it), each named in itself.
const languages=[['zh','中文'],['en','English'],['ja','日本語']],langLabel=()=>Object.fromEntries(languages)[lang],htmlLang=()=>({zh:'zh-CN',en:'en',ja:'ja'})[lang]
// A 52-card title: Chinese and Japanese from the pack's cards; in English the card is named by suit and rank.
const cardTitle=c=>lang==='zh'?CATALOG[c].title:lang==='ja'?(CATALOG[c].ja||''):''
const items=['lamp','mirror','crown','vespers','page','vow'],item=i=>t(['初晨灯盏','双生镜','荆棘冠','暮祷','焚页','蒙眼礼','离开祭坛'][i],['Dawn Lamp','Twin Mirror','Thorn Crown','Vespers','Burn a Page','Blind Vow','Pass'][i])
const desc=i=>t(['每手计分日轮至少两张，灯盏叠一层。本场每层 +1 倍率，至多三层。','首张计分牌的面值再计一次。每手一次，依择牌顺序而定。','本手已然添火，且出牌时余火 ≤ 3 E，倍率再乘 1.5。','本局每打出恰好五张，倍率 +2。占去一格祝福位。','一次性神迹。将一至两张明牌焚出本局，此后不再抽到，当下亦不补牌。','普通同花光值翻倍（同花顺除外）。每次发牌与补牌时，遮蔽最右新牌。'][i],['Score two Suns to gain a stack. +1 mult per stack this room, up to three.','Count the first scoring value twice, once per hand, in pick order.','After stoking, multiply mult by 1.5 if you play with 3 E or less.','Play exactly five cards for +2 mult this run. Uses a blessing slot.','Once, remove 1–2 visible cards for this run. No immediate draw.','Double flushes, except straight flushes. Hide the last card of each deal and draw.'][i])
const type=i=>t(['高牌','对子','两对','三条','顺子','同花','葫芦','四条','同花顺'][i],['High card','Pair','Two pair','Three of a kind','Straight','Flush','Full house','Four of a kind','Straight flush'][i])
const boss=i=>t(['守门人','失声修士','无眼圣女'][i],['The Gatekeeper','The Mute Monk','The Eyeless Saint'][i])
const label=c=>t(['日轮','新月','荆棘','圣骸'][U(c)],['Sol','Luna','Spina','Ossa'][U(c)])+' '+rank(c)
const native=typeof document=='undefined',bone='#fff0ce',gold='#eed093',pale='#d5cabb',ice='#bfdbe4',red='#ff9275'
let g,now=0,since=0,hover='',down='',toast='',until=0,hits=[],motion=null,lifts={},cardFocus=-1,mem={},revealAt=-2000,lastCue=0,loading=false,secret=false,modalAt=0,focusBack='',intro=0
const recent=()=>historyList[record],sim=()=>t('模拟','SIM'),modeText=m=>m=='tutorial'?t('入夜指引','Tutorial'):m=='ckb'?'CKB · '+sim():t('无钱包练习','Practice')
const rune=()=>Math.sin(now/600),aura=(x,y,r,c)=>{let p=g.createRadialGradient(x,y,1,x,y,r);p.addColorStop(0,c);p.addColorStop(1,'transparent');rect(x-r,y-r,2*r,2*r,p)}
function rect(x,y,w,h,c){g.fillStyle=c;g.fillRect(x,y,w,h)}
function fade(x,y,w,h,colors,v=false){
 let p=g.createLinearGradient(x,y,x+(v?0:w),y+(v?h:0));colors.forEach((c,i)=>p.addColorStop(i/(colors.length-1),c));rect(x,y,w,h,p)
}
let spoken=[]
function txt(z,x,y,size=20,c=bone,max=1200,align='center',heavy=false){
 if(!native&&(dialog||screen!=='board')&&z!=null&&String(z).trim())spoken.push(String(z))
 g.save();g.fillStyle=c;g.textBaseline='middle';g.textAlign=align;g.font=(heavy?'bold ':'')+size+'px Georgia, "Songti SC", "Noto Serif CJK SC", "SimSun", serif'
 g.shadowColor='#010208cf';g.shadowBlur=size>29?5:2.5;g.shadowOffsetY=size>24?2:1.2;g.fillText(String(z),x,y,max);g.restore()
}
function art(n,x,y,w,h=w,a=1,bright=false){
 let im=I[n];if(!im)return;g.save();g.globalAlpha*=a;g.imageSmoothingEnabled=true;g.imageSmoothingQuality='medium'
 if(bright){g.shadowColor='#ffa443';g.shadowBlur=19}
 g.drawImage(im,x-w/2,y-h/2,w,h);g.restore()
}
function poly(p,c,stroke){
 g.beginPath();for(let i=0;i<p.length;i+=2)i?g.lineTo(p[i],p[i+1]):g.moveTo(p[i],p[i+1]);g.closePath();g.fillStyle=c;g.fill()
 if(stroke){g.strokeStyle=stroke;g.lineWidth=1.25;g.stroke()}
}
function gem(x,y,r=6,c=gold){poly([x,y-r*1.35,x+r*.76,y,x,y+r*1.35,x-r*.76,y],c);poly([x,y-r,x,y+r,x-r*.5,y],'#4c281caa')}
function rule(...args){enamel.engraving(...args)}
function hit(k,z,x,y,w,h){if(['burn','play','discard','reset','page','clear','help','fast'].includes(k))h=Math.max(h,82);hits.push({k,z,x:x-w/2,y:y-h/2,w,h})}
function btn(...args){enamel.button(...args)}
const link=(k,z,x,y,w=128,h=56,size=18)=>btn(k,z,x,y,w,'link',h,size)
function bar(title,back='home'){
 fade(0,0,1280,85,['#040510e9','#07081185','transparent'],true)
 if(back)link(back,'‹  '+(back==='exit'?t('歇息','Pause'):back=='backTape'?t('残卷','Tape'):t('主厅','Hall')),74,36,125,68,20)
 if(title)txt(title,150,36,18,gold,screen==='board'?181:670,'left')
 if(screen==='board'){
  link('lens',t('视角','View')+' · '+(freeLens?t('自由','Free'):t(['斜俯','侧席','俯视'][tableAngle],['High','Side','Top'][tableAngle])),420,34,151,60,17)
  link('inspect',t('鉴牌  ◇','Inspect'),804,34,105,60,18)
 }
 if(screen==='board')link('collection',t('卡面工坊','Atelier'),935,36,139,60,19)
 link('lang',langLabel(),1064,36,72,69)
 link('sound',mute?t('静默','Muted'):t('回响','Sound'),1142,36,78,69)
 link('settings',t('设置','Options'),1225,36,84,69)
}
function setScene(a){screen=a;since=now;dialog='';toast='';hover='';cardFocus=-1;down='';intro=now}
function pop(a){dialog=a;hover='';toast='';modalAt=now}
function flash(z,ms=1900){toast=z;until=now+ms}

const fxBank=new Map(),voices=new Set()
const fxModes=['soft','play','off']
let fxMode=read('fxMode','soft'),musicOn=read('musicOn',true)
if(!fxModes.includes(fxMode))fxMode='soft'
function audio(n,rate=1){
 if(mute||fxMode==='off'||(fxMode==='play'&&!n.startsWith('cast')))return
 if(native){captureAudio(n,rate,now);return}
 if(document.hidden||!collection.hidden)return
 try{
  if(!ac){
   ac=new (window.AudioContext||window.webkitAudioContext)()
   const gain=ac.createGain();gain.gain.value=.49;gain.connect(ac.destination);ac.effects=gain
  }
  if(ac.state==='suspended')ac.resume().catch(()=>{})
  if(!fxBank.has(n)){
   // The web build fetches an effect the first time it is wanted (and ahead of time, see soundsAhead).
   if(!A[n].startsWith('data:')){effect(n);return}
   fxBank.set(n,pcmBuffer(atob(A[n].split(',')[1])))
  }
  let b=ac.createBufferSource();b.buffer=fxBank.get(n);b.playbackRate.value=rate
  b.connect(ac.effects);voices.add(b);b.onended=()=>voices.delete(b);b.start()
 }catch{
  let b=new Audio(A[n]);b.volume=.49;b.preservesPitch=false;b.playbackRate=rate;voices.add(b)
  b.onended=()=>voices.delete(b);b.play().catch(()=>voices.delete(b))
 }
}
// The generated effects are 24kHz signed mono PCM with a 44-byte WAV header.
function pcmBuffer(bytes){
 const buf=ac.createBuffer(1,(bytes.length-44)/2,24000),pcm=buf.getChannelData(0)
 for(let i=0,j=44;i<pcm.length;i++,j+=2)pcm[i]=((bytes.charCodeAt(j)|(bytes.charCodeAt(j+1)<<8))<<16)/2147483648
 return buf
}
const fxFetch=new Map()
function effect(n){
 if(fxFetch.has(n)||!A[n])return fxFetch.get(n)
 const job=fetch(A[n]).then(r=>r.ok?r.arrayBuffer():Promise.reject(Error(n))).then(b=>{
  let s='';const u=new Uint8Array(b);for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192))
  if(!ac){ac=new (window.AudioContext||window.webkitAudioContext)();const gain=ac.createGain();gain.gain.value=.49;gain.connect(ac.destination);ac.effects=gain}
  fxBank.set(n,pcmBuffer(s))
 }).catch(()=>fxFetch.delete(n))
 fxFetch.set(n,job);return job
}
// After the hall is up: the effects are small, and a first click should not be silent.
function soundsAhead(){for(const k of Object.keys(A))if(/\.wav(\?|$)/.test(A[k]))effect(k)}
function stopEffects(){
 for(let voice of voices)voice.stop?voice.stop():voice.pause()
 voices.clear()
}
function stopSounds(){
 orchestra?.sleep(document.hidden)
 stopEffects()
}
function glass(){
 let pct=light?1:0
 if(!pct){
 g.save();g.beginPath();g.moveTo(970,110);g.lineTo(1051,210);g.lineTo(1027,216);g.lineTo(1056,282);g.arc(970,110,193,1.11,5.23);g.lineTo(999,48);g.lineTo(989,40);g.closePath();g.clip()
 aura(970,110,280,'#080d32bf');g.restore()
 }else{g.save();g.globalCompositeOperation='screen';aura(969,118,230,'#ff9e463e');g.restore()}
}
function handScore(v){return !v?'—':v.hidden?'? × ?':v.base+' × '+v.m+(v.factor==2?' × 2':'')+' = '+v.pts}
function classicCard(c,x,y,w,hide=false,sel=false,hot=false,angle=0){
 let h=w*1.5
 g.save();g.translate(x,y);g.rotate(angle)
 if(sel||hot){g.shadowColor=sel?'#ffa222':'#ffe8af';g.shadowBlur=sel?21:10;rect(-w/2-2,-h/2-2,w+4,h+4,sel?'#ffdf80':'#fffada');g.shadowBlur=0}
 else{g.shadowColor='#000';g.shadowBlur=12;g.shadowOffsetY=6}
 art(hide?'back':suit[U(c)],0,0,w,h)
 if(!hide)for(let i=0;i<2;i++){
 g.rotate(i*Math.PI);g.font='bold '+(rank(c)=='10'?w*.216:w*.252)+'px Georgia,serif';g.fillStyle=['#683107','#133d74','#8b0e1d','#105539'][U(c)];g.textAlign='center';g.textBaseline='middle';g.shadowColor='#fff1cc';g.shadowBlur=3;g.shadowOffsetY=0
 g.fillText(rank(c),-w*.26,-h*.361)
 }
 g.restore()
}
function panel(x,y,w,h){
 fade(x-w/2,y,w,h,['transparent','#060815de','#050817f7','#060815de','transparent']);rule(x,y,w);rule(x,y+h,w,false)
}
