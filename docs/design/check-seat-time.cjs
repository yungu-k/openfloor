/* 자리 배치 시간 축 검수 — 「앉은 사람이 카드 밖에 있는가」를 rAF 단위로 훑는다
 *
 * 왜 따로 있나: check-motion-live.cjs 의 seat-outside 는 **한 순간**을 잰다.
 * 2026-09-09 캡처에서 나온 결함은 3초를 버티는 정지 상태였는데도 정지 검사가
 * 못 잡았다 — 그 조건(방에 2명)이 잰 순간에 없었기 때문이다.
 * 그래서 이 검수기는 ① 시간으로 훑고 ② 조건을 **직접 만든다**.
 *
 * 사용: cmd.exe /c "set NODE_PATH=%USERPROFILE%\work\webapp\node_modules&& node check-seat-time.cjs [URL]"
 * 종료 코드: 0 통과 · 1 위반 · 2 자체 시험 실패
 *
 * ⚠ **지금 빨강인 두 가지는 2026-10-16 기준 이 판에서 이미 빨강이었다** — 새 수정을 의심하기 전에 먼저 본다.
 *   dev 가 같은 라이브 데이터에 판만 바꿔 끼우는 프록시(/out/* → 8788)로 `08609a2`·`27ae97a`·`4f231f8`
 *   셋을 재서 확인했다. 수치가 셋 다 같다:
 *   ⑥ 카드 밖 조형물 5종(`.plates`·`.plate`·`.pdoor`·`.B`·`.when`) — **v4 문패를 옛 규칙이 본다.**
 *      고칠 자리는 화면이 아니라 이 검사다(HANDOVER §6 「cjs 검사 갱신」 잔여).
 *   ⑧ 경계 가로지름 4건 — 전부 `walk=true`, 기획 오른 경계 293(몸통 260~296)·개발 왼 경계 333(몸통 299~335) 등
 *      **기획↔개발 사이 세로 통로의 문 통과 구간**이다. 걷는 사람 쪽 실제 결함이지 자세·자리 쪽이 아니다.
 *   🔴 이 두 줄을 「늘 뜨는 경고」로 읽고 넘기지 않는다 — 수치가 **그 좌표 그대로일 때만** 아는 빨강이다.
 *      수가 바뀌면 새 결함이다. 그리고 위의 「잰 판」은 **저장소 HEAD** 를 찍는데 라이브는
 *      `~/.cache/openfloor-run` 사본을 서빙하므로 둘이 다를 수 있다 — 판을 말하려면 사본 md5 를 같이 본다.
 */
const { chromium } = require("playwright");
const URL = process.argv[2] || "http://localhost:8788/office.html";
const path = require("path"), fs2 = require("fs");
/* 무엇을 쟀는지에 **판(HEAD)** 이 들어간다 — 측정 결과에 시각과 커밋을 같이 찍는다.
 * 2026-09-10: 6분 측정을 돌리는 동안 수정이 들어와, 끝난 뒤에야 「이전 판을 쟀다」는 걸 알았다.
 * git 명령에 안 기대고 .git 파일을 직접 읽는다(Windows node 에 git 이 없을 수 있다). */
function headStamp(repo) {
  try {
    const fsx = require("fs"), px = require("path");
    const h = fsx.readFileSync(px.join(repo, ".git", "HEAD"), "utf8").trim();
    const sha = h.startsWith("ref:")
      ? fsx.readFileSync(px.join(repo, ".git", h.slice(5).trim()), "utf8").trim()
      : h;
    return sha.slice(0, 7);
  } catch (e) { return "HEAD?"; }
}
const HEAD = headStamp(path.resolve(__dirname, "..", ".."));


