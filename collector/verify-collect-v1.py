# -*- coding: utf-8 -*-
"""수집·판정 규칙 단위 검사 — 명단·guest 라벨·방 매칭·이벤트 보존.

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
모듈 경로를 인자로 받는 것도 그 때문이다 — 옛 사본과 수정본에 같은 검사를 돌린다.

    python3 verify-collect-v1.py [모듈경로]

`[신규]`(빨강 근거가 있는 것)와 `[회귀]`(전후 초록)를 갈라서 센다 —
「전에도 후에도 0건이면 그 0은 통과가 아니라 무정보다」(QA 정식화).

다루는 규격·결함:
  A. 퇴근 보드 — design `room-structure-v2 §2` (모집단은 「팀」, guest 는 안 세운다.
     은퇴 창 24시간은 그대로 — 12시간 규격은 틀린 전제 위에서 나와 철회됐다)
  B. guest 4자리 충돌 — QA F7
  C. 방 매칭이 배열 순서로 판정 — QA F7 (오탐 실측 2건)
  D. events trim 이 하루치가 아님 — QA F7 (실측 3건/분 → 약 22시간)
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
    m._PREV_MEMBERS, m._ROOM_STATE, m._ROOM_LEAD, m._MEET_STATE = {}, {}, {}, {}
    m._ROOM_MISS = {}
    m._OFFICE = None
    m.ROOM_HITS = os.path.join(root, "out", "room-hits.json")
    m._ROOM_HITS = m._load_room_hits() if hasattr(m, "_load_room_hits") else {}
    return m


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))


def fixture(root, rooms=None):
    cfg = os.path.join(root, "config")
    write(os.path.join(cfg, "rooms.local.json"), {"rooms": rooms or []})
    write(os.path.join(cfg, "team.json"), {"known": [], "pins": {}})
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    return root


def line(ts="2026-09-09T10:00:00.000Z", path="/tmp/probe/x.py"):
    return json.dumps({"timestamp": ts, "cwd": "/tmp/probe", "type": "assistant",
                       "message": {"content": [{"type": "tool_use", "name": "Read",
                                                "input": {"file_path": path}}]}},
                      ensure_ascii=False)


def session(root, sid8, age_sec=0.0, path="/tmp/probe/x.py"):
    """세션 파일 하나. **나이를 직접 지정한다** — 창 경계가 검사 대상이라서.

    `path` 는 그 세션이 만진 경로다. 방 판정을 재는 검사는 이걸 줘야 한다 —
    기본값은 어느 방 조각에도 안 맞는 경로라 **아무 방도 안 맞는 상태**가 된다.
    """
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    # 대화 시각과 mtime 을 **같은 나이**로 맞춘다 — 수집기는 나이를 대화 줄 시각으로 잰다
    # (10-14 전엔 mtime 으로 쟀고, 이 픽스처는 고정 시각 09-09 를 써도 통과했다)
    with io.open(p, "w", encoding="utf-8") as f:
        f.write(line(ts=iso_ago(age_sec), path=path) + "\n")
    t = time.time() - age_sec
    os.utime(p, (t, t))
    return p


def state_of(m, root, names=None, rooms=None):
    """수집기 원본으로 명단을 만든다 — 재구현하지 않는다.

    `_path` 는 **반드시 임시 디렉터리 안**을 가리켜야 한다. 빈 문자열을 주면
    `assign_slots` 가 슬롯을 `"" + ".tmp"` 로 써서 **저장소 루트에 `.tmp` 를 흘린다**
    (실제로 한 번 흘렸다). 검사는 운영 트리를 안 건드린다.
    """
    sources = [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    scan = m.scan_sources(sources)
    return m.build_state(rooms or [],
                         {"known": [], "pins": {},
                          "_path": os.path.join(root, "config", "team.json"),
                          "_teams": [], "_unassigned": "미배정"},
                         names or {}, (["/home/testuser"], ["testuser"]), scan=scan, cfg={})


def iso_ago(sec):
    """지금에서 sec 초 전의 ISO 시각 — 문턱 경계를 재려면 시각을 직접 만들어야 한다."""
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) - timedelta(seconds=sec)).isoformat()


def names_of(st):
    return sorted(m["name"] for m in st["members"])


# ── A. 퇴근 보드 — design room-structure-v2 §2 ──────────────────

def t_roster_window_unchanged(mod, tmp):
    """[회귀] **은퇴 창 24시간은 그대로다.**

    design 이 12시간을 냈다가 [정정]으로 철회했다 — 「창이 없다」는 틀린 전제였고
    창은 이미 있고 정상 작동 중이었다. **창 값은 건드리지 않는다.**
    임계를 화면 밀도로 조정하지 않는다는 조항(design §4-2)이 여기 걸린다.
    """
    root = fixture(os.path.join(tmp, "a"))
    session(root, "aaaa0001", age_sec=23 * 3600)
    session(root, "bbbb0002", age_sec=25 * 3600)
    m = load(mod, root)
    st = state_of(m, root, names={"aaaa0001": "안쪽", "bbbb0002": "바깥"})
    assert names_of(st) == ["안쪽"], "24시간 창이 흔들렸다: %r" % (names_of(st),)
    assert st["members"][0]["status"] == "offline", st["members"][0]["status"]
    return 2


def t_roster_drops_offline_guest(mod, tmp):
    """**퇴근한 guest 는 안 세운다** — 퇴근 보드의 모집단은 「팀」이다.

    임계를 만지는 게 아니라 **이 보드가 누구의 보드인지**를 정하는 것이다(design).
    `guest-XXXX` 가 보드를 채우면 보드가 나르는 정보가 「누가 나갔나」에서
    「모르는 세션이 여럿 있다」로 바뀐다(불변식 25).
    """
    root = fixture(os.path.join(tmp, "b"))
    session(root, "cccc0001", age_sec=3 * 3600)      # 이름 없음 + offline
    session(root, "dddd0002", age_sec=3 * 3600)      # 이름 있음 + offline
    m = load(mod, root)
    st = state_of(m, root, names={"dddd0002": "팀원"})
    assert names_of(st) == ["팀원"], "퇴근한 guest 가 보드에 섰다: %r" % (names_of(st),)
    return 2


def t_roster_keeps_active_guest(mod, tmp):
    """**활동 중인 guest 는 사무실에 그대로 선다** — 그 활동은 실재한다(불변식 24)."""
    root = fixture(os.path.join(tmp, "c"))
    session(root, "eeee0001", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root)
    assert len(st["members"]) == 1 and st["members"][0]["guest"], st["members"]
    assert st["members"][0]["status"] == "working", st["members"][0]["status"]
    return 1


def t_counts_match_roster(mod, tmp):
    """[회귀] 집계는 **화면에 실제로 선 사람**을 센다 — 뺀 사람이 숫자로 남으면 거짓이다."""
    root = fixture(os.path.join(tmp, "d"))
    session(root, "ffff0001", age_sec=10)
    session(root, "ffff0002", age_sec=3 * 3600)      # 퇴근 guest — 빠진다
    m = load(mod, root)
    st = state_of(m, root)
    assert sum(st["counts"].values()) == len(st["members"]), (st["counts"], names_of(st))
    return 2


# ── B. guest 4자리 충돌 — QA F7 ────────────────────────────────

def t_guest_collision_keeps_both(mod, tmp):
    """앞 4자가 겹쳐도 **아무도 사라지지 않는다.**

    종전엔 뒤에 온 세션이 명단에서 조용히 사라지고, 이름을 물려받아 남의 방·상태
    기준선까지 이어받았다. 「고장났는데 화면은 정상으로 보이는」 형태다.
    """
    root = fixture(os.path.join(tmp, "e"))
    session(root, "12345678", age_sec=10)
    session(root, "1234abcd", age_sec=20)            # 앞 4자 동일: 1234
    m = load(mod, root)
    st = state_of(m, root)
    got = names_of(st)
    assert len(got) == 2, "충돌로 한 세션이 사라졌다: %r" % (got,)
    assert len(set(got)) == 2, "두 세션이 같은 이름을 받았다: %r" % (got,)
    return len(got)


def t_guest_label_stable_when_unique(mod, tmp):
    """[회귀] 안 겹치면 라벨은 종전 그대로 `guest-앞4자` 다 — 필요 없이 id 를 더 안 쓴다."""
    root = fixture(os.path.join(tmp, "f"))
    session(root, "9abc0001", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root)
    assert names_of(st) == ["guest-9abc"], names_of(st)
    return 1


def t_named_restart_still_deduped(mod, tmp):
    """[회귀] 같은 **이름**의 재시작 세션이 여럿이면 가장 최근 것 하나가 그 팀원의 현재다."""
    root = fixture(os.path.join(tmp, "g"))
    session(root, "aa110001", age_sec=10)
    session(root, "aa220002", age_sec=60)
    m = load(mod, root)
    st = state_of(m, root, names={"aa110001": "같은이름", "aa220002": "같은이름"})
    assert names_of(st) == ["같은이름"], names_of(st)
    return 2


# ── C. 방 매칭 — QA F7 (오탐 실측 2건) ─────────────────────────

ROOMS = [
    {"name": "Test Hub", "match": ["test-hub"]},
    {"name": "AI Team Office", "match": ["dev/ai-team-office"]},
    {"name": "Team HQ", "match": ["work/hq"]},
]


def t_room_segment_boundary_filename(mod, tmp):
    """조각이 **파일명 안에** 들어 있을 뿐인데 방으로 치던 것 (실측 오탐 ①)."""
    m = load(mod, fixture(os.path.join(tmp, "h")))
    got = m.room_of("/mnt/c/dev/ai-team-office/docs/test-hub-handoff.md", ROOMS)
    assert got == "AI Team Office", "오탐: %r" % (got,)
    return 1


def t_room_segment_boundary_dirname(mod, tmp):
    """조각이 **다른 폴더명의 앞부분**일 뿐인데 방으로 치던 것 (실측 오탐 ②)."""
    m = load(mod, fixture(os.path.join(tmp, "i")))
    got = m.room_of("/mnt/c/Users/x/work/hq-archive/old.md", ROOMS)
    assert got is None, "오탐: %r" % (got,)
    return 1


def t_room_longest_wins(mod, tmp):
    """더 **구체적인**(긴) 조각이 이긴다 — 배열 순서가 아니다."""
    rooms = [{"name": "넓은방", "match": ["dev"]},
             {"name": "좁은방", "match": ["dev/ai-team-office"]}]
    m = load(mod, fixture(os.path.join(tmp, "j")))
    got = m.room_of("/mnt/c/dev/ai-team-office/collector/collector.py", rooms)
    assert got == "좁은방", "배열 순서로 판정했다: %r" % (got,)
    return 1


def t_rooms_unmatched_reported(mod, tmp):
    """**한 번도 안 맞은 방 조각**을 화면에 알린다.

    지금은 둘이 똑같이 「빈 방」으로 보인다:
      · 조각은 맞는데 아무도 그 방에 없다 → **사실**
      · 조각이 아무 경로에도 안 맞는다   → **설정 오류**
    소스 루트에 한 것(`ok && files=0` vs `missing`)과 같은 축이다 (QA 제안).
    **조각을 같이 싣는다** — 이름만 있으면 `test-suite` 대 `testsuite` 같은
    한 글자 차이를 사람이 설정 파일을 열어 눈으로 찾아야 한다.
    """
    root = fixture(os.path.join(tmp, "r"))
    session(root, "abc10001", age_sec=10, path="/mnt/c/dev/ai-team-office/collector/x.py")
    m = load(mod, root)
    rooms = [{"name": "맞는방", "match": ["dev/ai-team-office"]},
             {"name": "죽은방", "match": ["dev/오타난조각"]}]
    st = state_of(m, root, rooms=rooms)
    un = {r["name"]: r["match"] for r in st["rooms_unmatched"]}
    assert "죽은방" in un, "안 맞은 방을 안 알린다: %r" % (st["rooms_unmatched"],)
    assert "맞는방" not in un, "맞은 방까지 알린다: %r" % (un,)
    assert un["죽은방"] == ["dev/오타난조각"], "조각을 같이 안 싣는다: %r" % (un,)
    return len(rooms)


def t_miss_accumulates_across_cycles(mod, tmp):
    """미적중은 **누적**돼야 쓸 수 있다 — 한 주기짜리는 첫날부터 거짓 경보다.

    실측에서 바로 드러났다: 첫 판에 `WebApp` 이 「안 맞음」으로 떴는데 조각이 틀린 게
    아니라 **오늘 아무도 WebApp 을 안 만진 것**이었다. 화면이 임계를 정하려면
    「마지막으로 맞은 뒤 경로를 몇 개나 봤나」가 있어야 한다.
    """
    root = fixture(os.path.join(tmp, "u"))
    session(root, "abc40001", age_sec=10, path="/mnt/c/dev/ai-team-office/x.py")
    m = load(mod, root)
    rooms = [{"name": "맞는방", "match": ["dev/ai-team-office"]},
             {"name": "죽은방", "match": ["없는조각"]}]
    first = state_of(m, root, rooms=rooms)["rooms_unmatched"][0]["paths_since_hit"]
    second = state_of(m, root, rooms=rooms)["rooms_unmatched"][0]["paths_since_hit"]
    assert second > first > 0, "누적이 안 는다: %r → %r" % (first, second)
    # 맞은 방은 목록에 없고, 누적도 0 으로 돌아간다
    assert m._ROOM_MISS["맞는방"] == 0, m._ROOM_MISS
    return 2


def t_paths_seen_is_the_denominator(mod, tmp):
    """**모수를 같이 싣는다.** `paths_seen` 이 0이면 「안 맞음」은 아무 정보가 아니다.

    이게 없으면 새벽에 전 방이 「안 맞음」으로 뜨고 그게 설정 오류로 읽힌다 —
    **「0은 통과가 아니라 무정보다」가 한 층 위에서 되살아난다** (QA 지적).
    """
    root = fixture(os.path.join(tmp, "s"))
    session(root, "abc20001", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root, rooms=[{"name": "죽은방", "match": ["없는조각"]}])
    assert st["paths_seen"] > 0, "경로를 봤는데 모수가 0이다"

    # 경로를 하나도 안 본 주기 — cwd 도 없고 도구 인자에 경로도 없다
    root2 = fixture(os.path.join(tmp, "t"))
    d = os.path.join(root2, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "abc30001-0000-0000-0000-000000000000.jsonl")
    write(p, json.dumps({"timestamp": "2026-09-09T10:00:00.000Z", "type": "assistant",
                         "message": {"content": [{"type": "tool_use", "name": "TodoWrite",
                                                  "input": {"todos": "x"}}]}},
                        ensure_ascii=False) + "\n")
    m2 = load(mod, root2)
    st2 = state_of(m2, root2, rooms=[{"name": "죽은방", "match": ["없는조각"]}])
    assert st2["paths_seen"] == 0, "경로를 안 봤는데 모수가 %r" % (st2["paths_seen"],)
    assert st2["rooms_unmatched"], "목록 자체는 그대로 낸다 — 판단은 모수를 보고 화면이 한다"
    return 2


def t_last_hit_at_survives_restart(mod, tmp):
    """**적중 시각을 파일에 남긴다 — 재기동을 견뎌야 신호가 뜬다.**

    누적 경로 수만으로는 임계를 못 잡는다(QA 실측: 재기동 1분 만에 6376,
    하루면 850만). 게다가 같은 값이 다른 시간을 뜻한다 — 조용한 밤에는 천천히,
    바쁜 낮에는 빨리 쌓여서 **밤에는 영영 안 뜨고 낮에는 금방 뜬다.**
    그리고 메모리에만 두면 **재기동마다 0으로 돌아가 영영 임계에 안 닿는다.**
    """
    root = fixture(os.path.join(tmp, "v"))
    session(root, "abc50001", age_sec=10, path="/mnt/c/dev/ai-team-office/x.py")
    rooms = [{"name": "맞는방", "match": ["dev/ai-team-office"]},
             {"name": "죽은방", "match": ["없는조각"]}]
    m1 = load(mod, root)
    state_of(m1, root, rooms=rooms)                 # 1회차 — 맞는방 적중
    hit1 = m1._ROOM_HITS["맞는방"]["last_hit_at"]
    assert hit1, "적중 시각을 안 남긴다: %r" % (m1._ROOM_HITS,)

    m2 = load(mod, root)                            # 재기동 — 같은 out/ 을 본다
    # ⚠ **주기를 돌리기 전에** 본다. 돌리면 맞는방이 또 적중해 시각이 갱신되는데
    # 그건 정상이다 — 처음엔 그걸 「날아갔다」로 잡았다(검사 쪽 결함이었다)
    assert m2._ROOM_HITS.get("맞는방", {}).get("last_hit_at") == hit1, \
        "재기동에서 적중 시각이 날아갔다: %r" % (m2._ROOM_HITS,)
    st = state_of(m2, root, rooms=rooms)
    dead = [r for r in st["rooms_unmatched"] if r["name"] == "죽은방"][0]
    assert dead["last_hit_at"] is None, "한 번도 안 맞았는데 시각이 있다: %r" % (dead,)
    assert dead["first_seen_at"], "처음 설정한 방과 죽은 방을 못 가른다: %r" % (dead,)
    assert "paths_since_hit" in dead, "세기 축이 사라졌다 — 시각과 축이 다르다"
    return 2


def t_file_keys_match_exposed_keys(mod, tmp):
    """파일 키와 노출 키의 **이름이 같다.**

    실害는 없지만 사람이 `out/` 파일을 직접 열 때 걸린다 — QA 가 실제로 걸렸고,
    devops 런북의 장애 확인 절차가 그 파일을 직접 보게 돼 있다.
    """
    root = fixture(os.path.join(tmp, "z"))
    session(root, "abc70001", age_sec=10, path="/mnt/c/dev/ai-team-office/x.py")
    m = load(mod, root)
    state_of(m, root, rooms=[{"name": "맞는방", "match": ["dev/ai-team-office"]}])
    with io.open(m.ROOM_HITS, encoding="utf-8") as f:
        saved = json.load(f)["맞는방"]
    assert set(saved) == {"first_seen_at", "last_hit_at"}, "파일 키가 다르다: %r" % (saved,)
    return 1


def t_old_key_file_still_readable(mod, tmp):
    """이름을 바꾸면서 **옛 기록을 잃지 않는다.**

    못 읽으면 `first_seen` 이 지금으로 리셋되고, 그러면 24시간 문턱이 처음부터라
    **경고가 한 번 더 미뤄진다** — 이름 바꾸기가 신호를 죽이는 경로가 된다.
    """
    root = fixture(os.path.join(tmp, "za"))
    m0 = load(mod, root)
    write(m0.ROOM_HITS, {"옛방": {"first_seen": "2026-09-01T00:00:00+00:00",
                                 "last_hit": "2026-09-02T00:00:00+00:00"}})
    m = load(mod, root)
    rec = m._ROOM_HITS.get("옛방") or {}
    assert rec.get("last_hit_at") == "2026-09-02T00:00:00+00:00", "옛 기록을 잃었다: %r" % (rec,)
    assert rec.get("first_seen_at") == "2026-09-01T00:00:00+00:00", rec
    return 1


def t_corrupt_history_is_reported(mod, tmp):
    """**손상은 조용히 흡수되지 않는다.**

    손상되면 `first_seen` 이 지금으로 리셋되고 문턱이 처음부터다 —
    손상이 반복되면 **경고가 영구히 안 뜬다.** 못 읽음이 없음으로 위장하는 데서
    그치지 않고 **못 읽음이 침묵을 연장한다**(QA). 그래서 로그와 화면 둘 다에 낸다.
    """
    import contextlib
    root = fixture(os.path.join(tmp, "zb"))
    session(root, "abc80001", age_sec=10)
    m0 = load(mod, root)
    write(m0.ROOM_HITS, '{"깨진 파일": ')
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m = load(mod, root)
    st = state_of(m, root, rooms=[{"name": "방", "match": ["없는조각"]}])
    hist = st["rooms_history"]
    assert hist["state"] == "lost", "손상을 안 말한다: %r" % (hist,)
    assert hist["since"], hist
    assert "room-hits" in buf.getvalue(), "로그에도 안 찍는다: %r" % (buf.getvalue(),)
    return 1


def t_first_run_is_not_loss(mod, tmp):
    """[회귀] 파일이 **없는 것**은 손상이 아니다 — 첫 기동은 정상이다."""
    root = fixture(os.path.join(tmp, "zc"))
    session(root, "abc90001", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root, rooms=[{"name": "방", "match": ["없는조각"]}])
    assert st["rooms_history"]["state"] != "lost", st["rooms_history"]
    return 1


def t_warn_threshold_configurable(mod, tmp):
    """로그 문턱이 **설정**이고 기본값은 72시간이다.

    24시간은 **주말이 깨뜨린다** — 금요일 저녁~월요일 아침이 약 60시간이라
    월요일마다 전 방이 경고를 뿜고, 두세 번 반복되면 아무도 그 로그를 안 본다(QA).
    """
    import contextlib
    root = os.path.join(tmp, "zd")
    write(os.path.join(root, "config", "rooms.local.json"),
          {"stale_warn_hours": 1, "rooms": [{"name": "죽은방", "match": ["없는조각"]}]})
    write(os.path.join(root, "config", "team.json"), {"known": [], "pins": {}})
    write(os.path.join(root, "config", "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert cfg["rooms"]["stale_warn_hours"] == 1, cfg["rooms"]
    assert m.DEFAULT_STALE_WARN_HOURS == 72, m.DEFAULT_STALE_WARN_HOURS
    # 2시간 전 첫 관측 — 기본값(72h)이면 조용하고 설정값(1h)이면 찍힌다
    m._ROOM_HITS["죽은방"] = {"first_seen_at": iso_ago(2 * 3600), "last_hit_at": None}
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m.warn_stale_rooms(rooms, set(), 72)
    assert buf.getvalue() == "", "기본값이면 조용해야 한다: %r" % (buf.getvalue(),)
    buf2 = io.StringIO()
    with contextlib.redirect_stdout(buf2):
        m.warn_stale_rooms(rooms, set(), 1)
    assert "죽은방" in buf2.getvalue(), "설정 문턱이 안 먹는다: %r" % (buf2.getvalue(),)
    assert "기본값" in buf2.getvalue() or "임의" in buf2.getvalue(), \
        "이 값이 조정 가능하다는 걸 로그가 안 말한다: %r" % (buf2.getvalue(),)
    return 2


def t_stale_room_warns_to_log(mod, tmp):
    """오래 안 맞은 방은 **로그로도** 남는다.

    화면은 보는 사람에게만 닿고 로그는 나중에 찾는 사람에게 닿는다(QA 제안).
    신호를 화면에만 두면 **화면을 안 보는 사람에게는 아무것도 안 바뀐다.**
    """
    import contextlib
    root = fixture(os.path.join(tmp, "x"))
    m = load(mod, root)
    rooms = [{"name": "죽은방", "match": ["없는조각"]}]
    old = "2026-09-01T00:00:00+00:00"
    m._ROOM_HITS["죽은방"] = {"first_seen_at": old, "last_hit_at": None}
    m._ROOM_MISS["죽은방"] = 12345
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m.warn_stale_rooms(rooms, set())
    out = buf.getvalue()
    assert "죽은방" in out and "없는조각" in out, "경고에 방·조각이 없다: %r" % (out,)

    # 같은 방을 매 주기 찍지 않는다 — 5초 주기라 그러면 로그가 못 쓰게 된다
    buf2 = io.StringIO()
    with contextlib.redirect_stdout(buf2):
        m.warn_stale_rooms(rooms, set())
    assert buf2.getvalue() == "", "같은 방을 연달아 찍는다: %r" % (buf2.getvalue(),)

    # 맞으면 조용해진다
    buf3 = io.StringIO()
    with contextlib.redirect_stdout(buf3):
        m.warn_stale_rooms(rooms, {"죽은방"})
    assert buf3.getvalue() == "", buf3.getvalue()
    return 3


def t_fresh_room_does_not_warn(mod, tmp):
    """방금 설정한 방은 안 찍는다 — `last_hit=None` 이 곧 「죽었다」가 아니다."""
    import contextlib
    root = fixture(os.path.join(tmp, "y"))
    m = load(mod, root)
    rooms = [{"name": "새방", "match": ["새조각"]}]
    m.note_room_hits(rooms, set(), 10)          # 지금 처음 본 방
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        m.warn_stale_rooms(rooms, set())
    assert buf.getvalue() == "", "설정한 지 얼마 안 된 방을 경고했다: %r" % (buf.getvalue(),)
    return 1


def t_hit_clears_the_signal(mod, tmp):
    """맞으면 목록에서 빠지고 시각이 갱신된다."""
    root = fixture(os.path.join(tmp, "w"))
    session(root, "abc60001", age_sec=10, path="/mnt/c/dev/ai-team-office/x.py")
    m = load(mod, root)
    rooms = [{"name": "맞는방", "match": ["dev/ai-team-office"]}]
    st = state_of(m, root, rooms=rooms)
    assert st["rooms_unmatched"] == [], "맞았는데 목록에 남는다: %r" % (st["rooms_unmatched"],)
    assert m._ROOM_HITS["맞는방"]["last_hit_at"], m._ROOM_HITS
    return 1


def t_room_normal_match_kept(mod, tmp):
    """[회귀] 평범한 매칭은 그대로 — 역슬래시 경로도 포함."""
    m = load(mod, fixture(os.path.join(tmp, "k")))
    assert m.room_of("/mnt/c/dev/ai-team-office/x.py", ROOMS) == "AI Team Office"
    assert m.room_of("C:\\Users\\x\\work\\hq\\project\\a.md", ROOMS) == "Team HQ"
    assert m.room_of("/mnt/c/Users/x/test-hub/docs/a.md", ROOMS) == "Test Hub"
    assert m.room_of("", ROOMS) is None
    return 4


# ── D. events 보존 기간 — QA F7 ────────────────────────────────

def seed_events(m, rows):
    os.makedirs(os.path.dirname(m.EVENTS), exist_ok=True)
    with io.open(m.EVENTS, "w", encoding="utf-8") as f:
        for ts in rows:
            f.write(json.dumps({"ts": ts, "kind": "act", "who": "x"}, ensure_ascii=False) + "\n")


def iso(m, ago_sec):
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) - timedelta(seconds=ago_sec)).isoformat()


def t_events_keep_full_day(mod, tmp):
    """**하루치를 남긴다.** 개수 상한 4000 은 실측 3건/분에서 약 22시간이라 하루가 안 됐다."""
    m = load(mod, fixture(os.path.join(tmp, "l")))
    rows = [iso(m, 20 * 3600 - i) for i in range(5000)]     # 전부 20시간 안쪽
    seed_events(m, rows)
    m._LAST_TRIM = 0
    m.trim_events()
    with io.open(m.EVENTS, encoding="utf-8") as f:
        kept = f.readlines()
    assert len(kept) == 5000, "하루 안쪽인데 잘렸다: %d 남음" % len(kept)
    return len(rows)


def t_events_drop_older_than_day(mod, tmp):
    """하루 넘은 것은 지운다 — 보존은 **개수가 아니라 시간**으로 말한다."""
    m = load(mod, fixture(os.path.join(tmp, "m")))
    seed_events(m, [iso(m, 30 * 3600), iso(m, 25 * 3600), iso(m, 23 * 3600), iso(m, 60)])
    m._LAST_TRIM = 0
    m.trim_events()
    with io.open(m.EVENTS, encoding="utf-8") as f:
        kept = [json.loads(x) for x in f]
    assert len(kept) == 2, "오래된 것이 남거나 최근 것이 잘렸다: %d" % len(kept)
    return 4


def t_events_hard_cap(mod, tmp):
    """폭주해도 파일이 무한히 크지 않게 **개수 안전판**은 남긴다."""
    m = load(mod, fixture(os.path.join(tmp, "n")))
    m.EVENTS_MAX = 100
    seed_events(m, [iso(m, 60) for _ in range(500)])
    m._LAST_TRIM = 0
    m.trim_events()
    with io.open(m.EVENTS, encoding="utf-8") as f:
        assert len(f.readlines()) == 100, "안전판이 안 걸렸다"
    return 500




# ── E. 전달 방문의 신선도 (사용자 신고 21) ─────────────────────

def sender(root, sid8, to, ts, age_sec=5.0):
    """`to` 에게 한 통 보낸 세션. `ts` 는 **메시지 시각**(파일 mtime 과 다르다)."""
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    e = {"timestamp": ts, "cwd": "/tmp/probe", "type": "assistant",
         "message": {"content": [{"type": "tool_use", "name": "SendMessage",
                                  "input": {"to": to, "summary": "[보고] x"}}]}}
    write(p, json.dumps(e, ensure_ascii=False) + "\n")
    t = time.time() - age_sec
    os.utime(p, (t, t))
    return p


def visit_state(mod, root, ts):
    m = load(mod, root)
    sender(root, "aa010001", "을", ts)
    session(root, "bb020002", age_sec=5)          # 받는 쪽도 살아 있어야 한다
    return m, state_of(m, root, names={"aa010001": "갑", "bb020002": "을"})


def t_stale_delivery_is_not_a_visit(mod, tmp):
    """**지나간 전달은 방문이 아니다.**

    종전엔 시각을 안 봐서, 그 사람의 마지막 메시지가 마지막인 한 계속 실렸다.
    한 번의 전달이 몇 분씩 서 있었고 그 위에 방문 모션이 올라오자
    사용자 눈에 「두세 번 왔다갔다」로 보였다(신고 21, dev 실측 100초에 세 번).
    """
    root = fixture(os.path.join(tmp, "va"))
    m, st = visit_state(mod, root, iso_ago(300))   # 5분 전 전달
    assert st["visits"] == [], "지나간 전달이 아직 방문으로 서 있다: %r" % (st["visits"],)
    return 1


def t_fresh_delivery_is_a_visit(mod, tmp):
    """신선한 전달은 방문이고 **나이를 같이 싣는다** — 화면이 더 좁게 잘라도 되게."""
    root = fixture(os.path.join(tmp, "vb"))
    m, st = visit_state(mod, root, iso_ago(3))
    assert len(st["visits"]) == 1, "신선한 전달이 방문으로 안 나온다: %r" % (st["visits"],)
    v = st["visits"][0]
    assert (v["from"], v["to"]) == ("갑", "을"), v
    assert 0 <= v["age_sec"] <= 30, v
    return 1


def t_undatable_delivery_is_not_drawn(mod, tmp):
    """**시각을 못 읽으면 안 그린다.** 날짜 없는 사건을 그리면 영영 서 있는다."""
    root = fixture(os.path.join(tmp, "vc"))
    m, st = visit_state(mod, root, "언제인지-모름")
    assert st["visits"] == [], "시각을 못 읽는 전달을 그렸다: %r" % (st["visits"],)
    return 1


def t_visit_window_configurable(mod, tmp):
    """[회귀] 신선도 창은 설정이다 — 화면 쪽 쿨다운과 **다른 것을 막는다**."""
    root = fixture(os.path.join(tmp, "vd"))
    write(os.path.join(root, "config", "office.local.json"), {"visit_fresh_sec": 600})
    m, st = visit_state(mod, root, iso_ago(300))   # 5분 전 — 창을 늘리면 산다
    assert len(st["visits"]) == 1, "창을 늘렸는데 안 나온다: %r" % (st["visits"],)
    return 1

# ── F. 재기동 갭 — 「그 사이」와 「지금」을 가른다 ────────────────

def t_prev_snapshot_carries_time(mod, tmp):
    """`prev.json` 이 **언제의 상태인지**를 담는다.

    종전엔 이름→상태만 담아서, 재기동 뒤 첫 틱이 **그 사이에 일어난 변화**를
    **지금 일어난 것처럼** 찍었다. 실측: 15시간 갭 뒤 한 초에 「퇴장」 6건.
    사람이 보면 **「새벽에 6명이 동시에 퇴근」**으로 읽힌다 — 타임라인은 기록이라
    시각이 틀리면 거짓이 남는다.
    """
    root = fixture(os.path.join(tmp, "ga"))
    session(root, "aaaa1111", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root, names={"aaaa1111": "갑"})
    m._BASELINE_DONE = True
    m.diff_events(st["members"])
    saved = json.loads(io.open(m.PREV_SNAP, encoding="utf-8").read())
    assert isinstance(saved, dict) and saved.get("_saved_at"), \
        "스냅샷에 저장 시각이 없다: %r" % (list(saved)[:4],)
    assert "members" in saved and "갑" in saved["members"], saved
    return 1


def t_old_flat_snapshot_still_read(mod, tmp):
    """옛 평면 형식도 읽는다 — 형식을 바꾸면서 이력을 잃으면 그것 자체가 유실이다."""
    root = fixture(os.path.join(tmp, "gb"))
    m0 = load(mod, root)
    write(m0.PREV_SNAP, {"갑": {"room": "개발", "act": "code",
                                "status": "working", "blocked": False}})
    m = load(mod, root)
    m._PREV_MEMBERS = m._load_prev()
    assert m._PREV_MEMBERS.get("갑", {}).get("room") == "개발", \
        "옛 스냅샷을 못 읽는다: %r" % (m._PREV_MEMBERS,)
    return 1


def t_gap_events_say_they_are_from_the_gap(mod, tmp):
    """재기동 첫 틱 이벤트는 **「그 사이」라고 말한다.**

    시각은 못 고친다(언제였는지 모른다). 그러면 **모른다고 말하는 것**이 답이다 —
    「지금」으로 찍으면 화면이 없는 사건을 그린다.
    """
    root = fixture(os.path.join(tmp, "gc"))
    session(root, "bbbb2222", age_sec=10)
    m = load(mod, root)
    # 15시간 전 스냅샷 — 그때는 방이 있었고 지금은 없다(퇴장으로 보인다)
    write(m.PREV_SNAP, {"_saved_at": iso_ago(15 * 3600),
                        "members": {"을": {"room": "개발", "act": "code",
                                           "status": "working", "blocked": False}}})
    m._PREV_MEMBERS = m._load_prev()
    st = state_of(m, root, names={"bbbb2222": "을"})
    evs = m.diff_events(st["members"])
    assert evs, "첫 틱이 아무 이벤트도 안 냈다"
    for e in evs:
        assert e.get("gap_sec", 0) > 14 * 3600, "갭을 안 말한다: %r" % (e,)
        assert e.get("since"), "언제 이후인지 안 말한다: %r" % (e,)
    return len(evs)


def t_normal_tick_has_no_gap_marker(mod, tmp):
    """[회귀] 같은 프로세스의 이후 틱은 **지금**이다 — 표식이 붙으면 안 된다.

    붙으면 「그 사이」가 배경이 되어 진짜 갭을 못 알아본다.
    """
    root = fixture(os.path.join(tmp, "gd"))
    session(root, "cccc3333", age_sec=10)
    m = load(mod, root)
    st = state_of(m, root, names={"cccc3333": "병"})
    m._BASELINE_DONE = True
    m._PREV_MEMBERS = {"병": {"room": None, "act": "talk",
                              "status": "working", "blocked": False}}
    evs = m.diff_events(st["members"])
    assert evs, "이 검사엔 볼 이벤트가 없다"
    for e in evs:
        assert "gap_sec" not in e, "평상시 틱에 갭 표식이 붙었다: %r" % (e,)
    return len(evs)


def t_first_run_still_swallows(mod, tmp):
    """[회귀] **기준선이 아예 없으면** 첫 틱을 여전히 삼킨다 — 「출근 폭발」 방지."""
    root = fixture(os.path.join(tmp, "ge"))
    session(root, "dddd4444", age_sec=10)
    m = load(mod, root)
    m._PREV_MEMBERS = {}
    st = state_of(m, root, names={"dddd4444": "정"})
    assert m.diff_events(st["members"]) == [], "최초 가동인데 이벤트를 냈다"
    return 1



def turn_session(root, sid8, age_sec=0.0, ended=True):
    """마지막 항목이 **턴 끝(end_turn)** 이거나 **도구 결과**인 세션 하나.

    「끝났다」는 시각으로 못 재는 사실이다 — 끝낸 직후도, 한 시간 뒤도 같은 끝이다.
    그래서 나이와 턴 상태를 **따로** 준다.
    """
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    # 시각은 나이에 맞춘다 — 수집기는 나이를 mtime 이 아니라 마지막 대화 줄 시각으로 잰다(dev 10-14)
    ts = iso_ago(age_sec)
    tail = ({"timestamp": ts, "type": "assistant",
             "message": {"role": "assistant", "stop_reason": "end_turn",
                         "content": [{"type": "text", "text": "끝"}]}}
            if ended else
            {"timestamp": ts, "type": "user",
             "message": {"role": "user",
                         "content": [{"type": "tool_result", "content": "ok"}]}})
    with io.open(p, "w", encoding="utf-8") as f:
        f.write(line(ts=iso_ago(age_sec + 1)) + "\n")
        f.write(json.dumps(tail, ensure_ascii=False) + "\n")
    t = time.time() - age_sec
    os.utime(p, (t, t))
    return p


def t_finished_turn_is_waiting_not_working(mod, tmp):
    """**턴을 끝낸 세션은 일하는 중이 아니다 — 사람 차례다.**

    시각만 보면 끝낸 직후 10분(work_sec)은 working 으로, 그 뒤는 idle 로 읽힌다.
    둘 다 틀리고, 둘 다 「이 세션은 나를 기다린다」를 안 말한다.
    """
    root = fixture(os.path.join(tmp, "tw1"))
    turn_session(root, "dddd4444", age_sec=5, ended=True)      # 방금 끝냈다
    turn_session(root, "eeee5555", age_sec=1800, ended=True)   # 30분째 기다린다
    st = state_of(load(mod, root), root, names={"dddd4444": "갑", "eeee5555": "을"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got.get("갑") == "waiting", "방금 끝낸 세션이 %r 로 남았다" % (got.get("갑"),)
    assert got.get("을") == "waiting", "30분 기다린 세션이 %r 로 남았다" % (got.get("을"),)
    assert st["counts"]["waiting"] == 2, st["counts"]
    return 2


def t_meta_line_does_not_cancel_the_turn(mod, tmp):
    """**메타 줄은 입력이 아니다.** 턴이 끝난 뒤에도 시스템 알림·요약이 `user` 로 붙는다 —
    그걸 사람의 입력으로 읽으면 기다리는 세션이 다시 「일하는 중」이 된다(dev 지적, 실측 20건).
    """
    root = fixture(os.path.join(tmp, "tw4"))
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    fp = os.path.join(d, "7777bbbb-0000-0000-0000-000000000000.jsonl")
    # 시각은 mtime(120초 전)에 맞춘다 — 수집기는 나이를 대화 줄 시각으로 잰다(dev 10-14)
    with io.open(fp, "w", encoding="utf-8") as f:
        f.write(line(ts=iso_ago(122)) + "\n")
        f.write(json.dumps({"timestamp": iso_ago(121), "type": "assistant",
                            "message": {"role": "assistant", "stop_reason": "end_turn",
                                        "content": [{"type": "text", "text": "끝"}]}},
                           ensure_ascii=False) + "\n")
        f.write(json.dumps({"timestamp": iso_ago(120), "type": "user",
                            "isMeta": True,
                            "message": {"role": "user",
                                        "content": [{"type": "text", "text": "<system-reminder>…"}]}},
                           ensure_ascii=False) + "\n")
    t = time.time() - 120
    os.utime(fp, (t, t))
    st = state_of(load(mod, root), root, names={"7777bbbb": "무"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got.get("무") == "waiting", "메타 줄이 턴 끝을 덮었다: %r" % (got.get("무"),)
    return 1


def t_mid_turn_is_still_working(mod, tmp):
    """[짝] 도구 결과를 받는 중인 세션은 **기계 차례**다 — 여기까지 대기로 뭉개면
    「차례」 칸이 배경이 되어 아무것도 안 나른다."""
    root = fixture(os.path.join(tmp, "tw2"))
    turn_session(root, "ffff6666", age_sec=5, ended=False)
    st = state_of(load(mod, root), root, names={"ffff6666": "병"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got.get("병") == "working", "도구 돌리는 중인데 %r 로 읽혔다" % (got.get("병"),)
    assert st["counts"]["waiting"] == 0, st["counts"]
    return 1


def t_offline_beats_finished_turn(mod, tmp):
    """[경계] 퇴근은 대기를 이긴다 — 하루 전에 끝낸 턴은 「지금 기다린다」가 아니다."""
    root = fixture(os.path.join(tmp, "tw3"))
    turn_session(root, "9999aaaa", age_sec=20 * 3600, ended=True)
    st = state_of(load(mod, root), root, names={"9999aaaa": "정"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got.get("정") == "offline", "하루 전 끝난 세션이 %r 로 섰다" % (got.get("정"),)
    return 1


# ── E. 메타 줄이 죽은 세션을 살린다 — 10-14 ERP 실측 ────────────
# ERP 는 09:39 KST 뒤 대화가 없었는데 16:16 에 working 으로 그려졌다. Claude Code 가
# 대화 없이도 `queue-operation`·`custom-title`·`last-prompt` 같은 메타 줄을 덧붙여
# 파일 mtime 을 갱신했기 때문이다. 아래 줄 꼴은 그날 그 파일에서 그대로 옮겼다.

def meta_lines(ts):
    """대화 없이 덧붙는 메타 줄들 — 시각이 있는 것(queue-operation)과 없는 것이 섞인다."""
    return [{"type": "last-prompt", "lastPrompt": "x"},
            {"type": "cost-state"},
            {"type": "custom-title", "customTitle": "ERP"},
            {"type": "agent-name", "agentName": "ERP"},
            {"type": "permission-mode", "permissionMode": "default"},
            {"type": "queue-operation", "operation": "enqueue", "timestamp": ts},
            {"type": "queue-operation", "operation": "remove", "timestamp": ts},
            # 시스템 알림은 `user` 꼴로 붙는다 — isMeta 가 사람 입력이 아님을 말한다
            {"type": "user", "isMeta": True, "timestamp": ts,
             "message": {"role": "user", "content": [{"type": "text", "text": "<system-reminder>…"}]}}]


def talk_then(root, sid8, talk_ago, tail=(), mtime_ago=0.0):
    """`talk_ago` 초 전에 마지막 대화(도구 호출)를 하고, 그 뒤 `tail` 줄이 붙은 세션.
    mtime 은 **덧붙인 시각**(`mtime_ago`)이다 — 실제 파일이 그렇다."""
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    with io.open(p, "w", encoding="utf-8") as f:
        if talk_ago is not None:
            f.write(line(ts=iso_ago(talk_ago)) + "\n")
        for e in tail:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    t = time.time() - mtime_ago
    os.utime(p, (t, t))
    return p


def t_meta_lines_do_not_revive(mod, tmp):
    """**메타 줄은 일이 아니다.** 6시간 전에 말을 끊은 세션 꼬리에 방금 메타 줄이 붙었다 —
    mtime 은 지금이지만 그 세션은 퇴근했다(ERP 10-14: 09:39 마지막 대화, 16:16 working)."""
    root = fixture(os.path.join(tmp, "me1"))
    talk_then(root, "aaaa0001", 6 * 3600, meta_lines(iso_ago(2)))
    st = state_of(load(mod, root), root, names={"aaaa0001": "ERP"})
    got = {m["name"]: m for m in st["members"]}
    assert got["ERP"]["status"] == "offline", "메타 줄만 붙은 세션이 %r 로 읽혔다" % got["ERP"]["status"]
    assert got["ERP"]["age_sec"] >= 6 * 3600 - 60, "나이가 메타 줄 시각으로 잡혔다: %r" % got["ERP"]["age_sec"]
    return 1


def t_away_summary_is_not_work(mod, tmp):
    """**자리 비움 요약은 일이 아니다.** Claude Code 는 마지막 활동 약 182초 뒤(실측 116건 중
    최소 182·중앙 183) `system/away_summary` 를 스스로 쓴다 — work_sec(180) 바로 뒤라,
    이걸 활동으로 세면 손을 뗀 세션이 3분 뒤 다시 working 으로 깨어난다."""
    root = fixture(os.path.join(tmp, "me2"))
    away = {"type": "system", "subtype": "away_summary", "timestamp": iso_ago(5),
            "content": "요약"}
    talk_then(root, "aaaa0002", 190, [away], mtime_ago=5)
    st = state_of(load(mod, root), root, names={"aaaa0002": "갑"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got["갑"] == "idle", "away_summary 가 세션을 %r 로 깨웠다" % got["갑"]
    return 1


def t_meta_only_tail_is_not_working(mod, tmp):
    """**대화 줄이 꼬리에 하나도 없으면 「언제 일했나」를 모른다** — 모르는 것을
    mtime(=지금)으로 메우면 working 이 된다. 모르면 일하는 중이라고 하지 않는다."""
    root = fixture(os.path.join(tmp, "me3"))
    talk_then(root, "aaaa0003", None, meta_lines(iso_ago(2)))
    st = state_of(load(mod, root), root, names={"aaaa0003": "을"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got.get("을") in ("idle", "offline"), "대화 없는 세션이 %r 로 읽혔다" % got.get("을")
    return 1


def t_restart_not_shadowed_by_meta(mod, tmp):
    """**같은 이름의 재시작 세션은 「마지막으로 일한」 파일이 현재다.** 옛 파일 꼬리에
    메타 줄이 붙어 mtime 이 더 새로워도, 방금 일한 새 파일을 가리면 안 된다."""
    root = fixture(os.path.join(tmp, "me4"))
    talk_then(root, "aaaa0004", 5 * 3600, meta_lines(iso_ago(1)), mtime_ago=1)   # 옛 파일
    talk_then(root, "bbbb0004", 20, mtime_ago=20)                                # 재시작
    st = state_of(load(mod, root), root, names={"aaaa0004": "병", "bbbb0004": "병"})
    got = {m["name"]: m for m in st["members"]}
    assert got["병"]["status"] == "working", "재시작 세션이 %r 로 가려졌다" % got["병"]["status"]
    assert got["병"]["age_sec"] < 120, "옛 파일이 현재로 잡혔다(age %r)" % got["병"]["age_sec"]
    # 상태·나이만으로는 못 가른다 — 옛 코드는 옛 파일을 고르고도 mtime 으로 working·1초가
    # 된다. **마지막으로 본 시각이 새 파일의 대화 시각인가**가 「어느 파일인가」의 증거다
    from datetime import datetime
    seen = datetime.fromisoformat(got["병"]["last_seen"].replace("Z", "+00:00")).timestamp()
    assert 10 <= time.time() - seen <= 60, "last_seen 이 새 파일 대화(20초 전)가 아니다: %r" \
        % got["병"]["last_seen"]
    return 1


def t_fresh_talk_still_working(mod, tmp):
    """[짝] 방금 대화한 세션은 그대로 working — 메타 줄이 뒤에 붙어도."""
    root = fixture(os.path.join(tmp, "me5"))
    talk_then(root, "aaaa0005", 10, meta_lines(iso_ago(2)), mtime_ago=2)
    st = state_of(load(mod, root), root, names={"aaaa0005": "정"})
    got = {m["name"]: m["status"] for m in st["members"]}
    assert got["정"] == "working", "방금 일한 세션이 %r 로 읽혔다" % got["정"]
    return 1


TESTS = [
    ("메타 줄은 죽은 세션을 못 살린다", "신규", t_meta_lines_do_not_revive),
    ("away_summary 는 활동이 아니다", "신규", t_away_summary_is_not_work),
    ("대화 줄 없는 꼬리는 working 아님", "신규", t_meta_only_tail_is_not_working),
    ("재시작 세션이 옛 파일 메타 줄에 안 가려진다", "신규", t_restart_not_shadowed_by_meta),
    ("방금 대화한 세션은 working (짝)", "회귀", t_fresh_talk_still_working),
    ("턴을 끝낸 세션은 「사람 차례」다", "신규", t_finished_turn_is_waiting_not_working),
    ("메타 줄은 턴 끝을 못 덮는다", "신규", t_meta_line_does_not_cancel_the_turn),
    ("도구 돌리는 중은 기계 차례다", "짝", t_mid_turn_is_still_working),
    ("퇴근이 대기를 이긴다", "경계", t_offline_beats_finished_turn),
    ("prev 스냅샷이 시각을 담는다", "신규", t_prev_snapshot_carries_time),
    ("옛 평면 스냅샷도 읽는다", "신규", t_old_flat_snapshot_still_read),
    ("갭 이벤트가 「그 사이」라고 말한다", "신규", t_gap_events_say_they_are_from_the_gap),
    ("평상시 틱엔 갭 표식이 없다", "회귀", t_normal_tick_has_no_gap_marker),
    ("최초 가동은 여전히 삼킨다", "회귀", t_first_run_still_swallows),
    ("은퇴 창 24시간 유지", "회귀", t_roster_window_unchanged),
    ("지나간 전달은 방문이 아니다", "신규", t_stale_delivery_is_not_a_visit),
    ("신선한 전달은 방문이고 나이를 싣는다", "신규", t_fresh_delivery_is_a_visit),
    ("시각 못 읽는 전달은 안 그린다", "신규", t_undatable_delivery_is_not_drawn),
    ("방문 신선도 창은 설정이다", "신규", t_visit_window_configurable),
    ("퇴근한 guest 는 보드에 안 세운다", "신규", t_roster_drops_offline_guest),
    ("활동 중 guest 는 사무실에 선다", "회귀", t_roster_keeps_active_guest),
    ("집계가 실제 명단과 맞는다", "회귀", t_counts_match_roster),
    ("guest 앞 4자 충돌 — 둘 다 남는다", "신규", t_guest_collision_keeps_both),
    ("안 겹치면 guest-앞4자 그대로", "회귀", t_guest_label_stable_when_unique),
    ("같은 이름 재시작은 여전히 하나", "회귀", t_named_restart_still_deduped),
    ("방 매칭 — 파일명 안 조각 오탐 안 냄", "신규", t_room_segment_boundary_filename),
    ("방 매칭 — 폴더명 앞부분 오탐 안 냄", "신규", t_room_segment_boundary_dirname),
    ("방 매칭 — 긴 조각이 배열 순서를 이긴다", "신규", t_room_longest_wins),
    ("방 매칭 — 평범한 매칭 유지", "회귀", t_room_normal_match_kept),
    ("안 맞은 방 조각을 알린다", "신규", t_rooms_unmatched_reported),
    ("paths_seen 이 판정의 모수다", "신규", t_paths_seen_is_the_denominator),
    ("미적중이 주기 너머로 누적된다", "신규", t_miss_accumulates_across_cycles),
    ("적중 시각이 재기동을 견딘다", "신규", t_last_hit_at_survives_restart),
    ("맞으면 신호가 꺼진다", "신규", t_hit_clears_the_signal),
    ("파일 키와 노출 키 이름이 같다", "신규", t_file_keys_match_exposed_keys),
    ("옛 키 파일도 읽어 이력을 안 잃는다", "신규", t_old_key_file_still_readable),
    ("이력 손상을 화면·로그로 말한다", "신규", t_corrupt_history_is_reported),
    ("첫 기동은 손상이 아니다", "신규", t_first_run_is_not_loss),
    ("로그 문턱이 설정이고 기본 72시간", "신규", t_warn_threshold_configurable),
    ("오래 안 맞은 방은 로그에도 남는다", "신규", t_stale_room_warns_to_log),
    ("방금 설정한 방은 경고 안 한다", "신규", t_fresh_room_does_not_warn),
    ("events — 하루치는 개수와 무관하게 남는다", "신규", t_events_keep_full_day),
    ("events — 하루 넘은 것은 지운다", "신규", t_events_drop_older_than_day),
    ("events — 개수 안전판", "신규", t_events_hard_cap),
]


def main():
    mod = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-collect-")
    rows = []
    try:
        for name, kind, fn in TESTS:
            try:
                n = fn(mod, tmp)
                # **측정 대상 수를 결과에 같이 찍는다.** 0을 통과로 읽는 것을 막는
                # 최소 방어다 — 오늘 팀이 네 번 밟았고, 마지막은 대상이 0명인데
                # 「전원 통과」가 나온 것이었다(dev). 0은 통과가 아니라 무정보다.
                if n == 0:
                    raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
                rows.append(("PASS", kind, name, "" if n is None else "대상 %d" % n))
            except (Exception, SystemExit) as e:
                rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-40s %s" % (st, kind, name, note if st == "PASS" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:160])
    fail = sum(1 for s, _, _, _ in rows if s == "FAIL")
    new_fail = sum(1 for s, k, _, _ in rows if s == "FAIL" and k == "신규")
    print("\n통과 %d / 실패 %d  (신규 실패 %d, 회귀 실패 %d)"
          % (len(rows) - fail, fail, new_fail, fail - new_fail))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
