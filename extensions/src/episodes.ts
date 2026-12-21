/**
 * 情景记忆：会话转录压缩归档（只读副本）与按需 BM25 检索。
 * 依赖图 L3：只 import paths / config / text / logger；不 import 扩展壳、不 import stores/。
 * 转录不是事实源：不进 entries/、不进简报、永不自动转成条目；写失败只记 activity.log 一行。
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

import { clock, logger, refreshConfig } from "./config";
import { EPISODE_INDEX_FILE, EPISODES_DIR, withFileLockSync } from "./paths";
import { textOf, tokensOf } from "./text";

/** 单条消息 text 上限（字符，含截断省略号） */
const MAX_MSG_CHARS = 2000;
/** 单会话文件解压后上限（字节）；超过后轮转到 <sessionId>-2.jsonl.gz、-3… */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** 索引/追加时解压现有文件的硬上限，防坏文件或伪造大文件撑爆内存 */
const MAX_DECOMPRESS_BYTES = MAX_FILE_BYTES * 4;
/** 检索时最多读盘候选文件数 */
const MAX_CANDIDATE_FILES = 20;
/** 检索时单文件解压输出上限（字节），超出部分不参与本次检索 */
const MAX_SEARCH_GUNZIP_BYTES = 65536;
/** 命中片段长度（字符，含省略号） */
const SNIPPET_CHARS = 120;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
const INDEX_VERSION = 1;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const DAY_MS = 86_400_000;

type EpisodeRole = "user" | "assistant";
type EpisodeLine = { ts: string; role: EpisodeRole; text: string };
type EpisodeMetaEntry = { sessionId: string; cwd: string; started_at: string; updated_at: string; lines: number };
type EpisodeMetaFile = Record<string, EpisodeMetaEntry>;
type EpisodeIndexDoc = { path: string; session: string; scope: string; ts: string; ntok: number; mtime: number };
type EpisodeIndex = { v: number; docs: EpisodeIndexDoc[]; inv: Record<string, number[]> };

/** 暂存的本轮 event.messages（宿主契约：每轮只给本轮消息）；与抽取器的 lastRunMessages 分开，不受 EXTRACT=0 / paused 影响 */
let pendingMessages: any[] = [];
/** 每个会话最近一次成功落盘的批次指纹（role+text 哈希）：agent_settled / session_shutdown 重复冲同一批时去重 */
const flushedFingerprintBySession = new Map<string, string>();

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function sessionIdOf(ctx: any): string {
  try {
    const id = typeof ctx?.sessionManager?.getSessionId === "function" ? ctx.sessionManager.getSessionId() : "";
    const s = String(id ?? "").trim();
    // 会话 id 直接作文件名：拒绝路径分隔符与 ..，防越界写
    if (!s || s === "." || s === ".." || /[\\/]/.test(s)) return "";
    return s;
  } catch {
    return "";
  }
}

function truncateEpisodeText(text: string): string {
  return text.length > MAX_MSG_CHARS ? `${text.slice(0, MAX_MSG_CHARS - 1)}…` : text;
}

