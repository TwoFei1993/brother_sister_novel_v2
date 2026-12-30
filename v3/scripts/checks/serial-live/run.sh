#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../../server"
mkdir -p ../logs/serial-live
log=run
if [[ "${1:-}" == simulate ]]; then log=simulate; fi
exec > >(tee -a "../logs/serial-live/$log.log") 2>&1
case "${1:-}" in
  deliver) exec pnpm exec tsx ../scripts/checks/book-live/deliver.mts ;;
  simulate) exec pnpm exec tsx ../scripts/checks/website/simulate.mts ;;
  website-edit) exec pnpm exec tsx ../scripts/checks/serial-live/main.mts website-edit ;;
  plan) exec pnpm exec tsx ../scripts/checks/serial-live/main.mts plan ;;
  website-report|report|preview|flash-report|flash-preview) exec pnpm exec tsx ../scripts/checks/serial-live/report.mts "$1" ;;
  --online)
    case "${2:-}" in
      website|edit|drama|probe|retry|draft|redraft|book|screen|sample) exec pnpm exec tsx ../scripts/checks/serial-live/main.mts "$2" ;;
    esac ;;
esac
echo '离线验收用 report，真实计费调用用 --online edit 或 --online drama。' >&2
exit 64
