/* 촬영 프레임 검수 — **내보낼 그림 자체**를 되짚는다
 *
 * 왜 있나: 라이브 화면이 초록이어도 **찍힌 그림은 다를 수 있다.** 2026-09-09 GIF 가 그랬다 —
 * 라이브는 멀쩡했는데 촬영 스크립트의 `body.style.zoom` 이 자리 좌표를 깨서 앞 4.7초(38프레임)에
 * 사람들이 카드 밖에 서 있었고, **아무도 그 파일을 검사하지 않아 그대로 나갔다.**
 * 사용자가 실제로 보는 것은 라이브가 아니라 이 파일이다.
 *
 * 재는 것: 채도 블롭(캐릭터)의 중심이 **어느 카드 안에도 없는** 프레임.
 *   - 지면색은 프레임 (0,0) 에서 읽는다. 카드는 「지면색이 아닌 픽셀」의 열/행 프로파일로 찾는다
 *   - **이동 중(walk)은 카드 밖이 정상**이라(room §4) 앞뒤 ±2프레임에 같은 좌표(±3px)가 있는
 *     **정지 블롭만** 위반으로 센다
 *
 * 한계(적어 둔다): 픽셀만 보므로 「제 방인지」는 못 가른다. 그건 라이브 축(check-seat-time.cjs)
 * 이 state 를 보고 판정한다. 이 검수기는 **그림이 말이 되는가**만 본다.
 *
 * 사용: cmd.exe /c "set NODE_PATH=<gif/node_modules>&& node check-frames.cjs [프레임디렉터리]"
 * 종료 코드: 0 통과 · 1 위반 · 2 자체 시험 실패
 */
const { PNG } = require("pngjs");
const fs = require("fs"), path = require("path");
const DIR = process.argv[2] || path.join(__dirname, "gif", "frames");
const TOPCUT = 40;                       // 상단 헤더(시계·언어 토글)는 카드가 아니다
/* 무엇을 쟀는지에 **판(HEAD)** 이 들어간다 — 측정 결과에 시각과 커밋을 같이 찍는다.
 * 2026-09-10: 6분 측정을 돌리는 동안 수정이 들어와, 끝난 뒤에야 「이전 판을 쟀다」는 걸 알았다.
 * git 명령에 안 기대고 .git 파일을 직접 읽는다(Windows node 에 git 이 없을 수 있다). */
function headStamp(repo) {
  try {
    const fsx = require("fs"), px = require("path");
    const h = fsx.readFileSync(px.join(repo, ".git", "HEAD"), "utf8").trim();
    const sha = h.startsWith("ref:")
      ? fsx.readFileSync(px.join(repo, ".git", h.slice(5).trim()), "utf8").trim()
      : h;
    return sha.slice(0, 7);
  } catch (e) { return "HEAD?"; }
}
const HEAD = headStamp(path.resolve(__dirname, "..", ".."));


function analyze(png) {
  const W = png.width, H = png.height, d = png.data, P = [d[0], d[1], d[2]];
  const isPage = i => Math.abs(d[i] - P[0]) < 6 && Math.abs(d[i + 1] - P[1]) < 6 && Math.abs(d[i + 2] - P[2]) < 6;
  const colCnt = new Array(W).fill(0);
  for (let y = TOPCUT; y < H; y++) for (let x = 0; x < W; x++) if (!isPage((y * W + x) * 4)) colCnt[x]++;
  const rows = H - TOPCUT, gap = colCnt.map(c => c < rows * 0.06), bands = [];
  let s = -1;
  for (let x = 0; x <= W; x++) { const g = x === W ? true : gap[x];
    if (!g && s < 0) s = x; else if (g && s >= 0) { if (x - s > 60) bands.push([s, x - 1]); s = -1; } }
  const cards = [];
  for (const [x0, x1] of bands) {
    const w = x1 - x0 + 1, rc = new Array(H).fill(0);
    for (let y = TOPCUT; y < H; y++) { let c = 0; for (let x = x0; x <= x1; x++) if (!isPage((y * W + x) * 4)) c++; rc[y] = c; }
    let t = -1;
    for (let y = TOPCUT; y <= H; y++) { const g = y === H ? true : rc[y] < w * 0.30;
      if (!g && t < 0) t = y; else if (g && t >= 0) { if (y - t > 40) cards.push({ x0, x1, y0: t, y1: y - 1 }); t = -1; } }
  }
  const lab = new Int32Array(W * H);
  const sat = i => { const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                     return mx > 90 && mx - mn > 60; };
  const out = [], straddle = [];
  let id = 0;
  for (let y = TOPCUT; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x; if (lab[k] || !sat(k * 4)) continue;
    id++; const st = [k]; lab[k] = id;
    let n = 0, minx = x, maxx = x, miny = y, maxy = y;
    while (st.length) { const q = st.pop(), qy = (q / W) | 0, qx = q % W; n++;
      if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const ny = qy + dy, nx = qx + dx; if (ny < TOPCUT || ny >= H || nx < 0 || nx >= W) continue;
        const nk = ny * W + nx; if (!lab[nk] && sat(nk * 4)) { lab[nk] = id; st.push(nk); } } }
    if (n < 25) continue;
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    if (!cards.some(c => cx >= c.x0 && cx <= c.x1 && cy >= c.y0 && cy <= c.y1)) out.push({ x: cx, y: cy, n });
    // **경계 걸침** — 몸통이 카드의 위/아래 테두리를 가로지르면 이동 중이어도 위반이다(room §5-3).
    // 정지 판정과 달리 **프레임 하나로 성립**한다: 그 그림이 찍혀 있으면 독자는 그걸 본다.
    else for (const c of cards) {
      if (!(maxx > c.x0 + 4 && minx < c.x1 - 4)) continue;
      if ((miny < c.y0 - 2 && maxy > c.y0 + 2) || (miny < c.y1 - 2 && maxy > c.y1 + 2))
        straddle.push({ x: cx, y: cy, edge: miny < c.y0 + 2 ? "위" : "아래", cy0: c.y0, cy1: c.y1 });
    }
  }
  return { cards: cards.length, out, straddle };
}

