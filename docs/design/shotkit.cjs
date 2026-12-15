/* 촬영 도구 공용 안전장치.
 *
 * 2026-09-10, PM 숙제(「파괴적 동작이 검증 앞에 있는 자리」 전수)에서 나왔다.
 * shot/shot-live/shot-door/audit-board 넷이 전부 **고정 파일명에 곧바로 덮어썼다.**
 * 촬영이 성공했는지, 그 판이 찍을 만한 판이었는지 확인하기 전에 옛 증거가 이미 없다.
 * gif/capture.cjs 가 프레임 240장을 날린 것과 같은 계열이고, audit-board-aside.png 는
 * .gitignore 라 git 으로도 못 되살린다.
 *
 * 두 가지를 건다.
 *   ① assertNoZoom — zoom 이 걸린 판은 좌표가 어긋난 채로 찍힌다. 찍기 전에 멈춘다.
 *   ② saveShot     — 임시 이름으로 찍고, **찍힌 걸 확인한 뒤에** 옛 파일을 밀어낸다.
 *                    한 세대(.prev.png)는 남긴다.
 */
const fs = require("fs");

async function assertNoZoom(page) {
  const z = await page.evaluate(() => getComputedStyle(document.body).zoom);
  if (z && z !== "1" && z !== "normal") {
    console.error(`body zoom 이 ${z} 다 — 자리 좌표가 어긋난 채로 찍힌다. 촬영 중단`);
    process.exit(4);
  }
}

/* shoot: (path) => Promise — page.screenshot 이든 locator.screenshot 이든 받는다 */
async function saveShot(shoot, dest) {
  const tmp = dest.replace(/\.png$/i, "") + ".new.png";
  const prev = dest.replace(/\.png$/i, "") + ".prev.png";
  fs.rmSync(tmp, { force: true });
  await shoot(tmp);

  const st = fs.existsSync(tmp) && fs.statSync(tmp);
  if (!st || st.size === 0) {
    console.error(`촬영이 파일을 안 남겼다 → ${tmp}. 옛 파일은 그대로 둔다`);
    process.exit(5);
  }
  /* 여기서부터가 파괴다. 위 확인을 통과한 뒤에만 온다. */
  if (fs.existsSync(dest)) {
    fs.rmSync(prev, { force: true });
    fs.renameSync(dest, prev);
  }
  fs.renameSync(tmp, dest);
  console.log(`찍었다 → ${dest} (${st.size}B)${fs.existsSync(prev) ? `, 직전 판은 ${prev}` : ""}`);
}

module.exports = { assertNoZoom, saveShot };
