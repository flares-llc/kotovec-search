import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchKotoVecSearch,
  mergeHybridResults,
  selectHybridCandidates,
} from './client.js';
import type { HybridSearchCandidate, KotoVecSearchHit } from './types.js';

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
export function useHybridKotovecSearch<T>({
  query,
  lang,
  entries,
  localResults,
  endpoint,
  getId,
  getCandidate,
  enabled = true,
  debounceMs = 150,
  timeoutMs = 1500,
  minScore = 0.20,
}: UseHybridKotovecSearchOptions<T>): UseHybridKotovecSearchResult<T> {
  const [remoteHits, setRemoteHits] = useState<KotoVecSearchHit[]>([]);
  const [isRefining, setIsRefining] = useState<boolean>(false);
  const requestSeqRef = useRef<number>(0);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const getCandidateRef = useRef(getCandidate);
  getCandidateRef.current = getCandidate;

  const trimmedQuery = query.trim();

  useEffect(() => {
    const seq = ++requestSeqRef.current;

    if (!enabled || !endpoint || trimmedQuery.length < 2 || entriesRef.current.length === 0) {
      setRemoteHits([]);
      setIsRefining(false);
      return;
    }

    const controller = new AbortController();
    setIsRefining(true);

    const timer = setTimeout(async () => {
      const candidates = selectHybridCandidates(
        entriesRef.current,
        trimmedQuery,
        getCandidateRef.current,
        64,
      );

      if (candidates.length === 0) {
        if (requestSeqRef.current === seq) {
          setRemoteHits([]);
          setIsRefining(false);
        }
        return;
      }

      const response = await fetchKotoVecSearch(
        endpoint,
        {
          query: trimmedQuery,
          ...(lang ? { lang } : {}),
          candidates,
        },
        {
          signal: controller.signal,
          timeoutMs,
        },
      );

      if (controller.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }

      setRemoteHits(response.ok ? response.hits : []);
      setIsRefining(false);
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, lang, endpoint, enabled, debounceMs, timeoutMs, entries]);

  const results = useMemo(
    () => mergeHybridResults(localResults, entries, remoteHits, getId, minScore),
    [localResults, entries, remoteHits, getId, minScore],
  );

  return { results, isRefining };
}
