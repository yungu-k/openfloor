/* 이동 시각 검수기 (design) — dev 의 verify-path-v1.cjs 와 **다른 축**이다.
 *   dev : 요소 좌표로 「경계를 넘는 프레임의 y 가 개구부 안인가」를 잰다
 *   여기: **실제로 칠해진 결과**를 잰다 — elementFromPoint 는 z-order·clip·transform 을
 *         모두 반영한 히트 테스트라, 좌표가 맞아도 그림이 틀리면 여기서 잡힌다
 *
 * 사용: node check-motion.cjs <url|file>   (기본값 = 픽스처)
 *   NODE_PATH=%USERPROFILE%\work\webapp\node_modules 로 Windows node 에서 돌린다
 */
const { chromium } = require("playwright");

const TARGET = process.argv[2] ||
  "file:///C:/dev/ai-team-office/docs/design/fixture-motion.html";

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await browser.newPage({ viewport: { width: 1200, height: 1100 } });
  await page.goto(TARGET);
  await page.waitForTimeout(300);

  const results = await page.evaluate(() => {
    const OUT = [];
    const hit = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el ? el.closest(".char") : null;
    };

    for (const box of document.querySelectorAll("[data-case]")) {
      const name = box.dataset.case;
      const expect = box.dataset.expect;
      const fails = [];
      const room = box.querySelector(".room");
      const char = box.querySelector("[data-char]");
      const door = box.querySelector("[data-door]");
      const way = door && door.querySelector(".way");
      const R = room.getBoundingClientRect();
      const C = char.getBoundingClientRect();
      const W = way ? way.getBoundingClientRect() : null;

      // ── 검사 1. 잘림·가림: **리그 해부 지점**(rig §1 viewBox 40×60)이 전부 칠해졌는가.
      // 경계 상자 격자로 세면 SVG 투명 영역까지 세어 정상도 「50% 잘림」으로 나온다
      // (첫 자체 시험에서 이 거짓 양성이 잡혔다). 몸에 실제로 있는 점만 찍는다.
      const svg = char.querySelector("svg");
      const S = svg.getBoundingClientRect();
      const ANATOMY = { 머리: [20, 11], 몸통: [20, 32], "왼다리": [15.75, 50], "오른다리": [24.25, 50] };
      const missing = [];
      for (const [part, [vx, vy]] of Object.entries(ANATOMY)) {
        const x = S.left + (vx / 40) * S.width;
        const y = S.top + (vy / 60) * S.height;
        if (!hit(x, y)) missing.push(part);
      }
      if (missing.length) fails.push(`clipped(가려진 부위: ${missing.join("·")})`);

      // ── 검사 2. 경계 통과 지점: 카드 밖에서 캐릭터가 칠해지는 y 대역이
      //    문 개구부 y 대역과 겹치는가 (칠해진 것 기준, 좌표 선언 아님)
      const outX = R.right + 3;
      const paintedYs = [];
      for (let y = R.top; y <= R.bottom; y += 2) if (hit(outX, y)) paintedYs.push(y);
      if (paintedYs.length && W) {
        const lo = Math.min(...paintedYs), hi = Math.max(...paintedYs);
        const ov = Math.max(0, Math.min(hi, W.bottom) - Math.max(lo, W.top));
        const ratio = ov / (hi - lo || 1);
        if (ratio < 0.6)
          fails.push(`boundary(밖에 칠해진 대역의 ${(ratio * 100).toFixed(0)}%만 개구부와 겹침)`);
      }

      // ── 검사 3. 통과 중 문짝 상태 (조형 신호)
      if (paintedYs.length && door && !door.classList.contains("open"))
        fails.push("door-closed(통과 중인데 문짝이 닫혀 있다)");

      // ── 검사 4. 경로 직교성: 각 구간은 한 축만 변해야 한다
      if (box.dataset.path) {
        const p = JSON.parse(box.dataset.path);
        for (let i = 1; i < p.length; i++) {
          const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1];
          if (dx !== 0 && dy !== 0) { fails.push(`diagonal(구간 ${i}: dx=${dx}, dy=${dy})`); break; }
        }
      }

      OUT.push({ name, expect, verdict: fails.length ? "fail" : "pass", fails });
    }
    return OUT;
  });

  // ── 자체 시험: 기대와 실제가 갈리면 검수기 자신이 불합격이다
  let selfOk = true;
  console.log("case            기대            판정   근거");
  for (const r of results) {
    const expectPass = r.expect === "pass";
    const kindOk = expectPass
      ? r.verdict === "pass"
      : r.verdict === "fail" && r.fails.some(f => f.startsWith(r.expect.split(":")[1]));
    if (!kindOk) selfOk = false;
    console.log(
      `${r.name.padEnd(15)} ${r.expect.padEnd(15)} ${(kindOk ? "OK  " : "MISS")}   ${r.fails.join(" · ") || "-"}`
    );
  }
  console.log(selfOk
    ? "\n자체 시험 통과 — 이 검수기는 빨강을 낼 수 있다. 라이브에 써도 된다."
    : "\n자체 시험 실패 — 기대한 위반을 못 잡거나 정상을 잡았다. 고치기 전에는 쓰지 마라.");

  await browser.close();
  process.exit(selfOk ? 0 : 1);
})();
