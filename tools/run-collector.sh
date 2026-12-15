#!/usr/bin/env bash
# 수집기를 띄운다 — PM 리포트 정본 경로를 넘기고, 저장소의 추적 파일은 건드리지 않는다.
#
# 왜 이 스크립트가 있나
#  1. `OPENFLOOR_PM_REPORT_FILE` 은 **기본값이 없다**(collector.py 의 `PM_REPORT_SRC`).
#     환경변수 없이 띄운 날은 화면에 「경로 미설정」(404 + `X-Openfloor-Unset`)으로 뜬다 —
#     사람이 손으로 `export` 하는 것에 기대면 그 날이 「PM 리포트가 한 번도 안 돎」으로 읽힌다.
#  2. 수집기는 새 이름을 볼 때마다 `config/team.json` 에 슬롯을 **쓴다**(`assign_slots`).
#     그 파일은 git 이 추적한다 → 저장소에서 그냥 띄우면 작업트리가 더러워지고, 공유 클론에서는
#     남의 커밋에 슬롯 변경이 섞인다.
#
# 어떻게 가르나
#  - **코드는 저장소 것을 그대로** 쓴다(런타임 폴더에 `collector/*.py`·`*.html` 심링크).
#    사본을 두면 고친 코드로 돌지 않는다.
#  - **설정·산출물은 런타임 폴더의 사본**이다. `ROOT` 는 `collector/` 의 부모라서
#    (`collector.py`: `ROOT = os.path.dirname(HERE)`) 런타임 폴더가 곧 `ROOT` 가 되고,
#    `config/team.json` 쓰기는 런타임 사본으로 간다.
#  - 캡처(`*.png`)는 링크하지 않는다 — 고객사 화면이 찍힌 파일이고 수집기는 `HERE` 를 그대로
#    서빙한다(`docs/project-status.md` ③). 안 두면 HTTP 로도 안 나간다.
#  - 끝날 때 저장소 `config/team.json` 의 md5 를 **다시 재서** 안 바뀌었는지 말한다.
#    바뀌었으면 이 스크립트의 가름이 깨진 것이므로 종료 코드 3 으로 알린다.
#
# 쓰기:
#   tools/run-collector.sh                      # 8788 에 띄운다
#   tools/run-collector.sh --port 8790
#   tools/run-collector.sh --refresh-config     # 런타임 설정 사본을 저장소 것으로 다시 깐다
#   tools/run-collector.sh --check              # 8798 에서 잠깐 띄워 가름이 서는지 잰다
#   OPENFLOOR_PM_REPORT_FILE=/다른/경로.json tools/run-collector.sh
set -euo pipefail

PORT=8788
CHECK=0
REFRESH=0
RUNTIME=${OPENFLOOR_RUNTIME_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/openfloor-run}
# 이 PC 의 PM 리포트 경로는 저장소 밖 설정에 둔다 — 홈 경로(실명)가 코드에 박히지 않게.
# config/run-collector.local.env (gitignore) 에 `DEFAULT_PM_REPORT=/절대/경로.json` 한 줄.
# 없으면 빈 값으로 넘긴다 → 화면은 「경로 미설정」으로 그린다(조용히 아무 데나 읽지 않는다).
DEFAULT_PM_REPORT=
_LOCAL_ENV="$(cd "$(dirname "$0")/.." && pwd)/config/run-collector.local.env"
# shellcheck disable=SC1090
[ -f "$_LOCAL_ENV" ] && . "$_LOCAL_ENV"

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT=$2; shift 2 ;;
    --runtime) RUNTIME=$2; shift 2 ;;
    --refresh-config) REFRESH=1; shift ;;
    --check) CHECK=1; PORT=8798; shift ;;
    -h|--help) sed -n '1,30p' "$0"; exit 0 ;;
    *) echo "모르는 인자: $1" >&2; exit 2 ;;
  esac
done

REPO=$(cd "$(dirname "$0")/.." && pwd)
PM_REPORT=${OPENFLOOR_PM_REPORT_FILE:-$DEFAULT_PM_REPORT}
TEAM_TRACKED=$REPO/config/team.json

# 🔴 저장소 파일의 지문을 **띄우기 전에** 잡는다. 뒤에 재서 비교할 값이 없으면
#    「안 바뀌었다」는 관측이 아니라 희망이다.
team_md5() { [ -f "$TEAM_TRACKED" ] && md5sum "$TEAM_TRACKED" | cut -d' ' -f1 || echo "absent"; }
TEAM_MD5_BEFORE=$(team_md5)

mkdir -p "$RUNTIME/collector/out" "$RUNTIME/config"

