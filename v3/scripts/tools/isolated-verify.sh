#!/usr/bin/env bash
# 隔离检出验证：在「HEAD + 指定路径的当前内容」上跑类型检查与测试。
#
# 为什么需要：工作区常混着别人未提交的改动，主工作区里全绿，不代表「只提交其中一部分」后 CI 能过
# （漏带依赖的文件、测试依赖了没提交的改动，都会在推送后才暴露，而推送后很快自动上线）。
#
# 做法：用 git worktree 检出 HEAD（不动主工作区的暂存区与文件），把指定路径的当前内容覆盖进去，
#       装依赖，跑三包类型检查 + server / shared 全量测试 + client 测试，结束后删除检出。
#
# 用法（在仓库任意位置执行）：
#   bash v3/scripts/tools/isolated-verify.sh <路径>... [-- <client 测试过滤串...>]
#   - 路径可以是文件或目录；目录按当前内容整体覆盖（含未跟踪的新文件）。
#   - 路径在当前工作区已不存在（已删除）时，从检出里删掉。
#   - 「--」之后是 client 测试的过滤串；不带「--」时 client 跑全量（约 5 分钟）。
#   例：bash v3/scripts/tools/isolated-verify.sh v3/server/src/app.ts v3/server/src/middleware -- security/
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
cd "$repo"

paths=()
client_args=()
seen_sep=0
for arg in "$@"; do
  if [[ "$arg" == "--" ]]; then seen_sep=1; continue; fi
  if (( seen_sep )); then client_args+=("$arg"); else paths+=("$arg"); fi
done
if (( ${#paths[@]} == 0 )); then
  echo "用法：bash $0 <路径>... [-- <client 测试过滤串...>]" >&2
  exit 2
fi

# 临时工作树放在尽量短的路径下：依赖目录很深，路径前缀太长在 Windows 上会超出长度限制。
# 可用环境变量 ISOLATED_DIR 指定父目录；默认先试 /c/tmp，不行再退回系统临时目录。
base=${ISOLATED_DIR:-/c/tmp}
if ! mkdir -p "$base" 2>/dev/null || ! [[ -w "$base" ]]; then base="${TMPDIR:-/tmp}"; fi
wt=$(mktemp -d "$base/v3iso-XXXX")
cleanup() {
  git worktree remove --force "$wt" >/dev/null 2>&1 || rm -rf "$wt"
  git worktree prune >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[isolated] 检出 HEAD → 临时工作树 $wt"
git -c core.longpaths=true worktree add --detach "$wt" HEAD >/dev/null

# 覆盖指定路径：存在的文件 / 目录按当前内容整体覆盖；已不存在（删除）的从检出里去掉
for p in "${paths[@]}"; do
  p=${p%/}
  if [[ -e "$p" && ! -L "$p" ]]; then
    mkdir -p "$wt/$(dirname "$p")"
    rm -rf "$wt/$p"
    cp -r "$p" "$wt/$p"
  elif [[ -e "$wt/$p" ]]; then
    git -C "$wt" rm -r -q --force -- "$p"
  else
    echo "[isolated] 路径在工作区与 HEAD 都不存在，跳过：$p" >&2
  fi
done
echo "[isolated] 已覆盖 ${#paths[@]} 个路径"

cd "$wt/v3"
echo "[isolated] 安装依赖（--frozen-lockfile，走本地 store）"
pnpm install --frozen-lockfile --reporter=silent >../install.log 2>&1 || {
  tail -40 ../install.log
  echo "[isolated] 依赖安装失败"
  exit 1
}

status=0
step() {
  local name=$1
  shift
  echo "[isolated] $name ..."
  if ! "$@" >"../$name.log" 2>&1; then
    sed 's/\x1b\[[0-9;]*m//g' "../$name.log" | grep -a -v -E "^stdout \||^\s*$" | tail -60
    echo "[isolated] 失败：$name"
    status=1
  else
    sed 's/\x1b\[[0-9;]*m//g' "../$name.log" | grep -a -E "全部通过|Test Files|Tests  " || true
  fi
}

step typecheck bash scripts/typecheck.sh
step test-server bash scripts/test-pkg.sh server
step test-shared bash scripts/test-pkg.sh shared
if (( ${#client_args[@]} )); then
  step test-client bash scripts/test-pkg.sh client "${client_args[@]}"
else
  step test-client bash scripts/test-pkg.sh client
fi

if (( status )); then
  echo "[isolated] 未通过：只提交这些路径会让 CI 变红"
else
  echo "[isolated] 全部通过：只提交这些路径是自洽的"
fi
exit "$status"
