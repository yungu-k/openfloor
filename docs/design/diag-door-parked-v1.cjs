// 문 좌표 주차 진단 (사용자 3회 지적: 「방에 없고 복도에 어정쩡하게 서 있어」)
//
// ⚠ **앞선 내 실측이 이걸 못 잡았다.** `probe-pingpong` 은 「통로에 멈춰 있나」를
// 쟀는데, **문은 방 카드 테두리에 있어 방 사각형 안**이라 통로로 안 세어졌다.
// 집계가 구분을 지운 자리다 — 여기서는 **문 요소와 직접 겹치는지**를 본다.
//
// 상태(status·act·blocked)로는 안 갈린다는 것이 PM 실측으로 나왔다.
// 그래서 이 진단은 상태를 안 본다. 보는 것은 셋뿐이다:
//   ① 캐릭터가 지금 어디 있나 (실제 transform)
//   ② 그 자리가 **자기 자리**인가 (렌더가 계산하는 slotXY 와 비교)
//   ③ `walk` 클래스가 남아 있나 (남아 있으면 렌더의 자리 복구 분기가 통째로 스킵된다)
const { chromium } = require("playwright");
const fs = require("fs");
// 빨강 증명: `--old <파일>` 로 옛 office.html 을 끼운다(원본 무접촉)
// ⚠ **위치 인자와 플래그가 같은 자리를 쓰고 있었다.** 폭 목록을 `argv[2]` 로 읽어서
// `node <파일> --old <판>` 로 부르면 **"--old" 가 폭 목록이 되어 `NaN`** 이 되고
// `viewport.width: expected integer, got float NaN` 으로 죽었다.
// **헤더에 「빨강 증명: --old 로 옛 판을 끼운다」고 적어 놓고 그 경로가 한 번도 안 돌았다**(dev 발견).
const ARGV = process.argv.slice(2);
const OLD_AT = ARGV.indexOf("--old");
const OLD = OLD_AT >= 0;
const OLD_HTML = OLD ? ARGV[OLD_AT + 1] : "";
if (OLD && !OLD_HTML) { console.error("--old 뒤에 파일 경로가 없다"); process.exit(2); }
if (OLD && !fs.existsSync(OLD_HTML)) { console.error(`--old 파일이 없다: ${OLD_HTML}`); process.exit(2); }
// 플래그와 그 값은 빼고 남은 첫 자리만 폭 목록으로 읽는다
const POSITIONAL = ARGV.filter((a, i) => !a.startsWith("--") && !(OLD && i === OLD_AT + 1));

// ⚠ **폭을 스윕한다.** GIF 는 1280 으로 찍혔고 내 첫 진단은 1300 이었다.
// `seatLayout` 이 줄당 자리 수를 폭에서 계산하므로 **20px 차이가 줄바꿈을 바꾼다** —
// 한 폭에서 깨끗한 것은 「이 폭에서 깨끗하다」이지 「결함이 없다」가 아니다.
// ⚠ **좁은 폭을 먼저 넣는다.** 1280 이상만 재다가 「여백이 좁은 화면에서 자리를
// 깎는」 회귀를 하루 늦게 발견했다 — 넓은 쪽만 보면 방이 넉넉해서 아무것도 안 보인다.
const WIDTHS = (POSITIONAL[0] || "1024,1120,1200,1280,1366,1440,1600,1920").split(",").map(Number);
// **틀린 인자는 조용히 지나가면 안 된다** — NaN 이 뷰포트까지 흘러가 엉뚱한 곳에서 죽었다
if (!WIDTHS.length || WIDTHS.some(w => !Number.isFinite(w) || w < 320)) {
  console.error(`폭 목록이 잘못됐다: ${JSON.stringify(POSITIONAL[0])} → ${JSON.stringify(WIDTHS)}`);
  console.error(`사용: node ${require("path").basename(__filename)} [1024,1280] [--old <office.html>]`);
  process.exit(2);
}
// 소프트 기준 — 겹치지 않아도 이보다 가까우면 「문간에 끼어 선 것」으로 읽힌다
// (room-structure-v2 §3, design 실측 판정)
const SOFT_MIN = 24;

