---
status: active
owner: dev
covers: none
updated: 2026-09-09
---
# 멀티 AI 에이전트 대시보드/관측 UI 전수 조사

조사일 2026-09-09. 4갈래(관측 플랫폼 / 프레임워크 내장 UI / 코딩 에이전트 세션 관리 OSS / 기업 사례) 병렬 조사. **모든 GitHub·문서 URL은 WebFetch 실접속으로 실존·라이선스를 확인**했고, 확인 못 한 것은 "미확인"으로 명기. star 수는 조사 시점 근사치.

---

## 1. LLM/에이전트 관측 플랫폼

| 이름 | 핵심 화면 | "지금 뭘 하는 중" 표현 | 라이브 뷰 | 패러다임 | OSS·라이선스 |
|---|---|---|---|---|---|
| [LangSmith](https://docs.langchain.com/langsmith/observability) | 트레이스 목록 → 계층 실행 트리 + 상세 패널 | 트레이스 트리(run tree), 멀티턴은 thread로 묶음, 트레이스 자동 클러스터링(Insights) | 미확인(사후 중심) | 로그/트레이스형 | 플랫폼 비공개, [SDK만 MIT](https://github.com/langchain-ai/langsmith-sdk) |
| [Langfuse](https://langfuse.com/docs/observability/features/agent-graphs) | 트레이스 트리 + **Agent Graph 뷰** | 완료된 트레이스에서 구조를 추론해 그리는 사후 그래프. Aggregated(설계 구조)/Expanded(실제 경로) 이중 모드 | 없음(사후) | 트레이스형+그래프형 | [MIT, `ee` 제외](https://github.com/langfuse/langfuse) 34.4k★ |
| [AgentOps](https://docs.agentops.ai/v2/introduction) | Session Waterfall(시간축) + 채팅 재생 | 실행 1회=세션 1녹화, Time Travel 재생(사후 전용) | 없음(재생) | 워터폴+채팅형 | [MIT, **대시보드 코드 포함**](https://github.com/AgentOps-AI/agentops) 5.8k★ |
| [Arize Phoenix](https://arize.com/docs/phoenix) | 프로젝트별 span 트리 상세 | span 종류(agent/tool/LLM/retriever)를 아이콘·색으로 구분 렌더 | 수집은 라이브(OTLP), 뷰는 사후 | 트레이스형 | [ELv2](https://github.com/Arize-ai/phoenix) 11.4k★ (재판매 제약) |
| [Helicone](https://docs.helicone.ai/features/sessions) | 요청 로그 테이블 + Sessions | 경로 문자열(`/task/research/web_search`)만으로 요청을 트리로 묶음 | 미확인 | 로그형+세션 트리 | [Apache-2.0](https://github.com/Helicone/helicone) 6.1k★ |
| [W&B Weave](https://docs.wandb.ai/weave/concepts/what-is-weave) | Agents 페이지(대화·턴·툴 단위) + Traces 페이지 | **session→turn→step→tool→sub-agent를 일급 개념**으로 탐색, Slack 실시간 알림 | 알림만 실시간 | 트레이스형+채팅형 | UI 상용, [SDK만 Apache-2.0](https://github.com/wandb/weave) |
| [Opik (Comet)](https://www.comet.com/docs/opik/tracing/log_traces) | 트레이스 + Agent Graph + 비용 대시보드 | 사후 트레이스 검토 + **실시간 온라인 평가→기준 미달 시 알림**, 코딩 에이전트 비용 실시간 집계 | 평가·비용만 실시간 | 트레이스형+그래프형 | [Apache-2.0, 풀 플랫폼](https://github.com/comet-ml/opik) 21.9k★ |
| [Pydantic Logfire](https://pydantic.dev/docs/logfire/observe/live/) | **Live 뷰** — span이 도착 즉시 흐르는 화면 | **조사 대상 중 유일하게 라이브 테일이 문서에 명시**. 실시간 중첩 span 트리 전개 | **있음** | 트레이스형(실시간 스트림) | 서버 클로즈드, [SDK만 MIT](https://github.com/pydantic/logfire) |
| [Traceloop](https://www.traceloop.com/docs/introduction) | 전수 트레이싱 + 품질 모니터링 | OTel 트레이스 기반, 시각화 형식 미확인 | 미확인 | 트레이스형+품질 대시보드 | UI 상용, [계측 SDK만 Apache-2.0](https://github.com/traceloop/openllmetry) 7.4k★ |
| Lunary | — **조사 제외**: 원 저장소 github.com/lunary-ai/lunary **404 확인**(2026-09-09) | — | — | — | 미확인 |

**훔칠 점 / 피할 점**

| 이름 | 훔칠 점 | 피할 점 |
|---|---|---|
| LangSmith | 트레이스 자동 클러스터링 — 사람이 안 읽고도 실패 유형 분류 | 요청 단위 트레이스 중심이라 "에이전트 단위 함대 뷰" 부재 |
| Langfuse | 설계 구조/실제 경로를 같은 그래프에서 전환하는 이중 모드 | 그래프가 트레이스 완료 후에만 그려짐 |
| AgentOps | "세션=재생 가능한 녹화물" 프레임, MIT라 코드 직접 참고 가능 | 전부 과거형 — "지금 3번이 멈췄다"를 알 수 없음 |
| Phoenix | span 종류의 시맨틱 구분 렌더 — 트리가 한눈에 읽힘 | 단일 트레이스 디버깅 전용 + ELv2 코드 재사용 제약 |
| Helicone | 헤더의 경로 문자열 하나로 계층을 만드는 초저비용 규약 | LLM 요청 밖(파일 편집·셸 실행)이 안 잡힘 — 행동의 절반만 보임 |
| Weave | session→turn→step→sub-agent 어휘 체계가 "사람 관리" 단위에 가장 근접 | UI 비공개, 여전히 1에이전트 깊이 파기 구조 |
| Opik | 온라인 평가+알림 — 문제 에이전트가 먼저 손을 든다 | 평가·실험까지 얹혀 화면 비대 |
| Logfire | Live 뷰의 "지금 흐르는 span 트리" — 실물 중 최고 근접 | 흐름은 보이는데 **개체 상태판이 없다** (A는 대기, B는 작업 중) |

**OpenTelemetry GenAI Semantic Conventions** (표준, UI 아님): 규약은 [전용 저장소](https://github.com/open-telemetry/semantic-conventions-genai)로 이관됨 (기존 [opentelemetry.io 페이지](https://opentelemetry.io/docs/specs/semconv/gen-ai/)는 안내 페이지화). `gen_ai.agent.id/name`, `gen_ai.conversation.id`(세션), `gen_ai.tool.name/.call.id/.call.arguments`, `gen_ai.usage.*`(토큰), `gen_ai.input/output.messages` 등 + Agent spans 섹션 별도 존재. 수용 확인된 렌더러: Langfuse(OTLP `/api/public/otel`), OpenLLMetry, Phoenix(단 자체 OpenInference 중심). **안정성 등급 Development — 필드 개명 리스크 있음.** 자체 대시보드를 만들어도 데이터 모델을 이 규약으로 받으면 계측 생태계를 공짜로 얻는다.

---

## 2. 멀티에이전트 프레임워크 내장 UI

| 이름 | 핵심 화면 | "지금 뭘 하는 중" 표현 | 실시간 | 패러다임 | OSS·라이선스 |
|---|---|---|---|---|---|
| [AutoGen Studio](https://microsoft.github.io/autogen/stable/user-guide/autogenstudio-user-guide/index.html) | 드래그앤드롭 팀 빌더 + 플레이그라운드 | **에이전트 간 메시지 실시간 스트리밍** + 제어 전이 그래프(누가 누구에게 넘겼나), pause/stop | O | 채팅형+그래프형 | MIT, [microsoft/autogen](https://github.com/microsoft/autogen) 내 `python/packages/autogen-studio` 60.9k★ |
| [CrewAI (OSS)](https://docs.crewai.com/en/concepts/flows) | `flow.plot()` — 정적 구조 노드 그래프 HTML | **표현 못 함** — 실행 상태 없음, 콘솔 verbose 로그뿐 | X | 그래프형(정적) | [MIT](https://github.com/crewAIInc/crewAI) 58.3k★ |
| [CrewAI AMP](https://docs-platform.crewai.com/platform/en/introduction) (상용) | Crew Studio 캔버스 + 실행 트레이스 | 트레이스(사고과정·도구 호출·토큰·타임라인) 기록·조회 | 미확인 | 트레이스형+캔버스 | 클로즈드 |
| [LangGraph Studio](https://docs.langchain.com/langsmith/studio) | 노드 그래프 + 중간 상태 + 스레드 | 노드 경로 추적, **time-travel**(체크포인트로 되감아 상태 편집 후 재실행), interrupt 개입 | O(실행 추적) | 그래프형+채팅형 | Studio 비OSS(LangSmith 소속), [프레임워크만 MIT](https://github.com/langchain-ai/langgraph) 41.3k★ |
| [MetaGPT](https://github.com/FoundationAgents/MetaGPT) | **내장 실행 시각화 없음(확인)** — CLI | 콘솔 로그뿐. 산출물(설계 문서) 생성은 별개 | X | — | MIT 70.3k★ |
| [ChatDev](https://github.com/OpenBMB/ChatDev/tree/chatdev1.0) | 역할 아바타(CEO·프로그래머·테스터) 웹 데모 — **`visualizer/`는 chatdev1.0 브랜치에만 존재**(main은 404 확인) | (a) 온라인 로그 모드: 진행 실시간 모니터링 (b) **Replay: 로그 파일로 전체 재생** (c) ChatChain 구조 뷰 | O + 사후 재생 | 채팅형+리플레이형 | [Apache-2.0](https://github.com/OpenBMB/ChatDev) 34.2k★ |
| [OpenHands](https://docs.openhands.dev/usage/key-features) | 채팅 + 탭 워크스페이스(Changes/VS Code/Terminal/App/Browser) | 채팅으로 자기 행동 설명 + **증거를 탭에서 직접 관찰**(터미널·diff·브라우저) | 문서상 미확인 | 채팅형+IDE형 | [MIT](https://github.com/All-Hands-AI/OpenHands) 86.9k★ |
| [CAMEL-AI](https://docs.camel-ai.org/) | **내장 UI 없음(확인)** — 외부 AgentOps 연동 | — | — | — | [Apache-2.0](https://github.com/camel-ai/camel) 17.7k★ |
| [AgentScope Studio](https://doc.agentscope.io/tutorial/task_studio.html) | 프로젝트/런 목록 + 챗봇 실행 화면 + OTel 트레이스 | 실시간 채팅 인터랙션 + 토큰·모델 호출 통계 | O | 채팅형+트레이스형+런 관리 | [Apache-2.0, **아카이브됨**(2.0 본체 통합)](https://github.com/agentscope-ai/agentscope-studio) |
| [Agno AgentOS](https://docs.agno.com/agent-os/introduction) | 자기 인프라 런타임에 브라우저로 붙는 control plane(chat·sessions·tracing·metrics·**approvals**) | 세션/트레이스/메트릭 라이브 스트림(SSE/WS), **승인 대기 큐가 UI 1급 시민** | O | 트레이스형+콘솔형 | [SDK·런타임 Apache-2.0](https://github.com/agno-agi/agno) 42.1k★, control plane UI 소스 여부 미확인 |
| [Eigent](https://github.com/eigent-ai/eigent) | "멀티에이전트 **워크포스**" 데스크톱 앱(CAMEL 기반) | 단일 집중/멀티 병렬 조정 모드, 화면 세부는 문서화 부족(미확인) | 미확인 | 워크포스형(+React Flow 스택) | Apache-2.0 15.2k★ |

**훔칠 점 / 피할 점 (요점만)**: AutoGen Studio — 같은 실행을 "메시지 스트림"과 "제어 그래프" 두 뷰로 병행(채팅만 보면 구조를 잃고 그래프만 보면 내용을 잃는 문제 해결) / 단 스스로 "프로토타이핑용, 프로덕션 아님" 명시. LangGraph — time-travel이 "개입" 기능의 정석 / 핵심 UI가 상용에 묶임. ChatDev — 로그 포맷만 잘 설계하면 라이브 뷰와 replay를 같은 UI로 겸함 / **UI가 legacy 브랜치에 고립돼 버려진 사례**(AgentScope Studio도 동일 교훈 — 코어와 분리된 UI는 죽는다). OpenHands — "말"이 아니라 "증거"(터미널·diff·브라우저 탭)를 보여주는 드릴다운의 모범 / N개 오버뷰 계층 없음. Eigent — 에이전트를 직원처럼 고용·배치·감독하는 "워크포스" 프레이밍 자체가 우리 목적과 동형 / "지원한다"와 "보여준다"는 다르다.

---

## 3. Claude Code / 코딩 에이전트 세션 관리 도구 (OSS 위주) — 조사의 핵심

### 필수 대상

| 이름 | 형태·핵심 화면 | "지금 뭘 하는 중" 표현 | worktree | 라이선스·★ |
|---|---|---|---|---|
| [Claude Squad](https://github.com/smtg-ai/claude-squad) | TUI: 좌 세션 목록 + 우 Preview/Diff 탭 (Claude·Codex·Gemini·Aider) | tmux pane 미러링. **대기 감지를 소스로 확인**: pane 내용 SHA256 해시 변화=작업 중, 변화 없음+프롬프트 문자열 매칭(`"No, and tell Claude..."` 등)=입력 대기 | O | AGPL-3.0 8.5k★ |
| [ccusage](https://github.com/ryoppippi/ccusage) | CLI: 일/월/세션별 토큰·비용, 5시간 청구 윈도우 | **못 보여줌** — `~/.claude/projects/*.jsonl` 사후 집계. '급여명세서'지 '근태판'이 아님 | — | MIT 18.4k★ |
| [claude-code-webui](https://github.com/sugyan/claude-code-webui) | 웹 채팅 래퍼. **2026-05 아카이브(읽기 전용)** | 스트리밍 채팅 미러링 + 권한 요청 웹 다이얼로그. 병렬 관측 보드 아님 | 미확인 | MIT 1.1k★ |
| [Omnara](https://github.com/omnara-ai/omnara) | 웹 대시보드 + iOS/Android (래퍼로 감싸 서버 경유) | 메시지가 서버를 경유하므로 **대기가 휴리스틱이 아닌 이벤트 그 자체** — 입력 필요 시 푸시, 원탭 승인, 타임라인 뷰 | X | Apache-2.0 2.8k★ |
| [Vibe Kanban](https://github.com/BloopAI/vibe-kanban) | 로컬 웹 **칸반 보드** (에이전트 10종+) | 카드 상태(To Do→In Progress→In Review→Merged)가 1차 신호, 카드 안에 로그 스트림·diff·인라인 코멘트→재실행 | O (태스크별 자동) | Apache-2.0 28k★, **공식 sunsetting(커뮤니티 전환)** |
| [Conductor](https://conductor.build) | Mac 네이티브 앱: 워크스페이스별 브랜치·터미널·diff | 워크스페이스 목록 개관 + diff + 체크포인트 롤백. 상태 감지 메커니즘 미공개(미확인) | O | **클로즈드** (meltylabs, 릴리스만 공개) |
| [Crystal](https://github.com/stravu/crystal) → [Nimbalyst](https://github.com/Nimbalyst/nimbalyst) | Electron: 프롬프트 하나로 다중 세션. **Crystal은 2026-02 deprecated** | 반복(iterate)마다 자동 커밋 + diff 뷰어 + 입력 필요 시 데스크톱 알림. Nimbalyst는 칸반+승인/거부 스테핑 | O | MIT 3.1k★/1.7k★ |
| [Tmux-Orchestrator](https://github.com/Jedward23/Tmux-Orchestrator) | 스크립트+프롬프트: 오케스트레이터→PM→엔지니어 3계층 | 사람용 UI 없음 — **상위 에이전트가 `capture-pane`으로 하위를 읽고 지시**, 30분마다 자동 커밋이 진행 로그 | X | MIT 1.8k★ |
| claude-swarm (parruda) | **저장소 소실 확인**: parruda/claude-swarm·parruda/swarm 모두 404. [RubyGems `claude_swarm`](https://rubygems.org/gems/claude_swarm)만 존속(MIT) | YAML 토폴로지로 다중 Claude를 MCP 연결. 관측 UI 없음 | X | gem MIT, 저장소 미확인 |

### 추가 발굴

| 이름 | 형태·핵심 화면 | "지금 뭘 하는 중" 표현 | worktree | 라이선스·★ |
|---|---|---|---|---|
| [opcode (구 Claudia)](https://github.com/winfunc/opcode) | Tauri 데스크톱: 프로젝트/세션 브라우저 + 체크포인트 타임라인(분기·비교·복구) + 사용량 | 히스토리·체크포인트 중심, 실시간 상태 표시 미확인 | 미확인 | AGPL-3.0 22.4k★ |
| [happy](https://github.com/slopus/happy) | 모바일+웹 클라이언트, E2E 암호화 | 다중 세션 열람 + **권한 요청·에러만 골라 푸시**, 원키 제어권 전환 | X | MIT 23.7k★ |
| [claudecodeui](https://github.com/siteboon/claudecodeui) | 웹: 채팅+파일 트리+git 패널+터미널 | 세션 재개·히스토리. 상태 뱃지 체계 미확인 | 미확인 | AGPL-3.0 13.6k★ |
| [container-use (Dagger)](https://github.com/dagger/container-use) | MCP 서버: 에이전트마다 컨테이너+브랜치 | 명령 히스토리·로그 전체 열람, 임의 에이전트 터미널 드롭인. **화면은 없음** | X(컨테이너) | Apache-2.0 ~4k★ |
| [uzi](https://github.com/devflowinc/uzi) | CLI: 대량 병렬(worktree+tmux+포트) | `uzi ls -w` 1초 갱신 표: 이름·모델·상태·**diff 증감(+N/-N)**·프롬프트 | O | MIT 582★ |
| [claude_code_agent_farm](https://github.com/Dicklesworthstone/claude_code_agent_farm) | tmux 표 대시보드로 20~50개 병렬 | **Agent/Status/Cycles/Context/Heartbeat/Errors 컬럼** — 배너·셸 프롬프트 감지, 컨텍스트 잔량 파싱, 하트비트 2분 미갱신=유휴 | X(락 파일) | MIT 916★ |
| [dmux](https://github.com/formkit/dmux) | tmux TUI: pane+worktree+브랜치를 명령 하나로, `m` 키로 병합/PR | 백그라운드 pane 상태를 macOS 네이티브 알림으로 | O | MIT 1.8k★ |
| [claude-code-monitor](https://github.com/onikan27/claude-code-monitor) | macOS TUI + QR로 여는 모바일 웹 | 상태 3종(`●` Running/`◐` Waiting/`✓` Done) + **클릭→실제 터미널 창 포커스 점프** | X | MIT 306★ |
| [claude-control](https://github.com/sverrirsig/claude-control) | macOS Electron 대시보드 | **세션 자동 발견(ps+lsof)** + 상태 5분류(Working/Idle/Waiting/Errored/Finished): 훅 PermissionRequest로 대기 감지, CPU>15%=Working, 훅 부재 시 휴리스틱 폴백 | X | MIT 132★ |
| [FleetCode](https://github.com/built-by-as/FleetCode) | 데스크톱 터미널: 다중 CLI 에이전트 | 세션별 worktree, **재시작 후 세션 자동 복원**. 상태 뱃지 미확인 | O | ISC 424★ |
| [tmux-agent-status](https://github.com/samleeney/tmux-agent-status) | tmux 사이드바 플러그인 | **훅 기반**: UserPromptSubmit/PreToolUse/Stop 훅→상태 파일→사이드바 렌더. 폴링 명시적 배격. **상태 파일 규약 공개**로 이종 에이전트 편입 | X | MIT 269★ |
| [claude-session-dashboard](https://github.com/dlupiak/claude-session-dashboard) | 로컬 웹: `~/.claude/projects/` JSONL 읽기 전용 | 컨텍스트 소비처 추적 + **서브에이전트 위임 트레이스**, 활성 세션 3초 폴링 | X | MIT 67★ |
| [Claude-Code-Usage-Monitor](https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor) | 실시간 터미널 게이지(토큰 소진율·5h 윈도우) | 비용/한도 축 — "뭘 하는 중"은 안 보여줌 | X | MIT 8.7k★ |

### 핵심 수확: "입력 대기 감지" 기법 지형도

| 방식 | 대표 | 특성 |
|---|---|---|
| 터미널 스크래핑 (pane 해시 diff + 프롬프트 문구 매칭) | Claude Squad, agent_farm | 설치 무부담 / **CLI 문구 바뀌면 침묵 파손** |
| **Claude Code 훅 → 상태 파일** | tmux-agent-status, claude-control | 정확·견고 — **가장 권할 방식** |
| JSONL 폴링 (`~/.claude/projects/`) | ccusage, claude-session-dashboard | 무침습 / 지연·대기 판별 약함 |
| 래퍼/중계 서버 (이벤트가 곧 진실) | Omnara, happy | 푸시 정확도 최고 / 인프라·보안 비용 |
| 프로세스 휴리스틱 (ps/lsof/CPU%) | claude-control 보조 | 보편적 / 단독으론 부정확 |

상태 어휘는 **Working / Waiting(input) / Idle / Done / Error 5분류 + git diff 증감**으로 사실상 수렴 중.

---

## 4. 기업 사례 (전부 클로즈드, Codex CLI만 예외)

| 이름 | 핵심 화면 | "지금 뭘 하는 중" 표현 | 패러다임 | 근거 URL |
|---|---|---|---|---|
| Devin (Cognition) | 필터형 세션 목록 + 세션별 워크스페이스(채팅 / Progress·Shell·IDE·Desktop·Side Chat 탭) | **Progress 탭**: 셸·편집·브라우저를 단일 타임라인으로 통합, 임의 시점 점프. 개입은 테이크오버(IDE/Shell/Desktop 직접 조작)+읽기전용 Side Chat. MultiDevin(매니저1+워커10)은 세션 링크 나열뿐 — 전용 계층 뷰 미확인 | 채팅+타임라인, 목록은 인박스형 | [session-tools](https://docs.devin.ai/work-with-devin/devin-session-tools), [MultiDevin](https://cognition.com/blog/devin-can-now-manage-devins) |
| Cursor Cloud Agents (구 background agents) | cursor.com/agents 웹 대시보드 + IDE/모바일/Slack 진입점 | **2계층 상태 모델**: 수명주기 ACTIVE/IDLE/ARCHIVED와 실행 CREATING/RUNNING/FINISHED/ERROR 분리. 진행 증거는 PR 첨부 아티팩트(스크린샷·로그) 중심 — 라이브 관찰 약함 | 인박스+채팅형 | [cloud-agent](https://cursor.com/docs/cloud-agent), [API](https://cursor.com/docs/cloud-agent/api/endpoints) |
| GitHub Copilot coding agent — **mission control** | github.com/copilot/agents: 저장소 횡단 태스크 목록 + 세션 상세(로그/Files changed), 어디서든 여는 agents panel, VS Code·Mobile 동일 뷰 | 조사 대상 중 최고 수준: **내부 추론까지 로그에 표시**, 서브에이전트는 접힘+HUD 요약, **"입력 필요" 상태 전면 노출 + 로그 밑 입력창 → "현재 tool call 종료 즉시 반영" 계약** | 인박스+로그형 | [manage-and-track](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents), [mission control](https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/) |
| OpenAI Codex (클라우드) | ChatGPT 사이드바: Chats/Code reviews/Archive 3탭 태스크 큐 | 목록 행 정보 밀도: repo·브랜치·상태 배지·**diff 통계(+31−1)**. 같은 태스크 다중 시도(attempts) 비교. 실행 중 요약 표시는 미확인 — 로그 열람 중심 | 인박스+채팅형 | [cloud docs](https://learn.chatgpt.com/docs/cloud), [Codex CLI(Apache-2.0)](https://github.com/openai/codex) |
| Google Jules | 태스크 목록 + 상세: **플랜 승인 → 활동 피드 → 결과 요약 3막 구조** | Interactive Plan(실행 전 승인·수정), 단계 완료마다 활동 피드 갱신, **파일별 미니 diff+인라인 설명**, pause/chat 개입, 브라우저 알림 | 태스크 목록+플랜 체크리스트형 | [jules.google/docs](https://jules.google/docs), [running-tasks](https://jules.google/docs/running-tasks/) |
| Amp (Sourcegraph) | 스레드 목록 + **Activity 피드(팀 전체 스레드를 시간/상태/작성자/프로젝트로 필터)** | orb(원격 머신) 실행 중 여부·크기, 스레드 비용, **읽음/안읽음** — 인박스 은유 명시적. 실행 중 라이브 단계 뷰는 미확인 | 인박스형(읽음/안읽음까지) | [manual](https://ampcode.com/manual), [threads](https://ampcode.com/docs/threads) |
| Factory.ai | 세션을 프로젝트·머신 횡단 필터 + Droid Computer별 상세 | **머신 축 가시성**: Provisioning/Active/Error + CPU·메모리 라이브 메트릭. 산출물 렌더+포인트 앤 코멘트. 세션 진행 자체의 표현은 미기재(미확인) | 세션 목록+산출물 프리뷰형 | [docs.factory.ai](https://docs.factory.ai/), [droid-computers](https://docs.factory.ai/docs/droid-computers/overview) |

**훔칠 점 요약**: Devin의 이질 활동 단일 타임라인+시점 점프 / Cursor의 "대화 생존"과 "실행 중" 2계층 상태 / **GitHub의 "입력 필요" 전면 노출+즉시 steering 계약** / Codex의 목록 행 정보 밀도(브랜치+diff 통계) / **Jules의 플랜→피드→요약 3막 "보고받는 감각"** / Amp의 읽음/안읽음+비용 열 / Factory의 에이전트 상태와 장비 건강 분리.

---

## 종합

### (a) 이 분야에서 아직 아무도 잘 못 하는 것

1. **에이전트(사람) 축의 뷰가 없다.** 관측 플랫폼은 트레이스 축, 기업 제품 7종은 전부 태스크/PR 축, OSS 도구는 세션 축. "팀원별 카드 + 현재 상태 + 지금 하는 일 한 줄 + 입력 대기 여부"라는 화면은 세 갈래 조사에서 독립적으로 "부재"로 확인됨. 프레이밍만 맞는 것(Eigent 워크포스)은 화면이 미완성.
2. **실시간 상태판의 공백.** 관측 플랫폼은 사후 트레이스 디버거 패러다임(라이브 테일은 Logfire가 사실상 유일)이고, 그마저 span 스트림이지 "A는 대기, B는 작업 중" 개체 요약이 아니다. 반대로 세션 관리 OSS는 상태는 아는데 히스토리·드릴다운이 없다. **둘을 겸한 물건이 없다.**
3. **"왜 멈췄나"의 구조화 부재.** 대기 감지 자체가 터미널 문구 스크래핑 수준인 도구가 다수이고, 훅 기반(정확)조차 대기의 이유(권한 승인? 질문? 에러? 한도?)를 구분해 보여주는 UI는 없다.
4. **상태 이벤트 표준의 부재.** OTel gen_ai는 트레이스/토큰 규약이지 "agent status(working/waiting)" 이벤트 규약이 아니다. tmux-agent-status의 상태 파일 규약이 유일한 개방형 시도(269★).
5. **이 카테고리 OSS는 단명한다.** 28k★ Vibe Kanban sunsetting, Crystal deprecated, claude-code-webui 아카이브, claude-swarm 저장소 소실, AgentScope Studio 아카이브, Lunary 404, ChatDev visualizer 브랜치 고립 — 조사 중 확인된 사망·이탈만 7건. 남의 것에 의존하기보다 얇게 자작할 근거.
6. **팀(다인) 축.** 대부분 "내 로컬 세션" 도구. 팀 전체 에이전트 활동 피드는 Amp가 거의 유일(클로즈드).

### (b) "5~6명 AI 팀원을 사람 관리하듯"에 가장 가까운 톱3

| 순위 | 이름 | 근접한 이유 | 남는 간극 |
|---|---|---|---|
| 1 | **Vibe Kanban** (Apache-2.0, 28k★) | 보드 훑기라는 매니저의 멘탈 모델 그대로 — 카드=태스크=워크스페이스=브랜치 1:1, 카드 안 로그·diff·코멘트→재실행까지. 완성도 최고 OSS 실물 | 축이 태스크지 팀원이 아님 + sunsetting |
| 2 | **GitHub Copilot mission control** (클로즈드) | "지금 뭘 하는 중"의 표현 최고 수준: 추론 포함 로그, 서브에이전트 HUD, "입력 필요" 전면 노출, 즉시 반영 steering 계약 | 태스크/PR 축, GitHub 생태계 종속, 코드 참고 불가 |
| 3 | **Claude Squad** (AGPL-3.0, 8.5k★) + 보완재 claude-control·agent_farm | 5~6 세션 스케일에 정확히 맞는 목록+미리보기+대기 감지. claude-control의 훅+CPU 이중 감지 설계, agent_farm의 Status/Context/Heartbeat/Errors 근태표 스키마가 부족분을 채움 | TUI라 팀 공유·원격 조감 없음, 스크래핑 취약성 |

### 조립 레시피 (만든다면)

- **수집**: Claude Code 훅→상태 파일(tmux-agent-status 규약 차용) + `~/.claude/projects/*.jsonl`(비용·컨텍스트, ccusage 방식) — 에이전트 무수정, 사내 호스팅에 부합.
- **상태 어휘**: Working/Waiting/Idle/Done/Error 5분류 + **대기 이유 구분**(권한/질문/에러) + git diff 증감(uzi 방식). Cursor식으로 "대화 생존"과 "실행 중"을 분리.
- **오버뷰**: 팀원 카드(에이전트 축) — 비어 있는 설계 공간이므로 여기가 차별점.
- **드릴다운**: OpenHands식 증거 탭 or Devin식 단일 타임라인, GitHub식 로그 밑 입력창.
- **사후**: ChatDev식 replay(로그 포맷만 잘 잡으면 라이브 뷰와 같은 UI 겸용) + Jules식 플랜→피드→요약 보고.
- **데이터 모델**: OTel `gen_ai.agent.*`/`gen_ai.conversation.id` 채택하되 Development 단계임을 감안해 매핑 계층 한 겹.
