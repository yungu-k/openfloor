/* GIF 를 **브라우저로 재생시켜 그 화면을 캡처**한다(캡처 규칙 3 — 프레임 PNG 의 초록을 최종물의 초록으로 읽지 않는다)
 * 사용: cmd.exe /c "set NODE_PATH=<playwright 있는 node_modules>&& node view-gif.cjs <파일.gif> <출력.png> [대기ms]"
 * 두 시점(0ms·대기ms)을 한 장에 위아래로 놓는다 — 한 장이면 「움직였다」를 못 본다 */
const { chromium } = require("playwright");
const path = require("path");
const gif = path.resolve(process.argv[2]), out = path.resolve(process.argv[3] || "_final-view-v4.png");
const waitMs = Number(process.argv[4] || 2500);
(async () => {
  const b = await chromium.launch({ headless: true });
  const p = await (await b.newContext({ viewport: { width: 1000, height: 1800 }, deviceScaleFactor: 1 })).newPage();
  const url = "file:///" + gif.replace(/\\/g, "/");
  // about:blank(setContent) 에서는 file:// 이미지를 못 읽는다(원본 정책) — 호스트 HTML 도 file:// 로 띄운다
  const host = path.join(path.dirname(gif), "_final-view-host.html");
  require("fs").writeFileSync(host, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#333"><img id="a" src="${url}" style="display:block"><div id="t" style="color:#fff;font:14px monospace;padding:6px"></div><img id="b" src="${url}?2" style="display:block"></body>`);
  await p.goto("file:///" + host.replace(/\\/g, "/"));
  await p.waitForFunction(() => document.getElementById("a").complete && document.getElementById("a").naturalWidth > 0, null, { timeout: 15000 });
  const nat = await p.evaluate(() => { const a = document.getElementById("a"); return [a.naturalWidth, a.naturalHeight]; });
  // 아래 그림은 waitMs 만큼 늦게 다시 붙여 다른 시점을 보인다
  await p.evaluate(() => { document.getElementById("b").style.visibility = "hidden"; });
  await p.waitForTimeout(waitMs);
  await p.evaluate(({ url, waitMs }) => { const b = document.getElementById("b"); b.src = url + "?3"; b.style.visibility = "visible";
    document.getElementById("t").textContent = "위: 재생 " + waitMs + "ms 뒤 · 아래: 그 순간 새로 시작(0ms)"; }, { url, waitMs });
  await p.waitForTimeout(80);
  await p.screenshot({ path: out, fullPage: true });
  console.log(JSON.stringify({ natural: nat, out }));
  await b.close();
})();
