// Coordinates: one unit is a pixel at the focus, +Y is away from the player, +Z is up.
// The WebGL and software pipelines consume the same vertices, UVs and camera matrices.
const studio=(()=>{
 const {Vector3,PerspectiveCamera,Matrix4,Scene,Mesh,BufferGeometry,Float32BufferAttribute,MeshBasicMaterial}=T3
 const V=(x,y,z=0)=>new Vector3(x,y,z),f=1600
 const cam=new PerspectiveCamera(Math.atan(360/f)*360/Math.PI,16/9,8,4800)
 cam.up.set(0,0,1)
 let pitch=0,azimuth=0
 const view=new Matrix4(),vp=new Matrix4()
 function look(p,a=0){
  pitch=p;azimuth=a
  cam.position.set(f*Math.sin(p)*Math.sin(a),-f*Math.sin(p)*Math.cos(a),f*Math.cos(p))
  cam.lookAt(0,0,0);cam.updateMatrixWorld(true)
  view.copy(cam.matrixWorldInverse);vp.multiplyMatrices(cam.projectionMatrix,view)
 }
 function pixel(v){
  const t=v.clone().applyMatrix4(vp)
  return [640+640*t.x,360-360*t.y]
 }
 const P=(x,y,z=0)=>pixel(V(x,y,z))
 function anchor(x,y,z){
  const v=V((x-640)/640,(360-y)/360,.5).unproject(cam).sub(cam.position)
  return v.multiplyScalar((z-cam.position.z)/v.z).add(cam.position)
 }
 const zoom=v=>-v.clone().applyMatrix4(view).z/f
 function polygon(ctx,points,fill,stroke,width=1){
  ctx.beginPath();ctx.moveTo(...points[0])
  for(let j=1;j<points.length;j++)ctx.lineTo(...points[j])
  ctx.closePath()
  if(fill){ctx.fillStyle=fill;ctx.fill()}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke()}
 }
 // A batch is ordered like physical cards: a raised selection always clears the fan.
 let gpu,attempted=false
 const scene=new Scene(),slots=[],maps=new Map()
 function setup(){
  if(attempted)return
  attempted=true
  if(native||typeof window.WebGL2RenderingContext==='undefined')return
  try{
   const canvas=newSurface(1920,1080)
   const context=canvas.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true})
   if(!context)return
   gpu=new T3.WebGLRenderer({canvas,context,antialias:true,alpha:true})
   gpu.setSize(1920,1080,false);gpu.setClearColor(0,0)
   canvas.addEventListener('webglcontextlost',()=>{gpu=null;maps.clear();invalidateRoom()})
  }catch{gpu=null}
 }
 function lookup(img,live){
  let map=maps.get(img)
  if(!map){
   map=new T3.CanvasTexture(img);map.colorSpace=T3.SRGBColorSpace
   if(img!==I.back&&img!==I.meridian){
    map.generateMipmaps=false;map.minFilter=T3.LinearFilter
   }
   map.magFilter=T3.LinearFilter
  }else if(live)map.needsUpdate=true
  maps.delete(img);maps.set(img,map)
  return map
 }
 function slot(i,layer){
  const {xyz,uv,rgb,indices,img,live,opacity}=layer
  if(!slots[i]){
   const material=new MeshBasicMaterial({transparent:true,vertexColors:true,depthWrite:false,depthTest:false,side:T3.DoubleSide})
   material.forceSinglePass=true
   const mesh=new Mesh(new BufferGeometry(),material)
   mesh.frustumCulled=false;mesh.renderOrder=i;slots.push(mesh);scene.add(mesh)
  }
  let o=slots[i],b=o.geometry
  if(o.userData.layout!==layer.layout){
   b.dispose();o.geometry=b=new BufferGeometry();o.userData.layout=layer.layout
   b.setAttribute('position',new Float32BufferAttribute(xyz,3))
   b.setAttribute('uv',new Float32BufferAttribute(uv,2))
   b.setAttribute('color',new Float32BufferAttribute(rgb,3))
   b.setIndex(indices)
  }else for(let [name,list] of [['position',xyz],['uv',uv],['color',rgb]]){
   const at=b.attributes[name];at.array.set(list);at.needsUpdate=true
  }
  o.visible=true;o.material.opacity=opacity
  const textured=!!o.material.map
  o.material.map=img?lookup(img,live):null
  if(textured!==!!img)o.material.needsUpdate=true
 }
 function flush(ctx,layers){
  if(!layers.length)return
  setup()
  if(gpu)try{
   slots.forEach(m=>m.visible=false)
   layers.forEach((q,i)=>slot(i,q))
   gpu.render(scene,cam)
   ctx.drawImage(gpu.domElement,0,0,1280,720)
   while(maps.size>36){
    const k=maps.keys().next().value;maps.get(k).dispose();maps.delete(k)
   }
   return
  }catch(err){console.warn('3D software rendering',err);gpu=null}
  for(const layer of layers)raster(ctx,layer)
 }
 // Perspective-correct subdivision for machines without WebGL2. The small guard band
 // prevents hairline cracks between antialiased triangles when sampling a shared edge.
 function triangle(ctx,im,p,q,r,uv,a,b,c){
  let X=uv[2*a]*im.width,Y=(1-uv[2*a+1])*im.height
  const U=uv[2*b]*im.width-X,W=(1-uv[2*b+1])*im.height-Y
  const S=uv[2*c]*im.width-X,T=(1-uv[2*c+1])*im.height-Y
  const det=U*T-W*S
  if(Math.abs(det)<.00001)return
  const l=(q[0]-p[0]),m=q[1]-p[1],n=r[0]-p[0],o=r[1]-p[1]
  if(Math.abs(l*o-m*n)<.002)return
  const A=(l*T-n*W)/det,B=(m*T-o*W)/det,C=(n*U-l*S)/det,D=(o*U-m*S)/det
  const cx=(p[0]+q[0]+r[0])/3,cy=(p[1]+q[1]+r[1])/3
  ctx.save();ctx.beginPath()
  for(const [x,y] of [p,q,r]){
   let k=1+1.45/(Math.hypot(x-cx,y-cy)+.01)
   ctx.lineTo(cx+(x-cx)*k,cy+(y-cy)*k)
  }
  ctx.closePath();ctx.clip()
  ctx.transform(A,B,C,D,p[0]-A*X-C*Y,p[1]-B*X-D*Y)
  ctx.drawImage(im,0,0);ctx.restore()
 }
 function raster(ctx,L){
  let {points,indices,uv,img,opacity,rgb}=L
  ctx.save();ctx.globalAlpha*=opacity
  if(L.outline){polygon(ctx,L.outline);ctx.clip()}
  for(let i=0;i<indices.length;i+=3){
   const a=indices[i],b=indices[i+1],c=indices[i+2]
   if(img)triangle(ctx,img,points[a],points[b],points[c],uv,a,b,c)
   else{
    const k=3*a
    const col='rgb('+[0,1,2].map(j=>Math.min(255,Math.round(255*rgb[k+j]**.4545))).join(',')+')'
    polygon(ctx,[points[a],points[b],points[c]],col,col,.45)
   }
  }
  ctx.restore()
 }
 function layer(img,layout,opacity=1,live=false){
  return {img,layout,opacity,live,xyz:[],points:[],uv:[],rgb:[],indices:[]}
 }
 function add(L,p,u,v,col=[1,1,1]){
  L.xyz.push(p.x,p.y,p.z);L.points.push(pixel(p));L.uv.push(u,1-v);L.rgb.push(...col)
 }
 function grid(L,n,m,vertex){
  for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
   const k=j*(n+1)+i
   vertex(i/n,j/m)
   if(i<n&&j<m)L.indices.push(k,k+1,k+n+1,k+n+1,k+1,k+n+2)
  }
  let out=[]
  for(let i=0;i<n;i++)out.push(i)
  for(let j=0;j<m;j++)out.push((n+1)*j+n)
  for(let i=n;i>0;i--)out.push((n+1)*m+i)
  for(let j=m;j>0;j--)out.push((n+1)*j)
  L.ring=out;L.outline=out.map(i=>L.points[i])
  return L
 }
 function surface(img,w,h){
  let n=gpu?1:12,m=gpu?1:24
  const L=layer(img,'mat'+n)
  return grid(L,n,m,(u,v)=>add(L,V((u-.5)*w,(.5-v)*h,.5),u,v))
 }
 function card({x,y,width,z,roll=0,turn=0,tilt=.28,bend=0,back=false,img,glow=false,live=false,opacity=1,big=false}){
  const origin=anchor(x,y,z),w=width*zoom(origin),h=w*1.5
  const R=new Matrix4().makeRotationZ(azimuth).multiply(new Matrix4().makeRotationX(pitch-tilt))
    .multiply(new Matrix4().makeRotationZ(-roll)).multiply(new Matrix4().makeRotationY(turn))
  const normal=V(0,0,1).applyMatrix4(R)
  const rear=normal.dot(cam.position.clone().sub(origin))<0
  const face=rear||back?I.back:img
  const n=big?12:gpu?6:4,m=big?16:gpu?8:6
  const mat=layer(face,'card'+n,opacity,live&&!rear&&!back)
  const thick=Math.max(w*.018,.55)
  const surfaceAt=(u,v,off)=>{
   const dx=u-.5,dy=.5-v
   let radius=.052,yy=Math.abs(dy)*1.5-.75+radius
   const inset=yy>0?radius-Math.sqrt(Math.max(0,radius*radius-yy*yy)):0
   const X=dx*(1-inset*2),Y=dy
   const bow=w*bend*(.8-3.2*Y*Y+.56*X*Y)
   return V(w*X,h*Y,bow+off).applyMatrix4(R).add(origin)
  }
  grid(mat,n,m,(u,v)=>{
   u=u===0||u===1?u:u===1/n?.042:u===1-1/n?.958:u
   v=v===0||v===1?v:v===1/m?.031:v===1-1/m?.969:v
   const p=surfaceAt(u,v,rear?-thick:thick)
   const light=1-.15*(1-Math.abs(Math.cos(turn)))+.046*Math.sin(turn*2+.6)*(u-.45)+bend*(.5-v)
   add(mat,p,rear?1-u:u,v,[light,light,light])
  })
  const rim=layer(null,'edges'+n,opacity)
  const {ring,xyz}=mat
  for(let j=0;j<ring.length;j++){
   const i=ring[j],p=V(...xyz.slice(3*i,3*i+3))
   const q=p.clone().addScaledVector(normal,rear?2*thick:-2*thick)
   const b=.51+.33*Math.cos((j/ring.length)*Math.PI*3+turn)+.12*Math.sin(2*j)
   const col=glow?[1,.63,.13]:[b,.54*b,.20*b]
   add(rim,p,0,0,col);add(rim,q,0,0,col)
   const k=j*2,l=(k+2)%(ring.length*2)
   rim.indices.push(k,l,k+1,k+1,l,l+1)
  }
  return {rim,mat,normal,rear,origin,outline:mat.outline}
 }
 return {look,V,cam,P,pixel,anchor,zoom,card,flush,surface,polygon,setup,get gpu(){return !!gpu}}
})()
