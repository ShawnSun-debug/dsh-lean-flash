# 变更记录（changelog）

> 中文为主，英文版：[changelog.en.md](./changelog.en.md)。版本号遵循 package.json（当前 0.1.2）。

## 0.1.3 (2026-12-06)

### 修复

- **错误信息里的输出拼接方式与内置 transport 不一致**：0.1.2 已修正 `output` 契约，但把多个文本块用 `\n` 连接（`captured.join('\n')`），而 DSH 内置 transport 用的是直接拼接（`logs.join("")`）。同一份输出在插件与内置实现下会呈现不同文本。改为与内置实现逐字一致。
- **空输出判定过宽**：0.1.2 用 `captured.join('').trim() === ''` 判断「无有效输出」，会在程序只打印空白字符时把真实输出清空。改回按块数判断（`captured.length > 0`），与内置实现一致。

## 0.1.2 (2026-12-06)

### 修复

- **`code_run` 每次调用都报 `Cannot read properties of undefined (reading 'length')`**：根因是**结果契约理解错**，不是偶发边界。ptc-runtime 按 content blocks 回传 `result.output`（与 DSH 内置 transport 一致，整包统计 `output:` 出现 389 次、`logs:` 仅 11 次），而插件的 `transport.js` 读的是 `result.logs`，取到 `undefined` 后立刻读 `.length`，于是无论程序内容如何都抛出这行 TypeError，真实失败原因与程序输出全部丢失——连 `return "hello"` 都过不去。现在按 `output` 契约 `flatMap` 出文本块，并继续接受旧式 `logs` 数组作为兼容。
- 0.1.1 的处理只做了「`logs` 缺失时归一化为空数组」，属于治标：它消除了裸 TypeError，但会把契约不匹配静默吞成空输出。0.1.2 修正了契约本身。
- 顺带修掉 `transport.js` 返回对象里 `...a === undefined ? {} : {...}` 的运算符优先级歧义，改为显式括号。

## 0.1.1 (2026-12-03)

### 修复

- **`code_run` 报 `Cannot read properties of undefined (reading 'length')`**：`lib/toolface/transport.js` 在程序失败时直接读 `result.logs.length`，而宿主在程序尚未进入输出阶段就失败时不会回传 `logs`，于是真实的失败原因（语法错误、抛错、子调用被取消）被一个裸 `TypeError` 覆盖，模型只看到一行无意义的 `length` 报错。现在先把 `logs` 归一化为数组，失败路径重新抛出携带分类与捕获输出的 `ProgramFailedError`，成功路径缺 `logs` 时返回空列表。补了两条回归测试（失败无 `logs`、成功无/空 `logs`）。
- **Windows 检出后测试大面积失败**：仓库缺少 `.gitattributes`，`core.autocrlf=true` 会把 `.yml`/`.js` 转成 CRLF，使断言里的 `\n` 全部失配。已加 `.gitattributes` 固定 `text eol=lf`。

### 变更

- **预设显示名改为 `Lean-Flash` 与 `Lean-Flash (balance)`**（原「Lean flash」/「Lean flash (balance)」）。只动用户可见的名称；preset id（`lean-flash`）、npm 包名、插件名、存储路径全部不变，已选预设无需迁移。

## 0.1.0 (2026-11-30)

新包名 `dsh-lean-flash` 的起点。此前以 `dsh-lean-router` 发布到 0.2.10，旧包不再更新。

### 破坏性变更

- **项目更名为 `dsh-lean-flash`**：npm 包名、preset id（`preset-lean-flash`）、插件名、环境变量前缀（`DSH_LEAN_FLASH_*`）、存储路径（`storages/lean-flash/`）一并变更。env 前缀变化意味着旧的自定义开关不再生效。
- **彻底删除 router 子系统**：band 分类、近场引导、`/band` 命令、勤勉提醒全部移除，persona 里的 `Routing:` 段与「首条用户消息可能带 `[router] band=`」一并删除。共 39 个文件、+139/−1516 行，测试从 300 项降到 272 项（删掉 3 个 router 测试文件的 29 个用例，新增 1 个禁止注入守卫）。保留 `lean`（history-budget / history-downgrade / usage-ledger）与 `toolface`（desc-slim / rules / executor）。

### 变更

- **上下文压缩阈值从 25% 提高到 33%**（`thresholdRatio: 0.25 → 0.33`），`retainTokens: 20000` 保持不变——压缩更晚、更不激进。
- 承接 0.2.10 的参数说明瘦身（`SLIM_PARAMS`）。

### 迁移

- 安装新包前必须从 profile 移除旧的 `dsh-lean-router` 依赖，否则两套插件会同时加载。

## 0.2.10 (2026-11-30)

### 变更

- **参数说明瘦身**。实测当前工具面 17 个工具共 14,741 字符：名称 135、`description` 5,516、`parameters` **9,090（61.7%）**——描述侧此前已削过，参数 schema 才是主体，于是新增 `SLIM_PARAMS` 覆盖表，对最大的两个工具压参数说明：`pwsh` −583 字符（命令示例、timeout、workdir、后台运行等说明压成一句）、`subagent` −477 字符（prompt 改为「完整自包含、不共享上下文」，provider/model 的依赖关系保留）。
- 合计 **−1,060 字符**。覆盖表只替换 `properties` 里的 `description` 文本，`required`、属性集合、`enum`、`type` 一律不动，并新增两条测试守护这条边界（另含「没有 properties 时零改动」）。

### 核实

- OI-11 的两项疑点经实测判定**不成立**，不需要改代码：快照写盘是逐条同步调用（`usage-ledger.js:510`），文件修改时间与最后一条记录仅差数秒，不存在未落盘的尾巴；`dispose()` 中已调用 `adapter.dispose()`（:690）并释放 `trackerOff`（:694-695），监听器无泄漏。账本内共 23 个会话（含子代理会话），`totals` 因此混合了主/子代理流量——属已知口径，非缺陷。

