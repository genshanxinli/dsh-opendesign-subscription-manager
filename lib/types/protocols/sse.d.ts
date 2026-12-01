import type { BuiltinLlmFailureCode, ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm';
export interface SseEvent {
    event?: string;
    data: string;
}
export declare function parseSseStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseEvent>;
export declare function parseRetryAfterMs(headers: Headers): number | undefined;
export declare function mapHttpFailureCode(status: number): BuiltinLlmFailureCode;
export declare function throwHttpLlmError(res: Response, label: string): Promise<never>;
export declare function flattenText(blocks: readonly ContentBlock[]): string;
export declare function collectSystemText(options: Pick<GenerateOptions, 'system' | 'messages'>): string | undefined;
export interface UpstreamCostMeta {
    readonly cost?: number;
    readonly currency?: string;
    readonly requestId?: string;
    readonly costBreakdown?: {
        readonly input?: number;
        readonly cacheRead?: number;
        readonly cacheWrite?: number;
        readonly output?: number;
    };
}
export declare function extractUsageCost(usageObj: unknown, requestId?: string): UpstreamCostMeta | undefined;
export declare function extractHeaderMeta(headers: Headers): UpstreamCostMeta | undefined;
export declare function isRetryableFailoverError(error: unknown): boolean;
