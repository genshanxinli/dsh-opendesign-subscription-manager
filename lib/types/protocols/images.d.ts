import { type ImageBlock, type RequestMessage } from '@deepseek-ai/dsh-llm';
export declare const MAX_REQUEST_IMAGE_BYTES = 3500000;
export interface AttachmentImageRef {
    readonly attachmentId: string;
    readonly mediaType?: string;
    readonly width?: number;
    readonly height?: number;
    readonly bytes?: number;
    readonly name?: string;
}
export interface RequestImageTargetLike {
    width: number;
    height: number;
    maxImageBytes: number;
    imageTargetBytes: number;
}
export interface RequestImageData {
    readonly data: Uint8Array;
    readonly mediaType: string;
    readonly width: number;
    readonly height: number;
    readonly bytes: number;
}
export interface AttachmentStoreLike {
    readImageRequest(ref: AttachmentImageRef, target: RequestImageTargetLike, signal?: AbortSignal): Promise<RequestImageData>;
    imageHostPath?(ref: AttachmentImageRef): string | undefined;
}
export interface ResolvedRequestImage {
    readonly base64: string;
    readonly mediaType: string;
    readonly width: number;
    readonly height: number;
    readonly bytes: number;
    readonly handleText: string;
}
export interface ResolvedImageContext {
    readonly images: ReadonlyMap<string, ResolvedRequestImage>;
    readonly offloadedText: (block: ImageBlock) => string;
}
export declare function resolveRequestImages(params: {
    messages: readonly RequestMessage[];
    attachments?: AttachmentStoreLike;
    mapHostPath?: (hostPath: string) => string | undefined;
    getTarget?: (ref: ImageBlock['attachment']) => RequestImageTargetLike;
    signal?: AbortSignal;
    onWarn?: (msg: string) => void;
}): Promise<ResolvedImageContext>;
export declare function fallbackImagePlaceholder(block: ImageBlock, imageCtx?: ResolvedImageContext): string;
