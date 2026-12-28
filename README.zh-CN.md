# pi-living-memory（中文文档）

[English README](https://github.com/robert-zz/pi-living-memory/blob/main/README.md)

Pi 扩展：**带生命周期的长期记忆**。事实不再是散文段落，而是有 `kind / status / scope / 过期 / 复核 / 证据来源` 的条目；工程实况与待办另有 `summary.md` / `todo.md` 两个文档面；三者各有一份派生索引，让每轮注入的上下文体积与库的规模脱钩。另有一条**只读**的会话转录归档（`episodes/`，默认开启、保留 90 天，`LIVING_MEMORY_EPISODE_DAYS=0` 关闭），用 `living_memory source=episodes` 按需检索会话原文片段。

**文档**：[使用说明](https://github.com/robert-zz/pi-living-memory/blob/main/docs/guide.md)（记什么/怎么查/怎么清） · [架构与数据流](https://github.com/robert-zz/pi-living-memory/blob/main/docs/architecture.md)（架构图·时序图·状态机） · [演进路线](https://github.com/robert-zz/pi-living-memory/blob/main/docs/roadmap.md) · [开发与发布](https://github.com/robert-zz/pi-living-memory/tree/main/docs)

> **装之前请先读：它默认会做的事**
>
> 1. **写盘**：在你的 `~/.pi/agent/memory/` 下建目录、写条目、写 `index.json` 等文件。删掉扩展不会删这些文件。
> 2. **把对话交给模型（默认开）**：每个会话结束（`agent_settled`）时，扩展会把**本轮对话片段**（含你的提问与助手回复的结尾部分）发给**你自己配置的模型 provider** 做一次抽取，用来提出"值得记的事实"。抽取是本地代码调度、走你现有模型通道，**不经过第三方服务**，但确实会把文本发送给该 provider，并按你的 token 计费。不要这个行为：设 `LIVING_MEMORY_EXTRACT=0`。
> 3. **可能自动"转事实"**（默认开）：抽取给出的候选若 `basis=inference` 且 `confidence ≥ 0.85`，会直接写成 `status=confirmed`（`LIVING_MEMORY_AUTO_FACT` 可调，`1` 关闭）。`relation` 与 `action_impact=needs-confirm` 永不自动转正。
> 4. **开屏提示与自动续期**：开屏提示是只读播报（"过期 N 条""待办 N 项到期""画像 30 天未归纳"等）加常驻 widget（`长期记忆：N 条到期待复核 · M 条推断待确认 → /memory`），**默认开启**，`LIVING_MEMORY_START_HINTS=0` 同时关闭两者（并清空 widget）；真的动了数据的动作回执（自动清理 / 自动按事实 / 自动过期 / 自动续期 / 自动归档 / recovery 轮转）不是提示，照常通知。开屏提示与常驻 widget 的文案按 `LANG`/`LC_ALL`/`LC_MESSAGES` 自动中英切换（以 `en` 开头用英文，默认中文不变），可用 `LIVING_MEMORY_LANG=zh|en` 强制。另有**自动续期**：到期条目近 90 天有召回使用（≥2 天）时自动续期 30 天并通知（只续期，不 expire、不 confirm）。
> 5. **归档本地会话转录（默认开）**：`agent_end` / `agent_settled` / `session_shutdown` 把 user/assistant 文本（单条 2000 字符截断）压缩写入 `~/.pi/agent/memory/episodes/YYYY/MM/<sessionId>.jsonl.gz` 与同目录 `meta.json`；文件 `0o600` / 目录 `0o700`，保留 90 天到期物理删除。转录是**只读副本，不是事实源**——不进 `entries/`、不进简报、不进导出 bundle，也不调模型；`LIVING_MEMORY_EPISODE_DAYS=0` 关闭捕获与检索。`living_memory source=episodes query=…` 可按需检索会话原文片段（可引用作证据，但不是已确认事实）。
>
> 数据全部是纯文本 markdown + JSON，无数据库、无网络上报；想彻底清空就 `rm -rf ~/.pi/agent/memory`（先备份）。


## 安装

```bash
# npm（发布后的正式装法）
pi install npm:pi-living-memory

# git（钉 tag，可回滚）
pi install git:github.com/robert-zz/pi-living-memory@v0.4.0

# 本地目录（开发用，不复制）
pi install /path/to/pi-living-memory
```

**只能有一份实例**：装成包之后要删掉 `~/.pi/agent/extensions/living-memory.ts`，否则两份同时注册 `living_memory` / `remember`，`/memory` 会变成 `memory:1` / `memory:2`，两套内存缓存还会互相看不见对方的写入。

**改 `settings.json` 的 packages、增删扩展文件后要重启 pi**，光 `/reload` 不会清掉旧实例的注册。日常改代码用 `/reload` 就够。

`pi list` 查看 / `pi remove <source>` 卸载。本地目录装的包**不会被 npm install**，依赖仍由宿主提供。

依赖由 pi 宿主提供（`@earendil-works/pi-ai`、`@earendil-works/pi-coding-agent`、`typebox`），因此这三个是 `peerDependencies`，包内不带副本。

## 数据在哪

代码与数据分离：扩展升级不碰记忆。

```
~/.pi/agent/memory/
├── entries/            每条事实一个文件（frontmatter + 正文）
├── summary.md          工程实况（按项目分节，每个小节 [NN] 编号）
├── summary-archive.md  被归档的旧小节
├── todo.md             未完成待办（- [ ]），与 todo-archive.md 分家
├── todo-archive.md     已完成待办（按月份归档）
├── profile.md          聚合画像（机械统计块由扩展刷新，正文人写）
├── index.json          entries 派生索引（带 v 格式版本；过期/删掉自动重建，不丢数据）
├── summary-index.json  summary.md 目录索引
├── todo-index.json     todo.md 派生索引
├── episodes/           会话转录归档（YYYY/MM/<sessionId>.jsonl.gz，只读，默认开，保留 90 天）
├── episode-index.json  情景记忆派生索引（可删可重建，不是事实源）
├── miss.log            零命中日志（最近 200 条，供补库参考）
├── extract-failures.jsonl 抽取失败台账（最近 50 条）
├── expired/            purge 搬出的失效条目（索引文件 + 正文）
├── recovery/           每次写入前的上一版，按天轮转
├── activity.log        写操作审计（remember / 治理 / 待办 / 自动清理）
├── usage.log           召回使用台账（`recall <id> …`，命中真进简报才写；只作续期信号）
├── import-conflicts.jsonl 导入冲突台账（同 id 不同 body / 文档冲突；`source=lint` 顶部显示）
└── archive/            旧 MEMORY.md / SCRATCHPAD.md / daily 快照（只读，可 qmd 检索）
```

所有派生索引都靠 `目录 mtime + 文件数` 或 `mtime + size` 戳校验：外部手改或删除后自动重建，绝不作为事实源。

库根可用 `LIVING_MEMORY_STORE` 覆盖（非空值 `path.resolve`，`TEST_HOME` 优先于它用于测试隔离）；所有派生路径随库根走。备份目录：默认库是 `~/.pi/agent/memory-backups/`，自定义库是 `<STORE 父目录>/<STORE 名>-backups`，`LIVING_MEMORY_BACKUP_DIR` 非空时覆盖。

## 工具面

### `remember`

写一条事实。准入五类：`preference` / `constraint` / `commitment` / `relation` / `correction` / `decision` / `outcome`。必填 `kind subject text basis source`；`basis=inference` 必须带 `confidence`：**≥ 0.85 直接按事实写入（`status=confirmed`）**，低于门槛才保持 `pending`（「推断·弱」档）；`kind=relation` 与 `action_impact=needs-confirm` 无论置信度都仍需人工确认。同 `subject+kind` 已有活动条目且正文相似时不会新建，而是给该活动条目追加一条证据（`repeat` 或用户原话的 `restate`）——对任意活动状态（`confirmed` / `explicit` / `event` / `inference`）都生效，`superseded` / `expired` 条目不记；否则写入会被拦下，要求改用 `living_memory_update action=supersede`（避免并存矛盾事实），见下节「推断转正」。

### `living_memory`（检索）

| source | 内容 |
|---|---|
| `entries`（默认） | 记忆条目，可按 `kind` / `status` / `subject_contains` / `text_contains` / `query` 过滤 |
| `todo` | `todo.md` 未完成项 + `todo-archive.md` 归档项（按关键词） |
| `summary` | `summary.md`；无 `query` 时给按项目分组的**目录导航**，有 `query` 才读正文匹配 |
| `summary-archive` | 已归档的旧工程小节 |
| `all` | 前三者一起查 |
| `archive` | qmd 只读快照检索（需要 `query`，走 `LIVING_MEMORY_QMD` 指定的 qmd） |
| `lint` | 冲突/重复自检 + **结构问题**：同 subject 的活动条目按正文 bigram Jaccard 相似度分组；随后列出 frontmatter 结构错误（缺 id、非法 kind/status/日期/scope、同 id 多文件等），按 severity 排序，最多 20 条并给总数 |
| `routing` | 分流审计：条目 ↔ summary 归属建议（工程实况类内容应迁 summary） |
| `expired` | 归档区失效条目（只读，带 id 供 `restore` 取回） |
| `extract` | 抽取器健康：近 7 天失败次数、按原因计数、明细片段、最近一次成功；近 30 天抽取产出 / 已确认 / 已过期 / 被改写（磁盘现算，删除的条目不计） |
| `episodes` | 会话原文归档只读检索（`query` 必填，可选 `days` / `limit` 默认 5 上限 20）；BM25 走 `episode-index.json`；每行 `YYYY-MM-DD <session 前 8 位> <≤120 字片段>`；**会话原文可被引用作证据，但不是已确认事实，事实结论以 entries/summary 为准**；不写 `miss.log` |

### `living_memory_update`（治理）

`confirm` · `supersede` · `renew` · `expire`（无 id 时按 `kind/scope/subject_contains` 批量选择，默认 dry_run）· `delete` · `restore` · `todo_done` · `todo_undo` · `todo_add` · `todo_edit` · `todo_delete` · `todo_archive` · `summary_add` · `summary_update` · `summary_archive`（把最老的小节移到归档，默认保留 60）· `purge_expired`（默认 dry_run）· `rotate_recovery` · `profile_rebuild` · `promote_scan`（只读：按复合分排序推断条目，`match` 可当 limit）· `auto_fact`（手动跑 A+B 自动转正并按类返回清单）· `backup`（把整个 `memory/` 打成 `tar.gz` 放到 `~/.pi/agent/memory-backups/`，默认保留 5 份，`keep` 可传 1–20）· `export`（写单文件 JSONL bundle；`file` 必填、拒绝覆盖、父目录不存在不创建；`include_expired` / `include_superseded` / `include_docs` 默认关）· `import`（默认 `dry_run=true` 出计划；按 `id` 去重，同 body 跳过，不同 body 记 `import-conflicts.jsonl` 供 `source=lint` 显示；`include_archive` / `include_docs` 默认关）· `episode_prune`（默认 `dry_run=true` 只列超期会话归档；`dry_run=false` 物理删除整文件并清 `meta.json` 条目与索引 doc；`days` 缺省取 `LIVING_MEMORY_EPISODE_DAYS`）

### 斜杠命令

`/memory` 开面板（review / pending / todo / profile / style / on / off），`/memory pending` 逐条确认推断，`/memory style` 跑一次 30 天风格归纳。

## 数据校验与 lint

条目是 `entries/<id>.md` 的 frontmatter + 正文。校验分两条路径，**故意不对称**：

- **读路径宽松**：坏条目不会拖垮整个记忆层。解析失败或字段非法的条目仍被跳过（与早期行为一致），但问题会被记录下来，不再静默。
- **写路径收紧**：`remember` 与自动抽取在落盘前校验，有 error 直接拒绝并把字段与原因回给你；抽取器会把失败记进 `extract-failures.jsonl`（reason=`manifest-invalid`）后继续处理下一条候选。
- **生命周期操作放宽**：`expire` / `restore` / `resurrect` / `appendEvidence` / 自动清理与转正走 `strict:false`——它们处理的是历史快照，不能被旧字段卡死。代价是非法旧条目经 `expire` 后仍带错字段躺在 `expired/`，lint 会持续报告，这是有意的。

合法值：

| 字段 | 规则 |
|---|---|
| `id` | 必填，非空；同一 id 出现在多个文件会报 error；自动生成的 id 是**本地时间**的 `YYYYMMDD-HHMMSS-xxxx` |
| `kind` | `preference` / `constraint` / `commitment` / `relation` / `correction` / `decision` / `outcome` |
| `status` | `explicit` / `event` / `inference` / `confirmed` / `superseded` / `expired`（前四个算「活动」） |
| `obtained_at` / `confirmed_at` / `expires_at` / `review_after` | 可被 `Date.parse` 解析；**留空合法**（推断本无 `confirmed_at`，`expires_at`/`review_after` 常空）。`YYYY-MM-DD` 口径（`expires_at`/`review_after`、todo 的 `done:` 戳、summary 归档戳）一律**本地日**；`obtained_at`/`confirmed_at` 仍是 UTC 时刻 |
| `scope` | 逗号分隔多值，每项为 `global` / `workspace:<名>` / `project:<名>`；为空只 warn |
| `action_impact` | `advice-only` / `reminder` / `needs-confirm`（可空） |
| `confidence` | 0–1 的有限数字（可空） |
| `supersedes` / `evidence` / `source` 等 | 可空，不校验 |
| `harness` | 可选审计字段：`remember` 新条目写 `pi`；旧条目可缺省；不进简报、不进索引、不参与排序 |

为什么严格：非法日期会让 `ageDays` 变 `NaN`，purge 的「保留近 N 天」判断失效，条目可能被当作可清理；`status` 错拼（如 `explici`）会让条目**永远进不了简报与召回**，而文件看起来还在。

自查：`living_memory source=lint`；开屏 hints 在存在结构问题时也会提示（默认开启，`LIVING_MEMORY_START_HINTS=0` 关闭，同一开关也控制常驻 widget，关闭时清空）。开屏提示与 widget 文案跟随 locale（`LANG`/`LC_ALL`/`LC_MESSAGES` 以 `en` 开头为英文，默认中文；`LIVING_MEMORY_LANG=zh|en` 可强制）。

## 简报与开屏

每轮注入的简报有硬上限（`LIVING_MEMORY_BRIEF_MAX_CHARS`，默认 2400 字符），按「到期 → 项目事实 → 待确认 → 全局」分档，全局档里**负面偏好（不要/禁止/避免…）排最前并打 `[雷区]` 标签**，单行 130 字符，页脚给出 `活动 N · 到期 N · 待确认 N · 简报 M/T（N 条未显示） · 待办 N 项 · 待办到期 N 项 · 注入 N 字符 · 召回 N 条`（`待办到期 N 项` 只在有 7 日内到期待办时出现）。`注入 N 字符` 统计的是简报表本体，**不含这两项统计自身**；页脚增量属固定开销，与头部一样不进分档预算，`召回 N 条` 只算真正通过预算进入简报的命中 —— **条目再多也不会挤爆上下文**。

`session_start` 只提示、不动数据：到期可归档条数、已完成待办可归档条数、24h 内抽取失败次数、summary 小节数超限、上次备份 ≥7 天时提示距今天数、召回使用信号不足 7 天时提示数据在积累。这些提示**默认开启**：`LIVING_MEMORY_START_HINTS=0` 关闭，其余值（含不设）都算开。同一个开关也控制常驻 widget（`长期记忆：N 条到期待复核 · M 条推断待确认 → /memory`）：默认开启，设 `0` 时显式清空。开屏提示与常驻 widget 的文案在 `LANG`/`LC_ALL`/`LC_MESSAGES` 以 `en` 开头时自动切英文（默认中文逐字不变），`LIVING_MEMORY_LANG=zh|en` 可强制指定。自动治理的动作回执不是提示（自动清理 / 自动按事实 / 自动过期 / 自动续期 / 自动归档 / recovery 轮转），照常通知。

**自动治理每个本地日只跑一次**（`autopilot-day` 戳记上次跑的本地日；同一天再开新会话整段跳过，戳在这段末尾才写，中途抛异常就留到下次会话重试）。按顺序做三件事：

1. **过期清洗**（开屏 widget 上「N 条到期待复核」的自动出口）——一条条目必须**同时满足**才会被自动过期：活动、`review_after` 已过去满 `LIVING_MEMORY_AUTO_EXPIRE_DAYS`（默认 30）天、没有 `expires_at` 硬期限、不是 `relation` 也不是 `needs-confirm`、近 90 天一次都没被召回；且 `usage.log` 覆盖满 `AUTO_EXPIRE_MIN_SIGNAL_DAYS`（30）天，覆盖不足时整体不自动过期（冷启动防误清；轮转后 30 天内保守暂停）。单轮最多 10 条（其余留到下次），逐条移进 `expired/`，`activity.log` 记 `expire … note=auto-expire due=30d` 与汇总行 `auto-expire n=N grace=30`。**可逆**：`restore` 能取回。
2. **按召回使用续期**——召回命中真进了简报时往 `usage.log` 追加一行 `recall <id> …`（同一 id 当天只记一次，不写条目、不动索引）。对「已到期 + 近 90 天至少 2 个不同日期被召回使用」的活动条目续期 30 天，记 `auto-renew n=N days=30 signal=D`；`usage.log` 累计不足 7 天时整体不动作，只在开屏提示里说明信号还在积累。
3. **A 档机械清理**未治理推断里的自指 / 过程性 / 被更晚条目取代的旧版本。

红线不动：**不自动 `confirm`、不自动处理 `relation` / `needs-confirm`、不自动改正文**，有硬期限的条目永远由人决定；过期只搬文件进 `expired/`，不物理删除。

## 环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `LIVING_MEMORY_BRIEF` | 开 | `0` 完全不注入简报 |
| `LIVING_MEMORY_BRIEF_MAX_CHARS` | 2400 | 简报字符上限 |
| `LIVING_MEMORY_TODO_DIGEST_CHARS` | 70 | 简报里待办摘录的字符预算 |
| `LIVING_MEMORY_EXTRACT` | 开 | `0` 关掉自动抽取 |
| `LIVING_MEMORY_EXTRACT_MODEL` | 宿主默认模型 | 抽取用的模型 |
| `LIVING_MEMORY_EXTRACT_TIMEOUT_MS` | 见源码 | 抽取超时 |
| `LIVING_MEMORY_EXTRACT_GATE` | 开 | `0` 时抽取硬闸（引文溯源 + 结构性垃圾）只记录不拦（影子模式） |
| `LIVING_MEMORY_AUTO_TRIAGE` | 开 | `0` 关掉会话启动自动清理（A 档） |
| `LIVING_MEMORY_AUTO_EXPIRE` | 开 | `0` 关掉到期条目的自动过期 |
| `LIVING_MEMORY_AUTO_EXPIRE_DAYS` | 30 | 到期满多少天且无召回信号才自动过期；空值 / 非数字 / `0` / 负数一律按 30 天处理（不出现「0 天宽限」）；需 `usage.log` 覆盖满 30 天 |
| `LIVING_MEMORY_NO_AUTO_REVIEW` | 关 | 关掉复核期自动标 pending |
| `LIVING_MEMORY_RECOVERY_DAYS` | 180 | recovery 快照保留天数 |
| `LIVING_MEMORY_SUMMARY_KEEP` | 60 | 自动归档保留的小节数 |
| `LIVING_MEMORY_AUTO_ARCHIVE` | 开 | 小节超限自动归档 |
| `LIVING_MEMORY_PROFILE_AUTO` | 开 | 会话启动刷新画像统计块（幂等） |
| `LIVING_MEMORY_PROFILE_BRIEF` | 关 | `1`（或 `touch ~/.pi/agent/memory/profile-brief.on`）把 profile.md 的「三、对外口径」「四、沟通与协作习惯」压成一行注入简报 |
| `LIVING_MEMORY_AUTO_FACT` | 0.85 | 推断置信度 ≥ 此值直接按事实处理（`status=confirmed`）；低于则只作弱参考。**会话启动时也会对存量推断按此追溯补判** |
| `LIVING_MEMORY_AUTO_FACT_EVIDENCE` | 开 | 设 `0` 关闭证据驱动自动转正（B 档） |
| `LIVING_MEMORY_AUTO_FACT_DAYS` | 3 | 证据需覆盖的不同日期数（B 档前置条件） |
| `LIVING_MEMORY_AUTO_FACT_SCORE` | 0.80 | 证据转正的复合分门槛（默认同 `LIVING_MEMORY_PROMOTE_THRESHOLD`）|
| `LIVING_MEMORY_PROMOTE_THRESHOLD` | 0.80 | 推断转正的复合分门槛（`promote_scan` 用） |
| `LIVING_MEMORY_START_HINTS` | 开 | `0` 关闭开屏提示（只读播报：可归档到期条目/已完成待办、7 日内到期待办、画像 30 天未归纳、抽取失败、召回信号不足 7 天、上次备份距今天数、summary 小节超限）与常驻 widget（`长期记忆：N 条到期待复核 · M 条推断待确认 → /memory`）；设 `0` 时清空 widget；文案在 `LANG`/`LC_ALL`/`LC_MESSAGES` 以 `en` 开头时为英文，默认中文 |
| `LIVING_MEMORY_LANG` | 跟随 locale | 强制开屏提示/widget 文案语言：`zh` 或 `en`（优先于 `LANG`/`LC_ALL`/`LC_MESSAGES`；非法值回落 locale） |
| `LIVING_MEMORY_QMD` | 自动探测 | archive 快照检索用的 qmd 可执行文件 |
| `LIVING_MEMORY_QMD_TIMEOUT_MS` | 30000 | qmd 调用超时 |
| `LIVING_MEMORY_DEBUG` | 关 | `1` 输出抽取/内部调试日志 |
| `LIVING_MEMORY_ACTIVITY_MAX` | 1000000 | activity.log 轮转阈值（字节） |
| `LIVING_MEMORY_RECALL` | 开 | `0` 关掉简报尾部的按问题召回段 |
| `LIVING_MEMORY_RECALL_MAX_ROWS` | 20000 | 召回 BM25 最多打分的索引行数（超限退化为只用 subject 词元） |
| `LIVING_MEMORY_RECALL_2L` | `ai,ci,pr,ui,db,ss` | 2 字母 ASCII 白名单（技术缩写仍进索引/查询），逗号分隔 |
| `LIVING_MEMORY_MISS_LOG` | 开 | `0` 关掉 `miss.log` 零命中记录 |
| `LIVING_MEMORY_STORE` | `~/.pi/agent/memory` | 库根；非空时 `path.resolve(值)`，所有派生路径随它走；`TEST_HOME` 存在时优先于它（测试隔离） |
| `LIVING_MEMORY_BACKUP_DIR` | 见说明 | 备份目录覆盖（非空时 `path.resolve(值)`）；未设时默认库用 `~/.pi/agent/memory-backups`，自定义库用 `<STORE 父目录>/<STORE 名>-backups` |
| `LIVING_MEMORY_EPISODE_DAYS` | 90 | 会话转录归档保留天数；`0` 关闭捕获与归档检索（检索返回无命中）；空串 / 负数 / 非数字回落 90 |

## 按问题召回

简报每轮会按**本轮用户消息**在索引行上跑一次 BM25，只补 3 条未进分档的相关条目，附在简报末尾：`· 召回（按本轮提问）：[subject](id 前 8 位) · …`。
索引行带 `toks`（v=5 格式：中文 bigram + ASCII 整词，后者只留长度 ≥3，外加 `ai/ci/pr/ui/db/ss` 六个 2 字母技术缩写白名单，可用 `LIVING_MEMORY_RECALL_2L` 覆盖），召回阶段不读正文；命中后仍按 id 用 `living_memory` 取全文。
打分前先过滤中文高频词元（`df/N > 8%`，如 用户/域名/发布/英文；语料 <20 条不启用），并要求至少 2 个有效词元命中；只命中 1 个时仅放行 ASCII 专名（`idf ≥ 3.8`，如 staging/tauri）。ASCII 整词豁免高频闸门——npm/2fa 这类技术标识符出现再多也仍有区分度。
`LIVING_MEMORY_RECALL=0` 关闭；`LIVING_MEMORY_RECALL_MAX_ROWS` 限制参与打分的行数。
零命中的 `source=entries` 查询会追加到 `miss.log`（保留 200 行），`LIVING_MEMORY_MISS_LOG=0` 关闭。

## 推断转正（口径 B）

### 两道路径

| 路径 | 触发 | 结果 |
|---|---|---|
| **置信度直达**（默认开） | `basis=inference` 且 `confidence ≥ 0.85`（`LIVING_MEMORY_AUTO_FACT`），`kind ≠ relation`，`action_impact ≠ needs-confirm` | 直接写 `status=confirmed`，回包注明「已按事实处理」；`/memory` 面板不改，仍可人工 supersede/expire 干预 |
| **证据累积转正**（默认开） | `evidence` 覆盖 ≥3 天且复合分 ≥0.80（`LIVING_MEMORY_AUTO_FACT_DAYS` / `_SCORE`） | 直接写 `status=confirmed`；`LIVING_MEMORY_AUTO_FACT_EVIDENCE=0` 退回「只标可转正、需 confirm」 |
| **降权** | 低于门槛，或属 relation / needs-confirm | 留在「推断·弱」档，只作弱参考，不参与按事实的决策 |

也就是说：**无人工干预时，高置信推断会直接影响后续决策；低置信推断只出现在简报的弱参考档。**

推断条目（`status=inference`）的 frontmatter 带 `confidence`（抽取模型自评 0–1）与 `evidence`（JSON 数组，每条 `{at, kind, id, note}`，最多 20 条）。

**证据累积**（自动）：同一事实再次出现时不新建条目，只给该活动条目追加证据（对 `confirmed` / `explicit` / `event` / `inference` 任意活动状态都记，`superseded` / `expired` 不记）——`remember` 重复写入记 `repeat`（同一天同一来源去重）、用户原话重述记 `restate`、抽取器再次命中记 `repeat`。`inference` 条目上的证据供自动转正使用，所有活动条目的证据都供 `promote_scan` 与 `auto-fact` 使用。

**复合分**（`living_memory_update action=promote_scan`，只读）：

```
score = confidence × 0.40        # 自评最多 40%
      + min(复现天数, 3)/3 × 0.50   # 3 次独立复现拿满 50%
      + 0.30 (存在 restate)         # 用户原话重述
      - 0.25 (kind ∈ relation/decision/outcome)
      - 0.20 (subject 或正文含「可能/大概/待定/估计…」)
```

**门槛（三条同时满足）**：`score ≥ 0.80`、独立证据 ≥2（按「日期+来源」去重）、`kind ≠ relation` 且 `action_impact ≠ needs-confirm`。越过门槛只标「可转正」，**转正仍需 `confirm`**。实测：自评 0.9 无证据 = 0.36；自评 0.8 + 2 源复现 + 1 次原话重述 = 0.81。

## 画像与归纳（三个旋钮）

`profile.md` 是唯一「跨条目归纳」的地方：统计块机械生成，五节正文人写。三件事按需打开：

1. **画像进简报**（默认关）：`LIVING_MEMORY_PROFILE_BRIEF=1` 或 `touch ~/.pi/agent/memory/profile-brief.on`，把「三、对外口径」「四、沟通与协作习惯」压成一行（≤200 字，`暂无` 占位、引用块、markdown 装饰与证据 id 括号自动剔除）附在简报末尾。前提是这两节写的是**通用风格结论**，不是项目特例。

**已经把真库改成「可注入」形态**（2026-11-16）：`profile.md` 的「三」「四」两节重写为 9 句短口径（193 字），项目细节（公司主体、地址双写、PDF 版式、英语描述模板、纠正史、内容站口味）移到新增的「六、对外材料细节（不进简报）」；`profile-brief.on` 已创建，下个会话起简报末尾会带一行 `· 画像：…`。

2. **月度归纳**：`living_memory_update action=style_scan match=30` 列出窗口内的偏好/纠正/雷区（带证据 id），供你和 agent 归纳成画像候选；每次运行写 `profile-style.last`，超过 30 天未跑时开屏提示一次。
3. **雷区优先**：简报全局档按负面偏好排序（`不要/别把/禁止/不得/避免/切勿`、英文 `never/don't/avoid`），命中的条目加 `[雷区]` 前缀——「别做 X」不会因为条目变多被普通偏好挤掉。

## 测试

```bash
bun tests/run.ts            # 全部（114 用例 / 724 断言，约 5s）
bun tests/run.ts --only brief
bun tests/run.ts --list
```

每个用例一个临时 `HOME` + 独立子进程（扩展在加载期定 `$HOME/.pi/agent/memory`，不隔离就会写到真库）。被测件默认取包内 `extensions/living-memory.ts`；`LIVING_MEMORY_SRC=/path/to/x.ts` 可指向开发副本。依赖通过 `tests/under-test/node_modules` 软链到最新 pi 安装目录解析。


## 升级与回滚

```bash
pi update --extensions           # 按 settings 里写明的 spec 重新解析
pi install git:github.com/robert-zz/pi-living-memory@v0.1.14   # 退回旧 tag
```

包升级只换代码，`~/.pi/agent/memory` 原样保留；`/reload` 即可生效。

## 数据安全承诺

- **过期不等于删除**：失效条目进 `expired/`、每次写入留 `recovery/` 快照，都靠轮转清理而非直接删；误删可 `restore`。
- **推断有闸门**：`kind=relation` 与 `action_impact=needs-confirm` 永不自动转事实，只能人工 `confirm`。
- **派生索引可重建**：`index.json` 等三份索引删掉不丢数据，绝不作为事实源。

## 深入文档

- [使用说明](https://github.com/robert-zz/pi-living-memory/blob/main/docs/guide.md)：记什么 / 怎么查 / 怎么清
- [架构与数据流](https://github.com/robert-zz/pi-living-memory/blob/main/docs/architecture.md)：架构图、时序图、状态机
- [开发轨与设计约束](https://github.com/robert-zz/pi-living-memory/blob/main/docs/development.md)：模块结构、jiti 的坑、改代码前必读的六条约束
- [发布到 npm](https://github.com/robert-zz/pi-living-memory/blob/main/docs/publishing.md)：维护者向，含 2FA 与 staged publishing 全流程
- [演进路线](https://github.com/robert-zz/pi-living-memory/blob/main/docs/roadmap.md)
