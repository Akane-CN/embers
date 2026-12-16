#![cfg_attr(target_arch="wasm32",no_std)]
//! The art client's view of a run (client/, src/ledger.js). The input is an opening (rules, Rate, ledger, Ledger
//! cards, seed) followed by the tape-encoded actions; the engine replays them and the state comes back as JSON. Nothing
//! but the opening and the tape is kept, so every state and every preview goes through `Run` itself.
//!
//! Input: `[preview mask, rate | rules, deck, n, locked (8, LE), seed (32), loadout (n), actions…]`. Bit 7 of the rate
//! byte selects the deployed rules (v0.3, what the run contract checks); otherwise v4 with the expansion. A preview mask
//! of 0 returns the state, any other the outcome of playing those cards. `SEED`, a 32-byte block hash and a 36-byte out
//! point return the seed of an on-chain run instead (RULES §12).
extern crate alloc;
extern crate embers_core;
use alloc::{string::String, format,vec::Vec};
use core::fmt::Write;
use embers_core::{*,content::*,rng::run_seed,ruleset::{Ruleset,RULES_V3,RULES_V4}};

/// The seed of an on-chain run, from the block hash and the run cell's out point.
fn seed_of(input:&[u8])->Option<String>{
 if input.len()!=4+32+36 || &input[..4]!=b"SEED" {return None;}
 let seed=run_seed(input[4..36].try_into().ok()?,input[36..72].try_into().ok()?);
 let mut s=String::from(r#"{"seed":""#);
 for b in seed{write!(&mut s,"{:02x}",b).unwrap();}
 s.push_str(r#""}"#);
 Some(s)
}

fn project(input:&[u8])->Result<String,Error>{
 if input.len()<44 || input.len()>32768 {return Err(Error::BadParam);}
 let (mask,rate,deck,n)=(input[0],input[1]&0x7f,input[2],input[3] as usize);
 let rules:&'static Ruleset=if input[1]&0x80!=0 {&RULES_V3} else {&RULES_V4};
 if n>3 || input.len()<44+n {return Err(Error::BadLoadout);}
 let config=RunConfig{rate,deck,locked:u64::from_le_bytes(input[4..12].try_into().unwrap())};
 let mut r=Run::start(input[12..44].try_into().unwrap(),&input[44..44+n],true,rules,config)?;
 let mut tape=&input[44+n..];
 let mut stood=false;
 while !tape.is_empty(){
    let (action,size)=decode_action(tape).map_err(|_|Error::BadParam)?;
    r.take_events();
    if let Action::Stand=action {stood=true;}
    if let Action::LeaveAuction=action {stood=false;}
    r.apply(action)?;
    tape=&tape[size..];
 }
 let mut s=String::with_capacity(4096);
 macro_rules! emit { ($($t:tt)*)=> {write!(&mut s,$($t)*).unwrap()} }
 if mask!=0 {
    let (_,o)=r.preview_play(mask)?;
    emit!(r#"{{"type":{},"chips":{},"mult":{},"value":{},"scoring":{:?},"gain":{},"bank":{},"extra":{},"grow":{:?}}}"#,o.hand as u8,o.chips,o.mult,o.settlement,o.scoring,o.embers,o.banked,o.discards,o.grow);
    return Ok(s);
 }
 let status=match r.status {None=>0, Some(Status::Cleared)=>1,Some(Status::Extinguished)=>2,Some(Status::Conceded)=>3};
 emit!(r#"{{"ruleset":{},"phase":{},"status":{},"deck":{},"rate":{},"fight":{},"due":{},"paid":{},"hands":{},"discards":{},"cash":{},"debt":{},"limit":{},"draw":{},"polluted":{},"stood":{},"passed":{},"total":{},"best":{},"bestType":{},"#,if input[1]&0x80!=0 {3} else {4},r.phase as u8,status,deck,rate,r.fight,r.due,r.settled,r.hands_left,r.discards_left,r.embers,r.debt,r.debt_limit(),r.draw_len(),r.polluted.map(|i|i as i32).unwrap_or(-1),stood,r.fights_passed,r.total_settlement,r.best_play,r.best_hand);
 emit!(r#""stoke":{},"stokes":{},"rake":{},"rakes":{},"extra":{},"bank":{},"reroll":{},"cap":{},"rules":{},"pages":{:?},"arc":{:?},"rival":{:?},"hand":{:?},"levels":["#,r.stoke_cost(),r.pending_stokes,r.rake_cost(),r.rake_limit().saturating_sub(r.rakes_used()),!r.extra_hand_used(),r.banked_mult,r.reroll_cost(),r.page_capacity(),r.hand_rules(),r.pages,r.arcana,r.rival,r.hand);
 for (i,t) in HandType::ALL.iter().enumerate(){let l=r.level_of(*t);let (c,m)=rules.hand_base(*t,l);emit!("{}[{},{},{}]",if i==0{""}else{","},l,c,m);}
 emit!(r#"],"slots":["#);
 for i in 0..r.pages.len(){let a=r.slot_state(i);emit!("{}[{},{},{}]",if i==0{""}else{","},a.edition,a.counter,r.sell_value(i));}
 emit!(r#"],"cards":["#);
 for (i,c) in r.deck.iter().enumerate(){emit!("{}[{},{},{},{},{}]",if i==0{""}else{","},c.id,c.suit,c.rank,c.seal,c.chip_value());}
 emit!(r#"],"offers":["#);
 for (k,offer) in r.offers.iter().enumerate(){
    if k>0{s.push(',');}
    if let Some(o)=offer {
       let e=r.offer_editions[k];
       let id=match o {Offer::Page(i)=>*i,Offer::Arcana(i)=>41+*i};
       emit!("[{},{},{}]",id,e,rules.offer_price(*o)+rules.edition_price(e));
    }else{s.push_str("null");}
 }
 if let Some(p)=r.pack{emit!(",[{},0,{}]",53+p,rules.n.pack_price);}else{s.push_str(",null");}
 let pending=match r.pending{None=>0,Some(Pending::Choice{..})=>1,Some(Pending::LastStand)=>2,Some(Pending::Endless)=>3};
 emit!(r#"],"pending":{},"picks":{},"items":["#,pending,if let Some(Pending::Choice{picks,..})=r.pending{picks}else{0});
 if let Some(Pending::Choice{items,..})=r.pending{
    for (k,item) in items.iter().enumerate(){if k>0{s.push(',');}
      match item{
       Some(Item::Page(p,e))=>emit!("[{},{}]",p,e),
       Some(Item::Arcana(a))=>emit!("[{},0]",a+41),
       Some(Item::Card(suit,rank,seal))=>emit!("[{},{},{}]",64+suit*13+rank-2,0,seal),
       None=>s.push_str("null")
      }
    }
 }
 emit!(r#"],"curses":["#);
 for (k,c) in r.curses.iter().enumerate(){emit!(r#"{}"{:?}""#,if k==0{""}else{","},c);}
 emit!(r#"],"hash":""#);for b in r.state_hash(){emit!("{:02x}",b);}
 emit!(r#"","events":["#);
 let mut sep="";
 for e in r.take_events(){
    use Event::*;
    let a:Vec<u64>=match e {
       FightStarted{fight,..}=>alloc::vec![1,fight as u64],
       Drawn{cards}=>core::iter::once(2).chain(cards.into_iter().map(|i|i as u64)).collect(),
       Stoked{count,cost}=>alloc::vec![3,count as u64,cost as u64],
       CardScored{card,chips,mult}=>alloc::vec![4,card as u64,chips,mult],
       PageFired{slot,page,chips,mult}=>alloc::vec![5,slot as u64,page as u64,chips,mult],
       HandScored{hand,chips,mult,settlement,..}=>alloc::vec![6,hand as u64,chips,mult,settlement],
       GlassShattered{card}=>alloc::vec![7,card as u64],
       FightEnded{cleared,reward,..}=>alloc::vec![8,cleared as u64,reward as u64],
       CardSealed{card,seal}=>alloc::vec![9,card as u64,seal as u64],
       HandLeveled{hand,level}=>alloc::vec![10,hand as u64,level as u64],
       MultBanked{mult}=>alloc::vec![11,mult],
       DiscardGained{discards_left}=>alloc::vec![12,discards_left as u64],
       PageLost{slot,page}=>alloc::vec![13,slot as u64,page as u64],
       CounterChanged{slot,counter}=>alloc::vec![14,slot as u64,counter as u64],
       RivalTook{page}=>alloc::vec![15,page as u64],
       _=>continue
    };
    emit!("{}{:?}",sep,a);sep=",";
 }
 s.push_str("]}");
 Ok(s)
}
pub fn evaluate(data:&[u8])->String{
 if let Some(s)=seed_of(data){return s;}
 project(data).unwrap_or_else(|e|format!(r#"{{"error":"{:?}"}}"#,e))
}

#[cfg(target_arch="wasm32")]
mod web{
 use core::arch::wasm32::*;
 use core::alloc::{GlobalAlloc,Layout};
 // Single threaded arena. No pointer survives the next evaluate call.
 static mut START:usize=0;
 static mut NEXT:usize=0;
 static mut LEN:usize=0;
 static mut IN:[u8;32768]=[0;32768];
 struct Arena;
 unsafe impl GlobalAlloc for Arena{
  unsafe fn alloc(&self,layout:Layout)->*mut u8{
    let p=(NEXT+layout.align()-1)&!(layout.align()-1);
    let end=p.checked_add(layout.size()).unwrap();
    let size=memory_size::<0>()<<16;
    if end>size && memory_grow::<0>((end-size).div_ceil(65536))==usize::MAX {unreachable();}
    NEXT=end;p as *mut u8
  }
  unsafe fn dealloc(&self,_:*mut u8,_:Layout){}
 }
 #[global_allocator] static ARENA:Arena=Arena;
 #[panic_handler] fn panic(_:&core::panic::PanicInfo)->!{unreachable()}
 #[no_mangle] pub extern "C" fn input()->*mut u8{core::ptr::addr_of_mut!(IN).cast()}
 #[no_mangle] pub unsafe extern "C" fn size()->usize{LEN}
 #[no_mangle] pub unsafe extern "C" fn eval(len:usize)->*const u8{
   if START==0{START=memory_size::<0>()<<16;}
   NEXT=START;
   if len>32768{unreachable();}
   let out=super::evaluate(core::slice::from_raw_parts(input(),len));
   LEN=out.len();let ptr=out.as_ptr(); core::mem::forget(out);ptr
 }
}

#[cfg(test)]
mod tests {
 use super::evaluate;
 fn opening(rate:u8,seed:u8,loadout:&[u8])->Vec<u8>{
  let mut v=vec![0,rate,0,loadout.len() as u8];v.extend([0u8;8]);v.extend([seed;32]);v.extend(loadout);v
 }
 #[test]
 fn v4_and_v3_openings_replay(){
  let v4=evaluate(&opening(0,7,&[0,1,2]));
  assert!(v4.starts_with(r#"{"ruleset":4,"#),"{}",&v4[..60]);
  let v3=evaluate(&opening(0x80,7,&[0]));
  assert!(v3.starts_with(r#"{"ruleset":3,"#),"{}",&v3[..60]);
  assert!(!v3.contains("error"));
 }
 #[test]
 fn seed_matches_the_engine(){
  let mut i=b"SEED".to_vec();i.extend([1u8;32]);i.extend([2u8;36]);
  let s=evaluate(&i);
  let want=embers_core::rng::run_seed(&[1;32],&[2;36]);
  let hex:String=want.iter().map(|b|format!("{:02x}",b)).collect();
  assert_eq!(s,format!(r#"{{"seed":"{}"}}"#,hex));
 }
 #[test]
 fn bad_input_is_an_error(){
  assert_eq!(evaluate(&[0;10]),r#"{"error":"BadParam"}"#);
 }
}
