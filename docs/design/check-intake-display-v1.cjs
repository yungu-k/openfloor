// 인테이크 화면 문법 검사 D1~D9 (design, 2026-09-11)
//
// 대상: docs/design/intake-minimal.html — **최소안 시안**.
// 규격: docs/design/owner-intake-display-v1.md
//
// ⚠ 이 검사는 **빨강을 낼 수 있어야 한다**(불변식 23). 시안이 `?broken=<키>` 로
//   규격을 일부러 깨고, 각 검사마다 그 키를 물려 **빨강이 실제로 나는지 같이 본다.**
//   빨강을 못 만드는 검사는 결과에서 「눈 없음」으로 표시하고 **초록으로 안 센다.**
//
// 🔴 D7 은 필수다(PM 2026-09-11). 색을 지워도 구획·상태가 읽혀야 한다.
const { chromium } = require("playwright");
const path = require("path");
const FILE = "file:///" + path.resolve(__dirname, "intake-minimal.html").replace(/\\/g, "/");

const CHECKS = [
  { id: "D1", what: "미접수 줄이 0건에도 있다", url: "?channel=empty", breaks: "?channel=empty&broken=nozero",
    run: async p => !!(await p.$('[data-zone-head="new"]')) },
  { id: "D2", what: "relay 카드에 전사 표식이 있다", url: "", breaks: "?broken=norelay",
    run: async p => (await p.$$('[data-relay="1"]')).length >= 2 },
  { id: "D3", what: "확인 전/후가 다른 모양", url: "", breaks: "?broken=noconfirm",
    run: async p => {
      const st = await p.$$eval('[data-relay="1"]',
        els => els.map(e => getComputedStyle(e).borderLeftStyle));
      return new Set(st).size >= 2;                 // dotted 와 solid 가 같이 있어야 한다
    } },
  { id: "D4", what: "origin 없는 카드는 「출처 미상」", url: "", breaks: "?broken=noorigin",
    run: async p => (await p.textContent("#panel")).includes("출처 미상") },
  { id: "D5", what: "한 카드는 한 구획에만", url: "", breaks: "?broken=dup",
    run: async p => {
      const ids = await p.$$eval(".oitem", els => els.map(e => e.dataset.id));
      return new Set(ids).size === ids.length;
    } },
  { id: "D6", what: "못 읽은 것과 0건이 다른 모양", url: "?channel=unreadable",
    breaks: "?channel=unreadable&broken=zeroread",
    run: async p => !!(await p.$("[data-unreadable]")) },
  { id: "D7", what: "🔴 색을 지워도 구획·상태가 읽힌다", url: "", breaks: "?broken=noword",
    run: async p => {
      // accent 를 무채색으로 바꾼다 — 색 채널을 실제로 없애고 잰다
      await p.evaluate(() => document.documentElement.style.setProperty("--accent", "#6b7280"));
      const heads = await p.$$eval("[data-zone-head]", e => e.map(x => x.textContent.trim()));
      const WORDS = ["미접수", "확인 필요", "답 필요", "진행", "접수", "완료", "사외 대기", "끝나야"];
      const cards = await p.$$eval(".oitem", e => e.map(x => x.textContent));
      // 모든 구획에 제목이 있고, 완료 구획 밖의 카드는 전부 낱말을 갖는다
      const bodied = await p.$$eval(".oitem:not(.done)", e => e.map(x => x.textContent));
      return heads.length >= 4 && cards.length > 0 &&
             bodied.every(t => WORDS.some(w => t.includes(w)));
    } },
  { id: "D8", what: "blocked_on 이 구획을 이긴다", url: "", breaks: "?broken=noblock",
    run: async p => {
      const z = await p.$$eval(".oitem", e => e.map(x => [x.dataset.id, x.dataset.zone]));
      const m = Object.fromEntries(z);
      return m["i9"] === "mine" && m["i10"] === "wait" && m["i11"] === "wait";
    } },
  { id: "D10", what: "참조가 닫히면 「풀림」이 뜨고 우리 차례로 간다", url: "", breaks: "?broken=nofreed",
    run: async p => {
      const t = await p.$eval('.oitem[data-id="i13"]', e => e.textContent + "|" + e.dataset.zone);
      return t.includes("풀림") && t.includes("표식이 남아 있다") && t.endsWith("|ours");
    } },
  { id: "D11", what: "안 닫힌 참조는 「풀림」이라 안 한다", url: "", breaks: "?broken=freedalways",
    run: async p => {
      const t = await p.$eval('.oitem[data-id="i10"]', e => e.textContent + "|" + e.dataset.zone);
      return !t.includes("풀림") && t.endsWith("|wait");
    } },
  { id: "D12", what: "참조를 못 찾으면 모른다고 말한다", url: "", breaks: "?broken=freedunknown",
    run: async p => {
      const t = await p.$eval('.oitem[data-id="i14"]', e => e.textContent + "|" + e.dataset.zone);
      return t.includes("못 찾았다") && !t.includes("풀림") && t.endsWith("|wait");
    } },
  { id: "D13", what: "relay_note 는 귀속을 달고 나온다(크기로 안 낮춘다)", url: "", breaks: "?broken=norelay",
    run: async p => {
      const el = await p.$('[data-note="1"]');
      if (!el) return false;
      const txt = await el.textContent();
      const fs = await el.evaluate(e => getComputedStyle(e).fontSize);
      const sib = await p.$eval('[data-relay="1"] .owhy', e => getComputedStyle(e).fontSize);
      return txt.startsWith("PM 이 적음:") && fs === sib;   // 같은 급 + 귀속으로 가른다
    } },
  { id: "D14", what: "순환 막힘이 「아무도 못 푼다」로 뜬다", url: "", breaks: "?broken=nocycle",
    run: async p => {
      const t = await p.$eval('.oitem[data-id="i20"]', e => e.textContent + "|" + e.dataset.zone);
      return t.includes("서로 기다림") && t.includes("아무도 못 푼다") &&
             t.includes("#i20 → #i21 → #i20") && t.endsWith("|ours");
    } },
  { id: "D15", what: "순환이 아니면 그 문구가 안 뜬다", url: "", breaks: "?broken=cyclealways",
    run: async p => {
      const t = await p.$eval('.oitem[data-id="i11"]', e => e.textContent + "|" + e.dataset.zone);
      return !t.includes("서로 기다림") && t.endsWith("|wait");
    } },
  { id: "D17", what: "수선이 맨 앞에 온다", url: "", breaks: "?broken=nosort",
    run: async p => {
      const ids = await p.$$eval('.oitem[data-zone="ours"]', e => e.map(x => x.dataset.id));
      const FIX = ["i13", "i20", "i21"];
      const rest = ids.filter(x => !FIX.includes(x));
      return FIX.every(x => ids.includes(x)) && rest.length > 0 &&
             Math.max(...FIX.map(x => ids.indexOf(x))) < Math.min(...rest.map(x => ids.indexOf(x)));
    } },
  { id: "D18", what: "🔴 안 끝난 구획은 접히지 않는다", url: "", breaks: "?broken=foldours",
    run: async p => !(await p.$('[data-more="ours"]')) &&
                    (await p.$$('.oitem[data-zone="ours"]')).length >= 8 },
  { id: "D19", what: "완료는 「그 외 n건」이라 안 한다", url: "", breaks: "?broken=morewording",
    run: async p => {
      const t = await p.$eval('[data-note-done="1"]', e => e.textContent);
      return t.includes("안 싣는다") && !t.includes("그 외");
    } },
  { id: "D9", what: "partial 은 구획을 안 만든다", url: "?channel=partial-owner", breaks: "?channel=partial-owner&broken=partialzone",
    run: async p => {
      const heads = (await p.$$('[data-zone-head]')).length;
      const txt = await p.textContent("#panel");
      return heads === 0 && txt.includes("못 읽었다");
    } },
];

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 520, height: 1200 } });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  /* 🔴 **판정문이 한글 리터럴이다**(`t.includes("풀림")`). 시안이 ko 전용이라 지금은 참이다.
   * 그런데 시안에 i18n 이 붙으면 **판정문이 먼저 조용히 멀어 버린다** — design2 의 C11 이
   * 그 실물이었다(접두사가 en 에서 빈 문자열이 되어 **어떤 행도 못 보게** 됐다).
   * ⇒ **그날이 오면 초록이 아니라 「못 쟀음」이 나오게 막아 둔다.** 미루되 조용히 안 썩는다. */
  await page.goto(FILE); await page.waitForTimeout(60);
  const lang = await page.evaluate(() => document.documentElement.lang || "");
  if (lang !== "ko") {
    console.log(`시안 언어가 ${JSON.stringify(lang)} 다 — 판정문은 한글 리터럴이라 못 잰다.\n` +
      `  ⇒ data-* 훅으로 옮겨야 한다. 훅과 활자는 **한 값에서 같이 렌더**한다(design2 조건).`);
    await b.close(); process.exit(2);
  }

  const rows = [];
  const baseHtml = {};
  for (const c of CHECKS) {
    await page.goto(FILE + c.url); await page.waitForTimeout(60);
    let green = false, greenErr = null;
    baseHtml[c.id] = await page.$eval("#panel", e => e.innerHTML);   // 변이 전 화면을 찍어 둔다
    try { green = await c.run(page); } catch (e) { greenErr = e.message; }
    let red = null, noop = false;
    if (c.breaks) {
      await page.goto(FILE + c.breaks); await page.waitForTimeout(60);
      /* 🔴 **변이가 실제로 화면을 바꿨나**부터 본다 (design2 2026-09-11).
       * 변이가 아무것도 안 바꾸는데 검사가 실패하면 그 빨강은 **다른 이유로 난 것**이고,
       * 변이가 아무것도 안 바꾸는데 검사가 통과하면 **눈이 없는 것**이다.
       * 어느 쪽이든 「빨강 확인」으로 세면 안 된다 — design2 의 C23 이 그 자리였다
       * (변이가 한글 리터럴 치환이라 화면이 en 이면 아무것도 안 바뀌었다). */
      const brokenHtml = await page.$eval("#panel", e => e.innerHTML);
      noop = brokenHtml === baseHtml[c.id];
      try { red = !(await c.run(page)); } catch (e) { red = true; }   // 깨진 판에서 예외도 빨강이다
    }
    rows.push({ ...c, green, greenErr, red, noop });
  }
  const W = Math.max(...rows.map(r => r.what.length));
  console.log(`시안 ${FILE}\n`);
  for (const r of rows) {
    const g = r.greenErr ? `오류(${r.greenErr})` : (r.green ? "통과" : "실패");
    const e = r.breaks === null ? "빨강 못 만듦(수동)"
      : (r.noop ? "🔴 변이 무효(화면이 안 바뀐다)" : (r.red ? "빨강 확인" : "🔴 눈 없음"));
    console.log(`  ${r.id}  ${r.what.padEnd(W)}   ${g.padEnd(8)}  ${e}`);
  }
  const bad = rows.filter(r => !r.green || r.greenErr);
  const blind = rows.filter(r => r.breaks && (!r.red || r.noop));
  console.log(`\n통과 ${rows.length - bad.length}/${rows.length} · 빨강 확인 ${rows.filter(r => r.red).length}/${rows.filter(r => r.breaks).length}`);
  if (errs.length) console.log("RUNTIME ERRORS:", errs.slice(0, 3));
  if (blind.length) console.log("🔴 눈 없는 검사:",
    blind.map(r => r.id + (r.noop ? "(변이 무효)" : "")).join(", ") + " — 초록으로 안 센다");
  if (bad.length) console.log("FAIL:", bad.map(r => `${r.id} ${r.what}`).join(" · "));
  else if (!blind.length) console.log("PASS");
  await b.close();
  process.exit(bad.length ? 1 : blind.length ? 2 : 0);
})();
