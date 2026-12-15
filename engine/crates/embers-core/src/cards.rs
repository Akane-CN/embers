//! Cards and hand evaluation (RULES §3, §5).

use alloc::vec::Vec;

pub const STAR: u8 = 0;
pub const COG: u8 = 1;
pub const CANDLE: u8 = 2;
pub const STONE: u8 = 3;

pub const PAGE_RANK: u8 = 11;
pub const BISHOP: u8 = 12;
pub const KING: u8 = 13;
pub const ORIGIN: u8 = 14;

/// Seals (RULES §10.3); 0 means none.
pub const SEAL_NONE: u8 = 0;
pub const SEAL_EMBER: u8 = 1;
pub const SEAL_BRASS: u8 = 2;
pub const SEAL_GLASS: u8 = 3;
pub const SEAL_WAX: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Card {
    pub id: u16,
    pub suit: u8,
    pub rank: u8,
    pub seal: u8,
}

impl Card {
    /// Chips a card adds when scored: 2–10 face value, court cards 10, Origin 11.
    pub fn chip_value(&self) -> u64 {
        match self.rank {
            2..=10 => self.rank as u64,
            11..=13 => 10,
            _ => 11,
        }
    }
}

/// The starting deck, ids 0–51 in suit-then-rank order.
pub fn standard_deck() -> Vec<Card> {
    let mut deck = Vec::with_capacity(52);
    for suit in 0..4u8 {
        for rank in 2..=14u8 {
            deck.push(Card { id: deck.len() as u16, suit, rank, seal: SEAL_NONE });
        }
    }
    deck
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum HandType {
    HighCard = 0,
    Pair = 1,
    TwoPair = 2,
    Three = 3,
    Straight = 4,
    Flush = 5,
    FullHouse = 6,
    Four = 7,
    StraightFlush = 8,
}

impl HandType {
    pub const ALL: [HandType; 9] = [
        HandType::HighCard,
        HandType::Pair,
        HandType::TwoPair,
        HandType::Three,
        HandType::Straight,
        HandType::Flush,
        HandType::FullHouse,
        HandType::Four,
        HandType::StraightFlush,
    ];

    pub fn from_u8(v: u8) -> Option<Self> {
        Self::ALL.get(v as usize).copied()
    }

    pub fn is_straight(self) -> bool {
        matches!(self, HandType::Straight | HandType::StraightFlush)
    }
}

/// Hand rules (rules v4), as bits: what pages in the slots change about hand evaluation.
/// Flushes and Straights need only 4 cards.
pub const RULE_FOUR_CARDS: u8 = 1;
/// Candle counts as Star.
pub const RULE_SUIT_PAIRS: u8 = 2;
/// Every played card scores.
pub const RULE_ALL_SCORE: u8 = 4;
/// A Straight may skip one rank, once (one step of 2 among steps of 1).
pub const RULE_GAPS: u8 = 8;
/// Rules v4 itself: five cards of one rank count as Four of a kind (v0.3 counts them as High card).
pub const RULE_V4: u8 = 0x80;

/// The suit a card counts as under `rules`.
pub fn suit_under(suit: u8, rules: u8) -> u8 {
    if rules & RULE_SUIT_PAIRS != 0 && suit == CANDLE {
        STAR
    } else {
        suit
    }
}

/// Evaluates 1–5 played cards under hand rules (`RULE_*`). With no rules it is `evaluate` (v0.3).
pub fn evaluate_with(cards: &[Card], rules: u8) -> (HandType, Vec<usize>) {
    if rules == 0 {
        return evaluate(cards);
    }
    let (t, mask) = evaluate_mask(cards, rules);
    (t, (0..cards.len()).filter(|i| mask & (1 << i) != 0).collect())
}

/// The same, with the scoring cards as a bitmask of positions; allocates nothing.
pub fn evaluate_mask(cards: &[Card], rules: u8) -> (HandType, u8) {
    let n = cards.len().min(8);
    let need = if rules & RULE_FOUR_CARDS != 0 { 4 } else { 5 };
    let all = ((1u16 << n) - 1) as u8;
    // Positions by rank, and by suit as the rules count suits.
    let mut by_rank = [0u8; 15];
    let mut by_suit = [0u8; 4];
    for (i, c) in cards.iter().enumerate().take(n) {
        by_rank[c.rank as usize] |= 1 << i;
        by_suit[suit_under(c.suit, rules) as usize & 3] |= 1 << i;
    }
    let scoring = |m: u8| if rules & RULE_ALL_SCORE != 0 { all } else { m };
    // The commonest suit with enough cards (the lowest suit of equals).
    let mut flush = 0u8;
    for m in by_suit {
        if m.count_ones() as usize >= need && m.count_ones() > flush.count_ones() {
            flush = m;
        }
    }
    let gaps = rules & RULE_GAPS != 0;
    // The two largest groups of equal rank (larger first, then higher rank first).
    let (mut g1, mut g2) = ((0u32, 0u8), (0u32, 0u8));
    for r in (2..=14u8).rev() {
        let c = by_rank[r as usize].count_ones();
        if c > g1.0 {
            g2 = g1;
            g1 = (c, r);
        } else if c > g2.0 {
            g2 = (c, r);
        }
    }
    let group = |r: u8| by_rank[r as usize];
    if flush != 0 {
        let sf = straight_mask(cards, flush, need, gaps);
        if sf != 0 {
            return (HandType::StraightFlush, scoring(sf));
        }
    }
    if g1.0 >= 4 {
        return (HandType::Four, scoring(group(g1.1)));
    }
    if g1.0 == 3 && g2.0 >= 2 {
        return (HandType::FullHouse, scoring(all));
    }
    if flush != 0 {
        return (HandType::Flush, scoring(flush));
    }
    let st = straight_mask(cards, all, need, gaps);
    if st != 0 {
        return (HandType::Straight, scoring(st));
    }
    if g1.0 == 3 {
        return (HandType::Three, scoring(group(g1.1)));
    }
    if g1.0 == 2 && g2.0 == 2 {
        return (HandType::TwoPair, scoring(group(g1.1) | group(g2.1)));
    }
    if g1.0 == 2 {
        return (HandType::Pair, scoring(group(g1.1)));
    }
    // High card: the highest rank, earliest position.
    let m = group(g1.1);
    (HandType::HighCard, scoring(m & m.wrapping_neg()))
}

/// The positions (one per rank, the earliest) of the longest run of at least `need` distinct ranks among the cards
/// in `among` (a bitmask), each rank 1 above the last (with `gaps`, one step may be 2); the Origin counts low as
/// well as high. 0 if there is none.
fn straight_mask(cards: &[Card], among: u8, need: usize, gaps: bool) -> u8 {
    let mut first = [0u8; 15];
    for (i, c) in cards.iter().enumerate().take(8) {
        if among & (1 << i) != 0 && first[c.rank as usize] == 0 {
            first[c.rank as usize] = 1 << i;
        }
    }
    first[1] = first[14];
    let (mut best, mut best_len) = (0u8, 0usize);
    for start in 1..=14usize {
        if first[start] == 0 {
            continue;
        }
        let (mut run, mut len, mut r, mut skip) = (first[start], 1usize, start, gaps as usize);
        loop {
            let next = (r + 1..=(r + 1 + skip).min(14)).find(|x| first[*x] != 0);
            match next {
                // The Origin may not be used twice (low and high).
                Some(x) if !(x == 14 && start == 1) => {
                    skip -= x - r - 1;
                    run |= first[x];
                    len += 1;
                    r = x;
                }
                _ => break,
            }
        }
        if len >= need && len > best_len {
            best = run;
            best_len = len;
        }
    }
    best
}

/// Evaluates 1–5 played cards (in hand order). Returns the hand type and the
/// positions, within `cards`, of the scoring cards, ascending.
pub fn evaluate(cards: &[Card]) -> (HandType, Vec<usize>) {
    let n = cards.len();
    let mut by_rank: [Vec<usize>; 15] = Default::default();
    for (i, c) in cards.iter().enumerate() {
        by_rank[c.rank as usize].push(i);
    }
    let all: Vec<usize> = (0..n).collect();

    let flush = n == 5 && cards.iter().all(|c| c.suit == cards[0].suit);
    let straight = n == 5 && {
        let mut ranks: Vec<u8> = cards.iter().map(|c| c.rank).collect();
        insertion_sort(&mut ranks);
        let distinct = ranks.windows(2).all(|w| w[0] != w[1]);
        distinct && (ranks[4] - ranks[0] == 4 || ranks == [2, 3, 4, 5, 14])
    };

    // Groups of equal rank, larger groups first, then higher rank first.
    let mut groups: Vec<(usize, u8)> = (2..=14u8)
        .filter(|r| !by_rank[*r as usize].is_empty())
        .map(|r| (by_rank[r as usize].len(), r))
        .collect();
    insertion_sort(&mut groups);
    groups.reverse();
    let group = |k: usize| -> Vec<usize> { by_rank[groups[k].1 as usize].clone() };
    let sorted = |mut v: Vec<usize>| {
        insertion_sort(&mut v);
        v
    };

    if straight && flush {
        return (HandType::StraightFlush, all);
    }
    if groups[0].0 == 4 {
        return (HandType::Four, sorted(group(0)));
    }
    if groups[0].0 == 3 && groups.len() > 1 && groups[1].0 == 2 {
        return (HandType::FullHouse, all);
    }
    if flush {
        return (HandType::Flush, all);
    }
    if straight {
        return (HandType::Straight, all);
    }
    if groups[0].0 == 3 {
        return (HandType::Three, sorted(group(0)));
    }
    if groups[0].0 == 2 && groups.len() > 1 && groups[1].0 == 2 {
        let mut v = group(0);
        v.extend(group(1));
        return (HandType::TwoPair, sorted(v));
    }
    if groups[0].0 == 2 {
        return (HandType::Pair, sorted(group(0)));
    }
    // High card: the highest rank, earliest position on ties.
    let top = groups[0].1;
    (HandType::HighCard, alloc::vec![by_rank[top as usize][0]])
}

/// Sorts ascending. The slices here hold at most 13 items, and every comparison
/// is a total order, so the result equals any other sort's; this one keeps the
/// on-chain binary small.
fn insertion_sort<T: Ord + Copy>(v: &mut [T]) {
    for i in 1..v.len() {
        let x = v[i];
        let mut j = i;
        while j > 0 && v[j - 1] > x {
            v[j] = v[j - 1];
            j -= 1;
        }
        v[j] = x;
    }
}
