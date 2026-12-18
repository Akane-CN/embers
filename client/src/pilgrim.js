// The chain screens of the 4.6 page: the wallet, a run recorded on CKB, rewards, relics and the market, duels and
// the CKBFS mirror. Every action goes to the project's chain code (chain/index.ts, the earlier page's wallet,
// transaction and Fiber logic), imported the first time one of these screens opens. The table plays the run;
// the chain code keeps its own copy of the tape and records it (see `mirror`).
const pilgrim=(()=>{
 let api=null,loading=null,failed=false,lastToast=null,page='rewards',sheet='',pick=-1,tier=0,stamp=0,mirrorJob=Promise.resolve(),mirrorFail=false
 // The chain code speaks Chinese or English; Japanese is shown from its English through the dictionary.
 const chainLang=()=>lang==='zh'?'zh':lang
 const say=x=>x?(lang==='zh'?x.zh:tr(x.en)):''
 const S=()=>api?api.state():null
 const C=()=>api?.constants
 const units=(v,d=8)=>{const n=BigInt(v||0),b=10n**BigInt(d),w=n/b,f=(n%b).toString().padStart(d,'0').replace(/0+$/,'');return w.toLocaleString('en-US')+(f?'.'+f.slice(0,2):'')}
 const hex=h=>{h=String(h).replace(/^0x/,'');return Array.from({length:h.length/2},(_,i)=>parseInt(h.slice(2*i,2*i+2),16))}
 const cardName=i=>folios.name(i)
 // A wallet error that usually means the signing window never showed (the browser blocked a pop-up): say what to do.
 const blocked=s=>/user rejected|rejected by (the )?user|request rejected|pop-?up|window (was )?closed|closed the window/i.test(String(s||''))
 const hint=s=>blocked(s)?String(s)+t('　·　没有看到签名窗口？可能被浏览器拦截了：请在地址栏允许本站弹出窗口，然后重试。','  ·  No signing window? The browser may have blocked it: allow pop-ups for this site in the address bar, then try again.'):s
 // Times in the player's own time zone.
 const localTime=d=>{const x=new Date(d),p=n=>String(n).padStart(2,'0');return p(x.getMonth()+1)+'-'+p(x.getDate())+' '+p(x.getHours())+':'+p(x.getMinutes())}
 // What a claimed result paid: a Ledger card, Ash shards (one a night survived, when not cleared), or nothing.
 function payoutText(c){const p=c.payout;if(!p)return t('无契页奖励','No card reward');const n=Number(p.amount);return p.token===6?t('灰烬碎片 ×','Ash shards ×')+n:cardName(p.token)+(n>1?' ×'+n:'')}
 // A recorded run's Fiber bounty: what it is doing (text) and what the player can do (act: ask, claim, watch).
 function bountyStep(r){
  const v=api.bountyView(r)
  if(!v)return api.pending(r)?{act:'ask',label:t('领取赏金','Collect bounty'),short:t('赏金','Bounty')}:null
  // What reaches the player: after the LSP's fee; on path B, in a coin cell whose CKB the player owns (occupied by the EMB, not free CKB).
  const got=v.net!=null&&(v.path==='A'||v.path==='B')
  const amt=units(got?v.net:v.amount)+' '+(v.unit||'EMB')+(got&&v.path==='B'&&v.ckb?t('（装在 ',' (in a ')+units(v.ckb)+t(' CKB 的 Cell 里）',' CKB cell)'):'')
  if(v.done||v.status==='arrived')return {text:t('赏金已到账　','Bounty arrived  ')+amt}
  switch(v.status){
   case 'ready':return {act:'claim',hash:v.paymentHash,label:t('在链上领取 ','Claim ')+amt,short:t('领取赏金','Claim'),text:t('赏金 ','Bounty ')+amt+t(' 已到，可在链上领取',' ready to claim on chain')+(v.left?t('　·　剩余 ','  ·  ')+Math.max(1,Math.round(v.left/3600))+t(' 小时',' h left'):'')}
   case 'claiming':return {text:t('正在领取赏金 ','Claiming bounty ')+amt+'…'}
   case 'returned':return {act:'ask',label:t('再领一次','Ask again'),short:t('再领','Again'),text:t('赏金未领取，已退回运营方','The bounty was not claimed and went back')}
   case 'returning':return {text:t('赏金正在退回运营方','The bounty is going back')}
   case 'unconfirmed':return {text:t('赏金 ','Bounty ')+amt+t(' 待确认',' unconfirmed')}
   case 'sending':case 'forwarding':case 'confirming':return {text:t('赏金 ','Bounty ')+amt+t(' 正在送达…',' on its way…')}
   case 'error':return {act:'watch',label:t('刷新赏金状态','Refresh bounty'),short:t('刷新','Refresh'),text:t('赏金状态读取失败','Could not read the bounty')}
   default:return {act:'watch',label:t('查看赏金 ','Check bounty ')+amt,short:t('查看赏金','Check'),text:t('赏金 ','Bounty ')+amt+t(' 已发出','  sent')}
  }
 }
 // Follows the bounties of this wallet's runs (once a page opens; quietly).
 let watched=false
 function watchBounties(){if(watched||!api||!wallet())return;watched=true;api.watchFiber().catch(()=>{watched=false})}
 async function bountyAct(a,act,r,hash){
  if(act==='ask')return a.bounty(r)
  if(act==='claim')return a.claimBounty(hash)
  const got=await a.connectFiber();if(!got)flash(t('连不上 Fiber 奖励服务','Fiber rewards are unavailable'),3200)
 }
 // Effects of the chain code (game.ts asks for these by name) are played with the page's own sounds.
 const sounds={coin:'lower',error:'sweep',select:'lift0',settle:'cast0'}
 function load(){
  if(api)return Promise.resolve(api)
  if(typeof CHAIN!=='string'){failed=true;return Promise.reject(Error('offline'))}
  // Relative to the page: a classic script's import() would resolve against the script's own folder.
  return loading??=import(new URL(CHAIN,document.baseURI).href).then(m=>m.boot(chainLang())).then(a=>{
   api=a
   a.subscribe(()=>{stamp++})
   globalThis.embersSfx=n=>audio(sounds[n]||'lower')
   return a
  }).catch(e=>{loading=null;failed=true;console.error(e);throw e})
 }
 // The page's toasts follow the chain code's notices.
 function notices(){
  readSets()
  const n=S()?.toast
  if(n&&n!==lastToast){lastToast=n;const m=tr(n.text);flash(hint(m),blocked(m)?7000:3200)}
 }
 const ready=()=>!!api
 const wallet=()=>S()?.wallet||null
 const owned=i=>{const w=wallet();return w?Number(w.tokens[i]||0n):0}
 // The wallet's EMB on L1 (the chain code reads it from chain; its tokens are Ledger cards and Ash shards).
 const coinBalance=()=>S()?.coin??0n

 // ------------------------------------------------------------ small parts
 function row(label,value,y,x=640,w=820,good=true){
  txt(label,x-w/2+24,y,19,pale,w*.36,'left');txt(value,x+w*.05,y,20,good?gold:red,w*.5,'left')
 }
 function closeButton(k='p:close',z=t('返回','Back'),x=640,y=624,w=300){btn(k,z,x,y,w,'red',74,21)}
 function unavailable(why){
  prose(why,640,330,760,20,pale,30,4)
 }
 // ------------------------------------------------------------ the wallet, in the hall's bar
 function chip(x=356,y=36){
  const w=wallet()
  if(!api){link('p:wallet',failed?t('链上功能离线','Chain offline'):t('连接钱包','Connect wallet'),x,y,190,60,17);return}
  if(S().walletLoading&&!w){txt(t('读取钱包…','Reading wallet…'),x,y,16,pale,190);return}
  if(!w){link('p:connect',t('连接钱包','Connect wallet'),x,y,190,60,17);return}
  link('p:wallet',api.shortAddress(w.address)+'  ·  '+api.ckbText(w.ckb)+' CKB',x+30,y,250,60,15)
 }
 const shortUrl=u=>{const x=String(u).replace(/^https?:\/\//,'');return x.length>30?x.slice(0,27)+'…':x}
 // The player's own Fiber node: a dialog over the page, like the replay code's. Its RPC must allow this page (CORS).
 function nodeDialog(){
  const a=api;if(!a)return
  const d=document.createElement('dialog'),title=document.createElement('h3'),box=document.createElement('input'),help=document.createElement('p'),out=document.createElement('p')
  const test=document.createElement('button'),save=document.createElement('button'),clear=document.createElement('button'),cancel=document.createElement('button')
  d.className='nightcode';title.textContent=t('你的 Fiber 节点','Your Fiber node')
  box.type='url';box.spellcheck=false;box.placeholder='http://127.0.0.1:8227';box.value=S().fiberNode||'';box.setAttribute('aria-label',title.textContent)
  help.textContent=t('填你自己节点的 RPC 地址。节点要和 LSP 有一条 EMB 通道，并在配置里开启 rpc.cors_enabled、把本站加入 cors_allowed_origins。经 Fiber 买卡时由它付款；赏金也会经它的通道直接到账。','The RPC address of your own node. It needs an EMB channel to the LSP, and rpc.cors_enabled with this site in cors_allowed_origins. It pays when you buy over Fiber, and bounties reach it over its channel.')
  test.textContent=t('测试','Test');save.textContent=t('保存','Save');clear.textContent=t('不用节点','No node');cancel.textContent=t('掩卷','Close')
  const say=(z,cls='')=>{out.textContent=z;out.className=cls}
  test.onclick=async()=>{
   say(t('正在连接…','Connecting…'))
   try{const r=await a.node.test(box.value.trim());say(t('已连上　·　','Connected  ·  ')+r.pubkey.slice(0,10)+'…'+(r.coin?t('　·　通道里 ','  ·  in channels ')+units(r.coin)+' '+(C().COIN_NAME||'EMB'):''),'ok')}
   catch(e){say(hint(lt(String(e?.message||e)))+t('（检查地址、节点是否在线、CORS 是否放行本站）',' (check the address, that the node is up, and that its CORS allows this site)'),'bad')}
  }
  const apply=async v=>{
   const pend=v!==(S().fiberNode||'')?a.node.pending():0
   if(pend&&!window.confirm(t('还有 '+pend+' 笔赏金或货款在路上。换节点会登记一个新的收款身份，旧的那些会继续跟进和领取。确定要换吗？',pend+' bounty or sale payment(s) are still on their way. Another node registers another receiver; the earlier ones are still followed and claimed. Change the node?')))return
   try{await a.node.set(v);d.close();flash(v?t('Fiber 节点已保存','Fiber node saved'):t('已改为不用节点（在 L1 收款）','No node: payments arrive on L1'))}
   catch(e){say(hint(lt(String(e?.message||e))),'bad')}
  }
  save.onclick=()=>apply(box.value.trim());clear.onclick=()=>apply('')
  cancel.onclick=()=>d.close();d.onclose=()=>d.remove();d.onkeydown=e=>e.stopPropagation()
  d.append(title,box,help,out,test,save,clear,cancel);document.body.append(d);d.showModal();box.focus();box.select()
 }
 function walletSheet(){
  hits=[];rect(0,0,1280,720,'#020410b8')
  plate(640,94,811,540);txt(t('钱包　·　CKB 测试网','Wallet · CKB testnet'),640,156,32,gold,735);rule(640,202,580)
  const w=wallet(),k=C()
  if(!w){
   prose(t('连接钱包后，可以在 CKB 上开局、记录结果、领取奖励、交易圣物和发起对决。支持 JoyID、UniSat、OKX、MetaMask 等。','Connect a wallet to open runs on CKB, record results, claim rewards, trade relics and duel. JoyID, UniSat, OKX, MetaMask and more.'),640,270,690,20,bone,30,4)
   btn('p:connect',t('连接钱包','Connect wallet'),640,470,330,'red',78,22)
   link('p:sheetclose',t('返回','Back'),640,565,198,70,20)
   return
  }
  row(t('地址','Address'),api.shortAddress(w.address),240)
  row('CKB',api.ckbText(w.ckb)+(w.ckb<k.MIN_CKB?t('　·　开局需 ','  ·  a run needs ')+api.ckbText(k.MIN_CKB):''),285,640,820,w.ckb>=k.MIN_CKB)
  row(k.COIN_NAME,units(coinBalance()),330)
  row(t('本命契页','Ledger cards'),[0,1,2,3,4,5].map(i=>owned(i)).join('  ·  '),375)
  row(t('未领取的结果','Unclaimed results'),String(w.results.length),420,640,820,!w.results.length)
  if(k.fiber){
   const node=S().fiberNode
   row(t('Fiber 节点','Fiber node'),node?shortUrl(node):t('未设置','Not set'),465,640,820,!!node)
   link('p:node',node?t('更改','Change'):t('设置','Set'),970,465,110,44,16)
  }
  btn('p:refresh',t('刷新','Refresh'),370,535,190,'plain',60,18)
  if(k.sponsor&&w.ckb<k.MIN_CKB)btn('p:grant',t('新手赞助 ','Starter grant ')+api.ckbText(k.grant)+' CKB',640,535,300,'blue',60,18)
  else link('p:faucet',t('测试网水龙头','Testnet faucet'),640,535,250,60,18)
  btn('p:disconnect',t('断开','Disconnect'),910,535,190,'plain',60,18)
  link('p:sheetclose',t('返回','Back'),640,600,198,60,20)
 }
 // ------------------------------------------------------------ CKBFS
 function fsSheet(){
  hits=[];rect(0,0,1280,720,'#020410b8')
  plate(640,94,811,540);txt('CKBFS',640,156,32,gold,735);rule(640,202,580)
  const m=api?.constants.mirror
  if(!m){
   prose(t('这个页面整站可以从 CKB 测试网上的 CKBFS 文件读出并校验后运行。网页版打开 ckbfs/ 加载页。','This whole site can be read from a CKBFS file on CKB testnet, checked, and run. The hosted page opens the ckbfs/ loader.'),640,280,690,20,bone,30,4)
  }else{
   // Site format 2 (one index naming every file); format 1 was one archive.
   const short=h=>String(h||'').slice(0,18)+'…'+String(h||'').slice(-6)
   const files=m.v===2?m.files+t(' 个文件',' files'):m.filename,bytes=m.v===2?m.bytes:m.size
   row(t('文件','Files'),files+'  ·  '+(bytes/1e6).toFixed(1)+' MB',250)
   row('Type ID',short(m.typeId)+(m.lanes?.length>1?t('　等 ',' + ')+(m.lanes.length-1):''),298)
   row(t('索引','Index'),m.v===2?short(m.index.tx):short(m.sha256),346)
   row('SHA-256',short(m.v===2?m.index.sha256:m.sha256),394)
   row(t('发布','Published'),String(m.publishedAt).slice(0,10)+'  ·  '+String(m.commit).slice(0,10),442)
  }
  prose(t('加载页先读出大厅要用的文件，其余文件在游戏用到时从 CKB 读取；每个文件都校验 SHA-256，不经过本站服务器。','The loader reads the hall\'s files first and the rest from CKB as the game asks for them, each checked against its SHA-256, without this site\'s server.'),640,492,690,17,pale,26,2)
  // Running from the chain already, there is nothing to load.
  const fromChain=/\/ckbfs\/app\//.test(location.pathname)
  if(HOSTED&&!fromChain)btn('p:ckbfs',t('从 CKB 读取并运行','Load from CKB'),760,580,300,'red',70,20)
  link('p:sheetclose',t('返回','Back'),HOSTED&&!fromChain?452:640,580,198,70,20)
 }
 // ------------------------------------------------------------ progress of a transaction (game.ts ChainOp)
 function overlay(){
  const op=S()?.op
  if(!op)return false
  hits=[];spoken=[];rect(0,0,1280,720,'#020410c8')
  plate(640,110,760,500);txt(lt(op.title),640,170,30,gold,700);rule(640,212,560)
  const mark={todo:'·',active:'◇',done:'✓',error:'✕'}
  op.steps.forEach((s,i)=>{
   const y=262+i*46,col=s.state==='error'?red:s.state==='done'?gold:s.state==='active'?bone:pale
   txt(mark[s.state]||'·',330,y,22,col,30);txt(lt(s.label),360,y,19,col,520,'left')
   if(s.hash)link('p:tx'+i,t('交易','Tx'),905,y,96,40,15)
  })
  const y=262+op.steps.length*46+14
  if(op.note)prose(lt(op.note),640,y,640,16,pale,24,2)
  if(op.error)prose(hint(lt(op.error)),640,y+(op.note?52:0),660,17,red,25,5)
  if(op.done||op.error)btn('p:dismiss',t('完成','Done'),640,560,280,'red',70,21)
  else txt(op.keyless?t('无需签名：保持此页打开，直到它上链。','No signature needed: keep this page open until it is on chain.'):t('请在钱包中确认，并保持此页打开。','Confirm in your wallet and keep this page open.'),640,566,17,pale,640)
  return true
 }
 // A chain message comes in Chinese or English; Japanese shows the English one through the dictionary.
 const lt=z=>typeof tr==='function'?tr(z):z

 // ------------------------------------------------------------ CKB pilgrimage: the start screen's chain panel
 function startPanel(x,y,w){
  if(!api){txt(failed?t('链上功能载入失败，请刷新重试','The chain code did not load. Please reload.'):t('正在载入链上功能…','Loading the chain…'),x,y+40,18,failed?red:pale,w);return false}
  const s=S(),k=C(),wl=s.wallet
  const lines=[]
  lines.push([t('钱包','Wallet'),wl?api.shortAddress(wl.address):t('未连接','Not connected'),!!wl,wl?null:['p:connect',t('连接','Connect')]])
  lines.push(['CKB',wl?api.ckbText(wl.ckb)+' / '+api.ckbText(k.MIN_CKB):'—',!!wl&&wl.ckb>=k.MIN_CKB,wl&&wl.ckb<k.MIN_CKB?(k.sponsor?['p:grant',t('赞助','Grant')]:['p:faucet',t('水龙头','Faucet')]):null])
  lines.push([t('规则','Rules'),'v0.'+k.RULES_VERSION+t('　·　对局合约校验','  ·  checked by the run contract'),true,null])
  if(wl&&wl.openRuns.length)lines.push([t('未完成的对局','Open runs'),String(wl.openRuns.length),false,['p:resume',t('续行','Continue')]])
  if(wl&&wl.results.length)lines.push([t('未领取的结果','Unclaimed results'),String(wl.results.length),false,['p:claimall',t('领取','Claim')]])
  lines.slice(0,4).forEach(([a,b,ok,act],i)=>{
   const yy=y+i*42
   txt(a,x-w/2,yy,17,pale,120,'left');txt(b,x-w/2+128,yy,17,ok?bone:red,w-250,'left')
   if(act)link(act[0],act[1],x+w/2-60,yy,118,38,15)
  })
  return !!wl&&wl.ckb>=k.MIN_CKB
 }
 async function openRun(load){
  const a=await pilgrimReady()
  return a.openRun(load)
 }
 async function resumeRun(){
  const a=await pilgrimReady(),w=a.state().wallet
  return w?.openRuns[0]?a.resumeRun(w.openRuns[0]):null
 }
 function pilgrimReady(){return load()}
 // Each action the table takes is applied to the chain code's engine too, in order; it keeps the tape the contract
 // will replay and builds the result when the run ends.
 function mirror(bytes){
  if(!api)return
  mirrorJob=mirrorJob.then(()=>api.act(bytes)).then(code=>{if(code)mirrorFail=true})
 }
 // ------------------------------------------------------------ the end of a run on chain
 function record(openTx){return api?.latest(openTx)}
 let panelRun=null
 function endPanel(x,y,openTx,commission,hash){
  if(!api)return
  notices()
  const r=record(openTx),k=C()
  if(r?.chain?.closeTx)watchBounties()
  if(commission)txt(t('本局委托　','Commission  ')+cardName(commission.card),x,y,17,ice,460)
  if(mirrorFail){txt(t('链上副本与牌桌不一致，请联系维护者。','The chain copy differs from the table. Please report this.'),x,y+34,16,red,460);return}
  if(!r){txt(t('正在生成结果…','Preparing the result…'),x,y+34,16,pale,460);return}
  // The table and the chain code replayed the same tape: their final states must agree before anything is recorded.
  if(hash&&String(r.state_hash).replace(/^0x/,'').toLowerCase()!==String(hash).toLowerCase()){txt(t('链上副本与牌桌不一致，未记录。','The chain copy differs from the table; nothing recorded.'),x,y+34,16,red,460);return}
  const c=r.chain,busy=S().recording.length>0
  const state=c.claimTx?t('已记录并领取','Recorded and claimed'):c.closeTx?t('已记录　·　待领取','Recorded  ·  claim pending'):t('尚未上链','Not yet recorded')
  txt(state,x,y+34,17,c.claimTx?gold:bone,460)
  if(!c.claimTx)btn('p:record',busy?t('记录中…','Recording…'):c.closeTx?t('领取奖励','Claim reward'):t('记上链并领取','Record & claim'),x,y+86,330,'blue',60,19)
  else if(k.fiber){
   const b=bountyStep(r);panelRun=r
   if(b?.act)btn('p:pb:'+b.act+':'+(b.hash||''),b.label,x,y+86,330,'blue',60,19)
   if(b?.text)txt(b.text,x,b.act?y+118:y+86,b.act?14:17,b.act?pale:gold,460)
  }
  if(c.closeTx)link('p:open:'+c.closeTx,t('查看交易','View transaction'),x,y+138,220,44,15)
 }
 // ------------------------------------------------------------ the hall's chain screens
 function open(which){
  // The duel page stakes the card picked in Relics: keep it.
  page=which;sheet='';tier=0;if(which!=='duel')pick=-1
  setScene('chain')
  load().then(a=>{
   if(which==='duel')a.duel.refresh()
   if(which==='relics'&&a.constants.fiber)a.market.refresh()
   if(which==='rewards'&&a.constants.fiber)watchBounties()
   a.refresh()
  }).catch(()=>{})
 }
 function draw(){
  notices()
  if(page==='rewards')rewards()
  else if(page==='relics')relics()
  else if(page==='duel')duels()
  if(sheet==='wallet')walletSheet()
  else if(sheet==='fs')fsSheet()
  overlay()
 }
 function frame(name,sub){
  backdrop('altar',.6);bar('CKB   /   '+(S()?.mock?t('模拟链','Simulated chain'):t('测试网','Testnet')),'home')
  chip(800,36)
  title(name,sub)
 }
 function rewards(){
  frame(t('圣堂封赏','Cathedral rewards'),t('链上对局的记录、委托奖励与 Fiber 赏金','Runs recorded on CKB, commissions and Fiber bounties'))
  if(!api)return unavailable(failed?t('链上功能载入失败。离线版不含链上功能。','The chain code did not load. The offline page has no chain features.'):t('正在载入…','Loading…'))
  const s=S()
  plate(640,211,1000,360)
  const list=s.history.slice(0,5)
  if(!list.length)txt(t('还没有链上对局。从「朝圣 · CKB」开局。','No runs on chain yet. Start one from Pilgrimage · CKB.'),640,380,20,pale)
  list.forEach((r,i)=>{
   const y=258+i*64,c=r.chain
   const won=r.status==='cleared'
   txt(localTime(r.date),182,y,17,pale,130,'left')
   const b=c.claimTx&&C().fiber?bountyStep(r):null
   txt((won?t('通关','Cleared'):t('未通关','Not cleared'))+'  ·  '+r.fights_passed+'/9  ·  '+Number(r.total_settlement).toLocaleString('en-US'),330,b?.text?y-10:y,18,won?gold:bone,300,'left')
   if(b?.text)txt(b.text,330,y+14,14,pale,340,'left')
   const st=c.claimTx?t('已领取','Claimed'):c.closeTx?t('已记录','Recorded'):t('未记录','Not recorded')
   if(c.claimTx){txt(st,700,y-10,17,gold,150,'left');txt(payoutText(c),700,y+14,14,pale,150,'left')}
   else txt(st,700,y,18,bone,150,'left')
   const busy=s.recording.length>0
   if(!c.claimTx)btn('p:row:rec:'+i,busy?'…':c.closeTx?t('领取','Claim'):t('记录','Record'),930,y,150,'blue',50,16)
   else if(b?.act)btn('p:rb:'+b.act+':'+i+':'+(b.hash||''),b.short,930,y,150,'blue',50,16)
   if(c.closeTx)link('p:open:'+c.closeTx,t('交易','Tx'),1060,y,80,44,15)
   if(i<list.length-1)rule(640,y+32,940,false)
  })
  const w=s.wallet
  if(w&&w.results.length)btn('p:claimall',t('领取钱包里的结果 ×','Claim results in wallet ×')+w.results.length,640,604,360,'red',66,19)
  else txt(C().fiber?t('通关领取委托的本命契页，未通关按熬过的夜数领取灰烬碎片；Fiber 赏金另由运营方支付 EMB。','A clear claims its commission\'s Ledger card, a loss one Ash shard per night survived; Fiber bounties pay EMB on top.'):t('委托奖励以本命契页发放；Fiber 赏金需要运营方开启。','Commissions pay Ledger cards; Fiber bounties need the operator.'),640,604,17,pale,900)
 }
 // The Fiber node entry on the Relics page: a button beside the market's title, with a gem for its state. Not set: a
 // blue button that breathes, since buying over Fiber and being paid over a channel both need it. Set: the node's host.
 function nodeEntry(node,x=1062,y=470,w=230,h=44){
  const host=node?String(node).replace(/^https?:\/\//,'').replace(/\/.*$/,''):''
  if(!node)enamel.glow(x,y+2,w*.64,h*1.05,'#9fd3e8',.08+.14*(.5+.5*Math.sin(performance.now()/560)))
  btn('p:node',node?t('Fiber 节点 · ','Fiber node · ')+(host.length>18?host.slice(0,17)+'…':host):t('设置 Fiber 节点','Set your Fiber node'),x,y,w,node?'plain':'blue',h,15)
  gem(x-w/2-14,y,6,node?ice:gold)
 }
 function relics(){
  frame(t('圣物匣','Relics'),t('链上持有的本命契页，以及运营方的交易所','Ledger cards held on CKB, and the operator\'s market'))
  if(!api)return unavailable(failed?t('链上功能载入失败。','The chain code did not load.'):t('正在载入…','Loading…'))
  for(let i=0;i<6;i++){
   const x=225+i*166,y=300,k='p:pick'+i,n=owned(i),on=pick===i
   g.save();g.shadowBlur=on||hover===k?18:6;g.shadowColor=on?gold:'#0b0614'
   if(!n)g.globalAlpha=.45
   g.drawImage(night.previewLeaf(i,0,0),x-56,y-84,112,168);g.restore()
   txt(cardName(i),x,y+104,16,on?bone:pale,150);txt('× '+n,x,y+130,18,n?gold:pale)
   hit(k,cardName(i)+' × '+n,x,y,120,180)
  }
  const s=S(),k=C()
  if(!k.fiber){txt(t('交易所需要运营方服务（本站未配置）。持有数量来自 CKB 测试网。','The market needs the operator (not set for this site). Holdings are read from CKB testnet.'),640,500,18,pale,940);return}
  const me=s.wallet?.lockHash,shop=s.market.shop
  // This wallet's own trades first (bought or sold over Fiber: under way, or finished this session), then the open listings.
  const ours=s.market.offers.filter(o=>o.token>=0&&(o.state==='taken'||o.state==='locked'||(o.state==='done'&&s.market.status[o.id]))&&(o.seller.lockHash===me||o.buyer?.lockHash===me))
  const open=s.market.offers.filter(o=>o.token>=0&&o.state==='open')
  const rows=[...ours,...open]
  txt(t('交易所　·　','Market  ·  ')+open.length+t(' 件挂单',' listings'),640,470,19,gold)
  const node=s.fiberNode
  nodeEntry(node)
  rows.slice(0,3).forEach((o,i)=>{
   const y=510+i*46,mine=o.seller.lockHash===me,mineBuy=o.buyer?.lockHash===me,fromShop=shop&&o.seller.lockHash===shop.lockHash
   const status=s.market.status[o.id]
   txt(cardName(o.token)+' × '+o.amount+'   ·   '+units(o.price)+' '+(o.unit||k.COIN_NAME)+(fromShop?t('　·　运营方商店','  ·  operator shop'):''),300,status||o.state!=='open'?y-9:y,17,bone,520,'left')
   const note=status?lt(status.replace(/^! /,'')):mine&&o.state==='taken'?t('有买家经 Fiber 要买：把卡锁给他','A buyer over Fiber: lock the card for them'):mine&&o.state==='locked'?t('卡已锁给买家，等对方经 Fiber 付款','Locked for the buyer; waiting for their Fiber payment'):mineBuy&&o.state==='taken'?(fromShop?t('商店马上会把卡锁给你','The shop locks the card for you in a moment'):t('等卖家把卡锁给你','Waiting for the seller to lock the card')):mineBuy&&o.state==='locked'?t('卡已锁给你，正在用你的节点付款','Locked for you; paying from your node'):''
   if(note)txt(note,300,y+13,13,status?.startsWith('! ')?red:pale,560,'left')
   if(mine&&o.state==='open')btn('p:cancel:'+o.id,t('撤回','Withdraw'),980,y,140,'plain',38,15)
   else if(mine&&o.state==='taken')btn('p:lock:'+o.id,t('锁卡给买家','Lock for buyer'),980,y,200,'blue',38,15)
   else if(!mine&&o.state==='open'){
    btn('p:buy:'+o.id,t('L1 购买','Buy on L1'),915,y,130,'blue',38,15)
    if(!fromShop||shop?.fiber)btn('p:fbuy:'+o.id,t('经 Fiber','Over Fiber'),1060,y,130,'plain',38,15)
   }
   if(i<Math.min(rows.length,3)-1)rule(640,y+25,820,false)
  })
  if(rows.length>3)txt(t('还有 ','And ')+(rows.length-3)+t(' 件',' more'),640,646,13,pale)
  if(pick>=0&&owned(pick)){
   const prices=[1n,2n,5n].map(m=>api.market.MIN_PRICE*m)
   txt(t('出售 ','Sell ')+cardName(pick),300,656,18,gold,260)
   prices.forEach((p,i)=>btn('p:sell'+i,units(p)+' '+k.COIN_NAME,520+i*170,656,160,i===tier?'red':'plain',48,15))
  }
 }
 function duels(){
  frame(t('神选试炼','Trial'),t('同一种子各打一局：先比通关，再比清算值，再比余火。赢家拿走双方押的卡。','One seed, one run each: cleared first, then score, then fire. The winner takes both stakes.'))
  if(!api)return unavailable(failed?t('链上功能载入失败。','The chain code did not load.'):t('正在载入…','Loading…'))
  const k=C()
  if(!k.duels)return unavailable(t('对决合约尚未部署到这个网络。','The duel contract is not deployed on this network.'))
  const rows=api.duel.rows()
  plate(640,211,1000,360)
  if(!rows.length)txt(S().duels===null?t('正在读取…','Reading…'):t('暂时没有对决。','No duels right now.'),640,380,20,pale)
  rows.slice(0,5).forEach((r,i)=>{
   const y=258+i*64,[a,b]=r.stakes
   const stake=x=>cardName(x.token)+' × '+x.amount
   txt(stake(a)+'   vs   '+stake(b),182,y-9,17,bone,520,'left')
   const note=r.mine?(r.matched?(t('我：','Me: ')+say(r.me)+'   ·   '+t('对手：','Rival: ')+say(r.rival)+(r.clock?'   ·   '+say(r.clock):'')):t('等待对手接受','Waiting for a taker')):(t('承诺 ','Commit ')+Math.round(r.windows[0]/60)+' min  ·  '+t('揭示 ','Reveal ')+Math.round(r.windows[1]/60)+' min')
   txt(note,182,y+15,15,pale,640,'left')
   if(r.action)btn('p:d:'+r.action.key+':'+r.id,say(r.action.label),970,y,220,r.action.key==='cancel'?'plain':'blue',50,15)
   if(i<Math.min(rows.length,5)-1)rule(640,y+32,940,false)
  })
  const pickNote=pick>=0?t('押上 ','Stake ')+cardName(pick)+' × 1':t('先在「圣物匣」选中一张持有的本命契页','Pick a Ledger card you hold in Relics first')
  btn('p:offer',t('发起对决','Offer a duel'),640,604,300,'red',66,19)
  txt(pickNote+'   ·   '+t('承诺与揭示各 1 小时','1 hour to commit and to reveal'),640,656,16,pale,900)
  link('p:drefresh',t('刷新','Refresh'),1090,604,140,56,17)
 }
 // ------------------------------------------------------------ actions
 const go=url=>{try{window.open(url,'_blank','noopener')}catch{}}
 async function act(k){
  if(k==='p:sheetclose'){sheet='';return}
  if(k==='p:close'){setScene('hall');return}
  if(k==='p:wallet'){sheet='wallet';load().catch(()=>{});return}
  if(k==='p:fs'){sheet='fs';load().catch(()=>{});return}
  // The loader sits beside the hosted game (play/ on GitHub Pages, ckbfs/ next to it).
  if(k==='p:ckbfs'){location.assign(new URL(/\/play\//.test(location.pathname)?'../ckbfs/':'ckbfs/',location.href).href);return}
  if(k==='p:faucet'){go('https://faucet.nervos.org');return}
  const a=await load().catch(()=>null)
  if(!a)return flash(t('链上功能不可用','Chain features unavailable'))
  const s=a.state()
  if(k==='p:connect'){a.connect(chainLang());return}
  if(k==='p:disconnect'){a.disconnect();sheet='';return}
  if(k==='p:refresh'){a.refresh();return}
  if(k==='p:dismiss'){a.dismiss();return}
  if(k==='p:grant'){a.grant();return}
  if(k.startsWith('p:tx')){const st=s.op?.steps[+k.slice(4)];if(st?.hash)go(a.txLink(st.hash));return}
  if(k.startsWith('p:open:')){go(a.txLink(k.slice(7)));return}
  if(k==='p:claimall'){for(const c of s.wallet?.results||[])await a.claimResult(c);return}
  if(k.startsWith('p:row:')){const [,,what,i]=k.split(':'),r=s.history[+i];if(r)what==='rec'?a.submit(r):a.bounty(r);return}
  if(k.startsWith('p:rb:')){const [,,act,i,hash]=k.split(':'),r=s.history[+i];if(r)return bountyAct(a,act,r,hash);return}
  if(k.startsWith('p:pb:')){const [,,act,hash]=k.split(':');const r=panelRun||night.chainRecord();if(r)return bountyAct(a,act,r,hash);return}
  if(k.startsWith('p:pick')){const i=+k.slice(6);pick=pick===i?-1:i;audio('lower');return}
  if(k.startsWith('p:sell')){
   tier=+k.slice(6)
   if(pick<0||!owned(pick))return
   a.market.sell(pick,a.market.MIN_PRICE*[1n,2n,5n][tier]);return
  }
  if(k==='p:node'){nodeDialog();return}
  if(k.startsWith('p:fbuy:')||k.startsWith('p:lock:')){
   const id=k.split(':')[2],o=s.market.offers.find(x=>x.id===id)
   if(!o)return
   if(k.startsWith('p:lock:'))return a.market.lock(o)
   if(!S().fiberNode){flash(t('先设置你的 Fiber 节点：它负责付款','Set your Fiber node first: it pays'),3200);nodeDialog();return}
   return a.market.buy(o)
  }
  if(k.startsWith('p:buy:')||k.startsWith('p:cancel:')){
   const id=k.split(':')[2],o=s.market.offers.find(x=>x.id===id)
   if(!o)return
   if(k.startsWith('p:cancel:'))return a.market.cancel(o)
   return a.constants.offersOnL1&&o.l1?a.market.buyOnL1(o):a.market.buy(o)
  }
  if(k==='p:drefresh'){a.duel.refresh();return}
  if(k==='p:offer'){
   if(pick<0||!owned(pick))return flash(t('先在圣物匣选中一张持有的本命契页','Pick a Ledger card you hold in Relics first'))
   a.duel.offer({stake:{token:pick,amount:1n},ask:{token:pick,amount:1n},loadout:[pick],commitWindow:3600,revealWindow:3600});return
  }
  if(k.startsWith('p:d:')){
   const [,,what,id]=k.split(':')
   if(what==='cancel')return a.duel.cancel(id)
   if(what==='commit')return a.duel.commit(id)
   if(what==='close')return a.duel.close(id)
   if(what==='reveal')return a.duel.reveal(id)
   if(what==='resolve')return a.duel.resolve(id)
   if(what==='accept'||what==='play'){
    const src=what==='accept'?await a.duel.accept(id,pick>=0&&owned(pick)?[pick]:[]):await a.duel.play(id)
    if(src)night.chainRun(src,'duel')
    return
   }
  }
  if(k==='p:resume'){const src=await resumeRun();if(src)night.chainRun(src,'chain');return}
  if(k==='p:record'||k==='p:bounty'){
   const r=night.chainRecord()
   if(r)return k==='p:record'?a.submit(r):a.bounty(r)
  }
 }
 // ------------------------------------------------------------ the atelier's card sets (cosmetics 8–11)
 // The hall's coin line: EMB in the wallet once one is connected.
 function coinText(){
  const w=wallet()
  if(!w)return t('卡面套装 · 链上','Card sets · on chain')
  return units(coinBalance())+' '+(C()?.COIN_NAME||'EMB')
 }
 // What the wallet holds, read again whenever it changes.
 let setsStamp=-1
 function readSets(){
  if(!api||stamp===setsStamp)return
  setsStamp=stamp
  if(!wallet())return
  api.cardSets.held().then(setsHeld,()=>{})
 }
 // Buys a set from the operator's shop; `say` reports progress in the atelier (which covers the canvas).
 // Whether a card set can be bought over Fiber here: the player's node is set and the shop sells over Fiber.
 const fiberReady=()=>!!(api&&C()?.fiber&&S()?.fiberNode&&S()?.market?.shop?.fiber)
 async function buySet(set,say,overFiber=false){
  const a=await load().catch(()=>null)
  if(!a){say(t('网页版才有链上功能','Chain features are on the hosted page'));return false}
  if(!a.state().wallet){a.connect(chainLang());say(t('请先连接钱包，再点购买','Connect a wallet, then press Buy again'));return false}
  if(overFiber){
   const r=await a.cardSets.buyOverFiber(set)
   if(r.error){say({'no-operator':t('卡面套装由运营方商店出售，本站未配置运营方。','Card sets are sold by the operator\'s shop; this site has no operator set.'),'no-wallet':t('请先连接钱包','Connect a wallet first'),'no-node':t('先在钱包里设置你的 Fiber 节点','Set your Fiber node in the wallet first'),'l1-only':t('运营方商店目前只在 L1 出售','The shop sells on L1 only for now'),none:t('商店暂时没有这套卡面在售，稍后再试。','The shop has none of this set on sale right now; try later.')}[r.error]);return false}
   // The trade runs in the chain code's market loop (take, the shop's lock, the payment from the node, the claim): followed here.
   for(let i=0;i<450;i++){
    const st=a.state().market.status[r.id]
    if(st)say(st.startsWith('! ')?hint(lt(st.slice(2))):lt(st))
    if(st&&(/yours|到手/.test(st)))break
    if(i%5===4)void a.market.tick()
    await new Promise(res=>setTimeout(res,2000))
   }
   await a.refresh()
   setsHeld(await a.cardSets.held())
   if(setsOwned().includes(set)){say(t('已经 Fiber 买下并装备整套卡面。','Bought over Fiber and equipped the full set.'));return true}
   say(t('交易还在进行：离开工坊也没关系，完成后卡面会出现在你的钱包里。','The trade is still under way: you can leave the atelier; the set arrives in your wallet when it completes.'))
   return false
  }
  const off=a.subscribe(()=>{const op=a.state().op;if(op){const step=op.steps.find(s=>s.state==='active');say(lt(op.title)+(step?'　·　'+lt(step.label):'')+(op.error?'　·　'+hint(lt(op.error)):''))}})
  try{
   const r=await a.cardSets.buy(set)
   if(r==='no-operator'){say(t('卡面套装由运营方商店出售，本站未配置运营方。','Card sets are sold by the operator\'s shop; this site has no operator set.'));return false}
   if(r==='none'){say(t('商店暂时没有这套卡面在售，稍后再试。','The shop has none of this set on sale right now; try later.'));return false}
   if(r==='no-wallet'){say(t('请先连接钱包','Connect a wallet first'));return false}
   await a.refresh()
   setsHeld(await a.cardSets.held())
   const op=a.state().op
   if(op?.error){say(hint(lt(op.error)));return false}
   a.dismiss()
   say(setsOwned().includes(set)?t('已买下并装备整套卡面。','Bought and equipped the full set.'):t('交易已发出，确认后即可装备。','Sent; equip it once it confirms.'))
   return true
  }finally{off()}
 }
 const owns=k=>typeof k==='string'&&k.startsWith('p:')
 return {coinText,buySet,fiberReady,readSets,load,ready,chip,startPanel,openRun,resumeRun,mirror,endPanel,record,open,draw,overlay,act,owns,owned,hex,
  get api(){return api},get failed(){return failed},get busy(){return !!S()?.op},get sheet(){return sheet},
  sheetOpen(name){sheet=name;load().catch(()=>{})},closeSheet(){sheet=''},drawSheet(){if(sheet==='wallet')walletSheet();else if(sheet==='fs')fsSheet()}}
})()
