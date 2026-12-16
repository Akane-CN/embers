
function vigilLight(){
 if(low)return
 // Measured in the painted card's coordinates. Flicker is phase coupled across
 // the bevel, the jaw and the ribbon on the mask, never across the menus.
 const s=now/1000,fire=.63+.14*Math.sin(s*4.3)+.121*Math.sin(s*9.27+2)+.061*Math.cos(17.4*s)+.027*Math.sin(29*s)
 const {glow,glint}=enamel
 g.save();g.globalCompositeOperation='screen'
 glow(673,305,135,133,'#ff5b0d',fire*.21)
 glow(675,306,27,41,'#ff850b',fire*.47)
 glow(824,327,87,104,'#fa671a',fire*.136,-.5)
 glow(660,468,58,70,'#e57b2a',fire*.084)
 glow(807,213,15,26,'#e2741d',fire*.27,.15)
 g.save();g.translate(676,330);g.rotate(-.19);glint(0,0,52,fire*.9);g.restore()
 const tilt=Math.sin(s*5.3)*2.6+Math.cos(s*12)*1.2
 g.beginPath();g.moveTo(663,329)
 g.bezierCurveTo(688,307,645,302,676+tilt,266+tilt*2);g.bezierCurveTo(658,301,705,300,678,327)
 const p=g.createLinearGradient(0,270,0,329)
 p.addColorStop(0,'#ffa42100');p.addColorStop(.52,'#ff640926');p.addColorStop(1,'#ffeb96b9')
 g.fillStyle=p;g.globalAlpha=.41+.55*fire;g.fill()
 g.globalAlpha=1
 glow(654,86,194,164,'#a8e6ff',.035+.017*Math.cos(s*.54))
 glow(304,489,44,233,'#87d5f3',.054+.014*Math.cos(s*.43),.21)
 g.restore()
}
function titleMark(x,y,z,half){
 const w=half||194
 for(const s of [-1,1]){
  const a=x+s*(w+104)*.5
  enamel.engraving(a,y,w-95,false);enamel.sun(x+s*103,y,5)
 }
 txt(z,x,y,22,'#f6dda7',184)
}
function hall(){
 const {mood,glow,glint,engraving,sun}=enamel
 art('keeper',640,360,1280,720)
 fade(0,0,575,720,['#020711a8','#03091556','#03091344','transparent'])
 fade(0,0,1280,101,['#03070ed9','transparent'],true)
 fade(0,506,1280,214,['transparent','#02050d56','#04080de8','#040709'],true)
 vigilLight()
 const tr=low?1:easeOut((now-since)/710),cx=267
 const resume=night.hasSave('classic')
 g.save()
 g.globalAlpha=tr
 g.translate(0,11*(1-tr))
 art('logo',cx,161,426,141)
 titleMark(cx,251,t('灰  烬  圣  堂','Ashen Cathedral'),198)
 const h=mood('vlaunch')
 btn('vlaunch',t('长  夜  契  约','Nocturne'),cx,331,375, 'red',73,26)
 if(h>.04)glint(cx,365,156,h*.74)
 for(const [i,k,z] of [[0,resume?'continue':'quick',resume?t('再续残局','Resume classic'):t('经典快局','Quick play')],[1,'vcatalog',t('契页图鉴','Codex')],[2,'practice',t('圣物配置','Loadout')],[3,'tutorial',t('入夜指引','Tutorial')]]){
  const x=cx+(i%2?94:-94),y=411+Math.floor(i/2)*57
  link(k,z,x,y,170,55,21)
  if(i%2===0)sun(cx,y,5,'#ac8351')
 }
 engraving(cx,510,360)
 link('ckb',t('朝圣 · CKB','Pilgrimage · CKB'),cx-96,549,181,51,17)
 link('duel',t('神选试炼 · PvP','Trial · PvP'),cx+96,549,186,51,17)
 sun(cx,549,4,'#a88659')
 if(flag){art('duel',467,549,32);hit('flag','PvP',467,549,33,45)}
 txt(t('C K B   测 试 网','CKB testnet'),cx,592,15,'#c7b293',309)
 g.restore()
 // The atelier is a physical fan with one fixed pointer area, clear of the mask.
 const hFan=mood('collection'),u=low?1:easeOut((now-since-120)/615)
 const x=1092,y=537-hFan*9
 g.save();g.globalAlpha=u;g.translate(0,(1-u)*18)
 glow(x,y+32,222,91,'#05080b',.88)
 for(let j of [-2,2,-1,1,0]){
  const i=(wallet.active+j+5)%5,w=75+7*hFan
  g.save();g.translate(x+j*(35+9*hFan)*u,y+j*j*5.4-(j===0?5*hFan:0));g.rotate(j*(.208+.04*hFan)*u)
  g.shadowBlur=14;g.shadowColor='#02030ce9';g.shadowOffsetY=5
  g.drawImage(sample([19,10,31,30,36][i],i,204),-w/2,-.75*w,w,1.5*w);g.restore()
 }
 fade(x-177,572,354,63,['transparent','#05080df5','#05080d','#05080df5','transparent'])
 engraving(x,578,314,false)
 txt(t('卡  面  工  坊','Card Atelier'),x,604,20,hFan>.2?bone:gold)
 g.restore()
 hit('collection',t('卡面工坊 · 鉴赏、解锁与披挂','Card Atelier'),x,548,312,166)
 bar('',null)
 art('fire',53,36,29,29)
 txt(pilgrim.coinText(),78,37,17,'#eed7ac',187,'left')
 // The wallet: the chain code loads on the first click (or at boot, to restore a connection made before).
 pilgrim.chip(340,36);pilgrim.readSets()
 engraving(640,643,1240,false)
 for(let [j,k] of ['relics','scroll','fiber','fs','album'].entries()){
  const x=101+167*j
  art(['lamp','book','mirror','page','crown'][j],x-51,681,33,33,1,hover===k)
  link(k,[t('圣物匣','Relics'),t('命运残卷','Fate tapes'),t('封赏','Rewards'),'CKBFS',t('彩窗追忆','Memories')][j],x+15,681,125,62,17)
 }
 if(!native){
  const unlock=orchestra.locked||orchestra.disabled||mute||!musicOn
  const text=unlock?t('奏响  ','Play  ')+orchestra.label():orchestra.pending?t('正在唤起圣堂回响','Loading music'):orchestra.label()
  const key=unlock?'musicBadge':'settingsMusic',level=mood(key),c=level>.2?bone:'#e6cf9a'
  g.save();g.strokeStyle=c;g.lineWidth=1.5
  g.beginPath();g.arc(977,681,14,0,Math.PI*2);g.stroke()
  if(unlock)poly([974,675,974,687,983,681],c)
  else for(let i=0;i<5;i++){
    let h=low?[4,9,15,7,5][i]:3+10*Math.abs(Math.sin(i*2.2+now*.003))
    rect(968+i*4,681-h/2,1.65,h,c)
  }
  g.restore();txt(text,1007,681,17,c,239,'left')
  hit(key,unlock?text:t('圣咏设置 · ','Music settings · ')+text,1097,681,304,63)
 }
}
function farewell(won,seal=false){
 art('dusk',640,360,1280,720)
 fade(0,0,803,720,['#04091134','#06081613','#0609156c','transparent'])
 fade(0,0,1280,88,['#050910c5','transparent'],true)
 if(!won)fade(521,0,759,720,seal?['transparent','#1520302b','#15152338']:['transparent','#240b193b','#05091569'])
 g.save();g.globalCompositeOperation='screen'
 const w=low?.65:.64+.084*Math.cos(now*.00082)
 enamel.glow(1027,227,246,105,'#ff9340',w*(won?.25:.105))
 enamel.glow(1027,230,350,12,'#ffb460',w*(won?.21:.084))
 g.restore()
}

