import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkCodeMap } from "../scripts/project-code-map.mjs";
import { createProject, removeProject, write, sha256, runProjectGov, propose, apply, writeIndex } from "./helpers/project-gov-v038-harness.mjs";

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mapPath = "docs/map.md";
const paths = ["src/entry.mjs", "src/routes.mjs", "src/config.mjs", "src/implementation.mjs", "src/consumer.mjs"];
function fixture(t) {
  const root = createProject("code-map");
  t.after(() => removeProject(root));
  for (const p of paths) write(root, p, `export const value = ${JSON.stringify(p)};\n`);
  return root;
}
function baseline(root, extra = {}) {
  return { scope: "entry/register/config/implementation/consumer; src direct membership",
    verified_at: new Date().toISOString(),
    files: paths.map((p) => ({ path: p, sha256: sha256(fs.readFileSync(path.join(root, p))) })),
    directories: [{ path: "src", members: paths.map((p) => path.basename(p)).sort() }], ...extra };
}
function save(root, value = baseline(root)) {
  return write(root, mapPath, `# Module\n\n\`\`\`pde-code-map-v1\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`);
}
function check(root, extra = {}) { return checkCodeMap({ root, map: mapPath, ...extra }); }
function cli(root, extra = []) { return runProjectGov("check-map", root, ["--map", mapPath, ...extra]); }
function bytes(root) {
  const result = {};
  function walk(dir) {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p); else result[path.relative(root, p)] = sha256(fs.readFileSync(p));
    }
  }
  walk(root); return result;
}
function stableInspection(report) {
  const copy=structuredClone(report);
  delete copy.generated_at;
  delete copy.inspection_epoch.id;
  delete copy.inspection_epoch.seal.epoch_id;
  return copy;
}
const codes = (r) => r.issues.map((i) => i.code);
const action = { kind: "replace_line_contains", path: "STATUS.md", contains: "| 回归 |", replacement: "| 回归 | 新状态 | 隔离验证 |" };

test("real check-map CLI reports scoped current without writes or governance cache", (t) => {
  const root = fixture(t); save(root); const before = bytes(root);
  const r = cli(root);
  assert.equal(r.status, 0, r.raw); assert.equal(r.json.status, "current_scoped");
  assert.equal(r.json.complete, true); assert.equal(r.json.semantic_checked_by_tool, false);
  assert.equal(r.json.atomic_snapshot, false); assert.equal(r.json.files.length, 5);
  assert.deepEqual(bytes(root), before); assert.equal(fs.existsSync(path.join(root, ".project-gov")), false);
});

test("entry, registration, config, implementation and consumer changes each invalidate only their map", (t) => {
  const root = fixture(t); save(root);
  for (const p of paths) {
    const old = fs.readFileSync(path.join(root, p));
    write(root, p, "changed\n");
    const r = cli(root); assert.equal(r.status, 1, r.raw);
    assert.equal(r.json.status, "stale"); assert.equal(r.json.complete, true);
    assert.equal(r.json.files.find((f) => f.path === p).status, "changed");
    fs.writeFileSync(path.join(root, p), old);
  }
});

test("known file deletion and direct member addition/removal are reported", (t) => {
  const root = fixture(t); save(root);
  fs.unlinkSync(path.join(root, paths[0])); write(root, "src/new.mjs", "new\n");
  const r = check(root); assert.equal(r.status, "stale");
  assert.ok(codes(r).includes("source_missing"));
  assert.deepEqual(r.directories[0].added, ["new.mjs"]);
  assert.deepEqual(r.directories[0].removed, ["entry.mjs"]);
});

test("nested membership outside declaration stays explicitly outside coverage", (t) => {
  const root = fixture(t); write(root, "src/nested/a.mjs", "a"); save(root, baseline(root, { directories: [{ path: "src", members: [...paths.map((p) => path.posix.basename(p)), "nested/"] }] }));
  write(root, "src/nested/b.mjs", "b");
  const r = check(root); assert.equal(r.status, "current_scoped");
  assert.ok(r.not_checked.some((s) => s.includes("nested")));
});

