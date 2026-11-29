# Configuration reference

> **Plugin-row config**, **commands and environment variables**, **exports subpaths**. Every option reaches `apply(ctx, options)` through a patch row's config, and an unknown key is an error (fail early). Chinese original: [configuration.md](./configuration.md).

> Since 2.0.0 the skills subsystem's gate weights and audit settings are gone. `gate` / `audit` / `auditPath` / `weightsPath` are still accepted but do nothing, so an old patch config cannot stop the plugin from starting.

## Plugin-row config (patch row -> module)

| patch row id | name | config keys | defaults |
|---|---|---|---|
| lean-router-router | dsh-lean-router/router | diligenceEvery / hooks / commands / guideOrder / skipInherited | 10 / true / false / 220 / true |
| lean-router-commands | dsh-lean-router/router | same | 10 / false / true / 220 / true |
| lean-delivery-gate | dsh-lean-router/lean/delivery-gate | enabled / scripts / maxRounds / timeoutMs / tailChars | false / [verify.ps1,verify.sh] / 2 / 900000 / 1200 |
| lean-concurrency | dsh-lean-router/lean/tool-concurrency | toolConcurrency{enabled, tools, sweepMs} | true / [glob,grep] / 500 |
| toolface | dsh-lean-router/toolface | hiddenPrefixes / metaTools / runToolName / guard / sdkSection / debug / searchLimit / maxDescriptionChars / maxParallelSubCalls / nativeScope / nativeTools / hiddenTools | ['mcp__'] / four meta tools / code_run / true / true / true / 8 / 240 / 10 / true / [] / [] (listed in full in frag-preset.patch.yml) |

Tool-surface config validation: `normalizeConfig` (rules.js L88-125; fewer than two `metaTools` falls back to the whole default table).

## Commands and environment variables

### npm scripts (package.json)

| Command | What it does |
|---|---|
| npm test | `node --test "test/*.test.mjs"` |
| npm run build | rebuild cordis.patch.yml (base + 4 fragments, fixed order) |
| npm run doctor | 11 structural checks |
| npm run verify | build --check (cordis.patch.yml byte-identical) + doctor |

doctor's 11 checks: package.name, package.engines.dsh, cordis.patch.yml exists, patch has the preset row, patch has the router row, patch has no skill-provider row, patch has no client-host row, lib/router.js exists, lib/lean/index.js exists, lib/toolface/index.js exists, the client bundle is gone (scripts/doctor.mjs).

### Session commands

| Command | Layer | What it does |
|---|---|---|
| /band | router | view or switch the band; `/band spec`, `/band auto`, `/band react task <one line>` |
| /compact | lean | trigger context compaction manually |

### First-message directive

~~~text
[router] band=spec|react|weak|auto [task=<one line>]
~~~

The explicit directive wins over keyword classification (human in the loop); `auto` clears the override and returns to automatic classification.

### Environment variables

| Variable | Effect |
|---|---|
| DSH_DELIVERY_GATE=0 | force the delivery gate off |
| DSH_DELIVERY_GATE=1 | force it on when config.enabled is absent |
| DSH_LEAN_ROUTER_CONCURRENCY=0 | turn the concurrency markers off (also accepts DSH_FLASH_PRESETS_CONCURRENCY=0) |

## Exports subpaths (package.json)

`.` / `./package.json` / `./router` / `./toolface` / `./lean/delivery-gate` / `./lean/tool-concurrency` — the four functional subpaths match the `name` fields of the router's two instances and the two add-on rows (`dsh-lean-router/router` and friends).
