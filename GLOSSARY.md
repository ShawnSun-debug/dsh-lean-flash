# dsh-lean-router

本上下文描述 lean-router 如何在 DeepSeek Harness 中控制路由纪律、工具可见性与 token 使用。

## Language

**Routing Context**:
一次路由决策使用的不可变输入快照，包含当前 preset、band、agent scope、工具目录与近期轮次；不包含压缩策略。
_Avoid_: routing state, session context

**Tool Surface**:
一次模型请求实际暴露给模型的工具集合及其定义投影。
_Avoid_: tool list, visible tools

**Model Request Plan**:
运行期 Token 预算编排的输出，描述本次请求的 Tool Surface、上下文与输出预算以及调用顺序；不绑定具体模型厂商格式。
_Avoid_: request config, prompt plan

**Execution Trace**:
一次模型与工具执行的可回放记录，包含请求、工具调用、结果与错误，用于区分 token 变化与任务行为变化。
_Avoid_: run log, debug trace

**Usage**:
宿主对一次模型调用计量的 token 数据，字段为 `inputTokens`（fresh）、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens` 与 `reasoningTokens`；`prompt = input + cacheRead + cacheWrite`，是 Token Report 的真相源。
_Avoid_: promptTokens, freshTokens, estimated tokens

**Usage Record**:
Usage 加上 `sessionId`、`turn`、`step`、`seq`、provider、model 与时间，用于回放与对账。
_Avoid_: ledger entry, aggregate bucket

**Request Snapshot**:
用于静态工具面与上下文归因的请求元数据；v1 默认只含 seq、header hash、工具与 schema hash、分区字符数和任务结果，不保存原始 prompt 或工具输出，也不替代宿主 Usage。
_Avoid_: prompt dump, full payload, serialized request

**Token Budget**:
一次或一组任务可分配的 token 约束，覆盖静态注入、上下文、工具输出与模型输出。
_Avoid_: char limit, context window

**Token Report**:
对一次或一组任务的静态注入、fresh prompt、output、cache 与任务成功率的汇总；字符数只作为辅助口径。
_Avoid_: cost log, usage stats
