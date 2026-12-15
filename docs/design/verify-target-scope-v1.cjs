// 행위 대상 표시 검사 (dev2 계약 `target_scope`, design 문구 판정)
//
// ⚠ **셋이 화면에서 갈라져야 한다.** `none`(없는 것)과 `out`(가린 것)을 둘 다 빈칸으로
// 두면 같은 그림이 된다 — 불변식 28. 라이브에는 `none` 이 없어 **합성해서 잰다.**
const { chromium } = require("playwright");
const fs = require("fs");
const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: 1440, height: 1250 } });
  const errs = []; p.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await p.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await p.goto("http://localhost:8788/office.html");
  await p.waitForTimeout(4500);

  const probe = (lang) => p.evaluate((lg) => {
    const btn = document.querySelector(`#lang button[data-lang="${lg}"]`);
    if (btn && document.documentElement.lang !== lg) btn.click();
    const s = window.__state;
    const rooms = s.rooms.filter(r => r !== "미배정");
    const cases = [
      { scope: "none", target: "" },
      { scope: "in",   target: "collector/office.html" },
      { scope: "out",  target: "" },
    ];
    // 방 하나에 한 명씩 두고 각각 다른 scope 를 준다 — 방 카드 1차 문구가 그 사람 것이 되게
    s.members.forEach((m, i) => {
      m.status = "working"; m.act = "code"; m.room = rooms[i % rooms.length];
      const c = cases[i % 3];
      m.target_scope = c.scope; m.act_target = c.target; m.target = c.target;
    });
    s.meetings = []; s.visits = [];
    window.render(s);
    const out = {};
    for (let i = 0; i < 3; i++) {
      const nm = s.members[i].name;
      const el = document.querySelector(`.room[data-room="${CSS.escape(s.members[i].room)}"] .task`)
              || document.querySelector(`.room[data-room="${CSS.escape(s.members[i].room)}"]`);
      out[cases[i].scope] = { name: nm, text: el ? el.textContent.trim() : null };
    }
    return { lang: document.documentElement.lang, out };
  }, lang);

  const en = await probe("en");
  const ko = await probe("ko");

  const fails = [];
  const strip = (t, label) => (t || "").replace(label, "").trim();
  for (const [lg, r] of [["en", en], ["ko", ko]]) {
    const none = r.out.none.text || "", inn = r.out.in.text || "", out = r.out.out.text || "";
    if (!inn.includes("collector/office.html")) fails.push(`${lg}: in 이 경로를 안 보여준다 — "${inn}"`);
    const want = lg === "en" ? "Outside repo" : "저장소 밖";
    if (!out.includes(want)) fails.push(`${lg}: out 에 '${want}' 가 없다 — "${out}"`);
    if (none.includes(want)) fails.push(`${lg}: none 에 out 라벨이 붙었다 — "${none}"`);
    // 셋이 서로 달라야 한다
    if (none === out) fails.push(`${lg}: **none 과 out 이 같은 그림이다** — 「없는 것」과 「가린 것」이 안 갈린다`);
    if (inn === out) fails.push(`${lg}: in 과 out 이 같다`);
  }
  console.log(JSON.stringify({ measured: { langs: 2, scopes: 3 }, en: en.out, ko: ko.out,
    runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0,3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
