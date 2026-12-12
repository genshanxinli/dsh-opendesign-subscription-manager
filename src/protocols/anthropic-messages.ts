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
import type { ProtocolCallContext } from './openai-completions.ts'
import { fallbackImagePlaceholder, type ResolvedImageContext } from './images.ts'
import { collectSystemText, extractUsageCost, parseSseStream, throwHttpLlmError } from './sse.ts'

function resolveAnthropicMessagesUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  if (trimmed.endsWith('/v1')) return `${trimmed}/messages`
  return `${trimmed}/v1/messages`
}

function projectAnthropicMessages(
  options: GenerateOptions,
  resolvedImages?: ResolvedImageContext,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []

  const appendImageBlocks = (
    target: Array<Record<string, unknown>>,
    b: Extract<ContentBlock, { type: 'image' }>,
  ): void => {
    if (b.offloaded !== true) {
      const img = resolvedImages?.images.get(String(b.attachment.attachmentId))
      if (img) {
        target.push({ type: 'text', text: img.handleText })
        target.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mediaType,
            data: img.base64,
          },
        })
        return
      }
    }
    target.push({ type: 'text', text: fallbackImagePlaceholder(b, resolvedImages) })
  }

  for (const msg of options.messages as readonly RequestMessage[]) {
    if (msg.role === 'system') continue

    if (msg.role === 'user' || msg.role === 'developer') {
      const blocks: Array<Record<string, unknown>> = []
      for (const b of msg.content) {
        if (b.type === 'text') blocks.push({ type: 'text', text: b.text })
        else if (b.type === 'file') blocks.push({ type: 'text', text: `[file: ${b.attachment.name}]` })
        else if (b.type === 'image') appendImageBlocks(blocks, b)
      }
      if (blocks.length > 0) {
        const prev = out[out.length - 1]
        if (prev?.role === 'user' && Array.isArray(prev.content)) {
          (prev.content as Array<Record<string, unknown>>).push(...blocks)
        } else {
          out.push({ role: 'user', content: blocks })
        }
      }
      continue
    }

    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = []
      for (const b of msg.content) {
        if (b.type === 'text') blocks.push({ type: 'text', text: b.text })
        else if (b.type === 'reasoning') {
          // Deliberately not replayed. Anthropic accepts a `thinking` block only with the
          // `signature` its own stream issued, and this adapter never stored one (the
          // terminal chunk carries no replay envelope), so forwarding bare text would be
          // rejected as an unsigned thinking block. The block is skipped explicitly so a
          // reasoning-only assistant turn still yields no empty message below, and every
          // existing text / tool_use projection stays byte-identical.
          continue
        }
        else if (b.type === 'tool-call') {
          let inputObj: unknown = {}
          try {
            inputObj = b.arguments ? JSON.parse(b.arguments) : {}
          } catch {
            inputObj = { raw: b.arguments }
          }
          blocks.push({
            type: 'tool_use',
            id: b.id,
            name: b.name,
            input: inputObj,
          })
        }
      }
      if (blocks.length > 0) out.push({ role: 'assistant', content: blocks })
      continue
    }

    if (msg.role === 'tool') {
      const hasImage = msg.content.some(b => b.type === 'image')
      let toolContent: string | Array<Record<string, unknown>>
      if (!hasImage) {
        toolContent = msg.content
          .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
          .map(b => b.text)
          .join('\n')
      } else {
        const toolBlocks: Array<Record<string, unknown>> = []
        for (const b of msg.content) {
          if (b.type === 'text') toolBlocks.push({ type: 'text', text: b.text })
          else if (b.type === 'file') toolBlocks.push({ type: 'text', text: `[file: ${b.attachment.name}]` })
          else if (b.type === 'image') appendImageBlocks(toolBlocks, b)
        }
        toolContent = toolBlocks
      }
      const block: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: toolContent,
        ...(msg.isError ? { is_error: true } : {}),
      }
      const prev = out[out.length - 1]
      if (prev?.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as Array<Record<string, unknown>>).push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
    }
  }

  // Add ephemeral cache breakpoint on the second-to-last turn to maximize Anthropic prompt caching.
  if (out.length >= 2) {
    const target = out[out.length - 2]
    if (target && Array.isArray(target.content) && target.content.length > 0) {
      const lastBlock = target.content[target.content.length - 1] as Record<string, unknown>
      lastBlock.cache_control = { type: 'ephemeral' }
    }
  }

  return out
}

