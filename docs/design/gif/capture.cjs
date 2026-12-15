/* GIF 1단계 — 라이브에서 이동 장면 프레임을 딴다 (Playwright, Windows node)
 * 반출 안전: **사무실 캔버스만** 잘라 찍는다 → 관제판(프로젝트 축)이 프레임에 안 들어간다
 */
const { chromium } = require("playwright");
const fs = require("fs");
// 출력 폴더는 바꿔 끼울 수 있다 — v4(2026-10-13)는 `frames-v4` 로 찍어 옛 `frames`(09-10 촬영분, 블로그 GIF 의
// 원본 증거)를 건드리지 않는다. 회전(`.prev`)도 이 폴더에만 건다
const OUT = process.env.GIF_OUT_DIR || "C:\\dev\\ai-team-office\\docs\\design\\gif\\frames";
const FPS = 8, SECONDS = Number(process.env.GIF_SECONDS || 30);
// 화면 언어 — 기본 ko(라이브와 같은 언어). 영어판(2026-10-13 오너 요청)은 `GIF_LANG=en`. 둘 밖이면 중단
const LANG = process.env.GIF_LANG || "ko";
if (!/^(ko|en)$/.test(LANG)) { console.error("GIF_LANG 은 ko|en — " + LANG); process.exit(2); }
// 방문(걷기) 발동 계획 — `GIF_VISITS="4:dev:planner,28:loganalyst:QA"` (프레임:출발:상대 — `>` 는 cmd 리다이렉트라 못 쓴다).
// ⚠ 종전의 「9프레임마다 인자 없이 발동」은 **같은 첫 사람을 1.3초마다 다시 걷게** 해 이동을 계속 취소했다
// (요구 대장 #23 「연출 과발동」의 꼴). 지금은 **사람마다 한 번**, 쌍을 명시해서만 발동한다. 계획이 없으면 발동 0.
const VISITS = new Map((process.env.GIF_VISITS || "").split(",").filter(Boolean).map(s => {
  const m = /^(\d+):([^:]+):(.+)$/.exec(s.trim()); if (!m) throw new Error("GIF_VISITS 형식: 프레임:출발:상대 — " + s);
  return [Number(m[1]), [m[2].trim(), m[3].trim()]];
}));
{ const froms = [...VISITS.values()].map(v => v[0]); const dup = froms.filter((f, i) => froms.indexOf(f) !== i);
  if (dup.length) { console.error("같은 사람을 두 번 걷게 하는 계획이다(과발동): " + dup.join(",")); process.exit(2); } }

