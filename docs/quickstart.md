# 快速上手（quickstart）

> 本包 **dsh-lean-flash** 是一张 DeepSeek Harness（DSH）cordis 插件卡：lean 省 token × 精简上下文注入 × `code_run` 工具遮蔽，三个机制合并在一个预设里。中文为第一语言，英文版见 [quickstart.en.md](./quickstart.en.md)。

## 前置条件

- DSH `>=0.2.1-rc.5 <0.2.4-0`（实测基线 0.2.3-alpha.2；见 package.json engines 字段）。
- 本包已发布到 npm（`dsh-lean-flash`），推荐路径 B；改代码调试走路径 A。DSH 处于 developer preview，版本越界将以 engines 闸 + doctor 自检应对，不做静默降级。

## 安装

### 路径 A：本地 link（开发调试）

~~~powershell
dsh plugin --profile desktop add "link:D:\path\to\dsh-lean-flash"
~~~

重启 DSH 后，新会话在预设列表选择 **Lean flash**（lean 档）或 **Lean flash (balance)**（弱约束精简档）。

### 路径 B：npm 安装（推荐）

~~~powershell
dsh plugin --profile desktop add npm:dsh-lean-flash@2.0.0
~~~

### 缺依赖时的 stub 引导行为

本包依赖 `@deepseek-ai/dsh-tool-executor-native`（package.json dependencies）。若该依赖未随包解析（如手动复制目录安装），工具遮蔽层不会静默坏掉：executor 会退化为安装提示 stub——首次调用 `describe` 直接抛出含安装指引的错误（lib/toolface/executor.js L57-63），错误信息为：

> dsh-lean-flash/toolface requires the dependency "@deepseek-ai/dsh-tool-executor-native". Install dsh-lean-flash together with its dependencies (dsh plugin add resolves them) or upgrade the package; ...

手动补装：在该包目录 `npm install`，或用 `dsh plugin add` 重装以让宿主解析依赖树。

## 首次使用

1. 新会话选择预设：**Lean flash**（13 条纪律 + 3 软门）或 **Lean flash (balance)**（3 条纪律）。
2. 常用命令：
   - `/compact`：手动触发上下文压缩（compaction 组）。
3. 工具遮蔽是自动的：模型工具列表只出现预设自有工具 + `code_run`；MCP 与预设外插件工具在 `code_run` 程序内用 `tools.code_tools_search(...)` 发现后调用。直呼被遮蔽名会被拒绝并提示先搜索。

## 体检

~~~powershell
node scripts/doctor.mjs   # 10 项结构自检（包名/engines/patch/预设行/无路由行/无技能 provider 行/无客户端宿主行/三个入口文件/客户端 bundle 已移除）
npm run verify            # build --check（cordis.patch.yml 反向逐字节一致）+ doctor
npm test                  # node --test "test/*.test.mjs"
~~~

## 术语表（全包统一）

| 术语 | 含义 |
|---|---|
| lean | 省 token 的四机制总称（轮次压缩/输出裁剪/关插件/行为纪律），外加两个加料件（交付门/并发标记） |
| 遮蔽（masking） | 把预设不拥有的工具从模型请求面隐藏，程序内仍可调用（toolface 层） |

## 现状（如实标注，勿当承诺）

- plan-mode 政策段保留 flash 原文（含 PTC `run_code` 句）。
- 2.0.0 起技能子系统（31 技能、每轮门控、审计、面板）已整体移除。

详见 [architecture.md](./architecture.md)、[configuration.md](./configuration.md)、[changelog.md](./changelog.md)。