# 코드 — 저장소 것을 링크한다. 이름이 겹치면 갈아 끼운다(-f), 링크가 가리키는 곳만 바뀐다.
linked=0
for f in "$REPO"/collector/*.py "$REPO"/collector/*.html "$REPO"/collector/*.js; do
  [ -e "$f" ] || continue
  ln -sfn "$f" "$RUNTIME/collector/$(basename "$f")"
  linked=$((linked + 1))
done
# 3D 바닥(office3d*.js)이 import 하는 three 사본. 수집기는 HERE(=런타임 collector/) 아래를 서빙하므로
# 링크가 없으면 화면은 뜨고 바닥만 404 로 비는 판이 된다(SERVE_ALLOW 에 있어도 파일이 없다).
if [ -d "$REPO/collector/vendor" ]; then
  ln -sfn "$REPO/collector/vendor" "$RUNTIME/collector/vendor"
  linked=$((linked + 1))
fi
[ "$linked" -gt 0 ] || { echo "수집기 소스를 한 개도 못 찾았다: $REPO/collector" >&2; exit 2; }

# 설정 — 사본이다. 첫 실행이거나 --refresh-config 일 때만 저장소에서 가져온다.
# (사본을 매번 덮으면 수집기가 고정한 슬롯·pins 가 실행마다 날아간다)
copied=0
for f in "$REPO"/config/*.json; do
  [ -e "$f" ] || continue
  dst=$RUNTIME/config/$(basename "$f")
  if [ ! -e "$dst" ] || [ "$REFRESH" = 1 ]; then
    cp "$f" "$dst"
    copied=$((copied + 1))
  fi
done

echo "runtime  : $RUNTIME  (ROOT — config·out 은 여기)"
echo "code     : $REPO/collector  (심링크 $linked 개, 설정 사본 $copied 개 갱신)"
echo "port     : $PORT"
if [ -z "$PM_REPORT" ]; then
  # 🔴 화면은 미설정을 **안 그린다**(pm-report-line-v1 [결정-1 개정]) — 그래서 빠뜨린 날의 경보는 여기 한 곳뿐이다.
  #   PM 리포트를 안 쓰는 설치라면 이 줄은 무시해도 된다.
  echo "pm-report: 🔴 경로 미설정 — config/run-collector.local.env 가 없다. 화면에 PM 리포트 줄이 안 뜬다" >&2
elif [ -f "$PM_REPORT" ]; then
  echo "pm-report: $PM_REPORT  (있음 · $(wc -c < "$PM_REPORT") B)"
else
  # ⚠ 그래도 **경로는 넘긴다.** 화면은 「경로 미설정」과 「파일 없음」을 가르고,
  #   여기서 안 넘기면 PM 리포트가 안 돈 날과 수집기를 맨손으로 띄운 날이 같은 모양이 된다.
  echo "pm-report: $PM_REPORT  (🔴 파일이 없다 — 화면은 「아직 안 돎」으로 그린다)" >&2
fi

report_isolation() {
  local after; after=$(team_md5)
  if [ "$after" = "$TEAM_MD5_BEFORE" ]; then
    echo "저장소 config/team.json 그대로: $after"
  else
    echo "🔴 저장소 config/team.json 이 바뀌었다: $TEAM_MD5_BEFORE → $after (가름이 깨졌다)" >&2
    return 3
  fi
}

export OPENFLOOR_PM_REPORT_FILE=$PM_REPORT

if [ "$CHECK" = 0 ]; then
  trap 'report_isolation || exit 3' EXIT
  exec python3 "$RUNTIME/collector/collector.py" --serve "$PORT"
fi

# ── --check · 가름이 실제로 서는지 잰다 ────────────────────────────────────────
# 재는 것 세 가지: ① 화면이 뜬다 ② PM 리포트 경로가 붙었다(미설정이 아니다)
# ③ 수집기가 쓴 `team.json` 은 런타임 사본이고 저장소 것은 그대로다.
fails=0
RUNTIME_TEAM=$RUNTIME/config/team.json
before_runtime=$( [ -f "$RUNTIME_TEAM" ] && md5sum "$RUNTIME_TEAM" | cut -d' ' -f1 || echo absent )

python3 "$RUNTIME/collector/collector.py" --serve "$PORT" >"$RUNTIME/check.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 40); do
  curl -fsS -o /dev/null "http://localhost:$PORT/office.html" 2>/dev/null && break
  sleep 0.5
done

if curl -fsS -o /dev/null "http://localhost:$PORT/office.html"; then
  echo "① office.html 200"
else
  echo "🔴 ① office.html 을 못 받았다 — $RUNTIME/check.log 를 본다" >&2; fails=$((fails + 1))
fi

# ② 미설정이면 404 + X-Openfloor-Unset 이다. 경로를 넘겼으니 그 머리는 없어야 한다.
hdr=$(curl -sS -D - -o /dev/null "http://localhost:$PORT/out/pm-report.json" || true)
code=$(printf '%s' "$hdr" | awk 'NR==1{print $2}')
if printf '%s' "$hdr" | grep -qi '^X-Openfloor-Unset'; then
  echo "🔴 ② 화면이 「경로 미설정」으로 본다 — 환경변수가 안 붙었다 (HTTP $code)" >&2; fails=$((fails + 1))
elif [ -f "$PM_REPORT" ] && [ "$code" != "200" ]; then
  echo "🔴 ② 정본은 있는데 HTTP $code 다" >&2; fails=$((fails + 1))
else
  echo "② /out/pm-report.json HTTP $code · 미설정 머리 없음"
fi

sleep 6                      # 5초 루프가 한 번은 돌게 — 슬롯을 쓸 기회를 준다
kill "$pid" 2>/dev/null || true
wait "$pid" 2>/dev/null || true

after_runtime=$( [ -f "$RUNTIME_TEAM" ] && md5sum "$RUNTIME_TEAM" | cut -d' ' -f1 || echo absent )
if [ "$after_runtime" = "$before_runtime" ]; then
  # ⚠ **초록이 아니다.** 새 이름이 없으면 수집기는 아무것도 안 쓴다 — 이 실행은 「저장소로
  #   샜는지」를 못 가른다. 못 가른 것을 통과로 적지 않는다.
  echo "③ 판정 못 함 — 이번 실행에서 team.json 쓰기가 한 번도 없었다(새 이름 0). 가름은 안 깨졌지만 증명도 안 됐다"
else
  echo "③ 런타임 사본에 썼다: $before_runtime → $after_runtime"
fi
report_isolation || fails=$((fails + 1))

trap - EXIT
[ "$fails" = 0 ] || { echo "$fails 개 실패" >&2; exit 1; }
echo "--check 통과"
