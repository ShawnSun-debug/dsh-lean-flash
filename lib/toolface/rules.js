/**
 * [vendored @ upstream dsh-codemode 0.3.x main f9758ec1061a9a0af4f1dfefbacc19c5987b11d1]
 * Source: upstream lib/rules.js (dsh-codemode 0.3.0, main @ f9758ec).
 * Vendored for dsh-lean-router ticket-04, file-for-file unchanged; the default hiddenPrefixes=['mcp__'], the four metaTools, runToolName='code_run' (run_code reserved), nativeScope=true and maxParallelSubCalls=10 stay as upstream.
 *
 * Pure rules for the codemode preset: which tools are hidden from the model's
 * request surface, how the generated `tools:sdk` section is rewritten, and the
 * ranking used by the discovery tools.
 *
 * Nothing here touches a Cordis context, so every function is unit-testable
 * offline.
 * @module dsh-codemode/rules
 */

/** Tool-name prefixes hidden from the model's request surface. */
export const DEFAULT_HIDDEN_PREFIXES = ['mcp__'];

/**
 * [dsh-lean-router ticket core-tool-masking] Low-frequency host core tools
 * hidden from the request surface.
 *
 * These four are not part of any task loop: `update_goal` only moves a goal
 * around, `list_agents` only inspects the subagent tree, `present` only
 * declares files once work is done, and `subagent_fork` is a variant of
 * `subagent`. Each one still costs its full schema in every request, so they
 * are masked by default and stay reachable from inside `code_run` through
 * `code_tools_search` / `code_tools_describe` — the same path every other
 * masked tool uses. Nothing about their behaviour changes.
 *
 * Deliberately NOT listed: `subagent`, `ask_user_question`, `pwsh`, `edit`,
 * `write`, `read`, `grep`, `glob` — these are the loop itself.
 */
// 只遮「整局基本不会用到」的工具。遮蔽不是免费的：一旦用到，模型必须先 search 再 describe，
// 一次额外往返在十几万 token 的前缀上就抵掉上百轮省下的字符。create_goal / send_message /
// wait_agent / job_output 都属常用，故意不在此列。
export const DEFAULT_HIDDEN_CORE_TOOLS = [
  'update_goal',
  'list_agents',
  'present',
  'subagent_fork',
  'interrupt_agent',
  'list_subagent_models',
  'get_goal',
  'job_kill',
  'job_list',
];

/** Environment switch: `0` keeps the core tools visible. */
export const CORE_MASK_ENV = 'DSH_LEAN_ROUTER_MASK_CORE';

/**
 * Whether core-tool masking is enabled for this process.
 *
 * Read per `normalizeConfig` call rather than at module load, so a host or a
 * test that flips the variable takes effect without re-importing.
 */
export function isCoreMaskEnabled() {
  return process.env?.[CORE_MASK_ENV] !== '0';
}

/** Discovery tools this plugin registers; hidden like everything else it hides. */
export const DEFAULT_META_TOOLS = ['code_tools_list', 'code_tools_search', 'code_tools_describe', 'code_debug'];

/**
 * Name of DSH's own PTC transport. It is presentation infrastructure, not a
 * capability: whenever a deployment presents it, it is the model's way into a
 * program and must never be masked away.
 */
export const RESERVED_RUN_TOOL = 'run_code';

/** Namespace bucket for a masked tool that is not an MCP tool. */
export const PLUGIN_NAMESPACE = 'plugin';

/** Shared empty set, so an absent view field costs no allocation. */
const EMPTY_NAMES = new Set();

/** `mcp__<server>__<tool>`, the public name `dsh-mcp-client` pins per tool. */
const MCP_NAME = /^mcp__(.+?)__(.*)$/;

/**
 * Name of this package's own PTC transport tool.
 *
 * DSH reserves `run_code` for its built-in transport — `tools.register()`
 * throws on that exact name — so a plugin-owned transport must present under
 * its own name. The executor presents it as an ordinary tool, which is why it
 * can be model-visible while the built-in one cannot.
 */
export const DEFAULT_RUN_TOOL_NAME = 'code_run';

