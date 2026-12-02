    1 | /**
    2 |  * Replay-safe, model-free tool-result pruning service.
    3 |  *
    4 |  * @module @deepseek-ai/dsh-compaction-tool-result-pruner
    5 |  */
    6 | import { Context, Service } from '@deepseek-ai/cordis';
    7 | import z from '@deepseek-ai/schemastery';
    8 | import type { ContentBlock } from '@deepseek-ai/dsh-llm';
    9 | import type { Session } from '@deepseek-ai/dsh-session';
   10 | import type { PruneResult, ResolvedConfig, ToolResultPruneConfig } from './types.ts';
   11 | export { codePointLength, DEFAULTS, PRUNE_MARKER, resolveConfig } from './config.ts';
   12 | export type { PrunedEntry, PruneResult, ResolvedConfig, ToolResultPruneConfig, } from './types.ts';
   13 | declare module '@deepseek-ai/cordis' {
   14 |     interface Context {
   15 |         toolResultPruner: ToolResultPruner;
   16 |     }
   17 | }
   18 | /** Deterministic head/middle/tail pruning for current tool-result surface nodes. */
   19 | export declare class ToolResultPruner extends Service {
   20 |     static inject: string[];
   21 |     static Config: z<ToolResultPruneConfig>;
   22 |     /** Resolved and immutable character budgets. */
   23 |     readonly config: ResolvedConfig;
   24 |     constructor(ctx: Context, config?: ToolResultPruneConfig);
   25 |     /**
   26 |      * Measure text content in Unicode code points; non-text blocks cost zero.
   27 |      * @param blocks - tool-result content to measure.
   28 |      * @returns total Unicode code points across text blocks.
   29 |      */
   30 |     measureContent(blocks: readonly ContentBlock[]): number;
   31 |     /**
   32 |      * Replace an over-budget text middle while retaining rich-block order.
   33 |      * Text slicing is by Unicode code point, not UTF-16 code unit, so a retained
   34 |      * boundary cannot split a surrogate pair. Grapheme clusters may still split.
   35 |      * @param blocks - original tool-result content.
   36 |      * @returns pruned content, or `null` when the text is within budget.
   37 |      */
   38 |     pruneContent(blocks: readonly ContentBlock[]): ContentBlock[] | null;
   39 |     /**
   40 |      * Prune every over-budget tool result from one stable current-surface snapshot.
   41 |      * Each replacement preserves the complete event data except for `content`,
   42 |      * cites the shadowed node so replay can recover the replacement input, and is
   43 |      * immediately preceded by a `compaction/prune` shadow-price event pricing the
   44 |      * shadowed node through the injected token meter, so pure consumers can
   45 |      * subtract it without per-node state.
   46 |      * @param session - session whose current surface is rewritten.
   47 |      * @returns landed replacements and aggregate Unicode-code-point savings.
   48 |      * @throws when the session rejects a replacement; replacements committed
   49 |      * earlier in the pass remain durable.
   50 |      */
   51 |     pruneSession(session: Session): PruneResult;
   52 | }
   53 | export default ToolResultPruner;
   54 | //# sourceMappingURL=index.d.ts.map