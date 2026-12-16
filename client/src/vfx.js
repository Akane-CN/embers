// Light for the table's big moments (a hand's score landing, a page firing), drawn in 1280 x 720 stage
// coordinates on the frame's canvas with additive light. Every shape is a pre-rendered sprite, stamped
// and stretched, so a burst of a hundred sparks costs little.
const vfx=(()=>{
 let S=null
 const list=[]
 function sprites(){
  if(S)return S
  const make=(w,h,paint)=>{const c=newSurface(w,h),x=c.getContext('2d');paint(x,w,h);return c}
  const radial=(stops)=>make(128,128,(x,w,h)=>{const q=x.createRadialGradient(64,64,0,64,64,64);for(const [o,c] of stops)q.addColorStop(o,c);x.fillStyle=q;x.fillRect(0,0,w,h)})
  S={
   // A soft warm glow, a white-hot core, and a spark's halo.
   bloom:radial([[0,'rgba(255,214,140,1)'],[.25,'rgba(255,170,80,.55)'],[.6,'rgba(220,110,40,.16)'],[1,'rgba(180,70,20,0)']]),
   core:radial([[0,'rgba(255,255,245,1)'],[.18,'rgba(255,240,200,.9)'],[.45,'rgba(255,196,110,.35)'],[1,'rgba(255,160,60,0)']]),
   spark:radial([[0,'rgba(255,250,230,1)'],[.2,'rgba(255,214,140,.85)'],[.5,'rgba(255,150,60,.25)'],[1,'rgba(255,120,40,0)']]),
   // A ring that is brightest at its edge: the shockwave.
   ring:radial([[0,'rgba(255,200,120,0)'],[.72,'rgba(255,190,110,0)'],[.9,'rgba(255,236,190,.85)'],[.95,'rgba(255,200,120,.35)'],[1,'rgba(255,160,80,0)']]),
   // A lens streak: bright in the middle, fading to both ends and to its edges.
   streak:make(256,32,(x,w,h)=>{
    const a=x.createLinearGradient(0,0,w,0);a.addColorStop(0,'rgba(255,190,110,0)');a.addColorStop(.5,'rgba(255,245,220,1)');a.addColorStop(1,'rgba(255,190,110,0)')
    x.fillStyle=a;x.fillRect(0,0,w,h)
    x.globalCompositeOperation='destination-in'
    const b=x.createLinearGradient(0,0,0,h);b.addColorStop(0,'rgba(0,0,0,0)');b.addColorStop(.5,'rgba(0,0,0,1)');b.addColorStop(1,'rgba(0,0,0,0)')
    x.fillStyle=b;x.fillRect(0,0,w,h)
   }),
   // A shaft of light, from bright at its root to nothing.
   ray:make(32,256,(x,w,h)=>{
    const a=x.createLinearGradient(0,h,0,0);a.addColorStop(0,'rgba(255,226,170,.9)');a.addColorStop(1,'rgba(255,190,110,0)')
    x.fillStyle=a;x.beginPath();x.moveTo(w/2-3,h);x.lineTo(0,0);x.lineTo(w,0);x.lineTo(w/2+3,h);x.fill()
   }),
  }
  return S
 }
 const rnd=(a,b)=>a+Math.random()*(b-a)
 const ease=x=>1-(1-Math.max(0,Math.min(1,x)))**3
 // A hand's score lands: light and sparks at (x, y). power 0..1 grows with the hand.
 function impact(x,y,{power=1,tint='#ffc770'}={}){
  const t0=now
  list.push({kind:'flash',x,y,t0,life:low?380:900,power,tint})
  if(low)return
  const n=Math.round(48+56*power)
  for(let i=0;i<n;i++){
   const a=-Math.PI/2+rnd(-1.5,1.5)*(Math.random()<.75?1:2.1),v=rnd(3.2,10.5)*(.7+.5*power)
   list.push({kind:'spark',x:x+rnd(-20,20),y:y+rnd(-8,8),vx:Math.cos(a)*v,vy:Math.sin(a)*v*.8,t0:t0+rnd(0,70),life:rnd(520,1100),size:rnd(1.4,3.4),g:rnd(.1,.2)})
  }
  for(let i=0;i<14;i++)list.push({kind:'ember',x:x+rnd(-160,160)*power,y:y+rnd(-30,30),vx:rnd(-.3,.3),vy:-rnd(.4,1.2),t0:t0+rnd(80,420),life:rnd(1400,2400),size:rnd(1.2,2.6),w:rnd(0,6)})
 }
 // A page fires (or is lost) in its slot: a small burst.
 function pulse(x,y,tint='#ffa169'){
  list.push({kind:'flash',x,y,t0:now,life:low?300:620,power:.34,tint})
  if(low)return
  for(let i=0;i<18;i++){
   const a=rnd(0,Math.PI*2),v=rnd(1.5,5)
   list.push({kind:'spark',x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,t0:now,life:rnd(380,720),size:rnd(1,2.4),g:.06})
  }
 }
 // ---- moments of the run: a fight cleared, a page bought, sold, the lots rerolled ----
 const FIRE=[1120,98]
 const bez=(a,c,b,u)=>[(1-u)*(1-u)*a[0]+2*u*(1-u)*c[0]+u*u*b[0],(1-u)*(1-u)*a[1]+2*u*(1-u)*c[1]+u*u*b[1]]
 // Ember orbs along a curve from a to b; each flares where it lands. Returns when the last lands.
 function orbs(a,b,n,{delay=0,stagger=55,dur=620,tint='#ffb35c',lift=-160}={}){
  let last=0
  for(let i=0;i<n;i++){
   const t0=now+delay+i*stagger,c=[(a[0]+b[0])/2+rnd(-140,140),Math.min(a[1],b[1])+lift+rnd(-60,40)]
   list.push({kind:'orb',a:[a[0]+rnd(-18,18),a[1]+rnd(-10,10)],b,c,t0,life:dur,tint})
   list.push({kind:'flash',x:b[0],y:b[1],t0:t0+dur,life:420,power:.16,tint})
   last=t0+dur
  }
  return last-now
 }
 function cleared({title,sub,fire=0,delay=0}){
  const t0=now+delay
  list.push({kind:'wash',t0,life:2600})
  list.push({kind:'banner',title,sub,t0:t0+120,life:2400})
  list.push({kind:'flash',x:640,y:300,t0:t0+120,life:1100,power:.9,tint:'#ffd27a'})
  if(low)return
  for(let i=0;i<70;i++)list.push({kind:'dust',x:rnd(0,1280),y:rnd(-200,-10),vy:rnd(.6,1.6),vx:rnd(-.2,.2),t0:t0+rnd(0,900),life:rnd(1800,3000),size:rnd(1,2.6),w:rnd(0,6)})
  const n=Math.max(3,Math.min(14,fire))
  const land=orbs([640,300],FIRE,n,{delay:delay+650,stagger:70,dur:700})
  if(fire>0)list.push({kind:'float',text:'+'+fire+' E',x:FIRE[0]-30,y:FIRE[1]+138,t0:now+land-200,life:1500})
 }
 function bought({img,from,to,price=0}){
  const pay=low?0:orbs(FIRE,from,Math.max(2,Math.min(8,Math.round(price/2))),{stagger:40,dur:420,lift:-60,tint:'#ffcf86'})
  list.push({kind:'flash',x:from[0],y:from[1],t0:now+pay,life:520,power:.45,tint:'#ffd99a'})
  if(img&&!low)list.push({kind:'card',img,a:from,b:to,c:[(from[0]+to[0])/2+(to[0]<from[0]?90:-90),Math.min(from[1],to[1])-150],t0:now+pay+60,life:760,w0:141,w1:74})
  list.push({kind:'flash',x:to[0],y:to[1],t0:now+pay+(low?0:820),life:700,power:.55,tint:'#ffd27a'})
  if(!low)for(let i=0;i<22;i++){const a=rnd(0,Math.PI*2),v=rnd(1.5,5.5);list.push({kind:'spark',x:to[0],y:to[1],vx:Math.cos(a)*v,vy:Math.sin(a)*v,t0:now+pay+820,life:rnd(420,820),size:rnd(1.2,2.6),g:.06})}
 }
 function sold({from,fire=0}){
  list.push({kind:'flash',x:from[0],y:from[1],t0:now,life:600,power:.5,tint:'#ff9a52'})
  if(low)return
  for(let i=0;i<30;i++){const a=-Math.PI/2+rnd(-1.4,1.4),v=rnd(1,4.5);list.push({kind:'spark',x:from[0]+rnd(-30,30),y:from[1]+rnd(-40,40),vx:Math.cos(a)*v,vy:Math.sin(a)*v,t0:now+rnd(0,120),life:rnd(500,1000),size:rnd(1.2,2.8),g:-.01})}
  const land=orbs(from,FIRE,Math.max(2,Math.min(8,fire)),{delay:220,stagger:50,dur:560,lift:-80})
  if(fire>0)list.push({kind:'float',text:'+'+fire+' E',x:FIRE[0]-30,y:FIRE[1]+138,t0:now+land-150,life:1300})
 }
 function swept(y){
  list.push({kind:'sweep',y,t0:now,life:low?300:720})
  if(!low)for(let j=0;j<5;j++)list.push({kind:'flash',x:222+j*209,y,t0:now+120+j*70,life:480,power:.3,tint:'#ffd99a'})
 }
 // A gilded title: gradient letters, a band of light that sweeps across them, a jewelled rule.
 function banner(m,u,age){
  const fadeIn=Math.min(1,age/260),fadeOut=Math.min(1,(m.life-age)/420),a=Math.min(fadeIn,fadeOut)
  const scale=.9+.1*ease(age/520)
  g.save();g.globalCompositeOperation='source-over';g.globalAlpha=a
  // Dim the table, then lay a dark band with gilded edges so nothing behind reads through.
  g.fillStyle='rgba(2,3,8,.42)';g.fillRect(0,0,1280,720)
  g.translate(640,262)
  const back=g.createLinearGradient(-640,0,640,0)
  back.addColorStop(0,'rgba(4,3,9,0)');back.addColorStop(.22,'rgba(4,3,9,.9)');back.addColorStop(.78,'rgba(4,3,9,.9)');back.addColorStop(1,'rgba(4,3,9,0)')
  const bw=640*ease(age/380)
  g.fillStyle=back;g.fillRect(-640,-92,1280,214)
  const edge=g.createLinearGradient(-bw,0,bw,0)
  edge.addColorStop(0,'rgba(201,164,106,0)');edge.addColorStop(.5,'rgba(232,196,132,.7)');edge.addColorStop(1,'rgba(201,164,106,0)')
  g.fillStyle=edge;g.fillRect(-bw,-92,bw*2,1);g.fillRect(-bw,121,bw*2,1)
  g.scale(scale,scale)
  g.font='72px Georgia, "Songti SC", "Noto Serif CJK SC", serif';g.textAlign='center';g.textBaseline='middle'
  const w=Math.min(900,g.measureText(m.title).width)
  const gold=g.createLinearGradient(0,-40,0,40)
  gold.addColorStop(0,'#fff4d2');gold.addColorStop(.45,'#ffd27a');gold.addColorStop(.55,'#d9963f');gold.addColorStop(1,'#ffe3a3')
  g.shadowColor='rgba(255,160,60,.55)';g.shadowBlur=28;g.fillStyle=gold;g.fillText(m.title,0,0,900)
  g.shadowBlur=0
  // The light band, clipped to the letters.
  const sweep=((age-180)/900)*2-1
  if(sweep>-1&&sweep<1.4&&!low){
   g.save();g.globalCompositeOperation='lighter'
   const x=sweep*w*.7,band=g.createLinearGradient(x-90,0,x+90,0)
   band.addColorStop(0,'rgba(255,240,200,0)');band.addColorStop(.5,'rgba(255,250,235,.85)');band.addColorStop(1,'rgba(255,240,200,0)')
   g.fillStyle=band;g.fillText(m.title,0,0,900);g.restore()
  }
  // The rule with its jewel.
  const rw=Math.min(420,w*.6+120)*ease(age/600)
  const rule=g.createLinearGradient(-rw,0,rw,0)
  rule.addColorStop(0,'rgba(201,164,106,0)');rule.addColorStop(.5,'rgba(255,226,170,.95)');rule.addColorStop(1,'rgba(201,164,106,0)')
  g.fillStyle=rule;g.fillRect(-rw,52,rw*2,1.4)
  g.save();g.translate(0,52.7);g.rotate(Math.PI/4);g.fillStyle='#ffe1a3';g.shadowColor='#f0a04b';g.shadowBlur=14;g.fillRect(-5,-5,10,10);g.restore()
  g.font='24px Georgia, "Songti SC", "Noto Serif CJK SC", serif';g.fillStyle='#ecd6ae';g.globalAlpha=a*Math.min(1,Math.max(0,(age-260)/300))
  g.fillText(m.sub||'',0,88,900)
  g.restore()
 }
 function draw(){
  if(!list.length)return
  const s=sprites()
  g.save();g.globalCompositeOperation='lighter'
  for(let i=list.length-1;i>=0;i--){
   const m=list[i],age=now-m.t0
   if(age<0)continue
   const u=age/m.life
   if(u>=1){list.splice(i,1);continue}
   if(m.kind==='flash'){
    const p=m.power,e=ease(u)
    // The core flash, the bloom swelling, the streak and the ring.
    g.globalAlpha=Math.max(0,1-u*3.2);const c=110+120*p;g.drawImage(s.core,m.x-c/2,m.y-c/2,c,c)
    g.globalAlpha=.75*(1-e);const b=(260+260*p)*(.6+.55*e);g.drawImage(s.bloom,m.x-b,m.y-b*.62,b*2,b*1.24)
    if(!low){
     g.globalAlpha=.85*Math.max(0,1-u*1.7);const sw=(620+520*p)*(.7+.4*e),sh=18+20*p;g.drawImage(s.streak,m.x-sw/2,m.y-sh/2,sw,sh)
     g.globalAlpha=.8*(1-e);const r=(70+360*p)*e+40;g.drawImage(s.ring,m.x-r,m.y-r*.56,r*2,r*1.12)
     if(p>.6){
      g.save();g.translate(m.x,m.y);g.rotate(age*.00035)
      for(let k=0;k<10;k++){g.rotate(Math.PI*2/10);g.globalAlpha=.22*Math.sin(Math.PI*Math.min(1,u*1.4))*(k%2?.6:1);g.drawImage(s.ray,-16-10*p,-(190+170*p),32+20*p,190+170*p)}
      g.restore()
     }
    }
   }else if(m.kind==='spark'){
    const t=age/16.7,drag=Math.pow(.965,t)
    const x=m.x+m.vx*(1-drag)/.035,y=m.y+m.vy*(1-drag)/.035+m.g*t*t*.5
    const vx=m.vx*drag,vy=m.vy*drag+m.g*t,sp=Math.hypot(vx,vy)
    const a=(1-u)**1.4
    // A trail along its motion, and its halo.
    g.globalAlpha=a*.9
    const len=Math.min(36,4+sp*4.2),ang=Math.atan2(vy,vx)
    g.save();g.translate(x,y);g.rotate(ang);g.drawImage(s.streak,-len,-m.size*1.2,len*1.4,m.size*2.4);g.restore()
    const h=m.size*7;g.globalAlpha=a;g.drawImage(s.spark,x-h/2,y-h/2,h,h)
   }else if(m.kind==='orb'){
    const e=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2,[x,y]=bez(m.a,m.c,m.b,e)
    for(let k=1;k<=5;k++){const [tx,ty]=bez(m.a,m.c,m.b,Math.max(0,e-k*.035));const h=10-k*1.4;g.globalAlpha=.5*(1-k/6);g.drawImage(s.spark,tx-h,ty-h,h*2,h*2)}
    g.globalAlpha=1;g.drawImage(s.core,x-14,y-14,28,28);g.drawImage(s.spark,x-9,y-9,18,18)
   }else if(m.kind==='card'){
    const e=ease(u),[x,y]=bez(m.a,m.c,m.b,e),w=m.w0+(m.w1-m.w0)*e,h=w*1.5
    for(let k=1;k<=6;k++){const [tx,ty]=bez(m.a,m.c,m.b,Math.max(0,e-k*.03));g.globalAlpha=.35*(1-k/7);const hh=w*.7;g.drawImage(s.bloom,tx-hh,ty-hh,hh*2,hh*2)}
    g.save();g.globalCompositeOperation='source-over';g.globalAlpha=1;g.translate(x,y);g.rotate(Math.sin(e*Math.PI)*.35*(m.b[0]<m.a[0]?-1:1))
    g.shadowColor='rgba(255,180,90,.8)';g.shadowBlur=26;g.drawImage(m.img,-w/2,-h/2,w,h);g.restore()
   }else if(m.kind==='wash'){
    const a=Math.sin(Math.PI*Math.min(1,u*1.25))*.55
    g.globalAlpha=a;const b=900;g.drawImage(s.bloom,640-b,-b*.55,b*2,b*1.3)
   }else if(m.kind==='banner'){
    banner(m,u,age)
   }else if(m.kind==='dust'){
    const t=age/16.7,x=m.x+m.vx*t+Math.sin(m.w+t*.04)*10,y=m.y+m.vy*t
    const h=m.size*7;g.globalAlpha=Math.sin(Math.PI*u)*(.55+.45*Math.sin(t*.25+m.w));g.drawImage(s.spark,x-h/2,y-h/2,h,h)
   }else if(m.kind==='float'){
    g.save();g.globalCompositeOperation='source-over';g.globalAlpha=Math.min(1,u*5)*Math.min(1,(1-u)*3)
    g.font='bold 26px Georgia, "Songti SC", serif';g.textAlign='center';g.textBaseline='middle'
    const y=m.y-22*ease(u),w=g.measureText(m.text).width+34
    // A dark pill under the number keeps it clear of whatever it floats over.
    g.fillStyle='rgba(6,5,12,.78)';g.beginPath();g.roundRect(m.x-w/2,y-19,w,38,19);g.fill()
    g.strokeStyle='rgba(232,196,132,.55)';g.lineWidth=1;g.stroke()
    g.fillStyle='#ffe09a';g.shadowColor='rgba(255,150,50,.9)';g.shadowBlur=14
    g.fillText(m.text,m.x,y+1);g.restore()
   }else if(m.kind==='sweep'){
    const x=-200+1680*ease(u);g.globalAlpha=.75*Math.sin(Math.PI*u);g.drawImage(s.streak,x-260,m.y-150,520,300)
   }else if(m.kind==='ember'){
    const t=age/16.7
    const x=m.x+m.vx*t+Math.sin(m.w+t*.05)*6,y=m.y+m.vy*t
    const h=m.size*8;g.globalAlpha=Math.sin(Math.PI*u)*.8*(.7+.3*Math.sin(t*.3+m.w));g.drawImage(s.spark,x-h/2,y-h/2,h,h)
   }
  }
  g.restore()
 }
 return {impact,pulse,cleared,bought,sold,swept,draw,get busy(){return list.length>0}}
})()
