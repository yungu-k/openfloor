# -*- coding: utf-8 -*-
"""무인 실행기 검사 — `docs/runner-spec-v1.md` §6 의 R1~R11 + 판정·제외 경계.

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
모듈 경로를 인자로 받는다 — 옛 사본(`git show e1c6aed:collector/collector.py`)과 수정본에 같은 검사를 돌린다.

    python3 verify-runner-v1.py [모듈경로]

이름은 **수집기 원본 경로로** 붙인다(`resolve_names` + `declared_names`, `main()` 과 같은 순서).
이름을 검사가 손으로 주면 「DECL_RE 를 통과한 실행기 이름이 사람이 된다」(R3)를 못 잰다.

R11 은 실제 트랜스크립트(10-16 14:37~14:44 `f889dc33`·`e679f927`)를 **임시 디렉터리에 복사해**
시각만 지금 쪽으로 옮겨 돌린다. 재료가 없는 기계에선 SKIP 으로 따로 센다 — 통과로 안 센다.
"""
import glob
import hashlib
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
_n = 0
REPLAY_SIDS = ("f889dc33", "e679f927")
REPLAY_ROOTS = [os.path.expanduser("~/.claude/projects")] + sorted(glob.glob("/mnt/*/Users/*/.claude/projects"))


class Skip(Exception):
    pass


def load(modpath, root):
    """원본을 그대로 적재하고 경로 상수만 임시 디렉터리로 돌린다(운영 out/ 무접촉)."""
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("probe_runner_%d" % _n, modpath)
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
    m.HOOKS_DIR = os.path.join(root, "out", "hooks")
    return m


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))


def iso_ago(sec):
    return (datetime.now(timezone.utc) - timedelta(seconds=sec)).isoformat().replace("+00:00", "Z")


def local_ago(sec):
    """결과 파일 `updated` 꼴 — 스크립트들은 tz 없는 지역 시각을 쓴다."""
    return (datetime.now() - timedelta(seconds=sec)).isoformat(timespec="seconds")


def fixture(root, name):
    root = os.path.join(root, name)
    cfg = os.path.join(root, "config")
    write(os.path.join(cfg, "rooms.local.json"), {"rooms": []})
    write(os.path.join(cfg, "team.json"), {"known": [], "pins": {}})
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    return root


