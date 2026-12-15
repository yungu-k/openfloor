/* 프레임 간 움직임 곡선 — 연속 프레임에서 명도가 60 넘게 바뀐 픽셀 수. `.char.walk` 클래스는 **서 있는 방문자도** 세서
 * (방문 중엔 walk 가 유지된다) 「가장 활발한 창」을 고르는 지표로 못 쓴다 — 그림 자체의 변화량으로 고른다.
 * 점멸(활동 점 3px·램프)은 수십 픽셀이라 보행(몸통 36×51 이동 ≈ 수백~천)과 크기로 갈린다
 * 사용: node framediff.cjs <프레임디렉터리> [창크기=48] → 프레임별 변화 픽셀 수 + 창 합 상위 */
const { PNG } = require("pngjs"); const fs = require("fs"), path = require("path");
const DIR = process.argv[2], WIN = Number(process.argv[3] || 48);
const files = fs.readdirSync(DIR).filter(f => /^f\d+\.png$/.test(f)).sort();
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
let prev = null; const diffs = [];
for (const f of files) {
  const png = PNG.sync.read(fs.readFileSync(path.join(DIR, f)));
  if (prev) { let n = 0; for (let k = 0; k < png.width * png.height * 4; k += 4) if (Math.abs(lum(png.data, k) - lum(prev.data, k)) > 60) n++; diffs.push(n); }
  else diffs.push(0);
  prev = png;
}
fs.writeFileSync(path.join(DIR, "_motion.json"), JSON.stringify(diffs));
const moving = diffs.map(d => d > 300 ? 1 : 0);   // 몸통이 자리를 옮긴 프레임
const wins = [];
for (let i = 0; i + WIN <= diffs.length; i++) wins.push({ start: i, px: diffs.slice(i, i + WIN).reduce((a, b) => a + b, 0), movingFrames: moving.slice(i, i + WIN).reduce((a, b) => a + b, 0) });
wins.sort((a, b) => b.movingFrames - a.movingFrames || b.px - a.px);
console.log("이동 프레임(>300px 변화):", moving.join(""));
console.log("변화 픽셀(천 단위 반올림):", diffs.map(d => Math.round(d / 1000)).join(","));
console.log("창 상위:", wins.slice(0, 8).map(w => `start=${w.start} 이동${w.movingFrames}f px${Math.round(w.px / 1000)}k`).join(" · "));
