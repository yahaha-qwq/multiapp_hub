# 多包项目管理面板

以《多包过审&拒审状态表》（只读）和 Meego「社交业务线」→「Features」工作项为唯一信源的静态监控面板。

## 本地预览

```bash
python3 -m http.server 8791
# 浏览器打开 http://127.0.0.1:8791
```

## 刷新数据

```bash
python3 scripts/build_data.py     # 重新生成 data/panel.json
```

需要：
- 飞书应用凭据：环境变量 `FEISHU_APP_ID` / `FEISHU_APP_SECRET`，或本机 `~/.cc-connect/config.toml`
- 本机 `meegle` CLI 已登录

## 定时刷新

每天 **10:10 / 20:10（Asia/Shanghai）** 自动根据最新数据刷新面板并部署：

- 调度：cc-connect 定时任务 `53a193af`（`10 10,20 * * *`），执行 `scripts/refresh_and_push.sh`
- 流程：`scripts/build_data.py` 重新抓取状态表 + Meego → 生成 `data/panel.json` → 有变化则 commit 并 push 到 GitHub `main` → GitHub Pages 自动重新部署
- 推送凭据：macOS 钥匙串 `git credential-osxkeychain`（GitHub 账号 `yahaha-qwq`）；未写入仓库
- 日志：cc-connect cron 输出；可手动跑 `./scripts/refresh_and_push.sh` 验证
- 上游依赖：10:00 / 20:00 的状态总表定时更新任务（cc-connect `89d56c58`）已先写入最新状态

## 面板内容

- **平台切换**：iOS / Android / 全部，作用于全部视图与计数
- **10 张指标卡**：总包量、过审包、提审包、拒审包、有在架版本、下架包、待开发、开发中、测试中、待建新版本；点击任意卡片弹出该指标对应的包清单弹窗（支持关闭按钮 / ESC / 点击遮罩关闭），不跳转下方分页
- **过审包**：卡片副标展示「在架数 + 平均提审→过审时长」；弹窗顶部展示提审→过审时长统计（样本数、平均、中位、最短、最长、分布），表格新增「提审→过审」列（精确到 0.1 小时，≈ 为日期只到天的估算值）
- **提审包**：卡片副标展示「已提审平均时长」；弹窗顶部展示目前已提审时长统计（从当前提审版本的提审时间算到数据生成时间），表格新增「已提审时长」列（同样精确到 0.1 小时，≈ 为日期级估算）
- **分版本状态**：按需求版本分组，支持当前状态 / 需求版本筛选 + 包名搜索
- **Meego 终止需求池**：Meego 状态为已结束/待评估的工作项
- **数据看板**：状态、版本、阶段、在架构成、最近更新分布
- **数据覆盖核对**：数据概览、匹配口径、Meego 未匹配项、无 Meego 建项的包、Meego 先行

## 口径说明

| 指标 | 口径 |
| --- | --- |
| 当前状态 | 状态表「当前状态」按关键词归组：提审中 / 已拒审 / 已过审 / 已撤回 / 下架·终止 |
| 需求版本 | 当前提审版本主版本号（major.minor），无则取在架版本，无则「版本未标注」 |
| Meego 建项匹配 | 工作项名去掉版本号后的首词 = 包名首词（小写）；别名 taste→tastetrace、cloud→cloudpost、ameber→amber、sitin→sitin.ai |
| Meego 阶段 | 待开发（待开发/待评估/设计中/待开始）、开发中（开发中/开始）、测试中（测试中/待测试）、提审中（等待审核中/已提审/已过审）、已结束 |
| 待建新版本 | 已过审且 Meego 无「在架版本 minor+1」的工作项 |
| Meego 先行 | Meego 已流转到提审阶段、但状态表未登记的包；不计入状态表统计 |
| 提审→过审时长 | 已过审包按「当前在架版本」匹配「提审时间」「过审时间」条目（版本号归一化，如 1.0 == 1.0.0；匹配不到用无版本标注条目），差值换算为小时；含「时间未注明」/缺失的不算；提审或过审只到天的用当日 00:00 估算并标 ≈ |
| 已提审时长 | 提审中包按「当前提审版本」匹配「提审时间」条目（同版本后续「重提」取更晚时间），差值 = 数据生成时间 − 提审时间，换算为小时（1 位小数）；缺失/未注明不算；提审只到天的按当日 00:00 估算并标 ≈ |

## 部署到 GitHub Pages

1. 推送本仓库到 `main`
2. 仓库 Settings → Pages → Source 选 `Deploy from a branch` → `main` / `/ (root)` → Save
3. 稍等片刻访问 `https://yahaha-qwq.github.io/multiapp_hub/`

## 目录

```
index.html            页面
assets/styles.css     样式
assets/app.js         指标计算 + 渲染
data/panel.json       构建产物
scripts/build_data.py 数据构建脚本
```
