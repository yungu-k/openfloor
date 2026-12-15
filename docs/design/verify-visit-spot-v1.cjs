// 방문자 자리 검사 (10-14 오너 「겹치고 난리」 — tw→ERP 방문 GIF)
//
// 재는 것 — 방문자가 상대 자리에 **서 있는 동안**과 **마지막 접근** 동안:
//   ① 방문자 이름표가 상대 이름표·책상, 같은 방 다른 사람 이름표·책상을 덮는가 (px² > 0)
//   ② 마지막 접근(상대 방 안을 걷는 구간)에서 방문자 몸통이 상대 몸통을 가로지르는가
//   ③ 방 칩: 「—」만 나온 방 수 · 「저장소 밖」이 모든 방에 같은 값으로 반복되나
//   ④ 이름표가 잘린 사람 수(scrollWidth > clientWidth)
//
// ⚠ 이 검사는 빨강을 낼 수 있어야 한다 — 인자로 **잴 office.html** 을 받아 route 로 끼운다.
//   옛 판(HEAD)을 주면 빨강, 고친 판을 주면 초록이어야 한다. 원본·운영 파일은 안 건드린다.
// ⚠ state 는 **라이브 모양을 본뜬 픽스처**다(route). 라이브는 방마다 한 명이라 「양옆이 찬
//   자리」가 안 생긴다 — 모집단을 고정하지 않으면 그날 편성에 따라 초록이 된다.
//   방: 1명(옆이 빈) · 2명(한 줄이 찬) · 3명(두 줄) · 2명. 방문자는 이름이 긴 사람으로.
//
// 실행 (WSL 쪽엔 chromium 이 없다 — Windows node):
//   cmd.exe /c "set NODE_PATH=C:\dev\ai-team-office\node_modules&& node <이 파일> <office.html 경로> [ko|en]"
//   수집기(8788)가 떠 있어야 한다 — 페이지·활자·이벤트는 라이브에서, state 만 픽스처로.
const { chromium } = require("playwright");
const fs = require("fs");

const HTML = process.argv[2];
const LANG = process.argv[3] || "en";
if (!HTML || !fs.existsSync(HTML)) { console.error("잴 office.html 경로를 달라: " + HTML); process.exit(2); }
const body = fs.readFileSync(HTML, "utf8");
const SAMPLE = 100;

