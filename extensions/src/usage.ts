/**
 * 召回使用记录：append-only 日志，只记「真的进了简报的召回命中」。
 * 不写条目：entryStore.put 会改目录戳让索引缓存失效，而索引正是每轮简报要读的路径；
 * 也不复用条目的 `evidence` 字段——那是抽取复现证据（供 promoteScore 算转正分），混进召回使用会污染转正判定。
 * 依赖图 L1：只 import config（时钟）与 paths。写只有 recordRecallUse，读只有 usageDaysAvailable / usedTimes / usedTimesBatch。
 */
import * as fs from "node:fs";
import * as path from "node:path";

import { clock } from "./config";
import { STORE, USAGE_FILE } from "./paths";

/** 轮转阈值：超过就改名 usage-YYYY-MM.log（历史仍可 grep，当前文件封顶） */
const USAGE_MAX_BYTES = 1024 * 1024;

/** 当天已记过的 id：同一进程内同一天同一 id 不重复写；跨进程/跨会话可能多写一次，可接受 */
const seenToday = new Set<string>();
let seenDay = "";

function usageLine(ids: string[]): string {
  return `[${new Date(clock.now()).toISOString()}] recall ${ids.join(" ")}\n`;
}

/** 轮转：口径照 activity.log（按月改名，同名追加序号），只针对 USAGE_FILE */
function rotateUsage(): void {
  try {
    if (fs.statSync(USAGE_FILE).size <= USAGE_MAX_BYTES) return;
  } catch {
    return; // 还没有日志：不必轮转
  }
  try {
    const month = new Date(clock.now()).toISOString().slice(0, 7);
    let dest = path.join(STORE, `usage-${month}.log`);
    let n = 1;
    while (fs.existsSync(dest)) dest = path.join(STORE, `usage-${month}-${n++}.log`);
    fs.renameSync(USAGE_FILE, dest);
  } catch {
    /* 轮转失败不影响写日志 */
  }
}

/**
 * 记一批召回使用（一行一批：`[ISO 时间] recall <id> <id> ...`）。
 * 节流判定只看内存里的 seenToday，不读文件——简报路径有读盘预算，一次读盘都不允许。
 */
export function recordRecallUse(ids: string[]): void {
  try {
    if (!ids.length) return;
    const day = clock.today();
    if (day !== seenDay) {
      seenDay = day;
      seenToday.clear();
    }
    const fresh = ids.filter((id) => !seenToday.has(id));
    if (!fresh.length) return;
    rotateUsage();
    fs.mkdirSync(STORE, { recursive: true });
    fs.appendFileSync(USAGE_FILE, usageLine(fresh));
    for (const id of fresh) seenToday.add(id);
  } catch {
    /* 写失败静默：使用信号不可用不该影响简报 */
  }
}

/** usage.log 覆盖的天数（首行时间戳距今）；无文件/首行解析失败 → 0。只在 session_start 调，不在简报路径调 */
export function usageDaysAvailable(): number {
  try {
    const fd = fs.openSync(USAGE_FILE, "r");
    try {
      const buf = Buffer.alloc(256);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const first = buf.subarray(0, n).toString("utf8").split("\n")[0] ?? "";
      const ts = Date.parse((first.match(/^\[([^\]]+)\]/) ?? [])[1] ?? "");
      return Number.isFinite(ts) ? (clock.now() - ts) / 86400e3 : 0;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return 0;
  }
}

/** 窗口内的使用记录：一行一批解析成「日期 + 被记 id」，读盘与解析只此一处（usedTimes / usedTimesBatch 共用） */
function recallUses(days: number): Array<{ day: string; ids: string[] }> {
  try {
    const since = clock.now() - days * 86400e3;
    const rows: Array<{ day: string; ids: string[] }> = [];
    for (const line of fs.readFileSync(USAGE_FILE, "utf8").split("\n")) {
      const m = line.match(/^\[([^\]]+)\] recall (.+)$/);
      if (!m) continue;
      const ts = Date.parse(m[1]);
      if (!Number.isFinite(ts) || ts < since) continue;
      rows.push({ day: m[1].slice(0, 10), ids: m[2].split(/\s+/) });
    }
    return rows;
  } catch {
    return [];
  }
}

/** 窗口内该 id 被记入的次数：按「日期 + id」去重，同一天多次只算 1 */
export function usedTimes(id: string, days = 90): number {
  const dates = new Set<string>();
  for (const row of recallUses(days)) if (row.ids.includes(id)) dates.add(row.day);
  return dates.size;
}

/** 一批 id 的 usedTimes：只读一次 usage.log，返回只含 count >= 1 的条目 */
export function usedTimesBatch(ids: string[], days = 90): Map<string, number> {
  const counts = new Map<string, number>();
  if (!ids.length) return counts;
  const want = new Set(ids);
  const dates = new Map<string, Set<string>>();
  for (const row of recallUses(days)) {
    for (const id of row.ids) {
      if (!want.has(id)) continue;
      const seen = dates.get(id) ?? new Set<string>();
      seen.add(row.day);
      dates.set(id, seen);
    }
  }
  for (const [id, seen] of dates) counts.set(id, seen.size);
  return counts;
}
