// Optional source check. No governance imports, context, state, or writes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { TextDecoder } from "node:util";

const LIMITS = Object.freeze({ maxFiles: 256, maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024, maxEntries: 2048 });
const MAP_BYTES = 256 * 1024;
const MAX_SAMPLES = 100;
const PRIVATE = /^(?:\.git|\.project-gov|node_modules|\.aws|\.ssh|\.codex|\.env(?:\..*)?|credentials(?:\.json)?|id_rsa|id_ed25519)$/i;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fault = (code) => { throw new Error(code); };
const same = (a, b, full = true) => a === null || b === null ? a === b
  : ["dev", "ino", "mode", ...(full ? ["size", "mtimeNs", "ctimeNs"] : [])]
    .every((k) => a[k] === b[k]);

function relative(value) {
  if (typeof value !== "string" || !value || Buffer.byteLength(value) > 1024
    || /[\\:\x00-\x1f\x7f]/.test(value) || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) fault("unsafe_path");
  const parts = value.split("/");
  if (parts.some((v) => !v || v === "." || v === ".." || /[. ]$/.test(v)
    || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(v))) fault("unsafe_path");
  if (parts.some((v) => PRIVATE.test(v)) || /\.(?:pem|key|p12|pfx)$/i.test(value)) fault("private_source_path");
  return value;
}

function validateBaseline(v) {
  if (!plain(v) || Object.keys(v).some((k) => !["scope", "verified_at", "files", "directories", "unknowns"].includes(k))) fault("invalid_baseline_fields");
  if (typeof v.scope !== "string" || !v.scope.trim() || v.scope.length > 1024) fault("invalid_scope");
  if (typeof v.verified_at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v.verified_at)
    || !Number.isFinite(Date.parse(v.verified_at)) || new Date(v.verified_at).toISOString().replace(".000Z", "Z") !== v.verified_at.replace(".000Z", "Z")) fault("invalid_verified_at");
  if (!Array.isArray(v.files) || !v.files.length || v.files.length > LIMITS.maxFiles) fault("missing_or_excessive_file_baseline");
  const seen = new Set();
  const unique = (name) => {
    const key = process.platform === "win32" ? name.toLowerCase() : name;
    if (seen.has(key)) fault("duplicate_baseline_path");
    seen.add(key);
  };
  for (const f of v.files) {
    if (!plain(f) || Object.keys(f).some((k) => !["path", "sha256"].includes(k)) || !/^[0-9a-f]{64}$/i.test(f.sha256 || "")) fault("invalid_file_baseline");
    unique(relative(f.path));
  }
  if (v.directories !== undefined && (!Array.isArray(v.directories) || v.directories.length > 32)) fault("invalid_directory_baseline");
  let members = 0;
  for (const d of v.directories || []) {
    if (!plain(d) || Object.keys(d).some((k) => !["path", "members"].includes(k)) || !Array.isArray(d.members)) fault("invalid_directory_baseline");
    unique(relative(d.path));
    const names = new Set();
    for (const m of d.members) {
      if (typeof m !== "string") fault("invalid_member_baseline");
      const name = m.endsWith("/") ? m.slice(0, -1) : m;
      // Names only: membership checks do not open children or read their contents.
      if (!name || /[/\\:\x00-\x1f]/.test(name) || [".", ".."].includes(name)) fault("invalid_member_baseline");
      const key = process.platform === "win32" ? name.toLowerCase() : name;
      if (names.has(key)) fault("duplicate_member_baseline");
      names.add(key);
      if (++members > LIMITS.maxEntries) fault("member_baseline_budget_exceeded");
    }
  }
  if (v.unknowns !== undefined && (!Array.isArray(v.unknowns) || v.unknowns.length > 32
    || v.unknowns.some((s) => typeof s !== "string" || !s.trim() || s.length > 512))) fault("invalid_unknowns");
  return v;
}

