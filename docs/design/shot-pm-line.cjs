// PM 일일 리포트 한 줄 — 상태별 실측 · 캡처 · 변이 리그 (design `pm-report-line-v1.md` §6)
//
// 실제 경로로 돈다: **정본 자리(픽스처 파일) → 수집기 HTTP → 화면 판정 → DOM.** 판정을 리그가
// 다시 짜지 않는다 — 기대값은 **사람이 적은 표**이고, 화면이 낸 `data-pm` 과 글자를 그 표와 맞댄다.
//
// 실행(수집기는 WSL 쪽에서 먼저 띄운다 — 두 대를 **차례로**. 같이 띄우면 같은 out/ 을 서로 덮는다):
//   A) OPENFLOOR_PM_REPORT_FILE=<픽스처 WSL 경로> python3 collector/collector.py --serve 8797
//      cmd.exe /c "set NODE_PATH=%USERPROFILE%\work\webapp\node_modules&& set PM_PHASE=env&& node docs\design\shot-pm-line.cjs"
//   B) python3 collector/collector.py --serve 8796          (환경변수 없이)
//      cmd.exe /c "set NODE_PATH=...&& set PM_PHASE=unset&& node docs\design\shot-pm-line.cjs"
//
// ⚠ 종료 코드를 믿지 않는다 — cmd `/c "…"` 가 0 으로 뭉갠다. **결과 JSON 의 수**로 판정한다.
// ⚠ 캡처는 **그 줄·헤더만** 자른다. 화면 나머지엔 실제 팀 활동이 있다 — 저장소에 안 넣는다(`_out/` 은 gitignore).
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const PHASE = process.env.PM_PHASE || "env";
const BASE = PHASE === "unset" ? (process.env.PM_BASE_UNSET || "http://localhost:8796")
                               : (process.env.PM_BASE || "http://localhost:8797");
const FIX = process.env.PM_FIX || path.join(os.tmpdir(), "openfloor-pmline", "pm-report-latest.json");
const OUT = process.env.PM_OUT || path.join(__dirname, "_out", "pm-line");
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.dirname(FIX), { recursive: true });

// 픽스처는 **실값이 아니다** — 날짜·시각은 사건 모양만 흉내 낸다. 누출 표식 둘을 심는다.
const LEAK = ["LEAK-NOTE-7f3", "LEAK-VERDICT-9c1"];
const doc = (o) => JSON.stringify(Object.assign({ date: "2026-09-22", status: "active",
  updated: "2026-09-22 09:33:26", report: "report-2026-09-22.md", probe_verdict: "초록",
  note: LEAK[0] }, o), null, 2);

