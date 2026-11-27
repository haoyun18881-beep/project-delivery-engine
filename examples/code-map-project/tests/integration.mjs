import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
const run = (args, enabled = "1") => spawnSync(process.execPath, [cli, ...args], {
  encoding: "utf8", env: { ...process.env, PDE_EXPORT_ENABLED: enabled }, timeout: 10000,
});
let result = run(["export", "tenant-a"]);
assert.equal(result.status, 0, result.stderr);
assert.equal(result.stdout, "id,total\n1,12\n");
result = run(["export", "tenant-b"]);
assert.equal(result.status, 1);
assert.equal(result.stderr.trim(), "cross_tenant_denied");
assert.equal(result.stdout, "");
result = run(["export"], "0");
assert.equal(result.status, 1);
assert.equal(result.stderr.trim(), "export_disabled");
assert.equal(result.stdout, "");
for (const command of ["unknown", "toString", "constructor", "__proto__"]) {
  result = run([command]);
  assert.equal(result.status, 1, `unregistered command: ${command}`);
  assert.equal(result.stderr.trim(), "unknown_command");
  assert.equal(result.stdout, "");
}
console.log("real CLI route/config/export/output and failure paths: PASS");
