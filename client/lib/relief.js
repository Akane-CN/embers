// Rigging data. Independent sheets can occlude each other. Only props carried by
// the same figure share a transform. Coordinates for seams are in the 192px sketch.
const rigGroups={
 8:[[0,1]],13:[[0,1]],22:[[0,1]],26:[[0,1]],27:[[0,1]],33:[[0,1]],34:[[0,1]],
 35:[[1,2]],36:[[0,1]],42:[[1,2]],46:[[0,1]],47:[[0,1]],48:[[0,1]],49:[[0,1]],51:[[0,1]]
}
const contactRows={
 2:[0,210,243],7:[1,204,235],13:[0,127,155],14:[1,211,240],15:[0,205,230],21:[0,200,237],28:[1,207,239],
 30:[1,170,192],32:[1,206,248],39:[0,207,239],43:[0,210,248],46:[0,226,260]
}
function scenePlanes(id){
 const list=layers(id).map(([z,d],i)=>({z,shapes:[d],i}))
 for(const group of rigGroups[id]||[]){
  const head=list[group[0]]
  for(const i of group.slice(1)){
   head.shapes.push(...list[i].shapes);head.z=Math.max(head.z,list[i].z);list[i]=null
  }
 }
 const row=contactRows[id]
 if(row)list[row[0]].ground=row.slice(1)
 if(id===13)list[0].z=1
 if(id===26)list[0].shapes.push('289 360 477 360 477 416 289 416')
 if(id===47)list[0].shapes.push('35 364 117 364 117 632 35 632 Z M 624 358 715 358 715 635 624 635')
 
 if(id===25)list[0].shapes.push('374 490 405 490 406 732 372 732')
 if(id===19)return [{z:34,shapes:[beaconPath]}]
 return list.filter(Boolean)
}
function scenePose(id,z,x,y,depth){
 const gain=id===19?1:([0,1,2,3,5,8,26,34,45].includes(id)?.72:[6,16,17,20,23,30,50].includes(id)?1:.90)
 const Z=z*depth*gain,scale=1+(id===19&&z===67?34*depth:Z)*.00011
 let Y=(id===19&&z===67?36*depth:Z)*y*(id===30&&z>0?.38:.62)+576*(1-scale)
 if(z===-44&&Y<0){
  const [,cy,r]=lighting(id)
  Y=Math.max(Y,Math.min(0,18-(cy-r)))
 }
 let X=Z*x+384*(1-scale)
 if(id===20&&z===-44)X=Math.max(-13,X)
 return [X,Y,768*scale,1152*scale]
}
// The surrounding floor blends into the distant plane. Blend only in featureless
// regions. These pixels may remain visible behind a foreground object.
function contactMask(layer,mask,W,H){
 if(!layer.ground)return
 const s=192/W
 for(let y=0,p=3;y<H;y++){
  let t=Math.max(0,Math.min(1,(y*s-layer.ground[0])/(layer.ground[1]-layer.ground[0])))
  const a=255*t*t*(3-2*t)
  for(let x=0;x<W;x++,p+=4)mask[p]=Math.max(mask[p],a)
 }
}
// A precise shoreline lets the water move behind the headland. The lantern
// aperture, railing and roof are part of the same opaque object.
const beaconPath='0 720 13 708 30 698 41 696 53 684 66 683 75 670 92 664 97 650 111 644 125 644 139 620 157 614 163 603 186 605 188 581 185 579 202 568 216 567 231 427 226 414 223 411 223 393 235 390 235 373 230 372 238 363 252 352 256 341 260 352 280 371 276 373 276 391 289 394 289 411 280 427 299 587 319 591 323 602 346 615 357 625 368 648 380 650 389 665 401 670 416 691 425 694 444 709 465 712 472 722 512 726 512 768 0 768'.replace(/\d+/g,s=>String(Number(s)*1.5))

