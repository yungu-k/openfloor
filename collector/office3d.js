// office3d.js — Openfloor 3D 바닥 (2026-11-05, 2D 격자 스프라이트 바닥을 교체 — 오너 결정 「교체하는게 맞아」)
//
// 🔴 **이 모듈은 그리기만 한다.** 누가 어디에 있어야 하나(부서 방·회의·라운지·퇴근), 어떤 자세·행위·화면인가는
// office.html 의 render() 가 정해서 `sync()` 로 넘긴다. 판정 규칙은 한 곳에만 있다 — 둘로 나뉘면 한쪽만 고쳐진다.
// 이 모듈이 정하는 것은 **공간**뿐이다: 방 배치·가구 자리·길(문과 복도만 지난다)·카메라·이름표 좌표.
//
// 좌표: 1 단위 ≈ 1 m. x = 오른쪽, z = 앞(카메라 쪽), y = 위. 바닥 y = 0. 사무실 왼쪽 뒤 모서리가 (0, 0).
//
// 2D 판이 DOM 좌표로 싸우던 결함들(문 위치를 상수로 복제·격자가 내려가 목표가 낡음·카드 관통)은
// 여기선 **평면도 한 벌**에서 나온다: 그려지는 벽과 막히는 칸이 같은 직사각형 목록에서 만들어진다(불변식 2 의 3D 꼴).
import * as THREE from "./vendor/three/three.module.min.js";
import { buildModels } from "./office3d-models.js";

export const GEO = {
  // 방 크기·복도 폭 — 책상(의자 포함) 1.0×0.99·사람 키 1.3 실측에 맞췄다. 6.0×4.6 일 땐 개요에서 사람이 20px 남짓이었다.
  // 깊이 4.1 = 뒤 여백 0.6 + 책상 줄 둘(0.99 + 간격 0.45 + 0.99) + 앞 통로 1.0 → 4.03. 줄당 3개라 **6명까지 평면도가 안 흔들린다.**
  // 4.0 이면 4명 방에서 행이 깊어져 평면도 전체를 다시 지었다 — 걸어 들어오는 대신 바로 놓였다(실측)
  ROOM_W: 4.4, ROOM_D: 4.1, GAP: 1.1,
  WALL_T: 0.12, BACK_H: 1.0, LOW_H: 0.25,       // 뒤·왼벽은 높고 앞·오른벽은 낮다(카메라가 앞 오른쪽에서 본다)
  DOOR_W: 0.9,                                  // 문 폭 — 벽 여유(CLEAR)를 빼면 0.46 이 지나갈 폭
  CELL: 0.15, CLEAR: 0.22,                      // 길 찾기 격자 한 칸 · 몸 반경(벽 여유)
  FURN_PAD: 0.1,                                // 가구 여유 — 벽만큼 두면 책상 사이 틈이 막혀 줄 전체가 벽이 된다(QA B2)
  SPEED: 2.6, TURN: 9,                          // 걷는 속도(단위/초) · 도는 속도(라디안/초). 1.7 은 맨 윗방→회의실이 17초(첫 실측) — 대시보드엔 길다
  FPS: 30,                                      // 하루 종일 켜 두는 화면 — 상한을 둔다
  AZ: 12, EL: 40,                               // 카메라 방위·고도(도). 방 10개가 ~950px 에 들어가는 값(실측 전 계산값)
  // ── 한강뷰 오픈 오피스(riverview v1, 2026-11-06) ── 칸막이 방을 없애고 뒤쪽(z=0) 한 면을 통창으로 — 창밖에 한강
  WIN_GAP: 1.3,                                 // 통창과 창가 줄(라운지·회의실) 사이 — 창가를 걷는 길
  WIN_H: 2.7,                                   // 통창 높이(바닥~천장)
  GLASS_H: 1.5,                                 // 회의실 유리벽 높이 — 뒷줄이라 화면 위쪽, 투명이라 사람을 안 가린다
  // 카메라 틀 위쪽에 더 비우는 높이(카메라 공간) — 창밖 풍경 띠 몫. 🔴 6.5 였을 땐 사무실이 옛 판의 69% 크기로 그려져
  // px 고정인 표지판이 상대적으로 커지고 첫 줄 이름표·표식이 라운지·회의실·창밖까지 밀려 올라갔다(QA 막는 것 B1: 1920 장면 0 최대 122px,
  // 옛 판 20px) · 흔한 크기 대부분이 간이 모드가 됐다(N1). 캔버스가 화면 전체라 하늘은 머리 유리 뒤까지 어차피 비친다
  VIEW_PAD: 0.6,
  // ── 디오라마 껍데기(오너 「깍둑깍둑·여백 어색·감옥」 → design ui-v1 §9-2, 2026-11-06) ──
  // 여백을 내용에 맞춰 균일하게: 동네 사이 통로 1.2 · 오른쪽·앞 가장자리 0.8 · 왼쪽은 책장 벽 몫까지(벽+책장 ≤0.65 + 걷는 길)
  AISLE: 1.2, EDGE: 0.8, EDGE_L: 1.4,
  SLAB_T: 0.35,                                 // 바닥 판 두께 — 앞·오른쪽 단면이 보인다
  SIDE_H: 3.0,                                  // 왼쪽 벽(바닥~천장 책장) 높이
  SHELF_X: 0.55,                                // 왼쪽 책장 면의 x — 벽은 그 바깥(−)으로
};

const DEG = Math.PI / 180;
const now = () => performance.now();

// ── 길 찾기 격자 ────────────────────────────────────────────────────────
// 0 = 빈칸 · 1 = 벽(여유 포함) · 2 = 가구(여유 포함). 자리(의자)는 가구 칸에서 도려낸다.
class Nav {
  constructor(W, D, cell){
    this.cell = cell;
    this.nx = Math.ceil(W / cell); this.nz = Math.ceil(D / cell);
    this.g = new Uint8Array(this.nx * this.nz);
  }
  ix(x){ return Math.floor(x / this.cell); }
  iz(z){ return Math.floor(z / this.cell); }
  at(ix, iz){ return (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) ? 1 : this.g[iz * this.nx + ix]; }
  freeXZ(x, z){ return this.at(this.ix(x), this.iz(z)) === 0; }
  // 칸 중심이 직사각형 안이면 표시한다. 이미 벽이면 가구로 덮지 않는다(벽이 이긴다)
  rect(x0, z0, x1, z1, v){
    const c = this.cell;
    const a = Math.max(0, Math.floor(x0 / c)), b = Math.min(this.nx - 1, Math.ceil(x1 / c));
    const p = Math.max(0, Math.floor(z0 / c)), q = Math.min(this.nz - 1, Math.ceil(z1 / c));
    for (let iz = p; iz <= q; iz++){
      const cz = (iz + 0.5) * c; if (cz < z0 || cz > z1) continue;
      for (let ix = a; ix <= b; ix++){
        const cx = (ix + 0.5) * c; if (cx < x0 || cx > x1) continue;
        const k = iz * this.nx + ix;
        if (this.g[k] !== 1) this.g[k] = v;
      }
    }
  }
  // 가구 칸만 도려낸다 — 벽은 절대 안 판다(자리가 벽에 붙어 있어도 벽에 구멍이 나지 않게)
  carve(x, z, r){
    const c = this.cell, rr = r * r;
    for (let iz = this.iz(z - r); iz <= this.iz(z + r); iz++)
      for (let ix = this.ix(x - r); ix <= this.ix(x + r); ix++){
        if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) continue;
        const dx = (ix + 0.5) * c - x, dz = (iz + 0.5) * c - z;
        const k = iz * this.nx + ix;
        if (dx * dx + dz * dz <= rr && this.g[k] === 2) this.g[k] = 0;
      }
  }
  // 자리 출입로 — 자리(의자·소파 칸)를 도려낸 뒤, **빈칸까지 가장 짧은 방향**으로 길을 하나 판다.
  // ⚠ 동그랗게만 도려내면 갇힌다: 책상 상자(의자 포함)와 뒷벽 사이에 낀 의자는 도려낸 원이 사방으로 막혀
  //   **길 없음 → 순간이동**이 됐다(첫 실측 5건). 방향은 뒤·옆·앞·대각 순으로 보고, 벽을 만나면 그 방향은 버린다
  carveAccess(x, z, ry, r = 0.3){
    this.carve(x, z, r);
    const dirs = [[0, -1], [-1, 0], [1, 0], [0, 1], [-0.707, -0.707], [0.707, -0.707], [-0.707, 0.707], [0.707, 0.707]];
    let best = null;
    for (const [lx, lz] of dirs){
      const dx = lx * Math.cos(ry) + lz * Math.sin(ry), dz = -lx * Math.sin(ry) + lz * Math.cos(ry);
      for (let d = r; d <= 1.8; d += this.cell * 0.5){
        const v = this.at(this.ix(x + dx * d), this.iz(z + dz * d));
        if (v === 1) break;
        if (v === 0 && d > r + 0.05){ if (!best || d < best.d) best = { dx, dz, d }; break; }
      }
    }
    if (best) for (let d = 0; d <= best.d; d += this.cell * 0.5) this.carve(x + best.dx * d, z + best.dz * d, 0.2);
    return !!best;
  }
  // 한 점에서 닿는 빈칸 전부(길 찾기와 같은 이웃 규칙) → Uint8Array(1 = 닿음)
  flood(x, z){
    const nx = this.nx, N = nx * this.nz, seen = new Uint8Array(N);
    const s = this.nearestFree(this.ix(x), this.iz(z));
    if (!s) return seen;
    const q = new Int32Array(N); let h = 0, t = 0;
    q[t++] = s[1] * nx + s[0]; seen[q[0]] = 1;
    while (h < t){
      const k = q[h++], kx = k % nx, kz = (k / nx) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++){
        if (!dx && !dz) continue;
        const X = kx + dx, Z = kz + dz;
        if (this.at(X, Z) !== 0) continue;
        if (dx && dz && (this.at(kx + dx, kz) !== 0 || this.at(kx, kz + dz) !== 0)) continue;
        const n = Z * nx + X; if (seen[n]) continue;
        seen[n] = 1; q[t++] = n;
      }
    }
    return seen;
  }
  // 막힌 칸에서 시작·도착하면 가장 가까운 빈칸으로 (BFS, 반경 상한)
  nearestFree(ix, iz, maxR = 12){
    if (this.at(ix, iz) === 0) return [ix, iz];
    for (let r = 1; r <= maxR; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++){
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (this.at(ix + dx, iz + dz) === 0) return [ix + dx, iz + dz];
        }
    return null;
  }
  // 두 점 사이가 빈칸만 지나나 — 반 칸 간격으로 샘플
  los(ax, az, bx, bz){
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / (this.cell * 0.5));
    for (let i = 1; i < n; i++){
      const t = i / n;
      if (!this.freeXZ(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
    }
    return true;
  }
  // A* (8방향, 모서리 자르기 금지) → 칸 중심 좌표열. 못 찾으면 null
  path(ax, az, bx, bz){
    const s = this.nearestFree(this.ix(ax), this.iz(az)), e = this.nearestFree(this.ix(bx), this.iz(bz));
    if (!s || !e) return null;
    const nx = this.nx, N = nx * this.nz, S = s[1] * nx + s[0], E = e[1] * nx + e[0];
    const gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), shut = new Uint8Array(N);
    const heap = [], hf = [];
    const push = (k, f) => {           // 이진 힙 — 칸 수 2.8만, 배열 힙으로 충분하다
      heap.push(k); hf.push(f);
      let i = heap.length - 1;
      while (i > 0){ const p = (i - 1) >> 1; if (hf[p] <= hf[i]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]]; [hf[p], hf[i]] = [hf[i], hf[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0], lk = heap.pop(), lf = hf.pop();
      if (heap.length){ heap[0] = lk; hf[0] = lf; let i = 0;
        for (;;){ const l = 2 * i + 1, r = l + 1; let m = i;
          if (l < heap.length && hf[l] < hf[m]) m = l;
          if (r < heap.length && hf[r] < hf[m]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]]; [hf[m], hf[i]] = [hf[i], hf[m]]; i = m; } }
      return top;
    };
    const h = k => { const dx = Math.abs(k % nx - e[0]), dz = Math.abs(((k / nx) | 0) - e[1]);
      return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
    gs[S] = 0; push(S, h(S));
    let found = false, guard = 0;
    while (heap.length && guard++ < N * 2){
      const k = pop(); if (shut[k]) continue; shut[k] = 1;
      if (k === E){ found = true; break; }
      const kx = k % nx, kz = (k / nx) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++){
        if (!dx && !dz) continue;
        const x = kx + dx, z = kz + dz;
        if (this.at(x, z) !== 0) continue;
        if (dx && dz && (this.at(kx + dx, kz) !== 0 || this.at(kx, kz + dz) !== 0)) continue;
        const n = z * nx + x; if (shut[n]) continue;
        const g = gs[k] + (dx && dz ? 1.4142 : 1);
        if (g < gs[n]){ gs[n] = g; from[n] = k; push(n, g + h(n)); }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let k = E; k !== -1; k = from[k]) cells.push(k);
    cells.reverse();
    const c = this.cell;
    const pts = cells.map(k => [(k % nx + 0.5) * c, (((k / nx) | 0) + 0.5) * c]);
    // 줄 당기기 — 보이는 데까지 곧게 간다(격자 계단을 지운다). 판정은 같은 격자의 los 다
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1;){
      let j = i + 1;
      while (j + 1 < pts.length && this.los(pts[i][0], pts[i][1], pts[j + 1][0], pts[j + 1][1])) j++;
      out.push(pts[j]); i = j;
    }
    return out;
  }
}

