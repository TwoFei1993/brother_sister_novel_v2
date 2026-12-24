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
    # leftover：模拟「上次更新成功但旧容器没删掉」——旧容器还在，新容器在跑；stopped：新容器没在跑
    if [[ ( "$CASE" == leftover || "$CASE" == stopped ) && "${!#}" == novel-app-previous ]]; then exit 0; fi
    [[ "${!#}" != novel-app-previous ]] || exit 1
    # 只问「在不在跑」的那次查询（与「镜像 运行态」两段式输出区分开）
    case "$*" in *'--format {{.State.Running}} '*) [[ "$CASE" != stopped ]] && echo true; exit 0 ;; esac
    if [[ "$CASE" == same ]]; then echo 'new true'; else echo 'old true'; fi ;;
  run) [[ "$CASE" != broken ]] ;;
  exec) [[ "$CASE" != unhealthy ]] ;;
  rm) [[ "$CASE" != rmfail ]] ;;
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
for CASE in fallback offline same broken unhealthy stale locked direct leftover stopped rmfail; do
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
    # 旧容器没删掉：下一次运行先清掉残留再照常更新，不再拒绝
    leftover)
      [[ $rc == 0 ]]; grep -q '^run .* new$' trace
      first_rm=$(grep -n '^rm novel-app-previous' trace | head -1 | cut -d: -f1)
      stop_line=$(grep -n '^stop ' trace | head -1 | cut -d: -f1)
      [[ -n "$first_rm" && -n "$stop_line" && "$first_rm" -lt "$stop_line" ]] ;;
    # 旧容器没删掉、新容器也不在跑：状态不明，仍然停下不动手
    stopped) [[ $rc != 0 ]]; if grep -Eq '^(stop|rm|run|rename) ' trace; then exit 1; fi ;;
    # 收尾时 docker rm 失败：更新仍算成功，并给出可手动处理的告警
    rmfail) [[ $rc == 0 ]]; grep -q '没删掉' result ;;
  esac
done
: > trace
printf '%s\n' 'AUTH_SECRET=signing-secret-xyz' 'TRASH_RETENTION_DAYS=30' >> .env
CASE=same bash update.sh --recreate > result 2>&1
grep -q '^run .* new$' trace
if grep -q test-only trace; then exit 1; fi
# .env 里的可选开关按名字透传给容器；值不出现在命令行里；不在名单里的（REGISTRY 等）不传
grep -q -- ' AUTH_SECRET ' trace
grep -q -- ' TRASH_RETENTION_DAYS ' trace
if grep -q 'signing-secret-xyz' trace; then exit 1; fi
if grep -q -- ' REGISTRY ' trace; then exit 1; fi
echo '自动更新离线测试通过'
