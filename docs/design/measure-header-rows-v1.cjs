// 헤더가 좁은 폭에서 몇 줄이 되나 — 「헤더 56px」(visual-grammar §1) 과 실제를 맞댄다.
//
// 왜 이 리그가 따로 있나. dev 의 `chip-visible.cjs` 는 **경보 칩이 보이나**를 잰다(덮임 5점).
// 여기서 물을 것은 다른 것이다 — **헤더가 늘어난 몫 중 경보 칩의 몫이 얼마인가.** 「칩 없는 평시」와
// 맞대야 답이 나온다. 평시를 안 재면 늘어난 높이가 통째로 칩 탓으로 읽힌다(실제로 그렇게 읽혔다 —
// 390 en 은 칩이 없어도 이미 4줄이었고 칩 몫은 0 이다).
//
// **끊는 폭을 고르던 비교(cand-a ≤480 / cand-b ≤680)는 끝났다** — ≤680 이 규격 §6-1 [결정-5] 로
// 채택돼 `office.html` 에 들어갔다(`66272c6`). 그래서 이 리그는 이제 **지금 화면 하나만** 잰다.
// 후보를 덧씌우면 채택된 미디어 쿼리 위에 같은 규칙이 두 번 얹혀 무엇을 재는지 모르게 된다.
// 후보들의 수는 규격 §6-1 표에 남아 있다.
//
// 재는 것(폭·언어·상태의 곱):
//   - 헤더 높이, **줄 수**(헤더 직계 자식 + `.chips` 안의 칩 하나하나를 **세로로 겹치는 묶음**으로
//     묶어 센다 — 윗변으로 세면 안 된다, 아래 `rowsOut` 의 🔴 주석)
//   - 첫 방 카드 머리(`.room .head`)의 윗변 — 헤더가 밀어낸 만큼 방이 내려간다
//   - 경보 칩 5점 덮임(dev 와 같은 방법 — 배치가 바뀌어도 안 덮이나)
//   - 가로 스크롤(`scrollWidth > innerWidth`)
//
// 상태 둘은 **픽스처 파일을 바꿔 만든다**(화면 판정을 리그가 다시 짜지 않는다):
//   alert = 어제 것(09:45 넘김) → 칩 뜸 / quiet = 오늘 것 → 칩 없음
//
// 실행(수집기를 WSL 에서 **자기 포트**로 먼저 띄운다 — 남이 쓰는 포트에 얹지 않는다):
//   tools/run-collector.sh --port <내 포트>   (`OPENFLOOR_RUNTIME_DIR` 도 내 것으로)
//   cmd.exe /c "set NODE_PATH=C:\dev\ai-team-office\node_modules&& set PM_BASE=http://localhost:<내 포트>&&
//               set PM_FIX=<픽스처 경로(Windows·WSL 에서도 보이는 자리)>&& node docs\design\measure-header-rows-v1.cjs"
// ⚠ 종료 코드가 아니라 `_out/header-rows/result.json`·`verdict.json` 의 수로 본다(cmd `/c` 가 0 으로 뭉갠다).
// ⚠ 캡처는 390·600 의 **헤더 위 200px 만** 자른다(`_out/` 은 gitignore). 수는 「몇 px 인가」만 말하고
//    「바로 읽히나」는 안 말해서 눈으로도 본다 — 화면 나머지엔 실제 팀 활동이 있으니 안 찍는다.
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");

const BASE = process.env.PM_BASE || "http://localhost:8791";
const FIX = process.env.PM_FIX;
if (!FIX) { console.error("BROKEN PM_FIX 미지정 — 픽스처 경로가 없으면 상태를 못 만든다"); process.exit(2); }
const OUT = path.join(__dirname, "_out", "header-rows");
fs.mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 981, 800, 700, 600, 480, 390];
const LANGS = ["ko", "en"];
const STATES = {
  // 어제 것 + 지금 13:00 → 「오늘 안 돎」 경보
  alert: { date: "2026-09-22", status: "active", updated: "2026-09-22 09:33:02",
           report: "report-2026-09-22.md", probe_verdict: "초록", note: "" },
  // 오늘 것 → 평시(칩 없음)
  quiet: { date: "2026-09-23", status: "active", updated: "2026-09-23 09:33:02",
           report: "report-2026-09-23.md", probe_verdict: "초록", note: "" },
};

