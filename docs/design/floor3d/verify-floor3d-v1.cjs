/* 3D 바닥 검사 v1 (2026-11-05) — 옛 2D 바닥 DOM 검사(check-seat-*·verify-path·diag-door…)를 대신한다.
 *
 * 띄우기(WSL):   python3 docs/design/floor3d/fixture-server.py 8797          (합성 데이터 — 실데이터 0)
 * 돌리기(Windows node — WSL 엔 브라우저가 없다):
 *   cmd.exe /c "set NODE_PATH=C:\dev\ai-team-office\node_modules&& node C:\<저장소>\docs\design\floor3d\verify-floor3d-v1.cjs"
 * 환경: F3_URL(기본 http://localhost:8797) F3_OUT(찍은 것·json 자리) F3_W F3_H F3_SCHEME(dark|light) F3_PHASES(0,1,2,3,4,5,0)
 *
 * 🔴 **판정은 화면이 쓰는 수 그대로** 읽는다(window.__floor3d — 벽 상자·길·자리는 바닥 모듈의 평면도 한 벌에서 나온다).
 *    검사가 자기 사본으로 좌표를 계산하면 둘이 같이 틀린다(불변식 2).
 * 재는 것(장면마다, 걸음이 다 끝난 뒤):
 *   F1 벽 관통 0 — 걷는 발이 실제 벽 상자 안에 든 프레임 수(누적)
 *   F2 순간이동 0 — 길을 못 찾아 걸음 대신 자리를 옮긴 수(누적)
 *   F3 갇힌 자리 0 — 의자·소파 칸에서 빈칸으로 나가는 길이 없는 자리 수
 *   F4 바닥 인원 = 출근 인원, 퇴근한 사람은 퇴근 보드에만
 *   F5 구역 일치 — 회의 → 회의실 · 방 없음 → 라운지 · 나머지 → 자기 방 (방문 중인 사람은 뺀다)
 *   F6 접힌 회의 — 숨은 사람 수 = 접힌 쌍의 (그려지지 않은) 사람 수
 *   F7 이름표 안 겹침 — 보이는 이름표 상자끼리 겹친 넓이 ≤ 2px²
 *   F8 문패 = 방 수 + 2(회의실·라운지), 부서 방 data-room 은 **원래 값**(번역 안 됨)
 *   F9 이동 칩 = 걷는 수(멈춘 뒤 0)
 *   F10 방문 — 시작한 방문이 전부 끝났다(완료+취소+중단 = 시작)
 *   F11 못 놓은 사람 0 — 자리를 못 찾아 라운지 앞에 세운 횟수(누적)
 *   F12 언어 전환 — EN↔KO 한 번에 타임라인 「이동」 줄이 안 늘고, 아무도 안 움직인다(QA B1: 구역을 이름으로 기억해 가짜 이동)
 *   F14 이름표가 방 문패 머리(방 이름)를 안 덮는다 — 이름표가 문패 위 층이라 붐비는 방에선 방 이름이 사라졌다(QA 2차 N2)
 *   F13 장면 기대 — 픽스처가 장면마다 적은 「일어나야 할 것」(걸음·방문 수·숨은 사람 수·팀원 생김/사라짐 수)이 실제로 났나. 안 났으면 그 장면의 다른 초록은 무정보다
 *   ── 팀원(서브에이전트, crew-v1 2026-11-06) ── 팀원은 사람 집계(F4·F9)에서 빠진다
 *   F15 팀원 수 — 팀마다 그린 팀원 = min(6, crew), 팀장 이름표 칩의 수 = crew + crew_more(팀원 없는 팀장은 칩 없음), 머리 칩 = counts.crew
 *   F16 생김 자리 — 새 팀원은 팀장 몸 옆(≤ 0.6)에서 나온다(팀장이 안 보일 때만 예외)
 *   F17 사라짐 자리 — 끝난 팀원은 **팀장이 가던 곳**(떠날 때의 팀장 목적지) 옆 ≤ 0.5 까지 걸어가 사라진다.
 *       예외(leadMoved)는 팀장이 방 밖으로 가는 중이었거나 그 사이 목적지가 바뀐 경우뿐. 예외를 두 번 잘못 잡았다 —
 *       「팀장이 걷는 중」(전부 빠짐) → 「노린 곳에 팀장이 없다」(옛 자리 노림이 빠짐) → 「도착 때 팀장이 아직 가는 중」(같은 틱에 일어서는 팀장이 빠짐)
 *       ⚠ 0.5 는 「제자리에서 사라짐」과 가르는 값이다 — 팀원 자리는 팀장 의자에서 0.8 이상이라, 0.9 로 두면 걸어가지 않고
 *       제자리에서 사라진 팀원이 통과한다(첫 판 0.9 — 일부러 틀린 판으로 재다 드러남)
 *   F18 팀원 자리 — 정착한 팀원은 팀장 방(방 없는 팀장은 팀장 구역) 안·빈칸 위에 서고, 다른 누구와도 0.3 안으로 안 붙는다
 *   F20 팀원 기다림(오너 11-06) — 팀원이 일하는 동안 턴을 끝낸 팀장(crew_wait)은 `?` 없음·서지 않음·관제판 「차례」 줄 밖.
 *       반대쪽: 팀원이 조용한데 턴을 끝낸 팀장(waiting)은 `?` 를 그대로 띄운다
 *   F21 이름표가 몸 가까이(riverview QA 막는 것 B1, 2026-11-06) — **장면 0(방당 2~3명, 덜 붐빔)**에서 모든 이름표 아랫변이
 *       제 몸(screenOf) 위 60px 안. F7·F14 는 겹침만 막아서 표지판을 피해 120px 넘게 떠 라운지·회의실·창밖에 선 이름표·`!`·`?`를 못 봤다.
 *       붐비는 장면은 위로 쌓는 규칙상 뜰 수 있어 안 잰다(그건 겹침 0 이 지킨다)
 *   F19 팀 고름 — 팀원 이름표는 평소 숨는다. 가장 큰 팀을 고르면 그 팀원 이름표가 그린 수만큼 뜨고, 남의 팀 것은 안 뜨고,
 *       뜬 이름표가 서로·문패와 안 겹친다(F7·F14 는 숨은 이름표를 못 본다 — 고른 상태를 따로 잰다)
 * F3 은 「출입구에서 닿는가」(연결성)다 — 「옆 빈칸 하나」로 재던 v1 첫 판은 뒷벽·책상 줄 사이 주머니를 못 잡았다(QA B2).
 * 장면 6(4명 방 + 그 방으로 방문)·10(7명 방)이 그 결함을 다시 세운다. 팀원 장면은 7~9(7명 방 앞 — 그 장면은 평면도를 다시 지어 걸음이 없다).
 * 성능은 **단언하지 않고 적는다**: 프레임 p95·그리기 호출·삼각형·렌더러 이름. 헤드리스 기본은 SwiftShader 라 GPU 플래그를 주고
 * 렌더러 이름을 같이 남긴다 — 이름이 SwiftShader 면 그 p95 는 실기기 값이 아니다.
 */
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = process.env.F3_URL || "http://localhost:8797";
const OUT = process.env.F3_OUT || (__dirname + "\\..\\_out\\floor3d-verify");
const W = +(process.env.F3_W || 1320), H = +(process.env.F3_H || 900);
const SCHEME = process.env.F3_SCHEME || "dark";
const PH = (process.env.F3_PHASES || "0,1,2,3,4,5,6,7,8,9,10,0").split(",").map(Number);
const CREW_SHOW = 6;

