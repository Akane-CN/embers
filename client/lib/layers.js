 // Color extensions underneath occluding silhouettes. Construct a pull-push
 // pyramid in texture space, then sample only newly exposed pixels.
 function fillOcclusion(src,mask,w,h){
  const {min,max,floor}=Math
  let levels=[],buf=src.slice(),bit=new Uint8Array(w*h)
  for(let i=0;i<w*h;i++)bit[i]=mask[4*i+3]<8?1:0
  while(w>1||h>1){
   levels.push({buf,bit,w,h})
   let X=(w+1)>>1,Y=(h+1)>>1,B=new Uint8ClampedArray(X*Y*4),M=new Uint8Array(X*Y)
   for(let y=0;y<Y;y++)for(let x=0;x<X;x++){
    let count=0,r=0,g=0,b=0
    for(let j=2*y;j<min(2*y+2,h);j++)for(let i=2*x;i<min(2*x+2,w);i++){
     let p=j*w+i;if(bit[p]){count++;r+=buf[p*4];g+=buf[p*4+1];b+=buf[p*4+2]}
    }
    if(count){let p=y*X+x;M[p]=1;B[4*p]=r/count;B[4*p+1]=g/count;B[4*p+2]=b/count}
   }
   w=X;h=Y;buf=B;bit=M
  }
  while(levels.length){
   let l=levels.pop()
   for(let i=0;i<l.h;i++)for(let j=0;j<l.w;j++){
    let idx=i*l.w+j;if(l.bit[idx])continue
    let x=max(0,j*.5-.25),y=max(0,i*.5-.25),x0=floor(x),y0=floor(y),x1=min(x0+1,w-1),y1=min(y0+1,h-1)
    x-=x0;y-=y0
    for(let k=0;k<3;k++)l.buf[idx*4+k]=((1-x)*buf[4*(y0*w+x0)+k]+x*buf[4*(y0*w+x1)+k])*(1-y)+((1-x)*buf[4*(y1*w+x0)+k]+x*buf[4*(y1*w+x1)+k])*y
   }
   buf=l.buf;w=l.w;h=l.h
  }
  return buf
 }

// Match colour boundaries within a small band of the authored path. Two
// restricted distance transforms let narrow silhouettes snap to painted
// edges. Outside the band the artist's topology always wins.
function edgeCut(raw,data,n,band){
 const m=n*n, radius=Math.max(3,Math.round(n*band)),bandPx=[]
 const dist=new Uint16Array(m)
 for(let j=0;j<m;j++){
  const s=raw[4*j+3]>127
  dist[j]=(j%n&&s!==(raw[4*j-1]>127)||j>=n&&s!==(raw[4*(j-n)+3]>127))?0:radius
  if(j>=n&&dist[j]>dist[j-n]+1)dist[j]=dist[j-n]+1
  if(j%n&&dist[j]>dist[j-1]+1)dist[j]=dist[j-1]+1
 }
 for(let j=m-1;j>=0;j--){
  if(j+n<m&&dist[j]>dist[j+n]+1)dist[j]=dist[j+n]+1
  if((j+1)%n&&dist[j]>dist[j+1]+1)dist[j]=dist[j+1]+1
  if(dist[j]<radius)bandPx.push(j)
 }
 const into=new Float32Array(m),out=new Float32Array(m)
 const left=new Float32Array(m),up=new Float32Array(m)
 function cost(i,j){
  const d=Math.max(Math.abs(data[i]-data[j]),Math.abs(data[i+1]-data[j+1]),Math.abs(data[i+2]-data[j+2]))
  return 1+Math.min(26,d*d*.0028)
 }
 for(let j=0;j<m;j++){
  const i=j*4
  if(raw[i+3]>127)out[j]=1e5
  else into[j]=1e5
  if(dist[j]<radius)out[j]=into[j]=1e5
  if(dist[j]<radius||j%n&&dist[j-1]<radius||j>=n&&dist[j-n]<radius){
   left[j]=j%n?cost(i,i-4):1e5
   up[j]=j>=n?cost(i,i-4*n):1e5
  }
 }
 for(let t=0;t<4;t++){
  const f=t&1
  for(let a=0;a<bandPx.length;a++){
   const j=bandPx[f?bandPx.length-1-a:a]
   const lo=j>0?j-1:0,hi=j+1<m?j+1:j,top=j>=n?j-n:j,bottom=j+n<m?j+n:j
   const l=left[j],r=left[hi],u=up[j],d=up[bottom]
   into[j]=Math.min(into[j],into[lo]+l,into[hi]+r,into[top]+u,into[bottom]+d)
   out[j]=Math.min(out[j],out[lo]+l,out[hi]+r,out[top]+u,out[bottom]+d)
  }
 }
 const result=raw.slice()
 for(const j of bandPx){
  const i=4*j+3
  const vote=(out[j]-into[j])/(out[j]+into[j]+1)
  const prior=(raw[i]/255-.5)*(.31+dist[j]/radius)
  result[i]=255*(.5+1.7*(vote+prior))
 }
 // A subpixel fringe removes stair-stepping without softening fine details.
 const a=result.slice()
 for(const j of bandPx)if(j>=n&&j<m-n&&j%n&&(j+1)%n){
  const i=4*j+3
  result[i]=(a[i]*9+a[i-4]+a[i+4]+a[i-4*n]+a[i+4*n])/13
 }
 return result
}

