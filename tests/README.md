# living-memory 回归测试

`../extensions/living-memory.ts` 的回归网。不带任何依赖，只用 bun。

```bash
cd ~/Projects/pi-extensions/pi-living-memory/tests
bun run.ts              # 全部 112 个用例 / 703 断言（约 9s）
bun run.ts --only brief # 单条
bun run.ts --list       # 列出用例
```

退出码：全绿 0，有失败 1（可直接接 CI / hook）。

## 为什么是这个形状

- **每个用例一个临时 HOME + 独立子进程**。扩展在加载时就把 `STORE` 定成 `~/.pi/agent/memory`（`living-memory.ts:26`），同一进程里换不了，所以隔离必须靠子进程 + `HOME` 覆盖。
- **不碰真库**。`home` 是 `os.tmpdir()` 下的 `lmtest-<case>-xxxx`，跑完即删；任何用例写坏文件都伤不到 `~/.pi/agent/memory/`。
- **默认中文 locale 钉死**。`run.ts` 给子进程注入 `LANG=zh_CN.UTF-8` 并清空 `LC_ALL`/`LC_MESSAGES`/`LIVING_MEMORY_LANG`，既有中文文案断言不受宿主 locale 影响；`ui-locale-texts` 在用例内自行覆盖并恢复 `LANG`。
- **被测件来源**：优先包内 `extensions/living-memory.ts`，其次 `~/.pi/agent/extensions/living-memory.ts`（开发副本），可用 `LIVING_MEMORY_SRC=/path/to/x.ts` 覆盖（`setup.ts`）
- **被测件是运行时复制的副本** `under-test/living-memory.ts` 与 `under-test/src/`（不重写 `STORE`；每个用例用临时 `HOME` 让默认库落在临时目录，`TEST_HOME` 用于覆盖，并做符号链接让 `typebox`/pi 包能解析）。所以测试跑的是**当前源码**，不是某个旧版本。

## 文件

| 文件 | 作用 |
|---|---|
| `run.ts` | 编排：选例 → 建临时 HOME → 子进程跑 → 汇总断言，退出码 |
| `setup.ts` | 拷扩展源码与 `src/` 到 `under-test/`、同步符号链接依赖（不重写 `STORE`；隔离靠 `HOME`） |
| `harness.ts` | 造数据种子（`basic`/`bulk`/`empty`/`lint`/`bigEntry`/`routing`）与 `load` / `call` / `out` / `read` 小工具 |
| `cases.ts` | 112 个用例：断言 + 说明 |
| `under-test/` | 运行时生成的扩展副本与 `node_modules` 软链，随时可删 |

## 覆盖的用例（全量 112 个 / 703 断言；下表是早期核心用例的关键断言，全表见 `bun run.ts --list`）

