import { dispatch } from "./routes.mjs";

try {
  const [command, tenant = "tenant-a"] = process.argv.slice(2);
  process.stdout.write(dispatch(command, [{ id: 1, total: 12, tenant: "tenant-a" }], tenant));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
