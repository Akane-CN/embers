//! Randomness (RULES §12): BLAKE2b-256 seed derivation and xoshiro256**.

use crate::blake2b::Blake2b;

/// BLAKE2b-256 with CKB's personalization, over the concatenation of `parts`.
pub fn blake2b256(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Blake2b::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize()
}

/// The run seed: the block hash of the run's start transaction and the run cell's out point.
pub fn run_seed(block_hash: &[u8; 32], out_point: &[u8; 36]) -> [u8; 32] {
    blake2b256(&[block_hash, out_point])
}

/// xoshiro256**.
#[derive(Clone, Debug)]
pub struct Rng {
    s: [u64; 4],
}

impl Rng {
    pub fn from_seed(seed: &[u8; 32]) -> Self {
        let mut s = [0u64; 4];
        for (i, word) in s.iter_mut().enumerate() {
            let mut bytes = [0u8; 8];
            bytes.copy_from_slice(&seed[i * 8..i * 8 + 8]);
            *word = u64::from_le_bytes(bytes);
        }
        if s == [0; 4] {
            s[0] = 1; // the all-zero state never moves
        }
        Rng { s }
    }

    /// A sub-stream: seed = BLAKE2b-256(run seed ‖ label ‖ index as u32 LE).
    pub fn stream(run_seed: &[u8; 32], label: &[u8], index: u32) -> Self {
        Self::from_seed(&blake2b256(&[run_seed, label, &index.to_le_bytes()]))
    }

    pub fn next_u64(&mut self) -> u64 {
        let result = self.s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = self.s[1] << 17;
        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];
        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        result
    }

    /// Uniform integer in [0, n), by rejection sampling. `n` must be > 0.
    pub fn below(&mut self, n: u64) -> u64 {
        debug_assert!(n > 0);
        let limit = 0u64.wrapping_sub(n); // 2^64 − n
        loop {
            let x = self.next_u64();
            let r = x % n;
            if x - r <= limit {
                return r;
            }
        }
    }

    /// Fisher–Yates, from the last position down.
    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        let mut i = items.len();
        while i > 1 {
            i -= 1;
            let j = self.below(i as u64 + 1) as usize;
            items.swap(i, j);
        }
    }
}
