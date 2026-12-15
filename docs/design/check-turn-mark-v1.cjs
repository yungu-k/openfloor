// 「사람 차례」 표기 검사 T1~T6 (design, 2026-10-14)
//
// 대상: collector/office.html — 턴을 끝낸 세션(status=waiting)을 **쉬는 중과 다른 얼굴**로
// 그리는가. 수집기 쪽 판정은 collector/verify-collect-v1.py 가 따로 잰다.
//
// ⚠ 이 검사는 **빨강을 낼 수 있어야 한다**(불변식 23). 검사마다 화면 원문에서
//   그 조형을 만드는 줄 하나를 **지운 판**을 같이 띄워 빨강이 실제로 나는지 본다.
//   빨강을 못 만든 검사는 「눈 없음」으로 적고 초록으로 세지 않는다.
//
// 색은 안 잰다 — 2비트 모노라 신호는 **반전·점멸·자리**다(불변식 49).
//
// 실행: node docs/design/check-turn-mark-v1.cjs     (종료 0 통과 · 1 실패 · 2 못 쟀다)
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const HTML = path.resolve(__dirname, "..", "..", "collector", "office.html");

// 픽스처 — 실데이터를 안 쓴다(이름·방은 합성). 같은 방에 **일하는 사람과 끝낸 사람**을
// 같이 세워 둘이 한 화면에서 갈리는지 본다.
const STATE = {
  generated_at: new Date().toISOString(),
  counts: { working: 1, waiting: 2, idle: 1, offline: 0 },
  zone_names: { lounge: "라운지", meeting: "회의실", unassigned: "미배정", offboard: "퇴근 보드" },
  rooms: ["가방", "나방"],
  projects: ["프로젝트"],
  meetings: [], visits: [], room_last_sec: { "가방": 3, "나방": 9 },
  rooms_unmatched: [], paths_seen: 9,
  rooms_history: { state: "ok", since: null, error: "" },
  sources: [], sources_unread: [],
  members: [
    { name: "갑", room: "가방", status: "working", blocked: false, age_sec: 4,
      act: "code", act_label: "코드", act_target: "", motion: "type", verb: "", target: "", project: "프로젝트" },
    { name: "을", room: "가방", status: "waiting", blocked: false, age_sec: 2400,
      act: "talk", act_label: "대화", act_target: "", motion: "none", verb: "", target: "", project: "프로젝트" },
    { name: "병", room: "나방", status: "waiting", blocked: false, age_sec: 180,
      act: "save", act_label: "저장", act_target: "", motion: "none", verb: "", target: "", project: "" },
    { name: "정", room: "나방", status: "idle", blocked: false, age_sec: 3000,
      act: "read", act_label: "읽기", act_target: "", motion: "none", verb: "", target: "", project: "" },
  ],
};

