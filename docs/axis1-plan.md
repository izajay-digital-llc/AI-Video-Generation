# Axis 1: Visual consistency across shots (draft plan and cost estimate)

2 December 2026.

**Approved by the Client on 2 December 2026, 4:49 PM** (platform message): "Yes, I confirm all three points. Please proceed with the test and continue if the results are satisfactory, without waiting for further approval." The three points: a budget of up to $70; the four approaches below; product 15 (coffee) replaces product 6. The Client also allowed running generations in parallel.

## Question

Which technique and which model keep the same product identical across the shots of one ad?

## Test set (contract, Annex A)

6 products × 4 shots × 4 approaches × 3 video models = **288 clips**.

| Product | Sector | Reference photo |
|---|---|---|
| 1, short pixie wig | Afro hair and beauty | mannequin, front view |
| 6, satin bonnet | Afro hair and beauty (see note) | cropped mannequin photo |
| 9, long dress | Fashion and accessories | cropped below the face |
| 12, soy candle | Home and decoration | jars with "YOU LOGO" placeholder label |
| 16, wireless earbuds | Tech and gadgets | cropped, open case |
| 19, yoga mat | Sport and wellness | partly unrolled mat |

Note: the research plan says "one per sector", but products 1 and 6 are both hair and beauty, and no food and drinks product is in the list. Replacing product 6 with product 14 or 15 would cover all six sectors. This needs the Client's decision.

The 4 shots are the same for every approach: front view, close-up detail, side or angled view, product in a setting.

## The 4 approaches (proposed definitions, to confirm)

| | Approach | What the model receives |
|---|---|---|
| 1 | Baseline | The shot prompt only |
| 2 | Reference image | The shot prompt and the real product photo as first frame |
| 3 | Fixed keyframes | The shot prompt, a start frame and an end frame, all derived from one generated image of the product (no real photo) |
| 4 | Combined | The shot prompt, a start frame and an end frame, all derived from the real product photo |

Keyframes are made once with an image model and shared by the three video models. Every first result is used; none is picked from several tries.

## Models, settings and cost

Prices read from fal on 2 December 2026. 96 clips per model.

| Model | Clip setting | Per clip | 96 clips | End frame (approaches 3 and 4) |
|---|---|---|---|---|
| MiniMax Hailuo 02 Standard | 6 s (shortest allowed) | $0.27 | $25.92 | supported |
| Seedance Lite | 3 s, 720p | about $0.063 | about $6.05 | **not confirmed**, see risks |
| Wan 2.2 | 3 s (49 frames), 720p | about $0.245 | about $23.50 | supported |
| Keyframe images | about 100 images | about $0.04 | about $4 | |
| **Total** | | | **about $60** | |
| With 15% allowance for retries after technical failures | | | **about $69** | |

The Seedance and Wan 3-second prices are calculated from the billing unit and will be checked against the first real charges. Wan at 5 s would add about $15.

## Risks

1. **Seedance.** fal marks Seedance Lite as deprecated and has been answering with Seedance Pro Fast, which is also marked deprecated and lists no end-frame input. Approaches 3 and 4 may therefore not work on Seedance. The test run checks this. If it fails, another Seedance version or another model needs the Client's written agreement.
2. **Hailuo** cannot make clips shorter than 6 s, and its text-to-video clips are widescreen.
3. **Rating effort.** The Client's blind rating covers 288 clips. Rating each set of 4 shots together gives 72 ratings of consistency.

## Measures

- Blind rating of consistency (1–5) by the Client, on files with random IDs.
- Automatic image similarity between the reference photo and frames from each clip, run locally at no cost. For approach 3 it is also measured against the generated image, since that approach never sees the real photo.
- Skin tone and hair rendering (1–5) where a person or mannequin appears.
- Usable without editing, generation time, cost and failure rate per approach and model.
- Success threshold set in the research plan: the combined approach keeps the product identical in at least 20 percentage points more shots than the baseline.

## Steps

| Step | What | Cost |
|---|---|---|
| 1 | Write the 24 shot prompts, build the runner and the blind rating sheet | free |
| 2 | Test: product 1, one shot, 4 approaches × 3 models = 12 clips | about $2.50 |
| 3 | Check end-frame behaviour and real prices, report back | free |
| 4 | Full run of the remaining 276 clips | rest of the estimate |
| 5 | Similarity scores, blind rating sheet, results table | free |

The best approach then becomes the third version of Axis 2 (20 more ads).

## Approval needed from the Client

1. Axis 1 budget of up to $70 (spend to date on all tests: $23.04).
2. The four approach definitions.
3. Keep product 6, or swap it for a food and drinks product.

## Change during the run (2 December 2026)

- **Test result:** on the planned versions, Seedance Lite (answered by Seedance Pro Fast) ignored the end frame, and Wan 2.2 A14B ignored the start frame. Wan 2.2 Turbo also ignored the start frame.
- **Replacements for approaches 3 and 4:** Seedance 1.0 Pro and Wan VACE 14B, both of which followed both frames in a 2-clip test each. Approaches 1 and 2 on these two families use the originally planned versions, so only Hailuo compares all four approaches on one version. The report must say so.
- **Agreement:** the Contractor reported on 2 December 2026 that the Client agreed to these replacements. Keep the Client's message with the evidence pack.
