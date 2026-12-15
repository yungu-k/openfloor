# -*- coding: utf-8 -*-
"""설정·소스 루트 단위 검사 — 「없음 / 비어 있음 / 못 읽음」 세 축이 갈리는가.

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
그래서 이 파일은 **검사할 모듈 경로를 인자로 받는다** — 옛 사본과 수정본에 같은
검사를 돌려 「전에는 실패하고 지금은 통과한다」를 보이기 위해서다. 인자를 안 주면
옆의 `collector.py` 를 잰다.

    python3 verify-config-v1.py [모듈경로]

전후 둘 다 통과하는 항목은 [회귀] 로 표시한다 — QA 정식화 그대로
「전에도 후에도 0건이면 그 0은 통과가 아니라 무정보다」. 무정보를 성과로 읽지 않으려고
빨강 근거가 있는 항목([신규])과 갈라서 센다.

검사 대상은 브라우저가 필요 없는 A 갈래(수집·판정)뿐이다.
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


def load(modpath, root, env=None):
    """모듈을 새 이름으로 적재하고 파일 경로 상수를 임시 디렉터리로 돌린다.

    **원본을 그대로 돌린다** — 재구현하면 재구현을 검사하게 된다. 대신 ROOT 와
    출력 경로만 갈아 끼워 운영 out/ 을 안 건드린다.
    """
    global _n
    _n += 1
    old = {k: os.environ.get(k) for k in (env or {})}
    for k, v in (env or {}).items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
    try:
        spec = importlib.util.spec_from_file_location("probe_%d" % _n, modpath)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
    finally:
        for k, v in old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
    m.ROOT = root
    m.HERE = os.path.join(root, "collector")
    m.OUT = os.path.join(root, "out", "state.json")
    m.EVENTS = os.path.join(root, "out", "events.jsonl")
    m.PREV_SNAP = os.path.join(root, "out", "prev.json")
    m.ROOM_SNAP = os.path.join(root, "out", "rooms.json")
    m._PREV_MEMBERS = {}
    m._ROOM_STATE = {}
    return m


# ── 고정물 ──────────────────────────────────────────────────────

def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        if isinstance(obj, str):
            f.write(obj)
        else:
            json.dump(obj, f, ensure_ascii=False)


def fixture(root, rooms=None, sources=None, privacy=None, teams=None):
    """설정 한 벌. 값은 전부 가짜다 — 마스킹을 검사하면서 실값을 쓰면 같은 잘못이다."""
    cfg = os.path.join(root, "config")
    if rooms is not None:
        write(os.path.join(cfg, "rooms.local.json"), rooms)
    if sources is not None:
        write(os.path.join(cfg, "sources.local.json"), sources)
    if teams is not None:
        write(os.path.join(cfg, "teams.local.json"), teams)
    write(os.path.join(cfg, "team.json"), {"known": ["개발"], "pins": {}})
    write(os.path.join(cfg, "privacy.json"), privacy if privacy is not None else
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    return root


LINE = {
    "timestamp": "2026-09-09T10:00:00.000Z",
    "cwd": "/tmp/probe",
    "sessionId": "0" * 8,
    "type": "assistant",
    "message": {"content": [{"type": "tool_use", "name": "Read",
                             "input": {"file_path": "/tmp/probe/dev/ai-team-office/x.py"}}]},
}


def session_root(base, n, slug="-probe", tag=0):
    """세션 트랜스크립트 n 개를 담은 projects 루트 하나.

    ⚠ 파일명 **앞 4자를 서로 다르게** 만든다. 처음엔 `%08x` 로 찍었더니 앞 4자가
    전부 `0000` 이라 두 세션이 `guest-0000` 하나로 합쳐졌다 — 검사가 F7 의
    「guest 4자리 충돌」을 우연히 재현한 것이고, **소스 검사가 그 결함을 대신
    실패해 버리면 무엇이 깨졌는지 안 갈린다.** 충돌 자체는 전용 검사로 따로 잰다.
    """
    d = os.path.join(base, slug)
    os.makedirs(d, exist_ok=True)
    for i in range(n):
        p = os.path.join(d, "%04x%04x-0000-0000-0000-00000000000%d.jsonl"
                         % (0xa0 + tag * 16 + i, i, i))
        # 대화 시각을 지금으로 — 수집기는 나이를 mtime 이 아니라 마지막 대화 줄 시각으로 잰다(10-14)
        e = dict(LINE, timestamp=time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()))
        with io.open(p, "w", encoding="utf-8") as f:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
        os.utime(p, None)
    return base


# ── 검사 ────────────────────────────────────────────────────────
# (이름, 종류, 함수) — 종류: "신규"=옛 코드에서 빨강이 나와야 한다 / "회귀"=전후 초록

def t_broken_rooms_json(mod, tmp):
    """깨진 JSON 은 날 traceback 도, 조용한 후퇴도 아니고 **파일·줄을 말하고 종료**."""
    root = fixture(os.path.join(tmp, "a"), rooms='{"rooms": [\n  {"name": "방"},\n')
    m = load(mod, root)
    try:
        m.load_config()
    except SystemExit as e:
        msg = str(e)
        assert "rooms.local.json" in msg, "어느 파일인지 안 말한다: %r" % msg
        assert any(c.isdigit() for c in msg), "몇 번째 줄인지 안 말한다: %r" % msg
        return
    except Exception as e:
        raise AssertionError("종료가 아니라 %s 로 죽었다: %s" % (type(e).__name__, e))
    raise AssertionError("깨진 설정인데 그냥 통과했다 — 고장이 「없음」으로 위장된다")


def t_broken_privacy_json(mod, tmp):
    """privacy.json 도 같은 축. 마스킹 설정이 깨진 채 도는 것이 제일 나쁘다."""
    root = fixture(os.path.join(tmp, "b"), rooms={"rooms": []},
                   privacy='{"home_prefixes": ["/home/testuser",}')
    m = load(mod, root)
    try:
        m.load_privacy()
    except SystemExit as e:
        assert "privacy.json" in str(e) and any(c.isdigit() for c in str(e)), str(e)
        return
    except Exception as e:
        raise AssertionError("종료가 아니라 %s 로 죽었다: %s" % (type(e).__name__, e))
    raise AssertionError("깨진 privacy.json 인데 통과했다")


def t_rooms_unset(mod, tmp):
    """방 설정 **없음**은 기동 거부가 아니다 — 돌되 화면이 「미설정」이라고 말한다."""
    root = fixture(os.path.join(tmp, "c"))          # rooms.local.json 을 안 만든다
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert rooms == [], "방이 0개여야 한다: %r" % (rooms,)
    assert cfg["rooms"]["state"] == "unset", "미설정을 말해야 한다: %r" % (cfg,)


def t_rooms_empty(mod, tmp):
    """**비어 있음**은 미설정과 다르다 — 사람이 일부러 빈 목록을 적은 것이다."""
    root = fixture(os.path.join(tmp, "d"), rooms={"rooms": []})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert cfg["rooms"]["state"] == "empty", "비어 있음/미설정이 안 갈린다: %r" % (cfg,)


def t_sources_default_env(mod, tmp):
    """기본 폴백 순서: CLAUDE_CONFIG_DIR → ~/.claude/projects."""
    root = fixture(os.path.join(tmp, "e"), rooms={"rooms": []})
    fake = os.path.join(tmp, "e-cfgdir")
    os.makedirs(os.path.join(fake, "projects"), exist_ok=True)
    m = load(mod, root)
    # 환경변수는 **호출 시점**에 읽혀야 한다 — 적재 시점에 굳으면 기동 순서에 따라
    # 같은 설정이 다른 결과를 낸다. 그래서 호출을 감싸서 잰다
    prev = os.environ.get("CLAUDE_CONFIG_DIR")
    os.environ["CLAUDE_CONFIG_DIR"] = fake
    try:
        src = m.load_sources()
    finally:
        os.environ.pop("CLAUDE_CONFIG_DIR", None)
        if prev is not None:
            os.environ["CLAUDE_CONFIG_DIR"] = prev
    assert [s["path"] for s in src] == [os.path.join(fake, "projects")], src


def t_sources_two_roots(mod, tmp):
    """루트가 **목록**이다 — 한 PC 안에서 WSL 홈과 Windows 홈으로 갈린 실측 때문."""
    root = os.path.join(tmp, "f")
    r1 = session_root(os.path.join(root, "home1"), 2)
    r2 = session_root(os.path.join(root, "home2"), 3)
    fixture(root, rooms={"rooms": []},
            sources={"sources": [{"label": "하나", "path": r1}, {"label": "둘", "path": r2}]})
    m = load(mod, root)
    scan = m.scan_sources(m.load_sources())
    assert len(scan["files"]) == 5, "두 루트를 합쳐 읽어야 한다: %d" % len(scan["files"])
    assert [r["files"] for r in scan["roots"]] == [2, 3], scan["roots"]
    return len(scan["files"])


def t_sources_missing_vs_empty(mod, tmp):
    """**없는 루트**(설정 오류)와 **있는데 0개**(진짜 조용함)를 갈라서 말한다."""
    root = os.path.join(tmp, "g")
    gone = os.path.join(root, "없는홈")
    quiet = session_root(os.path.join(root, "조용한홈"), 0)
    fixture(root, rooms={"rooms": []},
            sources={"sources": [{"path": gone}, {"path": quiet}]})
    m = load(mod, root)
    scan = m.scan_sources(m.load_sources())
    st = [r["state"] for r in scan["roots"]]
    assert st == ["missing", "ok"], "없음과 조용함이 안 갈린다: %r" % (st,)
    assert scan["roots"][1]["files"] == 0
    return len(scan["roots"])


def t_sources_placeholder(mod, tmp):
    """예시를 복사만 한 설정(`<사용자>`)은 값이 아니다 — 통과시키면 화면이 통째로 빈다."""
    root = os.path.join(tmp, "h")
    fixture(root, rooms={"rooms": []},
            sources={"sources": [{"path": "/mnt/c/Users/<사용자>/.claude/projects"}]})
    m = load(mod, root)
    try:
        m.load_sources()
    except SystemExit as e:
        assert "sources.local.json" in str(e), str(e)
        return
    raise AssertionError("자리표시자를 실경로로 받아들였다")


def t_state_reports_sources(mod, tmp):
    """화면 몫: state.json 이 **어디를 몇 개 읽었는지** 낸다.

    이게 없으면 명단 0명이 「아무도 일 안 함」인지 「다른 홈을 보고 있음」인지 안 갈린다.
    """
    root = os.path.join(tmp, "i")
    r1 = session_root(os.path.join(root, "home1"), 2)
    fixture(root, rooms={"rooms": []}, sources={"sources": [{"path": r1}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    sources = m.load_sources()
    scan = m.scan_sources(sources)
    st = m.build_state(rooms, team, {}, m.load_privacy(), scan=scan, cfg=cfg)
    assert "sources" in st, "state.json 에 sources 가 없다"
    assert sum(r["files"] for r in st["sources"]) == len(scan["files"]), st["sources"]
    assert len(st["members"]) == 2, "두 세션이 명단에 있어야 한다: %r" % (st["members"],)
    return len(st["members"])


def t_source_path_masked(mod, tmp):
    """루트 경로도 마스킹을 거친다 — state.json 은 그대로 캡처·첨부되는 물건이다."""
    root = os.path.join(tmp, "j")
    r1 = session_root(os.path.join(root, "home1"), 1)
    fixture(root, rooms={"rooms": []}, sources={"sources": [{"path": r1}]},
            privacy={"home_prefixes": [os.path.join(root, "home1")], "mask_words": ["probe"]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    scan = m.scan_sources(m.load_sources())
    st = m.build_state(rooms, team, {}, m.load_privacy(), scan=scan, cfg=cfg)
    shown = json.dumps(st["sources"], ensure_ascii=False)
    assert r1 not in shown, "원 경로가 그대로 나갔다: %s" % shown
    return len(st["sources"])


def t_two_roots_render_differently(mod, tmp):
    """두 홈이 화면에서 **같은 글자로 보이면 안 된다.**

    실측에서 나온 결함이다 — 홈 접두를 통째로 `~` 로 접으니 「읽는 곳」과
    「읽지 않는 곳」이 둘 다 `~/.claude/projects` 였다. 가리기는 됐는데 이 기능이
    하려던 구분이 그 자리에서 없어졌다.
    """
    root = os.path.join(tmp, "q")
    r1 = session_root(os.path.join(root, "홈하나"), 1, tag=1)
    r2 = session_root(os.path.join(root, "홈둘"), 1, tag=2)
    fixture(root, rooms={"rooms": []},
            sources={"sources": [{"path": r1}, {"path": r2}]},
            privacy={"home_prefixes": [r1, r2], "mask_words": ["testuser"]})
    m = load(mod, root)
    rows = m.source_rows(m.scan_sources(m.load_sources()), m.load_privacy())
    blob = json.dumps(rows, ensure_ascii=False)
    assert r1 not in blob and r2 not in blob, "원 경로가 그대로 나갔다: %s" % blob
    # 화면이 두 줄을 가를 재료 — (라벨, 종류, 순서) 조합이 유일해야 한다.
    # ⚠ 경로를 아예 안 내기로 하면서 구분자가 `index` 로 옮겨 갔다.
    # **구분의 책임은 남기고 값만 뺀 것**이지 구분을 포기한 게 아니다
    ids = [(r["label"], r["kind"], r["index"]) for r in rows]
    assert len(set(ids)) == len(ids), "두 루트가 화면에서 구분되지 않는다: %r" % (ids,)
    return len(rows)


def t_reload_picks_up_edit(mod, tmp):
    """설정을 고치면 **재기동 없이** 먹는다 — 고쳐도 안 먹으면 「설정 가능」이 아니다."""
    root = fixture(os.path.join(tmp, "m"), rooms={"rooms": [{"name": "가", "match": ["x"]}]})
    m = load(mod, root)
    conf = m.Config()
    conf.load(strict=True)
    assert len(conf.rooms) == 1, conf.rooms
    time.sleep(0.01)
    write(os.path.join(root, "config", "rooms.local.json"),
          {"rooms": [{"name": "가", "match": ["x"]}, {"name": "나", "match": ["y"]}]})
    assert conf.load() is True, "바뀐 설정을 안 읽었다"
    assert len(conf.rooms) == 2, conf.rooms


def t_reload_skips_unchanged(mod, tmp):
    """안 바뀌면 재파싱하지 않는다 — 5초 주기라 매번 파싱하면 낭비다."""
    root = fixture(os.path.join(tmp, "n"), rooms={"rooms": []})
    m = load(mod, root)
    conf = m.Config()
    conf.load(strict=True)
    assert conf.load() is False, "안 바뀌었는데 다시 읽었다"


def t_reload_broken_keeps_old(mod, tmp):
    """**도는 중의 깨진 JSON 은 종료가 아니다** — 옛 설정을 쓰고 화면이 말한다.

    편집 중인 파일은 깨진 JSON 상태를 반드시 지난다. 여기서 종료하면 사람이 설정을
    고칠 때마다 서버가 죽는다. 그렇다고 조용히 넘어가면 고장이 「없음」으로 위장된다.
    """
    root = fixture(os.path.join(tmp, "o"), rooms={"rooms": [{"name": "가", "match": ["x"]}]})
    m = load(mod, root)
    conf = m.Config()
    conf.load(strict=True)
    time.sleep(0.01)
    write(os.path.join(root, "config", "rooms.local.json"), '{"rooms": [')
    conf.load()                                   # 종료하면 여기서 검사가 죽는다
    assert len(conf.rooms) == 1, "옛 설정을 버렸다: %r" % (conf.rooms,)
    st = conf.as_state()
    assert st["reload"]["state"] == "stale", "못 읽었다는 사실이 화면에 안 나간다: %r" % (st,)
    assert "rooms.local.json" in st["reload"]["error"], st["reload"]["error"]


def t_reload_privacy_removed_stays_masked(mod, tmp):
    """도는 중에 privacy.json 이 사라져도 **무마스킹으로 안 떨어진다**(fail-closed)."""
    root = fixture(os.path.join(tmp, "p"), rooms={"rooms": []})
    m = load(mod, root)
    conf = m.Config()
    conf.load(strict=True)
    assert conf.privacy[0], conf.privacy
    time.sleep(0.01)
    os.remove(os.path.join(root, "config", "privacy.json"))
    conf.load()
    assert conf.privacy[0] == ["/home/testuser"], "마스킹 목록이 비었다: %r" % (conf.privacy,)
    assert conf.as_state()["reload"]["state"] == "stale"


def t_privacy_missing_still_exits(mod, tmp):
    """[회귀] 마스킹 설정 없음은 여전히 기동 거부다 — 셋째 축을 넣다가 못 풀게."""
    root = os.path.join(tmp, "k")
    os.makedirs(os.path.join(root, "config"), exist_ok=True)
    m = load(mod, root)
    try:
        m.load_privacy()
    except SystemExit:
        return
    raise AssertionError("마스킹 없이 기동했다")


def t_placeholder_privacy_still_exits(mod, tmp):
    """[회귀] example 을 그대로 복사한 privacy.json 도 여전히 거부."""
    root = fixture(os.path.join(tmp, "l"), rooms={"rooms": []},
                   privacy={"home_prefixes": ["/home/<사용자>"], "mask_words": ["<실명>"]})
    m = load(mod, root)
    try:
        m.load_privacy()
    except SystemExit:
        return
    raise AssertionError("자리표시자만 있는데 기동했다")


# ── C2b·C3 — 판정 임계와 축 ─────────────────────────────────────

def office(root, **kw):
    write(os.path.join(root, "config", "office.local.json"), kw)


def t_thresholds_configurable(mod, tmp):
    """**임계는 설정이다.** 팀 리듬이 다르면 「일하는 중」의 뜻이 달라진다.

    긴 컴파일을 기다리는 팀에게 180초는 「쉬는 중」을 만들어 낸다 —
    우리 리듬을 상수로 박으면 **남의 팀에서 화면이 조용히 거짓말한다**(devops).
    """
    root = fixture(os.path.join(tmp, "oa"), rooms={"rooms": []})
    office(root, work_sec=600, idle_sec=7200, active_window_sec=48 * 3600)
    m = load(mod, root)
    o = m.load_office()
    assert (o["work_sec"], o["idle_sec"], o["active_window_sec"]) == (600, 7200, 172800), o
    return 3


def t_threshold_defaults(mod, tmp):
    """[회귀] 파일이 없으면 기본값. 기본값에는 **근거가 적혀 있어야** 한다."""
    root = fixture(os.path.join(tmp, "ob"), rooms={"rooms": []})
    m = load(mod, root)
    o = m.load_office()
    assert (o["work_sec"], o["idle_sec"]) == (180, 3600), o
    assert o["axis"] == "team", o
    return 2


def t_threshold_order_is_hard_failure(mod, tmp):
    """**순서 불변식만 하드 검증한다** — 「틀릴 수 없는 조건」이라서.

    `idle_sec <= work_sec` 이면 idle 상태가 통째로 사라진다. 구분을 지우는 설정이라
    돌게 두면 화면이 조용히 거짓말한다.
    """
    n = 0
    for i, kw in enumerate([{"work_sec": 3600, "idle_sec": 600},
                            {"idle_sec": 90000, "active_window_sec": 3600}]):
        root = fixture(os.path.join(tmp, "oc%d" % i), rooms={"rooms": []})
        office(root, **kw)
        m = load(mod, root)
        try:
            m.load_office()
        except SystemExit as e:
            assert "office" in str(e), str(e)
            n += 1
            continue
        raise AssertionError("순서가 뒤집혔는데 통과했다: %r" % (kw,))
    return n


def t_threshold_size_not_validated(mod, tmp):
    """**값의 크기는 검증하지 않는다** — 그건 남의 리듬이다.

    「순서가 뒤집혔다」는 안 틀리고 「180초는 너무 짧다」는 틀린다.
    하드 실패를 크기에 걸면 사람이 하는 일은 임계를 낮추는 것이고,
    그러면 가드가 원래 막으려던 구간을 스스로 통과시킨다.
    """
    root = fixture(os.path.join(tmp, "od"), rooms={"rooms": []})
    office(root, work_sec=1, idle_sec=2, active_window_sec=3)
    m = load(mod, root)
    o = m.load_office()
    assert o["work_sec"] == 1, o
    return 1


def t_axis_switches_rooms(mod, tmp):
    """**설정 한 줄로 방=부서와 방=프로젝트를 전환한다** (C3).

    오늘 우리는 이 전환을 코드 수정으로 했다. 남은 코드를 못 고친다.
    """
    root = fixture(os.path.join(tmp, "oe"), rooms={"rooms": [{"name": "제품", "match": ["x"]}]},
                   teams={"teams": [{"name": "개발", "members": ["a"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert team["_axis"] == "team", team.get("_axis")
    office(root, axis="project")
    m2 = load(mod, root)
    rooms2, team2, cfg2 = m2.load_config()
    assert team2["_axis"] == "project", team2.get("_axis")
    assert team2.get("_teams") == [], "축이 project 인데 부서가 방으로 남았다: %r" % (team2.get("_teams"),)
    return 2


def t_bad_axis_refuses(mod, tmp):
    """모르는 축 이름은 기동 거부 — 형태 판정이라 틀릴 수 없다."""
    root = fixture(os.path.join(tmp, "of"), rooms={"rooms": []})
    office(root, axis="부서같은거")
    m = load(mod, root)
    try:
        m.load_office()
    except SystemExit as e:
        assert "axis" in str(e), str(e)
        return 1
    raise AssertionError("모르는 축을 받아들였다")


def t_limits_warn_not_fail(mod, tmp):
    """상한은 **경고**다. 하드 실패로 막으면 사람이 임계를 낮춘다 (planner).

    경고 문구는 **키와 수**로 낸다 — 수집기는 라벨을 방출하지 않는다(i18n §4).
    """
    root = fixture(os.path.join(tmp, "og"),
                   rooms={"rooms": [{"name": "방%d" % i, "match": ["m%d" % i]}
                                    for i in range(5)]})
    office(root, max_rooms_warn=3)
    m = load(mod, root)
    rooms, team, cfg = m.load_config()          # 기동은 된다
    scan = m.scan_sources([{"label": "", "path": os.path.join(root, "none"),
                            "configured": False}])
    st = m.build_state(rooms, team, {}, m.load_privacy(), scan=scan, cfg=cfg)
    codes = [w["code"] for w in st["config"]["warnings"]]
    assert "too_many_rooms" in codes, st["config"].get("warnings")
    w = [x for x in st["config"]["warnings"] if x["code"] == "too_many_rooms"][0]
    assert w["n"] == 5 and w["limit"] == 3, w
    import re as _re
    assert not _re.search("[가-힣]", json.dumps(st["config"]["warnings"], ensure_ascii=False)), \
        "경고가 한글 라벨을 싣는다 — 화면이 번역해야 한다"
    return 5


# ── 방 이름 다국어 (planner i18n §12) ──────────────────────────

def t_string_name_is_intent_not_fallback(mod, tmp):
    """문자열 이름은 **모든 언어 공통이라는 의도**다 — 폴백이 아니다.

    ⚠ 둘을 같은 값으로 내면 **의도한 단일 이름에 「번역 없음」 딱지가 붙는다**(planner).
    그래서 `room_names` 에 **항목 자체를 안 만든다** — 표식을 달 근거가 없어야 안 단다.
    """
    root = fixture(os.path.join(tmp, "na"),
                   rooms={"rooms": [{"name": "Backend", "match": ["dev/api"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert rooms[0]["name"] == "Backend", rooms
    rec = (cfg.get("room_names") or {}).get("Backend")
    # 부재로 추론하게 두지 않는다 — **형태를 사실로 적는다**(design2)
    assert rec == {"form": "string"}, "문자열 형태를 안 말한다: %r" % (rec,)
    return 1


def t_object_name_carries_all_langs(mod, tmp):
    """객체 이름은 **언어별로 전부** 실린다. 정체성은 기본 언어 값이다."""
    root = fixture(os.path.join(tmp, "nb"),
                   rooms={"rooms": [{"name": {"ko": "개발", "en": "Development"},
                                     "match": ["dev/api"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert rooms[0]["name"] == "개발", "정체성이 기본 언어(ko) 값이 아니다: %r" % (rooms,)
    rec = cfg["room_names"]["개발"]
    assert rec["names"] == {"ko": "개발", "en": "Development"}, rec
    assert rec["name_lang"] == "ko", rec
    return 2


def t_bad_name_shape_refuses(mod, tmp):
    """모르는 형태는 **기동 거부** — 「형태가 규격에 없다」는 틀릴 수 없는 조건이다."""
    n = 0
    for i, bad in enumerate([{}, "", {"ko": ""}, {"ko": 3}, [], 7]):
        root = fixture(os.path.join(tmp, "nc%d" % i),
                       rooms={"rooms": [{"name": bad, "match": ["x"]}]})
        m = load(mod, root)
        try:
            m.load_config()
        except SystemExit:
            n += 1
            continue
        raise AssertionError("모르는 이름 형태를 받아들였다: %r" % (bad,))
    return n


def t_both_axes_same_rule(mod, tmp):
    """**두 축이 같은 규칙**이다 — 한쪽만 다국어면 축 전환에 이름이 되돌아간다."""
    root = fixture(os.path.join(tmp, "nd"), rooms={"rooms": []},
                   teams={"teams": [{"name": {"ko": "개발", "en": "Dev"},
                                     "members": ["a"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert team["_teams"][0]["name"] == "개발", team["_teams"]
    assert cfg["room_names"]["개발"]["names"] == {"ko": "개발", "en": "Dev"}, cfg["room_names"]
    return 2


def t_masking_applies_to_every_lang(mod, tmp):
    """⚠ **마스킹을 한 언어에만 걸면 다른 칸으로 그대로 샌다** (planner).

    「가드가 있는데 안 걸리는 형태」의 다국어판이다.
    """
    root = fixture(os.path.join(tmp, "ne"),
                   rooms={"rooms": [{"name": {"ko": "testuser 방", "en": "testuser room"},
                                     "match": ["x"]}]},
                   privacy={"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    homes, words = m.load_privacy()
    shown = json.dumps(m.mask_room_names(cfg["room_names"], (homes, words)),
                       ensure_ascii=False)
    assert "testuser" not in shown, "언어 칸으로 샜다: %s" % shown
    return 2


def t_missing_lang_warns_not_fails(mod, tmp):
    """선언된 언어 중 빠진 칸은 **경고**다. 값의 내용은 검증하지 않는다 — 남의 팀 이름이다."""
    root = fixture(os.path.join(tmp, "nf"),
                   rooms={"rooms": [{"name": {"ko": "가", "en": "A"}, "match": ["x"]},
                                    {"name": {"ko": "나"}, "match": ["y"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()          # 기동은 된다
    codes = [w["code"] for w in cfg.get("name_warnings") or []]
    assert "room_name_missing_lang" in codes, cfg.get("name_warnings")
    w = [x for x in cfg["name_warnings"] if x["code"] == "room_name_missing_lang"][0]
    assert w["room"] == "나" and w["lang"] == "en", w
    assert cfg["room_names"]["나"]["missing"] == ["en"], cfg["room_names"]["나"]
    assert "missing" not in cfg["room_names"]["가"], "다 채운 방에 missing 이 붙었다"
    import re as _re
    assert not _re.search("[가-힣]", json.dumps([dict(x, room="") for x in cfg["name_warnings"]],
                                                ensure_ascii=False)), \
        "경고가 한글 라벨을 싣는다 — room 만 관찰값이다"
    return 2


def t_existing_string_config_unbroken(mod, tmp):
    """[회귀] **이미 돌고 있는 설정이 안 깨진다.** 문자열 형식은 계속 유효하다."""
    root = fixture(os.path.join(tmp, "ng"),
                   rooms={"rooms": [{"name": "제품 A", "match": ["dev/a"]}]},
                   teams={"teams": [{"name": "개발", "members": ["a"]}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    assert rooms[0]["name"] == "제품 A" and team["_teams"][0]["name"] == "개발"
    assert m.room_of("/x/dev/a/y.py", rooms) == "제품 A"
    return 2


# ⚠ **아직 구현 안 된 명세를 재는 검사다.** planner `i18n-design-v1.md` §12
# (방 이름 다국어)가 확정됐고 검사는 먼저 써 뒀지만 구현은 내일 붙는다.
#
# **TESTS 에 섞어 두지 않는 이유**: 빨강 5건이 상시로 뜨면 다음 사람이 「원래 저렇다」로
# 읽고, 그 순간 이 검사 파일 전체가 신호를 잃는다. 거짓 빨강이 신호를 죽이는 것과
# 같은 형태다 — 대신 **[대기]로 따로 세어** 무엇이 남았는지가 보이게 한다.
#
# **내일 할 일**: 아래 다섯 줄을 TESTS 로 옮기면 그게 곧 빨강 기준선이다.
# 옛 코드 사본을 뜰 필요도 없다 — 지금 코드가 이미 옛 코드다.
PENDING = []


def t_state_carries_no_source_path(mod, tmp):
    """**`state.json` 어디에도 소스 경로가 없다.**

    종전엔 마스킹된 절대경로(`/home/▮/.claude/projects`)를 실었다. 라벨이 있으면
    화면에 안 뜨지만 **그건 설정에 의존하는 안전**이다 — 라벨을 안 단 설정에서는
    그 자리에 경로가 뜨고, 공개되면 **남의 경로**가 거기 뜬다.
    오늘 반출 범위에서 세운 원칙 그대로: **값을 아예 안 만들면 그 경로가 사라진다.**
    """
    root = os.path.join(tmp, "sp")
    r1 = session_root(os.path.join(root, "home1"), 1, tag=1)
    r2 = session_root(os.path.join(root, "home2"), 1, tag=2)
    fixture(root, rooms={"rooms": []},
            sources={"sources": [{"path": r1}, {"label": "둘", "path": r2}]})
    m = load(mod, root)
    rooms, team, cfg = m.load_config()
    scan = m.scan_sources(m.load_sources())
    scan["unread"] = ["/home/누군가/.claude/projects"]  # check-release:allow 가상 이름 — 가려지는지 재는 주입값
    st = m.build_state(rooms, team, {}, m.load_privacy(), scan=scan, cfg=cfg)
    blob = json.dumps({"s": st["sources"], "u": st["sources_unread"]}, ensure_ascii=False)
    for bad in ("/", "\\"):
        assert bad not in blob, "소스 쪽에 경로가 남았다: %s" % blob
    return 2


def t_console_works_without_labels(mod, tmp):
    """⚠ **라벨 없는 설정에서도 콘솔이 돈다.**

    화면에서 경로를 뺐더니 콘솔 조립이 그 값을 참조해 **라벨 없을 때만 터지는** 자리가
    생겼다 — 우리 설정엔 라벨이 있어 실측으로 안 걸렸다. **채널이 다르면 재료도 다르게
    집는다**: 콘솔은 운영자 것이라 마스킹된 경로를 그대로 쓴다.
    """
    root = os.path.join(tmp, "sc")
    r1 = session_root(os.path.join(root, "home1"), 1, tag=1)
    fixture(root, rooms={"rooms": []}, sources={"sources": [{"path": r1}]})
    m = load(mod, root)
    line = m.source_summary(m.scan_sources(m.load_sources()), m.load_privacy())
    assert "읽는 곳 1" in line, line
    assert "파일 1" in line, "콘솔이 셈을 안 말한다: %r" % (line,)
    return 1


def t_sources_still_distinguishable(mod, tmp):
    """⚠ 경로를 빼도 **두 줄이 구분돼야 한다** — 구분을 포기한 게 아니다.

    라벨이 없어도 `index`(설정 순서)로 갈리고, `kind` 로 **어떤 종류의 자리**인지는 말한다.
    """
    root = os.path.join(tmp, "sq")
    r1 = session_root(os.path.join(root, "home1"), 1, tag=1)
    r2 = session_root(os.path.join(root, "home2"), 1, tag=2)
    fixture(root, rooms={"rooms": []}, sources={"sources": [{"path": r1}, {"path": r2}]})
    m = load(mod, root)
    rows = m.source_rows(m.scan_sources(m.load_sources()), m.load_privacy())
    idx = [r["index"] for r in rows]
    assert idx == [1, 2], "설정 순서를 안 낸다: %r" % (idx,)
    assert all(r.get("kind") for r in rows), "종류를 안 낸다: %r" % (rows,)
    return len(rows)


def t_source_kind_is_a_key(mod, tmp):
    """`kind` 는 **키**다 — 「홈」·「Windows 홈」 같은 문구는 화면 몫이다."""
    m = load(mod, fixture(os.path.join(tmp, "sr"), rooms={"rooms": []}))
    # `home` 은 **돌리는 사람의 홈**이다. 남의 홈(`/home/다른사람`)은 `custom` 이다 —
    # 「내 자리인가」가 운영자에게 뜻이 있는 구분이라서다
    assert m.source_kind(os.path.expanduser("~/.claude/projects")) == "home"
    assert m.source_kind("/mnt/c/Users/x/.claude/projects") == "mounted"
    assert m.source_kind("/opt/somewhere/projects") == "custom"
    import re as _re
    for k in ("home", "mounted", "custom"):
        assert not _re.search("[가-힣]", k)
    return 3


def t_owner_source_is_operational_not_repo(mod, tmp):
    """오너 선언 정본은 **저장소 내용물이 아니라 운영 산출물**이다.

    `config/*.local.json`·`collector/out/**` 와 같은 층위 — 기본 경로가 `docs/` 가
    아니라 `config/` 의 gitignore 대상이라야 **공개판과 운영본이 파일 유무로 갈린다.**
    그 파일에는 실명·사내 도메인·토큰 언급이 문장으로 들어 있어서
    마스킹으로도 필드 분리로도 안전해지지 않는다(실측).
    """
    root = fixture(os.path.join(tmp, "ow"), rooms={"rooms": []})
    m = load(mod, root)
    assert m.OWNER_SRC.endswith(os.path.join("config", "pending-owner.local.json")), \
        "정본 기본 경로가 운영 자리가 아니다: %r" % (m.OWNER_SRC,)
    assert "docs" not in m.OWNER_SRC.split(os.sep), m.OWNER_SRC
    return 1


def t_owner_missing_stays_404(mod, tmp):
    """⚠ **파일이 없으면 404 그대로 둔다. 빈 목록을 지어내지 않는다.**

    화면은 **404 = 「선언 채널 없음」**과 **`{"items":[]}` = 「대기 0건」**을 이미 가른다.
    없는 파일에 빈 목록을 만들어 주면 **그 구분을 지운다** — 이 팀이 반복해 고친
    「없음 / 비어 있음 / 못 읽음」 뭉개기의 또 한 자리다.
    내 첫 안이 그 실수였고 화면 코드가 그걸 잡아 줬다.
    """
    root = fixture(os.path.join(tmp, "ox"), rooms={"rooms": []})
    m = load(mod, root)
    # ⚠ `OWNER_SRC` 는 **적재 시점**에 굳는다(모듈 상수). ROOT 를 갈아 끼워도 안 따라오므로
    # 고정물 자리로 직접 돌린다 — 안 그러면 운영 파일을 보고 헛돈다
    m.OWNER_SRC = os.path.join(root, "config", "pending-owner.local.json")
    assert not os.path.exists(m.OWNER_SRC), "고정물에 정본이 있으면 이 검사가 헛돈다"
    # 서빙 경로는 파일을 그대로 연다 — 없으면 OSError → 404. 지어내는 분기가 없어야 한다
    src = io.open(os.path.join(os.path.dirname(os.path.abspath(mod)), os.path.basename(mod)),
                  encoding="utf-8").read()
    assert '"items": []' not in src.split("def serve(")[-1], \
        "서빙 쪽에서 빈 목록을 지어내는 분기가 생겼다"
    return 1


TESTS = [
    ("객체 이름이 언어별로 실린다", "신규", t_object_name_carries_all_langs),
    ("모르는 이름 형태는 기동 거부", "신규", t_bad_name_shape_refuses),
    ("두 축이 같은 규칙", "신규", t_both_axes_same_rule),
    ("마스킹이 모든 언어 칸에 걸린다", "신규", t_masking_applies_to_every_lang),
    ("빠진 언어 칸은 경고", "신규", t_missing_lang_warns_not_fails),
    ("깨진 rooms.local.json → 파일·줄 말하고 종료", "신규", t_broken_rooms_json),
    ("깨진 privacy.json → 파일·줄 말하고 종료", "신규", t_broken_privacy_json),
    ("rooms 미설정 → 기동하고 「미설정」이라 말한다", "신규", t_rooms_unset),
    ("rooms 빈 목록 → 미설정과 갈린다", "신규", t_rooms_empty),
    ("오너 정본은 운영 자리에 있다", "신규", t_owner_source_is_operational_not_repo),
    ("정본이 없으면 404 를 지어내지 않는다", "회귀", t_owner_missing_stays_404),
    ("state 에 소스 경로가 없다", "신규", t_state_carries_no_source_path),
    ("라벨 없어도 콘솔이 돈다", "신규", t_console_works_without_labels),
    ("경로를 빼도 두 줄이 구분된다", "신규", t_sources_still_distinguishable),
    ("소스 종류는 키다", "신규", t_source_kind_is_a_key),
    ("소스 기본값 CLAUDE_CONFIG_DIR 우선", "신규", t_sources_default_env),
    ("소스 루트 목록 — 두 홈을 합쳐 읽는다", "신규", t_sources_two_roots),
    ("없는 루트 ↔ 있는데 0개를 갈라 말한다", "신규", t_sources_missing_vs_empty),
    ("소스 경로 자리표시자 → 종료", "신규", t_sources_placeholder),
    ("state.json 이 읽은 루트·파일 수를 낸다", "신규", t_state_reports_sources),
    ("루트 경로도 마스킹을 거친다", "신규", t_source_path_masked),
    ("두 홈이 화면에서 구분된다", "신규", t_two_roots_render_differently),
    ("설정을 고치면 재기동 없이 먹는다", "신규", t_reload_picks_up_edit),
    ("안 바뀌면 재파싱하지 않는다", "신규", t_reload_skips_unchanged),
    ("도는 중 깨진 설정 → 옛 것 유지 + 화면이 말한다", "신규", t_reload_broken_keeps_old),
    ("도는 중 privacy 제거 → 마스킹 유지(fail-closed)", "신규", t_reload_privacy_removed_stays_masked),
    ("문자열 이름은 의도지 폴백이 아니다", "신규", t_string_name_is_intent_not_fallback),
    ("기존 문자열 설정 불변", "회귀", t_existing_string_config_unbroken),
    ("임계값이 설정으로 바뀐다", "신규", t_thresholds_configurable),
    ("임계 기본값 180/3600·축 team", "신규", t_threshold_defaults),
    ("순서 뒤집힘은 기동 거부", "신규", t_threshold_order_is_hard_failure),
    ("값 크기는 검증 안 한다", "신규", t_threshold_size_not_validated),
    ("축 설정 한 줄로 전환된다", "신규", t_axis_switches_rooms),
    ("모르는 축은 기동 거부", "신규", t_bad_axis_refuses),
    ("상한은 경고이고 키로 낸다", "신규", t_limits_warn_not_fail),
    ("privacy.json 없음 → 여전히 기동 거부", "회귀", t_privacy_missing_still_exits),
    ("privacy 자리표시자 → 여전히 기동 거부", "회귀", t_placeholder_privacy_still_exits),
]


def main():
    mod = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py")
    mod = os.path.abspath(mod)
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-config-")
    ok = fail = 0
    rows = []
    try:
        for name, kind, fn in TESTS:
            try:
                n = fn(mod, tmp)
                # **측정 대상 수를 같이 찍는다.** 0을 통과로 읽는 것을 막는 최소
                # 방어다 — 대상이 0인데 「전원 통과」가 나온 사고가 있었다(dev)
                if n == 0:
                    raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
                rows.append(("PASS", kind, name, "" if n is None else "대상 %d" % n))
                ok += 1
            except (Exception, SystemExit) as e:
                # SystemExit 은 Exception 이 아니다 — 안 잡으면 **첫 기동 거부에서
                # 검사 전체가 죽고** 나머지가 안 돌아 「빨강 몇 건」을 못 센다
                rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))
                fail += 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-40s %s" % (st, kind, name, note if st == "PASS" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:160])
    new_fail = sum(1 for s, k, _, _ in rows if s == "FAIL" and k == "신규")
    for name, kind, _ in PENDING:
        print("  %-4s [%s] %s" % ("대기", kind, name))
    print("\n통과 %d / 실패 %d  (신규 실패 %d, 회귀 실패 %d)"
          % (ok, fail, new_fail, fail - new_fail)
          + ("  · 대기 %d (구현 대기 중인 명세)" % len(PENDING) if PENDING else ""))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
