---
status: active
owner: dev
covers: none
updated: 2026-09-09
---
# 에이전트를 캐릭터로, 작업을 방으로 — 기존 시도 조사 보고

조사일: 2026-09-09. 본문 URL은 전부 직접 열람 또는 검색 결과 실출현으로 확인한 것이며, 확인 한계는 해당 위치에 명시.

## 0. 요약

- **"코딩 에이전트 → 픽셀 사무실"은 이미 2026년에 하나의 장르**다. 대표작 Pixel Agents(MIT, 9.2k★)가 우리 기획과 거의 동일한 물건을 검증했고, 설계 관례("위치=프로젝트, 애니메이션=도구 사용, 말풍선=개입 필요")가 장르 전체에서 수렴돼 있다.
- 사람용 가상 오피스(Gather 류)의 몰락 원인 1순위는 "이동이 노동"이라는 점인데, **관찰 전용 대시보드는 시스템이 캐릭터를 움직이므로 이 실패 모드가 원천 제거**된다. 카테고리의 죽음이 우리 기획의 반증이 아니다.
- 6캐릭터·방 5~8개·분 단위 상태 변화 규모면 **게임엔진 없이 DOM/CSS(또는 SVG)로 충분** — 실증 사례들(Pixel Agents=Canvas 2D 자작, agent-virtual-office=SVG)의 공통 결론.

---

## 1. AI 에이전트 마을/사회 시뮬레이션

### Stanford Generative Agents (Smallville)
- https://github.com/joonspk-research/generative_agents · 논문 https://arxiv.org/abs/2304.03442 · **Apache-2.0**
- 백엔드(에이전트 인지 루프)와 프론트(Django + **Phaser**, Tiled 타일맵) 분리. 서버가 에이전트별 `(위치, 현재 행동 문자열, 상호작용 대상)` JSON을 유지하고 프론트가 그림. 기본 모델은 라이브가 아니라 **저장된 궤적의 사후 재생**(`/replay/<시뮬레이션명>/<time-step>`).
- 시사점: 이 단순한 데이터 모델이 상태 대시보드에 그대로 이식 가능한 원형. 코드 자체는 연구용 구식 스택이라 구조 참고용.
- 파생: Claude Agent SDK 포팅판 https://github.com/AlexHarn/claudeville (검색 결과 확인).

### a16z AI Town — 아키텍처에서 재사용 가능한 부분
- https://github.com/a16z-infra/ai-town · **MIT** (LICENSE 원문 확인) · README/ARCHITECTURE.md 직접 열람
- **렌더링**: PixiJS(pixi-react) + React + TS + Vite. **맵**: Tiled JSON을 `convertMap.js`로 자체 포맷 변환 후 로드.
- **이동 보간 — 핵심 재사용 후보**: 엔진은 60tick/s로 시뮬레이션하되 DB엔 1초 단위 step으로 저장. 위치·방향·속도는 `HistoricalObject`가 tick 단위 변화를 버퍼링·직렬화하고, 클라이언트는 "현재값 + 직전 step의 히스토리"를 받아 `useHistoricalValue`/`useHistoricalTime` 훅으로 재생하며 부드럽게 보간. (제약: 히스토리 값은 숫자만.)
- **대화**: 대화가 엔진 1급 엔티티(invited → walkingOver → participating, 2인 제한)이고, 메시지 본문·타이핑 인디케이터는 엔진 밖 별도 테이블에서 저지연 갱신.
- **재사용 판단**: 전부 Convex 함수 구현이라 백엔드 결합이 근본적 — 코드 통째 재사용은 비추천. **가져갈 패턴 3가지**: ① Tiled→자체 포맷 변환 파이프라인, ② "드문 서버 업데이트 + 클라이언트 히스토리 재생 보간", ③ 대화 상태기계와 본문 저장 분리. 단 우리 규모(6명, 분 단위 변화)엔 60tick 엔진 자체가 과잉.