// 각 검사가 기대는 **조형 한 줄**. 이 줄을 지운 판이 빨강이어야 그 검사가 눈을 가진 것이다.
const CHECKS = [
  { id: "T1", what: "차례인 사람 머리 위에 커서가 보인다",
    kill: ".char.waiting .turnb{display:block}",
    run: async p => (await p.$$eval(".char.waiting .turnb",
      els => els.filter(e => getComputedStyle(e).display !== "none").length)) === 2 },
  { id: "T2", what: "상자는 늘 보이고 안쪽만 점멸한다 — 멈춘 그림에서도 읽힌다",
    // ⚠ 변이 문자열은 **유일해야** 한다 — 짧게 잡았더니 머리 시계의 같은 선언을 먼저 쳐서
    //    정작 커서는 멀쩡한 채 「눈없음」이 났다(실측). 앞 선언까지 물려 자리를 고정한다
    kill: "background:var(--ink);animation:blink 1s steps(1) infinite}",
    run: async p => await p.$eval(".char.waiting .turnb", e => {
      const box = getComputedStyle(e), inner = getComputedStyle(e, "::after");
      // 상자 자신은 **안 깜빡인다**(늘 보인다), 안쪽만 깜빡인다
      return box.animationName === "none" && inner.animationName === "blink";
    }) },
  { id: "T3", what: "차단과 겹치지 않는다 — 막힘이 먼저다",
    kill: ".char.blocked .turnb{display:none}",
    run: async p => {
      await p.evaluate(() => document.querySelector(".char.waiting").classList.add("blocked"));
      const n = await p.$$eval(".char.waiting.blocked .turnb",
        els => els.filter(e => getComputedStyle(e).display !== "none").length);
      await p.evaluate(() => document.querySelector(".char.waiting").classList.remove("blocked"));
      return n === 0;
    } },
  { id: "T4", what: "요약 칩에 「차례」 수가 선다",
    kill: `\`<span class="chip\${s.counts.waiting ? " on" : ""}">\${esc(t("ui.waiting"))} <b>\${s.counts.waiting || 0}</b></span>\` +`,
    // 문안은 **화면이 쓰는 그 사전에서** 읽는다 — 리터럴로 적으면 번역하는 순간 검사가 눈을 잃는다
    run: async p => {
      const label = await p.evaluate(() => t("ui.waiting"));
      const txt = (await p.textContent("#chips")).replace(/\s+/g, " ");
      return txt.includes(label) && new RegExp(label + "\\s*2").test(txt);
    } },
  { id: "T5", what: "관제판에서 「차례」 줄이 맨 위고 반전이다",
    kill: "rank(a[0]) - rank(b[0]) || b[1].length - a[1].length",
    run: async p => {
      const rows = await p.$$eval("#aside .board .brow .bk",
        els => els.map(e => ({ turn: e.classList.contains("turn"), idle: e.classList.contains("idle"),
                               inv: getComputedStyle(e).backgroundColor })));
      if (!rows.length || !rows[0].turn) return false;
      const idleAt = rows.findIndex(r => r.idle);
      // 반전 = 바탕이 종이색이 아니다(색은 안 잰다 — 두 톤이 **뒤바뀌었나**만 본다)
      const paper = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
      return idleAt > 0 && rows[0].inv !== paper;
    } },
  { id: "T6", what: "기다린 시간이 이름 옆에 붙는다 — 누구부터인지가 수로 안 나온다",
    kill: `(m.status === "waiting" && m.age_sec != null ? \`<b class="wt">\${esc(ago(m.age_sec))}</b>\` : "") + \`</span>\`;`,
    run: async p => (await p.$$eval("#aside .board .brow", rows => {
      const first = rows.find(r => r.querySelector(".bk.turn"));
      return first ? [...first.querySelectorAll(".who .wt")].map(e => e.textContent.trim()) : [];
    })).filter(Boolean).length === 2 },
  { id: "T7", what: "「저장소 밖」을 방 칩에서 뺀 날엔 머리에 한 번 남는다",
    kill: `(!anyIn && anyOut ? \`<span class="chip out">\${esc(t("ui.allOutside"))}</span>\` : "") + `,
    // 두 갈래를 **같은 화면에서** 민다 — 화면이 쓰는 render 를 그대로 부른다(재구현 금지)
    run: async p => await p.evaluate(() => {
      const base = JSON.parse(JSON.stringify(window.__state));
      const label = t("ui.allOutside");
      const paint = scopes => {
        const st = JSON.parse(JSON.stringify(base));
        st.members.forEach((m, i) => { m.target_scope = scopes[i] || "out"; });
        render(st);
        return document.getElementById("chips").textContent.includes(label);
      };
      const allOut = paint([]);                 // 전원 저장소 밖 → 머리에 뜬다
      const oneIn = paint(["in"]);              // 한 명이라도 안이면 방 칩이 그 말을 하므로 안 뜬다
      render(base);
      return allOut && !oneIn;
    }) },
  { id: "T8", what: "차례인 사람은 흐리지 않다 — 앉았다고 조용한 건 아니다",
    kill: `return pose === "sit" && m.status !== "waiting";`,
    run: async p => await p.$$eval(".char.waiting", els => els.length === 2 &&
      els.every(e => !e.classList.contains("dim"))) },
  { id: "T9", what: "흐린 사람의 말풍선·커서는 안 흐리다 — 알림까지 덮지 않는다",
    kill: ".char.dim svg,.char.dim .tag{opacity:.5}",
    run: async p => await p.evaluate(() => {
      const c = document.querySelector(".char:not(.waiting)");
      c.classList.add("dim");
      const b = c.querySelector(".bubble"); b.hidden = false; b.textContent = "→ 가방";
      const tb = c.querySelector(".turnb"); tb.style.display = "block";
      const op = e => parseFloat(getComputedStyle(e).opacity);
      const faded = op(c.querySelector("svg")) < 1;      // 몸은 흐려야 흐림이 산 것이다
      const ok = faded && op(b) === 1 && op(tb) === 1 && op(c) === 1;
      b.hidden = true; tb.style.display = ""; c.classList.remove("dim");
      return ok;
    }) },
  { id: "T10", what: "방 안이 전원 차례면 방 칩도 행위를 말하지 않는다",
    kill: `const allWait = ms.length > 0 && ms.every(m => m.status === "waiting");`,
    run: async p => await p.evaluate(() => {
      const base = JSON.parse(JSON.stringify(window.__state));
      const st = JSON.parse(JSON.stringify(base));
      st.members.forEach(m => { if (m.room === "가방"){ m.status = "waiting"; m.act = "code"; m.act_label = "코드 수정"; } });
      st.counts = { working: 0, waiting: 3, idle: 1, offline: 0 };
      render(st);
      const card = [...document.querySelectorAll(".room")].find(e => e.dataset.room === "가방");
      const txt = card ? card.querySelector(".task").textContent.trim() : "";
      render(base);
      return txt === t("status.waiting");
    }) },
  { id: "T11", what: "방문 가서 빈 자리에 점선 책상이 **보인다** — 그렸다가 아니라 안 덮였다",
    kill: "border-bottom:0;opacity:.9;z-index:3}",
    // 🔴 「그려졌나」로 재면 통과한다 — 이 책상은 그려진 채 방 바닥에 덮여 있었다.
    //    보이는가는 **그 자리를 눌렀을 때 무엇이 잡히나**로만 잴 수 있다
    run: async p => await p.evaluate(async () => {
      const st = window.__state;
      st.visits = [{ from: "병", to: "갑", age_sec: 5 }];
      runVisits(st);
      await new Promise(r => setTimeout(r, 900));
      const el = document.querySelector(".away.visit");
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const pts = [[r.left + 4, r.top + 2], [r.left + r.width / 2, r.top + 2], [r.right - 4, r.top + 2],
                   [r.left + 4, r.bottom - 2], [r.right - 4, r.bottom - 2]];
      return pts.every(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return hit && hit.classList.contains("away");
      });
    }) },
];

