// Card sets. Set 0 is everyone's; sets 1–4 are tokens on CKB (cosmetics 8–11, game/src/cosmetics.ts), bought for
// EMB in the operator's shop and read from the wallet (pilgrim.js). A build for an event can unlock them all
// (UNLOCK_SKINS, build.mjs). They change how the cards look and nothing else.
const suites=[
 ['灰烬圣堂','Ashen Cathedral',0],['花庭绘卷','Garden Court',480],
 ['星轨仪','Orrery',420],['蚀夜绘卷','Eclipse Ink',580],['鎏金圣银','Gilded Silver',720]
]
const skinName=n=>lang==='zh'?suites[n][0]:tr(suites[n][1])
const unlockAll=typeof UNLOCK_SKINS!=='undefined'&&UNLOCK_SKINS
// The sets the wallet held when last read, kept on this device so the equipped set survives a reload.
let chainSets=(read('cardSets',[])||[]).filter(i=>Number.isInteger(i)&&suites[i])
const wallet={
 get owns(){return unlockAll?[0,1,2,3,4]:[0,...chainSets.filter(i=>i>0)]},
 active:0
}
wallet.active=(()=>{const a=read('cardSet',read('collectionV2',null)?.active??0);return wallet.owns.includes(a)?a:0})()
// The sets held, for code where `wallet` names something else (pilgrim.js).
function setsOwned(){return wallet.owns}
function setsHeld(list){
 chainSets=list.filter(i=>Number.isInteger(i)&&suites[i]);save('cardSets',chainSets)
 if(!wallet.owns.includes(wallet.active))equipSkin(0)
}
function equipSkin(id){
 if(!suites[id]||!wallet.owns.includes(id))return false
 wallet.active=id
 save('cardSet',id)
 handCache.clear();painters.clear();spotlight=null;showcaseCache.clear()
 return true
}
const showcaseCache=new Map()
function sample(c,id,w=180){
 let k=[c,id,w].join('/')
 // Until its sheet arrives a showcase card is its back, and nothing is cached.
 // The hall's fan asks for its sheets once the hall is up, not while its own frame is still arriving.
 if(!showcaseCache.has(k)&&!(assets.settled&&assets.ready(assets.faceKeys(c,id),true)))return I.back||blankFace(w)
 if(!showcaseCache.has(k)){
  if(showcaseCache.size>=32)showcaseCache.delete(showcaseCache.keys().next().value)
  showcaseCache.set(k,portrait(c,w,0,id)(0,0,0))
 }
 return showcaseCache.get(k)
}
function portrait(c,w,style,id=wallet.active){
 const keys=assets.faceKeys(c,id)
 if(assets.ready(keys))return paintFace(c,w,style,id)
 // A painter asked for before its sheet arrives shows the back, then the face from the first frame after.
 let real=null
 return (...a)=>{if(!real&&assets.ready(keys))real=paintFace(c,w,style,id);return real?real(...a):waitingFace(w)}
}
function paintFace(c,w,style,id){
 return id===0?cardRenderer(CATALOG[c],I['deck'+c],w,style,newSurface):engraving(c,w,style,id)
}
// A fresh canvas each time: the atelier puts these in the page, where one node cannot stand in two places.
function waitingFace(w){
 const b=newSurface(w,Math.round(w*1.5)),x=b.getContext('2d')
 if(I.back)x.drawImage(I.back,0,0,b.width,b.height);else{x.fillStyle='#1a1220';x.fillRect(0,0,b.width,b.height)}
 return b
}
const blankFaces=new Map()
function blankFace(w){
 if(!blankFaces.has(w)){const b=newSurface(w,Math.round(w*1.5)),x=b.getContext('2d');x.fillStyle='#1a1220';x.fillRect(0,0,b.width,b.height);blankFaces.set(w,b)}
 return blankFaces.get(w)
}
function engraving(c,W,style,id){
 const card=CATALOG[c],s=U(c),r=c%13,ink=id===3,metal=id===4,sky=id===2,bot=id===1
 const H=W*1.5,unit=W/192,tau=2*Math.PI,accent=colors[s]
 const dark=bot?['#662918','#162c55','#581126','#16382e'][s]:ink?'#0b0b0e':metal?'#1b1b22':'#071127'
 const gold=ink?'#eadfd7':metal?'#f3d598':'#efc379',paper=bot?'#f8e8bd':ink?'#f3eee6':'#f9eacc'
 const layout=()=>{let b=newSurface(W,H).getContext('2d');b.scale(unit,unit);return b}
 const frame=layout(),back=layout(),mid=layout(),out=layout(),front=layout()
 let h=frame
 const line=(p,col=gold,w=.86,fill=null)=>{h.beginPath();h.moveTo(...p[0]);for(let j=1;j<p.length;j++)h.lineTo(...p[j]);if(fill){h.closePath();h.fillStyle=fill;h.fill()}h.lineWidth=w;h.strokeStyle=col;h.stroke()}
 function disc(x,y,r,col,w=.7,fill){h.beginPath();h.arc(x,y,r,0,tau);if(fill){h.fillStyle=fill;h.fill()}h.strokeStyle=col;h.lineWidth=w;h.stroke()}
 function star(x,y,l,col){
  let p=[];for(let j=0;j<8;j++){let a=tau*j/8,k=j%2?l*.21:l;p.push([x+Math.cos(a)*k*.78,y+Math.sin(a)*k])}line(p,col,.3,col)
 }
 function typeface(text,x,y,sz,col,w){
  h.font='bold '+sz+'px Georgia, "Songti SC",serif';h.fillStyle=col;h.textAlign='center';h.textBaseline='middle';h.fillText(text,x,y,w)
 }
 function rosette(x,y,n,R,rad,col){
  h.save();h.translate(x,y)
  for(let i=0;i<n;i++){h.rotate(tau/n);h.beginPath();h.ellipse(0,R,rad*.42,rad,.25,0,tau);h.lineWidth=.65;h.strokeStyle=col;h.stroke()}
  h.restore()
 }
 let seed=c*313+93
 function random(){return (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296}
 const horizon=metal?'#646067':ink?'#27232b':dark
 h=back
 const fog=h.createRadialGradient(96,146,3,96,146,155)
 fog.addColorStop(0,sky?['#983e12','#155ca1','#872258','#096155'][s]:horizon);fog.addColorStop(1,dark)
 h.fillStyle=fog;h.fillRect(0,0,192,288)
 if(sky){
  for(let j=0;j<350;j++){h.globalAlpha=.22+random()*.78;star(random()*192,random()*288,random()**5*2+.35,paper)}
  h.globalAlpha=1
  for(const R of [69,72,82,96,128])disc(96,144,R,'#ffdc935d',.52)
  h=mid
  for(let j=0;j<3;j++){
   h.beginPath();h.ellipse(96,144,81,26+j*9,r*.23+s*.38+j*1.047,0,tau);h.strokeStyle=j?'#f2cd817b':gold;h.lineWidth=.86;h.stroke()
  }
  h.save();h.translate(96,144);h.rotate(r*.48)
  for(let i=0;i<96;i++){h.rotate(tau/96);line([[0,73],[0,i%8===0?82:76]],gold,.65);if(i%24===0)star(0,84,6,accent)}
  h.restore()
  const n=[2,3,4,5,6,7,8,9,10,11,12,13,1][r]
  let points=Array.from({length:n},(_,i)=>{let a=tau*i/n+s*.6+r*.29,l=43+random()*24;return [96+Math.cos(a)*l,144+Math.sin(a)*l]})
  if(n>1){
   for(let j=0;j<n;j++)line([points[j],points[(j+Math.max(1,(n-1)>>1))%n]],'#ffdf9dbb',.85)
   for(let [x,y] of points){disc(x,y,4.2,gold,.9,dark);star(x,y,7,paper)}
  }
  for(let R of [39,36,33])disc(96,144,R,gold,.75,R===39?dark:null)
  rosette(96,144,12+s*4,26,6,'#ecd6978b')
  h=front
  const glow=h.createRadialGradient(92,136,1,96,144,29)
  glow.addColorStop(0,paper);glow.addColorStop(.5,accent);glow.addColorStop(1,dark)
  disc(96,144,24,gold,1,glow)
  if(s===1)disc(104,139,17,dark,.5,dark)
  else if(s===2)rosette(96,144,8,8,11,dark)
  else if(s===3)line([[96,124],[109,145],[96,164],[83,145]],dark,1.8,dark)
  star(96,144,s===0?18:9,paper)
 }else{
  const court=r>=9&&r<=11,prefix=bot?'garden':ink?'ink':'silver'
  const duo=metal&&(c===31||c===43)
  const img=duo?I.silverDuo:I[court?(bot?'court':prefix+'Court'):prefix+(s<2?'A':'B')]
  const idx=duo?Number(c===43):court?s*3+r-9:(s%2)*10+(r===12?9:r),cols=duo?2:court?4:5,rows=duo?1:court?3:4
  const w=img.width/cols,v=img.height/rows
  h=mid
  h.imageSmoothingQuality='high';h.drawImage(img,w*(idx%cols)+3,v*Math.floor(idx/cols)+3,w-6,v-6,-7,41,206,206)
 }
 h=frame
 if(!sky){
  const banner=h.createLinearGradient(0,0,192,0)
  ;(metal?['#26222a','#756962','#26242b','#494953','#29222a']:[dark,horizon,dark]).forEach((v,i)=>banner.addColorStop(i/(metal?4:2),v))
  for(let j=0;j<2;j++){
   h.save();if(j){h.translate(192,288);h.rotate(Math.PI)}
   h.fillStyle=banner;h.fillRect(0,0,192,53)
   line([[1,57],[47,57],[58,51],[134,51],[145,57],[191,57]],gold,1.15,dark)
   line([[4,50],[45,50],[56,45],[136,45],[147,50],[188,50]],gold,.7)
   if(metal){for(let x=10;x<=182;x+=5)disc(x,9,1.65,'#221c1b',.54,x%10?'#f3d08d':'#d9d8d5')}
   for(let x of [19,171])rosette(x,30,10,7,6,gold)
   h.restore()
  }
  if(ink)for(let j=0;j<38;j++){
   let x=random()*192;line([[x,56],[x-6,58+random()*11]],'#08080c',random()*1.3+.4)
  }
 }
 for(let j of [2,4.3,7]){
  h.beginPath();h.roundRect(j,j,192-j*2,288-j*2,Math.max(1,9-j))
  h.strokeStyle=j===2?'#060917':j===7?gold:metal?'#eee8d9':gold;h.lineWidth=j===2?4:j===7?.6:1.55;h.stroke()
 }
 if(sky){
  for(let x of [24,168])for(let y of [28,260]){disc(x,y,10,gold);star(x,y,9,gold)}
 }
 typeface(['','F L O R A','A S T R A','N O C T I S','A R G E N T'][id],104,29,11.8,paper,88)
 typeface(card.title,96,257,16,paper,104)
 for(let x of [41,151]){star(x,257,5,accent);line([[x-12,271],[x+12,271]],gold,.6)}
 line([[10,3],[51,3],[51,81],[30.5,94],[10,81]],gold,1.6,'#080d1c')
 line([[13,4],[48,4],[48,79],[30.5,90],[13,79]],accent,.8)
 typeface(rank(c),30.5,31,35,'#fff4d3',32)
 h.fillStyle=accent;icons[s].forEach((row,i)=>[...row].forEach((q,j)=>{if(q==='1')h.fillRect(17+j*2.5,50+i*2.5,2.65,2.65)}))
 // Directional highlights from finite differences of the relief print.
 // Painted windows in local plate coordinates (362 units per panel).
 const windows={
 9:[[202,58,229,65,264,104,250,110,251,134,210,148,192,192,135,166,165,133,157,103,184,94]],
 10:[[138,99,225,93,236,161,216,194,223,218,153,230,155,201,127,151]],
 11:[[153,69,219,75,200,126,226,161,155,133,146,120,127,117],[212,112,233,120,226,156,197,157]],
 22:[[160,69,200,82,224,120,255,124,273,93,299,121,264,194,220,215,187,178,152,143,136,105],[6,240,98,265,84,347,20,340],[80,305,162,267,209,299,189,356,111,338]],
 23:[[182,52,232,75,266,113,284,157,224,170,244,203,204,227,181,169,155,162,143,133],[220,287,316,345,307,356,223,316]],
 24:[[112,60,161,56,164,113,172,145,140,185,132,163,98,165,90,135,76,130]],
 31:[[151,61,197,80,175,117,127,96],[200,105,226,82,237,119,234,184,171,169,200,151],[82,119,114,120,158,201,139,219,98,153,79,168],[208,211,231,209,231,239,206,240]],
 43:[[179,130,205,118,206,144,185,148],[153,159,166,145,184,166,175,185]],
 35:[[111,108,140,81,165,83,191,61,225,108,208,163,170,190,103,162,83,144],[297,272,307,235,297,210,316,188,360,210,345,285,315,318,291,307],[111,281,163,252,214,269,227,302,204,322,135,312]],
 36:[[199,43,231,42,278,99,269,133,271,154,209,171,200,221,225,251,120,273,142,178,131,125,177,87],[266,215,303,166,355,212,354,327,306,319,301,258]],
 37:[[205,53,253,55,289,117,271,131,265,170,224,167,239,187,191,213,168,146,153,87]],
 48:[[124,134,171,88,232,107,207,171,181,206,150,181,129,193,100,164],[271,117,310,88,348,114,362,172,325,182,300,158,273,151]],
 49:[[157,65,202,77,247,126,246,175,215,180,230,224,185,235,144,159,128,125],[232,186,310,148,355,187,285,240,275,324,236,312,231,241]]
 }
// A fixed plate with painted reserves. Estimate normals once from both
 // the chased strokes and the broader repoussé. No pixel is translated.
 function emboss(){
  const src=mid.getImageData(0,0,W,H),rgb=src.data,stage=newSurface(W,H).getContext('2d'),out=stage.createImageData(W,H)
  const len=W*H, l=new Float32Array(len), pts=windows[c]
  let resist=null
  if(pts){
   const shield=layout()
   shield.translate(-7,41);shield.scale(206/356,206/356);shield.translate(-3,-3)
   shield.strokeStyle='#000';shield.lineWidth=5;shield.lineJoin='round'
   for(const p of pts){
    shield.beginPath();shield.moveTo(p[0],p[1])
    for(let j=2;j<p.length;j+=2)shield.lineTo(p[j],p[j+1])
    shield.closePath();shield.fill();shield.stroke()
   }
   const m=shield.getImageData(0,0,W,H).data
   resist=new Float32Array(len)
   for(let j=0;j<len;j++)resist[j]=m[4*j+3]/255
  }
  for(let i=0,k=0;i<len;i++,k+=4)l[i]=.25*rgb[k]+.625*rgb[k+1]+.125*rgb[k+2]
  function blur(a,r){
   const t=new Float32Array(len),b=new Float32Array(len),d=1/(2*r+1)
   for(let y=0;y<H;y++){
    const offset=y*W
    let u=a[offset]*(r+1)
    for(let x=1;x<=r;x++)u+=a[offset+x]
    for(let x=0;x<W;x++){
     t[offset+x]=u*d
     u+=a[offset+Math.min(W-1,x+r+1)]-a[offset+Math.max(0,x-r)]
    }
   }
   for(let x=0;x<W;x++){
    let u=t[x]*(r+1)
    for(let y=1;y<=r;y++)u+=t[x+y*W]
    for(let y=0;y<H;y++){
     b[y*W+x]=u*d
     u+=t[Math.min(H-1,y+r+1)*W+x]-t[Math.max(0,y-r)*W+x]
    }
   }
   return b
  }
  const r=Math.max(1,Math.round(.57*unit)),d=Math.max(2,Math.round(2.6*unit))
  const small=blur(l,r),wide=blur(small,d)
  if(resist)resist=blur(resist,d)
  const nx=new Float32Array(len),ny=new Float32Array(len),polish=new Float32Array(len),weight=new Float32Array(len)
  const start=Math.floor(45*unit)*W,end=Math.ceil(242*unit)*W
  for(let i=start;i<end;i++){
   const px=4*i,X=i%W,dx=Math.min(d,X,W-1-X),dr=Math.min(dx,r)
   const x=(wide[i-dx]-wide[i+dx])*.006+(small[i-dr]-small[i+dr])*.007
   const y=(wide[i-W*d]-wide[i+W*d])*.006+(small[i-W*r]-small[i+W*r])*.007
   const inv=1/Math.sqrt(1+x*x+y*y)
   nx[i]=x*inv;ny[i]=y*inv
   const amber=pts&&rgb[px]-rgb[px+2]>49&&rgb[px]-rgb[px+1]>22
   weight[i]=(1-(resist?Math.min(1,resist[i]*1.25):0))*(amber?.12:1)
   polish[i]=Math.min(1,.08+Math.max(0,l[i]-wide[i])*.012+Math.min(.39,l[i]/480)+.5*(1-inv))
  }
  out.data.set(rgb)
  let last=null
  return (x,y,k)=>{
   const key=x+','+y+','+k
   if(last===key)return stage.canvas
   last=key
   const dest=out.data,ax=.93*x-.19,ay=.92*y-.44
   const center=.49+.37*x+.13*y,slope=.31-.34*y,side=.47-.42*y+.07*x
   for(let i=start;i<end;i+=W){
    const v=(i/W/H-.5)*1.4
    const line=slope*v-center,edge=v+0.5-side
    for(let j=0;j<W;j++){
     const p=i+j,o=4*p,u=j/W,t=weight[p]*k
     const incidence=nx[p]*ax+ny[p]*ay
     const q=u+line+.19*nx[p]+.087*ny[p]
     const b=edge-.39*(u-.5)-.15*ny[p]+.1*nx[p]
     const key=1/(1+q*q*64),rim=1/(1+b*b*106)
     const broad=1+t*(incidence*.205+key*.325+rim*.188-.219)
     const edgeLight=Math.max(0,incidence+.21),shine=polish[p]*t*Math.min(1,.22+l[p]/165)
     const warm=(key*key*79+edgeLight*edgeLight*33)*shine
     const cold=(rim*rim*92+9*Math.max(0,-incidence))*shine
     dest[o]=rgb[o]*broad+warm+cold*.43
     dest[o+1]=rgb[o+1]*broad+warm*.83+cold*.77
     dest[o+2]=rgb[o+2]*broad+warm*.58+cold
    }
   }
   stage.putImageData(out,0,0)
   return stage.canvas
  }
 }
 const relief=metal&&style?emboss():null
 const scene=style===2&&!sky&&!metal?mountIllustration(id,c,I,W*206/192,newSurface):null
 function render(x=0,y=0,d=.85){
  h=out;h.clearRect(0,0,192,288);h.save();h.beginPath();h.roundRect(0,0,192,288,8);h.clip()
  const limit=n=>Math.max(-1,Math.min(1,n))
  const a=style===2?limit(x*d):0,b=style===2?limit(y*d):0
  if(sky)h.drawImage(back.canvas,-12-a*9,-10-b*7,216,308)
  else h.drawImage(back.canvas,0,0,192,288)
  if(relief)h.drawImage(relief(limit(x),limit(y),style===2?d:.46),0,0,192,288)
  else if(scene)scene.paint(h,-7,41,206,a,b)
  else h.drawImage(mid.canvas,sky?a*2:0,sky?b*2:0,192,288)
  if(sky){
   // The sun's diameter is 48 and its socket measures 66. Confine its orbit.
   const m=6.8/Math.max(1,Math.hypot(a,b))
   h.drawImage(front.canvas,a*(2+m),b*(2+m),192,288)
  }
  if(style&&!metal){
   h.save();h.globalCompositeOperation='screen'
   const pos=90+145*x+47*y,q=h.createLinearGradient(pos-102,110-y*30,pos+102,178+y*30)
   const seq=ink?['#0000','#ccc1','#ffffff2a','#ccc1','#0000']:['#0000','#87bdff1c','#ffdf952d','#ff96dc1d','#0000']
   seq.forEach((v,i)=>q.addColorStop(i/4,v))
   h.fillStyle=q;h.fillRect(0,0,192,288);h.restore()
  }
  h.drawImage(frame.canvas,0,0,192,288);h.restore();return h.canvas
 }
 return render
}
