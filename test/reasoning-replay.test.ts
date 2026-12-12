import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, MessageId, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import {
  streamOpenAiCompletions,
  type ProtocolCallContext,
} from '../src/protocols/openai-completions.ts'
import { streamAnthropicMessages } from '../src/protocols/anthropic-messages.ts'
import { streamOpenAiResponses } from '../src/protocols/openai-responses.ts'

function sseResponse(events: string[]): Response {
  const payload = events.join('\n\n') + '\n\n'
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

async function collectChunks(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

function capturingFetch(events: string[]): { bodies: string[]; fetchImpl: typeof fetch } {
  const bodies: string[] = []
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(typeof init?.body === 'string' ? init.body : '')
    return sseResponse(events)
  }) as typeof fetch
  return { bodies, fetchImpl }
}

/** A two-turn history: the assistant already reasoned, called a tool, and got a result. */
function multiTurnRequest(model: string, overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'opendesign',
    model,
    messages: [
      {
        id: 'u1' as MessageId,
        role: 'user',
        content: [{ type: 'text', text: 'List the repo root.' }],
        source: { kind: 'user' },
      },
      {
        id: 'a1' as MessageId,
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'The user wants a listing. I should call ls on the root.' },
          { type: 'tool-call', id: 'call_1' as ToolCallId, name: 'ls', arguments: '{"path":"."}' },
        ],
        source: { kind: 'model', provider: 'opendesign', model },
      },
      {
        id: 't1' as MessageId,
        role: 'tool',
        content: [{ type: 'text', text: 'README.md\nsrc' }],
        source: { kind: 'tool', callId: 'call_1' as ToolCallId },
        toolCallId: 'call_1' as ToolCallId,
      },
    ],
    ...overrides,
  }
}

function context(
  fetchImpl: typeof fetch,
  model: string,
  overrides: { options?: GenerateOptions; baseUrl?: string } = {},
): ProtocolCallContext {
  return {
    baseUrl: overrides.baseUrl ?? 'https://replay-test.open-design.ai/v1',
    apiKey: 'sk-test',
    model,
    options: overrides.options ?? multiTurnRequest(model),
    fetchImpl,
  }
}

const SIMPLE_EVENTS = [
  'data: {"choices":[{"delta":{"content":"ok"}}]}',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":1,"total_tokens":11}}',
  'data: [DONE]',
]

function assistantEntry(body: Record<string, unknown>): Record<string, unknown> {
  const messages = body.messages as Array<Record<string, unknown>>
  const entry = messages.find(m => m.role === 'assistant')
  assert.ok(entry, 'the request must replay the assistant turn')
  return entry
}

