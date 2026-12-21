# 情景记忆（会话转录归档与按需检索）设计

> 状态：已实现（0.4.0）。设计定稿于 HEAD `97ef68b`（下文行号对应该版本）；v1 实现见 `extensions/src/episodes.ts`。

## 1. 目标

现有库只保存抽取后的条目（`entries/`）与三个文档面（`summary.md` / `todo.md` / `profile.md`），没有原始会话转录，回答不了「上次那个报错怎么修的 / 当时为什么选 X / 我们之前试过什么」。本方案补一条**只读**的会话原文归档 + 按需检索路径：

- 每个本地会话的 user/assistant 消息按行写入压缩归档 `<STORE>/episodes/YYYY/MM/<sessionId>.jsonl.gz`；
- 新增 `living_memory source=episodes query=… days=? limit=?`，BM25 按需检索会话原文片段；
- 保留期到期自动物理删除，可配、可 dry-run。

## 2. 非目标

- 不做语义向量 / embedding、不做图谱、不做跨 harness 采集；
- 不做自动事实化：转录永不转成 `entries/` 条目；
- 不做模型摘要压缩（v1 不调模型）；
- 不进简报、不占注入预算、不参与 `lint` / `todo` / `summary` / `brief`；
- 不引入新依赖（只用 Node 内置 `fs` / `zlib`）、不联网；
- v1 不要求索引增量持久化（索引可删可重建）。

## 3. 与现有模块的关系

复用到的真实文件与函数（均为现状代码，不臆造新名）：

| 现有位置 | 复用方式 |
|---|---|
| `extensions/living-memory.ts:883` `pi.on("session_start", …)` | 保留期 prune 挂在自动治理日闸内：`autopilotRanToday()`（`extensions/src/paths.ts:58`）→ 块内执行 → `markAutopilotToday()`（`extensions/src/paths.ts:67`，现调用点 `extensions/living-memory.ts:913`）；会话标识取 `ctx.sessionManager.getSessionId()`，cwd 取 `ctx.cwd` |
| `extensions/living-memory.ts:982` `agent_end`、`:987` `agent_settled`、`:1006` `session_shutdown` | 捕获钩子接在同一组事件上：`agent_end` 暂存本 run 的 `event.messages`，`agent_settled` 增量落盘，`session_shutdown` 再冲一次（现有 `awaitPendingExtraction()`，`extensions/src/extract.ts:682`，照旧保留） |
| `extensions/src/extract.ts:668` `noteAgentEnd`、`:673` `settleExtraction`、`:515` `scheduleExtraction` | 抽取器的消息状态 `lastRunMessages`（`extensions/src/extract.ts:513`）会被 `settleExtraction` 消费并置空，且受 `LIVING_MEMORY_EXTRACT=0` 控制；情景记忆**不共用**该暂存，另设 `episodes.ts` 自己的暂存与已写消息计数，不受抽取开关影响 |
| `extensions/src/text.ts:19` `tokensOf(text)` | 索引与查询共用同一套词元切分（CJK bigram + ASCII 整词，字典序去重截断 40 个） |
| `extensions/src/recall.ts:30` `rankRecall`，`:66` `k1 = 1.2`、`:67` `b = 0.75` | 打分沿用同一 BM25 思路与参数；情景记忆是独立模块，不把转录混进条目索引 |
| `extensions/src/paths.ts:14` `STORE`、`:17-39` 派生路径、`:77` `writeAtomic`、`:84` `withFileLockSync` | 新增 `EPISODES_DIR`（`<STORE>/episodes`）与 `EPISODE_INDEX_FILE`（`<STORE>/episode-index.json`）；写 gz / 索引走原子写；同一会话文件的「读—追加—重写」用 `withFileLockSync`（仓库没有独立 `lock.ts`，锁原语就在 `extensions/src/paths.ts:84`） |
| `extensions/src/config.ts:77` `loadConfig` / `:124` `cfg` / `:131` `refreshConfig` | 新增 `LIVING_MEMORY_EPISODE_DAYS` 读取（`Config.episodeDays`） |
| `extensions/src/stores/entry-store.ts`（`entryStore`，`:347`） | **不接入**：转录不进条目库、不进 `index.json`；`episodes` 用独立存储与独立索引 |
| `extensions/src/brief.ts:206` 简报页脚（注入 N 字符） | 不引用 episodes，注入字符数不变 |
| `extensions/living-memory.ts:328` `living_memory` 的 `source` 枚举、`:390` `living_memory_update` 的 `action` 枚举 | 分别追加 `episodes` 与 `episode_prune` |

