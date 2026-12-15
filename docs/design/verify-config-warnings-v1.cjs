// 설정 경고 표시 검사 (dev2 계약 `state.config.warnings`)
//
// 수집기는 **code 만** 보낸다(라벨 방출 금지). 문구는 화면이 붙인다.
// 라이브는 지금 경고 0건이라 **그냥 두면 이 검사에 눈이 없다** — 합성해서 잰다.
//
// 재는 것:
//  ① 알려진 code 두 개가 두 언어 모두에서 사람 문구로 나오는가
//  ② **모르는 code 는 감추지 않고 그대로 나오는가** (조용히 사라지면 새 경고를 못 본다)
//  ③ 경고가 있으면 그 줄이 warn 상태로 서는가
//  ④ 경고 0건이면 아무것도 안 붙는가 (0 을 경고로 그리지 않는다)
const { chromium } = require("playwright");
// 대상 주소 — 기본은 라이브 8788. 픽스처·브랜치 판은 OF_URL=http://localhost:<포트> (riverview QA N5: 옛 라이브가 박혀 새 판을 못 봤다)

const WARNS = [
  { code: "too_many_rooms", n: 34, limit: 30 },
  { code: "crowded_room", room: "개발", n: 15, limit: 12 },
  { code: "some_future_code", n: 1, limit: 2 },   // 사전에 없는 것
];

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1200 } });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  await page.goto((process.env.OF_URL || "http://localhost:8788") + "/office.html");
  await page.waitForTimeout(4000);

  const probe = (lang, warns) => page.evaluate(([lg, ws]) => {
    const btn = document.querySelector(`#lang button[data-lang="${lg}"]`);
    if (btn && document.documentElement.lang !== lg) btn.click();
    const s = window.__state;
    if (!s) return { ok: false };
    s.config = s.config || {};
    s.config.warnings = ws;
    window.render(s);
    const el = document.querySelector(".srcline");
    return { ok: true, text: el ? el.textContent : null, warn: el ? el.classList.contains("warn") : null };
  }, [lang, warns]);

  const en = await probe("en", WARNS);
  const ko = await probe("ko", WARNS);
  const none = await probe("ko", []);

  const fails = [];
  if (!en.ok || !ko.ok) fails.push("state 가 없어 못 쟀다 — 0 은 통과가 아니다");
  if (en.text == null || ko.text == null) fails.push("읽는 곳 줄 자체가 없다");
  if (en.text && !/34 rooms/.test(en.text)) fails.push(`en 에 too_many_rooms 문구가 없다: ${en.text}`);
  if (en.text && !/개발: 15 people/.test(en.text)) fails.push(`en 에 crowded_room 문구가 없다: ${en.text}`);
  if (ko.text && !/방 34개/.test(ko.text)) fails.push(`ko 에 too_many_rooms 문구가 없다: ${ko.text}`);
  if (ko.text && !/개발 15명/.test(ko.text)) fails.push(`ko 에 crowded_room 문구가 없다: ${ko.text}`);
  // 모르는 code 는 키가 그대로 보여야 한다
  for (const [lg, r] of [["en", en], ["ko", ko]])
    if (r.text && !/warn\.some_future_code/.test(r.text))
      fails.push(`${lg}: 모르는 code 가 조용히 사라졌다 — 새 경고를 못 보게 된다`);
  if (en.warn !== true || ko.warn !== true) fails.push("경고가 있는데 줄이 warn 상태가 아니다");
  if (none.text && /34|15명|warn\./.test(none.text)) fails.push("경고 0건인데 문구가 남았다");

  console.log(JSON.stringify({ measured: { cases: WARNS.length * 2 + 1 },
    en: en.text, ko: ko.text, none: none.text,
    warnFlag: { en: en.warn, ko: ko.warn, none: none.warn }, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
