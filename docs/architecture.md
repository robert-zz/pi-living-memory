# 架构与数据流

四张图：整体架构、写入时序、启动时序、简报装配，加上条目状态机与抽取流水线。

配图为 `img/` 下的 AI 插画版（`gpt-image-2.6-sunburst` 生成，白底，WebP q88，最长边 1200）：

| # | 图 | 图片 |
|---|---|---|
| 1 | 整体架构 | [01-architecture-ai.webp](img/01-architecture-ai.webp) |
| 2 | 写入时序 `remember` | [02-seq-remember-ai.webp](img/02-seq-remember-ai.webp) |
| 3 | 启动时序 `session_start` | [03-seq-session-ai.webp](img/03-seq-session-ai.webp) |
| 4 | 简报装配流程 | [04-flow-brief-ai.webp](img/04-flow-brief-ai.webp) |
| 5 | 条目状态机 | [05-state-machine-ai.webp](img/05-state-machine-ai.webp) |
| 6 | 抽取流水线 | [06-flow-extraction-ai.webp](img/06-flow-extraction-ai.webp) |
| 7 | 演进路线 | [07-roadmap-ai.webp](img/07-roadmap-ai.webp) |

下文各节的 `mermaid` 代码块是与代码同步的**结构源**（节点与边可直接改）；`mermaid/*.mmd` 是同一份源码的独立文件，需要矢量版时用任意 mermaid 渲染器重新出图。


## 1. 架构图

```mermaid
flowchart TB
  subgraph HOST["pi 宿主"]
    LOOP[agent loop]
    TOOLS[tool registry]
    CMD[slash commands]
  end

  subgraph EXT["pi-living-memory 扩展（单文件 2913 行）"]
    direction TB
    subgraph IFACE["接口层"]
      T1[remember]
      T2[living_memory]
      T3[living_memory_update]
      C1["/memory<br/>review · pending · todo · profile · on/off"]
      H1["钩子<br/>session_start · before_agent_start<br/>agent_end · agent_settled<br/>session_before_compact · session_shutdown"]
    end
    subgraph CORE["核心层"]
      W[写入<br/>writeEntry · writeAtomic<br/>withFileLockSync]
      R[读取<br/>findEntry · findConflicting<br/>listEntries · matchesQuery]
      G[治理<br/>confirm · supersede · renew · expire<br/>delete · restore · purge · archive]
      D[三文档面<br/>todo ops · summary ops · profile]
      X[抽取器<br/>runExtraction · 过滤 · 防重]
      BR[简报装配<br/>buildBrief · 分档预算]
    end
    subgraph CACHE["派生索引"]
      I1[index.json]
      I2[summary-index.json]
      I3[todo-index.json]
    end
  end

  subgraph STORE["STORE（默认 ~/.pi/agent/memory，LIVING_MEMORY_STORE 可改；纯文本，可 cp -r 备份）"]
    E[entries/*.md]
    EX[expired/]
    SM[summary.md · summary-archive.md]
    TD[todo.md · todo-archive.md]
    PF[profile.md]
    RC[recovery/]
    AL[activity.log]
    UG["usage.log<br/>recall <id>…"]
    XF[extract-failures.jsonl]
    XG[extract-gates.jsonl]
    EP["episodes/YYYY/MM/*.jsonl.gz<br/>只读会话转录 + meta.json"]
    EI[episode-index.json]
    AR[archive/<br/>旧 MEMORY · SCRATCHPAD · daily]
  end

  QMD[qmd 只读检索<br/>外部可执行]

  LOOP --> H1
  TOOLS --> T1 & T2 & T3
  CMD --> C1
  T1 --> W
  T2 --> R
  T3 --> G & D
  H1 --> BR & X & G
  W --> E
  W --> RC
  W --> AL
  R --> E
  R -->|有 query| SM & TD
  R -->|无 query| CACHE
  BR --> CACHE
  G --> EX & SM & TD
  D --> SM & TD & PF & I2 & I3
  X --> E & XF
  H1 -->|agent_end / agent_settled / session_shutdown| EP
  EP --> EI
  T2 -->|source=episodes| EP
  CACHE --> E & SM & TD
  AR --> QMD
  T2 -->|source=archive| QMD
```

要点：**简报只读三个索引**（token 成本与库规模脱钩），**正文只在需要时读**（详情、查重候选用、关键词命中）。索引都带戳（`目录 mtime+文件数` 或 `文件 mtime+size`），一旦失配就重建，所以永远可以放心删。