// Split the two light cones into an additive optical pass. A local sky estimate
// retains cloud detail as it slides under the light. Nothing is baked into the PNG.
function beaconOptics(data,W,H,surface){
 const beam=surface(),light=beam.createImageData(W,H),b=light.data,src=data.data
 const s=W/512
 for(let x=0;x<W;x++){
  const u=(x+.5)/s-256,d=Math.abs(u),mid=383-u*.005
  const rad=5+d*.194
  const attenuation=Math.min(1,Math.max(0,(256-d)/98))
  for(let y=Math.floor(310*s);y<Math.ceil(454*s);y++){
   const v=(y+.5)/s,p=4*(y*W+x)
   const f=Math.min(1,Math.max(0,(rad+15-Math.abs(v-mid))/13))
   const falloff=attenuation*attenuation*(3-2*attenuation)*f*f*(3-2*f)
   // Compare against the analytic night-sky gradient instead of sampling
   // the top of the cone, which can contain a cloud or a piece of railing.
   const green=22+.094*(v-383),blue=69+.205*(v-383)
   for(let k=0;k<3;k++){
    const sky=k===0?0:k===1?green:blue
    b[p+k]=Math.round(Math.max(0,src[p+k]-sky)*falloff)
    src[p+k]-=b[p+k]
   }
   b[p+3]=255
  }
 }
 // Continue a narrow cone under the roof and behind the rail, clipping
 // all metal highlights out of the optical pass.
 for(let y=Math.floor(347*s);y<Math.ceil(422*s);y++)for(let x=Math.floor(221*s);x<Math.ceil(291*s);x++){
  const u=(x+.5)/s-256,v=(y+.5)/s,p=4*(y*W+x)
  if(Math.abs(u)>22&&v<391)continue
  const edge=Math.min(1,Math.max(0,(5.6+.14*Math.abs(u)-Math.abs(v-383))/2.6))
  b[p]=160*edge;b[p+1]=181*edge;b[p+2]=189*edge;b[p+3]=255
 }
 beam.putImageData(light,0,0)
 return beam.canvas
}
function projectBeam(g,im,pose,tx,ty){
 const [x,y,w,h]=pose
 g.save();g.translate(x+w*.5,y+h*383/768);g.scale(w/512,h/768)
 g.transform(1,-ty*.067+tx*.022,0,1,0,0)
 g.globalCompositeOperation='lighter'
 g.drawImage(im,-256,-383,512,768)
 g.restore()
}
function restoreSky(back,src,mask,W,H){
 for(let y=0;y<H;y++){
  const start=y*W
  let l=0,r=W-1
  while(l<W&&mask[4*(start+l)+3]===0)l++
  if(l>=W)continue
  while(r>0&&mask[4*(start+r)+3]===0)r--
  if(l<2||r>=W-2)continue
  for(let x=l;x<=r;x++){
   const t=(x-l+1)/(r-l+2),a=4*(start+Math.max(0,l-1-Math.min(x-l,l-1))),b=4*(start+Math.min(W-1,r+1+Math.min(r-x,W-r-2)))
   for(let k=0;k<3;k++)back[4*(start+x)+k]=(1-t)*src[a+k]+t*src[b+k]
  }
 }
}
function paintSheet(g,img,[x,y,w,h],pad){
 g.drawImage(img,x,y,w,h)
 if(!pad)return
 const ix=x>0?-1:x+w<768?1:0,iy=y>0?-1:y+h<1152?1:0
 for(let i of ix?[0,ix]:[0])for(let j of iy?[0,iy]:[0]){
  if(!i&&!j)continue
  g.save()
  g.translate(x+(i===1?2*w-.4:i===-1?.4:0),y+(j===1?2*h-.4:j===-1?.4:0))
  g.scale(i?-1:1,j?-1:1)
  g.drawImage(img,0,0,w,h);g.restore()
 }
}