def transcript(root, sid8, last_ago, start_ago=None, ep="sdk-cli", name=None, ended=False,
               stop="end_turn"):
    """세션 파일 하나 — 실제 `claude -p` 트랜스크립트의 머리 꼴을 따른다(10-16 `f889dc33` 실측):
    queue-operation(시각만) → [customTitle·agentName] → attachment(entrypoint) → 대화 줄.
    """
    start_ago = last_ago + 30 if start_ago is None else start_ago
    d = os.path.join(root, "projects", "-probe")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "%s-0000-0000-0000-000000000000.jsonl" % sid8)
    common = {"isSidechain": False, "cwd": "/tmp/probe", "sessionId": sid8}
    if ep is not None:
        common["entrypoint"] = ep
    rows = [{"type": "queue-operation", "operation": "enqueue", "timestamp": iso_ago(start_ago),
             "content": "x" * 4000}]                 # 첫 줄에 프롬프트 원문 — 실측 3KB+
    if name:
        rows.append({"type": "custom-title", "customTitle": name, "sessionId": sid8})
        rows.append({"type": "agent-name", "agentName": name, "sessionId": sid8})
    rows.append(dict(common, type="attachment", timestamp=iso_ago(start_ago), attachment={}))
    rows.append(dict(common, type="assistant", timestamp=iso_ago(max(last_ago, 0) + (1 if ended else 0)),
                     message={"role": "assistant", "stop_reason": "tool_use",
                              "content": [{"type": "tool_use", "name": "Read",
                                           "input": {"file_path": "/tmp/probe/x.py"}}]}))
    if ended:
        rows.append(dict(common, type="assistant", timestamp=iso_ago(last_ago),
                         message={"role": "assistant", "stop_reason": stop,
                                  "content": [{"type": "text", "text": "끝"}]}))
    with io.open(p, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    t = time.time() - last_ago
    os.utime(p, (t, t))
    return p


def registry(root, rows):
    write(os.path.join(root, "config", "runners.local.json"), rows)


def status_file(root, job, status, upd_ago):
    p = os.path.join(root, "status", job + ".json")
    write(p, {"status": status, "updated": local_ago(upd_ago)})
    return p


def state_of(m, root, teams=None):
    """원본 경로 그대로: 소스 스캔 → resolve_names → declared_names → build_state."""
    sources = [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    scan = m.scan_sources(sources)
    names = m.resolve_names(scan["files"], {})
    names.update(m.declared_names(scan["files"], names))
    team = {"known": [], "pins": {}, "_path": os.path.join(root, "config", "team.json"),
            "_teams": teams or [], "_unassigned": "미배정"}
    return m.build_state([], team, names, (["/home/testuser"], ["testuser"]), scan=scan, cfg={})


def guests(st):
    return [x["name"] for x in st["members"] if x.get("guest")]


def runners(st):
    # 옛 코드엔 이 칸이 없다 — KeyError 로 죽기보다 「없다」로 읽혀 단언이 빨강을 내게
    return st.get("runners", [])


def warn_codes(st):
    return [w["code"] for w in (st.get("config") or {}).get("warnings", [])]


TEAMS = [{"name": "품질", "members": ["QA"]}, {"name": "운영", "members": ["PM"]}]


# ── R1~R11 (명세 §6 표 그대로) ──────────────────────────────────

def t_r1_named_runner_in_owner_room(mod, tmp):
    """R1 · sdk-cli + run:QA/figma-sync, 나이 60초 → 품질 방에 「가동 figma-sync」 · guest 0."""
    root = fixture(tmp, "r1")
    transcript(root, "a1a1a1a1", 60, name="run:QA/figma-sync")
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), "실행기가 guest 로 섰다: %r" % guests(st)
    rs = runners(st)
    assert [(r["room"], r["verdict"], r["job"]) for r in rs] == [("품질", "running", "figma-sync")], rs
    return 1


def t_r2_unnamed_runner_room_unknown(mod, tmp):
    """R2 · sdk-cli 이름 없음, 나이 60초 → 방 미상 실행기 1 · guest 0."""
    root = fixture(tmp, "r2")
    transcript(root, "a2a2a2a2", 60)
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), "이름 없는 실행기가 guest 로 섰다: %r" % guests(st)
    rs = runners(st)
    assert [(r["room"], r["job"], r["verdict"]) for r in rs] == [(None, None, "running")], rs
    return 1


def t_r3_decl_passing_name_still_runner(mod, tmp):
    """R3 · sdk-cli + agentName: figma(DECL_RE 통과) → 실행기 · 사람 0.

    규약 대신 entrypoint 로 가른 이유를 지키는 검사 — 이름이 사람 꼴이어도 사람이 아니다.
    """
    root = fixture(tmp, "r3")
    transcript(root, "a3a3a3a3", 60, name="figma")
    st = state_of(load(mod, root), root, TEAMS)
    assert not st["members"], "실행기가 사람으로 섰다: %r" % [x["name"] for x in st["members"]]
    assert len(runners(st)) == 1, runners(st)
    return 1


def t_r4_cli_person_unchanged(mod, tmp):
    """R4 · cli + agentName: QA → 사람 QA (현행 그대로) · 실행기 0."""
    root = fixture(tmp, "r4")
    transcript(root, "a4a4a4a4", 60, ep="cli", name="QA")
    st = state_of(load(mod, root), root, TEAMS)
    assert [x["name"] for x in st["members"]] == ["QA"], st["members"]
    assert st["members"][0]["room"] == "품질", st["members"][0]["room"]
    assert not runners(st), runners(st)
    return 1


def t_r5_unknown_entrypoint_warns(mod, tmp):
    """R5 · entrypoint "vscode"(모르는 값) → 사람으로 그림 + 경고 entrypoint_unknown."""
    root = fixture(tmp, "r5")
    transcript(root, "a5a5a5a5", 60, ep="vscode", name="QA")
    st = state_of(load(mod, root), root, TEAMS)
    assert [x["name"] for x in st["members"]] == ["QA"], st["members"]
    assert "entrypoint_unknown" in warn_codes(st), warn_codes(st)
    return 1


