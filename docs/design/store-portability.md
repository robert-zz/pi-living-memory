# 存储可配与导入/导出设计

> 状态：未发布规划（0.3.6 之后，见 [roadmap](../roadmap.md)「下一版本（未发布）」第 5 节）。本文只定方案，不含实现；行号对应 HEAD `97ef68b`。

## 1. 目标

- `LIVING_MEMORY_STORE`：库根可配，所有派生路径与备份目录随 `STORE` 走，支持多库隔离、迁移和测试；
- `living_memory_update action=export file=<path>`：导出单文件 JSONL bundle；
- `living_memory_update action=import file=<path>`：默认 dry-run 出计划，按 `id` 去重，冲突写 `lint` 待人工；
- 可选 `harness` 字段：`remember` 新条目默认写 `pi`，仅作审计。

## 2. 非目标

- 不提前抽象 SQLite / Postgres 多后端，纯文本仍是事实源（`entries/*.md` + 文档面）；
- v1 的 `export` 只做 JSONL bundle；只读 Markdown 导出（`AGENTS.md` / `CLAUDE.md` / `MEMORY.md` 风格，`file` 以 `.md` 结尾）**见后续**，不随 v1 做；
- 不自动覆盖已有文件，不提供 `append` 合并导出；
- bundle 不含派生索引、日志、usage、episodes、backup；
- 不做跨 harness 适配；`harness` 只作审计字段；不批量回填旧条目的 `harness`。

## 3. 现状与改动点

现状（HEAD `97ef68b`）：

- `extensions/src/paths.ts:14` `export const STORE = path.join(os.homedir(), ".pi", "agent", "memory");` 硬编码；`:16` `BACKUP_DIR = path.join(os.homedir(), ".pi", "agent", "memory-backups")`；
- `extensions/src/paths.ts:17-39` 所有派生路径（`ENTRIES_DIR` / `EXPIRED_DIR` / `RECOVERY_DIR` / `ACTIVITY` / `PAUSE_FLAG` / `MISS_FILE` / `INDEX_FILE` / `EXTRACT_FAIL_FILE` / `EXTRACT_GATE_FILE` / `USAGE_FILE` / `TODO_FILE` / `TODO_ARCHIVE_FILE` / `TODO_INDEX_FILE` / `SUMMARY_FILE` / `SUMMARY_INDEX_FILE` / `SUMMARY_ARCHIVE_FILE` / `PROFILE_FILE` / `PROFILE_STYLE_STAMP` / `PROFILE_BRIEF_FLAG` / `AUTOPILOT_STAMP`）都从 `STORE` 拼出；
- 备份写 `BACKUP_DIR`：`extensions/src/backup.ts:11` import、`:52` / `:88` / `:97` / `:122-123` 使用；`:30` `selectBackupRotation`、`:47` `BACKUP_REMINDER_DAYS = 7`、`:50` `lastBackupAgeDays`、`:114` `backupMemory`；
- 其它直接引用 `STORE` 的位置：`extensions/src/usage.ts:11`、`extensions/src/backup.ts:11`，以及 `extensions/src/paths.ts` 内的 `manifestFileLabel`（`:132`）、`activityArchivePath`（`:143`）、`healLegacyNames`（`:156`）——都只读常量，随 `STORE` 自动生效；
- 无 `import` / `export` action：`extensions/living-memory.ts:390` 的 `action` 枚举现无这两项；
- 测试隔离：`tests/run.ts:219` 给子进程同时设 `TEST_HOME: home, HOME: home`；`tests/cases.ts:2501` 读 `process.env.TEST_HOME`。`STORE` 在模块加载期定一次（`extensions/src/paths.ts:13` 注释），改 env 必须换进程。

改动点：

