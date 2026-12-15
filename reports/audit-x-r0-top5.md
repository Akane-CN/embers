# Combination audit

Rules v4, Rate 0.

Dues at 100%. 4212 combinations of [5] cards from L3 B25 L2 L6 B23 B4 L4 B21 L1 B1 B18 B19 L5 B3 B22 B10; 200 runs each where it matters (40 in the first pass); thresholds: broken if the clear rate is surely above 100% or, in Night 3, the median run's best play pays over 300% of a Due; dead if a card adds under 0 points. 3797 s.

## Bot: builder

842400 runs played.

### Broken (0)

None.

### Cards

Points of clear rate a card adds: against an empty slot (when the smaller sets were played), and against the other cards that could take its slot.

| card | vs an empty slot | vs other cards | dead |
| --- | --- | --- | --- |
| B4 | — | +0.1 |  |
| B1 | — | +0.1 |  |
| B3 | — | +0.1 |  |
| L6 | — | +0.1 |  |
| B19 | — | +0.1 |  |
| B18 | — | +0.1 |  |
| L4 | — | +0.0 |  |
| L3 | — | +0.0 |  |
| L2 | — | +0.0 |  |
| B21 | — | -0.0 | yes |
| B10 | — | -0.0 | yes |
| B23 | — | -0.0 | yes |
| B22 | — | -0.1 | yes |
| L5 | — | -0.1 | yes |
| L1 | — | -0.2 | yes |
| B25 | — | -0.3 | yes |

### Strongest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L1 L2 L3 B1 B3 | 100.0% (98.1–100.0) | 11.44 | 106% / 189% (200) | 200 |
| L1 L2 L3 B1 B4 | 100.0% (98.1–100.0) | 10.94 | 98% / 180% (200) | 200 |
| L1 L2 L3 B1 B10 | 100.0% (98.1–100.0) | 11.54 | 96% / 184% (200) | 200 |
| L1 L2 L3 B1 B18 | 100.0% (98.1–100.0) | 11.97 | 121% / 251% (200) | 200 |
| L1 L2 L3 B1 B21 | 100.0% (98.1–100.0) | 12.38 | 151% / 283% (200) | 200 |
| L1 L2 L3 B1 B23 | 100.0% (98.1–100.0) | 10.96 | 100% / 183% (200) | 200 |
| L1 L2 L3 B3 B10 | 100.0% (98.1–100.0) | 11.61 | 90% / 171% (200) | 200 |
| L1 L2 L3 B3 B18 | 100.0% (98.1–100.0) | 11.97 | 111% / 258% (200) | 200 |
| L1 L2 L3 B3 B22 | 100.0% (98.1–100.0) | 11.30 | 90% / 164% (200) | 200 |
| L1 L2 L3 B3 B23 | 100.0% (98.1–100.0) | 10.92 | 95% / 186% (200) | 200 |

### Weakest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L1 L5 B18 B22 B25 | 94.5% (90.4–96.9) | 11.04 | 96% / 267% (200) | 200 |
| L1 L5 L6 B10 B25 | 95.0% (91.0–97.3) | 10.44 | 97% / 264% (200) | 200 |
| L1 L4 L5 B22 B25 | 95.0% (91.0–97.3) | 10.54 | 92% / 188% (200) | 200 |
| L1 L2 L5 B23 B25 | 95.0% (91.0–97.3) | 10.25 | 109% / 234% (200) | 200 |
| L1 L5 B10 B22 B25 | 95.5% (91.7–97.6) | 10.94 | 90% / 190% (200) | 200 |
| L1 L5 L6 B23 B25 | 95.5% (91.7–97.6) | 9.96 | 93% / 258% (200) | 200 |
| L1 L5 B22 B23 B25 | 96.0% (92.3–98.0) | 10.37 | 85% / 173% (200) | 200 |
| L1 L5 B10 B23 B25 | 96.0% (92.3–98.0) | 10.34 | 91% / 209% (200) | 200 |
| L1 L2 L5 B10 B25 | 96.0% (92.3–98.0) | 10.57 | 99% / 217% (200) | 200 |
| L5 B10 B18 B22 B25 | 96.5% (93.0–98.3) | 11.62 | 112% / 338% (200) | 200 |

### Pairs that work together

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B4 + B25 | +0.3 | 99.9% | 364 |
| B1 + B25 | +0.2 | 99.9% | 364 |
| B3 + B25 | +0.2 | 99.9% | 364 |
| L1 + B18 | +0.2 | 99.9% | 354 |
| L1 + B19 | +0.2 | 99.9% | 354 |
| L5 + B4 | +0.1 | 100.0% | 354 |
| L5 + B1 | +0.1 | 100.0% | 354 |
| L1 + B4 | +0.1 | 99.9% | 354 |
| L1 + B1 | +0.1 | 99.9% | 354 |
| L1 + B21 | +0.1 | 99.8% | 354 |

### Pairs that get in each other's way

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L1 + B25 | -0.3 | 99.4% | 354 |
| L5 + B25 | -0.3 | 99.5% | 354 |
| L1 + L5 | -0.2 | 99.5% | 300 |
| B1 + B4 | -0.2 | 100.0% | 364 |
| B22 + B25 | -0.2 | 99.6% | 364 |
| L1 + B23 | -0.1 | 99.6% | 354 |
| B3 + B4 | -0.1 | 100.0% | 364 |
| B10 + B25 | -0.1 | 99.6% | 364 |
| B1 + B3 | -0.1 | 100.0% | 364 |
| L3 + L4 | -0.1 | 99.9% | 300 |

### Triples beyond their pairs

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L1 + B21 + B25 | +0.3 | 99.4% | 78 |
| L1 + B18 + B25 | +0.3 | 99.6% | 78 |
| L1 + B19 + B25 | +0.2 | 99.7% | 78 |
| L1 + L2 + B25 | +0.2 | 99.3% | 72 |
| L3 + L5 + B25 | +0.2 | 99.7% | 72 |
| L1 + B10 + B25 | +0.2 | 99.1% | 78 |
| L1 + L3 + B25 | +0.2 | 99.3% | 72 |
| L1 + L6 + B25 | +0.2 | 99.5% | 72 |
| L1 + L4 + B25 | +0.2 | 99.4% | 72 |
| L1 + B22 + B25 | +0.2 | 99.0% | 78 |

