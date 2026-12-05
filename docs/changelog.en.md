# Changelog

> English version of [changelog.md](./changelog.md). Versions follow package.json (currently 0.1.2).

## 0.1.3 (2026-12-06)

### Fixed

- **Output blocks were joined differently from the built-in transport**: 0.1.2 corrected the `output` contract but concatenated text blocks with `\n` (`captured.join('\n')`), whereas DSH's built-in transport concatenates directly (`logs.join("")`). The same output rendered differently between the plugin and the built-in implementation. Now matches the built-in behavior exactly.
- **Empty-output check was too broad**: 0.1.2 used `captured.join('').trim() === ''` to decide there was no meaningful output, which dropped real output when a program printed only whitespace. Reverted to counting blocks (`captured.length > 0`), matching the built-in implementation.

## 0.1.2 (2026-12-06)

### Fixed

- **`code_run` failed on every call with `Cannot read properties of undefined (reading 'length')`**: the root cause was a **wrong result contract**, not an occasional edge case. ptc-runtime reports output as content blocks in `result.output`, exactly like DSH's built-in transport (`output:` appears 389 times across the bundle versus 11 for `logs:`), while the plugin's `transport.js` read `result.logs`. That produced `undefined`, and reading `.length` on it threw the TypeError on every run regardless of the program — discarding both the real failure and any program output, so even `return "hello"` never made it through. The transport now flatMaps text blocks out of `output` per that contract, and still accepts a plain `logs` array for compatibility.
- The 0.1.1 change only normalized a missing `logs` to an empty array. That was a symptom-level fix: it removed the bare TypeError but silently swallowed the contract mismatch as empty output. 0.1.2 corrects the contract itself.
- Also fixed an operator-precedence ambiguity in the transport's return object (`...a === undefined ? {} : {...}`), now explicit parentheses.

## 0.1.1 (2026-12-03)

### Fixed

- **`code_run` failed with `Cannot read properties of undefined (reading 'length')`**: `lib/toolface/transport.js` read `result.logs.length` directly on a failed program, but the host omits `logs` when a program fails before it reaches the output stage. The real cause (syntax error, thrown error, cancelled sub-call) was replaced by a bare `TypeError`, so the model only ever saw a meaningless `length` error. `logs` is now normalized to an array first; the failure path rethrows a `ProgramFailedError` carrying the kind and captured output, and the success path returns an empty list when `logs` is missing. Two regression tests were added (failure without `logs`, success with missing/empty `logs`).
- **Tests failed broadly on a Windows checkout**: the repo had no `.gitattributes`, so `core.autocrlf=true` rewrote `.yml`/`.js` to CRLF and every `\n` assertion mismatched. Added `.gitattributes` pinning `text eol=lf`.

### Changed

- **Preset display names are now `Lean-Flash` and `Lean-Flash (balance)`** (previously "Lean flash" / "Lean flash (balance)"). Only the user-visible names changed; the preset id (`lean-flash`), npm package name, plugin names and storage paths are untouched, so already-selected presets need no migration.

## 0.1.0 (2026-11-30)

The starting point under the new name `dsh-lean-flash`. It was published as `dsh-lean-router` up to 0.2.10; that package is no longer updated.

### Breaking changes

- **The project is renamed to `dsh-lean-flash`**: the npm package name, the preset id (`preset-lean-flash`), the plugin name, the environment-variable prefix (`DSH_LEAN_FLASH_*`) and the storage path (`storages/lean-flash/`) all change with it. Because the env prefix changed, previously set custom switches no longer apply.
- **The router subsystem is removed entirely**: band classification, the near-field guide, the `/band` command and the diligence reminder are gone, along with the `Routing:` paragraph in the persona and the "the first user message may carry `[router] band=`" sentence. 39 files, +139/−1516 lines; the suite drops from 300 to 272 tests (29 cases in three router test files removed, one no-injection guard added). `lean` (history-budget / history-downgrade / usage-ledger) and `toolface` (desc-slim / rules / executor) are kept.

### Changed

- **The compaction threshold rises from 25% to 33%** (`thresholdRatio: 0.25 → 0.33`), with `retainTokens: 20000` unchanged — compaction now happens later and less aggressively.
- Carries the parameter-description slimming from 0.2.10 (`SLIM_PARAMS`).

### Migration

- Before installing the new package, remove the old `dsh-lean-router` dependency from the profile, otherwise both plugin sets load at once.

## 0.2.10 (2026-11-30)

### Changed

- **Parameter descriptions were slimmed.** The current surface measures 14,741 characters across 17 tools: names 135, `description` 5,516 and `parameters` **9,090 (61.7%)**. Descriptions had already been trimmed, so the parameter schemas were the remaining body; a new `SLIM_PARAMS` table now trims the two largest tools — `pwsh` by 583 characters (command examples, timeout, workdir and background-running prose collapsed to a sentence) and `subagent` by 477 characters (prompt reframed as "complete and self-contained, shares no context", with the provider/model dependency kept).
- **1,060 characters** in total. The table only replaces `description` text inside `properties`; `required`, the property set, `enum` and `type` are never touched, and two new tests guard that boundary (plus "zero change when there is no `properties`").

### Verified

- The two OI-11 suspicions were measured and do **not** hold, so no code change was needed: snapshot writes happen synchronously per record (`usage-ledger.js:510`) and the file's mtime trails the newest record by seconds, so there is no unflushed tail; `dispose()` already calls `adapter.dispose()` (:690) and releases `trackerOff` (:694-695), so no listener leaks. The ledger holds 23 sessions (subagent sessions included), which is why `totals` mixes main and subagent traffic — a known accounting detail, not a defect.

