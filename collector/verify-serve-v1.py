# -*- coding: utf-8 -*-
"""서빙 화이트리스트 검사 — **git 이 막은 것을 HTTP 가 뚫고 있나.**

    python3 verify-serve-v1.py [모듈경로]

## 왜 있나

`config/pending-owner.local.json` 을 정본 자리로 **옮기면서** 서빙 화이트리스트가
안 따라갔다. 파일은 gitignore 로 커밋에서 빠졌는데 **HTTP 로는 200 이었다**
(tw 실측 2026-09-10). 전에도 같은 형태가 있었다 — `directory=HERE` 로 디렉터리
전체를 서빙해 라이브 캡처·수집기 소스가 전부 열렸던 건(QA 실측).

> **저장소에는 안 나가는데 네트워크로는 나간다** — 이 어긋남을 센다.

## ⚠ gitignore 만으로는 못 가른다

화이트리스트 5항목 중 **3개가 gitignore** 다. 그런데 성질이 다르다.

| 파일 | 왜 무시되나 |
| :--- | :--- |
| `out/state.json`·`out/events.jsonl` | **수집기가 방금 만든 산출물.** 커밋할 것이 아니다 |
| `config/pending-owner.local.json` | **사람이 저장소에서 일부러 뺀 원본** |

**앞은 정상이고 뒤가 위험이다.** 「gitignore 된 것을 서빙하나」로만 세면
**전부 빨강이 되고, 전부 빨강인 검사는 아무도 안 본다.**

## 무엇을 위험으로 세나 — 네 상태로 가른다

| 상태 | 판정 | 이유 |
| :--- | :--- | :--- |
| `tracked` 커밋됨 | 안전 | **이미 공개다.** HTTP 가 새로 여는 것이 없다 |
| `generated` 산출물(`out/` 안) | 안전 | 수집기가 만든 것. 화면이 그걸 쓰려고 존재한다 |
| `withheld` 무시됨 + 산출물 아님 | 🔴 **위험** | **사람이 저장소에서 뺀 원본을 HTTP 가 낸다** |
| `untracked` 커밋도 무시도 아님 | 🔴 **위험** | git 이 모르는 파일. **다음 커밋에 딸려갈 수도, 안 갈 수도 있다** |
| `outside` 저장소 밖 | 🔴 **위험** | git 이 아예 판정을 못 한다 |
| `unset` 경로 미설정 | 안전 | 환경변수로 받는 채널이 비었다 — **아무것도 안 낸다**(404). 「잰 상태」인지는 `KNOWN` 이 정한다 |

## ⚠ 알려진 예외는 **0으로 만들지 않는다**

`/out/pending-owner.json` 은 지금 `withheld` 다. PM 이 **A 로 닫은 자리**다 —
127.0.0.1 전용이고, 화면이 그리는 6필드에 위험 값이 없고, GIF 캡처 영역 밖이다.

**그래서 검사를 초록으로 만들려고 서빙을 빼지 않는다.** 예외로 **명시**하고,
**그 목록 밖에서 새로 나면 실패**한다. 0을 못 만드는 자리에서 0을 요구하면
사람이 **판정을 위조**하게 된다(오늘 audit 에서 같은 결론이 났다).

⚠ 예외에는 **그때의 상태**를 같이 적는다. 상태가 바뀌면(예: 커밋되기 시작하면)
**예외 자체가 낡은 것**이므로 검사가 실패한다 — 낡은 면제는 면제가 아니다.
"""
import importlib.util
import io
import json
import os
import posixpath
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
_n = 0

