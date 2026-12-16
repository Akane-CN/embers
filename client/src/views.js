function prose(z,x,y,w=530,size=20,c=bone,step=32,max=5){
 let ar=en?z.split(' '):[...z],buf='',i=0
 g.font=size+'px Georgia, "Songti SC", "SimSun", serif'
 for(let a of ar){
 let str=buf+(en&&buf?' ':'')+a
 if(g.measureText(str).width>w&&buf&&i<max-1){txt(buf,x,y+i*step,size,c,w);buf=a;i++}else buf=str
 }
 txt(buf,x,y+i*step,size,c,w)
}
function backdrop(n='altar',amt=.51){
 art(n,640,360,1280,720);rect(0,0,1280,720,'rgba(3,5,16,'+amt+')')
 fade(0,0,1280,720,['#03040c83','transparent','#050611bb'],true)
}
function title(z,sub){txt(z,640,103,40,bone,900);rule(640,142,478);txt(sub,640,174,19,gold,1040)}
function choices(alt){
 backdrop('altar',.35)
 bar(alt?t('第一夜　/　余火 ','Night I  /  ')+s.e+' E':modeText(mode),alt?'exit':'home')
 title(alt?t('赐福祭坛','Altar of Grace'):t('圣物匣','Reliquary'),alt?t('下一位守窗人　·　','Next guardian  /  ')+boss(s.room+1)+(s.room?'   700   /   '+t('补牌时遮蔽最右新牌','Last new card veiled'):'   500   /   '+t('善用弃置之机','Plan your discards')):t('依披挂次序定算　·　至多三件，亦可空手起行','Resolve in equip order  /  Bring up to three, or none'))
 for(let i=0;i<3;i++){
 let x=283+357*i,id=i+(alt?3:0),key=(alt?'choose':'gear')+i,active=!alt&&gear.includes(i),hot=hover==key
 rim(x,207,333,306,active||hot);aura(x,293,135,active||hot?'#fc9c3452':'#02020bbb')
 art(items[id],x,275+(low?0:Math.sin(now/870+i)*3),110,110,1,active||hot)
 txt(item(id),x,386,27,active||hot?gold:bone,284)
 prose(desc(id),x,428,285,18,'#efe4ce',26,4)
 btn(key,alt?[t('承接赐福','Blessing'),t('领受神迹','Miracle'),s.vow?t('已立誓','Bound'):t('立下誓约','Swear vow')][i]:active?t('已披挂　','Equipped  ')+(gear.indexOf(i)+1):t('披挂','Equip'),x,567,235,active||hot?'red':'plain',71)
 if(!alt){hit('proof'+i,t('渊源与交易','Provenance'),x,311,270,202);txt(t('渊源与交易','Provenance')+'  ›',x,352,16,hover=='proof'+i?'white':gold,210)}
 }
 if(!alt&&mode=='practice'){link('seedNext',t('更易练习种子  ›','Change seed  ›'),995,663,284,82,20);txt(t('种子  ','Seed  ')+seed,283,663,20,gold)}
 if(alt)link('skip',t('婉拒赐福，径直离去','Pass and continue'),640,654,290,80,22)
 else btn('begin',mode=='ckb'?t('CKB 开局 · 模拟','CKB start · SIM'):t('启程','Begin'),640,661,362,'red',82)
}
function plate(...args){enamel.casing(...args)}
function endView(){
 let won=s.phase=='won',tut=s.mode=='tutorial',chainRun=s.mode=='ckb',gap=goals[s.room]-s.pts
 farewell(won)
 bar(modeText(s.mode))
 g.save();g.translate(-52,0);const prevButtons=hits.length
 txt(won?(tut?t('彩窗已复明','Window lit'):t('第一夜　破晓','Night I  /  Dawn')):t('余火归寂','Silence falls'),360,156,44,won?bone:red,630)
 rule(360,206,483);txt(t('累计光值','Total light'),234,260,20,pale);txt(t('余火','Embers'),491,260,20,pale)
 txt(s.total,234,323,61,gold);txt(s.e+' E',491,323,61,gold)
 txt(won?t('本地完成　·　过关回火 +','Local clear  /  Fire +')+(s.room==2?5:3)+' E':boss(s.room)+t('　·　尚欠 ','  /  Need ')+gap,360,389,23,won?bone:red)
 if(tut&&won)prose(s.e>=5?t('留住了火种。下一间尚可耗费 5 E 强续一手。','Fire saved. You can afford an extra hand for 5 E.'):t('点亮得更为迅捷，然下一间尚不足以支付 5 E 续手。','A faster clear. Not enough for the next 5 E hand.'),360,447,595,20,gold)
 else if(!won&&s.advice)prose(t('末手明牌参考　','Last visible option  ')+s.advice.cards.map(label).join(' · ')+'   '+type(s.advice.t)+' '+s.advice.pts,358,444,590,19,gold)
 else txt(chainRun?t('等待 CKB 重放　·　模拟','Awaiting CKB replay · SIM'):t('练习投影　·　无链上奖励','Practice only · No rewards'),360,443,20)
 btn('retry',tut?t('重设指引','Reset'):t('再试一局','Retry'),232,546,220,'plain',74)
 btn('review',t('命运残卷','Fate tape'),484,546,222,'plain',74)
 if(chainRun&&won)btn('settle',t('CKB 验证与奖励　·　模拟','CKB verification & rewards · SIM'),355,637,483,'red',77)
 else btn('returnHall',t('重返主厅','Return to hall'),355,637,320,'red',77)
 for(const b of hits.slice(prevButtons))b.x-=52
 g.restore()
}
const duelOpts=()=>[t('余火定胜','Fire decides'),t('平局','Draw'),t('仅甲揭示','A only'),t('双方逾时','Both expire'),t('乙未破局','B fails')]
function duel(){
 backdrop('table',.5);bar('CKB L1   /   PvP   ·   '+sim())
 let j=duelCase
 let phases=[t('接受条件','Terms'),t('承诺','Commit'),t('揭示','Reveal'),t('CKB 重放','Replay'),t('裁决','Verdict')]
 txt(fair?t('公平试炼　·　提案','Fair trial · Proposal'):t('神选试炼　·　自由决斗','Free duel'),640,92,35)
 phases.forEach((z,i)=>{txt(z,302+i*169,151,19,i<=stage?gold:'#b0a8a2');if(i<4)gem(386+i*169,151,3)})
 for(let i=0;i<2;i++){
 let x=i?911:369,has=stage>=3&&j!=3&&!(j==2&&i),name=i?t('乙','B'):t('甲','A')
 g.save();g.beginPath();g.moveTo(x-202,491);g.lineTo(x-202,309);g.quadraticCurveTo(x-193,203,x,182);g.quadraticCurveTo(x+193,203,x+202,309);g.lineTo(x+202,491);g.closePath();g.clip()
 art('table',x,353,1172,659);rect(x-205,180,410,320,i?'#0b142796':'#380e1b90');fade(x-205,220,410,266,['transparent','#030515ee','#080817'],true)
 g.restore();g.strokeStyle=i?'#86a0be':'#d2a36e';g.lineWidth=2;g.stroke()
 art(fair?'duel':items[i],x,258,87,87,1,true)
 txt(name+'　/　'+(fair?t('公共空装','Empty'):item(i)),x,329,23,bone,360)
 if(has){
 txt(j==4&&i?t('未破局','Failed'):t('九场全破','Nine cleared'),x,373,20)
 txt('30,600   /   '+(i&&j!=1?9:7)+' E',x,418,35,stage==4&&((i&&j==0)||(!i&&(j==2||j==4)))?gold:bone)
 link('tape'+i,t('检视残卷','View tape'),x,464,217,53,17)
 }else{
 txt(stage>=3?t('未揭示','No reveal'):[fair?t('双空装 · 无押卡','No stakes'):t('锁定上述卡 × 1','Lock this card × 1'),t('等待承诺','Awaiting commitment'),t('已承诺 · 内容封存','Committed · sealed')][stage],x,399,23,gold)
 }
 }
 art('duel',640,326,75)
 let verdict=[t('乙胜　·　同为 30,600，余火 9 E 胜过 7 E','B wins on fire · 9 E beats 7 E'),t('三项皆同　·　各归原主','Draw · cards returned'),t('仅甲有效揭示　·　甲胜','A wins by sole valid reveal'),t('双方未揭示　·　链上条件满足后各归原主','Neither revealed · return after L1 maturity'),t('甲胜　·　破局为先','A wins · clear comes first')][j]
 let note=[fair?t('双空装演示，公共池尚需脚本支持。','Empty loadouts only. Pool needs script support.'):t('同种子独立作答。败者可能失去锁定卡。接受、承诺、揭示各 1 小时（示例）。','Async, same seed. Loser risks the locked card. 1 h per phase (sample).'),t('提交前备份盐与残卷。地址无法跨设备恢复私密材料。','Back up salt and tape first. An address alone cannot restore secrets.'),t('双方独立挑战结束。揭示之前看不到对手出牌。','Both runs ended. Plays stay sealed until reveal.'),t('CKB-VM 分别重放。依次比较通关、光值和含首领奖励的余火。','CKB-VM compares clear, light, then fire including boss reward.'),verdict][stage]
 if(stage==4&&!low&&[0,2,4].includes(j))aura(j==0?911:369,417,128,'#fbc8791f');txt(note,640,534,21,gold,1130)
 link('fair',fair?t('自由决斗','Free duel'):t('公平试炼 · 提案','Fair trial · proposal'),201,626,245,83)
 btn('advance',[t('接受并锁定','Accept'),t('备份并承诺','Back up & commit'),t('揭示残卷','Reveal'),t('L1 判胜','L1 verdict'),t('重新演示','Restart')][stage],640,623,320,'red',81)
 link('scenario','‹  '+duelOpts()[j]+'  ›',1065,625,242,81)
 txt(t('切换示例','Change case'),1065,676,16,pale)
}
const chainStates=()=>[t('待确认','Pending'),t('重放已验证','Verified'),t('拒签','Rejected'),t('断网','Offline'),t('重组 · 重新检查','Reorg · recheck'),t('未知 · 查询原交易','Unknown · inspect')]
const payStates=()=>[t('待确认','Pending'),t('通道到账','Channel paid'),t('L1 待领','L1 claimable'),t('L1 已领取','L1 claimed'),t('过期退回','Expired'),t('未知','Unknown'),t('服务不可用','Unavailable')]
function settlement(){
 backdrop('altar',.56);bar('CKB   /   Fiber    ·    '+sim(),'home')
 title(t('圣堂封赏','Cathedral rewards'),t('测试网流程模拟　·　不签名，不支付，不发放资产','Testnet simulation · No signatures, payments or transfers'))
 plate(640,211,907,365)
 let rows=[[t('本地结果','Local result'),screen=='settle'&&s?s.total+t(' 光值  /  ',' light  /  ')+s.e+' E':t('示例 · 已通关','Sample clear')],['CKB L1',chainStates()[chain]],[t('链上圣物','Relic'),chain==1?[t('可领取','Claimable'),t('已领取','Claimed')][relic]:t('待验证','Unverified')],['Fiber  /  EMB',chain==1?payStates()[payment]:t('待验证','Unverified')]]
 rows.forEach(([z,v],i)=>{
 let y=265+i*82;txt(z,275,y,22,pale,207,'left');txt(v,651,y,23,i?gold:bone,306)
 if(i==0)link('proofRun',t('重放证据','Evidence'),943,y,191,78)
 if(i==1)link('chainNext',t('切换模拟状态','Next scenario'),943,y,191,78)
 if(i==2&&chain==1)link('claim',relic?t('查看来源','Provenance'):t('模拟领取','Simulate claim'),943,y,191,78)
 if(i==3&&chain==1)link('payNext',t('切换模拟状态','Next scenario'),943,y,191,78)
 if(i<3)rule(640,y+41,843,false)
 })
 txt(t('EMB 用于奖励与交易。局内余火 E 无法充值。','EMB is for rewards and trades. Run fire E cannot be bought.'),640,602,19,pale)
 btn('query',chain==5||payment==5?t('查询原交易','Check original'):t('查看路径与费用','Route and fees'),640,665,314,'red',78)
}
function describe(l){
 let z=({altar:item(l.j),clear:t('渡过','Cleared'),burn:t('燃火','Burn'),play:l.score?type(l.score.t):'',discard:t('弃置','Discard'),page:item(4),extra:t('续手','Extra hand'),stoke:t('拨火','Stoke')})[l.act]
 return [z,l.score?handScore(l.score):l.cost?'−'+l.cost+' E':l.pts||'',l.cards?.map(label).join('   ')||'']
}
function scrolls(){
 backdrop('altar',.68);bar(t('本地记录　/　非正式战绩','Local only · Unranked'))
 let a=recent()
 title(t('命运残卷','Fate tapes'),a?'AC-P0.2  /  '+modeText(a.mode)+'  /  '+t('固定种子 ','Fixed seed ')+a.seed+'  /  '+(a.gear.map(item).join(' → ')||t('空装','No relics')):t('渡尽一次试炼后，残卷将于此缓缓展开。','Finish a run to record your first tape.'))
 if(!a)return
 btn('rewind',t('逐手重演','Replay'),1079,116,221,'blue',79)
 plate(640,211,1038,347)
 a.log.slice(page*5,page*5+5).forEach((l,i)=>{
 let [z,v,c]=describe(l),y=256+i*64
 txt((l.room+1)+'  /  '+z,174,y,19,gold,196,'left');txt(c,555,y,18,bone,370);txt(v,877,y,19,bone,234);txt(l.e+' E',1072,y,20,gold)
 if(i<4)rule(640,y+31,978,false)
 })
 link('prevPage','‹',420,597,96,67,33);txt((page+1)+' / '+Math.ceil(a.log.length/5)+'    ·    '+a.total+'   /   '+a.e+' E',640,599,20);link('nextPage','›',860,597,96,67,33)
 link('prevRecord','‹ '+t('下一卷','Next tape')+'  '+(record+1)+' / '+historyList.length,238,669,278,81)
 btn('challenge',t('同种子练习　·　提案','Seed challenge · proposal'),640,667,357,'red',78);link('export',t('导出本地卷','Export JSON'),1061,668,248,80)
}
function other(){
 if(screen=='gear'||screen=='altar')choices(screen=='altar')
 if(screen=='end')endView()
 if(screen=='duel')duel()
 if(screen=='fiber'||screen=='settle')settlement()
 if(screen=='scroll')scrolls()
 if(screen=='replay')replayView()
 if(screen=='album'){
 art(['hall','crypt','god'][album],640,360,1280,720);bar(t('追忆彩窗','Story glass'))
 fade(0,478,1280,242,['transparent','#040511b3','#040511f9'],true)
 txt([t('寂静修道院','Silent Abbey'),t('地下圣骸墓穴','Ossuary'),t('失落大圣堂','Lost Cathedral')][album],640,567,34)
 txt(!album?(light?t('第一夜已复明 · 练习投影','Night I · Practice projection'):t('渡尽第一夜，以余火点亮此窗。','Clear Night I to restore the glass.')):t('幻象原画 · 章节未启','Concept art · Chapter locked'),640,616,18)
 link('albumPrev','‹  '+t('上一夜','Previous'),223,649,210,88);link('albumNext',t('下一夜','Next')+'  ›',1057,649,210,88)
 if(!album&&light)link('memory',t('回溯残卷','Tapes'),640,677,200,68)
 }
}
let page=0,choice='',backRecord='',scenario=0,source=0
const entryStates=()=>[t('持有与版本检查通过','Holdings and version match'),t('已拒签','Signature rejected'),t('网络不符','Wrong network'),t('占用容量不足','Not enough capacity'),t('断网','Offline'),t('区块重组 · 需重查','Reorg · recheck')]
function modal(){
 hits=[];rect(0,0,1280,720,'#020410b8')
 let d=dialog,head=(z,sub='')=>{plate(640,94,811,540);txt(z,640,156,32,gold,735);rule(640,202,580);if(sub)txt(sub,640,243,20,bone,729)}
 let ok=(key='cancel',z=t('返回','Back'))=>{if(key!='cancel')link('cancel',t('罢手','Cancel'),451,564,198,83,21);btn(key,z,key=='cancel'?640:758,565,313,'red',81)}
 if(d==='inspect'){inspection();return}
 if(d=='burn'){
 let fee=costs[s.burn],v=score({...s,e:s.e-fee,burn:s.burn+1},s.pick)
 head(t('焚烧余火','Burn embers'),t('献出 ','Spend ')+fee+' E　 /　'+t('本手倍率 +3','Hand mult +3'))
 art('fire',433,364,127,127,1,true)
 txt(handScore(v),759,328,43,gold,428)
 txt(t('余火 ','Fire ')+s.e+' E   →   '+(s.e-fee)+' E',757,398,26)
 txt(t('决意后即刻燃尽。纵使弃牌亦留存倍率，余火不再归还。','Spent immediately. Discards keep the bonus without refund.'),640,484,19,pale,745)
 ok('payBurn',t('决意燃火','Confirm burn'))
 }else if(d=='settings'){
 head(t('设置','Options'))
 const flag=on=>on?t('启','On'):t('寂','Off')
 txt(t('言语','Language'),381,240,21,bone,137)
 languages.forEach(([id,name],i)=>btn('lang-'+id,name,546+170*i,240,160,id===lang?'red':'plain',48,20))
 btn('sound',t('圣堂总音','Master sound')+'    '+flag(!mute),468,298,300,'blue',48)
 btn('musicToggle',t('圣咏乐章','Music')+'    '+flag(musicOn),812,298,300,'blue',48)
 const preview=orchestra?.manual
 const status=orchestra?.disabled?t('回响中断，轻触重唤','Retry music'):orchestra?.pending?t('唤起中…','Loading…'):preview?t('暂聆此曲  ·  复归随境','Preview  ·  Resume auto'):t('随境流转  ·  ','Auto  ·  ')+(orchestra?.section||'')
 btn('tunePrev',t('‹  上一章','‹  Prev'),380,356,126,'plain',46,18)
 btn('tuneNext',t('下一章  ›','Next  ›'),900,356,126,'plain',46,18)
 txt(orchestra?.label()||tunes[0][1],640,343,23,gold,364)
 if(preview||orchestra?.disabled)link('tuneAuto',status,640,372,339,33,16)
 else txt(status,640,372,16,pale,362)
 txt(t('牌桌器物声','Effects'),381,418,21,bone,137)
 fxModes.forEach((id,i)=>{
  const active=id===fxMode
  btn('fx-'+id,t(['低回','唯出牌时','静默'][i],['Soft','Play only','Off'][i]),546+170*i,418,160,active?'red':'plain',46,20)
 })
 const note=mute?t('圣堂总音已归静默','Master sound is muted'):fxMode==='off'?t('落牌与定算皆归无声','All effects muted'):fxMode==='play'?t('唯在出牌一刻轻响','Only on play'):t('唯闻纸页轻摩，定算无声','Soft paper sounds')
 txt(note+'    ·    Kenney  CC0',640,455,16,pale,673)
 btn('low',t('收敛流光动态','Reduce motion')+'    '+flag(low),640,494,364,'blue',44)
 ok()
 txt(t('1–8 择牌　Enter 出牌　D 弃牌　S 燃火　Esc 罢手','1–8 pick   Enter play   D discard   S burn   Esc cancel'),640,668,17,pale)
 }else if(d=='help'){
 head(t('牌型录　/　基础光值 × 倍率','Hands  /  base × mult'))
 types.forEach(([x,y],i)=>{let a=i%3,b=Math.floor(i/3);txt(type(i),405+235*a,252+b*91,21,bone,206);txt(x+' × '+y,405+235*a,287+b*91,21,gold)})
 txt(t('计分牌面值并入基础值。J Q K 计 10，A 计 11，可接顺子首尾两端。','Add scoring ranks. J Q K count 10. A counts 11, high or low.'),640,506,18,pale,738);ok()
 }else if(d=='exit'||d=='replace'){
 head(t('火种尚存','The fire lives'),t('行迹暂存于此设备。一旦弃局，便再难续写。','Progress stays on this device. Abandoning ends this run.'))
 art('fire',640,334,118,118,1,true)
 btn('cancel',t('续行此局','Keep playing'),640,465,354,'red',80)
 if(d=='exit')link('pause',t('封存并回主厅','Save & leave'),474,564,254,82)
 link('abandon',d=='exit'?t('舍弃此局','Abandon'):t('舍弃旧局并启程','Abandon & start'),d=='exit'?811:640,564,326,82)
 }else if(d=='proof'||d=='info'){
 let i=source
 head(item(i)+(d=='proof'?'   /   '+sim():''));art(items[i],640,278,123,123)
 prose(desc(i),640,380,704,20,bone,30,2)
 if(d=='proof'){
 txt(t('示例持有 × 1  /  CKB 测试网  /  圣物 Cell · L1 铸造','Sample holding × 1 · Testnet · Minted L1 relic Cell'),640,461,19,gold,720)
 ok('trade',t('交易路径 · 模拟','Trade route · SIM'))
 }else{
 txt(i==0?t('本场层数 ','Stacks ')+s.lamp+' / 3':t('依携入次序显效','Triggers in equip order'),640,475,20,gold);ok()
 }
 }else if(d=='entry'){
 head(t('CKB 朝圣　·　模拟','CKB pilgrimage · SIM'),t('测试网　/　对局 Cell　/　示例持有，无需真实钱包','Testnet · Run Cell · Sample holdings · No wallet'))
 txt(gear.map(item).join(' → ')||t('空装','No relics'),640,296,23,gold)
 prose(t('正式流程需签名并占用 CKB 容量和网络费。等待区块稳定后，由区块哈希与 out point 派生种子。此处使用本地固定种子。','A real run requires a signature, CKB capacity and fees. A stable block hash and out point derive its seed. This demo uses a fixed seed.'),640,351,684,19,pale,29,3)
 link('entryCase','‹  '+entryStates()[ckb]+'  ›',640,463,617,74,21)
 ok(ckb?'entryReset':'sign',ckb?t('重新检查','Recheck'):t('模拟签名','Simulate signature'))
 }else if(d=='confirmCell'){
 head(t('对局 Cell 待确认　·　模拟','Run Cell pending · SIM'),t('区块重组时暂停提交，重新检查开局所在区块。','Pause submissions on reorg. Recheck the opening block.'))
 testHand.slice(0,5).forEach((c,i)=>{playingCard(c,420+i*110,360,80,false,trial.includes(c));hit('test'+i,label(c),420+i*110,360,102,150)})
 txt(t('演示试排，不入卷　','Test hand only  ')+handScore(score(fresh('tutorial'),trial)),640,467,21,gold);ok('ckbStart',t('模拟确认并出发','Confirm & begin'))
 }else if(d=='deck'){
 head(t('牌库','Deck'),t('为护持暗牌之秘，唯示张数，不露牌序。','Counts only to protect veiled draws.'))
 art('back',640,368,117,176);txt(t('尚余 ','Remaining ')+s.deck.length+t('　·　灰烬 ','  /  Ashes ')+s.ashes.length,640,492,22);ok()
 }else if(d=='page'){
 head(item(4),t('唯将本局明牌焚去，无损钱包藏品。此番亦不补牌。','Remove visible cards from this run only. No refill.'))
 s.pick.forEach((c,i)=>playingCard(c,640+156*(i-(s.pick.length-1)/2),369,115));txt(s.pick.map(label).join('   /   '),640,486,21);ok('usePage',t('决意焚页','Remove cards'))
 }else if(d=='spend'){
 head(choice=='extra'?t('续手','Extra hand'):t('拨火','Extra discard'))
 art('fire',640,301,122);txt(choice=='extra'?t('本场出牌 +1　/　献出 5 E','+1 hand for 5 E'):t('本场弃牌 +1　/　献出 3 E','+1 discard for 3 E'),640,411,25,gold)
 ok('pay',t('决意','Confirm'))
 }else{
 let queryUnknown=chain==5||payment==5
 let data={
 fs:['CKBFS　/　'+sim(),'AC-P0.2   /   Akane-CN/embers   /   GDD 1.0',t('镜像可通过 CKBFS 的内容版本与校验值核对来源。本地包未发布到 CKBFS，也无法替代钱包、节点或运营服务。','Check mirror content version and digest against CKBFS. This local build is unpublished and cannot replace wallets, nodes or payment services.')],
 trade:[t('圣物交易　·　模拟','Relic trade · SIM'),item(source)+' × 1   /   CKB Testnet   /   12 EMB '+t('示例','example'),t('L1 挂单锁定圣物。可走 L1 或 Fiber 支付 EMB。付款与卡牌交付同时成功或一起取消。本预览没有真实余额或支付。','An L1 listing locks the relic. Pay EMB via L1 or Fiber. Payment and delivery settle together or cancel. No live balance.')],
 proofRun:[t('重放证据　·　模拟','Replay evidence · SIM'),'AC-P0.2   /   '+t('固定种子','Fixed seed')+' '+(screen=='settle'?s.seed:109),t('正式局须核对开局 Cell、装备、按序操作和结果 Cell，由 CKB-VM 重放。领取另看铸造交易。这里没有真实交易或浏览器链接。','CKB-VM checks the opening Cell, loadout, ordered tape and result. Minting is a separate transaction. No transaction exists here.')],
 query:[t('支付路径　·　模拟','Settlement · SIM'),chainStates()[chain]+' / '+(chain==1?payStates()[payment]:'—'),queryUnknown?t('原支付或交易状态仍未知。仅查询原支付及关联 Cell，不能重发。','Unknown. Inspect only the original payment and related Cells. Do not resend.'):t('示例 8 EMB，领取费用 0，L1 有效期 24 小时。通道终态才算到账。无通道则走 L1，过期退回。异常先查原交易，不重发。','Sample 8 EMB, claim fee 0, L1 window 24 hours. Only final channel status counts. With no channel, claim on L1 before expiry. Inspect before retrying.')],
 tape:[t('对决残卷　·　模拟','Duel tape · SIM'),(source?'B':'A')+'   /   30,600   /   '+(source&&duelCase!=1?9:7)+' E',t('已揭示样例片段　/　','Revealed excerpt  /  ')+(source&&duelCase!=1?t('保留余火，先出顺子 264，再出对子 60。','Save fire: straight 264, then pair 60.'):t('消耗 2 E，顺子 66 × 7 = 462。','Spent 2 E: straight 66 × 7 = 462.'))+t(' 终局余火含首领奖励。',' Final fire includes boss reward.')]
 }[d]
 if(data){head(data[0],data[1]);art(d=='query'?'mirror':d=='trade'?items[source]:'book',640,333,112);prose(data[2],640,425,688,20,bone,29,4);if(d=='query'&&!queryUnknown&&payment==2&&chain==1)ok('claimPay',t('模拟 L1 领取','Claim · SIM'));else ok()}
 }
}
function draw(time){
 now=time;tick();hits=[];spoken=[]
 // Each frame starts from the canvas's own coordinates: a drawing that failed half way (and so never
 // restored its scale) must not leave the next frame scaled again.
 g.setTransform(1,0,0,1,0,0)
 g.save();g.scale(g.canvas.width/1280,g.canvas.height/720)
 if(screen==='night')night.draw();else if(screen==='chain')pilgrim.draw();else if(screen==='board'&&dialog==='inspect'){chamber()}else if(screen=='hall')hall();else if(screen=='board')board();else other()
 // The wallet and CKBFS sheets, and a transaction's progress, over any screen.
 if(screen!=='chain'&&!dialog){pilgrim.drawSheet();pilgrim.overlay()}
 if(!low&&now-since<310)rect(0,0,1280,720,'rgba(3,5,14,'+Math.max(0,1-(now-since)/310)+')')
 if(motion)hits=hits.filter(h=>h.k=='fast')
 if(dialog){spoken=[];modal()}
 // Hand focus follows the raised card mesh. Its fixed hit band is only for input.
 if(keyboard&&hover&&!hover.startsWith('card')&&!hover.startsWith('vhand')){
  const q=hits.find(h=>h.k===hover)
  if(q){
   g.save();g.translate(q.x+q.w/2,q.y+q.h/2)
   const dx=q.w*.5-3,dy=q.h*.5-3,n=Math.min(13,dy*.63,dx*.58)
   g.beginPath()
   for(const a of [-1,1])for(const b of [-1,1]){
    g.moveTo((dx-n)*a,dy*b);g.lineTo((dx-3)*a,dy*b);g.lineTo(dx*a,(dy-3)*b);g.lineTo(dx*a,(dy-n)*b)
   }
   g.lineWidth=4;g.strokeStyle='#050814';g.stroke()
   g.lineWidth=2.1;g.strokeStyle='#ffeaba';g.stroke();g.restore()
  }
 }
 if(toast&&now<until&&dialog!=='inspect'){let y=dialog?604:screen==='night'?night.toastY():screen=='board'?332:595;fade(115,y-23,1050,46,['transparent','#090b17','#090b17','#090b17','transparent']);txt(toast,640,y,21,gold,805)}
 g.restore()
}
