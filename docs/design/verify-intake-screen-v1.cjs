// 인테이크 화면 검사 — design 표시 규격 `owner-intake-display-v1.md` D1~D13
// 명세 판: planner v1-c (`5e2f8f6`) · design 핸드오프 (`bf32330`)
//
// ⚠ **design 검사(`check-intake-display-v1.cjs`)와 재는 것이 같고 모는 방법이 다르다.**
// 거기는 시안을 `?broken=<키>` 질의로 깬다. **그 훅을 운영 코드에 안 넣는다** —
// `office.html` 에 「일부러 규격을 깨는 분기」가 생기면 **그 분기가 언젠가 켜진다.**
// ⇒ 여기서는 **데이터를 갈아 끼워** 같은 것을 잰다. 빨강 증명은 `--old <파일>` 로
// 망가뜨린 사본을 route 에 끼운다(원본 무접촉) — 이 저장소가 쓰는 방식 그대로다.
//
// 실행:
//   powershell.exe -NoProfile -Command '$env:NODE_PATH="...\node_modules"; node <이 파일>; exit $LASTEXITCODE'
//
// 🔴 **`exit $LASTEXITCODE` 를 빼지 마라.** PowerShell 은 **자식의 종료 코드를 안 넘긴다** —
// node 가 2 를 내도 호출한 쪽은 **1** 을 받는다(실측: 2 → 1). 그러면 이 검사의 세 상태가
// **한 모양으로 뭉개진다**:
//   1 = 검사가 빨강   ·   2 = 변이 무효/판정 보류   ·   3 = 감시가 죽음
// 「실패」와 「못 쟀다」와 「감시가 죽었다」를 갈라 놓고 **전달 경로에서 도로 합쳐졌다.**
const { chromium } = require("playwright");
const fs = require("fs");

const OLD = process.argv.includes("--old");
const OLD_HTML = OLD ? process.argv[process.argv.indexOf("--old") + 1] : "";
const URL = "http://localhost:8788/office.html";

const H = (n) => new Date(Date.now() - n * 3600000).toISOString();

