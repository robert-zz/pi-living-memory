# 演进路线

> 当前版本：**0.4.1（2026-12-28）**。版本号表示规划顺序，不是日期承诺；后续能力以实测收益触发。

原则：**先稳住读路径的成本，再度量检索质量，最后按失败类型增加能力**。任何新增能力都必须满足四件事——不涨简报体积、不破坏「派生索引可重建」、不引入自动改写用户事实的路径、不用基础设施代替质量证据。

```mermaid
flowchart LR
  V010["v0.1.x<br/>核心闭环 · 可用性"] --> V020["v0.2.0–0.2.1<br/>模块化 · BM25 召回 · 已发布"]
  V020 --> V02X["v0.2.x<br/>召回基准 · 工程补齐"]
  V02X --> V030["v0.3<br/>抽取硬闸 · 召回基准"]
  V030 --> V040["v0.4<br/>按基准选择检索增强"]
  V040 --> V100["v1.0<br/>稳定契约 · 迁移工具"]
```

## 当前基线（0.1.0–0.4.1，已完成）

| 能力 | 状态 |
|---|---|
| 条目生命周期（kind/status/basis/scope/expiry/supersede 链） | ✅ |
| 三个文档面（summary / todo / profile）+ 各自归档 | ✅ |
| 检索面（含 lint / routing / expired / archive / extract / recall） | ✅ |
| 派生索引（简报与查重不读正文；索引可删除重建） | ✅ |
| BM25 按本轮提问召回，最多补 3 条，不读正文打分 | ✅ |
| 跨进程锁 + 原子写 + recovery + activity.log | ✅ |
| 抽取器、自指/过程性过滤、失败台账、证据累积 | ✅ |
| 抽取硬闸（引文溯源 + 结构性垃圾；`enforce` / `shadow` 两档） | ✅ `applyExtractionGate` |
| 高置信与证据驱动自动转正；relation / needs-confirm 永久排除 | ✅ |
| 模块化拆分，依赖单向无环，模块顶层零 IO | ✅ |
| npm 发布、GitHub Actions、包内 docs | ✅ |
| 情景记忆回放 `benchmarks/run.ts --episodes`；活动条目全状态证据累积；多值 scope 含 `global`；相邻重叠 bigram 只计一次 | ✅ |
| 回归测试 116 用例 / 739 断言 | ✅ |

## v0.2.x — 召回质量基线与工程补齐

### 1. 真实召回基准（已完成）

建立 50–100 个来自真实使用的问题，至少覆盖：

- 精确事实：配置值、参数、命令、错误码；
- 当前状态：现在采用什么方案；
- 历史变化：以前是什么、何时改变；
- 项目隔离：同一问题在不同 scope 的答案；
- 否定约束：禁止事项与授权边界；
- 无答案拒答：库中不存在时必须明确无记录。

每次检索改动记录 `Recall@K`、答案正确率、检索耗时、读盘字节数、注入字符/token 数。该基准与行为测试分工：**行为测试证明实现未变，召回基准证明答案找得准。**

**落地（已完成）**：`benchmarks/questions.jsonl` 65 题（覆盖上述六类）· `benchmarks/baseline.json` 200 候选 · Recall@3 0.7556 / Recall@5 0.7556 / MRR@3 0.7148；`benchmarks/run.ts` 输出 Recall@K、MRR@3、拒答准确率、检索耗时、读盘字节与注入字符，并以 Recall@3 相对基线退化 ≥5%、拒答相对基线 −5pp 作门禁。

**提取质量另建金标准（已完成）**：从脱敏真实会话整理「应记 / 不应记 / 应 supersede / 应 expire」样本，记录准确率、自指或过程性噪声率、重复率与待确认占比。先将抽取决策整理为**不依赖 pi 事件回调的纯函数**，事件层只负责提供文本与调度；该基准同时服务「按 scope 定制抽取策略」（见「下一版本（未发布）」），跨 harness 不是前置目标。落地：`benchmarks/extract-gold.jsonl` 37 案 + `bun benchmarks/run.ts --extract` 回放（解析 / 归一 / 硬闸 / 冲突 / 配额，不联网、报告型、不进发布门禁）。

### 2. 质量与成本可观测

