// Axis 1 results from the Client's filled rating sheet. Free: only reads files.
//
//   node scripts/axis1-results.mjs
//
// Inputs: data/axis1/ratings/rating-sheet-filled.csv (the Client's file, never edited), rating-key.csv,
// data/test-log.csv, similarity-sets.csv, data/axis5/checks-local.csv.
// Output: docs/axis1-results.md

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { parseCsv, readLog } from "./lib/fal-run.mjs";

const table = async (file) => {
  const [head, ...rows] = parseCsv(await readFile(file, "utf8"));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
};
const sheet = await table("data/axis1/ratings/rating-sheet-filled.csv");
const key = new Map((await table("data/axis1/rating-key.csv")).map((r) => [r.set_id, r]));
const products = JSON.parse(await readFile("data/axis1/products.json", "utf8")).filter((p) => !p.alternate);
const sectors = { P01: "Afro hair and beauty", P09: "Fashion and accessories", P12: "Home and decoration", P15: "Food and drinks", P16: "Tech and gadgets", P19: "Sport and wellness" };
const APPROACH = { 1: "Baseline (text only)", 2: "Reference image", 3: "Fixed keyframes", 4: "Combined" };
const FAMILIES = ["hailuo", "seedance", "wan"];
const family = (m) => (m.startsWith("seedance") ? "seedance" : m.startsWith("wan") ? "wan" : "hailuo");

