const { chromium } = require("playwright");
const { assertNoZoom, saveShot } = require("./shotkit.cjs");
const OUT = "C:\\dev\\ai-team-office\\docs\\design\\zoom-room.png";
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 4 });
  await p.goto("http://localhost:8788/office.html", { waitUntil: "networkidle" });
  await p.waitForTimeout(1800);
  await assertNoZoom(p);
  const room = p.locator('.room').first();
  await saveShot(f => room.screenshot({ path: f }), OUT);
  console.log(JSON.stringify(await p.evaluate(() => {
    const d = document.querySelector('.door'); const c = getComputedStyle(d);
    const r = d.getBoundingClientRect();
    return { w:Math.round(r.width), h:Math.round(r.height), bg:c.backgroundColor,
             bl:c.borderLeft, br:c.borderRight, radius:c.borderRadius, pos:c.position };
  })));
  await b.close();
})();
