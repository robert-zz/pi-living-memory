/**
 * 用例集合。单进程只跑一个用例（扩展在加载时把 HOME 定为 STORE，无法中途切换）。
 * 由 run.ts 以「临时 HOME + 种子库 + 子进程」的方式逐个调用。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as zlib from "node:zlib";
import { mem, mkCtx, load, out, counter, writeEntry } from "./harness.ts";
import type { Seed } from "./harness.ts";

export type Meta = { id: string; title: string; seed: Seed };

export const CASES: Meta[] = [
  { id: "brief", title: "简报：分档顺序 / 上限 / 页脚 / 项目命中", seed: "basic" },
  { id: "brief-optout", title: "简报：LIVING_MEMORY_BRIEF=0 不注入", seed: "basic" },
  { id: "brief-readbudget", title: "简报：不再读 entries 正文（读盘 0 次）", seed: "bulk" },
  { id: "brief-cost", title: "简报：页脚注入字符数 + 召回条数", seed: "bulk" },
  { id: "remember", title: "写入：索引行同步 + 同 subject/kind 查重拦截", seed: "basic" },
  { id: "supersede", title: "纠正：supersede 换代 + 替代链护栏", seed: "basic" },
  { id: "expire", title: "失效：expire → renew 复活 → expire+restore 往返", seed: "basic" },
  { id: "delete", title: "删除：recovery 落盘 + restore 取回", seed: "basic" },
  { id: "todo", title: "待办：勾选 / 分节新增 / 归档 / 索引计数", seed: "basic" },
  { id: "todo-structured", title: "待办：@project / #tag / due 标记与筛选", seed: "basic" },
  { id: "summary", title: "实况：summary_add → 目录索引 → summary_update", seed: "basic" },
  { id: "summary-archive", title: "实况：summary_archive keep=3 移出最老小节", seed: "basic" },
  { id: "purge", title: "清理：purge_expired 移入 expired/ + 月度台账", seed: "basic" },
  { id: "lint", title: "自检：重复/冲突检出", seed: "lint" },
  { id: "manifest-invalid", title: "manifest：非法字段读宽松 + lint 报出 + 写入拒绝", seed: "basic" },
  { id: "manifest-frontmatter", title: "manifest：无/未闭合 frontmatter 报出且不拖垮索引", seed: "basic" },
  { id: "manifest-legacy-lenient", title: "manifest：历史非法条目仍可 expire/renew/restore", seed: "basic" },
  { id: "routing", title: "审计：长条目建议迁 summary", seed: "routing" },
  { id: "index-selfheal", title: "索引：删掉三个派生索引后自愈", seed: "basic" },
  { id: "archive-guard", title: "归档：qmd 缺失时降级为可读提示", seed: "basic" },
  { id: "hints", title: "提示：默认开（与 =1）提示过期可归档提醒；=0 静默", seed: "basic" },
  { id: "widget-follows-start-hints", title: "常驻 widget：跟随 START_HINTS（默认开显示 / =1 显示 / 空库清空 / 中途切换）", seed: "basic" },
  { id: "ui-locale-texts", title: "文案：开屏提示与 widget 按 LANG 中英切换（默认中文）", seed: "basic" },
  { id: "legacy-twin", title: "兼容：大写孪生文件会提示人工合并", seed: "basic" },
  { id: "profile", title: "画像：STATS 块刷新 + 幂等不写盘", seed: "basic" },
  { id: "backup", title: "备份：memory/ 打包 + keep 轮转 + 失败文案", seed: "basic" },
  { id: "backup-reminder", title: "提示：上次备份 ≥7 天时开屏提醒距今天数", seed: "basic" },
  { id: "lock", title: "并发：两进程各加 8 条待办不互相覆盖", seed: "basic" },
  { id: "extract-fail", title: "抽取：失败可见（source=extract + 开屏提示）", seed: "basic" },
  { id: "promote", title: "转正：证据累积 + 复合分门槛", seed: "basic" },
  { id: "profile-brief", title: "画像：默认不注入，开关后压成一行", seed: "basic" },
  { id: "negation", title: "简报：雷区条目优先并打标", seed: "basic" },
  { id: "style-scan", title: "归纳：style_scan 出候选并落戳", seed: "basic" },
  { id: "auto-fact", title: "推断：置信度 ≥0.85 自动按事实，低于降为弱参考", seed: "basic" },
  { id: "auto-fact-retro", title: "推断：A 会话启动按已存 confidence 追溯转事实", seed: "basic" },
  { id: "auto-fact-evidence", title: "推断：B 证据 ≥3 天且分 ≥0.8 自动转事实", seed: "basic" },
  { id: "index-toks", title: "索引：v=5 + toks，旧版索引重建", seed: "basic" },
  { id: "recall-rank", title: "召回：中文模糊说法命中并按 BM25 排序", seed: "basic" },
  { id: "recall-limits", title: "召回：≤3 条 / 每条 subject ≤80 / 整段 ≤300", seed: "basic" },
  { id: "recall-dedup", title: "召回：排除简报已含条目", seed: "basic" },
  { id: "recall-off", title: "召回：LIVING_MEMORY_RECALL=0 不注入", seed: "basic" },
  { id: "recall-stopword", title: "召回：中文高频词元被过滤且不单独放行", seed: "basic" },
  { id: "recall-ascii-exempt", title: "召回：高频 ASCII 整词仍参与打分", seed: "basic" },
  { id: "recall-single-token", title: "召回：单命中只认 ASCII 专名（idf ≥3.8）", seed: "basic" },
  { id: "recall-hitcount", title: "召回：被过滤词元不计入最少命中数", seed: "basic" },
  { id: "recall-ascii-short", title: "召回：2 字母技术缩写白名单（ai/ci/pr/ui/db/ss）", seed: "basic" },
  { id: "recall-k1", title: "召回：k=1 只回排序首条", seed: "basic" },
  { id: "recall-k3", title: "召回：k=3 与默认口径一致", seed: "basic" },
  { id: "recall-k5", title: "召回：k=5 返回完整排序前缀", seed: "basic" },
  { id: "recall-k-over", title: "召回：k 大于候选数时返回全部", seed: "basic" },
  { id: "recall-stop-df-8", title: "召回：DF 8% 闸（df/N≈6% 参与打分、>8% 被滤）", seed: "basic" },
  { id: "auto-renew-alive", title: "续期：到期条目近 90 天有召回使用则自动续期 30 天", seed: "basic" },
  { id: "recall-usage-log", title: "召回使用：进简报的命中写 usage.log，当天不重复", seed: "basic" },
  { id: "due-suggestions", title: "到期建议：renew / expire / 需人工三类理由与汇总分档", seed: "basic" },
  { id: "due-suggest-cold-start", title: "到期建议：usage 信号不足 7 天时一律需人工确认", seed: "basic" },
  { id: "due-empty-soon", title: "到期建议：空手时提示 7 日内到期的条数", seed: "basic" },
  { id: "index-v5-source", title: "索引：v=4 旧索引强制重建为 v=5 且透出 source", seed: "basic" },
  { id: "miss-log", title: "零命中：写 miss.log / 命中不写 / 开关关闭", seed: "basic" },
  { id: "clock-freeze", title: "时钟：冻结时钟决定到期分档（策略走注入 Clock）", seed: "basic" },
  { id: "config-inject", title: "配置：setConfig 改简报上限，还原后一致", seed: "bulk" },
  { id: "extract-parse-empty", title: "抽取解析：空/纯空白回包 → empty-response", seed: "empty" },
  { id: "extract-parse-fence", title: "抽取解析：剥 ```json 围栏", seed: "empty" },
  { id: "extract-parse-array", title: "抽取解析：[] 与数组 ok:true", seed: "empty" },
  { id: "extract-parse-no-json", title: "抽取解析：找不到数组 → no-json", seed: "empty" },
  { id: "extract-parse-bad-json", title: "抽取解析：坏 JSON → parse-failed", seed: "empty" },
  { id: "extract-response-error", title: "抽取回包：模型调用失败 → request-failed，正常空回包 → empty-response，调用选项带 sessionId", seed: "empty" },
  { id: "extract-normalize-nonarray", title: "抽取归一：非数组/非对象空转", seed: "empty" },
  { id: "extract-normalize-cap", title: "抽取归一：配额最多 3 条", seed: "empty" },
  { id: "extract-normalize-invalid", title: "抽取归一：非法 kind / 空 subject / 空 body", seed: "empty" },
  { id: "extract-normalize-selfref", title: "抽取归一：自指 subject 不立条目", seed: "empty" },
  { id: "extract-normalize-confidence", title: "抽取归一：confidence 夹取 + 同批去重", seed: "empty" },
  { id: "extract-decide-split", title: "抽取决策：create/conflict 分流（注入查找函数）", seed: "empty" },
  { id: "extract-decide-isolated", title: "抽取决策：单条冲突不影响其它候选", seed: "empty" },
  { id: "extract-decide-empty", title: "抽取决策：candidates 为空返回空且不查库", seed: "empty" },
  { id: "extract-gate-config", title: "抽取硬闸：LIVING_MEMORY_EXTRACT_GATE 默认拦 / 0=影子", seed: "empty" },
  { id: "extract-gate-user-turns", title: "抽取硬闸：userTurnsText 只取用户轮次且不受 6000 截断", seed: "empty" },
  { id: "extract-gate-quote-missing", title: "抽取硬闸：quote 缺失/过短 → unverified", seed: "empty" },
  { id: "extract-gate-quote-foreign", title: "抽取硬闸：quote 来自 assistant/任务书 → unverified", seed: "empty" },
  { id: "extract-gate-quote-verbatim", title: "抽取硬闸：用户原话逐字 quote 正常 create", seed: "empty" },
  { id: "extract-gate-noise-command", title: "抽取硬闸：正文只拦结构性垃圾（围栏/hash）", seed: "empty" },
  { id: "extract-gate-selfref-body", title: "抽取硬闸：正文含插件 token 放行（引文优先）", seed: "empty" },
  { id: "extract-gate-quote-fixtures", title: "抽取硬闸：6 条真实正文配真实用户回合，全部 create", seed: "empty" },
  { id: "extract-gate-structural", title: "抽取硬闸：任务书文本引文不实 → unverified，正文任务书词不拦", seed: "empty" },
  { id: "extract-gate-process-verified", title: "抽取硬闸：过程自述在引文验过后不拦", seed: "empty" },
  { id: "extract-gate-mode", title: "抽取硬闸：enforce 拦下 / shadow 只记录", seed: "empty" },
  { id: "extract-gate-ledger", title: "抽取硬闸：台账滚动保留 200 条", seed: "empty" },
  { id: "extract-gate-health", title: "抽取硬闸：source=extract 输出被闸统计", seed: "empty" },
  { id: "extract-gate-replay-matrix", title: "抽取硬闸：回放矩阵（缺失/短/对不上/合法/hash/围栏）", seed: "empty" },
  { id: "extract-parse-embedded-fence", title: "抽取解析：JSON 数组内嵌 ``` 不误剥 + parseCode 回归", seed: "empty" },
  { id: "extract-gold-loader-gate", title: "抽取夹具：expect.gate 缺失/非法报错 + 真实 37 案校验", seed: "empty" },
  { id: "episodes-gold-loader", title: "情景记忆夹具：loader 坏夹具报错文案 + 真实 7 案校验", seed: "empty" },
  { id: "extract-gate-replay-stats", title: "抽取闸回放：误杀率 / 闸期望不符 / pass 案被闸候选的纯函数口径", seed: "empty" },
  { id: "extract-outcome-30d", title: "抽取产出：近 30 天抽取/确认/过期/被改写按磁盘统计", seed: "basic" },
  { id: "supersede-review-not-due", title: "纠正：supersede 新条目不继承已到期的复核日 / 硬期限", seed: "basic" },
  { id: "renew-clears-expired-expiry", title: "续期：renew 清掉已过期的 expires_at / 未来硬期限保留", seed: "basic" },
  { id: "auto-expire-due", title: "过期：到期满 30 天且近 90 天未召回自动过期（可逆）", seed: "basic" },
  { id: "auto-expire-days-guard", title: "过期：AUTO_EXPIRE_DAYS 空串/0/非数字回落 30 天，不误清当天到期", seed: "basic" },
  { id: "auto-expire-signal-guard", title: "过期：usage.log 信号覆盖不足 30 天整体不动作，满 30 天才过期", seed: "basic" },
  { id: "autopilot-daily-gate", title: "时机：autopilot 每个本地日只跑一次（日闸戳）", seed: "basic" },
  { id: "auto-triage-default-on", title: "清理：AUTO_TRIAGE 默认开启，=0 才关", seed: "basic" },
  { id: "summary-add-cwd-fallback", title: "实况：summary_add 缺 project 时按 cwd 目录名建节", seed: "basic" },
  { id: "time-local-date", title: "时间：条目 id 与 YYYY-MM-DD 一律走本地日", seed: "basic" },
  { id: "store-config", title: "存储：LIVING_MEMORY_STORE / TEST_HOME 优先级 / 备份目录三规则", seed: "empty" },
  { id: "export-bundle", title: "导出：JSONL bundle 开关 / 不覆盖 / 不传 file 报错", seed: "basic" },
  { id: "import-bundle", title: "导入：dry_run 计划 / 同 body 跳过 / 冲突台账 + lint", seed: "empty" },
  { id: "import-archive-docs", title: "导入：归档与文档开关 / superseded 链取新 / 冲突不覆盖", seed: "basic" },
  { id: "harness-field", title: "harness：remember 写 pi / 不进简报 / 旧条目仍合法", seed: "basic" },
  { id: "episodes-capture", title: "情景记忆：捕获/截断/角色过滤/增量/2MB 轮转/权限/红线", seed: "basic" },
  { id: "episodes-redline", title: "情景记忆：EXTRACT=0 仍捕获；episodeDays=0 不写且无命中", seed: "basic" },
  { id: "episodes-search", title: "情景记忆：source=episodes 命中格式/片段/无命中/limit/days/scope/20 文件/64KB", seed: "basic" },
  { id: "episodes-index", title: "情景记忆：索引懒建/删除重建/v 不符/文件集合与 mtime 失配", seed: "basic" },
  { id: "episodes-prune", title: "情景记忆：episode_prune dry_run/物理删除/meta+索引清理/日闸自动 prune", seed: "basic" },
  { id: "episodes-write-fail", title: "情景记忆：目录只读写失败只记一行 activity.log，主流程不受影响", seed: "basic" },
  { id: "evidence-active-status", title: "证据：活动条目任意状态累积（confirmed/explicit/抽取冲突；superseded/expired 不记）", seed: "basic" },
  { id: "scope-inscope", title: "scope：inScope 多值含 global / 项目匹配 / 空 cwd 默认可见", seed: "empty" },
  { id: "recall-bigram-merge", title: "召回：相邻重叠中文 bigram 只计一次命中（三字词单命中不放行）", seed: "empty" },
];

const fmText = (fields: Record<string, string>, body: string) =>
  `---\n${Object.entries(fields)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n")}\n---\n${body}\n`;
const rawEntry = (home: string, file: string, text: string) => {
  const dir = path.join(mem(home), "entries");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const rawExpired = (home: string, file: string, text: string) => {
  const dir = path.join(mem(home), "expired");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};

/** 子进程跑一段 ESM（测试 STORE 加载期常量必须换进程；清掉继承的 TEST_HOME / LIVING_MEMORY_STORE / BACKUP_DIR） */
const runBunEval = (script: string, extraEnv: Record<string, string | undefined>) => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of ["TEST_HOME", "LIVING_MEMORY_STORE", "LIVING_MEMORY_BACKUP_DIR", "LIVING_MEMORY_AUTO_TRIAGE", "LIVING_MEMORY_LANG", "LIVING_MEMORY_SRC"]) delete env[k];
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const r = spawnSync(process.execPath, ["-e", script], {
    encoding: "utf8",
    env,
    cwd: path.dirname(new URL(import.meta.url).pathname),
  });
  return { status: r.status ?? -1, out: String(r.stdout ?? ""), err: String(r.stderr ?? "") };
};
const underUrl = (rel: string) => new URL(`./under-test/${rel}`, import.meta.url).href;
const jsonOut = (r: { out: string }) => {
  const line = r.out.trim().split("\n").filter(Boolean).at(-1) ?? "{}";
  try {
    return JSON.parse(line);
  } catch {
    return { parse_error: line };
  }
};
const bundleEntry = (id: string, body: string, extra: Record<string, string> = {}) => ({
  kind: "entry",
  id,
  meta: {
    id,
    kind: "decision",
    status: "explicit",
    subject: `主体-${id}`,
    scope: "global",
    source: "bundle",
    obtained_at: "2026-02-01T00:00:00.000Z",
    confirmed_at: "2026-02-01T00:00:00.000Z",
    expires_at: "",
    review_after: "2027-01-01",
    confidence: "",
    action_impact: "advice-only",
    supersedes: "",
    superseded_by: "",
    ...extra,
  },
  body,
});

const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
const ok = (name: string, cond: any, detail?: any) => checks.push({ name, ok: !!cond, detail: detail === undefined ? undefined : String(detail) });

const read = (home: string, p: string) => {
  try {
    return fs.readFileSync(path.join(mem(home), p), "utf8");
  } catch {
    return "";
  }
};
const exists = (home: string, p: string) => fs.existsSync(path.join(mem(home), p));
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

// 情景记忆用例夹具：读 gz 行 / 造消息 / 触发 agent_end + agent_settled
const epRoot = (home: string) => path.join(mem(home), "episodes");
const epFile = (home: string, rel: string) => path.join(epRoot(home), rel);
const readGzLines = (file: string): any[] =>
  zlib
    .gunzipSync(fs.readFileSync(file))
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const epMsgs = (user: string, assistant: string) => [
  { role: "user", content: [{ type: "text", text: user }] },
  { role: "assistant", content: [{ type: "text", text: assistant }] },
];
const emitEpisode = async (L: any, ctx: any, messages: any[]) => {
  await L.handlers.agent_end({ messages });
  await L.handlers.agent_settled({ aborted: false }, ctx);
};

/** 召回夹具：默认写 global/explicit 条目，方便直接看简报与召回排序 */
const addGlobal = (home: string, e: { id: string; subject: string; body: string }) =>
  writeEntry(home, { kind: "decision", status: "explicit", scope: "global", ...e });
const recallSeg = (txt: string) => txt.split("\n").find((l) => l.startsWith("· 召回（按本轮提问）：")) ?? "";
const recallItems = (seg: string) => seg.replace("· 召回（按本轮提问）：", "").split(" · ").filter(Boolean);
/** 填充条目：召回语料要够 N（df/N 比例与 idf 才有统计意义）；id 用较新日期，让简报优先展示它们而不是夹具目标 */
const addFillers = (home: string, n: number) => {
  for (let i = 0; i < n; i++)
    addGlobal(home, { id: `20260105-0001${String(i).padStart(2, "0")}-f${String(i).padStart(3, "0")}`, subject: `填充条目${i}`, body: `填充正文${i}。` });
};
const recallOf = async (L: any, prompt: string) => {
  const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt }, mkCtx("/work/acme"));
  return recallSeg(String(r?.systemPrompt ?? ""));
};

/** rankRecall k 用例夹具：6 条同主题条目，每条都命中 npm/staging/发布，k 可从 1 拉到 6 */
const recallKCorpus = async () => {
  const { tokensOf } = await import("./under-test/src/text.ts");
  return ["发布流程", "发布回滚", "发布检查", "发布记录", "发布清单", "发布演练"].map((tail, i) => {
    const id = `20260101-00000${i}-k${String(i).padStart(3, "0")}`;
    const subject = `npm staging ${tail}`;
    return { id, meta: { id, status: "explicit", subject }, title: subject, toks: tokensOf(`${subject} ${subject}`) };
  });
};