/**
 * The name that proves a session belongs to this preset.
 *
 * The discovery tools only ever register inside the codemode preset scope, so
 * their presence in a definition set is an exact discriminator. Kept for the
 * debug surface and for tests; the `0.3.x` executor masks by scope attribution
 * rather than by this marker.
 */
export const MARKER_TOOL = DEFAULT_META_TOOLS[0];

/** Prompt section own by dsh-tools that renders the generated PTC SDK. */
export const SDK_SECTION_NAME = 'tools:sdk';

const DEFAULTS = {
  hiddenPrefixes: DEFAULT_HIDDEN_PREFIXES,
  metaTools: DEFAULT_META_TOOLS,
  runToolName: DEFAULT_RUN_TOOL_NAME,
  guard: true,
  sdkSection: true,
  debug: true,
  searchLimit: 8,
  maxDescriptionChars: 240,
  maxParallelSubCalls: 10,
  nativeScope: true,
  nativeTools: [],
  hiddenTools: [],
};

/** Normalize a string list, dropping non-strings and duplicates. */
function stringList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const name = entry.trim();
    if (name.length > 0) seen.add(name);
  }
  return [...seen];
}

/** Normalize plugin config into the frozen shape the rest of the module reads. */
export function normalizeConfig(config = {}) {
  const hiddenPrefixes = Array.isArray(config.hiddenPrefixes) && config.hiddenPrefixes.length > 0
    ? config.hiddenPrefixes.map(String)
    : DEFAULTS.hiddenPrefixes;
  // The guard message and the Code Mode section both address a list tool and a
  // search tool, so a shorter list is replaced wholesale rather than honoured
  // halfway and surfacing as "tools.undefined(...)" in a denial.
  const metaTools = Array.isArray(config.metaTools) && config.metaTools.length >= 2
    ? config.metaTools.map(String)
    : DEFAULTS.metaTools;
  const searchLimit = Number.isFinite(config.searchLimit) && config.searchLimit > 0
    ? Math.floor(config.searchLimit)
    : DEFAULTS.searchLimit;
  const maxDescriptionChars = Number.isFinite(config.maxDescriptionChars) && config.maxDescriptionChars > 0
    ? Math.floor(config.maxDescriptionChars)
    : DEFAULTS.maxDescriptionChars;
  const runToolName = typeof config.runToolName === 'string' && config.runToolName.trim().length > 0
    ? config.runToolName.trim()
    : DEFAULTS.runToolName;
  const maxParallelSubCalls = Number.isFinite(config.maxParallelSubCalls) && config.maxParallelSubCalls >= 1
    ? Math.floor(config.maxParallelSubCalls)
    : DEFAULTS.maxParallelSubCalls;
  // [dsh-lean-router ticket core-tool-masking] The four core tools ride the
  // existing `hiddenTools` rule rather than a second masking mechanism: merging
  // them here means `isHiddenName`, `isMaskedName`, `filterAssemblyTools`,
  // `summarizeHidden` and the executor's denial all pick them up with no
  // further change. `nativeTools` still wins over `hiddenTools` (see
  // `isAlwaysNativeName`), so a deployment can opt one back in explicitly.
  const hiddenTools = stringList([
    ...stringList(config.hiddenTools),
    ...(isCoreMaskEnabled() ? DEFAULT_HIDDEN_CORE_TOOLS : []),
  ]);
  return {
    hiddenPrefixes,
    metaTools,
    markerTool: metaTools[0],
    runToolName,
    guard: config.guard !== false,
    sdkSection: config.sdkSection !== false,
    debug: config.debug !== false,
    searchLimit,
    maxDescriptionChars,
    maxParallelSubCalls,
    nativeScope: config.nativeScope !== false,
    nativeTools: stringList(config.nativeTools),
    hiddenTools,
  };
}

/**
 * Whether a name is exempt from every hiding rule: the reserved PTC transport,
 * this package's own transport, or an explicitly listed native tool. A name
 * listed in `metaTools` is never exempt — the discovery tools stay hidden even
 * if a deployment lists them here by mistake.
 */