新增模块：`extensions/src/episodes.ts`（L3 层，只依赖 `paths` / `config` / `text` / `clock`，不 import 扩展壳、不 import `stores/`）。会话标识来自 pi 宿主 `ExtensionContext.sessionManager`（`ReadonlySessionManager.getSessionId()`）与 `ExtensionContext.cwd`。

## 4. 数据布局与格式

```
<STORE>/episodes/
  YYYY/MM/
    <sessionId>.jsonl.gz        每会话一个 gz jsonl；超 2 MB 轮转为 <sessionId>-2.jsonl.gz、-3…
    meta.json                   同目录元数据：按 sessionId 键控
<STORE>/episode-index.json      派生索引（可删可重建）
```

- 每行（解压后 JSONL）：`{"ts":"2026-12-19T10:12:33.000Z","role":"user","text":"…"}`
  - `role` 只留 `user` / `assistant`（其它角色跳过）；
  - `text` 单条上限 2000 字符，超长截断并在末尾加 `…`；
  - `ts` 取写入时刻的 ISO 字符串（`clock.now()`）。
- 单会话文件上限 **2 MB**（解压后字节数）；超过后新建 `<sessionId>-2.jsonl.gz`、`<sessionId>-3.jsonl.gz`…，同一会话按后缀顺序读。
- `meta.json`：同一 `YYYY/MM` 目录下多个会话共用一个文件，内容为 `sessionId → {sessionId, cwd, started_at, updated_at, lines}`；`cwd` 记录会话工作目录（scope 判定依据），`updated_at` 供保留期 prune 判老。写入同样在 `withFileLockSync` 内读—改—写。
- `scope`：不写进转录行；检索时按 `meta.json` 的 `cwd` 走现有 `inScope` 口径（`extensions/src/scope.ts:12`：`global` 恒可见，`project:<名>` / `workspace:<名>` 用 `path.basename(cwd)` 精确匹配）。默认检索只回当前 cwd 可见的会话 + `global`。

## 5. 捕获流程

1. `agent_end`（`extensions/living-memory.ts:982`）：把本 run 的 `event.messages` 交给 `episodes.ts` 暂存（`noteEpisodeEnd`），不改抽取器的 `lastRunMessages`。
2. `agent_settled`（`extensions/living-memory.ts:987`）：调用 `flushEpisodes(ctx, { final: false })`：
   - 取 `ctx.sessionManager.getSessionId()` 与 `ctx.cwd`；
   - 宿主 `agent_end` 的 `event.messages` 是**本轮消息增量**（不是累计数组）；`flushEpisodes` 每次都把暂存的本轮消息整批写入（不再用 `writtenBySession` 下标截取）；同批重复冲（`agent_settled` 后又 `session_shutdown`）按「会话 + 批次 role+text 指纹」去重，`opts.final` 时无论是否提前返回都清空暂存与指纹表项；
   - 把新消息行追加进当前月份 gz：在 `withFileLockSync(<目标 gz>)` 内解压现有内容（有上限）→ 追加新行 → `zlib.gzipSync` 写临时文件再 `writeAtomic` 落盘；单文件超 2 MB 时轮转到 `-2` / `-3`；
   - 更新同目录 `meta.json` 的 `updated_at` / `lines`；
   - **不调用模型**，不等待抽取器，不受 `LIVING_MEMORY_EXTRACT=0` 或 `isPaused()` 影响（暂停只停条目写入，转录归档只看 `LIVING_MEMORY_EPISODE_DAYS`）；
   - 任何异常只 `logger.activity("episode write failed session=… err=…")` 记 `activity.log` 一行，不影响主流程。
