// 걷는 사람끼리 몸통 겹침 검사 (design 10-14 「복도 세로 겹침」 — en8 f120~126 dev·QA 한 기둥)
//
// 재는 것: **같은 프레임에서 걷는 사람(.walk) 쌍의 몸통 rect 가 겹치는 프레임 수.** 창 전체 0 이 조건.
//   이름표가 아니라 몸통이다 — 걷는 중엔 이름표가 없어서 이름표 겹침은 늘 0 이었는데 몸은 겹쳤다.
//   `.walk` 에는 **출발을 기다리며 옛 자리에 선 사람**도 든다(capture.cjs 도 그렇게 센다).
//
// 왜 픽스처인가: 라이브는 그날 누가 동시에 움직이느냐에 달려 초록이 우연일 수 있다.
//   여기선 매 회차 **동시에** 방을 바꾼다 — 맞교환(마주 지나침)·같은 방향 둘(세로 포개짐)·셋 이상.
//   회차 사이 state 는 route 가 돌려주는 값을 바꾸고 화면의 `tick()` 을 부른다(폴링과 같은 경로).
//
// 판정 (design 10-14 ①, HANDOVER §6 `467ef83`):
//   ⓐ 둘 다 움직이는 겹침 0 · ⓑ 출발 대기자(`.walk.hold`, 옛 자리에 선 사람)와의 **완전 포개짐**도
//   빨강 — 중심 거리 < 몸 폭 절반(선 사람끼리 포개지면 en8 f121 의 기둥) · 부분 겹침은 앞뒤가 읽혀 통과.
//   + `hold` 를 단 채 움직인 표본이 있으면 빨강(세는 도구가 `.walk:not(.hold)` 를 믿는다).
//
// ⚠ **방 대이동(자리 재사용)을 판정에서 뺀 전제** — 조건부 사실이다:
//   왜 지금 안 생기나: 팀 축 화면은 방 = 부서라 자리가 안 바뀌고, 걷는 일은 방문·회의·라운지뿐이다.
//     한 틱에 바뀌는 편성이 그것뿐이라 「떠나는 사람의 자리」와 「들어오는 사람의 목적지」가 안 겹친다.
//   깨지는 트리거: 한 틱에 방 편성 2개 이상 변경 · 부서 전환 기능 · 팀이 커져 한 방 정원이 찰 때
//     (자리 번호가 재사용된다). 트리거가 오면 out:true 회차를 판정에 넣고 다시 잰다 — 1인 통로에선
//     시차로 못 풀어서, 비켜 설 자리(문 안 대기 칸 같은)가 필요해진다.
//
// ⚠ 빨강을 낼 수 있어야 한다 — 인자로 잴 office.html 을 받는다. 옛 판은 빨강이어야 한다.
// 실행: cmd.exe /c "set NODE_PATH=C:\dev\ai-team-office\node_modules&& node <이 파일> <office.html> [회차수]"
const { chromium } = require("playwright");
const fs = require("fs");
const HTML = process.argv[2];
const ROUNDS = +(process.argv[3] || 6);
if (!HTML || !fs.existsSync(HTML)) { console.error("잴 office.html 경로를 달라: " + HTML); process.exit(2); }
const body = fs.readFileSync(HTML, "utf8");