export function checkCodeMap(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const result = { tool: "project-gov", command: "check-map", root, map: null,
    status: "unknown", complete: false, scope: null, verified_at: null,
    semantic_checked_by_tool: false, atomic_snapshot: false,
    files: [], directories: [], declared_unknowns: [], issues: [], issue_count: 0,
    truncated: false, not_checked: ["semantics, runtime wiring, dependencies and environment", "unlisted source bytes and nested directory membership"],
    usage: { files: 0, source_bytes: 0, entries: 0 }, limits: {} };
  let incomplete = false, changed = false;
  const observations = new Map();
  const issue = (code, rel = null, uncertainty = true) => {
    if (uncertainty) incomplete = true; else changed = true;
    result.issue_count++;
    if (result.issues.length < MAX_SAMPLES) result.issues.push({ code, ...(rel ? { path: rel } : {}) });
    else result.truncated = true;
  };
  const stat = (abs) => {
    try { return fs.lstatSync(abs, { bigint: true }); }
    catch (e) { if (e.code === "ENOENT") return null; fault("path_read_failed"); }
  };
  const observe = (abs, s, full, rel) => {
    const old = observations.get(abs);
    if (old && !same(old.stat, s, old.full || full)) fault("changed_during_check");
    observations.set(abs, { stat: s, full: full || old?.full || false, rel });
  };
  const guard = (rel) => {
    const abs = path.join(root, ...rel.split("/"));
    const anchor = path.parse(abs).root;
    let current = anchor;
    const segments = path.relative(anchor, abs).split(path.sep);
    for (let i = 0; i < segments.length; i++) {
      current = path.join(current, segments[i]);
      const s = stat(current), leaf = i === segments.length - 1;
      if (s?.isSymbolicLink()) fault("path_redirected");
      if (!leaf && (!s || !s.isDirectory())) {
        if (!s && (current === root || current.startsWith(root + path.sep))) {
          observe(current, null, true, rel);
          return { abs, stat: null };
        }
        fault("parent_not_directory");
      }
      if (!leaf) observe(current, s, false, rel);
      else return { abs, stat: s };
    }
    fault("unsafe_path");
  };
  const read = (rel, max, source = false) => {
    const before = guard(rel);
    if (!before.stat) { observe(before.abs, null, true, rel); return null; }
    if (!before.stat.isFile()) fault("source_not_plain_file");
    if (before.stat.size > BigInt(max)) fault(source ? "source_byte_budget_exceeded" : "map_byte_budget_exceeded");
    let fd;
    try {
      fd = fs.openSync(before.abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const opened = fs.fstatSync(fd, { bigint: true });
      if (!same(before.stat, opened)) fault("changed_before_read");
      const hash = crypto.createHash("sha256"), chunks = [], buffer = Buffer.alloc(Math.min(65536, max + 1));
      let total = 0;
      while (total <= max) {
        const n = fs.readSync(fd, buffer, 0, Math.min(buffer.length, max + 1 - total), null);
        if (!n) break;
        total += n;
        if (source) result.usage.source_bytes += n;
        if (total > max) fault(source ? "source_byte_budget_exceeded" : "map_byte_budget_exceeded");
        hash.update(buffer.subarray(0, n));
        if (!source) chunks.push(Buffer.from(buffer.subarray(0, n)));
      }
      const after = guard(rel);
      if (!same(opened, fs.fstatSync(fd, { bigint: true })) || !same(opened, after.stat)) fault("changed_during_read");
      observe(before.abs, opened, true, rel);
      return { sha256: hash.digest("hex"), bytes: total, content: source ? null : Buffer.concat(chunks) };
    } finally { if (fd !== undefined) fs.closeSync(fd); }
  };
  try {
    for (const [key, ceiling] of Object.entries(LIMITS)) {
      const value = options[key] === undefined ? ceiling : Number(options[key]);
      if (!Number.isSafeInteger(value) || value < 1 || value > ceiling) fault("invalid_scan_budget");
      result.limits[key] = value;
    }
    const rootStat = stat(root);
    if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) fault("root_not_plain_directory");
    result.map = relative(options.map);
    const body = read(result.map, MAP_BYTES);
    if (!body) fault("map_missing");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body.content);
    const blocks = [...text.matchAll(/^```pde-code-map-v1\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
    if (blocks.length !== 1) fault(blocks.length ? "ambiguous_source_baseline" : "source_baseline_missing");
    let baseline;
    try { baseline = JSON.parse(blocks[0][1]); } catch { fault("source_baseline_invalid_json"); }
    baseline = validateBaseline(baseline);
    result.scope = baseline.scope;
    result.verified_at = baseline.verified_at;
    result.declared_unknowns = baseline.unknowns || [];
    if (result.declared_unknowns.length) issue("declared_unknown_relations");
    for (const f of baseline.files) {
      const row = { path: f.path, status: "unknown" };
      result.files.push(row);
      try {
        if (result.usage.files >= result.limits.maxFiles) fault("file_budget_exceeded");
        result.usage.files++;
        const remaining = Math.min(result.limits.maxFileBytes, result.limits.maxTotalBytes - result.usage.source_bytes);
        if (remaining < 0) fault("source_byte_budget_exceeded");
        const found = read(f.path, remaining, true);
        if (!found) { row.status = "missing"; issue("source_missing", f.path, false); }
        else {
          row.actual_sha256 = found.sha256;
          row.bytes = found.bytes;
          row.status = found.sha256 === f.sha256.toLowerCase() ? "match" : "changed";
          if (row.status === "changed") issue("source_changed", f.path, false);
        }
      } catch (e) { issue(safeCode(e), f.path); }
    }
    for (const d of baseline.directories || []) {
      const row = { path: d.path, status: "unknown", checked_members: [] };
      result.directories.push(row);
      let dir;
      try {
        const before = guard(d.path);
        observe(before.abs, before.stat, true, d.path);
        if (!before.stat) { row.status = "missing"; issue("directory_missing", d.path, false); continue; }
        if (!before.stat.isDirectory()) fault("scope_not_plain_directory");
        dir = fs.opendirSync(before.abs, { bufferSize: 32 });
        let entry;
        while ((entry = dir.readSync())) {
          if (++result.usage.entries > result.limits.maxEntries) fault("membership_budget_exceeded");
          if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) fault("scope_member_not_plain");
          row.checked_members.push(entry.name + (entry.isDirectory() ? "/" : ""));
        }
        row.checked_members.sort();
        if (!same(before.stat, guard(d.path).stat)) fault("changed_during_enumeration");
        const actual = new Set(row.checked_members), expected = new Set(d.members);
        row.added = row.checked_members.filter((v) => !expected.has(v));
        row.removed = d.members.filter((v) => !actual.has(v)).sort();
        row.status = row.added.length || row.removed.length ? "changed" : "match";
        if (row.status === "changed") issue("directory_members_changed", d.path, false);
      } catch (e) { issue(safeCode(e), d.path); }
      finally {
        if (dir) { try { dir.closeSync(); } catch { issue("directory_close_failed", d.path); } }
      }
    }
  } catch (e) { issue(safeCode(e), result.map); }
  // Recheck observed identities and source/directory stats independently of governance.
  for (const [abs, record] of observations) {
    try { if (!same(record.stat, stat(abs), record.full)) issue("changed_during_check", record.rel); }
    catch { issue("final_recheck_failed", record.rel); }
  }
  result.complete = !incomplete;
  result.status = incomplete ? "unknown" : changed ? "stale" : "current_scoped";
  return result;
}

function safeCode(error) {
  const message = error?.message || "";
  return /^[a-z_]+$/.test(message) ? message : "read_or_format_failed";
}
