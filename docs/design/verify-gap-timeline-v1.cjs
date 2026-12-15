// 재기동 갭 표시 검사 (dev2 계약 `since`·`gap_sec`, QA F6)
//
// ⚠ **표식 달린 이벤트를 평소 이벤트와 같은 점으로 찍으면 고친 게 아니다.**
// 수집기가 「이건 15시간 사이의 일이다」라고 말해도 화면이 안 읽으면
// 여전히 **「한 초에 7명이 동시에 퇴근」**으로 보인다 — F6 의 증상이 그것이다.
//
// 라이브에는 갭 이벤트가 없다(재기동 첫 틱에만 붙는다) ⇒ **합성해서 잰다.**
// 재는 것: ① 갭 이벤트가 **한 덩어리로 접히는가** ② `gap_sec:null`(모름)이
// **`0`(정상)과 다르게** 그려지는가 ③ 평소 이벤트는 그대로인가
const { chromium } = require("playwright");
// 대상 주소 — 기본은 라이브 8788. 픽스처·브랜치 판은 OF_URL=http://localhost:<포트> (riverview QA N5: 옛 라이브가 박혀 새 판을 못 봤다)
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: 1440, height: 1250 } });
  const errs = []; p.on("pageerror", e => errs.push(String(e)));
  const now = Date.now();
  const mk = (o) => JSON.stringify(o);
  await p.route("**/out/events.jsonl", route => {
    const L = [];
    L.push(mk({ ts: new Date(now-600000).toISOString(), kind: "status", who: "dev", to: "working" }));
    // 갭 묶음 7건 (같은 창)
    for (const n of ["QA","QA2","tw","design","devops","PM","planner"])
      L.push(mk({ ts: new Date(now-300000).toISOString(), kind: "status", who: n, to: "offline",
                  since: new Date(now-54053000).toISOString(), gap_sec: 54053 }));
    // 시각 미상 2건
    for (const n of ["dev2","loganalyst"])
      L.push(mk({ ts: new Date(now-200000).toISOString(), kind: "status", who: n, to: "offline",
                  since: null, gap_sec: null }));
    L.push(mk({ ts: new Date(now-60000).toISOString(), kind: "status", who: "dev", to: "idle" }));
    route.fulfill({ status: 200, contentType: "application/json", body: L.join("\n") });
  });
  await p.goto((process.env.OF_URL || "http://localhost:8788") + "/office.html");
  await p.waitForTimeout(6000);
  const r = await p.evaluate(() => {
    const tl = (window.__allTl || []);
    return { items: tl.slice(0, 8).map(e => ({ kind: e.kind, gap: !!e.gap, n: e.n || 1, text: e.text })),
             total: tl.length };
  });
  const fails = [];
  const gaps = r.items.filter(i => i.gap);
  if (!r.total) fails.push("타임라인 0건 — 못 쟀다");
  if (gaps.length < 2) fails.push(`갭 묶음이 2개여야 한다(창 1 + 미상 1) — ${gaps.length}개`);
  const run = gaps.find(g => g.n === 7), unk = gaps.find(g => /미상|unknown/.test(g.text));
  if (!run) fails.push("7건이 **한 덩어리로** 안 접혔다 — 개별 점이면 「동시에 퇴근」으로 읽힌다");
  if (!unk) fails.push("`gap_sec:null` 이 「시각 미상」으로 안 갈렸다");
  if (run && unk && run.text === unk.text) fails.push("**모름과 아는 창이 같은 문구다**");
  if (!r.items.some(i => !i.gap)) fails.push("평소 이벤트가 사라졌다");
  console.log(JSON.stringify({ total: r.total, items: r.items, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("ERR:", errs.slice(0,2)); fails.push("런타임 에러"); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await p.unrouteAll({ behavior: "ignoreErrors" }); await b.close();
  process.exit(fails.length ? 1 : 0);
})();
