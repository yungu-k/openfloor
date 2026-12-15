/* GIF 최종물 검사 — 파일 자체를 읽어 치수·프레임 수·지연·팔레트 크기를 센다(인코더 출력 문구를 안 믿는다)
 * 사용: node gifinfo.cjs <파일.gif>   → JSON 한 줄. 프레임 0 이면 종료 1 */
const fs = require("fs");
const f = process.argv[2]; if (!f) { console.error("파일?"); process.exit(2); }
const b = fs.readFileSync(f);
if (b.toString("latin1", 0, 6) !== "GIF89a" && b.toString("latin1", 0, 6) !== "GIF87a") { console.error("GIF 가 아니다"); process.exit(1); }
const W = b.readUInt16LE(6), H = b.readUInt16LE(8), pf = b[10];
let p = 13; if (pf & 0x80) p += 3 * (1 << ((pf & 7) + 1));
const skipSub = () => { while (b[p] !== 0) p += b[p] + 1; p++; };
let frames = 0, delays = [], pal = new Set();
while (p < b.length) {
  const t = b[p++];
  if (t === 0x3B) break;
  if (t === 0x21) { const lbl = b[p++]; if (lbl === 0xF9) { delays.push(b.readUInt16LE(p + 2) * 10); } skipSub(); continue; }
  if (t === 0x2C) { const lf = b[p + 8]; p += 9; if (lf & 0x80) { const n = 1 << ((lf & 7) + 1); pal.add(n); p += 3 * n; } p++; skipSub(); frames++; continue; }
  console.error("알 수 없는 블록 0x" + t.toString(16) + " @" + p); break;
}
const out = { file: f, width: W, height: H, frames, bytes: b.length, mb: +(b.length / 1048576).toFixed(2),
  delayMs: [...new Set(delays)], seconds: +(delays.reduce((a, c) => a + c, 0) / 1000).toFixed(2), localPaletteSizes: [...pal] };
console.log(JSON.stringify(out));
process.exit(frames ? 0 : 1);
