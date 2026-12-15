// 방문 취소 검사 (design room §4 — 「상대가 방을 뜨면 방문은 끝난다」, `47ce2cc`)
//
// 재는 것 넷:
//  ① 상대가 방을 뜨면 방문이 **끝난다** — 쫓아가지 않는다
//  ② 끝낼 때 **제자리로 돌려보낸다** — 그 자리에 멈춰 서면 오늘 고친 그 결함이 된다
//  ③ 취소가 **완료와 다르게 세어진다** — 둘을 한 통에 넣으면 가른 것을 도로 뭉갠다
//  ④ 정상 완료는 **완료로** 세어진다 (취소만 세면 분모가 없다)
//
// ⚠ **왜 세나**: 회의가 몰리는 시간대엔 취소가 연달아 날 수 있다. 그러면 화면에서
// 이동이 사라지는데 **「조용해서」가 아니라 「자꾸 헛걸음해서」**다. **그림은 똑같이
// 조용하다.** 이동이 없는 이유가 둘인데 그림이 하나면 둘을 가르는 것은 이 수뿐이다.
//
// ⚠ **폴링을 끊는다.** 안 끊으면 다음 렌더가 상태를 되돌려, 취소가 났는지 안 났는지
// 구분이 안 된다 — 오늘 「폴링이 결함을 지운다」로 잡은 그 자리다.
//
// 빨강 증명: `--old <파일>` 로 옛 판을 route 로 끼운다(원본 무접촉).
//   `1b4a1d5` → 취소는 하는데 **수를 안 센다** ⇒ ③④ 빨강
//   `d0e8ca3` → **취소 자체가 없다**(쫓아간다) ⇒ ① 빨강
const { chromium } = require("playwright");
const fs = require("fs");

