// Refine each polygon against the high-resolution painting at edges.
// Local colour populations on both sides of the contour guide the alpha.
function alignMatte(m,src,w,h){
 const r=Math.max(2,Math.round(w/192*4)),stride=w+1
 const sum=new Float32Array((w+1)*(h+1))
 for(let y=0;y<h;y++){
  let row=0
  for(let x=0;x<w;x++){
   row+=m[4*(x+y*w)+3]/255
   sum[(y+1)*stride+x+1]=row+sum[y*stride+x+1]
  }
 }
 const res=m.slice(),d=Math.max(1,Math.floor(r*.63))
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let l=Math.max(0,x-r),t=Math.max(0,y-r),b=Math.min(h,y+1+r),a=Math.min(w,x+1+r)
  let frac=(sum[b*stride+a]-sum[b*stride+l]-sum[t*stride+a]+sum[t*stride+l])/((b-t)*(a-l))
  if(frac<=.01||frac>=.99)continue
  let p=4*(x+y*w),R=src[p],G=src[p+1],B=src[p+2],inside=0,out=0,ni=0,no=0
  for(let j=t;j<b;j+=d)for(let i=l;i<a;i+=d){
    let k=4*(j*w+i)
    if(Math.abs(i-x)+Math.abs(j-y)<r*.66)continue
    let delta=(src[k]-R)**2+(src[k+1]-G)**2+(src[k+2]-B)**2
    let vote=1/(320+delta)
    if(m[k+3]>127){inside+=vote;ni++}else{out+=vote;no++}
  }
  inside/=ni||1;out/=no||1
  let conf=inside/(inside+out+1e-9)
  let prob=frac*.59+conf*.33+m[p+3]/255*.08
  res[p+3]=255*Math.min(1,Math.max(0,(prob-.34)/.32))
 }
 return res
}