### 测试

- 全量 300 项、299 通过、0 失败、1 skip；`build --check` 与 `doctor` 均通过。

## 0.2.9 (2026-11-30)

### 新增

- **token 账本能回答「这一版到底省了多少」了**。此前只有按会话聚合的 `totals`，没有任何逐轮明细，也没有版本维度——削了几百字符到底有没有用，只能靠猜。
  - `recent`：逐轮明细，200 条环形缓冲（`RECENT_CAP`），每条含 `at`/会话 id/`turn`/`step`/`prompt`/`input`/`cacheRead`/`cacheWrite`/`output`/`reasoning`/`version`，缺字段归一化为 0。
  - `byVersion`：按包版本聚合 `records/prompt/input/cacheRead/cacheWrite/output/reasoning/avgPrompt/firstAt/lastAt`。
- **两者都跨进程持久化**：写快照时以磁盘上已有快照为基线，非当前版本的聚合**逐字保留**，当前版本一律由本进程内存重算——两个来源互斥，同一条记录不可能既算旧基线又算当前版本；`recent` 从基线续接并按内容去重，合并后封顶 200。快照损坏或为老格式时只告警一次并从空基线开始，不阻断采集。
- 每条记录带上包版本（抽出 `lib/token-ledger/package-version.js`，避免 `usage-ledger` 与 `live` 循环依赖）。

### 实测

- 200 条明细 + 3 个版本聚合的快照 54.5 KiB；单次写盘中位 **2.06 ms**（10 次取样）。

### 测试

- 新增 12 项：环形上限与丢最旧、`byVersion` 计算、字段归一化、老字段语义不变、旧版本聚合原样保留、损坏/老格式快照降级、重启不重复计数、升级场景。
- 全量 298 项、297 通过、0 失败、1 skip；`build --check` 通过。

## 0.2.8 (2026-11-30)

### 修复

- **我们自己逼着宿主重复注入会话快照**：宿主按 `deepEqualJson` 判等，贡献集合里任一字符变化就重发整份快照（1.4–2.5k 字符）。实测 49 次快照转移里 **8 次完全由本仓库触发、17 次涉及本仓库**，根因两处：
  - `diligenceReminder(turn)` 把轮次号写进正文，每 10 轮出现、下一轮又消失，每次抖动 261 字符 → 改为正文恒定的 `DILIGENCE_REMINDER_TEXT`，节奏仍由调用方按轮次决定，只是不再把轮次号写进文本。
  - band 状态存在进程内 `WeakMap`，插件重载即清空，`guideTextFor` 于是返回空串，近场引导整段「消失」再「重现」——**每次重载白送两次整份快照重发**。改为三级解析：进程内状态 → 宿主 `session` 上的持久卷（`Symbol.for` 键，跨重载存活）→ 由会话首条真实用户消息确定性推导；拿不到时返回固定兜底文本而非空串。
- 子代理/fork 的继承会话仍返回空串，这是显式语义（不给子代理注入引导），且恒定空串不产生快照重发。

### 测试

- 新增 `test/router-reload-stability.test.mjs`（7 项）：模拟插件重载后同一会话同一轮的引导文本逐字相同、只剩历史时重建的 band 与正常捕获一致、`/band` 覆盖跨重载不丢、第 10/20 轮文本相同（轮次号已不入文）、缺状态时返回非空兜底。
- 全量 286 项、285 通过、0 失败、1 skip；`build --check` 通过。

## 0.2.7 (2026-11-30)

### 变更

- **把「注入」这件事量化清楚了，并纠正了上一版的口径**：用 surface 回放（720 条消息、860,636 字符）统计，注入总量约 65,400 字符 = **7.6%**，其中叙述提醒 5,630（23 段）、会话快照 37,339（21 条）、技能目录通知 12,624（2 条）、`tools:sdk` 2,483、persona-suffix 4,778。上一版记的「注入占 33.1%」是按消息类型粗分的错误结论，已废弃。
- **确认了哪些注入根本动不了**：会话快照与技能目录通知归宿主 `dsh-agent-loop` / `dsh-tool-skill`，无配置项；叙述提醒归 profile 外部插件 `dsh-interim-narration`（`style` 只有 `concise` / `standard` / `verbose`）。
- **削减仓库自己注入的两段**：Code Mode 说明 2418 → 1808（压掉重复的并行/上下文纪律、masked 清单三行并一行、示例保留一个最小可运行形态），persona 4356 → 4014（删掉与邻近规则逐句重复的条目）。合计 6774 → 5822，**−952 字符**，persona 长度上限相应收紧到 4100。

### 测试

- 全量 279 项、278 通过、0 失败、1 skip；`build --check` 反向逐字节一致；分片与模块仍逐字相等。

## 0.2.6 (2026-11-30)

### 变更

- **量化了「作者成本」并写进 persona 规则**：实测当前会话表面 452,094 字符里，**工具调用参数占 42.4%**（`pwsh` 79,081、`edit` 44,987、`write` 41,782、`subagent` 14,837），工具结果只占 17.9%，注入提醒 22.4%，助手正文 7.4%。也就是说历史里最贵的是模型自己敲进去的内容，而不是工具返回的东西——这类成本没有便宜的代码解法，只能靠约束写作习惯。
- 规则 9 从「增量写作」扩成可执行约束：能 `edit` 就不要整篇 `write`、不重复贴已有文件内容、子代理提示要短（它们会永久留在历史里）。persona suffix 4130 → 4356 字符，测试上限相应放宽到 4450。

### 测试

