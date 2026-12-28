# 基准（召回 + 抽取回放）

回答「这次改动有没有把真实提问的检索变差」——只评检索，不做全自动答案判定。
65 条真实提问的 `gold` 是期望命中的条目 id；答案对不对由人工抽检校准（见文末）。
另含 `--extract` 抽取决策回放：只测「解析 → 归一 → 硬闸 → 冲突/配额」这层，不联网、报告型、不进发布门禁（见文末）。
`--episodes` 情景记忆回放：在临时 HOME 写入脱敏会话夹具后调用 `searchEpisodes`，报告型、不进发布门禁（见文末「情景记忆回放」）。

```
benchmarks/
  questions.jsonl     # 65 题：{id, q, cat, scope, gold}；gold=[] 表示 absent（20 题，库里没有）
  questions-retired.jsonl  # 8 题：退役金标原行 + retired_at / retire_reason
  extract-gold.jsonl  # 37 条抽取回放夹具：model_out + expect（录制样本，脱敏）
  episodes-gold.jsonl # 7 条情景记忆回放夹具（5 可答 + 2 absent，虚拟脱敏文本）
  run.ts              # 跑分 + 自检 + 基线门禁（--extract 抽取回放 / --episodes 情景记忆回放）
  baseline.json       # 发布门禁基线（--update-baseline 生成）
  README.md
```

## 指标定义

| 指标 | 口径 |
| --- | --- |
| Recall@3 | 只在有 `gold` 的题上算：top3 命中的 gold 条数 / gold 总条数，再对题取宏平均（0–1） |
| Recall@5 | 同上，取 top5；与 Recall@3 由同一次 `rankRecall(..., k=5)` 的前缀得出 |
| MRR@3 | 只在有 `gold` 的题上算：第一个命中 gold 的名次 `r` 记 `1/r`（r≤3），前 3 名都不命中记 0，再取宏平均 |
| 拒答准确率 | 只算 `absent` 类（`gold=[]`）：返回空数组才算对，非空即错；`正确数 / absent 题数`（absent 题回答非空即判失败；分母 = absent 题数，当前 20 题）。门禁按「不低于基线 −5pp」比较（见门禁语义） |
| 检索耗时 p50/p95 | 每题「scope 过滤 + `rankRecall(q, corpus, undefined, 5)`」的墙钟耗时，最近秩百分位 |
| 读盘字节 | 评估阶段前后 `/proc/self/io` 的 `rchar` 差；含 `buildBrief` 读 profile/todo 的开销（`rankRecall` 本身不读盘）；非 Linux 打印 `n/a` 不报错 |
| 注入字符 | 每题 `buildBrief(undefined, q).length`，输出总和与均值（均值为总长 / 65） |

召回状态口径沿用 `RECALL_STATUS`（`confirmed` / `explicit` / `event`），与线上召回一致。
`scope` 用假 cwd `/bench/<token>` 走 `inScope`：`global` 条目在任何 scope 下都可见，与线上行为一致；`scope=null` 表示不限定（全库）。

## 六类问题

| cat | 含义 |
| --- | --- |
| `exact` | 精确事实（日期、数字、名称、单一取值） |
| `state` | 当前状态 / 现行做法（「现在是什么」） |
| `history` | 历史沿革 / 变更过程（「后来改成了什么」） |
| `neg` | 负面约束、雷区（「能不能 / 该不该」） |
| `scope` | 只在某个 project/workspace 下成立的事实（考察 scope 过滤） |
| `absent` | 库里没有的答案（考察拒答，`gold=[]`） |

## 金标维护规则

1. **superseded → 跟随重指**：`gold` 指向的条目若已 `superseded`，沿 `superseded_by` 链找到 active 后继，把 `gold` 改成后继 id。
2. **expired / 删除且无 active 后继 → 整题退役**：把原行移入 `questions-retired.jsonl`（原样保留并追加 `retired_at`、`retire_reason`），不要留在 `questions.jsonl`。
   **不得**让 `gold` 指向死条目：死 `gold` 永远不可能命中，基线会永久背负一笔虚假退化。
