# Agent.md — multiapp_hub 多包项目管理面板

静态站点仓库：复刻「多包项目管理面板」，唯一信源为飞书《多包过审&拒审状态表》（只读）与 Meego「社交业务线」→「Features」工作项。

## 目录结构

```
multiapp_hub/
├── index.html              # 页面骨架（无框架、单页）
├── assets/
│   ├── styles.css          # 全部样式
│   └── app.js              # 读取 data/panel.json，计算指标与渲染
├── data/
│   └── panel.json          # 构建产物（由脚本生成，不手改）
├── scripts/
│   ├── build_data.py       # 拉飞书状态表 + Meego，生成 data/panel.json
│   └── refresh_and_push.sh # 定时刷新：build → commit panel.json → push main
├── .nojekyll               # GitHub Pages 直出静态文件
├── Agent.md
└── README.md
```

## 运行 / 更新

```bash
# 1. 本地预览
python3 -m http.server 8791            # 打开 http://127.0.0.1:8791

# 2. 刷新数据（需本机飞书凭据 + meegle CLI 登录态）
python3 scripts/build_data.py          # 重新生成 data/panel.json
./scripts/refresh_and_push.sh          # 重新生成 + commit + push（cron 10:10/20:10 执行同款）
```

- 定时任务：lark-bridge 内置 cron `panel-refresh`（claude profile），每天 10:10 / 20:10 以 exec 执行 `scripts/refresh_and_push.sh`，更新通知由 cron 输出发到飞书
- 推送凭据走 macOS 钥匙串（`git credential-osxkeychain`，账号 `yahaha-qwq`），不落仓库

- 飞书凭据：环境变量 `FEISHU_APP_ID` / `FEISHU_APP_SECRET`，否则依次读 `~/.lark-dsh-bridge/profiles/claude/config.json`、`~/.lark-dsh-bridge/config.json`、`~/.cc-connect/config.toml`（只读，勿打印）
- 状态表：spreadsheetToken `G0tEsXmGwh02UMt73Kuch4xPnvd`，sheetId `f44a30`（只读）
- Meego：project-key `6ad71f9428df8ecf823da67b`，工作项表 `社交业务线.Features`
- 页面所有统计与筛选都在前端由 `panel.json` 实时计算，改口径只改 `assets/app.js`
- 时长统一展示为 `X 天 X 小时（总 X 小时）`；最短/最长需同时标出对应包名；「提审时长·版本汇总」卡片按在架版本分组（1.0.0 归入 1.0）汇总已过审包的提审→过审时长

## 数据口径（与 build_data.py / app.js 一致）

- 包唯一键：`平台 + 包名`；「当前状态」按关键词分为 提审中 / 已拒审 / 已过审 / 已撤回 / 下架·终止
- 需求版本：当前提审版本的主版本号，无则取在架版本，无则「版本未标注」
- Meego 匹配：工作项名去掉版本号后的首词 ↔ 包名首词；别名 `taste→tastetrace`、`cloud→cloudpost`、`ameber→amber`、`sitin→sitin.ai`
- Meego 阶段：待开发（含待评估/设计中/待开始）、开发中、测试中、提审中（含等待审核中/已提审/已过审）、已结束
- 状态表优先：状态表已是 已过审 / 下架·终止 / 已撤回 / 已拒审 的包，Meego 的「测试中」不再覆盖归类；下架·终止 / 已撤回 为终态，不归入任何 Meego 阶段（如 Nora、Popmate）
- 待建新版本：已过审 + 在架版本 minor+1 在 Meego 无建项
- Meego 先行：Meego 已到提审但状态表未登记（单独列表，不计入状态表统计）
- 提审→过审时长：已过审包取当前在架版本，在「提审时间」「过审时间」自由文本里按顶层分隔切条、按版本号（1.0 == 1.0.0）或未标版本条目匹配，取时间差小时数（1 位小数）写入 `reviewHours` / `reviewHoursExact`；「时间未注明」或缺失则 `null` 不进统计
- 已提审时长：提审中包取当前提审版本，在同版提审条目（含同版本后续「重提」）里取最新提审时间，算到 `meta.generatedAt`，小时数写入 `reviewAgeHours` / `reviewAgeExact`；缺失或「时间未注明」则 `null` 不进统计

## 约定

- 纯静态、零构建、零外部依赖（不引 CDN/外部字体），`python3 -m http.server` 即可预览
- 不写死任何凭据、token、sheet 私有数据到前端；`data/panel.json` 仅含面板展示所需字段
- 修改口径时同时更新 `scripts/build_data.py` 注释、`assets/app.js` 与 README 口径说明
- `data/panel.json` 是产物：只通过 `scripts/build_data.py` 生成，不手改

## 清理策略

- 不留临时文件：调试截图、`/tmp` 中间产物不入库
- `data/panel.json` 保留最新一份即可（历史版本看 Git）
- 删除任何文件/目录前先确认

## Git Commit 规范

- 每次完成任务后提交一次，保持仓库最新
- 格式：`<type>(<scope>): <简述>`，type 用 `feat` / `fix` / `docs` / `data` / `chore`
  - 例：`data: 刷新面板数据 2026-12-17`、`feat(panel): 新增数据看板视图`
- 一次 commit 只做一件事；`data/panel.json` 更新可单独一个 `data:` commit
- 不 `git push`、不 `git rebase`、不 `git reset --hard`、不强制推送，除非用户明确要求
- commit 前确认 `git status` 无密钥/凭据/无关文件
- 当前仓库远端：`https://github.com/yahaha-qwq/multiapp_hub.git`（分支 `main`），凭据走 macOS 钥匙串 `git credential-osxkeychain`

## 禁止事项

- 不打印/提交 app_secret、token
- 不写状态表（本仓库对飞书表只读）
- 不直接改 `data/panel.json` 手写数据
- 不执行 `npm publish` / 修改系统配置 / 删除 Git 历史
