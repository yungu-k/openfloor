// 방 이름 다국어 검사 (planner i18n-design-v1 §12, dev2 계약 `room_names`)
//
// **가장 중요한 것은 번역이 되는가가 아니라, 번역해도 정체성이 안 바뀌는가다.**
// `s.rooms` 값과 `data-room` 은 정체성이라 언어로 바뀌면 안 된다 — 바뀌면 C0 에서
// 끊은 「이름이 곧 식별자」 결합이 되살아나고, 토글하는 순간 방이 다른 방이 된다
// (자리·이동·히스테리시스가 전부 이름을 키로 쓴다).
//
// 재는 것:
//  ① 두 언어에서 **제목이 다르게** 보인다 (번역이 실제로 걸린다)
//  ② 두 언어에서 **`data-room` 은 같다** (정체성 불변)
//  ③ en 이름이 없는 방은 원래 이름으로 떨어지되 **묶음 표식이 뜬다** (조용한 폴백 금지)
//  ④ 캐릭터가 두 언어 모두에서 자기 방 카드를 찾는다
// 빨강 증명: `--old <파일>` 로 옛 office.html 을 끼운다(원본 무접촉)
const { chromium } = require("playwright");
const fs = require("fs");
const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1250 } });
  const page = await ctx.newPage();
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page.goto("http://localhost:8788/office.html");
  await page.waitForTimeout(4500);

  const snap = (lang) => page.evaluate((lg) => {
    const btn = document.querySelector(`#lang button[data-lang="${lg}"]`);
    if (btn && document.documentElement.lang !== lg) btn.click();
    const rooms = [...document.querySelectorAll(".room")].map(el => ({
      id: el.dataset.room,
      shown: (el.querySelector(".head") || {}).textContent || "",
    }));
    const s = window.__state;
    // 캐릭터가 자기 방 카드를 찾는가 — 화면이 실제로 쓰는 경로(data-room 조회)
    const found = (s ? s.members : []).filter(m => m.room && m.status !== "offline")
      .map(m => ({ name: m.name,
                   ok: !!document.querySelector(`.room[data-room="${CSS.escape(m.room)}"]`) }));
    const fb = document.getElementById("namefb");
    return { lang: document.documentElement.lang, rooms,
             namefb: fb ? { exists: !fb.hidden, text: fb.textContent } : null,
             roomNames: s ? s.room_names : null, notFound: found.filter(f => !f.ok).map(f => f.name) };
  }, lang);

  const en = await snap("en");
  await page.waitForTimeout(600);
  const ko = await snap("ko");

  const fails = [];
  if (!en.rooms.length) fails.push("방을 한 개도 못 쟀다 — 0 은 통과가 아니다");
  if (!en.roomNames) fails.push("`room_names` 계약이 state 에 없다 — 수집기 쪽 미반영");

  // ② 정체성 불변 — 이게 깨지면 나머지는 볼 필요도 없다
  const idsEn = en.rooms.map(r => r.id).join("|"), idsKo = ko.rooms.map(r => r.id).join("|");
  if (idsEn !== idsKo)
    fails.push(`**정체성이 언어로 바뀐다** — en=[${idsEn}] ko=[${idsKo}]`);

  // ① 실제로 번역이 걸리는가 (en 이름이 설정된 방이 하나라도 있어야 잴 수 있다)
  const translatable = Object.entries(en.roomNames || {})
    .filter(([, v]) => v.form === "object" && v.names && v.names.en && v.names.ko
                       && v.names.en !== v.names.ko).map(([k]) => k);
  if (!translatable.length)
    fails.push("두 언어 이름이 다른 방이 0개 — 번역을 잴 수 없다. 통과로 안 친다");
  for (const id of translatable) {
    const e = en.rooms.find(r => r.id === id), k = ko.rooms.find(r => r.id === id);
    if (!e || !k) { fails.push(`방 '${id}' 이 화면에 없다`); continue; }
    const want = en.roomNames[id].names;
    if (!e.shown.includes(want.en)) fails.push(`en 에서 '${id}' 가 '${want.en}' 로 안 보인다: "${e.shown}"`);
    if (!k.shown.includes(want.ko)) fails.push(`ko 에서 '${id}' 가 '${want.ko}' 로 안 보인다: "${k.shown}"`);
  }

  // ③ 폴백 표식 (design2 panel-spec §4-1). 헤더 언어 토글 뒤, 0건이면 안 그린다.
  const fbEn = Object.values(en.roomNames || {})
    .filter(v => v.form === "object" && !(v.names || {}).en).length;
  if (!en.namefb) fails.push("`#namefb` 요소가 없다 — 규격 미구현");
  if (fbEn === 0 && en.namefb && en.namefb.exists)
    fails.push(`폴백 0건인데 표식이 떴다: "${en.namefb.text}"`);
  if (fbEn > 0 && en.namefb && !en.namefb.exists)
    fails.push(`en 에 폴백 ${fbEn}건인데 표식이 없다 — 조용한 폴백`);

  // ⚠ 라이브는 폴백 0건이라 **나열/접기 규칙을 한 번도 안 지난다.** 합성해서 잰다
  // ⚠ **현재 언어 칸이 비어야 폴백이다.** 처음엔 ko 화면에서 ko 이름을 채운 데이터를
  // 넣고 「표식이 없다」고 빨강을 냈다 — 그건 폴백이 아니라 정상이다.
  // en 화면으로 두고 ko 이름만 채운다.
  const synth = (n) => page.evaluate((cnt) => {
    const btn = document.querySelector('#lang button[data-lang="en"]');
    if (btn && document.documentElement.lang !== "en") btn.click();
    const s = window.__state;
    const rn = {};
    for (let i = 0; i < cnt; i++)
      rn["방" + i] = { form: "object", name_lang: "ko", names: { ko: "방" + i }, missing: [] };
    rn["문자열방"] = { form: "string" };          // 문자열은 절대 안 섞여야 한다
    s.room_names = rn;
    window.render(s);
    const fb = document.getElementById("namefb");
    return { lang: document.documentElement.lang,
             exists: !!(fb && !fb.hidden), text: fb ? fb.textContent : null };
  }, n);
  const two = await synth(2), five = await synth(5);
  if (!two.exists) fails.push("폴백 2건인데 표식이 없다");
  if (two.text && !/방0.*방1/.test(two.text)) fails.push(`2건일 때 이름 나열이 없다: "${two.text}"`);
  if (two.text && /문자열방/.test(two.text)) fails.push("**문자열형 방이 폴백에 섞였다** — 의도된 단일 이름이다");
  if (!five.exists) fails.push("폴백 5건인데 표식이 없다");
  if (five.text && /방0/.test(five.text)) fails.push(`5건인데 이름을 나열한다(헤더 폭): "${five.text}"`);
  if (five.text && !/5/.test(five.text)) fails.push(`5건인데 개수가 없다: "${five.text}"`);

  // ④ 방 조회
  if (en.notFound.length) fails.push(`en 에서 방 카드를 못 찾는 사람: ${en.notFound.join(",")}`);
  if (ko.notFound.length) fails.push(`ko 에서 방 카드를 못 찾는 사람: ${ko.notFound.join(",")}`);

  console.log(JSON.stringify({
    measured: { rooms: en.rooms.length, translatable: translatable.length, fallbackEn: fbEn },
    en: { lang: en.lang, rooms: en.rooms.map(r => `${r.id}→${r.shown.trim()}`) },
    ko: { lang: ko.lang, rooms: ko.rooms.map(r => `${r.id}→${r.shown.trim()}`) },
    namefb: { live: en.namefb, synth2: two, synth5: five }, runtimeErrors: errs.length,
  }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
