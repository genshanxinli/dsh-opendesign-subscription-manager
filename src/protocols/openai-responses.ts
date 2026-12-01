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

function projectResponsesInput(
  options: GenerateOptions,
  resolvedImages?: ResolvedImageContext,
): Array<Record<string, unknown>> {
  const input: Array<Record<string, unknown>> = []

  const hasResolvedImage = (content: readonly ContentBlock[]): boolean =>
    content.some(b =>
      b.type === 'image'
      && b.offloaded !== true
      && resolvedImages?.images.has(String(b.attachment.attachmentId)),
    )

  const buildMultimodalParts = (content: readonly ContentBlock[]): Array<Record<string, unknown>> => {
    const parts: Array<Record<string, unknown>> = []
    for (const b of content) {
      if (b.type === 'text') {
        parts.push({ type: 'input_text', text: b.text })
      } else if (b.type === 'file') {
        parts.push({ type: 'input_text', text: `[file: ${b.attachment.name}]` })
      } else if (b.type === 'image') {
        const img = b.offloaded !== true
          ? resolvedImages?.images.get(String(b.attachment.attachmentId))
          : undefined
        if (img) {
          parts.push({ type: 'input_text', text: img.handleText })
          parts.push({
            type: 'input_image',
            image_url: `data:${img.mediaType};base64,${img.base64}`,
          })
        } else {
          parts.push({ type: 'input_text', text: fallbackImagePlaceholder(b, resolvedImages) })
        }
      }
    }
    return parts
  }

  for (const msg of options.messages as readonly RequestMessage[]) {
    if (msg.role === 'system') continue
    if (msg.role === 'developer' || msg.role === 'user') {
      if (hasResolvedImage(msg.content)) {
        input.push({ role: msg.role, content: buildMultimodalParts(msg.content) })
      } else {
        const text = msg.content
          .map((b) => {
            if (b.type === 'text') return b.text
            if (b.type === 'file') return `[file: ${b.attachment.name}]`
            if (b.type === 'image') return fallbackImagePlaceholder(b, resolvedImages)
            return ''
          })
          .filter(Boolean)
          .join('\n')
        input.push({ role: msg.role, content: text })
      }
      continue
    }
    if (msg.role === 'assistant') {
      const text = msg.content
        .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
        .map(b => b.text)
        .join('')
      if (text) {
        input.push({ role: 'assistant', content: text })
      }
      for (const block of msg.content) {
        if (block.type === 'tool-call') {
          input.push({
            type: 'function_call',
            call_id: block.id,
            name: block.name,
            arguments: block.arguments,
          })
        }
      }
      continue
    }
    if (msg.role === 'tool') {
      if (hasResolvedImage(msg.content)) {
        input.push({
          type: 'function_call_output',
          call_id: msg.toolCallId,
          output: buildMultimodalParts(msg.content),
        })
      } else {
        const text = msg.content
          .map((b) => {
            if (b.type === 'text') return b.text
            if (b.type === 'file') return `[file: ${b.attachment.name}]`
            if (b.type === 'image') return fallbackImagePlaceholder(b, resolvedImages)
            return ''
          })
          .filter(Boolean)
          .join('\n')
        input.push({
          type: 'function_call_output',
          call_id: msg.toolCallId,
          output: text,
        })
      }
    }
  }
  return input
}

