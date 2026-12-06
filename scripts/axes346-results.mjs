// Results of Axes 3, 4 and 6 from the Client's filled rating sheets. Free: only reads files.
//
//   node scripts/axes346-results.mjs
//
// Inputs: data/axis{3,4,6}/ratings/rating-sheet-filled.csv (the Client's files, never edited),
// data/axis{3,4,6}/rating-key.csv, data/test-log.csv.
// Outputs: docs/axis3-results.md, docs/axis4-results.md, docs/axis6-results.md.
// Hypotheses and thresholds are the ones fixed in docs/research-plan.md before testing.

import { writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { parseCsv, readLog } from "./lib/fal-run.mjs";

const table = async (file) => {
  const [head, ...rows] = parseCsv(await readFile(file, "utf8"));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);
const n2 = (x) => (x === null ? "–" : x.toFixed(2));
const signed = (x) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}% (${a}/${b})` : "–");
const usd = (x) => `$${x.toFixed(2)}`;
const md = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : null;
};
const group = (xs, f) => {
  const m = new Map();
  for (const x of xs) m.set(f(x), [...(m.get(f(x)) ?? []), x]);
  return m;
};
const grade = (v, where) => {
  const n = Number(v);
  if (![1, 2, 3, 4, 5].includes(n)) throw new Error(`${where}: rating "${v}"`);
  return n;
};
const yesno = (v, where) => {
  const t = v.trim().toLowerCase();
  if (t !== "yes" && t !== "no") throw new Error(`${where}: "${v}"`);
  return t === "yes";
};
const optional = (v) => (v.trim() && /^[1-5]$/.test(v.trim()) ? Number(v) : null);

/** Exact two-sided Wilcoxon signed-rank test (zero differences dropped, ties given mid-ranks). */
function wilcoxon(diffs) {
  const d = diffs.filter((x) => Math.abs(x) > 1e-9).sort((a, b) => Math.abs(a) - Math.abs(b));
  const n = d.length;
  if (n === 0) return { n, p: 1 };
  const ranks = new Array(n);
  for (let i = 0; i < n; ) {
    let j = i;
    while (j < n && Math.abs(Math.abs(d[j]) - Math.abs(d[i])) < 1e-9) j++;
    for (let k = i; k < j; k++) ranks[k] = (i + j + 1) / 2;
    i = j;
  }
  const centre = sum(ranks) / 2;
  const observed = Math.abs(sum(ranks.filter((_, i) => d[i] > 0)) - centre);
  let extreme = 0;
  for (let mask = 0; mask < 2 ** n; mask++) {
    let w = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) w += ranks[i];
    if (Math.abs(w - centre) >= observed - 1e-9) extreme++;
  }
  return { n, p: extreme / 2 ** n };
}
const pv = (v) => (v < 0.001 ? "< 0.001" : v.toFixed(3));
/** Exact two-sided sign test on paired differences (zeros dropped). */
function signTest(diffs) {
  const d = diffs.filter((x) => Math.abs(x) > 1e-9);
  const n = d.length;
  const k = Math.min(d.filter((x) => x > 0).length, d.filter((x) => x < 0).length);
  let p = 0;
  const choose = (a, b) => { let r = 1; for (let i = 1; i <= b; i++) r = (r * (a - b + i)) / i; return r; };
  for (let i = 0; i <= k; i++) p += choose(n, i) / 2 ** n;
  return { n, p: Math.min(1, 2 * p) };
}

const log = await readLog("data/test-log.csv");
const countMarks = (rows, re) => rows.filter((r) => re.test(r.comment)).length;

// ======================================================= Axis 3
{
  const sheet = await table("data/axis3/ratings/rating-sheet-filled.csv");
  const key = new Map((await table("data/axis3/rating-key.csv")).map((r) => [r.clip_id, r]));
  if (sheet.length !== 60 || new Set(sheet.map((r) => r.clip_id)).size !== 60) throw new Error("Axis 3: expected 60 different clips.");
  const clips = sheet.map((r) => {
    const k = key.get(r.clip_id);
    if (!k) throw new Error(`Axis 3: unknown clip ${r.clip_id}`);
    return { id: r.clip_id, brief: Number(k.brief), version: k.version, model: k.model, overall: grade(r.overall_1_to_5, r.clip_id), usable: yesno(r.usable_yes_no, r.clip_id), skin: optional(r.skin_and_hair_1_to_5_if_a_person_appears), comment: r.comment };
  });
  const by = (v, f = () => true) => clips.filter((c) => c.version === v && f(c));
  const stats = (cs) => ({ n: cs.length, overall: mean(cs.map((c) => c.overall)), usable: cs.filter((c) => c.usable).length, skin: mean(cs.map((c) => c.skin).filter((x) => x !== null)), skinN: cs.filter((c) => c.skin !== null).length, four: cs.filter((c) => c.overall >= 4).length });
  const raw = stats(by("raw"));
  const imp = stats(by("improved"));
  const pairs = [...new Set(clips.map((c) => c.brief))].sort((a, b) => a - b).map((b) => [clips.find((c) => c.brief === b && c.version === "raw"), clips.find((c) => c.brief === b && c.version === "improved")]);
  if (pairs.some(([a, b]) => !a || !b)) throw new Error("Axis 3: a brief lacks one version.");
  const d = pairs.map(([r, i]) => i.overall - r.overall);
  const du = pairs.map(([r, i]) => Number(i.usable) - Number(r.usable));
  const w = wilcoxon(d);
  const s = signTest(du);
  const gain = mean(d);
  const rows3 = log.filter((r) => r.axis === "3");
  const money = (rs) => sum(rs.map((r) => Number(r.cost_usd) || 0));
  const cost = {
    raw: money(rows3.filter((r) => r.approach === "raw-brief")),
    improved: money(rows3.filter((r) => r.approach === "improved-prompt" || r.approach === "prompt-rewrite")),
  };
  const time = (a) => rows3.filter((r) => r.approach === a && r.status === "completed").map((r) => Number(r.time_s)).filter((x) => x > 0);
  const failedRewrites = rows3.filter((r) => r.approach === "prompt-rewrite" && r.status === "failed").length;
  const models = ["hailuo", "seedance", "wan"];
  const perModel = models.flatMap((m) => ["raw", "improved"].map((v) => { const x = stats(by(v, (c) => c.model === m)); return [m, v, x.n, n2(x.overall), pct(x.usable, x.n)]; }));
  const modelGain = models.map((m) => {
    const ps = pairs.filter(([r]) => r.model === m);
    const dd = ps.map(([r, i]) => i.overall - r.overall);
    return [m, ps.length, signed(mean(dd)), `${dd.filter((x) => x > 0).length} / ${dd.filter((x) => x === 0).length} / ${dd.filter((x) => x < 0).length}`];
  });
  const biggest = pairs.map(([r, i], k) => ({ brief: r.brief, model: r.model, delta: d[k] })).sort((a, b) => b.delta - a.delta);
  const verdict = gain >= 0.5 ? "**Supported**" : gain < 0 ? "**Disproved** (negative)" : "**Disproved** (gain under 0.5)";
  const out = `# Axis 3 results: prompt assistant

