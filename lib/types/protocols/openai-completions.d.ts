import { type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';
export interface ProtocolCallContext {
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly model: string;
    readonly options: GenerateOptions;
    readonly onHeaders?: (headers: Headers) => void;
    readonly fetchImpl?: typeof fetch;
}
export declare function streamOpenAiCompletions(ctx: ProtocolCallContext): AsyncIterable<StreamChunk>;