export async function* streamAnthropicMessages(ctx: ProtocolCallContext): AsyncIterable<StreamChunk> {
  const fetchFn = ctx.fetchImpl ?? fetch
  const endpoint = resolveAnthropicMessagesUrl(ctx.baseUrl)
  const systemText = collectSystemText(ctx.options)

  const thinkingBudgets: Record<string, number> = {
    low: 2048,
    medium: 8192,
    high: 16384,
    max: 32768,
  }
  const thinkingBudget = ctx.options.reasoningEffort && ctx.options.reasoningEffort !== 'off'
    ? (thinkingBudgets[ctx.options.reasoningEffort] ?? 8192)
    : undefined
  const baseMaxTokens = ctx.options.maxTokens ?? 8192
  const maxTokens = thinkingBudget !== undefined && baseMaxTokens <= thinkingBudget
    ? thinkingBudget + 4096
    : baseMaxTokens

  const body: Record<string, unknown> = {
    model: ctx.model,
    max_tokens: maxTokens,
    messages: projectAnthropicMessages(ctx.options, ctx.resolvedImages),
    stream: true,
  }
  if (thinkingBudget !== undefined) {
    body.thinking = { type: 'enabled', budget_tokens: thinkingBudget }
  }
  if (systemText) {
    body.system = [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }]
  }
  if (ctx.options.temperature !== undefined) body.temperature = ctx.options.temperature
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop_sequences = ctx.options.stop
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map((t, idx, arr) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
      ...(idx === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
    }))
  }

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      ...attributionHeaders(),
      'content-type': 'application/json',
      'x-api-key': ctx.apiKey,
      authorization: `Bearer ${ctx.apiKey}`,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: ctx.options.signal,
  })

  ctx.onHeaders?.(res.headers)
  if (!res.ok) await throwHttpLlmError(res, 'OpenDesign (anthropic-messages)')
  if (!res.body) throw new LlmError('Empty response body from OpenDesign', 'PROVIDER_ERROR' as never)

  const activeBlocks = new Map<number, {
    kind: 'text' | 'thinking' | 'tool_use'
    text: string
    id?: ToolCallId
    name?: string
    args: string
  }>()
  let finishReason: 'stop' | 'tool-calls' | 'max-tokens' = 'stop'
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0

  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === '[DONE]') break
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(ev.data) as Record<string, unknown>
    } catch {
      continue
    }

    const type = typeof parsed.type === 'string' ? parsed.type : ev.event
    if (type === 'message_start') {
      const msg = parsed.message as {
        id?: string
        usage?: {
          input_tokens?: number
          output_tokens?: number
          cache_read_input_tokens?: number
          cache_creation_input_tokens?: number
        }
      } | undefined
      if (msg?.usage) {
        inputTokens = msg.usage.input_tokens ?? 0
        outputTokens = msg.usage.output_tokens ?? 0
        cacheReadTokens = msg.usage.cache_read_input_tokens ?? 0
        cacheWriteTokens = msg.usage.cache_creation_input_tokens ?? 0
        const costMeta = extractUsageCost(msg.usage, typeof msg.id === 'string' ? msg.id : undefined)
        if (costMeta) ctx.onCost?.(costMeta)
      } else if (typeof msg?.id === 'string' && msg.id) {
        ctx.onCost?.({ requestId: msg.id })
      }
    } else if (type === 'content_block_start') {
      const index = typeof parsed.index === 'number' ? parsed.index : 0
      const cb = parsed.content_block as { type?: string; id?: string; name?: string } | undefined
      if (cb?.type === 'thinking') {
        activeBlocks.set(index, { kind: 'thinking', text: '', args: '' })
        yield { type: 'block-start', index, blockType: 'reasoning' }
      } else if (cb?.type === 'tool_use') {
        const id = (cb.id ?? `tool_${index}`) as ToolCallId
        const name = cb.name ?? ''
        activeBlocks.set(index, { kind: 'tool_use', text: '', id, name, args: '' })
        yield { type: 'block-start', index, blockType: 'tool-call' }
        if (name) yield { type: 'tool-call-delta', index, id, name, argumentsDelta: '' }
      } else {
        activeBlocks.set(index, { kind: 'text', text: '', args: '' })
        yield { type: 'block-start', index, blockType: 'text' }
      }
    } else if (type === 'content_block_delta') {
      const index = typeof parsed.index === 'number' ? parsed.index : 0
      const delta = parsed.delta as { type?: string; text?: string; thinking?: string; partial_json?: string } | undefined
      const state = activeBlocks.get(index)
      if (!state || !delta) continue
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        state.text += delta.text
        yield { type: 'text-delta', index, text: delta.text }
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        state.text += delta.thinking
        yield { type: 'reasoning-delta', index, text: delta.thinking }
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string' && state.id) {
        state.args += delta.partial_json
        yield { type: 'tool-call-delta', index, id: state.id, argumentsDelta: delta.partial_json }
      }
    } else if (type === 'content_block_stop') {
      const index = typeof parsed.index === 'number' ? parsed.index : 0
      const state = activeBlocks.get(index)
      if (!state) continue
      activeBlocks.delete(index)
      if (state.kind === 'thinking') {
        yield { type: 'block-end', index, block: { type: 'reasoning', text: state.text } }
      } else if (state.kind === 'tool_use' && state.id) {
        yield {
          type: 'block-end',
          index,
          block: { type: 'tool-call', id: state.id, name: state.name ?? '', arguments: state.args || '{}' },
        }
      } else {
        yield { type: 'block-end', index, block: { type: 'text', text: state.text } }
      }
    } else if (type === 'message_delta') {
      const delta = parsed.delta as { stop_reason?: string } | undefined
      if (delta?.stop_reason === 'tool_use') finishReason = 'tool-calls'
      else if (delta?.stop_reason === 'max_tokens') finishReason = 'max-tokens'
      else if (delta?.stop_reason === 'end_turn') finishReason = 'stop'
      const u = parsed.usage as {
        output_tokens?: number
        input_tokens?: number
        cache_read_input_tokens?: number
        cache_creation_input_tokens?: number
      } | undefined
      if (u?.output_tokens !== undefined) outputTokens = u.output_tokens
      if (u?.input_tokens !== undefined) inputTokens = u.input_tokens
      if (u?.cache_read_input_tokens !== undefined) cacheReadTokens = u.cache_read_input_tokens
      if (u?.cache_creation_input_tokens !== undefined) cacheWriteTokens = u.cache_creation_input_tokens
      const costMeta = extractUsageCost(u)
      if (costMeta) ctx.onCost?.(costMeta)
    } else if (type === 'error') {
      const errObj = parsed.error as { message?: string } | undefined
      throw new LlmError(errObj?.message ?? 'Anthropic stream error', 'PROVIDER_ERROR' as never)
    }
  }

  const usage: TokenUsage = {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
  }
  yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: finishReason } }
}
