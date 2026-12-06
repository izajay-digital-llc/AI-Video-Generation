# Research Plan (WP1) — AI Video Generation for Advertising

**Client:** IzaJay Digital L.L.C-FZ · **Contractor:** Opeoluwa Lanre (Horpschenzy) · **Date:** 1 December 2026
**Status:** sent before any experiment is run. Items marked *(to confirm)* are fixed at the first run and recorded in the test log.

## 1. Objective and research questions

Measure, with logged results, how far current low-cost AI video models can produce reliable, cheap advertising videos for e-commerce products, and whether consumers accept them. Every approach is compared with the baseline (the model used on its own). A well-tested approach that fails is a valid result and will be reported.

| Axis | Question |
|---|---|
| 1 | Which technique and model keep the same product identical across the shots of one ad? |
| 2 | Can a 6–8 s ad of 2–3 shots be produced automatically from a real product page with little or no editing? |
| 3 | Does automatic prompt improvement measurably raise quality and usable rate? |
| 4 | Can ads be adapted automatically to 9:16, 1:1, 16:9 and to French and English? |
| 5 | Can unusable videos be detected automatically, and how well does that agree with human ratings? |
| 6 | Which synthetic-avatar service gives realistic, usable presentations, at what cost? |
| 7 | Can one ad per product be generated reliably for a 50-product catalogue in one batch? |
| 8 | Do consumers prefer the AI ads to classic creatives, and do they raise purchase intent? |
| 9 | Can merchants get a usable ad by themselves, how fast, and what would they pay? |
| 10 | What are the real cost per usable video, speed and failure rate versus commercial tools? |

## 2. Hypotheses (what I expect, and what would disprove it)

These are expectations written before testing, not results. Thresholds are set now so the outcome cannot be reinterpreted later.

| Axis | Hypothesis | Disproved if |
|---|---|---|
| 1 | The combined method (reference image + fixed keyframes) keeps the product identical in at least 20 percentage points more shots than the baseline. | The gain is under 20 points, or the baseline matches it. |
| 2 | At least 50% of ads are usable without editing in the best pipeline variant. | Under 50% usable. |
| 3 | The improved prompt raises the mean rating by at least 0.5 points (1–5). | Gain under 0.5, or negative. |
| 4 | 9:16 and 16:9 keep a usable rate within 15 points of the original ad; French is within 15 points of English. | Any gap over 15 points. |
| 5 | The automatic checker agrees with human ratings at Cohen's kappa ≥ 0.6 and false-accept rate ≤ 20%. | Kappa under 0.6 or false accepts over 20%. |
| 6 | At least one avatar service reaches a mean realism ≥ 3.5/5 and 70% usable. | No service reaches both. |
| 7 | The 50-product batch completes with ≥ 80% success after automatic retries. | Success under 80%. |
| 8 | Respondents choose the AI ad over the classic ad in more than 50% of pairs (binomial test). | Share not above 50%, or significantly below. |
| 9 | At least 60% of merchants get a usable ad in the 15-minute task. | Under 60% task success. |
| 10 | Cost per usable video from the cheapest model is lower than the lowest-priced reference tool's per-video price. | Higher than every reference tool. |

## 3. Test sets (volumes from Annex A)

| Axis | Inputs | Volume |
|---|---|---|
| 1 | Products 1, 6, 9, 12, 16, 19 (one per sector) × 4 shots × 4 approaches × 3 models | 288 shots |
| 2 | The 20 Client product pages × 3 pipeline variants (script, shots, French voice-over, subtitles, music, edit) | 60 ads |
| 3 | 30 short user briefs × 2 (raw, improved) | 60 clips |
| 4 | 10 Axis 2 ads × 3 formats × 2 languages | 60 variants |
| 5 | All outputs of Axes 1–4, compared with human ratings | no new clips |
| 6 | 3 avatar services × 10 products, in French | 30 videos |
| 7 | 50 products: the 20 Client products plus 30 generic products from the same sectors (listed in the test log) | 50 ads |
| 8 | Products 1, 7, 10, 20: one AI ad (Axis 2) and one classic slideshow each, shown blind to ~200 people | 8 videos |
| 9 | One ~30 min session, 5–8 real merchants provided by the Client | 1 session |
| 10 | 10 repeated runs per video model, plus all runs above; 6 commercial tools | 30 runs |

Inputs: the product photos and texts of the Client's 20 pages. A photo showing a real person's face or a logo/brand name is cropped or replaced by another photo of the same listing. People appearing in videos are synthetic only.

## 4. Models and services

