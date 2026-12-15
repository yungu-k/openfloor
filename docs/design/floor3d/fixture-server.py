# -*- coding: utf-8 -*-
"""3D 바닥 시험용 픽스처 서버 (2026-11-05) — **합성 데이터만** 낸다(실제 트랜스크립트·프로젝트 이름 0).

화면 파일(office.html · office3d*.js · vendor/three)은 저장소 collector/ 를 **그대로** 낸다(매 요청 새로 읽는다 —
고치고 새로고침하면 바로 반영). 상태(/out/state.json)는 아래 장면표에서 만든다. 모양은 수집기 build_state 산출물과 같다.

  python3 docs/design/floor3d/fixture-server.py [포트=8797]
  GET /__phase?n=3   → 장면 3 에 고정 (n=-1 이면 자동 순환, 기본 PHASE_SEC=15초)
  GET /__phase       → 지금 장면

환경: PHASE_SEC · STUB_MODELS=<경로>(모델 대역 파일 — 모델 없이 장면만 잴 때)

장면은 「한 번에 하나씩」이 아니라 **실제로 몰리는 순간**을 흉내 낸다 — 회의 둘 + 방 이동 + 라운지 + 퇴근이 한 틱에 같이 온다.
수집기와 같은 모양인지는 이 서버가 보증하지 않는다 — 실데이터 판은 격리 워크트리에서 수집기를 띄워 따로 잰다.
"""
import copy, hashlib, http.server, io, json, os, sys, time, urllib.parse
from datetime import datetime, timezone, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
COL = os.path.abspath(os.path.join(HERE, "..", "..", "..", "collector"))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8797
PHASE_SEC = float(os.environ.get("PHASE_SEC", "15"))
STATE = {"fixed": -1, "t0": time.time()}

FILES = {
    "/": "office.html", "/office.html": "office.html",
    "/office3d.js": "office3d.js", "/office3d-models.js": "office3d-models.js",
    "/vendor/three/three.module.min.js": "vendor/three/three.module.min.js",
    "/vendor/three/three.core.min.js": "vendor/three/three.core.min.js",
}
ROOMS = [("기획", "Planning"), ("개발", "Dev"), ("품질", "Quality"), ("디자인", "Design"),
         ("기록", "Docs"), ("분석", "Analysis"), ("운영", "Ops"), ("미배정", "Unassigned")]
SLOTS = {"planner": (1, 1), "PM": (2, 2), "dev": (3, 3), "devops": (4, 4), "loganalyst": (5, 5), "QA": (6, 6),
         "QA2": (7, 7), "design": (8, 8), "tw": (9, 9), "design2": (10, 1), "dev2": (1, 2)}
HOME = {"planner": "기획", "PM": "기획", "dev": "개발", "dev2": "개발", "devops": "개발", "QA": "품질", "QA2": "품질",
        "design": "디자인", "design2": "디자인", "tw": "기록", "loganalyst": "분석"}
ACTS = {"planner": ("plan", "read"), "PM": ("schedule", "type"), "dev": ("code", "type"), "dev2": ("test", "type"),
        "devops": ("deploy", "run"), "QA": ("runtest", "run"), "QA2": ("review", "read"), "design": ("doc", "type"),
        "design2": ("explore", "read"), "tw": ("doc", "type"), "loganalyst": ("watch", "read")}

# 사람마다 (상태, 방, 막힘). 장면에 없는 사람은 P0 값. 방 None = 라운지
P0 = {n: ("working", HOME[n], False) for n in HOME}
P0.update({"PM": ("waiting", "기획", False), "QA2": ("idle", "품질", False), "design2": ("idle", "디자인", False),
           "devops": ("working", "개발", True)})
