# Changelog

## [Unreleased]

## [0.4.1] - 2026-12-28

### Added

- **情景记忆回放 `bun benchmarks/run.ts --episodes`**：新增 `benchmarks/episodes-gold.jsonl`（5 道可答题 + 2 道 absent 题，脱敏虚构文本，覆盖关键词直命中、两轮后增量消息、跨月目录、超 2000 字符截断、同会话 `-2` 轮转分段与无命中）；`loadEpisodesGold()` 校验 `id` 唯一 / `question` 非空 / `sessions` 非空 / `expect.session|contains|none` 至少一项且 `none` 不与另两项并存（错误文案带 `文件:行号（id）`）。运行在临时 HOME 按 `episodes/YYYY/MM/<session>.jsonl.gz` 格式写入夹具后调用 `searchEpisodes`，逐案 PASS/FAIL 并汇总 `PASS 情景记忆 7/7`；报告型、不联网不调模型、不进发布门禁。

### Changed

- **相邻重叠的中文 bigram 只计一次命中**：`extensions/src/recall.ts` 打分循环统计最少命中数时，把相邻且 `prevHit` 末字 === `t` 首字的中文 2 字词元视为同一词片段，只计 1 次 `hits`（`score` 仍累加两个词元的 idf*weight；未命中/被高频闸门过滤的词元不更新 `prevHit`）。修掉三字词切出的重叠 bigram 被当成 2 次命中、绕过最少命中闸的假阳性：基准 absent 拒答 0.7000→0.7500（14/20→15/20，q063 判空），Recall@3 0.9333 / Recall@5 0.9333 / MRR@3 0.8778 与掉出 gold 0 不变；补 `recall-bigram-merge` 用例（三字词单命中不放行、四字词与不重叠词仍可凑够 2 命中）。

### Fixed

- **多值 `scope` 含 `global` 时被误排除**：`extensions/src/scope.ts` 的 `inScope` 旧实现只把整串 `scope === "global"` 当全库可见，`global,project:fuye` / `project:pi-living-memory,global` 在 cwd 项目名不匹配时被误排除；现在先按逗号 token 化，任一项精确等于 `global` 即全库可见（空 cwd / 空 basename 的放行不变，`project:global` 仍按项目名 `global` 匹配）。补 `scope-inscope` 用例覆盖多值含 `global`、项目匹配、空 scope、空 cwd 与召回语料过滤端到端。
- **活动条目证据累积不再只限 `inference`**：`remember` 查重命中与抽取 conflict 路径现在对任意活动状态（`confirmed` / `explicit` / `event` / `inference`）调用 `appendEvidence`，显式重述记 `restate`、同事实重复/抽取再次命中记 `repeat`（同日同源去重不变）；`superseded` / `expired` 不记。`auto-fact-evidence` 等门槛不变，已 `confirmed` 条目累积的证据用于 `promote_scan` 展示与后续判断。

## [0.4.0] - 2026-12-19

### Added

- **存储可配：`LIVING_MEMORY_STORE` / `LIVING_MEMORY_BACKUP_DIR`**：库根解析顺序 `TEST_HOME`（测试隔离，优先）→ `LIVING_MEMORY_STORE`（非空 `path.resolve`）→ `~/.pi/agent/memory`；所有派生路径随 `STORE` 走。备份目录默认库仍为 `~/.pi/agent/memory-backups`，自定义库为 `<STORE 父目录>/<STORE 名>-backups`，`LIVING_MEMORY_BACKUP_DIR` 非空时覆盖（`path.resolve`）。
- **`living_memory_update action=export` / `action=import`（JSONL bundle）**：`export file=<path>` 单文件 JSONL（默认只导活动条目，`include_expired` / `include_superseded` / `include_docs` 可选；不传 `file` 报错、已存在拒绝覆盖、父目录不存在不创建；`activity.log` 记 `export file=… entries=N docs=M`）。`import file=<path>` 默认 `dry_run=true` 出中文计划，`dry_run=false` 才在文件锁内写入；按 `id` 去重（同 id 同 body 跳过，不同 body 记 `import-conflicts.jsonl` 且 `source=lint` 顶部显示「导入冲突 N 条，待人工裁决」，不覆盖本地），`include_archive` / `include_docs` 默认关，悬空 `superseded_by` 保留并提示，同一 supersede 链本地有更新版本时跳过旧远端版本。
- **可选 `harness` 字段**：`remember` 新条目写 `harness: pi`，frontmatter 序列化加入 `harness`，`validateManifest` 按可选字段放行（旧条目不回填、不进简报、不参与排序/索引）；导入时带则原样保留，不带不补。
- **情景记忆：会话转录压缩归档（默认开启）**：`agent_end` 暂存消息、`agent_settled` / `session_shutdown` 增量落盘到 `<STORE>/episodes/YYYY/MM/<sessionId>.jsonl.gz`（每行 `{ts, role, text}`，仅 user/assistant 文本，单条 2000 字符截断加 `…`，单会话解压后超 2 MB 轮转 `<sessionId>-2.jsonl.gz`、`-3…`；同目录 `meta.json` 记 `{sessionId, cwd, started_at, updated_at, lines}`，文件 `0o600` / 目录 `0o700`，写入走 `withFileLockSync` + 原子 rename）。不受 `LIVING_MEMORY_EXTRACT=0` 与 `/memory off` 影响；写失败只记 `activity.log` 一行 `episode write failed session=… err=…`；转录不进 `entries/`、`index.json`、简报与导入/导出 bundle。
- **`living_memory source=episodes query=… days=? limit=?`**：按需 BM25 检索会话原文片段（`k1=1.2` / `b=0.75`，`limit` 默认 5 上限 20，输出 `YYYY-MM-DD <session 前 8 位> <空白压缩后 ≤120 字片段>`，无命中返回「无命中」）；派生索引 `<STORE>/episode-index.json`（v=1）懒建，删除/损坏/`v` 不符/文件集合或 mtime 失配时整表重建；scope 按 `meta.json.cwd` 的 basename 过滤（`global` 恒可见）；候选 ≤20 文件、单文件解压 ≤64 KB；只读不写 `miss.log`。工具描述与 `promptGuidelines` 写明「episodes 是会话原文，可被引用作证据，但不是已确认事实；事实结论以 entries/summary 为准」。
- **`LIVING_MEMORY_EPISODE_DAYS`（默认 90，`0` 关闭）与 `living_memory_update action=episode_prune`**：保留期到期由 `session_start` 自动治理日闸（`autopilot-day`）物理删除整文件并清 `meta.json` 条目与索引 doc，记 `activity.log` 一行 `episode prune n=N`（N=0 不记）；显式 `action=episode_prune dry_run=true|false days=N`（`dry_run` 默认 `true` 只列，`days` 缺省取配置值）可预演与手动清理。空串 / 负数 / NaN 回落 90（`Number("") === 0` 不误判为关闭）。