- 同步修正分片缩进后与模块重新逐字一致；全量 279 项、278 通过、0 失败、1 skip，`build --check` PASS。

## 0.2.5 (2026-11-30)

### 变更

- **再遮蔽五个低频工具**：`interrupt_agent`、`list_subagent_models`、`get_goal`、`job_kill`、`job_list` 不再出现在请求里，工具定义从 17,164 字符降到约 15,482（−1,682 字符，约 0.42k token/轮）。
- **遮蔽的取舍被量化**：遮蔽一个工具只省它的整块字符（每轮一次，进入 cacheRead），而一旦真的用到，模型必须先 `search` 再 `describe`，一次额外往返在十几万 token 的前缀上就抵掉上百轮的节省。因此只遮「整局基本不会用到」的工具；`create_goal`、`send_message`、`wait_agent`、`job_output` 虽然体积更大，但实际会用，故意保持可见。
- 这是工具面继续下压的实际上限：剩余体积的七成在参数 schema 里，不再是描述文本。

### 测试

- 同步更新遮蔽名单断言（含九个必遮名与十三个必须保持可见的名字）；全量 279 项、278 通过、0 失败、1 skip。

## 0.2.4 (2026-11-30)

### 变更

- **工具定义体积从 21,123 字符降到约 12,122（−42.6%）**，两个手段并用：
  - **压缩描述**（`lib/toolface/desc-slim.js`）：`pwsh` 3495→1265、`subagent` 1972→949、`ask_user_question` 1419→663、`edit` 1151→565，另含 `present`/`list_agents`/`subagent_fork`/`update_goal` 共 8 个，六个主要工具合计降 55.7%。压缩时保留全部会导致误用的硬约束：PowerShell 与 cmd 的 `;`/`&&` 差异、Windows 沙箱只读模式下 `.NET` 静态调用与 `Add-Type` 不可用、`run_in_background` 用法，以及 `ask_user_question` 的「必须走工具提问」和「空 selected 即跳过、不得再问」语义。
  - **遮蔽低频核心工具**：`update_goal`、`list_agents`、`present`、`subagent_fork` 不再出现在请求的工具列表里，但仍可经 `code_run` 的 `search` / `describe` 发现与调用。`subagent`、`ask_user_question`、`pwsh`、`edit`、`write`、`read`、`grep`、`glob` 不受影响。
- 环境开关：`DSH_LEAN_ROUTER_DESC_SLIM=0` 关闭描述压缩，`DSH_LEAN_ROUTER_MASK_CORE=0` 放行被遮蔽的四个工具。两者都在调用时读取，可即时生效。

### 测试

- 新增 10 项（压缩后的体积与关键词保留、fail-safe 原样返回、两个开关、遮蔽名单、以及 `describe` 确实把精简文本交给下游）；全量 279 项、278 通过、0 失败、1 skip。

## 0.2.3 (2026-11-30)

### 变更

- **版本线切换**：从 `2.2.x` 切回 `0.2.x` 并接任 `latest`。此前的 1.x / 2.x 递增并不对应真实的兼容性承诺，包仍是实验性的；语义归零后，后续破坏性变更才敢正常用 major 表达。
- **内容与 2.2.8 完全一致**，无功能差异：包含 `history_budget` 阈值从 12000 下调到 4000（宿主 `tool-result-pruner` 会先把超 8192 的结果压成 5159，原阈值从未触发）、旧工具结果降级、并行调用引导、账本快照与 `/token-report json` 等。
- 既有 `2.2.x` 版本仍留在 registry 上，使用 `^2.2` 的消费者不会自动跟进；需要新线请显式安装 `0.2.3`。

## 2.2.8 (2026-11-30)

### 修复

- **history_budget 阈值从 12000 下调到 4000**：真机回读发现 2.2.4 引入的 12000 阈值**从未触发过**——宿主的 `tool-result-pruner` 会先把超过 8192 字符的工具结果压成 4096 + 标记 + 1024 = 5159 字符，实测当前会话表面上 204 条工具结果里 183 条已短于 200 字符、最大正好 5159，没有任何一条能超过 12000。降到 4000（头 2400 + 尾 1600，尾部下限 400 不变）后，本模块才会先于宿主生效。实测 41889 字符样本压到 4000（-90.5%）。
- 这个教训登记为硬约束：体积上限类优化上线后必须回读真实会话确认**触发次数**，不得以单测通过代替生效验证。

### 测试

- 全量 269 项、268 通过、0 失败、1 skip，verify 全 PASS。

## 2.2.7 (2026-11-30)

### 新增

- **账本快照落盘**：账本每记录一条 usage，就把汇总原子写入 `<DSH_HOME>/storages/lean-router/token-report.json`（`DSH_HOME` 缺省为 `~/.dsh`；可用 `config.snapshotPath` 覆盖路径、`config.snapshot: false` 关闭）。这样代理用 `read` 就能直接读到与命令同源的数据，不必再由用户复制粘贴。快照含 totals 与按会话聚合的 records/prompt/input/cacheRead/cacheWrite/output/reasoning 及最近 turn/step/seq。
- **`/token-report json` 口径**：命令新增 `json`，直接输出快照文件内容（与文件字节一致）；文件不存在时返回 `{"error":"snapshot missing","path":"..."}`。`session` 与 `all` 的文本格式不变。
- 写入是原子的（先写 `.tmp` 再 rename），目录自动创建；任何写入失败只 warn 一次，不影响记录与命令。

### 测试

- 新增 6 项（默认路径与配置解析、单条记录结构、跨会话聚合、关闭开关、写失败不抛、`json` 与文件字节一致）；全量 269 项、268 通过、0 失败、1 skip。

## 2.2.6 (2026-11-29)

### 新增

