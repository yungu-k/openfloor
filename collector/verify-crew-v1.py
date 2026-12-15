# -*- coding: utf-8 -*-
"""서브에이전트(팀원) 수집 검사 — `docs/design/floor3d/crew-v1.md` §수집기 계약.

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
모듈 경로를 인자로 받는다 — 팀원 칸이 없는 옛 판(`git show d8427ec:collector/collector.py`)과 수정본에
같은 검사를 돌린다.

    python3 verify-crew-v1.py [모듈경로] [--baseline 옛모듈경로] [--mutants]

- C24~C32 는 **팀원 기다림**(`crew_wait`, 오너 11-06): 팀장 자신이 차례·유휴·퇴근이어도 일하는 팀원이 있으면 crew_wait,
  권한 승인 대기(훅 permission)만 waiting 그대로, 일하는 팀원이 있으면 퇴근으로 안 친다(퇴근 guest 도 안 버린다).
  옛 판(24ed67c)에 돌려 빨강을 확인한다.
- `--mutants` 는 수정본을 한 군데씩 틀리게 만든 판(MUTANTS)마다 전체를 돌려 **기대한 검사가 빨강인지** 본다.
- **합성 소스 루트만** 쓴다(임시 디렉터리). 실데이터 0 · 실명 0 — 마스크 단어는 `testuser` 하나다.
- 이름은 수집기 원본 경로로 붙인다(`resolve_names` + `declared_names`, `main()` 과 같은 순서).
- C23 「팀장 칸은 안 바뀐다」는 **팀원 칸이 없는 판**을 기준선으로 같은 픽스처를 돌려 맞댄다(crew_wait 팀장만
  status·퇴근이던 팀장의 room 이 다르고, 기준선이 버린 퇴근 guest 가 crew_wait 로 더해질 수 있다 — `_c23_compare`). 기준선은
  `--baseline` 이 없으면 `git show d8427ec:collector/collector.py`(팀원 칸 직전 커밋)로 뜬다. 못 뜨면
  SKIP 으로 따로 센다 — 통과로 안 센다. 기준선을 HEAD 로 잡지 않는 이유: 이 판이 커밋되면 HEAD 가 곧
  수정본이라 자기 자신과 맞대는 검사가 되고, 그건 저절로 초록이다.
- 「사람 집계 밖」 검사(C12·C13)는 **팀원이 실제로 있었다**를 먼저 단언한다 — 팀원이 0명이면 어떤 판도
  「집계가 안 바뀌었다」를 통과한다(빈 집합의 집계가 통과 방향이다).
"""
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
BASELINE_REF = "d8427ec"        # 팀원 칸 직전 커밋(dev/office3d) — 「안 바뀐다」의 기준선
PRIV = (["/home/testuser"], ["testuser"])
TEAMS = [{"name": "품질", "members": ["QA"]}, {"name": "운영", "members": ["PM"]}]
_n = 0


class Skip(Exception):
    pass


def load(modpath, root, tag="a"):
    """원본을 그대로 적재하고 경로 상수만 임시 디렉터리로 돌린다(운영 out/ 무접촉).

    `tag` 마다 out 자리를 가른다 — 같은 픽스처에 두 판을 돌릴 때 앞 판이 쓴 이름 캐시·방 이력을 뒤 판이
    읽으면 「같은 입력」이 아니게 된다. ROOT 는 그대로(저장소 안팎 판정의 기준점)."""
    global _n
    _n += 1
    spec = importlib.util.spec_from_file_location("probe_crew_%d" % _n, modpath)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.ROOT = root
    m.HERE = os.path.join(root, "collector-" + tag)
    out = os.path.join(m.HERE, "out")
    for k, rel in (("OUT", "state.json"), ("EVENTS", "events.jsonl"),
                   ("PREV_SNAP", "prev.json"), ("ROOM_SNAP", "rooms.json")):
        setattr(m, k, os.path.join(out, rel))
    m._PREV_MEMBERS, m._ROOM_STATE, m._ROOM_LEAD, m._MEET_STATE = {}, {}, {}, {}
    m._ROOM_MISS = {}
    m._OFFICE = None
    m.ROOM_HITS = os.path.join(out, "room-hits.json")
    m._ROOM_HITS = m._load_room_hits() if hasattr(m, "_load_room_hits") else {}
    m.HOOKS_DIR = os.path.join(out, "hooks")
    return m


def write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))


def iso_ago(sec, base=None):
    t = (base if base is not None else time.time()) - sec
    return datetime.fromtimestamp(t, timezone.utc).isoformat().replace("+00:00", "Z")


def fixture(tmp, name):
    root = os.path.join(tmp, name)
    cfg = os.path.join(root, "config")
    write(os.path.join(cfg, "team.json"), {"known": [], "pins": {}})
    write(os.path.join(cfg, "privacy.json"),
          {"home_prefixes": ["/home/testuser"], "mask_words": ["testuser"]})
    os.makedirs(os.path.join(root, "projects", "-probe"), exist_ok=True)
    return root


def _rows_out(path, rows, mtime_ago):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    t = time.time() - mtime_ago
    os.utime(path, (t, t))


def _tool_rows(common, tools, start_ago, last_ago):
    rows = []
    for i, (tool, inp) in enumerate(tools):
        ago = start_ago - (start_ago - last_ago) * (i + 1) / float(len(tools))
        rows.append(dict(common, type="assistant", timestamp=iso_ago(ago),
                         message={"role": "assistant", "stop_reason": "tool_use",
                                  "content": [{"type": "tool_use", "name": tool, "input": inp}]}))
    return rows


def lead(root, sid8, last_ago, name=None, tools=None, start_ago=None, ended=False):
    """세션(팀장) 트랜스크립트 — 대화형(`entrypoint: cli`) 머리 꼴. 이름은 머리 `agentName` 으로 선언한다."""
    sid_full = "%s-0000-4000-8000-000000000000" % sid8
    start_ago = last_ago + 60 if start_ago is None else start_ago
    p = os.path.join(root, "projects", "-probe", sid_full + ".jsonl")
    common = {"isSidechain": False, "cwd": root, "sessionId": sid_full, "entrypoint": "cli"}
    rows = []
    if name:
        rows.append({"type": "agent-name", "agentName": name, "sessionId": sid_full})
    rows.append(dict(common, type="user", timestamp=iso_ago(start_ago),
                     message={"role": "user", "content": "시작"}))
    rows += _tool_rows(common, tools or [("Read", {"file_path": os.path.join(root, "collector", "a.py")})],
                       start_ago, last_ago)
    if ended:
        rows.append(dict(common, type="assistant", timestamp=iso_ago(last_ago),
                         message={"role": "assistant", "stop_reason": "end_turn",
                                  "content": [{"type": "text", "text": "끝"}]}))
    _rows_out(p, rows, last_ago)
    return p


DEFAULT_META = {"agentType": "general-purpose", "description": "probe task", "toolUseId": "toolu_probe",
                "spawnDepth": 1, "requestShape": "background", "requestNonInteractive": True}