(async () => {
  const live = await (await fetch("http://localhost:8788/out/state.json")).json();
  const R = live.rooms.filter(r => r).slice(0, 6);
  if (R.length < 6) { console.error("방이 6개 미만"); process.exit(2); }
  const tpl = live.members[0];
  const names = ["planner", "PM", "dev", "QA", "design", "tw", "loganalyst", "ERP"];
  const mk = (name, room) => ({ ...tpl, name, room, status: "working", guest: false, act: "run",
    act_target: "", target_scope: "none", verb: "run", target: "", blocked: false, age_sec: 5 });
  // 회차별 배치 — 0 은 시작. 이웃 회차 사이에 3~5명이 **동시에** 옮긴다
  // 판정 회차는 **팀 축 화면에서 실제로 나는 동선**이다 — 방은 부서라 자리는 안 바뀌고,
  // 걷는 일은 방문·회의 시작/끝뿐이다(GIF en8·en9 의 겹침도 전부 방문 중이었다).
  // ⚠ **방 대이동은 판정 밖**(out:true) — 여럿이 방을 맞바꾸면 떠나는 사람의 자리가 들어오는
  //   사람의 목적지가 된다(자리 번호 재사용). 통로는 한 사람 폭이라 먼저 가는 쪽이 상대가 **아직
  //   선 자리**에 도착한다 — 시차로는 못 푼다. 수치는 찍되 빨강으로 치지 않는다.
  const plans = [
    { p: [0, 0, 1, 2, 3, 4, 5, 5] },
    { visits: [["dev", "tw"], ["QA", "planner"], ["tw", "loganalyst"], ["PM", "dev"], ["loganalyst", "QA"]], gap: 2500 },  // GIF 처럼
    { meet: [["planner", "dev"], ["QA", "design"]] },                      // 회의 둘이 동시에 시작
    { meet: [] },                                                         // 동시에 끝
    { meet: [["PM", "tw"], ["loganalyst", "ERP"]], visits: [["dev", "QA"]], gap: 0 },   // 회의 시작 + 방문 동시
    { meet: [] },
    { visits: [["design", "ERP"], ["tw", "PM"], ["ERP", "dev"], ["planner", "QA"], ["QA", "loganalyst"], ["dev", "design"]], gap: 1200 },  // 방문 촘촘히
    { p: [3, 3, 1, 2, 0, 4, 5, 5], out: true },   // 방 대이동 — 판정 밖
    { p: [0, 0, 2, 1, 3, 4, 5, 5], out: true },   // dev↔QA 자리 맞교환 — 판정 밖
    { p: [0, 0, 1, 2, 3, 4, 5, 5], out: true },
  ];
  let fx = null;
  let cur = plans[0].p, meet = [];
  const setRound = i => { const r = plans[i % plans.length]; if (r.p) cur = r.p; if (r.meet) meet = r.meet;
    fx = { ...live, meetings: meet.map(([a, b]) => ({ a, b, n: 3 })), visits: [],
           members: names.map((n, k) => mk(n, R[cur[k]])) }; return r; };
  setRound(0);

  const b = await chromium.launch({ headless: true });
  const page = await (await b.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 })).newPage();
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  await page.route("**/out/state.json", r => r.fulfill({ body: JSON.stringify(fx), contentType: "application/json" }));
  await page.goto("http://localhost:8788/office.html");
  await page.waitForFunction(() => window.__state && document.querySelector(".room"), null, { timeout: 15000 });
  await page.waitForTimeout(3000);

  const rows = [];
  for (let i = 1; i <= ROUNDS; i++) {
    const round = setRound(i);
    const r = await page.evaluate(async ([visits, gap]) => {
      const ov = (p, q) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
      // 겹친 프레임을 **둘 다 움직이는 중**(통로에서 포개짐·마주침)과 **한쪽이 출발 대기**(옛 자리에
      // 걷는 자세로 선 사람 앞을 지나감)로 가른다 — 앞의 것이 GIF 의 결함, 뒤의 것은 앉은 사람 앞을
      // 지나가는 것과 같은 그림이다. **판정은 앞의 것(둘 다 움직임)으로 한다.** 뒤의 것은 수를 찍는다 —
      // capture.cjs·pick-window 는 .walk 로 세므로 거기선 둘이 합쳐 보인다(대기자도 .walk 를 단다)
      const out = { frames: 0, bad: 0, both: 0, stack: 0, holdMoved: 0, walkFrames: 0, pairs: {} };
      const last = new Map();
      await tick();
      (visits || []).forEach(([a, b], k) => setTimeout(() => window.__forceVisit(a, b), k * gap));
      const t0 = performance.now();
      let quiet = 0;
      while (performance.now() - t0 < (visits ? 26000 : 12000)) {
        await new Promise(r => requestAnimationFrame(r));
        out.frames++;
        const w = [...chars].filter(([, c]) => c.el.classList.contains("walk"))
          .map(([n, c]) => { const r = c.el.querySelector(".body").getBoundingClientRect();
            const l = last.get(n); const mv = !!l && (Math.abs(l.x - r.left) > 0.3 || Math.abs(l.y - r.top) > 0.3);
            if (mv && c.el.classList.contains("hold")) out.holdMoved++;
            return [n, r, mv]; });
        last.clear(); for (const [n, r] of w) last.set(n, { x: r.left, y: r.top });
        if (!w.length) { if (++quiet > 30 && out.walkFrames && !visits) break; continue; }
        quiet = 0; out.walkFrames++;
        let hit = false, both = false, stack = false;
        for (let a = 0; a < w.length; a++) for (let b = a + 1; b < w.length; b++)
          if (ov(w[a][1], w[b][1])) { hit = true; if (w[a][2] && w[b][2]) both = true;
            else { const p = w[a][1], q = w[b][1];
              const cd = Math.hypot((p.left + p.right - q.left - q.right) / 2, (p.top + p.bottom - q.top - q.bottom) / 2);
              if (cd < Math.min(p.width, q.width) / 2) stack = true; } const k = [w[a][0], w[b][0]].sort().join("·"); out.pairs[k] = (out.pairs[k] || 0) + 1; }
        if (hit) out.bad++;
        if (both) out.both++;
        if (stack) out.stack++;
      }
      out.plan = (window.__planTrace || []).slice(-8);
      return out;
    }, [round.visits || null, round.gap || 0]);
    rows.push({ i, swap: !!round.out, kind: [round.meet ? (round.meet.length ? "회의 시작" : "회의 끝") : "", round.visits ? "방문" : "", round.p ? "방 대이동" : ""].filter(Boolean).join("+"), ...r });
    await page.waitForTimeout(800);
  }
  await b.close();
  console.log(`잰 판 ${HTML} · ${new Date().toTimeString().slice(0, 8)} · 회차 ${ROUNDS} · 오류 ${errs.length}`);
  let bad = 0, walk = 0, swapBad = 0, waitOnly = 0;
  for (const r of rows) {
    if (r.swap) swapBad += r.bad; else { bad += r.both + r.stack + r.holdMoved; waitOnly += r.bad - r.both - r.stack; }
    walk += r.walkFrames;
    const pairs = Object.entries(r.pairs).map(([k, v]) => `${k} ${v}`).join(", ");
    console.log(`  회차 ${r.i} ${r.kind}${r.swap ? "(판정 밖)" : ""}: 걷는 프레임 ${String(r.walkFrames).padStart(4)} · 겹친 프레임 ${String(r.bad).padStart(3)}(둘 다 움직임 ${r.both} · 대기자와 포개짐 ${r.stack}${r.holdMoved ? " · hold 인데 움직임 " + r.holdMoved : ""})${pairs ? " (" + pairs + ")" : ""}`);
    if (process.argv.includes("--plan")) console.log("     plan " + JSON.stringify(r.plan));
  }
  if (!walk) { console.log("\n못 쟀음 — 걷는 프레임 0"); process.exit(3); }
  if (errs.length) console.log("  페이지 오류: " + errs.slice(0, 3).join(" | "));
  if (rows.some(r => r.swap)) console.log(`  방 대이동 회차 겹친 프레임 ${swapBad} — 자리 재사용, 시차로 못 푸는 구조(판정 밖, 보고만)`);
  console.log(`  출발 대기자 앞을 부분 겹쳐 지나간 프레임 ${waitOnly} — 판정 밖(앉은 사람 앞을 지나는 것과 같은 그림), .walk 로 세는 도구에선 겹침으로 잡힌다`);
  console.log(bad || errs.length ? `\n빨강 — ⓐ둘 다 걷는 겹침 + ⓑ대기자와 포개짐 + hold 위반 ${bad} 프레임 / 걷는 프레임 ${walk}` : `\n초록 — 걷는 프레임 ${walk} 중 ⓐ·ⓑ·hold 위반 0`);
  process.exit(bad || errs.length ? 1 : 0);
})();
