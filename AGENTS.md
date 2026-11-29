# AGENTS.md

本仓库对 AI 代理的约定。正文在 `docs/agents/`，本文件只做索引。

## Agent skills

### Issue tracker

issue 与 spec 都放在本仓库的 GitHub Issues，操作用 `gh` CLI。详见 `docs/agents/issue-tracker.md`。

### Triage labels

五个分诊角色沿用默认标签串：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。详见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局：根 `GLOSSARY.md` + `docs/adr/`。详见 `docs/agents/domain.md`。

### Release

发版用 `node scripts/release.mjs <version>`；changelog 必须先人工写中英两份。详见 `docs/agents/release.md`。

### Verification

子代理自报的数字要用生产形状样本复测；arch 图 `activate` 后要核对上下游边。详见 `docs/agents/verification.md`。