**情景记忆模块 `extensions/src/episodes.ts`**（L3，只依赖 `paths` / `config` / `text`，不 import 扩展壳、不 import `stores/`）：`agent_end` 暂存消息 → `agent_settled` / `session_shutdown` 增量追加 gzip JSONL；`meta.json` 记录 `cwd` / `updated_at` / `lines`；`pruneEpisodes` 按 `updated_at` 物理删除过期会话；`searchEpisodes` 懒建 `episode-index.json`（v=1，文件集合/mtime 失配整表重建）并做 BM25 片段检索。转录不进条目库、简报与导入/导出 bundle。

**时间口径**：条目 id（`YYYYMMDD-HHMMSS-xxxx`）与所有 `YYYY-MM-DD` 日期（`review_after` / `expires_at` / todo 的 `done:` 戳 / summary 归档戳）一律**本地日**——UTC 串在本地 00:00–08:00 会写成昨天；完整 ISO 时间戳（`obtained_at` / `confirmed_at` / `activity.log` / `usage.log`）仍是 UTC 时刻。

例外是**月度桶**：`activity-YYYY-MM.log` / `usage-YYYY-MM.log` 轮转文件名与 `purge_expired` 的过期月度分桶（`expired/index-YYYY-MM.md`）仍按 **UTC 月**切分，跨月午夜前后可能落到相邻月份桶里，属可接受（只影响归档文件归月，不影响条目日期语义）。

## 2. 写入时序：一次 `remember`

```mermaid
sequenceDiagram
  autonumber
  participant M as 模型
  participant T as remember 工具
  participant Lock as withFileLockSync
  participant FS as ~/.pi/agent/memory
  participant Idx as index.json

  M->>T: kind · subject · text · basis · source · scope
  T->>T: 校验必填与 basis=inference 的 confidence
  alt /memory off（paused 标记存在）
    T-->>M: 拒写：写入已暂停
  else 正常
    T->>Idx: 读索引，筛同 kind+subject 的活动行
    T->>FS: 只读这几条候选的正文（不全库扫描）
    T->>T: bodySimilar 判是否同一条事实
    alt 已存在同 subject+kind 的活动条目
      T-->>M: 拒绝：已有同 subject 的活动条目 id=…，请用 supersede
    else 无冲突
      T->>Lock: 建 entries.lock（O_EXCL）
      T->>FS: 落 recovery/<ts>-<subject>.json 快照
      T->>FS: 原子写 entries/id.md（tmp + rename）
      T->>Idx: upsertIndexRow → flushIndex(重取 dirStamp)
      T->>FS: activity.log 追加 remember 一行
      T->>Lock: 释放
      T-->>M: 已记入长期记忆 id=…（status=…）
    end
  end
```

`supersede` 走同一把锁：旧条目 `status=superseded` + 正文追加「被 <新id> 取代」，新条目写入，索引两行一起更新，链不会断。

## 3. 启动时序：`session_start`

```mermaid
sequenceDiagram
  autonumber
  participant S as session_start
  participant T as autoTriage(A 档)
  participant RC as recovery
  participant Idx as 三个索引
  participant P as profile.md
  participant UI as ctx.ui

  Note over S: 日闸：autopilot-day 戳 == 今天 则整段跳过<br/>戳在这段末尾才写（中途抛异常 → 下个会话重试）
  S->>T: 只取 status=inference 的活动条目（上限 5 条）
  Note over T: A1 已被更新的版本取代 / A2 自指或过程性 → expire
  T-->>UI: notify「自动清理 N 条」（有动作才提示）
  S->>RC: rotateRecovery(180 天)，仅在有到期快照时动手
  S->>S: autoExpireDue(10)（到期满 30 天 + 无硬期限 + 非 relation/needs-confirm + 近 90 天零召回 + usage.log 覆盖 ≥30 天）
  S-->>UI: notify「自动过期 N 条（可 restore 还原）」（有动作才提示）
  S->>S: autoRenewAlive(20)（usage.log 信号 ≥7 天才动作）
  S-->>UI: notify「自动续期 N 条」（有动作才提示）
  S->>Idx: purgeCandidates(30) · todoIndex().done · dueRows() · summaryIndex().length
  S->>S: recentExtractFailures(24)
  alt 有可提示项（LIVING_MEMORY_START_HINTS 默认开启，=0 关闭；文案按 LANG 自动中英）
    S-->>UI: 「过期 N 条可归档 · 已完成 N 项可归档 · 待办 7 日内到期 · 抽取失败 N 次 · summary 节数超限 · 上次备份 ≥7 天」
  end
  S->>P: refreshProfile(false)（幂等，无变化不写盘）
  S->>UI: refreshWidget（常驻面板：「长期记忆：N 条到期待复核 · M 条推断待确认」；受 startHints 控制，默认开启，=0 时清空）
```