describe('openai-completions reasoning replay (P0-1)', () => {
  it('replays prior assistant reasoning as reasoning_content for a DeepSeek model', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    assert.equal(captured.bodies.length, 1)
    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const assistant = assistantEntry(body)
    assert.equal(
      assistant.reasoning_content,
      'The user wants a listing. I should call ls on the root.',
    )
    // The visible text and the tool call must keep their existing shapes.
    assert.equal(assistant.content, null)
    const toolCalls = assistant.tool_calls as Array<Record<string, unknown>>
    assert.equal(toolCalls.length, 1)
    assert.equal((toolCalls[0]!.function as Record<string, unknown>).name, 'ls')
  })

  it('joins every reasoning block in stream order and keeps text beside it', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    const options = multiTurnRequest('deepseek-v4.1-flash-eco')
    const assistant = options.messages[1] as Extract<GenerateOptions['messages'][number], { role: 'assistant' }>
    const patched: GenerateOptions = {
      ...options,
      messages: [
        options.messages[0]!,
        {
          ...assistant,
          content: [
            { type: 'reasoning', text: 'First thought. ' },
            { type: 'text', text: 'Looking now.' },
            { type: 'reasoning', text: 'Second thought.' },
          ],
        },
        options.messages[2]!,
      ],
    }
    await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash-eco', { options: patched })))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const entry = assistantEntry(body)
    assert.equal(entry.reasoning_content, 'First thought. Second thought.')
    assert.equal(entry.content, 'Looking now.')
  })

  it('omits reasoning_content entirely when no turn produced reasoning (byte-stable history)', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    const options = multiTurnRequest('deepseek-v4.1-flash')
    const asst = options.messages[1] as Extract<GenerateOptions['messages'][number], { role: 'assistant' }>
    const patched: GenerateOptions = {
      ...options,
      messages: [
        options.messages[0]!,
        {
          ...asst,
          content: [
            { type: 'text', text: 'No thinking needed.' },
            { type: 'tool-call', id: 'call_1' as ToolCallId, name: 'ls', arguments: '{}' },
          ],
        },
        options.messages[2]!,
      ],
    }
    await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash', { options: patched })))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const entry = assistantEntry(body)
    assert.equal('reasoning_content' in entry, false)
  })

  it('never sends reasoning_content to a non-DeepSeek model on the same route', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'glm-5.3-flash')))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const entry = assistantEntry(body)
    assert.equal('reasoning_content' in entry, false)
  })

  it('ignores whitespace-only reasoning instead of sending an empty field', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    const options = multiTurnRequest('deepseek-v4.1-flash')
    const asst = options.messages[1] as Extract<GenerateOptions['messages'][number], { role: 'assistant' }>
    const patched: GenerateOptions = {
      ...options,
      messages: [
        options.messages[0]!,
        { ...asst, content: [{ type: 'reasoning', text: '   \n  ' }] },
        options.messages[2]!,
      ],
    }
    await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash', { options: patched })))

    const entry = assistantEntry(JSON.parse(captured.bodies[0]!) as Record<string, unknown>)
    assert.equal('reasoning_content' in entry, false)
  })
})

describe('assistant reasoning projection stays safe on the other two protocols', () => {
  it('anthropic-messages skips unsigned reasoning but keeps text and tool_use intact', async () => {
    const captured = capturingFetch([
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}',
    ])
    await collectChunks(streamAnthropicMessages(context(captured.fetchImpl, 'claude-sonnet-4-5')))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const messages = body.messages as Array<Record<string, unknown>>
    const assistant = messages.find(m => m.role === 'assistant')
    assert.ok(assistant)
    const blocks = assistant.content as Array<Record<string, unknown>>
    assert.deepEqual(blocks.map(b => b.type), ['tool_use'])
    assert.equal('thinking' in blocks[0]!, false)
  })

  it('anthropic-messages drops a reasoning-only assistant turn instead of emitting an empty message', async () => {
    const captured = capturingFetch([
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}',
    ])
    const options = multiTurnRequest('claude-sonnet-4-5')
    const asst = options.messages[1] as Extract<GenerateOptions['messages'][number], { role: 'assistant' }>
    const patched: GenerateOptions = {
      ...options,
      messages: [
        options.messages[0]!,
        { ...asst, content: [{ type: 'reasoning', text: 'private thought' }] },
        options.messages[2]!,
      ],
    }
    await collectChunks(streamAnthropicMessages(context(captured.fetchImpl, 'claude-sonnet-4-5', { options: patched })))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const messages = body.messages as Array<Record<string, unknown>>
    assert.equal(messages.some(m => m.role === 'assistant'), false)
  })

  it('openai-responses still projects text and function_call without a reasoning item', async () => {
    const captured = capturingFetch([
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"ok"}',
      'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":1,"output_tokens":1}}}',
    ])
    await collectChunks(streamOpenAiResponses(context(captured.fetchImpl, 'gpt-5')))

    const body = JSON.parse(captured.bodies[0]!) as Record<string, unknown>
    const input = body.input as Array<Record<string, unknown>>
    assert.equal(input.some(i => i.type === 'reasoning'), false)
    const call = input.find(i => i.type === 'function_call')
    assert.ok(call, 'function_call must survive reasoning-block skipping')
    assert.equal(call.name, 'ls')
  })
})