// ── 바닥 만들기 ─────────────────────────────────────────────────────────
// 방 배치 — 부서 방은 열 격자, 특수 구역(회의실·라운지)은 맨 아랫줄을 나눠 쓴다.
// 부서 수가 바뀔 때만 배치가 바뀐다(사람 수로는 안 바뀐다 — 2D 판의 「격자가 통째로 내려가」 문제를 구조로 없앴다)
// 열 수는 바닥 칸의 가로세로 비에서 낸다 — 좁은 창(세로로 긴 칸)에 3열을 눕히면 세로 공간을 버리고 글자가 엉킨다(390px 실측)
// 행 깊이는 그 행에서 가장 붐비는 방이 정한다(deptDepth) — 같은 행은 같은 깊이라 복도가 곧게 남는다
// riverview v1: **창가 줄(맨 뒤, 통창 바로 앞)에 라운지·유리 회의실**, 그 앞으로 부서 동네 줄들. 라운지가 한강을 등지고(창가) 앉는다.
//   옛 판은 특수 구역이 맨 앞(아랫줄)이었다 — 창이 생기면서 「쉬는 곳은 창가」가 자연스러워 순서를 뒤집었다
function layoutRooms(plan, cols, fd){
  const G = GEO;
  const depts = plan.rooms.filter(r => r.kind === "dept");
  const specials = plan.rooms.filter(r => r.kind !== "dept");
  const rows = Math.ceil(depts.length / cols);
  // 여백은 내용에 맞춰 균일하게(design §9-2 ⑦): 통로 AISLE · 왼쪽 EDGE_L(책장 벽 몫) · 오른쪽·앞 EDGE · 뒤(통창) WIN_GAP
  const A = G.AISLE;
  const innerW = cols * G.ROOM_W + (cols - 1) * A;
  const rowD = [];
  depts.forEach((r, i) => { const row = (i / cols) | 0; rowD[row] = Math.max(rowD[row] || 0, deptDepth(r.desks || 0, fd)); });
  const out = [];
  let z = G.WIN_GAP;
  if (specials.length){
    // 라운지를 넓게(창가 전망 자리), 회의실은 좁게 — 라운지 2 : 회의실 1
    const wt = specials.map(r => r.kind === "lounge" ? 2 : 1), sum = wt.reduce((a, b) => a + b, 0);
    const avail = innerW - (specials.length - 1) * A;
    let x = G.EDGE_L;
    specials.forEach((r, j) => { const w = avail * wt[j] / sum; out.push({ ...r, x0: x, z0: z, w, d: G.ROOM_D }); x += w + A; });
    z += G.ROOM_D + A;
  }
  const rowZ = [];
  for (let row = 0; row < rows; row++){ rowZ[row] = z; z += rowD[row] + (row < rows - 1 ? A : 0); }
  depts.forEach((r, i) => {
    const c = i % cols, row = (i / cols) | 0;
    // aisleRight — 같은 줄 오른쪽에 이웃 동네가 있다(그 사이 통로에 화분 무리를 둬 동네를 부드럽게 가른다)
    out.push({ ...r, x0: G.EDGE_L + c * (G.ROOM_W + A), z0: rowZ[row], w: G.ROOM_W, d: rowD[row],
               aisleRight: c < cols - 1 && i + 1 < depts.length });
  });
  return { rooms: out, W: G.EDGE_L + innerW + G.EDGE, D: z + G.EDGE, rowD, cols };
}

// 방 하나의 벽 직사각형 목록 — **그리는 벽과 막는 칸이 이 목록 하나에서 나온다**
// 문: 왼벽·오른벽은 앞쪽 통로 높이, 앞벽은 가운데. 뒤벽엔 문이 없다(뒤는 다른 방의 앞 복도가 아니라 이 방의 벽면이다)
// riverview v1: **칸막이 없음** — 부서 동네·라운지는 벽이 없고(경계는 러그·화분·플랜터), 벽은 **유리 회의실**에만 남는다(앞문 하나).
//   길을 막는 것은 이제 가구다. 벽 목록·막힌 칸이 한 목록에서 나오는 규칙(불변식 10·11)은 회의실 유리벽에 그대로 선다
function wallsOf(r){
  if (r.kind !== "meeting") return { walls: [], doors: [] };
  const G = GEO, t = 0.06, dw = G.DOOR_W;
  const x0 = r.x0, z0 = r.z0, x1 = r.x0 + r.w, z1 = r.z0 + r.d;
  const dx = x0 + r.w / 2;
  const W = [];
  const seg = (ax, az, bx, bz, side) => { if (bx - ax > 0.01 && bz - az > 0.01) W.push({ x0: ax, z0: az, x1: bx, z1: bz, h: G.GLASS_H, side, glass: true }); };
  seg(x0 - t / 2, z0 - t / 2, x1 + t / 2, z0 + t / 2, "back");
  seg(x0 - t / 2, z0 - t / 2, x0 + t / 2, z1 + t / 2, "left");
  seg(x1 - t / 2, z0 - t / 2, x1 + t / 2, z1 + t / 2, "right");
  seg(x0 - t / 2, z1 - t / 2, dx - dw / 2, z1 + t / 2, "front");
  seg(dx + dw / 2, z1 - t / 2, x1 + t / 2, z1 + t / 2, "front");
  return { walls: W, doors: [{ x: dx, z: z1, side: "front" }] };
}
// 옛 칸막이 방 벽(2026-11-05 판) — 지금은 안 쓴다. 비교·되돌림용으로 남긴다
function wallsOfCubicle(r){
  const G = GEO, t = G.WALL_T, dw = G.DOOR_W;
  const x0 = r.x0, z0 = r.z0, x1 = r.x0 + r.w, z1 = r.z0 + r.d;
  const dz = z1 - 0.55;                   // 옆문 가운데 z — 앞 통로(책상 줄 앞, 폭 1.0)
  const dx = x0 + r.w / 2;                // 앞문 가운데 x
  const W = [];
  const seg = (ax, az, bx, bz, h, side) => { if (bx - ax > 0.01 && bz - az > 0.01) W.push({ x0: ax, z0: az, x1: bx, z1: bz, h, side }); };
  seg(x0 - t / 2, z0 - t / 2, x1 + t / 2, z0 + t / 2, G.BACK_H, "back");
  seg(x0 - t / 2, z0 - t / 2, x0 + t / 2, dz - dw / 2, G.BACK_H, "left");
  seg(x0 - t / 2, dz + dw / 2, x0 + t / 2, z1 + t / 2, G.BACK_H, "left");
  seg(x1 - t / 2, z0 - t / 2, x1 + t / 2, dz - dw / 2, G.LOW_H, "right");
  seg(x1 - t / 2, dz + dw / 2, x1 + t / 2, z1 + t / 2, G.LOW_H, "right");
  seg(x0 - t / 2, z1 - t / 2, dx - dw / 2, z1 + t / 2, G.LOW_H, "front");
  seg(dx + dw / 2, z1 - t / 2, x1 + t / 2, z1 + t / 2, G.LOW_H, "front");
  const doors = [{ x: x0, z: dz, side: "left" }, { x: x1, z: dz, side: "right" }, { x: dx, z: z1, side: "front" }];
  return { walls: W, doors };
}

// 부서 방 책상 자리 — **줄당 최대 3, 줄 사이 0.45.** 간격은 책상 모델의 실제 바닥 상자(fw×fd, 의자 포함)에서 낸다.
// 🔴 줄당 4개였을 땐 책상 줄이 왼벽에서 오른벽까지 막힌 칸으로 이어져, 뒤쪽 의자가 **뒷벽·책상 줄 사이 주머니**에 갇혔다 —
//   들어오는 사람이 걷지 못하고 순간이동(QA B2, 4명 방 100% 재현). 책상 사이 틈(≈0.47)과 줄 사이 틈(0.45)이 **통로**다.
// 뒤 여백 0.6 = 의자 뒤 통로·차례인 사람이 설 자리, 앞 통로 1.0 = 옆문 높이(문 가운데 z1−0.55)
const DESK_PER_ROW = 3, DESK_BACK = 0.6, DESK_FRONT = 1.0, DESK_ROWGAP = 0.45;
// 책상 n 개가 들어가려면 방 깊이가 얼마여야 하나 — 줄이 셋 넘으면 그 행 전체가 깊어진다(QA: 9명부터 책상끼리 파고듦)
function deptDepth(n, fd){
  const rows = Math.max(1, Math.ceil(n / DESK_PER_ROW));
  return Math.max(GEO.ROOM_D, DESK_BACK + fd + (rows - 1) * (fd + DESK_ROWGAP) + DESK_FRONT);
}
// 코너 v3(오너 「돗자리 깔고 일하는 느낌」 → design ui-v1 §10): 책상은 칸 너비에 고르게 흩지 않고 **고정 간격으로 가운데 모은다**(포드).
//   옆 간격 = 3개 줄일 때의 틈(칸 너비/3 − 책상 폭) — 3명 줄은 옛 자리와 같고, 1~2명은 가운데 붙어 「빈 돗자리」가 안 생긴다
function deskSlots(r, n, fw, fd){
  if (!n) return [];
  const rows = Math.ceil(n / DESK_PER_ROW), per = Math.ceil(n / rows);
  const back = DESK_BACK;
  const pitch = fd + DESK_ROWGAP;
  const xp = r.w / DESK_PER_ROW;                       // 옆 간격(책상 가운데 사이)
  const out = [];
  for (let i = 0; i < n; i++){
    const row = (i / per) | 0, col = i % per, inRow = Math.min(per, n - row * per);
    out.push({ x: r.x0 + r.w / 2 + (col - (inRow - 1) / 2) * xp, z: r.z0 + back + fd / 2 + row * pitch });
  }
  return out;
}
// 코너 칸막이 — 타일의 **먼 쪽(뒤)·왼쪽** 두 면(카메라가 등지는 면 → 앉은 사람을 안 가린다). 앞·오른쪽은 연다(드나드는 쪽).
// 칸막이는 벽과 같은 목록이다(불변식 11 — 그리는 메시와 막는 칸이 이 목록 하나에서 나온다). 바깥으로 두께만큼 붙인다(뒤 통로를 안 먹게)
function cornerWalls(t, style, th){
  const W = [];
  W.push({ x0: t.x0 - th, z0: t.z0 - th, x1: t.x1, z1: t.z0, h: 0.9, side: "back", corner: style });
  W.push({ x0: t.x0 - th, z0: t.z0, x1: t.x0, z1: t.z1, h: 0.9, side: "left", corner: style });
  return W;
}

// ── 공개 API ───────────────────────────────────────────────────────────
/**
 * @param host  바닥을 그릴 요소(크기는 CSS 가 정한다)
 * @param opts  { onPick(name), reduced: bool, theme: "light"|"dark" }
 */
