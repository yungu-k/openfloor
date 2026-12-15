# -*- coding: utf-8 -*-
"""AI Team Office — P0 수집기.

세션(팀원)별 「지금 어디서(방) 무엇을(한 줄) 어떤 상태로」를 트랜스크립트에서
재구성해 state.json 으로 낸다. 렌더(P1)는 이 파일만 본다 — 수집과 화면의 분리가
킥오프 결정이다 (은유는 갈아엎어도 신호는 오래 가게).

## 신호 원천 (전부 읽기 전용, 세션 무침습)

  <소스 루트>/*/*.jsonl          각 세션의 트랜스크립트. 루트는 **목록**이다 —
    기본값은 CLAUDE_CONFIG_DIR → ~/.claude/projects 이고, config/sources.local.json
    으로 여러 곳을 읽는다. 한 사람 한 PC 안에서도 WSL 홈과 Windows 홈으로 갈린다.
    한 겹 깊이만 센다 — `<세션>/subagents/…` 는 팀원이 아니라 세션의 하위 실행이다.
    그 하위 실행(서브에이전트)은 명단에 안 넣고 **그 세션 밑의 `crew` 칸으로만** 낸다
    (crew_of · docs/design/floor3d/crew-v1.md).
    - 모든 항목에 timestamp / cwd / sessionId 가 실려 있다 (2026-09-09 실측)
    - 도구 호출(tool_use)의 input 에 파일 절대경로 → 방 매핑의 1차 근거
    - slug 는 랜덤 생성이라 이름이 못 된다 (실측: 'squishy-wishing-naur' 류)

## 이름 붙이기 — comms_digest.py 와 같은 지문 대조

세션 이름은 자기 트랜스크립트엔 없다. 대신 A가 SendMessage 로 보낸 본문이
수신자 B 의 트랜스크립트에 「발신자 이름 + 본문」으로 기록된다. 본문 지문
(공백 정규화 앞 80자)으로 발신 기록과 수신 기록을 이으면 sid → 이름이 나온다.
메시지를 한 번도 안 보낸 세션은 못 잡는다 → config/team.json 의 pins 로 수동 고정.

## 상태 판정 (P0 어휘 — 훅 붙기 전까지의 근사)

  working   마지막 활동 < WORK_SEC (기본 180s)
  idle      < IDLE_SEC (기본 3600s)
  offline   그 이상 (화면에서는 「퇴근」)
  crew_wait 위 판정(또는 턴 끝 waiting)이 waiting·idle·offline 인데 **도는 서브에이전트(팀원)**가 있다
            — 사람 차례도 퇴근도 아니다. 팀원을 기다린다(오너 2026-11-06, docs/design/floor3d/crew-v1.md)

「입력 대기(waiting)」와 대기 사유 구분은 훅 등록(사용자 승인 대기) 후 P0.5 —
트랜스크립트만으로는 안정 판별이 안 된다 (리서치 ①의 기법 지형도 그대로).

## 실행

  python3 collector.py --once          한 번 훑고 state.json 출력
  python3 collector.py --serve [포트]  5초 주기 수집 + 로컬 HTTP (기본 8788)

산출: collector/out/state.json — 스키마는 아래 build_state() 반환 그대로.
사내/로컬 전용. 외부 바인딩 금지 — 서버는 127.0.0.1 에만 붙는다.
"""
import glob
import hashlib
import http.server
import io
import json
import os
import re
import socket
import sys
import threading
import time
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(HERE, "out", "state.json")

# ── 판정 임계 (설정 가능, config/office.local.json) ──────────────
# **임계는 관측도 이름도 아닌 제3범주다** — 관측을 상태로 바꾸는 판정 기준이라
# 팀 리듬이 다르면 「일하는 중」의 뜻이 달라진다. 긴 컴파일을 기다리는 팀에게
# 180초는 「쉬는 중」을 만들어 낸다 — 우리 리듬을 상수로 박으면 **남의 팀에서
# 화면이 조용히 거짓말한다**(devops·planner, 플랫폼 설정 명세 §1-6).
# ⚠ **기본값에는 근거를 적는다.** 근거 없는 숫자는 남이 못 고친다 — 고쳐도 되는지를 모른다.
DEFAULT_OFFICE = {
    # 방=부서(team) 인가 방=프로젝트(project) 인가. 한 줄로 축을 바꾼다
    "axis": "team",
    # 180 — 도구 호출 사이 간격의 상한 관측치. 이보다 조용하면 손을 뗀 것으로 본다
    "work_sec": 180,
    # 3600 — 자리를 비운 것과 퇴근을 가르는 선. 한 시간 이상이면 「오늘 자리에 없다」
    "idle_sec": 3600,
    # 24h — 명단 은퇴 창. 「오늘 있었나」의 하루. **화면 밀도로 조정하지 않는다**
    "active_window_sec": 24 * 3600,
    # 30 — 한 화면에 방이 이보다 많으면 읽기가 무너진다. **경고일 뿐 기동은 된다**
    "max_rooms_warn": 30,
    # 12 — 한 방 자리 수. 넘으면 방이 세로로 길어진다. 편성은 남의 조직이라 경고만
    "max_room_members_warn": 12,
    # 기본 언어 — 이름 객체에서 **정체성으로 쓸 칸**을 고른다. 방 이름이 언어마다
    # 다르면 어느 값이 그 방의 정체성인지 정해야 한다(안 정하면 언어를 바꿀 때
    # 방이 다른 방이 된다 — C0 에서 고친 「이름이 곧 식별자」 결합의 재발이다)
    "default_lang": "ko",
    # 30 — 전달 방문의 신선도 창. 방문은 **한 번 일어나고 끝나는 사건**이라 수명이 짧다.
    # 수집 주기 5초와 방문 연출을 덮되, 지나간 전달이 계속 서 있지 않을 만큼 짧게.
    # ⚠ 화면 쪽 쿨다운(사람 단위)과 **다른 것을 막는다** — 이건 데이터의 수명이고
    # 그건 같은 사람이 연달아 튀는 것을 막는 표시 방어다
    "visit_fresh_sec": 30,
    # 900 — 서브에이전트(crew)를 「끝났다」로 보는 조용함의 길이. meta 의 `finished` 표식만으로는
    # 못 가른다 — 2.1.301 미만 판은 끝나도 표식을 안 남기고 중단된 실행도 안 남긴다(crew-v1 §신호 원천:
    # 228건 중 34건). 근거: 서브에이전트 활동 줄 사이 간격 11-06 실측(229파일·23,863간격)
    # p99 179초 · p99.9 896초 · 900초 초과 23건(0.1%). 그 23건은 화면에서 잠깐 사라졌다 돌아온다.
    # ⚠ work_sec 과의 순서는 하드로 안 건다 — work_sec 을 900 넘게 올린 팀이 이 값 때문에 기동 거부를 당한다.
    # 뒤집히면 「쉬는 팀원」이 안 보일 뿐 명단 상태는 안 사라진다
    "crew_stale_sec": 900,
}
_OFFICE = None
_AXES = ("team", "project")


def _load_office():
    """판정 임계와 축. **순서 불변식만 하드 검증한다.**

    ⚠ 값의 **크기**는 검증하지 않는다 — 그건 남의 리듬이다. 「순서가 뒤집혔다」는
    안 틀리고 「180초는 너무 짧다」는 틀린다. 하드 실패를 크기에 걸면 사람이 하는 일은
    임계를 낮추는 것이고, 그러면 가드가 원래 막으려던 구간을 스스로 통과시킨다(planner).

    순서를 하드로 잡는 이유는 **임계가 구분을 지울 수 있어서**다 —
    `idle_sec <= work_sec` 이면 idle 상태가 통째로 사라진다.
    """
    global _OFFICE
    o = dict(DEFAULT_OFFICE)
    path = os.path.join(ROOT, "config", "office.local.json")
    if os.path.exists(path):
        user = read_json(path, "사무실 설정")
        if not isinstance(user, dict):
            raise ConfigError("%s 의 최상위가 객체가 아니다." % _rel(path))
        for k, v in user.items():
            if k.startswith("_"):
                continue
            if k not in DEFAULT_OFFICE:
                raise ConfigError("%s 에 모르는 항목 %r — 쓸 수 있는 것: %s"
                                  % (_rel(path), k, ", ".join(sorted(DEFAULT_OFFICE))))
            o[k] = v
    if o["axis"] not in _AXES:
        raise ConfigError("%s 의 axis 는 %s 중 하나라야 한다: %r"
                          % (_rel(path), " 또는 ".join(_AXES), o["axis"]))
    for k in ("work_sec", "idle_sec", "active_window_sec",
              "max_rooms_warn", "max_room_members_warn", "crew_stale_sec"):
        if not isinstance(o[k], (int, float)) or isinstance(o[k], bool) or o[k] <= 0:
            raise ConfigError("%s 의 %s 는 양수라야 한다: %r" % (_rel(path), k, o[k]))
    if not (o["work_sec"] < o["idle_sec"] < o["active_window_sec"]):
        raise ConfigError(
            "%s 의 임계 순서가 뒤집혔다 — work_sec < idle_sec < active_window_sec 라야 한다"
            " (지금 %s / %s / %s). 순서가 뒤집히면 상태 하나가 통째로 사라진다."
            % (_rel(path), o["work_sec"], o["idle_sec"], o["active_window_sec"]))
    _OFFICE = o
    return o


def load_office():
    return _strict(_load_office)


def office():
    """지금 쓰는 임계·축. 아직 안 읽었으면 읽는다(검사·단발 호출용)."""
    return _OFFICE if _OFFICE is not None else load_office()
TAIL_BYTES = 300_000            # 상태 계산에 읽는 꼬리 크기


def is_activity(e):
    """이 줄이 **세션이 실제로 일한 흔적**인가.

    🔴 파일 mtime 은 활동이 아니다. Claude Code 는 대화 없이도 메타 줄
    (`queue-operation`·`custom-title`·`agent-name`·`last-prompt`·`cost-state`·`mode` …)을
    덧붙여 mtime 을 갱신한다 — 10-14 ERP 는 09:39 KST 뒤 대화가 없었는데 16:16 에
    working 으로 그려졌다(queue-operation 한 줄). 그래서 **허용 목록**으로 고른다 —
    새 메타 줄 종류가 생겨도 일로 안 센다.
    `system/away_summary` 도 뺀다: 마지막 활동 약 182초 뒤 스스로 쓰는 줄이라
    (실측 116건, 최소 182·중앙 183초) work_sec(180) 바로 뒤에 세션을 다시 깨운다.
    """
    # `isMeta` 줄(시스템 알림·리마인더)도 사람이 한 일이 아니다 — 턴이 끝난 뒤에도 붙는다
    # (design 실측: end_turn 바로 뒤 isMeta 20건). 턴 판정과 같은 기준으로 뺀다
    if e.get("isMeta") or e.get("isCompactSummary"):
        return False
    t = e.get("type")
    if t == "system":
        return e.get("subtype") != "away_summary"
    return t in ("user", "assistant", "attachment")
NAME_SCAN_BYTES = 3_000_000     # 이름 지문 대조에 읽는 꼬리 크기 (기동 시 1회 + 5분 주기)

PATH_RE = re.compile(r"(?:/mnt/c/[^\s'\"\\|)\]]+|/home/[^\s'\"\\|)\]]+|C:[/\\][^\s'\"|)\]]+)")


def _rel(path):
    """메시지에 쓸 짧은 경로. 홈의 실명이 콘솔·캡처에 실리지 않게 저장소 기준 상대로."""
    try:
        r = os.path.relpath(path, ROOT)
    except ValueError:
        return os.path.basename(path)
    return r if not r.startswith("..") else os.path.basename(path)


class ConfigError(Exception):
    """설정을 못 읽었다. **무엇이 어떻게 깨졌는지**를 문장으로 담는다.

    같은 사실에 답이 둘이라 「무엇이 깨졌나」와 「그래서 어쩔 것인가」를 갈랐다:
    **기동 때는 종료**(고친 뒤 띄우면 된다), **도는 중에는 옛 설정 유지 + 화면 표시**
    (편집 중인 파일은 깨진 JSON 상태를 반드시 지나므로, 여기서 종료하면 사람이
    설정을 고칠 때마다 서버가 죽는다 — PM 지적).
    """


