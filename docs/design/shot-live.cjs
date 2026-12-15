const { chromium } = require("playwright");
const { assertNoZoom, saveShot } = require("./shotkit.cjs");
const OUT = "C:\\dev\\ai-team-office\\docs\\design\\live-v3.png";
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  await p.goto("http://localhost:8788/office.html", { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  await assertNoZoom(p);
  await saveShot(f => p.screenshot({ path: f, fullPage: true }), OUT);
  await b.close();
})();
