import type { HybridSearchCandidate } from './types.js';
export interface UseHybridKotovecSearchOptions<T> {
    query: string;
    lang?: string;
    entries: readonly T[];
    localResults: readonly T[];
    endpoint?: string;
    getId: (entry: T) => string;
    getCandidate: (entry: T) => HybridSearchCandidate;
    enabled?: boolean;
    debounceMs?: number;
    timeoutMs?: number;
    minScore?: number;
}
export interface UseHybridKotovecSearchResult<T> {
    results: T[];
    isRefining: boolean;
}
/**
 * React hook for 2-layer hybrid search (0ms local results + debounced KotoVec refinement).
 * SSG-safe: timers and fetch execute strictly inside useEffect.
 * Preserves original `T` object references from `localResults` / `entries`.
 */
export declare function useHybridKotovecSearch<T>({ query, lang, entries, localResults, endpoint, getId, getCandidate, enabled, debounceMs, timeoutMs, minScore, }: UseHybridKotovecSearchOptions<T>): UseHybridKotovecSearchResult<T>;
//# sourceMappingURL=react.d.ts.map