// 합성 카드. ⚠ 실명·사내 식별자·고객사 없음.
const OWNER = {
  items: [
    { id: "w-1", origin: "owner", ask: "차트 배치를 다시 보자", title: "차트 배치", at: H(30) },
    { id: "w-2", origin: "owner", ask: "메일 문구 손보자", title: "메일 문구", at: H(4) },
    { id: "w-3", origin: "owner", ask: "토글 확인해줘", title: "다국어 토글", at: H(2) },
    { id: "w-4", origin: "owner", ask: "훅 승인 건", title: "훅 승인", at: H(72) },
    { id: "w-5", origin: "owner", ask: "색 확정", title: "차트 색", at: H(26) },
    { id: "w-6", origin: "owner", ask: "인증서 갱신", title: "인증서 갱신", at: H(50) },
    { id: "w-7", origin: "owner", ask: "끝난 것", title: "끝난 건", at: H(100), closed: true },
    { id: "w-8", origin: "owner", ask: "참조가 닫힌 것", title: "풀린 카드", at: H(20) },
    { id: "w-9", origin: "owner", ask: "없는 참조", title: "참조 미상", at: H(20) },
    // origin 이 **없는** 카드 — 「출처 미상」이 떠야 한다
    { id: "w-10", ask: "출처를 모르는 것", title: "출처 없음", at: H(6) },
    // 전사 카드 둘 — 확인 전/후
    { id: "r-1", origin: "relay", at: H(9) },
    { id: "r-2", origin: "relay", at: H(9), ask: "옮겨 적힌 뒤 확인된 것",
      confirmed_at: "2026-09-11T10:22:00+09:00" },
    // 순환 둘 + 그 고리에 **붙은 꼬리** 하나 — 꼬리는 순환이 아니다
    { id: "w-20", origin: "owner", title: "고리 A", at: H(12) },
    { id: "w-21", origin: "owner", title: "고리 B", at: H(12) },
    { id: "w-22", origin: "owner", title: "고리에 붙은 꼬리", at: H(12) },
    // 「우리 차례」를 상한 위로 채운다 — 수선이 접히는지 보려면 접힘이 실제로 걸려야 한다
    { id: "w-30", origin: "owner", title: "평범 1", at: H(7) },
    { id: "w-31", origin: "owner", title: "평범 2", at: H(7) },
    { id: "w-32", origin: "owner", title: "평범 3", at: H(7) },
    { id: "w-33", origin: "owner", title: "평범 4", at: H(7) },
    { id: "w-34", origin: "owner", title: "평범 5", at: H(7) },
  ],
};
const PROG = {
  items: [
    { id: "w-1", state: "new", log: [] },
    { id: "w-2", state: "new", log: [] },
    { id: "w-3", state: "done_pending", assignee: "PM", seen_at: H(3), log: [] },
    { id: "w-4", state: "doing", assignee: "ops", seen_at: H(70), blocked_on: "owner",
      blocked_at: H(70), log: [] },
    { id: "w-5", state: "doing", assignee: "d2", seen_at: H(25), blocked_on: "card:w-9",
      blocked_at: H(25), log: [] },
    { id: "w-6", state: "doing", assignee: "ops", seen_at: H(48), blocked_on: "external",
      blocked_at: H(48), log: [] },
    { id: "w-8", state: "doing", assignee: "dev", seen_at: H(19), blocked_on: "card:w-7",
      blocked_at: H(19), log: [] },
    { id: "w-9", state: "doing", assignee: "dev", seen_at: H(19), blocked_on: "card:nope",
      blocked_at: H(19), log: [] },
    { id: "w-10", state: "seen", assignee: "dev", seen_at: H(5), log: [] },
    { id: "r-1", origin: "relay", state: "seen", assignee: "dev", seen_at: H(8),
      ask_relayed: "가끔 wsl 내에도 명령할 수 있으니 동기화가 필요하겠다",
      title_suggested: "WSL 입구", relay_note: "WSL 세션에서 들음 · 09-11 09:40", log: [] },
    { id: "r-2", origin: "relay", state: "seen", assignee: "dev", seen_at: H(8),
      ask_relayed: "옮겨 적힌 뒤 확인된 것", title_suggested: "확인된 전사", log: [] },
    { id: "w-20", state: "doing", assignee: "dev", seen_at: H(11), blocked_on: "card:w-21", blocked_at: H(11), log: [] },
    { id: "w-21", state: "doing", assignee: "dev", seen_at: H(11), blocked_on: "card:w-20", blocked_at: H(11), log: [] },
    { id: "w-22", state: "doing", assignee: "dev", seen_at: H(11), blocked_on: "card:w-20", blocked_at: H(11), log: [] },
    { id: "w-30", state: "doing", assignee: "dev", seen_at: H(6), log: [] },
    { id: "w-31", state: "doing", assignee: "dev", seen_at: H(6), log: [] },
    { id: "w-32", state: "doing", assignee: "dev", seen_at: H(6), log: [] },
    { id: "w-33", state: "doing", assignee: "dev", seen_at: H(6), log: [] },
    { id: "w-34", state: "doing", assignee: "dev", seen_at: H(6), log: [] },
  ],
};

async function open(page, owner, prog) {
  await page.route("**/out/intake.json", r =>
    owner === 404 ? r.fulfill({ status: 404, body: "" })
    : owner === "bad" ? r.fulfill({ status: 200, contentType: "application/json", body: "{{{" })
    : r.fulfill({ status: 200, contentType: "application/json; charset=utf-8",
                  body: JSON.stringify(owner) }));
  await page.route("**/out/intake-progress.json", r =>
    prog === 404 ? r.fulfill({ status: 404, body: "" })
    : prog === "bad" ? r.fulfill({ status: 200, contentType: "application/json", body: "{{{" })
    : r.fulfill({ status: 200, contentType: "application/json; charset=utf-8",
                  body: JSON.stringify(prog) }));
  // ⚠ **한국어로 고정한다.** 화면 기본은 영어(공개 대비)인데 규격 문구가 한국어라,
  // 안 맞추면 **구현이 맞는데 검사만 빨강**이 난다 — 실제로 처음에 다섯 건이 그랬다.
  // `addInitScript` 는 매 탐색 전에 돌아서 goto 보다 먼저 박힌다.
  await page.addInitScript(() => {
    try { localStorage.setItem("openfloor.lang", "ko"); } catch (e) {}
  });
  await page.goto(URL);
  await page.waitForFunction(() => window.__state, null, { timeout: 15000 });
  await page.waitForTimeout(700);
}