test("unconfigured, absent, malformed or ambiguous baselines never pass", (t) => {
  const root = fixture(t);
  assert.equal(check(root).status, "unknown");
  write(root, mapPath, "# no source block\n"); assert.ok(codes(check(root)).includes("source_baseline_missing"));
  save(root, { ...baseline(root), files: [] }); assert.equal(cli(root).status, 2);
  save(root, { ...baseline(root), injectedField: "never execute" }); assert.equal(check(root).status, "unknown");
  save(root, { ...baseline(root), verified_at: "2026-02-30T00:00:00Z" }); assert.equal(check(root).status, "unknown");
  const p = save(root); fs.appendFileSync(p, fs.readFileSync(p)); assert.equal(check(root).status, "unknown");
  write(root, mapPath, "```pde-code-map-v1\n{broken}\n```\n"); assert.equal(check(root).status, "unknown");
  write(root, mapPath, Buffer.from([0xff])); assert.equal(check(root).status, "unknown");
});

test("declared unknown dynamic relations take precedence over matching bytes and stale files", (t) => {
  const root = fixture(t); save(root, baseline(root, { unknowns: ["external plugin registration has not been observed"] }));
  write(root, paths[0], "changed\n");
  const r = check(root); assert.equal(r.status, "unknown"); assert.equal(r.complete, false);
  assert.ok(codes(r).includes("source_changed")); assert.ok(codes(r).includes("declared_unknown_relations"));
});