开屏提示与常驻 widget 的文案按 `LANG`/`LC_ALL`/`LC_MESSAGES` 自动中英切换（以 `en` 开头为英文，默认中文逐字不变），`LIVING_MEMORY_LANG=zh|en` 可强制指定；`LIVING_MEMORY_START_HINTS` 仍只控制显示开关。

### 自动治理（autopilot）：每个本地日一次，三档动作

`session_start` 里除提示外的写动作整体被 `autopilot-day` 戳闸住：戳文件内容等于 `clock.today()` 就跳过，跑完整段才落戳（中途抛异常则不落，下个会话重试）。三档动作按顺序：

1. **过期**（`autoExpireDue(10, false)`）：候选必须**全部满足**——活动条目、`review_after` 到期满 `LIVING_MEMORY_AUTO_EXPIRE_DAYS`（默认 30）天、`expires_at` 为空、非 `relation` 且 `action_impact ≠ needs-confirm`、近 90 天**零**召回使用（`usedTimesBatch` 一次批量读）、且 `usage.log` 覆盖满 `AUTO_EXPIRE_MIN_SIGNAL_DAYS`（30）天——**使用信号覆盖不足 30 天时整体不自动过期**（冷启动防误清；`usage.log` 轮转后 30 天内同样保守暂停）。单轮上限 10 条，超出留到下次，最老的先清。走 `opExpire`：写 `status=expired` → 搬进 `expired/` → 记 `expire … note=auto-expire due=30d` 与 `auto-expire n=N grace=30`，**不做物理删除**，`restore` 可还原。
2. **续期**（`autoRenewAlive(20, false)`）：已到期且近 90 天至少 2 个不同日期被召回使用 → 只把 `review_after` 延长 30 天（`auto-renew n=N days=30 signal=D`）。
3. **机械清理**（`autoTriage("session_start")`，默认开）：只 expire 未治理推断里的自指 / 过程性 / 被更晚条目取代的旧版本。

`grace` 是「已到期但未满宽限期」的活动条目数，只用于通知文案，不写盘。`LIVING_MEMORY_AUTO_EXPIRE=0` 整体关掉第 1 档，`LIVING_MEMORY_AUTO_TRIAGE=0` 关掉第 3 档。

**红线**：不自动 `confirm`；不对 `relation` / `action_impact=needs-confirm` 做任何自动处理；不自动改正文；有硬 `expires_at` 的条目永远由人决定；过期只搬文件、可 `restore` 还原。recovery 轮转与只读提示（`startHints`）不在日闸内，每次开屏照常。

设计原则：**启动只提示、不改数据**（唯一例外是上面三档自动治理与 recovery 轮转，全部记 `activity.log`）。搬文件必须是显式命令。

## 4. 每轮简报装配：`before_agent_start`

```mermaid
flowchart LR
  A[before_agent_start] --> B{LIVING_MEMORY_BRIEF=0?}
  B -->|是| Z[不注入]
  B -->|否| C[读 index.json<br/>summary-index<br/>todo-index]
  C --> D[读 todo.md 摘要<br/>命中缓存则 0 次读盘]
  D --> E[分流<br/>到期 / 项目 / 待确认 / 全局]
  E --> F{逐档取数<br/>5 · 8 · 4 · 5}
  F --> G{累计 ≤ 2400 字符<br/>单行 ≤ 130 字符?}
  G -->|超出| H[计数 dropped，进页脚]
  G -->|未超| I[拼行]
  H --> I
  I --> U["usage.log: recall <id>…<br/>只写不读（简报文本不依赖）<br/>due:true 的到期建议基于该信号"]
  I --> J[页脚：活动 N · 到期 N · 待确认 N<br/>简报 M/T（N 条未显示）· 待办 N 项<br/>注入 N 字符 · 召回 N 条]
  J --> K[追加到 systemPrompt]
```

## 5. 条目状态机

```mermaid
stateDiagram-v2
  [*] --> explicit: remember basis=explicit
  [*] --> event: remember basis=event
  [*] --> inference: remember basis=inference<br/>或抽取器写入
  inference --> confirmed: confirm（用户点头）
  inference --> expired: autoTriage A 档<br/>（自指/过程性/被取代）
  explicit --> superseded: supersede
  event --> superseded: supersede
  confirmed --> superseded: supersede
  explicit --> expired: expire / 到期满 30 天且近 90 天未召回（自动）
  confirmed --> expired: expire / 到期满 30 天且近 90 天未召回（自动）
  expired --> explicit: restore / renew（复活）
  expired --> [*]: purge_expired（≥30 天，移出热库）
  superseded --> [*]: 保留在链上，只读
```