// Connected subjects share one exposure, including their cast light or
// reflection. Only open sky, water or a dark gap can reveal the underprint.
// Local units are percent of the atlas cell, prior to the bezel crop.
function exposures(skin,id){
 const key=skin*100+id
 const design={
  101:'-3 41 13 48 14 58 41 29 10 13 22 2 46 19 51 21 65 -2 80 -2 84 6 67 24 72 29 73 43 81 50 87 52 103 49 103 103 -3 103/9 12 21 2 49 21 63 33 78 45 72 55 43 33',
  301:'-2 78 30 68 36 60 39 47 35 43 41 38 48 33 54 29 56 26 81 -2 91 6 66 31 100 50 93 62 74 48 76 70 88 70 90 76 103 78 103 103 -2 103/21 8 33 0 63 23 67 30 35 69 23 62 49 31 52 28',
  102:'-3 53 16 56 20 64 24 61 21 54 26 48 48 39 58 34 60 29 42 24 31 18 33 -1 76 -2 79 20 81 25 75 33 77 45 64 64 65 71 78 72 83 59 96 46 104 44 103 103 -2 103',
  302:'-3 103 2 98 10 80 16 71 10 72 15 62 25 54 47 48 50 31 41 27 10 28 8 -2 77 -2 77 19 81 25 74 33 82 44 81 55 70 71 68 87 82 95 104 97 104 104',
  104:'-2 48 9 42 8 39 18 33 39 30 46 31 61 22 81 13 93 10 97 12 95 19 78 47 73 50 73 66 86 57 103 50 103 104 -2 103',
  304:'-2 55 13 60 22 53 33 38 40 32 25 23 11 17 15 12 40 11 51 17 70 8 93 0 98 6 81 42 78 57 68 81 85 80 102 73 102 102 -1 102',
  106:'-2 47 15 44 27 54 34 53 39 57 60 57 74 51 88 51 102 45 102 102 -2 102',
  306:'-1 32 10 33 13 49 26 51 29 42 34 55 60 61 61 51 65 64 80 69 82 61 85 70 90 73 96 59 102 52 103 103 -3 103',
  107:'-2 59 18 60 25 70 22 51 10 36 30 29 42 16 55 6 96 2 94 56 85 64 96 61 102 67 102 104 -2 104',
  307:'-2 34 12 31 18 9 38 11 48 1 70 -2 84 16 100 26 103 40 88 62 82 78 102 78 102 104 -2 104',
  117:'-2 48 16 51 20 39 25 32 31 31 30 24 41 20 67 9 78 -3 103 -3 103 28 84 29 72 36 51 38 51 40 75 44 103 59 103 103 -2 103',
  317:'-3 -2 103 -2 103 21 91 23 93 35 103 54 103 103 -2 103 -2 53 29 40 41 31 47 25 36 28 17 35 -1 46',
  129:'-2 44 11 53 22 64 28 69 30 48 38 38 48 33 39 31 38 10 55 4 66 4 70 3 75 31 76 45 70 53 70 67 80 64 86 55 93 50 102 53 103 103 -2 103',
  329:'-2 78 17 68 18 57 24 48 40 36 26 28 29 17 39 16 37 -1 64 -1 74 38 66 63 76 58 83 37 90 44 91 19 95 14 103 12 103 103 -3 103',
  135:'-2 -2 57 -2 71 9 74 37 78 38 94 14 100 17 83 49 95 50 104 55 104 104 -2 104',
  335:'-2 -2 66 -2 75 15 72 37 77 42 94 9 99 11 85 50 95 49 103 56 103 103 -3 103',
  145:'-2 -2 103 -2 103 30 90 28 73 41 82 44 103 39 103 59 83 61 64 54 63 62 75 68 90 68 103 56 103 103 -2 103 -2 56 11 62 23 59 36 52 30 44 12 55 -2 57 -2 36 6 37 14 28 -2 31',
  345:'-2 -2 103 -2 103 27 88 27 94 39 103 44 103 55 84 50 75 44 66 54 54 59 57 66 81 77 103 81 102 103 -3 103 -3 66 10 66 21 58 17 47 9 57 -2 58',
  143:'-2 36 3 36 6 44 9 38 13 35 22 34 28 42 28 59 24 62 37 63 29 57 31 47 27 44 30 32 43 22 42 15 59 10 71 21 70 25 89 3 94 8 80 26 74 38 61 59 70 56 86 52 94 51 98 59 95 75 102 77 102 102 -2 102',
  343:'-2 34 7 37 12 42 18 38 29 36 37 30 43 20 48 15 49 9 54 7 58 10 59 19 59 27 63 28 76 8 79 11 67 34 60 42 60 57 74 52 79 49 82 42 83 34 89 27 96 26 99 31 98 55 89 54 89 37 88 38 88 61 83 77 104 79 104 104 -3 104',
  319:'-3 -2 43 11 43 7 50 1 57 8 58 11 104 -2 104 28 60 18 63 27 60 30 68 78 79 89 102 99 102 103 -4 103 -2 90 7 86 10 76 17 69 20 66 26 67 33 70 40 30 38 27 40 18 -3 28',
  119:'-3 12 43 18 43 14 50 6 58 14 59 18 103 12 103 34 59 24 61 28 59 32 63 66 73 66 80 83 85 75 96 70 103 76 103 104 -1 104 -1 51 14 47 20 54 29 45 34 45 41 52 42 32 41 25 -2 34',
  341:'-2 84 5 83 19 80 21 66 26 56 32 48 44 38 47 29 50 21 47 -2 62 -2 65 10 79 9 80 16 70 22 67 26 73 44 69 53 67 63 73 83 103 85 103 103 -2 103',
  37:'-2 34 7 35 9 25 11 37 13 37 16 14 18 36 20 34 21 24 23 40 27 39 28 48 31 39 33 49 34 55 38 52 40 61 42 60 43 56 44 61 48 62 49 59 51 61 54 62 55 54 56 62 64 61 66 55 67 64 70 56 73 58 76 49 77 56 82 52 86 54 89 47 92 41 95 47 98 56 103 55 102 102 -3 102',
  62:'-2 44 8 46 16 48 12 42 14 38 18 22 23 17 21 12 22 7 30 3 39 3 54 7 60 13 56 24 55 31 64 34 68 39 103 51 103 65 64 50 55 46 52 52 59 54 67 59 71 66 70 86 76 99 -1 104'
 }
 if(design[key])return {path:design[key],reach:key===37?4.8:key===343?3.2:[106,306,129,329].includes(key)?3.8:[135,335,145,345,117,317].includes(key)?1.95:2.65,guard:.007}
 if(skin===0&&[1,2,3,4,8,13,14,15,17,18,22,23,25,26,27,28,30,31,36,43,45,47,48,49,50,51,52,53,54,55,63].includes(id)){
  return {path:cutPaths(skin,id).join('/'),reach:[2,4,15,18,47,63].includes(id)?4.4:2.9,guard:.018}
 }
 return null
}