3. **题集增删必须重跑基准**：跑一次 `bun benchmarks/run.ts`（必要时 `bun benchmarks/run.ts --update-baseline`），并在 PR / commit 说明里记下 Recall@3 变化。
4. **id 单调递增且不回收**：退役题进 `questions-retired.jsonl`，原 id 永久留空号（如 `q026`/`q032`/`q033`）；
   不重编号、不复用，新增题一律取 `max(id)+1` 起顺延。`loadQuestions` 对重复 id 直接报错，是这条规则的技术兜底。
5. **题池随条目治理维护**：`gold` 被复核 `expire` 且无 active 后继的题退役到 `questions-retired.jsonl`，有后继则改指针。

## 门禁语义

- 默认运行读 `benchmarks/baseline.json`，比较**整体 Recall@3**：
  `(baseline.recall_at_3 - 本次.recall_at_3) / baseline.recall_at_3 > 5%` → 打印 `BASELINE REGRESSION`，退出码 1（阻断发布）。
- 退化 ≤5%（或指标变好）→ PASS。
- **拒答准确率（口径 A，拍板 2026-11-24，决策来源：用户选 A）**：本次 `refusal_accuracy` 必须 `≥ baseline.refusal_accuracy − 5pp`，
  自检行打印实际门槛（如 `absent 判空率 ≥0.4500（基线 0.5000 −5pp）`），不满足即该条 FAIL、退出码 1。
  用相对口径的理由：库会随使用增长，absent 题越来越难自然判空，**绝对值 ≥0.50 会在没有退化时假阻断**；相对口径只拦「比基线掉 5pp 以上」。
- 基线缺失，或旧基线没有 `refusal_accuracy` 字段 → 拒答门槛回落到绝对值 `≥0.50`。
- `--baseline <path>` 指另一份基线做门禁（负向测试用）；`--update-baseline` 始终写默认 `benchmarks/baseline.json`。
- 无 `baseline.json` → 打印「baseline 缺失，跳过门禁」并正常退出（自检仍照跑）。
- `baseline.json` 存在但无法解析 / 缺 `recall_at_3` → 直接报错退出 1，不静默放行。
- 更新基线：`bun benchmarks/run.ts --update-baseline`（自检 FAIL 时不写，避免把退化固化）。

基线同时记录 `generated_at`、`git_head`、`entry_count`（Recall 候选条目数，即 status ∈ `RECALL_STATUS` 的索引行；不含 superseded 与 inference）、`question_count`，用来判断基线与本次是否同一库规模；报告首行同时打印 `index` 全行 / 非 superseded / 候选三层规模。rebase / 大量新增条目后应重新生成。

## 自检（内置，任一 FAIL 退出码 1）

- `Recall@3 ≥ 0.40`
- `absent 判空率 ≥ baseline.refusal_accuracy − 5pp`（无基线时 `≥ 0.50`，行内打印实际门槛）
- `65 题全部跑完无异常`

## 复现

```bash
cd /work/projects/pi-extensions/pi-living-memory

# 默认库 + 门禁
bun benchmarks/run.ts

# 抽取决策回放（不联网、报告型）
bun benchmarks/run.ts --extract
bun benchmarks/run.ts --extract --memory /tmp/memcopy
bun benchmarks/run.ts --episodes       # 情景记忆回放（临时 HOME 夹具，报告型）
bun benchmarks/run.ts --extract-live   # 只打印说明，不联网

# 库副本（先用 cp -a 固定快照，避免跑分期间库被会话改写）
cp -a ~/.pi/agent/memory /tmp/memcopy
bun benchmarks/run.ts --memory /tmp/memcopy

# 负向测试：换一份基线（例：把 refusal_accuracy 改成 0.60 应退出 1，改成 0.45 应退出 0）
bun benchmarks/run.ts --baseline /tmp/baseline-strict.json

# 生成/刷新基线
bun benchmarks/run.ts --update-baseline
```

