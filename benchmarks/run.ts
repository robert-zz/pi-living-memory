/**
 * 真实召回基准（roadmap v0.2.x 第 1 项）：只评检索，不做答案判定。
 * 口径：questions.jsonl 的 gold 是期望命中的条目 id；absent 类 gold=[]，严格判空才算拒答正确。
 *
 * 只读保证：先把库快照到临时 HOME 的 .pi/agent/memory，再加载扩展源码（STORE 在模块加载期按 HOME 定死）；
 * store 的索引自愈/缓存落盘只发生在快照里，原库零写入。--memory 只是换快照来源。
 *
 * 用法：
 *   bun benchmarks/run.ts                                  # 默认库 + 读 baseline.json 做发布前门禁
 *   bun benchmarks/run.ts --memory /tmp/memcopy            # 指定库副本
 *   bun benchmarks/run.ts --update-baseline                 # 写入 benchmarks/baseline.json（不跑门禁）
 *   bun benchmarks/run.ts --extract                        # 抽取决策回放（不联网、报告型、无门禁）
 *   bun benchmarks/run.ts --episodes                       # 情景记忆回放（临时 HOME 夹具，不联网、报告型、无门禁）
 *   bun benchmarks/run.ts --extract-live                   # 只打印说明，模型侧漂移需人工录制回包
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import * as zlib from "node:zlib";

import type { EntryIndex } from "../extensions/src/manifest";
import type {
  ExtractionCandidate,
  ExtractionDecision,
  ExtractionGateMode,
  ExtractionGateReason,
  ExtractionGateResult,
  NormalizedExtraction,
  ParsedExtraction,
} from "../extensions/src/extract";

/** 用 CJS 引用拿 node:os：静态 import 会把命名空间缓存住，homedir 补丁就传不进 paths.ts */
const nodeOs = createRequire(import.meta.url)("node:os") as { homedir: () => string; tmpdir: () => string };

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.dirname(HERE);
const QUESTIONS_FILE = path.join(HERE, "questions.jsonl");
const BASELINE_FILE = path.join(HERE, "baseline.json");
const EXTRACT_GOLD_FILE = path.join(HERE, "extract-gold.jsonl");
const EPISODES_GOLD_FILE = path.join(HERE, "episodes-gold.jsonl");
const EXTRACT_FAMILIES = ["clean", "self-ref", "duplicate", "over-quota", "invalid-field", "parse-failure", "conflict-with-existing", "gate-unverified", "gate-noise"] as const;
/** 默认库：在改 HOME 之前取，之后的 os.homedir() 指向临时快照 */
const DEFAULT_MEMORY = path.join(nodeOs.homedir(), ".pi", "agent", "memory");

const K3 = 3;
const K5 = 5;
const MIN_RECALL3 = 0.4;
const MIN_REFUSAL = 0.5;
const GATE_RELATIVE_DROP = 0.05;
/** 拒答门槛口径 A：不低于基线 −5pp（无基线时回落绝对值 MIN_REFUSAL） */
const GATE_REFUSAL_DROP = 0.05;
const CATS = ["exact", "state", "history", "neg", "scope", "absent"] as const;

type Question = { id: string; q: string; cat: string; scope: string | null; gold: string[] };
type Hit = { id: string; subject: string; title: string; score: number };
type CatStat = { n: number; recall3: number; recall5: number; mrr3: number; absent: number; refused: number };
type Metrics = {
  questions: number;
  processed: number;
  goldQuestions: number;
  absentQuestions: number;
  recall3: number;
  recall5: number;
  mrr3: number;
  refusal: number;
  latencyMs: number[];
  briefChars: number[];
  byCat: Record<string, CatStat>;
  absentMisses: Array<{ id: string; hits: string[] }>;
  errors: string[];
};
type Baseline = {
  generated_at: string;
  git_head: string;
  /** Recall 候选条目数（status ∈ RECALL_STATUS 的索引行），不是 index 全行 */
  entry_count: number;
  question_count: number;
  recall_at_3: number;
  recall_at_5: number;
  mrr_at_3: number;
  refusal_accuracy: number;
  brief_chars_mean: number;
};

function usage(): string {
  return [
    "用法：bun benchmarks/run.ts [--memory <dir>] [--baseline <path>] [--update-baseline]",
    "      bun benchmarks/run.ts --extract [--memory <dir>]",
    "      bun benchmarks/run.ts --episodes",
    "      bun benchmarks/run.ts --extract-live",
    "  --memory <dir>      用指定记忆库副本做快照（默认 ~/.pi/agent/memory）",
    "  --baseline <path>   门禁基线文件（默认 benchmarks/baseline.json；负向测试用）",
    "  --update-baseline   把本次指标写入 benchmarks/baseline.json，不跑门禁",
    "  --extract           跑抽取决策回放（不联网、报告型指标、不进发布门禁）",
    "  --episodes          跑情景记忆回放（临时 HOME 写入脱敏夹具后调用 searchEpisodes；报告型、不进发布门禁）",
    "  --extract-live      只打印说明：模型侧漂移需在 pi 会话内录制回包后人工核对",
  ].join("\n");
}

function parseArgs(argv: string[]): { memory: string; baseline: string; updateBaseline: boolean; extract: boolean; episodes: boolean; extractLive: boolean } {
  let memory: string | null = null;
  let baseline: string | null = null;
  let updateBaseline = false;
  let extract = false;
  let episodes = false;
  let extractLive = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--memory") {
      const v = argv[++i];
      if (!v) throw new Error("--memory 需要一个目录参数");
      memory = path.resolve(v);
    } else if (a.startsWith("--memory=")) {
      memory = path.resolve(a.slice("--memory=".length));
    } else if (a === "--baseline") {
      const v = argv[++i];
      if (!v) throw new Error("--baseline 需要一个文件参数");
      baseline = path.resolve(v);
    } else if (a.startsWith("--baseline=")) {
      baseline = path.resolve(a.slice("--baseline=".length));
    } else if (a === "--update-baseline") {
      updateBaseline = true;
    } else if (a === "--extract") {
      extract = true;
    } else if (a === "--episodes") {
      episodes = true;
    } else if (a === "--extract-live") {
      extractLive = true;
    } else if (a === "--help" || a === "-h") {
      console.log(usage());
      process.exit(0);
    } else {
      throw new Error(`未知参数：${a}\n${usage()}`);
    }
  }
  return { memory: memory ?? DEFAULT_MEMORY, baseline: baseline ?? BASELINE_FILE, updateBaseline, extract, episodes, extractLive };
}

function loadQuestions(file: string): Question[] {
  if (!fs.existsSync(file)) throw new Error(`问题文件不存在：${file}`);
  const lines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const ids = new Set<string>();
  const out: Question[] = [];
  lines.forEach((line, i) => {
    let row: any;
    try {
      row = JSON.parse(line);
    } catch (e) {
      throw new Error(`${file}:${i + 1} JSON 解析失败：${(e as Error).message}`);
    }
    const id = String(row?.id ?? "");
    const q = String(row?.q ?? "");
    const cat = String(row?.cat ?? "");
    const scope = row?.scope == null ? null : String(row.scope);
    const gold = Array.isArray(row?.gold) ? row.gold.map(String) : [];
    if (!id || !q) throw new Error(`${file}:${i + 1} 缺 id 或 q`);
    if (!CATS.includes(cat as (typeof CATS)[number])) throw new Error(`${file}:${i + 1}（${id}）未知 cat：${cat}`);
    if (scope !== null && !/^(project|workspace):[^\s,]+$/.test(scope))
      throw new Error(`${file}:${i + 1}（${id}）scope 不合法：${scope}`);
    if (cat === "absent" && gold.length) throw new Error(`${file}:${i + 1}（${id}）absent 类的 gold 必须为空`);
    if (cat !== "absent" && !gold.length) throw new Error(`${file}:${i + 1}（${id}）非 absent 类必须有 gold`);
    if (ids.has(id)) throw new Error(`${file}:${i + 1}（${id}）id 重复`);
    ids.add(id);
    out.push({ id, q, cat, scope, gold });
  });
  return out;
}