- **旧工具结果降级**：新增 `lean-history-downgrade` 插件，在 `agent/pre-step`（历史定稿前）检查模型可见的工具结果——未降级条数严格超过 32 条时批量降级，最近 6 条永远保留原样，错误结果与已降级结果跳过。改写走 `session.append` 的 `surfaceOp: replace`，原始事件保留在日志里可重放，并配套写一条 `compaction/prune`。插件全链路失败安全：钩子体整体 try/catch，异常只 warn 一次、绝不阻断 step；缺少 `surface` 相关能力时静默跳过；构造期不抛任何异常；`DSH_LEAN_ROUTER_DOWNGRADE=0` 可整体关闭。
- **为什么是 32/6**：按实测前缀约 155k token/轮与缓存价差重算，16/6 摊销后净省约 30k/轮（19%），32/6 约 52k/轮（34%），因此取 32/6。真实 Session 复测：39 条 × 12000 字符 → 选中并降级 33 条，本批省 391,974 字符，surface 长度与顺序不变，二次运行零变更。

### 测试

- 新增 23 项（纯函数 9 项、插件 14 项）；全量 263 项、262 通过、0 失败、1 skip，verify 全 PASS。

## 2.2.5 (2026-11-29)

### 变更

- **并行调用引导具体化**：persona 第 6 条里那句泛泛的 "Batch independent calls into one step" 实测无效——全语料 22165 条 assistant 消息中 91.65% 只携带一个工具调用，带两个及以上的仅 4.68%（lean-router 预设下 10.88%）。现改为一段 306 字符的具体引导：只读工具 `read`/`grep`/`glob`/`read_image` 的独立调用放进同一条消息可以真正重叠执行；`pwsh`/`edit`/`write` 同批虽被串行，但仍只花一次往返；不要把被遮挡的工具名混进同一批，否则整批被拒、兄弟调用都不执行。
- **不新增 façade 工具**：宿主侧 tool-calls 本身就是批量原语（数组入参、默认并发上限 10、结果按模型顺序写回），仓库侧没有任何代码限制并行，因此这一版只改引导文本。
- persona suffix 3862 → 4130 字符（+268），仍在 4200 字符上限内。

### 测试

- 新增 12 条断言（四个只读工具名、三个写向工具名、遮挡整批拒绝、并行块 ≤320 字符、suffix ≤4200）；全量 240 项、239 通过、0 失败、1 skip。

## 2.2.4 (2026-11-29)

### 新增

- **历史体积预算**：工具结果进入会话历史前施加 12000 字符上限——超出时保留头 60% 与尾部 40%，中段替换为一行标记，标记含被省略字符数并提示用 offset/limit 或更窄查询回读；被丢弃中段里命中错误/失败/异常/退出码/结论特征的整行最多带回 20 行。合法 JSON 不截断（保持可解析），结果恒短于原文且幂等。它接在既有输出压缩之后串联执行（`lib/toolface/executor.js`），仍只改 content 不改 value。
- **选点依据**：本机 221 个会话、21844 轮 usage 实测——prompt 的 96.6% 是 cacheRead（每轮均值 131.8k），fresh input 仅 4.6k/轮、output 1.0k/轮；首轮 prompt（静态底座）中位数 23.4k，历史部分约占每轮 83%。因此这一版打在历史体积上，而不是继续压只占 17% 的静态文本。

### 测试

- 新增 `test/history-budget.test.mjs` 13 条；全量 239 项、238 通过、0 失败、1 skip，verify 全 PASS。
- 生产形状复测：128k 字符样本压到 12000（-90.6%），头尾逐字保留，二次调用返回同一引用。

## 2.2.3 (2026-11-29)

### 变更

- **移除强制开头句式**：`spec` 带不再要求推理与回复首句以 "We need …" 开头，`react` 带不再要求 "I'm doing …"。实机使用后判定该句式对路由与产出无收益，只额外增加固定 token 与表达噪音；`guideText` 现只保留任务基调与固定的收敛/反跑题锚（`GUIDE_TAIL`）。`personaText`、`ROUTER_PROMPT` 与分片均未改动。
- **测试改为反向断言**：`test/router-bands.test.mjs` 现在断言三条带的 `guideText` 都不含 "We need"、"I'm doing" 或对首句的约束，防止句式被重新加回。

## 2.2.2 (2026-11-29)

### 修复

- **创建会话直接失败（`agent-preset/invalid`）**：2.2.1 把 `lean-usage-ledger` 移进 preset 的 `plugins` 后，插件在 `apply` 里直接读 `ctx.commands`；cordis 4 要求先声明注入，未声明就读取会抛 `cannot get property "commands" without inject`，宿主新建与恢复会话都因此失败。插件现声明 `inject: ['commands']`（命名导出与默认导出同体）：`commands` 未就绪时 cordis 等待而不是加载，命令缝始终缺席时插件静默不挂载，两种情况下都不再打断宿主；`/token-report` 行为不变。
- **回归测试**：新增 `test/usage-ledger-inject.test.mjs`，用真实 cordis 复现“先加载插件、后提供 `commands`”的顺序，断言不抛错、`commands` 出现后注册 `/token-report`。

## 2.2.1 (2026-11-29)

### 修复

- **`/token-report` 在真实环境不出现**：`lean-usage-ledger` 原先注册为顶层加料件（与 `lean-delivery-gate`、`lean-concurrency` 同层），但 `ctx.commands` 服务是在 preset scope 内提供的，顶层行拿不到，插件会按降级路径静默跳过。现已移入 `lean` 与 `balance` 两个 preset 的 `plugins` 数组（与 `command-goal` 同层），命令因此能真正注册。

## 2.2.0 (2026-11-29)

### 新增