- `extensions/src/paths.ts`：`STORE` 改为解析 `TEST_HOME` → `LIVING_MEMORY_STORE` → 默认；`BACKUP_DIR` 按 §4 规则解析；episodes 相关路径由情景记忆方案负责；
- `extensions/src/config.ts`：路径仍归 `paths.ts`（L0/L1 单向依赖不变），不在 `Config` 里重复存一份；
- `extensions/living-memory.ts`：`action` 枚举加 `export` / `import`，`remember` 的 `meta` 写 `harness: "pi"`（现 `meta` 组装在 `extensions/living-memory.ts:281-298`）；
- `extensions/src/stores/entry-store.ts:159` 的 frontmatter 输出 `order` 数组需加入 `harness`（当前固定顺序里没有它，不加入则 `put()` 写盘会丢掉该字段）；
- `extensions/src/manifest.ts:77` `validateManifest` 对 `harness` 按可选字段放行（不报 error / warn），`Meta` 仍是 `Record<string, string>`。

## 4. 配置项与路径规则

| 配置 | 默认 | 说明 |
|---|---|---|
| `LIVING_MEMORY_STORE` | `path.join(os.homedir(), ".pi", "agent", "memory")` | 库根；非空时 `path.resolve(值)`；`TEST_HOME` 存在时优先于它（测试隔离不变） |
| `LIVING_MEMORY_BACKUP_DIR` | 见下 | 备份目录覆盖；非空时 `path.resolve(值)` |

`STORE` 解析顺序（`extensions/src/paths.ts`）：

1. `process.env.TEST_HOME` 非空 → 维持现有行为：`STORE = path.join(os.homedir(), ".pi", "agent", "memory")`（测试里 `HOME` 与 `TEST_HOME` 同值，`tests/run.ts:219`）；
2. 否则 `process.env.LIVING_MEMORY_STORE` 非空 → `STORE = path.resolve(env.LIVING_MEMORY_STORE)`；
3. 否则默认 `path.join(os.homedir(), ".pi", "agent", "memory")`。

所有派生路径随 `STORE` 走（`extensions/src/paths.ts:17-39` 全部保持 `path.join(STORE, …)` 形式；含 `activity.log`、`miss.log`、`usage.log`、`index.json`、`summary-index.json`、`todo-index.json`、`autopilot-day`、`episodes/`、`episode-index.json` 等）。`STORE` 仍是加载期常量，改 env 需重启进程（同现状）。

备份目录规则（`BACKUP_DIR`）：

1. `LIVING_MEMORY_BACKUP_DIR` 非空 → `path.resolve(其值)`；
2. 否则若 `STORE` 为默认路径 → `~/.pi/agent/memory-backups`（与现状一致）；
3. 否则（自定义 `STORE`）→ `<STORE 的父目录>/<STORE 名>-backups`，例：`LIVING_MEMORY_STORE=/data/mem` → `/data/mem-backups`；`LIVING_MEMORY_STORE=/data/stores/work` → `/data/stores/work-backups`。

备份包文件名仍为 `memory-<timestamp>.tar.gz`（`extensions/src/backup.ts:97` 的 `nextBackupPath` 基于 `BACKUP_DIR`），v1 不改前缀，避免破坏 `selectBackupRotation` 的同前缀轮转与 `lastBackupAgeDays` 的文件名解析；`ensureDirs`（`extensions/src/paths.ts:43`）不创建 `BACKUP_DIR`，备份目录始终在库外，不会递归进备份包。

## 5. 导出（`action=export`）

参数：`living_memory_update action=export file=<path> [include_expired=false] [include_superseded=false] [include_docs=false]`

- `file` 必填；不传必报错（「export 必须带 file（目标 JSONL 路径）」）；
- 文件已存在时**拒绝覆盖**（报错即可，不提供 `append` / 强制覆盖参数）；
- 父目录不存在报错，不自动创建；相对路径按当前工作目录 `path.resolve`；
- 写入用 `flag: "wx"`（不存在才创建）避免并发覆盖；成功后 `activity.log` 记一行 `export file=<path> entries=N docs=M`；
- `include_expired=true` 才包含 `expired/` 归档条目；`include_superseded=true` 才包含 `status=superseded` 条目；默认只导活动条目（`ACTIVE`：explicit / event / inference / confirmed，见 `extensions/src/manifest.ts:21`）；
- `include_docs=true` 时追加三个文档面各一行 `{kind:"doc", name, content}`（`summary.md` / `todo.md` / `profile.md`）；默认不导（文档面体积大且 `todo.md` 冲突风险高）。

