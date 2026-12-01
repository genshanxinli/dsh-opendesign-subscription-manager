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
export declare function streamOpenAiCompletions(ctx: ProtocolCallContext): AsyncIterable<StreamChunk>;
