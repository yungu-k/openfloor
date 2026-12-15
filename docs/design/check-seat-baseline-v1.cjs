// 자리 기준선 검사 S1~S4 (design, 2026-10-16)
//
// 대상: collector/office.html — 한 방 한 줄에 **일하는 사람(선 자세)과 쉬는/차례인 사람(앉은 자세)**이
// 섞일 때 책상·이름표·발이 한 선에 서는가. 오너 지적(10-16): 방 하나에 책상 높이가 둘이라
// 「한 사람만 틀어져 있다」로 보였다. 원인은 좌표가 아니라 **몸 상자** — 앉은 몸(15줄)이 선 몸(17줄)보다
// 짧은데 책상·이름표가 몸 뒤에 붙는 형제라, 짧아진 만큼 그 사람 책상만 올라갔다.
//
// ⚠ 이 검사는 **빨강을 낼 수 있어야 한다**(불변식 23). 검사마다 조형을 만드는 줄 하나를 지운 판을
//   같이 띄워 빨강이 실제로 나는지 본다. 빨강을 못 만든 검사는 「눈없음」으로 적고 초록으로 안 센다.
//
// 모션은 끈다 — bob(steps(1), -3px)이 몸만 들어 올려 **찍는 순간에 따라** 수가 달라진다.
//
// 실행: node docs/design/check-seat-baseline-v1.cjs     (종료 0 통과 · 1 실패 · 2 못 쟀다)
const { chromium } = require("playwright");
const http = require("http");
const fs = require("fs");
const path = require("path");

const HTML = path.resolve(__dirname, "..", "..", "collector", "office.html");

// 픽스처 — 합성 이름·방. 한 방 한 줄에 working(선) · idle(앉음)을 같이 두고,
// 둘째 줄에 waiting(앉음+커서)을 둔다. 라운지·회의실 앉음도 같이 그려 다른 구역이 안 깨지나 본다.
const STATE = {
  generated_at: new Date().toISOString(),
  counts: { working: 3, waiting: 1, idle: 2, offline: 0 },
  zone_names: { lounge: "라운지", meeting: "회의실", unassigned: "미배정", offboard: "퇴근 보드" },
  rooms: ["가방"], projects: ["프로젝트"],
  meetings: [{ a: "무", b: "기", age_sec: 60 }], visits: [], room_last_sec: { "가방": 3 },
  rooms_unmatched: [], paths_seen: 9,
  rooms_history: { state: "ok", since: null, error: "" },
  sources: [], sources_unread: [],
  members: [
    { name: "갑", room: "가방", status: "working", blocked: false, age_sec: 4,
      act: "code", act_label: "코드", act_target: "", motion: "type", verb: "", target: "", project: "프로젝트" },
    { name: "병", room: "가방", status: "idle", blocked: false, age_sec: 3000,
      act: "read", act_label: "읽기", act_target: "", motion: "none", verb: "", target: "", project: "" },
    { name: "을", room: "가방", status: "waiting", blocked: false, age_sec: 240,
      act: "talk", act_label: "대화", act_target: "", motion: "none", verb: "", target: "", project: "프로젝트" },
    { name: "정", room: null, status: "idle", blocked: false, age_sec: 4000,
      act: "", act_label: "", act_target: "", motion: "none", verb: "", target: "", project: "" },
    { name: "무", room: "가방", status: "working", blocked: false, age_sec: 30,
      act: "talk", act_label: "대화", act_target: "", motion: "none", verb: "", target: "", project: "" },
    { name: "기", room: "가방", status: "working", blocked: false, age_sec: 30,
      act: "talk", act_label: "대화", act_target: "", motion: "none", verb: "", target: "", project: "" },
  ],
};

// 화면에서 읽는 자리 수치 — 이름 → {요소top, 몸top, 몸bottom, 책상top, 이름표top, 커서bottom, 자세}
async function seats(page) {
  return await page.evaluate(() => {
    const out = {};
    for (const el of document.querySelectorAll(".char")) {
      const tag = el.querySelector(".tag"), svg = el.querySelector("svg"), desk = el.querySelector(".desk");
      const turn = el.querySelector(".turnb");
      if (!tag || !svg) continue;
      const r = el.getBoundingClientRect(), sr = svg.getBoundingClientRect();
      const deskOn = desk && getComputedStyle(desk).display !== "none";
      const turnOn = turn && getComputedStyle(turn).display !== "none";
      out[tag.textContent] = {
        sit: el.classList.contains("sit"),
        elTop: Math.round(r.top), bodyTop: Math.round(sr.top), bodyBottom: Math.round(sr.bottom),
        deskTop: deskOn ? Math.round(desk.getBoundingClientRect().top) : null,
        tagTop: Math.round(tag.getBoundingClientRect().top),
        turnBottom: turnOn ? Math.round(turn.getBoundingClientRect().bottom) : null,
      };
    }
    return out;
  });
}

