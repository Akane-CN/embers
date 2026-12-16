let roomCache=null,tableAngle=read('tableAngle3',0),freeLens=null,orbitStart=-5000,orbitDrag=null,lightPins=[],pileSpot=[1140,400]
if(![0,1,2].includes(tableAngle))tableAngle=0
const lenses=[[.788,0],[.995,-.113],[.435,.038]]
let lens=lenses[tableAngle].slice(),pastLens=lens
function startOrbit(x,y,id){
 if((screen!=='board'&&!(screen==='night'&&night.canOrbit()))||dialog||motion||orbitDrag)return false
 orbitDrag={x,y,id,pose:lens.slice()}
 return true
}
function shiftOrbit(x,y,id){
 if(!orbitDrag||orbitDrag.id!==id||dialog||motion||(screen!=='board'&&!(screen==='night'&&night.canOrbit())))return
 const {x:x0,y:y0,pose}=orbitDrag
 if(Math.hypot(x-x0,y-y0)<3)return
 freeLens=[Math.max(.435,Math.min(.995,pose[0]+(y-y0)*.0026)),
           Math.max(-.14,Math.min(.14,pose[1]-(x-x0)*.00074))]
}
function endOrbit(id){
 if(orbitDrag?.id===id)orbitDrag=null
}
function cycleLens(){
 freeLens=null;orbitDrag=null
 pastLens=lens.slice();orbitStart=now;tableAngle=(tableAngle+1)%3;save('tableAngle3',tableAngle)
}
function invalidateRoom(){roomCache=null}
function prepareLens(){
 let t=low?1:sat01((now-orbitStart)/610);t=t*t*(3-2*t)
 const next=lenses[tableAngle]
 lens=freeLens||next.map((v,i)=>pastLens[i]+(v-pastLens[i])*t)
 studio.look(...lens)
}
function ellipse3(x,y,z,rx,ry,fill,stroke,line=.9,n=40){
 let pts=[]
 for(let j=0;j<n;j++){
  const a=j*Math.PI*2/n
  pts.push(studio.P(x+Math.cos(a)*rx,y+Math.sin(a)*ry,z))
 }
 studio.polygon(g,pts,fill,stroke,line)
}
function beam3(p,q,w,col){
 g.beginPath();g.strokeStyle=col;g.lineWidth=w;g.moveTo(...p);g.lineTo(...q);g.stroke()
}
function spindle(x,y,z,profile,stops,top,rim){
 const P=studio.P,first=profile[0],last=profile.at(-1)
 for(let i=1;i<profile.length;i++){
  let [h,r]=profile[i-1],[H,R]=profile[i],pts=[],p=P(x,y,h+z),s=Math.max(r,R)/studio.zoom(studio.V(x,y,h+z))
  let grad=g.createLinearGradient(p[0]-s,p[1],p[0]+s,p[1])
  stops.forEach((c,i)=>grad.addColorStop(i/(stops.length-1),c))
  const a=lens[1]
  for(let k=16;k<=32;k++)pts.push(P(x+r*Math.cos(a+k*.19635),y+r*Math.sin(a+k*.19635),z+h))
  let high=[]
  for(let k=32;k>=16;k--)high.push(P(x+R*Math.cos(a+k*.19635),y+R*Math.sin(a+k*.19635),z+H))
  studio.polygon(g,pts.concat(high),grad)
  if(R>r)ellipse3(x,y,z+H,R,R,top,rim,.7)
 }
 ellipse3(x,y,z+last[0],last[1],last[1],top,rim,1)
}
// A projected brass table, with a separate lighting pass for each painted votive.
function votive(side){
 const [px,py]=studio.P(side*634,212,0)
 const nightTable=screen==='night'
 const w=nightTable?112:141
 const h=w*(1.24+.28*Math.sin(lens[0]))
 const x=nightTable?side<0?Math.max(52,Math.min(60,px)):Math.min(1228,Math.max(1220,px)):side<0?Math.max(80,Math.min(115,px)):Math.min(1200,Math.max(1165,px))
 const y=Math.max(nightTable?214:248,Math.min(nightTable?237:274,py))
 const {glow}=enamel
 glow(x-side*19,y+7,w*.81,29,'#020203',.98)
 glow(x,y-3,w*.37,12,'#010204',1)
 g.save();g.translate(x,y);g.scale(-side,1)
 g.shadowColor='#00090eab';g.shadowBlur=11;g.shadowOffsetY=4
 g.drawImage(I.tallow,-w/2,-h,w,h)
 g.restore()
 for(const [a,b,st] of [[.536,.105,1],[.303,.33,.85],[.643,.499,.76]]){
  lightPins.push([x-side*(a-.5)*w,y-h*(1-b),w*st/118])
 }
}
function candlelight([x,y,r],i){
 const u=low?0:now*.001*(1+i*.024)+i*13.7
 const k=low?.53:.63+.12*Math.sin(u*6)+.143*Math.sin(12.9*u+4)+.076*Math.sin(u*23.8)
 g.save();g.globalCompositeOperation='screen'
 const sway=low?0:1.1*Math.sin(u*5.1)+.35*Math.cos(u*9)
 const {glow}=enamel
 glow(x+sway,y,67*r,73*r,'#ff8a26',.21*k)
 glow(x+sway*.8,y,19*r,26*r,'#ffbb47',.43*k)
 glow(x+sway,y-3,3.1*r,15*r,'#fff9dc',.69*k,.085*sway)
 if(!(i%3))glow(x,y+163,237,181,'#fe7822',.067*k)
 g.restore()
}
const coinBrass=['#260f09','#744123','#e2a54f','#ffc66b','#99532a','#4c2718','#281516','#603318','#d78c38','#76411f','#28160e']
function gildedStack(x,y,bottom,num,r){
 const top=bottom+3.12*num,P=studio.P,tilt=(x*.05+y*.06)%1*.22
 for(let j=7;j>=0;j--)ellipse3(x+6,y-7,1,r+j*2.6,r+j*2.15,'#03030b2b')
 for(let k=0;k<num;k++){
  const z=bottom+k*3.12
  spindle(x+Math.sin(7.2*k)*1.4,y,z,[[0,r],[3.09,r]],coinBrass,'#74441a','#351e13')
 }
 const [cx,cy]=P(x,y,top+1),a=P(x+r,y,top+1),b=P(x,y-r,top+1)
 g.save();g.transform((a[0]-cx)/r,(a[1]-cy)/r,(b[0]-cx)/r,(b[1]-cy)/r,cx,cy)
 g.rotate(tilt)
 const coin=enamel.compose('medallion',72,72,()=>{
  g.translate(36,36)
  const bronze=g.createLinearGradient(-31,-24,28,28)
  ;['#743816','#f4cb76','#92501b','#603314','#cc8136','#ffe3a0','#824418'].forEach((c,i)=>bronze.addColorStop(i/6,c))
  function edge(rad,col,size,fill){
   g.beginPath();g.arc(0,0,rad,0,Math.PI*2)
   if(fill){g.fillStyle=fill;g.fill()}
   g.strokeStyle=col;g.lineWidth=size;g.stroke()
  }
  edge(34,'#361f10',1.4,bronze);edge(33,bronze,2);edge(31,'#523214',1)
  edge(27,bronze,2,'#542c13');edge(25,'#ffd384',.8)
  for(let j=0;j<40;j++){
   g.rotate(Math.PI/20)
   poly([-1.6,30.7,0,28,1.6,30.7],j%3?'#ffdc8a':'#ffecab')
  }
  enamel.sun(0,-15,6,'#d5a35f');enamel.engraving(0,13,28,false)
  g.font='bold 18px Georgia,serif';g.textAlign='center';g.textBaseline='middle'
  g.fillStyle='#160f0c';g.fillText('EMB',0,3,43)
  g.fillStyle='#ffda85';g.fillText('EMB',0,1,43)
 })
 g.drawImage(coin,-r,-r,r*2,r*2);g.restore()
}

