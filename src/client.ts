import type {
  HybridSearchCandidate,
  KotoVecSearchHit,
  KotoVecSearchRequest,
  KotoVecSearchResponse,
} from './types.js';

function normalizeForOverlap(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildNgrams(normalized: string): { chars: Set<string>; bigrams: Set<string> } {
  const compact = normalized.replace(/\s+/g, '');
  const chars = new Set<string>();
  const bigrams = new Set<string>();

  for (let i = 0; i < compact.length; i += 1) {
    chars.add(compact[i]!);
    if (i + 1 < compact.length) {
      bigrams.add(compact.slice(i, i + 2));
    }
  }

  return { chars, bigrams };
}

function computeOverlapScore(
  candidate: HybridSearchCandidate,
  queryChars: Set<string>,
  queryBigrams: Set<string>,
): number {
  if (queryChars.size === 0 && queryBigrams.size === 0) {
    return 0;
  }

  const target = normalizeForOverlap(`${candidate.title} ${candidate.text}`).replace(/\s+/g, '');
  if (!target) {
    return 0;
  }

  let score = 0;
  for (const bigram of queryBigrams) {
    if (target.includes(bigram)) {
      score += 2;
    }
  }
  for (const ch of queryChars) {
    if (target.includes(ch)) {
      score += 1;
    }
  }

  return score;
}

/**
 * Selects up to `maxCandidates` candidates for KotoVec remote search.
 * Prioritizes entries with character/2-gram overlap with `query` first,
 * then fills remaining slots sorted by `boost` descending.
 */
export function selectHybridCandidates<T>(
  entries: readonly T[],
  query: string,
  getCandidate: (e: T) => HybridSearchCandidate,
  maxCandidates = 64,
): HybridSearchCandidate[] {
  if (maxCandidates <= 0 || entries.length === 0) {
    return [];
  }

  const normalizedQuery = normalizeForOverlap(query);
  const { chars, bigrams } = buildNgrams(normalizedQuery);

  const scored = entries.map((entry, index) => {
    const candidate = getCandidate(entry);
    const overlap = computeOverlapScore(candidate, chars, bigrams);
    const boost = typeof candidate.boost === 'number' && Number.isFinite(candidate.boost) ? candidate.boost : 0;
    return { candidate, overlap, boost, index };
  });

  const byBoost = [...scored].sort((a, b) => {
    if (a.boost !== b.boost) {
      return b.boost - a.boost;
    }
    return a.index - b.index;
  });

  const byOverlap = [...scored].sort((a, b) => {
    const aHasOverlap = a.overlap > 0 ? 1 : 0;
    const bHasOverlap = b.overlap > 0 ? 1 : 0;
    if (aHasOverlap !== bHasOverlap) {
      return bHasOverlap - aHasOverlap;
    }
    if (a.overlap !== b.overlap) {
      return b.overlap - a.overlap;
    }
    if (a.boost !== b.boost) {
      return b.boost - a.boost;
    }
    return a.index - b.index;
  });

  // Reserve up to half of slots for overlap hits and half for highest-boost entries
  // so core services are never crowded out by incidental 1-character overlaps.
  const overlapQuota = Math.ceil(maxCandidates / 2);
  const selected: HybridSearchCandidate[] = [];
  const selectedIdx = new Set<number>();

  for (const item of byOverlap) {
    if (selected.length >= overlapQuota || item.overlap <= 0) break;
    selected.push(item.candidate);
    selectedIdx.add(item.index);
  }
  for (const item of byBoost) {
    if (selected.length >= maxCandidates) break;
    if (selectedIdx.has(item.index)) continue;
    selected.push(item.candidate);
    selectedIdx.add(item.index);
  }
  for (const item of byOverlap) {
    if (selected.length >= maxCandidates) break;
    if (selectedIdx.has(item.index)) continue;
    selected.push(item.candidate);
    selectedIdx.add(item.index);
  }

  return selected;
}

/**
 * Merges local search results with KotoVec remote hits.
 * Preserves original `T` object references (no cloning) for WeakMap identity.
 * Keeps `localResults` first, then appends `allEntries` matching `remoteHits`
 * (`score >= minScore`) in descending score order, deduplicated by `getId`.
 */
export function mergeHybridResults<T>(
  localResults: readonly T[],
  allEntries: readonly T[],
  remoteHits: readonly KotoVecSearchHit[],
  getId: (e: T) => string,
  minScore = 0.55,
): T[] {
  const seenIds = new Set<string>();
  const merged: T[] = [];

  for (const entry of localResults) {
    const id = getId(entry);
    if (!seenIds.has(id)) {
      seenIds.add(id);
      merged.push(entry);
    }
  }

  if (remoteHits.length === 0 || allEntries.length === 0) {
    return merged;
  }

  const entryById = new Map<string, T>();
  for (const entry of allEntries) {
    const id = getId(entry);
    if (!entryById.has(id)) {
      entryById.set(id, entry);
    }
  }

  const sortedHits = remoteHits
    .filter((hit) => typeof hit.id === 'string' && Number.isFinite(hit.score) && hit.score >= minScore)
    .slice()
    .sort((a, b) => b.score - a.score);

  for (const hit of sortedHits) {
    if (seenIds.has(hit.id)) {
      continue;
    }
    const entry = entryById.get(hit.id);
    if (entry !== undefined) {
      seenIds.add(hit.id);
      merged.push(entry);
    }
  }

  return merged;
}

export interface FetchKotoVecSearchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Calls the KotoVec search proxy endpoint with timeout & fail-safe degradation.
 * Never throws: returns `{ ok: false, hits: [], degraded: true }` on error or timeout.
 */
export async function fetchKotoVecSearch(
  endpoint: string,
  req: KotoVecSearchRequest,
  options: FetchKotoVecSearchOptions = {},
): Promise<KotoVecSearchResponse> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (!endpoint || typeof fetchFn !== 'function') {
    return { ok: false, hits: [], degraded: true };
  }

  if (options.signal?.aborted) {
    return { ok: false, hits: [], degraded: true };
  }

  const timeoutMs = options.timeoutMs ?? 8000;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();

  if (options.signal) {
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, hits: [], degraded: true };
    }

    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') {
      return { ok: false, hits: [], degraded: true };
    }

    const record = data as Record<string, unknown>;
    if (record.ok !== true || !Array.isArray(record.hits)) {
      return { ok: false, hits: [], degraded: true };
    }

    const hits: KotoVecSearchHit[] = [];
    for (const rawHit of record.hits) {
      if (
        rawHit &&
        typeof rawHit === 'object' &&
        typeof (rawHit as Record<string, unknown>).id === 'string' &&
        typeof (rawHit as Record<string, unknown>).score === 'number' &&
        Number.isFinite((rawHit as Record<string, unknown>).score)
      ) {
        hits.push({
          id: (rawHit as Record<string, unknown>).id as string,
          score: (rawHit as Record<string, unknown>).score as number,
        });
      }
    }

    return {
      ok: true,
      hits,
      ...(typeof record.elapsedMs === 'number' ? { elapsedMs: record.elapsedMs } : {}),
    };
  } catch {
    return { ok: false, hits: [], degraded: true };
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
