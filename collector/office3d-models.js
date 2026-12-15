/* Openfloor 3D — 로우폴리 모델 라이브러리 (office3d-models.js, 1판 2026-11-05)
 *
 * ES 모듈, import 없음. THREE 는 부르는 쪽이 넘긴다:  buildModels(THREE, { theme: "light" | "dark" })
 * 외부 자산 없음 — 기본 도형 조립 + 작은 캔버스 질감 셋(모노그램 판·「2」 배지·빛 번짐)뿐.
 *
 * 좌표: 1 단위 ≈ 1 m, 바닥 y = 0. 사람·가구 모두 +Z 를 본다(앉는 사람은 -Z 쪽에서 +Z 를 향해 앉는다).
 * 카메라 가정: 직교, 방위 ≈ 12°(+Z 쪽에서 오른편), 고도 ≈ 40°. 개관에서 사람 키 30–40 px.
 *   → 실루엣은 굵게, 머리는 크게, 소품은 실물보다 1.3–1.6 배로 과장했다.
 *
 * 정체성 3중 인코딩 (rig v1 §3 「색은 정체성의 한 채널이다」):
 *   palette_slot → 셔츠색 (rig §4-2 규칙 1 의 검증된 10색 풀, 다크/라이트 열 그대로)
 *   prop_slot    → 소품 모양 (rig §4 표 순서, 머리·얼굴·가슴·손 슬롯)
 *   이름표        → 부르는 쪽(HTML). rig.headTop 이 그 높이다.
 *
 * 성능: 모양(geometry)은 THREE 인스턴스마다 한 벌만 만들어 캐시한다(WeakMap). 사람 몸 부위는 정점 색을 구워
 * 재질 하나(정점 색 Lambert)를 전원이 공유한다 → 사람 한 명 그리기 호출 11–14, 책상 6.
 * update() 는 숫자만 만진다(프레임당 할당 0).
 *
 * 2판(2026-11-06, riverview — 한강뷰 오픈 오피스): `env`(통창·창밖 한강·실내 소품·바닥)·`lightsFor(tod)`·`todNow()` 를 더했다.
 *   색은 전부 맨 위 두 표에 있다 — INTERIOR(실내 재료, 세 시간대 공통) · ENV(시간대별 창밖·빛·바탕).
 *   아트 디렉션 정본: docs/design/riverview/ui-v1.md §2. 「임시」 꼬리표는 그 표에 없는 자리를 이 파일이 채운 값이다.
 *   창밖은 **조명을 안 받는다**(정점 색에 음영을 구워 시간대마다 다시 칠한다) — 실내 빛(밤에도 밝다)이 밤 도시를 밝히면 안 되기 때문.
 */

const SHARED = new WeakMap();
const TAU = Math.PI * 2;

// ── 정체성 색 (rig v1 §4-2 규칙 1: 10색 풀. 1–9 는 §3 표 행 순서, 5번 라이트는 #0A7099 로 정정된 값) ──
const ROLE_HEX = {
  dark: ["#8F5CA6", "#A470B8", "#4E8DEE", "#3468C8", "#2E9FD0", "#189E92", "#A28F12", "#E1559A", "#CE7F2E", "#4F9C56"],
  light: ["#7A3F94", "#A263B0", "#2A6BD4", "#1E55B0", "#0A7099", "#068C7E", "#988414", "#C22770", "#AD5D0E", "#3F7F38"],
};
const GUEST_HEX = { dark: "#9AA0A8", light: "#8A9097" }; // guest 예약 회색(채도 0) — 10색 풀과 겹치지 않는다
const SKIN = "#E8C49C"; // rig §1 --skin 공통

// 소품 번호 (rig §4 표 순서)
const P = { MONO: 0, CLIP: 1, TIE: 2, LAPTOP: 3, HEADSET: 4, CHART: 5, MAGNI: 6, BADGE2: 7, BERET: 8, GLASSES: 9, MUG: 10, CASE: 11, CAP: 12 };
const HAND_PROPS = [P.CLIP, P.LAPTOP, P.MAGNI, P.MUG, P.CASE];

// ── 테마 ────────────────────────────────────────────────────────────
// 머리카락은 테마마다 따로: 라이트 바닥(밝음)에선 짙은 갈색, 다크 바닥(짙음)에선 중간 밝기 갈색이라야 정수리 윤곽이 산다.
const THEMES = {
  light: {
    colors: {
      bg: "#EEE8DF", floor: "#E6D8C3", floorDim: "#DAD2C6", corridor: "#D3CBBF", wall: "#F6F1E9", wallTop: "#B4A794",
      wallDim: "#E7E1D8", door: "#AE8257", outline: "#3B342E", shadow: "#5E4D3E", rug: "#D9C7A9", wood: "#C9A27A",
      text: "#2A2622", sub: "#6E665D", label: "#FFFDF8", labelLine: "#CFC4B4", warn: "#D9443F", glass: "#CFE3EA",
    },
    lights: { hemiSky: "#FFF7EC", hemiGround: "#CDBA9F", hemi: 2.1, sun: "#FFF2E0", sunI: 1.7, sunDir: [-0.42, 1.0, 0.72] },
    hair: ["#4A3022", "#5E3A24", "#3A2A22", "#6B4A30", "#54453D", "#7A5232"],
    pants: "#4B5367", shoe: "#3A322E", ink: "#2E3240", paper: "#FAF6EE", frame: "#202329", lens: "#E3F2F8",
    desk: "#D4B089", deskSide: "#B99268", metal: "#6E7580", key: "#E3E5E8", keyDark: "#A3A9B1", monitor: "#2B2F37", track: "#1A1D22",
    chair: "#4E566A", chairDark: "#383E4D", sofa: "#93A592", sofaCush: "#ABBCA9", foot: "#8A6A4A",
    pot: "#C27B56", potRim: "#A8653F", soil: "#5A4032", leaf: ["#5C9A58", "#4A844E", "#7AB46B"],
    shelf: "#B68E64", shelfIn: "#9C7650", books: ["#C9A66B", "#7E97A6", "#A3B18A", "#B5838D", "#6D6875", "#E5C59E", "#8DA9C4"],
    board: "#FCFCF9", boardFrame: "#9AA1AA", marker: ["#3F6FB5", "#3E8C5A", "#C4703A"],
    bookCover: "#5D7FA3", page: "#FBF8F1", laptop: "#C3C9D1", laptopScr: "#BFE3FF", wood2: "#8A5A35", gold: "#D9B45A",
    case: "#8B5A36", caseDark: "#6B4228", mug: "#F6F3EE", coffee: "#6B4630", clipBoard: "#C08F58", clip: "#5B6270",
    dimMul: 0.62, dimEmi: 0.05,
  },
  dark: {
    colors: {
      bg: "#14161B", floor: "#323843", floorDim: "#272B33", corridor: "#1F2228", wall: "#474E5B", wallTop: "#6C7482",
      wallDim: "#3A404B", door: "#7A5F46", outline: "#0B0C0F", shadow: "#000000", rug: "#3C4350", wood: "#7C6248",
      text: "#E9EBEE", sub: "#9AA1AC", label: "#1D2026", labelLine: "#3A404B", warn: "#F2555A", glass: "#5D7480",
    },
    lights: { hemiSky: "#F4F6FF", hemiGround: "#4A505C", hemi: 2.2, sun: "#FFF4E6", sunI: 1.8, sunDir: [-0.42, 1.0, 0.72] },
    hair: ["#5E4436", "#6E4A38", "#4E3C34", "#7A5A46", "#5C4A42", "#6A4A3E"],
    pants: "#6A7387", shoe: "#5B5048", ink: "#ECE6DA", paper: "#1C1F25", frame: "#1C1E23", lens: "#DCEFF7",
    desk: "#8E6E4F", deskSide: "#715538", metal: "#7F8794", key: "#5D636E", keyDark: "#3E434C", monitor: "#24272E", track: "#111316",
    chair: "#5B6377", chairDark: "#434A5A", sofa: "#5A6B5E", sofaCush: "#6D7F70", foot: "#5E4632",
    pot: "#A9654A", potRim: "#8C513A", soil: "#3C2B22", leaf: ["#4E8A4C", "#3E7442", "#66A05C"],
    shelf: "#7C6045", shelfIn: "#5F4934", books: ["#A88B5C", "#62788A", "#7F8C6A", "#8E6A72", "#5A5662", "#B79E7E", "#6E87A0"],
    board: "#E6E8EB", boardFrame: "#7A828D", marker: ["#3F6FB5", "#3E8C5A", "#C4703A"],
    bookCover: "#6F93B8", page: "#F2EEE6", laptop: "#AEB5BF", laptopScr: "#9FD0FF", wood2: "#7A4E2E", gold: "#D9B45A",
    case: "#9A6440", caseDark: "#77492C", mug: "#F1EEE8", coffee: "#6B4630", clipBoard: "#B5854F", clip: "#8D95A3",
    dimMul: 0.58, dimEmi: 0.025,
  },
};

// ── 실내 재료 (ui-v1 §2-1 — 세 시간대 같은 재료, 빛만 바뀐다. 화면 테마와도 무관) ─────────────
// 3D 는 화면 light/dark 를 안 따른다(ui-v1 §1) → 실내 소품은 테마 표가 아니라 이 표 하나에서 색을 꺼낸다.
const INTERIOR = {
  oak: "#E6D2B2", oakGrain: "#D8BF99",                       // 바닥(통로) 밝은 오크 · 결 짙은 쪽
  // 러그 6색(ui-v1 §9-2 ⑤ — 따뜻한 쪽으로 바꿈, 둥근 모서리 0.35): 테라코타·머스터드·세이지·더스티 블루·로즈·오트밀
  rugs: ["#EFD0BA", "#F0DDAE", "#D6E2C8", "#D3E0E8", "#F0D8D6", "#F1E7D5"],
  rugR: 0.35,
  // 디오라마 v2(ui-v1 §9-2) — 껍데기·책장 벽·책상 섬·회의실 원목 틀·홀 매트
  cut: "#F4EFE7", cutGlow: 0.32,                             // 바닥 판·벽 단면(따뜻한 흰 — 벽과 한 재료로 이어지게) · 그늘 쪽이 안 가라앉게 자체 발광(임시)
  shelfWood: "#B5835A",                                      // 바닥~천장 책장
  deskWhite: "#F3EEE6", felt: "#9FB0A8",                     // 책상 상판(원목 모서리) · 가운데 펠트 칸막이
  gpFrame: "#C9A27A", gpGlassA: 0.18,                        // 회의실 유리: 얇은 원목 틀 · 맑은 유리
  hallMat: "#CFC6B6",                                        // 출입구 홀 매트
  // 코너 v3(ui-v1 §10-2): 책상 스탠드 · 슬랫 칸막이 · 화분 상자
  lampShade: "#F4EFE7", lampArm: "#3B4247", slat: "#C9A27A", planterWood: "#C9A27A",
  breakRug: "#F1E7D5",                                       // 브레이크 코너 둥근 러그 Ø2.2 오트밀(ui-v1 §10-4 B — 소파 세이지 sofa · 1인 의자 테라코타 beanBag 재사용)
  // 꺼진 동네 러그 명도. ui-v1 §2-2 는 「꺼짐 dimMul(0.62)」 — 렌더 실측에서 꺼진 러그 위 셔츠 대비가 2.5:1 아래로 떨어졌다
  // (노을 2.17 · 낮 제 그림자 안 1.94, 슬롯 7). 0.80 은 낮 그림자 안 2.40 으로 미달, 0.86 은 세 시간대 최소 2.58 → 0.86. 아트 디렉터 확인 대상
  rugOffMul: 0.86,
  deskTop: "#C9A27A", deskSide: "#B48C63",
  white: "#F4EFE7", concrete: "#CFCAC2",                     // 기둥·낮은 벽 따뜻한 흰 / 노출 콘크리트
  glass: "#D6EBF2", glassA: 0.22, frame: "#3B4247",          // 회의실 유리 · 프레임(짙게 — 「회의 중」이 읽히게)
  mullion: "#3B4247",                                        // 통창 창살
  leaf: ["#4F8A4B", "#3F7442", "#6FA35E"], potWhite: "#EFEAE1", potTerra: "#C27B56",
  sofa: "#9DB39A", cushion: "#E9DCC6", beanBag: "#D98F6A",   // 라운지 세이지 / 크림 / 테라코타
  cafeBody: "#3F4A52", cafeTop: "#E9E4DA",
  // 펜던트(ui-v1 §2-3 #3): 낮엔 안 그린다. 노을·밤엔 밝은 갓 — 짙은 갓(§2-1 의 #2F3338)은 직교 시점에서 높이를 잃어 바닥 위 검은 점으로 읽혔다
  shade: "#EAE3D6", shadeRim: "#CFC6B6", cord: "#9C978F", bulbLit: "#FFD9A6", bulbOff: "#F4EFE7",
  // ↓ 임시(표에 없음) — 아트 디렉터 확인 대상
  deskLeg: "#F4EFE7", chair: "#5D6872", chairDark: "#3B4247", soil: "#5A4032", trunk: "#7A5A3E",
  steel: "#C9CED3", steelDark: "#5C646B", ink: "#2B3036",
  seam: "#D2AE82",                                           // 판재 이음선(ui-v1 §9-2 ⑤ — 따뜻함은 빛과 가는 결로)
  books: ["#C9A66B", "#7E97A6", "#A3B18A", "#B5838D", "#6D6875", "#E5C59E", "#8DA9C4"], box: "#E9DCC6",
  frosted: "#FFFFFF", frostedA: 0.42,                        // 회의실 유리 눈높이 띠(유리라는 걸 알리는 표식 — 안전 표식과 같은 자리)
};

// ── 시간대 표 (ui-v1 §2-2 — 창밖 · 실내 빛 · 캔버스 바탕) ─────────────────────────────
// 시간대: day 07–17 · sunset 17–19 · night 19–07 (todNow). 전환은 바로 바꾼다(페이드 없음, ui-v1 §2-2 끝).
// 하늘 띠는 [화면 높이 s, 색] — s 는 창턱선에서 위로 잰 화면 높이를 「구도 높이(band)」 4.6 기준으로 정규화한 값.
// out = 창밖 면 음영(조명 대신 구워 넣는 값): amb + top·윗면 + key·(면·L). 창밖은 그림자를 안 받고 안 던진다.
const ENV = {
  day: {
    clear: "#E4ECEF",
    sky: [[4.2, "#E3F0F6"], [11, "#8FC4E8"]],
    sun: null, stars: null,
    bld: ["#AEBBC6", "#C2CDD6", "#9FB0BF"], win: "#E9F2F8", winLit: null, litFrac: 0, avia: null,
    hill: "#9FB3A9", hillFar: "#B9C8C4",
    river: "#6FA6C6", riverHi: "#CFE6F2", riverGlint: null, riverLights: null,
    deck: "#C8CDD1", struct: "#8E98A1", bridgeLed: null, bridgeLamp: null,
    park: ["#86B36F", "#A3C687"], path: "#E2D9C4", parkLamp: null,
    // 디오라마 v2(ui-v1 §9-2 ③): 반구광 낮추고(1.1–1.3) 방향광 올린다(2.2–2.6) — 창살 그림자가 바닥에 줄무늬로. 세기는 셔츠 대비 실측으로 정했다
    // shadowIntensity(light.shadow.intensity) — 그림자 속에도 해의 몫을 조금 남긴다. 1.0 이면 제 그림자 속 셔츠 대비가 2.38(낮)로 미달 → 0.7 에서 2.52–3.34
    light: { hemiSky: "#EEF6FF", hemiGround: "#D9C4A3", hemi: 1.3, sun: "#FFF4E2", sunI: 2.4, sunDir: [-0.25, 1.0, -0.6], shadowIntensity: 0.7 },   // 해: 창 쪽(뒤) 높이(약 57°)
    ground: "#EDE3D6", groundShadow: 0.22, groundPool: null,  // 바탕면(방이 놓인 면) · 그 위 그림자 세기 · 밤 웅덩이
    groundShadowTint: "#5A4634",                              // 임시 — 따뜻한 바탕엔 검정보다 짙은 갈색 그림자가 어울린다
    pendant: null, pendantI: 0,                                                                                           // 낮: 꺼짐(갓만)
    lamp: "#FFE9CC", lampHaloA: 0.32, lampPoolA: 0,             // 책상 스탠드(ui-v1 §10-2 ④): 낮엔 갓 안만 살짝 · 웅덩이 없음
    // ↓ 임시(표에 없음)
    haze: "#E3F0F6", hazeK: 0.62, moon: null,
    bank: "#C2BDB2", road: "#A1A7AD", cityGround: "#BAC3CA", farPark: "#A3BE92", trunk: "#7C6A58",
    cloud: "#FFFFFF", cloudShade: "#D5E2EE", riverHiA: 0.55, reflA: 0.16,
    car: ["#F2F2F0", "#3A3F46", "#9AA3AD", "#C9473F", "#3C6FB0"],
    out: { amb: 0.84, top: 0.2, key: 0.1, L: [-0.45, 0.8, 0.4] },
    glassWin: "#D6EBF2", glassWinA: 0.2, poolA: 0,
  },
  sunset: {
    clear: "#EBD3C2",
    sky: [[4.0, "#F6C17E"], [6.6, "#D9847A"], [13, "#3E4E86"]],
    sun: "#FFE0A6", stars: null,
    bld: ["#5B5573", "#6E6680", "#5B5573"], win: null, winLit: ["#FFD58A"], litFrac: 0.3, avia: null,
    hill: "#6B5E78", hillFar: null,
    river: "#B07F96", riverHi: null, riverGlint: "#FFC98A", riverLights: null,
    deck: "#6E6474", struct: "#6E6474", bridgeLed: "#FFE2A8", bridgeLamp: "#FFE2A8",
    park: ["#5F7352"], path: null, parkLamp: null,
    // 노을은 낮은 해(약 22°)가 바닥을 약하게 비춰 유휴(흐림) 셔츠 대비가 먼저 무너진다 — 방향광을 범위 끝(2.6)·그림자 0.5 에서 유휴 2.21 · 꺼진 러그 2.69 · 켜짐 3.06
    // 노을: 따뜻한 해 / 차가운 그늘 — 반구광 하늘을 라벤더로, 해는 옅은 주황(design §9-3: 주황 한 톤으로 뭉쳐 러그 6색이 주황 얼룩이 됐다)
    // 그림자 세기 0.5 → 0.35: 라벤더 하늘로 바꾸자 노을 「유휴+꺼진 러그」가 2.16(기준 2.2 미달). 해 세기를 낮추면 더 나빠졌다
    // (2.4 → 2.12 · 2.2 → 2.08), 범위(방향 2.2–2.6) 안 지렛대는 그림자 세기 — 0.35 에서 2.26 · 꺼진 러그 2.86 · 기본 3.25(실측 11-06)
    // 코너 v3: 그림자 0.35 → 0.3 — 러그(짙은 테두리) 대신 카펫 타일(테두리 없음)이 되자 「유휴 + 꺼진 타일(테라코타)」이 2.19 로 2.2 아래(실측). 0.3 에서 2.23
    light: { hemiSky: "#E6D6EC", hemiGround: "#C9A783", hemi: 1.3, sun: "#FFC48E", sunI: 2.6, sunDir: [-0.45, 0.42, -0.95], shadowIntensity: 0.3 }, // 창 쪽 낮게 — 방 깊숙이 긴 그림자
    ground: "#F0CDB4", groundShadow: 0.30, groundPool: null, groundShadowTint: "#5A3A30",
    groundThin: 0.18,                                         // 바탕면 그림자 가장자리 부드럽게 하는 원판 반경(m) — 낮은 해라 그림자 윤곽 계단이 길게 늘어 조금 넓게
    pendant: "#FFD9A6", pendantI: 0.6,
    lamp: "#FFD9A6", lampHaloA: 0.7, lampPoolA: 0.32,
    // ↓ 임시
    haze: "#F2B88A", hazeK: 0.5, moon: null,
    bank: "#7A6A72", road: "#6A5F6E", cityGround: "#6F6478", farPark: "#66705A", trunk: "#4E4448",
    cloud: "#F7C6A8", cloudShade: "#9C7D96", riverHiA: 0.35, reflA: 0.42,
    car: ["#FFE6B8", "#FFD08A", "#FF8A6E"],
    out: { amb: 0.86, top: 0.1, key: 0.16, L: [-0.75, 0.35, 0.55] },
    glassWin: "#F6D9C4", glassWinA: 0.18, poolA: 0.6,
  },
  night: {
    clear: "#0C1324",
    sky: [[4.2, "#1B2747"], [11, "#070E22"]],
    sun: null, stars: "#CFD8F0",
    bld: ["#121A2E", "#18223A", "#121A2E"], win: null, winLit: ["#FFD27A", "#CFE2FF"], litFrac: 0.45, avia: "#FF5A4E",
    hill: "#0F1729", hillFar: null,
    river: "#0D1830", riverHi: null, riverGlint: null, riverLights: ["#FFCF7A", "#9CC3FF"],
    deck: "#1A2235", struct: "#1A2235", bridgeLed: "#8FD3FF", bridgeLamp: "#FFC86E",
    park: ["#0F1B17"], path: null, parkLamp: "#FFD9A0",
    light: { hemiSky: "#FFE6CC", hemiGround: "#B49270", hemi: 1.3, sun: "#FFD9AE", sunI: 2.2, sunDir: [0.12, 1.0, 0.18], shadowIntensity: 0.7 },  // 펜던트 대표광, 위에서
    ground: "#121829", groundShadow: 0, groundPool: "#FFD9A6", groundPoolA: 0.18, groundShadowTint: "#000000",   // 밤: 그림자 없음 · 방 앞 실내 불빛 웅덩이
    pendant: "#FFD08A", pendantI: 1.0,
    lamp: "#FFD9A6", lampHaloA: 0.85, lampPoolA: 0.5,
    // ↓ 임시
    haze: "#1B2747", hazeK: 0.4, moon: "#E8ECF4",
    bank: "#141C2C", road: "#161D2E", cityGround: "#141B2D", farPark: "#0E1820", trunk: "#0E1512",
    cloud: "#1E2A48", cloudShade: "#141D36", riverHiA: 0.12, reflA: 0.85,
    car: ["#FFF3D6", "#FF5A4E"],
    out: { amb: 1.0, top: 0.06, key: 0.0, L: [0, 1, 0] },
    glassWin: "#1B2747", glassWinA: 0.14, poolA: 1.0,
  },
};
const TODS = ["day", "sunset", "night"];
const CEIL_H = 3.0;  // 천장 높이(통창·기둥·펜던트 줄이 닿는 곳). 그리지는 않는다 — 잘라 본 단면이다

// ── 치수 (1 단위 ≈ 1 m, 2등신 반) ────────────────────────────────────
const HIP = 0.33;          // 선 자세 엉덩이 관절 높이
const SIT_HIP = 0.29;      // 앉은 자세 엉덩이 관절 높이 (의자·소파·회의 의자 공통)
const SEAT_H = 0.24;       // 앉는 면 높이
const DESK_H = 0.48;       // 책상·회의 탁자 윗면
const THIGH = 0.15, SHIN = 0.18;
const NECK_Y = 0.37;       // 엉덩이 → 목 (상체 기준)
const SH_X = 0.185, SH_Y = 0.27, UARM = 0.12, HAND_D = 0.115;
const WALK_A = 0.48;       // 다리 흔들림 진폭(rad)
const STRIDE = 2 * 2 * (THIGH + SHIN) * Math.sin(WALK_A); // 한 주기 이동 거리 ≈ 0.61 m
const DESK_SEAT_Z = -0.46; // 책상 원점 기준 앉는 자리
const DESK_REST = [0.30, DESK_H, 0.34]; // 손이 바쁠 때 손 소품을 내려놓는 자리(사람 기준, 왼편 = 카메라 쪽)
const MON_Z = 0.16, MON_H = 0.22, MON_Y = DESK_H + 0.035 + MON_H / 2; // 모니터 화면 중심(책상 기준)
const DESK_FOOT_D = 0.99;  // 책상+의자 바닥 상자 깊이(실측, rig 의 Box3) — 배치가 이 값으로 줄 간격을 잡는다
// 책상 스탠드 받침 · 갓 입(책상 기준). 상판 위 높이 ≈ 0.36
const LAMP = [0.42, DESK_H, 0.13], LAMP_SHADE = [0.37, DESK_H + 0.31, 0.06];
// 바탕면 그림자(ui-v1 §11-5): 판 가장자리에서 [그대로인 거리, 0 이 되는 거리](m) · 가장자리 부드럽게 하는 원판 반경(m, 낮 기본) ·
// 창 줄 깊이(m, 판 뒤끝에서 — 이 안에 선 물체 = 창틀·창가 기둥의 그림자는 바탕면이 안 받는다)
const SHADOW_FADE = [1.0, 4.0], SHADOW_THIN = 0.12, WIN_BAND = 0.8;
// 밤 불빛 웅덩이는 판 앞끝에서 이 거리(m) 안(ui-v1 §11-5 ⓓ — 쌓기 배치에서 캔버스 아랫변에 안 잘리게)
const POOL_REACH = 1.2;
// 카메라 가정(바닥 모듈 GEO.AZ/EL 과 같은 값). 창밖 구도는 이 각도에서 화면 띠를 채우게 깊이를 정한다 — 직교라 원근이 없다
const CAM_AZ = 12 * Math.PI / 180, CAM_EL = 40 * Math.PI / 180;