export function createFloor(host, opts = {}){
  const G = GEO;
  const reduced = !!opts.reduced;
  // riverview(design ui-v1 §1): **화면 테마(light/dark)는 시스템, 장면은 시계.** 3D 는 화면 테마를 더는 안 따른다 —
  // 모델은 늘 light 표(셔츠 ROLE_HEX.light), 낮·노을·밤은 빛과 창밖이 말한다. setTheme 은 받되 3D 를 다시 짓지 않는다
  let theme = "light";
  let M = buildModels(THREE, { theme, reduceMotion: reduced });

  // 렌더러 — WebGL 이 없으면 여기서 던진다(호출부가 화면에 이유를 쓴다)
  const canvas = document.createElement("canvas");
  canvas.className = "f3c";
  host.appendChild(canvas);
  const labels = document.createElement("div");
  labels.className = "f3l";
  host.appendChild(labels);
  // 문패 층 아래, 사람 층 위 — 형제 순서로 겹침이 정해지면 다시 지은 방의 문패가 맨 뒤에 붙어 이름표·`!`·말풍선을 덮었다(QA 비차단 2)
  const plateLayer = document.createElement("div"), personLayer = document.createElement("div");
  plateLayer.className = "f3lp"; personLayer.className = "f3lq";
  labels.append(plateLayer, personLayer);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  scene.add(hemi, sun, sun.target);

  let lay = null;                 // layoutRooms 결과
  let layKey = "";
  const rooms = new Map();        // id → { r, group, floorMat, desks[], deskSlots[], seats[], plate, roomKey, walls, doors }
  let arch = null;                // 복도 바닥·출입구 묶음
  let nav = null;
  let wallRects = [];             // 위반 검사용 — 여유 없는 실제 벽
  let exitPt = { x: 0.75, z: 0.75 };
  const people = new Map();       // name → P
  let firstSync = true;
  let selected = null;
  let dirty = true;               // 줄인 동작(reduced)에선 바뀔 때만 그린다
  let lastPlan = null;
  const stats = { noPath: 0, wallHits: 0, wallSamples: [], frames: 0, frameMs: [], unplaced: 0, glLost: 0, crewCramped: 0 };

  // 조명은 모델이 낸 값 그대로(M.lights) — 모델 미리보기와 같은 빛이어야 그쪽에서 맞춘 명도·대비가 여기서도 선다.
  // riverview: 시간대(낮·노을·밤)가 있으면 그 빛(M.lightsFor) — 창밖 풍경과 실내 빛이 같은 시각을 말한다. 시간대는 시계를 따르고
  // opts.tod(또는 setTimeOfDay)로 고정할 수 있다(검사·미리보기)
  // `?scene=day|sunset|night` 이면 그 시간대에 고정(design 요청 c — 캡처·QA 가 노을을 17–19시에만 찍을 수 있으면 안 된다)
  const TODS = ["day", "sunset", "night"];
  const qsScene = (() => { try { const v = new URLSearchParams(location.search).get("scene"); return TODS.includes(v) ? v : null; } catch (e){ return null; } })();
  let todFixed = opts.tod || qsScene || null;
  let tod = todFixed || (M.todNow ? M.todNow() : "day");
  host.dataset.scene = tod;                   // design 요청 b — CSS 장식만 쓴다(상태 신호 아님)
  function applyTheme(){
    const c = M.colors, L = (M.lightsFor ? M.lightsFor(tod) : null) || M.lights || {};
    scene.background = new THREE.Color(L.clear || c.bg);
    hemi.color.set(L.hemiSky || 0xffffff); hemi.groundColor.set(L.hemiGround || c.floor);
    hemi.intensity = L.hemi != null ? L.hemi : 1.6;
    sun.color.set(L.sun || 0xffffff);
    sun.intensity = L.sunI != null ? L.sunI : 1.5;
  }
  applyTheme();

  // ── 방 짓기 ──────────────────────────────────────────────────────
  // ⚠ **내가 만든 기하(벽·바닥)만 해제한다.** 모델은 기하를 인스턴스끼리 공유한다 — 방 하나를 다시 지을 때
  //   공유 기하까지 해제하면 다른 방·사람 것까지 GPU 에서 내렸다가 다음 프레임에 다시 올린다
  const own = g => { g.userData.own = true; return g; };
  function disposeTree(o){
    o.traverse(n => { if (n.geometry && n.geometry.userData.own) n.geometry.dispose(); });
  }
  function clearRoom(R){
    if (R.group){ scene.remove(R.group); disposeTree(R.group); }
    if (R.plate) R.plate.remove();
  }
  const roomKeyOf = r => [r.id, r.kind, r.x0.toFixed(2), r.z0.toFixed(2), r.w.toFixed(2), r.desks || 0, r.seats || 0].join("|");

  // 동네 러그 색 — 방 이름에서 정한다(배치가 바뀌어도 같은 동네는 같은 색). 모델이 env.rug 를 내면 그걸 쓴다
  const RUG_FALLBACK = ["#C9B79C", "#A9BFA8", "#C4A9A0", "#A7B8C8", "#CDBF8F", "#B9AFC8"];
  const toneOf = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 6; };
  function makeRug(w, d, tone){
    // 러그 재질은 동네마다 하나(불 켜짐을 밝기로 바꾼다) — 공유 재질을 바꾸면 다른 동네까지 바뀐다
    let root;
    if (M.env && M.env.rug){ root = M.env.rug({ w, d, tone }); }
    else {
      root = new THREE.Mesh(own(new THREE.PlaneGeometry(w, d)), new THREE.MeshLambertMaterial({ color: RUG_FALLBACK[tone % RUG_FALLBACK.length] }));
      root.rotation.x = -Math.PI / 2;
    }
    const mats = [];
    root.traverse(n => { if (n.isMesh && n.material){ n.material = n.material.clone(); n.material.userData.base = n.material.color ? n.material.color.clone() : null; mats.push(n.material); n.receiveShadow = true; } });
    return { root, mats };
  }
  // 바닥에 박힌 카펫 타일(코너 v3) — 높이 0·테두리 없음·각진 모서리·이음선. 모델(env.carpetTile)이 불 켜짐(setLit)을 직접 한다
  function makeTile(w, d, tone){
    if (M.env && M.env.carpetTile){
      const root = M.env.carpetTile({ w, d, tone });
      root.traverse(n => { if (n.isMesh) n.receiveShadow = true; });
      return { root, mats: [], setLit: root.userData.setLit ? lit => root.userData.setLit(lit) : null };
    }
    const r = makeRug(w, d, tone);
    r.root.position.y = 0.002;
    return { root: r.root, mats: r.mats, setLit: null };
  }
  // env 모델이 없으면(옛 모델 모듈) 대체물 — 화면이 비지 않게, 자리 계산(바닥 상자)은 같게
  const envOr = (name, args, fb) => (M.env && M.env[name]) ? M.env[name](args) : fb();
  const boxProp = (w, h, d, color) => { const m = new THREE.Mesh(own(new THREE.BoxGeometry(w, h, d)), M.mat(color)); m.position.y = h / 2; const g = new THREE.Group(); g.add(m); return g; };

  function buildRoom(r){
    const group = new THREE.Group();
    group.name = "room:" + r.id;
    // 바닥 — 라운지만 러그(깔개). 부서 코너는 **바닥에 박힌 카펫 타일**을 포드 크기로(아래 dept), 회의실은 유리 안쪽 전체를 타일로.
    // 옛 판은 칸 전체만 한 러그가 바닥 위에 얹혀 「다 돗자리 깔고 일하는 느낌」이었다(오너, design §10)
    let rug = { root: new THREE.Group(), mats: [] };
    if (r.kind === "lounge"){
      rug = makeRug(r.w - 0.16, r.d - 0.16, toneOf(r.id));
      rug.root.position.set(r.x0 + r.w / 2, 0.012, r.z0 + r.d / 2);
      group.add(rug.root);
    } else if (r.kind === "meeting"){
      rug = makeTile(r.w - 0.1, r.d - 0.1, toneOf(r.id));
      rug.root.position.set(r.x0 + r.w / 2, 0, r.z0 + r.d / 2);
      group.add(rug.root);
    }
    const { walls, doors } = wallsOf(r);
    for (const w of walls){
      const len = Math.max(w.x1 - w.x0, w.z1 - w.z0), alongZ = (w.z1 - w.z0) > (w.x1 - w.x0);
      let o;
      if (M.env && M.env.glassPanel){ o = M.env.glassPanel({ len, height: w.h }); if (alongZ) o.rotation.y = Math.PI / 2; group.add(o); centerOn(o, (w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2); }
      else {
        o = new THREE.Mesh(own(new THREE.BoxGeometry(w.x1 - w.x0, w.h, w.z1 - w.z0)),
          new THREE.MeshLambertMaterial({ color: 0xcfe6f2, transparent: true, opacity: 0.28, depthWrite: false }));
        o.position.set((w.x0 + w.x1) / 2, w.h / 2, (w.z0 + w.z1) / 2); group.add(o);
      }
      o.traverse(n => { if (n.isMesh){ n.castShadow = false; } });
    }
    const R = { r, group, walls, doors, desks: [], deskSlots: [], seats: [], obstacles: [], blocks: [], rugMats: rug.mats };
    // 불 꺼진 동네 러그 = 기준 밝기 × 0.86. 아트 디렉션 0.62 로는 그 러그에 앉은 사람 셔츠가 바닥과 2.5:1 아래로 떨어졌다
    // (모델 서브에이전트 실측: 노을 2.17·낮 그림자 속 1.94, 0.80 도 2.40 → 0.86 에서 세 시간대 통과)
    // 불 켜짐(불변식 8)은 러그 밝기 + 그 동네 펜던트(노을·밤엔 빛 웅덩이) — 낮엔 펜던트가 안 보이고 러그 밝기만 말한다
    R.pendants = [];
    // 불 켜짐(불변식 8) = 타일(러그) 명도 + 표지판 등. 펜던트는 안 쓴다(코너 v3 — 이 카메라에서 뒷줄 머리·이름표 위로 올라앉았다).
    // 자리마다의 「일하는 중」은 책상 스탠드가 말한다(desk.setScreen 이 켠다)
    R.setLit = lit => {
      if (R.tileLit){ R.tileLit(lit); return; }
      for (const m of R.rugMats) if (m.userData.base && m.color){ m.color.copy(m.userData.base); if (!lit) m.color.multiplyScalar(0.86); }
      for (const p of R.pendants) if (p.userData.setOn) p.userData.setOn(lit);
    };
    if (r.kind === "meeting" && rug.setLit) R.tileLit = rug.setLit;
    // 회의실 표지판은 **뒤 오른쪽 모서리, 오른쪽 맞춤**. 네 모서리를 장면 2·9 × 1920/1320/1099/980/390 에서 재서(참가자 몸·다른 표지판과 겹침)
    // 뒤 오른쪽만 전부 0 이었다 — 뒤 왼쪽은 390 에서 기획 표지판과 겹치고, 앞 왼쪽은 참가자를 1320 에서 4명 덮었다(design 기준:
    // 표지판은 다른 표지판·회의 탁자 사람과 안 겹친다, ui-v1 §11). 측정 탐침 `_out/office3d-2026-11-05/p-mtgplate.js`
    if (r.kind === "meeting") R.anchorRight = { x0: r.x0, z0: r.z0, w: r.w, x1: r.x0 + r.w };
    if (r.kind === "dept"){
      const made = Array.from({ length: r.desks || 0 }, () => M.desk());
      const fp = made.length ? footprint(made[0].root) : { w: 1, d: 1 };
      R.deskSlots = deskSlots(r, made.length, fp.w, fp.d);
      R.deskSlots.forEach((s, i) => {
        const d = made[i];
        d.root.userData.phase = (i * 0.37) % 1;      // 실행 화면 진행 막대를 책상마다 엇갈린다 — 한 방이 한 박자로 맥박치면 장식으로 읽힌다
        group.add(d.root);
        centerOn(d.root, s.x, s.z);
        const seat = localToWorld(d.root, d.seat);
        R.desks.push({ obj: d, seat, screen: "" });
        R.obstacles.push(d.root);
      });
      if (R.desks.length){
        // ── 코너(design §10): 카펫 타일 = 포드 발자국 + 사방 0.6(칸 안으로 자른다) · 뒤·왼쪽 반 감싸기 ──
        // 칸(격자) 크기는 그대로다 — 칸을 인원으로 바꾸면 출입마다 평면도를 다시 지어 모두가 순간이동한다(N1). 코너만 포드에 붙는다
        const bx = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
        for (const d of R.desks){ const b = new THREE.Box3().setFromObject(d.obj.root);
          bx.x0 = Math.min(bx.x0, b.min.x); bx.z0 = Math.min(bx.z0, b.min.z); bx.x1 = Math.max(bx.x1, b.max.x); bx.z1 = Math.max(bx.z1, b.max.z); }
        const m = 0.6;
        const t = { x0: Math.max(r.x0, bx.x0 - m), z0: Math.max(r.z0, bx.z0 - m), x1: Math.min(r.x0 + r.w, bx.x1 + m), z1: Math.min(r.z0 + r.d, bx.z1 + m) };
        const tile = makeTile(t.x1 - t.x0, t.z1 - t.z0, toneOf(r.id));
        tile.root.position.set((t.x0 + t.x1) / 2, 0, (t.z0 + t.z1) / 2);
        group.add(tile.root); rug = tile; R.rugMats = tile.mats; R.tileLit = tile.setLit;
        // 칸막이 모양은 코너마다 돌려 쓴다(슬랫 / 낮은 책장 / 긴 화분 상자) — 같은 방은 늘 같은 모양(이름에서)
        const style = ["slat", "shelf", "planter"][toneOf(r.id) % 3];
        // 두께 = 모델 바닥 상자(슬랫 0.07 · 낮은 책장 0.35 · 화분 상자 0.38) — 벽 목록(막는 칸·F1)과 그리는 메시가 같은 상자여야 한다
        const th = style === "slat" ? 0.08 : style === "planter" ? 0.38 : 0.36;
        const cw = cornerWalls(t, style, th);
        for (const w of cw){
          const len = Math.max(w.x1 - w.x0, w.z1 - w.z0), alongZ = (w.z1 - w.z0) > (w.x1 - w.x0);
          const o = style === "slat" ? envOr("slatScreen", { len, height: 0.9 }, () => boxProp(len, 0.9, th, "#C9A27A"))
                  : style === "shelf" ? envOr("lowShelf", { len }, () => boxProp(len, 0.9, th, "#B5835A"))
                  : envOr("planterBox", { len }, () => boxProp(len, 0.45, th, "#B5835A"));
          if (alongZ) o.rotation.y = Math.PI / 2;
          group.add(o); centerOn(o, (w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2);
          o.traverse(n => { if (n.isMesh){ n.castShadow = true; n.receiveShadow = true; } });
        }
        R.walls = R.walls.concat(cw);
        // 표지판 = **칸** 왼쪽 끝 · 코너 뒤 깊이. 코너 왼끝(t.x0)에 두면 1~2명 포드처럼 코너가 칸 가운데로 모일 때 표지판이 그 사람들 머리 위로 와서
        // 「차례」로 선 사람의 `?`·이름표가 머리띠를 넘어 71px 떴다(F21, 390 장면 0 PM — 코너 v3 를 합친 판에서 처음 드러남)
        R.anchor = { x0: r.x0, z0: t.z0 - th, w: r.w };
      } else {
        // 0명 부서 — 빈 바닥 대신 **브레이크 코너**(둥근 러그·2인 소파·1인 의자·낮은 탁자·스탠드·큰 화분, 칸 가운데).
        // 작은 쉼터(탁자+의자 둘)는 큰 오크 바닥 위에 떠서 「죽은 바닥」으로 읽혔다(design §10-4 B). 비었다는 사실은 표지판이 말한다.
        // 러그는 걷는 곳 — 가구 사각형(userData.blocks)만 막는다. 모델이 없으면 옛 쉼터
        let nk;
        if (M.env && M.env.breakCorner){
          nk = M.env.breakCorner(); group.add(nk); centerOn(nk, r.x0 + r.w / 2, r.z0 + r.d / 2);
          for (const b of (nk.userData.blocks || [])){
            const c = new THREE.Vector3(b.x, 0, b.z).applyMatrix4(nk.matrixWorld);
            R.blocks.push({ x0: c.x - b.w / 2, z0: c.z - b.d / 2, x1: c.x + b.w / 2, z1: c.z + b.d / 2 });
          }
          if (!(nk.userData.blocks || []).length) R.obstacles.push(nk);
        } else {
          nk = envOr("nook", undefined, () => boxProp(1.2, 0.7, 1.2, M.colors.wall || "#C9A27A"));
          group.add(nk); centerOn(nk, r.x0 + r.w / 2, r.z0 + 1.2); R.obstacles.push(nk);
        }
        nk.traverse(n => { if (n.isMesh){ n.castShadow = true; n.receiveShadow = true; } });
        R.breakCorner = nk;
        const b = new THREE.Box3().setFromObject(nk);
        R.anchor = { x0: r.x0, z0: b.min.z, w: r.w };          // 칸 왼쪽 끝 · 브레이크 코너 뒤 깊이(코너와 같은 규칙)
      }
    } else if (r.kind === "meeting"){
      const t = M.meetTable(Math.max(1, Math.min(2, r.seats || 1)));
      group.add(t.root); centerOn(t.root, r.x0 + r.w / 2, r.z0 + r.d / 2 - 0.2);
      R.seats = t.seats.map(s => localToWorld(t.root, s));
      R.obstacles.push(t.root);
      // 왼뒤 구석 화분 — 유리 원목 틀 기둥과 겹치지 않게 모서리에서 0.6 띄운다(QA 2차 6: 0.45 에서 틀 기둥과 겹쳤다)
      const pl = envOr("bigPlant", undefined, () => M.plant()); group.add(pl); centerOn(pl, r.x0 + 0.6, r.z0 + 0.6); R.obstacles.push(pl);
    } else if (r.kind === "lounge"){
      const n = Math.max(3, Math.min(6, r.seats || 0));
      const sofas = (r.seats || 0) > 6 ? 2 : 1;
      for (let k = 0; k < sofas; k++){
        const so = M.sofa(k === 0 ? n : Math.min(6, (r.seats || 0) - 6));
        group.add(so.root);
        const cx = sofas === 1 ? r.x0 + r.w / 2 : r.x0 + r.w * (k === 0 ? 0.3 : 0.7);
        centerOn(so.root, cx, r.z0 + 1.1);
        for (const s of so.seats) R.seats.push(localToWorld(so.root, s));
        R.obstacles.push(so.root);
      }
      // 창가 라운지 — 소파(앉는 자리) + 오른쪽 끝 카페 바 + 왼쪽 앞 빈백 둘 + 큰 화분. 소파 앞(앉으러 오는 길)은 비운다
      const pl = envOr("bigPlant", undefined, () => M.plant()); group.add(pl); centerOn(pl, r.x0 + 0.4, r.z0 + 0.35); R.obstacles.push(pl);
      // 카페 바는 라운지가 넓을 때만(≥ 8) — 좁은 창(2열)에선 소파 끝과 의자가 겹친다(계산: 2열 라운지 5.9 에 소파 4.2)
      if (M.env && M.env.cafeBar && r.w >= 8){
        const bl = Math.min(2.2, r.w * 0.25);
        const bar = M.env.cafeBar({ len: bl }); group.add(bar); centerOn(bar, r.x0 + r.w - bl / 2 - 0.25, r.z0 + 0.4); R.obstacles.push(bar);
        if (M.env.stool) for (let k = 0; k < 2; k++){ const st = M.env.stool(); group.add(st); centerOn(st, r.x0 + r.w - 0.55 - k * 0.6, r.z0 + 1.15); R.obstacles.push(st); }
      } else if (M.shelf){ const sh = M.shelf(); group.add(sh); centerOn(sh, r.x0 + r.w - 0.7, r.z0 + 0.25); R.obstacles.push(sh); }
      if (M.env && M.env.beanBag){
        const pts = [[0.7, r.d - 0.75], [1.45, r.d - 0.55]];
        for (const [dx, dz] of pts){ const bb = M.env.beanBag(); group.add(bb); centerOn(bb, r.x0 + dx, r.z0 + dz); R.obstacles.push(bb); }
      }
    }
    group.traverse(n => { if (n.isMesh){ n.receiveShadow = true; } });
    scene.add(group);
    R.plate = document.createElement("div");
    R.plate.className = "f3r";
    R.plate.dataset.room = r.id;
    // ⚠ `data-zone` 을 쓰지 않는다 — office.html 의 `[data-zone]` 루프가 구역 이름 글자로 통째로 덮는다
    R.plate.dataset.kind = r.kind;
    plateLayer.appendChild(R.plate);
    R.plateHtml = "";
    return R;
  }
  function footprint(o){
    o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o);
    return { w: b.max.x - b.min.x, d: b.max.z - b.min.z };
  }
  // 물체의 바닥 상자 가운데를 (x, z) 에 맞춘다 — 모델 원점이 어디든 자리 계산이 같아진다
  function centerOn(o, x, z){
    o.position.set(0, 0, 0); o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o);
    o.position.set(x - (b.min.x + b.max.x) / 2, 0, z - (b.min.z + b.max.z) / 2);
    o.updateMatrixWorld(true);
  }
  // 좌석의 나머지 칸(table·rest — 책상 자리인가, 손 소품을 어디 두나)은 그대로 실어 rig.setPose 에 넘긴다
  function localToWorld(root, s){
    const v = new THREE.Vector3(s.x, 0, s.z).applyMatrix4(root.matrixWorld);
    return { ...s, x: v.x, z: v.z, ry: (s.ry || 0) + root.rotation.y };
  }

  let river = null;               // 창밖 한강 풍경(env.riverView) — 시간대·물결. ⚠ `view` 는 확대·이동 상태 이름이라 쓰지 않는다
  let archObstacles = [];         // 기둥 — 길 찾기에서 막는 칸
  function buildArch(){
    if (river && river.dispose) river.dispose();             // 창밖 풍경은 자기 자원(인스턴스 버퍼 등)을 따로 푼다
    if (arch){ scene.remove(arch); disposeTree(arch); }
    arch = new THREE.Group();
    archObstacles = [];
    // ── 디오라마 껍데기(design §9-2) ── 왼쪽 벽(바닥~천장 책장) 바깥면 x = wallX0, 바닥 판은 그 벽부터 오른쪽 끝까지.
    // 앞·오른쪽은 연다(불변식 4 — 관찰자 쪽) — 판 두께(SLAB_T)의 단면이 보인다. 판 밖은 바탕면(ground)에 긴 그림자
    let wallX0 = G.SHELF_X - 0.65;
    let side = null;
    shell.sideH = 0;
    if (M.env && M.env.sideWall){
      side = M.env.sideWall({ len: lay.D, height: G.SIDE_H, thickness: 0.3 });
      arch.add(side);
      const fp = footprint(side);
      centerOn(side, G.SHELF_X - fp.w / 2, lay.D / 2);           // 책장 면이 SHELF_X 에 오게
      wallX0 = G.SHELF_X - fp.w;
      shell.sideH = G.SIDE_H;
      archObstacles.push(side);
      // 그림자는 모델이 정한다 — 책장 세부 메시는 그림자를 안 드리고 보이지 않는 「shelfShadow」 상자가 대신 드린다(1.6cm 판재가 그림자 텍셀보다
      // 얇아 책 높이가 계단으로 비쳤다). 여기서 전부 켜면 그 계단이 돌아오고 그림자 패스 삼각형이 8.6k 늘었다
      side.traverse(n => { if (n.isMesh) n.receiveShadow = true; });
    }
    shell.x0 = wallX0;
    shell.slab = !!(M.env && M.env.slab);
    const sw = lay.W - wallX0, sd0 = lay.D;
    const fl = M.env && M.env.slab ? M.env.slab({ w: sw, d: sd0, thickness: G.SLAB_T })
      : envOr("floor", { w: sw, d: sd0 }, () => {
          const m = new THREE.Mesh(own(new THREE.PlaneGeometry(sw, sd0)), M.mat(M.colors.corridor)); m.rotation.x = -Math.PI / 2; return m; });
    fl.position.set(wallX0 + sw / 2, 0, sd0 / 2);
    fl.traverse(n => { if (n.isMesh){ n.receiveShadow = true; n.castShadow = true; } });
    arch.add(fl);
    // 바탕면 — 방이 놓인 따뜻한 면(밤엔 어두운 면 + 방 앞 실내 불빛 웅덩이). 긴 그림자를 받는다
    if (M.env && M.env.ground){
      // room 을 주면 밤 불빛 웅덩이가 방 앞에 서고 그림자 판이 그림자가 실제로 떨어질 데로 줄어든다(모델 계약)
      const gr = M.env.ground({ x0: wallX0 - 40, x1: lay.W + 40, z0: -14, z1: lay.D + 40, y: -G.SLAB_T,
                                room: { x0: wallX0, x1: lay.W, z0: 0, z1: lay.D } });
      (gr.root || gr).traverse(n => { if (n.isMesh) n.receiveShadow = true; });
      arch.add(gr.root || gr);
      if (gr.setTimeOfDay) gr.setTimeOfDay(tod);
      groundObj = gr;
    } else groundObj = null;
    // 통창 — 뒤쪽(z=0) 한 면 전체, 바닥부터 천장까지. 창살(틀)은 그림자를 드린다 — 해가 창 뒤에서 들어와 바닥에 줄무늬(design §9-2 ③).
    // 어느 메시가 그림자를 드리는지는 모델이 정한다(유리는 안 드린다)
    if (M.env && M.env.windowWall){
      const ww = M.env.windowWall({ x0: wallX0, x1: lay.W, z: 0, height: G.WIN_H });
      arch.add(ww.root);
    }
    if (M.env && M.env.riverView){
      river = M.env.riverView({ x0: -18, x1: lay.W + 18, z: -0.25, floorY: 0, margin: 0 });
      if (river.setTimeOfDay) river.setTimeOfDay(tod);
      river.root.traverse(n => { if (n.isMesh){ n.castShadow = false; n.receiveShadow = false; } });
      arch.add(river.root);
    } else river = null;
    // 기둥 — 창가 줄 양 끝과 동네 사이 통로 줄에(창 바로 안쪽). 창가 길(WIN_GAP)을 다 막지 않는 깊이
    if (M.env && M.env.column){
      // 오른쪽 끝 + 동네 사이 통로 줄(창 바로 안쪽). 왼쪽 끝은 책장 벽이 받친다
      const xs = [lay.W - 0.3];
      for (let k = 1; k < (lay.cols || 3); k++) xs.push(G.EDGE_L - G.AISLE / 2 + k * (G.ROOM_W + G.AISLE));
      for (const x of xs){ const c = M.env.column(); arch.add(c); centerOn(c, x, 0.32); archObstacles.push(c); c.traverse(n => { if (n.isMesh){ n.castShadow = true; n.receiveShadow = true; } }); }
    }
    // 출입구 — 사무실 앞 왼쪽(책장 벽과 첫 동네 사이 길 끝). 홀 매트 + 화분 한 쌍. 퇴근하는 사람은 여기로 나가고, 출근하는 사람은 여기서 들어온다
    exitPt = { x: (G.SHELF_X + G.EDGE_L) / 2 + 0.05, z: lay.D - 0.42 };
    archRects = [];
    if (M.env && M.env.entrance){
      // 출입구 묶음(매트 + 화분 한 쌍, 폭 ~2.04)은 **책장 면 안쪽·판 앞끝 안쪽**에 둔다 — 길 가운데에 두면 왼쪽 화분이 책장 벽 속에,
      // 매트가 책장 밑과 판 앞끝 밖으로 나갔다(QA 2차 2: 화분 중심 x 0.205 = 벽 안). 출입구 점은 매트 가운데(걷는 곳)
      const en = M.env.entrance(); arch.add(en);
      const fpE = en.userData.footprint || footprint(en);
      exitPt = { x: Math.max(exitPt.x, G.SHELF_X + 0.06 + fpE.w / 2), z: Math.min(exitPt.z, lay.D - 0.06 - fpE.d / 2) };
      centerOn(en, exitPt.x, exitPt.z);
      en.traverse(n => { if (n.isMesh) n.receiveShadow = true; });
      // 매트는 걷는 곳, 화분 둘만 막는다(userData.blocks — 모델 좌표 사각형) — 출입구 점(exitPt)은 매트 가운데라 빈칸으로 남는다
      for (const b of (en.userData.blocks || [])){
        const c = new THREE.Vector3(b.x, 0, b.z).applyMatrix4(en.matrixWorld);
        archRects.push({ x0: c.x - b.w / 2, z0: c.z - b.d / 2, x1: c.x + b.w / 2, z1: c.z + b.d / 2 });
      }
    } else {
      const mat = new THREE.Mesh(own(new THREE.PlaneGeometry(0.9, 0.8)), M.mat(M.colors.rug || M.colors.door || M.colors.wallTop));
      mat.rotation.x = -Math.PI / 2; mat.position.set(exitPt.x, 0.008, exitPt.z); mat.receiveShadow = true;
      arch.add(mat);
    }
    scene.add(arch);
    placeSun();
  }
  let groundObj = null;
  let archRects = [];             // 껍데기에서 막는 사각형(출입구 화분 등 — 물체 상자가 아니라 모델이 준 사각형)
  const shell = { x0: 0, sideH: 0, slab: false };      // 카메라 틀이 쓰는 껍데기 치수(왼쪽 벽 바깥 x·벽 높이·판 단면 유무)
  // 해 — 시간대 빛(lightsFor)의 방향으로 둔다. 창 뒤에서 낮게 들어오면 그림자가 길다(노을) → 그림자 상자를 넉넉히(바탕면에 긴 그림자)
  function placeSun(){
    if (!lay) return;
    const L = (M.lightsFor ? M.lightsFor(tod) : null) || M.lights || {};
    // 모델이 빛 공간에 맞춘 그림자 상자를 주면 그걸 쓴다 — 정사각 상자보다 텍셀이 작다(노을 1.85→1.19cm, 낮 1.49→1.18cm: 남은 계단 −36%).
    // 위치·대상·절두체·그림자 세기를 모델이 다 정한다
    if (M.fitSunShadow){ M.fitSunShadow(sun, { x0: shell.x0, x1: lay.W, z0: 0, z1: lay.D }, tod); return; }
    // 그림자 상자 = 사무실 + 그 시간대 그림자 길이(모델 shadowLen — 노을이 가장 길다). 넉넉히 잡으면 그림자 해상도가 떨어진다
    const span = Math.max(lay.W, lay.D) * 0.75 + 0.6 * (L.shadowLen != null ? L.shadowLen : 8);
    if (L.shadowIntensity != null && "intensity" in sun.shadow) sun.shadow.intensity = L.shadowIntensity;   // 제 그림자 속 셔츠 대비(모델 실측)
    const sd = new THREE.Vector3(...(L.sunDir || [-0.42, 1.0, 0.72])).normalize().multiplyScalar(40);
    sun.position.set(lay.W * 0.5 + sd.x, sd.y, lay.D * 0.5 + sd.z);
    sun.target.position.set(lay.W / 2, 0, lay.D / 2);
    Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 1, far: 120 });
    sun.shadow.camera.updateProjectionMatrix();
  }

  function rebuildNav(){
    nav = new Nav(lay.W, lay.D, G.CELL);
    const c = G.CLEAR;
    // 바깥 테두리 — 사무실 밖은 길이 아니다
    nav.rect(-1, -1, lay.W + 1, 0.25, 1); nav.rect(-1, lay.D - 0.25, lay.W + 1, lay.D + 1, 1);
    nav.rect(-1, -1, 0.25, lay.D + 1, 1); nav.rect(lay.W - 0.25, -1, lay.W + 1, lay.D + 1, 1);
    wallRects = [];
    for (const R of rooms.values()){
      for (const w of R.walls){
        nav.rect(w.x0 - c, w.z0 - c, w.x1 + c, w.z1 + c, 1);
        wallRects.push(w);
      }
    }
    const fp = G.FURN_PAD;
    for (const R of rooms.values()){
      for (const o of R.obstacles){
        const b = new THREE.Box3().setFromObject(o);
        nav.rect(b.min.x - fp, b.min.z - fp, b.max.x + fp, b.max.z + fp, 2);
      }
      // 모델이 준 가구 사각형(브레이크 코너 — 러그는 걷는 곳이라 물체 상자 전체를 막지 않는다)
      for (const r2 of R.blocks || []) nav.rect(r2.x0 - fp, r2.z0 - fp, r2.x1 + fp, r2.z1 + fp, 2);
    }
    // 기둥(창가)·책장 벽 — 동네에 안 딸린 가구라 따로 막는다. 출입구 화분은 모델이 준 사각형
    for (const o of archObstacles){
      const b = new THREE.Box3().setFromObject(o);
      nav.rect(b.min.x - fp, b.min.z - fp, b.max.x + fp, b.max.z + fp, 2);
    }
    for (const r of archRects) nav.rect(r.x0 - fp, r.z0 - fp, r.x1 + fp, r.z1 + fp, 2);
    const seats = [];
    for (const R of rooms.values()){
      for (const d of R.desks){ nav.carveAccess(d.seat.x, d.seat.z, d.seat.ry); seats.push(d.seat); }
      for (const s of R.seats){ nav.carveAccess(s.x, s.z, s.ry); seats.push(s); }
    }
    // 갇힌 자리 = **출입구에서 닿지 않는 자리.** 「옆에 빈칸이 하나 있나」로 세면 뒷벽·책상 줄 사이 주머니에 갇힌 자리도
    // 통과로 쳤다(QA B2 — 4명 방이 전부 순간이동인데 이 수는 0). 길 찾기와 같은 규칙(8방향·모서리 자르기 금지)으로 퍼진다
    const reach = nav.flood(exitPt.x, exitPt.z);
    stats.sealedSeats = seats.filter(s => !reach[nav.iz(s.z) * nav.nx + nav.ix(s.x)]).length;
  }

  /**
   * 방 목록을 맞춘다. 기하가 바뀌는 값(방 목록·책상 수·좌석 수)이 바뀔 때만 짓고,
   * 불 켜짐·문패 글자는 매번 반영한다.
   * plan = { rooms: [{ id, kind: "dept"|"meeting"|"lounge", desks, seats, lit, plate (HTML) }] }
   */
  function colsFor(plan){
    const depts = plan.rooms.filter(r => r.kind === "dept").length;
    const a = (host.clientWidth || 800) / Math.max(1, host.clientHeight || 600);
    return a < 0.8 ? 2 : depts > 9 ? 4 : 3;
  }
  // 책상 바닥 깊이(의자 포함) — 모델에서 한 번 잰다. 테마가 바뀌면 다시 잰다
  let deskFD = 0;
  function deskDepth(){ if (!deskFD){ const d = M.desk(); deskFD = footprint(d.root).d; } return deskFD; }
  function setLayout(plan, force){
    lastPlan = plan;
    const cols = colsFor(plan);
    const nl = layoutRooms(plan, cols, deskDepth());
    // 행 깊이도 열쇠에 넣는다 — 붐비는 방이 행을 깊게 하면 아래 방들이 전부 내려간다(전부 다시 짓는다)
    const key = cols + "#" + nl.rowD.map(d => d.toFixed(2)).join(",") + "#" + nl.rooms.map(r => r.id + ":" + r.kind).join("|");
    let changed = false;
    if (force || key !== layKey){
      for (const R of rooms.values()) clearRoom(R);
      rooms.clear();
      layKey = key; lay = nl;
      buildArch();
      changed = true;
      fit();
      // 평면도가 통째로 바뀌었다 — 옛 좌표에서 걸어가게 하면 새 벽 속에서 출발한다. 다음 sync 가 **새 자리에 바로** 놓는다
      resetPlacement();
    } else lay = nl;
    for (const r of nl.rooms){
      const rk = roomKeyOf(r);
      let R = rooms.get(r.id);
      if (!R || R.roomKey !== rk){
        if (R) clearRoom(R);
        R = buildRoom(r); R.roomKey = rk; rooms.set(r.id, R);
        changed = true;
      }
      R.r = r;
      // 불 켜짐 — 일하는 사람이 있는 방은 바닥이 밝다(불변식 8: 불 = 일). 꺼진 방은 어둡지만 사라지지 않는다(불변식 15·24)
      // riverview: 바닥 대신 그 동네 러그의 밝기 — 칸막이가 없으니 「불 켜진 방」이 러그 톤으로 읽힌다
      if (R.setLit) R.setLit(!!r.lit);
      if (r.plate !== R.plateHtml){ R.plate.innerHTML = r.plate || ""; R.plateHtml = r.plate; R.pmeasure = true; }
      R.plate.classList.toggle("lit", !!r.lit);
    }
    if (changed){ rebuildNav(); for (const P of people.values()) P.tkey = ""; }
    dirty = true;
  }

  // 평면도가 바뀌면(열 수·행 깊이·테마) 모두를 「아직 안 놓음」으로 — 방문은 「relayout」 으로 끝내고, 나가던 사람은 지운다
  function resetPlacement(){
    for (const P of [...people.values()]){
      if (P.visit){ const v = P.visit; P.visit = null; v.done = true; v.cb.onEnd && v.cb.onEnd("relayout"); }
      if (P.leaving){ removePerson(P); continue; }
      P.placed = false; P.walking = false; P.path = null; P.tkey = ""; P.onArrive = null; P.zoneMove = false;
      P.el.classList.remove("walk");
    }
    firstSync = true;
  }

  // ── 사람 ─────────────────────────────────────────────────────────
  const lookKey = l => [l.palette_slot, l.prop_slot, l.monogram || "", l.guest ? 1 : 0, l.scale || 1].join(":");
  function makeRig(look, name){
    const rig = M.person(look);
    rig.root.traverse(n => { if (n.isMesh){ n.castShadow = true; } });
    // 팀원(서브에이전트)은 몸을 줄인다 — 팀장과 한눈에 갈린다. 몸을 줄이면 보폭도 같이 줄어서,
    // 같은 속도로 걸리려면 다리 주기를 그만큼 빨리 돌린다(불변식 12 — 안 맞추면 발이 미끄러진다)
    const sc = look.scale || 1;
    if (sc !== 1) rig.root.scale.setScalar(sc);
    // 보폭 = 이동 속도 × 다리 주기(불변식 12) — 모델 기본 주기는 1.0 단위/초 가정이라 안 알려 주면 발이 미끄러진다
    if (rig.setWalkSpeed) rig.setWalkSpeed(G.SPEED / sc);
    // 누르면 고르는 이름 — 팀원을 누르면 팀장을 고른 것과 같다(상세는 팀장 카드에 팀원 목록으로 있다)
    const pick = look.pick || name;
    rig.root.userData.person = pick;
    for (const m of rig.pickables || []) m.userData.person = pick;
    scene.add(rig.root);
    return rig;
  }
  function ensurePerson(spec){
    let P = people.get(spec.name);
    if (P && P.lk !== lookKey(spec.look)){
      // 정체성 슬롯이 바뀌었다 — 모델만 갈아 끼우고 자리·걸음은 그대로
      const pos = P.pos.clone();
      scene.remove(P.rig.root); P.rig.dispose();
      P.rig = makeRig(spec.look, spec.name); P.lk = lookKey(spec.look);
      P.pos = P.rig.root.position; P.pos.copy(pos); P.rig.root.rotation.y = P.ry;
      const pose = P.pose; P.pose = ""; P.poseKey = ""; P.headY = {}; P.act = "";
      if (pose) setPose(P, pose, P.final && P.final.seat);
    }
    if (P) return P;
    const rig = makeRig(spec.look, spec.name);
    const el = document.createElement("div");
    el.className = "f3p" + (spec.crew ? " crew" : "");
    el.innerHTML = '<div class="in"><span class="bubble" hidden></span><span class="mk"></span><span class="tag"></span></div>';
    const pickName = spec.crew ? spec.crew.lead : spec.name;
    el.querySelector(".tag").addEventListener("click", ev => { ev.stopPropagation(); opts.onPick && opts.onPick(pickName); });
    personLayer.appendChild(el);
    P = { name: spec.name, rig, lk: lookKey(spec.look), el, tagEl: el.querySelector(".tag"), bubEl: el.querySelector(".bubble"),
          inEl: el.querySelector(".in"), measure: true, lw: 40, lh: 16,
          pos: rig.root.position, ry: 0, pose: "", act: "", walking: false, path: null, pi: 0, final: null, tkey: "",
          // ⚠ lx·ly 는 NaN 이 아니라 먼 값으로 시작한다 — NaN 과의 비교는 늘 거짓이라 이름표가 한 번도 안 놓였다(첫 실측)
          placed: false, visit: null, spec, leaving: false, headY: {}, lx: -1e9, ly: -1e9, zone: null, onArrive: null, zoneMove: false };
    people.set(spec.name, P);
    return P;
  }
  function removePerson(P){
    scene.remove(P.rig.root); P.rig.dispose(); P.el.remove(); people.delete(P.name);
  }
  function setPose(P, pose, seat){
    // 같은 「앉음」이어도 책상 자리와 소파는 팔 자세·소품 자리가 다르다 — 좌석까지 열쇠에 넣는다
    const key = pose + (pose === "sit" && seat ? "|" + (seat.table === false ? "n" : "t") + (seat.rest || []).join(",") : "");
    if (P.poseKey === key) return;
    P.pose = pose; P.poseKey = key; P.rig.setPose(pose, seat);
    if (P.headY[pose] == null){
      P.rig.root.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(P.rig.root);
      P.headY[pose] = b.max.y;            // 자세마다 머리 높이 — 이름표 자리
    }
    dirty = true;
  }

  // 사람이 있어야 할 자리(월드) — 자세 포함
  function targetOf(spec){
    const at = spec.at || {};
    if (at.kind === "crew") return crewPlan.get(spec.name) || null;    // planCrew 가 sync 머리에서 한꺼번에 정한다
    if (at.kind === "desk"){
      const R = rooms.get(spec.home); const d = R && R.desks[spec.desk];
      if (!d) return null;
      if (spec.pose === "stand"){
        // 서 있는 사람(차례·대기)은 책상 **옆 빈 곳**, 양옆이 이웃 책상이면 **의자 뒤**에 선다(의자 자리면 의자와 겹친다).
        // 빈 곳 판정은 길 찾기 격자 그대로 — 그려진 책상과 막힌 칸이 같은 상자에서 나온다
        const cands = [rot(0.72, 0.1, d.seat.ry), rot(-0.72, 0.1, d.seat.ry)];
        const off = cands.find(c => nav && nav.freeXZ(d.seat.x + c.x, d.seat.z + c.z)) || rot(0, -0.36, d.seat.ry);
        return { x: d.seat.x + off.x, z: d.seat.z + off.z, ry: d.seat.ry, pose: "stand", room: spec.home };
      }
      return { x: d.seat.x, z: d.seat.z, ry: d.seat.ry, pose: "sit", room: spec.home, seat: d.seat };
    }
    if (at.kind === "meet" || at.kind === "lounge"){
      const R = [...rooms.values()].find(x => x.r.kind === (at.kind === "meet" ? "meeting" : "lounge"));
      if (!R) return null;
      const s = R.seats[at.seat];
      if (s) return { x: s.x, z: s.z, ry: s.ry, pose: "sit", room: R.r.id, seat: s };
      // 자리가 모자라면 방 앞쪽 통로에 선다(라운지 8명 초과 같은 드문 경우)
      const k = at.seat - R.seats.length;
      return { x: R.r.x0 + 0.8 + (k % 6) * 0.9, z: R.r.z0 + R.r.d - 0.9, ry: 0, pose: "stand", room: R.r.id };
    }
    return null;
  }
  const rot = (x, z, ry) => ({ x: x * Math.cos(ry) + z * Math.sin(ry), z: -x * Math.sin(ry) + z * Math.cos(ry) });

  // ── 팀원(서브에이전트) 자리 — crew-v1 「화면 계약」 ──
  // 팀원은 **팀장 책상 둘레에 선다**(일은 책상에서 한다 — 팀장이 회의·라운지·방문 중이어도 남는다).
  // 책상이 없는 팀장(방 미정 → 라운지)은 팀장이 앉은 자리 둘레. 후보는 의자 기준 좌표(x 오른쪽, z 책상 쪽):
  // 의자 뒤 → 뒤 비스듬히 → 옆 → 더 뒤. 책상 앞(+z)은 다음 줄 의자라 안 쓴다
  const CREW_CANDS = [[0, -0.8], [0.6, -0.72], [-0.6, -0.72], [0.98, -0.2], [-0.98, -0.2], [0, -1.3], [0.62, -1.28], [-0.62, -1.28],
                      [1.2, -0.75], [-1.2, -0.75], [1.15, 0.45], [-1.15, 0.45]];
  const CREW_GAP = 0.42;          // 팀원끼리·의자·서 있는 사람과 이만큼 띄운다(몸 폭 0.3 + 여유)
  let crewPlan = new Map();
  function crewAnchor(leadSpec){
    if (!leadSpec) return null;
    if (leadSpec.home != null && leadSpec.desk >= 0){
      const R = rooms.get(leadSpec.home); const d = R && R.desks[leadSpec.desk];
      if (d) return { x: d.seat.x, z: d.seat.z, ry: d.seat.ry, R, key: leadSpec.home + "#" + leadSpec.desk };
    }
    // 책상 없는 팀장(방 미정)은 라운지가 자리다 — 회의에 가도 팀원은 따라가지 않고 라운지에 남는다(회의 탁자 둘레를 막지 않게, QA 비4)
    const t = leadSpec.at && leadSpec.at.kind === "lounge" ? targetOf(leadSpec) : null;
    if (t) return { x: t.x, z: t.z, ry: t.ry, R: rooms.get(t.room), key: t.room + "@" + t.x.toFixed(2) + "," + t.z.toFixed(2) };
    const L = [...rooms.values()].find(x => x.r.kind === "lounge");
    if (!L) return null;
    // 라운지 앞쪽 가운데 — ry=0 이면 후보의 「의자 뒤(-z)」가 방 안쪽(뒷벽 쪽)이 된다
    return { x: L.r.x0 + L.r.w / 2, z: L.r.z0 + L.r.d - 0.7, ry: 0, R: L, key: "lounge-front" };
  }
  function planCrew(specs){
    const plan = new Map();
    const bySpec = new Map(specs.map(s => [s.name, s]));
    // 이미 차 있는 곳 — 모든 의자·소파 자리(빈 것 포함) + 사람(팀원 아닌)이 있을 자리 전부(차례로 선 사람·라운지 통로에 선 사람).
    // 팀원은 그 위에 서지 않는다. 첫 판은 책상 의자·책상 옆 선 사람만 봐서 붐비는 방에서 서 있는 사람과 포개졌다(QA 비5)
    const taken = [];
    for (const R of rooms.values()){
      for (const d of R.desks) taken.push([d.seat.x, d.seat.z]);
      for (const s of R.seats || []) taken.push([s.x, s.z]);
    }
    for (const s of specs){
      if (s.crew || !s.at || s.at.kind === "gone") continue;
      const t = targetOf(s); if (t) taken.push([t.x, t.z]);
    }
    const okAt = (x, z, R, gap = CREW_GAP) => {
      if (!nav || !nav.freeXZ(x, z)) return false;
      if (R){ const r = R.r, m = 0.3; if (x < r.x0 + m || x > r.x0 + r.w - m || z < r.z0 + m || z > r.z0 + r.d - m) return false; }
      for (const [tx, tz] of taken) if (Math.hypot(tx - x, tz - z) < gap) return false;
      return true;
    };
    const face = (a, x, z) => { const c = rot(0, 0.5, a.ry); return Math.atan2(a.x + c.x - x, a.z + c.z - z); };
    const crew = specs.filter(s => s.crew).sort((a, b) => a.crew.n - b.crew.n);
    const anchors = new Map();
    const anchorOf = s => { if (!anchors.has(s.crew.lead)) anchors.set(s.crew.lead, crewAnchor(bySpec.get(s.crew.lead))); return anchors.get(s.crew.lead); };
    // 1차 — 전에 서던 자리가 아직 쓸 만하면 그대로(앞 팀원이 끝났다고 남은 팀원이 자리를 옮기지 않는다)
    const rest = [];
    for (const s of crew){
      const a = anchorOf(s), P = people.get(s.name);
      const k = P && P.crewSpot;
      if (a && k && k.anchor === a.key && okAt(k.x, k.z, a.R)){
        taken.push([k.x, k.z]); plan.set(s.name, { x: k.x, z: k.z, ry: face(a, k.x, k.z), pose: "stand", room: a.R ? a.R.r.id : null });
      } else rest.push(s);
    }
    // 2차 — 새 팀원(또는 자리를 잃은 팀원)은 후보 순서대로, 다 막혔으면 둘레를 넓혀 가며 찾는다
    for (const s of rest){
      const a = anchorOf(s); if (!a) continue;          // 팀장이 없다 — targetOf 가 null → fallbackOf(+unplaced)
      let spot = null;
      for (const [cx, cz] of CREW_CANDS){ const o = rot(cx, cz, a.ry); if (okAt(a.x + o.x, a.z + o.z, a.R)){ spot = { x: a.x + o.x, z: a.z + o.z }; break; } }
      // 둘레를 넓혀 가며 — 먼저 제 간격(0.42)으로, 다음엔 몸이 안 포개질 만큼(0.32)으로. 방 안·빈칸은 끝까지 지킨다
      for (const [gap, rMax] of [[CREW_GAP, 2.4], [0.32, 3.6]])
        for (let r = 0.8; !spot && r <= rMax; r += 0.2)
          for (let k = 0; k < 24 && !spot; k++){ const th = k / 24 * Math.PI * 2, x = a.x + Math.sin(th) * r, z = a.z + Math.cos(th) * r; if (okAt(x, z, a.R, gap)) spot = { x, z }; }
      if (!spot){
        // 그래도 없다 — 방이 꽉 찼다. 막힌 칸이나 남의 몸 위에 세우지 않고 **세지 않은 채 숨긴다**(수는 팀장 칩에 그대로 있다)
        stats.crewCramped++;
        plan.set(s.name, { hide: true });
        continue;
      }
      taken.push([spot.x, spot.z]);
      const P = people.get(s.name); if (P) P.crewSpot = { x: spot.x, z: spot.z, anchor: a.key };
      else pendingSpot.set(s.name, { x: spot.x, z: spot.z, anchor: a.key });
      plan.set(s.name, { x: spot.x, z: spot.z, ry: face(a, spot.x, spot.z), pose: "stand", room: a.R ? a.R.r.id : null });
    }
    return plan;
  }
  const pendingSpot = new Map();    // 처음 보는 팀원 — 사람 객체가 생기기 전에 정한 자리
  const crewLog = [];               // 검수용 — 팀원이 어디서 나왔고 어디서 사라졌나(팀장과의 거리)
  // 사라짐(out)의 d 는 **팀원이 떠날 때 팀장이 가던 곳(ax·az)까지** 잰다 — 지금 팀장 몸까지 재면 팀장이 같은 틱에 일어서 걷는 동안
  // 「아직 가는 중」이 예외로 빠져 옛 자리(의자)를 노린 팀원이 통과했다(11-06, 두 번째 예외 결함).
  // leadMoved(예외) = 팀장이 **방 밖으로** 가는 중이었다(away) · 또는 그 사이 목적지가 바뀌었다. 생김(in)의 d 는 팀장 몸까지
  function logCrew(ev, P, ax, az, away){
    const L = people.get(P.spec.crew.lead);
    const toLead = L ? Math.hypot(L.pos.x - P.pos.x, L.pos.z - P.pos.z) : null;
    const toAim = ax != null ? Math.hypot(ax - P.pos.x, az - P.pos.z) : toLead;
    crewLog.push({ ev, name: P.name, lead: P.spec.crew.lead, t: Math.round(now()),
                   d: toAim == null ? null : +toAim.toFixed(2),
                   leadWalking: !!(L && L.walking), leadHidden: !!(L && !L.rig.root.visible),
                   leadMoved: !!(away || (L && ax != null && L.final && Math.hypot(L.final.x - ax, L.final.z - az) > 0.15)) });
    if (crewLog.length > 200) crewLog.shift();
  }
  function fallbackOf(spec){
    const R = [...rooms.values()].find(x => x.r.kind === "lounge") || [...rooms.values()][0];
    if (!R) return null;
    let h = 0; for (const ch of spec.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const k = h % 6;
    return { x: R.r.x0 + 0.8 + k * Math.min(0.9, (R.r.w - 1.6) / 5), z: R.r.z0 + R.r.d - 0.6, ry: 0, pose: "stand", room: R.r.id };
  }

  function walkTo(P, t, then){
    P.final = t; P.onArrive = then || null;
    if (reduced || !nav){ arrive(P); return; }
    const p = nav.path(P.pos.x, P.pos.z, t.x, t.z);
    if (!p){ stats.noPath++; arrive(P); return; }
    p[0] = [P.pos.x, P.pos.z];
    p.push([t.x, t.z]);
    P.path = p; P.pi = 1; P.walking = true;
    setPose(P, "walk"); P.rig.setAct("none"); P.act = "";
    P.el.classList.add("walk");
    dirty = true;
  }
  function arrive(P){
    const t = P.final;
    P.walking = false; P.path = null;
    P.el.classList.remove("walk");
    if (t){ P.pos.set(t.x, 0, t.z); P.ry = t.ry; P.rig.root.rotation.y = t.ry; setPose(P, t.pose, t.seat); }
    applyAct(P);
    const f = P.onArrive; P.onArrive = null;
    dirty = true;
    if (P.zoneMove && !P.visit){ P.zoneMove = false; opts.onZoneMove && opts.onZoneMove(P.name); }
    if (f) f();
  }
  function applyAct(P){
    if (P.walking) return;
    const a = (P.visit && P.visit.arrived) ? "none" : (P.spec.act || "none");
    if (a !== P.act){ P.act = a; P.rig.setAct(a); }
  }

  /**
   * 사람 목록을 맞춘다. 목록에 없는 사람은 지운다(관측이 끝난 것을 그리지 않는다 — 2D 판의 유령 결함).
   * spec = { name, look, home, desk, deskScreen, at:{kind, seat}, pose, act, dim, blocked, waiting, guest, hidden, label }
   */
  let lastSpecs = null;
  function sync(specs){
    lastSpecs = specs;
    // 팀원 자리는 **한꺼번에** 정한다 — 한 사람씩 정하면 뒤에 오는 팀장의 서 있는 자리·다른 팀 팀원과 겹치는 걸 못 본다
    crewPlan = planCrew(specs);
    const alive = new Set();
    for (const spec of specs){
      alive.add(spec.name);
      const gone = spec.at && spec.at.kind === "gone";
      let P = people.get(spec.name);
      if (gone){
        // 퇴근 — 출입구로 걸어 나가 사라진다. 처음 보는 퇴근자는 그리지 않는다
        if (P && !P.leaving){
          P.leaving = true; if (P.visit) endVisit(P, "left");
          P.el.classList.add("gone");
          if (!P.placed || reduced) removePerson(P);
          else walkTo(P, { x: exitPt.x, z: exitPt.z, ry: Math.PI, pose: "stand" }, () => removePerson(P));
        }
        continue;
      }
      if (P && P.leaving){ removePerson(P); P = null; }   // 나가던 중에 다시 출근 — 새로 들어온다
      P = ensurePerson(spec);
      P.spec = spec;
      if (pendingSpot.has(spec.name)){ P.crewSpot = pendingSpot.get(spec.name); pendingSpot.delete(spec.name); }
      // 책상 화면은 그 사람이 자리에 없어도 그 사람 몫이다(회의 간 사람의 화면은 켜진 채)
      if (spec.home != null && spec.desk >= 0){
        const R = rooms.get(spec.home); const d = R && R.desks[spec.desk];
        if (d && d.screen !== spec.deskScreen){ d.obj.setScreen(spec.deskScreen || "off"); d.screen = spec.deskScreen; dirty = true; }
      }
      P.rig.setDim(!!spec.dim);
      P.rig.root.visible = !spec.hidden;
      const cl = P.el.classList;
      cl.toggle("blocked", !!spec.blocked); cl.toggle("waiting", !!spec.waiting && !spec.blocked);
      cl.toggle("guest", !!spec.guest); cl.toggle("dim", !!spec.dim); cl.toggle("hide", !!spec.hidden);
      cl.toggle("sel", isSel(P));
      // 이름표 = 이름 + (팀장이면) 팀원 수 칩. 칩은 이름과 다른 노드라 이름 글자만 따로 읽힌다(.nm)
      const tagKey = (spec.label || spec.name) + "|" + (spec.badge || "") + "|" + (spec.title || "");
      if (P.tagKey !== tagKey){
        P.tagKey = tagKey;
        P.tagEl.innerHTML = '<span class="nm"></span>' + (spec.badge ? '<i class="cn"></i>' : "");
        P.tagEl.firstChild.textContent = spec.label || spec.name;
        if (spec.badge) P.tagEl.lastChild.textContent = spec.badge;
        P.tagEl.title = spec.title || spec.name;
      }
      P.measure = true;                          // 표식·글자가 바뀌었을 수 있다 — 다음 프레임에 이름표 크기를 다시 잰다
      // 자리가 없다(방 목록에 없는 방 소속 등) — 옛 좌표에 굳히지 않는다(QA 비차단 8: 남의 방에 서거나 원점 유령).
      // 라운지 앞 통로에 세우고 수를 남긴다 — 「어디에도 못 놓음」을 조용히 넘기지 않는다
      let t = targetOf(spec);
      if (t && t.hide){
        // 꽉 찬 방의 팀원 — 설 곳이 없어 안 그린다(planCrew). 자리가 나면 「처음 보는 팀원」처럼 팀장 옆에서 나온다
        P.rig.root.visible = false; cl.add("hide"); P.placed = false; P.walking = false; P.path = null; P.tkey = "";
        continue;
      }
      if (!t){ t = fallbackOf(spec); stats.unplaced++; }
      if (!t) continue;
      // 구역 이동 — 도착하면 office.html 에 알린다(방문 취소 연속을 가르는 「구간 안의 이동」 수가 이걸 센다)
      if (P.placed && P.zone && P.zone !== t.room) P.zoneMove = true;
      P.zone = t.room;
      const tk = [t.x.toFixed(2), t.z.toFixed(2), t.pose].join(",");
      if (spec.hidden){
        // 접힌 회의 참가자 — **안 보이는 채로 걷지 않는다.** 걸으면 이동 칩이 안 보이는 사람까지 센다(QA 비차단 4).
        // 자리에 바로 놓고, 그 이동은 세지 않는다(보인 적 없는 이동이다)
        if (P.visit) endVisit(P, "hidden");
        P.placed = true; P.tkey = tk; P.zoneMove = false; P.onArrive = null;
        P.final = t; arrive(P);
        continue;
      }
      if (P.visit){
        // 방문은 그 사람을 소유한다 — 자리만 적어 두고(복귀 목적지), 걸음은 방문이 끝날 때 낸다
        P.homeT = t; P.tkey = tk;
        continue;
      }
      if (!P.placed){
        P.placed = true; P.tkey = tk;
        if (firstSync || reduced){ P.final = t; arrive(P); }
        else if (spec.crew){
          // 새 팀원 — **팀장 몸 옆에서** 나온다(출입구가 아니다: 팀장이 낳은 일이다). 팀장이 안 보이면(접힌 회의) 팀장 책상에서
          const L = people.get(spec.crew.lead);
          const from = L && L.placed && L.rig.root.visible ? L.pos : t;
          const dx = t.x - from.x, dz = t.z - from.z, dl = Math.hypot(dx, dz) || 1, k = Math.min(0.25, dl);
          P.pos.set(from.x + dx / dl * k, 0, from.z + dz / dl * k);
          logCrew("in", P);
          walkTo(P, t);
        }
        else {                                   // 새로 출근 — 출입구에서 걸어 들어온다
          P.pos.set(exitPt.x, 0, exitPt.z); walkTo(P, t);
        }
        continue;
      }
      if (tk !== P.tkey){
        P.tkey = tk;
        const far = Math.hypot(P.pos.x - t.x, P.pos.z - t.z) > 0.08;
        if (far) walkTo(P, t);                   // 걷는 중이면 지금 자리에서 새 길을 낸다(옛 목표에 서지 않는다)
        else { P.final = t; arrive(P); }         // 같은 자리에서 자세만 바뀜(앉음↔섬)
      } else if (!P.walking) applyAct(P);
    }
    for (const P of [...people.values()]) if (!alive.has(P.name) && !P.leaving){
      if (P.visit) endVisit(P, "left");
      // 끝난 팀원 — **팀장에게 걸어가** 그 옆에서 사라진다(결과를 넘긴다). 팀장이 없거나 안 보이면 그 자리에서 지운다
      const L = P.spec.crew && people.get(P.spec.crew.lead);
      if (L && !L.leaving && L.rig.root.visible && P.placed && P.rig.root.visible && !reduced){
        P.leaving = true; P.el.classList.add("gone");
        // 팀장이 **가는 곳**을 노린다(같은 방 안일 때). 지금 자리를 노리면 팀장이 같은 틱에 일어서 옆으로 비킬 때
        // 팀원은 빈 의자 앞에서 사라진다(첫 판 실측 0.73). 방 밖으로 가는 팀장(회의)은 쫓지 않고 지금 자리
        const aim = L.final && L.final.room === P.zone ? L.final : L.pos;
        const ax = aim.x, az = aim.z;
        const dx = P.pos.x - ax, dz = P.pos.z - az, dl = Math.hypot(dx, dz) || 1;
        let x = ax + dx / dl * 0.4, z = az + dz / dl * 0.4;
        if (nav && !nav.freeXZ(x, z)){ x = ax; z = az; }
        // 검수 기록엔 **팀장이 그때 가던 곳**을 남긴다(노린 곳이 아니라) — 노린 곳을 기준으로 하면 「옛 자리를 노림」이 예외로 덮인다
        const lf = L.final || L.pos, lfx = lf.x, lfz = lf.z, away = !!(L.final && L.final.room !== P.zone);
        walkTo(P, { x, z, ry: Math.atan2(ax - x, az - z), pose: "stand" }, () => { logCrew("out", P, lfx, lfz, away); removePerson(P); });
        continue;
      }
      if (P.spec.crew) logCrew("drop", P);
      removePerson(P);
    }
    firstSync = false;
    dirty = true;
  }

  // ── 방문 (design §4) — 발신자만 움직인다. 이 모듈은 걸음만, 언제·몇 번은 office.html 이 정한다 ──
  /** @returns { end(why) } 또는 null(갈 수 없음). cb = { onArrive(), onEnd(why) } */
  function visit(from, to, cb = {}){
    const P = people.get(from), H = people.get(to);
    if (!P || !H || P.walking || P.visit || P.leaving || H.leaving || !H.final) return null;
    // 안 보이는 사람(접힌 회의)은 찾아가지 않는다 — 빈 자리에 「→ 이름」 말풍선이 뜬다(QA 비차단 4)
    if (!P.rig.root.visible || !H.rig.root.visible) return null;
    if (P.zone === H.zone) return null;          // 같은 방이면 걸을 거리가 없다
    const ht = H.final;
    // 상대 옆 빈 곳 — 상대가 보는 방향 기준 좌·우 → 어깨 너머(뒤 비스듬히) → 바로 뒤 → 앞.
    // 책상이 줄당 4개면 옆은 이웃 의자라 막힌다 — 그땐 의자 뒤 통로에서 어깨 너머로 본다
    const cands = [rot(0.85, 0.35, ht.ry), rot(-0.85, 0.35, ht.ry), rot(0.5, -0.6, ht.ry), rot(-0.5, -0.6, ht.ry),
                   rot(0, -0.75, ht.ry), rot(0, 0.95, ht.ry)];
    // 빈칸이어도 **누가 서 있으면** 안 된다 — 팀원이 상대 책상 둘레에 서 있으면 방문자가 그 몸 안에 섰다(QA 비3, 0.12 거리 3.3초)
    const someoneAt = (x, z) => [...people.values()].some(Q => Q !== P && Q !== H && !Q.leaving && Q.rig.root.visible &&
      (Math.hypot(Q.pos.x - x, Q.pos.z - z) < 0.4 || (Q.final && Math.hypot(Q.final.x - x, Q.final.z - z) < 0.4)));
    let spot = null;
    for (const o of cands){ const x = ht.x + o.x, z = ht.z + o.z; if (nav && nav.freeXZ(x, z) && !someoneAt(x, z)){ spot = { x, z }; break; } }
    if (!spot) return null;
    const ry = Math.atan2(ht.x - spot.x, ht.z - spot.z);
    P.homeT = P.final;
    const v = { host: to, hostZone: H.zone, arrived: false, cb, done: false };
    P.visit = v;
    walkTo(P, { x: spot.x, z: spot.z, ry, pose: "stand", room: H.zone }, () => { v.arrived = true; applyAct(P); cb.onArrive && cb.onArrive(); });
    return { end: why => endVisit(P, why || "done") };
  }
  function endVisit(P, why){
    const v = P.visit; if (!v || v.done) return;
    v.done = true; P.visit = null;
    const home = P.homeT || P.final;
    if (home && !P.leaving){ P.tkey = [home.x.toFixed(2), home.z.toFixed(2), home.pose].join(","); walkTo(P, home); }
    v.cb.onEnd && v.cb.onEnd(why);
  }
  // 상대가 방을 뜨면 방문은 끝난다 — 쫓아가지 않는다(2D 판 규칙 그대로)
  function checkVisits(){
    for (const P of people.values()){
      const v = P.visit; if (!v) continue;
      const H = people.get(v.host);
      if (!H || H.leaving || H.zone !== v.hostZone) endVisit(P, "hostLeft");
    }
  }

  // ── 카메라 ───────────────────────────────────────────────────────
  const view = { zoom: 1, panX: 0, panY: 0 };
  let base = null;      // fit 이 낸 기본 틀
  function fit(){
    if (!lay) return;
    const w = host.clientWidth || 800, h = host.clientHeight || 600;
    // 픽셀 비율 상한 — 큰 캔버스(160만 CSS px 넘게, 1920×1080 등)에선 1.5. 하루 종일 켜 두는 화면이라 프레임 p95 16ms 를 지킨다
    // (1920×1080 DPR 2 에서 16.1–17.1ms — 모델 실측. 1320×900 DPR 2 는 11.5ms 라 2 그대로)
    // 문턱 150만 이상 — 1600×1000(정확히 160만)이 `> 160만` 에 안 걸려 DPR 2 로 남아 18–19ms 였다(QA 3차 N10). 1320×900(119만)은 2 그대로
    const pr = Math.min(devicePixelRatio || 1, w * h >= 1.5e6 ? 1.5 : 2);
    if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    // 세로로 긴 칸(좁은 창)에선 더 위에서 본다 — 40° 로는 깊이가 눌려 세로 공간 절반을 버렸다(390px 실측)
    const elDeg = w / h < 0.8 ? 58 : G.EL;
    const az = G.AZ * DEG, el = elDeg * DEG, cx = lay.W / 2, cz = lay.D / 2;
    // 창밖은 카메라 고도에 맞춰 늘린다 — 58°(세로로 긴 칸)에서도 같은 화면 띠에 한강이 서게(모델 setElevation)
    if (river && river.setElevation && river.el !== elDeg){ river.setElevation(elDeg); river.el = elDeg; }
    const dist = 60;
    cam.position.set(cx + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, cz + Math.cos(az) * Math.cos(el) * dist);
    cam.up.set(0, 1, 0);
    cam.lookAt(cx, 0, cz);
    cam.updateMatrixWorld(true);
    // 사무실 상자의 여덟 꼭짓점을 카메라 공간에 놓고 그 범위로 틀을 잡는다
    const inv = cam.matrixWorldInverse;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    // 사무실 상자 — 뒤쪽(z=0)은 통창 높이까지 넣는다(창 윗선이 잘리면 「창밖」이 안 읽힌다).
    // 디오라마 껍데기: 왼쪽 벽은 그 높이까지(벽 바깥 x = shell.x0), 앞·오른쪽은 바닥 판 단면 아랫변(−SLAB_T)까지
    const xL = Math.min(0, shell.x0), yLow = shell.slab ? -G.SLAB_T : 0;
    const pts = [];
    for (const x of [xL, lay.W]) for (const z of [0, lay.D]){
      pts.push([x, yLow, z]);
      pts.push([x, z === 0 ? G.WIN_H : G.BACK_H, z]);
      if (x === xL && shell.sideH) pts.push([x, shell.sideH, z]);
    }
    for (const [x, y, z] of pts){
      const v = new THREE.Vector3(x, y, z).applyMatrix4(inv);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    // 위쪽은 창밖 풍경 띠(VIEW_PAD) — 통창 위로 하늘·스카이라인이 조금 더 보이게. 아래·옆은 단면 여백만
    // 아래 여백 0.7 — 바탕면 그림자의 진한 띠(판 끝에서 1m)가 캔버스 아랫변에 닿지 않게(0.4 에선 노을 쌓기 배치에서 판 그림자가 아랫변에 잘렸다:
    // 980 0.109 · 390 0.281). 그림자 페이드 4m 전체를 넣으려면 2.5 가 필요해 사람이 작아진다 — 진한 띠만 지킨다
    const padX = 0.4, padTop = 0.6 + (river ? G.VIEW_PAD : 0), padBot = 0.7;
    minX -= padX; maxX += padX; maxY += padTop; minY -= padBot;
    let bw = maxX - minX, bh = maxY - minY;
    // 겹쳐 뜨는 화면(유리 패널 등)이 덮는 여백(px) — 사무실은 **남은 영역**에 맞추고, 틀은 캔버스 전체로 넓힌다.
    // 정본은 CSS 한 곳(design 요청 a): `#floor3d` 의 `--safe-t/-r/-b/-l`(단위 없는 px 수, 브레이크포인트마다 design 이 쓴다).
    // CSS 에 없으면 setInsets/opts.insets 값
    const ins = cssInsets() || insets, aw = Math.max(80, w - ins.left - ins.right), ah = Math.max(80, h - ins.top - ins.bottom);
    const aspect = aw / ah;
    if (bw / bh > aspect){ const nh = bw / aspect; minY -= (nh - bh) / 2; maxY += (nh - bh) / 2; bh = nh; }
    else { const nw = bh * aspect; minX -= (nw - bw) / 2; maxX += (nw - bw) / 2; bw = nw; }
    const upp = bw / aw;                                    // 화면 1px 당 카메라 단위
    base = { minX: minX - ins.left * upp, maxX: maxX + ins.right * upp, minY: minY - ins.bottom * upp, maxY: maxY + ins.top * upp };
    applyView();
  }
  let insets = Object.assign({ top: 0, right: 0, bottom: 0, left: 0 }, opts.insets || {});
  function cssInsets(){
    try {
      const cs = getComputedStyle(host), num = k => { const v = parseFloat(cs.getPropertyValue(k)); return Number.isFinite(v) ? v : null; };
      const t = num("--safe-t"), r = num("--safe-r"), b = num("--safe-b"), l = num("--safe-l");
      if (t == null && r == null && b == null && l == null) return null;
      return { top: t || 0, right: r || 0, bottom: b || 0, left: l || 0 };
    } catch (e){ return null; }
  }
  function setInsets(next){
    const n = Object.assign({ top: 0, right: 0, bottom: 0, left: 0 }, next || {});
    if (["top", "right", "bottom", "left"].every(k => n[k] === insets[k])) return;
    insets = n; fit();
  }
  // 시간대 — 시계를 따른다(1분마다 본다). 고정(opts.tod·setTimeOfDay)이면 그대로
  function setTimeOfDay(next){
    todFixed = next || null;
    const t = todFixed || (M.todNow ? M.todNow() : "day");
    if (t === tod) return;
    tod = t; host.dataset.scene = tod; applyTheme(); if (river && river.setTimeOfDay) river.setTimeOfDay(tod);
    if (groundObj && groundObj.setTimeOfDay) groundObj.setTimeOfDay(tod);
    placeSun(); dirty = true;
  }
  const todTimer = setInterval(() => { if (!todFixed) setTimeOfDay(null); }, 60000);
  function applyView(){
    if (!base) return;
    const cxv = (base.minX + base.maxX) / 2 + view.panX, cyv = (base.minY + base.maxY) / 2 + view.panY;
    const hw = (base.maxX - base.minX) / 2 / view.zoom, hh = (base.maxY - base.minY) / 2 / view.zoom;
    cam.left = cxv - hw; cam.right = cxv + hw; cam.top = cyv + hh; cam.bottom = cyv - hh;
    cam.updateProjectionMatrix();
    // 간이 모드 — 방 하나가 화면에서 150px 보다 좁으면 문패는 머리띠만 남긴다(활동 문구·실행기 줄은 관제판에 그대로 있다).
    // 좁은 창에서 문패 아래 줄들이 이웃 방 이름표와 엉켰다(390px 실측)
    const ppu = (host.clientWidth || 800) / (2 * hw);
    labels.classList.toggle("small", ppu * G.ROOM_W < 150);
    for (const R of rooms.values()) R.pmeasure = true;      // 간이 모드가 문패 크기를 바꾼다 — 다시 잰다
    dirty = true;
  }
  // 확대·이동 — 휠로 확대, 끌어서 이동, 두 번 눌러 처음 틀로. 누름(4px 미만 이동)은 사람 고르기다
  let drag = null;
  // 휠은 바닥 칸 전체에서 받는다 — 캔버스에만 걸면 이름표 위에서 굴린 휠이 이름표에 먹혀 확대가 안 됐다(QA 비차단 10)
  // WebGL 을 잃으면(드라이버 리셋·절전 복귀) 바닥이 까맣게 남는다 — 이유를 화면이 말하게 알린다(QA 비차단 9)
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); stats.glLost++; opts.onGl && opts.onGl(false); });
  canvas.addEventListener("webglcontextrestored", () => { dirty = true; opts.onGl && opts.onGl(true); });
  host.addEventListener("wheel", e => {
    e.preventDefault();
    const z0 = view.zoom;
    view.zoom = Math.min(4, Math.max(1, view.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (view.zoom === 1){ view.panX = 0; view.panY = 0; }
    else {                                   // 포인터 아래 점을 고정한 채 확대
      const r = canvas.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5, ny = 0.5 - (e.clientY - r.top) / r.height;
      const bw = base.maxX - base.minX, bh = base.maxY - base.minY;
      view.panX += nx * bw * (1 / z0 - 1 / view.zoom);
      view.panY += ny * bh * (1 / z0 - 1 / view.zoom);
    }
    applyView();
  }, { passive: false });
  // 두 손가락 — 벌리면 확대(휴대폰엔 휠이 없다)
  const touches = new Map();
  let pinch = null;
  canvas.addEventListener("pointerdown", e => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2){
      const [a, b] = [...touches.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: view.zoom }; drag = null; return;
    }
    drag = { x: e.clientX, y: e.clientY, px: view.panX, py: view.panY, moved: false }; canvas.setPointerCapture(e.pointerId);
  });
  const endTouch = e => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
  canvas.addEventListener("pointercancel", e => { endTouch(e); drag = null; });
  canvas.addEventListener("pointermove", e => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2){
      const [a, b] = [...touches.values()];
      view.zoom = Math.min(4, Math.max(1, pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
      if (view.zoom === 1){ view.panX = 0; view.panY = 0; }
      applyView(); return;
    }
    if (!drag){ hover(e); return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved && view.zoom > 1){
      const r = canvas.getBoundingClientRect();
      view.panX = drag.px - dx / r.width * (base.maxX - base.minX) / view.zoom;
      view.panY = drag.py + dy / r.height * (base.maxY - base.minY) / view.zoom;
      applyView();
    }
  });
  canvas.addEventListener("pointerup", e => {
    const wasPinch = !!pinch; endTouch(e);
    const d = drag; drag = null;
    if (wasPinch) return;
    if (d && !d.moved){ const n = pickAt(e.clientX, e.clientY); if (n && opts.onPick) opts.onPick(n); }
  });
  canvas.addEventListener("dblclick", () => { view.zoom = 1; view.panX = 0; view.panY = 0; applyView(); });
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pickAt(cx, cy){
    const r = canvas.getBoundingClientRect();
    ndc.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, cam);
    const objs = [];
    for (const P of people.values()) if (P.rig.root.visible) objs.push(...(P.rig.pickables && P.rig.pickables.length ? P.rig.pickables : [P.rig.root]));
    const hit = ray.intersectObjects(objs, true)[0];
    if (!hit) return null;
    for (let o = hit.object; o; o = o.parent) if (o.userData.person) return o.userData.person;
    return null;
  }
  let hoverT = 0;
  function hover(e){
    const t = now(); if (t - hoverT < 80) return; hoverT = t;
    canvas.style.cursor = pickAt(e.clientX, e.clientY) ? "pointer" : (view.zoom > 1 ? "grab" : "default");
  }

  // 크기가 바뀌면 틀만 다시 잡는다. 열 수까지 바뀌면 바닥을 새로 짓고 모두를 **새 자리에 바로 놓는다** —
  // 옛 좌표에서 걸어가게 하면 새 평면도의 벽 속에서 출발한다
  const ro = new ResizeObserver(() => {
    if (lastPlan && lay && layKey.split("#")[0] !== String(colsFor(lastPlan))) relayout();
    else fit();
  });
  ro.observe(host);
  function relayout(){
    setLayout(lastPlan, true);
    if (lastSpecs) sync(lastSpecs);
  }

  // ── 매 프레임 ────────────────────────────────────────────────────
  const v3 = new THREE.Vector3();
  function step(dt){
    let moving = false;
    for (const P of people.values()){
      if (P.walking && P.path){
        moving = true;
        let left = G.SPEED * dt;
        while (left > 0 && P.pi < P.path.length){
          const [tx, tz] = P.path[P.pi];
          const dx = tx - P.pos.x, dz = tz - P.pos.z, d = Math.hypot(dx, dz);
          if (d <= left){ P.pos.x = tx; P.pos.z = tz; left -= d; P.pi++; }
          else { P.pos.x += dx / d * left; P.pos.z += dz / d * left; left = 0;
                 P.ry = turnTo(P.ry, Math.atan2(dx, dz), G.TURN * dt); }
        }
        P.rig.root.rotation.y = P.ry;
        // 벽 위반 검사 — 걷는 사람의 발이 실제 벽 상자 안이면 센다(검사가 읽는 수)
        for (const w of wallRects) if (P.pos.x > w.x0 && P.pos.x < w.x1 && P.pos.z > w.z0 && P.pos.z < w.z1){
          stats.wallHits++; if (stats.wallSamples.length < 20) stats.wallSamples.push({ name: P.name, x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), wall: w.side });
          break;
        }
        if (P.pi >= P.path.length) arrive(P);
      }
      if (!reduced) P.rig.update(dt);
    }
    return moving;
  }
  function turnTo(a, b, maxD){
    let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    return Math.abs(d) <= maxD ? b : a + Math.sign(d) * maxD;
  }
  // 이름표 — 머리 위. **겹치면 뒤쪽(화면 위쪽) 사람 것을 위로 올린다.** 소파·회의 테이블처럼 나란히 앉으면
  // 이름표가 서로를 덮어 「누가 누군지」가 사라진다(첫 실측: 라운지 loganalyst 가 QA2 를 덮음).
  // 읽기(크기 재기)를 먼저 다 하고 쓰기(transform)를 나중에 한다 — 섞으면 매 사람마다 레이아웃을 다시 계산한다
  const placedL = [];
  function placeLabels(){
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const list = [];
    const small = labels.classList.contains("small");      // 간이 모드 — 팀원 이름표는 골라도 안 뜬다(CSS 와 같은 조건)
    for (const P of people.values()){
      if (!P.rig.root.visible) continue;
      // 팀원 이름표는 그 팀을 골랐을 때만 뜬다(office.html CSS) — 안 뜬 이름표가 자리를 차지하면 남의 이름표를 밀어낸다.
      // ⚠ 크기 재기의 `|| 40` 폴백이 숨은 이름표를 40×16 상자로 만들기 때문에 재기 전에 뺀다
      if (P.spec.crew && (!isSel(P) || small)) continue;
      if (P.measure){ P.lw = P.inEl.offsetWidth || 40; P.lh = P.inEl.offsetHeight || 16; P.measure = false; }
      const hy = (P.headY[P.pose] != null ? P.headY[P.pose] : 1.2) + 0.08;
      v3.set(P.pos.x, hy, P.pos.z).project(cam);
      list.push({ P, x: (v3.x + 1) / 2 * w, y: (1 - v3.y) / 2 * h });
    }
    list.sort((a, b) => b.y - a.y || a.x - b.x);      // 앞(화면 아래) 사람이 자리를 먼저 갖는다
    placedL.length = 0;
    // 문패가 먼저 자리를 갖는다 — 이름표가 늘 문패 위에 그려지니(층 분리), 붐비는 방에선 이름표가 **방 이름**을 덮었다(QA 2차 N2).
    // 문패 상자를 「이미 놓인 것」으로 넣으면 겹치는 이름표가 그 위로 비켜 선다
    for (const R of rooms.values()){
      // 표지판 자리 = 코너(타일+칸막이) 왼뒤 모서리, 쉼터면 쉼터 — 칸(격자) 모서리에 두면 작은 코너에서 빈 바닥 위에 떴다(코너 v3)
      // 폭(--w)은 **격자 칸 폭** — 코너·쉼터 크기를 따르면 작은 쉼터에서 「Analy…」「Last activi…」로 잘렸다(design §10-4 A)
      const A = R.anchorRight || R.anchor || R.r;
      v3.set(A.x0 + 0.05, G.BACK_H, A.z0).project(cam);
      const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h;
      v3.set(A.x0 + R.r.w, G.BACK_H, A.z0).project(cam);
      const x2 = (v3.x + 1) / 2 * w;
      // 오른쪽 맞춤(회의실) — 가장 넓은 줄의 오른끝이 방 오른끝(뒤)에 오게 왼끝을 당긴다. 폭은 지난번에 잰 값(한 프레임 늦게 맞는다)
      let px = x;
      if (R.anchorRight){ v3.set(A.x1, G.BACK_H, A.z0).project(cam); px = (v3.x + 1) / 2 * w - (R.pwFull || R.pw || 0) - 4; }
      const k = px.toFixed(1) + "," + y.toFixed(1) + "," + (x2 - x).toFixed(0);
      if (R.lk !== k){ R.lk = k; R.plate.style.transform = `translate(${px.toFixed(1)}px,${y.toFixed(1)}px)`;
        R.plate.style.setProperty("--w", Math.max(80, x2 - x - 4).toFixed(0) + "px"); R.pmeasure = true; }
      if (R.pmeasure !== false){
        // 이름표가 피하는 것은 **머리띠(방 이름) 한 줄**이다 — 표지판 전체(머리띠 + 활동 줄 + 시각·실행기)를 피하면 그 동네 맨 왼쪽 자리
        // 사람의 이름표·표식이 세 줄을 넘어 80~128px 위로, 라운지·회의실·창밖까지 밀려 올라갔다(riverview QA 막는 것 B1 — 표지판이
        // 왼 뒤 모서리라 맨 왼쪽 머리를 덮는다). 방 이름은 그대로 지키고(옛 QA N2), 아래 활동 줄은 이름표가 덮을 수 있다(같은 말이 관제판에 있다)
        const inn = R.plate.firstElementChild, hd = inn && inn.querySelector(".hd");
        R.ph = inn ? inn.offsetHeight : 0;                       // 표지판 전체 높이 — 머리띠의 세로 자리를 내는 데만 쓴다
        R.pw = hd ? hd.offsetWidth : 0;
        R.hh = hd ? hd.offsetHeight : 0;
        R.pwFull = inn ? Math.max(0, ...[...inn.children].map(c => c.offsetWidth)) : 0;
        R.pmeasure = false;
      }
      // 표지판 `.in` 은 아랫변이 기준점(y−2)에 붙고 위로 자란다 — 머리띠는 맨 위 줄이라 아랫변 = y − 2 − 전체 높이 + 머리띠 높이
      if (R.pw) placedL.push({ x: px + R.pw / 2, y: y - 2 - R.ph + R.hh, w: R.pw, h: R.hh, plate: true });
    }
    // (옆으로 반 칸 비키기를 11-06 에 시험했다 — 1100·장면 9 회의실 최악 쌓임 76px 그대로라 되돌렸다. 붐빔은 위로 쌓는 규칙의 몫)
    for (const L of list){
      let x = L.x, y = L.y, nudged = 0;
      // 단 수 상한 14 — 8 이었을 땐 7명 방에 팀 셋을 고르면(팀원 이름표 6개가 더 뜬다) 자리를 다 못 찾고 겹친 채 놓였다(F19, 1320 장면 10)
      for (let k = 0; k < 14; k++){
        const hit = placedL.find(o => Math.abs(o.x - x) < (o.w + L.P.lw) / 2 + 2 && y > o.y - o.h - 1 && y - L.P.lh < o.y + 1);
        if (!hit) break;
        // **조금만 겹치면 그만큼 옆으로** — 이웃 이름표와 7px 겹쳤다고 한 단 올리면 그다음 것과 또 부딪혀 표지판 머리띠 위까지(83px) 올라갔다
        // (980 큰 바닥 장면 0 dev2 — `!` 달린 devops 상자 옆). 비킴은 몸 기준 합 14px 까지만 — 누구 이름표인지 안 헷갈리게
        const need = (hit.w + L.P.lw) / 2 + 2 - Math.abs(hit.x - x);
        // (머리띠와 부딪힐 때만 26px 까지 비키기를 11-06 에 시험 — 390 장면 0 PM 이 71 → 122px 로 더 나빠져 되돌렸다)
        if (need > 0 && nudged + need <= 14){ x += x >= hit.x ? need : -need; nudged += need; continue; }
        y = hit.y - hit.h - 2;
      }
      placedL.push({ x, y, w: L.P.lw, h: L.P.lh });
      const P = L.P;
      if (Math.abs(x - P.lx) > 0.3 || Math.abs(y - P.ly) > 0.3){
        // 지시선(--lift, design 025e20b)은 **끈다(0)** — QA 3차 막는 것 B1: 선 끝이 주인 머리가 아니라 남의 이름표·표식 위에서 끝났다
        // (들린 177건 중 104건 끝점이 남의 이름표 상자 안, 가로 어긋남 최대 13px — 옆으로 비킨 이름표에서 곧장 아래로 그어서,
        // 그리고 머리가 남의 이름표 밑이라 들린 것이니 끝점도 그 밑에 깔린다). 비스듬한 선·이름표 위 층으로 다시 그리기 전까진 안 그린다
        P.el.style.setProperty("--lift", "0");
        P.lx = x; P.ly = y; P.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      }
    }
  }
  let raf = 0, last = 0, lastWalkN = 0;
  function loop(ts){
    raf = requestAnimationFrame(loop);
    const minDt = 1000 / G.FPS;
    if (ts - last < minDt - 2) return;
    const dt = Math.min(0.1, (ts - last) / 1000 || 0);
    const t0 = now();
    last = ts;
    checkVisits();
    const moving = step(dt);
    if (river && river.update && !reduced) river.update(dt);    // 강 물결·창밖 움직임 — 줄인 움직임이면 멈춘다
    // 이동 칩은 렌더(5초)가 아니라 **걷는 수가 바뀌는 순간** 맞춘다 — 렌더가 세면 걸음이 시작되기 전 값이라 늘 한 박자 늦다(첫 실측: 걷는데 0)
    // 팀원 걸음은 안 센다 — 머리 칩 「이동」은 사람(세션) 수다. 팀원은 사람 집계 어디에도 안 들어간다(crew-v1)
    let wn = 0; for (const P of people.values()) if (P.walking && !P.spec.crew) wn++;
    if (wn !== lastWalkN){ lastWalkN = wn; opts.onWalking && opts.onWalking(wn); }
    if (reduced && !moving && !dirty) return;
    renderer.render(scene, cam);
    placeLabels();
    dirty = false;
    stats.frames++;
    stats.frameMs.push(now() - t0); if (stats.frameMs.length > 300) stats.frameMs.shift();
  }
  raf = requestAnimationFrame(loop);

  // ── 얼굴 사진(관제판 머리) — 같은 모델로 한 번 찍어 둔다 ─────────────────
  const portraits = new Map();
  let pr = null;
  function portrait(look){
    const k = lookKey(look) + ":" + theme;
    if (portraits.has(k)) return portraits.get(k);
    try {
      if (!pr){
        const c = document.createElement("canvas");
        pr = { r: new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true }), sc: new THREE.Scene(),
               cam: new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 20) };
        pr.r.setPixelRatio(2); pr.r.setSize(48, 48, false); pr.r.outputColorSpace = THREE.SRGBColorSpace;
        pr.sc.add(new THREE.HemisphereLight(0xffffff, 0x888888, 2.2));
        const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(2, 4, 5); pr.sc.add(dl);
      }
      const rig = M.person(look); rig.setPose("stand"); rig.setAct("none");
      pr.sc.add(rig.root); rig.root.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(rig.root);
      const top = b.max.y, hh = (top - b.min.y) * 0.62;          // 머리와 가슴(소품 자리)까지
      const cy = top - hh / 2;
      Object.assign(pr.cam, { left: -hh / 2, right: hh / 2, top: hh / 2, bottom: -hh / 2 });
      pr.cam.position.set(Math.sin(20 * DEG) * 6, cy + 1.2, Math.cos(20 * DEG) * 6); pr.cam.lookAt(0, cy, 0);
      pr.cam.updateProjectionMatrix();
      pr.r.render(pr.sc, pr.cam);
      const url = pr.r.domElement.toDataURL("image/png");
      pr.sc.remove(rig.root); rig.dispose();
      portraits.set(k, url);
      return url;
    } catch (e){ portraits.set(k, ""); return ""; }
  }

  // 테마 — 바뀌면 모델을 새로 짓는다(재질 색이 테마마다 다르다). 드물다
  function setTheme(next){
    // riverview: 3D 는 화면 테마를 안 따른다(design ui-v1 §1) — 받기만 하고 다시 짓지 않는다. 화면 다크/라이트는 HTML 층(CSS)이 바꾼다
    if (next !== "__rebuild") return;
    M = buildModels(THREE, { theme, reduceMotion: reduced }); deskFD = 0;
    tod = todFixed || (M.todNow ? M.todNow() : "day");
    applyTheme();
    // ⚠ 다시 놓을 때는 **마지막으로 받은 목록**(lastSpecs)을 쓴다. 사람마다 들고 있던 spec 을 쓰면 나가던 사람(퇴근)이
    //   옛 spec 으로 되살아나 원점에 유령으로 섰다(QA 비차단 3). 방문은 「relayout」 으로 끝낸다
    resetPlacement();
    for (const P of [...people.values()]) removePerson(P);
    if (lastPlan) setLayout(lastPlan, true);
    firstSync = true;
    if (lastSpecs) sync(lastSpecs);
    dirty = true;
  }

  // 팀장을 고르면 그 팀원도 같이 표시된다 — 한 팀이 한 덩어리로 읽힌다
  const isSel = P => P.name === selected || !!(P.spec && P.spec.crew && P.spec.crew.lead === selected);
  function setSelected(name){
    selected = name;
    for (const P of people.values()){
      const on = isSel(P);
      // 팀원 이름표는 고를 때 생기고 풀 때 사라진다 — 크기를 다시 재야 자리를 바르게 잡는다
      if (P.el.classList.contains("sel") !== on && P.spec.crew) P.measure = true;
      P.el.classList.toggle("sel", on);
    }
    dirty = true;
  }
  function setBubble(name, text){
    const P = people.get(name); if (!P) return;
    const was = P.bubEl.hidden ? null : P.bubEl.textContent;
    if (was === (text || null)) return;
    P.bubEl.hidden = !text; if (text) P.bubEl.textContent = text;
    P.measure = true; dirty = true;
  }

  // 검수용 — 화면이 쓰는 값 그대로(검사가 자기 사본으로 재면 둘이 같이 틀린다)
  const debug = {
    people: () => [...people.values()].map(P => ({ name: P.name, x: +P.pos.x.toFixed(2), z: +P.pos.z.toFixed(2), pose: P.pose, act: P.act,
      walking: P.walking, zone: P.zone, visiting: P.visit ? P.visit.host : null, hidden: !P.rig.root.visible, leaving: P.leaving,
      crew: P.spec.crew ? P.spec.crew.lead : null, scale: +P.rig.root.scale.x.toFixed(2),
      // 빈칸 여부는 **반올림 전 좌표로** 여기서 잰다 — x·z 는 소수 둘째 자리라 칸 경계(0.15 배수)에 선 사람은 반올림 값이 옆 칸을 물었다
      // (3.7462 → 3.75 = 25칸째, 실제는 24칸째. 막힌 칸에 섰다는 거짓 빨강 — 11-06 실측)
      free: nav ? nav.freeXZ(P.pos.x, P.pos.z) : null,
      tag: P.tagEl.firstChild ? P.tagEl.firstChild.textContent : P.tagEl.textContent, badge: P.tagEl.querySelector(".cn") ? P.tagEl.querySelector(".cn").textContent : null })),
    crewLog: () => crewLog.slice(),
    // 세계 좌표 → 화면(px, 문서 기준) — 검수가 「이 자리에 표지판을 두면 무엇과 겹치나」를 재게(표지판 자리 고르기, 11-06)
    project: (x, y, z) => { const r = canvas.getBoundingClientRect(); v3.set(x, y, z).project(cam);
      return { x: r.left + (v3.x + 1) / 2 * r.width, y: r.top + (1 - v3.y) / 2 * r.height }; },
    crewSpot: name => { const P = people.get(name); return { spot: P && P.crewSpot || null, plan: crewPlan.get(name) || null, final: P && P.final ? { x: P.final.x, z: P.final.z } : null }; },
    rooms: () => [...rooms.values()].map(R => ({ id: R.r.id, kind: R.r.kind, x0: R.r.x0, z0: R.r.z0, w: R.r.w, d: R.r.d, desks: R.desks.length, seats: R.seats.length, lit: !!R.r.lit })),
    stats: () => { const f = [...stats.frameMs].sort((a, b) => a - b);
      return { ...stats, wallSamples: stats.wallSamples.slice(), frameMs: undefined, frameP95: f.length ? +f[Math.floor(f.length * 0.95)].toFixed(2) : null,
               calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, gl: glName() }; },
    screenOf: name => { const P = people.get(name); if (!P) return null; const r = canvas.getBoundingClientRect();
      v3.set(P.pos.x, (P.headY[P.pose] || 1) * 0.6, P.pos.z).project(cam);
      return { x: r.left + (v3.x + 1) / 2 * r.width, y: r.top + (1 - v3.y) / 2 * r.height }; },
    pathOf: name => { const P = people.get(name); return P && P.path ? P.path.map(p => p.map(v => +v.toFixed(2))) : null; },
    navFree: (x, z) => nav ? nav.freeXZ(x, z) : null,
    geo: GEO,
  };
  function glName(){
    try { const gl = renderer.getContext(); const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e){ return "?"; }
  }

  return {
    setLayout, sync, visit, setSelected, setBubble, setTheme,
    setTimeOfDay, setInsets, timeOfDay: () => tod,
    portrait,
    walkingCount: () => [...people.values()].filter(P => P.walking && !P.spec.crew).length,
    isBusy: name => { const P = people.get(name); return !!(P && (P.walking || P.visit)); },
    debug,
    dispose(){ cancelAnimationFrame(raf); clearInterval(todTimer); ro.disconnect(); renderer.dispose(); host.innerHTML = ""; },
  };
}
