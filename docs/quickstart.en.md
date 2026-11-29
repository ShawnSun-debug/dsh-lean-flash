# Quickstart

> **dsh-lean-router** is one DeepSeek Harness (DSH) cordis plugin card: lean token saving, thinking-chain routing and `code_run` tool masking combined in a single preset. English is secondary here; the Chinese original is [quickstart.md](./quickstart.md).

## Prerequisites

- DSH `>=0.2.1-rc.5 <0.2.4-0` (measured baseline 0.2.3-alpha.2; see the engines field in package.json).
- The package is published on npm (`dsh-lean-router`), so Path B is recommended; use Path A when you edit the code. DSH is in developer preview; engine drift is handled by the engines gate and the doctor self-check, never by silent degradation.

## Install

### Path A: local link (for development)

~~~powershell
dsh plugin --profile desktop add "link:D:\path\to\dsh-lean-router"
~~~

After restarting DSH, pick **Lean router** (lean tier) or **Lean router (balance)** (weaker-constraint tier) for new sessions.

### Path B: npm install (recommended)

~~~powershell
dsh plugin --profile desktop add npm:dsh-lean-router@2.0.0
~~~

### Stub behaviour when the dependency is missing

The package depends on `@deepseek-ai/dsh-tool-executor-native` (package.json dependencies). If that dependency is not resolved with the package (e.g. a manual directory copy), the tool-masking layer fails loudly instead of silently: the executor degrades to an install-hint stub, and the first `describe` call throws an error containing the install guidance (lib/toolface/executor.js L57-63):

> dsh-lean-router/toolface requires the dependency "@deepseek-ai/dsh-tool-executor-native". Install dsh-lean-router together with its dependencies (dsh plugin add resolves them) or upgrade the package; ...

To repair by hand, run `npm install` in the package directory or reinstall with `dsh plugin add` so the host resolves the dependency tree.

## First use

1. Choose a preset for the new session: **Lean router** (13 rules + 3 soft gates + routing) or **Lean router (balance)** (3 rules, no routing directives yet).
2. Optional explicit routing directive, written in the first real user message:

   ~~~text
   [router] band=spec
   [router] band=react task=split the home page into components
   [router] band=auto
   ~~~

   Without the directive the band is classified from keywords; ties fall back to `weak` (model-routed).
3. Commands:
   - `/band`: view or switch the routing band (spec/react/weak/auto).
   - `/compact`: trigger context compaction manually.
4. Masking is automatic: the model's tool list only contains the preset's own tools plus `code_run`; MCP and out-of-preset tools are discovered inside a `code_run` program with `tools.code_tools_search(...)`. Calling a masked name directly is refused with a hint to search first.

## Self-check

~~~powershell
node scripts/doctor.mjs   # 11 structural checks (name / engines / patch / preset row / router row / no skill-provider row / no client-host row / three entry files / client bundle removed)
npm run verify            # build --check (byte-identical) + doctor
npm test                  # node --test "test/*.test.mjs"
~~~

## Glossary

| Term | Meaning |
|---|---|
| lean | the four token-saving mechanisms (turn compaction, output pruning, disabled plugins, behaviour discipline) plus two add-ons (delivery gate, concurrency markers) |
| masking | hiding tools the preset does not own from the model-facing request while programs can still call them (toolface) |
| routing | classifying the task into one of three bands and injecting that band's guide near-field (router) |
| band | spec (inspect-and-plan) / react (hands-on-production) / weak (model-routed) |
| near-field guide | fixed text injected through a dynamic context: constant within a band, so the host's equality check writes nothing |

## Current state (stated plainly)

- The balance preset carries no routing directives yet.
- The plan-mode policy paragraph keeps the upstream flash text (including the PTC `run_code` sentence).
- Since 2.0.0 the skills subsystem (31 skills, per-turn gate, audit, panel) is gone entirely.

See [architecture.en.md](./architecture.en.md), [configuration.en.md](./configuration.en.md) and [changelog.en.md](./changelog.en.md).