### Tests

- 300 tests, 299 passing, 0 failing, 1 skipped; `build --check` and `doctor` both pass.

## 0.2.9 (2026-11-30)

### Added

- **The token ledger can finally answer "how much did this version save?"** Until now it only aggregated per session (`totals`) with no per-turn detail and no version dimension, so trimming a few hundred characters could only be judged by guesswork.
  - `recent`: per-turn detail in a 200-entry ring buffer (`RECENT_CAP`), each entry carrying `at/session/turn/step/prompt/input/cacheRead/cacheWrite/output/reasoning/version`, with missing fields normalised to 0.
  - `byVersion`: aggregates per package version — `records/prompt/input/cacheRead/cacheWrite/output/reasoning/avgPrompt/firstAt/lastAt`.
- **Both persist across processes**: when writing the snapshot the existing file is used as a baseline — aggregates for versions other than the current one are preserved verbatim, while the current version is always recomputed from this process's memory. The two sources are mutually exclusive, so no record is counted twice; `recent` is continued from the baseline, de-duplicated by content, and capped at 200. A corrupt or legacy snapshot only warns once and starts from an empty baseline rather than blocking collection.
- Every record now carries the package version (via the new `lib/token-ledger/package-version.js`, which avoids a `usage-ledger` ↔ `live` import cycle).

### Measurements

- A snapshot with 200 detail entries plus three version aggregates is 54.5 KiB; median write time **2.06 ms** over ten samples.

### Tests

- 12 new cases: ring cap and oldest-first eviction, `byVersion` arithmetic, field normalisation, unchanged legacy semantics, verbatim preservation of older versions, graceful degradation on corrupt or legacy snapshots, no double counting across restarts, and the upgrade scenario.
- 298 tests, 297 passing, 0 failing, 1 skipped; `build --check` passes.

## 0.2.8 (2026-11-30)

### Fixed

- **We were forcing the host to re-inject the session snapshot**: the host compares contributions with `deepEqualJson`, so a single changed character re-sends the whole snapshot (1.4–2.5k characters). Of the 49 snapshot transitions observed, **8 were triggered by this repository alone and 17 involved it**. Two causes:
  - `diligenceReminder(turn)` wrote the turn number into its text, so it appeared every tenth turn and vanished on the next one, churning 261 characters each time. It now returns the constant `DILIGENCE_REMINDER_TEXT`; the cadence is still decided by the caller, the turn number simply no longer enters the prose.
  - The band lived in an in-process `WeakMap` that a plugin reload wipes, after which `guideTextFor` returned an empty string and the near-field guide vanished and reappeared — **each reload cost two full snapshot re-sends**. Resolution is now three-tier: in-process state → a durable record on the host `session` (keyed by `Symbol.for`, surviving reloads) → deterministic derivation from the session's first real user message; when none is available a fixed fallback text is returned instead of an empty string.
- Inherited sessions for subagents and forks still return an empty string: that is explicit semantics (no guide injected into subagents), and a constant empty string never causes a re-send.

### Tests

- New `test/router-reload-stability.test.mjs` (7 cases): identical guide text after a simulated plugin reload on the same session and turn, band rebuilt from history alone matching normal capture, `/band` overrides surviving reloads, identical text on turns 10 and 20 (no turn number in the prose), and a non-empty fallback when no state exists.
- 286 tests, 285 passing, 0 failing, 1 skipped; `build --check` passes.

## 0.2.7 (2026-11-30)

### Changed

- **Injection is now measured properly, and the previous figure is corrected**: replaying the surface (720 messages, 860,636 characters) puts total injection at about 65,400 characters = **7.6%** — narration reminders 5,630 (23 segments), session snapshots 37,339 (21), skill-catalog notices 12,624 (2), `tools:sdk` 2,483 and persona-suffix 4,778. The 33.1% figure recorded in the previous release came from a coarse per-message classification and is retracted.
- **Which injections cannot be touched at all is now settled**: session snapshots and skill-catalog notices belong to the host (`dsh-agent-loop` / `dsh-tool-skill`) with no configuration; the narration reminder belongs to the external profile plugin `dsh-interim-narration` (its `style` accepts only `concise` / `standard` / `verbose`).
- **The two sections this repository injects were trimmed**: the Code Mode description goes from 2418 to 1808 characters (duplicated parallelism/context rules dropped, the masked list collapsed from three lines to one, a single minimal runnable example kept) and persona goes from 4356 to 4014 characters (entries that repeated neighbouring rules verbatim were removed). Together 6774 → 5822, **−952 characters**, and the persona ceiling tightens to 4100.

### Tests

- 279 tests, 278 passing, 0 failing, 1 skipped; `build --check` is byte-identical in reverse; fragments still match the module character for character.

## 0.2.6 (2026-11-30)

### Changed

- **The authoring cost is now measured and turned into a persona rule**: on the current session surface of 452,094 characters, **tool-call arguments account for 42.4%** (`pwsh` 79,081, `edit` 44,987, `write` 41,782, `subagent` 14,837), while tool results are only 17.9%, injected reminders 22.4% and assistant prose 7.4%. The most expensive part of the history is what the model itself typed into arguments, not what the tools returned — there is no cheap code fix for that, only discipline.
- Rule 9 grew from "author incrementally" into an executable constraint: prefer `edit` over rewriting a whole file, never paste back content that is already on disk, and keep subagent briefs short because they stay in history forever. The persona suffix moves from 4130 to 4356 characters and the test ceiling is relaxed to 4450.

