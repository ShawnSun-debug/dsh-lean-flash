# 架构（architecture）

> 三层一图：**lean → toolface → router**，全部收敛在一张 cordis 插件卡（一个预设 + 少量顶层行）。中文为主，英文版是 [architecture.en.md](./architecture.en.md)。

~~~text
┌─────────────────────────────────────────────────────────────────────┐
│                        DSH 宿主（engines >=0.2.1-rc.5 <0.2.4-0）      │
├─────────────────────────────────────────────────────────────────────┤
│ 预设 preset-lean-router（frag-preset.patch.yml 并集快照 = 唯一生效行） │
│                                                                     │
│  ① lean 层（票 03）                                                  │
│     - 轮次压缩：thresholdRatio 0.25 / retainTokens 20000 / retries 1 │
│     - 工具输出裁剪：8192 / 4096 / 1024 + marker                      │
│     - 关 6 个冗余插件；行为纪律双档（lean 13 / balance 3）            │
│     - plan-mode v1 并入                                              │
│  ② toolface 层（票 04）                                              │
│     - describe() 只留预设自有工具 + code_run（遮蔽 mcp__ 与预设外）   │
│     - execute() 拒绝直呼被遮蔽名；程序内经 code_tools_search 发现调用 │
│  ③ router 层（票 05）                                                │
│     - 首轮捕获 [router] band=…；三带近场引导；/band                  │
├─────────────────────────────────────────────────────────────────────┤
│ 顶层行：preset-lean-router-balance / lean-delivery-gate /            │
│         lean-concurrency / lean-router-router / lean-router-commands │
└─────────────────────────────────────────────────────────────────────┘
~~~

> 2.0.0 移除了原 ④ skillgate、⑤ audit、⑥ panel 三层：不再内置 31 技能、不再每轮打分门控、不再有审计通道与技能面板 UI。

## ① lean 层（lib/lean/）

- **入口**：`lib/lean/index.js`，由预设并集快照内的行加载。
- **轮次压缩**：`compaction.js`，阈值 0.25 / 保留 20000 tokens / 重试 1 次 / 自动触发。
- **输出裁剪**：`pruner.js`，按工具分档 8192 / 4096 / 1024 字符并加截断 marker。
- **关插件**：`disabled.js` 列出并关掉 6 个冗余插件。
- **行为纪律**：`persona-text.js` 提供 lean 13 条与 balance 3 条两档 suffix。
- **plan-mode v1**：`plan-mode.js`（照抄上游 flash 政策段）。
- **加料件**：`delivery-gate.js`（默认关，2 轮交付门）与 `tool-concurrency.js`（glob/grep 并发标记，默认开），各自独立顶层行。

## ② toolface 层（lib/toolface/）

- **规则**：`rules.js` —— 遮蔽判据（`hiddenPrefixes` 默认 `['mcp__']`）与 `normalizeConfig` 校验。
- **作用域**：`scope.js` —— 决定哪些工具属于「预设自有」。
- **发现**：`discovery.js` —— 4 个 meta 工具（`code_tools_search` 等）。
- **传输**：`transport.js` —— `code_run` 把 TypeScript 程序交给 `ptcRuntime` 服务执行；子调用经注册表公开 `execute()` 走完整管线（校验/策略/审批）。
- **池**：`pool.js` —— 有序并发池（parallel 上限 10，exclusive 障碍）；程序结束 `abandon()+drain()` 防迟到子调用。
- **执行器**：`executor.js` —— `describe()` 是模型请求面本身；`execute()` 派发前拒绝直呼被遮蔽名；真正的执行委托给 `@deepseek-ai/dsh-tool-executor-native`（缺失时退化为安装提示 stub）。

## ③ router 层（lib/router.js · lib/bands.js）

- **三带**：`bands.js` —— spec（先查后改，读优先）/ react（直接产出，写优先）/ weak（交给模型自判）。
- **首轮捕获**：`agent/inbox/claimed` 只认 `source.kind === 'user'`；`[router] band=… task=…` 显式指令优先于关键词分类。
- **近场引导**：`ctx.systemPrompt.context()` 注册 dynamic context（order 220）；同一带内文本恒定，宿主判等零写入。
- **勤勉自检**：每 `diligenceEvery`（默认 10）轮在引导文本尾部追加轮次提醒。
- **命令**：`/band`（L249-260）；预设内两实例分流：`lean-router-router`（hooks:true, commands:false, diligenceEvery:10）+ `lean-router-commands`（hooks:false, commands:true）（frag-router.patch.yml）。

## 文件职责

| 文件 | 职责 |
|---|---|
| lib/index.js | cordis 插件入口（包根；2.0.0 起为空实现，只保留合法插件形状） |
| lib/bands.js | 三带定义与关键词分类 |
| lib/router.js | 路由层：捕获 / 近场引导 / 勤勉自检 / `/band` |
| lib/lean/* | 轮次压缩、输出裁剪、关插件、行为纪律、plan-mode、交付门、并发标记 |
| lib/toolface/* | 工具遮蔽、`code_run` 传输、发现工具、并发池、执行器 |
| presets/base/*.patch.yml | 分片；`scripts/build-bundle.mjs` 拼成 cordis.patch.yml |
| scripts/ | build-bundle / doctor / verify / install / integrate-preset |
