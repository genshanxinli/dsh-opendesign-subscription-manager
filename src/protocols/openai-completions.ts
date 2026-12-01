import {
  attributionHeaders,
  LlmError,
  type ContentBlock,
  type GenerateOptions,
  type RequestMessage,
  type StreamChunk,
  type TokenUsage,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { fallbackImagePlaceholder, type ResolvedImageContext } from './images.ts'
import { extractUsageCost, parseSseStream, throwHttpLlmError, type UpstreamCostMeta } from './sse.ts'

export type { UpstreamCostMeta } from './sse.ts'

export interface ProtocolCallContext {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly options: GenerateOptions
  readonly resolvedImages?: ResolvedImageContext
  readonly onHeaders?: (headers: Headers) => void
  readonly onCost?: (meta: UpstreamCostMeta) => void
  readonly fetchImpl?: typeof fetch
}

function projectMessages(
  options: GenerateOptions,
  resolvedImages?: ResolvedImageContext,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  let pendingToolImageParts: Array<Record<string, unknown>> = []

  const flushToolImages = (): void => {
    if (pendingToolImageParts.length > 0) {
      out.push({ role: 'user', content: pendingToolImageParts })
      pendingToolImageParts = []
    }
  }

  if (options.system?.trim()) {
    out.push({ role: 'system', content: options.system })
  }

  for (const msg of options.messages as readonly RequestMessage[]) {
    if (msg.role !== 'tool') {
      flushToolImages()
    }

    if (msg.role === 'system') {
      const text = msg.content
        .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
        .map(b => b.text)
        .join('\n')
      if (text) out.push({ role: 'system', content: text })
      continue
    }

    if (msg.role === 'developer') {
      const text = msg.content
        .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
        .map(b => b.text)
        .join('\n')
      if (text) out.push({ role: 'developer', content: text })
      continue
    }

    if (msg.role === 'user') {
      const textOnly = msg.content.every(b => b.type === 'text')
      if (textOnly) {
        const text = msg.content
          .map(b => (b as Extract<ContentBlock, { type: 'text' }>).text)
          .join('\n')
        out.push({ role: 'user', content: text })
      } else {
        const parts: Array<Record<string, unknown>> = []
        for (const block of msg.content) {
          if (block.type === 'text') parts.push({ type: 'text', text: block.text })
          else if (block.type === 'file') parts.push({ type: 'text', text: `[file: ${block.attachment.name}]` })
          else if (block.type === 'image') {
            const img = block.offloaded !== true
              ? resolvedImages?.images.get(String(block.attachment.attachmentId))
              : undefined
            if (img) {
              parts.push({ type: 'text', text: img.handleText })
              parts.push({
                type: 'image_url',
                image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
              })
            } else {
              parts.push({ type: 'text', text: fallbackImagePlaceholder(block, resolvedImages) })
            }
          }
        }
        out.push({ role: 'user', content: parts })
      }
      continue
    }

    if (msg.role === 'assistant') {
      const texts: string[] = []
      const toolCalls: Array<Record<string, unknown>> = []
      for (const block of msg.content) {
        if (block.type === 'text') texts.push(block.text)
        else if (block.type === 'tool-call') {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: { name: block.name, arguments: block.arguments },
          })
        }
      }
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: texts.length > 0 ? texts.join('') : null,
      }
      if (toolCalls.length > 0) entry.tool_calls = toolCalls
      out.push(entry)
      continue
    }

    if (msg.role === 'tool') {
      const textParts: string[] = []
      for (const block of msg.content) {
        if (block.type === 'text') {
          textParts.push(block.text)
        } else if (block.type === 'file') {
          textParts.push(`[file: ${block.attachment.name}]`)
        } else if (block.type === 'image') {
          const img = block.offloaded !== true
            ? resolvedImages?.images.get(String(block.attachment.attachmentId))
            : undefined
          if (img) {
            textParts.push(img.handleText)
            pendingToolImageParts.push({ type: 'text', text: img.handleText })
            pendingToolImageParts.push({
              type: 'image_url',
              image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
            })
          } else {
            textParts.push(fallbackImagePlaceholder(block, resolvedImages))
          }
        }
      }
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: textParts.join('\n'),
      })
    }
  }
  flushToolImages()
  return out
}

