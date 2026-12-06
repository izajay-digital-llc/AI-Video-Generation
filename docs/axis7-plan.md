# Axis 7 plan: 50-product catalogue batch

3 December 2026. Written before the run. Prices are fal's listed or billed prices on this date.

## Question and hypothesis
Can one ad per product be generated reliably for a 50-product catalogue in one automated batch?
Hypothesis (research plan): at least 80% success after automatic retries. Disproved below 80%.

## Catalogue: 50 products
- The 20 Client products (P01 to P20), with their existing photos and French texts.
- 30 generic, unbranded products (P21 to P50), listed in `data/axis7/products-generic.json`: Afro hair and beauty 10 (main sector), fashion and accessories 4, home and decoration 4, food and drinks 4, tech and gadgets 4, sport and wellness 4. Their photos are AI-generated inside the batch (`fal-ai/nano-banana` and `nano-banana/edit`), so no brand or third-party photo is involved.

## Pipeline per product (Axis 2, variant B: image-to-video)
1. For P21 to P50: two product images.
2. Two clips with Seedance Lite image-to-video. fal now answers these requests with, and bills them as, Seedance Pro Fast.
3. French voice-over (MiniMax Speech-02 HD).
4. Assembly: 9:16, 7 s, subtitles, the same royalty-free music.

This variant is fixed now, before the Axis 2 ratings, as the cheapest pipeline that ran all its Axis 2 clips without failure (22 clips, about $0.11 each).

## Rules fixed before the run
- **One command, one batch**, all 50 products, with no manual step in between.
- **Automatic retries:** each step gets up to 3 attempts. A request that fal has accepted is not sent again just because checking on it failed. Content-checker rejections are retried unchanged.
- **Success:** a finished ad file that plays, lasts 6 to 8 s, has sound and passes the black and frozen picture rules from Axis 5. Success is about reliability only, not about looking good.
- **Interruption:** if the computer or script stops, the batch is resumed without paying twice, and the interruption is reported.
- No output is edited, replaced or removed afterwards.

## Results reported
Success rate on the first attempt and after retries; failures by step and cause; retries; total and per-ad cost (including retries and failures); total and per-ad time; all of it per sector.

## Cost and time estimate

| Item | Estimate |
|---|---|
| 100 clips | $10.70 |
| 60 generic product images | $2.40 |
| 50 voice files | $0.35 |
| **Total** | **about $13.50**; requested limit **$20** |

About 30 to 45 minutes with 4 items at a time.

First step: a trial of 2 generic products (about $0.60) to check the new image step. The 50-product batch is then run from scratch in its own folder, and the trial is not counted in its success rate.

## Limits
- One batch on one day; reliability can differ at other times.
- Generated product photos are cleaner than many real listings, which may flatter the 30 generic products. Results for the 20 real ones are also shown separately.
- A visual quality rating is not part of this axis.