def read_json(path, what):
    """설정 파일 하나. **못 읽으면 어디가 어떻게 깨졌는지 담아 ConfigError 를 낸다.**

    없음·비어 있음과 **별개인 셋째 축**이다. 종전엔 두 축뿐이었다 —
    「없으면 위험 → 기동 거부 / 없으면 빈약 → 돌되 화면이 말한다」.
    **못 읽음은 빈약이 아니라 고장이다.** 날 traceback 으로 죽으면 무엇을 고칠지가
    안 보이고, 조용히 빈 값으로 물러서면 **고장난 설정이 「없음」으로 위장**된다 —
    마스킹 fail-open 과 같은 병이고 이 프로젝트에서 네 번째로 같은 형태다
    (devops 실측: 깨진 JSON 이 날 JSONDecodeError 로 죽었다).
    """
    try:
        with io.open(path, encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        raise ConfigError("%s(%s) 을 못 읽는다 — %d번째 줄 %d번째 칸: %s\n"
                          "  JSON 이 깨져 있다. 고치고 다시 띄울 것 — 깨진 설정으로 도는 것은 "
                          "화면에서 「없음」과 구별되지 않아 더 나쁘다."
                          % (what, _rel(path), e.lineno, e.colno, e.msg))
    except UnicodeDecodeError as e:
        raise ConfigError("%s(%s) 을 못 읽는다 — UTF-8 이 아니다 (%d번째 바이트에서 %s)"
                          % (what, _rel(path), e.start, e.reason))
    except OSError as e:
        raise ConfigError("%s(%s) 을 못 읽는다 — %s" % (what, _rel(path), e.strerror or e))


def _load_config():
    """방·부서·팀원 설정. 반환은 **(rooms, team, cfg)** — cfg 는 설정의 *상태*다.

    방 목록에는 사내·고객사 저장소명이 들어가므로 실제 파일은 gitignore 대상이다
    (privacy.json 과 같은 이유). 커밋되는 건 example 뿐.

    ⚠ **없음으로 기동을 거부하지 않는다.** 종전엔 `rooms.local.json` 이 없으면 종료했다.
    기동 거부는 「없으면 **위험**한 것」에만 쓰는 수단이고(privacy.json 이 그것이다),
    방 목록이 없어도 화면은 라운지·부서로 돈다 — 빈약할 뿐이다. 대신 **cfg 가 상태를
    말한다**: 방 0개가 「미설정」인지 「일부러 빈 목록」인지 갈리지 않으면, 화면은
    또 「못 본 것을 없는 것으로」 그린다.
    """
    cfg = {}
    path = os.path.join(ROOT, "config", "rooms.local.json")
    if not os.path.exists(path):
        legacy = os.path.join(ROOT, "config", "rooms.json")
        path = legacy if os.path.exists(legacy) else path
    if not os.path.exists(path):
        rooms = []
        cfg["rooms"] = {"state": "unset", "count": 0}
    else:
        data = read_json(path, "방 목록")
        if not isinstance(data, dict) or "rooms" not in data:
            raise ConfigError("%s 에 rooms 키가 없다 — rooms.example.json 의 형태를 따를 것."
                              % _rel(path))
        rooms = data["rooms"] or []
        for i, r in enumerate(rooms):
            if not isinstance(r, dict) or not r.get("name"):
                # 이름 없는 방은 뒤에서 KeyError 로 터진다. 형태 판정이라 틀릴 수 없다
                raise ConfigError("%s 의 %d번째 방에 name 이 없다." % (_rel(path), i + 1))
        cfg["rooms"] = {"state": "ok" if rooms else "empty", "count": len(rooms)}
        rn, rw = collect_names(rooms, "방", _load_office()["default_lang"])
        cfg["room_names"], cfg["name_warnings"] = rn, rw
        hours = data.get("stale_warn_hours")
        if hours is not None:
            if not isinstance(hours, (int, float)) or hours <= 0:
                raise ConfigError("%s 의 stale_warn_hours 는 양수라야 한다: %r"
                                  % (_rel(path), hours))
            cfg["rooms"]["stale_warn_hours"] = hours

    # 부서 편성 — 방은 프로젝트가 아니라 부서다 (room-structure-v2 §2)
    teams, unassigned = [], "미배정"
    # 특수 구역: 키는 고정, 이름은 설정으로 바꾼다. 화면은 키로 찾고 이름으로 그린다
    zone_names = {"lounge": "라운지", "meeting": "회의실", "unassigned": "미배정",
                  "offboard": "퇴근 보드"}
    tpath = os.path.join(ROOT, "config", "teams.local.json")
    if os.path.exists(tpath):
        teams = (read_json(tpath, "부서 편성") or {}).get("teams") or []
        cfg["teams"] = {"state": "ok" if teams else "empty", "count": len(teams)}
        tn, tw = collect_names(teams, "부서", _load_office()["default_lang"])
        cfg.setdefault("room_names", {}).update(tn)
        cfg.setdefault("name_warnings", []).extend(tw)
    else:
        cfg["teams"] = {"state": "unset", "count": 0}

    team_path = os.path.join(ROOT, "config", "team.json")
    team = read_json(team_path, "팀원 고정") if os.path.exists(team_path) else {}
    if not isinstance(team, dict):
        raise ConfigError("%s 의 최상위가 객체가 아니다." % _rel(team_path))
    cfg["team"] = {"state": "ok" if os.path.exists(team_path) else "unset",
                   "pins": len(team.get("pins") or {})}
    # 축 — 설정 한 줄로 방=부서와 방=프로젝트를 전환한다(C3). 종전엔 코드 수정이었다.
    # axis=project 면 부서 편성이 있어도 방은 프로젝트다 — **설정을 지우게 만들지 않는다**
    axis = _load_office()["axis"]
    if axis == "project":
        teams = []
    team["_path"] = team_path
    team["_axis"] = axis
    team["_teams"] = teams
    team["_unassigned"] = zone_names["unassigned"]
    team["_zone_names"] = zone_names
    return rooms, team, cfg


# ── 세션 소스 루트 ──────────────────────────────────────────────
# 종전엔 `~/.claude/projects` 단수 고정이었다. 문제는 이식성이 아니라
# **반쪽을 전부로 믿는 것**이었다 — 한 사람 한 PC 안에서 갈린다
# (devops·dev2 실측 2026-09-09: 세션 본체가 WSL 홈 15개·Windows 홈 15개,
# 24시간 활성 14 / 4. 화면은 한쪽만 보면서 **그 사실을 어디에도 안 적었다**).
# 다른 홈의 팀원은 「그냥 없는 사람」이 되고 「지금 안 일하는 사람」과 구분되지 않았다.

PLACEHOLDER_RE = re.compile(r"<[^>]*>")


def default_sources():
    """설정이 없을 때 읽을 곳. 폴백 순서: CLAUDE_CONFIG_DIR → ~/.claude"""
    base = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
    return [{"label": "", "path": os.path.join(base, "projects"), "configured": False}]


def _load_sources():
    """세션 트랜스크립트 루트 **목록**.

    이 파일은 홈 경로(실명이 들어간다)를 담으므로 rooms.local.json 과 같이
    gitignore 대상이고, 커밋되는 건 example 뿐이다.
    """
    path = os.path.join(ROOT, "config", "sources.local.json")
    if not os.path.exists(path):
        return default_sources()
    data = read_json(path, "세션 소스 목록")
    raw = (data or {}).get("sources")
    if not isinstance(raw, list) or not raw:
        # 빈 목록은 빈약이 아니라 **하는 일이 없어지는 것**이다 — 틀릴 수 없는 조건이라
        # 기동을 거부한다. 기본값으로 돌리려면 파일을 지우면 된다(그건 「미설정」이다).
        raise ConfigError("%s 에 읽을 루트가 하나도 없다 — 목록이 비면 명단이 통째로 빈다. "
                          "기본값(~/.claude/projects)으로 돌리려면 이 파일을 지울 것." % _rel(path))
    out, seen = [], {}
    for i, s in enumerate(raw):
        s = s if isinstance(s, dict) else {"path": s}
        p = str(s.get("path") or "").strip()
        if not p:
            raise ConfigError("%s 의 %d번째 항목에 path 가 없다." % (_rel(path), i + 1))
        if PLACEHOLDER_RE.search(p):
            # example 을 복사만 하고 안 채운 경우. **파일이 있는가**만 보면 통과하고
            # 명단이 통째로 비는데 아무 신호가 없다 — privacy 자리표시자와 같은 형태다
            raise ConfigError("%s 의 %d번째 path 가 예시 자리표시자다: %s — 실제 경로로 채울 것."
                              % (_rel(path), i + 1, p))
        p = os.path.expanduser(p)
        key = os.path.realpath(p)
        if key in seen:
            # 같은 루트를 두 번 읽으면 파일 수가 부풀어 「몇 개를 읽었나」가 거짓이 된다
            raise ConfigError("%s 의 %d번째 path 가 %d번째와 같은 곳을 가리킨다: %s"
                              % (_rel(path), i + 1, seen[key], p))
        seen[key] = i + 1
        out.append({"label": str(s.get("label") or "").strip(), "path": p, "configured": True})
    return out


def scan_sources(sources, window_sec=None):
    """루트별로 세션 파일을 모으고 **읽은 곳과 못 읽은 곳을 갈라서** 낸다.

    반환 `{"files": [활성 파일], "roots": [{label, path, state, files, active}]}`.
    state 는 셋이다:

      ok          열었다. `files=0` 이면 **진짜 조용한 것**이지 설정 오류가 아니다
      missing     경로가 없다 — 설정 오류
      unreadable  있는데 못 연다(권한·마운트) — 고장

    「있는데 0개」와 「없는 곳」을 뭉개면 명단 0명이 「아무도 일 안 함」인지
    「다른 홈을 보고 있음」인지 안 갈린다 (devops 판정).
    """
    now = time.time()
    window_sec = window_sec or office()["active_window_sec"]
    files, roots = [], []
    for s in sources:
        root = s["path"]
        row = {"label": s.get("label") or "", "path": root, "state": "ok",
               "files": 0, "active": 0, "configured": bool(s.get("configured"))}
        try:
            if not os.path.exists(root):
                row["state"] = "missing"
            elif not os.path.isdir(root):
                row["state"] = "unreadable"
            else:
                os.listdir(root)      # 권한 없음을 「비어 있음」으로 읽지 않으려고 먼저 연다
                # 한 겹 깊이만 센다. `<세션>/subagents/…` 는 팀원이 아니라 세션의 하위
                # 실행이다 — 넣으면 한 사람이 수십 명으로 보인다(dev2 실측: 이 깊이를
                # 합치면 370건이 나오는데 세션 본체는 15건이다). 하위 실행은 build_state 가
                # 그 세션(팀장) 하나에 딸린 crew 로 따로 읽는다 — 이 목록에는 계속 안 들어온다
                for p in glob.glob(os.path.join(root, "*", "*.jsonl")):
                    try:
                        age = now - os.path.getmtime(p)
                    except OSError:
                        continue      # 훑는 사이 사라진 파일
                    row["files"] += 1
                    if age < window_sec:
                        row["active"] += 1
                        files.append(p)
        except OSError as e:
            row["state"] = "unreadable"
            row["error"] = e.strerror or str(e)
        roots.append(row)
    return {"files": files, "roots": roots, "unread": []}


def candidate_sources(sources):
    """설정에 없지만 **실제로 존재하는** 세션 홈. 읽지는 않고 알리기만 한다.

    자동 편입 vs 알리기만 → **알리기만**. 다중 사용자 PC 에서 남의 홈까지 빨아들이면
    관측이 아니라 창작이고(전 규칙이 「관측한 것만 그린다」이다), 반대로 조용히 두면
    지금 문제가 그대로 남는다 — 기본값이 한 곳이면 대부분 기본값으로 돌리고 반쪽짜리
    명단을 전부로 믿는다(devops). **존재하는 것을 열거하는 것은 관측**이라 여기까지가 선이다.
    사용자명은 추측하지 않는다 — glob 으로 있는 것만 편다.
    """
    seen = {os.path.realpath(s["path"]) for s in sources}
    cands = [os.path.expanduser("~/.claude/projects")]
    if os.path.isdir("/mnt"):
        cands += sorted(glob.glob("/mnt/*/Users/*/.claude/projects"))   # WSL — 같은 PC 의 Windows 홈
    out = []
    for p in cands:
        rp = os.path.realpath(p)
        if rp in seen or not os.path.isdir(p):
            continue
        seen.add(rp)
        out.append(p)
    return out


def mask_root(p, privacy):
    """소스 루트 경로 표시용 마스킹.

    `mask_text` 는 홈 접두를 통째로 `~` 로 접는다. 가리기엔 맞지만 **서로 다른 두 홈이
    똑같이 `~/.claude/projects` 가 된다** — 실측으로 확인했다. 그러면 「읽는 곳」과
    「읽지 않는 곳」이 화면에서 **같은 글자**가 되고, 이 기능이 하려던 구분이 바로
    그 자리에서 없어진다. 그래서 여기서는 **세그먼트 단어 마스킹만** 쓴다:
    이름은 `▮` 가 되고 `/home/▮` 과 `/mnt/c/Users/▮` 는 갈린다.

    다만 마스크 단어가 홈 이름을 안 덮는 설정도 있다. 그때는 실명이 그대로 남으므로
    **접두 접기로 되돌린다** — 구분보다 가리기가 먼저다 (fail-closed).
    """
    homes, words = privacy
    shown = mask_text(p, [], words)
    low = shown.replace("\\", "/").lower()
    for h in homes:
        if h and h.replace("\\", "/").lower() in low:
            return mask_text(p, homes, words)
    return shown


def source_kind(path):
    """루트의 **종류 키**. 경로가 아니라 「어떤 자리인가」만 말한다.

    `home` 사용자 홈 밑 · `mounted` 마운트된 다른 OS 의 사용자 홈 · `custom` 그 밖.
    문구(「홈」·「Windows 홈」)는 화면 몫이다 — 수집기는 라벨을 안 낸다.
    """
    q = os.path.realpath(path or "").replace("\\", "/")
    if re.match(r"^/mnt/[a-z]/Users/", q, re.I):
        return "mounted"
    home = os.path.realpath(os.path.expanduser("~"))
    if q == home or q.startswith(home + "/"):
        return "home"
    return "custom"


def source_rows(scan, privacy=([], [])):
    """화면에 낼 루트 목록. ⚠ **경로를 안 낸다.**

    종전엔 마스킹된 절대경로(`/home/▮/.claude/projects`)를 실었다. 라벨이 있으면
    화면에 안 뜨지만 **그건 설정에 의존하는 안전**이다 — 라벨을 안 단 설정에서는 그 자리에
    경로가 뜨고, 공개되면 **남의 경로**가 거기 뜬다. 반출 범위에서 세운 원칙 그대로
    **값을 아예 안 만든다.**

    ⚠ **구분을 포기한 건 아니다.** `index`(설정 순서)가 설정 파일의 몇 번째 줄인지를
    가리키고, `kind` 가 어떤 종류의 자리인지 말한다. 라벨은 설정에 적힌 **관찰값**이라
    그대로 통과하고(방 이름과 같은 층위), 없으면 빈 문자열이다 — 부르는 말은 화면 몫.

    콘솔 로그(`source_summary`)에는 마스킹된 경로가 그대로 남는다. **채널이 다르다** —
    로그는 자기 기계를 고칠 운영자에게 가고, `state.json` 은 캡처돼 밖으로 나간다.
    """
    rows, used = [], {}
    for i, r in enumerate(scan.get("roots", [])):
        row = dict(r)
        row.pop("path", None)           # **경로는 안 낸다**
        row["index"] = i + 1            # 설정 파일의 몇 번째인가
        row["kind"] = source_kind(r["path"])
        key = row["label"] or row["kind"]
        n = used.get(key, 0) + 1
        used[key] = n
        row["dup"] = n
        rows.append(row)
    return rows


def config_hint(cfg):
    """설정이 비어 있을 때 **콘솔에 뜨는 안내.** 화면과 별개 채널이다.

    예시를 그대로 복사하면 방·부서가 비어 있다(예시가 가짜를 안 만들기로 했다).
    그때 화면만 비고 아무 말이 없으면 **「설정 미비」와 「조용한 하루」가 안 갈린다** —
    이 프로젝트가 반복해 밟은 형태다. 그래서 띄우는 사람이 바로 보게 한다.
    """
    lines = []
    rooms, teams = (cfg or {}).get("rooms") or {}, (cfg or {}).get("teams") or {}
    if rooms.get("state") in ("unset", "empty"):
        lines.append("[설정] 방 목록이 %s — config/rooms.example.json 을 rooms.local.json "
                     "으로 복사해 match 조각을 채워라. 지금은 프로젝트 판정이 안 붙는다."
                     % ("없다" if rooms.get("state") == "unset" else "비어 있다"))
    if teams.get("state") in ("unset", "empty"):
        lines.append("[설정] 부서 편성이 %s — config/teams.example.json 을 teams.local.json "
                     "으로 복사해 채워라. 지금은 전원이 「미배정」 방으로 간다."
                     % ("없다" if teams.get("state") == "unset" else "비어 있다"))
    return "\n".join(lines)


def source_summary(scan, privacy=([], [])):
    """기동·주기 로그 한 줄. 콘솔도 캡처되므로 여기서도 마스킹을 거친다."""
    what = {"missing": "경로 없음(설정 오류)", "unreadable": "못 읽음"}
    # ⚠ 콘솔은 **원본 roots** 를 본다. `source_rows` 는 화면용이라 경로를 안 내는데,
    # 여기서 그걸 쓰면 **라벨 없는 설정에서만 터진다** — 우리 설정엔 라벨이 있어
    # 안 걸리는 자리라 더 나쁘다. 채널이 다르면 재료도 다르게 집는다
    parts = ["%s %s" % (r.get("label") or mask_root(r["path"], privacy),
                        "파일 %d(활성 %d)" % (r["files"], r["active"])
                        if r["state"] == "ok" else what[r["state"]])
             for r in scan.get("roots", [])]
    out = "[소스] 읽는 곳 %d — %s" % (len(parts), " · ".join(parts))
    if scan.get("unread"):
        out += ("\n[소스] 읽지 않는 곳 %d — %s "
                "(config/sources.local.json 에 적으면 읽는다)"
                % (len(scan["unread"]),
                   ", ".join(mask_root(p, privacy) for p in scan["unread"])))
    return out


# ── 마스킹 (design 규격 §5-3) ────────────────────────────────────
# 이 화면은 캡처·블로그 재료가 될 물건이다. 표시 계층에서 자르는 것으로는 부족하고
# **수집기 출력(state.json)에 애초에 들어가지 않아야** 한다 — state.json 자체를
# 누가 열어볼 수도, 첨부할 수도 있기 때문.
# 목록(config/privacy.json)은 그 자체가 민감해서 gitignore 대상이다 (예시만 커밋).

def _load_privacy():
    path = os.path.join(ROOT, "config", "privacy.json")
    if not os.path.exists(path):
        # fail-closed. 이 파일은 gitignore 대상이라 **새로 클론한 사람은 기본값이
        # 무마스킹**이고 그게 곧장 HTTP 로 나간다(QA 지적). 덜 민감한 rooms 는
        # 없으면 종료하는데 여기만 계속 돌던 건 심각도가 뒤집힌 것이었다.
        raise ConfigError("config/privacy.json 이 없다 — 마스킹 없이는 기동하지 않는다. "
                          "privacy.example.json 을 복사해 채울 것.")
    p = read_json(path, "마스킹 목록")
    if not isinstance(p, dict):
        raise ConfigError("%s 의 최상위가 객체가 아니다 — 마스킹 설정을 못 읽는다." % _rel(path))

    def real(v):
        # `<실명>` 같은 예시 자리표시자는 값이 아니다. 파일이 있는가만 보고 통과시키면
        # **example 을 그대로 복사한 사람은 마스킹이 켜진 채 아무것도 안 지운다** —
        # 기동도 화면도 정상이라 아무 신호가 없다(devops 실측: 3/3 통과). ②와 같은
        # 성질이라 같은 방식으로 막는다. 임계값이 아니라 **형태** 판정이라 틀릴 수 없다.
        # 자리표시자는 항목 전체(`<실명>`)일 수도, 경로 **안에** 박힌 형태
        # (`/home/<user>`)일 수도 있다. 전체 형태만 보면 후자가 통과한다(실측).
        v = (v or "").strip()
        return bool(v) and not re.search(r"<[^>]*>", v)

    homes = sorted([h for h in p.get("home_prefixes", []) if real(h)], key=len, reverse=True)
    words = [w.lower() for w in p.get("mask_words", []) if real(w)]
    if not homes and not words:
        raise ConfigError("config/privacy.json 에 실제 값이 없다 — example 의 자리표시자(<…>)만 남아 있으면 "
                          "마스킹이 켜진 채 아무것도 지우지 않는다. 홈 경로와 마스크 단어를 채울 것.")
    return homes, words


# ── 설정을 언제 다시 읽는가 ─────────────────────────────────────
# 기동 때 한 번만 읽으면 **고쳐도 안 먹는다** — 그건 「설정 가능」이 아니다
# (PM 실측 2026-09-09: 부서 편성에 두 명을 넣고 7초 뒤에도 화면이 미배정이었다).
# 플랫폼화 명세가 「방·부서는 설정으로 고친다」를 전제로 서 있으므로 여기서 닫는다.

def _strict(fn):
    """기동 경로 — 설정을 못 읽으면 **어디가 깨졌는지 말하고 종료**한다."""
    try:
        return fn()
    except ConfigError as e:
        sys.exit(str(e))


def load_config():
    return _strict(_load_config)


def load_privacy():
    return _strict(_load_privacy)


def load_sources():
    return _strict(_load_sources)


# ── 검출 어휘 ───────────────────────────────────────────────────
# ⚠ **화면 언어와 다른 축이다.** 화면을 en 으로 바꿔도 이 목록은 그대로 둔다 —
# 여기 적히는 것은 「우리가 무슨 말로 부르나」가 아니라 **「관찰 대상이 무슨 말을 쓰나」**다.
# 종전엔 판정이 한글 리터럴에 직접 걸려 있었다(i18n 설계 §3-b, 계층 D):
#   `("permission" in msg.lower() or "권한" in msg)` · `startswith("[차단]")`
# 앞의 것은 Claude Code 메시지가 사용자 로케일을 따르므로 **이미 로케일 종속**이었고,
# 뒤의 것은 **우리 팀 규약**이라 다른 팀엔 안 맞는다. 기본값에 두 언어를 다 넣어
# 우리도 안 깨지고 남도 쓰게 한다. 스택 자국(테스트 러너·확장자)도 같은 축이다.
DEFAULT_SIGNALS = {
    "blocked_markers": ["[차단]", "[BLOCKED]"],
    "permission_markers": ["permission", "권한"],
    "wait_commands": [r"\b(sleep|wait)\b"],
    "save_commands": [r"git\s+(commit|add|stage)"],
    "deploy_commands": [r"(git\s+push|scp|rsync|schtasks|deploy|ssh )"],
    "test_commands": [r"(vitest|playwright|pytest|jest|npm (run )?test|--list|--check)"],
    "review_commands": [r"^(ls|cat|head|tail|curl|find|grep|rg|wc|stat|git (status|log|diff|show))\b"],
    "code_ext": [".ts", ".tsx", ".js", ".jsx", ".py", ".java", ".css", ".html", ".sh", ".sql"],
    "doc_ext": [".md", ".txt", ".rst", ".adoc"],
    "conf_ext": [".json", ".yaml", ".yml", ".toml", ".ini", ".env", ".xml"],
}

_SIGNALS = None


def _load_signals():
    """`config/signals.local.json` 을 얹은 검출 어휘. 없으면 기본값.

    ⚠ **키 단위 교체다**(합치기가 아니다). 한 항목만 적으면 그 항목의 기본값은
    사라진다 — 「내 팀 꼬리표만 쓰겠다」가 가장 흔한 요구라 그쪽을 기본으로 뒀다.
    두 언어를 다 쓰려면 둘 다 적는다. 예시 파일에 명시했다.
    """
    global _SIGNALS
    sig = {k: list(v) for k, v in DEFAULT_SIGNALS.items()}
    path = os.path.join(ROOT, "config", "signals.local.json")
    if os.path.exists(path):
        user = read_json(path, "검출 어휘")
        if not isinstance(user, dict):
            raise ConfigError("%s 의 최상위가 객체가 아니다." % _rel(path))
        for k, v in user.items():
            if k.startswith("_"):
                continue
            if k not in DEFAULT_SIGNALS:
                # 오타를 조용히 흡수하면 「적었는데 안 먹는다」가 된다
                raise ConfigError("%s 에 모르는 항목 %r — 쓸 수 있는 것: %s"
                                  % (_rel(path), k, ", ".join(sorted(DEFAULT_SIGNALS))))
            if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
                raise ConfigError("%s 의 %r 은 문자열 목록이라야 한다." % (_rel(path), k))
            if v:
                sig[k] = v
    _SIGNALS = sig
    return sig


def load_signals():
    return _strict(_load_signals)


def signals():
    """지금 쓰는 검출 어휘. 아직 안 읽었으면 읽는다(검사·단발 호출용)."""
    return _SIGNALS if _SIGNALS is not None else load_signals()


# ── 무인 실행기 레지스트리 (docs/runner-spec-v1.md §4-1) ─────────
# 작업(`<소유>/<작업>`) → 그 스크립트가 이미 쓰는 「지금 상태」 JSON 과 timeout.
# 경로가 기계마다 달라(실명이 든다) gitignore 사본이고 `runners.example.json` 만 저장소에 있다.
# ⚠ **없음은 기동 거부가 아니다** — 보조 신호다. 없으면 트랜스크립트 판정(가동·끝남·끊김)만 쓴다.
#    다만 **못 읽음·자리표시자는 고장**이다(read_json 과 같은 축 — 「없음」으로 위장시키지 않는다).
RUNNER_TIMEOUT_DEFAULT = 3600   # 명세 §3-1. work_sec(180)이 아니다 — 실행기 활동 줄 간격 최대 505초 실측
RUNNER_ENDED_KEEP_SEC = 600     # 명세 §5-3. 「끝남」만 10분 — 실패·죽음·끊김·보류는 다음 실행까지
RUNNER_KEY_RE = re.compile(r"^([A-Za-z가-힣][\w가-힣.\- ]{0,23})/([a-z0-9-]{1,32})$")


def _load_runners():
    path = os.path.join(ROOT, "config", "runners.local.json")
    if not os.path.exists(path):
        return {}
    data = read_json(path, "실행기 레지스트리")
    if not isinstance(data, dict):
        raise ConfigError("%s 의 최상위가 객체가 아니다." % _rel(path))
    out = {}
    for k, v in data.items():
        if k.startswith("_"):
            continue
        if not RUNNER_KEY_RE.match(k):
            raise ConfigError("%s 의 키 %r 가 「<소유>/<작업>」 꼴이 아니다 — 작업은 [a-z0-9-]{1,32}."
                              % (_rel(path), k))
        if not isinstance(v, dict):
            raise ConfigError("%s 의 %s 값이 객체가 아니다." % (_rel(path), k))
        bad = [x for x in v if not x.startswith("_") and x not in ("status", "timeout_sec")]
        if bad:
            raise ConfigError("%s 의 %s 에 모르는 항목 %r — 쓸 수 있는 것: status, timeout_sec"
                              % (_rel(path), k, bad[0]))
        st = v.get("status")
        if st is not None:
            if not isinstance(st, str) or not st.strip():
                raise ConfigError("%s 의 %s.status 는 경로 문자열이라야 한다: %r" % (_rel(path), k, st))
            if PLACEHOLDER_RE.search(st):
                # 예시를 복사만 하고 안 채운 경우 — 「결과 파일 없음」으로 조용히 물러서면 설정이 먹은 줄 안다
                raise ConfigError("%s 의 %s.status 가 예시 자리표시자다: %s — 실제 경로로 채울 것."
                                  % (_rel(path), k, st))
        t = v.get("timeout_sec", RUNNER_TIMEOUT_DEFAULT)
        if not isinstance(t, (int, float)) or isinstance(t, bool) or t <= 0:
            raise ConfigError("%s 의 %s.timeout_sec 는 양수라야 한다: %r" % (_rel(path), k, t))
        out[k] = {"status": os.path.expanduser(st) if st else None, "timeout_sec": t}
    return out


def load_runners():
    return _strict(_load_runners)


CONFIG_FILES = ("rooms.local.json", "rooms.json", "teams.local.json", "team.json",
                "sources.local.json", "privacy.json", "signals.local.json",
                "office.local.json", "runners.local.json")


def config_stamp():
    """설정 파일들의 (mtime, 크기) 지문. 안 바뀌면 재파싱을 건너뛴다 — 5초 주기다."""
    out = {}
    for n in CONFIG_FILES:
        try:
            st = os.stat(os.path.join(ROOT, "config", n))
            out[n] = (st.st_mtime_ns, st.st_size)
        except OSError:
            out[n] = None       # 없음도 지문의 일부다 — 파일이 생기는 것도 변화다
    return out


class Config:
    """살아 있는 설정. 주기마다 지문을 보고 **바뀐 때만** 다시 읽는다.

    ⚠ **도는 중의 「못 읽음」은 종료가 아니다.** 사람이 편집하는 파일은 깨진 JSON 을
    반드시 지나므로, 기동 때와 같은 판정을 쓰면 **설정을 고칠 때마다 서버가 죽는다.**
    그렇다고 조용히 넘어가면 고장이 「없음」으로 위장된다 — 오늘 네 번 밟은 그 형태다.
    그래서 **옛 설정을 계속 쓰고, 못 읽었다는 사실을 state.json 과 콘솔로 낸다.**
    """

    def __init__(self):
        self.stamp = None
        self.rooms, self.team, self.cfg = [], {}, {}
        self.sources, self.privacy = [], ([], [])
        self.runners = {}           # 실행기 레지스트리 (없으면 빈 것 — 보조 신호)
        self.error = None           # 도는 중에 못 읽은 사유 (화면 몫)
        self.ok_at = None           # 마지막으로 **성공**한 시각

    def load(self, strict=False):
        """바뀌었으면 다시 읽는다. 실제로 갈아 끼웠으면 True."""
        stamp = config_stamp()
        if stamp == self.stamp and self.ok_at:
            return False
        try:
            rooms, team, cfg = _load_config()
            privacy = _load_privacy()
            sources = _load_sources()
            _load_signals()         # 검출 어휘도 같이 살아 있는다 (모듈 전역에 실린다)
            _load_office()          # 임계·축도 같이. 고쳐도 안 먹으면 「설정 가능」이 아니다
            runners = _load_runners()
        except ConfigError as e:
            if strict:
                sys.exit(str(e))
            # 같은 오류를 5초마다 다시 파싱하지 않으려고 지문은 갱신한다.
            # 옛 rooms·privacy·sources 는 **그대로 살아 있다** (마스킹도 그대로 — 이쪽이
            # fail-closed 다. privacy.json 이 사라져도 무마스킹으로 안 떨어진다)
            self.stamp, self.error = stamp, str(e)
            # flush — 서버는 파이프로 띄우는 물건이라 안 흘리면 **로그가 안 남는다**
            # (실측: 재기동 뒤 로그 파일이 계속 비어 있어서 리로드가 안 된 줄 알았다)
            print("[설정] 다시 읽지 못했다 — 옛 설정을 계속 쓴다: %s"
                  % str(e).splitlines()[0], flush=True)
            return False
        self.stamp, self.error, self.ok_at = stamp, None, time.time()
        self.rooms, self.team, self.cfg = rooms, team, cfg
        self.privacy, self.sources = privacy, sources
        self.runners = runners
        return True

    def as_state(self):
        """화면에 낼 설정 상태. 못 읽고 있으면 **얼마나 오래**인지까지 낸다."""
        c = dict(self.cfg)
        c["reload"] = {"state": "stale" if self.error else "ok",
                       "error": self.error or "",
                       "age_sec": int(time.time() - (self.ok_at or time.time()))}
        return c


def mask_text(s, homes, words):
    """홈 경로는 ~ 로 접고, 마스크 단어가 든 경로 세그먼트는 통째로 지운다.

    세그먼트 단위인 이유: 단어만 도려내면 `C:\\Users\\▮\\.ssh` 처럼 구조가 남아
    무엇이 가려졌는지가 오히려 드러난다. 세그먼트째 ▮ 로 바꾸면 길이 정보도 안 샌다.
    """
    # **항상 str 을 돌려준다.** 「입력이 falsy 면 입력 그대로」는 호출부마다 None 처리를
    # 기억하게 만드는 계약이고, 실제로 그 탓에 회귀가 났다 — 컷을 마스킹 뒤로 옮기면서
    # `mask_text(...)[:80]` 이 되자 text 가 None 인 세션 하나에 수집 주기 전체가 죽었다.
    # 반환 타입이 흔들리는 게 원인이었다(devops 진단).
    if not s:
        return ""
    for h in homes:
        s = s.replace(h, "~")
        # 윈도 경로는 대소문자를 안 가리고(C:/Users vs c:/users), JSON 안에서는
        # 역슬래시가 이스케이프돼 온다(C:\\Users). 두 변형도 같이 접는다.
        alt = h.replace("\\", "\\\\")
        if alt != h:
            s = s.replace(alt, "~")
        if re.search(re.escape(h), s, re.I):
            s = re.sub(re.escape(h), "~", s, flags=re.I)
        if alt != h and re.search(re.escape(alt), s, re.I):
            s = re.sub(re.escape(alt), "~", s, flags=re.I)
    if not words:
        return s
    out = []
    for token in re.split(r"([\s'\"]+)", s):
        if not token or token.isspace():
            out.append(token)
            continue
        token_cmp = token.replace("\\\\", "\\")   # JSON 이스케이프 복원 후 비교
        sep = "\\" if "\\" in token_cmp and "/" not in token_cmp else "/"
        token = token_cmp
        parts = token.split(sep)
        if len(parts) > 1:
            parts = ["▮" if any(w in p.lower() for w in words) else p for p in parts]
            token = sep.join(parts)
        elif any(w in token.lower() for w in words):
            token = "▮"
        out.append(token)
    return "".join(out)


def tail_entries(path, nbytes):
    """파일 꼬리의 완전한 JSONL 항목들. 첫 줄은 잘렸을 수 있어 버린다."""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        f.seek(max(0, size - nbytes))
        chunk = f.read().decode("utf-8", errors="replace")
    lines = chunk.splitlines()
    if size > nbytes:
        lines = lines[1:]
    out = []
    for line in lines:
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return out


def fp(text):
    """본문 매칭용 지문 — comms_digest.py 와 같은 규칙(공백 정규화 앞 80자)."""
    return re.sub(r"\s+", " ", (text or "").strip())[:80]


NAME_RE = re.compile(r"^[A-Za-z가-힣][\w가-힣.\- ]{0,23}$")
# 세션이 **스스로 선언한 이름** — `claude -n <이름>` 이 트랜스크립트 머리 줄에 `agentName` 으로,
# 창 제목이 `customTitle` 로 남는다(2026-10-13 실측: 최근 14개 중 11개 agentName, 나머지 customTitle).
# 「PM (2)」 같은 꼬리가 붙을 수 있어 괄호를 허용한다. 경로 꼴·긴 값은 이름이 아니다
DECL_RE = re.compile(r"^[A-Za-z가-힣][\w가-힣.\- ()]{0,23}$")


def _declared(e):
    """한 줄(JSON) 의 **최상위** `agentName`(1순위)/`customTitle` → 정제된 이름 or None.
    메시지 본문 안의 같은 낱말은 최상위가 아니라 안 잡힌다. 사이드체인(서브에이전트) 줄은 본류가 아니다."""
    if e.get("isSidechain"):
        return None, None
    out = []
    for k in ("agentName", "customTitle"):
        v = e.get(k)
        v = v.strip() if isinstance(v, str) else ""
        out.append(v if v and DECL_RE.match(v) else None)
    return out[0], out[1]


# ── 무인 실행기 판별 (docs/runner-spec-v1.md §2) ─────────────────
# 🔴 **범주는 `entrypoint` 로 가른다 — 이름 규약으로 가르지 않는다.** Claude Code 가 `claude -p` 에
# `sdk-cli`, 대화형에 `cli` 를 찍는다(2.1.301, 10-16 WSL 74개 전수 · 섞인 파일 0). 규약(`run:`)으로
# 가르면 규약을 잊은 호출 하나가 다시 사람으로 선다 — 규약은 사람이 지키는 것이고 entrypoint 는 사실이다.
# ⚠ 이 판별이 기대는 사실은 **그 두 값**이다. 세 번째 값이 오면 사람으로 그리되 `entrypoint_unknown` 을
# 낸다(조용히 틀리지 않게). 10-16 Windows 홈엔 이미 `claude-vscode` 11개가 있다(전부 24h 창 밖).
# 값이 **없는** 파일(옛 형식·97B 빈 껍데기 9개)은 경고하지 않는다 — 모르는 값이 아니라 없는 칸이다.
EP_PERSON, EP_RUNNER = "cli", "sdk-cli"
# `-n "run:<소유>/<작업>"` — **방·작업 이름을 알려 주는 데만** 쓴다. DECL_RE 는 일부러 안 넓힌다:
# `run:` 이 사람 이름 검사를 못 통과하는 것이 두 번째 방어선이다(명세 §2-2).
RUN_RE = re.compile(r"^run:([A-Za-z가-힣][\w가-힣.\- ]{0,23})/([a-z0-9-]{1,32})$")
HEAD_FACT_BYTES = 262_144       # 첫 줄(queue-operation)에 프롬프트 원문이 통째로 실린다 — 실측 3KB+
_HEAD_FACTS = {}                # 경로 → 머리 사실. entrypoint·시작 시각은 한 파일 안에서 안 바뀐다


def head_facts(path):
    """트랜스크립트 **머리**의 사실: `entrypoint`·첫 timestamp(=시작)·실행기 이름(`run:` 꼴 원문).

    이름은 DECL_RE 를 안 거친 **원문**에서 RUN_RE 로만 뽑는다 — 사람 이름 칸(`_declared`)과 섞지 않는다.
    entrypoint 를 찾았을 때만 캐시한다(아직 첫 활동 줄이 안 써진 새 파일은 다음 틱에 다시 본다).
    """
    hit = _HEAD_FACTS.get(path)
    if hit is not None:
        return hit
    out = {"entrypoint": None, "start": None, "run": None}
    try:
        with io.open(path, encoding="utf-8", errors="replace") as f:
            head = f.read(HEAD_FACT_BYTES)
    except OSError:
        return out
    lines = head.splitlines()
    if len(head) >= HEAD_FACT_BYTES:
        lines = lines[:-1]                  # 잘린 끝줄
    for line in lines:
        if out["start"] is None or '"entrypoint"' in line or '"agentName"' in line \
                or '"customTitle"' in line:
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if e.get("isSidechain"):
                continue
            if out["start"] is None and e.get("timestamp"):
                out["start"] = e["timestamp"]
            if out["entrypoint"] is None and isinstance(e.get("entrypoint"), str) and e["entrypoint"]:
                out["entrypoint"] = e["entrypoint"]
            if out["run"] is None:
                for k in ("agentName", "customTitle"):
                    v = e.get(k)
                    m = RUN_RE.match(v.strip()) if isinstance(v, str) else None
                    if m:
                        out["run"] = (m.group(1), m.group(2))
                        break
        if out["entrypoint"] and out["run"]:
            break
    if out["entrypoint"]:
        _HEAD_FACTS[path] = out
    return out


def is_runner_file(path):
    return head_facts(path)["entrypoint"] == EP_RUNNER


def declared_names(files, known, nbytes=8192):
    """아직 이름이 없는 세션의 **머리 8KB** 에서 선언 이름을 읽는다 — 매 틱 돌려도 싸다.

    메시지 지문은 누군가와 주고받기 전엔 못 잡고, 전체 스캔은 5분에 한 번이다. 새 세션이 그 사이
    guest 로 뜨면 관제가 「누가 왔는지」를 5분 모른다 — 머리 줄은 뜨는 순간부터 있다.
    무인 실행기는 사람 이름을 안 받는다(명세 §6-4) — `agentName: figma` 처럼 DECL_RE 를 통과해도.
    """
    out = {}
    for path in files:
        sid = os.path.basename(path)[:8]
        if sid in known or is_runner_file(path):
            continue
        try:
            with io.open(path, encoding="utf-8", errors="replace") as f:
                head = f.read(nbytes)
        except OSError:
            continue
        name = title = None
        for line in head.splitlines():
            if '"agentName"' not in line and '"customTitle"' not in line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            a, c = _declared(e)
            name = name or a
            title = title or c
        if name or title:
            out[sid] = name or title
    return out


def resolve_names(files, pins):
    """sid8 → 이름. 같은 메시지가 양쪽 트랜스크립트에 남는 것을 지문으로 잇는다.

    두 방향을 다 쓴다:
      보낸 쪽  수신자 기록의 「발신자 이름」  → 발신 sid 의 이름
      받은 쪽  발신자 기록의 `to` 값        → 수신 sid 의 이름
    두 번째가 명명 보강이다(PM 5순위) — **한 번도 안 보냈어도 받기만 하면 이름이 붙는다.**
    보내야만 이름이 생기던 시절엔 조용히 듣기만 하는 세션이 영영 guest 였다.
    """
    delivered = {}   # fp(body) -> (발신자 이름, 수신 sid)
    sent = []        # (발신 sid, fp(message), to)
    decl_name, decl_title = {}, {}   # sid -> 세션이 스스로 선언한 이름 (agentName / customTitle)
    for path in files:
        sid = os.path.basename(path)[:8]
        if is_runner_file(path):
            # 무인 실행기는 이름 캐시·지문 어디에도 안 들어간다(명세 §6-4). 들어가면 사람 이름이 붙어 선다
            continue
        # 꼬리만 보면 대화가 긴 세션의 옛 메시지를 놓친다 — 실측: devops·loganalyst 가
        # 34MB 트랜스크립트의 스캔 범위 밖으로 밀려 영영 guest 였다. 전체를 읽되
        # **줄 단위 문자열 필터로 JSON 파싱을 소수 줄로 줄인다**(comms_digest.py 방식).
        try:
            with io.open(path, encoding="utf-8", errors="replace") as f:
                for line in f:
                    has_peer = '"peer"' in line and '"origin"' in line
                    has_send = '"SendMessage"' in line and '"tool_use"' in line
                    has_decl = '"agentName"' in line or '"customTitle"' in line
                    if not (has_peer or has_send or has_decl):
                        continue
                    try:
                        e = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if has_decl:
                        # 선언 이름: `agentName` 은 **첫** 값(머리 줄), `customTitle` 은 **마지막** 값(바꿀 수 있다)
                        a, c = _declared(e)
                        if a and sid not in decl_name:
                            decl_name[sid] = a
                        if c:
                            decl_title[sid] = c
                    o = e.get("origin") or {}
                    if o.get("kind") == "peer" and o.get("name"):
                        delivered[fp(o.get("body", ""))] = (o["name"], sid)
                    for b in ((e.get("message") or {}).get("content") or []):
                        if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "SendMessage":
                            inp = b.get("input") or {}
                            sent.append((sid, fp(inp.get("message", "")), str(inp.get("to") or "")))
        except OSError:
            continue
    names = {}
    for sid, f, to in sent:
        hit = delivered.get(f)
        if not hit:
            continue
        sender_name, receiver_sid = hit
        names[sid] = sender_name
        # `to` 는 소켓 주소(uds:/…)일 수도 있으니 사람 이름 꼴만 채택한다
        to = re.sub(r"\s*\[[^\]]*\]\s*$", "", (to or "").strip())
        if to and NAME_RE.match(to):
            names.setdefault(receiver_sid, to)
    # 한 번 판별한 이름은 누적 캐시에 남긴다. 지문 대조는 트랜스크립트 꼬리만 보므로
    # 대화가 길어지면 옛 메시지가 스캔 범위 밖으로 밀려 **이미 알던 이름을 잃는다**
    # (실측: QA2 가 guest 로 강등됐다). 캐시가 없으면 화면이 시간이 갈수록 가난해진다.
    cache_path = os.path.join(HERE, "out", "names.json")
    cached = {}
    try:
        with io.open(cache_path, encoding="utf-8") as f:
            cached = json.load(f)
    except Exception:
        pass
    cached.update(names)          # 새 판별이 옛 캐시를 이긴다 (세션 id 재사용 대비)
    # 🔴 **선언이 지문을 이긴다.** 지문은 「남이 그 세션을 뭐라 불렀나」고 선언은 「그 세션이 누구인가」다 —
    # 둘이 갈리면 선언이 맞다. 메시지 한 통 없이도, `/clear`(sid 그대로)·재기동(새 파일 머리에 다시 적힌다) 뒤에도 선다.
    for sid in set(decl_name) | set(decl_title):
        cached[sid] = decl_name.get(sid) or decl_title.get(sid)
    try:
        os.makedirs(os.path.dirname(cache_path), exist_ok=True)
        tmp = cache_path + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            json.dump(cached, f, ensure_ascii=False, indent=1)
        os.replace(tmp, cache_path)
    except Exception:
        pass
    cached.update(pins)   # 수동 고정이 자동 판별·캐시를 이긴다
    return cached


# ── 훅 신호 (입력 대기 판정) ─────────────────────────────────────
# 트랜스크립트만으로는 「멈춰서 기다리는 중」과 「그냥 조용한 중」이 같은 얼굴이다.
# 훅이 붙으면 그 순간을 정확히 안다. **훅이 없으면 이 함수는 아무것도 하지 않는다** —
# 없는 신호를 추정으로 메우지 않는다(근사를 확정처럼 그리는 게 제일 나쁜 화면이다).
HOOKS_DIR = os.path.join(HERE, "out", "hooks")
WAIT_STALE_SEC = 1800      # 이보다 오래된 훅 기록은 현재 상태의 근거가 못 된다

# 훅 이벤트 → 대기 사유. Notification 은 payload 에 따라 더 갈린다.
# ⚠ `status.waiting`(사람이 개입해야 함) 과 `act.wait`(기계가 알아서 기다림)은
# 상태판에서 **정반대 신호**다. 어미로 가른다 — 「…필요」 vs 「…대기」 (design 확정).
# 훅 이벤트 → **대기 사유 키**. 라벨은 화면 사전(`wait.<key>`)이 붙인다.
WAIT_REASON = {
    "Stop": "stop",
    "Notification": "notification",
    "PermissionRequest": "permission",
}


def hook_state(sid_full):
    """세션의 마지막 훅 이벤트 → (대기 여부, 사유). 훅 기록이 없으면 (None, "")."""
    path = os.path.join(HOOKS_DIR, str(sid_full) + ".jsonl")
    if not os.path.exists(path):
        return None, ""
    try:
        with io.open(path, encoding="utf-8") as f:
            lines = f.readlines()[-40:]
    except OSError:
        return None, ""
    last = None
    for line in reversed(lines):
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        last = e
        break
    if not last:
        return None, ""
    at = _parse_ts(last.get("ts"))
    if at is not None and time.time() - at > WAIT_STALE_SEC:
        return None, ""            # 오래된 기록은 지금을 말해 주지 못한다
    ev = last.get("hook_event_name") or last.get("hookEventName") or ""
    if ev == "UserPromptSubmit":
        return False, ""           # 입력이 들어왔다 = 대기 끝
    if ev in WAIT_REASON:
        reason = WAIT_REASON[ev]
        # 권한 요청 알림은 사유가 더 구체적이다. 어휘는 **설정**에서 온다 —
        # Claude Code 메시지가 사용자 로케일을 따르므로 여기가 이미 로케일 종속이었다
        msg = str(last.get("message") or "")
        low = msg.lower()
        if ev == "Notification" and any(w.lower() in low for w in signals()["permission_markers"]):
            reason = "permission"
        return True, reason
    return None, ""


# ── 정체성 슬롯 배정 (rig §4-2, 임의 팀 확장) ────────────────────
# 이름→색 dict 를 화면에 박아 두면 팀이 9명을 넘는 순간 못 쓴다. 규칙으로 바꾼다:
#   · 색은 **검증된 10색 풀**에서만 (풀 확장은 검증 의무가 규격에 있다)
#   · 배정은 **등록 순서 고정 슬롯** — 이름 해시 금지(한 글자만 바뀌어도 색이 튄다)
#   · 11명째부터 색을 돌려 쓰되 **(색, 소품) 쌍은 팀 안에서 유일**. 10×12 = 120명
#   · 121명째는 모노그램 폴백(라틴 2글자)
PALETTE_N, PROP_N = 10, 12


def assign_slots(names, team, team_path):
    """이름 → (palette_slot, prop_slot). 새 이름만 이어 붙이고 파일에 고정한다."""
    slots = team.setdefault("slots", {})
    alias = team.get("aliases", {})           # 새 이름 → 옛 이름(같은 사람이면 슬롯 유지)
    taken = {(v.get("palette_slot"), v.get("prop_slot")) for v in slots.values()}
    changed = False
    for name in names:
        key = alias.get(name, name)
        if key in slots:
            continue
        # 등록 순서대로: 색을 1→10 순환, 이미 쓰인 (색, 소품) 조합을 피해 소품을 돌린다
        n = len(slots)
        pal = n % PALETTE_N + 1
        prop = n // PALETTE_N + 1
        while prop <= PROP_N and (pal, prop) in taken:
            prop += 1
        if prop > PROP_N:                     # 120명 소진 — 모노그램 폴백
            slots[key] = {"palette_slot": pal, "prop_slot": 0,
                          "monogram": _monogram(key)}
        else:
            slots[key] = {"palette_slot": pal, "prop_slot": prop}
            taken.add((pal, prop))
        changed = True
    if changed:
        try:
            # 내부용 키(_path)는 설정 파일에 남기지 않는다
            out = {k: v for k, v in team.items() if not k.startswith("_") or k == "_comment"}
            # 원자적 교체 — 5초 루프가 사람이 편집·커밋하는 파일을 덮어쓴다.
            # truncate 후 dump 중에 죽으면 잘린 채 남아 기동 거부 + 운영자 pins·slots 소실
            if not team_path:
                # 저장할 자리가 없으면 **안 쓴다.** 종전엔 `"" + ".tmp"` 가 되어
                # **작업 디렉터리에 `.tmp` 를 흘렸다**(검사에서 두 번 실제로 흘렸다).
                # 「어디에 쓸지 모른다」의 답은 「아무 데나」가 아니다
                return slots
            tmp = team_path + ".tmp"
            with io.open(tmp, "w", encoding="utf-8") as f:
                json.dump(out, f, ensure_ascii=False, indent=2)
            os.replace(tmp, team_path)
        except Exception:
            pass
    return {n: slots.get(alias.get(n, n), {}) for n in names}


def _monogram(name):
    """가슴 모노그램 — 라틴·숫자 2글자. 한글은 5.4px 원에서 깨진다(규격)."""
    latin = re.sub(r"[^A-Za-z0-9]", "", name)
    return (latin[:2] or "??").upper()


def parse_name(raw, where, default_lang):
    """설정의 이름 하나 → (정체성, 언어별 이름 or None).

    **형태가 의도를 말한다** (planner i18n §12):

      `"개발"`                    모든 언어 공통이라는 **의도**. 표식 없음(None)
      `{"ko":"개발","en":"Dev"}`  언어별. 정체성은 기본 언어 칸
      `{"ko":"개발"}`             자리를 만들고 안 채웠다 → 폴백 + 표식
      `{}` · `""` · 그 밖         **기동 거부** — 형태 판정이라 틀릴 수 없다

    ⚠ 문자열과 「객체인데 한 칸」을 **같은 값으로 내면 안 된다.** 전자는 의도고
    후자는 결손이라, 뭉개면 **의도한 단일 이름에 「번역 없음」 딱지가 붙는다.**

    **값의 내용은 검증하지 않는다** — 남의 팀 이름이다.
    """
    if isinstance(raw, str):
        if not raw.strip():
            raise ConfigError("%s 의 이름이 비어 있다." % where)
        return raw, None
    if isinstance(raw, dict):
        if not raw or not all(isinstance(k, str) and isinstance(v, str) and v.strip()
                              for k, v in raw.items()):
            raise ConfigError(
                "%s 의 이름 형태가 규격에 없다: %r — 문자열(모든 언어 공통)이거나 "
                "{\"ko\": \"…\", \"en\": \"…\"} 꼴이라야 하고 칸이 비면 안 된다." % (where, raw))
        ident = raw.get(default_lang) or next(iter(raw.values()))
        return ident, dict(raw)
    raise ConfigError("%s 의 이름은 문자열이거나 객체라야 한다: %r" % (where, raw))


def collect_names(entries, kind, default_lang):
    """방·부서 목록의 이름을 한 규칙으로 편다. 반환 (이름표, 경고).

    **두 축이 같은 규칙**이다 — 한쪽만 다국어로 만들면 `axis` 를 project 로 바꾸는
    순간 이름이 되돌아간다(내 제약 4, 명세 §12-4).
    """
    names, warns, langs = {}, [], set()
    for i, e in enumerate(entries):
        ident, per = parse_name(e.get("name"), "%s %d번째" % (kind, i + 1), default_lang)
        e["name"] = ident                     # 정체성은 하나 — 화면이 언어로 고른다
        if per is None:
            # ⚠ **문자열도 항목을 낸다.** 없는 것으로 두면 화면이 「항목이 없으니
            # 문자열이겠지」를 **추론**해야 하는데, 없는 값을 화면이 지어내면
            # 규격의 뼈대가 깨진다(design2). 형태를 사실로 적는다
            names[ident] = {"form": "string"}
        else:
            names[ident] = {"form": "object", "names": per,
                            "name_lang": default_lang if default_lang in per
                            else next(iter(per))}
            langs |= set(per)
    # 어느 방은 en 을 적고 어느 방은 안 적었으면 그 사실이 보여야 한다.
    # **경고일 뿐 기동은 된다** — 값의 내용은 남의 사정이다.
    # ⚠ 문자열 방은 **빠진 것이 아니다**(의도라서) — missing 을 안 붙인다
    for ident, rec in names.items():
        if rec["form"] != "object":
            continue
        miss = sorted(langs - set(rec["names"]))
        if miss:
            rec["missing"] = miss
        for lang in miss:
            warns.append({"code": "room_name_missing_lang", "room": ident, "lang": lang})
    return names, warns


def mask_room_names(room_names, privacy):
    """⚠ **마스킹을 한 언어에만 걸면 다른 칸으로 그대로 샌다.**

    언어별로 칸이 늘면 **노출 면도 는다** — 「가드가 있는데 안 걸리는 형태」의
    다국어판이다(planner). 각 칸에 똑같이 건다.
    """
    homes, words = privacy
    out = {}
    for ident, rec in (room_names or {}).items():
        row = {"form": rec["form"]}
        if rec["form"] == "object":
            row["name_lang"] = rec["name_lang"]
            row["names"] = {k: mask_text(v, homes, words) for k, v in rec["names"].items()}
            if rec.get("missing"):
                row["missing"] = list(rec["missing"])
        out[mask_text(ident, homes, words)] = row
    return out


def dept_of(name, team):
    """팀원 → 부서 방. 편성에 없으면 「미배정」 — 라운지가 아니다.

    라운지는 유휴 **상태**의 자리지 소속이 아니라서, 상태와 소속을 섞으면
    「쉬는 중」과 「어디에도 안 속함」이 같은 칸에 들어간다 (design §2).
    """
    for t in team.get("_teams", []):
        if name in (t.get("members") or []):
            return t.get("name")
    return team.get("_unassigned", "미배정")


# ── 반출 범위 — 저장소 밖 활동 대상은 값으로 안 낸다 ─────────────
# 이 화면은 캡처돼 블로그로 나가는데, 같은 PC 에서 팀이 **사내 저장소**를 만지면
# 그 경로가 캐릭터 행위 칩에 그대로 찍힌다(실측: 반출 게이트가 촬영을 중단시켰다).
#
# ⚠ **자르는 자리는 수집기 출력이다.** 표시 계층에서 가리면 `state.json` 에 원본이
# 남고 그 파일은 언제든 나간다 — 마스킹을 수집기에서 하는 것과 같은 이유다.
# **값을 아예 안 만들면 그 경로가 사라진다.**
#
# ⚠ 판정은 **원본 절대경로가 살아 있는 자리**에서만 된다. 축약·마스킹을 지나면
# `…/collector/collector.py` 가 되어 안팎을 못 가린다(실측). 그래서 마스킹 **전에** 잰다.
_URL_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*://")


def _path_tokens(text):
    """경로처럼 보이는 조각만. URL·순수 플래그는 경로가 아니다."""
    out = []
    for tok in re.split(r"[\s'\"`,()\[\]{}]+", str(text or "")):
        tok = tok.strip().rstrip(":;")
        if not tok or _URL_RE.match(tok) or tok.startswith("-"):
            continue
        if "/" in tok or "\\" in tok:
            out.append(tok)
    return out


def path_scope(text, cwd=None):
    """활동 대상 문자열 → `in` / `out`. 경로 조각이 없으면 `in`(가릴 것이 없다).

    **fail-closed**: 하나라도 저장소 밖이거나 **판정이 안 서면 `out`** 이다.
    모르면 안 낸다 — 「아마 안쪽일 것」으로 통과시키면 그 한 번이 반출이다.

    경로만 도려내지 않고 **값 전체를 안 내는** 이유: 앞뒤 구조가 남으면 무엇을
    만졌는지가 오히려 드러난다(세그먼트 마스킹이 단어만 안 지우는 것과 같다).
    """
    root = os.path.realpath(ROOT)
    for tok in _path_tokens(text):
        q = tok.replace("\\", "/")
        if re.match(r"^[A-Za-z]:/", q):          # C:/x · C:\x → WSL 마운트 형태로
            q = "/mnt/" + q[0].lower() + q[2:]
        try:
            if not q.startswith("/"):
                if not cwd:
                    return "out"                 # 기준점이 없으면 판정 불가 = 밖
                q = os.path.join(cwd, q)
            rp = os.path.realpath(q)
        except Exception:
            return "out"
        if not (rp == root or rp.startswith(root + os.sep)):
            return "out"
    return "in"


def _seg(s):
    """경로를 세그먼트 비교용으로 정규화 — 양끝을 `/` 로 감싸 경계를 만든다."""
    return "/" + re.sub(r"/+", "/", (s or "").replace("\\", "/")).strip("/") + "/"


def room_of(path_str, rooms):
    """경로 → 방. **세그먼트 경계로 맞추고, 더 구체적인(긴) 조각이 이긴다.**

    접두가 아니라 조각으로 맞추는 이유는 그대로다 — 접두로 맞추려면 설정에 사용자
    홈(실명이 들어가는 부분)을 적어야 하고 그 파일은 커밋되므로 원격에 실명이 실린다
    (PM 지적 2026-09-09).

    ⚠ 종전엔 **배열 순서로 먼저 맞는 것**을 골랐고 조각이 세그먼트 중간에 걸려도
    통과시켰다. 실측 오탐 둘 (QA F7):

        dev/ai-team-office/docs/test-hub-handoff.md → Test Hub
        work/hq-archive/old.md                      → Team HQ

    둘 다 이름이 **파일명·다른 폴더명 안에** 들어 있을 뿐인데 방으로 쳤다. 방 판정
    입력이 오염되면 히스테리시스가 그 오탐을 **확정**한다 — 잘못을 오래 살게 만든다.
    그래서 (1) 조각은 **완전한 세그먼트 나열**이라야 맞고, (2) 여럿이 맞으면 **긴 쪽**이
    이긴다(길이가 같으면 배열 순서). 설정 순서가 판정을 좌우하면 방을 하나 추가한
    것만으로 남의 방 판정이 바뀐다.
    """
    p = _seg(path_str)
    best = None
    for r in rooms:
        for frag in (r.get("match") or r.get("prefixes") or []):
            f = _seg(frag)
            if f != "//" and f in p and (best is None or len(f) > best[0]):
                best = (len(f), r["name"])
    return best[1] if best else None


# 도구 → 동사 **키** (design 규격 §5-3 · i18n 설계 §4). 모르는 도구는 도구명을
# 그대로 — 조용히 `run` 으로 뭉뚱그리면 화면이 실제보다 아는 척하게 된다.
# 도구명도 키다(안정 식별자). 화면이 `verb.<key>` 로 번역하고, 사전에 없으면
# 키 자체를 노출한다 — 빈칸으로 흡수되면 번역 커버리지를 아무도 못 잰다.
VERBS = {
    "Edit": "edit", "Write": "edit", "NotebookEdit": "edit",
    "Read": "read", "Grep": "read", "Glob": "read", "WebFetch": "read", "WebSearch": "read",
    "Bash": "run", "Task": "run", "Agent": "run",
    "SendMessage": "send",
}


def short_target(t):
    """경로는 말단만 — 파일명 + 최대 1단계 상위, 32자 상한 (규격 §5-3)."""
    if not t:
        return ""
    t = t.strip()
    if "/" in t or "\\" in t:
        parts = re.split(r"[/\\]", t.rstrip("/\\"))
        parts = [p for p in parts if p]
        tail = "/".join(parts[-2:]) if len(parts) > 1 else (parts[-1] if parts else t)
        t = ("…/" + tail) if len(parts) > 2 else tail
    return t if len(t) <= 32 else t[:31] + "…"


# ── 행위 분류 ───────────────────────────────────────────────────
# 화면이 답해야 할 질문은 「무슨 명령을 쳤나」가 아니라 **「무슨 일을 하고 있나」**다
# (사용자 요구 2026-09-09: 비개발자가 보고 활동을 알아볼 수 있어야 한다).
# 그래서 도구 호출 하나가 아니라 **최근 창의 호출 묶음**을 보고 행위를 판정한다 —
# Read 5번 + Edit 1번은 「파일 읽기」가 아니라 「코드 살펴보는 중」이다.
ACT_WINDOW_SEC = 240
ROOM_WINDOW_SEC = 600    # 방 판정 창 — 잠깐 들여다본 저장소로 순간이동하지 않게
MEET_WINDOW_SEC = 600    # 회의 판정 창

# 행위 키 → 연기(모션). **화면 문구는 여기 없다.**
# i18n 설계 §4 규칙 2: 수집기는 라벨을 방출하지 않는다 — 「무슨 일인가」만 알고
# 「무슨 말로 부르는가」는 모른다. 두 언어를 다 보내는 안은 기각됐다(언어가 셋이 되는
# 순간 수집기가 번역 저장소가 된다). 라벨은 화면 사전(`act.<key>`)이 붙인다.
ACT_MOTION = {
    "doc": "type", "code": "type", "test": "type", "config": "type",
    "explore": "read", "web": "read", "review": "read",
    "run": "run", "runtest": "run", "save": "run", "deploy": "run",
    "wait": "run",          # 기계가 기다린다 — 사람 개입 불요
    "talk": "none",
    "delegate": "run", "external": "read", "schedule": "type", "plan": "type",
    "watch": "read", "share": "run", "issue": "read", "other": "run",
}


def classify_one(tool, target):
    """도구 호출 하나 → 행위 키. 모르면 None (모르는 걸 아는 척하지 않는다).

    확장자·명령 자국은 **설정**에서 온다 — `vitest|playwright|pytest` 는 우리 스택이지
    남의 스택이 아니다(플랫폼 설정 명세 「스택 자국」).
    """
    sig = signals()
    t = (target or "").lower()
    if tool in ("Edit", "Write", "NotebookEdit"):
        if "spec" in t or "test" in t:
            return "test"
        if t.endswith(tuple(sig["doc_ext"])) or "/docs/" in t:
            return "doc"
        if t.endswith(tuple(sig["conf_ext"])):
            return "config"
        if t.endswith(tuple(sig["code_ext"])):
            return "code"
        return "code"
    if tool in ("Read", "Grep", "Glob"):
        if any(k in t for k in ("result", "report", "log", ".png", "summary")):
            return "review"
        return "explore"
    if tool in ("WebFetch", "WebSearch"):
        return "web"
    if tool == "SendMessage":
        return "talk"
    if tool in ("Task", "Agent", "Workflow"):
        return "delegate"
    if tool in ("CronCreate", "CronDelete", "CronList", "ScheduleWakeup"):
        return "schedule"
    if tool in ("TodoWrite", "ExitPlanMode", "EnterPlanMode"):
        return "plan"
    if tool in ("Monitor", "TaskOutput", "ListAgents", "BashOutput"):
        return "watch"
    if tool in ("Artifact", "SendUserFile", "PushNotification"):
        return "share"
    if tool.startswith("mcp__"):
        return "issue" if "jira" in tool.lower() or "atlassian" in tool.lower() else "external"
    if tool == "Bash":
        # `cd … && 진짜명령` 처럼 준비 명령이 앞에 붙는 게 보통이라 조각으로 나눠
        # **가장 구체적인 것**을 행위로 삼는다. 앞부분만 보면 전부 「작업 실행」이 된다.
        best = None
        for piece in re.split(r"&&|\|\||;|\|", t):
            cmd = piece.strip()
            if not cmd or cmd.startswith("cd ") or cmd in ("cd",):
                continue
            k = "run"
            for key, pats in (("wait", sig["wait_commands"]), ("save", sig["save_commands"]),
                              ("deploy", sig["deploy_commands"]), ("runtest", sig["test_commands"]),
                              ("review", sig["review_commands"])):
                if any(re.search(pat, cmd) for pat in pats):
                    k = key
                    break
            # 구체적인 행위가 하나라도 있으면 그게 이긴다 (run/review 는 범용)
            if best is None or (best in ("run", "review") and k not in ("run", "review")):
                best = k
        return best or "run"
    return None


def display_target(t):
    """행위 옆에 붙일 대상 — **파일처럼 보일 때만** 보여준다.

    명령 문자열 조각(`… && python3 - <<EOF`)은 비개발자에게 아무 정보가 아니라
    잡음이다. 행위 문구가 이미 「무슨 일인가」를 말하므로, 대상은 그 일이
    무엇에 대한 것인지 확실할 때만 붙인다.
    """
    t = (t or "").strip()
    if not t or any(c in t for c in ("&&", ";", "|", "<<", ">")):
        return ""
    if " " in t:                      # 명령 + 인자 형태
        return ""
    if "/" in t or "\\" in t or "." in t:
        return short_target(t)
    return ""


def classify_activity(events):
    """최근 호출 묶음 → (행위 키, 대표 대상, 건수).

    최다 카테고리가 그 사람의 지금 행위다. 동률이면 더 최근 것이 이긴다
    (묶음의 끝이 지금에 가깝다).
    """
    if not events:
        return None, "", 0
    # 범용 행위(실행·확인·탐색)는 준비 동작이라 흔하다. 구체 행위가 한 번이라도
    # 있으면 그게 그 사람의 일이다 — 그래서 가중치를 준다.
    GENERIC = {"run", "review", "explore", "wait"}
    counts, last_at, target_of = {}, {}, {}
    for i, (tool, target) in enumerate(events):
        k = classify_one(tool, target)
        if not k:
            continue
        counts[k] = counts.get(k, 0) + (1 if k in GENERIC else 2)
        last_at[k] = i
        # 대표 대상: 그 카테고리에서 가장 최근에 만진 것
        target_of[k] = target
    if not counts:
        return None, "", 0
    key = max(counts, key=lambda k: (counts[k], last_at[k]))
    n = counts[key] if key in GENERIC else counts[key] // 2
    return key, target_of.get(key, ""), n


def one_line(entry_tool, entry_text):
    """현재 작업 한 줄 → (**동사 키**, 대상).

    ⚠ 종전엔 SendMessage 의 **꼬리표가 곧 동사**였다(`[보고]` → 동사 "보고").
    동사를 키로 올리면 그 자리가 없어지는데, **꼬리표는 팀이 실제로 쓴 말이라
    번역 대상이 아니라 통과 대상**이다(i18n 설계 §1: 관찰한 것은 그대로 통과).
    그래서 동사는 `send` 키가 되고 **꼬리표는 대상 쪽에 남긴다** — 잃지 않는다.
    """
    if entry_tool:
        name, detail = entry_tool
        if name == "SendMessage":
            # 꼬리표까지 포함해 그대로 — 여기 detail 은 이미 마스킹됐다
            return "send", (detail or "")[:46]
        if name == "Bash":
            # 셸 명령은 경로 조각을 보여주는 것보다 「무슨 명령인가」가 정보다
            head = (detail or "").strip().split()
            cmd = head[0] if head else ""
            arg = short_target(head[1]) if len(head) > 1 else ""
            return "run", (cmd + " " + arg).strip()[:32]
        # 모르는 도구는 도구명 그대로 (MCP 접두는 떼고) — 아는 척하지 않는다
        verb = VERBS.get(name) or re.sub(r"^mcp__[^_]+__", "", name)[:14]
        return verb, short_target(detail)
    if entry_text:
        return "", entry_text
    return "", ""


def scan_session(path, rooms, sig=None, sidechain=False):
    """트랜스크립트 하나 → 활동 요약. 서브에이전트(isSidechain) 항목은 본류가 아니라 제외.

    `sidechain=True` 는 **서브에이전트 파일**(`<세션>/subagents/agent-*.jsonl`)을 읽을 때다 — 거꾸로
    사이드체인 줄**만** 읽는다. 그 파일의 활동 줄은 전부 `isSidechain:true` 라 본체 규칙으로 읽으면 0줄이다.
    ⚠ 「건너뛰지 않는다」가 아니라 「사이드체인만」인 이유: 같은 파일에 `api-request-blob` 줄이 섞인다
    (11-06 실측: 프로젝트 폴더 하나의 서브에이전트 파일 134개 중 106개). 그 줄은 isSidechain·timestamp 가
    없고 `message.content` 에 **지난 대화의 tool_use 를 통째로** 싣는다 — 받으면 시각 없는 옛 호출이
    `recent()` 의 「시각 모름 = 남김」으로 지금 일이 된다.
    """
    sig = sig or signals()
    last_ts = None
    last_tool = None     # (도구명, 표시용 대상)
    last_text = None
    room = None
    room_ts = None
    events = []          # 행위 판정용 (도구, 대상, ts) — 최근 창만 뒤에서 걸러낸다
    room_hits = []       # (방, ts) — 방 판정은 마지막 한 번이 아니라 분포로 한다
    # 방 조각이 **한 번도 안 맞았다**를 말하려면 모수가 있어야 한다 —
    # 「안 맞음」은 조각이 틀렸다는 증명이 아니라 **이 창 안에서 안 맞았다**는 뜻이다
    paths_seen = 0       # 방 판정을 시도한 경로 수 (판정의 모수)
    rooms_hit = set()    # 실제로 맞은 방 이름
    msgs = []            # 세션 간 메시지 (상대, 방향, ts) — 회의 판정용
    turn = None          # "end" = 턴이 끝났다(사람 차례) · "run" = 기계 차례
    entrypoint = None    # 머리에서 못 찾았을 때의 폴백 — 활동 줄마다 실려 있다
    ended = False        # 실행기 「끝남」: 마지막 활동 줄이 assistant + end_turn/stop_sequence (명세 §3-1)
    for e in tail_entries(path, TAIL_BYTES):
        # 본체(sidechain=False)는 사이드체인 줄을 건너뛴다 — 종전 그대로. 서브에이전트 파일은 그 반대
        if bool(e.get("isSidechain")) != sidechain:
            continue
        ts = e.get("timestamp")
        if isinstance(e.get("entrypoint"), str) and e["entrypoint"]:
            entrypoint = e["entrypoint"]
        if ts and is_activity(e):
            last_ts = ts          # 마지막 **활동** 시각 — 메타 줄 시각은 안 받는다
            ended = (e.get("type") == "assistant" and (e.get("message") or {}).get("stop_reason")
                     in ("end_turn", "stop_sequence"))
        # 🔴 **멈춘 것과 조용한 것은 다르다.** 시각 근사는 둘을 못 가른다 —
        # 마지막 발화가 `stop_reason="end_turn"` 이면 그 세션은 **할 말을 끝내고
        # 사람을 기다리는 중**이고, 도구 결과(tool_result)·새 입력이면 기계 차례다.
        # 훅(hook-log.py)이 붙으면 그쪽이 더 정확해서 이 근사를 이긴다.
        # ⚠ **메타 줄은 사람의 입력이 아니다.** 턴이 끝난 뒤에도 시스템 알림·요약이
        #    `user` 로 붙는다(실측: end_turn 바로 뒤 isMeta 20건). 그걸 입력으로 읽으면
        #    기다리는 세션이 다시 「일하는 중」이 되어 **대기가 통째로 사라진다**(dev 지적).
        if not (e.get("isMeta") or e.get("isCompactSummary")):
            if e.get("type") == "assistant":
                turn = "end" if (e.get("message") or {}).get("stop_reason") == "end_turn" else "run"
            elif e.get("type") == "user":
                turn = "run"
        for b in ((e.get("message") or {}).get("content") or []):
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_use":
                inp = b.get("input") or {}
                if b.get("name") == "SendMessage":
                    # 길이 컷은 마스킹 뒤에 — 여기서 자르면 컷이 이름 중간에 떨어질 때
                    # 조각이 남고 세그먼트 마스킹이 그걸 못 알아본다 (QA 재현)
                    last_tool = ("SendMessage", inp.get("summary") or "")
                else:
                    # Bash 는 명령 원문이 1순위 — 인자에서 뽑은 경로 조각보다
                    # 「무슨 명령인가」가 정보다 (표시 축약은 one_line 이 한다)
                    target = (inp.get("command") if b.get("name") == "Bash" else None) \
                        or inp.get("file_path") or ""
                    if not target:
                        m = PATH_RE.search(json.dumps(inp, ensure_ascii=False))
                        target = m.group(0) if m else ""
                    # ⚠ 길이 상한도 **마스킹 뒤에** 건다. 여기서 120자로 자르면
                    # 컷이 이름 중간에 떨어질 때 조각이 남고, 세그먼트 단위 마스킹이
                    # 그 조각을 못 알아본다(QA 재현: 절단점에 따라 3~7자 잔존).
                    last_tool = (b.get("name"), str(target))
                events.append((b.get("name"), str(
                    (inp.get("summary") if b.get("name") == "SendMessage" else target) or ""), ts))
                # 방 근거: 도구 인자 속 절대경로 (cwd 는 홈에 앉은 세션이 많아 2순위)
                m = PATH_RE.search(json.dumps(inp, ensure_ascii=False))
                if m:
                    paths_seen += 1
                    r = room_of(m.group(0), rooms)
                    if r:
                        rooms_hit.add(r)
                        room, room_ts = r, ts
                        room_hits.append((r, ts))
                if b.get("name") == "SendMessage":
                    msgs.append((str(inp.get("to") or "")[:40], "out", ts))
            elif b.get("type") == "text" and b.get("text"):
                last_text = b["text"].strip().splitlines()[0]   # 컷은 마스킹 뒤에
        o = e.get("origin") or {}
        if o.get("kind") == "peer" and o.get("name"):
            msgs.append((o["name"], "in", ts))
        if room is None and e.get("cwd"):
            paths_seen += 1
            r = room_of(e["cwd"], rooms)
            if r:
                rooms_hit.add(r)
                room, room_ts = r, ts
    _msgs_ts = recent_ts(msgs, last_ts, MEET_WINDOW_SEC, keep_ts=True)
    _cwd = None
    for e in tail_entries(path, 4096):
        if e.get("cwd"):
            _cwd = e["cwd"]
    # 차단 근사: 마지막 행동이 [차단] 꼬리표 메시지 발신이면 그 세션은 막혀 있다고 본다.
    # (자기 신고 기반 — 훅 붙기 전 P1 근사. 이후 활동이 있으면 자연 해제된다.)
    # 꼬리표는 **우리 팀 규약**이라 설정으로 뺐다 — 다른 팀은 자기 꼬리표를 쓴다
    blocked = bool(last_tool and last_tool[0] == "SendMessage"
                   and any((last_tool[1] or "").startswith(mk)
                           for mk in sig["blocked_markers"]))
    return {
        "last_ts": last_ts,
        "entrypoint": entrypoint,
        "ended": ended,
        "turn": turn,
        "room": room,
        "room_ts": room_ts,
        "tool": last_tool,
        "text": last_text,
        "blocked": blocked,
        "events": recent(events, last_ts),
        "room_hits": recent_ts(room_hits, last_ts, ROOM_WINDOW_SEC),
        "msgs": [(o, d) for o, d, _ in _msgs_ts],
        # 방문 판정은 **시각이 필요하다** — 회의는 지속되는 상태지만
        # 방문은 한 번 일어나고 끝나는 사건이라 신선도가 곧 수명이다
        "msgs_ts": _msgs_ts,
        "paths_seen": paths_seen,
        "rooms_hit": sorted(rooms_hit),
        "cwd": _cwd,           # 상대경로를 안팎으로 가리는 기준점
    }


def recent_ts(items, last_ts, window, keep_ts=False):
    """(값, ts) 목록에서 최근 창만. `keep_ts` 면 ts 를 붙여 돌려준다.

    끝점은 **렌더 시각(now)** 하나다. 사람마다 마지막 활동 시각을 기준선으로 쓰면
    「A는 회의 중, B는 아님」이 나온다 — 회의는 두 사람 사이의 사건이라 정의상 모순이다
    (design E2). 미래 시각은 now 로 clamp 한다(E3).
    """
    end = time.time()
    out = []
    for *v, ts in items:
        at = _parse_ts(ts)
        # 시각을 못 읽는 항목은 남긴다 — 다만 **반환형은 어느 분기에서나 같아야 한다.**
        # 종전엔 폴백 분기가 리스트를 한 겹 더 싸서 settled_room 이
        # `TypeError: unhashable type: 'list'` 로 죽었고, 예외를 잡아도 매 5초
        # 실패해 state.json 이 영영 안 갱신됐다 — 화면은 파싱이 되니 멈춘 줄 모른다 (QA F4)
        if at is None or 0 <= end - at <= window:
            row = v[0] if (len(v) == 1 and not keep_ts) else tuple(v)
            out.append(tuple(list(v) + [ts]) if keep_ts else row)
    # 상한을 낮게 잡으면 많이 오간 쌍의 통수가 고정돼 회의 순위·정원 선택이 왜곡된다
    # (QA E4). 창(시간)이 이미 범위를 좁히므로 개수 상한은 넉넉히 둔다.
    return out[-300:]


def _parse_ts(ts):
    try:
        return datetime.fromisoformat((ts or "").replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def recent(events, last_ts):
    """마지막 활동 시각 기준 최근 창의 호출만. 시각을 못 읽으면 끝 20개로 대신한다
    (창을 못 재는 상황에서 전체를 세면 옛 행위가 지금인 척한다)."""
    end = _parse_ts(last_ts)
    if end is None:
        return [(t, g) for t, g, _ in events[-20:]]
    out = []
    for tool, target, ts in events:
        at = _parse_ts(ts)
        # 0 <= 차이 — 음수(미래 시각)는 창 밖으로 본다. `<= window` 만 보면
        # 시계가 역행한 기록이 무조건 통과한다 (QA E3)
        if at is None or 0 <= end - at <= ACT_WINDOW_SEC:
            out.append((tool, target))
    # 상한을 낮게 잡으면 많이 오간 쌍의 통수가 고정돼 회의 순위·정원 선택이 왜곡된다
    # (QA E4). 창(시간)이 이미 범위를 좁히므로 개수 상한은 넉넉히 둔다.
    return out[-300:]


ROOM_SNAP = os.path.join(HERE, "out", "rooms.json")


def _load_rooms_state():
    """방 히스테리시스 기준선을 디스크에서 되살린다.

    메모리에만 두면 재기동마다 기준선이 사라져 **첫 판정이 곧 확정**이 된다 —
    히스테리시스(2회 우세해야 방을 옮긴다)가 그 순간 통째로 꺼지는 것이라
    원래 막으려던 순간이동이 재기동 직후에 그대로 산다 (QA E5).
    이벤트 기준선(prev.json)은 같은 이유로 이미 파일에 남기고 있었다.
    """
    try:
        with io.open(ROOM_SNAP, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


_ROOM_STATE = _load_rooms_state()
_ROOM_LEAD = {}     # 이름 → {room, ticks} — 「우세가 몇 틱 이어졌나」 (F3 (b) 규칙)
_ROOM_MISS = {}     # 방 이름 → 마지막 적중 뒤 본 경로 수 (미적중 신호의 모수)

# 방별 **적중 시각**. 경로 수만으로는 임계를 못 잡는다 — 재기동 1분에 6천이 쌓이고
# (QA 실측) **같은 값이 다른 시간을 뜻한다**: 조용한 밤엔 천천히, 바쁜 낮엔 빨리 쌓여
# 밤에는 영영 안 뜨고 낮에는 금방 뜬다. 사람이 읽는 임계는 **시간**이라야 활동량에
# 안 흔들린다. 그리고 메모리에만 두면 **재기동마다 0으로 돌아가 영영 임계에 안 닿는다**
# — 신호가 구조적으로 안 뜨는 것이다. 그래서 파일로 남긴다(방 히스테리시스와 같은 이유).
ROOM_HITS = os.path.join(HERE, "out", "room-hits.json")
# 로그 경고 문턱 — **화면 임계와 별개다.** 24시간은 **주말이 깨뜨린다**:
# 금요일 저녁부터 월요일 아침까지 약 60시간이라 월요일마다 전 방이 경고를 뿜고,
# 두세 번 반복되면 아무도 그 로그를 안 본다(QA). 72시간이면 주말을 덮고
# 진짜 죽은 조각은 사흘이면 드러난다. **임의로 정한 기본값이라 설정으로 뺐다.**
DEFAULT_STALE_WARN_HOURS = 72
ROOM_WARN_EVERY_SEC = 3600         # 같은 방을 한 시간에 한 번만 찍는다
_ROOM_WARNED = {}
_HITS_WROTE_AT = 0.0


_ROOM_HITS_LOST = None      # 이력을 못 읽은 시각 (ISO). 화면·로그 몫이다


def _load_room_hits():
    """방별 적중 이력을 디스크에서 되살린다.

    ⚠ **손상을 조용히 흡수하지 않는다.** 못 읽으면 `first_seen_at` 이 지금으로
    리셋되고, 그러면 문턱이 처음부터라 **경고가 한 번 더 미뤄진다.** 손상이 반복되면
    경고가 영영 안 뜬다 — 못 읽음이 없음으로 위장하는 데서 그치지 않고
    **못 읽음이 침묵을 연장한다**(QA). 그래서 로그와 화면 둘 다에 낸다.

    파일이 **없는 것**은 손상이 아니다 — 첫 기동은 정상이다.
    """
    global _ROOM_HITS_LOST
    _ROOM_HITS_LOST = None
    if not os.path.exists(ROOM_HITS):
        return {}
    try:
        with io.open(ROOM_HITS, encoding="utf-8") as f:
            v = json.load(f)
        if not isinstance(v, dict):
            raise ValueError("최상위가 객체가 아니다")
    except Exception as e:
        _ROOM_HITS_LOST = datetime.now(timezone.utc).isoformat()
        print("[방 이력 유실] %s 를 못 읽는다 (%s: %s) — 이 시각 이후 관측만 남는다. "
              "미적중 경고 문턱도 여기서 다시 센다."
              % (_rel(ROOM_HITS), type(e).__name__, e), flush=True)
        return {}
    # 옛 키 이관(`first_seen`/`last_hit`). 이름을 바꾸면서 이력을 잃으면
    # 그것 자체가 위의 「침묵 연장」 경로가 된다
    out = {}
    for nm, rec in v.items():
        if not isinstance(rec, dict):
            continue
        out[nm] = {"first_seen_at": rec.get("first_seen_at") or rec.get("first_seen"),
                   "last_hit_at": rec.get("last_hit_at") or rec.get("last_hit")}
    return out


_ROOM_HITS = _load_room_hits()


def _save_room_hits():
    try:
        os.makedirs(os.path.dirname(ROOM_HITS), exist_ok=True)
        tmp = ROOM_HITS + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            json.dump(_ROOM_HITS, f, ensure_ascii=False)
        os.replace(tmp, ROOM_HITS)
    except Exception as e:
        print("[방 적중 기록 실패] %s: %s" % (type(e).__name__, e), flush=True)


def note_room_hits(rooms, rooms_hit, paths_seen):
    """방별 적중 시각·미적중 누적을 갱신한다. 바뀐 게 있을 때만 파일에 쓴다.

    `first_seen` 을 같이 남기는 이유: `last_hit=None` 만으로는 **방금 설정한 방과
    죽은 조각을 못 가른다**(QA 지적). 「설정한 지 5분」과 「사흘째」는 다른 사실이다.
    """
    global _HITS_WROTE_AT
    now = datetime.now(timezone.utc).isoformat()
    # 「새 방·첫 적중·설정에서 빠짐」은 상태 변화라 바로 쓴다. 이미 맞고 있던 방의
    # 시각 갱신은 **주기마다 나므로** 60초에 한 번만 쓴다 — 5초마다 쓰면 하루
    # 1만7천 번이고, 24시간 문턱에 60초 오차는 아무 영향이 없다
    big = minor = False
    for r in rooms:
        nm = r["name"]
        rec = _ROOM_HITS.get(nm)
        if rec is None:
            rec = _ROOM_HITS[nm] = {"first_seen_at": now, "last_hit_at": None}
            big = True
        if nm in rooms_hit:
            big = big or rec["last_hit_at"] is None
            rec["last_hit_at"] = now
            _ROOM_MISS[nm] = 0
            minor = True
        else:
            _ROOM_MISS[nm] = _ROOM_MISS.get(nm, 0) + paths_seen
    changed = big
    if rooms:
        # 설정에서 빠진 방의 기록은 정리한다. **rooms 가 비었을 때는 안 지운다** —
        # 설정을 못 읽은 주기에 이력을 통째로 날리면 그게 더 나쁘다
        for nm in [k for k in _ROOM_HITS if k not in {r["name"] for r in rooms}]:
            _ROOM_HITS.pop(nm, None)
            changed = True
    if changed or (minor and time.time() - _HITS_WROTE_AT > 60):
        _HITS_WROTE_AT = time.time()
        _save_room_hits()


def warn_stale_rooms(rooms, rooms_hit, warn_hours=DEFAULT_STALE_WARN_HOURS):
    """오래 안 맞은 방을 **로그로도** 알린다.

    화면은 보는 사람에게만 닿고 로그는 나중에 찾는 사람에게 닿는다(QA 제안).
    문턱을 넉넉히 잡은 이유: 이건 판정이 아니라 **눈에 띄게 하는 장치**다 —
    화면 임계는 화면이 정한다.
    """
    now = time.time()
    for r in rooms:
        nm = r["name"]
        if nm in rooms_hit:
            _ROOM_WARNED.pop(nm, None)
            continue
        rec = _ROOM_HITS.get(nm) or {}
        since = _parse_ts(rec.get("last_hit_at") or rec.get("first_seen_at"))
        if since is None or now - since < warn_hours * 3600:
            continue
        if now - _ROOM_WARNED.get(nm, 0) < ROOM_WARN_EVERY_SEC:
            continue
        _ROOM_WARNED[nm] = now
        frag = ", ".join(r.get("match") or r.get("prefixes") or [])
        print("[방 미적중] %s — 조각 [%s] 이 %.0f시간째 어떤 경로에도 안 맞았다"
              " (그 사이 경로 %d개를 봤다). 조각이 맞는지 확인할 것."
              " 문턱 %d시간은 **임의로 정한 기본값**이다 —"
              " rooms.local.json 의 stale_warn_hours 로 바꾼다."
              % (nm, frag, (now - since) / 3600, _ROOM_MISS.get(nm, 0), warn_hours),
              flush=True)


def settled_room(name, hits, fallback):
    """방은 「최근에 어느 저장소를 가장 많이 만졌나」로 정한다.

    마지막 경로 하나로 정하면 남의 저장소를 잠깐 들여다볼 때마다 순간이동한다
    (PM 관측 2026-09-09: `cd` 한 번에 방이 바뀌었다). 그래서 분포로 정하고,
    이미 있던 방을 뒤집으려면 **2회 이상 우세**해야 한다 — 스쳐 지나간 접촉은
    방을 못 옮긴다.
    """
    cur = _ROOM_STATE.get(name)
    if not hits:
        if cur is None and fallback:
            _ROOM_STATE[name] = fallback     # 기준선을 남긴다 — 안 남기면 다음 틱에
        return cur or fallback               # 히트 1건으로 곧장 옮겨진다 (QA F3)
    counts = {}
    for r in hits:
        counts[r] = counts.get(r, 0) + 1
    cand = max(counts, key=lambda r: (counts[r], hits[::-1].index(r) * -1))
    cur_hits = counts.get(cur, 0) if cur else 0
    lead = counts[cand] - cur_hits
    st = _ROOM_LEAD.setdefault(name, {"room": None, "ticks": 0})
    if st["room"] == cand and lead >= 1:
        st["ticks"] += 1
    else:
        st.update({"room": cand if lead >= 1 else None, "ticks": 1 if lead >= 1 else 0})
    if cur and cur != cand:
        # 현재 방 히트가 0 이어도 1회 접촉으로는 못 옮긴다. 「방에 있다」는 경로를
        # 만졌다는 뜻이 아니라 **작업 소속**이고, 경로 히트는 소속의 증거지 소속
        # 자체가 아니다 — 규격 문서를 30분 쓰는 사람은 히트 0이지만 그 방에 있다
        # (design E1: 신호 부재를 신호로 쓰면 안 된다).
        if cur_hits > 0:
            # (a) 강한 증거는 즉시: 한 틱에 2표 차
            # (b) 약한 증거는 지속을 요구: 1표 차가 2틱 연속
            if not (lead >= 2 or (lead >= 1 and st["ticks"] >= 2)):
                return cur
        elif counts[cand] < 3:
            # 현재 방 히트 0 — 증거의 절대량을 따로 요구한다(E1, 위와 별개 축)
            return cur
    _ROOM_STATE[name] = cand
    try:
        os.makedirs(os.path.dirname(ROOM_SNAP), exist_ok=True)
        tmp = ROOM_SNAP + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            json.dump(_ROOM_STATE, f, ensure_ascii=False)
        os.replace(tmp, ROOM_SNAP)
    except Exception:
        pass
    return cand


# ── 회의 판정 ───────────────────────────────────────────────────
# 이 대시보드가 보여주려는 것 자체가 세션 간 트래픽이다(PM 판단). 다만 메시지 한 통은
# 「전달」이지 「회의」가 아니다 — **최근 창 안의 왕복**이라야 마주 앉을 일이 된다.
# design v1 의 「5분 내 왕복 2회」를 실데이터로 재검증하라는 planner 판정에 따라
# 창은 10분(MEET_WINDOW_SEC), 임계는 왕복 각 1회 이상 + 합 3통 이상으로 잡는다.
MEET_MIN_TOTAL = 3


# 회의 종료 — 시작 조건만 있고 종료가 없어서 왕복이 끝나도 10분 창이 남는 동안
# 관성으로 유지됐다. 그 사이 사람은 자기 일로 돌아가 있으니 화면이
# 「회의실에서 코드를 고치는 사람」을 그렸다(사용자 관찰).
#
# 불변식: **장면과 행위가 어긋나면 장면을 접는다.** 위치가 거짓말을 하느니
# 장면을 포기한다 (design §4-2).
# **행위 키**로 본다. 종전엔 한글 라벨(`"팀원과 협의"`)과 비교했는데, ko 어휘를
# 한 글자만 고쳐도 회의가 안 접히고 **예외 없이 조용히 깨진다** (i18n 계층 D).
MEET_TALK = "talk"
MEET_LEAVE_TICKS = 2      # 이탈 판정에 연속 2틱 — 1틱이면 파일 한 번 읽는 것에도 들락거린다
MEET_MIN_SEC = 90         # 최소 체류 — 들어가자마자 나가면 깜빡임
MEET_MAX_SEC = 8 * 60     # 상한 — 신호와 무관하게 해산. 회의실 박제가 제일 나쁜 그림이다
_MEET_STATE = {}          # 쌍 키 → {"since": ts, "off": 연속 이탈 틱}


def prune_meetings(meetings, acts):
    """행위 채널로 회의를 접는다. 통수 창은 시작 조건으로만 쓴다 —
    「말이 없어졌다」와 「끝났다」는 다르고, 그 판정은 행위가 더 정확하다."""
    now = time.time()
    alive = []
    seen = set()
    for mt in meetings:
        key = mt["a"] + "|" + mt["b"]
        seen.add(key)
        st = _MEET_STATE.setdefault(key, {"since": now, "off": 0})
        talking = sum(1 for n in (mt["a"], mt["b"]) if acts.get(n) == MEET_TALK)
        st["off"] = 0 if talking >= 1 else st["off"] + 1
        held = now - st["since"]
        if held < MEET_MIN_SEC:               # 최소 체류 중엔 이탈해도 버틴다
            alive.append(mt)
            continue
        if st["off"] >= MEET_LEAVE_TICKS or held > MEET_MAX_SEC:
            _MEET_STATE.pop(key, None)        # 해산 — 각자 자리로
            continue
        alive.append(mt)
    for k in list(_MEET_STATE):
        if k not in seen:
            _MEET_STATE.pop(k, None)
    return alive


def find_meetings(members, msgs_of):
    """서로 주고받은 쌍 → 회의. 한쪽만 보낸 것은 회의가 아니다(공지지 대화가 아니다)."""
    # ⚠ 같은 메시지 하나가 **두 곳**에 남는다 — 보낸 세션엔 out, 받은 세션엔 in.
    # 둘을 합산하면 단방향 1통이 out=1·in=1 이 되어 「양방향」 게이트가 통과한다.
    # 실질 임계가 「왕복 3통」이 아니라 「편도 2통」이었다 = 공지 두 번이면 마주 앉았다
    # (QA F1). **발신 기록에서만 방향을 읽는다** — 그래야 방향이 진짜 방향이 된다.
    pair = {}
    for name, msgs in msgs_of.items():
        for other, direction in msgs:
            if not other or other == name or direction != "out":
                continue        # 수신 기록은 같은 사건의 복제라 버린다
            key = tuple(sorted([name, other]))
            d = pair.setdefault(key, {"a2b": 0, "b2a": 0, "n": 0})
            d["n"] += 1
            d["a2b" if name == key[0] else "b2a"] += 1
    alive = {m["name"] for m in members if m["status"] != "offline"}
    out = []
    for (a, b), d in pair.items():
        if a not in alive or b not in alive:
            continue
        # 각 방향 ≥1통(왕복의 정의) + 합계 ≥3통. 왕복 1회(2통)는 질문·답변 한 번이라
        # 장면을 열 밀도가 아니다 (design 재조정 임계, 발신 기준)
        if d["a2b"] >= 1 and d["b2a"] >= 1 and d["n"] >= MEET_MIN_TOTAL:
            out.append({"a": a, "b": b, "n": d["n"]})
    out.sort(key=lambda m: -m["n"])
    return out[:2]        # 회의실 정원 — 두 쌍까지만 그린다


def guest_labels(sids):
    """미매핑 세션의 표시 이름. **겹쳐도 아무도 사라지지 않게** 만든다.

    세션 id 를 안 내보낸다는 규격(§5-4)은 그대로다 — 앞 4자만 쓰는 것도 목적이
    「누가 누구인지 구분되게」이지 id 가 필요해서가 아니다. 그래서 기본은 4자이고
    **겹칠 때만** 두 자씩 늘린다. 필요 없이 id 를 더 내보내지 않는다.

    종전엔 4자 고정이라 겹치면 뒤에 온 세션이 **명단에서 조용히 사라졌고**, 이름을
    물려받아 남의 방·상태 기준선까지 이어받았다 (QA F7). 「고장났는데 화면은 정상으로
    보이는」 형태다 — 화면은 한 명이 없어진 것을 말할 방법이 없다.
    """
    out = {}
    for width in (4, 6, 8):
        groups = {}
        for s in sids:
            if s not in out:
                groups.setdefault(s[:width], []).append(s)
        for key, group in groups.items():
            if len(group) == 1:
                out[group[0]] = "guest-" + key
    # 앞 8자까지 같은 세션이 남으면(사실상 없다) 순번으로 가른다 — 그래도 **안 지운다**
    for i, s in enumerate(sorted(s for s in sids if s not in out)):
        out[s] = "guest-%s-%d" % (s[:8], i + 1)
    return out


def limit_warnings(rooms, team, roster):
    """상한 초과는 **경고**다 — 기동은 된다.

    하드 실패로 막으면 사람이 하는 일은 **임계를 낮추는 것**이고, 그러면 가드가
    원래 막으려던 구간을 스스로 통과시킨다(planner). 방 개수·한 방 인원은
    **남의 조직 사정이지 잘못이 아니다.**

    ⚠ 문구가 아니라 **키와 수**로 낸다 — 수집기는 라벨을 방출하지 않는다(i18n §4).
    「방이 34개다」를 무슨 말로 부를지는 화면이 정한다.
    """
    o = office()
    out = []
    names = ([t["name"] for t in team.get("_teams") or []] or [r["name"] for r in rooms])
    if len(names) > o["max_rooms_warn"]:
        out.append({"code": "too_many_rooms", "n": len(names), "limit": o["max_rooms_warn"]})
    per = {}
    for m in roster:
        if m.get("room"):
            per[m["room"]] = per.get(m["room"], 0) + 1
    for room, n in sorted(per.items()):
        if n > o["max_room_members_warn"]:
            out.append({"code": "crowded_room", "room": room, "n": n,
                        "limit": o["max_room_members_warn"]})
    return out


def _status_ts(v):
    """결과 파일 `updated` → epoch. 스크립트들은 **tz 없는 지역 시각**을 쓴다
    (`2026-10-16T15:20:48` · `2026-10-16 09:22:48`) — 같은 기계에서 쓰고 읽으니 지역 시각으로 푼다."""
    try:
        return datetime.fromisoformat(str(v or "").strip().replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def read_runner_status(path):
    """결과 파일 → (status, updated epoch, 오류 코드). 없으면 (None, None, None) — 아직 안 돈 것이다."""
    if not path or not os.path.exists(path):
        return None, None, None
    try:
        with io.open(path, encoding="utf-8") as f:
            d = json.load(f)
        if not isinstance(d, dict):
            raise ValueError("최상위가 객체가 아니다")
    except Exception:
        return None, None, "runner_status_unreadable"
    upd = _status_ts(d.get("updated"))
    if upd is None:
        return None, None, "runner_status_unreadable"
    return str(d.get("status") or ""), upd, None


def runner_rows(runs, team, registry, privacy=([], []), now=None):
    """실행기 실행들 → 화면 줄. **사람 집계와 섞지 않는다** — 이 줄은 `state.runners` 에만 간다.

    `runs` 는 [{owner, job, start, end, ended}] (트랜스크립트 사실). 반환 (줄 목록, 경고 목록).

    판정 낱말 키(명세 §3·§4-2): running 가동 · ended 끝남 · failed 실패 · dead 죽음 · cut 끊김 · held 보류.
    🔴 **「끝남」은 성공이 아니다** — 끝남 27건 중 7건이 실패였다. 결과 파일이 ok 여도 낱말은 ended 다
    (정상은 말이 없어도 된다. 낱말이 바뀌어야 할 쪽은 실패다).

    같은 작업은 한 줄로 묶는다(동시에 둘이면 n=2). 결과 파일은 **그 작업의 마지막 실행**에만 붙이고,
    `updated` 가 그 실행의 시작보다 이전이면 지난 실행의 결과라 쓰지 않는다(짝짓기는 이 시각 비교 하나).
    """
    homes, words = privacy
    now = time.time() if now is None else now
    warns = []
    groups = {}
    for r in runs:
        # 이름 없는 실행은 **묶지 않는다** — 같은 작업인지 모른다. 묶으면 뒤 실행이 앞 실행의 끊김을 덮는다
        groups.setdefault((r["owner"] or "", r["job"] or "", "" if r["job"] else r.get("sid", "")),
                          []).append(r)
    # 레지스트리에만 있고 창 안에 트랜스크립트가 없는 작업도 본다 — 「돌다 죽었다」는 트랜스크립트가 없을 때가 본론이다(R9)
    for k in registry:
        owner, job = k.split("/", 1)
        groups.setdefault((owner, job, ""), [])
    rows = []
    for (owner, job, _), rs in groups.items():
        key = "%s/%s" % (owner, job) if job else None
        reg = registry.get(key) if key else None
        timeout = (reg or {}).get("timeout_sec") or RUNNER_TIMEOUT_DEFAULT
        for r in rs:
            # 나이는 마지막 활동 줄 시각으로 잰다(사람과 같은 규칙). 활동 줄이 하나도 없으면 시작 시각으로
            ref = r["end"] if r["end"] is not None else r["start"]
            r["verdict"] = "ended" if r["ended"] else (
                "cut" if ref is not None and now - ref >= timeout else "running")
        rs.sort(key=lambda r: r["start"] or 0, reverse=True)
        latest = rs[0] if rs else None
        st, upd, err = read_runner_status((reg or {}).get("status"))
        if err:
            warns.append({"code": err, "job": key})
        if st is not None and (latest is None or latest["start"] is None or upd >= latest["start"]):
            tv = latest["verdict"] if latest else None
            if st == "running":
                if tv == "running":
                    v = "running"
                elif now - upd >= timeout:
                    v = "dead"                  # 「running 이 남아 있으면 죽었다」 — 스크립트들의 규약
                else:
                    v = "cut" if tv == "cut" else "running"   # 끝남 + running = 스크립트가 아직 검증 중
            elif st in ("ok", "active"):
                v = "ended"
            elif st == "failed":
                v = "failed"
            elif st == "held":
                v = "held"
            else:
                v = "ended"
                warns.append({"code": "runner_status_unknown", "job": key})
            if latest is None:
                # 창 안에 트랜스크립트가 없는 작업 — 결과 파일이 「오늘」 것일 때만 줄로 세운다
                if now - upd >= office()["active_window_sec"]:
                    continue
                latest = {"owner": owner, "job": job, "start": None, "end": upd, "ended": True}
                rs = [latest]
            latest["verdict"] = v
            if v != "running":
                latest["end"] = max(latest["end"] or upd, upd)
        if not rs:
            continue
        live = [r for r in rs if r["verdict"] == "running"]
        if live:
            t0 = min((r["start"] or now) for r in live)
            row = {"verdict": "running", "n": len(live), "since": t0}
        else:
            v = latest["verdict"]
            end = latest["end"] if latest["end"] is not None else latest["start"]
            if v == "ended" and end is not None and now - end > RUNNER_ENDED_KEEP_SEC:
                continue                        # 끝남은 10분만. 실패·죽음·끊김·보류는 다음 실행까지(창 안)
            row = {"verdict": v, "n": 1, "since": end}
        room = None
        if owner and team.get("_teams"):
            # 소유는 **팀원 이름**이다(부서 이름은 언어별 두 벌). 편성에 없는 소유는 「미배정」이 아니라 방 미상이다
            if any(owner in (t.get("members") or []) for t in team["_teams"]):
                room = dept_of(owner, team)
        since = row.pop("since")
        rows.append(dict(row,
                         job=mask_text(job, homes, words) or None,
                         owner=mask_text(owner, homes, words) or None,
                         room=room,
                         at=(datetime.fromtimestamp(since, timezone.utc).isoformat()
                             if since is not None else None),
                         age_sec=int(max(0, now - since)) if since is not None else None))
    rows.sort(key=lambda r: (r["room"] is None, r["room"] or "", r["job"] or ""))
    return rows, warns


def activity_fields(s, homes, words):
    """scan_session 결과 하나 → 「지금 무슨 일을」 칸들(act·act_target·target_scope·act_n·motion·verb·target).

    **팀장(members)과 팀원(crew)이 같은 함수를 쓴다.** 두 벌이면 한쪽만 고쳐지고, 그때 느슨한 쪽
    (마스킹 순서·반출 범위)이 남는다 — 서브에이전트가 저장소 밖 파일을 만지면 팀장과 똑같이 빈칸이어야 한다.
    """
    # ⚠ **분류는 원본으로, 표시만 가린다.** 값을 먼저 지우고 분류하면 확장자가
    # 사라져 문서 편집이 코드 편집으로 뭉개진다 — **가리는 것과 모르는 것은 다르다.**
    act_key, act_raw, act_n = classify_activity(list(s["events"]))
    tool_raw = s["tool"][1] if s["tool"] else ""
    if not act_key and s["tool"]:   # 최근 창이 비면 마지막 행위로 대신한다
        act_key = classify_one(s["tool"][0], tool_raw) or "other"
        act_raw, act_n = tool_raw, 0

    # 반출 범위 — **마스킹 전 원본**으로 잰다(축약 뒤엔 안팎을 못 가린다)
    scopes = [path_scope(x, s.get("cwd")) for x in (tool_raw, act_raw) if x]
    target_scope = "none" if not scopes else ("out" if "out" in scopes else "in")

    # 마스킹은 축약보다 먼저 — one_line 안의 short_target 이 자르기 전에 가린다
    tool = s["tool"]
    if tool:
        tool = (tool[0], mask_text(tool[1], homes, words)[:120])   # 마스킹 뒤에 자른다
    verb, target = one_line(tool, mask_text(s["text"], homes, words)[:80])
    act_target = mask_text(act_raw, homes, words)[:160]
    if target_scope == "out":
        # 저장소 밖 — **값을 안 만든다.** 파일명도 저장소·프로젝트 이름도
        target, act_target = "", ""
    motion = ACT_MOTION.get(act_key, "none")
    # 협의·대기는 대상을 안 붙인다 — 「칩이 곧 답」이고 원문은 상세 패널 몫이다
    # (design §5-3: 비개발자용 칩과 개발자용 원문이 한 줄에 섞이면 둘 다 안 읽힌다)
    act_target = display_target(act_target) if act_key not in ("talk", "wait") else ""
    return {"act": act_key, "act_target": act_target, "target_scope": target_scope, "act_n": act_n,
            "motion": motion, "verb": verb, "target": target}


# ── 서브에이전트(팀원) — docs/design/floor3d/crew-v1.md §수집기 계약 ────────────
# 세션 = 팀장, 그 세션이 띄운 서브에이전트 = 팀원. 🔴 **팀원은 사람이 아니다** — 팀장의 `crew` 칸으로만
# 나가고 명단·사람 counts·guest 라벨·슬롯·회의·방문·방 적중(paths_seen·rooms_hit)·이벤트 diff 에 안 들어간다.
# 그래서 scan_session 에 방 목록을 안 준다(빈 목록) — 방 판정 재료를 애초에 안 만든다.
# ⚠ 단 하나 팀장 칸에 닿는 길이 있다: **일하는 팀원이 있으면 팀장 상태가 crew_wait**(오너 11-06, build_state).
#   팀원 자신은 그때도 사람으로 안 센다 — 바뀌는 건 팀장 한 사람의 상태(와 퇴근이던 팀장의 방)뿐이다.
# 신호: `<세션 폴더>/<세션id>/subagents/**/agent-<aid>.jsonl` + 옆의 `agent-<aid>.meta.json`.
CREW_MAX = 12                   # 한 팀장 밑에 싣는 상한. 넘은 수는 crew_more 로만 낸다(화면은 6명까지 그린다)
CREW_HEAD_BYTES = 262_144       # 시작 시각(첫 활동 줄)을 찾는 머리 크기. 첫 줄에 프롬프트 원문이 통째로 실린다
_CREW_META = {}                 # meta 경로 → (mtime, dict). mtime 이 같으면 다시 안 읽는다(5초 주기)
_CREW_START = {}                # jsonl 경로 → 첫 활동 시각. 한 파일 안에서 안 바뀐다 — 찾았을 때만 담는다


def _crew_meta(path):
    """서브에이전트 meta → dict. 없거나 못 읽으면 빈 dict(=「끝났다는 표식 없음」)이고 **캐시하지 않는다** —
    띄우는 순간 쓰는 중인 파일을 반쯤 읽은 결과를 mtime 으로 묶어 두면 그 판정이 다음 쓰기까지 산다."""
    try:
        mt = os.path.getmtime(path)
    except OSError:
        return {}
    hit = _CREW_META.get(path)
    if hit is not None and hit[0] == mt:
        return hit[1]
    try:
        with io.open(path, encoding="utf-8") as f:
            v = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(v, dict):
        return {}
    _CREW_META[path] = (mt, v)
    return v


def _crew_start(path):
    """서브에이전트 jsonl 의 **첫 활동 줄** 시각 = 시작. 꼬리(TAIL_BYTES)에는 없을 수 있어 머리를 따로 읽는다.
    head_facts 를 안 쓰는 이유: 그건 사이드체인 줄을 건너뛰는데 여기는 사이드체인 줄만 활동이다."""
    hit = _CREW_START.get(path)
    if hit is not None:
        return hit
    try:
        with io.open(path, encoding="utf-8", errors="replace") as f:
            head = f.read(CREW_HEAD_BYTES)
    except OSError:
        return None
    lines = head.splitlines()
    if len(head) >= CREW_HEAD_BYTES:
        lines = lines[:-1]                  # 잘린 끝줄
    for line in lines:
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        if e.get("isSidechain") and e.get("timestamp") and is_activity(e):
            _CREW_START[path] = e["timestamp"]
            return e["timestamp"]
    return None                             # 아직 첫 줄이 안 써졌다 — 다음 틱에 다시 본다


def crew_of(lead_path, now, privacy, seen=None):
    """팀장 트랜스크립트 하나 → (도는 팀원 목록, 상한을 넘어 안 실은 수, **일하는** 팀원 수).

    **도는 팀원** = meta `finished` 가 참이 아니고 **그리고** 마지막 활동 나이 < `crew_stale_sec`.
    `finished` 가 없다 ≠ 도는 중이다(옛 판·중단된 실행은 끝나도 표식이 없다) — 그래서 나이로 한 번 더 거른다.
    팀장 상태와 엮는 일(팀원 기다림 crew_wait · 퇴근이면 [])은 부르는 쪽(build_state)이 한다.
    일하는 수는 **상한으로 자르기 전** 전원에서 센다 — 상한 밖(crew_more)의 팀원만 일하는 중이어도
    팀장은 팀원을 기다리는 중이다. 자른 목록으로 세면 13번째가 일할 때 팀장이 「차례」로 돌아간다.

    비용: 파일마다 stat 하나. **mtime 이 이미 stale 이면 meta 도 안 연다** — 마지막 활동 ≤ mtime 이라
    거르는 쪽으로만 넓다(build_state 의 mtime 거르기와 같은 논리). 끝난 팀원은 meta(캐시)만 보고 빠져서
    꼬리를 안 읽는다 — 끝난 파일은 15MB 도 있다. 꼬리는 남은(도는) 팀원만 읽는다.
    """
    homes, words = privacy
    o = office()
    stale, work_sec = o["crew_stale_sec"], o["work_sec"]
    base = os.path.join(os.path.dirname(lead_path), os.path.basename(lead_path)[:-len(".jsonl")], "subagents")
    if not os.path.isdir(base):
        return [], 0, 0
    rows = []
    # 하위 폴더는 11-06 실측 0건이지만 워크플로가 만들 수 있다 — 재귀로 찾는다(crew-v1 §신호 원천)
    for p in glob.glob(os.path.join(base, "**", "agent-*.jsonl"), recursive=True):
        try:
            mtime_age = now - os.path.getmtime(p)
        except OSError:
            continue        # 훑는 사이 사라진 파일
        if mtime_age >= stale:
            continue
        mp = p[:-len(".jsonl")] + ".meta.json"
        if seen is not None:
            seen.update((p, mp))
        meta = _crew_meta(mp)
        if meta.get("finished") is True:
            continue
        s = scan_session(p, [], sidechain=True)
        at = _parse_ts(s["last_ts"])
        if at is not None:
            age = max(0.0, now - at)       # 미래 시각(시계 어긋남)은 0 으로 — 팀장과 같다
            status = "working" if age < work_sec else "idle"
        else:
            # 꼬리에 활동 줄이 없다 — 언제 일했는지 모른다. 팀장 규칙과 같이 mtime 나이로 재고
            # **일하는 중이라고 하지 않는다**(모르는 것을 working 으로 메우지 않는다)
            age = max(0.0, mtime_age)
            status = "idle"
        if age >= stale:
            continue
        aid = os.path.basename(p)[len("agent-"):-len(".jsonl")]
        kind = meta.get("agentType") if isinstance(meta.get("agentType"), str) else ""
        desc = meta.get("description") if isinstance(meta.get("description"), str) else ""
        af = activity_fields(s, homes, words)
        start = _crew_start(p)
        rows.append((_parse_ts(start), {
            # aid·세션 id 원문은 안 낸다(규격 §5-4 와 같은 계열) — 화면이 사람을 붙드는 키로만 쓴다
            "key": hashlib.sha1(aid.encode("utf-8")).hexdigest()[:6],
            "kind": mask_text(kind, homes, words)[:24],
            "fork": meta.get("isFork") is True or kind == "fork",
            # 컷은 마스킹 뒤에 — 앞에서 자르면 이름 중간에 떨어진 조각을 세그먼트 마스킹이 못 알아본다
            "desc": mask_text(desc, homes, words)[:48],
            "bg": meta.get("requestShape") == "background",
            "status": status,
            "act": af["act"], "motion": af["motion"], "verb": af["verb"], "target": af["target"],
            "act_target": af["act_target"], "target_scope": af["target_scope"],
            "started_at": start,           # 아직 첫 활동 줄을 못 찾았으면 None — 시각을 지어내지 않는다
            "last_seen": s["last_ts"],
            "age_sec": int(age),
        }))
    # 시작 순(오래된 것 먼저) — 앞 사람이 끝나도 뒷사람 자리가 안 밀리게. 시작 모름은 맨 뒤, 같으면 키 순
    rows.sort(key=lambda r: (r[0] is None, r[0] or 0.0, r[1]["key"]))
    items = [r for _, r in rows]
    # 팀장을 crew_wait 로 바꾸는 수 = **도는 팀원 전부**(끝나지 않았고 crew_stale_sec 안에 활동 — 이 목록 자체).
    # ⚠ 「마지막 활동 < work_sec(180초)」인 팀원만 세던 첫 판은 팀원이 긴 명령을 돌리거나(7일 실데이터 125개 중 26개에서 36번)
    #    꼬리 300KB 보다 큰 줄(이미지 결과 등)을 쓰면 그 팀원을 idle 로 읽어, 팀장이 「차례(?)」로 튀었다 돌아왔다
    #    (QA 2차 N1 — 라이브에서도 5초짜리 가짜 「차례 넘김」/「팀원에게 맡김」 한 쌍). 조용한 팀원도 일이 안 끝났으면 팀은 일하는 중이다
    busy = len(items)
    return items[:CREW_MAX], max(0, len(items) - CREW_MAX), busy


def build_state(rooms, team, names_cache, privacy=([], []), scan=None, cfg=None, runners=None):
    homes, words = privacy
    now = time.time()
    if scan is None:
        scan = scan_sources(load_sources())
    o = office()
    win, work_sec, idle_sec = o["active_window_sec"], o["work_sec"], o["idle_sec"]
    files = []
    for p in scan.get("files", []):
        try:
            if now - os.path.getmtime(p) < win:
                files.append((os.path.getmtime(p), p))
        except OSError:
            continue        # 훑는 사이 사라진 파일 — 여기만은 조용히 넘어가도 되는 자리다
    files.sort(reverse=True)
    files = [p for _, p in files]

    members = {}
    msgs_of = {}       # 이름 → [(상대, 방향)] — 회의 판정용
    msgs_at = {}       # 이름 → [(상대, 방향, ts)] — 방문 판정용 (신선도가 필요하다)
    room_last = {}     # 방 → 마지막 활동 age(초). 빈 방의 「마지막 활동」 표시용
    paths_seen, rooms_hit = 0, set()
    runs = []          # 무인 실행기 — 사람 명단과 **처음부터** 갈라 둔다(명세 §6)
    ep_unknown = {}    # 모르는 entrypoint 값 → 파일 수 (경고 재료)
    crew_seen = set()  # 이 틱에 들여다본 서브에이전트 파일 — 캐시를 이 집합으로 줄인다(무한히 안 자라게)
    # 🔴 **나이는 마지막 활동 줄의 시각으로 잰다 — mtime 이 아니다**(is_activity 참고).
    # 그래서 같은 이름의 재시작 세션 중 「현재」도 mtime 순이 아니라 활동 순으로 고른다 —
    # 옛 파일 꼬리에 메타 줄이 붙으면 mtime 이 새 파일을 앞질러 방금 일한 세션을 가린다.
    # 위 mtime 거르기는 그대로 둔다: mtime ≥ 마지막 활동이라 거르는 쪽으로만 넓다.
    scanned = []
    for path in files:
        s = scan_session(path, rooms)
        # 명단에서 빠질 사람(퇴근 guest·중복 이름)의 경로도 모수에 넣는다 —
        # 「우리가 몇 개를 봤나」는 누구를 그리기로 했는지와 별개 사실이다
        paths_seen += s["paths_seen"]
        rooms_hit |= set(s["rooms_hit"])
        at = _parse_ts(s["last_ts"])
        try:
            mtime_age = now - os.path.getmtime(path)
        except OSError:
            continue
        hf = head_facts(path)
        ep = hf["entrypoint"] or s.get("entrypoint")
        if ep == EP_RUNNER:
            # 🔴 여기서 빠진다 — 아래 사람 루프(guest 라벨·명단·슬롯·이벤트·붐빔 집계)에 한 번도 안 들어간다.
            # 경로 모수(paths_seen)는 위에서 이미 셌다 — 「무엇을 봤나」는 누구를 그리나와 별개 사실이다
            owner, job = hf["run"] or (None, None)
            runs.append({"sid": os.path.basename(path)[:8],     # 묶음 키로만 쓴다 — 밖으로 안 낸다
                         "owner": owner, "job": job, "start": _parse_ts(hf["start"]),
                         "end": at, "ended": bool(s.get("ended"))})
            continue
        if ep and ep != EP_PERSON:
            ep_unknown[ep] = ep_unknown.get(ep, 0) + 1     # 사람으로 그리되(현행 유지) 경고를 낸다
        scanned.append((at if at is not None else float("-inf"), path, s, at, mtime_age))
    scanned.sort(key=lambda r: r[0], reverse=True)
    # 미매핑 세션의 라벨은 **먼저 한꺼번에** 정한다 — 한 건씩 붙이면 충돌을 못 본다.
    # 실행기를 뺀 **뒤에** 정한다 — 실행기 sid 가 guest 후보에 들어가면 남의 라벨 폭까지 바꾼다(명세 §6-2)
    labels = guest_labels([os.path.basename(p)[:8] for _, p, _, _, _ in scanned
                           if not names_cache.get(os.path.basename(p)[:8])])
    for _, path, s, at, mtime_age in scanned:
        sid_full = os.path.basename(path)[:-6]     # .jsonl 제거 — 훅 파일명과 같은 키
        sid = os.path.basename(path)[:8]
        # 미매핑 세션은 원시 세션 id 를 노출하지 않는다 (규격 §5-4)
        mapped = names_cache.get(sid)
        name = mapped or labels[sid]
        # 같은 이름의 재시작 세션이 여럿이면 가장 최근에 **일한** 파일이 그 팀원의 현재다.
        # (guest 는 labels 가 이미 갈라 놨으므로 여기서 겹치지 않는다)
        if name in members:
            continue
        if at is not None:
            age = max(0.0, now - at)       # 미래 시각(시계 어긋남)은 0 으로
            status = "working" if age < work_sec else ("idle" if age < idle_sec else "offline")
        else:
            # 꼬리에 활동 줄이 하나도 없다 — **언제 일했는지 모른다.** 모르는 것을 mtime(=메타
            # 줄을 덧붙인 시각)으로 메우면 working 이 된다. 모르면 일하는 중이라고 하지 않는다
            age = mtime_age
            status = "idle" if age < idle_sec else "offline"
        # 턴이 끝난 세션은 **일하는 중도 쉬는 중도 아니다 — 사람 차례다.**
        # 시각만 보면 끝낸 직후 10분은 working, 그 뒤엔 idle 로 읽혀 둘 다 틀린다.
        # ⚠ 이 근사가 **못 가르는 것**: 도구 승인 프롬프트에 걸려 멈춘 세션은
        # 마지막 항목이 tool_use 라 여기서 working 으로 남는다(훅이 있어야 갈린다).
        if s.get("turn") == "end" and status != "offline":
            status = "waiting"
        # 훅이 붙어 있으면 그 판정이 시각 근사를 이긴다 — 정확한 신호가 우선이다
        waiting, wait_reason = hook_state(sid_full)
        if waiting and status != "offline":
            status = "waiting"
        elif waiting is False and status == "idle":
            status = "working"      # 방금 입력을 받았다

        # ── 팀원 기다림(crew_wait) — 오너 11-06 결정(crew-v1 §오너 판단) ──
        # 팀장이 서브에이전트를 백그라운드로 띄우고 턴을 끝내면 위 판정은 waiting(「차례」)이다. 그런데 그 팀장은
        # 사람을 기다리는 게 아니라 **팀원을 기다린다** — 실데이터 팀원 활동 줄의 60% 가 이 구간이었다.
        # 그래서 팀장 자신의 판정(own)이 차례·유휴·퇴근이고 **도는 팀원**(끝나지 않았고 crew_stale_sec 안에 활동 —
        # crew_of 가 싣는 목록)이 하나라도 있으면 crew_wait 로 바꾼다. 팀장 자신이 일하는 중(working)이면 그대로 working 이다.
        # (첫 판은 「마지막 활동 < work_sec 인 팀원」만 셌다 — 긴 명령 중인 팀원 때문에 팀장이 차례로 튀었다, crew_of 끝 주석)
        # 🔴 팀원은 **퇴근 판정·퇴근 guest 거르기보다 먼저** 센다. 종전엔 퇴근이 아닌 팀장에게만 불러서,
        #    팀장이 60분 조용하면 일하는 팀원까지 통째로 사라졌다(실데이터 249개 중 1건). 「팀원이 일하는
        #    동안에는 퇴근 처리하지 않는다」가 결정이다 — 퇴근이 정해진 뒤에 세면 그 결정을 못 지킨다.
        # 🔴 예외 — 훅 사유 `permission` 이면 waiting 그대로 둔다. 도구 승인 프롬프트에 걸린 팀장은
        #    **사람이 손대기 전엔 한 발도 못 나간다** — 팀원이 일해도 그 팀장은 정말 사람 차례다.
        #    나머지 사유는 바꾼다: `stop`(Stop 훅 = 턴 끝)은 위 트랜스크립트 턴 끝 근사와 같은 사실이고,
        #    `notification`(권한 낱말 없는 알림)은 대개 턴 끝 뒤 「입력을 기다림」 유휴 알림이라 역시 턴 끝과 같다.
        #    ⚠ 이 갈림은 권한 낱말(permission_markers)에만 기댄다 — 승인 아닌 다른 「사람 필요」 알림은
        #    지금 사유 키가 따로 없어 notification 으로 뭉치고, 팀원이 일하면 crew_wait 가 된다.
        # ⚠ 퇴근(own offline) + 신선한 permission 훅은 기본 임계에선 안 생긴다(훅 신선 1800초 < idle_sec 3600).
        #    idle_sec 를 1800 아래로 낮춘 팀에서만 생기고, 종전 규칙(퇴근이 훅을 이긴다)대로 permission 을 안 보고 crew_wait 로 간다.
        own = status
        crew, crew_more, crew_busy = crew_of(path, now, privacy, crew_seen)
        if crew_busy and own in ("waiting", "idle", "offline") \
                and not (own == "waiting" and wait_reason == "permission"):
            status = "crew_wait"
        if status == "offline":
            # 퇴근 + 도는 팀원 없음 → 팀원도 없다(crew-v1). 도는 팀원이 있으면 위에서 이미 crew_wait 라 여기 안 온다
            crew, crew_more = [], 0

        # **퇴근 보드의 모집단은 「팀」이다** (design room-structure-v2 §2).
        # 이름을 못 얻은 세션은 팀과 한 번도 말을 섞지 않은 세션이라 「누가 나갔나」의
        # 답이 아니다. `guest-XXXX` 가 보드를 채우면 그 보드가 나르는 정보가
        # 「누가 나갔나」에서 「모르는 세션이 여럿 있다」로 바뀐다(불변식 25).
        # ⚠ **활동 중인 guest 는 사무실에 그대로 선다** — 그 활동은 실재하고 신호가
        # 있으니 그리는 게 맞다(불변식 24). 퇴근만 소속을 전제하는 상태다.
        # 은퇴 창(ACTIVE_WINDOW_SEC)은 안 건드린다 — 임계는 화면 밀도로 조정하지 않는다.
        # 팀원이 일하는 퇴근 guest 는 위에서 이미 crew_wait 다 — 퇴근이 아니므로 여기서 안 빠진다.
        if status == "offline" and not mapped:
            continue

        af = activity_fields(s, homes, words)

        msgs_of[name] = s["msgs"]
        msgs_at[name] = s["msgs_ts"]
        project = settled_room(name, s["room_hits"], s["room"])   # 현재 프로젝트(태그)
        room = dept_of(name, team) if team.get("_teams") else project    # 축은 _load_config 이 정한다
        if room:
            room_last[room] = min(room_last.get(room, age), age)
        members[name] = {
            "name": name,
            # 세션 id 는 내보내지 않는다. guest 라벨에서 4자만 쓰는 것도 「누가 누구인지
            # 구분되게」가 목적이지 id 자체가 필요한 게 아니다. 화면은 이름으로만 다룬다
            # (①과 같은 계열: 주석은 노출 안 한다는데 구현이 내보내고 있었다 — QA 지적)
            "guest": not mapped,
            "status": status,
            "wait": wait_reason,         # 대기 **사유 키** (stop/notification/permission) — crew_wait 여도 그대로 싣는다
            # 퇴근만 방이 없다. 퇴근이던 crew_wait 팀장은 방을 되찾는다 — 팀원이 그 책상 둘레에서 일한다
            "room": room if status != "offline" else None,
            "project": project,          # 자리 명패 — 「누가 무엇을」은 사람 단위로 읽는다
            "act": af["act"],
            "act_target": af["act_target"],
            # 없음 / 안 / 밖 — **가린 것과 없는 것은 다르다.** 화면이 「작업 중」을
            # 그릴 자리가 여기다(문구는 화면 몫 — 수집기는 라벨을 안 낸다)
            "target_scope": af["target_scope"],
            "act_n": af["act_n"],
            "motion": af["motion"],      # type | read | run | none (연기 채널)
            "verb": af["verb"],          # 개발자용 원본 (상세 패널)
            "target": af["target"],
            # 막힘은 **팀장 자신의 판정(own)**으로 건다 — crew_wait 로 바꾼 것은 팀원 신호지 팀장의 자기 신고가
            # 아니다. 퇴근이던 팀장이 crew_wait 가 됐다고 옛 [차단] 메시지가 되살아나면 안 바뀐 사실이 바뀐 것처럼 보인다
            "blocked": s["blocked"] and own != "offline",
            "last_seen": s["last_ts"],
            "age_sec": int(age),
            # 이 세션이 띄운 서브에이전트(팀원) — **사람이 아니다.** 아래 counts·슬롯·회의·방문·이벤트는
            # 이 칸을 안 본다. 키는 늘 있다: 없음([] · 0)과 「안 읽음」을 안 섞는다(crew-v1 §수집기 계약)
            "crew": crew,
            "crew_more": crew_more,      # 상한(CREW_MAX)을 넘어 안 실은 수 — 화면의 「+N」 재료
        }

    # 이번 틱에 안 본 파일(끝나 stale 해졌거나 팀장 파일이 은퇴 창 밖으로 나간)은 캐시에서 내린다. 다시 보이면 한 번 더 읽을 뿐이다
    for cache in (_CREW_META, _CREW_START):
        for k in [k for k in cache if k not in crew_seen]:
            cache.pop(k, None)

    # 손님(한 번도 이름을 못 얻은 세션)은 슬롯을 안 받는다 — 회색은 그들 몫이다
    slots = assign_slots([m["name"] for m in members.values() if not m["guest"]],
                         team, team.get("_path", ""))
    for m in members.values():
        sl = slots.get(m["name"]) or {}
        m["palette_slot"] = sl.get("palette_slot", 0)
        m["prop_slot"] = sl.get("prop_slot", 0)
        if sl.get("monogram"):
            m["monogram"] = sl["monogram"]
    # 전달 방문 — 회의(왕복)와 달리 **단발 메시지**가 근거다. 최근 것만 낸다.
    # crew_wait 는 자리에 있다(퇴근이 아니다) — 방문을 받을 수 있다. 회의(find_meetings)도 같은 선을 쓴다
    alive = {m["name"] for m in members.values() if m["status"] != "offline"}
    meetings = prune_meetings(find_meetings(list(members.values()), msgs_of),
                              {m["name"]: m.get("act") for m in members.values()})
    in_meet = {n for mt in meetings for n in (mt["a"], mt["b"])}
    # ⚠ 종전엔 **시각을 안 봤다.** 그 사람의 마지막 메시지가 마지막인 한 계속 실려서
    # 한 번의 전달이 몇 분씩 서 있었고, 그 위에 방문 모션이 올라오자 사용자 눈에
    # 「두세 번 왔다갔다」로 보였다(사용자 신고 21, dev 실측: 100초에 세 번).
    # **회의는 지속되는 상태라 prune_meetings 가 수명을 관리하는데 방문에는 그게 없었다** —
    # 같은 성질의 두 자료구조 중 한쪽만 수명이 있었다.
    # 방문은 **한 번 일어나고 끝나는 사건**이라 상태 기계가 아니라 **신선도 창**이 맞다.
    fresh = office()["visit_fresh_sec"]
    visits = []
    for name, msgs in msgs_at.items():
        if name not in alive or name in in_meet:
            continue
        for other, direction, ts in reversed(msgs):
            if direction != "out":
                continue
            at = _parse_ts(ts)
            # 시각을 못 읽으면 **안 그린다.** 날짜 없는 사건을 그리면 영영 서 있는다 —
            # 그게 지금 고치는 결함의 형태다
            if at is None or now - at > fresh:
                break               # 뒤로 갈수록 오래된 것이라 더 볼 필요 없다
            if other in alive and other not in in_meet:
                visits.append({"from": name, "to": other, "age_sec": int(max(0, now - at))})
                break
    visits.sort(key=lambda v: v["age_sec"])      # 가장 최근 전달이 먼저
    note_room_hits(rooms, rooms_hit, paths_seen)
    warn_stale_rooms(rooms, rooms_hit,
                     ((cfg or {}).get("rooms") or {}).get("stale_warn_hours")
                     or DEFAULT_STALE_WARN_HOURS)
    order = {n: i for i, n in enumerate(team.get("known", []))}
    roster = sorted(members.values(), key=lambda m: (order.get(m["name"], 99), m["name"]))
    if runners is None:
        try:
            runners = _load_runners()
        except ConfigError:
            runners = {}        # 단발·검사 경로. 도는 서버는 Config 가 읽고 못 읽음을 reload 로 낸다
    runner_list, runner_warns = runner_rows(runs, team, runners, privacy, now)
    runner_warns += [{"code": "entrypoint_unknown", "value": mask_text(v, homes, words)[:24], "n": n}
                     for v, n in sorted(ep_unknown.items())]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "counts": {
            "working": sum(1 for m in roster if m["status"] == "working"),
            "waiting": sum(1 for m in roster if m["status"] == "waiting"),
            "idle": sum(1 for m in roster if m["status"] == "idle"),
            "offline": sum(1 for m in roster if m["status"] == "offline"),
            # 팀원 기다림 — **사람 칸이다**(팀장은 사람). 한 사람은 한 상태라 위 넷과 겹치지 않는다:
            # crew_wait 팀장은 waiting·idle·offline 어디에도 안 들어간다(다섯을 더하면 명단 수)
            "crew_wait": sum(1 for m in roster if m["status"] == "crew_wait"),
            # 서브에이전트 수 — 위 다섯(사람)과 **다른 축**이라 더해 「전원」을 만들지 않는다.
            # 안 실은 수(crew_more)까지 센다: 화면 머리 칩은 그려진 몸 수가 아니라 도는 수를 말한다
            "crew": sum(len(m["crew"]) + m["crew_more"] for m in roster),
        },
        # 구역 키 → 표시 이름. **화면은 키로 찾고 이름으로 그린다** (C0=I0)
        "zone_names": team.get("_zone_names", {}),
        "rooms": ([t["name"] for t in team.get("_teams", [])] + [team.get("_unassigned", "미배정")]
                  if team.get("_teams") else [r["name"] for r in rooms]),
        "projects": sorted({m["project"] for m in roster if m.get("project")}),
        "meetings": meetings,
        "visits": visits[:2],        # 동시 방문 2건 상한 (design §4)
        "room_last_sec": {k: int(v) for k, v in room_last.items()},
        # 방 조각이 이 주기에 **한 번도 안 맞았다.** 조각을 같이 싣는다 — 이름만
        # 있으면 `test-suite` 대 `testsuite` 같은 한 글자 차이를 사람이
        # 설정 파일을 열어 눈으로 찾아야 한다 (QA 제안)
        "rooms_unmatched": [
            {"name": r["name"],
             "match": [mask_text(f, homes, words)
                       for f in (r.get("match") or r.get("prefixes") or [])],
             # **그 방이 마지막으로 맞은 뒤 본 경로 수.** 한 주기만 보면 못 쓴다 —
             # 실측 첫 판에서 `WebApp` 이 「안 맞음」으로 떴는데, 그건 조각이 틀린 게
             # 아니라 **오늘 아무도 WebApp 을 안 만진 것**이었다. 한 주기짜리 신호는
             # 첫날부터 거짓 경보가 된다. 누적이 있어야 화면이 임계를 정할 수 있다
             # **시각이 사람이 읽는 축이다.** 화면은 「사흘째 안 맞았다」를 그대로
             # 말할 수 있고, 임계를 시간으로 잡으면 팀 활동량에 안 흔들린다
             "last_hit_at": (_ROOM_HITS.get(r["name"]) or {}).get("last_hit_at"),
             "first_seen_at": (_ROOM_HITS.get(r["name"]) or {}).get("first_seen_at"),
             # 세기 축은 그대로 둔다 — 시각과 축이 달라서, 둘이 같이 있어야
             # 「오래됐지만 볼 기회도 없었다」와 「많이 봤는데도 안 맞았다」가 갈린다
             "paths_since_hit": _ROOM_MISS.get(r["name"], 0)}
            for r in rooms if r["name"] not in rooms_hit],
        # **판정의 모수.** 0이면 「안 맞음」은 설정 오류의 증거가 아니라 무정보다 —
        # 아무도 아무것도 안 만진 주기에는 모든 방이 「안 맞음」이 된다
        "paths_seen": paths_seen,
        # 이력을 못 읽었으면 **그 사실이 화면에 나가야 한다.** 조용히 빈 것으로
        # 시작하면 「방금 설정한 방들」로 보이고, 그 사이 경고 문턱이 다시 처음부터다
        "rooms_history": ({"state": "lost", "since": _ROOM_HITS_LOST,
                           "error": "적중 이력을 못 읽었다 — 이 시각 이후 관측만 남는다"}
                          if _ROOM_HITS_LOST else {"state": "ok", "since": None, "error": ""}),
        # **어디를 몇 개 읽었는지.** 이게 없으면 명단 0명이 「아무도 일 안 함」인지
        # 「다른 홈을 보고 있음」인지 화면이 못 가린다 — 오늘 네 번째 같은 형태였다
        "sources": source_rows(scan, privacy),
        # 있는데 안 읽는 곳 — **여기도 경로를 안 낸다.** 「어떤 자리가 하나 더 있다」까지가
        # 화면이 알아챌 재료이고, 어디인지는 운영자가 자기 기계에서 본다(콘솔 로그에 있다)
        "sources_unread": [{"kind": source_kind(p)} for p in scan.get("unread", [])],
        # ⚠ 실행기 경고(`entrypoint_unknown`·`runner_status_*`)는 limit_warnings 밖에서 붙는다 —
        # verify-lexicon 은 그 함수 본문만 읽으므로 이 두세 코드는 **아직 어휘 대조 밖**이다(화면 4단계 몫)
        "config": dict(cfg or {}, warnings=limit_warnings(rooms, team, roster) + runner_warns),
        # 무인 실행기(명세 §5-2 한 줄의 재료). **사람 집계 어디에도 안 들어간다** — 명단·counts·guest·슬롯·
        # 이벤트·붐빔 경고는 전부 위 `roster` 만 본다. room=None 이면 방 미상(관제판 구획에만 선다)
        "runners": runner_list,
        # 방 이름의 언어별 값. **정체성(`room`)은 안 바꾼다** — 언어에 따라 바뀌면
        # C0 에서 고친 「이름이 곧 식별자」 결합이 되살아난다. 화면이 여기서 고른다.
        # 문자열로 적은 방은 **항목이 없다** — 그게 「모든 언어 공통」이라는 의도다
        "room_names": mask_room_names((cfg or {}).get("room_names"), privacy),
        "members": roster,
    }


# ── 활동 이벤트 누적 ─────────────────────────────────────────────
# 활동 흐름이 브라우저 메모리에만 있으면 탭을 새로 열 때마다 0 이 된다
# (실측: 라이브 「아직 관찰된 변화 없음」 — 저장이 아예 없었다). 서버가 상태 변화를
# 파일로 쌓아야 이력이 남고, design 의 타임라인 밀도 규격과 P3 리플레이의 재료가 된다.
EVENTS = os.path.join(HERE, "out", "events.jsonl")
# 오너 선언 정본 — 경로는 설정으로 바꿀 수 있다(planner §6). 복사본 금지
# ⚠ **저장소 내용물이 아니라 운영 산출물이다.** `config/*.local.json`·`collector/out/**`
# 와 같은 층위다. 종전엔 `docs/` 에 있었는데 — 정본이라는 것과 저장소에 들어간다는 것은
# 다른 문제다. 그 파일은 실명·사내 도메인·토큰 언급을 **문장으로** 담고 있어서
# 마스킹으로도(경로가 아니라 문장이다) 필드 분리로도(title 자체에 들어 있다) 안전해지지
# 않는다 — **값을 저장소에 안 두는 것**만 답이다. 공개판과 운영본이 **파일 유무로** 갈린다.
OWNER_SRC = (os.environ.get("OPENFLOOR_OWNER_FILE")
             or os.path.join(ROOT, "config", "pending-owner.local.json"))
# 오너 확인 채널은 **켠 사람만 쓰는 기능**이다. 켰는지는 둘 중 하나로 안다:
# 환경변수로 경로를 줬거나, 기본 자리에 파일을 만들었거나. 둘 다 아니면 「미설정」 —
# 화면은 아무것도 안 그린다(남의 PC 에 고칠 수 없는 경보를 띄우지 않는다).
# 경로를 줬는데 파일이 없으면 그건 고장이라 지금처럼 「채널 없음」 경보다.
OWNER_EXPLICIT = bool(os.environ.get("OPENFLOOR_OWNER_FILE"))
# PM 일일 리포트 상태 — 리포트 스크립트가 **시작·실패·성공** 세 지점에서 갱신한다.
# 화면은 「오늘 돌았나」 한 줄만 그린다(design `docs/design/pm-report-line-v1.md`).
# 🔴 **정본을 그대로** 서빙한다. 복사본을 두면 복사가 멈춘 날 **어제의 성공이 오늘로 보인다** —
#    이 줄이 없애려는 「안 돌았는데 아무도 모른다」와 같은 모양이다.
# ⚠ **기본값이 없다.** 정본은 저장소 밖(운영 PC 의 PM 상태 폴더)이고 그 경로엔 실명이 들어
#    있어 **저장소에 적을 수 없다.** 환경변수로만 받는다. 저장소 안 기본 자리를 만들면
#    거기 **사본을 두라는 초대**가 된다.
# ⚠ 없으면 `None` → 404 + `X-Openfloor-Unset` — 화면이 **「경로 미설정」과 「파일 없음」을
#    가른다.** 수집기를 환경변수 없이 띄운 날이 「한 번도 안 돎」으로 읽히면 안 된다.
PM_REPORT_SRC = os.environ.get("OPENFLOOR_PM_REPORT_FILE") or None
# 보존은 **개수가 아니라 시간**으로 말한다. 종전 상한은 4000건이고 주석은
# 「하루치보다 넉넉」이었는데, 실측 3건/분이면 **약 22시간**이라 하루가 안 됐다 (QA F7).
# 개수로 자르면 남는 기간이 발생량에 따라 흔들려서 **무엇을 보장하는지 말할 수 없다.**
# 시간으로 자르면 보장이 문장이 된다. 개수 상한은 폭주 대비 **안전판으로만** 남긴다.
EVENTS_KEEP_SEC = 24 * 3600
EVENTS_MAX = 20000
TRIM_EVERY_SEC = 600        # 매 주기 전체를 다시 읽지 않는다 — 5초 주기다
_LAST_TRIM = 0.0
PREV_SNAP = os.path.join(HERE, "out", "prev.json")
_BASELINE_DONE = False


_PREV_SAVED_AT = None       # 직전 스냅샷이 **언제의 상태인가**


def _load_prev():
    """직전 스냅샷을 디스크에서 되살린다.

    메모리에만 두면 서버를 다시 만질 때마다 기준선이 사라져, 그 구간의 **진짜 변화도
    같이 유실**된다(PM 질문 2026-09-09). 파일로 남기면 재기동을 사이에 두고도 비교가
    이어지고, 「출근 폭발」도 안 난다 — 둘을 같이 해결한다.

    ⚠ **언제의 상태인지도 같이 읽는다.** 종전엔 이름→상태만 담아서, 재기동 뒤 첫 틱이
    **그 사이에 일어난 변화**를 **지금 일어난 것처럼** 찍었다(실측: 15시간 갭 뒤 한 초에
    「퇴장」 6건 — 사람이 보면 「새벽에 6명이 동시에 퇴근」이다).
    **시각은 못 고친다. 언제였는지 모르기 때문이다. 그러면 모른다고 말하는 것이 답이다.**
    """
    global _PREV_SAVED_AT
    _PREV_SAVED_AT = None
    try:
        with io.open(PREV_SNAP, encoding="utf-8") as f:
            v = json.load(f)
        if not isinstance(v, dict):
            return {}                               # null·[] 이어도 죽지 않는다
        if "members" in v and isinstance(v["members"], dict):
            _PREV_SAVED_AT = v.get("_saved_at")
            return v["members"]
        return v            # 옛 평면 형식 — 형식을 바꾸면서 이력을 잃으면 그것도 유실이다
    except Exception:
        return {}


_PREV_MEMBERS = _load_prev()


def diff_events(roster):
    """직전 스냅샷과 비교해 변화만 이벤트로. 같은 상태의 반복은 이벤트가 아니다.

    **기동 직후 첫 스냅샷은 기준선만 세우고 이벤트를 안 낸다.** 안 그러면 서버를
    재기동할 때마다 전원 「출근」이 다시 찍혀 이벤트 수가 부풀고, 발생량 실측이
    오염된다(실측: 재기동 4회에 seen 48건 — 대부분이 노이즈였다).
    """
    global _BASELINE_DONE
    had_prev = bool(_PREV_MEMBERS)
    out = []
    now = datetime.now(timezone.utc).isoformat()
    for m in roster:
        p = _PREV_MEMBERS.get(m["name"])
        if p:
            # 기준선에 room 키가 아예 없으면(옛 스냅샷·부서 전환 전 형식) 이동이 아니라
            # **모르는 것**이다. 그걸 이동으로 내면 재기동마다 전원 대이동이 찍힌다 (QA F6)
            if "room" in p and p.get("room") != m["room"] and (p.get("room") or m["room"]):
                out.append({"ts": now, "kind": "move", "who": m["name"],
                            "from": p.get("room"), "to": m["room"]})
            if p.get("act") != m["act"] and m["act"]:
                # ⚠ **대상이 빈 이유를 같이 싣는다.** 실측: act 이벤트가 거의 전부
                # 대상이 비어 있다 — 반출 범위 때문이 아니라 `display_target` 이
                # 파일처럼 보일 때만 붙이고 `talk`·`wait` 은 아예 안 붙여서다.
                # 이유를 안 실으면 **「가린 것」과 「원래 없는 것」이 화면에서 같아 보이고**,
                # 「기록이 있는데 내용이 없다」가 「기록이 없다」로 읽힌다
                out.append({"ts": now, "kind": "act", "who": m["name"],
                            "act": m["act"], "target": m.get("act_target", ""),
                            "scope": m.get("target_scope", "none")})
            if p.get("status") != m["status"]:
                out.append({"ts": now, "kind": "status", "who": m["name"],
                            "from": p.get("status"), "to": m["status"]})
            if p.get("blocked") != m["blocked"]:
                out.append({"ts": now, "kind": "block", "who": m["name"],
                            "on": bool(m["blocked"])})
        else:
            out.append({"ts": now, "kind": "seen", "who": m["name"],
                        "room": m["room"], "act": m["act"]})
        _PREV_MEMBERS[m["name"]] = {k: m.get(k) for k in
                                    ("room", "act", "status", "blocked")}
    try:
        os.makedirs(os.path.dirname(PREV_SNAP), exist_ok=True)
        tmp = PREV_SNAP + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            json.dump({"_saved_at": datetime.now(timezone.utc).isoformat(),
                       "members": _PREV_MEMBERS}, f, ensure_ascii=False)
        os.replace(tmp, PREV_SNAP)
    except Exception:
        pass
    if not _BASELINE_DONE:
        _BASELINE_DONE = True
        # ⚠ 첫 틱의 이벤트는 **「지금 일어난 일」이 아니라 「그 사이에 일어난 일」**이다.
        # 시각을 지금으로 찍으면 화면이 없는 사건을 그린다 — 아침의 「가짜 출근 48건」과
        # 오늘 새벽의 「퇴장 6건」은 **방향만 반대인 한 결함**이다(입장이냐 퇴장이냐).
        # 그때 고친 것은 「기준선이 아예 없으면 삼킨다」였는데, **기준선이 있는 갭은
        # 그 수정이 안 덮었다.** 삼키지는 않는다(진짜 변화가 유실된다) — **표식을 단다.**
        gap = None
        at = _parse_ts(_PREV_SAVED_AT)
        if at is not None:
            gap = int(max(0, time.time() - at))
        for e in out:
            e["since"] = _PREV_SAVED_AT     # 이 시각 **이후** 어딘가에 일어났다
            e["gap_sec"] = gap              # None = 언제인지조차 모른다(옛 스냅샷)
        # 되살린 기준선이 있으면 재기동을 건너뛴 변화도 그대로 낸다.
        # 기준선이 아예 없을 때만(최초 가동) 첫 스냅샷을 삼킨다.
        return out if had_prev else []
    return out


def append_events(evs):
    if not evs:
        return
    os.makedirs(os.path.dirname(EVENTS), exist_ok=True)
    with io.open(EVENTS, "a", encoding="utf-8") as f:
        for e in evs:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    trim_events()


def trim_events():
    """하루치를 남긴다. 10분에 한 번만 실제로 훑는다.

    날짜 판정을 못 하는 줄(깨진 JSON·ts 없음)은 **버리지 않는다** — 못 읽었다고 없는
    셈 치면 그게 이 프로젝트에서 반복해 밟은 형태다. 대신 개수 안전판이 파일 크기를
    묶는다.
    """
    global _LAST_TRIM
    now = time.time()
    try:
        if now - _LAST_TRIM < TRIM_EVERY_SEC and os.path.getsize(EVENTS) < 5_000_000:
            return
        _LAST_TRIM = now
        with io.open(EVENTS, encoding="utf-8") as f:
            lines = f.readlines()
        cut = (datetime.now(timezone.utc)
               - timedelta(seconds=EVENTS_KEEP_SEC)).isoformat()
        keep = []
        for ln in lines:
            try:
                ts = json.loads(ln).get("ts")
            except Exception:
                ts = None       # 못 읽은 줄은 남긴다
            if ts is None or ts >= cut:
                keep.append(ln)
        if len(keep) > EVENTS_MAX:
            keep = keep[-EVENTS_MAX:]
        if len(keep) == len(lines):
            return
        # 원자적 교체 — 제자리 truncate 하면 클라이언트 fetch 가 그 순간
        # 빈 파일이나 잘린 줄을 읽는다(QA 지적)
        tmp = EVENTS + ".tmp"
        with io.open(tmp, "w", encoding="utf-8") as f:
            f.writelines(keep)
        os.replace(tmp, EVENTS)
    except FileNotFoundError:
        pass                    # 아직 이벤트가 없다 — 이건 정상이다
    except Exception as e:
        # 조용히 삼키지 않는다. 삼키면 파일이 계속 자라는데 화면은 평온하다
        print("[이벤트 정리 실패] %s: %s" % (type(e).__name__, e), flush=True)


def write_state(state):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    with io.open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)   # 원자 교체 — 뷰어가 반쯤 쓰인 파일을 읽지 않게


# ⚠ 종전엔 `directory=HERE` 로 **디렉터리 전체**를 서빙했다. gitignore 로 커밋에서
# 뺀 라이브 캡처(고객사 데이터가 찍힌)·수집기 소스·out/ 전체가 HTTP 200 이었고
# 디렉터리 목록까지 열려 이름을 몰라도 열거됐다 (QA 실측). **git 이 막은 걸
# HTTP 가 뚫는 상황**이라, 화면이 실제로 쓰는 것만 연다.
#
# ⚠ **`serve()` 안이 아니라 여기 있는 이유**: 검사가 이 목록을 훑어야 한다.
# 함수 지역 변수면 **밖에서 못 본다** — 그러면 「무엇을 열어 뒀나」를 재는 검사를
# 목록을 베껴 적어 만들게 되고, **베낀 목록은 원본이 바뀌어도 안 바뀐다.**
# 자리가 없으면 위반이 안 보인다 (`verify-serve-v1.py`).
SERVE_ALLOW = {
    "/": ("office.html", "text/html; charset=utf-8"),
    "/office.html": ("office.html", "text/html; charset=utf-8"),
    "/out/state.json": (os.path.join("out", "state.json"), "application/json; charset=utf-8"),
    "/out/events.jsonl": (os.path.join("out", "events.jsonl"), "application/json; charset=utf-8"),
    # 선언 정본을 **그대로** 서빙한다. 복사본을 두면 지운 항목이 화면에 남는다
    "/out/pending-owner.json": (OWNER_SRC, "application/json; charset=utf-8"),
    # PM 일일 리포트 상태 — 정본 그대로(위 `PM_REPORT_SRC`). 심사는 `verify-serve-v1.py` `KNOWN`.
    # ⚠️ 여기도 **파일이 없으면 404, 빈 JSON 을 만들어 주지 않는다.** 화면이 「한 번도 안 돎」·
    # 「못 읽음」·「오늘 안 돎」을 **파일 모양으로** 가른다.
    "/out/pm-report.json": (PM_REPORT_SRC, "application/json; charset=utf-8"),
    # 3D 바닥(2026-11-05) — 화면 모듈과 그 모델, 저장소에 넣은 Three.js 0.180.0(MIT, `vendor/three/LICENSE`).
    # CDN 이 아니라 여기서 낸다: 오프라인에서도 바닥이 뜨고, 판이 저장소 해시에 묶인다.
    # 모듈 스크립트는 MIME 이 JS 가 아니면 브라우저가 거부한다 — 형식을 틀리면 바닥이 조용히 안 뜬다
    "/office3d.js": ("office3d.js", "text/javascript; charset=utf-8"),
    "/office3d-models.js": ("office3d-models.js", "text/javascript; charset=utf-8"),
    "/vendor/three/three.module.min.js": (os.path.join("vendor", "three", "three.module.min.js"), "text/javascript; charset=utf-8"),
    "/vendor/three/three.core.min.js": (os.path.join("vendor", "three", "three.core.min.js"), "text/javascript; charset=utf-8"),
}

# 쓰기 문은 없다 — 오너 인테이크(`/intake`, 유일한 do_POST)는 2026-10-13 오너 결정으로 걷어냈다.
# 「WSL 세션에 들어와서 직접 말하는데, 화면에서 적어 PM 이 물어가는 구조는 필요 없다」(원문은 project-status §2-1 #47).
# 다시 열 땐 `POST_ALLOW` 를 모듈 수준에 두고 `verify-serve-v1.py` 의 쓰기 검사를 되살린다.


def serve(port):
    # 단일 인스턴스 — 두 수집기가 같은 파일에 append 하면 이벤트가 중복되고
    # 상태 파일이 서로를 덮는다(QA F5: 0.354초 간격 중복 실측). 포트 점유로 막는다.
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind(("127.0.0.1", port))
    except OSError:
        sys.exit("포트 %d 가 이미 쓰이고 있다 — 수집기가 이미 돌고 있는지 확인할 것. "
                 "둘이 동시에 돌면 이벤트가 중복되고 상태 파일이 서로를 덮는다." % port)
    probe.close()
    conf = Config()
    conf.load(strict=True)      # 기동은 엄격 — 깨졌으면 파일·줄을 말하고 종료
    scan = scan_sources(conf.sources)
    scan["unread"] = candidate_sources(conf.sources)
    print(source_summary(scan, conf.privacy))
    hint = config_hint(conf.cfg)
    if hint:
        print(hint, flush=True)
    names = resolve_names(scan["files"], conf.team.get("pins", {}))
    print(f"[이름] {len(names)}건 판별: {sorted(set(names.values()))}")

    stop = threading.Event()

    def loop():
        last_name_scan = time.time()
        unread = scan["unread"]
        while not stop.is_set():
            reloaded = conf.load()  # 설정이 바뀌었으면 갈아 끼운다 (지문이 같으면 안 읽는다)
            if reloaded:
                unread = candidate_sources(conf.sources)
            sc = scan_sources(conf.sources)
            # 「읽지 않는 곳」은 디렉터리 탐색이라 5초마다 돌리지 않는다 — 이름 재판별과
            # 같은 주기로 갱신한다. 그때까지는 직전 결과를 그대로 쓴다
            sc["unread"] = unread
            if reloaded:
                print("[설정] 다시 읽었다 — 방 %d · 부서 %d"
                      % (len(conf.rooms), len(conf.team.get("_teams") or [])), flush=True)
                print(source_summary(sc, conf.privacy), flush=True)
            if time.time() - last_name_scan > 300:
                names.update(resolve_names(sc["files"], conf.team.get("pins", {})))
                unread = sc["unread"] = candidate_sources(conf.sources)
                last_name_scan = time.time()
            # 새로 뜬 세션은 5분 스캔을 안 기다린다 — 머리 8KB 만 읽어 즉시 이름을 붙인다 (pins 가 이긴다)
            fresh = declared_names(sc.get("files", []), names)
            if fresh:
                names.update(fresh)
                names.update(conf.team.get("pins", {}))
                print("[이름] 새 세션 %d건 선언 이름으로 판별: %s" % (len(fresh), sorted(set(fresh.values()))), flush=True)
            try:
                st = build_state(conf.rooms, conf.team, names, conf.privacy,
                                 scan=sc, cfg=conf.as_state(), runners=conf.runners)
                append_events(diff_events(st["members"]))
                write_state(st)
            except Exception as e:
                # 한 번의 실패로 수집을 멈추지 않는다. 멈춘 state.json 은 정상 JSON 이라
                # 화면이 「연결 끊김」조차 못 띄우고 과거를 지금인 척 그린다(QA 지적).
                print("[수집 실패] %s: %s — 다음 주기에 재시도"
                      % (type(e).__name__, e), flush=True)
            stop.wait(5)

    t = threading.Thread(target=loop, daemon=True)
    t.start()

    ALLOW = SERVE_ALLOW

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _deny(self, code=404):
            self.send_response(code)
            self.send_header("Content-Length", "0")
            self.end_headers()

        # 🔴 **복제하지 않는다.** 호스트 판정은 한 벌이다 — 문이 늘면(쓰기 문을 되살리면) 같은 판정을 쓴다.
        # 두 벌이면 한쪽만 고쳐지고, 그때 느슨한 쪽이 남는다.
        _LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1")

        def _host_ok(self):
            """DNS 리바인딩 방어 — 브라우저가 localhost 밖 이름으로 들어오면 거절.

            ⚠️ **빈 Host 도 거절한다.** 브라우저는 반드시 보내므로
            빈 값은 정상 경로가 아니다. **없는 것은 「맞다」가 아니라 「모른다」다.**
            """
            host = (self.headers.get("Host") or "").split(":")[0]
            return host in self._LOCAL_HOSTS

        def do_GET(self):
            if not self._host_ok():
                return self._deny(403)
            url = self.path.split("?")[0]
            hit = ALLOW.get(url)
            if not hit:
                return self._deny()
            rel, ctype = hit
            # 기본 자리에 파일이 없는 오너 채널 = 켜지 않은 기능 → 미설정과 같은 대답 (OWNER_EXPLICIT 주석)
            owner_off = (url == "/out/pending-owner.json" and not OWNER_EXPLICIT
                         and rel is not None and not os.path.exists(rel))
            if rel is None or owner_off:
                # 경로가 설정되지 않은 채널 — **파일 없음과 같은 404 지만 머리로 가른다.**
                # 화면이 둘을 같은 문장으로 그리면 「띄울 때 환경변수를 빠뜨렸다」가
                # 「한 번도 안 돌았다」로 읽힌다.
                self.send_response(404)
                self.send_header("X-Openfloor-Unset", "1")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            path = rel if os.path.isabs(rel) else os.path.join(HERE, rel)
            try:
                with open(path, "rb") as f:
                    body = f.read()
            except OSError:
                return self._deny()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"[서버] http://localhost:{port}/office.html (수집 5초 주기)", flush=True)
    try:
        httpd.serve_forever()
    finally:
        stop.set()


def main():
    known = {"--serve", "--once"}
    unknown = [a for a in sys.argv[1:] if a.startswith("-") and a not in known]
    if unknown:
        sys.exit("모르는 인자: %s (쓸 수 있는 것: --once, --serve [포트])" % " ".join(unknown))
    if "--serve" in sys.argv:
        i = sys.argv.index("--serve")
        port = int(sys.argv[i + 1]) if len(sys.argv) > i + 1 and sys.argv[i + 1].isdigit() else 8788
        serve(port)
        return
    rooms, team, cfg = load_config()
    privacy = load_privacy()
    sources = load_sources()
    scan = scan_sources(sources)
    scan["unread"] = candidate_sources(sources)
    print(source_summary(scan, privacy), file=sys.stderr)
    hint = config_hint(cfg)
    if hint:
        print(hint, file=sys.stderr)
    names = resolve_names(scan["files"], team.get("pins", {}))
    names.update(declared_names(scan["files"], names)); names.update(team.get("pins", {}))
    state = build_state(rooms, team, names, privacy, scan=scan, cfg=cfg, runners=load_runners())
    write_state(state)
    print(json.dumps(state, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
