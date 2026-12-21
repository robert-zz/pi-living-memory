/**
 * 存储可移植性：export / import 单文件 JSONL bundle 与导入冲突台账。
 * 依赖 config / paths / manifest / text / stores/entry-store（L4）；扩展壳只做参数接线，不在这里碰参数 schema。
 * 写入段用 withFileLockSync 包住「读库—判定—写库」整段；dry_run 只读盘不写盘（含台账）。
 */
import * as fs from "node:fs";
import * as path from "node:path";

import { clock, logger } from "./config";
import { ACTIVE, validateManifest, type Entry, type Meta } from "./manifest";
import {
  ENTRIES_DIR,
  EXPIRED_DIR,
  IMPORT_CONFLICTS_FILE,
  PROFILE_FILE,
  RECOVERY_DIR,
  STORE,
  SUMMARY_FILE,
  TODO_FILE,
  entryPath,
  withFileLockSync,
  writeAtomic,
} from "./paths";
import { normBody } from "./text";
import { entryStore } from "./stores/entry-store";

const DOC_FILES = [
  { name: "summary.md", file: SUMMARY_FILE },
  { name: "todo.md", file: TODO_FILE },
  { name: "profile.md", file: PROFILE_FILE },
] as const;
type DocName = (typeof DOC_FILES)[number]["name"];

export interface ExportOptions {
  includeExpired?: boolean;
  includeSuperseded?: boolean;
  includeDocs?: boolean;
}

export interface ImportOptions {
  dryRun?: boolean;
  includeDocs?: boolean;
  includeArchive?: boolean;
}

type BundleEntry = { kind: "entry"; id: string; meta: Meta; body: string };
type BundleDoc = { kind: "doc"; name: DocName; content: string };
type ParsedBundle = { entries: BundleEntry[]; docs: BundleDoc[] };
type ConflictRow = { at: string; id: string; local_status: string; remote_body_preview: string; local_body_preview: string };
type LocalHit = { where: "entries" | "expired" | "recovery"; meta: Meta; body: string };

/** 导入冲突条数（lint 顶部显示用）：读台账行数，读失败/无台账按 0 */
export function countImportConflicts(): number {
  try {
    return fs
      .readFileSync(IMPORT_CONFLICTS_FILE, "utf8")
      .split("\n")
      .filter((l) => l.trim()).length;
  } catch {
    return 0;
  }
}

/** 导出单文件 JSONL bundle：不覆盖已存在文件（wx），父目录不存在不创建；失败返回中文文案不抛异常 */
export function exportBundle(fileInput: unknown, opts: ExportOptions = {}): string {
  const raw = typeof fileInput === "string" ? fileInput.trim() : "";
  if (!raw) return "export 必须带 file（目标 JSONL 路径）。";
  const target = path.resolve(raw);
  if (/\.md$/i.test(target)) return "v1 只做 JSONL bundle，Markdown 导出见后续（file 请用 .jsonl 路径）。";
  const dir = path.dirname(target);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
    return `export 失败：父目录不存在（${dir}），未创建目录与文件。`;
  if (fs.existsSync(target)) return `export 失败：目标文件已存在，拒绝覆盖（${target}）。`;

  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const e of entryStore.listFull()) {
    const id = e.meta.id;
    if (!id || seen.has(id)) continue;
    const status = (e.meta.status ?? "").trim();
    const include =
      ACTIVE.has(status) ||
      (!!opts.includeSuperseded && status === "superseded") ||
      (!!opts.includeExpired && status === "expired");
    if (!include) continue;
    entries.push(e);
    seen.add(id);
  }
  if (opts.includeExpired) {
    for (const e of entryStore.listExpired() ?? []) {
      const id = e.meta.id;
      if (!id || seen.has(id)) continue;
      entries.push(e);
      seen.add(id);
    }
  }
  entries.sort((a, b) => (a.meta.id < b.meta.id ? -1 : a.meta.id > b.meta.id ? 1 : 0));

  const docs: BundleDoc[] = [];
  if (opts.includeDocs) {
    for (const d of DOC_FILES) {
      let content: string;
      try {
        content = fs.readFileSync(d.file, "utf8");
      } catch {
        continue;
      }
      docs.push({ kind: "doc", name: d.name, content });
    }
  }

  const lines: string[] = [
    ...entries.map((e): BundleEntry => ({ kind: "entry", id: e.meta.id, meta: e.meta, body: e.body })).map((x) => JSON.stringify(x)),
    ...docs.map((d) => JSON.stringify(d)),
  ];

  let fd: number;
  try {
    fd = fs.openSync(target, "wx");
  } catch (err: any) {
    if (err?.code === "EEXIST") return `export 失败：目标文件已存在，拒绝覆盖（${target}）。`;
    return `export 失败：无法创建目标文件（${String(err?.message ?? err)}）。`;
  }
  try {
    fs.writeFileSync(fd, lines.length ? `${lines.join("\n")}\n` : "");
  } finally {
    fs.closeSync(fd);
  }
  logger.activity(`export file=${target} entries=${entries.length} docs=${docs.length}`);
  return `已导出 ${entries.length} 条条目${docs.length ? ` / ${docs.length} 个文档` : ""} → ${target}（JSONL bundle）`;
}

