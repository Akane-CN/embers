// Hand positions are visual only. Redistribute the compression in the fan, keeping
// the rank corner of the first card beyond a selection visible. Targets stay fixed.
function fanSpace(i,n,hot,chosen){
 // A raised card covers its right neighbour. Solve the whole descending
 // run (hover, selected, resting) as a unit, centred over fixed hit boxes.
 const level=j=>hot===j?2:chosen(j)?1:0
 const extra=j=>j>=0&&j<n-1&&level(j)>level(j+1)?(j===hot?42:33):0
 let left=0,right=0
 for(let j=i-1;extra(j);j--)left+=extra(j)
 for(let j=i;extra(j);j++)right+=extra(j)
 return (left-right)/2
}
function layerOf(o){
 // Ignore the almost invisible tail of the damping curve when stacking cards.
 return o.pose.focus>.47?2:o.sel?1:0
}

// An arched shaft follows the scoring path and tapers to its endpoint.
function thread(x1,y1,x2,y2,phase,col,bend=48,strength=1){
 if(low||phase<=0||phase>=1)return
 const u=easeOut(phase*.84),v=phase*phase
 const x=(x1+x2)/2+bend,y=(y1+y2)/2-Math.abs(bend)
 const pt=t=>[(1-t)**2*x1+2*t*(1-t)*x+t*t*x2,(1-t)**2*y1+2*t*(1-t)*y+t*t*y2]
 const start=pt(v),end=pt(u),mid=pt((u+v)/2)
 const control=[2*mid[0]-(start[0]+end[0])/2,2*mid[1]-(start[1]+end[1])/2]
 const a=Math.sin(Math.PI*phase)**.68*strength
 g.save();g.globalCompositeOperation='screen';g.lineCap='round'
 const l=g.createLinearGradient(...start,...end)
 l.addColorStop(0,col+'00');l.addColorStop(.68,col+'bd');l.addColorStop(1,'#fff0c9')
 for(const [dx,w,alpha] of [[0,16,.08],[0,6,.2],[0,1.8,.94],[Math.sign(bend)*13,.78,.67]]){
  g.globalAlpha=a*alpha;g.lineWidth=w;g.strokeStyle=l
  g.beginPath();g.moveTo(...start);g.quadraticCurveTo(control[0]+dx,control[1]-dx*.33,...end);g.stroke()
 }
 g.globalAlpha=a;enamel.glow(...end,24,19,col,.57)
 g.restore()
}
// A rose window comes into focus on impact; the ribs all meet at the same centre.
function roseImpact(x,y,r,u,ink='#f3bc6b',force=1){
 if(low||u<0||u>=1)return
 const p=easeOut(u),a=Math.sin(Math.PI*Math.pow(u,.61))**.85*force
 const {glint,glow}=enamel
 g.save();g.translate(x,y);g.globalCompositeOperation='screen'
 glow(0,2,r*1.31,r*.65,ink,.23*a);glint(0,0,r*1.57,Math.min(.87,a))
 g.scale(1,.54)
 const d=r*(.47+.53*p)
 g.save();g.rotate((p-1)*.31)
 g.strokeStyle=ink
 function arc(radius,col,width,opacity,phase=0){
  g.globalAlpha=a*opacity;g.lineWidth=width;g.strokeStyle=col
  g.beginPath();g.arc(0,0,radius,phase,phase+Math.PI*2*sat01(p*1.6));g.stroke()
 }
 arc(d*.67,ink,1.65,.69,-Math.PI*.5)
 arc(d*.72,'#ffeec4',.72,.82,Math.PI*.5)
 arc(d*.92,ink,.98,.47)
 arc(d*.934,ink,.65,.43)
 for(let i=0;i<12;i++){
  g.rotate(Math.PI/6)
  g.strokeStyle=ink;g.lineWidth=1.35;g.globalAlpha=a*.52
  g.beginPath();g.moveTo(0,-d*.18)
  g.quadraticCurveTo(-.295*d,-d*.47,0,-d*.67)
  g.quadraticCurveTo(.295*d,-d*.47,0,-d*.18);g.stroke()
  g.beginPath();g.arc(0,-.82*d,.093*d,0,Math.PI*2);g.stroke()
  g.globalAlpha=.68*a
  const l=g.createLinearGradient(0,-d*.6,0,-d*1.16)
  l.addColorStop(0,ink+'00');l.addColorStop(.5,ink);l.addColorStop(1,ink+'00')
  poly([-1.5,-d*.76,0,-d*1.25,1.5,-d*.76,0,-d*.62],l)
 }
 g.restore();g.restore()
}
function edgeHeat(w,time,c){
 g.save();g.globalCompositeOperation='screen'
 for(let m of [-1,1]){
  const y=w*(.18+.37*Math.sin(time*.004+c+2.4*m))
  enamel.glow(m*w*.47,y,13,w*.72,'#fb6013',.74)
  enamel.glow(m*w*.475,y,2.7,w*.51,'#ffd274',.95)
 }
 g.restore()
}
function hearth(x,y,w,phase){
 if(low)return
 g.save();g.translate(x,y);g.globalCompositeOperation='screen'
 enamel.glow(0,0,w*.79,w*.43,'#e73709',.52)
 for(let i=0;i<5;i++){
  const u=phase*3.6+i*2.41
  const d=w*(.112+.108*(.5+.5*Math.cos(u*1.39+i)))
  const a=w*(i-2)*.18,s=Math.sin(u)*.075*w
  g.beginPath();g.moveTo(a-w*.13,7)
  g.bezierCurveTo(a+w*.05,2,a+s-w*.09,-d*.8,a+s,-d)
  g.bezierCurveTo(a+s-w*.042,-d*.42,a+w*.132,-d*.32,a+w*.13,8)
  const p=g.createLinearGradient(0,-d,0,7)
  p.addColorStop(0,'#ff981000');p.addColorStop(.66,'#ff68144d');p.addColorStop(1,'#ffa1399c')
  g.fillStyle=p;g.fill()
 }
 g.restore()
}
function shatterLight(x,y,u,col){
 if(low||u<0||u>=1)return
 g.save();g.translate(x,y)
 // Individual facets have a specular and a shadow edge, plus a common falling arc.
 for(let i=0;i<11;i++){
  const a=i*2.39996,d=(34+i*17%57)*easeOut(u)
  g.save();g.translate(Math.sin(a)*d,Math.cos(a)*d*.83+u*u*115);g.rotate(a+u*(i%2?3:-2))
  g.globalAlpha=(1-u)**1.4
  poly([-7,-18,11,-5,-3,15,-6,3],i%2?'#81d6ea88':'#d0ffffa7',col)
  poly([-7,-18,11,-5,-6,3],'#d6ffffa8')
  g.restore()
 }
 g.restore()
}