(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const errs = [];
  const report = [];
  const seen = new Set();                    // 자기검사에서 「1회차인가」를 가른다
  const measure = async (W) => {
  const page = await b.newPage({ viewport: { width: W, height: 1250 }, deviceScaleFactor: 1 });
  page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", rt => rt.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  await page.goto("http://localhost:8788/office.html");
  await page.waitForTimeout(5000);

  const r = await page.evaluate(() => {
    const office = document.getElementById("office");
    const or = office.getBoundingClientRect();
    const rel = (el) => { const b = el.getBoundingClientRect();
      return { x0: b.left - or.left, x1: b.right - or.left,
               y0: b.top - or.top, y1: b.bottom - or.top }; };
    const doors = [...document.querySelectorAll(".door")].map(d => {
      const z = d.closest(".room, .zone");
      return { room: z ? (z.dataset.room || z.id) : "?", ...rel(d) };
    });
    const s = window.__state;
    const out = [];
    for (const el of document.querySelectorAll(".char")) {
      const tag = el.querySelector(".tag");
      const name = tag ? tag.textContent : "?";
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform || "");
      if (!m) continue;
      const x = +m[1], y = +m[2];
      // ⚠ **transform 좌표로 겹침을 재면 안 된다.** 그 값은 발 기준 앵커지
      // 그려진 몸통의 가장자리가 아니다 — 좌표는 자리에 맞는데 그림은 문에 걸칠 수 있다.
      // 실제로 그려진 몸통 rect 를 쓴다.
      // ⚠ `svg` 의 `getBoundingClientRect` 가 **폭 0** 을 준다(실측: `0,-56,0,-56`).
      // 그걸로 겹침을 재면 아무와도 안 겹쳐 **전건 통과**가 나온다 — 눈이 없는 검사다.
      // `.char` 요소 자체를 쓴다. 이름표가 `max-width:62px` 라 자리 폭을 넘지 않는다.
      const B = rel(el);
      const bodyTag = `.char ${Math.round(B.x1 - B.x0)}x${Math.round(B.y1 - B.y0)}`;
      const zeroBody = (B.x1 - B.x0) < 4 || (B.y1 - B.y0) < 4;
      const overlaps = (d) => B.x1 > d.x0 && B.x0 < d.x1 && B.y1 > d.y0 && B.y0 < d.y1;
      const hit = doors.find(overlaps);
      // 소프트 기준: 겹치지 않아도 **가까우면** 문간에 선 그림이 된다 (§3, ≥24px)
      let nearest = null;
      for (const d of doors) {
        const yOverlap = B.y1 > d.y0 && B.y0 < d.y1;
        if (!yOverlap) continue;
        const gap = B.x0 >= d.x1 ? B.x0 - d.x1 : (d.x0 >= B.x1 ? d.x0 - B.x1 : 0);
        if (!nearest || gap < nearest.gap) nearest = { room: d.room, gap: Math.round(gap) };
      }
      // 이 사람이 **앉아야 할 자리**를 렌더와 같은 방식으로 다시 계산한다
      let seat = null, room = null;
      const mem = s && s.members.find(mm => mm.name === name);
      if (mem && mem.room) {
        room = mem.room;
        const zoneEl = document.querySelector(`.room[data-room="${CSS.escape(mem.room)}"]`);
        if (zoneEl && window.__slotXY) {
          const peers = s.members.filter(p => p.room === mem.room && p.status !== "offline")
            .sort((a, c) => a.name.localeCompare(c.name));
          const idx = peers.findIndex(p => p.name === name);
          if (idx >= 0) seat = window.__slotXY(zoneEl, idx, peers.length);
        }
      }
      out.push({ name, room, x: Math.round(x), y: Math.round(y),
                 onDoor: hit ? hit.room : null,
                 doorGap: nearest ? nearest.gap : null,
                 body: [Math.round(B.x0), Math.round(B.y0), Math.round(B.x1), Math.round(B.y1)],
                 bodyTag, zeroBody,
                 walking: el.classList.contains("walk"),
                 seat: seat ? { x: Math.round(seat.x), y: Math.round(seat.y) } : null,
                 offBy: seat ? { dx: Math.round(x - seat.x), dy: Math.round(y - seat.y) } : null,
                 walk: el.classList.contains("walk"),
                 cls: [...el.classList].filter(c => c !== "char").join(" ") });
    }
    return { chars: out, doorCount: doors.length,
             doorSample: doors.slice(0, 4).map(d => `${d.room}[${Math.round(d.x0)},${Math.round(d.y0)},${Math.round(d.x1)},${Math.round(d.y1)}]`) };
  });

  // ⚠ **앉은 사람만 본다.** 걷는 사람이 문을 지나는 것은 정상이다(design).
  const seated = r.chars.filter(c => !c.walking);
  const parked = seated.filter(c => c.onDoor);                       // 하드: 1px 도 겹치면 안 된다
  const tooNear = seated.filter(c => c.doorGap != null && !c.onDoor && c.doorGap < SOFT_MIN);
  const stuckWalk = r.chars.filter(c => c.walk);
  const gaps = seated.filter(c => c.doorGap != null).map(c => c.doorGap);
  const row = { width: W, chars: r.chars.length, seated: seated.length, doors: r.doorCount,
    onDoor: parked.map(c => `${c.name}@${c.room}→${c.onDoor}`),
    tooNear: tooNear.map(c => `${c.name}@${c.room} gap=${c.doorGap}px`),
    minGap: gaps.length ? Math.min(...gaps) : null,
    measuredGaps: gaps.length,
    zeroBodies: seated.filter(c => c.zeroBody).length,
    doorSample: r.doorSample,
    bodySample: seated.slice(0, 3).map(c => `${c.name} body=${c.body.join(",")} via ${c.bodyTag}`),
    walkStuck: stuckWalk.map(c => c.name) };
  await page.close();

  /* 자기검사 — 재측정 분기가 실제로 도는지 빨강으로 확인한다(불변식 23).
   * BLIND 는 라이브 편성에 달려 있어 마음대로 못 만든다 ⇒ 여기서만 만든다.
   *   once   = 1회차만 BLIND → ②(그때 편성)로 갈려야 한다
   *   always = 두 번 다 BLIND → ①(판정 조건)로 갈리고 FAIL 이어야 한다 */
  const FB = process.env.DIAG_FORCE_BLIND;
  if (FB === "always" || (FB === "once" && !seen.has(W))) {
    row.measuredGaps = 0; row.minGap = null; row.forcedBlind = FB;
  }
  seen.add(W);
  return row;
  };

  const isBlind = (x) => !x.measuredGaps || x.zeroBodies;
  for (const W of WIDTHS) report.push(await measure(W));

  /* BLIND 는 그 자리에서 한 번 다시 잰다.
   *
   * 앞 판은 사람에게 「그 폭만 다시 재 본다」고 **말만 하고 안 쟀다.** 그러면 판정이
   * 사람 손에 남고, 안 다시 재면 BLIND 가 그대로 실패로 굳는다 — **잴 대상이 없던 것**을
   * **조건이 틀린 것**으로 읽는다. 둘은 처방이 정반대다.
   *
   * 스윕이 폭 8개를 도는 동안 라이브 편성이 바뀐다(dev 관측: 1366 이 3회 중 1회).
   * ⇒ 두 번 다 BLIND 면 ①(조건), 한 번만이면 ②(그때 편성). **재측정 결과로 갈음하되
   *    갈랐다는 사실을 기록에 남긴다** — 조용히 덮으면 흔들림 자체가 안 보인다. */
  const retried = [];
  for (let i = 0; i < report.length; i++) {
    if (!isBlind(report[i])) continue;
    const again = await measure(report[i].width);
    const stillBlind = isBlind(again);
    retried.push({ width: report[i].width, "1회차": "BLIND",
                   "2회차": stillBlind ? "BLIND" : `측정 ${again.measuredGaps}건`,
                   갈랐다: stillBlind ? "① 판정 조건이 틀렸다" : "② 그때 잴 편성이 아니었다" });
    report[i] = { ...again, retriedFrom: "BLIND" };
  }

  // ⚠ **간격을 한 건도 못 쟀으면 실패다.** 앞 판에서 `minGap: null` 인 채 PASS 를 냈다 —
  // 재지 못한 것을 통과로 읽는 것이 오늘 팀이 여러 번 밟은 형태 그대로다
  const blind = report.filter(isBlind);                              // 두 번 다 BLIND 인 폭만 남는다
  const bad = report.filter(x => x.onDoor.length || x.tooNear.length) .concat(blind);
  const measured = report.reduce((n, x) => n + x.seated, 0);
  console.log(JSON.stringify({ widthsTested: WIDTHS, softMin: SOFT_MIN,
    seatedMeasured: measured, report, 재측정: retried, runtimeErrors: errs.length }, null, 1));
  if (retried.length)
    console.log(`재측정 ${retried.length}건 — ` + retried.map(r =>
      `${r.width}px: ${r["2회차"]} ⇒ ${r.갈랐다}`).join(" · "));
  if (!measured)
    console.log("앉은 사람 0명 — 아무것도 못 쟀다. 0 은 통과가 아니다");
  else if (blind.length)
    console.log(`BLIND: 폭 ${blind.map(x => x.width).join("·")} 에서 **두 번 다** 간격을 못 쟀다 — ` +
      `**0 을 통과로 안 쓴다.**\n` +
      `   재측정으로 ②(그때 편성)는 이미 걸러졌다. 남은 건 ① — **판정 조건이 틀렸다.**\n` +
      `   ⇒ doorSample/bodySample 을 보고 조건부터 고친다`);
  else if (bad.length)
    console.log(`FAIL: 폭 ${bad.map(x => x.width).join("·")} 에서 위반. ` +
      `겹침 ${report.reduce((n, x) => n + x.onDoor.length, 0)}건 · ` +
      `간격 미달 ${report.reduce((n, x) => n + x.tooNear.length, 0)}건`);
  else
    console.log(`PASS: 폭 ${WIDTHS.length}개 · 앉은 사람 ${measured}명 · ` +
      `최소 간격 ${Math.min(...report.map(x => x.minGap).filter(v => v != null))}px (기준 ${SOFT_MIN}px)`);
  await b.close();
  process.exit(bad.length ? 1 : 0);
})();