function serve(htmlText) {
  return new Promise(res => {
    const srv = http.createServer((req, rep) => {
      const u = req.url.split("?")[0];
      if (u === "/" || u === "/office.html") {
        rep.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return rep.end(htmlText);
      }
      if (u === "/out/state.json") {
        rep.writeHead(200, { "Content-Type": "application/json" });
        return rep.end(JSON.stringify(STATE));
      }
      rep.writeHead(404).end();            // pending-owner·pm-report·events 는 없는 게 정상이다
    });
    srv.listen(0, "127.0.0.1", () => res(srv));
  });
}

async function open(b, htmlText) {
  const srv = await serve(htmlText);
  const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto(`http://127.0.0.1:${srv.address().port}/office.html?lang=ko`, { waitUntil: "networkidle" });
  await page.waitForSelector(".char.waiting", { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  return { page, srv };
}

(async () => {
  const src = fs.readFileSync(HTML, "utf8");
  let b;
  try { b = await chromium.launch({ headless: true }); }
  catch (e) { console.log("못 쟀다 — 브라우저가 안 뜬다: " + String(e).split("\n")[0]); process.exit(2); }

  const base = await open(b, src);
  let pass = 0, fail = 0, blind = 0;
  for (const c of CHECKS) {
    let ok = false, err = "";
    try { ok = await c.run(base.page); } catch (e) { err = String(e).split("\n")[0]; }
    // 눈 있나 — 그 조형을 만드는 줄을 지운 판에서 같은 검사가 빨강이어야 한다
    let red = false;
    const hits = src.split(c.kill).length - 1;
    if (hits === 1) {
      const mut = await open(b, src.replace(c.kill, ""));
      try { red = !(await c.run(mut.page)); } catch { red = true; }
      await mut.page.close(); mut.srv.close();
    } else {
      // 🔴 **변이는 유일한 자리를 쳐야 한다.** 같은 문자열이 둘이면 `replace` 가 앞엣것을
      //    지우고 대상은 멀쩡히 남아 「눈없음」이 난다 — 한 번 속았다(머리 시계의 점멸 선언)
      err = err || (hits ? `변이 지점이 ${hits}곳이라 어디를 쳤는지 모른다` : "변이 지점을 못 찾았다");
    }
    const tag = !ok ? "FAIL" : red ? "PASS" : "눈없음";
    if (!ok) fail++; else if (red) pass++; else blind++;
    console.log(`  ${tag} ${c.id} ${c.what}${err ? "  └ " + err : ""}`);
  }
  await base.page.close(); base.srv.close();
  await b.close();
  console.log(`통과 ${pass} / 실패 ${fail} / 눈없음 ${blind}`);
  process.exit(fail || blind ? 1 : 0);
})();
