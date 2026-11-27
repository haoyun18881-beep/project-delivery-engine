import { config } from "./config.mjs";
import { exportCsv } from "./export.mjs";

const routes = {
  export: (rows, tenant) => {
    if (!config.exportEnabled) throw new Error("export_disabled");
    return exportCsv(rows, tenant);
  },
};
export function dispatch(command, rows, tenant) {
  if (!Object.hasOwn(routes, command)) throw new Error("unknown_command");
  return routes[command](rows, tenant);
}
