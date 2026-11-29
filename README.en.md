# dsh-lean-router

A DeepSeek Harness (DSH) cordis plugin tuned for DeepSeek V4.1 Flash: **one plugin card** fusing three layers — the lean token-saving four mechanisms (flash-presets measured tuning), `code_run` tool masking (the codemode seam), and thinking-chain routing across three bands (routing-suite ideas).

Chinese version: [README.md](./README.md).

## The three layers

| Layer | Code | Job |
|---|---|---|
| lean | lib/lean/ | turn compaction (thresholdRatio 0.25 / retainTokens 20000), tool-output pruning (8192/4096/1024), six redundant plugins turned off, two behaviour-discipline tiers (lean 13 rules / balance 3 rules), plan-mode v1, plus two add-ons: the delivery gate and glob/grep concurrency markers |
| toolface | lib/toolface/ | hides every tool the preset does not own from the **model-facing request** (`mcp__` prefix plus everything outside the preset) and keeps `code_run` as the only transport; a program can still discover and call the masked tools |
| router | lib/router.js · lib/bands.js | spec/react/weak bands + the `[router] band=` directive + near-field guides (zero-write) + a diligence reminder every 10 turns + the `/band` command |

> Since 2.0.0 the **skills subsystem is gone entirely**: no bundled mattpocock 31 skills, no per-turn scoring gate, no audit channel and no skills panel UI. See the [changelog](./docs/changelog.en.md).

## Target DSH

engines: `>=0.2.1-rc.5 <0.2.4-0` (measured baseline 0.2.3-alpha.2, still compatible back to 0.2.1-rc.5). DSH is in developer preview; breaking changes are handled by the engines gate and the doctor self-check, never by silent degradation.

## Install

~~~powershell
dsh plugin --profile desktop add npm:dsh-lean-router@2.0.0
~~~

After restarting DSH, pick **Lean router** (the lean tier) or **Lean router (balance)** (the weaker-constraint tier) for new sessions. For local development install from a `link:` path; see [quickstart](docs/quickstart.en.md).

## Usage

1. Presets: **Lean router** (13 rules + 3 soft gates + routing) or **Lean router (balance)** (3 rules, no routing directives yet).
2. Explicit routing directive, written in the first real user message:

   ~~~text
   [router] band=spec
   [router] band=react task=split the home page into components
   [router] band=auto
   ~~~

3. Commands: `/band` to view or switch the band, `/compact` for manual compaction.
4. Masking is automatic: the model's tool list only contains the preset's own tools plus `code_run`; MCP and out-of-preset tools are discovered inside a `code_run` program with `tools.code_tools_search(...)`.

## Docs

| Topic | English | 中文 |
|---|---|---|
| Architecture | [architecture.en.md](docs/architecture.en.md) | [architecture.md](docs/architecture.md) |
| Configuration | [configuration.en.md](docs/configuration.en.md) | [configuration.md](docs/configuration.md) |
| Quickstart | [quickstart.en.md](docs/quickstart.en.md) | [quickstart.md](docs/quickstart.md) |
| Install | [install.en.md](docs/install.en.md) | [install.md](docs/install.md) |
| Changelog | [changelog.en.md](docs/changelog.en.md) | [changelog.md](docs/changelog.md) |
| Release checklist | [release-checklist.en.md](docs/release-checklist.en.md) | [release-checklist.md](docs/release-checklist.md) |

Internal engineering notes are Chinese only: [routing](docs/路由-设计说明.md) · [tool-masking wiring](docs/工具遮蔽-接线说明.md) · [disabled-plugin review](docs/复核-关插件清单.md).

## Self-check

~~~powershell
npm test          # node --test "test/*.test.mjs"
npm run build     # rebuild cordis.patch.yml (base + 4 fragments, fixed order)
npm run doctor    # 11 structural checks
npm run verify    # build --check (byte-identical) + doctor
~~~

## Current state (stated plainly)

- The balance preset carries no routing directives yet.
- The plan-mode policy paragraph keeps the upstream flash text (including the PTC `run_code` sentence).
- Tool masking depends on `@deepseek-ai/dsh-tool-executor-native`; when it is missing the executor degrades to an install-hint stub and the first `describe` throws instead of failing silently.

## License and credits

MIT, see [LICENSE](LICENSE). The upstream contribution map and license statements are in [NOTICE.md](NOTICE.md): dsh-flash-presets (LarryE135) · dsh-codemode (dsh-codemode contributors) · dsh-routing-suite (yjh051108).