// ── 판정 함수 — 합성 입력으로 먼저 빨강을 내 본다(눈이 있는지) ──────────────────────
function overlaps(rects){
  const bad = [];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++){
    const a = rects[i], b = rects[j];
    const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l), oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    if (ox > 0 && oy > 0 && ox * oy > 2) bad.push(`${a.n}×${b.n} ${(ox * oy).toFixed(0)}px²`);
  }
  return bad;
}
function expectedZone(s, m){
  if ((s.meetings || []).some(x => x.a === m.name || x.b === m.name)) return "__meeting";
  if (!m.room) return "__lounge";
  return m.room;
}
function zoneMismatch(s, people){
  const by = new Map(people.map(p => [p.name, p]));
  const bad = [];
  for (const m of s.members){
    if (m.status === "offline") continue;
    const p = by.get(m.name);
    if (!p){ bad.push(m.name + ": 바닥에 없다"); continue; }
    if (p.visiting || p.hidden) continue;
    const want = expectedZone(s, m);
    if (p.zone !== want) bad.push(`${m.name}: ${p.zone} ≠ ${want}`);
  }
  return bad;
}
// F15 — 팀마다 그린 수·칩의 수. people 은 바닥 debug.people() 그대로(crew = 팀장 이름, badge = 칩 글자)
function crewCountBad(s, people){
  const bad = [];
  for (const m of s.members){
    if (m.status === "offline") continue;
    const want = Math.min(CREW_SHOW, (m.crew || []).length), total = (m.crew || []).length + (m.crew_more || 0);
    const drawn = people.filter(p => p.crew === m.name && !p.leaving).length;
    if (drawn !== want) bad.push(`${m.name}: 그린 팀원 ${drawn} ≠ ${want}`);
    const lead = people.find(p => p.name === m.name);
    if (!lead) continue;                     // 바닥에 없는 사람은 F4·F5 가 잡는다
    // 팀원 없는 팀장은 칩이 **없어야** 한다(「팀 0」도 위반 — 칩이 곧 「팀장이다」라는 표시다)
    if (!total){ if (lead.badge) bad.push(`${m.name}: 팀원 0 인데 칩 ${lead.badge}`); continue; }
    const num = lead.badge ? +(lead.badge.match(/\d+/) || [NaN])[0] : 0;
    if (num !== total) bad.push(`${m.name}: 칩 ${lead.badge || "없음"} ≠ ${total}`);
  }
  return bad;
}
// F16·F17 — 바닥이 남긴 생김/사라짐 기록(팀장과의 거리). 예외는 기록에 같이 적힌 사정(팀장이 안 보임·걷던 중)만
function crewLogBad(log){
  const bad = [];
  for (const e of log){
    if (e.ev === "in" && !e.leadHidden && !(e.d <= 0.6)) bad.push(`F16 ${e.name}: 팀장과 ${e.d} 떨어져 나왔다`);
    // 예외는 「팀원이 노린 자리에 도착했을 때 팀장이 거기 없다」뿐 — 「팀장이 걷는 중」으로 빼면 픽스처의 사라짐이 전부
    // 팀장 자세 변화와 겹쳐 **F17 이 한 번도 안 섰다**(제자리에서 사라지는 틀린 판이 위반 0 으로 통과, 실측)
    if (e.ev === "out" && !e.leadMoved && !(e.d <= 0.5)) bad.push(`F17 ${e.name}: 팀장과 ${e.d} 떨어져 사라졌다`);
  }
  return bad;
}
// F18 — 정착한 팀원의 자리. zoneOf = 팀장 이름 → 기대 구역(팀장 방, 없으면 팀장이 선 구역)
function crewPlaceBad(people, zoneOf, free){
  const bad = [];
  const vis = people.filter(p => !p.hidden && !p.leaving);
  for (const p of vis){
    if (!p.crew) continue;
    if (p.zone !== zoneOf(p.crew)) bad.push(`${p.name}: 구역 ${p.zone} ≠ ${zoneOf(p.crew)}`);
    if (free && free[p.name] === false) bad.push(`${p.name}: 빈칸이 아닌 곳에 섰다`);
    for (const q of vis) if (q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 0.3) bad.push(`${p.name}↔${q.name} ${Math.hypot(q.x - p.x, q.z - p.z).toFixed(2)}`);
  }
  return bad;
}
// ⚠ F12 의 이동 수는 「언어를 두 번 바꾸는 동안」만 잰다 — 그 사이 폴링이 끼면 진짜 이동이 섞일 수 있어,
//   장면이 정착한 뒤(걸음 0)·같은 장면 고정 상태에서만 부른다
function selfTest(){
  const r = (n, l, t) => ({ n, l, t, r: l + 40, b: t + 16 });
  if (overlaps([r("a", 0, 0), r("b", 100, 0)]).length) throw new Error("자기시험: 안 겹친 것을 겹쳤다고 했다");
  if (overlaps([r("a", 0, 0), r("b", 20, 4)]).length !== 1) throw new Error("자기시험: 겹친 것을 못 잡았다");
  const s = { members: [{ name: "a", status: "working", room: "X" }, { name: "b", status: "working", room: null }, { name: "c", status: "offline" }],
              meetings: [] };
  if (zoneMismatch(s, [{ name: "a", zone: "X" }, { name: "b", zone: "__lounge" }]).length) throw new Error("자기시험: 맞는 구역을 틀렸다고 했다");
  if (zoneMismatch(s, [{ name: "a", zone: "Y" }, { name: "b", zone: "__lounge" }]).length !== 1) throw new Error("자기시험: 틀린 구역을 못 잡았다");
  if (zoneMismatch(s, [{ name: "a", zone: "X" }]).length !== 1) throw new Error("자기시험: 바닥에 없는 사람을 못 잡았다");
  // 팀원 — 맞는 것은 통과, 하나씩 틀린 것은 각각 잡는다
  const cs = { members: [{ name: "L", status: "working", crew: [{}, {}, {}, {}, {}, {}, {}], crew_more: 2 }, { name: "M", status: "working", crew: [] }] };
  const crewOf = n => Array.from({ length: n }, (_, i) => ({ name: "L~" + i, crew: "L", leaving: false }));
  const okP = [{ name: "L", badge: "팀 9" }, { name: "M", badge: null }, ...crewOf(6)];
  if (crewCountBad(cs, okP).length) throw new Error("자기시험: 맞는 팀원 수를 틀렸다고 했다 " + crewCountBad(cs, okP));
  if (crewCountBad(cs, [{ name: "L", badge: "팀 9" }, { name: "M", badge: null }, ...crewOf(7)]).length !== 1) throw new Error("자기시험: 상한 넘게 그린 것을 못 잡았다");
  if (crewCountBad(cs, [{ name: "L", badge: "팀 7" }, { name: "M", badge: null }, ...crewOf(6)]).length !== 1) throw new Error("자기시험: crew_more 를 뺀 칩을 못 잡았다");
  if (crewCountBad(cs, [{ name: "L", badge: "팀 9" }, { name: "M", badge: "팀 0" }, ...crewOf(6)]).length !== 1) throw new Error("자기시험: 팀원 없는 팀장의 칩을 못 잡았다");
  if (crewLogBad([{ ev: "in", d: 0.3 }, { ev: "out", d: 0.5 }, { ev: "in", d: 3, leadHidden: true }, { ev: "out", d: 3, leadMoved: true }]).length) throw new Error("자기시험: 맞는 생김/사라짐을 틀렸다고 했다");
  // 팀장이 걷는 중이었다는 것만으로는 빼지 않는다 — 그 예외가 F17 을 통째로 껐었다
  if (crewLogBad([{ ev: "out", name: "z", d: 1.0, leadWalking: true }]).length !== 1) throw new Error("자기시험: 팀장이 걷던 중 제자리에서 사라진 팀원을 못 잡았다");
  if (crewLogBad([{ ev: "in", name: "x", d: 4.1 }, { ev: "out", name: "y", d: 2 }]).length !== 2) throw new Error("자기시험: 출입구에서 나온 팀원·멀리서 사라진 팀원을 못 잡았다");
  const pl = [{ name: "L", x: 0, z: 0, zone: "R" }, { name: "L~1", crew: "L", x: 1, z: 0, zone: "R" }];
  if (crewPlaceBad(pl, () => "R", {}).length) throw new Error("자기시험: 맞는 팀원 자리를 틀렸다고 했다");
  if (crewPlaceBad([...pl, { name: "L~2", crew: "L", x: 1.1, z: 0, zone: "Q" }], () => "R", {}).length !== 3) throw new Error("자기시험: 남의 방·겹친 팀원을 못 잡았다");
  return 14;
}

