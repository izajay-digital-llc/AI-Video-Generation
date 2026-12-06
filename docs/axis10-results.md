# Axis 10 results so far: 30 repeated runs (part A)

4 December 2026. Method fixed before the runs: docs/axis10-plan.md. Same photo (P01) and prompt every time, default seed, no retries.

## Reliability, time and cost

| Model | Runs | Failed | Time per clip: lowest / median / highest | Clip length | Cost per clip | Cost of 10 |
|---|---|---|---|---|---|---|
| MiniMax Hailuo 02 Standard | 10 | 0 | 64 / 324 / 361 s | 5.9 s | $0.270 | $2.70 |
| Seedance Lite (billed as Pro Fast) | 10 | 0 | 31 / 37 / 44 s | 3.0 s | $0.066 | $0.66 |
| Wan 2.2 A14B | 10 | 0 | 30 / 35 / 61 s | 3.0 s | $0.245 | $2.45 |

- All 30 runs returned a clip. Costs are from fal's billing: $5.81 in total (limit $10).
- Hailuo's times fell in two groups: 4 runs took 64 to 91 s and 6 took 320 to 361 s. Its median across the earlier axes' image-to-video runs was 108 s. The cause is not known.
- Clip lengths differ because each model was run at its shortest duration, so cost per clip is not cost per second.
- Times include waiting in fal's queue and are checked every 6 seconds.

## Automatic similarity to the product photo
DINOv2 small, cosine similarity, 3 frames per clip (same method as Axis 1).

| Model | Mean | Standard deviation | Range | Frames at 10 / 50 / 90% | Between runs |
|---|---|---|---|---|---|
| Hailuo | 0.912 | 0.015 | 0.878 to 0.931 | 0.962 / 0.910 / 0.866 | 0.919 |
| Seedance | 0.972 | 0.006 | 0.963 to 0.979 | 0.982 / 0.974 / 0.962 | 0.971 |
| Wan | 0.927 | 0.029 | 0.878 to 0.977 | 0.982 / 0.927 / 0.873 | 0.906 |

A higher score means the frames look more like the photo. A clip in which the camera or product moves scores lower even if the product is correct, so this is not a quality score.

## Still open
- Blind Client rating of the 30 clips; then cost per usable video and the verdict on the hypothesis.
- Part B (all runs from all axes): data/axis10/all-runs.csv, to be completed with usable rates.
- Part C (tool prices): captured and calculated in docs/axis10-prices.md.

## Limits
One product, one shot, one morning. The rating pack hides model names, but clip length (6 s against 3 s) can give Hailuo away.
