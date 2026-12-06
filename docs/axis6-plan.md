# Axis 6 plan: AI presenters (synthetic avatars)

3 December 2026. Written before any avatar generation. Prices are fal's listed prices on this date.

## Question and hypothesis
Which synthetic-avatar service gives realistic, usable product presentations, and at what cost?
Hypothesis (research plan): at least one service reaches mean realism of 3.5/5 or more **and** 70% usable. Disproved if none reaches both.

## Services (all through the Client's fal.ai key)

| Service | Endpoint | Resolution | Price per second |
|---|---|---|---|
| VEED Fabric 1.0 | `veed/fabric-1.0` | 720p | $0.15 |
| Kling AI Avatar v2 Standard | `fal-ai/kling-video/ai-avatar/v2/standard` | service default | $0.0562 |
| HeyGen Avatar 6 Turbo | `heygen/avatar-6/turbo/image-to-video` | 1080p (its lowest) | $0.05 |

Three different vendors. Each takes the same two inputs: a presenter image and a voice file.

## Test set: 10 products x 3 services = 30 videos
Products: P01, P07, P09, P10, P12, P13, P14, P15, P16, P19 (the Axis 4 set, chosen before any rating).

## Protocol
1. **Presenter image:** one per product, made with `fal-ai/nano-banana/edit` from the product photo, 9:16. The person is AI-generated and fictional, adult, with diverse origins (list in `data/axis6/presenters.json`). The same image goes to all three services.
2. **Voice:** one French file per product with MiniMax Speech-02 HD at its default voice, saying the Axis 2 script. The same file goes to all three services.
3. **No second choice:** the first presenter image is used, flaws included. It is only remade if it shows a real brand or logo or someone who looks under 18; the rejected image is kept and logged.
4. **Settings:** service defaults apart from resolution. One attempt per video; a technical failure is retried once; every attempt is logged.
5. **Blind rating by the Client:** random IDs, all videos converted to 720x1280 for the pack (originals kept). Columns: realism, lip-sync, voice naturalness, pronunciation, skin and hair, product consistency (all 1 to 5), usable without editing (yes/no), comment.

## Results reported
Per service: mean of each rating, usable rate, failure rate, generation time, cost per video and per usable video; also per sector.

## Cost estimate
The 10 existing French scripts last 3.4 to 6.2 s (about 53 billed seconds in total).

| Item | Estimate |
|---|---|
| VEED Fabric, 10 videos | $7.95 |
| Kling, 10 videos | $2.98 |
| HeyGen, 10 videos | $2.65 |
| 10 presenter images and 10 voice files | $0.50 |
| **Total** | **about $14**; requested limit **$20** |

First step: one product (P01) on all three services, about $1.60, to check inputs, billing and output before the other 27.

## Limits
- Services render at different resolutions; the rating pack evens out frame size, not original detail.
- The presenter image drives much of the realism, so results compare the animation of one given image, not each vendor's own stock avatars.
- One rater, 10 videos per service.

## To confirm with the Client
- Does an AI-generated fictional person animated by these services meet "licensed synthetic avatars only" (Annex A1)?
- P07 shows the "BELLEZON" brand name, as agreed for the survey. May it appear here too?