- **`/token-report` 账本命令**：新增 `lib/lean/usage-ledger.js`，以预设顶层加料件 `lean-usage-ledger` 生效，订阅宿主的 `session/event` 并只收 `assistant/message` 且带 `usage` 的事件。命令输出记录条数、`prompt` 总量（input+cacheRead+cacheWrite）、五项分项与最近一条的 `turn/step/seq`；没有任何记录时明确说明尚未采集。所有失败路径只 warn 不抛，卸载时释放订阅。

### 优化

- **`search` 懒取参数 schema**：`code_tools_search` 不再返回完整 `parameters` 与 `output` schema，改为返回 `params` 参数名数组（无可枚举属性时给 `noParams`）；完整 schema 由 `code_tools_describe` 提供。8 行满页实测输出 8380→1924 字符（-77%）。
- **lean persona no-op 审查**：删去宿主已注入的语言要求、与规则 4 重复的 `DELIVER` 软门、与规则 1 重叠的 `Diligence` 钩子并压缩措辞，4581→3862 字符（-15.7%）；13 条规则编号与全部判据保留。

### 说明

- 三项都是静态或输出侧改动，真实收益需重启后在宿主里观察，尚未做真机验证。
- `search` 只给参数名后，调用不熟悉参数形状的工具前应先 `describe`；SDK 文本已同步改写。

## 2.1.1 (2026-11-29)

### 优化

- **静态工具面瘦身**：`code_run` 的 description 459→298 字符、SDK 说明 2340→1738，合计 3346→2526（-24.5%）；required/enum/属性名与 `timeoutMs` 条件语义均由新增的结构契约断言锁定，每轮常驻注入因此减少约 820 字符。
- **工具输出保守压缩**：新增 `lib/lean/output-slim.js`，并在 `lib/toolface/executor.js` 的 `describe()` 里给每个可见工具就地包装 `finalizeContent`。压缩只在输出超过 2000 字符时启用：折叠相邻重复行，以及字符串数组里相邻重复元素（保留首个 + 一个 marker 元素）；错误、异常、失败、退出码、路径与结论行永不折叠。JSON 输出保持可解析、键与类型不变，只改模型可见 content，不改程序内 value；原有 `finalizeContent` 会被串联而不是覆盖。

### 说明

- 两项都是静态或输出侧的改动，真实收益需重启后在宿主里观察，尚未做真机验证。
- 输出压缩对重复日志类输出收益明显（示例 3788→172 字符），对无重复的输出不生效。

## 2.1.0 (2026-11-29)

### 新增

- **独立 token 账本库** `lib/token-ledger/`：`createMemoryUsageAdapter`（按 session/turn/step/seq 去重排序、范围读取与订阅）、`captureRequestSnapshot`（只保留元数据与哈希，拒绝原始 prompt 与工具输出）、`createTokenReport`（真实 Usage 与归因分离，显式断言产出 `pass`/`successRate`/`reasons`）。
- **live Usage adapter** `lib/token-ledger/live.js`：订阅宿主 `session/event`，只收带 `usage` 的 `assistant/message`；`hydrate` 用 `snapshotEvents` 半开区间补录；服务缺失、logger 异常与订阅失败均降级跳过，`dispose` 幂等。
- **包导出** `./token-ledger` 与 `./token-ledger/live`。

### 变更

- **思考句式按 band 分流**：spec 带 `guideText` 末尾要求推理与回复第一句以 "We need …" 开头并先陈述缺口；react 带要求以 "I'm doing …" 开头并直接说明动作；weak 不加强制句式。`personaText`、`ROUTER_PROMPT` 与分片未改动。

### 说明

- 账本当前只做 durable Usage 回放，不重跑模型；live adapter 尚未挂载到预设，运行时不会自动采集。
- 本机宿主 0.2.2-rc.5 无 costMeter 服务，历史记录不得以 cost-meter 聚合数据充当逐请求 Usage。

## 2.0.0 (2026-11-29)

**破坏性变更：技能子系统整体移除。** 这一版只剩三层——lean 省 token、router 思考链路由、toolface 工具遮蔽。

### 移除

- **mattpocock 技能深度合作**：`lib/skillgate.js`（每轮 31 技能全量打分、分档、ds-* 裁决、8k 软降级）、`lib/skill-provider.js`（rank 350 provider、两级来源）、`lib/gate-runner.js`（pre-step 门控接线）、`assets/skills/`（31 个技能正文副本）、`assets/skills.matrix.json`、`assets/gating.weights.json`、`skills.manifest.json` 全部删除；预设并集快照里的 `skill-lean-router` provider 行一并摘掉。
- **审计与面板**：`lib/audit-sink.js`、`lib/audit-commands.js`、`ui/go.json` 删除；`/lean-audit` 命令下线。
- **技能面板 UI**：`lib/skills-panel.js`、`lib/client.js` 删除；`/panel` 命令下线；`package.json` 去掉 `exports["./client"]` 与 `dsh.client` 声明（不再产出客户端 bundle）。
- **`/skill` 命令**下线；router 只保留 `/band`。
- `npm run drift` 脚本与 `scripts/check-drift.mjs` 删除（不再有技能副本可漂移）。
- 文档 `docs/matrix.md`、`docs/matrix.en.md`、`docs/技能门控-设计说明.md`、`docs/面板-设计说明.md`、`docs/HANDOFF-2026-11-22.md` 删除。

### 变更

- `lib/index.js` 收敛为合法空插件（`inject = []`、`apply()` 返回 undefined）；宿主层不再需要 `lean-router-client-host` 行。
- `lib/router.js` 的 `inject` 从 `["agents","systemPrompt","commands","skills"]` 收为前三项；`gate` / `audit` / `auditPath` / `weightsPath` 仍被接受但无行为（兼容旧 patch 配置，不再让插件启动失败）。
- doctor 从 7 项改为 11 项，并新增两条防回流检查：patch 不得再出现 `skill-lean-router` 与 `lean-router-client-host`。