/** 把库复制到临时 HOME：复制而非原地跑，给 store 的自愈写盘一个一次性落点 */
function snapshotMemory(memoryDir: string): { home: string; origin: string } {
  if (!fs.existsSync(memoryDir)) throw new Error(`记忆库不存在：${memoryDir}`);
  if (!fs.existsSync(path.join(memoryDir, "entries"))) throw new Error(`记忆库缺少 entries/：${memoryDir}`);
  const home = fs.mkdtempSync(path.join(nodeOs.tmpdir(), "lm-bench-home-"));
  const target = path.join(home, ".pi", "agent", "memory");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(memoryDir, target, { recursive: true, preserveTimestamps: true });
  return { home, origin: memoryDir };
}

/**
 * Bun 在进程启动时缓存 os.homedir()：只改 process.env.HOME 不会让 paths.ts 的 STORE 换目录，
 * --memory 会被静默忽略、回放仍读写真库。快照隔离必须同时替换 homedir()，跑完再还原。
 * 只影响本基准进程；扩展源码不感知这个补丁。
 */
function useSnapshotHome(home: string): () => void {
  const original = nodeOs.homedir;
  nodeOs.homedir = () => home;
  return () => {
    nodeOs.homedir = original;
  };
}

/** 问题里的 scope 是「期望的检索 scope」：用同名 basename 的假 cwd 走 inScope（global 条目照常可见） */
function cwdFor(scope: string | null): string | undefined {
  if (!scope) return undefined;
  return path.join("/bench", scope.split(":").slice(1).join(":"));
}