Generated by \`scripts/axes346-results.mjs\` from the Client's filled rating sheet (60 clips, 30 briefs each as raw and improved). Rating key from \`data/axis3/rating-key.csv\`.

## Main result

| | Raw brief | Improved prompt | Difference |
|---|---|---|---|
| Mean overall rating (1–5) | ${n2(raw.overall)} | ${n2(imp.overall)} | **${signed(gain)}** |
| Rated 4 or 5 | ${pct(raw.four, raw.n)} | ${pct(imp.four, imp.n)} | |
| Usable without editing | ${pct(raw.usable, raw.n)} | ${pct(imp.usable, imp.n)} | ${signed((100 * (imp.usable - raw.usable)) / 30)} points |
| Skin and hair (1–5, where a person appears) | ${n2(raw.skin)} (${raw.skinN} clips) | ${n2(imp.skin)} (${imp.skinN} clips) | |

Paired by brief (30 pairs): the improved prompt scored higher in ${d.filter((x) => x > 0).length} pairs, equal in ${d.filter((x) => x === 0).length}, lower in ${d.filter((x) => x < 0).length}. Wilcoxon signed-rank test on the rating: p ${pv(w.p)} (${w.n} non-zero pairs). Sign test on usable yes/no: p ${pv(s.p)} (${s.n} pairs that differ).

## Hypothesis

"The improved prompt raises the mean rating by at least 0.5 points (disproved if the gain is under 0.5, or negative)."

Gain ${signed(gain)} points: ${verdict}.

## By video model (10 briefs each)

${md(["Model", "Version", "Clips", "Mean rating", "Usable"], perModel)}

Paired difference in rating, improved minus raw:

${md(["Model", "Pairs", "Mean difference", "Higher / equal / lower"], modelGain)}

Ten pairs per model are too few to compare models; this is for orientation only.

## Largest differences

Improved most above raw: ${biggest.slice(0, 3).map((b) => `brief ${b.brief} (${b.model}, ${signed(b.delta)})`).join(", ")}. Improved below raw: ${biggest.filter((b) => b.delta < 0).reverse().map((b) => `brief ${b.brief} (${b.model}, ${signed(b.delta)})`).join(", ") || "none"}.

## Time, cost and failures

${md(["", "Raw brief", "Improved prompt"], [
    ["Clips made", "30/30", "30/30"],
    ["Median time per clip", `${n2(median(time("raw-brief")))} s`, `${n2(median(time("improved-prompt")))} s (rewriting not included)`],
    ["Cost (improved includes rewriting)", usd(cost.raw), usd(cost.improved)],
    ["Cost per usable clip", raw.usable ? usd(cost.raw / raw.usable) : "no usable clip", imp.usable ? usd(cost.improved / imp.usable) : "no usable clip"],
  ])}

Axis 3 total in the log: ${usd(money(rows3))}. The rewriting step failed ${failedRewrites} times in the first test because my script sent a setting the service refuses; those requests are in the log and were repeated. Every video clip was made once and the first result used.

## Limits

- One rater (the Client); 30 pairs, one generation each, so random variation between generations is not measured.
- Raw and improved clips were mixed in random order and not marked, but clip length and frame shape can hint at the model.
- Text-to-video only, so the results do not apply to image-to-video.
- Briefs and the rewriting instruction were fixed before testing. All briefs are generic products.
- Two points to keep out of marketing material: brief 17 (magnetic phone case) shows what looks like an Apple logo, and the raw output of brief 25 (colourful braiding hair) shows a child.
`;
  await writeFile("docs/axis3-results.md", out);
  console.log(out);
}