describe('openai-completions reasoning block lifecycle & finish_reason (P1-6)', () => {
  function blockTimeline(chunks: StreamChunk[]): string[] {
    return chunks
      .filter((c): c is Extract<StreamChunk, { type: 'block-start' | 'block-end' }> =>
        c.type === 'block-start' || c.type === 'block-end')
      .map(c => `${c.type === 'block-start' ? 'start' : 'end'}:${c.type === 'block-start' ? c.blockType : c.block.type}:${c.index}`)
  }

  it('closes the reasoning block before the first tool-call block opens', async () => {
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"reasoning_content":"need a tool"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{\\"path\\":\\".\\"}"}}]}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    assert.deepEqual(blockTimeline(chunks), [
      'start:reasoning:0',
      'end:reasoning:0',
      'start:tool-call:1',
      'end:tool-call:1',
    ])
  })

  it('keeps a tool call ordered after an interleaved second thinking segment opens later', async () => {
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"reasoning_content":"plan"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"delta":{"reasoning_content":"now verify"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const timeline = blockTimeline(chunks)
    // The first reasoning block must be closed before the tool call starts; the later
    // thinking segment is allowed to take the next index, but it must never leave the
    // first reasoning block open across the tool-call start.
    assert.deepEqual(timeline.slice(0, 3), ['start:reasoning:0', 'end:reasoning:0', 'start:tool-call:1'])
    assert.equal(timeline.filter(t => t === 'end:reasoning:0').length, 1, 'reasoning block closes exactly once')
  })

  it('keeps each interleaved reasoning segment free of the previous segment text', async () => {
    // Regression: the accumulator used to be initialised once per stream, so a second
    // thinking segment ended up carrying "plan" + "now verify". projectMessages() joins
    // every reasoning block into one `reasoning_content`, so that splice was replayed
    // upstream as a non-verbatim chain-of-thought.
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"reasoning_content":"plan"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"delta":{"reasoning_content":"now verify"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const reasoningTexts = chunks
      .filter((c): c is Extract<StreamChunk, { type: 'block-end' }> => c.type === 'block-end')
      .map(c => c.block)
      .filter(b => b.type === 'reasoning')
      .map(b => (b as Extract<typeof b, { type: 'reasoning' }>).text)

    assert.deepEqual(reasoningTexts, ['plan', 'now verify'],
      'each reasoning block carries only its own segment, never the previous one')
  })

  it('keeps each text segment free of the previous segment text', async () => {
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"content":"first"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"delta":{"content":"second"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const textBodies = chunks
      .filter((c): c is Extract<StreamChunk, { type: 'block-end' }> => c.type === 'block-end')
      .map(c => c.block)
      .filter(b => b.type === 'text')
      .map(b => (b as Extract<typeof b, { type: 'text' }>).text)

    assert.deepEqual(textBodies, ['first', 'second'],
      'each text block carries only its own segment, never the previous one')
  })

  it('upgrades a stop finish_reason to tool-calls when tool calls were streamed', async () => {
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const finish = chunks.find(c => c.type === 'finish')
    assert.ok(finish && finish.type === 'finish')
    assert.equal(finish.reason.kind, 'tool-calls')
  })

  it('leaves a plain stop without tool calls as stop', async () => {
    const captured = capturingFetch(SIMPLE_EVENTS)
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const finish = chunks.find(c => c.type === 'finish')
    assert.ok(finish && finish.type === 'finish')
    assert.equal(finish.reason.kind, 'stop')
  })

  it('does not override an explicit max-tokens finish when tool calls preceded it', async () => {
    const captured = capturingFetch([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ls","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}',
      'data: [DONE]',
    ])
    const chunks = await collectChunks(streamOpenAiCompletions(context(captured.fetchImpl, 'deepseek-v4.1-flash')))

    const finish = chunks.find(c => c.type === 'finish')
    assert.ok(finish && finish.type === 'finish')
    assert.equal(finish.reason.kind, 'max-tokens')
  })
})
