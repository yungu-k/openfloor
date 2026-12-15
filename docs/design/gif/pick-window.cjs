/* 창 고르기 — 촬영 산출(`_chars.json`: 프레임별 DOM rect·이름표 rect·말풍선)에서 **보기 좋은 48프레임**을 수로 고른다.
 * 사용: node pick-window.cjs <frames 폴더> [창 길이=48] [상위 n=8]
 * 기준(2026-10-13 오너 「세련되게」를 planner 가 푼 조건): 걷는 사람 2명 이상 · 이름표 겹침 0 · 걷는 중 말풍선 0 ·
 * 이음새(마지막→첫 프레임)에서 자리가 튀는 사람 최소. 통과한 창 중 **움직임이 있는 프레임 수**가 많은 쪽.
 * ⚠ 이 수는 DOM 실측이다 — 그림이 그렇게 찍혔는지는 check-frames-v4(존재·자리)와 접촉판으로 따로 본다 */
const fs = require("fs"), path = require("path");
const dir = path.resolve(process.argv[2] || "frames-v4"), WIN = Number(process.argv[3] || 48), TOP = Number(process.argv[4] || 8);
const chars = JSON.parse(fs.readFileSync(path.join(dir, "_chars.json"), "utf8"));
const N = chars.length;
if (N < WIN) { console.error(`프레임 ${N} < 창 ${WIN}`); process.exit(2); }
const hit = (a, b) => a && b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const ovArea = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// 프레임별 사실 — 겹친 이름표 쌍·걷는 중 말풍선·걷는 사람
const per = chars.map((f, i) => {
  const r = f.rects || [];
  const ov = [];
  for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++)
    if (r[a].tag && r[b].tag && hit(r[a].tag, r[b].tag)) ov.push(`${r[a].name}/${r[b].name}:${ovArea(r[a].tag, r[b].tag)}px²`);
  const bw = r.filter(c => c.bubble && c.walk).map(c => `${c.name}「${c.bubble}」`);
  const bub = r.filter(c => c.bubble).map(c => c.name);
  const walk = r.filter(c => c.walk).map(c => c.name);
  // 몸통 겹침 — 이름표가 아니라 몸 rect 교차. 복도에서 세로로 포개진 둘은 「키 큰 한 명」으로 읽힌다(design 2026-10-14, en8 f120–123)
  // 둘 다 직전 프레임에서 자리가 바뀐 쌍만 센다(dev e52366f: 늦게 출발하는 사람은 옛 자리에서 기다리며 .walk 를 단다 —
  // 앉은·기다리는 사람 앞을 지나가는 건 가림이지 「포개져 한 명」이 아니다). 정지 쪽이 낀 교차는 bodyStill 로 따로 보인다
  const prev = i ? new Map(chars[i - 1].rects.map(c => [c.name, c])) : new Map();
  const moved = c => { const p = prev.get(c.name); return p && (p.x !== c.x || p.y !== c.y); };
  // 한쪽이 멈춘 교차는 **완전 포개짐만** 빨강(design 2026-10-14): 중심 거리 < 몸통 폭 절반이면 한 사람으로 읽힌다.
  // 그보다 떨어져 앞뒤가 읽히면 지나침(사무실의 자연스러운 그림)
  const stacked = (p, q) => Math.hypot(p.x + p.w / 2 - q.x - q.w / 2, p.y + p.h / 2 - q.y - q.h / 2) < Math.min(p.w, q.w) / 2;
  const body = [], bodyStill = [];
  for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++) if (hit(r[a], r[b]))
    (moved(r[a]) && moved(r[b]) || stacked(r[a], r[b]) ? body : bodyStill).push(`${r[a].name}/${r[b].name}`);
  // 일하는 사람 수 — 차례(waiting)도 흐림(dim, 조용함)도 아닌 사람. 옛 촬영분엔 칸이 없어 null
  const working = "waiting" in (r[0] || {}) ? r.filter(c => !c.waiting && !c.dim).length : null;
  return { i, ov, bw, bub, walk, body, bodyStill, working };
});
// 전수 통계 — 회신에 적는 수. 이름표 잘림은 프레임마다 같은 값이라 최대로 본다
const totals = { frames: N, overlapFrames: per.filter(p => p.ov.length).length, bubbleWalkFrames: per.filter(p => p.bw.length).length,
  bubbleFrames: per.filter(p => p.bub.length).length, walkFrames: per.filter(p => p.walk.length).length,
  overlapPairs: [...new Set(per.flatMap(p => p.ov.map(s => s.split(":")[0])))], tagOver: {} };
for (const f of chars) for (const c of f.rects || []) if (c.tag) totals.tagOver[c.name] = Math.max(totals.tagOver[c.name] || 0, c.tag.over);
if (!("tag" in ((chars[0].rects || [])[0] || {}))) { console.error("이 촬영분엔 이름표 rect 가 없다(옛 capture.cjs) — 겹침·잘림을 못 센다"); process.exit(2); }

