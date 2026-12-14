# Combination audit

Rules v4, Rate 0.

Dues at 100%. 4312 combinations of [5] cards from L1 L3 L4 L5 L6 B3 B4 B6 B8 B9 B10 B11 B12 B14 B16 B17; 200 runs each where it matters (40 in the first pass); thresholds: broken if the clear rate is surely above 100% or, in Night 3, the median run's best play pays over 300% of a Due; dead if a card adds under 0 points. 1168 s.

## Bot: builder

862400 runs played.

### Broken (0)

None.

### Cards

Points of clear rate a card adds: against an empty slot (when the smaller sets were played), and against the other cards that could take its slot.

| card | vs an empty slot | vs other cards | dead |
| --- | --- | --- | --- |
| B14 | — | +0.1 |  |
| B17 | — | +0.0 |  |
| B4 | — | +0.0 |  |
| B3 | — | +0.0 |  |
| B8 | — | +0.0 |  |
| B12 | — | +0.0 |  |
| B6 | — | +0.0 |  |
| B10 | — | +0.0 |  |
| B9 | — | +0.0 |  |
| B11 | — | -0.0 | yes |
| L4 | — | -0.0 | yes |
| B16 | — | -0.0 | yes |
| L6 | — | -0.0 | yes |
| L5 | — | -0.0 | yes |
| L3 | — | -0.0 | yes |
| L1 | — | -0.1 | yes |

### Strongest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L1 L3 L4 B3 B9 | 100.0% (98.1–100.0) | 9.00 | 91% / 203% (200) | 200 |
| L1 L3 L4 B3 B11 | 100.0% (98.1–100.0) | 9.00 | 70% / 109% (200) | 200 |
| L1 L3 L4 B3 B14 | 100.0% (98.1–100.0) | 9.00 | 66% / 127% (200) | 200 |
| L1 L3 L4 B3 B17 | 100.0% (98.1–100.0) | 9.00 | 66% / 99% (200) | 200 |
| L1 L3 L4 B4 B11 | 100.0% (98.1–100.0) | 9.00 | 84% / 132% (200) | 200 |
| L1 L3 L4 B4 B14 | 100.0% (98.1–100.0) | 9.00 | 88% / 128% (200) | 200 |
| L1 L3 L4 B4 B17 | 100.0% (98.1–100.0) | 9.00 | 80% / 112% (200) | 200 |
| L1 L3 L4 B6 B9 | 100.0% (98.1–100.0) | 9.00 | 100% / 216% (200) | 200 |
| L1 L3 L4 B6 B11 | 100.0% (98.1–100.0) | 9.00 | 89% / 127% (200) | 200 |
| L1 L3 L4 B6 B14 | 100.0% (98.1–100.0) | 9.00 | 85% / 155% (200) | 200 |

### Weakest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L1 L5 B10 B11 B16 | 96.0% (92.3–98.0) | 8.96 | 76% / 136% (200) | 200 |
| L5 L6 B9 B10 B11 | 96.5% (93.0–98.3) | 8.96 | 126% / 367% (200) | 200 |
| L5 B9 B10 B11 B16 | 97.0% (93.6–98.6) | 8.96 | 102% / 304% (200) | 200 |
| L1 L3 L4 B4 B12 | 97.0% (93.6–98.6) | 8.96 | 91% / 191% (200) | 200 |
| L1 L3 B4 B8 B16 | 97.5% (94.3–98.9) | 8.97 | 94% / 195% (200) | 200 |
| L1 L3 L4 B12 B16 | 97.5% (94.3–98.9) | 8.96 | 76% / 186% (200) | 200 |
| L5 L6 B10 B11 B17 | 98.0% (95.0–99.2) | 8.98 | 78% / 126% (200) | 200 |
| L1 L3 L4 B4 B8 | 98.0% (95.0–99.2) | 8.98 | 95% / 195% (200) | 200 |
| L5 B9 B10 B11 B17 | 98.5% (95.7–99.5) | 8.98 | 103% / 304% (200) | 200 |
| L5 L6 B10 B11 B16 | 98.5% (95.7–99.5) | 8.98 | 85% / 179% (200) | 200 |

### Pairs that work together

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L1 + B9 | +0.1 | 100.0% | 360 |
| L1 + B14 | +0.1 | 100.0% | 360 |
| L1 + B17 | +0.1 | 100.0% | 360 |
| L5 + B4 | +0.1 | 100.0% | 360 |
| L3 + B11 | +0.1 | 100.0% | 360 |
| B11 + B12 | +0.1 | 100.0% | 364 |
| B8 + B11 | +0.1 | 100.0% | 364 |
| L4 + B11 | +0.1 | 100.0% | 360 |
| B8 + B9 | +0.1 | 100.0% | 364 |
| L3 + B17 | +0.1 | 100.0% | 360 |

### Pairs that get in each other's way

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L1 + L3 | -0.1 | 99.8% | 330 |
| B9 + B11 | -0.1 | 99.9% | 364 |
| L5 + B11 | -0.1 | 99.9% | 360 |
| L3 + L4 | -0.1 | 99.9% | 330 |
| B10 + B11 | -0.1 | 99.9% | 364 |
| B11 + B17 | -0.1 | 99.9% | 364 |
| B9 + B17 | -0.1 | 99.9% | 364 |
| L6 + B9 | -0.1 | 99.9% | 360 |
| L1 + L5 | -0.1 | 99.8% | 330 |
| L3 + B8 | -0.1 | 99.9% | 360 |

### Triples beyond their pairs

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B9 + B11 + B17 | +0.1 | 99.9% | 78 |
| L1 + L3 + B11 | +0.1 | 99.9% | 75 |
| L1 + L3 + B17 | +0.1 | 100.0% | 75 |
| L6 + B9 + B11 | +0.1 | 99.8% | 78 |
| L1 + L3 + B6 | +0.1 | 99.8% | 75 |
| L1 + L5 + B4 | +0.1 | 99.9% | 75 |
| L1 + L3 + B9 | +0.1 | 100.0% | 75 |
| L1 + L4 + L6 | +0.1 | 99.9% | 55 |
| L3 + B8 + B12 | +0.1 | 99.9% | 78 |
| B10 + B11 + B17 | +0.1 | 99.9% | 78 |