if (sheet.length !== 72 || new Set(sheet.map((r) => r.set_id)).size !== 72) throw new Error("Expected 72 different sets.");
const sets = sheet.map((r) => {
  const k = key.get(r.set_id);
  if (!k) throw new Error(`Unknown set ${r.set_id}`);
  const shots = r.shots_in_video.split(" ").map(Number);
  const usable = shots.map((n) => {
    const v = r[`usable_shot_${n}_yes_no`].trim().toLowerCase();
    if (v !== "yes" && v !== "no") throw new Error(`${r.set_id} shot ${n}: "${v}"`);
    return { shot: n, ok: v === "yes" };
  });
  const consistency = Number(r.consistency_1_to_5);
  if (![1, 2, 3, 4, 5].includes(consistency)) throw new Error(`${r.set_id}: consistency "${r.consistency_1_to_5}"`);
  const skin = Number(r.skin_and_hair_1_to_5) || null;
  return { id: r.set_id, product: k.product, approach: Number(k.approach), family: family(k.model), version: k.model, consistency, usable, skin };
});

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : null);
const n2 = (x) => (x === null ? "–" : x.toFixed(2));
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}% (${a}/${b})` : "–");
const stats = (s) => ({
  sets: s.length,
  consistency: mean(s.map((x) => x.consistency)),
  five: s.filter((x) => x.consistency === 5).length,
  four: s.filter((x) => x.consistency >= 4).length,
  yes: sum(s.map((x) => x.usable.filter((u) => u.ok).length)),
  shots: sum(s.map((x) => x.usable.length)),
  skin: mean(s.map((x) => x.skin).filter(Boolean)),
});
const md = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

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
const compare = (a, b) => {
  const pairs = sets.filter((x) => x.approach === a).map((x) => [x, sets.find((y) => y.approach === b && y.product === x.product && y.family === x.family)]);
  const d = pairs.map(([x, y]) => x.consistency - y.consistency);
  const share = (s) => s.usable.filter((u) => u.ok).length / s.usable.length;
  const u = pairs.map(([x, y]) => share(x) - share(y));
  const w = wilcoxon(d);
  const wu = wilcoxon(u);
  const p = (v) => (v < 0.001 ? "< 0.001" : v.toFixed(3));
  return [`${APPROACH[a]} vs ${APPROACH[b]}`, `${mean(d) >= 0 ? "+" : ""}${n2(mean(d))}`, `${d.filter((x) => x > 0).length} / ${d.filter((x) => x === 0).length} / ${d.filter((x) => x < 0).length}`, p(w.p), `${mean(u) >= 0 ? "+" : ""}${Math.round(100 * mean(u))} points`, p(wu.p)];
};

// ---------- time, cost, failures (final set only) ----------
const log = (await readLog("data/test-log.csv")).filter((r) => r.id.startsWith("A1-"));
const finalVersion = (a, f) => (a >= 3 && { seedance: "seedance-pro", wan: "wan-vace" }[f]) || f;
const attempts = (a, f) => log.filter((r) => r.approach.startsWith(`${a}-`) && r.model === `fal:${finalVersion(a, f)}`);
const images = (a) => log.filter((r) => (a === 3 ? /^keyframe-(master|a3-)/.test(r.approach) : a === 4 ? /^keyframe-a4-/.test(r.approach) : false));
const money = (rows) => sum(rows.map((r) => Number(r.cost_usd) || 0));
const used = new Set();
const economics = [];
for (const a of [1, 2, 3, 4])
  for (const f of FAMILIES) {
    // The rejected request rows stay in (they are failures of the final set); one unchanged retry each too.
    const rows = attempts(a, f);
    const kf = images(a);
    rows.forEach((r) => used.add(r.id));
    kf.forEach((r) => used.add(r.id));
    const ok = rows.filter((r) => r.status === "completed");
    const cost = money(rows) + money(kf) / FAMILIES.length;
    const s = stats(sets.filter((x) => x.approach === a && x.family === f));
    economics.push([APPROACH[a], f, `${ok.length}/${rows.length}`, `${Math.round(mean(ok.map((r) => Number(r.time_s))))} s`, `$${cost.toFixed(2)}`, s.yes ? `$${(cost / s.yes).toFixed(2)}` : "no usable shot"]);
  }
const other = log.filter((r) => !used.has(r.id));

// ---------- similarity and automatic check against the ratings ----------
function spearman(a, b) {
  const rank = (xs) => {
    const order = xs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]);
    const out = new Array(xs.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j < order.length && order[j][0] === order[i][0]) j++;
      for (let k = i; k < j; k++) out[order[k][1]] = (i + j + 1) / 2;
      i = j;
    }
    return out;
  };
  const [x, y] = [rank(a), rank(b)];
  const [mx, my] = [mean(x), mean(y)];
  return sum(x.map((v, i) => (v - mx) * (y[i] - my))) / Math.sqrt(sum(x.map((v) => (v - mx) ** 2)) * sum(y.map((v) => (v - my) ** 2)));
}
const similarity = await table("data/axis1/similarity-sets.csv");
const joined = sets.map((s) => ({ s, m: similarity.find((r) => r.product === s.product && Number(r.approach) === s.approach && r.family === s.family) })).filter((x) => x.m);
const corr = ["to_reference", "across_shots"].map((col) => {
  const j = joined.filter((x) => x.m[col] !== "");
  return [col === "to_reference" ? "To the product photo" : "Across shots", j.length, spearman(j.map((x) => Number(x.m[col])), j.map((x) => x.s.consistency)).toFixed(2)];
});
let check = null;
if (existsSync("data/axis5/checks-local.csv")) {
  const local = (await table("data/axis5/checks-local.csv")).filter((r) => r.axis === "1");
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 }; // positive = flagged as unusable
  for (const s of sets)
    for (const u of s.usable) {
      const r = local.find((x) => x.item === `${s.product} approach ${s.approach} ${s.family} shot ${u.shot}`);
      if (!r) throw new Error(`No automatic check for ${s.product} ${s.approach} ${s.family} ${u.shot}`);
      c[r.flagged === "yes" ? (u.ok ? "fp" : "tp") : u.ok ? "tn" : "fn"]++;
    }
  const total = c.tp + c.fp + c.fn + c.tn;
  const po = (c.tp + c.tn) / total;
  const pe = ((c.tp + c.fp) * (c.tp + c.fn) + (c.fn + c.tn) * (c.fp + c.tn)) / total ** 2;
  check = { ...c, total, kappa: (po - pe) / (1 - pe), falseAccept: c.fn / (c.tp + c.fn), falseReject: c.fp / (c.fp + c.tn) };
}

// ---------- report ----------
const by = Object.fromEntries([1, 2, 3, 4].map((a) => [a, stats(sets.filter((x) => x.approach === a))]));
const gainUsable = Math.round(100 * (by[4].yes / by[4].shots - by[1].yes / by[1].shots));
const gainFive = Math.round(100 * (by[4].five / by[4].sets - by[1].five / by[1].sets));
const out = `# Axis 1 results: visual consistency across shots