### Fixed

- **README 默认值与索引格式订正**：`LIVING_MEMORY_TODO_DIGEST_CHARS` 400→70、`LIVING_MEMORY_QMD_TIMEOUT_MS` 60000→30000、`LIVING_MEMORY_ACTIVITY_MAX` 由「500 行」改为「1000000 字节」、索引 `toks` 版本 v=3→v=5。

## [0.3.6] - 2026-12-18

### Added

- 开屏提示与常驻 widget 文案支持英文（`LANG`/`LC_ALL`/`LC_MESSAGES` 以 `en` 开头时自动英文，可用 `LIVING_MEMORY_LANG=zh|en` 强制；默认中文不变）

### Changed

- **开屏提示与常驻 widget 恢复默认开启（`LIVING_MEMORY_START_HINTS=0` 关闭）**：`extensions/src/config.ts` 的 `startHints` 从 `=== "1"` 改回 `!== "0"`，不设或其他值都算开，只有 `0` 才关（关闭时仍清空 widget）；0.3.4 曾改为默认关闭。
- **README 去掉 `docs/img/08-demo.gif` 展示**：删掉 `README.md` 顶部的 GIF 图片引用（文件本身保留，仍可查看）。

## [0.3.5] - 2026-12-18

### Fixed

- **自动抽取请求补 `x-opencode-session` 路由头**：`extensions/src/extract.ts` 的 `runExtraction` 直调 `complete()` 时未传 `sessionId`，opencode.ai 网关对缺头请求回 `400 MissingSessionID`（`stopReason=error`、`content=[]`），导致 12-17 起自动抽取全部失败。现在从 `ctx.sessionManager.getSessionId()` 取会话 id 经 `extractionCallOptions` 传入（缺省回落进程级随机 id），主会话与测试 harness 都能正常路由。
- **模型调用失败记为 `request-failed` 并写入错误信息，不再误记为 `empty-response`**：`runExtraction` 用 `extractionResponseText` 先判 `stopReason=error` / 非空 `errorMessage`，命中则记 `request-failed` 并把模型错误信息（截断 200 字）写进 detail；此前这类失败落进 `parseExtractionOutput("")` 被记成 `empty-response`，把真实网关错误吞掉。`empty-response` / `no-json` / `parse-failed` 三态语义与文案不变。
- **`autoExpireDue` 加使用信号覆盖闸：`usage.log` 覆盖不足 `AUTO_EXPIRE_MIN_SIGNAL_DAYS`=30 天时整体不自动过期（信号不足时「近 90 天未召回」不成立）**：`extensions/src/lifecycle.ts` 新增导出常量 `AUTO_EXPIRE_MIN_SIGNAL_DAYS = 30`，在开关 / tuning 判定之后、候选筛选之前以 `usageDaysAvailable()`（`usage.log` 首行时间戳距今）兜底，返回形态仍为 `{ expired: [], grace: 0, skipped: 0 }`。`usage.log` 自 2026-12-08 才开始记录，冷启动覆盖不足时「近 90 天未召回」不可信；`usage.log` 轮转后 30 天内同样保守暂停。开关 / 宽限期回落 / 文案语义不变。

### Changed

- **召回高频词元闸门从 0.05 调到 0.08**：`extensions/src/recall.ts` 的 `RECALL_STOP_DF` 现在过滤 `df/N > 8%` 的中文词元（仍只对 N≥20 生效）。
- **召回基准题池维护：7 题 gold 重指到现役后继条目、5 题退役（gold 已随条目治理归档），`benchmarks/baseline.json` 重锚（question_count 70→65）**。
- **召回基准题池再维护：8 题 gold 重指到 supersede 后的现役条目、q048 题面补条目用词（负式对偶），重锚 baseline 见下条**。
- **单命中 ASCII 例外的高 idf 阈值从 3.5 提到 3.8**：`extensions/src/recall.ts` 的 `RECALL_SINGLE_IDF` 现在要求单命中的 ASCII 整词 `idf ≥ 3.8` 才放行（中文单命中仍一律不放行），减少同域弱相关条目被单命中放行；基准 Recall@3 维持 0.9333、absent 拒答 0.7000→0.7500（15/20）。

## [0.3.4] - 2026-12-13

### Added

- **到期满 30 天且近 90 天未被召回的条目自动过期**：`session_start` 对「活动 + `review_after` 到期满 `LIVING_MEMORY_AUTO_EXPIRE_DAYS`（默认 30）天 + 无 `expires_at` 硬期限 + 非 `relation` / `action_impact=needs-confirm` + 近 90 天零召回使用」的条目自动 `expire`（`extensions/src/lifecycle.ts` 的 `autoExpireDue`，单轮上限 10 条，最老先清，其余留到下次）。走既有 `opExpire`：写 `status=expired` 后搬进 `expired/`，记 `expire … note=auto-expire due=30d` 与 `auto-expire n=N grace=30`，**可逆**（`restore` 可还原），不做物理删除。开屏 widget 上「N 条到期待复核」因此有了自动出口。

### Changed