const rows = [];

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true })
    .catch(() => chromium.launch({ headless: true }));

  for (const state of Object.keys(STATES)) {
    fs.writeFileSync(FIX, JSON.stringify(STATES[state], null, 2), "utf8");
    {
      for (const lang of LANGS) for (const w of WIDTHS) {
        const ctx = await b.newContext({ viewport: { width: w, height: 800 },
          timezoneId: "Asia/Seoul", colorScheme: "dark",
          locale: lang === "ko" ? "ko-KR" : "en-US" });
        await ctx.addInitScript((l) => { try { localStorage.setItem("openfloor.lang", l); } catch (e) {} }, lang);
        const page = await ctx.newPage();
        await page.clock.setFixedTime(new Date("2026-09-23T13:00:00+09:00"));
        await page.goto(BASE + "/office.html", { waitUntil: "load" });
        if (state === "alert") await page.waitForSelector("#chips [data-pm]", { timeout: 10000 }).catch(() => {});
        await page.waitForSelector(".room .head", { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(350);

        rows.push(Object.assign({ state, lang, w }, await page.evaluate(() => {
          const hdr = document.querySelector("header");
          const hr = hdr.getBoundingClientRect();
          // 줄 = **세로로 겹치는 묶음**. 🔴 서로 다른 윗변으로 세면 안 된다 — `align-items:center`
          // 라 한 줄 위의 타이틀(18px)·칩(24px)·시계(16px)·언어(22px) 가 **전부 다른 top** 을 갖는다
          // (1440 한 줄짜리 헤더가 「3줄」로 나왔다). 띠가 겹치는지로 묶는다.
          const items = [];
          for (const el of hdr.children) {
            if (el.classList && el.classList.contains("chips")) { for (const c of el.children) items.push(c); }
            else items.push(el);
          }
          const bands = items.filter(el => el.getClientRects().length)
            .map(el => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom }; })
            .sort((a, b) => a.t - b.t);
          const rowsOut = [];
          for (const bd of bands) {
            const cur = rowsOut[rowsOut.length - 1];
            if (cur && bd.t < cur.b - 1) { cur.b = Math.max(cur.b, bd.b); }   // 겹친다 → 같은 줄
            else rowsOut.push({ t: bd.t, b: bd.b });
          }
          const tops = rowsOut.map(r => Math.round(r.t));
          const chip = document.querySelector("#chips [data-pm]");
          let chipSeen = null;
          if (chip) {
            const r = chip.getBoundingClientRect();
            const pts = [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3],
                         [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3],
                         [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
            let mine = 0, off = 0; const covered = [];
            for (const [x, y] of pts) {
              if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) { off++; continue; }
              const el = document.elementFromPoint(x, y);
              if (el && (el === chip || chip.contains(el))) mine++;
              else covered.push(el ? (el.id || el.className || el.tagName) : "null");
            }
            chipSeen = { pts: pts.length, mine, off, covered,
                         inViewport: r.top >= 0 && r.bottom <= innerHeight,
                         belowHeader: Math.round(r.bottom - hr.bottom) };
          }
          const head = document.querySelector(".room .head");
          return {
            headerH: Math.round(hr.height),
            hdrRows: tops.length,
            rowTops: tops,
            roomHeadTop: head ? Math.round(head.getBoundingClientRect().top) : null,
            roomHeadInView: head ? head.getBoundingClientRect().bottom <= innerHeight : null,
            hScroll: document.documentElement.scrollWidth > innerWidth,
            chip: chipSeen,
          };
        })));
        // **눈으로도 본다** — 수는 「몇 px 인가」만 말하고 「바로 읽히나」는 안 말한다.
        if (state === "alert" && (w === 390 || w === 600))
          await page.screenshot({ path: path.join(OUT, `now-${w}-${lang}.png`),
                                  clip: { x: 0, y: 0, width: w, height: 200 } });
        await ctx.close();
      }
    }
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(rows, null, 1), "utf8");

  for (const r of rows)
    console.log(`${r.state} ${r.lang} w=${r.w} 헤더 ${r.headerH}px ${r.hdrRows}줄 ` +
      `방머리 y=${r.roomHeadTop} 첫화면=${r.roomHeadInView} 가로스크롤=${r.hScroll} ` +
      (r.chip ? `칩 ${r.chip.mine}/${r.chip.pts} 밖 ${r.chip.off} ${r.chip.covered.join(",")}` : "칩없음"));

  // 🔴 줄 세기 자기검사 — 1440 은 눈으로 **한 줄**이다. 여기서 2 이상이 나오면 재는 쪽이 깨진 것이고
  //    아래 줄 수는 전부 무정보다(이 리그의 첫 판이 실제로 「3줄」을 냈다).
  const wide = rows.filter(r => r.w === 1440);
  const badMetric = wide.filter(r => r.hdrRows !== 1);
  console.log(`SELFTEST 줄세기 1440: ${wide.length - badMetric.length}/${wide.length} 가 1줄 ` +
              `${badMetric.length ? "— 깨졌다, 줄 수 읽지 마라" : "OK"}`);

  // 총계 — **바탕·합계·차 세 칸.** 「경보가 헤더를 늘렸다」는 바탕(평시)을 같이 적어야 몫이 된다.
  const pick = (s, l, w) => rows.find(r => r.state === s && r.lang === l && r.w === w);
  for (const l of LANGS) for (const w of WIDTHS) {
    const q = pick("quiet", l, w), a = pick("alert", l, w);
    console.log(`Δ ${l} w=${w}: 평시 ${q.headerH}(${q.hdrRows}줄) → 경보 ${a.headerH}(${a.hdrRows}줄) ` +
      `= 칩 몫 +${a.headerH - q.headerH}px`);
  }

  // ── 판정 (design 2026-09-23) ────────────────────────────────────────────────
  // 「헤더 56px」은 좁은 폭에서 지킬 수 없는 수다(칩 없이도 390en 이 129px 이었다). 그래서 재는 것을
  // **높이 상수에서 읽히는 조건으로** 바꾼다. 넷 다 **빨강을 먼저 확인했다** — 고치기 전 판(`419c119`)
  // 에서 빨강 8(줄 수 5 · 언어 3), ≤480 에서 끊는 안이 빨강 2, 채택안이 0. 안 나는 검사를 붙이면
  // 초록이 무정보다([[test-must-be-able-to-fail]]). 그 수는 규격 §6-1 에 남아 있다.
  const LIMIT = (w) => (w >= 981 ? 1 : w >= 700 ? 2 : 3);   // 폭대별 헤더 줄 수 상한
  const judge = () => {
    const set = rows;
    const bad = [];
    for (const r of set) {
      if (r.hScroll) bad.push(`${r.state}/${r.lang}/${r.w} 가로스크롤`);
      if (r.roomHeadInView === false) bad.push(`${r.state}/${r.lang}/${r.w} 첫 방 머리가 첫 화면 밖`);
      if (r.hdrRows > LIMIT(r.w)) bad.push(`${r.state}/${r.lang}/${r.w} 헤더 ${r.hdrRows}줄 > ${LIMIT(r.w)}`);
      if (r.chip && r.chip.inViewport === false) bad.push(`${r.state}/${r.lang}/${r.w} 경보 칩 첫 화면 밖`);
    }
    // 언어 불변 — 같은 폭·같은 상태에서 ko·en 헤더 높이가 같아야 한다(칩 띠가 통째로 내려가면 같아진다)
    for (const st of Object.keys(STATES)) for (const w of WIDTHS.filter(x => x <= 680)) {
      const k = set.find(r => r.state === st && r.lang === "ko" && r.w === w);
      const e = set.find(r => r.state === st && r.lang === "en" && r.w === w);
      if (k && e && k.headerH !== e.headerH) bad.push(`${st}/${w} 언어로 헤더가 ${Math.abs(k.headerH - e.headerH)}px 갈린다(ko ${k.headerH} / en ${e.headerH})`);
    }
    return bad;
  };
  // 🔴 **늘 빨강인 검사는 경고가 아니라 소음이다.** 받아들인 잔여는 **사유와 함께** 적고 그 밖의
  //    빨강만 판정에 센다 — 목록에 없는 빨강이 뜨는 날이 진짜다([[expected-state-not-a-warning]]).
  //
  // 🔴 **배치 이름이 아니라 「그 줄 그대로」로 건다.** 처음엔 `{ "cand-b": {...} }` 로 배치에 걸어
  //    뒀는데, 채택안이 `office.html` 에 들어가 **그 배치의 이름이 `as-is` 가 되자 같은 조건이
  //    빨강으로 돌아왔다**(dev 2026-09-23). 조건은 그대로인데 이름만 바뀐 것이다.
  // 🔴 **수까지 통째로 맞춘다**(`startsWith` 아님). 잔여의 **크기가 달라지면 그건 새 사실**이라
  //    빨강으로 나와야 한다 — 접두어로 걸면 32px 이 100px 이 돼도 조용하다.
  const ACCEPTED = [
    { line: "quiet/390 언어로 헤더가 32px 갈린다(ko 73 / en 105)",
      why: "평시 390en 은 요약 칩 넷이 두 줄이 된다 — PM 경보 칩이 만든 것이 아니다(경보 칩이 없는 " +
           "상태에서 나는 차이다). ≤680 칩 띠 내리기 전에는 ko 97 / en 129 였고, 들어간 뒤 둘 다 " +
           "24px 내려가 ko 73 / en 105 — **차이 32px 는 그대로**다. 요약 칩이 하나 늘면 경보 상태로 옮아붙는다" },
  ];
  const bad = judge();
  const known = bad.filter(b => ACCEPTED.some(a => a.line === b));
  const fresh = bad.filter(b => !known.includes(b));
  // 사라진 잔여도 본다 — 안 보면 허용 목록이 썩는다(고쳐졌는데 계속 「알고 있다」고 적혀 있다).
  const stale = ACCEPTED.filter(a => !bad.includes(a.line)).map(a => a.line);
  console.log(`\nJUDGE 지금 판: ${fresh.length ? "빨강 " + fresh.length : "초록"}` +
              `${known.length ? ` · 받아들인 잔여 ${known.length}` : ""}` +
              `${stale.length ? ` · 걷을 것 ${stale.length}` : ""}`);
  for (const b of fresh) console.log(`  - ${b}`);
  for (const b of known) console.log(`  ~ (잔여) ${b}`);
  for (const b of stale) console.log(`  ! (안 뜸 — 허용 목록에서 걷어라) ${b}`);
  fs.writeFileSync(path.join(OUT, "verdict.json"),
                   JSON.stringify({ fresh, known, stale, accepted: ACCEPTED }, null, 1), "utf8");

})().catch(e => { console.error("BROKEN", e); process.exit(2); });
