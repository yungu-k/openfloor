// 언어 토글 검사 (planner i18n-design-v1, design visual-grammar §3)
//
// 재는 것 넷:
//  ① 기본이 영어인가 (오픈소스 공개 전제 — 사용자 지시)
//  ② 미번역 키가 화면에 노출되는가 (`ui.xxx` 가 그대로 보이면 사전 누락)
//  ③ **planner 완료 판정** — 두 언어 모두에서 구역을 찾고 이동이 성립하는가.
//     번역이 라우팅을 깨는 것이 I0 의 본체다(`if (n === "라운지")`).
//  ④ **design 규격** — 「공간은 언어 불변」. 전환 전후 방·문·자리 좌표가 같아야 한다.
//
// ⚠ 빨강을 낼 수 있어야 한다: `--old <파일>` 로 옛 office.html 을 route 로 끼운다.
// 실행: powershell.exe -NoProfile -Command '$env:NODE_PATH="<홈>\work\webapp\node_modules"; node <이 파일>'
const { chromium } = require("playwright");
const fs = require("fs");

const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";

// 화면에 그대로 노출된 사전 키를 찾는다. 사전에 없으면 키가 보이도록 t() 가
// 설계돼 있어(조용한 결손 금지), 이 검사는 그 노출을 세는 것으로 성립한다
const KEY_RE = /(?:^|\s)(?:ui|act|verb|wait|status|zone)\.[a-z][A-Za-z.]*/g;

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await b.newContext({ viewport: { width: 1300, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page.goto("http://localhost:8788/office.html");
  await page.waitForTimeout(4000);

  // 공간 지문 — 방 사각형·문·자리 좌표. 언어가 이걸 바꾸면 design 규격 위반
  const geom = () => page.evaluate(() => {
    const r = el => { const b = el.getBoundingClientRect();
      return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
    return {
      rooms: [...document.querySelectorAll(".room")].map(r),
      doors: [...document.querySelectorAll(".door")].map(r),
      chars: [...document.querySelectorAll(".char")].map(e => e.style.transform),
    };
  });
  const shot = () => page.evaluate(() => ({
    lang: window.LANG_PROBE ? window.LANG_PROBE() : document.documentElement.lang,
    htmlLang: document.documentElement.lang,
    on: [...document.querySelectorAll("#lang button.on")].map(b => b.dataset.lang),
    hasToggle: !!document.getElementById("lang"),
    text: document.body.innerText,
    // 구역 조회가 두 언어에서 다 성립하나 — I0 의 본체
    zoneHit: (() => {
      const out = {};
      for (const k of ["lounge", "meeting"]) {
        const head = document.querySelector(`[data-zone="${k}"]`);
        const nm = head ? head.textContent.trim() : null;
        // 화면이 실제로 쓰는 경로 그대로: 표시 이름으로 DOM 을 찾는다
        const el = window.__zoneByName ? window.__zoneByName(nm) : null;
        out[k] = { name: nm, found: !!el, id: el ? el.id : null };
      }
      return out;
    })(),
  }));

  const en = await shot();
  const geomEn = await geom();

  // 토글 클릭 → ko
  const clicked = await page.evaluate(() => {
    const b = document.querySelector('#lang button[data-lang="ko"]');
    if (!b) return false; b.click(); return true;
  });
  await page.waitForTimeout(1200);
  const ko = await shot();
  const geomKo = await geom();

  // 기억하는가 — 새 탭에서 ko 로 뜨는가
  const page2 = await ctx.newPage();
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page2.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page2.goto("http://localhost:8788/office.html");
  await page2.waitForTimeout(2500);
  const remembered = await page2.evaluate(() => document.documentElement.lang);

  const keysIn = (txt) => [...new Set((txt.match(KEY_RE) || []).map(s => s.trim()))];
  const enKeys = keysIn(en.text), koKeys = keysIn(ko.text);

  const fails = [];
  if (!en.hasToggle) fails.push("우상단 언어 토글이 없다");
  if (en.htmlLang !== "en") fails.push(`기본 언어가 en 이 아니다 (html lang=${en.htmlLang})`);
  if (!/Working|Idle|Team activity/.test(en.text)) fails.push("기본 화면이 영어로 안 보인다");
  if (!clicked) fails.push("ko 버튼을 못 눌렀다");
  if (ko.htmlLang !== "ko") fails.push(`토글 후 ko 가 아니다 (html lang=${ko.htmlLang})`);
  if (!/작업중|쉬는 중|지금 팀 활동/.test(ko.text)) fails.push("전환 후 한국어로 안 보인다");
  if (enKeys.length) fails.push(`en 화면에 미번역 키 ${enKeys.length}건: ${enKeys.slice(0, 6).join(", ")}`);
  if (koKeys.length) fails.push(`ko 화면에 미번역 키 ${koKeys.length}건: ${koKeys.slice(0, 6).join(", ")}`);
  if (remembered !== "ko") fails.push(`선택을 기억하지 않는다 (새 탭 lang=${remembered})`);

  // ③ 구역 조회 — 측정 대상 수를 찍고 0 이면 통과로 안 친다
  const zoneChecks = [...Object.entries(en.zoneHit), ...Object.entries(ko.zoneHit)];
  if (!zoneChecks.length) fails.push("구역 조회를 한 건도 못 쟀다 — 통과로 안 친다");
  for (const [k, v] of Object.entries(en.zoneHit))
    if (!v.found) fails.push(`en 에서 구역 '${k}'(${v.name}) 을 못 찾는다 — 번역이 라우팅을 깼다`);
  for (const [k, v] of Object.entries(ko.zoneHit))
    if (!v.found) fails.push(`ko 에서 구역 '${k}'(${v.name}) 을 못 찾는다`);

  // ④ 공간 불변 — 방·문 좌표는 언어가 못 바꾼다
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (!geomEn.rooms.length) fails.push("방을 한 개도 못 쟀다 — 통과로 안 친다");
  if (!same(geomEn.rooms, geomKo.rooms)) fails.push("전환으로 **방 좌표**가 흔들렸다 (공간은 언어 불변)");
  if (!same(geomEn.doors, geomKo.doors)) fails.push("전환으로 **문 좌표**가 흔들렸다");

  console.log(JSON.stringify({
    mode: OLD ? "OLD(HEAD)" : "NEW",
    measured: { rooms: geomEn.rooms.length, doors: geomEn.doors.length,
                zoneChecks: zoneChecks.length, enKeys: enKeys.length, koKeys: koKeys.length },
    en: { htmlLang: en.htmlLang, on: en.on, zoneHit: en.zoneHit },
    ko: { htmlLang: ko.htmlLang, on: ko.on, zoneHit: ko.zoneHit },
    remembered, runtimeErrors: errs.length,
  }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 4)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
