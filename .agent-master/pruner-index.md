    1 | import { Service } from "@deepseek-ai/cordis";
    2 | import z from "@deepseek-ai/schemastery";
    3 | import { freezeMessage } from "@deepseek-ai/dsh-llm";
    4 | import { deepFreeze } from "@deepseek-ai/dsh-util-values";
    5 | //#region lib/types/config.js
    6 | /** Configuration resolution for deterministic tool-result pruning. */
    7 | /** Fixed marker substituted for every removed middle span. */
    8 | const PRUNE_MARKER = "\n\n[... tool result middle pruned ...]\n\n";
    9 | /** Low-friction defaults for coding-agent tool output. */
   10 | const DEFAULTS = deepFreeze({
   11 | 	thresholdChars: 8192,
   12 | 	headChars: 4096,
   13 | 	tailChars: 1024
   14 | });
   15 | const CONFIG_KEYS = new Set([
   16 | 	"thresholdChars",
   17 | 	"headChars",
   18 | 	"tailChars"
   19 | ]);
   20 | /**
   21 | * Count Unicode code points without splitting surrogate pairs.
   22 | * @param text - text to measure.
   23 | * @returns the Unicode code-point count.
   24 | */
   25 | function codePointLength(text) {
   26 | 	return Array.from(text).length;
   27 | }
   28 | /**
   29 | * Resolve and validate pruning budgets.
   30 | * @param config - raw plugin configuration.
   31 | * @returns a detached deeply immutable configuration.
   32 | */
   33 | function resolveConfig(config = {}) {
   34 | 	for (const key of Object.keys(config)) if (!CONFIG_KEYS.has(key)) throw new Error(`ToolResultPruneConfig: unknown key "${key}" (allowed: thresholdChars, headChars, tailChars)`);
   35 | 	const resolved = {
   36 | 		thresholdChars: config.thresholdChars ?? DEFAULTS.thresholdChars,
   37 | 		headChars: config.headChars ?? DEFAULTS.headChars,
   38 | 		tailChars: config.tailChars ?? DEFAULTS.tailChars
   39 | 	};
   40 | 	assertPositiveInteger("thresholdChars", resolved.thresholdChars);
   41 | 	assertNonNegativeInteger("headChars", resolved.headChars);
   42 | 	assertNonNegativeInteger("tailChars", resolved.tailChars);
   43 | 	const emittedChars = resolved.headChars + codePointLength(PRUNE_MARKER) + resolved.tailChars;
   44 | 	if (emittedChars > resolved.thresholdChars) throw new Error(`ToolResultPruneConfig: headChars + marker + tailChars (${emittedChars}) must be at most thresholdChars (${resolved.thresholdChars})`);
   45 | 	return deepFreeze(structuredClone(resolved));
   46 | }
   47 | function assertPositiveInteger(name, value) {
   48 | 	if (!Number.isInteger(value) || value <= 0) throw new Error(`ToolResultPruneConfig: ${name} (${value}) must be a positive integer`);
   49 | }
   50 | function assertNonNegativeInteger(name, value) {
   51 | 	if (!Number.isInteger(value) || value < 0) throw new Error(`ToolResultPruneConfig: ${name} (${value}) must be a non-negative integer`);
   52 | }
   53 | //#endregion
   54 | //#region lib/types/index.js
   55 | /**
   56 | * Replay-safe, model-free tool-result pruning service.
   57 | *
   58 | * @module @deepseek-ai/dsh-compaction-tool-result-pruner
   59 | */
   60 | /** Deterministic head/middle/tail pruning for current tool-result surface nodes. */
   61 | var ToolResultPruner = class extends Service {
   62 | 	static inject = ["tokenMeter"];
   63 | 	static Config = z.object({
   64 | 		thresholdChars: z.number().step(1).min(1).default(DEFAULTS.thresholdChars),
   65 | 		headChars: z.number().step(1).min(0).default(DEFAULTS.headChars),
   66 | 		tailChars: z.number().step(1).min(0).default(DEFAULTS.tailChars)
   67 | 	});
   68 | 	/** Resolved and immutable character budgets. */
   69 | 	config;
   70 | 	constructor(ctx, config = {}) {
   71 | 		super(ctx, "toolResultPruner");
   72 | 		this.config = resolveConfig(config);
   73 | 	}
   74 | 	/**
   75 | 	* Measure text content in Unicode code points; non-text blocks cost zero.
   76 | 	* @param blocks - tool-result content to measure.
   77 | 	* @returns total Unicode code points across text blocks.
   78 | 	*/
   79 | 	measureContent(blocks) {
   80 | 		let chars = 0;
   81 | 		for (const block of blocks) if (block.type === "text") chars += codePointLength(block.text);
   82 | 		return chars;
   83 | 	}
   84 | 	/**
   85 | 	* Replace an over-budget text middle while retaining rich-block order.
   86 | 	* Text slicing is by Unicode code point, not UTF-16 code unit, so a retained
   87 | 	* boundary cannot split a surrogate pair. Grapheme clusters may still split.
   88 | 	* @param blocks - original tool-result content.
   89 | 	* @returns pruned content, or `null` when the text is within budget.
   90 | 	*/
   91 | 	pruneContent(blocks) {
   92 | 		const totalChars = this.measureContent(blocks);
   93 | 		if (totalChars <= this.config.thresholdChars) return null;
   94 | 		const removedStart = this.config.headChars;
   95 | 		const removedEnd = totalChars - this.config.tailChars;
   96 | 		const pruned = [];
   97 | 		let consumed = 0;
   98 | 		let markerInserted = false;
   99 | 		for (const block of blocks) {
  100 | 			if (block.type !== "text") {
  101 | 				pruned.push(block);
  102 | 				continue;
  103 | 			}
  104 | 			const points = Array.from(block.text);
  105 | 			const blockStart = consumed;
  106 | 			const blockEnd = blockStart + points.length;
  107 | 			const headEnd = Math.min(points.length, Math.max(0, removedStart - blockStart));
  108 | 			const tailStart = Math.min(points.length, Math.max(0, removedEnd - blockStart));
  109 | 			const marker = blockStart < removedEnd && blockEnd > removedStart && !markerInserted ? PRUNE_MARKER : "";
  110 | 			if (marker.length > 0) markerInserted = true;
  111 | 			const text = points.slice(0, headEnd).join("") + marker + points.slice(tailStart).join("");
  112 | 			if (text.length > 0) pruned.push({
  113 | 				...block,
  114 | 				text
  115 | 			});
  116 | 			consumed = blockEnd;
  117 | 		}
  118 | 		/* v8 ignore next -- totalChars > threshold and valid budgets guarantee a removed text span. */
  119 | 		if (!markerInserted) throw new Error("tool-result prune: failed to locate the removed text span");
  120 | 		const charsAfter = this.measureContent(pruned);
  121 | 		/* v8 ignore next -- config validation fixes the emitted head + marker + tail budget. */
  122 | 		if (charsAfter > this.config.thresholdChars || charsAfter >= totalChars) throw new Error("tool-result prune: replacement must be smaller and within threshold");
  123 | 		return pruned;
  124 | 	}
  125 | 	/**
  126 | 	* Prune every over-budget tool result from one stable current-surface snapshot.
  127 | 	* Each replacement preserves the complete event data except for `content`,
  128 | 	* cites the shadowed node so replay can recover the replacement input, and is
  129 | 	* immediately preceded by a `compaction/prune` shadow-price event pricing the
  130 | 	* shadowed node through the injected token meter, so pure consumers can
  131 | 	* subtract it without per-node state.
  132 | 	* @param session - session whose current surface is rewritten.
  133 | 	* @returns landed replacements and aggregate Unicode-code-point savings.
  134 | 	* @throws when the session rejects a replacement; replacements committed
  135 | 	* earlier in the pass remain durable.
  136 | 	*/
  137 | 	pruneSession(session) {
  138 | 		const candidates = [];
  139 | 		for (const seq of [...session.surface.nodes]) {
  140 | 			const event = session.eventAt(seq);
  141 | 			/* v8 ignore next -- surface seqs are validated contiguous log references. */
  142 | 			if (event?.type === "tool/result") candidates.push({
  143 | 				seq,
  144 | 				event
  145 | 			});
  146 | 		}
  147 | 		const pruned = [];
  148 | 		let charsRemoved = 0;
  149 | 		for (const { seq, event } of candidates) {
  150 | 			const original = session.deriveEventMessage(event);
  151 | 			const content = this.pruneContent(original.content);
  152 | 			if (content === null) continue;
  153 | 			const charsBefore = this.measureContent(original.content);
  154 | 			const charsAfter = this.measureContent(content);
  155 | 			const message = freezeMessage({
  156 | 				...original,
  157 | 				content
  158 | 			});
  159 | 			session.append("compaction/prune", {
  160 | 				shadowedRange: {
  161 | 					start: seq,
  162 | 					end: seq
  163 | 				},
  164 | 				shadowedSeqs: [seq],
  165 | 				shadowedTokenCount: this.ctx.tokenMeter.estimateMessage(original)
  166 | 			});
  167 | 			const replacement = session.append("tool/result", {
  168 | 				...event.data,
  169 | 				message
  170 | 			}, {
  171 | 				surfaceOp: {
  172 | 					op: "replace",
  173 | 					startSeq: seq,
  174 | 					endSeq: seq
  175 | 				},
  176 | 				sourceEventSeqs: [seq]
  177 | 			});
  178 | 			pruned.push({
  179 | 				originalSeq: seq,
  180 | 				replacementSeq: replacement.seq,
  181 | 				callId: event.data.message.source.callId,
  182 | 				charsBefore,
  183 | 				charsAfter
  184 | 			});
  185 | 			charsRemoved += charsBefore - charsAfter;
  186 | 		}
  187 | 		return {
  188 | 			pruned,
  189 | 			charsRemoved
  190 | 		};
  191 | 	}
  192 | };
  193 | //#endregion
  194 | export { DEFAULTS, PRUNE_MARKER, ToolResultPruner, ToolResultPruner as default, codePointLength, resolveConfig };
  195 | 