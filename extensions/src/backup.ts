/**
 * 备份：把整个 memory/ 打成 tar.gz 放到同级 memory-backups/，按份数轮转。
 * 依赖 L0 config + L1 paths；只读 memory/，不写任何记忆条目或库内文件。
 * 不新增 npm 依赖：调用系统 tar；备份目录在 memory/ 外层，天然不会递归进包。
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { clock } from "./config";
import { BACKUP_DIR, STORE, withFileLockSync } from "./paths";

export const BACKUP_KEEP_DEFAULT = 5;
export const BACKUP_KEEP_MIN = 1;
export const BACKUP_KEEP_MAX = 20;

/** 备份文件名：memory-YYYYMMDD-HHMMSS[-NN].tar.gz；同一秒多次备份用 -NN 后缀保序，避免互相覆盖 */
const BACKUP_FILE_RE = /^memory-(\d{8})-(\d{6})(?:-(\d{2}))?\.tar\.gz$/;

function backupSortKey(name: string): string | null {
  const m = BACKUP_FILE_RE.exec(name);
  if (!m) return null;
  return `${m[1]}${m[2]}${m[3] ?? "00"}`;
}

/**
 * 轮转选择（纯函数）：只认 memory-<时间戳>[-NN].tar.gz，按文件名时间倒排后保留最新 keep 份。
 * 其它文件（todo.md.bak、其它前缀等）不进 keep 也不进 remove，调用方不会误删。
 */
export function selectBackupRotation(names: string[], keep: number): { keep: string[]; remove: string[] } {
  const limit = Number.isFinite(keep) ? Math.max(0, Math.floor(keep)) : 0;
  const sorted = names
    .map((name) => ({ name, key: backupSortKey(name) }))
    .filter((row): row is { name: string; key: string } => row.key !== null)
    .sort((a, b) => (a.key === b.key ? 0 : a.key > b.key ? -1 : 1))
    .map((row) => row.name);
  return { keep: sorted.slice(0, limit), remove: sorted.slice(limit) };
}

/** keep 复用 summary_archive 的参数：默认 5，1–20；非法/缺省回默认值 */
export function normalizeBackupKeep(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return BACKUP_KEEP_DEFAULT;
  return Math.min(BACKUP_KEEP_MAX, Math.max(BACKUP_KEEP_MIN, n));
}

export const BACKUP_REMINDER_DAYS = 7;

/** 最近一次备份距今多少天；无备份目录/无合法备份/任何异常 → null（绝不抛） */
export function lastBackupAgeDays(now = clock.now()): number | null {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return null;
    const names = fs.readdirSync(BACKUP_DIR);
    // keep=names.length 即全留：复用轮转的合法性判定，非法文件名不会混进来
    const valid = selectBackupRotation(names, names.length).keep;
    if (!valid.length) return null;
    // 用 mtime（epoch）而不是文件名排序：文件名是本地墙钟，跨时区/拷贝后可能失真
    // mtime <= 0（epoch 0 = 时间戳缺失/坏包）与 > now + 1 天（明显未来值，容忍时钟漂移）都跳过：
    // 否则会算出两万天或负天数，让「上次备份 N 天前」失真。
    let newest = -Infinity;
    for (const name of valid) {
      try {
        const mtime = fs.statSync(path.join(BACKUP_DIR, name)).mtimeMs;
        if (mtime <= 0 || mtime > now + 86_400_000) continue;
        if (mtime > newest) newest = mtime;
      } catch {
        // 并发删除或单文件读不到：跳过，仍用其余备份判断
      }
    }
    if (!Number.isFinite(newest)) return null;
    return (now - newest) / 86_400_000;
  } catch {
    return null;
  }
}

/** 本地时间戳（不是 UTC）：文件名按人看到的本地墙上时间排序 */
function localStamp(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `memory-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 同一秒内递增后缀：新包必须比同秒已有包的排序键更新，轮转才不会把刚生成的包当成旧包清掉 */
function nextBackupPath(): string | null {
  const base = localStamp(clock.now());
  let newest = -1;
  for (const name of fs.readdirSync(BACKUP_DIR)) {
    if (!name.startsWith(base)) continue;
    const m = BACKUP_FILE_RE.exec(name);
    if (!m) continue;
    const suffix = m[3] ? Number(m[3]) : 0;
    if (suffix > newest) newest = suffix;
  }
  if (newest >= 99) return null;
  const n = newest + 1;
  return path.join(BACKUP_DIR, `${base}${n ? `-${String(n).padStart(2, "0")}` : ""}.tar.gz`);
}

/** 包内文件数：tar 会把整个目录（含 subdir）装进去，文案里的 N 是目录下的普通文件计数 */
function countFiles(dir: string): number {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name));
    else n += 1;
  }
  return n;
}

/**
 * 备份一份：返回 model-visible 中文文案。
 * memory/ 缺失或 tar 不可用时返回明确错误，不抛异常、不建空包；轮转与打包都在 memory-backups/ 的锁内。
 */
export function backupMemory(keepInput?: unknown): string {
  const keep = normalizeBackupKeep(keepInput);
  if (!fs.existsSync(STORE)) return `备份失败：记忆目录不存在（${STORE}），未创建备份。`;
  const probe = spawnSync("tar", ["--version"], { encoding: "utf8", timeout: 5_000 });
  if (probe.error || probe.status !== 0)
    return "备份失败：PATH 中找不到可用的 tar 命令，未创建备份（本功能不新增 npm 依赖，依赖系统 tar）。";

  const files = countFiles(STORE);
  return withFileLockSync(path.join(BACKUP_DIR, "backup"), () => {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const out = nextBackupPath();
    if (!out) return "备份失败：同一秒内已有 99 份备份，未创建新备份。";
    const tmp = `${out}.tmp-${process.pid}`;
    const res = spawnSync("tar", ["-czf", tmp, "-C", STORE, "."], { encoding: "utf8", timeout: 120_000, killSignal: "SIGKILL" });
    if (res.error || res.status !== 0) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // 临时包可能根本没建出来
      }
      const why = res.error
        ? String((res.error as any).message ?? res.error)
        : (res.stderr || "").trim().split("\n").slice(0, 2).join(" ") || `exit ${res.status}`;
      return `备份失败：tar 打包失败（${why}），未创建备份。`;
    }
    try {
      fs.renameSync(tmp, out);
    } catch (err: any) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // 同上
      }
      return `备份失败：无法写入备份文件（${String(err?.message ?? err)}）。`;
    }
    const size = fs.statSync(out).size;
    const rotation = selectBackupRotation(fs.readdirSync(BACKUP_DIR), keep);
    let removed = 0;
    for (const name of rotation.remove) {
      try {
        fs.unlinkSync(path.join(BACKUP_DIR, name));
        removed += 1;
      } catch {
        // 清理失败不影响刚生成的备份
      }
    }
    return `已备份 ${files} 个文件到 ${out}（${size} 字节）· 现有备份 ${rotation.keep.length} 份（保留 ${keep}）· 清理 ${removed} 份`;
  });
}
