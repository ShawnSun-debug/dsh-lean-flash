    1 | import { Service } from "@deepseek-ai/cordis";
    2 | import { randomUUID } from "node:crypto";
    3 | import z from "@deepseek-ai/schemastery";
    4 | import { brandString } from "@deepseek-ai/dsh-brand";
    5 | import { AgentModel, agentEvents, assembleContextFor, modelSelectionProjectionDefinition } from "@deepseek-ai/dsh-agent";
    6 | import { AssistantStreamAccumulator, BlockAssembler, LlmError, createAssistantMessage, createDeveloperMessage, createUserMessage, errorChain, markAgentLoopRequest } from "@deepseek-ai/dsh-llm";
    7 | import { SessionLogOffset, SessionPreparation, ToolCallRecovery, canonicalHeader, headerEquals, interruptedTurnClosers, isReplacementSurfaceEvent } from "@deepseek-ai/dsh-session";
    8 | import { SessionPersistenceNotFoundError } from "@deepseek-ai/dsh-session-persistence";
    9 | import { assertNever, deepEqualJson, deepFreeze } from "@deepseek-ai/dsh-util-values";
   10 | import { createScope } from "@deepseek-ai/dsh-scope";
   11 | import { renderContextSections } from "@deepseek-ai/dsh-system-prompt";
   12 | import { ToolActivationError, ToolBatchExecutionError } from "@deepseek-ai/dsh-tools";
   13 | import { z as z$1 } from "zod";
   14 | //#region lib/types/inbox.js
   15 | /**
   16 | * Driver-owned durable agent inbox projection and command facade.
   17 | *
   18 | * @module @deepseek-ai/dsh-agent-loop/inbox
   19 | */
   20 | /** Wire validation for pending agent input reconstructed from durable inbox splices. */
   21 | const inboxProjectionSchema = z$1.object({
   22 | 	"next-turn": z$1.array(z$1.custom()).readonly(),
   23 | 	"next-step": z$1.array(z$1.custom()).readonly()
   24 | }).readonly();
   25 | /** Standard fold that reconstructs pending input and rejects invalid durable splice history. */
   26 | const inboxProjectionDefinition = {
   27 | 	key: "inbox",
   28 | 	stateSchema: inboxProjectionSchema,
   29 | 	init: () => ({
   30 | 		"next-turn": [],
   31 | 		"next-step": []
   32 | 	}),
   33 | 	apply(state, event) {
   34 | 		if (event.type !== "agent/inbox/spliced") return state;
   35 | 		const splice = event.data;
   36 | 		try {
   37 | 			const inbox = state[splice.target];
   38 | 			const removedCount = splice.removedCount ?? 0;
   39 | 			if (!Number.isSafeInteger(splice.start) || splice.start < 0 || splice.start > inbox.length || !Number.isSafeInteger(removedCount) || removedCount < 0 || splice.start + removedCount > inbox.length) throw new Error("invalid inbox splice");
   40 | 			const next = inbox.toSpliced(splice.start, removedCount, ...splice.inserted);
   41 | 			const ids = /* @__PURE__ */ new Set();
   42 | 			for (const message of splice.target === "next-turn" ? [...next, ...state["next-step"]] : [...state["next-turn"], ...next]) {
   43 | 				if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
   44 | 				ids.add(message.id);
   45 | 			}
   46 | 			return splice.target === "next-turn" ? {
   47 | 				"next-turn": next,
   48 | 				"next-step": state["next-step"]
   49 | 			} : {
   50 | 				"next-turn": state["next-turn"],
   51 | 				"next-step": next
   52 | 			};
   53 | 		} catch (error) {
   54 | 			throw new Error(`invalid persisted inbox splice at session seq ${event.seq}`, { cause: error });
   55 | 		}
   56 | 	},
   57 | 	wire: {
   58 | 		viewSchema: inboxProjectionSchema,
   59 | 		view: (state) => state
   60 | 	},
   61 | 	stateVersion: 1
   62 | };
   63 | /**
   64 | * Driver-owned durable Inbox implementation used by ReactLoopAgent and focused
   65 | * provider tests.
   66 | * @param readState - reader for the live Inbox projection state.
   67 | * @param session - session whose durable events store pending input.
   68 | * @param dispatch - agent-scoped notifications for Inbox lifecycle events.
   69 | */
   70 | var ReactLoopInbox = class {
   71 | 	readState;
   72 | 	session;
   73 | 	dispatch;
   74 | 	constructor(readState, session, dispatch) {
   75 | 		this.readState = readState;
   76 | 		this.session = session;
   77 | 		this.dispatch = dispatch;
   78 | 	}
   79 | 	/** Prompts awaiting individual turns. */
   80 | 	get nextTurn() {
   81 | 		return this.readState()["next-turn"];
   82 | 	}
   83 | 	/** Input awaiting the next step boundary. */
   84 | 	get nextStep() {
   85 | 		return this.readState()["next-step"];
   86 | 	}
   87 | 	/** Whether either pending-message list contains work. */
   88 | 	get hasPending() {
   89 | 		const state = this.readState();
   90 | 		return state["next-turn"].length > 0 || state["next-step"].length > 0;
   91 | 	}
   92 | 	/** Durably cancel all pending input, clearing next-step before next-turn. */
   93 | 	clear() {
   94 | 		this.splice("next-step", 0, this.nextStep.length, []);
   95 | 		this.splice("next-turn", 0, this.nextTurn.length, []);
   96 | 	}
   97 | 	/**
   98 | 	* Remove and return the complete batch proposed for one step.
   99 | 	* @param target - whether this boundary also consumes one queued turn.
  100 | 	* @param turn - turn that will own the claimed batch.
  101 | 	* @returns next-step input followed by the queued turn, when requested.
  102 | 	*/
  103 | 	claim(target, turn) {
  104 | 		const claimed = this.mutate("next-step", 0, this.nextStep.length, [], false);
  105 | 		if (target === "next-turn") claimed.push(...this.mutate("next-turn", 0, 1, [], false));
  106 | 		for (const message of claimed) this.dispatch.emit("agent/inbox/claimed", {
  107 | 			message,
  108 | 			turn
  109 | 		});
  110 | 		return claimed;
  111 | 	}
  112 | 	/**
  113 | 	* Append one message to a pending list.
  114 | 	* @param target - pending list to extend.
  115 | 	* @param message - message to append.
  116 | 	*/
  117 | 	append(target, message) {
  118 | 		this.splice(target, this.readState()[target].length, 0, [message]);
  119 | 	}
  120 | 	/**
  121 | 	* Prepend one message to a pending list.
  122 | 	* @param target - pending list to extend.
  123 | 	* @param message - message to prepend.
  124 | 	*/
  125 | 	prepend(target, message) {
  126 | 		this.splice(target, 0, 0, [message]);
  127 | 	}
  128 | 	/**
  129 | 	* Replace one pending message in place.
  130 | 	* @param messageId - identity of the pending message to replace.
  131 | 	* @param newMessage - replacement message.
  132 | 	* @returns whether the message was still pending.
  133 | 	*/
  134 | 	replace(messageId, newMessage) {
  135 | 		const location = this.locate(messageId);
  136 | 		if (location === void 0) return false;
  137 | 		this.splice(location.target, location.index, 1, [newMessage]);
  138 | 		return true;
  139 | 	}
  140 | 	/**
  141 | 	* Remove one pending message.
  142 | 	* @param messageId - identity of the pending message to remove.
  143 | 	* @returns whether the message was still pending.
  144 | 	*/
  145 | 	remove(messageId) {
  146 | 		const location = this.locate(messageId);
  147 | 		if (location === void 0) return false;
  148 | 		this.splice(location.target, location.index, 1, []);
  149 | 		return true;
  150 | 	}
  151 | 	/**
  152 | 	* Apply standard splice semantics and durably record the normalized result.
  153 | 	* @param target - pending list to mutate.
  154 | 	* @param start - splice position.
  155 | 	* @param deleteCount - maximum number of messages to remove.
  156 | 	* @param inserted - messages to insert at the resolved position.
  157 | 	* @returns messages removed by the splice.
  158 | 	*/
  159 | 	splice(target, start, deleteCount, inserted) {
  160 | 		return this.mutate(target, start, deleteCount, inserted, true);
  161 | 	}
  162 | 	/** Locate one pending identity across both owned lists. */
  163 | 	locate(messageId) {
  164 | 		const state = this.readState();
  165 | 		for (const target of ["next-turn", "next-step"]) {
  166 | 			const index = state[target].findIndex((message) => message.id === messageId);
  167 | 			if (index >= 0) return {
  168 | 				target,
  169 | 				index
  170 | 			};
  171 | 		}
  172 | 	}
  173 | 	/** Commit one normalized mutation and publish its live events. */
  174 | 	mutate(target, start, deleteCount, inserted, discardRemoved) {
  175 | 		const state = this.readState();
  176 | 		const inbox = state[target];
  177 | 		const truncatedStart = Math.trunc(start);
  178 | 		const offset = Number.isNaN(truncatedStart) ? 0 : truncatedStart;
  179 | 		const actualStart = offset < 0 ? Math.max(inbox.length + offset, 0) : Math.min(offset, inbox.length);
  180 | 		const truncatedDeleteCount = Math.trunc(deleteCount);
  181 | 		const actualDeleteCount = Math.min(Math.max(Number.isNaN(truncatedDeleteCount) ? 0 : truncatedDeleteCount, 0), inbox.length - actualStart);
  182 | 		if (actualDeleteCount === 0 && inserted.length === 0) return [];
  183 | 		const candidate = inbox.toSpliced(actualStart, actualDeleteCount, ...inserted);
  184 | 		const ids = /* @__PURE__ */ new Set();
  185 | 		for (const message of target === "next-turn" ? [...candidate, ...state["next-step"]] : [...state["next-turn"], ...candidate]) {
  186 | 			if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
  187 | 			ids.add(message.id);
  188 | 		}
  189 | 		const outcome = discardRemoved && actualDeleteCount > 0 ? "canceled" : void 0;
  190 | 		const splice = {
  191 | 			target,
  192 | 			start: actualStart,
  193 | 			...actualDeleteCount === 0 ? {} : { removedCount: actualDeleteCount },
  194 | 			inserted,
  195 | 			...outcome === void 0 ? {} : { outcome }
  196 | 		};
  197 | 		const removed = inbox.slice(actualStart, actualStart + actualDeleteCount);
  198 | 		const event = this.session.append("agent/inbox/spliced", splice);
  199 | 		if (discardRemoved) for (const message of removed) this.dispatch.emit("agent/inbox/discarded", { message });
  200 | 		for (const message of event.data.inserted) this.dispatch.emit("agent/inbox/inserted", { message });
  201 | 		return removed;
  202 | 	}
  203 | };
  204 | //#endregion
  205 | //#region lib/types/runtime-context.js
  206 | /**
  207 | * Durable admission state for the dynamic runtime-context snapshot.
  208 | * @module @deepseek-ai/dsh-agent-loop/runtime-context
  209 | */
  210 | const SOURCE = "runtime-context";
  211 | const CLEARED = "<system-reminder>\nCurrent runtime context: none. Earlier runtime-context snapshots no longer apply.\n</system-reminder>";
  212 | function isOwned(message) {
  213 | 	return message.source.kind === SOURCE;
  214 | }
  215 | /** Older runtime-context messages may omit the structured snapshot contributions. */
  216 | function sectionsOf(message) {
  217 | 	return message.source.kind === SOURCE && message.source.form === "snapshot" ? message.source.sections : void 0;
  218 | }
  219 | /** Committed events from the newest backward; the restore scans stop at the first match. */
  220 | function eventsNewestFirst(session) {
  221 | 	return session.snapshotEvents().toReversed();
  222 | }
  223 | /** Tracks the last retained runtime-context snapshot without owning its commit. */
  224 | var RuntimeContextProjection = class {
  225 | 	/** `undefined` means no snapshot ever existed; `null` means none is retained. */
  226 | 	retained;
  227 | 	/**
  228 | 	* Restore projection state once, then follow authoritative session events.
  229 | 	* @param ctx - agent-scoped event context.
  230 | 	* @param session - session receiving projected messages.
  231 | 	*/
  232 | 	constructor(ctx, session) {
  233 | 		const surface = new Set(session.surface.nodes);
  234 | 		for (const event of eventsNewestFirst(session)) {
  235 | 			if (event.type !== "user/message" || !isOwned(event.data)) continue;
  236 | 			this.retained ??= null;
  237 | 			if (surface.has(event.seq)) {
  238 | 				this.retained = {
  239 | 					seq: event.seq,
  240 | 					sections: sectionsOf(event.data)
  241 | 				};
  242 | 				break;
  243 | 			}
  244 | 		}
  245 | 		ctx.on("session/event", (subject, event) => {
  246 | 			if (subject !== session) return;
  247 | 			if (event.type === "user/message" && isOwned(event.data)) this.retained = {
  248 | 				seq: event.seq,
  249 | 				sections: sectionsOf(event.data)
  250 | 			};
  251 | 			else if (this.retained && isReplacementSurfaceEvent(event) && event.sourceEventSeqs?.includes(this.retained.seq) === true) this.retained = null;
  252 | 		});
  253 | 	}
  254 | 	/**
  255 | 	* Create an uncommitted reminder only when the retained value differs.
  256 | 	* The first snapshot omits supersession; later snapshots also override facts
  257 | 	* retained in compaction summaries. Proposals do not advance committed state.
  258 | 	* @param sections - named contributions that formed the current snapshot.
  259 | 	* @returns a candidate user message, or `undefined` when no update is needed.
  260 | 	*/
  261 | 	project(sections) {
  262 | 		const previous = this.retained?.sections;
  263 | 		if (this.retained === void 0 && sections.length === 0) return;
  264 | 		if (previous !== void 0 && deepEqualJson(previous, sections)) return;
  265 | 		const intro = this.retained === void 0 ? "The following information describes your current session:" : "The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.";
  266 | 		const body = sections.map((section) => section.text).join("\n\n").replace(/<\/system-reminder\s*>/gi, (tag) => `<\\${tag.slice(1)}`);
  267 | 		return createUserMessage({
  268 | 			content: [{
  269 | 				type: "text",
  270 | 				text: sections.length === 0 ? CLEARED : `<system-reminder>\n${intro}\n\n${body}\n</system-reminder>`
  271 | 			}],
  272 | 			source: {
  273 | 				kind: SOURCE,
  274 | 				form: "snapshot",
  275 | 				sections
  276 | 			}
  277 | 		});
  278 | 	}
  279 | };
  280 | //#endregion
  281 | //#region lib/types/assistant-stream.js
  282 | /** Process-local assistant attempt framing and durable stream accumulation. */
  283 | /** Folds one model attempt into one compact stream plus ordered transient frames. */
  284 | var AssistantStreamAttempt = class {
  285 | 	nextRevision;
  286 | 	turn;
  287 | 	step;
  288 | 	emit;
  289 | 	accumulator = new AssistantStreamAccumulator();
  290 | 	assembler = new BlockAssembler();
  291 | 	index = 0;
  292 | 	terminal = false;
  293 | 	/** Attempt identity unique within this Agent lifecycle. */
  294 | 	attemptId;
  295 | 	/** Whether this started attempt has emitted its terminal frame. */
  296 | 	get ended() {
  297 | 		return this.terminal;
  298 | 	}
  299 | 	/**
  300 | 	* @param sessionId - identity embedded only in the Agent-lifecycle-local attempt id.
  301 | 	* @param attempt - attached-Session-local attempt counter.
  302 | 	* @param nextRevision - allocates the next emitted frame revision.
  303 | 	* @param turn - durable turn owning the request.
  304 | 	* @param step - durable step owning the request.
  305 | 	* @param emit - agent-scoped notification publisher.
  306 | 	*/
  307 | 	constructor(sessionId, attempt, nextRevision, turn, step, emit) {
  308 | 		this.nextRevision = nextRevision;
  309 | 		this.turn = turn;
  310 | 		this.step = step;
  311 | 		this.emit = emit;
  312 | 		this.attemptId = brandString(`${sessionId}:${attempt}`);
  313 | 	}
  314 | 	/** Publish the opening marker before the first delivered chunk. */
  315 | 	start() {
  316 | 		this.emit({
  317 | 			type: "start",
  318 | 			attemptId: this.attemptId,
  319 | 			revision: this.nextRevision(),
  320 | 			turn: this.turn,
  321 | 			step: this.step
  322 | 		});
  323 | 	}
  324 | 	/** Snapshot one chunk once, then feed durable compaction, assembly, and live publication. */
  325 | 	push(chunk) {
  326 | 		const timed = this.accumulator.push({
  327 | 			time: Date.now(),
  328 | 			chunk
  329 | 		});
  330 | 		this.assembler.push(timed.chunk);
  331 | 		this.emit({
  332 | 			type: "chunk",
  333 | 			attemptId: this.attemptId,
  334 | 			revision: this.nextRevision(),
  335 | 			index: this.index++,
  336 | 			time: timed.time,
  337 | 			chunk: timed.chunk
  338 | 		});
  339 | 	}
  340 | 	/**
  341 | 	* Publish terminal settlement after the matching durable event commits.
  342 | 	* @param eventType - durable settlement type.
  343 | 	* @param append - synchronous durable append returning its committed seq.
  344 | 	*/
  345 | 	settle(eventType, append) {
  346 | 		let seq;
  347 | 		try {
  348 | 			seq = append();
  349 | 		} catch (error) {
  350 | 			this.abandon();
  351 | 			throw error;
  352 | 		}
  353 | 		this.terminal = true;
  354 | 		this.emit({
  355 | 			type: "end",
  356 | 			attemptId: this.attemptId,
  357 | 			revision: this.nextRevision(),
  358 | 			index: this.index,
  359 | 			outcome: {
  360 | 				kind: "committed",
  361 | 				eventType,
  362 | 				seq
  363 | 			}
  364 | 		});
  365 | 	}
  366 | 	/** Publish abandonment when no durable attempt event can be committed. */
  367 | 	abandon() {
  368 | 		this.terminal = true;
  369 | 		this.emit({
  370 | 			type: "end",
  371 | 			attemptId: this.attemptId,
  372 | 			revision: this.nextRevision(),
  373 | 			index: this.index,
  374 | 			outcome: { kind: "abandoned" }
  375 | 		});
  376 | 	}
  377 | 	/** Exact compact stream for the final durable event. */
  378 | 	get stream() {
  379 | 		return [...this.accumulator.snapshot()];
  380 | 	}
  381 | 	/** Canonical completed-message blocks from the same chunks. */
  382 | 	blocks() {
  383 | 		return this.assembler.blocks();
  384 | 	}
  385 | 	/** Safe visible prefix when cancellation interrupts the attempt. */
  386 | 	interruptedBlocks() {
  387 | 		return this.assembler.interruptedBlocks();
  388 | 	}
  389 | 	/** Latest adapter-reported usage in the stream. */
  390 | 	get usage() {
  391 | 		return this.assembler.usage;
  392 | 	}
  393 | 	/** Terminal reason, defaulting to stop when the stream omitted one. */
  394 | 	get finish() {
  395 | 		return this.assembler.finish;
  396 | 	}
  397 | 	/** Replay state carried by the terminal finish record. */
  398 | 	get replayState() {
  399 | 		return this.assembler.replayState;
  400 | 	}
  401 | };
  402 | //#endregion
  403 | //#region lib/types/agent.js
  404 | /**
  405 | * Default Agent driver over queued turns and step-boundary input. Every request
  406 | * is derived from the session log.
  407 | * @module dsh-agent-loop/agent
  408 | */
  409 | /** Remove adapter-derived values before plugins propose the next request config. */
  410 | function requestProposal(header) {
  411 | 	if (header.adapterDefaults === void 0) return header.config;
  412 | 	const proposal = { ...header.config };
  413 | 	if (header.adapterDefaults.reasoningEffort === true) delete proposal.reasoningEffort;
  414 | 	if (header.adapterDefaults.maxTokens === true) delete proposal.maxTokens;
  415 | 	return proposal;
  416 | }
  417 | /**
  418 | * Read the cause `cancel()` passed when aborting a loop-owned signal, copying
  419 | * only the fields `turn/end` records. The live reason stays the caller's
  420 | * object, and Node's fetch assigns a `stack` onto it that `Session.append`
  421 | * would either log or reject as data JSON cannot hold.
  422 | * @param signal - a turn or maintenance signal this loop owns.
  423 | * @returns the copied cause, or undefined while the signal is still live.
  424 | */
  425 | function abortedCancelCause(signal) {
  426 | 	if (!signal.aborted) return void 0;
  427 | 	const cause = signal.reason;
  428 | 	switch (cause.kind) {
  429 | 		case "user":
  430 | 		case "parent":
  431 | 		case "disposed": return { kind: cause.kind };
  432 | 		case "hook": return {
  433 | 			kind: "hook",
  434 | 			reason: cause.reason
  435 | 		};
  436 | 		/* v8 ignore next -- cancel accepts the closed AgentCancelCause union */
  437 | 		default: return assertNever(cause);
  438 | 	}
  439 | }
  440 | /** Drives one session through turn and step boundaries. */
  441 | var ReactLoopAgent = class {
  442 | 	loopCtx;
  443 | 	id;
  444 | 	options;
  445 | 	session;
  446 | 	lifetimeSignal;
  447 | 	model;
  448 | 	inbox;
  449 | 	phase;
  450 | 	activityDone = Promise.resolve();
  451 | 	/** The agent-scoped registration boundary; the lifecycle owner unwinds it after the driver exits. */
  452 | 	scope;
  453 | 	ctx;
  454 | 	/** Fused dispatcher, built once in the constructor so hot-path dispatches never allocate. */
  455 | 	dispatch;
  456 | 	/** Whether this loop instance has appended its initial/resume request anchor. */
  457 | 	requestHeaderLogged = false;
  458 | 	/** Surface generation at attachment or the preceding built request. */
  459 | 	requestSurfaceGeneration;
  460 | 	runtimeContext;
  461 | 	/** Process-local revision of assistant frames for this attached Session. */
  462 | 	assistantStreamRevision = 0;
  463 | 	assistantAttemptCounter = 0;
  464 | 	/** Identities fully frozen by this loop; weak references do not retain replaced history. */
  465 | 	frozenMessages = /* @__PURE__ */ new WeakSet();
  466 | 	constructor(loopCtx, id, options, session, projections, lastTurn, lifetimeSignal) {
  467 | 		this.loopCtx = loopCtx;
  468 | 		this.id = id;
  469 | 		this.options = options;
  470 | 		this.session = session;
  471 | 		this.lifetimeSignal = lifetimeSignal;
  472 | 		this.requestSurfaceGeneration = session.surface.contentGeneration;
  473 | 		this.dispatch = agentEvents(loopCtx, this);
  474 | 		this.scope = createScope(loopCtx, this);
  475 | 		this.ctx = this.scope.ctx;
  476 | 		this.model = new AgentModel(projections.modelSelection, session, options);
  477 | 		this.inbox = new ReactLoopInbox(projections.inbox, session, this.dispatch);
  478 | 		this.phase = {
  479 | 			kind: "idle",
  480 | 			lastTurn
  481 | 		};
  482 | 		this.runtimeContext = new RuntimeContextProjection(this.ctx, session);
  483 | 	}
  484 | 	get status() {
  485 | 		return this.phase.kind === "idle" || this.phase.kind === "maintenance" ? "idle" : "running";
  486 | 	}
  487 | 	/** Commit a phase and publish its externally visible status transition. */
  488 | 	setPhase(next) {
  489 | 		const previousStatus = this.status;
  490 | 		this.phase = next;
  491 | 		const status = this.status;
  492 | 		if (status !== previousStatus) this.dispatch.emit("agent/status", { status });
  493 | 	}
  494 | 	send(message, target, wakeup) {
  495 | 		const wakingAfterAbort = wakeup && this.phase.kind !== "idle" && this.phase.abort.signal.aborted;
  496 | 		const resolvedTarget = wakingAfterAbort ? "next-turn" : target;
  497 | 		this.inbox.splice(resolvedTarget, Infinity, 0, [message]);
  498 | 		if (wakeup) this.wakeDriver(wakingAfterAbort);
  499 | 	}
  500 | 	followup(input) {
  501 | 		this.send(input, "next-turn", true);
  502 | 	}
  503 | 	steer(input) {
  504 | 		this.send(input, "next-step", true);
  505 | 	}
  506 | 	inject(input) {
  507 | 		this.send(input, "next-step", false);
  508 | 	}
  509 | 	cancel(cause, options = {}) {
  510 | 		try {
  511 | 			if (!options.keepInbox) this.inbox.clear();
  512 | 		} finally {
  513 | 			if (this.phase.kind !== "idle") {
  514 | 				if (!options.keepInbox) this.phase.wakeRequested = false;
  515 | 				this.phase.abort.abort(cause);
  516 | 			}
  517 | 		}
  518 | 	}
  519 | 	runMaintenance(job) {
  520 | 		if (this.phase.kind !== "idle") throw new Error(`agent "${this.id}" already has active work`);
  521 | 		const done = Promise.withResolvers();
  522 | 		const maintenance = {
  523 | 			kind: "maintenance",
  524 | 			abort: new AbortController(),
  525 | 			lastTurn: this.phase.lastTurn,
  526 | 			wakeRequested: false
  527 | 		};
  528 | 		this.setPhase(maintenance);
  529 | 		this.activityDone = done.promise;
  530 | 		return (async () => {
  531 | 			try {
  532 | 				return await job(maintenance.abort.signal);
  533 | 			} finally {
  534 | 				this.setPhase({
  535 | 					kind: "idle",
  536 | 					lastTurn: maintenance.lastTurn
  537 | 				});
  538 | 				if (abortedCancelCause(maintenance.abort.signal)?.kind !== "disposed" && maintenance.wakeRequested && this.inbox.hasPending) this.wakeDriver();
  539 | 				done.resolve();
  540 | 			}
  541 | 		})();
  542 | 	}
  543 | 	/**
  544 | 	* Start one driver, or latch its wake behind maintenance or an aborted
  545 | 	* activity. A wake sent while idle always opens its turn boundary, even
  546 | 	* when its message was cleared; only a latched replay is suppressed when
  547 | 	* the queue no longer holds the wake.
  548 | 	* @param wakeAfterAbort - the {@link send} classification, captured before
  549 | 	*   the inbox insertion so a reentrant cancel cannot reclassify it.
  550 | 	*/
  551 | 	wakeDriver(wakeAfterAbort = false) {
  552 | 		if (this.lifetimeSignal.aborted) return;
  553 | 		if (this.phase.kind !== "idle") {
  554 | 			if (abortedCancelCause(this.phase.abort.signal)?.kind !== "disposed" && (this.phase.kind === "maintenance" || wakeAfterAbort)) this.phase.wakeRequested = true;
  555 | 			return;
  556 | 		}
  557 | 		const driver = Promise.withResolvers();
  558 | 		this.activityDone = driver.promise;
  559 | 		this.setPhase({
  560 | 			kind: "running",
  561 | 			abort: new AbortController(),
  562 | 			turn: this.phase.lastTurn,
  563 | 			step: 0,
  564 | 			wakeRequested: false
  565 | 		});
  566 | 		this.loopCtx.agents.withInitiator(this, () => this.kick()).then(driver.resolve, driver.reject);
  567 | 	}
  568 | 	async whenIdle() {
  569 | 		let activity;
  570 | 		do
  571 | 			await (activity = this.activityDone);
  572 | 		while (activity !== this.activityDone);
  573 | 	}
  574 | 	/** Report one failure at its live boundary, then preserve it for driver containment. */
  575 | 	throwError(error) {
  576 | 		const turn = this.phase.kind === "running" ? this.phase.turn : this.phase.lastTurn;
  577 | 		const step = this.phase.kind === "running" ? this.phase.step : 0;
  578 | 		this.dispatch.emit("agent/error", {
  579 | 			turn,
  580 | 			step,
  581 | 			error
  582 | 		});
  583 | 		throw error;
  584 | 	}
  585 | 	async kick() {
  586 | 		try {
  587 | 			while (await this.turn());
  588 | 		} catch (_error) {} finally {
  589 | 			/* v8 ignore next -- kick owns a running phase until this driver boundary */
  590 | 			if (this.phase.kind === "running") {
  591 | 				const { turn, wakeRequested } = this.phase;
  592 | 				this.setPhase({
  593 | 					kind: "idle",
  594 | 					lastTurn: turn
  595 | 				});
  596 | 				if (wakeRequested && this.inbox.hasPending) this.wakeDriver();
  597 | 			}
  598 | 		}
  599 | 	}
  600 | 	async preStep(target, position) {
  601 | 		/* v8 ignore next -- private callers establish the running phase before proposing a step */
  602 | 		if (this.phase.kind !== "running") throw new Error(`agent "${this.id}": pre-step outside running phase`);
  603 | 		const signal = this.phase.abort.signal;
  604 | 		const claimed = this.inbox.claim(target, position.turn);
  605 | 		const selection = this.model.current();
  606 | 		if (selection === void 0) throw new Error(`agent "${this.id}" has no provider/model: set AgentOptions.provider and AgentOptions.model or record a model selection`);
  607 | 		const toolSet = await this.loopCtx.tools.resolve({
  608 | 			agent: this,
  609 | 			modelSelection: selection,
  610 | 			signal
  611 | 		});
  612 | 		try {
  613 | 			const assembly = await this.loopCtx.systemPrompt.assemble({
  614 | 				...assembleContextFor(this, signal),
  615 | 				modelSelection: selection,
  616 | 				toolSet
  617 | 			});
  618 | 			signal.throwIfAborted();
  619 | 			const decision = await this.dispatch.waterfall("agent/pre-step", {
  620 | 				messages: claimed,
  621 | 				...position,
  622 | 				signal,
  623 | 				modelSelection: selection
  624 | 			}, () => {
  625 | 				const sections = renderContextSections(assembly);
  626 | 				const context = this.runtimeContext.project(sections);
  627 | 				return Promise.resolve({
  628 | 					kind: "enter",
  629 | 					messages: context === void 0 ? claimed : [...claimed, context]
  630 | 				});
  631 | 			});
  632 | 			signal.throwIfAborted();
  633 | 			if (decision.kind === "reject") {
  634 | 				toolSet.dispose();
  635 | 				return decision;
  636 | 			}
  637 | 			return {
  638 | 				...decision,
  639 | 				assembly,
  640 | 				selection,
  641 | 				toolSet
  642 | 			};
  643 | 		} catch (error) {
  644 | 			toolSet.dispose();
  645 | 			throw error;
  646 | 		}
  647 | 	}
  648 | 	/** Open one turn before claiming its first proposed step. */
  649 | 	async turn() {
  650 | 		if (this.phase.kind !== "running") this.throwError(/* @__PURE__ */ new Error(`agent "${this.id}": turn without driver reservation`));
  651 | 		const phase = this.phase;
  652 | 		const { signal } = phase.abort;
  653 | 		signal.throwIfAborted();
  654 | 		const turn = phase.turn + 1;
  655 | 		try {
  656 | 			this.session.append("turn/start", { turn });
  657 | 		} catch (error) {
  658 | 			this.throwError(error);
  659 | 		}
  660 | 		phase.turn = turn;
  661 | 		let turnEnds = null;
  662 | 		let target = "next-turn";
  663 | 		try {
  664 | 			while (true) {
  665 | 				signal.throwIfAborted();
  666 | 				const step = phase.step + 1;
  667 | 				const decision = await this.preStep(target, {
  668 | 					turn,
  669 | 					step
  670 | 				});
  671 | 				if (decision.kind === "reject") {
  672 | 					turnEnds = { kind: "blocked" };
  673 | 					return false;
  674 | 				}
  675 | 				try {
  676 | 					if (turnEnds && decision.messages.length === 0) break;
  677 | 					if (phase.step === 0 && decision.messages.length === 0) {
  678 | 						turnEnds = { kind: "completed" };
  679 | 						return false;
  680 | 					}
  681 | 					signal.throwIfAborted();
  682 | 					this.session.append("step/start", {
  683 | 						turn,
  684 | 						step
  685 | 					});
  686 | 					phase.step = step;
  687 | 					const toolRecovery = new ToolCallRecovery();
  688 | 					const stopRecovery = this.ctx.on("session/event", (session, event) => {
  689 | 						if (session === this.session) toolRecovery.observe(event);
  690 | 					});
  691 | 					try {
  692 | 						const stepEnd = await this.step(decision);
  693 | 						if (turnEnds === null || turnEnds.kind !== "max-tokens") turnEnds = stepEnd;
  694 | 					} catch (error) {
  695 | 						try {
  696 | 							for (const event of toolRecovery.results()) this.session.append("tool/result", event.data, {
  697 | 								surfaceOp: "append",
  698 | 								...event.sourceEventSeqs === void 0 ? {} : { sourceEventSeqs: event.sourceEventSeqs }
  699 | 							});
  700 | 						} catch (recoveryError) {
  701 | 							throw new AggregateError([error, recoveryError], "Step failed and its pending tool results could not be recorded", { cause: error });
  702 | 						}
  703 | 						throw error;
  704 | 					} finally {
  705 | 						stopRecovery();
  706 | 						this.session.append("step/end", {
  707 | 							turn,
  708 | 							step
  709 | 						});
  710 | 					}
  711 | 				} finally {
  712 | 					decision.toolSet.dispose();
  713 | 				}
  714 | 				signal.throwIfAborted();
  715 | 				if (turnEnds && this.inbox.nextStep.length === 0) {
  716 | 					await this.dispatch.serial("agent/turn-stopping", {
  717 | 						turn,
  718 | 						signal
  719 | 					});
  720 | 					signal.throwIfAborted();
  721 | 				}
  722 | 				if (turnEnds && this.inbox.nextStep.length === 0) break;
  723 | 				target = "next-step";
  724 | 			}
  725 | 		} catch (error) {
  726 | 			const cause = abortedCancelCause(signal);
  727 | 			if (cause !== void 0) {
  728 | 				turnEnds = {
  729 | 					kind: "aborted",
  730 | 					reason: cause
  731 | 				};
  732 | 				throw error;
  733 | 			}
  734 | 			turnEnds = {
  735 | 				kind: "error",
  736 | 				error: error instanceof LlmError ? error.failure : {
  737 | 					message: errorChain(error),
  738 | 					code: error instanceof ToolActivationError ? error.code : "UNKNOWN"
  739 | 				}
  740 | 			};
  741 | 			this.throwError(error);
  742 | 		} finally {
  743 | 			try {
  744 | 				this.session.append("turn/end", {
  745 | 					turn,
  746 | 					reason: turnEnds
  747 | 				});
  748 | 			} catch (error) {
  749 | 				this.throwError(error);
  750 | 			}
  751 | 		}
  752 | 		if (!this.inbox.hasPending) return false;
  753 | 		phase.abort = new AbortController();
  754 | 		phase.wakeRequested = false;
  755 | 		phase.step = 0;
  756 | 		return true;
  757 | 	}
  758 | 	async step(decision) {
  759 | 		/* v8 ignore next -- private callers establish the running phase before executing a step */
  760 | 		if (this.phase.kind !== "running") throw new Error(`agent "${this.id}": step outside running phase`);
  761 | 		const { turn, step, abort: { signal } } = this.phase;
  762 | 		signal.throwIfAborted();
  763 | 		const { assembly } = decision;
  764 | 		let firstAttempt = true;
  765 | 		while (true) {
  766 | 			const { config, preparedCall } = await this.prepareRequest(turn, step, decision.selection, signal);
  767 | 			const sections = renderContextSections(this.loopCtx.systemPrompt.refreshContext(assembly, {
  768 | 				...assembleContextFor(this, signal),
  769 | 				modelSelection: decision.selection
  770 | 			}));
  771 | 			const context = this.runtimeContext.project(sections);
  772 | 			signal.throwIfAborted();
  773 | 			const startsRequestSeries = firstAttempt && decision.startsRequestSeries === true;
  774 | 			let contextAdmitted = false;
  775 | 			for (const { message, intent } of assembly.systemUpdates(!firstAttempt)) this.session.append("system/message", {
  776 | 				turn,
  777 | 				step,
  778 | 				message
  779 | 			}, intent);
  780 | 			if (firstAttempt) for (const message of decision.messages) if (message.source.kind === "runtime-context") {
  781 | 				if (context !== void 0 && !contextAdmitted) {
  782 | 					this.session.append("user/message", context, { surfaceOp: "append" });
  783 | 					contextAdmitted = true;
  784 | 				}
  785 | 			} else this.session.append("user/message", message, { surfaceOp: "append" });
  786 | 			if (context !== void 0 && !contextAdmitted) this.session.append("user/message", context, { surfaceOp: "append" });
  787 | 			firstAttempt = false;
  788 | 			const request = this.buildRequest(config, preparedCall, assembly.tools, {
  789 | 				turn,
  790 | 				step
  791 | 			}, startsRequestSeries, signal);
  792 | 			const live = new AssistantStreamAttempt(this.session.id, ++this.assistantAttemptCounter, () => ++this.assistantStreamRevision, turn, step, (frame) => {
  793 | 				this.dispatch.emit("agent/assistant-stream", { frame });
  794 | 			});
  795 | 			let started = false;
  796 | 			try {
  797 | 				const stream = preparedCall?.stream(request) ?? this.loopCtx.llm.stream(request);
  798 | 				signal.throwIfAborted();
  799 | 				live.start();
  800 | 				started = true;
  801 | 				for await (const chunk of stream) {
  802 | 					signal.throwIfAborted();
  803 | 					live.push(chunk);
  804 | 				}
  805 | 				signal.throwIfAborted();
  806 | 			} catch (error) {
  807 | 				if (!started) throw error;
  808 | 				try {
  809 | 					if (signal.aborted) {
  810 | 						const content = live.interruptedBlocks();
  811 | 						if (content.length > 0) live.settle("assistant/message", () => this.session.append("assistant/message", {
  812 | 							turn,
  813 | 							step,
  814 | 							message: createAssistantMessage({
  815 | 								content,
  816 | 								source: {
  817 | 									provider: request.provider,
  818 | 									model: request.model,
  819 | 									...live.replayState === void 0 ? {} : { replayState: live.replayState }
  820 | 								}
  821 | 							}),
  822 | 							interrupted: true,
  823 | 							...live.usage === void 0 ? {} : { usage: live.usage },
  824 | 							stream: live.stream
  825 | 						}, { surfaceOp: "append" }).seq);
  826 | 						else live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
  827 | 							turn,
  828 | 							step,
  829 | 							stream: live.stream
  830 | 						}).seq);
  831 | 					} else live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
  832 | 						turn,
  833 | 						step,
  834 | 						stream: live.stream
  835 | 					}).seq);
  836 | 				} catch (settlementError) {
  837 | 					throw new AggregateError([error, settlementError], "Assistant stream failed and its durable settlement was rejected", { cause: error });
  838 | 				}
  839 | 				throw error;
  840 | 			}
  841 | 			try {
  842 | 				const finish = live.finish;
  843 | 				if (finish.kind === "error" || finish.kind === "aborted") {
  844 | 					live.settle("assistant/attempt", () => this.session.append("assistant/attempt", {
  845 | 						turn,
  846 | 						step,
  847 | 						stream: live.stream
  848 | 					}).seq);
  849 | 					const action = await this.dispatch.waterfall("agent/request-error", {
  850 | 						turn,
  851 | 						step,
  852 | 						provider: request.provider,
  853 | 						failure: finish.failure,
  854 | 						retryPolicy: preparedCall?.retryPolicy,
  855 | 						signal
  856 | 					}, () => Promise.resolve(void 0));
  857 | 					signal.throwIfAborted();
  858 | 					if (action?.kind !== "retry") throw LlmError.fromFailure(finish.failure);
  859 | 					continue;
  860 | 				}
  861 | 				const message = createAssistantMessage({
  862 | 					content: live.blocks(),
  863 | 					source: {
  864 | 						provider: request.provider,
  865 | 						model: request.model,
  866 | 						...live.replayState !== void 0 ? { replayState: live.replayState } : {}
  867 | 					}
  868 | 				});
  869 | 				live.settle("assistant/message", () => this.session.append("assistant/message", {
  870 | 					turn,
  871 | 					step,
  872 | 					message,
  873 | 					...live.usage === void 0 ? {} : { usage: live.usage },
  874 | 					stream: live.stream
  875 | 				}, { surfaceOp: "append" }).seq);
  876 | 				if (finish.kind === "max-tokens") return { kind: "max-tokens" };
  877 | 				const toolCalls = message.content.filter((block) => block.type === "tool-call");
  878 | 				if (toolCalls.length === 0) return { kind: "completed" };
  879 | 				const maxParallelToolCalls = this.loopCtx.agentLoop.config.maxParallelToolCalls.get();
  880 | 				try {
  881 | 					const result = await this.loopCtx.tools.execute({
  882 | 						calls: toolCalls,
  883 | 						signal,
  884 | 						agent: this,
  885 | 						log: {
  886 | 							turn,
  887 | 							step
  888 | 						},
  889 | 						maxParallelToolCalls,
  890 | 						toolSet: decision.toolSet
  891 | 					});
  892 | 					for (const context of result.additionalContexts) this.inbox.splice("next-step", this.inbox.nextStep.length, 0, [context]);
  893 | 					return result.concluded ? { kind: "completed" } : null;
  894 | 				} catch (error) {
  895 | 					if (!(error instanceof ToolBatchExecutionError)) throw error;
  896 | 					for (const context of error.partial.additionalContexts) this.inbox.splice("next-step", this.inbox.nextStep.length, 0, [context]);
  897 | 					throw error.cause;
  898 | 				}
  899 | 			} catch (error) {
  900 | 				if (!live.ended) live.abandon();
  901 | 				throw error;
  902 | 			}
  903 | 		}
  904 | 	}
  905 | 	/** Resolve request config for the step's selection and bind its adapter before admitting model-visible input. */
  906 | 	async prepareRequest(turn, step, selection, signal) {
  907 | 		const { session } = this;
  908 | 		const maxTokens = this.options.maxTokens;
  909 | 		const { provider: _provider, model: _model, reasoningEffort: _effort, ...controls } = this.requestHeaderLogged ? requestProposal(session.requestHeader()) : maxTokens === void 0 ? {} : { maxTokens };
  910 | 		const seedConfig = deepFreeze(structuredClone({
  911 | 			...controls,
  912 | 			...selection
  913 | 		}));
  914 | 		const proposedConfig = await this.dispatch.waterfall("agent/request", {
  915 | 			turn,
  916 | 			step,
  917 | 			signal
  918 | 		}, () => Promise.resolve(seedConfig));
  919 | 		signal.throwIfAborted();
  920 | 		if (proposedConfig.provider !== selection.provider || proposedConfig.model !== selection.model) throw new Error(`agent "${this.id}": agent/request proposed "${proposedConfig.provider}/${proposedConfig.model}" after step preparation fixed "${selection.provider}/${selection.model}"; use agent.model.select() before step preparation`);
  921 | 		if (proposedConfig.reasoningEffort !== selection.reasoningEffort) throw new Error(`agent "${this.id}": agent/request proposed reasoning effort "${proposedConfig.reasoningEffort ?? "adapter default"}" after step preparation fixed "${selection.reasoningEffort ?? "adapter default"}"; use agent.model.select() before step preparation`);
  922 | 		let config;
  923 | 		let preparedCall;
  924 | 		try {
  925 | 			preparedCall = await this.loopCtx.llm.prepareCall(proposedConfig, signal);
  926 | 			config = preparedCall.config;
  927 | 		} catch (error) {
  928 | 			if (!(error instanceof LlmError) || error.code !== "NO_ADAPTER") throw error;
  929 | 			config = proposedConfig;
  930 | 		}
  931 | 		signal.throwIfAborted();
  932 | 		return {
  933 | 			config,
  934 | 			...preparedCall === void 0 ? {} : { preparedCall }
  935 | 		};
  936 | 	}
  937 | 	/** Log the resolved envelope and derive a frozen request from the admitted surface. */
  938 | 	buildRequest(config, preparedCall, tools, position, startsRequestSeries, signal) {
  939 | 		const { session } = this;
  940 | 		const surfaceGeneration = session.surface.contentGeneration;
  941 | 		const header = canonicalHeader({
  942 | 			config,
  943 | 			...preparedCall === void 0 ? {} : { adapterDefaults: preparedCall.adapterDefaults },
  944 | 			...tools.length > 0 ? { tools } : {}
  945 | 		});
  946 | 		const baseline = this.session.requestHeader();
  947 | 		const startsSeries = startsRequestSeries || this.requestSurfaceGeneration !== surfaceGeneration;
  948 | 		let headerSeq;
  949 | 		if (!this.requestHeaderLogged) {
  950 | 			headerSeq = this.session.append("request/header", {
  951 | 				header,
  952 | 				reason: baseline === void 0 ? "initial" : "resume",
  953 | 				...startsSeries ? { startsSeries: true } : {}
  954 | 			}).seq;
  955 | 			this.requestHeaderLogged = true;
  956 | 		} else if (baseline === void 0 || !headerEquals(baseline, header)) headerSeq = this.session.append("request/header", {
  957 | 			header,
  958 | 			reason: "change",
  959 | 			...startsSeries ? { startsSeries: true } : {}
  960 | 		}).seq;
  961 | 		else if (startsSeries) this.session.append("request/header", {
  962 | 			header,
  963 | 			reason: "series"
  964 | 		});
  965 | 		if (baseline !== void 0 && headerSeq !== void 0) {
  966 | 			const previousNames = new Set(baseline.tools?.map((tool) => tool.name));
  967 | 			const currentNames = new Set(tools.map((tool) => tool.name));
  968 | 			const additions = tools.filter((tool) => !previousNames.has(tool.name)).map((tool) => ({
  969 | 				type: "tool-addition",
  970 | 				toolName: tool.name
  971 | 			}));
  972 | 			const removals = (baseline.tools ?? []).filter((tool) => !currentNames.has(tool.name)).map((tool) => ({
  973 | 				type: "tool-removal",
  974 | 				toolName: tool.name
  975 | 			}));
  976 | 			if (additions.length > 0 || removals.length > 0) session.append("developer/message", {
  977 | 				...position,
  978 | 				message: createDeveloperMessage({
  979 | 					source: { kind: "tool-registry" },
  980 | 					content: [...additions, ...removals]
  981 | 				}),
  982 | 				...additions.length > 0 ? { headerSeq } : {}
  983 | 			}, { surfaceOp: "append" });
  984 | 		}
  985 | 		this.requestSurfaceGeneration = surfaceGeneration;
  986 | 		const contextWindow = preparedCall?.context?.contextWindow;
  987 | 		const systemPromptUpdate = preparedCall?.systemPromptUpdate;
  988 | 		const requestContext = {
  989 | 			provider: config.provider,
  990 | 			model: config.model,
  991 | 			...contextWindow === void 0 ? {} : { contextWindow },
  992 | 			...systemPromptUpdate === void 0 ? {} : { systemPromptUpdate }
  993 | 		};
  994 | 		const previousContext = session.requestContext();
  995 | 		if (previousContext?.provider !== requestContext.provider || previousContext.model !== requestContext.model || previousContext.contextWindow !== requestContext.contextWindow || previousContext.systemPromptUpdate !== requestContext.systemPromptUpdate) session.append("request/context", requestContext);
  996 | 		signal.throwIfAborted();
  997 | 		deepFreeze(header);
  998 | 		const boundaryMessages = session.deriveMessages();
  999 | 		for (const message of boundaryMessages) {
 1000 | 			if (this.frozenMessages.has(message)) continue;
 1001 | 			deepFreeze(message);
 1002 | 			this.frozenMessages.add(message);
 1003 | 		}
 1004 | 		Object.freeze(boundaryMessages);
 1005 | 		return markAgentLoopRequest(Object.freeze({
 1006 | 			...header.config,
 1007 | 			messages: boundaryMessages,
 1008 | 			toolHistory: session.toolHistory(),
 1009 | 			...header.tools !== void 0 ? { tools: header.tools } : {},
 1010 | 			sessionId: this.session.id,
 1011 | 			signal
 1012 | 		}));
 1013 | 	}
 1014 | };
 1015 | //#endregion
 1016 | //#region lib/types/constants.js
 1017 | /** Shared agent-loop scheduler defaults.
 1018 | * @module dsh-agent-loop/constants
 1019 | */
 1020 | /** Default maximum in-flight parallel-safe calls per agent step. */
 1021 | const DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10;
 1022 | //#endregion
 1023 | //#region lib/types/index.js
 1024 | var __addDisposableResource = function(env, value, async) {
 1025 | 	if (value !== null && value !== void 0) {
 1026 | 		if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
 1027 | 		var dispose, inner;
 1028 | 		if (async) {
 1029 | 			if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
 1030 | 			dispose = value[Symbol.asyncDispose];
 1031 | 		}
 1032 | 		if (dispose === void 0) {
 1033 | 			if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
 1034 | 			dispose = value[Symbol.dispose];
 1035 | 			if (async) inner = dispose;
 1036 | 		}
 1037 | 		if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
 1038 | 		if (inner) dispose = function() {
 1039 | 			try {
 1040 | 				inner.call(this);
 1041 | 			} catch (e) {
 1042 | 				return Promise.reject(e);
 1043 | 			}
 1044 | 		};
 1045 | 		env.stack.push({
 1046 | 			value,
 1047 | 			dispose,
 1048 | 			async
 1049 | 		});
 1050 | 	} else if (async) env.stack.push({ async: true });
 1051 | 	return value;
 1052 | };
 1053 | var __disposeResources = (function(SuppressedError) {
 1054 | 	return function(env) {
 1055 | 		function fail(e) {
 1056 | 			env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
 1057 | 			env.hasError = true;
 1058 | 		}
 1059 | 		var r, s = 0;
 1060 | 		function next() {
 1061 | 			while (r = env.stack.pop()) try {
 1062 | 				if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
 1063 | 				if (r.dispose) {
 1064 | 					var result = r.dispose.call(r.value);
 1065 | 					if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) {
 1066 | 						fail(e);
 1067 | 						return next();
 1068 | 					});
 1069 | 				} else s |= 1;
 1070 | 			} catch (e) {
 1071 | 				fail(e);
 1072 | 			}
 1073 | 			if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
 1074 | 			if (env.hasError) throw env.error;
 1075 | 		}
 1076 | 		return next();
 1077 | 	};
 1078 | })(typeof SuppressedError === "function" ? SuppressedError : function(error, suppressed, message) {
 1079 | 	var e = new Error(message);
 1080 | 	return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
 1081 | });
 1082 | /** Fiber states that cannot own or serve a new lifecycle. */
 1083 | const INACTIVE_STATES = new Set([
 1084 | 	5,
 1085 | 	4,
 1086 | 	3
 1087 | ]);
 1088 | /** Re-throw one collected failure as itself, or several as one `AggregateError`. */
 1089 | function throwCollectedFailures(failures, message) {
 1090 | 	if (failures.length === 1) throw failures[0];
 1091 | 	if (failures.length > 1) throw new AggregateError(failures, message);
 1092 | }
 1093 | /** Factory-level ownership: live agent teardowns plus config startup work. */
 1094 | var FactoryOwnership = class {
 1095 | 	fiber;
 1096 | 	accepting = true;
 1097 | 	teardown = new AbortController();
 1098 | 	inactive = Promise.withResolvers();
 1099 | 	liveAgents = /* @__PURE__ */ new Set();
 1100 | 	startupTasks = /* @__PURE__ */ new Set();
 1101 | 	constructor(fiber) {
 1102 | 		this.fiber = fiber;
 1103 | 	}
 1104 | 	/** Aborts (reason: `agent loop is not active` error) when factory teardown begins. */
 1105 | 	get signal() {
 1106 | 		return this.teardown.signal;
 1107 | 	}
 1108 | 	isActive() {
 1109 | 		return this.accepting && !INACTIVE_STATES.has(this.fiber.state);
 1110 | 	}
 1111 | 	/** Track one live agent's shared teardown until it has run. */
 1112 | 	track(dispose) {
 1113 | 		this.liveAgents.add(dispose);
 1114 | 		return () => {
 1115 | 			this.liveAgents.delete(dispose);
 1116 | 		};
 1117 | 	}
 1118 | 	/** Join config startup work that begins before an agent exists. */
 1119 | 	trackStartup(job) {
 1120 | 		this.startupTasks.add(job);
 1121 | 		const forget = () => {
 1122 | 			this.startupTasks.delete(job);
 1123 | 		};
 1124 | 		job.then(forget, forget);
 1125 | 	}
 1126 | 	/** Join one public create/resume continuation; factory dispose awaits its settlement. */
 1127 | 	trackWrapper(job) {
 1128 | 		this.trackStartup(job.then(() => void 0, () => void 0));
 1129 | 	}
 1130 | 	/** Resolve `task`, or stop waiting when factory teardown begins. */
 1131 | 	async waitWhileActive(job) {
 1132 | 		await Promise.race([job, this.inactive.promise]);
 1133 | 	}
 1134 | 	async dispose() {
 1135 | 		this.accepting = false;
 1136 | 		this.teardown.abort(/* @__PURE__ */ new Error("agent loop is not active"));
 1137 | 		this.inactive.resolve();
 1138 | 		const settlements = await Promise.allSettled([...[...this.liveAgents].map((dispose) => dispose()), ...this.startupTasks]);
 1139 | 		const failures = [];
 1140 | 		for (const result of settlements) if (result.status === "rejected") failures.push(result.reason);
 1141 | 		throwCollectedFailures(failures, "agent loop disposal failed");
 1142 | 	}
 1143 | };
 1144 | /** Await `operation`, or throw the signal's reason as soon as it aborts. */
 1145 | async function raceAbort(operation, signal, id) {
 1146 | 	const toAbortError = () => signal.reason instanceof Error ? signal.reason : new Error(`agent "${id}" creation aborted`, { cause: signal.reason });
 1147 | 	if (signal.aborted) throw toAbortError();
 1148 | 	const aborted = Promise.withResolvers();
 1149 | 	const listener = () => {
 1150 | 		aborted.reject(toAbortError());
 1151 | 	};
 1152 | 	signal.addEventListener("abort", listener, { once: true });
 1153 | 	try {
 1154 | 		return await Promise.race([Promise.resolve(operation), aborted.promise]);
 1155 | 	} finally {
 1156 | 		signal.removeEventListener("abort", listener);
 1157 | 	}
 1158 | }
 1159 | /** Start an abortable operation and release a value that arrives after cancellation. */
 1160 | async function raceAbortCall(operation, signal, id, releaseAbandoned) {
 1161 | 	if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error(`agent "${id}" creation aborted`, { cause: signal.reason });
 1162 | 	const pending = Promise.resolve().then(operation);
 1163 | 	try {
 1164 | 		return await raceAbort(pending, signal, id);
 1165 | 	} catch (error) {
 1166 | 		if (signal.aborted && releaseAbandoned !== void 0) pending.then(releaseAbandoned, () => void 0);
 1167 | 		throw error;
 1168 | 	}
 1169 | }
 1170 | /** Reject an output-token cap that cannot be represented exactly on the request wire. */
 1171 | function assertAgentOptions(options) {
 1172 | 	if (options.maxTokens !== void 0 && (!Number.isSafeInteger(options.maxTokens) || options.maxTokens <= 0)) throw new TypeError("agent maxTokens must be a positive safe integer");
 1173 | }
 1174 | /**
 1175 | * Context key a launcher sets before any Loader entry mounts
 1176 | * (`ctx.provide(CONFIGURED_AGENT_IDENTITIES_KEY, identities)`) to fix
 1177 | * configured agents' session identities without a config key, so an overlay
 1178 | * repointing the row's model route cannot drop them.
 1179 | */
 1180 | const CONFIGURED_AGENT_IDENTITIES_KEY = "configuredAgentIdentities";
 1181 | /**
 1182 | * Apply launcher-owned identities over the configured agents, replacing both
 1183 | * identity keys for every entry the launcher named so a config-supplied
 1184 | * identity can never survive alongside a launcher-supplied one.
 1185 | * @param agents - the configured agent entries.
 1186 | * @param identities - launcher identities keyed by configured agent `id`, or `undefined`.
 1187 | * @returns the entries with launcher-owned identities applied.
 1188 | */
 1189 | function applyLauncherIdentities(agents, identities) {
 1190 | 	if (identities === void 0) return agents;
 1191 | 	return agents.map((agent) => {
 1192 | 		const identity = identities[agent.id];
 1193 | 		if (identity === void 0) return agent;
 1194 | 		const { sessionId: _sessionId, resumeSessionId: _resumeSessionId, ...rest } = agent;
 1195 | 		return identity.resume ? {
 1196 | 			...rest,
 1197 | 			resumeSessionId: identity.id
 1198 | 		} : {
 1199 | 			...rest,
 1200 | 			sessionId: identity.id
 1201 | 		};
 1202 | 	});
 1203 | }
 1204 | /** Reject self-contained identity conflicts before any configured agent starts. */
 1205 | function validateConfiguredAgents(agents) {
 1206 | 	const exactIdentities = /* @__PURE__ */ new Map();
 1207 | 	for (const { id, sessionId, resumeSessionId } of agents) {
 1208 | 		const hasResumeId = resumeSessionId !== void 0 && resumeSessionId !== "";
 1209 | 		if (sessionId !== void 0 && hasResumeId) throw new Error(`agent "${id}": sessionId and resumeSessionId are mutually exclusive`);
 1210 | 		const exactIdentity = hasResumeId ? resumeSessionId : sessionId;
 1211 | 		if (exactIdentity === void 0) continue;
 1212 | 		const firstId = exactIdentities.get(exactIdentity);
 1213 | 		if (firstId !== void 0) throw new Error(`agents "${firstId}" and "${id}" use duplicate exact session identity "${exactIdentity}"`);
 1214 | 		exactIdentities.set(exactIdentity, id);
 1215 | 	}
 1216 | }
 1217 | /** Concrete agent factory and driver service. */
 1218 | var AgentLoop = class extends Service {
 1219 | 	static inject = [
 1220 | 		"agents",
 1221 | 		"sessions",
 1222 | 		"llm",
 1223 | 		"tools",
 1224 | 		"systemPrompt",
 1225 | 		"sessionProjections"
 1226 | 	];
 1227 | 	/** Runtime schema for declarative agents. */
 1228 | 	static Config = z.object({
 1229 | 		maxParallelToolCalls: z.number().step(1).min(1).default(10).volatile(),
 1230 | 		agents: z.array(z.object({
 1231 | 			id: z.string().required(),
 1232 | 			sessionId: z.string().min(1),
 1233 | 			provider: z.string(),
 1234 | 			model: z.string(),
 1235 | 			reasoningEffort: z.string().min(1),
 1236 | 			maxTokens: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER),
 1237 | 			cwd: z.string(),
 1238 | 			resumeSessionId: z.string()
 1239 | 		})).default([])
 1240 | 	});
 1241 | 	/** Validated configuration owned by the agent-loop service. */
 1242 | 	config;
 1243 | 	ownership;
 1244 | 	/** Plain holder prevents Cordis from re-tracing the factory's dependency context through a caller shadow. */
 1245 | 	runtime;
 1246 | 	modelProjectionHandle;
 1247 | 	inboxProjectionHandle;
 1248 | 	constructor(ctx, config) {
 1249 | 		super(ctx, "agentLoop");
 1250 | 		this.config = {
 1251 | 			agents: applyLauncherIdentities(config.agents, ctx.get(CONFIGURED_AGENT_IDENTITIES_KEY)),
 1252 | 			maxParallelToolCalls: config.maxParallelToolCalls
 1253 | 		};
 1254 | 		validateConfiguredAgents(this.config.agents);
 1255 | 		this.ownership = new FactoryOwnership(ctx.fiber);
 1256 | 		this.runtime = { ctx };
 1257 | 	}
 1258 | 	async [Service.init]() {
 1259 | 		const ctx = this.runtime.ctx;
 1260 | 		const ownership = this.ownership;
 1261 | 		ctx.effect(() => () => ownership.dispose(), "agentLoop.transactions()");
 1262 | 		this.modelProjectionHandle = await ctx.sessionProjections.register(modelSelectionProjectionDefinition);
 1263 | 		this.inboxProjectionHandle = await ctx.sessionProjections.register(inboxProjectionDefinition);
 1264 | 		ctx.effect(() => ctx.agents.setFactory(this), "agentLoop.setFactory()");
 1265 | 		ctx.systemPrompt.variable("provider", (context) => context.modelSelection?.provider ?? context.agent?.options.provider);
 1266 | 		ctx.systemPrompt.variable("model", (context) => context.modelSelection?.model ?? context.agent?.options.model);
 1267 | 		for (const { id, sessionId, cwd, resumeSessionId, ...options } of this.config.agents) {
 1268 | 			const meta = cwd === void 0 ? {} : { cwd };
 1269 | 			if (resumeSessionId === void 0 || resumeSessionId === "") {
 1270 | 				const configuredId = sessionId ?? brandString(`${id}-session-${randomUUID()}`);
 1271 | 				const persistence = sessionId === void 0 ? void 0 : ctx.get("sessionPersistence");
 1272 | 				if (persistence === void 0) {
 1273 | 					const startup = this.create(configuredId, options, meta).then(() => void 0, (error) => {
 1274 | 						this.reportConfiguredStartupFailure(id, "restore", configuredId, error);
 1275 | 					});
 1276 | 					this.ownership.trackStartup(startup);
 1277 | 				} else {
 1278 | 					const startup = this.restoreOrCreateConfigured(ctx, persistence, configuredId, options, meta).catch((error) => {
 1279 | 						this.reportConfiguredStartupFailure(id, "restore", configuredId, error);
 1280 | 					});
 1281 | 					this.ownership.trackStartup(startup);
 1282 | 				}
 1283 | 				continue;
 1284 | 			}
 1285 | 			ctx.effect(() => {
 1286 | 				return ctx.inject(["sessionPersistence"], (childCtx) => {
 1287 | 					this.resumeWith(ctx, childCtx.sessionPersistence, {
 1288 | 						resumeSessionId,
 1289 | 						agentOptions: options,
 1290 | 						setup: (_agentCtx, agent) => {
 1291 | 							this.applyConfiguredRoute(agent, options);
 1292 | 						}
 1293 | 					}).catch((error) => {
 1294 | 						this.reportConfiguredStartupFailure(id, "resume", resumeSessionId, error);
 1295 | 					});
 1296 | 				}).dispose;
 1297 | 			}, `agentLoop.resume(${id})`);
 1298 | 		}
 1299 | 	}
 1300 | 	applyConfiguredRoute(agent, options) {
 1301 | 		const { provider, model, reasoningEffort } = options;
 1302 | 		if (!provider || !model) return;
 1303 | 		const previous = agent.model.current();
 1304 | 		const selection = {
 1305 | 			provider,
 1306 | 			model,
 1307 | 			...reasoningEffort === void 0 ? {} : { reasoningEffort }
 1308 | 		};
 1309 | 		if (selection.reasoningEffort === void 0 && previous !== void 0 && previous.provider === selection.provider && previous.model === selection.model && previous.reasoningEffort !== void 0) selection.reasoningEffort = previous.reasoningEffort;
 1310 | 		agent.model.select(selection);
 1311 | 	}
 1312 | 	/** Report a contained declarative-start failure to identity-bound consumers. */
 1313 | 	reportConfiguredStartupFailure(configId, action, sessionId, error) {
 1314 | 		if (!this.ownership.isActive()) return;
 1315 | 		this.ctx.logger.warn(`agent "${configId}": config-driven ${action} of "${sessionId}" failed: ${errorChain(error)}`);
 1316 | 		const args = ["agent-loop/config-start-failed", {
 1317 | 			sessionId,
 1318 | 			error
 1319 | 		}];
 1320 | 		for (const callback of this.ctx.events.dispatch("emit", args)) try {
 1321 | 			const returned = callback(...args);
 1322 | 			Promise.resolve(returned).catch((listenerError) => {
 1323 | 				this.ctx.logger.warn(`agent "${configId}": config-start-failed listener rejected: ${errorChain(listenerError)}`);
 1324 | 			});
 1325 | 		} catch (listenerError) {
 1326 | 			this.ctx.logger.warn(`agent "${configId}": config-start-failed listener threw: ${errorChain(listenerError)}`);
 1327 | 		}
 1328 | 	}
 1329 | 	/** Restore a materialized exact config identity on remount, or create it on first use. */
 1330 | 	async restoreOrCreateConfigured(ownerCtx, persistence, sessionId, agentOptions, meta) {
 1331 | 		await this.waitForDrainingConfiguredIdentity(ownerCtx, sessionId);
 1332 | 		if (!this.ownership.isActive()) return;
 1333 | 		try {
 1334 | 			await this.resumeWith(ownerCtx, persistence, {
 1335 | 				resumeSessionId: sessionId,
 1336 | 				agentOptions,
 1337 | 				setup: (_agentCtx, agent) => {
 1338 | 					this.applyConfiguredRoute(agent, agentOptions);
 1339 | 				}
 1340 | 			});
 1341 | 			return;
 1342 | 		} catch (error) {
 1343 | 			if (!this.ownership.isActive()) return;
 1344 | 			if (!(error instanceof SessionPersistenceNotFoundError)) throw error;
 1345 | 		}
 1346 | 		await this.create(sessionId, agentOptions, meta);
 1347 | 	}
 1348 | 	/** Wait for a draining same-id lifecycle to finish registry teardown. */
 1349 | 	async waitForDrainingConfiguredIdentity(ownerCtx, sessionId) {
 1350 | 		if (ownerCtx.agents.get(sessionId) === void 0 && ownerCtx.sessions.get(sessionId) === void 0) return;
 1351 | 		const released = Promise.withResolvers();
 1352 | 		const checkReleased = () => {
 1353 | 			if (ownerCtx.agents.get(sessionId) === void 0 && ownerCtx.sessions.get(sessionId) === void 0) released.resolve();
 1354 | 		};
 1355 | 		const disposeAgentListener = ownerCtx.on("agent/disposed", () => {
 1356 | 			checkReleased();
 1357 | 		});
 1358 | 		const disposeSessionListener = ownerCtx.on("session/disposed", checkReleased);
 1359 | 		try {
 1360 | 			checkReleased();
 1361 | 			await this.ownership.waitWhileActive(released.promise);
 1362 | 		} finally {
 1363 | 			disposeAgentListener();
 1364 | 			disposeSessionListener();
 1365 | 		}
 1366 | 	}
 1367 | 	/**
 1368 | 	* Own initialization and teardown from an acquired Session to a published Agent.
 1369 | 	* Registers factory teardown and caller cancellation before constructing the scope.
 1370 | 	* Failed initialization drains cleanup while retaining stored events and inbox input.
 1371 | 	* @param ownerCtx - caller context that owns the Agent lifecycle.
 1372 | 	* @param options - acquired Session/write handle, loop options, start source, setup, and cancellation.
 1373 | 	* @returns the initialized Agent and its shared disposer.
 1374 | 	*/
 1375 | 	async initializeAgent(ownerCtx, options) {
 1376 | 		const { session, agentOptions, source, stored, setup, signal: callerSignal } = options;
 1377 | 		const id = session.id;
 1378 | 		const loopCtx = this.runtime.ctx;
 1379 | 		const abort = new AbortController();
 1380 | 		const onCallerAbort = () => {
 1381 | 			abort.abort(callerSignal?.reason instanceof Error ? callerSignal.reason : new Error(`agent "${id}" creation aborted`, { cause: callerSignal?.reason }));
 1382 | 		};
 1383 | 		const onFactoryTeardown = () => {
 1384 | 			abort.abort(this.ownership.signal.reason);
 1385 | 		};
 1386 | 		callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
 1387 | 		this.ownership.signal.addEventListener("abort", onFactoryTeardown, { once: true });
 1388 | 		let machine;
 1389 | 		let detachSession;
 1390 | 		let detachAgent;
 1391 | 		let disposing;
 1392 | 		let publication;
 1393 | 		let ready = false;
 1394 | 		const machineReady = Promise.withResolvers();
 1395 | 		const teardown = () => disposing ??= (async () => {
 1396 | 			abort.abort(/* @__PURE__ */ new Error(this.ownership.isActive() ? `agent "${id}" lifecycle disposed` : "agent loop is not active"));
 1397 | 			callerSignal?.removeEventListener("abort", onCallerAbort);
 1398 | 			this.ownership.signal.removeEventListener("abort", onFactoryTeardown);
 1399 | 			const failures = [];
 1400 | 			try {
 1401 | 				if (publication !== void 0) await publication.promise;
 1402 | 				/* v8 ignore next -- Cordis effect teardown waits for synchronous setup before observing the machine slot. */
 1403 | 				if (machine === void 0) await machineReady.promise;
 1404 | 				/* v8 ignore next -- setup failure untracks this disposer before resolving without a machine. */
 1405 | 				if (machine !== void 0) {
 1406 | 					try {
 1407 | 						machine.cancel({ kind: "disposed" }, { keepInbox: !ready });
 1408 | 					} catch (error) {
 1409 | 						failures.push(error);
 1410 | 					}
 1411 | 					await machine.whenIdle();
 1412 | 				}
 1413 | 			} catch (error) {
 1414 | 				failures.push(error);
 1415 | 			}
 1416 | 			try {
 1417 | 				await machine?.scope.dispose();
 1418 | 			} catch (error) {
 1419 | 				failures.push(error);
 1420 | 			}
 1421 | 			try {
 1422 | 				await stored?.handle.close();
 1423 | 			} catch (error) {
 1424 | 				failures.push(error);
 1425 | 			}
 1426 | 			try {
 1427 | 				detachAgent?.();
 1428 | 				detachSession?.();
 1429 | 			} finally {
 1430 | 				untrack();
 1431 | 			}
 1432 | 			throwCollectedFailures(failures, `agent "${id}" disposal failed`);
 1433 | 		})();
 1434 | 		let unfollowScope;
 1435 | 		let unfollowOwner;
 1436 | 		const dispose = async () => {
 1437 | 			try {
 1438 | 				await teardown();
 1439 | 			} finally {
 1440 | 				await Promise.all([unfollowOwner(), unfollowScope?.()]);
 1441 | 			}
 1442 | 		};
 1443 | 		const untrack = this.ownership.track(dispose);
 1444 | 		try {
 1445 | 			assertAgentOptions(agentOptions);
 1446 | 			ownerCtx.fiber.assertActive();
 1447 | 			/* v8 ignore next -- unreachable backstop for factory ownership */
 1448 | 			if (!this.ownership.isActive()) throw new Error("agent loop is not active");
 1449 | 			if (callerSignal?.aborted) throw callerSignal.reason instanceof Error ? callerSignal.reason : new Error(`agent "${id}" creation aborted`, { cause: callerSignal.reason });
 1450 | 			const lastTurn = loopCtx.agents.turnBoundaryOf(session).lastTurn;
 1451 | 			const projections = {
 1452 | 				modelSelection: this.modelProjectionHandle.readerFor(session),
 1453 | 				inbox: this.inboxProjectionHandle.readerFor(session)
 1454 | 			};
 1455 | 			unfollowOwner = ownerCtx.effect(function* () {
 1456 | 				const created = machine = new ReactLoopAgent(loopCtx, id, agentOptions, session, projections, lastTurn, abort.signal);
 1457 | 				machineReady.resolve();
 1458 | 				if (!INACTIVE_STATES.has(loopCtx.fiber.state)) unfollowScope = loopCtx.effect(function* () {
 1459 | 					yield created.scope.rawDispose;
 1460 | 					yield () => teardown();
 1461 | 				}, `agentLoop.scope(${id})`);
 1462 | 				yield async () => {
 1463 | 					abort.abort(/* @__PURE__ */ new Error(`agent "${id}" setup aborted: owner disposed during setup`));
 1464 | 					try {
 1465 | 						await teardown();
 1466 | 					} finally {
 1467 | 						await unfollowScope?.();
 1468 | 					}
 1469 | 				};
 1470 | 			}, `agentLoop.lifecycle(${id})`);
 1471 | 		} catch (error) {
 1472 | 			machineReady.resolve();
 1473 | 			untrack();
 1474 | 			callerSignal?.removeEventListener("abort", onCallerAbort);
 1475 | 			this.ownership.signal.removeEventListener("abort", onFactoryTeardown);
 1476 | 			await stored?.handle.close().catch((_closeError) => {});
 1477 | 			throw error;
 1478 | 		}
 1479 | 		const assertLive = () => {
 1480 | 			if (!abort.signal.aborted) return;
 1481 | 			/* v8 ignore next -- unreachable String() arm, see above */
 1482 | 			throw abort.signal.reason instanceof Error ? abort.signal.reason : new Error(String(abort.signal.reason));
 1483 | 		};
 1484 | 		try {
 1485 | 			/* v8 ignore next -- a synchronous effect exhausts the generator before returning */
 1486 | 			if (machine === void 0) throw new Error(`agent "${id}" lifecycle did not construct its driver`);
 1487 | 			const agent = machine;
 1488 | 			assertLive();
 1489 | 			return await agent.runMaintenance(async () => {
 1490 | 				publication = Promise.withResolvers();
 1491 | 				try {
 1492 | 					assertLive();
 1493 | 					await this.appendUnstoredSuffix(stored, session);
 1494 | 					assertLive();
 1495 | 					detachSession = agent.ctx.sessions.enter(session);
 1496 | 					agent.ctx.sessions.announce(session);
 1497 | 					assertLive();
 1498 | 					const setupCommit = await raceAbort(setup?.(agent.ctx, agent), abort.signal, id);
 1499 | 					assertLive();
 1500 | 					setupCommit?.commit();
 1501 | 					assertLive();
 1502 | 					detachAgent = loopCtx.agents.enter(agent);
 1503 | 					await loopCtx.agents.announce(agent, source, abort.signal);
 1504 | 					assertLive();
 1505 | 					ready = true;
 1506 | 					callerSignal?.removeEventListener("abort", onCallerAbort);
 1507 | 					return {
 1508 | 						agent,
 1509 | 						dispose
 1510 | 					};
 1511 | 				} catch (error) {
 1512 | 					agent.cancel({ kind: "disposed" }, { keepInbox: true });
 1513 | 					throw error;
 1514 | 				} finally {
 1515 | 					publication.resolve();
 1516 | 					publication = void 0;
 1517 | 				}
 1518 | 			});
 1519 | 		} catch (error) {
 1520 | 			await dispose().catch((_disposeError) => {});
 1521 | 			throw error;
 1522 | 		}
 1523 | 	}
 1524 | 	/**
 1525 | 	* Create an agent and session under one caller-supplied identity, owned by
 1526 | 	* the accessing fiber. Constructor-driven config calls mint a fresh combined
 1527 | 	* id before entering this boundary. When a persistence backend is mounted,
 1528 | 	* the session's durable identity and any seed are stored before publication.
 1529 | 	* @param id - shared agent/session identity.
 1530 | 	* @param options - concrete loop options.
 1531 | 	* @param meta - optional fresh-session workspace metadata.
 1532 | 	* @returns the published running agent.
 1533 | 	*/
 1534 | 	async create(id, options = {}, meta = {}) {
 1535 | 		const env_1 = {
 1536 | 			stack: [],
 1537 | 			error: void 0,
 1538 | 			hasError: false
 1539 | 		};
 1540 | 		try {
 1541 | 			const preparation = __addDisposableResource(env_1, SessionPreparation.create(this.runtime.ctx.sessions.prepare(id, { meta })), false);
 1542 | 			const stored = await this.createStoredSession(preparation.session);
 1543 | 			return (await this.initializeAgent(this.ctx, {
 1544 | 				session: preparation.session,
 1545 | 				stored,
 1546 | 				agentOptions: options,
 1547 | 				source: "startup"
 1548 | 			})).agent;
 1549 | 		} catch (e_1) {
 1550 | 			env_1.error = e_1;
 1551 | 			env_1.hasError = true;
 1552 | 		} finally {
 1553 | 			__disposeResources(env_1);
 1554 | 		}
 1555 | 	}
 1556 | 	/**
 1557 | 	* Take a fresh session's write ownership when persistence is mounted.
 1558 | 	* The constructor seed is stored before Session store entry. Setup then
 1559 | 	* appends through the live event feed; creation failure retains any events
 1560 | 	* already written to the handle.
 1561 | 	* @param session - the unpublished session to store.
 1562 | 	* @param signal - optional cancellation forwarded to the backend create.
 1563 | 	* @param parentSource - fork parent and cut; the constructor log is stored at creation.
 1564 | 	* @returns the owned handle and stored cursor, or `undefined` without a backend.
 1565 | 	*/
 1566 | 	async createStoredSession(session, signal, parentSource) {
 1567 | 		const persistence = this.runtime.ctx.get("sessionPersistence");
 1568 | 		if (persistence === void 0) return void 0;
 1569 | 		const stored = parentSource === void 0 ? void 0 : {
 1570 | 			...parentSource,
 1571 | 			events: session.snapshotEvents()
 1572 | 		};
 1573 | 		return {
 1574 | 			handle: await persistence.create(session.header, {
 1575 | 				inheritedEventCount: session.inheritedEventCount,
 1576 | 				...stored === void 0 ? {} : { parentSource: stored },
 1577 | 				...signal === void 0 ? {} : { signal }
 1578 | 			}),
 1579 | 			storedCount: stored?.events.length ?? 0
 1580 | 		};
 1581 | 	}
 1582 | 	/**
 1583 | 	* Durably store the session events appended since the last stored cursor.
 1584 | 	* @param stored - the session's owned handle and stored cursor, if any.
 1585 | 	* @param session - the unpublished session whose suffix is stored.
 1586 | 	*/
 1587 | 	async appendUnstoredSuffix(stored, session) {
 1588 | 		if (stored === void 0) return;
 1589 | 		const suffix = session.snapshotEvents(SessionLogOffset(stored.storedCount));
 1590 | 		if (suffix.length > 0) await stored.handle.append(suffix);
 1591 | 		stored.storedCount += suffix.length;
 1592 | 	}
 1593 | 	/**
 1594 | 	* Create an owned agent on a caller-supplied session id.
 1595 | 	* @param ownerCtx - caller context that structurally owns the lifecycle.
 1596 | 	* @param options - identities, optional live parent, session seed/metadata, loop options, setup, and cancellation.
 1597 | 	* @returns the published handle.
 1598 | 	*/
 1599 | 	async createAgent(ownerCtx, options) {
 1600 | 		const preparation = SessionPreparation.create(this.runtime.ctx.sessions.prepare(options.sessionId, {
 1601 | 			...options.seed === void 0 ? {} : { seed: options.seed },
 1602 | 			...options.meta === void 0 ? {} : { meta: options.meta },
 1603 | 			...options.inheritedEventCount === void 0 ? {} : { inheritedEventCount: options.inheritedEventCount }
 1604 | 		}));
 1605 | 		const published = (async () => {
 1606 | 			const env_2 = {
 1607 | 				stack: [],
 1608 | 				error: void 0,
 1609 | 				hasError: false
 1610 | 			};
 1611 | 			try {
 1612 | 				const ownedPreparation = __addDisposableResource(env_2, preparation, false);
 1613 | 				const stored = options.signal === void 0 ? await this.createStoredSession(ownedPreparation.session, void 0, options.parentSource) : await raceAbortCall(() => this.createStoredSession(ownedPreparation.session, options.signal, options.parentSource), options.signal, options.sessionId, (abandoned) => {
 1614 | 					abandoned?.handle.close().catch(() => {});
 1615 | 				});
 1616 | 				return await this.initializeAgent(ownerCtx, {
 1617 | 					session: ownedPreparation.session,
 1618 | 					stored,
 1619 | 					agentOptions: options.agentOptions ?? {},
 1620 | 					setup: options.setup,
 1621 | 					signal: options.signal,
 1622 | 					source: "startup"
 1623 | 				});
 1624 | 			} catch (e_2) {
 1625 | 				env_2.error = e_2;
 1626 | 				env_2.hasError = true;
 1627 | 			} finally {
 1628 | 				__disposeResources(env_2);
 1629 | 			}
 1630 | 		})();
 1631 | 		this.ownership.trackWrapper(published);
 1632 | 		return published;
 1633 | 	}
 1634 | 	/**
 1635 | 	* Resume an owned agent from the configured persistence service.
 1636 | 	* @param ownerCtx - caller context that owns load, setup, and the live lifecycle.
 1637 | 	* @param options - persisted identity, optional live parent, loop options, setup, and cancellation.
 1638 | 	* @returns the published handle.
 1639 | 	*/
 1640 | 	async resume(ownerCtx, options) {
 1641 | 		const persistence = this.runtime.ctx.get("sessionPersistence");
 1642 | 		if (persistence === void 0) throw new Error("cannot resume: session persistence is not configured (load a dsh-session-persistence backend)");
 1643 | 		return this.resumeWith(ownerCtx, persistence, options);
 1644 | 	}
 1645 | 	/** Resume through an explicit persistence handle used by the deferred config path. */
 1646 | 	resumeWith(ownerCtx, persistence, options) {
 1647 | 		const id = options.resumeSessionId;
 1648 | 		const published = (async () => {
 1649 | 			const ownerAbort = new AbortController();
 1650 | 			const unfollowOwner = ownerCtx.effect(() => () => {
 1651 | 				ownerAbort.abort(/* @__PURE__ */ new Error(`agent "${id}" setup aborted: owner disposed during setup`));
 1652 | 			}, `agentLoop.resume-load(${id})`);
 1653 | 			const fused = AbortSignal.any([
 1654 | 				...options.signal === void 0 ? [] : [options.signal],
 1655 | 				ownerAbort.signal,
 1656 | 				this.ownership.signal
 1657 | 			]);
 1658 | 			let handle;
 1659 | 			let stored;
 1660 | 			let preparation;
 1661 | 			try {
 1662 | 				try {
 1663 | 					handle = await raceAbortCall(() => persistence.open(id, "write", { signal: fused }), fused, id, (abandoned) => {
 1664 | 						abandoned.close();
 1665 | 					});
 1666 | 					const coldRead = await handle.read(0, void 0, { signal: fused });
 1667 | 					fused.throwIfAborted();
 1668 | 					const persisted = coldRead.events;
 1669 | 					const closers = interruptedTurnClosers(persisted);
 1670 | 					if (closers.length > 0) await handle.append(closers);
 1671 | 					preparation = SessionPreparation.create(this.runtime.ctx.sessions.prepare(id, {
 1672 | 						seed: [...persisted, ...closers],
 1673 | 						meta: structuredClone(handle.header),
 1674 | 						inheritedEventCount: handle.inheritedEventCount,
 1675 | 						eventState: coldRead.eventState
 1676 | 					}));
 1677 | 					stored = {
 1678 | 						handle,
 1679 | 						storedCount: persisted.length + closers.length
 1680 | 					};
 1681 | 					await this.appendUnstoredSuffix(stored, preparation.session);
 1682 | 				} finally {
 1683 | 					await unfollowOwner();
 1684 | 				}
 1685 | 				ownerCtx.fiber.assertActive();
 1686 | 				if (!this.ownership.isActive()) throw new Error("agent loop is not active");
 1687 | 				const owned = stored;
 1688 | 				handle = void 0;
 1689 | 				return await this.initializeAgent(ownerCtx, {
 1690 | 					session: preparation.session,
 1691 | 					stored: owned,
 1692 | 					agentOptions: options.agentOptions ?? {},
 1693 | 					setup: options.setup,
 1694 | 					signal: options.signal,
 1695 | 					source: "resume"
 1696 | 				});
 1697 | 			} finally {
 1698 | 				preparation?.[Symbol.dispose]();
 1699 | 				await handle?.close().catch(() => {});
 1700 | 			}
 1701 | 		})();
 1702 | 		this.ownership.trackWrapper(published);
 1703 | 		return published;
 1704 | 	}
 1705 | };
 1706 | //#endregion
 1707 | export { AgentLoop, AgentLoop as default, CONFIGURED_AGENT_IDENTITIES_KEY, DEFAULT_MAX_PARALLEL_TOOL_CALLS };
 1708 | 