# 알려진 예외 — **경로가 아니라 (경로, 그때의 상태, 심사 결과)** 다.
# 상태가 바뀌면 면제가 낡은 것이므로 검사가 실패한다.
#
# 🔴 **선례는 규칙이 아니다.** 「`config/*.local.json` 이라서 연다」가 되는 순간
# **그 디렉터리에 다음에 들어오는 파일이 심사 없이 열린다** — 거기엔
# `privacy.json`(마스크 단어 목록)·`teams.local.json`(실명)이 산다.
# **빨강은 「안 된다」가 아니라 「아직 안 쟀다」는 뜻이다.**
#
# ## 심사 축 셋 — 새 항목은 이걸로 재고, 답을 사유에 적는다
#
# **A. 바인딩** — `127.0.0.1` 전용인가. 아니면 여기서 끝이다
# **B. 값** — 화면이 그리는 필드에 위험 값(실명·토큰·저장소 밖 경로)이 들어올 수 있나.
#    **「지금 없다」가 아니라 「들어올 수 있나」를 본다** — 사람이 나중에 적는 칸이면
#    지금 깨끗해도 내일 아니다
# **C. 캡처** — 그 카드가 그려지는 자리가 캡처 영역 안인가.
#    **안이면 B 의 답이 「막는 장치가 있다」여야 한다**
KNOWN = {
    "/out/pending-owner.json": ("withheld",
                                "PM 이 A 로 닫음 2026-09-10 — "
                                "A: 127.0.0.1 전용 · "
                                "B: 화면이 그리는 6필드에 위험 값 없음(우리가 쓴다) · "
                                "C: GIF 캡처 영역(.office) 밖"),
    # PM 일일 리포트 상태 — 정본이 **저장소 밖**이다(운영 PC 의 PM 상태 폴더).
    #   A: 127.0.0.1 전용 ✓ (같은 서버)
    #   B: 필드 여섯(date·status·updated·report·probe_verdict·note)을 **PM 스크립트가 쓴다** —
    #      사람이 적는 칸이 없다. 다만 `probe_verdict` 는 리포트 본문에서 정규식으로 뽑은 글자라
    #      **무엇이든 들어올 수 있다.** 🔴 **화면은 닫힌 집합만 그린다**: 판정은 초록·빨강 N·
    #      못 읽었다 셋만 글자로, 그 밖은 「형식 모름」(원문 안 냄) · `report` 는
    #      `report-YYYY-MM-DD.md` 꼴일 때만 · `note` 는 **안 그린다**(design `pm-report-line-v1.md` §4)
    #   C: 관제판(aside) 한 줄 + 헤더 칩 — GIF 캡처 영역(.office) 밖. 전체 화면 캡처에는 든다 —
    #      그 축의 답이 B 의 닫힌 집합이다
    # ⚠ **상태가 둘이다** — 환경변수가 있으면 `outside`, 없으면 `unset`(서빙할 경로가 없어 404).
    #   **둘 다 잰 상태**라 둘 다 적는다. 그 밖(저장소 안을 가리키게 설정 등)은 **안 잰 상태**다 → 빨강.
    "/out/pm-report.json": (("outside", "unset"),
                            "design 심사 2026-09-22 — A✓ B: PM 스크립트만 쓴다 · 화면은 "
                            "닫힌 집합만 그린다 C: 캡처 밖(.office) · 전체 캡처엔 B 가 답"),
}


def _want(url):
    """예외가 **잰 상태들** — 하나면 문자열, 여럿이면 튜플로 적는다."""
    st = KNOWN[url][0]
    return st if isinstance(st, tuple) else (st,)




def load(modpath):
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("probe_%d" % _n, modpath)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def _git(args, cwd=ROOT):
    return subprocess.run(["git"] + args, cwd=cwd,
                          capture_output=True, text=True)


def classify(path, out_dir):
    """서빙 대상 하나를 다섯 상태 중 하나로 가른다.

    ⚠ **판정 순서가 뜻을 만든다.** 산출물을 먼저 보면 `out/` 안의 커밋된 파일이
    산출물로 읽힌다. **커밋 여부를 먼저 본다** — 커밋된 것은 이미 공개이기 때문에
    그 뒤 축은 볼 필요가 없다.
    """
    ap = os.path.abspath(path)
    if not ap.startswith(ROOT + os.sep):
        return "outside"
    if _git(["ls-files", "--error-unmatch", ap]).returncode == 0:
        return "tracked"
    ignored = _git(["check-ignore", "-q", ap]).returncode == 0
    if ap.startswith(os.path.abspath(out_dir) + os.sep):
        return "generated"          # 수집기가 쓴 자리. 무시되는 게 정상이다
    return "withheld" if ignored else "untracked"


def survey(mod):
    """화이트리스트 전수를 훑어 [(경로키, 실제경로, 상태)] 를 낸다."""
    out_dir = os.path.join(mod.HERE, "out")
    rows = []
    for url, (rel, _mime) in sorted(mod.SERVE_ALLOW.items()):
        if rel is None:
            # 경로가 설정되지 않은 채널 — **아무것도 안 낸다**(`do_GET` 이 404).
            # 여섯째 상태다. 위험은 아니지만 **「잰 상태」인지는 `KNOWN` 이 정한다.**
            rows.append((url, None, "unset"))
            continue
        ap = rel if os.path.isabs(rel) else os.path.join(mod.HERE, rel)
        rows.append((url, ap, classify(ap, out_dir)))
    return rows


RISK = ("withheld", "untracked", "outside")


# ── 검사 ────────────────────────────────────────────────────────────────