- **`LIVING_MEMORY_AUTO_TRIAGE` 默认开启**：env 与 settings 都没表态时按 on（此前是 off），`LIVING_MEMORY_AUTO_TRIAGE=0` 仍可关；settings 里的 boolean 仍优先于默认值。
- **自动治理改为每个本地日一次**：`session_start` 的写动作（A 档清理 / 自动按事实 / 自动过期 / 自动续期）整体被 `autopilot-day` 戳闸住，戳内容等于当天则跳过，跑完整段才落戳（中途抛异常则下个会话重试）；只读提示不受日闸影响（是否显示由 `LIVING_MEMORY_START_HINTS` 决定，默认关闭）。新增 `LIVING_MEMORY_AUTO_EXPIRE`（`0` 关掉自动过期）与 `LIVING_MEMORY_AUTO_EXPIRE_DAYS`（默认 30）。
- **`session_start` 开屏提示与常驻 widget 改为默认关闭（`LIVING_MEMORY_START_HINTS=1` 打开）；自动治理的动作回执不受影响，仍照常提示**：`extensions/src/config.ts` 的 `startHints` 从 `!== "0"` 翻成 `=== "1"`——只认 `1`，不设或任何其他值都算关（此前默认开、只有 `0` 才关）。开屏提示是只读播报（可归档到期条目 / 已完成待办、7 日内到期待办、画像 30 天未归纳、抽取失败、召回信号不足 7 天、上次备份距今天数、summary 节数超限）；常驻 widget（`长期记忆：N 条到期待复核 · M 条推断待确认`）同样受 `LIVING_MEMORY_START_HINTS` 控制，关闭时显式清空；自动清理 / 自动按事实 / 自动过期 / 自动续期 / 自动归档 / recovery 轮转这些真动了数据的回执仍照常通知。简报不受此开关影响。

### Fixed

- **`LIVING_MEMORY_AUTO_EXPIRE_DAYS` 为空串或 `0` 时不再退化成「0 天宽限」而误清当天到期的条目**：`extensions/src/config.ts` 的 `loadConfig` 对空串 / `0` / 负数 / 非数字一律回落到默认 30 天（`Number("")` 是 `0`，旧的 `??` 挡不住空串），`extensions/src/lifecycle.ts` 的 `autoExpireDue` 再兜一层下限 1 天，任何来源的 `autoExpireDays < 1` 都按 `AUTO_EXPIRE_GRACE_DAYS` 处理——此前 `export LIVING_MEMORY_AUTO_EXPIRE_DAYS=` 会让 `cutoff` 等于今天，每轮 `session_start` 清 10 条当天到期的条目。

## [0.3.3] - 2026-12-10

到期治理收官：到期条目按召回使用自动续期，`due=true` 直接给建议动作；日期串与 id 统一为本地日，纠正文案不再一出生就到期。

### Added

- **`due=true` 每条到期项后直接给「建议动作 + 理由」**：`extensions/src/review.ts` 的六条规则 first-match——信号门槛 → 关系类/需确认类 → 近 90 天召回 ≥2 个不同日期 → 有引文溯源（`source` 含 `引文「`）→ 同 kind+subject 冲突 → 其余 `expire`；渲染成 `→ 建议 renew：近 90 天召回 2 次` / `→ 建议 expire：近 90 天未召回、无引文溯源` / `→ 需人工确认：…`，首行给分档计数（`建议 renew A · 建议 expire B · 需人工 C`）。建议只读索引行、`usage.log` 批量读一次（`usedTimesBatch`），不装载正文；`due=true` 零命中时提示「另有 N 条 7 日内到期」。自动化边界不变：**建议只是建议**，`expire` / `confirm` / `supersede` 仍需人执行，`relation` 与 `needs-confirm` 永不自动判；信号不满 7 天一律只给「需人工确认」。

### Fixed

- **supersede 不再继承已到期的复核日 / 硬期限**：新条目的 `review_after` 按 `explicit` 与旧条目 `kind` 重新起算，`expires_at` 只在仍晚于今天时保留，否则清空——修掉「旧条目正因为到期才被纠正，纠正出的新条目立刻又是 DUE」的洞。
- **`renew` 不带 `expires_at` 时现在会清掉已过期的值**：旧的 `expires_at` 若仍在未来则保留（`autoRenewAlive` 不传该参数，一刀切清空会抹掉未来硬期限），已过期或为空则写成空串——修掉「续了复核日却仍永久到期、只能 supersede 或手改 frontmatter」的粘滞；调用方显式传值（含显式空串）一律照用。
- **`summary_add` 缺 `project` 时按当前 cwd 目录名推导**：显式 `project` 仍优先；`cwd` 为空或推导不出（如 `/`）时明确报错，不再把内容写进空节。
- **日期函数对非法输入不再静默返回 `NaN-NaN-NaN`**：`addDaysTo` 首行校验 `YYYY-MM-DD`，非法即回空串（本仓「不设复核日」的契约值）。
- **条目 id 随机后缀补足 4 位**：`Math.random()` 小时十六进制串可能不足 4 位，会让 id 过不了 `triage` 的 `ENTRY_ID_RE`（`[0-9a-f]{4}`），工程实况条目因此绕过 project-detail 闸。

### Changed

- **`usage.log` 召回使用信号**：召回命中真进了简报才记一行 `recall <id> …`（同一 id 当天只记一次，进程内去重、不为它多读一次盘）；不写条目、不动索引——`entryStore.put` 会让简报要读的索引缓存失效，也不复用条目的 `evidence`（那是抽取复现证据，混进使用信号会污染转正判定）；超过 1 MB 按 `usage-YYYY-MM.log` 轮转，写失败静默（信号不可用不该影响简报）。召回段同时把真正落在行内的命中 id 记账（`recallLineCounted` 增返 `ids`，截断砍掉的条目不算），页脚「召回 N 条」口径不变；`due=true` 的建议与自动续期都以它作信号来源。
- **`session_start` 对到期条目自动续期**：已到期 + 活动 + 近 90 天至少 2 个不同日期被召回使用 → 续期 30 天（单轮上限 20 条，批量读一次 `usage.log`），`activity.log` 记 `auto-renew n=N days=30 signal=D` 并弹一条开屏通知；信号不满 7 天整体不动作，只在开屏提示「召回使用信号仅 N 天」。方向保守：**只延长复核期，不自动 `expire`、不自动 `confirm`**。
- **条目 id 与所有 `YYYY-MM-DD` 统一为本地日**：`YYYYMMDD-HHMMSS-xxxx` 与 `review_after` / `expires_at` / todo 的 `done:` 戳 / summary 归档戳都按本地日历日生成（此前是 UTC 日，本地 00:00–08:00 会写成昨天）；完整 ISO 时间戳（`obtained_at` / `confirmed_at` / `activity.log` / `usage.log`）仍是 UTC 时刻，月度轮转桶仍是 UTC 月。
- **升级后 1 天内新旧 id 的列表顺序可能差一位**：UTC 派生的旧 id 与本地日新 id 在字典序上交错，无功能影响。
- **测试编排器钉死 `TZ=Asia/Shanghai`**：`time-local-date` 需要「本地日 ≠ UTC 日」才有分辨力，CI 的 `TZ=UTC` 下原本会静默空转；用例内另加守卫断言，钉死失效直接红。