export async function* streamOpenAiCompletions(ctx: ProtocolCallContext): AsyncIterable<StreamChunk> {
  const fetchFn = ctx.fetchImpl ?? fetch
  const endpoint = `${ctx.baseUrl}/chat/completions`

  const body: Record<string, unknown> = {
    model: ctx.model,
    messages: projectMessages(ctx.options, ctx.resolvedImages),
    stream: true,
    stream_options: { include_usage: true },
  }
  if (ctx.options.maxTokens !== undefined) body.max_tokens = ctx.options.maxTokens
  if (ctx.options.temperature !== undefined) body.temperature = ctx.options.temperature
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop = ctx.options.stop
  if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== 'off') {
    body.reasoning_effort = ctx.options.reasoningEffort
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }))
  }

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      ...attributionHeaders(),
      'content-type': 'application/json',
      authorization: `Bearer ${ctx.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: ctx.options.signal,
  })

  ctx.onHeaders?.(res.headers)
  if (!res.ok) await throwHttpLlmError(res, 'OpenDesign (openai-completions)')
  if (!res.body) throw new LlmError('Empty response body from OpenDesign', 'PROVIDER_ERROR' as never)

  let nextIndex = 0
  let textIndex: number | undefined
  let textAcc = ''
  let reasoningIndex: number | undefined
  let reasoningAcc = ''
  const toolCalls = new Map<number, { blockIndex: number; id: ToolCallId; name: string; args: string }>()
  let finishReason: 'stop' | 'tool-calls' | 'max-tokens' = 'stop'
  let usage: TokenUsage | undefined

  const closeOpenBlocks = function* (): Generator<StreamChunk> {
    if (reasoningIndex !== undefined) {
      yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningAcc } }
      reasoningIndex = undefined
    }
    if (textIndex !== undefined) {
      yield { type: 'block-end', index: textIndex, block: { type: 'text', text: textAcc } }
      textIndex = undefined
    }
    for (const tc of toolCalls.values()) {
      yield {
        type: 'block-end',
        index: tc.blockIndex,
        block: { type: 'tool-call', id: tc.id, name: tc.name, arguments: tc.args },
      }
    }
    toolCalls.clear()
  }

  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === '[DONE]') break
    let parsed: {
      id?: string
      choices?: Array<{
        delta?: {
          content?: string | null
          reasoning_content?: string | null
          reasoning?: string | null
          tool_calls?: Array<{
            index?: number
            id?: string
            function?: { name?: string; arguments?: string }
          }>
        }
        finish_reason?: string | null
      }>
      usage?: {
        prompt_tokens?: number
        completion_tokens?: number
        total_tokens?: number
        prompt_tokens_details?: { cached_tokens?: number }
        completion_tokens_details?: { reasoning_tokens?: number }
      }
    }
    try {
      parsed = JSON.parse(ev.data) as typeof parsed
    } catch {
      continue
    }

    if (parsed.usage) {
      const promptTokens = parsed.usage.prompt_tokens ?? 0
      const cached = parsed.usage.prompt_tokens_details?.cached_tokens ?? 0
      const uncachedInput = Math.max(0, promptTokens - cached)
      const outputTokens = parsed.usage.completion_tokens ?? 0
      const reasoningTokens = parsed.usage.completion_tokens_details?.reasoning_tokens
      usage = {
        inputTokens: uncachedInput,
        outputTokens,
        ...(parsed.usage.total_tokens !== undefined ? { totalTokens: parsed.usage.total_tokens } : {}),
        ...(cached > 0 ? { cacheReadTokens: cached } : {}),
        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      }
      const costMeta = extractUsageCost(parsed.usage, typeof parsed.id === 'string' ? parsed.id : undefined)
      if (costMeta) ctx.onCost?.(costMeta)
    } else if (typeof parsed.id === 'string' && parsed.id) {
      ctx.onCost?.({ requestId: parsed.id })
    }

    const choice = parsed.choices?.[0]
    if (!choice) continue

    if (choice.finish_reason === 'length') finishReason = 'max-tokens'
    else if (choice.finish_reason === 'tool_calls') finishReason = 'tool-calls'
    else if (choice.finish_reason === 'stop') finishReason = 'stop'

    const delta = choice.delta
    if (!delta) continue

    const reasoningDelta = delta.reasoning_content ?? delta.reasoning
    if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
      if (reasoningIndex === undefined) {
        reasoningIndex = nextIndex++
        yield { type: 'block-start', index: reasoningIndex, blockType: 'reasoning' }
      }
      reasoningAcc += reasoningDelta
      yield { type: 'reasoning-delta', index: reasoningIndex, text: reasoningDelta }
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      if (reasoningIndex !== undefined) {
        yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningAcc } }
        reasoningIndex = undefined
      }
      if (textIndex === undefined) {
        textIndex = nextIndex++
        yield { type: 'block-start', index: textIndex, blockType: 'text' }
      }
      textAcc += delta.content
      yield { type: 'text-delta', index: textIndex, text: delta.content }
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tcDelta of delta.tool_calls) {
        const slot = tcDelta.index ?? 0
        let entry = toolCalls.get(slot)
        if (!entry) {
          const blockIndex = nextIndex++
          const id = (tcDelta.id ?? `call_${slot}_${blockIndex}`) as ToolCallId
          const name = tcDelta.function?.name ?? ''
          entry = { blockIndex, id, name, args: '' }
          toolCalls.set(slot, entry)
          yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' }
        }
        if (tcDelta.function?.name && !entry.name) {
          entry.name = tcDelta.function.name
        }
        const argsDelta = tcDelta.function?.arguments ?? ''
        if (argsDelta.length > 0 || tcDelta.function?.name) {
          entry.args += argsDelta
          yield {
            type: 'tool-call-delta',
            index: entry.blockIndex,
            id: entry.id,
            ...(tcDelta.function?.name ? { name: tcDelta.function.name } : {}),
            argumentsDelta: argsDelta,
          }
        }
      }
    }
  }

  yield* closeOpenBlocks()
  if (usage) yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: finishReason } }
}
