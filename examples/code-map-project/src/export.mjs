export function exportCsv(rows, tenant) {
  if (rows.some((row) => row.tenant !== tenant)) throw new Error("cross_tenant_denied");
  return "id,total\n" + rows.map((row) => `${row.id},${row.total}`).join("\n") + "\n";
}
