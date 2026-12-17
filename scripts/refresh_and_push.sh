#!/bin/zsh
# 多包面板定时刷新：重新抓取飞书状态表 + Meego，生成 data/panel.json，有变化则提交并推送到 GitHub Pages。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export HTTPS_PROXY="${HTTPS_PROXY:-http://127.0.0.1:7897}"
export HTTP_PROXY="${HTTP_PROXY:-http://127.0.0.1:7897}"
export NO_PROXY="${NO_PROXY:-localhost,127.0.0.1,::1,.local,.feishu.cn,.larksuite.com}"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"

python3 scripts/build_data.py

if git diff --quiet -- data/panel.json; then
  echo "面板数据无变化"
  exit 0
fi

STAMP="$(date '+%Y-%m-%d %H:%M')"
git add data/panel.json
git commit -q -m "data: 刷新面板数据 ${STAMP}"
git push -q https://github.com/yahaha-qwq/multiapp_hub.git main
echo "面板已更新并推送：${STAMP}"