def t_r6_status_failed_after_start(mod, tmp):
    """R6 · R1 + 결과 파일 failed(updated 가 시작 이후) → 「실패」."""
    root = fixture(tmp, "r6")
    transcript(root, "a6a6a6a6", 60, start_ago=300, name="run:QA/figma-sync")
    registry(root, {"QA/figma-sync": {"status": status_file(root, "figma", "failed", 30),
                                      "timeout_sec": 2400}})
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), guests(st)
    assert [r["verdict"] for r in runners(st)] == ["failed"], runners(st)
    return 1


def t_r7_old_status_not_applied(mod, tmp):
    """R7 · R1 + 결과 파일 failed(updated 가 시작 **이전**) → 「가동」 — 옛 결과로 덮지 않는다."""
    root = fixture(tmp, "r7")
    transcript(root, "a7a7a7a7", 60, start_ago=300, name="run:QA/figma-sync")
    registry(root, {"QA/figma-sync": {"status": status_file(root, "figma", "failed", 900),
                                      "timeout_sec": 2400}})
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), guests(st)
    assert [r["verdict"] for r in runners(st)] == ["running"], runners(st)
    return 1


def t_r8_no_end_past_timeout_is_cut(mod, tmp):
    """R8 · 끝 표시 없음, 나이 > timeout_sec → 「끊김」. 레지스트리 timeout 과 기본값 3600 둘 다."""
    root = fixture(tmp, "r8")
    transcript(root, "a8a8a8a8", 1000, name="run:PM/daily-report")       # timeout 900
    transcript(root, "b8b8b8b8", 4000)                                   # 이름 없음 → 3600
    transcript(root, "c8c8c8c8", 1000)                                   # 이름 없음, 3600 미만 → 가동
    registry(root, {"PM/daily-report": {"timeout_sec": 900}})
    st = state_of(load(mod, root), root, TEAMS)
    got = sorted((r["job"] or "?", r["verdict"]) for r in runners(st))
    assert got == [("?", "cut"), ("?", "running"), ("daily-report", "cut")], got
    return 3


def t_r9_running_status_without_transcript_is_dead(mod, tmp):
    """R9 · 결과 파일 running, 트랜스크립트 없음, updated 가 timeout 보다 오래 → 「죽음」."""
    root = fixture(tmp, "r9")
    registry(root, {"PM/daily-report": {"status": status_file(root, "pm", "running", 2000),
                                        "timeout_sec": 900}})
    os.makedirs(os.path.join(root, "projects", "-probe"), exist_ok=True)
    st = state_of(load(mod, root), root, TEAMS)
    assert [(r["room"], r["job"], r["verdict"]) for r in runners(st)] == [("운영", "daily-report", "dead")], \
        runners(st)
    return 1


def t_r10_team_json_untouched(mod, tmp):
    """R10 · 실행기를 돌린 뒤 team.json 이 그대로.

    ⚠ 명세 표는 R1 픽스처로 적었지만 **R1 은 옛 코드에서도 초록**이다 — `run:` 이름을 DECL_RE 가 버려
    guest 가 되고, guest 는 슬롯을 안 받는다. 옛 코드가 실제로 더럽히는 건 **DECL_RE 를 통과하는 이름**
    (R3 꼴)이다. 그래서 R3 픽스처로 잰다. `git status` 대신 임시 team.json 의 md5 로 잰다(같은 사실).
    """
    root = fixture(tmp, "r10")
    transcript(root, "aaaa1010", 60, name="figma")
    tj = os.path.join(root, "config", "team.json")
    before = hashlib.md5(open(tj, "rb").read()).hexdigest()
    state_of(load(mod, root), root, TEAMS)
    after = hashlib.md5(open(tj, "rb").read()).hexdigest()
    assert before == after, "실행기 때문에 team.json 이 바뀌었다: %s → %s" % (before, after)
    return 1


def _find_replay():
    found = {}
    for r in REPLAY_ROOTS:
        for sid in REPLAY_SIDS:
            for p in glob.glob(os.path.join(r, "*", sid + "-*.jsonl")):
                found.setdefault(sid, p)
    return found