// Only tether the background close to an actual contact. This avoids cutting
// translucent smoke, fire or reflected light out of the sky and duplicating it.
// Tuple = plane index, then rigid capsules [x0,y0,x1,y1,radius] in sketch units.
const joins={
 0:[2,[40,177,40,204,8]],
 2:[0,[56,53,66,82,8],[126,58,128,79,9]],
 3:[0,[110,20,113,56,6]],
 4:[0,[80,214,105,244,11]],
 16:[0,[93,174,105,193,9]],
 17:[0,[111,111,105,92,13],[105,92,73,74,14]],
 25:[0,[96,117,96,180,9]],
 31:[2,[18,188,21,207,7],[43,208,45,228,8]],
 39:[1,[30,124,30,155,11],[159,72,159,115,13]],
 42:[1,[151,111,151,139,10]],
 43:[0,[31,149,32,193,10]],
 44:[0,[43,143,44,168,14],[88,83,131,45,14]],
 46:[0,[68,76,96,71,18],[109,83,117,135,16],[147,183,178,229,20],[31,164,47,188,17]],
 47:[0,[20,109,20,145,12],[169,105,169,147,13]],
 48:[0,[23,127,24,166,17]],
 49:[0,[153,163,150,197,10]],
 50:[0,[145,65,155,107,8]],
 51:[0,[42,157,60,163,10],[140,163,153,157,10]]
}
function localProjection(id,planes,sheets,W,H){
 const joint=joins[id]
 if(!joint)return null
 const z=planes.find(p=>p.i===joint[0]).z
 const scale=W/192,strokes=joint.slice(1)
 const map=new Float32Array(W*H),indices=[]
 const back=sheets[0],ink=back.im.getContext('2d'),spec=back.light.getContext('2d')
 const rgb=ink.getImageData(0,0,W,H),a=spec.getImageData(0,0,W,H)
 const src=rgb.data.slice(),shine=a.data.slice()
 for(let y=0,p=0;y<H;y++)for(let x=0;x<W;x++,p++){
  const u=x/scale,v=y/scale
  let dist=999
  for(const [x0,y0,x1,y1,r] of strokes){
   const dx=x1-x0,dy=y1-y0
   const f=Math.max(0,Math.min(1,((u-x0)*dx+(v-y0)*dy)/(dx*dx+dy*dy)))
   dist=Math.min(dist,Math.hypot(u-x0-f*dx,v-y0-f*dy)-r)
  }
  const t=Math.min(1,Math.max(0,(dist-6)/42))
  if(dist<61){map[p]=1-t*t*(3-2*t);indices.push(p)}
 }
 const pixels=Uint32Array.from(indices)
 return (tx,ty,depth)=>{
  const b=scenePose(id,-44,tx,ty,depth),f=scenePose(id,z,tx,ty,depth)
  // Invert the local foreground transform in the coordinate frame of the sky.
  const k=1-b[2]/f[2],dx=(f[0]-b[0])*W/f[2],dy=(f[1]-b[1])*W/f[2]
  for(let j=0;j<pixels.length;j++){
   const p=pixels[j],x=p%W,y=(p/W)|0,h=p*4
   const X=dx+x*k,Y=dy+y*k
   const mX=Math.max(0,Math.min(W-1.001,x-X*.5)),mY=Math.max(0,Math.min(H-1.001,y-Y*.5))
   const q=(mX|0)+W*(mY|0),fx=mX%1,fy=mY%1
   const t=(1-fy)*((1-fx)*map[q]+fx*map[q+1])+fy*((1-fx)*map[q+W]+fx*map[q+W+1])
   const u=Math.min(W-1.001,Math.abs(x-X*t)),v=Math.min(H-1.001,Math.abs(y-Y*t))
   const i=u|0,l=v|0,r=u-i,s=v-l,m=4*(l*W+i),n=m+W*4
   const A=(1-r)*(1-s),B=r*(1-s),C=(1-r)*s,D=r*s
   for(let c=0;c<3;c++)rgb.data[h+c]=src[m+c]*A+src[m+4+c]*B+src[n+c]*C+src[n+4+c]*D
   a.data[h+3]=shine[m+3]*A+shine[m+7]*B+shine[n+3]*C+shine[n+7]*D
  }
  ink.putImageData(rgb,0,0);spec.putImageData(a,0,0)
 }
}