### 유사·대조 사례
- **AI Digest "Agent Village"** https://theaidigest.org/village — 2025-04 시작, 진행 중. 에이전트별 가상 컴퓨터 화면 + 그룹 채팅 + 타임라인의 "화면 대시보드"이며 **맵 위를 걷는 캐릭터는 없음**. (JS 렌더링이라 fetch 로는 로딩 화면까지만, 구성은 블로그 recap 교차 확인.) → 공간 은유 없이도 상태 전달이 되는 대조군.
- **Project Sid (Altera)** https://arxiv.org/abs/2411.00114 — Minecraft 1000+ 에이전트. 시각화는 Minecraft 클라이언트 자체라 대시보드 기술로는 비참고.
- **ChatDev visualizer** https://github.com/OpenBMB/ChatDev (Apache-2.0) — 가상 소프트웨어 회사 은유이지만 실제 UI는 아바타 아이콘이 붙은 채팅 리플레이(Flask). 현행 main엔 `visualizer/` 없음(404), 레거시 `chatdev1.0` 브랜치에 존재. "로그 파일 업로드 → 리플레이" UX는 참고 가치.

## 2. 직접 선례: "코딩 에이전트 → 픽셀 오피스" 장르 (2025~2026)

이번 조사의 최대 발견. 직접 선행작이 다수 존재한다.