**只读保证**：runner 先把 `--memory`（默认 `~/.pi/agent/memory`）整库复制到临时 HOME 的 `.pi/agent/memory`，再加载扩展源码；扩展的 STORE 在模块加载期按 HOME 定死，索引自愈与缓存落盘都只发生在临时快照里，跑完即删，**原库零写入**。
Bun 会在进程启动时缓存 `os.homedir()`，只改 `process.env.HOME` 不会让 `paths.ts` 的 STORE 换目录；runner 在加载扩展前同时替换 `homedir()`、跑完还原，`--memory` 才真正生效。
代价是临时 HOME 下没有用户的 pi `settings.json`，基准按默认配置跑（环境变量 `LIVING_MEMORY_*` 仍生效）；基线与本次用同一口径，门禁比较不受影响。

## 哪段结论由哪段输出支撑

| 想得到的结论 | 对应的输出段 |
| --- | --- |
| 检索质量是否相对基线退化 | `基线门禁` 段的 `Recall@3 A → B，相对退化 x%` 与最终 `结论：PASS/FAIL` |
| 哪一类问题最弱（该补什么） | `按 cat` 表的 `Recall@3 / Recall@5 / MRR@3` 分行 |
| 拒答行为是否变差 | `自检` 的拒答门槛行（`≥基线 −5pp` 与实际值）+ `拒答准确率` 行 + `absent 未判空（诊断）` 列出的题号与误召回 id |
| 注入成本是否膨胀 | `注入字符` 行的「总 / 均」；均值进 baseline，可直接跨版本对比 |
| 检索是否变慢 / 读盘是否变多 | `检索耗时 p50/p95` 行 + `读盘字节` 行 |
| 本次结果是否可信 | `自检` 段三条 PASS/FAIL（Recall 下限、拒答下限、65 题跑完无异常） |

## 人工抽检校准（20 条）

自动指标只认 id 命中，不判答案是否切题。发布前从 65 题里固定抽 20 条（建议每 3 题取 1 条，覆盖六类），
逐条看 top3 的 `subject` 是否真能回答 `q`：明显不切题的命中在 `questions.jsonl` 里修正 `gold` 并记 issue。
抽检结论不回写 `baseline.json`，只改题集——题集变更后必须重跑 `--update-baseline`。

## 已知边界（不在本基准里做）

- 不做答案生成质量判定（LLM 判分不在门禁内）。
- 不调整召回打分/DF 门槛：`absent` 误召回只作诊断输出（`absent 未判空`），要改算法请走独立提案。
- `questions.jsonl` 的 `q` / `gold` 只由人工维护；runner 只校验结构（cat 合法、absent 的 gold 必空、id 不重复）。

## 已知限制：过度召回（2026-12-01 调查，结论不修改）

> 后续（2026-12-18）：单命中 ASCII 例外阈值已从 3.5 提到 3.8（`extensions/src/recall.ts:19`），absent 拒答 0.7000→0.7500（15/20），Recall@3 维持 0.9333（q025 的 `journal` idf=4.05 仍高于阈值）；本节为 2026-12-01 调查时的历史记录。

**结论：保留 `idf ≥ 3.5` 的单 ASCII 词例外，不改召回打分逻辑。** 口径为 70 题（absent 20）、`entry_count` 246（2026-12-01 调查时口径；当前题池 65 题（absent 20）、候选 200，与 `benchmarks/baseline.json` 一致）。

- 单 token 例外 3 道（`extensions/src/recall.ts:19`「单个 ASCII 词 idf ≥ 3.5 即放行」）：`q056`（google）、`q062`（fiverr）、`q069`（cloudflare）。
- 通用中文 bigram 3 道：`q054`（什么/第二）、`q058`（上架/状态）、`q063`（业者/者的）；与单 token 例外无关。

