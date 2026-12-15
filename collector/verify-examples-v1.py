# -*- coding: utf-8 -*-
"""예시 설정 정직성 검사 — **복사해서 그대로 돌린 결과**로 잰다.

    python3 verify-examples-v1.py [모듈경로]

`*.example.json` 은 「파일이 있는가」로 검증하면 안 된다. **복사해 돌렸을 때
무슨 일이 벌어지는가**가 유일한 기준이다. 예시가 「작동하는 척」하면 셋 중 하나가 난다:

  ① 자리표시자만 든 채 **정상처럼 돌고**, 사람은 설정이 먹은 줄 안다
  ② 남의 팀 편성·남의 저장소 이름이 **자기 화면에 뜬다**
  ③ 아무것도 안 맞아 화면이 비는데, 그게 **설정 미비인지 조용한 하루인지 안 갈린다**

그래서 이 검사는 예시 파일을 **진짜로 복사해서** 원본 로더를 돌린다.
`[신규]`/`[회귀]`를 갈라 세고 측정 대상 수를 찍는다(0이면 실패로 뒤집는다).
"""
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CFG = os.path.join(ROOT, "config")
_n = 0

# 이 저장소가 실제로 쓰는 팀원·저장소 이름. 예시에 이게 있으면 남의 화면에 우리가 뜬다.
# 조직·프로젝트 이름은 코드에 적지 않는다 — 적으면 이 검사가 그 이름을 반출한다.
# 각자의 이름은 config/ours.local.json (gitignore, 문자열 배열)에 둔다.
OURS = ["planner", "devops", "loganalyst", "qa2", "design2", "dev2", "ai-team-office"]
_OURS_LOCAL = os.path.join(CFG, "ours.local.json")
if os.path.exists(_OURS_LOCAL):
    with open(_OURS_LOCAL, encoding="utf-8") as _f:
        OURS += [str(w).lower() for w in json.load(_f)]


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
    m._SIGNALS = None
    m._OFFICE = None
    return m


def copy_examples(root, only=None):
    """예시를 **실제로 복사한다** — `*.example.json` → `*.local.json` / `privacy.json`."""
    dst = os.path.join(root, "config")
    os.makedirs(dst, exist_ok=True)
    names = {"rooms.example.json": "rooms.local.json",
             "teams.example.json": "teams.local.json",
             "sources.example.json": "sources.local.json",
             "signals.example.json": "signals.local.json",
             "office.example.json": "office.local.json",
             "privacy.example.json": "privacy.json"}
    n = 0
    for src, out in names.items():
        if only and src not in only:
            continue
        p = os.path.join(CFG, src)
        if os.path.exists(p):
            shutil.copy(p, os.path.join(dst, out))
            n += 1
    return n


def read_example(name):
    with io.open(os.path.join(CFG, name), encoding="utf-8") as f:
        return json.load(f)


def flat(obj):
    """설정 안의 모든 문자열 — 주석(`_` 로 시작하는 키)은 뺀다."""
    out = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if isinstance(k, str) and k.startswith("_"):
                continue
            out += flat(v)
    elif isinstance(obj, list):
        for v in obj:
            out += flat(v)
    elif isinstance(obj, str):
        out.append(obj)
    return out


# ── 검사 ────────────────────────────────────────────────────────

def t_privacy_example_refuses_to_run(mod, tmp):
    """**마스킹 설정은 예시 그대로면 기동을 거부한다.** 무마스킹으로 도는 것이 최악이다."""
    root = os.path.join(tmp, "a")
    assert copy_examples(root, only={"privacy.example.json"}) == 1
    m = load(mod, root)
    try:
        m.load_privacy()
    except SystemExit as e:
        assert "privacy" in str(e), str(e)
        return 1
    raise AssertionError("예시를 그대로 복사했는데 마스킹이 켜진 채 돌았다")


def t_sources_example_refuses_to_run(mod, tmp):
    """소스 목록도 같다 — 자리표시자를 실경로로 받아들이면 명단이 반쪽이 된다."""
    root = os.path.join(tmp, "b")
    copy_examples(root, only={"sources.example.json", "privacy.example.json"})
    m = load(mod, root)
    try:
        m.load_sources()
    except SystemExit as e:
        assert "sources" in str(e) and "자리표시자" in str(e), str(e)
        return 1
    raise AssertionError("자리표시자 경로를 받아들였다")