- **Video models (via the Client's fal.ai key):** MiniMax Hailuo (Hailuo 02 Standard is listed on fal), Seedance Lite, Wan, lowest resolution (720p), shortest duration (3–5 s). fal lists several versions of each, with different prices, so the cheapest version of each is chosen and its exact endpoint ID is recorded *(to confirm at first run)*.
- **Text-to-speech (3, French and English), all through the Client's fal.ai key:** ElevenLabs Turbo v2.5 (`fal-ai/elevenlabs/tts/turbo-v2.5`, $0.05 per 1,000 characters); MiniMax Speech-02 HD (`fal-ai/minimax/speech-02-hd`, $0.10 per 1,000 characters); Google Gemini 3.1 Flash TTS (`fal-ai/gemini-3.1-flash-tts`, $0.05 per 1,000 characters, no style prompt, default voice). Three different vendors on one platform; the Client is asked to confirm this counts as three services. Each was run once in French on the same test sentence.
- **Synthetic avatars (3, licensed synthetic only):** *(to confirm; depends on Client accounts)*.
- **Reference tools (6, public pricing):** *(to confirm; chosen from tools with public prices, each with a dated screenshot)*.
- **Music and voice-over:** one royalty-free track (licence recorded in the log) and one French voice-over file, used identically in the AI and classic ads, both at the same loudness (-16 LUFS). Only the visuals differ, so a preference cannot come from the sound.

## 5. Protocol

- **Baseline:** the model alone, text prompt only, default settings, no reference image and no post-processing. Every approach runs on the same products, shots and models.
- **Settings:** fixed per axis and recorded in the test log. Same prompt text for all approaches within one axis; only the tested technique changes.
- **Logging:** one log line per generation, written when it runs: ID, date/time, axis, approach, model, prompt and settings, input, output file, time, cost, status, score. IDs follow `A<axis>-<number>`, for example `A1-001`.
- **Failures:** kept and logged. No result is edited, selected or deleted to improve an approach.
- **Cost:** taken from the provider's billing, not estimated. Retries are counted.
- **Blind rating:** raters see files by random ID only, with no method or model shown.
- **Storage:** all inputs and outputs, named by test ID, in the Client's storage. Code on a dedicated branch of the Client's repository, with dated commits and a README per test.
- **Accounts:** only the Client's accounts and keys. Keys stay in environment variables and never enter git.

## 6. Rating grid (1–5)

| Criterion | 1 | 3 | 5 |
|---|---|---|---|
| Product consistency | Shape, colour or logo clearly changed | Small visible differences | Identical to the reference |
| Usable without editing (yes/no) | Cannot be used as an ad | — | Can be published as is |
| Skin tone and hair rendering | Distorted, unnatural or washed out | Acceptable with visible flaws | Natural, accurate dark skin tones and Afro-textured hair |
| Voice | Robotic or mispronounced | Understandable, slightly artificial | Natural, correct pronunciation |
| Lip-sync | Clearly out of sync | Minor drift | Matches speech |
| Avatar realism | Obviously artificial | Believable at a glance | Looks real |

Per the contract, the Client provides the blind 1–5 ratings for the main measures. Results are reported per sector.

## 7. Measures

- **Consistency (automatic):** cosine similarity between the reference image and frames extracted from the clip *(embedding model to confirm)*; combined with the blind rating.
- **Usable rate:** share of outputs rated usable without editing.
- **Time:** generation seconds per output; mean and maximum.
- **Cost:** per generation, and per usable video = total spend ÷ usable videos.
- **Failure rate:** failed or timed-out jobs ÷ all jobs.
- **Prompt gain (Axis 3):** difference in mean rating and usable rate, paired by brief.
- **Quality check (Axis 5):** agreement with human ratings (Cohen's kappa), false-accept and false-reject rates, cost per check.
- **Consumer panel (Axis 8):** preference per pair, purchase intent and professional look (1–5), with 1–2 attention checks. Respondents failing attention checks are excluded, a rule fixed now. Paired comparisons use a binomial or Wilcoxon test.
- **Merchants (Axis 9):** task success, time to first usable video, satisfaction 1–5, willingness to pay, main problems.

## 8. Schedule, in axis order

Priority from the Client: Axis 2 first, then Axis 8 so the survey can launch early. As set out in the contract, all work packages are dated 1 December 2026, and the work is run in the order below on that date.

| Order | Work | Date |
|---|---|---|
| 1 | Research plan sent (this document) | 1 Dec |
| 2 | Axis 2 pipeline, then the 4 AI and 4 classic videos for Axis 8, Tally survey link to the Client | 1 Dec |
| 3 | WP2: Axes 1 and 3 | 1 Dec |
| 4 | WP3: Axes 4 and 5 | 1 Dec |
| 5 | WP4: Axes 6, 7, 9; Axis 8 analysis once Prolific closes | 1 Dec |
| 6 | WP5: Axis 10, final report, demo, evidence pack | 1 Dec |

A short progress note is sent on the Platform after each axis.