### 测试

- 删除 9 个技能相关测试文件；router / plugin-entry / integration-preset 断言同步收敛。当前 `npm test`：157 tests / 156 pass / 1 skip / 0 fail；`npm run verify` PASS。

## 1.1.0 (2026-11-25)

- 变更（形态，用户拍板）：技能面板从「顶栏按钮 + body 浮层」改为**右侧栏标签页**。浮层要点开、会遮挡主对话、不能并排，本身就不是可用形态，1.0.9 的 `#lean-router-panel` 浮层实现整体废弃。
- 新增：按真机范例 `@modusensus/dsh-mneme` 与 `dsh-cost-meter` 的契约接入右栏 —— 类型与引导挂 `sidebarRightTabs.register({ id, kind, title, guide })`（注册前先 `get(id)` 查重，宿主对重复 id 会抛 `tab type id … is already registered`）；正文与标题挂 `sidebar.right.pane.tab` / `sidebar.right.pane.tab.title`，spec 用 `{ name, key }` 关联类型。
- 新增：顶栏「技能」按钮保留为快捷入口，点击走 `ctx.get("sidebarRight").openTab(kind)` 直接打开右栏标签。
- 修复：opener 改用 `ctx.inject(["slots"])` 就绪后的 scoped ctx 取 `sidebarRight`，避免又踩「服务还没注册」的时机坑。
- 约束：不再往 `document.body` 追加任何元素；当前版本只做壳（标题 + 两行说明），样式全部继承宿主主题 token，不写死颜色。224 测试全绿。

## 1.0.9 (2026-11-24)

- 修复（真机，渲染）：顶栏按钮能出现，但点击后面板只在那一行显示成「一条黑条」。原因是面板原先作为 React 组件渲染在顶栏 slot 内部，`position: fixed` 被祖先元素的 `transform` / `overflow` 限制在那一行里。改为挂到 `document.body` 的纯 DOM 浮层（`#lean-router-panel`），slot 里只留按钮；浮层层级提到 `2147483000`，点遮罩或 ✕ 关闭，再点按钮收起。
- 测试：新增「点按钮把面板挂到 body、再点一次移除」断言；222 测试全绿。

## 1.0.8 (2026-11-24)

- 修复（真机，客户端时机）：`lib/client.js` 的 `apply` 执行得比 `slots` 服务注册还早。此时 `ctx.get("slots")` 是 `undefined`，1.0.7 直接走 DOM 兜底，而那时 `document.body` 尚未建立 → `domFallback()` 静默 return。真机表现就是「bundle 已加载、控制台零报错、界面上什么都没有」。改为与 `dsh-cost-meter` 用 `e.inject(["locale"], …)` 同款写法：`ctx.inject(["slots"], cb)` 等服务就绪后再注册，服务变化时自动重跑。
- 改进：`register` 的 spec 补上 `inject: () => ({})` props 工厂（cost-meter 每次注册都带该字段）。
- 改进：兜底改为「2 秒后仍未注册成功才插入纯 DOM 按钮」，让「没挂上」可见，不再静默消失。
- 测试：`test/client-plugin.test.mjs` 改为覆盖三条路径——`ctx.inject(["slots"])` 就绪注册、无 `ctx.inject` 时直接注册、slots 永不出现时 2 秒后插兜底。221 测试全绿。

## 1.0.7 (2026-11-24)

- 修复（真机致命，客户端）：`lib/client.js` 取 slot 服务的方式。客户端 cordis 里 `slots` / `register` 都是**服务**，直接读 `ctx.register` / `ctx.slots` 会抛 `Error: cannot get property "register" without inject`；旧代码把这个属性访问写在 `try` 之外，一抛就整个 `apply` 失败，连纯 DOM 兜底都跑不到 —— 这正是顶栏「技能」按钮一直不出现的真因（0.2.3 控制台原文：`dsh-lean-router: failed: Error: cannot get property "register" without inject`）。改为与 `dsh-cost-meter` 一致的写法：`const slots = ctx.get("slots")`，再 `slots.inject(slot, () => slots.register(spec, Component))`；服务缺失时才退回 DOM 兜底。
- 新增回归：`test/client-plugin.test.mjs` 用假 `window.__ModuleLoader__` 加载真实 `lib/client.js`，ctx 的 `register` / `slots` 属性被故意设成「一读就抛」，断言注册只走 `ctx.get("slots")` 且返回 disposer；另一条断言服务缺失时确实插入了 `#lean-router-dom-fallback` 按钮。220 测试全绿。

## 1.0.6 (2026-11-23)

> 1.0.5 已发到 npm，但下面两处缺陷是它在 0.2.3 真机**首次激活**时才暴露的，请直接用 1.0.6。

- 修复（真机致命）：`lib/index.js` 的 `inject` 形状。cordis 的 inject 只有两种形状 —— 服务名数组，或「服务名 → 拦截配置」映射（`registry.ts: Inject<M> = (keyof M)[] | { [K in keyof M]?: M[K] }`）。1.0.5 写的 `{ required: [], optional: ["skills"] }` 被解析成两个叫 `required` / `optional` 的服务，宿主层 `lean-router-client-host` 永远 PENDING（实机诊断：`pending (waiting for services: required, optional)`），`apply` 不执行 → 客户端 bundle 不被 `dsh-client-modules` 扫描（顶栏按钮不出现）、启动自检 `boot.log` 从不生成。改为 `inject = []` + `apply` 内 `ctx.inject(["skills"], cb)`：宿主层立即激活，预设层等 skills 就绪后再注册 provider。
- 修复（真机致命）：`/panel` 的 `input.hint` 是空字符串。0.2.3 的 `@deepseek-ai/dsh-commands` 在 `normalizeDefinition` 里对空 hint 抛 `TypeError: command "panel" input hint must not be empty`，整条 `lean-router-commands` 因此不激活。改为 `[summary|skills|round|stats|never] [all]`（与 `parsePanelArgs` 实际接受的参数一致）。
- 新增回归：`test/plugin-entry.test.mjs` 断言 inject 形状（不得出现 required/optional 键）、宿主作用域不碰 skills、预设作用域走 `ctx.inject`、无 `ctx.inject` 时退化；`test/router.test.mjs` 增加「每个命令的 input hint 都非空」断言。218 测试全绿。