`status` 落在活动集合（`ACTIVE = explicit · event · inference · confirmed`）之外的条目才不进简报；`expired` 目录是**归档而非销毁**。

## 6. 抽取流水线

```mermaid
flowchart TD
  A[agent_end<br/>暂存本轮消息] --> B[agent_settled]
  B --> C{aborted? paused? EXTRACT=0?}
  C -->|是| Z[跳过]
  C -->|否| D[conversationText 拼正文]
  D --> E{有 apiKey 与模型?}
  E -->|否| Z2[记 activity.log：skipped]
  E -->|是| F[complete：抽取提示词<br/>准入五类 / 禁入清单 / 最多 3 条<br/>带 x-opencode-session 路由头]
  F --> R{stopReason=error<br/>或 errorMessage?}
  R -->|是| XFR[extract-failures.jsonl<br/>request-failed + 模型错误信息]
  R -->|否| G{20s 超时?}
  G -->|超时| Z3[放弃本次]
  G -->|正常| H{解析 JSON 数组}
  H -->|empty-response / no-json / parse-failed| XF[extract-failures.jsonl<br/>empty-response 无文本<br/>no-json / parse-failed 留原文片段]
  H -->|成功| I[normalizeExtractionItems<br/>缺失字段 / 自指 subject 过滤]
  I --> J{applyExtractionGate<br/>引文溯源 + 结构性垃圾}
  J -->|unverified / noise| XG[extract-gates.jsonl<br/>enforce 拦下 · shadow 只记]
  J -->|通过| K[findConflicting 去重]
  K --> L[writeEntry status=inference]
  L --> M[activity.log: auto-extract created]
```

请求带 `x-opencode-session` 路由头（取自 `ctx.sessionManager.getSessionId()`，缺省回落进程级随机 id `FALLBACK_SESSION_ID`），opencode.ai 网关缺这个头会回 `400 MissingSessionID`。

模型调用失败（`stopReason=error` 或非空 `errorMessage`，如 `400 MissingSessionID`）记为 `request-failed` 并把模型错误信息写进台账 detail，不再落到解析阶段误记为 `empty-response`；`empty-response` 只表示模型正常回包但没有 text 块。

`session_before_compact` 会再触发一次同样的流水线——对话将被摘要化之前，先把还没落库的候选捞出来，防压缩丢失。

冲突分流（`findConflicting` 命中活动条目）对任意活动状态（`confirmed` / `explicit` / `event` / `inference`）记一次复现/重述证据（`appendEvidence`，`repeat` / `restate`），供 `promote_scan` 与 `auto-fact` 使用；`superseded` / `expired` 不记。

`source=extract` 的近 30 天产出统计不读 `activity.log`：直接从 `entries/` + `expired/` 条目磁盘现算（日志会轮转，删除的条目不计）。

## 7. 为什么不直接用数据库

| 选择 | 原因 |
|---|---|
| 每条事实一个 `.md` 文件 | diff 可读、`git` 友好、`grep` 秒查、单条损坏不影响全库 |
| 三个 JSON 索引 | 只是缓存，能删能重建，不进 git 也不怕丢 |
| 不做向量库 | 语义召回对「事实型记忆」收益有限；关键词 + 元数据足够，且没有模型依赖 |
| qmd 只读外挂 | 冷数据（旧 MEMORY/daily）不值得日常加载，需要时用外部检索器召回 |
| 库根可配（`LIVING_MEMORY_STORE`） | 纯文本仍是唯一事实源，换目录即可多库隔离/迁移/测试；备份目录在库外（默认 `~/.pi/agent/memory-backups`，自定义库 `<STORE 父目录>/<STORE 名>-backups`，`LIVING_MEMORY_BACKUP_DIR` 可覆盖）；导出/导入走单文件 JSONL bundle（`extensions/src/portability.ts`，派生索引不导，导入后按目录戳重建；冲突只记 `import-conflicts.jsonl` 待人工） |
| 会话转录独立归档（`extensions/src/episodes.ts`） | 原始会话是过程证据而非事实：gzip JSONL 只读副本、默认开 90 天保留、独立派生索引 `episode-index.json`，不进 `entries/` 与简报，不调模型，`LIVING_MEMORY_EPISODE_DAYS=0` 可关闭 |
