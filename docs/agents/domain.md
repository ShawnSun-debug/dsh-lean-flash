# 领域文档

工程技能探索本仓库领域文档的方式。**布局：单上下文（single-context）。**

## 探索前先读

- 根目录 **`GLOSSARY.md`**（若存在）
- **`docs/adr/`** 下与你要动的区域相关的 ADR
- `docs/` 下已有的设计说明（架构、配置、路由、工具遮蔽、技能门控等），与当前课题相关时读

以上任一不存在就**静默继续**：不要提它们的缺失，也不要主动建议先建。`/domain-modeling`（经 `/grilling --docs` 与 `/improve-codebase-architecture` 到达）在术语或决策真正定案时才惰性创建。

## 文件结构

单上下文（本仓库）：

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-<决定>.md
│   └── 0002-<决定>.md
└── lib/            ← 实现
```

只有本仓库变成多包仓库（`pnpm-workspace.yaml` / `workspaces` / `packages/*`）时才改多上下文：根 `GLOSSARY-MAP.md` 指向各上下文的 `GLOSSARY.md`，`docs/adr/` 存系统级决策，`src/<context>/docs/adr/` 存局部决策。

## 用词表里的词汇

输出产物（issue 标题、重构提案、假设、测试名）里出现领域概念时，用 `GLOSSARY.md` 定义的那个词，不要漂移到它明确避开的同义词。

需要的概念词表里没有，这本身是信号：要么你在发明项目不用的语言（重新考虑），要么真有缺口（留给 `/domain-modeling`）。

## 撞 ADR 要显式指出

输出与既有 ADR 冲突时，明说，不要静默覆盖：

> _与 ADR-0007（<决定>）冲突，但值得重开，因为……_
