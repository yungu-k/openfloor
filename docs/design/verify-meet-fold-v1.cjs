const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({channel:"msedge", headless:true}).catch(()=>chromium.launch({headless:true}));
  const p = await b.newPage({viewport:{width:1200,height:1250}});
  // ⚠ **폴링을 멈춘다.** 주입해도 다음 폴링이 라이브로 되돌리고, 막으려고 계속 다시
  // 넣으면 이번엔 **이동이 재시작해 중간값**에서 잡힌다(design 이 둘 다 겪었다).
  // 첫 응답만 주고 이후를 끊으면 한 번만 기다리면 된다.
  let poll = 0;
  await p.route("**/out/state.json", async route => {
    try { if (++poll > 1) return route.abort();
      const res=await route.fetch(); const st=await res.json();
      const L=st.members.filter(m=>m.status!=="offline");
      if (L.length>=6) st.meetings=[{a:L[0].name,b:L[1].name,n:5},{a:L[2].name,b:L[3].name,n:4},{a:L[4].name,b:L[5].name,n:3}];
      route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(st)});
    } catch(e){ try{route.abort();}catch(_){} }
  });
  await p.goto("http://localhost:8788/office.html"); await p.waitForTimeout(7000);
  const r = await p.evaluate(() => {
    const s=window.__state;
    const inMeet=[...new Set((s.meetings||[]).flatMap(t=>[t.a,t.b]))];
    const drawn=[...document.querySelectorAll(".char")].filter(e=>!e.hidden)
      .map(e=>(e.querySelector(".tag")||{}).textContent).filter(n=>inMeet.includes(n));
    return { meetings:s.meetings, drawn, note:document.getElementById("mnote").textContent };
  });
  const fails=[];
  // 그려진 사람은 **쌍 단위**여야 한다
  for (const t of r.meetings){
    const a=r.drawn.includes(t.a), bb=r.drawn.includes(t.b);
    if (a!==bb) fails.push(`쌍 ${t.a}↔${t.b} 가 반만 그려졌다 (${t.a}:${a} ${t.b}:${bb})`);
  }
  // 문구에 접힌 쌍이 남으면 안 된다
  for (const t of r.meetings){
    const shown=r.drawn.includes(t.a) && r.drawn.includes(t.b);
    if (!shown && r.note.includes(t.a) && r.note.includes(t.b))
      fails.push(`접힌 쌍 ${t.a}↔${t.b} 가 문구에 남았다`);
  }
  console.log(JSON.stringify({ meetings:r.meetings.map(t=>`${t.a}↔${t.b}`), drawn:r.drawn, note:r.note },null,1));
  console.log(fails.length?"FAIL:\n  - "+fails.join("\n  - "):"PASS");
  await p.unrouteAll({behavior:"ignoreErrors"}); await b.close();
})();