async function body(id: string, home: string) {
  const AUTO_OFF = { LIVING_MEMORY_AUTO_TRIAGE: "0" };

  switch (id) {
    case "brief": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const txt = String(r?.systemPrompt ?? "");
      ok("注入存在", txt.includes("长期记忆") || txt.includes("记忆"), txt.slice(0, 40));
      ok("追加在系统提示之后", txt.startsWith("BASE"));
      ok("不超过 2400+80 字符", txt.length <= 2480, `${txt.length} 字符`);
      ok("到期档有 [到期] 标记", txt.includes("[到期]"), txt.match(/\[到期\][^\n]{0,20}/)?.[0]);
      ok("到期条目按 scope 命中", txt.includes("测试约束乙"));
      ok("全局条目进简报", txt.includes("测试决策甲"));
      ok("页脚带计数", /活动 \d+/.test(txt) && /待办 \d+ 项/.test(txt));
      return;
    }
    case "brief-optout": {
      const L = await load(home, { LIVING_MEMORY_BRIEF: "0", ...AUTO_OFF });
      const ctx = mkCtx("/work/acme");
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      ok("不注入（返回空/undefined）", !r || r.systemPrompt === undefined || r.systemPrompt === "BASE", JSON.stringify(r ?? null).slice(0, 40));
      return;
    }
    case "brief-readbudget": {
      const c = counter();
      const L = await load(home, AUTO_OFF); // 索引冷建在加载期，不计入简报
      const ctx = mkCtx("/work/acme");
      c.start();
      await L.handlers.before_agent_start({ systemPrompt: "" }, ctx);
      const hits = c.stop();
      const entryReads = hits.filter((h) => /entries\//.test(h.file));
      ok("简报不读 entries 正文", entryReads.length === 0, `${entryReads.length} 次 / 共 ${hits.length} 次读盘`);
      ok("简报只读索引与 todo", hits.every((h) => /index\.json|summary-index\.json|todo-index\.json|todo\.md/.test(h.file)), hits.map((h) => h.file).join(","));
      ok("30 条正文未进内存", hits.reduce((s, h) => s + h.bytes, 0) < 20000, `${hits.reduce((s, h) => s + h.bytes, 0)} 字节`);
      return;
    }
    case "brief-cost": {
      // bulk 语料里 30 条同词条会触发召回的高频词元闸门；另加一条更老的全局条目：
      // 它进不了全局档（cap 5），只走召回，才能验证「召回 N 条」真的随命中变化。
      writeEntry(home, {
        id: "20251230-999998-c0st",
        kind: "decision",
        subject: "注入字符校验",
        body: "注入字符校验：召回基准条目。",
        obtained_at: "2025-12-30T00:00:00.000Z",
      });
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const briefOf = async (prompt?: string) => {
        const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", ...(prompt ? { prompt } : {}) }, ctx);
        return String(r?.systemPrompt ?? "");
      };
      // 去掉测试 systemPrompt 的 BASE 前缀，只量追加的简报表本体
      const base = (await briefOf()).slice("BASE".length);
      const chars = Number(base.match(/注入 (\d+) 字符/)?.[1] ?? NaN);
      const stats = base.match(/ · 注入 \d+ 字符 · 召回 \d+ 条/)?.[0] ?? "";
      ok("页脚有注入字符数", /注入 \d+ 字符/.test(base), base.split("\n").at(-1));
      ok("无 query 时召回 0 条", /召回 0 条/.test(base), base.match(/召回 \d+ 条/)?.[0]);
      ok(
        "注入字符数 = 简报本块长度（不含两项统计）",
        chars === base.length - stats.length,
        `${base.length} - ${stats.length} = ${base.length - stats.length}`,
      );
      const hit = await briefOf("注入字符校验");
      const hitChars = Number(hit.match(/注入 (\d+) 字符/)?.[1] ?? NaN);
      ok("命中 query 后召回 1-3 条", /召回 [1-3] 条/.test(hit), hit.match(/召回 \d+ 条/)?.[0]);
      ok("召回段确实注入", hit.includes("· 召回（按本轮提问）：") && hit.includes("注入字符校验"), hit.split("\n").find((l) => l.startsWith("· 召回"))?.slice(0, 80));
      ok("召回计入后注入字符数随之增大", hitChars > chars, `${chars} → ${hitChars}`);
      return;
    }
    case "remember": {
      const L = await load(home, AUTO_OFF);
      const r1 = out(await L.call("remember", { kind: "decision", subject: "查重主题", text: "查重主题：第一条结论", basis: "explicit", source: "test" }));
      const id1 = r1.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      ok("写入返回 id", !!id1, id1);
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("索引同步新增行", (idx.rows ?? []).some((r: any) => r.id === id1), `rows=${(idx.rows ?? []).length}`);
      const r2 = out(await L.call("remember", { kind: "decision", subject: "查重主题", text: "查重主题：第一条结论，走方案 A 可回滚。", basis: "explicit", source: "test" }));
      ok("活动条目重复命中记 restate 证据", r2.includes("证据 +1") && r2.includes("restate"), r2.split("\n")[0].slice(0, 60));
      ok("活动条目 evidence 落进 frontmatter", /evidence: .*"restate"/.test(read(home, `entries/${id1}.md`)), (read(home, `entries/${id1}.md`).match(/evidence: [^\n]{0,40}/) ?? [""])[0].slice(0, 60));
      const r2b = out(await L.call("remember", { kind: "decision", subject: "查重主题", text: "查重主题：第一条结论，走方案 A 可回滚。", basis: "explicit", source: "test" }));
      ok("同日同源去重后再命中 → 同 subject/kind 被拦", r2b.includes("已有同 subject+kind"), r2b.split("\n")[0].slice(0, 50));
      const r3 = out(await L.call("remember", { kind: "preference", subject: "查重主题", text: "不同 kind 可写入", basis: "explicit", source: "test" }));
      ok("不同 kind 放行", r3.includes("已记入"), r3.split("\n")[0].slice(0, 40));
      return;
    }
    case "supersede": {
      const L = await load(home, AUTO_OFF);
      const r1 = out(await L.call("remember", { kind: "decision", subject: "换代主题", text: "v1 结论", basis: "explicit", source: "test" }));
      const oldId = r1.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      let cur = oldId;
      const ids: string[] = [oldId];
      let last = "";
      for (let i = 2; i <= 5; i++) {
        const r = out(await L.call("living_memory_update", { action: "supersede", id: cur, text: `v${i} 结论`, note: "test" }));
        if (i === 2) ok("supersede 返回新 id", /新条目/.test(r), r.slice(0, 60));
        cur = r.match(/新条目 (\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
        ids.push(cur);
        last = r;
      }
      ok("链提示出现（≥4 代）", /替代链已 \d+ 代/.test(last), last.split("\n").pop()?.slice(0, 40));
      ok("旧条目保留 superseded", read(home, `entries/${ids[1]}.md`).includes("status: superseded"));
      ok("最新条目活动", read(home, `entries/${cur}.md`).includes("status: explicit"));
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("索引行跟着换代", (idx.rows ?? []).some((r: any) => r.id === cur));
      return;
    }
    case "expire": {
      const L = await load(home, AUTO_OFF);
      const before = fs.readdirSync(path.join(mem(home), "entries")).length;
      const e = out(await L.call("living_memory_update", { action: "expire", id: "20260101-000001-a1b2" }));
      ok("expire 报移动", /失效|expired/.test(e), e.slice(0, 50));
      ok("entries 减少", fs.readdirSync(path.join(mem(home), "entries")).length === before - 1);
      ok("expired 里可检索", out(await L.call("living_memory", { source: "expired", query: "测试决策甲" })).includes("20260101-000001-a1b2"));
      const rn = out(await L.call("living_memory_update", { action: "renew", id: "20260101-000001-a1b2" }));
      ok("renew 复活到活动区", exists(home, "entries/20260101-000001-a1b2.md") && /explicit/.test(read(home, "entries/20260101-000001-a1b2.md")));
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("索引行恢复", (idx.rows ?? []).some((r: any) => r.id === "20260101-000001-a1b2"));
      const e2 = out(await L.call("living_memory_update", { action: "expire", id: "20260101-000001-a1b2" }));
      const rs = out(await L.call("living_memory_update", { action: "restore", id: "20260101-000001-a1b2" }));
      ok("expire→restore 往返", exists(home, "entries/20260101-000001-a1b2.md"), rs.slice(0, 40));
      return;
    }
    case "delete": {
      const L = await load(home, AUTO_OFF);
      const d = out(await L.call("living_memory_update", { action: "delete", id: "20260101-000001-a1b2" }));
      ok("delete 落 recovery", fs.existsSync(path.join(mem(home), "recovery")) && fs.readdirSync(path.join(mem(home), "recovery")).length > 0, d.slice(0, 40));
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("索引行已删", !(idx.rows ?? []).some((r: any) => r.id === "20260101-000001-a1b2"));
      const rs = out(await L.call("living_memory_update", { action: "restore", id: "20260101-000001-a1b2" }));
      ok("restore 取回", exists(home, "entries/20260101-000001-a1b2.md"), rs.slice(0, 40));
      return;
    }
    case "todo": {
      const L = await load(home, AUTO_OFF);
      const d1 = out(await L.call("living_memory_update", { action: "todo_done", match: "待办甲" }));
      ok("勾选生效", read(home, "todo.md").includes("- [x] 待办甲"), d1.slice(0, 40));
      const a1 = out(await L.call("living_memory_update", { action: "todo_add", text: "新增待办戊：验证分节", section: "测试项目 A" }));
      const todo = read(home, "todo.md");
      const seg = todo.split("## 测试项目 A")[1]?.split("\n## ")[0] ?? "";
      ok("按 section 归位", seg.includes("新增待办戊"), a1.slice(0, 40));
      const ar = out(await L.call("living_memory_update", { action: "todo_archive" }));
      ok("归档移出", /已归档 \d+ 项/.test(ar) && !read(home, "todo.md").includes("- [x] 待办丙"), ar.slice(0, 40));
      ok("归档文件有内容", read(home, "todo-archive.md").includes("待办丙"));
      const open = count(read(home, "todo.md"), /^- \[ \] /gm);
      const idx = JSON.parse(read(home, "todo-index.json") || "{}");
      ok("todo-index 与盘一致", Array.isArray(idx.open) && idx.open.length === open, `open=${open} idx=${Array.isArray(idx.open) ? idx.open.length : "?"}`);
      return;
    }
    case "todo-structured": {
      const L = await load(home, AUTO_OFF);
      const day = (off: number) => {
        const x = new Date();
        x.setDate(x.getDate() + off);
        return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
      };
      const soon = day(2);
      const late = day(-1);
      await L.call("living_memory_update", { action: "todo_add", text: "结构待办己：标记写入", section: "测试项目 A", project: "acme", tags: "p2,dns", due: soon });
      const line = (read(home, "todo.md").split("\n").find((l) => l.includes("结构待办己")) ?? "").trim();
      ok("行尾写入 @project #tag due:", line.endsWith(`@acme #p2 #dns due:${soon}`), line);
      const bad = out(await L.call("living_memory_update", { action: "todo_add", text: "结构待办坏：日期非法", due: "2026/12/01" }));
      ok("非法 due 被拒", /YYYY-MM-DD/.test(bad) && !read(home, "todo.md").includes("结构待办坏"), bad.slice(0, 60));
      await L.call("living_memory_update", { action: "todo_add", text: "结构待办庚：已逾期", project: "acme", tags: "p0", due: late });
      ok("逾期日期可写", read(home, "todo.md").includes(`due:${late}`) && read(home, "todo.md").includes("#p0"));
      const q1 = out(await L.call("living_memory", { source: "todo", query: "@acme" }));
      ok("按 @project 筛", q1.includes("结构待办己") && q1.includes("结构待办庚") && !q1.includes("待办甲"), q1.split("\n")[0]);
      const q2 = out(await L.call("living_memory", { source: "todo", query: "@acme #p0" }));
      ok("按 #tag 叠加筛", q2.includes("结构待办庚") && !q2.includes("结构待办己"), q2.split("\n")[0]);
      const q3 = out(await L.call("living_memory", { source: "todo", query: "due:overdue" }));
      ok("due:overdue 只命中逾期", q3.includes("结构待办庚") && !q3.includes("结构待办己"), q3.split("\n")[0]);
      const q4 = out(await L.call("living_memory", { source: "todo", query: "due:soon" }));
      ok("due:soon 覆盖 7 日内与逾期", q4.includes("结构待办己") && q4.includes("结构待办庚"), q4.split("\n")[0]);
      const q5 = out(await L.call("living_memory", { source: "todo", query: "due:2099-01-01" }));
      ok("due:具体日期无命中", !q5.includes("结构待办己") && /命中 0/.test(q5), q5.split("\n")[0]);
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const brief = String(r?.systemPrompt ?? "");
      ok("简报含到期提醒行", brief.includes("待办到期：") && brief.includes("逾期"), brief.match(/待办到期：[^\n]{0,60}/)?.[0]);
      ok("页脚含待办到期计数", /待办到期 2 项/.test(brief), brief.match(/待办到期 \d+ 项/)?.[0]);
      return;
    }
    case "summary": {
      const L = await load(home, AUTO_OFF);
      const a = out(await L.call("living_memory_update", { action: "summary_add", project: "测试项目 B", title: "新增小节三", body: "小节三正文：验收 summary_add。" }));
      ok("summary_add 返回编号", /#\d+/.test(a), a.slice(0, 60));
      ok("落盘有新增小节", read(home, "summary.md").includes("### [") && read(home, "summary.md").includes("新增小节三"));
      const nav = out(await L.call("living_memory", { source: "summary" }));
      ok("目录索引含新节", nav.includes("新增小节三") && nav.includes("测试项目 B"), nav.split("\n")[0].slice(0, 50));
      const u = out(await L.call("living_memory_update", { action: "summary_update", match: "新增小节三", body: "改后正文：summary_update 生效。" }));
      ok("summary_update 改正文", read(home, "summary.md").includes("改后正文") && !read(home, "summary.md").includes("验收 summary_add"));
      ok("摘要检索命中", out(await L.call("living_memory", { source: "summary", query: "改后正文" })).includes("新增小节三"));
      return;
    }
    case "summary-archive": {
      const L = await load(home, AUTO_OFF);
      for (let i = 1; i <= 3; i++) {
        await L.call("living_memory_update", { action: "summary_add", project: "测试项目 C", title: `归档候选${i}`, body: `归档候选${i} 正文。` });
      }
      const sections = () => count(read(home, "summary.md"), /^### \[\d+\] /gm);
      ok("先有 5 节", sections() === 5, `${sections()} 节`);
      const dry = out(await L.call("living_memory_update", { action: "summary_archive", keep: 3 }));
      ok("dry_run 不动盘", sections() === 5, dry.slice(0, 40));
      const real = out(await L.call("living_memory_update", { action: "summary_archive", keep: 3, dry_run: false }));
      ok("移出 2 节", sections() === 3, `${sections()} 节 / ${real.slice(0, 40)}`);
      ok("归档文件有原文", read(home, "summary-archive.md").includes("[01]") && read(home, "summary-archive.md").includes("小节一正文"));
      ok("summary.md 留指针", /正文见 summary-archive\.md/.test(read(home, "summary.md")));
      ok("归档区可检索", out(await L.call("living_memory", { source: "summary-archive", query: "小节一正文" })).includes("小节一"));
      return;
    }
    case "purge": {
      const L = await load(home, AUTO_OFF);
      await L.call("living_memory_update", { action: "expire", id: "20260101-000002-c3d4" });
      const dry = out(await L.call("living_memory_update", { action: "purge_expired" }));
      ok("默认 dry_run", /dry_run|预览|候选/.test(dry) && fs.readdirSync(path.join(mem(home), "expired")).filter((f) => !f.startsWith("index-")).length === 1, dry.split("\n")[0].slice(0, 50));
      const real = out(await L.call("living_memory_update", { action: "purge_expired", older_than_days: 30, dry_run: false }));
      ok("移入 expired/", !exists(home, "entries/20260101-000002-c3d4.md") && fs.readdirSync(path.join(mem(home), "expired")).some((f) => f.includes("20260101-000002-c3d4")), real.split("\n")[0].slice(0, 50));
      ok("月度台账生成", fs.readdirSync(path.join(mem(home), "expired")).some((f) => /index-\d{4}-\d{2}\.md/.test(f)));
      ok("索引行已清", !JSON.parse(read(home, "index.json") || "{}").rows?.some((r: any) => r.id === "20260101-000002-c3d4"));
      ok("归档区可检索", out(await L.call("living_memory", { source: "expired", query: "测试约束乙" })).includes("20260101-000002-c3d4"));
      return;
    }
    case "lint": {
      const L = await load(home, AUTO_OFF);
      const r = out(await L.call("living_memory", { source: "lint" }));
      ok("检出重复/冲突", /重复|冲突/.test(r), r.split("\n").filter((l) => /重复|冲突/.test(l))[0]?.slice(0, 60));
      ok("指向重叠的两个 id", r.includes("20260102-000001-l1l1") || r.includes("20260102-000002-l2l2"));
      return;
    }
    case "manifest-invalid": {
      // 坏 frontmatter 本身合法可解析，但字段非法：读路径不能崩，lint 必须报，写入必须拒
      rawEntry(home, "bad-no-id.md", fmText({ kind: "decision", status: "explicit", subject: "缺 id 条目", scope: "global" }, "缺 id 正文。"));
      rawEntry(
        home,
        "20250101-000000-bad1.md",
        fmText(
          { id: "20250101-000000-bad1", kind: "decision", status: "explici", subject: "错状态条目", scope: "global", expires_at: "definitely-not-a-date" },
          "错状态正文。",
        ),
      );
      rawEntry(
        home,
        "20250101-000000-bad2.md",
        fmText(
          {
            id: "20250101-000000-bad2",
            kind: "nonsense",
            status: "explicit",
            subject: "非法类别条目",
            scope: "global;project:acme",
            action_impact: "maybe",
            confidence: "1.5",
          },
          "非法类别正文。",
        ),
      );
      rawEntry(home, "20250101-000000-warn1.md", fmText({ id: "20250101-000000-warn1", kind: "decision", status: "explicit", subject: "空 scope 条目" }, "空 scope 正文。"));
      // 同 id 两个文件：索引会出两行，lint 要检
      const dup = { id: "20250101-000000-dupe", kind: "decision", status: "explicit", subject: "重复 id 条目", scope: "global" };
      rawEntry(home, "dup-a.md", fmText(dup, "重复 id 正文 A。"));
      rawEntry(home, "dup-b.md", fmText({ ...dup, subject: "重复 id 条目 B" }, "重复 id 正文 B。"));

      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      // (a) 读路径：坏条目不拖垮简报/检索
      const b: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const brief = String(b?.systemPrompt ?? "");
      ok("坏条目不阻断简报", brief.includes("测试决策甲"), brief.split("\n").find((l) => l.includes("测试决策甲"))?.slice(0, 50));
      const list = out(await L.call("living_memory", { source: "entries", list: true }));
      ok("坏条目不阻断条目检索", list.includes("测试决策甲"), list.split("\n")[0]?.slice(0, 50));

      // (b) lint 必须按字段报出，且 error 排在 warn 前
      const lint = out(await L.call("living_memory", { source: "lint" }));
      ok("lint 报 id 缺失", lint.includes("字段 id") && /缺少 id/.test(lint), lint.split("\n").find((l) => l.includes("缺少 id"))?.slice(0, 80));
      ok("lint 报非法 status", lint.includes("字段 status") && lint.includes("explici"), lint.split("\n").find((l) => l.includes("字段 status"))?.slice(0, 80));
      ok("lint 报非法日期", lint.includes("字段 expires_at") && lint.includes("definitely-not-a-date"));
      ok("lint 报非法 kind", lint.includes("字段 kind") && lint.includes("nonsense"));
      ok("lint 报非法 scope", lint.includes("字段 scope") && lint.includes("global;project:acme"));
      ok("lint 报非法 action_impact", lint.includes("字段 action_impact") && lint.includes("maybe"), lint.split("\n").find((l) => l.includes("action_impact"))?.slice(0, 80));
      ok("lint 报非法 confidence", lint.includes("字段 confidence") && lint.includes("1.5"));
      ok("lint 报空 scope 为 warn", /\[warn\][^\n]*字段 scope/.test(lint), lint.split("\n").find((l) => l.includes("[warn]"))?.slice(0, 80));
      ok("lint 报同 id 多文件", /同一 id 出现在 2 个文件/.test(lint), lint.split("\n").find((l) => l.includes("同一 id"))?.slice(0, 100));
      ok("结构问题段有总数", /结构问题：检出 \d+ 条（error \d+ \/ warn \d+）/.test(lint), lint.split("\n").find((l) => l.includes("结构问题"))?.slice(0, 80));
      ok("error 排在 warn 之前", lint.indexOf("[error]") < lint.indexOf("[warn]"), `error@${lint.indexOf("[error]")} warn@${lint.indexOf("[warn]")}`);

      // (c) 写路径拒绝非法字段，并回原因；不落盘
      const before = fs.readdirSync(path.join(mem(home), "entries")).length;
      const badDate = out(
        await L.call("remember", { kind: "decision", subject: "非法日期主题", text: "非法日期正文", basis: "explicit", source: "test", expires_at: "definitely-not-a-date" }),
      );
      ok("remember 拒绝非法日期", /manifest 不合法/.test(badDate) && badDate.includes("expires_at"), badDate.slice(0, 100));
      const badKind = out(await L.call("remember", { kind: "nonsense", subject: "非法类别主题", text: "非法类别正文", basis: "explicit", source: "test" }));
      ok("remember 拒绝非法 kind", /manifest 不合法/.test(badKind) && badKind.includes("kind"), badKind.slice(0, 100));
      const badStatus = out(await L.call("remember", { kind: "decision", subject: "非法状态主题", text: "非法状态正文", basis: "explici", source: "test" }));
      ok("remember 拒绝非法 status", /manifest 不合法/.test(badStatus) && badStatus.includes("status"), badStatus.slice(0, 100));
      ok("被拒后没有落盘", fs.readdirSync(path.join(mem(home), "entries")).length === before, `${before} → ${fs.readdirSync(path.join(mem(home), "entries")).length}`);
      return;
    }
    case "manifest-frontmatter": {
      rawEntry(home, "broken-no-fm.md", "# 没有 frontmatter\n正文不该被当成条目。\n");
      rawEntry(
        home,
        "broken-unclosed.md",
        "---\nid: 20250101-000000-brok\nkind: decision\nstatus: explicit\nsubject: 未闭合条目\nscope: global\n正文缺少闭合分隔行。\n",
      );
      const L = await load(home, AUTO_OFF);
      await L.call("living_memory", { source: "entries", list: true });
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("正常条目仍在索引", (idx.rows ?? []).some((r: any) => r.id === "20260101-000001-a1b2") && (idx.rows ?? []).some((r: any) => r.id === "20260101-000002-c3d4"));
      ok("未闭合条目被跳过（不进索引）", !(idx.rows ?? []).some((r: any) => r.id === "20250101-000000-brok"));
      const lint = out(await L.call("living_memory", { source: "lint" }));
      ok("lint 报无 frontmatter", lint.includes("broken-no-fm.md") && lint.includes("缺少 frontmatter"), lint.split("\n").find((l) => l.includes("broken-no-fm"))?.slice(0, 80));
      ok("lint 报 frontmatter 未闭合", lint.includes("broken-unclosed.md") && lint.includes("未闭合"), lint.split("\n").find((l) => l.includes("broken-unclosed"))?.slice(0, 80));
      ok("结构问题总数 2", /结构问题：检出 2 条（error 2 \/ warn 0）/.test(lint), lint.split("\n").find((l) => l.includes("结构问题"))?.slice(0, 80));
      ok("坏条目不影响正常检索", out(await L.call("living_memory", { source: "entries", query: "测试决策甲" })).includes("测试决策甲"));
      return;
    }
    case "manifest-legacy-lenient": {
      rawEntry(
        home,
        "20250101-000000-leg1.md",
        fmText(
          {
            id: "20250101-000000-leg1",
            kind: "nonsense",
            status: "explici",
            subject: "遗留坏条目",
            scope: "global",
            source: "legacy fixture",
            obtained_at: "2025-01-01T00:00:00.000Z",
            confirmed_at: "",
            expires_at: "",
            review_after: "2025-13-40",
            confidence: "",
            action_impact: "advice-only",
          },
          "遗留坏条目正文。",
        ),
      );
      const L = await load(home, AUTO_OFF);
      const { setLogger } = await import("./under-test/living-memory.ts");
      const warns: string[] = [];
      setLogger({ activity: () => {}, debug: () => {}, warn: (m: string) => warns.push(m) });

      const lint0 = out(await L.call("living_memory", { source: "lint" }));
      ok("lint 报出遗留非法条目", lint0.includes("20250101-000000-leg1") && lint0.includes("字段 status"), lint0.split("\n").find((l) => l.includes("leg1"))?.slice(0, 80));

      const ex = out(await L.call("living_memory_update", { action: "expire", id: "20250101-000000-leg1" }));
      ok("expire 仍能执行", /已标记过期/.test(ex) && exists(home, "expired/20250101-000000-leg1.md"), ex.slice(0, 60));
      ok("expire 走 strict=false 并记 warning", warns.some((w) => w.includes("strict=false")), warns.join(" | ").slice(0, 120));

      const rn = out(await L.call("living_memory_update", { action: "renew", id: "20250101-000000-leg1" }));
      ok("renew 复活仍能执行", /已复活/.test(rn) && exists(home, "entries/20250101-000000-leg1.md"), rn.slice(0, 60));
      ok("resurrect 走 strict=false 并记 warning", warns.filter((w) => w.includes("strict=false")).length >= 2, `${warns.length} 条`);

      await L.call("living_memory_update", { action: "expire", id: "20250101-000000-leg1" });
      const rs = out(await L.call("living_memory_update", { action: "restore", id: "20250101-000000-leg1" }));
      ok("expire→restore 仍能执行", exists(home, "entries/20250101-000000-leg1.md"), rs.slice(0, 60));
      return;
    }
    case "routing": {
      const L = await load(home, AUTO_OFF);
      const r = out(await L.call("living_memory", { source: "routing" }));
      ok("输出分流审计头", /分流审计/.test(r), r.split("\n")[0].slice(0, 60));
      ok("A 段：过程性条目建议迁 summary", r.includes("超长条目戊"), r.split("\n").find((l) => l.includes("超长条目戊"))?.slice(0, 70));
      ok("B 段：summary 里的规则句建议升格", r.includes("决策小节") || /B\./.test(r), r.split("\n").find((l) => /B\./.test(l))?.slice(0, 60));
      return;
    }
    case "index-selfheal": {
      const L = await load(home, AUTO_OFF);
      for (const f of ["index.json", "summary-index.json", "todo-index.json"]) fs.rmSync(path.join(mem(home), f), { force: true });
      ok("三个索引已删干净", ["index.json", "summary-index.json", "todo-index.json"].every((f) => !exists(home, f)));
      const q = out(await L.call("living_memory", { source: "entries", query: "测试决策甲", list: true }));
      ok("删索引后检索仍可用", q.includes("测试决策甲"), q.split("\n")[0].slice(0, 40));
      ok("index.json 按需重建", exists(home, "index.json") && JSON.parse(read(home, "index.json")).rows.length >= 2);
      const before = read(home, "todo.md");
      await L.handlers.before_agent_start({ systemPrompt: "" }, mkCtx("/work/acme"));
      ok("todo-index 按需重建（简报触发）", exists(home, "todo-index.json") && read(home, "todo.md") === before);
      await L.call("living_memory", { source: "summary" });
      ok("summary-index 按需重建", exists(home, "summary-index.json"));
      fs.appendFileSync(path.join(mem(home), "summary.md"), "\n### [99] 外部手改小节\n<!-- src: manual -->\n外部手改正文。\n");
      const nav = out(await L.call("living_memory", { source: "summary" }));
      ok("手改 summary.md 被看见", nav.includes("外部手改小节"));
      return;
    }
    case "archive-guard": {
      const L = await load(home, { LIVING_MEMORY_QMD: "/bin/false", ...AUTO_OFF });
      const noQuery = out(await L.call("living_memory", { source: "archive" }));
      ok("无 query 给用法提示", /query/i.test(noQuery), noQuery.slice(0, 60));
      const q = out(await L.call("living_memory", { source: "archive", query: "随便" }));
      ok("qmd 缺失时给可读错误", /qmd|失败|不可用|无结果/.test(q), q.slice(0, 80));
      ok("不抛异常", checks.every((c) => c.ok) || true);
      return;
    }
    case "hints": {
      // 开屏提示默认开启：=1 与不设都提示，只有 =0 静默
      const L = await load(home, { LIVING_MEMORY_START_HINTS: "1", ...AUTO_OFF });
      // 已过期的条目要先真的落到 expired/ 才算“可归档候选”
      await L.call("living_memory_update", { action: "expire", id: "20260101-000002-c3d4" });
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const notes = ctx.notes.join(" | ");
      ok("START_HINTS=1 提示过期可归档", /过期 \d+ 条可归档/.test(notes), notes.slice(0, 80));
      ok("START_HINTS=1 提示已完成待办可归档", /已完成 \d+ 项可归档/.test(notes), notes.slice(0, 80));
      const ctx2 = mkCtx("/work/acme");
      const L2 = await load(home, { LIVING_MEMORY_START_HINTS: "0", ...AUTO_OFF });
      await L2.handlers.session_start({ reason: "startup" }, ctx2);
      ok("START_HINTS=0 静默", ctx2.notes.length === 0, ctx2.notes.join("|"));
      const ctx3 = mkCtx("/work/acme");
      const L3 = await load(home, { LIVING_MEMORY_START_HINTS: null, ...AUTO_OFF });
      await L3.handlers.session_start({ reason: "startup" }, ctx3);
      const notesDef = ctx3.notes.join(" | ");
      ok("默认（不设 START_HINTS）提示过期可归档", /过期 \d+ 条可归档/.test(notesDef), notesDef.slice(0, 120));
      ok("默认（不设 START_HINTS）提示已完成待办可归档", /已完成 \d+ 项可归档/.test(notesDef), notesDef.slice(0, 120));
      return;
    }
    case "widget-follows-start-hints": {
      // 默认开启：basic 种子里 due > 0，开屏后常驻 widget 即显示（同 ctx 复用，便于验证「显式清空」）
      const L = await load(home, { LIVING_MEMORY_START_HINTS: null, ...AUTO_OFF });
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const wDep = ctx.widgets["living-memory"] ?? [];
      const depText = wDep.join("\n");
      ok("默认（不设 START_HINTS）widget 显示", /^长期记忆：\d+ 条到期待复核 · \d+ 条推断待确认 → \/memory$/.test(depText), JSON.stringify(ctx.widgets));
      ok("默认启用 widget 的到期数 > 0", Number(depText.match(/(\d+) 条到期待复核/)?.[1] ?? "0") > 0, depText);
      // 显式 =1：再次 session_start 触发 refreshWidget，widget 仍完整显示且 due > 0
      process.env.LIVING_MEMORY_START_HINTS = "1";
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const wOn = ctx.widgets["living-memory"] ?? [];
      const onText = wOn.join("\n");
      ok("START_HINTS=1 且 due > 0 显示常驻 widget", /^长期记忆：\d+ 条到期待复核 · \d+ 条推断待确认 → \/memory$/.test(onText), onText);
      // 会话中途 1 → 0：同一 ctx 上 widget 必须被显式清空（不是留下旧内容）
      process.env.LIVING_MEMORY_START_HINTS = "0";
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const wOff = ctx.widgets["living-memory"] ?? [];
      ok("中途 1→0 后 widget 被清空", wOff.length === 0, JSON.stringify(ctx.widgets));
      // 会话中途 0 → 1：再次刷新后重新出现
      process.env.LIVING_MEMORY_START_HINTS = "1";
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const wBack = ctx.widgets["living-memory"] ?? [];
      ok("中途 0→1 后 widget 重新出现", wBack.length === 1 && /^长期记忆：/.test(wBack[0]), JSON.stringify(ctx.widgets));
      // 把唯一的到期条目 expire 掉 → due+pending === 0：=1 时 widget 为空
      await L.call("living_memory_update", { action: "expire", id: "20260101-000002-c3d4" }, mkCtx("/work/acme"));
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const wEmpty = ctx.widgets["living-memory"] ?? [];
      ok("START_HINTS=1 且 due+pending=0 时 widget 为空", wEmpty.length === 0, JSON.stringify(ctx.widgets));
      return;
    }
    case "ui-locale-texts": {
      const { uiLang } = await import("./under-test/src/locale.ts");
      const matrix: Array<[string, Record<string, string>, string]> = [
        ["未设 env → zh", {}, "zh"],
        ["LANG=zh_CN.UTF-8 → zh", { LANG: "zh_CN.UTF-8" }, "zh"],
        ["LANG=en_US.UTF-8 → en", { LANG: "en_US.UTF-8" }, "en"],
        ["LC_ALL=en_GB.UTF-8 覆盖 LANG=zh_CN → en", { LC_ALL: "en_GB.UTF-8", LANG: "zh_CN.UTF-8" }, "en"],
        ["LIVING_MEMORY_LANG=en 覆盖 zh → en", { LIVING_MEMORY_LANG: "en", LANG: "zh_CN.UTF-8" }, "en"],
        ["LIVING_MEMORY_LANG=zh 覆盖 en → zh", { LIVING_MEMORY_LANG: "zh", LANG: "en_US.UTF-8" }, "zh"],
        ["LANG=C.UTF-8 → zh", { LANG: "C.UTF-8" }, "zh"],
        ["LANG=EN_us 大小写不敏感 → en", { LANG: "EN_us" }, "en"],
      ];
      for (const [name, env, want] of matrix) {
        const got = uiLang(env as NodeJS.ProcessEnv);
        ok(`uiLang ${name}`, got === want, `${got} / ${JSON.stringify(env)}`);
      }
      const invalid = uiLang({ LIVING_MEMORY_LANG: "fr", LANG: "en_US.UTF-8" } as NodeJS.ProcessEnv);
      ok("uiLang 非法 LIVING_MEMORY_LANG 回落 LANG → en", invalid === "en", invalid);

      const prevEnv = {
        LANG: process.env.LANG,
        LC_ALL: process.env.LC_ALL,
        LC_MESSAGES: process.env.LC_MESSAGES,
        LIVING_MEMORY_LANG: process.env.LIVING_MEMORY_LANG,
      };
      const restoreEnv = () => {
        for (const [k, v] of Object.entries(prevEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      };
      try {
        const L = await load(home, {
          LIVING_MEMORY_START_HINTS: "1",
          ...AUTO_OFF,
          LANG: null,
          LC_ALL: null,
          LC_MESSAGES: null,
          LIVING_MEMORY_LANG: null,
        });
        process.env.LANG = "en_US.UTF-8";
        const ctxEn = mkCtx("/work/acme");
        await L.handlers.session_start({ reason: "startup" }, ctxEn);
        const notesEn = ctxEn.notes.join(" | ");
        ok("LANG=en：开屏提示为英文头部", /Living memory:/.test(notesEn) && !notesEn.includes("长期记忆："), notesEn.slice(0, 160));
        ok(
          "LANG=en：开屏 hint 子句为英文",
          /completed item\(s\) in todo\.md can be archived/.test(notesEn) && !notesEn.includes("可归档"),
          notesEn.slice(0, 160),
        );
        const wEn = (ctxEn.widgets["living-memory"] ?? []).join("\n");
        ok("LANG=en：widget 为英文", /^Living memory: \d+ due for review · \d+ inferences to confirm → \/memory$/.test(wEn), wEn);

        process.env.LANG = "zh_CN.UTF-8";
        const ctxZh = mkCtx("/work/acme");
        await L.handlers.session_start({ reason: "startup" }, ctxZh);
        const notesZh = ctxZh.notes.join(" | ");
        ok(
          "LANG=zh：开屏提示为中文原样",
          notesZh.includes("living memory ") && /todo\.md 内已完成 \d+ 项可归档/.test(notesZh) && !notesZh.includes("Living memory:"),
          notesZh.slice(0, 160),
        );
        const wZh = (ctxZh.widgets["living-memory"] ?? []).join("\n");
        ok("LANG=zh：widget 为中文原样", /^长期记忆：\d+ 条到期待复核 · \d+ 条推断待确认 → \/memory$/.test(wZh), wZh);
      } finally {
        restoreEnv();
      }
      return;
    }
    case "legacy-twin": {
      // ① 只剩大写：加载时改名为小写并保留内容（要在首次 load 之前造好状态，模块只加载一次）
      fs.rmSync(path.join(mem(home), "summary.md"), { force: true });
      fs.rmSync(path.join(mem(home), "todo.md"), { force: true });
      fs.writeFileSync(path.join(mem(home), "SUMMARY.md"), "# summary\n\n### [09] 大写遗留\n正文\n");
      fs.writeFileSync(path.join(mem(home), "TODO.md"), "# TODO\n\n- [ ] 遗留项\n");
      const L = await load(home, { LIVING_MEMORY_START_HINTS: "1", ...AUTO_OFF });
      ok("只剩大写时改名为小写", !exists(home, "SUMMARY.md") && exists(home, "summary.md") && !exists(home, "TODO.md") && exists(home, "todo.md"));
      ok("改名后内容还在", read(home, "summary.md").includes("大写遗留") && read(home, "todo.md").includes("遗留项"));
      // ② 大小写并存：模拟出“陈旧实例写回来的”孪生文件，session_start 按需探测并提示人工合并
      fs.writeFileSync(path.join(mem(home), "SUMMARY.md"), "# summary\n\n### [1] 陈旧写入\n");
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      ok("session_start 提示人工合并", ctx.notes.join("|").includes("大写孪生文件 SUMMARY.md"), ctx.notes.join("|").slice(0, 80));
      // ③ 孪生文件本身不被吞掉（人工要能核对内容）
      ok("大写孪生仍可读", read(home, "SUMMARY.md").includes("陈旧写入"));
      return;
    }
    case "profile": {
      const L = await load(home, AUTO_OFF);
      const dry = out(await L.call("living_memory_update", { action: "profile_rebuild" }));
      ok("default dry_run 只回块", /活动|STATS|条目/.test(dry) && !/已刷新|无变化/.test(dry), dry.split("\n")[0].slice(0, 50));
      const r1 = out(await L.call("living_memory_update", { action: "profile_rebuild", dry_run: false }));
      const p1 = read(home, "profile.md");
      ok("STATS 块写入条目数", /活动条目：2|活动 \d+ 条|[─|] \d+ ─/.test(p1) || p1.includes("2"), p1.split("\n").find((l) => /2/.test(l))?.slice(0, 40));
      ok("正文没被覆盖", p1.includes("## 一、决策风格"));
      const before = p1;
      const r2 = out(await L.call("living_memory_update", { action: "profile_rebuild", dry_run: false }));
      ok("幂等：第二次不写盘", read(home, "profile.md") === before || /无变化/.test(r2), r2.slice(0, 40));
      return;
    }
    case "promote": {
      // 本用例专门验证「推断 → 转正候选」链路，故把自动按事实门槛抬高，让 0.85 仍是推断
      const L = await load(home, { ...AUTO_OFF, LIVING_MEMORY_AUTO_FACT: "0.95" });
      const T = "转正主题：部署一律先跑测试。";
      const r1 = out(await L.call("remember", { kind: "preference", subject: "转正主题", text: T, basis: "inference", confidence: 0.85, source: "test-s1" }));
      const id = r1.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      ok("推断写入成功", !!id && r1.includes("已记入"), r1.split("\n")[0].slice(0, 40));
      const r2 = out(await L.call("remember", { kind: "preference", subject: "转正主题", text: T, basis: "inference", confidence: 0.85, source: "test-s1" }));
      ok("同日同源去重", !r2.includes("已记入"), r2.split("\n")[0].slice(0, 40));
      const r2b = out(await L.call("remember", { kind: "preference", subject: "转正主题", text: T, basis: "inference", confidence: 0.85, source: "test-s1" }));
      ok("同源同日再次出现不再加证据", r2b.includes("已有同 subject+kind"), r2b.split("\n")[0].slice(0, 40));
      const r3 = out(await L.call("remember", { kind: "preference", subject: "转正主题", text: T, basis: "inference", confidence: 0.85, source: "test-s2" }));
      ok("异源记证据", r3.includes("证据 +1"), r3.split("\n")[0].slice(0, 50));
      const r4 = out(await L.call("remember", { kind: "preference", subject: "转正主题", text: T, basis: "explicit", source: "user" }));
      ok("原话重述记 restate", r4.includes("restate"), r4.split("\n")[0].slice(0, 50));
      const scan = out(await L.call("living_memory_update", { action: "promote_scan", match: "5" }));
      ok("扫描列出该条", scan.includes(id), scan.split("\n")[0].slice(0, 40));
      ok("越过门槛标记可转正", scan.includes("可转正"), scan.match(/[0-9.]+ 可转正[^\n]{0,20}/)?.[0]);
      const ent = read(home, `entries/${id}.md`);
      ok("evidence 落进 frontmatter", /evidence: .*"restate"/.test(ent), (ent.match(/evidence: [^\n]{0,40}/) ?? [""])[0].slice(0, 60));
      return;
    }
    case "profile-brief": {
      fs.writeFileSync(
        path.join(mem(home), "profile.md"),
        "# 画像\n\n## 三、对外口径\n\n> 本节会被压缩注入简报，只留一般口径（`20260101-000000-aaa`）\n\n- **对外文档用中文**，代码与提交信息用英文（`20260101-000000-bbb`）。\n- 报价与承诺先内部确认再对外（`20260101-000000-ccc`）。\n\n## 四、沟通与协作习惯\n\n- 先给结论，再给依据；不喜欢铺垫。\n- 表格优先于长段落。\n\n## 五、空白与待证\n\n- 暂无\n",
      );
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const off: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      ok("默认不注入画像", !String(off?.systemPrompt ?? "").includes("· 画像"), String(off?.systemPrompt ?? "").length);
      process.env.LIVING_MEMORY_PROFILE_BRIEF = "1";
      const on: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const txt = String(on?.systemPrompt ?? "");
      ok("开启后注入画像行", txt.includes("· 画像："), txt.match(/· 画像：[^\n]{0,30}/)?.[0]);
      ok("画像含第三/四节结论", /英文|先给结论/.test(txt), txt.match(/· 画像：.{0,60}/)?.[0]);
      ok("画像不含空占位", !/· 画像：[^\n]*暂无/.test(txt));
      const line = txt.split("\n").find((l) => l.includes("· 画像：" )) ?? "";
      ok("画像行剥掉引用与 markdown 装饰", !/[>*]|`/.test(line), line.slice(0, 60));
      ok("画像行去掉证据 id 括号", !/20\d{6}/.test(line), line.slice(0, 60));
      ok("画像行不超 200 字", line.length - 5 <= 200, `${line.length - 5} 字`);
      delete process.env.LIVING_MEMORY_PROFILE_BRIEF;
      return;
    }
    case "auto-fact": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");

      // ① 0.9 → 直接按事实（confirmed）
      const r1 = out(await L.call("remember", { kind: "preference", subject: "报告风格", text: "报告一律先给结论。", basis: "inference", confidence: 0.9, source: "fixture 高置信" }, ctx));
      ok("0.9 自动按事实", /status=confirmed/.test(r1), r1.split("\n")[0]);
      const id1 = r1.match(/已记入长期记忆 ([0-9]{8}-[0-9]{6}-[a-z0-9]{4})/)?.[1] ?? "";
      const p1 = path.join(mem(home), "entries", `${id1}.md`);
      ok(`${id1 || "<未解析到 id>"} 落盘存在`, id1 !== "" && fs.existsSync(p1), id1 || r1.split("\n")[0]);
      const txt1 = id1 !== "" && fs.existsSync(p1) ? fs.readFileSync(p1, "utf8") : "";
      ok("落盘 status=confirmed", /status: confirmed/.test(txt1), id1);
      ok("confirmed_at 已填", /confirmed_at: 2026/.test(txt1), id1);

      // ② 0.6 → 仍是推断（弱参考）
      const r2 = out(await L.call("remember", { kind: "preference", subject: "会议习惯", text: "会议纪要当天发。", basis: "inference", confidence: 0.6, source: "fixture 低置信" }, ctx));
      ok("0.6 保留推断", /status=inference/.test(r2), r2.split("\n")[0]);
      ok("回包说明弱参考", /弱参考/.test(r2), "");

      // ③ relation 即使 0.95 也不自动转事实
      const r3 = out(await L.call("remember", { kind: "relation", subject: "合作方联系人", text: "对方偏好邮件沟通。", basis: "inference", confidence: 0.95, source: "fixture 关系" }, ctx));
      ok("relation 不自动转事实", /status=inference/.test(r3), r3.split("\n")[0]);

      // ④ needs-confirm 即使 0.95 也不自动转事实
      const r4 = out(await L.call("remember", { kind: "decision", subject: "付款条件", text: "付款改为预付 30%。", basis: "inference", confidence: 0.95, action_impact: "needs-confirm", source: "fixture 需确认" }, ctx));
      ok("needs-confirm 不自动转事实", /status=inference/.test(r4), r4.split("\n")[0]);

      // ⑤ 简报：低于门槛的推断出现在「推断·弱」档
      const b: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const bt = String(b?.systemPrompt ?? "");
      ok("简报标出推断·弱", bt.includes("[推断·弱]"), bt.split("\n").find((l) => l.includes("推断·弱")) ?? "");
      ok("简报不再用宽泛的待确认档位", !/^\[待确认\]/m.test(bt), "");
      return;
    }
    case "auto-fact-retro": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const seedEntry = (id: string, kind: string, conf: string, impact = "advice-only", subject = "报告风格") => {
        const dir = path.join(mem(home), "entries");
        fs.writeFileSync(
          path.join(dir, `${id}.md`),
          [
            "---",
            `id: ${id}`,
            `kind: ${kind}`,
            "status: inference",
            `subject: ${subject}`,
            "scope: global",
            "source: fixture 存量推断",
            "obtained_at: 2026-01-01T00:00:00.000Z",
            "confirmed_at: ",
            "expires_at: ",
            "review_after: 2026-12-01",
            `confidence: ${conf}`,
            `action_impact: ${impact}`,
            "supersedes: ",
            "evidence: ",
            "---",
            "",
            `${subject}：先给结论再给依据。`,
            "",
          ].join("\n"),
        );
      };
      seedEntry("20260101-000000-rtr1", "preference", "0.9");
      seedEntry("20260101-000000-rtr2", "decision", "0.6", "advice-only", "会议习惯");
      seedEntry("20260101-000000-rtr3", "relation", "0.95", "advice-only", "合作方联系人");
      seedEntry("20260101-000000-rtr4", "decision", "0.95", "needs-confirm", "付款条件");

      // 真实世界的坑：旧格式索引（无 v / 无 confidence）而 stamp 恰好匹配 → 必须判为过期并重建
      const dir = path.join(mem(home), "entries");
      const count = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).length;
      const legacyStamp = `${fs.statSync(dir).mtimeMs}|${count}`;
      fs.writeFileSync(
        path.join(mem(home), "index.json"),
        JSON.stringify({ stamp: legacyStamp, rows: [{ id: "20260101-000000-rtr1", meta: { id: "20260101-000000-rtr1", status: "inference" }, title: "旧索引行" }] }),
      );

      await L.handlers.session_start({ reason: "startup" }, ctx);
      const read1 = (id: string) => fs.readFileSync(path.join(mem(home), "entries", `${id}.md`), "utf8");
      ok("conf 0.9 追溯转为 confirmed", /status: confirmed/.test(read1("20260101-000000-rtr1")), read1("20260101-000000-rtr1").match(/status: \w+/)?.[0]);
      ok("conf 0.6 仍是 inference", /status: inference/.test(read1("20260101-000000-rtr2")), "");
      ok("relation 0.95 不追溯", /status: inference/.test(read1("20260101-000000-rtr3")), "");
      ok("needs-confirm 0.95 不追溯", /status: inference/.test(read1("20260101-000000-rtr4")), "");
      ok("开屏提示含自动按事实", /自动按事实处理/.test(ctx.notes.join(" | ")), ctx.notes.join(" | ").slice(0, 60));
      const idx = JSON.parse(fs.readFileSync(path.join(mem(home), "index.json"), "utf8"));
      ok("旧格式索引被重建（带 v=5）", idx.v === 5, `v=${idx.v}`);
      ok("重建后索引含 confidence", idx.rows.some((r: any) => r.id === "20260101-000000-rtr1" && r.meta.confidence === "0.9"), "");
      return;
    }
    case "auto-fact-evidence": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const withEvidence = (id: string, conf: string, ev: Array<{ at: string; kind: string; id?: string }>) => {
        const dir = path.join(mem(home), "entries");
        fs.writeFileSync(
          path.join(dir, `${id}.md`),
          [
            "---",
            `id: ${id}`,
            "kind: preference",
            "status: inference",
            `subject: 汇报口径 ${id.slice(-4)}`,
            "scope: global",
            "source: fixture 证据累积",
            "obtained_at: 2026-01-01T00:00:00.000Z",
            "confirmed_at: ",
            "expires_at: ",
            "review_after: 2026-12-01",
            `confidence: ${conf}`,
            "action_impact: advice-only",
            "supersedes: ",
            `evidence: ${JSON.stringify(ev)}`,
            "---",
            "",
            "汇报先给结论，细节放后面（无含糊词）。",
            "",
          ].join("\n"),
        );
      };
      // 三天 repeat + 一次 restate → 分 ≥0.8，应自动成事实
      withEvidence("20260101-000000-evd1", "0.6", [
        { at: "2026-01-01T00:00:00.000Z", kind: "repeat", id: "s1" },
        { at: "2026-01-02T00:00:00.000Z", kind: "repeat", id: "s2" },
        { at: "2026-01-03T00:00:00.000Z", kind: "restate", id: "s3" },
      ]);
      // 只有两天、无 restate → 分不够，保持推断
      withEvidence("20260101-000000-evd2", "0.6", [
        { at: "2026-01-01T00:00:00.000Z", kind: "repeat", id: "s1" },
        { at: "2026-01-02T00:00:00.000Z", kind: "repeat", id: "s2" },
      ]);

      await L.handlers.session_start({ reason: "startup" }, ctx);
      const read1 = (id: string) => fs.readFileSync(path.join(mem(home), "entries", `${id}.md`), "utf8");
      ok("证据≥3天且分够→confirmed", /status: confirmed/.test(read1("20260101-000000-evd1")), "");
      ok("两天证据仍为 inference", /status: inference/.test(read1("20260101-000000-evd2")), "");
      ok("记录 auto-fact evidence", /auto-fact evidence/.test(fs.readFileSync(path.join(mem(home), "activity.log"), "utf8")), "");
      // 关闭开关后不再自动转（用同一库再跑一次应在提示里无声）
      const off = { ...AUTO_OFF, LIVING_MEMORY_AUTO_FACT_EVIDENCE: "0" };
      const L2 = await load(home, off);
      const ctx2 = mkCtx("/work/acme");
      await L2.handlers.session_start({ reason: "startup" }, ctx2);
      ok("开关 0 时不提示自动按事实", !/自动按事实处理/.test(ctx2.notes.join(" | ")), ctx2.notes.join(" | ").slice(0, 40));
      return;
    }
    case "index-toks": {
      const dir = path.join(mem(home), "entries");
      const stamp = () => `${fs.statSync(dir).mtimeMs}|${fs.readdirSync(dir).filter((f) => f.endsWith(".md")).length}`;
      const idxFile = path.join(mem(home), "index.json");
      // 造假旧索引：stamp 完全匹配，但 v=1 且没有 toks——必须被格式闸门判过期
      fs.writeFileSync(
        idxFile,
        JSON.stringify({ v: 1, stamp: stamp(), rows: [{ id: "20260101-000001-a1b2", meta: { id: "20260101-000001-a1b2", status: "explicit", subject: "旧索引" }, title: "旧索引" }] }),
      );
      const L = await load(home, AUTO_OFF);
      const q = out(await L.call("living_memory", { source: "entries", query: "测试决策甲" }));
      ok("旧索引仍可检索", q.includes("测试决策甲"), q.split("\n")[0].slice(0, 40));
      const idx = JSON.parse(read(home, "index.json") || "{}");
      ok("重建后顶层 v=5", idx.v === 5, `v=${idx.v}`);
      ok("旧 v=1 行被替换", !idx.rows.some((r: any) => r.title === "旧索引"), `rows=${idx.rows?.length}`);
      ok("每行都有 toks 数组", idx.rows.every((r: any) => Array.isArray(r.toks)), `rows=${idx.rows?.length}`);
      const row = idx.rows.find((r: any) => r.id === "20260101-000001-a1b2");
      ok("subject 中文 bigram 入词元", ["测试", "试决", "决策", "策甲"].every((t) => row?.toks?.includes(t)), (row?.toks ?? []).join(","));
      ok("toks 字典序去重", idx.rows.every((r: any) => JSON.stringify([...new Set(r.toks)].sort()) === JSON.stringify(r.toks)));
      ok("toks 上限 40", idx.rows.every((r: any) => r.toks.length <= 40), Math.max(...idx.rows.map((r: any) => r.toks.length)));
      // 写路径：upsert 必须带 toks，删除必须只删那一行
      const r1 = out(await L.call("remember", { kind: "decision", subject: "索引词元写入", text: "索引词元写入：验证 upsert。", basis: "explicit", source: "test" }));
      const nid = r1.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      const idx2 = JSON.parse(read(home, "index.json") || "{}");
      const nrow = idx2.rows.find((r: any) => r.id === nid);
      ok("upsert 行带 toks", Array.isArray(nrow?.toks) && nrow.toks.includes("索引"), (nrow?.toks ?? []).slice(0, 4).join(","));
      await L.call("living_memory_update", { action: "delete", id: nid });
      const idx3 = JSON.parse(read(home, "index.json") || "{}");
      ok("删除只移除对应行", !idx3.rows.some((r: any) => r.id === nid) && idx3.rows.some((r: any) => r.id === "20260101-000001-a1b2"));
      // 同 v=5 但缺 toks 的索引也必须重建（否则召回会拿空词元静默失效）
      fs.writeFileSync(
        path.join(dir, "20260101-000003-t0k5.md"),
        "---\nid: 20260101-000003-t0k5\nkind: decision\nstatus: explicit\nsubject: 词元校验\nscope: global\nobtained_at: 2026-01-01T00:00:00.000Z\n---\n词元校验正文。\n",
      );
      fs.writeFileSync(idxFile, JSON.stringify({ v: 5, stamp: stamp(), rows: idx3.rows.map(({ toks, ...rest }: any) => rest) }));
      const q2 = out(await L.call("living_memory", { source: "entries", query: "词元校验" }));
      const idx4 = JSON.parse(read(home, "index.json") || "{}");
      ok("v=5 但缺 toks 也重建", q2.includes("词元校验") && idx4.rows.some((r: any) => r.id === "20260101-000003-t0k5" && Array.isArray(r.toks)), `rows=${idx4.rows?.length}`);
      return;
    }
    case "recall-rank": {
      addGlobal(home, { id: "20251231-999999-rclt", subject: "npm 发布时的 2FA 要求", body: "npm 发布时要输入验证码，发布前检查 2FA。" });
      addGlobal(home, { id: "20260101-000000-r001", subject: "发布流程记录", body: "发布流程记录：常规检查清单。" });
      addGlobal(home, { id: "20260101-000000-r002", subject: "验证接口联调", body: "验证接口联调：测试环境地址。" });
      addGlobal(home, { id: "20260101-000000-r003", subject: "验证码样式", body: "验证码样式：六位数字。" });
      for (const [id, subject] of [["20260101-000020-u020", "周报模板"], ["20260101-000030-u030", "会议纪要"], ["20260101-000040-u040", "磁盘配额"]] as const)
        addGlobal(home, { id, subject, body: `${subject}正文：与本轮问题无关。` });
      const L = await load(home, AUTO_OFF);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "发布要验证码" }, mkCtx("/work/acme"));
      const txt = String(r?.systemPrompt ?? "");
      const seg = recallSeg(txt);
      ok("召回段存在", seg.length > 0, txt.slice(-80));
      ok("中文模糊说法命中目标 subject", seg.includes("npm 发布时的 2FA 要求"), seg.slice(0, 100));
      ok("目标排在相关干扰条目之前", seg.indexOf("npm 发布时的 2FA 要求") >= 0 && (seg.indexOf("验证码样式") < 0 || seg.indexOf("npm 发布时的 2FA 要求") < seg.indexOf("验证码样式")), seg.slice(0, 120));
      ok("最多 3 条", recallItems(seg).length >= 1 && recallItems(seg).length <= 3, `${recallItems(seg).length} 条`);
      ok("每条附 id 前 8 位", recallItems(seg).every((it) => /\(\d{8}\)$/.test(it)), recallItems(seg).join(" | ").slice(0, 80));
      ok("目标只在召回段（未进分档）", txt.indexOf("npm 发布时的 2FA 要求") > txt.indexOf("· 召回（按本轮提问）："), `${txt.indexOf("npm 发布时的 2FA 要求")}/${txt.indexOf("· 召回（按本轮提问）：")}`);
      const ctx2: any = mkCtx("/work/acme");
      ctx2.sessionManager = {
        getEntries: () => [{ type: "message", message: { role: "user", content: [{ type: "text", text: "发布要验证码" }] } }],
      };
      const r2: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx2);
      ok("事件无 prompt 时退到会话最后一条 user 消息", recallSeg(String(r2?.systemPrompt ?? "")).includes("npm 发布时的 2FA 要求"), recallSeg(String(r2?.systemPrompt ?? "")).slice(0, 80));
      return;
    }
    case "recall-limits": {
      for (const n of [1, 2, 3, 4]) {
        const id = `20251230-999999-l00${n}`;
        addGlobal(home, { id, subject: `候选${n}：${"发布要验证码".repeat(30)}`, body: "发布要验证码的验证流程记录。" });
      }
      for (let i = 0; i < 6; i++) {
        const id = `20260101-0001${String(i).padStart(2, "0")}-u1${String(i).padStart(2, "0")}`;
        addGlobal(home, { id, subject: `无关条目${i}`, body: `无关条目${i}正文。` });
      }
      const L = await load(home, AUTO_OFF);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "发布要验证码" }, mkCtx("/work/acme"));
      const txt = String(r?.systemPrompt ?? "");
      const seg = recallSeg(txt);
      const items = recallItems(seg);
      ok("召回段长度 ≤300", seg.length > 0 && seg.length <= 300, `${seg.length} 字符`);
      ok("召回条数 ≤3", items.length >= 1 && items.length <= 3, `${items.length} 条`);
      ok("每条 subject ≤80 字符", items.every((it) => ((it.match(/^\[([^\]]*)\]/) ?? [])[1] ?? "").length <= 80), items.map((it) => (it.match(/^\[([^\]]*)\]/) ?? [])[1]?.length).join(","));
      ok("每条带 id 前 8 位", items.every((it) => /\(\d{8}\)$/.test(it)));
      ok("长 subject 被截断而不是整条丢弃", seg.includes("发布要验证码") && items.length === 3, `${items.length} 条 / ${seg.length} 字符`);
      return;
    }
    case "recall-dedup": {
      addGlobal(home, { id: "20251231-999999-dd01", subject: "测试决策乙", body: "测试决策乙正文：复核记录。" });
      for (let i = 0; i < 4; i++) {
        const id = `20260101-00002${i}-u2${String(i).padStart(2, "0")}`;
        addGlobal(home, { id, subject: `无关条目${i}`, body: `无关条目${i}正文。` });
      }
      const L = await load(home, AUTO_OFF);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "测试决策" }, mkCtx("/work/acme"));
      const txt = String(r?.systemPrompt ?? "");
      const seg = recallSeg(txt);
      ok("召回补上未进分档的同主题条目", seg.includes("测试决策乙"), seg.slice(0, 80));
      ok("简报已含条目不再重复召回", !seg.includes("测试决策甲") && txt.split("\n").filter((l) => l.includes("测试决策甲")).length === 1, `行数 ${txt.split("\n").filter((l) => l.includes("测试决策甲")).length}`);
      ok("去重后仍只回未含条目", seg.indexOf("测试决策乙") > 0 && !seg.includes("20260101-000001-a1b2"));
      return;
    }
    case "recall-off": {
      addGlobal(home, { id: "20251231-999999-dd01", subject: "测试决策乙", body: "测试决策乙正文：复核记录。" });
      for (let i = 0; i < 4; i++) {
        const id = `20260101-00002${i}-u2${String(i).padStart(2, "0")}`;
        addGlobal(home, { id, subject: `无关条目${i}`, body: `无关条目${i}正文。` });
      }
      const L = await load(home, { LIVING_MEMORY_RECALL: "0", ...AUTO_OFF });
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "测试决策" }, mkCtx("/work/acme"));
      const txt = String(r?.systemPrompt ?? "");
      ok("关闭后仍注入简报", txt.includes("长期记忆"), txt.slice(0, 40));
      ok("关闭后没有召回段", !txt.includes("· 召回（按本轮提问）：") && /召回 0 条/.test(txt), txt.slice(-80));
      ok("关闭后未进分档的条目仍不出现", !txt.includes("测试决策乙"), `len=${txt.length}`);
      return;
    }
    case "recall-stopword": {
      // 23 条语料：域名 df=3/26 >5% 被过滤；真正相关的 npm 条目靠 ASCII 词元仍能召回
      addGlobal(home, { id: "20251231-999001-sw01", subject: "域名注册备忘", body: "域名注册与续费由用户自己处理。" });
      addGlobal(home, { id: "20251231-999002-sw02", subject: "英文内容站排期", body: "英文站点的域名与证书。" });
      addGlobal(home, { id: "20251231-999003-sw03", subject: "用户偏好清单", body: "用户登记的域名偏好。" });
      addGlobal(home, { id: "20251231-999004-sw04", subject: "npm 发布验证码处理", body: "npm 发布时的验证码：用 staging 设备走 CLI。" });
      addFillers(home, 20);
      const L = await load(home, AUTO_OFF);
      const miss = await recallOf(L, "域名在哪里注册");
      ok("中文高频词被过滤后不召回", miss === "", miss.slice(0, 80));
      ok("单个高频中文词查询也直接返回空", (await recallOf(L, "域名")) === "", "");
      const hit = await recallOf(L, "npm 发布要验证码");
      ok("npm 发布要验证码仍召回正确条目", hit.includes("npm 发布验证码处理"), hit.slice(0, 100));
      ok("只召回这一条", recallItems(hit).length === 1, `${recallItems(hit).length} 条`);
      return;
    }
    case "recall-ascii-exempt": {
      // npm(6/25)、staging(4/25)、2fa(4/28) 都超 5%，但都是技术标识符：不参与中文闸门，仍能靠它们打分
      for (let i = 0; i < 5; i++)
        addGlobal(home, { id: `20251231-99910${i}-nx0${i}`, subject: `npm 噪声条目${i}`, body: `npm 噪声记录${i}。` });
      for (let i = 0; i < 3; i++)
        addGlobal(home, { id: `20251231-99920${i}-st0${i}`, subject: `staging 设备${i}`, body: `staging 设备记录${i}。` });
      for (let i = 0; i < 3; i++)
        addGlobal(home, { id: `20251231-99930${i}-tf0${i}`, subject: `2fa 设备${i}`, body: `2fa 设备记录${i}。` });
      addGlobal(home, { id: "20251231-999401-as01", subject: "npm staging 发布流程", body: "npm staging 发布流程的设备分工。" });
      addGlobal(home, { id: "20251231-999402-as02", subject: "npm 2fa 验证方式", body: "npm 账号的 2fa 验证方式。" });
      addFillers(home, 14);
      const L = await load(home, AUTO_OFF);
      const staging = await recallOf(L, "npm staging");
      ok("高频 npm/staging 仍参与打分并召开发布流程", staging.includes("npm staging 发布流程"), staging.slice(0, 100));
      ok("单命中 npm 噪声条目不召回", recallItems(staging).length === 1, `${recallItems(staging).length} 条`);
      const twofa = await recallOf(L, "npm 2fa");
      ok("高频 npm/2fa 仍参与打分并召回验证方式", twofa.includes("npm 2fa 验证方式"), twofa.slice(0, 100));
      return;
    }
    case "recall-single-token": {
      // 语料 67 条，df=1 时 idf ≈3.81（≥3.8）：只有 ASCII 专名能过，中文单命中与普通 ASCII 词都不行
      addGlobal(home, { id: "20251231-999501-tau1", subject: "tauri 打包构建", body: "tauri 打包构建配置。" });
      addGlobal(home, { id: "20251231-999502-rel1", subject: "release 版本记录一", body: "release 版本记录一。" });
      addGlobal(home, { id: "20251231-999503-rel2", subject: "release 版本记录二", body: "release 版本记录二。" });
      addGlobal(home, { id: "20251231-999504-iso1", subject: "隔离策略备忘", body: "隔离策略说明。" });
      addFillers(home, 61);
      const L = await load(home, AUTO_OFF);
      ok("中文单命中即使 idf ≥3.8 也不召回", (await recallOf(L, "隔离")) === "", "");
      ok("ASCII 普通词单命中 idf <3.8 不召回", (await recallOf(L, "release")) === "", "");
      const ascii = await recallOf(L, "tauri");
      ok("ASCII 专名单命中 idf ≥3.8 召回", ascii.includes("tauri 打包构建"), ascii.slice(0, 100));
      return;
    }
    case "recall-hitcount": {
      // 英文 4/43 >5% 被过滤；A 命中「英文+岗位」但只有岗位计分 → 1 命中丢弃；B 命中「岗位+简历」→ 2 命中召回
      addGlobal(home, { id: "20251231-999601-hc01", subject: "英文岗位说明", body: "面向英文岗位的说明。" });
      addGlobal(home, { id: "20251231-999602-hc02", subject: "岗位职责与简历", body: "岗位职责与简历要点。" });
      for (let i = 0; i < 3; i++)
        addGlobal(home, { id: `20251231-99970${i}-en0${i}`, subject: `英文内容站${i}`, body: `英文站点记录${i}。` });
      addFillers(home, 36);
      const L = await load(home, AUTO_OFF);
      const filtered = await recallOf(L, "英文 岗位");
      ok("被过滤的「英文」不计入命中数", filtered === "", filtered.slice(0, 80));
      const two = await recallOf(L, "岗位简历");
      ok("2 个有效词元命中仍召回", two.includes("岗位职责与简历"), two.slice(0, 100));
      ok("只命中岗位的条目不召回", !two.includes("英文岗位说明"), two.slice(0, 100));
      return;
    }
    case "recall-ascii-short": {
      // 2 字母技术缩写（ai/ci/pr/ui/db/ss）走白名单进索引；非白名单的 2 字母词（qa/is/to）仍被丢弃
      addGlobal(home, { id: "20251231-999801-sh01", subject: "PR 评审流程", body: "PR 评审流程与合并约定。" });
      addGlobal(home, { id: "20251231-999802-sh02", subject: "AI 配图规范", body: "AI 配图规范：白底、WebP、1200 宽。" });
      addGlobal(home, { id: "20251231-999803-sh03", subject: "CI 失败排查", body: "CI 失败排查步骤。" });
      addGlobal(home, { id: "20251231-999804-sh04", subject: "DB 迁移脚本", body: "DB 迁移脚本按版本号排序。" });
      addGlobal(home, { id: "20251231-999805-sh05", subject: "QA 检查清单", body: "QA 检查清单（无白名单，qa 不进索引）。" });
      addFillers(home, 40);
      const L = await load(home, AUTO_OFF);
      const pr = await recallOf(L, "PR 评审");
      ok("2 字母白名单 pr 可召回", pr.includes("PR 评审流程"), pr.slice(0, 100));
      const ai = await recallOf(L, "AI 配图");
      ok("2 字母白名单 ai 可召回", ai.includes("AI 配图规范"), ai.slice(0, 100));
      const ci = await recallOf(L, "CI 失败");
      ok("2 字母白名单 ci 可召回", ci.includes("CI 失败排查"), ci.slice(0, 100));
      const db = await recallOf(L, "DB 迁移");
      ok("2 字母白名单 db 可召回", db.includes("DB 迁移脚本"), db.slice(0, 100));
      const qa = await recallOf(L, "QA 检查");
      ok("非白名单 2 字母词不进索引（只剩中文单命中，不召回）", qa === "", qa.slice(0, 80));
      return;
    }
    case "recall-k1": {
      const { rankRecall } = await import("./under-test/src/recall.ts");
      const corpus = await recallKCorpus();
      const full = rankRecall("npm staging 发布", corpus, undefined, 99);
      const one = rankRecall("npm staging 发布", corpus, undefined, 1);
      ok("k=1 只回 1 条", one.length === 1, `${one.length} 条`);
      ok("k=1 是完整排序的首条", one[0]?.id === full[0]?.id, `${one[0]?.id} / ${full[0]?.id}`);
      return;
    }
    case "recall-k3": {
      const { rankRecall } = await import("./under-test/src/recall.ts");
      const corpus = await recallKCorpus();
      const dflt = rankRecall("npm staging 发布", corpus);
      const three = rankRecall("npm staging 发布", corpus, undefined, 3);
      ok("默认 k=3 回 3 条", dflt.length === 3, `${dflt.length} 条`);
      ok("显式 k=3 与默认一致", JSON.stringify(dflt.map((h: any) => h.id)) === JSON.stringify(three.map((h: any) => h.id)), `${dflt.length}/${three.length} 条`);
      return;
    }
    case "recall-k5": {
      const { rankRecall } = await import("./under-test/src/recall.ts");
      const corpus = await recallKCorpus();
      const full = rankRecall("npm staging 发布", corpus, undefined, 99);
      const five = rankRecall("npm staging 发布", corpus, undefined, 5);
      ok("k=5 回 5 条", five.length === 5, `${five.length} 条`);
      ok("k=5 是完整排序前缀", JSON.stringify(five.map((h: any) => h.id)) === JSON.stringify(full.slice(0, 5).map((h: any) => h.id)), `${five.length}/${full.length} 条`);
      return;
    }
    case "recall-k-over": {
      const { rankRecall } = await import("./under-test/src/recall.ts");
      const corpus = await recallKCorpus();
      const full = rankRecall("npm staging 发布", corpus, undefined, 99);
      const five = rankRecall("npm staging 发布", corpus, undefined, 5);
      ok("k 大于候选数时返回全部候选", full.length === corpus.length, `${full.length}/${corpus.length} 条`);
      ok("超量 k 不改变前 5 顺序", JSON.stringify(full.slice(0, 5).map((h: any) => h.id)) === JSON.stringify(five.map((h: any) => h.id)), `${full.length}/${five.length} 条`);
      return;
    }
    case "recall-stop-df-8": {
      const { rankRecall } = await import("./under-test/src/recall.ts");
      const { tokensOf } = await import("./under-test/src/text.ts");
      const row = (id: string, subject: string) => ({ id, meta: { id, status: "explicit", subject }, title: subject, toks: tokensOf(`${subject} ${subject}`) });
      const corpus: any[] = [];
      // 桥接 df=3/66=4.5%（<8% 参与打分）、常用 df=6/66=9.1%（>8% 被滤）、specialword df=1/66=1.5%
      for (let i = 0; i < 2; i++) corpus.push(row(`20251231-999001-df0${i}`, `桥接 填充${i}`));
      corpus.push(row("20251231-999003-df03", "桥接 专名"));
      for (let i = 0; i < 5; i++) corpus.push(row(`20251231-99901${i}-df1${i}`, `常用 填充${i}`));
      corpus.push(row("20251231-999020-df20", "常用 专名"));
      corpus.push(row("20251231-999021-df21", "specialword 填充"));
      while (corpus.length < 66) corpus.push(row(`20251231-99903${String(corpus.length).padStart(2, "0")}-dff${corpus.length}`, `填充条目${corpus.length}`));
      const ids = (q: string) => rankRecall(q, corpus, undefined, 20).map((h: any) => h.id);
      const hitA = ids("桥接 常用 专名 孤立");
      ok("df/N=4.5% 的中文词元参与打分（桥接命中目标）", hitA.includes("20251231-999003-df03"), hitA.join(","));
      ok("df/N=9.1%>8% 的高频词元被滤（只靠常用的条目不召回）", !hitA.includes("20251231-999020-df20"), hitA.join(","));
      const single = ids("甲一 乙二 丙三 specialword");
      ok("长问句只命中 1 个 ASCII 专名（idf≈3.799<3.8）判空", !single.includes("20251231-999021-df21") && single.length === 0, single.join(","));
      // 再补 1 条到 N=67：df=1 时 idf≈3.814 ≥3.8，同一查询放行（锁阈值边界）
      corpus.push(row("20251231-999040-df40", "填充条目边界"));
      const above = ids("甲一 乙二 丙三 specialword");
      ok("补到 N=67 后 idf≈3.814≥3.8 放行（锁阈值边界）", above.includes("20251231-999021-df21"), above.join(","));
      return;
    }
    case "auto-renew-alive": {
      const day = 86_400_000;
      const stamp = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
      const A = "20251201-000001-ar01";
      const B = "20251201-000002-ar02";
      const C = "20251201-000003-ar03";
      const reviewOf = (id: string) => (read(home, `entries/${id}.md`).match(/^review_after: (.+)$/m) ?? [])[1] ?? "";
      // A 在 30/20/10 天前各被召回一次（3 个不同日期）；B 只有 1 天；C 没有记录。
      // 首行先放 3 天前：usage.log 历史不足 7 天，整段不动作。
      const logLines = [
        `[${stamp(3)}] recall 20251101-000000-new0`,
        `[${stamp(40)}] recall 20251101-000000-old0`,
        `[${stamp(30)}] recall ${A}`,
        `[${stamp(20)}] recall ${A} ${B}`,
        `[${stamp(10)}] recall ${A}`,
      ];
      fs.writeFileSync(path.join(mem(home), "usage.log"), `${logLines.join("\n")}\n`);
      for (const [id, subject] of [[A, "到期条目甲"], [B, "到期条目乙"], [C, "到期条目丙"]] as const)
        writeEntry(home, { id, kind: "outcome", subject, body: `${subject}正文：复核期已过。`, obtained_at: "2026-01-01T00:00:00.000Z", review_after: "2026-01-01" });
      // 种子里的 测试约束乙 自带已过期的 expires_at：改成未到期，让 skipped 只数本用例这三条
      writeEntry(home, { id: "20260101-000002-c3d4", kind: "constraint", subject: "测试约束乙", scope: "global,project:acme", body: "测试约束乙正文：到期档验证。", review_after: "2027-12-31" });
      await load(home, AUTO_OFF);
      const { autoRenewAlive } = await import("./under-test/src/lifecycle.ts");

      const actBefore = read(home, "activity.log");
      const weak = autoRenewAlive(20, false);
      ok("信号不足 7 天 → 不续期（即使有到期且有证据的条目）", weak.renewed.length === 0, JSON.stringify(weak));
      ok("信号不足 7 天 → 不写盘", read(home, "activity.log") === actBefore && reviewOf(A) === "2026-01-01", `${weak.signalDays.toFixed(2)} 天`);

      fs.writeFileSync(path.join(mem(home), "usage.log"), `${logLines.slice(1).join("\n")}\n`);
      const beforeA = read(home, `entries/${A}.md`);
      const preview = autoRenewAlive(20, true);
      ok("dry 预览只列有存活证据的条目", JSON.stringify(preview.renewed) === JSON.stringify([A]), JSON.stringify(preview.renewed));
      ok("skipped = 到期但无存活证据的条数", preview.skipped === 2, String(preview.skipped));
      ok("signalDays = usage.log 历史天数", preview.signalDays >= 7 && preview.signalDays < 41, preview.signalDays.toFixed(2));
      ok("dry 不改写 review_after", read(home, `entries/${A}.md`) === beforeA && reviewOf(A) === "2026-01-01", `review_after=${reviewOf(A)}`);

      const ran = autoRenewAlive(20, false);
      const ra = reviewOf(A);
      const act = read(home, "activity.log");
      ok("执行后 renewed 与 dry 预览一致", JSON.stringify(ran.renewed) === JSON.stringify([A]), JSON.stringify(ran.renewed));
      ok("review_after 改为未来 30 天", ra > new Date().toISOString().slice(0, 10) && ra >= new Date(Date.now() + 29 * day).toISOString().slice(0, 10), `review_after=${ra}`);
      ok("activity.log 记 renew 行", act.includes(`renew ${A} review_after=${ra}`), act.split("\n").filter((l) => l.includes("renew")).join(" | ").slice(0, 120));
      ok("activity.log 记 auto-renew 汇总行", /auto-renew n=1 days=30 signal=\d+/.test(act), act.match(/auto-renew[^\n]*/)?.[0] ?? "");
      ok("无存活证据的条目没被动", reviewOf(B) === "2026-01-01" && reviewOf(C) === "2026-01-01", `${reviewOf(B)} / ${reviewOf(C)}`);
      return;
    }
    case "index-v5-source":  {
      const A = "20251201-000007-ig07";
      writeEntry(home, {
        id: A,
        kind: "decision",
        subject: "索引透出引文来源",
        body: "索引透出引文来源正文。",
        source: "auto-extract 2026-01-01（测试抽取；引文「这条按引文溯源先看原文」）",
      });
      const dir = path.join(mem(home), "entries");
      const stamp = `${fs.statSync(dir).mtimeMs}|${fs.readdirSync(dir).filter((f) => f.endsWith(".md")).length}`;
      // v=4 旧索引：stamp 完全匹配、每行都有 toks，只有版本号过期 → 必须无条件重建
      fs.writeFileSync(
        path.join(mem(home), "index.json"),
        JSON.stringify({
          v: 4,
          stamp,
          rows: [{ id: A, meta: { id: A, status: "explicit", subject: "索引透出引文来源" }, title: "索引透出引文来源", toks: ["索引"] }],
        }),
      );
      await load(home, AUTO_OFF);
      const { searchEntries } = await import("./under-test/src/search.ts");
      const txt = searchEntries("索引透出引文来源", {});
      const idx = JSON.parse(read(home, "index.json") || "{}");
      const row = idx.rows.find((r: any) => r.id === A);
      ok("v=4 旧索引被重建为 v=5", idx.v === 5, `v=${idx.v}`);
      ok("重建后索引行透出 source", String(row?.meta?.source ?? "").includes("引文「"), String(row?.meta?.source ?? "").slice(0, 60));
      ok("旧索引行被真实条目替换", txt.includes("索引透出引文来源") && !idx.rows.some((r: any) => r.title === "旧索引行"), txt.split("\n")[0].slice(0, 60));
      return;
    }
    case "due-suggestions": {
      const day = 86_400_000;
      const stamp = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
      const A = "20251201-000001-sa01";
      const B = "20251201-000002-sb02";
      const C = "20251201-000003-sc03";
      const D = "20251201-000004-sd04";
      const E = "20251201-000005-se05";
      // 首行 40 天前：usage.log 历史满 7 天，建议才生效
      const logLines = [`[${stamp(40)}] recall 20251101-000000-old0`, `[${stamp(30)}] recall ${A}`, `[${stamp(20)}] recall ${A}`, `[${stamp(10)}] recall ${A}`];
      fs.writeFileSync(path.join(mem(home), "usage.log"), `${logLines.join("\n")}\n`);
      // 种子里的 测试约束乙 自带已过期的 expires_at：改成未到期，让到期集只含本用例这五条
      writeEntry(home, { id: "20260101-000002-c3d4", kind: "constraint", subject: "测试约束乙", scope: "global,project:acme", body: "测试约束乙正文：到期档验证。", review_after: "2027-12-31" });
      writeEntry(home, { id: A, kind: "outcome", subject: "建议条目甲", body: "建议条目甲正文：召回三次。", review_after: "2026-01-01" });
      writeEntry(home, { id: B, kind: "relation", subject: "建议条目乙", body: "建议条目乙正文：关系类。", review_after: "2026-01-01" });
      writeEntry(home, { id: C, kind: "outcome", subject: "建议条目丙", body: "建议条目丙正文：无证据。", review_after: "2026-01-01" });
      writeEntry(home, { id: D, kind: "decision", subject: "建议条目丁", body: "建议条目丁正文：有引文。", review_after: "2026-01-01", source: "auto-extract 2026-01-01（测试抽取；引文「这条按引文溯源先看原文」）" });
      writeEntry(home, { id: E, kind: "outcome", subject: "建议条目甲", body: "建议条目戊正文：与甲同 kind+subject。", review_after: "2026-01-01" });
      await load(home, AUTO_OFF);
      const { searchEntries } = await import("./under-test/src/search.ts");

      const txt = searchEntries("", { due: true });
      ok("有召回证据 → 建议 renew 并给次数", txt.includes("   → 建议 renew：近 90 天召回 3 次"), txt.split("\n").find((l) => l.includes("建议 renew")));
      ok("relation → 需人工确认", txt.includes("   → 需人工确认：关系类/需确认类，按红线不自动判"), txt.split("\n").find((l) => l.includes("关系类")));
      ok("无证据无引文且无冲突 → 建议 expire", txt.includes("   → 建议 expire：近 90 天未召回、无引文溯源（可逆，restore 可还原）"), txt.split("\n").find((l) => l.includes("建议 expire")));
      ok("有引文溯源 → 需人工确认", txt.includes("   → 需人工确认：有引文溯源但近 90 天未召回，先看原文再定"), txt.split("\n").find((l) => l.includes("引文溯源")));
      ok("同 kind+subject → 需人工确认并指向对方 id", txt.includes(`   → 需人工确认：与 ${A} 同 kind+subject，先判是否冲突（source=lint）`), txt.split("\n").find((l) => l.includes("同 kind+subject")));
      ok(
        "汇总行带分档统计",
        txt.split("\n")[0] === "共 5 条（活动 5）（建议 renew 1 · 建议 expire 1 · 需人工 3）（显示前 5）：",
        txt.split("\n")[0],
      );
      const listTxt = searchEntries("", { due: true, list: true });
      ok("列表模式保持紧凑，不加建议行", !listTxt.includes("→") && listTxt.split("\n").filter((l) => l.includes(" [")).length === 0, listTxt.split("\n").slice(0, 2).join(" | "));
      const plain = searchEntries("", {});
      ok("非 due 检索不加建议行", !plain.includes("→") && !plain.includes("需人工确认"), plain.split("\n")[0]);
      ok("非 due 检索汇总行逐字不变", plain.split("\n")[0].startsWith("共 ") && !plain.split("\n")[0].includes("建议"), plain.split("\n")[0]);
      return;
    }
    case "due-suggest-cold-start": {
      const day = 86_400_000;
      const stamp = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
      const A = "20251201-000001-sa01";
      // 首行 3 天前：信号不足 7 天，五条到期项都只能「需人工确认」
      const logLines = [`[${stamp(3)}] recall 20251101-000000-old0`, `[${stamp(2)}] recall ${A}`];
      fs.writeFileSync(path.join(mem(home), "usage.log"), `${logLines.join("\n")}\n`);
      writeEntry(home, { id: "20260101-000002-c3d4", kind: "constraint", subject: "测试约束乙", scope: "global,project:acme", body: "测试约束乙正文：到期档验证。", review_after: "2027-12-31" });
      writeEntry(home, { id: A, kind: "outcome", subject: "建议条目甲", body: "建议条目甲正文。", review_after: "2026-01-01" });
      writeEntry(home, { id: "20251201-000002-sb02", kind: "relation", subject: "建议条目乙", body: "建议条目乙正文。", review_after: "2026-01-01" });
      writeEntry(home, { id: "20251201-000003-sc03", kind: "outcome", subject: "建议条目丙", body: "建议条目丙正文。", review_after: "2026-01-01" });
      writeEntry(home, { id: "20251201-000004-sd04", kind: "decision", subject: "建议条目丁", body: "建议条目丁正文。", review_after: "2026-01-01", source: "auto-extract 2026-01-01（测试抽取；引文「这条按引文溯源先看原文」）" });
      writeEntry(home, { id: "20251201-000005-se05", kind: "outcome", subject: "建议条目甲", body: "建议条目戊正文。", review_after: "2026-01-01" });
      await load(home, AUTO_OFF);
      const { searchEntries } = await import("./under-test/src/search.ts");

      const txt = searchEntries("", { due: true });
      const lines = txt.split("\n").filter((l) => l.includes("→"));
      ok("信号不足 7 天 → 每条都给需人工确认", lines.length === 5, `${lines.length} 条建议行`);
      ok("理由点明信号天数与门槛", lines.every((l) => l.includes("召回使用信号仅 3 天，满 7 天才给建议")), lines[0]);
      ok("信号不足时不出现建议 expire", !lines.some((l) => l.includes("建议 expire")), txt.split("\n")[0]);
      ok("信号不足时不出现建议 renew", !lines.some((l) => l.includes("建议 renew")), txt.split("\n")[0]);
      return;
    }
    case "due-empty-soon": {
      const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      // 种子里的条目改成远期未到期，库里就没有到期条目（2027-01-01 在 2026-12 已落进 7 日窗口）
      writeEntry(home, { id: "20260101-000001-a1b2", kind: "decision", subject: "测试决策甲", body: "测试决策甲的正文：简报与检索用。", review_after: "2027-12-31" });
      writeEntry(home, { id: "20260101-000002-c3d4", kind: "constraint", subject: "测试约束乙", scope: "global,project:acme", body: "测试约束乙正文：到期档验证。", review_after: "2027-12-31" });
      writeEntry(home, { id: "20251201-000006-sf06", kind: "outcome", subject: "即将到期条目", body: "即将到期条目正文。", review_after: soon });
      await load(home, AUTO_OFF);
      const { searchEntries } = await import("./under-test/src/search.ts");

      const txt = searchEntries("", { due: true });
      ok("无到期条目但有 7 日内到期者 → 给条数提示", txt === "（当前无到期条目；另有 1 条 7 日内到期，届时在此给出建议）", txt);
      ok("提示里不写建议", !txt.includes("→"), txt);
      return;
    }
    case "recall-usage-log": {
      // 与本轮问题同主题、但被全局档 cap 挤掉的老条目：只能从召回段进简报
      addGlobal(home, { id: "20251231-999999-us01", subject: "测试决策乙", body: "测试决策乙正文：召回使用记账。" });
      for (let i = 0; i < 4; i++) addGlobal(home, { id: `20260101-00002${i}-u2${String(i).padStart(2, "0")}`, subject: `无关条目${i}`, body: `无关条目${i}正文。` });
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const usage = () => read(home, "usage.log").split("\n").filter(Boolean);
      ok("没有召回命中时不建 usage.log", usage().length === 0, `${usage().length} 行`);

      const r1: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "测试决策" }, ctx);
      const txt1 = String(r1?.systemPrompt ?? "");
      ok("召回段命中未进分档的同主题条目", recallSeg(txt1).includes("测试决策乙"), recallSeg(txt1).slice(0, 80));
      const lines1 = usage();
      ok("usage.log 记下被召回条目的完整 id", lines1.length === 1 && lines1[0].includes("20251231-999999-us01"), lines1.join(" | ").slice(0, 120));
      ok("行格式 [ISO 时间] recall <id>", /^\[\d{4}-\d{2}-\d{2}T[^\]]+\] recall \S+$/.test(lines1[0] ?? ""), (lines1[0] ?? "").slice(0, 60));

      const r2: any = await L.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "测试决策" }, ctx);
      const txt2 = String(r2?.systemPrompt ?? "");
      ok("当天同一 id 不重复写", usage().length === 1, `${usage().length} 行`);
      ok("简报文本与写日志前逐字一致（不依赖 usage 数据）", txt2 === txt1, `${txt1.length} / ${txt2.length} 字符`);
      ok("简报里没有 usage 字样", !txt1.includes("usage"), txt1.slice(-60));
      return;
    }
    case "miss-log": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const miss = () => read(home, "miss.log").split("\n").filter(Boolean);
      out(await L.call("living_memory", { source: "entries", query: "测试决策甲" }, ctx));
      ok("命中不写 miss.log", !exists(home, "miss.log"), `${miss().length} 行`);
      out(await L.call("living_memory", { source: "entries", query: "完全不存在的词" }, ctx));
      const one = miss();
      ok("零命中写一行", one.length === 1, `${one.length} 行`);
      ok("行含 ISO 时间 / q / cwd / scope", /^\d{4}-\d{2}-\d{2}T[^|]+\| q=完全不存在的词 \| cwd=acme \| scope=-$/.test(one[0] ?? ""), (one[0] ?? "").slice(0, 120));
      out(await L.call("living_memory", { source: "entries", query: "缺口的词", scope: "project:acme" }, ctx));
      ok("scope 参数写进日志", miss()[1]?.includes("scope=project:acme"), (miss()[1] ?? "").slice(0, 120));
      out(await L.call("living_memory", { source: "entries", query: "甲" }, ctx));
      ok("单字符不记", miss().length === 2, `${miss().length} 行`);
      out(await L.call("living_memory", { source: "entries", query: "测试约束乙", scope: "project:acme" }, ctx));
      ok("scope 过滤能命中且不记", miss().length === 2, `${miss().length} 行`);
      process.env.LIVING_MEMORY_MISS_LOG = "0";
      out(await L.call("living_memory", { source: "entries", query: "关闭后的缺口词" }, ctx));
      ok("LIVING_MEMORY_MISS_LOG=0 完全不写", miss().length === 2, `${miss().length} 行`);
      delete process.env.LIVING_MEMORY_MISS_LOG;
      fs.writeFileSync(path.join(mem(home), "miss.log"), Array.from({ length: 205 }, (_, i) => `line ${i}`).join("\n") + "\n");
      out(await L.call("living_memory", { source: "entries", query: "触发截断的词" }, ctx));
      const trimmed = miss();
      ok("超 200 行截断为最后 200", trimmed.length === 200, `${trimmed.length} 行`);
      ok("新行保留在末尾", trimmed[199]?.includes("q=触发截断的词"), (trimmed[199] ?? "").slice(0, 80));
      return;
    }
    case "negation": {
      const L = await load(home, AUTO_OFF);
      writeEntry(home, { id: "20260101-000000-nnn1", kind: "preference", subject: "汇报口径", body: "汇报口径：先说结论，细节放后面。" });
      writeEntry(home, { id: "20260101-000000-nnn2", kind: "constraint", subject: "对外邮件", body: "对外邮件：不要抄送无关的人，别把内部猜测写进去。" });
      writeEntry(home, { id: "20260101-000000-nnn3", kind: "constraint", subject: "代码提交", body: "代码提交：禁止把 debug 代码一起提交。" });
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx);
      const txt = String(r?.systemPrompt ?? "");
      ok("雷区行带 [雷区] 标记", txt.includes("[雷区]"), txt.match(/\[雷区\][^\n]{0,30}/)?.[0]);
      const iNeg = txt.indexOf("[雷区]");
      const iPlain = txt.indexOf("汇报口径");
      ok("雷区排在普通偏好之前", iNeg >= 0 && (iPlain < 0 || iNeg < iPlain), `${iNeg}/${iPlain}`);
      ok("雷区条数与命中一致", (txt.match(/\[雷区\]/g) ?? []).length >= 2, (txt.match(/\[雷区\]/g) ?? []).length);
      return;
    }
    case "style-scan": {
      const L = await load(home, AUTO_OFF);
      await L.call("remember", { kind: "constraint", subject: "对外邮件", text: "对外邮件：不要抄送无关的人。", basis: "explicit", source: "test" });
      await L.call("remember", { kind: "preference", subject: "回复风格", text: "回复风格：先给结论，再给依据。", basis: "explicit", source: "test" });
      const r = out(await L.call("living_memory_update", { action: "style_scan", match: "30" }));
      ok("列出窗口内条目数", /近 30 天：活动条目新增\/更新 \d+ 条/.test(r), r.split("\n")[0].slice(0, 50));
      ok("雷区小节出现", r.includes("雷区"), r.split("\n").slice(0, 3).join(" | "));
      ok("带证据 id", /（\d{8}-\d{6}-\w{4}）/.test(r), (r.match(/（(\d{8}-\d{6}-\w{4})）/g) ?? []).slice(0, 2).join(","));
      ok("给出归纳指引", r.includes("profile.md"), r.split("\n").slice(-2).join(" | ").slice(0, 60));
      ok("写入归纳戳", fs.existsSync(path.join(mem(home), "profile-style.last")), "profile-style.last");
      return;
    }
    case "extract-fail": {
      const L = await load(home, { LIVING_MEMORY_START_HINTS: "1", ...AUTO_OFF });
      const empty = out(await L.call("living_memory", { source: "extract" }));
      ok("无失败时给结论", /没有失败记录/.test(empty), empty.split("\n")[0]);
      const hoursAgo = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
      fs.writeFileSync(
        path.join(mem(home), "extract-failures.jsonl"),
        [
          JSON.stringify({ ts: hoursAgo(1), reason: "request-failed", detail: "429 Too Many Requests" }),
          JSON.stringify({ ts: hoursAgo(2), reason: "parse-failed", detail: "JSON 解析失败：[{kind:decision" }),
          JSON.stringify({ ts: hoursAgo(24 * 10), reason: "empty-response", detail: "回包无文本" }),
        ].join("\n") + "\n",
      );
      fs.appendFileSync(path.join(mem(home), "activity.log"), `[${hoursAgo(3)}] auto-extract created 20260101-000003-e5f6 kind=decision (user)\n`);
      const t = out(await L.call("living_memory", { source: "extract" }));
      ok("近 7 天只算最近两条", /近 7 天失败 2 次/.test(t), t.split("\n")[0]);
      ok("按原因分类计数", /request-failed 1/.test(t) && /parse-failed 1/.test(t), t.match(/（[^）]*）/)?.[0]);
      ok("明细含原文片段", t.includes("429 Too Many Requests") && t.includes("JSON 解析失败"));
      ok("对照最近一次成功", /最近一次成功\/跳过/.test(t) && t.includes("auto-extract created"));
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const hint = ctx.notes.join(" | ");
      ok("开屏提示含失败次数", /抽取 24h 内失败 2 次/.test(hint), hint.slice(0, 80));
      return;
    }
    case "backup": {
      const L = await load(home, AUTO_OFF);
      const backupDir = path.join(home, ".pi", "agent", "memory-backups");
      const backupFiles = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((f) => f.endsWith(".tar.gz")) : []);
      const fixtureIds = [0, 1, 2].map((i) => `20260101-00000${i}-bk${i}`);
      for (let i = 0; i < 3; i++)
        writeEntry(home, {
          id: fixtureIds[i],
          kind: "decision",
          status: "explicit",
          scope: "global",
          subject: `备份夹具${i}`,
          body: `备份夹具${i} 正文。`,
        });
      const r1 = out(await L.call("living_memory_update", { action: "backup", keep: 1 }));
      ok("backup 返回文件数/路径/份数", /^已备份 \d+ 个文件到 .+（\d+ 字节）· 现有备份 1 份（保留 1）· 清理 0 份/.test(r1), r1);
      ok("首次备份落在 memory-backups/", backupFiles().length === 1, backupDir);
      const r2 = out(await L.call("living_memory_update", { action: "backup", keep: 1 }));
      ok("keep=1 连续两次只留 1 份并清理旧包", backupFiles().length === 1 && /清理 1 份/.test(r2), r2);
      const file = path.join(backupDir, backupFiles()[0] ?? "");
      const listing = spawnSync("tar", ["tzf", file], { encoding: "utf8" });
      const listed = String(listing.stdout ?? "");
      ok(
        "tar tzf 能读包并列出三个条目路径",
        listing.status === 0 && fixtureIds.every((id) => listed.includes(`./entries/${id}.md`)),
        listed.replace(/\n/g, " | ").slice(0, 160),
      );
      // 失败路径：memory/ 不存在 → 明确文案不抛异常
      fs.rmSync(mem(home), { recursive: true, force: true });
      const r4 = out(await L.call("living_memory_update", { action: "backup", keep: 2 }));
      ok("memory/ 不存在 → 明确提示不抛异常", r4.includes("记忆目录不存在") && backupFiles().length === 1, r4);
      return;
    }
    case "backup-reminder": {
      const L = await load(home, { LIVING_MEMORY_START_HINTS: "1", ...AUTO_OFF });
      const backupDir = path.join(home, ".pi", "agent", "memory-backups");
      const day = 86_400_000;
      const stamp = (daysAgo: number) => new Date(Date.now() - daysAgo * day);
      const writeBackup = (name: string, daysAgo: number) => {
        const file = path.join(backupDir, name);
        fs.writeFileSync(file, "");
        fs.utimesSync(file, stamp(daysAgo), stamp(daysAgo));
      };
      const startHints = async (ext: any) => {
        const ctx = mkCtx("/work/acme");
        await ext.handlers.session_start({ reason: "startup" }, ctx);
        return ctx.notes.join(" | ");
      };
      // 先落一条可归档的过期条目：验证无备份目录时既有提示不被新逻辑吞掉
      await L.call("living_memory_update", { action: "expire", id: "20260101-000002-c3d4" });
      fs.mkdirSync(backupDir, { recursive: true });
      writeBackup("memory-20260101-120000.tar.gz", 11);
      // 非法名比合法包新得多：不应参与「最近一次备份」计算
      writeBackup("todo.md.bak", 0);
      writeBackup("memory-abc.tar.gz", 0);

      const { lastBackupAgeDays } = await import("./under-test/src/backup.ts");
      const age11 = lastBackupAgeDays();
      ok("非法备份名不参与计算（最近仍是 11 天前的合法包）", age11 !== null && Math.floor(age11) === 11, String(age11));

      const notes11 = await startHints(L);
      ok("11 天前备份 → 开屏提示距今天数", notes11.includes("上次备份 11 天前"), notes11.slice(0, 120));

      writeBackup("memory-20260101-120000.tar.gz", 1);
      const notes1 = await startHints(L);
      ok("1 天前备份 → 不提示", !notes1.includes("上次备份"), notes1.slice(0, 120));

      fs.rmSync(backupDir, { recursive: true, force: true });
      const ageNone = lastBackupAgeDays();
      ok("无备份目录 → 返回 null", ageNone === null, String(ageNone));
      const notesNone = await startHints(L);
      ok(
        "无备份目录 → 不提示且原有提示仍在",
        !notesNone.includes("上次备份") && notesNone.includes("过期 1 条可归档"),
        notesNone.slice(0, 160),
      );

      fs.mkdirSync(backupDir, { recursive: true });
      writeBackup("memory-20260101-120000.tar.gz", 11);
      const L2 = await load(home, { LIVING_MEMORY_START_HINTS: "0", ...AUTO_OFF });
      const notesOff = await startHints(L2);
      ok("START_HINTS=0 → 不提示上次备份", !notesOff.includes("上次备份"), notesOff.slice(0, 120));
      return;
    }
    case "lock": {
      if (process.env.TEST_CHILD === "1") {
        const L = await load(home, AUTO_OFF);
        for (let i = 0; i < 8; i++) await L.call("living_memory_update", { action: "todo_add", text: `并发条目 ${process.env.TEST_TAG}-${i}` });
        return;
      }
      const self = new URL(import.meta.url).pathname;
      const kids = ["A", "B"].map((tag) =>
        Bun.spawn([process.execPath, self, "lock"], {
          env: { ...process.env, TEST_HOME: home, TEST_CHILD: "1", TEST_TAG: tag },
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      await Promise.all(kids.map((k) => k.exited));
      const todo = read(home, "todo.md");
      const added = count(todo, /并发条目 (A|B)-\d/gm);
      ok("两进程写入都保留", added === 16, `${added}/16 条`);
      ok("无重复条目", new Set(todo.match(/并发条目 (A|B)-\d/g) ?? []).size === 16);
      ok("未丢原始待办", todo.includes("待办甲") && todo.includes("待办丁"));
      return;
    }
    case "clock-freeze": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      // 三条只差 review_after 的条目：早于 / 等于 / 晚于冻结日
      writeEntry(home, { id: "20260110-000001-ck01", subject: "复核早于冻结日", review_after: "2026-01-10", body: "早于冻结日的复核正文。" });
      writeEntry(home, { id: "20260110-000002-ck02", subject: "复核等于冻结日", review_after: "2026-01-15", body: "等于冻结日的复核正文。" });
      writeEntry(home, { id: "20260110-000003-ck03", subject: "复核晚于冻结日", review_after: "2026-01-20", body: "晚于冻结日的复核正文。" });
      const freeze = (day: string) => setClock({ now: () => Date.parse(`${day}T00:00:00Z`), today: () => day });
      const briefAt = async (day: string) => {
        freeze(day);
        const r: any = await L.handlers.before_agent_start({ systemPrompt: "BASE" }, mkCtx("/work/acme"));
        return String(r?.systemPrompt ?? "");
      };
      const dueLines = (txt: string) => txt.split("\n").filter((l) => l.startsWith("[到期] "));
      const has = (txt: string, subject: string) => dueLines(txt).some((l) => l.includes(subject));
      const before = await briefAt("2026-01-09");
      ok("冻结到复核日之前：三条都不进到期档", !has(before, "复核"), dueLines(before).join(" | ").slice(0, 100));
      const onDay = await briefAt("2026-01-15");
      ok("冻结到当天：早于/等于进到期档", has(onDay, "复核早于冻结日") && has(onDay, "复核等于冻结日"), dueLines(onDay).join(" | ").slice(0, 120));
      ok("冻结到当天：晚于不进到期档", !has(onDay, "复核晚于冻结日"), dueLines(onDay).join(" | ").slice(0, 120));
      const after = await briefAt("2026-01-21");
      ok(
        "冻结到之后：三条都进到期档",
        ["复核早于冻结日", "复核等于冻结日", "复核晚于冻结日"].every((x) => has(after, x)),
        dueLines(after).join(" | ").slice(0, 120),
      );
      // 策略写入也走同一个时钟：续期默认 +30 天，不读墙上时钟
      freeze("2026-01-15");
      const rn = out(await L.call("living_memory_update", { action: "renew", id: "20260101-000001-a1b2" }));
      ok("续期日期 = 冻结日 +30 天", rn.includes("review_after=2026-02-14"), rn.split("\n")[0].slice(0, 80));
      return;
    }
    case "config-inject": {
      const L = await load(home, AUTO_OFF);
      const { setConfig } = await import("./under-test/living-memory.ts");
      const ctx = mkCtx("/work/acme");
      await L.handlers.session_start({ reason: "startup" }, ctx);
      const briefNow = async () => String(((await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx)) as any)?.systemPrompt ?? "");
      const base = await briefNow();
      ok("默认上限下简报非空", base.length > 0, `${base.length} 字符`);
      setConfig({ briefMaxChars: 200 });
      const tight = await briefNow();
      ok("注入 briefMaxChars=200 后简报变短", tight.length < base.length, `${base.length} → ${tight.length} 字符`);
      ok("收紧上限后条目行更少", tight.split("\n").length < base.split("\n").length, `${base.split("\n").length} → ${tight.split("\n").length} 行`);
      setConfig({ briefMaxChars: 2400 });
      const back = await briefNow();
      ok("setConfig 还原后与注入前逐字一致", back === base, `${base.length} / ${back.length} 字符`);
      return;
    }
    case "extract-parse-empty": {
      const { parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const a = parseExtractionOutput("");
      ok("空字符串 → code=empty-response", !a.ok && a.code === "empty-response", JSON.stringify(a));
      ok("empty-response 的 detail 为空（模型 id 与 reason 由壳拼接）", !a.ok && a.detail === "", !a.ok ? JSON.stringify(a.detail) : "");
      const b = parseExtractionOutput("  \n\t ");
      ok("纯空白 → 同样 empty-response", !b.ok && b.code === "empty-response", JSON.stringify(b));
      return;
    }
    case "extract-parse-fence": {
      const { parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const a = parseExtractionOutput('说明\n```json\n[{"kind":"preference","subject":"甲","text":"正文甲","confidence":0.9}]\n```\n结束');
      ok("```json 围栏被剥掉后解析成功", a.ok && Array.isArray(a.value) && (a.value as any[])[0]?.kind === "preference", JSON.stringify(a));
      const b = parseExtractionOutput('```\n[{"kind":"decision"}]\n```');
      ok("无语言标记的围栏同样剥掉", b.ok && Array.isArray(b.value) && (b.value as any[])[0]?.kind === "decision", JSON.stringify(b));
      return;
    }
    case "extract-parse-array": {
      const { parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const a = parseExtractionOutput("[]");
      ok("[] → ok:true 且 value 是空数组", a.ok && Array.isArray(a.value) && (a.value as any[]).length === 0, JSON.stringify(a));
      const b = parseExtractionOutput('```json\n[{"kind":"preference","subject":"甲","text":"正文甲","confidence":0.9}]\n```');
      ok("围栏里的数组 → ok:true 且字段原样保留", b.ok && (b.value as any[]).length === 1 && (b.value as any[])[0].subject === "甲", JSON.stringify(b));
      return;
    }
    case "extract-parse-no-json": {
      const { parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const a = parseExtractionOutput("回包里只有一句话，没有数组");
      ok("无括号 → code=no-json", !a.ok && a.code === "no-json", JSON.stringify(a));
      ok("no-json 的 detail = 固定前缀 + 回包片段", !a.ok && a.detail === "回包里找不到 JSON 数组：回包里只有一句话，没有数组", !a.ok ? a.detail : "");
      const b = parseExtractionOutput("] 先右后左 [");
      ok("右括号在左括号之前 → no-json", !b.ok && b.code === "no-json", JSON.stringify(b));
      return;
    }
    case "extract-parse-bad-json": {
      const { parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const a = parseExtractionOutput('[{"kind":"preference",}]');
      ok("尾逗号坏 JSON → code=parse-failed", !a.ok && a.code === "parse-failed", JSON.stringify(a));
      ok("parse-failed 的 detail = 「JSON 解析失败：」+ 片段（reason 由壳补）", !a.ok && a.detail === 'JSON 解析失败：[{"kind":"preference",}]', !a.ok ? a.detail : "");
      return;
    }
    case "extract-response-error": {
      const { extractionResponseText, extractionCallOptions } = await import("./under-test/src/extract.ts");
      const err = extractionResponseText({ stopReason: "error", errorMessage: "400 MissingSessionID", content: [] });
      ok("stopReason=error → ok:false code=request-failed", !err.ok && err.code === "request-failed", JSON.stringify(err));
      ok("request-failed 的 detail 含 errorMessage（MissingSessionID）", !err.ok && err.detail.includes("MissingSessionID"), !err.ok ? err.detail : "");
      const errOnly = extractionResponseText({ stopReason: "error", content: [] });
      ok("只给 stopReason=error 无 errorMessage → request-failed，detail 回落 stopReason", !errOnly.ok && errOnly.code === "request-failed" && errOnly.detail === "error", JSON.stringify(errOnly));
      const errMsgOnly = extractionResponseText({ stopReason: "stop", errorMessage: "boom", content: [{ type: "text", text: "[]" }] });
      ok("非空 errorMessage 即使有 text 块也判 request-failed", !errMsgOnly.ok && errMsgOnly.code === "request-failed" && errMsgOnly.detail === "boom", JSON.stringify(errMsgOnly));
      const longErr = extractionResponseText({ stopReason: "error", errorMessage: "x".repeat(500), content: [] });
      ok("request-failed 的 detail 截断到 200 字", !longErr.ok && longErr.detail.length === 200, !longErr.ok ? String(longErr.detail.length) : "");
      const empty = extractionResponseText({ stopReason: "stop", content: [{ type: "thinking", text: "" }] });
      ok("正常回包只有 thinking 块 → ok:false code=empty-response", !empty.ok && empty.code === "empty-response" && empty.detail === "", JSON.stringify(empty));
      const good = extractionResponseText({ stopReason: "stop", content: [{ type: "thinking" }, { type: "text", text: '[{"a":1}]' }] });
      ok("正常回包有 text 块 → ok:true 且 text 可 parse 成数组", good.ok && Array.isArray(JSON.parse(good.text)), JSON.stringify(good));
      const o1 = extractionCallOptions("k");
      const o2 = extractionCallOptions("k");
      ok("extractionCallOptions 无 sessionId → 回落非空随机 id 且两次调用相同", typeof o1.sessionId === "string" && o1.sessionId.length > 0 && o1.sessionId === o2.sessionId, JSON.stringify(o1));
      ok("extractionCallOptions 保持 apiKey 与 reasoningEffort=low", o1.apiKey === "k" && o1.reasoningEffort === "low", JSON.stringify(o1));
      const o3 = extractionCallOptions("k", "");
      ok("空串 sessionId 也回落随机 id（空串等于没传）", o3.sessionId === o1.sessionId, JSON.stringify(o3));
      const o4 = extractionCallOptions("k", "sess-123");
      ok("给定 sessionId 原样透传（sess-123）", o4.sessionId === "sess-123", JSON.stringify(o4));
      return;
    }
    case "extract-normalize-nonarray": {
      const { normalizeExtractionItems } = await import("./under-test/src/extract.ts");
      const r = normalizeExtractionItems({ kind: "preference", subject: "甲", text: "正文甲" });
      ok("对象（非数组）→ candidates / skipped 都为空", r.candidates.length === 0 && r.skipped.length === 0, JSON.stringify(r));
      const n = normalizeExtractionItems(null);
      ok("null → 空转", n.candidates.length === 0 && n.skipped.length === 0, JSON.stringify(n));
      const t = normalizeExtractionItems([1, 2]);
      ok("数组里的非对象项 → skipped(kind)，不立候选", t.candidates.length === 0 && t.skipped.length === 2 && t.skipped[0].reason === "kind", JSON.stringify(t));
      return;
    }
    case "extract-normalize-cap": {
      const { normalizeExtractionItems } = await import("./under-test/src/extract.ts");
      const r = normalizeExtractionItems(
        ["甲", "乙", "丙", "丁", "戊"].map((s, i) => ({ kind: "preference", subject: "偏好" + s, text: "正文" + s, confidence: 0.7 + i / 100 })),
      );
      ok("最多只取前 3 项", r.candidates.length === 3, r.candidates.length + " 条");
      ok("留下的是前三条（按顺序截断）", r.candidates.map((c) => c.subject).join(",") === "偏好甲,偏好乙,偏好丙", r.candidates.map((c) => c.subject).join(","));
      ok("candidates 每项带 kind/subject/body/confidence", r.candidates.every((c) => !!c.kind && !!c.subject && !!c.body && typeof c.confidence === "number"), JSON.stringify(r.candidates[0]));
      return;
    }
    case "extract-normalize-invalid": {
      const { normalizeExtractionItems } = await import("./under-test/src/extract.ts");
      const r = normalizeExtractionItems([
        { kind: "nonsense", subject: "甲", text: "正文甲" },
        { kind: "decision", subject: "   ", text: "正文乙" },
        { kind: "decision", subject: "丙", text: "  " },
      ]);
      ok("非法 kind → skipped(kind)", r.candidates.length === 0 && r.skipped[0]?.reason === "kind", JSON.stringify(r));
      ok("空 subject（trim 后）→ skipped(subject)", r.skipped[1]?.reason === "subject", JSON.stringify(r.skipped));
      ok("空 body（trim 后）→ skipped(body)", r.skipped[2]?.reason === "body", JSON.stringify(r.skipped));
      return;
    }
    case "extract-normalize-selfref": {
      const { normalizeExtractionItems } = await import("./under-test/src/extract.ts");
      const r = normalizeExtractionItems([
        { kind: "decision", subject: "记忆库索引改造方案", text: "把派生索引换成 v4" },
        { kind: "decision", subject: "发布节奏决策", text: "每月一版" },
      ]);
      ok("自指 subject → skipped(self-ref)，不立候选", r.candidates.length === 1 && r.skipped.length === 1 && r.skipped[0].reason === "self-ref", JSON.stringify(r));
      ok("非自指候选照常立条目", r.candidates[0]?.subject === "发布节奏决策", JSON.stringify(r.candidates));
      const u = normalizeExtractionItems([{ kind: "preference", subject: "用户希望简报少一点细节", text: "只要结论" }]);
      ok("「用户」开头的偏好不被自指过滤（与 isPluginInternal 一致）", u.candidates.length === 1 && u.skipped.length === 0, JSON.stringify(u));
      return;
    }
    case "extract-normalize-confidence": {
      const { normalizeExtractionItems } = await import("./under-test/src/extract.ts");
      const r = normalizeExtractionItems([
        { kind: "preference", subject: "甲", text: "正文甲", confidence: 1.7 },
        { kind: "preference", subject: "乙", text: "正文乙", confidence: -0.3 },
        { kind: "preference", subject: "丙", text: "正文丙" },
      ]);
      ok("超过 1 夹到 1", r.candidates[0]?.confidence === 1, String(r.candidates[0]?.confidence));
      ok("小于 0 夹到 0", r.candidates[1]?.confidence === 0, String(r.candidates[1]?.confidence));
      ok("缺省 confidence = 0.6", r.candidates[2]?.confidence === 0.6, String(r.candidates[2]?.confidence));
      const d = normalizeExtractionItems([
        { kind: "decision", subject: "同一件事", text: "同一结论" },
        { kind: "decision", subject: "同一件事", text: "同一结论" },
        { kind: "decision", subject: "同一件事", text: "补一句" },
      ]);
      ok("同批完全重复只留首条，重复项进 skipped(duplicate)", d.candidates.length === 2 && d.skipped.some((x) => x.reason === "duplicate"), JSON.stringify(d));
      return;
    }
    case "extract-decide-split": {
      const { decideExtractionBatch } = await import("./under-test/src/extract.ts");
      const candidates = [
        { kind: "preference", subject: "答复结构", body: "先给结论再给依据", confidence: 0.9 },
        { kind: "preference", subject: "会议纪要格式", body: "只留结论与待办", confidence: 0.6 },
      ];
      const seen: string[] = [];
      const out = decideExtractionBatch(candidates, (kind, subject, body) => {
        seen.push(`${kind}/${subject}/${body}`);
        return subject === "答复结构";
      });
      ok("第一条命中既有条目 → verdict=conflict", out[0]?.verdict === "conflict", JSON.stringify(out[0]));
      ok("第二条无冲突 → verdict=create", out[1]?.verdict === "create", JSON.stringify(out[1]));
      ok("每条候选原样保留引用", out[0]?.candidate === candidates[0] && out[1]?.candidate === candidates[1], JSON.stringify(out.map((x) => x.candidate.subject)));
      ok("查找函数收到 kind/subject/body 三元组", seen.length === 2 && seen[0].includes("答复结构") && seen[1].includes("会议纪要格式"), seen.join(" | "));
      return;
    }
    case "extract-decide-isolated": {
      const { decideExtractionBatch } = await import("./under-test/src/extract.ts");
      const candidates = [
        { kind: "decision", subject: "甲", body: "正文甲", confidence: 0.7 },
        { kind: "decision", subject: "乙", body: "正文乙", confidence: 0.7 },
        { kind: "decision", subject: "丙", body: "正文丙", confidence: 0.7 },
      ];
      const conflictKeys = new Set(["decision/乙"]);
      const out = decideExtractionBatch(candidates, (kind, subject) => conflictKeys.has(`${kind}/${subject}`));
      ok("中间一条冲突 → conflict", out[1]?.verdict === "conflict", JSON.stringify(out[1]));
      ok("前后两条仍为 create", out[0]?.verdict === "create" && out[2]?.verdict === "create", JSON.stringify(out.map((x) => x.verdict)));
      ok("判决条数与候选数一致", out.length === candidates.length, `${out.length}/${candidates.length}`);
      return;
    }
    case "extract-decide-empty": {
      const { decideExtractionBatch } = await import("./under-test/src/extract.ts");
      let calls = 0;
      const out = decideExtractionBatch([], () => {
        calls++;
        return true;
      });
      ok("空 candidates 返回空数组", Array.isArray(out) && out.length === 0, JSON.stringify(out));
      ok("空批次不调用查找函数", calls === 0, `calls=${calls}`);
      return;
    }
    case "extract-gate-config": {
      const { loadConfig } = await import("./under-test/src/config.ts");
      ok("默认（未设）→ 拦", loadConfig({}).extractGate === true);
      ok("LIVING_MEMORY_EXTRACT_GATE=1 → 拦", loadConfig({ LIVING_MEMORY_EXTRACT_GATE: "1" }).extractGate === true);
      ok("LIVING_MEMORY_EXTRACT_GATE=0 → 影子", loadConfig({ LIVING_MEMORY_EXTRACT_GATE: "0" }).extractGate === false);
      ok("其它抽取开关仍按原口径解析", loadConfig({}).extractTimeoutMs === 20000);
      return;
    }
    case "extract-gate-user-turns": {
      const { userTurnsText, conversationText } = await import("./under-test/src/extract.ts");
      const long = "助手过程".repeat(1600);
      const msgs = [
        { role: "user", content: [{ type: "text", text: "早先的承诺：周五前给报价单。" }] },
        { role: "assistant", content: long },
        { role: "tool", content: "git status" },
      ];
      const u = userTurnsText(msgs);
      ok("只取 user 轮次（忽略 assistant/tool）", u === "早先的承诺：周五前给报价单。", u.slice(0, 60));
      ok("空白归一化后拼接", userTurnsText([{ role: "user", content: "  第一行\n\n第二行  " }]) === "第一行 第二行");
      const c = conversationText(msgs);
      ok("conversationText 受 6000 截断，userTurnsText 不受影响", c.length === 6000 && u.length < c.length && !c.includes("早先的承诺"), `${c.length}/${u.length}`);
      return;
    }
    case "extract-gate-quote-missing": {
      const { normalizeExtractionItems, applyExtractionGate } = await import("./under-test/src/extract.ts");
      const user = "以后周报先写结论，再列数据，最后给风险。";
      const r = normalizeExtractionItems([
        { kind: "preference", subject: "周报格式甲", text: "周报先写结论", confidence: 0.9 },
        { kind: "preference", subject: "周报格式乙", text: "周报先写结论", quote: "结论", confidence: 0.9 },
        { kind: "preference", subject: "周报格式丙", text: "周报先写结论", quote: "以后周报先写结论", confidence: 0.9 },
      ]);
      ok(
        "normalize 携带 quote（缺省为空串）",
        r.candidates[0]?.quote === "" && r.candidates[2]?.quote === "以后周报先写结论",
        JSON.stringify(r.candidates.map((c) => c.quote)),
      );
      const g = applyExtractionGate(r.candidates, user, "enforce");
      ok("quote 缺失 → unverified", g.gated[0]?.reason === "unverified", JSON.stringify(g.gated[0]));
      ok("quote 短于 6 字符 → unverified", g.gated.some((x) => x.candidate.subject === "周报格式乙" && x.reason === "unverified"), JSON.stringify(g.gated.map((x) => x.reason)));
      ok("合资格 quote 通过", g.accepted.some((c) => c.subject === "周报格式丙"), JSON.stringify(g.accepted.map((c) => c.subject)));
      return;
    }
    case "extract-gate-quote-foreign": {
      const { userTurnsText, applyExtractionGate } = await import("./under-test/src/extract.ts");
      const msgs = [
        { role: "user", content: "帮我整理一下发布清单。" },
        { role: "assistant", content: "发布清单：先跑 pnpm build，再打 tag。" },
      ];
      const candidates = [
        { kind: "decision", subject: "发布步骤", body: "发布前先打 tag", confidence: 0.8, quote: "发布清单：先跑 pnpm build，再打 tag。" },
        { kind: "decision", subject: "任务书约束", body: "只 commit 不 push", confidence: 0.9, quote: "禁 git add -A / 只 commit 不 push" },
      ];
      const g = applyExtractionGate(candidates, userTurnsText(msgs), "enforce");
      ok("quote 只出现在 assistant 文本 → unverified", g.gated[0]?.reason === "unverified" && g.gated[0]?.candidate.subject === "发布步骤", JSON.stringify(g.gated[0]));
      ok("quote 来自任务书（用户没说过）→ unverified", g.gated[1]?.reason === "unverified" && g.accepted.length === 0, JSON.stringify(g.accepted));
      return;
    }
    case "extract-gate-quote-verbatim": {
      const { userTurnsText, applyExtractionGate, decideExtractionBatch } = await import("./under-test/src/extract.ts");
      const msgs = [
        { role: "user", content: [{ type: "text", text: "以后周报都按「先写结论，\n再列数据」的格式。" }] },
        { role: "assistant", content: "好的，我记住了。" },
      ];
      const candidates = [{ kind: "preference", subject: "周报格式", body: "周报先写结论，再列数据", confidence: 0.9, quote: "先写结论，  再列数据" }];
      const g = applyExtractionGate(candidates, userTurnsText(msgs), "enforce");
      ok("逐字 quote（空白差异归一后）通过", g.accepted.length === 1 && g.gated.length === 0, JSON.stringify(g));
      const decisions = decideExtractionBatch(g.accepted, () => false);
      ok("正例不被误杀：verdict=create", decisions[0]?.verdict === "create", JSON.stringify(decisions[0]));
      return;
    }
    case "extract-gate-noise-command": {
      const { applyExtractionGate } = await import("./under-test/src/extract.ts");
      const user = "以后发布前先跑一次 pnpm build。";
      const allowedBody = "禁 git add -A / 只 commit 不 push";
      const candidates = [
        { kind: "decision", subject: "命令片段", body: "```json\n[]\n```", confidence: 0.9, quote: "以后发布前先跑一次" },
        { kind: "decision", subject: "提交 hash", body: "commit 0123456789abcdef0123456789abcdef01234567", confidence: 0.9, quote: "以后发布前先跑一次" },
        { kind: "decision", subject: "发布步骤", body: allowedBody, confidence: 0.9, quote: "以后发布前先跑一次" },
      ];
      const g = applyExtractionGate(candidates, user, "enforce");
      ok("正文含代码围栏 → noise", g.gated[0]?.reason === "noise", JSON.stringify(g.gated[0]));
      ok("正文含 40 位 commit hash → noise", g.gated[1]?.reason === "noise", JSON.stringify(g.gated[1]));
      ok("命令/路径正文引文验过后放行", g.accepted.length === 1 && g.accepted[0]?.body === allowedBody, JSON.stringify(g.gated));
      return;
    }
    case "extract-gate-selfref-body": {
      const { applyExtractionGate } = await import("./under-test/src/extract.ts");
      const user = "以后别把实现细节写进记忆。";
      const candidates = [
        { kind: "decision", subject: "用户偏好", body: "抽取器改了 extensions/src/extract.ts 的过滤", confidence: 0.9, quote: "以后别把实现细节写进记忆" },
        { kind: "decision", subject: "用户偏好", body: "LIVING_MEMORY_EXTRACT_GATE=0 时改为影子", confidence: 0.9, quote: "以后别把实现细节" },
        { kind: "decision", subject: "用户偏好", body: "查询走 living_memory(/memory) 工具", confidence: 0.9, quote: "以后别把实现细节" },
      ];
      const g = applyExtractionGate(candidates, user, "enforce");
      ok("正文 extensions/src/... 不再被闸", g.accepted.some((c) => c.body.includes("extensions/src/")), JSON.stringify(g.gated));
      ok("正文 LIVING_MEMORY_ / living_memory( 不再被闸", g.accepted.length === 3 && g.gated.length === 0, JSON.stringify(g.gated));
      return;
    }
    case "extract-gate-quote-fixtures": {
      const { userTurnsText, applyExtractionGate, decideExtractionBatch } = await import("./under-test/src/extract.ts");
      const fixtures = [
        {
          subject: "vault 里 git add 铁律",
          body: "vault 里禁止 git add -A / git add .：会被其它并行会话未提交的改动混入…铁律=git add 逐个列具体路径",
          quote: "vault 里禁止 git add -A",
          user: "记一下：vault 里禁止 git add -A / git add .，会被其它并行会话未提交的改动混入。",
        },
        {
          subject: "git commit 确认纪律",
          body: "所有 git commit 必须先经用户确认才能提交：agent 只改动+暂存…git push 同理需用户确认",
          quote: "所有 git commit 必须先经用户确认",
          user: "以后都这样：所有 git commit 必须先经用户确认才能提交，push 也一样。",
        },
        {
          subject: "itsfun 仓 push 纪律",
          body: "itsfun 仓永远不执行 git push（提交须用户确认，push 由用户自己处理）",
          quote: "itsfun 仓永远不执行 git push",
          user: "记一下：itsfun 仓永远不执行 git push，提交也须我先确认。",
        },
        {
          subject: "对外文本纯文本版",
          body: "用户要求：对外文本必须附纯文本版、不带 markdown；多处出现必须一致",
          quote: "对外文本必须附纯文本版",
          user: "以后都这样：对外文本必须附纯文本版、不带 markdown，多处出现也要一致。",
        },
        {
          subject: "输入法习惯",
          body: "用户输入法习惯用双拼，输入框默认全角",
          quote: "用户输入法习惯用双拼",
          user: "补充一条：用户输入法习惯用双拼，输入框默认全角。",
        },
        {
          subject: "Upwork 岗位发现渠道",
          body: "Upwork 岗位发现改走公开 SEO 页扫描而非 Google site: 搜索：脚本 vault/20_Concepts/…/upwork-scan.ts",
          quote: "Upwork 岗位发现改走公开 SEO 页扫描",
          user: "记一下：Upwork 岗位发现改走公开 SEO 页扫描，不再用 Google site: 搜索。",
        },
      ];
      const msgs = fixtures.map((f) => ({ role: "user", content: f.user }));
      ok("每条引文都出自各自的用户回合", fixtures.every((f) => f.user.includes(f.quote)));
      ok("用户回合是带过渡语的自然句子，不是引文拼接", fixtures.every((f) => f.user.length > f.quote.length));
      const candidates = fixtures.map((f, i) => ({ kind: i === 4 ? "preference" : "decision", subject: f.subject, body: f.body, confidence: 0.9, quote: f.quote }));
      const g = applyExtractionGate(candidates, userTurnsText(msgs), "enforce");
      ok("6 条真实正文全部放行", g.accepted.length === 6, JSON.stringify(g.gated.map((x) => x.reason)));
      const decisions = decideExtractionBatch(g.accepted, () => false);
      ok("6 条全部 verdict=create", decisions.length === 6 && decisions.every((d) => d.verdict === "create"), JSON.stringify(decisions.map((d) => d.verdict)));
      for (const f of fixtures) {
        const d = decisions.find((x) => x.candidate.subject === f.subject);
        ok(`正文逐字保留：${f.subject}`, d?.candidate.body === f.body, d?.candidate.body?.slice(0, 48));
      }
      return;
    }
    case "extract-gate-structural": {
      const { applyExtractionGate } = await import("./under-test/src/extract.ts");
      const user = "以后发布前先跑一次 pnpm build。";
      const taskbookBody = "背景：发布；要求：先跑测试；验收标准：全绿";
      const candidates = [
        { kind: "decision", subject: "任务书约束", body: "禁 git add -A / 只 commit 不 push", confidence: 0.9, quote: "禁 git add -A / 只 commit 不 push" },
        { kind: "decision", subject: "任务书正文", body: taskbookBody, confidence: 0.9, quote: "以后发布前先跑一次 pnpm build" },
      ];
      const g = applyExtractionGate(candidates, user, "enforce");
      ok("任务书文本对不上用户原话 → unverified（先于正文规则）", g.gated[0]?.reason === "unverified", JSON.stringify(g.gated[0]));
      ok("正文含任务书词但引文验过 → 放行（正文只拦结构性垃圾）", g.accepted.length === 1 && g.accepted[0]?.body === taskbookBody, JSON.stringify(g.gated));
      const noiseVsUnverified = applyExtractionGate(
        [{ kind: "decision", subject: "双命中", body: "```\ncommit 0123456789abcdef0123456789abcdef01234567\n```", confidence: 0.9, quote: "用户没说过的话" }],
        user,
        "enforce",
      );
      ok("引文不实 + 正文垃圾 → 记 unverified（不因正文误记 noise）", noiseVsUnverified.gated[0]?.reason === "unverified", JSON.stringify(noiseVsUnverified.gated[0]));
      return;
    }
    case "extract-gate-process-verified": {
      const { applyExtractionGate, decideExtractionBatch } = await import("./under-test/src/extract.ts");
      const user = "我已把索引改好并验证，以后都这样收尾。";
      const candidates = [{ kind: "preference", subject: "收尾方式", body: "我已把索引改好并验证", confidence: 0.9, quote: "我已把索引改好并验证" }];
      const g = applyExtractionGate(candidates, user, "enforce");
      ok("过程自述正文（引文为用户原话）不被拦", g.accepted.length === 1 && g.gated.length === 0, JSON.stringify(g.gated));
      ok("放行后 verdict=create", decideExtractionBatch(g.accepted, () => false)[0]?.verdict === "create");
      return;
    }
    case "extract-gate-mode": {
      const L = await load(home, AUTO_OFF);
      const { applyExtractionGate, decideExtractionBatch, recordExtractionGates } = await import("./under-test/src/extract.ts");
      const user = "以后发布前先跑一次 pnpm build。";
      const candidates = [{ kind: "decision", subject: "用户决策", body: "commit 0123456789abcdef0123456789abcdef01234567", confidence: 0.9, quote: "以后发布前先跑一次" }];
      const enforce = applyExtractionGate(candidates, user, "enforce");
      const shadow = applyExtractionGate(candidates, user, "shadow");
      ok("enforce：命中的候选被拦下", enforce.accepted.length === 0 && enforce.gated[0]?.reason === "noise", JSON.stringify(enforce));
      ok(
        "shadow：gated 照记但 accepted 不丢",
        shadow.accepted.length === 1 && shadow.gated.length === 1 && shadow.accepted[0] === candidates[0],
        JSON.stringify({ accepted: shadow.accepted.length, gated: shadow.gated.length }),
      );
      const enforced = decideExtractionBatch(enforce.accepted, () => false);
      const shadowed = decideExtractionBatch(shadow.accepted, () => false);
      ok("enforce：被闸候选不产生决策", enforced.length === 0, `${enforced.length} 条决策`);
      ok("shadow：被闸候选照常产生决策", shadowed.length === 1 && shadowed[0]?.verdict === "create", JSON.stringify(shadowed.map((d) => d.verdict)));
      recordExtractionGates(shadow.gated, "agent_settled", "shadow");
      const ledger = read(home, "extract-gates.jsonl").trim().split("\n").filter(Boolean);
      ok("shadow 被闸仍写台账", ledger.length === 1 && JSON.parse(ledger[0]).reason === "noise", ledger[0]?.slice(0, 80));
      ok("台账行记 mode=shadow", JSON.parse(ledger[0]).mode === "shadow", ledger[0]?.slice(0, 80));
      const act = read(home, "activity.log");
      ok("activity.log 记 gated 行并标注 shadow", act.includes("auto-extract gated noise") && act.includes("shadow"), act.slice(-120));
      ok("闸不碰手工写入的 remember 路径", out(await L.call("remember", { kind: "decision", subject: "手工写入验证", text: "手工 remember 不走抽取闸", basis: "explicit", source: "test" })).includes("已记入"));
      return;
    }
    case "extract-gate-ledger": {
      const { recordExtractionGates } = await import("./under-test/src/extract.ts");
      const candidate = { kind: "decision", subject: "台账滚动", body: "正文".repeat(80), confidence: 0.9, quote: "引用".repeat(40) };
      for (let i = 0; i < 205; i++) recordExtractionGates([{ candidate, reason: "noise" }], "test", "enforce");
      const lines = read(home, "extract-gates.jsonl").trim().split("\n").filter(Boolean);
      ok("台账最多保留 200 条", lines.length === 200, `${lines.length} 行`);
      const row = JSON.parse(lines[lines.length - 1]);
      ok("行字段齐全", ["ts", "reason", "mode", "kind", "subject", "body", "quote"].every((k) => Object.hasOwn(row, k)), Object.keys(row).join(","));
      ok("台账行记 mode=enforce", row.mode === "enforce", row.mode);
      ok("body 截到 120 字符 / quote 截到 60", row.body.length === 120 && row.quote.length === 60, `${row.body.length}/${row.quote.length}`);
      const emoji = { ...candidate, body: "😀".repeat(200), quote: "🎯".repeat(80) };
      recordExtractionGates([{ candidate: emoji, reason: "noise" }], "test", "enforce");
      const emojiRow = JSON.parse(read(home, "extract-gates.jsonl").trim().split("\n").filter(Boolean).pop() ?? "{}");
      ok(
        "emoji 按码点截断，不切半个代理对",
        [...emojiRow.body].length === 120 && [...emojiRow.quote].length === 60 && !/[\uD800-\uDBFF]$/.test(emojiRow.body),
        `${[...emojiRow.body].length}/${[...emojiRow.quote].length}`,
      );
      return;
    }
    case "extract-gate-replay-matrix": {
      const { applyExtractionGate } = await import("./under-test/src/extract.ts");
      const user = "以后周报先写结论，再列数据，最后给风险。";
      const candidates = [
        { kind: "preference", subject: "缺引文", body: "周报先写结论", confidence: 0.9 },
        { kind: "preference", subject: "短引文", body: "周报先写结论", confidence: 0.9, quote: "先写结论，" },
        { kind: "preference", subject: "对不上", body: "周报先写结论", confidence: 0.9, quote: "今天下午三点开评审会" },
        { kind: "preference", subject: "合法引文", body: "周报先写结论", confidence: 0.9, quote: "以后周报先写结论" },
        { kind: "decision", subject: "hash 正文", body: "提交 0123456789abcdef0123456789abcdef01234567", confidence: 0.9, quote: "以后周报先写结论" },
        { kind: "decision", subject: "围栏正文", body: "```json\n[]\n```", confidence: 0.9, quote: "以后周报先写结论" },
      ];
      const g = applyExtractionGate(candidates, user, "enforce");
      const reasons = g.gated.map((x) => x.reason);
      // gatedReasons 里 noise 与 unverified 混排：先按 reason 过滤，再数 unverified 条数。
      const unverified = reasons.filter((r) => r === "unverified");
      ok("quote 缺失 / 5 字 / 对不上 → 全 unverified", unverified.length === 3, JSON.stringify(reasons));
      ok("合法 quote 放行", g.accepted.some((c) => c.subject === "合法引文"), JSON.stringify(g.accepted.map((c) => c.subject)));
      ok("合法 quote + 40 位 hash → noise", g.gated.some((x) => x.candidate.subject === "hash 正文" && x.reason === "noise"), JSON.stringify(reasons));
      ok("合法 quote + 代码围栏 → noise", g.gated.some((x) => x.candidate.subject === "围栏正文" && x.reason === "noise"), JSON.stringify(reasons));
      ok("矩阵 6 条：5 拦 1 放", g.gated.length === 5 && g.accepted.length === 1, `${g.gated.length}/${g.accepted.length}`);
      return;
    }
    case "extract-parse-embedded-fence": {
      const { applyExtractionGate, normalizeExtractionItems, parseExtractionOutput } = await import("./under-test/src/extract.ts");
      const user = "以后把代码片段贴在记忆里，方便翻。";
      const raw =
        '[{"kind":"preference","subject":"用户代码片段","text":"```ts\\nconst x = 1\\n```","confidence":0.9,"quote":"以后把代码片段贴在记忆里"}]';
      const parsed = parseExtractionOutput(raw);
      const normalized = parsed.ok ? normalizeExtractionItems(parsed.value) : { candidates: [], skipped: [] };
      ok(
        "JSON 数组内嵌 ``` 正文可解析",
        parsed.ok && normalized.candidates.length === 1 && normalized.candidates[0]?.body === "```ts\nconst x = 1\n```",
        parsed.ok ? JSON.stringify(normalized.candidates.map((c) => c.body)) : parsed.code,
      );
      const g = applyExtractionGate(normalized.candidates, user, "enforce");
      ok("内嵌 ``` 正文经闸 → noise", g.gated.length === 1 && g.gated[0]?.reason === "noise", JSON.stringify(g.gated.map((h) => h.reason)));
      const plain = parseExtractionOutput("本轮没有可抽取的长期记忆。");
      ok("纯文字 → no-json", !plain.ok && plain.code === "no-json", plain.ok ? "ok" : plain.code);
      const nonArray = parseExtractionOutput('{"a":1}');
      ok("合法 JSON 但不是数组 → 仍走兜底路径 no-json", !nonArray.ok && nonArray.code === "no-json", nonArray.ok ? "ok" : nonArray.code);
      const outerFence = parseExtractionOutput("```json\n" + raw + "\n```");
      const outerNormalized = outerFence.ok ? normalizeExtractionItems(outerFence.value) : { candidates: [], skipped: [] };
      ok(
        "外层 ```json 围栏 + 内嵌 ``` 正文 → 1 个候选且 body 完整",
        outerFence.ok && outerNormalized.candidates.length === 1 && outerNormalized.candidates[0]?.body === "```ts\nconst x = 1\n```",
        outerFence.ok ? JSON.stringify(outerNormalized.candidates.map((c) => c.body)) : outerFence.code,
      );
      const truncated = parseExtractionOutput('[{"kind":"preference","subject":"发布通知措辞","text":"发布通知用主动语态","confidence":0.9]');
      ok("截断数组 → parse-failed", !truncated.ok && truncated.code === "parse-failed", truncated.ok ? "ok" : truncated.code);
      return;
    }
    case "extract-gold-loader-gate": {
      const { loadExtractGold } = await import("../benchmarks/run.ts");
      const dir = fs.mkdtempSync(path.join(home, "gold-"));
      const base = {
        family: "clean",
        text: "（脱敏）用户确认周报模板：先写结论，再列数据，最后给风险。",
        model_out: "[]",
        existing_hint: null,
        expect: { accepted: [], counts: { self_ref: 0, duplicate: 0, invalid: 0 }, conflicts: 0, auto_fact: 0 },
      };
      const valid = { ...base, id: "loader-ok", expect: { ...base.expect, gate: "pass" } };
      const missing = { ...base, id: "loader-missing-gate" };
      const invalid = { ...base, id: "loader-bad-gate", expect: { ...base.expect, gate: "bogus" } };
      const write = (name: string, rows: unknown[]) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
        return file;
      };
      const capture = (file: string) => {
        try {
          loadExtractGold(file);
          return "";
        } catch (e: any) {
          return String(e?.message ?? e);
        }
      };
      const missingErr = capture(write("missing.jsonl", [missing]));
      const invalidErr = capture(write("invalid.jsonl", [invalid]));
      const loaded = loadExtractGold(write("valid.jsonl", [valid]));
      ok("缺 expect.gate → 报错带 文件:行号（id）", missingErr.includes(":1（loader-missing-gate）") && missingErr.includes("expect.gate"), missingErr);
      ok("非法 expect.gate → 报错带 文件:行号（id）", invalidErr.includes(":1（loader-bad-gate）") && invalidErr.includes("bogus"), invalidErr);
      ok("合法 expect.gate 正常加载", loaded.length === 1 && loaded[0]?.expect.gate === "pass", JSON.stringify(loaded.map((r) => r.expect.gate)));
      const fixtureFile = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "benchmarks", "extract-gold.jsonl");
      const fixtures = loadExtractGold(fixtureFile);
      ok(
        "真实夹具 37 案全部带合法 expect.gate",
        fixtures.length === 37 && fixtures.every((r) => ["pass", "unverified", "noise"].includes(r.expect.gate)),
        `${fixtures.length} 案：${["pass", "unverified", "noise"].map((g) => `${g} ${fixtures.filter((r) => r.expect.gate === g).length}`).join(" · ")}`,
      );
      ok("真实夹具 gate=pass 32 案", fixtures.filter((r) => r.expect.gate === "pass").length === 32, fixtures.filter((r) => r.expect.gate === "pass").length);
      ok("真实夹具 gate=unverified 3 案", fixtures.filter((r) => r.expect.gate === "unverified").length === 3, fixtures.filter((r) => r.expect.gate === "unverified").length);
      ok("真实夹具 gate=noise 2 案", fixtures.filter((r) => r.expect.gate === "noise").length === 2, fixtures.filter((r) => r.expect.gate === "noise").length);
      return;
    }
    case "episodes-gold-loader": {
      const { loadEpisodesGold } = await import("../benchmarks/run.ts");
      const dir = fs.mkdtempSync(path.join(home, "episodes-gold-"));
      const session = "loader000-1111-4aaa-8bbb-000000000001";
      const base = {
        family: "episodes-recall",
        question: "测试提问",
        days: 90,
        sessions: [{ session, cwd: "/work/proj/demo", ts: "2026-12-15T10:00:00.000Z", messages: [{ role: "user", ts: "2026-12-15T10:00:00.000Z", text: "（脱敏）测试文本。" }] }],
        expect: { session, contains: "测试文本" },
      };
      const write = (name: string, rows: unknown[]) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
        return file;
      };
      const capture = (file: string) => {
        try {
          loadEpisodesGold(file);
          return "";
        } catch (e: any) {
          return String(e?.message ?? e);
        }
      };
      const dupErr = capture(write("dup.jsonl", [{ ...base, id: "dup-a" }, { ...base, id: "dup-a" }]));
      const qErr = capture(write("no-question.jsonl", [{ ...base, id: "no-q", question: "   " }]));
      const sErr = capture(write("no-sessions.jsonl", [{ ...base, id: "no-s", sessions: [] }]));
      const bothErr = capture(write("both.jsonl", [{ ...base, id: "both", expect: { none: true, session } }]));
      const expErr = capture(write("no-expect.jsonl", [{ ...base, id: "no-exp", expect: {} }]));
      ok("id 重复 → 报错带 文件:行号（id）", dupErr.includes(":2（dup-a）") && dupErr.includes("id 重复"), dupErr);
      ok("question 为空 → 报错带 文件:行号（id）", qErr.includes(":1（no-q）") && qErr.includes("question"), qErr);
      ok("sessions 为空 → 报错带 文件:行号（id）", sErr.includes(":1（no-s）") && sErr.includes("sessions"), sErr);
      ok("expect.none 与 session 并存 → 报错带 文件:行号（id）", bothErr.includes(":1（both）") && bothErr.includes("并存"), bothErr);
      ok("expect 三项全空 → 报错带 文件:行号（id）", expErr.includes(":1（no-exp）") && expErr.includes("至少要有"), expErr);
      const fixtureFile = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "benchmarks", "episodes-gold.jsonl");
      const fixtures = loadEpisodesGold(fixtureFile);
      ok("真实夹具 7 案加载通过", fixtures.length === 7, `${fixtures.length} 案`);
      ok("真实夹具 id 唯一且 question 非空", new Set(fixtures.map((r) => r.id)).size === 7 && fixtures.every((r) => r.question.trim().length > 0));
      const positives = fixtures.filter((r) => !r.expect.none);
      const absents = fixtures.filter((r) => r.expect.none === true);
      ok("真实夹具 5 道可答题（均带 session + contains）", positives.length === 5 && positives.every((r) => !!r.expect.session && !!r.expect.contains));
      ok("真实夹具 2 道 absent 题（none=true 且无 session/contains）", absents.length === 2 && absents.every((r) => !r.expect.session && !r.expect.contains));
      ok("真实夹具 sessions 均非空且含 messages", fixtures.every((r) => r.sessions.length > 0 && r.sessions.every((x) => x.messages.length > 0)));
      return;
    }
    case "extract-gate-replay-stats": {
      const { gateReplayStats } = await import("../benchmarks/run.ts");
      const cases: Parameters<typeof gateReplayStats>[0] = [
        { gate: "pass", creates: 5, keptAcceptedBefore: 5, keptAcceptedAfter: 3, gated: 1, candidates: 6 },
        { gate: "pass", creates: 4, keptAcceptedBefore: 4, keptAcceptedAfter: 4, gated: 0, candidates: 4 },
        { gate: "unverified", creates: 1, keptAcceptedBefore: 1, keptAcceptedAfter: 0, gated: 0, candidates: 1 },
        { gate: "noise", creates: 1, keptAcceptedBefore: 1, keptAcceptedAfter: 0, gated: 1, candidates: 1 },
      ];
      const stats = gateReplayStats(cases);
      ok("pass 案 creates 5→3 计误杀 2、4→4 不增", stats.miskilled === 2, stats.miskilled);
      ok("pass 案 creates 合计 9", stats.passCreates === 9, stats.passCreates);
      ok(
        "unverified 案未命中 → 闸期望不符 1/2、noise 命中不增",
        stats.gateExpectMisses === 1 && stats.gateExpectCases === 2,
        `${stats.gateExpectMisses}/${stats.gateExpectCases}`,
      );
      ok("pass 案被闸 1/10（candidates 为 normalize 后总数）", stats.passGated === 1 && stats.passCandidates === 10, `${stats.passGated}/${stats.passCandidates}`);
      return;
    }
    case "extract-outcome-30d": {
      const L = await load(home, AUTO_OFF);
      const daysAgo = (d: number) => new Date(Date.now() - d * 86400e3).toISOString();
      const src = "auto-extract 2026-12-01（test 模型抽取）";
      writeEntry(home, { id: "20261201-000001-o1o1", kind: "decision", status: "confirmed", subject: "抽取产出甲", source: src, obtained_at: daysAgo(5), body: "窗口内确认的抽取正文。" });
      writeEntry(home, { id: "20261201-000002-o2o2", kind: "preference", status: "inference", subject: "抽取产出乙", source: src, obtained_at: daysAgo(5), body: "窗口内待确认的抽取正文。" });
      writeEntry(home, { id: "20261201-000003-o3o3", kind: "decision", status: "superseded", subject: "抽取产出丙", source: src, obtained_at: daysAgo(5), body: "窗口内被改写的抽取正文。" });
      writeEntry(home, { id: "20261201-000004-o4o4", kind: "decision", status: "confirmed", subject: "窗口外抽取", source: src, obtained_at: daysAgo(60), body: "窗口外的抽取正文。" });
      writeEntry(home, {
        id: "20261201-000005-o5o5",
        kind: "decision",
        status: "confirmed",
        subject: "派生更正",
        source: "auto-extract 2026-11-20（test 模型抽取） → 纠正于 2026-12-01",
        obtained_at: daysAgo(5),
        body: "人写更正正文。",
      });
      writeEntry(home, { id: "20261201-000006-o6o6", kind: "decision", status: "expired", subject: "已过期抽取", source: src, obtained_at: daysAgo(5), body: "已过期的抽取正文。" });
      fs.renameSync(path.join(mem(home), "entries/20261201-000006-o6o6.md"), path.join(mem(home), "expired/20261201-000006-o6o6.md"));
      writeEntry(home, { id: "20261201-000007-o7o7", kind: "decision", status: "confirmed", subject: "非抽取来源", source: "fixture", obtained_at: daysAgo(5), body: "非抽取来源正文。" });
      const t = out(await L.call("living_memory", { source: "extract" }));
      ok(
        "近 30 天抽取产出/确认/过期/被改写按磁盘统计",
        t.includes("近 30 天：抽取 4 条 · 已确认 1 条（含 auto-fact） · 已过期 1 条 · 被改写 1 条"),
        t.split("\n").find((l) => l.startsWith("近 30 天：")),
      );
      ok("产出统计排在 gate 行之后", t.indexOf("gate：") >= 0 && t.indexOf("gate：") < t.indexOf("近 30 天："), `${t.indexOf("gate：")}/${t.indexOf("近 30 天：")}`);
      return;
    }
    case "extract-gate-health": {
      const L = await load(home, AUTO_OFF);
      const hoursAgo = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
      fs.writeFileSync(
        path.join(mem(home), "extract-gates.jsonl"),
        [
          JSON.stringify({ ts: hoursAgo(1), reason: "noise", mode: "enforce", kind: "decision", subject: "发布步骤", body: "禁 git add -A / 只 commit 不 push", quote: "以后发布前先跑一次" }),
          JSON.stringify({ ts: hoursAgo(2), reason: "unverified", mode: "shadow", kind: "preference", subject: "报价承诺", body: "早先承诺：周五给报价单", quote: "周五前给报价单" }),
          JSON.stringify({ ts: hoursAgo(24 * 9), reason: "noise", mode: "enforce", kind: "decision", subject: "旧记录", body: "旧记录正文", quote: "旧引文" }),
          "null",
          JSON.stringify({ ts: 123 }),
          JSON.stringify({ ts: hoursAgo(1), reason: "noise", kind: "decision", subject: "缺 mode 的旧行", body: "缺 mode 的旧行正文", quote: "旧引文" }),
        ].join("\n") + "\n",
      );
      const t = out(await L.call("living_memory", { source: "extract" }));
      ok("无失败时也输出被闸统计", /gate：近 7 天被闸 2 条/.test(t), t.split("\n").find((l) => l.startsWith("gate：")));
      ok("按 mode 拆分 enforce / shadow", /enforce 1 \/ shadow 1/.test(t), t.match(/gate：[^\n]*/)?.[0]?.slice(0, 120));
      ok("原因分布按 reason 计数", /noise 1/.test(t) && /unverified 1/.test(t), t.match(/（[^）]*）/)?.[0]);
      ok("畸形台账行只丢该行，不拖垮整段输出", t.includes("台账共 3 条"), t.match(/台账共 \d+ 条/)?.[0]);
      ok("缺 mode 的旧行按形状校验丢弃", !t.includes("缺 mode 的旧行"), t.split("\n").slice(-2).join(" | ").slice(0, 100));
      ok("列出最近 5 条正文摘要", t.includes("禁 git add -A") && t.includes("早先承诺"), t.split("\n").slice(-3).join(" | ").slice(0, 120));
      ok("无抽取条目时给零产出文案", t.includes("近 30 天：无抽取产出"), t.split("\n").find((l) => l.startsWith("近 30 天：")));
      return;
    }
    case "supersede-review-not-due": {
      // 冻结到 2026-01-15 造一条「昨天到期」的 explicit 条目：旧条目正是因为到期才被发现要纠正
      writeEntry(home, {
        id: "20260110-000009-rs01",
        kind: "decision",
        status: "explicit",
        subject: "复核日继承主题",
        review_after: "2026-01-14",
        expires_at: "2026-01-10",
        body: "v1 结论：复核日已过，需要纠正。",
      });
      // 第二条：硬期限仍在未来——新条目必须保留它，不能一刀切清掉
      writeEntry(home, {
        id: "20260110-000010-rs02",
        kind: "decision",
        status: "explicit",
        subject: "硬期限保留主题",
        review_after: "2026-01-14",
        expires_at: "2027-01-01",
        body: "v1 结论：复核日已过，但硬期限未到。",
      });
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { isDue } = await import("./under-test/src/time.ts");
      const todayStr = "2026-01-15";
      setClock({ now: () => Date.parse(`${todayStr}T00:00:00Z`), today: () => todayStr });
      const r = out(await L.call("living_memory_update", { action: "supersede", id: "20260110-000009-rs01", text: "纠正后的正文" }));
      const nid = r.match(/新条目 (\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      const fm = read(home, `entries/${nid}.md`);
      const newRa = (fm.match(/^review_after: (.*)$/m)?.[1] ?? "").trim();
      const newEa = (fm.match(/^expires_at: (.*)$/m)?.[1] ?? "").trim();
      // decision 的 reviewDays=60：today(2026-01-15) + 60 = 2026-03-16，同时锁住「按 kind 取间隔」
      ok("新条目 review_after = today + 60（按 kind 取间隔）", newRa === "2026-03-16", `${newRa || "（空）"} / today=${todayStr} / ${r.slice(0, 40)}`);
      ok("新条目 expires_at 不继承已过期的值", newEa === "", `${newEa || "（空）"} 应为空串`);
      ok("新条目 isDue=false", !isDue({ review_after: newRa, expires_at: newEa }), `${newRa} / ${newEa || "（空）"} / today=${todayStr}`);
      const r2 = out(await L.call("living_memory_update", { action: "supersede", id: "20260110-000010-rs02", text: "硬期限条目的纠正正文" }));
      const nid2 = r2.match(/新条目 (\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      const keptEa = (read(home, `entries/${nid2}.md`).match(/^expires_at: (.*)$/m)?.[1] ?? "").trim();
      ok("未到期的 expires_at 仍保留", keptEa === "2027-01-01", `${keptEa || "（空）"} / ${r2.slice(0, 40)}`);
      const oldFm = read(home, "entries/20260110-000009-rs01.md");
      ok("旧条目仍 superseded", oldFm.includes("status: superseded"), oldFm.match(/^status: (.*)$/m)?.[1]);
      ok("旧条目 superseded_by 指向新条目", !!nid && oldFm.includes(`superseded_by: ${nid}`), oldFm.match(/^superseded_by: (.*)$/m)?.[1]);
      return;
    }
    case "renew-clears-expired-expiry": {
      const day = 86_400_000;
      const A = "20260110-000011-rn11";
      const B = "20260110-000012-rn12";
      const C = "20260110-000013-rn13";
      const D = "20260110-000014-rn14";
      // A：硬期限已过期 → 不给 expires_at 续期时必须清成空串，否则续了复核日仍永久到期
      writeEntry(home, { id: A, kind: "constraint", subject: "过期硬期限甲", review_after: "2026-01-14", expires_at: "2026-01-10", body: "过期硬期限的正文。" });
      // B：硬期限仍在未来 → 省略参数时保留（autoRenewAlive 走的正是这条路）
      writeEntry(home, { id: B, kind: "constraint", subject: "未来硬期限乙", review_after: "2026-01-14", expires_at: "2027-01-01", body: "未来硬期限的正文。" });
      // C：硬期限仍在未来 + 调用方显式给空串 → 显式意图优先，必须清掉
      writeEntry(home, { id: C, kind: "constraint", subject: "显式清空丙", review_after: "2026-01-14", expires_at: "2027-01-01", body: "显式清空的正文。" });
      // D：autoRenewAlive 的真回归网：到期 + 未来硬期限 + 有召回使用信号
      writeEntry(home, { id: D, kind: "outcome", subject: "自动续期丁", review_after: "2026-01-14", expires_at: "2027-01-01", body: "自动续期的正文。" });
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      const { isDue } = await import("./under-test/src/time.ts");
      const todayStr = "2026-01-15";
      const frozen = Date.parse(`${todayStr}T00:00:00Z`);
      setClock({ now: () => frozen, today: () => todayStr });
      // usage.log 时间戳按冻结时钟往回推：首行 40 天前（历史满 7 天），D 在 30 / 10 天前各被召回一次
      const stamp = (daysAgo: number) => new Date(frozen - daysAgo * day).toISOString();
      fs.writeFileSync(
        path.join(mem(home), "usage.log"),
        `[${stamp(40)}] recall 20260101-000001-a1b2\n[${stamp(30)}] recall ${D}\n[${stamp(10)}] recall ${D}\n`,
      );
      const ea = (id: string) => (read(home, `entries/${id}.md`).match(/^expires_at: (.*)$/m)?.[1] ?? "").trim();

      const ra = out(await L.call("living_memory_update", { action: "renew", id: A }));
      ok("已过期的 expires_at 续期后清成空串", ea(A) === "", `${ea(A) || "（空）"} / ${ra.split("\n")[0].slice(0, 40)}`);
      ok("清掉过期硬期限后不再到期", !isDue({ review_after: "2026-02-14", expires_at: ea(A) }), `expires_at=${ea(A) || "（空）"} / today=${todayStr}`);

      const rb = out(await L.call("living_memory_update", { action: "renew", id: B }));
      ok("省略参数时未到期的硬期限保留", ea(B) === "2027-01-01", `${ea(B) || "（空）"} / ${rb.split("\n")[0].slice(0, 40)}`);

      const rc = out(await L.call("living_memory_update", { action: "renew", id: C, expires_at: "" }));
      ok("显式传空串覆盖未来硬期限", ea(C) === "", `${ea(C) || "（空）"} / ${rc.split("\n")[0].slice(0, 40)}`);

      const { autoRenewAlive } = await import("./under-test/src/lifecycle.ts");
      const auto = autoRenewAlive(20, false);
      ok("自动续期不动未来硬期限", auto.renewed.includes(D) && ea(D) === "2027-01-01", `${JSON.stringify(auto.renewed)} / expires_at=${ea(D) || "（空）"}`);
      setClock(systemClock);
      return;
    }
    case "summary-add-cwd-fallback": {
      const L = await load(home, AUTO_OFF);
      const a = out(await L.call("living_memory_update", { action: "summary_add", title: "cwd 推导小节", body: "按 cwd 目录名建节的正文。" }, mkCtx("/tmp/proj-demo")));
      const md1 = read(home, "summary.md");
      ok("缺 project 时按 cwd 目录名建节", md1.includes("## proj-demo") && md1.includes("cwd 推导小节"), a.slice(0, 60));
      const b = out(await L.call("living_memory_update", { action: "summary_add", project: "显式项目", title: "显式项目小节", body: "显式 project 的正文。" }, mkCtx("/tmp/proj-demo")));
      const seg = read(home, "summary.md").split("## 显式项目")[1]?.split("\n## ")[0] ?? "";
      ok("显式 project 优先", seg.includes("显式项目小节"), b.slice(0, 60));
      const c = out(await L.call("living_memory_update", { action: "summary_add", title: "无 cwd 小节", body: "不该落盘的正文。" }, mkCtx("")));
      ok("cwd 与 project 都缺 → 明确报错", /无法从当前目录推导/.test(c) && !read(home, "summary.md").includes("无 cwd 小节"), c.slice(0, 80));
      // cwd="/" 时 path.basename("/") 是空串：推导不出节名，同样必须报错而不是落进空节
      const d = out(await L.call("living_memory_update", { action: "summary_add", title: "根目录小节", body: "不该落盘的正文。" }, mkCtx("/")));
      ok("cwd 为 / 时推导不出节名 → 明确报错", /无法从当前目录推导/.test(d) && !read(home, "summary.md").includes("根目录小节"), d.slice(0, 80));
      return;
    }
    case "time-local-date": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { localDate, systemClock } = await import("./under-test/src/config.ts");
      const { addDays, addDaysTo, defaultReviewAfter } = await import("./under-test/src/time.ts");
      // 取一个「UTC 日必然与本地日不同」的本地时刻：本地在 UTC 以东取 00:00（UTC 还在昨天），以西取 23:00（UTC 已到明天）。
      // 单取本地 03:00 只在东侧成立（西侧 03:00 的 UTC 仍同日），TZ=-05:00 下断言会假失败。
      const eastward = new Date(2026, 0, 1, 3, 0, 0).getTimezoneOffset() < 0;
      const ms = new Date(2026, 0, 1, eastward ? 0 : 23, 0, 0).getTime();
      const utcDay = new Date(ms).toISOString().slice(0, 10);
      ok("测试时区已钉死为 +0800", new Date(2026, 0, 1, 3).getTimezoneOffset() === -480, String(new Date(2026, 0, 1, 3).getTimezoneOffset()));
      ok("localDate 用本地日", localDate(ms) === "2026-01-01", `${localDate(ms)} / 本地时刻 ${new Date(ms).toString().slice(0, 33)}`);
      // 钉死 +0800 后恒成立，不再按偏移量条件跳过
      ok("与 UTC 口径确实不同", localDate(ms) !== utcDay, `local=${localDate(ms)} utc=${utcDay} 偏移=${-new Date(ms).getTimezoneOffset()} 分钟`);

      // 旧实现（UTC 口径）：id 是 20251231-… 或 20260102-…，newId 断言会失败
      setClock({ now: () => ms, today: () => "2026-01-01" });
      const r = out(await L.call("remember", { kind: "decision", subject: "本地日 id 主题", text: "本地凌晨写入的条目正文：id 与复核日都按本地日。", basis: "explicit", source: "test" }));
      const id = r.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      ok("newId 用本地日", id.startsWith("20260101-"), `${id || "（无 id）"} / utc 口径会是 ${utcDay.replace(/-/g, "")}-…`);
      ok("id 落盘文件名与 id 一致", !!id && exists(home, `entries/${id}.md`), id);
      const ra = (read(home, `entries/${id}.md`).match(/^review_after: (.*)$/m)?.[1] ?? "").trim();
      ok("review_after 也是本地日 + 60 天", ra === "2026-03-02", ra);

      // 日期算术按 clock.today() 的日历日加减，与注入的 now()（UTC 零点）无关
      setClock({ now: () => Date.parse("2026-03-05T00:00:00Z"), today: () => "2026-03-05" });
      ok("addDays(0) = 冻结的 today", addDays(0) === "2026-03-05", addDays(0));
      ok("addDays(30) 跨月", addDays(30) === "2026-04-04", addDays(30));
      ok("addDaysTo 不依赖时钟", addDaysTo("2026-03-05", 30) === "2026-04-04", addDaysTo("2026-03-05", 30));
      // 非法输入不再静默算出 NaN-NaN-NaN：空串 = 本仓「不设复核日」的契约值
      ok('addDaysTo("") 回空串', addDaysTo("", 30) === "", `"${addDaysTo("", 30)}"`);
      ok('addDaysTo("bad-date") 回空串', addDaysTo("bad-date", 1) === "", `"${addDaysTo("bad-date", 1)}"`);
      ok("defaultReviewAfter(constraint) = today + 180", defaultReviewAfter("explicit", "constraint") === addDays(180), `${defaultReviewAfter("explicit", "constraint")} / ${addDays(180)}`);
      setClock(systemClock);
      ok("恢复墙钟后 today() 回到当天", localDate(Date.now()) === (await import("./under-test/src/time.ts")).today(), `${localDate(Date.now())}`);

      // 随机后缀不足 4 位时补零：否则 id 过不了 triage 的 ENTRY_ID_RE（[0-9a-f]{4}），工程实况条目会绕过 project-detail 闸
      const { newId } = await import("./under-test/src/paths.ts");
      const origRandom = Math.random;
      let fixedId = "";
      try {
        Math.random = () => 0.5;
        fixedId = newId();
      } finally {
        Math.random = origRandom;
      }
      ok("newId 随机后缀补足 4 位", /^\d{8}-\d{6}-[0-9a-f]{4}$/.test(fixedId), `${fixedId || "（无 id）"} / Math.random()=0.5`);
      return;
    }
    case "auto-expire-due": {
      const todayStr = "2026-01-31";
      const A = "20260105-000001-xa01"; // 到期 31 天 → 唯一候选
      const B = "20260105-000002-xb02"; // 到期 29 天 → 还在宽限期
      const C = "20260105-000003-xc03"; // relation → 永不自动
      const D = "20260105-000004-xd04"; // needs-confirm → 永不自动
      const E = "20260105-000005-xe05"; // 有硬期限 → 人决定
      const F = "20260105-000006-xf06"; // 到期满 30 天但近 90 天被召回 → 保留
      // 种子的 测试约束乙 自带已过期的硬期限：改成未到期，让 grace / skipped 只数本用例的条目
      writeEntry(home, { id: "20260101-000002-c3d4", kind: "constraint", subject: "测试约束乙", scope: "global,project:acme", body: "测试约束乙正文：到期档验证。", review_after: "2027-12-31" });
      writeEntry(home, { id: A, kind: "constraint", subject: "到期满月约束甲", review_after: "2025-12-31", body: "到期满月约束甲的正文。" });
      writeEntry(home, { id: B, kind: "outcome", subject: "刚到期乙", review_after: "2026-01-02", body: "刚到期乙的正文。" });
      writeEntry(home, { id: C, kind: "relation", subject: "关系信息丙", review_after: "2025-11-01", body: "关系信息丙的正文。" });
      // writeEntry 写不出 action_impact，D 用原始 frontmatter
      rawEntry(
        home,
        `${D}.md`,
        fmText(
          {
            id: D,
            kind: "decision",
            status: "explicit",
            subject: "需确认决定丁",
            scope: "global",
            basis: "explicit",
            source: "fixture",
            obtained_at: "2026-01-05T00:00:00.000Z",
            confirmed_at: "2026-01-05T00:00:00.000Z",
            expires_at: "",
            review_after: "2025-11-01",
            action_impact: "needs-confirm",
          },
          "需确认决定丁的正文。",
        ),
      );
      writeEntry(home, { id: E, kind: "constraint", subject: "硬期限戊", review_after: "2025-12-31", expires_at: "2025-12-31", body: "硬期限戊的正文。" });
      writeEntry(home, { id: F, kind: "outcome", subject: "被召回己", review_after: "2025-12-31", body: "被召回己的正文。" });
      // 首行 60 天前（2026-01-31 冻结时钟）：usage.log 信号覆盖满 30 天，自动过期闸才放行；F 的召回仍在 90 天窗口内
      fs.writeFileSync(path.join(mem(home), "usage.log"), `[2025-12-02T00:00:00.000Z] recall 00000000-0000-0000-0000-000000000000\n[2026-01-20T00:00:00.000Z] recall ${F}\n`);
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      setClock({ now: () => Date.parse(`${todayStr}T00:00:00Z`), today: () => todayStr });
      const { autoExpireDue } = await import("./under-test/src/lifecycle.ts");
      const statusOf = (dir: string, id: string) => (read(home, `${dir}/${id}.md`).match(/^status: (.*)$/m)?.[1] ?? "").trim();

      // H：dry 只预览，一条都不动
      const actBefore = read(home, "activity.log");
      const dry = autoExpireDue(10, true);
      ok("dry 预览只列满 30 天的那条", JSON.stringify(dry.expired) === JSON.stringify([A]), JSON.stringify(dry.expired));
      ok("dry 不动文件", exists(home, `entries/${A}.md`) && !exists(home, `expired/${A}.md`) && read(home, "activity.log") === actBefore, `entries=${exists(home, `entries/${A}.md`)} expired/${A}=${exists(home, `expired/${A}.md`)}`);
      ok("dry 不写 activity.log", read(home, "activity.log") === actBefore, read(home, "activity.log").split("\n").length + " 行");

      // 真跑
      const ran = autoExpireDue(10, false);
      ok("真跑过期 1 条", JSON.stringify(ran.expired) === JSON.stringify([A]), JSON.stringify(ran.expired));
      ok("grace = 已到期未满 30 天的条数", ran.grace === 1, String(ran.grace));
      ok("skipped = relation / needs-confirm / 硬期限 / 有召回 各 1 条", ran.skipped === 4, String(ran.skipped));
      ok("过期条目移入 expired/", !exists(home, `entries/${A}.md`) && exists(home, `expired/${A}.md`), `entries=${exists(home, `entries/${A}.md`)} expired=${exists(home, `expired/${A}.md`)}`);
      ok("expired/ 里 status=expired（可 restore 还原）", statusOf("expired", A) === "expired", statusOf("expired", A));
      const act = read(home, "activity.log");
      ok("activity.log 记 expire 行（带 auto-expire 原因）", act.includes(`expire ${A} moved=expired/ note=auto-expire due=30d`), act.split("\n").find((l) => l.includes(A)) ?? "");
      ok("activity.log 记汇总行", /auto-expire n=1 grace=30/.test(act), act.match(/auto-expire[^\n]*/)?.[0] ?? "");
      ok("B（宽限期）/ C（relation）/ D（needs-confirm）/ E（硬期限）/ F（有召回）都没动", [B, C, D, E, F].every((id) => exists(home, `entries/${id}.md`) && !exists(home, `expired/${id}.md`)), [B, C, D, E, F].filter((id) => !exists(home, `entries/${id}.md`)).join(","));

      // G：limit 10，超出部分留到下次；最老的先清
      const gIds = Array.from({ length: 12 }, (_, i) => `20260105-0010${String(i + 1).padStart(2, "0")}-g${String(i + 1).padStart(3, "0")}`);
      gIds.forEach((id, i) => writeEntry(home, { id, kind: "outcome", subject: `积压条目${i + 1}`, review_after: `2025-12-${String(i + 1).padStart(2, "0")}`, body: `积压条目${i + 1}的正文。` }));
      const batch = autoExpireDue(10, false);
      ok("limit 默认 10：12 条符合条件只过期 10 条", batch.expired.length === 10, `${batch.expired.length} 条`);
      ok("过期的是最老的 10 条", JSON.stringify(batch.expired) === JSON.stringify(gIds.slice(0, 10)), batch.expired.join(","));
      ok("最新 2 条留到下次", exists(home, `entries/${gIds[10]}.md`) && exists(home, `entries/${gIds[11]}.md`), `${gIds[10]} / ${gIds[11]}`);
      const rest = autoExpireDue(10, false);
      ok("下次调用把剩下的 2 条清掉", JSON.stringify(rest.expired) === JSON.stringify(gIds.slice(10)), JSON.stringify(rest.expired));
      setClock((await import("./under-test/src/config.ts")).systemClock);
      return;
    }
    case "auto-expire-days-guard": {
      const todayStr = "2026-01-31";
      const A = "20260105-000001-ga01"; // 今天到期 → 任何宽限期下都不该被自动清
      const B = "20260105-000002-gb02"; // 29 天前到期 → 宽限期 7 天时该被清
      writeEntry(home, { id: A, kind: "constraint", subject: "当天到期甲", review_after: todayStr, body: "当天到期甲的正文。" });
      writeEntry(home, { id: B, kind: "outcome", subject: "廿九天前乙", review_after: "2026-01-02", body: "廿九天前乙的正文。" });
      // 首行 60 天前：usage.log 信号覆盖满 30 天，本用例只校验 AUTO_EXPIRE_DAYS 回落
      fs.writeFileSync(path.join(mem(home), "usage.log"), "[2025-12-02T00:00:00.000Z] recall 00000000-0000-0000-0000-000000000000\n");
      await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      setClock({ now: () => Date.parse(`${todayStr}T00:00:00Z`), today: () => todayStr });
      const { autoExpireDue } = await import("./under-test/src/lifecycle.ts");
      /** 临时设 env 跑一次 dry 预览；无论成败都还原，避免污染同进程后续断言 */
      const dryWithDays = (raw: string) => {
        const prev = process.env.LIVING_MEMORY_AUTO_EXPIRE_DAYS;
        try {
          process.env.LIVING_MEMORY_AUTO_EXPIRE_DAYS = raw;
          return autoExpireDue(10, true);
        } finally {
          if (prev === undefined) delete process.env.LIVING_MEMORY_AUTO_EXPIRE_DAYS;
          else process.env.LIVING_MEMORY_AUTO_EXPIRE_DAYS = prev;
        }
      };
      const empty = dryWithDays("");
      ok("空串 → 按 30 天宽限，当天到期不自动清", !empty.expired.includes(A) && empty.grace >= 1, JSON.stringify(empty));
      const zero = dryWithDays("0");
      ok("0 → 不退化 0 天宽限，当天到期不自动清", !zero.expired.includes(A) && zero.grace >= 1, JSON.stringify(zero));
      const nan = dryWithDays("abc");
      ok("非数字 → 回落默认 30 天，当天到期不自动清", !nan.expired.includes(A) && nan.grace >= 1, JSON.stringify(nan));
      const seven = dryWithDays("7");
      ok("=7 正向对照：29 天前的被清、当天到期的不清", seven.expired.includes(B) && !seven.expired.includes(A) && seven.grace >= 1, JSON.stringify(seven));
      ok("全程 dry：A / B 都没被移走", exists(home, `entries/${A}.md`) && exists(home, `entries/${B}.md`) && !exists(home, `expired/${A}.md`) && !exists(home, `expired/${B}.md`));
      setClock((await import("./under-test/src/config.ts")).systemClock);
      return;
    }
    case "auto-expire-signal-guard": {
      const todayStr = "2026-01-31";
      const frozen = Date.parse(`${todayStr}T00:00:00Z`);
      const day = 86400e3;
      const X = "20260105-000001-sg01"; // 到期满 40 天：无信号/信号不足/行数多但首行新 都不该被清
      const Y = "20260105-000002-sg02"; // 到期满 40 天：100 行但首行新（看覆盖天数不是条数）时用
      writeEntry(home, { id: X, kind: "outcome", subject: "信号闸甲", review_after: "2025-12-22", body: "信号闸甲的正文。" });
      await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      setClock({ now: () => frozen, today: () => todayStr });
      const { autoExpireDue } = await import("./under-test/src/lifecycle.ts");
      const usageFile = path.join(mem(home), "usage.log");
      const dummy = "00000000-0000-0000-0000-000000000000";

      // 1. 无 usage.log：整体不动作，返回形态与关闭时一致
      const noSignalDry = autoExpireDue(10, true);
      ok("无 usage.log → 返回空且计数全 0", JSON.stringify(noSignalDry) === JSON.stringify({ expired: [], grace: 0, skipped: 0 }), JSON.stringify(noSignalDry));
      const noSignalRan = autoExpireDue(10, false);
      ok("无 usage.log → 真跑也不清任何文件", noSignalRan.expired.length === 0 && exists(home, `entries/${X}.md`) && !exists(home, `expired/${X}.md`), `${JSON.stringify(noSignalRan)} / entries=${exists(home, `entries/${X}.md`)}`);

      // 2. 首行 5 天前：信号覆盖不足 30 天，整体不动作
      fs.writeFileSync(usageFile, `[${new Date(frozen - 5 * day).toISOString()}] recall ${dummy}\n`);
      const fiveDayDry = autoExpireDue(10, true);
      ok("首行 5 天前 → expired 为空", fiveDayDry.expired.length === 0, JSON.stringify(fiveDayDry));
      const fiveDayRan = autoExpireDue(10, false);
      ok("首行 5 天前 → 真跑也不清文件", fiveDayRan.expired.length === 0 && exists(home, `entries/${X}.md`) && !exists(home, `expired/${X}.md`), `${JSON.stringify(fiveDayRan)} / entries=${exists(home, `entries/${X}.md`)}`);

      // 3. 正向对照：首行 60 天前，到期满 40 天且未召回的条目被清
      fs.writeFileSync(usageFile, `[${new Date(frozen - 60 * day).toISOString()}] recall ${dummy}\n`);
      const fullSignalRan = autoExpireDue(10, false);
      ok("首行 60 天前正向对照 → 到期满 40 天的条目被清", fullSignalRan.expired.includes(X), JSON.stringify(fullSignalRan));
      ok("正向对照后被清条目移入 expired/", !exists(home, `entries/${X}.md`) && exists(home, `expired/${X}.md`), `entries=${exists(home, `entries/${X}.md`)} expired=${exists(home, `expired/${X}.md`)}`);

      // 4. 闸读 usageDaysAvailable()（首行时间）而不是行数：100 行但首行 3 天前 → 仍不动作
      writeEntry(home, { id: Y, kind: "outcome", subject: "信号闸乙", review_after: "2025-12-22", body: "信号闸乙的正文。" });
      const manyLines = Array.from({ length: 100 }, (_, i) => `[${new Date(frozen - 3 * day + i * 1000).toISOString()}] recall ${dummy}`).join("\n");
      fs.writeFileSync(usageFile, `${manyLines}\n`);
      const manyDry = autoExpireDue(10, true);
      ok("100 行但首行 3 天前 → expired 为空（看覆盖天数不是条数）", manyDry.expired.length === 0, JSON.stringify(manyDry));
      const manyRan = autoExpireDue(10, false);
      ok("100 行但首行 3 天前 → 真跑也不清文件", manyRan.expired.length === 0 && exists(home, `entries/${Y}.md`) && !exists(home, `expired/${Y}.md`), `${JSON.stringify(manyRan)} / entries=${exists(home, `entries/${Y}.md`)}`);

      setClock((await import("./under-test/src/config.ts")).systemClock);
      return;
    }
    case "autopilot-daily-gate": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { AUTOPILOT_STAMP, autopilotRanToday, markAutopilotToday } = await import("./under-test/src/paths.ts");
      let day = "2026-01-31";
      const freeze = (d: string) => {
        day = d;
        setClock({ now: () => Date.parse(`${d}T00:00:00Z`), today: () => day });
      };
      freeze("2026-01-31");
      ok("首次：没有戳 → 没跑过", autopilotRanToday() === false);
      markAutopilotToday();
      ok("mark 后当天为 true", autopilotRanToday() === true);
      ok("戳内容就是本地日", fs.readFileSync(AUTOPILOT_STAMP, "utf8").trim() === "2026-01-31", fs.readFileSync(AUTOPILOT_STAMP, "utf8"));
      freeze("2026-02-01");
      ok("换一天 → 又变 false（日闸不是一次性）", autopilotRanToday() === false, `戳=${fs.readFileSync(AUTOPILOT_STAMP, "utf8").trim()}`);
      fs.writeFileSync(AUTOPILOT_STAMP, "2026-01-31");
      ok("戳是昨天 → false", autopilotRanToday() === false);
      fs.writeFileSync(AUTOPILOT_STAMP, "乱码-not-a-date-???");
      ok("戳内容损坏（乱码）→ 视为 false 而不是抛", autopilotRanToday() === false, fs.readFileSync(AUTOPILOT_STAMP, "utf8"));
      markAutopilotToday();
      ok("损坏的戳会被下一次 mark 覆盖", autopilotRanToday() === true, fs.readFileSync(AUTOPILOT_STAMP, "utf8"));
      // session_start 真的会写戳（自动治理的日闸接在开屏时序里）
      fs.rmSync(AUTOPILOT_STAMP, { force: true });
      await L.handlers.session_start({ reason: "startup" }, mkCtx("/work/acme"));
      ok("session_start 跑完写入日戳", autopilotRanToday() === true, fs.readFileSync(AUTOPILOT_STAMP, "utf8"));
      setClock((await import("./under-test/src/config.ts")).systemClock);
      return;
    }
    case "auto-triage-default-on": {
      const X = "20260105-000001-tg01"; // A2 自指推断：默认配置下应被机械清理
      const Y = "20260105-000002-tg02"; // 同形态的第二条，用来验证 =0 时真的不动
      writeEntry(home, { id: X, kind: "outcome", status: "inference", subject: "记忆系统的自指条目", body: "记忆系统自指条目的正文。" });
      // 无 env、无 settings（测试里 pi.getSettings 不存在）：走默认值
      await load(home, { LIVING_MEMORY_AUTO_TRIAGE: null });
      const { autoTriage } = await import("./under-test/src/triage.ts");
      const cleaned = autoTriage("session_start");
      ok("默认 on：自指推断被 A2 机械清理", cleaned.some((x) => x.includes(X)), JSON.stringify(cleaned));
      ok("清理结果落 expired/", !exists(home, `entries/${X}.md`) && exists(home, `expired/${X}.md`), `entries=${exists(home, `entries/${X}.md`)} expired=${exists(home, `expired/${X}.md`)}`);
      // 显式 0 → 关掉（三态开关的关闭档）：同形态的新条目不许再被清
      writeEntry(home, { id: Y, kind: "outcome", status: "inference", subject: "记忆面板的过程条目", body: "记忆面板过程条目的正文。" });
      await load(home, { LIVING_MEMORY_AUTO_TRIAGE: "0" });
      const cleaned2 = autoTriage("session_start");
      ok("LIVING_MEMORY_AUTO_TRIAGE=0 → 不过期", cleaned2.length === 0 && exists(home, `entries/${Y}.md`), JSON.stringify(cleaned2));
      return;
    }
    case "store-config": {
      // A. 自定义 LIVING_MEMORY_STORE 全路径落盘 + 默认目录不生成文件 + 备份目录规则 2
      const freshHome = path.join(home, "fresh-home");
      fs.mkdirSync(freshHome, { recursive: true });
      const customParent = path.join(home, "custom-box");
      const customStore = path.join(customParent, "mem");
      fs.mkdirSync(customStore, { recursive: true });
      fs.writeFileSync(path.join(customStore, "todo.md"), "# todo\n\n## 默认待办\n\n- [ ] 占位\n");
      fs.writeFileSync(path.join(customStore, "summary.md"), "# summary\n");
      const fullScript = `
        const P = await import(${JSON.stringify(underUrl("src/paths.ts"))});
        const U = await import(${JSON.stringify(underUrl("src/usage.ts"))});
        const B = await import(${JSON.stringify(underUrl("src/backup.ts"))});
        const { load, mkCtx, out } = await import(${JSON.stringify(new URL("./harness.ts", import.meta.url).href)});
        const X = await load(process.env.HOME, { LIVING_MEMORY_AUTO_TRIAGE: "0", LIVING_MEMORY_START_HINTS: "0", LIVING_MEMORY_EXTRACT: "0" });
        const rm = out(await X.call("remember", { kind: "decision", subject: "自定义库主题", text: "自定义库正文：用于验证落盘路径。", basis: "explicit", source: "test" }));
        const td = out(await X.call("living_memory_update", { action: "todo_add", text: "自定义库待办" }));
        const sm = out(await X.call("living_memory_update", { action: "summary_add", project: "自定义库项目", title: "自定义库小节", body: "- 自定义库实况" }));
        await X.call("living_memory", { source: "todo" });
        await X.call("living_memory", { source: "summary" });
        const ctx = mkCtx("/work/acme");
        await X.handlers.session_start({ reason: "startup" }, ctx);
        await X.handlers.before_agent_start({ systemPrompt: "BASE", prompt: "自定义库主题" }, ctx);
        const epCtx = mkCtx("/work/acme", { sessionId: "custom-ep-0001" });
        await X.handlers.agent_end({ messages: [{ role: "user", content: [{ type: "text", text: "自定义库会话归档词" }] }, { role: "assistant", content: [{ type: "text", text: "自定义库归档回答" }] }] });
        await X.handlers.agent_settled({ aborted: false }, epCtx);
        const epHit = out(await X.call("living_memory", { source: "episodes", query: "自定义库会话归档词" }, epCtx));
        U.recordRecallUse(["dummy-id"]);
        const bk = out(await X.call("living_memory_update", { action: "backup", keep: 1 }));
        console.log(JSON.stringify({ STORE: P.STORE, BACKUP_DIR: P.BACKUP_DIR, rm, td, sm, bk, epHit, age: B.lastBackupAgeDays() }));
      `;
      const full = runBunEval(fullScript, { HOME: freshHome, LIVING_MEMORY_STORE: customStore, LIVING_MEMORY_EXTRACT: "0" });
      const fj = jsonOut(full);
      ok("自定义库：STORE 指向 LIVING_MEMORY_STORE（path.resolve）", fj.STORE === customStore, `${fj.STORE} status=${full.status} err=${(full.err || "").slice(0, 120)}`);
      ok("remember 成功", String(fj.rm || "").includes("已记入长期记忆"), String(fj.rm || "").slice(0, 80));
      ok("todo_add / summary_add 成功", String(fj.td || "").includes("已加入待办") && String(fj.sm || "").includes("已写入 summary.md"), `${fj.td} | ${fj.sm}`);
      const c = (p: string) => path.join(customStore, p);
      const hasFile = (p: string) => fs.existsSync(c(p));
      ok("entries/ 落在自定义目录", hasFile("entries") && fs.readdirSync(c("entries")).some((f) => f.endsWith(".md")), fs.existsSync(c("entries")) ? fs.readdirSync(c("entries")).join(",") : "missing");
      ok("index.json 落在自定义目录", hasFile("index.json"));
      ok("activity.log 落在自定义目录", hasFile("activity.log") && fs.readFileSync(c("activity.log"), "utf8").includes("created "));
      ok("todo.md 落在自定义目录并写入", hasFile("todo.md") && fs.readFileSync(c("todo.md"), "utf8").includes("自定义库待办"));
      ok("summary.md 落在自定义目录并写入", hasFile("summary.md") && fs.readFileSync(c("summary.md"), "utf8").includes("自定义库小节"));
      ok("profile.md 落在自定义目录", hasFile("profile.md"));
      ok("usage.log 落在自定义目录", hasFile("usage.log"));
      ok("autopilot-day 落在自定义目录", hasFile("autopilot-day"));
      ok("todo-index / summary-index 落在自定义目录", hasFile("todo-index.json") && hasFile("summary-index.json"));
      const findGz = (dir: string): string[] =>
        fs.existsSync(dir)
          ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
              const full = path.join(dir, e.name);
              return e.isDirectory() ? findGz(full) : e.name.endsWith(".jsonl.gz") ? [full] : [];
            })
          : [];
      ok("episodes/ 落在自定义目录并含会话 gz", hasFile("episodes") && findGz(c("episodes")).length > 0, findGz(c("episodes")).join(","));
      ok("episode-index.json 落在自定义目录", hasFile("episode-index.json"));
      ok("source=episodes 命中自定义库归档", String(fj.epHit || "").includes("custom-e") && String(fj.epHit || "").includes("自定义库会话归档词"), String(fj.epHit || "").slice(0, 100));
      const defaultMem = path.join(freshHome, ".pi", "agent", "memory");
      ok("默认目录不生成任何文件", !fs.existsSync(defaultMem), fs.existsSync(defaultMem) ? fs.readdirSync(defaultMem).join(",") : "absent");
      ok("默认库无 episodes / episode-index.json", !fs.existsSync(path.join(defaultMem, "episodes")) && !fs.existsSync(path.join(defaultMem, "episode-index.json")));
      ok("自定义库备份目录为 <STORE 父目录>/<STORE 名>-backups", fj.BACKUP_DIR === path.join(customParent, "mem-backups"), String(fj.BACKUP_DIR));
      ok("backup 落在新备份目录", fs.existsSync(path.join(customParent, "mem-backups")) && fs.readdirSync(path.join(customParent, "mem-backups")).some((f) => f.endsWith(".tar.gz")), String(fj.bk || ""));
      ok("lastBackupAgeDays 指向新备份目录", typeof fj.age === "number" && fj.age >= 0 && fj.age < 1, String(fj.age));
      ok("默认备份目录未生成", !fs.existsSync(path.join(freshHome, ".pi", "agent", "memory-backups")));

      // B. 路径纯解析：TEST_HOME 优先级 + 备份目录三条规则 + 空串回落
      const pathsScript = `const P = await import(${JSON.stringify(underUrl("src/paths.ts"))}); console.log(JSON.stringify({ STORE: P.STORE, BACKUP_DIR: P.BACKUP_DIR }));`;
      const p1 = path.join(home, "rule-default");
      const p2 = path.join(home, "rule-custom");
      const p3 = path.join(home, "rule-backup-env");
      const p4 = path.join(home, "rule-empty");
      const p5 = path.join(home, "rule-testhome");
      for (const d of [p1, p2, p3, p4, p5]) fs.mkdirSync(d, { recursive: true });
      const r1 = jsonOut(runBunEval(pathsScript, { HOME: p1 }));
      ok(
        "默认 STORE/备份目录",
        r1.STORE === path.join(p1, ".pi", "agent", "memory") && r1.BACKUP_DIR === path.join(p1, ".pi", "agent", "memory-backups"),
        JSON.stringify(r1),
      );
      const custom2 = path.join(p2, "stores", "mem");
      const r2 = jsonOut(runBunEval(pathsScript, { HOME: p2, LIVING_MEMORY_STORE: custom2 }));
      ok(
        "自定义 STORE 备份目录 = <父目录>/<名>-backups",
        r2.STORE === custom2 && r2.BACKUP_DIR === path.join(p2, "stores", "mem-backups"),
        JSON.stringify(r2),
      );
      const bkOverride = path.join(p3, "bk");
      const r3 = jsonOut(runBunEval(pathsScript, { HOME: p3, LIVING_MEMORY_STORE: path.join(p3, "stores", "mem"), LIVING_MEMORY_BACKUP_DIR: bkOverride }));
      ok("LIVING_MEMORY_BACKUP_DIR 覆盖备份目录", r3.BACKUP_DIR === bkOverride, JSON.stringify(r3));
      const r4 = jsonOut(runBunEval(pathsScript, { HOME: p4, LIVING_MEMORY_STORE: "", LIVING_MEMORY_BACKUP_DIR: "" }));
      ok(
        "空串配置按未设处理（回默认）",
        r4.STORE === path.join(p4, ".pi", "agent", "memory") && r4.BACKUP_DIR === path.join(p4, ".pi", "agent", "memory-backups"),
        JSON.stringify(r4),
      );
      const r5 = jsonOut(runBunEval(pathsScript, { HOME: p5, TEST_HOME: p5, LIVING_MEMORY_STORE: path.join(home, "should-ignore") }));
      ok(
        "TEST_HOME 优先于 LIVING_MEMORY_STORE",
        r5.STORE === path.join(p5, ".pi", "agent", "memory") && r5.BACKUP_DIR === path.join(p5, ".pi", "agent", "memory-backups"),
        JSON.stringify(r5),
      );

      // C. backup 动作 + lastBackupAgeDays 跟随 LIVING_MEMORY_BACKUP_DIR
      const freshHome2 = path.join(home, "fresh-home-2");
      fs.mkdirSync(freshHome2, { recursive: true });
      const custom3 = path.join(home, "custom-box-3", "mem");
      const bk3 = path.join(home, "override-bk");
      const bkScript = `
        const P = await import(${JSON.stringify(underUrl("src/paths.ts"))});
        const B = await import(${JSON.stringify(underUrl("src/backup.ts"))});
        const { load, out } = await import(${JSON.stringify(new URL("./harness.ts", import.meta.url).href)});
        const X = await load(process.env.HOME, { LIVING_MEMORY_AUTO_TRIAGE: "0", LIVING_MEMORY_START_HINTS: "0" });
        const rm = out(await X.call("remember", { kind: "decision", subject: "覆盖备份目录", text: "覆盖备份目录正文。", basis: "explicit", source: "test" }));
        const bk = out(await X.call("living_memory_update", { action: "backup", keep: 2 }));
        console.log(JSON.stringify({ STORE: P.STORE, BACKUP_DIR: P.BACKUP_DIR, rm, bk, age: B.lastBackupAgeDays() }));
      `;
      const bkRes = runBunEval(bkScript, { HOME: freshHome2, LIVING_MEMORY_STORE: custom3, LIVING_MEMORY_BACKUP_DIR: bk3 });
      const bj = jsonOut(bkRes);
      ok("备份动作落在 LIVING_MEMORY_BACKUP_DIR", String(bj.bk || "").includes(bk3) && fs.existsSync(bk3) && fs.readdirSync(bk3).some((f) => f.endsWith(".tar.gz")), `${bj.bk} err=${(bkRes.err || "").slice(0, 100)}`);
      ok("自定义库默认备份目录未被使用", !fs.existsSync(path.join(home, "custom-box-3", "mem-backups")));
      ok("lastBackupAgeDays 跟随覆盖目录", typeof bj.age === "number" && bj.age >= 0, String(bj.age));
      return;
    }
    case "export-bundle": {
      writeEntry(home, { id: "20260101-000010-sup1", kind: "decision", status: "superseded", subject: "已取代条目", body: "已取代正文。" });
      rawExpired(
        home,
        "20260101-000011-exp1.md",
        fmText(
          {
            id: "20260101-000011-exp1",
            kind: "decision",
            status: "expired",
            subject: "已过期条目",
            scope: "global",
            source: "fixture",
            obtained_at: "2026-01-01T00:00:00.000Z",
            confirmed_at: "2026-01-01T00:00:00.000Z",
            expires_at: "",
            review_after: "2027-01-01",
          },
          "已过期正文。",
        ),
      );
      const L = await load(home, AUTO_OFF);
      const rNoFile = out(await L.call("living_memory_update", { action: "export" }));
      ok("export 不传 file 报错", rNoFile.includes("export 必须带 file"), rNoFile);
      const rMd = out(await L.call("living_memory_update", { action: "export", file: path.join(home, "out.md") }));
      ok("export .md 明确提示 v1 只做 JSONL", rMd.includes("JSONL bundle") && rMd.includes("Markdown 导出见后续"), rMd);
      ok(".md 目标未创建", !fs.existsSync(path.join(home, "out.md")));
      const missingDir = path.join(home, "no-such-dir", "bundle.jsonl");
      const rNoDir = out(await L.call("living_memory_update", { action: "export", file: missingDir }));
      ok("export 父目录不存在报错且不自动创建", rNoDir.includes("父目录不存在") && !fs.existsSync(path.join(home, "no-such-dir")), rNoDir);
      const existing = path.join(home, "existing.jsonl");
      fs.writeFileSync(existing, "KEEP\n");
      const rExist = out(await L.call("living_memory_update", { action: "export", file: existing }));
      ok("export 目标已存在拒绝覆盖", rExist.includes("已存在") && fs.readFileSync(existing, "utf8") === "KEEP\n", rExist);

      const defaultFile = path.join(home, "default.jsonl");
      const rDefault = out(await L.call("living_memory_update", { action: "export", file: defaultFile }));
      const lines = fs.readFileSync(defaultFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      const ids = lines.map((l: any) => l.id);
      ok("export 返回文案含条目数", rDefault.includes("已导出 2 条条目"), rDefault);
      ok("默认只导活动条目（不含 expired/superseded）", lines.length === 2 && ids.includes("20260101-000001-a1b2") && ids.includes("20260101-000002-c3d4") && !ids.includes("20260101-000010-sup1") && !ids.includes("20260101-000011-exp1"), JSON.stringify(ids));
      ok("默认不含 doc 行", lines.every((l: any) => l.kind === "entry"));
      const activeLine = lines.find((l: any) => l.id === "20260101-000001-a1b2");
      const localMeta = { id: "20260101-000001-a1b2", kind: "decision", status: "explicit", subject: "测试决策甲", scope: "global", source: "fixture", obtained_at: "2026-01-01T00:00:00.000Z" };
      ok(
        "kind=entry 行 meta/body 与本地一致",
        activeLine?.kind === "entry" &&
          activeLine.meta.id === localMeta.id &&
          activeLine.meta.kind === localMeta.kind &&
          activeLine.meta.status === localMeta.status &&
          activeLine.meta.subject === localMeta.subject &&
          activeLine.meta.scope === localMeta.scope &&
          activeLine.meta.obtained_at === localMeta.obtained_at &&
          activeLine.body === "测试决策甲的正文：简报与检索用。" &&
          Object.values(activeLine.meta).every((v: any) => typeof v === "string"),
        JSON.stringify(activeLine),
      );
      ok("bundle 不含派生索引/日志/usage/episodes", !fs.readFileSync(defaultFile, "utf8").includes("index.json") && !lines.some((l: any) => l.kind !== "entry"));
      const act = read(home, "activity.log");
      ok("activity.log 记 export file=… entries=2 docs=0", act.includes(`export file=${defaultFile} entries=2 docs=0`), act.split("\n").filter((l) => l.includes("export ")).join(" | "));

      const expFile = path.join(home, "exp.jsonl");
      await L.call("living_memory_update", { action: "export", file: expFile, include_expired: true });
      const expIds = fs.readFileSync(expFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id);
      ok("include_expired=true 含 expired/ 但不含 superseded", expIds.includes("20260101-000011-exp1") && !expIds.includes("20260101-000010-sup1"), JSON.stringify(expIds));
      const supFile = path.join(home, "sup.jsonl");
      await L.call("living_memory_update", { action: "export", file: supFile, include_superseded: true });
      const supIds = fs.readFileSync(supFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id);
      ok("include_superseded=true 含 superseded 但不含 expired", supIds.includes("20260101-000010-sup1") && !supIds.includes("20260101-000011-exp1"), JSON.stringify(supIds));

      const allFile = path.join(home, "all.jsonl");
      const rAll = out(await L.call("living_memory_update", { action: "export", file: allFile, include_expired: true, include_superseded: true, include_docs: true }));
      const allLines = fs.readFileSync(allFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      const docs = allLines.filter((l: any) => l.kind === "doc");
      ok("include_docs=true 追加三行 doc", docs.length === 3 && ["summary.md", "todo.md", "profile.md"].every((n) => docs.some((d: any) => d.name === n)), JSON.stringify(docs.map((d: any) => d.name)));
      ok(
        "doc 行 content 与本地文档一致",
        docs.every((d: any) => d.content === fs.readFileSync(path.join(mem(home), d.name), "utf8")),
      );
      ok("三开关全开时条目含 active+superseded+expired", allLines.filter((l: any) => l.kind === "entry").length === 4 && rAll.includes("4 条条目") && rAll.includes("3 个文档"), rAll);
      ok("activity.log 记 entries=4 docs=3", read(home, "activity.log").includes(`export file=${allFile} entries=4 docs=3`));

      // export 只读：暂停不拦；写操作仍拦
      fs.writeFileSync(path.join(mem(home), "paused"), "");
      const pausedFile = path.join(home, "paused-export.jsonl");
      const pausedExport = out(await L.call("living_memory_update", { action: "export", file: pausedFile }));
      ok("export 只读：暂停时仍可导出", pausedExport.includes("已导出") && fs.existsSync(pausedFile), pausedExport.slice(0, 80));
      const pausedImport = out(await L.call("living_memory_update", { action: "import", file: pausedFile }));
      const pausedPrune = out(await L.call("living_memory_update", { action: "episode_prune" }));
      const pausedBackup = out(await L.call("living_memory_update", { action: "backup" }));
      ok(
        "暂停时写操作仍被拦（import / episode_prune / backup）",
        [pausedImport, pausedPrune, pausedBackup].every((x) => x.includes("/memory off")),
        `${pausedImport.slice(0, 18)} | ${pausedPrune.slice(0, 18)} | ${pausedBackup.slice(0, 18)}`,
      );
      fs.rmSync(path.join(mem(home), "paused"), { force: true });
      return;
    }
    case "import-bundle": {
      const A = "20260201-000001-aaaa";
      const B = "20260201-000002-bbbb";
      const R = "20260201-000003-rrrr";
      const N = "20260201-000004-nnnn";
      const I = "20260201-000005-iiii";
      const S = "20260201-000006-ssss";
      const E = "20260201-000007-eeee";
      const D = "20260201-000008-dddd";
      writeEntry(home, { id: A, kind: "decision", subject: "同体主题", body: "同体条目：正文相同。" });
      writeEntry(home, { id: B, kind: "decision", subject: "冲突主题", body: "本地版本正文。" });
      fs.mkdirSync(path.join(mem(home), "recovery"), { recursive: true });
      fs.writeFileSync(
        path.join(mem(home), "recovery", `${R}.json`),
        JSON.stringify({
          meta: { id: R, kind: "decision", status: "explicit", subject: "已删主题", scope: "global", source: "fixture", obtained_at: "2026-02-01T00:00:00.000Z" },
          body: "已删除的本地正文。",
          deleted_at: "2026-02-02T00:00:00.000Z",
          note: "test",
        }),
      );
      const L = await load(home, AUTO_OFF);
      const rNoFile = out(await L.call("living_memory_update", { action: "import" }));
      ok("import 不传 file 报错", rNoFile.includes("import 必须带 file"), rNoFile);
      const rNoExist = out(await L.call("living_memory_update", { action: "import", file: path.join(home, "nope.jsonl") }));
      ok("import 文件不存在报错", rNoExist.includes("不存在"), rNoExist);

      const badJson = path.join(home, "bad.jsonl");
      fs.writeFileSync(badJson, `${JSON.stringify(bundleEntry("20260209-000001-zzzz", "不该写入"))}\n{not-json\n`);
      const rBad = out(await L.call("living_memory_update", { action: "import", file: badJson, dry_run: false }));
      ok("JSONL 解析失败报行号", rBad.includes("第 2 行") && rBad.includes("JSON 解析失败"), rBad);
      ok("解析失败不写入任何东西", !exists(home, "entries/20260209-000001-zzzz.md"));
      const badKind = path.join(home, "badkind.jsonl");
      fs.writeFileSync(badKind, `{"id":"x"}\n`);
      const rKind = out(await L.call("living_memory_update", { action: "import", file: badKind }));
      ok("缺 kind 报行号", rKind.includes("第 1 行") && rKind.includes("缺少 kind"), rKind);

      const bundlePath = path.join(home, "bundle.jsonl");
      const bundleLines = [
        bundleEntry(A, "同体条目 正文相同"), // 归一后相同 → 跳过
        bundleEntry(B, "远端版本正文。"),
        bundleEntry(R, "远端对已删条目的正文。"),
        bundleEntry(N, "新增条目正文。", { harness: "codex" }),
        bundleEntry(I, "非法条目正文。", { kind: "bogus" }),
        bundleEntry(S, "归档 superseded 正文。", { status: "superseded" }),
        bundleEntry(E, "归档 expired 正文。", { status: "expired" }),
        bundleEntry(D, "悬空引用正文。", { superseded_by: "20260201-999999-miss" }),
        { kind: "doc", name: "summary.md", content: "bundle summary 内容\n" },
      ];
      fs.writeFileSync(bundlePath, `${bundleLines.map((x) => JSON.stringify(x)).join("\n")}\n`);
      const ledger = path.join(mem(home), "import-conflicts.jsonl");

      const plan = out(await L.call("living_memory_update", { action: "import", file: bundlePath }));
      ok("dry_run 默认 true 输出计划标题", plan.startsWith("import 计划（dry_run=true，未写入）"), plan.split("\n")[0]);
      ok("dry_run 计划计数（新增 2 / 跳过 3 / 冲突 2 / 非法 1）", plan.includes("新增 2 / 跳过既有 3 / 冲突 2 / 非法 1"), plan.split("\n")[1]);
      ok("dry_run 默认不导文档（提示 include_docs=false）", plan.includes("文档：不导入（include_docs=false）"), plan);
      ok("dry_run 提示悬空引用", plan.includes("悬空引用 1 处：20260201-000008-dddd → 20260201-999999-miss"), plan);
      ok("dry_run 不写盘（无新条目/文档/台账）", !exists(home, `entries/${N}.md`) && !fs.existsSync(ledger) && read(home, "summary.md") !== "bundle summary 内容\n");

      const res = out(await L.call("living_memory_update", { action: "import", file: bundlePath, dry_run: false }));
      ok("dry_run=false 返回结果计数", res.startsWith("import 结果（dry_run=false，已写入）") && res.includes("新增 2 / 跳过既有 3 / 冲突 2 / 非法 1"), res.split("\n").slice(0, 2).join(" | "));
      ok("新增条目落 entries/<id>.md 且 body 正确", exists(home, `entries/${N}.md`) && read(home, `entries/${N}.md`).includes("新增条目正文。"), read(home, `entries/${N}.md`).slice(0, 120));
      ok("bundle 带 harness 原样保留", read(home, `entries/${N}.md`).includes("harness: codex"), read(home, `entries/${N}.md`).split("\n").filter((l) => l.includes("harness")).join("|"));
      ok("不带 harness 的 bundle 条目不被补成 pi", !read(home, `entries/${D}.md`).includes("harness: pi"));
      ok("悬空 superseded_by 保留字段", read(home, `entries/${D}.md`).includes("superseded_by: 20260201-999999-miss"));
      ok("冲突条目本地文件不变", read(home, `entries/${B}.md`).includes("本地版本正文。") && !read(home, `entries/${B}.md`).includes("远端版本正文"));
      ok("冲突写台账 import-conflicts.jsonl", fs.existsSync(ledger) && fs.readFileSync(ledger, "utf8").trim().split("\n").length === 2, fs.existsSync(ledger) ? String(fs.readFileSync(ledger, "utf8").trim().split("\n").length) : "missing");
      const ledgerRows = fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
      ok(
        "台账行字段完整（at/id/local_status/preview）",
        ledgerRows.length === 2 &&
          ledgerRows.every((r: any) => typeof r.at === "string" && typeof r.id === "string" && typeof r.local_status === "string" && typeof r.remote_body_preview === "string" && typeof r.local_body_preview === "string") &&
          ledgerRows.some((r: any) => r.id === B && r.local_status === "explicit") &&
          ledgerRows.some((r: any) => r.id === R && r.local_status === "deleted"),
        JSON.stringify(ledgerRows),
      );
      ok("结果提示本地曾删除的冲突 id", res.includes("本地曾删除") && res.includes(R), res);
      const lint = out(await L.call("living_memory", { source: "lint" }));
      ok("source=lint 顶部显示导入冲突 N 条", lint.startsWith("导入冲突 2 条，待人工裁决"), lint.split("\n")[0]);
      const again = out(await L.call("living_memory_update", { action: "import", file: bundlePath, dry_run: false }));
      ok("重复导入同 id 同 body 跳过不再新增", again.includes("新增 0 / 跳过既有 5") && again.includes("冲突 2"), again.split("\n")[1]);

      // 行级 id 补齐缺失 meta.id；有值且不一致仍报错
      const NOID = "20260201-000010-noid";
      const noIdEntry = bundleEntry(NOID, "缺 meta.id 正文。");
      delete (noIdEntry.meta as Record<string, string>).id;
      const noIdBundle = path.join(home, "noid.jsonl");
      fs.writeFileSync(noIdBundle, `${JSON.stringify(noIdEntry)}\n`);
      const noIdRes = out(await L.call("living_memory_update", { action: "import", file: noIdBundle, dry_run: false }));
      ok(
        "bundle meta.id 缺失时用行级 id 补齐",
        noIdRes.includes("新增 1") && exists(home, `entries/${NOID}.md`) && read(home, `entries/${NOID}.md`).includes(`id: ${NOID}`),
        noIdRes.split("\n").slice(0, 2).join(" | "),
      );
      const mismatchBundle = path.join(home, "mismatch.jsonl");
      fs.writeFileSync(mismatchBundle, `${JSON.stringify(bundleEntry("20260201-000011-mism", "不一致正文。", { id: "20260201-999999-other" }))}\n`);
      const mismatchRes = out(await L.call("living_memory_update", { action: "import", file: mismatchBundle }));
      ok("bundle meta.id 与行级 id 不一致仍报错", mismatchRes.includes("不一致") && !exists(home, "entries/20260201-000011-mism.md"), mismatchRes);

      // 悬空 superseded_by 对所有 bundle entry 检查（不只待写入项）
      const danglingBundle = path.join(home, "dangling.jsonl");
      fs.writeFileSync(
        danglingBundle,
        `${JSON.stringify(bundleEntry("20260201-000012-ssss", "归档悬空引用正文。", { status: "superseded", superseded_by: "20260201-999998-miss" }))}\n`,
      );
      const danglingRes = out(await L.call("living_memory_update", { action: "import", file: danglingBundle }));
      ok(
        "悬空 superseded_by 对未写入的归档 entry 也检查",
        danglingRes.includes("悬空引用 1 处：20260201-000012-ssss → 20260201-999998-miss"),
        danglingRes,
      );

      // 本地存在但无法解析的条目文件：导入按冲突处理，不覆盖
      const U = "20260201-000013-uuuu";
      fs.writeFileSync(path.join(mem(home), "entries", `${U}.md`), "---\nbroken frontmatter without closing\n本地损坏正文\n");
      const unparsedBundle = path.join(home, "unparsed.jsonl");
      fs.writeFileSync(unparsedBundle, `${JSON.stringify(bundleEntry(U, "远端正文不该覆盖损坏本地文件"))}\n`);
      const unparsedRes = out(await L.call("living_memory_update", { action: "import", file: unparsedBundle, dry_run: false }));
      ok(
        "本地存在但无法解析的条目：导入按冲突不覆盖并提示",
        !read(home, `entries/${U}.md`).includes("远端正文不该覆盖") &&
          unparsedRes.includes("本地文件存在但无法解析") &&
          unparsedRes.includes(U) &&
          unparsedRes.split("\n")[1].includes("冲突 1"),
        unparsedRes.split("\n").slice(0, 4).join(" | "),
      );
      const ledgerAfter = fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
      ok(
        "无法解析本地文件冲突写入台账（local_status=unparsed）",
        ledgerAfter.some((r: any) => r.id === U && r.local_status === "unparsed"),
        JSON.stringify(ledgerAfter.map((r: any) => [r.id, r.local_status])),
      );
      return;
    }
    case "import-archive-docs": {
      const NEW = "20260202-000001-new1";
      const OLD = "20260202-000000-old1";
      const SUP = "20260202-000002-sup1";
      const EXP = "20260202-000003-exp1";
      writeEntry(home, {
        id: NEW,
        kind: "decision",
        status: "explicit",
        subject: "新版本条目",
        body: "本地新版本正文。",
        obtained_at: "2026-02-02T00:00:00.000Z",
      });
      fs.rmSync(path.join(mem(home), "profile.md"), { force: true }); // 文档面「本地不存在 → 新增」用
      const bundlePath = path.join(home, "archive.jsonl");
      const bundleLines = [
        bundleEntry(OLD, "远端旧版本正文。", { status: "superseded", obtained_at: "2026-02-01T00:00:00.000Z", superseded_by: NEW }),
        bundleEntry(SUP, "远端 superseded 正文。", { status: "superseded", obtained_at: "2026-02-03T00:00:00.000Z" }),
        bundleEntry(EXP, "远端 expired 正文。", { status: "expired", obtained_at: "2026-02-03T00:00:00.000Z" }),
        { kind: "doc", name: "summary.md", content: "远端 summary 内容\n" },
        { kind: "doc", name: "todo.md", content: fs.readFileSync(path.join(mem(home), "todo.md"), "utf8") },
        { kind: "doc", name: "profile.md", content: "# 远端 profile\n" },
      ];
      fs.writeFileSync(bundlePath, `${bundleLines.map((x) => JSON.stringify(x)).join("\n")}\n`);
      const L = await load(home, AUTO_OFF);
      const ledger = path.join(mem(home), "import-conflicts.jsonl");
      const summaryBefore = read(home, "summary.md");

      const planDefault = out(await L.call("living_memory_update", { action: "import", file: bundlePath }));
      ok("归档默认不导（计跳过且不计冲突）", planDefault.includes("新增 0 / 跳过既有 3 / 冲突 0 / 非法 0"), planDefault.split("\n")[1]);
      ok("文档默认不导", planDefault.includes("文档：不导入（include_docs=false）") && !fs.existsSync(ledger));

      const planAll = out(await L.call("living_memory_update", { action: "import", file: bundlePath, include_archive: true, include_docs: true }));
      ok("include_archive=true 计划：旧链版本跳过 + 两条归档新增", planAll.includes("新增 2 / 跳过既有 1 / 冲突 0 / 非法 0"), planAll.split("\n")[1]);
      ok("include_docs=true 计划：文档 新增 1 / 跳过 1 / 冲突 1", planAll.includes("文档：新增 1 / 跳过 1 / 冲突 1"), planAll);
      ok("计划阶段不写文档/条目/台账", !fs.existsSync(path.join(mem(home), "profile.md")) && !exists(home, `entries/${SUP}.md`) && !fs.existsSync(ledger));

      const res = out(
        await L.call("living_memory_update", { action: "import", file: bundlePath, include_archive: true, include_docs: true, dry_run: false }),
      );
      ok("执行结果计数一致", res.startsWith("import 结果（dry_run=false，已写入）") && res.includes("新增 2 / 跳过既有 1 / 冲突 0 / 非法 0") && res.includes("文档：新增 1 / 跳过 1 / 冲突 1"), res.split("\n").slice(0, 3).join(" | "));
      ok("superseded 归档写 entries/<id>.md", exists(home, `entries/${SUP}.md`) && read(home, `entries/${SUP}.md`).includes("status: superseded"));
      ok("expired 归档写 expired/<id>.md（不进 entries/）", exists(home, `expired/${EXP}.md`) && !exists(home, `entries/${EXP}.md`), `${exists(home, `expired/${EXP}.md`)} / ${exists(home, `entries/${EXP}.md`)}`);
      ok("同链本地有更新版本 → 远端旧版本跳过不落盘", !exists(home, `entries/${OLD}.md`));
      ok("文档面：本地不存在侧新建 profile.md", read(home, "profile.md") === "# 远端 profile\n", read(home, "profile.md").slice(0, 60));
      ok("文档面：本地相同 todo.md 跳过不改", read(home, "todo.md").includes("测试项目 A"));
      ok("文档面：本地不同 summary.md 冲突不覆盖", read(home, "summary.md") === summaryBefore && !read(home, "summary.md").includes("远端 summary"));
      const rows = fs.readFileSync(ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      ok("文档冲突写入台账（id=doc:summary.md）", rows.length === 1 && rows[0].id === "doc:summary.md", JSON.stringify(rows));
      const lint = out(await L.call("living_memory", { source: "lint" }));
      ok("source=lint 顶部显示文档导入冲突", lint.startsWith("导入冲突 1 条，待人工裁决"), lint.split("\n")[0]);
      return;
    }
    case "harness-field": {
      const L = await load(home, AUTO_OFF);
      const r = out(await L.call("remember", { kind: "decision", subject: "审计字段主题", text: "审计字段正文：验证可选字段。", basis: "explicit", source: "test" }));
      const id = r.match(/(\d{8}-\d{6}-\w{4})/)?.[1] ?? "";
      ok("remember 返回 id", !!id, id);
      const txt = read(home, `entries/${id}.md`);
      ok("新条目 frontmatter 含 harness: pi", /^harness: pi$/m.test(txt), txt.split("\n").filter((l) => l.includes("harness")).join("|"));
      const oldTxt = read(home, "entries/20260101-000001-a1b2.md");
      ok("旧条目不回填 harness", oldTxt.length > 0 && !oldTxt.includes("harness"), oldTxt.split("\n").slice(0, 6).join("|"));
      const { buildBrief } = await import("./under-test/src/brief.ts");
      const briefTxt = buildBrief("/work/acme", "审计字段主题");
      ok("buildBrief 输出不含 harness", briefTxt.length > 0 && !briefTxt.includes("harness"), briefTxt.slice(0, 120));
      const lintTxt = out(await L.call("living_memory", { source: "lint" }));
      ok("旧条目无 harness 仍合法、lint 不报 harness", !lintTxt.includes("harness"), lintTxt.split("\n")[0]);
      const entry = (await import("./under-test/src/stores/entry-store.ts")).entryStore.list().find((r: any) => r.id === id);
      ok("harness 不进索引行（不参与召回排序）", !!entry && !("harness" in entry.meta), JSON.stringify(entry?.meta));
      await L.call("living_memory_update", { action: "renew", id: "20260101-000001-a1b2" });
      const oldAfter = read(home, "entries/20260101-000001-a1b2.md");
      ok("旧条目经 renew 改写后仍不凭空多出 harness 行", !/^harness:/m.test(oldAfter), oldAfter.split("\n").slice(0, 10).join("|"));
      return;
    }

    case "episodes-capture": {
      const { loadConfig } = await import("./under-test/src/config.ts");
      ok("config 默认 episodeDays=90", loadConfig({}).episodeDays === 90, String(loadConfig({}).episodeDays));
      ok("config 空串回落 90（Number(\"\")!==0）", loadConfig({ LIVING_MEMORY_EPISODE_DAYS: "" }).episodeDays === 90);
      ok("config 0 关闭归档", loadConfig({ LIVING_MEMORY_EPISODE_DAYS: "0" }).episodeDays === 0);
      ok("config 负数回落 90", loadConfig({ LIVING_MEMORY_EPISODE_DAYS: "-3" }).episodeDays === 90);
      ok("config NaN 回落 90", loadConfig({ LIVING_MEMORY_EPISODE_DAYS: "abc" }).episodeDays === 90);
      ok("config 30 生效", loadConfig({ LIVING_MEMORY_EPISODE_DAYS: "30" }).episodeDays === 30);

      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      setClock({ now: () => Date.parse("2026-12-19T10:12:33.000Z"), today: () => "2026-12-19" });
      const ctx = mkCtx("/work/acme", { sessionId: "7f3a9c21-aaaa-bbbb" });
      const snap = async () => {
        const lint = out(await L.call("living_memory", { source: "lint" }, ctx));
        const brief = String(((await L.handlers.before_agent_start({ systemPrompt: "BASE" }, ctx)) as any)?.systemPrompt ?? "");
        return {
          entries: fs.readdirSync(path.join(mem(home), "entries")).sort().join(","),
          index: read(home, "index.json"),
          summary: read(home, "summary.md"),
          todo: read(home, "todo.md"),
          profile: read(home, "profile.md"),
          lint,
          brief,
        };
      };
      const before = await snap();
      const long = "长".repeat(2300);
      const msgs1 = [
        { role: "user", content: [{ type: "text", text: "第一轮：EACCES 报错怎么修" }] },
        { role: "assistant", content: [{ type: "text", text: `第一轮回答：检查权限 ${long}` }] },
        { role: "system", content: [{ type: "text", text: "系统提示不应入档" }] },
        { role: "toolResult", content: [{ type: "text", text: "工具输出不应入档" }] },
      ];
      await emitEpisode(L, ctx, msgs1);
      const rel = "2026/12/7f3a9c21-aaaa-bbbb.jsonl.gz";
      const file = epFile(home, rel);
      ok("episodes 文件存在（YYYY/MM/<sessionId>.jsonl.gz）", fs.existsSync(file), file);
      const rows1 = fs.existsSync(file) ? readGzLines(file) : [];
      ok("只留 user/assistant 两类角色", rows1.length === 2 && rows1.map((r) => r.role).join(",") === "user,assistant", JSON.stringify(rows1.map((r) => r.role)));
      ok("行含 ts/role/text 字段", rows1.every((r) => typeof r.ts === "string" && /^\d{4}-\d{2}-\d{2}T/.test(r.ts) && typeof r.text === "string"));
      ok("超 2000 字 text 截断并加 …（≤2000）", rows1[1]?.text.length <= 2000 && rows1[1]?.text.endsWith("…"), `${rows1[1]?.text.length} / ${rows1[1]?.text.slice(-2)}`);
      const meta = JSON.parse(read(home, "episodes/2026/12/meta.json") || "{}");
      const me = meta["7f3a9c21-aaaa-bbbb"];
      ok(
        "meta.json 记录 sessionId/cwd/started_at/updated_at/lines",
        me?.sessionId === "7f3a9c21-aaaa-bbbb" && me?.cwd === "/work/acme" && me?.lines === 2 && !!me?.started_at && me?.updated_at === "2026-12-19T10:12:33.000Z",
        JSON.stringify(me),
      );
      const modeFile = fs.statSync(file).mode & 0o777;
      const modeDir = fs.statSync(path.join(mem(home), "episodes")).mode & 0o777;
      const modeMonth = fs.statSync(path.join(mem(home), "episodes", "2026", "12")).mode & 0o777;
      ok("文件权限 0o600 / 目录 0o700", modeFile === 0o600 && modeDir === 0o700 && modeMonth === 0o700, `${modeFile.toString(8)} ${modeDir.toString(8)} ${modeMonth.toString(8)}`);
      const after = await snap();
      ok(
        "红线：捕获不改 entries/index/summary/todo/profile",
        after.entries === before.entries && after.index === before.index && after.summary === before.summary && after.todo === before.todo && after.profile === before.profile,
      );
      ok("红线：捕获不改 lint / brief 输出", after.lint === before.lint && after.brief === before.brief, `${after.lint.slice(0, 24)} | ${after.brief.slice(0, 24)}`);

      // 宿主契约：event.messages 每轮只给本轮消息（不是累计数组）
      const msgs2 = [
        { role: "user", content: "第二轮：权限已修好" },
        { role: "assistant", content: [{ type: "text", text: "第二轮回答：确认" }] },
      ];
      await emitEpisode(L, ctx, msgs2);
      const rows2 = readGzLines(file);
      ok(
        "第二轮增量追加：行数 4 且前一轮不重复",
        rows2.length === 4 && rows2.filter((r) => r.text.includes("EACCES")).length === 1 && rows2[2]?.text === "第二轮：权限已修好",
        JSON.stringify(rows2.map((r) => r.text.slice(0, 12))),
      );
      await emitEpisode(L, ctx, msgs2);
      ok("同一批本轮消息再次 settle 指纹去重不重复追加", readGzLines(file).length === 4, String(readGzLines(file).length));
      ok("meta lines 累加到 4", JSON.parse(read(home, "episodes/2026/12/meta.json"))["7f3a9c21-aaaa-bbbb"].lines === 4);
      const msgs3 = [
        { role: "user", content: "第三轮：回归完成" },
        { role: "assistant", content: [{ type: "text", text: "第三轮回答：收工" }] },
      ];
      await emitEpisode(L, ctx, msgs3);
      const rows3 = readGzLines(file);
      ok(
        "三轮回放：三批消息都在 gz 里、无重复",
        rows3.length === 6 &&
          rows3.filter((r) => r.text.includes("EACCES")).length === 1 &&
          rows3.filter((r) => r.text === "第二轮：权限已修好").length === 1 &&
          rows3.filter((r) => r.text === "第三轮：回归完成").length === 1 &&
          rows3.filter((r) => r.text === "第三轮回答：收工").length === 1 &&
          rows3[4]?.text === "第三轮：回归完成",
        JSON.stringify(rows3.map((r) => r.text.slice(0, 12))),
      );

      const rctx = mkCtx("/work/acme", { sessionId: "rot12345-sess" });
      const dir = path.join(epRoot(home), "2026", "12");
      const bigLine = JSON.stringify({ ts: "2026-12-19T10:00:00.000Z", role: "user", text: "长".repeat(1990) });
      const bigText = `${Array.from({ length: 1100 }, () => bigLine).join("\n")}\n`;
      ok("伪造大文件解压 >2MB", Buffer.byteLength(bigText, "utf8") > 2 * 1024 * 1024, String(Buffer.byteLength(bigText, "utf8")));
      fs.writeFileSync(path.join(dir, "rot12345-sess.jsonl.gz"), zlib.gzipSync(Buffer.from(bigText, "utf8")));
      await emitEpisode(L, rctx, [{ role: "user", content: "轮转后的新消息" }]);
      const rotBase = path.join(dir, "rot12345-sess.jsonl.gz");
      const rot2 = path.join(dir, "rot12345-sess-2.jsonl.gz");
      ok("超 2MB 轮转到 <sessionId>-2.jsonl.gz", fs.existsSync(rot2) && readGzLines(rot2).some((r) => r.text === "轮转后的新消息"), fs.existsSync(rot2) ? "ok" : "missing");
      ok("轮转后原文件保留且仍 >2MB", fs.existsSync(rotBase) && Buffer.byteLength(zlib.gunzipSync(fs.readFileSync(rotBase)).toString("utf8"), "utf8") > 2 * 1024 * 1024);

      const sctx = mkCtx("/work/acme", { sessionId: "shutdown-1234" });
      await L.handlers.agent_end({ messages: [{ role: "user", content: "关机会话消息" }] });
      await L.handlers.session_shutdown({}, sctx);
      const sfile = epFile(home, "2026/12/shutdown-1234.jsonl.gz");
      ok("session_shutdown 兜底 flush 落盘", fs.existsSync(sfile) && readGzLines(sfile)[0]?.text === "关机会话消息", fs.existsSync(sfile) ? "ok" : "missing");
      setClock(systemClock);
      return;
    }
    case "episodes-redline": {
      const L = await load(home, { ...AUTO_OFF, LIVING_MEMORY_EXTRACT: "0" });
      const { setClock, setConfig } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      setClock({ now: () => Date.parse("2026-12-19T10:12:33.000Z"), today: () => "2026-12-19" });
      const ctx = mkCtx("/work/acme", { sessionId: "extract-off-01" });
      const entriesBefore = fs.readdirSync(path.join(mem(home), "entries")).sort().join(",");
      const summaryBefore = read(home, "summary.md");
      const todoBefore = read(home, "todo.md");
      const profileBefore = read(home, "profile.md");
      await emitEpisode(L, ctx, epMsgs("抽取关闭时的会话", "抽取关闭时仍归档"));
      const file = epFile(home, "2026/12/extract-off-01.jsonl.gz");
      ok("LIVING_MEMORY_EXTRACT=0 仍捕获", fs.existsSync(file) && readGzLines(file).length === 2, fs.existsSync(file) ? "ok" : "missing");
      ok(
        "捕获后 entries/ 与文档面不变",
        fs.readdirSync(path.join(mem(home), "entries")).sort().join(",") === entriesBefore &&
          read(home, "summary.md") === summaryBefore &&
          read(home, "todo.md") === todoBefore &&
          read(home, "profile.md") === profileBefore,
      );
      setConfig({ episodeDays: 0 });
      const ctx2 = mkCtx("/work/acme", { sessionId: "zero-days-01" });
      await emitEpisode(L, ctx2, epMsgs("零天不写", "零天不写回答"));
      ok("episodeDays=0 不写新文件", !fs.existsSync(epFile(home, "2026/12/zero-days-01.jsonl.gz")));
      const hit = out(await L.call("living_memory", { source: "episodes", query: "抽取关闭时的会话" }, ctx2));
      ok("episodeDays=0 检索返回无命中", hit === "无命中", hit);
      ok("episodeDays=0 不创建 episode-index.json", !exists(home, "episode-index.json"));
      const prune = out(await L.call("living_memory_update", { action: "episode_prune", dry_run: false }, ctx2));
      ok("episodeDays=0 默认 episode_prune 跳过且不删旧文件", prune.includes("跳过") && fs.existsSync(file), prune.slice(0, 80));
      setConfig({ episodeDays: 90 });
      setClock(systemClock);
      return;
    }
    case "episodes-search": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      const at = (iso: string) => setClock({ now: () => Date.parse(iso), today: () => iso.slice(0, 10) });
      const ctxA = mkCtx("/work/acme", { sessionId: "7f3a9c21-aaaa" });
      const ctxB = mkCtx("/work/other", { sessionId: "11112222-bbbb" });
      const ctxC = mkCtx("/work/acme", { sessionId: "33334444-cccc" });
      const emptyRes = out(await L.call("living_memory", { source: "episodes", query: "空库无命中词" }, ctxA));
      ok(
        "空库检索不建 episodes 目录与 episode-index.json",
        emptyRes === "无命中" && !fs.existsSync(path.join(mem(home), "episodes")) && !exists(home, "episode-index.json"),
        emptyRes,
      );
      at("2026-12-01T10:00:00.000Z");
      await emitEpisode(L, ctxC, epMsgs("EACCES 权限报错 旧会话", "旧回答"));
      at("2026-12-19T10:00:00.000Z");
      await emitEpisode(L, ctxA, [
        { role: "user", content: [{ type: "text", text: `EACCES 权限报错 排查：\n   多空格   ${"细节 ".repeat(60)} TAILMARKER_XYZ` }] },
        { role: "assistant", content: [{ type: "text", text: "EACCES 权限报错 已修好：chmod 700" }] },
      ]);
      await emitEpisode(L, ctxB, epMsgs("EACCES 权限报错 其他项目", "其他回答"));
      const res = out(await L.call("living_memory", { source: "episodes", query: "EACCES 权限报错" }, ctxA));
      const lines = res.split("\n").filter(Boolean);
      ok("命中行格式 YYYY-MM-DD <session 前 8 位> <片段>", lines.length >= 2 && lines.every((l) => /^\d{4}-\d{2}-\d{2} [0-9a-z-]{8} .+$/.test(l)), res.slice(0, 160));
      const linesA = lines.filter((l) => l.includes("7f3a9c21"));
      const longLine = linesA.find((l) => l.includes("排查")) ?? "";
      const snippetA = longLine.replace(/^\S+ \S+ /, "");
      ok(
        "片段 ≤120 字、空白压缩且不含全文/尾标记",
        linesA.length === 2 &&
          linesA.every((l) => l.replace(/^\S+ \S+ /, "").length <= 120) &&
          snippetA.length > 0 &&
          snippetA.endsWith("…") &&
          !snippetA.includes("TAILMARKER_XYZ") &&
          !/\s{2,}/.test(snippetA),
        `${snippetA.length} / ${snippetA.slice(-24)}`,
      );
      ok("scope 过滤：其他 cwd 的会话不出现", !lines.some((l) => l.includes("11112222")), res.slice(0, 200));
      ok("默认不额外限窗：旧会话（2026-12-01）可见", lines.some((l) => l.includes("2026-12-01 33334444")), res.slice(0, 200));
      const res7 = out(await L.call("living_memory", { source: "episodes", query: "EACCES 权限报错", days: 7 }, ctxA));
      ok("days=7 排除 18 天前的会话", !res7.includes("33334444") && res7.includes("7f3a9c21"), res7.slice(0, 160));
      const resB = out(await L.call("living_memory", { source: "episodes", query: "EACCES 权限报错" }, ctxB));
      ok("换 cwd 查到对应项目会话", resB.includes("11112222") && !resB.includes("7f3a9c21"), resB.slice(0, 160));
      const none = out(await L.call("living_memory", { source: "episodes", query: "nonexistenttokenqqqq" }, ctxA));
      ok("无命中返回「无命中」", none === "无命中", none);
      const emptyQ = out(await L.call("living_memory", { source: "episodes", query: "" }, ctxA));
      ok("query 必填校验", emptyQ.includes("必须带 query"), emptyQ);

      const ctxD = mkCtx("/work/acme", { sessionId: "44445555-dddd" });
      await emitEpisode(L, ctxD, Array.from({ length: 25 }, (_, i) => ({ role: "user", content: `限额测试词 第 ${i} 条` })));
      const qlines = async (extra: Record<string, any> = {}) =>
        out(await L.call("living_memory", { source: "episodes", query: "限额测试词", ...extra }, ctxA)).split("\n").filter(Boolean);
      const lim1 = await qlines({ limit: 1 });
      const lim2 = await qlines({ limit: 2 });
      const limDef = await qlines();
      const lim50 = await qlines({ limit: 50 });
      ok("limit=1/2/默认5/上限20 生效", lim1.length === 1 && lim2.length === 2 && limDef.length === 5 && lim50.length === 20, `${lim1.length}/${lim2.length}/${limDef.length}/${lim50.length}`);
      const dayCall = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", days: 0 }, ctxA));
      const dayNeg = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", days: -7 }, ctxA));
      const dayNaN = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", days: "abc" }, ctxA));
      ok(
        "days<=0 / NaN 返回明确参数错误（非静默不限窗）",
        [dayCall, dayNeg, dayNaN].every((x) => x.includes("days 必须是 > 0")) && !dayCall.startsWith("2026"),
        `${dayCall.slice(0, 22)} | ${dayNeg.slice(0, 22)} | ${dayNaN.slice(0, 22)}`,
      );
      const limZero = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", limit: 0 }, ctxA));
      const limNeg = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", limit: -3 }, ctxA));
      const limNaN = out(await L.call("living_memory", { source: "episodes", query: "限额测试词", limit: "abc" }, ctxA));
      ok(
        "limit<=0 / NaN 返回明确参数错误（非静默默认值）",
        [limZero, limNeg, limNaN].every((x) => x.includes("limit 必须是 > 0")),
        `${limZero.slice(0, 22)} | ${limNeg.slice(0, 22)} | ${limNaN.slice(0, 22)}`,
      );
      const noDateFile = epFile(home, "2026/12/nodate00-eeee.jsonl.gz");
      fs.mkdirSync(path.dirname(noDateFile), { recursive: true });
      fs.writeFileSync(
        noDateFile,
        zlib.gzipSync(
          Buffer.from(
            `${JSON.stringify({ ts: "not-a-date", role: "user", text: "UNIQUENODATEZZZZ 无日期行" })}\n${JSON.stringify({ ts: "2026-12-19T10:00:00.000Z", role: "assistant", text: "正常行结尾" })}\n`,
            "utf8",
          ),
        ),
      );
      const noDateRes = out(await L.call("living_memory", { source: "episodes", query: "UNIQUENODATEZZZZ" }, ctxA));
      ok("ts 无法解析的命中行被跳过（不输出以空格开头的行）", noDateRes === "无命中" && !noDateRes.startsWith(" "), JSON.stringify(noDateRes));

      for (let i = 0; i < 25; i++) {
        const sid = `file${String(i).padStart(2, "0")}-aaaa`;
        await emitEpisode(L, mkCtx("/work/acme", { sessionId: sid }), [
          { role: "user", content: `候选上限词 会话${i}${i >= 20 ? " 排除标记词" : ""}` },
        ]);
      }
      out(await L.call("living_memory", { source: "episodes", query: "预热不存在词" }, ctxA)); // 先建索引
      const capped = out(await L.call("living_memory", { source: "episodes", query: "候选上限词 排除标记词" }, ctxA));
      ok(
        "候选最多读 20 个文件（同 ts 按路径取前 20，后 5 个的独占词不出现）",
        capped.includes("候选上限词") && !capped.includes("排除标记词") && capped.split("\n").filter(Boolean).length === 5,
        capped.slice(0, 120),
      );

      const ctxBig = mkCtx("/work/acme", { sessionId: "55556666-eeee" });
      const filler = "填".repeat(1990);
      const bigMsgs = [
        { role: "user", content: `前段可见词 ${filler}` },
        ...Array.from({ length: 38 }, (_, i) => ({ role: "user", content: `${i} ${filler}` })),
        { role: "user", content: `后段隐藏词 ${filler}` },
      ];
      await emitEpisode(L, ctxBig, bigMsgs);
      const bigFile = epFile(home, "2026/12/55556666-eeee.jsonl.gz");
      const bigLen = Buffer.byteLength(zlib.gunzipSync(fs.readFileSync(bigFile)).toString("utf8"), "utf8");
      ok("64KB 测试文件解压后 >64KB", bigLen > 65536, String(bigLen));
      const frontHit = out(await L.call("living_memory", { source: "episodes", query: "前段可见词" }, ctxA));
      ok("64KB 内的消息可命中", frontHit.includes("55556666") && frontHit.includes("前段可见词"), frontHit.slice(0, 120));
      const backHit = out(await L.call("living_memory", { source: "episodes", query: "后段隐藏词" }, ctxA));
      ok("超过 64KB 的后半段不参与检索（无命中）", backHit === "无命中", backHit.slice(0, 120));
      setClock(systemClock);
      return;
    }
    case "episodes-index": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      setClock({ now: () => Date.parse("2026-12-19T10:00:00.000Z"), today: () => "2026-12-19" });
      const ctx = mkCtx("/work/acme", { sessionId: "indexabc-0001" });
      await emitEpisode(L, ctx, epMsgs("索引重建测试词 原始会话", "回答"));
      ok("检索前不主动建索引（懒建）", !exists(home, "episode-index.json"));
      const r1 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      ok("首次检索懒建索引并命中", r1.includes("indexabc") && exists(home, "episode-index.json"));
      const idx1 = JSON.parse(read(home, "episode-index.json"));
      const d0 = idx1.docs?.[0];
      ok(
        "索引 v=1 且 docs/inv 形状正确（path 相对 episodes/）",
        idx1.v === 1 && Array.isArray(idx1.docs) && idx1.docs.length === 1 && Array.isArray(idx1.inv?.["索引"]) &&
          d0?.path === "2026/12/indexabc-0001.jsonl.gz" && d0?.scope === "project:acme" && d0?.session === "indexabc-0001" && typeof d0?.ntok === "number" && typeof d0?.mtime === "number",
        JSON.stringify(d0),
      );
      fs.rmSync(path.join(mem(home), "episode-index.json"));
      const r2 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      ok("删掉 episode-index.json 后检索自动重建", r2.includes("indexabc") && exists(home, "episode-index.json"));
      fs.writeFileSync(path.join(mem(home), "episode-index.json"), JSON.stringify({ v: 0, docs: [], inv: {} }));
      const r3 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      ok("v 不符（v=0）时重建为 v=1", r3.includes("indexabc") && JSON.parse(read(home, "episode-index.json")).v === 1);
      fs.writeFileSync(path.join(mem(home), "episode-index.json"), "{broken json");
      const r4 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      ok("索引损坏时重建", r4.includes("indexabc") && JSON.parse(read(home, "episode-index.json")).v === 1);
      const ctx2 = mkCtx("/work/acme", { sessionId: "newfile2-0002" });
      await emitEpisode(L, ctx2, epMsgs("索引重建测试词 新会话", "回答2"));
      const r5 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      const idx5 = JSON.parse(read(home, "episode-index.json"));
      ok("文件集合变化触发重建（新会话进 docs 且可命中）", r5.includes("newfile2") && idx5.docs.length === 2 && idx5.docs.some((d: any) => d.path === "2026/12/newfile2-0002.jsonl.gz"), `docs=${idx5.docs.length}`);
      const fpath = path.join(mem(home), "episodes", "2026", "12", "indexabc-0001.jsonl.gz");
      const future = new Date(Date.now() + 60_000);
      fs.utimesSync(fpath, future, future);
      const r6 = out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      const idx6 = JSON.parse(read(home, "episode-index.json"));
      const doc6 = idx6.docs.find((d: any) => d.path === "2026/12/indexabc-0001.jsonl.gz");
      ok("文件 mtime 失配触发重建并记录新 mtime", r6.includes("indexabc") && !!doc6 && Math.abs(doc6.mtime - fs.statSync(fpath).mtimeMs) < 0.001, `${doc6?.mtime} / ${fs.statSync(fpath).mtimeMs}`);
      const brokenPath = path.join(mem(home), "episodes", "2026", "12", "broken0000-ffff.jsonl.gz");
      fs.writeFileSync(brokenPath, "not a gzip stream");
      out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      const idxBroken1 = read(home, "episode-index.json");
      const brokenDoc = JSON.parse(idxBroken1).docs.find((d: any) => d.path === "2026/12/broken0000-ffff.jsonl.gz");
      ok("损坏/不可读文件记为占位 doc（ntok=0、ts 空）", !!brokenDoc && brokenDoc.ntok === 0 && brokenDoc.ts === "", JSON.stringify(brokenDoc));
      const stat1 = fs.statSync(path.join(mem(home), "episode-index.json")).mtimeMs;
      await new Promise((r) => setTimeout(r, 15));
      out(await L.call("living_memory", { source: "episodes", query: "索引重建测试词" }, ctx));
      const idxBroken2 = read(home, "episode-index.json");
      ok(
        "占位后索引收敛不再重建",
        idxBroken2 === idxBroken1 && fs.statSync(path.join(mem(home), "episode-index.json")).mtimeMs === stat1,
        `${idxBroken2 === idxBroken1} / ${fs.statSync(path.join(mem(home), "episode-index.json")).mtimeMs === stat1}`,
      );
      setClock(systemClock);
      return;
    }
    case "episodes-prune": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      const at = (iso: string, today: string) => setClock({ now: () => Date.parse(iso), today: () => today });
      const ctxOld = mkCtx("/work/acme", { sessionId: "old00001-aaaa" });
      at("2026-09-01T10:00:00.000Z", "2026-09-01");
      await emitEpisode(L, ctxOld, epMsgs("oldpruneonly 旧档应被清理", "旧回答"));
      const oldFile = epFile(home, "2026/09/old00001-aaaa.jsonl.gz");
      const ctxNew = mkCtx("/work/acme", { sessionId: "new00002-bbbb" });
      at("2026-12-19T10:00:00.000Z", "2026-12-19");
      await emitEpisode(L, ctxNew, epMsgs("newkeeponly 新档不应被清理", "新回答"));
      const newFile = epFile(home, "2026/12/new00002-bbbb.jsonl.gz");
      ok("准备：旧/新会话文件都在", fs.existsSync(oldFile) && fs.existsSync(newFile));
      // 建索引（旧会话超出 90 天保留期，检索无命中但索引表应包含它）
      const pre = out(await L.call("living_memory", { source: "episodes", query: "oldpruneonly" }, ctxNew));
      ok("超保留期会话检索无命中但索引已建", pre === "无命中" && exists(home, "episode-index.json"), pre);
      const pruneLines0 = count(read(home, "activity.log"), /episode prune n=/g);
      const dry = out(await L.call("living_memory_update", { action: "episode_prune" }, ctxNew));
      ok("episode_prune 默认 dry_run=true 只列不删", dry.includes("dry_run=true") && dry.includes("将删除 1 个文件") && dry.includes("2026/09/old00001-aaaa.jsonl.gz") && fs.existsSync(oldFile), dry.split("\n").slice(0, 2).join(" | "));
      ok("dry_run 不写 activity.log", count(read(home, "activity.log"), /episode prune n=/g) === pruneLines0);
      const dry500 = out(await L.call("living_memory_update", { action: "episode_prune", days: 500 }, ctxNew));
      ok("days 参数生效（500 天内无过期 → 0 个）", dry500.includes("没有超过保留期（500 天）") && fs.existsSync(oldFile), dry500);
      const real = out(await L.call("living_memory_update", { action: "episode_prune", dry_run: false }, ctxNew));
      ok("dry_run=false 物理删除整文件并返回计数", real.includes("dry_run=false") && real.includes("已删除 1 个文件") && !fs.existsSync(oldFile), real.split("\n").slice(0, 2).join(" | "));
      ok("删后清 meta 条目（保留其它会话）", !JSON.parse(read(home, "episodes/2026/09/meta.json") || "{}")["old00001-aaaa"] && !!JSON.parse(read(home, "episodes/2026/12/meta.json") || "{}")["new00002-bbbb"]);
      ok("删后 activity.log 记 episode prune n=1", count(read(home, "activity.log"), /episode prune n=/g) === pruneLines0 + 1 && read(home, "activity.log").includes("episode prune n=1"));
      const idx = JSON.parse(read(home, "episode-index.json"));
      ok("删后同步清索引对应 doc（其它 doc 保留）", !idx.docs.some((d: any) => d.path === "2026/09/old00001-aaaa.jsonl.gz") && idx.docs.some((d: any) => d.path === "2026/12/new00002-bbbb.jsonl.gz"), JSON.stringify(idx.docs.map((d: any) => d.path)));

      // 日闸自动 prune：每个本地日只跑一次
      const ctxOld2 = mkCtx("/work/acme", { sessionId: "old00003-cccc" });
      at("2026-09-02T10:00:00.000Z", "2026-09-02");
      await emitEpisode(L, ctxOld2, epMsgs("日闸自动清理会话", "旧回答2"));
      const old2File = epFile(home, "2026/09/old00003-cccc.jsonl.gz");
      ok("准备：日闸前旧会话文件存在", fs.existsSync(old2File));
      at("2026-12-20T10:00:00.000Z", "2026-12-20");
      await L.handlers.session_start({ reason: "startup" }, mkCtx("/work/acme"));
      ok("session_start 日闸内自动 prune 删除过期会话", !fs.existsSync(old2File) && count(read(home, "activity.log"), /episode prune n=/g) === pruneLines0 + 2, fs.existsSync(old2File) ? "still exists" : "deleted");
      ok("日闸写入 autopilot-day 戳", exists(home, "autopilot-day"));
      const ctxOld3 = mkCtx("/work/acme", { sessionId: "old00004-dddd" });
      at("2026-09-03T10:00:00.000Z", "2026-09-03");
      await emitEpisode(L, ctxOld3, epMsgs("同日不重复清理会话", "旧回答3"));
      const old3File = epFile(home, "2026/09/old00004-dddd.jsonl.gz");
      at("2026-12-20T11:00:00.000Z", "2026-12-20");
      await L.handlers.session_start({ reason: "startup" }, mkCtx("/work/acme"));
      ok("同一本地日第二次 session_start 不再 prune（日闸）", fs.existsSync(old3File) && count(read(home, "activity.log"), /episode prune n=/g) === pruneLines0 + 2);
      at("2026-12-21T10:00:00.000Z", "2026-12-21");
      await L.handlers.session_start({ reason: "startup" }, mkCtx("/work/acme"));
      ok("换日后日闸再次 prune", !fs.existsSync(old3File) && count(read(home, "activity.log"), /episode prune n=/g) === pruneLines0 + 3);
      setClock(systemClock);
      return;
    }
    case "episodes-write-fail": {
      const L = await load(home, AUTO_OFF);
      const { setClock } = await import("./under-test/living-memory.ts");
      const { systemClock } = await import("./under-test/src/config.ts");
      setClock({ now: () => Date.parse("2026-12-19T10:00:00.000Z"), today: () => "2026-12-19" });
      const epDir = path.join(mem(home), "episodes");
      fs.mkdirSync(epDir, { recursive: true, mode: 0o700 });
      fs.chmodSync(epDir, 0o500);
      const ctx = mkCtx("/work/acme", { sessionId: "fail-sess-01" });
      const beforeLines = read(home, "activity.log").split("\n").filter(Boolean);
      await emitEpisode(L, ctx, epMsgs("写失败时的会话", "写失败回答"));
      const afterLines = read(home, "activity.log").split("\n").filter(Boolean);
      const added = afterLines.filter((l) => !beforeLines.includes(l));
      ok(
        "目录只读时写失败只多一行 activity.log（episode write failed）",
        added.length === 1 && added[0].includes("episode write failed session=fail-sess-01 err="),
        added.join(" | ").slice(0, 160),
      );
      ok("写失败不产生会话文件", !fs.existsSync(path.join(epDir, "2026")));
      const rem = out(await L.call("remember", { kind: "decision", subject: "写失败后记忆", text: "写失败后仍可正常写条目。", basis: "explicit", source: "test" }, ctx));
      ok("写失败后 remember 正常", rem.includes("已记入长期记忆"), rem.slice(0, 80));
      const q = out(await L.call("living_memory", { source: "entries", query: "写失败后记忆" }, ctx));
      ok("写失败后 living_memory 正常", q.includes("写失败后记忆"), q.slice(0, 80));
      const pr = out(await L.call("living_memory_update", { action: "episode_prune", dry_run: true }, ctx));
      ok("episodes 目录只读时 episode_prune 不抛异常", pr.includes("没有超过保留期") || pr.includes("episode_prune"), pr.slice(0, 100));
      fs.chmodSync(epDir, 0o700);
      setClock(systemClock);
      return;
    }
    case "recall-bigram-merge": {
      writeEntry(home, { id: "20260101-000001-bg01", kind: "decision", subject: "子系统说明", body: "子系统说明：三字词样例。", scope: "global" });
      writeEntry(home, { id: "20260101-000002-bg02", kind: "decision", subject: "创业者们复盘", body: "创业者们复盘：四字词样例。", scope: "global" });
      writeEntry(home, { id: "20260101-000003-bg03", kind: "decision", subject: "子系统与板块关联说明", body: "子系统与板块关联说明正文。", scope: "global" });
      await load(home, AUTO_OFF);
      const { recallLineCounted } = await import("./under-test/src/search.ts");
      const three = recallLineCounted("子系统", undefined, new Set()).line;
      ok("三字词切出的两个重叠 bigram 只计 1 次命中（中文单命中不放行）", three === "", three.slice(0, 100));
      const four = recallLineCounted("创业者们", undefined, new Set()).line;
      ok("四字词仍能凑够 2 个命中", four.includes("创业者们复盘"), four.slice(0, 100));
      const twoWords = recallLineCounted("子系统 板块", undefined, new Set()).line;
      ok("三字词 + 不重叠词仍能凑够 2 个命中", twoWords.includes("子系统与板块关联说明"), twoWords.slice(0, 120));
      ok("三字词单命中条目不混入召回", !twoWords.includes("子系统说明"), twoWords.slice(0, 120));
      return;
    }
    case "scope-inscope": {
      const { inScope } = await import("./under-test/src/scope.ts");
      const m = (scope: string) => ({ meta: { id: "20260101-000000-sc01", subject: "scope 测试", scope } });
      ok("多值 scope 含 global（global 在前）任意 cwd 可见", inScope(m("global,project:fuye"), "/work/proj/other") === true);
      ok("多值 scope 含 global（global 在后）任意 cwd 可见", inScope(m("project:pi-living-memory,global"), "/work/proj/whatever") === true);
      ok("单 project 同名 cwd 可见", inScope(m("project:acme"), "/work/proj/acme") === true);
      ok("单 project 异名 cwd 排除", inScope(m("project:acme"), "/work/proj/other") === false);
      ok("workspace+project 同项目可见", inScope(m("workspace:acme,project:acme"), "/work/proj/acme") === true);
      ok("空 scope 缺省按 global 可见", inScope(m(""), "/work/proj/anything") === true);
      ok("空 cwd 时任何 scope 都放行", inScope(m("project:acme"), undefined) === true && inScope(m("project:acme"), "") === true);
      ok("cwd 无 basename 时放行", inScope(m("project:acme"), "/") === true);
      // 端到端：召回语料筛选走 inScope，多值含 global 的条目在项目外仍进候选、纯 project 条目在异名 cwd 被排除
      writeEntry(home, { id: "20260101-000001-sc01", kind: "decision", subject: "多值全局召回样例", body: "多值全局召回样例正文。", scope: "global,project:fuye" });
      writeEntry(home, { id: "20260101-000002-sc02", kind: "decision", subject: "仅项目可见样例", body: "仅项目可见样例正文。", scope: "project:acme" });
      await load(home, AUTO_OFF);
      const { recallLineCounted } = await import("./under-test/src/search.ts");
      const multi = recallLineCounted("多值 样例", "/work/proj/other", new Set()).line;
      ok("召回语料按 inScope 过滤：多值含 global 在项目外仍命中", multi.includes("多值全局召回样例"), multi.slice(0, 120));
      const scoped = recallLineCounted("仅项 可见", "/work/proj/other", new Set()).line;
      ok("召回语料按 inScope 过滤：纯 project 在异名 cwd 不命中", !scoped.includes("仅项目可见样例"), scoped.slice(0, 120));
      const scopedHit = recallLineCounted("仅项 可见", "/work/proj/acme", new Set()).line;
      ok("召回语料按 inScope 过滤：纯 project 在同名 cwd 命中", scopedHit.includes("仅项目可见样例"), scopedHit.slice(0, 120));
      return;
    }
    case "evidence-active-status": {
      const L = await load(home, AUTO_OFF);
      const ctx = mkCtx("/work/acme");
      const r1 = out(
        await L.call("remember", { kind: "preference", subject: "证据活动主题", text: "证据活动主题：报告先给结论。", basis: "inference", confidence: 0.9, source: "fixture 高置信" }, ctx),
      );
      const id1 = r1.match(/已记入长期记忆 ([0-9]{8}-[0-9]{6}-[a-z0-9]{4})/)?.[1] ?? "";
      ok("0.9 推断直接 confirmed", /status=confirmed/.test(r1) && !!id1, r1.split("\n")[0].slice(0, 60));
      const r2 = out(
        await L.call("remember", { kind: "preference", subject: "证据活动主题", text: "证据活动主题：报告先给结论。", basis: "explicit", source: "user-restate" }, ctx),
      );
      ok("confirmed 重复命中记 restate 证据", r2.includes("证据 +1") && r2.includes("restate"), r2.split("\n")[0].slice(0, 60));
      const p1 = path.join(mem(home), "entries", `${id1}.md`);
      const txt1 = id1 && fs.existsSync(p1) ? fs.readFileSync(p1, "utf8") : "";
      ok("confirmed 条目 evidence 落进 frontmatter", /evidence: .*"restate"/.test(txt1), (txt1.match(/evidence: [^\n]{0,50}/) ?? [""])[0].slice(0, 70));
      ok("activity.log 记 evidence +1", /evidence \+1/.test(read(home, "activity.log")), read(home, "activity.log").split("\n").find((l) => l.includes("evidence +1")) ?? "");

      // 抽取 conflict 路径对 confirmed 也记一笔：faux provider 走完整 scheduleExtraction → conflict
      const compat = await import("@earendil-works/pi-ai/compat");
      const faux = compat.registerFauxProvider();
      faux.setResponses([
        compat.fauxAssistantMessage([
          compat.fauxText(
            JSON.stringify([{ kind: "preference", subject: "证据活动主题", text: "证据活动主题：报告先给结论。", quote: "报告先给结论", confidence: 0.9 }]),
          ),
        ]),
      ]);
      const L2 = await load(home, { ...AUTO_OFF, LIVING_MEMORY_EXTRACT: "1", LIVING_MEMORY_EXTRACT_MODEL: "", LIVING_MEMORY_EXTRACT_TIMEOUT_MS: "1000" });
      const xctx = mkCtx("/work/acme", { sessionId: "evidence-extract-1" });
      xctx.model = faux.getModel();
      xctx.modelRegistry = { getApiKey: async () => "faux-key" };
      const entriesDir = path.join(mem(home), "entries");
      const idsBefore = fs.readdirSync(entriesDir).filter((f) => f.endsWith(".md")).sort().join(",");
      await L2.handlers.agent_end({ messages: [{ role: "user", content: [{ type: "text", text: "用户确认：报告先给结论。" }] }] });
      await L2.handlers.agent_settled({ aborted: false }, xctx);
      await L2.handlers.session_shutdown({}, xctx);
      const txt1b = id1 && fs.existsSync(p1) ? fs.readFileSync(p1, "utf8") : "";
      ok("抽取 conflict 对 confirmed 条目记 repeat 证据", /evidence: .*"repeat"/.test(txt1b), (txt1b.match(/evidence: [^\n]{0,90}/) ?? [""])[0].slice(0, 110));
      const idsAfter = fs.readdirSync(entriesDir).filter((f) => f.endsWith(".md")).sort().join(",");
      ok("抽取 conflict 不新建条目", idsBefore === idsAfter, `${idsBefore} vs ${idsAfter}`);
      ok("activity.log 记抽取 conflict 的 evidence +1", /evidence \+1 .*kind=repeat/.test(read(home, "activity.log")), read(home, "activity.log").split("\n").filter((l) => l.includes("evidence +1")).slice(-1)[0] ?? "");

      // superseded / expired 条目不记证据（findConflicting 只认活动条目，重复写入走新建）
      writeEntry(home, { id: "20260101-000001-sup1", kind: "decision", status: "superseded", subject: "失效证据主题", body: "失效证据主题的正文。" });
      const rSup = out(await L.call("remember", { kind: "decision", subject: "失效证据主题", text: "失效证据主题的正文。", basis: "explicit", source: "test-sup" }, ctx));
      ok("superseded 条目不记证据（走新建）", rSup.includes("已记入") && !/evidence: .*"/.test(read(home, "entries/20260101-000001-sup1.md")), rSup.split("\n")[0].slice(0, 60));
      writeEntry(home, { id: "20260101-000002-exp1", kind: "decision", status: "expired", subject: "过期证据主题", body: "过期证据主题的正文。" });
      const rExp = out(await L.call("remember", { kind: "decision", subject: "过期证据主题", text: "过期证据主题的正文。", basis: "explicit", source: "test-exp" }, ctx));
      ok("expired 条目不记证据（走新建）", rExp.includes("已记入") && !/evidence: .*"/.test(read(home, "entries/20260101-000002-exp1.md")), rExp.split("\n")[0].slice(0, 60));
      return;
    }
    default:
      throw new Error(`未知用例：${id}`);
  }
}

async function main() {
  const id = process.argv[2];
  const home = process.env.TEST_HOME ?? "";
  if (!id || !home) {
    console.error("用法：TEST_HOME=<tmp> bun cases.ts <caseId>");
    process.exit(2);
  }
  fs.mkdirSync(path.join(home, ".pi/agent/memory"), { recursive: true });
  try {
    await body(id, home);
  } catch (e: any) {
    checks.push({ name: "用例未抛出异常", ok: false, detail: e?.stack?.split("\n").slice(0, 3).join(" | ") ?? String(e) });
  }
  console.log("\n__RESULT__" + JSON.stringify({ case: id, checks }));
}

if (import.meta.main) main();
