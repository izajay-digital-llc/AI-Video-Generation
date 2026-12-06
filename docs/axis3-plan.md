# Axis 3: Prompt assistant (draft plan and cost estimate)

2 December 2026. The Contractor reported on 3 December 2026 that the Client approved this plan and a budget of up to $15. Keep the Client's message with the evidence pack.

## Question

Does automatic prompt improvement measurably increase quality and usable rate?

## Test set (contract, Annex A)

30 short user briefs, each run **raw** and **improved** = **60 clips**.

- **Raw (baseline):** the brief exactly as a merchant would type it is sent to the video model.
- **Improved:** the same brief is first rewritten by a language model with one fixed instruction (below), and the result is sent to the same video model.

Both versions of a brief use the same model and settings. Text-to-video only, no reference image, so that only the prompt differs. Each version is generated once and the first result is used.

## Video models

The 30 briefs are split across the three models, 10 each, in rotation (brief 1 Hailuo, 2 Seedance, 3 Wan, 4 Hailuo, and so on).

| Model | Setting | Per clip | 20 clips |
|---|---|---|---|
| MiniMax Hailuo 02 Standard | 6 s (shortest), its own prompt optimiser off | $0.27 | $5.40 |
| Seedance Lite (answered by Seedance Pro Fast) | 3 s, 720p, 9:16 | about $0.063 | about $1.26 |
| Wan 2.2 A14B | 3 s, 720p, 9:16, prompt expansion off | $0.245 | $4.90 |
| Prompt rewriting (30 calls) | `google/gemini-3.8-flash` through `openrouter/router` on fal | a few cents in total, to be checked | under $0.50 |
| **Total** | | | **about $12; up to $15 with technical retries** |

Video prices are the ones billed in the Axis 1 run. The rewriting price is not yet confirmed by a real charge.

## Fixed rewriting instruction

> You improve a short advertising brief into one prompt for a text-to-video model. Write in English, one paragraph, at most 80 words. Describe the product, its colour and material, the setting, the lighting, the framing and one simple camera movement for a vertical 3 to 6 second product advertisement. Keep every fact in the brief. Do not invent brand names, logos, on-screen text, prices or product claims. If people appear, describe adults and keep any detail the brief gives about them. Reply with the prompt only.

The instruction is not changed after the test run unless the change is recorded and all briefs are run again. Rewritten prompts are not edited by hand.

## The 30 briefs

| # | Sector | Brief |
|---|---|---|
| 1 | Hair and beauty | short blonde pixie wig ad |
| 2 | Fashion | green satin long dress, elegant |
| 3 | Home | soy candle in a glass jar, cosy |
| 4 | Food and drinks | arabica coffee beans advert |
| 5 | Tech | black wireless earbuds ad |
| 6 | Sport and wellness | pink yoga mat video |
| 7 | Hair and beauty | shea butter cream for curls |
| 8 | Fashion | white sneakers, street style |
| 9 | Home | lamp that warms a candle |
| 10 | Food and drinks | dried hibiscus flowers for tea |
| 11 | Tech | smart watch with pink strap |
| 12 | Sport and wellness | water bottle for the gym |
| 13 | Hair and beauty | long wavy wig, lots of volume |
| 14 | Fashion | canvas shoulder bag for students |
| 15 | Home | ceramic vase on a table |
| 16 | Food and drinks | jar of natural honey |
| 17 | Tech | magnetic phone case, black |
| 18 | Sport and wellness | resistance bands for home workout |
| 19 | Hair and beauty | satin bonnet to protect hair at night |
| 20 | Fashion | gold hoop earrings on a woman with dark skin |
| 21 | Home | soft cushion for the sofa |
| 22 | Food and drinks | fresh ginger juice bottle |
| 23 | Tech | small portable speaker |
| 24 | Sport and wellness | massage roller for sore legs |
| 25 | Hair and beauty | colourful braiding hair |
| 26 | Fashion | leather belt for men |
| 27 | Home | woven storage basket |
| 28 | Food and drinks | spice mix for grilled chicken |
| 29 | Tech | phone stand for the desk |
| 30 | Sport and wellness | running socks, a man with dark skin jogging |

Five briefs per sector. All products are generic.

## Rating and measures

- The Client rates all 60 clips blind: random file IDs, the brief shown, not whether it was rewritten. Raw and improved are mixed in random order.
- For each clip: overall quality as an ad for the brief (1 to 5), usable without editing (yes or no), and skin tone and hair rendering (1 to 5) where a person appears.
- Main result: difference between improved and raw, paired by brief, in mean rating and in usable rate, with a Wilcoxon signed-rank test.
- Also: generation time, cost per clip and per usable video (rewriting cost included), failure rate.
- Success threshold set in the research plan: mean rating rises by at least 0.5 points.
- Rejections by a model's content filter count as failures.

## Limits

- 30 pairs, one generation each: random variation between generations is not measured.
- Ten briefs per model is too few to compare models reliably on this axis.
- Hailuo clips are longer and may be widescreen, so the rater may recognise the model, though not whether the prompt was rewritten.

## Steps

| Step | What | Cost |
|---|---|---|
| 1 | Build the runner and the blind rating sheet | free |
| 2 | Test: briefs 1 to 3, both versions = 6 clips and 3 rewrites | about $1.20 |
| 3 | Check prompts, clips and real charges | free |
| 4 | Remaining 54 clips | rest of the estimate |
| 5 | Rating pack for the Client; results table once ratings are back | free |

## Approval needed from the Client

1. Axis 3 budget of up to $15 (spend to date on all tests: $87.79).
2. Briefs in English, so that rewriting is not mixed up with translation.
3. The rewriting model (Gemini Flash) and the fixed instruction.