function metaFrom(raw: unknown): Meta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const meta: Meta = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined) meta[k] = "";
    else meta[k] = typeof v === "string" ? v : String(v);
  }
  return meta;
}

function parseBundle(text: string): { ok: true; bundle: ParsedBundle } | { ok: false; error: string } {
  const entries: BundleEntry[] = [];
  const docs: BundleDoc[] = [];
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const lineNo = i + 1;
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch (err: any) {
      return { ok: false, error: `bundle 第 ${lineNo} 行 JSON 解析失败：${String(err?.message ?? err)}` };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof parsed.kind !== "string")
      return { ok: false, error: `bundle 第 ${lineNo} 行缺少 kind` };
    if (parsed.kind === "entry") {
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      if (!id) return { ok: false, error: `bundle 第 ${lineNo} 行 entry 缺少 id` };
      const meta = metaFrom(parsed.meta);
      if (!meta) return { ok: false, error: `bundle 第 ${lineNo} 行 entry 的 meta 不是对象` };
      if (meta.id && meta.id !== id)
        return { ok: false, error: `bundle 第 ${lineNo} 行 entry 的 id="${id}" 与 meta.id="${meta.id}" 不一致` };
      // 行级 id 是必填主键：meta.id 缺失时补齐，有值且不一致仍报错
      if (!meta.id) meta.id = id;
      if (typeof parsed.body !== "string") return { ok: false, error: `bundle 第 ${lineNo} 行 entry 缺少 body（应为字符串）` };
      entries.push({ kind: "entry", id, meta, body: parsed.body });
    } else if (parsed.kind === "doc") {
      const name = typeof parsed.name === "string" ? parsed.name : "";
      if (!DOC_FILES.some((d) => d.name === name))
        return { ok: false, error: `bundle 第 ${lineNo} 行 doc name="${name}" 不在允许集合（summary.md / todo.md / profile.md）` };
      if (typeof parsed.content !== "string") return { ok: false, error: `bundle 第 ${lineNo} 行 doc 缺少 content（应为字符串）` };
      docs.push({ kind: "doc", name: name as DocName, content: parsed.content });
    } else {
      return { ok: false, error: `bundle 第 ${lineNo} 行 kind="${String(parsed.kind)}" 不认识（只接受 entry / doc）` };
    }
  }
  return { ok: true, bundle: { entries, docs } };
}

function docFile(name: DocName): string {
  return DOC_FILES.find((d) => d.name === name)!.file;
}

function preview(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 80);
}

