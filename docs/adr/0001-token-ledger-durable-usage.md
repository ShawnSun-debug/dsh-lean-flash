---
status: accepted
---

# Token 账本以 durable session/event 为真相源

cost-meter 的 `ledger.json` 是按天、会话和模型聚合的快照，没有逐 request 记录；lean-router 又需要把真实 Usage 与 RequestSnapshot、任务结果关联起来做回放。因此第一版不修改宿主：以 `session/event` 的 durable `assistant/message` 作为 Usage 主账本，`llm/stream` 只提供实时辅助，costMeter Remote 用于对账；Usage 保留宿主原始字段并显式计算 `prompt = input + cacheRead + cacheWrite`。

第一版只做 durable Usage 回放，不重跑模型。RequestSnapshot 用于归因，不产出 token 真值；live shadow A/B 被推迟到账本可信之后。这样能先验证字段、去重、对账和任务结果关联，但暂不能证明新压缩策略的 token 节省。

当前实现增量先落地为独立库与 fixture adapter，用来验证 Usage 归一化、快照隐私边界、显式断言与报表契约；实时 `session/event`/`llm/stream`/costMeter adapter 与真机 E2E 不属于本增量，待库契约稳定后接入。
