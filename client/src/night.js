// The current game and the classic practice session never share a hand or a save slot.
const night=(()=>{
 const F=folios,VM=ledgerVM,clrs=['#ead6a3','#a4cbff','#efb969','#ff8c76','#80e9c1','#d2a4ff','#c1b8df']
 const inks=['#edbf75','#ffbba6','#8fdcfc','#d7b49b','#e2eafa'],edColors=['#ecc581','#ffd258','#80e6ff','#fa9bdb','#f0efff'],sealColors=['#a4a8bc','#ff7055','#f7ad5c','#7feaff','#f0d49a']
 // One table, five modes: the Long Night (rules v4), and on the deployed rules (v0.3) classic practice, a run on
 // CKB, a duel and the tutorial. Each mode keeps its own save; the codex marks are the Long Night's.
 const key='nocturne4.1', notesKey=key+'.marks'
 let mode='night',chainCtx=null,chainOk=false
 const slotOf=m=>m==='night'?key+'.save':m==='tutorial'?'':m+'3.save'
 const archiveOf=m=>m==='night'?key+'.archive':m+'3.archive'
 const deployed=()=>mode!=='night'
 let saved=read(slotOf(mode),null),marks=read(notesKey,{pages:{},dates:{},wins:[],best:0,furthest:0})
 let view='start',sheet='',sourceView='',idx=0,division=0,picker=0,deck=0,rate=0,load=[0,1,2],arcSlot=0,edition=0,origin='free'
 let tape=[],r,src=[],picked=[],probe=null,fx=null,fxLast=null,offset=0,sinceDeal=-5000,dawn=-5000
 let peek=null,frames=null,cursor=0,ask=null,today='',memo=[],turnAt=-10000,turnMap=new Map(),lastPoint=0
 const deckThumbs=new Map(),artCache=new Map(),badgeCache=new Map(),liveFaces=new Map()
 const nightOf=x=>1+Math.floor(x.fight/3),warden=x=>58+Math.floor(x.fight/3)%3
 const collector=x=>x.fight%3===2?warden(x):56+x.fight%3
 const face=c=>c[1]*13+c[2]-2,byID=(id,x=r)=>x.cards.find(c=>c[0]===id)
 const clan=p=>F.covenant[p]||0,actsAs=(i,x=r)=>x.pages[i]===21?(x.pages[i+1]===21?-1:(x.pages[i+1]??-1)):x.pages[i]
 const suitName=i=>t(['日轮','新月','荆棘','圣骸'][i],['Sol','Luna','Spina','Ossa'][i])
 const grouped=(x=r)=>x.pages.map((_,i)=>clan(actsAs(i,x)))
 function list(x=r){
   const a=x.hand.map(id=>byID(id,x)).filter(Boolean)
   return sortMode==='deal'?a:a.sort((a,b)=>sortMode==='rank'?b[2]-a[2]||a[1]-b[1]:a[1]-b[1]||b[2]-a[2])
 }
 const bits=()=>r.hand.reduce((b,id,i)=>b|(picked.includes(id)?1<<i:0),0)
 const risk=(x=r)=>Math.max(0,Math.ceil((x.due-x.paid)*30/x.due))*(x.stood?2:1)
 const scoreText=p=>fmt(p.chips)+' × '+(+((p.mult/100).toFixed(2)))+(Math.floor(p.chips*p.mult/100)===p.value?'   →   ':t('   咒蚀后  ','   Cursed  '))+fmt(p.value)
 const fmt=x=>Number(x).toLocaleString('en-US')
 const readable=(x=r)=>lang==='ja'?'第 '+nightOf(x)+' 夜  ·  第 '+(x.fight%3+1)+' 戦':t('第 '+nightOf(x)+' 夜  ·  第 '+(x.fight%3+1)+' 场','Night '+nightOf(x)+'   /   Fight '+(x.fight%3+1))
 function warn(c,x=r){
  if(c[0]===x.polluted)return t('失光','Tainted')
  if(x.fight%3===2&&warden(x)===58&&c[1]===3)return t('守窗人封印','Veiled')
  if(x.fight%3===2&&x.rival.some(p=>p===9&&c[1]===0||p===10&&c[1]===2||p===11&&[12,13].includes(c[2])||p===16&&c[1]===1||p===17&&c[3]||p===19&&c[1]===3||p===24&&!(c[1]&1)||p===33&&c[2]===13))return t('咒蚀','Muted')
  return ''
 }
 function rival(x=r){
   let val=-1,target=-1
   x.offers.forEach((o,i)=>{if(o&&o[0]<41&&o[2]>val){val=o[2];target=i}})
   return target
 }
 function snap(){
  if(frames)return
  const row={code:VM.pack(tape),hash:r.hash,day:today,stats:[r.fight,r.rate,r.deck,r.phase,r.best,r.total],chain:chainCtx}
  if(mode==='tutorial')return
  if(r.status){
   const history=read(archiveOf(mode),[])
   save(archiveOf(mode),[row,...history.filter(x=>x.hash!==r.hash)].slice(0,8));saved=null
   if(r.status===1){light=true;save('light',true)}
   if(r.status===1&&mode==='night'&&!marks.wins.includes(r.deck))marks.wins.push(r.deck)
  }else saved=row
  save(slotOf(mode),saved)
  if(mode!=='night')return
  for(let [j,k] of [...r.pages,...r.arc.map(a=>41+a)].entries()){
   let note=marks.pages[k]??=[-1,-1]
   note[0]=Math.max(note[0],r.slots[j]?.[0]??0)
   if(r.status===1)note[1]=Math.max(note[1],r.rate)
  }
  marks.best=Math.max(marks.best,r.best)
  marks.furthest=Math.max(marks.furthest,r.passed)
  if(today)marks.dates[today]=Math.max(marks.dates[today]||0,r.total)
  save(notesKey,marks)
 }
 function enter(book=false,m='night'){
  VM.ready().catch(()=>{})
  mode=m;F.rules=deployed()?3:4;saved=mode==='tutorial'?null:read(slotOf(mode),null);chainCtx=saved?.chain||null
  if(mode==='chain')pilgrim.load().catch(()=>{})
  if(deployed())load=load.filter(i=>i<6)
  frames=null;fx=fxLast=null;sheet='';picked=[];r=null;hover='';origin='free'
  view=book?'book':'start';division=0;sourceView=book?'hall':'start'
  setScene('night');poses.clear();intro=now
 }
 function open(a,day='',expected=null){
  if(!VM.loaded){VM.ready().then(()=>open(a,day,expected),()=>flash(t('引擎载入失败，请刷新重试。','The engine did not load. Please reload.'),3800));return}
  F.rules=a[1]&128?3:4
  try{
   VM.index(a)
   const st=VM.resolve(a)
   if(st.error||expected&&expected!==st.hash)throw Error()
   r=st;tape=a;today=day;view='desk';sheet='';hover='';picked=[];fx=fxLast=probe=null
   poses.clear();dawn=sinceDeal=now;src=r.hand.slice();turnMap.clear();snap()
   audio('deal')
  }catch{flash(t('开局复算失败，原存档已保留。请用支持 WebAssembly 的浏览器打开。','Replay failed. Save retained. Use a WebAssembly browser.'),3800)}
 }
 function start(which){
  if(saved){ask={start:which};sheet='confirm';return}
  launch(which)
 }
 function launch(which){
  if(mode==='chain'){
   // The wallet signs the run cell; its block, once settled, gives the seed (RULES §12).
   pilgrim.openRun(load).then(src=>src&&chainRun(src,'chain'),e=>flash(String(e?.message||e).slice(0,120),3800))
   return
  }
  chainCtx=null
  if(mode==='classic'){open(VM.opening(load,0,128,VM.unique()));return}
  // The tutorial opens with its guide, once the engine is in (opening a run closes any sheet).
  if(mode==='tutorial'){VM.ready().then(()=>{open(VM.opening([0],0,128,VM.daily('tutorial')));sheet='help'});return}
  const daily=which==='day',date=daily?VM.day():''
  const data=daily?VM.opening([0,1,2],0,0,VM.daily(date)):VM.opening(load,deck,rate,VM.unique())
  open(data,date)
 }
 // A run the chain code has started (on CKB, or a duel's match): the table plays the same seed and Ledger cards.
 function chainRun(src,kind){
  VM.ready().then(()=>{
   mode=kind;F.rules=3;view='desk';sheet=''
   chainCtx={openTx:src.openTx,commission:src.commission,duel:src.duel}
   const seed=pilgrim.hex(VM.chainSeed(pilgrim.hex(src.blockHash),pilgrim.hex(src.outPoint)))
   setScene('night')
   open(VM.opening(src.loadout,0,128,seed))
  })
 }
 function recover(){
  // On chain the chain code keeps its own copy of the run: it is rebuilt from its save too.
  if((mode==='chain'||mode==='duel')&&pilgrim.api)pilgrim.api.continueRun()
  try{open(VM.unpack(saved.code),saved.day,saved.hash)}catch{flash(t('残卷字迹不可辨','Unreadable tape'))}
 }
 function preview(){probe=picked.length?VM.resolve(tape,bits()):null}
 function issue(bytes){
  if(frames||fx)return
  let next
  try{next=VM.resolve(tape.concat(bytes))}catch{return flash(t('此步无法复算，仍守住上一步。','Cannot compute. Prior state kept.'))}
  if(next.error){
   const err={BadSelection:t('审视择牌张数与守窗人的戒律','Check card count and Warden rule'),BadParam:t('眼下无可用之目标','No valid target'),CannotAfford:t('余火不济，烬痕将破上限','Too little fire. Mark limit exceeded'),LimitReached:t('次数已尽，或已无空位','Limit reached or no room'),WrongPhase:t('此刻尚不能行此一步','Unavailable right now')}
   flash(err[next.error]||t('此刻不可施用','Unavailable'));return
  }
  const was=r,op=bytes[0],ids=r.hand.filter(id=>picked.includes(id))
  const moving=[1,2].includes(op)||(op===6&&was.arc[bytes[1]]===2)
  const result=next.events.find(a=>a[0]===6)
  const beat=next.events.filter(a=>[4,5].includes(a[0]))
  const time=low?0:moving?(result?Math.min(2140,964+beat.length*74):420):0
  tape=tape.concat(bytes);r=next;snap()
  if(mode==='chain'||mode==='duel')pilgrim.mirror(bytes)
  fxLast={op,start:now+time,events:next.events,old:was,ids}
  if(time){
   const from=new Map()
   for(const id of ids){
    const pose=poses.get('v'+id)
    if(pose)from.set(id,{...pose})
   }
   fx={...fxLast,start:now,duration:time,beat,result,score:probe,hand:list(was),from}
  }
  if(moving||op===21||op===22||op===6){picked=[];probe=null}
  else if(next.phase===0&&picked.length)preview()
  hover='';toast='';sheet='';down='';turnMap.clear()
  if(op===21||was.phase!==r.phase||was.pending!==r.pending||op===18)dawn=now+time
  src=next.events.filter(e=>e[0]===2).flatMap(e=>e.slice(1));sinceDeal=now+time
  // The run's moments in light (src/vfx.js).
  if(was.phase===0&&r.phase===1&&!r.status){
   const gained=(next.events.find(e=>e[0]===8)||[])[2]||0,night=Math.floor(was.fight/3)+1,boss=was.fight%3===2
   const sub=t('第 ','Fight ')+(was.fight+1)+t(' 场','')+(gained?t('   ·   余火 +','   ·   Fire +')+gained+' E':'')
   vfx.cleared({title:boss?t('第 ','Night ')+night+t(' 夜已渡',' survived'):t('渡  过','Cleared'),sub,fire:gained,delay:time})
  }
  if(op===16&&was.offers[bytes[1]]){
   const id=was.offers[bytes[1]][0],slot=r.pages.findIndex((p,i)=>p===id&&was.pages[i]!==id)
   let img=null;try{img=foil(id,was.offers[bytes[1]][1])}catch{}
   vfx.bought({img,from:[222+bytes[1]*209,422],to:[slot>=0?slotPos(slot,r):640,144],price:was.offers[bytes[1]][2]})
  }
  if(op===17&&was.pages[bytes[1]]!=null)vfx.sold({from:[slotPos(bytes[1],was),144],fire:Math.max(0,r.cash-was.cash)})
  if(op===18)vfx.swept(422)
  if(op===1)audio('cast'+(playVariant++%3))
  else if(op===2)audio('sweep')
  else if(op===21)audio('deal')
  else if(op===3||op===6&&moving)audio('burn')
  else audio([18,16,22,19].includes(op)?'swish':'lower',.9)
  if(op===19){idx=bytes[2];sheet='slot'}
  if(op===21)poses.clear()
  if(!native)$('#sr').textContent=readable()+' · '+r.paid+' / '+r.due
 }
 function spend(bytes,cost){
  if(cost>r.cash+r.limit-r.debt&&cost>r.cash)return flash(t('烬痕将突破上限','Too many Cinder Marks'))
  if(cost>r.cash){ask={bytes,cost};sheet='confirm';return}
  issue(bytes)
 }
 function focus(id){
  if(!id)return
  const i=picked.indexOf(id[0])
  if(i>=0)picked.splice(i,1)
  else if(picked.length>=5)return flash(t('至多择取五张','Choose up to five'))
  else {picked.push(id[0]);lifts['v'+id[0]]={time:now}}
  const time=native?now:performance.now()
  if(time-lastPick>380)audio(i>=0?'lower':'lift'+(pickVariant++%2))
  lastPick=time;toast='';preview()
 }
 function examine(which){
  // Previous / next inside the open view switches cards there: the open dialog is this one, so it is no reason to refuse,
  // and the view is not opened again.
  const switching=dialog==='inspect'&&!!loupe
  if((dialog&&!switching)||sheet||!r||fx||view!=='desk'||r.phase!==0||r.pending||!r.hand.length)return
  const a=list(),i=(which+a.length)%a.length,c=a[i],id=face(c)
  const paint=portrait(id,464,wardrobe)
  loupe={i,c:id,blind:false,yaw:-.28,tip:.115,from:-.28,target:-.28,opened:now,turned:-10000,manual:false,drag:null,
   total:a.length,note:[F.seal(c[3]),F.effect(c[3]),warn(c)].filter(Boolean).join(' · '),paint:(...args)=>decorate(paint(...args),c,warn(c),true)}
  if(!switching)pop('inspect')
  audio('swish')
 }
 function pageArt(id,x,y,w,h=w,parallax=0,tilt=0){
  const im=I['folios'+(id>>4)]
  if(!im)return
  const tw=im.width/4,th=im.height/4
  const span=Math.min((tw-7)/w,(th-7)/h)*(.958+.006*Math.cos(id))
  const dx=(tw-w*span)/2,dy=(th-h*span)/2
  g.drawImage(im,(id%4)*tw+dx+parallax*3,((id>>2)%4)*th+dy+tilt*3,w*span,h*span,x-w/2,y-h/2,w,h)
 }
 // Only visible illustrations enter this cache. Editions and UI share a
 // cut, so changing language, rim or an action label never re-cuts the art.
 const presses=new Map()
 function impression(id,a,b){
   if(!presses.has(id)&&!assets.ready(['folios'+(id>>4)]))return
   if(!presses.has(id)){
    if(presses.size>=12)presses.delete(presses.keys().next().value)
    presses.set(id,mountIllustration(0,id,I,352,newSurface))
   }
   const sl=separation/100, size=391/(.958+.006*Math.cos(id))
   presses.get(id).paint(g,160-size/2,200-size/2,size,a*sl,b*sl)
 }
 function emblem(id,x,y,radius,border=gold){
  g.save();g.beginPath();g.arc(x,y,radius,0,Math.PI*2);g.clip();pageArt(id,x,y,2*radius);g.restore()
  g.save();g.strokeStyle=border;g.lineWidth=1.55
  for(const d of [0,3]){g.beginPath();g.arc(x,y,radius+d,0,Math.PI*2);g.stroke()}g.restore()
 }
 function stamp(mark,x,y,radius){
  const c=sealColors[mark]
  g.save();g.translate(x,y);g.scale(radius/20,radius/20)
  for(let i=0;i<14;i++){g.rotate(Math.PI/7);poly([-6,-15,0,-22,6,-15,1,-11],'#371622',c)}
  g.beginPath();g.arc(0,0,17,0,Math.PI*2);g.fillStyle=mark===1?'#8c2521':mark===2?'#70361c':mark===3?'#245981':'#91364b';g.fill()
  g.lineWidth=1.8;g.strokeStyle=c;g.stroke()
  if(mark===1){poly([-9,4,-3,-3,-2,-13,7,-4,9,4,4,10,-4,10],c);gem(0,5,5,'#fffbd0')}
  if(mark===2){g.strokeRect(-6,-6,12,12);gem(0,0,4,c)}
  if(mark===3){poly([0,-13,9,0,0,13,-9,0],'#fff4',c);gem(0,0,7,c)}
  if(mark===4){for(let i=0;i<5;i++){g.rotate(Math.PI*2/5);gem(0,7,4,c)}gem(0,0,3,bone)}
  g.restore()
 }
 function decorate(im,c,mark,live=false){
  if(!mark&&!c[3])return im
  const w=im.width,h=im.height,k=[wallet.active,wardrobe,w,face(c),c[3],mark].join('/')
  let layer
  if(live){
   const tag='card'+w+'/'+c[0]
   if(!liveFaces.has(tag)){
    if(liveFaces.size>=48)liveFaces.delete(liveFaces.keys().next().value)
    liveFaces.set(tag,newSurface(w,h))
   }
   layer=liveFaces.get(tag)
  }else{
   if(badgeCache.has(k))return badgeCache.get(k)
   if(badgeCache.size>80)badgeCache.delete(badgeCache.keys().next().value)
   layer=newSurface(w,h);badgeCache.set(k,layer)
  }
  const ctx=g;g=layer.getContext('2d');g.save();g.clearRect(0,0,w,h);g.drawImage(im,0,0,w,h)
  g.scale(w/184,h/276)
  if(mark){
   fade(6,8,172,260,['#4a2365c9','#3114382d','#5e2463bd'],true)
   for(let j=0;j<8;j++)gem(84+67*Math.cos(j*2.1),90+53*Math.sin(j*1.6),2+j%5,'#cf91ffaa')
   fade(6,157,172,29,['transparent','#31102ee6','#31102ee6','transparent'])
   txt(mark,92,172,17,'#ffd2f6',128)
  }
  if(c[3])stamp(c[3],146,39,23)
  g.restore();g=ctx
  return layer
 }
 function foil(id,e=0,active=false,tag='focus',a=0,b=0){
  const key=[id,e,wallet.active,wardrobe,en].join(':')
  if(!active&&artCache.has(key))return artCache.get(key)
  let layer=active?liveFaces.get(tag):null
  if(!layer)layer=newSurface(320,480)
  if(active)liveFaces.set(tag,layer)
  // Kept only once its sheet has arrived; until then it is drawn again each frame.
  else if(assets.ready(['folios'+(id>>4)])){if(artCache.size>=60)artCache.delete(artCache.keys().next().value);artCache.set(key,layer)}
  const ctx=g;g=layer.getContext('2d');g.save()
  const ink=inks[wallet.active],rimColor=e?edColors[e]:id>=36&&id<=40?'#fff099':ink
  const edge=['#201322','#3b1526','#081833','#141315','#28313b'][wallet.active]
  g.clearRect(0,0,320,480)
  fade(0,0,320,480,[edge,'#070914',edge],true)
  if(active&&wardrobe===2&&separation&&wallet.active!==4){
   g.save();g.beginPath();g.rect(9,17,302,365);g.clip()
   impression(id,a,b);g.restore()
  }else pageArt(id,160,200,324,391)
  fade(9,12,302,370,['#080314ae','transparent','transparent','transparent','#090512'],true)
  if(e===1||e===3){
    g.save();g.globalCompositeOperation='screen'
    const gleam=e===3?'#ff6dd6':'#ffc344'
    tracer(160+a*7,193+b*8,128,gleam,.29,active?now*.00012:0,24)
    for(let i=0;i<22;i++){let v=i*2.39996,d=117+22*Math.sin(i*21.1)
     gem(160+Math.cos(v)*d,193+Math.sin(v)*d,2.5+Math.cos(v+(active?now*.003:0)),gleam)}
    g.restore()
  }
  if(e===4){
    g.save();g.globalCompositeOperation='screen'
    for(let j=0;j<4;j++){g.lineWidth=1.7;g.strokeStyle='#cadbff80';g.beginPath();g.ellipse(160+a*5,192+b*4,129,149,j*.3,0,Math.PI*2);g.stroke()}
    g.restore()
  }
  if(e===2||e===3||e===4||active&&wardrobe){
    g.save();g.globalCompositeOperation=e===4?'screen':'lighter';g.globalAlpha=e===4?.22:e?.16:.105
    let z=(active?Math.sin(now/680)*.33+a*.5:0)*260
    const grad=g.createLinearGradient(z-35,120,z+323,275)
    const cs=e===3?['#b40022','#daa31a','#588af0','#f370bb','#b90040']:e===4?['#bdd3ed','#8157c9','#ffffff']:wardrobe===1&&!e?['#0000','#d28f2a','#fffadb','#0000']:['#0000','#a265db','#44c0ff','#fbf9bf','#e372b1','#0000']
    cs.forEach((s,i)=>grad.addColorStop(i/(cs.length-1),s));rect(8,10,304,373,grad);g.restore()
  }
  if(active&&!low&&wardrobe!==0){
   const x=160+75*a+Math.sin(now/625)*80
   g.save();g.translate(x,0);g.rotate(.31);g.globalCompositeOperation='screen'
   fade(-85,-120,160,640,['transparent','#ffe7bb15','#fffeee42','transparent']);g.restore()
   for(let j=0;j<13;j++)gem(29+(j*93+12*a)%251,63+((j*51+now*.021)%267),1.8+Math.sin(now*.003+j)*1.1,'#fff7c39f')
  }
  fade(5,309,310,163,['transparent','#090818f4',edge],true)
  for(const [q,c] of [[4,rimColor],[9,ink],[14,e===1?'#e6ad39':'#b8925d99']]){
   g.strokeStyle=c;g.lineWidth=q===4?5:2
   g.strokeRect(q,q,320-2*q,480-2*q)
  }
  for(let x of [0,320])for(let y of [0,480]){
   g.save();g.translate(x,y);g.scale(x?-1:1,y?-1:1)
   poly([4,87,4,6,87,6,60,16,26,25,17,54],edge,rimColor)
   for(let k=0;k<3+wallet.active;k++){g.save();g.rotate(k*.157);gem(26,21,6,rimColor);g.restore()}
   g.restore()
  }
  const clanColor=clrs[F.covenant[id]||0]
  poly([32,26,288,26,269,62,51,62],'#080917e0',rimColor)
  txt(e?F.edition(e)+'   '+F.value(e):F.kind(id)+(id<36?'  ·  '+F.clan(F.covenant[id]):''),160,45,22,e?rimColor:clanColor,202)
  rule(160,361,224);txt(F.name(id),160,404,36,bone,268,'center',true)
  for(let k of [-1,0,1])gem(160+18*k,447,k?4:7,rimColor)
  g.restore();g=ctx
  return layer
 }
 function picture(id,e,k,x,y,w,anim=1,seal=0,side=0){
  const d=1-anim,dd=Math.sin(d*Math.PI),hot=k===hover&&!low,live=hot||(!low&&d>0&&d<.5&&id<64),a=hot?aimX:live?Math.min(1,dd*2):0,b=hot?aimY:0
  const img=id>=64?decorate(handImage(id-64,live,a,b,1),[id,U(id-64),R(id-64),seal],'',live):foil(id,e,live,k,a,b)
  return solidCard({x,y:y+28*d-7*hot-13*dd,width:w,z:90+20*dd,turn:d*Math.PI+(hot?a*.26:0)+side,roll:side*.26,bend:.012+dd*.08,tilt:.08+b*.18,img,hot,glow:e===1,live,moving:!!d})
 }


 function base(title,back='vback',menu=true){
  backdrop('hall',.67)
  fade(0,0,1280,116,['#070614','transparent'],true);fade(0,540,1280,180,['transparent','#070614'],true)
  link(back,'‹  '+t(back==='vhome'?'主厅':'返回',back==='vhome'?'Hall':'Back'),80,37,135,59)
  rule(640,78,598)
  txt(title,640,41,32,bone,642,'center',true)
  if(menu){link('lang',langLabel(),1046,36,73,60);link('settings',t('设置','Settings'),1140,36,100,60);link('sound',mute?t('静默','Muted'):t('回响','Audio'),1230,36,76,60)}
 }
 function startView(){
  if(deployed())return classicStart()
  base(t('长 夜 契 约','N O C T U R N E'),'vhome')
  fade(0,70,1280,547,['#040817a3','transparent','#040817bd'])
  const id=48+deck
  txt(t('起手秘卷','Opening tome'),87,121,23,gold,198,'left')
  txt('0'+(deck+1)+'   /   05',480,122,17,pale)
  const phase=low?1:easeOut((now-intro)/430)
  for(let j of [2,-2,1,-1,0]){
   let n=(deck+j+5)%5,x=304+j*90,w=j?144:199
   const y=318+j*j*14+(j?3:0)+(1-phase)*59
   const over=hover==='vbook'+n
   const im=foil(48+n,0,(!j||over)&&!low,'hero'+j,over?aimX:Math.sin(now*.0009)*.76,over?aimY:.35)
   g.save();g.translate(x,y);g.rotate(j*.151+(j||low?0:Math.sin(now*.00084)*.027))
   g.shadowColor=j?'#000b':'#df965495';g.shadowBlur=28;g.shadowOffsetY=7
   g.drawImage(im,-w/2,-w*.75,w,w*1.5);g.restore()
   hit('vbook'+n,F.name(48+n),j?304+j*99:304,334,j?95:195,j?213:298)
  }
  txt(F.name(id),304,516,28,bone,401)
  link('vprev','‹',93,515,70,65,40);link('vnext','›',516,515,70,65,40)
  prose(F.desc(id),304,558,453,18,pale,25,2)
  statCard(898,101,654,496,false)
  txt(t('本命契页','Choose your pages'),635,141,24,gold,256,'left')
  txt(t('依序显效','In slot order')+'     '+load.length+' / 3',1164,143,17,pale,266,'right')
  for(let i=0;i<6;i++){
   const k='vgear'+i,x=648+100*i,j=load.indexOf(i),hot=hover===k,y=240-(j>=0?6:0)
   g.save();g.shadowBlur=j>=0||hot?18:6;g.shadowColor=hot?bone:j>=0?clrs[i+1]:'#0b0614'
   g.drawImage(foil(i,0,hot&&!low,'gear',aimX,aimY),x-43,y-64.5,86,129);g.restore()
   if(j>=0)discBadge(x,y+61,j+1,gold)
   txt(F.name(i),x,329,16,j>=0||hot?bone:pale,97);hit(k,F.name(i)+' · '+F.desc(i),x,249,96,185)
  }
  const inspect=hover.startsWith('vgear')?+hover.slice(5):load.at(-1)
  if(inspect!=null)prose(F.clan(inspect+1)+'  ·  '+F.desc(inspect),900,369,568,17,clrs[inspect+1],23,2)
  else txt(t('可空手入局，亦可预先携三页本命契页','Take up to three starting pages'),900,371,18,pale)
  rule(898,418,574,false)
  txt(t('试炼重度','Difficulty'),622,463,22,gold,104,'left')
  for(let j=0;j<5;j++)btn('vrate'+j,'Ⅰ Ⅱ Ⅲ Ⅳ Ⅴ'.split(' ')[j],748+j*94,463,85,j===rate?'red':'plain',55,20)
  const mod=[100,130,150,172,225][rate]
  txt(t('目标 ','Target ')+mod+'%    ·    '+t('弃牌 ','Discards ')+(rate>=2?2:3)+'    ·    '+t('烬痕蔓延 ','Mark growth ')+(rate>=3?'1/3':'1/5')+(rate===4?t('    ·    添火 +1','    ·    Stoke +1'):''),899,518,17,bone,566)
  txt(t('本夜守窗人   ·   ','Warden   ·   ')+F.name(58)+'    /    '+F.desc(58),898,557,16,ice,576)
  const keys=['vbookopen','vhistory','vday','vhelp'],labels=[t('契页图鉴','Codex'),t('残卷','Tapes'),t('每日同局','Daily'),t('戒律','Guide')]
  keys.forEach((k,i)=>link(k,labels[i],107+137*i,654,131,63,20))
  if(saved){
   btn('vstart',t('再启长夜','New run'),730,654,243,'blue',70,22)
   btn('vresume',t('续行  ·  第 ','Continue  ·  ')+(saved.stats[0]+1)+t(' 场',''),1043,654,337,'red',72,23)
  }else btn('vstart',t('点燃长夜','Start the night'),900,654,475,'red',78,25)
  if(hover==='vday')txt(VM.day()+t('  UTC   ·   同种子，同起手，本机纪录','  UTC   ·   Same opening, local score'),313,612,15,gold,527)
 }
 // The deployed rules (v0.3): classic practice, or a run on CKB. One ledger (the 52 cards), no Rates; the same
 // Ledger cards to take, and on chain only those the wallet holds.
 function classicStart(){
  const chainMode=mode==='chain'
  if(chainMode&&pilgrim.api?.state().wallet)load=load.filter(i=>pilgrim.owned(i))
  base(chainMode?t('朝 圣 · C K B','P I L G R I M A G E'):t('经 典 快 局','C L A S S I C'),'vhome')
  fade(0,70,1280,547,['#040817a3','transparent','#040817bd'])
  txt(t('已部署的规则','The deployed rules'),87,121,23,gold,260,'left')
  txt('v0.3',480,122,17,pale)
  const phase=low?1:easeOut((now-intro)/430),w=199,y=318+(1-phase)*59
  const im=foil(48,0,!low,'hero0',Math.sin(now*.0009)*.76,.35)
  g.save();g.translate(304,y);g.shadowColor='#df965495';g.shadowBlur=28;g.shadowOffsetY=7;g.drawImage(im,-w/2,-w*.75,w,w*1.5);g.restore()
  txt(chainMode?t('CKB 测试网','CKB testnet'):t('本地练习　·　不上链','Local practice  ·  off chain'),304,516,26,bone,401)
  prose(chainMode?t('钱包签名创建对局 Cell，区块稳定后由区块哈希派生种子。结束后把残卷记上链，由合约重放验证，通关领取委托奖励。','Your wallet signs a run cell; once its block settles, the block hash gives the seed. At the end the tape goes on chain, the contract replays it, and a clear claims the commission.'):t('三夜九场，三位守窗人，午夜拍卖行。规则与计分皆与链上对局无异。','Nine fights, three Wardens, the midnight auction. The same rules and scoring as a run on chain.'),304,558,453,18,pale,25,3)
  statCard(898,101,654,496,false)
  txt(t('本命契页','Choose your pages'),635,141,24,gold,256,'left')
  txt(t('依序显效','In slot order')+'     '+load.length+' / 3',1164,143,17,pale,266,'right')
  for(let i=0;i<6;i++){
   const k='vgear'+i,x=648+100*i,j=load.indexOf(i),hot=hover===k,yy=240-(j>=0?6:0),n=chainMode?pilgrim.owned(i):1
   g.save();g.shadowBlur=j>=0||hot?18:6;g.shadowColor=hot?bone:j>=0?clrs[i+1]:'#0b0614';if(!n)g.globalAlpha=.42
   g.drawImage(foil(i,0,hot&&!low,'gear',aimX,aimY),x-43,yy-64.5,86,129);g.restore()
   if(j>=0)discBadge(x,yy+61,j+1,gold)
   txt(F.name(i)+(chainMode?'  ×'+n:''),x,329,15,j>=0||hot?bone:pale,97);hit(k,F.name(i)+' · '+F.desc(i),x,249,96,185)
  }
  const inspect=hover.startsWith('vgear')?+hover.slice(5):load.at(-1)
  if(inspect!=null)prose(F.desc(inspect),900,369,568,17,clrs[inspect+1],23,2)
  else txt(chainMode?t('仅可携入钱包持有的本命契页','Only Ledger cards this wallet holds'):t('可空手入局，亦可预先携三页本命契页','Take up to three starting pages'),900,371,18,pale)
  rule(898,418,574,false)
  let canStart=true
  if(chainMode)canStart=chainOk=pilgrim.startPanel(898,446,560)
  else{
   txt(t('目标 100%    ·    弃牌 3    ·    烬痕上限 15','Target 100%    ·    Discards 3    ·    Mark limit 15'),899,463,17,bone,566)
   txt(t('本夜守窗人   ·   ','Warden   ·   ')+F.name(58)+'    /    '+F.desc(58),898,518,16,ice,576)
  }
  const keys=['vbookopen','vhistory','vhelp'],labels=[t('契页图鉴','Codex'),t('残卷','Tapes'),t('戒律','Guide')]
  keys.forEach((k,i)=>link(k,labels[i],107+137*i,654,131,63,20))
  if(saved){
   btn('vstart',chainMode?t('新的链上对局','New run on chain'):t('再启长夜','New run'),730,654,243,'blue',70,22)
   btn('vresume',t('续行  ·  第 ','Continue  ·  ')+(saved.stats[0]+1)+t(' 场',''),1043,654,337,'red',72,23)
  }else btn('vstart',chainMode?(canStart?t('签名开局','Sign and open'):t('请先完成上方检查','Complete the checks above')):t('起行','Start'),900,654,475,canStart?'red':'plain',78,24)
 }
 function bookView(){
  base(t('契 页 图 鉴','C O D E X'))
  const names=[t('本命','Core'),t('契页 Ⅰ','Pages I'),t('契页 Ⅱ','Pages II'),t('契页 Ⅲ','Pages III'),t('传说','Legends'),t('秘术','Arcana'),t('秘卷与封包','Tomes'),t('夜幕','Nightfall')]
  const ranges=[0,6,16,26,36,41,48,56,64]
  for(let j=0;j<8;j++)btn('vchapter'+j,names[j],126+147*j,118,143,j===division?'red':'plain',53,17)
  const l=ranges[division],h=ranges[division+1],n=h-l
  if(picker<l||picker>=h)picker=l
  const focus=hover.startsWith('vtile')?+hover.slice(5):picker
  for(let id=l;id<h;id++){
   const i=id-l,cols=n>8?5:n>5?Math.ceil(n/2):5,w=n>8||n<=5?133:148
   const x=442+(i%cols-(Math.min(n,cols)-1)/2)*((n===6)?207:154),y=(n<=5?350:272)+Math.floor(i/cols)*245,k='vtile'+id
   const hot=id===focus
   g.save();g.shadowBlur=hot?24:9;g.shadowColor=hot?gold:'#0009'
   g.drawImage(foil(id,0,hot&&!low,'codex',hover===k?aimX:Math.sin(now*.0012)*.8,hover===k?aimY:.42*Math.cos(now*.0018)),x-w/2,y-w*.75,w,w*1.5);g.restore()
   if(marks.pages[id])gem(x,y+w*.75,7,gold)
   hit(k,F.name(id)+' · '+F.desc(id),x,y,w+8,1.5*w+6)
  }
  statCard(1030,156,378,488,false)
  const id=focus,ed=id<41?edition:0
  emblem(id,1030,244,62,edColors[ed])
  txt(F.name(id),1030,350,29,bone,330)
  txt(F.kind(id)+(id<36?'   /   '+F.clan(F.covenant[id]):'')+(ed?'   /   '+F.edition(ed)+'  '+F.value(ed):''),1030,390,17,edColors[ed],335)
  prose(F.desc(id),1030,431,316,18,bone,26,4)
  const note=marks.pages[id]
  if(id<41){
   for(let j=0;j<5;j++){let x=896+67*j;txt(F.edition(j),x,546,16,edition===j?'white':edColors[j],61);hit('ved'+j,F.edition(j),x,546,65,44);if(edition===j)rule(x,562,61,false)}
   if(F.curse(id))txt(t('藏家咒印   ','Curse   ')+F.curse(id),1030,586,17,red,300)
  }
  if(id<48)txt(note?t('曾见最高品相  ','Best edition  ')+F.edition(note[0])+(note[1]>=0?t('    破局重度 ','   Cleared difficulty ')+(note[1]+1):''):t('尚未入囊','Not collected'),1030,618,15,pale,334)
  txt(t('已收录 ','Collected ')+Object.keys(marks.pages).length+' / 48     ·     '+t('秘卷破局 ','Tomes cleared ')+marks.wins.length+' / 5',440,669,19,gold,760)
  btn('vdetail',t('细察','Inspect'),1029,678,242,'blue',56,19)
 }
 function nav(){
  fade(0,0,1280,78,['#03070afc','#060b10f2','#02080a99','transparent'],true)
  deckNav('vmenu',t('小憩','Pause'),67,97)
  txt(readable()+'   ·   '+t('重度 ','Difficulty ')+(r.rate+1),135,28,17,gold,228,'left')
  deckNav('vdeck',t('牌组 ','Deck ')+r.cards.length,441,113)
  deckNav('vguide',t('牌型','Hands'),553,94,false)
  deckNav('vcurse',t('守窗人','Warden'),663,115)
  deckNav('lens',t('视角','View'),792,93)
  deckNav('collection',t('卡面工坊','Atelier'),913,134)
  deckNav('settings',t('设置','Options'),1040,101)
  deckNav('sound',mute?t('静默','Muted'):t('回响','Audio'),1141,95)
  deckNav('vhelp',t('戒律','Help'),1222,65,false)
  for(const x of [120,369,734,989])fade(x,11,1,34,['transparent','#a88855ac','transparent'],true)
  rule(640,51,1300,false)
 }
 const slotPos=(i,x=r)=>640+(i-(x.cap-1)/2)*Math.min(107,570/x.cap)
 function count(i,x=r){
  const n=x.slots[i][1],p=actsAs(i,x)
  if(p===28)return '＋'+(n*2)
  if(p===29)return '×'+(1+n*.25)
  if(p===31)return x.slots[i][2]+' E'
  if([27,32,35].includes(p))return '＋'+n
  if(x.pages[i]===21)return p>=0?'→':'—'
  if(x.slots[i][0])return F.value(x.slots[i][0])
  return ''
 }
 function rack(x=r,lit=-1){
  const w=Math.min(80,510/x.cap),y=128,co=grouped(x)
  for(let j=0;j<x.cap;j++){
   const p=x.pages[j],k='vslot'+j,cx=slotPos(j,x)
   if(p==null){
    g.save();g.globalAlpha=.71;g.strokeStyle='#ac885a79';g.lineWidth=1;rect(cx-w/2,y-w*.75,w,w*1.5,'#02050878')
    g.strokeRect(cx-w/2,y-w*.75,w,w*1.5);slotSeal(cx,y,w*.266,.78);g.restore()
    continue
   }
   const near=co[j]&&co.indexOf(co[j])!==j
   if(near){
    const from=slotPos(co.lastIndexOf(co[j],j-1),x)
    g.save();g.strokeStyle=clrs[co[j]];g.globalAlpha=.72;g.lineWidth=1.6
    g.beginPath();g.moveTo(from,80);g.quadraticCurveTo((from+cx)/2,40,cx,80);g.stroke();g.restore()
   }
   const hot=hover===k,col=clrs[co[j]]||gold
   if(hot||j===lit||near)aura(cx,y,102,col+(j===lit?'cf':'57'))
   const q=foil(p,x.slots[j][0],hot&&!low,k,aimX,aimY)
   g.save();g.translate(cx,y-(hot||lit===j?6:0));g.rotate(!low&&hot?aimX*.06:0)
   g.shadowColor=j===lit?gold:'#04030c';g.shadowBlur=13;g.drawImage(q,-w/2,-w*.75,w,w*1.5);g.restore()
   const label=count(j,x)
   if(label){rect(cx-34,y-w*.75-3,68,20,'#080815f0');txt(label,cx,y-w*.75+8,15,col,65)}
   if(p===28){const n=x.slots[j][1];rect(cx-w/2,y+w*.75-4,w*n/11,4,'#ff7842')}
   if(p===32&&x.pages[j+1]>=6){
    const tx=slotPos(j+1,x)
    g.save();g.globalAlpha=low?1:.86+.14*rune()
    poly([cx+w/2-2,y+32,(cx+tx)/2-3,y+32,(cx+tx)/2-3,y+24,tx-w/2+2,y+36,(cx+tx)/2-3,y+48,(cx+tx)/2-3,y+40,cx+w/2-2,y+40],'#9a2125','#ffd3a2')
    g.restore()
   }
   hit(k,F.name(p)+' · '+F.desc(p),cx,y,w+9,w*1.5+6)
  }
  const y0=207
  let tag=F.name(warden(x))
  if(x.rival.length)tag+=t('   ·   咒印 ','   ·   Curses ')+x.rival.length
  const c=co.some((v,i)=>v&&co.indexOf(v)!==i&&x.pages.some((id,j)=>actsAs(j,x)<6&&co[j]===v))
  enamel.glow(640,207,309,26,'#010409',.69)
  txt((c?t('契页共鸣  ·  ','Resonance  ·  '):'')+t('契页 ','Pages ')+x.pages.length+' / '+x.cap+'     ·     '+t('本夜  ','Warden  ')+tag,640,y0,16,x.rival.length?red:gold,613)
 }
 function stats(x=r){
  const auction=x.phase===1,id=auction?62:collector(x)
  const {glint,engraving,glow}=enamel
  const a=enamel.mood('vtarget'),b=enamel.mood('vmoney')
  statCard(224,66,240,146,!!x.stood)
  emblem(id,161,126,40,'#dcb574')
  g.save();g.translate(161,126);g.rotate(.23)
  for(const k of [0,1]){
   g.rotate(Math.PI);g.beginPath();g.arc(0,0,48,-1.22,1.22);g.lineWidth=.82;g.strokeStyle='#e6bf73ae';g.stroke()
  }
  g.restore()
  txt(F.name(id),269,94,19,gold,119)
  txt(auction?t('下一场','Next'):fmt(x.paid)+' / '+fmt(x.due),269,128,22,bone,125,'center',true)
  const n=auction?F.name(collector({...x,fight:x.fight+1})):t('尚欠 ','Need ')+fmt(Math.max(0,x.due-x.paid))
  txt(n,269,161,16,pale,119)
  const p=sat01(x.paid/x.due),v=fx||auction||!probe||probe.error?0:Math.min(1-p,probe.value/x.due)
  rect(126,187,196,6,'#01060a');rect(126,192,196,.85,'#e7c47c6a')
  if(v>0){g.save();g.globalAlpha=low?.5:.45+.09*Math.cos(now*.0065);rect(126+196*p,187,196*v,4,'#ffe19a');g.restore()}
  if(p>0){fade(126,187,196*p,4,['#b35229','#ffc168','#fff3c6']);glint(126+196*p,188,20,.86)}
  if(a)glint(224,67,109,a)
  hit('vtarget',F.desc(id),224,139,240,146)
  statCard(1056,66,240,146,x.debt>=10)
  art('fire',965,99,34,34)
  txt(t('余火','Fire'),990,98,18,gold,69,'left')
  txt(fmt(x.cash)+' E',1152,98,24,bone,94,'right',true)
  txt(t('烬痕','Marks'),960,136,17,pale,79,'left')
  txt(x.debt+' / '+x.limit,1152,136,18,x.debt?red:pale,114,'right')
  engraving(1056,154,223,false)
  if(auction)txt(t('秘术 ','Arcana ')+x.arc.length+' / 2  ·  '+t('更易 ','Reroll ')+x.reroll+' E',1056,180,17,ice,210)
  else {
   const stats=[[t('出牌','Play'),x.hands],[t('弃置','Drop'),x.discards],[t('牌库','Deck'),x.draw]]
   for(let i=0;i<3;i++){
    let cx=1056+(i-1)*71
    const [name,count]=stats[i]
    txt(name+' '+count,cx,180,17,count===0?red:ice,63)
    if(i<2)fade(cx+35,169,1,22,['transparent','#b89b6b','transparent'],true)
   }
  }
  if(b)glint(1056,67,109,b)
  hit('vmoney',t('余火与烬痕','Fire and Cinder Marks'),1056,139,240,146)
 }

 function info(id,e=0,x=640,y=265,w=750){
  enamel.glow(x,y,w*.54,71,'#03080d',.92)
  txt(F.name(id)+'   ·   '+F.kind(id)+(id<36?' / '+F.clan(F.covenant[id]):'')+(e?'    ·    '+F.edition(e)+'  '+F.value(e):''),x,y-19,20,edColors[e],w*.86)
  prose(F.desc(id),x,y+12,w*.85,18,bone,22,2)
 }
 function handInfo(c,x=640,y=264){
  const id=face(c),why=warn(c)
  const name=en?label(id):cardTitle(id)+'   ·   '+label(id)
  const tit=why?why+t('  ·  基础光值 0','  ·  0 base light'):t('基础光值  ','Base light  ')+c[4]
  enamel.glow(x,y,377,64,'#03080d',.85)
  txt(name+'     /     '+tit,x,y-13,21,colors[c[1]],628)
  const f=c[3]?F.seal(c[3])+'  ·  '+F.effect(c[3]):t('素面无印','Unsealed')
  const mask=1<<r.hand.indexOf(c[0]),added=picked.length<5?(bits()|mask):mask
  let note=t('入掌顺序 ','Dealt ')+(r.hand.indexOf(c[0])+1)
  if(picked.includes(c[0])&&probe?.scoring){
   const step=r.hand.filter(id=>picked.includes(id)).indexOf(c[0])
   note+=probe.scoring.includes(step)?t('  ·  计分','  ·  Scores'):t('  ·  陪牌','  ·  Kicker')
  }else if(!picked.includes(c[0])){
   if(!peek||peek.hash!==r.hash||peek.mask!==added)peek={hash:r.hash,mask:added,out:VM.resolve(tape,added)}
   const v=peek.out
   if(!v.error)note=(picked.length===5||!picked.length?t('单张 ','Alone '):t('并入后 ','With card '))+type(v.type)+'  '+fmt(v.value)
  }
  txt(f+'     /     '+note,x,y+17,17,bone,612)
 }
 function arcana(x=r,auction=false){
  for(let j=0;j<2;j++){
   const id=x.arc[j],cx=auction?56+j*141:115+j*111,y=auction?588:262,k='varc'+j
   if(id!=null){
    emblem(41+id,cx,y,26,hover===k?bone:'#d1a1fa')
    txt(F.name(41+id),cx+(auction?71:0),y+(auction?0:48),16,'#f8ceff',auction?79:107)
    hit(k,F.name(41+id)+' · '+F.desc(41+id),cx+(auction?42:0),y+(auction?0:8),auction?138:110,auction?54:80)
   }else{
    slotSeal(cx,y,24,.91);if(j===0&&!x.arc.length)txt(t('秘术','Arcana'),cx+(auction?69:55),y,15,'#dbc59f',55);else if(x.arc.length)txt(t('秘术','Arcana'),cx+(auction?66:0),y+(auction?0:39),15,pale,84)
   }
  }
 }


 const fan=(i,n)=>{
  let d=i-(n-1)/2;return {x:640+d*113,y:489+1.58*d*d,angle:.052*d}
 }
 function showHand(x=r,move=null){
  const cards=move?move.hand:list(x),fly=move?.ids||[],hot=hover.startsWith('vhand')?+hover.slice(5):-1,draw=[]
  const progress=low?1:easeOut((now-turnAt)/310)
  let handIndex=x.hand.filter(id=>picked.includes(id))
  for(let [i,c] of cards.entries()){
   let id=c[0],p=fan(i,cards.length),start=turnMap.get(id),chosen=picked.includes(id)
   const h=hot===i&&!move&&!sheet,pose=follow('v'+id,h,chosen||fly.includes(id),sheet||move?0:fanSpace(i,cards.length,hot,j=>picked.includes(cards[j][0])))
   if(fly.includes(id))continue
   const u=low||move||!src.includes(id)?1:sat01((now-sinceDeal-src.indexOf(id)*37)/335)
   const a=1-progress,f=pose.focus,k=pose.selected
   const xx=p.x+pose.shift+(start?start.x-p.x:0)*a,yy=p.y-22*k-f*(26-14*k)+(start?start.y-p.y:0)*a
   const w=139+18*f+4*k,angle=(p.angle+(start?start.angle-p.angle:0)*a)*(1-.58*f),age=now-(lifts['v'+id]?.time??-5000)
   const o={x:xx,y:yy,w,c:face(c),sel:chosen,hot:h,i,age,pose,angle,u,print:(live,a,b,v)=>decorate(handImage(face(c),live,a,b,v),c,warn(c,x),live)}
   draw.push({o,id,c,j:handIndex.indexOf(id)})
   const labelText=label(face(c))+' · '+F.seal(c[3])+' '+F.effect(c[3])+(warn(c,x)||'')
   hit('vhand'+i,labelText+(chosen?t(' 已择',' Selected'):''),p.x,p.y-19,112,239)
  }
  draw.sort((a,b)=>layerOf(a.o)-layerOf(b.o))
  for(let {o,c} of draw){
   if(o.sel&&x.stokes)aura(o.x,o.y,115,'#ff6e3359')
   o.model=handSolid(o)
  }
  flushCards()
  for(let {o,id,c,j} of draw){
   if(o.u<1)continue
   if(o.sel&&!low&&o.model){
    g.save();studio.polygon(g,o.model.outline);g.clip();g.translate(o.x,o.y);g.rotate(o.angle)
    if(o.age<320)edgeFlash(o.w,o.age/320,colors[c[1]])
    if(x.stokes){hearth(0,94,125,now*.0013);edgeHeat(o.w,now,id)}
    g.restore()
   }
   if(!move){
    indexTab(o,j>=0?j+1:o.i+1,j>=0,probe?.scoring?.includes(j)?gold:pale)
    if(!sheet&&x.fight%3===2&&warden(x)===59&&id===x.hand.filter(i=>!picked.includes(i)).at(-1)){
      txt(t('将吞没','Lost'),o.x,o.y-113,14,red,90)
    }
   }
  }
 }
 function skip(){
  if(!fx)return
  sinceDeal=dawn=now;fxLast.start=now;fx=null;hover=''
 }
 function gesture(m){
  const dt=now-m.start,d=m.duration,q=dt/d
  const {ids,hand,old,beat,result,score}=m
  const cut=380,end=d-408
  const b=beat[Math.floor((dt-cut)/Math.max(1,end-cut)*beat.length)]
  stats(old);rack(old,b?.[0]===5?b[1]:-1);showHand(old,m)
  fade(0,201,1280,220,['#02051100','#02051145','#02051153'],true)
  rect(0,421,1280,299,'#02051153')
  const shatter=m.events.filter(e=>e[0]===7).map(e=>e[1])
  for(const [j,id] of ids.entries()){
   const c=byID(id,old),i=hand.findIndex(a=>a[0]===id)
   let p=fan(i,hand.length),v=sat01((dt-j*23)/(result?285:300)),u=easeOut(v),s=score?.scoring?.includes(j)
   const start=m.from.get(id)
   const a=start?.selected??1,f=start?.focus??0
   p.x+=start?.shift??0;p.y+=26-22*a-f*(26-14*a)
   p.angle*=1-.58*f
   const tx=result?640+(j-(ids.length-1)/2)*137: m.op===2?1230:640
   const ty=result?415:m.op===2?351:213
   const x=p.x+(tx-p.x)*u,y=p.y-26+(ty-(p.y-26))*u-102*Math.sin(Math.PI*v)
   if(v<1)thread(p.x,p.y,tx,ty,v,colors[c[1]],(p.x<640?-1:1)*56,.62)
   let active=b?.[0]===4&&b[1]===id
   let glow=result&&q>.7&&s,breaks=shatter.includes(id)&&dt>end
   if(active||glow)enamel.glow(x,y,135,154,colors[c[1]],active?.44:.24)
   if(!breaks)solidCard({x,y,width:124+(15+18*f+4*a)*(1-u)+(active?13:0),z:128,turn:Math.sin(v*Math.PI)*(result?.35:1.65),roll:p.angle*(1-u),tilt:.16+.44*Math.sin(Math.PI*v),bend:.09*(1-v),
    img:decorate(handImage(face(c),false),c,warn(c,old)),glow:s,hot:active,moving:true,opacity:result?1-.7*sat01((dt-d+143)/141):1-u*.94})
   if(breaks)shatterLight(x,y,(dt-end)/420,'#8eefff')
   if(m.op===6)hearth(x,y,131,v)
  }
  flushCards()
  if(result){
   const z=sat01((dt-end)/396)
   const pulse=sat01((dt-cut)/Math.max(1,end-cut)*beat.length%1)
   if(dt>=cut&&dt<end&&b?.[0]===5){
    thread(slotPos(b[1],old),169,640,279,pulse,gold,b[1]>=2?42:-42,.72)
   }
   if(z>0){
    const size=result[1]>=4?1:.77
    // The score lands: light, a shockwave and sparks (src/vfx.js), once per hand.
    if(!m.landed){m.landed=true;vfx.impact(640,405,{power:Math.min(1,.45+.09*result[1]),tint:'#ffc770'})}
    thread(627,278,222,174,z,'#f4b468',-87,.93)
    enamel.glint(226,189,96,Math.sin(sat01(z*1.4)*Math.PI)*.94)
   }
   const value=dt<end?b?.[0]===4?t('光值 ','Light ')+b[2]+'   ×   '+b[3]/100:b?.[0]===5?F.name(b[2])+'     '+b[3]+' × '+b[4]/100:type(result[1]):type(result[1])+'     +'+fmt(result[4])

   enamel.glow(640,279,454,72,'#05090c',.91)
   txt(value,640,279,dt<end?29:41+8*Math.sin(z*Math.PI),dt<end?bone:gold,727,'center',true)
  }
  hits=[];link('vskip',t('略过','Skip')+'   ›',1189,663,135,65,18)
 }

 function occurrence(){
  if(!fxLast||frames)return
  let dt=now-fxLast.start
  if(dt<0||dt>2300)return
  let event=fxLast.events,lines=[]
  for(let [k,a,b] of event){
   if(k===7)lines.push(t('琉璃崩碎','Shattered'))
   if(k===8)lines.push((a?t('偿清','Cleared'):t('抵偿差额','Settled'))+'   +'+b+' E')
   if(k===9)lines.push(F.seal(b))
   if(k===10)lines.push(type(a)+'  Lv.'+b)
   if(k===11)lines.push(t('蓄存倍率 ','Banked ')+a)
   if(k===12)lines.push(t('弃牌次数 ','Discards ')+a)
   if(k===13)lines.push(F.name(b)+t(' 化灰消逝',' lost'))
   if(k===14&&r.pages[a]!=null)lines.push(F.name(r.pages[a])+'  '+countSafe(a))
   if(k===15)lines.push(t('藏家攫走 ','Raven took ')+F.name(a)+'  ·  '+F.curse(a,r.rival))
   if(k===13||k===14){const tag=fxLast.start+'/'+k+'/'+a;if(!pulsed.has(tag)){pulsed.add(tag);if(pulsed.size>40)pulsed.delete(pulsed.values().next().value);vfx.pulse(slotPos(a,fxLast.old),144,k===14?'#8ae9c5':'#ffa169')}}
   if(k===15&&dt<920&&!low){
    let q=sat01(dt/920),x=640+440*easeOut(q)
    g.save();g.globalAlpha=1-q*q;g.translate(x,371-210*q-56*Math.sin(q*3.14));g.rotate(.51*q)
    g.drawImage(foil(a),-41,-62,82,124);g.restore()
   }
  }
  const played=event.find(e=>e[0]===6)
  if(played)lines.unshift(type(played[1])+'   +'+fmt(played[4]))
  if(!lines.length)return
  g.save();g.globalAlpha=low?1:sat01((2300-dt)/480)
  const y=r.phase===1?253:318
  scoreRibbon(640,y,lines.join('   ·   '),gold,19);g.restore()
 }
 const countSafe=i=>r.slots[i]?count(i):''
 function desk(){
  const ph=r.phase===1
  if(fx&&now>=fx.start+fx.duration)fx=null
  if(r.status&&!fx){ending();return}
  chamber(fx?fx.old.draw:r.draw)
  const x=fx?fx.old:r
  const tone=['#163e7309','#a04c1812','#60268021'][Math.floor(x.fight/3)%3]
  rect(0,0,1280,720,tone)
  if(x.stood||x.debt>=10)fade(0,0,1280,720,['#7e0c2b52','transparent','transparent','#740e2b5c'])
  if(fx){gesture(fx);return}
  nav()
  stats();rack()
  if(ph){auction();return}
  arcana()
  const focus=hover.startsWith('vhand')?list()[+hover.slice(5)]:null
  const y=259,k=hover
  enamel.glow(640,269,420,94,'#030c11',.55)
  if(focus)handInfo(focus)
  else if(k.startsWith('vslot')){let j=+k.slice(5);info(r.pages[j],r.slots[j][0],640,266,681)}
  else if(k.startsWith('varc'))info(41+r.arc[+k.slice(4)],0,640,262,671)
  else if(['vrake','vextra','vstoke'].includes(k)){
    const option=k==='vstoke'?0:k==='vextra'?1:2
    const fee=[r.stoke,5,r.rake][option]
    const help=[t('烈火淬炼下一手   ·   本手已添火 ','Boost the next play   ·   Stokes ')+r.stokes+' / 3',r.extra?t('出牌次数 +1   ·   每场限一次','One extra hand per fight'):t('本场增手机会已尽','Already used'),t('弃牌次数 +1   ·   尚可增弃 ','Extra discard   ·   Purchases left ')+r.rakes][option]
    txt(help,640,247,19,gold,640)
    let after=t('余火尚余 ','Fire after ')+(r.cash-fee)+' E'
    if(fee>r.cash)after=t('烬痕 +','Marks +')+(fee-r.cash)
    if(!option&&probe&&!probe.error&&r.stokes<3){
     if(!peek||peek.hash!==r.hash||peek.mask!==-bits())peek={hash:r.hash,mask:-bits(),out:VM.resolve([...tape,3],bits())}
     if(!peek.out.error)after+='     /     '+t('添火之后 ','After stoke ')+fmt(peek.out.value)
    }
    txt(after,640,277,17,ice,630)
  }
  else {
    const c=collector(r),q=r.rival.map(p=>F.curse(p,r.rival)).join('   ·   ')
    txt(r.stood?t('燃魂一搏   ·   赏赐与欠债皆倍','Last stand   ·   Double base and shortfall'):F.desc(c),640,y-7,19,r.stood?red:bone,650)
    txt(r.fight%3===2&&q?q:((r.bank?t('已蓄倍率 +','Banked +')+r.bank+'   /   ':'')+(r.stokes?t('已添火 ','Stoked ')+r.stokes+' / 3   ·   ':'')+(picked.length?t('已择 ','Selected ')+picked.length+' / 5':t('择取 1 至 5 张手牌','Select 1–5 cards'))),640,y+23,16,q&&r.fight%3===2?red:ice,622)
  }
  btn('vrank',t('依点数','Rank'),1033,248,123,sortMode==='rank'?'red':'plain',49,17)
  btn('vsuit',t('依花色','Suit'),1166,248,123,sortMode==='suit'?'red':'plain',49,17)
  link('vinspect',t('鉴牌','Inspect')+'  ·  I',1100,291,124,41,17)
  const text=probe?probe.error?t('须择满戒律张数','More cards needed'):type(probe.type)+'  Lv.'+r.levels[probe.type][0]+'     '+scoreText(probe):r.paid? t('已定算  ','Scored  ')+fmt(r.paid)+'   /   '+fmt(r.due):t('目标  ','Target  ')+fmt(r.due)

  const report=!probe&&!hover&&!r.pending&&fxLast&&now-fxLast.start<2300&&fxLast.events.some(e=>e[0]>=6)
  if(!report)scoreRibbon(640,318,text,probe&&!probe.error?'#ffdb91':'#f8e4bc',probe?25:22)
  showHand()
  commandRail()
  btn('vrake',t('增弃','Discard +1')+'  '+r.rake+' E',119,669,187,r.rakes?'plain':'dim',60,18)
  btn('vextra',t('续手','Hand +1')+'  5 E',331,669,183,r.extra?'plain':'dim',60,18)
  btn('vplay',t('出  牌','Play')+(picked.length?'   '+picked.length:''),640,669,282,probe&&!probe.error?'red':'plain',73,24)
  btn('vdiscard',t('弃置','Discard')+'  '+r.discards,949,669,183,r.discards?'blue':'dim',60,19)
  btn('vstoke',t('添火','Stoke')+'  '+r.stoke+' E',1161,669,187,r.stokes<3?'plain':'dim',60,19)
  if(picked.length)link('vclear',t('撤选','Clear'),84,547,108,52,17)
  if(r.bank||r.stokes)txt((r.bank?'+'+r.bank+'  ':'')+(r.stokes?'♦'.repeat(r.stokes):''),1187,528,19,gold,133)
  if(report)occurrence()
 }
 function auction(){
  const best=rival(),hot=hover.startsWith('vlot')?+hover.slice(4):-1
  const o=r.offers[hot]
  fade(0,220,1280,378,['#0403142e','#02041450','#09051695'],true)
  if(o)info(o[0],o[1],640,263,1030)
  else if(hover.startsWith('vslot')){let j=+hover.slice(5);info(r.pages[j],r.slots[j][0],640,263,994)}
  else if(hover.startsWith('varc'))info(r.arc[+hover.slice(4)]+41,0,640,263,994)
  else{
    if(!fxLast?.events.some(e=>[8,13].includes(e[0]))||now-fxLast.start>2300||frames)txt(t('烬 金 拍 卖 行','A S H   A U C T I O N'),640,253,24,bone)
    txt(t('轻触契页以调序或典当；当你离去时，藏家将攫走余下最贵重的一页。','Tap owned pages to reorder or sell. The Raven claims the priciest remaining page.'),640,285,17,pale,983)
  }
  for(let j=0;j<5;j++){
   let o=r.offers[j],x=222+j*209,y=422,k='vlot'+j
   if(!o){tracer(x,416,61,gold,.23,0,12);txt(t('已典当','Sold'),x,416,22,gold);continue}
   const [id,e,price]=o
   if(j===best)aura(x,417,167,'#a23053a9')
   picture(id,e,k,x,y,141,low?1:easeOut((now-dawn-j*41)/382),0,(j-2)*.037)
   hit(k,F.name(id)+' · '+F.desc(id)+' '+price+' E',x,y,185,240)
  }
  flushCards()
  for(let j=0;j<5;j++){
   let o=r.offers[j],x=222+j*209
   if(!o)continue
   if(j===best){
    emblem(61,x+64,339,22,red)
    fade(x-79,490,158,31,['transparent','#461122ee','#461122fa','transparent']);txt(t('藏家觊觎','Raven’s pick'),x,506,15,'#ffcea8',133)
   }
   txt(o[2]+' E'+(o[2]>r.cash?t('   烬痕 +','   Marks +')+(o[2]-r.cash):''),x,550,20,o[2]>r.cash?red:gold,130)
  }
  arcana(r,true)
  if(best>=0)txt(t('离场咒印   ·   ','Curse   ·   ')+F.name(r.offers[best][0])+'   /   '+F.curse(r.offers[best][0],r.rival),687,590,18,red,731)
  else txt(t('藏家只得空手离去','No page left for the Raven'),674,590,18,ice)
  commandRail()
  btn('vrepay',t('涤痕','Cleanse')+'   '+r.debt,173,666,238,r.debt?'blue':'dim',64,20)
  btn('vreroll',t('更易','Reroll')+'   '+r.reroll+' E',463,666,244,'plain',64,20)
  link('vbookopen',t('图鉴','Codex'),710,666,133,59,20)
  btn('vleave',t('踏入下一场','Next fight')+'   ›',1029,661,378,'red',75,22)
  if(!o&&!r.pending&&!hover.startsWith('vslot')&&!hover.startsWith('varc')&&fxLast?.events.some(e=>[8,13].includes(e[0])))occurrence()
 }
 function ending(){
  hits=[];spoken=[]
  const won=r.status===1,seal=r.status!==2&&!won
  farewell(won,seal)
  bar(readable(),null)
  const fadeIn=low?1:easeOut((now-(fxLast?.start??dawn))/695)
  g.save();g.globalAlpha=fadeIn;g.translate(0,(1-fadeIn)*12)
  const x=294
  emblem(won?63:collector(r),x,138,54)
  for(const j of [-1,1]){enamel.engraving(x+j*147,138,147,false);enamel.sun(x+j*84,138,6)}
  txt(won?t('长 夜 已 尽','Nightfall Clear'):seal?t('封 存 残 卷','Tome sealed'):t('余 火 归 灰','Extinguished'),x,251,43,won?bone:seal?gold:'#f4b09a',508)
  rule(x,295,431)
  for(const [i,label,n] of [[-1,t('渡过场次','Fights cleared'),r.passed],[1,t('总清算','Total score'),fmt(r.total)]]){
   txt(label,x+113*i,341,18,pale,191)
   txt(n,x+113*i,390,46,gold,199)
  }
  fade(x,331,1,78,['transparent','#ae8a4b','transparent'],true)
  txt(t('至强一手   ','Best hand   ')+(r.best?type(r.bestType)+'  '+fmt(r.best):'—')+'   ·   '+F.name(48+r.deck)+'   ·   '+t('重度 ','Difficulty ')+(r.rate+1),x,456,18,bone,479)
  if(mode==='chain'){pilgrim.endPanel(x,486,chainCtx?.openTx,chainCtx?.commission,r.hash);link('vhome',t('重返主厅','Hall'),x-92,660,162,52,18);link('vnew',t('再启一局','New run'),x+92,660,162,52,18);g.restore();return}
  if(mode==='duel'){
   txt(t('对决：同一种子，双方各执一局','Duel: your rival plays the same seed'),x,486,17,ice,460)
   if(chainCtx?.duel)btn('p:d:commit:'+chainCtx.duel.id,t('提交承诺','Commit'),x,540,330,'blue',62,20)
   link('vhome',t('重返主厅','Hall'),x,610,162,56,19);g.restore();return
  }
  btn('vnew',t('再 赴 长 夜','Play again'),x,530,342,'red',70,24)
  link('vhome',t('重返主厅','Hall'),x-92,602,162,58,19)
  enamel.sun(x,602,5)
  link('vexport',t('重放码','Replay code'),x+92,602,162,58,19)
  if(!native&&musicOn&&!mute)txt(orchestra.label(),x,675,16,pale,346)
  g.restore()
 }
 function cover(title,sub='',w=906,h=556,back=true){
  hits=[];spoken=[]
  rect(0,0,1280,720,'#020411c9');rim(640,360-h/2,w,h)
  txt(title,640,411-h/2,30,gold,w-210,'center',true);rule(640,445-h/2,Math.min(w-160,568))
  if(sub)txt(sub,640,479-h/2,18,ice,w-107)
  if(back)link('vclose','×',640+w/2-62,409-h/2,62,54,30)
 }
 let flipAt=-Infinity,focusToken='',lastFocusAt=-Infinity,leanX=0,leanY=0
 function highlight(id,e=0){
  const w=248,y=360
  const side=Math.sin(now*.00123),over=hover==='vitemfocus'
  const token=sheet+'-'+id
  if(token!==focusToken){focusToken=token;flipAt=-Infinity;leanX=leanY=0}
  const smooth=1-Math.exp(-Math.max(0,now-lastFocusAt)/63)
  lastFocusAt=now
  leanX+=((over?aimX:side*.81)-leanX)*smooth
  leanY+=((over?aimY:.60*Math.cos(now*.0018))-leanY)*smooth
  const amt=low?1:sat01((now-flipAt)/1360)
  const spin=amt*amt*(3-2*amt)*Math.PI*2
  const turn=low?0:leanX*.46+spin
  const a=low?0:Math.max(-1,Math.min(1,Math.sin(turn)*2.32)),b=low?0:leanY
  const x=365
  tracer(x,y,188,edColors[e],.28,low?0:now*.00008,24);aura(x,y,213,edColors[e]+'41')
  solidCard({x,y,width:w,z:212,roll:.012*b,turn,tilt:b*.31,big:true,live:!low,img:foil(id,e,!low,'closeup',a,b),bend:.011})
  flushCards()
  if(!low){
   hit('vitemfocus',F.name(id)+t(' · 翻阅',' · Turn'),x,y,w+54,408)
  }
 }
 function focusPage(){
  const slot=sheet==='slot',lot=sheet==='lot',arc=sheet==='arc',archive=sheet==='detail'
  const [id,e,price]=slot?[r.pages[idx],r.slots[idx][0],r.slots[idx][2]]:lot?r.offers[idx]:arc?[41+r.arc[arcSlot],0]:[picker,picker<41?edition:0]
  const al=arc?id-41:-1
  cover(F.name(id),'',1048,604)
  const cx=855
  highlight(id,e)
  const group=F.kind(id)+(id<36?'   /   '+F.clan(F.covenant[id]):'')
  txt(group+(e?'    ·    '+F.edition(e)+'  '+F.value(e):''),cx,190,21,edColors[e],476)
  prose(F.desc(id),cx,242,469,21,bone,33,4)
  rule(cx,358,450,false)
  if(lot){
   const full=id<41?r.pages.length>=r.cap:id<48?r.arc.length>=2:id===53?r.pages.length>=r.cap:id===54&&r.arc.length>=2
   const markPreview=price>r.cash?t('烬痕 +','Marks +')+(price-r.cash):t('购入后尚余 ','After purchase ')+(r.cash-price)+' E'
   if(F.curse(id))txt(t('落入藏家之手   ·   ','Raven curse   ·   ')+F.curse(id,r.rival),cx,405,18,red,480)
   if(id===32)txt(t('留意右邻契页','Check the page on the right'),cx,438,17,red,445)
   txt(full?t('誓位已满，请先腾出空位。','No free slot. Make room first.'):markPreview,cx,477,19,full?red:ice,444)
   if(!full)btn('vbuy',(id>=53?t('启封','Open pack'):t('买下','Buy'))+'     '+price+' E',cx,551,303,'red',72,23)
   else btn('vclose2',t('重返拍卖行','Return to auction'),cx,551,300,'blue',72)
  }else if(slot){
   const actual=actsAs(idx),n=count(idx),co=grouped(),related=co.filter(c=>c&&c===co[idx]).length-1
   let tag=t('第 ','Slot ')+(idx+1)+' / '+r.cap
   if(id===21)tag+=t('   ·   复写 ','   ·   Copies ')+(actual>=0?F.name(actual):'—')
   if(n&&id!==21)tag+='   ·   '+n
   if(related>0)tag+=t('   ·   同契 ','   ·   Kin ')+related
   if(related>0&&[0,1,2,3,5].includes(actual))tag+='  +'+(25*related)+'%'
   txt(tag,cx,402,19,ice,485)
   if(id===32&&r.pages[idx+1]>=6)txt(t('下场将献祭 ','Will consume ')+F.name(r.pages[idx+1])+t('  ·  倍率 +','  ·  Mult +')+2*r.slots[idx+1][2],cx,440,18,red,472)
   else if(F.curse(id))txt(t('藏家咒印  ·  ','Curse  ·  ')+F.curse(id,r.rival),cx,440,17,red,472)
   if(r.phase===1){
    if(idx>0)btn('vleft','‹  '+t('左移','Left'),cx-104,501,188,'blue',59,19)
    if(idx<r.pages.length-1)btn('vright',t('右移','Right')+'  ›',cx+104,501,188,'blue',59,19)
    if(id>=6)btn('vsell',t('典当','Sell')+'   +'+price+' E',cx,580,281,'red',62,20)
    else txt(t('本命契页不可典当','Core pages cannot be sold'),cx,572,18,pale)
   }else txt(t('可在拍卖行中调整次序','Reorder at auction'),cx,521,20,gold)
  }else if(arc){
   if(al===0){
    for(let j=0;j<9;j++){
     const bad=r.deck===4&&j<=1
     const x=681+j%3*174,y=417+Math.floor(j/3)*67
     if(bad)txt(type(j)+'  —',x,y,17,pale)
     else btn('vparam'+j,type(j)+'  Lv.'+r.levels[j][0],x,y,171,'blue',58,17)
    }
   }else if(!r.phase&&al===6||r.phase&&al>0&&al<5){
    txt(al===6?t('须于拍卖行中施用','Use at auction'):t('踏入战局并择牌后再施用','Select cards in a fight first'),cx,451,21,pale,426)
   }else if(al===6&&r.pages.length>=r.cap||al===5&&r.debt===0){
    txt(al===6?t('请先腾出一个契页位','Free a page slot first'):t('此刻身无烬痕','No marks to clear'),cx,450,21,pale)
   }else if(al>=1&&al<5&&(!picked.length||picked.length>(al<=2?2:1))){
    txt((al<=2?t('请先择取 1 至 2 张手牌','Select 1–2 cards first'):t('请先择取 1 张手牌','Select one card first')),cx,423,19,red)
    btn('vclose2',t('返回择牌','Choose cards'),cx,550,281,'blue',62,20)
   }else if(al===1){
    for(let j=0;j<4;j++)btn('vparam'+j,suitName(j),cx+(j%2-.5)*193,443+Math.floor(j/2)*80,180,'blue',64,20)
   }else btn('vparam0',t('咏唱秘术','Invoke'),cx,508,273,'red',67)
  }else{
   if(id<41)for(let i=0;i<5;i++)btn('ved'+i,F.edition(i),655+i*100,420,96,i===edition?'blue':'plain',58,18)
   if(F.curse(id))txt(t('藏家咒印  ·  ','Curse  ·  ')+F.curse(id),cx,480,19,red)
   btn('vclose2',t('重返图鉴','Back to codex'),cx,560,260,'blue',66,21)
  }
  txt(skinName(wallet.active)+'    ·    '+t(['普通','闪箔',wallet.active===4?'浮雕光影':'全息'][wardrobe],['Normal','Foil',wallet.active===4?'Relief':'Holo'][wardrobe])+(low?'':t('      轻触翻阅  ·  F','      Turn  ·  F')),365,609,17,pale,388)
 }
 function choices(){
  const entries=r.items.map((o,j)=>({o,j})).filter(x=>x.o)
  const legend=entries.some(a=>a.o[0]>=36&&a.o[0]<41)
  cover(legend?t('灵魂碎晶','Soul Shard'):t('揭 开 封 印','Unseal the pack'),t('尚可择取 ','Picks left  ')+r.picks,1086,630,false)
  const over=hover.startsWith('vitem')?+hover.slice(5):-1
  const target=entries.find(a=>a.j===over)||entries.find(a=>a.j===picker)||entries[0]
  for(let [i,{o,j}] of entries.entries()){
    const x=640+(i-(entries.length-1)/2)*214,k='vitem'+j
    if(target.j===j)aura(x,300,183,'#ffd17155')
    picture(o[0],o[1],k,x,310,157,low?1:easeOut((now-dawn-i*58)/425),o[2],(i-(entries.length-1)/2)*.055)
    hit(k,o[0]>=64?F.name(o[0])+' '+F.seal(o[2]):F.name(o[0])+' '+F.desc(o[0]),x,310,192,256)
  }
  flushCards()
  const [id,ed,seal]=target.o
  if(id>=64){
   txt(F.name(id)+'   /   '+F.seal(seal),640,470,23,sealColors[seal])
   txt(F.effect(seal),640,506,20,bone,772)
  }else info(id,ed,640,491,849)
  const full=id<41?r.pages.length>=r.cap:id<48&&r.arc.length>=2
  link('vpass',t('舍弃余下','Pass'),415,604,270,70,20)
  if(full)txt(t('已无空位','No free slot'),800,604,21,red)
  else btn('vpick'+target.j,t('纳入 ','Take ')+F.name(id),796,603,349,'red',71)
 }
 function forced(){
  if(r.pending===1)return choices()
  const end=r.pending===3
  cover(end?t('第 九 场  ·  长 夜 尽 头','Beyond the ninth'):t('燃 魂 一 搏','Last Stand'),readable()+'    /    '+fmt(r.paid)+'  /  '+fmt(r.due),897,594,false)
  emblem(end?63:collector(r),640,294,74)
  txt(end?t('九场已渡，夙愿已成。此后纵使余火燃尽，破局之名亦永存卷中。','Nine fights cleared. Your victory is secure.'):t('强续一手，再添一次弃牌；若能偿清，基础赏赐尽数翻倍。','Gain a hand and a discard. Double base reward on success.'),640,418,21,bone,782)
  const cost=risk()
  txt(end?t('留步拍卖行，直面账额无休止攀升的永夜。','Stay for the auction and face rising targets.'):t('若仍未能偿清，抵偿的代价亦将翻倍。此刻定算需付 ','Missing again doubles the shortfall. Settle now for ')+cost+' E',640,465,19,red,789)
  if(!end&&cost>r.cash+Math.max(0,r.limit-r.debt))txt(t('余火不济，烬痕将破上限。此刻定算，唯余灰烬。','Settling now will extinguish this run.'),640,508,17,red,710)
  btn(end?'vcash':'vsettle',end?t('封卷破局','Cash out'):t('即刻定算','Settle now'),462,578,280,'blue',73)
  btn(end?'vmore':'vstand',end?t('踏入永夜','Continue'):t('再搏一手','Take the risk'),813,578,280,'red',73)
 }
 function deckView(){
  cover(t('整副牌组','Full deck'),F.name(48+r.deck)+'   ·   '+r.cards.length+t(' 张   /   待摸 ',' cards   /   Draw ')+r.draw,1124,642)
  const a=r.cards.slice().sort((a,b)=>a[1]-b[1]||a[2]-b[2]||a[0]-b[0]),lim=Math.ceil(a.length/52)
  for(let [i,c] of a.slice(offset*52,offset*52+52).entries()){
   const x=177+i%13*77,y=231+110*Math.floor(i/13),id=face(c),k='vface'+i
   if(r.hand.includes(c[0]))aura(x,y,71,'#fbad4589')
   const thumbKey=[id,wallet.active].join('/')
   let image=I['print'+(id*3)]
   if(!assets.ready(assets.faceKeys(id,wallet.active,wallet.active?null:0)))continue
   if(wallet.active){
    if(!deckThumbs.has(thumbKey)){
     if(deckThumbs.size>=104)deckThumbs.delete(deckThumbs.keys().next().value)
     deckThumbs.set(thumbKey,portrait(id,92,0)(0,0,0))
    }
    image=deckThumbs.get(thumbKey)
   }
   g.drawImage(decorate(image,c,warn(c)),x-33,y-49,66,99)
   if(hover===k||r.hand.includes(c[0]))gem(x,y+49,6)
   hit(k,label(id)+' · '+F.seal(c[3]),x,y,74,107)
  }
  const c=a[offset*52+(hover.startsWith('vface')?+hover.slice(5):picker)]
  if(c)txt([label(face(c)),F.seal(c[3]),F.effect(c[3]),warn(c),r.hand.includes(c[0])?t('执于掌中','Held'):''].filter(Boolean).join('  /  '),640,644,17,gold,681)
  if(lim>1){link('vprev','‹  '+(offset+1)+' / '+lim,192,640,101,54,19);link('vnext','›',1080,640,95,55,28)}
 }
 function guide(){
  cover(t('牌 型  ·  光 值 与 倍 率','Hands  ·  Light and multiplier'),t('依当前契页与起手秘卷算定','Current tome and active page bonuses'),944,588)
  for(let [i,[l,c,m]] of r.levels.entries()){
   let x=360+(i%3)*280,y=242+Math.floor(i/3)*110
   txt(type(i)+'  Lv.'+l,x,y,21,bone,255);txt(c+'  ×  '+m,x,y+36,22,ice);rule(x,y+62,218,false)
  }
  const rules=[23,24,25,26].filter((p,i)=>r.rules&(1<<i)).map(id=>F.name(id))
  txt(rules.length?rules.join('   /   '):t('基本戒律   ·   同花、顺子须凑足五张','Five cards for ordinary straights and flushes'),640,585,20,gold,820)
 }
 // The deployed rules (v0.3, docs/RULES.md) have no resonance, Raven, Last Stand or endless night, and their own Embers
 // and Debt numbers: their guide is its own.
 const deployedGuide=()=>[
   [t('出牌','Play'),t('择取 1 至 5 张。光值乘倍率，再受守窗人戒律约束。定算前即可窥见本手得分。','Choose 1–5 cards. Preview light × mult under the Warden\'s rule before playing.')],
   [t('余火','Fire'),t('添火每次使本手倍率 +3，每手至多三次（耗 2、3、4 余火）。增弃耗 3 余火每场两次，续手耗 5 余火每场一次。','Stoke for +3 mult this play, up to three times (2, 3, 4 fire). An extra discard costs 3, twice a fight; an extra hand 5, once a fight.')],
   [t('火息','Interest'),t('渡过一关后，每存有 10 余火再得 1 点，至多 3 点。','After a clear, 1 more fire per 10 held, at most 3.')],
   [t('烬痕','Marks'),t('余火不济时可向长夜借火，差额烙为烬痕，上限 15。每场启幕增加 ⌈烬痕 ÷ 5⌉。5 层起目标 +10%，10 层起 +25% 且一张牌失光。拍卖行中 1 余火可涤去 1 层。','Short of fire, you borrow: the gap becomes marks, at most 15. Each fight adds ⌈marks ÷ 5⌉. From 5 marks targets rise 10%; from 10, 25% and a card is tainted. At auction, 1 fire clears 1 mark.')],
   [t('本命契页','Ledger cards'),t('至多携三张入局；每带一张，所有目标 +5%。若身负烬痕破局，封赏将降一档。','Bring up to three; each raises every target by 5%. A clear with marks left drops the reward one tier.')],
   [t('链上','On chain'),t('链上对局由种子抽出本局委托：九场全过即得这张本命契页。残卷记上链后，由合约重放验证。','A run on chain draws its commission from the seed: clear all nine fights to earn that Ledger card. The recorded tape is replayed by the contract.')],
   [t('键位','Keys'),t('1–8 择牌，Enter 出牌，D 弃牌，S 添火，R / T 理牌，I 鉴牌，Esc 返回。','1–8 pick, Enter play, D discard, S stoke, R / T sort, I inspect, Esc back.')]]
 function help(){
  if(deployed())return helpLines(t('经 典 手 记','Classic notes'),t('三夜九场   ·   第九场后终局','Three nights, nine fights. The run ends after the ninth.'),deployedGuide())
  const lines=[
   [t('出牌','Play'),t('择取 1 至 5 张。光值乘倍率，再计入咒印。定算前即可窥见本手得分。','Choose 1–5 cards. Preview light × mult after curses before playing.')],
   [t('余火','Fire'),t('添火为下一手加 3 倍率，至多三次。增弃可买一次弃牌，续手每场限一次。','Stoke up to 3 times for +3 mult each. Buy discards, or one extra hand per fight.')],
   [t('烬痕','Marks'),t('余火每欠 1 点，便烙下 1 层烬痕。下场蔓延后，5 层或 10 层使目标提高 10% 或 25%。','Each missing fire leaves a mark. After growth, 5 or 10 marks raise targets by 10% or 25%.')],
   [t('失光','Taint'),t('启幕时烬痕满 10 层，一张手牌将失去基础光值。失光不损印记与契页之力。','Starting with 10+ marks taints a card. Only base light is lost. Seals and pages still work.')],
   [t('共鸣','Resonance'),t('同契之页可增幅本命契页。契页自左向右依序显效，拍卖行中可调换次序。','Related pages strengthen cores. Resolve left to right. Rearrange at auction.')],
   [t('鸦面藏家','Raven Hoarder'),t('藏家必攫走未售最贵重的契页。在守窗人战中，其收走的每页皆化作一道咒印。','The Raven takes the priciest unsold page each auction. Each curses the next Warden fight.')],
   [t('键位','Keys'),t('1–8 择牌，Enter 出牌，D 弃牌，S 添火，R / T 理牌，I 鉴牌，Esc 返回。','1–8 pick, Enter play, D discard, S stoke, R / T sort, I inspect, Esc back.')]]
  helpLines(t('长 夜 手 记','Field notes'),t('三夜九场   ·   第九场封卷或步入永夜','Three nights, nine fights. Cash out or go endless.'),lines)
 }
 function helpLines(title,sub,lines){
  cover(title,sub,1064,645)
  for(let [j,[name,body]] of lines.entries()){
   const y=184+j*63
   txt(name,213,y,20,gold,143);prose(body,704,y,834,18,bone,23,2)
   rule(640,y+37,936,false)
  }
  for(let j=1;j<=4;j++){let x=236+242*(j-1);stamp(j,x-63,627,19);txt(F.seal(j),x+10,628,17,sealColors[j],128)}
 }
 function threat(){
  const nxt=r.phase===1&&r.fight%3===2?{...r,fight:r.fight+1}:r
  const f=warden(nxt),p=rival(),future=r.phase===1&&p>=0?r.offers[p][0]:null
  cover(t('今夜的守窗人','Warden of this night'),F.name(f),922,596)
  emblem(f,640,278,72);prose(F.desc(f),640,390,818,20,bone,26,2)
  rule(640,440,624)
  let a=r.rival.concat(future===null?[]:[future])
  if(!a.length)txt(t('鸦面藏家的书架尚且空空如也','The Raven’s shelves are empty.'),640,524,19,pale)
  for(let [j,id] of a.entries()){
   const x=640+(j-(a.length-1)/2)*274
   emblem(id,x,503,35,red);txt(F.name(id)+(j===r.rival.length?t(' · 即将攫走',' · Next'):''),x,566,18,bone,251)
   txt(F.curse(id,a),x,601,17,red,259)
  }
 }
 function finances(){
  cover(t('余火与烬痕','Fire & Cinder Marks'),r.cash+' E     ·     '+t('烬痕 ','Marks ')+r.debt+' / '+r.limit,821,518)
  const interest=Math.ceil(r.debt/(r.rate>=3?3:5))
  txt(interest?t('下场启幕，烬痕将蔓延 ','At the next fight, marks grow by ')+interest+t(' 层',''):t('余火安稳，身无烬痕','No Cinder Marks'),640,294,23,bone,711)
  txt(t('烬痕满 5 层，目标 +10%；满 10 层，目标 +25%，且一张牌失去基础光值。','5 marks raise the target by 10%. 10 marks raise it by 25% and taint a card.'),640,341,18,pale,741)
  txt(t('定算未达标时须依差额比例支付余火，至多 30。燃魂一搏后翻倍。','A shortfall costs up to 30 fire. Double after taking a last stand.'),640,391,18,red,743)
  txt(t('余火不济时，每欠 1 点便烙下 1 层烬痕。每场蔓延 ','One mark per missing fire. Growth each fight ')+(r.rate>=3?'1/3':'1/5')+t('，向上取整。',' rounded up.'),640,257,17,pale,736)
  if(r.phase===1&&r.cash&&r.debt){
    txt(t('1 点余火可涤去 1 层烬痕','Spend 1 fire per mark'),640,441,18,gold)
    btn('vone',t('涤去 1 层','Clear 1'),481,505,195,'blue',63)
    btn('vall',t('涤去 ','Clear ')+Math.min(r.cash,r.debt),797,505,238,'red',63)
  }else txt(r.phase===0?t('拍卖行中，1 点余火可涤去 1 层烬痕','At auction, spend 1 fire per mark'):r.debt?t('余火不足','Not enough fire'):t('身无烬痕','No marks'),640,511,20,gold)
 }
 function confirm(){
  const a=ask
  const title=a.start?t('另启长夜','Start again'):a.exit?t('封存残卷','Concede'):t('燃尽余火','Burn the last fire')
  cover(title,'',780,424)
  const message=a.start?t('另启长夜将覆写未尽的长夜存档，经典快局不受波及。','Replace your ongoing Nocturne save? Classic practice stays intact.'):a.exit?t('封存后唯可重演，再难续写此局。','The run will become a read-only tape.'):t('此番耗费 ','Cost ')+a.cost+' E    ·    '+t('烬痕 +','Marks +')+(a.cost-r.cash)
  prose(message,640,328,679,21,bone,31,3)
  if(a.bytes)txt(t('耗后烬痕  ','Marks after use ')+(r.debt+a.cost-r.cash)+' / '+r.limit,640,393,19,red)
  btn('vclose2',t('罢手','Cancel'),482,488,192,'blue',65);btn('vok',t('决意','Confirm'),792,488,203,'red',65)
 }
 function pause(){
  cover(t('长夜契约','Nocturne'),(today?today+' UTC   ·   ':'')+readable()+'   ·   '+F.name(48+r.deck),826,539)
  txt(t('本局至强一手   ','Best hand   ')+(r.best?type(r.bestType)+'  '+fmt(r.best):'—'),640,278,23,bone)
  txt(t('若浏览器允许，行迹将自动铭刻于此设备。','Saved locally when browser storage is available.'),640,331,17,pale,686)
  btn('vclose2',t('续行','Continue'),484,415,252,'red',69)
  btn('vhome',t('重返主厅','Return to hall'),793,415,252,'blue',69)
  link('vexport',t('拓印重放码','Replay code'),471,531,226,72,20)
  link('vquit',t('终结此局','Concede'),798,531,215,72,20)
 }

 function archive(){
  base(t('命 运 残 卷','Fate tapes'))
  txt(t('本机至强一手 ','Local best hand ')+fmt(marks.best)+'    /    '+t('最远行至 ','Farthest ')+marks.furthest+t(' 场    /    今日之最 ',' fights    /    Daily best ')+fmt(marks.dates[VM.day()]||0),640,126,20,ice,1100)
  if(!memo.length){emblem(63,640,304,100);txt(t('渡尽第一局后，可来此重温每一步行迹。','Finish a run to revisit it here.'),640,470,23,bone)}
  for(let [j,a] of memo.entries()){
   let x=382+(j%2)*518,y=219+106*Math.floor(j/2)
   let [fight,rate,deck,,best,total]=a.stats
   rim(x,y-45,491,91,hover==='vrewind'+j);emblem(48+deck,x-185,y,29)
   txt(F.name(48+deck)+'   ·   '+(a.day||t('重度 ','Difficulty ')+(rate+1)),x-132,y-16,19,gold,325,'left')
   txt(t('第 ','Fight ')+(fight+1)+t(' 场   /   峰值 ','   /   Peak ')+fmt(best)+'   /   '+fmt(total),x-132,y+17,17,bone,315,'left')
   txt('›',x+208,y,30,gold);hit('vrewind'+j,t('重演','Replay')+' '+(j+1),x,y,487,88)
  }
  btn('vimport',t('纳入重放码','Import replay code'),640,657,300,'blue',68,21)
 }
 function replay(code){
  if(!VM.loaded){VM.ready().then(()=>replay(code),()=>flash(t('引擎载入失败，请刷新重试。','The engine did not load. Please reload.'),3800));return}
  try{
   const [tag,key,hash]=code.trim().split('.')
   if(tag!=='EN4'||!/^[0-9a-f]{64}$/.test(hash))throw Error()
   const a=VM.unpack(key),end=VM.resolve(a),fr=VM.index(a)
   if(end.error||end.hash!==hash)throw Error()
   frames=fr;view='desk';sheet='';tape=a;cursor=0;fx=null;today='';seek(0)
  }catch{flash(t('重放码残缺，或定算哈希不符。','Invalid replay or mismatched hash.'))}
 }
 function seek(d){
  cursor=Math.max(0,Math.min(frames.length-1,cursor+d));r=VM.resolve(tape.slice(0,frames[cursor]))
  picked=[];probe=null;hover='';src=[];turnMap.clear();fxLast=null;dawn=now-1000
 }
 function transport(){
  hits=[]
  fade(0,579,1280,141,['transparent','#060918fa','#060918'],true)
  rect(0,636,1280,84,'#080818')
  const op=cursor?tape[frames[cursor-1]]:0
  let desc=({0:t('启幕','Start'),1:t('出牌','Play'),2:t('弃置','Discard'),3:t('添火','Stoke'),4:t('增弃','Extra discard'),5:t('续手','Hand'),6:t('秘术','Arcana'),7:t('燃魂一搏','Stand'),8:t('定算','Settle'),16:t('购入','Buy'),17:t('典当','Sell'),18:t('更易','Reroll'),19:t('易位','Move'),20:t('涤痕','Cleanse'),21:t('下一场','Advance'),22:t('择取','Pick'),23:t('舍弃','Pass'),24:t('永夜','Endless'),25:t('封卷','Cash out'),48:t('终局','End')})[op]
  const hand=r.events.find(e=>e[0]===6)
  if(hand)desc+='   '+type(hand[1])+'  +'+fmt(hand[4])
  link('vback','‹  '+t('残卷','Tapes'),101,675,169,63,19)
  btn('vstepback','‹',322,675,109,'blue',64,30)
  txt(cursor+' / '+(frames.length-1)+'    ·    '+desc,619,676,20,gold,454)
  btn('vstep','›',909,675,110,'blue',64,30)
  btn('vlast',t('末步','Last'),1113,675,152,'plain',64)
 }
 function codeBox(out){
  if(native)return
  const d=document.createElement('dialog'),title=document.createElement('h3'),box=document.createElement('textarea'),ok=document.createElement('button'),cancel=document.createElement('button')
  d.className='nightcode';title.textContent=out?t('拓印本局重放码','Copy replay code'):t('贴入重放码','Paste replay code')
  box.setAttribute('aria-label',title.textContent);box.spellcheck=false;box.maxLength=44000;box.readOnly=out
  if(out)box.value='EN4.'+VM.pack(tape)+'.'+r.hash
  ok.textContent=out?t('拓印','Copy'):t('重演','Replay');cancel.textContent=t('掩卷','Close')
  ok.onclick=async()=>{
    if(out){
     box.select()
     try{await navigator.clipboard.writeText(box.value);ok.textContent=t('已拓印','Copied')}
     catch{ok.textContent=t('请手动拓印','Copy selection')}
    }else{d.close();replay(box.value)}
  }
  cancel.onclick=()=>d.close();d.onclose=()=>d.remove();d.onkeydown=e=>e.stopPropagation()
  d.append(title,box,ok,cancel);document.body.append(d);d.showModal();box.focus();box.select()
 }
 // The faces of the cards still in the deck, fetched quietly two at a time while a table is up, so
 // a card drawn into the hand is painted at once instead of arriving after it.
 let prefetching=0
 const pulsed=new Set()
 function prefetchFaces(){
  if(!r?.cards||prefetching>=2||typeof window==='undefined'||!window.fetch)return
  const style=wallet.active===0?wardrobe:null
  for(const c of r.cards){
   const keys=assets.faceKeys(face(c),wallet.active,style)
   if(assets.known(keys))continue
   prefetching++
   assets.want(keys).finally(()=>prefetching--)
   if(prefetching>=2)return
  }
 }
 function draw(){
  if(!sheet)focusToken=''
  if(view==='desk'||(view!=='start'&&view!=='book'&&view!=='history'))prefetchFaces()
  if(view==='start')startView()
  else if(view==='book')bookView()
  else if(view==='history')archive()
  else if(dialog==='inspect')chamber(r.draw)
  else{desk();vfx.draw()}
  if(sheet){switch(sheet){
   case 'help':help();break
   case 'menu':pause();break
   case 'guide':guide();break
   case 'money':finances();break
   case 'threat':threat();break
   case 'confirm':confirm();break
   case 'deck':deckView();break
   default:focusPage()
  }}else if(r?.pending&&!fx&&view==='desk')forced()
  if(frames)transport()
 }
 function back(){
  if(fx)return skip()
  if(sheet){sheet='';hover='';return}
  if(frames){frames=null;r=null;view='history';memo=read(archiveOf(mode),[]);return}
  if(view==='history'){view='start';return}
  if(view==='book'){if(sourceView==='hall')setScene('hall');else view=sourceView;return}
  if(view==='desk'&&r&&!r.status){
   if(r.pending)return
   if(picked.length){picked=[];preview();return}
   sheet='menu';return
  }
  setScene('hall')
 }
 function act(k){
  toast=''
  if(fx){if(k==='vskip')skip();return}
  if(k==='vback'||k==='vclose'||k==='vclose2')return back()
  if(frames){if(k==='vstep')seek(1);if(k==='vstepback')seek(-1);if(k==='vlast')seek(frames.length);return}
  if(k==='vhome'){setScene('hall');return}
  if(k==='vnew'){enter(false,mode==='duel'||mode==='tutorial'?'classic':mode);return}
  if(k==='vhistory'){view='history';memo=read(archiveOf(mode),[]);return}
  if(k==='vexport'||k==='vimport')return codeBox(k==='vexport')
  if(k.startsWith('vrewind')){let a=memo[+k.slice(7)];return replay('EN4.'+a.code+'.'+a.hash)}
  if(k==='vitemfocus'){if(!low&&now-flipAt>=1360)flipAt=now;return}
  if(k==='vhelp'){sheet='help';return}
  if(k==='vstart'&&mode==='chain'&&!chainOk)return flash(t('先连接钱包，并备好开局所需的 CKB','Connect a wallet with the CKB a run needs first'))
  if(k==='vday'||k==='vstart')return start(k==='vday'?'day':'free')
  if(k==='vresume')return recover()
  if(k==='vok'){
   if(ask.start)return launch(ask.start)
   if(ask.exit)return issue([48])
   return issue(ask.bytes)
  }
  if(k==='vbookopen'){sourceView=view;view='book';picker=division=edition=0;return}
  if(k==='vprev'||k==='vnext'){
   const d=k==='vprev'?-1:1
   if(sheet==='deck'){const n=Math.ceil(r.cards.length/52);offset=(offset+d+n)%n;picker=0}
   else deck=(deck+d+5)%5
   return
  }
  if(k.startsWith('vbook')){deck=+k.slice(5);return}
  if(k.startsWith('vrate')){rate=+k.slice(5);return}
  if(k.startsWith('vgear')){
   const v=+k.slice(5)
   if(mode==='chain'&&!load.includes(v)&&!pilgrim.owned(v))return flash(t('钱包里没有这张本命契页','This wallet holds no copy of that page'))
   if(load.includes(v))load=load.filter(p=>p!==v)
   else if(load.length<3)load.push(v)
   else return flash(t('已择三张，请先卸下一张再行更换。','Deselect one of the three first.'))
   audio('lower');return
  }
  if(k.startsWith('vchapter')){division=+k.slice(8);picker=0;edition=0;return}
  if(k.startsWith('vtile')){picker=+k.slice(5);return}
  if(k.startsWith('ved')){edition=+k.slice(3);return}
  if(k==='vdetail'){prepareLens();sheet='detail';return}
  if(!r)return
  if(k==='vmenu'){sheet='menu';return}
  if(k==='vquit'){ask={exit:true};sheet='confirm';return}
  if(k==='vguide'){sheet='guide';return}
  if(k==='vcurse'||k==='vtarget'){sheet='threat';return}
  if(k==='vmoney'||k==='vrepay'){sheet='money';return}
  if(k==='vdeck'){sheet='deck';offset=picker=0;return}
  if(k.startsWith('vface')){picker=+k.slice(5);return}
  if(k.startsWith('vslot')){idx=+k.slice(5);sheet='slot';return}
  if(k.startsWith('vlot')){idx=+k.slice(4);sheet='lot';return}
  if(k.startsWith('varc')){arcSlot=+k.slice(4);sheet='arc';return}
  if(k==='vinspect')return examine(hover.startsWith('vhand')?+hover.slice(5):Math.max(0,list().findIndex(c=>c[0]===picked.at(-1))))
  if(k.startsWith('vhand'))return focus(list()[+k.slice(5)])
  if(k==='vrank'||k==='vsuit'){
   const a=list(),v=k==='vrank'?'rank':'suit'
   turnMap=new Map(a.map((c,i)=>[c[0],fan(i,a.length)]));turnAt=now
   sortMode=sortMode===v?'deal':v;save('handSort',sortMode);hover='';return
  }
  if(k==='vclear'){picked=[];preview();return}
  if(k==='vplay'||k==='vdiscard'){
   if(!picked.length)return flash(t('请先择牌','Choose cards first'))
   if(k==='vdiscard'&&!r.discards)return flash(t('已无弃牌之机','No discards left'))
   return issue([k==='vplay'?1:2,bits()])
  }
  if(k==='vstoke')return r.stokes<3?spend([3],r.stoke):flash(t('此手已三度添火','Stoke limit reached'))
  if(k==='vrake')return r.rakes?spend([4],r.rake):flash(t('本场增弃次数已尽','No extra discards left'))
  if(k==='vextra')return r.extra?spend([5],5):flash(t('本场已然续手','Extra hand already taken'))
  if(k==='vleft'||k==='vright')return issue([19,idx,idx+(k==='vleft'?-1:1)])
  if(k==='vsell')return issue([17,idx])
  if(k==='vbuy'){picker=0;return spend([16,idx],r.offers[idx][2])}
  if(k==='vreroll')return spend([18],r.reroll)
  if(k==='vone'||k==='vall')return issue([20,k==='vone'?1:Math.min(r.cash,r.debt,255)])
  if(k==='vleave')return issue([21])
  if(k.startsWith('vparam')){picker=0;return issue([6,arcSlot,bits(),+k.slice(6)])}
  if(k.startsWith('vitem')&&k!=='vitemfocus'){picker=+k.slice(5);return}
  if(k.startsWith('vpick'))return issue([22,+k.slice(5)])
  if(k==='vpass')return issue([23])
  if(k==='vstand'||k==='vsettle')return issue([k==='vstand'?7:8])
  if(k==='vmore'||k==='vcash')return issue([k==='vmore'?24:25])
 }
 function keys(e,k){
  if(k==='escape'){e.preventDefault();back();return}
  if(frames&&['arrowleft','arrowright'].includes(k)){e.preventDefault();seek(k==='arrowleft'?-1:1);return}
  if(k==='f'&&hits.some(h=>h.k==='vitemfocus')){e.preventDefault();act('vitemfocus');return}
  const button=e.target?.dataset?.k
  if(k==='enter'&&keyboard&&button&&!button.startsWith('vhand')&&hover===button)return
  if(k==='enter'&&fx){e.preventDefault();skip();return}
  if(sheet||view!=='desk'||frames||r.pending||fx)return
  const cmd=/^[1-8]$/.test(k)?'vhand'+(+k-1):({v:'lens',i:'vinspect',r:'vrank',t:'vsuit',d:'vdiscard',s:'vstoke',enter:'vplay','?':'vhelp'})[k]
  if(!cmd||!hits.some(h=>h.k===cmd))return
  e.preventDefault();keyboard=true
  if(cmd.startsWith('vhand'))shortcutFocus=cmd
  press(cmd)
 }
 return {draw,enter,open,issue,focus,examine,skip,act,keys,replay,chainRun,
   chainRecord:()=>pilgrim.record(chainCtx?.openTx),
   tutorial(){enter(false,'tutorial');launch('free')},
   archive(m='night'){enter(false,m);view='history';memo=read(archiveOf(m),[])},
   get mode(){return mode},hasSave:m=>!!read(slotOf(m),null),
   canOrbit:()=>view==='desk'&&!sheet&&!frames&&!fx&&!r?.pending&&!r?.status,
   previewLeaf:(id,a,b)=>foil(id,0,true,'preview',a,b),
   pool:()=>r&&view==='desk'?list().map(face):[],
   isSelected:i=>picked.includes(list()[i]?.[0]),
   toastY:()=>sheet?641:view==='desk'?320:612,
   get musicState(){
    // The engine settles before the last card resolves visually. Follow the visible frame.
    const x=fx?fx.old:r
    const inRun=!!x&&(view==='desk'||(view==='book'&&sourceView==='desk'))
    return {inRun,ended:inRun&&!!x.status,intermission:inRun&&!x.status&&x.phase===1}
   },
   get state(){return r},get tape(){return tape.slice()},get selected(){return picked.slice()},
   get probe(){return probe},get page(){return view},get sheet(){return sheet},get moving(){return !!fx},get replaying(){return !!frames}
 }
})()
