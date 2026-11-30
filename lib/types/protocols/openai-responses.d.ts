import { type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { ProtocolCallContext } from './openai-completions.ts';
export declare function streamOpenAiResponses(ctx: ProtocolCallContext): AsyncIterable<StreamChunk>;