(async () => {
  const live = await (await fetch("http://localhost:8788/out/state.json")).json();
  const R = live.rooms.slice(0, 4);
  if (R.length < 4) { console.error("방이 4개 미만 — 픽스처를 못 만든다"); process.exit(2); }
  const tpl = live.members[0];
  const mk = (name, room, scope) => ({ ...tpl, name, room, status: "working", guest: false,
    act: "run", act_target: scope === "in" ? "collector.py" : "", target_scope: scope || "out",
    verb: "run", target: "", blocked: false, last_seen: new Date().toISOString(), age_sec: 5 });
  const members = [
    mk("ERP", R[0]),                                         // 혼자 — 양옆이 빈 방
    // planner = 꼬리에 도구 호출이 없는 세션(글만 썼다) — act·verb·대상이 다 빈칸이다(GIF 「—」)
    { ...mk("planner", R[1]), act: "", act_target: "", verb: "", target_scope: "none" }, mk("PM", R[1]),
    mk("QA", R[2]), mk("loganalyst", R[2]), mk("design", R[2]),   // 두 줄
    mk("dev", R[3]), mk("tw", R[3]),
  ];
  const fx = { ...live, members, meetings: [], visits: [],
    counts: { ...live.counts, working: members.length, idle: 0, offline: 0 } };
  // 방문: 상대 자리마다 한 번 — 「혼자」「줄 첫 칸」「줄 끝 칸」「아랫줄」을 다 밟는다
  const PAIRS = [["loganalyst", "ERP"], ["planner", "QA"], ["design", "planner"], ["tw", "PM"],
                 ["loganalyst", "dev"], ["PM", "design"], ["ERP", "loganalyst"], ["QA", "tw"]];

  const b = await chromium.launch({ headless: true });
  const page = await (await b.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 1 })).newPage();
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  await page.addInitScript((lang) => { try { localStorage.setItem("openfloor.lang", lang); } catch {} }, LANG);
  await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  await page.route("**/out/state.json", r => r.fulfill({ body: JSON.stringify(fx), contentType: "application/json" }));
  await page.goto("http://localhost:8788/office.html");
  await page.waitForFunction(() => window.__state && document.querySelector(".room .task"), null, { timeout: 15000 });
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(2500);

  // ③④ 정지 측정
  const still = await page.evaluate(() => {
    const tasks = [...document.querySelectorAll(".room .task")].map(e => e.textContent.trim());
    const cut = [...chars].filter(([, c]) => { const t = c.el.querySelector(".tag");
      return t && t.offsetParent && t.scrollWidth > t.clientWidth + 0.5; }).map(([n, c]) => {
      const t = c.el.querySelector(".tag"); return `${n}(${t.clientWidth}<${t.scrollWidth})`; });
    return { tasks, cut };
  });

  const rows = [];
  for (const [from, to] of PAIRS) {
    const fired = await page.evaluate(([a, b]) => window.__forceVisit(a, b), [from, to]);
    if (!fired.ok) { rows.push({ from, to, err: "발동 실패 " + JSON.stringify(fired) }); continue; }
    const r = await page.evaluate(async ([a, b, SAMPLE]) => {
      const ov = (p, q) => Math.max(0, Math.min(p.right, q.right) - Math.max(p.left, q.left)) *
                           Math.max(0, Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top));
      const vis = chars.get(a), host = chars.get(b);
      // z 를 같이 본다 — 상대 **뒤로** 지나가는 것(방문자 z < 상대 z)은 이 화면의 깊이 표현이고
      // (책상이 다리를 덮는다), 상대 **위로** 그려지는 것이 오너 이 본 「덮는다·가로지른다」다.
      // 뒤로 겹친 수는 따로 센다 — 0 이 아니면 보고에 남기되 빨강은 아니다.
      const zOf = el => parseInt(getComputedStyle(el).zIndex, 10) || 0;
      const out = { stand: 0, tagHits: {}, cross: 0, behind: 0, approach: 0, worst: 0, crowd: 0 };
      const t0 = Date.now();
      while (Date.now() - t0 < 16000) {
        await new Promise(r => setTimeout(r, SAMPLE));
        if (!vis.visiting) { if (out.stand || out.approach) break; else continue; }
        const walking = vis.el.classList.contains("walk");
        const hz = zoneByName(host.homeZone);
        const vb = vis.el.querySelector(".body").getBoundingClientRect();
        if (walking) {
          // 마지막 접근 = 상대 방 카드 안을 걷는 구간
          const zr = hz && hz.getBoundingClientRect();
          const cx = (vb.left + vb.right) / 2, cy = (vb.top + vb.bottom) / 2;
          if (zr && cx > zr.left && cx < zr.right && cy > zr.top && cy < zr.bottom) {
            out.approach++;
            if (ov(vb, host.el.querySelector(".body").getBoundingClientRect()) > 0) {
              if (zOf(vis.el) >= zOf(host.el)) out.cross++; else out.behind++;
            }
          }
          continue;
        }
        out.stand++;
        if (vis.el.classList.contains("crowd")) out.crowd++;
        const over = zOf(vis.el) >= 5;   // 방 안 사람의 층(5) 이상이면 위로 그려진다
        const vt = vis.el.querySelector(".tag").getBoundingClientRect();
        const vtShown = getComputedStyle(vis.el.querySelector(".tag")).visibility !== "hidden" && vt.width > 0;
        for (const [n, c] of chars) {
          if (n === a || c.el.classList.contains("walk") || c.el.classList.contains("gone")) continue;
          if (c.homeZone !== host.homeZone) continue;
          const parts = [["tag", c.el.querySelector(".tag")], ["desk", c.el.querySelector(".desk")],
                         ["body", c.el.querySelector(".body")]];
          for (const [k, el] of parts) {
            if (!el || !el.offsetParent) continue;
            const er = el.getBoundingClientRect();
            const tagHit = vtShown ? ov(vt, er) : 0;      // 이름표는 z 와 무관하게 읽기를 가린다
            const bodyHit = k !== "body" ? ov(vb, er) : 0;
            if (bodyHit > 0 && !over && !tagHit) { out.behind++; continue; }
            const hit = tagHit + bodyHit;
            if (hit > 0) { const key = n + "." + k; out.tagHits[key] = Math.max(out.tagHits[key] || 0, Math.round(hit)); out.worst = Math.max(out.worst, hit); }
          }
        }
      }
      return out;
    }, [from, to, SAMPLE]);
    rows.push({ from, to, ...r });
    await page.waitForTimeout(3500);   // 복귀 걸음이 끝나게
  }
  await b.close();

  console.log(`잰 판 ${HTML} · ${new Date().toTimeString().slice(0, 8)} · 언어 ${LANG} · 오류 ${errs.length}`);
  let bad = 0;
  for (const r of rows) {
    if (r.err) { bad++; console.log(`  FAIL ${r.from}→${r.to} ${r.err}`); continue; }
    const hits = Object.entries(r.tagHits).map(([k, v]) => `${k} ${v}px²`).join(", ");
    const ok = !hits && r.cross === 0 && r.stand > 0 && r.approach > 0;
    if (!ok) bad++;
    console.log(`  ${ok ? "PASS" : "FAIL"} ${(r.from + "→" + r.to).padEnd(18)} 서 있음 ${String(r.stand).padStart(2)}표본${r.crowd ? "(crowd " + r.crowd + ")" : ""} · 접근 ${String(r.approach).padStart(2)}표본 중 위로 교차 ${r.cross} · 덮음 ${hits || "없음"} · 뒤로 겹침 ${r.behind}`);
  }
  const dash = still.tasks.filter(t => t === "—").length;
  const outWord = LANG === "en" ? "Outside repo" : "저장소 밖";
  const outN = still.tasks.filter(t => t.includes(outWord)).length;
  console.log(`  방 칩 ${still.tasks.length}개: 「—」 ${dash} · 「${outWord}」 ${outN}  ← 픽스처엔 「저장소 안」이 한 명도 없다(전원 같은 값 = 정보 0)`);
  console.log(`  잘린 이름표 ${still.cut.length}: ${still.cut.join(" ") || "없음"}`);
  if (errs.length) console.log("  페이지 오류: " + errs.slice(0, 3).join(" | "));
  const fail = bad + (still.cut.length ? 1 : 0) + (outN ? 1 : 0) + (dash ? 1 : 0) + (errs.length ? 1 : 0);
  console.log(fail ? `\n빨강 ${fail}` : "\n초록");
  process.exit(fail ? 1 : 0);
})();
