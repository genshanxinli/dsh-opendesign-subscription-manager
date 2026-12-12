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

const PROMPT_CACHE_KEY_PREFIX = 'dsh'
/**
 * Endpoints that rejected `prompt_cache_key` with a 400 are remembered in-process so
 * every later request skips the field instead of paying a failed round-trip each turn.
 */
const promptCacheKeyUnsupportedBaseUrls = new Set<string>()

function baseUrlKey(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').toLowerCase()
}

export function isPromptCacheKeyUnsupported(baseUrl: string): boolean {
  return promptCacheKeyUnsupportedBaseUrls.has(baseUrlKey(baseUrl))
}

export function markPromptCacheKeyUnsupported(baseUrl: string): void {
  promptCacheKeyUnsupportedBaseUrls.add(baseUrlKey(baseUrl))
}

/** Test-only hook: forget every remembered unsupported endpoint. */
export function resetPromptCacheKeySupportCache(): void {
  promptCacheKeyUnsupportedBaseUrls.clear()
}

/**
 * DeepSeek-compatible cache slot id. The main turn and each auxiliary sidecar get
 * distinct keys so a session-title/summary request can never evict the conversation's
 * prefix cache.
 */
export function buildPromptCacheKey(
  sessionId: string | undefined,
  purpose?: string | undefined,
): string | undefined {
  const session = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (session === '') return undefined
  const suffix = typeof purpose === 'string' ? purpose.trim() : ''
  return suffix === ''
    ? `${PROMPT_CACHE_KEY_PREFIX}:${session}`
    : `${PROMPT_CACHE_KEY_PREFIX}:${session}:${suffix}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Recursively sort object keys so payload byte-identity depends only on content.
 * Array order is preserved (it is semantic, e.g. `required` or `enum`).
 * A `WeakSet` of ancestors guards against cyclic schemas: without it an accidental cycle
 * would recurse until the stack overflows. A cycle is cut to a `[circular]` marker so the
 * resulting payload stays JSON-serialisable.
 */
const CIRCULAR_MARKER = '[circular]'

export function canonicalizeJson(value: unknown, ancestors?: WeakSet<object>): unknown {
  const seen = ancestors ?? new WeakSet<object>()
  if (Array.isArray(value)) {
    if (seen.has(value)) return CIRCULAR_MARKER
    seen.add(value)
    const out = value.map(item => canonicalizeJson(item, seen))
    // Path-scoped: a shared (non-cyclic) sub-object is canonicalized on every branch, only
    // true ancestor cycles are cut.
    seen.delete(value)
    return out
  }
  if (!isPlainObject(value)) return value
  if (seen.has(value)) return CIRCULAR_MARKER
  seen.add(value)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) out[key] = canonicalizeJson(value[key], seen)
  seen.delete(value)
  return out
}

function toolNameOf(tool: { name?: unknown; function?: { name?: unknown } }): string {
  if (typeof tool.name === 'string') return tool.name
  const nested = tool.function?.name
  return typeof nested === 'string' ? nested : ''
}

/**
 * Only DeepSeek's API understands `reasoning_content` on an assistant message. The same
 * openai-completions route also serves other vendors (glm, gpt), and a strict gateway
 * rejects unknown message fields outright — this endpoint has already answered a 400 for
 * an extra body field. History produced by one model can outlive a model switch, so the
 * field is gated on the model the request is actually going to.
 */
function replaysReasoningContent(model: string | undefined): boolean {
  return typeof model === 'string' && model.trim().toLowerCase().startsWith('deepseek-')
}

/**
 * Deterministic tool projection: stable name sort plus recursive schema key sorting.
 * Plugin load order and object key insertion order must never change the request bytes,
 * otherwise DeepSeek's automatic prefix cache is invalidated on every turn.
 * Caller-owned arrays/objects are never mutated.
 */
export function buildToolEntries(
  tools: NonNullable<GenerateOptions['tools']>,
): Array<Record<string, unknown>> {
  const entries = tools.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: canonicalizeJson(t.parameters),
    },
  }))
  return entries.sort((a, b) => {
    const left = toolNameOf(a.function)
    const right = toolNameOf(b.function)
    return left < right ? -1 : left > right ? 1 : 0
  })
}

/**
 * Phrases that mean "this endpoint does not know this field at all". Deliberately narrow:
 * every one of them describes the field itself, never its value. `invalid` is expressly
 * NOT part of this set — it blames a value format and would otherwise blacklist the
 * cache key for the whole process on a perfectly recoverable 400.
 */
const UNSUPPORTED_FIELD_HINT_RE =
  /(?:unrecogni[sz]ed|unsupported|not\s+supported|unknown|extra|unexpected|not\s+permitted|not\s+allowed)/i

/**
 * Phrases that describe a bad VALUE for a field the endpoint does know ("expected string",
 * "must be <= 64", "invalid value", "too long"). A 400 carrying one of these must never be
 * read as "field unsupported": `markPromptCacheKeyUnsupported()` is a process-wide
 * permanent blacklist, so a single misread would disable the cache key for the whole
 * process and silently undo the prefix-cache optimization it was added for.
 */
const BAD_VALUE_HINT_RE =
  /(?:invalid|\bexpected\s|must\s+be|should\s+be|too\s+long|max(?:imum)?\s+length|exceed(?:s|ed)?|out\s+of\s+range|unexpected\s+value)/i

/**
 * A cache-key rejection is an HTTP 400 whose body names `prompt_cache_key` AND blames the
 * field's existence rather than its value. Anything else — including a malformed key —
 * keeps its normal error path: the turn fails loudly instead of permanently crippling the
 * endpoint.
 */
export function isPromptCacheKeyRejection(status: number, bodyText: string): boolean {
  if (status !== 400) return false
  if (!/prompt_cache_key/i.test(bodyText)) return false
  // Value blame wins over field blame: BAD_VALUE_HINT_RE already covers `unexpected value`,
  // so "unexpected" can safely live in the unsupported-field set as well.
  if (BAD_VALUE_HINT_RE.test(bodyText)) return false
  return UNSUPPORTED_FIELD_HINT_RE.test(bodyText)
}

function usageFromRecord(u: {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
  completion_tokens_details?: { reasoning_tokens?: number }
  prompt_cache_hit_tokens?: number
  prompt_cache_miss_tokens?: number
}): TokenUsage {
  const promptTokens = u.prompt_tokens ?? 0
  // OpenAI-compatible shape first, then DeepSeek's native cache accounting so a cache
  // hit is never silently reported as zero. Both halves of the split must come from the
  // same source, otherwise a mixed payload sums to a wrong prompt total.
  const detailedCached = u.prompt_tokens_details?.cached_tokens
  const nativeHit = u.prompt_cache_hit_tokens
  const reportedCached = Math.max(0, detailedCached ?? nativeHit ?? 0)
  // Defensive clamp: an upstream reporting cached_tokens > prompt_tokens would otherwise make
  // cacheRead exceed the prompt total and push cacheHitRatio above 1 downstream.
  const cached = promptTokens > 0 ? Math.min(reportedCached, promptTokens) : reportedCached
  const uncachedInput = detailedCached !== undefined
    ? Math.max(0, promptTokens - cached)
    : u.prompt_cache_miss_tokens !== undefined
      ? Math.max(0, u.prompt_cache_miss_tokens)
      : Math.max(0, promptTokens - cached)
  const outputTokens = u.completion_tokens ?? 0
  const reasoningTokens = u.completion_tokens_details?.reasoning_tokens
  return {
    inputTokens: uncachedInput,
    outputTokens,
    ...(u.total_tokens !== undefined ? { totalTokens: u.total_tokens } : {}),
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  }
}

function projectMessages(
  options: GenerateOptions,
  resolvedImages?: ResolvedImageContext,
  replayReasoning = replaysReasoningContent(options.model),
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
      const reasonings: string[] = []
      const toolCalls: Array<Record<string, unknown>> = []
      for (const block of msg.content) {
        if (block.type === 'text') texts.push(block.text)
        else if (block.type === 'reasoning') reasonings.push(block.text)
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
      // DeepSeek's reasoning models require the previous turn's chain-of-thought to be
      // replayed verbatim as `reasoning_content`; dropping it makes every multi-step tool
      // loop re-derive its plan from tool output alone. The field is only set when the
      // turn actually produced reasoning text, so plain (or non-DeepSeek) history keeps
      // the exact byte shape it had before and prompt-cache prefixes stay stable.
      const reasoningText = reasonings.join('')
      if (reasoningText.trim() !== '' && replayReasoning) {
        entry.reasoning_content = reasoningText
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

  const isDeepSeekModel = replaysReasoningContent(ctx.model)
  const rawEffort = ctx.options.reasoningEffort ? String(ctx.options.reasoningEffort).trim().toLowerCase() : undefined
  const body: Record<string, unknown> = {
    model: ctx.model,
    messages: projectMessages(ctx.options, ctx.resolvedImages, isDeepSeekModel),
    stream: true,
    stream_options: { include_usage: true },
  }
  if (ctx.options.maxTokens !== undefined) body.max_tokens = ctx.options.maxTokens
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop = ctx.options.stop
  if (isDeepSeekModel) {
    if (rawEffort === 'off') {
      body.thinking = { type: 'disabled' }
      if (ctx.options.temperature !== undefined) body.temperature = ctx.options.temperature
    } else if (rawEffort) {
      const normalizedEffort = rawEffort === 'xhigh' || rawEffort === 'max' || rawEffort === 'ultra'
        ? 'max'
        : rawEffort === 'minimal' || rawEffort === 'low'
          ? 'low'
          : 'high'
      body.reasoning_effort = normalizedEffort
    }
  } else {
    if (ctx.options.temperature !== undefined) body.temperature = ctx.options.temperature
    if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== 'off') {
      body.reasoning_effort = ctx.options.reasoningEffort
    }
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = buildToolEntries(ctx.options.tools)
  }

  const cacheKey = buildPromptCacheKey(
    ctx.options.sessionId ? String(ctx.options.sessionId) : undefined,
    ctx.options.purpose ? String(ctx.options.purpose) : undefined,
  )
  const sendCacheKey = cacheKey !== undefined && !isPromptCacheKeyUnsupported(ctx.baseUrl)
  if (sendCacheKey) body.prompt_cache_key = cacheKey

  const post = (payload: Record<string, unknown>): Promise<Response> => fetchFn(endpoint, {
    method: 'POST',
    headers: {
      ...attributionHeaders(),
      'content-type': 'application/json',
      authorization: `Bearer ${ctx.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: ctx.options.signal,
  })

  let res = await post(body)
  if (!res.ok && sendCacheKey && res.status === 400) {
    // Zero-regression guard: an endpoint that rejects the field must not fail the turn.
    // Remember it by baseUrl, strip the field, and retry exactly once.
    const rejectionText = await res.clone().text().catch(() => '')
    if (isPromptCacheKeyRejection(res.status, rejectionText)) {
      markPromptCacheKeyUnsupported(ctx.baseUrl)
      // Release the failed response before re-posting: an undrained body keeps the
      // underlying connection checked out, so the retry cannot reuse the socket pool.
      await res.body?.cancel().catch(() => undefined)
      const stripped: Record<string, unknown> = { ...body }
      delete stripped.prompt_cache_key
      res = await post(stripped)
    }
  }

  ctx.onHeaders?.(res.headers)
  if (!res.ok) await throwHttpLlmError(res, 'OpenDesign (openai-completions)')
  if (!res.body) throw new LlmError('Empty response body from OpenDesign', 'PROVIDER_ERROR' as never)

  let nextIndex = 0
  let textIndex: number | undefined
  let textAcc = ''
  let reasoningIndex: number | undefined
  let reasoningAcc = ''
  const toolCalls = new Map<number, { blockIndex: number; id: ToolCallId; name: string; args: string }>()
  let sawToolCall = false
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
        prompt_cache_hit_tokens?: number
        prompt_cache_miss_tokens?: number
      }
    }
    try {
      parsed = JSON.parse(ev.data) as typeof parsed
    } catch {
      continue
    }

    if (parsed.usage) {
      usage = usageFromRecord(parsed.usage)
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
        // Reset per block: an interleaved second thinking segment (reasoning → tool_calls →
        // reasoning) must carry only its own text. Accumulating across blocks would splice the
        // previous chain-of-thought into this one, and projectMessages() joins every reasoning
        // block back into a single `reasoning_content`, so the corruption would be replayed
        // upstream verbatim (token bloat + prefix drift + no longer verbatim CoT).
        reasoningAcc = ''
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
        // Same per-block reset as reasoning: a second text segment must not replay the first.
        textAcc = ''
        yield { type: 'block-start', index: textIndex, blockType: 'text' }
      }
      textAcc += delta.content
      yield { type: 'text-delta', index: textIndex, text: delta.content }
    }

    if (Array.isArray(delta.tool_calls)) {
      // Close the reasoning block before the first tool-call block opens, mirroring the
      // text branch above. Without this the stream order is reasoning-start → tool-start →
      // reasoning-end, and an interleaved second thinking segment (DeepSeek's normal
      // shape) lands at a higher index than the tool call — an order that protocols
      // requiring "thinking before tool_use" reject outright.
      if (reasoningIndex !== undefined) {
        yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningAcc } }
        reasoningIndex = undefined
      }
      // Same for text: leaving it open would make its block-end land after the tool call's,
      // so an assistant text segment streamed across a tool call would only be closed at
      // EOF and would carry both segments merged.
      if (textIndex !== undefined) {
        yield { type: 'block-end', index: textIndex, block: { type: 'text', text: textAcc } }
        textIndex = undefined
      }
      for (const tcDelta of delta.tool_calls) {
        const slot = tcDelta.index ?? 0
        let entry = toolCalls.get(slot)
        if (!entry) {
          sawToolCall = true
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
  // A response that carried tool calls but reported `stop` is a provider quirk seen on
  // OpenAI-compatible gateways; reporting it as `stop` makes the agent loop think the
  // turn is finished and strand the pending tool results.
  if (sawToolCall && finishReason === 'stop') finishReason = 'tool-calls'
  if (usage) yield { type: 'usage', usage }
  yield { type: 'finish', reason: { kind: finishReason } }
}