- **近 30 天抽取产出统计（已完成）**：`source=extract` 从 `entries/` + `expired/` 磁盘现算「抽取 N 条 · 已确认 M 条（含 auto-fact） · 已过期 K 条 · 被改写 J 条」，用于判断抽取提示词是否退化；删除的条目不计，不读会轮转的 `activity.log`。
- `miss.log` 增加按“精确词缺失 / 换措辞 / 时间歧义 / 实体关联”的人工归类流程，作为 v0.4 的触发证据。
- **brief 页脚注入字符与召回条数（已完成）**：页脚追加「注入 N 字符 · 召回 N 条」，注入字符按简报表本体计算（不含这两项统计自身），召回条数只计真正通过预算进入简报的命中。
- **到期条目按召回使用自动续期（已完成）**：召回命中真进了简报时追加一行 `usage.log`（`recall <id> …`，当天同一 id 只记一次，不写条目、不动索引、不碰条目的 `evidence`）；`session_start` 对「已到期 + 近 90 天至少 2 个不同日期被召回使用」的活动条目续期 30 天并记 `auto-renew n=N days=30 signal=D`。自动化边界：**只自动续期，不自动 `expire`、不自动 `confirm`**，`relation` / `needs-confirm` 的语义判断永远留给人；`usage.log` 覆盖不足 7 天时整体不动作，避免在冷启动的空数据上乱判。（该边界由下一条的「到期条目自动过期」收窄放开：只有满 30 天且近 90 天零召回的条目才会被自动 expire，仍不碰 `relation` / `needs-confirm`，仍可 `restore`。）
- **到期条目自动过期（已完成）**：`session_start` 对「活动 + `review_after` 到期满 30 天 + 无 `expires_at` 硬期限 + 非 `relation` / `needs-confirm` + 近 90 天零召回使用」的条目自动 `expire`（单轮上限 10 条，最老先清），移进 `expired/` 并记 `expire … note=auto-expire due=30d` 与 `auto-expire n=N grace=30`，`restore` 可还原；开屏 widget 上「N 条到期待复核」终于有了自动出口。同一版把自动治理收成**每个本地日一次**（`autopilot-day` 戳），并把 `LIVING_MEMORY_AUTO_TRIAGE` 默认改为开。
- **到期条目给建议动作与理由（已完成）**：`living_memory due=true` 在每条到期项后追加一行「建议 renew / 建议 expire / 需人工确认 + 理由」，汇总行给分档计数；判定顺序是「信号门槛 → 关系/需确认类 → 近 90 天召回 ≥2 天 → 有引文溯源 → 同 kind+subject 冲突 → 其余」。`usage.log` 与批量读盘各一次（`usedTimesBatch`），空结果时提示「另有 N 条 7 日内到期」。自动化边界：**建议只是建议**，`expire` / `confirm` / `supersede` 仍需人执行；信号不足 7 天只给「需人工确认」，`relation` 与 `needs-confirm` 永不自动排。
- 按轮成本曲线：把固定简报与召回补充分开记录注入字符数、估算 token 和条数，形成可复盘成本曲线；观测数据写独立日志，不转成记忆条目，也不因记账增加简报体积。

### 3. 工程项

- **`backup` 动作（已完成）**：`living_memory_update action=backup keep=5`（`keep` 1–20，默认 5），把整个 `memory/` 打成 `tar.gz` 放 `~/.pi/agent/memory-backups/`；轮转由纯函数 `selectBackupRotation(names, keep)` 决定，只清理同前缀 `memory-*.tar.gz` 的第 `keep` 份之后旧备份；
- **开屏备份提醒（已完成）**：最近一次合法备份 ≥7 天时，`session_start` 提示「上次备份 N 天前」；按 `mtime` 计算（文件名时间戳是本地墙钟），非法文件名不参与，不自动触发备份；
- **`profile.md` 半自动草稿**：只生成「候选结论 + 证据 id」到 `profile-draft.md`，绝不直接改写 profile.md。
- **可选 `harness` 来源字段**：新条目默认 `pi`，仅用于审计与将来迁移；不进简报、不参与排序，旧条目不批量回填；不因此开始 Codex / Claude / OpenCode 适配。

## v0.3 — 抽取硬闸（已发布 2026-11-26）

> 时间感知、按 scope 定制抽取与时间类基准未随本版发布，见「下一版本（未发布）」。

### 1. 抽取硬闸（已完成）