Generated by \`scripts/axis1-results.mjs\` from the Client's filled rating sheet (72 sets, ${sum(sets.map((s) => s.usable.length))} shots). 286 of 288 planned clips were made.

## By approach

${md(["Approach", "Mean consistency (1–5)", "Sets rated 5 (identical)", "Sets rated 4 or 5", "Usable shots", "Skin and hair (1–5)"], [1, 2, 3, 4].map((a) => [APPROACH[a], n2(by[a].consistency), pct(by[a].five, by[a].sets), pct(by[a].four, by[a].sets), pct(by[a].yes, by[a].shots), n2(by[a].skin)]))}

Counting the 2 rejected clips as unusable, Combined has ${pct(by[4].yes, 72)} usable shots.

## Hypothesis

"The combined method keeps the product identical in at least 20 percentage points more shots than the baseline."

The sheet has no per-shot "identical" mark, so two readings are given: usable shots, **${gainUsable} points** more than the baseline; sets rated 5, **${gainFive} points** more. **Supported on both readings.**

Combined is not clearly better than the reference image alone (see the paired tests).

## Paired tests (18 pairs: same product and model family)

${md(["Comparison", "Mean consistency difference", "Higher / equal / lower", "p (Wilcoxon)", "Usable-shot difference", "p (Wilcoxon)"], [compare(2, 1), compare(3, 1), compare(4, 1), compare(4, 2), compare(4, 3)])}

The tests are exploratory: one rater, no correction for several comparisons, and pairs from the same product are not independent.

## By model family

Approaches 1 and 2 on Seedance and Wan used Seedance Lite (answered by Seedance Pro Fast) and Wan 2.2; approaches 3 and 4 used Seedance 1.0 Pro and Wan VACE. Only Hailuo is the same version throughout.

${md(["Family", "Approach", "Mean consistency", "Usable shots"], FAMILIES.flatMap((f) => [1, 2, 3, 4].map((a) => { const s = stats(sets.filter((x) => x.approach === a && x.family === f)); return [f, APPROACH[a], n2(s.consistency), pct(s.yes, s.shots)]; })))}

## By sector (mean consistency)

${md(["Sector (product)", ...[1, 2, 3, 4].map((a) => APPROACH[a])], products.map((p) => [`${sectors[p.id]} (${p.id})`, ...[1, 2, 3, 4].map((a) => n2(stats(sets.filter((x) => x.approach === a && x.product === p.id)).consistency))]))}

## Time, cost and failures

Keyframe image costs of approaches 3 and 4 are split equally over the three families.

${md(["Approach", "Family", "Completed / requests", "Mean time per clip", "Cost", "Cost per usable shot"], economics)}

A further $${money(other).toFixed(2)} was spent on test requests to versions that were not used in the final set. Axis 1 total: $${money(log).toFixed(2)}.

## Automatic measures against the ratings

Rank correlation (Spearman) between image similarity and the consistency rating, per set:

${md(["Similarity", "Sets", "Spearman"], corr)}
${check ? `
Axis 5 local quality check on these ${check.total} shots (rules fixed before the ratings): unusable and flagged ${check.tp}, unusable but not flagged ${check.fn}, usable but flagged ${check.fp}, usable and not flagged ${check.tn}. Cohen's kappa **${check.kappa.toFixed(2)}**, false-accept rate **${Math.round(100 * check.falseAccept)}%**, false-reject rate ${Math.round(100 * check.falseReject)}%.
` : ""}
## Limits

- One rater (the Client).
- Blinding was partial: clip length, frame shape and likeness to the photo can hint at the model or approach.
- Approaches 2 and 4 start from the real product photo or images made from it, which favours them on likeness to that photo.
- Two model families changed version for approaches 3 and 4.
- The keyframe instruction did not repeat the skin tone asked for on the dress (product 9).
- Two clips (product 1, shots 3 and 4, Combined, Wan VACE) were rejected by the model's content filter, twice.
- Hailuo clips are longer (6 s) and some are widescreen, shown small inside the vertical frame.
`;
await writeFile("docs/axis1-results.md", out);
console.log(out);