const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1250 }, deviceScaleFactor: 1 });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  let served = 0;
  await page.route("**/out/state.json", route => {
    if (served++ === 0) { route.continue(); return; }
    route.abort();                       // 폴링 정지 — 렌더가 결과를 덮지 않게
  });
  await page.goto("http://localhost:8788/office.html");
  await page.waitForTimeout(3500);

  const r = await page.evaluate(async () => {
    const s = window.__state;
    if (!s || !window.__forceVisit) return { ok: false, why: "훅이 없다" };
    const o = () => document.getElementById("office").getBoundingClientRect();
    const rel = (el) => { const q = el.getBoundingClientRect(), b = o();
      return { l: q.left-b.left, t: q.top-b.top, r: q.right-b.left, bo: q.bottom-b.top }; };
    const bands = () => [...document.querySelectorAll(".floorzone")].map(e => rel(e));
    const elOf = (n) => [...document.querySelectorAll(".char")]
      .find(e => (e.querySelector(".tag") || {}).textContent === n);

    // ── ㉮ 취소 경로. 방문을 띄우고 **상대를 회의로 보낸다**(방을 뜬다)
    const live = s.members.filter(m => m.status !== "offline" && m.room);
    const sorted = [...live].sort((a, c) => a.name.localeCompare(c.name));
    const A = sorted[0], B = sorted.find(m => m.room !== A.room);
    if (!A || !B) return { ok: false, why: "다른 방의 둘이 없다" };
    // ⚠ **시간이 아니라 상태로 기다린다.** `runVisits` 는 걷는 중인 사람을 건너뛴다 —
    // 고정 대기로 쏘면 회차에 따라 방문이 **아예 시작을 안 하고**, 그 0 을 결함으로 읽는다.
    const settle = async (ms = 8000) => {
      const t0 = performance.now();
      let quiet = 0;
      while (performance.now() - t0 < ms){
        quiet = document.querySelectorAll(".char.walk").length ? 0 : quiet + 1;
        if (quiet >= 5) return true;                       // 500ms 연속 정지
        await new Promise(r => setTimeout(r, 100));
      }
      return false;
    };
    const settled0 = await settle();
    const before = window.__visitStats ? window.__visitStats() : null;
    const fired = window.__forceVisit(A.name, B.name);
    if (!fired.ok) return { ok: false, why: "방문 발동 실패: " + JSON.stringify(fired) };
    await new Promise(r => setTimeout(r, 900));          // 걷는 도중에 상대를 옮긴다
    // ⚠ **상대만 움직이게 한다.** 회의를 열면 짝이 같이 끌려와 **제3자의 이동**이 생기고,
    // 그러면 「그 구간에 다른 이동 0」 조건이 검사 자신 때문에 안 선다 — 재려는 조건을
    // 검사가 부순 것이다. 방을 바꾸면 상대 하나만 걷는다.
    // ⚠ **화면이 쓰는 경로로 일으킨다** — `__forceHostLeave` 는 상태를 바꾸고 렌더를 돌린다.
    // 반환의 `visitors` 가 비면 그 실행은 「취소가 안 났다」가 아니라 **「조건이 안 섰다」**다.
    const left1 = window.__forceHostLeave ? window.__forceHostLeave(B.name) : { ok: false, why: "훅 없음" };
    if (!left1.ok) return { ok: false, why: "상대를 못 내보냈다: " + JSON.stringify(left1) };
    await new Promise(r => setTimeout(r, 5200));          // 복귀까지 가라앉힌다
    const el = elOf(A.name);
    const q = el ? rel(el.querySelector(".body")) : null;
    const bs = bands();
    const onBand = q ? bs.some(z => q.bo >= z.t - 2 && q.bo <= z.bo + 2
                                 && q.l >= z.l - 2 && q.r <= z.r + 2) : false;
    const stillWalking = el ? el.classList.contains("walk") : false;
    // ⚠ **훅 없이도 ①을 잰다.** 취소를 세는 수(`__visitStats`)가 없는 판에서는 위 판정이
    // 통째로 건너뛰어, 「쫓아간다」와 「안 센다」가 **같은 빨강 한 줄**로 뭉쳐진다.
    // 취소가 실제로 일어났으면 **방문자는 제 방에 돌아와 있다** — 그건 수 없이도 보인다.
    const ownEl = document.querySelector(`.room[data-room="${CSS.escape(A.room)}"]`);
    const or2 = ownEl ? rel(ownEl) : null;
    const atOwnRoom = !!(q && or2 && q.l >= or2.l - 8 && q.r <= or2.r + 8
                                  && q.bo >= or2.t - 8 && q.bo <= or2.bo + 8);
    const midCancel = window.__visitStats ? window.__visitStats() : null;

    // ── ㉰ 두 번째 취소 → **연속 2건**. 그때 무음 줄에 이유가 붙는가 (design timeline §8)
    // ⚠ 15분을 기다리지 않는다 — `__feedRows(now)` 에 미래 시각을 넣어 **화면이 쓰는 그 경로**를
    // 그대로 지난다. 검사가 자기 사본으로 문구를 만들면 「검사만 통과하는」 상태가 된다.
    await settle();
    const C2 = sorted.find(m => m !== A && m !== B);
    const D2 = sorted.find(m => m !== C2 && m !== A && m !== B && m.room !== (C2 || {}).room);
    let fired3 = { ok: false };
    if (C2 && D2) fired3 = window.__forceVisit(C2.name, D2.name);
    const startedAfter3 = window.__visitStats ? window.__visitStats().started : null;
    await new Promise(r => setTimeout(r, 900));
    const left2 = window.__forceHostLeave ? window.__forceHostLeave(D2.name) : { ok: false };
    await new Promise(r => setTimeout(r, 5200));
    const streakStats = window.__visitStats ? window.__visitStats() : null;
    const FUTURE = 43 * 60 * 1000;   // 무음 임계(5분)보다 확실히 길게
    const rowsWithNote = window.__feedRows ? window.__feedRows(Date.now() + FUTURE, 3) : null;
    const headNote = rowsWithNote && rowsWithNote[0]
      ? { quiet: !!rowsWithNote[0].quiet, text: rowsWithNote[0].text } : null;
    const started3 = startedAfter3 != null && streakStats && startedAfter3 > midCancel.started;

    // ── ㉱ 조건 ②가 실제로 막는가. **무관한 사람 하나가 방을 옮기면 문구가 사라져야 한다.**
    // 이걸 안 재면 「AND 로 적었다」와 「AND 가 작동한다」가 같은 초록이 된다.
    const X = sorted.find(m => m !== A && m !== B && m !== C2 && m !== D2);
    let noteAfterMove = null;
    if (X){
      const xRoom = s.rooms.find(rm => rm !== X.room);
      if (xRoom){
        X.room = xRoom;
        window.render(s);
        await settle();
        const rowsMv = window.__feedRows ? window.__feedRows(Date.now() + 43 * 60 * 1000, 3) : null;
        noteAfterMove = rowsMv && rowsMv[0] ? rowsMv[0].text : null;
      }
    }
    const statsAfterMove = window.__visitStats ? window.__visitStats() : null;

    // ── ㉯ 완료 경로. 아무도 안 옮긴다 — 6.5초를 채우고 스스로 끝나야 한다
    s.meetings = [];
    window.render(s);
    const settled1 = await settle();
    const D = sorted.find(m => m !== A && m !== B);
    const E = sorted.find(m => m !== D && m.room !== (D || {}).room);
    let fired2 = { ok: false };
    if (D && E) fired2 = window.__forceVisit(D.name, E.name);
    const startedAfterFire = window.__visitStats ? window.__visitStats().started : null;
    await new Promise(r => setTimeout(r, 9000));
    const after = window.__visitStats ? window.__visitStats() : null;
    const rowsAfter = window.__feedRows ? window.__feedRows(Date.now() + FUTURE, 3) : null;
    const headAfter = rowsAfter && rowsAfter[0]
      ? { quiet: !!rowsAfter[0].quiet, text: rowsAfter[0].text } : null;

    return { ok: true, hasHook: !!window.__visitStats, before, midCancel, after,
             settled: [settled0, settled1], startedAfterFire,
             cancelWho: A.name, cancelHost: B.name, doneWho: (D||{}).name,
             fired2ok: !!fired2.ok, onBand, stillWalking, atOwnRoom, ownRoom: A.room,
             streakStats, headNote, headAfter, started3, fired3ok: !!fired3.ok,
             left1: { visitors: left1.visitors, from: left1.from, to: left1.to },
             left2: { ok: !!left2.ok, visitors: left2.visitors },
             noteAfterMove, statsAfterMove,
             body: q ? [Math.round(q.l), Math.round(q.t), Math.round(q.r), Math.round(q.bo)] : null };
  });

  const fails = [];
  if (!r.ok) fails.push("못 쟀다 — " + r.why + " (0 은 통과가 아니다)");
  else {
    if (!r.hasHook) fails.push("`__visitStats` 가 없다 — 취소를 **세지 않는다**. 「조용해서」와 「헛걸음해서」가 같은 모양이 된다");
    else {
      const d1 = r.midCancel.cancelled - r.before.cancelled;
      const d2 = r.after.completed - r.midCancel.completed;
      if (d1 < 1) fails.push(`상대가 방을 떴는데 취소가 안 세어졌다(취소 증분 ${d1}) — 쫓아갔거나 완료로 셌다`);
      if (r.midCancel.completed !== r.before.completed)
        fails.push("취소를 **완료로도** 셌다 — 가른 것을 도로 뭉갠다");
      // ⚠ **방문이 시작을 안 했으면 완료를 못 잰다.** 그 0 은 결함이 아니라 **못 쟀다**다 —
      // 둘을 같이 세면 오늘 여러 번 밟은 「표본 0 을 통과/실패로 읽는」 형태가 된다.
      const started2 = r.startedAfterFire != null && r.startedAfterFire > r.midCancel.started;
      if (r.fired2ok && !started2)
        fails.push("완료 경로를 못 쟀다 — 두 번째 방문이 시작조차 안 했다(걷는 중이면 건너뛴다). 판정 보류, 통과로 안 쓴다");
      else if (r.fired2ok && d2 < 1)
        fails.push(`정상 완료가 안 세어졌다(완료 증분 ${d2}) — 취소만 세면 분모가 없다`);
    }
    if (r.stillWalking) fails.push("취소 뒤에도 걷고 있다 — 끝난 것이 아니다");
    // ⑤ 연속 취소일 때 **무음 줄에 이유가 붙는가**
    const NOTE = /취소|cancelled/;
    // 조건이 섰는지부터 — 찾아온 사람이 없으면 취소가 날 리 없다(그 0 은 결함이 아니다)
    if (r.left1 && (!r.left1.visitors || !r.left1.visitors.length))
      fails.push("첫 취소의 조건이 안 섰다 — 상대를 내보낼 때 찾아와 있는 방문이 없었다. 판정 보류");
    if (r.left2 && r.left2.ok && (!r.left2.visitors || !r.left2.visitors.length))
      fails.push("둘째 취소의 조건이 안 섰다 — 찾아와 있는 방문이 없었다. 판정 보류");
    if (!r.headNote) fails.push("무음 줄을 못 만들었다 — `__feedRows` 가 없거나 빈다");
    else if (!r.fired3ok || !r.started3)
      fails.push("연속 취소를 못 만들었다 — 두 번째 방문이 시작조차 안 했다. 판정 보류(통과로 안 쓴다)");
    else if (!r.streakStats || r.streakStats.streak < 2)
      fails.push(`연속 취소가 안 쌓인다(streak ${r.streakStats && r.streakStats.streak}) — 총계만 있고 연속이 없으면 「자꾸 헛걸음」을 못 말한다`);
    else if (typeof r.streakStats.movesInWindow !== "number")
      fails.push("`movesInWindow` 를 안 낸다 — 구간 안의 다른 이동을 안 센다. 조건 ②가 없는 것과 같다");
    else if (r.streakStats.movesInWindow !== 0)
      fails.push(`구간에 다른 이동이 ${r.streakStats.movesInWindow}건 — 조건이 안 섰다. 판정 보류(통과로 안 쓴다)`);
    else {
      if (!r.headNote.quiet) fails.push("머리 줄이 무음 줄이 아니다 — 43분을 비웠는데 「조용」이 안 나온다");
      if (!NOTE.test(r.headNote.text))
        fails.push(`무음 줄에 이유가 없다: ${JSON.stringify(r.headNote.text)} — 「조용해서」와 「헛걸음해서」가 같은 그림이 된다`);
      // ⑥ 다른 이동이 하나 나면 문구가 사라진다 — 조건 ②가 장식이 아님을 보인다
      if (r.noteAfterMove == null)
        fails.push("조건 ②를 못 쟀다 — 옮길 무관한 사람이 없었다. 판정 보류(통과로 안 쓴다)");
      else if (r.statsAfterMove && r.statsAfterMove.movesInWindow === 0)
        fails.push("무관한 사람이 방을 옮겼는데 **구간 이동이 0** 이다 — 「그 이동이 구간을 연다」가 과하게 먹었다");
      else if (NOTE.test(r.noteAfterMove))
        fails.push(`다른 이동이 났는데도 이유가 남아 있다: ${JSON.stringify(r.noteAfterMove)} — 화면이 안 비었는데 설명한다`);
      if (r.headAfter && NOTE.test(r.headAfter.text))
        fails.push(`완료가 하나 났는데도 이유가 남아 있다: ${JSON.stringify(r.headAfter.text)} — 연속이 끊겼으면 설명하지 않는다`);
    }
    if (!r.atOwnRoom)
      fails.push(`취소 뒤 방문자가 제 방(${r.ownRoom})에 없다 body=${JSON.stringify(r.body)} — 쫓아갔거나 중간에 섰다`);
    if (!r.onBand) fails.push(`취소 뒤 방문자가 바닥 밴드 밖에 서 있다 body=${JSON.stringify(r.body)} — 「제자리로 돌려보낸다」가 안 지켜졌다`);
  }

  console.log(JSON.stringify({ mode: OLD ? "OLD" : "NEW", ...r, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
