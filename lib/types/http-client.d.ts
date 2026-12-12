/**
 * A minimal `fetch`-compatible client built on `node:http` / `node:https`.
 *
 * Why this exists: the host process may install its own `globalThis.fetch`
 * replacement (for example a proxying/compression layer that rewrites or
 * tunnels outbound requests). Request paths that talk to the OpenDesign
 * catalog and account APIs must not inherit that behaviour — they are small
 * metadata calls whose failures silently empty the model catalog. Routing them
 * through this client keeps them on a plain socket with no interception.
 *
 * The surface mirrors the subset of `Response` this plugin consumes:
 * `ok`, `status`, `statusText`, `url`, `headers.get()`/`has()`/`forEach()`,
 * `text()`, `json()`, `arrayBuffer()` and `body` as a web `ReadableStream`.
 */
export interface DirectFetchInit {
    method?: string;
    headers?: Record<string, string | number | undefined | null> | Array<[string, string]>;
    body?: string | Uint8Array | null;
    signal?: AbortSignal;
    redirect?: 'follow' | 'manual' | 'error';
}
export interface DirectFetchHeaders {
    get(name: string): string | null;
    has(name: string): boolean;
    forEach(callback: (value: string, key: string) => void): void;
    entries(): IterableIterator<[string, string]>;
    keys(): IterableIterator<string>;
    values(): IterableIterator<string>;
    [Symbol.iterator](): IterableIterator<[string, string]>;
    toJSON(): Record<string, string>;
}
export interface DirectFetchResponse {
    readonly ok: boolean;
    readonly status: number;
    readonly statusText: string;
    readonly url: string;
    readonly redirected: boolean;
    readonly headers: DirectFetchHeaders;
    readonly body: ReadableStream<Uint8Array> | null;
    text(): Promise<string>;
    json(): Promise<unknown>;
    arrayBuffer(): Promise<ArrayBuffer>;
}
export interface DirectFetch {
    (input: string | URL, init?: DirectFetchInit): Promise<DirectFetchResponse>;
}
/**
 * Perform one HTTP(S) request without going through `globalThis.fetch`.
 */
export declare const directFetch: DirectFetch;
/** Alias kept for readability at call sites that previously used `fetch`. */
export declare const nodeFetch: DirectFetch;
/**
 * Pick the HTTP implementation for outbound catalog/account calls.
 * An explicitly injected implementation always wins, so tests and host
 * integration code can override this client.
 */
export declare function resolveDirectFetch(impl?: typeof fetch): typeof fetch;
