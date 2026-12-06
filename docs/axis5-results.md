# Axis 5 results so far: automatic quality check against human ratings

3 December 2026. Only Axis 1 has human ratings, so the comparison below covers its 286 clips. Both checks and their rules or instruction were fixed before those ratings were received (docs/axis5-plan.md); the vision check was run on most clips afterwards, with the instruction unchanged.

The Client rated 136 clips unusable and 150 usable.

| Check | Unusable, flagged | Unusable, missed | Usable, flagged | Usable, passed | Cohen's kappa | False accepts | False rejects |
|---|---|---|---|---|---|---|---|
| Local rules | 19 | 117 | 5 | 145 | 0.11 | 86% | 3% |
| Vision model | 64 | 72 | 75 | 75 | -0.03 | 53% | 50% |
| Flag if either does | 73 | 63 | 76 | 74 | 0.03 | 46% | 51% |
| Flag only if both do | 10 | 126 | 4 | 146 | 0.05 | 93% | 3% |

False accepts: share of unusable clips not flagged. False rejects: share of usable clips flagged.

**Target** (research plan): kappa of at least 0.6 and false accepts of at most 20%. **No check or combination meets it.**

## By approach (vision model)

| Approach | Clips | Client: unusable | Vision: unusable | Same verdict |
|---|---|---|---|---|
| 1. Baseline | 72 | 63 | 39 | 46 |
| 2. Reference image | 72 | 6 | 40 | 36 |
| 3. Fixed keyframes | 72 | 61 | 19 | 28 |
| 4. Combined | 70 | 6 | 41 | 29 |

## Likely reasons (from reading some disagreements; not tested)

- **The two judged different things.** The rating sheet showed the Client the real product photo. The vision model received only a short product description, so it passed clips that look clean but show a different product.
- **The instruction rejects things the Client accepted**, such as the supplier's "YOU LOGO" placeholder label, which is part of the real product photo. Of the 75 usable clips it flagged, 22 reasons mention a placeholder, and others mention text, labels or logos, or details changing between frames.

## Cost

Vision check: $1.83 for 466 videos (about $0.004 each). Local rules: no cost.

## Limits

- One human rater.
- Agreement for Axes 2 to 4 waits for their ratings.
- Any improved check designed after seeing these results (for example, giving the model the product photo) is exploratory and must be reported separately from the two above.