function coverage(gold: string[], hits: Hit[]): number {
  return gold.filter((id) => hits.some((h) => h.id === id)).length / gold.length;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/** /proc/self/io 的 rchar：Linux 才有；其它平台返回 null 并按 n/a 打印 */
function readRchar(): number | null {
  try {
    const txt = fs.readFileSync("/proc/self/io", "utf8");
    const m = txt.match(/^rchar:\s*(\d+)/m);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

function gitHead(): string {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 ? String(r.stdout).trim() || "unknown" : "unknown";
}

function fmt(n: number): string {
  return n.toFixed(4);
}

/** 闸指标百分比：分母 0 时打 n/a，不伪造 0% */
function pct(num: number, den: number): string {
  return den ? `${((num / den) * 100).toFixed(1)}%` : "n/a";
}

function printReport(
  m: Metrics,
  ctx: { origin: string; indexCount: number; liveCount: number; candidateCount: number; rcharBytes: number | null },
) {
  const p50 = percentile(m.latencyMs, 0.5);
  const p95 = percentile(m.latencyMs, 0.95);
  const charsTotal = m.briefChars.reduce((s, n) => s + n, 0);
  const charsMean = m.questions ? charsTotal / m.questions : 0;
  console.log("\n=== pi-living-memory 召回基准 ===");
  console.log(
    `记忆库：${ctx.origin}（index ${ctx.indexCount} / 非 superseded ${ctx.liveCount} / 候选 ${ctx.candidateCount}） · 题目 ${m.questions} · 有 gold ${m.goldQuestions} · absent ${m.absentQuestions}`,
  );
  console.log("");
  console.log("指标");
  console.log(`  Recall@3        ${fmt(m.recall3)}（${m.goldQuestions} 题宏平均）`);
  console.log(`  Recall@5        ${fmt(m.recall5)}`);
  console.log(`  MRR@3           ${fmt(m.mrr3)}`);
  console.log(`  拒答准确率       ${fmt(m.refusal)}（${Math.round(m.refusal * m.absentQuestions)}/${m.absentQuestions}，absent 严格判空）`);
  console.log(`  检索耗时 p50/p95 ${p50.toFixed(2)} / ${p95.toFixed(2)} ms（每题 scope 过滤 + rankRecall(k=5)）`);
  console.log(
    `  读盘字节        ${
      ctx.rcharBytes === null
        ? "n/a（非 Linux 或无 /proc/self/io）"
        : `${ctx.rcharBytes} B（评估阶段 /proc/self/io rchar 前后差）`
    }`,
  );
  console.log(`  注入字符        总 ${charsTotal} / 均 ${charsMean.toFixed(1)}（buildBrief(undefined, q).length）`);
  console.log("");
  console.log("按 cat");
  console.log("  cat       n   Recall@3  Recall@5  MRR@3    拒答");
  for (const c of CATS) {
    const s = m.byCat[c];
    if (!s) continue;
    if (c === "absent") {
      console.log(`  ${c.padEnd(8)} ${String(s.n).padStart(3)}   ${"—".padEnd(9)} ${"—".padEnd(9)} ${"—".padEnd(8)} ${fmt(s.refused / Math.max(1, s.absent))}（${s.refused}/${s.absent}）`);
    } else {
      console.log(
        `  ${c.padEnd(8)} ${String(s.n).padStart(3)}   ${fmt(s.recall3 / s.n).padEnd(9)} ${fmt(s.recall5 / s.n).padEnd(9)} ${fmt(s.mrr3 / s.n).padEnd(8)} —`,
      );
    }
  }
  if (m.absentMisses.length) {
    console.log("");
    console.log("absent 未判空（诊断，不改 DF 门槛）：");
    for (const miss of m.absentMisses) console.log(`  ${miss.id} → ${miss.hits.join(", ")}`);
  }
  if (m.errors.length) {
    console.log("");
    console.log("运行异常：");
    for (const e of m.errors) console.log(`  ${e}`);
  }
}

/**
 * 拒答门槛口径 A（2026-11-24 用户选 A）：有基线时「不低于基线 −5pp」，基线缺失（或旧基线无该字段）时回落绝对值 ≥0.50。
 * 用相对口径是因为库增长时 absent 题越来越难自然判空，绝对值会在没有退化的情况下假阻断。
 */
function refusalGate(baseline: Baseline | null): { min: number; label: string } {
  if (baseline && Number.isFinite(baseline.refusal_accuracy))
    return {
      min: baseline.refusal_accuracy - GATE_REFUSAL_DROP,
      label: `≥${(baseline.refusal_accuracy - GATE_REFUSAL_DROP).toFixed(4)}（基线 ${baseline.refusal_accuracy.toFixed(4)} −${(GATE_REFUSAL_DROP * 100).toFixed(0)}pp）`,
    };
  return { min: MIN_REFUSAL, label: `≥${MIN_REFUSAL.toFixed(4)}（无基线，绝对值）` };
}

function refusalPass(m: Metrics, gate: { min: number }): boolean {
  return m.absentQuestions > 0 && m.refusal >= gate.min;
}

function printSelfCheck(m: Metrics, baseline: Baseline | null): boolean {
  const gate = refusalGate(baseline);
  const checks = [
    { name: `Recall@3 ≥ ${MIN_RECALL3.toFixed(2)}`, ok: m.recall3 >= MIN_RECALL3, detail: `实际 ${fmt(m.recall3)}` },
    {
      name: `absent 判空率 ${gate.label}`,
      ok: refusalPass(m, gate),
      detail: `实际 ${fmt(m.refusal)}（${Math.round(m.refusal * m.absentQuestions)}/${m.absentQuestions}）`,
    },
    {
      name: `${m.questions} 题全部跑完无异常`,
      ok: m.errors.length === 0 && m.processed === m.questions,
      detail: `跑完 ${m.processed}/${m.questions}，异常 ${m.errors.length}`,
    },
  ];
  console.log("\n=== 自检 ===");
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}（${c.detail}）`);
  return checks.every((c) => c.ok);
}

function readBaseline(file: string): Baseline | null {
  if (!fs.existsSync(file)) return null;
  let raw: any;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`baseline.json 无法解析（${(e as Error).message}）；修复或删除后重跑`);
  }
  if (!Number.isFinite(Number(raw?.recall_at_3))) throw new Error(`${file} 缺 recall_at_3；用 --update-baseline 重新生成`);
  return {
    generated_at: String(raw.generated_at ?? ""),
    git_head: String(raw.git_head ?? "unknown"),
    entry_count: Number(raw.entry_count ?? 0),
    question_count: Number(raw.question_count ?? 0),
    recall_at_3: Number(raw.recall_at_3),
    recall_at_5: Number(raw.recall_at_5 ?? 0),
    mrr_at_3: Number(raw.mrr_at_3 ?? 0),
    // 旧基线可能没这个字段：留 NaN，让拒答门槛回落到绝对值（不能白送 −5pp）
    refusal_accuracy: raw.refusal_accuracy == null ? Number.NaN : Number(raw.refusal_accuracy),
    brief_chars_mean: Number(raw.brief_chars_mean ?? 0),
  };
}


// ---------- 抽取决策回放（--extract）：只测 解析 → 归一 → 冲突分流 这一层，不联网 ----------

const EXTRACT_FIELDS = ["accepted", "self_ref", "duplicate", "invalid", "conflicts", "auto_fact"] as const;
type ExtractField = (typeof EXTRACT_FIELDS)[number];

const EXTRACT_GATE_EXPECTS = ["pass", "unverified", "noise"] as const;
type ExtractGateExpect = (typeof EXTRACT_GATE_EXPECTS)[number];

type ExtractGoldCase = {
  id: string;
  family: string;
  text: string;
  model_out: string;
  existing_hint: string | null;
  expect: {
    accepted: Array<{ kind: string; subject: string }>;
    counts: { self_ref: number; duplicate: number; invalid: number };
    conflicts: number;
    auto_fact: number;
    /** 闸回放期望：pass=路径 A 的 create 必须放行；unverified/noise=实际 gatedReasons 必须含该原因 */
    gate: ExtractGateExpect;
  };
};

/** 路径 B 的闸后口径：candidatesBefore 是 normalize 后进入闸的候选数（≠ 模型原始条目数） */
type ExtractGateStats = {
  candidatesBefore: number;
  accepted: number;
  gated: number;
  gatedReasons: Record<ExtractionGateReason, number>;
};

/** 只收录被闸用例：droppedAccepted 是路径 A 本会 create、但因闸被拦下的候选（按候选对象引用匹配，同 kind/subject 不同 body 不误计） */
type ExtractGateDelta = {
  id: string;
  gatedReasons: ExtractionGateReason[];
  droppedAccepted: Array<{ kind: string; subject: string }>;
  keptAcceptedBefore: number;
  keptAcceptedAfter: number;
};

type ExtractObserved = {
  accepted: Array<{ kind: string; subject: string }>;
  counts: { self_ref: number; duplicate: number; invalid: number };
  conflicts: number;
  auto_fact: number;
  creates: number;
  modelCandidates: number;
  parseFailed: boolean;
  parseCode: "empty-response" | "no-json" | "parse-failed" | null;
  skipped: Array<{ reason: string; kind: string; subject: string }>;
  decisions: Array<{ kind: string; subject: string; verdict: "create" | "conflict" }>;
  afterGate: ExtractGateStats;
};

/** 回放依赖四条纯函数；类型从 extract.ts 取，避免把函数签名抄成 Function */
type ExtractPure = {
  parseExtractionOutput(out: string): ParsedExtraction;
  normalizeExtractionItems(value: unknown): NormalizedExtraction;
  applyExtractionGate(candidates: ExtractionCandidate[], userText: string, mode: ExtractionGateMode): ExtractionGateResult;
  decideExtractionBatch(
    candidates: ExtractionCandidate[],
    findConflicting: (kind: string, subject: string, body: string) => boolean,
  ): ExtractionDecision[];
};

type ExtractCaseResult = {
  gold: ExtractGoldCase;
  observed: ExtractObserved;
  mismatches: string[];
  fieldHits: Record<ExtractField, boolean>;
  gateDelta: ExtractGateDelta | null;
  elapsedMs: number;
};

/** 抽取值是 JSONL，不是数组包：逐行校验结构，坏行带 文件:行号 直接报错 */
export function loadExtractGold(file: string): ExtractGoldCase[] {
  if (!fs.existsSync(file)) throw new Error(`抽取夹具不存在：${file}`);
  const lines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const ids = new Set<string>();
  return lines.map((line, i) => {
    let row: any;
    try {
      row = JSON.parse(line);
    } catch (e) {
      throw new Error(`${file}:${i + 1} JSON 解析失败：${(e as Error).message}`);
    }
    const id = String(row?.id ?? "");
    if (!id) throw new Error(`${file}:${i + 1} 缺 id`);
    if (ids.has(id)) throw new Error(`${file}:${i + 1}（${id}）id 重复`);
    ids.add(id);
    const family = String(row?.family ?? "");
    if (!(EXTRACT_FAMILIES as readonly string[]).includes(family))
      throw new Error(`${file}:${i + 1}（${id}）未知 family：${family}`);
    const text = String(row?.text ?? "");
    if (!text) throw new Error(`${file}:${i + 1}（${id}）text 不能为空`);
    if (typeof row?.model_out !== "string") throw new Error(`${file}:${i + 1}（${id}）model_out 必须是字符串`);
    const existing_hint = row?.existing_hint == null ? null : String(row.existing_hint);
    const rawExpect = row?.expect;
    if (!rawExpect || !Array.isArray(rawExpect.accepted)) throw new Error(`${file}:${i + 1}（${id}）expect.accepted 必须是数组`);
    const accepted = rawExpect.accepted.map((x: any) => ({ kind: String(x?.kind ?? ""), subject: String(x?.subject ?? "") }));
    if (accepted.some((x: { kind: string; subject: string }) => !x.kind || !x.subject))
      throw new Error(`${file}:${i + 1}（${id}）expect.accepted 每项都要有 kind/subject`);
    const counts = {
      self_ref: Number(rawExpect?.counts?.self_ref),
      duplicate: Number(rawExpect?.counts?.duplicate),
      invalid: Number(rawExpect?.counts?.invalid),
    };
    if (!Object.values(counts).every((n) => Number.isInteger(n) && n >= 0))
      throw new Error(`${file}:${i + 1}（${id}）expect.counts 必须是非负整数`);
    const conflicts = Number(rawExpect?.conflicts);
    const auto_fact = Number(rawExpect?.auto_fact);
    if (!Number.isInteger(conflicts) || conflicts < 0 || !Number.isInteger(auto_fact) || auto_fact < 0)
      throw new Error(`${file}:${i + 1}（${id}）expect.conflicts / auto_fact 必须是非负整数`);
    const rawGate = rawExpect?.gate;
    if (typeof rawGate !== "string" || !(EXTRACT_GATE_EXPECTS as readonly string[]).includes(rawGate))
      throw new Error(`${file}:${i + 1}（${id}）expect.gate 缺失或非法（${String(rawGate)}）；允许 ${EXTRACT_GATE_EXPECTS.join(" / ")}`);
    const gate = rawGate as ExtractGateExpect;
    return { id, family, text, model_out: row.model_out, existing_hint, expect: { accepted, counts, conflicts, auto_fact, gate } };
  });
}

const acceptedKey = (p: { kind: string; subject: string }) => `${p.kind}/${p.subject}`;
const sortedAccepted = (list: Array<{ kind: string; subject: string }>) => list.map(acceptedKey).sort();
const sameAccepted = (a: Array<{ kind: string; subject: string }>, b: Array<{ kind: string; subject: string }>) =>
  JSON.stringify(sortedAccepted(a)) === JSON.stringify(sortedAccepted(b));
const fmtAccepted = (list: Array<{ kind: string; subject: string }>) =>
  list.length ? `[${sortedAccepted(list).join(", ")}]` : "[]";

/** 只跑 解析 → 归一 → 决策 三段纯函数；findConflicting 注入快照库的只读查询 */
function runExtractCase(
  gold: ExtractGoldCase,
  entryStore: { findConflicting(kind: string, subject: string, body: string): unknown },
  extractMod: ExtractPure,
  autoFactable: (kind: string, conf: number, impact?: string) => boolean,
): ExtractCaseResult {
  const t0 = performance.now();
  const observed: ExtractObserved = {
    accepted: [],
    counts: { self_ref: 0, duplicate: 0, invalid: 0 },
    conflicts: 0,
    auto_fact: 0,
    creates: 0,
    modelCandidates: 0,
    parseFailed: false,
    parseCode: null,
    skipped: [],
    decisions: [],
    afterGate: { candidatesBefore: 0, accepted: 0, gated: 0, gatedReasons: { unverified: 0, noise: 0 } },
  };
  let gateDelta: ExtractGateDelta | null = null;
  const parsed = extractMod.parseExtractionOutput(gold.model_out);
  if (!parsed.ok) {
    observed.parseFailed = true;
    observed.parseCode = parsed.code;
  } else {
    observed.modelCandidates = Array.isArray(parsed.value) ? parsed.value.length : 0;
    const normalized = extractMod.normalizeExtractionItems(parsed.value);
    observed.skipped = normalized.skipped;
    for (const s of normalized.skipped) {
      if (s.reason === "self-ref") observed.counts.self_ref++;
      else if (s.reason === "duplicate") observed.counts.duplicate++;
      else observed.counts.invalid++;
    }
    // 路径 B 的闸在 normalize 之后、decide 之前回放；userText 用金标 text（脱敏用户原话）
    const gate = extractMod.applyExtractionGate(normalized.candidates, gold.text, "enforce");
    const gatedReasons: Record<ExtractionGateReason, number> = { unverified: 0, noise: 0 };
    for (const hit of gate.gated) gatedReasons[hit.reason]++;
    observed.afterGate = {
      candidatesBefore: normalized.candidates.length,
      accepted: gate.accepted.length,
      gated: gate.gated.length,
      gatedReasons,
    };
    // 路径 A（金标校验的唯一口径）：normalize → decide，不被闸改判
    const decisions = extractMod.decideExtractionBatch(
      normalized.candidates,
      (kind: string, subject: string, body: string) => entryStore.findConflicting(kind, subject, body) !== null,
    );
    for (const d of decisions) {
      observed.decisions.push({ kind: d.candidate.kind, subject: d.candidate.subject, verdict: d.verdict });
      if (d.verdict === "conflict") {
        observed.conflicts++;
        continue;
      }
      observed.creates++;
      observed.accepted.push({ kind: d.candidate.kind, subject: d.candidate.subject });
      if (autoFactable(d.candidate.kind, d.candidate.confidence, "advice-only")) observed.auto_fact++;
    }
    // 路径 B（仅报告）：闸后 accepted 再走 decide，用来量出闸实际改变了哪些 create
    const afterGateDecisions = extractMod.decideExtractionBatch(
      gate.accepted,
      (kind: string, subject: string, body: string) => entryStore.findConflicting(kind, subject, body) !== null,
    );
    const keptAcceptedAfter = afterGateDecisions.filter((d) => d.verdict === "create").length;
    if (gate.gated.length > 0) {
      // 用候选对象引用匹配：同批同 kind/subject 不同 body 的并存候选不会互相误计
      const gatedCandidates = new Set(gate.gated.map((hit) => hit.candidate));
      gateDelta = {
        id: gold.id,
        gatedReasons: gate.gated.map((hit) => hit.reason),
        droppedAccepted: decisions
          .filter((d) => d.verdict === "create" && gatedCandidates.has(d.candidate))
          .map((d) => ({ kind: d.candidate.kind, subject: d.candidate.subject })),
        keptAcceptedBefore: observed.accepted.length,
        keptAcceptedAfter,
      };
    }
  }
  const elapsedMs = performance.now() - t0;

  const fieldHits: Record<ExtractField, boolean> = {
    accepted: sameAccepted(gold.expect.accepted, observed.accepted),
    self_ref: observed.counts.self_ref === gold.expect.counts.self_ref,
    duplicate: observed.counts.duplicate === gold.expect.counts.duplicate,
    invalid: observed.counts.invalid === gold.expect.counts.invalid,
    conflicts: observed.conflicts === gold.expect.conflicts,
    auto_fact: observed.auto_fact === gold.expect.auto_fact,
  };
  const mismatches: string[] = [];
  if (!fieldHits.accepted) mismatches.push(`accepted 期望 ${fmtAccepted(gold.expect.accepted)} / 实际 ${fmtAccepted(observed.accepted)}`);
  if (!fieldHits.self_ref) mismatches.push(`self_ref 期望 ${gold.expect.counts.self_ref} / 实际 ${observed.counts.self_ref}`);
  if (!fieldHits.duplicate) mismatches.push(`duplicate 期望 ${gold.expect.counts.duplicate} / 实际 ${observed.counts.duplicate}`);
  if (!fieldHits.invalid) mismatches.push(`invalid 期望 ${gold.expect.counts.invalid} / 实际 ${observed.counts.invalid}`);
  if (!fieldHits.conflicts) mismatches.push(`conflicts 期望 ${gold.expect.conflicts} / 实际 ${observed.conflicts}`);
  if (!fieldHits.auto_fact) mismatches.push(`auto_fact 期望 ${gold.expect.auto_fact} / 实际 ${observed.auto_fact}`);
  return { gold, observed, mismatches, fieldHits, gateDelta, elapsedMs };
}

/** 失败时的定位提示：字段 → 哪条纯函数/哪道闸门 */
function locateExtractField(field: ExtractField): string {
  switch (field) {
    case "accepted":
      return "先看下方 skip 实况（normalizeExtractionItems 的字段/自指/重复/配额闸门），再看 conflict 分流（decideExtractionBatch）";
    case "self_ref":
      return "normalizeExtractionItems → isPluginInternal(subject)";
    case "duplicate":
      return "normalizeExtractionItems → 同批 kind+subject+body 精确比对";
    case "invalid":
      return "normalizeExtractionItems → KINDS / subject / body 闸门";
    case "conflicts":
      return "decideExtractionBatch → entryStore.findConflicting（核对 existing_hint）";
    case "auto_fact":
      return 'autoFactable(kind, confidence, "advice-only")（默认门槛 0.85；relation 不自动转事实）';
  }
}

/** 闸回放两项指标的纯函数输入：pass 案的 gated 是全部被闸条数；非 pass 案的 gated 只传命中期望 reason 的条数 */
export type GateReplayCase = {
  gate: ExtractGateExpect;
  creates: number;
  keptAcceptedBefore: number;
  keptAcceptedAfter: number;
  gated: number;
  candidates: number;
};

export type GateReplayStats = {
  miskilled: number;
  passCreates: number;
  gateExpectMisses: number;
  gateExpectCases: number;
  passGated: number;
  passCandidates: number;
};

/**
 * 误杀率只算 expect.gate=pass 的案：分子按 create 条数差（keptAcceptedBefore - keptAcceptedAfter），
 * 避免同 kind/subject 重复 key 高估；非 pass 案是故意让闸拦下的对照组，只计「期望 reason 是否命中」。
 */
export function gateReplayStats(cases: GateReplayCase[]): GateReplayStats {
  const stats: GateReplayStats = {
    miskilled: 0,
    passCreates: 0,
    gateExpectMisses: 0,
    gateExpectCases: 0,
    passGated: 0,
    passCandidates: 0,
  };
  for (const c of cases) {
    if (c.gate === "pass") {
      stats.passCreates += c.creates;
      stats.miskilled += c.keptAcceptedBefore - c.keptAcceptedAfter;
      stats.passGated += c.gated;
      stats.passCandidates += c.candidates;
    } else {
      stats.gateExpectCases++;
      if (c.gated === 0) stats.gateExpectMisses++;
    }
  }
  return stats;
}

/** 墙钟分档：各项指标要能连跑两次逐字相同，精确毫秒只放在指标段外的参考行 */
function latencyBucket(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms/案";
  if (ms < 1) return "<1 ms/案";
  if (ms < 10) return "<10 ms/案";
  if (ms < 100) return "<100 ms/案";
  return "≥100 ms/案";
}

function printExtractReport(
  results: ExtractCaseResult[],
  ctx: { origin: string; entryCount: number; hintTotal: number; hintFound: number; hintMissing: string[] },
) {
  const n = results.length;
  const fullHits = results.filter((r) => r.mismatches.length === 0).length;
  const fieldHits = EXTRACT_FIELDS.reduce(
    (acc, f) => {
      acc[f] = results.filter((r) => r.fieldHits[f]).length;
      return acc;
    },
    {} as Record<ExtractField, number>,
  );
  const parseFailures = results.filter((r) => r.observed.parseFailed).length;
  const parseCodes = ["empty-response", "no-json", "parse-failed"].map(
    (code) => `${code} ${results.filter((r) => r.observed.parseCode === code).length}`,
  );
  const modelCandidates = results.reduce((s, r) => s + r.observed.modelCandidates, 0);
  const selfRefs = results.reduce((s, r) => s + r.observed.counts.self_ref, 0);
  const duplicates = results.reduce((s, r) => s + r.observed.counts.duplicate, 0);
  const creates = results.reduce((s, r) => s + r.observed.creates, 0);
  const autoFacts = results.reduce((s, r) => s + r.observed.auto_fact, 0);
  const totalMs = results.reduce((s, r) => s + r.elapsedMs, 0);
  const meanMs = n ? totalMs / n : 0;
  const gateBefore = results.reduce((s, r) => s + r.observed.afterGate.candidatesBefore, 0);
  const gateGated = results.reduce((s, r) => s + r.observed.afterGate.gated, 0);
  const gateUnverified = results.reduce((s, r) => s + r.observed.afterGate.gatedReasons.unverified, 0);
  const gateNoise = results.reduce((s, r) => s + r.observed.afterGate.gatedReasons.noise, 0);
  const gateAccepted = results.reduce((s, r) => s + r.observed.afterGate.accepted, 0);
  const gatedCases = results.filter((r) => r.observed.afterGate.gated > 0);
  const deltaCases = results.filter((r) => (r.gateDelta?.droppedAccepted.length ?? 0) > 0);
  const droppedCount = results.reduce((s, r) => s + (r.gateDelta?.droppedAccepted.length ?? 0), 0);
  // 两项闸指标只在这里组装输入，算术交给 gateReplayStats（tests 里直接锁口径）
  const gateReplay = gateReplayStats(
    results.map((r) => ({
      gate: r.gold.expect.gate,
      creates: r.observed.creates,
      keptAcceptedBefore: r.gateDelta?.keptAcceptedBefore ?? 0,
      keptAcceptedAfter: r.gateDelta?.keptAcceptedAfter ?? 0,
      // non-pass 案按 reason 级判定：只数命中期望 reason 的条数；pass 案数全部被闸条数
      gated: r.gold.expect.gate === "pass" ? r.observed.afterGate.gated : r.observed.afterGate.gatedReasons[r.gold.expect.gate],
      candidates: r.observed.afterGate.candidatesBefore,
    })),
  );

  console.log("\n=== pi-living-memory 抽取决策回放 ===");
  console.log(`fixtures：${path.relative(ROOT, EXTRACT_GOLD_FILE)} · ${n} 案（${EXTRACT_FAMILIES.length} 类） · 记忆库：${ctx.origin}（快照条目 ${ctx.entryCount}）`);
  console.log("口径：录制回放，不联网；model_out 为固化录制样本，非本轮模型调用。报告型指标，不进发布门禁。");
  console.log(`existing_hint：${ctx.hintFound}/${ctx.hintTotal} 命中快照库${ctx.hintMissing.length ? `（缺失：${ctx.hintMissing.join(", ")}）` : ""}`);
  console.log("");
  console.log("指标");
  console.log(`  决策准确率       ${fmt(n ? fullHits / n : 0)}（${fullHits}/${n} 逐案全字段命中）`);
  console.log(`  字段级           ${EXTRACT_FIELDS.map((f) => `${f} ${fmt(n ? fieldHits[f] / n : 0)}`).join(" · ")}`);
  console.log(`  解析失败率       ${fmt(n ? parseFailures / n : 0)}（${parseFailures}/${n}）`);
  console.log(`  解析失败构成     ${parseCodes.join(" · ")}（三种解析分支的案数）`);
  console.log(`  自指噪声率       ${fmt(modelCandidates ? selfRefs / modelCandidates : 0)}（${selfRefs}/${modelCandidates} 个模型候选）`);
  console.log(`  重复率           ${fmt(modelCandidates ? duplicates / modelCandidates : 0)}（${duplicates}/${modelCandidates}）`);
  console.log(`  待确认占比       ${fmt(creates ? (creates - autoFacts) / creates : 0)}（${creates - autoFacts}/${creates} 条 create 未达 auto-fact）`);
  console.log(`  平均耗时         ${latencyBucket(meanMs)}（分档口径，保证指标可逐字复现）`);

  console.log("\n按 family");
  console.log("  family                  n   全字段命中  解析失败");
  for (const f of EXTRACT_FAMILIES) {
    const rows = results.filter((r) => r.gold.family === f);
    if (!rows.length) continue;
    const ok = rows.filter((r) => r.mismatches.length === 0).length;
    const pf = rows.filter((r) => r.observed.parseFailed).length;
    console.log(`  ${f.padEnd(22)} ${String(rows.length).padStart(3)}   ${String(ok).padStart(3)}/${rows.length}       ${pf}`);
  }

  console.log(
    `\n墙钟参考（非指标）：总 ${totalMs.toFixed(2)} ms / ${n} 案 = ${meanMs.toFixed(3)} ms/案（每次运行会浮动，不参与确定性对比）`,
  );

  console.log("\n=== 闸效果（enforce 回放） ===");
  console.log(
    `cases=${n} · 闸前候选 ${gateBefore} · 被闸 ${gateGated}（unverified ${gateUnverified} · noise ${gateNoise}） · 闸后 accepted ${gateAccepted}`,
  );
  console.log(`闸改变结果 ${deltaCases.length} 案 · droppedAccepted ${droppedCount} 条（路径 A 本会 create、被闸拦下）`);
  console.log(
    `${gateReplay.miskilled > 0 ? "GATE MISKILL" : "PASS"} 误杀 ${gateReplay.miskilled}/${gateReplay.passCreates}（${pct(gateReplay.miskilled, gateReplay.passCreates)}）`,
  );
  console.log(
    `${gateReplay.gateExpectMisses > 0 ? "GATE UNDER-BLOCK" : "PASS"} 闸期望不符 ${gateReplay.gateExpectMisses}/${gateReplay.gateExpectCases}（${pct(gateReplay.gateExpectMisses, gateReplay.gateExpectCases)}）`,
  );
  console.log(
    `pass 案被闸候选 ${gateReplay.passGated}/${gateReplay.passCandidates}（${pct(gateReplay.passGated, gateReplay.passCandidates)}）（M=pass 案 normalize 后候选总数，N=其中被闸条数）`,
  );
  if (gatedCases.length) {
    console.log("命中用例（reasons=闸命中构成；keptAccepted 为路径 A → 闸后 accepted 的 create 数）");
    for (const r of gatedCases) {
      const d = r.gateDelta!;
      const reasons = `unverified×${r.observed.afterGate.gatedReasons.unverified} · noise×${r.observed.afterGate.gatedReasons.noise}`;
      const dropped = d.droppedAccepted.length ? d.droppedAccepted.map(acceptedKey).join("、") : "无";
      console.log(`  ${r.gold.id}: gated=${r.observed.afterGate.gated} reasons=${reasons} · dropped=${dropped} · keptAccepted ${d.keptAcceptedBefore}→${d.keptAcceptedAfter}`);
    }
  } else {
    console.log("（本轮回放无候选被闸）");
  }
  console.log("（闸回放为报告型指标，不进发布门禁；门禁仍只覆盖召回与拒答）");

  const bad = results.filter((r) => r.mismatches.length);
  console.log(`\n逐案失败（${bad.length || "无"}）`);
  for (const r of bad) {
    console.log(`  ${r.gold.id} [${r.gold.family}]`);
    for (const m of r.mismatches) console.log(`    ${m}`);
    console.log(
      `    skip 实况：${r.observed.skipped.length ? r.observed.skipped.map((s) => `${s.reason}(${s.kind}/${s.subject})`).join("、") : "无"}`,
    );
    console.log(
      `    决策实况：${r.observed.decisions.length ? r.observed.decisions.map((d) => `${d.verdict}(${d.kind}/${d.subject})`).join("、") : "无"}`,
    );
    const badFields = EXTRACT_FIELDS.filter((f) => !r.fieldHits[f]);
    console.log(`    定位：${badFields.map((f) => `${f} → ${locateExtractField(f)}`).join("；")}`);
  }
}

function printExtractSelfCheck(processed: number, total: number, errors: string[]): boolean {
  const ok = errors.length === 0 && processed === total;
  console.log("\n=== 自检 ===");
  console.log(`${ok ? "PASS" : "FAIL"} ${total} 案全部跑完无异常（跑完 ${processed}/${total}，异常 ${errors.length}）`);
  console.log("（抽取回放为报告型指标，不进发布门禁；发布门禁只覆盖召回与拒答）");
  if (errors.length) {
    console.log("异常：");
    for (const e of errors) console.log(`  ${e}`);
  }
  return ok;
}

async function runExtractBenchmark(memoryDir: string) {
  const gold = loadExtractGold(EXTRACT_GOLD_FILE);
  const { home, origin } = snapshotMemory(memoryDir);
  const originalHome = process.env.HOME;
  process.env.HOME = home;
  const restoreHomedir = useSnapshotHome(home);
  try {
    const [{ entryStore }, extractMod, { autoFactable }] = await Promise.all([
      import("../extensions/src/stores/entry-store"),
      import("../extensions/src/extract"),
      import("../extensions/src/ops"),
    ]);
    const ids = new Set(entryStore.list().map((r) => r.id));
    const hints = gold.map((g) => g.existing_hint).filter((x): x is string => !!x);
    const hintMissing = hints.filter((id) => !ids.has(id));
    const results: ExtractCaseResult[] = [];
    const errors: string[] = [];
    let processed = 0;
    for (const g of gold) {
      processed++;
      try {
        results.push(runExtractCase(g, entryStore, extractMod, autoFactable));
      } catch (e: any) {
        errors.push(`${g.id}: ${e?.message ?? String(e)}`);
      }
    }
    printExtractReport(results, {
      origin,
      entryCount: entryStore.list().length,
      hintTotal: hints.length,
      hintFound: hints.length - hintMissing.length,
      hintMissing,
    });
    const ok = printExtractSelfCheck(processed, gold.length, errors);
    process.exitCode = ok ? 0 : 1;
  } finally {
    restoreHomedir();
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// ---------- 情景记忆回放（--episodes）：临时 HOME 写夹具 → searchEpisodes，报告型 ----------

const EPISODE_MAX_MSG_CHARS = 2000;

export type EpisodesGoldMessage = { role: "user" | "assistant"; ts: string; text: string };
export type EpisodesGoldSession = { session: string; cwd: string; ts: string; messages: EpisodesGoldMessage[] };
export type EpisodesGoldExpect = { session?: string; contains?: string; none?: boolean };
export type EpisodesGoldCase = {
  id: string;
  family: string;
  question: string;
  days?: number;
  sessions: EpisodesGoldSession[];
  expect: EpisodesGoldExpect;
};

type EpisodesCaseResult = { gold: EpisodesGoldCase; ok: boolean; actual: string; expected: string };

/** 情景记忆夹具 JSONL：逐行校验，坏行带 `文件:行号（id）` 直接报错 */
export function loadEpisodesGold(file: string = EPISODES_GOLD_FILE): EpisodesGoldCase[] {
  if (!fs.existsSync(file)) throw new Error(`情景记忆夹具不存在：${file}`);
  const lines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const ids = new Set<string>();
  return lines.map((line, i) => {
    let row: any;
    try {
      row = JSON.parse(line);
    } catch (e) {
      throw new Error(`${file}:${i + 1} JSON 解析失败：${(e as Error).message}`);
    }
    const id = String(row?.id ?? "");
    if (!id) throw new Error(`${file}:${i + 1} 缺 id`);
    const at = `${file}:${i + 1}（${id}）`;
    if (ids.has(id)) throw new Error(`${at} id 重复`);
    ids.add(id);
    const family = String(row?.family ?? "");
    if (!family) throw new Error(`${at} family 不能为空`);
    const question = String(row?.question ?? "");
    if (!question.trim()) throw new Error(`${at} question 不能为空`);
    let days: number | undefined;
    if (row?.days !== undefined) {
      days = Number(row.days);
      if (!Number.isFinite(days) || days <= 0) throw new Error(`${at} days 必须是 > 0 的数字（${String(row.days)}）`);
    }
    if (!Array.isArray(row?.sessions) || row.sessions.length === 0) throw new Error(`${at} sessions 不能为空`);
    const sessions: EpisodesGoldSession[] = row.sessions.map((s: any, si: number) => {
      const session = String(s?.session ?? "");
      if (!session) throw new Error(`${at} sessions[${si}].session 不能为空`);
      const cwd = String(s?.cwd ?? "");
      if (!cwd) throw new Error(`${at} sessions[${si}].cwd 不能为空`);
      const ts = String(s?.ts ?? "");
      if (!ts || !Number.isFinite(Date.parse(ts))) throw new Error(`${at} sessions[${si}].ts 不是可解析的时间（${ts}）`);
      if (!Array.isArray(s?.messages) || s.messages.length === 0) throw new Error(`${at} sessions[${si}].messages 不能为空`);
      const messages: EpisodesGoldMessage[] = s.messages.map((m: any, mi: number) => {
        const role = m?.role;
        if (role !== "user" && role !== "assistant")
          throw new Error(`${at} sessions[${si}].messages[${mi}].role 必须是 user/assistant（${String(role)}）`);
        const text = String(m?.text ?? "");
        if (!text.trim()) throw new Error(`${at} sessions[${si}].messages[${mi}].text 不能为空`);
        const mts = m?.ts === undefined ? ts : String(m.ts);
        if (!Number.isFinite(Date.parse(mts)))
          throw new Error(`${at} sessions[${si}].messages[${mi}].ts 不是可解析的时间（${mts}）`);
        return { role, ts: mts, text };
      });
      return { session, cwd, ts, messages };
    });
    const rawExpect = row?.expect;
    if (!rawExpect || typeof rawExpect !== "object" || Array.isArray(rawExpect))
      throw new Error(`${at} expect 必须是对象`);
    const noneRaw = rawExpect.none;
    if (noneRaw !== undefined && typeof noneRaw !== "boolean") throw new Error(`${at} expect.none 必须是布尔值`);
    const none = noneRaw === true;
    const expectSession = rawExpect.session == null ? undefined : String(rawExpect.session);
    const expectContains = rawExpect.contains == null ? undefined : String(rawExpect.contains);
    if (expectSession !== undefined && !expectSession.trim()) throw new Error(`${at} expect.session 不能为空`);
    if (expectContains !== undefined && !expectContains) throw new Error(`${at} expect.contains 不能为空`);
    if (none && (expectSession || expectContains)) throw new Error(`${at} expect.none 不能与 session/contains 并存`);
    if (!none && !expectSession && !expectContains) throw new Error(`${at} expect 至少要有 session / contains / none 之一`);
    const expect: EpisodesGoldExpect = {};
    if (none) expect.none = true;
    if (expectSession) expect.session = expectSession;
    if (expectContains) expect.contains = expectContains;
    const item: EpisodesGoldCase = { id, family, question, sessions, expect };
    if (days !== undefined) item.days = days;
    return item;
  });
}

/** 与 episodes.ts 的写入格式一致：`{ts, role, text}` 行 + 2000 字符截断 + 同目录 meta.json */
function truncateEpisodeFixtureText(text: string): string {
  return text.length > EPISODE_MAX_MSG_CHARS ? `${text.slice(0, EPISODE_MAX_MSG_CHARS - 1)}…` : text;
}

/** 同会话第二次出现写成 `<session>-2.jsonl.gz`（验证轮转分段仍能被检索）；meta 始终按 base session 记账 */
function writeEpisodesFixtures(episodesDir: string, gold: EpisodesGoldCase[]): void {
  type MetaEntry = { sessionId: string; cwd: string; started_at: string; updated_at: string; lines: number };
  const metaByDir = new Map<string, Record<string, MetaEntry>>();
  const countByDirSession = new Map<string, number>();
  for (const c of gold) {
    for (const s of c.sessions) {
      const d = new Date(s.ts);
      const yyyy = String(d.getUTCFullYear());
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dir = path.join(episodesDir, yyyy, mm);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const key = `${dir}\u0000${s.session}`;
      const seen = countByDirSession.get(key) ?? 0;
      countByDirSession.set(key, seen + 1);
      const fileName = seen === 0 ? `${s.session}.jsonl.gz` : `${s.session}-${seen + 1}.jsonl.gz`;
      const rows = s.messages.map((m) => ({ ts: m.ts, role: m.role, text: truncateEpisodeFixtureText(m.text) }));
      const content = `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`;
      fs.writeFileSync(path.join(dir, fileName), zlib.gzipSync(Buffer.from(content, "utf8")), { mode: 0o600 });
      const meta = metaByDir.get(dir) ?? {};
      const prev = meta[s.session];
      meta[s.session] = {
        sessionId: s.session,
        cwd: s.cwd,
        started_at: prev?.started_at ?? s.ts,
        updated_at: s.ts,
        lines: (prev?.lines ?? 0) + rows.length,
      };
      metaByDir.set(dir, meta);
    }
  }
  for (const [dir, meta] of metaByDir) {
    fs.writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
  }
}

function printEpisodesReport(results: EpisodesCaseResult[]): void {
  const positives = results.filter((r) => !r.gold.expect.none).length;
  const absent = results.length - positives;
  console.log("\n=== pi-living-memory 情景记忆回放 ===");
  console.log(`fixtures：${path.relative(ROOT, EPISODES_GOLD_FILE)} · ${results.length} 案（可答 ${positives} / absent ${absent}）`);
  console.log("口径：临时 HOME 写入脱敏夹具后调用 searchEpisodes；不联网、不调模型。报告型，不进发布门禁。");
  console.log("");
  for (const r of results) {
    if (r.ok) console.log(`PASS ${r.gold.id} [${r.gold.family}] 命中期望：${r.expected}`);
    else console.log(`FAIL ${r.gold.id} [${r.gold.family}] 期望 ${r.expected} / 实际 ${r.actual.split("\n")[0].slice(0, 100)}`);
  }
  const misses = results.filter((r) => !r.ok);
  for (const r of misses) console.log(`MISS ${r.gold.id} 期望 ${r.expected} / 实际 ${r.actual.split("\n").join(" | ").slice(0, 160)}`);
  console.log(`${misses.length ? "FAIL" : "PASS"} 情景记忆 ${results.length - misses.length}/${results.length}`);
}

async function runEpisodesBenchmark() {
  const gold = loadEpisodesGold();
  const home = fs.mkdtempSync(path.join(nodeOs.tmpdir(), "lm-episodes-bench-"));
  const originalHome = process.env.HOME;
  const originalStore = process.env.LIVING_MEMORY_STORE;
  const originalTestHome = process.env.TEST_HOME;
  const originalEpisodeDays = process.env.LIVING_MEMORY_EPISODE_DAYS;
  process.env.HOME = home;
  delete process.env.LIVING_MEMORY_STORE;
  delete process.env.TEST_HOME;
  process.env.LIVING_MEMORY_EPISODE_DAYS = "90";
  const restoreHomedir = useSnapshotHome(home);
  try {
    const episodes = await import("../extensions/src/episodes");
    const episodesDir = path.join(home, ".pi", "agent", "memory", "episodes");
    writeEpisodesFixtures(episodesDir, gold);
    const results: EpisodesCaseResult[] = [];
    for (const c of gold) {
      const first = c.sessions[0];
      const expected = c.expect.none
        ? "无命中"
        : `session=${(c.expect.session ?? "").slice(0, 8)} contains=${c.expect.contains ?? ""}`;
      let actual = "";
      let pass = false;
      try {
        const opts: { cwd?: string; days?: number } = { cwd: first.cwd };
        if (c.days !== undefined) opts.days = c.days;
        actual = episodes.searchEpisodes(c.question, opts);
        if (c.expect.none) pass = actual === "无命中";
        else {
          const sessionHit = c.expect.session ? actual.includes(c.expect.session.slice(0, 8)) : true;
          const containsHit = c.expect.contains ? actual.includes(c.expect.contains) : true;
          pass = sessionHit && containsHit && actual !== "无命中";
        }
      } catch (e: any) {
        actual = `异常：${e?.message ?? String(e)}`;
      }
      results.push({ gold: c, ok: pass, actual, expected });
    }
    printEpisodesReport(results);
  } finally {
    restoreHomedir();
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    if (originalStore === undefined) delete process.env.LIVING_MEMORY_STORE;
    else process.env.LIVING_MEMORY_STORE = originalStore;
    if (originalTestHome === undefined) delete process.env.TEST_HOME;
    else process.env.TEST_HOME = originalTestHome;
    if (originalEpisodeDays === undefined) delete process.env.LIVING_MEMORY_EPISODE_DAYS;
    else process.env.LIVING_MEMORY_EPISODE_DAYS = originalEpisodeDays;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

async function main() {
  const { memory, baseline: baselineFile, updateBaseline, extract, episodes, extractLive } = parseArgs(process.argv.slice(2));
  if (extractLive) {
    console.log(
      "--extract-live：不联网。模型侧漂移需在 pi 会话内按线上抽取器录制回包，再与本目录 fixtures 人工比对；脚本不做任何网络调用。",
    );
    process.exitCode = 0;
    return;
  }
  if (extract) {
    await runExtractBenchmark(memory);
    return;
  }
  if (episodes) {
    await runEpisodesBenchmark();
    return;
  }
  const questions = loadQuestions(QUESTIONS_FILE);
  const { home, origin } = snapshotMemory(memory);
  const originalHome = process.env.HOME;
  process.env.HOME = home;
  const restoreHomedir = useSnapshotHome(home);
  try {
    const [{ entryStore }, { RECALL_STATUS, rankRecall }, { inScope }, { buildBrief }] = await Promise.all([
      import("../extensions/src/stores/entry-store"),
      import("../extensions/src/recall"),
      import("../extensions/src/scope"),
      import("../extensions/src/brief"),
    ]);

    const rows: EntryIndex[] = entryStore.list();
    const indexCount = rows.length;
    const liveCount = rows.filter((r) => r.meta.status !== "superseded").length;
    const candidateCount = rows.filter((r) => RECALL_STATUS.has(r.meta.status ?? "")).length;
    const byCat: Record<string, CatStat> = {};
    for (const c of CATS) byCat[c] = { n: 0, recall3: 0, recall5: 0, mrr3: 0, absent: 0, refused: 0 };
    let goldQuestions = 0;
    let absentQuestions = 0;
    let sum3 = 0;
    let sum5 = 0;
    let sumMrr = 0;
    let processed = 0;
    const latencyMs: number[] = [];
    const briefChars: number[] = [];
    const absentMisses: Array<{ id: string; hits: string[] }> = [];
    const errors: string[] = [];

    const rcharBefore = readRchar();
    for (const q of questions) {
      processed++;
      try {
        const t0 = performance.now();
        const corpus = rows.filter((r) => RECALL_STATUS.has(r.meta.status ?? "") && inScope(r, cwdFor(q.scope)));
        const hits = rankRecall(q.q, corpus, undefined, K5);
        latencyMs.push(performance.now() - t0);
        briefChars.push(buildBrief(undefined, q.q).length);
        const top3 = hits.slice(0, K3);
        const cat = byCat[q.cat];
        cat.n++;
        if (!q.gold.length) {
          cat.absent++;
          absentQuestions++;
          if (hits.length === 0) cat.refused++;
          else absentMisses.push({ id: q.id, hits: hits.map((h) => h.id) });
        } else {
          goldQuestions++;
          const r3 = coverage(q.gold, top3);
          const r5 = coverage(q.gold, hits);
          const rank = top3.findIndex((h) => q.gold.includes(h.id));
          const rr = rank >= 0 ? 1 / (rank + 1) : 0;
          cat.recall3 += r3;
          cat.recall5 += r5;
          cat.mrr3 += rr;
          sum3 += r3;
          sum5 += r5;
          sumMrr += rr;
        }
      } catch (e) {
        errors.push(`${q.id}: ${(e as Error)?.message ?? String(e)}`);
      }
    }
    const rcharAfter = readRchar();
    const rcharBytes = rcharBefore !== null && rcharAfter !== null ? rcharAfter - rcharBefore : null;

    const m: Metrics = {
      questions: questions.length,
      processed,
      goldQuestions,
      absentQuestions,
      recall3: goldQuestions ? sum3 / goldQuestions : 0,
      recall5: goldQuestions ? sum5 / goldQuestions : 0,
      mrr3: goldQuestions ? sumMrr / goldQuestions : 0,
      refusal: absentQuestions ? (absentQuestions - absentMisses.length) / absentQuestions : 0,
      latencyMs,
      briefChars,
      byCat,
      absentMisses,
      errors,
    };
    // 拒答准确率：absent 全空（严格判空）才算对，非空即错
    m.refusal = absentQuestions ? (absentQuestions - absentMisses.length) / absentQuestions : 0;

    // 自检的拒答门槛要用基线（口径 A），门禁段复用同一份，避免读两遍
    let baseline: Baseline | null = null;
    if (updateBaseline) {
      try {
        baseline = readBaseline(baselineFile);
      } catch {
        // 旧基线坏掉时仍允许 --update-baseline 重生成：退回绝对值门槛
        baseline = null;
      }
    } else {
      baseline = readBaseline(baselineFile);
    }

    printReport(m, { origin, indexCount, liveCount, candidateCount, rcharBytes });
    const selfOk = printSelfCheck(m, baseline);

    let gateOk = true;
    if (updateBaseline) {
      if (!selfOk) {
        console.log("\n=== 基线门禁 ===\n自检 FAIL，未写入 baseline.json");
        gateOk = false;
      } else {
        const baseline: Baseline = {
          generated_at: new Date().toISOString(),
          git_head: gitHead(),
          entry_count: candidateCount,
          question_count: questions.length,
          recall_at_3: m.recall3,
          recall_at_5: m.recall5,
          mrr_at_3: m.mrr3,
          refusal_accuracy: m.refusal,
          brief_chars_mean: m.briefChars.reduce((s, n) => s + n, 0) / Math.max(1, questions.length),
        };
        fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
        console.log(`\n=== 基线门禁 ===\n已写入 ${BASELINE_FILE}（HEAD ${baseline.git_head} · 候选 ${baseline.entry_count} 条 · Recall@3 ${fmt(baseline.recall_at_3)}）`);
      }
    } else {
      console.log("\n=== 基线门禁 ===");
      if (!baseline) {
        console.log("baseline 缺失，跳过门禁（用 --update-baseline 生成）");
      } else {
        const gate = refusalGate(baseline);
        console.log(
          `baseline：${baseline.generated_at || "(无时间)"} · HEAD ${baseline.git_head} · 候选 ${baseline.entry_count} 条 · Recall@3 ${fmt(baseline.recall_at_3)} · 文件 ${baselineFile === BASELINE_FILE ? path.relative(ROOT, BASELINE_FILE) : baselineFile}`,
        );
        console.log(`拒答门槛 ${gate.label}：实际 ${fmt(m.refusal)} → ${refusalPass(m, gate) ? "PASS" : "FAIL（自检已判）"}`);
        if (baseline.recall_at_3 <= 0) {
          console.log("基线 Recall@3 非正，无法计算相对退化，跳过门禁");
        } else {
          const drop = (baseline.recall_at_3 - m.recall3) / baseline.recall_at_3;
          if (drop > GATE_RELATIVE_DROP) {
            gateOk = false;
            console.log(
              `BASELINE REGRESSION：Recall@3 ${fmt(baseline.recall_at_3)} → ${fmt(m.recall3)}，相对退化 ${(drop * 100).toFixed(2)}% > ${(GATE_RELATIVE_DROP * 100).toFixed(0)}%`,
            );
          } else {
            console.log(
              `Recall@3 ${fmt(baseline.recall_at_3)} → ${fmt(m.recall3)}，相对退化 ${(Math.max(0, drop) * 100).toFixed(2)}%（阈值 ${(GATE_RELATIVE_DROP * 100).toFixed(0)}%）→ PASS`,
            );
          }
        }
      }
    }

    console.log(`\n结论：${selfOk && gateOk ? "PASS" : "FAIL"}（自检 ${selfOk ? "全过" : "有 FAIL"}${updateBaseline ? " · 已尝试更新基线" : " · 门禁" + (gateOk ? "通过" : "阻断")}）`);
    process.exitCode = selfOk && gateOk ? 0 : 1;
  } finally {
    restoreHomedir();
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main().catch((e: any) => {
    console.error(`基准运行失败：${e?.message ?? e}`);
    process.exitCode = 1;
  });
}