### Tests

- Fragment indentation was corrected so it matches the module character for character again; the full suite is 279 tests, 278 passing, 0 failing, 1 skipped, and `build --check` passes.

## 0.2.5 (2026-11-30)

### Changed

- **Five more low-frequency tools masked**: `interrupt_agent`, `list_subagent_models`, `get_goal`, `job_kill` and `job_list` no longer appear in the request, taking the tool definitions from 17,164 to about 15,482 characters (−1,682 characters, roughly 0.42k tokens per turn).
- **The masking trade-off is now quantified**: masking a tool only saves its own bytes (read once per turn as part of the cached prefix), but the moment it is actually needed the model must `search` and then `describe` first — a single extra round trip over a six-figure-token prefix wipes out a hundred turns of savings. Only tools that are effectively never used are masked; `create_goal`, `send_message`, `wait_agent` and `job_output` are larger but genuinely used, so they stay visible on purpose.
- This is the practical floor for shrinking the tool surface: about seventy percent of the remaining bytes live in parameter schemas, not description text.

### Tests

- The masked-name assertion was updated (nine names that must be masked, thirteen that must stay visible); the full suite is 279 tests, 278 passing, 0 failing, 1 skipped.

## 0.2.4 (2026-11-30)

### Changed

- **Tool-definition payload drops from 21,123 to about 12,122 characters (−42.6%)**, via two measures used together:
  - **Description slimming** (`lib/toolface/desc-slim.js`): `pwsh` 3495→1265, `subagent` 1972→949, `ask_user_question` 1419→663, `edit` 1151→565, plus `present`/`list_agents`/`subagent_fork`/`update_goal` — eight tools in all, with the six main ones shrinking 55.7% combined. Every constraint that could cause misuse is preserved: the PowerShell-vs-cmd `;`/`&&` difference, `.NET` static calls and `Add-Type` being unavailable in the Windows read-only sandbox, `run_in_background` usage, and `ask_user_question`'s "questions must go through this tool" and "an empty `selected` means skipped — do not ask again" semantics.
  - **Masking low-frequency core tools**: `update_goal`, `list_agents`, `present` and `subagent_fork` no longer appear in the request's tool list but remain discoverable and callable through `code_run`'s `search`/`describe`. `subagent`, `ask_user_question`, `pwsh`, `edit`, `write`, `read`, `grep` and `glob` are unaffected.
- Environment switches: `DSH_LEAN_ROUTER_DESC_SLIM=0` disables description slimming and `DSH_LEAN_ROUTER_MASK_CORE=0` restores the four masked tools. Both are read at call time, so they take effect immediately.

### Tests

- 10 new cases (post-slim sizes and preserved keywords, fail-safe pass-through, both switches, the masked-name list, and `describe` genuinely handing the slimmed text downstream); the full suite is 279 tests, 278 passing, 0 failing, 1 skipped.

## 0.2.3 (2026-11-30)

### Changed

- **Version line switched back**: from `2.2.x` to `0.2.x`, which now owns the `latest` tag. The earlier 1.x / 2.x increments never reflected real compatibility promises and the package is still experimental; resetting to 0.x keeps the major slot honest for future breaking changes.
- **Content is identical to 2.2.8**, with no functional difference: it includes the `history_budget` threshold lowered from 12000 to 4000 (the host `tool-result-pruner` already compresses anything over 8192 into 5159 characters, so the old threshold never fired), old tool-result downgrade, concrete parallel-call guidance, the ledger snapshot and `/token-report json`.
- Existing `2.2.x` releases stay on the registry, so consumers on `^2.2` will not follow automatically; install `0.2.3` explicitly to move to the new line.

## 2.2.8 (2026-11-30)

### Fixed

- **history_budget threshold lowered from 12000 to 4000**: reading a real session back showed the 12000 threshold introduced in 2.2.4 **never fired** — the host's `tool-result-pruner` first compresses any tool result over 8192 characters into 4096 + marker + 1024 = 5159 characters. On the live session surface, 183 of 204 tool results were already under 200 characters and the largest was exactly 5159, so nothing could ever reach 12000. At 4000 (head 2400 + tail 1600, 400-character tail floor unchanged) this module now runs before the host pruner. A measured 41889-character sample collapses to 4000 (-90.5%).
- Recorded as a hard constraint: after shipping any size-cap optimization, read a real session back and confirm the number of **times it fired**; a passing unit test is not evidence that it took effect.

### Tests

- 269 tests, 268 passing, 0 failing, 1 skipped; `verify` passes.

## 2.2.7 (2026-11-30)

### Added

- **Ledger snapshot on disk**: after recording one usage entry, the ledger atomically writes an aggregate to `<DSH_HOME>/storages/lean-router/token-report.json` (`DSH_HOME` defaults to `~/.dsh`; override with `config.snapshotPath`, disable with `config.snapshot: false`). The agent can now `read` the same data the command shows instead of asking the user to copy it. The snapshot holds totals plus per-session records/prompt/input/cacheRead/cacheWrite/output/reasoning and the latest turn/step/seq.
- **`/token-report json` scope**: the command gains `json`, which prints the snapshot file content byte for byte; a missing file yields `{"error":"snapshot missing","path":"..."}`. The `session` and `all` text formats are unchanged.
- Writes are atomic (`.tmp` then rename) and the directory is created on demand; any write failure warns once and never affects recording or the command.

