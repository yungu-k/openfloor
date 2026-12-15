// design 검수 4종 — 이웃 사이 테이블 정확히 하나 · 테이블이 두 몸통 사이를 채움
// · 쌍이 줄을 안 넘음 · 같은 사람이 두 번 안 그려짐
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: 1200, height: 1250 } });
  const errs = []; p.on("pageerror", e => errs.push(String(e)));
  // 사람을 공유하는 두 쌍(3명 한 줄)을 강제로 만든다
  await p.route("**/out/state.json", async route => {
    try { const res = await route.fetch(); const st = await res.json();
      const live = st.members.filter(m => m.status !== "offline");
      if (live.length >= 3)
        st.meetings = [{ a: live[0].name, b: live[1].name, n: 5 },
                       { a: live[0].name, b: live[2].name, n: 4 }];   // live[0] 공유
      route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(st)});
    } catch(e){ try{route.abort();}catch(_){} }
  });
  await p.goto("http://localhost:8788/office.html");
  await p.waitForTimeout(12000);   // 이동이 끝나야 자리가 찬다
  const r = await p.evaluate(() => {
    const s = window.__state, mz = document.getElementById("meetZone");
    const of = document.getElementById("office"), or = of.getBoundingClientRect();
    const inMeet = [...new Set((s.meetings||[]).flatMap(t=>[t.a,t.b]))];
    const bodies = [];
    for (const el of document.querySelectorAll(".char")) {
      const nm = (el.querySelector(".tag")||{}).textContent||"?";
      if (!inMeet.includes(nm)) continue;
      const bd = el.querySelector(".body") || el;
      const b = bd.getBoundingClientRect();
      bodies.push({ nm, l: Math.round(b.left-or.left), r: Math.round(b.right-or.left),
                    t: Math.round(b.top-or.top), b: Math.round(b.bottom-or.top) });
    }
    const tables = [...mz.querySelectorAll(".mtable")].map(e => {
      const b = e.getBoundingClientRect();
      return { l: Math.round(b.left-or.left), r: Math.round(b.right-or.left),
               t: Math.round(b.top-or.top) };
    });
    const dupNames = inMeet.filter(n =>
      [...document.querySelectorAll(".char")].filter(e =>
        (e.querySelector(".tag")||{}).textContent === n).length > 1);
    return { allChars: [...document.querySelectorAll('.char')].map(e=>(e.querySelector('.tag')||{}).textContent), hasBody: !!document.querySelector('.char .body'), meetings: s.meetings, inMeet, bodies, tables, dupNames,
             rows: [...new Set(bodies.map(b=>b.t))].length };
  });
  const fails = [];
  const sorted = [...r.bodies].sort((a,c)=>a.l-c.l);
  const rows = {}; for (const b of sorted) (rows[b.t] ||= []).push(b);
  let neighborPairs = 0;
  for (const t of Object.keys(rows)) neighborPairs += rows[t].length - 1;
  if (!r.bodies.length) fails.push("회의 참가자 0명 — 못 쟀다");
  if (r.dupNames.length) fails.push(`**같은 사람이 두 번 그려졌다**: ${r.dupNames.join(",")}`);
  if (r.tables.length !== neighborPairs)
    fails.push(`이웃 쌍 ${neighborPairs} 개인데 테이블 ${r.tables.length} 개 — 하나씩이어야 한다`);
  for (const t of Object.keys(rows)) {
    const g = rows[t];
    for (let i=0;i+1<g.length;i++){
      const gap = { l: g[i].r, r: g[i+1].l };
      const hit = r.tables.find(tb => Math.abs(tb.l-gap.l)<=4 && Math.abs(tb.r-gap.r)<=4);
      if (!hit) fails.push(`몸통 ${g[i].nm}~${g[i+1].nm} 사이(${gap.l}~${gap.r})를 채우는 테이블이 없다`);
    }
  }
  console.log(JSON.stringify({ allChars: r.allChars, hasBody: r.hasBody, meetings: r.meetings, rows: r.rows,
    bodies: sorted.map(b=>`${b.nm}[${b.l}-${b.r}]y${b.t}`), tables: r.tables.map(t=>`[${t.l}-${t.r}]`),
    neighborPairs, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("ERR:", errs.slice(0,2)); fails.push("런타임 에러"); }
  console.log(fails.length ? "FAIL:\n  - "+fails.join("\n  - ") : "PASS");
  await p.unrouteAll({behavior:"ignoreErrors"}); await b.close();
})();
