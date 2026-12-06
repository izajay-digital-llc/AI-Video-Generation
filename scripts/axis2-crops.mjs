// Axis 2 input crops: removes faces, logos, watermarks and marketing text from listing photos
// (research plan, "Inputs"). Originals are never changed. Free: runs ffmpeg locally.
//   node scripts/axis2-crops.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";

const SRC = "data/axis2/photos";
const OUT = `${SRC}/crops`;
/** name: [source photo, width, height, x, y] in source pixels */
const CROPS = {
  "P02-a": ["P02-2", 760, 800, 100, 160],
  "P02-b": ["P02-1", 760, 820, 100, 140],
  "P03-a": ["P03-1", 380, 760, 420, 40],
  "P03-b": ["P03-1", 400, 600, 0, 200],
  "P04-a": ["P04-4", 880, 480, 40, 40],
  "P04-b": ["P04-5", 330, 330, 197, 0],
  "P05-a": ["P05-2", 740, 560, 110, 20],
  "P05-b": ["P05-3", 400, 960, 330, 0],
  "P06-a": ["P06-1", 500, 900, 20, 20],
  "P06-b": ["P06-1", 360, 360, 550, 0],
  "P08-a": ["P08-6", 300, 560, 90, 100],
  "P08-b": ["P08-4", 330, 660, 440, 125],
  "P09-a": ["P09-6", 760, 720, 100, 220],
  "P09-b": ["P09-6", 480, 480, 240, 380],
  "P11-a": ["P11-2", 560, 400, 150, 30],
  "P11-b": ["P11-2", 318, 360, 192, 420],
  "P16-a": ["P16-4", 600, 520, 180, 335],
  "P16-b": ["P16-6", 760, 440, 200, 140],
  "P17-a": ["P17-1", 370, 540, 490, 200],
  "P17-b": ["P17-4", 800, 340, 80, 600],
  "P18-a": ["P18-1", 880, 590, 40, 190],
  "P18-b": ["P18-4", 480, 760, 100, 190],
  "P19-b": ["P19-5", 700, 580, 20, 220],
};

mkdirSync(OUT, { recursive: true });
const files = readdirSync(SRC);
for (const [name, [src, w, h, x, y]] of Object.entries(CROPS)) {
  const file = files.find((f) => f.startsWith(`${src}.`));
  if (!file) throw new Error(`Missing photo ${src}`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", `${SRC}/${file}`, "-vf", `crop=${w}:${h}:${x}:${y}`, "-q:v", "2", `${OUT}/${name}.jpg`]);
}
console.log(`${Object.keys(CROPS).length} crops written to ${OUT}`);