// 기대표 — **사람이 적은 값**이다. key 는 화면의 `data-pm`, chip 은 헤더 칩 유무, ko 는 줄에 있어야 할 글자.
// at 은 KST 로 적는다(+09:00). tz 두 벌(서울·UTC)로 **같은 기대**가 나와야 한다.
const CASES = [
  // 미설정 = 이 기능을 켜지 않은 설치 → 줄도 칩도 없어야 한다 (오너 2026-12-15, pm-report-line-v1 [결정-1] 개정)
  { id: "01-unset", phase: "unset", fix: null, at: "2026-09-22T13:00:00+09:00",
    key: "unset", chip: false, absent: true, ko: [] },
  { id: "02-nofile", fix: null, at: "2026-09-22T13:00:00+09:00",
    key: "nofile", chip: true, ko: ["상태 파일 없음"] },
  { id: "03-broken", fix: '{"date": "2026-09-22", "status": ', at: "2026-09-22T13:00:00+09:00",
    key: "unreadable", chip: true, ko: ["못 읽었다"] },
  { id: "04-missed-today", fix: doc({ date: "2026-09-21", updated: "2026-09-21 09:33:02",
    report: "report-2026-09-21.md" }), at: "2026-09-22T10:00:00+09:00",
    key: "missed", chip: true, ko: ["오늘 안 돎", "마지막 09-21"] },
  { id: "05-missed-4days", fix: doc({ date: "2026-09-16", updated: "2026-09-16 09:39:00",
    report: "report-2026-09-16.md" }), at: "2026-09-20T10:00:00+09:00",
    key: "missed", chip: true, ko: ["4일 안 돎", "마지막 09-16"] },
  { id: "06-before-due", fix: doc({ date: "2026-09-21", updated: "2026-09-21 09:33:02",
    report: "report-2026-09-21.md" }), at: "2026-09-22T08:00:00+09:00",
    key: "ok:green", chip: false, ko: ["어제", "도달 탐침 초록"] },
  { id: "07-running", fix: doc({ status: "running", updated: "2026-09-22 09:30:06",
    probe_verdict: "", note: LEAK[0] }), at: "2026-09-22T09:32:00+09:00",
    key: "running", chip: false, ko: ["시작", "도는 중"] },
  { id: "08-stalled", fix: doc({ status: "running", updated: "2026-09-22 09:30:06",
    probe_verdict: "" }), at: "2026-09-22T10:05:00+09:00",
    key: "stalled", chip: true, ko: ["돌다 멈춤"] },
  { id: "09-ok-green", fix: doc({}), at: "2026-09-22T13:00:00+09:00",
    key: "ok:green", chip: false, ko: ["오늘", "도달 탐침 초록", "report-2026-09-22.md"] },
  { id: "10-ok-red", fix: doc({ probe_verdict: "빨강 1" }), at: "2026-09-22T13:00:00+09:00",
    key: "ok:red", chip: false, ko: ["빨강 1"], bad: true },
  { id: "11-failed", fix: doc({ status: "failed", probe_verdict: "", note: LEAK[0] }),
    at: "2026-09-22T13:00:00+09:00", key: "failed", chip: true, ko: ["생성 실패"] },
  { id: "12-verdict-unknown", fix: doc({ probe_verdict: "빨강 2 " + LEAK[1] }),
    at: "2026-09-22T13:00:00+09:00", key: "ok:unknown", chip: false, ko: ["판정 형식 모름"], bad: true },
  { id: "13-verdict-empty", fix: doc({ probe_verdict: "" }), at: "2026-09-22T13:00:00+09:00",
    key: "ok:none", chip: false, ko: ["판정 없음"], bad: true },
  { id: "14-probe-unread", fix: doc({ probe_verdict: "못 읽었다" }), at: "2026-09-22T13:00:00+09:00",
    key: "ok:unread", chip: false, ko: ["도달 탐침 못 읽음"], bad: true },
  { id: "15-bad-filename", fix: doc({ report: "../" + LEAK[1] + ".md" }), at: "2026-09-22T13:00:00+09:00",
    key: "ok:green", chip: false, ko: ["도달 탐침 초록"] },
];

