#!/usr/bin/env bash
# 类型检查 + 三包单测的共用核心。被 scripts/ci-verify.sh 与 scripts/test.sh 加载，不要直接执行。
#
# - 分包串行跑，不用 pnpm -r：递归跑偶发 tinypool IPC 崩溃；client 关闭文件并行（见 test-pkg.sh）。
# - 每步完整输出落在 logs/<前缀>-<步骤>.log，终端只回显汇总；失败时回显该步日志尾部并返回非零。
# - 新增带测试的包时，在下面 VERIFY_PACKAGES 里登记。
#
# 用法（在 scripts/ 下的 .sh 里）：
#   source scripts/lib/verify-core.sh
#   verify_typecheck_and_tests ci-verify      # 参数 = 日志文件名前缀

VERIFY_PACKAGES=(shared server client)

# 去掉 ANSI 颜色与用例里的 stdout / stderr 噪音后回显日志尾部（失败时用）
_verify_tail() {
  sed 's/\x1b\[[0-9;]*m//g' "$1" | grep -a -v -E "^(stdout|stderr) \||^[[:space:]]*$" | tail -80 || true
}

verify_typecheck_and_tests() {
  local prefix="${1:-verify}"
  local root pkg log
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
  (
    cd "$root" || exit 1
    source scripts/lib/test-env.sh
    mkdir -p logs

    echo "[${prefix}] 类型检查 ..."
    log="logs/${prefix}-typecheck.log"
    if ! bash scripts/typecheck.sh >"$log" 2>&1; then
      _verify_tail "$log"
      echo "[${prefix}] 失败：类型检查（完整输出见 ${log}）"
      exit 1
    fi
    echo "[${prefix}] 类型检查通过"

    for pkg in "${VERIFY_PACKAGES[@]}"; do
      log="logs/${prefix}-${pkg}.log"
      echo "[${prefix}] 测试 ${pkg}（完整输出见 ${log}）..."
      if ! bash scripts/test-pkg.sh "$pkg" >"$log" 2>&1; then
        _verify_tail "$log"
        echo "[${prefix}] 失败：${pkg}"
        exit 1
      fi
      sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -a -E "Test Files|Tests  " || true
    done
    echo "[${prefix}] 类型检查与三包测试全部通过"
  )
}
