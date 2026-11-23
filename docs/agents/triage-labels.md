# 分诊标签

技能用五个规范角色说话；本文件把角色映射到本仓库实际使用的标签串。

| 规范角色 | 本仓库标签 | 含义 |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | 维护者需要评估 |
| `needs-info` | `needs-info` | 等报告者补充信息 |
| `ready-for-agent` | `ready-for-agent` | 规格已完整，可交给 AFK 代理 |
| `ready-for-human` | `ready-for-human` | 需要人来实现 |
| `wontfix` | `wontfix` | 不处理 |

技能提到某个角色（如 "apply the AFK-ready triage label"）时，用上表对应的标签串。要改词表就改「本仓库标签」列。`wontfix` 此前已存在，其余四个由本次 setup 创建。
