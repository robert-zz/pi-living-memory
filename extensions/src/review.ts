/**
 * 到期条目的建议动作：`living_memory due=true` 时逐条给「建议 renew / 建议 expire / 需人工」+ 理由，
 * 让人一眼扫过批量拍板。这里只出建议，不动库：`expire` / `confirm` / `supersede` 仍需人执行。
 * 依赖 time / manifest / entry-store / usage；不 import search 或 lifecycle（避免环）。
 */
import { ACTIVE, type EntryIndex } from "./manifest";
import { entryStore } from "./stores/entry-store";
import { addDays, isDue } from "./time";
import { usageDaysAvailable, usedTimesBatch } from "./usage";

export type DueAdvice = { action: "renew" | "expire" | "manual"; reason: string };

/** 信号门槛：usage.log 覆盖不足 7 天时不给建议（冷启动的空数据上不判） */
export const SUGGEST_SIGNAL_DAYS = 7;
/** 续期证据窗口与门槛：近 90 天至少 2 个不同日期被召回使用 */
export const SUGGEST_WINDOW_DAYS = 90;
export const SUGGEST_MIN_USES = 2;
/** 空结果提示的「即将到期」窗口 */
export const DUE_SOON_DAYS = 7;

/**
 * 单条建议：纯函数（一堆参数进、一条建议出），IO 全在调用方预算好，便于单测。
 * 五条规则 first-match：信号门槛 → 关系/需确认类 → 有召回证据 → 有引文溯源（`source` 里的 `引文「`）→ 同 kind+subject 冲突 → 其余 expire。
 * `recallUses` 是该条目近 `SUGGEST_WINDOW_DAYS` 天被召回使用的天数（到日去重）。
 */
export function suggestDueAction(r: EntryIndex, activeRows: EntryIndex[], signalDays: number, recallUses: number): DueAdvice {
  if (signalDays < SUGGEST_SIGNAL_DAYS)
    return { action: "manual", reason: `召回使用信号仅 ${Math.floor(signalDays)} 天，满 7 天才给建议（冷启动空数据不判）` };
  if (r.meta.kind === "relation" || r.meta.action_impact === "needs-confirm")
    return { action: "manual", reason: "关系类/需确认类，按红线不自动判" };
  if (recallUses >= SUGGEST_MIN_USES) return { action: "renew", reason: `近 ${SUGGEST_WINDOW_DAYS} 天召回 ${recallUses} 次` };
  if ((r.meta.source ?? "").includes("引文「")) return { action: "manual", reason: "有引文溯源但近 90 天未召回，先看原文再定" };
  const other = activeRows.find((o) => o.id !== r.id && o.meta.kind === r.meta.kind && o.meta.subject === r.meta.subject);
  if (other) return { action: "manual", reason: `与 ${other.id} 同 kind+subject，先判是否冲突（source=lint）` };
  return { action: "expire", reason: "近 90 天未召回、无引文溯源（可逆，restore 可还原）" };
}

/** 批量：一次读 usage.log、一次取活动行，逐条走 suggestDueAction。返回 id → 建议 */
export function suggestDueActions(rows: EntryIndex[]): Map<string, DueAdvice> {
  const out = new Map<string, DueAdvice>();
  if (!rows.length) return out;
  const signalDays = usageDaysAvailable();
  const uses = usedTimesBatch(
    rows.map((r) => r.id),
    SUGGEST_WINDOW_DAYS,
  );
  const activeRows = entryStore.list().filter((r) => ACTIVE.has(r.meta.status));
  for (const r of rows) out.set(r.id, suggestDueAction(r, activeRows, signalDays, uses.get(r.id) ?? 0));
  return out;
}

/** 未到期但 days 天内将到期的活动条目数（空结果提示用） */
export function dueSoonCount(days = DUE_SOON_DAYS): number {
  const limit = addDays(days);
  return entryStore.list().filter((r) => {
    if (!ACTIVE.has(r.meta.status) || isDue(r.meta)) return false;
    return [r.meta.review_after, r.meta.expires_at].some((v) => v && v.slice(0, 10) <= limit);
  }).length;
}