// 🔴 **무엇으로 쟀는지를 수와 같이 찍는다**(design2 `daad272`). 어제 「수에 판(HEAD)을
// 붙인다」를 규격에 올려 놓고 **엔진 판은 안 붙이고 있었다** — 오늘 `node_modules` 가
// 저장소에 생기면서 `NODE_PATH` 보다 먼저 잡혔고, **내 실측이 두 판에 걸쳤는데 못 짚었다.**
// **해석 경로까지** 찍는다 — 판만 찍으면 「왜 그 판인지」를 다음 사람이 또 판다.
function stamp(){
  let v = "?", where = "?";
  try { v = require("playwright/package.json").version; where = require.resolve("playwright"); }
  catch (e) {}
  let head = "?";
  try {
    const cp = require("child_process");
    head = cp.execSync("git rev-parse --short HEAD", { cwd: __dirname, encoding: "utf8" }).trim();
    if (cp.execSync("git status --porcelain -- ../../collector/office.html",
                    { cwd: __dirname, encoding: "utf8" }).trim()) head += " +더티";
  } catch (e) {}
  return `판: playwright ${v} (${where}) · HEAD ${head} · ${new Date().toISOString()}`;
}

// ── 자기시험 (`--selftest`) ──────────────────────────────────────────
// 🔴 **빨강 증명이 커밋에 안 남으면 다음 사람이 못 돌린다.** 여기 오기까지 나는 변이를
// 즉석에서 만들고 지웠다 — 그 순간에는 증명이 됐지만 **재현이 안 된다.** 변이를 박아 둔다.
//
// ⚠ **깨는 변이만 쓴다**(design2 지적). 「고치는 변이」는 **결함이 고쳐지는 순간 아무
// 일도 안 하게 되고, 그런데도 초록**이다 — 죽은 변이는 초록과 구분이 안 된다.
// ⇒ **변이가 아무 빨강도 못 내면 「무효」로 따로 세고 종료 코드 2** 를 낸다.
const MUTANTS = [
  { name: "norelay",     from: 'data-relay="1"', to: 'data-relay="0"',
    expect: ["D2", "D3", "D13"] },
  { name: "nozero",      from: 'if (!list.length && z !== "new") continue;',
    to: "if (!list.length) continue;", expect: ["D1"] },
  { name: "noblock",     from: '  if (c.blocked_on === "owner") return "mine";',
    to: '  if (c.state === "done_pending") return "mine";', expect: ["D8"] },
  { name: "noorigin",    from: '(!originKnown ? `<div class="oby">${esc(t("ui.in.originUnknown"))}</div>` : "") +',
    to: "", expect: ["D4"] },
  { name: "nocycle",     from: "  const cyc = cyclePath(c, all);", to: "  const cyc = null;",
    expect: ["D14"] },
  { name: "cyclealways", from: "  const cyc = cyclePath(c, all);",
    to: "  const cyc = c.blocked_on ? [c.id, c.id] : null;", expect: ["D15"] },
  { name: "noFixFirst",  from: "const FIX_FIRST = true;", to: "const FIX_FIRST = false;",
    expect: ["D17"] },
  { name: "foldOurs",    from: '    if (z === "done"){', to: '    if (z === "done" || z === "ours"){',
    expect: ["D18"] },
  { name: "promiseWord", from: 'tf("ui.in.moreDone", { n: moreN })',
    to: '"그 외 " + moreN + "건"', expect: ["D19"] },
  // ⚠ 중복은 **안 접히는 구획**(`wait`)에 심는다. 접히는 구획에 심으면 **접힘이 결함을
  // 접어** 깨진 판도 초록이 된다 — design 이 자기 D5 에서 실제로 밟은 자리다.
  { name: "dup",         from: "  for (const c of all) bucket[zoneOf(c, all)].push(c);",
    to: "  for (const c of all){ bucket[zoneOf(c, all)].push(c); bucket.wait.push(c); }",
    expect: ["D5"] },
  { name: "noForm",      from: "  ensureAskForm();     // 한 번만 만든다",
    to: "  void 0;              // 한 번만 만든다", expect: ["W1"] },
  // 🔴 입력칸을 **렌더가 지우는 영역 안으로** 되돌린다 — 오너가 신고한 그 상태다
  { name: "rerenderForm", from: 'document.getElementById("asideBody").innerHTML',
    to: 'document.getElementById("aside").innerHTML', expect: ["W2b"] },
  { name: "clearOnFail", from: "    paintAsk();\n  }\n}",
    to: "    const ta2 = document.getElementById(\"iaskT\"); if (ta2) ta2.value = \"\";\n    paintAsk();\n  }\n}",
    expect: ["W5"] },
  { name: "noWrap",      from: "        overflow-wrap:anywhere}", to: "        overflow-wrap:normal}",
    expect: ["Q1a"] },
  { name: "noTruncMark", from: "cut(c.title || c.title_suggested || c.ask || c.ask_relayed || c.id, c.id)",
    to: "(c.title || c.title_suggested || c.ask || c.ask_relayed || c.id)", expect: ["Q1b"] },
];

