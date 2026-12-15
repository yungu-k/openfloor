# -*- coding: utf-8 -*-
"""i18n 계층 B·D 단위 검사 — 수집기가 **키만 내는가**, 판정이 한글에서 풀렸는가.

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
모듈 경로를 인자로 받아 옛 사본과 수정본에 같은 검사를 돌린다.

    python3 verify-i18n-v1.py [모듈경로]

`[신규]`(빨강 근거가 있는 것)와 `[회귀]`(전후 초록)를 갈라서 세고, **측정 대상 수**를
같이 찍는다. 0을 돌려주는 검사는 실패로 뒤집는다 — 0은 통과가 아니라 무정보다.

설계 정본: `docs/i18n-design-v1.md`
  §1  결정한 것 = 키로 올린다 / 관찰한 것 = 그대로 통과
  §2  계층 B — `act_label`·`wait_reason` 라벨 방출 중단, `verb` 키 신설, `line` 폐기
  §3  계층 D — 판정 로직이 한글 리터럴에 걸린 자리(검출 어휘를 설정으로)
  §4  규칙 2 — **수집기는 라벨을 방출하지 않는다.** 두 언어 동시 방출안은 기각
"""
import importlib.util
import io
import json
import os
import re
import shutil
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
_n = 0

# 「수집기가 결정한 라벨」을 잡는 자 — 한글이 보이면 라벨이 남은 것이다.
# 관찰값(방 이름·경로·팀원 이름)에는 안 댄다. 그건 사용자의 세계라 한글이 맞다.
KO = re.compile("[가-힣]")


def load(modpath, root):
    """원본을 그대로 적재하고 경로 상수만 임시 디렉터리로 돌린다(운영 out/ 무접촉)."""
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("probe_%d" % _n, modpath)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.ROOT = root
    m.HERE = os.path.join(root, "collector")
    for k, rel in (("OUT", "state.json"), ("EVENTS", "events.jsonl"),
                   ("PREV_SNAP", "prev.json"), ("ROOM_SNAP", "rooms.json")):
        setattr(m, k, os.path.join(root, "out", rel))
    m.HOOKS_DIR = os.path.join(root, "out", "hooks")
    m._PREV_MEMBERS, m._ROOM_STATE, m._ROOM_LEAD, m._MEET_STATE = {}, {}, {}, {}
    return m


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))


def fixture(root, rooms=None, signals=None):
    cfg = os.path.join(root, "config")
    write(os.path.join(cfg, "rooms.local.json"), {"rooms": rooms or []})
    write(os.path.join(cfg, "team.json"), {"known": [], "pins": {}})
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    if signals is not None:
        write(os.path.join(cfg, "signals.local.json"), signals)
    return root


def entry(tool, inp, ts=None):
    # 기본 시각은 지금 — 수집기는 나이를 mtime 이 아니라 마지막 대화 줄 시각으로 잰다(10-14)
    return {"timestamp": ts or time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()), "cwd": "/tmp/probe", "type": "assistant",
            "message": {"content": [{"type": "tool_use", "name": tool, "input": inp}]}}


