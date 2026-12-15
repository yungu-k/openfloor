# -*- coding: utf-8 -*-
"""어휘 대조 검사 — **수집기가 내는 키를 화면이 전부 번역할 수 있는가.**

**검사 규칙(팀 표준): 초록을 내기 전에 이 검사가 빨강을 낼 수 있음을 먼저 보인다.**
그래서 이 파일은 맨 먼저 **self-test** 를 돌린다 — 없는 키를 섞어 넣어 검사가 실제로
빨강을 내는지 확인하고, 그게 안 되면 본 검사를 **아예 실행하지 않는다.**
스크립트만 있고 self-test 가 없으면 다음 사람이 「28개 통과」를 「아무것도 안 봤다」와
구별하지 못한다.

    python3 verify-lexicon-v1.py [수집기경로] [화면경로]

## 왜 따로 있나 — `verify-i18n-v1.py` 와 무엇이 다른가

그쪽은 **수집기 안**을 본다(계층 B·D): verb·wait 가 키인가, 한글 라벨을 방출하지 않는가,
판정이 한글 리터럴에서 풀렸는가. 이쪽은 **수집기와 화면 사이**를 본다.

둘 다 통과하면서 화면이 깨지는 경로가 있다 — **새 어휘를 수집기에 추가**하는 경우다.
키로 나가므로 i18n 검사는 초록이고, 화면 `LEX` 에 그 키가 없으면 **빈칸이나 원문 키**가
그려진다. 아무도 안 본다. 이 검사가 그 자리를 메운다.

## 무엇을 재나

1. 수집기가 낼 수 있는 어휘 키(`act`·`verb`·`wait`·`status`)를 **정의에서** 뽑는다
2. 화면 `LEX` 의 각 언어 사전에서 `<축>.<키>` 를 뽑는다
3. **수집기에 있는데 화면에 없는 키**가 있으면 빨강 (사람이 빈칸을 본다)
4. 화면에만 있고 수집기가 안 내는 키는 **경고**로만 — 죽은 번역이라 해롭진 않다

측정 대상 수를 함께 찍는다. **0을 돌려주는 검사는 실패로 뒤집는다** — 0은 통과가 아니라
무정보다. 어휘를 하나도 못 뽑았으면 그건 「어휘가 없다」가 아니라 「내 파서가 틀렸다」다.
"""
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

# 대조 축 — **닫힌 집합만** 엄격 대조한다.
#   act    : ACT_MOTION 의 키 (정본)
#   wait   : WAIT_REASON 의 값
#   status : 코드 리터럴 4개
#   warn   : config.warnings[].code — `limit_warnings()` + 실행기 경고(runner-spec v1)
#   runner : state.runners[].verdict — `runner_rows()` 의 판정 키 6개(runner-spec §4-2)
#   verb   : VERBS 의 **값 4개만**. 모르는 도구는 도구명이 그대로 키가 되고
#            (`one_line` 의 `VERBS.get(name) or 도구명`) 설계 §3-c 가 「사전에 없는
#            키는 키 자체를 노출」이라 **그 상태가 정상**이다. 열린 집합을 엄격
#            대조하면 새 도구 하나마다 빨강이 난다 — 거짓 빨강은 신호를 죽인다.
#   motion : **대조하지 않는다.** 연기 채널이라 화면에 글자로 안 나온다.
#
# ⚠ **방 이름·구역 이름은 축이 아니다. 추가하지 마라.**
#   둘 다 **사용자 데이터**라 대조할 정본이 없다 — 사용자가 방을 하나 만들 때마다
#   「사전에 없는 키」가 되어 빨강이 난다. 거짓 빨강은 신호를 죽인다.
#   설계가 이미 그렇게 못 박았다(`docs/i18n-design-v1.md` §12-10):
#     「방 이름은 어휘 검사 대상이 아니다. 열린 집합이라 대조할 정본이 없다.
#      명세에 「방 이름도 사전 대조」 같은 문장을 넣지 않는다 — 넣으면 헛빨강을 낸다.」
#   구역(`zone_names`)도 같다 — **수집기가 키가 아니라 이름을 직접 낸다.** 화면이
#   번역할 대상이 아니므로 사전에 없는 게 정상이다.
#   그 둘을 지키는 것은 **형태 검사**다(§12-3·§12-11): 객체인데 선언된 언어 칸이
#   비면 경고, 모르는 형태면 기동 거부. 그건 수집기 안에서 판정하며 이 검사의 몫이 아니다.
#   실증(2026-09-09): 방 이름을 다국어 객체로 바꾼 설정으로 돌려도 이 검사는 영향이
#   없다 — 여기는 `collector.py` 와 `office.html` 만 읽고 설정 파일을 아예 안 본다.
AXES = ("act", "verb", "wait", "status", "warn", "runner")