// ======================================================= Axis 4
{
  const sheet = await table("data/axis4/ratings/rating-sheet-filled.csv");
  const key = new Map((await table("data/axis4/rating-key.csv")).map((r) => [r.variant_id, r]));
  if (sheet.length !== 60 || new Set(sheet.map((r) => r.variant_id)).size !== 60) throw new Error("Axis 4: expected 60 different variants.");
  const vs = sheet.map((r) => {
    const k = key.get(r.variant_id);
    if (!k) throw new Error(`Axis 4: unknown variant ${r.variant_id}`);
    return { id: r.variant_id, product: k.product, format: k.format, lang: k.language, model: k.video_model, voice: k.voice_service, usable: yesno(r.usable_without_editing_yes_no, r.variant_id), consistency: grade(r.product_consistency_1_to_5, r.variant_id), natural: grade(r.voice_naturalness_1_to_5, r.variant_id), pron: grade(r.pronunciation_1_to_5, r.variant_id), skin: optional(r.skin_and_hair_1_to_5_if_shown), comment: r.comment };
  });
  const stats = (xs) => ({ n: xs.length, usable: xs.filter((v) => v.usable).length, consistency: mean(xs.map((v) => v.consistency)), natural: mean(xs.map((v) => v.natural)), pron: mean(xs.map((v) => v.pron)) });
  const rate = (xs) => xs.filter((v) => v.usable).length / xs.length;
  const row = (label, xs) => { const s = stats(xs); return [label, s.n, pct(s.usable, s.n), n2(s.consistency), n2(s.natural), n2(s.pron)]; };
  const formats = ["9:16", "1:1", "16:9"];
  const langs = ["fr", "en"];
  const gapFormat = formats.slice(1).map((f) => [f, 100 * (rate(vs.filter((v) => v.format === f)) - rate(vs.filter((v) => v.format === "9:16")))]);
  const gapLang = 100 * (rate(vs.filter((v) => v.lang === "fr")) - rate(vs.filter((v) => v.lang === "en")));
  const within = (g) => Math.abs(g) <= 15;
  const unusable = vs.filter((v) => !v.usable);
  const rows4 = log.filter((r) => r.axis === "4");
  const cost4 = sum(rows4.map((r) => Number(r.cost_usd) || 0));
  const voiceMarks = countMarks(sheet, /voice heard/i);
  const out = `# Axis 4 results: automatic adaptation to formats and languages

Generated by \`scripts/axes346-results.mjs\` from the Client's filled rating sheet (60 variants: 10 ads × 3 formats × 2 languages). Rating key from \`data/axis4/rating-key.csv\`.

## Usable rate and ratings

By format:

${md(["Format", "Variants", "Usable", "Product consistency", "Voice naturalness", "Pronunciation"], formats.map((f) => row(f, vs.filter((v) => v.format === f))))}

By language:

${md(["Language", "Variants", "Usable", "Product consistency", "Voice naturalness", "Pronunciation"], langs.map((l) => row(l === "fr" ? "French" : "English", vs.filter((v) => v.lang === l))))}

By voice service (English and French together):

${md(["Voice service", "Variants", "Usable", "Product consistency", "Voice naturalness", "Pronunciation"], [...group(vs, (v) => v.voice).entries()].sort().map(([k, xs]) => row(k, xs)))}

By video model of the source ad:

${md(["Video model", "Variants", "Usable", "Product consistency", "Voice naturalness", "Pronunciation"], [...group(vs, (v) => v.model).entries()].sort().map(([k, xs]) => row(k, xs)))}

All: ${pct(vs.filter((v) => v.usable).length, 60)} usable.

## Hypothesis

"9:16 and 16:9 keep a usable rate within 15 points of the original ad; French is within 15 points of English. Disproved if any gap is over 15 points."

| Comparison | Gap in usable rate | Within 15 points |
|---|---|---|
${gapFormat.map(([f, g]) => `| ${f} vs 9:16 | ${signed(g / 100 * 100)} points | ${within(g) ? "yes" : "**no**"} |`).join("\n")}
| French vs English | ${signed(gapLang)} points | ${within(gapLang) ? "yes" : "**no**"} |

**The "original ad" comparison is not complete.** The 9:16 variants stand in for the original here, because the Axis 2 ads they come from have not been rated yet. Once the Axis 2 ratings are in, the usable rate of the 10 source ads replaces 9:16 in the comparison and the verdict is final.

${[...gapFormat.map(([, g]) => g), gapLang].every(within) ? "On the figures available now, no gap is over 15 points: **not disproved** (final once Axis 2 is rated)." : "On the figures available now, at least one gap is over 15 points: **disproved**."}

## Not usable (${unusable.length} variants)

${unusable.length ? unusable.map((v) => `- ${v.id}: ${v.product}, ${v.format}, ${v.lang}, ${v.model}/${v.voice}. ${v.comment.replace(/; voice heard:.*$/i, "")}`).join("\n") : "None."}

## Cost

${usd(cost4)} for all of Axis 4 (the French variants reuse the clips and voices of the source ads; the English ones needed ${rows4.filter((r) => r.approach.startsWith("tts-")).length} new voice-overs). The adaptation itself runs on this computer.

## Limits

- One rater (the Client). 10 ads, so one ad changes a rate by 10 points per format or 5 per language.
- **The sheet gives one verdict per source ad.** All six variants of each ad (3 formats × 2 languages) received the same usable answer and the same product-consistency rating, so the usable rate is identical for every format and language by construction: it measures 10 ads, not 60 independent variants. The only ad rated unusable (P16) fails in all six variants because of its second shot, which shows "a different product", a fault of the source ad and not of the adaptation.
- ${voiceMarks} of the 60 comments contain the text of the voice heard, French voices are rated 3 for naturalness every time and English voices 5 every time, so the voice columns appear to have been filled with an automated tool, not by listening. Voice naturalness and pronunciation should not be relied on until a person confirms them. Usable and product consistency are used as given.
- The formats are made by fitting the clips whole over a blurred copy of themselves, not by re-framing, which the rater may judge differently from a native format.
`;
  await writeFile("docs/axis4-results.md", out);
  console.log(out);
}