def t_whitelist_is_visible(mod):
    """자리 검사 — 목록이 **밖에서 보여야** 잴 수 있다.

    `serve()` 안 지역 변수면 검사가 목록을 **베껴 적어** 만들게 되고,
    베낀 목록은 원본이 바뀌어도 안 바뀐다.
    """
    assert hasattr(mod, "SERVE_ALLOW"), "SERVE_ALLOW 가 모듈 수준에 없다"
    assert isinstance(mod.SERVE_ALLOW, dict) and mod.SERVE_ALLOW, "목록이 비었다"
    return len(mod.SERVE_ALLOW)


def t_no_new_withheld(mod):
    """🔴 **저장소에서 뺀 원본을 HTTP 가 내는 항목**이 알려진 예외 밖에 없다."""
    rows = survey(mod)
    bad = [(u, p, s) for u, p, s in rows
           if s in RISK and not (u in KNOWN and s in _want(u))]
    assert not bad, "화이트리스트 밖 위험 %d건: %s" % (
        len(bad), "; ".join("%s(%s)" % (u, s) for u, p, s in bad))
    return len(rows)


def t_exception_state_still_holds(mod):
    """회귀 — 알려진 예외가 **적어 둔 그 상태 그대로**인가.

    커밋되기 시작했으면 면제가 낡았다. **낡은 면제는 면제가 아니다.**
    """
    rows = {u: s for u, _p, s in survey(mod)}
    n = 0
    for url in KNOWN:
        assert url in rows, "예외 %s 가 화이트리스트에 없다 — 면제가 고아다" % url
        got, want = rows[url], _want(url)
        assert got in want, "예외 %s 의 상태가 %s → %s 로 바뀌었다" % (
            url, "/".join(want), got)
        n += 1
    assert n, "예외가 0건 — 이 검사는 잴 것이 없다"
    return n


def t_out_paths_are_generated(mod):
    """`/out/…` 로 여는 것은 실제로 수집기 산출물 자리여야 한다.

    ⚠ URL 이 `/out/` 인데 파일이 딴 데면 **화면은 산출물로 알고 읽는다.**
    지금 `/out/pending-owner.json` 이 정확히 그 모양이라 예외로 잡혀 있다.

    ⚠ **첫 실패에서 멈추지 않는다.** 멈추면 뒤 항목을 **안 재고** 지나가고,
    사람은 「한 건 고치면 끝」으로 읽는다. 실측에서 심은 유출 2건 중 1건이
    그렇게 숨었다. **모아서 낸다.**
    """
    n, bad = 0, []
    for url, ap, st in survey(mod):
        if not url.startswith("/out/"):
            continue
        n += 1
        if url in KNOWN:
            continue
        if st != "generated":
            bad.append("%s(%s)" % (url, st))
    assert n, "`/out/` 항목이 0건 — 측정 대상이 없다"
    assert not bad, "산출물 자리가 아닌 /out/ 항목 %d건: %s" % (len(bad), "; ".join(bad))
    return n


def t_no_directory_serving(mod):
    """회귀 — 디렉터리째 여는 자리가 다시 생기지 않았나.

    종전에 `directory=HERE` 로 전체가 열렸다. 소스에 그 형태가 있으면 실패한다.
    """
    src = io.open(mod.__file__, encoding="utf-8").read()
    live = [l for l in src.splitlines()
            if "directory=" in l and not l.lstrip().startswith("#")]
    assert not live, "디렉터리 서빙이 살아 있다: %s" % live[:2]
    return 1


def t_detector_catches_a_planted_leak(mod):
    """⑧ **빨강을 낼 수 있는가** — 가짜 유출을 심어 같은 함수로 잰다.

    검사기를 검사한다. 심은 것을 못 잡으면 위 초록들은 **아무 뜻이 없다.**
    """
    fd, tmp = tempfile.mkstemp(prefix="planted-", suffix=".json", dir=ROOT)
    os.close(fd)
    try:
        io.open(tmp, "w", encoding="utf-8").write("{}")
        st = classify(tmp, os.path.join(mod.HERE, "out"))
        assert st in RISK, "저장소 안 untracked 파일을 %s 로 봤다" % st

        # 저장소 밖도 잡나
        out = classify(os.path.join(tempfile.gettempdir(), "x.json"),
                       os.path.join(mod.HERE, "out"))
        assert out == "outside", "저장소 밖 파일을 %s 로 봤다" % out

        # 그리고 **안전한 것을 위험으로 부르지 않는가** — 반대 방향
        ok = classify(os.path.join(mod.HERE, "office.html"),
                      os.path.join(mod.HERE, "out"))
        assert ok == "tracked", "커밋된 파일을 %s 로 봤다" % ok
        return 3
    finally:
        os.remove(tmp)


