# Architecture

> Three layers in one picture: **lean -> toolface -> router**, all inside a single cordis plugin card (one preset plus a few top-level rows). Chinese original: [architecture.md](./architecture.md).

~~~text
┌─────────────────────────────────────────────────────────────────────┐
│                 DSH host (engines >=0.2.1-rc.5 <0.2.4-0)              │
├─────────────────────────────────────────────────────────────────────┤
│ preset preset-lean-router (the union snapshot in frag-preset.patch.yml)│
│                                                                     │
│  1) lean layer (ticket 03)                                          │
│     - turn compaction: thresholdRatio 0.25 / retainTokens 20000      │
│     - tool-output pruning: 8192 / 4096 / 1024 + marker              │
│     - six redundant plugins off; two discipline tiers (lean 13 / balance 3) │
│     - plan-mode v1 folded in                                        │
│  2) toolface layer (ticket 04)                                      │
│     - describe() keeps only preset tools + code_run                 │
│     - execute() refuses direct calls to masked names                │
│  3) router layer (ticket 05)                                        │
│     - first-turn [router] band= capture; three-band guides; /band   │
├─────────────────────────────────────────────────────────────────────┤
│ top-level rows: preset-lean-router-balance / lean-delivery-gate /    │
│                 lean-concurrency / lean-router-router /              │
│                 lean-router-commands                                 │
└─────────────────────────────────────────────────────────────────────┘
~~~

> 2.0.0 removed the former 4) skillgate, 5) audit and 6) panel layers: no bundled 31 skills, no per-turn scoring gate, no audit channel and no skills panel UI.

## 1) lean layer (lib/lean/)

- **Entry**: `lib/lean/index.js`, loaded by a row inside the preset union snapshot.
- **Turn compaction**: `compaction.js`, ratio 0.25 / retain 20000 tokens / one retry / automatic.
- **Output pruning**: `pruner.js`, 8192 / 4096 / 1024 characters per tool class with a truncation marker.
- **Disabled plugins**: `disabled.js` turns six redundant plugins off.
- **Behaviour discipline**: `persona-text.js` supplies the lean 13-rule and balance 3-rule suffixes.
- **plan-mode v1**: `plan-mode.js` (the upstream flash policy text).
- **Add-ons**: `delivery-gate.js` (off by default, two-round delivery gate) and `tool-concurrency.js` (glob/grep concurrency markers, on by default), each on its own top-level row.

## 2) toolface layer (lib/toolface/)

- **Rules**: `rules.js` - the masking predicate (`hiddenPrefixes`, default `['mcp__']`) and `normalizeConfig` validation.
- **Scope**: `scope.js` - decides which tools count as the preset's own.
- **Discovery**: `discovery.js` - the four meta tools (`code_tools_search` and friends).
- **Transport**: `transport.js` - `code_run` hands a TypeScript program to the `ptcRuntime` service; sub-calls go through the registry's public `execute()` so they keep the full pipeline (validation/policy/approval).
- **Pool**: `pool.js` - an ordered concurrency pool (parallel cap 10, exclusive barrier); a finished program runs `abandon()+drain()` against late sub-calls.
- **Executor**: `executor.js` - `describe()` *is* the model-facing request surface; `execute()` refuses direct calls to masked names before dispatch; real execution is delegated to `@deepseek-ai/dsh-tool-executor-native` (a missing dependency degrades to an install-hint stub).

## 3) router layer (lib/router.js - lib/bands.js)

- **Three bands**: `bands.js` - spec (inspect first, read-first) / react (produce directly, write-first) / weak (model-routed).
- **First-turn capture**: `agent/inbox/claimed` only accepts `source.kind === 'user'`; the `[router] band=... task=...` directive wins over keyword classification.
- **Near-field guide**: `ctx.systemPrompt.context()` registers a dynamic context (order 220); the text is constant within a band, so the host's equality check writes nothing.
- **Diligence reminder**: appended every `diligenceEvery` (default 10) turns.
- **Commands**: `/band`; the preset splits two instances: `lean-router-router` (hooks:true, commands:false, diligenceEvery:10) and `lean-router-commands` (hooks:false, commands:true) in frag-router.patch.yml.

## File responsibilities

| File | Responsibility |
|---|---|
| lib/index.js | cordis plugin entry (package root; a no-op since 2.0.0, kept as a valid plugin shape) |
| lib/bands.js | band definitions and keyword classification |
| lib/router.js | routing: capture / near-field guide / diligence / `/band` |
| lib/lean/* | compaction, pruning, disabled plugins, discipline, plan-mode, delivery gate, concurrency markers |
| lib/toolface/* | masking, `code_run` transport, discovery tools, pool, executor |
| presets/base/*.patch.yml | fragments that `scripts/build-bundle.mjs` assembles into cordis.patch.yml |
| scripts/ | build-bundle / doctor / verify / install / integrate-preset |