- 候选必须附用户原话逐字引文：引文溯源是唯一强闸（`unverified`）；引文验过后正文只拦结构性垃圾（40 位 commit hash / 代码围栏 → `noise`），命令、路径、任务书词等主题 token 一律放行。过程自述不再单独判定，引文验过即按事实放行、对不上则走 `unverified`；纯函数 `applyExtractionGate`（`extensions/src/extract.ts`）在归一之后、落库决策之前生效，手工 `remember` 不走闸；
- 两档模式：默认 `enforce` 拦下并记账；`LIVING_MEMORY_EXTRACT_GATE=0` 进入 `shadow`（照记台账、候选照常落库，用于上线前评估误杀率）。配置读取在 `extensions/src/config.ts` 的 `Config.extractGate`；
- 被闸台账 `extract-gates.jsonl`（最近 200 条）+ `source=extract` 近 7 天被闸条数、enforce/shadow 分布、原因分布与最近 5 条正文摘要（`gateHealthText`）；
- `activity.log` 两行观测：插件加载 `loaded version=… reason=… gate=enforce|shadow`（`extensions/living-memory.ts`），每次抽取 `auto-extract gates mode=… accepted=… gated=… (trigger)`（`gateActivityLine`，gated=0 也落）。

### 2. 召回与抽取基准（已完成）

- `benchmarks/questions.jsonl` 65 题真实召回基准，`benchmarks/baseline.json` 200 候选，Recall@3 0.7556 / Recall@5 0.7556 / MRR@3 0.7148；
- 门禁（`benchmarks/run.ts`）：Recall@3 相对基线退化 ≥5%（`GATE_RELATIVE_DROP`）与拒答相对基线 −5pp（`GATE_REFUSAL_DROP`）阻断；`--update-baseline` 重录基线；
- 抽取决策回放：`benchmarks/extract-gold.jsonl` 37 案，`bun benchmarks/run.ts --extract` 只测解析、归一、硬闸、冲突与配额，不联网，报告型，不进发布门禁。
- 线上无被闸样本时，用 `bun benchmarks/run.ts --extract` 的离线回放给出误杀率与闸期望不符两项报告型指标，作为调紧/放松硬闸的判据。

## 下一版本（未发布）

### 1. 时间感知（设计待定，需先由基准证明收益）

现有 `obtained_at / expires_at / review_after` 继续描述系统记录与治理周期；新增**可选**字段：

```yaml
obtained_at: 2026-11-19   # 已有：系统何时记录，承担 recorded_at 职责
valid_from: 2026-11-01    # 事实何时开始成立
valid_to: 2026-11-15      # 事实何时停止成立
event_at: 2026-11-10      # 事件实际发生时间
```

规则：

- 老条目缺字段表示“未知”，**不批量猜测回填**；
- “现在/目前”优先当前有效事实，“以前/去年”允许召回历史版本；
- `superseded` 链继续承担版本历史，历史条目不因时间增强而自动物理删除；
- 只有显式纠正、失效等治理动作设置相应有效边界，抽取器不得自动改写历史；
- 简报默认只看当前有效事实，时间字段不增加固定简报体积。

### 2. 按 scope 定制抽取策略（未交付）

- `global`：稳定偏好、通用约束、长期决策；
- `project:*`：架构决策、验收命令、发布结果；
- 隐私敏感范围：禁止自动抽取；
- agent 产生的 outcome：必须附工具结果、文件变化或可核验事件，不能只凭回复文本记为完成。

### 3. 时间类基准（未交付，依赖第 1 项）

在召回问题集中加入“现在 / 以前 / 首次提到 / 已经完成 / 计划但未做”等题目，验证时间字段确实改善答案，而不是只增加元数据。

### 4. 情景记忆（会话转录归档与按需检索）（已交付 v1，设计见 docs/design/episodic-memory.md）