def t_screen_checks_can_go_red(mod):
    """⑧ 화면 대조 세 판정이 **빨강을 낼 수 있는가.**

    임시 HTML 을 먹여 `screen_fetches`·`dynamic_fetches`·`judge` **실물**을 돌린다.
    운영 `office.html` 은 **손대지 않는다** — dev 가 동시에 물고 있는 파일이다.
    """
    tmp = tempfile.mkdtemp(prefix="screen-probe-")
    try:
        def html(body):
            f = os.path.join(tmp, "p.html")
            io.open(f, "w", encoding="utf-8").write(body)
            return f

        # ① 목록에 없는 경로를 연다 → missing
        used = screen_fetches(html('await fetch("out/secrets.json");'))
        missing, _ = judge(used, mod.SERVE_ALLOW)
        assert missing == ["/out/secrets.json"], "못 잡았다: %s" % missing

        # ② 목록에 있는데 아무도 안 쓴다 → stale
        _, stale = judge({"/out/state.json"}, mod.SERVE_ALLOW)
        assert "/out/events.jsonl" in stale, "안 쓰는 항목을 못 잡았다: %s" % stale

        # ③ 리터럴이 아닌 fetch → 추출이 눈먼 자리
        dyn = dynamic_fetches(html('const u = p; await fetch(u);'))
        assert dyn, "동적 fetch 를 못 잡았다"

        # ④ 쓰기 호출은 **읽기 집합에 안 섞인다** — 섞이면 원래 빨강(`/intake`)이 돌아온다
        c = screen_calls(html('await fetch("intake", {\n method: "POST",\n'
                              ' body: JSON.stringify({a: f(1)}) });'))
        assert c.get("POST") == {"/intake"} and not c.get("GET"), "방법을 못 갈랐다: %s" % c
        # ⑤ 쓰기 경로 목록 밖의 POST → 빨강
        bad = post_missing(screen_calls(html('fetch("drop", {method:"POST"})')), mod)
        assert bad == ["/drop"], "목록 밖 POST 를 못 잡았다: %s" % bad
        # ⑥ 방법이 리터럴이 아니면 「못 읽음」 — GET 으로 뭉개지 않는다
        c = screen_calls(html('fetch("intake", {method: m})'))
        assert c.get("?") == {"/intake"} and not c.get("GET"), "못 읽은 방법을 뭉갰다: %s" % c

        # 그리고 **정상은 초록인가** — 살아야 할 것이 산다
        # ⚠️ **입력을 목록에서 만든다.** 하드코딩하면 `SERVE_ALLOW` 가 늘 때
        # 이 시험만 낡아 **거짓 빨강**을 낸다(2026-09-11 실측: intake 둘이 늘자 그랬다).
        used_all = [k for k in mod.SERVE_ALLOW if k not in PAGE_ENTRIES]
        ok = screen_fetches(html(";".join('fetch("%s")' % k.lstrip("/")
                                          for k in used_all)))
        m2, s2 = judge(ok, mod.SERVE_ALLOW)
        assert not m2 and not s2, "정상 입력이 빨강: %s %s" % (m2, s2)
        assert not dynamic_fetches(html('fetch("out/state.json");')), \
            "리터럴만 있는데 동적으로 봤다"
        # 쓰기 문이 있을 때만 — 없으면(2026-10-13 인테이크 제거) 「정상 POST」가 없다
        allow = getattr(mod, "POST_ALLOW", ())
        if allow:
            ok = screen_calls(html(";".join('fetch("%s", {method:"POST"})' % k.lstrip("/") for k in allow)))
            assert not post_missing(ok, mod), "정상 POST 가 빨강"
        return 7
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def t_survey_reports_every_entry(mod):
    """전수인가 — 훑은 건수가 목록 건수와 같아야 한다.

    조용히 건너뛰면 **안 본 항목이 통과로 집계된다.**
    """
    rows = survey(mod)
    assert len(rows) == len(mod.SERVE_ALLOW), \
        "훑은 %d건 ≠ 목록 %d건" % (len(rows), len(mod.SERVE_ALLOW))
    return len(rows)


# ── 화면 축과의 대조 ─────────────────────────────────────────────────────
#
# ⚠ **여는 쪽과 쓰는 쪽이 갈라지는 것**이 이번 사고의 형태다. 서빙 목록은
# `collector.py`, 여는 경로는 `office.html` — **두 파일에 나눠 적혀 있으면
# 한쪽만 바뀐다.** dev 가 「새 경로를 열면 먼저 말한다」고 했지만
# **말은 검사가 아니다.** 사람이 기억하는 방식이 두 번 실패한 자리다(covers 와 같다).

