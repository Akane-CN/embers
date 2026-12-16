// Stage coordinates (1280 × 720). Fixed geometry lives on small cached canvases.
// Animate the light, not the position of the target. Motion-reduced mode snaps to rest.
const enamel=(()=>{
 const heat=new Map(),cache=new Map()
 function mood(id,on=hover===id){
  if(!heat.has(id))heat.set(id,{q:0,start:now-16})
  const a=heat.get(id),dt=Math.max(0,now-a.start)
  a.start=now;a.q+=(Number(on)-a.q)*(low||dt>440?1:1-Math.exp(-dt/(on?66:105)))
  if(Math.abs(a.q-Number(on))<.004)a.q=+on
  return a.q
 }
 function compose(id,w,h,paint){
  if(cache.has(id))return cache.get(id)
  const old=g,im=newSurface(Math.ceil(w*1.5),Math.ceil(h*1.5))
  g=im.getContext('2d');g.save()
  try{g.scale(im.width/w,im.height/h);g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';paint()}
  finally{g.restore();g=old}
  if(cache.size>=65)cache.delete(cache.keys().next().value)
  cache.set(id,im);return im
 }
 function glow(x,y,rx,ry,c,a=1,ang=0){
  if(a<=.001||!rx||!ry)return
  g.save();g.translate(x,y);g.rotate(ang);g.scale(rx/100,ry/100);g.globalAlpha*=Math.min(1,a)
  let p=g.createRadialGradient(0,0,0,0,0,100)
  p.addColorStop(0,c);p.addColorStop(.4,c+'7c');p.addColorStop(.72,c+'1e');p.addColorStop(1,c+'00')
  rect(-100,-100,200,200,p);g.restore()
 }
 function glint(x,y,w,a){
  if(a<.002)return
  g.save();g.globalCompositeOperation='screen'
  glow(x,y,w,4,'#ffc46b',a*.47);glow(x,y,w*.72,1.6,'#fff8cf',a);g.restore()
 }
 function sun(x,y,r=10,c='#ead196',phase=0){
  g.save();g.translate(x,y);g.rotate(phase);g.scale(r/10,r/10)
  for(let j=0;j<8;j++){
   const d=j%2?6:11
   poly([0,-d,1.75,-2.4,0,0,-1.75,-2.4],c);poly([0,-d,0,-1,-1.75,-2.4],'#60301780')
   g.rotate(Math.PI/4)
  }
  g.beginPath();g.arc(0,0,2.8,0,Math.PI*2);g.fillStyle='#442018';g.fill()
  g.strokeStyle=c;g.lineWidth=1;g.stroke();g.restore()
 }
 function engraving(x,y,w,dec=true){
  fade(x-w/2,y-.5,w,1,['#87512200','#ac814999','#efd392d9','#ac814999','#87512200'])
  if(!dec)return
  for(const d of [-1,1]){
   g.save();g.translate(x,y);g.scale(d,1)
   const u=Math.min(51,w*.17)
   poly([9,0,18,-2.1,u,0,18,2.1],'#ca9956');poly([10,0,18,.7,u,0,18,2.1],'#533625');g.restore()
  }
  sun(x,y,9)
 }
 function casing(cx,y,w,h,hot=false){
  const big=h>246
  const img=compose(['case',w,h,+hot].join('/'),w+32,h+36,()=>{
   g.translate(16,14)
   const cut=big?19:12
   const path=k=>[k,cut+k*.36,cut+k*.36,k,w-cut-k*.36,k,w-k,cut+k*.36,w-k,h-cut-k*.36,w-cut-k*.36,h-k,cut+k*.36,h-k,k,h-cut-k*.36]
   g.shadowColor='#010204cd';g.shadowBlur=17;g.shadowOffsetY=8
   poly(path(.5),'#070a0f');g.shadowColor='transparent';g.shadowOffsetY=g.shadowBlur=0
   g.save();poly(path(1),'#081119');g.clip()
   g.drawImage(I.metal,200,685,850,164,0,0,w,h)
   fade(0,0,w,h,hot?['#43131baf','#140e13c8','#10090fd4']:['#071a20b3','#030c14cc','#01080eda'],true)
   if(big){
    g.globalAlpha=.17;g.drawImage(I.meridian,0,0,w,h)
    g.globalAlpha=1;glow(w/2,0,w*.44,h*.41,hot?'#e86c32':'#7daaaa',.094)
   }
   g.restore()
   const foil=g.createLinearGradient(0,0,w*.85,h)
   ;['#a17243','#f2d197','#775031','#463326','#866446',hot?'#ffe8b0':'#c6a16d','#775431'].forEach((c,i)=>foil.addColorStop(i/6,c))
   poly(path(.7),'transparent',foil);poly(path(2.35),'transparent','#080705db')
   poly(path(big?7:4),'transparent',hot?'#d99d5a88':'#b78e544f')
   const size=big?40:23
   for(let i of [-1,1])for(let j of [-1,1]){
    g.save();g.translate(i<0?w:0,j<0?h:0);g.scale(i,j)
    const p=big?6:4
    g.translate(p,p);g.scale(size/48,size/48)
    g.strokeStyle=hot?'#ffc674':'#c79553';g.lineWidth=big?.9:1.7
    g.beginPath();g.moveTo(1,48);g.bezierCurveTo(1,14,11,13,20,13);g.bezierCurveTo(26,13,22,24,16,18);g.moveTo(48,1);g.bezierCurveTo(14,1,13,11,13,20);g.bezierCurveTo(13,26,24,22,18,16);g.stroke()
    poly([4,22,3,12,12,3,22,4,11,10],'#aa7a44');poly([12,3,3,12,8,10,10,8],'#f9de9a')
    if(big){poly([19,22,33,33,22,19,20,19],'#99623f');sun(33,33,4.8,'#e8be78')}
    g.restore()
   }
  })
  g.drawImage(img,cx-w/2-16,y-14,w+32,h+36)
 }
 function button(k,label,x,y,w=200,kind='plain',h=57,sz=21){
  hit(k,label,x,y,w,h)
  const active=down===k,a=mood(k),red=kind==='red',ink=kind==='dim'
  const primary=['play','vplay','vlaunch','vstart','vnew','vresume','vleave'].includes(k)
  g.save();g.translate(x,y+(active?1.5:-a*1.35))
  if(kind==='link'){
   const col=active?'#b89d79':a>.3?'#fff3cd':'#e8d1a7'
   if(a){glow(0,2,w*.6,24,'#e8ac5d',.15*a);glint(0,sz*.77,w*.5,a)}
   txt(label,0,.5,sz,col,w-6);g.restore();return
  }
  const small=w<142||h<=49,bw=w-4,bh=h-(small?9:8),row=red?0:kind==='blue'?1:ink||small?3:2
  const im=compose(['metal',row,bw,bh].join('/'),bw+24,bh+26,()=>{
   g.translate(12,9)
   const sy=[94,378,661,944][row],sx=29,sw=1197,sh=216
   const cap=Math.min(bh*.57,bw*.147),src=145,cut=Math.min(11,bh*.22)
   g.shadowColor='#000b';g.shadowBlur=9;g.shadowOffsetY=4
   poly([1,cut,cut,2,bw-cut,2,bw-1,cut,bw-1,bh-cut,bw-cut,bh-2,cut,bh-2,1,bh-cut],'#060609')
   g.shadowBlur=0;g.shadowColor='transparent'
   const block=(a,c,b,d)=>g.drawImage(I.metal,sx+a,sy,c,sh,b,0,d,bh)
   if(!small){
    block(0,src,0,cap);block(src,sw-2*src,cap-.52,bw-2*cap+1.04);block(sw-src,src,bw-cap,cap)
   }else{
    const tick=7
    g.save()
    poly([0,tick,tick,0,bw-tick,0,bw,tick,bw,bh-tick,bw-tick,bh,tick,bh,0,bh-tick],'#05080e')
    g.clip();block(205,754,0,bw);g.restore()
    poly([.6,tick,tick,.6,bw-tick,.6,bw-.6,tick,bw-.6,bh-tick,bw-tick,bh-.6,tick,bh-.6,.6,bh-tick],'transparent',red?'#e3b070':'#947044')
   }
   glow(bw/2,4,bw*.47,bh*.89,red?'#f77628':'#b9d9e7',red?.18:.08)
   glint(bw*.44,1.5,bw*.33,red?.65:.22)
  })
  if(a||red&&primary)glow(0,2,w*.62,bh*.98,red?'#d13914':'#d6a758',.10*Number(red)+.18*a)
  if(ink)g.globalAlpha*=.69
  g.drawImage(im,-bw/2-12,-bh/2-9,bw+24,bh+26)
  if(ink)g.globalAlpha=1
  if(a&&!active){
   g.save();g.globalCompositeOperation='screen';g.globalAlpha*=a*.27
   g.drawImage(im,-bw/2-12,-bh/2-9,bw+24,bh+26)
   g.restore();glint(-w*.32+a*w*.52,-bh/2+1,w*.22,a)
  }
  const max=small?bw-13:bw-2*Math.min(bh*.58,bw*.146)-4
  txt(label,0,1,sz,active?'#d7b990':ink?'#b3ada3':a>.32?'#fffbd9':red?'#fff0cf':'#f4e0bb',max,'center',red||primary)
  g.restore()
 }
 return {mood,compose,glow,glint,sun,engraving,casing,button}
})()