def t_rooms_example_is_empty_not_fake(mod, tmp):
    """**방 예시는 가짜 방을 만들지 않는다.**

    가짜 방이 있으면 화면에 방이 뜨는데 아무도 안 간다 — 「설정이 먹었고 조용한 하루」로
    보인다. 비어 있으면 `empty` 라 말할 수 있고, 그건 **사람이 고칠 수 있는 사실**이다.
    """
    root = os.path.join(tmp, "c")
    copy_examples(root)
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert rooms == [], "예시가 가짜 방을 만든다: %r" % (rooms,)
    assert cfg["rooms"]["state"] == "empty", cfg["rooms"]
    return 1


def t_teams_example_is_empty_not_fake(mod, tmp):
    """부서 예시도 같다. 남이 복사했을 때 **우리 편성이 그 사람 화면에 뜨면 안 된다.**"""
    root = os.path.join(tmp, "d")
    copy_examples(root)
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert team.get("_teams") == [], "예시가 가짜 부서를 만든다: %r" % (team.get("_teams"),)
    assert cfg["teams"]["state"] == "empty", cfg["teams"]
    return 1


def t_examples_carry_no_real_names(mod, tmp):
    """예시에 **우리 팀원·우리 저장소 이름**이 없다 — **원문 전체**를 훑는다.

    ⚠ 처음엔 **값만**(주석 키 `_…` 는 빼고) 훑었다. 그런데 `rooms`·`teams` 를 비운 뒤
    **문제가 있던 바로 그 두 파일이 값 0개**가 됐다 — 검사는 초록인데 **훑을 게 없어서**
    초록이었다. 「대상 수를 찍고 0이면 실패」 규칙을 **합계에만 걸고 파일별로 안 걸어서**
    생긴 구멍이고, QA 가 자기 검사에서 같은 형태를 잡아 알려 준 덕에 보였다.

    그래서 **원문 문자열 전체**를 본다. 주석도 대상이다 — 공개 저장소에서 주석에 든
    팀원 이름도 똑같이 나간다. 원문은 절대 비지 않으므로 이 검사는 헛돌 수 없다.
    """
    hits, files, scanned = [], 0, 0
    for name in sorted(os.listdir(CFG)):
        if not name.endswith(".example.json"):
            continue
        files += 1
        with io.open(os.path.join(CFG, name), encoding="utf-8") as f:
            raw = f.read()
        assert raw.strip(), "%s 가 비어 있다 — 훑을 게 없으면 초록은 무정보다" % name
        scanned += len(raw)
        low = raw.lower()
        for bad in OURS:
            if bad in low:
                hits.append("%s ⊃ %r" % (name, bad))
    assert files > 0, "예시 파일을 하나도 못 찾았다 — 검사가 아무것도 안 보고 있다"
    assert scanned > 500, "훑은 양이 너무 적다(%d자) — 파일을 제대로 읽었는지 의심하라" % scanned
    assert not hits, "예시에 우리 것이 들어 있다:\n    " + "\n    ".join(hits)
    return files


def t_signals_example_matches_defaults(mod, tmp):
    """[회귀] 검출 어휘 예시는 **기본값과 같아야 한다.**

    이건 자리표시자가 아니라 진짜 값이라 복사해도 정상 동작해야 한다 —
    예시와 기본값이 어긋나면 「복사했더니 동작이 달라진다」가 된다.
    """
    root = os.path.join(tmp, "e")
    copy_examples(root, only={"signals.example.json", "privacy.example.json"})
    m = load(mod, root)
    sig = m.load_signals()
    for k, v in m.DEFAULT_SIGNALS.items():
        assert sig[k] == v, "예시가 기본값과 다르다: %s %r != %r" % (k, sig[k], v)
    return len(m.DEFAULT_SIGNALS)


