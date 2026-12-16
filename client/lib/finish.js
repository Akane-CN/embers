// EMBERS — finishes. All coordinates in 420 × 630 print space.
function makeFoil(src,w,h,card){
 const id=Math.floor(card/13)
 const len=w*h, metal=new Float32Array(len), foil=new Float32Array(len),
 phase=new Int16Array(len), depth=new Int16Array(len),
  spark=new Float32Array(len)
 const {PI,abs,min,max,pow,sin,cos,atan2,hypot,floor}=Math, tau=2*PI
 const sat=t=>min(1,max(0,t)),line=(d,th=.78)=>sat((th-abs(d))*w/420+.47)
 let seed=703+card*41,rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
 const [cx,cy,r0]=lighting(card).slice(0,3).map(x=>x*420/768)
 const Y=new Float32Array(len)
 for(let p=0,k=0;p<len;p++,k+=4) Y[p]=(.27*src[k]+.57*src[k+1]+.16*src[k+2])/255
 for(let i=0,p=0;i<h;i++)for(let j=0;j<w;j++,p++){
  let x=(j+.5)*420/w,y=(i+.5)*630/h,k=p*4
  if(!src[k+3]||x>16&&x<118&&y<225-abs(x-67)*.69)continue
  let a=min(x,420-x),b=min(y,630-y),dist=min(a,b)
  if(dist<4||hypot(max(0,19-a),max(0,19-b))>14.6)continue
  let dx=x-cx,dy=y-cy,r=hypot(dx,dy),theta=atan2(dy,dx),v=Y[p]
  let e=abs(Y[p-1]-Y[p+1])+abs(Y[p-w]-Y[p+w]), c=max(src[k],src[k+1],src[k+2])/255
  let grain=rand(),glint=rand(),edge=sat(e*2.65-.065)
  let frame=max(line(dist-6,1.8),line(dist-12,.62),line(dist-16,.53)*sat((130-a-b)/30))
  let u=a-13,t=b-13
  if(u>0&&t>0){
   frame=max(frame,line(u+t-27,1.15),line(u+t-34,.55),line(abs(u-8)+abs(t-8)-5.8,1.25),
   line(abs(u-46)*.44+abs(t)-3,1.2),line(abs(t-46)*.44+abs(u)-3,1.2))
  }
  // Two nested scales of engraved lines around the eclipse, moon or crown.
  let rr=r-r0,ang=theta/tau*96, n=Math.round(ang),spoke=line((ang-n)*r*tau/96,n%4===0?1.04:.55)
  let rays=spoke*sat(rr-10)*sat(16+(n%4===0?31:n%2===0?12:2)-rr)
  let halo=max(line(rr-8,.85),line(rr-12,.46),line(rr-38,.6)*.72,rays)
  if(id===3)halo*=sat((cy+20-y)/36)
  if(id===1)halo*=sat((cy+r0+36-y)/12)
  if(id===2)halo*=sat((cy+r0+56-y)/35)
  let mask=(id===0?sat( (y-310)/70 ):1)
  let guard=card===6?sat((rr+2)/6):1
  if(card%13>=9&&card%13!==12)guard=.13+.87*sat((hypot((x-225)*1.4,y-240)-54)/32)
  if(card===50)guard=.27+.73*sat((hypot((x-183)*1.1,y-232)-37)/28)
  let details=sat(edge*(.85+mask*.48)+sat((v-.58)*3)*.52+sat((c-v-.12)*3)*.16)
  let glit=glint>.993?(.3+.65*grain):glint>.965?.25*grain:0
  let diag=(x+y*.48)/700
  let wave=.5+.5*sin(.49*y+sin(x*.078)*1.3+.085*x)
  metal[p]=max(frame,halo*(card%13>=9&&card%13!==12?.46:.78),guard*max(glit,details*(.66+grain*.35)))
  foil[p]=(id===3?.71:1)*guard*(.19+.19*grain+.22*wave+.58*c+.16*edge+glit*.8)
  phase[p]=Math.round((diag+.025*(grain-.5)+.006*wave)*1000)
  depth[p]=Math.round((y/630-.5)*170)
 }
 // Four-point glints, placed in print space with a deterministic seed.
 for(let l=0;l<77;l++){
  let x=20+rand()*380,y=16+rand()*598
  if(x<126&&y<224||hypot(x-cx,y-cy)<r0*.83||id===1&&hypot(x-225,y-240)<65)continue
  let radius=(l%6===0?15:3+rand()*5),size=Math.ceil(radius*w/420)
  for(let i=-size;i<=size;i++)for(let j=-size;j<=size;j++){
   let p=(Math.round(y*h/630)+i)*w+Math.round(x*w/420)+j
   let dist=hypot(i,j)/size,shape=sat(1-dist)*sat(1-abs(i*j)*.078*420*420/(w*w))
   spark[p]=max(spark[p],shape*shape*1.75+sat(1-dist*1.9)*.21)
  }
 }
 const lut=new Float32Array(4096),flash=new Float32Array(4096)
 for(let i=0;i<4096;i++){
  let u=(i-2048)/1000
  lut[i]=Math.exp(-u*u*64)+.55*Math.exp(-1*(u+.54)**2*110)+.48*Math.exp(-1*(u-.54)**2*104)
  flash[i]=Math.exp(-u*u*620)+.49*Math.exp(-1*(u-.54)**2*500)+.54*Math.exp(-1*(u+.54)**2*500)
 }
 // Burnished gold, moon silver, rose gold and verdigris.
 const [cr,cg,cb]=[[259,164,44],[163,208,249],[255,133,105],[142,234,185]][id]
 return function light(gold,tilt,pitch){
  let offset=2048-Math.round(500+tilt*608+pitch*92)
  for(let p=0,k=0;p<len;p++,k+=4){
   if(!foil[p]&&!metal[p])continue
   let m=phase[p]+offset+((pitch*depth[p])|0),l=lut[m],f=flash[m]
   let gl=spark[p]*(.17+.81*l+1.06*f),a=metal[p],b=foil[p],u=(.39+.44*l+.17*f)*a
   let R=src[k],G=src[k+1],B=src[k+2]
   let beam=b*(l*52+f*41),spec=a*(l*78+f*114)
   gold[k]=R*(1-u)+u*cr+beam*cr/258+spec+gl*(cr*.7+104)
   gold[k+1]=G*(1-u)+u*cg+beam*cg/225+spec*.96+gl*(cg*.7+114)
   gold[k+2]=B*(1-u)+u*cb+beam*(.24+cb/330)+spec*.86+gl*(cb*.7+119)
  }
 }
}