test("all lowerable budgets and oversized map/source report unknown, never scoped current", (t) => {
  const root = fixture(t); save(root);
  for (const extra of [{maxFiles:1},{maxFileBytes:1},{maxTotalBytes:1},{maxEntries:1},{maxFiles:257}]) {
    const r = check(root, extra); assert.equal(r.status, "unknown"); assert.equal(r.complete, false);
  }
  assert.equal(cli(root, ["--max-files", "1"]).status, 2);
  write(root, paths[0], Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.equal(check(root).status, "unknown");
  write(root, mapPath, Buffer.alloc(256 * 1024 + 1)); assert.equal(check(root).status, "unknown");
});

test("read denial leaves a specific unverified row and unknown result", (t) => {
  const root = fixture(t); save(root);
  const original = fs.openSync, target = path.join(root, paths[0]);
  fs.openSync = function(p, ...rest) { if (p === target) throw Object.assign(new Error("denied"), {code:"EACCES"}); return original.call(fs, p, ...rest); };
  try { const r = check(root); assert.equal(r.status, "unknown"); assert.equal(r.files[0].status, "unknown"); }
  finally { fs.openSync = original; }
});

test("absolute, traversal, alternate streams and private source paths are rejected", (t) => {
  const root = fixture(t);
  for (const p of ["../outside", "C:/outside", "/outside", "src/file:stream", ".env", "src/../x", "src/secret.pem"]) {
    save(root, baseline(root, { files: [{path:p,sha256:sha256("x")}] }));
    const r = check(root); assert.equal(r.status, "unknown", p); assert.equal(r.files.length, 0);
  }
  assert.equal(checkCodeMap({root,map:"../map.md"}).status, "unknown");
});

test("redirected root and source directory are rejected without following junction/symlink", (t) => {
  const root = fixture(t); save(root);
  const alias = path.join(os.tmpdir(), `pde-map-alias-${process.pid}-${Date.now()}`);
  fs.symlinkSync(root, alias, process.platform === "win32" ? "junction" : "dir");
  t.after(() => fs.unlinkSync(alias));
  assert.equal(checkCodeMap({root:alias,map:mapPath}).status, "unknown");
  const target = path.join(root, "src");
  fs.symlinkSync(target, path.join(root, "redirect"), process.platform === "win32" ? "junction" : "dir");
  save(root, baseline(root, {files:[{path:"redirect/entry.mjs",sha256:sha256(fs.readFileSync(path.join(target,"entry.mjs")))}]}));
  assert.ok(codes(check(root)).includes("path_redirected"));
});

test("post-read drift is detected by independent final recheck", (t) => {
  const root = fixture(t); save(root);
  const originalOpen = fs.openSync, originalClose = fs.closeSync;
  let fdToChange, injected = false;
  fs.openSync = function(p, ...rest) { const fd = originalOpen.call(fs,p,...rest); if (p === path.join(root, paths[0])) fdToChange=fd; return fd; };
  fs.closeSync = function(fd) { const value = originalClose.call(fs,fd); if (fd === fdToChange && !injected) { injected=true; write(root,paths[0],"concurrent\n"); } return value; };
  try { const r=check(root); assert.equal(injected,true); assert.equal(r.status,"unknown"); assert.ok(codes(r).includes("changed_during_check")); }
  finally { fs.openSync=originalOpen; fs.closeSync=originalClose; }
});

test("membership mutation during enumeration is unknown", (t) => {
  const root=fixture(t); save(root); const original=fs.opendirSync;
  fs.opendirSync=function(p,...rest) { const dir=original.call(fs,p,...rest); const read=dir.readSync.bind(dir); let changed=false;
    dir.readSync=()=>{const entry=read(); if(entry&&!changed){changed=true;write(root,"src/race.mjs","race");} return entry;}; return dir; };
  try { const r=check(root); assert.equal(r.status,"unknown"); assert.ok(codes(r).some((c)=>c.startsWith("changed_during"))); }
  finally { fs.opendirSync=original; }
});

test("issue samples are bounded while stale completeness and total remain honest", (t) => {
  const root=fixture(t), files=[];
  for(let i=0;i<120;i++){const p=`scope/${i}.mjs`;write(root,p,"old");files.push({path:p,sha256:sha256("old")});}
  save(root,baseline(root,{files,directories:[]}));
  for(const f of files) write(root,f.path,"new");
  const r=check(root);assert.equal(r.status,"stale");assert.equal(r.complete,true);
  assert.equal(r.issue_count,120);assert.equal(r.issues.length,100);assert.equal(r.truncated,true);
});

test("source and scope changes before apply leave governance baseline/digest intact and write succeeds", (t) => {
  const root=fixture(t);const map=save(root);
  writeIndex(root,"项目物料/INDEX.md","项目物料索引",["material-id","路径","hash","来源","用途","状态","locator-kind"],[["MAT-20261003-MAP-001",mapPath,sha256(fs.readFileSync(map)),"本地","地图","当前","file"]]);
  const before=runProjectGov("inspect",root).json;
  const prepared=propose(root,"source-independent",[action]);assert.equal(prepared.status,0,prepared.raw);
  const compiled=fs.readFileSync(prepared.out);
  write(root,paths[0],"new source\n");write(root,"src/added.mjs","added\n");
  assert.equal(cli(root).json.status,"stale");
  assert.deepEqual(stableInspection(runProjectGov("inspect",root).json),stableInspection(before));
  assert.deepEqual(fs.readFileSync(prepared.out),compiled);
  const r=apply(prepared.out);assert.equal(r.status,0,r.raw);assert.match(fs.readFileSync(path.join(root,"STATUS.md"),"utf8"),/新状态/);
});

test("source drift during actual governance apply is outside transaction state", (t) => {
  const root=fixture(t);save(root);
  const prepared=propose(root,"during-apply",[action]);assert.equal(prepared.status,0,prepared.raw);
  const script=fs.readFileSync(path.join(skill,"scripts/project-gov.mjs"),"utf8");
  const injection=`\nconst __rename=fs.renameSync.bind(fs);\nfs.renameSync=(from,to)=>{if(String(to)===${JSON.stringify(path.join(root,"STATUS.md"))}) fs.writeFileSync(${JSON.stringify(path.join(root,paths[0]))},"changed during commit\\n");return __rename(from,to);};\n`;
  const probe=write(root,"probe.mjs",script.replace('import { fileURLToPath } from "node:url";', 'import { fileURLToPath } from "node:url";'+injection));
  const r=spawnSync(process.execPath,[probe,"apply","--plan",prepared.out,"--json"],{encoding:"utf8",timeout:30000});
  assert.equal(r.status,0,r.stderr||r.stdout);assert.match(fs.readFileSync(path.join(root,paths[0]),"utf8"),/during commit/);
  assert.equal(cli(root).json.status,"stale");assert.equal(fs.existsSync(path.join(root,".project-gov/apply.lock")),false);
});

test("real governance drift still rejects apply and preserves third-party state", (t) => {
  const root=fixture(t);save(root);
  const prepared=propose(root,"gov-drift",[action]);assert.equal(prepared.status,0,prepared.raw);
  fs.appendFileSync(path.join(root,"STATUS.md"),"\nthird-party edit\n");
  const r=apply(prepared.out);assert.notEqual(r.status,0);assert.match(fs.readFileSync(path.join(root,"STATUS.md"),"utf8"),/third-party edit/);
});

test("registered map document missing retains original governance hard error", (t) => {
  const root=fixture(t);const map=save(root);
  writeIndex(root,"项目物料/INDEX.md","项目物料索引",["material-id","路径","hash","来源","用途","状态","locator-kind"],[["MAT-20261003-MAP-001",mapPath,sha256(fs.readFileSync(map)),"本地","地图","当前","file"]]);
  assert.equal(runProjectGov("validate",root).status,0);
  fs.unlinkSync(map);const r=runProjectGov("validate",root);assert.notEqual(r.status,0);assert.match(r.raw,/indexed_markdown_missing/);
});

test("old projects with absent checker module retain all normal command paths", (t) => {
  const root=fixture(t), script=write(root,"gov-only.mjs",fs.readFileSync(path.join(skill,"scripts/project-gov.mjs")));
  for(const command of ["inspect","validate","startup","ids","migrate-check"]) {
    const r=spawnSync(process.execPath,[script,command,"--root",root,"--json"],{encoding:"utf8",timeout:30000});assert.equal(r.status,0,r.stderr||r.stdout);
  }
  const prepared=propose(root,"old-no-map",[action]);assert.equal(prepared.status,0,prepared.raw);
  const secondOut=path.join(root,".project-gov/plans/missing-checker-propose.json");
  const proposed=spawnSync(process.execPath,[script,"propose","--root",root,"--plan",prepared.operation,"--out",secondOut,"--json"],{encoding:"utf8",timeout:30000});assert.equal(proposed.status,0,proposed.stderr||proposed.stdout);
  const r=spawnSync(process.execPath,[script,"apply","--plan",prepared.out,"--json"],{encoding:"utf8",timeout:30000});assert.equal(r.status,0,r.stderr||r.stdout);
  assert.equal(fs.existsSync(path.join(root,"docs")),false);
});

test("older version plans require fresh propose while schemas and old operation format remain supported", (t) => {
  const root=fixture(t);
  const source=fs.readFileSync(path.join(skill,"scripts/project-gov.mjs"),"utf8");
  const oldScript=write(root,"old-version.mjs",source.replace('const SKILL_VERSION = "0.3.9-rc1";', 'const SKILL_VERSION = "0.3.8-rc7";'));
  const operation=write(root,"old.operation.json",JSON.stringify({schema_version:2,plan_id:"old-version",knowledge_review:{status:"none",basis:"本例不产生可复用知识。"},actions:[action]}));
  const out=path.join(root,".project-gov/plans/old-version.json");
  const prepared=spawnSync(process.execPath,[oldScript,"propose","--root",root,"--plan",operation,"--out",out,"--json"],{encoding:"utf8",timeout:30000});assert.equal(prepared.status,0,prepared.stderr||prepared.stdout);
  const compiled=JSON.parse(fs.readFileSync(out));assert.equal(compiled.compiled_schema_version,5);assert.equal(compiled.operation_schema_version,2);
  const oldBytes=fs.readFileSync(path.join(root,"STATUS.md"));
  const rejected=apply(out);assert.notEqual(rejected.status,0);assert.match(rejected.raw,/compiled_skill_version_mismatch/);
  assert.deepEqual(fs.readFileSync(path.join(root,"STATUS.md")),oldBytes);assert.equal(fs.existsSync(path.join(root,".project-gov/apply.lock")),false);
  const fresh=propose(root,"fresh-version",[action]);assert.equal(fresh.status,0,fresh.raw);assert.equal(apply(fresh.out).status,0);
});

test("example proves real wiring and detects a false-success route", (t) => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"pde-map-example-"));t.after(()=>removeProject(root));
  fs.cpSync(path.join(skill,"examples/code-map-project"),root,{recursive:true});
  const run=()=>spawnSync(process.execPath,[path.join(root,"tests/integration.mjs")],{encoding:"utf8",timeout:10000});
  assert.equal(run().status,0);const initial=runProjectGov("check-map",root,["--map","docs/export-map.md"]);assert.equal(initial.status,0,initial.raw);
  const routes=fs.readFileSync(path.join(root,"src/routes.mjs"),"utf8").replace("return exportCsv(rows, tenant);",'return "ok\\n";');
  write(root,"src/routes.mjs",routes);
  assert.notEqual(run().status,0,"bypassing export must fail actual integration acceptance");
  assert.equal(runProjectGov("check-map",root,["--map","docs/export-map.md"]).json.status,"stale");
});