## [0.3.2] - 2026-12-03

观测补洞与解析健壮性：硬闸误杀率可离线量化，抽取产出与简报成本可观测，备份过期会提醒。

### Added

- **闸回放量化误杀率**：`benchmarks/extract-gold.jsonl` 32 → 37 案 / 9 类：新增 3 条引文不合法的故意负控（`gate-unverified`）与 2 条结构性垃圾负控（`gate-noise`）；`bun benchmarks/run.ts --extract` 新增两项报告型指标——「误杀率」（`expect.gate==="pass"` 的案里路径 A 本会 create、却被闸拦下的条数 / 这些案路径 A 的 creates 总数）与「闸期望不符」（`expect.gate!=="pass"` 的案中实际 `gatedReasons` 不含期望 reason 的案数 / 该类案总数），目标均为 0，不进发布门禁。实测误杀 0/36、闸期望不符 0/5，pass 案被闸候选 0/41。
- **`source=extract` 近 30 天产出统计**：从磁盘 `entries/` + `expired/` 现算「抽取 N 条 · 已确认 M 条 · 已过期 K 条 · 被改写 J 条」；排除 supersede 派生的人写更正（`source` 含「→ 纠正于」），`已确认` 含 auto-fact 自动转正（条目字段分不出人工确认），不读会轮转的 `activity.log`，删除的条目不计。2026-12-03 真库实测：抽取 314 / 已确认 163 / 已过期 112 / 被改写 31（后三项随每日到期清理漂移）。
- **简报页脚注入成本**：页脚追加 ` · 注入 N 字符 · 召回 N 条`；注入字符按简报表本体计算、不含这两项统计自身，召回条数只计真正通过预算进入简报的命中（`recallLineCounted` 返回 `{ line, count }`）。
- **备份过期提醒**：最近一次合法备份 ≥7 天时，`session_start` 在既有提示汇总里加「上次备份 N 天前（action=backup 立即快照全库）」；年龄取合法备份包 `mtime` 的最大值（epoch，跨时区安全），坏时间戳跳过，不自动触发备份。

### Fixed

