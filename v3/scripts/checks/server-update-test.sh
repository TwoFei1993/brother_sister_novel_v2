#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p logs
exec > >(tee -a logs/server-update-test.log) 2>&1
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
# 仅替换测试副本的部署目录。所有 Docker 操作由本地桩接管。
sed "s|/opt/novel|$dir|g" scripts/server-update.sh > "$dir/update.sh"
cd "$dir"
export PATH="$dir:$PATH" TRACE="$dir/trace"
printf '%s\n' 'ACCESS_PASSWORD=test-only' 'REGISTRY=primary/test' 'FALLBACK_REGISTRY=backup/test' > .env
cat > docker <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$TRACE"
case "$1" in
  pull)
    if [[ "$CASE" == offline || "$2" == primary/* && "$CASE" != direct ]]; then echo 'timeout awaiting response headers' >&2; exit 1; fi ;;
  inspect) echo cached ;;
  image)
    if [[ "$*" == *Created* ]]; then
      if [[ "$CASE" == stale && "${!#}" == new ]]; then echo 2025-01-01T00:00:00Z; else echo 2026-01-01T00:00:00Z; fi
    else echo new; fi ;;
  container)
    [[ "${!#}" != novel-app-previous ]] || exit 1
    if [[ "$CASE" == same ]]; then echo 'new true'; else echo 'old true'; fi ;;
  run) [[ "$CASE" != broken ]] ;;
  exec) [[ "$CASE" != unhealthy ]] ;;
esac
EOF
chmod +x docker
for cmd in flock timeout sleep; do
  printf '#!/usr/bin/env bash\n' > "$cmd"
  case "$cmd" in
    timeout) echo 'shift; exec "$@"' >> "$cmd" ;;
    flock) echo '[[ "$CASE" != locked ]]' >> "$cmd" ;;
    sleep) echo 'exit 0' >> "$cmd" ;;
  esac
  chmod +x "$cmd"
done
export CASE
for CASE in fallback offline same broken unhealthy stale locked direct; do
  echo "检查 $CASE"
  : > trace
  rc=0
  bash update.sh > result 2>&1 || rc=$?
  if [[ "$CASE" == locked ]]; then [[ ! -s trace ]]; continue; fi
  if [[ "$CASE" == direct ]]; then
    [[ $rc == 0 && $(grep -c '^pull ' trace) == 1 ]]
    grep -q '^run .* new$' trace
    continue
  fi
  grep -q '^pull backup/' trace
  grep -q 'timeout awaiting response headers' result
  case "$CASE" in
    fallback) [[ $rc == 0 ]]; grep -q '^run .* new$' trace; grep -q '^rm novel-app-previous' trace ;;
    offline|stale) [[ $rc != 0 ]]; if grep -Eq '^(stop|rm|run|rename) ' trace; then exit 1; fi ;;
    same) [[ $rc == 0 ]]; if grep -Eq '^(stop|rm|run|rename) ' trace; then exit 1; fi ;;
    broken|unhealthy) [[ $rc != 0 ]]; grep -q '^start novel-app$' trace; grep -q '^rename novel-app-previous novel-app' trace ;;
  esac
done
: > trace
CASE=same bash update.sh --recreate > result 2>&1
grep -q '^run .* new$' trace
if grep -q test-only trace; then exit 1; fi
echo '自动更新离线测试通过'