/* 페이지 안에서 도는 샘플러 — rAF 마다 앉은 캐릭터 전원의 자리를 판정한다
 *
 * 판정 기준은 **「발이 어느 바닥 밴드(.floorzone) 위에 있는가」**다.
 * 「어느 카드엔가 들어 있다」로 재면 안 된다 — 카드는 세로로 맞붙어 있어서 자리가 한 칸
 * 밀리면 **윗방 카드 안**에 들어가고, 그게 통과로 나온다. 반대로 소속(state 의 room)으로
 * 재도 안 된다 — 회의·방문은 제 방을 떠나 있는 것이 정상이라 전부 거짓 빨강이 된다.
 * 바닥 밴드는 **그려진 요소**이고, 사람은 바닥을 딛고 선다. 구현이 좌표를 어떻게 계산하든
 * 이 관계는 성립해야 한다 — 그래서 dev 의 좌표 축과 겹치지 않는 독립 축이다.
 */
const SAMPLER = () => {
  window.__seat = { on: true, samples: [], t0: performance.now(), cross: [], seen: new Map() };
  const PAD_Y = 10;                       // 책상에 가려 발끝이 조금 걸치는 정도는 허용
  const rect = el => el.getBoundingClientRect();
  const tick = () => {
    if (!window.__seat.on) return;
    const floors = [...document.querySelectorAll(".floorzone")].map(f => {
      const card = f.closest(".room,.zone") || {};
      const key = (card.dataset && card.dataset.room) ||
                  ((card.querySelector && (card.querySelector(".head") || {}).textContent) || "?");
      return { key: String(key).trim(), r: rect(f) };
    });
    // ── 경계 가로지름: **이동 중이어도 위반**이다(room §5-3). 자리 축이 walk 를 빼서 못 보는 자리다
    const cards = [...document.querySelectorAll(".room,.zone")].map(c => ({
      k: (c.dataset && c.dataset.room) || ((c.querySelector(".head") || {}).textContent || "z").trim(), r: rect(c) }));
    const tNow = Math.round(performance.now() - window.__seat.t0);
    for (const ch of document.querySelectorAll(".char")) {
      const bb = rect(ch.querySelector(".body") || ch); if (!bb.width) continue;
      for (const c of cards) {
        if (!(bb.right > c.r.left + 4 && bb.left < c.r.right - 4)) continue;
        const overTop = bb.top < c.r.top - 2 && bb.bottom > c.r.top + 2;
        const overBot = bb.top < c.r.bottom - 2 && bb.bottom > c.r.bottom + 2;
        if (!overTop && !overBot) continue;
        // (좌우 경계는 아래에서 따로 본다 — 세로 통로를 지나는 몸통이 카드 옆면을 파고드는 자리)
        const who = ((ch.querySelector(".tag,.name") || {}).textContent || "?").trim();
        const key = who + "|" + c.k;
        if (tNow - (window.__seat.seen.get(key) || -1e9) < 2000) continue;
        window.__seat.seen.set(key, tNow);
        window.__seat.cross.push({ t: tNow, who, card: c.k, edge: overTop ? "위" : "아래",
          body: [Math.round(bb.top), Math.round(bb.bottom)], line: Math.round(overTop ? c.r.top : c.r.bottom),
          walk: ch.classList.contains("walk") });
      }
    }
    // ── 좌우 경계도 같은 규칙이다. 세로 통로는 40px 인데 몸통 폭이 34px 라 여유가 6px 뿐이고,
    // 그 안에서 좌우로 어긋내면 몸통이 카드 옆면을 파고든다. 위아래만 보면 이 자리를 못 본다.
    for (const ch of document.querySelectorAll(".char")) {
      const bb = rect(ch.querySelector(".body") || ch); if (!bb.width) continue;
      for (const c of cards) {
        if (!(bb.bottom > c.r.top + 4 && bb.top < c.r.bottom - 4)) continue;
        const overL = bb.left < c.r.left - 2 && bb.right > c.r.left + 2;
        const overR = bb.left < c.r.right - 2 && bb.right > c.r.right + 2;
        if (!overL && !overR) continue;
        const who = ((ch.querySelector(".tag,.name") || {}).textContent || "?").trim();
        const key = who + "|" + c.k + "|x";
        if (tNow - (window.__seat.seen.get(key) || -1e9) < 2000) continue;
        window.__seat.seen.set(key, tNow);
        window.__seat.cross.push({ t: tNow, who, card: c.k, edge: overL ? "왼" : "오른",
          body: [Math.round(bb.left), Math.round(bb.right)], line: Math.round(overL ? c.r.left : c.r.right),
          walk: ch.classList.contains("walk") });
      }
    }
    const bad = [];
    for (const ch of document.querySelectorAll(".char")) {
      if (ch.classList.contains("walk")) continue;          // 이동 중은 바닥 밴드 밖이 정상(room §4)
      const body = ch.querySelector(".body") || ch;
      const b = rect(body);
      if (b.width === 0 || b.bottom < 0 || b.top > innerHeight) continue;
      const fx = b.left + b.width / 2, fy = b.bottom;       // 발 = 몸통 하단 중앙
      const on = floors.find(f => fx >= f.r.left && fx <= f.r.right &&
                                  fy >= f.r.top - PAD_Y && fy <= f.r.bottom + PAD_Y);
      if (on) continue;
      let near = null, best = 1e9;
      for (const f of floors) {
        const dx = Math.max(f.r.left - fx, 0, fx - f.r.right);
        const dy = Math.max(f.r.top - fy, 0, fy - f.r.bottom);
        const d = Math.hypot(dx, dy);
        if (d < best) { best = d; near = f; }
      }
      const who = ((ch.querySelector(".tag,.name") || {}).textContent || "").trim() || "?";
      bad.push({ who, x: Math.round(fx), y: Math.round(fy),
                 near: near && near.key, gap: Math.round(best),
                 dy: near ? Math.round(fy - near.r.top) : null });
    }
    // 조건이 실제로 만들어졌는지 증인 — 한 바닥에 동시에 선 최대 인원
    const occ = {};
    for (const ch of document.querySelectorAll(".char")) {
      if (ch.classList.contains("walk")) continue;
      const body = ch.querySelector(".body") || ch, b = rect(body);
      if (b.width === 0) continue;
      const fx = b.left + b.width / 2, fy = b.bottom;
      const on = floors.find(f => fx >= f.r.left && fx <= f.r.right && fy >= f.r.top - PAD_Y && fy <= f.r.bottom + PAD_Y);
      if (on) occ[on.key] = (occ[on.key] || 0) + 1;
    }
    const peak = Math.max(0, ...Object.values(occ));
    window.__seat.samples.push({ t: Math.round(performance.now() - window.__seat.t0), bad, peak });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 자체 시험 중에는 앱의 렌더를 멈춘다.
 * 고의 위반은 `transform`·임시 노드로 심는데, 그 사이 수집 주기(5초)의 render 가 돌면
 * **심어 둔 위반이 지워져 자체 시험이 「실패」로 뜬다.** 2026-09-10 dev 가 간헐 불합격을
 * 봤는데 다음 실행에 통과해서 못 잡았다 — 원인이 이것이다.
 * **검사의 빨강이 앱의 타이밍에 흔들리면 그 검사는 못 믿는다.** */
const suspendRender = page => page.evaluate(() => {
  if (window.render && !window.render.__suspended) {
    window.__realRender = window.render;
    window.render = function () {};
    window.render.__suspended = true;
  }
});
const resumeRender = page => page.evaluate(() => {
  if (window.__realRender) { window.render = window.__realRender; delete window.__realRender; }
});

async function collect(page, label, ms, during) {
  await page.evaluate(SAMPLER);
  const job = during ? during() : null;
  await sleep(ms);
  if (job) await job;
  const got = await page.evaluate(() => { window.__seat.on = false; return { s: window.__seat.samples, cross: window.__seat.cross }; });
  const s = got.s, cross = got.cross || [];
  const bad = s.filter(x => x.bad.length);
  const peak = Math.max(0, ...s.map(x => x.peak || 0));
  const first = bad[0];
  console.log(`[${label}] 샘플 ${s.length}프레임 · 한 방 최대 ${peak}명 · 위반 ${bad.length}프레임` +
    (bad.length ? ` (${(100 * bad.length / s.length).toFixed(0)}%)` : "") +
    (first ? `\n   최초 t=${first.t}ms ` + first.bad.map(b =>
      `${b.who} 발(${b.x},${b.y}) — 가장 가까운 바닥 ${b.near} 에서 ${b.gap}px 벗어남`).join(" · ") : ""));
  // 구간 안에서 언제 났는지 500ms 눈금으로 찍는다 — 「한 순간」인지 「내내」인지가 갈린다
  if (bad.length) {
    const bucket = new Map();
    for (const x of s) { const k = Math.floor(x.t / 500) * 500;
      const v = bucket.get(k) || { n: 0, b: 0 }; v.n++; if (x.bad.length) v.b++; bucket.set(k, v); }
    console.log("   눈금(500ms): " + [...bucket].map(([k, v]) => `${k / 1000}s ${v.b}/${v.n}`).join(" "));
    const mx = Math.max(...s.map(x => Math.max(0, ...x.bad.map(b => b.gap))));
    console.log(`   최대 벗어남 ${mx}px · 위반 프레임의 인원 최대 ${Math.max(0, ...bad.map(x => x.peak || 0))}명`);
  }
  if (cross.length) {
    console.log(`   ⚠ 경계 가로지름 ${cross.length}건 (이동 중이어도 위반)`);
    cross.slice(0, 6).forEach(c => console.log(
      `      t=${c.t}ms ${c.who} — ${c.card} ${c.edge} 경계(${c.line}) 몸통 ${c.body[0]}~${c.body[1]} walk=${c.walk}`));
  }
  return { total: s.length, bad: bad.length, first, peak, label, cross: cross.length, crossDetail: cross };
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await browser.newContext({ colorScheme: "dark", viewport: { width: Number(process.env.VIEW_W || 1280), height: 1250 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("openfloor.lang", "ko"); } catch (e) {} });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(150);        // ⚠ 길게 기다리면 ⓪ 이 재려는 창을 먹는다
  console.log(`잰 판 HEAD ${HEAD} · ${new Date().toTimeString().slice(0,8)} · 뷰포트 ${Number(process.env.VIEW_W || 1280)}px`);

  /* ── 자체 시험: 빨강을 낼 수 있는지 먼저 본다 (HANDOVER 불변식 23) ── */
  await suspendRender(page);
  await page.evaluate(() => {
    const ch = [...document.querySelectorAll(".char")].find(c => !c.classList.contains("walk"));
    if (!ch) return;
    ch.dataset.selftest = "1";
    ch.style.transform = (ch.style.transform || "") + " translateY(-140px)";
  });
  const st = await collect(page, "자체 시험(고의로 140px 올림)", 700);
  await page.evaluate(() => {
    const ch = document.querySelector('[data-selftest="1"]');
    if (ch) { ch.style.transform = ch.style.transform.replace(" translateY(-140px)", ""); delete ch.dataset.selftest; }
  });
  await resumeRender(page);
  if (!st.bad) { console.error("자체 시험 실패 — 고의 위반을 못 잡는다. 이 검수기의 초록은 무정보다"); await browser.close(); process.exit(2); }
  await page.waitForTimeout(400);

  const runs = [];
  /* ⓪ **첫 렌더 직후** — 스스로 고쳐지는 결함이 사는 창
   *
   * 2026-09-10: 오너가 Ctrl+Shift+R 뒤에 본 그림이 **첫 렌더에서만** 났다.
   * `bodyMetrics` 를 자세 만들기 전에 읽어 17px 이 어긋났고, **다음 폴링(5초)이 스스로 고쳤다**.
   * 내 6분 라이브 관측이 못 본 이유가 이것이다 — **관측이 그 창 밖이었다.**
   * ⇒ **로드 직후부터 첫 폴링까지**를 따로 잰다. 이 구간은 다른 어떤 구간으로도 대체 안 된다. */
  runs.push(await collect(page, "⓪ 첫 렌더 직후 5초(첫 폴링 전)", 5000));

  /* ① 그냥 관찰 */
  runs.push(await collect(page, "① 현행 상태 6초", 6000));

  /* ② 한 방에 2명 — 어제 결함이 났던 바로 그 조건 */
  runs.push(await collect(page, "② 방에 2명(결함 재현 조건)", 3000, () => page.evaluate(() => {
    const st = window.__state || window.state; if (!st || !st.members) return;
    const seed = st.members.find(m => m.room); if (!seed) return;
    const room = seed.room;
    // 앞 구간에서 넣은 인원은 걷어내고 시작한다 — 안 그러면 주입이 쌓여 **도달 불가능한 인원**이 된다
    st.members = st.members.filter(m => !/^(2인|전이)/.test(m.name))
      .concat([1, 2].map(i => ({ ...JSON.parse(JSON.stringify(seed)), name: `2인${i}`, room })));
    window.render(st);
  })));

  /* ③ 인원 전이 — 1→2→3→4→3→1 을 샘플링하는 동안 바꾼다
   *
   * ⚠ [정정 2026-09-10] 처음엔 상한을 4로 두면서 「5명 이상은 주입으로만 만들어지는 상태」라고
   * 적었다. **근거가 없었다.** `collector.py` 의 `return out[:2]` 는 **회의실 정원**이고
   * **부서 방에는 상한이 없다** — 편성에 따라 5·6·8명이 된다. 접어 둔 그 빨강은 실제로
   * **유령 DOM 결함**이었고 dev `9396e73` 에서 고쳐졌다. 오늘 HEAD 실측: 기획 방 5·6·7·8명
   * 전부 **밖 0명**(밴드 312 → 416, 카드 367 → 471 로 자란다).
   * **아티팩트 판정에도 근거가 필요하다** — 「일어날 수 없다」고 접기 전에 무엇이 그 상한을
   * 정하는지 코드에서 확인한다. 여기서 4로 두는 것은 구간을 짧게 유지하려는 것뿐이다. */
  runs.push(await collect(page, "③ 인원 전이 1→4→1", 6000, async () => {
    for (const n of [1, 2, 3, 4, 3, 1]) {
      await page.evaluate(k => {
        const st = window.__state || window.state; if (!st || !st.members) return;
        const seed = st.members.find(m => m.room); if (!seed) return;
        const room = seed.room;
        // ⚠ [정정 2026-09-10] 처음엔 「기존 인원을 빼면 그 `.char` 가 DOM 에 남아 **거짓** 빨강을
        // 낸다」고 적었는데 **거짓이 아니라 진짜였다.** state 에서 사라진 사람의 `.char` 가 화면에
        // 남고 어느 방에도 안 속해 배치 루프가 안 건드린다 — 다음 렌더가 와도 스스로 안 고쳐진다
        // (dev `9396e73` 에서 수정). 아티팩트로 의심한 것을 치우기 전에 **앱에서도 같은 일이
        // 나는가**를 재야 한다. 가른 방법은 위반 캐릭터가 **지금 state 에 있는지**를 같이 재는 것.
        st.members = st.members.filter(m => !/^(2인|전이)/.test(m.name))
          .concat(Array.from({ length: k }, (_, i) => ({ ...JSON.parse(JSON.stringify(seed)), name: `전이${i + 1}`, room })));
        window.render(st);
      }, n);
      await sleep(700);
    }
  }));

  // 초록이 무정보가 아님을 증명한다 — 결함이 났던 조건(한 방 2명 이상)을 실제로 만들었는가
  const witnessed = runs.some(r => r.peak >= 2);
  if (!witnessed) {
    console.error("\n조건 미형성 — 한 방에 2명 이상이 선 적이 없다. 이 초록은 무정보다(불변식 23)");
    await browser.close(); process.exit(2);
  }
  /* ④ 전이가 끝난 뒤 그대로 둔다 — 앱 자신의 수집 주기(5초)가 스스로 고치는가 */
  runs.push(await collect(page, "④ 전이 후 방치 8초(자가 회복 보는 중)", 8000));

  /* ⑤ 창 크기 변경 — 다시 재게 만든다. 여기서 고쳐지면 「식이 틀린 것」이 아니라 「잰 값이 낡은 것」이다 */
  runs.push(await collect(page, "⑤ 리사이즈 후 1.5초", 1500, async () => {
    await page.setViewportSize({ width: Number(process.env.VIEW_W || 1280) + 1, height: 1250 });
    await sleep(200);
    await page.setViewportSize({ width: Number(process.env.VIEW_W || 1280), height: 1250 });
  }));

  /* ⑦ 카드 밖 체류 — **「기웃기웃」을 잰다**
   *
   * 위 구간들은 `walk` 를 통째로 뺀다(이동 중 카드 밖은 정상). 그래서 **걷는 표시를 달고 밖에
   * 멈춰 선 사람**을 구조적으로 못 본다 — 오너가 「미팅룸 밖에 서있고」·「기웃기웃」이라고 부른 그림이다.
   * room §5-3: **「지나가는 중」은 지나갈 때만 참이다.** 카드 밖에서 **1초 이상 같은 자리**면 위반. */
  const DWELL = Number(process.env.DWELL_MS || 1000);
  const dwell = async (label, ms) => {
    await page.evaluate(d => {
      window.__dw = { on: true, ev: [], t0: performance.now(), track: new Map(), D: d };
      const R = e => e.getBoundingClientRect();
      const tick = () => {
        if (!window.__dw.on) return;
        try {
        const t = Math.round(performance.now() - window.__dw.t0);
        const fl = [...document.querySelectorAll(".floorzone")].map(f => {
          const c = f.closest(".room,.zone") || {};
          return { k: (c.dataset && c.dataset.room) || ((c.querySelector(".head") || {}).textContent || "z").trim(), r: R(f) };
        });
        for (const ch of document.querySelectorAll(".char")) {
          const who = ((ch.querySelector(".tag,.name") || {}).textContent || "?").trim();
          const b = R(ch.querySelector(".body") || ch); if (!b.width) continue;
          const fx = b.left + b.width / 2, fy = b.bottom;
          if (fl.some(f => fx >= f.r.left && fx <= f.r.right && fy >= f.r.top - 10 && fy <= f.r.bottom + 10)) {
            window.__dw.track.delete(who); continue;
          }
          // ⚠ 좌표를 **정확히** 비교하면 안 된다 — 캐릭터는 ±1.5px 로 까딱인다(bob).
          // 프레임마다 값이 1px 씩 흔들려 **체류 시간이 영영 안 쌓인다.** 2026-09-10 6분 실측에서
          // 이 축이 0건을 냈는데, 같은 시간대에 dev 축은 3.3초 정지를 잡았다. **허용 오차 없는
          // 「같은 자리」는 애니메이션이 있는 화면에서 성립하지 않는다.**
          const TOL = 4;
          const st = window.__dw.track.get(who);
          if (!st || Math.abs(st.x - fx) > TOL || Math.abs(st.y - fy) > TOL) {
            window.__dw.track.set(who, { since: t, x: fx, y: fy, pos: `${Math.round(fx)},${Math.round(fy)}` });
            continue;
          }
          if (t - st.since > window.__dw.D && !st.hit) {
            st.hit = true;
            window.__dw.ev.push({ t, who, pos: st.pos, held: t - st.since, walk: ch.classList.contains("walk") });
          }
        }
        } catch (e) {
          // ⚠ rAF 루프가 예외로 죽으면 **표본이 0이 되고 그게 초록으로 읽힌다.**
          // 죽었다는 사실을 남겨서 「위반 없음」과 「못 쟀음」을 가른다.
          window.__dw.err = String(e && e.message || e); window.__dw.on = false; return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, DWELL);
    await sleep(ms);
    const res = await page.evaluate(() => { window.__dw.on = false; return { ev: window.__dw.ev, err: window.__dw.err, frames: window.__dw.frames }; });
    if (res.err) { console.error(`체류 축이 예외로 죽었다 — 「위반 0」이 아니라 「못 쟀다」다: ${res.err}`); await browser.close(); process.exit(2); }
    const ev = res.ev;
    console.log(`[${label}] 카드 밖 ${DWELL}ms 이상 체류: ${ev.length}건` +
      ev.map(e => `\n   ✗ ${e.who} (${e.pos}) ${e.held}ms · walk=${e.walk}`).join(""));
    return ev.length;
  };
  // 자체 시험 — 걷는 표시를 단 채 복도에 세워 둔다 (불변식 23)
  await suspendRender(page);
  await page.evaluate(() => {
    const ch = [...document.querySelectorAll(".char")].find(c => !c.classList.contains("walk"));
    if (!ch) return;
    const cards = [...document.querySelectorAll(".room,.zone")].map(c => c.getBoundingClientRect());
    const gap = Math.round(cards[0].bottom + 8) - Math.round(ch.getBoundingClientRect().top);
    ch.dataset.dwelltest = "1"; ch.classList.add("walk");
    ch.style.transform = (ch.style.transform || "") + ` translateY(${gap}px)`;
  });
  const seeded = await dwell("자체 시험(복도에 세워 둠)", 2200);
  await page.evaluate(() => {
    const ch = document.querySelector('[data-dwelltest="1"]');
    if (ch) { ch.classList.remove("walk"); ch.style.transform = ch.style.transform.replace(/ translateY\([-\d.]+px\)$/, ""); delete ch.dataset.dwelltest; }
  });
  await resumeRender(page);
  if (!seeded) { console.error("자체 시험 실패 — 복도에 세워 둔 사람을 못 잡는다"); await browser.close(); process.exit(2); }
  await page.waitForTimeout(500);
  const dwelt = await dwell("⑦ 카드 밖 체류(실측 " + (Number(process.env.DWELL_SEC || 20)) + "초)", Number(process.env.DWELL_SEC || 20) * 1000);

  /* ⑥ 카드 밖 조형물 — **사람 말고 물건**이 복도에 놓여 있는가
   *
   * 2026-09-10 촬영 직전에 눈으로 잡은 것을 도구로 옮긴다: `.away` 조각이 방 행의 아래 경계에
   * 걸쳐 떠 있었다(54×15px, 텍스트 없음). grammar §0-1 — **카드 하단 경계에 뭘 그리면 반드시
   * 「삐져나온 조각」으로 읽힌다.** 자리 축(위 구간들)은 캐릭터만 보므로 이걸 구조적으로 못 본다.
   * 복도에 있어도 되는 것은 **지나가는 사람뿐**이다. */
  const strays = await (async () => {
    // 먼저 빨강을 확인한다 — 빈틈에 가짜 조각을 하나 심어 본다 (불변식 23)
    await suspendRender(page);
    const seeded = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".room,.zone")].map(c => c.getBoundingClientRect());
      if (cards.length < 2) return false;
      const gapY = Math.round(cards[0].bottom + 6);
      const d = document.createElement("div");
      d.className = "__straytest"; d.style.cssText =
        `position:fixed;left:${Math.round(cards[0].left + 40)}px;top:${gapY}px;width:40px;height:12px;background:#345;z-index:99`;
      (document.querySelector(".office") || document.body).appendChild(d);
      return true;
    });
    const scan = () => page.evaluate(() => {
      const cards = [...document.querySelectorAll(".room,.zone")].map(c => c.getBoundingClientRect());
      const inside = r => cards.some(q => r.left >= q.left - 1 && r.right <= q.right + 1 &&
                                          r.top >= q.top - 1 && r.bottom <= q.bottom + 1);
      const office = document.querySelector(".office"); if (!office) return [];
      const seen = new Set(), out = [];
      for (const el of office.querySelectorAll("*")) {
        if (el.closest(".char")) continue;                 // 사람은 자리 축이 본다
        if (el.querySelector(".room,.zone")) continue;     // 카드를 담는 컨테이너는 대상이 아니다
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 4) continue;
        if (inside(r)) continue;
        const key = String(el.className) || el.tagName;
        if (seen.has(key)) continue; seen.add(key);
        out.push({ cls: key.slice(0, 28), box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] });
      }
      return out;
    });
    const withSeed = await scan();
    if (seeded && !withSeed.some(x => x.cls.includes("__straytest"))) {
      console.error("자체 시험 실패 — 빈틈에 심은 가짜 조각을 못 잡는다");
      await browser.close(); process.exit(2);
    }
    await page.evaluate(() => document.querySelectorAll(".__straytest").forEach(e => e.remove()));
    await resumeRender(page);
    return (await scan());
  })();
  console.log(`\n[⑥ 카드 밖 조형물] ${strays.length ? "**위반 " + strays.length + "종**" : "없음"}` +
    strays.map(x => `\n   ✗ .${x.cls} ${x.box.join(",")}`).join(""));

  /* ⑧ **이동 중 레이아웃이 바뀌면 도착 자리가 낡는가** (dev 「복귀 경로의 `home` 좌표」 가설 검증)
   *
   * 방문·회의 복귀는 **출발 시점에 찍어 둔 좌표**로 돌아간다. 그 사이 카드 높이가 바뀌면
   * 그 좌표는 낡는다 — 오늘 통로 폭(40→56)과 열 격자를 바꿨으니 실제로 그런 경로가 있다.
   * 조건을 기다리지 않고 **만든다**: 걷는 사람이 나타나면 그 순간 방 인원을 바꿔 카드 높이를 흔든다. */
  const stale = await (async () => {
    // 걷는 사람을 기다리지 않는다 — 앱이 노출한 `__forceVisit` 으로 **만든다**
    const started = await page.evaluate(() =>
      window.__forceVisit ? window.__forceVisit() : { ok: false, why: "__forceVisit 이 없다" });
    if (!started.ok) return { skipped: started.why || "방문을 못 만들었다" };
    // 가는 길 + **복귀**까지 담는다. dev 실측에서 복귀는 6.5초 근처다
    const r = await collect(page, "⑧ 이동 중 레이아웃 흔들기(방문·복귀)", 11000, async () => {
      await sleep(600);                                   // 걷기 시작한 뒤에 흔든다
      await page.evaluate(() => {
        const st = window.__state; if (!st || !st.members) return;
        const seed = st.members.find(m => m.room); if (!seed) return;
        st.members = st.members.filter(m => !/^흔들/.test(m.name))
          .concat([1, 2, 3].map(i => ({ ...JSON.parse(JSON.stringify(seed)), name: `흔들${i}`, room: seed.room })));
        window.render(st);                                 // 카드 높이가 바뀐다 → 출발 때 찍어 둔 좌표가 낡는다
      });
    });
    return r;
  })();
  if (stale.skipped) console.log(`\n[⑧ 이동 중 레이아웃 흔들기] 건너뜀 — ${stale.skipped}`);

  /* 위반이 나오면 **그 자리에서 파일로 남긴다.**
   * 간헐 결함은 다음 실행에 사라진다 — 화면에 찍고 끝내면 「봤는데 무엇이었는지 모른다」가 된다.
   * 2026-09-10: 7회 중 1회 위반을 봤는데 상세를 안 남겨 무엇이었는지 못 갈랐다. */
  const dump = { head: HEAD, at: new Date().toISOString(), viewport: Number(process.env.VIEW_W || 1280),
                 runs, strays, dwell: dwelt, stale };
  if (runs.some(r => r.bad) || strays.length || dwelt) {
    try {
      const dir = path.join(__dirname, "_out");
      fs2.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `seat-${HEAD}-${Date.now()}.json`);
      fs2.writeFileSync(f, JSON.stringify(dump, null, 1));
      console.log(`\n위반 상세를 남겼다 → ${f}`);
    } catch (e) { console.error("상세 기록 실패:", e.message); }
  }

  const badRuns = runs.filter(r => r.bad || r.cross)
    .concat(strays.length ? [{ bad: strays.length, label: "카드 밖 조형물" }] : [])
    .concat(dwelt ? [{ bad: dwelt, label: "카드 밖 체류" }] : [])
    .concat(stale && stale.bad ? [{ bad: stale.bad, label: "이동 중 레이아웃 흔들기" }] : []);
  console.log(`\n판정: ${badRuns.length ? "**위반 있음**" : "위반 0"} — 구간 ${runs.length}개 중 ${badRuns.length}개에서 검출`);
  await browser.close();
  process.exit(badRuns.length ? 1 : 0);
})();
