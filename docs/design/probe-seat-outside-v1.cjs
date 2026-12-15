// 자리 이탈 실측 — **시간 축**으로 잰다 (사용자 신고: 「이친구들은 왜 복도에 있지」)
//
// ⚠ **정적 렌더로는 안 잡힌다.** design 이 인원 2~6명으로 정적 재측정해 전부 0명을 냈고
// 내 안정-상태 측정도 0px 였다. 결함은 **인원이 바뀌는 전이 구간에만** 나타난다.
// 「안 잰 축의 침묵을 무죄로 읽지 않는다」가 이 파일의 존재 이유다.
//
// 재는 것: 캐릭터가 **`walk` 표시 없이**(=이동 중이 아닌 것으로 읽히는 상태로)
// 자기 방 카드 **밖**에 머문 구간. `walk` 중에는 이름표가 숨겨지므로,
// **이름표가 보이는 채 카드 밖**이 사용자가 본 그림이다.
//
// 흔드는 축 둘 — 하나만 흔들면 그 경로를 안 지난다:
//   ① 편성 교체(방마다 줄 수가 달라진다) ② **회의 토글**(방의 배치 인원이 실제로 바뀐다)
//
// 실행: powershell.exe -NoProfile -Command '$env:NODE_PATH="<홈>\work\webapp\node_modules"; node <이 파일> [폭] [--old <파일>]'
const { chromium } = require("playwright");
const fs = require("fs");
const W = Number(process.argv[2] || 1280);
const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: W, height: 1250 } });
  let flip = 0;
  await p.route("**/out/state.json", async route => {
   try {
    const res = await route.fetch();
    const s = await res.json();
    const rooms = (s.rooms || []).filter(x => x !== "미배정");
    // 폴링마다 편성을 바꾼다 — **줄 수가 바뀌어야 레이아웃이 움직인다**
    const plans = [[1,5,1,2,1,1],[4,1,3,1,1,1],[2,2,2,2,2,1],[5,1,1,1,1,1]];
    const plan = plans[(flip++) % plans.length];
    let ri = 0, left = plan[0];
    for (const m of s.members) {
      while (left <= 0 && ri < plan.length - 1) { ri++; left = plan[ri]; }
      m.room = rooms[ri % rooms.length]; m.status = "working"; left--;
    }
    s.visits = [];
    // ⚠ **회의를 켰다 껐다 한다.** 회의는 그 방의 **배치 인원을 바꾼다**(참가자는
    // 회의실로 빠지고 자리엔 빈 의자만 남는다) — 줄 수가 바뀌고 카드 높이가 재계산된다.
    // PM 이 좁힌 「인원이 바뀌는 순간」이 이것이다. 편성만 흔들면 이 경로를 안 지난다.
    const on = (flip % 2) === 1;
    if (on) {
      const g = {};
      for (const m of s.members) (g[m.room] ||= []).push(m.name);
      const rs = Object.keys(g).filter(k => g[k].length >= 2);
      s.meetings = rs.length >= 2 ? [{ a: g[rs[0]][0], b: g[rs[1]][0], n: 5 },
                                     { a: g[rs[0]][1], b: g[rs[1]][1], n: 4 }] : [];
    } else s.meetings = [];
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(s) });
   } catch (e) { try { route.abort(); } catch (_) {} }   // 브라우저가 닫힌 뒤 도는 콜백
  });
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await p.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await p.goto("http://localhost:8788/office.html");
  await p.waitForTimeout(3000);

  // ⚠ **렌더 호출을 센다.** 이걸 안 세면 폴링 사이(최대 2초)를 결함으로 읽는다 —
  // 그 동안 `window.__state` 는 새것이고 화면은 옛것이라 **당연히** 어긋난다.
  // 실제로 그 착각으로 「카드 밖 3건·1.2초」를 결함으로 보고할 뻔했다.
  await p.evaluate(() => {
    window.__renderN = 0;
    const orig = window.render;
    window.render = function(){ window.__renderN++; return orig.apply(this, arguments); };
  });
  const worst = await p.evaluate(() => new Promise(resolve => {
    const of = document.getElementById("office");
    const rel = (e, or) => { const bb = e.getBoundingClientRect();
      return { x0: bb.left-or.left, x1: bb.right-or.left, y0: bb.top-or.top, y1: bb.bottom-or.top }; };
    let frames = 0, sampled = 0;
    const runs = new Map();     // 이름 → { t0, x, y, over, room, cls }
    const done = [];            // 끝난 「멈춘 채 카드 밖」 구간
    const t0 = performance.now();
    const tick = () => {
     try {
      frames++;
      const now = performance.now();
      const s = window.__state;
      if (s) {
        const or = of.getBoundingClientRect();
        const seen = new Set();
        for (const el of document.querySelectorAll(".char")) {
          const nm = (el.querySelector(".tag")||{}).textContent || "?";
          const m = s.members.find(x => x.name === nm);
          if (!m || !m.room) continue;
          if ((s.meetings||[]).some(t => t.a === nm || t.b === nm)) continue;   // 회의실이 제자리
          const card = document.querySelector(`.room[data-room="${CSS.escape(m.room)}"]`);
          if (!card) continue;
          const C = rel(card, or), B = rel(el, or);
          sampled++;
          const over = Math.max(C.y0-B.y0, B.y1-C.y1, C.x0-B.x0, B.x1-C.x1);
          // ⚠ **좌표는 rect 로 재고 허용 오차를 준다.** `style.transform` 은 CSS transition
          // 중에 **목표 좌표로 고정**돼 있어서, 움직이는 동안 「안 움직였다」로 센다(과대).
          // 반대로 rect 를 오차 없이 비교하면 캐릭터의 ±1.5px 까딱임(bob) 때문에
          // **「같은 자리」가 영영 성립 안 한다**(과소, design 이 겪은 쪽).
          // 애니메이션이 있는 화면에서 「같은 자리」는 허용 오차 없이 성립하지 않는다.
          const x = Math.round(B.x0), y = Math.round(B.y0);
          // 「걷는 중」은 통로에 있는 게 정상이다. 재는 것은 **멈춘 채 카드 밖**뿐이다
          const bad = over > 2 && !el.classList.contains("walk");
          if (!bad) continue;
          seen.add(nm);
          const r = runs.get(nm);
          const SAME = 4;   // bob 허용 오차
          if (r && Math.abs(r.x - x) <= SAME && Math.abs(r.y - y) <= SAME) {
            r.t1 = now; r.over = Math.round(over); r.renderEnd = window.__renderN; }
          else {
            if (r && r.t1 - r.t0 >= 0) done.push({ ...r, sec: +((r.t1-r.t0)/1000).toFixed(2) });
            runs.set(nm, { nm, room: m.room, x, y, t0: now, t1: now, over: Math.round(over),
                           renderAt: window.__renderN,
                           cls: [...el.classList].filter(c=>c!=="char").join(" ") });
          }
        }
        for (const [nm, r] of [...runs]) if (!seen.has(nm)) {
          if (r.t1 - r.t0 >= 0) done.push({ ...r, sec: +((r.t1-r.t0)/1000).toFixed(2) });
          runs.delete(nm);
        }
      }
     } catch (e) { resolve({ crashed: String(e).slice(0, 200), frames, sampled }); return; }
      if (now - t0 < 12000) requestAnimationFrame(tick);
      else {
        for (const r of runs.values()) if (r.t1 - r.t0 >= 0) done.push({ ...r, sec: +((r.t1-r.t0)/1000).toFixed(2) });
        // 렌더가 그 사이 **한 번이라도 돌았는데도** 자리가 틀렸을 때만 결함이다
        const real = done.filter(r => (r.renderEnd ?? r.renderAt) > r.renderAt);
        const pollOnly = done.length - real.length;
        real.sort((a,b) => b.sec - a.sec);
        resolve({ frames, sampled, stuck: real.slice(0, 6), stuckCount: real.length, pollOnly });
      }
    };
    requestAnimationFrame(tick);
  }));
  console.log(JSON.stringify({ width: W, ...worst }, null, 1));
  // ⚠ 도구가 죽은 것을 「위반 0」으로 읽지 않는다 (design 불변식 35)
  if (worst.crashed) { console.log("BROKEN: 표본 수집 루프가 죽었다 —", worst.crashed);
                       await b.close(); process.exit(2); }
  if (!worst.sampled) console.log("표본 0 — 못 쟀다. 0 은 통과가 아니다");
  else console.log(worst.stuckCount
    ? `FOUND: **렌더가 돌았는데도 카드 밖** ${worst.stuckCount}건, 최장 ${worst.stuck[0].sec}s (${worst.stuck[0].nm}@${worst.stuck[0].room} ${worst.stuck[0].over}px, cls="${worst.stuck[0].cls}")`
    : `CLEAN: 표본 ${worst.sampled}건 · 렌더 후에도 카드 밖 0건 (폴링 사이 어긋남 ${worst.pollOnly}건은 결함이 아니라 제외)`);
  await p.unrouteAll({ behavior: "ignoreErrors" });
  await b.close();
})();