/* 정지 판정 — 앞뒤 ±2프레임에 같은 자리(±3px)가 있으면 서 있는 것이다 */
function stationaryOnly(per) {
  return per.map((p, i) => ({ i: p.i, bad: p.out.filter(b => {
    let hit = 0;
    for (const dd of [-2, -1, 1, 2]) { const q = per[i + dd]; if (!q) continue;
      if (q.out.some(o => Math.abs(o.x - b.x) <= 3 && Math.abs(o.y - b.y) <= 3)) hit++; }
    return hit >= 2;
  }) }));
}

function run(dir, files) {
  const per = files.map((f, i) => ({ i, f, ...analyze(PNG.sync.read(fs.readFileSync(path.join(dir, f)))) }));
  const st = stationaryOnly(per);
  return st.map((x, i) => ({ ...x, straddle: per[i].straddle }));
}

(() => {
  if (!fs.existsSync(DIR)) { console.error(`프레임 디렉터리가 없다: ${DIR}`); process.exit(2); }
  const files = fs.readdirSync(DIR).filter(f => /^f\d+\.png$/.test(f)).sort();
  if (!files.length) { console.error("프레임이 없다"); process.exit(2); }

  /* ── 자체 시험: 정상 프레임에 고의 위반을 그려 넣어 빨강이 나오는지 본다 (불변식 23) ── */
  const probe = PNG.sync.read(fs.readFileSync(path.join(DIR, files[files.length - 1])));
  const base = analyze(probe);
  if (base.cards >= 2) {
    // 카드 두 개 사이 빈틈에 채도 높은 사각형(사람 크기)을 찍는다
    const g = { x: 80, y: 0 };
    // 첫 카드 아래끝 + 6px 를 노린다 — 행 프로파일을 다시 안 돌리려고 대략치를 쓴다
    const W = probe.width, H = probe.height, d = probe.data, P = [d[0], d[1], d[2]];
    const isPage = i => Math.abs(d[i] - P[0]) < 6 && Math.abs(d[i + 1] - P[1]) < 6 && Math.abs(d[i + 2] - P[2]) < 6;
    let run0 = 0;
    for (let y = TOPCUT; y < H; y++) { if (isPage((y * W + g.x) * 4)) { if (run0 > 40) { g.y = y + 4; break; } run0 = 0; } else run0++; }
    if (g.y) {
      for (let y = g.y; y < g.y + 14 && y < H; y++) for (let x = g.x; x < g.x + 12; x++) {
        const i = (y * W + x) * 4; d[i] = 230; d[i + 1] = 40; d[i + 2] = 160; d[i + 3] = 255; }
      const after = analyze(probe);
      if (after.out.length <= base.out.length) {
        console.error("자체 시험 실패 — 빈틈에 그려 넣은 고의 위반을 못 잡는다. 이 검수기의 초록은 무정보다");
        process.exit(2);
      }
      console.log(`자체 시험 통과 — 고의 위반 1건을 잡았다(빈틈 y=${g.y})`);
    } else console.log("자체 시험 건너뜀 — 빈틈을 못 찾았다");
  }

  console.log(`잰 판 HEAD ${HEAD} · ${new Date().toTimeString().slice(0,8)}`);
  const per = run(DIR, files);
  const bad = per.filter(p => p.bad.length);
  const strad = per.filter(p => p.straddle && p.straddle.length);
  console.log(`\n프레임 ${files.length} · 정지 위반 ${bad.length}프레임 (${(100 * bad.length / files.length).toFixed(0)}%)` +
    ` · **경계 걸침 ${strad.length}프레임** (${(100 * strad.length / files.length).toFixed(0)}%)`);
  for (const p2 of strad.slice(0, 12))
    console.log(`  경계 f${String(p2.i).padStart(3, "0")} ${p2.straddle.map(t => `(${Math.round(t.x)},${Math.round(t.y)}) ${t.edge} 테두리 ${t.edge === "위" ? t.cy0 : t.cy1}`).join(" · ")}`);
  // 연속 구간으로 묶어 보여 준다 — 한 순간인지 내내인지가 여기서 갈린다
  let cur = null; const runs = [];
  for (const p of per) { const k = p.bad.map(b => `${Math.round(b.x)},${Math.round(b.y)}`).join("|");
    if (cur && cur.k === k) cur.end = p.i; else { if (cur) runs.push(cur); cur = { k, start: p.i, end: p.i, n: p.bad.length }; } }
  if (cur) runs.push(cur);
  for (const r of runs) if (r.n) console.log(`  f${String(r.start).padStart(3, "0")}~f${String(r.end).padStart(3, "0")} (${r.end - r.start + 1}프레임) ${r.n}명 밖 — ${r.k}`);
  process.exit(bad.length || strad.length ? 1 : 0);
})();
