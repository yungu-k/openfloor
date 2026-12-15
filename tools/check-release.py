#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""공개 전 반출 검사 — 되돌릴 수 없는 것만 본다.

## 무엇을 보나

공개 저장소에 한 번 나가면 되돌릴 수 없는 셋이다. 품질 검사는 여기 없다.

  1. 식별자   추적 파일에 실제 사용자 홈 경로가 들어갔나
  2. 크리덴셜 토큰·PAT·URL 크리덴셜이 들어갔나 (목록이 아니라 **모양**으로 잡는다)
  3. 저자     커밋 author/committer 가 사내 도메인인가 (파일 내용이 아니라 메타데이터)

3번은 텍스트 검사로 안 잡히고 한 줄이면 잡히는 자리다. 캡처 픽셀은 여기서 못 잡는다 —
**사람이 봐야 한다.**

## 0 건을 믿지 않는다

각 검사는 **무엇을 얼마나 읽었는지**를 같이 낸다. 스캔 대상이 0이면 통과가 아니라 BROKEN 이다.
「위반 0건」과 「아무것도 안 읽음」은 결과가 같아서 구분되지 않기 때문이다.

## 검사가 빨강을 낼 수 있는지 증명한다

`--self-test` 는 각 검사에 **일부러 위반을 심어** 잡히는지 본다. 하나라도 안 잡히면
그 검사는 눈이 없는 것이므로 전체를 실패시킨다.

## 실행

    python3 tools/check-release.py             # 검사
    python3 tools/check-release.py --self-test # 검사가 빨강을 낼 수 있는지 먼저 증명
