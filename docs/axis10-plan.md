# Axis 10 plan: cost, speed and reliability benchmark

4 December 2026. Written before any Axis 10 run; approved by the Client the same day, before the paid runs. The Axis 1 ratings and the logged costs of earlier axes were already known when this was written; the Axis 2 ratings were not.

## Question and hypothesis
What are the real cost per usable video, speed and failure rate, compared with commercial tools?
Hypothesis (research plan): cost per usable video from the cheapest model is lower than the lowest-priced reference tool's per-video price. Disproved if it is higher than every reference tool.

## Part A: 30 repeated runs (10 per video model)

| Model | Endpoint (image-to-video) |
|---|---|
| MiniMax Hailuo 02 Standard | `fal-ai/minimax/hailuo-02/standard/image-to-video` |
| Seedance Lite (answered and billed by fal as Seedance Pro Fast) | `fal-ai/bytedance/seedance/v1/lite/image-to-video` |
| Wan 2.2 A14B | `fal-ai/wan/v2.2-a14b/image-to-video` |

- **Same input every time:** the first Axis 2 shot of product P01 (same photo, same prompt), 720p or the model's nearest setting, shortest duration, default seed.
- Each model runs its 10 clips one after another; the three models run side by side.
- **No retries:** each run is made once and a failure counts. If a fault in my own script causes a failure, it is logged, fixed and reported separately.
- **Measures:** failure rate; time from sending the request to having the file (lowest, median, highest); billed cost; similarity of frames to the product photo and its spread; blind Client rating of the 30 clips (usable yes/no, product consistency 1–5).
- **Timing:** Wan 2.2 is due to be removed from fal on 4 January 2027, so these runs should happen before then.

## Part B: all runs from Axes 1–9
From the test log and provider billing, per model and service: number of runs, failures by cause, generation time, total cost and cost per usable output. Failures caused by my scripts are shown separately from provider failures. Trials and reruns stay in the totals and are labelled. Outputs without a human rating count for failure, time and cost, not for cost per usable video.

## Part C: 6 commercial reference tools (public prices only)
Nothing is bought and no account is created. For each tool: dated screenshot of the public price page, cheapest paid plan, what it includes, and these features: product page or photo as input, French voice, avatars, formats (9:16, 1:1, 16:9), watermark, commercial-use terms.

**Choice of tools, fixed now:** the first six in this order that make video ads and show a price publicly on the day of capture: Creatify, Arcads, HeyGen, InVideo AI, Topview, Predis.ai, AdCreative.ai, Zeely. Their prices have not been checked yet. Any tool skipped is listed with the reason.

**Per-video price of a tool:** monthly price of its cheapest paid plan that includes video ads (billed monthly; correction made and approved on 4 December, before any price per video was calculated) divided by the most short video ads that plan allows in a month, converting credits with the tool's published rate. This assumes the whole allowance is used, which favours the tool. Other currencies are converted to US dollars at the rate on the capture date.

## The comparison
- **Main figure:** cost per usable finished ad using the cheapest model (Seedance): the Axis 2 ads built on it, including voice, failures and retries, divided by the number rated usable.
- **Also shown:** cost per usable clip for each model, and cost per ad whether usable or not.
- **Verdict:** supported if our figure is below the lowest tool price; disproved if it is above every tool price; otherwise reported as not supported, with the tools it beats.

## Cost estimate

| Item | Estimate |
|---|---|
| Hailuo, 10 clips | $2.70 |
| Seedance, 10 clips | $1.00 |
| Wan, 10 clips | $2.70 |
| **Total** | **about $6.40**; requested limit **$10** |

About 1 hour of running time. Parts B and C cost nothing.

## After the benchmark
Final report (all measured results including failures, best approach per axis, limits, recommendations and target architecture), recorded demonstration, evidence pack (Annex B) and the disclosure of AI coding assistants used (Section 9).

## Limits
- Repeats use one product and one shot, so they measure variation between runs, not between products.
- One day of timing; provider queues vary.
- Reference tools are not tried, so their quality and usable rate are unknown. Their price per video is not a price per usable video.
- Our costs cover provider billing only, not development, hosting or the time spent rating.

## Needed from the Client
1. Approval of this plan and the $10 limit.
2. Blind ratings of the 30 repeated clips.
3. Provider invoices for the evidence pack.