## 1.0.5 (2026-11-23)

### 适配 DSH 0.2.3 内核（实测基线 0.2.3-alpha.2）

- 修复（致命）：`engines.dsh` 上限 `<0.2.3-0` → `<0.2.4-0`。DSH 的兼容性校验（`@deepseek-ai/dsh-app-boot` 的 `evaluatePluginCompatibility`）用 `semver.satisfies(runtime, range, { includePrerelease: true })`；按 semver 预发布优先级 `0.2.3-0 < 0.2.3-alpha.2`，旧范围把 0.2.3-alpha.2 判为不兼容，安装与激活都会被拦。放宽后 0.2.1-rc.5 至 0.2.3 全系列都满足。
- 变更：`dependencies` 的 `@deepseek-ai/dsh-tool-executor-native` 从 `^0.2.2-alpha.3` 放宽为 `>=0.2.2-alpha.3 <0.2.4-0`。实测 0.2.3-alpha.2 与 0.2.2-rc.5 的实现逐字节相同（全文件 SHA256 对比，仅 `package.json` 变），vendored executor 无需改动。
- 变更：`peerDependencies` 的 `@deepseek-ai/cordis` 从 `~4.1.0` 放宽为 `>=4.1.0-0 <4.3.0-0`。宿主 0.2.3-alpha.2 装的是 cordis 4.2.0-alpha.1，旧区间不含 4.2 的预发布。cordis 4.2 只改内部符号（`symbols.config` → `symbols.metadata`）与 `ValidationError` 的 issue 路径处理，**effect 契约未变**；本包运行时不 import cordis，仅用其插件形状，故无需改代码。
- 复核无破坏：客户端加载契约（`dsh-client-modules` 扫描 `dsh.client` + `exports["./client"]`）与 0.2.2 一致；补丁里引用的 26 个 `@deepseek-ai/dsh-*` 插件在 0.2.3 全部仍存在。

### 技能面板阶段 1（1.0.5 内容，此前只在提交里、未发布）

- 新增：`/panel` 命令作为技能面板的可用形态（服务端渲染，不依赖客户端 slot），并在客户端浮层上按场景分组、加子视图、隐藏全关技能、修列对齐。
- 修复（真机）：包改在宿主作用域加载，客户端 bundle 才会被 `dsh-client-modules` 扫到；去掉 `react-dom` 依赖，改走 `ctx.inject`/`ctx.register`；补纯 DOM 兜底，用于区分「bundle 没加载」与「slot 没挂上」两种失败。
- 修复：技能注入改为可选，宿主那一行 patch 才真正 apply 成功；逐轮技能门控已启用。

## 1.0.4 (2026-11-22)

- 新增（技能面板阶段 1）：客户端插件骨架 —— 顶栏「技能」按钮 + 占位浮层面板（`lib/client.js`、`dsh.client.platform=web`、`exports['./client']`）。加载契约对齐 dsh 的 `window.__ModuleLoader__.load({ id, factory })`，UI 注册走 `ctx.slots.register`；面板用 `ReactDOM.createPortal` 挂 body，不依赖侧边栏。本阶段只验链路，真实数据与一键工作流在后续版本接入。
- 改进（可视化）：`/band` 从「三段英文纯文本」改成一眼看清的排版 —— 第一行一行状态（如 `▲ react · 已按首条消息分类，关键词不再改带 · 可选 spec / react / weak`），中间是三带差异表格（当前档位用 `**▲ spec**` 粗体标记），末尾是「最近一次自动分类」及其依据（build/fix 词命中数 + 命中的词）。
- 新增：`lib/bands.js` 导出 `explainClassification(text)`，返回带号 + 两路命中数 + 词样例（最多 3 个）；`classifyTask` 改为它的薄封装，分类结果与 1.0.3 完全一致。
- 新增：路由状态增加 `manual` 与 `last` 字段，用于区分「手动指定 / 按首条消息自动分类 / 还没分类」三种来源。近场引导文本不变（零写入契约不变）。
- 变更：`/band`（无参）与 `/band help` 等价，都输出状态面板；改档确认从 `Router band set to x.` 改为 `▲ x · 已切换`。
- 测试：`/band` 断言升级为
「第一行是状态 / 有三带表格 / 当前档位粗体 ▲ / 无消息时明确说明」，203 测试全绿。

## 1.0.3 (2026-11-22)

- 修复（真机致命）：preset 的 plugins 列表里误挂了**宿主层服务插件** `ptc-runtime`（`@deepseek-ai/dsh-ptc-runtime-node`）。dsh 的 preset 在独立 scope 里激活，重复挂载该服务会失败 → `agentPresets.register` 抛错 → 整条 `preset-lean-router` 不注册（真机现象：预设列表只剩 balance）。该行本就由宿主 `dsh-base/cordis.patch.yml` L407-408 挂载，`code_run` 依赖的 `ctx.get('ptcRuntime')` 会向宿主层查找，preset 内无需重复声明。
- 变更：`frag-preset` 并集行 22 → 21（覆写块 20 + toolface），`cordis.patch.yml` 同步重建。
- 新增回归：`integration-preset` 与 `patch-yaml` 两处断言 preset 内不得出现 `ptc-runtime`。

