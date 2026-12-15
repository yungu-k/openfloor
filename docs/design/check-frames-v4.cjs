/* 촬영 프레임 검수 v4 — 2비트 모노 판. **내보낼 그림 자체**를 되짚는다
 *
 * 왜 따로 있나: `check-frames.cjs` 는 캐릭터를 **채도 블롭**(max-min>60)으로 찾는다. v4 는 hue 가 없어
 * (renewal-v1 §2-1) 그 검수기는 사람을 **0명**으로 보고 초록을 낸다 — 빨강을 못 내는 검사의 초록은
 * 무정보다(불변식 23). 여기선 **명도**로 찾고, 촬영 때 DOM 이 센 사람 수와 맞대어 「눈먼 초록」을 막는다.
 *
 * 재는 것(프레임 PNG 만 본다 — 라이브 state 는 안 본다):
 *  - 잉크 = 상대휘도 > 75 (ink 237 · tone2 144 · 50% 흐림 tone2 ≈ 88 / paper 18 · tone1 32 · 점 격자 32)
 *  - 카드 = 잉크 연결 성분 중 폭 ≥ 150 · 높이 ≥ 90 의 경계 상자(`.room`·`.zone`). 문패 `.plate`(34px)는 안 센다 —
 *    사람이 설 수 없는 자리라 「밖」판정이 바뀌지 않는다
 *  - 사람 = **긴 직선(가로 ≥120 · 세로 ≥60)을 지운** 잉크에서 20 ≤ w ≤ 70 · 28 ≤ h ≤ 75 · 픽셀 ≥ 120 인 성분.
 *    테두리·벽 안쪽 선·반전 띠의 꽉 찬 줄은 지워지고, 활자(h ≤ 16)·소파(84 폭)·말풍선(h 26)·회의 테이블(h 14)·문(12×30)은
 *    크기로 걸러진다. 4px 안에서 맞닿은 조각(손님 셔츠 paper 로 갈라진 몸통·테두리 줄에 끊긴 몸통)은 합친다
 *  - 카드 상자는 큰 성분을 **밀도로 다듬는다**(위/아래 = 폭 80% 잉크인 줄, 좌/우 = 높이 60% 잉크인 열) — 테두리에 닿은 사람이
 *    성분 상자를 늘려도 카드 변은 안 움직인다
 *  - 위반 ① 정지 사람(앞뒤 ±2프레임 중 2곳에 같은 자리 ±3px)의 중심이 어느 카드 안에도 없음
 *         ② 몸통이 카드의 위/아래 테두리를 가로지름(이동 중이어도 위반 — room §5-3, 한 프레임으로 성립)
 *
 * 자체 시험(빨강을 먼저 만든다):
 *  ① 복도 빈틈에 36×51 잉크 상자 → 밖 +1  ② 카드 아래 테두리 위에 → 걸침 +1
 *  ③ 존재: 프레임마다 그림에서 찾은 사람 수가 DOM 이 센 수(`_chars.json` 의 n)보다 **적으면** 검수기가 눈먼 것
 *     (걷는 사람은 다리 두 프레임 교대라도 몸통은 한 덩어리다 — 걷는 사람도 센다. 방문자+호스트는 맞닿아 한 덩어리
 *     (70 < w ≤ 110 · h ≥ 45)가 되므로 **둘**로 센다 — 첫 판은 이걸 폭 상한으로 버려 97프레임을 「덜 찾았다」고 했다)
 *
 * 사용: cmd.exe /c "set NODE_PATH=<gif/node_modules>&& node check-frames-v4.cjs <프레임디렉터리>"
 * 종료 코드: 0 통과 · 1 위반 · 2 자체 시험 실패/눈먼 검수기
 */
const { PNG } = require("pngjs");
const fs = require("fs"), path = require("path");
const DIR = process.argv[2] || path.join(__dirname, "gif", "frames-v4");
const INK = 75;
const PERSON = { wMin: 20, wMax: 70, hMin: 28, hMax: 110, nMin: 120 };  // 선 자세+책상+이름표 ≈ 78, 호스트+도착 중 방문자+붙은 말풍선 97(f053 실측) · 소파 84×38·말풍선 h26 은 밖
const CARD = { wMin: 150, hMin: 90 };