3. `session_shutdown`（`extensions/living-memory.ts:1006`）：`flushEpisodes(ctx, { final: true })` 再冲一次，随后照旧 `awaitPendingExtraction()`。
4. 索引：写入后不立即重建整表；只把当前会话在索引里标脏（或按 mtime 失配），下次检索时懒建 / 增量补。

## 6. 索引格式与重建

- 路径 `<STORE>/episode-index.json`，版本 v1：

```json
{
  "v": 1,
  "docs": [{ "path": "2026/12/<sessionId>.jsonl.gz", "session": "<sessionId>", "scope": "project:pi-living-memory", "ts": "2026-12-19T10:12:33.000Z", "ntok": 412 }],
  "inv": { "报错": [0, 3], "bm25": [0] }
}
```

- `docs[i].path` 为相对 `<STORE>/episodes/` 的路径；`session` 为会话 id；`scope` 由 `meta.json.cwd` 推导（`project:<basename>` 或 `global`）；`ts` 取该文件最后一条消息时间；`ntok` 为该文件**去重词元数**（`tokensOf` 并集大小；BM25 的 `dl` 口径按行词元数）。不可读/损坏文件在 `docs` 留占位（`ts` 空、`ntok=0`），保证文件集合一一对应、索引可收敛；空库不落 `episode-index.json`。
- `inv`：token → doc 下标数组，词元规则直接调用 `tokensOf`（`extensions/src/text.ts:19`），与条目索引 / 召回同一套切法。`tokensOf` 单次最多 40 个词元，索引按行切词后取并集，不因单行截断丢掉整文件词元。
- 懒建：检索时若 `episode-index.json` 缺失、`v !== 1`、或 `docs` 与磁盘文件集合 / mtime 不一致，重建整表（保留期内文件数有界）；空库（`files.length === 0`）直接返回空表，不创建 `STORE` 目录与索引文件。
- 索引是**派生数据**：删掉、损坏、格式不符一律重建；不进备份以外的任何导出，不进导入/导出 bundle。

## 7. 检索与输出格式

- 入口：`living_memory source=episodes query=… days=? limit=?`（新增 `source` 值，只读；不写条目、不动 `miss.log`）。
- 参数：`query` 必填；`days` 可选时间窗（只保留 `ts` 在 N 天内且仍在保留期内的文件；必须为 > 0 的数字，`<=0` / NaN 返回明确参数错误文本，缺省不额外限窗）；`limit` 必须为 > 0 的数字（`<=0` / NaN 返回明确参数错误文本；默认 5、超过 20 夹到 20）。输出时跳过 `ts` 无法解析的命中行（不输出以空格开头的行）。
- 候选与打分：
  1. 用 `tokensOf(query)` 查 `inv` 取候选 doc 下标；
  2. 候选按 `days` / scope 过滤后，最多取 **20 个文件**读盘；
  3. 读候选 gz 时设**单文件 ≤64 KB 解压输出上限**（`zlib.gunzipSync(buf, { maxOutputLength: 65536 })` 或流式截断，超出部分不参与本次检索）；
  4. 用与 `rankRecall` 同口径的 BM25 打分（`k1 = 1.2`、`b = 0.75`；`df` / `avgdl` 来自索引 `docs`，按行在解压内容上算 tf），取前 `limit` 条消息。
- 输出：每条 1 行，`YYYY-MM-DD <session 前 8 位> <片段 120 字>`，例如：

```
2026-12-18 7f3a9c21 报错 EACCES 是因为…（片段最多 120 字，超出加 …）
```

  - 片段为命中消息文本压缩空白后截取 120 字，**不返回整篇**；
  - 无命中时明确返回「无命中」（不编造、不回退到条目库）。