let pileBack
function pile3(x,y,num){
 const roll=-.115,P=studio.P
 const pt=(u,v,z)=>P(x+u*Math.cos(roll)-v*Math.sin(roll),y+v*Math.cos(roll)+u*Math.sin(roll),z)
 const shape=z=>[pt(-50,75,z),pt(50,75,z),pt(50,-75,z),pt(-50,-75,z)]
 g.save();g.shadowColor='#000c';g.shadowBlur=19;g.shadowOffsetY=15
 studio.polygon(g,shape(2),'#0a0708','#110c0a',6);g.restore()
 if(num>0){
  const h=num*1.12+3
  for(let j=0;j<num;j++)studio.polygon(g,shape(2+j*1.12),j%3?'#ce9866':'#ffe3a2','#45291a',.72)
  const L=studio.card({x:P(x,y,h)[0],y:P(x,y,h)[1],width:100/studio.zoom(studio.V(x,y,h)),z:h,roll:lens[1]-roll,tilt:lens[0],back:true})
  if(!studio.gpu){
   if(!pileBack){
    pileBack=newSurface(170,255)
    const ctx=pileBack.getContext('2d')
    ctx.imageSmoothingQuality='high';ctx.drawImage(I.back,0,0,170,255)
   }
   L.mat.img=pileBack
  }
  studio.flush(g,[L.rim,L.mat])
  pileSpot=P(x,y,h)
 }else pileSpot=P(x,y,3)
}
function stageSurface(remaining){
 const {P,polygon}=studio,{glow}=enamel
 const width=1340,height=644,corners=(w,h,z)=>[P(-w,-h,z),P(w,-h,z),P(w,h,z),P(-w,h,z)]
 art('table',640,360,1280,720)
 fade(0,0,1280,720,['#03080e86','#0a1114a0','#050711e9'],true)
 // Gilt ribs over an ebonised edge. The rules converge with the leather under orbit.
 const outline=(d,z,c)=>polygon(g,corners(width/2+d,height/2+d,z),c)
 const edge=g.createLinearGradient(0,0,1280,0)
 ;['#301d12','#e8b462','#633a23','#a67644','#573522','#e2ac5e','#29190e'].forEach((c,i)=>edge.addColorStop(i/6,c))
 outline(48,-65,'#100b0c');outline(48,-42,edge)
 outline(48,-40,'#2c1914');outline(48,-31,'#130d0c');outline(48,-19,edge)
 outline(48,-17,'#110b0a');outline(45,-12,'#472718')
 outline(44,-8,'#170e0d');outline(37,-1,'#4e2f20');outline(35,2,edge)
 outline(33,2,'#251715');outline(13,3,'#120f0f');outline(9,4,edge)
 outline(7,4,'#090b0f');outline(4,3,'#42271d')
 studio.flush(g,[studio.surface(I.meridian,width,height)])
 g.save();polygon(g,corners(670,322,1));g.clip()
 fade(0,88,1280,620,['#02050ba3','#0d182638','#040e182d','#01050bce'],true)
 g.globalCompositeOperation='screen'
 // A pattern of lateral light cut by the stone mullions is anchored to the table.
 for(let side of [-1,1]){
  const [x,y]=P(side*560,144,0)
  glow(x,y,319,216,'#ff9136',.182,-side*.28)
  glow(x+38*side,y-38,128,74,'#ffc377',.147)
 }
 const [cx,cy]=P(50,80,0),rot=.52-lens[1]
 for(let [left,r,alpha] of [[-370,56,.052],[-278,24,.064],[-196,67,.096],[198,45,.05],[275,21,.065],[365,78,.094]]){
  glow(cx+left,cy,r,414,'#7dc7e1',alpha,rot)
 }
 g.restore()
 lightPins=[]
 for(let d of [-1,1])votive(d)
 // Leave the arcana sockets and the edge of the hand clear at every lens setting.
 gildedStack(-525,-31,2,8,29)
 gildedStack(-575,-76,2,3,23)
 gildedStack(-494,-91,2,2,21)
 gildedStack(-540,-119,2,1,24)
 pile3(514,-82+Math.max(0,lens[0]-.78)*192,remaining)
}

function chamber(remaining=s.deck.length){
 prepareLens()
 const key=[screen,lens[0],lens[1],remaining,g.canvas.width].join(':')
 if(roomCache?.key!==key){
  const ctx=g
  const buf=roomCache?.surface||newSurface(g.canvas.width,g.canvas.height)
  g=buf.getContext('2d')
  g.save()
  try{g.scale(buf.width/1280,buf.height/720);stageSurface(remaining)}
  finally{g.restore();g=ctx}
  roomCache={key,surface:buf}
 }
 g.drawImage(roomCache.surface,0,0,1280,720)
 lightPins.forEach(candlelight)
}