function headStamp(repo) {
  try {
    const h = fs.readFileSync(path.join(repo, ".git", "HEAD"), "utf8").trim();
    const sha = h.startsWith("ref:") ? fs.readFileSync(path.join(repo, ".git", h.slice(5).trim()), "utf8").trim() : h;
    return sha.slice(0, 7);
  } catch (e) { return "HEAD?"; }
}
const HEAD = headStamp(path.resolve(__dirname, "..", ".."));

function inkMask(png) {
  const W = png.width, H = png.height, d = png.data, m = new Uint8Array(W * H);
  for (let k = 0; k < W * H; k++) {
    const i = k * 4, lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    if (lum > INK) m[k] = 1;
  }
  return { W, H, m };
}
/* 4-연결 성분 — 경계 상자와 픽셀 수 */
function components(W, H, m) {
  const lab = new Int32Array(W * H); const out = []; let id = 0; const st = [];
  for (let k0 = 0; k0 < W * H; k0++) {
    if (!m[k0] || lab[k0]) continue;
    id++; lab[k0] = id; st.length = 0; st.push(k0);
    let n = 0, minx = W, maxx = -1, miny = H, maxy = -1;
    while (st.length) {
      const k = st.pop(), y = (k / W) | 0, x = k - y * W; n++;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && m[k - 1] && !lab[k - 1]) { lab[k - 1] = id; st.push(k - 1); }
      if (x < W - 1 && m[k + 1] && !lab[k + 1]) { lab[k + 1] = id; st.push(k + 1); }
      if (y > 0 && m[k - W] && !lab[k - W]) { lab[k - W] = id; st.push(k - W); }
      if (y < H - 1 && m[k + W] && !lab[k + W]) { lab[k + W] = id; st.push(k + W); }
    }
    out.push({ x0: minx, x1: maxx, y0: miny, y1: maxy, n, w: maxx - minx + 1, h: maxy - miny + 1 });
  }
  return out;
}
const touch = (a, b, pad) => a.x0 - pad <= b.x1 && b.x0 - pad <= a.x1 && a.y0 - pad <= b.y1 && b.y0 - pad <= a.y1;
function mergeNear(list, pad) {
  let boxes = list.map(b => ({ ...b })), changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (!touch(boxes[i], boxes[j], pad)) continue;
      const a = boxes[i], b = boxes[j];
      boxes[i] = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1), n: a.n + b.n };
      boxes[i].w = boxes[i].x1 - boxes[i].x0 + 1; boxes[i].h = boxes[i].y1 - boxes[i].y0 + 1;
      boxes.splice(j, 1); changed = true; break outer;
    }
  }
  return boxes;
}

/* 긴 직선을 지운다 — 가로 run ≥ hMin · 세로 run ≥ vMin. 카드 테두리·벽 안쪽 선·반전 띠의 꽉 찬 줄이 사라지고
 * 사람(세로 최대 51)·책상·이름표는 남는다. 사람이 테두리 위에 서 있으면 그 3줄만 끊기고 4px 합치기가 다시 잇는다 */
function stripLines(W, H, m, hMin, vMin) {
  const m2 = new Uint8Array(m);
  for (let y = 0; y < H; y++) { let s = -1;
    for (let x = 0; x <= W; x++) { const v = x < W && m[y * W + x];
      if (v && s < 0) s = x; else if (!v && s >= 0) { if (x - s >= hMin) m2.fill(0, y * W + s, y * W + x); s = -1; } } }
  for (let x = 0; x < W; x++) { let s = -1;
    for (let y = 0; y <= H; y++) { const v = y < H && m[y * W + x];
      if (v && s < 0) s = y; else if (!v && s >= 0) { if (y - s >= vMin) for (let yy = s; yy < y; yy++) m2[yy * W + x] = 0; s = -1; } } }
  return m2;
}
/* 카드 = 큰 잉크 성분의 상자를 **밀도로 다듬은 것** — 위/아래 = 잉크가 폭의 80% 이상인 첫/끝 줄, 좌/우 = 높이의 60% 이상인
 * 첫/끝 열(문 구멍 30px 가 한쪽 벽을 깎아도 남는다). 테두리에 닿은 사람이 상자를 늘려도 여기서 잘린다 */
