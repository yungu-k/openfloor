# -*- coding: utf-8 -*-
"""반출 범위 검사 — **저장소 밖 활동 대상을 값으로 안 낸다.**

    python3 verify-scope-v1.py [모듈경로]

이 화면은 캡처돼 블로그로 나간다. 그런데 같은 PC 에서 팀이 **사내 저장소**를 만지면
그 경로가 캐릭터 행위 칩에 그대로 찍힌다. design 판정:

  저장소 **안** 경로  → 그대로 낸다
  저장소 **밖** 경로  → **값을 안 만든다.** 파일명도, 저장소·프로젝트 이름도

⚠ **자르는 자리는 수집기 출력이다.** 표시 계층에서 가리면 `state.json` 에 원본이
남고 그 파일은 언제든 나간다 — 팀 마스킹 원칙과 같다.

⚠ **안쪽까지 뭉개면 화면이 아무 말도 안 하게 된다.** 그래서 이 검사는 양방향이다:
밖이 잘리는가 **그리고** 안이 안 잘리는가.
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
_n = 0


def load(modpath, root):
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("probe_%d" % _n, modpath)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.ROOT = root
    m.HERE = os.path.join(root, "collector")
    for k, rel in (("OUT", "state.json"), ("EVENTS", "events.jsonl"),
                   ("PREV_SNAP", "prev.json"), ("ROOM_SNAP", "rooms.json"),
                   ("ROOM_HITS", "room-hits.json")):
        setattr(m, k, os.path.join(root, "out", rel))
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
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    os.makedirs(os.path.join(root, "collector"), exist_ok=True)
    return root


def session(root, sid8, tool, target, age_sec=5.0):
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    inp = {"command": target} if tool == "Bash" else {"file_path": target}
    e = {"timestamp": "2026-09-10T10:00:00.000Z", "cwd": "/tmp/probe", "type": "assistant",
         "message": {"content": [{"type": "tool_use", "name": tool, "input": inp}]}}
    write(p, json.dumps(e, ensure_ascii=False) + "\n")
    t = time.time() - age_sec
    os.utime(p, (t, t))
    return p


def member_of(m, root, tool, target):
    session(root, "aa010001", tool, target)
    sources = [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    st = m.build_state([], {"known": [], "pins": {},
                            "_path": os.path.join(root, "config", "team.json"),
                            "_teams": [], "_unassigned": "미배정"},
                       {"aa010001": "갑"}, (["/home/testuser"], ["testuser"]),
                       scan=m.scan_sources(sources), cfg={})
    return st, st["members"][0]


# ── 검사 ────────────────────────────────────────────────────────

def t_outside_path_is_withheld(mod, tmp):
    """**저장소 밖 경로는 값이 안 나간다** — 파일명도 저장소 이름도."""
    root = fixture(os.path.join(tmp, "a"))
    m = load(mod, root)
    st, mem = member_of(m, root, "Edit", "/mnt/c/other-repo/app/report_store.py")
    blob = json.dumps(st, ensure_ascii=False)
    assert "report_store" not in blob, "파일명이 나갔다"
    assert "other-repo" not in blob, "저장소 이름이 나갔다"
    assert mem["target"] == "" and mem["act_target"] == "", mem
    assert mem["target_scope"] == "out", mem.get("target_scope")
    return 1


def t_inside_path_is_kept(mod, tmp):
    """⚠ **안쪽까지 뭉개면 화면이 아무 말도 안 하게 된다.** 안은 그대로 낸다."""
    root = fixture(os.path.join(tmp, "b"))
    m = load(mod, root)
    inside = os.path.join(root, "collector", "office.html")
    st, mem = member_of(m, root, "Edit", inside)
    assert "office.html" in (mem["target"] or ""), "안쪽 경로까지 잘렸다: %r" % (mem,)
    assert mem["target_scope"] == "in", mem.get("target_scope")
    return 1


def t_bash_command_with_outside_path(mod, tmp):
    """명령 문자열에 밖 경로가 섞이면 **명령 전체를 안 낸다.**

    경로만 도려내면 앞뒤 구조가 남아 무엇을 만졌는지가 오히려 드러난다 —
    세그먼트 마스킹이 단어만 안 지우는 것과 같은 이유다.
    """
    root = fixture(os.path.join(tmp, "c"))
    m = load(mod, root)
    st, mem = member_of(m, root, "Bash", 'cd /mnt/c/other-repo && pytest -q')
    blob = json.dumps(st, ensure_ascii=False)
    assert "other-repo" not in blob and "pytest" not in blob, "명령이 새 나갔다: %r" % (mem,)
    assert mem["target_scope"] == "out", mem
    return 1


def t_no_target_is_its_own_state(mod, tmp):
    """대상이 **없는 것**과 **가린 것**은 다르다 — 셋을 가른다(none/in/out)."""
    root = fixture(os.path.join(tmp, "d"))
    m = load(mod, root)
    st, mem = member_of(m, root, "Bash", "ls -al")
    assert mem["target_scope"] == "in", "경로가 없는 명령까지 가렸다: %r" % (mem,)
    root2 = fixture(os.path.join(tmp, "e"))
    m2 = load(mod, root2)
    d = os.path.join(root2, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "bb020002-0000-0000-0000-000000000000.jsonl")
    write(p, json.dumps({"timestamp": "2026-09-10T10:00:00.000Z", "type": "assistant",
                         "message": {"content": [{"type": "text", "text": "그냥 문장"}]}},
                        ensure_ascii=False) + "\n")
    sources = [{"label": "", "path": os.path.join(root2, "projects"), "configured": True}]
    st2 = m2.build_state([], {"known": [], "pins": {},
                              "_path": os.path.join(root2, "config", "team.json"),
                              "_teams": [], "_unassigned": "미배정"},
                         {"bb020002": "을"}, (["/home/testuser"], ["testuser"]),
                         scan=m2.scan_sources(sources), cfg={})
    assert st2["members"][0]["target_scope"] == "none", st2["members"][0]
    return 2


def t_events_follow_the_same_rule(mod, tmp):
    """`events.jsonl` 도 같은 규칙 — 한 통로만 막으면 다른 통로로 나간다.
    ⚠ 이 검사는 처음에 **옛 코드에서도 통과**했다 — 밖/안을 안 갈라 재서
    「안 샌다」가 우연히 참이었다. **먼저 안쪽으로 이벤트가 실제로 대상을 싣는지**를
    보이고(눈이 있음), 그 다음에 밖이 안 실리는지를 본다.
    """
    # ① 안쪽 — 이벤트가 대상을 **싣는다**(이 검사가 볼 수 있는 것이 있다)
    root_in = fixture(os.path.join(tmp, "f-in"))
    mi = load(mod, root_in)
    st_i, _ = member_of(mi, root_in, "Edit", os.path.join(root_in, "collector", "office.html"))
    # `act` 이벤트는 **변화**라야 생긴다 — 기준선을 다른 행위로 깔아야 이 검사가 볼 것이 생긴다
    mi._PREV_MEMBERS = {"갑": {"room": None, "act": "talk", "status": "working", "blocked": False}}
    mi._BASELINE_DONE = True
    ev_in = mi.diff_events(st_i["members"])
    got = [e for e in ev_in if e.get("kind") == "act" and e.get("target")]
    assert got, "안쪽인데 이벤트가 대상을 안 싣는다 — 이 검사엔 눈이 없다: %r" % (ev_in,)
    assert "office.html" in json.dumps(got, ensure_ascii=False), got

    # ② 밖 — 같은 자리에 아무것도 안 실린다
    root = fixture(os.path.join(tmp, "f-out"))
    m = load(mod, root)
    st, mem = member_of(m, root, "Edit", "/mnt/c/other-repo/app/secret_thing.py")
    m._BASELINE_DONE = True
    evs = m.diff_events(st["members"])
    blob = json.dumps(evs, ensure_ascii=False)
    assert "secret_thing" not in blob and "other-repo" not in blob, "이벤트로 샜다: %s" % blob
    return len(ev_in) + len(evs)


def t_classification_survives(mod, tmp):
    """⚠ **가리되 분류는 유지한다.** 밖 파일이어도 「무슨 일인가」는 맞춘다.

    값을 지우고 나서 분류하면 확장자가 사라져 문서 편집이 코드 편집으로 뭉개진다 —
    **가리는 것과 모르는 것은 다르다.**
    """
    root = fixture(os.path.join(tmp, "g"))
    m = load(mod, root)
    st, mem = member_of(m, root, "Edit", "/mnt/c/other-repo/docs/note.md")
    assert mem["act"] == "doc", "밖 파일이라고 분류까지 잃었다: %r" % (mem["act"],)
    assert mem["act_target"] == "", mem
    return 1


def t_unresolvable_is_treated_as_outside(mod, tmp):
    """판정이 안 서면 **밖으로 친다** — fail-closed. 모르면 안 낸다."""
    root = fixture(os.path.join(tmp, "h"))
    m = load(mod, root)
    for t in ("/../../weird/../thing.py", "C:\\other\\repo\\x.py"):
        assert m.path_scope(t) == "out", "판정 불가를 안쪽으로 봤다: %r" % (t,)
    return 2


def t_event_says_why_target_is_empty(mod, tmp):
    """⚠ 타임라인에서 **「가린 것」과 「원래 대상이 없는 것」이 갈려야 한다.**

    실측: `act` 이벤트 806건이 **전부** 대상이 비어 있었다 — 반출 범위 때문이 아니라
    `display_target` 이 파일처럼 보일 때만 대상을 붙이고 `talk`·`wait` 은 아예 안 붙여서다.
    그래서 밖이라 가린 줄이 **시각적으로 구별되지 않는다** — 「기록이 있는데 내용이
    없다」가 「원래 없다」로 읽힌다.
    """
    root = fixture(os.path.join(tmp, "i"))
    m = load(mod, root)
    st, _ = member_of(m, root, "Edit", "/mnt/c/other-repo/app/x.py")
    m._PREV_MEMBERS = {"갑": {"room": None, "act": "talk", "status": "working", "blocked": False}}
    m._BASELINE_DONE = True
    acts = [e for e in m.diff_events(st["members"]) if e["kind"] == "act"]
    assert acts, "act 이벤트가 없다 — 이 검사엔 눈이 없다"
    assert acts[0].get("scope") == "out", "가린 이유를 안 싣는다: %r" % (acts[0],)

    root2 = fixture(os.path.join(tmp, "j"))
    m2 = load(mod, root2)
    st2, _ = member_of(m2, root2, "Bash", "ls -al")
    m2._PREV_MEMBERS = {"갑": {"room": None, "act": "talk", "status": "working", "blocked": False}}
    m2._BASELINE_DONE = True
    acts2 = [e for e in m2.diff_events(st2["members"]) if e["kind"] == "act"]
    assert acts2 and acts2[0].get("scope") == "in", \
        "가린 적 없는 줄까지 out 으로 찍었다: %r" % (acts2,)
    return 2


TESTS = [
    ("저장소 밖 경로는 값이 안 나간다", "신규", t_outside_path_is_withheld),
    ("저장소 안 경로는 그대로 낸다", "신규", t_inside_path_is_kept),
    ("밖 경로가 섞인 명령은 통째로 안 낸다", "신규", t_bash_command_with_outside_path),
    ("없음 / 안 / 밖을 가른다", "신규", t_no_target_is_its_own_state),
    ("events 도 같은 규칙", "신규", t_events_follow_the_same_rule),
    ("가리되 분류는 유지한다", "신규", t_classification_survives),
    ("이벤트가 「가림」과 「없음」을 가른다", "신규", t_event_says_why_target_is_empty),
    ("판정 불가는 밖으로 친다", "신규", t_unresolvable_is_treated_as_outside),
]


def main():
    mod = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-scope-")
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
        print("  %-4s [%s] %-34s %s" % (st, kind, name, note if st == "PASS" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:170])
    fail = sum(1 for s, _, _, _ in rows if s == "FAIL")
    print("\n통과 %d / 실패 %d" % (len(rows) - fail, fail))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