`sidecar`（q016 真命中，原 rank 2）、`google`（q056 假阳性）、`cloudflare`（q069 假阳性）三词的 idf **完全相同 = 5.1039**（df=1、N=246），不存在能把真命中与假阳性分开的 idf 分割点。

| 档 | 改动 | Recall@3 | Recall@5 | 拒答准确率 | 消掉误召回 | 代价 |
| --- | --- | --- | --- | --- | --- | --- |
| S1 | 删除单 token 例外 | 0.8800→0.8600（-2.00pp） | 0.9300→0.8900 | 0.7000→0.8500 | 3/6：q056、q062、q069 | 丢 q016（top-2）与 q050（top-5） |
| S2≥5.0 | 例外门槛提到 idf≥5.0 | 0.8800（不变） | 未记录 | 0.7500 | 1/6：q062 | 裕度仅 0.1039（三词 idf 均为 5.1039） |
| S2≥6.0 | 门槛提到 idf≥6.0（8.0 同） | 退化成 S1 | 退化成 S1 | 退化成 S1 | 退化成 S1 | 无额外收益 |
| S3 | 单 ASCII 词须出现在 subject/title | 空操作 | 空操作 | 空操作 | 0 | 见下 |

S3 空操作：`extensions/src/manifest.ts:131` 的索引词元即 `tokensOf(subject + " " + title)`，单 ASCII 词能命中索引就已出现在 subject/title，条件恒真。

若今后引入语义检索或查询侧实体抽取，本节结论需重新评估。

## 抽取决策回放（--extract，报告型，不进发布门禁）

只跑四段纯函数：`parseExtractionOutput` → `normalizeExtractionItems` → `applyExtractionGate` → `decideExtractionBatch`（解析 → 归一 → 硬闸 → 决策，另计 `autoFactable`）；
`findConflicting` 注入临时 HOME 快照库的 `entryStore.findConflicting`（同召回基准的只读保证，原库零写入）。
不调用模型、不联网。

### 为什么用录制回放

- **确定性**：同一份 fixtures + 同一库快照，各项指标逐字复现，可以进 CI；真调模型会带温度和采样抖动，回归信号会被模型噪声淹没。
- **不烧模型**：一次跑 37 案，真调模型既慢又花钱；回放只考「模型回包之后，我们这一层判断得对不对」。
- **责任边界清楚**：模型该抽什么由模型侧负责；本基准只回答解析、字段闸门、自指过滤、同批去重、配额、硬闸（`applyExtractionGate`：引文溯源 + 结构性垃圾）、与既有条目的冲突分流是否正确。

模型侧漂移不能靠回放证明。`--extract-live` 只打印一行说明并退出 0（脚本不做任何网络调用）：需要在 pi 会话内按线上抽取器录制新回包，再与本目录 fixtures 人工比对。

### 九类 family

| family | 含义 | 条数 |
| --- | --- | --- |
| `clean` | 正常回包：1–3 条合法候选，覆盖缺省 confidence、relation 不自动转事实、围栏 JSON、空数组 | 8 |
| `self-ref` | subject 讲插件自身（简报/面板/抽取器/派生索引等），应被 `isPluginInternal` 拦下，不立条目 | 5 |
| `duplicate` | 同批 kind+subject+body 完全重复只留首条；同 subject 不同正文/不同 kind 应并存 | 4 |
| `over-quota` | 模型给 4–5 条；只处理前 3 条，配额之外的坏字段不计入 skip 计数 | 4 |
| `invalid-field` | 非法 kind / 空 subject / 空 body，逐条进 `invalid` skip | 4 |
| `parse-failure` | `parse-failed`（坏 JSON）/ `no-json`（找不到数组）/ `empty-response`（空回包）三种分支各一条；`accepted`、skip、conflict、auto_fact 全为 0 | 3 |
| `conflict-with-existing` | `existing_hint` 指向库中真实条目；同 kind+subject 且正文相似时判 `conflict`，不新建条目 | 4 |
| `gate-unverified` | 故意应被闸的负控：引文缺失 / 不足 6 字 / 对不上用户原话，应判 `unverified`；`expect.accepted` 走闸前口径（闸不改写路径 A 的金标） | 3 |
| `gate-noise` | 故意应被闸的负控：引文合法但正文含 40 位 commit hash / 代码围栏，应判 `noise`；`expect.accepted` 走闸前口径 | 2 |