export async function* streamOpenAiResponses(ctx: ProtocolCallContext): AsyncIterable<StreamChunk> {
  const fetchFn = ctx.fetchImpl ?? fetch
  const endpoint = `${ctx.baseUrl}/responses`
  const instructions = collectSystemText(ctx.options)

  const body: Record<string, unknown> = {
    model: ctx.model,
    input: projectResponsesInput(ctx.options, ctx.resolvedImages),
    stream: true,
  }
  if (instructions) body.instructions = instructions
  if (ctx.options.maxTokens !== undefined) body.max_output_tokens = ctx.options.maxTokens
  if (ctx.options.temperature !== undefined) body.temperature = ctx.options.temperature
  if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== 'off') {
    body.reasoning = { effort: ctx.options.reasoningEffort }
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map(t => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.parameters,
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
  if (!res.ok) await throwHttpLlmError(res, 'OpenDesign (openai-responses)')
  if (!res.body) throw new LlmError('Empty response body from OpenDesign', 'PROVIDER_ERROR' as never)

  let nextIndex = 0
  let textIndex: number | undefined
  let textAcc = ''
  let reasoningIndex: number | undefined
  let reasoningAcc = ''
  const toolCalls = new Map<string, { blockIndex: number; id: ToolCallId; name: string; args: string }>()
  let sawToolCall = false
  let finishReason: 'stop' | 'tool-calls' | 'max-tokens' = 'stop'
  let usage: TokenUsage | undefined

  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === '[DONE]') break
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(ev.data) as Record<string, unknown>
    } catch {
      continue
    }

    const type = typeof parsed.type === 'string' ? parsed.type : ev.event
    if (type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
      if (reasoningIndex !== undefined) {
        yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningAcc } }
        reasoningIndex = undefined
      }
      if (textIndex === undefined) {
        textIndex = nextIndex++
        yield { type: 'block-start', index: textIndex, blockType: 'text' }
      }
      textAcc += parsed.delta
      yield { type: 'text-delta', index: textIndex, text: parsed.delta }
    } else if (type === 'response.reasoning_summary_text.delta' && typeof parsed.delta === 'string') {
      if (reasoningIndex === undefined) {
        reasoningIndex = nextIndex++
        yield { type: 'block-start', index: reasoningIndex, blockType: 'reasoning' }
      }
      reasoningAcc += parsed.delta
      yield { type: 'reasoning-delta', index: reasoningIndex, text: parsed.delta }
    } else if (type === 'response.output_item.added') {
      const item = parsed.item as { type?: string; id?: string; call_id?: string; name?: string } | undefined
      if (item?.type === 'function_call') {
        sawToolCall = true
        const itemId = item.id ?? item.call_id ?? `fc_${nextIndex}`
        const callId = (item.call_id ?? itemId) as ToolCallId
        const blockIndex = nextIndex++
        const name = item.name ?? ''
        toolCalls.set(itemId, { blockIndex, id: callId, name, args: '' })
        yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' }
        if (name) {
          yield { type: 'tool-call-delta', index: blockIndex, id: callId, name, argumentsDelta: '' }
        }
      }
    } else if (type === 'response.function_call_arguments.delta') {
      const itemId = typeof parsed.item_id === 'string' ? parsed.item_id : ''
      const delta = typeof parsed.delta === 'string' ? parsed.delta : ''
      let tc = toolCalls.get(itemId)
      if (!tc) {
        sawToolCall = true
        const blockIndex = nextIndex++
        const callId = (itemId || `fc_${blockIndex}`) as ToolCallId
        tc = { blockIndex, id: callId, name: '', args: '' }
        toolCalls.set(itemId || String(blockIndex), tc)
        yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' }
      }
      tc.args += delta
      yield { type: 'tool-call-delta', index: tc.blockIndex, id: tc.id, argumentsDelta: delta }
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const resp = parsed.response as {
        id?: string
        status?: string
        incomplete_details?: { reason?: string }
        usage?: {
          input_tokens?: number
          output_tokens?: number
          total_tokens?: number
          input_tokens_details?: { cached_tokens?: number }
          output_tokens_details?: { reasoning_tokens?: number }
        }
      } | undefined
      if (resp?.incomplete_details?.reason === 'max_output_tokens') {
        finishReason = 'max-tokens'
      } else if (sawToolCall) {
        finishReason = 'tool-calls'
      }
      if (resp?.usage) {
        const inputRaw = resp.usage.input_tokens ?? 0
        const cached = resp.usage.input_tokens_details?.cached_tokens ?? 0
        usage = {
          inputTokens: Math.max(0, inputRaw - cached),
          outputTokens: resp.usage.output_tokens ?? 0,
          ...(resp.usage.total_tokens !== undefined ? { totalTokens: resp.usage.total_tokens } : {}),
          ...(cached > 0 ? { cacheReadTokens: cached } : {}),
          ...(resp.usage.output_tokens_details?.reasoning_tokens !== undefined
            ? { reasoningTokens: resp.usage.output_tokens_details.reasoning_tokens }
            : {}),
        }
        const costMeta = extractUsageCost(resp.usage, typeof resp.id === 'string' ? resp.id : undefined)
        if (costMeta) ctx.onCost?.(costMeta)
      } else if (typeof resp?.id === 'string' && resp.id) {
        ctx.onCost?.({ requestId: resp.id })
      }
    } else if (type === 'response.failed' || type === 'error') {
      const errObj = parsed.error as { message?: string } | undefined
      throw new LlmError(errObj?.message ?? 'Responses stream failed', 'PROVIDER_ERROR' as never)
    }
  }

  if (reasoningIndex !== undefined) {
    yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningAcc } }
  }
  if (textIndex !== undefined) {
    yield { type: 'block-end', index: textIndex, block: { type: 'text', text: textAcc } }
  }
  for (const tc of toolCalls.values()) {
    yield {
      type: 'block-end',
      index: tc.blockIndex,
      block: { type: 'tool-call', id: tc.id, name: tc.name, arguments: tc.args },
    }
  }
  if (usage) yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: finishReason } }
}
