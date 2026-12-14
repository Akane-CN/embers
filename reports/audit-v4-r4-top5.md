# Combination audit

Rules v4, Rate 4.

Dues at 100%. 4312 combinations of [5] cards from L1 L3 L4 L5 L6 B3 B4 B6 B8 B9 B10 B11 B12 B14 B16 B17; 200 runs each where it matters (40 in the first pass); thresholds: broken if the clear rate is surely above 95% or, in Night 3, the median run's best play pays over 300% of a Due; dead if a card adds under 0 points. 206 s.

## Bot: builder

241280 runs played.

### Broken (0)

None.

### Cards

Points of clear rate a card adds: against an empty slot (when the smaller sets were played), and against the other cards that could take its slot.

| card | vs an empty slot | vs other cards | dead |
| --- | --- | --- | --- |
| L6 | — | +10.8 |  |
| L1 | — | +9.2 |  |
| B16 | — | +7.1 |  |
| L5 | — | +3.6 |  |
| B10 | — | +3.4 |  |
| B4 | — | +3.1 |  |
| B17 | — | +1.4 |  |
| L4 | — | -0.3 | yes |
| B9 | — | -0.9 | yes |
| B3 | — | -1.4 | yes |
| B12 | — | -2.4 | yes |
| B14 | — | -3.7 | yes |
| B11 | — | -5.3 | yes |
| B6 | — | -5.9 | yes |
| L3 | — | -7.3 | yes |
| B8 | — | -11.1 | yes |

### Strongest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| L6 B3 B12 B16 B17 | 84.0% (78.3–88.4) | 8.77 | 69% / 114% (198) | 200 |
| L6 B10 B12 B16 B17 | 83.0% (77.2–87.6) | 8.62 | 67% / 127% (192) | 200 |
| L1 L5 B4 B6 B16 | 82.5% (76.6–87.1) | 8.81 | 81% / 140% (200) | 200 |
| L6 B3 B4 B16 B17 | 82.5% (76.6–87.1) | 8.66 | 76% / 143% (193) | 200 |
| L6 B4 B14 B16 B17 | 79.5% (73.4–84.5) | 8.63 | 90% / 168% (196) | 200 |
| L5 B11 B12 B16 B17 | 79.0% (72.8–84.1) | 8.38 | 53% / 74% (184) | 200 |
| L1 L5 B11 B16 B17 | 78.5% (72.3–83.6) | 8.62 | 63% / 107% (197) | 200 |
| L6 B3 B10 B16 B17 | 78.0% (71.8–83.2) | 8.63 | 68% / 134% (195) | 200 |
| L6 B12 B14 B16 B17 | 78.0% (71.8–83.2) | 8.71 | 82% / 132% (198) | 200 |
| L5 L6 B3 B4 B16 | 77.0% (70.7–82.3) | 8.70 | 66% / 95% (199) | 200 |

### Weakest

| cards | clear (95% interval) | fights | Night 3 best play ÷ Due: median / p95 (runs there) | runs |
| --- | --- | --- | --- | --- |
| B9 B10 B11 B12 B14 | 0.0% (0.0–8.8) | 3.60 | 60% / 148% (4) | 40 |
| B8 B10 B11 B14 B17 | 0.0% (0.0–8.8) | 4.20 | 39% / 83% (8) | 40 |
| B8 B9 B11 B16 B17 | 0.0% (0.0–8.8) | 3.55 | 47% / 111% (3) | 40 |
| B8 B9 B11 B12 B16 | 0.0% (0.0–8.8) | 3.50 | 45% / 51% (3) | 40 |
| B8 B9 B10 B11 B17 | 0.0% (0.0–8.8) | 3.48 | 46% / 46% (2) | 40 |
| B8 B9 B10 B11 B16 | 0.0% (0.0–8.8) | 3.38 | 21% / 21% (1) | 40 |
| B8 B9 B10 B11 B14 | 0.0% (0.0–8.8) | 3.45 | 96% / 96% (2) | 40 |
| B8 B9 B10 B11 B12 | 0.0% (0.0–8.8) | 3.42 | 61% / 61% (1) | 40 |
| B6 B10 B11 B14 B17 | 0.0% (0.0–8.8) | 4.80 | 34% / 61% (11) | 40 |
| B6 B10 B11 B12 B14 | 0.0% (0.0–8.8) | 4.85 | 39% / 64% (10) | 40 |

### Pairs that work together

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B16 + B17 | +26.1 | 36.7% | 364 |
| L1 + B9 | +16.0 | 31.3% | 360 |
| L5 + B4 | +12.4 | 28.2% | 360 |
| B11 + B12 | +11.1 | 16.9% | 364 |
| L6 + B3 | +10.4 | 29.2% | 360 |
| L6 + B17 | +7.3 | 29.7% | 360 |
| L3 + B9 | +7.1 | 14.5% | 360 |
| L5 + B6 | +6.9 | 18.8% | 360 |
| L1 + B10 | +6.7 | 29.6% | 360 |
| L6 + B16 | +6.4 | 33.4% | 360 |

### Pairs that get in each other's way

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| L6 + B8 | -11.2 | 10.9% | 360 |
| B10 + B11 | -8.0 | 11.2% | 364 |
| L1 + B17 | -7.6 | 20.7% | 360 |
| B3 + B9 | -6.8 | 11.6% | 364 |
| B8 + B16 | -6.7 | 10.4% | 364 |
| B4 + B11 | -6.7 | 11.7% | 364 |
| B4 + B17 | -6.4 | 16.8% | 364 |
| B6 + B9 | -5.5 | 9.0% | 364 |
| L4 + B17 | -5.4 | 14.8% | 360 |
| B3 + B14 | -5.4 | 10.2% | 364 |

### Triples beyond their pairs

| cards | interaction | mean clear | combinations |
| --- | --- | --- | --- |
| B6 + B9 + B11 | +8.8 | 3.8% | 78 |
| L3 + L6 + B8 | +8.6 | 6.0% | 75 |
| B6 + B10 + B11 | +8.5 | 5.0% | 78 |
| B8 + B9 + B16 | +8.2 | 7.6% | 78 |
| B3 + B6 + B9 | +8.1 | 6.2% | 78 |
| B4 + B8 + B17 | +7.8 | 5.4% | 78 |
| B9 + B10 + B11 | +7.6 | 11.2% | 78 |
| B6 + B8 + B9 | +7.3 | 3.2% | 78 |
| B4 + B8 + B11 | +7.2 | 4.7% | 78 |
| B4 + B9 + B11 | +7.0 | 10.9% | 78 |