def crew(lead_path, aid, last_ago, start_ago=None, tools=None, meta=None, sub=(), blob=False,
         pad_bytes=0, mtime_ago=None):
    """서브에이전트 jsonl + meta. 활동 줄은 전부 `isSidechain:true` — 실제 파일 꼴(2.1.31x 실측)을 따른다.

    `meta=False` 면 meta 를 안 쓴다. `blob=True` 면 끝에 `api-request-blob` 줄(시각·isSidechain 없음,
    **지난 대화의 tool_use** 를 싣는다)을 붙인다. `mtime_ago` 를 주면 마지막 활동과 따로 mtime 을 놓는다
    (메타 줄이 mtime 만 올리는 경우)."""
    root = os.path.dirname(os.path.dirname(os.path.dirname(lead_path)))
    base = os.path.join(os.path.dirname(lead_path), os.path.basename(lead_path)[:-6], "subagents", *sub)
    start_ago = last_ago + 60 if start_ago is None else start_ago
    p = os.path.join(base, "agent-%s.jsonl" % aid)
    if meta is not False:
        mp = os.path.join(base, "agent-%s.meta.json" % aid)
        write(mp, dict(DEFAULT_META, **(meta or {})))
        t = time.time() - start_ago
        os.utime(mp, (t, t))
    sid_full = os.path.basename(lead_path)[:-6]
    common = {"isSidechain": True, "agentId": aid, "cwd": root, "sessionId": sid_full, "entrypoint": "cli"}
    rows = [dict(common, type="user", timestamp=iso_ago(start_ago),
                 message={"role": "user", "content": "일을 맡긴다"})]
    for _ in range(pad_bytes // 1100):
        rows.append(dict(common, type="assistant", timestamp=iso_ago(start_ago - 1),
                         message={"role": "assistant", "stop_reason": "tool_use",
                                  "content": [{"type": "text", "text": "x" * 1000}]}))
    rows += _tool_rows(common, tools or [("Edit", {"file_path": os.path.join(root, "collector", "x.py")})],
                       start_ago, last_ago)
    if blob:
        rows.append({"type": "api-request-blob", "sessionId": sid_full, "agentId": aid, "hash": "h",
                     "message": {"role": "user", "content": [
                         {"type": "tool_use", "name": "WebSearch", "input": {"query": "옛 검색"}},
                         {"type": "text", "text": "옛 대화"}]}})
    _rows_out(p, rows, last_ago if mtime_ago is None else mtime_ago)
    return p


def key_of(aid):
    return hashlib.sha1(aid.encode("utf-8")).hexdigest()[:6]


def hook_file(m, lead_path, event, message="", ago=5):
    """훅 기록 한 줄 — `hook-log.py` 가 쓰는 꼴(이벤트 이름·session_id·message·ts). 판(모듈)마다 out 자리가
    갈리므로(load 의 tag) **그 판의** HOOKS_DIR 에 쓴다 — 한 판에만 쓰면 두 판이 다른 입력을 본다."""
    sid_full = os.path.basename(lead_path)[:-6]
    write(os.path.join(m.HOOKS_DIR, sid_full + ".jsonl"),
          json.dumps({"hook_event_name": event, "session_id": sid_full, "message": message,
                      "ts": iso_ago(ago)}, ensure_ascii=False) + "\n")


def state_of(m, root, teams=None, rooms=None):
    """원본 경로 그대로: 소스 스캔 → resolve_names → declared_names → build_state."""
    sources = [{"label": "", "path": os.path.join(root, "projects"), "configured": True}]
    scan = m.scan_sources(sources)
    names = m.resolve_names(scan["files"], {})
    names.update(m.declared_names(scan["files"], names))
    team = {"known": [], "pins": {}, "_path": os.path.join(root, "config", "team.json"),
            "_teams": teams or [], "_unassigned": "미배정"}
    return m.build_state(rooms or [], team, names, PRIV, scan=scan, cfg={}, runners={})


def member(st, name):
    hit = [x for x in st["members"] if x["name"] == name]
    assert hit, "%s 가 명단에 없다: %r" % (name, [x["name"] for x in st["members"]])
    return hit[0]


def crew_keys(mem):
    # 옛 판엔 칸이 없다 — KeyError 로 죽기보다 단언이 빨강을 내게 「없음」으로 읽는다
    return [c["key"] for c in mem.get("crew", [])]


def in_repo(root, *p):
    return os.path.join(root, *p)


# ── C1~C23 ──────────────────────────────────────────────────────

def t_c1_finished_excluded(mod, tmp):
    """C1 · meta finished:true → 안 싣는다(활동이 30초 전이어도). 같은 팀장의 도는 팀원은 싣는다(0 이 무정보가 안 되게)."""
    root = fixture(tmp, "c1")
    lp = lead(root, "c1c1c1c1", 20, name="QA")
    crew(lp, "a1done", 30, meta={"finished": True})
    crew(lp, "a1run", 30)
    mem = member(state_of(load(mod, root), root), "QA")
    assert crew_keys(mem) == [key_of("a1run")], crew_keys(mem)
    return 2


def t_c2_running_fields(mod, tmp):
    """C2 · 도는 팀원 하나 — 키·종류·설명·bg·상태·활동 칸·시각 칸이 계약 그대로."""
    root = fixture(tmp, "c2")
    lp = lead(root, "c2c2c2c2", 20, name="QA")
    crew(lp, "a2run", 20, start_ago=120, meta={"description": "build models"})
    mem = member(state_of(load(mod, root), root), "QA")
    assert mem.get("crew_more") == 0, mem.get("crew_more")
    got = mem.get("crew") or []
    assert len(got) == 1, got
    c = got[0]
    want_keys = ["key", "kind", "fork", "desc", "bg", "status", "act", "motion", "verb", "target",
                 "act_target", "target_scope", "started_at", "last_seen", "age_sec"]
    assert sorted(c) == sorted(want_keys), "칸이 계약과 다르다: %r" % sorted(c)
    assert (c["kind"], c["fork"], c["desc"], c["bg"]) == ("general-purpose", False, "build models", True), c
    assert (c["status"], c["act"], c["motion"], c["verb"], c["target_scope"]) == \
        ("working", "code", "type", "edit", "in"), c
    assert c["target"].endswith("collector/x.py") and c["act_target"].endswith("collector/x.py"), c
    assert 15 <= c["age_sec"] <= 40, c["age_sec"]
    start = datetime.fromisoformat(c["started_at"].replace("Z", "+00:00")).timestamp()
    assert abs((time.time() - start) - 120) < 20, "started_at 이 첫 활동 줄이 아니다: %r" % c["started_at"]
    assert c["last_seen"] and c["last_seen"] != c["started_at"], c
    return len(want_keys)


def t_c3_same_function_as_lead(mod, tmp):
    """C3 · 같은 호출 묶음이면 팀장과 팀원의 활동 칸이 같다 — 「같은 함수로 만든다」를 결과로 잰다."""
    root = fixture(tmp, "c3")
    tools = [("Read", {"file_path": in_repo(root, "docs", "a.md")}),
             ("Bash", {"command": "cd %s && pytest tests/test_x.py" % root}),
             ("Edit", {"file_path": in_repo(root, "docs", "guide.md")})]
    lp = lead(root, "c3c3c3c3", 25, name="QA", tools=tools, start_ago=90)
    crew(lp, "a3same", 25, start_ago=90, tools=tools)
    mem = member(state_of(load(mod, root), root), "QA")
    got = mem.get("crew") or []
    assert len(got) == 1, got
    fields = ("act", "motion", "verb", "target", "act_target", "target_scope")
    a = {k: mem[k] for k in fields}
    b = {k: got[0][k] for k in fields}
    assert a == b, "팀장 %r != 팀원 %r" % (a, b)
    assert a["act"] == "doc", a          # 픽스처가 「문서 편집」을 실제로 만들었나(빈 값끼리 같음이 아니게)
    return len(fields)


def t_c4_no_finished_but_stale(mod, tmp):
    """C4 · finished 키 없음 + 오래 조용 → 제외. mtime 만 새것(메타 줄)이어도 마지막 **활동**이 오래면 제외."""
    root = fixture(tmp, "c4")
    lp = lead(root, "c4c4c4c4", 20, name="QA")
    crew(lp, "a4old", 1000)                          # 활동·mtime 둘 다 1000초 전
    crew(lp, "a4meta", 1000, mtime_ago=0)            # 활동 1000초 전, mtime 은 지금
    crew(lp, "a4live", 60)
    mem = member(state_of(load(mod, root), root), "QA")
    assert crew_keys(mem) == [key_of("a4live")], crew_keys(mem)
    return 3


def t_c5_idle_status(mod, tmp):
    """C5 · 마지막 활동 400초 전(work_sec 180 < 400 < 900) → 싣되 status idle."""
    root = fixture(tmp, "c5")
    lp = lead(root, "c5c5c5c5", 20, name="QA")
    crew(lp, "a5idle", 400)
    mem = member(state_of(load(mod, root), root), "QA")
    assert [(c["key"], c["status"]) for c in mem.get("crew", [])] == [(key_of("a5idle"), "idle")], mem.get("crew")
    return 1


def t_c6_lead_offline(mod, tmp):
    """C6 · 팀장 퇴근(offline) + **도는 팀원 없음**(끝난 팀원·멈춘 팀원뿐) → crew [] · crew_more 0.

    (11-06 판 전엔 「도는 팀원이 있어도 []」였다. 오너 결정으로 도는 팀원이 있으면 퇴근이 아니다 → C26.
     QA 2차 N1 뒤로 「도는」= 끝나지 않았고 crew_stale_sec 안 — 조용한(400초) 팀원도 돈다 → C24·C27)"""
    root = fixture(tmp, "c6")
    lp = lead(root, "c6c6c6c6", 5000, name="QA")
    crew(lp, "a6done", 30, meta={"finished": True})      # 끝난 팀원
    crew(lp, "a6stale", 2000)                             # 멈춘 팀원(crew_stale_sec 900 밖)
    mem = member(state_of(load(mod, root), root), "QA")
    assert mem["status"] == "offline", mem["status"]
    assert mem.get("crew") == [] and mem.get("crew_more") == 0, (mem.get("crew"), mem.get("crew_more"))
    return 1


def t_c7_keys_always_present(mod, tmp):
    """C7 · subagents 폴더 없음·빈 폴더·guest·퇴근 — 모두 `crew: []`, `crew_more: 0` 키가 있다."""
    root = fixture(tmp, "c7")
    lead(root, "c7a7a7a7", 20, name="QA")                                  # 폴더 없음
    lp = lead(root, "c7b7b7b7", 20, name="PM")
    os.makedirs(os.path.join(os.path.dirname(lp), os.path.basename(lp)[:-6], "subagents"))   # 빈 폴더
    lead(root, "c7c7c7c7", 20)                                             # guest
    lead(root, "c7d7d7d7", 5000, name="Dev")                               # 퇴근
    st = state_of(load(mod, root), root)
    assert len(st["members"]) == 4, [x["name"] for x in st["members"]]
    bad = [(x["name"], x.get("crew", "없음"), x.get("crew_more", "없음")) for x in st["members"]
           if x.get("crew") != [] or x.get("crew_more") != 0 or type(x.get("crew_more")) is not int]
    assert not bad, bad
    assert st["counts"].get("crew") == 0, st["counts"]
    return len(st["members"])


def t_c8_privacy_mask(mod, tmp):
    """C8 · 설명·종류의 홈 경로·마스크 단어는 가린다. **가린 뒤 자른다** — 앞에서 자르면 조각이 남는다."""
    root = fixture(tmp, "c8")
    lp = lead(root, "c8c8c8c8", 20, name="QA")
    crew(lp, "a8home", 30, start_ago=300, meta={"description": "fix /home/testuser/notes for testuser-bot"})
    crew(lp, "a8cut", 30, start_ago=200, meta={"description": "a" * 44 + " testuserXYZ trailing words"})
    crew(lp, "a8kind", 30, start_ago=100, meta={"agentType": "testuser-agent", "description": "d" * 80})
    mem = member(state_of(load(mod, root), root), "QA")
    got = {c["key"]: c for c in mem.get("crew", [])}
    assert len(got) == 3, list(got)
    h = got[key_of("a8home")]["desc"]
    assert h == "fix ~/notes for ▮", h
    c = got[key_of("a8cut")]["desc"]
    assert c == "a" * 44 + " ▮ t", "자른 뒤 가렸다(조각 잔존): %r" % c
    k = got[key_of("a8kind")]
    assert k["kind"] == "▮" and len(k["desc"]) == 48, (k["kind"], len(k["desc"]))
    blob = json.dumps(mem.get("crew"), ensure_ascii=False)
    assert "testuser" not in blob and "/home/" not in blob, "마스크 단어가 샜다"
    return 4


def t_c9_out_of_repo_blank(mod, tmp):
    """C9 · 저장소 밖 대상 → target·act_target 빈칸, target_scope "out"(팀장과 같은 반출 규칙)."""
    root = fixture(tmp, "c9")
    lp = lead(root, "c9c9c9c9", 20, name="QA")
    crew(lp, "a9out", 30, tools=[("Edit", {"file_path": "/srv/elsewhere/secret-plan.py"})])
    mem = member(state_of(load(mod, root), root), "QA")
    got = mem.get("crew") or []
    assert len(got) == 1, got
    c = got[0]
    assert (c["target"], c["act_target"], c["target_scope"]) == ("", "", "out"), c
    assert c["act"] == "code", c        # 분류는 원본으로 — 가린다고 「모름」이 되지 않는다
    assert "secret-plan" not in json.dumps(c, ensure_ascii=False)
    return 3


def t_c10_cap_and_more(mod, tmp):
    """C10 · 도는 팀원 14 → 12 를 싣고 crew_more 2. 실린 12 는 **시작이 이른** 12."""
    root = fixture(tmp, "c10")
    lp = lead(root, "cacacaca", 20, name="QA")
    aids = ["b%02d" % i for i in range(14)]
    for i, aid in enumerate(aids):
        crew(lp, aid, 30, start_ago=600 - i * 10)          # b00 이 가장 이르다
    mem = member(state_of(load(mod, root), root), "QA")
    assert crew_keys(mem) == [key_of(a) for a in aids[:12]], crew_keys(mem)
    assert mem.get("crew_more") == 2, mem.get("crew_more")
    return 14


def t_c11_counts_crew(mod, tmp):
    """C11 · counts.crew = Σ(len(crew)+crew_more). 퇴근한 팀장(도는 팀원 없음 — 끝난 팀원만)의 팀원은 안 센다."""
    root = fixture(tmp, "c11")
    la = lead(root, "cbcbcbca", 20, name="QA")
    lb = lead(root, "cbcbcbcb", 20, name="PM")
    lc = lead(root, "cbcbcbcc", 5000, name="Dev")
    for i in range(14):
        crew(la, "q%02d" % i, 30, start_ago=600 - i)
    crew(lb, "p00", 30)
    crew(lc, "d00", 30, meta={"finished": True})   # 끝난 팀원 — 도는 팀원이면 Dev 는 퇴근이 아니라 crew_wait 다(C26)
    st = state_of(load(mod, root), root)
    assert st["counts"].get("crew") == 15, st["counts"]
    return 3


def _hide_subagents(root):
    """팀원 폴더를 **소스 루트 밖으로** 치운다 — 같은 경로의 같은 팀장으로 「팀원 없는 판」을 만든다.

    ⚠ 옆으로 이름만 바꾸면(`subagents.hidden`) 소스 스캔을 재귀로 넓힌 판이 치운 폴더까지 읽어 두 판이
    같아진다 — 역검증에서 실제로 그렇게 초록이 났다(subagents 파일이 guest 로 서는 판을 못 잡았다)."""
    stash = os.path.join(root, "_stash")
    moved = []
    for dp, dn, _ in list(os.walk(os.path.join(root, "projects"))):
        if os.path.basename(dp) == "subagents":
            dst = os.path.join(stash, str(len(moved)))
            os.makedirs(stash, exist_ok=True)
            shutil.move(dp, dst)
            moved.append((dst, dp))
    return moved


def _show_subagents(moved):
    for dst, dp in moved:
        shutil.move(dst, dp)


def _people_view(st):
    return {
        "counts": {k: v for k, v in st["counts"].items() if k != "crew"},
        "roster": [(x["name"], x["guest"], x["status"], x["room"], x["project"], x.get("palette_slot"))
                   for x in st["members"]],
        "paths_seen": st["paths_seen"],
        "rooms_unmatched": [r["name"] for r in st["rooms_unmatched"]],
        "room_last_sec": sorted(st["room_last_sec"]),
        "projects": st["projects"],
        "meetings": st["meetings"],
        "visits": [(v["from"], v["to"]) for v in st["visits"]],
    }


def t_c12_not_in_people_aggregates(mod, tmp):
    """C12 · 팀원은 사람 집계 밖 — counts(사람 넷)·명단·guest·슬롯·방 적중(paths_seen·rooms_unmatched)·회의·방문.

    같은 팀장들에 팀원 폴더만 넣고 뺀 두 판을 맞댄다. 팀원은 **팀장과 다른 방 조각**(`crewonly`)을 만지고
    살아 있는 팀원(PM)에게 SendMessage 를 보낸다 — 잘못 합치면 방 적중·방문으로 드러나게.
    """
    root = fixture(tmp, "c12")
    rooms = [{"name": "Crewroom", "match": ["crewonly"]}]
    la = lead(root, "cccccc0a", 20, name="QA")
    lead(root, "cccccc0b", 20, name="PM")
    lg = lead(root, "cccccc0c", 20)                                           # guest 팀장
    tools = [("Edit", {"file_path": "/home/testuser/crewonly/x.py"}),
             ("SendMessage", {"to": "PM", "summary": "[보고] 끝", "message": "끝"})]
    crew(la, "e01", 10, tools=tools)
    crew(la, "e02", 10, tools=tools)
    crew(lg, "e03", 10, tools=tools)
    with_c = state_of(load(mod, root, "with"), root, rooms=rooms)
    assert with_c["counts"].get("crew") == 3, "팀원이 실리지 않았다 — 이 비교는 무정보다: %r" % with_c["counts"]
    moved = _hide_subagents(root)
    assert len(moved) == 2, moved
    try:
        without = state_of(load(mod, root, "without"), root, rooms=rooms)
    finally:
        _show_subagents(moved)
    a, b = _people_view(with_c), _people_view(without)
    diff = {k: (a[k], b[k]) for k in a if a[k] != b[k]}
    assert not diff, "팀원이 사람 집계에 들어갔다: %r" % diff
    assert "Crewroom" in a["rooms_unmatched"], a["rooms_unmatched"]
    return len(a)


def t_c13_no_events(mod, tmp):
    """C13 · 이벤트 diff 에 팀원이 없다 — 팀원이 생기고·끝나도 사람 이벤트 0, 기준선 칸은 넷 그대로."""
    root = fixture(tmp, "c13")
    lp = lead(root, "cdcdcdcd", 20, name="QA")
    crew(lp, "f01", 30, start_ago=300)
    m = load(mod, root)
    st1 = state_of(m, root, TEAMS)
    m._BASELINE_DONE = True
    m.diff_events(st1["members"])                       # 기준선
    crew(lp, "f02", 10, start_ago=100)                  # 새 팀원
    crew(lp, "f01", 30, start_ago=300, meta={"finished": True})   # 앞 팀원 끝남
    st2 = state_of(m, root, TEAMS)
    assert crew_keys(member(st1, "QA")) == [key_of("f01")], "기준 틱에 팀원이 없다 — 무정보"
    assert crew_keys(member(st2, "QA")) == [key_of("f02")], crew_keys(member(st2, "QA"))
    evs = m.diff_events(st2["members"])
    assert evs == [], "팀원 변화가 이벤트가 됐다: %r" % evs
    assert sorted(m._PREV_MEMBERS["QA"]) == ["act", "blocked", "room", "status"], m._PREV_MEMBERS["QA"]
    return 2


def t_c14_order_by_start(mod, tmp):
    """C14 · 시작 순(오래된 것 먼저) — 키 순·mtime 순과 다르게 놓고, 다시 돌려도·앞 사람이 끝나도 순서가 안 밀린다."""
    root = fixture(tmp, "c14")
    lp = lead(root, "cececece", 20, name="QA")
    plan = [("zz01", 300, 50), ("aa02", 200, 10), ("mm03", 100, 30)]     # (aid, 시작, 마지막 활동)
    for aid, s, l in plan:
        crew(lp, aid, l, start_ago=s)
    want = [key_of(a) for a, _, _ in plan]
    assert sorted(want) != want, "픽스처가 키 순과 시작 순을 못 가른다"
    m = load(mod, root)
    got1 = crew_keys(member(state_of(m, root), "QA"))
    got2 = crew_keys(member(state_of(m, root), "QA"))
    assert got1 == want and got2 == want, (got1, got2, want)
    crew(lp, "zz01", 50, start_ago=300, meta={"finished": True})
    got3 = crew_keys(member(state_of(m, root), "QA"))
    assert got3 == want[1:], (got3, want[1:])
    return 3


def t_c15_key_not_raw(mod, tmp):
    """C15 · key = sha1(aid)[:6]. aid·세션 id 원문은 state 어디에도 없다."""
    root = fixture(tmp, "c15")
    lp = lead(root, "cfcfcfcf", 20, name="QA")
    aid = "a7f3e9c2d1b0"
    crew(lp, aid, 30)
    st = state_of(load(mod, root), root)
    got = crew_keys(member(st, "QA"))
    assert got == [key_of(aid)] and len(got[0]) == 6, got
    blob = json.dumps(st, ensure_ascii=False)
    assert aid not in blob, "aid 원문이 나갔다"
    assert os.path.basename(lp)[:-6] not in blob, "세션 id 원문이 나갔다"
    return 2


def t_c16_nested_subfolder(mod, tmp):
    """C16 · `subagents/<무엇>/<무엇>/agent-*.jsonl`(하위 폴더)도 찾는다 — 재귀."""
    root = fixture(tmp, "c16")
    lp = lead(root, "d0d0d0d0", 20, name="QA")
    crew(lp, "g01", 30, start_ago=200)
    crew(lp, "g02", 30, start_ago=100, sub=("wf-run", "deep"))
    assert crew_keys(member(state_of(load(mod, root), root), "QA")) == [key_of("g01"), key_of("g02")]
    return 2


def t_c17_blob_lines_ignored(mod, tmp):
    """C17 · `api-request-blob` 줄(시각·isSidechain 없음, 지난 대화의 tool_use 를 싣는다)은 활동이 아니다."""
    root = fixture(tmp, "c17")
    lp = lead(root, "d1d1d1d1", 20, name="QA")
    crew(lp, "h01", 30, blob=True)
    got = member(state_of(load(mod, root), root), "QA").get("crew") or []
    assert len(got) == 1, got
    assert (got[0]["act"], got[0]["verb"]) == ("code", "edit"), "옛 호출이 지금 일이 됐다: %r" % got[0]
    return 1


def t_c18_start_from_head(mod, tmp):
    """C18 · started_at 은 **머리**의 첫 활동 줄 — 파일이 꼬리 창(TAIL_BYTES)보다 커도."""
    root = fixture(tmp, "c18")
    lp = lead(root, "d2d2d2d2", 20, name="QA")
    m = load(mod, root)
    p = crew(lp, "i01", 30, start_ago=700, pad_bytes=m.TAIL_BYTES + 50_000)
    assert os.path.getsize(p) > m.TAIL_BYTES, "픽스처가 꼬리 창보다 작다"
    first = json.loads(io.open(p, encoding="utf-8").readline())["timestamp"]
    got = member(state_of(m, root), "QA").get("crew") or []
    assert len(got) == 1 and got[0]["started_at"] == first, (got[0].get("started_at") if got else None, first)
    return 1


def t_c19_fork_bg_kind(mod, tmp):
    """C19 · fork(isFork·agentType "fork") · bg(requestShape) · kind 없음 → ""."""
    root = fixture(tmp, "c19")
    lp = lead(root, "d3d3d3d3", 20, name="QA")
    crew(lp, "j01", 30, start_ago=300, meta={"agentType": "fork", "isFork": True, "requestShape": "foreground"})
    crew(lp, "j02", 30, start_ago=200, meta=False)                                   # meta 없음
    crew(lp, "j03", 30, start_ago=100, meta={"agentType": "general-purpose", "isFork": True})
    got = member(state_of(load(mod, root), root), "QA").get("crew") or []
    assert [(c["kind"], c["fork"], c["bg"], c["desc"]) for c in got] == [
        ("fork", True, False, "probe task"), ("", False, False, ""), ("general-purpose", True, True, "probe task")], \
        [(c["kind"], c["fork"], c["bg"], c["desc"]) for c in got]
    return 3


def t_c20_meta_cache(mod, tmp):
    """C20 · meta 는 (경로, mtime) 캐시 — 같은 mtime 이면 다시 안 읽는다, mtime 이 바뀌면 읽는다."""
    root = fixture(tmp, "c20")
    lp = lead(root, "d4d4d4d4", 20, name="QA")
    crew(lp, "k01", 30)
    mp = os.path.join(os.path.dirname(lp), os.path.basename(lp)[:-6], "subagents", "agent-k01.meta.json")
    m = load(mod, root)
    assert crew_keys(member(state_of(m, root), "QA")) == [key_of("k01")], "첫 틱에 팀원이 없다"
    st0 = os.stat(mp)
    write(mp, dict(DEFAULT_META, finished=True))
    os.utime(mp, ns=(st0.st_atime_ns, st0.st_mtime_ns))         # 내용만 바꾸고 mtime 은 그대로
    assert crew_keys(member(state_of(m, root), "QA")) == [key_of("k01")], "같은 mtime 인데 다시 읽었다"
    os.utime(mp, None)                                           # mtime 이 움직였다
    assert crew_keys(member(state_of(m, root), "QA")) == [], "mtime 이 바뀌었는데 옛 meta 를 썼다"
    return 3


def t_c21_tail_only_running(mod, tmp):
    """C21 · jsonl 꼬리는 **도는 팀원만** 읽는다 — 끝난 팀원(15MB 도 있다)·오래된 팀원은 안 연다."""
    root = fixture(tmp, "c21")
    lp = lead(root, "d5d5d5d5", 20, name="QA")
    p_done = crew(lp, "l01", 30, meta={"finished": True})
    p_old = crew(lp, "l02", 5000)
    p_run = crew(lp, "l03", 30)
    m = load(mod, root)
    seen = []
    orig = m.tail_entries

    def rec(path, nbytes):
        seen.append(path)
        return orig(path, nbytes)
    m.tail_entries = rec
    st = state_of(m, root)
    assert crew_keys(member(st, "QA")) == [key_of("l03")], crew_keys(member(st, "QA"))
    assert p_run in seen, "도는 팀원 꼬리를 안 읽었다"
    leaked = [os.path.basename(p) for p in (p_done, p_old) if p in seen]
    assert not leaked, "끝난·오래된 팀원 꼬리를 읽었다: %r" % leaked
    return 3


def t_c22_stale_setting(mod, tmp):
    """C22 · crew_stale_sec — 기본 900, office.local.json 으로 바꾸면 거르는 선이 움직인다, 0 은 기동 거부."""
    root = fixture(tmp, "c22")
    lp = lead(root, "d6d6d6d6", 20, name="QA")
    crew(lp, "m01", 400, start_ago=500)
    crew(lp, "m02", 200, start_ago=400)
    m = load(mod, root)
    assert m.DEFAULT_OFFICE.get("crew_stale_sec") == 900, m.DEFAULT_OFFICE.get("crew_stale_sec")
    assert crew_keys(member(state_of(m, root), "QA")) == [key_of("m01"), key_of("m02")]
    write(os.path.join(root, "config", "office.local.json"), {"crew_stale_sec": 300})
    m = load(mod, root, "b")
    assert crew_keys(member(state_of(m, root), "QA")) == [key_of("m02")], "설정이 안 먹었다"
    write(os.path.join(root, "config", "office.local.json"), {"crew_stale_sec": 0})
    m = load(mod, root, "c")
    try:
        m._load_office()
    except m.ConfigError:
        return 3
    raise AssertionError("crew_stale_sec 0 을 받아들였다")


# ── C23 · 팀장 칸은 안 바뀐다 (기준선 판과 맞대기) ────────────────────

class _FrozenTime(object):
    """`time` 모듈 대역 — time() 만 고정한다. 두 판을 몇 ms 차로 돌려도 age_sec 이 같게."""

    def __init__(self, t0):
        self._t0 = t0

    def time(self):
        return self._t0

    def __getattr__(self, k):
        return getattr(time, k)


def _freeze(m, t0):
    m.time = _FrozenTime(t0)

    class _FrozenDT(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromtimestamp(t0, tz)
    m.datetime = _FrozenDT


def _baseline_path(tmp, explicit):
    if explicit:
        if not os.path.exists(explicit):
            raise Skip("기준선 파일이 없다: %s" % explicit)
        return explicit
    try:
        src = subprocess.check_output(["git", "-C", HERE, "show", "%s:collector/collector.py" % BASELINE_REF],
                                      stderr=subprocess.DEVNULL)
    except (OSError, subprocess.CalledProcessError):
        raise Skip("기준선 %s 를 git 에서 못 떴다 — --baseline 으로 줄 것" % BASELINE_REF)
    p = os.path.join(tmp, "baseline-collector.py")
    with open(p, "wb") as f:
        f.write(src)
    return p


def _strip_crew(st):
    st = json.loads(json.dumps(st, ensure_ascii=False))
    st.pop("generated_at", None)
    st["counts"].pop("crew", None)
    for x in st["members"]:
        x.pop("crew", None)
        x.pop("crew_more", None)
    return st


OLD4 = ("working", "waiting", "idle", "offline")
CREW_WAIT_FROM = ("waiting", "idle", "offline")     # 팀원 기다림이 될 수 있는 팀장 자신의 판정(오너 11-06)


def _c23_compare(a, b):
    """기준선 a · 새 판 b(둘 다 _strip_crew 뒤) → (명단 수, crew_wait 가 된 팀장들의 기준선 상태 집합).

    - crew_wait 가 **아닌** 팀장: 칸 전부가 같다.
    - crew_wait 팀장: 기준선 상태가 waiting·idle·offline 이고 status 말고 다른 칸은 같다. 단 room —
      기준선이 offline(방 None)이었으면 **방이 서야 한다**(퇴근만 방이 없다. 방 없는 crew_wait 는 그릴 자리가 없다).
    - 기준선에 없는 사람은 **퇴근 guest 였다가 crew_wait 가 된 사람**만 된다(기준선이 명단에서 버린 사람). 방이 서야 한다.
    - counts: 옛 넷은 기준선에서 crew_wait 로 옮겨 간 수만큼만 줄고, crew_wait 는 새 판의 그 상태 수다.
    - 나머지 최상위(회의·방문·방 적중·경고…)는 그대로 같다.
    """
    am = {x["name"]: x for x in a["members"]}
    bm = {x["name"]: x for x in b["members"]}
    bad = []
    gone = sorted(set(am) - set(bm))
    if gone:
        bad.append(("명단에서 빠짐", gone))
    moved, origins = {}, set()
    for name, y in sorted(bm.items()):
        x = am.get(name)
        if y["status"] != "crew_wait":
            if x is None:
                bad.append((name, "기준선에 없던 사람인데 crew_wait 가 아니다", y["status"]))
            else:
                bad += [(name, k, x.get(k), y.get(k)) for k in sorted(set(x) | set(y)) if x.get(k) != y.get(k)]
            continue
        if x is None:
            origins.add(None)
            if not (y["guest"] and y["room"]):
                bad.append((name, "기준선에 없던 crew_wait 는 방이 선 guest 라야 한다", y["guest"], y["room"]))
            continue
        origins.add(x["status"])
        if x["status"] not in CREW_WAIT_FROM:
            bad.append((name, "status", x["status"], "crew_wait"))
            continue
        moved[x["status"]] = moved.get(x["status"], 0) + 1
        for k in sorted(set(x) | set(y)):
            if k == "status":
                continue
            if k == "room" and x["status"] == "offline":
                if x.get("room") is not None or not y.get("room"):
                    bad.append((name, "room(퇴근 → crew_wait)", x.get("room"), y.get("room")))
                continue
            if x.get(k) != y.get(k):
                bad.append((name, k, x.get(k), y.get(k)))
    ca, cb = a["counts"], b["counts"]
    want = {s: ca[s] - moved.get(s, 0) for s in OLD4}
    want["crew_wait"] = sum(1 for y in bm.values() if y["status"] == "crew_wait")
    got = {k: cb.get(k) for k in want}
    if got != want:
        bad.append(("counts", want, got))
    if sorted(set(cb) - {"crew_wait"}) != sorted(ca):
        bad.append(("counts 칸", sorted(ca), sorted(cb)))
    top = [k for k in sorted(set(a) | set(b)) if k not in ("members", "counts") and a.get(k) != b.get(k)]
    if top:
        bad.append(("최상위", top))
    assert not bad, "기준선과 다르다: %r" % (bad[:6],)
    return len(bm), origins


def t_c23_members_unchanged(mod, tmp, baseline=None):
    """C23 · 팀장(members) 칸은 팀원 칸 없는 판(d8427ec)과 같다 — **crew_wait 팀장만** 정해진 칸이 다르다(_c23_compare).

    픽스처는 사람 칸을 두루 건드린다: 이름 붙은 팀장·guest·퇴근·턴 끝(waiting)·SendMessage 왕복(회의)·
    저장소 밖 대상·Bash·문서 편집, 그리고 그 밑의 도는 팀원·끝난 팀원·오래된 팀원. 시계는 두 판 다 같은 시각으로 고정한다.
    crew_wait 가 되는 길 넷을 다 넣는다 — 턴 끝+Stop 훅(Ops) · 유휴(Idl) · 퇴근+[차단] 자기 신고(Far) · 퇴근 guest.
    안 바뀌어야 하는 대조군 셋 — 끝난 팀원만 있는 턴 끝(Wt) · 권한 승인 대기 훅(Perm) · 팀원 없는 퇴근(Dev).
    🔴 「crew_wait 가 된 팀장이 실제로 있었다」를 길마다 단언한다 — 없으면 풀어 준 칸이 한 번도 안 재진다(빈 집합이 통과 방향이다).
    """
    base = _baseline_path(tmp, baseline)
    root = fixture(tmp, "c23")
    send = lambda to, msg: ("SendMessage", {"to": to, "summary": msg, "message": msg})
    la = lead(root, "e0e0e0e0", 20, name="QA", start_ago=200,
              tools=[("Read", {"file_path": in_repo(root, "docs", "a.md")}), send("PM", "질문 1"),
                     ("Edit", {"file_path": in_repo(root, "collector", "y.py")}), send("PM", "질문 2")])
    lb = lead(root, "e1e1e1e1", 40, name="PM", start_ago=180,
              tools=[send("QA", "답 1"), ("Bash", {"command": "cd %s && git status" % root}), send("QA", "답 2")])
    lc = lead(root, "e2e2e2e2", 30, start_ago=100, tools=[("Edit", {"file_path": "/srv/outside/z.py"})])
    lead(root, "e3e3e3e3", 5000, name="Dev")
    ld = lead(root, "e4e4e4e4", 90, name="Ops", ended=True,
              tools=[("Edit", {"file_path": in_repo(root, "docs", "runbook.md")})])
    le = lead(root, "e5e5e5e5", 400, name="Idl", tools=[("Bash", {"command": "cd %s && pytest" % root})])
    lf = lead(root, "e6e6e6e6", 5000, name="Far",
              tools=[("Edit", {"file_path": in_repo(root, "docs", "far.md")}), send("PM", "[차단] 승인 필요")])
    lg = lead(root, "e7e7e7e7", 5000, tools=[("Read", {"file_path": in_repo(root, "docs", "g.md")})])   # 퇴근 guest
    lh = lead(root, "e8e8e8e8", 90, name="Wt", ended=True)
    li = lead(root, "e9e9e9e9", 400, name="Perm")
    for lp in (la, lb, lc, ld, le, lf, lg, li):
        crew(lp, "n" + os.path.basename(lp)[:4], 30)
        crew(lp, "o" + os.path.basename(lp)[:4], 30, meta={"finished": True})
        crew(lp, "s" + os.path.basename(lp)[:4], 2000)
    crew(lh, "i" + os.path.basename(lh)[:4], 30, meta={"finished": True})   # 끝난 팀원만(QA 2차 N1 뒤 조용한 팀원은 「도는」 팀원이다)
    t0 = time.time()
    outs = []
    for tag, path in (("base", base), ("new", mod)):
        m = load(path, root, tag)
        hook_file(m, ld, "Stop")
        hook_file(m, li, "PermissionRequest")
        _freeze(m, t0)
        outs.append(_strip_crew(state_of(m, root, TEAMS)))
    a, b = outs
    assert len(a["members"]) == 9, [x["name"] for x in a["members"]]
    n, origins = _c23_compare(a, b)
    want = set(CREW_WAIT_FROM) | {None}
    assert origins == want, "crew_wait 로 간 길이 %r 뿐이다(기대 %r) — 풀어 준 칸이 안 재졌다" % (origins, want)
    # 누가 crew_wait 가 됐나도 못 박는다 — _c23_compare 는 「기준선 waiting → crew_wait」를 **허용**하므로
    # 대조군(Wt·Perm)이 crew_wait 로 넘어가도 칸 대조만으론 초록이다(변이 「권한 승인 대기 예외 없음」이 그렇게 빠졌다)
    cw = sorted(x["name"] for x in b["members"] if x["status"] == "crew_wait")
    assert cw == ["Far", "Idl", "Ops", "guest-e7e7"], "crew_wait 가 된 팀장: %r" % cw
    return n


# ── C24~C32 · 팀원 기다림(crew_wait) — 오너 11-06 ──────────────────────

def t_c24_waiting_to_crew_wait(mod, tmp):
    """C24 · 턴 끝(waiting) + 일하는 팀원 → crew_wait. 턴 끝 + **조용한 팀원만**(400초 — 긴 명령 중) → 역시 crew_wait.
    턴 끝 + **끝난 팀원만** → waiting 그대로(대조군).

    ⚠ 첫 판은 「조용한 팀원만 → waiting」을 단언했다. 그게 QA 2차 N1 이었다 — 긴 명령·큰 줄(꼬리 300KB 초과)에서
    팀원이 idle 로 읽혀 팀장이 「차례(?)」로 튀었다 돌아왔다. 도는(끝나지 않은) 팀원이면 조용해도 팀은 일하는 중이다."""
    root = fixture(tmp, "c24")
    la = lead(root, "f0f0f0f0", 90, name="QA", ended=True)
    crew(la, "p1work", 30)
    lb = lead(root, "f0f0f0f1", 90, name="PM", ended=True)
    crew(lb, "p1idle", 400)
    lc = lead(root, "f0f0f0f2", 90, ended=True)                 # guest — 끝난 팀원만
    crew(lc, "p1done", 30, meta={"finished": True})
    st = state_of(load(mod, root), root, TEAMS)
    a, b = member(st, "QA"), member(st, "PM")
    c = [x for x in st["members"] if x["name"].startswith("guest-")]
    assert (a["status"], crew_keys(a)) == ("crew_wait", [key_of("p1work")]), (a["status"], crew_keys(a))
    # 조용한 팀원이 **실렸고 idle 이다**를 같이 본다 — 안 실렸으면 crew_wait 가 될 재료가 없어 무정보다
    assert (b["status"], [(x["key"], x["status"]) for x in b.get("crew", [])]) == \
        ("crew_wait", [(key_of("p1idle"), "idle")]), (b["status"], b.get("crew"))
    assert [(x["status"], x.get("crew")) for x in c] == [("waiting", [])], [(x["status"], x.get("crew")) for x in c]
    assert (a["room"], b["room"]) == ("품질", "운영"), (a["room"], b["room"])
    return 3


def t_c25_idle_to_crew_wait(mod, tmp):
    """C25 · 유휴(400초 조용 · 턴 안 끝남) + 일하는 팀원 → crew_wait. 나이는 팀장 자신의 것. 팀원 없는 유휴 → idle(대조군)."""
    root = fixture(tmp, "c25")
    la = lead(root, "f1f1f1f1", 400, name="QA")
    crew(la, "q1work", 30)
    lead(root, "f1f1f1f2", 400, name="PM")
    st = state_of(load(mod, root), root, TEAMS)
    a, b = member(st, "QA"), member(st, "PM")
    assert (a["status"], b["status"]) == ("crew_wait", "idle"), (a["status"], b["status"])
    assert 380 <= a["age_sec"] <= 430, "팀장 나이가 팀원 나이로 바뀌었다: %r" % a["age_sec"]
    return 2


def t_c26_offline_lead_with_working_crew(mod, tmp):
    """C26 · 퇴근(60분 넘게 조용) + 일하는 팀원 → crew_wait · **방이 선다** · 팀원이 실린다(쉬는 팀원까지, 시작 순).
    나이·막힘은 팀장 자신의 것 — 퇴근 전 마지막 행동이 [차단] 자기 신고였어도 막힘은 기준선(퇴근)대로 거짓."""
    root = fixture(tmp, "c26")
    send = ("SendMessage", {"to": "PM", "summary": "[차단] 승인 필요", "message": "막힘"})
    la = lead(root, "f2f2f2f2", 5000, name="QA", tools=[("Read", {"file_path": in_repo(root, "a.md")}), send])
    crew(la, "r1work", 30, start_ago=600)
    crew(la, "r1idle", 400, start_ago=700)
    mem = member(state_of(load(mod, root), root, TEAMS), "QA")
    assert mem["status"] == "crew_wait", mem["status"]
    assert mem["room"] == "품질", "퇴근이던 팀장이 방을 못 되찾았다: %r" % (mem["room"],)
    assert (crew_keys(mem), mem.get("crew_more")) == ([key_of("r1idle"), key_of("r1work")], 0), \
        (crew_keys(mem), mem.get("crew_more"))
    assert mem["age_sec"] >= 4900 and mem["blocked"] is False, (mem["age_sec"], mem["blocked"])
    return 4


def t_c27_offline_guest_with_working_crew(mod, tmp):
    """C27 · 퇴근 guest + 도는 팀원 → 명단에 crew_wait 로 선다(방은 미배정). 퇴근 guest + 끝난 팀원만 → 종전대로 명단 밖."""
    root = fixture(tmp, "c27")
    lg = lead(root, "f3f3f3f3", 5000)
    crew(lg, "s1work", 30)
    lh = lead(root, "f4f4f4f4", 5000)
    crew(lh, "s1done", 30, meta={"finished": True})
    st = state_of(load(mod, root), root, TEAMS)
    got = [(x["name"], x["guest"], x["status"], x["room"], crew_keys(x)) for x in st["members"]]
    assert got == [("guest-f3f3", True, "crew_wait", "미배정", [key_of("s1work")])], got
    return 2


def t_c28_working_stays_working(mod, tmp):
    """C28 · 팀장 자신이 일하는 중 + 일하는 팀원 → working 그대로(crew_wait 는 팀장이 손을 뗐을 때만)."""
    root = fixture(tmp, "c28")
    la = lead(root, "f5f5f5f5", 20, name="QA")
    crew(la, "t1work", 30)
    mem = member(state_of(load(mod, root), root, TEAMS), "QA")
    assert (mem["status"], crew_keys(mem)) == ("working", [key_of("t1work")]), (mem["status"], crew_keys(mem))
    return 1


def t_c29_hook_reasons(mod, tmp):
    """C29 · 훅 사유별 — `permission`(PermissionRequest · 권한 낱말 든 Notification)은 waiting 그대로,
    `stop`·`notification`(권한 낱말 없음)은 crew_wait. 넷 다 일하는 팀원이 있다.
    사유 키(wait)를 같이 단언한다 — 훅이 안 읽혔으면 상태 비교는 무정보다. crew_wait 여도 사유 키는 그대로 실린다."""
    root = fixture(tmp, "c29")
    plan = [("Perm", "f6f6f6f0", 400, False, "PermissionRequest", "", "waiting", "permission"),
            ("Askp", "f6f6f6f1", 400, False, "Notification", "Claude needs your permission to use Bash",
             "waiting", "permission"),
            ("Stop", "f6f6f6f2", 90, True, "Stop", "", "crew_wait", "stop"),
            ("Note", "f6f6f6f3", 400, False, "Notification", "Claude is waiting for your input",
             "crew_wait", "notification")]
    m = load(mod, root)
    for name, sid, ago, ended, ev, msg, _, _ in plan:
        lp = lead(root, sid, ago, name=name, ended=ended)
        crew(lp, "u" + sid[-2:], 30)
        hook_file(m, lp, ev, msg)
    st = state_of(m, root, TEAMS)
    got = {p[0]: (member(st, p[0])["status"], member(st, p[0])["wait"]) for p in plan}
    want = {p[0]: (p[6], p[7]) for p in plan}
    assert got == want, {k: (got[k], want[k]) for k in want if got[k] != want[k]}
    return len(plan)


def t_c30_counts_crew_wait(mod, tmp):
    """C30 · counts.crew_wait = crew_wait 팀장 수. 옛 넷은 그 팀장을 안 센다 — 팀원 폴더를 뺀 판과 맞대
    옮겨 간 만큼만 준다. 다섯의 합 = 명단 수. 팀원이 없는 판에서도 crew_wait 칸은 0 으로 있다(없음과 0 을 안 섞는다)."""
    root = fixture(tmp, "c30")
    lead(root, "f7f7f7f0", 20, name="QA")                     # working
    lead(root, "f7f7f7f1", 90, name="PM", ended=True)         # waiting
    lead(root, "f7f7f7f2", 400, name="Dev")                   # idle
    lead(root, "f7f7f7f3", 5000, name="Ops")                  # offline
    crew(lead(root, "f7f7f7f4", 90, name="Wt", ended=True), "v1", 30)    # waiting → crew_wait
    crew(lead(root, "f7f7f7f5", 400, name="Idl"), "v2", 30)              # idle → crew_wait
    crew(lead(root, "f7f7f7f6", 5000, name="Far"), "v3", 30)             # offline → crew_wait
    st = state_of(load(mod, root, "with"), root, TEAMS)
    moved = _hide_subagents(root)
    try:
        without = state_of(load(mod, root, "without"), root, TEAMS)["counts"]
    finally:
        _show_subagents(moved)
    keys = OLD4 + ("crew_wait", "crew")
    got = {k: st["counts"].get(k) for k in keys}
    assert got == {"working": 1, "waiting": 1, "idle": 1, "offline": 1, "crew_wait": 3, "crew": 3}, got
    bare = {k: without.get(k) for k in keys}
    assert bare == {"working": 1, "waiting": 2, "idle": 2, "offline": 2, "crew_wait": 0, "crew": 0}, bare
    five = sum(st["counts"][k] for k in OLD4 + ("crew_wait",))
    assert five == len(st["members"]) == 7, (five, len(st["members"]))
    return len(keys)


def t_c31_status_events(mod, tmp):
    """C31 · 이벤트 diff — 팀원이 일을 잡으면 waiting → crew_wait, 팀원이 끝나면 crew_wait → waiting. 그 밖의 이벤트는 0."""
    root = fixture(tmp, "c31")
    lp = lead(root, "f8f8f8f8", 90, name="QA", ended=True)
    m = load(mod, root)
    st0 = state_of(m, root, TEAMS)
    assert member(st0, "QA")["status"] == "waiting", member(st0, "QA")["status"]
    m._BASELINE_DONE = True
    m.diff_events(st0["members"])                            # 기준선
    crew(lp, "w1", 30)
    ev1 = m.diff_events(state_of(m, root, TEAMS)["members"])
    crew(lp, "w1", 30, meta={"finished": True})
    ev2 = m.diff_events(state_of(m, root, TEAMS)["members"])
    strip = lambda evs: [{k: v for k, v in e.items() if k != "ts"} for e in evs]
    assert strip(ev1) == [{"kind": "status", "who": "QA", "from": "waiting", "to": "crew_wait"}], strip(ev1)
    assert strip(ev2) == [{"kind": "status", "who": "QA", "from": "crew_wait", "to": "waiting"}], strip(ev2)
    return 2


def t_c32_busy_beyond_cap(mod, tmp):
    """C32 · 상한(12) **밖** 팀원만 일해도 crew_wait — 실린 12명은 다 쉬는 중이고 13번째(가장 늦게 시작)만 일한다.
    자른 목록으로 「일하는 팀원」을 세면 팀원이 일하는데 팀장이 「차례」로 돌아간다."""
    root = fixture(tmp, "c32")
    lp = lead(root, "f9f9f9f9", 90, name="QA", ended=True)
    for i in range(12):
        crew(lp, "x%02d" % i, 400, start_ago=800 - i)
    crew(lp, "xlate", 30, start_ago=100)
    mem = member(state_of(load(mod, root), root, TEAMS), "QA")
    shown = [c["status"] for c in mem.get("crew", [])]
    assert shown == ["idle"] * 12 and mem.get("crew_more") == 1, (shown, mem.get("crew_more"))
    assert mem["status"] == "crew_wait", mem["status"]
    return 13


TESTS = [
    ("C1 끝난 팀원은 안 싣는다", "신규", t_c1_finished_excluded),
    ("C2 도는 팀원 칸이 계약 그대로", "신규", t_c2_running_fields),
    ("C3 활동 칸은 팀장과 같은 함수", "신규", t_c3_same_function_as_lead),
    ("C4 표식 없음 + 오래 조용 → 제외", "신규", t_c4_no_finished_but_stale),
    ("C5 400초 조용 → idle 로 싣는다", "신규", t_c5_idle_status),
    ("C6 퇴근 + 일하는 팀원 없음 → crew []", "신규", t_c6_lead_offline),
    ("C7 키는 늘 있다([] · 0)", "신규", t_c7_keys_always_present),
    ("C8 설명·종류 마스킹(가린 뒤 자른다)", "신규", t_c8_privacy_mask),
    ("C9 저장소 밖 → 빈칸 · out", "신규", t_c9_out_of_repo_blank),
    ("C10 상한 12 + crew_more", "신규", t_c10_cap_and_more),
    ("C11 counts.crew 합", "신규", t_c11_counts_crew),
    ("C12 사람 집계 밖", "신규", t_c12_not_in_people_aggregates),
    ("C13 이벤트 diff 밖", "신규", t_c13_no_events),
    ("C14 시작 순 고정", "신규", t_c14_order_by_start),
    ("C15 key 는 aid 원문이 아니다", "신규", t_c15_key_not_raw),
    ("C16 하위 폴더도 찾는다", "신규", t_c16_nested_subfolder),
    ("C17 api-request-blob 줄은 활동 아님", "신규", t_c17_blob_lines_ignored),
    ("C18 started_at 은 머리에서", "신규", t_c18_start_from_head),
    ("C19 fork · bg · kind", "신규", t_c19_fork_bg_kind),
    ("C20 meta (경로, mtime) 캐시", "신규", t_c20_meta_cache),
    ("C21 꼬리는 도는 팀원만", "신규", t_c21_tail_only_running),
    ("C22 crew_stale_sec 설정", "신규", t_c22_stale_setting),
    ("C23 팀장 칸은 기준선과 같다(crew_wait 만 정해진 칸)", "회귀", t_c23_members_unchanged),
    ("C24 턴 끝 + 일하는 팀원 → crew_wait", "신규", t_c24_waiting_to_crew_wait),
    ("C25 유휴 + 일하는 팀원 → crew_wait", "신규", t_c25_idle_to_crew_wait),
    ("C26 퇴근 + 일하는 팀원 → crew_wait · 방", "신규", t_c26_offline_lead_with_working_crew),
    ("C27 퇴근 guest + 일하는 팀원 → 명단에 선다", "신규", t_c27_offline_guest_with_working_crew),
    ("C28 일하는 팀장은 working 그대로", "신규", t_c28_working_stays_working),
    ("C29 훅 사유: permission 만 waiting", "신규", t_c29_hook_reasons),
    ("C30 counts.crew_wait · 옛 넷에서 빠진다", "신규", t_c30_counts_crew_wait),
    ("C31 이벤트 waiting ↔ crew_wait", "신규", t_c31_status_events),
    ("C32 상한 밖 팀원만 일해도 crew_wait", "신규", t_c32_busy_beyond_cap),
]


# ── --mutants · 이 검사가 빨강을 낼 수 있나(수정본을 일부러 한 군데씩 틀리게) ─────────────
# (이름, 바꿀 글 — 원문에 **정확히 한 번** 있어야 한다(없거나 둘이면 만들기 실패: 조용히 원본과 같은 판이 되지 않게),
#  새 글, 빨강이어야 할 검사 머리말). 기대보다 **더** 빨개지는 건 괜찮다 — 덜 빨개지면 실패다.
MUTANTS = [
    ("일하는 팀장도 crew_wait", 'own in ("waiting", "idle", "offline")',
     'own in ("working", "waiting", "idle", "offline")', {"C28", "C23"}),
    ("권한 승인 대기 예외 없음", 'and not (own == "waiting" and wait_reason == "permission")', "and True",
     {"C29", "C23"}),
    ("crew_wait 의 사유 키를 지움", '"wait": wait_reason,', '"wait": "" if status == "crew_wait" else wait_reason,',
     {"C29", "C23"}),
    ("막힘을 바뀐 상태로 건다", 'and own != "offline",', 'and status != "offline",', {"C26", "C23"}),
    ("다른 칸(act_n)이 팀원 수만큼 바뀐다", '"act_n": af["act_n"],', '"act_n": af["act_n"] + crew_busy,', {"C23"}),
    ("crew_wait 의 나이를 팀원 나이로", '"age_sec": int(age),\n            # 이 세션이 띄운',
     '"age_sec": 0 if status == "crew_wait" else int(age),\n            # 이 세션이 띄운', {"C23", "C25", "C26"}),
    ("퇴근이던 crew_wait 는 방이 없다", '"room": room if status != "offline" else None,',
     '"room": room if own != "offline" else None,', {"C26", "C27", "C23"}),
    ("퇴근 guest 를 팀장 판정으로 버린다", 'if status == "offline" and not mapped:',
     'if own == "offline" and not mapped:', {"C27", "C23"}),
    ("퇴근이던 crew_wait 의 팀원을 지운다", 'if status == "offline":\n            # 퇴근 + 도는',
     'if own == "offline":\n            # 퇴근 + 도는', {"C26", "C27"}),
    # (빠진 변이 둘 — QA 2차 N1 뒤로 같은 코드가 됐다: 「퇴근 팀장의 쉬는 팀원을 안 지운다」는 퇴근이면 도는 팀원이 0 이라
    #  목록이 이미 비어 있고, 「자른 목록에서 센다」는 수를 참·거짓으로만 쓰니 상한과 무관하다. 같은 코드가 되는 변이는 놓침이 정상이다)
    ("일하는(180초 안) 팀원만 센다 — 첫 판 규칙", 'busy = len(items)',
     'busy = sum(1 for r in items if r["status"] == "working")', {"C24"}),
    ("waiting 칸이 crew_wait 까지 센다", '"waiting": sum(1 for m in roster if m["status"] == "waiting"),',
     '"waiting": sum(1 for m in roster if m["status"] in ("waiting", "crew_wait")),', {"C30", "C23"}),
]


def run_all(mod, baseline):
    tmp = tempfile.mkdtemp(prefix="verify-crew-")
    rows = []
    try:
        for name, kind, fn in TESTS:
            try:
                n = fn(mod, tmp, baseline) if fn is t_c23_members_unchanged else fn(mod, tmp)
                if n == 0:
                    raise AssertionError("측정 대상 0건 — 이 통과는 무정보다")
                rows.append(("PASS", kind, name, "대상 %d" % n))
            except Skip as e:
                rows.append(("SKIP", kind, name, str(e)))
            except (Exception, SystemExit) as e:
                rows.append(("FAIL", kind, name, "%s: %s" % (type(e).__name__, e)))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return rows


def run_mutants(mod, baseline):
    """수정본 → 변이 판마다 전체 검사를 돌려 기대한 검사가 빨강인지. 하나라도 덜 빨개지면 1."""
    src = io.open(mod, encoding="utf-8").read()
    work = tempfile.mkdtemp(prefix="verify-crew-mut-")
    bad = 0
    # 🔴 판마다 **다른 파일 이름**에 쓰고 바이트코드 캐시를 끈다. 한 이름(mut.py)에 덮어쓰면 .pyc 가
    #    (원본 mtime 초 단위, 크기)로만 맞는지 봐서 — 같은 초에 쓴 **같은 길이** 변이(`status`→`own` 둘)가
    #    앞 판의 .pyc 를 그대로 돌렸다. 첫 실측에서 빨강 목록이 한 칸씩 밀려 나왔다
    sys.dont_write_bytecode = True
    try:
        for i, (name, old, new, want) in enumerate(MUTANTS):
            n = src.count(old)
            if n != 1:
                print("  만들기 실패  %-28s 바꿀 글이 %d번(1번이어야 한다)" % (name, n))
                bad += 1
                continue
            p = os.path.join(work, "mut_%02d.py" % i)
            io.open(p, "w", encoding="utf-8").write(src.replace(old, new))
            red = {r[2].split(" ")[0] for r in run_all(p, baseline) if r[0] == "FAIL"}
            ok = want <= red
            bad += 0 if ok else 1
            print("  %s  %-28s 빨강 %s%s" % ("잡음  " if ok else "놓침  ", name, ",".join(sorted(red)) or "없음",
                                          "" if ok else "  (기대 %s)" % ",".join(sorted(want))))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print("\n변이 %d · 놓침·만들기 실패 %d" % (len(MUTANTS), bad))
    return 1 if bad else 0


def main():
    args = sys.argv[1:]
    baseline = None
    if "--baseline" in args:
        i = args.index("--baseline")
        baseline = os.path.abspath(args[i + 1])
        args = args[:i] + args[i + 2:]
    mutants = "--mutants" in args
    args = [a for a in args if a != "--mutants"]
    mod = os.path.abspath(args[0] if args else os.path.join(HERE, "collector.py"))
    print("대상: %s" % mod)
    t0 = time.time()
    if mutants:
        rc = run_mutants(mod, baseline)
        print("%.1fs" % (time.time() - t0))
        return rc
    rows = run_all(mod, baseline)
    for st, kind, name, note in rows:
        print("  %-4s [%s] %-36s %s" % (st, kind, name, note if st != "FAIL" else ""))
        if st == "FAIL":
            print("         └ %s" % note.replace("\n", " ")[:240])
    fail = sum(1 for r in rows if r[0] == "FAIL")
    skip = sum(1 for r in rows if r[0] == "SKIP")
    new_fail = sum(1 for r in rows if r[0] == "FAIL" and r[1] == "신규")
    print("\n통과 %d / 실패 %d / 건너뜀 %d  (신규 실패 %d, 회귀 실패 %d)  %.1fs"
          % (len(rows) - fail - skip, fail, skip, new_fail, fail - new_fail, time.time() - t0))
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
