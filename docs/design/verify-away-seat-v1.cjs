// 빈 의자 검사 (QA F7 「빈 의자 겹침」, design room-structure-v2 §226)
//
// 재는 것: **방문으로 자리를 뜬 사람의 원래 자리에 빈 의자가 남는가.**
// 회의 쪽 빈 의자는 이미 렌더 루프가 그린다. 방문은 state 에 없는 화면 이벤트라
// 렌더 루프가 「누가 나가 있는지」를 모른다 — 그래서 여기가 비어 있었다.
//
// ⚠ 이 검사는 **빨강을 낼 수 있어야 한다.** `--old` 로 돌리면 route 로 HEAD 버전
// office.html 을 끼워 넣어 같은 절차를 밟는다. 거기서 통과가 나오면 검사에 눈이 없다.
// 원본 파일은 건드리지 않는다(공유 워크트리).
//
// 2026-09-10 개정 — 세 가지가 틀려 있었다:
//  ① **정지 캡처로 움직이는 것을 판정했다.** 방문 중 한 순간(2.5초)만 봤다. 방문이
//     **일찍 끝나면**(상대가 방을 뜨는 취소) 그 순간엔 의자가 없고, 검사는 그걸
//     「자리가 그냥 사라진다」는 결함으로 읽는다 — **취소된 표본**과 **진짜 결함**이
//     같은 빨강이 된다(불변식 45). ⇒ 100ms 로 전 구간을 훑고,
//     **한 번도 없었나 / 있다가 일찍 사라졌나**를 가른다. 후자는 FAIL 이 아니라 **못 쟀음**이다.
//  ② **낡은 좌표를 기준으로 삼았다.** 발동 시점 `home` 과 대조했는데, office.html 은
//     `c.__seat` 로 매 렌더 의자를 옮긴다 — 방문 중 격자가 움직이면 의자는 따라가고
//     검사만 옛 자리를 본다(불변식 39, 내 도구에 같은 결함이 있었다).
//     ⇒ 매 표본마다 `__slotXY` 로 **그 순간의 자리를 렌더와 같은 방식으로 다시 계산**한다.
//  ③ **빨강이 흘러갔다.** dev 가 1회 실패를 봤는데 판정 줄만 grep 해 문구를 잃었다
//     (불변식 40). ⇒ 위반이면 `_out/` 에 전량을 남긴다. HEAD 도 같이 찍는다.
//
// 실행:
//   powershell.exe -NoProfile -Command '$env:NODE_PATH="C:\Users\<홈>\work\webapp\node_modules"; node <이 파일>'
//   (WSL 쪽엔 chromium 이 없다. Windows 캐시에 chromium-1234 가 있어 그쪽 node 로 돈다)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

/* 무엇을 쟀는지에 판(HEAD)이 들어간다. git 명령에 안 기대고 .git 을 직접 읽는다 */
function headStamp(repo) {
  try {
    const h = fs.readFileSync(path.join(repo, ".git", "HEAD"), "utf8").trim();
    const sha = h.startsWith("ref:")
      ? fs.readFileSync(path.join(repo, ".git", h.slice(5).trim()), "utf8").trim() : h;
    return sha.slice(0, 7);
  } catch (e) { return "HEAD?"; }
}
const HEAD = headStamp(path.resolve(__dirname, "..", ".."));

const OLD = process.argv.includes("--old");
const OLD_HTML = process.argv[process.argv.indexOf("--old") + 1] || "";
const TOL = 6;                 // 의자 좌표 허용 오차(px)
const SAMPLE = 100;            // 표본 간격(ms)
const DURING = 5000;           // 방문 중 관측 구간 — 수명 6.5초 안쪽
const AFTER = 4500;            // 복귀 뒤 관측

