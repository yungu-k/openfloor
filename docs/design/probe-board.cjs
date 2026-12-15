const { chromium } = require("playwright");
// 대상 주소 — 기본은 라이브 8788. 픽스처·브랜치 판은 OF_URL=http://localhost:<포트> (riverview QA N5: 옛 라이브가 박혀 새 판을 못 봤다)
(async () => {
  const br = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await br.newPage({ viewport: { width: 1440, height: 1000 } });
  await p.goto((process.env.OF_URL || "http://localhost:8788") + "/office.html", { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const out = await p.evaluate(() => {
    const a = document.getElementById("aside");
    const res = {};
    // 0건 경로 — 활동 중인 팀원 0, 피드 0
    a.innerHTML = boardHtml({members: []});
    res.empty_hints = [...a.querySelectorAll('.hint')].map(e => e.textContent.trim());
    res.empty_text = a.innerText.replace(/\n+/g,' | ');
    // 폴백 경로 — act_label 없는 멤버
    a.innerHTML = boardHtml({members: [{name:"QA", status:"busy", act_label:null, room:"품질"}]});
    res.fallback_text = a.innerText.replace(/\n+/g,' | ');
    // 퇴근 경로
    a.innerHTML = boardHtml({members: [{name:"QA", status:"offline", act_label:null},{name:"dev",status:"busy",act_label:"작업 실행"}]});
    res.offline_text = a.innerText.replace(/\n+/g,' | ');
    // 9행 경로 — 8행 상한 확인
    const many = [];
    for (let i=0;i<10;i++) many.push({name:"u"+i, status:"busy", act_label:"행"+i});
    a.innerHTML = boardHtml({members: many});
    res.rows10 = [...a.querySelectorAll('.brow')].length;
    res.rows10_hasMore = /그 외/.test(a.innerText);
    // 7명 한 행 — +n 칩
    const seven = [];
    for (let i=0;i<7;i++) seven.push({name:"v"+i, status:"busy", act_label:"같은 행"});
    a.innerHTML = boardHtml({members: seven});
    res.row7 = a.innerText.replace(/\n+/g,' | ');
    return res;
  });
  console.log(JSON.stringify(out, null, 2));
  await br.close();
})();