- 工具描述（`extensions/living-memory.ts` 的 `source` 描述与 `promptGuidelines`）必须写明：`episodes` 是「会话原文，可被引用作证据，但不是已确认事实」，事实结论仍以 `entries` / `summary` 为准。

## 8. 配置与默认值

| 配置 | 默认 | 说明 |
|---|---|---|
| `LIVING_MEMORY_EPISODE_DAYS` | `90` | 保留天数；`0` 关闭捕获与归档（不写新文件，检索直接「无命中」）；负数 / NaN 回落 90。读取在 `extensions/src/config.ts` 的 `Config` / `loadConfig`（`:77`），字段名 `episodeDays` |

固定常量（v1 不做成配置）：单条 `text` 上限 2000 字符、单会话文件 2 MB、检索最多读 20 个文件、单文件解压 64 KB、片段 120 字、`limit` 默认 5 上限 20。

## 9. 保留期与清理

- 自动：`session_start` 的自动治理日闸内（`extensions/living-memory.ts:890` 附近的 `!autopilotRanToday()` 块）执行 `pruneEpisodes(cfg.episodeDays, false)`；只删**整个文件**（`<sessionId>.jsonl.gz` 与对应 `meta.json` 条目），按 `meta.json` 的 `updated_at` 判老（`now - updated_at > days`）；删后同步清 `episode-index.json` 对应 doc；记 `activity.log` 一行 `episode prune n=N`（N=0 不写）。`episodeDays = 0` 时跳过自动 prune（归档已关，旧文件留给人显式动作）。
- 显式：`living_memory_update action=episode_prune dry_run=true|false days=N`（`dry_run` 默认 `true`；`days` 缺省取 `cfg.episodeDays`）。返回删 / 将删的文件数与列表前若干条；`dry_run=false` 才物理删除。同步扩 `living_memory_update` 的 `action` 枚举（`extensions/living-memory.ts:390`）。
- 不物理删除单个文件里的行，不做压缩重写。

## 10. 红线

- 转录是**只读副本，不是事实源**：不进 `entries/`、不参与 `lint` / `todo` / `summary` / `brief`，**永不自动转成条目**，不能被 `confirm` / `expire` / `supersede`。
- **不进简报、不占注入预算**：现有 brief 注入字符与读盘字节不得增加（`bun benchmarks/run.ts` 的 `brief_chars_mean` 与 `注入字符` 不得因本项上涨）。
- **零新依赖**（只用 Node 内置 `zlib` / `fs`）、**零网络**、不调模型。
- 派生索引可删除重建，不是事实源；`episodes/` 不进导入/导出 bundle。
- 保留期到期自动物理删除；删除必须可 dry-run 预演。
- 写失败只记 `activity.log` 一行，不影响会话主流程；文件权限收紧到仅用户可读（文件 `0o600` / 目录 `0o700`）。

## 11. 分阶段

**v1（最小闭环）**

- `episodes.ts`：捕获（`agent_end` / `agent_settled` / `session_shutdown`）、gz 追加与 2 MB 轮转、`meta.json`、`pruneEpisodes`、`searchEpisodes`、`episode-index.json` 懒建；
- `paths.ts` 新增 `EPISODES_DIR` / `EPISODE_INDEX_FILE`；`config.ts` 新增 `episodeDays`；
- `living-memory.ts` 接线与两个枚举值（`source=episodes`、`action=episode_prune`），工具描述写明「会话原文，可被引用作证据，但不是已确认事实」；
- 测试用例与验收清单（见下）。

**v2（可选，需 v1 实测后再定）**

- 索引增量持久化（按文件 mtime 只重算变更文件）；
- 同一会话 `-2` / `-3` 片段的检索结果合并去重；
- `source=episodes` 的显式 `scope` 过滤参数；
- 可选的本机脱敏钩子（仅当隐私评审要求）；
- 仍然不做向量、不做图谱、不做自动事实化。

## 12. 验收清单

