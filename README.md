# dsh-lean-flash

为 DeepSeek V4.1 Flash 调校的 DeepSeek Harness（DSH）cordis 插件：**一张插件卡**里融合两层——lean 省 token 四机制（flash-presets 实测口径）、`code_run` 工具遮蔽（codemode 接缝）。

英文版：[README.en.md](./README.en.md)。

## 两层一览

| 层 | 代码 | 职责 |
|---|---|---|
| lean | lib/lean/ | 轮次压缩（thresholdRatio 0.33 / retainTokens 20000）、工具输出裁剪（8192/4096/1024）、关 6 个冗余插件、行为纪律双档（lean 13 条 / balance 3 条）、plan-mode v1，外加两个加料件：交付门与 glob/grep 并发标记 |
| toolface | lib/toolface/ | 把预设不拥有的工具从**模型请求面**隐藏（`mcp__` 前缀 + 预设外全部），`code_run` 作为唯一传输；程序内仍可发现并调用被遮蔽的工具 |

> 2.0.0 起**技能子系统已整体移除**：不再内置 mattpocock 31 技能、不再每轮打分门控、不再有审计通道与技能面板 UI。变更见 [changelog](./changelog.md)。

## 目标 DSH

engines：`>=0.2.1-rc.5 <0.2.4-0`（实测基线 0.2.3-alpha.2，兼容回 0.2.1-rc.5）。DSH 处于 developer preview，破坏性变更将以 engines 闸 + doctor 自检应对，不做静默降级。

## 安装

~~~powershell
dsh plugin --profile desktop add npm:dsh-lean-flash@2.0.0
~~~

重启 DSH 后，新会话在预设列表选择 **Lean-Flash**（lean 档）或 **Lean-Flash (balance)**（弱约束精简档）。本地开发用 `link:` 路径安装，见 [quickstart](docs/quickstart.md)。

## 用法

1. 预设：**Lean-Flash**（13 条纪律 + 3 软门）或 **Lean-Flash (balance)**（3 条纪律）。
2. 命令：`/compact` 手动压缩。
3. 工具遮蔽是自动的：模型工具列表只出现预设自有工具 + `code_run`；MCP 与预设外插件工具在 `code_run` 程序内用 `tools.code_tools_search(...)` 发现后调用。

## 文档

| 主题 | 中文 | English |
|---|---|---|
| 架构 | [architecture.md](docs/architecture.md) | [architecture.en.md](docs/architecture.en.md) |
| 配置 | [configuration.md](docs/configuration.md) | [configuration.en.md](docs/configuration.en.md) |
| 快速上手 | [quickstart.md](docs/quickstart.md) | [quickstart.en.md](docs/quickstart.en.md) |
| 安装 | [install.md](docs/install.md) | [install.en.md](docs/install.en.md) |
| 变更记录 | [changelog.md](docs/changelog.md) | [changelog.en.md](docs/changelog.en.md) |
| 发布清单 | [release-checklist.md](docs/release-checklist.md) | [release-checklist.en.md](docs/release-checklist.en.md) |

内部工程说明（中文）：[工具遮蔽-接线说明](docs/工具遮蔽-接线说明.md) · [复核-关插件清单](docs/复核-关插件清单.md)。

## 自检

~~~powershell
npm test          # node --test "test/*.test.mjs"
npm run build     # 重拼 cordis.patch.yml（base + 3 分片固定顺序）
npm run doctor    # 10 项结构自检
npm run verify    # build --check（cordis.patch.yml 反向逐字节一致）+ doctor
~~~

## 现状（如实标注）

- plan-mode 政策段保留 flash 原文（含 PTC `run_code` 句）。
- 工具遮蔽依赖 `@deepseek-ai/dsh-tool-executor-native`；缺失时 executor 退化为安装提示 stub，首次 `describe` 抛错而不静默。

## 许可与致谢

MIT，见 [LICENSE](LICENSE)。上游贡献映射与许可声明见 [NOTICE.md](NOTICE.md)：dsh-flash-presets（LarryE135）· dsh-codemode（dsh-codemode contributors）。