function linkIds(meta: Meta): string[] {
  return `${meta.supersedes ?? ""} ${meta.superseded_by ?? ""}`
    .split(/[\s,，;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseTime(s: string | undefined): number {
  const t = Date.parse(s ?? "");
  return Number.isFinite(t) ? t : Number.NaN;
}

function localSnapshot(): Map<string, LocalHit> {
  const map = new Map<string, LocalHit>();
  // dry_run 不写盘：entries/ 不存在时不调 listFull()（它会 ensureDirs 建目录），本地按空库处理
  if (fs.existsSync(ENTRIES_DIR)) {
    for (const e of entryStore.listFull()) {
      if (!e.meta.id || map.has(e.meta.id)) continue;
      map.set(e.meta.id, { where: "entries", meta: e.meta, body: e.body });
    }
  }
  for (const e of entryStore.listExpired() ?? []) {
    if (!e.meta.id || map.has(e.meta.id)) continue;
    map.set(e.meta.id, { where: "expired", meta: e.meta, body: e.body });
  }
  for (const id of entryStore.recoverableIds() ?? []) {
    if (map.has(id)) continue;
    let rec: Entry | null = null;
    try {
      rec = JSON.parse(fs.readFileSync(path.join(RECOVERY_DIR, `${id}.json`), "utf8")) as Entry;
    } catch {
      rec = null;
    }
    map.set(id, { where: "recovery", meta: rec?.meta ?? {}, body: rec?.body ?? "" });
  }
  return map;
}

/** 同一 supersede 链里若本地已有 obtained_at 更晚的版本，旧的远端版本按跳过处理（覆盖链跨本地与 bundle） */
function outdatedByLocalChain(remote: BundleEntry, local: Map<string, LocalHit>, bundleById: Map<string, Meta>): boolean {
  const rt = parseTime(remote.meta.obtained_at);
  if (!Number.isFinite(rt)) return false;
  const metaOf = (id: string): Meta | undefined => local.get(id)?.meta ?? bundleById.get(id);
  const allIds = new Set<string>([...local.keys(), ...bundleById.keys(), remote.id]);
  const seen = new Set<string>([remote.id]);
  const queue = [remote.id];
  while (queue.length) {
    const id = queue.shift() as string;
    const m = metaOf(id);
    if (m) {
      for (const n of linkIds(m)) {
        if (seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
      }
    }
    for (const other of allIds) {
      if (seen.has(other)) continue;
      const om = metaOf(other);
      if (om && linkIds(om).includes(id)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  for (const id of seen) {
    if (id === remote.id) continue;
    const hit = local.get(id);
    if (!hit) continue;
    const lt = parseTime(hit.meta.obtained_at);
    if (Number.isFinite(lt) && lt > rt) return true;
  }
  return false;
}

function appendConflicts(rows: ConflictRow[]): void {
  if (!rows.length) return;
  fs.mkdirSync(STORE, { recursive: true });
  fs.appendFileSync(IMPORT_CONFLICTS_FILE, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
}

function runPlan(target: string, bundle: ParsedBundle, opts: ImportOptions, dryRun: boolean): string {
  const local = localSnapshot();
  const bundleById = new Map<string, Meta>();
  for (const item of bundle.entries) if (!bundleById.has(item.id)) bundleById.set(item.id, item.meta);
  const allIds = new Set<string>([...local.keys(), ...bundleById.keys()]);

  let added = 0;
  let skipped = 0;
  let conflicts = 0;
  let invalid = 0;
  const invalidDetails: string[] = [];
  const unparsedLocal: string[] = [];
  const deletedConflictIds: string[] = [];
  const conflictRows: ConflictRow[] = [];
  const toWrite: Array<{ item: BundleEntry; archived: boolean }> = [];
  let docsAdded = 0;
  let docsSkipped = 0;
  let docsConflicts = 0;
  const docsToWrite: BundleDoc[] = [];
  const at = new Date(clock.now()).toISOString();

  for (const item of bundle.entries) {
    const status = (item.meta.status ?? "").trim();
    const archived = status === "superseded" || status === "expired";
    if (archived && !opts.includeArchive) {
      skipped++;
      continue;
    }
    const hit = local.get(item.id);
    if (hit) {
      if (normBody(hit.body) === normBody(item.body)) {
        skipped++;
        continue;
      }
      conflicts++;
      if (hit.where === "recovery") deletedConflictIds.push(item.id);
      conflictRows.push({
        at,
        id: item.id,
        local_status: hit.where === "recovery" ? "deleted" : (hit.meta.status ?? "").trim() || hit.where,
        remote_body_preview: preview(item.body),
        local_body_preview: preview(hit.body),
      });
      continue;
    }
    // 本地已有同 id 文件但 index/expired 解析不进 localSnapshot（坏 frontmatter / 不可读）：按冲突处理，绝不覆盖
    if (fs.existsSync(entryPath(item.id)) || fs.existsSync(path.join(EXPIRED_DIR, `${item.id}.md`))) {
      conflicts++;
      unparsedLocal.push(item.id);
      conflictRows.push({
        at,
        id: item.id,
        local_status: "unparsed",
        remote_body_preview: preview(item.body),
        local_body_preview: "",
      });
      continue;
    }
    const issues = validateManifest(item.meta, { file: item.meta.id ? `entries/${item.meta.id}.md` : "" });
    const errors = issues.filter((i) => i.severity === "error");
    if (errors.length) {
      invalid++;
      invalidDetails.push(`${item.id}（${errors[0].field}: ${errors[0].problem}）`);
      continue;
    }
    if (outdatedByLocalChain(item, local, bundleById)) {
      skipped++;
      continue;
    }
    added++;
    toWrite.push({ item, archived: status === "expired" });
  }

  if (opts.includeDocs) {
    for (const doc of bundle.docs) {
      const file = docFile(doc.name);
      let current: string | null = null;
      try {
        current = fs.readFileSync(file, "utf8");
      } catch {
        current = null;
      }
      if (current === null) {
        docsAdded++;
        docsToWrite.push(doc);
      } else if (current === doc.content) {
        docsSkipped++;
      } else {
        docsConflicts++;
        conflictRows.push({
          at,
          id: `doc:${doc.name}`,
          local_status: "doc",
          remote_body_preview: preview(doc.content),
          local_body_preview: preview(current),
        });
      }
    }
  }

  const dangling: string[] = [];
  // 悬空 superseded_by 检查对全部 bundle entry（含归档/被跳过项）跑，不只对待写入项
  for (const item of bundle.entries) {
    const targetId = (item.meta.superseded_by ?? "").trim();
    if (!targetId) continue;
    for (const ref of linkIds({ superseded_by: targetId })) {
      if (!allIds.has(ref)) dangling.push(`${item.id} → ${ref}`);
    }
  }

  if (!dryRun) {
    fs.mkdirSync(STORE, { recursive: true });
    for (const w of toWrite) entryStore.put({ meta: w.item.meta, body: w.item.body }, { archived: w.archived });
    for (const doc of docsToWrite) writeAtomic(docFile(doc.name), doc.content);
    appendConflicts(conflictRows);
    logger.activity(
      `import file=${target} entries_added=${added} docs_added=${docsAdded} skipped=${skipped + docsSkipped} conflicts=${conflicts + docsConflicts} invalid=${invalid}`,
    );
  }

  const lines: string[] = [];
  lines.push(dryRun ? "import 计划（dry_run=true，未写入）" : "import 结果（dry_run=false，已写入）");
  lines.push(`新增 ${added} / 跳过既有 ${skipped} / 冲突 ${conflicts} / 非法 ${invalid}`);
  if (!opts.includeDocs) lines.push("文档：不导入（include_docs=false）");
  else lines.push(`文档：新增 ${docsAdded} / 跳过 ${docsSkipped} / 冲突 ${docsConflicts}`);
  if (invalidDetails.length) lines.push(`非法明细：${invalidDetails.join("；")}`);
  if (dangling.length) lines.push(`悬空引用 ${dangling.length} 处：${dangling.join("；")}`);
  if (unparsedLocal.length) lines.push(`本地文件存在但无法解析 ${unparsedLocal.length} 条：${unparsedLocal.join("、")}（按冲突处理，未覆盖）`);
  if (deletedConflictIds.length) lines.push(`本地曾删除（recovery/ 有记录）的冲突 id：${deletedConflictIds.join("、")}`);
  if (dryRun) lines.push("冲突明细将在写入时记入 import-conflicts.jsonl，source=lint 查看；确认后用 dry_run=false 执行。");
  else lines.push("冲突明细写入 import-conflicts.jsonl，source=lint 查看；人工处理用 supersede 或删除本地后重导。");
  return lines.join("\n");
}

/** 导入 bundle：默认 dry_run 出计划；dry_run=false 才在文件锁内写入，冲突只记台账不覆盖 */
export function importBundle(fileInput: unknown, opts: ImportOptions = {}): string {
  const raw = typeof fileInput === "string" ? fileInput.trim() : "";
  if (!raw) return "import 必须带 file（bundle 的 JSONL 路径）。";
  const target = path.resolve(raw);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return `import 失败：bundle 文件不存在（${target}）。`;
  let text: string;
  try {
    text = fs.readFileSync(target, "utf8");
  } catch (err: any) {
    return `import 失败：无法读取 bundle（${String(err?.message ?? err)}）。`;
  }
  const parsed = parseBundle(text);
  if (!parsed.ok) return `import 失败：${parsed.error}`;
  const dryRun = opts.dryRun !== false;
  if (dryRun) return runPlan(target, parsed.bundle, opts, true);
  return withFileLockSync(path.join(STORE, "import"), () => runPlan(target, parsed.bundle, opts, false));
}