| 用例 | 关键断言 |
|---|---|
| `brief` | 分档顺序（到期 > 项目 > 待确认 > 全局）、≤2400 字符、页脚计数、`project:acme` 命中 |
| `brief-optout` | `LIVING_MEMORY_BRIEF=0` → 不注入 |
| `brief-readbudget` | 简报读盘 0 次（只读索引，不碰正文） |
| `remember` | 写盘 + 索引行同步 + 回包格式；同 `subject+kind` 且正文相近 → 拦截并给旧 id |
| `supersede` | 换代取新 id、旧条 `status: superseded`、链护栏（≥4 代提示）、索引行跟着换代 |
| `expire` | `expire` 搬进 `expired/`、`renew` 直接复活、`expire+restore` 不带出失效副本 |
| `delete` | `delete` 写 `recovery/`、`restore` 取回 |
| `todo` | `todo_done` 勾选、`todo_add section=` 落位、`todo_archive` 搬 `- [x]` 到 `todo-archive.md`、`todo-index` 与盘一致 |
| `summary` | `summary_add` 写入并进目录索引（会话内立即可见）、`summary_update` 改写正文 |
| `summary-archive` | `keep=3` 移出最老小节到 `summary-archive.md`，`summary.md` 只留指针，归档区可检索 |
| `purge` | `purge_expired` 默认 dry_run、`dry_run=false` 搬入 `expired/` 并写月度台账 |
| `lint` | 重复/冲突检出并给出两个重叠 id |
| `routing` | A 段（长且过程性的 outcome → 建议迁 summary）、B 段（summary 里的规则句 → 建议升格） |
| `index-selfheal` | 删掉三个派生索引后按需重建（entries / todo / summary），手改 `summary.md` 被看见 |
| `archive-guard` | qmd 缺失时 `source=archive` 降级为可读提示，不抛异常 |
| `legacy-twin` | 只剩大写文件名时加载即改名（内容保留）；大小写并存时 `session_start` 提示人工合并，且不吞掉孪生文件 |
| `hints` | 默认开启（不设 env）与 `LIVING_MEMORY_START_HINTS=1` 都提示过期可归档、`todo.md` 内已完成项；`=0` 静默 |
| `store-config` | `LIVING_MEMORY_STORE` 自定义库全路径落盘（entries/index/activity/todo/summary/profile/usage/autopilot-day/索引）且默认目录不生成文件；`TEST_HOME` 优先；备份目录三规则（默认 / 自定义库 / `LIVING_MEMORY_BACKUP_DIR`）与 `backup` / `lastBackupAgeDays` 跟随 |
| `export-bundle` | 不传 `file` 报错、父目录不存在不创建、已存在不覆盖、`.md` 提示只做 JSONL；默认只导活动条目且 `meta`/`body` 与本地一致；`include_expired` / `include_superseded` / `include_docs` 开关；`activity.log` 记 `export file=… entries=N docs=M` |
| `import-bundle` | 不传 `file` / 文件不存在 / JSONL 行号报错；默认 `dry_run=true` 不写盘出计划（新增/跳过/冲突/非法 + 文档 + 悬空引用）；同 id 同 body 跳过，不同 body 冲突写 `import-conflicts.jsonl` 且 `source=lint` 顶部显示；`harness` 原样保留；本地曾删除提示 |
| `import-archive-docs` | 归档条目默认跳过、`include_archive=true` 才导（expired 进 `expired/`、superseded 进 `entries/`）；同链本地更新版本跳过旧远端版本；文档默认不导，`include_docs=true` 才新增/跳过/冲突不覆盖 |
| `harness-field` | `remember` 新条目 frontmatter 含 `harness: pi`；旧条目不回填仍合法、lint 不报；`buildBrief()` 不含 `harness`；不进索引行（不参与召回排序） |
| `widget-follows-start-hints` | 常驻 widget 跟随 `LIVING_MEMORY_START_HINTS`：默认开启且 due>0 时显示模板文案、`=1` 仍显示、`=1` 且 due+pending=0 时为空、会话中途 1→0 显式清空与 0→1 重新出现；文案默认中文，`LANG` 以 en 开头自动英文，`LIVING_MEMORY_LANG=zh|en` 可强制 |
| `ui-locale-texts` | `uiLang()` 矩阵（`LIVING_MEMORY_LANG` 优先、`LC_ALL`/`LC_MESSAGES`/`LANG` 顺序、`en*` 大小写不敏感，默认中文）；开屏提示与 widget 在 `LANG=en_US.UTF-8` 下为英文、`LANG=zh_CN.UTF-8` 下中文原样 |
| `profile` | STATS 块刷新、正文不被覆盖、第二次幂等不写盘 |
| `lock` | 两进程各写 8 条待办 → 16/16 全在、无重复、原有条目不丢 |
| `extract-fail` | `source=extract` 汇总 7 天失败、按原因计数、带原文片段与「最近一次成功」；24h 内有失败时开屏提示 |
| `todo-structured` | `@project`/`#tag`/`due:` 写到行尾；非法日期被拒；`query="@acme"`、`#p0`、`due:overdue|soon|YYYY-MM-DD` 筛选；简报「待办到期」行与页脚计数 |
| `episodes-capture` | 捕获落盘 `episodes/YYYY/MM/<sessionId>.jsonl.gz`、只留 user/assistant、单条 2000 字截断加 `…`、meta 字段、文件 `0o600`/目录 `0o700`；第二轮增量不重复；>2 MB 轮转 `-2`；`session_shutdown` 兜底；entries/index/文档面/lint/brief 不变 |
| `episodes-redline` | `LIVING_MEMORY_EXTRACT=0` 仍捕获；`LIVING_MEMORY_EPISODE_DAYS=0` 不写文件、检索「无命中」、`episode_prune` 跳过 |
| `episodes-search` | `source=episodes` 输出 `YYYY-MM-DD <session8> <片段 ≤120 字>`、空白压缩、无命中、`query` 必填、`limit` 1/2/默认5/上限20、`days` 时间窗、scope 按 cwd basename 过滤、候选 ≤20 文件、单文件解压 ≤64 KB |
| `episodes-index` | `episode-index.json` 懒建（v=1）；删除 / 损坏 / `v` 不符 / 文件集合变化 / mtime 失配时整表重建 |
| `episodes-prune` | `episode_prune` 默认 dry_run 只列不删、`days` 覆盖、`dry_run=false` 删整文件 + 清 meta + 清索引 doc + 记 `episode prune n=1`；`session_start` 日闸内自动 prune 且同日只跑一次 |
| `episodes-write-fail` | episodes 目录只读时捕获失败只多一行 `activity.log`（`episode write failed session=… err=…`），`remember` / `living_memory` 正常 |

## 加一个用例

1. 在 `cases.ts` 的 `CASES` 里加一行 `{ id, title, seed }`；
2. 写 `case "<id>":` 分支，用 `ok(名称, 条件, 给细节)` 断言；
3. 需要新数据形状就在 `harness.ts` 的 `seed()` 里加 `kind`，并同步 `Seed` 联合类型。

断言失败时 `ok` 会把实际值打到 `detail`，直接看输出定位即可。

## 维护约定

- 改了扩展中「落盘位置 / 返回文案 / 索引结构」的，这里对应断言必须一起改——测试跑绿但断言过时，比没测试更危险。
- 新增写操作（例如又加一个 `action`）至少配一条“写入 + 索引/派生物一致 + 回包文案”的断言。
- `under-test/` 每次运行重建，不要手改。
