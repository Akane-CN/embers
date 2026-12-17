// A frame collects solid cards into one texture pass. Shadows and the tactile
// edge glints use the very same projected contour as the visible mesh.
let solids=[],stamps3=[]
function solidCard(o){
 const body=studio.card(o)
 body.opts=o;solids.push(body)
 return body
}
function castShadow(body){
 const {outline,opts:o,origin}=body
 const hot=o.hot||o.glow
 const elev=Math.min(115,Math.max(4,origin.z))
 const dy=elev*(.26+.18*Math.sin(lens[0])),dx=(o.x-640)*.00019*elev
 g.save()
 g.globalAlpha=o.opacity??1
 // A card close to the felt leaves a narrow contact line. In flight the
 // footprint diffuses, so its shadow cannot look like a second black card.
 const spread=sat01((elev-50)/61)
 enamel.glow(o.x+dx,o.y+dy,o.width*(.75+.19*spread),o.width*(.98+.26*spread),'#00040c',.64-.16*spread,o.roll||0)
 if(!o.moving&&spread<.95){
  g.save();g.globalAlpha*=.74*(1-spread)
  g.shadowColor='#00000bd8';g.shadowBlur=13
  studio.polygon(g,outline.map(([x,y])=>[x+dx*.6,y+dy*.47]),'#02040c80')
  g.restore()
 }
 g.shadowColor=hot?(o.glow?'#ffc05cbf':'#b0e3ffa0'):'#080808'
 g.shadowBlur=hot?15:8
 studio.polygon(g,outline,'#14111a',hot?o.glow?'#ffd776':'#d6ecff':'#130e0e',hot?2:1)
 g.restore()
}
function meshLight(body){
 const {outline,opts:o,normal}=body
 if(!o.hot&&!o.glow&&!o.big&&!o.moving)return
 g.save()
 g.beginPath();for(let p of outline)g.lineTo(...p)
 g.closePath();g.clip()
 const ny=normal.dot(studio.cam.position.clone().normalize())
 const u=o.x+o.width*Math.sin((o.turn||0)*3+.16+(o.roll||0)*2)*.78
 const q=g.createLinearGradient(u-o.width*.49,o.y-o.width*.21,u+o.width*.49,o.y+o.width*.21)
 q.addColorStop(0,'#ffcf8800');q.addColorStop(.45,'#ffebb219');q.addColorStop(.6,'#fff9e84b');q.addColorStop(.68,'#fff0c125');q.addColorStop(1,'#b0e5ff00')
 // Preserve painted faces. Silver highlights come from the masks in the print itself.
 g.globalAlpha=wallet.active===4&&!body.rear?0:(.19+.61*(1-Math.abs(ny)))*(o.opacity??1)
 g.globalCompositeOperation='screen';g.fillStyle=q;g.fillRect(0,0,1280,720)
 g.restore()
}
function flushCards(){
 if(!solids.length)return
 const layers=[]
 for(const body of solids){
  castShadow(body)
  layers.push(body.rim,body.mat)
 }
 studio.flush(g,layers)
 for(const b of solids)meshLight(b)
 solids=[]
}
function handSolid(o){
 const {x,y,angle,w,c,hidden,sel,hot,u,age,i}=o
 let d=sat01(u),a=Math.sin(Math.PI*d)
 const {focus:f,selected:k,yaw,tip}=o.pose
 const roll=angle+(1-d)*.43
 const time=low?0:Math.sin(now*.00165+i*.48)*.012
 const tilt=low?.26:(lens[0]*.72-.16+(tip*.18-.01*(1-f))+time-.18*a)
 const bend=low?0:(.018+.033*k+a*.11+f*.04)
 const rise=low?0:Math.sin(Math.PI*sat01(age/244))
 let width=w*d+95*(1-d),cx=x*d+pileSpot[0]*(1-d),cy=y*d+pileSpot[1]*(1-d)-a*108
 const z=58+(.5*i)+32*k+27*f+a*146+rise*15
 const turn=(1-d)*Math.PI+yaw*.25
 if(d===0)return
 const live=!hidden&&!low&&f>.035
 const img=hidden?null:o.print?o.print(live,yaw,tip,f):handImage(c,live,yaw,tip,f)
 // A face still on its way shows the card's back, never a blank white card.
 let obj=solidCard({x:cx,y:cy,width,z,turn,roll,bend,tilt,back:hidden||!img,img,hot,glow:sel,moving:d<1,live})
 return obj
}
function hands3(rest){
 for(let o of rest.sort((a,b)=>layerOf(a)-layerOf(b))){
  if(o.sel&&s.burn&&!low)aura(o.x,o.y+36,143,'#ff6412aa')
  o.model=handSolid(o)
 }
 flushCards()
 for(const o of rest){
  if(!o.model||o.u<1)continue
  const {i,j,x,y,angle,c,sel,w,age}=o
  if(sel){
   if(!low){
    g.save();studio.polygon(g,o.model.outline);g.clip();g.translate(x,y);g.rotate(angle)
    if(age<360)edgeFlash(w,age/360,s.burn?'#ff6930':gold)
    if(s.burn){hearth(0,94,120,now*.0013);edgeHeat(w,now,c)}
    g.restore()
   }
   indexTab(o,j+1,true,score(s,s.pick)?.use?.includes(c)?'#ffd389':'#aab3bf')
  }else if(!motion)indexTab(o,i+1,false,pale)
 }
}
function flight3(c,x,y,scale,theta,hidden,u,use,play,ash){
 const arc=Math.sin(u*Math.PI),turn=hidden?Math.PI*(1-sat01(u/.68)):0
 const face=!hidden||low||u>=.34,img=face?handImage(c,false):null
 solidCard({x,y,width:scale,z:45+arc*152,roll:theta,tilt:.24+arc*.61+(.32*(lens[0]-.8)),bend:arc*.15+.025,
  turn:low?0:turn+(ash?.95:play?.17:1.29)*arc,back:!face||!img,img,
  glow:use&&face,moving:true,opacity:g.globalAlpha})
}
function deskHUD(v,goal,rolling,r,tut,curse,ci,total,resolving,elapsed,strike){
 chamber()
 g.save();g.globalCompositeOperation='screen'
 tracer(640,92,108,curse?'#edafff':'#bbddff',.52,low?0:now*.00006)
 aura(640,87,151,curse?'#991dfa73':'#489fff56');g.restore()
 g.save();g.translate(strike*6*Math.sin(elapsed*.1),strike*5)
 art(curse?'veil':['gate','monk','saint'][r],640,74+(low?0:rune()*2),244,163)
 if(strike)aura(640,92,140,'rgba(255,181,89,'+strike+')');g.restore()
 lightMeter(v,goal,rolling)
 statCard(339,62,224,150,false);statCard(941,62,224,150,!!v)
 art('fire',273,95,41,41,1,true);txt(t('余火','Fire'),318,95,17,pale);txt(s.e+' E',389,95,27,gold,86)
 rule(339,118,170,false)
 txt(t('出牌  ','Play  ')+s.hands,291,140,19,bone,84)
 txt(t('弃置  ','Discard  ')+s.dis,386,140,19,ice,83)
 if(!tut){
  link('extra',t('续手 5E','Hand 5E'),291,179,91,45,16)
  link('stoke',t('增弃 3E','Discard +1 3E'),387,179,91,45,16)
 }else txt(t('指引限定资材','Tutorial limits'),339,179,16,gold)
 const preview=resolving&&(motion.shown||elapsed>=motion.countAt)?motion.score:v
 txt(preview?.hidden?t('暗牌','Veiled'):preview?type(preview.t):t('本手预估','Preview'),941,92,20,gold)
 txt(!preview?'—':preview.hidden?'?  ×  ?':preview.base+'  ×  '+preview.m+(preview.factor===2?'  ×  2':''),941,119,19,bone,184)
 txt(preview?.hidden?'?':preview?.pts??0,941,151,33,'#ffdc89',192,'center',true)
 let gap=goal-s.pts-(preview?.pts||0)
 txt(preview?.hidden?t('出牌后显容','Revealed on play'):gap>0?t('尚欠 ','Need ')+gap:t('此手可渡关','Will clear'),941,185,16,gap<=0?'#95f7d6':pale)
 if(!motion){
  btn('byRank',t('依点数理牌','By rank'),884,245,119,sortMode==='rank'?'red':'plain',46,17)
  btn('bySuit',t('依花色理牌','By suit'),1005,245,119,sortMode==='suit'?'red':'plain',46,17)
 }
 const gs=[...s.gear,...Array(s.prayer).fill(3),...(s.vow?[5]:[])]
 gs.forEach((j,i)=>{let x=242+i*44;art(items[j],x,244,39,39,1,hover==='info'+i||v?.fx?.some(a=>a[0]===j));hit('info'+i,item(j),x,244,44,50)})
 if(!gs.length&&!resolving){fade(237,226,199,34,['transparent','#0a0e17c0','transparent']);txt(t('已择  ','Picked  ')+s.pick.length+'  /  5',338,244,17,bone)}
 const ddx=Math.min(1200,pileSpot[0]),ddy=pileSpot[1]+(s.deck.length*.53)+83
 fade(ddx-71,ddy-19,142,38,['transparent','#09090ce0','#080811e0','transparent'])
 const caption=t('牌库  ','Deck  ')+s.deck.length
 txt(caption,ddx,ddy,18,hover==='deck'?'white':gold,109)
 if(hover==='deck')rule(ddx,ddy+16,98,false)
 const top=pileSpot[1]-74,bottom=ddy+22
 const left=Math.max(1112,ddx-64),right=ddx+64
 hit('deck',caption,(left+right)/2,(top+bottom)/2,right-left,bottom-top)
}

