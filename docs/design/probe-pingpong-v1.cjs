// 왕복 실측 (사용자 신고: 「방간 이동할때 두세번 왔다갔다왔다갔다」)
//
// 재는 것: 각 캐릭터의 x 좌표를 0.4초마다 훑어 **방향 전환**을 센다.
// 한 번 이동하면 전환 1회(정지→이동→정지). 왕복이면 2회 이상이 짧은 간격에 붙는다.
//
// ⚠ 원인은 이 검사가 말하지 않는다. **누가 몇 번 오갔는지**만 낸다 —
// 판정(모션 반복인가 방 판정 진동인가)은 그 다음이다.
const { chromium } = require("playwright");

const SECS = Number(process.argv[2] || 70);

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1200 }, deviceScaleFactor: 1 });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  await page.goto("http://localhost:8788/office.html");
  await page.waitForTimeout(3000);

  const series = new Map();   // 이름 → [{t, x, walking}]
  const t0 = Date.now();
  while (Date.now() - t0 < SECS * 1000) {
    const snap = await page.evaluate(() => {
      // 정지 지점이 **방 안**인가 **방 밖(통로·문 앞)**인가. tw 신고의 핵심이 이것이다
      const office = document.getElementById("office");
      const or = office.getBoundingClientRect();
      const boxes = [...document.querySelectorAll(".room, .zone")].map(el => {
        const b = el.getBoundingClientRect();
        return { name: el.dataset.room || el.id,
                 x0: b.left - or.left, x1: b.right - or.left,
                 y0: b.top - or.top, y1: b.bottom - or.top };
      });
      const whereIs = (x, y) => {
        // 캐릭터 좌표는 발 기준이라 조금 위를 본다
        const p = boxes.find(b => x >= b.x0 - 4 && x <= b.x1 + 4 && y + 60 >= b.y0 && y + 60 <= b.y1 + 8);
        return p ? p.name : "(통로)";
      };
      return [...document.querySelectorAll(".char")].map(e => {
        const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(e.style.transform || "");
        const tag = e.querySelector(".tag");
        const x = m ? +m[1] : null, y = m ? +m[2] : null;
        return { name: tag ? tag.textContent : "?", x, y,
                 where: x == null ? "?" : whereIs(x, y),
                 walking: e.classList.contains("walk") };
      });
    });
    const now = (Date.now() - t0) / 1000;
    for (const c of snap) {
      if (!series.has(c.name)) series.set(c.name, []);
      series.get(c.name).push({ t: now, x: c.x, y: c.y, w: c.walking, where: c.where });
    }
    await page.waitForTimeout(400);
  }

  // 이동 구간(walk 클래스가 켜져 있는 연속 구간)을 뽑고, 각 구간의 시작·끝 x 로 방향을 낸다
  const out = [];
  let strandedTotal = 0;
  for (const [name, pts] of series) {
    const legs = [];
    let cur = null;
    for (const p of pts) {
      if (p.w && !cur) cur = { t0: p.t, x0: p.x };
      else if (!p.w && cur) { legs.push({ ...cur, t1: p.t, x1: p.x, where1: p.where }); cur = null; }
    }
    if (cur) legs.push({ ...cur, t1: pts[pts.length - 1].t, x1: pts[pts.length - 1].x,
                         where1: pts[pts.length - 1].where });
    if (!legs.length) continue;
    const dirs = legs.map(l => (l.x1 - l.x0 > 0 ? "→" : l.x1 - l.x0 < 0 ? "←" : "·"));
    let flips = 0;
    for (let i = 1; i < dirs.length; i++)
      if (dirs[i] !== dirs[i - 1] && dirs[i] !== "·" && dirs[i - 1] !== "·") flips++;
    // ⚠ 이게 tw 신고의 판정값이다: **이동이 끝났는데 방 밖에 서 있는 구간.**
    // 걷는 중 통로에 있는 것은 정상이다 — 멈춘 채로 통로에 있는 것이 결함이다.
    const stranded = [];
    let run = null;
    for (const p of pts) {
      if (!p.w && p.where === "(통로)") { if (!run) run = { t0: p.t, x: p.x, y: p.y }; run.t1 = p.t; }
      else if (run) { if (run.t1 - run.t0 >= 1.2) stranded.push({ ...run, sec: +(run.t1 - run.t0).toFixed(1) }); run = null; }
    }
    if (run && run.t1 - run.t0 >= 1.2) stranded.push({ ...run, sec: +(run.t1 - run.t0).toFixed(1) });
    strandedTotal += stranded.length;
    out.push({ name, legs: legs.length, flips, dirs: dirs.join(""),
               ends: legs.map(l => l.where1),
               gaps: legs.slice(1).map((l, i) => +(l.t0 - legs[i].t1).toFixed(1)),
               stranded });
  }
  out.sort((a, b) => (b.stranded.length - a.stranded.length) || (b.legs - a.legs));

  const totalLegs = out.reduce((n, o) => n + o.legs, 0);
  console.log(JSON.stringify({
    window_sec: SECS, sampled: [...series.values()][0]?.length || 0,
    charsSeen: series.size, movers: out.length,
    transitionsSeen: totalLegs, strandedRuns: strandedTotal,
    detail: out, runtimeErrors: errs.length,
  }, null, 1));
  // 「안 났다」는 전이를 충분히 본 뒤에만 결론이 된다 (tw 지적)
  if (!totalLegs) console.log("전이 0건 — 창을 늘려 다시 재라. 0 은 통과가 아니다");
  else if (strandedTotal) console.log(`STRANDED: 전이 ${totalLegs}건 중 **멈춘 채 통로에 있는 구간 ${strandedTotal}건** — 실화면에서 재현된다`);
  else console.log(`CLEAN: 전이 ${totalLegs}건을 봤고 멈춘 채 통로에 선 구간 0건`);
  await b.close();
})();
