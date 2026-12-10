/**
 * 时间口径：today / addDays / isDue 与按 kind 的复核间隔、默认复核日期。
 * 依赖注入层（clock / settings / refreshConfig）；纯函数，模块顶层不做 IO。
 */
import { clock, getSettings, localDate, refreshConfig } from "./config";
import type { Meta } from "./manifest";

export function today(): string {
  return clock.today();
}

/** 按 kind 的复核间隔（天）：0=不设默认复核日期；settings.livingMemory.reviewDays 可覆盖 */
function reviewDays(kind: string, basis: string): number {
  const defaults: Record<string, number> = { decision: 60, outcome: 60, inference: 30, default: 180 };
  try {
    const custom = getSettings()?.livingMemory?.reviewDays as Record<string, number> | undefined;
    if (custom) {
      if (typeof custom[`${basis}`] === "number") return custom[`${basis}`];
      if (typeof custom[`${kind}`] === "number") return custom[`${kind}`];
      if (typeof custom.default === "number") return custom.default;
    }
  } catch {
    /* 读不到设置就用内置默认 */
  }
  return defaults[`${basis}`] ?? defaults[kind] ?? defaults.default;
}

/** 默认复核日期：decision/outcome 60 天，inference 30 天，其余 180 天（reviewDays 可改；0=不设） */
export function defaultReviewAfter(basis: string, kind = ""): string {
  if (refreshConfig().noAutoReview) return "";
  const days = reviewDays(kind, basis);
  if (!days) return "";
  return addDaysTo(clock.today(), days);
}

/** 在给定 YYYY-MM-DD 上加减天数（纯日历运算：按日历日 setDate 再取本地日，与时区无关） */
export function addDaysTo(day: string, n: number): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(day || "")) return "";
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  const t = new Date(y, m - 1, d);
  t.setDate(t.getDate() + n);
  return localDate(t.getTime());
}

/** 以「今天」（clock.today()，本地日）为起点的日历加减：与日期串同口径，不受机器时区影响 */
export function addDays(n: number): string {
  return addDaysTo(clock.today(), n);
}
export function isDue(meta: Meta): boolean {
  const t = today();
  for (const k of ["review_after", "expires_at"]) {
    const v = meta[k];
    if (v && v.slice(0, 10) <= t) return true;
  }
  return false;
}