const MIN_WORKING = Number(process.env.GIF_MIN_WORKING ?? 2);
const wins = [];
for (let s = 0; s + WIN <= N; s++) {
  const sl = per.slice(s, s + WIN);
  const walkers = new Set(sl.flatMap(p => p.walk));
  const overlap = sl.filter(p => p.ov.length).length, bubbleWalk = sl.filter(p => p.bw.length).length;
  const walkFrames = sl.filter(p => p.walk.length).length;
  // 이음새 — 마지막 프레임과 첫 프레임에서 같은 이름의 몸통 자리 차. 재생이 돌아갈 때 그만큼 튄다
  const A = new Map(chars[s].rects.map(c => [c.name, c])), B = chars[s + WIN - 1].rects;
  let seamN = 0, seamPx = 0; const seamWho = [];
  for (const c of B) { const a = A.get(c.name); if (!a) continue; const d = Math.hypot(c.x - a.x, c.y - a.y); if (d > 3) { seamN++; seamPx += d; seamWho.push(`${c.name}:${Math.round(d)}`); } }
  // 끝 프레임은 재생이 돌아가기 직전 멈춘 그림으로 남는다 — 걷는 사람이 있으면 다리 벌린 채·방 경계에 걸친 채 남는다
  // (2026-10-14 design 판정: 하드 컷은 관습, 「깨진 그림」으로 끝나는 건 사고)
  const endWalk = per[s + WIN - 1].walk;
  // 멈춘 채 경계에 선 사람(방문 복귀 등)은 walk 로 안 잡힌다 — 몸통이 방·구역 rect 안에 다 들어가는지 수로 잰다
  const endF = chars[s + WIN - 1], endOut = endF.rooms ? endF.rects.filter(c => !endF.rooms.some(q =>
    c.x >= q.x && c.y >= q.y && c.x + c.w <= q.x + q.w && c.y + c.h <= q.y + q.h)).map(c => c.name) : null;
  const bodyOv = sl.filter(p => p.body.length).length, bodyStillF = sl.filter(p => p.bodyStill.length).length;
  // 블로그 첫 장면이 「팀 전원 멈춤」이면 글의 그림이 아니다 — 창 안 모든 프레임에 일하는 사람 MIN_WORKING 명 이상(design 조언)
  const minWorking = sl.every(p => p.working === null) ? null : Math.min(...sl.map(p => p.working));
  const ok = overlap === 0 && bubbleWalk === 0 && walkers.size >= 2 && endWalk.length === 0 && (endOut === null || endOut.length === 0)
    && bodyOv === 0 && (minWorking === null || minWorking >= MIN_WORKING);
  wins.push({ s, e: s + WIN - 1, ok, endWalk, endOut, bodyOv, bodyStillF, minWorking, walkers: [...walkers], walkFrames, overlap, bubbleWalk, seamN, seamPx: Math.round(seamPx), seamWho,
    bubbleFrames: sl.filter(p => p.bub.length).length });
}
// 정렬 기본은 움직임 우선. 다섯째 인자 `seam` 이면 통과 창 중 **이음새 변위가 작은 창**을 앞에(design 2026-10-14: 끊긴 자리가 안 보일수록 좋다)
const BY_SEAM = process.argv[5] === "seam";
wins.sort((a, b) => (b.ok - a.ok) || (BY_SEAM ? (a.seamPx - b.seamPx) || (b.walkFrames - a.walkFrames)
  : (b.walkFrames - a.walkFrames) || (a.seamN - b.seamN) || (a.seamPx - b.seamPx)) || (a.overlap - b.overlap));
console.log("전수:", JSON.stringify(totals));
console.log(`창 ${WIN}프레임 후보 ${wins.length} · 조건 통과 ${wins.filter(w => w.ok).length}`);
for (const w of wins.slice(0, TOP))
  console.log(`${w.ok ? "OK " : "-- "} f${String(w.s).padStart(3, "0")}–${w.e} 걷는이 ${w.walkers.join(",")} · 움직임 ${w.walkFrames}/${WIN}f · 겹침 ${w.overlap}f · 걷는중말풍선 ${w.bubbleWalk}f · 말풍선 ${w.bubbleFrames}f · 이음새 ${w.seamN}명 ${w.seamPx}px(${w.seamWho.join(" ")}) · 끝 걷는이 ${w.endWalk.length ? w.endWalk.join(",") : 0} · 끝 방밖 ${w.endOut === null ? "못 잼(옛 촬영)" : w.endOut.length ? w.endOut.join(",") : 0} · 몸겹침(둘 다 이동) ${w.bodyOv}f · 지나침 ${w.bodyStillF}f · 일하는이 최소 ${w.minWorking ?? "못 잼"}`);
fs.writeFileSync(path.join(dir, "_windows.json"), JSON.stringify({ win: WIN, totals, top: wins.slice(0, 40) }, null, 1));
process.exit(wins.some(w => w.ok) ? 0 : 1);
