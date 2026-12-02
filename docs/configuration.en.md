# Configuration reference

> **Plugin-row config**, **commands and environment variables**, **exports subpaths**. Every option reaches `apply(ctx, options)` through a patch row's config, and an unknown key is an error (fail early). Chinese original: [configuration.md](./configuration.md).

> Since 2.0.0 the skills subsystem's gate weights and audit settings are gone. `gate` / `audit` / `auditPath` / `weightsPath` are still accepted but do nothing, so an old patch config cannot stop the plugin from starting.

## Plugin-row config (patch row -> module)

| patch row id | name | config keys | defaults |
|---|---|---|---|
| lean-delivery-gate | dsh-lean-flash/lean/delivery-gate | enabled / scripts / maxRounds / timeoutMs / tailChars | false / [verify.ps1,verify.sh] / 2 / 900000 / 1200 |
| lean-concurrency | dsh-lean-flash/lean/tool-concurrency | toolConcurrency{enabled, tools, sweepMs} | true / [glob,grep] / 500 |
| toolface | dsh-lean-flash/toolface | hiddenPrefixes / metaTools / runToolName / guard / sdkSection / debug / searchLimit / maxDescriptionChars / maxParallelSubCalls / nativeScope / nativeTools / hiddenTools | ['mcp__'] / four meta tools / code_run / true / true / true / 8 / 240 / 10 / true / [] / [] (listed in full in frag-preset.patch.yml) |

Tool-surface config validation: `normalizeConfig` (rules.js L88-125; fewer than two `metaTools` falls back to the whole default table).

## Commands and environment variables

### npm scripts (package.json)

| Command | What it does |
|---|---|
| npm test | `node --test "test/*.test.mjs"` |
| npm run build | rebuild cordis.patch.yml (base + 4 fragments, fixed order) |
| npm run doctor | 11 structural checks |
| npm run verify | build --check (cordis.patch.yml byte-identical) + doctor |


### Session commands

| Command | Layer | What it does |
|---|---|---|
| /compact | lean | trigger context compaction manually |

### First-message directive

~~~text
~~~

The explicit directive wins over keyword classification (human in the loop); `auto` clears the override and returns to automatic classification.

### Environment variables

| Variable | Effect |
|---|---|
| DSH_DELIVERY_GATE=0 | force the delivery gate off |
| DSH_DELIVERY_GATE=1 | force it on when config.enabled is absent |
| DSH_LEAN_FLASH_CONCURRENCY=0 | turn the concurrency markers off (also accepts DSH_FLASH_PRESETS_CONCURRENCY=0) |

## Exports subpaths (package.json)

`.` / `./package.json` / `./toolface` / `./lean/delivery-gate` / `./lean/tool-concurrency` — the three functional subpaths match the `name` fields of the toolface and the two add-on rows (`dsh-lean-flash/toolface` and friends).