(async () => {
  const st0 = selfTest();
  fs.mkdirSync(OUT, { recursive: true });
  const args = ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"];
  const b = await chromium.launch({ channel: "msedge", headless: true, args }).catch(() => chromium.launch({ headless: true, args }));
  const page = await (await b.newContext({ viewport: { width: W, height: H }, colorScheme: SCHEME, deviceScaleFactor: 1 })).newPage();
  const errs = [];
  page.on("pageerror", e => errs.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/status of 404/.test(m.text())) errs.push("console: " + m.text()); });
  const NPH = (await (await page.request.get(BASE + "/__phase?n=" + PH[0])).json()).phases;   // 장면 수 — 「앞 장면이 k−1 인가」 판정에 쓴다
  // F3_QS — 쿼리(예: "?scene=night"). riverview 는 장면 시간대가 시계를 따라서, 고정하지 않으면 검사가 도는 시각에 따라 다른 판을 잰다
  await page.goto(BASE + "/office.html" + (process.env.F3_QS || ""));
  await page.waitForFunction(() => window.__floor3d && window.__state && window.__floor3d.people().length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  const rows = [], fails = [];
  const fail = (k, id, msg) => fails.push(`장면${k} ${id} ${msg}`);
  let prevK = null, prevStarted = 0;
  for (const k of PH){
    const tStart = await page.evaluate(() => performance.now());     // 이 장면에서 난 팀원 생김/사라짐만 센다
    await page.request.get(BASE + "/__phase?n=" + k);
    await page.waitForFunction(n => window.__state && window.__state._phase && window.__state._phase.n === n, k, { timeout: 8000 }).catch(() => {});
    const walked = await page.waitForFunction(() => window.__floor3d.people().some(p => p.walking), null, { timeout: 2500 }).then(() => true).catch(() => false);
    if (walked){ await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}\\p${k}-walk.png` }); }
    const t0 = Date.now();
    // 걸음·방문이 다 끝날 때까지(방문은 도착 3.2초 머문 뒤 돌아온다)
    await page.waitForFunction(() => window.__floor3d.people().every(p => !p.walking && !p.visiting), null, { timeout: 45000 }).catch(() => {});
    const settleMs = Date.now() - t0;
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}\\p${k}.png` });
    const m = await page.evaluate(() => {
      const s = window.__state, f = window.__floor3d;
      const tags = [...document.querySelectorAll(".f3p:not(.hide)")].map(e => { const r = e.querySelector(".in").getBoundingClientRect();
        return { n: e.querySelector(".tag").textContent, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
      const plates = [...document.querySelectorAll(".f3r")].map(e => ({ room: e.dataset.room, kind: e.dataset.kind }));
      const heads = [...document.querySelectorAll(".f3r .hd")].map(e => { const r = e.getBoundingClientRect();
        return { n: "문패:" + e.closest(".f3r").dataset.room, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
      const pegs = [...document.querySelectorAll("#pegs .peg")].map(e => e.dataset.name);
      const chip = +document.querySelector("#chipMove b").textContent;
      const cc = document.querySelector("#chipCrew b");
      const people = f.people();
      // 팀원이 선 칸이 빈칸인가 — 바닥의 길 찾기 격자 그대로 묻는다
      // ⚠ 반올림한 p.x·p.z 로 navFree 를 물으면 칸 경계에 선 팀원이 옆 칸(막힌 칸)으로 잡혔다(거짓 빨강 — 11-06).
      //   바닥이 반올림 전 좌표로 잰 `free` 를 쓴다
      const free = Object.fromEntries(people.filter(p => p.crew).map(p => [p.name, p.free]));
      return { s, people, stats: f.stats(), tags, plates, heads, pegs, chip, crewChip: cc ? +cc.textContent : null, free,
               // 이동 칩은 사람(세션) 수다 — 팀원 걸음은 안 센다(crew-v1)
               walking: people.filter(p => p.walking && !p.crew).length, crewLog: f.crewLog ? f.crewLog() : [],
               visits: window.__visitStats() };
    });
    const { s, people, stats } = m;
    const onFloor = people.filter(p => !p.leaving && !p.crew);
    const off = s.members.filter(x => x.status === "offline").map(x => x.name).sort();
    if (stats.wallHits) fail(k, "F1", `벽 관통 ${stats.wallHits} — ${JSON.stringify(stats.wallSamples.slice(0, 3))}`);
    if (stats.noPath) fail(k, "F2", `순간이동 ${stats.noPath}`);
    if (stats.sealedSeats) fail(k, "F3", `갇힌 자리 ${stats.sealedSeats}`);
    if (onFloor.length !== s.members.length - off.length) fail(k, "F4", `바닥 ${onFloor.length} ≠ 출근 ${s.members.length - off.length}`);
    if (JSON.stringify([...m.pegs].sort()) !== JSON.stringify(off)) fail(k, "F4", `퇴근 보드 ${m.pegs} ≠ ${off}`);
    const zb = zoneMismatch(s, onFloor); if (zb.length) fail(k, "F5", zb.join("; "));
    // 접힘 — meetGroups 와 같은 규칙(두 줄·사람 공유 금지)을 화면이 아니라 상태에서 다시 세지 않는다: 숨은 사람이 회의 참가자 안에 있나만 본다
    const hidden = people.filter(p => p.hidden).map(p => p.name);
    const inMeet = new Set((s.meetings || []).flatMap(x => [x.a, x.b]));
    if (hidden.some(n => !inMeet.has(n))) fail(k, "F6", `회의 밖 사람이 숨었다: ${hidden}`);
    const ov = overlaps(m.tags); if (ov.length) fail(k, "F7", `이름표 겹침 ${ov.length}: ${ov.slice(0, 4).join(", ")}`);
    // F14 — 사람 이름표가 방 문패 머리(방 이름)를 덮지 않는다(QA 2차 N2). 문패끼리·이름표끼리는 F7·평면도가 본다
    const ovh = overlaps([...m.heads, ...m.tags]).filter(x => (x.match(/문패:/g) || []).length === 1);
    if (ovh.length) fail(k, "F14", `이름표가 문패를 덮음 ${ovh.length}: ${ovh.slice(0, 4).join(", ")}`);
    // 집합으로 댄다 — 책상 수가 바뀐 방은 다시 지어져 문패 DOM 순서가 바뀐다(화면 자리는 평면도가 정하고 DOM 순서는 뜻이 없다)
    const depts = m.plates.filter(p => p.kind === "dept").map(p => p.room).sort();
    if (m.plates.length !== s.rooms.length + 2 || JSON.stringify(depts) !== JSON.stringify([...s.rooms].sort())) fail(k, "F8", `문패 ${JSON.stringify(depts)} ≠ ${JSON.stringify(s.rooms)}`);
    if (m.chip !== m.walking) fail(k, "F9", `이동 칩 ${m.chip} ≠ 걷는 수 ${m.walking}`);
    const v = m.visits; if (v.started !== v.completed + v.cancelled + (v.aborted || 0)) fail(k, "F10", `방문 시작 ${v.started} ≠ 완료 ${v.completed} + 취소 ${v.cancelled} + 중단 ${v.aborted}`);
    if (stats.unplaced) fail(k, "F11", `못 놓은 사람 ${stats.unplaced}`);
    // F12 — 언어를 두 번 바꿔(원래대로) 타임라인에 **무슨 줄이든** 붙었나·좌표가 움직였나를 댄다.
    // ⚠ 줄 수의 차로 재지 않는다 — 타임라인은 120줄 상한이라 새 줄이 옛 줄을 밀어내 차가 음수가 됐다(첫 실행).
    //   「전환 전 맨 위 줄이 지금 몇 번째인가」 = 그 앞에 붙은 줄 수다
    const lang = await page.evaluate(async () => {
      // 걷거나 방문 중인 사람은 좌표 비교에서 뺀다 — 정착 판정 직후에 방문이 출발하면 그 걸음이 「언어 전환에 움직임」으로 잡혔다(거짓 빨강, 실측)
      const pos = () => Object.fromEntries(window.__floor3d.people().map(p => [p.name, p.walking || p.visiting ? null : [p.x, p.z]]));
      const top = window.__allTl[0], p0 = pos();
      for (let i = 0; i < 2; i++){
        const btn = [...document.querySelectorAll("#lang button")].find(b => !b.classList.contains("on"));
        btn.click(); await new Promise(r => setTimeout(r, 250));
      }
      const p1 = pos();
      const moved = Object.keys(p0).filter(n => p0[n] && p1[n] && Math.hypot(p1[n][0] - p0[n][0], p1[n][1] - p0[n][1]) > 0.01);
      const tl = window.__allTl;
      const added = top ? (tl.indexOf(top) < 0 ? tl.length : tl.indexOf(top)) : tl.length;
      return { added, kinds: tl.slice(0, added).map(e => e.kind + ":" + e.who), moved };
    });
    if (lang.added) fail(k, "F12", `언어 전환이 타임라인 줄 ${lang.added}개를 만들었다: ${lang.kinds.slice(0, 6)}`);
    if (lang.moved.length) fail(k, "F12", `언어 전환에 움직인 사람: ${lang.moved}`);
    // ── 팀원(crew-v1) ──
    const cb = crewCountBad(s, people); if (cb.length) fail(k, "F15", cb.join("; "));
    const wantChip = s.counts && s.counts.crew != null ? s.counts.crew : null;
    if (m.crewChip !== wantChip) fail(k, "F15", `머리 칩 ${m.crewChip} ≠ counts.crew ${wantChip}`);
    const log = m.crewLog.filter(e => e.t >= tStart);
    for (const x of crewLogBad(log)) fail(k, x.slice(0, 3), x.slice(4));
    // 팀원 구역 = 팀장 방. 방 없는 팀장의 팀원은 **라운지**(팀장이 회의에 가도 따라가지 않는다 — QA 비4)
    const leadZone = n => { const L = s.members.find(x => x.name === n); return L && L.room ? L.room : "__lounge"; };
    const pb = crewPlaceBad(people, leadZone, m.free); if (pb.length) fail(k, "F18", pb.slice(0, 6).join("; "));
    const crewIn = log.filter(e => e.ev === "in").length, crewOut = log.filter(e => e.ev === "out").length;
    // F20 — 「팀원 기다림」(오너 11-06): 팀원이 일하는 동안 턴을 끝낸 팀장은 **사람 차례로 안 그린다** —
    //   바닥에서 `?`(waiting 표식) 없음·서지 않음, 관제판 「차례」 줄에 없음, 머리 「차례」 칩 = counts.waiting.
    //   반대쪽도 본다: 팀원이 조용한 채 턴을 끝낸 팀장(waiting)은 여전히 `?` 를 띄운다
    const cw = await page.evaluate(() => {
      const byName = n => [...document.querySelectorAll(".f3p:not(.crew)")].find(e => (e.querySelector(".tag .nm") || {}).textContent === n);
      const turnRow = [...document.querySelectorAll(".brow")].find(r => r.querySelector(".bk.turn"));
      const turnNames = turnRow ? [...turnRow.querySelectorAll(".who")].map(w => w.dataset.name) : [];
      const chips = [...document.querySelectorAll("#chips .chip")].map(c => c.textContent);
      return { s: window.__state.members.filter(m => m.status === "crew_wait" || m.status === "waiting").map(m => {
                 const el = byName(m.name); const p = window.__floor3d.people().find(q => q.name === m.name);
                 return { n: m.name, st: m.status, mark: el ? el.classList.contains("waiting") : null, pose: p && p.pose,
                          moving: !!(p && (p.walking || p.visiting || p.hidden)), atDesk: !!m.room }; }),
               turnNames, waitingCount: window.__state.counts.waiting };
    });
    for (const x of cw.s){
      if (x.st === "crew_wait"){
        if (x.mark) fail(k, "F20", `${x.n}: 팀원 기다림인데 \`?\`(차례 표식)가 떴다`);
        if (!x.moving && x.atDesk && x.pose === "stand") fail(k, "F20", `${x.n}: 팀원 기다림인데 서 있다(차례 자세)`);
        if (cw.turnNames.includes(x.n)) fail(k, "F20", `${x.n}: 팀원 기다림인데 관제판 「차례」 줄에 있다`);
      } else if (x.st === "waiting" && !x.moving && x.mark === false && !s.members.find(m => m.name === x.n).blocked)
        fail(k, "F20", `${x.n}: 차례인데 \`?\` 가 없다`);
    }
    const crewWaitN = cw.s.filter(x => x.st === "crew_wait").length;
    // F21 — 덜 붐비는 장면(0)에서 이름표가 몸 가까이 섰나
    if (s._phase && s._phase.n === 0){
      const lifts = await page.evaluate(() => {
        const f = window.__floor3d, out = [];
        for (const p of f.people()){
          if (p.crew || p.hidden || p.walking) continue;
          const el = [...document.querySelectorAll(".f3p:not(.crew)")].find(e => (e.querySelector(".tag .nm") || {}).textContent === p.name);
          const sc = f.screenOf(p.name); if (!el || !sc) continue;
          const r = el.querySelector(".tag").getBoundingClientRect(); if (!r.width) continue;
          out.push([p.name, Math.round(sc.y - r.bottom)]);
        }
        return out;
      });
      const far = lifts.filter(([, d]) => d > 60);
      if (far.length) fail(k, "F21", `이름표가 몸에서 60px 넘게 떴다: ${far.map(([n, d]) => n + " " + d + "px").join(", ")}`);
    }
    // F19 — 팀을 고르면 그 팀원 이름표가 뜨고(그린 수만큼), 뜬 이름표가 서로·문패와 안 겹친다.
    // 평소엔 팀원 이름표가 숨어 있어 F7·F14 가 그것을 **한 번도 안 본다** — 고른 상태를 따로 재야 한다
    const big = s.members.filter(x => x.status !== "offline" && (x.crew || []).length).sort((a, b) => b.crew.length - a.crew.length)[0];
    if (big){
      const clicked = await page.evaluate(lead => {
        const el = [...document.querySelectorAll(".f3p:not(.crew)")].find(e => (e.querySelector(".tag .nm") || {}).textContent === lead);
        if (!el) return false;
        el.querySelector(".tag").click();
        return true;
      }, big.name);
      await page.waitForTimeout(400);
      if (clicked) await page.screenshot({ path: `${OUT}\\p${k}-sel.png` });
      const sel = !clicked ? { err: "팀장 이름표 없음" } : await page.evaluate(async lead => {
        const rect = e => { const r = e.querySelector(".in").getBoundingClientRect(); return { n: e.querySelector(".tag").textContent, l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        const tags = [...document.querySelectorAll(".f3p:not(.hide)")].map(rect);
        const heads = [...document.querySelectorAll(".f3r .hd")].map(e => { const r = e.getBoundingClientRect();
          return { n: "문패:" + e.closest(".f3r").dataset.room, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
        const shown = [...document.querySelectorAll(".f3p.crew.sel .tag")].filter(t => t.offsetWidth > 0).length;
        // 보이는 팀원만 — 꽉 찬 방에서 설 곳이 없어 숨긴 팀원은 이름표도 없다(그 수는 F15 칩이 본다)
        // 간이 모드(좁은 창)에선 골라도 팀원 이름표를 안 띄운다 — 기대 0
        const small = !!document.querySelector(".f3l.small");
        const drawn = small ? 0 : window.__floor3d.people().filter(p => p.crew === lead && !p.leaving && !p.hidden).length;
        const shot = document.querySelectorAll(".f3p.crew:not(.sel) .tag");
        const leak = [...shot].filter(t => t.offsetWidth > 0).length;        // 안 고른 팀의 팀원 이름표가 떠 있다
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        await new Promise(r => setTimeout(r, 300));
        return { tags, heads, shown, drawn, leak };
      }, big.name);
      if (sel.err) fail(k, "F19", `${big.name}: ${sel.err}`);
      else {
        if (sel.shown !== sel.drawn) fail(k, "F19", `${big.name} 팀을 골랐는데 팀원 이름표 ${sel.shown} ≠ 그린 팀원 ${sel.drawn}`);
        if (sel.leak) fail(k, "F19", `안 고른 팀의 팀원 이름표 ${sel.leak}개가 떠 있다`);
        const o1 = overlaps(sel.tags); if (o1.length) fail(k, "F19", `${big.name} 팀 고름 — 이름표 겹침 ${o1.length}: ${o1.slice(0, 4).join(", ")}`);
        const o2 = overlaps([...sel.heads, ...sel.tags]).filter(x => (x.match(/문패:/g) || []).length === 1);
        if (o2.length) fail(k, "F19", `${big.name} 팀 고름 — 이름표가 문패를 덮음 ${o2.length}: ${o2.slice(0, 4).join(", ")}`);
      }
    }
    // F13 — 장면이 재겠다는 것을 실제로 일으켰나(픽스처 expect). 앞 장면이 k−1 일 때만 기대가 선다(기대는 그 전이를 전제로 적혔다)
    const ex = (s._phase && s._phase.expect) || {};
    if (prevK !== null && (prevK + 1) % NPH === k){
      if (ex.walk && !walked) fail(k, "F13", "걸음이 안 났다 — 이 장면의 F1·F2 초록은 무정보다");
      if (ex.visit && v.started - prevStarted < ex.visit) fail(k, "F13", `방문 ${v.started - prevStarted}건 < 기대 ${ex.visit}`);
      if (ex.hidden != null && hidden.length !== ex.hidden) fail(k, "F13", `숨은 사람 ${hidden.length} ≠ 기대 ${ex.hidden}`);
      // 팀원 생김·사라짐은 **걸어서** 난 것만 기록된다(바로 놓은 것은 기록 없음) — 수가 모자라면 F16·F17 의 초록은 무정보다
      if (ex.crewIn != null && crewIn !== ex.crewIn) fail(k, "F13", `팀장 옆에서 나온 팀원 ${crewIn} ≠ 기대 ${ex.crewIn}`);
      if (ex.crewOut != null && crewOut !== ex.crewOut) fail(k, "F13", `팀장에게 돌아가 사라진 팀원 ${crewOut} ≠ 기대 ${ex.crewOut}`);
      // 팀원 기다림 팀장이 장면에 실제로 있나 — 0 이면 F20 의 초록은 무정보다
      if (ex.crewWait != null && crewWaitN !== ex.crewWait) fail(k, "F13", `팀원 기다림 팀장 ${crewWaitN} ≠ 기대 ${ex.crewWait}`);
    }
    prevK = k; prevStarted = v.started;
    rows.push({ k, phase: s._phase, walked, settleMs, hidden, visits: v, crew: { drawn: people.filter(p => p.crew).length, in: crewIn, out: crewOut, cramped: stats.crewCramped }, perf: { p95: stats.frameP95, calls: stats.calls, tri: stats.triangles, gl: stats.gl } });
  }
  await b.close();
  if (errs.length) fails.push("페이지 오류 " + errs.length + ": " + errs.slice(0, 3).join(" | "));
  fs.writeFileSync(`${OUT}\\verify.json`, JSON.stringify({ W, H, SCHEME, rows, fails }, null, 1));
  // 요약 첫 낱말이 판정이다 — 위반 수를 먼저 말한다
  console.log(`위반 ${fails.length}건 · 장면 ${rows.length}개 · 자기시험 ${st0}건 · ${W}x${H} ${SCHEME}`);
  for (const f of fails) console.log("  ✗ " + f);
  for (const r of rows) console.log(`  장면${r.k} ${r.phase && r.phase.name} · 걸음 ${r.walked ? "있음" : "없음"} · 정착 ${(r.settleMs / 1000).toFixed(1)}초 · ` +
    `팀원 ${r.crew.drawn}(나옴 ${r.crew.in}·돌아감 ${r.crew.out}) · p95 ${r.perf.p95}ms · 그리기 ${r.perf.calls} · 삼각형 ${r.perf.tri}`);
  console.log("  렌더러: " + (rows[0] && rows[0].perf.gl));
  process.exitCode = fails.length ? 1 : 0;
})().catch(e => { console.error("검사 중단 " + e.stack); process.exitCode = 2; });
