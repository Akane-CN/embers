// House terminology. Numeric identifiers always come from RULES_V4, and every number in a text is the repository's
// (engine/crates/embers-core/src/defs.rs): change one there, change it here.
const folios=(()=>{
 const catalog=[
 ['星图残页','Star Shard','顺子、同花、同花顺倍率 +3，其余牌型 +1。','Straights, flushes and straight flushes gain +3 mult. Other hands gain +1.'],
 ['新月机芯','Lunar Gear','计分的新月牌光值 +16，有印记再 +8。','Scoring Luna cards gain 16 light, plus 8 more if sealed.'],
 ['长明烛','Vigil Flame','添火费用 −1，每次添火额外 +5 倍率。','Stoking costs 1 less and adds 5 extra mult.'],
 ['亡者名录','The Departed','本场每弃掉 3 张牌，倍率 +1。','+1 mult per 3 cards discarded this fight.'],
 ['双生镜契','Twin Mirrors','首张计分牌再次计分。每有两张其他镜契，再多覆盖一张。','Retrigger the first scoring card, and one more per two other Mirror pages.'],
 ['无名之页','The Nameless','倍率 ×1.5，有烬痕时 ×1.8。每场开始扣 2 余火。','×1.5 mult, or ×1.8 with Cinder Marks. Pay 2 fire at the start of each fight.'],
 ['灰烬抄本','Ash Manuscript','每持有一种不同的契约，倍率 +2。','+2 mult per distinct covenant.'],
 ['午夜时刻表','Last Train','打出两对或葫芦，光值 +30，弃牌次数 +1。','Two pair or full house gives +30 light and one discard.'],
 ['铜钥遗契','Brass Key','每剩一次弃牌，倍率 +3。','+3 mult for each remaining discard.'],
 ['雾城星图','Mist Atlas','每张计分的日轮牌，倍率 +3。','+3 mult per scoring Sol card.'],
 ['绯红烛泪','Red Tears','每张计分的荆棘牌，余火 +1。每手最多 +2。','Scoring Spina cards earn 1 fire each, up to 2 per play.'],
 ['发条之眼','Clockwork Eye','Q、K 计分时，光值 +10，倍率 +2。','Scoring queens and kings add 10 light and 2 mult each.'],
 ['墓园晚钟','Last Bell','一次打出 5 张时倍率 ×1.3。','×1.3 mult when playing 5 cards.'],
 ['月下密约','Midnight Pact','每持有 4 余火，倍率 +1。','+1 mult per 4 fire held.'],
 ['天球仪','Armillary','以顺子、同花或同花顺达标，该牌型升一级。','Clear with a straight, flush or straight flush to level that hand up.'],
 ['星轨注疏','Star Notes','光值增加当前牌型等级 ×15。','+15 light per level of your played hand.'],
 ['铸月风箱','Bellows','倍率 +1。每手首张参与计分且无印的新月牌，获得铜印。','+1 mult. Stamp the first unsealed scoring Luna each play with copper.'],
 ['铆钉手札','Rivet Book','倍率 +2，整副牌每有 4 张带印记的牌再 +1。','+2 mult and 1 more per 4 sealed cards in the deck.'],
 ['引火泵','Fire Pump','添火费用 −1，额外 +5 倍率。超出目标每 25% 得 2 余火，每场最多 8。','Stoke costs 1 less, gives 5 extra mult. Earn 2 fire per 25% over target, up to 8.'],
 ['青石碑铭','Epitaph','每弃一张圣骸牌，下一手倍率 +3。','Discarding an Ossa card banks +3 mult for the next hand.'],
 ['守墓人','Gravekeeper','增弃费用 −2，上限 +1。光值 +3，本场每弃一张再 +1。','An extra discard costs 2 less. Raise its limit by one. +3 light, and 1 more per card discarded this fight.'],
 ['回声镜','Echo Glass','复制右邻契页的能力，不能连续复制回声镜。保留本页品相。','Copy the ability to the right, except another Echo. Keep this edition.'],
 ['空白契书','Blank Deed','烬痕上限 +5。每层烬痕使倍率 +1。','Mark limit +5. Gain +1 mult per Cinder Mark.'],
 ['缺角星盘','Broken Sky','顺子和同花只需 4 张，也适用于同花顺。','Straights and flushes require just four cards, including straight flushes.'],
 ['双生手札','Twin Journals','同花判定时，荆棘牌视为日轮牌，其他契页仍按原花色。计分的日轮与荆棘牌倍率 +1，每手最多 2 张。','In flushes, Spina cards count as Sol. Other pages still read the printed suit. Scoring Sol and Spina cards gain +1 mult, up to 2 per play.'],
 ['金珠算盘','Abacus','打出的每一张牌都参与计分，包括副牌。每张计分牌倍率 +1，每手最多 2 张。','Every card played scores, even kickers. Scoring cards gain +1 mult, up to 2 per play.'],
 ['飞页','Loose Leaf','顺子可以跳过一个点数，仅限一次。','A straight may skip one rank, once.'],
 ['复利之树','Money Tree','每打出一次两对，此页永久累积 +1 倍率，持续到本局结束。','Each two pair adds 1 mult to this page for the rest of this run.'],
 ['残烛','Last Wick','初持有 9 段烛芯，每段 +1 倍率。每场开始烧掉一段，耗尽消失。','9 wick segments, +1 mult each. Burns one as each fight begins. Lost at zero.'],
 ['守夜名册','Night Watch','每次持有此页并击败守窗人，乘数增加 0.3，初始 ×1。','Starts at ×1 mult. Add 0.3 for each Warden cleared while held.'],
 ['将熄之火','Fading Flame','倍率 ×2。每场结束有 1/6 的概率熄灭。','×2 mult. A 1 in 6 chance to go out after each fight.'],
 ['流金怀表','Gilded Watch','持有期间每过一场，此页售价增加 2 余火。每持有 3 场，倍率 +2。','Resale value rises by 2 fire after each fight. +2 mult for every 3 fights held.'],
 ['献祭之庭','Offering','开场摧毁右邻可出售的契页，将其售价的三倍永久累积为倍率。','At fight start consume the sellable page on the right. Bank three times its sale value as mult for the rest of the run.'],
 ['匣中之冠','Hidden Crown','每留一张 Q 或 K 在手中，倍率 ×1.3。','Each queen or king held in hand gives ×1.3 mult.'],
 ['终夜来函','Final Notice','本场最后一次出牌，倍率 ×3。','×3 mult on your last hand of the fight.'],
 ['戴面具的经纪人','The Broker','持有期间每刷新一次拍卖行，此页累积 +1.5 倍率，向下取整。','Gain 1.5 mult for each auction reroll while held, rounded down.'],
 ['无尽书阶','Infinite Tome','契页位 +1，每场出牌次数 +1。','One extra page slot and one extra hand each fight.'],
 ['永夜日蚀','Eclipse','每场首次出牌，所有计分牌额外计分一次。','Retrigger all scoring cards on the first play of each fight.'],
 ['焚书风暴','Book Pyre','本局每弃过 6 张牌，每张计分牌光值 +1。','Scoring cards gain 1 light per 6 cards discarded this run.'],
 ['天平执掌者','Keeper of Scales','烬痕上限 +5。每层烬痕使本页乘数增加 0.2，初始 ×1。','Mark limit +5. Starts at ×1 mult. Add 0.2 per Cinder Mark.'],
 ['群星共轨','Convergence','所有牌型以高一级的数值计分。每场开始扣 1 余火。','All hand types count one level higher. Pay 1 fire at the start of each fight.'],
 ['北辰','Polaris','指定一种牌型，升一级。','Raise a chosen hand by one level.'],
 ['换季','Turning Seasons','选 1 至 2 张手牌，改为指定花色。','Change the suit of 1 or 2 selected cards.'],
 ['焚页','Burn a Page','将 1 至 2 张选中的手牌移出牌组，当下不补牌。','Remove 1 or 2 selected cards from the deck. No immediate draw.'],
 ['蝶影','Butterfly Echo','选一张牌，连同印记复制进牌组。','Copy a selected card and its seal into your deck.'],
 ['烙印','Imprint','选一张手牌，随机赋予一种印记，覆盖原印。','Replace the seal on a selected card with a random one.'],
 ['断契','Release','消去最多 3 层烬痕。','Clear up to 3 Cinder Marks.'],
 ['灵魂碎晶','Soul Shard','只在拍卖行使用。从尚未现身的传说页中选一张，须留有空位。','At auction, choose one unseen legendary page. Keep a slot free.'],
 ['初火之书','First Flame','四种花色各 13 张，共 52 张。','The classic deck of 52. Four suits, 13 cards each.'],
 ['日月双卷','Sun & Moon','只保留日轮和新月，每张两份，共 52 张。','Two copies each of Sol and Luna, 52 cards.'],
 ['铜铸纪事','Copper Codex','移除所有 2、3、4，剩余 40 张全部带铜印。','No 2s, 3s or 4s. All 40 cards carry copper seals.'],
 ['烬痕之书','Book of Cinders','初始携带 5 层烬痕和 22 余火，上限 +10。第二场起蔓延。','Start with 5 Cinder Marks and 22 fire. Limit +10. Marks spread from fight two.'],
 ['观星手札','Astrolabe','顺子、同花、同花顺从 2 级开始。高牌和对子无法升级。','Straights, flushes and straight flushes start at level 2. High card and pair cannot level up.'],
 ['契页封包','Page Pack','揭开 3 张契页，选择 1 张。需要契页空位。','Choose one of three pages. Requires a free page slot.'],
 ['秘术封包','Arcana Pack','揭开 3 张秘术，选择 1 张。需要秘术空位。','Choose one of three arcana. Requires a free arcana slot.'],
 ['印记封包','Seal Pack','从 4 张带印记的牌中挑选最多 2 张加入牌组。','Add up to two of four sealed cards to your deck.'],
 ['引路人','The Guide','达成目标，剩余出牌次数转为余火。','Reach the target to earn fire for unused hands.'],
 ['司库女爵','The Treasurer','下一场将直面本夜的守窗人。','A Warden awaits in the next fight.'],
 ['守门人','The Gatekeeper','圣骸牌的基础光值归零，印记和契页依然生效。','Ossa cards grant no base light. Seals and pages still work.'],
 ['失声修士','The Mute Monk','出牌后额外丢失剩余手牌中最后摸入的一张。','After each play, lose the last dealt card still held.'],
 ['无眼圣女','The Eyeless Saint','必须出 5 张，手牌不足则全出。添火费用 +1。','Play five cards, or all if fewer remain. Stoking costs 1 more.'],
 ['鸦面藏家','Raven Collector','离场时拿走余下最贵的契页，同价取左。守窗人将获得相应诅咒。','Takes the most expensive remaining page, leftmost on ties. It curses the next Warden fight.'],
 ['烬金拍卖行','Ash Auction','契页从左至右生效。可出售、换位，或用余火消去烬痕。','Pages resolve left to right. Reorder, sell or spend fire to clear marks.'],
 ['永夜沙漏','Endless Night','第九场后，可以结算，也可以继续挑战。','After nine fights, cash out or enter the endless nights.']
 ]
 const covenant=[1,2,3,4,5,6,0,0,6,1,3,5,0,3,1,1,2,2,3,4,4,5,6,1,5,2,0,6,3,4,3,6,4,5,6,0,0,0,0,0,0]
 const clan=i=>t(['游离','星轨','铸月','血棘','碑铭','镜誓','无名'][i],['Free','Astral','Forge','Thorn','Epitaph','Mirror','Nameless'][i])
 // The deployed rules (v0.3, what the run contract checks) have the Ledger cards and B1–B8 with their own numbers
 // (embers-core/src/defs.rs PAGES_V3). The table switches with `folios.rules`.
 const deployed=[
 ['顺子、同花、同花顺倍率 +12，其余牌型 +1。','Straights, flushes and straight flushes gain +12 mult. Other hands gain +1.'],
 ['计分的新月牌光值 +16。','Scoring Luna cards gain 16 light.'],
 ['倍率 +1，本局每添火 3 次再 +1。','+1 mult, and 1 more per 3 stokes this run.'],
 ['本场每弃掉 1 张牌，光值 +2。','+2 light per card discarded this fight.'],
 ['首张计分牌再次计分。','Retrigger the first scoring card.'],
 ['倍率 ×2。每场开始扣 2 余火。','×2 mult. Pay 2 fire at the start of each fight.'],
 ['倍率 +3。','+3 mult.'],
 ['打出两对或葫芦，光值 +30。','Two pair or full house gives +30 light.'],
 ['每剩一次弃牌，倍率 +2。','+2 mult for each remaining discard.'],
 ['每张计分的日轮牌，倍率 +3。','+3 mult per scoring Sol card.'],
 ['每张计分的荆棘牌，倍率 ×1.15。','×1.15 mult per scoring Spina card.'],
 ['Q、K 计分时，光值 +15，倍率 +2。','Scoring queens and kings add 15 light and 2 mult each.'],
 ['一次打出 5 张时倍率 ×1.3。','×1.3 mult when playing 5 cards.'],
 ['每持有 8 余火，倍率 +1。','+1 mult per 8 fire held.']]
 let rules=4
 const pick=row=>row?(lang==='ja'?tr(row[1]):row[+en]):''
 const name=i=>i>=64?label(i-64):pick(catalog[i]&&[catalog[i][0],catalog[i][1]])||'–'
 const desc=i=>i>=64?label(i-64):pick(rules===3&&deployed[i]?deployed[i]:catalog[i]&&[catalog[i][2],catalog[i][3]])||''
 const rare=[11,12,13,14,17,18,19,21,22,23,24,25,29,30,32,33]
 const kind=i=>i<6?t('本命','Core'):i<36?(rare.includes(i)?t('稀有','Rare'):t('契页','Page')):i<41?t('传说','Legend'):i<48?t('秘术','Arcana'):i<53?t('起卷','Deck'):i<56?t('封包','Pack'):t('夜幕','Night')
 const edition=i=>t(['素本','鎏金','虹箔','彩绘','留白'][i],['Plain','Gilt','Prism','Painted','Blank'][i])
 const value=i=>['','+5 '+t('光值','light'),'+1 '+t('倍率','mult'),'×1.1 '+t('倍率','mult'),t('契页位 +1','+1 slot')][i]
 const seal=i=>t(['无印','余烬印','铜印','琉璃印','蜡印'][i],['Unsealed','Ember','Copper','Glass','Wax'][i])
 const effect=i=>['',t('计分时倍率 +4','+4 mult on score'),t('计分时光值 +30','+30 light on score'),t('计分时倍率 ×1.5，计分后 1/4 概率碎裂','×1.5 mult on score, 1 in 4 shatter risk'),t('场末留在手中，余火 +1','Hold at fight end for 1 fire')][i]
 const curses=[
 ['目标 +10%','Target +10%'],['两对、葫芦减半','Two pair / full house halved'],['弃牌 −1','−1 discard'],['日轮失光','Sol muted'],['荆棘失光','Spina muted'],['Q、K 失光','Q and K muted'],['打出五张减半','Five played halved'],['开场 −3 余火','Pay 3 fire'],['顺子、同花及同花顺减半','Straights & flushes halved'],['目标 +10%','Target +10%'],['新月失光','Luna muted'],['带印牌失光','Sealed cards muted'],['添火 +1','Stoke +1'],['圣骸失光','Ossa muted'],['增弃 +2','Extra discard +2'],['重复首项或目标 +15%','Echo first or target +15%'],['开场 −2 余火','Pay 2 fire'],['顺子、同花减半','Straight / flush halved'],['日轮、荆棘失光','Sol & Spina muted'],['目标 +15%','Target +15%'],['顺子减半','Straight halved'],['两对减半','Two pair halved'],['开场 −2 余火','Pay 2 fire'],['目标 +15%','Target +15%'],['目标 +20%','Target +20%'],['开场 −4 余火','Pay 4 fire'],['目标 +15%','Target +15%'],['K 失光','Kings muted'],['出牌 −1','−1 hand'],['目标 +10%','Target +10%']]
 const curse=(i,others=[])=>i===21&&others.length?(others.some(j=>j!==21)?curse(others.find(j=>j!==21)):t('目标 +15%','Target +15%')):pick(curses[i-6])||''
 return {catalog,deployed,covenant,clan,name,desc,kind,edition,value,seal,effect,curse,rare,get rules(){return rules},set rules(v){rules=v}}
})()