SCREEN = os.path.join("collector", "office.html")

# 페이지 자체를 내는 자리. `fetch` 로 안 부르는 게 정상이다
PAGE_ENTRIES = ("/", "/office.html")


# 🔴 **`fetch(` 만 보면 래퍼를 놓친다.** 실측(2026-09-11): 화면이
# `fetchJson("out/intake.json")` 으로 열고 있었는데 **내 추출이 못 봤다** —
# `fetchJson` 은 `fetch(` 를 포함하지 않는 **한 단어**다. 그래서 검사가
# 「화면이 안 쓰는데 열려 있다」로 **거짓 빨강**을 냈다.
# ⇒ **`fetch` 로 시작하는 식별자 호출**을 전부 본다.
_FETCH_CALL = re.compile(r'\b(fetch\w*)\s*\(\s*"([^"]+)"')
_METHOD = re.compile(r'\bmethod\s*:\s*(["\'])(\w+)\1')


def _call_args(src, open_at):
    """`(` 부터 짝이 맞는 `)` 까지 — 호출의 **옵션 객체**를 읽으려고 자른다.

    문자열 안 괄호는 안 센다. 짝이 없으면 끝까지(그러면 아래가 `method` 를 못 찾아 GET 으로 센다
    — **읽기 쪽 검사가 더 엄한 쪽**이라 그 방향으로 틀리게 둔다).
    """
    depth, q, i = 0, None, open_at
    while i < len(src):
        c = src[i]
        if q:
            if c == "\\":
                i += 2
                continue
            if c == q:
                q = None
        elif c in "\"'`":
            q = c
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return src[open_at:i + 1]
        i += 1
    return src[open_at:]


def screen_calls(html_path):
    """화면의 `fetch…("리터럴", …)` 호출을 **방법별로** 가른다 → {"GET": {...}, "POST": {...}}.

    🔴 **방법을 안 보면 쓰기 호출이 읽기 경로로 세어진다.** 실측(2026-09-22):
    `fetch("intake", {method:"POST"})` 가 `/intake` 로 뽑혀 「화면이 여는데 서빙 목록에
    없다」가 떴다 — `/intake` 는 `do_GET` 이 아니라 `do_POST` 의 경로다. **원래 빨강**이었다.
    ⚠ `method` 가 리터럴이 아니면(`method: m`) **`"?"`** 로 모은다 — 못 읽은 것을 GET 으로
    뭉개면 「못 봄」이 「읽기」로 보인다.
    """
    src = io.open(html_path, encoding="utf-8").read()
    out = {}
    for m in _FETCH_CALL.finditer(src):
        u = m.group(2).split("?")[0]
        u = u if u.startswith("/") else "/" + u
        args = _call_args(src, src.index("(", m.start()))
        mm = _METHOD.search(args)
        if mm:
            meth = mm.group(2).upper()
        elif re.search(r'\bmethod\s*:', args):
            meth = "?"
        else:
            meth = "GET"
        out.setdefault(meth, set()).add(u)
    return out


def screen_fetches(html_path):
    """화면이 **읽으려고** 여는 경로를 뽑는다. `/` 를 붙여 서빙 키 모양으로 맞춘다.

    ⚠️ `fetch` · `fetchJson` · `fetchText` … **래퍼를 포함한다.**
    이름이 `fetch` 로 안 시작하는 래퍼(`load`·`get`)는 **여전히 못 본다** —
    그건 아래 `dynamic_fetches` 가 「눈멀었다」로 잡아야 하는 자리다.
    """
    return screen_calls(html_path).get("GET", set())


def dynamic_fetches(html_path):
    """리터럴이 아닌 `fetch(` — **정적 추출이 못 보는 자리**를 센다."""
    src = io.open(html_path, encoding="utf-8").read()
    bad = []
    for i, ln in enumerate(src.splitlines()):
        for m in re.finditer(r'\bfetch\w*\s*\(', ln):
            # **정의 줄은 호출이 아니다** — `async function fetchJson(url){`
            head = ln[:m.start()]
            if re.search(r'(function|=>|const|let|var)\s*$', head.rstrip()) \
                    or "function" in head:
                continue
            tail = ln[m.end():].lstrip()
            if not tail.startswith('"'):
                bad.append((i, ln.strip()[:90]))
    # 🔴 **래퍼 정의 안의 `fetch(변수)` 는 눈멀음이 아니다.** 래퍼가 있는 게 정상이고
    # (`fetchJson(u)` 안에서 `fetch(u)` 를 부른다) 그 경로는 **호출부의 리터럴**로
    # 이미 잡힌다. 정의 위쪽에 `function fetch…` 가 있으면 그 자리다.
    lines = src.splitlines()
    out = []
    for i, txt in bad:
        head = "\n".join(lines[max(0, i - 12):i])
        if re.search(r'function\s+fetch\w*\s*\(', head):
            continue
        out.append(txt)
    return out


