#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Openfloor 관측 훅 — 세션 이벤트를 파일로 남긴다.

⚠ **이 파일은 아직 어디에도 등록돼 있지 않다.** 훅 등록은 각 세션의 settings.json 을
바꾸는 일이고, 그 승인은 사용자 몫이다(현황 문서 §3 사용자 판단 #1). 여기 있는 것은
승인이 났을 때 바로 쓸 수 있는 **수신 측 준비물**이다. 설치 절차는 docs/hooks.md.

## 무엇에 쓰나

지금 상태 판정은 트랜스크립트의 마지막 활동 시각으로 하는 근사라
working / idle / offline 셋뿐이다. **「사용자 입력을 기다리며 멈춘 세션」을 못 가른다** —
멈춰 있는 것과 조용한 것이 같은 얼굴이다. 훅은 그 순간을 정확히 알려 준다:

    UserPromptSubmit  사용자가 입력을 넣었다      → 대기 끝
    Stop              턴이 끝났다                → 대기 시작(입력 기다림)
    Notification      권한 요청·유휴 알림 등      → 대기 시작(사유 있음)
    SessionStart/End  세션 시작·종료

리서치(01-agent-dashboards.md)에서 「대기의 **사유**를 구분해 보여주는 UI 는 없다」가
업계 공백으로 확인됐다. 훅 이벤트 종류가 그 사유의 1차 근거다.

## 원칙

**어떤 경우에도 세션을 막지 않는다.** 모든 실패를 삼키고 exit 0 한다 —
관측이 관측 대상을 방해하면 안 된다.

세션별 파일로 나누는 이유: /mnt/c(drvfs)의 동시 append 원자성이 약해
한 파일에 여러 세션이 쓰면 줄이 섞인다.
"""
import datetime
import json
import os
import sys

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "hooks")

try:
    try:
        e = json.load(sys.stdin)
    except Exception:
        e = {}
    e["ts"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    sid = str(e.get("session_id", "unknown"))[:36].replace("/", "_").replace("\\", "_") or "unknown"
    os.makedirs(DIR, exist_ok=True)
    path = os.path.join(DIR, sid + ".jsonl")
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(e, ensure_ascii=False) + "\n")
    # 파일이 무한정 자라지 않게 — 상태 판정은 마지막 몇 줄만 본다
    try:
        if os.path.getsize(path) > 200_000:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()[-200:]
            with open(path, "w", encoding="utf-8") as f:
                f.writelines(lines)
    except Exception:
        pass
except Exception:
    pass
sys.exit(0)
