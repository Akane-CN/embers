// Stage drawing uses 1280 x 720 coordinates, shared with the input overlay.
const sat01=x=>Math.max(0,Math.min(1,x)),easeOut=x=>1-(1-sat01(x))**3
function tracer(x,y,r,color,opacity=1,angle=0,n=16){
 g.save();g.translate(x,y);g.rotate(angle);g.globalAlpha*=opacity;g.strokeStyle=color;g.lineWidth=.86
 for(let R of [r*.8,r*.92,r,r*1.025]){g.beginPath();g.arc(0,0,R,0,Math.PI*2);g.stroke()}
 for(let i=0;i<n;i++){
  g.rotate(Math.PI*2/n);g.beginPath();g.moveTo(0,-r*.42)
  g.quadraticCurveTo(r*.31,-r*.73,0,-r*.91);g.quadraticCurveTo(-r*.31,-r*.73,0,-r*.42)
  g.moveTo(0,-r*.91);g.lineTo(0,-r*1.08);g.stroke()
  if(!(i%2))gem(0,-r,3.7,color)
 }
 g.restore()
}
function rim(...args){enamel.casing(...args)}
function statCard(...args){enamel.casing(...args)}
function lightMeter(v,goal,rolling){
 let x=478,y=166,w=324,n=Math.min(1,(s.pts+rolling)/goal)
 fade(408,114,464,78,['transparent','#060c18de','#080c15f7','#060c18de','transparent'])
 txt(boss(s.room),556,142,24,bone,155);gem(640,142,4)
 txt(Math.min(999999,s.pts+rolling)+'   /   '+goal,722,142,22,gold,144)
 rect(x-2,y-2,w+4,15,'#cc9f66');rect(x,y,w,11,'#080e21')
 if(v?.pts&&!motion){g.save();g.globalAlpha=.46+.12*(low?0:rune());rect(x+1,y+1,Math.min(1,(s.pts+v.pts)/goal)*(w-2),9,'#ffd688');g.restore()}
 if(n>0){fade(x+1,y+1,n*(w-2),9,['#e17229','#ffbd58','#fff7a7']);aura(x+n*w,y+5,23,'#ffdb7aaa')}
 for(let i=1;i<10;i++)rect(x+i*w/10,y+1,1,9,'#04071f8c')
 gem(x-1,y+5,8);gem(x+w+1,y+5,8)
}
function basePose(c,i,n){
 const next=fanPlace(i,n),old=oldFan.get(c)
 if(!old||low||motion)return next
 const q=easeOut((now-orderAt)/295)
 for(let k of ['x','y','angle'])next[k]=old[k]+(next[k]-old[k])*q
 return next
}
function cardInfo(c){
 if(s.dark.includes(c))return [t('暗牌','Veiled'),t('花色与点数隐于幕后','Suit and value hidden'),t('打出或弃置方显真容','Play or discard to reveal')]
 const j=s.pick.indexOf(c),full=j<0&&s.pick.length===5
 const list=j>=0?s.pick:full?[c]:[...s.pick,c],p=score(s,list)
 const title=label(c)+(en?'':'  ·  '+cardTitle(c))
 const caption=j>=0?t('第 '+(j+1)+' 张','Pick '+(j+1)):full?t('单张','Solo'):t('并入后','If picked')
 const sum=p.hidden?t('内含暗牌，定算时方显','Veiled hand, score hidden'):type(p.t)+'   '+p.base+' × '+p.m+(p.factor===2?' × 2':'')+' = '+p.pts
 const status=full?t('已择满 5 张','Hand full'):p.hidden?t('含暗牌','Veiled'):p.use.includes(c)?t('计分牌','Scores'):t('不计分','Not scoring')
 return [title,caption+'   ·   '+sum,t('面值 ','Value ')+V(c)+'    /    '+status+'    /    '+t('右键鉴牌','Right-click to view')]
}
function cardTip(c){
 const [title,sum,meta]=cardInfo(c),hidden=s.dark.includes(c)
 rim(640,198,346,114)
 if(!hidden)art(suit[U(c)],512,227,26,26)
 txt(title,hidden?640:655,227,22,gold,260,'center',true)
 rule(640,246,284,false)
 txt(sum,640,264,19,bone,323)
 txt(meta,640,289,16,pale,318)
}
function board(){
 const r=s.room,goal=goals[r],tut=s.mode==='tutorial',curse=r===2&&s.dark.length,ci=hover.startsWith('card')?+hover.slice(4):cardFocus
 const v=score(s,s.pick),fee=costs[s.burn],elapsed=motion?now-motion.start:0
 const resolving=motion?.act==='play',total=resolving?motion.score.pts:0
 const q=resolving&&low?1:resolving?sat01((elapsed-motion.impact)/480):0,rolling=Math.round(total*easeOut(q))
 const strike=low?0:Math.sin(Math.PI*sat01(q*1.6))*(1-q)
 deskHUD(v,goal,rolling,r,tut,curse,ci,total,resolving,elapsed,strike)
 let hint=tut?s.pts?t('打出留下的两张 9，结成对子。','Play the two nines for a pair.'):t('打出 4、5、6、7、8 之顺子，留存两张 9。','Play 4, 5, 6, 7, 8. Keep both nines.'):s.last?type(s.last.t)+'    '+handScore(s.last):t('择取 1 至 5 张牌，依择牌顺序定算','Choose 1–5 cards. Pick order matters.')
 if(s.burn)hint=t('本手添火倍率 +','Stoke mult +')+s.burn*3
 if(v?.fx?.length)hint=v.fx.map(([i,x])=>item(i)+' '+x).join('   /   ')
 if(v?.hidden)hint=t('暗牌将于出牌或弃置时揭晓','Play or discard to reveal')
 const hand=shownHand(),cc=hand[ci]
 if(cc!=null&&!motion){
  cardTip(cc)
  hint=''
 }
 if(hover==='byRank'||hover==='bySuit'){
  const rank=hover==='byRank'
  hint=sortMode===(rank?'rank':'suit')?t('再次轻点可复原发牌次序','Click again to restore deal order'):rank?t('A 至 2，保留择牌次序','Ace to two · pick order stays the same'):t('日轮、新月、荆棘、圣骸 · 同花色依点数排列','Sol, Luna, Spina, Ossa · by rank within each suit')
 }
 if(hover==='lens'||orbitDrag)hint=t('按住牌桌拖动可旋动视角，按 V 切换机位','Drag the table to orbit. Press V to switch views.')
 if(hover==='inspect')hint=t('右键或长按任意手牌，亦可按 I 细察牌面','Right-click or hold a card, or press I to inspect.')
 if(motion)hint=motion.caption
 if(resolving&&!low&&elapsed>=motion.countAt&&elapsed<motion.impact)hint=""
 if(hint)scoreRibbon(640,321,hint,gold,18)
 bar(modeText(s.mode)+'   /   '+t('试炼幕','Stage')+'   '+(r+1)+' / 3','exit')
 const moving=[],rest=[],index=ci,kept=hand.filter(c=>!s.pick.includes(c))
 const focus=motion?-1:index
 for(let [i,c] of hand.entries()){
  const j=s.pick.indexOf(c),sel=j>=0,hot=i===focus,hidden=s.dark.includes(c)
  const d=basePose(c,i,hand.length)
  const gap=motion?0:fanSpace(i,hand.length,focus,j=>s.pick.includes(hand[j]))
  if(motion&&!sel&&!low){
   const compact=fanPlace(kept.indexOf(c),kept.length)
   const t=easeOut((elapsed-motion.delay*(s.pick.length-1)-100)/300)
   for(let k of ['x','y','angle'])d[k]+=(compact[k]-d[k])*t
  }
  const age=now-(lifts[c]?.time??-5000)
  const side=0
  const pose=follow(c,hot,sel,gap+side)
  const {focus:f,selected:k,shift}=pose
  const x=d.x+shift,y=d.y-32*k-f*(23-15*k)
  const angle=d.angle*(1-f)*(1-.41*k)
  const w=134+f*(12-5*k)
  if(motion&&sel){moving.push({c,j,x,y,hidden,angle});continue}
  const idx=dealBatch.indexOf(c),u=low||motion||idx<0?1:sat01((now-dealStart-idx*48)/480)
  rest.push({c,i,j,x,y,angle,hot,w,hidden,sel,age,u,pose})
  // Stable, non-overlapping hit bands. Raising a card never moves a neighbour's target.
  const center=fanPlace(i,s.hand.length).x
  const left=i===0?center-76:center-56,right=i===s.hand.length-1?center+76:center+56
  hit('card'+i,(hidden?t('暗牌','Veiled'):label(c))+(sel?t(' 已择',' selected'):''),(left+right)/2,fanPlace(i,hand.length).y-23,right-left,248)
 }
 const active=rest.filter(o=>o.sel&&o.u===1).sort((a,b)=>a.j-b.j)
 if(!motion&&!low&&active.length>1){
  g.save();g.globalCompositeOperation='lighter'
  for(let i=1;i<active.length;i++){
   const p=active[i-1],q=active[i],start=p.x,end=q.x
   const mid=(start+end)*.5,top=Math.max(p.y,q.y)+146
   g.beginPath();g.moveTo(start,p.y+90);g.quadraticCurveTo(mid,top,end,q.y+90)
   g.strokeStyle=s.burn?'#ff7638bb':'#ffd0808f';g.lineWidth=1.5;g.stroke()

  }
  g.restore()
 }
 hands3(rest)
 if(!low&&!motion&&now-burnAt<535&&s.burn)ignite(active,(now-burnAt)/535)
 if(motion){
  if(resolving&&!low&&elapsed>=motion.countAt&&elapsed<motion.impact)links(motion,elapsed)
  for(let obj of moving.sort((a,b)=>a.j-b.j))fly(obj,motion,elapsed)
  flushCards()
  for(const badge of stamps3)discBadge(...badge)
  stamps3=[]
  countStage(motion,elapsed)
  if(resolving&&elapsed>=motion.impact){g.save();g.translate(0,87);burst(motion,elapsed-motion.impact);g.restore();lightMeter(v,goal,rolling)}
  commandRail()
  btn('fast',t('略过定算','Skip'),640,666,220,'red',65);return
 }
 commandRail()
 btn('discard',t('弃置','Discard')+'   D',382,666,194,s.dis&&s.pick.length?'blue':'dim',68)
 btn('play',t('出　牌','Play')+'   Enter',640,666,262,s.pick.length?'red':'dim',78,25)
 btn('burn',t('添火','Stoke')+'   '+(fee?fee+' E / +3×':'MAX')+'   S',914,666,237,fee&&s.e>=fee?'plain':'dim',68,19)
 link(tut?'reset':s.pages?'page':'clear',tut?t('重设指引','Reset'):s.pages?item(4)+' ×'+s.pages:t('撤选','Clear'),127,666,177,79,19)
 link('help',t('牌型录','Hands')+'  ?',1160,666,153,79,19)
}
let dealBatch=[],orderAt=-5000,dealStart=-5000,burnAt=-5000,oldFan=new Map()
function fanPlace(i,n){
 const d=i-(n-1)/2
 return {x:640+d*112,y:486+1.83*d*d,angle:d*.052}
}
function dealIn(cards,old=[]){
 poses.clear();orderAt=dealStart=now;burnAt=-5000
 dealBatch=shownHand().filter(c=>cards.includes(c))
 for(const [k,v] of painters)if(!s.hand.includes(v.id)||s.dark.includes(v.id))painters.delete(k)
 warmHand()
 oldFan=new Map(old.map((c,i)=>[c,fanPlace(i,old.length)]))
}
function edgeFlash(w,t,col){
 g.save();g.globalCompositeOperation='lighter'
 const h=w*1.5
 g.globalAlpha=(1-t)**1.45
 g.strokeStyle=col;g.lineWidth=2
 const a=11*easeOut(t)
 g.beginPath();g.roundRect(-w/2-a,-h/2-a,w+2*a,h+2*a,9);g.stroke()
 g.beginPath();g.roundRect(-w/2,-h/2,w,h,7);g.clip()
 const pos=-w+2*w*t,shine=g.createLinearGradient(pos-42,25,pos+42,-25)
 shine.addColorStop(0,'#ffe09800');shine.addColorStop(.5,'#ffe6b48c');shine.addColorStop(1,'#ffda8000')
 g.fillStyle=shine;g.fillRect(-w/2,-h/2,w,h);g.restore()
}
function ignite(cards,u){
 for(let {x,y} of cards)thread(278,101,x,y,u,'#ff932b',-50,.88)
}
function discBadge(x,y,n,col){
 g.save();g.beginPath();g.arc(x,y,14,0,Math.PI*2);g.fillStyle='#171324';g.fill();g.strokeStyle=col;g.lineWidth=1.5;g.stroke()
 txt(n,x,y,16,col,20,'center',true);g.restore()
}