- **v1 已交付（0.4.0）**：会话转录按**只读副本**归档到 `<STORE>/episodes/YYYY/MM/<sessionId>.jsonl.gz`（每行 `{ts, role, text}`，仅 user/assistant 文本、单条 2000 字符截断，单会话解压后 2 MB 轮转，同目录 `meta.json`），保留期到期自动物理删除；`living_memory source=episodes query=… days=? limit=?` 按需 BM25 检索会话原文片段（`YYYY-MM-DD <session 前 8 位> <≤120 字片段>`，派生索引 `episode-index.json` 懒建可重建）；`LIVING_MEMORY_EPISODE_DAYS`（默认 90，`0` 关闭）与 `action=episode_prune dry_run=true|false days=N`；`session_start` 日闸内自动 prune。
- **0.4.1 补强（已完成）**：新增 `bun benchmarks/run.ts --episodes` 情景记忆回放（`benchmarks/episodes-gold.jsonl` 7 案：5 可答 + 2 absent，报告型、不联网不调模型、不进发布门禁，结果 `PASS 情景记忆 7/7`）；`remember` 查重命中与抽取 conflict 路径对任意活动状态累积证据（显式重述记 `restate`、同事实重复/抽取再次命中记 `repeat`，`superseded`/`expired` 不记）。
- 边界：转录不是事实源——不进 `entries/`、不参与 `lint`/`todo`/`summary`/`brief`，永不自动转成条目，不能被 `confirm`/`expire`；不进简报、不占注入预算（brief 注入字符不得增加）；零新依赖（Node 内置 `zlib`/`fs`）、零网络、不调模型；不做语义向量、不做图谱、不做自动事实化。
- 验收：`bun tests/run.ts` 全绿（含 6 个 episodes 用例）、`bun benchmarks/run.ts` 的 Recall@3 与 brief 注入字符不退化；捕获失败只记 `activity.log` 一行，不影响主流程。
- **v2（未做，待 v1 实测后再定）**：索引增量持久化（按文件 mtime 只重算变更文件）、同一会话 `-2`/`-3` 片段检索结果合并去重、`source=episodes` 显式 `scope` 过滤参数、可选本机脱敏钩子；仍然不做向量、图谱、自动事实化、跨 harness。
- 设计：[docs/design/episodic-memory.md](design/episodic-memory.md)。

### 5. 存储可配与导入/导出（已完成，设计见 docs/design/store-portability.md）

- 目标：`LIVING_MEMORY_STORE` 把库根从硬编码 `~/.pi/agent/memory` 改为可配（所有派生路径、episodes、autopilot-day 与备份目录随 `STORE` 走，`TEST_HOME` 优先于它）；`living_memory_update action=export file=<path> [include_expired=false] [include_superseded=false]` 写单文件 JSONL bundle，`action=import file=<path> [dry_run=true]` 默认先出「新增 N / 跳过既有 M / 冲突 K」计划再写入。
- `LIVING_MEMORY_STORE`：数据目录可配，支持多库隔离、迁移和测试。先统一路径访问并保留现有文件存储实现；**不提前抽象 SQLite/Postgres 多后端**，纯文本仍是事实源。它是可移植性能力，**不再是 npm 发布前置条件**；备份目录规则：默认库保持 `~/.pi/agent/memory-backups`，自定义库取 `<STORE 父目录>/<STORE 名>-backups`，并可用 `LIVING_MEMORY_BACKUP_DIR` 覆盖。
- 导入/合并：`living_memory_update action=import file=...`，按 `id` 去重（同 id 同 body 跳过；同 id 不同 body 记冲突写 `lint` 待人工，不覆盖），`superseded` 链按 `obtained_at` 取最新（`superseded_by` 指向本地不存在的 id 时保留悬空并提示），冲突写 `lint` 待人工裁决；默认 `dry_run=true` 只出计划，`dry_run=false` 才写；文档面默认不导（`include_docs=true` 才导），`superseded`/`expired` 归档条目默认不导（`include_archive=true` 才导）。
- 导出：`action=export file=<path>` 写单文件 JSONL bundle（每行 `{kind:"entry", id, meta, body}`，`include_docs=true` 时附 summary/todo/profile 三行 `{kind:"doc", name, content}`）；**不含**派生索引、日志、usage、episodes、backup；不传 `file` 必报错，文件已存在拒绝覆盖（不提供 `append`）。
- 只读 Markdown 导出（**后续，不随 v1**）：`living_memory_update action=export file=...` 输出 `AGENTS.md` / `CLAUDE.md` 可读的简报或 `MEMORY.md` 风格归档；必须显式选择范围，默认排除 expired / superseded / recovery，不自动覆盖项目文件，导出文件不是第二事实源；v1 只做 JSONL bundle，`file` 以 `.md` 结尾的 Markdown 导出见后续。
- 设计：[docs/design/store-portability.md](design/store-portability.md)。

## v0.4 — 按失败类型选择检索增强

**不再只按条目数触发。**先通过 v0.2.x 基准与 miss.log 判断失败类型，再选择对应方案；各项独立，不要求同时建设。