# ── 추출 ────────────────────────────────────────────────────────
def collector_lexicon(src):
    """수집기 소스에서 **낼 수 있는** 어휘 키를 축별로 뽑는다.

    실행이 아니라 정의를 읽는다 — 지금 아무도 안 하는 행위도 언젠가 나오기 때문이다.
    「지금 방출된 값」만 대조하면 드물게 나오는 어휘가 영원히 안 잡힌다.

    출처는 dev2 가 준 정본이다(2026-09-09). 짐작으로 긁으면 거짓 빨강이 난다.
    """
    out = {a: set() for a in AXES}

    # act — ACT_MOTION 의 **키**가 정본
    m = re.search(r"ACT_MOTION\s*=\s*\{(.*?)\n\}", src, re.S)
    if m:
        out["act"] |= set(re.findall(r'["\']([\w-]+)["\']\s*:', m.group(1)))

    # wait — WAIT_REASON 의 **값**
    m = re.search(r"WAIT_REASON\s*=\s*\{(.*?)\n\}", src, re.S)
    if m:
        out["wait"] |= set(re.findall(r':\s*["\']([\w-]+)["\']', m.group(1)))

    # verb — VERBS 의 **값**만 (열린 집합의 닫힌 부분)
    m = re.search(r"VERBS\s*=\s*\{(.*?)\n\}", src, re.S)
    if m:
        out["verb"] |= set(re.findall(r':\s*["\']([\w-]+)["\']', m.group(1)))

    # status — 코드 리터럴. 고정 목록에 더해 `build_state` 본문의 `status = "…"` 대입을 긁는다.
    # ⚠ 고정 목록만 두면 새 상태(crew_wait, 2026-11-06)의 번역이 빠져도 초록이었다 — 수집기가 내는 값이 목록 밖으로 늘면
    #    이 검사는 그걸 모른다(QA 실측: office.html 에서 status.crew_wait 두 줄을 지워도 초록)
    out["status"] |= {"working", "idle", "waiting", "offline"}
    m = re.search(r"def build_state\(.*?(?=\ndef )", src, re.S)
    if m:
        out["status"] |= set(re.findall(r'\bstatus\s*=\s*["\'](\w+)["\']', m.group(0)))

    # warn — `limit_warnings()` 가 만드는 `{"code": "..."}` 가 정본이다.
    # ⚠ 소스 전체에서 `"code": "..."` 를 긁으면 **ACT_MOTION 의 `"code": "type"`** 이
    # 함께 걸려 `warn.type` 이라는 없는 키가 생긴다(실측 2026-09-09 — 내 첫 판이 그랬다).
    # 반대로 범위를 너무 좁히면 하나도 못 뽑고 **0을 「경고가 없다」로 오독**한다
    # (두 번째 판이 그랬다). 그래서 **그 함수 본문만** 잘라 그 안에서 찾는다.
    m = re.search(r"def limit_warnings\(.*?(?=\ndef )", src, re.S)
    if m:
        out["warn"] |= set(re.findall(r'["\']code["\']\s*:\s*["\']([\w-]+)["\']', m.group(0)))

    # warn (실행기) — 실행기 경고는 `limit_warnings` **밖**에서 붙는다(build_state 가 합친다).
    # 같은 이유로 함수 본문만 자른다: read_runner_status 는 코드를 **반환값**으로 내고
    # (`return None, None, "runner_status_unreadable"`), runner_rows 는 `{"code": ...}` 로,
    # build_state 는 `entrypoint_unknown` 을 `{"code": ...}` 로 붙인다.
    for fn in ("read_runner_status", "runner_rows", "build_state"):
        m = re.search(r"def %s\(.*?(?=\ndef )" % fn, src, re.S)
        if not m:
            continue
        body = m.group(0)
        out["warn"] |= set(re.findall(r'["\']code["\']\s*:\s*["\']([\w-]+)["\']', body))
        out["warn"] |= set(re.findall(r'return\s+None,\s*None,\s*["\']([\w-]+)["\']', body))

    # runner — runner_rows 안의 판정 대입 `v = "..."` 이 정본이다(가동은 `"verdict": "running"` 로도 나온다)
    m = re.search(r"def runner_rows\(.*?(?=\ndef )", src, re.S)
    if m:
        out["runner"] |= set(re.findall(r'\bv\s*=\s*["\']([\w-]+)["\']', m.group(0)))
        out["runner"] |= set(re.findall(r'["\']verdict["\']\s*:\s*["\']([\w-]+)["\']', m.group(0)))

    return {a: {k for k in v if k} for a, v in out.items()}


def screen_lexicon(html):
    """화면 `LEX` 사전에서 `<축>.<키>` 를 뽑는다. 언어별 사전이 여럿이면 **합집합**이 아니라
    **각 언어를 따로** 돌려준다 — 한 언어에만 있는 번역은 다른 언어에서 빈칸이다."""
    m = re.search(r"const\s+LEX\s*=\s*\{(.*?)\n\s*\};", html, re.S)
    if not m:
        return {}
    body = m.group(1)
    langs = {}
    for lm in re.finditer(r"(\w+)\s*:\s*\{(.*?)\n\s*\}", body, re.S):
        lang, inner = lm.group(1), lm.group(2)
        keys = set(re.findall(r'["\']([\w.]+)["\']\s*:', inner))
        if keys:
            langs[lang] = keys
    return langs