# 3D 바닥(2026-11-05) — 화면이 **모듈로 불러오는** 경로. `fetch` 가 아니라 `import` 다.
# `import("./x")`(동적) · `from "./x"` · `import "./x"`(정적) — 축약본 three 는 `from"./three.core.min.js"` 처럼 공백이 없다.
# 🔴 **한 단계만 보면 눈이 먼다**: office.html 은 office3d.js 만 부르고, three 는 그 모듈이, three.core 는 three 가 부른다.
# ⇒ 서빙 목록이 낸 JS 를 **따라 읽는다.** 목록 밖이면 못 읽으니 그 경로는 「열었는데 안 연다」로 남는다.
_IMPORT = re.compile(r'(?:\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(["\'])(\.{1,2}/[^"\']+)\1')


def module_graph(html_path, allow, here):
    """화면에서 시작해 모듈 import 를 끝까지 따라간 서빙 경로 집합."""
    seen, todo = set(), [("/", io.open(html_path, encoding="utf-8").read())]
    while todo:
        base, src = todo.pop()
        for m in _IMPORT.finditer(src):
            u = posixpath.normpath(posixpath.join(posixpath.dirname(base) or "/", m.group(2)))
            if u in seen:
                continue
            seen.add(u)
            hit = allow.get(u)
            if hit and hit[0] and u.endswith(".js"):
                p = hit[0] if os.path.isabs(hit[0]) else os.path.join(here, hit[0])
                try:
                    todo.append((u, io.open(p, encoding="utf-8").read()))
                except OSError:
                    pass                    # 파일이 없으면 못 따라간다 — 그 경로는 집합에 남아 대조가 잡는다
    return seen


def screen_uses(html_path, mod):
    """화면이 읽으려고 여는 것 전부 = `fetch` 읽기 ∪ 모듈 import 그래프."""
    return screen_fetches(html_path) | module_graph(html_path, mod.SERVE_ALLOW, mod.HERE)


def judge(used, allow):
    """화면이 여는 집합과 서빙 목록을 맞대 **양방향 어긋남**을 낸다.

    ⚠ **한 구현을 세 검사와 자기시험이 같이 쓴다.** 자기시험이 판정을 따로
    베껴 적으면 **베낀 쪽만 맞고 진짜 판정은 틀린 채로** 초록이 난다.
    """
    missing = sorted(u for u in used if u not in allow)          # 열었는데 안 연다
    stale = sorted(k for k in allow
                   if k not in PAGE_ENTRIES and k not in used)   # 여는데 안 쓴다
    return missing, stale


def t_screen_fetches_are_all_allowed(mod):
    """화면이 여는 경로가 **전부 서빙 목록 안**에 있나.

    빠져 있으면 화면은 404 를 받고 **「채널 없음」을 사실인 양 그린다.**
    """
    html = os.path.join(ROOT, SCREEN)
    if not os.path.exists(html):
        raise AssertionError("화면 파일이 없다: %s" % SCREEN)
    assert screen_fetches(html), "화면에서 fetch 를 한 건도 못 찾았다 — 추출이 눈먼 것이다"
    used = screen_uses(html, mod)
    missing, _ = judge(used, mod.SERVE_ALLOW)
    assert not missing, "화면이 여는데 서빙 목록에 없다: %s" % ", ".join(missing)
    return len(used)


def post_missing(calls, mod):
    """읽기 아닌 호출 중 **`POST_ALLOW` 밖**인 경로. 못 읽은 방법(`?`)은 전부 밖으로 센다."""
    allow = set(getattr(mod, "POST_ALLOW", ()))
    out = set()
    for meth, paths in calls.items():
        if meth == "GET":
            continue
        out |= paths if meth == "?" else {p for p in paths if p not in allow}
    return sorted(out)


