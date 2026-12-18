const LANG_PATTERN = /^[a-z0-9-]{2,10}$/;
const DEFAULT_WORDS_BASE_URL = 'https://api.shinroh.com/words';
const MAX_QUERY_LENGTH = 256;
const MAX_CANDIDATES = 64;
const MAX_CANDIDATE_TEXT_LENGTH = 512;
/**
 * Server-side proxy handler for KotoVec `/v1/similarity`.
 * Completely free of DOM/React imports so it runs safely in Cloudflare Workers / Node.
 */
export async function handleKotoVecSearchProxy(rawBody, options = {}) {
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        return { status: 400, body: { ok: false, hits: [] } };
    }
    const record = rawBody;
    if (typeof record.query !== 'string') {
        return { status: 400, body: { ok: false, hits: [] } };
    }
    const query = record.query.trim();
    if (query.length < 1 || query.length > MAX_QUERY_LENGTH) {
        return { status: 400, body: { ok: false, hits: [] } };
    }
    let lang = 'ja';
    if (record.lang !== undefined) {
        if (typeof record.lang !== 'string') {
            return { status: 400, body: { ok: false, hits: [] } };
        }
        const normalizedLang = record.lang.trim().toLowerCase();
        if (!LANG_PATTERN.test(normalizedLang)) {
            return { status: 400, body: { ok: false, hits: [] } };
        }
        lang = normalizedLang;
    }
    if (!Array.isArray(record.candidates) || record.candidates.length < 1 || record.candidates.length > MAX_CANDIDATES) {
        return { status: 400, body: { ok: false, hits: [] } };
    }
    const validCandidates = [];
    for (const rawCandidate of record.candidates) {
        if (!rawCandidate || typeof rawCandidate !== 'object' || Array.isArray(rawCandidate)) {
            return { status: 400, body: { ok: false, hits: [] } };
        }
        const c = rawCandidate;
        if (typeof c.id !== 'string' || c.id.trim().length === 0) {
            return { status: 400, body: { ok: false, hits: [] } };
        }
        if (typeof c.text !== 'string') {
            return { status: 400, body: { ok: false, hits: [] } };
        }
        validCandidates.push({
            id: c.id.trim(),
            text: c.text.trim().slice(0, MAX_CANDIDATE_TEXT_LENGTH),
        });
    }
    if (!options.apiKey) {
        return { status: 200, body: { ok: false, hits: [], degraded: true } };
    }
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
        return { status: 200, body: { ok: false, hits: [], degraded: true } };
    }
    const baseUrl = (options.wordsBaseUrl || DEFAULT_WORDS_BASE_URL).replace(/\/+$/, '');
    const timeoutMs = options.timeoutMs ?? 10_000;
    const targets = validCandidates.map((c) => c.text);
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort();
    }, timeoutMs);
    const startedAt = Date.now();
    try {
        const res = await fetchFn(`${baseUrl}/v1/similarity`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${options.apiKey}`,
            },
            body: JSON.stringify({
                query,
                lang,
                targets,
                rerank_mode: 'lightweight',
                rerank_top_k: Math.min(20, targets.length),
            }),
            signal: controller.signal,
        });
        if (!res.ok) {
            return { status: 200, body: { ok: false, hits: [], degraded: true } };
        }
        const upstream = await res.json();
        if (!upstream || typeof upstream !== 'object' || Array.isArray(upstream)) {
            return { status: 200, body: { ok: false, hits: [], degraded: true } };
        }
        const upstreamObj = upstream;
        const results = Array.isArray(upstreamObj.scores)
            ? upstreamObj.scores
            : upstreamObj.results;
        if (!Array.isArray(results)) {
            return { status: 200, body: { ok: false, hits: [], degraded: true } };
        }
        const bestScoreById = new Map();
        for (const item of results) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                continue;
            }
            const itemRecord = item;
            const index = itemRecord.index;
            const score = itemRecord.score;
            if (typeof index === 'number' &&
                Number.isInteger(index) &&
                index >= 0 &&
                index < validCandidates.length &&
                typeof score === 'number' &&
                Number.isFinite(score)) {
                const candidateId = validCandidates[index].id;
                const prev = bestScoreById.get(candidateId);
                if (prev === undefined || score > prev) {
                    bestScoreById.set(candidateId, score);
                }
            }
        }
        const hits = Array.from(bestScoreById.entries())
            .map(([id, score]) => ({ id, score }))
            .sort((a, b) => b.score - a.score);
        return {
            status: 200,
            body: {
                ok: true,
                hits,
                elapsedMs: Math.max(0, Date.now() - startedAt),
            },
        };
    }
    catch {
        return { status: 200, body: { ok: false, hits: [], degraded: true } };
    }
    finally {
        clearTimeout(timer);
    }
}
//# sourceMappingURL=server.js.map