## 1.0.2 (2026-11-22)

- 修复（真机致命）：`lib/lean/tool-concurrency.js` 的 `apply()` 返回了普通对象；cordis 的 effect 校验只接受 dispose 函数 / null / undefined / thenable，于是真宿主抛 `Invalid effect` —— 插件列表标红「异常」，且同一 overlay 里排在它之后的 `preset-lean-router` 行不再注册（预设列表只剩 balance）。
- 新增：`tool-concurrency` / `delivery-gate` / `router` / `toolface` 四套测试各加一条「apply 返回值必须满足 cordis effect 契约」断言，防回归。

## 1.0.1 (2026-11-22)

- 修复：`cordis.patch.yml` 里 `ptc-runtime` 行缩进错误（dsh 解析 overlay 失败、安装被回滚）。
- 修复：`npm test` 改为 `node --test "test/*.test.mjs"`（目录参数在 Node 24 报错）。
- 新增：回归测试用 js-yaml + `!!js` 标签解析全部补丁，对齐 dsh 的 overlay 装载器。
- 杂项：js-yaml 加入 devDependencies；版本引用更新。

## v1.0.0（2026-11-21）

一张插件卡六个层全部落地（票 02–06 交付 + master 集成），audit 面板（票 07）进行中、真安装器（票 09）待做。

### 新增

- **lean 层四机制**（票 03，lib/lean/）：轮次压缩（thresholdRatio 0.25 / retainTokens 20000 / retries 1 / auto）、工具输出裁剪（8192/4096/1024 + marker）、关 6 插件（disabled 清单）、行为纪律双档（lean 13 条 + 3 软门 + 自检钩 / balance 3 条）；加料件 delivery-gate（默认关，2 轮）与 glob/grep 并发标记（默认开）。
- **plan-mode v1 并入**（lib/lean/plan-mode.js）：逐行照抄 flash L93-107。
- **toolface 层**（票 04，lib/toolface/）：vendored dsh-codemode 0.3.0（main @ f9758ec）8 模块 file-for-file，适配点以注释标明；遮蔽 ['mcp__'] + 预设外全部、code_run 传输、meta 4 工具、直呼拒绝、retention 双清理、maxParallelSubCalls 10。
- **router 层**（票 05，lib/router.js + lib/bands.js）：spec/react/weak 三带、[router] 显式指令、关键词自动分类、近场引导（lean-router:guide，order 220）、勤勉自检（每 10 轮）、/band 与 /skill 命令、继承会话跳过。
- **skillgate 层**（票 06，lib/skillgate.js + lib/skill-provider.js）：31 技能全量每轮打分（场景映射 + 关键词双信号）、autoScore 2 / hintScore 1 分档、ds-* 场景裁决、tokenBudget 8000 软降级、近场渲染、内存审计环形缓冲、rank 350 provider、两级来源解析。
- **31 技能内置副本**（assets/skills/ + skills.matrix.json + skills.manifest.json）：主人逐条拍板的双开矩阵（13 双开 / 10 仅模型 / 8 仅用户）。
- **构建与自检**（scripts/）：build-bundle（base + 4 分片拼 cordis.patch.yml）、check-drift（warn-only）、doctor（7 项）、integrate-preset（生成 frag-preset 并集快照）、verify（build --check + doctor）、install（安装说明输出）。
- **exports 四子路径**（package.json）：./router、./toolface、./lean/delivery-gate、./lean/tool-concurrency。
- **双语文档**（本目录 + README.md/README.en.md/NOTICE.md）：五主题双语与四上游致谢表（票 08）。

### 裁定（v1 如实记录）

- **frag-preset 并集快照 = 唯一生效 preset 行**：cordis patch 对 preset 行键级整体替换，frag-lean/frag-toolface 同 id 覆写互相清场；scripts/integrate-preset.mjs 生成并集快照、排在 FRAGMENTS 最后。
- **balance 预设行暂不含路由指令**：lean 行 suffix 已拼接 ROUTER_PROMPT，balance 行末行保留占位注释。
- **plan-mode PTC 句保留 flash 原文**：末段 "Under programmatic tool mode ... run_code" 不改（master 裁定：run_code 仍为内置 PTC 传输）。
- **门控走注入缝而非重调 list()**：宿主 SkillRegistry.collect() 缓存生效时审计标注 mode "fallback-cached-list"。
- **8k 软降级**：tokenBudget 8000，降级个数不设上限，只设总量软保险。
- **四篇中文设计说明保持中文（v1）**：docs/复核-关插件清单.md、工具遮蔽-接线说明.md、技能门控-设计说明.md、路由-设计说明.md 为内部工程文档；英文用户读 README.en.md 与 docs 五主题。
- **ptc-runtime 服务行由 master 补挂**：codemode 上游补丁不带此行，而 code_run 的 transport 依赖 ctx.get('ptcRuntime')（lib/toolface/transport.js:221-224）；按宿主 dsh-base/cordis.patch.yml L407-408 同款行挂进并集快照（frag-preset 22 行，scripts/integrate-preset.mjs EXTRA_ROWS）。

### 引擎与依赖

- engines：`>=0.2.1-rc.5 <0.2.3-0`（实测基线 0.2.2-rc.5）。
- dependencies：`@deepseek-ai/dsh-tool-executor-native ^0.2.2-alpha.3`——缺失时 executor 退化为安装提示 stub（describe 抛错 / execute 拒绝），不静默。

### 进行中（不在本版承诺内）

- 票 07：审计流 JSONL 落盘、ui/go.json 面板卡片（决策行 + 得分表 + token 对比 + 黄条）、命中统计 + 手动权重配置。
- 票 09：真安装器、fixture 路径注意事项、--uninstall 回滚。
