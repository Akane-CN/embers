# Combination audit

Rules v4, Rate 4.

Dues at 100%. 4212 combinations of [5] cards from L3 B25 L2 L6 B23 B4 L4 B21 L1 B1 B18 B19 L5 B3 B22 B10; 200 runs each where it matters (40 in the first pass); thresholds: broken if the clear rate is surely above 95% or, in Night 3, the median run's best play pays over 300% of a Due; dead if a card adds under 0 points. 784 s.

## Bot: builder

235680 runs played.

### Broken (0)

None.

### Cards

Points of clear rate a card adds: against an empty slot (when the smaller sets were played), and against the other cards that could take its slot.

| card | vs an empty slot | vs other cards | dead |
| --- | --- | --- | --- |
| L6 | — | +11.4 |  |
| B1 | — | +10.7 |  |
| B25 | — | +8.8 |  |
| L2 | — | +6.4 |  |
| B23 | — | +3.8 |  |
| L1 | — | +3.2 |  |
| L4 | — | +1.8 |  |
| B4 | — | +0.9 |  |
| L5 | — | -0.7 | yes |
| B18 | — | -0.9 | yes |
| B21 | — | -3.0 | yes |
| B3 | — | -4.1 | yes |
| B19 | — | -5.1 | yes |
| B10 | — | -7.3 | yes |
| L3 | — | -12.7 | yes |
| B22 | — | -12.9 | yes |

### Strongest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L2 L6 B1 B18 B23 | 98.0% (95.0–99.2) | 9.82 | 63% / 92% (200) | 200 |
| L2 L5 L6 B1 B18 | 96.5% (93.0–98.3) | 9.90 | 63% / 101% (200) | 200 |
| L2 L6 B1 B10 B23 | 96.5% (93.0–98.3) | 9.72 | 56% / 92% (200) | 200 |
| L2 L6 B1 B19 B23 | 96.5% (93.0–98.3) | 9.61 | 59% / 85% (200) | 200 |
| L2 L6 B1 B4 B19 | 94.5% (90.4–96.9) | 9.66 | 55% / 83% (200) | 200 |
| L2 L4 L6 B1 B18 | 94.0% (89.8–96.5) | 9.75 | 61% / 103% (200) | 200 |
| L2 L6 B1 B18 B19 | 93.5% (89.2–96.2) | 9.76 | 51% / 71% (200) | 200 |
| L4 L6 B1 B4 B19 | 93.5% (89.2–96.2) | 9.62 | 63% / 93% (200) | 200 |
| L2 L5 L6 B1 B4 | 93.0% (88.6–95.8) | 9.46 | 58% / 96% (200) | 200 |
| L4 L6 B1 B18 B19 | 93.0% (88.6–95.8) | 9.62 | 48% / 68% (200) | 200 |

### Weakest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| B10 B18 B19 B21 B22 | 0.0% (0.0–1.9) | 3.96 | 15% / 30% (24) | 200 |
| B1 B4 B18 B21 B22 | 0.5% (0.1–2.8) | 4.88 | 20% / 39% (58) | 200 |
| L5 B10 B19 B21 B22 | 0.5% (0.1–2.8) | 4.78 | 15% / 37% (57) | 200 |
| B10 B18 B19 B22 B25 | 1.0% (0.3–3.6) | 3.94 | 30% / 50% (21) | 200 |
| B10 B18 B19 B22 B23 | 1.0% (0.3–3.6) | 4.03 | 26% / 38% (26) | 200 |
| B1 B18 B19 B21 B22 | 1.0% (0.3–3.6) | 4.79 | 25% / 28% (58) | 200 |
| B1 B10 B18 B21 B22 | 1.0% (0.3–3.6) | 3.90 | 19% / 34% (19) | 200 |
| B1 B4 B10 B18 B22 | 1.0% (0.3–3.6) | 4.82 | 23% / 43% (58) | 200 |
| B1 B3 B19 B21 B22 | 1.0% (0.3–3.6) | 4.92 | 17% / 36% (68) | 200 |
| B1 B3 B4 B18 B22 | 1.0% (0.3–3.6) | 5.17 | 21% / 44% (81) | 200 |

### Pairs that work together

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L2 + B1 | +16.5 | 62.7% | 354 |
| L1 + B21 | +15.6 | 50.1% | 354 |
| L1 + B18 | +14.2 | 50.9% | 354 |
| L5 + B4 | +11.5 | 47.8% | 354 |
| B4 + B19 | +11.2 | 44.5% | 364 |
| L6 + B1 | +11.1 | 63.6% | 354 |
| L4 + B21 | +8.6 | 45.4% | 354 |
| L3 + B21 | +8.3 | 34.5% | 354 |
| L1 + B19 | +8.1 | 44.7% | 354 |
| L4 + B18 | +7.9 | 46.6% | 354 |

### Pairs that get in each other's way

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B19 + B21 | -15.7 | 27.7% | 364 |
| L6 + B25 | -13.9 | 49.3% | 354 |
| B18 + B22 | -13.2 | 24.8% | 364 |
| B1 + B4 | -11.6 | 44.3% | 364 |
| L1 + L4 | -9.7 | 40.2% | 300 |
| B10 + B18 | -9.2 | 31.0% | 364 |
| B1 + B21 | -9.1 | 42.7% | 364 |
| B3 + B4 | -8.2 | 35.2% | 364 |
| B19 + B22 | -7.7 | 24.6% | 364 |
| L1 + L2 | -7.7 | 44.8% | 300 |

### Triples beyond their pairs

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B19 + B21 + B22 | +20.2 | 11.0% | 78 |
| B18 + B21 + B22 | +15.4 | 21.2% | 78 |
| B10 + B19 + B21 | +15.4 | 17.0% | 78 |
| B18 + B19 + B22 | +15.1 | 15.6% | 78 |
| B10 + B18 + B22 | +14.1 | 12.6% | 78 |
| L1 + L3 + L4 | +12.2 | 24.0% | 45 |
| B3 + B19 + B21 | +11.3 | 23.0% | 78 |
| B1 + B3 + B4 | +10.8 | 36.7% | 78 |
| B10 + B21 + B22 | +10.8 | 15.5% | 78 |
| L3 + B3 + B4 | +10.3 | 21.7% | 78 |

