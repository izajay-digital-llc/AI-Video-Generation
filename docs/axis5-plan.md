# Axis 5: Automatic quality check (method)

3 December 2026. Written before any of the Client's usability ratings were received. The automatic similarity scores of Axis 1 and sample frames of the outputs had already been looked at.

## Question

Can unusable videos be detected automatically, and how well does that agree with human ratings?

## Inputs

Every output of Axes 1 to 4 (contract, Annex A). Axis 1 counts the final set of clips; Axis 2 counts variants A and B (variant C is added when made); Axis 4 grows when the English variants exist.

## Check 1: local rules (free)

A video is flagged if any of these holds.

| Flag | Rule |
|---|---|
| unreadable | ffmpeg cannot read it |
| black | more than 10% of its length is nearly black |
| frozen | the picture does not change for more than 80% of its length |
| unstable | within a shot, the similarity between the moments at 15% and 85% is below 0.5 |
| unlike-product | mean similarity to the product photo is below 0.3 (only where there is a photo: Axes 1, 2 and 4) |

Similarity is cosine similarity of DINOv2 small embeddings. Shots in an ad are taken as equal slices of its length.

**Known limit:** these rules cannot tell that a video shows the wrong thing, garbled lettering or a distorted detail. Axis 3 has no product photo, so only the first four rules apply there.

## Check 2: vision language model (proposed, paid)

Three frames and the product description or brief are sent to a vision model through fal, with one fixed question: usable as an advertisement without editing, yes or no, and why. Not run yet: needs a budget, a test of its real price, and the instruction fixed before ratings are seen.

## Measures

Against the Client's blind "usable without editing" rating: agreement (Cohen's kappa), false-accept rate (unusable but not flagged), false-reject rate (usable but flagged), and cost per check. Reported for each check alone and combined.

Success threshold set in the research plan: kappa of at least 0.6 and a false-accept rate of at most 20%.

The thresholds above are not tuned on the ratings. If better thresholds are explored afterwards, they are reported separately as exploratory.
