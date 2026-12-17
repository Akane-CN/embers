// House terminology. The texts are the pack's (packs/<name>/client/content.json) and every number in them is its rules'
// (packs/<name>/rules/*.json): change one there, change it here (qa/pack-check.mjs compares them).
const folios=(()=>{
 // What the cards and the run say: the pack's (packs/<name>/client/content.json).
 const catalog=FOLIO.catalog
 // Covenants and rarities are the rules' (rules/v4.json).
 const covenant=RULES.v4.covenant
 const clan=i=>t(['游离','星轨','铸月','血棘','碑铭','镜誓','无名'][i],['Free','Astral','Forge','Thorn','Epitaph','Mirror','Nameless'][i])
 // The deployed rules (v0.3, what the run contract checks) have the Ledger cards and B1–B8 with their own numbers
 // (embers-core/src/defs.rs PAGES_V3). The table switches with `folios.rules`.
 const deployed=FOLIO.deployed
 let rules=4
 const pick=row=>row?term(lang==='ja'?tr(row[1]):row[+en]):''
 const name=i=>i>=64?label(i-64):pick(catalog[i]&&[catalog[i][0],catalog[i][1]])||'–'
 const desc=i=>i>=64?label(i-64):pick(rules===3&&deployed[i]?deployed[i]:catalog[i]&&[catalog[i][2],catalog[i][3]])||''
 const rare=RULES.v4.rare
 const kind=i=>i<6?t('本命','Core'):i<36?(rare.includes(i)?t('稀有','Rare'):t('契页','Page')):i<41?t('传说','Legend'):i<48?t('秘术','Arcana'):i<53?t('起卷','Deck'):i<56?t('封包','Pack'):t('夜幕','Night')
 const edition=i=>t(['素本','鎏金','虹箔','彩绘','留白'][i],['Plain','Gilt','Prism','Painted','Blank'][i])
 const ed=RULES.v4.numbers.editions,value=i=>['','+'+ed.gilt_chips+' '+t('光值','light'),'+'+ed.holo_mult+' '+t('倍率','mult'),'×'+ed.illuminated_times/100+' '+t('倍率','mult'),t('契页位 +1','+1 slot')][i]
 const seal=i=>t(['无印','余烬印','铜印','琉璃印','蜡印'][i],['Unsealed','Ember','Copper','Glass','Wax'][i])
 const effect=i=>['',t('计分时倍率 +4','+4 mult on score'),t('计分时光值 +30','+30 light on score'),t('计分时倍率 ×1.5，计分后 1/4 概率碎裂','×1.5 mult on score, 1 in 4 shatter risk'),t('场末留在手中，余火 +1','Hold at fight end for 1 fire')][i]
 const curses=FOLIO.curses
 const curse=(i,others=[])=>i===21&&others.length?(others.some(j=>j!==21)?curse(others.find(j=>j!==21)):t('目标 +15%','Target +15%')):pick(curses[i-6])||''
 return {catalog,deployed,covenant,clan,name,desc,kind,edition,value,seal,effect,curse,rare,get rules(){return rules},set rules(v){rules=v}}
})()