export function isAlwaysNativeName(name, options) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (name === RESERVED_RUN_TOOL) return true;
  if (name === options?.runToolName) return true;
  return (options?.nativeTools ?? []).includes(name);
}

/**
 * Whether the name-only rules hide a tool from the model's request surface:
 * the discovery tools, `hiddenTools`, `nativeTools`-exempt names, then the
 * configured name prefixes (MCP by default).
 */
export function isHiddenName(name, options) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (options.metaTools.includes(name)) return true;
  if (isAlwaysNativeName(name, options)) return false;
  if ((options.hiddenTools ?? []).includes(name)) return true;
  return options.hiddenPrefixes.some((prefix) => name.startsWith(prefix));
}

/**
 * Whether a tool is *foreign* to this preset: the registry resolves it from
 * outside the scope this package is mounted in — the global layer (MCP servers,
 * profile-level plugin bundles) or a scope below the preset (tools a plugin
 * registers through `agent.ctx`, e.g. the Team and schedule tool sets).
 *
 * The facts come from the view `lib/scope.js` resolves through the registry's
 * public `get(name, scope)`: a preset-owned tool resolves inside the preset's
 * scope, and a global one resolves with no scope at all. A name the calling
 * agent's own view does not resolve either is *not* attributed by anyone — a
 * schema another prompt provider contributed, or a fixture — and is left alone,
 * because hiding what cannot be attributed is how a plugin silently swallows a
 * tool it never owned. When no view is available the rule is inert, so a
 * deployment that cannot be attributed falls back to the name-only rules
 * instead of hiding the wrong half of the catalog.
 */
export function isForeignName(name, options, view) {
  if (typeof name !== 'string' || name.length === 0) return false;
  if (options?.nativeScope === false) return false;
  if (view?.enabled !== true) return false;
  if (options.metaTools.includes(name)) return false;
  if (isAlwaysNativeName(name, options)) return false;
  const globalNames = view.globalNames ?? EMPTY_NAMES;
  const presetNames = view.presetNames ?? EMPTY_NAMES;
  const agentNames = view.agentNames ?? new Set([...globalNames, ...presetNames]);
  if (!agentNames.has(name)) return false;
  if (globalNames.has(name)) return true;
  return !presetNames.has(name);
}

/** Whether either rule set hides this name. */
export function isMaskedName(name, options, view) {
  return isHiddenName(name, options) || isForeignName(name, options, view);
}

/**
 * Drop every masked tool from a model-facing tool list.
 *
 * This is the pure rule the executor's `describe()` applies, kept separate so it
 * can be tested and reused without a registry.
 */
export function filterAssemblyTools(tools, options, view) {
  if (!Array.isArray(tools)) return tools;
  return tools.filter((tool) => !isMaskedName(tool?.name, options, view));
}

/**
 * Namespace of a masked tool name: the MCP server for `mcp__<server>__<tool>`,
 * else the shared {@link PLUGIN_NAMESPACE} bucket.
 *
 * dsh-mcp-client pins the public name as a pure function of (serverName,
 * rawName); a server name containing a literal `__` is the only ambiguous case
 * and degrades to the `mcp` bucket, which is fine for a hint.
 */
export function namespaceOf(name) {
  const match = MCP_NAME.exec(String(name ?? ''));
  return match === null ? PLUGIN_NAMESPACE : match[1];
}

/** Whether a tool name is an MCP tool name. */
export function isMcpToolName(name) {
  return MCP_NAME.test(String(name ?? ''));
}

/**
 * Summarize the masked half of a tool list as counts per namespace. Only names
 * and numbers leave this function — never a masked tool's schema, description,
 * or parameters.
 */
export function summarizeHidden(names, options, view) {
  const buckets = new Map();
  let total = 0;
  for (const name of names ?? []) {
    if (!isMaskedName(name, options, view)) continue;
    if (options.metaTools.includes(name)) continue;
    total += 1;
    const namespace = namespaceOf(name);
    const entry = buckets.get(namespace) ?? { namespace, count: 0, kind: isMcpToolName(name) ? 'mcp' : 'plugin' };
    entry.count += 1;
    buckets.set(namespace, entry);
  }
  const namespaces = [...buckets.values()]
    .sort((a, b) => (a.namespace < b.namespace ? -1 : a.namespace > b.namespace ? 1 : 0));
  return { total, namespaces };
}