def t_r11_replay_real_runs(mod, tmp):
    """R11 · 실제 데이터 재생: 10-16 14:37~14:44 `f889dc33`·`e679f927` → guest 0 · 방 미상 실행기 2.

    시각을 **통째로 옮긴다**(마지막 활동이 2분 전이 되게, 간격 보존). 안 옮기면 15:44 뒤엔 옛 코드도
    guest 를 퇴근으로 빼서 초록이 된다 — 시계에 기댄 검사는 저절로 초록이 된다.
    """
    found = _find_replay()
    if len(found) < 2:
        raise Skip("재료 없음 — %s 중 %d개만 찾았다" % ("·".join(REPLAY_SIDS), len(found)))
    root = fixture(tmp, "r11")
    d = os.path.join(root, "projects", "-replay")
    os.makedirs(d)
    for sid, src in found.items():
        rows = [json.loads(l) for l in io.open(src, encoding="utf-8", errors="replace") if l.strip()]
        last = max(datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00")).timestamp()
                   for r in rows if r.get("timestamp"))
        shift = (time.time() - 120) - last
        dst = os.path.join(d, os.path.basename(src))
        with io.open(dst, "w", encoding="utf-8") as f:
            for r in rows:
                if r.get("timestamp"):
                    t = datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00")).timestamp() + shift
                    r["timestamp"] = datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        os.utime(dst, (time.time() - 120, time.time() - 120))
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), "오늘의 두 실행이 guest 로 섰다: %r" % guests(st)
    rs = runners(st)
    assert len(rs) == 2 and all(r["room"] is None and r["job"] is None for r in rs), rs
    return 2


# ── 판정·제외 경계 (명세 §3·§4·§6) ──────────────────────────────

def t_ok_is_ended_not_success(mod, tmp):
    """결과 파일 ok·active → 낱말은 「끝남」(ended). 「완료·성공·ok」 낱말은 안 만든다(§3-2)."""
    root = fixture(tmp, "ok")
    transcript(root, "a0000001", 60, start_ago=300, name="run:QA/figma-sync", ended=True)
    transcript(root, "a0000002", 60, start_ago=300, name="run:PM/daily-report", ended=True,
               stop="stop_sequence")
    registry(root, {"QA/figma-sync": {"status": status_file(root, "figma", "ok", 30)},
                    "PM/daily-report": {"status": status_file(root, "pm", "active", 30)}})
    st = state_of(load(mod, root), root, TEAMS)
    assert not guests(st), guests(st)
    got = sorted((r["job"], r["verdict"]) for r in runners(st))
    assert got == [("daily-report", "ended"), ("figma-sync", "ended")], got
    return 2


def t_held_and_unknown_status(mod, tmp):
    """held → 「보류」 · 모르는 status 값 → 「끝남」 + runner_status_unknown."""
    root = fixture(tmp, "held")
    transcript(root, "a0000003", 60, start_ago=300, name="run:QA/scenario-sync", ended=True)
    transcript(root, "a0000004", 60, start_ago=300, name="run:QA/figma-sync", ended=True)
    registry(root, {"QA/scenario-sync": {"status": status_file(root, "sc", "held", 30)},
                    "QA/figma-sync": {"status": status_file(root, "fg", "weird", 30)}})
    st = state_of(load(mod, root), root, TEAMS)
    got = sorted((r["job"], r["verdict"]) for r in runners(st))
    assert got == [("figma-sync", "ended"), ("scenario-sync", "held")], got
    assert "runner_status_unknown" in warn_codes(st), warn_codes(st)
    return 2


def t_ended_kept_ten_minutes(mod, tmp):
    """끝남은 끝난 뒤 10분만 · 끊김은 10분이 지나도 남는다(§5-3)."""
    root = fixture(tmp, "keep")
    transcript(root, "a0000005", 300, name="run:QA/figma-sync", ended=True)       # 5분 전 끝남 → 남음
    transcript(root, "a0000006", 660, name="run:QA/scenario-sync", ended=True)    # 11분 전 끝남 → 사라짐
    transcript(root, "a0000007", 4000)                                            # 끊김 → 남음
    st = state_of(load(mod, root), root, TEAMS)
    got = sorted((r["job"] or "?", r["verdict"]) for r in runners(st))
    assert got == [("?", "cut"), ("figma-sync", "ended")], got
    return 3