- **内嵌代码围栏不再误剥**：`parseExtractionOutput` 改为「先按原文 JSON 解析 → 再剥整段外层围栏（体内可再嵌正文围栏）→ 最后旧兜底」，修复「模型回包的 JSON 数组里某条正文含 ``` 时被当成外层围栏剥掉、整批判 `no-json`」；`empty-response` / `no-json` / `parse-failed` 三态语义不变，硬闸正则未改。
- **未来 `obtained_at` 不计入统计**：近 30 天统计只收 `[since, now]` 内的产出时间，时钟跳变或手改 frontmatter 不再虚增抽取条数。
- **坏/未来 `mtime` 不再算出两万天**：`lastBackupAgeDays` 跳过 `mtime <= 0` 与 `> now + 1 天` 的备份包，避免「上次备份 20000 天前」或负天数。

### Documentation

- README / README.zh-CN、`docs/guide.md`、`docs/architecture.md`、`docs/development.md`、`benchmarks/README.md`、`docs/roadmap.md` 同步页脚字段（README 模板补上既有的 `待办到期 N 项`）、`extract` 检索面、开屏提示清单、37 案金标与 82 用例 / 393 断言。

## [0.3.1] - 2026-12-01

发布卫生与抽取精度：加载与闸计数可审计，工程实况不再落成个人条目，召回基线按新题集重锚。

### Added

- **插件加载留痕**：会话启动时向 `activity.log` 写一行 `loaded version=<版本> reason=<原因> gate=enforce|shadow`，升级后可直接核对在跑的是哪个版本、抽取硬闸处于哪种模式。版本常量收进 `extensions/src/version.ts`，由测试断言与 `package.json` 的 `version` 一致，避免发版漏改。
- **抽取闸计数每次必落**：每次自动抽取都向 `activity.log` 追加 `auto-extract gates mode=<模式> accepted=N gated=M`，零拦截也记一行，补上「跑了但没拦」的观测缺口。
- **基准回放新增闸后口径**：`benchmarks/run.ts --extract` 在原有「归一 → 决策」回放（路径 A，金标判定不变）之外，增加过 `applyExtractionGate` 的闸后回放（路径 B）：报告闸前候选数、被闸数及 `unverified` / `noise` 构成、闸后 accepted，以及逐案「本会 create、被闸拦下」的差异。仍为报告型指标，不进发布门禁。

### Changed

- **工程实况候选不再立个人记忆条目**：subject 或正文含仓库绝对路径（如 `/work/`、`/home/`、`~/`）、条目 id（`YYYYMMDD-HHMMSS-xxxx`）或 40 位 commit hash 的抽取候选，按 `project-detail` 跳过并在 `activity.log` 留痕；这类内容归 `summary.md`。以 `用户` / `我` 开头的偏好类豁免（避免误杀「用户要求不要动 /work/vault」这类真偏好）。
- **抽取提示词明确 `[user]` 是唯一事实来源**：`[assistant]` 段落只用于理解上下文（例如用户只回「按推荐」时判断指代），其陈述不得写成事实，也不得作为 `quote` 来源。助手自己说的话不会再被记成用户事实。
- **召回基线重锚**：题集 70 题（absent 20），`entry_count` 改记 Recall 候选数（246，不再是索引全行），`refusal_accuracy 0.7000`、`recall@3 0.8800`、`recall@5 0.9300`（`git_head=f1e2659`）；发布门禁按新基线比较。

### Documentation

- **基准维护规则与已知限制**：`benchmarks/README.md` 补金标题维护规则——题集 id 单调递增且不回收，退役题移入 `questions-retired.jsonl`、原 id 永久留空，新增题从 `max(id)+1` 起顺延；并新增「已知限制：过度召回（2026-12-01 调查，结论不修改）」，记录保留单 ASCII 词 `idf ≥ 3.5` 例外的原因、6 道误召回题与各候选改动的指标代价，明确本轮不改召回打分。

## [0.3.0] - 2026-11-26

抽取硬闸：默认拦下无源候选（手工 `remember` 与既有条目不受影响）。

- **抽取硬闸默认开启**：`LIVING_MEMORY_EXTRACT_GATE` 未设或非 `0` 即 `enforce`，候选过闸后才落库；设 `0` 进入 `shadow`（影子模式：照记台账、候选照常落库，用于上线前评估误杀率）。被闸候选按 `unverified`（引文缺失 / 短于 6 字符 / 折叠空白后对不上用户原话）或 `noise`（正文含 40 位 commit hash 或代码围栏）记入 `~/.pi/agent/memory/extract-gates.jsonl`（带 `mode`，保留最近 200 条）并写 `activity.log`；enforce 只跳过该候选、不删既有数据，`source=extract` 显示近 7 天被闸条数、enforce/shadow 分布、原因分布与最近 5 条正文摘要。通过闸的条目在 `source` 里追加最多 40 码点的引文摘录。
- **判定全部由本地代码完成，不新增 LLM 调用**：`applyExtractionGate`（纯函数）做引文溯源与结构性垃圾判定；`normalizeExtractionItems` 负责 kind 白名单、subject/body 非空、自指 subject 过滤（`isPluginInternal`，含记忆系统自身）与同批去重；引文比较使用完整用户轮次（`userTurnsText`，不受 6000 字符截断）与空白折叠后的子串。凭证与未证实敏感推断仍由抽取提示词禁入，本版未加正则启发式。
- **保守降级**：引文溯源不通过一律记 `unverified` 并舍弃，不回退、不猜测；只有引文验过的正文才检查结构性垃圾，命令、路径、任务书词等不再据此拦截（宁可漏判，不把用户原话误杀成过程噪声）。
- **配置**：新增 `Config.extractGate`，从 `LIVING_MEMORY_EXTRACT_GATE` 读取（默认 `true`，`"0"` 为 `false`）；README / README.zh-CN 环境变量表与 `docs/guide.md`、`docs/architecture.md`、`docs/roadmap.md` 同步硬闸规则、影子模式与 `extract-gates.jsonl`。
- **文档与测试**：`README.md` Quick start 章节重排（安装 / 存储 / 工具 / 命令 / 环境变量 / 默认行为 / 测试 / 依赖分段）；README 与 README.zh-CN 测试计数更新为 74 用例 / 330 断言（原 61 / 276），`docs/development.md` 同步。新增硬闸配置三态、引文缺失 / 过短 / 来自 assistant 或任务书、结构性垃圾、台账滚动与行形状校验、`source=extract` 统计、码点截断等回归用例。

## [0.2.3] - 2026-11-25

工程质量：类型门禁、双语文档与 demo（工具返回值统一补宿主必填 `details`，模型可见文本不变）。

- 新增类型门禁：`tsconfig.json`（strict/noEmit，覆盖 `extensions/**` 与 `tests/**`）+ `bun run typecheck` + CI `test` job 增 `Typecheck (strict, noEmit)` 步骤；`extensions/src` 23 处 strict 错误清零（`brief.ts` 13 / `evidence.ts` 9 / `search.ts` 1），门禁另带出 `extensions/living-memory.ts` 3 处（工具返回值缺宿主必填 `details`）与 `tests/harness.ts` 1 处，全仓 27 处清零；未用 `ts-ignore` / `as any` 压制。
- `prepublishOnly` 串联 `bun tests/run.ts && bun run typecheck`：发布前测试与类型检查一起跑，任一失败即阻断。
- 文档双语：`README.md` 改为全英文；中文全文迁入根 `README.zh-CN.md`（npm always-include `README.*`，随包发布），先前的 `docs/README.zh.md` 已删除。
- 新增 demo GIF `docs/img/08-demo.gif`（32.6 KB，GIF 内不含本机临时 HOME 路径）：随仓库分发，`README.md` 以 raw URL 引用，tarball 内不含（`files` 排除 `docs/img/*.gif`）；附可重跑生成脚本 `scripts/demo/`。
- fix(test)：`auto-fact` 用例的顺序依赖（改为按返回 id 精确读文件）；断言 276/276（61 用例）。
- 门禁口径：干净 clone 直接 `bun run typecheck` 会因未生成 `tests/under-test`（测试运行时生成、gitignore）报 TS2307，故 CI 顺序为 `Run tests` → `Typecheck`；本地等价命令 `bun tests/run.ts && bun run typecheck`。

## [0.2.2] - 2026-11-24

召回基准与抽取内部拆分（**对外行为零变化**：运行日志与抽取配额不变）。

- 新增 `benchmarks/`：59 题真实召回基准，覆盖精确事实、当前状态、历史变化、项目隔离、否定约束、无答案拒答六类；输出 Recall@3/5、MRR@3、拒答准确率与检索耗时、读盘字节、注入字符。
- `--extract` 抽取决策回放：32 案金标夹具（`extract-gold.jsonl`），只测解析、归一、冲突与配额，不联网；报告型，不进发布门禁。
- 基线门禁：Recall@3 相对 `baseline.json` 退化 ≥5% 阻断；拒答相对基线 −5pp 阻断；`--update-baseline` 重录基线。
- `extract.ts` 拆出 `conversationText` / `extractionSystemPrompt` / `parseExtractionOutput` / `normalizeExtractionItems` / `decideExtractionBatch` 五个纯函数，`runExtraction` 收为 IO 外壳；**日志与配额不变**。
- fix(bench)：Bun 进程内缓存 `os.homedir()` 导致 `--memory` 快照隔离失效，改为运行时替换 `homedir()`。
- 测试 44 用例 / 230 断言 → 61 用例 / 275 断言（新增 `rankRecall` 的 `k` 参数与抽取纯函数用例）。
- 文档：`docs/roadmap.md` 同步 v0.2.x（召回基准、可观测、工程项）与 v0.3 分域抽取规划。

## [0.2.1] - 2026-11-19

结构调整优化（**对外行为零变化**，真库副本输出 10835 字节逐字节一致）。

- `ops.ts` 二次拆分：1135 行 → 7 个模块 + 12 行纯 re-export 兼容层。
  - `time.ts`(46) 日期与复核期谓词 · `scope.ts`(41) scope 过滤校验
  - `evidence.ts`(191) 证据链与自动转正 · `lifecycle.ts`(214) 生命周期操作
  - `documents.ts`(189) todo/summary 操作与锁包装 · `triage.ts`(75) 自动清理
  - `search.ts`(433) 检索面、lint/routing、按问题召回
- 壳 / `brief.ts` / `extract.ts` **零改动**（41+4+6 个符号仍从 `./ops` 取）。桶文件只是兼容层，新代码应直接 import 具体模块。
- `SELF_REF_MARK` 因 triage 与 search 两处复用加 `export`（唯一非移动性改动；已用逐行多重集比对证明其余零改动）。
- 依赖图 DFS 无环；7 个新文件顶层零 IO；`src/**` 无 import 壳。
- 测试 230 断言 / 44 用例，迁移过程每步全绿（共 7 次）。

文档：

- 新增 `docs/development.md`（模块结构、jiti 两个坑、六条设计约束）与 `docs/publishing.md`（发布流程、2FA 与 staged publishing 全流程、发版前文档同步检查清单）。
- README 322 → 262 行：开发轨/发布/设计约束三节移入 docs，改为「数据安全承诺」+「深入文档」链接；安装节补「改 packages 需重启 pi」。
- 文档链接改绝对 URL（相对路径在 npm 包页面会 404）；修正 `<you>` 占位符与过期的测试计数、pack 体积。
## [0.2.0] - 2026-11-19

重构（对外行为除「写入非法字段被拒」外不变）。

- 单文件拆为 12 个模块：壳 3719 → 955 行，业务下沉至 `src/`（config/text/paths/manifest/recall、三个 store、ops/brief/extract）。
- Config/Clock/Logger 注入层：`loadConfig()` 集中 28 个 `LIVING_MEMORY_*` 环境变量；`systemClock` 唯一持有墙上时钟，`setClock`/`setConfig` 供测试冻结。
- 三个 Store 收口各自文件与派生索引：EntryStore（含生命周期 `expire`/`resurrect`/`restore`/`purgeExpired`）、TodoStore、SummaryStore。
- `readSettings`、`refreshWidget` 改注入，规避 jiti 下 `export let` 不跨模块传播。
- `isNegation` 下移 `text.ts`，消除 ops↔brief 环；47 条 import 边全部严格层降，`src/**` 零顶层 IO。
- 删除 20 个零调用点的 `@deprecated` 薄包装。

数据校验：

- **Manifest 校验**：新增 `validateManifest` 纯函数与 `parseEntryWithIssues`。读路径宽松（坏条目跳过但记录），写路径严格（`remember`/自动抽取拒绝非法字段并回原因），生命周期操作 `strict:false` 兼容历史数据。
- `source=lint` 增加「结构问题」段：缺 id、非法 kind/status/日期/scope/action_impact/confidence、frontmatter 缺失或未闭合、同 id 多文件；按 severity 排序，最多 20 条并给总数。
- 开屏 hints 新增结构问题计数（受 `LIVING_MEMORY_START_HINTS` 控制）。

测试：194 → 230 断言、41 → 44 用例。


## [0.1.14] - 2026-11-18

召回词元的 2 字母白名单。

- `ASCII_SHORT_OK`：`ai/ci/pr/ui/db/ss` 六个技术缩写即使在 2 字母也进索引与查询（`PR 评审`、`CI 失败`、`AI 配图`、`DB 迁移` 现在能召回），非白名单的 2 字母词（`qa/is/to`）仍被丢弃。可用 `LIVING_MEMORY_RECALL_2L` 覆盖（逗号分隔，全小写）。
- 索引版本 `v=3 → v=4`：`rows.every(toks)` 守卫只查字段存在、感知不到词元内容变化，白名单改了词元集合就必须升版本，否则旧 v3 索引会被继续沿用（三个派生索引会在下次启动各重建一次，无数据风险）。
- 测试新增 `recall-ascii-short`（5 断言）：白名单四词召回 + 非白名单词不召回；全套 192 断言 / 39 用例。

## [0.1.13] - 2026-11-18

召回调参：高频词元过滤、最少命中约束、ASCII 整词。

- `tokensOf`：中文仍走 bigram；ASCII 改为按空白/标点切的整词且只保留长度 ≥3（`-A` 与 2 字母碎片不再进索引，不做子词/前缀匹配），入参保留原始标点才能保住词边界。词元内容变了 → 索引 `v=3`，旧索引一律重建；真库 115 条重建后 `index.json` 63,184 → 62,530 字节（单行词元上限 40 未变）
- 中文高频闸门：`df/N > 0.05` 的中文词元不参与打分（用户/域名/发布/英文这类）；过滤后查询侧无词元直接返回空；语料 <20 条时比例没有统计意义，不启用
- 最少命中：至少 2 个参与打分的词元命中；仅 1 个时只放行 ASCII 整词且 `idf ≥ 3.5`（staging/tauri 这类专名）
- 中文与 ASCII 为什么不对称：中文 bigram 切不出专名——N=85 时 域名/自己 的 idf 也能到 3.5+，单命中放行几乎全是假阳性；ASCII 整词是技术标识符（npm/2fa/staging），出现频率高也仍有区分度，所以豁免高频闸门并独享单命中例外
- 语料统计改为「状态/scope 合格的全部条目」，简报去重只影响输出：否则简报抽走几十条会把 df 压到 1、idf 虚高到 3.9，通用词又会被单命中例外放行
- 测试新增 `recall-stopword` / `recall-ascii-exempt` / `recall-single-token` / `recall-hitcount`；共 38 用例 / 187 断言

## [0.1.12] - 2026-11-18

按问题召回与零命中日志。

- `index.json` 行新增 `toks`（中文 bigram + ASCII 词元，最多 40 个）；`v=2` 且缺 `toks` 的旧索引自动重建（`writeEntry` upsert / 删除 / 全量重建三条路径都带词元）
- `recallFor(query, cwd, excludeIds)`：只在索引行上跑 BM25（`k1=1.2, b=0.75`，subject 命中 ×3），返回 top 3；行数超 `LIVING_MEMORY_RECALL_MAX_ROWS`（默认 20000）时只用 subject 词元打分
- 简报尾部新增召回段（最多 3 条、subject ≤80 字符、整段 ≤300 字符，按简报已含 id 去重；预算不够先砍召回段）；`LIVING_MEMORY_RECALL=0` 关闭
- `source=entries` 零命中（`q` ≥2 字符）写 `miss.log`（保留最后 200 行，`withFileLockSync` 内读—改—写）；`LIVING_MEMORY_MISS_LOG=0` 关闭
- 测试新增 `index-toks` / `recall-rank` / `recall-limits` / `recall-dedup` / `recall-off` / `miss-log`；共 174 断言

## [0.1.11] - 2026-11-17

画廊元数据：README 首屏英文化（安装/数据/工具/开关六行速览），`pi.image` 指向 1200px 白底预览图（`docs/img/01-architecture-ai.webp`，37K）。

## [0.1.10] - 2026-11-17

发布卫生：副作用前置、示例去品牌、CI。

- README 顶部新增「装之前请先读：它默认会做的事」——写盘、默认把对话尾部发给**你自己配置的模型**做抽取（`LIVING_MEMORY_EXTRACT=0` 关）、≥0.85 自动转事实、开屏提示；英文摘要同步一行
- 示例与测试夹具去掉真实项目名（`project:acme`、`/work/acme`），README 本地安装路径泛化为 `/path/to/pi-living-memory`
- `tests/setup.ts` 依赖解析改为「仓内 node_modules 优先，pi 安装目录兜底」，CI 无需 pi 运行时
- 新增 `.github/workflows/test.yml`（push / PR 跑 `bun run test`；依赖从 npm 装 typebox 与 `@earendil-works/*`）

## [0.1.9] - 2026-11-17

画像可一键注入与风格归纳入口。

- `LIVING_MEMORY_PROFILE_BRIEF` 支持文件开关：`touch ~/.pi/agent/memory/profile-brief.on`（不必再设环境变量；`=0` 仍可强制关）
- `/memory style`：跑一次 30 天窗口的 `style_scan`，通知出雷区/偏好候选，详情仍用 `living_memory action=style_scan`
- 真库 `profile.md` 的「三、对外口径」「四、沟通与协作习惯」按 30 天证据重写为 176 字（此前把项目特例混进了对外口径）

## [0.1.7] - 2026-11-17

派生索引加格式版本闸门（A 档追溯本应生效却没跑）。

- `index.json` / `summary-index.json` / `todo-index.json` 现在带 `v` 字段（`IDX_VERSION=2`），读取时必须匹配，否则重建
- 起因：`toIndexRow` 新增 `confidence` 后，旧索引的 `stamp` 仍然有效（目录没变），于是被继续沿用，A 档读不到置信度 → 静默不转正
- 测试：`auto-fact-retro` 增加「旧格式索引（无 v、无 confidence）必须被判过期并重建」断言；共 137 断言
## [0.1.6] - 2026-11-17

推断自动按事实：A 按已存置信度追溯 + B 证据累积自动转正。

- **A 追溯补判**：`session_start` 扫 `inference`，`confidence ≥ 0.85`（`LIVING_MEMORY_AUTO_FACT`）且非 relation/needs-confirm → 直接 `confirmed`；规则上线前的存量推断会在下次开会话时补齐，幂等
- **B 证据转正**：`evidence` 覆盖 ≥3 个不同日期（`LIVING_MEMORY_AUTO_FACT_DAYS`）且复合分 ≥0.8（`LIVING_MEMORY_AUTO_FACT_SCORE`）→ 自动 `confirmed`；`LIVING_MEMORY_AUTO_FACT_EVIDENCE=0` 关闭
- 新增工具动作 `auto_fact`（手动跑 A+B，返回转正清单）
- 索引行补 `confidence` 字段（否则追溯判定读不到置信度）；`remember` 回包改为显示实际落盘状态
- 测试：+2 用例（追溯 / 证据），共 28 用例 135 断言
## [0.1.5] - 2026-11-16

推断按置信度自动处理（允许人工干预，面板不变）。

### 变更
- `confidence ≥ 0.85`（`LIVING_MEMORY_AUTO_FACT` 可调）且 `kind ≠ relation`、`action_impact ≠ needs-confirm` 的 `inference` 直接写 `status=confirmed`，`remember` 与自动抽取两条写入路径同时生效；回包与 `activity.log` 标注 `auto-fact`。
- 低于门槛的推断降权：简报档位由 `[待确认]` 改为 `[推断·弱]`，语义上不再按事实处理。
- `/memory` 面板与 `confirm` 流程不变；`promote_scan` 仍处理「靠证据累积转正」的那条路径（测试里用 `LIVING_MEMORY_AUTO_FACT=0.95` 隔离）。

### 测试
- 新增用例 `auto-fact`（9 断言：0.9 转事实 / 0.6 保推断 / relation 0.95 不转 / needs-confirm 0.95 不转 / 简报标「推断·弱」）。
- 全量 26 用例 / 126 断言通过。

## [0.1.4] - 2026-11-16

画像真正可用：profile.md 改写为可注入形态 + 摘要清洗。

### 变更
- `profileDigest()` 清洗规则：跳过引用块/小标题/注释行，剥掉 `**`、反引号与「（含 2026… 证据 id）」括号，压平空白；仍以 200 字为上限。
- 真库 `profile.md`：三、四节重写为 9 句短口径（193 字，可完整注入）；新增「六、对外材料细节（不进简报）」收纳公司主体/地址/PDF 版式/英语模板/纠正史/内容站口味。
- `profile-brief.on` 已创建（真库画像注入开启）。

### 测试
- `profile-brief` 用例新增 3 断言（剥装饰、去证据 id、≤200 字）；全量 25 用例 / 117 断言通过。

## [0.1.3] - 2026-11-16

长期画像的三个旋钮：画像进简报、月度归纳、雷区优先。

### 新增
- `profileDigest()`：只取 `profile.md` 的「三、对外口径」「四、沟通与协作习惯」，去 HTML 注释与 `暂无` 占位，压成 ≤200 字一行。
- 简报末尾注入 `· 画像：…`；默认关，`LIVING_MEMORY_PROFILE_BRIEF=1` 或 `touch ~/.pi/agent/memory/profile-brief.on` 打开。
- `living_memory_update action=style_scan match=<天数>`（只读）：列出窗口内 preference/constraint/correction，分出雷区与普通偏好，附证据 id 与归纳指引；写 `profile-style.last` 戳。
- 开屏提示：30 天未跑 `style_scan` 且活动条目 ≥5 时提示一次（受 `LIVING_MEMORY_START_HINTS` 控制）。
- 简报全局档对负面偏好（不要/别把/禁止/不得/避免/切勿/never/don't/avoid）排序优先，并加 `[雷区]` 前缀。

### 修复
- `profileDigest` / `isNegation` / `PROFILE_BRIEF_ON` 一度被声明在插件闭包内，模块级函数引用时报 `isNegation is not defined`（静默吞掉整块简报）；已提到模块作用域。

### 测试
- 新增用例 `profile-brief`（4 断言）、`negation`（3 断言）、`style-scan`（5 断言）。
- 全量：25 用例 / 114 断言通过。

## [0.1.2] - 2026-11-16

推断转正（口径 B）：证据累积 + 复合分。

### 新增
- `evidence` frontmatter 字段（`[{at, kind, id, note}]`，最多 20 条）。
- 证据累积：同一事实再次出现时不新建条目 —— `remember` 重复写入记 `repeat`（同日同源去重）、用户原话重述记 `restate`、抽取器再次命中记 `repeat`。
- `promote_scan`（只读）：按复合分排序全部 `inference` 条目，明细列出 `base/repeat/restate/penalty/days/independent` 与门槛判定。

### 权重（口径 B）
- `confidence × 0.40` + `min(复现天数,3)/3 × 0.50` + `0.30`（有 restate）− `0.25`（kind ∈ relation/decision/outcome）− `0.20`（含糊词）。
- 门槛：`score ≥ 0.80`（`LIVING_MEMORY_PROMOTE_THRESHOLD`）、独立证据 ≥2、`kind ≠ relation`、`action_impact ≠ needs-confirm`。
- 越过门槛只标「可转正」，`confirmed` 仍需用户 `confirm`。

### 测试
- 新增用例 `promote`（8 断言）：同源去重、异源复现、原话重述、0.81 越线、evidence 落盘。
- 全量：22 用例 / 102 断言通过。

## [0.1.1] - 2026-11-16

文档补齐：使用说明、架构图（含 7 张 AI 配图）、演进路线。

### 文档
- `docs/guide.md`：三个文档面分工、`remember` 写法、10 个检索面、18 个治理 action、三条日常动线、简报四档配额、故障排查。
- `docs/architecture.md`：架构 / 写入时序 / 启动时序 / 简报装配 / 条目状态机 / 抽取流水线 6 图 + 「为什么不直接用数据库」的设计取舍。
- `docs/roadmap.md`：v0.1.x → v1.0 五档里程碑与「明确不做」清单。
- `docs/mermaid/*.mmd`：与正文代码块同源的结构源；`docs/img/*.webp`：配图（白底，q88）。

## [0.1.0] - 2026-11-16

首个打包版本：把长期以单文件形式运行在 `~/.pi/agent/extensions/` 的扩展收成可安装的 Pi 包。

### 记忆条目
- `remember` 写入带生命周期元数据的条目：`kind / status / basis / scope / expires_at / review_after / supersedes / action_impact`。
- 同 `subject+kind` 活动条目冲突时拒绝写入，改用 `supersede`（旧条目保留在链上）。
- `delete` 前落 `recovery/` 快照，可按 id 前缀 `restore`。
- `expire` 把条目搬到 `expired/`（索引文件 + 正文），`restore` 从归档区取回。

### 三个文档面
- `summary.md` 工程实况（`[NN]` 编号小节）+ `summary-archive.md` 归档。
- `todo.md` 未完成待办 + `todo-archive.md` 已完成归档（按月份）。
- `profile.md` 聚合画像：机械统计块自动刷新，正文人写。

### 检索
- `living_memory` 十个检索面：`entries / todo / summary / summary-archive / all / archive / lint / routing / expired / extract`。
- `lint` 冲突自检（同 subject 正文 bigram Jaccard 相似度）；`routing` 分流审计（条目 ↔ summary 归属建议）。
- `archive` 走 qmd 只读快照检索旧 `MEMORY.md` / `SCRATCHPAD.md` / `daily`。

### 上下文成本
- 简报硬上限 + 分档预算（到期 → 项目 → 待确认 → 全局），页脚报告未显示条数。
- 三个派生索引（`index.json` / `summary-index.json` / `todo-index.json`）让简报、查重、待办摘录不再读正文，且与库规模脱钩。

### 写入安全
- 跨进程文件锁（O_EXCL，陈旧锁 30 秒接管）+ 原子写（临时文件 + rename）。
- `activity.log` 审计所有写操作，按行数上限轮转。
- 抽取失败落 `extract-failures.jsonl`，`source=extract` 可查原因与原文片段，24 小时内失败会在开屏提示。

### 测试
- `tests/`：21 个用例 / 94 条断言，每例独立临时 `HOME` + 子进程，约 3 秒跑完。

### 文档
- `docs/guide.md` 使用说明；`docs/architecture.md` 架构图 / 写入与启动时序 / 简报装配 / 条目状态机 / 抽取流水线；`docs/roadmap.md` 演进路线与「明确不做」清单。