/** 批次指纹：只取 role+text（不含落盘时刻 ts），用于同批重复 settle 去重 */
function batchFingerprint(rows: EpisodeLine[]): string {
  let h = 5381;
  for (const r of rows) {
    const s = `${r.role}\u0000${r.text}\u0000`;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return `${rows.length}:${h}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 写文件（0o600）+ 原子 rename；内容可为 Buffer 或字符串 */
function writeAtomicPrivate(file: string, data: Buffer | string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * gzip 解压并截断到 maxBytes：先走 maxOutputLength 硬上限，超限时（Node/Bun 会抛 ERR_BUFFER_TOO_LARGE）
 * 回退为有界解压（用最长可解压的压缩前缀二分，Z_SYNC_FLUSH 允许截断流），避免整文件全量解压撑爆内存；
 * 未知错误降级为空串并记 debug，不向上抛。
 */
function gunzipTruncated(buf: Buffer, maxBytes: number): string {
  try {
    return zlib.gunzipSync(buf, { maxOutputLength: maxBytes }).toString("utf8");
  } catch (err: any) {
    if (err?.code !== "ERR_BUFFER_TOO_LARGE") {
      logger.debug(`episode gunzip failed: ${errText(err)}`);
      return "";
    }
  }
  try {
    let lo = 0;
    let hi = buf.length;
    let best: Buffer | null = null;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      try {
        best = zlib.gunzipSync(buf.subarray(0, mid), {
          finishFlush: zlib.constants.Z_SYNC_FLUSH,
          maxOutputLength: maxBytes,
        });
        lo = mid;
      } catch (err: any) {
        if (err?.code === "ERR_BUFFER_TOO_LARGE") hi = mid - 1;
        else lo = mid + 1;
      }
    }
    return best ? best.subarray(0, maxBytes).toString("utf8") : "";
  } catch (err) {
    logger.debug(`episode gunzip truncated fallback failed: ${errText(err)}`);
    return "";
  }
}

function readMeta(metaPath: string): EpisodeMetaFile {
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: EpisodeMetaFile = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== "object") continue;
      const e = v as Partial<EpisodeMetaEntry>;
      if (typeof e.sessionId !== "string" || typeof e.updated_at !== "string") continue;
      out[k] = {
        sessionId: e.sessionId,
        cwd: typeof e.cwd === "string" ? e.cwd : "",
        started_at: typeof e.started_at === "string" ? e.started_at : "",
        updated_at: e.updated_at,
        lines: Number.isFinite(e.lines) ? Number(e.lines) : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** 某月目录下同一会话的所有 gz 文件，按后缀序号（无后缀=1，-2=2…）排序 */
function listSessionFiles(dir: string, sessionId: string): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const re = new RegExp(`^${escapeRegExp(sessionId)}(?:-(\\d+))?\\.jsonl\\.gz$`);
  return names
    .map((name) => {
      const m = re.exec(name);
      if (!m) return null;
      return { abs: path.join(dir, name), n: m[1] ? Number(m[1]) : 1 };
    })
    .filter((x): x is { abs: string; n: number } => x !== null)
    .sort((a, b) => a.n - b.n)
    .map((x) => x.abs);
}

function nextRotatedPath(dir: string, sessionId: string, existing: string[]): string {
  let max = 1;
  for (const f of existing) {
    const m = new RegExp(`^${escapeRegExp(sessionId)}(?:-(\\d+))?\\.jsonl\\.gz$`).exec(path.basename(f));
    if (m) max = Math.max(max, m[1] ? Number(m[1]) : 1);
  }
  return path.join(dir, `${sessionId}-${max + 1}.jsonl.gz`);
}

function enumerateMonthDirs(): string[] {
  const dirs: string[] = [];
  let years: fs.Dirent[] = [];
  try {
    years = fs.readdirSync(EPISODES_DIR, { withFileTypes: true });
  } catch {
    return dirs;
  }
  for (const y of years) {
    if (!y.isDirectory() || !/^\d{4}$/.test(y.name)) continue;
    const ydir = path.join(EPISODES_DIR, y.name);
    let months: fs.Dirent[] = [];
    try {
      months = fs.readdirSync(ydir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const m of months) {
      if (!m.isDirectory() || !/^\d{2}$/.test(m.name)) continue;
      dirs.push(path.join(ydir, m.name));
    }
  }
  dirs.sort();
  return dirs;
}

type EpisodeFileRef = { abs: string; rel: string; dir: string; name: string };

function enumerateEpisodeFiles(): EpisodeFileRef[] {
  const out: EpisodeFileRef[] = [];
  for (const dir of enumerateMonthDirs()) {
    const relDir = path.relative(EPISODES_DIR, dir).split(path.sep).join("/");
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const f of entries) {
      if (!f.isFile() || !f.name.endsWith(".jsonl.gz")) continue;
      out.push({ abs: path.join(dir, f.name), rel: `${relDir}/${f.name}`, dir, name: f.name });
    }
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

function sessionForFile(name: string, meta: EpisodeMetaFile): { session: string; cwd: string } {
  const stem = name.replace(/\.jsonl\.gz$/, "");
  const exact = meta[stem];
  if (exact) return { session: stem, cwd: exact.cwd || "" };
  const keys = Object.keys(meta).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (new RegExp(`^${escapeRegExp(k)}-\\d+$`).test(stem)) return { session: k, cwd: meta[k].cwd || "" };
  }
  return { session: stem.replace(/-\d+$/, ""), cwd: "" };
}

function scopeFromCwd(cwd: string): string {
  const base = cwd ? path.basename(cwd) : "";
  return base ? `project:${base}` : "global";
}

/** 与 scope.ts 的 inScope 同口径：global 恒可见；project/workspace 用 path.basename(cwd) 精确匹配 */
function visibleForCwd(scope: string, cwd?: string): boolean {
  const s = scope || "global";
  if (s === "global") return true;
  if (!cwd) return true;
  const base = path.basename(cwd);
  if (!base) return true;
  return s
    .split(",")
    .map((t) => t.trim().replace(/^(?:workspace|project):/, ""))
    .some((t) => t !== "" && t === base);
}

function readEpisodeRows(abs: string, maxBytes: number): EpisodeLine[] | null {
  try {
    const buf = fs.readFileSync(abs);
    const text = gunzipTruncated(buf, maxBytes);
    const rows: EpisodeLine[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (!obj || typeof obj.text !== "string") continue;
        if (obj.role !== "user" && obj.role !== "assistant") continue;
        rows.push({ ts: typeof obj.ts === "string" ? obj.ts : "", role: obj.role, text: obj.text });
      } catch {
        /* 坏行跳过，不拖垮整文件 */
      }
    }
    return rows;
  } catch {
    return null;
  }
}

/** agent_end：暂存本轮 event.messages（不改抽取器的 lastRunMessages） */
export function noteEpisodeEnd(messages: any[] | null): void {
  pendingMessages = Array.isArray(messages) ? messages : [];
}

function writeEpisodeRows(ctx: any, sessionId: string, rows: EpisodeLine[], now: number): void {
  const d = new Date(now);
  const yyyy = String(d.getUTCFullYear());
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dir = path.join(EPISODES_DIR, yyyy, mm);
  // 目录懒创建并收紧为 0o700；已存在的目录不改权限（只读盘场景下 chmod 会绕过只读）
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cwd = typeof ctx?.cwd === "string" ? ctx.cwd : "";
  const base = path.join(dir, `${sessionId}.jsonl.gz`);
  const newText = `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`;

  // 同一会话的读—追加—重写共用 base 路径的锁（轮转后目标变了也串行）
  withFileLockSync(base, () => {
    const existing = listSessionFiles(dir, sessionId);
    let target = existing.length ? existing[existing.length - 1] : base;
    let existingText = "";
    if (existing.length) {
      existingText = gunzipTruncated(fs.readFileSync(target), MAX_DECOMPRESS_BYTES);
    }
    const merged = `${existingText && !existingText.endsWith("\n") ? `${existingText}\n` : existingText}${newText}`;
    let content = merged;
    if (existing.length && Buffer.byteLength(merged, "utf8") > MAX_FILE_BYTES) {
      target = nextRotatedPath(dir, sessionId, existing);
      content = newText;
    }
    writeAtomicPrivate(target, zlib.gzipSync(Buffer.from(content, "utf8")));

    const metaPath = path.join(dir, "meta.json");
    withFileLockSync(metaPath, () => {
      const meta = readMeta(metaPath);
      const prev = meta[sessionId];
      const stamp = new Date(now).toISOString();
      meta[sessionId] = {
        sessionId,
        cwd: cwd || prev?.cwd || "",
        started_at: prev?.started_at || stamp,
        updated_at: stamp,
        lines: (prev?.lines ?? 0) + rows.length,
      };
      writeAtomicPrivate(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    });
  });
}

/**
 * agent_settled / session_shutdown：把暂存的本轮消息增量落盘（event.messages 就是本轮增量）。
 * 同批重复冲（agent_settled 后又 session_shutdown）按批次指纹去重。
 * 不受 isPaused() / LIVING_MEMORY_EXTRACT=0 影响；episodeDays <= 0 或无效会话不写；
 * opts.final 时无论是否提前返回都无条件清空暂存与指纹表项；异常只记一行 activity.log。
 */
export function flushEpisodes(ctx: any, opts: { final?: boolean } = {}): void {
  const sessionId = sessionIdOf(ctx);
  try {
    if (!(refreshConfig().episodeDays > 0)) return;
    if (!sessionId) return;
    const msgs = pendingMessages;
    const now = clock.now();
    const ts = new Date(now).toISOString();
    const rows: EpisodeLine[] = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      const role = m?.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = textOf(m).trim();
      if (!text) continue;
      rows.push({ ts, role, text: truncateEpisodeText(text) });
    }
    if (!rows.length) return;
    const fingerprint = batchFingerprint(rows);
    if (flushedFingerprintBySession.get(sessionId) === fingerprint) return;
    try {
      writeEpisodeRows(ctx, sessionId, rows, now);
      flushedFingerprintBySession.set(sessionId, fingerprint);
    } catch (err) {
      logger.activity(`episode write failed session=${sessionId} err=${errText(err)}`);
    }
  } finally {
    if (opts.final) {
      pendingMessages = [];
      if (sessionId) flushedFingerprintBySession.delete(sessionId);
    }
  }
}

function buildIndex(): EpisodeIndex {
  const files = enumerateEpisodeFiles();
  if (!files.length) {
    // 空库：不创建 STORE 目录、不落 episode-index.json；下次有文件时再懒建
    return { v: INDEX_VERSION, docs: [], inv: {} };
  }
  const metaByDir = new Map<string, EpisodeMetaFile>();
  const docs: EpisodeIndexDoc[] = [];
  const inv: Record<string, number[]> = {};

  for (const f of files) {
    if (!metaByDir.has(f.dir)) metaByDir.set(f.dir, readMeta(path.join(f.dir, "meta.json")));
    const meta = metaByDir.get(f.dir) ?? {};
    const { session, cwd } = sessionForFile(f.name, meta);
    let mtime = 0;
    try {
      mtime = fs.statSync(f.abs).mtimeMs;
    } catch {
      continue;
    }
    const rows = readEpisodeRows(f.abs, MAX_DECOMPRESS_BYTES);
    if (!rows) {
      // 不可读文件占位：保持 docs 与文件集合一一对应，索引可收敛而不再每次检索重建
      docs.push({ path: f.rel, session, scope: scopeFromCwd(cwd), ts: "", ntok: 0, mtime });
      continue;
    }
    const toks = new Set<string>();
    let lastTs = "";
    for (const r of rows) {
      for (const t of tokensOf(r.text)) toks.add(t);
      if (r.ts) lastTs = r.ts;
    }
    const docIdx = docs.length;
    docs.push({ path: f.rel, session, scope: scopeFromCwd(cwd), ts: lastTs, ntok: toks.size, mtime });
    const list = [...toks];
    for (const t of list) {
      const arr = inv[t];
      if (arr) arr.push(docIdx);
      else inv[t] = [docIdx];
    }
  }
  const index: EpisodeIndex = { v: INDEX_VERSION, docs, inv };
  try {
    fs.mkdirSync(path.dirname(EPISODE_INDEX_FILE), { recursive: true });
    writeAtomicPrivate(EPISODE_INDEX_FILE, `${JSON.stringify(index)}\n`);
  } catch {
    /* 索引写不进去（只读盘）：本次检索仍用内存里的表，下次再试 */
  }
  return index;
}

function loadIndex(): EpisodeIndex | null {
  try {
    const raw = JSON.parse(fs.readFileSync(EPISODE_INDEX_FILE, "utf8"));
    if (!raw || raw.v !== INDEX_VERSION || !Array.isArray(raw.docs) || !raw.inv || typeof raw.inv !== "object") return null;
    const files = enumerateEpisodeFiles();
    if (files.length !== raw.docs.length) return null;
    const byPath = new Map(files.map((f) => [f.rel, f]));
    for (const d of raw.docs as EpisodeIndexDoc[]) {
      if (!d || typeof d.path !== "string" || typeof d.mtime !== "number") return null;
      const f = byPath.get(d.path);
      if (!f) return null;
      let st: fs.Stats;
      try {
        st = fs.statSync(f.abs);
      } catch {
        return null;
      }
      if (st.mtimeMs !== d.mtime) return null;
    }
    return raw as EpisodeIndex;
  } catch {
    return null;
  }
}

function removeDocsFromIndex(relPaths: Set<string>): void {
  if (!relPaths.size || !fs.existsSync(EPISODE_INDEX_FILE)) return;
  try {
    withFileLockSync(EPISODE_INDEX_FILE, () => {
      const raw = JSON.parse(fs.readFileSync(EPISODE_INDEX_FILE, "utf8"));
      if (!raw || raw.v !== INDEX_VERSION || !Array.isArray(raw.docs) || !raw.inv || typeof raw.inv !== "object") return;
      const keep: EpisodeIndexDoc[] = [];
      const map = new Map<number, number>();
      raw.docs.forEach((d: EpisodeIndexDoc, oldIdx: number) => {
        if (d && typeof d.path === "string" && !relPaths.has(d.path)) {
          map.set(oldIdx, keep.length);
          keep.push(d);
        }
      });
      if (keep.length === raw.docs.length) return;
      const inv: Record<string, number[]> = {};
      for (const [tok, idxs] of Object.entries(raw.inv)) {
        if (!Array.isArray(idxs)) continue;
        const next: number[] = [];
        for (const old of idxs) {
          const ni = map.get(Number(old));
          if (ni !== undefined) next.push(ni);
        }
        if (next.length) inv[tok] = next;
      }
      writeAtomicPrivate(EPISODE_INDEX_FILE, `${JSON.stringify({ v: INDEX_VERSION, docs: keep, inv })}\n`);
    });
  } catch {
    /* 派生索引损坏：留给下次检索整表重建 */
  }
}

export type EpisodeSearchOptions = { cwd?: string; days?: number; limit?: number };

function formatEpisodeDate(ts: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(ts) ? ts.slice(0, 10) : "";
}

function snippetOf(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > SNIPPET_CHARS ? `${s.slice(0, SNIPPET_CHARS - 1)}…` : s;
}

/**
 * source=episodes：按需 BM25 检索会话原文片段（只读，不写 miss.log）。
 * 输出每行 `YYYY-MM-DD <session 前 8 位> <片段 ≤120 字>`；无命中返回「无命中」。
 */
export function searchEpisodes(query: string, opts: EpisodeSearchOptions = {}): string {
  const cfgNow = refreshConfig();
  if (opts.days !== undefined) {
    const daysRaw = Number(opts.days);
    if (!Number.isFinite(daysRaw) || daysRaw <= 0)
      return `source=episodes 的 days 必须是 > 0 的数字（当前 ${String(opts.days)}；不传表示不额外限窗）。`;
  }
  if (opts.limit !== undefined) {
    const limitRaw = Number(opts.limit);
    if (!Number.isFinite(limitRaw) || limitRaw <= 0)
      return `source=episodes 的 limit 必须是 > 0 的数字（当前 ${String(opts.limit)}；默认 ${DEFAULT_LIMIT}，上限 ${MAX_LIMIT}）。`;
  }
  if (!(cfgNow.episodeDays > 0)) return "无命中";
  const q = String(query ?? "").trim();
  if (!q) return "无命中";
  const qToks = tokensOf(q);
  if (!qToks.length) return "无命中";
  const index = loadIndex() ?? buildIndex();
  if (!index.docs.length) return "无命中";

  const candSet = new Set<number>();
  for (const t of qToks) for (const i of index.inv[t] ?? []) if (typeof i === "number" && index.docs[i]) candSet.add(i);
  if (!candSet.size) return "无命中";

  const now = clock.now();
  const retentionMs = cfgNow.episodeDays * DAY_MS;
  const windowMs = opts.days !== undefined ? Number(opts.days) * DAY_MS : null;
  const candidates = [...candSet]
    .map((i) => index.docs[i])
    .filter((d) => visibleForCwd(d.scope, opts.cwd))
    .filter((d) => {
      const t = Date.parse(d.ts);
      if (!Number.isFinite(t)) return false;
      const age = now - t;
      if (age > retentionMs) return false;
      if (windowMs !== null && age > windowMs) return false;
      return true;
    })
    .sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0) || a.path.localeCompare(b.path))
    .slice(0, MAX_CANDIDATE_FILES);
  if (!candidates.length) return "无命中";

  const N = index.docs.length;
  const avgdl = Math.max(1, index.docs.reduce((sum, d) => sum + (Number.isFinite(d.ntok) ? d.ntok : 0), 0) / N);
  const dfOf = (t: string): number => {
    const arr = index.inv[t];
    return Array.isArray(arr) ? arr.length : 0;
  };
  type Hit = { ts: string; session: string; text: string; score: number };
  const hits: Hit[] = [];
  for (const doc of candidates) {
    const rows = readEpisodeRows(path.join(EPISODES_DIR, doc.path), MAX_SEARCH_GUNZIP_BYTES);
    if (!rows) continue;
    for (const r of rows) {
      if (!r.text) continue;
      const lineToks = tokensOf(r.text);
      if (!lineToks.length) continue;
      const tf = new Map<string, number>();
      for (const t of lineToks) tf.set(t, (tf.get(t) ?? 0) + 1);
      const dl = lineToks.length;
      let score = 0;
      for (const t of qToks) {
        const f = tf.get(t);
        if (!f) continue;
        const df = dfOf(t);
        if (!df) continue;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const weight = (f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgdl));
        score += idf * weight;
      }
      if (score > 0) hits.push({ ts: r.ts || doc.ts, session: doc.session, text: r.text, score });
    }
  }
  if (!hits.length) return "无命中";
  hits.sort((a, b) => b.score - a.score || (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0));
  const limit = opts.limit !== undefined ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(Number(opts.limit)))) : DEFAULT_LIMIT;
  const lines = hits
    .filter((h) => formatEpisodeDate(h.ts) !== "")
    .slice(0, limit)
    .map((h) => `${formatEpisodeDate(h.ts)} ${h.session.slice(0, 8)} ${snippetOf(h.text)}`);
  return lines.length ? lines.join("\n") : "无命中";
}

/**
 * 保留期清理：按 meta.json.updated_at 判老，删整文件 + 清 meta 条目 + 清索引对应 doc。
 * dry=true 只列；真的删了才记 `episode prune n=N`（N=0 不记）。
 */
/** 读—改—写 meta.json 并持目录级锁；mutate 返回 true 才写盘 */
function updateMetaLocked(metaPath: string, mutate: (meta: EpisodeMetaFile) => boolean): void {
  try {
    withFileLockSync(metaPath, () => {
      const meta = readMeta(metaPath);
      if (mutate(meta)) writeAtomicPrivate(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    });
  } catch {
    /* meta 清不掉：文件已删，下次检索/清理再收敛 */
  }
}

export function pruneEpisodes(days: number, dry: boolean): string {
  const d = Number(days);
  if (!Number.isFinite(d) || d <= 0) return `episode_prune 跳过：days 必须 > 0（当前 ${days}；0 表示关闭归档）。`;
  const cutoff = clock.now() - d * DAY_MS;
  type Plan = { dir: string; sessionId: string; metaPath: string; files: string[] };
  const plans: Plan[] = [];
  for (const dir of enumerateMonthDirs()) {
    const metaPath = path.join(dir, "meta.json");
    const meta = readMeta(metaPath);
    for (const [sessionId, entry] of Object.entries(meta)) {
      const updated = Date.parse(entry.updated_at);
      if (!Number.isFinite(updated) || updated >= cutoff) continue;
      const files = listSessionFiles(dir, sessionId).map((abs) => path.relative(EPISODES_DIR, abs).split(path.sep).join("/"));
      plans.push({ dir, sessionId, metaPath, files });
    }
  }
  const filePlan = plans.flatMap((p) => p.files);
  const header = (dry ? "episode_prune（dry_run=true）将删除" : "episode_prune（dry_run=false）已删除");
  if (!filePlan.length) {
    // 即使没有可删文件，也顺手清掉无文件的过期 meta 条目（仅非 dry）
    if (!dry) {
      const byDir = new Map<string, Plan[]>();
      for (const p of plans) {
        const arr = byDir.get(p.dir) ?? [];
        arr.push(p);
        byDir.set(p.dir, arr);
      }
      for (const [dir, arr] of byDir) {
        const metaPath = path.join(dir, "meta.json");
        updateMetaLocked(metaPath, (meta) => {
          let changed = false;
          for (const p of arr) {
            if (meta[p.sessionId]) {
              delete meta[p.sessionId];
              changed = true;
            }
          }
          return changed;
        });
      }
    }
    return `没有超过保留期（${d} 天）的会话归档（episode_prune）。`;
  }
  const listing = `${filePlan.slice(0, 10).join("\n")}${filePlan.length > 10 ? `\n…（共 ${filePlan.length} 个文件）` : ""}`;
  if (dry) return `${header} ${filePlan.length} 个文件（保留期 ${d} 天）：\n${listing}`;

  const deleted: string[] = [];
  const deletedByDir = new Map<string, Set<string>>();
  for (const p of plans) {
    if (!p.files.length) {
      const set = deletedByDir.get(p.dir) ?? new Set<string>();
      set.add(p.sessionId);
      deletedByDir.set(p.dir, set);
      continue;
    }
    let allOk = true;
    // 与 writeEpisodeRows 共用同一把锁：捕获侧始终锁会话 base 路径（轮转写入也在同一锁内）
    const baseLock = path.join(p.dir, `${p.sessionId}.jsonl.gz`);
    try {
      withFileLockSync(baseLock, () => {
        for (const rel of p.files) {
          try {
            fs.unlinkSync(path.join(EPISODES_DIR, rel));
            deleted.push(rel);
          } catch {
            allOk = false;
          }
        }
      });
    } catch {
      allOk = false;
    }
    if (allOk) {
      const set = deletedByDir.get(p.dir) ?? new Set<string>();
      set.add(p.sessionId);
      deletedByDir.set(p.dir, set);
    }
  }
  for (const [dir, sessions] of deletedByDir) {
    const metaPath = path.join(dir, "meta.json");
    updateMetaLocked(metaPath, (meta) => {
      let changed = false;
      for (const sid of sessions) {
        if (meta[sid]) {
          delete meta[sid];
          changed = true;
        }
      }
      return changed;
    });
  }
  removeDocsFromIndex(new Set(deleted));
  if (deleted.length > 0) logger.activity(`episode prune n=${deleted.length}`);
  if (!deleted.length) return `没有超过保留期（${d} 天）的会话归档（episode_prune）。`;
  const delListing = `${deleted.slice(0, 10).join("\n")}${deleted.length > 10 ? `\n…（共 ${deleted.length} 个文件）` : ""}`;
  return `${header} ${deleted.length} 个文件（保留期 ${d} 天）：\n${delListing}`;
}