# expect — 그 장면이 **실제로 일으켜야 하는 것**(앞 장면 → 이 장면, 검사의 기본 순서 0..10,0 기준). 검사 F13 이 단언한다.
#   walk 걸음이 났다 · visit 방문 n건 이상 · hidden 숨은 사람 수 · crewIn 팀장 옆에서 나온 팀원 수 · crewOut 팀장에게 돌아가 사라진 팀원 수
# 장면이 재겠다는 것을 안 일으키면 그 장면의 초록은 무정보다(4명 방 장면이 평면도 재건축으로 걸음 없이 놓였고,
# 방문은 방문자 쿨다운에 막혀 안 섰는데 위반 0 이었다 — 첫 판 실측)
PHASES = [
    {"name": "모두 자리", "people": {}, "meetings": [], "visits": [], "expect": {}},
    {"name": "회의 하나 + 라운지 + 방 이동", "people": {"loganalyst": ("idle", None, False), "tw": ("working", "기획", False)},
     "meetings": [("PM", "dev", 4)], "visits": [], "expect": {"walk": True}},
    {"name": "회의 셋(하나 접힘) + 라운지 둘", "people": {"loganalyst": ("idle", None, False), "QA2": ("idle", None, False)},
     "meetings": [("PM", "dev", 6), ("QA", "design", 3), ("PM", "tw", 2)], "visits": [], "expect": {"walk": True, "hidden": 1}},
    {"name": "방문 둘(회의 끝)", "people": {}, "meetings": [], "visits": [("planner", "QA"), ("design2", "tw")],
     "expect": {"walk": True, "visit": 2}},
    {"name": "퇴근 둘 + 손님 출근 + 운영 방으로 이동", "people": {"design2": ("offline", "디자인", False), "dev2": ("offline", "개발", False),
     "devops": ("working", "운영", False), "guest-7f3a": ("working", "미배정", False)}, "meetings": [], "visits": [],
     "expect": {"walk": True}},
    {"name": "다시 출근·원위치 + 방문 하나", "people": {}, "meetings": [], "visits": [("QA", "dev")], "expect": {"walk": True, "visit": 1}},
    # 붐비는 방 — 4명 방은 줄당 4개 시절 의자가 뒷벽·책상 줄 사이에 갇혀 순간이동했다(QA B2). 걸어 들어오고, 그 방으로 방문도 들어간다.
    # 방문자는 앞 장면에서 방문 안 한 사람이어야 한다(사람 단위 쿨다운 45초)
    {"name": "4명 방 + 그 방으로 방문", "people": {"dev2": ("working", "기획", False), "design2": ("working", "기획", False)},
     "meetings": [], "visits": [("loganalyst", "dev2")], "expect": {"walk": True, "visit": 1}},
    # ── 팀원(서브에이전트, crew-v1) ── 장면 7~9. **7명 방 장면(10)보다 앞에 둔다** — 그 장면은 평면도를 통째로 다시 짓고
    #    모두를 바로 놓아서(N1), 그 뒤에 오면 새 팀원도 걷지 않고 놓인다 → 「팀장 옆에서 나왔나」를 못 잰다
    # 7: tw 팀 3명 + dev 팀 1명이 생긴다 — 팀장 옆에서 나와 책상 둘레로 걷는다(장면 6 에서 옮긴 두 사람도 제자리로 걷는다)
    {"name": "팀원 생김(tw 3 · dev 1)", "people": {}, "meetings": [], "visits": [],
     "crew": {"tw": ["outline", "facts", "style"], "dev": ["tests"]}, "expect": {"walk": True, "crewIn": 4}},
    # 8: tw 의 1번이 끝나고(팀장에게 돌아가 사라진다) 새 팀원 하나 · 팀장 tw 는 차례(서서 기다림)로 바뀐다 — 팀원과 안 겹쳐야 한다
    #    dev 팀은 10명(6명만 그리고 칩은 10) · QA·QA2 도 팀장이 된다(같은 방 두 팀). c9 는 조용한 팀원(흐림)
    #    loganalyst 는 방 없는 팀장(라운지) — 팀원은 라운지에 선다(QA 비4)
    #    「팀원 기다림」(오너 11-06): tw 는 턴을 끝냈지만(waiting) 팀원이 일한다 → crew_wait(앉음·`?` 없음).
    #    QA2 는 턴을 끝냈고 팀원 zdiff 가 **조용하다**(긴 명령 중) → 그래도 crew_wait(QA 2차 N1 — 조용해도 끝나지 않았으면 팀은 일한다).
    #    반대쪽(팀원 없는 차례 → 서서 `?`)은 PM 이 잰다(P0 waiting)
    #    design 도 턴을 끝내고 팀원 mock 에게 맡긴다(crew_wait) — 장면 9 에서 mock 이 끝나는 순간 design 이 차례로 일어선다
    {"name": "팀원 교대 + 큰 팀(dev 10) + 같은 방 두 팀 + 라운지 팀장 + 팀원 기다림", "people": {"tw": ("waiting", "기록", False),
     "QA2": ("waiting", "품질", False), "loganalyst": ("idle", None, False), "design": ("waiting", "디자인", False)},
     "meetings": [], "visits": [],
     "crew": {"tw": ["facts", "style", "proof"], "dev": ["tests", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"],
              "QA": ["scan"], "QA2": ["zdiff"], "loganalyst": ["probe", "trace"], "design": ["mock"]},
     # 새로 **그려지는** 팀원: tw 1(proof) + dev 5(c2~c6 — 6명 상한) + QA 1 + QA2 1 + loganalyst 2 + design 1 = 11
     # 팀원 기다림 = tw(차례 → crew_wait) + loganalyst(라운지·유휴 → crew_wait) + design + QA2(조용한 팀원) = 4
     "expect": {"walk": True, "crewIn": 11, "crewOut": 1, "crewWait": 4}},
    # 9: 팀장 dev 가 회의에 간다 — 팀원은 dev 책상 둘레에 남는다. tw 팀원 전원 끝 → 팀장에게 돌아간다.
    #    ⚠ tw 는 **그대로 서 있는다**(차례 유지) — 팀장이 가만히 있을 때 사라지는 장면이 하나는 있어야 F17 이 선다.
    #    첫 판은 사라짐마다 팀장 자세가 같이 바뀌어(앉음↔섬) 「팀장이 걷는 중」 예외가 F17 을 전부 껐다
    #    라운지 팀장 loganalyst 도 회의에 간다 — 팀원은 회의실로 따라가지 않고 라운지에 남는다(QA 비4)
    #    tw 는 팀원 하나(proof)가 남아 **팀원 기다림 그대로 앉아 있다** — 팀장이 가만히 있을 때 둘이 사라진다(F17 이 엄격하게 서는 자리)
    #    🔴 design 의 **마지막 팀원 mock 이 끝난다** → design 은 crew_wait 에서 차례로 바뀌어 **같은 틱에 일어선다**.
    #    실제로 가장 흔한 꼴이다(팀원이 다 끝나면 팀장 차례). 팀원은 팀장의 옛 자리(의자)가 아니라 가는 곳으로 걸어야 한다(F17)
    {"name": "팀장 회의 중 · tw 팀 둘 마침 · 라운지 팀장 회의 · design 마지막 팀원 마침", "people": {"tw": ("waiting", "기록", False),
     "loganalyst": ("idle", None, False), "design": ("waiting", "디자인", False)},
     "meetings": [("PM", "dev", 4), ("loganalyst", "QA2", 2)], "visits": [],
     "crew": {"tw": ["proof"], "dev": ["tests", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"], "QA": ["scan"], "QA2": ["zdiff"],
              "loganalyst": ["probe", "trace"]},
     # 팀원 기다림 = tw(proof) + loganalyst + QA2(zdiff) = 3 · design 은 마지막 팀원이 끝나 차례로 일어선다
     "expect": {"walk": True, "crewOut": 3, "crewWait": 3}},
    # 10: 7명 방 — 책상 줄이 셋이 돼 그 행이 깊어진다(평면도 전체를 다시 짓고 모두를 바로 놓는다 — 걸음 기대 없음).
    #     **그 방에 팀 셋(팀원 18)** + 서 있는 사람 — 첫 판은 설 곳을 못 찾은 팀원을 막힌 칸·남의 몸 위에 세웠다(QA 비5)
    {"name": "7명 방(행이 깊어짐) + 팀 셋", "people": {"guest-a1": ("working", "개발", False), "guest-b2": ("idle", "개발", False),
     "guest-c3": ("waiting", "개발", False), "guest-d4": ("working", "개발", False)}, "meetings": [], "visits": [],
     "crew": {"dev": ["d1", "d2", "d3", "d4", "d5", "d6"], "dev2": ["e1", "e2", "e3", "e4", "e5", "e6"],
              "devops": ["f1", "f2", "f3", "f4", "f5", "f6"]}, "expect": {}},
]
CREW_ACTS = [("code", "type"), ("read", "read"), ("runtest", "run"), ("doc", "type")]
CREW_KINDS = ["general-purpose", "Explore", "general-purpose", "fork"]


def iso(dt):
    return dt.isoformat().replace("+00:00", "Z")


def hash_i(s):
    # 파이썬 hash() 는 프로세스마다 바뀐다(PYTHONHASHSEED) — 장면이 실행마다 달라지면 검사가 재현이 안 된다
    return int(hashlib.sha1(s.encode()).hexdigest()[:8], 16)


def build(k):
    ph = PHASES[k]
    people = dict(P0)
    people.update(ph["people"])
    now = datetime.now(timezone.utc)
    names = {r: {"form": "object", "name_lang": "ko", "names": {"ko": r, "en": en}} for r, en in ROOMS[:-1]}
    st = {
        "generated_at": iso(now), "zone_names": {"lounge": "라운지", "meeting": "회의실", "unassigned": "미배정", "offboard": "퇴근 보드"},
        "rooms": [r for r, _ in ROOMS], "projects": [], "rooms_unmatched": [], "paths_seen": 0,
        "rooms_history": {"state": "ok", "since": None, "error": ""},
        "room_last_sec": {"기획": 5, "개발": 30, "품질": 12, "디자인": 40, "기록": 7, "분석": 60, "미배정": 84000},
        "sources": [{"label": "WSL 홈", "state": "ok", "files": 40, "active": 11, "configured": True, "index": 1, "kind": "home", "dup": 1}],
        "sources_unread": [], "room_names": names,
        "config": {"rooms": {"state": "ok", "count": len(ROOMS)}, "room_names": names, "name_warnings": [],
                   "teams": {"state": "ok", "count": len(ROOMS) - 1}, "team": {"state": "ok", "pins": 0}, "warnings": []},
        "runners": [
            {"verdict": "ended", "n": 1, "job": "nightly-build", "owner": "QA", "room": "품질", "at": iso(now - timedelta(seconds=500)), "age_sec": 500},
            {"verdict": "failed", "n": 1, "job": "scenario-sync", "owner": "QA", "room": "품질", "at": iso(now - timedelta(hours=18)), "age_sec": 64800},
        ],
    }
    mem = []
    for n, (status, room, blocked) in people.items():
        guest = n.startswith("guest")
        pal, prop = SLOTS.get(n, (0, 0))
        act, motion = ACTS.get(n, ("other", "type"))
        mem.append({"name": n, "guest": guest, "status": status, "wait": "", "room": room if status != "offline" else None,
                    "project": None, "act": act, "act_target": "", "target_scope": "out" if n == "tw" else "in",
                    "act_n": 2, "motion": motion, "verb": "edit", "target": "collector/office3d.js" if n == "dev" else "",
                    "blocked": blocked, "last_seen": iso(now), "age_sec": 4 if status == "working" else 400,
                    "palette_slot": pal, "prop_slot": prop, **({"monogram": n[-2:].upper()} if guest else {})})
    # 팀원 — 수집기 계약(crew-v1) 모양 그대로. 키는 (팀장, 이름)에서 나와 장면을 넘어 같다(같은 팀원은 같은 키)
    crew_of = ph.get("crew", {})
    for m in mem:
        names = crew_of.get(m["name"], [])
        crew = []
        for i, cn in enumerate(names):
            act, motion = CREW_ACTS[hash_i(cn) % len(CREW_ACTS)]
            kind = CREW_KINDS[hash_i(cn) % len(CREW_KINDS)]
            # 조용한 팀원 — c9 와 z 로 시작하는 이름(「팀원 기다림」 규칙의 반대쪽을 재는 재료)
            quiet = cn == "c9" or cn.startswith("z")
            crew.append({"key": hashlib.sha1((m["name"] + "/" + cn).encode()).hexdigest()[:6], "kind": kind, "fork": kind == "fork",
                         "desc": "Synthetic task " + cn, "bg": True, "status": "idle" if quiet else "working",
                         "act": act, "motion": motion, "verb": "edit", "target": "", "act_target": "", "target_scope": "none",
                         "started_at": iso(now - timedelta(seconds=60 * (i + 1))), "last_seen": iso(now), "age_sec": 400 if quiet else 3})
        # 수집기와 같은 규칙(crew-v1 「팀원 기다림」): 팀장이 차례·유휴·퇴근이어도 **도는 팀원이 있으면**(조용한 팀원 포함) crew_wait.
        # 퇴근이던 팀장은 방을 되찾는다. 도는 팀원 없는 퇴근 팀장은 팀원도 없다.
        # (첫 판은 「일하는 팀원」만 셌다 — 조용한 팀원 때문에 팀장이 차례로 튀었다, QA 2차 N1)
        if crew and m["status"] in ("waiting", "idle", "offline"):
            if m["status"] == "offline":
                m["room"] = people[m["name"]][1]
            m["status"] = "crew_wait"
        if m["status"] == "offline":
            crew = []
        m["crew"] = crew[:12]
        m["crew_more"] = max(0, len(crew) - 12)
    st["members"] = mem
    st["meetings"] = [{"a": a, "b": b, "n": c} for a, b, c in ph["meetings"]]
    st["visits"] = [{"from": a, "to": b} for a, b in ph["visits"]]
    cnt = {"working": 0, "waiting": 0, "idle": 0, "offline": 0, "crew_wait": 0}
    for m in mem:
        cnt[m["status"]] = cnt.get(m["status"], 0) + 1
    cnt["crew"] = sum(len(m["crew"]) + m["crew_more"] for m in mem)
    st["counts"] = cnt
    st["_phase"] = {"n": k, "name": ph["name"], "expect": ph.get("expect", {})}   # 검사가 「어느 장면을 쟀나·무엇이 나야 하나」를 같이 적는다
    return st


def phase_now():
    if STATE["fixed"] >= 0:
        return STATE["fixed"] % len(PHASES)
    return int((time.time() - STATE["t0"]) // PHASE_SEC) % len(PHASES)


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body=b"", ctype="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/__phase":
            q = urllib.parse.parse_qs(u.query)
            if "n" in q:
                STATE["fixed"] = int(q["n"][0])
                if STATE["fixed"] < 0:
                    STATE["t0"] = time.time()
            k = phase_now()
            return self.send(200, json.dumps({"n": k, "name": PHASES[k]["name"], "fixed": STATE["fixed"], "phases": len(PHASES)},
                                             ensure_ascii=False).encode(), "application/json")
        if u.path == "/out/state.json":
            return self.send(200, json.dumps(build(phase_now()), ensure_ascii=False).encode(), "application/json; charset=utf-8")
        if u.path == "/out/events.jsonl":
            return self.send(200, b"", "application/json; charset=utf-8")
        f = FILES.get(u.path)
        if not f:
            return self.send(404)
        stub = os.environ.get("STUB_MODELS")
        src = stub if (f == "office3d-models.js" and stub) else os.path.join(COL, f)
        try:
            body = io.open(src, "rb").read()
        except OSError:
            return self.send(404)
        ctype = "text/html; charset=utf-8" if f.endswith(".html") else "text/javascript; charset=utf-8"
        return self.send(200, body, ctype)


if __name__ == "__main__":
    print("fixture http://localhost:%d/office.html  (장면 %d개, %g초 순환)" % (PORT, len(PHASES), PHASE_SEC), flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
