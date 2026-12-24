#!/usr/bin/env bash
# Ubuntu 单容器部署，配置和安装见 v3/docs/部署指南.md
set -euo pipefail
umask 077
cd /opt/novel
exec 9>.update.lock
flock -n 9 || { echo "已有更新任务，跳过"; exit 0; }
source ./.env
: "${ACCESS_PASSWORD:?请在 /opt/novel/.env 设置非空密码}"
export ACCESS_PASSWORD
# .env 里其余需要在容器里生效的开关（都是可选）：按名单透传，只传名字不传值。
# AUTH_SECRET 尤其重要：不传的话每次换容器签名密钥都会变，所有人被登出。
# 新增需要的环境变量时登记到这里，并在部署指南里说明
optional_env=(AUTH_SECRET TRUST_PROXY TRASH_RETENTION_DAYS LOG_RETENTION_DAYS LOG_LEVEL RATE_LIMIT_DISABLED)
env_args=()
for name in "${optional_env[@]}"; do
  if [[ -n "${!name:-}" ]]; then export "$name"; env_args+=(-e "$name"); fi
done
official=ghcr.io/twofei1993
primary=${REGISTRY:-$official}
backup=$official
if [[ "$primary" == "$official" ]]; then backup=ghcr.nju.edu.cn/twofei1993; fi
backup=${FALLBACK_REGISTRY-$backup}
app=novel-app
previous=novel-app-previous
log() { echo "[$(date '+%F %T')] $*"; }

pull_image() {
  local registry=$1 ref
  ref="${registry%/}/brother_sister_novel_v2:latest"
  log "拉取 $ref"
  if timeout 300 docker pull "$ref"; then
    target=$(docker image inspect --format '{{.Id}}' "$ref") && [[ -n "$target" ]] && return 0
  fi
  log "$ref 拉取或检查失败（单源限时 300 秒）"
  return 1
}

if ! pull_image "$primary"; then
  if [[ -z "$backup" || "$backup" == "$primary" ]] || ! pull_image "$backup"; then
    log "无可用镜像，保留现有容器"
    exit 1
  fi
fi

if docker container inspect "$previous" >/dev/null 2>&1; then
  # 上次更新成功、但旧容器没删掉（docker rm 失败）：新版在跑时它只是残留，清掉后继续更新；
  # 新版不在跑说明状态不明，仍然停下来让人看
  if [[ "$(docker container inspect --format '{{.State.Running}}' "$app" 2>/dev/null)" == true ]]; then
    log "清理上次没删掉的旧容器 $previous"
    docker rm "$previous" >/dev/null
  else
    log "检测到上次保留的 $previous，请先人工检查容器状态"
    exit 1
  fi
fi
state=$(docker container inspect --format '{{.Image}} {{.State.Running}}' "$app")
read -r current running <<< "$state"
if [[ "$running" != true ]]; then log "原容器未运行，停止自动更新"; exit 1; fi
if [[ "$current" == "$target" && "${1:-}" != --recreate ]]; then
  log "正在运行的镜像已是目标版本"
  exit 0
fi
created() {
  local stamp
  stamp=$(docker image inspect --format '{{.Created}}' "$1") || return 1
  date -u -d "$stamp" +%s
}
old_time=$(created "$current")
new_time=$(created "$target")
if (( new_time < old_time )); then
  log "拉取的镜像早于运行版本，拒绝降级"
  exit 1
fi

# 保留原容器，直到新进程的本地健康接口可用。
docker stop "$app"
if ! docker rename "$app" "$previous"; then
  docker start "$app"
  exit 1
fi
rollback() {
  log "新版启动或探活失败，恢复旧容器"
  docker rm -f "$app" >/dev/null 2>&1 || true
  docker rename "$previous" "$app" && docker start "$app" || log "恢复失败，请立即检查 docker ps -a"
}
trap rollback EXIT
if docker run -d --name "$app" -p 3001:3001 -e ACCESS_PASSWORD "${env_args[@]}" \
    -v novel-data:/app/data -v novel-logs:/app/logs \
    --restart unless-stopped "$target"; then
  for ((i=0; i<30; i++)); do
    if docker exec "$app" wget -q -T 3 -t 1 -O /dev/null http://127.0.0.1:3001/api/health; then
      trap - EXIT
      # 新版已经健康：旧容器删不掉不算更新失败（下次运行发现新版在跑会自动清理），只告警
      if ! docker rm "$previous"; then
        log "警告：旧容器 $previous 没删掉，可手动执行 docker rm $previous；不影响新版运行"
      fi
      log "更新成功 $target"
      exit 0
    fi
    sleep 2
  done
fi
exit 1