(async () => {
  const url = "http://localhost:8788/office.html";
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1200 }, deviceScaleFactor: 1 });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));

  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page.goto(url);
  await page.waitForTimeout(4000);          // 첫 렌더 + 자리 안정
  console.log(`잰 판 HEAD ${HEAD} · ${new Date().toTimeString().slice(0, 8)} · ${OLD ? "OLD(" + OLD_HTML + ")" : "NEW"}`);

  // ⚠ 모집단은 **이 검사가 발동시킨 방문의 빈 의자**다. 라이브 방문이 동시에 돌고
  // 있어 남의 빈 의자가 화면에 이미 있다 — 같이 세면 「발동 전 2개」 같은 거짓 빨강이 난다.
  // 빈 의자 title 이 `<방문자> — <상대> 에게 감` 이라 이름으로 가르고,
  // 발동 전에 있던 것은 제목 집합으로 빼 둔다.
  const preTitles = await page.evaluate(() =>
    [...document.querySelectorAll(".away.visit")].map(e => e.title));

  // 화면이 쓰는 수를 그대로 읽는다 — 방문이 **어떻게** 끝났는지는 여기에 있다.
  // 의자가 사라진 것만 보면 「취소」와 「완료」가 같은 모양이다.
  const statsBefore = await page.evaluate(() => window.__visitStats ? window.__visitStats() : null);

  const fired = await page.evaluate(() =>
    window.__forceVisit ? window.__forceVisit() : { ok: false, why: "__forceVisit 없음" });
  if (!fired.ok) { console.log("DID NOT FIRE:", JSON.stringify(fired)); await b.close(); process.exit(2); }

  /* 전 구간 표본기. 페이지 안에서 돈다 — 표본마다
   *   (1) 이 방문의 빈 의자가 몇 개인가 · 어디 있나
   *   (2) **그 순간** 방문자의 자리는 어디인가(렌더와 같은 계산)
   * 를 같이 찍는다. 둘을 같은 표본에서 읽어야 대조가 성립한다. */
  const startSampler = ([name, pre, ms]) => {
    window.__awayLog = [];
    const t0 = performance.now();
    const seatNow = () => {
      const s = window.__state;
      const mem = s && s.members.find(m => m.name === name);
      if (!mem || !mem.room || !window.__slotXY) return null;
      const zoneEl = document.querySelector(`.room[data-room="${CSS.escape(mem.room)}"]`);
      if (!zoneEl) return null;
      const peers = s.members.filter(p => p.room === mem.room && p.status !== "offline")
        .sort((a, c) => a.name.localeCompare(c.name));
      const idx = peers.findIndex(p => p.name === name);
      return idx < 0 ? null : window.__slotXY(zoneEl, idx, peers.length);
    };
    window.__awayTimer = setInterval(() => {
      const els = [...document.querySelectorAll(".away.visit")]
        .filter(e => (e.title || "").startsWith(name + " —") && !pre.includes(e.title));
      const e = els[0];
      let chair = null;
      if (e) {
        const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(e.style.transform || "");
        if (m) chair = { x: +m[1], y: +m[2] };
      }
      const seat = seatNow();
      window.__awayLog.push({ t: Math.round(performance.now() - t0), n: els.length, chair, seat });
    }, ms);
  };
  await page.evaluate(startSampler, [fired.from, preTitles, SAMPLE]);

  /* 자기검사 — 좌표 축이 빨강을 낼 수 있는지 본다(불변식 23).
   * ⚠ 이 축은 **의자를 놓는 계산과 검사가 같은 함수**(`__slotXY`)라 평시 dx·dy 가 정확히 0 이다.
   * 0 이 늘 나오는 축은 「맞다」가 아니라 **「아무것도 안 재고 있을 수 있다」**이다.
   * ⇒ 의자를 실제로 밀어 보고 검사가 그걸 잡는지 확인한다. 다음 렌더가 되돌리므로
   *    잡히는 표본은 몇 개뿐인데, **몇 개면 충분하다** — 이 축은 한 표본만 어긋나도 빨강이다. */
  let cancelHook = null;
  const DRIFT = Number(process.env.AWAY_FORCE_DRIFT || 0);
  if (DRIFT) {
    await page.waitForTimeout(1200);
    await page.evaluate(([name, pre, d]) => {
      const e = [...document.querySelectorAll(".away.visit")]
        .find(x => (x.title || "").startsWith(name + " —") && !pre.includes(x.title));
      if (!e) return;
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(e.style.transform || "");
      if (m) e.style.transform = `translate(${+m[1] + d}px,${+m[2]}px)`;
    }, [fired.from, preTitles, DRIFT]);
    await page.waitForTimeout(DURING - 1200);
  } else if (process.env.AWAY_FORCE_CANCEL) {
    /* 자기검사 — 「일찍 사라졌다」를 **FAIL 이 아니라 못 쟀음**으로 가르는지 본다.
     * dev `c8b40d6` 의 `__forceHostLeave` 로 **진짜 취소**를 일으킨다. 의자 DOM 을
     * 지우는 것과 다른 질문이다 — 저쪽은 분류기만, 이쪽은 **화면이 쓰는 경로 그대로** 잰다.
     * ⚠ `visitors` 가 비면 취소는 안 난다. 그건 「취소가 안 났다」가 아니라
     *    **「조건이 안 섰다」**다 — 0 을 결함으로 안 읽는다(dev 가 훅 반환값에 박아 뒀다). */
    await page.waitForTimeout(1500);
    // 값이 "1" 이면 진짜 상대를, 이름이면 그 사람을 옮긴다 — 「조건이 안 서는」 실행도 만들 수 있다
    const host = process.env.AWAY_FORCE_CANCEL === "1" ? fired.to : process.env.AWAY_FORCE_CANCEL;
    cancelHook = await page.evaluate((h) =>
      window.__forceHostLeave ? window.__forceHostLeave(h)
                              : { ok: false, why: "__forceHostLeave 없음" }, host);
    await page.waitForTimeout(DURING - 1500);
  } else {
    await page.waitForTimeout(DURING);
  }
  const during = await page.evaluate(() => window.__awayLog.slice());
  await page.waitForTimeout(AFTER);
  const all = await page.evaluate(() => {
    clearInterval(window.__awayTimer);
    return window.__awayLog.slice();
  });
  const statsAfter = await page.evaluate(() => window.__visitStats ? window.__visitStats() : null);
  const d = (k) => (statsBefore && statsAfter) ? statsAfter[k] - statsBefore[k] : null;
  const delta = { started: d("started"), completed: d("completed"), cancelled: d("cancelled") };

  // ── 판정 ─────────────────────────────────────────────────────────
  // 「없었다」와 「있다가 사라졌다」를 가른다. 앞은 결함, 뒤는 표본이 끝난 것이다.
  const appeared = during.filter(s => s.n >= 1);
  const firstSeen = appeared.length ? appeared[0].t : null;
  const lastSeen = appeared.length ? appeared[appeared.length - 1].t : null;
  const afterTail = all.filter(s => s.t > lastSeen + 1500);           // 복귀 뒤 구간
  const ghost = afterTail.filter(s => s.n >= 1).length;

  const fails = [], unmeasured = [];
  /* 훅이 조건을 못 세웠으면 그 실행은 **결함 판정 자격이 없다.**
   * `visitors: []` 는 「취소가 안 났다」가 아니라 「취소를 낼 방문이 없었다」다. */
  if (cancelHook && (!cancelHook.ok || !cancelHook.willCancel))
    unmeasured.push(`취소 조건이 안 섰다 — ${JSON.stringify(cancelHook)}. 이 실행은 판정 안 한다`);
  if (!appeared.length) {
    fails.push(`방문 ${DURING}ms 내내 빈 의자 0개 — 자리가 그냥 사라진다`);
  } else if (lastSeen < DURING - SAMPLE * 3) {
    // 관측 구간이 끝나기 전에 의자가 사라졌다 = 방문이 일찍 끝났다(취소). 결함이 아니다.
    unmeasured.push(`빈 의자가 t=${firstSeen}~${lastSeen}ms 만 있었다 — 방문이 일찍 끝났다. ` +
                    (cancelHook ? `훅: ${JSON.stringify(cancelHook)} · ` : "") +
                    `이 구간 취소 ${delta.cancelled}건 · 완료 ${delta.completed}건` +
                    (delta.cancelled > 0 ? "(상대가 방을 떴다)" : "(취소가 안 늘었다 — 다른 이유다)") +
                    `. **이 표본으로는 못 잰다**`);
  }

  // 좌표는 **표본마다** 본다 — 한 순간만 맞고 나머지가 어긋나는 결함을 놓치지 않는다
  const offs = appeared.filter(s => s.chair && s.seat)
    .map(s => ({ t: s.t, dx: +(s.chair.x - s.seat.x).toFixed(1),
                          dy: +(s.chair.y - (s.seat.y + 66)).toFixed(1) }));
  const bad = offs.filter(o => Math.abs(o.dx) > TOL || Math.abs(o.dy) > TOL);
  if (appeared.length && !offs.length)
    unmeasured.push("자리를 한 표본도 다시 계산 못 했다 — 대조 불가(통과로 안 쓴다)");
  if (bad.length)
    fails.push(`빈 의자가 원래 자리에 없다 — ${bad.length}/${offs.length} 표본, ` +
               `최악 dx=${Math.max(...bad.map(o => Math.abs(o.dx)))} dy=${Math.max(...bad.map(o => Math.abs(o.dy)))} (첫 t=${bad[0].t}ms)`);
  if (ghost) fails.push(`복귀 후에도 빈 의자가 ${ghost} 표본 남음 — 유령이 쌓인다`);

  const out = {
    head: HEAD, at: new Date().toISOString(), mode: OLD ? "OLD(HEAD)" : "NEW",
    fired: { from: fired.from, to: fired.to, fromRoom: fired.fromRoom, toRoom: fired.toRoom },
    samples: { during: during.length, total: all.length, interval: SAMPLE },
    chair: { firstSeen, lastSeen, appearedSamples: appeared.length, ghostSamples: ghost },
    visitStatDelta: delta, cancelHook,
    offs: { checked: offs.length, over: bad.length,
            maxdx: offs.length ? Math.max(...offs.map(o => Math.abs(o.dx))) : null,
            maxdy: offs.length ? Math.max(...offs.map(o => Math.abs(o.dy))) : null },
    runtimeErrors: errs.length,
  };
  console.log(JSON.stringify(out, null, 1));
  if (errs.length) console.log("RUNTIME ERRORS:", errs.slice(0, 3));

  /* 위반이면 **그 자리에서 전량을 남긴다.** 간헐 결함은 다음 실행에 사라지고,
   * 판정 줄만 뽑아 보는 실행기에서는 화면 출력도 같이 사라진다(2026-09-10 dev 관측 1회). */
  if (fails.length || unmeasured.length) {
    try {
      const dir = path.join(__dirname, "_out");
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `away-seat-${HEAD}-${Date.now()}.json`);
      fs.writeFileSync(f, JSON.stringify({ ...out, fails, unmeasured, log: all }, null, 1));
      console.log(`상세를 남겼다 → ${f}`);
    } catch (e) { console.error("상세 기록 실패:", e.message); }
  }

  // ⚠ 「위반 없음」과 「못 쟀음」을 가른다(불변식 35). 못 쟀으면 초록이 아니다.
  if (fails.length) console.log("FAIL:\n  - " + fails.join("\n  - "));
  else if (unmeasured.length) console.log("못 쟀음(통과 아님):\n  - " + unmeasured.join("\n  - "));
  else console.log(`PASS — 빈 의자 ${appeared.length} 표본 · 좌표 ${offs.length} 표본 전부 ±${TOL}px 안 · 복귀 후 0`);
  await b.close();
  process.exit(fails.length ? 1 : unmeasured.length ? 2 : 0);
})();
