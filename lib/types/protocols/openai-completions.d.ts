import { type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { type ResolvedImageContext } from './images.ts';
import { type UpstreamCostMeta } from './sse.ts';
export type { UpstreamCostMeta } from './sse.ts';
export interface ProtocolCallContext {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly model: string;
    readonly options: GenerateOptions;
    readonly resolvedImages?: ResolvedImageContext;
    readonly onHeaders?: (headers: Headers) => void;
    readonly onCost?: (meta: UpstreamCostMeta) => void;
    readonly fetchImpl?: typeof fetch;
}
export declare function isPromptCacheKeyUnsupported(baseUrl: string): boolean;
export declare function markPromptCacheKeyUnsupported(baseUrl: string): void;
/** Test-only hook: forget every remembered unsupported endpoint. */
export declare function resetPromptCacheKeySupportCache(): void;
/**
 * DeepSeek-compatible cache slot id. The main turn and each auxiliary sidecar get
 * distinct keys so a session-title/summary request can never evict the conversation's
 * prefix cache.
 */
export declare function buildPromptCacheKey(sessionId: string | undefined, purpose?: string | undefined): string | undefined;
export declare function canonicalizeJson(value: unknown, ancestors?: WeakSet<object>): unknown;
/**
 * Deterministic tool projection: stable name sort plus recursive schema key sorting.
 * Plugin load order and object key insertion order must never change the request bytes,
 * otherwise DeepSeek's automatic prefix cache is invalidated on every turn.
 * Caller-owned arrays/objects are never mutated.
 */
export declare function buildToolEntries(tools: NonNullable<GenerateOptions['tools']>): Array<Record<string, unknown>>;
/**
 * A cache-key rejection is an HTTP 400 whose body names `prompt_cache_key` AND blames the
 * field's existence rather than its value. Anything else — including a malformed key —
 * keeps its normal error path: the turn fails loudly instead of permanently crippling the
 * endpoint.
 */
export declare function isPromptCacheKeyRejection(status: number, bodyText: string): boolean;
export declare function streamOpenAiCompletions(ctx: ProtocolCallContext): AsyncIterable<StreamChunk>;
