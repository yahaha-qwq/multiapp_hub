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
git push -q origin main
echo "面板已更新并推送：${STAMP}"

# 推送更新通知到飞书（附面板 + 状态表链接）
SESSION="${CC_SESSION_KEY:-feishu:oc_60c372f5295fac3dc101b3a391b58f9c:ou_d265c101223222e7a95e5ed04992e32e}"
MSG="多包面板已更新（${STAMP}）
面板：https://yahaha-qwq.github.io/multiapp_hub/
状态表：https://presence.feishu.cn/sheets/G0tEsXmGwh02UMt73Kuch4xPnvd"
/Users/presenec/.local/bin/cc-connect send --project presence --session "${SESSION}" --message "${MSG}" >/dev/null 2>&1 || true