// Underprinting is masked by the foreground. A finely ruled dial, distant
// stars and thin moving clouds appear only in the exposed negative space.
// No object is copied out of the picture to create this depth plane.
function dialPlate(ctx,skin,id,random){
 const ink=skin===3,folio=skin===0
 const gold=ink?'#2a2024':folio?'#f8d7a0':'#fff2b9'
 const cx=45+random()*12,cy=31+random()*19, tau=Math.PI*2
 ctx.save();ctx.translate(cx,cy)
 function arc(r,width,from=0,to=tau){
  ctx.lineWidth=width;ctx.beginPath();ctx.arc(0,0,r,from,to);ctx.stroke()
 }
 ctx.strokeStyle=gold;ctx.fillStyle=gold
 const rad=29+random()*12
 ctx.globalAlpha=ink?.48:.56
 arc(rad,.16);arc(rad+1.7,.23);arc(rad+1.1,.08);arc(rad-4,.09);arc(rad+10,.1)
 const offset=id*.25
 ctx.rotate(offset)
 for(let j=0;j<120;j++){
  ctx.rotate(tau/120)
  const maj=!(j%10),a=rad+.04
  ctx.lineWidth=maj?.23:.13
  ctx.beginPath();ctx.moveTo(0,a);ctx.lineTo(0,a-(maj?3.6:j%2?.65:1.34));ctx.stroke()
  if(maj){
   ctx.beginPath();ctx.moveTo(0,a+5.1);ctx.lineTo(.68,a+2.9);ctx.lineTo(0,a+1.5);ctx.lineTo(-.68,a+2.9);ctx.fill()
   arc(rad-2,.09,Math.PI*.5,Math.PI*.58)
  }
 }
 ctx.globalAlpha=ink?.28:.4
 for(let j=0;j<5;j++){
  ctx.rotate(tau/5)
  ctx.beginPath();ctx.moveTo(0,rad+10);ctx.lineTo(rad*.62,rad*.43);ctx.lineTo(rad+5,0);ctx.lineWidth=.115;ctx.stroke()
 }
 ctx.restore()
 ctx.save()
 for(let j=0;j<100;j++){
  let x=100*random(),y=96*random(),d=.09+random()**3*.63
  ctx.globalAlpha=(ink?.72:.94)*(.34+random()*.66)
  ctx.fillStyle=gold;ctx.beginPath()
  if(j%5===0){
   for(let i=0;i<8;i++){
    let r=i%2?d*.4:d*2.3;ctx.lineTo(x+Math.cos(i*tau/8)*r*.7,y+Math.sin(i*tau/8)*r)
   }
  }else ctx.arc(x,y,d*.55,0,tau)
  ctx.fill()
 }
 ctx.restore()
}

