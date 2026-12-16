// Inset trays keep the illuminated play surface clear of small controls.
function commandRail(){
 const mat=enamel.compose('rail46',1280,105,()=>{
  g.drawImage(I.metal,185,975,890,147,0,13,1280,92)
  fade(0,13,1280,92,['#0b1014d8','#03080ca0','#020309cc'],true)
  fade(0,0,1280,16,['transparent','#02050695','#020407df'],true)
  enamel.engraving(640,14,1380,false)
  for(const s of [-1,1]){
   const x=640+413*s
   fade(x,28,1,52,['transparent','#fff1b43f','transparent'],true)
   enamel.sun(x,14,4.5,'#c4a975')
  }
  enamel.glint(640,14,280,.3)
 })
 g.drawImage(mat,0,611,1280,105)
 rect(0,716,1280,4,'#05070b')
}
function scoreRibbon(x,y,v,accent,sz=24){
 const {glow,engraving,sun}=enamel
 glow(x,y,391,47,'#01050b',.86)
 const width=Math.min(640,Math.max(208,String(v).length*sz*.61+116))
 const k=width/2
 for(let s of [1,-1]){
  sun(x+s*k,y,5,accent)
  engraving(x+s*(k+41),y,81,false)
 }
 txt(v,x,y,sz,accent,2*k-20,'center',true)
}
function slotSeal(x,y,r,a=1){
 g.save();g.translate(x,y);g.scale(r/24,r/24)
 g.globalAlpha*=a
 g.shadowColor='#020202cc';g.shadowBlur=8;g.shadowOffsetY=3
 g.beginPath();g.arc(0,0,24,0,Math.PI*2);g.fillStyle='#000812cd';g.fill()
 g.shadowColor='transparent';g.shadowBlur=g.shadowOffsetY=0
 const metal=g.createLinearGradient(0,-24,0,24)
 metal.addColorStop(0,'#4e3e25');metal.addColorStop(.65,'#8b7559');metal.addColorStop(1,'#d7b672')
 g.strokeStyle=metal;g.lineWidth=1.2;g.stroke()
 g.beginPath();g.arc(0,0,20,0,Math.PI*2);g.strokeStyle='#ac8b5557';g.stroke()
 enamel.sun(0,0,11,'#b59b68',Math.PI/4);g.restore()
}
function indexTab(o,num,sel,col){
 const {angle,x,y,w}=o
 // Keep the key hint locked to the low edge even when cards pitch during orbit.
 const contour=o.model?.outline
 let base=y+.72*w
 if(contour){
  const xs=[]
  for(let j=0;j<contour.length;j++){
   const [a,b]=contour[j],[c,d]=contour[(j+1)%contour.length]
   if((a<=x&&c>x)||(c<=x&&a>x))xs.push(b+(x-a)*(d-b)/(c-a))
  }
  if(xs.length)base=Math.max(...xs)
 }
 const h=Math.min(606,base-3)
 if(sel){
  // Arabic key labels remain stable. The enamel seal records resolution order.
  g.save();g.translate(x,h)
  const edge=g.createLinearGradient(-14,-12,14,12)
  edge.addColorStop(0,'#fff1bc');edge.addColorStop(.44,'#a46931');edge.addColorStop(.77,'#d8b16b');edge.addColorStop(1,'#6a3921')
  poly([-14,-12,14,-12,14,5,0,13,-14,5],'#1a100b',edge)
  poly([-11,-10,11,-10,11,4,0,10,-11,4],'#80221c')
  txt(o.i+1,0,-1,15,'#fff5d8',17,'center',true)
  poly([14,-10,41,-10,46,-1,41,8,14,8],'#110f16ef',edge)
  txt(['I','II','III','IV','V'][num-1]||'',29,-1,12,col,21,'center',true)
  g.restore();return
 }
 g.save();g.translate(x,h)
 poly([-11,-11,11,-11,11,5,0,11,-11,5],'#070f16ed','#ac8f5a')
 txt(num,0,-1,14,'#f5dfb7',17)
 g.restore()
}
function navIcon(key,x,y,c){
 g.save();g.translate(x,y);g.strokeStyle=c;g.lineWidth=1.45;g.lineCap='round';g.lineJoin='round'
 function line(...v){g.beginPath();g.moveTo(v[0],v[1]);for(let j=2;j<v.length;j+=2)g.lineTo(v[j],v[j+1]);g.stroke()}
 function circle(x,y,r){g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.stroke()}
 switch(key){
 case 'vmenu':line(-4,-6,-4,6);line(3,-6,3,6);break
 case 'vdeck':g.rotate(-.21);g.strokeRect(-6,-7,10,14);line(7,-5,7,9,-3,9);enamel.sun(-1,0,3.1,c);break
 case 'vguide':case 'vhelp':
  line(-9,-6,-3,-6,0,-4,3,-6,9,-6,9,6,3,6,0,8,-3,6,-9,6,-9,-6);line(0,-4,0,7);break
 case 'vcurse':line(0,-9,7,-2,4,6,0,9,-4,6,-7,-2,0,-9);circle(0,0,2.3);break
 case 'lens':line(-10,0,-5,-4,0,-5,5,-4,10,0,5,4,0,5,-5,4,-10,0);circle(0,0,2.5);break
 case 'collection':line(0,-10,8,0,0,10,-8,0,0,-10);enamel.sun(0,0,4,c);break
 case 'settings':circle(0,0,6);circle(0,0,2);for(let i=0;i<8;i++){g.rotate(Math.PI/4);line(0,6,0,8.6)}break
 case 'sound':line(-8,-3,-4,-3,0,-7,0,7,-4,3,-8,3,-8,-3)
  if(mute){line(4,-3,9,3);line(4,3,9,-3)}
  else for(let i of [5,8]){g.beginPath();g.arc(0,0,i,-.79,.79);g.stroke()}break
 }
 g.restore()
}
function deckNav(key,label,x,w,icon=true){
 const a=enamel.mood(key)
 if(a){enamel.glow(x,28,w*.64,35,'#e3b45f',a*.14);enamel.glint(x,49,w*.53,a*.96)}
 const c=a>.26?'#fff1c7':'#d6bc8d'
 if(icon)navIcon(key,x-w/2+15,28,c)
 txt(label,x+(icon?13:0),28,17,a>.26?'#fffff5':'#eadcc0',w-(icon?32:8))
 hit(key,label,x,28,w,51)
}

