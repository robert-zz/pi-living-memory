/**
 * 测试编排器：每个用例一个临时 HOME + 独立子进程（扩展加载时定 STORE，必须隔离）。
 * 用法：
 *   bun run.ts              # 全部
 *   bun run.ts --only brief # 单条
 *   bun run.ts --list       # 列出用例
 *   bun run.ts --keep       # 保留临时库（排查失败时用）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setup } from "./setup.ts";
import { seed } from "./harness.ts";
import { PLUGIN_VERSION } from "../extensions/src/version.ts";
import { pathToFileURL } from "node:url";
import { CASES } from "./cases.ts";

// 时间口径用例要求「本地日 ≠ UTC 日」才有分辨力：钉死时区，否则 UTC 环境（CI）下该用例空转
process.env.TZ = "Asia/Shanghai";

const SELF = new URL(import.meta.url).pathname;
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const list = args.includes("--list");

if (list) {
  for (const c of CASES) console.log(`  ${c.id.padEnd(18)} ${c.title}`);
  process.exit(0);
}

const s = setup();
console.log(`被测件: ${s.src} → under-test/（${fs.statSync(path.join(path.dirname(SELF), "under-test/living-memory.ts")).size} 字节）`);
if (!s.deps) {
  console.error("找不到 pi 安装目录下的 node_modules，无法解析 typebox / @earendil-works/*");
  process.exit(2);
}

const selected = only ? CASES.filter((c) => c.id === only) : CASES;
const KEEP = args.includes("--keep");
if (!selected.length) {
  console.error(`没有用例匹配 ${only}`);
  process.exit(2);
}

let total = 0;
let failed = 0;
const failures: string[] = [];

// 纯函数断言不依赖 STORE，不必逐个子进程；先换临时 HOME 再加载 src（paths.ts 顶层 healLegacyNames 只在临时目录空转）
const originalHome = process.env.HOME;
const pureHome = fs.mkdtempSync(path.join(os.tmpdir(), "lmtest-pure-"));
process.env.HOME = pureHome;
const extractModule = (await import(pathToFileURL(path.join(path.dirname(SELF), "under-test/src/extract.ts")).href)) as typeof import("../extensions/src/extract.ts");
const backupModule = (await import(pathToFileURL(path.join(path.dirname(SELF), "under-test/src/backup.ts")).href)) as typeof import("../extensions/src/backup.ts");
const pkgVersion = (JSON.parse(fs.readFileSync(path.join(path.dirname(SELF), "..", "package.json"), "utf8")) as { version: string }).version;
const normalize = (items: unknown) => extractModule.normalizeExtractionItems(items);
const projectDetailPath = normalize([
  { kind: "outcome", subject: "/work/projects/acme/web 的 pnpm 用法", text: "从仓库根跑 pnpm test", confidence: 0.9 },
]);
const projectDetailEntryId = normalize([{ kind: "outcome", subject: "20261124-142531-c545", text: "按条目 id 定位记录", confidence: 0.9 }]);
const projectDetailHash = normalize([
  { kind: "outcome", subject: "发布记录", text: "已提交 81e98235760b17b913c7a2d8b3a970b52778e4f0", confidence: 0.9 },
]);
const projectDetailOverlap = normalize([{ kind: "outcome", subject: "20261124-142531-c545 这条记忆", text: "自指优先", confidence: 0.9 }]);
const projectDetailPathPluginWord = normalize([
  { kind: "outcome", subject: "/work/projects/pi-extensions/pi-living-memory 的 pnpm 用法", text: "插件名同时命中", confidence: 0.9 },
]);
const userPathExempt = normalize([
  { kind: "preference", subject: "用户 要求不要在 /work/vault 里 git add -A", text: "vault 中禁用 git add -A", confidence: 0.9 },
]);
const homePathExempt = normalize([{ kind: "preference", subject: "我 不想把 ~/notes 同步进仓库", text: "笔记只留本地", confidence: 0.9 }]);
const normalSubject = normalize([{ kind: "preference", subject: "用户英语能力", text: "能读英文文档", confidence: 0.9 }]);
const projectDetailUsersPath = normalize([{ kind: "outcome", subject: "/Users/keqi/projects/demo 的部署", text: "部署到测试机", confidence: 0.9 }]);
const projectDetailWindowsPath = normalize([{ kind: "outcome", subject: "C:\\work\\vault 的构建脚本", text: "构建走脚本", confidence: 0.9 }]);
const emptySystemPrompt = extractModule.extractionSystemPrompt("");
const existingSystemPrompt = extractModule.extractionSystemPrompt("既有条目：用户英语能力");

const backupNames = Array.from({ length: 8 }, (_, i) => `memory-2026120${i + 1}-120000.tar.gz`);
const backupSel5 = backupModule.selectBackupRotation(backupNames, 5);
const backupSel1 = backupModule.selectBackupRotation(backupNames, 1);
const backupMixed = backupModule.selectBackupRotation([...backupNames, "todo.md.bak", "other-20261201-120000.tar.gz", "memory-notes.tar.gz"], 5);
const backupShuffled = backupModule.selectBackupRotation(
  ["memory-20261205-120000.tar.gz", "memory-20261201-120000.tar.gz", "memory-20261208-120000.tar.gz", "memory-20261203-120000.tar.gz"],
  2,
);
const backupSameSecond = backupModule.selectBackupRotation(
  ["memory-20261201-120000.tar.gz", "memory-20261201-120000-02.tar.gz", "memory-20261201-120000-01.tar.gz"],
  2,
);

const pureChecks = [
  {
    name: "gateActivityLine enforce 精确输出",
    ok: extractModule.gateActivityLine("enforce", 3, 1, "agent_settled") === "auto-extract gates mode=enforce accepted=3 gated=1 (agent_settled)",
    detail: extractModule.gateActivityLine("enforce", 3, 1, "agent_settled"),
  },
  {
    name: "gateActivityLine shadow 0/0 也输出",
    ok: extractModule.gateActivityLine("shadow", 0, 0, "manual") === "auto-extract gates mode=shadow accepted=0 gated=0 (manual)",
    detail: extractModule.gateActivityLine("shadow", 0, 0, "manual"),
  },
  { name: "PLUGIN_VERSION 与 package.json 一致", ok: PLUGIN_VERSION === pkgVersion, detail: `${PLUGIN_VERSION} / ${pkgVersion}` },
  {
    name: "subject 含仓库绝对路径 → skipped(project-detail)",
    ok: projectDetailPath.candidates.length === 0 && projectDetailPath.skipped[0]?.reason === "project-detail",
    detail: JSON.stringify(projectDetailPath),
  },
  {
    name: "subject 含条目 id → skipped(project-detail)",
    ok: projectDetailEntryId.candidates.length === 0 && projectDetailEntryId.skipped[0]?.reason === "project-detail",
    detail: JSON.stringify(projectDetailEntryId),
  },
  {
    name: "正文含 40 位 commit hash → skipped(project-detail)",
    ok: projectDetailHash.candidates.length === 0 && projectDetailHash.skipped[0]?.reason === "project-detail",
    detail: JSON.stringify(projectDetailHash),
  },
  {
    name: "「用户」开头的路径偏好豁免 → 保留候选",
    ok: userPathExempt.candidates.length === 1 && userPathExempt.skipped.length === 0,
    detail: JSON.stringify(userPathExempt),
  },
  {
    name: "「我」开头的路径偏好豁免 → 保留候选",
    ok: homePathExempt.candidates.length === 1 && homePathExempt.skipped.length === 0,
    detail: JSON.stringify(homePathExempt),
  },
  {
    name: "正常 subject → 保留且无 project-detail",
    ok: normalSubject.candidates.length === 1 && !normalSubject.skipped.some((x) => x.reason === "project-detail"),
    detail: JSON.stringify(normalSubject),
  },
  {
    name: "条目 id 与「记忆」同现 → self-ref（保持既有判定顺序）",
    ok: projectDetailOverlap.candidates.length === 0 && projectDetailOverlap.skipped[0]?.reason === "self-ref",
    detail: JSON.stringify(projectDetailOverlap),
  },
  {
    name: "路径与插件名同现 → self-ref（project-detail 不抢在 self-ref 前）",
    ok: projectDetailPathPluginWord.candidates.length === 0 && projectDetailPathPluginWord.skipped[0]?.reason === "self-ref",
    detail: JSON.stringify(projectDetailPathPluginWord),
  },
  {
    name: "/Users/ 绝对路径 → skipped(project-detail)",
    ok: projectDetailUsersPath.candidates.length === 0 && projectDetailUsersPath.skipped[0]?.reason === "project-detail",
    detail: JSON.stringify(projectDetailUsersPath),
  },
  {
    name: "C:\\ 盘绝对路径 → skipped(project-detail)",
    ok: projectDetailWindowsPath.candidates.length === 0 && projectDetailWindowsPath.skipped[0]?.reason === "project-detail",
    detail: JSON.stringify(projectDetailWindowsPath),
  },
  {
    name: "抽取 prompt 声明 [assistant] 仅作上下文",
    ok: emptySystemPrompt.includes("[assistant]") && emptySystemPrompt.includes("唯一事实来源"),
    detail: emptySystemPrompt,
  },
  {
    name: "抽取 prompt 保留 existing 条目段落",
    ok: existingSystemPrompt.includes("既有条目：用户英语能力"),
    detail: existingSystemPrompt,
  },
  {
    name: "备份轮转 keep=5：8 份留最新 5 份",
    ok: backupSel5.keep.length === 5 && backupSel5.keep[0] === "memory-20261208-120000.tar.gz",
    detail: backupSel5.keep.join(","),
  },
  {
    name: "备份轮转 keep=5：删最老 3 份",
    ok: backupSel5.remove.length === 3 && backupSel5.remove.every((n) => backupNames.slice(0, 3).includes(n)),
    detail: backupSel5.remove.join(","),
  },
  {
    name: "备份轮转 keep=1：只留最新 1 份",
    ok: backupSel1.keep.length === 1 && backupSel1.keep[0] === "memory-20261208-120000.tar.gz" && backupSel1.remove.length === 7,
    detail: `${backupSel1.keep.length}/${backupSel1.remove.length}`,
  },
  {
    name: "备份轮转：非备份文件名不进 keep/remove",
    ok: ["todo.md.bak", "other-20261201-120000.tar.gz", "memory-notes.tar.gz"].every(
      (n) => !backupMixed.keep.includes(n) && !backupMixed.remove.includes(n),
    ),
    detail: backupMixed.keep.join(","),
  },
  {
    name: "备份轮转：乱序文件名按时间倒排",
    ok:
      backupShuffled.keep[0] === "memory-20261208-120000.tar.gz" &&
      backupShuffled.keep[1] === "memory-20261205-120000.tar.gz" &&
      backupShuffled.remove[0] === "memory-20261203-120000.tar.gz" &&
      backupShuffled.remove[1] === "memory-20261201-120000.tar.gz",
    detail: `${backupShuffled.keep.join(",")} | ${backupShuffled.remove.join(",")}`,
  },
  {
    name: "备份轮转：同一秒 -NN 后缀按序保留（防覆盖）",
    ok:
      backupSameSecond.keep[0] === "memory-20261201-120000-02.tar.gz" &&
      backupSameSecond.keep[1] === "memory-20261201-120000-01.tar.gz" &&
      backupSameSecond.remove[0] === "memory-20261201-120000.tar.gz",
    detail: `${backupSameSecond.keep.join(",")} | ${backupSameSecond.remove.join(",")}`,
  },
];
if (originalHome === undefined) delete process.env.HOME;
else process.env.HOME = originalHome;
fs.rmSync(pureHome, { recursive: true, force: true });
total += pureChecks.length;
const pureBad = pureChecks.filter((c) => !c.ok);
failed += pureBad.length;
if (pureBad.length) failures.push(`pure: ${pureBad.map((b) => b.name).join(", ")}`);
console.log(`\n${pureBad.length ? "✗" : "✓"} pure  (版本常量 / 闸计数行 / 抽取归一纯函数)  0ms`);
for (const c of pureChecks) console.log(`${c.ok ? "  ✓" : "  ✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);

for (const c of selected) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `lmtest-${c.id}-`));
  seed(home, c.seed);
  const t0 = performance.now();
  const proc = Bun.spawn([process.execPath, SELF.replace(/run\.ts$/, "cases.ts"), c.id], {
    // 默认中文 locale：既有中文断言不受宿主 LANG 影响；ui-locale-texts 用例在进程内自行覆盖并恢复
    env: { ...process.env, TEST_HOME: home, HOME: home, LANG: "zh_CN.UTF-8", LC_ALL: "", LC_MESSAGES: "", LIVING_MEMORY_LANG: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  await proc.exited;
  const ms = Math.round(performance.now() - t0);

  const line = stdout.split("\n").find((l) => l.includes("__RESULT__"));
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = line
    ? JSON.parse(line.slice(line.indexOf("__RESULT__") + "__RESULT__".length)).checks
    : [{ name: "子进程无结果", ok: false, detail: (stderr || stdout).slice(0, 300) }];

  const bad = checks.filter((x) => !x.ok);
  total += checks.length;
  failed += bad.length;
  console.log(`\n${bad.length ? "✗" : "✓"} ${c.id}  (${c.title})  ${ms}ms  临时库 ${home.replace(os.tmpdir(), "~tmp")}`);
  for (const x of checks) {
    const mark = x.ok ? "  ✓" : "  ✗";
    console.log(`${mark} ${x.name}${x.detail ? ` — ${x.detail.replace(/\n/g, " ")}` : ""}`);
  }
  if (bad.length) console.log(`  现场保留：${home}`);
  else if (!KEEP) fs.rmSync(home, { recursive: true, force: true });
  if (bad.length) failures.push(`${c.id}: ${bad.map((b) => b.name).join(", ")}`);
  if (stderr.trim() && bad.length) console.log(`  stderr: ${stderr.trim().split("\n").slice(0, 3).join(" | ")}`);
}

console.log(`\n${failed ? "✗ 失败" : "✓ 全部通过"}：${total - failed}/${total} 断言通过，${selected.length} 个用例`);
if (failures.length) {
  console.log("失败清单：");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
