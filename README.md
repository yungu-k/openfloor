# Openfloor

**A local dashboard that shows your Claude Code sessions as teammates in an office.**
It reads `~/.claude/projects/*/*.jsonl` (read-only), works out who is working, waiting or idle,
and draws them on a 3D office floor. The UI switches between English and Korean.

![Openfloor — two sessions (dev, QA) working, shown on the office floor](docs/screenshot.png)

### Quick start (English)

Requires Python 3 (standard library only). Linux, macOS or WSL.

```bash
git clone https://github.com/yungu-k/openfloor && cd openfloor
cp config/privacy.example.json config/privacy.json   # required — see below
cp config/rooms.example.json   config/rooms.local.json
cp config/teams.example.json   config/teams.local.json
python3 collector/collector.py --serve               # open http://localhost:8788/office.html
```

1. **`config/privacy.json`** — replace the `<…>` placeholders with your home path and words to mask
   (your name, company, customers). Paths containing them show as `▮`. The collector **refuses to start**
   while placeholders remain.
2. **Name your sessions** — start each one with `claude -n <role>` (e.g. `claude -n dev`).
   Unnamed sessions appear as `guest-xxxx`.
3. **Teams and rooms are optional and start empty on purpose.** Without them everyone sits in
   "Unassigned". Fill `teams` in `teams.local.json` to group sessions into departments, and `rooms` in
   `rooms.local.json` to tag work by project — each file has a `_…_shape` example to copy.

Optional team features (PM daily report line, owner-confirmation board) stay hidden until you set
`OPENFLOOR_PM_REPORT_FILE` / `OPENFLOOR_OWNER_FILE`. The rest of this README and the docs are in Korean.

---

> 서비스명 Openfloor (2026-09-09 확정). 저장소·경로는 서술형 `ai-team-office` 를 유지한다.

AI 팀원(Claude Code 세션)들이 지금 어디서 무엇을 하는지 한 화면에서 보는 대시보드.
작업(프로젝트)은 **방(Room)**, 팀원은 **캐릭터**로 표현한다 — 캐릭터가 방을 오가며
일하는 사무실 평면도가 곧 팀 상태판이다.

- 시작: 2026-09-09 · 만든 과정은 블로그 글에 정리 예정
- 배포: **화면은 로컬 전용** (`127.0.0.1` 바인딩). 외부 호스팅 금지.

## 무엇이 공개 대상이고 무엇이 아닌가

**코드와 규격은 공개 대상이다.** 이 저장소에는 제품 코드도 고객사 로직도 업무 기술 내용도
없다 — 수집기·화면·설계 문서뿐이다.

**공개되지 않는 것은 이 도구가 만들어 내는 산출물이다.** 세션 활동에는 실제 작업 경로와
프로젝트명이 담기므로 아래는 저장소에 들어가지 않는다 (전부 `.gitignore`):

| 대상 | 왜 |
| :--- | :--- |
| `config/rooms.local.json`·`teams.local.json` | 방·부서 이름에 실제 저장소·조직명이 들어간다 |
| `config/privacy.json` | 마스크 단어 목록 자체가 민감하다 |
| `collector/out/**` | 수집 결과(`state.json`)와 훅 기록 |
| `config/pending-owner.local.json` | 「왜 막혔나」를 문장으로 적는 곳이라 실명·사내 도메인·토큰 언급이 들어간다. **마스킹으로도 필드 분리로도 안전해지지 않아** 값을 저장소에 안 둔다 |
| 라이브 화면 캡처 | 픽셀에 방 이름·경로가 찍힌다 |

각각 `*.example.json` 이 자리표시자 형태로 커밋돼 있으니 복사해서 채운다.

### ⚠ 「저장소에 안 들어간다」와 「나가지 않는다」는 다르다

위 표는 **git** 이야기다. 화면은 로컬 HTTP 로도 파일을 낸다. 실제로 한 번 어긋났다 —
`config/pending-owner.local.json` 을 정본 자리로 **옮기면서** 서빙 목록이 안 따라가,
**gitignore 된 파일이 `127.0.0.1` 에서 200 이었다**(2026-09-10). 그전에는 디렉터리를
통째로 서빙해 라이브 캡처·수집기 소스까지 열려 있었다.

> **git 이 막은 것을 HTTP 가 뚫는다** — 이 어긋남은 저절로 안 보인다. 양쪽이 다른
> 목록을 보기 때문이다.

그래서 서빙은 **화이트리스트**다(`SERVE_ALLOW`). 목록에 없는 경로는 404 고, 디렉터리
목록도 안 연다. 그리고 `collector/verify-serve-v1.py` 가 **그 목록을 훑어** 각 항목이
커밋된 파일인지, 수집기 산출물인지, **사람이 저장소에서 일부러 뺀 원본인지**를 가른다.
마지막 것이 새로 생기면 검사가 실패한다.

**지금 열려 있는 것을 보려면** — 통과/실패보다 이 목록이 먼저 나온다:

```bash
python3 collector/verify-serve-v1.py
```

## 무엇을 읽는가

`~/.claude/projects/*/*.jsonl` — 각 세션의 트랜스크립트를 **읽기만** 한다. 세션에 침습하지
않고, 아무것도 쓰지 않는다. 읽은 내용은 마스킹을 거쳐 `state.json` 으로 나간다:
홈 경로는 `~` 로 접히고, `privacy.json` 의 마스크 단어가 든 경로 세그먼트는 통째로 `▮` 가 된다.

**마스킹은 표시 계층이 아니라 수집기 출력에서 한다** — `state.json` 자체가 첨부·캡처될 수
있기 때문이다. `privacy.json` 이 없거나 자리표시자(`<…>`)만 남아 있으면 **기동하지 않는다.**