// Original foreground ornament. Ink feathers, illuminated leaves and
// filaments cross the silhouette independently, below the fixed frame.
function rimPlate(ctx,skin,id,random){
 const ink=skin===3,folio=skin===0,s=id/13|0
 const dark=ink?'#121018':folio?'#241725':['#481d1b','#0d2139','#431228','#0d2921'][s]
 const trim=ink?'#e4e2de':folio?'#ffd490':['#ffc568','#e7d4fb','#ffaea9','#f8df9a'][s]
 const tone=ink?'#494449':folio?'#784528':['#c7671b','#756d9d','#a32c40','#918340'][s]
 const tau=Math.PI*2
 function leaf(x,y,len,w,a,alpha){
  ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.scale(w,len)
  ctx.globalAlpha=alpha
  const grad=ctx.createLinearGradient(-.34,0,.38,0)
  grad.addColorStop(0,dark);grad.addColorStop(.48,tone);grad.addColorStop(.54,dark);grad.addColorStop(1,trim)
  ctx.fillStyle=grad;ctx.strokeStyle=trim;ctx.lineWidth=.022
  ctx.beginPath();ctx.moveTo(0,0)
  ctx.bezierCurveTo(-.48,-.23,-.39,-.64,.23,-1)
  ctx.bezierCurveTo(.12,-.66,.54,-.38,0,0)
  ctx.fill();ctx.stroke()
  ctx.lineWidth=.013;ctx.beginPath()
  ctx.moveTo(0,.14);ctx.quadraticCurveTo(-.075,-.51,.19,-.92)
  for(let j=1;j<=6;j++){
   const u=j*.099
   ctx.moveTo(-.032+u*u*.21,-u);ctx.lineTo(-.21+u*u*.52,-u-.16)
   ctx.moveTo(-.03+u*u*.21,-u);ctx.lineTo(.19,-u-.1)
  }
  ctx.stroke();ctx.restore()
 }
 ctx.save()
 for(const side of [-1,1]){
  ctx.save()
  ctx.translate(50+side*(folio?38:48),97+random()*3)
  ctx.scale(-side,1)
  if(!folio){
   ctx.strokeStyle=trim;ctx.lineWidth=.24
   ctx.beginPath();ctx.moveTo(-6,5);ctx.quadraticCurveTo(1,-12,14,-15);ctx.stroke()
   for(let j=0;j<5;j++)leaf(-2+j*2.9,1-j*3.95+.19*j*j,8+random()*6,4.3+random()*3,(j%2?-.34:1.36)+random()*.26,.96)
  }else{
   ctx.strokeStyle=trim;ctx.lineWidth=.185;ctx.globalAlpha=.71
   for(let j=0;j<3;j++){
    ctx.beginPath();ctx.moveTo(-9,j-28);ctx.bezierCurveTo(-1,j-22,3+j,-1,30,0);ctx.stroke()
   }
  }
  ctx.restore()
 }
 for(let i=0;i<31;i++){
  const x=6+random()*88,y=5+random()*88,rad=.14+random()**2*.56
  if(x>32&&x<68&&y<70)continue
  if(!folio&&i%5===0)leaf(x,y,2.4+random()*2.35,1.4+random()*1.75,random()*tau,.88)
  else{
   ctx.fillStyle=ink?'#e6e4e1':trim;ctx.globalAlpha=.58+.41*random()
   ctx.beginPath();ctx.ellipse(x,y,.58*rad,rad*1.56,.61,0,tau);ctx.fill()
  }
 }
 ctx.restore()
}
function mountIllustration(skin,id,atlas,width,surface){
 const folio=skin===0,n=Math.min(560,Math.max(160,Math.ceil(width)))
 const suit=id/13|0,r=id%13,royal=r>=9&&r<=11
 if(![0,1,3].includes(skin))throw Error('Only illustrated editions use cutouts')
 const cols=folio?4:royal?4:5,rows=folio?4:royal?3:4
 const cell=folio?id%16:royal?suit*3+r-9:suit%2*10+(r===12?9:r)
 const prefix=skin===1?'garden':'ink'
 const img=atlas[folio?'folios'+(id>>4):royal?(skin===1?'court':prefix+'Court'):prefix+(suit<2?'A':'B')]
 const w=img.width/cols,h=img.height/rows,pad=folio?3.5:3
 const fresh=()=>surface(n,n).getContext('2d',{willReadFrequently:true})
 const src=fresh(),mask=fresh(),body=fresh(),dial=fresh(),near=fresh(),u=n/100
 src.imageSmoothingQuality='high'
 src.drawImage(img,w*(cell%cols)+pad,h*(cell/cols|0)+pad,w-2*pad,h-2*pad,0,0,n,n)
 const carve=exposures(skin,id)
 const contour=carve?.path||cutPaths(skin,id).join('/')
 mask.scale(u,u)
 mask.lineWidth=carve?.guard*n/u||3;mask.lineJoin='round'
 for(const p of contour.split('/')){
  const a=p.split(' ')
  mask.beginPath()
  if(a[0]==='E'){
   const [x,y,rx,ry,deg=0]=a.slice(1).map(Number)
   mask.ellipse(x,y,rx,ry,deg*Math.PI/180,0,Math.PI*2)
  }else{
   const v=a.map(Number)
   mask.moveTo(v[0],v[1])
   for(let j=2;j<v.length;j+=2)mask.lineTo(v[j],v[j+1])
  }
  mask.closePath();mask.fill();mask.stroke()
 }
 const raw=mask.getImageData(0,0,n,n).data
 const original=src.getImageData(0,0,n,n)
 const color=original.data,flags=carve?edgeCut(raw,color,n,.012):raw
 if(carve){
  // Reconstruct only fully occluded texels. Never mirror the painted edge.
  // Partly covered pixels keep the exact original color at zero rotation.
  const hole=flags.slice()
  for(let j=3;j<hole.length;j+=4)hole[j]=flags[j]>230?255:0
  const exposed=src.createImageData(n,n)
  exposed.data.set(fillOcclusion(color,hole,n,n))
  src.putImageData(exposed,0,0)
 }
 for(let j=3;j<flags.length;j+=4)color[j]=flags[j]
 body.putImageData(original,0,0)
 let seed=id*9127+skin*17+191
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 dial.scale(u,u);near.scale(u,u)
 dialPlate(dial,skin,id,random);rimPlate(near,skin,id,random)
 const plate=(ctx,dx,dy,role)=>({texture:ctx.canvas,dx,dy,role})
 const drift=carve?-carve.reach*.52:2.15
 const planes=[
  plate(src,drift,drift*.77,'ground'),
  plate(dial,-5.1,-3.7,'tracery'),
  plate(body,carve?carve.reach*.48:drift,carve?carve.reach*.36:drift*.77,'subject'),
  plate(near,7.75,5.2,'foreground')]
 function paint(g,x,y,size,a,b){
  const norm=Math.max(1,Math.hypot(a,b)/1.12)
  a/=norm;b/=norm
  g.save();g.translate(x,y);g.scale(size/100,size/100)
  g.beginPath();g.rect(0,0,100,100);g.clip()
  for(const p of planes)g.drawImage(p.texture,p.dx*a,p.dy*b,100,100)
  g.restore()
 }
 return {planes,paint,cut:!!carve}
}