def session(root, sid8, entries, age_sec=0.0):
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    with io.open(p, "w", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    t = time.time() - age_sec
    os.utime(p, (t, t))
    return p


def hook(root, sid8, event, message=""):
    """훅 기록 하나. `hook_state` 는 `<세션 전체 id>.jsonl` 을 찾는다."""
    d = os.path.join(root, "out", "hooks")
    os.makedirs(d, exist_ok=True)
    full = "%s-0000-0000-0000-000000000000" % sid8
    with io.open(os.path.join(d, full + ".jsonl"), "w", encoding="utf-8") as f:
        f.write(json.dumps({"ts": time.time(), "hook_event_name": event,
                            "message": message}, ensure_ascii=False) + "\n")


def state_of(m, root, names=None, rooms=None):
    sources = [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    return m.build_state(rooms or [],
                         {"known": [], "pins": {},
                          "_path": os.path.join(root, "config", "team.json"),
                          "_teams": [], "_unassigned": "미배정"},
                         names or {}, (["/home/testuser"], ["testuser"]),
                         scan=m.scan_sources(sources), cfg={})


def one(st, name=None):
    return st["members"][0] if name is None else \
        [x for x in st["members"] if x["name"] == name][0]


# ── 계층 B — 수집기는 라벨을 방출하지 않는다 ────────────────────

def t_verb_is_key(mod, tmp):
    """`verb` 가 **키**다. 지금은 `"실행"` 같은 한글 라벨이 그대로 나간다."""
    m = load(mod, fixture(os.path.join(tmp, "a")))
    cases = [(("Edit", "/x/a.py"), "edit"), (("Read", "/x/a.py"), "read"),
             (("Bash", "ls -al"), "run"), (("SendMessage", "[보고] 끝"), "send")]
    for tool, want in cases:
        verb, _ = m.one_line(tool, "")
        assert verb == want, "%s → %r (기대 %r)" % (tool[0], verb, want)
    return len(cases)


def t_no_korean_label_emitted(mod, tmp):
    """`state.json` 어디에도 **수집기가 결정한 한글 라벨**이 없다.

    관찰값(방 이름·대상 경로·팀원 이름)은 한글이어도 된다 — 그건 사용자의 세계다.
    여기서 보는 것은 **수집기가 만든** 필드다.
    """
    root = fixture(os.path.join(tmp, "b"))
    session(root, "aaaa0001", [entry("Bash", {"command": "ls -al"})])
    m = load(mod, root)
    st = state_of(m, root)
    mem = one(st)
    for gone in ("act_label", "wait_reason", "line"):
        assert gone not in mem, "%s 가 아직 나간다: %r" % (gone, mem.get(gone))
    for key in ("act", "verb", "status", "motion"):
        v = mem.get(key)
        assert not (v and KO.search(str(v))), "%s 가 한글 라벨이다: %r" % (key, v)
    return len(mem)


def t_wait_is_key(mod, tmp):
    """`wait` 는 키다 — `stop` / `notification` / `permission`."""
    root = fixture(os.path.join(tmp, "c"))
    session(root, "bbbb0001", [entry("Bash", {"command": "ls"})])
    hook(root, "bbbb0001", "Notification", "Claude needs your permission to run Bash")
    m = load(mod, root)
    mem = one(state_of(m, root))
    assert mem["status"] == "waiting", mem["status"]
    assert mem.get("wait") == "permission", "wait 키가 아니다: %r" % (mem.get("wait"),)
    return 1


def t_events_carry_keys(mod, tmp):
    """`events.jsonl` 도 키를 싣는다 — 안 그러면 옛 줄만 한글인 혼합 로그가 된다."""
    root = fixture(os.path.join(tmp, "d"))
    session(root, "cccc0001", [entry("Bash", {"command": "ls -al"})])
    m = load(mod, root)
    m._PREV_MEMBERS = {}
    st = state_of(m, root)
    m._BASELINE_DONE = True                    # 기준선 삼키기를 건너뛴다
    evs = m.diff_events(st["members"])
    acts = [e.get("act") for e in evs if e.get("act")]
    assert acts, "act 이벤트가 없다"
    for a in acts:
        assert not KO.search(str(a)), "이벤트가 한글 라벨을 싣는다: %r" % (a,)
    return len(evs)


def t_message_tag_survives(mod, tmp):
    """⚠ 꼬리표는 **관찰 데이터**다 — 키로 바꾸면서 잃어버리면 안 된다.

    종전엔 `[보고]` 가 동사 자리에 들어갔다. `verb` 를 키로 올리면 그 자리가 없어지는데,
    꼬리표는 팀이 실제로 쓴 말이라 번역 대상이 아니라 **통과 대상**이다(설계 §1).
    """
    m = load(mod, fixture(os.path.join(tmp, "e")))
    verb, target = m.one_line(("SendMessage", "[보고] 방 매칭 끝"), "")
    assert verb == "send", verb
    assert "[보고]" in target, "꼬리표가 사라졌다: %r" % (target,)
    return 1


def t_unknown_tool_kept_raw(mod, tmp):
    """[회귀] 모르는 도구는 **도구명 그대로** — 조용히 「실행」으로 뭉뚱그리지 않는다."""
    m = load(mod, fixture(os.path.join(tmp, "f")))
    verb, _ = m.one_line(("SomeNewTool", "/x/a.py"), "")
    assert verb == "SomeNewTool", verb
    verb, _ = m.one_line(("mcp__atlassian__jira_get_issue", "X-1"), "")
    assert "jira" in verb, verb
    return 2


def t_act_key_unchanged(mod, tmp):
    """[회귀] `act` 키 어휘는 안 바뀐다 — 라벨만 떼는 작업이다."""
    m = load(mod, fixture(os.path.join(tmp, "g")))
    cases = [(("Read", "/x/report.log"), "review"), (("Read", "/x/a.py"), "explore"),
             (("Edit", "/x/a.md"), "doc"), (("Bash", "pytest -q"), "runtest"),
             (("SendMessage", "hi"), "talk")]
    for (tool, target), want in cases:
        got = m.classify_one(tool, target)
        assert got == want, "%s %s → %r (기대 %r)" % (tool, target, got, want)
    return len(cases)


# ── 계층 D — 판정이 한글 리터럴에서 풀렸는가 ────────────────────

def t_blocked_marker_configurable(mod, tmp):
    """「차단」 판정이 **설정**으로 빠졌다 — 다른 팀은 자기 꼬리표를 쓴다."""
    root = fixture(os.path.join(tmp, "h"),
                   signals={"blocked_markers": ["[HALT]"]})
    m = load(mod, root)
    sig = m.load_signals()
    assert "[HALT]" in sig["blocked_markers"], sig
    p = session(root, "dddd0001", [entry("SendMessage", {"summary": "[HALT] 막혔다"})])
    s = m.scan_session(p, [], sig)
    assert s["blocked"] is True, "설정한 꼬리표로 차단을 못 잡는다"
    return 1


def t_blocked_default_two_languages(mod, tmp):
    """기본값에 **두 언어가 다 있다** — 우리도 안 깨지고 남도 쓴다."""
    m = load(mod, fixture(os.path.join(tmp, "i")))
    sig = m.load_signals()
    assert "[차단]" in sig["blocked_markers"], sig["blocked_markers"]
    assert any("BLOCK" in x.upper() for x in sig["blocked_markers"]), sig["blocked_markers"]
    low = [x.lower() for x in sig["permission_markers"]]
    assert "permission" in low and "권한" in low, sig["permission_markers"]
    return len(sig["blocked_markers"]) + len(sig["permission_markers"])


def t_permission_marker_configurable(mod, tmp):
    """권한 대기 검출 어휘도 설정이다. 화면 언어와 **다른 축**이다."""
    root = fixture(os.path.join(tmp, "j"), signals={"permission_markers": ["需要授权"]})
    session(root, "eeee0001", [entry("Bash", {"command": "ls"})])
    hook(root, "eeee0001", "Notification", "需要授权")
    m = load(mod, root)
    mem = one(state_of(m, root))
    assert mem.get("wait") == "permission", "설정한 어휘로 권한 대기를 못 잡는다: %r" % (mem,)
    return 1


def t_meeting_end_uses_key(mod, tmp):
    """회의 종료 판정이 **한글 라벨 비교**에서 키 비교로 바뀌었다.

    `acts.get(n) == "팀원과 협의"` 였다. ko 어휘를 한 글자 고치면 회의가 안 접힌다 —
    번역이 기능을 깨는 자리(계층 D)이고, 조용히 깨진다.
    """
    m = load(mod, fixture(os.path.join(tmp, "k")))
    m.MEET_MIN_SEC = 0
    mt = [{"a": "갑", "b": "을", "n": 4}]
    talking = {"갑": "talk", "을": "talk"}
    for _ in range(3):
        assert m.prune_meetings(mt, talking), "협의 중인데 회의가 접혔다"
    m._MEET_STATE.clear()
    left = {"갑": "code", "을": "code"}
    m.prune_meetings(mt, left)
    assert m.prune_meetings(mt, left) == [], "이탈했는데 회의가 안 접힌다"
    return 2


def t_observed_values_pass_through(mod, tmp):
    """[회귀] **관찰한 것은 통과**한다 — 방 이름·대상은 번역하지 않는다."""
    root = fixture(os.path.join(tmp, "l"),
                   rooms=[{"name": "키오스크 모니터", "match": ["dev/kiosk"]}])
    session(root, "ffff0001", [entry("Read", {"file_path": "/mnt/c/dev/kiosk/보고서.md"})])
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    st = m.build_state(rooms, team, {}, (["/home/testuser"], ["testuser"]),
                       scan=m.scan_sources([{"label": "", "configured": True,
                                             "path": os.path.join(root, "projects")}]),
                       cfg=cfg)
    mem = one(st)
    # 방 이름은 설정에서 온 **관찰값**이라 한글 그대로 통과한다 — 이게 이 검사의 축이다
    assert mem["project"] == "키오스크 모니터", mem["project"]
    # ⚠ 대상 경로는 **다른 축**이 먹는다. 이 고정물 경로는 저장소 밖이라 반출 범위
    # 규칙(`target_scope=="out"`)이 값을 안 낸다 — 「관찰값이라 통과」보다 그쪽이 먼저다.
    # 두 규칙이 겹치는 자리라 **어느 쪽이 이기는지**를 여기에 못 박아 둔다
    assert mem["target"] == "" and mem["target_scope"] == "out", \
        "저장소 밖 대상이 나갔다: %r" % (mem.get("target"),)
    return 2


TESTS = [
    ("verb 가 키다", "신규", t_verb_is_key),
    ("수집기가 만든 한글 라벨이 안 나간다", "신규", t_no_korean_label_emitted),
    ("wait 가 키다", "신규", t_wait_is_key),
    ("events 도 키를 싣는다", "신규", t_events_carry_keys),
    ("메시지 꼬리표는 관찰값으로 살아남는다", "신규", t_message_tag_survives),
    ("모르는 도구는 도구명 그대로", "회귀", t_unknown_tool_kept_raw),
    ("act 키 어휘 불변", "회귀", t_act_key_unchanged),
    ("차단 꼬리표가 설정이다", "신규", t_blocked_marker_configurable),
    ("검출 기본값에 두 언어가 다 있다", "신규", t_blocked_default_two_languages),
    ("권한 검출 어휘가 설정이다", "신규", t_permission_marker_configurable),
    ("회의 종료가 키 비교로 돈다", "신규", t_meeting_end_uses_key),
    ("관찰값은 그대로 통과", "회귀", t_observed_values_pass_through),
]


def main():
    mod = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-i18n-")
    rows = []
    try:
        for name, kind, fn in TESTS:
            try:
                n = fn(mod, tmp)
                if n == 0:
                    raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
                rows.append(("PASS", kind, name, "" if n is None else "대상 %d" % n))
            except (Exception, SystemExit) as e:
                rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-38s %s" % (st, kind, name, note if st == "PASS" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:160])
    fail = sum(1 for s, _, _, _ in rows if s == "FAIL")
    new_fail = sum(1 for s, k, _, _ in rows if s == "FAIL" and k == "신규")
    print("\n통과 %d / 실패 %d  (신규 실패 %d, 회귀 실패 %d)"
          % (len(rows) - fail, fail, new_fail, fail - new_fail))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