// Pin the effect endpoints to the same coordinates as the scored cards.
function links(m,e){
 const v=m.score,spots=v.use.map(c=>640+(s.pick.indexOf(c)-(s.pick.length-1)/2)*104)
 const t=(e-m.countAt)/m.beat
 g.save();g.globalCompositeOperation='lighter'
 for(let i=0;i<spots.length;i++){
  if(i>t)break
  const x=spots[i],col=colors[U(v.use[i])]
  const strength=sat01(t-i)
  const y=249
  g.globalAlpha=.56+.4*(1-strength)
  aura(x,y,100,col+'a0')
  if(i<spots.length-1){
   const nx=x+(spots[i+1]-x)*strength
   g.strokeStyle=col;g.lineWidth=2.3
   for(let dy of [-1,1]){
    g.beginPath();g.moveTo(x,y)
    g.quadraticCurveTo((x+nx)/2,y+dy*(v.t>=4?164:113),nx,y);g.stroke()
   }
  }
  if(v.t>=4){
   g.globalAlpha=.7*(1-sat01((e-m.impact+160)/160))
   fade(x-16,18,32,190,['#0000',col+'73','#0000'],false)
   tracer(x,y,66+strength*11,col,.54,now*.00075,8)
  }
 }
 g.restore()
}
function countStage(m,elapsed){
 const n=Math.min(m.score.use.length,1+Math.floor((elapsed-m.countAt)/m.beat))
 if(low||m.act!=='play'||n<0||elapsed<m.countAt||elapsed>=m.impact)return
 const v=m.score
 const add=v.use.slice(0,n).reduce((a,c)=>a+V(c),0),full=n===v.use.length
 const subtotal=full?v.base:types[v.t][0]+add
 const mult=v.m*v.factor
 const pulse=1-sat01((elapsed-m.countAt-(n-1)*m.beat)/m.beat)
 g.save()
 fade(354,311,572,41,['transparent','#0a101b','#130e18','#0a101b','transparent'])
 txt(type(v.t),492,331,19,bone,119)
 txt(subtotal,590,331,23+pulse*6,'#9fdffd',72,'center',true)
 txt('×',644,331,21,bone)
 txt(mult,690,331,23,'#ffac77',65,'center',true)
 txt('=  '+Math.floor(subtotal*mult),781,331,22,gold,104,'center',true)
 g.restore()
}
function fly({c,j,x,y,hidden,angle},m,elapsed){
 const play=m.act==='play',ash=m.act==='page',k=m.score.use.indexOf(c),use=k>=0
 const u=low?0:sat01((elapsed-j*m.delay)/m.travel),v=easeOut(u)
 const w=low?0:sat01((elapsed-m.impact+153)/153)
 const ox=x,oy=y,tx=play?640+(j-(s.pick.length-1)/2)*104:ash?640:1178
 const showBack=hidden&&!low&&u<.34
 const ty=play?249:ash?250:325,accent=ash?'#ff8b36':play&&!showBack?colors[U(c)]:'#84c1ec'
 const past=elapsed-m.countAt-k*m.beat
 const trigger=!low&&play&&use&&past>=0&&!showBack
 const pulse=trigger?Math.sin(Math.PI*sat01(past/205)):0
 const path=q=>[ox+(tx-ox)*q,oy+(ty-oy)*q-Math.sin(Math.PI*q)*(play?64:117)]
 ;[x,y]=path(v)
 if(play){x+=(640-x)*w*w;y-=pulse*6+w*11}
 const scale=play?(1-w*w)*(134-49*v+pulse*6):134*(1-u**2*.96)
 if(scale<1)return
 g.save()
 if(u>0&&u<1&&!low){
  g.save();g.globalCompositeOperation='lighter'
  thread(ox,oy,tx,ty,u,accent,(ox<640?-1:1)*75,.8)
  g.restore()
 }
 if(!play)g.globalAlpha=1-u**4
 if(play&&u>.8&&!use&&elapsed>=m.countAt)g.globalAlpha=.46
 if(trigger)aura(x,y,99+pulse*45,accent+'cd')
 const theta=angle*(1-v)+(play?.12:ash?-.72:1.45)*Math.sin(Math.PI*u)
 flight3(c,x,y,scale,theta,hidden,u,trigger||low&&play&&use,play,ash)
 if(ash&&!low){g.save();g.translate(x,y);g.rotate(theta);hearth(0,35,scale,elapsed*.002);edgeHeat(scale,now,c);g.restore()}
 if(trigger&&w===0){
  if(past<255){
   g.save();g.globalCompositeOperation='lighter';let p=sat01(past/255)
   g.globalAlpha=1-p
   enamel.glint(x,y-62,81,(1-p)*.8)
   g.restore()
  }
  stamps3.push([x,y-47,'+'+V(c),'#ffe2a4'])
 }
 g.restore()
}
function burst(m,dt){
 const v=m.score,u=low?.5:sat01(dt/(m.time-m.impact))
 g.save()
 if(!low){
  const hue=v.t>=4?'#ffd37e':colors[U(v.use[0])]
  roseImpact(640,149,m.heavy?261:194,u,hue,m.heavy?.95:.74)
  thread(640,148,612,77,u,hue,-64,.8)
 }
 g.globalCompositeOperation='source-over'
 g.globalAlpha=low?1:sat01((1-u)*5)
 enamel.glow(640,151,324,106,'#040610',.95)
 txt(type(v.t),640,116,23,bone)
 txt('+'+v.pts,640,170,low?58:55+Math.sin(Math.PI*sat01(dt/260))*(m.heavy?23:12),'#ffdf95',384,'center',true)
 g.restore()
}
