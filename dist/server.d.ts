import type { KotoVecSearchResponse } from './types.js';
export interface HandleKotoVecSearchProxyOptions {
    apiKey?: string;
    wordsBaseUrl?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}
/**
 * Server-side proxy handler for KotoVec `/v1/similarity`.
 * Completely free of DOM/React imports so it runs safely in Cloudflare Workers / Node.
 */
export declare function handleKotoVecSearchProxy(rawBody: unknown, options?: HandleKotoVecSearchProxyOptions): Promise<{
    status: number;
    body: KotoVecSearchResponse;
}>;
//# sourceMappingURL=server.d.ts.map