bundle 行格式（单文件 JSONL，UTF-8，每行一个 JSON 对象）：

- 条目行：`{kind:"entry", id, meta, body}`，`meta` 为完整 frontmatter 字段对象（字符串值），`body` 为正文；
- 文档行：`{kind:"doc", name, content}`，`name` 取 `"summary.md"` / `"todo.md"` / `"profile.md"`。

样例：

```jsonl
{"kind":"entry","id":"20261218-a1b2","meta":{"id":"20261218-a1b2","kind":"preference","status":"confirmed","subject":"中文回复","scope":"global","source":"2026-12-18 用户原话","obtained_at":"2026-12-18T10:00:00.000Z","confirmed_at":"2026-12-18T10:00:00.000Z","expires_at":"","review_after":"","confidence":"","evidence":"","action_impact":"advice-only","supersedes":"","superseded_by":"","harness":"pi"},"body":"交流用中文"}
{"kind":"doc","name":"summary.md","content":"## 项目…\n"}
```

**不包含**：`index.json` / `todo-index.json` / `summary-index.json` / `episode-index.json` 等派生索引，`activity*.log` / `miss.log` / `usage*.log` / `extract-failures.jsonl` / `extract-gates.jsonl` 等日志，`episodes/`，`paused` / `autopilot-day` 等运行标志，`recovery/` 删除记录，`summary-archive.md` / `todo-archive.md` 文档归档，以及库外的备份目录。导出的 bundle 不是第二事实源，只是迁移 / 合并用的快照。

## 6. 导入（`action=import`）

参数：`living_memory_update action=import file=<path> [dry_run=true] [include_docs=false] [include_archive=false]`

- `file` 必填；文件不存在或 JSONL 解析失败（某行非 JSON / 缺 `kind`）直接报错并指出行号，不写入任何东西；
- `dry_run` 默认 `true`：先出计划 `新增 N / 跳过既有 M / 冲突 K`（若 bundle 有 doc 行：`文档 新增/跳过/冲突`；若有悬空 `superseded_by`：`悬空引用 J`）；`dry_run=false` 才真正写入；
- 写入时用 `withFileLockSync`（`extensions/src/paths.ts:84`）包住「读库—判定—写库」整段，与现有 `lockedTodoXxx` / `lockedSummaryXxx` 同口径；冲突项只记台账不覆盖。

### 6.1 条目规则

- 按 `id` 去重：
  - 本地不存在该 `id` → **新增**（写 `entries/<id>.md`，`meta` 原样落 frontmatter、`body` 落正文；先 `validateManifest`（`extensions/src/manifest.ts:77`），有 error 的条目计入「非法」并提示，不静默改字段）；
  - 同 `id` 且 `body` 相同（`normBody`（`extensions/src/text.ts:47`）归一后比较，空白 / 标点差异不算冲突）→ **跳过既有**；
  - 同 `id` 但 `body` 不同 → **冲突**：不覆盖本地文件，把冲突追加写入 `<STORE>/import-conflicts.jsonl`（一行 `{at, id, local_status, remote_body_preview, local_body_preview}`），并让 `living_memory source=lint`（`extensions/src/search.ts:376` `renderLint()`）在顶部显示「导入冲突 N 条，待人工裁决」；人工处理仍是 `supersede` 或删除本地后重导；
- 归档条目：`status` 为 `superseded` / `expired` 的条目默认**不导入**；`include_archive=true` 时才导（`expired` 写 `expired/<id>.md`，`superseded` 写 `entries/<id>.md` 并保留链字段）；
- `superseded` 链按 `obtained_at` 取最新：同一链（经 `supersedes` / `superseded_by` 关联）里若本地已有更新的版本（`obtained_at` 更晚），旧的远端版本按跳过处理，不覆盖；
- `superseded_by` 指向本地不存在的 id（且 bundle 里也没有）→ 保留悬空引用，计划与结果里提示「悬空引用 N 处：<id> → <missing>」，不自动改字段、不自动删条目。

