const R=c=>2+c%13, U=c=>Math.floor(c/13), V=c=>R(c)==14?11:Math.min(R(c),10), rank=c=>['J','Q','K','A'][R(c)-11]||String(R(c))
// The tutorial's and challenge's numbers are the pack's deployed rules (rules/v3.json, numbers.json).
const N3=RULES.v3.numbers,handNames=['HighCard','Pair','TwoPair','Three','Straight','Flush','FullHouse','Four','StraightFlush']
const suit=['sol','luna','spina','ossa'],types=handNames.map(h=>N3.hand_table[h].slice(0,2)),goals=N3.dues.slice(0,3),testHand=[2,16,30,44,6,20,46,37],costs=Array.from({length:N3.stoke.per_play},(_,i)=>N3.stoke.cost+i)
function fresh(mode,gear=[],seed=109){
 let s={mode,gear:[...gear],seed,room:0,e:mode=='tutorial'?3:N3.start_embers,total:0,prayer:0,vow:false,pages:0,ashes:[],log:[],outcomes:[],phase:'board'}
 roomStart(s);return s
}
function roomStart(s){
 let x=s.seed+s.room*907,deck=Array.from({length:52},(_,i)=>i).filter(c=>!s.ashes.includes(c))
 for(let i=deck.length-1;i>0;i--){
 x=(Math.imul(1664525,x)+1013904223)>>>0
 let j=Math.floor((x/4294967296)*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]]
 }
 let tut=s.mode=='tutorial'
 if(tut)deck=[...testHand,...deck.filter(c=>!testHand.includes(c))]
 Object.assign(s,{hand:[],deck,dark:[],pick:[],pts:0,hands:tut?2:4,dis:tut?0:3,extra:0,stoke:0,burn:0,lamp:0,phase:'board',advice:null,last:null})
 refill(s,true)
}
function refill(s,initial=false){
 let n=s.hand.length
 while(s.hand.length<8&&s.deck.length)s.hand.push(s.deck.shift())
 if(s.hand.length>n&&(s.vow||(!initial&&s.room===2)))s.dark.push(s.hand.at(-1))
}
function score(s,cards,real=false){
 if(!cards.length)return null
 if(!real&&cards.some(c=>s.dark.includes(c)))return {hidden:true}
 let ranks=cards.map(R).sort((a,b)=>a-b),counts=ranks.map(r=>ranks.filter(v=>v==r).length),max=Math.max(...counts)
 let straight=new Set(ranks).size==5&&(ranks[4]-ranks[0]==4||ranks.join()==='2,3,4,5,14'),flush=cards.length==5&&cards.every(c=>U(c)==U(cards[0]))
 let full=max==3&&counts.includes(2)
 let t=straight&&flush?8:max==4?7:full?6:flush?5:straight?4:max==3?3:counts.filter(c=>c==2).length==4?2:max==2?1:0
 let use=cards.filter(c=>t==0?R(c)==ranks.at(-1):[1,2,3,7].includes(t)?counts[ranks.indexOf(R(c))]==max:true)
 let base=types[t][0]+use.reduce((a,c)=>a+V(c),0),m=100*(types[t][1]+s.burn*N3.stoke.mult),lamp=s.lamp,fx=[]
 for(let id of s.gear){
 if(id===0){if(use.filter(c=>U(c)==0).length>=2)lamp=Math.min(3,lamp+1);if(lamp){m+=lamp*100;fx.push([0,'+'+lamp+'×'])}}
 if(id===1){base+=V(use[0]);fx.push([1,'+'+V(use[0])])}
 if(id===2&&s.burn&&s.e<=3){m=Math.floor(m*1.5);fx.push([2,'×1.5'])}
 }
 if(cards.length==5&&s.prayer){m+=s.prayer*200;fx.push([3,'+'+s.prayer*2+'×'])}
 let factor=t==5&&s.vow?2:1
 if(factor==2)fx.push([5,'×2'])
 return {t,use,base,m:m/100,pts:Math.floor(base*m/100)*factor,lamp,fx,factor}
}
function possible(s){
 let best=null,known=s.hand.filter(c=>!s.dark.includes(c))
 for(let mask=1;mask<1<<known.length;mask++){
 let cs=known.filter((_,i)=>mask>>i&1);if(cs.length>5)continue
 let v=score(s,cs)
 if(!best||best.pts<v.pts)best={cards:cs,pts:v.pts,t:v.t}
 }
 return best
}
function log(s,act,meta={}){s.log.push({room:s.room,act,e:s.e,...meta})}
function spend(s,a){
 let cost=a=='burn'?costs[s.burn]:a=='extra'?N3.extra_hand.cost:N3.rake.cost
 if(s.e<cost||cost==null||a=='extra'&&s.extra||a=='stoke'&&s.stoke>=N3.rake.per_fight||s.hands<1||s.mode=='tutorial'&&a!='burn')return false
 s.e-=cost;s[a]++;if(a=='extra')s.hands++;if(a=='stoke')s.dis++
 log(s,a,{cost});return true
}
function commit(s,a){
 let cs=s.pick.slice()
 if(!cs.length||cs.length>5||a=='discard'&&!s.dis||a=='page'&&(!s.pages||cs.length>2||cs.some(c=>s.dark.includes(c))))return
 let v=score(s,cs,true)
 if(a=='play'){
 s.advice=possible(s);s.hands--;s.lamp=v.lamp;s.burn=0;s.pts+=v.pts;s.total+=v.pts;s.last=v
 }else if(a=='discard')s.dis--
 else{s.pages--;s.ashes.push(...cs)}
 log(s,a,{cards:cs,...(a=='play'?{score:v}:{})})
 s.hand=s.hand.filter(c=>!cs.includes(c));s.dark=s.dark.filter(c=>!cs.includes(c));s.pick=[]
 if(s.pts>=goals[s.room]){
 s.e+=s.room==2?N3.clear_reward.warden:s.room==1?N3.clear_reward.major:N3.clear_reward.minor;s.outcomes.push(s.pts);s.phase=s.mode=='tutorial'||s.room==2?'won':'altar'
 log(s,'clear',{pts:s.pts})
 }else{
 if(a!='page')refill(s)
 if(!s.hands||!s.hand.length)s.phase='lost'
 }
}
function altar(s,j){
 if(s.phase!='altar'||j==5&&s.vow||j==4&&s.pages>=2||j==3&&s.gear.length+s.prayer>=5)return false
 if(j==3)s.prayer++;if(j==4)s.pages++;if(j==5)s.vow=true
 log(s,'altar',{j});s.room++;roomStart(s);return true
}
