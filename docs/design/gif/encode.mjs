/* GIF 2단계 — PNG 프레임 → GIF (순수 JS, ffmpeg 불요)
 * 사용: node encode.mjs [출력파일] [배율] [자를높이]
 */
import fs from "fs";
import { PNG } from "pngjs";
import gifenc from "gifenc";
const { GIFEncoder, quantize, applyPalette } = gifenc;

const DIR = process.env.GIF_FRAMES_DIR || "./frames";   // v4 는 frames-v4 (옛 frames 는 그대로 둔다)
const OUT = process.argv[2] || "openfloor.gif";
const SCALE = Number(process.argv[3] || 0.62);
const CROP_H = Number(process.argv[4] || 800);   // 위에서부터 이만큼만 (방 그리드)
const COLORS = Number(process.argv[5] || 128);
const DELAY = Number(process.env.GIF_DELAY || 125);                                 // ms/frame

const MAX = Number(process.argv[6] || 0);
let files = fs.readdirSync(DIR).filter(f => /^f\d+\.png$/.test(f)).sort();
const START = Number(process.env.GIF_START || 0);
files = files.slice(START);
if (MAX && files.length > MAX) files = files.slice(0, MAX);
if (!files.length) { console.error("프레임이 없다"); process.exit(1); }

const first = PNG.sync.read(fs.readFileSync(`${DIR}/${files[0]}`));
const srcH = Math.min(CROP_H, first.height);
const W = Math.round(first.width * SCALE), H = Math.round(srcH * SCALE);
console.log(`원본 ${first.width}x${first.height} → 자름 ${first.width}x${srcH} → 출력 ${W}x${H}, ${files.length}프레임`);

const enc = GIFEncoder();
for (const [i, f] of files.entries()) {
  const png = PNG.sync.read(fs.readFileSync(`${DIR}/${f}`));
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(srcH - 1, Math.round(y / SCALE));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(png.width - 1, Math.round(x / SCALE));
      const s = (sy * png.width + sx) * 4, d = (y * W + x) * 4;
      out[d] = png.data[s]; out[d + 1] = png.data[s + 1]; out[d + 2] = png.data[s + 2]; out[d + 3] = 255;
    }
  }
  const palette = quantize(out, COLORS, { format: "rgb444" });
  const index = applyPalette(out, palette, "rgb444");
  enc.writeFrame(index, W, H, { palette, delay: DELAY, transparent: false });
  if (i % 20 === 0) process.stdout.write(`.${i}`);
}
enc.finish();
fs.writeFileSync(OUT, Buffer.from(enc.bytes()));
console.log(`\n${OUT} — ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(2)} MB`);
