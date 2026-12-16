function makeDepth(raw,base,id,W,canvas){
 const H=W*1.5,S=W/768,{abs,min,max,sin,cos,PI,hypot,floor}=Math,tau=PI*2
 function surface(w=W,h=H){return canvas(w,h).getContext('2d')}
 const face=surface(), art=surface(), card=surface()
 art.drawImage(raw,0,0,W,H);face.drawImage(base,0,0,W,H)
 let data=art.getImageData(0,0,W,H),sheets=[]
 function path(m,d){
  m.beginPath()
  for(const part of d.split('Z')){
   let v=part.replace('M','').trim().split(/ +/).map(Number)
   if(v.length<4)continue
   m.moveTo(v[0],v[1]);for(let i=2;i<v.length;i+=2)m.lineTo(v[i],v[i+1])
   m.closePath()
  }
 }
 function makeLayer(d,z,mask){
  let im=surface(),light=surface(),p=im.createImageData(W,H),q=light.createImageData(W,H)
  const a=p.data,b=q.data,t=d.data
  a.set(t)
  for(let k=W*4;k<t.length-4*W;k+=4){
   let opacity=mask?mask[k+3]:255
   if(mask)a[k+3]=opacity
   if(!opacity)continue
   let e=abs(t[k-4]-t[k+4])+abs(t[k-4*W+1]-t[k+4*W+1])+abs(t[k+2]-t[k-2])
   let c=max(t[k],t[k+1],t[k+2])
   let edge=mask?max(0,255-min(mask[k-1],mask[k+7],mask[k-4*W+3],mask[k+4*W+3])):0
   b[k]=b[k+1]=b[k+2]=255;b[k+3]=opacity/255*min(229,e*.72+edge*(z<0?0:.09)+max(c-105,0)*.61)
  }
  im.putImageData(p,0,0);light.putImageData(q,0,0)
  sheets.unshift({im:im.canvas,z,light:light.canvas})
 }
 const planes=scenePlanes(id)
 let beam=null
 for(const plane of [...planes].reverse()){
  const {z,shapes}=plane,m=surface();m.scale(S,S)
  for(let d of shapes){path(m,d);m.fill('evenodd')}
  let matte=m.getImageData(0,0,W,H).data
  const alpha=id===19?matte:alignMatte(matte,data.data,W,H)
  contactMask(plane,alpha,W,H)
  if(id===19){
   // Only the breaking wave is closer to the eye than the island.
   const surf=alpha.slice()
   for(let i=0;i<W*H;i++){
    const y=(i/W|0)*512/W
    surf[i*4+3]=255*min(1,max(0,(y-698)/15))
   }
   makeLayer(data,67,surf)
  }
  makeLayer(data,z,alpha)
  if(id===19)beam=beaconOptics(data,W,H,surface)
  m.lineWidth=id===19?9:z<0?15:21;m.lineJoin='round'
  for(let d of shapes){path(m,d);m.stroke()}
  const expanded=m.getImageData(0,0,W,H).data
  const back=fillOcclusion(data.data,expanded,W,H)
  if(id===19)restoreSky(back,data.data,expanded,W,H)
  data.data.set(back)
 }
 makeLayer(data,-44)
 const bend=localProjection(id,planes,sheets,W,H)
 let seed=189+id,random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 const [cx,cy,r,accent]=lighting(id),group=Math.floor(id/13)
 const dust=Array.from({length:144},()=>[random()*768,random()*1152,random(),random(),random()*tau])
 const prism=['#ffae61','#fff5a8','#75ffc7','#72e5ff','#918bff','#f88aff','#ff8c8f']
 function spectrum(g,x,y,angle,alpha=1){
  let grad=g.createLinearGradient(x-540,y-360-angle*130,x+540,y+360+angle*130)
  for(let i=0;i<=12;i++)grad.addColorStop(i/12,prism[i%prism.length])
  return grad
 }
 function star(g,x,y,size,c){
  g.fillStyle=c;g.beginPath()
  for(let i=0;i<8;i++){
   let a=i*PI/4,R=i%2?.17*size:size
   g.lineTo(x+R*cos(a)*.76,y+R*sin(a))
  }
  g.closePath();g.fill()
 }
 function ring(g,x,y,rad,angle,tilt,col,level){
  g.save();g.translate(x,y);g.rotate(angle)
  g.strokeStyle=col;g.lineWidth=level?1.45:1.1
  for(let R of [rad,rad+6,rad+39]){
   g.beginPath();g.arc(0,0,R,0,tau);g.stroke()
  }
  let N=[72,48,42,54][group]
  if(!level)N*=2
  g.lineJoin='round'
  for(let j=0;j<N;j++){
   g.rotate(tau/N)
   let major=j%6===0,L=major?27:j%3===0?15:5
   g.beginPath()
   if(group===1){
    if(major){
     g.arc(0,rad+22,7.5,0,tau)
     g.moveTo(-5,rad+16.5);g.quadraticCurveTo(5,rad+23,-5,rad+27.5)
    }else g.arc(0,rad+17,j%3?1.1:2.3,0,tau)
   }else if(group===2){
    g.moveTo(0,rad+7);g.quadraticCurveTo(8,rad+12,major?7:4,rad+9+L)
    g.quadraticCurveTo(5,rad+15,0,rad+7)
   }else if(group===3){
    g.moveTo(0,rad+8);g.lineTo(major?6:2,rad+10+L*.4);g.lineTo(0,rad+9+L);g.lineTo(major?-6:-2,rad+10+L*.4);g.closePath()
   }else{
    g.moveTo(0,rad+8);g.lineTo(0,rad+8+L)
   }
   g.stroke()
   if(major)star(g,0,rad+39,8,col)
  }
  g.restore()
 }
 const edge=surface(),shine=surface()
 edge.scale(S,S)
 edge.save();edge.beginPath();edge.rect(0,0,768,1152);edge.roundRect(14,14,740,1124,21);edge.clip('evenodd');edge.drawImage(face.canvas,0,0,768,1152);edge.restore()
 edge.save();path(edge,'31 4 214 4 214 347 123 412 31 347 Z');edge.clip();edge.drawImage(face.canvas,0,0,768,1152);edge.restore()
 // The normal to the face sets both the projected depth and the specular sweep.
 function render(tilt,pitch,depth=1){
  let g=card;g.resetTransform();g.clearRect(0,0,W,H);g.scale(S,S);g.save()
  g.beginPath();g.roundRect(11,11,746,1130,23);g.clip();g.fillStyle='#050715';g.fillRect(0,0,768,1152)
  let x=384+tilt*650+pitch*130,y=576,a=tilt*.32
  const col=spectrum(g,x,y,pitch)
  function pos(z){return scenePose(id,z,tilt,pitch,depth)}
  function sparks(near){
   g.save();g.globalCompositeOperation='lighter'
   for(let [u,v,k,f,phase] of dust){
    if((f>.58)!==near)continue
    let z=(near?38: -45)+26*f,px=u+z*tilt*depth,py=v+z*pitch*.76*depth
    if(near&&(id%13>=9)&&px>255&&px<535&&py>174&&py<590)continue
    let b=.5+.5*cos(phase+tilt*6+pitch*4),sz=(k>.85?11:3.3)*(.55+.7*b)
    g.globalAlpha=(near?.72:.52)*(.22+b*.78)
    star(g,px,py,sz,k>.83?'#fffcea':k>.45?accent:col)
    if(k>.85){g.globalAlpha*=.15;g.beginPath();g.arc(px,py,sz*.6,0,tau);g.fill()}
   }
   g.restore()
  }
  if(bend)bend(tilt,pitch,depth)
  for(let [index,l] of sheets.entries()){
   let p=pos(l.z)
   if(beam&&l.z===34)projectBeam(g,beam,p,tilt*depth,pitch*depth)
   // Reflect the scene just outside the trim, including at diagonal corners.
   paintSheet(g,l.im,p,id!==30||l.z<0)
   if(index===0){
    let C=cx*p[2]/768+p[0],D=cy*p[3]/1152+p[1]
    g.save();g.globalCompositeOperation='screen';g.globalAlpha=.70
    ring(g,C,D,r+15,a*.4,tilt,col,true)
    g.globalAlpha=.32;ring(g,C+18*tilt*depth,D+12*pitch*depth,r+78,-a*.63,tilt,accent,false)
    g.restore();sparks(false)
   }
   shine.resetTransform();shine.clearRect(0,0,W,H);shine.scale(S,S)
   shine.drawImage(l.light,...p);shine.globalCompositeOperation='source-in';shine.fillStyle=col;shine.fillRect(0,0,768,1152)
   shine.globalCompositeOperation='source-over'
   g.save();g.globalCompositeOperation='screen';g.globalAlpha=index===0?.55:.98;g.drawImage(shine.canvas,0,0,768,1152);g.restore()
  }
  sparks(true)
  g.save();g.globalCompositeOperation='screen'
  let band=g.createLinearGradient(x-242,405-pitch*65,x+242,747+pitch*65)
  ;['#be7fff00','#67d8ff10','#6effed20','#fff9df25','#fe91f218','#826cff00'].forEach((v,i)=>band.addColorStop(i/5,v))
  g.fillStyle=band;g.fillRect(0,0,768,1152)
  // Dichroic coating concentrated near the perimeter.
  for(let side of [-1,1]){
   g.save();if(side===1){g.translate(768,1152);g.rotate(PI)}
   for(let k=0;k<9;k++){
    let offset=side*(tilt*173+pitch*48)+k*8
    g.beginPath();g.moveTo(-180+offset,100);g.bezierCurveTo(243+offset,520,-80+offset,885,520+offset,1190)
    g.strokeStyle=prism[(k+id)%7];g.globalAlpha=k===1?.085:.045;g.lineWidth=k===1?2:16;g.stroke()
   }
   g.restore()
  }
  g.restore()
  // Inner shadow and a fine iridescent bevel on the stationary glass.
  for(let i=0;i<11;i++){g.lineWidth=5;g.strokeStyle='rgba(0,3,17,'+(.21-.018*i)+')';g.beginPath();g.roundRect(14+3*i,14+3*i,740-6*i,1124-6*i,20);g.stroke()}
  g.strokeStyle=col
  for(let [d,w] of [[16,5],[23,1.3]]){g.lineWidth=w;g.beginPath();g.roundRect(d,d,768-2*d,1152-2*d,19);g.stroke()}
  for(let i=0;i<4;i++){
   g.save();g.translate(i%2?768:0,i>1?1152:0);g.scale(i%2?-1:1,i>1?-1:1)
   g.lineWidth=2.1;g.beginPath()
   for(let L of [90,111]){g.moveTo(22,L);g.lineTo(L,22)}
   g.moveTo(34,91);g.lineTo(34,164);g.lineTo(23,192);g.moveTo(91,34);g.lineTo(164,34);g.lineTo(192,23);g.stroke()
   star(g,42,42,22,col);star(g,34,133,10,col);star(g,133,34,10,col);g.restore()
  }
  g.restore();g.drawImage(edge.canvas,0,0,768,1152)
  return g.canvas
 }
 return render
}