### 指标定义（八项 + 字段级拆分）

| 指标 | 口径 |
| --- | --- |
| 决策准确率 | 逐案六字段（`accepted` 集合、`self_ref`、`duplicate`、`invalid`、`conflicts`、`auto_fact`）全部命中才算一案命中；`accepted` 按 kind/subject 多重集比较，不看顺序 |
| 字段级 | 决策准确率的拆分（非独立门禁指标）：上述六个字段各自按案命中率，用来区分「整体差」还是「只有某道闸门错」 |
| 解析失败率 | `parseExtractionOutput` 返回 `!ok` 的案数 / 总案数；下一行「解析失败构成」再拆成 `empty-response` / `no-json` / `parse-failed` 三种分支 |
| 自指噪声率 | `normalizeExtractionItems` 的 `self-ref` skip 数 / 模型给出的候选数（`model_out` 数组长度；解析失败按 0） |
| 重复率 | `duplicate` skip 数 / 同上分母 |
| 待确认占比 | create 中未达 auto-fact 门槛的条数 / create 总数；门槛走线上 `autoFactable(kind, confidence, "advice-only")`（默认 0.85，relation 永不自动转事实） |
| 误杀率 | `expect.gate==="pass"` 案里，路径 A 本会 create 却被闸拦下的条数 / 这些案的路径 A creates 总数（目标 0，报告型） |
| 闸期望不符 | `expect.gate!=="pass"` 的案中，实际 `gatedReasons` 不含期望 reason 的案数 / 这类案总数（目标 0，报告型） |
| 平均耗时 | `parse → normalize → decide` 的单案均值，按 `<1 / <10 / <100 / ≥100 ms` 分档；精确墙钟另起「墙钟参考（非指标）」行，每次运行会浮动，不参与确定性对比 |

各项指标里「平均耗时」用分档而不是精确毫秒，是为了让连跑两次的指标段逐字相同；精确值只作诊断。

### fixtures 的局限

- `extract-gold.jsonl` 的 `model_out` 是**录制/固化样本**（recorded fixtures），按线上抽取器的 prompt 与回包形态整理，**不是本轮联网调用结果**，也不代表当前模型版本。
- 回放只能证明「决策层对这批回包的处理」；模型侧漂移（该抽的没抽、措辞变了、JSON 结构变了）必须人工用 `--extract-live` 录制新回包后与 fixtures 对照。
- `conflict-with-existing` 依赖默认库里的真实条目 id（`existing_hint`）。换库（`--memory`）或条目被删/改名时，该 case 会报 `conflicts` 不符——这是预期的夹具诊断，不是决策层回归。
- 回放不写库：冲突 case 只走到 `decideExtractionBatch`，不执行 `runExtraction` 的 appendEvidence / put。
- `gate-unverified` / `gate-noise` 5 条负控按**路径 A 闸前口径**计入逐案、字段级与「待确认占比」等既有指标，因此跨夹具版本比较只看「误杀率」「闸期望不符」，或比较时排除这两类；「误杀率」只衡量 create 损失，pass 案里被判 conflict 的候选若被闸，看新加的「pass 案被闸候选」一行。

### 隐私脱敏

- 所有 `text` 都是脱敏改写，不含真实人名、健康、财务、密钥原文。
- `conflict-with-existing` 只挑选中性工作流规则条目（提交规则、文档格式、子代理模型规则、配图尺寸），`model_out` 只保留触发相似度所需的短句，不复制隐私类条目。
- 库本身只读：runner 先整库快照到临时 HOME，再加载扩展源码，跑完即删。

