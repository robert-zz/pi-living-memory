/**
 * 开屏文案语言与中英文案表：只服务 session_start 的只读提示 / 常驻 widget 与动作回执，
 * 不动 tool 输出、简报正文、日志与错误信息（它们保持中文）。纯函数，不读文件、不依赖 config。
 */

export type UiLang = "zh" | "en";

/** 开屏文案语言：显式 LIVING_MEMORY_LANG=zh|en 优先；否则读 LC_ALL/LC_MESSAGES/LANG，startsWith("en") → en，其余（含未设、zh 开头、C）→ zh */
export function uiLang(env: NodeJS.ProcessEnv = process.env): UiLang {
  const explicit = (env.LIVING_MEMORY_LANG ?? "").trim().toLowerCase();
  if (explicit === "zh" || explicit === "en") return explicit;
  const locale = (env.LC_ALL || env.LC_MESSAGES || env.LANG || "").trim().toLowerCase();
  return locale.startsWith("en") ? "en" : "zh";
}

export type UiTexts = {
  widget(due: number, pending: number): string;
  hintsHeader(hints: string[]): string;
  twinFiles(twins: string): string;
  purgeExpired(count: number): string;
  doneTodo(count: number): string;
  dueTodo(count: number, overdue: number): string;
  styleScan(): string;
  extractFailures(count: number, why: string): string;
  recallSignal(days: number): string;
  backupAge(days: number): string;
  summaryOverLimit(sections: number, keep: number): string;
  autoCleanup(count: number, items: string[]): string;
  autoFact(count: number, items: string[]): string;
  autoExpire(count: number, graceDays: number, items: string[]): string;
  autoRenew(count: number, items: string[]): string;
  recoveryRotated(rotated: string): string;
  autoArchive(sections: number, keep: number, result: string): string;
};

const ZH: UiTexts = {
  widget: (due, pending) => `长期记忆：${due} 条到期待复核 · ${pending} 条推断待确认 → /memory`,
  hintsHeader: (hints) => `living memory ${hints.join(" · ")}`,
  twinFiles: (twins) => `发现大写孪生文件 ${twins}（陈旧实例可能又写回来了）：/reload 后人工合并，否则写入会分叉`,
  purgeExpired: (count) => `过期 ${count} 条可归档（living_memory action=purge_expired 预览）`,
  doneTodo: (count) => `todo.md 内已完成 ${count} 项可归档（/memory todo → 归档已完成）`,
  dueTodo: (count, overdue) =>
    `待办 ${count} 项 7 日内到期${overdue ? `（其中 ${overdue} 项已逾期）` : ""}：source=todo query="due:soon" 查看`,
  styleScan: () => "画像 30 天未归纳：action=style_scan 出候选，再按证据改写 profile.md 的三、四节",
  extractFailures: (count, why) => `抽取 24h 内失败 ${count} 次（${why}）：source=extract 看原因与原文片段`,
  recallSignal: (days) => `召回使用信号仅 ${days} 天（满 7 天后才开始自动续期到期条目）`,
  backupAge: (days) => `上次备份 ${days} 天前（action=backup 立即快照全库）`,
  summaryOverLimit: (sections, keep) => `summary ${sections} 节 > ${keep}（action=summary_archive 预览）`,
  autoCleanup: (count, items) => `living memory 自动清理（A 档）${count} 条：${items.join("；")}`,
  autoFact: (count, items) => `living memory 自动按事实处理 ${count} 条：${items.join("；")}`,
  autoExpire: (count, graceDays, items) =>
    `living memory 自动过期 ${count} 条（到期满 ${graceDays} 天且近 90 天未召回，可 restore 还原）：${items.slice(0, 3).join("、")}${items.length > 3 ? "…" : ""}`,
  autoRenew: (count, items) => `living memory 自动续期 ${count} 条（近 90 天有召回使用）：${items.join("；")}`,
  recoveryRotated: (rotated) => `living memory ${rotated}`,
  autoArchive: (sections, keep, result) => `living memory 自动归档（节数 ${sections} > ${keep}）：${result}`,
};

const EN: UiTexts = {
  widget: (due, pending) => `Living memory: ${due} due for review · ${pending} inferences to confirm → /memory`,
  hintsHeader: (hints) => `Living memory: ${hints.join(" · ")}`,
  twinFiles: (twins) => `Found uppercase twin files ${twins} (a stale instance may have written them back): merge them manually after /reload, otherwise writes will diverge`,
  purgeExpired: (count) => `${count} expired item(s) can be archived (preview with living_memory action=purge_expired)`,
  doneTodo: (count) => `${count} completed item(s) in todo.md can be archived (/memory todo → archive completed)`,
  dueTodo: (count, overdue) =>
    `${count} todo(s) due within 7 days${overdue ? ` (${overdue} already overdue)` : ""}: inspect with source=todo query="due:soon"`,
  styleScan: () => "Profile not summarized for 30 days: run action=style_scan for candidates, then rewrite sections 3 and 4 of profile.md based on evidence",
  extractFailures: (count, why) => `Extraction failed ${count} time(s) in the last 24h (${why}): check source=extract for causes and source excerpts`,
  recallSignal: (days) => `Recall usage signal is only ${days} day(s) (auto-renew of due entries starts after 7 days)`,
  backupAge: (days) => `Last backup was ${days} day(s) ago (run action=backup to snapshot the whole library now)`,
  summaryOverLimit: (sections, keep) => `summary has ${sections} sections > ${keep} (preview with action=summary_archive)`,
  autoCleanup: (count, items) => `Living memory: auto-cleanup (tier A) ${count} item(s): ${items.join("; ")}`,
  autoFact: (count, items) => `Living memory: auto-promoted ${count} item(s) to fact: ${items.join("; ")}`,
  autoExpire: (count, graceDays, items) =>
    `Living memory: auto-expired ${count} item(s) (past the ${graceDays}-day grace period with no recall in 90 days; restore to revert): ${items.slice(0, 3).join(", ")}${items.length > 3 ? "…" : ""}`,
  autoRenew: (count, items) => `Living memory: auto-renewed ${count} item(s) (recalled in the last 90 days): ${items.join("; ")}`,
  // 轮转/归档的正文来自 lifecycle/documents 的返回值（也供 tool 使用，保持中文）；英文层只识别其固定句式重述，未识别则退回英文前缀
  recoveryRotated: (rotated) => {
    const m = rotated.match(/^已物理删除 (\d+) 条超过 (\d+) 天/);
    return m
      ? `Living memory: physically deleted ${m[1]} recovery record(s) older than ${m[2]} days (no longer restorable).`
      : `Living memory: ${rotated}`;
  },
  autoArchive: (sections, keep, result) => {
    const m = result.match(/^已归档 (\d+) 个小节到 summary-archive\.md（活动 summary\.md 保留 (\d+) 个）：(.*)$/);
    return m
      ? `Living memory: auto-archived ${m[1]} section(s) to summary-archive.md (${m[2]} kept in active summary.md): ${m[3].replace(/、/g, ", ")}`
      : `Living memory: auto-archive (sections ${sections} > ${keep}): ${result}`;
  },
};

export function texts(lang: UiLang): UiTexts {
  return lang === "en" ? EN : ZH;
}
