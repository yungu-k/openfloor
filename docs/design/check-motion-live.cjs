/* 이동 시각 검수 — 라이브 (design)
 * 축: elementFromPoint 로 **실제로 칠해진 결과**를 잰다 (dev 의 좌표 검사와 독립)
 * 절차: ① 픽스처 자체 시험 통과 확인 → ② 방문 모션 강제 발동 → ③ rAF 프레임 판정
 * 규격: review-motion-v1.md
 *
 * 사용: node check-motion-live.cjs [url]
 *   NODE_PATH=%USERPROFILE%\work\webapp\node_modules (Windows node)
 */
const { chromium } = require("playwright");
const { execSync } = require("child_process");

const URL_LIVE = process.argv[2] || "http://localhost:8788/office.html";

// ── ① 자체 시험: 빨강을 낼 수 있는 검수기인지 먼저 확인한다(불변식 23)
try {
  execSync("node check-motion.cjs", { cwd: __dirname, stdio: "inherit" });
} catch {
  console.error("\n자체 시험 실패 — 라이브를 재지 않는다.");
  process.exit(1);
}
console.log("\n── 라이브 판정 ──");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  // 낡은 상태가 결함을 가린다(devops 함정) → 새 컨텍스트·캐시 미사용
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
  await ctx.route("**/*", r => r.continue({ headers: { ...r.request().headers(), "cache-control": "no-cache" } }));
  const page = await ctx.newPage();
  await page.goto(URL_LIVE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const report = await page.evaluate(async () => {
    const hit = (x, y) => { const e = document.elementFromPoint(x, y); return e ? e.closest(".char") : null; };
    const ANATOMY = [[20, 11, "머리"], [20, 32, "몸통"], [15.75, 50, "왼다리"], [24.25, 50, "오른다리"]];

    // ── ② 방문 모션 강제 발동 (dev 제공 결정적 훅 — 폴링 갱신에 안 덮인다)
    let pair = null, why = null;
    const fire = () => {
      if (typeof window.__forceVisit !== "function") { why = "__forceVisit 훅 없음"; return; }
      const r = window.__forceVisit();
      if (r && r.ok) pair = [`${r.from}(${r.fromRoom})`, `${r.to}(${r.toRoom})`];
      else why = (r && r.why) || "발동 실패";
    };
    fire();

    // ── ③ 프레임 판정
    const frames = [], viol = [], LAST = {}; let tries = 0; const dbg = { ticks:0, chars:0, withPrev:0, maxD:0, sized:0, assigned:0, keys:[] };
    const t0 = performance.now();
    await new Promise(res => {
      const tick = () => {
        dbg.ticks++;
        const chars = [...document.querySelectorAll(".char")];
        dbg.chars = chars.length;
        for (const ch of chars) {
          // ⚠ `querySelector("svg")` 는 **책 소품 svg**(숨김·폭 0)를 먼저 집는다 — 그러면
          // 전부 걸러져 「이동 0건」이 된다. 몸통 `.body` 가 캐릭터 그래픽이다.
          const S = ch.querySelector(".body") || ch.querySelector("svg") || ch;
          const R = S.getBoundingClientRect(); if (!R.width) continue;
          dbg.sized++;
          // 클래스명에 기대지 않는다 — **실제로 위치가 변하는가**로 이동을 판정한다
          // 키는 **안정된 정체성**(이름)이어야 한다 — 카드가 재생성되면 dataset 은 사라지고
          // 매 프레임 새 키가 되어 「한 번도 안 움직인 것」처럼 보인다(rig 「죽은 참조」 함정)
          const tag = ch.querySelector(".tag, [class*=tag]");
          const key = (tag && tag.textContent.trim()) || ch.className;
          const prev = LAST[key];
          const now = { x: R.left, y: R.top };
          LAST[key] = now; dbg.assigned++;
          if (dbg.keys.length < 4 && !dbg.keys.includes(key)) dbg.keys.push(String(key).slice(0,24));
          if (prev) { dbg.withPrev++; dbg.maxD = Math.max(dbg.maxD, Math.abs(now.x - prev.x), Math.abs(now.y - prev.y)); }
          const dx = prev ? Math.abs(now.x - prev.x) : 0, dy = prev ? Math.abs(now.y - prev.y) : 0;
          // 한 프레임에 60px 넘게 뛰면 걷기가 아니라 **배치 점프**다(초기 배치·재렌더) → 판정 제외
          if (dx > 60 || dy > 60) continue;
          const walking = prev && (dx > 0.5 || dy > 0.5);
          if (!walking) continue;
          // 뷰포트 밖은 **칠해진 것을 잴 수 없다** — elementFromPoint 가 null 을 준다.
          // 「안 보이는 것」을 「가려진 것」으로 세면 거짓 양성이다(무정보 ≠ 위반)
          if (R.top < 4 || R.bottom > innerHeight - 4 || R.left < 4 || R.right > innerWidth - 4) continue;

          frames.push({ t: Math.round(performance.now() - t0), key, x: Math.round(R.left + R.width / 2), y: Math.round(R.top + R.height / 2) });

          // 검사 1. 잘림·가림 — 해부 4점
          // 걷는 동안 다리는 ±14~20° 스윙한다(rig §2) → 다리 해부점은 제 자리에 없다.
          // 머리·몸통만 본다 — 잘림·가림은 이 둘로 충분히 드러난다
          const PARTS = ANATOMY.filter(a => a[2] === "머리" || a[2] === "몸통");
          const missing = PARTS.filter(([vx, vy]) =>
            !hit(R.left + (vx / 40) * R.width, R.top + (vy / 60) * R.height)).map(a => a[2]);
          if (missing.length) viol.push({ t: frames.at(-1).t, kind: "clipped", detail: missing.join("·") });

          // 검사 2·3. 방 경계를 넘는 프레임 — 개구부 겹침과 문짝 상태
          for (const room of document.querySelectorAll(".room")) {
            const Q = room.getBoundingClientRect();
            const crossing = (R.left < Q.left && R.right > Q.left) || (R.left < Q.right && R.right > Q.right);
            const yOverlap = R.bottom > Q.top && R.top < Q.bottom;
            if (!crossing || !yOverlap) continue;
            const side = R.left < Q.left ? "l" : "r";
            const door = room.querySelector(`.door.${side}`);
            const way = door && door.querySelector(".way");
            if (!way) { viol.push({ t: frames.at(-1).t, kind: "boundary", detail: `${side}측 문 없음` }); continue; }
            const W = way.getBoundingClientRect();
            const ov = Math.max(0, Math.min(R.bottom, W.bottom) - Math.max(R.top, W.top));
            const ratio = ov / (R.height || 1);
            if (ratio < 0.6) viol.push({ t: frames.at(-1).t, kind: "boundary", detail: `개구부 겹침 ${(ratio * 100).toFixed(0)}%` });
            if (!door.classList.contains("open")) {
              const head = room.querySelector(".head");
              const openCnt = document.querySelectorAll(".door.open").length;
              // 규격: 문짝은 항상 열림 고정(room §5-6 [정정]) → 닫힌 문이 있으면 위반
              viol.push({ t: frames.at(-1).t, kind: "door-closed",
                detail: `${(head ? head.textContent.trim().slice(0, 14) : "?")} ${side}측 · 화면 전체 열린 문 ${openCnt}개` });
            }
          }
        }
        const el = performance.now() - t0;
        if (frames.length === 0 && el > 2000 && tries < 3) { tries++; fire(); }
        if (el < 12000) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });

    // 검사 6. 배치 — **앉은 사람이 문·제목과 겹치면 안 된다**(room §3).
    // 「문간에 서 있는 상태」는 규격에 없다 → 겹쳐 보이면 배치 결함이다(tw 요구 항목).
    {
      for (const room of document.querySelectorAll(".room")) {
        const head = room.querySelector(".head");
        const H = head ? head.getBoundingClientRect() : null;
        const doors = [...room.querySelectorAll(".door")].map(d => d.getBoundingClientRect());
        const Q = room.getBoundingClientRect();
        for (const ch of document.querySelectorAll(".char")) {
          if (ch.classList.contains("walk")) continue;          // 걷는 사람은 문을 지난다
          const B = (ch.querySelector(".body") || ch).getBoundingClientRect();
          const cx = B.left + B.width / 2, cy = B.top + B.height / 2;
          if (cx < Q.left || cx > Q.right || cy < Q.top || cy > Q.bottom) continue;
          const who = (ch.querySelector(".tag")?.textContent || "?").trim();
          for (const D of doors)
            if (B.left < D.right && B.right > D.left && B.top < D.bottom && B.bottom > D.top)
              viol.push({ t: 0, kind: "seat-door", detail: `${who} 몸통이 문과 겹침` });
          if (H && B.top < H.bottom)
            viol.push({ t: 0, kind: "seat-head", detail: `${who} 몸통이 제목 영역 침범` });
        }
      }
    }

    // 검사 5. 좌표 정체 — walk 상태인데 안 움직이면 문 앞 주차다(tw 검수 실패에서 추가).
    // 「가장자리에 있으니 보행 중이겠지」로 읽으면 통과시킨다 — **움직였는지를 본다.**
    const STALL_MS = 1500;
    {
      const seqS = {};
      for (const f of frames) (seqS[f.key] ||= []).push(f);
      for (const [who, list] of Object.entries(seqS)) {
        let start = null;
        for (let i = 1; i < list.length; i++) {
          const same = list[i].x === list[i - 1].x && list[i].y === list[i - 1].y;
          if (same) { if (start === null) start = list[i - 1].t; }
          else {
            if (start !== null && list[i - 1].t - start >= STALL_MS)
              viol.push({ t: start, kind: "stalled", detail: `${who} ${list[i - 1].t - start}ms 고정` });
            start = null;
          }
        }
        if (start !== null && list.at(-1).t - start >= STALL_MS)
          viol.push({ t: start, kind: "stalled", detail: `${who} ${list.at(-1).t - start}ms 고정` });
      }
    }

    // 검사 4. 경로 직교성 — **사람별로** 이어야 한다. 서로 다른 캐릭터의 프레임을
    // 이어 붙이면 남의 자리로 「점프」한 것이 대각선으로 잡힌다(첫 판정에서 실제로 겪었다)
    const seq = {};
    for (const f of frames) (seq[f.key] ||= []).push(f);
    for (const list of Object.values(seq)) for (let i = 1; i < list.length; i++) {
      const frames2 = list;
      // 프레임이 중간에 걸러졌으면(뷰포트 밖 등) 두 점 사이가 벌어져 대각선처럼 보인다
      // → **연속 프레임끼리만** 비교한다
      if (frames2[i].t - frames2[i - 1].t > 40) continue;
      const dx = Math.abs(frames2[i].x - frames2[i - 1].x), dy = Math.abs(frames2[i].y - frames2[i - 1].y);
      // bob(±1.5px, rig §2)이 세로로 흔들리므로 문턱은 그보다 커야 한다
      if (dx > 4 && dy > 4) { viol.push({ t: frames2[i].t, kind: "diagonal", detail: `${frames2[i].key} dx=${dx} dy=${dy}` }); break; }
    }

    return { pair: pair || ['?','?'], why, frames: frames.length, viol, dbg };
  });

  if (report.skipped) { console.log("건너뜀:", report.skipped); await browser.close(); process.exit(2); }

  console.log(`방문 쌍: ${report.pair.join(" → ")} · 이동 프레임 ${report.frames}개`);
  if (report.dbg) console.log("  계측:", JSON.stringify(report.dbg), report.why ? `· why=${report.why}` : "");
  if (!report.frames) {
    console.log("⚠ 이동 프레임 0 — 「걷는 캐릭터」를 한 프레임도 못 봤다.");
    console.log("  이건 통과가 아니라 무정보다(불변식 23). 발동 훅·클래스명부터 확인하라.");
    await browser.close(); process.exit(2);
  }
  const byKind = {};
  for (const v of report.viol) (byKind[v.kind] ||= []).push(v);
  for (const k of ["clipped", "boundary", "door-closed", "diagonal", "stalled", "seat-door", "seat-head"])
    console.log(`  ${k.padEnd(12)} ${byKind[k] ? `위반 ${byKind[k].length}건 — 예: t=${byKind[k][0].t}ms ${byKind[k][0].detail}` : "위반 없음"}`);
  console.log(report.viol.length ? "\n불합격" : "\n통과 — 좌표축(dev)과 렌더축(design) 둘 다 초록");
  await browser.close();
  process.exit(report.viol.length ? 1 : 0);
})();