def t_same_job_concurrent_is_one_row(mod, tmp):
    """같은 작업 둘이 동시에 → 한 줄 n=2 (「×2」). 다음 실행이 앞 실행의 실패를 갈아 끼운다."""
    root = fixture(tmp, "x2")
    transcript(root, "a0000008", 30, start_ago=200, name="run:QA/figma-sync")
    transcript(root, "a0000009", 20, start_ago=100, name="run:QA/figma-sync")
    transcript(root, "a0000010", 5000, start_ago=5100, name="run:PM/daily-report")   # 옛 실행 끊김
    transcript(root, "a0000011", 60, start_ago=90, name="run:PM/daily-report", ended=True)  # 다음 실행
    st = state_of(load(mod, root), root, TEAMS)
    got = sorted((r["job"], r["verdict"], r["n"]) for r in runners(st))
    assert got == [("daily-report", "ended", 1), ("figma-sync", "running", 2)], got
    return 2


def t_runner_not_in_names_cache(mod, tmp):
    """§6-4 · 실행기 sid 는 names.json 캐시에 안 들어간다 — DECL_RE 통과 이름(R3 꼴)이어도."""
    root = fixture(tmp, "nc")
    transcript(root, "a0000012", 60, name="figma")
    transcript(root, "a0000013", 60, ep="cli", name="QA")
    m = load(mod, root)
    state_of(m, root, TEAMS)
    cache = json.load(io.open(os.path.join(root, "collector", "out", "names.json"), encoding="utf-8"))
    assert "a0000012" not in cache, "실행기가 이름 캐시에 들어갔다: %r" % cache
    assert cache.get("a0000013") == "QA", cache        # 사람은 그대로 — 캐시를 통째로 끈 게 아니다
    return 2


def t_runner_not_in_counts_or_events(mod, tmp):
    """§6-1·5·6 · 사람 수·이벤트 행에 실행기가 없다. 사람 한 명과 같이 둔다(0 이 무정보가 안 되게)."""
    root = fixture(tmp, "ev")
    transcript(root, "a0000014", 60, name="run:QA/figma-sync")
    transcript(root, "a0000015", 60, ep="cli", name="QA")
    m = load(mod, root)
    st = state_of(m, root, TEAMS)
    assert sum(st["counts"].values()) == 1, st["counts"]
    m._PREV_MEMBERS = {"QA": {"room": "품질", "act": "explore", "status": "working", "blocked": False}}
    m._BASELINE_DONE = True
    evs = m.diff_events(st["members"])
    who = {e["who"] for e in evs}
    assert who <= {"QA"}, "실행기가 이벤트에 들어갔다: %r" % who
    return 1


def t_decl_re_still_rejects_run(mod, tmp):
    """[회귀] DECL_RE 는 안 넓혔다 — `run:` 이 사람 이름 검사를 못 통과하는 게 두 번째 방어선(§2-2)."""
    m = load(mod, fixture(tmp, "re"))
    assert m.DECL_RE.match("run:QA/figma-sync") is None
    assert m.DECL_RE.match("QA") is not None
    return 2


def t_owner_not_in_teams_is_unknown_room(mod, tmp):
    """편성에 없는 소유 → 방 미상(None). 「미배정」 방에 세우지 않는다 — 소유를 잘못 적은 호출이 드러나게."""
    root = fixture(tmp, "own")
    transcript(root, "a0000016", 60, name="run:Nobody/figma-sync")
    st = state_of(load(mod, root), root, TEAMS)
    assert [(r["room"], r["owner"]) for r in runners(st)] == [(None, "Nobody")], runners(st)
    return 1


def t_registry_placeholder_refused(mod, tmp):
    """예시를 복사만 한 레지스트리(`<you>`)는 고장이다 — 「결과 파일 없음」으로 조용히 물러서지 않는다."""
    root = fixture(tmp, "ph")
    m = load(mod, root)
    if not hasattr(m, "_load_runners"):
        raise AssertionError("레지스트리 로더가 없다")
    registry(root, {"QA/figma-sync": {"status": "/home/<you>/x/status.json"}})
    try:
        m._load_runners()
    except m.ConfigError as e:
        assert "자리표시자" in str(e), str(e)
        return 1
    raise AssertionError("자리표시자 레지스트리를 받아들였다")