// 변이 — **이 리그가 빨강을 낼 수 있나.** 화면 원문 한 곳을 바꿔 서빙하고, 그 변이를 잡아야 할
// 사례를 돌린다. 기대: **그 사례가 빨강.** 치환 적중 수가 1 이 아니면 변이가 안 들어간 것 → BROKEN.
const MUTANTS = [
  { id: "M1-tz", why: "KST 대신 브라우저 시계로 날짜를 가른다", case: "04-missed-today", tz: "UTC",
    from: '{ timeZone: PM_TZ,\n    year:', to: '{\n    year:' },
  { id: "M2-due", why: "09:45 유예를 없앤다 — 매일 아침 빨강", case: "06-before-due", tz: "Asia/Seoul",
    from: "const PM_DUE_MIN = 9 * 60 + 45;", to: "const PM_DUE_MIN = 0;" },
  { id: "M3-stall", why: "멈춤 한도를 없앤다 — 죽은 스텁이 「도는 중」", case: "08-stalled", tz: "Asia/Seoul",
    from: "const PM_STALL_MS = 30 * 60 * 1000;", to: "const PM_STALL_MS = 1e15;" },
  { id: "M4-unset", why: "미설정 머리를 안 본다 — 「파일 없음」으로 뭉갠다", case: "01-unset", tz: "Asia/Seoul",
    from: 'res.headers.get("X-Openfloor-Unset") ? "unset" : "nofile"', to: '"nofile"' },
  { id: "M5-rawverdict", why: "모르는 판정을 원문으로 그린다 — 누출", case: "12-verdict-unknown", tz: "Asia/Seoul",
    from: ': v === "" ? "none" : "unknown";', to: ': v === "" ? "none" : v;' },
  { id: "M6-filewrap", why: "파일 이름 줄바꿈 막기를 뺀다 — 하이픈에서 두 동강", case: "09-ok-green", tz: "Asia/Seoul",
    from: ".pmline .pmfile{white-space:nowrap}", to: ".pmline .pmfile{}" },
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function writeFix(c){
  // 🔴 파괴는 검증 뒤 — 픽스처 파일 하나만 다룬다. 없애는 상태(404)는 지워서 만든다
  if (c.fix === null){ try { fs.unlinkSync(FIX); } catch (e) {} }
  else fs.writeFileSync(FIX, c.fix, "utf8");
}

// 대비 — 렌더된 색으로. 바탕은 body(불투명) — aside·header 에 자기 바탕이 없다(실측으로 확인해 적는다)
const CONTRAST = `(() => {
  // 🔴 riverview(2026-11-06) 부터 화면 색은 oklch 로 계산돼 나온다 — 숫자만 긁으면 L·C·H 를 R·G·B 로 읽어 **오류 없이 틀린 대비**가 났다(QA N5).
  //    rgb() 가 아니면 멈춘다. riverview 판 대비는 \`_out/riverview-2026-11-06/tokens_check.py\`(유리 × 최악 장면 배경 합성)가 잰다
  const rgb = s => { if (!/^rgba?\\(/.test(s || "")) throw new Error("shot-pm-line: 색 형식이 rgb() 가 아니다(" + s + ") — riverview 판에선 이 리그의 대비 칸을 못 쓴다(ui-v1 §8)");
    return (s.match(/[\\d.]+/g) || []).slice(0, 3).map(Number); };
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const cr = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return +((x + .05) / (y + .05)).toFixed(2); };
  return cr;
})()`;

async function measure(page, c){
  return page.evaluate((src) => {
    const cr = eval(src);
    const el = document.querySelector(".pmline");
    const chip = document.querySelector("#chips [data-pm]");
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const asideBg = getComputedStyle(document.getElementById("aside")).backgroundColor;
    let lines = 0;
    if (el){
      // 줄 수는 글자 노드 사각형의 윗변으로 센다(요소 박스로 세면 틀린다)
      const tops = new Set();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (w.nextNode()){
        const r = document.createRange(); r.selectNodeContents(w.currentNode);
        for (const q of r.getClientRects()) if (q.width > 0) tops.add(Math.round(q.top));
      }
      lines = tops.size;
    }
    const bad = el && el.querySelector("b.bad");
    const pf = el && el.querySelector(".pmfile");
    const r = el && el.getBoundingClientRect();
    const aside = document.getElementById("aside").getBoundingClientRect();
    return {
      present: !!el, key: el ? el.dataset.pm : null, cls: el ? el.className : null,
      text: el ? el.textContent : null, chip: chip ? chip.dataset.pm : null,
      fileRects: pf ? pf.getClientRects().length : 0,
      chipText: chip ? chip.textContent : null, lines,
      rect: r ? { top: Math.round(r.top + scrollY), h: Math.round(r.height), right: Math.round(r.right) } : null,
      asideRight: Math.round(aside.right),
      hscroll: document.documentElement.scrollWidth > innerWidth,
      color: el ? getComputedStyle(el).color : null, bodyBg, asideBg,
      crLine: el ? cr(getComputedStyle(el).color, bodyBg) : null,
      crBad: bad ? cr(getComputedStyle(bad).color, bodyBg) : null,
      crChip: chip ? cr(getComputedStyle(chip).color, bodyBg) : null,
    };
  }, CONTRAST);
}

function judge(c, m, lang){
  const why = [];
  if (c.absent){                       // 그리지 않아야 하는 경우 — 무엇이든 보이면 빨강
    if (m.present) why.push(`줄이 있다 (${m.key})`);
    if (m.chip) why.push(`칩이 있다 (${m.chip})`);
    return why;
  }
  if (!m.present) { why.push("줄이 없다"); return why; }
  if (m.key !== c.key) why.push(`key ${m.key} ≠ ${c.key}`);
  if (!!m.chip !== c.chip) why.push(`칩 ${m.chip ? "있음" : "없음"} ≠ ${c.chip ? "있음" : "없음"}`);
  if (m.chip && m.chip !== c.key.split(":")[0]) why.push(`칩 key ${m.chip}`);
  if (c.chip !== m.cls.includes("warn")) why.push(`줄 경보색 ${m.cls}`);
  if (lang === "ko") for (const s of c.ko) if (!m.text.includes(s)) why.push(`글자 「${s}」 없음`);
  for (const s of LEAK) if ((m.text + (m.chipText || "")).includes(s)) why.push(`🔴 누출 ${s}`);
  if (c.bad && m.crBad == null) why.push("판정 낱말 강조 없음");
  if (m.hscroll) why.push("가로 스크롤");
  if (m.fileRects > 1) why.push(`파일 이름이 ${m.fileRects} 조각`);
  return why;
}

async function load(browser, { tz, lang, theme = "dark", at, width = 1440, height = 900, mutant }){
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2,
    timezoneId: tz, colorScheme: theme, locale: lang === "ko" ? "ko-KR" : "en-US" });
  await ctx.addInitScript((l) => { try { localStorage.setItem("openfloor.lang", l); } catch (e) {} }, lang);
  const page = await ctx.newPage();
  let hits = null;
  if (mutant){
    await page.route("**/office.html", async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      hits = body.split(mutant.from).length - 1;
      await route.fulfill({ response: res, body: body.split(mutant.from).join(mutant.to) });
    });
  }
  await page.clock.setFixedTime(new Date(at));
  await page.goto(BASE + "/office.html", { waitUntil: "load" });
  await page.waitForSelector(".pmline", { timeout: 10000 }).catch(() => {});
  await sleep(300);
  return { ctx, page, hits: () => hits };
}

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const rows = [], muts = [], layout = [];
  const mine = CASES.filter(c => (c.phase || "env") === PHASE);
  for (const c of mine){
    writeFix(c); await sleep(150);
    for (const tz of ["Asia/Seoul", "UTC"]) for (const lang of ["ko", "en"]){
      const { ctx, page } = await load(b, { tz, lang, at: c.at });
      const m = await measure(page, c);
      const why = judge(c, m, lang);
      rows.push({ id: c.id, tz, lang, verdict: why.length ? "FAIL" : "PASS", why, m });
      if (tz === "Asia/Seoul"){
        const el = await page.$(".pmline");
        if (el) await el.screenshot({ path: path.join(OUT, `${c.id}.${lang}.dark.png`) });
        if (c.chip && lang === "ko"){
          const h = await page.$("header");
          if (h) await h.screenshot({ path: path.join(OUT, `${c.id}.header.${lang}.png`) });
        }
      }
      await ctx.close();
    }
    // 밝은 테마 한 벌 — 경보·판정 낱말 색이 밝은 바탕에서도 서는가
    const { ctx, page } = await load(b, { tz: "Asia/Seoul", lang: "ko", theme: "light", at: c.at });
    const m = await measure(page, c);
    rows.push({ id: c.id, tz: "Asia/Seoul", lang: "ko", theme: "light", verdict: judge(c, m, "ko").length ? "FAIL" : "PASS",
                why: judge(c, m, "ko"), m });
    const el = await page.$(".pmline");
    if (el) await el.screenshot({ path: path.join(OUT, `${c.id}.ko.light.png`) });
    await ctx.close();
  }

  // 변이
  for (const mu of MUTANTS){
    const c = CASES.find(x => x.id === mu.case);
    if ((c.phase || "env") !== PHASE) continue;
    writeFix(c); await sleep(150);
    const { ctx, page, hits } = await load(b, { tz: mu.tz, lang: "ko", at: c.at, mutant: mu });
    const m = await measure(page, c);
    const why = judge(c, m, "ko");
    const h = hits();
    muts.push({ id: mu.id, why: mu.why, hits: h,
                verdict: h !== 1 ? "BROKEN" : why.length ? "CAUGHT" : "MISSED", saw: why, key: m.key });
    await ctx.close();
  }

  // 헤더 폭 — 가장 긴 칩(en 「path not set」·「no status file」 계열)이 헤더를 넘치게 하나.
  // 같은 폭에서 칩 없는 판(초록)과 맞대 **내 칩이 만든 넘침인지** 가른다
  if (PHASE === "unset" || PHASE === "env"){
    const withChip = PHASE === "unset" ? CASES[0] : CASES.find(x => x.id === "02-nofile");
    const noChip = CASES.find(x => x.id === "09-ok-green");
    // unset 은 이제 칩이 없다 → 잴 넘침이 없다 (01-unset 은 absent 로 잰다)
    for (const cc of PHASE === "unset" ? [] : [withChip, noChip]){
      writeFix(cc); await sleep(150);
      for (const w of [1440, 1280, 1100, 981, 980, 800, 390]){
        const { ctx, page } = await load(b, { tz: "Asia/Seoul", lang: "en", at: cc.at, width: w, height: 800 });
        const r = await page.evaluate(() => {
          const h = document.querySelector("header"), hr = h.getBoundingClientRect();
          const kids = [...h.querySelectorAll("*")].map(e => e.getBoundingClientRect()).filter(q => q.width);
          const chips = document.getElementById("chips").getBoundingClientRect();
          const one = document.querySelector("#chips .chip");
          const pl = document.querySelector(".pmline");
          return { headerH: Math.round(hr.height), overBottom: Math.round(Math.max(...kids.map(q => q.bottom)) - hr.bottom),
                   overRight: Math.round(Math.max(...kids.map(q => q.right)) - hr.right),
                   chipRows: one ? Math.round(chips.height / one.getBoundingClientRect().height) : 0,
                   hscroll: document.documentElement.scrollWidth > innerWidth,
                   pmTop: pl ? Math.round(pl.getBoundingClientRect().top + scrollY) : null, vh: innerHeight };
        });
        layout.push({ case: cc.id, width: w, ...r });
        await ctx.close();
      }
    }
  }
  await b.close();

  const n = (v) => rows.filter(r => r.verdict === v).length;
  const res = { phase: PHASE, base: BASE, at: new Date().toISOString(),
                pass: n("PASS"), fail: n("FAIL"), rows, mutants: muts, layout };
  fs.writeFileSync(path.join(OUT, `result-${PHASE}.json`), JSON.stringify(res, null, 1), "utf8");
  for (const r of rows) console.log(`${r.verdict} ${r.id} ${r.tz} ${r.lang}${r.theme ? " " + r.theme : ""} ${r.m.key} ${r.why.join(" / ")}`);
  for (const m of muts) console.log(`${m.verdict} ${m.id} hits=${m.hits} key=${m.key} — ${m.saw.join(" / ")}`);
  for (const l of layout) console.log(`LAYOUT ${l.case} w=${l.width} headerH=${l.headerH} overBottom=${l.overBottom} overRight=${l.overRight} chipRows=${l.chipRows} hscroll=${l.hscroll} pmTop=${l.pmTop}/${l.vh}`);
  console.log(`RESULT phase=${PHASE} PASS ${res.pass} / FAIL ${res.fail} · 변이 CAUGHT ${muts.filter(m => m.verdict === "CAUGHT").length}/${muts.length}`);
})().catch(e => { console.error("BROKEN", e); process.exit(2); });
