// Replay only completed local runs. Use a separate state to avoid changing a saved run.
let rewind=[],cursor=0
function reconstruct(a){
 const r=fresh(a.mode,a.gear,a.seed),frames=[]
 const check=(b)=>{if(!b)throw Error('Inconsistent local tape')}
 check(a.log.length&&a.log.length<=180)
 for(let i=0;i<a.log.length;){
  const l=a.log[i],key=l.act,cs=l.cards||[],before=r.e
  check(l.room===r.room && (key==='altar'?r.phase==='altar':r.phase==='board'))
  check(new Set(cs).size===cs.length&&cs.every(c=>r.hand.includes(c)))
  let frame={hand:[...r.hand],dark:[...r.dark],room:r.room,before,action:l}
  if(['play','discard','page'].includes(key)){r.pick=[...cs];commit(r,key)}
  else if(key==='altar'){check([3,4,5,6].includes(l.j)&&altar(r,l.j))}
  else check(['burn','extra','stoke'].includes(key)&&spend(r,key))
  check(r.log.length>i)
  while(i<r.log.length){check(JSON.stringify(r.log[i])===JSON.stringify(a.log[i]));i++}
  frames.push({...frame,e:r.e,total:r.total,clear:r.log.at(-1).act==='clear'})
 }
 check(r.e===a.e&&r.total===a.total&&a.phase===r.phase&&['lost','won'].includes(r.phase))
 return frames
}
function replayView(){
 let f=rewind[cursor],l=f.action
 backdrop('table',.47)
 bar(t('本地逐手重放   /   未上链','Local replay  /  Off chain'),'backTape')
 title(boss(f.room),t('种子 ','Seed ')+recent().seed+'    /    '+t('本地复算一致','Local replay matched')+'    /    '+(cursor+1)+'  /  '+rewind.length)
 const [name,effect]=describe(l)
 let showCards=['play','discard','page'].includes(l.act)
 if(showCards){
 f.hand.forEach((c,i)=>{
 let j=l.cards.indexOf(c),x=640+(i-(f.hand.length-1)/2)*124
 let y=348-(j>=0?26:0)
 playingCard(c,x,y,105,f.dark.includes(c)&&j<0,j>=0)
 if(j>=0){poly([x,y+80,x+17,y+99,x,y+118,x-17,y+99],'#401720','#ffcc80');txt(j+1,x,y+99,19,bone,28,'center',true)}
 })
 }else{
 art(l.act==='altar'?(items[l.j]||'book'):'fire',640,321,162,162,1,true)
 if(l.act==='altar'&&l.j<6)txt(desc(l.j),640,440,20,bone,974)
 }
 fade(60,465,1160,130,['transparent','#040713ef','#060915f2','#040713ef','transparent'])
 let fx=l.score?.fx.map(([j,v])=>item(j)+' '+v).join('   /   ')
 txt(name+'    '+effect+(fx?'    ·    '+fx:''),640,500,27,gold,1010)
 let gain=f.clear?t('过关回火 +','Clear +')+(f.room===2?5:3)+' E   /   ':''
 txt(gain+t('余火 ','Fire ')+f.before+' → '+f.e+' E     /     '+t('累计光值 ','Total ')+f.total,640,555,22)
 link('stepBack',t('‹  上一步','‹  Previous'),300,660,240,85,23)
 btn('backTape',t('返回残卷','Back to tape'),640,659,285,'red',82)
 link('stepNext',cursor===rewind.length-1?t('从头重放  ›','Restart  ›'):t('下一步  ›','Next  ›'),980,660,240,85,23)
}