| 저장소 | 스택 | 특징 | 상태 |
|---|---|---|---|
| **[pixel-agents-hq/pixel-agents](https://github.com/pixel-agents-hq/pixel-agents)** | React 19 + **Canvas 2D 자작**(게임엔진 없음), VS Code 확장 + CLI, MIT | Claude Code hooks(SessionStart/PreToolUse/PermissionRequest/Stop) 1차 + `~/.claude/projects/` JSONL 폴백. 편집=타이핑, 검색=독서 애니메이션, **말풍선=입력 대기/권한 요청**, **Areas: 워크스페이스 폴더↔오피스 구역 매핑**, 레이아웃 에디터 | 9.2k★, 매우 활발. [Fast Company 보도](https://www.fastcompany.com/91497413/this-charming-pixel-art-game-solves-one-of-ai-codings-most-annoying-ux-problems) |
| **[KbWen/agent-virtual-office](https://github.com/KbWen/agent-virtual-office)** | React 19 + **SVG** + Zustand, MIT | Claude 는 hooks 자동 등록, **Codex/Gemini/CI 는 HTTP POST `/api/status`·`/api/event`** — 이기종 통합 API 설계 참고 가치 높음. working/blocked(사유별)/idle 전이, "실제 신호가 올 때만 갱신, 활동을 꾸며내지 않음" 원칙 명시 | 활성 |
| [W17ant/Claude-Office](https://github.com/W17ant/Claude-Office) | 훅→Express→WebSocket→React, SQLite, MIT | 아이소메트릭 픽셀아트 + Slack풍 채팅 패널 | — |
| [paulrobello/claude-office](https://github.com/paulrobello/claude-office) | Next.js + PixiJS + FastAPI | "보스가 서브에이전트 직원을 지휘" 은유 | — |
| [harishkotra/agent-office](https://github.com/harishkotra/agent-office) | Phaser + React + Colyseus + Ollama, MIT | 모니터링이 아니라 에이전트가 사무실 안에서 자율 행동(시뮬레이션형). [저자 회고](https://dev.to/harishkotra/how-i-built-agentoffice-self-growing-ai-teams-in-a-pixel-art-virtual-office-4o0p): **Phaser 키보드 캡처가 React 오버레이와 충돌** | 2026-05 이후 push 없음 |

기타 실존 확인: [gukosowa/agents-in-the-office](https://github.com/gukosowa/agents-in-the-office), [Mgpixelart/pixel-agent-desk](https://github.com/Mgpixelart/pixel-agent-desk), [opencode-pixel-office](https://ddx-510.github.io/opencode-pixel-office/), [rolandal/pixel-agents-standalone](https://github.com/rolandal/pixel-agents-standalone)(순수 웹 포크), 사람용 [aryantuntune/pixeloffice](https://github.com/aryantuntune/pixeloffice)(HR 연동, README: *"The true product is presence + meetings + team awareness — the map is just the visualization layer"*), [JittoJoseph/SpatialMeet](https://github.com/JittoJoseph/SpatialMeet).

## 3. 사람용 가상 오피스 — 문법의 원조와 카테고리의 결말

| 제품 | 현황 (2026-09) | 공간 문법 |
|---|---|---|
| **Gather** [gather.town](https://www.gather.town/virtual-office) | 생존. 2025-09 무료 플랜 폐지, [2026-02 "A new chapter"](https://www.gather.town/blog/new-chapter): VC 노선 접고 독립 흑자 기업화 | 위치=재실+**대화 가능성**(다가가면 화상 자동 연결). 캘린더로 회의 상태 자동 반영, GitHub/Figma 활동 반영 |
| Teamflow | **사실상 종료** — [사이트](https://www.teamflowhq.com/)는 2022년 배지에서 멈춘 좀비 상태, 공식 종료 공지 없음. 창업자는 AI 스타트업 Lindy 로 피벗 | 자유 캔버스 + 앱 임베드. 가장 사무실다웠으나 그게 가치는 아니었음 |
| Sococo | [사이트](https://www.sococo.com/) 활성이나 정체(© 2024) | **방 그리드 스키매틱** — 방 칸=참여 중인 회의. "방=채널" 등식의 가장 순수한 구현, 걷기 없이 클릭 이동 |
| **WorkAdventure** [github.com/workadventure/workadventure](https://github.com/workadventure/workadventure) | OSS, 활발(2026-09 push) | 16-bit RPG 스타일. **맵은 Tiled 기반**(orthogonal, 32px, JSON) — 평면도를 데이터로 만드는 실무 레퍼런스. 라이선스 **AGPL v3 + Commons Clause**(SaaS 재판매만 금지, 사내 설치·수정 허용 — [play/LICENSE.txt](https://raw.githubusercontent.com/workadventure/workadventure/master/play/LICENSE.txt) 원문 확인. 루트에 LICENSE 없어 GitHub API 는 `None` 표시하는 함정) |
| SpatialChat | 소규모 생존 (추정 ARR $1.4M) | 자유 캔버스 + **거리 비례 음량** — 공간 은유를 오디오에만 쓴 미니멀 변형 |

카테고리 궤적: 팬데믹 특수 → 2022년부터 축소([Forbes: Gather 1/3 해고](https://www.forbes.com/sites/kenrickcai/2022/07/08/gather-town-layoffs-virtual-office-startup-june-2022/), [Irish Times 2024: Mozilla Hubs 종료·Glue 파산](https://www.irishtimes.com/business/2024/06/13/meetings-in-the-metaverse-new-tech-draws-workers-to-virtual-offices/)) → 결말 셋: 종료·방치 / 니치 유료 생존 / OSS 셀프호스트.

## 4. 게임식 "일하는 캐릭터 관찰" UI 문법

- **RimWorld** — [At-A-Glance 분석](https://www.moonlitdevelopment.com/development-blog/2017/12/25/the-designers-folder-rimworlds-at-a-glance-user-interface-elements): "자주 보지만 한눈에 읽혀야 하는 정보는 메뉴에서 꺼내 상시 노출". 초상 배경 음영=멘탈 상태, 장비는 아바타에 직접 렌더.
- **Two Point Hospital** — 캐릭터 머리 위 생각 풍선 + **방 위에 뜨는 예외 아이콘**("대기줄 김", "직원 필요"). 상세 수치는 클릭 후 패널.
- **The Sims** — 플럼밥 색=무드(연속값), 생각 풍선 안 아이콘=욕구 대상, **풍선 테두리가 삐죽하면 긴급** — 긴급도를 형태로 인코딩.
- **Prison Architect — 반면교사**: 기본 화면은 위치+애니메이션뿐, 무슨 작업 중인지는 hover 툴팁으로만. "툴팁 뒤에 숨긴 정보는 없는 정보".

수렴된 채널 배분 (대시보드에 그대로 이식):

| 채널 | 전달 내용 | 갱신 빈도 |
|---|---|---|
| 위치(어느 방) | 무슨 **종류**의 일 (=어느 프로젝트) | 낮음 |
| 애니메이션 | 진행 중 vs 멈춤 | 높음 |
| 말풍선/아이콘 | **예외 — 개입 필요** (평시엔 비움) | 이벤트성 |
| 색/형태 | 건강도·긴급도 | 연속 |
| 클릭 상세 패널 | 수치·로그 | 요청 시 |

공통 원칙: **평상시엔 조용하고, 예외만 떠들게 한다.**

은유형 대시보드: GitHub 잔디(격자 칸=날짜 1:1 매핑이라 장식 아님), GitHub Skyline([skyline.github.com](https://skyline.github.com/)은 중단 안내만, [CLI 확장](https://github.com/github/gh-skyline)으로 강등), [vscode-pets](https://tonybaloney.github.io/vscode-pets/)(활동 무관 **순수 장식의 대표** — 그래도 인기: 정보 가치와 정서 가치는 별개), 타마고치 계열([codachi](https://github.com/vincent-k2026/codachi), [tamagot.sh](https://github.com/Gbox4/tamagot.sh) — **"방치 자체를 상태"로 만들어 변화 희소 문제 우회**), [GithubCity](https://github.com/honzaap/GithubCity)(1.3k★이나 2023 방치 — 스냅샷 장난감은 두 번 볼 이유가 없음).

## 5. 핵심 질문에 대한 답

**① 위치가 정보였던 사례 vs 장식 — 가르는 요인.** 정보였던 쪽(Gather 근접 화상, Sococo 방=회의, Pixel Agents 구역=프로젝트 폴더)의 공통점: **공간 좌표가 시스템의 실제 상태 변수에 기계적으로 묶여 있음**. 장식이 된 쪽(vscode-pets, 늘 자기 책상인 아바타, 1회성 스냅샷)은 좌표가 아무 변수에도 안 묶였거나 안 변함. 가르는 요인 둘: **바인딩의 실재성**과 **변화 빈도**. 하나라도 없으면 그림이 된다.

**② 공간 은유의 실패 모드.** (1) **방 과다** — 실제 사무실 흉내 낸 큰 맵은 유령 도시가 됨. 방은 프로젝트 수만큼만. (2) **상태 변화 희소** — 다시 열어볼 이유 소멸. Pixel Agents 는 도구 호출 단위 애니메이션으로, 타마고치류는 "방치=상태"로 우회. (3) **항상 같은 자리** — 위치 채널 사망. 위치엔 "무슨 프로젝트"라는 느린 정보를, "지금 뭐 하나"는 애니메이션·풍선에 배분하면 위치 정체가 치명적이지 않음. (4) **예외의 일상화** — 모두가 항상 아이콘 달면 아이콘 무의미. (5) **이동이 노동** — 사람용 가상 오피스 최대 사망 원인이나, 관찰 전용 대시보드엔 미적용(시스템이 캐릭터를 움직임).

**③ AI Town 재사용.** 코드 통째는 Convex 결합 때문에 부적합. 패턴만: Tiled JSON→자체 포맷 변환, `HistoricalObject`식 "드문 서버 업데이트 + 클라이언트 히스토리 재생 보간"(폴링/훅 이벤트가 띄엄띄엄 오는 우리 구조에 정확히 맞음), 대화 상태기계(invited→walkingOver→participating)와 말풍선 본문 저장 분리.

## 6. 구현 기술 스택 비교

번들 수치는 bundlephobia API 직접 호출, 버전 명시 (min / **gzip**):

| 라이브러리 | 최신 (2026-09) | gzip | 라이선스 | 적합성 |
|---|---|---|---|---|
| [Phaser 4](https://github.com/phaserjs/phaser/releases) | v4.2.1 | **356KB** | MIT | 타일맵·애니메이션 내장이라 "되긴 가장 빨리" 되지만 입력·물리·오디오까지 실려 명백한 오버스펙. React 오버레이와 입력 충돌 경험담 있음 |
| [PixiJS](https://github.com/pixijs/pixijs/releases) | v8.20.1 | **258KB** | MIT | "게임엔진 아닌 렌더러"라 문제 정의와 정합. 타일맵은 배경 Sprite 한 장으로 대체 가능 |
| [Excalibur](https://github.com/excaliburjs/Excalibur) | v0.32.0 | **145KB** | BSD-2 | API 쉬우나 아직 0.x, 릴리스 템포 느림 — 장기 운영물엔 감점 |
| [KAPLAY](https://github.com/kaplayjs/kaplay) | 3001.0.12 (구 Kaboom) | **72KB** | MIT | 최소·최단순이나 교육/잼 지향, 버전 체계 혼란 |
| 순수 DOM/CSS/SVG | — | **0KB** | — | 배경 PNG + 절대배치 div + `transition: transform`(이동) + `animation: steps(n)`(걷기) + `image-rendering: pixelated`. [실증 노트](https://leanrada.com/notes/css-sprite-sheets/). 접근성·툴팁·CSS 테마 연동 공짜 — **이 규모 실전작들(Pixel Agents=Canvas 자작, KbWen=SVG)이 게임엔진을 버린 이유** |

맵 도구: [Tiled](https://www.mapeditor.org/)(에디터 GPL이나 산출 맵은 내 것, JSON 사실상 표준) / [LDtk](https://ldtk.io/)(MIT, 현대적 UI). 우리 용도는 "평면도 한 번 그려 PNG/JSON으로 굽기"라 어느 쪽이든 무방.

## 7. 스프라이트·에셋 라이선스 (원문 확인)

- **[Kenney.nl](https://kenney.nl/support)** — **CC0** 원문 확인(상업 이용 가능, 크레딧 불요). [Roguelike Indoors](https://kenney.nl/assets/roguelike-indoors) 등 실내 팩 존재하나 룩이 16px 로그라이크풍.
- **[LPC](https://opengameart.org/content/liberated-pixel-cup-lpc-base-assets-sprites-map-tiles)** — **CC-BY-SA 3.0 / GPL 3.0 듀얼**. 사용 시 작가별 크레딧 페이지 필수, SA 조항은 아트 수정본에만 미치고 앱 코드 비감염([공식 안내](https://opengameart.org/content/properly-licensing-your-liberated-pixel-cup-game-entry)). [Universal LPC Character Generator](https://liberatedpixelcup.github.io/Universal-LPC-Spritesheet-Character-Generator/) 실존 — 웹 UI 파츠 조합, **크레딧 CSV 자동 생성**, 라이선스 필터로 CC0/CC-BY 만 골라 조합 가능.
- **[LimeZu Modern Interiors](https://limezu.itch.io/moderninteriors)** — "가상 사무실 룩"의 사실상 업계 기본값. **$1.50+ 유료판 상업 이용 가능 + 크레딧 필수 + 재배포·재판매 금지**(커스텀 라이선스 취급 — 원본 파일을 공개 저장소에 커밋하는 것도 재배포에 걸릴 수 있어 사내 비공개 저장소에서만). 캐릭터 제너레이터 포함(걷기·앉기·idle).
- **애니메이션 규격**: LPC = 64×64, **4방향 × 9프레임**(idle 1+걷기 8). RPG Maker = **4방향 × 3프레임**(핑퐁). **8방향은 자유 벡터 이동용이라 불필요** — 직교 경로면 4방향 충분, 표준 에셋 전부 4방향.

확인 한계: theaidigest.org/village 본문은 JS 렌더링(교차 확인 보완), ChatDev visualizer 는 main 404(레거시 브랜치 확인), Teamflow 는 공식 종료 공지 부재(좀비 사이트+창업자 행보로 판단), 라이선스 해석은 법률 자문 아님.

---

## 결론: 우리 용도 추천 스택 + 에셋 전략

6캐릭터·방 5~8개·분 단위 상태 변화라는 조건에서 게임엔진은 불필요 항목만 싣고 오므로 **React(또는 순수 TS) + DOM/CSS 렌더링** 추천 — 배경은 Tiled 로 그린 평면도 PNG 한 장, 캐릭터는 절대배치 요소에 `transition: transform` 이동(경유점 2~3개면 방 관통 방지 충분) + `steps()` 스프라이트 애니메이션, 툴팁·클릭 패널·테마는 일반 웹 기술로 공짜(추후 필요 시 PixiJS 로 렌더 계층만 교체 가능한 구조로). 데이터는 Smallville 식 에이전트별 `(방, 행동 문자열, 대상)` JSON 을 Pixel Agents 식 이벤트 소스(Claude Code hooks 1차 + JSONL 폴백, 이기종은 KbWen 식 HTTP POST)로 채우고, 이벤트가 띄엄띄엄 오는 만큼 AI Town 의 히스토리 재생 보간 패턴만 차용. 채널 배분은 장르 수렴 관례 그대로 — **위치=프로젝트(방=프로젝트 수만큼만), 애니메이션=진행 중, 말풍선=개입 필요할 때만**. 에셋은 **LimeZu Modern Interiors 유료판($1.50+, 사내 비공개 저장소 보관 + 크레딧 표기)**을 타일·가구에, 캐릭터는 **Universal LPC 제너레이터에서 CC0/CC-BY 파츠만 필터해 6명 생성 + 자동 크레딧 CSV 를 크레딧 페이지로** 넣는 조합이 법적으로 깔끔하면서 팀원별 식별성을 가장 싸게 확보한다.