### Tests

- 6 new cases (default path and config resolution, single-record shape, cross-session aggregation, disable switch, write failure not throwing, `json` matching the file bytes); the full suite is 269 tests, 268 passing, 0 failing, 1 skipped.

## 2.2.6 (2026-11-29)

### Added

- **Old tool-result downgrade**: new `lean-history-downgrade` plugin. On `agent/pre-step` (before history is finalized) it inspects the model-visible tool results and, once the number of un-downgraded ones strictly exceeds 32, downgrades them in one batch while always keeping the 6 most recent intact; error results and already-downgraded results are skipped. Rewrites go through `session.append` with `surfaceOp: replace`, so the original events stay in the log and remain replayable, paired with a `compaction/prune` record. The plugin is fail-safe end to end: the hook body is wrapped in try/catch, failures only warn once and never block a step; missing `surface` capabilities are skipped silently; nothing throws at construction; `DSH_LEAN_ROUTER_DOWNGRADE=0` disables it entirely.
- **Why 32/6**: recomputed against the measured ~155k-token prefix per turn and the cache price gap, 16/6 amortizes to roughly 30k tokens saved per turn (19%) while 32/6 yields about 52k (34%), so 32/6 was chosen. A real Session test downgraded 33 of 39 results (each 12000 chars), saving 391,974 characters in one batch with surface length and order unchanged, and a second run changed nothing.

### Tests

- 23 new cases (9 pure-function, 14 plugin); the full suite is 263 tests, 262 passing, 0 failing, 1 skipped, with `verify` passing.

## 2.2.5 (2026-11-29)

### Changed

- **Concrete parallel-call guidance**: the generic "Batch independent calls into one step" line in persona rule 6 proved ineffective in practice — across 22165 assistant messages in the corpus, 91.65% carried a single tool call and only 4.68% carried two or more (10.88% under the lean-router preset). It is replaced by a 306-character block: independent `read`/`grep`/`glob`/`read_image` calls in one message really do overlap; `pwsh`/`edit`/`write` are serialized within a batch but still cost only one round trip; and a masked tool name must never be batched, because it rejects the whole batch and no sibling call runs.
- **No façade tool added**: tool calls are already a first-class batch primitive in the host (array input, default concurrency cap 10, results written back in model order) and nothing in this repo restricts parallelism, so this release changes guidance text only.
- persona suffix grows from 3862 to 4130 characters (+268), still inside the 4200-character ceiling.

### Tests

- 12 new assertions (four read-only tool names, three write-oriented names, masked-name whole-batch rejection, block ≤320 characters, suffix ≤4200); the full suite is 240 tests, 239 passing, 0 failing, 1 skipped.

## 2.2.4 (2026-11-29)

### Added

- **History size budget**: tool results now get a 12000-character ceiling before they enter the conversation history — anything larger keeps the first 60% and last 40%, with the middle replaced by a single marker that reports how many characters were elided and tells the model to re-read via offset/limit or a narrower query. Whole lines in the dropped middle that match error/failure/exit-code/conclusion patterns are carried back, at most 20 lines. Valid JSON is never truncated (stays parseable), and the result is always shorter than the input and idempotent. It runs as a second stage after the existing output compaction (`lib/toolface/executor.js`), still touching only content and never the value.
- **Why this target**: measured across 221 sessions and 21844 usage records on this machine — 96.6% of prompt tokens are cacheRead (131.8k per turn), fresh input is only 4.6k per turn and output 1.0k; the first-turn prompt (static base) has a median of 23.4k and history accounts for roughly 83% of each turn's prompt. This release therefore attacks history size rather than squeezing the 17% static base further.

### Tests

- New `test/history-budget.test.mjs` adds 13 cases; the full suite is 239 tests, 238 passing, 0 failing, 1 skipped, and `verify` passes.
- Production-shaped recheck: a 128k-character sample collapses to 12000 (-90.6%), head and tail preserved verbatim, and a second call returns the same reference.

## 2.2.3 (2026-11-29)

### Changed

- **Removed the forced opener**: the `spec` band no longer asks reasoning and the first reply to start with "We need …", and `react` no longer asks for "I'm doing …". Real-world use showed no benefit to routing or output quality — only extra fixed tokens and stylistic noise. `guideText` now keeps just the task tone plus the fixed convergence and anti-drift anchors (`GUIDE_TAIL`). `personaText`, `ROUTER_PROMPT` and the preset shards are untouched.
- **Tests inverted**: `test/router-bands.test.mjs` now asserts that every band's `guideText` contains neither "We need", "I'm doing", nor any first-reply constraint, so the opener cannot creep back in.

## 2.2.2 (2026-11-29)

### Fixed

- **Session creation failed outright (`agent-preset/invalid`)**: after 2.2.1 moved `lean-usage-ledger` into the presets' `plugins` array, the plugin read `ctx.commands` directly inside `apply`; cordis 4 requires a declared injection before that read, so it threw `cannot get property "commands" without inject` and both creating and restoring sessions failed. The plugin now declares `inject: ['commands']` (named export and default export alike): while `commands` is missing cordis waits instead of loading, and when the command seam never appears the plugin simply does not mount — neither path disturbs the host anymore, and `/token-report` behaves as before.
- **Regression test**: new `test/usage-ledger-inject.test.mjs` loads the plugin with real cordis in the "plugin first, `commands` later" order and asserts it does not throw and registers `/token-report` once the service appears.

