# CLI 订单导出模块（演示）

F：将指定租户的已授权演示订单输出为 CSV。

R：`src/cli.mjs` 请求入口、`src/routes.mjs` 注册表、`src/config.mjs` 运行开关、`src/export.mjs` 实现、`tests/integration.mjs` 验收须一起复核。保留原路径；标签“应用 / 导出 / 业务约定 / CLI / tiny”仅供导航，不重命名。

A：`node src/cli.mjs export tenant-a` 输出 `id,total` 和 `1,12`；错误写 stderr，退出码 1 且不输出 CSV。

S：不得跨租户；开关关闭时不得返回成功文件；失败无部分成功输出。

真实路线：`src/cli.mjs` 的 argv → `src/routes.mjs` 的 export 注册 → `src/config.mjs` 的 PDE_EXPORT_ENABLED → `src/export.mjs` 的 exportCsv → CLI stdout（CSV）或 stderr（拒绝）。测试通过子进程运行真实 CLI，未直接调用内部函数。

核实：运行 `node tests/integration.mjs`，观察 CSV 内容、cross_tenant_denied、export_disabled、unknown_command。仅覆盖此演示及本地 Node 环境；生产配置、UI、网络与业务数据未验证。运行开关 1/0 已分别验证；外部新增插件或配置须重新复核。源码变化后旧通过结果不自动续用。

```pde-code-map-v1
{
  "scope": "CLI 订单导出演示：入口、注册、运行开关、实现、验收；src 直接成员。无 UI、网络或业务项目。",
  "verified_at": "2026-10-03T02:05:48Z",
  "files": [
    {
      "path": "src/cli.mjs",
      "sha256": "b168656372984dd6be201a9149d27791e11fee6fb4b19155f9dd6f89d65f4d18"
    },
    {
      "path": "src/routes.mjs",
      "sha256": "b13656248c70391c8d65e42399a11fc2eacafa3e3f6f8f58817db976a0f99808"
    },
    {
      "path": "src/config.mjs",
      "sha256": "31ba664d3e401d528121b07b71cbab87ae2502781fb27e1068c564e302802413"
    },
    {
      "path": "src/export.mjs",
      "sha256": "48abee8646c4aae03a0bad34e69ab83d4837d7db7cd6e09bcf27f7ed1d4a1cf6"
    },
    {
      "path": "tests/integration.mjs",
      "sha256": "e23016a7e2c1570132c62946ccdba680400cb97463ceabd36c063774b304ff8d"
    }
  ],
  "directories": [
    {
      "path": "src",
      "members": [
        "cli.mjs",
        "config.mjs",
        "export.mjs",
        "routes.mjs"
      ]
    }
  ]
}
```
