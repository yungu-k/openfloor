/* 접촉판 — 프레임 폴더에서 start..end 를 step 간격으로 뽑아 축소해 한 장에 격자로 놓는다(눈으로 시간순을 보기 위한 것)
 * 사용: node contact.cjs <폴더> <start> <end> <step> [cols=4] [scale=0.5] [출력=_contact.png] */
const { PNG } = require("pngjs"); const fs = require("fs"), path = require("path");
const [DIR, S, E, ST] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5]];
const COLS = +(process.argv[6] || 4), SC = +(process.argv[7] || 0.5), OUT = process.argv[8] || path.join(DIR, `_contact-${S}-${E}.png`);
const idx = []; for (let i = S; i <= E; i += ST) idx.push(i);
const first = PNG.sync.read(fs.readFileSync(path.join(DIR, `f${String(S).padStart(3, "0")}.png`)));
const tw = Math.round(first.width * SC), th = Math.round(first.height * SC), rows = Math.ceil(idx.length / COLS), PAD = 6, LBL = 14;
const out = new PNG({ width: COLS * (tw + PAD) + PAD, height: rows * (th + PAD + LBL) + PAD });
out.data.fill(90);
// 라벨은 글자 대신 **눈금**: 프레임 번호를 3px 점 묶음(십의 자리 흰 점 n개 · 일의 자리 회색 점 n개)으로 찍는다 — 폰트 없이
idx.forEach((fi, k) => {
  const png = PNG.sync.read(fs.readFileSync(path.join(DIR, `f${String(fi).padStart(3, "0")}.png`)));
  const cx = PAD + (k % COLS) * (tw + PAD), cy = PAD + Math.floor(k / COLS) * (th + PAD + LBL) + LBL;
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const sx = Math.min(png.width - 1, Math.round(x / SC)), sy = Math.min(png.height - 1, Math.round(y / SC));
    const s = (sy * png.width + sx) * 4, d = ((cy + y) * out.width + cx + x) * 4;
    out.data[d] = png.data[s]; out.data[d + 1] = png.data[s + 1]; out.data[d + 2] = png.data[s + 2]; out.data[d + 3] = 255;
  }
  const tens = Math.floor(fi / 10), ones = fi % 10;
  const dot = (x0, v) => { for (let yy = 0; yy < 4; yy++) for (let xx = 0; xx < 4; xx++) { const d = ((cy - LBL + 4 + yy) * out.width + x0 + xx) * 4; out.data[d] = out.data[d + 1] = out.data[d + 2] = v; } };
  for (let t = 0; t < tens; t++) dot(cx + t * 6, 255);
  for (let o = 0; o < ones; o++) dot(cx + tens * 6 + 8 + o * 6, 170);
});
fs.writeFileSync(OUT, PNG.sync.write(out)); console.log(OUT, out.width + "x" + out.height, "frames", idx.join(","));