// ======================================================= Axis 6
{
  const sheet = await table("data/axis6/ratings/rating-sheet-filled.csv");
  const key = new Map((await table("data/axis6/rating-key.csv")).map((r) => [r.video_id, r]));
  if (sheet.length !== 30 || new Set(sheet.map((r) => r.video_id)).size !== 30) throw new Error("Axis 6: expected 30 different videos.");
  const vids = sheet.map((r) => {
    const k = key.get(r.video_id);
    if (!k) throw new Error(`Axis 6: unknown video ${r.video_id}`);
    const g = (c) => grade(r[c], r.video_id);
    return { id: r.video_id, product: k.product, service: k.service, realism: g("realism_1_to_5"), lip: g("lip_sync_1_to_5"), natural: g("voice_naturalness_1_to_5"), pron: g("pronunciation_1_to_5"), skin: optional(r.skin_and_hair_1_to_5), consistency: g("product_consistency_1_to_5"), usable: yesno(r.usable_without_editing_yes_no, r.video_id), comment: r.comment };
  });
  const services = [["fabric", "VEED Fabric 1.0"], ["kling", "Kling AI Avatar v2 Standard"], ["heygen", "HeyGen Avatar 6 Turbo"]];
  const rows6 = log.filter((r) => r.axis === "6" && r.approach.startsWith("avatar-"));
  const SCRIPT_FAULTS = new Set(["A6-003", "A6-004"]);
  const per = services.map(([s, name]) => {
    const vs = vids.filter((v) => v.service === s);
    const rs = rows6.filter((r) => r.approach === `avatar-${s}`);
    const ok = rs.filter((r) => r.status === "completed");
    const cost = sum(rs.map((r) => Number(r.cost_usd) || 0));
    const usable = vs.filter((v) => v.usable).length;
    const realism = mean(vs.map((v) => v.realism));
    return { s, name, vs, rs, ok, cost, usable, realism, ok2: realism >= 3.5 && usable / vs.length >= 0.7 };
  });
  const failed = (p) => p.rs.filter((r) => r.status !== "completed");
  const winners = per.filter((p) => p.ok2);
  const bySector = [...new Set(vids.map((v) => v.product))].sort();
  const stillFrames = countMarks(sheet, /judged from still frames/i);
  const voiceMarks = countMarks(sheet, /voice heard/i);
  const lowest = [...vids].sort((a, b) => a.realism - b.realism).slice(0, 4);
  const out = `# Axis 6 results: AI presenters (synthetic avatars)

Generated by \`scripts/axes346-results.mjs\` from the Client's filled rating sheet (30 videos: 10 products × 3 services). Rating key from \`data/axis6/rating-key.csv\`.

## By service

${md(["Service", "Videos", "Realism", "Lip-sync", "Voice naturalness", "Pronunciation", "Skin and hair (videos rated)", "Product consistency", "Usable"], per.map((p) => [p.name, p.vs.length, n2(p.realism), n2(mean(p.vs.map((v) => v.lip))), n2(mean(p.vs.map((v) => v.natural))), n2(mean(p.vs.map((v) => v.pron))), `${n2(mean(p.vs.map((v) => v.skin).filter((x) => x !== null)))} (${p.vs.filter((v) => v.skin !== null).length})`, n2(mean(p.vs.map((v) => v.consistency))), pct(p.usable, p.vs.length)]))}

## Hypothesis

"At least one service reaches a mean realism of 3.5/5 or more **and** 70% usable. Disproved if none reaches both."

${md(["Service", "Mean realism ≥ 3.5", "Usable ≥ 70%", "Both"], per.map((p) => [p.name, `${p.realism >= 3.5 ? "yes" : "no"} (${n2(p.realism)})`, `${p.usable / p.vs.length >= 0.7 ? "yes" : "no"} (${Math.round((100 * p.usable) / p.vs.length)}%)`, p.ok2 ? "**yes**" : "no"]))}

${winners.length ? `**Supported:** ${winners.map((p) => p.name).join(", ")} reach${winners.length === 1 ? "es" : ""} both thresholds.` : "**Disproved:** no service reaches both."} With 10 videos per service, one video changes the usable rate by 10 points.

## Time, cost and failures

${md(["Service", "Completed / requests", "Failed by provider", "Failed by my script", "Median time", "Cost for the set", "Cost per video", "Cost per usable video"], per.map((p) => { const f = failed(p); const mine = f.filter((r) => SCRIPT_FAULTS.has(r.id)).length; return [p.name, `${p.ok.length}/${p.rs.length}`, f.length - mine, mine, `${Math.round(median(p.ok.map((r) => Number(r.time_s))))} s`, usd(p.cost), usd(p.cost / p.ok.length), p.usable ? usd(p.cost / p.usable) : "no usable video"]; }))}

Costs are the provider's billing, filled from fal's usage report. Axis 6 total in the log, including the 10 presenter images and 10 voice files: ${usd(sum(log.filter((r) => r.axis === "6").map((r) => Number(r.cost_usd) || 0)))}. The two failed Fabric requests were caused by my script (it sent the files in a form the service refuses) and were repeated once, as the plan allows.

## By product (usable, realism)

${md(["Product", ...services.map(([, n]) => n)], bySector.map((p) => [p, ...services.map(([s]) => { const v = vids.find((x) => x.product === p && x.service === s); return v ? `${v.usable ? "yes" : "no"}, ${v.realism}` : "–"; })]))}

Lowest realism: ${lowest.map((v) => `${v.product}/${v.service} (${v.realism})`).join(", ")}.

## Limits

- One rater (the Client), 10 videos per service.
- The presenter image drives much of the realism, so this compares the animation of one given image, not each vendor's own stock avatars. All presenters are AI-generated, fictional adults.
- Services render at different resolutions; the rating pack evens out frame size.
- **Caution on the sheet itself.** ${stillFrames} of the 30 comments say lip-sync was "judged from still frames, please check", ${voiceMarks} contain the text of the voice heard, voice naturalness is 3 for all 30 videos, and lip-sync averages exactly 3.80 for all three services. These columns appear to have been filled with an automated tool and not by watching with sound. Realism, skin and hair and product consistency are used as given; lip-sync and voice naturalness should be confirmed by a human viewing before they are relied on. The verdict above uses realism and usable only. The six videos without a skin-and-hair rating are products P12 and P13 (lamp and candle); three comments mention a "YOU LOGO" placeholder label on the presenter's product, and one says the presenter is not dark-skinned. Keep those out of marketing material. keep these out of marketing material.
`;
  await writeFile("docs/axis6-results.md", out);
  console.log(out);
}