async function selftest(){
  const cp = require("child_process"), os = require("os"), path = require("path");
  // `--prove-guard` — 🔴 **감시가 실제로 잡는지 증명한다.** 아무 일도 안 하는 변이를
  // 하나 끼워 넣고 「무효」로 세어지는지 본다. **감시를 안 재면 「무효 0건」이
  // 「감시가 잘 돈다」인지 「감시가 죽었다」인지 모른다** — 늘 0 인 축이다.
  const MUT = process.argv.includes("--prove-guard")
    ? MUTANTS.concat([{ name: "noop(증명용)", from: "// ── 인테이크(오너 → 우리)",
                        to: "// ── 인테이크(오너 → 우리) ", expect: ["D1"] }])
    : MUTANTS;
  const SRC = path.resolve(__dirname, "..", "..", "collector", "office.html");
  const src = fs.readFileSync(SRC, "utf8");
  console.log(stamp());
  const rows = [];
  for (const m of MUT){
    if (!src.includes(m.from)){
      rows.push({ ...m, red: [], verdict: "무효", why: "변이 대상 문자열이 없다 — 코드가 바뀌었다" });
      continue;
    }
    const f = path.join(os.tmpdir(), "of-mut-" + m.name + ".html");
    fs.writeFileSync(f, src.replace(m.from, m.to), "utf8");
    const r = cp.spawnSync(process.execPath, [__filename, "--old", f],
                           { encoding: "utf8", timeout: 300000 });
    try { fs.unlinkSync(f); } catch (e) {}
    const line = (r.stdout || "").split("\n").find(x => /^D\d+ (PASS|FAIL)/.test(x)) || "";
    // 🔴 **「검사가 죽었다」와 「변이가 죽었다」는 다른 사건이다.** 요약 줄이 아예 없으면
    // 검사가 예외로 끝난 것이고, 그걸 「무효」로 세면 **검사의 결함이 변이의 결함으로
    // 둔갑한다** — 실제로 한 번 그렇게 읽었다(`noForm`).
    if (!line){
      rows.push({ ...m, red: [], verdict: "검사죽음",
        why: "요약 줄이 없다 — 검사가 예외로 끝났다. 없는 요소에 `fill`·`click` 을 걸면 난다" });
      continue;
    }
    const red = line.split(" · ").filter(x => x.endsWith("FAIL")).map(x => x.split(" ")[0]);
    const missing = m.expect.filter(id => !red.includes(id));
    rows.push({ ...m, red,
      verdict: red.length === 0 ? "무효" : missing.length ? "빗나감" : "빨강",
      why: red.length === 0 ? "이 변이는 아무 빨강도 못 낸다 — 검사가 그 자리를 안 본다"
         : missing.length ? "기대한 항목이 안 뒤집혔다: " + missing.join(",") : "" });
  }
  const dead = rows.filter(x => x.verdict !== "빨강");
  const guardOk = !process.argv.includes("--prove-guard")
    || rows.some(x => x.name.startsWith("noop") && x.verdict === "무효");
  for (const x of rows)
    console.log(`${x.verdict === "빨강" ? "OK  " : "DEAD"} ${x.name.padEnd(12)} ` +
                `기대 ${x.expect.join(",").padEnd(12)} 실제 ${(x.red || []).join(",") || "-"}` +
                (x.why ? "  => " + x.why : ""));
  console.log(`변이 ${rows.length}건 · 빨강 ${rows.length - dead.length} · 무효/빗나감 ${dead.length}`);
  if (process.argv.includes("--prove-guard"))
    console.log(guardOk ? "감시 증명: 아무 일도 안 하는 변이를 **무효로 잡았다**"
                        : "🔴 감시가 죽었다 — 아무 일도 안 하는 변이를 빨강으로 셌다");
  // ⚠ **무효를 실패와 같은 칸에 두지 않는다** — 「검사가 틀렸다」와 「변이가 죽었다」는
  // 다른 사건이고, 섞으면 「전부 초록」으로 읽힌다(design2).
  process.exit(!guardOk ? 3 : dead.length ? 2 : 0);
}

