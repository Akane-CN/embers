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
   }else if(m.kind==='ember'){
    const t=age/16.7
    const x=m.x+m.vx*t+Math.sin(m.w+t*.05)*6,y=m.y+m.vy*t
    const h=m.size*8;g.globalAlpha=Math.sin(Math.PI*u)*.8*(.7+.3*Math.sin(t*.3+m.w));g.drawImage(s.spark,x-h/2,y-h/2,h,h)
   }
  }
  g.restore()
 }
 return {impact,pulse,draw,get busy(){return list.length>0}}
})()