### 6.2 冲突矩阵

| 本地状态 \ bundle 行 | 本地无此 id | 同 id 同 body | 同 id 不同 body |
|---|---|---|---|
| 本地活动条目 | 新增（写 `entries/`） | 跳过既有 | 冲突：写 `import-conflicts.jsonl`，`lint` 待人工，不覆盖 |
| 本地 `expired/` 条目 | 新增（按 bundle status 落 `entries/` 或 `expired/`） | 跳过既有 | 冲突（同上），不覆盖归档文件 |
| 本地 `recovery/`（已删除记录） | 新增（按 bundle status 落盘） | 跳过既有 | 冲突（同上），提示本地曾删除该 id |
| bundle `status=superseded`/`expired` 且 `include_archive=false` | 不导（计入跳过） | 不导 | 不导（不计冲突） |
| bundle `status=superseded`/`expired` 且 `include_archive=true` | 按 status 落盘 | 跳过既有 | 冲突（同上） |

### 6.3 文档面规则

- 默认**不导**文档面（`todo.md` 有勾选状态，冲突风险高）；
- 只有 bundle 含 `{kind:"doc", …}` 行且 `include_docs=true` 时才处理：本地同名文档不存在或内容相同 → 新增 / 跳过；本地已存在且内容不同 → 冲突写 `import-conflicts.jsonl` 并在 `lint` 显示，**不覆盖**（`summary.md` / `profile.md` 同理，宁可不导）；
- 不处理 `summary-archive.md` / `todo-archive.md`。

### 6.4 返回文案（示例）

```
import 计划（dry_run=true，未写入）
新增 12 / 跳过既有 5 / 冲突 2 / 非法 1
文档：不导入（include_docs=false）
悬空引用 1 处：20261201-abcd → 20261120-missing
冲突明细写入 import-conflicts.jsonl，source=lint 查看；确认后用 dry_run=false 执行。
```

## 7. 可选 `harness` 字段

- `remember` 新条目默认写 `harness: "pi"`（`extensions/living-memory.ts:281-298` 的 `meta` 对象加一行；同时把 `harness` 加入 `extensions/src/stores/entry-store.ts:159` 的 frontmatter `order`，否则 `put()` 不写该字段）；
- 只作审计与将来迁移用：**不进简报**（`brief.ts` 不读它）、**不参与排序**（`recall.ts` / `review.ts` 不读它）、不参与抽取硬闸；
- 旧条目不批量回填；`validateManifest` 对缺失 / 未知 `harness` 不报错；
- 导入时 bundle 条目带 `harness` 则原样保留，不带不补；
- 不因此开始 Codex / Claude / OpenCode 适配，`harness` 只是留缝。

## 8. 红线

- 纯文本仍是唯一事实源；`LIVING_MEMORY_STORE` 只换目录，不改存储格式、不引多后端抽象；
- 导入默认 `dry_run=true`；不覆盖任何本地条目 / 文档；冲突只记账待人工；
- 导出不覆盖已存在文件；不传 `file` 必报错；导出不写库内任何文件（除 `activity.log` 一行审计）；
- 派生索引不导出、不导入（导入后由各 store 按目录戳自动重建：`extensions/src/stores/entry-store.ts:101`、`summary-store.ts:104`、`todo-store.ts:84`）；
- 备份目录始终在 `STORE` 外，不递归进备份包；
- v1 `export` 不做 Markdown 导出；`file` 以 `.md` 结尾时明确提示「v1 只做 JSONL bundle，Markdown 导出见后续」；
- 不因此开始多 harness 适配。

## 9. 分阶段

