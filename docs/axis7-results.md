# Axis 7 results: 50-product catalogue batch

3 December 2026. Method fixed before the run: docs/axis7-plan.md.

## Result
**50 of 50 ads completed on the first attempt (100%)** in one batch, with no failed step and no retry. The hypothesis (at least 80% success after automatic retries) is supported.

| Group | Successful |
|---|---|
| Afro hair and beauty | 18/18 |
| Fashion and accessories | 7/7 |
| Home and decoration | 6/6 |
| Food and drinks | 6/6 |
| Tech and gadgets | 7/7 |
| Sport and wellness | 6/6 |
| Client products | 20/20 |
| Generic products | 30/30 |

## Cost and time
- Batch: $13.55 from fal's billing, about $0.27 per ad.
- Trial of 2 products before the batch (not counted above): $0.61.
- Running time: 22.7 minutes, 4 products at a time.

## What success means here
A finished ad that plays, lasts 6 to 8 s, has sound and passes the black and frozen picture rules. **It is not a judgment of quality.**

One quality fault was noticed while looking at sample frames: in P28 (foundation bottle) the video model added a label with invented text ("SEAYOR") that is not in the product image. The ad is kept as generated and the fault is noted in the test log. The ads were not all reviewed one by one, so there may be others.

## Limits
- One batch on one day, so the failure rate at other times is unknown. Zero failures in 210 generation steps does not mean failures cannot happen.
- The 30 generic products use AI-generated photos, which are cleaner than many real listings.
- Images, clips and voices came from models fixed in the plan. Seedance Lite requests are answered and billed by fal as Seedance Pro Fast.