## 2.2.1 (2026-11-29)

### Fixed

- **`/token-report` never appeared in a real session**: `lean-usage-ledger` was registered as a top-level add-on (the same layer as `lean-delivery-gate` and `lean-concurrency`), but the `ctx.commands` service is provided inside the preset scope, so the top-level row never received it and the plugin silently took its degraded path. It now lives in the `plugins` array of both the `lean` and `balance` presets, next to `command-goal`, so the command actually registers.

## 2.2.0 (2026-11-29)

### Added

- **`/token-report` ledger command**: new `lib/lean/usage-ledger.js`, mounted as the top-level preset add-on `lean-usage-ledger`. It subscribes to the host's `session/event` feed and keeps only `assistant/message` events that carry `usage`. The command reports the record count, the `prompt` total (input+cacheRead+cacheWrite), all five usage fields, and the latest record's `turn/step/seq`; with no records it says so explicitly. Every failure path only warns, and unloading releases the subscription.

### Improved

- **Lazy parameter schemas in `search`**: `code_tools_search` no longer returns the full `parameters` and `output` schemas, but a `params` array of argument names (`noParams` when nothing is enumerable); the complete schema comes from `code_tools_describe`. A full 8-row page measured 8380 to 1924 characters (-77%).
- **Lean persona no-op audit**: removed the language requirement the host already injects, the `DELIVER` gate duplicated by rule 4, and the `Diligence` hook overlapping rule 1, then tightened wording: 4581 to 3862 characters (-15.7%). All 13 numbered rules and their criteria remain.

### Notes

- All three changes are static or output-side; real gains need a restart to be observed inside the host, and no device verification has been done yet.
- Since `search` now returns only argument names, call `describe` before invoking an unfamiliar tool; the SDK text has been rewritten to say so.

## 2.1.1 (2026-11-29)

### Improved

- **Static tool surface slimmed**: the `code_run` description drops from 459 to 298 characters and the SDK explanation from 2340 to 1738, for 3346 to 2526 in total (-24.5%). Required fields, enums, property names and the conditional `timeoutMs` semantics are all locked by new structural contract assertions, cutting roughly 820 characters of per-turn resident injection.
- **Conservative tool-output compaction**: new `lib/lean/output-slim.js`, wired into `lib/toolface/executor.js` by wrapping each visible definition's `finalizeContent` in place. Compaction only engages above 2000 characters: adjacent duplicate lines collapse, and adjacent duplicate elements of a string array collapse to the first element plus one marker element. Error, exception, failure, exit-code, path and conclusion lines are never folded. JSON output stays parseable with unchanged keys and types, only the model-visible content changes, the program-visible value never does, and any pre-existing `finalizeContent` is chained rather than replaced.

### Notes

- Both changes are static or output-side; real gains need a restart to be observed inside the host, and no device verification has been done yet.
- Compaction pays off on repetitive log output (example: 3788 to 172 characters) and is a no-op for output without repetition.

## 2.1.0 (2026-11-29)

### Added

- **Standalone token ledger** under `lib/token-ledger/`: `createMemoryUsageAdapter` (dedupe and sort by session/turn/step/seq, range reads and subscriptions), `captureRequestSnapshot` (metadata and hashes only; raw prompts and tool output are rejected) and `createTokenReport` (real Usage kept apart from attribution, explicit assertions produce `pass`/`successRate`/`reasons`).
- **Live Usage adapter** in `lib/token-ledger/live.js`: subscribes to the host's `session/event` and keeps only `assistant/message` events that carry `usage`; `hydrate` backfills through the half-open `snapshotEvents` range; missing services, logger failures and subscription errors all degrade to skip, and `dispose` is idempotent.
- **Package exports** `./token-ledger` and `./token-ledger/live`.

### Changed

- **Band-specific reasoning opener**: the spec `guideText` now asks reasoning and the first reply to start with "We need …" and name the gap before acting; react asks to start with "I'm doing …" and name the action; weak adds no forced opener. `personaText`, `ROUTER_PROMPT` and the preset shards are untouched.

### Notes

- The ledger only replays durable Usage and never re-runs a model; the live adapter is not mounted in the preset yet, so nothing is captured at runtime.
- Host 0.2.2-rc.5 has no costMeter service, so per-request Usage must come from `session/event`, never from cost-meter aggregates.

## 2.0.0 (2026-11-29)

**Breaking: the skills subsystem is removed.** Three layers remain - lean token saving, router thinking-chain routing and toolface tool masking.

### Removed

- **mattpocock skill collaboration**: `lib/skillgate.js` (per-turn scoring of all 31 skills, tiering, ds-* arbitration, 8k soft degrade), `lib/skill-provider.js` (rank-350 provider, two-level sources), `lib/gate-runner.js` (pre-step gating), `assets/skills/` (the 31 bundled skill bodies), `assets/skills.matrix.json`, `assets/gating.weights.json` and `skills.manifest.json` are gone, and the `skill-lean-router` provider row is dropped from the preset union snapshot.
- **Audit and panel**: `lib/audit-sink.js`, `lib/audit-commands.js` and `ui/go.json` are gone; the `/lean-audit` command is retired.
- **Skills panel UI**: `lib/skills-panel.js` and `lib/client.js` are gone; the `/panel` command is retired; `package.json` no longer declares `exports["./client"]` or `dsh.client`, so no client bundle is produced.
- **The `/skill` command** is retired; the router keeps only `/band`.
- The `npm run drift` script and `scripts/check-drift.mjs` are gone (there are no skill copies left to drift).
- Docs `docs/matrix.md`, `docs/matrix.en.md`, `docs/技能门控-设计说明.md`, `docs/面板-设计说明.md` and `docs/HANDOFF-2026-11-22.md` are deleted.

