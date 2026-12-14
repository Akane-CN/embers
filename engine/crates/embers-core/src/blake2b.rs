//! BLAKE2b-256 with CKB's personalization ("ckb-default-hash"), written for size.
//!
//! The same function as the `blake2b-ref` crate (tests/properties.rs and the test below check them against each
//! other), with the compression as a loop over one G function instead of fully unrolled rounds. On chain every
//! byte of code costs one CKB, and the reference compression compiled to about 5 KB of RISC-V; this is a fraction
//! of that, at a small cost in cycles that the scripts' budgets absorb.

const IV: [u64; 8] = [
    0x6a09e667f3bcc908,
    0xbb67ae8584caa73b,
    0x3c6ef372fe94f82b,
    0xa54ff53a5f1d36f1,
    0x510e527fade682d1,
    0x9b05688c2b3e6c1f,
    0x1f83d9abfb41bd6b,
    0x5be0cd19137e2179,
];

const SIGMA: [[u8; 16]; 10] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/// The four state words each G mixes: the columns, then the diagonals.
const LANES: [[u8; 4]; 8] = [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15], [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14]];

/// A streaming BLAKE2b-256 hasher with CKB's personalization.
pub struct Blake2b {
    h: [u64; 8],
    t: u128,
    buf: [u8; 128],
    len: usize,
}

impl Default for Blake2b {
    fn default() -> Self {
        Self::new()
    }
}

impl Blake2b {
    pub fn new() -> Self {
        let mut h = IV;
        // Parameter block: digest length 32, no key, fanout 1, depth 1; the personalization in words 6 and 7.
        h[0] ^= 0x0101_0000 ^ 32;
        let p = b"ckb-default-hash";
        h[6] ^= u64::from_le_bytes([p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]]);
        h[7] ^= u64::from_le_bytes([p[8], p[9], p[10], p[11], p[12], p[13], p[14], p[15]]);
        Self { h, t: 0, buf: [0; 128], len: 0 }
    }

    pub fn update(&mut self, mut data: &[u8]) {
        while !data.is_empty() {
            // A full buffer is compressed only once more data follows: the last block is compressed by finalize.
            if self.len == 128 {
                self.t += 128;
                compress(&mut self.h, &self.buf, self.t, false);
                self.len = 0;
            }
            let n = core::cmp::min(128 - self.len, data.len());
            self.buf[self.len..self.len + n].copy_from_slice(&data[..n]);
            self.len += n;
            data = &data[n..];
        }
    }

    pub fn finalize(mut self) -> [u8; 32] {
        self.t += self.len as u128;
        for b in &mut self.buf[self.len..] {
            *b = 0;
        }
        compress(&mut self.h, &self.buf, self.t, true);
        let mut out = [0u8; 32];
        for (i, w) in self.h[..4].iter().enumerate() {
            out[i * 8..i * 8 + 8].copy_from_slice(&w.to_le_bytes());
        }
        out
    }
}

#[inline(never)]
fn compress(h: &mut [u64; 8], block: &[u8; 128], t: u128, last: bool) {
    let mut m = [0u64; 16];
    for (i, w) in m.iter_mut().enumerate() {
        let mut b = [0u8; 8];
        b.copy_from_slice(&block[i * 8..i * 8 + 8]);
        *w = u64::from_le_bytes(b);
    }
    let mut v = [0u64; 16];
    v[..8].copy_from_slice(h);
    v[8..].copy_from_slice(&IV);
    v[12] ^= t as u64;
    v[13] ^= (t >> 64) as u64;
    if last {
        v[14] = !v[14];
    }
    for r in 0..12 {
        let s = &SIGMA[r % 10];
        for (i, l) in LANES.iter().enumerate() {
            let (a, b, c, d) = (l[0] as usize, l[1] as usize, l[2] as usize, l[3] as usize);
            let (x, y) = (m[s[2 * i] as usize], m[s[2 * i + 1] as usize]);
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
            v[d] = (v[d] ^ v[a]).rotate_right(32);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(24);
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
            v[d] = (v[d] ^ v[a]).rotate_right(16);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(63);
        }
    }
    for i in 0..8 {
        h[i] ^= v[i] ^ v[i + 8];
    }
}

#[cfg(test)]
mod tests {
    use super::Blake2b;

    fn reference(parts: &[&[u8]]) -> [u8; 32] {
        let mut h = blake2b_ref::Blake2bBuilder::new(32).personal(b"ckb-default-hash").build();
        for p in parts {
            h.update(p);
        }
        let mut out = [0u8; 32];
        h.finalize(&mut out);
        out
    }

    #[test]
    fn same_as_the_reference_implementation() {
        // Every length around the block boundaries, split in every way at a few cut points.
        let data: std::vec::Vec<u8> = (0..1000u32).map(|i| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
        for len in (0..=300).chain([383, 384, 385, 511, 512, 513, 1000]) {
            let d = &data[..len];
            let mut one = Blake2b::new();
            one.update(d);
            assert_eq!(one.finalize(), reference(&[d]), "len {len}");
            for cut in [0, 1, 64, 127, 128, 129, len / 2, len] {
                let cut = cut.min(len);
                let mut two = Blake2b::new();
                two.update(&d[..cut]);
                two.update(&[]);
                two.update(&d[cut..]);
                assert_eq!(two.finalize(), reference(&[&d[..cut], &d[cut..]]), "len {len} cut {cut}");
            }
        }
        // CKB's own empty-input hash.
        assert_eq!(
            Blake2b::new().finalize(),
            [
                0x44, 0xf4, 0xc6, 0x97, 0x44, 0xd5, 0xf8, 0xc5, 0x5d, 0x64, 0x20, 0x62, 0x94, 0x9d, 0xca, 0xe4, 0x9b, 0xc4, 0xe7, 0xef, 0x43, 0xd3, 0x88, 0xc5, 0xa1,
                0x2f, 0x42, 0xb5, 0x63, 0x3d, 0x16, 0x3e
            ]
        );
    }
}
