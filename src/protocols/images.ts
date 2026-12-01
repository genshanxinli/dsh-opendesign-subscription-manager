import {
  offloadedImageText,
  requestImageHandleText,
  type ImageAttachmentAccess,
  type ImageBlock,
  type RequestMessage,
} from '@deepseek-ai/dsh-llm'

const DEFAULT_MAX_IMAGE_EDGE = 2048
export const MAX_REQUEST_IMAGE_BYTES = 3_500_000

export interface AttachmentImageRef {
  readonly attachmentId: string
  readonly mediaType?: string
  readonly width?: number
  readonly height?: number
  readonly bytes?: number
  readonly name?: string
}

export interface RequestImageTargetLike {
  width: number
  height: number
  maxImageBytes: number
  imageTargetBytes: number
}

export interface RequestImageData {
  readonly data: Uint8Array
  readonly mediaType: string
  readonly width: number
  readonly height: number
  readonly bytes: number
}

export interface AttachmentStoreLike {
  readImageRequest(
    ref: AttachmentImageRef,
    target: RequestImageTargetLike,
    signal?: AbortSignal,
  ): Promise<RequestImageData>
  imageHostPath?(ref: AttachmentImageRef): string | undefined
}

export interface ResolvedRequestImage {
  readonly base64: string
  readonly mediaType: string
  readonly width: number
  readonly height: number
  readonly bytes: number
  readonly handleText: string
}

export interface ResolvedImageContext {
  readonly images: ReadonlyMap<string, ResolvedRequestImage>
  readonly offloadedText: (block: ImageBlock) => string
}

function resolveAccess(
  attachments: AttachmentStoreLike | undefined,
  mapHostPath: ((hostPath: string) => string | undefined) | undefined,
  ref: AttachmentImageRef,
): ImageAttachmentAccess | undefined {
  if (!attachments?.imageHostPath || !mapHostPath) return undefined
  let hostPath: string | undefined
  try {
    hostPath = attachments.imageHostPath(ref)
  } catch {
    return undefined
  }
  if (hostPath === undefined) return undefined
  const readonlyPath = mapHostPath(hostPath)
  return readonlyPath === undefined ? undefined : { readonlyPath }
}

function buildImageTarget(
  ref: ImageBlock['attachment'],
  overrideTarget?: (ref: ImageBlock['attachment']) => RequestImageTargetLike,
): RequestImageTargetLike {
  if (overrideTarget) return overrideTarget(ref)
  const rawBytes = typeof ref.bytes === 'number' && Number.isFinite(ref.bytes) && ref.bytes > 0
    ? ref.bytes
    : MAX_REQUEST_IMAGE_BYTES
  const cappedBytes = Math.min(rawBytes, MAX_REQUEST_IMAGE_BYTES)
  return {
    width: ref.width ?? DEFAULT_MAX_IMAGE_EDGE,
    height: ref.height ?? DEFAULT_MAX_IMAGE_EDGE,
    maxImageBytes: cappedBytes,
    imageTargetBytes: cappedBytes,
  }
}

export async function resolveRequestImages(params: {
  messages: readonly RequestMessage[]
  attachments?: AttachmentStoreLike
  mapHostPath?: (hostPath: string) => string | undefined
  getTarget?: (ref: ImageBlock['attachment']) => RequestImageTargetLike
  signal?: AbortSignal
  onWarn?: (msg: string) => void
}): Promise<ResolvedImageContext> {
  const { messages, attachments, mapHostPath, getTarget, signal, onWarn } = params
  const retained = new Map<string, ImageBlock['attachment']>()

  for (const msg of messages) {
    for (const block of msg.content) {
      if (block.type === 'image' && block.offloaded !== true) {
        const id = String(block.attachment.attachmentId)
        if (!retained.has(id)) {
          retained.set(id, block.attachment)
        }
      }
    }
  }

  const images = new Map<string, ResolvedRequestImage>()
  if (retained.size > 0) {
    if (!attachments) {
      onWarn?.('Image attachment(s) present in request, but dsh attachments service is unavailable; sending fallback placeholders.')
    } else {
      for (const [id, ref] of retained.entries()) {
        if (signal?.aborted) {
          throw new DOMException('Request aborted', 'AbortError')
        }
        try {
          const target = buildImageTarget(ref, getTarget)
          const version = await attachments.readImageRequest(
            ref as unknown as AttachmentImageRef,
            target,
            signal,
          )
          const base64 = Buffer.from(version.data).toString('base64')
          const access = resolveAccess(attachments, mapHostPath, ref as unknown as AttachmentImageRef)
          const handleText = requestImageHandleText(ref, version, access)
          images.set(id, {
            base64,
            mediaType: version.mediaType,
            width: version.width,
            height: version.height,
            bytes: version.bytes,
            handleText,
          })
        } catch (error) {
          if (signal?.aborted) throw error
          const msg = error instanceof Error ? error.message : String(error)
          onWarn?.(`Failed to read image attachment ${id}: ${msg}`)
        }
      }
    }
  }

  return {
    images,
    offloadedText: (block: ImageBlock) => offloadedImageText(
      block.attachment,
      resolveAccess(attachments, mapHostPath, block.attachment as unknown as AttachmentImageRef),
    ),
  }
}

export function fallbackImagePlaceholder(
  block: ImageBlock,
  imageCtx?: ResolvedImageContext,
): string {
  if (block.offloaded === true) {
    return imageCtx ? imageCtx.offloadedText(block) : offloadedImageText(block.attachment)
  }
  return `[image unavailable: ${block.attachment.attachmentId}]`
}