def t_screen_posts_are_routed(mod):
    """화면의 **쓰기 호출**이 전부 `POST_ALLOW` 안에 있나 — 그리고 그 목록이 밖에서 보이나.

    ⚠ 읽기 검사에서 뺀 호출을 **아무도 안 재면** 「쓰기」가 검사 밖 구멍이 된다.
    뺀 것은 여기서 받는다.
    """
    calls = screen_calls(os.path.join(ROOT, SCREEN))
    n_all = sum(len(v) for v in calls.values())
    assert n_all, "화면에서 fetch 를 하나도 못 뽑았다 — 추출이 눈멀었다"
    writes = {k: v for k, v in calls.items() if k != "GET"}
    # 2026-10-13: 유일한 쓰기 문(인테이크)을 걷어냈다. 그 뒤로 재는 것은 **「문이 없다」와
    # 「화면이 안 쓴다」가 같이 참인가**다 — 한쪽만 참이면 빨강. 대상 수는 화면의 fetch 전부(읽기 포함).
    if not hasattr(mod, "POST_ALLOW"):
        src = io.open(getattr(mod, "__file__", None) or os.path.join(HERE, "collector.py"), encoding="utf-8").read()
        assert "def do_POST" not in src, "POST_ALLOW 없이 do_POST 가 있다 — 쓰기 문이 검사 밖이다"
        assert not writes, "쓰기 문이 없는데 화면이 쓴다: %s" % writes
        return n_all
    bad = post_missing(calls, mod)
    assert not bad, "화면이 쓰는데 쓰기 경로 목록에 없다(또는 방법을 못 읽었다): %s" % ", ".join(bad)
    return sum(len(v) for v in writes.values())


def t_no_unused_allow_entry(mod):
    """🔴 **아무도 안 쓰는데 열려 있는 항목**이 없나.

    ⚠ 이번 사고의 다른 얼굴이다. 그때는 **파일을 옮겼는데 목록이 안 따라갔고**,
    이건 **화면이 안 쓰게 됐는데 목록에 남는** 쪽이다. 둘 다 **두 곳에 나눠
    적힌 것이 한쪽만 바뀐** 형태다. **열어 둔 것은 언제든 누가 부를 수 있다.**
    """
    html = os.path.join(ROOT, SCREEN)
    used = screen_uses(html, mod)
    _, stale = judge(used, mod.SERVE_ALLOW)
    assert not stale, "화면이 안 쓰는데 열려 있다: %s" % ", ".join(stale)
    return len(mod.SERVE_ALLOW) - len(PAGE_ENTRIES)


def t_import_graph_can_go_red(mod):
    """모듈 그래프 추출이 **빨강을 낼 수 있는가** — 임시 화면·모듈을 먹여 실물 `module_graph` 를 돌린다.

    ① 두 단계 import(화면 → a.js → b.js, 공백 없는 `from"./b.js"`)를 끝까지 따라가나
    ② 목록 밖 모듈(c.js)은 「열었는데 안 연다」로 남나 ③ 아무도 안 부르는 목록 항목(d.js)은 「안 쓰는데 열림」인가
    """
    tmp = tempfile.mkdtemp(prefix="graph-probe-")
    try:
        w = lambda n, body: io.open(os.path.join(tmp, n), "w", encoding="utf-8").write(body)
        w("p.html", '<script>import("./a.js").then(m => m.go())</script>')
        w("a.js", 'import{x}from"./lib/b.js";import "./c.js";export const go=()=>x;')
        os.makedirs(os.path.join(tmp, "lib"))
        w(os.path.join("lib", "b.js"), "export const x=1;")
        allow = {"/": ("p.html", "t"), "/a.js": ("a.js", "t"), "/lib/b.js": (os.path.join("lib", "b.js"), "t"),
                 "/d.js": ("d.js", "t")}
        g = module_graph(os.path.join(tmp, "p.html"), allow, tmp)
        assert g == {"/a.js", "/lib/b.js", "/c.js"}, "그래프를 못 따라갔다: %s" % sorted(g)
        missing, stale = judge(g, allow)
        assert missing == ["/c.js"], "목록 밖 모듈을 못 잡았다: %s" % missing
        assert stale == ["/d.js"], "안 쓰는 항목을 못 잡았다: %s" % stale
        return 3
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


def t_fetch_extraction_is_not_blind(mod):
    """BLIND 축 — **리터럴이 아닌 `fetch(` 가 생기면 위 두 검사는 눈이 먼다.**

    `fetch(url)`·`fetch(`${base}/x`)` 는 정적 추출이 못 읽는다. 그러면 위 검사가
    **못 본 경로를 「없음」으로 세고 조용히 초록**이 된다.
    **0 이 「없음」인지 「못 봄」인지 갈라야 한다** — 그 자리를 실패로 만든다.
    """
    html = os.path.join(ROOT, SCREEN)
    bad = dynamic_fetches(html)
    assert not bad, ("리터럴이 아닌 fetch %d건 — 이 검사는 그 경로를 못 본다: %s"
                     % (len(bad), " | ".join(bad[:2])))
    return 1