if (process.argv.includes("--selftest")){ selftest(); }
else {
(async () => {
  console.log(stamp());
  // ⚠ **headless 를 명시한다.** 기본값에 기대면 채널·판에 따라 창이 뜬다 —
  // 어제 브라우저 창이 오너 화면에 뜬 사고가 있었다(PM). 기본값은 규약이지 보장이 아니다.
  const b = await chromium.launch({ channel: "msedge", headless: true })
    .catch(() => chromium.launch({ headless: true }));
  const page = await b.newPage({ viewport: { width: 1300, height: 1400 } });
  const errs = []; page.on("pageerror", e => errs.push(String(e)));
  if (OLD) {
    const body = fs.readFileSync(OLD_HTML, "utf8");
    await page.route("**/office.html", r => r.fulfill({ body, contentType: "text/html; charset=utf-8" }));
  }
  const fails = [], notes = [];
  // ⚠ **요소가 없을 때 죽지 않는다.** `$eval` 은 못 찾으면 예외를 던지는데, 그러면
  // **빨강이 아니라 중단**이고 **나머지 항목을 통째로 못 잰다** — 「검사가 실패했다」와
  // 「대상이 규격을 어겼다」가 같은 종료가 된다. 실측: 전사 표식을 지운 사본에서
  // D2·D3 을 재기도 전에 죽었다. ⇒ 못 찾으면 **null 을 돌려 그 항목만 빨강**으로.
  const one = async (sel, fn) => {
    try { const h = await page.$(sel); return h ? await h.evaluate(fn) : null; }
    catch (e) { return null; }
  };
  // ⚠ **판정값을 boolean 으로 강제한다**(design2 실측). `a || (b && c)` 같은 식은 실패 때
  // `false` 가 아니라 `''` 를 낸다 — 그러면 **뒤집혔는데도 「고착」으로 찍히고**, 자기시험이
  // 눈을 잃는다. 느슨한 값이 섞이면 기대 항목이 **조용히** 안 맞는다.
  const ok = (id, cond, why) => { const v = !!cond;
    if (!v) fails.push(`${id} ${why}`); notes.push(`${id} ${v ? "PASS" : "FAIL"}`); };

  // ── 본 판 (전체 카드)
  await open(page, OWNER, PROG);
  const zones = await page.$$eval(".intake .oitem", e => e.map(x => [x.dataset.id, x.dataset.zone]));
  const zmap = Object.fromEntries(zones);

  ok("D5", new Set(zones.map(z => z[0])).size === zones.length,
     "같은 카드가 두 구획에 그려진다 — 한 함수로 안 갈랐다");
  ok("D2", (await page.$$('.intake [data-relay="1"]')).length >= 2,
     "전사 카드에 표식이 없다 — 표식이 빠지면 전사가 원문처럼 읽힌다");
  const styles = await page.$$eval('.intake [data-relay="1"]',
    e => e.map(x => getComputedStyle(x).borderLeftStyle));
  ok("D3", new Set(styles).size >= 2,
     `확인 전/후가 같은 모양이다(${[...new Set(styles)]}) — 확인이 표시에 안 나타난다`);
  const panel = (await page.textContent(".intake").catch(() => "")) || "";
  ok("D4", panel.includes("출처 미상"),
     "`origin` 없는 카드를 조용히 직접 카드처럼 그린다");
  ok("D8", zmap["w-4"] === "mine" && zmap["w-6"] === "wait",
     `blocked_on 이 구획을 못 이긴다 (w-4=${zmap["w-4"]} w-6=${zmap["w-6"]})`);
  const freed = await one('.intake .oitem[data-id="w-8"]', e => e.textContent + "|" + e.dataset.zone) || "(카드 없음)";
  ok("D10", freed.includes("풀림") && freed.includes("표식이 남아 있다") && freed.endsWith("|ours"),
     `참조가 닫혔는데 「풀림 + 우리 차례」가 아니다: ${freed.slice(0, 90)}`);
  const stillBlocked = await one('.intake .oitem[data-id="w-5"]', e => e.textContent + "|" + e.dataset.zone) || "(카드 없음)";
  ok("D11", !stillBlocked.includes("풀림") && stillBlocked.endsWith("|wait"),
     `안 닫힌 참조를 「풀림」이라 한다: ${stillBlocked.slice(0, 90)}`);
  const unknownRef = await one('.intake .oitem[data-id="w-9"]', e => e.textContent + "|" + e.dataset.zone) || "(카드 없음)";
  ok("D12", unknownRef.includes("못 찾았다") && !unknownRef.includes("풀림") && unknownRef.endsWith("|wait"),
     `참조를 못 찾았는데 그렇게 말하지 않는다: ${unknownRef.slice(0, 90)}`);
  const note = await page.$('.intake [data-note="1"]');
  const noteTxt = note ? (await note.textContent()).trim() : "";
  const noteFs = note ? await note.evaluate(e => getComputedStyle(e).fontSize) : "";
  const sibFs = await one('.intake [data-relay="1"] .owhy', e => getComputedStyle(e).fontSize) || "(없음)";
  ok("D13", noteTxt.startsWith("PM 이 적음:") && noteFs === sibFs,
     `relay_note 가 귀속 없이 나오거나 활자 급이 다르다 (${noteTxt.slice(0, 20)} ${noteFs} vs ${sibFs})`);

  // ── D14/D15 — 순환과 **그 고리에 붙은 꼬리**를 가른다
  const cyc = await one('.intake .oitem[data-id="w-20"]', e => e.textContent + "|" + e.dataset.zone) || "(카드 없음)";
  ok("D14", cyc.includes("아무도 못 푼다") && cyc.includes("#w-20 → #w-21 → #w-20") && cyc.endsWith("|ours"),
     `순환인데 「아무도 못 푼다 + 고리 + 우리 차례」가 아니다: ${cyc.slice(0, 110)}`);
  const tail = await one('.intake .oitem[data-id="w-22"]', e => e.textContent + "|" + e.dataset.zone) || "(카드 없음)";
  ok("D15", !tail.includes("아무도 못 푼다") && tail.endsWith("|wait"),
     `고리에 **붙은 꼬리**를 순환이라 한다 — 그 카드는 고리가 풀리면 풀린다: ${tail.slice(0, 110)}`);

  // ── D17 — 수선(순환·풀림)은 **전량 + 맨 앞**, 나머지만 접힌다
  // ⚠ **접힘이 빠지면서 D17 은 「순서만」이 됐다**(design §14). 접힘 전제를 빼지 않으면
  // **규칙이 사라진 게 아니라 검사가 못 따라간 것**이 빨강으로 나온다 — 지금이 그 경우다.
  const oursIds = await page.$$eval('.intake .oitem[data-zone="ours"]', e => e.map(x => x.dataset.id));
  const fixSet = ["w-8", "w-20", "w-21"];
  const fixShown = fixSet.every(id => oursIds.includes(id));
  const fixFirst = oursIds.slice(0, fixSet.length).every(id => fixSet.includes(id));
  ok("D17", fixShown && fixFirst,
     `수선이 맨 앞이 아니다 — 전량 ${fixShown} · 맨앞 ${fixFirst} · ${oursIds}`);

  // 🔴 D7 — accent 를 무채색으로 바꾸고도 구획·낱말이 읽히나
  await page.evaluate(() => document.documentElement.style.setProperty("--accent", "#6b7280"));
  const heads = await page.$$eval(".intake [data-zone-head]", e => e.map(x => x.textContent.trim()));
  const bodied = await page.$$eval(".intake .oitem:not(.done)", e => e.map(x => x.textContent));
  const WORDS = ["미접수", "확인 필요", "답 필요", "진행", "접수", "완료", "사외 대기", "끝나야", "풀림", "못 찾았다", "아무도 못 푼다"];
  ok("D7", heads.length >= 4 && bodied.length > 0 && bodied.every(t => WORDS.some(w => t.includes(w))),
     `색을 지우면 읽을 수 없다 — 구획 ${heads.length}개, 낱말 없는 카드 ` +
     `${bodied.filter(t => !WORDS.some(w => t.includes(w))).length}건`);

  // ── D1 — 카드가 전부 접수돼도 **미접수 줄은 남는다**
  const seenAll = { items: PROG.items.map(x => ({ ...x, state: x.state === "new" ? "seen" : x.state,
                                                  seen_at: x.seen_at || H(1) })) };
  await open(page, OWNER, seenAll);
  ok("D1", !!(await page.$('.intake [data-zone-head="new"]')),
     "미접수 0건일 때 줄이 사라진다 — 「0건」과 「화면이 안 본다」가 같은 모양이 된다");

  // ── D6 — 못 읽음과 0건이 다른 모양
  await open(page, "bad", "bad");
  const unread = await page.$(".intake[data-unreadable]");
  ok("D6a", !!unread, "못 읽었는데 그렇게 말하지 않는다");
  await open(page, { items: [] }, { items: [] });
  const emptyTxt = (await page.textContent(".intake").catch(() => "")) || "";
  ok("D6b", !(await page.$(".intake[data-unreadable]")),
     "0건인데 「못 읽었다」로 그린다");

  // ── D18/D19 — 🔴 **「그 외 n건」은 약속이다.** 지킬 수단이 없으면 그 표식은 거짓말이다.
  // 「우리 차례」는 **오너가 맡긴, 아직 안 끝난 일**이라 접으면 그 15건을 볼 방법이 없다(QA Q2).
  // ⚠ F1·F2(접힘 문턱)를 **지우지 않고 뒤집었다**(design) — 규칙이 없어진 게 아니라
  // 방향이 바뀐 것이라, 지우면 **접힘이 슬그머니 돌아올 때 못 잡는다.**
  const many = (n, st) => ({
    owner: { items: Array.from({ length: n }, (_, i) => ({ id: "m-" + i, origin: "owner",
      title: "M" + i, at: H(i + 1), ...(st === "closed" ? { closed: true } : {}) })) },
    prog: { items: Array.from({ length: n }, (_, i) => ({ id: "m-" + i,
      state: st === "closed" ? "done_pending" : "doing", assignee: "dev", seen_at: H(i), log: [] })) },
  });
  const o20 = many(20, "doing");
  await open(page, o20.owner, o20.prog);
  const oursN = (await page.$$('.intake .oitem[data-zone="ours"]')).length;
  const oursMore = await page.$('.intake [data-more="ours"]');
  ok("D18", oursN === 20 && !oursMore,
     `안 끝난 구획이 접혔다 — 오너가 맡긴 것을 볼 방법이 없어진다 (행 ${oursN}, 접힘줄 ${!!oursMore})`);

  const c20 = many(20, "closed");
  await open(page, c20.owner, c20.prog);
  const doneMore = await one('.intake [data-more="done"]', e => e.textContent.trim()) || "";
  ok("D19", doneMore.includes("안 싣는다") && !doneMore.includes("그 외"),
     `완료 접힘줄이 **약속을 한다**: ${JSON.stringify(doneMore)} — 「그 외 n건」은 「더 있다」는 약속이고 지킬 수단이 없다`);

  // ── Q1 — 🔴 **잘리면 잘렸다고 말한다** (QA 1차 빨강).
  // 안 끊기는 긴 토큰(URL·경로·영문 식별자)이 **말줄임 없이** 가로로 잘렸다 —
  // 읽는 사람은 그게 전체인 줄 안다. 한국어 제목은 공백이 있어 안 걸린다.
  // ⚠ **둘을 같이 잰다**: 소실 0(줄로 흐르나) + 표식(잘렸다고 적었나).
  // 하나만 재면 「안 자르고 다 보여준다」와 「자르고 표식만 단다」가 구분이 안 된다.
  const LONG = "https://example.invalid/a/very/long/unbroken/path/that/never/breaks-1234567890";
  await open(page, { items: [{ id: "q-1", origin: "owner", title: LONG, ask: "x", at: H(2) }] },
                   { items: [{ id: "q-1", state: "doing", assignee: "dev", seen_at: H(1), log: [] }] });
  const tm = await one(".intake .otitle",
    e => ({ lost: e.scrollWidth - e.clientWidth, mark: e.textContent.includes("잘림") })) || {};
  ok("Q1a", tm.lost === 0, `긴 제목이 가로로 잘린다 — ${tm.lost}px 소실, 말줄임 없음`);
  ok("Q1b", tm.mark === true, "69자를 넘겼는데 「잘림」 표식이 없다 — 사람은 다 봤다고 믿는다");

  // ── W1~W5 — 🔴 **적을 수 있나.** 「카드가 어떻게 보이나」와 다른 축이다.
  // 여기까지 「화면」이라는 한 낱말로 묶여 있었고, 그래서 **쓰기 문은 있는데 쓸 칸이 없었다**
  // (오너: 「내 입력란이 어디야?」). **「화면이 됐다」가 「적을 수 있다」의 증거가 아니다.**
  const postWith = async (status, body) => {
    await page.unroute("**/intake").catch(() => {});
    const seen = [];
    await page.route("**/intake", r => { seen.push(r.request().postData());
      r.fulfill({ status, contentType: "application/json",
                  body: JSON.stringify(body || { ok: status < 400, id: "w-9" }) }); });
    return seen;
  };
  // ⚠ **요소가 없을 때 죽지 않는다.** `fill`·`click`·`inputValue` 는 못 찾으면 예외를
  // 던지고, 그러면 **빨강이 아니라 중단**이라 나머지를 통째로 못 잰다. 오늘 `$eval` 에서
  // 같은 것을 한 번 고쳐 놓고 상호작용 쪽에 **그대로 다시 냈다.**
  const tryA = async (fn, dflt) => { try { return await fn(); } catch (e) { return dflt; } };
  await open(page, OWNER, PROG);
  const hasForm = !!(await page.$("#iaskT")) && !!(await page.$("#iaskB"));
  ok("W1", hasForm, "입력칸이 없다 — 쓰기 문이 있어도 사람이 못 쓴다");

  // 🔴 폴링이 적던 글을 지우나. 화면은 5초마다 다시 그린다.
  // ⚠ **셋을 잰다**(QA 축): 글 · 포커스 · **같은 요소인가**.
  // 값만 재면 「복원으로 때운 것」이 통과한다 — 값은 살아도 **포커스·커서가 안 돌아오면
  // 다음 글자가 통째로 버려진다.** 그리고 오너는 **적고 있다고 믿는다**(화면에 앞부분이
  // 보이니까) — 조용한 실패보다 나쁘다. **요소를 안 갈아치우면 나머지 둘은 따라온다.**
  await tryA(() => page.click("#iaskT"));
  await tryA(() => page.evaluate(() => { const e = document.getElementById("iaskT");
    if (e) e.dataset.mark = "1"; }));                 // 같은 요소인지 볼 표식
  await tryA(() => page.keyboard.type("오너가 적는", { delay: 30 }));
  await page.waitForTimeout(6500);                    // 폴링 한 바퀴 너머
  await tryA(() => page.keyboard.type(" 중인 문장", { delay: 30 }));   // 🔴 다시 안 잡는다
  await page.waitForTimeout(400);
  const w2 = await tryA(() => page.evaluate(() => {
    const e = document.getElementById("iaskT");
    return { v: e ? e.value : null, same: !!(e && e.dataset.mark === "1"),
             focused: document.activeElement === e };
  }), {});
  ok("W2a", w2.v === "오너가 적는 중인 문장",
     `폴링 뒤에 친 글자가 버려진다 — 남은 값: ${JSON.stringify(w2.v)}`);
  ok("W2b", w2.same === true && w2.focused === true,
     `렌더가 입력칸을 갈아치운다(같은요소 ${w2.same} · 포커스 ${w2.focused}) — ` +
     `사람은 매번 다시 클릭해야 한다. 검사는 다시 잡으면 되지만 사람은 못 한다`);

  const sent = await postWith(201);
  await tryA(() => page.click("#iaskB", { timeout: 3000 }));
  await page.waitForTimeout(800);
  const body = sent[0] ? JSON.parse(sent[0]) : {};
  ok("W3a", body.ask === "오너가 적는 중인 문장" && !("origin" in body),
     `보낸 본문이 규약과 다르다: ${sent[0]} — origin 은 문이 박는다`);
  ok("W3b", (await tryA(() => page.inputValue("#iaskT"), null)) === "" &&
            ((await tryA(() => page.textContent(".iask .imsg"), "")) || "").includes("등록"),
     "저장 전에 비우거나 성공을 안 말한다 — 「보냈다」와 「저장됐다」는 다른 사건이다");

  // 🔴 실패했을 때: 왜인지 말하고, **적은 글을 안 지운다**
  await postWith(422, { ok: false });
  await tryA(() => page.fill("#iaskT", "/etc/passwd 를 정리해줘"));
  await tryA(() => page.click("#iaskB", { timeout: 3000 }));
  await page.waitForTimeout(800);
  const emsg = ((await tryA(() => page.textContent(".iask .imsg"), "")) || "").trim();
  ok("W4", emsg.includes("저장소 밖"),
     `실패 이유를 안 말한다: ${JSON.stringify(emsg)} — 「실패」 한 낱말이면 다시 적을 수가 없다`);
  ok("W5", (await tryA(() => page.inputValue("#iaskT"), null)) === "/etc/passwd 를 정리해줘",
     "실패했는데 적은 글을 지웠다 — 오너가 처음부터 다시 쳐야 한다");
  await page.unroute("**/intake").catch(() => {});

  // ── D9 — 반쪽은 구획을 안 만든다
  await open(page, OWNER, "bad");
  const pHeads = (await page.$$(".intake [data-zone-head]")).length;
  const pTxt = (await page.textContent(".intake").catch(() => "")) || "";
  ok("D9", pHeads === 0 && pTxt.includes("못 읽었다"),
     `반쪽인데 구획을 그린다(${pHeads}개) — 상태가 없는데 구획을 그리면 거짓말이다`);

  console.log(JSON.stringify({ mode: OLD ? "OLD" : "NEW", zones: zmap,
                               heads, checked: notes.length, runtimeErrors: errs.length }, null, 1));
  if (errs.length) { console.log("RUNTIME ERRORS:", errs.slice(0, 3)); fails.push(`런타임 에러 ${errs.length}건`); }
  console.log(notes.join(" · "));
  console.log(fails.length ? "FAIL:\n  - " + fails.join("\n  - ") : "PASS");
  await b.close();
  process.exit(fails.length ? 1 : 0);
})();
}
