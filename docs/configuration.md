# 配置参考（configuration）

> **插件行 config**、**命令与环境变量**、**exports 子路径**。所有配置经 patch 行 config 传入 `apply(ctx, options)`，未知键一律报错（失败尽早）。英文版：[configuration.en.md](./configuration.en.md)。

> 2.0.0 起技能子系统的门控权重与审计配置已移除；`gate` / `audit` / `auditPath` / `weightsPath` 仍被接受但无行为，只为兼容旧 patch 配置而不让插件启动失败。

## 插件行 config 一览（patch 行 → 模块）

| patch 行 id | name | config 键 | 默认 |
|---|---|---|---|
| lean-router-router | dsh-lean-router/router | diligenceEvery / hooks / commands / guideOrder / skipInherited | 10 / true / false / 220 / true |
| lean-router-commands | dsh-lean-router/router | 同上 | 10 / false / true / 220 / true |
| lean-delivery-gate | dsh-lean-router/lean/delivery-gate | enabled / scripts / maxRounds / timeoutMs / tailChars | false / [verify.ps1,verify.sh] / 2 / 900000 / 1200 |
| lean-concurrency | dsh-lean-router/lean/tool-concurrency | toolConcurrency{enabled, tools, sweepMs} | true / [glob,grep] / 500 |
| toolface | dsh-lean-router/toolface | hiddenPrefixes / metaTools / runToolName / guard / sdkSection / debug / searchLimit / maxDescriptionChars / maxParallelSubCalls / nativeScope / nativeTools / hiddenTools | ['mcp__'] / 四 meta / code_run / true / true / true / 8 / 240 / 10 / true / [] / []（frag-preset.patch.yml 显式全列） |

工具面 config 校验：`normalizeConfig`（rules.js L88-125，`metaTools` 少于 2 个整表回落默认）。

## 命令与环境变量

### npm scripts（package.json）

| 命令 | 作用 |
|---|---|
| npm test | `node --test "test/*.test.mjs"` |
| npm run build | 重拼 cordis.patch.yml（base + 4 分片固定顺序） |
| npm run doctor | 11 项结构自检 |
| npm run verify | build --check（cordis.patch.yml 反向逐字节一致）+ doctor |

doctor 11 项：package.name、package.engines.dsh、cordis.patch.yml 存在、patch 含预设行、patch 含路由行、patch 无技能 provider 行、patch 无客户端宿主行、lib/router.js 存在、lib/lean/index.js 存在、lib/toolface/index.js 存在、客户端 bundle 已移除（scripts/doctor.mjs）。

### 会话命令

| 命令 | 层 | 说明 |
|---|---|---|
| /band | router | 查看/切换路由带；`/band spec`、`/band auto`、`/band react task <一行>` |
| /compact | lean | 手动触发上下文压缩 |

### 首条用户消息指令

~~~text
[router] band=spec|react|weak|auto [task=<一行>]
~~~

显式指令优先于关键词分类（人在回路）；`auto` 清除覆盖回退自动。

### 环境变量

| 变量 | 作用 |
|---|---|
| DSH_DELIVERY_GATE=0 | 强制关交付门 |
| DSH_DELIVERY_GATE=1 | config.enabled 缺省时强制开 |
| DSH_LEAN_ROUTER_CONCURRENCY=0 | 关并发标记（兼容 DSH_FLASH_PRESETS_CONCURRENCY=0） |

## exports 子路径（package.json）

`.` / `./package.json` / `./router` / `./toolface` / `./lean/delivery-gate` / `./lean/tool-concurrency`——四个功能子路径分别对应 router 两实例与两个加料件插件行的 `name` 字段（`dsh-lean-router/router` 等）。