TESTS = [
    ("목록이 밖에서 보인다", "신규", t_whitelist_is_visible),
    ("전수를 훑는다", "신규", t_survey_reports_every_entry),
    ("뺀 원본을 새로 열지 않는다", "신규", t_no_new_withheld),
    ("알려진 예외가 그 상태 그대로다", "신규", t_exception_state_still_holds),
    ("/out/ 은 산출물 자리다", "신규", t_out_paths_are_generated),
    ("디렉터리 서빙이 안 살아났다", "회귀", t_no_directory_serving),
    ("심은 유출을 잡는다", "신규", t_detector_catches_a_planted_leak),
    ("화면이 여는 것이 전부 목록에 있다", "신규", t_screen_fetches_are_all_allowed),
    ("화면이 쓰는 것이 전부 쓰기 목록에 있다", "신규", t_screen_posts_are_routed),
    ("아무도 안 쓰는데 열린 것이 없다", "신규", t_no_unused_allow_entry),
    ("fetch 추출이 눈멀지 않았다", "신규", t_fetch_extraction_is_not_blind),
    ("화면 대조가 빨강을 낼 수 있다", "신규", t_screen_checks_can_go_red),
    ("모듈 그래프 대조가 빨강을 낼 수 있다", "신규", t_import_graph_can_go_red),
]


def main():
    mod_path = os.path.abspath(sys.argv[1] if len(sys.argv) > 1
                               else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod_path)
    try:
        mod = load(mod_path)
    except (Exception, SystemExit) as e:
        print("  모듈을 못 읽었다: %s: %s" % (type(e).__name__, e))
        return 1

    # 🔴 **헛빨강 가드.** `SERVE_ALLOW` 의 경로는 **모듈이 로드될 때** 그 파일의
    # 위치로 굳는다. 저장소 밖 사본을 돌리면 **전 항목이 `outside` 로 무너져**
    # 빨강이 무더기로 난다 — 그건 유출을 잡은 것이 아니라 **잰 자리가 틀린 것**이다.
    # **우연한 안전이 통과가 아니듯, 우연한 빨강도 실패가 아니다.**
    # 옛 판·사본을 재려면 **저장소 안에** 두고 돌려라.
    if not os.path.abspath(getattr(mod, "HERE", "")).startswith(ROOT + os.sep):
        print("\n  🔴 이 모듈은 저장소 밖에 있다 (%s)." % mod.HERE)
        print("     경로가 그 위치로 굳어 **전부 `outside` 로 읽힌다** — 재도 뜻이 없다.")
        print("     사본을 저장소 안에 두고 다시 돌려라.")
        return 2

    # 지금 무엇이 열려 있는지부터 **보여 준다** — 통과/실패보다 이게 먼저다.
    print("\n열려 있는 것:")
    try:
        for url, ap, st in survey(mod):
            mark = "🔴" if st in RISK else "  "
            note = " ← 예외: %s" % KNOWN[url][1] if url in KNOWN else ""
            where = ("(경로 미설정 — 404)" if ap is None
                     else os.path.relpath(ap, ROOT) if ap.startswith(ROOT) else ap)
            print("  %s %-26s %-10s %s%s" % (mark, url, st, where, note))
        # 🔴 **환경변수로 받는 경로는 재는 셸의 값이다** — 수집기를 띄운 셸과 다를 수 있다.
        # 무엇으로 쟀는지 찍는다. 안 찍으면 「미설정으로 잰 초록」이 운영 판의 초록으로 읽힌다.
        for var in ("OPENFLOOR_OWNER_FILE", "OPENFLOOR_PM_REPORT_FILE"):
            print("  · %s=%s" % (var, "(설정됨)" if os.environ.get(var) else "(미설정)"))
    except (Exception, SystemExit) as e:
        print("  훑기 실패: %s: %s" % (type(e).__name__, e))

    rows = []
    for name, kind, fn in TESTS:
        try:
            n = fn(mod)
            if n == 0:
                raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
            rows.append(("PASS", kind, name, "대상 %s" % n))
        except (Exception, SystemExit) as e:
            rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))

    print("\n검사:")
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-30s %s" % (st, kind, name, note if st == "PASS" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:200])
    fail = sum(1 for s, _, _, _ in rows if s == "FAIL")
    newf = sum(1 for s, k, _, _ in rows if s == "FAIL" and k == "신규")
    print("\n통과 %d / 실패 %d  (신규 실패 %d, 회귀 실패 %d)"
          % (len(rows) - fail, fail, newf, fail - newf))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