- **通用 bigram 型过度召回**（`q054` / `q058` / `q063`）：与单 token 例外无关，需独立方案（如中文 bigram 的 df 门槛或查询侧实体抽取）。
- **已完成（0.4.1）**：相邻重叠的中文 bigram 只计一次命中（absent 拒答 0.7000→0.7500，Recall@3 0.9333 / MRR@3 0.8778 不变）；`inScope` 对多值 `scope` 按逗号切分，任一项精确等于 `global` 即全库可见。

### 1. 规模导致读盘或排序变慢

触发：条目数 >1000 **且**基准显示读盘或延迟明显下降。

- `entries` 查询先走索引：`subject/title` 命中的先筛候选再读正文；
- 条目按年分目录（`entries/2026/`），将 `readdir` 从全库缩到年度；
- `expired/` 超过 2 年的物理清理仍须显式动作与 dry-run，不因规模阈值自动删除。

### 2. 换措辞、模糊指代持续漏召

触发：真实问题集或 `miss.log` 证明 BM25 对这类查询持续低召回；条目数本身不是充分条件。

- 增加**可选 embedding 侧车**，与 BM25 融合；
- 默认关闭，索引随用随建、可删除、可重建，不是事实源；
- 可使用 `sqlite-vec` 或现有本地能力，但**不引入常驻向量数据库服务**；
- 若 A/B 基准没有明显收益，撤销该路径，继续 BM25。

### 3. 人物、项目、组件关联导致漏召

触发：实体中心或跨事实问题持续漏召。

- 条目增加可选 `entities`；
- 派生索引维护「实体 → 条目 id 列表」倒排关系；
- 只做轻量实体聚合，**不建图数据库**；若后续确需关系边，再以基准重新评估。

## v1.0 — 稳定契约

1. **工具参数冻结**：`remember` / `living_memory` / `living_memory_update` 的参数与返回文案版本化，破坏性变更必须升大版本并提供 `action=migrate`；
2. **数据格式契约**：`entries/*.md` 的 frontmatter 字段表定为公开格式，包含可选时间字段（规划见「下一版本（未发布）」）、可选 `harness` 及兼容规则；派生索引格式不保证稳定；
3. **迁移工具**：从旧 `MEMORY.md` / `SCRATCHPAD.md` / `daily/` 自动分流的再实现，供他人从零接管；
4. **回滚演练**：旧版本安装 → 数据不动 → 回到新版本的完整验证流程进入测试；
5. **质量基准纳入发布检查**：行为断言全绿但召回或提取质量显著退化时，仍不得发布。

## 明确不做

| 不做 | 原因 |
|---|---|
| 云端同步 / 多端实时一致 | 引入网络与冲突解决，收益远小于「纯文本 + git」的简单性 |
| 提前实现多 harness / MCP 适配器 | 当前实际只有 pi；非 pi 编码会话占比 >20% 或出现外部使用需求时再评估。可选 `harness` 字段与只读导出只是低成本留缝 |
| 以 SQLite/Postgres 替换纯文本事实源 | `STORE` 只解决目录配置与迁移；出现第二个真实后端需求前，不维护多后端抽象 |
| **无条件**自动 `confirm` 推断 | 已有高置信与证据通道，但必须保留阈值、白名单和审计；`relation` / `needs-confirm` 永不自动转正 |
| 常驻向量数据库服务 / 图数据库 | 模型依赖、索引漂移与运维成本；本地可选索引已覆盖当前需求 |
| 让 AI 自动改写 `profile.md` 结论 | 画像的价值在于人的判断，机器只能提供候选与证据 |
| 把 TODO/SUMMARY 塞进条目 | 三个面各有用途，合并会重演「只增不减」的老问题 |
| ADD-only 无限增长 / 自动猜测历史时间 | 历史要保留，但活动集必须治理；未知时间不能被模型编造 |

## 维护节奏建议

- 每完成一批改动：`bun tests/run.ts` → 对应召回/提取基准（涉及检索或抽取时）→ `git commit` → `git tag v0.x.y`；
- 每 30 天：`source=lint` 查重复/矛盾，`source=expired` 查归档区，归类 `miss.log`；
- 每季度：看 `source=extract` 的失败率与有效率、`profile.md` 统计块、真实问题集，决定是否调整抽取模型、复核期或检索路径。
