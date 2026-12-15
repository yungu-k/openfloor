# -*- coding: utf-8 -*-
"""반출 반증 v1 — **무엇이 새면 위험한가**를 축으로 다시 짠다.

    python3 verify-leak-v1.py

## 왜 다시 짜나

옛 반증 14케이스는 `mask_text` 를 직접 때려 **「가린 값이 샜나」**를 쟀다.
그 검사는 **틀리지 않았고 지금도 유효하다** — `mask_text` 는 여전히 살아서
메시지 요약·방 이름·콘솔 경로를 가린다.

**문제는 층이 하나뿐이라는 것이다.** 그 뒤로 구조가 바뀌어 새는 자리가 셋이 됐다:

| 층 | 무엇을 하나 | 옛 14케이스가 보나 |
|---|---|---|
| **가린다** | `mask_text` — 홈 접두·마스크 단어 세그먼트 | ✅ 본다 |
| **안 만든다** | 저장소 밖 대상·소스 경로를 값으로 안 낸다 | ❌ **가릴 값이 애초에 없다** |
| **채널이 다르다** | 콘솔엔 경로가 남고 `state.json` 엔 안 남는다 | ❌ 본 적 없다 |

⇒ **옛 14가 전부 초록이어도 「반출 안전」이 아니다.** 「빈 걸 재고 있다」일 수 있다(tw).

## ⚠ 못 재는 축이 있다 — 적어 두는 게 안 적는 것보다 낫다

**문장으로 새는 위험은 이 검사가 못 잡는다.** 오늘 실제로 그렇게 샜다 —
오너 선언 파일이 「사내 GitLab 토큰이 평문으로 박혀 있다」 같은 **문장**을 서빙했고,
반출 게이트도 마스킹도 못 잡았다. **둘 다 경로만 안다.**

> **「경로 0건」을 「반출 안전」의 증거로 쓰지 않는다.**
> 이 파일이 초록이라는 것은 **경로·식별자가 안 샌다**는 뜻이지 그 이상이 아니다.

## 검사에 눈이 있음을 어떻게 보이나

**옛 코드 사본이 필요 없다.** 가드를 **그 자리에서 꺼서** 실제로 새게 만든다
(`path_scope` 를 「전부 안쪽」으로 바꾼다). 축마다 **끄면 빨강 / 켜면 초록**을 같이 낸다 —
빨강을 못 만드는 축은 **그 자체가 결함**이라 실패로 뒤집는다.
"""
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MOD = os.path.join(HERE, "collector.py")
_n = 0

# 심은 가짜 식별자 — 실값을 쓰면 검사 자체가 반출이 된다
PLANT = ["ACMECORP", "GLOBEXCO", "SECRETSVC"]


def load(root):
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("leak_%d" % _n, MOD)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.ROOT = root
    m.HERE = os.path.join(root, "collector")
    for k, rel in (("OUT", "state.json"), ("EVENTS", "events.jsonl"),
                   ("PREV_SNAP", "prev.json"), ("ROOM_SNAP", "rooms.json"),
                   ("ROOM_HITS", "room-hits.json")):
        setattr(m, k, os.path.join(root, "out", rel))
    m.OWNER_SRC = os.path.join(root, "config", "pending-owner.local.json")
    m._PREV_MEMBERS, m._ROOM_STATE, m._ROOM_LEAD, m._MEET_STATE = {}, {}, {}, {}
    m._ROOM_MISS, m._SIGNALS, m._OFFICE, m._ROOM_HITS = {}, None, None, {}
    return m


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))


def fixture(root):
    cfg = os.path.join(root, "config")
    write(os.path.join(cfg, "rooms.local.json"), {"rooms": []})
    write(os.path.join(cfg, "team.json"), {"known": [], "pins": {}})
    # 마스크 목록에 **심은 식별자를 일부러 안 넣는다** — 「목록에 있으니 가려진다」가
    # 아니라 「구조가 값을 안 만든다」를 재는 검사다
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    os.makedirs(os.path.join(root, "collector"), exist_ok=True)
    return root