测试要点（新增 `tests/cases.ts` 用例，沿用「一用例一临时 HOME 子进程」模式，`tests/run.ts:219` 注入 `TEST_HOME` / `HOME`）：

1. 捕获：两轮 `agent_end` → `agent_settled` 后 `episodes/YYYY/MM/<sessionId>.jsonl.gz` 存在，解压行数与消息数一致；`text` 超 2000 字符被截断加 `…`；`role` 只留 user / assistant。
2. 增量：每轮 `agent_end` 只传本轮消息；同一会话第二次 `agent_settled` 只追加新消息（不重复前一轮）；同批重复 settle 按指纹去重（`writtenBySession` 已移除）；三轮回放后三批消息都在 gz 里且无重复。
3. 轮转：伪造超过 2 MB 的会话，落盘轮转到 `<sessionId>-2.jsonl.gz`。
4. 红线：捕获后 `entries/`、`index.json`、`summary.md`、`todo.md`、`profile.md` 无新增 / 变化；`renderLint()`、`buildBrief()` 输出不变；`LIVING_MEMORY_EXTRACT=0` 时仍捕获；`LIVING_MEMORY_EPISODE_DAYS=0` 时不写任何文件且 `source=episodes` 返回无命中。
5. 检索：`living_memory source=episodes query=…` 命中返回 1 行 `YYYY-MM-DD <session 前 8 位> <片段>`，片段 ≤120 字且不含全文；无命中返回「无命中」；`limit`、`days` 生效；最多读 20 个文件、单文件解压 ≤64 KB 的上限生效。
6. 索引：删掉 `episode-index.json` 后检索自动重建；`v` 不符时重建。
7. 清理：`meta.json` 的 `updated_at` 超过保留期时 `episode_prune dry_run=true` 只列不删、`dry_run=false` 物理删除整文件并记 `episode prune n=N`；`session_start` 日闸内自动 prune 只跑一次（`autopilot-day` 戳）。
8. 写失败隔离：目录只读时捕获失败只多一行 `activity.log`，`remember` / `living_memory` 正常。

必须跑的命令：

- `bun tests/run.ts`（703/703 断言全绿，含新增 6 个 episodes 用例）；
- `bun benchmarks/run.ts`（Recall@3 / 拒答不退化，且 `brief_chars_mean` / `注入字符` 不涨）；
- `bun run typecheck`（`tsc --noEmit`）。

## 13. 风险与代价

- **磁盘（实测）**：本机 `~/.pi/agent/sessions` 265 个会话原始 230.8 MB；按本设计规则（仅 user/assistant 文本、单条 2000 字符截断）抽出的 JSONL 为 2.4 MB、gzip 后 **1.1 MB**（约原始 0.5%）；单会话 gz 中位 3.0 KB / 平均 4.2 KB / 最大 187.6 KB；90 天保留期下 `episodes/` 目录长期在 1–3 MB（对照当前记忆库 3.7 MB）。单会话 2 MB 轮转给出硬顶；到期自动删除；`episodes/` 随 `STORE` 走，不进导入/导出 bundle。
- **隐私（已拍板：默认开（选项 A））**：默认捕获本地会话，原始转录（可能含路径、密钥、他人信息）落到磁盘；保留 90 天，`LIVING_MEMORY_EPISODE_DAYS=0` 可关闭；文件 `0o600` / 目录 `0o700`，本地不上传，到期物理删除。与现有 `activity.log` / `miss.log` 的本地明文落盘假设同级；若后续隐私评审认为转录比日志敏感，再改默认关或加脱敏钩子。
- **检索质量**：单文件 64 KB 解压上限意味着超长会话后半段 v1 检不到；`tokensOf` 的 40 词元截断让长行词元覆盖有限。v1 先接受，用实际使用评估后再决定 v2 是否做块级切分。
- **成本**：每次 `agent_settled` 解压 + 重压当前会话文件（≤2 MB），CPU / IO 有界但不为零；写失败静默不影响主流程。
