//! Bots that play runs. A bot sees what a player sees (the run's public state; never the draw order) and
//! returns one action at a time. Bots are deterministic given the run and their own random stream, so a
//! simulation can be repeated exactly.

use embers_core::content::*;
use embers_core::{Action, Phase, Run};

/// A small deterministic random stream for bots (SplitMix64), apart from the engine's own streams.
#[derive(Clone, Debug)]
pub struct BotRng(u64);

impl BotRng {
    pub fn new(seed: u64) -> Self {
        Self(seed ^ 0x9e37_79b9_7f4a_7c15)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
    /// An integer in [0, n).
    pub fn below(&mut self, n: u64) -> u64 {
        if n == 0 {
            0
        } else {
            self.next_u64() % n
        }
    }
}

/// A player: given the run, the next action.
pub trait Bot: Sync {
    fn name(&self) -> &str;
    fn decide(&self, run: &Run, rng: &mut BotRng) -> Action;
}

/// Settlement the play `mask` would score now, by trying it on a clone.
pub fn preview(run: &Run, mask: u8) -> Option<u64> {
    run.preview_play(mask).ok().map(|(_, out)| out.settlement)
}

/// The play (a mask of hand positions, at most five cards) that scores the most now, and its score.
pub fn best_play(run: &Run) -> (u8, u64) {
    let n = run.hand.len();
    let mut best = (0u8, 0u64);
    for m in 1u16..(1 << n) {
        if m.count_ones() > 5 {
            continue;
        }
        if let Some(s) = preview(run, m as u8) {
            if s > best.1 || best.0 == 0 {
                best = (m as u8, s);
            }
        }
    }
    best
}

/// The simulator's original bots (RULES §15): greedy plays, optional Stoke, optional page buying.
#[derive(Clone, Copy, Debug)]
pub struct Basic {
    pub name: &'static str,
    pub stoke: bool,
    pub shop: bool,
}

pub const GREEDY: Basic = Basic { name: "greedy", stoke: false, shop: false };
pub const GREEDY_STOKE: Basic = Basic { name: "greedy+stoke", stoke: true, shop: false };
/// The "competent bot" of RULES §15.
pub const COMPETENT: Basic = Basic { name: "greedy+stoke+shop", stoke: true, shop: true };

impl Bot for Basic {
    fn name(&self) -> &str {
        self.name
    }

    fn decide(&self, run: &Run, _rng: &mut BotRng) -> Action {
        // Expansion: take the first item it can use, always stand, always go on.
        if let Some(p) = run.pending {
            return match p {
                embers_core::Pending::Choice { items, .. } => {
                    let usable = |it: &Option<embers_core::Item>| match it {
                        Some(embers_core::Item::Page(..)) => run.pages.len() < run.page_capacity(),
                        Some(embers_core::Item::Arcana(_)) => run.arcana.len() < MAX_ARCANA,
                        Some(embers_core::Item::Card(..)) => true,
                        None => false,
                    };
                    match items.iter().position(usable) {
                        Some(i) => Action::Pick(i as u8),
                        None => Action::Pass,
                    }
                }
                embers_core::Pending::LastStand => Action::Stand,
                embers_core::Pending::Endless => Action::GoOn,
            };
        }
        match run.phase {
            Phase::Fight => {
                let (mask, score) = best_play(run);
                let need = run.due.saturating_sub(run.settled);
                let per_hand = need / run.hands_left.max(1) as u64;
                if score < per_hand && run.discards_left > 0 && run.hand.len() > 5 {
                    // Discard up to five cards not in the best play.
                    let mut d = 0u8;
                    for i in 0..run.hand.len() {
                        if mask & (1 << i) == 0 && d.count_ones() < 5 {
                            d |= 1 << i;
                        }
                    }
                    if d != 0 {
                        return Action::Discard(d);
                    }
                }
                if self.stoke && score < per_hand && run.pending_stokes < 3 && run.embers >= 8 {
                    return Action::Stoke;
                }
                Action::Play(mask)
            }
            Phase::Auction => {
                if self.shop {
                    for i in 0..4u8 {
                        if let Some(offer) = run.offers[i as usize] {
                            let fits = match offer {
                                Offer::Page(_) => run.pages.len() < run.page_capacity(),
                                Offer::Arcana(_) => false,
                            };
                            if fits && run.embers >= run.rules().offer_price(offer) + 8 {
                                return Action::Buy(i);
                            }
                        }
                    }
                }
                Action::LeaveAuction
            }
            Phase::Ended => Action::Concede,
        }
    }
}

/// The bots an audit config can name.
pub fn bot_by_name(name: &str) -> Option<Box<dyn Bot>> {
    match name {
        "greedy" => Some(Box::new(GREEDY)),
        "greedy+stoke" => Some(Box::new(GREEDY_STOKE)),
        "competent" | "greedy+stoke+shop" => Some(Box::new(COMPETENT)),
        "builder" => Some(Box::new(crate::builder::BUILDER)),
        _ => None,
    }
}