### Changed

- `lib/index.js` is now a valid no-op plugin (`inject = []`, `apply()` returns undefined); the host no longer needs a `lean-router-client-host` row.
- `lib/router.js` drops `skills` from its `inject` list (`["agents","systemPrompt","commands"]`). `gate` / `audit` / `auditPath` / `weightsPath` are still accepted with no behaviour, so an old patch config cannot stop the plugin from starting.
- doctor grew from 7 checks to 11, including two anti-regression checks: the patch must not contain `skill-lean-router` or `lean-router-client-host` again.

### Tests

- Nine skill-related test files were deleted; the router, plugin-entry and integration-preset assertions were narrowed accordingly. Current `npm test`: 157 tests / 156 pass / 1 skip / 0 fail; `npm run verify` PASS.

## 1.1.0 (2026-11-25)

- Changed (surface, decided by the user): the skills panel moves from "header button + body overlay" to a **right sidebar tab**. The overlay had to be opened, covered the conversation and could not sit side by side, so it was never a usable form; the 1.0.9 `#lean-router-panel` overlay is dropped entirely.
- New: the right-sidebar contract follows the real examples `@modusensus/dsh-mneme` and `dsh-cost-meter` - the tab type and its guide entry go to `sidebarRightTabs.register({ id, kind, title, guide })` (checked with `get(id)` first, because the host throws `tab type id … is already registered`), and the body and title go to `sidebar.right.pane.tab` / `sidebar.right.pane.tab.title` with a `{ name, key }` spec.
- New: the header "Skills" button stays as a shortcut and opens the tab through `ctx.get("sidebarRight").openTab(kind)`.
- Fixed: the opener now resolves `sidebarRight` from the scoped ctx delivered by `ctx.inject(["slots"])`, so it cannot hit the "service not registered yet" timing trap again.
- Constraint: nothing is appended to `document.body` any more; this version is the shell only (a title and two lines), and every style inherits host theme tokens instead of hard-coded colours. 224 tests green.

## 1.0.9 (2026-11-24)

- Fixed (real install, rendering): the header button appeared, but clicking it drew only a thin black bar across that row. The panel used to render as a React component inside the header slot, so `position: fixed` was confined to that row by an ancestor's `transform` / `overflow`. It is now a plain DOM overlay appended to `document.body` (`#lean-router-panel`), with only the button left in the slot; the overlay sits at `z-index: 2147483000`, closes on backdrop or ✕ click, and the button toggles it.
- Tests: new assertion that clicking the button mounts the panel on `body` and clicking again removes it; 222 tests green.

## 1.0.8 (2026-11-24)

- Fixed (real install, client timing): `apply` in `lib/client.js` ran before the `slots` service was registered. `ctx.get("slots")` was therefore `undefined`, so 1.0.7 went straight to the DOM fallback - and at that moment `document.body` did not exist yet, so `domFallback()` returned silently. On a real host that looks like "bundle loaded, zero console errors, nothing on screen". It now mirrors how `dsh-cost-meter` uses `e.inject(["locale"], …)`: `ctx.inject(["slots"], cb)` waits for the service and re-runs when it changes.
- Improved: the `register` spec now carries an `inject: () => ({})` props factory (cost-meter passes that field on every registration).
- Improved: the fallback is now "insert the pure-DOM button only if nothing registered after 2 seconds", so a failure to mount is visible instead of silent.
- Tests: `test/client-plugin.test.mjs` now covers three paths - registration once `ctx.inject(["slots"])` resolves, direct registration when `ctx.inject` is absent, and the 2-second DOM fallback when slots never appears. 221 tests green.

## 1.0.7 (2026-11-24)

- Fixed (critical, client side, on a real install): how `lib/client.js` obtains the slot service. In the client-side cordis, `slots` and `register` are **services**: reading `ctx.register` / `ctx.slots` directly throws `Error: cannot get property "register" without inject`. The old code performed that property access outside a `try`, so the whole `apply` failed and even the pure-DOM fallback never ran - which is exactly why the header "Skills" button never appeared (real 0.2.3 console text: `dsh-lean-router: failed: Error: cannot get property "register" without inject`). It now follows the `dsh-cost-meter` shape: `const slots = ctx.get("slots")`, then `slots.inject(slot, () => slots.register(spec, Component))`; the DOM fallback only runs when the service is missing.
- New regression: `test/client-plugin.test.mjs` loads the real `lib/client.js` behind a fake `window.__ModuleLoader__`, with a ctx whose `register` / `slots` properties throw on read; it asserts registration goes through `ctx.get("slots")` and returns a disposer, and that the missing-service path really appends `#lean-router-dom-fallback`. 220 tests green.

## 1.0.6 (2026-11-23)

> 1.0.5 is already on npm, but the two defects below only surfaced the first time it was activated on a real 0.2.3 host. Use 1.0.6 instead.

