/* 라벨 폭 실측 — 화면 사전의 행위 라벨(act.*)을 **그 화면의 칩 스타일**로 재서 칩 상한(.verb max-width 60%)에 잘리는 것을 센다.
 * 촬영 프레임엔 그 순간 떠 있는 라벨만 찍히므로(「Talking with a teammate」만 잘렸다), 사전 전체를 한 번에 잰다.
 * 사용: cmd.exe /c "set NODE_PATH=<playwright node_modules>&& node measure-labels.cjs [ko|en]"
 * ⚠ 측정용 span 을 headless 사본에 끼운다 — 라이브 화면엔 아무것도 안 쓴다. 잰 값은 그 활자(Galmuri)·그 뷰포트(880) 기준 */
const { chromium } = require("playwright");
const fs = require("fs");
const LANG = process.argv[2] || "en";
const html = fs.readFileSync("C:\\dev\\ai-team-office\\collector\\office.html", "utf8");
// 사전 블록: `ko: {` … `en: {` … — 언어 블록 안의 "act.xxx": "라벨" 만 뽑는다
const block = html.split(new RegExp("\\n\\s*" + LANG + ": \\{"))[1]?.split(/\n\s*\},?\n/)[0] || "";
const labels = [...block.matchAll(/"(act\.[a-z]+)":\s*"([^"]+)"/g)].map(m => ({ key: m[1], text: m[2] }));
if (!labels.length) { console.error("사전에서 act.* 를 못 뽑았다 — office.html 구조가 바뀌었나"); process.exit(2); }
(async () => {
  const b = await chromium.launch({ headless: true });
  const page = await (await b.newContext({ viewport: { width: 880, height: 1100 }, deviceScaleFactor: 1, colorScheme: "dark" })).newPage();
  await page.addInitScript((lang) => { try { localStorage.setItem("openfloor.lang", lang); } catch {} }, LANG);
  await page.goto("http://localhost:8788/office.html", { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__state && document.querySelector(".room .task"), null, { timeout: 15000 });
  await page.evaluate(async () => { await document.fonts.ready; });
  const fonts = await page.evaluate(() => [...new Set([...document.fonts].filter(f => f.status === "loaded").map(f => f.family))]);
  if (!fonts.some(f => /Galmuri/i.test(f))) { console.error("Galmuri 미로드 — 폭이 다른 활자다. 중단"); await b.close(); process.exit(5); }
  const out = await page.evaluate((labels) => {
    const task = document.querySelector(".room .task"); const cs = getComputedStyle(task);
    const content = task.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const probe = document.createElement("span"); probe.className = "verb"; probe.style.maxWidth = "none"; probe.style.position = "absolute"; probe.style.visibility = "hidden";
    task.appendChild(probe);
    const cap = Math.floor(content * 0.6);   // .verb{max-width:60%} — 부모 내용 폭 기준
    const rows = labels.map(l => { probe.textContent = l.text; const w = probe.getBoundingClientRect().width; return { ...l, w: Math.round(w), cap, cut: w > cap }; });
    probe.remove();
    return { content: Math.round(content), cap, rows };
  }, labels);
  console.log(`언어 ${LANG} · 활자 ${fonts.join("/")} · .task 내용 폭 ${out.content}px · 칩 상한 ${out.cap}px · 라벨 ${out.rows.length}개 중 잘림 ${out.rows.filter(r => r.cut).length}개`);
  for (const r of out.rows) console.log(`${r.cut ? "잘림 " : "     "} ${r.key.padEnd(14)} ${String(r.w).padStart(4)}px  ${r.text}`);
  await b.close();
})();
