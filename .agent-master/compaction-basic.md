    1 | import { Service } from "@deepseek-ai/cordis";
    2 | import z from "@deepseek-ai/schemastery";
    3 | import { CompactionEngine, ManualCompactionError, compactCheckpointSource, toolPairingBalancedAfter, toolPairingBalancedBefore } from "@deepseek-ai/dsh-compaction";
    4 | import { BlockAssembler, CONTEXT_WINDOW_EXCEEDED_CODE, LlmError, contentHasImage, createUserMessage, errorChain } from "@deepseek-ai/dsh-llm";
    5 | import { assertNever, deepFreeze } from "@deepseek-ai/dsh-util-values";
    6 | import { z as z$1 } from "zod";
    7 | import { randomUUID } from "node:crypto";
    8 | import { isDeepStrictEqual } from "node:util";
    9 | import { brandString } from "@deepseek-ai/dsh-brand";
   10 | import { SessionSeq } from "@deepseek-ai/dsh-session";
   11 | //#region lib/types/answered-route.js
   12 | /**
   13 | * Host-only Session projection of the route that produced the latest assistant message.
   14 | *
   15 | * @module @deepseek-ai/dsh-compaction-basic/answered-route
   16 | */
   17 | /**
   18 | * Fold of every `assistant/message` source. A request that ends without an
   19 | * assistant message, such as one the provider rejects, leaves the state unchanged.
   20 | */
   21 | const answeredRouteProjectionDefinition = {
   22 | 	key: "compactionAnsweredRoute",
   23 | 	stateVersion: 1,
   24 | 	stateSchema: z$1.object({
   25 | 		provider: z$1.string(),
   26 | 		model: z$1.string()
   27 | 	}).strict().nullable(),
   28 | 	init: () => null,
   29 | 	apply: (state, event) => {
   30 | 		if (event.type !== "assistant/message") return state;
   31 | 		const { provider, model } = event.data.message.source;
   32 | 		return state?.provider === provider && state.model === model ? state : {
   33 | 			provider,
   34 | 			model
   35 | 		};
   36 | 	}
   37 | };
   38 | //#endregion
   39 | //#region lib/types/config.js
   40 | /**
   41 | * Load-time validation and routed-model policy resolution for compaction-basic.
   42 | *
   43 | * @module @deepseek-ai/dsh-compaction-basic/config
   44 | */
   45 | /** Default request-pressure fraction for every routed model. */
   46 | const DEFAULT_THRESHOLD_RATIO = .8;
   47 | /** Default verbatim-tail fraction for every routed model. */
   48 | const DEFAULT_RETAIN_RATIO = .16;
   49 | /** Fields shared by top-level defaults and exact-target overrides. */
   50 | const POLICY_CONFIG_KEYS = [
   51 | 	"thresholdRatio",
   52 | 	"headroomTokens",
   53 | 	"retainRatio",
   54 | 	"retainTokens",
   55 | 	"summarizationProvider",
   56 | 	"summarizationModel",
   57 | 	"maxTokens",
   58 | 	"compactionRetries",
   59 | 	"maxOverflowRetries"
   60 | ];
   61 | /** Complete public top-level configuration key set. */
   62 | const BASIC_COMPACT_CONFIG_KEYS = new Set([
   63 | 	...POLICY_CONFIG_KEYS,
   64 | 	"modelPolicies",
   65 | 	"auto"
   66 | ]);
   67 | /** Complete exact-target override key set. */
   68 | const MODEL_POLICY_KEYS = new Set([
   69 | 	"provider",
   70 | 	"model",
   71 | 	...POLICY_CONFIG_KEYS
   72 | ]);
   73 | /** Target-specific pressure configuration failure eligible for warning suppression. */
   74 | var TargetPressureConfigError = class extends Error {
   75 | 	targetKey;
   76 | 	/**
   77 | 	* @param targetKey - exact provider/model route used as the warning key.
   78 | 	* @param message - actionable configuration failure detail.
   79 | 	*/
   80 | 	constructor(targetKey, message) {
   81 | 		super(message);
   82 | 		this.targetKey = targetKey;
   83 | 	}
   84 | };
   85 | /**
   86 | * Resolve and validate service defaults plus exact-target partial overrides.
   87 | * @param config - untrusted plugin configuration after Loader normalization.
   88 | * @returns detached immutable defaults and validated exact-target overrides.
   89 | */
   90 | function resolveConfig(config = {}) {
   91 | 	validateKeys(config, BASIC_COMPACT_CONFIG_KEYS, "BasicCompactionConfig");
   92 | 	validatePolicy(config, "BasicCompactionConfig");
   93 | 	if (config.auto !== void 0 && typeof config.auto !== "boolean") throw new Error("BasicCompactionConfig: auto must be a boolean");
   94 | 	const headroomTokens = config.headroomTokens ?? 65536;
   95 | 	const maxTokens = config.maxTokens ?? headroomTokens;
   96 | 	assertPositiveInteger("BasicCompactionConfig.maxTokens (explicit or from headroomTokens)", maxTokens);
   97 | 	const thresholdRatio = config.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO;
   98 | 	const retention = resolveRetention(config, { retainRatio: DEFAULT_RETAIN_RATIO });
   99 | 	validateRatioRetention(thresholdRatio, retention, "BasicCompactionConfig");
  100 | 	const modelPolicies = resolveModelPolicies(config.modelPolicies);
  101 | 	for (const [index, policy] of modelPolicies.entries()) {
  102 | 		if (policy.maxTokens === void 0 && config.maxTokens === void 0 && policy.headroomTokens !== void 0) policy.maxTokens = policy.headroomTokens;
  103 | 		assertPositiveInteger(`BasicCompactionConfig: modelPolicies[${index}].maxTokens (explicit or from headroomTokens)`, policy.maxTokens ?? maxTokens);
  104 | 		validateRatioRetention(policy.thresholdRatio ?? thresholdRatio, resolveRetention(policy, retention), `BasicCompactionConfig: modelPolicies[${index}]`);
  105 | 	}
  106 | 	return deepFreeze({
  107 | 		thresholdRatio,
  108 | 		headroomTokens,
  109 | 		...retention,
  110 | 		summarizationProvider: config.summarizationProvider ?? "",
  111 | 		summarizationModel: config.summarizationModel ?? "",
  112 | 		maxTokens,
  113 | 		compactionRetries: config.compactionRetries ?? 1,
  114 | 		maxOverflowRetries: config.maxOverflowRetries ?? 1,
  115 | 		modelPolicies,
  116 | 		auto: config.auto ?? true
  117 | 	});
  118 | }
  119 | /**
  120 | * Merge the exact provider/model override over the validated default policy.
  121 | * @param config - validated service defaults and override table.
  122 | * @param target - exact durable provider/model route to match.
  123 | * @returns detached immutable policy before model-capacity scaling.
  124 | */
  125 | function resolveTargetPolicy(config, target) {
  126 | 	const override = config.modelPolicies.find((policy) => policy.provider === target.provider && policy.model === target.model);
  127 | 	const inheritedRetention = config.retainTokens === void 0 ? { retainRatio: config.retainRatio } : { retainTokens: config.retainTokens };
  128 | 	return deepFreeze({
  129 | 		target: {
  130 | 			provider: target.provider,
  131 | 			model: target.model
  132 | 		},
  133 | 		thresholdRatio: override?.thresholdRatio ?? config.thresholdRatio,
  134 | 		headroomTokens: override?.headroomTokens ?? config.headroomTokens,
  135 | 		...resolveRetention(override ?? {}, inheritedRetention),
  136 | 		summarizationProvider: override?.summarizationProvider ?? config.summarizationProvider,
  137 | 		summarizationModel: override?.summarizationModel ?? config.summarizationModel,
  138 | 		maxTokens: override?.maxTokens ?? config.maxTokens,
  139 | 		compactionRetries: override?.compactionRetries ?? config.compactionRetries,
  140 | 		maxOverflowRetries: override?.maxOverflowRetries ?? config.maxOverflowRetries
  141 | 	});
  142 | }
  143 | /**
  144 | * Scale one routed policy into concrete token budgets for its model capacity.
  145 | *
  146 | * Pressure is capped by both the window fraction and the capacity remaining
  147 | * after the routed output reservation plus compaction headroom. Retention scales
  148 | * the message budget before headroom is deducted.
  149 | *
  150 | * @param policy - merged policy for the exact routed target.
  151 | * @param contextWindow - positive adapter-owned capacity for that target.
  152 | * @param reservedCompletionTokens - output tokens one routed request reserves.
  153 | * @returns detached immutable pressure and retention budgets.
  154 | */
  155 | function resolveCompactSpec(policy, contextWindow, reservedCompletionTokens) {
  156 | 	const targetKey = `${policy.target.provider}/${policy.target.model}`;
  157 | 	if (!Number.isInteger(contextWindow) || contextWindow <= 0) throw new TargetPressureConfigError(targetKey, `BasicCompactionConfig: contextWindow (${contextWindow}) must be a positive integer`);
  158 | 	if (!Number.isInteger(reservedCompletionTokens) || reservedCompletionTokens < 0) throw new TargetPressureConfigError(targetKey, `BasicCompactionConfig: reservedCompletionTokens (${reservedCompletionTokens}) must be a non-negative integer`);
  159 | 	const messageBudgetTokens = contextWindow - reservedCompletionTokens;
  160 | 	if (messageBudgetTokens <= 0) throw new TargetPressureConfigError(targetKey, `compaction-basic: ${targetKey} reserves ${reservedCompletionTokens} completion tokens of its ${contextWindow}-token context window, leaving no message budget; configure the adapter model's contextWindow above the effective request maxTokens`);
  161 | 	const pressureBudgetTokens = messageBudgetTokens - policy.headroomTokens;
  162 | 	if (pressureBudgetTokens <= 0) throw new TargetPressureConfigError(targetKey, `compaction-basic: ${targetKey} reserves ${reservedCompletionTokens} completion tokens and ${policy.headroomTokens} headroom tokens of its ${contextWindow}-token context window, leaving no pressure budget; reduce the effective request maxTokens or compaction headroomTokens, or configure a larger adapter model contextWindow`);
  163 | 	const thresholdTokens = Math.floor(Math.min(contextWindow * policy.thresholdRatio, pressureBudgetTokens));
  164 | 	const retainTokens = policy.retainTokens === void 0 ? Math.floor(messageBudgetTokens * policy.retainRatio) : policy.retainTokens;
  165 | 	if (retainTokens >= thresholdTokens) throw new TargetPressureConfigError(targetKey, `BasicCompactionConfig: ${policy.target.provider}/${policy.target.model} retainTokens (${retainTokens}) must be less than threshold tokens ${thresholdTokens}`);
  166 | 	return deepFreeze({
  167 | 		target: { ...policy.target },
  168 | 		contextWindow,
  169 | 		thresholdRatio: policy.thresholdRatio,
  170 | 		thresholdTokens,
  171 | 		retainTokens,
  172 | 		summarizationProvider: policy.summarizationProvider,
  173 | 		summarizationModel: policy.summarizationModel,
  174 | 		maxTokens: policy.maxTokens,
  175 | 		compactionRetries: policy.compactionRetries,
  176 | 		maxOverflowRetries: policy.maxOverflowRetries
  177 | 	});
  178 | }
  179 | /** Choose an explicit retention form or inherit the already-resolved fallback. */
  180 | function resolveRetention(config, fallback) {
  181 | 	if (config.retainTokens !== void 0) return { retainTokens: config.retainTokens };
  182 | 	if (config.retainRatio !== void 0) return { retainRatio: config.retainRatio };
  183 | 	return fallback;
  184 | }
  185 | /** Reject a capacity-independent retention conflict at plugin load. */
  186 | function validateRatioRetention(thresholdRatio, retention, name) {
  187 | 	if (retention.retainRatio !== void 0 && retention.retainRatio >= thresholdRatio) throw new Error(`${name}: retainRatio (${retention.retainRatio}) must be less than the resolved thresholdRatio (${thresholdRatio})`);
  188 | }
  189 | /** Validate, detach, and reject duplicate exact-target policies. */
  190 | function resolveModelPolicies(configured) {
  191 | 	if (configured === void 0) return [];
  192 | 	if (!Array.isArray(configured)) throw new Error("BasicCompactionConfig: modelPolicies must be an array");
  193 | 	const seen = /* @__PURE__ */ new Set();
  194 | 	return configured.map((source, index) => {
  195 | 		assertModelPolicy(source, `BasicCompactionConfig: modelPolicies[${index}]`);
  196 | 		const key = `${source.provider}\u0000${source.model}`;
  197 | 		if (seen.has(key)) throw new Error(`BasicCompactionConfig: duplicate model policy for ${source.provider}/${source.model}`);
  198 | 		seen.add(key);
  199 | 		return { ...source };
  200 | 	});
  201 | }
  202 | /** Validate one untrusted exact-target override and narrow its public type. */
  203 | function assertModelPolicy(source, name) {
  204 | 	if (!isUnknownRecord(source)) throw new Error(`${name} must be an object`);
  205 | 	validateKeys(source, MODEL_POLICY_KEYS, name);
  206 | 	assertNonEmptyString(`${name}.provider`, source.provider);
  207 | 	assertNonEmptyString(`${name}.model`, source.model);
  208 | 	validatePolicy(source, name);
  209 | }
  210 | /** Validate the fields common to defaults and exact-target partial overrides. */
  211 | function validatePolicy(config, name) {
  212 | 	const thresholdRatio = config.thresholdRatio;
  213 | 	const headroomTokens = config.headroomTokens;
  214 | 	const retainRatio = config.retainRatio;
  215 | 	const retainTokens = config.retainTokens;
  216 | 	const maxTokens = config.maxTokens;
  217 | 	const compactionRetries = config.compactionRetries;
  218 | 	const maxOverflowRetries = config.maxOverflowRetries;
  219 | 	if (thresholdRatio !== void 0) assertRatio(`${name}.thresholdRatio`, thresholdRatio);
  220 | 	if (headroomTokens !== void 0) assertNonNegativeInteger(`${name}.headroomTokens`, headroomTokens);
  221 | 	if (retainRatio !== void 0) assertRatio(`${name}.retainRatio`, retainRatio);
  222 | 	if (retainTokens !== void 0) assertNonNegativeInteger(`${name}.retainTokens`, retainTokens);
  223 | 	if (retainRatio !== void 0 && retainTokens !== void 0) throw new Error(`${name}: retainRatio and retainTokens are mutually exclusive`);
  224 | 	if (maxTokens !== void 0) assertPositiveInteger(`${name}.maxTokens`, maxTokens);
  225 | 	if (compactionRetries !== void 0) assertNonNegativeInteger(`${name}.compactionRetries`, compactionRetries);
  226 | 	if (maxOverflowRetries !== void 0) assertNonNegativeInteger(`${name}.maxOverflowRetries`, maxOverflowRetries);
  227 | 	validateSummarizationPair(config, name);
  228 | }
  229 | /** Require one scope to omit, clear, or replace the summarization target as a pair. */
  230 | function validateSummarizationPair(config, name) {
  231 | 	const provider = config.summarizationProvider;
  232 | 	const model = config.summarizationModel;
  233 | 	if (provider !== void 0 && typeof provider !== "string") throw new Error(`${name}.summarizationProvider must be a string`);
  234 | 	if (model !== void 0 && typeof model !== "string") throw new Error(`${name}.summarizationModel must be a string`);
  235 | 	if (provider === void 0 && model === void 0) return;
  236 | 	if (provider === void 0 || model === void 0 || provider.length === 0 !== (model.length === 0)) throw new Error(`${name}: summarizationProvider and summarizationModel must be set together as an empty or non-empty pair`);
  237 | }
  238 | /** Reject stale or misspelled keys before defaults can hide them. */
  239 | function validateKeys(config, keys, name) {
  240 | 	for (const key of Object.keys(config)) if (!keys.has(key)) throw new Error(`${name}: unknown key "${key}"`);
  241 | }
  242 | function isUnknownRecord(value) {
  243 | 	return typeof value === "object" && value !== null && !Array.isArray(value);
  244 | }
  245 | function assertNonEmptyString(name, value) {
  246 | 	if (typeof value !== "string" || value.length === 0) throw new Error(`${name} must be a non-empty string`);
  247 | }
  248 | function assertPositiveInteger(name, value) {
  249 | 	if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new Error(`${name} (${String(value)}) must be a positive integer`);
  250 | }
  251 | function assertNonNegativeInteger(name, value) {
  252 | 	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`${name} (${String(value)}) must be a non-negative integer`);
  253 | }
  254 | function assertRatio(name, value) {
  255 | 	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) throw new Error(`${name} (${String(value)}) must be a number in (0, 1]`);
  256 | }
  257 | //#endregion
  258 | //#region lib/types/summarizer.js
  259 | /**
  260 | * Default one-shot summarization and durable checkpoint framing.
  261 | *
  262 | * @module @deepseek-ai/dsh-compaction-basic/summarizer
  263 | */
  264 | /** Tags wrapping the structured summary inside the landed checkpoint node. */
  265 | const SUMMARY_OPEN_TAG = "<compacted-summary>";
  266 | const SUMMARY_CLOSE_TAG = "</compacted-summary>";
  267 | /**
  268 | * The summarization directive, delivered as the FINAL user message after the
  269 | * replayed conversation rather than as a distinct summarizer system prompt.
  270 | * Keeping the conversation's own system prompt, tools, and message prefix in
  271 | * front of it makes the auxiliary call a genuine prefix of the last routed
  272 | * request, so the provider's KV cache is reused instead of invalidated.
  273 | */
  274 | const COMPACTION_INSTRUCTION = [
  275 | 	"You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint that lets another model resume the work with no loss of essential context.",
  276 | 	"",
  277 | 	"Output EXACTLY the Markdown structure below: keep every section, in order. Use terse bullets, not prose paragraphs. Write \"(none)\" for an empty section — never drop a section.",
  278 | 	"",
  279 | 	"## Primary Request and Intent",
  280 | 	"- [the user's original and evolving goals; quote verbatim where the exact wording matters]",
  281 | 	"",
  282 | 	"## Key Technical Concepts",
  283 | 	"- [technologies, frameworks, patterns, and conventions in play]",
  284 | 	"",
  285 | 	"## Files and Code",
  286 | 	"- [exact path: why it matters, key changes or snippets]",
  287 | 	"",
  288 | 	"## Errors and Fixes",
  289 | 	"- [error: how it was resolved, plus any related user feedback]",
  290 | 	"",
  291 | 	"## Pending Jobs",
  292 | 	"- [explicitly requested work not yet completed]",
  293 | 	"",
  294 | 	"## Current Work",
  295 | 	"- [precisely what was in progress at this checkpoint]",
  296 | 	"",
  297 | 	"## Next Step",
  298 | 	"- [the single next action, directly in line with the most recent request, or \"(none)\"]",
  299 | 	"",
  300 | 	"## Critical Context",
  301 | 	"- [decisions and their rationale, constraints, user preferences, open questions, data needed to continue]",
  302 | 	"",
  303 | 	"Rules:",
  304 | 	"- Write concise English engineering prose. Preserve exact file paths, commands, error strings, identifiers, numeric values, function signatures, and syntax fragments.",
  305 | 	"- Capture user feedback and explicit instructions faithfully, especially corrections.",
  306 | 	"- Do NOT mention this summarization request or that the context was compacted.",
  307 | 	"- Output only the checkpoint text: do not call any tool or take any other action.",
  308 | 	`- If the conversation already contains a ${SUMMARY_OPEN_TAG} block, it is a PRIOR checkpoint. Do not copy it forward verbatim: preserve still-true facts, drop stale ones, and merge newer information into a single consolidated summary under the same structure.`
  309 | ].join("\n");
  310 | /** Framing that makes the replacement user message established context. */
  311 | const CHECKPOINT_PREAMBLE = "This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.";
  312 | /**
  313 | * Run the default cache-reusing `ctx.llm.stream()` summarization call: replay
  314 | * the conversation prefix, then append the compaction instruction as the final
  315 | * user message so the provider's warm prefix cache is reused.
  316 | * @param ctx - context providing the LLM service.
  317 | * @param config - resolved backend configuration.
  318 | * @param input - replayed conversation prefix (system, tools, and leading messages) to condense.
  319 | * @param agent - supplies tool history and session id.
  320 | * @param conversation - route used when `config` names no summary target; `undefined` when the conversation has none.
  321 | * @param signal - optional cancellation forwarded to the adapter.
  322 | * @returns safe text-only summary blocks and the exact call envelope and output.
  323 | */
  324 | async function summarizeWithLlm(ctx, config, input, agent, conversation, signal) {
  325 | 	const target = (config.summarizationProvider.length === 0 ? void 0 : {
  326 | 		provider: config.summarizationProvider,
  327 | 		model: config.summarizationModel
  328 | 	}) ?? conversation;
  329 | 	if (target === void 0) throw new Error("no provider/model available for summarization: set both BasicCompactionConfig summarization fields, route one request, or set both AgentOptions fields");
  330 | 	const assembler = new BlockAssembler();
  331 | 	const messages = [...input.messages, deepFreeze({
  332 | 		role: "user",
  333 | 		content: [{
  334 | 			type: "text",
  335 | 			text: COMPACTION_INSTRUCTION
  336 | 		}]
  337 | 	})];
  338 | 	const options = {
  339 | 		provider: target.provider,
  340 | 		model: target.model,
  341 | 		messages,
  342 | 		toolHistory: agent.session.toolHistory(),
  343 | 		...input.tools === void 0 ? {} : { tools: [...input.tools] },
  344 | 		maxTokens: config.maxTokens,
  345 | 		sessionId: agent.session.id,
  346 | 		purpose: "compaction",
  347 | 		...signal === void 0 ? {} : { signal }
  348 | 	};
  349 | 	for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk);
  350 | 	const error = finishError(assembler.finish);
  351 | 	if (error !== void 0) throw error;
  352 | 	const rawOutput = assembler.blocks();
  353 | 	const summary = summaryText(rawOutput);
  354 | 	if (!summary.some((block) => block.text.trim().length > 0)) throw new Error("summarization produced no text summary content");
  355 | 	return {
  356 | 		summary,
  357 | 		rawOutput,
  358 | 		llmStreamCall: true,
  359 | 		provider: options.provider,
  360 | 		model: options.model,
  361 | 		maxTokens: config.maxTokens,
  362 | 		...assembler.usage === void 0 ? {} : { usage: assembler.usage }
  363 | 	};
  364 | }
  365 | /**
  366 | * Wrap raw summary blocks in the durable checkpoint framing.
  367 | * @param summary - safe text-only model output.
  368 | * @returns content for the synthesized replacement user message.
  369 | */
  370 | function frameSummary(summary) {
  371 | 	return [
  372 | 		{
  373 | 			type: "text",
  374 | 			text: `${CHECKPOINT_PREAMBLE}\n\n${SUMMARY_OPEN_TAG}`
  375 | 		},
  376 | 		...summary,
  377 | 		{
  378 | 			type: "text",
  379 | 			text: SUMMARY_CLOSE_TAG
  380 | 		}
  381 | 	];
  382 | }
  383 | /** Map a terminal summarization finish to its fail-closed error. */
  384 | function finishError(finish) {
  385 | 	switch (finish.kind) {
  386 | 		case "error":
  387 | 		case "aborted": return LlmError.fromFailure(finish.failure);
  388 | 		case "max-tokens": {
  389 | 			const error = /* @__PURE__ */ new Error("summarization truncated at the token cap (incomplete checkpoint)");
  390 | 			error.code = "MAX_TOKENS";
  391 | 			return error;
  392 | 		}
  393 | 		default: return;
  394 | 	}
  395 | }
  396 | /** Reject visual output and keep only text before synthesizing a user message. */
  397 | function summaryText(blocks) {
  398 | 	if (contentHasImage(blocks)) throw new LlmError("compaction summary cannot contain image output", "UNSUPPORTED_CONTENT");
  399 | 	return blocks.filter((block) => block.type === "text");
  400 | }
  401 | //#endregion
  402 | //#region lib/types/region.js
  403 | /**
  404 | * Surface retention selection and the shared log-recorded compaction
  405 | * transaction for automatic open-turn and manual idle-session compaction.
  406 | *
  407 | * @module @deepseek-ai/dsh-compaction-basic/region
  408 | */
  409 | /**
  410 | * Rejects a summary whose replacement boundaries are no longer the ones it was
  411 | * built from, distinguished from summarizer and shrink failures so a manual
  412 | * caller can report the two causes differently.
  413 | */
  414 | var SurfaceChangedError = class extends Error {};
  415 | /**
  416 | * The `system/message` holding surface node 0, or `undefined` when another
  417 | * message-producing event starts the surface.
  418 | * @param session - session supplying the log behind the current surface.
  419 | * @param headSeq - seq at surface node 0 of a non-empty surface.
  420 | * @returns the system head event, or `undefined` without one.
  421 | */
  422 | function systemHead(session, headSeq) {
  423 | 	const head = session.eventAt(headSeq);
  424 | 	return head.type === "system/message" ? head : void 0;
  425 | }
  426 | /**
  427 | * Resolve the next range starting at the first non-system surface node while
  428 | * retaining a priced recent tail and never splitting an assistant
  429 | * tool-call/result pair. A `system/message` at surface node 0 is never inside
  430 | * the range; without one the range starts at node 0.
  431 | * @param session - session supplying authoritative current surface positions.
  432 | * @param measurement - unified pressure and surface measurement from the conversation meter.
  433 | * @param retainTokens - minimum recent tail budget retained verbatim.
  434 | * @returns the inclusive positional seq range to compact, or `null`.
  435 | */
  436 | function selectCompactableRange(session, measurement, retainTokens) {
  437 | 	const pricedNodes = measurement.nodes;
  438 | 	if (pricedNodes.length === 0) return null;
  439 | 	const surfaceNodes = session.surface.nodes;
  440 | 	if (surfaceNodes.length !== pricedNodes.length || surfaceNodes.some((seq, index) => seq !== pricedNodes[index]?.seq)) throw new Error("compaction: token-meter surface does not match the current session surface");
  441 | 	const firstIdx = systemHead(session, surfaceNodes[0]) === void 0 ? 0 : 1;
  442 | 	let accumulated = 0;
  443 | 	let keepFromIdx = pricedNodes.length;
  444 | 	for (let index = pricedNodes.length - 1; index >= 0; index -= 1) {
  445 | 		accumulated += pricedNodes[index].tokens;
  446 | 		keepFromIdx = index;
  447 | 		if (accumulated >= retainTokens) break;
  448 | 	}
  449 | 	if (keepFromIdx <= firstIdx) return null;
  450 | 	while (keepFromIdx > firstIdx) {
  451 | 		if (toolPairingBalancedBefore(session, surfaceNodes[keepFromIdx])) break;
  452 | 		keepFromIdx -= 1;
  453 | 	}
  454 | 	if (keepFromIdx <= firstIdx) return null;
  455 | 	return {
  456 | 		start: surfaceNodes[firstIdx],
  457 | 		end: surfaceNodes[keepFromIdx - 1]
  458 | 	};
  459 | }
  460 | /**
  461 | * Run the single compaction transaction over one selected positional span.
  462 | * Selection and validation are read-only. Idle/log validation and
  463 | * `compaction/start` are synchronously adjacent, so the durable opening marker is
  464 | * the compaction lock before summarization yields. Every later failure makes
  465 | * exactly one `compaction/end` attempt; a failed close deliberately leaves the
  466 | * unmatched start detectable.
  467 | * @param dependencies - conversation meter and dynamically dispatched summarizer hook.
  468 | * @param session - session whose surface is mutated.
  469 | * @param start - inclusive first surface-node seq.
  470 | * @param end - inclusive last surface-node seq.
  471 | * @param agent - agent used by the summarizer.
  472 | * @param options - bracket owner, stability rule, and optional durability checkpoint.
  473 | * @param signal - optional summarization cancellation signal.
  474 | * @returns the successful durable compaction result.
  475 | */
  476 | async function compactSurfaceRegion(dependencies, session, start, end, agent, options, signal) {
  477 | 	if (options.owner === null) signal?.throwIfAborted();
  478 | 	const selection = validateSurfaceRegion(session, start, end);
  479 | 	const entryState = inspectCompactionEntryState(session);
  480 | 	assertCompactionInactive(entryState.unmatchedCompactionStart, entryState.latestEndSeedSeq, "compaction");
  481 | 	let owner;
  482 | 	if (options.owner === null) {
  483 | 		if (entryState.openTurn !== null) throw new ManualCompactionError("busy", "manual compaction: the session already has an open turn");
  484 | 		owner = null;
  485 | 	} else {
  486 | 		if (entryState.openTurn === null) throw new Error("compactRegion: no open turn — automatic compaction events must be enclosed in a turn");
  487 | 		owner = entryState.openTurn;
  488 | 	}
  489 | 	const compactionId = brandString(randomUUID());
  490 | 	const lifecycle = {
  491 | 		compactionId,
  492 | 		...options.sourceCommandId === void 0 ? {} : { sourceCommandId: options.sourceCommandId },
  493 | 		turn: owner
  494 | 	};
  495 | 	const startEvent = session.append("compaction/start", lifecycle);
  496 | 	const assertStable = options.stability === "whole-surface" ? assertWholeSurfaceUnchanged : assertSelectedSpanStable;
  497 | 	let failure;
  498 | 	let flushFailure;
  499 | 	let result;
  500 | 	let closed = false;
  501 | 	let closing = false;
  502 | 	let stage = "summary";
  503 | 	try {
  504 | 		const summarized = await summarizeCompaction(dependencies, prepareCompaction(dependencies, session, selection), agent, compactionId, options.sourceCommandId, assertStable, signal);
  505 | 		if (options.owner === null) signal?.throwIfAborted();
  506 | 		assertStable(dependencies, session, summarized);
  507 | 		stage = "commit";
  508 | 		const pending = commitCompactionBody(session, startEvent, summarized);
  509 | 		closing = true;
  510 | 		const endEvent = session.append("compaction/end", lifecycle);
  511 | 		closed = true;
  512 | 		result = completeCompaction(pending, endEvent);
  513 | 	} catch (error) {
  514 | 		failure = {
  515 | 			error,
  516 | 			stage: closing ? "commit" : stage
  517 | 		};
  518 | 		if (!closing) {
  519 | 			closing = true;
  520 | 			try {
  521 | 				session.append("compaction/end", {
  522 | 					...lifecycle,
  523 | 					error: errorChain(error)
  524 | 				});
  525 | 				closed = true;
  526 | 			} catch (closeError) {
  527 | 				failure = {
  528 | 					error: closeError,
  529 | 					stage: "commit"
  530 | 				};
  531 | 			}
  532 | 		}
  533 | 	}
  534 | 	if (closed && options.flush !== void 0) try {
  535 | 		await options.flush();
  536 | 	} catch (error) {
  537 | 		flushFailure = error;
  538 | 	}
  539 | 	if (options.owner === null) signal?.throwIfAborted();
  540 | 	if (failure !== void 0) {
  541 | 		if (options.owner === null) throwManualFailure(failure);
  542 | 		throw failure.error;
  543 | 	}
  544 | 	if (flushFailure !== void 0) throw new ManualCompactionError("persistence", "manual compaction durability checkpoint failed", { cause: flushFailure });
  545 | 	/* v8 ignore next -- every path without a result records and throws a failure above. */
  546 | 	if (result === void 0) throw new Error("compaction committed without a result");
  547 | 	return result;
  548 | }
  549 | /** Classify one closed manual attempt without weakening cancellation precedence. */
  550 | function throwManualFailure(failure) {
  551 | 	if (failure.stage === "commit") throw new ManualCompactionError("commit", "manual compaction did not commit cleanly", { cause: failure.error });
  552 | 	if (failure.error instanceof SurfaceChangedError) throw new ManualCompactionError("changed", "the compacted history changed during manual compaction", { cause: failure.error });
  553 | 	throw new ManualCompactionError("summary", "manual compaction could not produce a smaller summary", { cause: failure.error });
  554 | }
  555 | /**
  556 | * Reject a durable unmatched compaction marker unless a later constructor-seed
  557 | * boundary proves that its owner belongs to an earlier session lifecycle.
  558 | * @param unmatchedCompactionStart - latest unmatched opening marker, if any.
  559 | * @param latestEndSeedSeq - newest constructor-seed boundary, if any.
  560 | * @param stage - operation label included in the busy diagnostic.
  561 | */
  562 | function assertCompactionInactive(unmatchedCompactionStart, latestEndSeedSeq, stage) {
  563 | 	if (unmatchedCompactionStart === void 0 || latestEndSeedSeq !== void 0 && latestEndSeedSeq > unmatchedCompactionStart.seq) return;
  564 | 	throw new ManualCompactionError("busy", `${stage}: compaction already in progress; the session compaction lock is already active`);
  565 | }
  566 | /**
  567 | * Recheck the durable compaction lock after an asynchronous policy decision.
  568 | * @param session - session whose latest marker state is inspected.
  569 | * @param stage - operation label included in the busy diagnostic.
  570 | */
  571 | function assertNoActiveCompaction(session, stage) {
  572 | 	const entryState = inspectCompactionEntryState(session);
  573 | 	assertCompactionInactive(entryState.unmatchedCompactionStart, entryState.latestEndSeedSeq, stage);
  574 | }
  575 | /** Validate one requested surface-position span before asynchronous work begins. */
  576 | function validateSurfaceRegion(session, start, end) {
  577 | 	const nodes = session.surface.nodes;
  578 | 	const startIdx = nodes.indexOf(start);
  579 | 	const endIdx = nodes.indexOf(end);
  580 | 	if (startIdx === -1) throw new Error(`compactRegion: start seq ${start} not found in surface`);
  581 | 	if (endIdx === -1) throw new Error(`compactRegion: end seq ${end} not found in surface`);
  582 | 	if (startIdx > endIdx) throw new Error(`compactRegion: start seq ${start} (position ${startIdx}) is after end seq ${end} (position ${endIdx}) on the surface`);
  583 | 	if (startIdx === 0 && systemHead(session, nodes[0]) !== void 0) throw new Error("compactRegion: the selected range includes the protected initial system message");
  584 | 	if (!toolPairingBalancedBefore(session, nodes[startIdx])) throw new Error(`compactRegion: start seq ${start} is not a balanced boundary (would split a step's tool-call/result pair)`);
  585 | 	if (!toolPairingBalancedAfter(session, nodes[endIdx])) throw new Error(`compactRegion: end seq ${end} is not a balanced boundary (would split a step, or the step is still open)`);
  586 | 	return {
  587 | 		start,
  588 | 		end,
  589 | 		startIdx,
  590 | 		endIdx,
  591 | 		shadowedSeqs: nodes.slice(startIdx, endIdx + 1)
  592 | 	};
  593 | }
  594 | /** Snapshot pricing and replay input for a validated surface range. */
  595 | function prepareCompaction(dependencies, session, selection) {
  596 | 	const measurement = dependencies.meter.measure(session);
  597 | 	const selectedNodes = measurement.nodes.slice(selection.startIdx, selection.endIdx + 1);
  598 | 	if (selectedNodes.length !== selection.shadowedSeqs.length || selectedNodes.some((node, index) => node.seq !== selection.shadowedSeqs[index])) throw new SurfaceChangedError("compaction: selected surface changed before summarization began");
  599 | 	return {
  600 | 		...selection,
  601 | 		measurement,
  602 | 		selectedNodes,
  603 | 		shadowedTokenCount: selectedNodes.reduce((total, node) => total + node.heuristicTokens, 0),
  604 | 		shadowedRouteTokenCount: selectedNodes.reduce((total, node) => total + node.tokens, 0),
  605 | 		input: buildSummarizationInput(session, selection.shadowedSeqs)
  606 | 	};
  607 | }
  608 | /** Run the summarizer and frame its replacement checkpoint. */
  609 | async function summarizeCompaction(dependencies, prepared, agent, compactionId, sourceCommandId, assertStable, signal) {
  610 | 	let summaryResult;
  611 | 	for (;;) {
  612 | 		signal?.throwIfAborted();
  613 | 		try {
  614 | 			summaryResult = await dependencies.summarize(prepared.input, agent, signal);
  615 | 			break;
  616 | 		} catch (error) {
  617 | 			if (signal?.aborted === true) throw error;
  618 | 			assertStable(dependencies, agent.session, prepared);
  619 | 			if (!dependencies.recover(error, agent, prepared.shadowedSeqs, signal)) throw error;
  620 | 			prepared = prepareCompaction(dependencies, agent.session, validateSurfaceRegion(agent.session, prepared.start, prepared.end));
  621 | 		}
  622 | 	}
  623 | 	const checkpointMessage = createUserMessage({
  624 | 		content: frameSummary(summaryResult.summary),
  625 | 		source: compactCheckpointSource(compactionId, sourceCommandId)
  626 | 	});
  627 | 	const framedSummaryTokenCount = dependencies.meter.estimateMessage(checkpointMessage);
  628 | 	if (framedSummaryTokenCount >= prepared.shadowedRouteTokenCount) throw new Error(`summary is not smaller than the shadowed content (${framedSummaryTokenCount} estimated framed tokens >= ${prepared.shadowedRouteTokenCount})`);
  629 | 	return {
  630 | 		...prepared,
  631 | 		...summaryResult,
  632 | 		checkpointMessage
  633 | 	};
  634 | }
  635 | /** Reject a summary prepared against any earlier surface generation. */
  636 | function assertWholeSurfaceUnchanged(dependencies, session, prepared) {
  637 | 	if (!isDeepStrictEqual(dependencies.meter.measure(session).nodes, prepared.measurement.nodes)) throw new SurfaceChangedError("compaction: session surface changed during summarization");
  638 | }
  639 | /**
  640 | * Require only that the selected span remain the same present, contiguous,
  641 | * equally priced, balanced replacement target. Nodes added outside it remain
  642 | * visible and do not invalidate the summary.
  643 | */
  644 | function assertSelectedSpanStable(dependencies, session, prepared) {
  645 | 	let current;
  646 | 	try {
  647 | 		current = validateSurfaceRegion(session, prepared.start, prepared.end);
  648 | 	} catch (error) {
  649 | 		throw new SurfaceChangedError("compaction: the selected span is no longer a valid replacement target", { cause: error });
  650 | 	}
  651 | 	if (!isDeepStrictEqual([...current.shadowedSeqs], [...prepared.shadowedSeqs])) throw new SurfaceChangedError("compaction: the selected span changed during summarization");
  652 | 	if (!isDeepStrictEqual(dependencies.meter.measure(session).nodes.slice(current.startIdx, current.endIdx + 1), prepared.selectedNodes)) throw new SurfaceChangedError("compaction: the selected span was rewritten during summarization");
  653 | }
  654 | /** Append one completed summary record and replacement body without yielding. */
  655 | function commitCompactionBody(session, startEvent, summarized) {
  656 | 	const { start, end, shadowedSeqs, shadowedTokenCount, summary, provider, model, maxTokens, usage, checkpointMessage } = summarized;
  657 | 	const callRecord = summarized.llmStreamCall === true ? {
  658 | 		rawOutput: summarized.rawOutput,
  659 | 		llmStreamCall: true
  660 | 	} : summarized.rawOutput === void 0 ? {} : { rawOutput: summarized.rawOutput };
  661 | 	const summaryEvent = session.append("compaction/summary", {
  662 | 		compactionId: startEvent.data.compactionId,
  663 | 		...startEvent.data.sourceCommandId === void 0 ? {} : { sourceCommandId: startEvent.data.sourceCommandId },
  664 | 		summary,
  665 | 		...callRecord,
  666 | 		shadowedRange: {
  667 | 			start,
  668 | 			end
  669 | 		},
  670 | 		shadowedSeqs: [...shadowedSeqs],
  671 | 		shadowedTokenCount,
  672 | 		provider,
  673 | 		model,
  674 | 		...maxTokens === void 0 ? {} : { maxTokens },
  675 | 		...usage === void 0 ? {} : { usage }
  676 | 	});
  677 | 	session.append("user/message", checkpointMessage, {
  678 | 		surfaceOp: {
  679 | 			op: "replace",
  680 | 			startSeq: start,
  681 | 			endSeq: end
  682 | 		},
  683 | 		sourceEventSeqs: [
  684 | 			startEvent.seq,
  685 | 			summaryEvent.seq,
  686 | 			...shadowedSeqs
  687 | 		]
  688 | 	});
  689 | 	return {
  690 | 		compactionId: startEvent.data.compactionId,
  691 | 		...startEvent.data.sourceCommandId === void 0 ? {} : { sourceCommandId: startEvent.data.sourceCommandId },
  692 | 		startSeq: startEvent.seq,
  693 | 		summarySeq: summaryEvent.seq,
  694 | 		summary,
  695 | 		shadowedRange: {
  696 | 			start,
  697 | 			end
  698 | 		},
  699 | 		shadowedSeqs: [...shadowedSeqs],
  700 | 		shadowedTokenCount
  701 | 	};
  702 | }
  703 | /** Attach the successfully appended close event to a pending result. */
  704 | function completeCompaction(pending, endEvent) {
  705 | 	return {
  706 | 		...pending,
  707 | 		endSeq: endEvent.seq
  708 | 	};
  709 | }
  710 | /**
  711 | * Reconstruct the last routed request's cacheable prefix for the shadowed
  712 | * region: the system prompt held by the `system/message` at surface node 0,
  713 | * the header's tool schemas, then the region's own derived messages in surface
  714 | * order. The summarizer appends only the compaction instruction after this, so
  715 | * the call is a genuine prefix of the conversation and reuses the provider's
  716 | * KV cache. A surface without a system head, or whose head projects to no
  717 | * message, contributes no leading system message.
  718 | * @param session - session supplying the surface head, request header, and per-node projection.
  719 | * @param shadowedSeqs - the surface-node seqs, in order, being compacted.
  720 | * @returns the replayed conversation prefix to condense.
  721 | */
  722 | function buildSummarizationInput(session, shadowedSeqs) {
  723 | 	const header = session.requestHeader();
  724 | 	const head = systemHead(session, session.surface.nodes[0]);
  725 | 	const system = head === void 0 ? null : session.deriveEventMessage(head);
  726 | 	const regionMessages = shadowedSeqs.map((seq) => session.deriveEventMessage(session.eventAt(seq))).filter((message) => message !== null);
  727 | 	return {
  728 | 		...header?.tools === void 0 ? {} : { tools: header.tools },
  729 | 		messages: system === null ? regionMessages : [system, ...regionMessages]
  730 | 	};
  731 | }
  732 | /** Inspect open-turn, unmatched-compaction, and latest seed-boundary state independently. */
  733 | function inspectCompactionEntryState(session) {
  734 | 	let openTurn = null;
  735 | 	let openTurnStateKnown = false;
  736 | 	let unmatchedCompactionStart;
  737 | 	let compactionEntryStateKnown = false;
  738 | 	let latestEndSeedSeq;
  739 | 	for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
  740 | 		const event = session.eventAt(SessionSeq(seq));
  741 | 		if (latestEndSeedSeq === void 0 && event.type === "session/end-seed") latestEndSeedSeq = event.seq;
  742 | 		if (!compactionEntryStateKnown) {
  743 | 			if (event.type === "compaction/start") {
  744 | 				unmatchedCompactionStart = event;
  745 | 				compactionEntryStateKnown = true;
  746 | 			} else if (event.type === "compaction/end") compactionEntryStateKnown = true;
  747 | 		}
  748 | 		if (!openTurnStateKnown) {
  749 | 			if (event.type === "turn/start") {
  750 | 				openTurn = event.data.turn;
  751 | 				openTurnStateKnown = true;
  752 | 			} else if (event.type === "turn/end") openTurnStateKnown = true;
  753 | 		}
  754 | 		if (openTurnStateKnown && compactionEntryStateKnown && latestEndSeedSeq !== void 0) break;
  755 | 	}
  756 | 	return {
  757 | 		openTurn,
  758 | 		unmatchedCompactionStart,
  759 | 		latestEndSeedSeq
  760 | 	};
  761 | }
  762 | //#endregion
  763 | //#region lib/types/index.js
  764 | /**
  765 | * Basic replay-aware compaction backend.
  766 | *
  767 | * @module @deepseek-ai/dsh-compaction-basic
  768 | */
  769 | /** Detach a route that names both provider and model; any other value is no route. */
  770 | function completeRoute(route) {
  771 | 	if (route?.provider === void 0 || route.provider.length === 0 || route.model === void 0 || route.model.length === 0) return void 0;
  772 | 	return {
  773 | 		provider: route.provider,
  774 | 		model: route.model
  775 | 	};
  776 | }
  777 | /** Resolve the exact provider/model durably routed for the latest request. */
  778 | function routedTarget(session) {
  779 | 	return completeRoute(session.requestHeader()?.config);
  780 | }
  781 | /**
  782 | * Output tokens the routed request reserves, which the provider charges to the
  783 | * same window as the prompt. The effective envelope's own cap wins; otherwise
  784 | * the adapter's per-request default, which the adapter materializes when that
  785 | * envelope omits one. No declared cap means no reservation.
  786 | */
  787 | function reservedCompletionTokens(header, defaultMaxTokens) {
  788 | 	return header.config.maxTokens ?? defaultMaxTokens ?? 0;
  789 | }
  790 | /**
  791 | * Resolve the route that summarizes the conversation and selects its policy
  792 | * override. The route that last answered already accepted this history; the
  793 | * latest header may name a route whose only request overflowed.
  794 | * @param agent - supplies the latest header and the live fallback options.
  795 | * @param answered - route recorded on the latest assistant message; `null` before the first one.
  796 | * @returns the first complete route among `answered`, the latest header, and the agent options.
  797 | */
  798 | function conversationTarget(agent, answered) {
  799 | 	return completeRoute(answered ?? void 0) ?? routedTarget(agent.session) ?? completeRoute(agent.options);
  800 | }
  801 | const thresholdRatioSchema = z.number();
  802 | const headroomTokensSchema = z.number().step(1).min(0);
  803 | const retainRatioSchema = z.number();
  804 | const retainTokensSchema = z.number().step(1).min(0);
  805 | const summarizationProviderSchema = z.string();
  806 | const summarizationModelSchema = z.string();
  807 | const maxTokensSchema = z.number().step(1).min(1);
  808 | const compactionRetriesSchema = z.number().step(1).min(0);
  809 | const maxOverflowRetriesSchema = z.number().step(1).min(0);
  810 | const modelPolicy = z.object({
  811 | 	provider: z.string().required(),
  812 | 	model: z.string().required(),
  813 | 	thresholdRatio: thresholdRatioSchema,
  814 | 	headroomTokens: headroomTokensSchema,
  815 | 	retainRatio: retainRatioSchema,
  816 | 	retainTokens: retainTokensSchema,
  817 | 	summarizationProvider: summarizationProviderSchema,
  818 | 	summarizationModel: summarizationModelSchema,
  819 | 	maxTokens: maxTokensSchema,
  820 | 	compactionRetries: compactionRetriesSchema,
  821 | 	maxOverflowRetries: maxOverflowRetriesSchema
  822 | });
  823 | /**
  824 | * Dependency-light compaction backend using `ctx.tokenMeter` for pressure,
  825 | * retention, cited source events, and summary-convergence pricing.
  826 | *
  827 | * `summarize()` is the sole subclass customization hook; the replay and durable
  828 | * mutation strategy stays fixed so every pricing decision uses the singleton
  829 | * token meter.
  830 | */
  831 | var BasicCompactionEngine = class extends CompactionEngine {
  832 | 	static inject = [
  833 | 		"llm",
  834 | 		"tokenMeter",
  835 | 		"sessions",
  836 | 		"sessionProjections"
  837 | 	];
  838 | 	static Config = z.object({
  839 | 		thresholdRatio: thresholdRatioSchema,
  840 | 		headroomTokens: headroomTokensSchema,
  841 | 		retainRatio: retainRatioSchema,
  842 | 		retainTokens: retainTokensSchema,
  843 | 		summarizationProvider: summarizationProviderSchema,
  844 | 		summarizationModel: summarizationModelSchema,
  845 | 		maxTokens: maxTokensSchema,
  846 | 		compactionRetries: compactionRetriesSchema,
  847 | 		maxOverflowRetries: maxOverflowRetriesSchema,
  848 | 		modelPolicies: z.array(modelPolicy),
  849 | 		auto: z.boolean()
  850 | 	});
  851 | 	/** Resolved and validated compaction configuration. */
  852 | 	config;
  853 | 	warnedPressureConfigTargets = /* @__PURE__ */ new Set();
  854 | 	overflowRetries = /* @__PURE__ */ new WeakMap();
  855 | 	overflowAgents = /* @__PURE__ */ new WeakMap();
  856 | 	/** Registered at construction; `summarize()` awaits it, so no read precedes readiness. */
  857 | 	answeredRoute;
  858 | 	constructor(ctx, config = {}) {
  859 | 		super(ctx);
  860 | 		this.config = resolveConfig(config);
  861 | 		this.answeredRoute = this.ctx.sessionProjections.register(answeredRouteProjectionDefinition);
  862 | 		if (this.config.auto) this._registerAutomaticCompaction();
  863 | 	}
  864 | 	/** Fail plugin activation when the answered-route projection cannot register. */
  865 | 	async [Service.init]() {
  866 | 		await this.answeredRoute;
  867 | 	}
  868 | 	/**
  869 | 	* Register between-step pressure, model-switch pressure, and request-overflow
  870 | 	* recovery. Pre-step and overflow listeners dispatch through `compactIfNeeded`;
  871 | 	* model switches price the proposed header directly. All summaries use `summarize`.
  872 | 	*/
  873 | 	_registerAutomaticCompaction() {
  874 | 		const { ctx } = this;
  875 | 		const logResult = (result, trigger) => {
  876 | 			ctx.logger.info(`compaction (${trigger}): shadowed ${result.shadowedSeqs.length} surface nodes (seqs ${result.shadowedRange.start}-${result.shadowedRange.end}, ~${result.shadowedTokenCount} tokens)`);
  877 | 		};
  878 | 		ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
  879 | 			if (!signal.aborted) try {
  880 | 				const result = await this.compactIfNeeded(agent, "pressure", signal);
  881 | 				if (result !== null) logResult(result, "step pressure");
  882 | 			} catch (error) {
  883 | 				if (error instanceof TargetPressureConfigError) {
  884 | 					if (this.warnedPressureConfigTargets.has(error.targetKey)) return next();
  885 | 					this.warnedPressureConfigTargets.add(error.targetKey);
  886 | 				}
  887 | 				const message = error instanceof Error ? error.message : String(error);
  888 | 				ctx.logger.warn(`step compaction failed: ${message}; continuing the turn`);
  889 | 			}
  890 | 			return next();
  891 | 		});
  892 | 		ctx.on("agent/status", ({ agent, status }) => {
  893 | 			if (status === "idle") this.overflowRetries.delete(agent);
  894 | 		});
  895 | 		ctx.on("agent/request", async ({ agent, signal }, next) => {
  896 | 			const config = await next();
  897 | 			const previous = agent.session.requestHeader();
  898 | 			if (signal.aborted || previous === void 0 || config.provider === "" || config.model === "" || previous.config.provider === config.provider && previous.config.model === config.model) return config;
  899 | 			try {
  900 | 				const header = {
  901 | 					...previous,
  902 | 					config
  903 | 				};
  904 | 				const result = await this.compactPressure(agent, header, signal, true);
  905 | 				if (result !== null) logResult(result, "model switch");
  906 | 			} catch (error) {
  907 | 				signal.throwIfAborted();
  908 | 				const message = error instanceof Error ? error.message : String(error);
  909 | 				throw new LlmError(`Cannot switch to ${config.provider}/${config.model}: context compaction failed: ${message}. The previous request model is preserved; retry or select a model with a larger context window.`, "MODEL_SWITCH_COMPACTION_FAILED", { cause: error });
  910 | 			}
  911 | 			return config;
  912 | 		}, { prepend: true });
  913 | 		ctx.on("session/event", (session, event) => {
  914 | 			if (event.type !== "assistant/message") return;
  915 | 			const agent = this.overflowAgents.get(session);
  916 | 			if (agent !== void 0) this.overflowRetries.delete(agent);
  917 | 		});
  918 | 		ctx.on("agent/request-error", async ({ agent, failure, signal }, next) => {
  919 | 			if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next();
  920 | 			this.overflowAgents.set(agent.session, agent);
  921 | 			const target = routedTarget(agent.session);
  922 | 			if (target === void 0) return next();
  923 | 			const policy = resolveTargetPolicy(this.config, target);
  924 | 			const retries = this.overflowRetries.get(agent) ?? 0;
  925 | 			if (retries >= policy.maxOverflowRetries) return next();
  926 | 			const generation = agent.session.surface.replaceGeneration;
  927 | 			let result;
  928 | 			try {
  929 | 				result = await this.compactIfNeeded(agent, "context-overflow", signal);
  930 | 			} catch (recoveryError) {
  931 | 				const message = recoveryError instanceof Error ? recoveryError.message : String(recoveryError);
  932 | 				if (!signal.aborted && agent.session.surface.replaceGeneration > generation) {
  933 | 					ctx.logger.warn(`context-overflow compaction failed after durable surface progress: ${message}; retrying from the replacement surface`);
  934 | 					this.overflowRetries.set(agent, retries + 1);
  935 | 					return { kind: "retry" };
  936 | 				}
  937 | 				ctx.logger.warn(`context-overflow compaction failed: ${message}; ${signal.aborted ? "cancellation prevents retry" : "preserving the original request error"}`);
  938 | 				return next();
  939 | 			}
  940 | 			if (signal.aborted || agent.session.surface.replaceGeneration <= generation) return next();
  941 | 			if (result !== null) logResult(result, "context overflow recovery");
  942 | 			this.overflowRetries.set(agent, retries + 1);
  943 | 			return { kind: "retry" };
  944 | 		});
  945 | 	}
  946 | 	/**
  947 | 	* Summarize the replayed conversation region through a direct one-shot
  948 | 	* `ctx.llm.stream()` call whose prefix reuses the conversation's own system
  949 | 	* prompt, tools, and messages so the provider's KV cache is not invalidated.
  950 | 	* Without a configured summary target the call goes to the route recorded
  951 | 	* on the latest assistant message, then the latest request header, then the
  952 | 	* agent options. A model selected for a later request is not used.
  953 | 	* Override this sole hook for a template or remote summarizer.
  954 | 	* @param input - replayed conversation prefix (system, tools, and leading messages) to condense.
  955 | 	* @param agent - supplies the session history, fallback model, and session id.
  956 | 	* @param signal - optional cancellation forwarded to the adapter.
  957 | 	* @returns safe text summary blocks and the exact auxiliary call envelope and output.
  958 | 	*/
  959 | 	async summarize(input, agent, signal) {
  960 | 		const target = conversationTarget(agent, (await this.answeredRoute).stateOf(agent.session));
  961 | 		const config = target === void 0 ? this.config : resolveTargetPolicy(this.config, target);
  962 | 		return summarizeWithLlm(this.ctx, config, input, agent, target, signal);
  963 | 	}
  964 | 	/**
  965 | 	* Compact for replayed step-boundary pressure or one provider-confirmed context
  966 | 	* overflow. Both triggers price the latest durable routed request envelope;
  967 | 	* overflow bypasses the normal threshold and retained-tail policy so it can
  968 | 	* force one useful balanced reduction.
  969 | 	* @param agent - agent whose latest durable routed request is measured.
  970 | 	* @param trigger - normal step-boundary pressure or context-overflow recovery.
  971 | 	* @param signal - live turn cancellation signal forwarded to summarization.
  972 | 	* @returns the latest summary compaction result, or `null` when no summary ran.
  973 | 	*/
  974 | 	async compactIfNeeded(agent, trigger, signal) {
  975 | 		const header = agent.session.requestHeader();
  976 | 		if (header === void 0 || routedTarget(agent.session) === void 0) return null;
  977 | 		switch (trigger) {
  978 | 			case "pressure": return this.compactPressure(agent, header, signal, false);
  979 | 			case "context-overflow": {
  980 | 				this.ctx.get("toolResultPruner")?.pruneSession(agent.session);
  981 | 				const measurement = this.ctx.tokenMeter.measure(agent.session);
  982 | 				const range = selectCompactableRange(agent.session, measurement, 0);
  983 | 				if (range === null) return null;
  984 | 				return this.compactRegion(range.start, range.end, agent, signal);
  985 | 			}
  986 | 			/* v8 ignore next -- closed-union exhaustiveness guard */
  987 | 			default: assertNever(trigger, "compaction trigger");
  988 | 		}
  989 | 	}
  990 | 	/** Price the proposed header; switch checks require history below its threshold. */
  991 | 	async compactPressure(agent, header, signal, requireBelowThreshold) {
  992 | 		const target = header.config;
  993 | 		const policy = resolveTargetPolicy(this.config, target);
  994 | 		const meter = this.ctx.tokenMeter;
  995 | 		let measurement = meter.measure(agent.session, header);
  996 | 		const prune = this.ctx.get("toolResultPruner");
  997 | 		const info = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal);
  998 | 		assertNoActiveCompaction(agent.session, "automatic pressure compaction");
  999 | 		const targetKey = `${target.provider}/${target.model}`;
 1000 | 		if (info.context === void 0) throw new TargetPressureConfigError(targetKey, `compaction-basic: no context capacity for ${targetKey}; configure contextWindow on that adapter model`);
 1001 | 		const spec = resolveCompactSpec(policy, info.context.contextWindow, reservedCompletionTokens(header, info.defaultMaxTokens));
 1002 | 		if (measurement.totalTokens < spec.thresholdTokens) return null;
 1003 | 		if (prune !== void 0) {
 1004 | 			prune.pruneSession(agent.session);
 1005 | 			measurement = meter.measure(agent.session, header);
 1006 | 		}
 1007 | 		if (measurement.totalTokens < spec.thresholdTokens) return null;
 1008 | 		let result = null;
 1009 | 		for (let attempt = 0; attempt <= spec.compactionRetries; attempt += 1) {
 1010 | 			const range = selectCompactableRange(agent.session, measurement, spec.retainTokens);
 1011 | 			if (range === null) {
 1012 | 				if (result === null && !requireBelowThreshold) return null;
 1013 | 				throw new Error(`no safe compaction range can reduce context below threshold (${measurement.totalTokens} estimated tokens >= threshold ${spec.thresholdTokens})`);
 1014 | 			}
 1015 | 			result = await this.compactRegion(range.start, range.end, agent, signal);
 1016 | 			measurement = meter.measure(agent.session, header);
 1017 | 			if (measurement.totalTokens < spec.thresholdTokens) return result;
 1018 | 		}
 1019 | 		throw new Error(`compaction still above threshold after ${spec.compactionRetries + 1} compaction attempts (${measurement.totalTokens} estimated tokens >= threshold ${spec.thresholdTokens})`);
 1020 | 	}
 1021 | 	/**
 1022 | 	* Compact one inclusive positional range from the agent-owned surface using
 1023 | 	* the effective token meter for all retention and shrink pricing.
 1024 | 	* @param start - inclusive first surface-node seq.
 1025 | 	* @param end - inclusive last surface-node seq.
 1026 | 	* @param agent - owner of the target session, used by the summarizer.
 1027 | 	* @param signal - optional summarization cancellation signal.
 1028 | 	* @returns the successful durable compaction result.
 1029 | 	*/
 1030 | 	async compactRegion(start, end, agent, signal) {
 1031 | 		return compactSurfaceRegion(this.regionDependencies(), agent.session, start, end, agent, {
 1032 | 			owner: "current-turn",
 1033 | 			stability: "whole-surface"
 1034 | 		}, signal);
 1035 | 	}
 1036 | 	/**
 1037 | 	* Force one useful idle-session compaction below the pressure threshold, and
 1038 | 	* resolve only after its standalone marker pair is durably checkpointed.
 1039 | 	* @param agent - idle agent whose next-turn admission this call reserves.
 1040 | 	* @param signal - cancellation scoped to this compaction request.
 1041 | 	* @param sourceCommandId - initiating command identity for presentation correlation.
 1042 | 	* @returns the committed result, or `null` when no safe useful range exists.
 1043 | 	*/
 1044 | 	compactNow(agent, signal, sourceCommandId) {
 1045 | 		signal.throwIfAborted();
 1046 | 		try {
 1047 | 			return agent.runMaintenance(async (agentSignal) => {
 1048 | 				const operationSignal = AbortSignal.any([agentSignal, signal]);
 1049 | 				try {
 1050 | 					operationSignal.throwIfAborted();
 1051 | 					const range = selectCompactableRange(agent.session, this.ctx.tokenMeter.measure(agent.session), 0);
 1052 | 					if (range === null) return null;
 1053 | 					return await compactSurfaceRegion(this.regionDependencies(), agent.session, range.start, range.end, agent, {
 1054 | 						owner: null,
 1055 | 						stability: "selected-span",
 1056 | 						...sourceCommandId === void 0 ? {} : { sourceCommandId },
 1057 | 						flush: async () => {
 1058 | 							await this.ctx.sessions.flush(agent.session);
 1059 | 						}
 1060 | 					}, operationSignal);
 1061 | 				} catch (error) {
 1062 | 					if (agentSignal.aborted && operationSignal.reason === agentSignal.reason) throw new ManualCompactionError("cancelled", "manual compaction was cancelled", { cause: error });
 1063 | 					operationSignal.throwIfAborted();
 1064 | 					throw error;
 1065 | 				}
 1066 | 			});
 1067 | 		} catch (error) {
 1068 | 			throw new ManualCompactionError("busy", "manual compaction requires an idle agent with no waking queued work", { cause: error });
 1069 | 		}
 1070 | 	}
 1071 | 	/** Bind the effective token meter and dynamically dispatched summarizer hook. */
 1072 | 	regionDependencies() {
 1073 | 		return {
 1074 | 			meter: this.ctx.tokenMeter,
 1075 | 			summarize: (input, owner, abort) => this.summarize(input, owner, abort),
 1076 | 			recover: (error, agent, sourceEventSeqs, signal) => this.ctx.waterfall("compaction/summary-error", {
 1077 | 				session: agent.session,
 1078 | 				sourceEventSeqs,
 1079 | 				error,
 1080 | 				...signal === void 0 ? {} : { signal }
 1081 | 			}, () => false)
 1082 | 		};
 1083 | 	}
 1084 | };
 1085 | //#endregion
 1086 | export { BasicCompactionEngine, BasicCompactionEngine as default };
 1087 | 