- **v1**：`LIVING_MEMORY_STORE` + `LIVING_MEMORY_BACKUP_DIR` 解析、`export` JSONL bundle、`import`（dry_run / 冲突 / 文档面开关 / 归档开关 / 悬空提示）、`harness: "pi"`；
- **v2（后续）**：只读 Markdown 导出（`AGENTS.md` / `CLAUDE.md` / `MEMORY.md` 风格，显式范围、默认排除 expired / superseded / recovery、不自动覆盖项目文件）、导入冲突交互式裁决、导出包含 `episodes` 的可选开关（需隐私评审）。

## 10. 验收清单

测试要点（新增 `tests/cases.ts` 用例；`tests/run.ts:219` 每用例独立临时 HOME + `TEST_HOME`）：

1. `LIVING_MEMORY_STORE`：设 `LIVING_MEMORY_STORE=<tmp>/custom` 时，`entries/`、`index.json`、`activity.log`、`todo.md`、`summary.md`、`profile.md`、`usage.log`、`autopilot-day`、`episodes/`、`episode-index.json` 全部落在自定义目录；默认 `~/.pi/agent/memory` 下不生成文件。
2. 优先级：同时设 `TEST_HOME` 与 `LIVING_MEMORY_STORE` 时走 `TEST_HOME`（现有测试不破）。
3. 备份目录：默认 `STORE` → `~/.pi/agent/memory-backups`；自定义 `STORE=/tmp/x/mem` → `/tmp/x/mem-backups`；设 `LIVING_MEMORY_BACKUP_DIR=/tmp/bk` → `/tmp/bk`；`backup` 与 `lastBackupAgeDays` 均指向新目录。
4. `export`：不传 `file` 报错；目标已存在报错且不覆盖；导出为 JSONL，`kind=entry` 行 `meta` / `body` 与本地一致；默认不含 expired / superseded；`include_expired=true` / `include_superseded=true` 才含；不含派生索引、日志、usage、episodes；`include_docs=true` 才含三行 `doc`。
5. `import` 计划：`dry_run=true` 不写盘，返回 `新增 N / 跳过既有 M / 冲突 K`；`dry_run=false` 才写入；同 id 同 body 跳过；同 id 不同 body 记冲突、写 `import-conflicts.jsonl`、`source=lint` 顶部显示、本地文件不变。
6. 归档与文档：bundle 里 `superseded` / `expired` 默认不导，`include_archive=true` 才导；`doc` 行默认不导，`include_docs=true` 且本地无同名文档才导，本地已存在且内容不同记冲突不覆盖。
7. 悬空引用：`superseded_by` 指向本地与 bundle 都不存在的 id 时保留字段并在计划 / 结果里提示。
8. `harness`：`remember` 新条目 frontmatter 含 `harness: pi`；`buildBrief()` 输出不含 `harness`；召回排序不受影响；旧条目无该字段仍合法、`lint` 不报。

必须跑的命令：

- `bun tests/run.ts`（534/534 + 新增全绿）；
- `bun benchmarks/run.ts`（召回基准不退化，`brief_chars_mean` / `注入字符` 不涨）；
- `bun run typecheck`（`tsc --noEmit`）。

## 11. 风险与代价

- 改 `STORE` 解析是路径层改动，所有模块都 import `paths.ts` 常量；回归面覆盖 entries / expired / documents / index / locks / logs / usage / episodes / autopilot-day，测试需至少一条「自定义 STORE 全路径」用例兜底；
- `BACKUP_DIR` 改规则后旧 `~/.pi/agent/memory-backups` 不会自动迁移；自定义库首次备份前 `lastBackupAgeDays` 返回 `null`（`extensions/src/backup.ts:50`），不会误报「上次备份 N 天前」；
- 导入冲突只记账不自动合并，需要人用 `source=lint` 查看后手动裁决（与现有治理边界一致）；
- `export` / `import` 的 bundle 含明文条目正文，导出文件安全与去向由用户负责（不自动进 git、不自动上传）；
- `harness` 进 frontmatter 后，v1.0 数据格式契约要把它列为可选字段（roadmap `## v1.0` 第 2 条已列）。