export function buildModels(THREE, opts) {
  opts = opts || {};
  const theme = opts.theme === "dark" ? "dark" : "light";
  const REDUCE = !!opts.reduceMotion;
  const TH = THEMES[theme];
  const S = shared(THREE);

  // ── 공용 도구: 정점 색 부품 → 한 덩어리 ─────────────────────────
  function part(geo, color, pos, scl, rot) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.deleteAttribute("uv");
    if (rot && rot.isQuaternion) S._q.copy(rot);
    else { S._e.set(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0); S._q.setFromEuler(S._e); }
    if (scl == null) S._s.set(1, 1, 1); else if (typeof scl === "number") S._s.set(scl, scl, scl); else S._s.set(scl[0], scl[1], scl[2]);
    S._p.set(pos ? pos[0] : 0, pos ? pos[1] : 0, pos ? pos[2] : 0);
    S._m.compose(S._p, S._q, S._s);
    g.applyMatrix4(S._m);
    const pa = g.attributes.position.array, n = pa.length / 3, col = new Float32Array(n * 3);
    const fn = typeof color === "function";
    if (!fn) S._c.set(color);
    for (let i = 0; i < n; i += 3) {
      if (fn) S._c.set(color((pa[i * 3] + pa[i * 3 + 3] + pa[i * 3 + 6]) / 3, (pa[i * 3 + 1] + pa[i * 3 + 4] + pa[i * 3 + 7]) / 3, (pa[i * 3 + 2] + pa[i * 3 + 5] + pa[i * 3 + 8]) / 3));
      for (let k = 0; k < 3; k++) { const o = (i + k) * 3; col[o] = S._c.r; col[o + 1] = S._c.g; col[o + 2] = S._c.b; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }
  // a → b 막대
  function stick(a, b, r, color, seg) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / L, dy / L, dz / L));
    return part(seg === 4 ? S.P.c4 : seg === 8 ? S.P.c8 : S.P.c6, color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [r, L, r], q);
  }
  function merge(parts) {
    let total = 0;
    for (const g of parts) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count; g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    out.setAttribute("color", new THREE.BufferAttribute(col, 3));
    out.computeBoundingBox(); out.computeBoundingSphere();
    return out;
  }
  function cached(key, make) {
    let g = S.geo.get(key);
    if (!g) { g = make(); S.geo.set(key, g); }
    return g;
  }
  function mesh(geo, mat, parent, pos, scl, rot) {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    if (scl != null) { if (typeof scl === "number") m.scale.setScalar(scl); else m.scale.set(scl[0], scl[1], scl[2]); }
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = true; m.receiveShadow = false;
    if (parent) parent.add(m);
    return m;
  }
  function group(parent, x, y, z) { const g = new THREE.Group(); g.position.set(x || 0, y || 0, z || 0); if (parent) parent.add(g); return g; }

  // ── 재질 ────────────────────────────────────────────────────────
  function mat(hex) {
    const k = "L" + String(hex).toLowerCase();
    let m = S.mat.get(k);
    if (!m) { m = new THREE.MeshLambertMaterial({ color: hex, flatShading: true }); m.name = k; S.mat.set(k, m); }
    return m;
  }
  function vcMat(dim) {
    const k = dim ? "vcD:" + theme : "vc";
    let m = S.mat.get(k);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      if (dim) { m.color.setScalar(TH.dimMul); m.emissive.setScalar(TH.dimEmi); }
      m.name = k; S.mat.set(k, m);
    }
    return m;
  }
  function texMat(key, tex, dim) {
    const k = "T" + (dim ? "D:" + theme + ":" : ":") + key;
    let m = S.mat.get(k);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.5 });
      if (dim) { m.color.setScalar(TH.dimMul); m.emissive.setScalar(TH.dimEmi); }
      m.name = k; S.mat.set(k, m);
    }
    return m;
  }
  function basic(key, hex, extra) {
    let m = S.mat.get(key);
    if (!m) { m = new THREE.MeshBasicMaterial(Object.assign({ color: hex, toneMapped: false }, extra || {})); m.name = key; S.mat.set(key, m); }
    return m;
  }
  const HIDDEN = basic("hidden", 0xffffff, { visible: false });

  // ── 캔버스 질감 ──────────────────────────────────────────────────
  function canvas(w, h) {
    if (typeof document !== "undefined") { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
    return new OffscreenCanvas(w, h);
  }
  function texFrom(cv) { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
  function glowTex() {
    let t = S.tex.get("glow");
    if (t) return t;
    const cv = canvas(64, 64), x = cv.getContext("2d"), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.45, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    t = texFrom(cv); S.tex.set("glow", t);
    return t;
  }
  // 「2」 배지 — 글리프가 아니라 획(rig §4: 외부 활자 없는 지면에서도 성립)
  function badgeTex() {
    const key = "badge2:" + theme;
    let t = S.tex.get(key);
    if (t) return t;
    const cv = canvas(128, 128), x = cv.getContext("2d");
    x.fillStyle = "#FFFFFF"; x.beginPath(); x.arc(64, 64, 63, 0, TAU); x.fill();
    x.lineWidth = 7; x.strokeStyle = "#2B2F3A"; x.beginPath(); x.arc(64, 64, 58, 0, TAU); x.stroke();
    x.lineCap = "round"; x.lineJoin = "round"; x.lineWidth = 17; x.strokeStyle = "#23262E";
    x.beginPath(); x.moveTo(40, 46); x.quadraticCurveTo(48, 26, 66, 27); x.quadraticCurveTo(88, 29, 86, 48);
    x.quadraticCurveTo(85, 60, 70, 72); x.lineTo(42, 96); x.lineTo(89, 96); x.stroke();
    t = texFrom(cv); S.tex.set(key, t);
    return t;
  }
  // 모노그램 판 — 라틴 2글자. 원형 배지와 모양으로도 갈리게 둥근 네모 이름표 꼴
  function monoTex(text, roleHex) {
    const key = "mono:" + text + ":" + roleHex;
    let t = S.tex.get(key);
    if (t) return t;
    const cv = canvas(160, 96), x = cv.getContext("2d");
    const rr = (px, py, w, h, r) => { x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r); x.arcTo(px + w, py + h, px, py + h, r); x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath(); };
    x.clearRect(0, 0, 160, 96);
    rr(1, 1, 158, 94, 22); x.fillStyle = roleHex; x.fill();
    rr(9, 9, 142, 78, 15); x.fillStyle = "#FFFFFF"; x.fill();
    x.fillStyle = "#1F2228"; x.textAlign = "center"; x.textBaseline = "middle";
    x.font = "800 62px system-ui, 'Segoe UI', Arial, sans-serif";
    x.fillText(text, 80, 51, 128);
    t = texFrom(cv); S.tex.set(key, t);
    return t;
  }

  // ════ 사람 ══════════════════════════════════════════════════════
  const hairStyleOf = (k, p) => {
    let s = (k + p) % 5; // k=p 대각선에서도 5종이 고루 나온다(2k mod 5)
    if (p === P.BERET || p === P.CAP) s = s === 1 ? 1 : 0; // 모자 쓴 사람은 짧은 머리·단발만(똥머리·삐침·앞머리가 모자를 뚫는다)
    return s;
  };
  const hairColorOf = (k, p) => TH.hair[(2 * k + 3 * p) % 6];

  // 상체(셔츠·바지 허리·가슴 소품) — 엉덩이 관절 기준
  function torsoGeo(shirt, prop) {
    return cached(`torso|${theme}|${shirt}|${prop}`, () => {
      const parts = [];
      const prof = [[0, -0.05], [0.13, -0.05], [0.18, -0.02], [0.2, 0.035], [0.207, 0.1], [0.2, 0.17], [0.186, 0.24], [0.162, 0.295], [0.125, 0.34], [0.07, 0.372], [0, 0.383]];
      const lathe = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 10, Math.PI / 10);
      parts.push(part(lathe, (cx, cy) => (cy < 0.03 ? TH.pants : shirt), [0, 0, 0], [1, 1, 0.82]));
      lathe.dispose();
      const fz = 0.152, ey = 0.235, tilt = -0.25; // 가슴 앞면
      if (prop === P.TIE) {
        // 흰 깃 두 쪽 + 짙은 매듭·넓은 날 — 흰 깃이 테두리가 되어 어느 역할색 위에서도 「넥타이」로 읽힌다(rig 의 --room 채움을 3D 에선 깃이 맡는다)
        const collar = "#FFFFFF", tie = "#2A2E38";
        parts.push(part(S.P.box, collar, [0.058, 0.342, 0.1], [0.12, 0.05, 0.06], [-0.5, 0.3, -0.55]));
        parts.push(part(S.P.box, collar, [-0.058, 0.342, 0.1], [0.12, 0.05, 0.06], [-0.5, -0.3, 0.55]));
        parts.push(part(S.P.box, tie, [0, 0.316, 0.128], [0.075, 0.056, 0.04], [-0.35, 0, 0]));
        // 날은 4각 기둥(위 0.036 / 아래 0.066)을 납작하게 → 마름모 단면
        const blade = new THREE.CylinderGeometry(0.045, 0.085, 0.2, 4);
        parts.push(part(blade, tie, [0, 0.2, 0.17], [1, 1, 0.3], [-0.2, Math.PI / 4, 0]));
        blade.dispose();
        const tip = new THREE.ConeGeometry(0.085, 0.07, 4);
        parts.push(part(tip, tie, [0, 0.067, 0.196], [1, 1, 0.3], [Math.PI - 0.2, Math.PI / 4, 0]));
        tip.dispose();
      } else if (prop === P.CHART) {
        // 흰 막대 셋 + 바닥선, 등에도 같은 무늬(뒤돌아도 보이게)
        for (const side of [1, -1]) {
          const z = side * (fz + 0.008), rx = side * tilt;
          const bars = [[-0.058, 0.075], [0, 0.125], [0.058, 0.055]];
          for (const [bx, bh] of bars) parts.push(part(S.P.box, "#FFFFFF", [bx, 0.18 + bh / 2, z], [0.044, bh, 0.026], [rx, 0, 0]));
          parts.push(part(S.P.box, "#FFFFFF", [0, 0.177, z + side * 0.006], [0.17, 0.014, 0.024], [rx, 0, 0]));
        }
      }
      return merge(parts);
    });
  }

  // 머리 덩어리(피부·귀·입·볼·머리카락·머리/얼굴 소품) — 목 관절 기준, 머리 중심 (0, 0.23, 0)
  function headGeo(style, hairHex, prop) {
    return cached(`head|${theme}|${style}|${hairHex}|${prop}`, () => {
      const parts = [], C = 0.23, ink = TH.ink;
      parts.push(part(S.P.ico2, SKIN, [0, C, 0], [0.29, 0.27, 0.275]));
      for (const sx of [1, -1]) parts.push(part(S.P.s64, SKIN, [sx * 0.286, C - 0.02, 0.0], [0.05, 0.066, 0.045]));
      parts.push(part(S.P.s64, "#7A3E32", [0, C - 0.112, 0.25], [0.036, 0.014, 0.016]));             // 입
      for (const sx of [1, -1]) parts.push(part(S.P.s64, "#F2A49A", [sx * 0.165, C - 0.08, 0.207], [0.046, 0.024, 0.014], [0, sx * 0.62, 0])); // 볼
      // 머리카락: 뒤로 기운 반구 모자(이마는 드러난다) + 스타일별 덧붙임
      const cap = new THREE.SphereGeometry(1, 14, 7, 0, TAU, 0, 1.7);
      parts.push(part(cap, hairHex, [0, C + 0.013, -0.008], [0.307, 0.29, 0.297], [-0.5, 0, 0]));
      cap.dispose();
      if (style === 1) { // 단발: 귀 덮는 옆머리
        for (const sx of [1, -1]) parts.push(part(S.P.ico1, hairHex, [sx * 0.262, C - 0.07, 0.0], [0.075, 0.15, 0.16]));
      } else if (style === 2) { // 똥머리
        parts.push(part(S.P.ico1, hairHex, [0, C + 0.27, -0.12], 0.095));
      } else if (style === 3) { // 삐침 머리
        const cone = new THREE.ConeGeometry(0.045, 0.16, 5);
        parts.push(part(cone, hairHex, [0.03, C + 0.33, 0.03], 1, [0.35, 0, -0.35]));
        parts.push(part(cone, hairHex, [-0.06, C + 0.31, -0.02], 0.8, [0.1, 0, 0.45]));
        cone.dispose();
      } else if (style === 4) { // 옆으로 넘긴 앞머리
        parts.push(part(S.P.ico1, hairHex, [-0.085, C + 0.15, 0.18], [0.19, 0.07, 0.12], [0.35, 0, -0.38]));
      }
      if (prop === P.GLASSES) {
        // 굵은 둥근 테 + 옅은 알(눈동자는 알 앞에 그대로) + 다리(옆·위에서도 보인다)
        const ring = new THREE.TorusGeometry(0.074, 0.024, 4, 14);
        const lensG = new THREE.CircleGeometry(0.07, 14);
        for (const sx of [1, -1]) {
          parts.push(part(ring, TH.frame, [sx * 0.098, C - 0.02, 0.262], 1, [0, sx * 0.24, 0]));
          parts.push(part(lensG, TH.lens, [sx * 0.098, C - 0.02, 0.256], 1, [0, sx * 0.24, 0]));
          parts.push(stick([sx * 0.17, C - 0.01, 0.24], [sx * 0.29, C + 0.01, 0.02], 0.016, TH.frame, 4));
        }
        parts.push(part(S.P.box, TH.frame, [0, C - 0.01, 0.282], [0.06, 0.022, 0.02]));
        ring.dispose(); lensG.dispose();
      } else if (prop === P.HEADSET) {
        // 머리띠 반원 + 큰 귀 컵 + 입 앞까지 오는 마이크 막대, 끝은 밝은 공
        // 색은 테마 무관 고정: 밝은 띠(짙은 머리 위에서 보인다) + 짙은 컵·밝은 바깥 판 + 청록 마이크 끝
        // → 띠·컵이 한 색이던 판은 다크에서 흰 모자, 라이트에서 머리카락에 묻혔다
        const hs = "#30343D", plate = "#D4D9E0", bandC = "#C3C9D2";
        const band = new THREE.TorusGeometry(0.318, 0.036, 5, 14, Math.PI);
        parts.push(part(band, bandC, [0, C + 0.0, -0.01], 1, [-0.12, 0, 0]));
        band.dispose();
        for (const sx of [1, -1]) {
          parts.push(part(S.P.c12, hs, [sx * 0.302, C - 0.025, 0.0], [0.115, 0.08, 0.115], [0, 0, Math.PI / 2]));
          parts.push(part(S.P.c12, plate, [sx * 0.35, C - 0.025, 0.0], [0.09, 0.024, 0.09], [0, 0, Math.PI / 2]));
        }
        parts.push(stick([0.33, C - 0.07, 0.05], [0.15, C - 0.135, 0.255], 0.019, hs, 6));
        parts.push(part(S.P.ico1, "#3FC7A2", [0.14, C - 0.137, 0.268], 0.05));
      } else if (prop === P.BERET) {
        // 넓고 납작한 원반이 오른쪽(-X)으로 처진다 + 꼭지
        parts.push(part(S.P.ico1, ink, [-0.035, C + 0.25, -0.02], [0.36, 0.085, 0.35], [-0.12, 0, 0.3]));
        parts.push(part(S.P.c6, ink, [-0.005, C + 0.345, -0.03], [0.022, 0.06, 0.022], [-0.12, 0, 0.3]));
      } else if (prop === P.CAP) {
        // 둥근 정수리 + 왼쪽 앞(+X, 카메라 쪽)으로 튀어나온 긴 챙 — 눈은 안 가린다
        // 베레모와 명도를 뒤집는다(라이트: 크림 정수리 + 짙은 챙 / 다크: 짙은 정수리 + 크림 챙) — 개관에서 둘이 같은 덩어리로 안 읽히게
        const capC = theme === "dark" ? "#353A45" : "#F1ECE2", brimC = theme === "dark" ? "#ECE6DA" : "#2E3240";
        // 정수리는 눈썹선(C+0.09) 위에 앉고, 챙은 왼쪽 옆(yaw 1.05)으로 — 40° 위 카메라에서 눈을 안 가린다
        const dome = new THREE.SphereGeometry(1, 12, 5, 0, TAU, 0, Math.PI / 2);
        parts.push(part(dome, capC, [0, C + 0.085, -0.01], [0.318, 0.27, 0.315], [-0.12, 0, 0]));
        dome.dispose();
        const by = 1.05;
        const brim = new THREE.CylinderGeometry(1, 1, 1, 12, 1, false, -Math.PI / 2, Math.PI);
        parts.push(part(brim, brimC, [0.29 * Math.sin(by), C + 0.1, 0.29 * Math.cos(by) - 0.01], [0.24, 0.026, 0.25], [-0.25, by, 0]));
        brim.dispose();
        parts.push(part(S.P.c12, brimC, [0, C + 0.09, -0.01], [0.322, 0.03, 0.318], [-0.12, 0, 0])); // 띠
        parts.push(part(S.P.ico0, brimC, [0, C + 0.36, -0.045], 0.036));
      }
      return merge(parts);
    });
  }
  function eyesGeo() {
    return cached("eyes", () => {
      const parts = [];
      for (const sx of [1, -1]) {
        parts.push(part(S.P.s86, "#2A2326", [sx * 0.1, 0, 0], [0.043, 0.057, 0.024]));
        parts.push(part(S.P.s64, "#FFFFFF", [sx * 0.1 - 0.014, 0.02, 0.02], 0.014));
      }
      return merge(parts);
    });
  }
  function upperArmGeo(shirt) {
    return cached(`uarm|${shirt}`, () => {
      const cap = new THREE.CapsuleGeometry(0.06, 0.075, 2, 7);
      const g = merge([part(cap, shirt, [0, -0.055, 0])]);
      cap.dispose(); return g;
    });
  }
  function foreArmGeo() {
    return cached("farm", () => {
      const cap = new THREE.CapsuleGeometry(0.048, 0.05, 2, 6);
      const g = merge([part(cap, SKIN, [0, -0.045, 0]), part(S.P.s86, SKIN, [0, -HAND_D, 0.005], 0.06)]);
      cap.dispose(); return g;
    });
  }
  function thighGeo() {
    return cached(`thigh|${theme}`, () => {
      const cap = new THREE.CapsuleGeometry(0.074, 0.08, 2, 7);
      const g = merge([part(cap, TH.pants, [0, -0.07, 0])]);
      cap.dispose(); return g;
    });
  }
  function shinGeo() {
    return cached(`shin|${theme}`, () => {
      const cap = new THREE.CapsuleGeometry(0.063, 0.05, 2, 7);
      const g = merge([part(cap, TH.pants, [0, -0.065, 0]), part(S.P.s86, TH.shoe, [0, -0.132, 0.032], [0.078, 0.05, 0.11])]);
      cap.dispose(); return g;
    });
  }
  // 손 소품 — 소품 원점 기준(손에 쥘 때 carry, 내려놓을 때 rest 변환을 따로 둔다)
  function handPropGeo(prop) {
    return cached(`hand|${theme}|${prop}`, () => {
      const p = [];
      if (prop === P.CLIP) {
        p.push(part(S.P.box, TH.clipBoard, [0, 0, 0], [0.205, 0.27, 0.018]));
        p.push(part(S.P.box, "#FFFFFF", [0, -0.012, 0.011], [0.17, 0.215, 0.006]));
        p.push(part(S.P.box, TH.clip, [0, 0.128, 0.016], [0.085, 0.04, 0.03]));
        for (let i = 0; i < 3; i++) p.push(part(S.P.box, "#8A919C", [-0.012, 0.05 - i * 0.05, 0.016], [i === 2 ? 0.08 : 0.12, 0.014, 0.004]));
      } else if (prop === P.LAPTOP) {
        // 사용자는 -Z 쪽. 경첩은 +Z 가장자리, 화면은 -Z 를 본다
        p.push(part(S.P.box, TH.laptop, [0, 0.009, 0], [0.3, 0.018, 0.21]));
        p.push(part(S.P.box, "#4A505B", [0, 0.0185, -0.02], [0.26, 0.003, 0.11]));
        const hz = 0.105, a = 0.26, L = 0.2;
        p.push(part(S.P.box, TH.laptop, [0, 0.018 + Math.cos(a) * L / 2, hz + Math.sin(a) * L / 2], [0.3, L, 0.014], [a, 0, 0]));
        p.push(part(S.P.box, TH.laptopScr, [0, 0.018 + Math.cos(a) * L / 2 - 0.002, hz + Math.sin(a) * L / 2 - 0.009], [0.26, L - 0.035, 0.004], [a, 0, 0]));
      } else if (prop === P.MAGNI) {
        // 손잡이(아래) + 굵은 테 + 옅은 알, 알은 +Z 를 본다
        p.push(stick([0, -0.03, 0], [0, 0.11, 0], 0.024, TH.wood2, 6));
        const ring = new THREE.TorusGeometry(0.1, 0.026, 5, 14);
        p.push(part(ring, TH.frame, [0, 0.215, 0]));
        ring.dispose();
        p.push(part(S.P.c16, "#CFE8F5", [0, 0.215, 0], [0.092, 0.012, 0.092], [Math.PI / 2, 0, 0]));
        p.push(part(S.P.s64, "#FFFFFF", [-0.035, 0.25, 0.01], [0.022, 0.022, 0.006]));
      } else if (prop === P.MUG) {
        // 바닥이 원점. 손잡이는 +X(카메라 쪽)
        p.push(part(S.P.c12, TH.mug, [0, 0.062, 0], [0.068, 0.124, 0.068]));
        p.push(part(S.P.c12, TH.coffee, [0, 0.125, 0], [0.056, 0.004, 0.056]));
        p.push(part(S.P.c12, theme === "dark" ? "#C9CED6" : "#B9C0CA", [0, 0.085, 0], [0.0705, 0.026, 0.0705]));
        const h = new THREE.TorusGeometry(0.038, 0.014, 4, 10, Math.PI);
        p.push(part(h, TH.mug, [0.066, 0.065, 0], 1, [0, 0, -Math.PI / 2]));
        h.dispose();
      } else if (prop === P.CASE) {
        // 바닥이 원점, 두께는 X(옆으로 들고 다닌다). 손잡이 위, 걸쇠·띠는 +X 면
        p.push(part(S.P.box, TH.case, [0, 0.12, 0], [0.095, 0.24, 0.33]));
        p.push(part(S.P.box, TH.caseDark, [0, 0.245, 0], [0.1, 0.012, 0.335]));
        p.push(part(S.P.box, TH.caseDark, [0, 0.27, -0.055], [0.03, 0.05, 0.022]));
        p.push(part(S.P.box, TH.caseDark, [0, 0.27, 0.055], [0.03, 0.05, 0.022]));
        p.push(part(S.P.box, TH.caseDark, [0, 0.295, 0], [0.03, 0.022, 0.13]));
        for (const z of [-0.09, 0.09]) p.push(part(S.P.box, TH.gold, [0.05, 0.215, z], [0.012, 0.035, 0.04]));
      }
      return merge(p);
    });
  }
  // 소품마다 쥐는 꼴(carry: 손 중심 기준, 몸통 기준 바로 세운 틀)과 내려놓는 꼴(rest: 놓는 자리 기준)
  // s: 과장 배율(개관 30–40 px 에서 읽히게)
  const PROP_POSE = {
    [P.CLIP]: { s: 1.25, carry: [[0.06, 0.08, 0.09], [-0.12, 0.3, 0]], rest: [[0.02, 0.012, 0], [-Math.PI / 2, 0, 0.3]] },
    [P.LAPTOP]: { s: 1.2, carry: [[0.05, 0.02, 0.08], [0, -1.15, 0]], rest: [[0.06, 0, 0.02], [0, -0.4, 0]] },
    [P.MAGNI]: { s: 1.25, carry: [[0.02, 0.0, 0.08], [0, 0.25, 0.12]], rest: [[0, 0.033, 0], [-Math.PI / 2, 0, 0.7]] },
    [P.MUG]: { s: 1.5, carry: [[-0.01, -0.07, 0.095], [0, 0, 0]], rest: [[0, 0, 0], [0, 0, 0]] },
    [P.CASE]: { s: 1.15, carry: [[0.04, -0.34, 0.0], [0, 0, 0]], rest: [[0.14, 0.056, 0], [0, 0.25, Math.PI / 2]] },
  };
  function bookGeo() {
    return cached(`book|${theme}`, () => {
      const p = [];
      for (const sx of [1, -1]) {
        p.push(part(S.P.box, TH.bookCover, [sx * 0.07, -0.004, 0], [0.145, 0.012, 0.2], [0, 0, -sx * 0.22]));
        p.push(part(S.P.box, TH.page, [sx * 0.066, 0.006, 0], [0.13, 0.012, 0.185], [0, 0, -sx * 0.22]));
      }
      for (let i = 0; i < 3; i++) p.push(part(S.P.box, "#9AA0A8", [0.07, 0.02 - i * 0.0, -0.05 + i * 0.045], [0.09, 0.004, 0.01], [0, 0, -0.22]));
      return merge(p);
    });
  }
  function hitGeo() { return cached("hit", () => new THREE.BoxGeometry(0.62, 1, 0.5)); }

  function person(look) {
    look = look || {};
    const k = slot10(look.palette_slot);
    const prop = clampProp(look.prop_slot);
    const guest = !!look.guest;
    const shirt = guest ? GUEST_HEX[theme] : ROLE_HEX[theme][k - 1];
    const style = hairStyleOf(k, prop), hairHex = hairColorOf(k, prop);
    const handProp = HAND_PROPS.indexOf(prop) >= 0;
    const vc = vcMat(false), vcD = vcMat(true);
    const meshes = [];
    const M = (geo, parent, pos, scl, rot) => { const m = mesh(geo, vc, parent, pos, scl, rot); m.userData.matN = vc; m.userData.matD = vcD; meshes.push(m); return m; };

    const root = new THREE.Group(); root.name = "person";
    const pelvis = group(root, 0, HIP, 0);
    const upper = group(pelvis);
    M(torsoGeo(shirt, prop), upper);
    // 가슴 판(배지·모노그램) — 앞뒤 두 장
    if (prop === P.BADGE2 || prop === P.MONO) {
      let tex, key, geo;
      if (prop === P.BADGE2) { tex = badgeTex(); key = "badge2:" + theme; geo = cached("disc", () => new THREE.CircleGeometry(0.105, 18)); }
      else {
        const txt = monoText(look.monogram);
        tex = monoTex(txt, shirt); key = "mono:" + txt + ":" + shirt; geo = cached("plate", () => new THREE.PlaneGeometry(0.27, 0.162));
      }
      const mN = texMat(key, tex, false), mD = texMat(key, tex, true);
      for (const side of [1, -1]) {
        const e = mesh(geo, mN, upper, [0, 0.25, side * 0.158], 1, side > 0 ? [-0.25, 0, 0] : [0.25, Math.PI, 0]);
        e.userData.matN = mN; e.userData.matD = mD; meshes.push(e);
      }
    }
    const headG = group(upper, 0, NECK_Y, 0);
    const headGeom = headGeo(style, hairHex, prop);
    M(headGeom, headG);
    const eyes = M(eyesGeo(), headG, [0, 0.21, 0.252]);
    eyes.castShadow = false;
    // 팔: 어깨 → 팔꿈치 → 손(소품 받침)
    function arm(sx) {
      const sh = group(upper, sx * SH_X, SH_Y, 0);
      M(upperArmGeo(shirt), sh);
      const el = group(sh, 0, -UARM, 0);
      M(foreArmGeo(), el);
      const hold = group(el, 0, -HAND_D, 0);
      return { sh, el, hold };
    }
    const AL = arm(1), AR = arm(-1);
    function leg(sx) {
      const hip = group(pelvis, sx * 0.09, 0, 0);
      M(thighGeo(), hip);
      const knee = group(hip, 0, -THIGH, 0);
      M(shinGeo(), knee);
      return { hip, knee };
    }
    const LL = leg(1), LR = leg(-1);
    // 손 소품·책
    let propMesh = null;
    if (handProp) propMesh = M(handPropGeo(prop), AL.hold);
    const restG = group(root);
    const bookG = group(AR.hold, 0.07, 0.04, 0.08);
    bookG.scale.setScalar(1.15);
    const book = M(bookGeo(), bookG);
    book.visible = false;
    // 클릭 상자(그리지 않는다, 광선만 맞는다)
    const hit = new THREE.Mesh(hitGeo(), HIDDEN);
    hit.castShadow = false; hit.userData.rig = null;
    root.add(hit);

    const headTopLocal = headGeom.boundingBox.max.y;
    const st = {
      pose: "stand", act: "none", dim: false, table: true, rest: DESK_REST.slice(), speed: 1.0,
      t: 0, ph: ((k * 0.37 + prop * 0.61 + (guest ? 0.29 : 0)) % 1) * 5.0, dead: false,
    };

    function placeProp() {
      if (!propMesh) return;
      const sitBusy = st.pose === "sit" && (st.act === "type" || (st.table && (prop === P.LAPTOP || prop === P.CASE)));
      const pp = PROP_POSE[prop];
      propMesh.scale.setScalar(pp.s);
      if (sitBusy) {
        restG.position.set(st.rest[0], st.rest[1], st.rest[2]);
        restG.add(propMesh);
        propMesh.position.set(pp.rest[0][0], pp.rest[0][1], pp.rest[0][2]);
        propMesh.rotation.set(pp.rest[1][0], pp.rest[1][1], pp.rest[1][2]);
      } else {
        AL.hold.add(propMesh);
        propMesh.position.set(pp.carry[0][0], pp.carry[0][1], pp.carry[0][2]);
        propMesh.rotation.set(pp.carry[1][0], pp.carry[1][1], pp.carry[1][2]);
      }
    }
    function placeHit() {
      if (st.pose === "sit") { hit.position.set(0, 0.25 + 0.48, 0.04); hit.scale.set(1, 0.96, 1); }
      else { hit.position.set(0, 0.63, 0); hit.scale.set(1, 1.26, 1); }
    }

    function setPose(p, seat) {
      st.pose = p === "sit" || p === "walk" ? p : "stand";
      if (st.pose === "sit") {
        st.table = !(seat && seat.table === false);
        const r = seat && seat.rest;
        if (r) { st.rest[0] = r[0]; st.rest[1] = r[1]; st.rest[2] = r[2]; }
        else if (!st.table) { st.rest[0] = 0.25; st.rest[1] = SEAT_H; st.rest[2] = 0.02; }
        else { st.rest[0] = DESK_REST[0]; st.rest[1] = DESK_REST[1]; st.rest[2] = DESK_REST[2]; }
      }
      placeProp(); placeHit(); update(0);
    }
    function setAct(a) {
      st.act = a === "type" || a === "read" || a === "run" || a === "wait" ? a : "none";
      book.visible = st.act === "read";
      placeProp(); update(0);
    }
    function setDim(on) {
      on = !!on;
      if (on === st.dim) return;
      st.dim = on;
      for (const m of meshes) m.material = on ? m.userData.matD : m.userData.matN;
    }
    function setWalkSpeed(v) { st.speed = v > 0 ? v : 1.0; }

    function ease(x) { return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x); }
    function update(dt) {
      if (st.dead) return;
      if (dt > 0) st.t += dt;
      const T = REDUCE ? 0 : st.t + st.ph;
      const pose = st.pose, act = st.act;
      let y = pose === "sit" ? SIT_HIP : HIP;
      let lean = 0, sway = 0, hx = -0.13, hy = 0, hz = 0, shY = 0, wave = 0;
      let hipL = 0, hipR = 0, kneeL = 0, kneeR = 0;
      let lx = 0.05, lz = 0.13, le = -0.12, rx = 0.05, rz = -0.13, re = -0.12;
      let bookTilt = 0;
      const breathe = Math.sin(T * TAU / 3.6);

      if (pose === "walk") {
        const ph = T * TAU * (st.speed / STRIDE);
        const s = Math.sin(ph), c = Math.cos(ph);
        hipL = WALK_A * s; hipR = -WALK_A * s;
        kneeL = 0.75 * Math.max(0, Math.sin(ph - 0.9)); kneeR = 0.75 * Math.max(0, -Math.sin(ph - 0.9));
        lx = -0.55 * s; rx = 0.55 * s; le = -0.3; re = -0.3;
        y += 0.025 * (Math.abs(c) - 0.5);
        lean = 0.06; sway = 0.035 * s; hx = -0.05; hz = -0.02 * s;
      } else if (pose === "sit") {
        hipL = hipR = -1.5; kneeL = kneeR = 1.42;
        if (st.table) { lx = rx = -1.15; le = re = -0.32; lz = 0.12; rz = -0.12; }   // 팔뚝을 책상 위에
        else { lx = rx = -0.62; le = re = -0.7; lz = 0.12; rz = -0.12; }              // 무릎 위
        lean = 0.03 + 0.008 * breathe;
      } else {
        lean = 0.006 * breathe; sway = 0.01 * Math.sin(T * TAU / 5.3);
        lz = 0.13 + 0.02 * breathe; rz = -lz;
      }

      if (act === "type") {
        if (pose === "sit") {
          lx = rx = -1.2; le = -0.36 + 0.09 * Math.sin(T * 15); re = -0.36 + 0.09 * Math.sin(T * 15 + 2.4);
          lz = 0.1; rz = -0.1; lean = 0.07; hx = -0.06;
        } else { rx = -1.1; re = -0.4 + 0.09 * Math.sin(T * 15); }
      } else if (act === "read") {
        rx = pose === "sit" && st.table ? -1.0 : -0.85; re = -0.62; rz = -0.02;
        hx = -0.02 + 0.02 * Math.sin(T * TAU / 2.8); bookTilt = 0.06 * Math.sin(T * TAU / 2.8);
      } else if (act === "run") {
        // 턱 괴고 화면을 기다린다: 오른손은 턱, 몸은 살짝 뒤로, 2.4초 주기 끄덕임(rig §4-1 실행 = 절반 속도)
        rx = -1.38; rz = 0.42; re = -1.18;
        lean = pose === "sit" ? -0.03 : 0; hx = -0.12 + 0.06 * Math.max(0, Math.sin(T * TAU / 2.4)); hz = 0.06;
      } else if (act === "wait") {
        // 사람을 기다린다: 4.2초마다 왼팔(카메라 쪽)을 높이 들어 흔들고, 내리면 두리번
        const u = (T % 4.2) / 4.2;
        const kup = u < 0.08 ? ease(u / 0.08) : u < 0.4 ? 1 : u < 0.48 ? 1 - ease((u - 0.4) / 0.08) : 0;
        // 팔이 짧아(2등신) 머리 위로는 못 간다 → 머리 윤곽 밖(어깨 옆 위 45°)으로 들고, 아래팔을 화면 평면에서 좌우로 흔든다
        lz = lz + kup * (2.2 - lz); lx = lx * (1 - kup) - 0.3 * kup; le = le * (1 - kup) - 0.15 * kup;
        wave = kup * (0.5 + 0.45 * Math.sin(T * TAU * 2.2));
        shY = 0.05 * kup;
        if (kup === 0) { const w = (u - 0.48) / 0.52; hy = 0.55 * Math.sin(w * TAU); hz = 0.04 * Math.sin(w * TAU); }
        else { hz = -0.08 * kup; }
        if (pose !== "sit") y += 0.012 * Math.abs(Math.sin(T * TAU * 1.1)) * kup;
      }

      pelvis.position.y = y;
      upper.rotation.set(lean, 0, sway);
      upper.scale.y = 1 + 0.01 * breathe;
      headG.rotation.set(hx, hy, hz);
      AL.sh.position.y = SH_Y + shY;
      AL.sh.rotation.set(lx, 0, lz); AL.el.rotation.set(le, 0, wave);
      AR.sh.rotation.set(rx, 0, rz); AR.el.rotation.x = re;
      // 손 받침은 몸통 기준으로 바로 세운다(근사: 같은 축끼리 되돌림)
      AL.hold.rotation.set(-(lean + lx + le), 0, -(lz + sway + wave));
      AR.hold.rotation.set(-(lean + rx + re) - 0.22 + bookTilt, 0, -(rz + sway));
      LL.hip.rotation.x = hipL; LL.knee.rotation.x = kneeL;
      LR.hip.rotation.x = hipR; LR.knee.rotation.x = kneeR;
      const b = (T * 0.97 + st.ph * 1.7) % 4.3;
      eyes.scale.y = b < 0.11 ? 0.18 : 1;
    }

    function dispose() {
      st.dead = true;
      root.removeFromParent();
      root.clear();
      meshes.length = 0;
    }

    const rig = {
      root, headTop: HIP + NECK_Y + headTopLocal, pickables: [hit],
      setPose, setAct, setDim, update, dispose, setWalkSpeed,
      look: { palette_slot: k, prop_slot: prop, guest, shirt },
    };
    hit.userData.rig = rig;
    root.userData.rig = rig;
    placeProp(); placeHit(); update(0);
    return rig;
  }

  // ════ 책상 ══════════════════════════════════════════════════════
  // 원점 = 책상 가운데 바닥. 앉는 사람은 -Z 쪽(seat), 모니터 뒷면이 +Z(카메라 쪽)를 본다.
  // 2판(riverview): 밝은 오픈 오피스 — 오크 상판 + 옆 띠, 흰 썰매 다리, 흰 가림판, 슬레이트 의자, 작은 화분 하나.
  // 치수·자리(seat)·화면 자리(MON_*)는 1판 그대로 — 배치(발자국 1.0 × 0.99)와 앉는 자세가 이 값에 기댄다.
  function deskGeo() {
    return cached(`desk4|${theme}`, () => {
      const p = [], I = INTERIOR;
      // 책상 스탠드(코너 v3, ui-v1 §10-2 ④ — 포드 위 펜던트 대신). 앉은 사람의 왼편 먼 구석(+x · +z): 방위 12°·고도 40°/58° 화면에서
      // 갓이 머리 오른쪽 아래·화면(모니터) 오른쪽에 와서 둘 다 안 가린다(투영 계산: 갓 화면 x 0.33–0.48, 머리 −0.19–0.39 · 화면 −0.26–0.19).
      // 마주 앉은 섬의 반대쪽 책상에선 스탠드가 사람 뒤라 사람이 스탠드를 가린다(그 반대는 없다)
      {
        const bx = LAMP[0], bz = LAMP[2], sx = LAMP_SHADE[0], sy = LAMP_SHADE[1], sz = LAMP_SHADE[2];
        p.push(part(S.P.c12, I.lampArm, [bx, DESK_H + 0.008, bz], [0.05, 0.016, 0.05]));                  // 받침
        p.push(stick([bx, DESK_H + 0.014, bz], [bx + 0.01, DESK_H + 0.235, bz + 0.05], 0.011, I.lampArm, 6)); // 아래 팔
        p.push(stick([bx + 0.01, DESK_H + 0.235, bz + 0.05], [sx + 0.02, sy + 0.035, sz + 0.02], 0.009, I.lampArm, 6)); // 위 팔
        p.push(part(S.P.s64, I.lampArm, [bx + 0.01, DESK_H + 0.235, bz + 0.05], 0.014));                   // 관절
        const cone = new THREE.ConeGeometry(1, 1, 12, 1, true);
        p.push(part(cone, I.lampShade, [sx, sy, sz], [0.076, 0.1, 0.076], [0.5, 0, -0.55]));             // 갓(아래가 열림, 입이 책상 가운데·사람 쪽(−x·−z)으로 숙임)
        cone.dispose();
      }
      // 3판(ui-v1 §9-2 ⑥ 책상 섬): 따뜻한 흰 상판 + 원목 모서리(원목 판 위에 흰 면을 살짝 들여 얹어 둘레에 원목 띠가 보이게)
      p.push(part(S.P.box, I.deskTop, [0, DESK_H - 0.0185, 0], [1.0, 0.033, 0.56]));
      p.push(part(S.P.box, I.deskWhite, [0, DESK_H - 0.0015, 0], [0.976, 0.003, 0.536]));
      p.push(part(S.P.box, I.deskSide, [0, DESK_H - 0.0375, 0], [0.99, 0.006, 0.55]));            // 상판 밑 그림자 띠(옆에서 두께가 읽히게)
      // 펠트 칸막이(높이 0.25, 먼 쪽 가장자리 = 의자 반대편). 섬에서 마주 앉으면 두 책상 사이 가운데 줄이 된다.
      // 깊이 상자는 상판 끝(z 0.28)을 안 넘는다 — 발자국 1.000 × 0.986 그대로. 40° 직교라 칸막이 뒤(먼 쪽) 앉은 사람은 화면에서 칸막이보다 위에 온다
      p.push(part(S.P.box, I.felt, [0, DESK_H + 0.125, 0.262], [0.98, 0.25, 0.034]));
      p.push(part(S.P.box, mulHex(I.felt, 0.9), [0, DESK_H + 0.251, 0.262], [0.98, 0.006, 0.036]));   // 윗선(펠트 가장자리)
      // 썰매 다리: 양옆 ㄷ자(세움 둘 + 바닥 가로대) — 네 기둥보다 가볍고 「요즘 사무실」로 읽힌다
      for (const x of [-0.46, 0.46]) {
        for (const z of [-0.24, 0.24]) p.push(part(S.P.box, I.deskLeg, [x, (DESK_H - 0.035) / 2, z], [0.035, DESK_H - 0.035, 0.035]));
        p.push(part(S.P.box, I.deskLeg, [x, 0.012, 0], [0.04, 0.024, 0.52]));
      }
      p.push(part(S.P.box, I.deskLeg, [0, 0.33, 0.255], [0.9, 0.2, 0.016]));                // 앞 가림판(카메라 쪽) — 늘어진 다리를 가린다
      // 작은 화분 — 사람 오른편 먼 구석(손 소품 내려놓는 자리 DESK_REST 는 반대편이라 안 겹친다)
      p.push(part(S.P.c8, I.potWhite, [-0.41, DESK_H + 0.035, 0.19], [0.045, 0.07, 0.045]));
      p.push(part(S.P.ico0, I.leaf[2], [-0.41, DESK_H + 0.105, 0.19], [0.06, 0.065, 0.06]));
      p.push(part(S.P.ico0, I.leaf[0], [-0.385, DESK_H + 0.14, 0.2], [0.035, 0.05, 0.035], [0.3, 0.5, 0.2]));
      // 모니터는 낮고(윗변 0.735) 앉은 사람에게서 멀다(사람 기준 z 0.62) — 40° 카메라에서 가슴 소품이 모니터 윗변 위로 나온다
      p.push(part(S.P.box, TH.monitor, [0, DESK_H + 0.006, MON_Z + 0.01], [0.17, 0.012, 0.11]));       // 받침
      p.push(part(S.P.box, TH.monitor, [0, DESK_H + 0.024, MON_Z + 0.032], [0.04, 0.04, 0.022]));      // 목
      p.push(part(S.P.box, TH.monitor, [0, MON_Y - 0.005, MON_Z + 0.028], [0.36, 0.15, 0.036]));       // 뒤 껍데기(둘레에 화면 빛 테두리가 남는다)
      p.push(part(S.P.box, TH.track, [0, MON_Y + MON_H / 2 + 0.004, MON_Z], [0.43, 0.008, 0.042]));   // 진행 막대 홈
      p.push(part(S.P.box, TH.key, [0, DESK_H + 0.009, -0.2], [0.34, 0.018, 0.1]));          // 키보드
      for (let r = 0; r < 3; r++) p.push(part(S.P.box, TH.keyDark, [0, DESK_H + 0.0185, -0.228 + r * 0.028], [0.3, 0.002, 0.012]));
      p.push(part(S.P.s86, TH.key, [-0.28, DESK_H + 0.008, -0.17], [0.03, 0.016, 0.045]));   // 마우스(오른손 쪽)
      // 의자: 앉는 면 위 = SEAT_H, 등받이는 엉덩이 뒤
      // 의자 색은 셔츠 뒤 배경이다 — 정체성 10색 어느 것과도 색상이 안 겹치는 중간 명도 슬레이트(임시, INTERIOR.chair)
      const cz = DESK_SEAT_Z, CH = INTERIOR.chair, CD = INTERIOR.chairDark;
      p.push(part(S.P.box, CH, [0, SEAT_H - 0.025, cz - 0.01], [0.4, 0.05, 0.37]));
      p.push(part(S.P.box, CH, [0, 0.415, cz - 0.215], [0.38, 0.22, 0.045], [-0.08, 0, 0]));
      p.push(part(S.P.box, CD, [0, 0.27, cz - 0.215], [0.05, 0.1, 0.03]));
      p.push(part(S.P.c6, CD, [0, 0.11, cz], [0.026, 0.18, 0.026]));
      for (const a of [0.4, 0.4 + Math.PI / 2.5, 0.4 + 2 * Math.PI / 2.5, 0.4 + 3 * Math.PI / 2.5, 0.4 + 4 * Math.PI / 2.5]) {
        p.push(part(S.P.box, CD, [Math.sin(a) * 0.11, 0.02, cz + Math.cos(a) * 0.11], [0.03, 0.025, 0.22], [0, a, 0]));
      }
      return merge(p);
    });
  }
  const SCREEN = {
    off: { scr: "#1A1D23", led: "#2A2E35", glow: null },
    idle: { scr: "#3E5274", led: "#E7A43F", glow: "#33507E", glowO: 0.5 },
    work: { scr: "#E4F2FF", led: "#E4F2FF", glow: "#A8D2FF", glowO: 0.75 },
    run: { scr: "#7FF0CC", led: "#5BE3B4", glow: "#4FE0B0", glowO: 0.8 },
  };
  const RUN_LO = new THREE.Color("#1E6E5C"), RUN_HI = new THREE.Color("#8BF5D3");
  function screenMat(state) { return basic("scr:" + state, SCREEN[state].scr); }
  function ledMat(state) { return basic("led:" + state, SCREEN[state].led); }
  function glowMat(state) {
    const s = SCREEN[state];
    return basic("glow:" + state + ":" + theme, s.glow || "#000000", {
      map: glowTex(), transparent: true, opacity: (s.glowO || 0) * (theme === "dark" ? 1 : 0.7), depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
  }
  function pulse(now) { return REDUCE ? 0.65 : 0.5 + 0.5 * Math.sin(now * TAU / 2400); }
  // 실행 중 재질 맥박(2.4초) — 공유 재질이라 실행 책상 전부가 같은 박자로 숨쉰다
  function runTick() {
    const k = pulse(performance.now());
    const sm = screenMat("run"), gm = glowMat("run");
    sm.color.copy(RUN_LO).lerp(RUN_HI, k);
    gm.opacity = (0.3 + 0.6 * k) * (theme === "dark" ? 1 : 0.7);
  }
  function desk() {
    const root = new THREE.Group(); root.name = "desk";
    const body = mesh(deskGeo(), vcMat(false), root); body.receiveShadow = true;
    const screen = mesh(S.P.box, screenMat("off"), root, [0, MON_Y, MON_Z], [0.46, MON_H, 0.026]); screen.receiveShadow = false;
    const halo = mesh(cached("plane", () => new THREE.PlaneGeometry(1, 1)), glowMat("work"), root, [0, MON_Y + 0.01, MON_Z - 0.02], [0.8, 0.46, 1]);
    const spill = mesh(cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), glowMat("work"), root, [0, DESK_H + 0.003, 0.0], [1.0, 1, 0.55]);
    const led = mesh(S.P.box, ledMat("off"), root, [0.165, MON_Y + 0.05, MON_Z + 0.049], [0.045, 0.045, 0.012]);
    const bar = mesh(cached("barL", () => new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0)), basic("bar", "#8BF5D3"), root, [-0.215, MON_Y + MON_H / 2 + 0.02, MON_Z], [0.43, 0.03, 0.046]);
    // 스탠드 빛(코너 v3) — 갓 입의 번짐(카메라를 보는 판) + 상판 위 작은 웅덩이. 켜짐 = 그 자리 사람이 작업 중(화면 work·run).
    // 재질은 공유 — 시간대가 정한다(낮: 갓 안만 살짝 · 노을·밤: 따뜻한 빛 #FFD9A6 + 웅덩이). 둘 다 상판 범위 안이라 바닥 상자 1.000 × 0.986 그대로
    const lampHalo = faceCam(mesh(cached("plane", () => new THREE.PlaneGeometry(1, 1)), lampHaloMat(), root, [LAMP_SHADE[0] - 0.016, LAMP_SHADE[1] - 0.04, LAMP_SHADE[2] - 0.016], [0.26, 0.26, 1]));
    const lampPool = mesh(cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), lampPoolMat(), root, [0.26, DESK_H + 0.005, -0.03], [0.42, 1, 0.36]);
    for (const m of [halo, spill, led, bar, lampHalo, lampPool]) { m.castShadow = false; m.receiveShadow = false; }
    halo.renderOrder = spill.renderOrder = lampPool.renderOrder = 2; lampHalo.renderOrder = 3;
    root.userData.phase = 0; // 진행 막대 출발점(0..1). 결정적 — 부르는 쪽이 책상마다 엇갈리게 하려면 이 값을 민다
    let state = "off";
    screen.onBeforeRender = function () { if (state === "run") runTick(); };
    bar.onBeforeRender = function () {
      const f = REDUCE ? 0.6 : ((performance.now() / 3200 + root.userData.phase) % 1);
      bar.scale.x = 0.43 * Math.max(0.03, f);
      bar.updateMatrix();
      bar.matrixWorld.multiplyMatrices(root.matrixWorld, bar.matrix);
    };
    function setScreen(s) {
      state = SCREEN[s] ? s : "off";
      screen.material = screenMat(state);
      led.material = ledMat(state);
      halo.visible = spill.visible = state !== "off";
      if (state !== "off") halo.material = spill.material = glowMat(state);
      led.visible = state !== "run";
      bar.visible = state === "run";
      lampHalo.visible = lampPool.visible = state === "work" || state === "run";   // idle·off = 스탠드 꺼짐
    }
    setScreen("off");
    root.userData.footprint = { w: 1.0, d: DESK_FOOT_D };
    return { root, seat: { x: 0, z: DESK_SEAT_Z, ry: 0, table: true, rest: DESK_REST.slice() }, setScreen };
  }

  // ════ 회의 탁자 ═════════════════════════════════════════════════
  // 두 사람이 탁자를 사이에 두고 마주 본다. 방위 12° 카메라에 뒤통수만 보이지 않게 양쪽 다 +Z 쪽으로 40° 튼다(무대식 「열어 앉기」).
  function meetTable(pairs) {
    pairs = pairs === 2 ? 2 : 1;
    const root = new THREE.Group(); root.name = "meetTable";
    const seats = [];
    const geo = cached(`meet|${theme}|${pairs}`, () => {
      const p = [];
      const stool = (x, z) => {
        p.push(part(S.P.c12, TH.chair, [x, SEAT_H - 0.025, z], [0.18, 0.05, 0.18]));
        p.push(part(S.P.c6, TH.chairDark, [x, (SEAT_H - 0.05) / 2, z], [0.025, SEAT_H - 0.05, 0.025]));
        p.push(part(S.P.c12, TH.chairDark, [x, 0.012, z], [0.13, 0.024, 0.13]));
      };
      if (pairs === 1) {
        p.push(part(S.P.c16, TH.desk, [0, DESK_H - 0.0175, 0], [0.5, 0.035, 0.5]));
        p.push(part(S.P.c16, TH.deskSide, [0, DESK_H - 0.045, 0], [0.47, 0.02, 0.47]));
        p.push(part(S.P.c8, TH.metal, [0, (DESK_H - 0.035) / 2, 0], [0.045, DESK_H - 0.035, 0.045]));
        p.push(part(S.P.c12, TH.metal, [0, 0.012, 0], [0.24, 0.024, 0.24]));
      } else {
        p.push(part(S.P.box, TH.desk, [0, DESK_H - 0.0175, 0], [1.0, 0.035, 1.5]));
        for (const x of [-0.44, 0.44]) for (const z of [-0.68, 0.68]) p.push(part(S.P.box, TH.metal, [x, (DESK_H - 0.035) / 2, z], [0.035, DESK_H - 0.035, 0.035]));
      }
      for (const s of meetSeats(pairs)) stool(s.x, s.z);
      return merge(p);
    });
    const m = mesh(geo, vcMat(false), root); m.receiveShadow = true;
    for (const s of meetSeats(pairs)) seats.push(s);
    return { root, seats };
  }
  function meetSeats(pairs) {
    const out = [];
    if (pairs === 1) {
      const a = 50 * Math.PI / 180, d = 0.7;
      out.push({ x: -d * Math.sin(a), z: -d * Math.cos(a), ry: a, table: true, rest: [0.30, DESK_H, 0.36] });
      out.push({ x: d * Math.sin(a), z: -d * Math.cos(a), ry: -a, table: true, rest: [0.0, DESK_H, 0.42] });
    } else {
      const a = 50 * Math.PI / 180;
      for (const z of [-0.38, 0.38]) {
        out.push({ x: -0.74, z, ry: a, table: true, rest: [0.30, DESK_H, 0.36] });
        out.push({ x: 0.74, z, ry: -a, table: true, rest: [0.0, DESK_H, 0.42] });
      }
    }
    return out;
  }

  // ════ 소파 ══════════════════════════════════════════════════════
  function sofa(n) {
    n = Math.max(1, Math.min(6, Math.round(n) || 1));
    const SP = 0.52, W = n * SP + 0.26;
    const root = new THREE.Group(); root.name = "sofa";
    const xs = []; for (let i = 0; i < n; i++) xs.push((i - (n - 1) / 2) * SP);
    const geo = cached(`sofa|${theme}|${n}`, () => {
      const p = [];
      p.push(part(S.P.box, TH.sofa, [0, 0.11, -0.06], [W, 0.16, 0.42]));                       // 받침
      p.push(part(S.P.box, TH.sofa, [0, 0.37, -0.25], [W, 0.36, 0.13]));                       // 등
      for (const sx of [-1, 1]) p.push(part(S.P.box, TH.sofa, [sx * (W / 2 - 0.065), 0.27, -0.06], [0.13, 0.34, 0.44])); // 팔걸이
      for (const x of xs) {
        p.push(part(S.P.box, TH.sofaCush, [x, SEAT_H - 0.035, -0.035], [SP - 0.03, 0.07, 0.33]));
        p.push(part(S.P.box, TH.sofaCush, [x, 0.4, -0.19], [SP - 0.04, 0.24, 0.06], [-0.1, 0, 0]));
      }
      for (const sx of [-1, 1]) for (const z of [-0.24, 0.12]) p.push(part(S.P.box, TH.foot, [sx * (W / 2 - 0.06), 0.015, z], [0.05, 0.03, 0.05]));
      return merge(p);
    });
    const m = mesh(geo, vcMat(false), root); m.receiveShadow = true;
    return { root, seats: xs.map(x => ({ x, z: 0, ry: 0, table: false, rest: [0.25, SEAT_H, 0.02] })) };
  }

  // ════ 방 꾸밈 ═══════════════════════════════════════════════════
  function prop1(name, key, build) {
    const m = mesh(cached(key, build), vcMat(false), null);
    m.receiveShadow = true; m.name = name;
    const g = new THREE.Group(); g.name = name; g.add(m);
    return g;
  }
  function plant() {
    return prop1("plant", `plant|${theme}`, () => {
      const p = [];
      p.push(part(new THREE.CylinderGeometry(0.15, 0.11, 0.26, 8), TH.pot, [0, 0.13, 0]));
      p.push(part(S.P.c8, TH.potRim, [0, 0.265, 0], [0.165, 0.045, 0.165]));
      p.push(part(S.P.c8, TH.soil, [0, 0.287, 0], [0.135, 0.01, 0.135]));
      const L = TH.leaf;
      p.push(part(S.P.ico1, L[0], [0, 0.52, 0], [0.22, 0.24, 0.22]));
      p.push(part(S.P.ico1, L[1], [0.14, 0.42, 0.06], 0.15));
      p.push(part(S.P.ico1, L[2], [-0.12, 0.45, -0.05], 0.16));
      p.push(part(S.P.ico0, L[2], [0.03, 0.7, 0.02], 0.13));
      p.push(part(S.P.ico0, L[1], [-0.05, 0.6, 0.15], 0.1));
      return merge(p);
    });
  }
  function shelf() {
    return prop1("shelf", `shelf|${theme}`, () => {
      const p = [], W = 0.9, H = 0.95, D = 0.3;
      p.push(part(S.P.box, TH.shelfIn, [0, H / 2, -D / 2 + 0.01], [W, H, 0.02]));
      for (const sx of [-1, 1]) p.push(part(S.P.box, TH.shelf, [sx * (W / 2 - 0.015), H / 2, 0], [0.03, H, D]));
      for (const y of [0.015, 0.33, 0.64, H - 0.015]) p.push(part(S.P.box, TH.shelf, [0, y, 0], [W, 0.03, D]));
      const B = TH.books;
      let seq = 0;
      for (const y0 of [0.03, 0.345]) {
        let x = -W / 2 + 0.05;
        while (x < W / 2 - 0.12) {
          const w = 0.035 + ((seq * 7) % 4) * 0.008, h = 0.2 + ((seq * 5) % 5) * 0.018;
          p.push(part(S.P.box, B[seq % B.length], [x + w / 2, y0 + h / 2, 0.01], [w, h, 0.2], [0, 0, (seq % 6 === 5) ? 0.18 : 0]));
          x += w + 0.006; seq++;
        }
      }
      p.push(part(new THREE.CylinderGeometry(0.06, 0.05, 0.09, 8), TH.pot, [0.25, 0.7, 0.02]));
      p.push(part(S.P.ico1, TH.leaf[0], [0.25, 0.79, 0.02], 0.08));
      p.push(part(S.P.box, TH.case, [-0.18, 0.69, 0.02], [0.3, 0.05, 0.2]));
      return merge(p);
    });
  }
  function whiteboard() {
    return prop1("whiteboard", `wb|${theme}`, () => {
      const p = [], W = 1.15, Hc = 1.05;
      for (const sx of [-1, 1]) {
        p.push(part(S.P.box, TH.boardFrame, [sx * (W / 2 - 0.02), Hc / 2 + 0.05, 0], [0.035, Hc + 0.1, 0.035]));
        p.push(part(S.P.box, TH.boardFrame, [sx * (W / 2 - 0.02), 0.015, 0], [0.06, 0.03, 0.4]));
      }
      p.push(part(S.P.box, TH.boardFrame, [0, Hc, 0], [W, 0.72, 0.03]));
      p.push(part(S.P.box, TH.board, [0, Hc, 0.017], [W - 0.06, 0.66, 0.006]));
      p.push(part(S.P.box, TH.boardFrame, [0, Hc - 0.36, 0.04], [W * 0.7, 0.02, 0.05]));
      const Mk = TH.marker;
      p.push(part(S.P.box, Mk[0], [-0.25, Hc + 0.2, 0.022], [0.34, 0.025, 0.004]));
      p.push(part(S.P.box, Mk[0], [-0.29, Hc + 0.13, 0.022], [0.26, 0.018, 0.004]));
      for (let i = 0; i < 4; i++) p.push(part(S.P.box, Mk[1], [0.12 + i * 0.07, Hc - 0.12 + i * 0.045, 0.022], [0.045, 0.06 + i * 0.09, 0.004]));
      p.push(part(S.P.box, Mk[2], [-0.25, Hc - 0.04, 0.022], [0.18, 0.018, 0.004]));
      p.push(part(S.P.box, Mk[2], [-0.2, Hc - 0.1, 0.022], [0.28, 0.018, 0.004]));
      return merge(p);
    });
  }

  // ════ 환경 (riverview 2판) ═════════════════════════════════════
  // 실내 소품 = 정점 색 Lambert 하나(사람·책상과 같은 재질) — 빛은 lightsFor(tod) 가 준다.
  // 창밖 = 조명 없는 정점 색(MeshBasic) — 음영·대기 원근을 정점에 구워 두고 setTimeOfDay 때 한 번 다시 칠한다(프레임마다 아님).
  const I = INTERIOR;
  const fp = (o, w, d) => { o.userData.footprint = { w, d }; return o; };
  function envMat(key, make) { let m = S.mat.get(key); if (!m) { m = make(); m.name = key; S.mat.set(key, m); } return m; }
  const glassWinMat = () => envMat("env:glassWin", () => new THREE.MeshBasicMaterial({ color: ENV.day.glassWin, vertexColors: true, transparent: true, opacity: ENV.day.glassWinA * 2, depthWrite: false, side: THREE.DoubleSide }));
  const glassPanelMat = () => envMat("env:glassPanel", () => new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const bulbOnMat = () => envMat("env:bulbOn", () => new THREE.MeshLambertMaterial({ color: I.bulbOff }));
  const bulbOffMat = () => envMat("env:bulbOff", () => new THREE.MeshLambertMaterial({ color: I.bulbOff }));
  // 펜던트 몸(줄·갓·테)은 공유 정점 색 재질(vcMat)이 아니라 제 재질 — 낮엔 이 재질 하나를 visible=false 로 꺼서 펜던트 전부를 안 그린다
  // (그림자 패스도 재질 visible 을 본다 → 낮엔 그리기·그림자 둘 다 0)
  const pendantMat = () => envMat("env:pendantBody", () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  // 그림자만 드리는 대역 재질 — 본 패스에선 색·깊이를 안 쓴다(그리기 1회, 화면엔 아무것도). 그림자 패스는 제 깊이 재질을 쓰니 그대로 드린다
  const shadowOnlyMat = () => envMat("env:shadowOnly", () => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  // 단면(바닥 판·옆벽) — 따뜻한 흰 + 약한 자체 발광. 해가 창 뒤에서 오니 관찰자 쪽 단면(앞·오른쪽)은 늘 그늘이라
  // 회색·갈색으로 가라앉았다(첫 촬영 — 노을엔 짙은 갈색). 레퍼런스의 「두꺼운 흰 테두리」가 되려면 단면이 희게 남아야 한다
  const cutMat = () => envMat("env:cut", () => new THREE.MeshLambertMaterial({ color: INTERIOR.cut, emissive: INTERIOR.cut, emissiveIntensity: INTERIOR.cutGlow }));
  // 바깥 막 · 바탕면 — 색은 시간대 표 ground(= lightsFor().clear). 조명 없이 그 색 그대로 나와야 캔버스 바탕과 이음매가 안 보인다
  const matteMat = () => envMat("env:matte", () => new THREE.MeshBasicMaterial({ color: ENV.day.ground, side: THREE.DoubleSide, toneMapped: false }));
  // 바탕면 그림자(ui-v1 §11 QA 2차 5): ShadowMaterial 에 셋을 덧댄다 —
  //  ⓐ 판 가장자리에서 1.0 m 까지 그대로, 4.0 m 에서 0(선형). 노을 왼벽 그림자가 화면 아랫변까지 뻗던 「다리」를 끊는다
  //  ⓑ 창틀·창가 기둥의 그림자는 바탕면에 안 받는다(실내 바닥에선 햇살 줄무늬, 바탕면에선 「사다리」). 그림자 지도에 적힌 **가린 물체의 깊이**로
  //     그 물체의 월드 자리를 되짚어, 창 줄(z < 판 뒤끝 + 0.8)에 선 물체가 드린 그림자면 밝다고 본다 — 창틀·기둥만 골라 빼고,
  //     판·벽·가구처럼 넓은 그림자는 깎지 않는다(1차 시도: 해 방향 직각으로 ±r 표본 중 밝은 쪽 → 가로대·교차점·기둥 줄이 점선으로 남았다)
  //  ⓒ 가장자리를 부드럽게: 반경 r 원판 안 12 점(한 번씩 비교, PCF 없이)의 평균 — 책장 벽 그림자의 들쭉날쭉(책·선반 윤곽)과 DPR 2 계단을 편다
  //  ⓓ 세기는 이 판의 opacity(시간대 표 groundShadow)만 — 해의 shadow.intensity(실내 셔츠 대비용 0.3–0.7)를 곱하지 않는다.
  //     2판까진 곱해져서 바탕면 그림자가 표 값의 0.3–0.7 배(노을 .30 → .09)로 나갔다
  const GROUND_FRAG = [
    "varying vec3 vRvW;",
    "uniform vec4 uRvRoom; uniform vec2 uRvFade; uniform float uRvSoft; uniform float uRvWinZ; uniform mat4 uRvShadowInv;",
    "#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0",
    "uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];",
    "float rvLitAt( vec3 wp ) {",
    "  DirectionalLightShadow s = directionalLightShadows[ 0 ];",
    "  vec4 sc = directionalShadowMatrix[ 0 ] * vec4( wp + vec3( 0.0, s.shadowNormalBias, 0.0 ), 1.0 );",
    "  sc.xyz /= sc.w; sc.z += s.shadowBias;",
    "  if ( sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0 ) return 1.0;",
    "  float occ = unpackRGBAToDepth( textureLod( directionalShadowMap[ 0 ], sc.xy, 0.0 ) );",   // LOD 0 고정 — 고리 표본 반복문 안의 기울기 명령 경고(X3595)를 피한다(그림자 지도엔 밉이 없다)
    "  if ( sc.z <= occ ) return 1.0;",
    "  vec4 ow = uRvShadowInv * vec4( sc.xy, occ, 1.0 );",          // 가린 물체의 월드 자리(직교 그림자 행렬이라 역행렬로 바로)
    "  return ow.z / ow.w < uRvWinZ ? 1.0 : 0.0;",
    "}",
    "#else",
    "float rvLitAt( vec3 wp ) { return 1.0; }",
    "#endif",
    "float rvGroundShadow() {",
    "  vec2 p = vRvW.xz;",
    "  float dx = max( max( uRvRoom.x - p.x, p.x - uRvRoom.z ), 0.0 );",
    "  float dz = max( max( uRvRoom.y - p.y, p.y - uRvRoom.w ), 0.0 );",
    "  float fade = 1.0 - clamp( ( length( vec2( dx, dz ) ) - uRvFade.x ) / ( uRvFade.y - uRvFade.x ), 0.0, 1.0 );",
    "  if ( fade <= 0.0 ) return 0.0;",
    // 먼저 바깥 고리 넷(90°) — 넷 다 밝으면 그늘 가장자리에서 r 밖이라 끝(4 m 고리 대부분이 이 경우: 표본 4)
    "  float q = 0.0;",
    "  for ( int i = 0; i < 4; i ++ ) { float a = float( i ) * 1.5707963 + 0.7853982; q += rvLitAt( vRvW + vec3( cos( a ) * uRvSoft, 0.0, sin( a ) * uRvSoft ) ); }",
    "  if ( q > 3.5 ) return 0.0;",
    "  float acc = 0.0;",
    "  for ( int i = 0; i < 12; i ++ ) {",                        // 안쪽 고리 6(r/2) + 바깥 고리 6(r), 서로 30° 엇갈림
    "    float a = float( i ) * 1.0471976 + ( i < 6 ? 0.0 : 0.5235988 );",
    "    float rr = i < 6 ? 0.5 * uRvSoft : uRvSoft;",
    "    acc += rvLitAt( vRvW + vec3( cos( a ) * rr, 0.0, sin( a ) * rr ) );",
    "  }",
    "  return ( 1.0 - acc / 12.0 ) * fade;",
    "}",
  ].join("\n");
  const groundShadowMat = () => envMat("env:groundShadow", () => {
    const m = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.22, depthWrite: false });
    const U = m.userData.rv = {
      uRvRoom: { value: new THREE.Vector4(-1e4, -1e4, 1e4, 1e4) },     // 판 윤곽 x0, z0, x1, z1 — ground({room}) 이 넣는다
      uRvFade: { value: new THREE.Vector2(SHADOW_FADE[0], SHADOW_FADE[1]) },
      uRvSoft: { value: SHADOW_THIN },                                  // 가장자리 부드럽게 하는 원판 반경(m) — 시간대마다 envSetTod
      uRvWinZ: { value: -1e4 },                                         // 이 z 보다 뒤(창 줄)에 선 물체의 그림자는 안 받는다 — ground({room}) 이 넣는다
      uRvShadowInv: { value: new THREE.Matrix4() },                     // 해 그림자 행렬의 역 — 바탕면 판 onBeforeRender 가 매 판 넣는다
    };
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vRvW;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\n\tvRvW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <shadowmask_pars_fragment>", "#include <shadowmask_pars_fragment>\n" + GROUND_FRAG)
        .replace("gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );", "gl_FragColor = vec4( color, opacity * rvGroundShadow() );");
    };
    m.customProgramCacheKey = () => "rvGroundShadow1";
    return m;
  });
  const groundPoolMat = () => envMat("env:groundPool", () => new THREE.MeshBasicMaterial({ color: "#FFD9A6", map: glowTex(), transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  const addGlow = (key, hex) => envMat(key, () => new THREE.MeshBasicMaterial({ color: hex, map: glowTex(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  const haloMat = () => addGlow("env:halo", I.bulbLit);
  const lampHaloMat = () => addGlow("env:lampHalo", "#FFD9A6");
  const lampPoolMat = () => addGlow("env:lampPool", "#FFD9A6");
  const floorLampHaloMat = () => addGlow("env:floorLampHalo", "#FFD9A6");   // 브레이크 코너 플로어 스탠드(시간대만 따른다)
  const floorLampPoolMat = () => addGlow("env:floorLampPool", "#FFD9A6");
  const poolMat = () => addGlow("env:pool", I.bulbLit);
  const rugOffMat = () => envMat("env:rugOff", () => { const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }); m.color.setScalar(I.rugOffMul); return m; });
  // 카메라를 보는 판(빛 번짐) — 방위 → 고도 순으로 돌린다
  const faceCam = o => { o.rotation.set(-CAM_EL, CAM_AZ, 0, "YXZ"); return o; };

  // 실내 쪽 시간대 재질(통창 유리·펜던트 빛) — 공유 재질이라 한 번 바꾸면 이미 놓인 것 전부가 바뀐다
  function envSetTod(tod) {
    tod = TODS.indexOf(tod) >= 0 ? tod : "day";
    S.envTod = tod;
    const E = ENV[tod];
    const gw = glassWinMat(); gw.color.set(E.glassWin); gw.opacity = Math.min(1, E.glassWinA * 2);  // 판 정점 알파 .5 · 반사 줄 .75 → 판 실효 = glassWinA
    const on = bulbOnMat();
    if (E.pendant) { on.color.set(I.bulbLit); on.emissive.set(E.pendant); on.emissiveIntensity = E.pendantI; }
    else { on.color.set(I.bulbOff); on.emissive.setScalar(0); }
    const h = haloMat(), p = poolMat(), lit = !!E.pendant && E.pendantI > 0;
    h.color.set(E.pendant || "#000000"); h.opacity = lit ? 0.55 * E.pendantI : 0; h.visible = lit;
    p.color.set(E.pendant || "#000000"); p.opacity = lit ? 0.3 * E.poolA : 0; p.visible = lit && E.poolA > 0;
    // 낮: 펜던트를 아예 안 그린다(ui-v1 §2-3 #3 — 전부 꺼짐 = 모든 개체가 같은 값 = 배경). 노을·밤: 꺼진 것도 그린다(빛만 없다)
    const drawn = tod !== "day";
    pendantMat().visible = drawn; on.visible = drawn; bulbOffMat().visible = drawn;
    // 책상 스탠드 빛(코너 v3)
    const lh = lampHaloMat(), lp = lampPoolMat();
    lh.color.set(E.lamp || "#FFD9A6"); lh.opacity = E.lampHaloA || 0; lh.visible = lh.opacity > 0;
    lp.color.set(E.lamp || "#FFD9A6"); lp.opacity = E.lampPoolA || 0; lp.visible = lp.opacity > 0;
    // 브레이크 코너 플로어 스탠드 — 낮 꺼짐(갓만), 노을·밤 켜짐(책상 스탠드와 같은 색·세기 표)
    const fh = floorLampHaloMat(), fpl = floorLampPoolMat(), lampOn = tod !== "day";
    fh.color.set(E.lamp || "#FFD9A6"); fh.opacity = lampOn ? (E.lampHaloA || 0) : 0; fh.visible = lampOn && fh.opacity > 0;
    fpl.color.set(E.lamp || "#FFD9A6"); fpl.opacity = lampOn ? (E.lampPoolA || 0) * 0.8 : 0; fpl.visible = lampOn && fpl.opacity > 0;
    // 바탕면·바깥 막(ui-v1 §9-2 ②): 바탕 색 · 그림자 세기(낮 .22 · 노을 .30 · 밤 0) · 밤엔 방 앞 실내 불빛 웅덩이
    matteMat().color.set(E.ground);
    const gs = groundShadowMat(); gs.color.set(E.groundShadowTint || "#000000"); gs.opacity = E.groundShadow || 0; gs.visible = (E.groundShadow || 0) > 0;
    gs.userData.rv.uRvSoft.value = E.groundThin != null ? E.groundThin : SHADOW_THIN;   // 가장자리 부드럽게(노을은 그림자가 길게 늘어 계단이 커서 조금 넓게)
    const gp = groundPoolMat(); gp.color.set(E.groundPool || "#000000"); gp.opacity = E.groundPool ? (E.groundPoolA || 0.18) : 0; gp.visible = !!E.groundPool;
    return tod;
  }
  if (!S.envTod) envSetTod(todNow());

  // ── 바닥: 밝은 오크 마루 (판 하나 + 작은 캔버스 질감, 결은 x 방향) ──
  function plankTex() {
    let t = S.tex.get("planks");
    if (t) return t;
    const N = 512, cv = canvas(N, N), x = cv.getContext("2d"), R = rng(4242);
    const rows = 12, rh = N / rows;                       // 질감 한 장 = 2.4 m → 널 폭 0.2 m
    x.fillStyle = I.oak; x.fillRect(0, 0, N, N);
    for (let r = 0; r < rows; r++) {
      let px = -Math.floor(R() * 200);
      while (px < N) {
        const len = 170 + Math.floor(R() * 170);
        // 널마다 오크 ↔ 결 짙은 쪽 사이(대부분 밝은 쪽 — 셔츠 대비 2.52 는 #E6D2B2 기준이다)
        x.fillStyle = mixHex(I.oak, I.oakGrain, Math.pow(R(), 2.2) * 0.55);
        x.fillRect(px, r * rh, len, rh);
        x.globalAlpha = 0.18; x.fillStyle = I.oakGrain;
        for (let g = 0; g < 3; g++) x.fillRect(px + R() * len * 0.6, r * rh + 4 + R() * (rh - 8), len * (0.25 + R() * 0.35), 1);
        x.globalAlpha = 1; x.fillStyle = I.seam;
        x.fillRect(px, r * rh, 1, rh);                     // 끝 이음
        px += len;
      }
      x.fillStyle = I.seam; x.fillRect(0, r * rh, N, 1);   // 옆 이음
    }
    t = texFrom(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    S.tex.set("planks", t);
    return t;
  }
  function floor(o) {
    o = o || {};
    const w = +o.w || 30, d = +o.d || 20;
    const tex = plankTex().clone(); tex.repeat.set(w / 2.4, d / 2.4); tex.needsUpdate = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: tex }));
    m.receiveShadow = true; m.castShadow = false; m.name = "floor";
    m.geometry.userData.own = true;   // 부를 때마다 새로 만든 기하 — 바닥 모듈의 disposeTree 가 이 표시만 해제한다
    const g = new THREE.Group(); g.name = "floor"; g.add(m);
    g.userData.dispose = () => { m.geometry.dispose(); m.material.dispose(); tex.dispose(); };
    return fp(g, w, d);
  }

  // ── 정점 색 면 묶음(실내, 조명 받음) — 보이는 면만 쌓는다. 책 수백 권을 상자(12 삼각형)로 쌓으면 책장 벽 하나가 1.3만이 된다 ──
  function litBuf() {
    const pos = [], nrm = [], col = [], B = {};
    const tri = (a, b, c, nx, ny, nz) => { for (const v of [a, b, c]) { pos.push(v[0], v[1], v[2]); nrm.push(nx, ny, nz); col.push(_tc.r, _tc.g, _tc.b); } };
    B.face = (a, b, c, d, out, hex) => {
      _tc.set(hex);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (nx * out[0] + ny * out[1] + nz * out[2] < 0) { tri(a, c, b, -nx, -ny, -nz); tri(a, d, c, -nx, -ny, -nz); }
      else { tri(a, b, c, nx, ny, nz); tri(a, c, d, nx, ny, nz); }
    };
    // 바닥 가운데가 아니라 범위로: x0..x1 · y0..y1 · z0..z1. faces: t 위 · r +x · l −x · f +z · k −z
    B.box = (x0, x1, y0, y1, z0, z1, hex, faces) => {
      if (faces.includes("t")) B.face([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], hex);
      if (faces.includes("r")) B.face([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], hex);
      if (faces.includes("l")) B.face([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], hex);
      if (faces.includes("f")) B.face([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], hex);
      if (faces.includes("k")) B.face([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], hex);
    };
    B.build = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      return g;
    };
    return B;
  }

  // ── 바닥 판(디오라마 껍데기) — 윗면 = 오크 마루(floor 와 같은 판재 질감, y = 0), 아래로 두께 thickness 의 단면.
  //    단면 = 따뜻한 흰(벽과 한 재료) + 맨 위 얇은 원목 띠(마루 판 두께). 관찰자 쪽(앞 +z · 오른쪽 +x) 단면이 보인다.
  //    닫힌 상자라 바탕면에 방 그림자를 떨어뜨린다(윗면 판 하나로는 그림자 패스에서 뒷면이 잘려 안 드리운다). 원점 = 윗면 가운데 ──
  function slab(o) {
    o = o || {};
    const w = +o.w || 30, d = +o.d || 20, T = o.thickness != null ? Math.max(0.05, +o.thickness) : 0.35, LIP = 0.025;
    const g = floor({ w, d }); g.name = "slab";
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, T - LIP, d), cutMat());
    body.position.y = -LIP - (T - LIP) / 2; body.name = "slabCut";
    const lip = new THREE.Mesh(new THREE.BoxGeometry(w, LIP - 0.002, d), mat(I.oakGrain));
    lip.position.y = -0.002 - (LIP - 0.002) / 2; lip.name = "slabLip";
    for (const m of [body, lip]) { m.geometry.userData.own = true; m.castShadow = true; m.receiveShadow = true; g.add(m); }
    const fd = g.userData.dispose;
    g.userData.dispose = () => { fd && fd(); body.geometry.dispose(); lip.geometry.dispose(); };
    g.userData.thickness = T;
    return fp(g, w, d);
  }

  // ── 옆벽 + 바닥~천장 책장(ui-v1 §9-2 ①) — z 방향으로 len. 벽 몸(흰, 두께 thickness)은 x ∈ [−thickness, 0], 책장은 x ∈ [0, 0.32]
  //    (책장 앞면이 방 쪽 +x). 윗단 잘린 면은 흰 단면. 책 7색 · 액자 셋(추상 색면) · 걸이 화분 하나. 원점 = 벽 안쪽 면 · 길이 가운데 · 바닥.
  //    ⚠ 방위 12° 카메라에서 +x 면은 비스듬히(정면 대비 약 16%) 보인다 — 책은 등보다 **윗면**이 색을 낸다(40° 위에서 본다) ──
  function sideWall(o) {
    o = o || {};
    const len = Math.max(1, +o.len || 12), H = +o.height || CEIL_H, T = o.thickness != null ? +o.thickness : 0.3;
    const SD = 0.32, R = rng(Math.round(len * 100) + 5151), W = I.shelfWood, Wd = mulHex(I.shelfWood, 0.82), Wb = mulHex(I.shelfWood, 0.7);
    const g = new THREE.Group(); g.name = "sideWall";
    // 벽 몸 — 닫힌 상자(그림자를 드린다). 위 단면·앞 끝 단면은 흰색
    const body = new THREE.Mesh(new THREE.BoxGeometry(T, H, len), cutMat());
    body.position.set(-T / 2, H / 2, 0); body.castShadow = true; body.receiveShadow = true; body.geometry.userData.own = true; body.name = "wall";
    g.add(body);
    const B = litBuf(), z0 = -len / 2, z1 = len / 2;
    const bays = Math.max(1, Math.round(len / 0.9)), bw = len / bays, LV = 0.42, base = 0.07;
    const levels = Math.max(2, Math.floor((H - base - 0.08) / LV));
    const topY = base + levels * LV;
    B.box(0, 0.012, 0.02, topY, z0, z1, Wb, "r");                                   // 뒤판(벽에 붙은 판)
    B.box(0, SD, 0, base, z0, z1, Wd, "rf");                                        // 걸레받이
    // 선반 판 0.016 · 칸막이 0.02 — 끝에서 보면 판·칸막이 앞면이 화면을 덮어 책이 묻힌다(얇을수록 책이 산다)
    for (let l = 0; l <= levels; l++) B.box(0.012, SD, base + l * LV - 0.016, base + l * LV, z0, z1, W, "trf");   // 선반 판
    for (let b = 0; b <= bays; b++) { const zc = z0 + b * bw; B.box(0.012, SD, base, topY, Math.max(z0, zc - 0.01), Math.min(z1, zc + 0.01), W, "trf"); } // 칸막이
    // 칸 채우기 — 액자 칸 셋은 따로 정해 두고(가운데 높이), 나머지는 책 줄 · 눕힌 책 더미 · 상자 · 화병
    const ART = ["#D98F6A", "#E2B65C", "#9DB39A", "#8DA9C4", "#F1E7D5", "#C27B56"];
    const artBays = new Set([Math.floor(bays * 0.22), Math.floor(bays * 0.55), Math.floor(bays * 0.85)].filter(b => b < bays));
    const hangBay = Math.min(bays - 1, Math.floor(bays * 0.4) + (bays > 3 ? 0 : 0));
    const parts = [];
    let seq = 0;
    for (let b = 0; b < bays; b++) for (let l = 0; l < levels; l++) {
      const za = z0 + b * bw + 0.02, zb = z0 + (b + 1) * bw - 0.02, y0 = base + l * LV, gap = LV - 0.022;
      if (artBays.has(b) && (l === 2 || l === 3)) {
        if (l === 3) continue;
        // 액자 — 두 칸 높이를 쓰는 판(틀 원목 · 그림 = 색면 둘셋)
        const fy0 = y0 + 0.08, fy1 = y0 + LV * 2 - 0.12, fza = za + 0.08, fzb = zb - 0.08, fx = 0.04;
        B.box(0.02, fx, fy0, fy1, fza, fzb, "#E9E1D2", "rf");
        const c1 = ART[(b + 1) % ART.length], c2 = ART[(b + 3) % ART.length], c3 = ART[(b + 4) % ART.length], mid = fy0 + (fy1 - fy0) * (0.35 + 0.3 * R());
        B.box(fx, fx + 0.002, fy0 + 0.04, mid, fza + 0.04, fzb - 0.04, c1, "r");
        B.box(fx, fx + 0.002, mid, fy1 - 0.04, fza + 0.04, (fza + fzb) / 2, c2, "r");
        B.box(fx, fx + 0.002, mid, fy1 - 0.04, (fza + fzb) / 2, fzb - 0.04, c3, "r");
        continue;
      }
      if (b === hangBay && l === levels - 1) {
        // 걸이 화분 — 윗 선반 밑에 매달린 흰 화분 + 아래로 늘어진 잎
        const cz = (za + zb) / 2, py = y0 + gap - 0.12;
        parts.push(part(S.P.c8, I.potWhite, [SD * 0.55, py, cz], [0.07, 0.09, 0.07]));
        parts.push(stick([SD * 0.55, py + 0.045, cz], [SD * 0.55, y0 + gap, cz], 0.004, I.cord, 4));
        for (let j = 0; j < 7; j++) parts.push(part(S.P.ico0, I.leaf[j % 3], [SD * 0.55 + (R() - 0.5) * 0.08, py - 0.05 - j * 0.06, cz + (R() - 0.5) * 0.14], [0.045, 0.04, 0.045], [R(), R() * 3, R()]));
        continue;
      }
      const kind = (b * 7 + l * 3 + (R() < 0.3 ? 1 : 0)) % 9;
      let z = za;
      if (kind === 0) {   // 상자 + 화병
        B.box(0.03, SD - 0.04, y0, y0 + 0.16, za, za + 0.3, I.box, "trf");
        parts.push(part(S.P.c8, ART[(b + l) % ART.length], [SD * 0.5, y0 + 0.09, zb - 0.12], [0.045, 0.18, 0.045]));
        continue;
      }
      while (z < zb - 0.04) {
        if (kind === 1 && z > za + 0.25 && z < za + 0.3) {   // 눕힌 책 더미
          for (let s = 0; s < 4; s++) B.box(0.03, SD - 0.06 - s * 0.01, y0 + s * 0.035, y0 + (s + 1) * 0.035, z, z + 0.24, I.books[(seq + s) % 7], "trf");
          z += 0.27; seq += 4; continue;
        }
        // 책: 등(+x) · 윗면 · **옆면(+z, 카메라 쪽)**. 방위 12° 카메라는 이 책장을 거의 끝에서 본다 — 등은 16% 로 눌리고
        // 윗면은 윗 선반에 가린다. 높이가 제각각인 책의 옆면이 계단처럼 드러나야 「책이 꽂힌 책장」으로 읽힌다(첫 촬영: 나무 사다리로 읽혔다)
        const bwid = 0.03 + ((seq * 7) % 4) * 0.007, bh = Math.min(gap - 0.03, 0.2 + ((seq * 5) % 6) * 0.03), bd = SD - 0.02 - ((seq * 3) % 3) * 0.02;
        if (z + bwid > zb - 0.02) break;
        B.box(0.02, bd, y0, y0 + bh, z, z + bwid, I.books[seq % 7], "trf");
        z += bwid + 0.003; seq++;
        if (kind === 2 && z > (za + zb) / 2) break;          // 반만 채운 칸(숨 쉴 틈)
      }
    }
    const shelfGeo = merge([B.build(), ...parts]);
    shelfGeo.userData.own = true;
    const shelf = new THREE.Mesh(shelfGeo, vcMat(false)); shelf.name = "bookshelf";
    shelf.castShadow = false; shelf.receiveShadow = true;
    g.add(shelf);
    // 그림자 대역(ui-v1 §11-5 ⓒ) — 책장 그림자는 속이 찬 상자 하나가 드린다(그리지는 않는다: 색·깊이 안 씀, 그림자 패스만).
    // 책장 바깥 윤곽은 선반 판 앞면(두께 1.6 cm)이라 빛에서 보면 그림자 지도 한 칸(1.2–1.9 cm)보다 가늘어 군데군데 빠졌고,
    // 그 틈으로 높이 제각각인 책 윤곽이 비쳐 벽 그림자 가장자리가 계단(약 15 cm)이 됐다(DPR 2 에서 두드러짐). 대역이 있으면 가장자리는 곧은 선이다.
    // 바닥 모듈이 옆벽 메시 전부에 castShadow 를 켜도 상관없다 — 대역이 책장 전체를 감싸 그림자 합이 대역 윤곽과 같다
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(SD - 0.004, topY, len - 0.004), shadowOnlyMat());
    proxy.geometry.userData.own = true;
    proxy.position.set((SD - 0.004) / 2, topY / 2, 0); proxy.name = "shelfShadow";
    proxy.castShadow = true; proxy.receiveShadow = false;
    g.add(proxy);
    g.userData.shelfX = SD; g.userData.thickness = T;
    g.userData.dispose = () => { body.geometry.dispose(); shelfGeo.dispose(); proxy.geometry.dispose(); };
    return fp(g, T + SD, len);
  }

  // ── 바탕면(방이 놓인 따뜻한 면) — ShadowMaterial 판: 색은 캔버스 바탕(lightsFor().clear = 시간대 ground)이 내고, 이 판은 **그림자만** 그린다.
  //    그래서 판 끝이 화면 안에 와도 이음매가 없다(무한 바닥). 그림자 세기 낮 .22 · 노을 .30 · 밤 0 + 밤엔 방 앞 따뜻한 웅덩이.
  //    room({x0,x1,z0,z1}) 을 주면 웅덩이를 그 앞에 둔다(안 주면 넘긴 범위 가운데 x · 앞쪽 45% 지점) ──
  function ground(o) {
    o = o || {};
    const x0 = o.x0 != null ? +o.x0 : -40, x1 = o.x1 != null ? +o.x1 : 70, z0 = o.z0 != null ? +o.z0 : -10, z1 = o.z1 != null ? +o.z1 : 60, y = o.y != null ? +o.y : -0.35;
    const root = new THREE.Group(); root.name = "ground";
    const rm = o.room || null;
    // 그림자 판은 그림자가 떨어질 수 있는 곳만 덮는다 — 색은 캔버스 바탕이 내니 판을 줄여도 화면은 같다. 넘긴 범위 전체(캔버스 거의 전부)를
    // 덮었을 땐 그림자 표본 셰이더가 화면 절반을 칠해 프레임 p95 가 1600×900 에서 +2–3ms 였다. room 이 없으면 넘긴 범위 그대로
    // 그림자는 판 가장자리에서 SHADOW_FADE[1](4 m) 이면 0 — 판(그림자 셰이더가 칠하는 면)도 거기까지만 덮는다
    let gx0 = x0, gx1 = x1, gz0 = z0, gz1 = z1;
    if (rm) {
      const R4 = SHADOW_FADE[1] + 0.1;
      gx0 = Math.max(x0, rm.x0 - R4); gx1 = Math.min(x1, rm.x1 + R4); gz0 = Math.max(z0, rm.z0 - 0.5); gz1 = Math.min(z1, rm.z1 + R4);
      groundShadowMat().userData.rv.uRvRoom.value.set(rm.x0, rm.z0, rm.x1, rm.z1);
      groundShadowMat().userData.rv.uRvWinZ.value = rm.z0 + WIN_BAND;
    }
    const pg = new THREE.PlaneGeometry(gx1 - gx0, gz1 - gz0).rotateX(-Math.PI / 2); pg.userData.own = true;
    const plane = new THREE.Mesh(pg, groundShadowMat());
    plane.position.set((gx0 + gx1) / 2, y, (gz0 + gz1) / 2); plane.receiveShadow = true; plane.castShadow = false; plane.name = "groundShadow";
    // 그림자 행렬의 역 — 그림자 패스가 이번 판 행렬을 갱신한 뒤(본 패스) 넣는다. 해는 장면에서 처음 한 번 찾는다(그림자 드리는 방향광)
    let sunL = null;
    plane.onBeforeRender = (r, scene) => {
      if (!sunL || !sunL.parent) { sunL = null; scene.traverse(n => { if (!sunL && n.isDirectionalLight && n.castShadow) sunL = n; }); }
      if (sunL) groundShadowMat().userData.rv.uRvShadowInv.value.copy(sunL.shadow.matrix).invert();
    };
    root.add(plane);
    // 밤 웅덩이 — 판 앞끝에서 POOL_REACH(1.2 m) 안. 빛 번짐 질감은 가장자리에서 0 이 되는 원 → 깊이 2 × (1.2 + 판 밑 0.2) 짜리 타원을
    // 앞끝 바로 뒤(판 밑, 판에 가려 안 보임)에 걸쳐 둔다. 2판은 앞끝에서 3.85 m 까지 번져 쌓기 배치 캔버스 아랫변에서 잘렸다
    const px = rm ? (rm.x0 + rm.x1) / 2 : (x0 + x1) / 2, pz = rm ? rm.z1 - 0.2 : z0 + (z1 - z0) * 0.45;
    const pw = rm ? (rm.x1 - rm.x0) * 1.05 : 16, pd = rm ? 2 * (POOL_REACH + 0.2) : 5;
    const pool = new THREE.Mesh(cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), groundPoolMat());
    pool.position.set(px, y + 0.004, pz); pool.scale.set(pw, 1, pd); pool.renderOrder = 1; pool.name = "groundPool";
    pool.castShadow = false; pool.receiveShadow = false;
    root.add(pool);
    root.userData.dispose = () => pg.dispose();
    return { root, setTimeOfDay: envSetTod };
  }

  // ── 화분 무리 — 동네 사이 통로의 상자 플랜터 대신(ui-v1 §9-2 ④ 「상자 줄 = 창살·우리」). 키 다른 둥근 화분 2–6개(큰 잎 하나 + 작은 것) ──
  function plantCluster(o) {
    const len = Math.max(0.5, Math.round((+(o && o.len) || 1.6) * 20) / 20);
    const g = prop1("plantCluster", `pc|${len}`, () => {
      const p = [], R = rng(Math.round(len * 100) + 77), n = Math.max(2, Math.min(6, Math.round(len / 0.55)));
      for (let i = 0; i < n; i++) {
        const big = i % 3 === 1 || n === 2 && i === 0, r = big ? 0.19 : 0.12 + R() * 0.04, h = big ? 0.42 : 0.2 + R() * 0.14;
        const x = (i + 0.5) / n * len - len / 2 + (R() - 0.5) * 0.08, z = (R() - 0.5) * 0.08 * (big ? 0 : 1);
        const pot = [I.potWhite, I.potTerra, I.concrete][(i + Math.round(len * 10)) % 3];
        p.push(part(new THREE.CylinderGeometry(r, r * 0.82, h, 14), pot, [x, h / 2, z]));
        p.push(part(S.P.c12, mulHex(pot, 0.9), [x, h - 0.01, z], [r * 1.02, 0.02, r * 1.02]));
        p.push(part(S.P.c12, I.soil, [x, h + 0.002, z], [r * 0.88, 0.006, r * 0.88]));
        if (big) {   // 큰 잎(몬스테라 느낌): 넓적한 잎 아홉이 사방으로 — 꼭대기 ≈ 1.0
          for (let j = 0; j < 9; j++) {
            const a = j * 2.3, u = j / 8, rr = 0.1 + 0.12 * u;
            p.push(stick([x, h, z], [x + Math.sin(a) * rr * 0.8, h + 0.2 + u * 0.32, z + Math.cos(a) * rr * 0.8], 0.008, I.leaf[1], 4));
            p.push(part(S.P.ico0, I.leaf[j % 3], [x + Math.sin(a) * rr, h + 0.24 + u * 0.33, z + Math.cos(a) * rr], [0.12, 0.022, 0.17], [0.5 - u * 0.3, a, 0]));
          }
        } else if (i % 2 === 0) {   // 둥근 덤불
          leafBlob(p, R, x, h + 0.1 + R() * 0.04, z, r * 0.95);
          leafBlob(p, R, x + r * 0.4, h + 0.06, z + r * 0.2, r * 0.6);
        } else {   // 풀잎
          for (let j = 0; j < 5; j++) p.push(part(S.P.c4, I.leaf[j % 3], [x + (j - 2) * 0.025, h + 0.14 + R() * 0.05, z + (R() - 0.5) * 0.06], [0.014, 0.28 + R() * 0.12, 0.014], [(R() - 0.5) * 0.4, 0, (j - 2) * 0.2]));
        }
      }
      return merge(p);
    });
    return fp(g, len, 0.45);
  }

  // ── 출입구(엘리베이터 홀) — 홀 매트 1.2 × 0.9(둥근 모서리, 걸어 지나간다) + 양옆 화분 한 쌍.
  //    footprint = 전체(2.04 × 0.9). 길을 막는 건 화분 둘뿐이라 userData.blocks(원점 기준 직사각형)로 따로 준다 ──
  function entrance() {
    const MW = 1.2, MD = 0.9, PX = MW / 2 + 0.22;
    const g = prop1("entrance", "entrance", () => {
      const p = [], R = rng(4040);
      const rr = (W, D, r) => { const s = new THREE.Shape(), x = -W / 2, y = -D / 2; s.moveTo(x + r, y); s.lineTo(x + W - r, y); s.quadraticCurveTo(x + W, y, x + W, y + r); s.lineTo(x + W, y + D - r); s.quadraticCurveTo(x + W, y + D, x + W - r, y + D); s.lineTo(x + r, y + D); s.quadraticCurveTo(x, y + D, x, y + D - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; };
      const m = new THREE.ExtrudeGeometry(rr(MW, MD, 0.12), { depth: 0.012, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2);
      const mi = new THREE.ShapeGeometry(rr(MW - 0.12, MD - 0.12, 0.08), 5).rotateX(-Math.PI / 2);
      p.push(part(m, mulHex(I.hallMat, 0.9), [0, 0, 0]), part(mi, I.hallMat, [0, 0.0125, 0]));
      m.dispose(); mi.dispose();
      for (const sx of [-1, 1]) {
        const x = sx * PX, z = -0.18;
        p.push(part(new THREE.CylinderGeometry(0.17, 0.14, 0.36, 12), I.potWhite, [x, 0.18, z]));
        p.push(part(S.P.c12, I.soil, [x, 0.362, z], [0.15, 0.006, 0.15]));
        p.push(stick([x, 0.36, z], [x, 0.62, z], 0.014, I.trunk, 5));
        leafBlob(p, R, x, 0.72, z, 0.2);
        leafBlob(p, R, x + 0.08, 0.6, z + 0.06, 0.13);
        leafBlob(p, R, x - 0.07, 0.86, z - 0.03, 0.12);
      }
      return merge(p);
    });
    g.userData.blocks = [{ x: -PX, z: -0.18, w: 0.4, d: 0.4 }, { x: PX, z: -0.18, w: 0.4, d: 0.4 }];
    g.userData.walkable = { w: MW, d: MD };
    return fp(g, 2 * PX + 0.4, MD);
  }

  // ── 카펫 타일(코너 v3, ui-v1 §10-2 ①) — 러그(깔개) 대신 **바닥에 박힌** 바닥재: 높이 0.002(오크와 한 면 — z 싸움만 피한다),
  //    테두리·두께 없음, 모서리 각짐, 0.5 m 타일 이음선(같은 색 6% 짙게). 색은 러그 6색·tone 번호 그대로. 판 하나 + 이음 띠(삼각형 수십 개, 그리기 1)
  //    setLit(false) = 꺼진 코너(명도 ×0.86 — 러그와 같은 공유 재질) ──
  function carpetTile(o) {
    o = o || {};
    const w = Math.max(0.5, Math.round((+o.w || 3) * 100) / 100), d = Math.max(0.5, Math.round((+o.d || 2.5) * 100) / 100);
    const tone = (((Math.round(+o.tone || 0)) % I.rugs.length) + I.rugs.length) % I.rugs.length;
    const geo = cached(`ct|${w}|${d}|${tone}`, () => {
      const c = I.rugs[tone], sc = mulHex(c, 0.94), pl = cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), p = [];
      const SW = 0.02;   // 이음 폭 — 개관(약 40 px/m)에서 1 px 가까이라 「타일」로 읽히고, 확대해도 두껍지 않다
      p.push(part(pl, c, [0, 0.002, 0], [w, 1, d]));
      for (let x = -w / 2 + 0.5; x < w / 2 - 0.05; x += 0.5) p.push(part(pl, sc, [x, 0.0025, 0], [SW, 1, d]));
      for (let z = -d / 2 + 0.5; z < d / 2 - 0.05; z += 0.5) p.push(part(pl, sc, [0, 0.0025, z], [w, 1, SW]));
      return merge(p);
    });
    const g = new THREE.Group(); g.name = "carpetTile";
    const m = new THREE.Mesh(geo, vcMat(false)); m.receiveShadow = true; m.castShadow = false; g.add(m);
    g.userData.setLit = on => { m.material = on === false ? rugOffMat() : vcMat(false); };
    g.userData.tone = tone;
    return fp(g, w, d);
  }

  // ── 슬랫 칸막이(코너 v3 ③-①) — 세로 원목 살, 살 사이 50% 비움, 높이 0.9(앉은 머리 꼭대기 아래). 길이는 x, 두께 0.07.
  //    살 하나하나 메시가 아니라 **한 덩어리**(정점 색 Lambert 하나, 그리기 1 + 그림자 1) — 살 수만큼 메시를 만들면 그리기 호출이 수십 배 ──
  function slatScreen(o) {
    o = o || {};
    const len = Math.max(0.3, Math.round((+o.len || 2) * 20) / 20), H = Math.max(0.3, Math.round((+o.height || 0.9) * 100) / 100);
    const g = prop1("slatScreen", `slat|${len}|${H}`, () => {
      const p = [], W = I.slat, D = 0.05, BASE = 0.05, CAP = 0.022;
      p.push(part(S.P.box, mulHex(W, 0.86), [0, BASE / 2, 0], [len, BASE, 0.07]));        // 받침(조금 짙게)
      p.push(part(S.P.box, W, [0, H - CAP / 2, 0], [len, CAP, D + 0.006]));               // 위 띠
      const SWD = 0.034, PITCH = 0.068, n = Math.max(2, Math.floor((len - 0.02) / PITCH));
      const x0 = -((n - 1) * PITCH) / 2;
      for (let i = 0; i < n; i++) p.push(part(S.P.box, i % 3 === 1 ? mulHex(W, 0.94) : W, [x0 + i * PITCH, BASE + (H - CAP - BASE) / 2, 0], [SWD, H - CAP - BASE, D]));
      return merge(p);
    });
    return fp(g, len, 0.07);
  }

  // ── 화분 상자(코너 v3 ③-③) — 긴 원목 상자 0.45 + 키 큰 잎(꼭대기 ≈ 1.2). 짙은 상자 플랜터(2판) 대신 밝은 원목 살 상자. 깊이 0.36 ──
  function planterBox(o) {
    const len = Math.max(0.5, Math.round((+(o && o.len) || 1.6) * 20) / 20);
    const g = prop1("planterBox", `pbox|${len}`, () => {
      const p = [], R = rng(Math.round(len * 100) + 909), H = 0.45, D = 0.36, W = I.planterWood;
      p.push(part(S.P.box, mulHex(W, 0.9), [0, H / 2, 0], [len, H, D]));
      for (let y = 0.06; y < H - 0.02; y += 0.1) p.push(part(S.P.box, mulHex(W, y % 0.2 < 0.1 ? 1.0 : 0.95), [0, y + 0.04, D / 2 + 0.003], [len - 0.02, 0.08, 0.006])); // 앞 가로 판재
      p.push(part(S.P.box, W, [0, H + 0.01, 0], [len + 0.02, 0.02, D + 0.02]));          // 테
      p.push(part(S.P.box, I.soil, [0, H + 0.022, 0], [len - 0.04, 0.004, D - 0.04]));
      const n = Math.max(2, Math.round(len / 0.32));
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) / n * (len - 0.1) - (len - 0.1) / 2;
        leafBlob(p, R, x + (R() - 0.5) * 0.05, H + 0.08, (R() - 0.5) * 0.1, 0.1 + R() * 0.03);
        // 키 큰 띠 잎(산세베리아·극락조 느낌) 4–6장 — 꼭대기 0.95–1.2
        const k = 4 + Math.floor(R() * 3);
        for (let j = 0; j < k; j++) {
          const hgt = 0.5 + R() * 0.25, lean = (R() - 0.5) * 0.5, tw = (R() - 0.5) * 0.4;
          p.push(part(S.P.c4, I.leaf[(i + j) % 3], [x + (j - k / 2) * 0.03, H + 0.02 + hgt / 2, (R() - 0.5) * 0.12], [0.03, hgt, 0.012], [tw * 0.4, j * 0.9, lean]));
        }
      }
      return merge(p);
    });
    return fp(g, len, 0.38);
  }

  // ── 쉼터(코너 v3 §10-2 ②) — 사람이 없는 부서 구역을 접은 작은 자리: 둥근 탁자 + 의자 둘 + 화분. 의자는 회의 탁자(1)처럼
  //    탁자 뒤쪽에서 ±50° 열어 앉는다(앉으면 카메라 쪽을 본다). userData.seats(탁자 기준)로 앉힐 수 있다. 발자국 1.61 × 1.37 ──
  function nook() {
    const seats = meetSeats(1);
    const g = prop1("nook", "nook", () => {
      const p = [], R = rng(2025);
      p.push(part(S.P.c16, I.deskTop, [0, DESK_H - 0.0175, 0], [0.34, 0.035, 0.34]));
      p.push(part(S.P.c16, I.deskWhite, [0, DESK_H + 0.001, 0], [0.32, 0.004, 0.32]));
      p.push(part(S.P.c8, I.lampArm, [0, (DESK_H - 0.035) / 2, 0], [0.03, DESK_H - 0.035, 0.03]));
      p.push(part(S.P.c12, I.lampArm, [0, 0.012, 0], [0.2, 0.024, 0.2]));
      p.push(part(S.P.c8, TH.mug, [0.08, DESK_H + 0.04, 0.06], [0.034, 0.08, 0.034]));
      // 의자: 원목 다리 넷 + 크림 방석 + 둥근 등받이(사람 뒤)
      for (const s of seats) {
        const c = Math.cos(s.ry), sn = Math.sin(s.ry);
        const at = (ox, oy, oz) => [s.x + ox * c + oz * sn, oy, s.z - ox * sn + oz * c];
        p.push(part(S.P.box, I.cushion, at(0, SEAT_H - 0.025, 0.0), [0.36, 0.05, 0.34], [0, s.ry, 0]));
        p.push(part(S.P.box, I.deskTop, at(0, 0.42, -0.19), [0.34, 0.2, 0.035], [-0.1, s.ry, 0]));
        for (const lx of [-0.15, 0.15]) for (const lz of [-0.14, 0.14]) p.push(part(S.P.box, I.deskSide, at(lx, (SEAT_H - 0.05) / 2, lz), [0.025, SEAT_H - 0.05, 0.025], [0, s.ry, 0]));
      }
      // 화분 — 두 의자 사이 뒤(사람 뒤라 안 가린다)
      p.push(part(new THREE.CylinderGeometry(0.15, 0.12, 0.32, 12), I.potTerra, [0, 0.16, -0.78]));
      p.push(part(S.P.c12, I.soil, [0, 0.322, -0.78], [0.13, 0.006, 0.13]));
      for (let j = 0; j < 7; j++) {
        const a = j * 2.4, u = j / 6;
        p.push(part(S.P.ico0, I.leaf[j % 3], [Math.sin(a) * 0.12, 0.5 + u * 0.36, -0.78 + Math.cos(a) * 0.12], [0.1, 0.02, 0.15], [0.5 - u * 0.3, a, 0]));
      }
      leafBlob(p, R, 0, 0.44, -0.78, 0.11);
      return merge(p);
    });
    g.userData.seats = seats.map(s => Object.assign({}, s, { rest: s.rest.slice() }));
    return fp(g, 1.61, 1.37);   // 실측 상자(의자 모서리·잎 끝까지)
  }

  // ── 브레이크 코너(ui-v1 §10-4 B) — 0명 부서 칸을 「죽은 바닥 + 카페 탁자」 대신 쉬는 자리 한 묶음으로:
  //    둥근 러그 Ø2.2 오트밀(가구 묶음 밑이라 러그가 맞다 — 라운지와 같은 규칙) · 2인 소파(세이지, 뒤에서 +z 를 본다) ·
  //    1인 의자(테라코타, 왼쪽에서 +x 를 본다) · 낮은 탁자 · 플로어 스탠드(노을·밤 켜짐 — 사람이 없으니 시간대만 따른다) · 큰 화분.
  //    정점 색 한 덩어리(그리기 1) + 스탠드 빛 둘(노을·밤만). 원점 = 러그 가운데. userData.blocks = 가구만(러그는 걸어 다닌다) ──
  function breakCorner() {
    const R2 = 1.1;
    const SOFA = { x: 0.12, z: -0.5, w: 1.34, d: 0.66 }, ARM = { x: -0.86, z: 0.18, w: 0.7, d: 0.74 }, TBL = { x: 0.1, z: 0.3, w: 0.72, d: 0.46 };
    const LAMPP = { x: -0.86, z: -0.72 }, PLANT = { x: 0.98, z: -0.66 };
    const g = prop1("breakCorner", "breakCorner", () => {
      const p = [], R = rng(3131), S2 = I.sofa, CU = I.cushion, AC = I.beanBag;
      // 러그 — 테두리 고리(살짝 짙게) + 안쪽 판
      const disc = new THREE.CylinderGeometry(1, 1, 1, 40);
      p.push(part(disc, mulHex(I.breakRug, 0.94), [0, 0.006, 0], [R2, 0.012, R2]));
      p.push(part(disc, I.breakRug, [0, 0.0125, 0], [R2 - 0.1, 0.002, R2 - 0.1]));
      // 2인 소파(+z 를 본다): 받침·등·팔걸이 세이지 + 크림 방석 둘
      { const { x, z, w, d } = SOFA;
        p.push(part(S.P.box, S2, [x, 0.13, z + 0.03], [w, 0.16, d - 0.06]));
        p.push(part(S.P.box, S2, [x, 0.38, z - d / 2 + 0.07], [w, 0.36, 0.14], [-0.06, 0, 0]));
        for (const sx of [-1, 1]) p.push(part(S.P.box, S2, [x + sx * (w / 2 - 0.065), 0.28, z + 0.03], [0.13, 0.3, d - 0.04]));
        for (const sx of [-1, 1]) {
          p.push(part(S.P.box, CU, [x + sx * 0.28, SEAT_H - 0.035, z + 0.06], [0.52, 0.07, 0.4]));
          p.push(part(S.P.box, mulHex(S2, 1.08), [x + sx * 0.28, 0.42, z - d / 2 + 0.17], [0.5, 0.24, 0.07], [-0.12, 0, 0]));
        }
        for (const sx of [-1, 1]) for (const dz of [-0.24, 0.26]) p.push(part(S.P.c6, I.deskSide, [x + sx * (w / 2 - 0.07), 0.02, z + dz], [0.025, 0.04, 0.025]));
      }
      // 1인 의자(테라코타, +x 를 본다 — 회전 π/2)
      { const ry = Math.PI / 2, c = Math.cos(ry), sn = Math.sin(ry), { x, z } = ARM;
        const at = (ox, oy, oz) => [x + ox * c + oz * sn, oy, z - ox * sn + oz * c];
        p.push(part(S.P.box, AC, at(0, 0.13, -0.02), [0.72, 0.16, 0.62], [0, ry, 0]));
        p.push(part(S.P.box, AC, at(0, 0.38, -0.29), [0.72, 0.36, 0.13], [-0.06, ry, 0]));
        for (const sx of [-1, 1]) p.push(part(S.P.box, AC, at(sx * 0.3, 0.27, -0.02), [0.12, 0.28, 0.64], [0, ry, 0]));
        p.push(part(S.P.box, CU, at(0, SEAT_H - 0.035, 0.02), [0.46, 0.07, 0.42], [0, ry, 0]));
        for (const sx of [-1, 1]) for (const dz of [-0.26, 0.22]) p.push(part(S.P.c6, I.deskSide, at(sx * 0.29, 0.02, dz), [0.025, 0.04, 0.025]));
      }
      // 낮은 탁자(원목) + 책·컵·작은 화분
      { const { x, z, w, d } = TBL, H = 0.27;
        p.push(part(S.P.box, I.deskTop, [x, H - 0.018, z], [w, 0.036, d]));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(part(S.P.box, I.deskSide, [x + sx * (w / 2 - 0.05), (H - 0.036) / 2, z + sz * (d / 2 - 0.05)], [0.03, H - 0.036, 0.03]));
        p.push(part(S.P.box, I.books[0], [x - 0.15, H + 0.012, z + 0.02], [0.22, 0.024, 0.16], [0, 0.25, 0]));
        p.push(part(S.P.c8, TH.mug, [x + 0.08, H + 0.04, z - 0.06], [0.034, 0.08, 0.034]));
        p.push(part(S.P.c8, I.potWhite, [x + 0.22, H + 0.045, z + 0.08], [0.05, 0.09, 0.05]));
        leafBlob(p, R, x + 0.22, H + 0.13, z + 0.08, 0.065);
      }
      // 플로어 스탠드(소파 왼쪽 뒤) — 받침 · 기둥 · 드럼 갓(갓은 크림, 기둥은 짙은 회색)
      { const { x, z } = LAMPP, top = 1.42;
        p.push(part(S.P.c12, I.lampArm, [x, 0.012, z], [0.13, 0.024, 0.13]));
        p.push(stick([x, 0.02, z], [x, top - 0.12, z], 0.012, I.lampArm, 6));
        p.push(part(new THREE.CylinderGeometry(0.15, 0.19, 0.24, 14, 1, true), I.lampShade, [x, top - 0.1, z]));
        p.push(part(S.P.c12, mulHex(I.lampShade, 0.92), [x, top + 0.02, z], [0.15, 0.006, 0.15]));
      }
      // 큰 화분(소파 오른쪽 뒤) — 테라코타 화분 + 넓은 잎(꼭대기 ≈ 1.35)
      { const { x, z } = PLANT;
        p.push(part(new THREE.CylinderGeometry(0.2, 0.16, 0.4, 12), I.potTerra, [x, 0.2, z]));
        p.push(part(S.P.c12, I.soil, [x, 0.402, z], [0.18, 0.006, 0.18]));
        for (let j = 0; j < 12; j++) {
          const a = j * 2.3, u = j / 11, rr = 0.1 + 0.12 * Math.sin(u * Math.PI);
          p.push(stick([x, 0.4, z], [x + Math.sin(a) * rr * 0.7, 0.62 + u * 0.55, z + Math.cos(a) * rr * 0.7], 0.008, I.leaf[1], 4));
          p.push(part(S.P.ico0, I.leaf[j % 3], [x + Math.sin(a) * rr, 0.68 + u * 0.6, z + Math.cos(a) * rr], [0.13, 0.024, 0.19], [0.55 - u * 0.4, a, 0]));
        }
      }
      disc.dispose();
      return merge(p);
    });
    // 스탠드 빛 — 갓 번짐 + 러그 위 웅덩이. 시간대만 따른다(낮 꺼짐 · 노을·밤 켜짐, 공유 재질이 정한다)
    const halo = faceCam(mesh(cached("plane", () => new THREE.PlaneGeometry(1, 1)), floorLampHaloMat(), g, [LAMPP.x, 1.3, LAMPP.z], [0.62, 0.62, 1]));
    const pool = mesh(cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), floorLampPoolMat(), g, [LAMPP.x + 0.25, 0.016, LAMPP.z + 0.3], [1.5, 1, 1.3]);
    for (const m of [halo, pool]) { m.castShadow = false; m.receiveShadow = false; }
    halo.renderOrder = 3; pool.renderOrder = 2;
    const rect = (c, w, d) => ({ x: c.x, z: c.z, w, d });
    g.userData.blocks = [rect(SOFA, SOFA.w, SOFA.d), rect(ARM, ARM.d, ARM.w), rect(TBL, TBL.w, TBL.d), rect(LAMPP, 0.28, 0.28), rect(PLANT, 0.44, 0.44)];
    g.userData.seats = [
      { x: SOFA.x - 0.28, z: SOFA.z + 0.06, ry: 0, table: false, rest: [0.25, SEAT_H, 0.02] },
      { x: SOFA.x + 0.28, z: SOFA.z + 0.06, ry: 0, table: false, rest: [0.25, SEAT_H, 0.02] },
      { x: ARM.x + 0.02, z: ARM.z, ry: Math.PI / 2, table: false, rest: [0.25, SEAT_H, 0.02] },
    ];
    return fp(g, 2.7, 2.2);   // 실측 상자(화분 잎 끝 · 스탠드 번짐까지). 러그만은 Ø2.2
  }

  // ── 동네 러그 — tone = 0..5(돌려 씀), setLit(켜짐) = 그 동네에 일하는 사람이 있다 ──
  function rug(o) {
    o = o || {};
    const w = Math.max(0.4, +o.w || 2.4), d = Math.max(0.4, +o.d || 1.8);
    const tone = (((Math.round(+o.tone || 0)) % I.rugs.length) + I.rugs.length) % I.rugs.length;
    // 둥근 모서리(반경 0.35, ui-v1 §9-2 ⑤) — 네모 러그가 격자로 반복되면 「깍둑」으로 읽혔다
    const geo = cached(`rug2|${w.toFixed(2)}|${d.toFixed(2)}|${tone}`, () => {
      const c = I.rugs[tone], b = Math.min(0.12, Math.min(w, d) * 0.06), r = Math.min(I.rugR, Math.min(w, d) / 2 - 0.01);
      const rr = (W, D, R) => {
        const s = new THREE.Shape(), x = -W / 2, y = -D / 2;
        s.moveTo(x + R, y); s.lineTo(x + W - R, y); s.quadraticCurveTo(x + W, y, x + W, y + R); s.lineTo(x + W, y + D - R);
        s.quadraticCurveTo(x + W, y + D, x + W - R, y + D); s.lineTo(x + R, y + D); s.quadraticCurveTo(x, y + D, x, y + D - R);
        s.lineTo(x, y + R); s.quadraticCurveTo(x, y, x + R, y);
        return s;
      };
      const outer = new THREE.ExtrudeGeometry(rr(w, d, r), { depth: 0.012, bevelEnabled: false, curveSegments: 6 }).rotateX(-Math.PI / 2);
      const inner = new THREE.ShapeGeometry(rr(w - 2 * b, d - 2 * b, Math.max(0.02, r - b * 0.7)), 6).rotateX(-Math.PI / 2);
      const g = merge([part(outer, mulHex(c, 0.94), [0, 0, 0]), part(inner, c, [0, 0.0125, 0])]);   // 테두리(바탕 판) + 안쪽 면
      outer.dispose(); inner.dispose();
      return g;
    });
    const g = new THREE.Group(); g.name = "rug";
    const m = new THREE.Mesh(geo, vcMat(false)); m.receiveShadow = true; m.castShadow = false; g.add(m);
    g.userData.setLit = on => { m.material = on === false ? rugOffMat() : vcMat(false); };
    g.userData.tone = tone;
    return fp(g, w, d);
  }

  // ── 식물·경계 ──
  function leafBlob(p, R, x, y, z, s) {
    const L = I.leaf;
    p.push(part(S.P.ico1, L[Math.floor(R() * 3)], [x, y, z], [s * (0.9 + R() * 0.3), s * (0.75 + R() * 0.3), s * (0.85 + R() * 0.3)], [R(), R() * 3, R()]));
  }
  function planter(o) {
    const len = Math.max(0.6, Math.round((+(o && o.len) || 1.6) * 20) / 20);
    const g = prop1("planter", `planter|${len}`, () => {
      const p = [], R = rng(Math.round(len * 100) + 7), D = 0.35, H = 0.42;
      p.push(part(S.P.box, I.white, [0, H / 2 + 0.03, 0], [len, H - 0.06, D]));
      p.push(part(S.P.box, I.concrete, [0, 0.015, 0], [len - 0.04, 0.03, D - 0.04]));            // 굽(그림자 틈)
      p.push(part(S.P.box, I.deskTop, [0, H + 0.0, 0], [len + 0.02, 0.03, D + 0.02]));           // 오크 테
      p.push(part(S.P.box, I.soil, [0, H + 0.016, 0], [len - 0.06, 0.004, D - 0.06]));
      // 작은 덤불 두 줄(엇갈림, 크기 제각각) + 덤불 사이 키 큰 풀잎. 같은 크기 공을 한 줄로 세웠더니 「호박 줄」로 읽혔다(1차 촬영)
      const n = Math.max(3, Math.round(len / 0.17));
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) / n * (len - 0.1) - (len - 0.1) / 2, row = i % 2 ? 0.06 : -0.05;
        leafBlob(p, R, x + (R() - 0.5) * 0.04, H + 0.07 + R() * 0.08, row, 0.09 + R() * 0.06);
        if (i % 3 === 1) {   // 키 큰 풀잎 — 경계가 「낮은 벽」이 아니라 「풀숲」으로 읽히게(키 0.9 이하)
          for (let j = 0; j < 3; j++) p.push(part(S.P.c4, I.leaf[(i + j) % 3], [x + (j - 1) * 0.035, H + 0.17 + R() * 0.05, -row], [0.016, 0.3 + R() * 0.12, 0.016], [(R() - 0.5) * 0.4, 0, (j - 1) * 0.28]));
        }
      }
      return merge(p);
    });
    return fp(g, len, 0.35);
  }
  function bigPlant(o) {
    const terra = !!(o && o.terracotta);
    const g = prop1("bigPlant", `bigPlant|${terra ? 1 : 0}`, () => {
      const p = [], R = rng(1601), pot = terra ? I.potTerra : I.potWhite;
      p.push(part(new THREE.CylinderGeometry(0.2, 0.16, 0.38, 10), pot, [0, 0.19, 0]));
      p.push(part(S.P.c12, mulHex(pot, 0.9), [0, 0.375, 0], [0.205, 0.03, 0.205]));
      p.push(part(S.P.c12, I.soil, [0, 0.385, 0], [0.18, 0.006, 0.18]));
      p.push(stick([0, 0.38, 0], [0.03, 0.95, 0.01], 0.022, I.trunk, 5));
      p.push(stick([0.03, 0.95, 0.01], [-0.02, 1.35, 0.03], 0.017, I.trunk, 5));
      // 떡갈고무나무 느낌: 크고 둥근 잎(납작한 20면체)이 줄기를 돌며 위로 — 꼭대기 ≈ 1.6
      const N = 17;
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1), a = i * 2.4, r = 0.13 + 0.1 * Math.sin(u * Math.PI);
        const y = 0.72 + u * 0.82, cx = 0.02 * Math.sin(u * 3);
        p.push(part(S.P.ico0, I.leaf[i % 3], [cx + Math.sin(a) * r, y, Math.cos(a) * r],
          [0.085 + 0.02 * R(), 0.022, 0.15 + 0.03 * R()], [0.55 - u * 0.5, a, (R() - 0.5) * 0.4]));
      }
      leafBlob(p, R, 0.01, 1.55, 0.02, 0.06);
      return merge(p);
    });
    return fp(g, 0.5, 0.5);
  }
  function lowShelf(o) {
    const len = Math.max(0.6, Math.round((+(o && o.len) || 1.8) * 20) / 20);
    // 코너 v3(ui-v1 §10-2 ③): 위에 얹은 것까지 **0.9 이하** — 앉은 머리 꼭대기(약 0.96) 아래라야 코너 칸막이로 쓴다.
    // 2판은 몸 0.9 + 위 화분·꽃병으로 1.17 이었다 → 몸 0.76 · 위엔 낮은 다육 화분과 눕힌 책 두 권만(꼭대기 ≈ 0.86)
    const g = prop1("lowShelf", `lowShelf2|${len}`, () => {
      const p = [], R = rng(Math.round(len * 100) + 31), D = 0.35, H = 0.76, W = I.deskTop, Wd = I.deskSide;
      for (const y of [0.04, 0.4, H - 0.015]) p.push(part(S.P.box, y < 0.1 ? Wd : W, [0, y, 0], [len, 0.03, D]));
      const bays = Math.max(1, Math.round(len / 0.6));
      for (let i = 0; i <= bays; i++) p.push(part(S.P.box, W, [-len / 2 + 0.015 + i * (len - 0.03) / bays, H / 2, 0], [0.03, H, D]));
      p.push(part(S.P.box, Wd, [0, 0.012, 0], [len - 0.06, 0.024, D - 0.06]));
      // 칸마다: 책 줄 · 상자 · 작은 화분 중 하나(트인 칸막이 — 양쪽에서 보인다)
      const bw = (len - 0.03) / bays;
      let seq = 0;
      for (const y0 of [0.055, 0.415]) for (let b = 0; b < bays; b++) {
        const xa = -len / 2 + 0.03 + b * bw + 0.02, xb = xa + bw - 0.07, kind = (b * 3 + (y0 > 0.3 ? 1 : 0) + Math.round(len * 10)) % 4;
        const gap = (y0 > 0.3 ? H - 0.03 : 0.385) - y0;
        if (kind === 3) { p.push(part(S.P.box, I.box, [(xa + xb) / 2, y0 + 0.1, 0], [Math.min(0.3, xb - xa), 0.2, 0.26])); continue; }
        let x = xa;
        while (x < xb - 0.03) {
          const w = 0.03 + ((seq * 7) % 4) * 0.008, h = Math.min(gap - 0.02, 0.18 + ((seq * 5) % 5) * 0.03);
          p.push(part(S.P.box, I.books[seq % I.books.length], [x + w / 2, y0 + h / 2, 0], [w, h, 0.24], [0, 0, (seq % 7 === 6) ? 0.2 : 0]));
          x += w + 0.005; seq++;
          if (kind === 1 && x > (xa + xb) / 2) break;
        }
      }
      // 위: 낮은 다육 화분 + 눕힌 책 두 권(꼭대기 0.9 이하)
      p.push(part(S.P.c8, I.potWhite, [len / 2 - 0.2, H + 0.03, 0], [0.07, 0.06, 0.07]));
      leafBlob(p, R, len / 2 - 0.2, H + 0.07, 0, 0.045);
      p.push(part(S.P.box, I.books[1], [-len / 2 + 0.25, H + 0.013, 0.02], [0.22, 0.026, 0.16], [0, 0.15, 0]));
      p.push(part(S.P.box, I.books[3], [-len / 2 + 0.26, H + 0.037, 0.02], [0.19, 0.022, 0.14], [0, -0.1, 0]));
      return merge(p);
    });
    return fp(g, len, 0.35);
  }

  // ── 회의실 유리 칸막이 한 장 — 얇은 원목 틀(정점 색) + 맑은 유리(공유 투명 재질, α .18) + 허리 높이 서리 띠. door: 문틀·손잡이 ──
  // ui-v1 §9-2 ④: 검은 철골 상자가 「감옥」으로 읽혔다 → 원목 틀. 「회의 중」 판독은 HTML 표지판이 진다
  function glassPanel(o) {
    o = o || {};
    const len = Math.max(0.3, Math.round((+o.len || 1.2) * 100) / 100), H = Math.max(0.6, Math.round((+o.height || 2.4) * 100) / 100), door = !!o.door;
    const T = 0.06, F = I.gpFrame, FT = 0.032;                   // 틀 굵기 0.032(1판 0.04–0.05 철골)
    const g = prop1("glassPanel", `gpF2|${len}|${H}|${door ? 1 : 0}`, () => {
      const p = [];
      p.push(part(S.P.box, mulHex(F, 0.92), [0, 0.02, 0], [len, 0.04, T]));                      // 아래 띠(조금 짙게 — 바닥과 갈라지게)
      p.push(part(S.P.box, F, [0, H - FT / 2, 0], [len, FT, T * 0.8]));
      for (const sx of [-1, 1]) p.push(part(S.P.box, F, [sx * (len / 2 - FT / 2), H / 2, 0], [FT, H, T * 0.8]));
      if (door) {
        const dx = len / 2 - FT - Math.min(0.9, len - 0.1);
        p.push(part(S.P.box, F, [dx, H / 2, 0], [FT, H, T * 0.8]));                                // 문틀
        for (const sz of [1, -1]) p.push(part(S.P.box, mulHex(F, 0.7), [dx + 0.08, 0.6, sz * 0.045], [0.022, 0.36, 0.022])); // 손잡이(원목, 양쪽)
      }
      return merge(p);
    });
    const pane = new THREE.Mesh(cached(`gpG2|${len}|${H}`, () => {
      const gl = new THREE.Color(I.glass), fr = new THREE.Color(I.frosted);
      const pos = [], col = [];
      const q = (xa, xb, ya, yb, c, a) => {
        pos.push(xa, ya, 0, xb, ya, 0, xb, yb, 0, xa, ya, 0, xb, yb, 0, xa, yb, 0);
        for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b, a);
      };
      const xa = -len / 2 + 0.03, xb = len / 2 - 0.03, ya = 0.04, yb = H - 0.03;
      // 허리 높이 서리 띠(0.40–0.50 — 2등신 반 사람의 허리 = 회의 탁자 높이 0.48 언저리) — 유리가 「없는 벽」이 아니라 「유리」로 읽히게.
      // 탁자 높이라 앉은 사람의 가슴·머리(셔츠 = 정체성)는 띠 위로 보인다
      const B0 = 0.40, B1 = 0.50;
      if (yb > B1 + 0.05) { q(xa, xb, ya, B0, gl, I.gpGlassA); q(xa, xb, B0, B1, fr, I.frostedA); q(xa, xb, B1, yb, gl, I.gpGlassA); }
      else q(xa, xb, ya, yb, gl, I.gpGlassA);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
      geo.computeVertexNormals(); geo.computeBoundingSphere();
      return geo;
    }), glassPanelMat());
    pane.castShadow = false; pane.receiveShadow = false; pane.renderOrder = 3; pane.name = "glass";
    g.add(pane);
    return fp(g, len, T);
  }
  function column(o) {
    o = o || {};
    const H = +o.height || CEIL_H, conc = o.finish === "concrete";
    const g = prop1("column", `col|${H}|${conc ? 1 : 0}`, () => {
      const p = [], body = conc ? I.concrete : I.white;
      p.push(part(S.P.box, body, [0, H / 2, 0], [0.45, H, 0.45]));
      p.push(part(S.P.box, conc ? mulHex(I.concrete, 0.85) : I.concrete, [0, 0.05, 0], [0.47, 0.1, 0.47]));  // 걸레받이
      if (conc) for (const y of [0.9, 1.8, 2.7]) if (y < H - 0.1) p.push(part(S.P.box, mulHex(I.concrete, 0.92), [0, y, 0], [0.452, 0.012, 0.452])); // 거푸집 이음
      return merge(p);
    });
    return fp(g, 0.45, 0.45);
  }

  // ── 라운지 ──
  const LOUNGE_SEAT = { x: 0, z: 0, ry: 0, table: false, rest: [0.25, SEAT_H, 0.02] };
  function beanBag() {
    const g = prop1("beanBag", "beanBag", () => {
      const p = [], c = I.beanBag;
      p.push(part(S.P.ico2, c, [0, 0.13, 0.02], [0.36, 0.14, 0.33]));
      p.push(part(S.P.ico2, mulHex(c, 0.95), [0, 0.22, 0.04], [0.28, 0.06, 0.24]));        // 앉는 오목(살짝 낮게 보이는 면)
      p.push(part(S.P.ico2, c, [0, 0.31, -0.2], [0.3, 0.22, 0.15], [-0.35, 0, 0]));        // 등
      return merge(p);
    });
    g.userData.seat = Object.assign({}, LOUNGE_SEAT, { z: 0.04, rest: LOUNGE_SEAT.rest.slice() });
    return fp(g, 0.72, 0.7);
  }
  function armchair() {
    const g = prop1("armchair", "armchair", () => {
      const p = [], B = I.sofa, C = I.cushion, W = 0.78;
      p.push(part(S.P.box, B, [0, 0.13, -0.04], [W, 0.16, 0.6]));
      p.push(part(S.P.box, B, [0, 0.38, -0.29], [W, 0.36, 0.12], [-0.06, 0, 0]));
      for (const sx of [-1, 1]) p.push(part(S.P.box, B, [sx * (W / 2 - 0.06), 0.28, -0.04], [0.12, 0.3, 0.62]));
      p.push(part(S.P.box, C, [0, SEAT_H - 0.035, 0.0], [W - 0.26, 0.07, 0.42]));
      p.push(part(S.P.box, C, [0, 0.4, -0.2], [W - 0.28, 0.24, 0.07], [-0.12, 0, 0]));
      for (const sx of [-1, 1]) for (const z of [-0.3, 0.22]) p.push(part(S.P.c6, I.deskSide, [sx * (W / 2 - 0.07), 0.025, z], [0.025, 0.05, 0.025]));
      return merge(p);
    });
    g.userData.seat = Object.assign({}, LOUNGE_SEAT, { rest: LOUNGE_SEAT.rest.slice() });
    return fp(g, 0.78, 0.72);
  }
  function coffeeTable() {
    const g = prop1("coffeeTable", "coffeeTable", () => {
      const p = [], H = 0.28;
      p.push(part(S.P.box, I.deskTop, [0, H - 0.02, 0], [0.9, 0.04, 0.5]));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(part(S.P.box, I.deskLeg, [sx * 0.4, (H - 0.04) / 2, sz * 0.2], [0.03, H - 0.04, 0.03]));
      p.push(part(S.P.box, I.deskSide, [0, 0.08, 0], [0.82, 0.02, 0.42]));                         // 아래 선반
      p.push(part(S.P.box, I.books[1], [-0.18, H + 0.012, 0.02], [0.24, 0.024, 0.17], [0, 0.2, 0]));
      p.push(part(S.P.box, I.books[3], [-0.17, H + 0.034, 0.03], [0.2, 0.02, 0.15], [0, -0.1, 0]));
      p.push(part(S.P.c8, I.potWhite, [0.24, H + 0.05, -0.04], [0.06, 0.1, 0.06]));
      p.push(part(S.P.ico1, I.leaf[2], [0.24, H + 0.15, -0.04], [0.08, 0.07, 0.08]));
      p.push(part(S.P.c8, TH.mug, [0.06, H + 0.04, 0.12], [0.035, 0.08, 0.035]));
      return merge(p);
    });
    return fp(g, 0.9, 0.5);
  }
  function stool() {
    const g = prop1("stool", "stool", () => {
      const p = [];
      p.push(part(S.P.c12, I.beanBag, [0, SEAT_H - 0.03, 0], [0.17, 0.06, 0.17]));
      p.push(part(S.P.c12, I.deskTop, [0, SEAT_H - 0.07, 0], [0.15, 0.02, 0.15]));
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3;
        p.push(stick([Math.sin(a) * 0.08, SEAT_H - 0.08, Math.cos(a) * 0.08], [Math.sin(a) * 0.15, 0, Math.cos(a) * 0.15], 0.014, I.deskSide, 5));
      }
      return merge(p);
    });
    g.userData.seat = Object.assign({}, LOUNGE_SEAT, { rest: LOUNGE_SEAT.rest.slice() });
    return fp(g, 0.36, 0.36);
  }
  // 카페 바 — 쓰는 쪽은 +Z(카메라 쪽, 셀프 탕비실). 높이 0.58 = 2등신 반 사람의 허리 위
  function cafeBar(o) {
    const len = Math.max(1.0, Math.round((+(o && o.len) || 2.4) * 20) / 20);
    const g = prop1("cafeBar", `cafe|${len}`, () => {
      const p = [], H = 0.58, D = 0.6, B = I.cafeBody;
      // 몸통 윗면은 상판 밑(H − 0.035)에서 멈춘다 — H 까지 올렸더니 상판 윗면과 같은 면이 되어 짙은 줄무늬(z 싸움)가 났다
      p.push(part(S.P.box, B, [0, (0.06 + H - 0.035) / 2, -0.02], [len - 0.02, H - 0.095, D - 0.06]));
      p.push(part(S.P.box, mulHex(B, 0.7), [0, 0.03, -0.04], [len - 0.06, 0.06, D - 0.12]));          // 걸레받이(들어간 그림자)
      p.push(part(S.P.box, I.cafeTop, [0, H - 0.0175, 0], [len, 0.035, D]));
      for (let x = -len / 2 + 0.08; x < len / 2 - 0.04; x += 0.12) p.push(part(S.P.box, mulHex(B, 1.28), [x, H / 2 + 0.02, D / 2 - 0.04], [0.05, H - 0.12, 0.012])); // 앞 세로 살
      // 커피 머신(앞이 +Z): 스테인리스 몸 + 짙은 앞판 + 추출구 + 받침 + 위에 데우는 잔
      const mx = -len / 2 + 0.32, T = H;
      p.push(part(S.P.box, I.steel, [mx, T + 0.16, -0.06], [0.36, 0.32, 0.28]));
      p.push(part(S.P.box, I.ink, [mx, T + 0.2, 0.085], [0.3, 0.16, 0.012]));
      p.push(part(S.P.box, "#7FE0B8", [mx + 0.11, T + 0.26, 0.093], [0.03, 0.015, 0.004]));            // 대기 불(작은 초록)
      p.push(part(S.P.c8, I.steelDark, [mx, T + 0.1, 0.06], [0.035, 0.05, 0.035]));
      p.push(part(S.P.box, I.steelDark, [mx, T + 0.012, 0.05], [0.24, 0.024, 0.12]));
      for (const dx of [-0.08, 0.0, 0.08]) p.push(part(S.P.c8, TH.mug, [mx + dx, T + 0.345, -0.06], [0.03, 0.05, 0.03]));
      // 분쇄기
      p.push(part(S.P.box, I.ink, [mx + 0.3, T + 0.1, -0.08], [0.12, 0.2, 0.16]));
      p.push(part(new THREE.ConeGeometry(0.07, 0.12, 6), "#8A6A4E", [mx + 0.3, T + 0.27, -0.08], 1, [Math.PI, 0, 0]));
      // 잔 줄 + 유리병 + 작은 화분
      const cx0 = mx + 0.55;
      for (let i = 0; i < 4; i++) {
        const x = cx0 + i * 0.1;
        if (x > len / 2 - 0.35) break;
        p.push(part(S.P.c12, "#FFFFFF", [x, T + 0.006, 0.08], [0.05, 0.012, 0.05]));
        p.push(part(S.P.c8, TH.mug, [x, T + 0.05, 0.08], [0.034, 0.08, 0.034]));
      }
      p.push(part(S.P.c8, "#E8E2D2", [len / 2 - 0.35, T + 0.09, -0.1], [0.06, 0.18, 0.06]));
      p.push(part(S.P.c8, I.potWhite, [len / 2 - 0.16, T + 0.06, -0.06], [0.07, 0.12, 0.07]));
      leafBlob(p, rng(77), len / 2 - 0.16, T + 0.2, -0.06, 0.1);
      return merge(p);
    });
    return fp(g, len, 0.6);
  }

  // ── 펜던트 — 갓 2.3 높이. setOn(켜짐): 낮엔 아예 안 그린다(ui-v1 §2-3 #3 — 켜짐은 러그 명도가 말한다),
  //    노을·밤엔 밝은 갓을 그리고 켜지면 전구·번짐·바닥 웅덩이. 갓 크기 0.7배(반지름 0.154 · 높이 0.105) ──
  function pendant() {
    const g = new THREE.Group(); g.name = "pendant";
    const body = mesh(cached("pendant2", () => {
      const dome = new THREE.SphereGeometry(1, 12, 4, 0, TAU, 0, Math.PI / 2);
      const rim = new THREE.TorusGeometry(1, 0.06, 4, 16).rotateX(Math.PI / 2);
      const SR = 0.154, SH = 0.105;
      const p = [
        stick([0, 2.3 + SH + 0.03, 0], [0, CEIL_H, 0], 0.0035, I.cord, 4),                // 가는 줄
        part(S.P.c8, I.shadeRim, [0, CEIL_H - 0.01, 0], [0.045, 0.02, 0.045]),            // 천장 받침
        part(dome, I.shade, [0, 2.3, 0], [SR, SH, SR]),                                     // 갓(위로 볼록, 아래 열림)
        part(rim, I.shadeRim, [0, 2.3, 0], [SR, SR, SR]),                                   // 갓 테(아래 가장자리)
        part(S.P.c8, I.shadeRim, [0, 2.3 + SH + 0.012, 0], [0.026, 0.036, 0.026]),         // 소켓
      ];
      dome.dispose(); rim.dispose();
      return merge(p);
    }), pendantMat(), g);
    // 그림자 없음 — 밤 대표광이 「위의 펜던트 빛」이라 제 갓이 바닥에 그림자를 떨어뜨리면 말이 안 되고, 직교 화면에선 갓에서 1.8 단위 아래 엉뚱한 점이 된다
    body.receiveShadow = false; body.castShadow = false;
    const bulb = mesh(cached("bulb2", () => new THREE.SphereGeometry(0.052, 10, 6)), bulbOffMat(), g, [0, 2.285, 0]);
    bulb.castShadow = false;
    const halo = faceCam(mesh(cached("plane", () => new THREE.PlaneGeometry(1, 1)), haloMat(), g, [0, 2.28, 0], [0.6, 0.6, 1]));
    const pool = mesh(cached("planeY", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), poolMat(), g, [0, 0.022, 0], [2.4, 1, 2.4]);
    for (const m of [halo, pool]) { m.castShadow = false; m.receiveShadow = false; m.renderOrder = 2; }
    let on = false;
    function setOn(v) {
      on = !!v;
      bulb.material = on ? bulbOnMat() : bulbOffMat();
      halo.visible = pool.visible = on;
    }
    setOn(false);
    g.userData.setOn = setOn;
    g.userData.isOn = () => on;
    g.userData.hanging = true;   // 바닥을 안 막는다(발자국 0)
    return fp(g, 0, 0);
  }

  // ── 통창 — 바닥부터 천장까지 유리 + 1.2 m 창살 + 얇은 머리틀·창턱. 유리는 경치를 안 가린다(옅은 색 + 반사 줄 몇 개) ──
  function windowWall(o) {
    o = o || {};
    const x0 = +o.x0 || 0, x1 = o.x1 != null ? +o.x1 : 30, z = +o.z || 0, H = +o.height || CEIL_H;
    const root = new THREE.Group(); root.name = "windowWall";
    const n = Math.max(1, Math.round((x1 - x0) / 1.2)), step = (x1 - x0) / n, M = I.mullion;
    // 3판(ui-v1 §9-2 ①): 창살을 가늘게(0.045 → 0.03, 깊이 0.09 → 0.06) — 짙은 굵은 창살 줄이 「창살·우리」로 읽혔다.
    // 틀(창살·머리틀·창턱)은 그림자를 드린다 → 창 뒤에서 드는 해가 바닥에 줄무늬를 놓는다. 유리·바깥 막은 안 드린다
    const SILL = 0.05, HEAD = 0.05, MW = 0.03;
    const p = [];
    p.push(part(S.P.box, M, [(x0 + x1) / 2, SILL / 2, z], [x1 - x0 + 0.04, SILL, 0.12]));              // 창턱
    p.push(part(S.P.box, mulHex(M, 1.5), [(x0 + x1) / 2, SILL + 0.003, z + 0.045], [x1 - x0, 0.006, 0.03])); // 창턱 윗날(빛 받는 선)
    p.push(part(S.P.box, M, [(x0 + x1) / 2, H - HEAD / 2, z], [x1 - x0 + 0.04, HEAD, 0.1]));            // 머리틀
    for (let i = 0; i <= n; i++) p.push(part(S.P.box, M, [x0 + i * step, H / 2, z], [i === 0 || i === n ? 0.045 : MW, H, 0.06]));
    const frame = new THREE.Mesh(merge(p), vcMat(false));
    frame.geometry.userData.own = true;
    frame.castShadow = true; frame.receiveShadow = true; frame.name = "frame";
    root.add(frame);
    // 바깥 막(matte) — 창 바로 바깥에 세운 큰 판, 유리 자리만 뚫렸다. 색 = 바탕면 색(시간대 표 ground = 캔버스 바탕).
    // 한강은 **통창 안에서만** 보이고(ui-v1 §9-2 ② · band 2.3) 창 위·방 옆은 조용한 바탕면이 된다. 직교라 창밖 무대가
    // 화면 어디로든 새어 나오는데(띠 끝·띠 아래·하늘 판), 막 하나가 그걸 전부 덮는다. 그림자는 안 드린다(해가 이 막 뒤에서 온다)
    {
      const zm = z - 0.05, ya = SILL, yb = H - HEAD, FAR = 220, LO = -80, HI = 120, mp = [];
      const mq = (xa, xb, y0, y1) => mp.push(xa, y0, zm, xb, y0, zm, xb, y1, zm, xa, y0, zm, xb, y1, zm, xa, y1, zm);
      mq(x0 - FAR, x0, LO, HI); mq(x1, x1 + FAR, LO, HI); mq(x0, x1, yb, HI); mq(x0, x1, LO, ya);
      const mg = new THREE.BufferGeometry(); mg.setAttribute("position", new THREE.Float32BufferAttribute(mp, 3)); mg.computeBoundingSphere();
      mg.userData.own = true;
      const matte = new THREE.Mesh(mg, matteMat()); matte.name = "matte";
      matte.castShadow = false; matte.receiveShadow = false;
      root.add(matte);
    }
    // 유리: RGBA 정점 색(판 .5 · 반사 줄 .75) × 공유 재질(색·불투명도는 시간대 표)
    const pos = [], col = [], R = rng(9001);
    const quad = (a, b, c, d, al) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) col.push(1, 1, 1, al); };
    const zg = z - 0.005, ya = SILL, yb = H - HEAD;
    quad([x0, ya, zg], [x1, ya, zg], [x1, yb, zg], [x0, yb, zg], 0.5);
    for (let i = 0; i < n; i++) {
      if (R() < 0.45) continue;   // 칸마다 있으면 무늬가 된다 — 절반쯤만
      const xa = x0 + i * step + 0.1 + R() * 0.3, w = 0.06 + R() * 0.12, sk = 0.55 + R() * 0.3, y0 = ya + 0.2 + R() * 0.5, y1 = Math.min(yb - 0.1, y0 + 1.1 + R() * 0.9);
      quad([xa, y0, zg + 0.003], [xa + w, y0, zg + 0.003], [xa + w + (y1 - y0) * sk, y1, zg + 0.003], [xa + (y1 - y0) * sk, y1, zg + 0.003], 0.75);
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    gg.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
    gg.computeBoundingSphere();
    gg.userData.own = true;
    const glass = new THREE.Mesh(gg, glassWinMat());
    glass.castShadow = false; glass.receiveShadow = false; glass.renderOrder = 3; glass.name = "glass";
    root.add(glass);
    root.userData.rect = { x0, x1, z0: z - 0.08, z1: z + 0.08 };
    return { root };
  }

  // ════ 창밖 한강 ═════════════════════════════════════════════════
  // 직교 카메라라 「멀다」는 크기로 못 말한다 — 화면 띠(창턱선 위로 잰 화면 높이 s)에 무엇이 오나로 구도를 짠다.
  //   땅·강(수평면)은 깊이 dz 가 화면 높이로: s = KZ·dz + KY·y (KZ = sin el·cos az ≈ 0.63, KY = cos el ≈ 0.77)
  //   그래서 땅을 바닥 아래 6k 에 두면 창턱선에 걸리는 깊이가 7.3k — 그 앞(건물 발치)은 바닥판에 가려 안 보인다.
  //   구도 높이 band(기본 3.6 = 스카이라인 꼭대기 화면 높이) 하나로 k = band/4.6 배 해서 전부 같이 줄고 는다.
  //   먼 것은 대기 원근(정점에 구운 안개 섞기)·작은 크기·윗면이 보이는 내려다봄으로 「멀고 높다」를 말한다.
  const K = { bld0: 0, bld1: 1, bld2: 2, win: 3, hill: 4, hillFar: 5, deck: 6, struct: 7, led: 8, lamp: 9, park0: 10, park1: 11, path: 12,
    parkLamp: 13, bank: 14, road: 15, ground: 16, farPark: 17, trunk: 18, cloud: 19, avia: 20, moon: 21, sun: 22, N: 23 };
  function envPal(tod) {
    const C = S.envPal || (S.envPal = {});
    if (C[tod]) return C[tod];
    const E = ENV[tod], P = [], EM = [];
    const set = (id, hex, em) => { P[id] = new THREE.Color(hex); EM[id] = !!em; };
    set(K.bld0, E.bld[0]); set(K.bld1, E.bld[1] || E.bld[0]); set(K.bld2, E.bld[2] || E.bld[0]);
    set(K.win, E.win || E.bld[0]);
    set(K.hill, E.hill); set(K.hillFar, E.hillFar || mixHex(E.hill, E.haze, 0.3));
    set(K.deck, E.deck); set(K.struct, E.struct);
    set(K.led, E.bridgeLed || E.struct, !!E.bridgeLed); set(K.lamp, E.bridgeLamp || E.struct, !!E.bridgeLamp);
    set(K.park0, E.park[0]); set(K.park1, E.park[1] || mulHex(E.park[0], 1.14));
    set(K.path, E.path || mulHex(E.park[0], 1.3)); set(K.parkLamp, E.parkLamp || mulHex(E.park[0], 1.1), !!E.parkLamp);
    // K.ground = 맞은편 도시 바닥(cityGround) — 바탕면 ground(방이 놓인 면)와 다른 것
    set(K.bank, E.bank); set(K.road, E.road); set(K.ground, E.cityGround); set(K.farPark, E.farPark); set(K.trunk, E.trunk);
    set(K.cloud, E.cloud); set(K.avia, E.avia || "#000000", !!E.avia); set(K.moon, E.moon || "#000000", !!E.moon); set(K.sun, E.sun || "#000000", !!E.sun);
    const l = E.out.L, ll = Math.hypot(l[0], l[1], l[2]) || 1;
    return (C[tod] = {
      E, P, EM, haze: new THREE.Color(E.haze), cloudShade: new THREE.Color(E.cloudShade),
      lit: (E.winLit || []).map(h => new THREE.Color(h)), win: E.win ? new THREE.Color(E.win) : null,
      L: [l[0] / ll, l[1] / ll, l[2] / ll],
    });
  }
  // 창밖 정점 묶음 — 위치·면 법선·색 열쇠·창 몸 열쇠·안개 몫·난수(창 켜짐)를 정점마다 들고, 시간대가 바뀌면 색만 다시 계산한다
  function outBuf() {
    const pos = [], nrm = [], key = [], aux = [], hz = [], rr = [];
    const B = { pos, nrm, key, aux, hz, rr };
    const _a = [0, 0, 0], _b = [0, 0, 0];
    B.tri = (a, b, c, k, h, r, ax) => {
      _a[0] = b[0] - a[0]; _a[1] = b[1] - a[1]; _a[2] = b[2] - a[2];
      _b[0] = c[0] - a[0]; _b[1] = c[1] - a[1]; _b[2] = c[2] - a[2];
      let nx = _a[1] * _b[2] - _a[2] * _b[1], ny = _a[2] * _b[0] - _a[0] * _b[2], nz = _a[0] * _b[1] - _a[1] * _b[0];
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (const v of [a, b, c]) { pos.push(v[0], v[1], v[2]); nrm.push(nx, ny, nz); key.push(k); aux.push(ax || 0); hz.push(h || 0); rr.push(r || 0); }
    };
    // 네 점 면 — out(바깥 방향)과 감김이 어긋나면 뒤집는다(MeshBasic 은 앞면만 그린다)
    B.face = (a, b, c, d, out, k, h, r, ax) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * out[0] + ny * out[1] + nz * out[2] < 0) { B.tri(a, c, b, k, h, r, ax); B.tri(a, d, c, k, h, r, ax); }
      else { B.tri(a, b, c, k, h, r, ax); B.tri(a, c, d, k, h, r, ax); }
    };
    // 상자 — 바닥 가운데 (cx, y0, cz). 보이는 면만(윗면·앞(+z)·오른쪽(+x)) — 카메라가 앞 오른쪽 위라 나머지 셋은 영영 안 보인다
    B.box = (cx, y0, cz, w, h, d, k, hv, left) => {
      const xa = cx - w / 2, xb = cx + w / 2, y1 = y0 + h, zf = cz + d / 2, zb = cz - d / 2;
      B.face([xa, y1, zf], [xb, y1, zf], [xb, y1, zb], [xa, y1, zb], [0, 1, 0], k, hv);
      B.face([xa, y0, zf], [xb, y0, zf], [xb, y1, zf], [xa, y1, zf], [0, 0, 1], k, hv);
      B.face([xb, y0, zf], [xb, y0, zb], [xb, y1, zb], [xb, y1, zf], [1, 0, 0], k, hv);
      if (left) B.face([xa, y0, zb], [xa, y0, zf], [xa, y1, zf], [xa, y1, zb], [-1, 0, 0], k, hv);
    };
    // a → b 각기둥(단면 t×t) — 다리 구조·가로등 기둥
    B.beam = (a, b, t, k, hv) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz) || 1;
      const d = [dx / L, dy / L, dz / L];
      let s = [d[2], 0, -d[0]]; let sl = Math.hypot(s[0], s[2]); if (sl < 1e-4) { s = [1, 0, 0]; sl = 1; }
      s = [s[0] / sl * t / 2, 0, s[2] / sl * t / 2];
      const u = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]];
      const ul = Math.hypot(u[0], u[1], u[2]) || 1; for (let i = 0; i < 3; i++) u[i] = u[i] / ul * t / 2;
      const P = (o, i, j) => [o[0] + s[0] * i + u[0] * j, o[1] + s[1] * i + u[1] * j, o[2] + s[2] * i + u[2] * j];
      for (const [i0, j0, i1, j1, oi, oj] of [[1, 1, -1, 1, 0, 1], [1, -1, 1, 1, 1, 0], [-1, -1, 1, -1, 0, -1], [-1, 1, -1, -1, -1, 0]]) {
        const out = [s[0] * oi + u[0] * oj, s[1] * oi + u[1] * oj, s[2] * oi + u[2] * oj];
        B.face(P(a, i0, j0), P(a, i1, j1), P(b, i1, j1), P(b, i0, j0), out, k, hv);
      }
    };
    // 사각뿔(보이는 세 면만, 삼각형 3) — 먼 나무. 정20면체(20)로 2–3 px 짜리 나무 수백 그루를 그렸더니 7k 를 먹었다
    B.pyr = (cx, y0, cz, r, h, k, hv) => {
      const top = [cx, y0 + h, cz], P = [[cx - r, y0, cz], [cx, y0, cz + r], [cx + r, y0, cz], [cx, y0, cz - r]];
      for (let i = 0; i < 3; i++) {
        const a = P[i], b = P[i + 1], ox = (a[0] + b[0]) / 2 - cx, oz = (a[2] + b[2]) / 2 - cz;
        const ux = b[0] - a[0], uz = b[2] - a[2], vx = top[0] - a[0], vy = h, vz = top[2] - a[2];
        const nx = 0 * vz - uz * vy, nz = ux * vy - 0 * vx;   // (b−a)×(top−a) 의 x·z
        if (nx * ox + nz * oz >= 0) B.tri(a, b, top, k, hv); else B.tri(b, a, top, k, hv);
      }
    };
    // 기존 도형(정20면체 등)을 옮겨 붙인다 — 나무 머리·구름
    B.geo = (g, cx, cy, cz, sx, sy, sz, rotY, k, hv) => {
      const src = g.index ? g.toNonIndexed() : g, pa = src.attributes.position.array, c = Math.cos(rotY || 0), s = Math.sin(rotY || 0);
      const v = i => { const x = pa[i] * sx, y = pa[i + 1] * sy, z = pa[i + 2] * sz; return [cx + x * c + z * s, cy + y, cz - x * s + z * c]; };
      for (let i = 0; i < pa.length; i += 9) B.tri(v(i), v(i + 3), v(i + 6), k, hv);
      if (src !== g) src.dispose();
    };
    B.build = () => {
      const g = new THREE.BufferGeometry(), n = pos.length / 3;
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      g.computeBoundingBox(); g.computeBoundingSphere();
      g.userData.meta = { n, nrm: new Float32Array(nrm), key: new Uint8Array(key), aux: new Uint8Array(aux), hz: new Float32Array(hz), rr: new Float32Array(rr) };
      return g;
    };
    return B;
  }
  const _tc = new THREE.Color();
  function paintOut(geo, tod) {
    const M = geo.userData.meta, Lp = envPal(tod), E = Lp.E, O = E.out, col = geo.attributes.color.array, L = Lp.L;
    for (let i = 0; i < M.n; i++) {
      const id = M.key[i], r = M.rr[i];
      let emis = false;
      const ny = M.nrm[i * 3 + 1];
      if (id === K.win) {
        const body = Lp.P[M.aux[i]];
        if (Lp.lit.length && r < E.litFrac) {
          const f = (r * 97.31) % 1, lc = Lp.lit.length > 1 && f > 0.62 ? Lp.lit[1] : Lp.lit[0];
          _tc.copy(lc).multiplyScalar(0.72 + 0.28 * ((r * 41.7) % 1)); emis = true;
        } else if (Lp.win) _tc.copy(Lp.win).multiplyScalar(0.84 + 0.16 * ((r * 7.13) % 1)).lerp(body, 0.12);
        else _tc.copy(body).lerp(Lp.haze, 0.2 + 0.1 * ((r * 7.13) % 1));
      } else if (id === K.cloud) {
        _tc.copy(Lp.cloudShade).lerp(Lp.P[K.cloud], Math.min(1, Math.max(0, 0.45 + 0.65 * ny)));
        emis = true;   // 구름 음영은 위 줄에서 이미 정했다
      } else { _tc.copy(Lp.P[id]); emis = Lp.EM[id]; }
      let sh = 1;
      if (!emis) sh = O.amb + O.top * Math.max(0, ny) + O.key * Math.max(0, M.nrm[i * 3] * L[0] + ny * L[1] + M.nrm[i * 3 + 2] * L[2]);
      const h = Math.min(1, M.hz[i] * E.hazeK * (emis && id !== K.cloud ? 0.3 : 1));
      col[i * 3] = _tc.r * sh * (1 - h) + Lp.haze.r * h;
      col[i * 3 + 1] = _tc.g * sh * (1 - h) + Lp.haze.g * h;
      col[i * 3 + 2] = _tc.b * sh * (1 - h) + Lp.haze.b * h;
    }
    geo.attributes.color.needsUpdate = true;
  }
  // 빛 번짐 판 묶음(가산 혼합) — 정점 색이 빛 세기. 꺼진 시간대엔 검정(= 안 보임)
  function paintGlow(geo, tod) {
    const M = geo.userData.meta, Lp = envPal(tod), col = geo.attributes.color.array;
    for (let i = 0; i < M.n; i++) {
      const id = M.key[i], on = Lp.EM[id], a = on ? M.hz[i] : 0;   // 번짐 판은 hz 칸에 세기를 싣는다
      const c = Lp.P[id];
      col[i * 3] = c.r * a; col[i * 3 + 1] = c.g * a; col[i * 3 + 2] = c.b * a;
    }
    geo.attributes.color.needsUpdate = true;
  }
  function riverView(o) {
    o = o || {};
    const x0 = o.x0 != null ? +o.x0 : 0, x1 = o.x1 != null ? +o.x1 : 30, zw = +o.z || 0, fy = +o.floorY || 0;
    // margin: x0..x1 밖으로 더 까는 폭(깊이에 따른 화면 밀림은 따로 보정한다). x0·x1 을 이미 화면 폭만큼 넓혀 넘기면 0 이면 된다
    // band 기본 2.3(ui-v1 §9-2 ② — §2-3 #6 의 3.6 을 뒤집었다): 한강은 통창 안에서만. 창 밖 나머지는 windowWall 의 바깥 막이 덮는다
    const band = o.band > 0 ? +o.band : 2.3, k = band / 4.6, mg = o.margin != null ? +o.margin : 4;
    const R = rng(o.seed || 20261106);
    const CA = Math.cos(CAM_AZ), SA = Math.sin(CAM_AZ), CE = Math.cos(CAM_EL), SE = Math.sin(CAM_EL);
    const KY = CE, KZ = SE * CA, SH = SA / CA;
    const root = new THREE.Group(); root.name = "riverView";
    const stage = new THREE.Group(); stage.name = "riverStage"; stage.position.set(0, fy, zw); root.add(stage);
    // 스테이지 좌표: x = 월드 x, y = 바닥 위 높이, z = 창 평면 기준(밖이 −). 아래 배치 숫자는 k=1 단위(× k 해서 쓴다)
    const GY = -6 * k, WY = -6.12 * k;
    const yAt = (s, dz) => (s * k - KZ * dz * k) / KY;            // 깊이 dz(k=1) 에서 화면 높이 s(k=1) 가 되는 y
    const xA = dz => x0 - mg - SH * dz * k - 1, xB = dz => x1 + mg - SH * dz * k + 1;   // 깊이마다 화면에서 사무실 폭을 덮는 x 범위
    const Z = dz => -dz * k;
    const city = outBuf(), glow = outBuf();
    const gq = (cx, cy, cz, sx, sy, kk, a) => {   // 카메라를 보는 번짐 판
      const rx = CA * sx, rz = -SA * sx, ux = -SA * SE * sy, uy = CE * sy, uz = -CA * SE * sy;
      glow.face([cx - rx - ux, cy - uy, cz - rz - uz], [cx + rx - ux, cy - uy, cz + rz - uz], [cx + rx + ux, cy + uy, cz + rz + uz], [cx - rx + ux, cy + uy, cz - rz + uz], [SA, SE, CA], kk, a);
    };
    const wq = (cx, cz, h, w, len, kk, a) => {    // 물 위 반사 줄 — 높이 h 의 불빛이 비치는 자리(시선 쪽으로 h·cot el)부터 시선 방향으로 길게
      const off = h * CE / SE, mx = cx + SA * off, mz = cz + CA * off, y = WY + 0.004 * k;
      const px = CA * w, pz = -SA * w, vx = SA * len, vz = CA * len;
      glow.face([mx - px - vx, y, mz - pz - vz], [mx + px - vx, y, mz + pz - vz], [mx + px + vx, y, mz + pz + vz], [mx - px + vx, y, mz - pz + vz], [0, 1, 0], kk, a);
    };
    const traffic = [];   // [a, b, width] — 차가 다니는 길 가운데 선(강변도로 · 다리 둘)
    const blds = [];      // 반사 띠용 { x, w, dz, h }

    // ── 이쪽 강변(바닥 아래 6k): 잔디·길·나무·가로등 — 창턱선 바로 위 얇은 띠로만 보인다 ──
    // 땅은 깊이 7.15 부터만 깐다: 그보다 앞(건물 발치)은 창턱선 아래라 사무실 바닥에 가린다. 깔면 사무실 **옆**으로 잔디가 새어 나와
    // 「땅 위 1층 사무실」로 읽혔다(1차 촬영). 사무실 옆 창턱선 아래는 캔버스 바탕(ENV.clear)이 보이는 게 맞다
    const NEAR0 = 7.15;
    city.face([xA(7.9), GY, Z(NEAR0)], [xB(NEAR0), GY, Z(NEAR0)], [xB(7.9), GY, Z(7.95)], [xA(7.9), GY, Z(7.95)], [0, 1, 0], K.park0, 0);
    for (let x = xA(7.9); x < xB(7.2); x += (0.8 + R() * 1.4) * k) {
      const w = (0.5 + R() * 1.2) * k, z0 = NEAR0 + R() * 0.5, z1 = Math.min(7.9, z0 + 0.2 + R() * 0.3);
      city.face([x, GY + 0.002 * k, Z(z0)], [x + w, GY + 0.002 * k, Z(z0)], [x + w, GY + 0.002 * k, Z(z1)], [x, GY + 0.002 * k, Z(z1)], [0, 1, 0], K.park1, 0);
    }
    city.face([xA(7.6), GY + 0.004 * k, Z(7.36)], [xB(7.4), GY + 0.004 * k, Z(7.36)], [xB(7.4), GY + 0.004 * k, Z(7.5)], [xA(7.6), GY + 0.004 * k, Z(7.5)], [0, 1, 0], K.path, 0);
    city.face([xA(8.1), GY, Z(7.95)], [xB(7.9), GY, Z(7.95)], [xB(7.9), WY - 0.02 * k, Z(8.12)], [xA(8.1), WY - 0.02 * k, Z(8.12)], [0, 0.6, 0.8], K.bank, 0);
    // 나무는 보이는 땅(깊이 NEAR0 부터) 위에만 — 그보다 앞에 심으면 사무실 옆 페이드 띠 위에 떠 보였다(픽스처 확대 실측).
    // 「사무실 폭 안이면 앞에도 심는다」는 x0·x1 이 사무실 폭이라는 가정이었는데, 바닥 모듈은 화면 폭만큼 넓혀(−18 … W+18) 넘긴다
    for (let x = xA(7.9); x < xB(NEAR0); x += (0.2 + R() * 0.28) * k) {
      const dz = NEAR0 + Math.pow(R(), 0.8) * (7.88 - NEAR0), s = (0.1 + R() * 0.07) * k, hgt = (0.16 + R() * 0.14) * k;
      if (dz > 7.25 && dz < 7.6) continue;   // 길 위엔 안 심는다
      city.box(x, GY, Z(dz), 0.022 * k, hgt * 0.6, 0.022 * k, K.trunk, 0);

      city.geo(S.P.ico0, x, GY + hgt * 0.6 + s * 0.6, Z(dz), s, s * (0.9 + R() * 0.4), s, R() * 3, R() < 0.5 ? K.park0 : K.park1, 0);
    }
    const parkLamps = [];
    for (let x = xA(7.3) + 0.4; x < xB(7.3); x += 0.85 * k) {
      const h = 0.16 * k, z = Z(7.33);
      city.beam([x, GY, z], [x, GY + h, z], 0.01 * k, K.struct, 0);
      city.box(x, GY + h, z, 0.026 * k, 0.014 * k, 0.026 * k, K.parkLamp, 0);
      gq(x, GY + h + 0.007 * k, z, 0.07 * k, 0.07 * k, K.parkLamp, 0.6);
      parkLamps.push(x);
    }

    // ── 강 (셰이더 한 장 — 물결·반사 띠·해 반사) ──
    const DZN = 8.04, DZF = 10.72;
    const profW = 1024, prof = new Uint8Array(profW * 4), profTex = new THREE.DataTexture(prof, profW, 1, THREE.RGBAFormat);
    profTex.magFilter = profTex.minFilter = THREE.LinearFilter; profTex.needsUpdate = true;
    const pX0 = xA(DZF) - 2, pX1 = xB(DZN) + 2;
    const uni = {
      uT: { value: 0 }, uK: { value: k }, uSH: { value: SH }, uDz: { value: new THREE.Vector2(DZN * k, DZF * k) },
      uNear: { value: new THREE.Color() }, uFar: { value: new THREE.Color() }, uHi: { value: new THREE.Color() }, uGl: { value: new THREE.Color() },
      uHiA: { value: 0.5 }, uReflA: { value: 0.5 }, uGlA: { value: 0 }, uSun: { value: new THREE.Vector3(0, 14.45 * k, 1.2 * k) },
      uPX: { value: new THREE.Vector2(pX0, pX1) }, uProf: { value: profTex },
    };
    const riverMat = new THREE.ShaderMaterial({
      uniforms: uni,
      vertexShader: "varying vec2 vP;\nvoid main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: [
        "uniform float uT, uK, uSH, uHiA, uReflA, uGlA; uniform vec2 uDz, uPX; uniform vec3 uNear, uFar, uHi, uGl, uSun; uniform sampler2D uProf; varying vec2 vP;",
        "void main(){",
        "  float dz = -vP.y, x = vP.x, v = clamp((dz - uDz.x) / (uDz.y - uDz.x), 0.0, 1.0);",
        "  vec3 col = mix(uNear, uFar, v * v * (3.0 - 2.0 * v));",
        "  float zs = dz / uK, xs = x / uK;",
        // 물결: 가로로 긴 잔줄 두 겹 + 가로 끊김 — 시간에 따라 천천히 흐른다
        "  float a = sin(zs * 30.0 + sin(xs * 0.55 + uT * 0.33) * 2.2 + uT * 0.75);",
        "  float b = sin(zs * 63.0 + sin(xs * 1.7 - uT * 0.47) * 1.4 - uT * 1.15 + xs * 0.17);",
        "  float c = 0.5 + 0.5 * sin(xs * 2.3 + zs * 7.0 - uT * 0.38);",
        "  float w = a * 0.55 + b * 0.45, rip = smoothstep(0.6, 1.0, w) * (0.3 + 0.7 * c);",
        "  col += uHi * rip * uHiA * (0.5 + 0.5 * v);",
        // 맞은편 불빛 반사: 화면에서 곧게 아래로 = 시선 방향으로(x 를 깊이만큼 민다)
        "  float xF = x + uSH * (dz - uDz.y) + (sin(zs * 53.0 + uT * 1.3) * 0.016 + sin(zs * 23.0 - uT * 0.8) * 0.01) * uK;",
        "  vec4 pr = texture2D(uProf, vec2((xF - uPX.x) / (uPX.y - uPX.x), 0.5));",
        // 끊김: 물결 마루마다 반사가 토막 난다(가로로 짧은 빛 조각이 세로로 늘어선 꼴)
        "  float brk = smoothstep(0.05, 0.75, 0.5 + 0.5 * sin(zs * 82.0 + sin(xs * 4.1 + uT * 0.8) * 2.3 + uT * 1.4));",
        "  float fall = smoothstep(0.3, 1.0, v) * (0.12 + 0.88 * brk) * (0.6 + 0.4 * smoothstep(-0.4, 0.8, w));",
        "  col += pr.rgb * pr.a * fall * uReflA;",
        // 해 반사 띠(노을) — 해 바로 아래로, 가까울수록 넓게
        "  float xg = x + uSH * (dz - uSun.y), gw = uSun.z * (0.45 + 0.9 * (1.0 - v)), g = exp(-pow((xg - uSun.x) / gw, 2.0));",
        "  col += uGl * g * (0.38 + 1.1 * rip + 0.45 * smoothstep(0.1, 1.0, w)) * uGlA;",
        "  gl_FragColor = vec4(col, 1.0);",
        "  #include <colorspace_fragment>",
        "}",
      ].join("\n"),
    });
    const rg = new THREE.BufferGeometry();
    {
      const xa = xA(DZF) - 1, xb = xB(DZN) + 1, za = Z(DZN - 0.1), zb = Z(DZF + 0.06);
      rg.setAttribute("position", new THREE.Float32BufferAttribute([xa, WY, za, xb, WY, za, xb, WY, zb, xa, WY, za, xb, WY, zb, xa, WY, zb], 3));
      rg.computeBoundingSphere();
    }
    const river = new THREE.Mesh(rg, riverMat); river.name = "river";

    // ── 맞은편 강변: 둑 · 강변 공원 · 강변도로 · 도시 바닥 ──
    city.face([xA(10.74), WY - 0.02 * k, Z(10.6)], [xB(10.6), WY - 0.02 * k, Z(10.6)], [xB(10.74), GY, Z(10.74)], [xA(10.74), GY, Z(10.74)], [0, 0.6, 0.8], K.bank, 0.1);
    city.face([xA(11), GY, Z(10.74)], [xB(10.74), GY, Z(10.74)], [xB(11), GY, Z(11.0)], [xA(11), GY, Z(11.0)], [0, 1, 0], K.farPark, 0.15);
    city.face([xA(11.14), GY, Z(11.0)], [xB(11), GY, Z(11.0)], [xB(11.14), GY, Z(11.14)], [xA(11.14), GY, Z(11.14)], [0, 1, 0], K.road, 0.15);
    traffic.push([[xA(11.07), GY + 0.003 * k, Z(11.07)], [xB(11.07), GY + 0.003 * k, Z(11.07)], 0.11 * k]);
    city.face([xA(12.9), GY, Z(11.14)], [xB(11.14), GY, Z(11.14)], [xB(12.9), GY, Z(12.9)], [xA(12.9), GY, Z(12.9)], [0, 1, 0], K.ground, 0.35);
    for (let x = xA(10.9); x < xB(10.9); x += (0.16 + R() * 0.3) * k) {
      const s = (0.045 + R() * 0.03) * k, dz = 10.8 + R() * 0.16;
      city.pyr(x, GY, Z(dz), s, s * 2.2, K.farPark, 0.2);
    }
    const farLamps = [];
    for (let x = xA(11.0); x < xB(11.0); x += 0.4 * k) farLamps.push(x);

    // ── 빌딩: 앞줄(높다, 도심 두 무리) · 가운데 줄 · 뒷줄(낮고 흐리다). 앞면에만 창(층마다 몇 칸) ──
    const cA = x0 + 0.3 * (x1 - x0), cB = x0 + 0.76 * (x1 - x0);
    const tall = x => 0.5 + 1.25 * Math.exp(-Math.pow((x - cA) / (6.5 * Math.max(0.7, k)), 2)) + 0.95 * Math.exp(-Math.pow((x - cB) / (5.5 * Math.max(0.7, k)), 2));
    const avia = [], plan = [];
    // 빌딩은 먼저 목록만 모은다 → 창 수를 세어 예산(WIN_BUDGET)을 넘으면 칸을 고르게 키운 뒤 짓는다.
    // 넘겨받는 x 범위가 넓을수록(바닥 모듈은 화면 폭만큼 ±18 을 준다) 창이 늘어 삼각형 44k 까지 갔다 — 폭과 무관하게 묶는다
    function building(cx, dz, w, d, h, type, hzv) { plan.push([cx, dz, w, d, h, type, hzv]); }
    // 창 칸: 층 높이 fh, 칸 cw. 판상 아파트 = 촘촘한 층·좁은 칸(세대), 유리탑 = 층마다 칸 둘셋, 낮은 사무동 = 띠창.
    // 뒷줄(흐린 쪽)은 칸을 키운다 — 1–2 px 짜리 창 수천 개가 삼각형 예산을 먹었다(창이 도시 삼각형의 ~80%)
    const cellOf = (type, hzv, s) => {
      const far = (hzv > 0.6 ? 1.6 : hzv > 0.3 ? 1.25 : 1) * s * k;
      return [(type === "slab" ? 0.058 : 0.072) * far, (type === "slab" ? 0.11 : type === "tower" ? 0.13 : 0.24) * far];
    };
    const winCount = s => plan.reduce((n, [, , w, , h, type, hzv]) => { const [fh, cw] = cellOf(type, hzv, s); return n + Math.max(0, Math.floor((h - 0.05 * k) / fh)) * Math.max(1, Math.floor((w - 0.04 * k) / cw)); }, 0);
    function emitBuilding(cx, dz, w, d, h, type, hzv, ws) {
      const bk = type === "slab" ? K.bld1 : (R() < 0.5 ? K.bld0 : K.bld2), z = Z(dz), y0 = GY;
      city.box(cx, y0, z, w, h, d, bk, hzv);
      const [fh, cw] = cellOf(type, hzv, ws);
      const floors = Math.floor((h - 0.05 * k) / fh), cols = Math.max(1, Math.floor((w - 0.04 * k) / cw));
      const gx = (w - cols * cw) / 2, zf = z + d / 2 + 0.003 * k;
      for (let f = 0; f < floors; f++) {
        const ya = y0 + 0.04 * k + f * fh, yb = ya + fh * (type === "slab" ? 0.5 : 0.62);
        for (let c = 0; c < cols; c++) {
          const xa = cx - w / 2 + gx + c * cw + cw * 0.14, xb = xa + cw * 0.72, r = R();
          city.face([xa, ya, zf], [xb, ya, zf], [xb, yb, zf], [xa, yb, zf], [0, 0, 1], K.win, hzv, r, bk);
        }
      }
      if (type === "tower" && h > 1.4 * k) {
        if (R() < 0.55) city.box(cx, y0 + h, z, w * 0.62, h * 0.07, d * 0.62, bk, hzv);             // 꼭대기 들여쌓기
        else city.beam([cx, y0 + h, z], [cx, y0 + h + 0.22 * k, z], 0.012 * k, K.struct, hzv);     // 안테나
      }
      if (R() < 0.35) city.box(cx + (R() - 0.5) * w * 0.4, y0 + h, z, w * 0.25, 0.04 * k, d * 0.3, K.struct, hzv); // 옥상 설비
      blds.push({ x: cx, w, dz: dz * k, h, z: z + d / 2, dzF: dz });
      if (type === "tower" && h > 1.3 * k && dz < 11.9) avia.push([cx, y0 + h + (h > 1.4 * k ? 0.06 * k : 0.02 * k), z]);
    }
    for (let x = xA(11.5); x < xB(11.5);) {
      const tf = tall(x), r = R(), type = r < 0.24 ? "slab" : r < 0.36 ? "mid" : "tower";
      const w = (type === "slab" ? 0.9 + R() * 0.6 : type === "mid" ? 0.5 + R() * 0.35 : 0.34 + R() * 0.4) * k;
      const h = (type === "slab" ? 0.55 + R() * 0.4 : type === "mid" ? 0.35 + R() * 0.35 : (0.45 + R() * 0.7) * tf) * k;
      const d = (type === "slab" ? 0.22 : 0.3 + R() * 0.2) * k;
      building(x + w / 2, 11.22 + d / k / 2 + R() * 0.12, w, d, h, type, 0.12);
      x += w + (0.03 + R() * 0.22) * k;
    }
    for (let x = xA(12.1); x < xB(12.1);) {
      const type = R() < 0.4 ? "slab" : "tower", w = (type === "slab" ? 0.8 + R() * 0.5 : 0.35 + R() * 0.35) * k;
      const h = (type === "slab" ? 0.5 + R() * 0.35 : (0.5 + R() * 0.6) * (0.6 + 0.5 * tall(x))) * k, d = 0.25 * k;
      building(x + w / 2, 11.9 + R() * 0.3, w, d, h, type, 0.42);
      x += w + (0.05 + R() * 0.2) * k;
    }
    for (let x = xA(12.6); x < xB(12.6);) {
      const w = (0.4 + R() * 0.7) * k, h = (0.25 + R() * 0.45) * (0.7 + 0.35 * tall(x)) * k, d = 0.25 * k;
      building(x + w / 2, 12.4 + R() * 0.3, w, d, h, R() < 0.5 ? "slab" : "mid", 0.68);
      x += w + (0.02 + R() * 0.15) * k;
    }
    const WIN_BUDGET = 6000;   // 창 6000 = 삼각형 12k(창밖 전체 목표 ~40k 의 3할)
    let winScale = 1;
    while (winCount(winScale) > WIN_BUDGET && winScale < 2.5) winScale *= 1.06;
    for (const b of plan) emitBuilding(b[0], b[1], b[2], b[3], b[4], b[5], b[6], winScale);

    // ── 다리 둘(일반 아치 · 트러스) — 이쪽 둑에서 오른쪽 먼 쪽으로 비스듬히. 방위 12° 카메라가 옆모습을 거의 정면으로 본다 ──
    const lampPts = [];
    function bridge(xn, ang, kind) {
      const dzA = 7.75, dzB = 10.95, dzr = (dzB - dzA) * k, dxr = dzr / Math.tan(ang);
      const DY = WY + 0.15 * k, TH2 = 0.05 * k, BW = 0.14 * k;
      const A = [xn, DY, Z(dzA)], B = [xn + dxr, DY, Z(dzB)], L = Math.hypot(dxr, dzr);
      const d = [dxr / L, 0, -dzr / L], n = [dzr / L, 0, dxr / L];     // 진행 방향 · 카메라 쪽 옆 방향
      const at = (t, side, up) => [A[0] + (B[0] - A[0]) * t + n[0] * side, DY + up, A[2] + (B[2] - A[2]) * t + n[2] * side];
      const hb = BW / 2;
      // 상판: 윗면 + 카메라 쪽 옆면(두께) + 반대쪽 옆면은 안 보임
      city.face(at(0, hb, 0), at(1, hb, 0), at(1, -hb, 0), at(0, -hb, 0), [0, 1, 0], K.deck, 0.1);
      city.face(at(0, hb, -TH2), at(1, hb, -TH2), at(1, hb, 0), at(0, hb, 0), n, K.struct, 0.1);
      // 상판 옆 LED 줄 — 밤 다리는 「빛의 선」으로 읽힌다(낮엔 표 값이 없어 구조색으로 묻힌다)
      city.face(at(0, hb + 0.002 * k, -TH2 * 0.55), at(1, hb + 0.002 * k, -TH2 * 0.55), at(1, hb + 0.002 * k, -TH2 * 0.25), at(0, hb + 0.002 * k, -TH2 * 0.25), n, K.led, 0.05);
      // 이쪽·저쪽 둑에 닿는 비탈(접속부)
      const tN = (8.1 - dzA) * k / dzr, tF = (10.62 - dzA) * k / dzr;
      const piers = kind === "arch" ? [tN, tN + (tF - tN) / 3, tN + 2 * (tF - tN) / 3, tF] : Array.from({ length: 7 }, (_, i) => tN + (tF - tN) * i / 6);
      for (const t of piers) {
        const c = at(t, 0, 0);
        city.box(c[0], WY, c[2], 0.05 * k, DY - WY - TH2, 0.1 * k, K.struct, 0.1);
      }
      if (kind === "arch") {
        for (let i = 0; i < 3; i++) {
          const ta = piers[i], tb = piers[i + 1], N = 10, ah = 0.24 * k;
          let prev = null;
          for (let j = 0; j <= N; j++) {
            const u = j / N, t = ta + (tb - ta) * u, y = ah * 4 * u * (1 - u), p = at(t, 0, y);
            if (prev) city.beam(prev, p, 0.026 * k, K.led, 0.1);          // 아치 갈비 = 조명 줄(낮엔 구조색)
            if (j > 0 && j < N && j % 2 === 0) city.beam(at(t, 0, 0), p, 0.007 * k, K.struct, 0.1);
            if (j % 2 === 1) { gq(p[0], p[1], p[2], 0.11 * k, 0.11 * k, K.led, 0.38); lampPts.push([p[0], p[1], p[2], K.led]); }
            prev = p;
          }
        }
      } else {
        // 와렌 트러스: 윗현 + 지그재그 빗재 — 가운데 마디만
        const ta = piers[2], tb = piers[4], N = 8, th = 0.15 * k;
        city.beam(at(ta, 0, th), at(tb, 0, th), 0.024 * k, K.led, 0.1);   // 윗현 = 조명 줄
        for (let j = 0; j < N; j++) {
          const t0 = ta + (tb - ta) * j / N, t1 = ta + (tb - ta) * (j + 1) / N;
          city.beam(j % 2 ? at(t0, 0, th) : at(t0, 0, 0), j % 2 ? at(t1, 0, 0) : at(t1, 0, th), 0.014 * k, K.struct, 0.1);
        }
        for (let j = 0; j <= 8; j += 2) { const p = at(ta + (tb - ta) * j / 8, 0, th); gq(p[0], p[1], p[2], 0.11 * k, 0.11 * k, K.led, 0.38); lampPts.push([p[0], p[1], p[2], K.led]); }
      }
      // 가로등: 카메라 쪽 난간을 따라
      for (let t = 0.03; t < 1; t += 0.2 * k / L) {
        const p = at(t, hb, 0);
        city.beam(p, [p[0], p[1] + 0.07 * k, p[2]], 0.007 * k, K.struct, 0.1);
        city.box(p[0], p[1] + 0.07 * k, p[2], 0.02 * k, 0.012 * k, 0.02 * k, K.lamp, 0.05);
        gq(p[0], p[1] + 0.075 * k, p[2], 0.08 * k, 0.08 * k, K.lamp, 0.6);
        const dzp = -p[2] / k;
        if (dzp > DZN + 0.1 && dzp < DZF - 0.05) lampPts.push([p[0], p[1] + 0.075 * k, p[2], K.lamp]);
      }
      traffic.push([at(0, 0, 0.003 * k), at(1, 0, 0.003 * k), BW * 0.8]);
    }
    bridge(x0 + 0.08 * (x1 - x0), 24 * Math.PI / 180, "arch");
    bridge(x0 + 0.56 * (x1 - x0), 18 * Math.PI / 180, "truss");
    // 다리 불빛의 물 위 반사(가산 판) — 물 위 높이만큼 시선 쪽으로 밀린 자리에서 세로로
    for (const [x, y, z, kk] of lampPts) {
      const dzp = -z / k;
      if (dzp < DZN + 0.05 || dzp > DZF) continue;
      wq(x, z, y - WY, 0.012 * k, 0.09 * k, kk, 0.45);
    }

    // ── 산 능선 둘(낮다) — 깊이 13.0·13.7 의 세운 띠. 가운데 줄 정점을 앞으로 밀어 면이 꺾이게(로우폴리 산 음영) ──
    function ridge(dz, s0, s1, keyId, hzv, freq) {
      const xa = xA(dz) - 3, xb = xB(dz) + 3, step = 0.85 * k, z = Z(dz);
      let prev = null;
      for (let x = xa; x <= xb + step; x += step) {
        const u = x / k, nse = 0.5 + 0.28 * Math.sin(u * 0.21 * freq + 1.3) + 0.16 * Math.sin(u * 0.53 * freq + 0.4) + 0.06 * Math.sin(u * 1.37 * freq);
        // 밑변은 화면 3.0 — 그 아래는 도시 바닥(깊이 12.9 = 화면 3.5 까지)이 늘 가린다. −1 까지 내렸더니 사무실 옆 띠 밑으로 산 판이 비어져 나왔다
        const yt = yAt(s0 + (s1 - s0) * nse, dz), ym = yt - (0.32 + 0.2 * R()) * k, yb = yAt(3.0, dz);
        const cur = { t: [x, yt, z], m: [x + (R() - 0.5) * 0.3 * k, ym, z + (0.25 + R() * 0.25) * k], b: [x, yb, z + 0.3 * k] };
        if (prev) {
          city.face(prev.m, cur.m, cur.t, prev.t, [0, 0.3, 1], keyId, hzv);
          city.face(prev.b, cur.b, cur.m, prev.m, [0, 0, 1], keyId, hzv);
        }
        prev = cur;
      }
    }
    ridge(13.7, 3.95, 4.85, K.hillFar, 0.72, 0.8);
    ridge(13.0, 3.5, 4.25, K.hill, 0.5, 1.15);

    const cityGeo = city.build();
    const cityMesh = new THREE.Mesh(cityGeo, new THREE.MeshBasicMaterial({ vertexColors: true }));
    cityMesh.name = "city";

    // ── 하늘(세운 판 한 장, 정점 줄마다 색) · 해 · 달 · 별 · 구름 ──
    // 하늘 판 밑변도 화면 2.0 — 산·도시 뒤에서 끝난다(띠 밑으로 하늘이 비어져 나와 「세운 판」으로 읽혔다)
    const SKY_DZ = 14.6, SKY_S = [2.0, 2.5, 3.6, 4.0, 4.2, 5.0, 6.6, 8.5, 11, 13, 17, 40];
    const skyGeo = new THREE.BufferGeometry();
    {
      const pos = [], xa = x0 - mg - 50, xb = x1 + mg + 50, z = Z(SKY_DZ);
      for (let i = 0; i < SKY_S.length - 1; i++) {
        const ya = yAt(SKY_S[i], SKY_DZ), yb = yAt(SKY_S[i + 1], SKY_DZ);
        pos.push(xa, ya, z, xb, ya, z, xb, yb, z, xa, ya, z, xb, yb, z, xa, yb, z);
      }
      skyGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      skyGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pos.length), 3));
      skyGeo.computeBoundingSphere();
    }
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true })); sky.name = "sky";
    function paintSky(tod) {
      const st = ENV[tod].sky, col = skyGeo.attributes.color.array;
      const at = s => {
        if (s <= st[0][0]) return st[0][1];
        for (let i = 1; i < st.length; i++) if (s <= st[i][0]) return mixHex(st[i - 1][1], st[i][1], (s - st[i - 1][0]) / (st[i][0] - st[i - 1][0]));
        return st[st.length - 1][1];
      };
      for (let i = 0; i < SKY_S.length - 1; i++) {
        _tc.set(at(SKY_S[i])); const ra = _tc.r, ga = _tc.g, ba = _tc.b;
        _tc.set(at(SKY_S[i + 1]));
        const o = i * 18;
        for (const [j, top] of [[0, 0], [1, 0], [2, 1], [3, 0], [4, 1], [5, 1]]) {
          col[o + j * 3] = top ? _tc.r : ra; col[o + j * 3 + 1] = top ? _tc.g : ga; col[o + j * 3 + 2] = top ? _tc.b : ba;
        }
      }
      skyGeo.attributes.color.needsUpdate = true;
    }
    // 해(노을만) — 먼 능선 바로 위, 반쯤 걸치게. 달(밤, 임시) — 스카이라인 바로 위.
    // 자리(ui-v1 §2-3 #4): 머리(위 76px)·관제판 유리(오른쪽 384px) 밑에 숨지 않게 — 띠 가운데(= 사무실 가운데)에서 약간 오른쪽(해)·왼쪽(달),
    // 높이는 창 머리틀 위 낮은 하늘. 1판의 달은 x0+0.8·폭 · 화면 8.8 이라 관제판 밑에 들어갔다(픽스처 1100×700 실측).
    // o.sunX · o.moonX(창 선 위 월드 x)로 바닥 모듈이 직접 정할 수 있다 — 깊이 밀림은 여기서 뺀다
    const mid = (x0 + x1) / 2, span = x1 - x0;
    const sunX = (o.sunX != null ? +o.sunX : mid + 0.02 * span) - SH * 14.45 * k, sunY = yAt(4.62, 14.45), sunZ = Z(14.45);
    const disc = cached("disc24", () => new THREE.CircleGeometry(1, 24));
    const sunDisc = faceCam(new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: ENV.sunset.sun || "#FFE0A6", toneMapped: false })));
    sunDisc.position.set(sunX, sunY, sunZ); sunDisc.scale.setScalar(0.3 * k);
    gq(sunX, sunY, sunZ + 0.02 * k, 1.9 * k, 1.9 * k, K.sun, 0.5);
    gq(sunX, sunY, sunZ + 0.02 * k, 0.7 * k, 0.7 * k, K.sun, 0.45);
    const moonX = (o.moonX != null ? +o.moonX : mid - 0.12 * span) - SH * 14.45 * k, moonY = yAt(5.9, 14.45);
    const moon = faceCam(new THREE.Mesh(disc, new THREE.MeshBasicMaterial({ color: ENV.night.moon || "#E8ECF4", toneMapped: false })));
    // 크기 0.2k — 0.14k 는 개관(픽스처 1100×700)에서 지름 8px 로 별과 구별이 안 됐다
    moon.position.set(moonX, moonY, sunZ); moon.scale.setScalar(0.2 * k);
    gq(moonX, moonY, sunZ + 0.02 * k, 1.0 * k, 1.0 * k, K.moon, 0.3);
    // 별 — 점 하나에 그리기 한 번. 크기는 화면 px 고정(직교라 거리 감쇠가 뜻이 없다)
    const starGeo = new THREE.BufferGeometry();
    {
      const pos = [], col = [];
      for (let i = 0; i < 170; i++) {
        const s = 5.6 + Math.pow(R(), 0.7) * 24, x = x0 - mg - 6 + R() * (x1 - x0 + 2 * mg + 6) - SH * 14.5 * k, b = 0.45 + 0.55 * R();
        pos.push(x, yAt(s, 14.5), Z(14.5)); col.push(b, b, b);
      }
      starGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      starGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      starGeo.computeBoundingSphere();
    }
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: ENV.night.stars || "#CFD8F0", size: 2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
    stars.name = "stars";
    // 구름(임시 — 표에 없음) — 납작한 20면체 몇 덩이, 하늘 위쪽에서 아주 천천히 흐른다
    const cloudB = outBuf();
    // 납작하고 길게(가로 2–4k, 두께 0.1k) — 둥글게 쌓으면 팝콘으로 읽혔다(1차 촬영)
    for (let i = 0; i < 7; i++) {
      const cx = x0 - mg + (i + R() * 0.8) / 7 * (x1 - x0 + 2 * mg) - SH * 14.3 * k, s = 6.2 + R() * 5, cy = yAt(s, 14.3), w = (1.4 + R() * 1.6) * k;
      const n = 2 + Math.floor(R() * 2);
      for (let j = 0; j < n; j++) cloudB.geo(S.P.ico1, cx + (j - (n - 1) / 2) * w * 0.4 + (R() - 0.5) * 0.3 * k, cy + (j % 2) * 0.06 * k, Z(14.3) + R() * 0.1 * k, w * (0.38 + R() * 0.18), (0.07 + R() * 0.05) * k, 0.18 * k, (R() - 0.5) * 0.3, K.cloud, 0.25);
    }
    const cloudGeo = cloudB.build();
    const clouds = new THREE.Mesh(cloudGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false }));
    clouds.name = "clouds";

    // ── 차 6대(강변도로 2 · 다리마다 2, 길마다 오가는 한 쌍) — ui-v1 §2-3 #4: 6대 이하 · 사람 걸음(2.6/초)보다 확실히 느리게 ·
    //    줄인 움직임에서 멈춤. 1판은 질감 띠로 수백 대를 흘렸다 — 늘 흐르는 점선이 은유 평면 신호(걸음·말풍선)와 다퉜다(통합 판정)
    const CAR_SPEED = 0.3;   // 단위/초 ≈ 걸음의 1/9
    const cars = [];
    traffic.slice(0, 3).forEach(([a, b, wd], pi) => {
      const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 1;
      for (const dir of [1, -1]) {
        cars.push({ a, dx, dz, L, dir, ox: dz / L * wd * 0.22 * dir, oz: -dx / L * wd * 0.22 * dir,
          u: (pi * 0.37 + (dir > 0 ? 0.2 : 0.7)) % 1, yaw: Math.atan2(-dz, dx) + (dir > 0 ? 0 : Math.PI) });
      }
    });
    const carMesh = new THREE.InstancedMesh(S.P.box, new THREE.MeshBasicMaterial({ toneMapped: false }), cars.length);
    carMesh.name = "cars"; carMesh.frustumCulled = false;   // 인스턴스가 움직여 경계구가 낡는다 — 6개라 그냥 다 그린다
    const _cm = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cp = new THREE.Vector3(), _cs = new THREE.Vector3(0.075 * k, 0.028 * k, 0.034 * k), _cy = new THREE.Vector3(0, 1, 0);
    function placeCars() {
      cars.forEach((c, i) => {
        _cp.set(c.a[0] + c.dx * c.u + c.ox, c.a[1] + _cs.y / 2, c.a[2] + c.dz * c.u + c.oz);
        _cq.setFromAxisAngle(_cy, c.yaw);
        carMesh.setMatrixAt(i, _cm.compose(_cp, _cq, _cs));
      });
      carMesh.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < cars.length; i++) carMesh.setColorAt(i, _tc.set(0xffffff));
    placeCars();

    // ── 항공 장애등(밤) — 높은 탑 꼭대기, 따로 한 덩어리(깜빡임은 재질 불투명도 하나) ──
    const aviaB = outBuf();
    avia.sort((a, b) => b[1] - a[1]);
    for (const [x, y, z] of avia.slice(0, 7)) {
      const rx = CA * 0.06 * k, rz = -SA * 0.06 * k, uy = CE * 0.06 * k, ux = -SA * SE * 0.06 * k, uz = -CA * SE * 0.06 * k;
      aviaB.face([x - rx - ux, y - uy, z - rz - uz], [x + rx - ux, y - uy, z + rz - uz], [x + rx + ux, y + uy, z + rz + uz], [x - rx + ux, y + uy, z - rz + uz], [SA, SE, CA], K.avia, 1);
    }
    const aviaGeo = aviaB.build();
    aviaGeo.attributes.color.array.fill(1);
    const aviaMat = new THREE.MeshBasicMaterial({ color: ENV.night.avia || "#FF5A4E", map: glowTex(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const aviaMesh = new THREE.Mesh(aviaGeo, aviaMat); aviaMesh.name = "avia";

    const glowGeo = glow.build();
    const glowMesh = new THREE.Mesh(glowGeo, new THREE.MeshBasicMaterial({ vertexColors: true, map: glowTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    glowMesh.name = "glow";

    // ── 띠 가장자리 페이드(ui-v1 §2-3 #5) — 딱 끊긴 띠는 「뒤에 세운 배경판」으로 읽힌다. 공기 속으로 사라지게:
    //    ① 아래: 이쪽 강변 땅 앞 끝(깊이 NEAR0) 밑으로 화면 0.6 단위만큼 같은 잔디 색이 알파 1→0 (사무실 폭 안은 바닥판에 가려 안 보인다)
    //    ② 옆: 띠 양 끝(x0−margin · x1+margin)에 창 바로 뒤 세운 막 — 바탕색(clear) 알파 0→1 을 0.6 단위에 걸쳐, 그 밖은 바탕색으로 덮는다
    //    색은 시간대마다 paintFade 가 정점 RGBA 에 쓴다(잔디 = 도시 판과 같은 구운 음영, 막 = ENV.clear)
    const FADE = 0.6, fadeDz = FADE / (KZ * k);                   // 화면 0.6 단위 = 땅 위 깊이 0.6/KZ
    const fadePos = [], fadeKind = [], fadeA = [];
    const fq = (pts, alphas, kind) => { for (const i of [0, 1, 2, 0, 2, 3]) { fadePos.push(...pts[i]); fadeA.push(alphas[i]); fadeKind.push(kind); } };
    {
      const y = GY + 0.001 * k, za = Z(NEAR0), zb = Z(NEAR0 - fadeDz);
      fq([[xA(NEAR0), y, za], [xB(NEAR0 - fadeDz), y, za], [xB(NEAR0 - fadeDz), y, zb], [xA(NEAR0), y, zb]], [1, 1, 0, 0], 0);
      const zc = -0.02 * k, ya = -3, yb = 80, w = FADE / CA, xl = x0 - mg, xr = x1 + mg, far = 120;
      fq([[xl - far, ya, zc], [xl, ya, zc], [xl, yb, zc], [xl - far, yb, zc]], [1, 1, 1, 1], 1);
      fq([[xl, ya, zc], [xl + w, ya, zc], [xl + w, yb, zc], [xl, yb, zc]], [1, 0, 0, 1], 1);
      fq([[xr - w, ya, zc], [xr, ya, zc], [xr, yb, zc], [xr - w, yb, zc]], [0, 1, 1, 0], 1);
      fq([[xr, ya, zc], [xr + far, ya, zc], [xr + far, yb, zc], [xr, yb, zc]], [1, 1, 1, 1], 1);
    }
    const fadeGeo = new THREE.BufferGeometry();
    fadeGeo.setAttribute("position", new THREE.Float32BufferAttribute(fadePos, 3));
    fadeGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(fadeA.length * 4), 4));
    fadeGeo.computeBoundingSphere();
    const fadeMesh = new THREE.Mesh(fadeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    fadeMesh.name = "fade"; fadeMesh.renderOrder = 6;
    function paintFade(tod) {
      const Lp = envPal(tod), O = Lp.E.out, col = fadeGeo.attributes.color.array;
      const sh = O.amb + O.top + O.key * Math.max(0, Lp.L[1]);       // 윗면(법선 +y) 음영 — 잔디 판과 같은 식(paintOut)
      const g = Lp.P[K.park0], cl = _tc.set(Lp.E.ground || Lp.E.clear);
      const gr = g.r * sh, gg = g.g * sh, gb = g.b * sh, cr = cl.r, cg = cl.g, cb = cl.b;
      for (let i = 0; i < fadeA.length; i++) {
        const grass = fadeKind[i] === 0;
        col[i * 4] = grass ? gr : cr; col[i * 4 + 1] = grass ? gg : cg; col[i * 4 + 2] = grass ? gb : cb; col[i * 4 + 3] = fadeA[i];
      }
      fadeGeo.attributes.color.needsUpdate = true;
    }

    // 그리는 순서: 불투명(도시·강·하늘)은 three 의 앞→뒤 정렬에 맡긴다 — 하늘을 먼저 그리게 고정했더니 화면 위쪽 전체가
    // 두 번 칠해져(가려질 하늘까지) DPR 2 에서 채움 비용이 컸다. 반투명(구름·차·번짐)은 그 뒤. 그림자는 창밖 전부 끈다(비용)
    clouds.renderOrder = -2;
    for (const m of [sky, cityMesh, river, sunDisc, moon, stars, clouds, carMesh, aviaMesh, glowMesh, fadeMesh]) {
      m.castShadow = false; m.receiveShadow = false; m.matrixAutoUpdate = true; stage.add(m);
    }

    // ── 반사 띠 표(강 셰이더가 읽는다): 시간대마다 맞은편 불빛을 x 로 모은다 ──
    function paintProfile(tod) {
      const E = ENV[tod], acc = new Float32Array(profW * 4);
      const add = (xc, w, c, a) => {
        const i0 = Math.max(0, Math.floor((xc - w / 2 - pX0) / (pX1 - pX0) * profW)), i1 = Math.min(profW - 1, Math.ceil((xc + w / 2 - pX0) / (pX1 - pX0) * profW));
        for (let i = i0; i <= i1; i++) { acc[i * 4] += c.r * a; acc[i * 4 + 1] += c.g * a; acc[i * 4 + 2] += c.b * a; acc[i * 4 + 3] += a; }
      };
      const Lp = envPal(tod), base = E.reflA;
      for (const b of blds) {
        if (b.dzF > 12.3) continue;
        const xF = b.x + SH * (b.dz - DZF * k);     // 화면에서 그 빌딩 바로 아래에 오는 먼 둑 x
        const hgt = Math.min(1, b.h / (1.6 * k));
        if (Lp.lit.length) {
          // 켜진 창 세로줄마다 가는 반사 한 줄 — 빌딩 폭 통째로 깔면 강 전체가 금판이 됐다(1차 밤 촬영)
          const Rb = rng((Math.round(b.x * 997) ^ 0x5bd1) >>> 0), cols = Math.max(1, Math.round(b.w / (0.16 * k)));
          for (let c = 0; c < cols; c++) {
            const r = Rb(), pick = Rb(), amp = Rb();
            if (r > E.litFrac * 0.8) continue;
            const lc = Lp.lit[1] && pick > 0.62 ? Lp.lit[1] : Lp.lit[0];
            add(xF - b.w / 2 + (c + 0.5) * b.w / cols, 0.034 * k, lc, base * (0.4 + 0.6 * hgt) * (0.55 + 0.45 * amp));
          }
        } else add(xF, b.w * 0.85, Lp.P[b.dzF < 11.9 ? K.bld0 : K.bld1], base * (0.4 + 0.6 * hgt));
      }
      if (E.riverLights) {   // 강변도로 가로등 줄(따뜻) — 촘촘한 반사 점선
        _tc.set(E.riverLights[0]);
        for (const x of farLamps) add(x + SH * (11.0 - DZF) * k, 0.05 * k, _tc, 0.45);
      }
      for (let i = 0; i < profW; i++) {
        const a = acc[i * 4 + 3], o = i * 4;
        if (a <= 0) { prof[o] = prof[o + 1] = prof[o + 2] = prof[o + 3] = 0; continue; }
        prof[o] = Math.min(255, acc[o] / a * 255); prof[o + 1] = Math.min(255, acc[o + 1] / a * 255); prof[o + 2] = Math.min(255, acc[o + 2] / a * 255);
        prof[o + 3] = Math.min(255, a * 255);
      }
      profTex.needsUpdate = true;
    }

    let tod = null, t = 0, el = CAM_EL;
    function setTimeOfDay(next) {
      next = envSetTod(next);
      if (next === tod) return tod;
      tod = next;
      const E = ENV[tod];
      paintOut(cityGeo, tod); paintOut(cloudGeo, tod); paintGlow(glowGeo, tod); paintSky(tod); paintProfile(tod);
      uni.uNear.value.set(E.river); uni.uFar.value.set(mixHex(E.river, E.haze, 0.32));
      uni.uHi.value.set(E.riverHi || mixHex(E.river, E.haze, 0.6)); uni.uHiA.value = E.riverHiA;
      uni.uGl.value.set(E.riverGlint || "#000000"); uni.uGlA.value = E.riverGlint ? 0.9 : 0;
      uni.uSun.value.x = sunX;   // 해의 스테이지 x — 셰이더가 물 위 점을 깊이만큼 밀어 이 x 와 견준다(화면에서 해 바로 아래가 띠)
      uni.uReflA.value = 1;
      // 차 색: 낮 = 차체 색(돌려 씀), 노을·밤 = 오는 쪽 전조등 / 가는 쪽 미등
      cars.forEach((c, i) => carMesh.setColorAt(i, _tc.set(tod === "day" ? E.car[i % E.car.length] : c.dir > 0 ? E.car[0] : E.car[E.car.length - 1])));
      carMesh.instanceColor.needsUpdate = true;
      paintFade(tod);
      sunDisc.visible = !!E.sun; moon.visible = !!E.moon; stars.visible = !!E.stars; aviaMesh.visible = !!E.avia;
      if (E.stars) stars.material.color.set(E.stars);
      clouds.material.opacity = tod === "night" ? 0.6 : 0.92;
      return tod;
    }
    // 고도가 바뀌면(좁은 창 58°) 창밖 무대만 y·z 로 늘여 같은 화면 띠에 다시 맞춘다 — 직교라 이것만으로 구도가 선다
    function setElevation(deg) {
      el = (deg > 5 && deg < 85 ? deg : 40) * Math.PI / 180;
      const ey = KY / Math.cos(el), ez = KZ / (Math.sin(el) * CA);
      stage.scale.set(1, ey, ez);
      uni.uSH.value = SH * ez;
      return el;
    }
    function update(dt) {
      if (REDUCE || !(dt > 0)) return;
      t += dt;
      uni.uT.value = t;
      for (const c of cars) c.u = (c.u + c.dir * dt * CAR_SPEED / c.L + 1) % 1;
      placeCars();
      clouds.position.x = Math.sin(t / 95) * 1.4 * k;
      if (aviaMesh.visible) { const ph = t % 1.8; aviaMat.opacity = ph < 0.22 ? 1 : ph < 0.4 ? 1 - (ph - 0.22) / 0.18 * 0.9 : 0.1; }
    }
    if (REDUCE) aviaMat.opacity = 0.9;
    setTimeOfDay(o.tod || S.envTod || todNow());
    const stats = () => {
      let tris = 0, meshes = 0;
      root.traverse(m => { if ((m.isMesh || m.isPoints) && m.visible) { meshes++; const g = m.geometry; tris += m.isPoints ? 0 : (g.index ? g.index.count : g.attributes.position.count) / 3; } });
      return { meshes, tris: Math.round(tris), band, k };
    };
    // 다시 지을 때(배치가 바뀌면 바닥 모듈이 건물 묶음을 새로 짓는다) 이 판 것만 내린다 — 공유 질감(빛 번짐·차 흐름)은 남긴다
    const ownGeos = [cityGeo, skyGeo, rg, starGeo, cloudGeo, aviaGeo, glowGeo, fadeGeo];
    for (const g of ownGeos) g.userData.own = true;
    function dispose() {
      root.removeFromParent();
      for (const g of ownGeos) g.dispose();
      for (const m of [cityMesh.material, sky.material, riverMat, sunDisc.material, moon.material, stars.material, clouds.material, carMesh.material, aviaMat, glowMesh.material, fadeMesh.material]) m.dispose();
      carMesh.dispose();
      profTex.dispose();
    }
    root.userData.view = { setTimeOfDay, update, setElevation, dispose };
    return { root, setTimeOfDay, update, setElevation, dispose, stats, band, k };
  }

  // ── 해 그림자 상자를 방에 꼭 맞춘다(ui-v1 §11-5 ⓒ — DPR 2 책장 벽 그림자 계단). 바닥 모듈 placeSun 의 정사각 상자
  //    (max(W,D)·0.75 + 0.6·shadowLen, 노을 반폭 약 18.5 m)는 빛 방향으로 기운 방을 덮느라 지도 절반 넘게 빈 바탕을 찍었다.
  //    빛 공간에서 방 상자(판 밑 ~ 천장) 여덟 꼭짓점의 범위만 쓴다 — 그림자가 지는 점은 늘 그 그림자를 드린 물체와 빛 공간 xy 가 같으므로
  //    바탕면 4 m 고리는 깊이(near·far)에만 넣는다. 같은 2048 지도에서 텍셀이 촘촘해진다(반환값 texelM = m/텍셀) ──
  const _fsV = new THREE.Vector3(), _fsC = new THREE.Vector3(), _fsU = new THREE.Vector3(0, 1, 0);
  function fitSunShadow(light, room, tod, o) {
    o = o || {};
    const L = lightsFor(tod || S.envTod || "day"), d = L.sunDir, dl = Math.hypot(d[0], d[1], d[2]) || 1;
    const y0 = o.y0 != null ? +o.y0 : -0.4, y1 = o.y1 != null ? +o.y1 : CEIL_H + 0.1, pad = o.pad != null ? +o.pad : 0.5, R4 = SHADOW_FADE[1];
    _fsC.set((room.x0 + room.x1) / 2, 0, (room.z0 + room.z1) / 2);
    light.position.set(_fsC.x + d[0] / dl * 60, d[1] / dl * 60, _fsC.z + d[2] / dl * 60);
    light.target.position.copy(_fsC);
    light.updateMatrixWorld(); light.target.updateMatrixWorld();
    // 그림자 카메라와 같은 틀(빛 자리에서 과녁을 본다 — DirectionalLightShadow.updateMatrices 와 같은 lookAt)
    const view = new THREE.Matrix4().lookAt(light.position, _fsC, _fsU).setPosition(light.position).invert();
    let a = Infinity, b = -Infinity, c = Infinity, e = -Infinity, zn = Infinity, zf = -Infinity;
    const take = (x, y, z, xy) => {
      _fsV.set(x, y, z).applyMatrix4(view);
      if (xy) { a = Math.min(a, _fsV.x); b = Math.max(b, _fsV.x); c = Math.min(c, _fsV.y); e = Math.max(e, _fsV.y); }
      zn = Math.min(zn, -_fsV.z); zf = Math.max(zf, -_fsV.z);
    };
    for (const x of [room.x0, room.x1]) for (const y of [y0, y1]) for (const z of [room.z0, room.z1]) take(x, y, z, true);
    for (const x of [room.x0 - R4, room.x1 + R4]) for (const z of [room.z0 - 0.5, room.z1 + R4]) take(x, y0, z, false);
    const cam = light.shadow.camera;
    Object.assign(cam, { left: a - pad, right: b + pad, bottom: c - pad, top: e + pad, near: Math.max(0.1, zn - 2), far: zf + 2 });
    cam.updateProjectionMatrix();
    if (L.shadowIntensity != null && "intensity" in light.shadow) light.shadow.intensity = L.shadowIntensity;
    const ms = light.shadow.mapSize;
    return { left: +cam.left.toFixed(2), right: +cam.right.toFixed(2), bottom: +cam.bottom.toFixed(2), top: +cam.top.toFixed(2), near: +cam.near.toFixed(2), far: +cam.far.toFixed(2),
      texelM: +Math.max((b - a + 2 * pad) / ms.x, (e - c + 2 * pad) / ms.y).toFixed(4) };
  }

  function lightsFor(tod) {
    const E = ENV[TODS.indexOf(tod) >= 0 ? tod : "day"], L = E.light;
    // clear = 바탕면 색(디오라마 v2: 캔버스 바탕 = 방이 놓인 무한 바닥. 바탕면 판은 그림자만 그린다)
    // shadowLen = 천장(3.0)+판(0.35) 높이 물체의 그림자 길이(바닥 위 수평 거리) — 그림자 상자 크기용. shadowIntensity = 실내 그림자 짙기(light.shadow.intensity)
    const d = L.sunDir, hz = Math.hypot(d[0], d[2]), elev = Math.atan2(d[1], hz);
    return {
      hemiSky: L.hemiSky, hemiGround: L.hemiGround, hemi: L.hemi, sun: L.sun, sunI: L.sunI, sunDir: L.sunDir.slice(),
      clear: E.ground || E.clear, exposure: 1, shadowIntensity: L.shadowIntensity != null ? L.shadowIntensity : 1,
      sunElevDeg: +(elev * 180 / Math.PI).toFixed(1), shadowLen: +((CEIL_H + 0.35) / Math.tan(elev)).toFixed(2), groundShadow: E.groundShadow || 0,
    };
  }

  const env = {
    windowWall, riverView, rug, planter, bigPlant, lowShelf, glassPanel, column, beanBag, armchair, coffeeTable, stool, cafeBar, pendant, floor,
    slab, sideWall, ground, plantCluster, entrance,
    carpetTile, slatScreen, planterBox, nook, breakCorner,   // 코너 v3(ui-v1 §10·§10-4). pendant·nook 은 바닥 모듈이 안 써도 내보낸다
    setTimeOfDay: envSetTod, tod: () => S.envTod || "day", rugCount: INTERIOR.rugs.length, ceilH: CEIL_H,
  };

  const DIM = {
    personH: HIP + NECK_Y + 0.243 + 0.29,  // 머리카락 위까지(모자 없음), 모자·똥머리는 rig.headTop 이 정확하다
    headTopSit: SIT_HIP + NECK_Y + 0.243 + 0.29,
    sitHipH: SIT_HIP, seatH: SEAT_H, deskTopH: DESK_H, hipH: HIP,
    personR: 0.26, shoulderW: 2 * (SH_X + 0.06),
    walkSpeed: 1.0, stride: STRIDE,
    deskW: 1.0, deskD: 0.56, deskSeatZ: DESK_SEAT_Z, deskDepthWithChair: 0.56 / 2 - DESK_SEAT_Z + 0.24,
    meetR: 0.5, sofaSeatW: 0.52, sofaD: 0.48,
    monitorTopH: MON_Y + MON_H / 2 + 0.035, // 진행 막대 윗면까지
    deskFootD: DESK_FOOT_D, ceilH: CEIL_H, cafeH: 0.58, pendantShadeH: 2.3,
  };

  return {
    colors: Object.assign({}, TH.colors),
    lights: Object.assign({}, TH.lights, { sunDir: TH.lights.sunDir.slice() }),
    mat, DIM, person, desk, meetTable, sofa, plant, shelf, whiteboard,
    theme, roleHex: ROLE_HEX[theme].slice(), guestHex: GUEST_HEX[theme],
    env, lightsFor, todNow, tods: TODS.slice(), fitSunShadow,
  };
}

// 시간대 — 실제 시계(현지 시각): 낮 07–17 · 노을 17–19 · 밤 19–07
export function todNow(date) {
  const d = date instanceof Date ? date : new Date();
  const h = d.getHours() + d.getMinutes() / 60;
  return h >= 7 && h < 17 ? "day" : h >= 17 && h < 19 ? "sunset" : "night";
}
// 표 원본(디자인 검수·미리보기용, 읽기만) — 값을 바꾸려면 이 파일 맨 위 표를 고친다
export const ENV_TABLE = { INTERIOR, ENV };

// 색·난수 도구(THREE 없이, sRGB 16진 그대로 섞는다 — 표 값이 sRGB 라 그 공간에서 섞어야 디자이너가 본 색이 나온다)
function hex3(h) { const n = parseInt(String(h).replace("#", ""), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
function hexOf(a) { return "#" + a.map(v => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join(""); }
function mixHex(a, b, t) { const A = hex3(a), B = hex3(b); return hexOf(A.map((v, i) => v + (B[i] - v) * t)); }
function mulHex(a, f) { return hexOf(hex3(a).map(v => v * f)); }
function rng(seed) {   // mulberry32 — 결정적(같은 판이 늘 같은 도시)
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function slot10(v) { const n = Math.round(+v); return n >= 1 ? ((n - 1) % 10) + 1 : 1; }
function clampProp(v) { const n = Math.round(+v); return n >= 0 && n <= 12 ? n : 0; }
function monoText(s) { const t = String(s == null ? "" : s).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 2); return t || "?"; }

function shared(THREE) {
  let S = SHARED.get(THREE);
  if (S) return S;
  S = {
    geo: new Map(), mat: new Map(), tex: new Map(),
    P: {
      box: new THREE.BoxGeometry(1, 1, 1),
      ico0: new THREE.IcosahedronGeometry(1, 0), ico1: new THREE.IcosahedronGeometry(1, 1), ico2: new THREE.IcosahedronGeometry(1, 2),
      s64: new THREE.SphereGeometry(1, 6, 4), s86: new THREE.SphereGeometry(1, 8, 6),
      c4: new THREE.CylinderGeometry(1, 1, 1, 4), c6: new THREE.CylinderGeometry(1, 1, 1, 6), c8: new THREE.CylinderGeometry(1, 1, 1, 8),
      c12: new THREE.CylinderGeometry(1, 1, 1, 12), c16: new THREE.CylinderGeometry(1, 1, 1, 16),
    },
    _m: new THREE.Matrix4(), _q: new THREE.Quaternion(), _e: new THREE.Euler(), _p: new THREE.Vector3(), _s: new THREE.Vector3(), _c: new THREE.Color(),
  };
  SHARED.set(THREE, S);
  return S;
}
