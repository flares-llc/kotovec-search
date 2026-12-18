import type { HybridSearchCandidate, KotoVecSearchHit, KotoVecSearchRequest, KotoVecSearchResponse } from './types.js';
/**
 * Selects up to `maxCandidates` candidates for KotoVec remote search.
 * Prioritizes entries with character/2-gram overlap with `query` first,
 * then fills remaining slots sorted by `boost` descending.
 */
export declare function selectHybridCandidates<T>(entries: readonly T[], query: string, getCandidate: (e: T) => HybridSearchCandidate, maxCandidates?: number): HybridSearchCandidate[];
/**
 * Merges local search results with KotoVec remote hits.
 * Preserves original `T` object references (no cloning) for WeakMap identity.
 * Keeps `localResults` first, then appends `allEntries` matching `remoteHits`
 * (`score >= minScore`) in descending score order, deduplicated by `getId`.
 */
export declare function mergeHybridResults<T>(localResults: readonly T[], allEntries: readonly T[], remoteHits: readonly KotoVecSearchHit[], getId: (e: T) => string, minScore?: number): T[];
export interface FetchKotoVecSearchOptions {
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}
/**
 * Calls the KotoVec search proxy endpoint with timeout & fail-safe degradation.
 * Never throws: returns `{ ok: false, hits: [], degraded: true }` on error or timeout.
 */
export declare function fetchKotoVecSearch(endpoint: string, req: KotoVecSearchRequest, options?: FetchKotoVecSearchOptions): Promise<KotoVecSearchResponse>;
//# sourceMappingURL=client.d.ts.map