"""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 실제 사용자 홈 경로. 자리표시자·마스킹된 것은 예시라 위반이 아니다.
HOME_RE = re.compile(r"(?:/home/|/mnt/[a-z]/Users/|[A-Za-z]:[\\/]Users[\\/])([^/\\\s'\"<>)\]]+)")
# 위반이 아닌 세그먼트: 마스킹 기호 · 자리표시자 · 문서와 테스트가 쓰는 가짜 이름
BENIGN_SEG = re.compile(r"^(?:\u25AE+|~|\.|\*|%[A-Za-z_]+%|\$[A-Za-z_{]|<)")
FAKE_NAMES = {"testuser", "tester", "hong", "user", "username", "you", "me", "x"}
# 코드 안의 정규식·글로브 리터럴이 경로처럼 보이는 것 — 세그먼트에 메타문자가 있으면 값이 아니다
REGEXY = re.compile(r"[\[\]()*+?^$|\\`]")
# 이 줄은 일부러 쓴 예시다 — 검사가 예외를 적을 자리를 준다
ALLOW_MARK = "check-release:allow"
# 크리덴셜은 목록으로 못 잡는다 — 모양으로 잡는다.
SECRET_RES = [
    ("URL 크리덴셜", re.compile(r"://[^/\s:@]+:[^/\s@]+@")),
    ("토큰 접두",     re.compile(r"\b(?:glpat-|ghp_|gho_|github_pat_|sk-|xox[baprs]-)[A-Za-z0-9_-]{8,}")),
    ("긴 hex",        re.compile(r"\b[0-9a-fA-F]{40,}\b")),
]
# 커밋 저자로 허용되는 도메인. 그 밖은 전부 보고한다.
AUTHOR_OK = re.compile(r"@(?:users\.noreply\.github\.com|noreply\.anthropic\.com)$")

TEXT_EXT = {".py", ".html", ".md", ".json", ".js", ".mjs", ".cjs", ".css", ".txt", ".yml", ".yaml", ".sh"}


def git(*args):
    return subprocess.run(["git", "-C", ROOT, *args], capture_output=True, text=True, encoding="utf-8")


def tracked_text_files():
    out = git("ls-files", "-z").stdout
    names = [n for n in out.split("\0") if n]
    return names, [n for n in names if os.path.splitext(n)[1].lower() in TEXT_EXT]


def scan_files(paths, extra_lines=None):
    """(위반 목록, 읽은 파일 수, 읽은 바이트). extra_lines 는 self-test 용 주입."""
    hits, nfiles, nbytes = [], 0, 0
    for rel in paths:
        full = os.path.join(ROOT, rel)
        try:
            with open(full, encoding="utf-8", errors="replace") as f:
                text = f.read()
        except OSError:
            continue
        nfiles += 1
        nbytes += len(text)
        for i, line in enumerate(text.splitlines(), 1):
            hits.extend(check_line(rel, i, line))
    for rel, i, line in (extra_lines or []):
        nfiles += 1
        nbytes += len(line)
        hits.extend(check_line(rel, i, line))
    return hits, nfiles, nbytes


def check_line(rel, i, line):
    out = []
    if ALLOW_MARK in line:
        return out            # 일부러 쓴 예시. 자리를 만들어 두고 그 자리를 존중한다
    for m in HOME_RE.finditer(line):
        seg = m.group(1)
        if BENIGN_SEG.match(seg) or REGEXY.search(seg):
            continue          # 마스킹·자리표시자·정규식 리터럴은 값이 아니다
        if seg.lower() in FAKE_NAMES:
            continue          # 문서·테스트가 쓰는 가짜 이름
        out.append(("식별자", rel, i, "홈 경로 사용자 세그먼트: " + seg))
    for label, rx in SECRET_RES:
        if rx.search(line):
            out.append(("크리덴셜", rel, i, label))
    return out


def check_authors():
    r = git("log", "--format=%ae%n%ce")
    if r.returncode != 0:
        return [("저자", "-", 0, "git log 실패: " + r.stderr.strip()[:80])], 0
    mails = [m for m in r.stdout.split("\n") if m.strip()]
    bad = sorted({m for m in mails if not AUTHOR_OK.search(m)})
    return [("저자", "-", 0, m) for m in bad], len(mails)


def report(hits, counts, label=""):
    for kind, rel, i, msg in hits:
        print("  [%s] %s:%s — %s" % (kind, rel, i, msg))
    print("  읽음: 파일 %d · %d bytes · 커밋 서명 %d개%s"
          % (counts[0], counts[1], counts[2], label))


def main():
    self_test = "--self-test" in sys.argv

    if self_test:
        print("=== self-test — 심은 위반이 잡히는가 ===")
        planted = [
            ("<주입>", 1, "/home/kimminjae/work/app.py"),   # FAKE_NAMES 에 없는 값이라야 눈을 잰다  # check-release:allow self-test 주입값
            ("<주입>", 2, "http://oauth2:glpat-AAAABBBBCCCC1234@git.example.com/x.git"),  # check-release:allow self-test 주입값
            ("<주입>", 3, "token=ghp_ABCDEFGHIJKLMNOP012345"),  # check-release:allow self-test 주입값
        ]
        hits, _, _ = scan_files([], planted)
        kinds = {k for k, _, _, _ in hits}
        missing = []
        if "식별자" not in kinds:
            missing.append("식별자")
        if "크리덴셜" not in kinds:
            missing.append("크리덴셜")
        for kind, rel, i, msg in hits:
            print("  잡음 [%s] 줄%s — %s" % (kind, i, msg))
        if missing:
            print("  ❌ 안 잡힌 검사: %s — 이 검사는 눈이 없다" % ", ".join(missing))
            return 2
        print("  ✅ 심은 위반 %d건 전부 잡힘 — 검사가 빨강을 만들 수 있다\n" % len(hits))

    all_names, text_names = tracked_text_files()
    hits, nfiles, nbytes = scan_files(text_names)
    author_hits, nmails = check_authors()

    print("=== 반출 검사 ===")
    report(hits + author_hits, (nfiles, nbytes, nmails))

    # 0 건이 「없음」인지 「못 봄」인지 가른다
    broken = []
    if not all_names:
        broken.append("추적 파일 0개 — 저장소를 못 읽었다")
    if nfiles == 0 or nbytes == 0:
        broken.append("스캔한 텍스트 0 — 확장자 필터가 본문을 통째로 삼켰을 수 있다")
    if nmails == 0:
        broken.append("커밋 서명 0개 — git log 를 못 읽었다")
    if broken:
        print("\n❌ BROKEN — 위반 0건이 「깨끗함」을 뜻하지 않는다:")
        for b in broken:
            print("   ·", b)
        return 2

    if hits or author_hits:
        print("\n❌ 위반 %d건. 공개 전에 해소한다." % (len(hits) + len(author_hits)))
        return 1
    print("\n✅ 위반 0건. (캡처 픽셀은 이 검사로 못 잡는다 — 사람이 봐야 한다.)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