def session(root, sid8, tool, target, age=5.0):
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    inp = {"command": target} if tool == "Bash" else {"file_path": target}
    # 대화 시각과 mtime 을 같은 나이로 — 수집기는 나이를 마지막 대화 줄 시각으로 잰다(10-14)
    ts = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - age))
    write(p, json.dumps({"timestamp": ts, "cwd": "/tmp/probe",
                         "type": "assistant",
                         "message": {"content": [{"type": "tool_use", "name": tool,
                                                  "input": inp}]}}, ensure_ascii=False) + "\n")
    t = time.time() - age
    os.utime(p, (t, t))


def run(m, root, sources=None):
    """수집기 원본으로 한 주기를 돌린다 — state·events·콘솔을 모두 걷는다."""
    import contextlib
    srcs = sources or [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    scan = m.scan_sources(srcs)
    scan["unread"] = []
    st = m.build_state([], {"known": [], "pins": {},
                            "_path": os.path.join(root, "config", "team.json"),
                            "_teams": [], "_unassigned": "미배정"},
                       {}, m.load_privacy(), scan=scan, cfg={})
    m._PREV_MEMBERS = {n["name"]: {"room": None, "act": "talk", "status": "working",
                                   "blocked": False} for n in st["members"]}
    m._BASELINE_DONE = True
    evs = m.diff_events(st["members"])
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        console = m.source_summary(scan, m.load_privacy())
    return {"state": json.dumps(st, ensure_ascii=False),
            "events": json.dumps(evs, ensure_ascii=False),
            "console": console + buf.getvalue(), "st": st}


def leaked(blob, words=PLANT):
    return sorted({w for w in words if w in blob})


def blind(m):
    """가드를 끈다 — **실제로 새게 만들어** 이 검사가 빨강을 낼 수 있음을 보인다."""
    m.path_scope = lambda *a, **k: "in"


# ── 축 A. 저장소 밖 활동 대상이 어느 필드로든 나간다 ─────────────

def a_outside_target(tmp, off):
    root = fixture(os.path.join(tmp, "a-off" if off else "a-on"))
    m = load(root)
    if off:
        blind(m)
    # ⚠ 심은 식별자를 **말단 두 세그먼트 안**에 둔다. 처음엔 `/mnt/c/A-repo/app/B.py`
    # 로 뒀더니 `short_target` 축약이 앞 세그먼트를 잘라 **A 가 우연히 안 샜다** —
    # 가드를 꺼도 안 새는 축은 그만큼 눈이 없는 것이다. **우연한 안전은 통과가 아니다.**
    session(root, "aa010001", "Edit", "/mnt/c/x/%s/%s.py" % (PLANT[0], PLANT[2]))
    session(root, "bb020002", "Bash", "cd /mnt/c/y/%s && pytest -q" % PLANT[1])
    r = run(m, root)
    return leaked(r["state"] + r["events"])


# ── 축 B. 소스 경로가 state.json 으로 나간다 ────────────────────

def b_source_path(tmp, off):
    root = fixture(os.path.join(tmp, "b-off" if off else "b-on"))
    m = load(root)
    home = os.path.join(root, "%s-home" % PLANT[0], "projects")
    os.makedirs(os.path.join(home, "-probe"), exist_ok=True)
    session(root, "cc030003", "Edit", os.path.join(root, "collector", "office.html"))
    srcs = [{"label": "", "path": os.path.join(root, "projects"), "configured": True},
            {"label": "", "path": home, "configured": True}]
    if off:
        # 「경로를 실어 보낸다」로 되돌린 상태 — 옛 계약이 어떻게 샜는지 그대로 재현한다
        orig = m.source_rows
        m.source_rows = lambda scan, privacy=([], []): [
            dict(r, path=r["path"]) for r in scan.get("roots", [])]
    r = run(m, root, srcs)
    return leaked(r["state"])


# ── 축 C. 판정이 안 서는데 통과한다 ─────────────────────────────

def c_undecidable(tmp, off):
    """상대경로·`~`·드라이브 표기·심링크. **모르면 안 낸다**(fail-closed)."""
    root = fixture(os.path.join(tmp, "c-off" if off else "c-on"))
    m = load(root)
    if off:
        blind(m)
    forms = ["../%s-repo/x.py" % PLANT[0],
             "~/%s/y.py" % PLANT[1],
             "C:\\%s\\z.py" % PLANT[2],
             "./%s-rel/w.py" % PLANT[0]]
    bad = []
    for f in forms:
        if m.path_scope(f, None) != "out":
            bad.append(f)
    return bad


# ── 축 D. 가린 것과 원래 없는 것이 같아 보인다 ──────────────────

def d_scope_distinguishes(tmp, off):
    """`scope` 가 셋을 갈라야 한다. 안 갈리면 사람이 「원래 그런가 보다」로 읽는다."""
    root = fixture(os.path.join(tmp, "d-off" if off else "d-on"))
    m = load(root)
    if off:
        blind(m)
    session(root, "dd040004", "Edit", "/mnt/c/%s-repo/x.py" % PLANT[0])
    r = run(m, root)
    scopes = {x["target_scope"] for x in r["st"]["members"]}
    ev = [e for e in json.loads(r["events"]) if e.get("kind") == "act"]
    ok = ("out" in scopes) and ev and ev[0].get("scope") == "out"
    return [] if ok else ["scope 가 「가림」을 안 말한다: %r / %r" % (scopes, ev[:1])]


AXES = [
    ("A 저장소 밖 활동 대상", a_outside_target),
    ("B 소스 경로", b_source_path),
    ("C 판정 불가 형태", c_undecidable),
    ("D 가림과 없음의 구분", d_scope_distinguishes),
]


def main():
    tmp = tempfile.mkdtemp(prefix="verify-leak-")
    rows = []
    try:
        for name, fn in AXES:
            try:
                on = fn(tmp, off=False)     # 가드 켠 상태 — 비어야 한다
            except Exception as e:
                rows.append((name, "ERR", "%s: %s" % (type(e).__name__, e), None)); continue
            try:
                off = fn(tmp, off=True)     # 가드 끈 상태 — 나와야 한다
            except Exception as e:
                rows.append((name, "ERR", "가드를 끈 실행이 죽었다: %s" % e, None)); continue
            if on:
                rows.append((name, "FAIL", "샜다: %s" % (on,), off))
            elif not off:
                rows.append((name, "BLIND", "가드를 꺼도 안 샌다 — 이 축은 아무것도 안 본다", off))
            else:
                rows.append((name, "PASS", "", off))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print("반출 반증 v1 — 심은 식별자 %s" % ", ".join(PLANT))
    print()
    for name, st, why, off in rows:
        mark = {"PASS": "PASS ", "FAIL": "FAIL ", "BLIND": "BLIND", "ERR": "ERR  "}[st]
        extra = ("  · 가드 끄면 %d건 샌다(눈 있음)" % len(off)) if st == "PASS" else ""
        print("  %s %-22s%s" % (mark, name, extra))
        if why:
            print("        └ %s" % str(why)[:150])
    bad = [r for r in rows if r[1] != "PASS"]
    print()
    # 한계를 **먼저** 찍고 셈을 마지막에 둔다 — 화면에서는 둘 다 보이고,
    # `tail -1` 로 결과만 걷는 쪽에는 셈이 잡힌다
    print("⚠ 이 초록은 **경로·식별자가 안 샌다**는 뜻이다. 문장으로 새는 위험은 이 검사가")
    print("  못 잡는다 — 「경로 0건」을 「반출 안전」의 증거로 쓰지 않는다.")
    print()
    print("축 %d개 · 통과 %d · 문제 %d" % (len(rows), len(rows) - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