/** Truncate a tool description for a listing row. */
export function truncate(text, maxChars) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 1))}…`;
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * Tokenize for ranking: latin words split on `_`/`-` as well as whitespace (MCP
 * tool names are long underscore-joined identifiers, so splitting them is what
 * lets "ticker" find `mcp__okx__market_get_ticker`), and CJK runs into 1- and
 * 2-grams as a compact stand-in for word segmentation. Mirrors the community
 * `dsh-tool-search` approach so Chinese queries rank sensibly.
 */
export function tokenize(text) {
  const value = String(text ?? '').toLowerCase();
  const tokens = [];
  for (const word of value.match(/[a-z0-9]+/g) ?? []) tokens.push(word);
  for (const run of value.match(new RegExp(`${CJK.source}+`, 'g')) ?? []) {
    if (run.length === 1) tokens.push(run);
    for (let index = 0; index + 1 < run.length; index += 1) tokens.push(run.slice(index, index + 2));
  }
  return tokens;
}

/**
 * Rank tool entries against a query. Deterministic, dependency-free BM25-lite:
 * name hits weigh more than description hits, and an exact or prefix name match
 * outranks everything.
 * @param query - free text; empty returns the first `limit` entries in order.
 * @param entries - `{ name, description }` rows.
 * @param limit - maximum rows to return.
 * @param namespace - optional namespace filter (an MCP server name).
 */
export function rankTools(query, entries, limit, namespace) {
  const rows = (entries ?? []).filter((entry) => {
    if (namespace === undefined || namespace === '') return true;
    return namespaceOf(entry.name) === namespace;
  });
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return rows.slice(0, limit);
  const scored = [];
  for (const entry of rows) {
    const name = String(entry.name ?? '').toLowerCase();
    const description = String(entry.description ?? '').toLowerCase();
    const nameTokens = tokenize(name);
    const descriptionTokens = tokenize(description);
    let score = 0;
    for (const term of terms) {
      const inName = nameTokens.filter((token) => token === term).length;
      const inDescription = descriptionTokens.filter((token) => token === term).length;
      if (inName > 0) score += 6 + inName;
      if (inDescription > 0) score += 1 + Math.min(inDescription, 3) * 0.5;
    }
    if (score === 0) continue;
    if (name === String(query ?? '').toLowerCase()) score += 50;
    else if (name.includes(String(query ?? '').toLowerCase().trim()) && String(query ?? '').trim().length > 1) score += 12;
    score -= nameTokens.length * 0.01;
    scored.push({ entry, score });
  }
  scored.sort((a, b) => (b.score - a.score) || (a.entry.name < b.entry.name ? -1 : 1));
  return scored.slice(0, limit).map((row) => row.entry);
}

/**
 * Build the text this package injects in place of the generated `tools:sdk`
 * section.
 *
 * It documents the transport contract, the discovery tools, and how many hidden
 * tools exist per namespace — and deliberately carries no hidden tool's name or
 * schema, so the request surface stays constant as MCP servers connect. The
 * standard tools are *not* summarized here: they stay natively callable, so the
 * model already has their schemas.
 *
 * `programFormat` comes from the mounted runtime: a retained REPL (the
 * `persistent-in-memory` execution mode) has no top-level `return`, and saying
 * otherwise would advertise syntax the program cannot use.
 */
export function buildCodemodeSectionText(input) {
  const {
    runToolName = DEFAULT_RUN_TOOL_NAME,
    metaTools = DEFAULT_META_TOOLS,
    hidden = { total: 0, namespaces: [] },
    searchLimit = 8,
    programFormat,
  } = input ?? {};
  const retained = programFormat === 'repl';
  const [listTool, searchTool, describeTool] = metaTools;
  const lines = [];

  lines.push('## Code Mode');
  lines.push('');
  lines.push(`Code Mode: tools in your list are called directly; everything else — MCP servers, outside plugins — is **not** in your context and is reachable only from inside \`${runToolName}\`.`);
  lines.push('');
  lines.push('### Calling tools');
  lines.push('');
  lines.push('```js');
  lines.push('const files = await tools.glob({ pattern: "src/**/*.ts" })');
  lines.push(retained
    ? 'await Promise.all(files.map((f) => tools.read({ file_path: f })))'
    : 'return Promise.all(files.map((f) => tools.read({ file_path: f })))');
  lines.push('```');
  lines.push('');
  if (retained) {
    lines.push('- A retained TypeScript REPL: later programs share its variables and imports; top-level declarations, `await` and a final expression, but no top-level `return`.');
    lines.push('- Only printed values and the final expression reach the conversation; aggregate intermediate results inside the program.');
  } else {
    lines.push('- Erasable TypeScript, run as the body of an async function: top-level `await` and `return` work.');
    lines.push('- Only what you return or print reaches the conversation; aggregate intermediate results inside the program.');
  }
  lines.push('- Independent read-only calls may overlap under `Promise.all`; mutating calls run alone, in submission order.');
  lines.push('- A failed sub-call rejects; `try/catch` or `Promise.allSettled` it. Completed calls are real side effects, not rolled back.');
  lines.push('');
  if (hidden.total > 0) {
    lines.push('### Masked tools');
    lines.push('');
    lines.push(`${hidden.total} tool(s) are outside this preset's standard composition and hidden from your context, by namespace:`);
    lines.push('');
    for (const entry of hidden.namespaces) {
      lines.push(entry.kind === 'mcp'
        ? `- \`${entry.namespace}\` (MCP server) — ${entry.count} tool(s), callable as \`tools.mcp__${entry.namespace}__<tool>({...})\``
        : `- \`${entry.namespace}\` (contributed by plugins outside this preset) — ${entry.count} tool(s), callable by exact name as \`tools.<name>({...})\``);
    }
    lines.push('');
    lines.push('Find and call them by exact name from a program:');
    lines.push('');
    lines.push('```js');
    lines.push(`const { tools: hits } = await tools.${searchTool}({ query: "what you need", limit: ${searchLimit} })`);
    lines.push(`const { parameters } = await tools.${describeTool}({ name: hits[0].name }); // only when the parameter names are not enough`);
    lines.push(retained
      ? 'await tools[hits[0].name]({ /* args from parameters */ })'
      : 'return await tools[hits[0].name]({ /* args from parameters */ })');
    lines.push('```');
  } else {
    lines.push('### Masked tools');
    lines.push('');
    lines.push('No masked tools are connected right now. One that appears later shows up here automatically and is reachable the same way.');
  }
  lines.push('');
  lines.push('### Discovery API');
  lines.push('');
  lines.push(`- \`tools.${listTool}({ namespace? })\` — every callable tool, masked ones included: \`{ name, description, namespace, hidden }\`.`);
  lines.push(`- \`tools.${searchTool}({ query, limit?, namespace? })\` — ranked matches with their parameter names; the intended first step, then \`${describeTool}\` for one match's full schema.`);
  lines.push(`- \`tools.${describeTool}({ name })\` — one tool's description and full parameter schema.`);
  if (metaTools.length > 3) {
    lines.push(`- \`tools.${metaTools[3]}({ limit? })\` — what Code Mode masked out of this session, for troubleshooting.`);
  }
  lines.push('');
  lines.push('### Hard rules');
  lines.push('');
  lines.push(`- Never guess a masked tool's name or arguments: call \`${searchTool}\` for the name and its parameter names, call \`${describeTool}\` when you need the full parameter schema, then call it inside a \`${runToolName}\` program.`);
  lines.push('- A direct call to a masked tool from outside a program is rejected by the harness.');
  lines.push(`- The discovery tools are only callable from inside \`${runToolName}\`; they are not in your tool list.`);
  return lines.join('\n');
}