const CHECKS = [
  { id: "S1", what: "한 방 한 줄에서 책상·이름표 윗선이 하나다 — 앉았다고 책상이 올라가지 않는다",
    kill: '${drop ? ` style="margin-top:${drop}px"` : ""}',
    run: async p => { const s = await seats(p);
      const a = s["갑"], b = s["병"];
      return !!a && !!b && a.elTop === b.elTop && a.deskTop === b.deskTop && a.tagTop === b.tagTop; } },

  { id: "S2", what: "같은 줄에서 발선도 하나다 — 책상이 다리를 덮는 깊이가 사람마다 다르지 않다",
    kill: '${drop ? ` style="margin-top:${drop}px"` : ""}',
    run: async p => { const s = await seats(p);
      return !!s["갑"] && !!s["병"] && s["갑"].bodyBottom === s["병"].bodyBottom; } },

  // 눈은 S1·S2 와 같은 줄을 쓴다 — 자세 분기 자체를 지우면 `else` 가 떠서 **화면이 통째로 죽고**,
  // 그 빨강은 「이 검사가 조형을 본다」의 증거가 아니다(죽은 화면은 아무 검사나 빨강이다)
  { id: "S3", what: "앉은 사람은 머리가 더 낮다 — 「앉았다」가 그림에 보인다",
    kill: '${drop ? ` style="margin-top:${drop}px"` : ""}',
    run: async p => { const s = await seats(p);
      const a = s["갑"], b = s["병"];
      return !!a && !!b && a.sit === false && b.sit === true && b.bodyTop - a.bodyTop >= 3; } },

  { id: "S4", what: "차례 커서는 앉은 머리 바로 위다 — 윗줄 이름표와 아랫줄 머리 사이에 뜨지 않는다",
    kill: ".char.sit .turnb{top:-11px}",
    run: async p => { const s = await seats(p);
      const w = s["을"];
      if (!w || !w.sit || w.turnBottom == null) return false;
      const gap = w.bodyTop - w.turnBottom;       // 커서 아래선 ↔ 머리 윗선
      return gap >= 0 && gap <= 6; } },
];

function serve(htmlText) {
  return new Promise(res => {
    const srv = http.createServer((req, rep) => {
      const u = req.url.split("?")[0];
      if (u === "/" || u === "/office.html") {
        rep.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return rep.end(htmlText);
      }
      if (u === "/out/state.json") {
        rep.writeHead(200, { "Content-Type": "application/json" });
        return rep.end(JSON.stringify(STATE));
      }
      rep.writeHead(404).end();
    });
    srv.listen(0, "127.0.0.1", () => res(srv));
  });
}

async function open(b, htmlText) {
  const srv = await serve(htmlText);
  const page = await b.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto(`http://127.0.0.1:${srv.address().port}/office.html?lang=ko`, { waitUntil: "networkidle" });
  await page.waitForSelector(".char", { timeout: 5000 }).catch(() => {});
  await page.addStyleTag({ content: "*{animation:none !important;transition:none !important}" });
  await page.waitForTimeout(350);
  return { page, srv };
}

(async () => {
  const src = fs.readFileSync(HTML, "utf8");
  const browser = await chromium.launch({ channel: "msedge", headless: true }).catch(() => chromium.launch({ headless: true }));
  let pass = 0, fail = 0, blind = 0;

  const base = await open(browser, src);
  for (const c of CHECKS) {
    let ok = false, err = "";
    try { ok = await c.run(base.page); } catch (e) { err = e.message; }

    // 눈 확인 — 그 조형을 만드는 줄을 지운 판에서 같은 검사가 빨강이어야 한다
    let red = null;
    if (src.indexOf(c.kill) < 0) red = "변이 문자열 없음";
    else if (src.indexOf(c.kill) !== src.lastIndexOf(c.kill)) red = "변이 문자열이 여러 곳";
    else {
      const m = await open(browser, src.replace(c.kill, ""));
      try { red = (await c.run(m.page)) ? "변이판도 통과" : null; } catch { red = null; }
      await m.page.close(); m.srv.close();
    }

    if (red) { blind++; console.log(`  눈없음 ${c.id} ${c.what}  (${red})`); }
    else if (ok) { pass++; console.log(`  PASS ${c.id} ${c.what}`); }
    else { fail++; console.log(`  FAIL ${c.id} ${c.what}${err ? "  — " + err : ""}`); }
  }

  const s = await seats(base.page);
  console.log("\n자리 수치 (요소top · 몸top..bottom · 책상top · 이름표top · 자세)");
  for (const [n, v] of Object.entries(s))
    console.log(`  ${n.padEnd(3)} ${String(v.elTop).padStart(4)} · ${String(v.bodyTop).padStart(4)}..${String(v.bodyBottom).padStart(4)}` +
      ` · ${String(v.deskTop ?? "-").padStart(4)} · ${String(v.tagTop).padStart(4)} · ${v.sit ? "앉음" : "섬"}`);

  await base.page.close(); base.srv.close();
  await browser.close();
  console.log(`\n통과 ${pass} / 실패 ${fail} / 눈없음 ${blind}`);
  process.exit(blind ? 2 : fail ? 1 : 0);
})();