(async () => {
  // ⚠ **여기서 지우지 않는다.** 2026-09-10 에 이 한 줄이 **어제 촬영분 240프레임을 날렸다** —
  // 반출 게이트가 촬영을 중단시켰는데 **지우기가 게이트보다 먼저** 돌아서, 결함의 증거였던
  // 프레임이 통째로 사라졌다. **파괴는 검증을 통과한 뒤에** 한다. 옛 촬영분은 한 세대 남긴다.
  const rotate = () => {
    if (!fs.existsSync(OUT)) return fs.mkdirSync(OUT, { recursive: true });
    fs.rmSync(OUT + ".prev", { recursive: true, force: true });
    fs.renameSync(OUT, OUT + ".prev");
    fs.mkdirSync(OUT, { recursive: true });
  };
  // headless 를 못 박는다 — 기본값에 기대면 채널·버전이 바뀔 때 창이 뜬다(design2 1b735f9)
  const b = await chromium.launch({ channel: "msedge", headless: true })
    .catch(() => chromium.launch({ headless: true }));
  // ⚠ **`body.style.zoom` 을 쓰지 않는다.** 화면을 줄이려면 **뷰포트 자체를 줄인다.**
  // zoom 이 걸린 채 앱이 render 를 돌리면 자리 좌표가 어긋난다 — 좌표를 rect 차이(zoom 배율이
  // 곱해진 값)로 재서 `.office` 안쪽 CSS px 공간에 꽂기 때문이다. 2026-09-09 GIF 의 앞 4.7초가
  // 그렇게 망가졌다(수집 주기 첫 render 까지). 줄이는 값은 뷰포트로, 글자는 그 크기로 새로 그려진다.
  const VIEW_W = Number(process.env.GIF_VIEW_W || 1000), VIEW_H = Number(process.env.GIF_VIEW_H || 1250);
  const page = await (await b.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1, colorScheme: 'dark' })).newPage();
  // 언어를 못 박는다 — 앱 기본이 en 이라 새 컨텍스트는 영어로 뜬다. ko 판은 라이브와 같은 언어, en 판은 GIF_LANG=en
  await page.addInitScript((lang) => { try { localStorage.setItem("openfloor.lang", lang); } catch {} }, LANG);
  await page.goto("http://localhost:8788/office.html", { waitUntil: "networkidle" });
  // 실제 화면과 같은 테마로 맞춘다 — 앱이 data-theme 을 쓰면 그것도 세운다
  await page.evaluate(() => {
    const r = document.documentElement;
    if (r.dataset.theme !== undefined || document.querySelector("[data-theme]")) r.dataset.theme = "dark";
    r.classList.add("dark");
  });
  // zoom 이 남아 있으면 좌표가 깨진다 — 실수로 켜졌는지 촬영 전에 확인한다
  const zoomed = await page.evaluate(() => getComputedStyle(document.body).zoom);
  if (zoomed && zoomed !== "1" && zoomed !== "normal") {
    console.error(`body zoom 이 ${zoomed} 다 — 자리 좌표가 어긋난 채로 찍힌다. 촬영 중단`); process.exit(4);
  }
  // v4 활자는 CDN(Galmuri). `document.fonts.check()` 는 face 가 없어도 참이라 **로드된 face 수**로 잰다 —
  // 폴백 고정폭으로 찍히면 배치는 같아도 오너가 보는 그림이 다르다
  const fonts = await page.evaluate(async () => { await document.fonts.ready;
    return [...document.fonts].filter(f => f.status === "loaded").map(f => f.family); });
  console.log("폰트 face 로드", fonts.length, "·", [...new Set(fonts)].join("/") || "(없음)");
  if (!fonts.some(f => /Galmuri/i.test(f)) && !process.env.GIF_ALLOW_FALLBACK_FONT) {
    console.error("Galmuri 가 안 실렸다 — 폴백 활자로 찍힌다. 촬영 중단(확인 후 GIF_ALLOW_FALLBACK_FONT=1 로 강행)");
    await b.close(); process.exit(5);
  }
  // 상태가 오고 사람이 놓인 뒤에 찍는다 — 빈 바닥을 찍고 「사람 0」을 통과로 읽지 않게
  await page.waitForFunction(() => window.__state && document.querySelectorAll(".char").length > 0, null, { timeout: 15000 });
  await page.waitForTimeout(Number(process.env.GIF_SETTLE_MS || 3000));
  // 언어가 실제로 섰는지 — localStorage 가 막히면 en 으로 뜨고 ko 판이 조용히 영어가 된다. 문서 lang 으로 확인
  const docLang = await page.evaluate(() => document.documentElement.lang);
  if (docLang !== LANG) { console.error(`화면 언어가 ${docLang} 다(요청 ${LANG}) — 중단`); await b.close(); process.exit(8); }
  console.log("언어", docLang);

  // 잘라낼 영역: 사무실 캔버스(관제판 제외)
  // ⚠ **검사 범위와 캡처 범위는 같은 요소여야 한다.** 종전엔 clip 과 텍스트 스캔이 각각
  // `.office` 를 따로 찾았고 **폴백이 서로 달랐다**(clip → `.rooms.parentElement`, 스캔 → `body`).
  // 「저장소 밖 경로 0」이 참이어도 **찍힌 영역에 대한 말이 아닐 수 있다** — 둘이 갈라지면
  // 검사가 통과한 곳과 찍힌 곳이 다르다(dev2 지적, 2026-09-10). 여기서 잡은 요소에 표식을 남긴다.
  const clip = await page.evaluate(() => {
    const el = document.querySelector(".office") || document.querySelector(".rooms")?.parentElement;
    if (!el) { throw new Error("자를 영역을 못 찾았다"); }
    el.dataset.captureRoot = "1";
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)),
             width: Math.round(r.width), height: Math.round(r.height) };
  });
  console.log("clip:", JSON.stringify(clip));
  // 게이트 범위 확인 — v4 는 사람 0명인 방이 `.room` 카드가 아니라 `#plates` 안 `.plate` 문패다(방 이름 + 마지막
  // 활동). 문패가 캡처 영역 밖이면 아래 텍스트 게이트가 그 글을 안 보면서 통과한다. 뷰포트 밖이면 잘려 찍힌다
  const cover = await page.evaluate(() => { const root = document.querySelector("[data-capture-root]");
    return { plates: !!root.querySelector("#plates"), nPlate: root.querySelectorAll(".plate").length,
             nRoom: root.querySelectorAll(".room").length, nZone: root.querySelectorAll(".zone").length,
             nChar: root.querySelectorAll(".char:not(.gone)").length, stale: !!document.querySelector(".clock.stale") }; });
  console.log("캡처 영역 안:", JSON.stringify(cover));
  if (!cover.plates) { console.error("#plates 가 캡처 영역 밖이다 — 게이트가 문패 글을 못 본다. 중단"); await b.close(); process.exit(6); }
  if (clip.y + clip.height > VIEW_H) { console.error(`사무실 아래끝 ${clip.y + clip.height}px 이 뷰포트 ${VIEW_H} 를 넘는다 — 잘려 찍힌다. GIF_VIEW_H 를 키워라`); await b.close(); process.exit(7); }
  if (cover.stale) console.error("⚠ 시계가 stale 이다 — 수집기가 갱신을 안 한다. 그대로 찍히면 「지금」이 아니다");
  // 라벨 잘림 실측 — 영어 라벨은 길이가 다르다(「Talking with a teammate」). 방 머리띠·문패·구역 머리띠·행위 칩의
  // scrollWidth−clientWidth 를 적는다(>0 이면 말줄임이나 넘침이 찍힌다). 이름표는 프레임마다 rects 에 따로 센다
  const labels = await page.evaluate(() => { const root = document.querySelector("[data-capture-root]");
    // `.verb` 는 행위 칩(max-width 60%) — 영어 「Talking with a teammate」가 여기서 잘린다. `.task` 자체는 안 넘쳐도 칩은 넘친다
    return [...root.querySelectorAll(".room .head, .zone .head, .plate b, .plate .when, .room .task, .room .task .verb")].map(el => {
      const r = el.getBoundingClientRect(); return { sel: el.className ? "." + el.className.split(" ")[0] : el.tagName.toLowerCase(),
        text: (el.textContent || "").trim().slice(0, 60), cw: el.clientWidth, sw: el.scrollWidth, over: Math.max(0, el.scrollWidth - el.clientWidth), shown: r.width > 0 && r.height > 0 }; }); });
  const overflowing = labels.filter(l => l.shown && l.over > 0);
  console.log(`라벨 ${labels.length}개 중 넘침 ${overflowing.length}개`, overflowing.map(l => `${l.sel}「${l.text}」+${l.over}px`).join(" · ") || "");

  // 프레임 안에 사내 식별자가 들어가는지 먼저 확인 (반출 검사 선행)
  // ⚠ 수집 범위가 게이트의 실효를 정한다. 「자식 없는 요소만」으로 모으면
  // **텍스트와 자식 요소가 섞인 노드가 통째로 빠진다** — `.task`(행위 칩 + 대상 경로),
  // `.head`(램프 + 방 이름)가 그렇다. 앞 판에서 남의 저장소 경로를 못 잡은 진짜 이유다.
  // → **텍스트 노드를 전수로 훑는다.**
  const grabTexts = (c) => page.evaluate((c) => {
    const out = new Set();
    // **찍는 그 요소**를 그대로 순회한다 — 폴백으로 갈라지지 않게 표식으로 찾는다
    const root = document.querySelector("[data-capture-root]");
    if (!root) throw new Error("캡처 영역 표식이 없다 — 검사 범위를 못 정한다");
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = (n.nodeValue || "").trim();
      if (!t) continue;
      const el = n.parentElement;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right < c.x - 2 || r.left > c.x + c.width + 2) continue;
      if (r.bottom < c.y - 2 || r.top > c.y + c.height + 2) continue;
      out.add(t.slice(0, 60));
    }
    return [...out];
  }, c);
  const texts = await grabTexts(clip);
  console.log("프레임 내 텍스트", texts.length, "종");

  // ⚠ 반출 검사 — 방 라벨은 부서명이라 구조적으로 안전하지만 **행위 대상(경로)은 안 막혀 있다.**
  // 다른 프로젝트 파일을 만지는 순간이 찍히면 그 경로가 그대로 나간다.
  // 눈으로 보지 말고 여기서 막는다(PM 지적 2026-09-09).
  // 슬래시는 **공백 없이 양옆이 붙어 있을 때만** 경로다 — 「A / B」 같은 구분자를
  // 경로로 읽으면 회의 표기에서 오탐이 난다(실제로 촬영이 중단됐다).
  const PATHISH = /[^\s][\\/][^\s]|\.(md|py|ts|tsx|js|cjs|mjs|json|ya?ml|html|css|sh|sql|env)\b/i;
  // 이 저장소 안 경로만 허용. ⚠ 화면은 경로 **말단만** 보여주므로(`…/design/x.md`)
  // 상위 디렉터리 이름까지 넣어야 정상 경로가 오탐으로 안 걸린다.
  const OWN = /(^|[\\/])(collector|config|docs|design|research|tools)[\\/]/i;
  const scan = (arr) => arr.filter(t => PATHISH.test(t) && !OWN.test(t));
  const suspicious = scan(texts);
  if (suspicious.length) {
    console.error("\n⚠ 반출 위험 — 프레임에 저장소 밖 경로로 보이는 텍스트가 있다:");
    suspicious.forEach(t => console.error("   ·", t));
    console.error("촬영을 중단한다. 그 작업이 끝난 뒤 다시 찍거나, 확인 후 GIF_ALLOW_PATHS=1 로 재실행하라.");
    if (!process.env.GIF_ALLOW_PATHS) { await b.close(); process.exit(3); }
  }
  rotate();                       // 게이트를 통과한 뒤에야 옛 촬영분을 밀어낸다
  // ⚠ 텍스트 목록은 **회전 뒤에** 쓴다. 앞서 쓰면 회전이 그걸 `frames.prev` 로 밀어내
  // **프레임과 목록이 다른 폴더에 남는다** — 「31종」의 실물을 못 찾는 상태가 된다(PM 지적).
  fs.writeFileSync(OUT + "\\_texts.json", JSON.stringify(texts, null, 1));
  fs.writeFileSync(OUT + "\\_labels.json", JSON.stringify({ lang: LANG, labels }, null, 1));   // 라벨 잘림 실측(위)
  console.log("텍스트 목록 →", OUT + "\\_texts.json");

  const total = FPS * SECONDS;
  const shots = []; const meetOcc = []; const walkers = []; const chars = []; const visitLog = []; const times = [];
  // 프레임마다 한 번의 evaluate — 텍스트(게이트)·걷는 수·DOM 사람 수·회의실 점유를 같이 센다. 왕복을 셋에서 하나로 줄여야
  // 8fps 에 가까워진다. 실제 간격은 `times` 에 남기고 인코딩 지연은 **그 실측**으로 준다(프레임 간격과 재생 지연이 다르면 걷는 속도가 거짓이 된다)
  const frameInfo = (c) => page.evaluate((c) => {
    const texts = new Set();
    const root = document.querySelector("[data-capture-root]");
    if (!root) throw new Error("캡처 영역 표식이 없다 — 검사 범위를 못 정한다");
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const t = (n.nodeValue || "").trim(); if (!t) continue;
      const el = n.parentElement; if (!el) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      if (r.right < c.x - 2 || r.left > c.x + c.width + 2) continue;
      if (r.bottom < c.y - 2 || r.top > c.y + c.height + 2) continue;
      texts.add(t.slice(0, 60));
    }
    // 회의실 카드는 id 로 찾는다 — 글(「회의실」)로 찾으면 영어판에서 못 찾아 점유가 늘 「-」가 된다
    const card = document.getElementById("meetZone") || [...document.querySelectorAll(".room, .zone")].find(e => /회의실|Meeting/.test(e.textContent || ""));
    let meet = "-";
    if (card) { const Q = card.getBoundingClientRect();
      meet = [...document.querySelectorAll(".char")].filter(ch => { const R = (ch.querySelector(".body") || ch).getBoundingClientRect();
        const cx = R.left + R.width / 2, cy = R.top + R.height / 2; return cx >= Q.left && cx <= Q.right && cy >= Q.top && cy <= Q.bottom; }).length; }
    // 몸통 rect(clip 좌표) — 검수기가 「그림에서 찾은 형상」과 자리로 맞댄다. 겹쳐 선 둘은 그림에 하나로 보이므로 수가 아니라 자리로 센다
    // 이름표 rect·잘림(scrollWidth−clientWidth)·보이는 말풍선도 같이 — 창 고르기(겹침 0·걷는 중 말풍선 0)가 이걸로 센다
    const rects = [...document.querySelectorAll(".char:not(.gone)")].map(ch => { const R = (ch.querySelector(".body") || ch).getBoundingClientRect();
      const tg = ch.querySelector(".tag"); const T = tg ? tg.getBoundingClientRect() : null;
      const bb = ch.querySelector(".bubble"); const bubble = bb && !bb.hidden && bb.getBoundingClientRect().width ? bb.textContent : null;
      return { name: tg?.textContent || "", x: Math.round(R.left - c.x), y: Math.round(R.top - c.y), w: Math.round(R.width), h: Math.round(R.height), walk: ch.classList.contains("walk"),
        tag: T && T.width ? { x: Math.round(T.left - c.x), y: Math.round(T.top - c.y), w: Math.round(T.width), h: Math.round(T.height), over: Math.max(0, tg.scrollWidth - tg.clientWidth) } : null,
        bubble, waiting: ch.classList.contains("waiting"), dim: ch.classList.contains("dim") }; });
    // 방·구역 카드 rect — 창 고르기가 「끝 프레임에 방 밖(문간·경계)에 선 사람 0」을 몸통 rect 와 대조해 센다
    const rooms = [...document.querySelectorAll(".room, .zone")].map(e => { const R = e.getBoundingClientRect();
      return { room: e.dataset.room || e.id || "", x: Math.round(R.left - c.x), y: Math.round(R.top - c.y), w: Math.round(R.width), h: Math.round(R.height) }; });
    return { texts: [...texts], meet, rects, rooms,
      n: document.querySelectorAll(".char:not(.gone)").length,
      seated: document.querySelectorAll(".char:not(.gone):not(.walk)").length,
      walk: document.querySelectorAll(".char.walk").length,
      cards: document.querySelectorAll(".room, .zone").length, plates: document.querySelectorAll(".plate").length };
  }, c);
  const t0 = Date.now(); const period = 1000 / FPS;
  for (let i = 0; i < total; i++) {
    // 계획된 프레임에서만, 명시한 쌍으로 방문을 발동한다(위 VISITS). 결과를 남긴다 — ok:false 는 「안 걸었다」다
    if (VISITS.has(i)) {
      const r = await page.evaluate((ft) => window.__forceVisit ? window.__forceVisit(ft[0], ft[1]) : { ok: false, why: "hook 없음" }, VISITS.get(i));
      console.log(`f${String(i).padStart(3, "0")} 방문 발동`, JSON.stringify(r)); visitLog.push({ frame: i, ...r });
    }
    // ⚠ 행위 문구는 **촬영 중에 바뀐다** — 시작 시 1회 스캔은 놓친다(인도본에 실제로 남의 저장소
    // 경로가 찍혔다). 프레임마다 다시 본다.
    // ⚠ 실측은 **찍기 직전에** 한다. 기다리기 전에 재면 그 사이(최대 한 프레임) 뜬 말풍선·도착이 그림엔 있고 기록엔 없다
    // (en 테이크 f104: 그림엔 「→ QA」, _chars 엔 없음). 창 고르기가 기록을 믿으므로 기록이 그림과 같은 순간이어야 한다
    { const due = t0 + i * period, now = Date.now(); if (due > now) await page.waitForTimeout(due - now); }
    const info = await frameInfo(clip);
    // 회의실 점유 — 「마주 앉기」가 실제로 잡혔는지 정직하게 센다
    if (i % 6 === 0) meetOcc.push(info.meet);
    walkers.push(info.walk);
    // 프레임마다 DOM 이 센 사람 수 — 검수기(check-frames-v4)가 그림에서 찾은 수와 맞댄다. 그림 쪽이 적으면
    // 위반이 없는 게 아니라 **검수기가 눈먼 것**이다(존재부터 단언)
    chars.push({ n: info.n, seated: info.seated, walk: info.walk, cards: info.cards, plates: info.plates, rects: info.rects, rooms: info.rooms });
    for (const t of info.texts) if (!texts.includes(t)) texts.push(t);   // 촬영 중 새로 뜬 글도 목록에 남긴다
    const sus = scan(info.texts);
    if (sus.length && !process.env.GIF_ALLOW_PATHS) {
      console.error(`\n⚠ 프레임 ${i}에서 저장소 밖 경로 등장 — 촬영 중단:`);
      sus.forEach(t => console.error("   ·", t));
      await b.close(); process.exit(3);
    }
    const f = `${OUT}\\f${String(i).padStart(3, "0")}.png`;
    await page.screenshot({ path: f, clip });
    times.push(Date.now() - t0);
    shots.push(f);
  }
  fs.writeFileSync(OUT + "\\_texts.json", JSON.stringify(texts, null, 1));   // 촬영 중 누적분으로 다시 쓴다
  fs.writeFileSync(OUT + "\\_times.json", JSON.stringify(times));
  const meanMs = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : period;
  console.log(`실측 프레임 간격 평균 ${meanMs.toFixed(1)}ms (목표 ${period}) → 인코딩 지연 GIF_DELAY=${Math.round(meanMs / 10) * 10}`);
  fs.writeFileSync(OUT + "\\_walkers.json", JSON.stringify(walkers));
  fs.writeFileSync(OUT + "\\_chars.json", JSON.stringify(chars));
  fs.writeFileSync(OUT + "\\_visits.json", JSON.stringify(visitLog, null, 1));
  const win = Number(process.env.GIF_WIN || 64);
  let best = 0, bestSum = -1;
  for (let i = 0; i + win <= walkers.length; i++) {
    const sum = walkers.slice(i, i + win).reduce((a, b) => a + b, 0);
    if (sum > bestSum) { bestSum = sum; best = i; }
  }
  console.log("프레임", shots.length, "장 · 회의실 점유:", meetOcc.join(","),
    `· 걷는 사람 합 ${walkers.reduce((a,b)=>a+b,0)} · 가장 활발한 ${win}프레임 구간 시작=${best}(합 ${bestSum})`);
  await b.close();
})();
