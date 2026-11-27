# 可选复杂模块地图

普通源码任务不必创建地图。模块反复需要跨入口、配置与消费者定位时，先在现有权威工程文档补以下内容；保留项目编号与源码路径，不按标签重命名。

| 内容 | 最少写什么 |
| --- | --- |
| F 职责 | 模块承担的核心结果 |
| R 强关系 | 修改时必须一起看的确切相对路径和原因 |
| A 对外约定 | 外部调用、输入/输出、关键失败语义 |
| S 不变量 | 破坏后会造成错误的约束 |
| 真实路线 | 入口 → 注册/调用方 → 配置 → 实现 → 消费者或可观察结果；每跳附源码位置或运行证据 |
| 核实依据 | 来源范围、核实时间、验证入口、对象版本/指纹和未覆盖项 |

可选标签和紧凑码需附项目自己的小字典；未知标签只提示导航问题。AOCI 的 A/B/C/D/E 是标签维度，不是文件命名或治理字段要求。

## 来源块

地图中仅放一段独立的围栏块，以三个反引号加 `pde-code-map-v1` 开始、独立三个反引号结束，正文是 JSON 数据：

| 字段 | 约束 |
| --- | --- |
| `scope` | 非空范围说明；不宣称完整依赖图 |
| `verified_at` | 实际核实时间，UTC ISO 格式 `YYYY-MM-DDTHH:mm:ssZ` 或含三位毫秒；不是自动验证的语义时效 |
| `files` | 非空数组；每项仅 `path` 和 64 位十六进制 `sha256`，包含相关入口、注册、配置、实现和验收测试 |
| `directories`（可选） | 每项仅 `path` 和 `members`；仅直接成员名称，目录名以 `/` 结尾；不递归 |
| `unknowns`（可选） | 尚未核实的动态关系/外部配置说明；非空时整体来源检查为 `unknown` |

基线只在读过变动、判断语义影响并补验后人工建立或更新。未经核实的时间/哈希不能伪装为基线；不执行地图中的命令、脚本或 JSON 内容。字段和扫描上限见 [project-gov-cli.md](project-gov-cli.md)。只列文件哈希无法识别未列出的新增文件；需要该能力时显式添加小目录成员清单。仅列成员又不能证明成员文件内容，相关文件仍须列 SHA256。

完整可运行例子在 [examples/code-map-project/docs/export-map.md](../examples/code-map-project/docs/export-map.md)，从实际 CLI 经过路由、环境配置和实现观察 CSV/错误输出：

```powershell
node "<skill-dir>/examples/code-map-project/tests/integration.mjs"
node "<skill-dir>/scripts/project-gov.mjs" check-map --root "<skill-dir>/examples/code-map-project" --map docs/export-map.md --json
```

这是独立演示夹具，未在业务项目试用，也不证明地图能缩短真实团队的定位时间。其验收测试故意检查 CSV 内容和失败路径，单凭进程成功退出不足以证明模块接通。
