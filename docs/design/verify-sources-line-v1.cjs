// 읽는 곳 줄 검사 (dev2 계약 변경: `label` 이 빌 수 있고 `dup` 이 붙는다)
//
// 수집기는 라벨이 없으면 **빈 값**으로 둔다 — 종전엔 경로를 라벨 자리에 넣고
// 겹치면 `(2)` 를 붙였는데 그건 수집기가 표시 문구를 만든 것이었다.
// 이제 화면이 `label || path` 로 떨어뜨리고 `dup > 1` 이면 번호를 붙인다.
//
// ⚠ **라이브는 둘 다 라벨이 있어 이 경로를 한 번도 안 지난다.** 합성해서 잰다.
// 재는 것:
//  ① 라벨이 있으면 그대로 (번역하지 않는다 — 사용자가 적은 관찰값이다)
//  ② 라벨이 비면 경로로 떨어진다 (빈칸으로 사라지지 않는다)
//  ③ dup > 1 이면 번호가 붙어 둘이 구분된다
//  ④ 라벨도 경로도 없으면 그래도 자리가 남는다 (조용히 사라지지 않는다)
//
// 빨강 증명: `--old <파일>` 로 옛 office.html 을 route 로 끼운다(원본 무접촉).
const { chromium } = require("playwright");
// 대상 주소 — 기본은 라이브 8788. 픽스처·브랜치 판은 OF_URL=http://localhost:<포트> (riverview QA N5: 옛 라이브가 박혀 새 판을 못 봤다)
const fs = require("fs");

const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";

// ⚠ `path` 는 계약에서 빠졌다(dev2 `9b9aeee`) — 라벨이 없으면 **종류**로 떨어져야 한다.
// **라벨을 지운 설정에서만 그 경로를 지난다** — 우리 설정엔 라벨이 있어 실측으로 안 걸린다.
const CASES = [
  { label: "WSL 홈", kind: "home",    index: 1, state: "ok", files: 15, active: 14, configured: true, dup: 1 },
  { label: "",       kind: "home",    index: 2, state: "ok", files: 9,  active: 3,  configured: true, dup: 1 },
  { label: "",       kind: "mounted", index: 3, state: "ok", files: 4,  active: 1,  configured: true, dup: 2 },
  { label: "",       kind: "custom",  index: 4, state: "missing", files: 0, active: 0, configured: true, dup: 1 },
];

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1200 } });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page.goto((process.env.OF_URL || "http://localhost:8788") + "/office.html");
  await page.waitForTimeout(4000);

  const r = await page.evaluate((cases) => {
    const s = window.__state;
    if (!s) return { ok: false };
    const before = JSON.stringify(s.sources);
    s.sources = cases;
    window.render(s);
    const el = document.querySelector(".srcline");
    const out = { ok: true, text: el ? el.textContent : null, before };
    return out;
  }, CASES);

  const fails = [];
  if (!r.ok) fails.push("state 가 없어 못 쟀다 — 0 은 통과가 아니다");
  const txt = r.text || "";
  if (!txt) fails.push("읽는 곳 줄이 아예 없다");
  if (txt && !txt.includes("WSL 홈")) fails.push("라벨이 있는데 안 나온다(번역하면 안 된다)");
  if (txt && !/홈 \(2\)|Home \(2\)/.test(txt))
    fails.push("라벨이 빈 항목이 **종류**로 안 떨어졌다 — 빈칸으로 사라진다");
  if (txt && !/다른 홈 \(2\)|Other home \(2\)/.test(txt))
    fails.push("dup>1 인데 번호가 없다 — 같은 것 둘이 구분 안 된다");
  // 라벨도 경로도 없는 항목: 자리가 남아야 한다(`?` + 상태)
  if (txt && !/지정 경로|Custom path/.test(txt)) fails.push("라벨 없는 custom 이 종류로 안 떨어졌다");
  const shown = (txt.match(/\d+\/\d+/g) || []).length;
  if (shown !== 3) fails.push(`ok 상태 3건이 다 안 보인다(보인 건 ${shown}건)`);

  console.log(JSON.stringify({ measured: { cases: CASES.length },
    text: r.text, okCountsShown: shown, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