let loupe=null
function examine(which){
 if(screen==='night'){night.examine(which);return}
 if(!s?.hand?.length||screen!=='board'||motion)return
 const i=(which+s.hand.length)%s.hand.length
 const c=shownHand()[i],blind=s.dark.includes(c)
 loupe={i,c,blind,yaw:-.28,tip:.115,from:-.28,target:-.28,opened:now,turned:-10000,
  manual:false,drag:null,paint:blind?null:portrait(c,464,wardrobe)}
 pop('inspect');audio('swish',1.1)
}
function flipOver(){
 const q=loupe
 q.manual=true;q.from=q.yaw;q.target=Math.round(q.yaw/Math.PI)*Math.PI+Math.PI
 q.turned=now;q.tip=.08;q.drag=null
 audio('swish')
}
function inspection(){
 const q=loupe,age=now-q.opened,p=low?1:easeOut(age/320)
 if(!q.manual&&!low){
  q.yaw=-.12+.52*Math.sin(age*.00145-.31)
  q.tip=.26*Math.cos(age*.0012)
 }
 if(q.turned>=0){
  const u=low?1:sat01((now-q.turned)/480)
  q.yaw=q.from+(q.target-q.from)*(u*u*(3-2*u))
  if(u===1)q.turned=-10000
 }
 const u=Math.sin(q.yaw),v=Math.sin(q.tip),z=low?0:Math.sin(age*.0027)*4
 const n=q.i+1
 rect(0,0,1280,720,'#030611b0')
 const col=q.blind?'#f6cf89':colors[U(q.c)]
 g.save();g.globalCompositeOperation='lighter'
 aura(640,337,389,col+'31')
 tracer(640,334,244,col,.28,low?0:age*.000096,24)
 tracer(640,334,300,gold,.24,low?0:-age*.000061,24);g.restore()
 g.save();g.translate(640,602);g.scale(1,.14)
 aura(0,0,243,col+'90');tracer(0,0,169,col,.75,q.yaw);g.restore()
 let img=q.blind?null:q.paint(sat01(.5+u)*2-1,sat01(.5+v*1.2)*2-1,separation/100)
 let o=solidCard({x:640,y:326+z+24*(1-p),width:214+121*p,z:220,turn:q.yaw,tilt:q.tip,
  roll:.022*u,bend:.012*Math.cos(q.yaw),img,back:q.blind,big:true,live:true})
 flushCards()
 const side=q.blind||o.rear
 let title=q.blind?t('暗牌','Veiled'):en?label(q.c):CATALOG[q.c].title
 txt(t('手牌','Hand')+'   '+n+'  /  '+(q.total||s.hand.length),240,210,19,pale)
 rule(240,240,216)
 txt(title,240,289,38,bone,288,'center',true)
 txt(q.blind?t('定算时显容','Reveal on play'):label(q.c)+'   ·   '+skinName(wallet.active),240,345,19,col,279)
 if(q.note)prose(q.note,240,387,315,17,gold,24,2)
 link('inspectPrev','‹   '+t('上一张','Previous'),240,455,180,70,22)
 txt(side?t('牌背','Back'):t('牌面','Face'),1040,210,20,col)
 rule(1040,240,216)
 txt(t('拖动卡牌旋动鉴赏','Drag to rotate'),1040,289,27,bone,310)
 txt(t('左右键易牌   ·   F 翻面','← →  Browse   ·   F  Flip'),1040,340,18,pale,282)
 link('inspectNext',t('下一张','Next')+'   ›',1040,455,180,70,22)
 hit('turnSurface',t('拖动旋动，轻点翻面','Drag to orbit, click to flip'),640,325,480,574)
 btn('flip',t('翻　面','Flip'),524,660,184,'blue',64)
 btn('cancel',t('重返牌桌','Back to table'),756,660,227,'red',64)
}
function inspectPoint(e){
 const r=e.currentTarget.getBoundingClientRect()
 return [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]
}
function bindRotate(el){
 let suppress=false
 el.style.touchAction='none';el.style.cursor='grab'
 el.onpointerdown=e=>{
  if(!loupe||loupe.drag||e.button!==0)return
  el.setPointerCapture(e.pointerId)
  const [x,y]=inspectPoint(e)
  loupe.drag={x,y,a:loupe.yaw,b:loupe.tip,id:e.pointerId}
  loupe.manual=true;loupe.turned=-10000;suppress=false
 }
 el.onpointermove=e=>{
  const d=loupe?.drag
  if(!d||d.id!==e.pointerId)return
  const [x,y]=inspectPoint(e)
  if(Math.abs(x-d.x)+Math.abs(y-d.y)>.015)suppress=true
  loupe.yaw=d.a+(x-d.x)*6.28;loupe.tip=Math.max(-.85,Math.min(.85,d.b+2.45*(y-d.y)))
 }
 el.onpointerup=el.onpointercancel=e=>{if(loupe?.drag?.id===e.pointerId)loupe.drag=null}
 el.onclick=e=>{if(!suppress||e.detail===0)flipOver();suppress=false}
}
