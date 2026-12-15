const { chromium } = require("playwright");
const { assertNoZoom, saveShot } = require("./shotkit.cjs");
const OUT = "C:\\dev\\ai-team-office\\docs\\design\\mockup-v3.png";
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await browser.newPage({ viewport: { width: 1420, height: 1000 }, deviceScaleFactor: 2 });
  await page.goto("file:///C:/dev/ai-team-office/docs/design/mockup-v3.html");
  await page.waitForTimeout(400);
  await assertNoZoom(page);
  await saveShot(p => page.screenshot({ path: p, fullPage: true }), OUT);
  await browser.close();
})();