### 失败如何定位（三步）

1. **哪个 case**：看「逐案失败」段的 `id` 与 `family`，先判断错的是正常抽取、自指、去重、配额、字段、解析还是冲突类。
2. **哪个 skip 原因**：同一段下的「skip 实况」列出 `self-ref` / `duplicate` / `invalid(kind|subject|body)`，以及对应的 kind/subject；解析失败看 `解析失败率` 与 `model_out`。
3. **哪条纯函数**：按「定位」行回到代码——
   - `normalizeExtractionItems`：字段闸门、`isPluginInternal` 自指、同批去重、前 3 条配额；
   - `decideExtractionBatch` + `entryStore.findConflicting`：与既有条目冲突的分流（先核对 `existing_hint`）；
   - `autoFactable`：auto-fact 门槛与 kind 排除面。

改完只重跑 `bun benchmarks/run.ts --extract`；报告型指标不进发布门禁，自检底线只有「所有用例跑完不抛异常」（抛异常才退出 1）。

## 情景记忆回放（--episodes，报告型，不进发布门禁）

只测 `extensions/src/episodes.ts` 的 `searchEpisodes` 这一层：在临时 HOME 里按真实写入格式（`episodes/YYYY/MM/<session>.jsonl.gz`，每行 `{ts, role, text}`，单条 >2000 字符截断加 `…`，同目录 `meta.json` 记 `{sessionId, cwd, started_at, updated_at, lines}`）写入夹具会话，再按夹具问题调用 `searchEpisodes(question, { cwd, days })`。不联网、不调模型、原库零写入，临时目录用完递归删除。

```bash
bun benchmarks/run.ts --episodes
```

夹具 `benchmarks/episodes-gold.jsonl`（当前 7 案：5 道可答 + 2 道 absent），每行一个 JSON 对象：

```json
{"id":"ep-01","family":"episodes-recall","question":"…","days":90,
 "sessions":[{"session":"aaaa1111-…","cwd":"/work/proj/demo","ts":"2026-12-15T10:00:00.000Z",
              "messages":[{"role":"user","ts":"…","text":"…"},{"role":"assistant","ts":"…","text":"…"}]}],
 "expect":{"session":"aaaa1111…","contains":"…"}}
```

- 校验（`loadEpisodesGold`）：`id` 唯一、`question` 非空、`sessions` 非空；`expect.session` / `expect.contains` / `expect.none` 至少有一项，且 `none:true` 不与另两项并存；错误文案带 `文件:行号（id）`。
- 断言：可答题要求返回文本含 `expect.session` 前 8 位与 `expect.contains`；absent 题要求返回「无命中」。`days` 给了就透传。
- `cwd` / scope：夹具每条 session 的 `cwd` 写入 `meta.json`，运行器用首条 session 的 `cwd` 调用，与 `meta.json` 的 `scope` 一致（`searchEpisodes` 按 `path.basename(cwd)` 匹配 `project:<名>`，不传 `cwd` 则全局可见）。
- 覆盖：①关键词直命中 ②两轮后增量消息 ③跨月目录 ④>2000 字符截断长文本 ⑤同会话 `-2` 轮转分段后仍命中 ⑥⑦ absent（查询词在夹具会话里不存在）。同会话第二次出现写成 `<session>-2.jsonl.gz`。
- 输出：逐案 `PASS/FAIL`，失败时逐条打印 `MISS <id> …`，末行汇总 `PASS 情景记忆 7/7`（有失败则 `FAIL 情景记忆 N/7`）。
- 报告型：失败不改退出码（仅夹具写盘等基础设施异常才退出 1），不进发布门禁。
- 夹具内容是脱敏的虚构文本（中文占位话题），不含真实用户内容或本机路径。