- Fixed (critical, on a real install): the `inject` shape in `lib/index.js`. cordis accepts only two shapes - an array of service names, or a "service name to intercept config" map (`registry.ts: Inject<M> = (keyof M)[] | { [K in keyof M]?: M[K] }`). The `{ required: [], optional: ["skills"] }` written in 1.0.5 was parsed as two services named `required` and `optional`, so the host row `lean-router-client-host` stayed PENDING forever (real diagnostic: `pending (waiting for services: required, optional)`) and `apply` never ran: `dsh-client-modules` never scanned the client bundle (no header button) and the boot self-check `boot.log` was never written. Now `inject = []` with `ctx.inject(["skills"], cb)` inside `apply`: the host row activates immediately and the preset row registers the provider once `skills` is available.
- Fixed (critical, on a real install): `/panel` had an empty `input.hint`. On 0.2.3 `@deepseek-ai/dsh-commands` throws `TypeError: command "panel" input hint must not be empty` from `normalizeDefinition`, which kept the whole `lean-router-commands` entry from activating. It is now `[summary|skills|round|stats|never] [all]`, matching what `parsePanelArgs` actually accepts.
- New regressions: `test/plugin-entry.test.mjs` asserts the inject shape (no `required`/`optional` keys), that the host scope never touches `skills`, that the preset scope goes through `ctx.inject`, and the no-`ctx.inject` fallback; `test/router.test.mjs` asserts every command's input hint is non-empty. 218 tests green.

## 1.0.5 (2026-11-23)

### Adapt to the DSH 0.2.3 kernel (measured baseline 0.2.3-alpha.2)

- Fixed (critical): the `engines.dsh` upper bound goes from `<0.2.3-0` to `<0.2.4-0`. DSH's compatibility check (`evaluatePluginCompatibility` in `@deepseek-ai/dsh-app-boot`) calls `semver.satisfies(runtime, range, { includePrerelease: true })`; by semver prerelease precedence `0.2.3-0 < 0.2.3-alpha.2`, so the old range judged 0.2.3-alpha.2 incompatible and blocked both installation and activation. The widened range covers the whole 0.2.1-rc.5 through 0.2.3 line.
- Change: the `@deepseek-ai/dsh-tool-executor-native` dependency goes from `^0.2.2-alpha.3` to `>=0.2.2-alpha.3 <0.2.4-0`. Measured: 0.2.3-alpha.2 and 0.2.2-rc.5 are byte-identical in implementation (SHA256 over every file; only `package.json` differs), so the vendored executor needs no change.
- Change: the `@deepseek-ai/cordis` peer goes from `~4.1.0` to `>=4.1.0-0 <4.3.0-0`. The 0.2.3-alpha.2 host ships cordis 4.2.0-alpha.1, which the old range excluded (prerelease). cordis 4.2 only renames internal symbols (`symbols.config` to `symbols.metadata`) and reworks `ValidationError` issue paths; the **effect contract is unchanged**, and this package never imports cordis at runtime - it only uses its plugin shape - so no code change was needed.
- Re-checked, nothing broken: the client loading contract (`dsh-client-modules` scanning `dsh.client` plus `exports["./client"]`) is identical to 0.2.2, and all 26 `@deepseek-ai/dsh-*` plugins referenced by the patches still exist in 0.2.3.

### Skills panel, stage 1 (1.0.5 content that had only lived in commits, never published)

- New: the `/panel` command as the usable form of the skills panel (server-rendered, so it does not depend on a client slot); the client overlay now groups by scenario, adds sub-views, hides skills that are off everywhere and fixes column alignment.
- Fixed (on a real install): the package now loads at host scope so `dsh-client-modules` actually scans its client bundle; `react-dom` was dropped in favour of `ctx.inject`/`ctx.register`; a pure-DOM fallback tells "bundle never loaded" apart from "slot never mounted".
- Fixed: skill injection is now optional, so the host's patch row really applies; the per-turn skill gate is enabled.

## 1.0.4 (2026-11-22)

- New (skills panel, stage 1): client plugin skeleton - a "Skills" button in the session header plus a placeholder overlay panel (`lib/client.js`, `dsh.client.platform=web`, `exports['./client']`). The loading contract follows dsh's `window.__ModuleLoader__.load({ id, factory })`, UI registration goes through `ctx.slots.register`, and the panel is portalled onto `body` so it never depends on a sidebar. Stage 1 only proves the wiring; real data and one-click workflows arrive in later versions.
- Improved (visibility): `/band` output goes from three lines of plain English to a scannable layout - a one-line status first (e.g. `▲ react · 已按首条消息分类，关键词不再改带 · 可选 spec / react / weak`), a band comparison table in the middle (the current band marked `**▲ spec**` in bold), and "the last automatic classification" with its evidence (build/fix hit counts plus the matched words) at the end.
- New: `lib/bands.js` exports `explainClassification(text)`, returning the band, both hit counts and up to three matched words; `classifyTask` is now a thin wrapper over it, so results are identical to 1.0.3.
- New: the routing state gains `manual` and `last` fields, telling "explicitly set / auto-classified from the first message / not classified yet" apart. The near-field guide text is unchanged (the zero-write contract still holds).
- Change: `/band` with no arguments now equals `/band help` and prints the status panel; the set confirmation changes from `Router band set to x.` to `▲ x · 已切换`.
- Tests: the `/band` assertions now check "first line is the status / the band table exists / the current band is bold ▲ / a clear note when no message has arrived"; 203 tests green.

## 1.0.3 (2026-11-22)