function refineCard(W, H, m, c) {
  const rowCnt = (y) => { let n = 0; for (let x = c.x0; x <= c.x1; x++) n += m[y * W + x]; return n; };
  let y0 = -1, y1 = -1;
  for (let y = c.y0; y <= c.y1; y++) if (rowCnt(y) >= 0.8 * c.w) { if (y0 < 0) y0 = y; y1 = y; }
  if (y0 < 0) return null;
  const colCnt = (x) => { let n = 0; for (let y = y0; y <= y1; y++) n += m[y * W + x]; return n; };
  let x0 = -1, x1 = -1;
  for (let x = c.x0; x <= c.x1; x++) if (colCnt(x) >= 0.6 * (y1 - y0 + 1)) { if (x0 < 0) x0 = x; x1 = x; }
  if (x0 < 0) return null;
  return { x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
function analyze(png) {
  const { W, H, m } = inkMask(png);
  const cards = components(W, H, m).filter(c => c.w >= CARD.wMin && c.h >= CARD.hMin).map(c => refineCard(W, H, m, c))
    .filter(c => c && c.w >= CARD.wMin && c.h >= CARD.hMin);
  const m2 = stripLines(W, H, m, 120, 60);
  // 합치기 전에 사람이 아닌 조각을 뺀다 — 안 빼면 방문자 옆 **문틀**(9×27)과 머리 위 **말풍선**(ink 바탕 w≥40·h≈22, 꼬리가
  // 머리 2px 위까지 온다)이 호스트+방문자에 붙어 w117·h95 가 되고 상한에 걸린다(f028·f055 실측). 다리 조각(w 6~9·h ≤ 12)은 남는다
  const isDoorBit = (p) => p.w <= 12 && p.h >= 20;
  const isBubble = (p) => p.w >= 40 && p.h <= 32 && p.n / (p.w * p.h) >= 0.5;   // 활동 칩(.verb)도 같은 꼴 — 사람이 아니니 같이 뺀다
  const parts = components(W, H, m2).filter(p => p.w <= 120 && p.n >= 6 && !isDoorBit(p) && !isBubble(p));   // 구조물(긴 선·반전 띠)은 합치지 않는다
  // 방문자는 호스트 **자리 옆 반 칸**(+34px)에 서서 책상과 맞닿는다 — 둘이 한 덩어리(w≈80)가 된다. 그 덩어리는 사람 둘이다.
  // 소파(84×38)는 높이 45 미만이라 쌍이 아니다
  const cands = mergeNear(parts, 4);
  const persons = cands.filter(p => p.h >= PERSON.hMin && p.h <= PERSON.hMax && (
      (p.w >= PERSON.wMin && p.w <= PERSON.wMax && p.n >= PERSON.nMin) ||
      (p.w > PERSON.wMax && p.w <= PERSON.wMax + 40 && p.h >= 45 && p.n >= PERSON.nMin * 2)))
    .map(p => ({ ...p, x: (p.x0 + p.x1) / 2, y: (p.y0 + p.y1) / 2, k: p.w > PERSON.wMax ? 2 : 1 }));
  const out = [], straddle = [];
  for (const p of persons) {
    if (!cards.some(c => p.x >= c.x0 && p.x <= c.x1 && p.y >= c.y0 && p.y <= c.y1)) { out.push(p); continue; }
    for (const c of cards) {
      if (!(p.x1 > c.x0 + 4 && p.x0 < c.x1 - 4)) continue;
      if ((p.y0 < c.y0 - 2 && p.y1 > c.y0 + 2) || (p.y0 < c.y1 - 2 && p.y1 > c.y1 + 2))
        straddle.push({ x: p.x, y: p.y, edge: p.y0 < c.y0 + 2 ? "위" : "아래", cy0: c.y0, cy1: c.y1 });
    }
  }
  return { cards, persons, out, straddle, cands };
}
function stationaryOnly(per) {
  return per.map((p, i) => p.out.filter(b => {
    let hit = 0;
    for (const dd of [-2, -1, 1, 2]) { const q = per[i + dd]; if (!q) continue;
      if (q.out.some(o => Math.abs(o.x - b.x) <= 3 && Math.abs(o.y - b.y) <= 3)) hit++; }
    return hit >= 2;
  }));
}
function paint(png, x, y, w, h) {
  const c = PNG.sync.read(PNG.sync.write(png));   // 사본
  for (let yy = y; yy < y + h && yy < c.height; yy++) for (let xx = x; xx < x + w && xx < c.width; xx++) {
    if (yy < 0 || xx < 0) continue; const i = (yy * c.width + xx) * 4; c.data[i] = 236; c.data[i + 1] = 237; c.data[i + 2] = 239; c.data[i + 3] = 255; }
  return c;
}

(() => {
  if (!fs.existsSync(DIR)) { console.error(`프레임 디렉터리가 없다: ${DIR}`); process.exit(2); }
  const files = fs.readdirSync(DIR).filter(f => /^f\d+\.png$/.test(f)).sort();
  if (!files.length) { console.error("프레임이 없다"); process.exit(2); }
  let dom = null;
  try { dom = JSON.parse(fs.readFileSync(path.join(DIR, "_chars.json"), "utf8")); } catch (e) { console.error("⚠ _chars.json 이 없다 — 존재 단언(③)을 못 한다"); }

  /* ── 자체 시험 ── */
  const probeName = (process.env.PROBE && files.includes(process.env.PROBE)) ? process.env.PROBE : files[files.length - 1];   // PROBE=f084.png 로 다른 프레임을 기준으로
  const probe = PNG.sync.read(fs.readFileSync(path.join(DIR, probeName)));
  const base = analyze(probe);
  console.log(`기준 프레임 ${probeName}: 카드 ${base.cards.length} · 사람 ${base.persons.length} · 밖 ${base.out.length} · 걸침 ${base.straddle.length}`);
  if (process.env.DUMP) {   // 무엇을 카드·사람으로 봤는지 — 탐지가 의심되면 이걸로 본다
    console.log("카드:", base.cards.map(c => `[${c.x0}-${c.x1} × ${c.y0}-${c.y1}]`).join(" "));
    console.log("사람:", base.persons.map(p => `[${p.x0}-${p.x1} × ${p.y0}-${p.y1} n${p.n}${p.k === 2 ? " 쌍" : ""}]`).join(" "));
    console.log("후보(h≥20, 걸러지기 전):", base.cands.filter(c => c.h >= 20).map(p => `[${p.x0}-${p.x1} × ${p.y0}-${p.y1} w${p.w} h${p.h} n${p.n}]`).join(" "));
  }
  if (base.cards.length < 2) { console.error("카드를 2개도 못 찾았다 — 이 검수기는 이 그림을 못 읽는다"); process.exit(2); }
  const cs = [...base.cards].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  // ① 같은 줄의 이웃 카드 사이 복도
  let gap = null;   // 같은 줄에서 **바로 오른쪽** 이웃과의 복도 — 멀리 있는 카드와 재면 그 사이 카드 안을 찍는다(첫 판 실수)
  for (let i = 0; i < cs.length && !gap; i++) {
    const a = cs[i];
    const right = cs.filter(b => b !== a && Math.abs(b.y0 - a.y0) <= 10 && b.x0 > a.x1).sort((p, q) => p.x0 - q.x0)[0];
    if (right && right.x0 - a.x1 >= 40) gap = { x: Math.round((a.x1 + right.x0) / 2) - 18, y: Math.round((a.y0 + a.y1) / 2) - 25 };
  }
  if (!gap) { console.error("복도 빈틈을 못 찾았다 — 자체 시험 ① 불가"); process.exit(2); }
  const r1 = analyze(paint(probe, gap.x, gap.y, 36, 51));
  if (r1.out.length <= base.out.length) { console.error(`자체 시험 ① 실패 — 복도(${gap.x},${gap.y})에 그려 넣은 사람을 「밖」으로 못 잡는다. 초록은 무정보`); process.exit(2); }
  // ② 첫 카드 아래 테두리 위
  // 사람과 겹치지 않는 x 를 고른다 — 앉은 사람의 이름표에 닿으면 한 덩어리가 되어 폭 상한에 걸린다. 첫 카드가 꽉 찼으면 다음 카드로
  let c0 = null, sx = -1, sy = 0;
  for (const c of cs) { for (let x = c.x0 + 20; x <= c.x1 - 56; x += 10)
      if (!base.persons.some(p => p.x1 >= x - 6 && p.x0 <= x + 42 && p.y1 >= c.y1 - 60)) { c0 = c; sx = x; sy = c.y1 - 25; break; }
    if (c0) break; }
  if (!c0) { console.error("사람 없는 테두리 자리가 어느 카드에도 없다 — 자체 시험 ② 불가"); process.exit(2); }
  const r2 = analyze(paint(probe, sx, sy, 36, 51));
  if (r2.straddle.length <= base.straddle.length) { console.error(`자체 시험 ② 실패 — 테두리(${sx},${sy})에 걸친 사람을 못 잡는다`); process.exit(2); }
  console.log(`자체 시험 통과 — ① 복도 사람 +${r1.out.length - base.out.length} ② 테두리 걸침 +${r2.straddle.length - base.straddle.length}`);

  if (process.env.PROBE_ONLY) process.exit(0);   // 덤프만 보고 끝낸다(진단용)
  console.log(`잰 판 HEAD ${HEAD} · ${new Date().toTimeString().slice(0, 8)} · ${DIR}`);
  const per = files.map((f, i) => ({ i, f, ...analyze(PNG.sync.read(fs.readFileSync(path.join(DIR, f)))) }));
  const bad = stationaryOnly(per);
  // ③ 존재 — 그림에서 찾은 사람 ≥ DOM 이 센 사람. 적은 프레임이 하나라도 있으면 그 프레임의 「위반 0」은 못 믿는다
  let blind = [];
  const heads = (p) => p.persons.reduce((a, q) => a + q.k, 0);   // 덩어리가 아니라 사람 수(쌍 = 2)
  // ③ DOM 몸통 rect 를 **겹침으로 묶고**(가로 60%·세로 50% 넘게 겹치면 한 형상 — 겹쳐 선 둘은 그림에 하나다) 묶음마다
  //    그 자리에 그림 형상이 있나 본다. 수만 비교하면 겹침 때문에 늘 빨강이고, 수를 안 보면 눈먼 검수기가 초록을 낸다
  const clusters = (rects) => { const cs = rects.map(r => ({ ...r, x1: r.x + r.w, y1: r.y + r.h, members: [r.name] }));
    let changed = true; while (changed) { changed = false;
      outer: for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) { const a = cs[i], b = cs[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x, b.x), oy = Math.min(a.y1, b.y1) - Math.max(a.y, b.y);
        if (ox > 0.6 * Math.min(a.w, b.w) && oy > 0.5 * Math.min(a.h, b.h)) {
          cs[i] = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), members: a.members.concat(b.members) };
          cs[i].w = cs[i].x1 - cs[i].x; cs[i].h = cs[i].y1 - cs[i].y; cs.splice(j, 1); changed = true; break outer; } } }
    return cs; };
  const covered = (cl, p) => p.persons.some(q => { const cx = (cl.x + cl.x1) / 2, cy = (cl.y + cl.y1) / 2;
    return cx >= q.x0 - 8 && cx <= q.x1 + 8 && cy >= q.y0 - 8 && cy <= q.y1 + 8; });
  let clusterTotal = 0;
  if (dom && dom[0] && dom[0].rects) {
    for (const p of per) { const d = dom[p.i]; if (!d || !d.rects) continue; const cls = clusters(d.rects); clusterTotal += cls.length;
      const miss = cls.filter(cl => !covered(cl, p));
      if (miss.length) blind.push(`f${String(p.i).padStart(3, "0")} 못 찾음 ${miss.map(m => m.members.join("+") + "@" + Math.round((m.x + m.x1) / 2) + "," + Math.round((m.y + m.y1) / 2)).join(" ")}`); }
  } else if (dom) {   // 옛 _chars.json(rect 없음) — 수로만 비교한다(겹침 때문에 거짓 빨강이 날 수 있음을 적는다)
    console.error("⚠ _chars.json 에 rects 가 없다 — 존재 단언을 수로만 한다(겹쳐 선 둘은 거짓 빨강)");
    blind = per.filter((p, i) => dom[i] && heads(p) < dom[i].n).map((p) => `f${String(p.i).padStart(3, "0")} 그림 ${heads(p)} < DOM ${dom[p.i].n}`);
  }
  const cardsSeen = [...new Set(per.map(p => p.cards.length))];
  const persSeen = [...new Set(per.map(p => heads(p)))];
  const pairFrames = per.filter(p => p.persons.some(q => q.k === 2)).length;
  console.log(`프레임 ${files.length} · 카드 수 {${cardsSeen.join(",")}} · 사람 수 {${persSeen.join(",")}} · 방문 쌍이 보인 프레임 ${pairFrames}` + (dom ? ` · DOM 사람 {${[...new Set(dom.map(d => d.n))].join(",")}} 카드 {${[...new Set(dom.map(d => d.cards))].join(",")}}` : ""));
  if (clusterTotal) console.log(`③ 존재: DOM 몸통 묶음 ${clusterTotal}개(전 프레임 합) 중 그림에서 못 찾은 것 ${blind.length}`);
  if (blind.length) { console.error(`③ 존재 단언 실패 — 그림에서 사람을 못 찾은 프레임 ${blind.length}: ` + blind.slice(0, 6).join(" · ")); }
  const badF = bad.map((b, i) => ({ i, b })).filter(x => x.b.length);
  const strad = per.filter(p => p.straddle.length);
  console.log(`정지 위반 ${badF.length}프레임 (${(100 * badF.length / files.length).toFixed(0)}%) · 경계 걸침 ${strad.length}프레임 (${(100 * strad.length / files.length).toFixed(0)}%)`);
  // 번호 없는 위반은 다음 사람이 재현을 못 한다(design 2026-10-14) — 정지 위반도 경계 걸침처럼 프레임 번호를 찍는다
  for (const { i, b } of badF.slice(0, 12)) console.log(`  정지 f${String(i).padStart(3, "0")} ` + b.map(o => `(${Math.round(o.x)},${Math.round(o.y)})`).join(" · "));
  for (const p of strad.slice(0, 12)) console.log(`  경계 f${String(p.i).padStart(3, "0")} ` + p.straddle.map(t => `(${Math.round(t.x)},${Math.round(t.y)}) ${t.edge} 테두리 ${t.edge === "위" ? t.cy0 : t.cy1}`).join(" · "));
  let cur = null; const runs = [];
  for (const { i, b } of bad.map((b, i) => ({ i, b }))) { const k = b.map(o => `${Math.round(o.x)},${Math.round(o.y)}`).join("|");
    if (cur && cur.k === k) cur.end = i; else { if (cur) runs.push(cur); cur = { k, start: i, end: i, n: b.length }; } }
  if (cur) runs.push(cur);
  for (const r of runs) if (r.n) console.log(`  f${String(r.start).padStart(3, "0")}~f${String(r.end).padStart(3, "0")} (${r.end - r.start + 1}프레임) ${r.n}명 밖 — ${r.k}`);
  process.exit(blind.length ? 2 : (badF.length || strad.length ? 1 : 0));
})();