# ── 검사 ────────────────────────────────────────────────────────
def compare(coll, langs):
    """반환: (미번역 목록, 죽은 번역 목록, 측정한 키 총수)"""
    missing, dead, measured = [], [], 0
    for axis, keys in coll.items():
        measured += len(keys)
        for lang, known in langs.items():
            for k in sorted(keys):
                if "%s.%s" % (axis, k) not in known:
                    missing.append((lang, axis, k))
        # 죽은 번역: 화면에만 있는 축 키
        for lang, known in langs.items():
            for full in sorted(known):
                if full.startswith(axis + ".") and full.split(".", 1)[1] not in keys:
                    dead.append((lang, full))
    return missing, dead, measured


def self_test(coll, langs):
    """**이 검사가 빨강을 낼 수 있는가.** 없는 키를 섞어 잡히는지 본다.

    통과하지 못하면 본 검사를 돌리지 않는다 — 눈이 없는 검사의 초록은 무정보이고,
    무정보를 성과로 읽는 것이 오늘 이 팀이 가장 자주 밟은 함정이다.
    """
    if not coll or not langs:
        return False, "어휘나 사전을 하나도 못 뽑았다 — 파서가 틀렸다"
    probe = {a: set(v) for a, v in coll.items()}
    probe["act"] = set(probe["act"]) | {"zzz_selftest_absent_key"}
    missing, _, _ = compare(probe, langs)
    hit = [m for m in missing if m[2] == "zzz_selftest_absent_key"]
    if not hit:
        return False, "없는 키를 섞었는데 안 잡혔다 — 이 검사는 눈이 없다"
    # 반대 방향: 원래 어휘로는 그 가짜가 안 잡혀야 한다(거짓 빨강이 아님을 확인)
    base_missing, _, _ = compare(coll, langs)
    if any(m[2] == "zzz_selftest_absent_key" for m in base_missing):
        return False, "가짜 키가 원래 입력에서도 잡혔다 — 검사가 입력과 무관하게 빨강을 낸다"
    return True, "없는 키 1건을 정확히 잡았고, 원래 입력에서는 안 잡혔다"


def main():
    mod = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "collector.py")
    screen = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "office.html")
    print("대상: %s" % mod)
    print("화면: %s" % screen)

    src = io.open(mod, encoding="utf-8").read()
    html = io.open(screen, encoding="utf-8").read()
    coll = collector_lexicon(src)
    langs = screen_lexicon(html)

    ok, why = self_test(coll, langs)
    print("\n[self-test] %s — %s" % ("통과" if ok else "실패", why))
    if not ok:
        print("\n검사를 돌리지 않는다. 눈이 없는 검사의 초록은 무정보다.")
        return 1

    total = sum(len(v) for v in coll.values())
    print("\n수집기 어휘 %d개 — %s" % (total, " · ".join("%s %d" % (a, len(coll[a])) for a in AXES)))
    print("화면 사전 %d개 언어 — %s" % (len(langs), ", ".join("%s %d키" % (l, len(k)) for l, k in langs.items())))

    missing, dead, measured = compare(coll, langs)

    if measured == 0:
        print("\n[실패] 측정한 키가 0개다 — 어휘가 없는 게 아니라 파서가 틀렸다.")
        return 1

    # **축별로도 0을 실패로 뒤집는다.** 합계만 보면 한 축이 통째로 안 잡혀도
    # 다른 축이 수를 채워 초록이 난다 — 실측 2026-09-09: `warn` 축을 못 뽑는데
    # 합계 32로 통과했다. 0은 「그 축에 어휘가 없다」가 아니라 「내가 못 읽었다」다.
    empty = [a for a in AXES if not coll[a]]
    if empty:
        print("\n[실패] 어휘를 하나도 못 뽑은 축: %s" % ", ".join(empty))
        print("       그 축에 어휘가 없는 것인지 파서가 틀린 것인지 확인하고,")
        print("       정말 없는 축이면 AXES 에서 빼라 — 0을 통과로 세지 않는다.")
        return 1

    print("\n측정한 키 %d개 × 언어 %d = 대조 %d건" % (measured, len(langs), measured * len(langs)))

    if missing:
        print("\n[빨강] 화면이 번역하지 못하는 키 %d건 — 사람은 빈칸이나 원문 키를 본다:" % len(missing))
        for lang, axis, k in missing:
            print("   %s: %s.%s" % (lang, axis, k))
    else:
        print("\n[초록] 수집기가 내는 모든 키를 모든 언어가 번역한다.")

    if dead:
        print("\n[경고] 수집기가 안 내는데 번역만 있는 키 %d건 (해롭진 않다):" % len(dead))
        for lang, full in dead[:12]:
            print("   %s: %s" % (lang, full))

    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
