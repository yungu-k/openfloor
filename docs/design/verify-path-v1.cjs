const { chromium } = require("playwright");
const fs = require("fs");
// 빨강 증명 / 회귀 판별: `--old <파일>` 로 다른 판의 office.html 을 끼운다(원본 무접촉)
const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";
(async () => {
  const url = (!OLD && process.argv[2] && !process.argv[2].startsWith("--")) ? process.argv[2]
            : "http://localhost:8788/office.html";
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1200 }, deviceScaleFactor: 1 });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  // ⚠ `--meet` — **회의를 주입한다.** 회의실 진입 경로는 회의가 열려 있을 때만 생긴다.
  // 라이브에 회의가 없으면 옛 판에서도 badN 0 이 나오는데, 그건 **고쳐서 0 이 아니라
  // 조건이 없어서 0** 이다. 조건 없는 초록은 무정보라 이 옵션으로 조건을 만든다.
  if (process.argv.includes("--meet")) {
    let poll = 0;
    await page.route("**/out/state.json", async route => {
      try {
        const res = await route.fetch(); const st = await res.json();
        // ⚠ **처음엔 회의를 켜지 않는다.** 첫 응답부터 회의면 캐릭터가 회의실에서
        // 시작해 **걷지 않는다**(첫 배치는 `place`). 몇 주기 뒤에 켜야 **전환 = 이동**이 생긴다
        if (++poll <= 2) { route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(st) }); return; }
        const live = st.members.filter(m => m.status !== "offline" && m.room);
        const rooms = [...new Set(live.map(m => m.room))];
        // 서로 **다른 방**의 둘을 회의로 묶는다 — 같은 방이면 진입 경로가 안 생긴다
        const a = live.find(m => m.room === rooms[0]);
        const bb = live.find(m => m.room === rooms[1] || (rooms.length === 1 && m !== a));
        st.meetings = (a && bb) ? [{ a: a.name, b: bb.name, n: 5 }] : [];
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(st) });
      } catch (e) { try { route.abort(); } catch (_) {} }
    });
  }
  await page.goto(url);
  await page.waitForTimeout(6500);
  const r = await page.evaluate(async () => {
    const s = window.__state;
    const a = s.members.find(m => m.status !== "offline" && m.room);
    const t = s.members.find(m => m.status !== "offline" && m.room && m.room !== a.room);
    if (!a || !t) return { skip: true };
    const el = () => [...document.querySelectorAll(".char")]
      .find(e => e.querySelector(".tag").textContent === a.name);
    // ⚠ **카드·문 rect 를 매 프레임 다시 읽는다.** 종전엔 시작 시점에 한 번만 읽었는데
    // **회의실 바닥 밴드가 두 줄로 자라면 문도 같이 올라간다** — 같은 좌표가 어떤 때는
    // 문 안, 어떤 때는 문 밖이 된다(design 실측: 같은 실행에서 문 y 가 1109~1183 과
    // 989~1063 두 값). **옛 rect 로 판정하면 문 통과를 관통으로 센다.**
    // 오늘 다섯 자리에서 반복한 「계산값·묵은 값 vs 지금의 렌더」가 **검사 쪽에도** 있었다.
    const readRooms = () => [...document.querySelectorAll(".room, .zone")].map(e => ({
      name: e.dataset.room, r: e.getBoundingClientRect(),
      doors: [...e.querySelectorAll(".door")].map(d => d.getBoundingClientRect()),
    }));
    // rAF 로 매 프레임 기록 — 이산 샘플링이 통과 순간을 건너뛰던 문제
    const frames = [];
    const t0 = performance.now();
    let running = true;
    const tick = () => {
      const c = el();
      // ⚠ **판정 단위는 `.body`(칠해진 몸통)다. `.char` 는 이름표까지 포함한다.**
      // `.char` 바닥을 쓰면 **이름표 하단**을 사람 위치로 재는 셈이라, 몸통이 통로 안에
      // 있어도 이름표가 아래 카드 경계를 스친다 — 그게 내 축에만 남던 잔여 1건이었다.
      // 이름표는 사람이 아니라 주석이고 다른 요소 위에 얹히는 층이다 (design §5-5).
      if (c) {
        const bodyEl = c.querySelector(".body") || c;
        const q = bodyEl.getBoundingClientRect();
        // ⚠ 시각과 **몸통 사각형**을 같이 남긴다. 좌표만 남기면 「모델에서만 스침」과
        // 「그림에서 스침」이 안 갈리고, 시각이 없으면 「이동 중」과 「도착 후」가 안 갈린다.
        // 오늘 그 구분이 세 번 필요했다.
        frames.push({ rooms: readRooms(),
                      x: q.left + q.width/2, y: q.bottom - 4, t: Math.round(performance.now() - t0),
                      bt: Math.round(q.top), bb: Math.round(q.bottom),
                      bl: Math.round(q.left), br2: Math.round(q.right),
                      walk: c.classList.contains("walk") });
      }
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // ⚠ **시간이 아니라 사건 수로 끊는다.** 종전엔 9초 고정·방문 1건이라 **표본 1** 이었고,
    // 그 위에서 「3건」을 말해 왔다 — **분모가 1인 수치**다(design 지적).
    const WALKS = Number(new URLSearchParams(location.search).get("walks") || 6);
    let walks = 0;
    for (let k = 0; k < WALKS; k++){
      const pair = window.__forceVisit ? window.__forceVisit() : null;
      if (pair && pair.ok) walks++;
      await new Promise(r => setTimeout(r, 8000));
    }
    running = false;
    // 판정: 연속 두 프레임의 x **구간**이 방 경계선을 포함하면 그때가 통과 프레임
    const crossings = [], bad = [], excused = [];
    for (let i = 1; i < frames.length; i++) {
      const p = frames[i-1], q = frames[i];
      const lo = Math.min(p.x, q.x), hi = Math.max(p.x, q.x);
      const ylo = Math.min(p.y, q.y), yhi = Math.max(p.y, q.y);
      for (const room of (q.rooms || [])) {
        const R = room.r;
        // 좌우 벽 통과 — 그 지점 y 가 문 개구부 안이어야 한다
        for (const edge of [R.left, R.right]) {
          if (lo === hi || !(lo <= edge && edge <= hi)) continue;
          if (q.y < R.top - 8 || q.y > R.bottom + 8) continue;
          crossings.push(room.name + ":x");
          // ⚠ **예외를 좁힌다** (design 과 정의를 맞춘다). 종전엔 ①그 방의 **모든 문**을
          // 보고 ②캐릭터의 **한 점**(발 근처)만 봤다 — 반대쪽 문의 y 범위에 그 점이
          // 들어도 통과였다. **예외가 넓으면 진짜 관통이 빠져나간다.**
          //   ① **지나는 그 변에 붙은 문**만 본다(변에서 40px 안)
          //   ② **몸통 범위**가 문의 y 범위와 겹쳐야 한다(점이 아니라 사각형)
          const inDoor = room.doors.some(d =>
            Math.min(Math.abs(d.left - edge), Math.abs(d.right - edge)) <= 40 &&
            q.bt <= d.bottom + 8 && q.bb >= d.top - 8);
          // ⚠ **예외가 몇 건을 먹었는지 센다.** 예외를 넣고 0 이 나오면 「닫혔다」와
          // 「예외가 과하다」가 구분이 안 된다 — 오늘 반복한 형태의 마지막 얼굴이다.
          // 겹침 여유가 1~5px 이면 **아슬아슬하게 먹은 것**(예외 과함), 20px 이상이면 진짜 문 통과다.
          if (inDoor) {
            const d = room.doors.find(dd =>
              Math.min(Math.abs(dd.left - edge), Math.abs(dd.right - edge)) <= 40 &&
              q.bt <= dd.bottom + 8 && q.bb >= dd.top - 8);
            if (d) excused.push({ room: room.name, t: q.t,
              body: [Math.round(q.bt), Math.round(q.bb)],
              door: [Math.round(d.top), Math.round(d.bottom)],
              slack: Math.round(Math.min(q.bb - d.top, d.bottom - q.bt)) });
          }
          if (!inDoor) bad.push({ room: room.name, side: "x", y: Math.round(q.y), t: q.t, walk: q.walk,
                                  body: [q.bl, q.bt, q.br2, q.bb],
                                  card: [Math.round(R.left), Math.round(R.top), Math.round(R.right), Math.round(R.bottom)] });
        }
        // 위·아래 벽 통과 — **문이 측벽에만 있으므로 이건 언제나 위반**이다.
        // 옛 경로가 방 아래로 빠져나가던 것을 이 축이 잡는다
        for (const edge of [R.top, R.bottom]) {
          if (ylo === yhi || !(ylo <= edge && edge <= yhi)) continue;
          if (q.x < R.left - 8 || q.x > R.right + 8) continue;
          crossings.push(room.name + ":y");
          bad.push({ room: room.name, side: "y", x: Math.round(q.x), t: q.t, walk: q.walk,
                     edge: Math.round(edge), body: [q.bl, q.bt, q.br2, q.bb],
                     card: [Math.round(R.left), Math.round(R.top), Math.round(R.right), Math.round(R.bottom)] });
        }
      }
    }
    // 위반 프레임과 **그때 계산에 쓴 입력**을 대조한다
    const trace = (window.__yTrace || []).filter(e => e.kind === 'segs').slice(-12);
    // ⚠ **분모를 붙인다.** 이 검사는 방문 1건을 보는데 위반을 **지점 수**로 세 왔다 —
    // 「세 번 났다」가 아니라 **「한 이동에서 세 지점이 걸렸다」**다. 같은 이동의 연속
    // 프레임이면 사실상 **한 사건**이다. 연속 구간으로 압축하고 이동 수를 같이 찍는다.
    const runs = [];
    for (const b of bad) {
      const last = runs[runs.length - 1];
      if (last && last.room === b.room && last.side === b.side && b.t - last.tEnd <= 300)
        { last.tEnd = b.t; last.n++; }
      else runs.push({ room: b.room, side: b.side, t: b.t, tEnd: b.t, n: 1,
                       body: b.body, card: b.card });
    }
    return { trace, who: a.name, watched: a.name, frames: frames.length,
             walks, badRuns: runs.length,
             perWalk: walks ? +(runs.length / walks).toFixed(2) : null,
             excusedN: excused.length,
             excusedSlack: excused.length
               ? { min: Math.min(...excused.map(e => e.slack)),
                   max: Math.max(...excused.map(e => e.slack)),
                   tight: excused.filter(e => e.slack <= 5).length }
               : null,
             excusedSample: excused.slice(0, 3),
             runs: runs.slice(0, 4), moved: new Set(frames.map(f=>Math.round(f.x))).size,
             crossings: crossings.length, badN: bad.length, sample: bad.slice(0,2) };
  });
  console.log("V1(rAF·구간판정):", JSON.stringify(r));
  console.log(errs.length ? "ERR " + errs.join(" | ") : "runtime clean");
  await b.close();
})();