## 설치·실행

의존성 없음 (Python 3 표준 라이브러리만).

```bash
cp config/rooms.example.json  config/rooms.local.json
cp config/teams.example.json  config/teams.local.json
cp config/privacy.example.json config/privacy.json
# privacy.json 의 <실명>·<계정명> 자리표시자를 실제 값으로 채운다 (안 채우면 기동 거부)
python3 collector/collector.py --serve      # http://localhost:8788/office.html
```

**방·부서는 일부러 비어 있다.** 복사만 하면 전원이 「미배정」 방에 앉는다 — 그것도 참인 상태다.
부서로 나누려면 `teams.local.json` 의 `teams` 를, 프로젝트로 태그하려면 `rooms.local.json` 의 `rooms` 를
채운다. 각 파일의 `_teams_shape`·`_rooms_shape` 가 모양 예시다. `members` 이름은 세션 이름과 정확히 같아야 한다.

**팀 전용 기능은 켤 때만 보인다.** PM 일일 리포트 줄은 `OPENFLOOR_PM_REPORT_FILE`, 오너 확인 보드는
`OPENFLOOR_OWNER_FILE`(또는 `config/pending-owner.local.json`)을 줄 때만 화면에 나온다. 경로를 줬는데
파일이 없으면 그때는 경보다.

**팀원 세션은 `claude -n <역할>` 로 띄운다.** 수집기는 트랜스크립트 머리의 그 이름(`agentName`, 없으면 창 제목 `customTitle`)을
읽어 뜨는 즉시 이름을 붙인다 — 메시지를 주고받기 전에도, `/clear`·재기동 뒤에도. `-n` 없이 띄우면 창 제목이 이름이 된다.

운영 PC 에서는 `tools/run-collector.sh` 로 띄운다. 수집기가 새 이름마다 **추적 파일**
`config/team.json` 에 슬롯을 쓰기 때문에 저장소에서 그냥 띄우면 작업트리가 더러워진다 —
이 스크립트는 코드는 저장소 것을 링크하고 **설정·산출물만 런타임 폴더의 사본**으로 가른 뒤,
끝날 때 저장소 파일의 md5 를 다시 재서 안 바뀌었는지 말한다. PM 일일 리포트 정본 경로
(`OPENFLOOR_PM_REPORT_FILE` — 기본값이 없다)도 같이 넘긴다. `--check` 로 그 가름이 서는지 잰다.

## 문서 지도

설계·규격·기록은 `docs/` 에 있다. **여기가 입구다** — 어느 문서도 안 가리키는 문서는
있어도 못 찾는다.

**규격 (무엇을 그리고 무엇을 안 그리나)**

| 문서 | 무엇 |
| :--- | :--- |
| [platform-config-spec-v1](docs/platform-config-spec-v1.md) | 플랫폼화 — 어디까지가 설정인가 |
| [i18n-design-v1](docs/i18n-design-v1.md) | 다국어 — 결정한 것은 키, 관찰한 것은 데이터 |
| [door-spec-v1](docs/door-spec-v1.md) | 문 — 개수·위치·용도·동선 |
| [owner-pending-spec-v1](docs/owner-pending-spec-v1.md) | 오너 확인 대기 표시 |

**수집기 규칙 (collector.py)**

| 문서 | 무엇 |
| :--- | :--- |
| [config-loading-v1](docs/config-loading-v1.md) | 설정 로딩 — 없음 / 비어 있음 / 못 읽음 |
| [roster-rules-v1](docs/roster-rules-v1.md) | 명단·방 판정·이벤트 보존·반출 범위 |

**시각 규격 (design 소유)**

> 덮는 대상은 문서마다 다르다 — 각 문서의 `covers` 가 정본이다. 화면만 덮는 것도 있고
> 수집기·설정·검수기를 덮는 것도 있다. **묶음 이름으로 대상을 짐작하지 마라.**

| 문서 | 무엇 |
| :--- | :--- |
| [visual-grammar-v1](docs/design/visual-grammar-v1.md) | 시각 문법 (콘셉트) |
| [room-structure-v2](docs/design/room-structure-v2.md) | 방 구조 — 부서 홈 + 프로젝트 태그 |
| [character-rig-v1](docs/design/character-rig-v1.md) | 캐릭터 리그 — SVG 파라미터 |
| [panel-spec-v1](docs/design/panel-spec-v1.md) | 목록 평면 — 관제판·오너 확인 보드 |
| [renewal-v1](docs/design/renewal-v1.md) | **v4 리뉴얼(2026-10-13)** — 2비트 모노·격자 스프라이트·빈 방은 문패·관제판 두 모드(팀 / 한 사람의 오늘). 위 두 문서의 배치·색 규정은 이 판 이전 것 |
| [timeline-density-v1](docs/design/timeline-density-v1.md) | 타임라인 밀도 — 빈 시간도 사실이다 |
| [review-motion-v1](docs/design/review-motion-v1.md) | 이동 시각 검수 — 칠해진 결과를 잰다 |
| [HANDOVER](docs/design/HANDOVER.md) | 디자이너 세션 인수인계 |

**기록·조사**

| 문서 | 무엇 |
| :--- | :--- |
| [door-anchor-investigation](docs/door-anchor-investigation.md) | 문간 앵커 조사 (종결) |
| [research/01-agent-dashboards](docs/research/01-agent-dashboards.md) | 에이전트 대시보드 전수 조사 |
| [research/02-spatial-metaphor](docs/research/02-spatial-metaphor.md) | 공간 은유 기존 시도 조사 |

## 라이선스

[MIT](LICENSE). 개인 저작물이다.