def t_example_registry_loads_after_fill(mod, tmp):
    """`runners.example.json` 은 그대로 복사하면 거부되고, 자리표시자를 채우면 읽힌다."""
    src = os.path.join(os.path.dirname(HERE), "config", "runners.example.json")
    raw = io.open(src, encoding="utf-8").read()
    root = fixture(tmp, "ex")
    m = load(mod, root)
    write(os.path.join(root, "config", "runners.local.json"), raw)
    try:
        m._load_runners()
        raise AssertionError("예시 그대로가 통과했다 — 복사만 한 사람은 설정이 먹은 줄 안다")
    except m.ConfigError:
        pass
    write(os.path.join(root, "config", "runners.local.json"), raw.replace("<you>", "testuser"))
    reg = m._load_runners()
    assert reg and all(v["status"] for v in reg.values()), reg
    return len(reg)


TESTS = [
    ("R1 이름 붙은 실행기는 소유 방에 「가동」", "신규", t_r1_named_runner_in_owner_room),
    ("R2 이름 없는 실행기는 방 미상", "신규", t_r2_unnamed_runner_room_unknown),
    ("R3 사람 꼴 이름이어도 실행기", "신규", t_r3_decl_passing_name_still_runner),
    ("R4 cli 팀원은 그대로", "회귀", t_r4_cli_person_unchanged),
    ("R5 모르는 entrypoint 는 경고", "신규", t_r5_unknown_entrypoint_warns),
    ("R6 시작 뒤 failed → 실패", "신규", t_r6_status_failed_after_start),
    ("R7 시작 전 결과는 안 쓴다", "신규", t_r7_old_status_not_applied),
    ("R8 끝 없음 + timeout 초과 → 끊김", "신규", t_r8_no_end_past_timeout_is_cut),
    ("R9 running 결과만 남음 → 죽음", "신규", t_r9_running_status_without_transcript_is_dead),
    ("R10 team.json 안 건드린다", "신규", t_r10_team_json_untouched),
    ("R11 10-16 실제 두 실행 재생", "신규", t_r11_replay_real_runs),
    ("ok·active 는 「끝남」", "신규", t_ok_is_ended_not_success),
    ("held → 보류 · 모르는 값 경고", "신규", t_held_and_unknown_status),
    ("끝남 10분 · 끊김은 남는다", "신규", t_ended_kept_ten_minutes),
    ("같은 작업 동시 둘 = 한 줄 ×2", "신규", t_same_job_concurrent_is_one_row),
    ("실행기는 names.json 에 없다", "신규", t_runner_not_in_names_cache),
    ("실행기는 사람 수·이벤트에 없다", "신규", t_runner_not_in_counts_or_events),
    ("DECL_RE 는 run: 을 여전히 거부", "회귀", t_decl_re_still_rejects_run),
    ("편성에 없는 소유는 방 미상", "신규", t_owner_not_in_teams_is_unknown_room),
    ("자리표시자 레지스트리 거부", "신규", t_registry_placeholder_refused),
    ("예시 레지스트리: 그대로 거부·채우면 읽힘", "신규", t_example_registry_loads_after_fill),
]


def main():
    mod = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    tmp = tempfile.mkdtemp(prefix="verify-runner-")
    rows = []
    t0 = time.time()
    try:
        for name, kind, fn in TESTS:
            try:
                n = fn(mod, tmp)
                if n == 0:
                    raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
                rows.append(("PASS", kind, name, "대상 %d" % n))
            except Skip as e:
                rows.append(("SKIP", kind, name, str(e)))
            except (Exception, SystemExit) as e:
                rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-36s %s" % (st, kind, name, note if st != "FAIL" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:200])
    fail = sum(1 for r in rows if r[0] == "FAIL")
    skip = sum(1 for r in rows if r[0] == "SKIP")
    new_fail = sum(1 for r in rows if r[0] == "FAIL" and r[1] == "신규")
    print("\n통과 %d / 실패 %d / 건너뜀 %d  (신규 실패 %d, 회귀 실패 %d)  %.1fs"
          % (len(rows) - fail - skip, fail, skip, new_fail, fail - new_fail, time.time() - t0))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