- Fix (fatal on a real host): the preset's plugins list wrongly carried the **host-level service plugin** `ptc-runtime` (`@deepseek-ai/dsh-ptc-runtime-node`). A preset activates in its own scope, so mounting that service twice fails → `agentPresets.register` throws → the whole `preset-lean-router` is never registered (observed: only balance was listed). The host already mounts the row in `dsh-base/cordis.patch.yml` L407-408, and `code_run`'s `ctx.get('ptcRuntime')` resolves upward, so the preset must not declare it.
- Change: the `frag-preset` union drops from 22 to 21 rows (overrides 20 + toolface); `cordis.patch.yml` rebuilt.
- Add: `integration-preset` and `patch-yaml` now assert `ptc-runtime` never appears inside a preset.

## 1.0.2 (2026-11-22)

- Fix (fatal on a real host): `lib/lean/tool-concurrency.js` had `apply()` return a plain object; cordis validates an apply's return value as an effect and accepts only a dispose function / null / undefined / thenable, so the host threw `Invalid effect` — the plugin showed as "error" and the `preset-lean-router` row declared after it in the same overlay was never registered (only balance appeared in the preset list).
- Add: one "apply's return value must satisfy the cordis effect contract" assertion in each of the `tool-concurrency` / `delivery-gate` / `router` / `toolface` suites.

## 1.0.1 (2026-11-22)

- Fix: `cordis.patch.yml` had a mis-indented `ptc-runtime` row (dsh refused to parse the overlay; installs rolled back).
- Fix: `npm test` uses `node --test "test/*.test.mjs"` (directory argument breaks on Node 24).
- Add: regression test parses every patch with js-yaml and the `!!js` tag, matching dsh's overlay loader.
- Chore: js-yaml added as a devDependency; version references bumped.

## v1.0.0 (2026-11-21)

All six layers of one plugin card have landed (tickets 02-06 delivered + master integration); the audit panel (ticket 07) is in flight and the real installer (ticket 09) is pending.

### Added

- **Lean layer, four mechanisms** (ticket 03, lib/lean/): turn compaction (thresholdRatio 0.25 / retainTokens 20000 / retries 1 / auto), output pruning (8192/4096/1024 + marker), six disabled plugins (the disabled list), the dual-tier discipline persona (lean 13 rules + 3 soft gates + self-check hooks / balance 3 rules); add-ons delivery-gate (off by default, 2 rounds) and the glob/grep concurrency marker (on by default).
- **plan-mode v1 folded in** (lib/lean/plan-mode.js): a line-for-line copy of flash L93-107.
- **Toolface layer** (ticket 04, lib/toolface/): vendored dsh-codemode 0.3.0 (main @ f9758ec), 8 modules file-for-file with adaptation points annotated; masking of ['mcp__'] + everything outside the preset, the code_run transport, four meta tools, direct-call denial, retention dual cleanup, maxParallelSubCalls 10.
- **Router layer** (ticket 05, lib/router.js + lib/bands.js): spec/react/weak bands, the [router] explicit directive, keyword auto-classification, near-field guides (lean-router:guide, order 220), the diligence self-check (every 10 turns), /band and /skill commands, inherited-session skip.
- **Skillgate layer** (ticket 06, lib/skillgate.js + lib/skill-provider.js): per-turn scoring of all 31 skills (scenario mapping + keyword dual signals), autoScore 2 / hintScore 1 tiering, ds-* scene arbitration, tokenBudget 8000 soft degradation, near-field rendering, the in-memory audit ring buffer, the rank-350 provider, two-tier source resolution.
- **31 bundled skill copies** (assets/skills/ + skills.matrix.json + skills.manifest.json): the owner-decided model/user matrix (13 both / 10 model-only / 8 user-only).
- **Build & checks** (scripts/): build-bundle (base + 4 fragments into cordis.patch.yml), check-drift (warn-only), doctor (7 checks), integrate-preset (generates the frag-preset union snapshot), verify (build --check + doctor), install (prints install steps).
- **Four exports subpaths** (package.json): ./router, ./toolface, ./lean/delivery-gate, ./lean/tool-concurrency.
- **Bilingual docs** (this directory + README.md/README.en.md/NOTICE.md): the five topics bilingual and the four-upstream acknowledgment table (ticket 08).

### Rulings (recorded as v1 facts)

- **The frag-preset union snapshot is the sole effective preset row**: cordis patches replace preset rows as whole keys, so the same-id overrides in frag-lean/frag-toolface wipe each other; scripts/integrate-preset.mjs generates the union snapshot and is declared last in FRAGMENTS.
- **The balance preset row carries no routing directive for now**: the lean row's suffix already has ROUTER_PROMPT spliced in; the balance row keeps the placeholder comment line.
- **The plan-mode PTC sentence keeps the flash wording**: the trailing "Under programmatic tool mode ... run_code" sentence is unchanged (master ruling: run_code remains the built-in PTC transport).
- **Gating runs through the injection seam instead of re-calling list()**: when the host SkillRegistry.collect() cache is serving, audits are labeled mode "fallback-cached-list".
- **8k soft degradation**: tokenBudget 8000 with no count cap — only a total-volume soft guard.

### Engine and dependencies

- engines: `>=0.2.1-rc.5 <0.2.3-0` (measured baseline 0.2.2-rc.5).
- dependencies: `@deepseek-ai/dsh-tool-executor-native ^0.2.2-alpha.3` — when missing, the executor degrades to an install-hint stub (describe throws / execute rejects), never silent.

### In flight (not promised by this release)

- Ticket 07: persisting the audit JSONL, the ui/go.json panel card (decision rows + score table + token comparison + warning banner), hit statistics + manual weight configuration.
- Ticket 09: the real installer, fixture-path notes, --uninstall rollback.