def t_copy_and_run_is_honest(mod, tmp):
    """**전부 복사하고 실제로 한 바퀴 돌린다.** 화면이 「미설정」을 말할 재료가 있는가."""
    root = os.path.join(tmp, "f")
    copy_examples(root)
    # 마스킹·소스는 예시 그대로면 기동을 거부하므로(위 두 검사) 최소값을 채워 넘긴다 —
    # 여기서 재는 것은 **그 다음에 화면이 무엇을 말할 수 있는가**다
    with io.open(os.path.join(root, "config", "privacy.json"), "w", encoding="utf-8") as f:
        json.dump({"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]}, f)
    os.remove(os.path.join(root, "config", "sources.local.json"))
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    scan = m.scan_sources([{"label": "", "path": os.path.join(root, "none"),
                            "configured": False}])
    st = m.build_state(rooms, team, {}, m.load_privacy(), scan=scan, cfg=cfg)
    assert st["config"]["rooms"]["state"] == "empty", st["config"]
    assert st["config"]["teams"]["state"] == "empty", st["config"]
    assert st["rooms"] == [], "가짜 방이 화면 목록에 올랐다: %r" % (st["rooms"],)
    assert st["rooms_unmatched"] == [], "방이 0개인데 미적중 경고가 뜬다"
    return 3


def t_office_example_matches_defaults(mod, tmp):
    """[회귀] 임계·축 예시는 **기본값과 같아야** 한다 — 복사만 해도 동작이 안 바뀐다.

    예시가 기본값과 어긋나면 「복사했더니 판정이 달라졌다」가 되고, 그건
    설정을 만진 적 없는 사람에게 가장 나쁜 형태다.
    """
    root = os.path.join(tmp, "h")
    copy_examples(root, only={"office.example.json", "privacy.example.json"})
    m = load(mod, root)
    o = m.load_office()
    for k, v in m.DEFAULT_OFFICE.items():
        assert o[k] == v, "예시가 기본값과 다르다: %s %r != %r" % (k, o[k], v)
    return len(m.DEFAULT_OFFICE)


def t_empty_config_prints_guidance(mod, tmp):
    """비어 있으면 **콘솔이 안내를 띄운다** — 화면과 별개 채널이다.

    예시가 가짜를 안 만들기로 했으니 복사 직후엔 방·부서가 비어 있다.
    그때 아무 말이 없으면 「설정 미비」와 「조용한 하루」가 안 갈린다.
    """
    root = os.path.join(tmp, "g")
    copy_examples(root)
    m = load(mod, root)
    hint = m.config_hint({"rooms": {"state": "empty"}, "teams": {"state": "unset"}})
    assert "rooms.example" in hint and "teams.example" in hint, hint
    assert "미배정" in hint, "부서가 비면 어디로 가는지 안 말한다: %r" % (hint,)
    # 정상 설정에서는 조용하다 — 안 그러면 안내가 배경 소음이 된다
    assert m.config_hint({"rooms": {"state": "ok"}, "teams": {"state": "ok"}}) == ""
    return 2


TESTS = [
    ("privacy 예시는 기동을 거부한다", "회귀", t_privacy_example_refuses_to_run),
    ("sources 예시는 기동을 거부한다", "회귀", t_sources_example_refuses_to_run),
    ("rooms 예시가 가짜 방을 안 만든다", "신규", t_rooms_example_is_empty_not_fake),
    ("teams 예시가 가짜 부서를 안 만든다", "신규", t_teams_example_is_empty_not_fake),
    ("예시에 우리 이름이 없다", "신규", t_examples_carry_no_real_names),
    ("signals 예시 == 기본값", "회귀", t_signals_example_matches_defaults),
    ("복사해 돌리면 「미설정」이라 말할 수 있다", "신규", t_copy_and_run_is_honest),
    ("office 예시 == 기본값", "회귀", t_office_example_matches_defaults),
    ("비어 있으면 콘솔이 안내한다", "신규", t_empty_config_prints_guidance),
]


def main():
    mod = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-examples-")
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
            print("         └ %s" % note.replace("\n", " ")[:200])
    fail = sum(1 for s, _, _, _ in rows if s == "FAIL")
    new_fail = sum(1 for s, k, _, _ in rows if s == "FAIL" and k == "신규")
    print("\n통과 %d / 실패 %d  (신규 실패 %d, 회귀 실패 %d)"
          % (len(rows) - fail, fail, new_fail, fail - new_fail))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
