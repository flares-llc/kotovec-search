import { describe, it, expect, vi } from 'vitest';
import {
  selectHybridCandidates,
  mergeHybridResults,
  fetchKotoVecSearch,
} from '../src/client.js';
import { handleKotoVecSearchProxy } from '../src/server.js';
import type { HybridSearchCandidate, KotoVecSearchHit } from '../src/types.js';

interface TestEntry {
  id: string;
  title: string;
  body: string;
  boost: number;
}

const toCandidate = (e: TestEntry): HybridSearchCandidate => ({
  id: e.id,
  title: e.title,
  text: e.body,
  boost: e.boost,
});

describe('selectHybridCandidates (P2-3)', () => {
  it('prioritizes character/2-gram overlap with query before filling remaining slots by boost desc', () => {
    const entries: TestEntry[] = [
      { id: 'high-boost-no-match', title: 'Accounting', body: 'Finance tools', boost: 100 },
      { id: 'mid-boost-no-match', title: 'Security', body: 'Audit compliance', boost: 50 },
      { id: 'low-boost-bigram-match', title: 'サーバ構築', body: 'Linux運用ガイド', boost: 1 },
      { id: 'char-match', title: 'クラウド', body: 'サーキットブレーカー', boost: 5 },
    ];

    const selected = selectHybridCandidates(entries, 'サーバー', toCandidate, 3);

    expect(selected.map((c) => c.id)).toEqual([
      'low-boost-bigram-match', // 'サー' bigram + 'サ','ー' chars match
      'char-match',             // 'サ','ー' chars match
      'high-boost-no-match',    // remaining slot filled by highest boost
    ]);
  });

  it('respects maxCandidates limit and handles empty entries', () => {
    expect(selectHybridCandidates([], 'query', toCandidate)).toEqual([]);

    const many: TestEntry[] = Array.from({ length: 80 }, (_, i) => ({
      id: `item-${i}`,
      title: `Title ${i}`,
      body: `Body ${i}`,
      boost: i,
    }));

    const selected = selectHybridCandidates(many, 'zzz', toCandidate);
    expect(selected).toHaveLength(64);
    expect(selected[0]?.id).toBe('item-79');
  });
});

describe('mergeHybridResults (P2-4)', () => {
  it('preserves exact object references and WeakMap identity without cloning', () => {
    const e1: TestEntry = { id: '1', title: 'One', body: 'First', boost: 10 };
    const e2: TestEntry = { id: '2', title: 'Two', body: 'Second', boost: 20 };
    const e3: TestEntry = { id: '3', title: 'Three', body: 'Third', boost: 30 };
    const e4: TestEntry = { id: '4', title: 'Four', body: 'Fourth', boost: 5 };

    const meta = new WeakMap<TestEntry, string>();
    meta.set(e1, 'meta-1');
    meta.set(e2, 'meta-2');
    meta.set(e3, 'meta-3');
    meta.set(e4, 'meta-4');

    const remoteHits: KotoVecSearchHit[] = [
      { id: '1', score: 0.95 }, // already in localResults -> should not duplicate
      { id: '4', score: 0.60 }, // below e3 in score, above default minScore 0.55
      { id: '3', score: 0.80 }, // highest remote non-local
      { id: '2', score: 0.48 }, // below default minScore 0.55 -> excluded
    ];

    const merged = mergeHybridResults([e1], [e1, e2, e3, e4], remoteHits, (e) => e.id);

    expect(merged).toEqual([e1, e3, e4]);
    expect(merged[0]).toBe(e1);
    expect(merged[1]).toBe(e3);
    expect(merged[2]).toBe(e4);
    expect(meta.get(merged[0]!)).toBe('meta-1');
    expect(meta.get(merged[1]!)).toBe('meta-3');
    expect(meta.get(merged[2]!)).toBe('meta-4');
  });
});

describe('fetchKotoVecSearch', () => {
  it('returns parsed hits on 200 ok: true response', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({ ok: true, hits: [{ id: 'a', score: 0.88 }], elapsedMs: 12 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const res = await fetchKotoVecSearch(
      'https://api.flares.jp/api/public/kotovec-search',
      { query: 'サーバ', lang: 'ja', candidates: [{ id: 'a', title: 'A', text: 'サーバー' }] },
      { fetchImpl: fetchMock },
    );

    expect(res).toEqual({ ok: true, hits: [{ id: 'a', score: 0.88 }], elapsedMs: 12 });
  });

  it('degrades gracefully without throwing on non-200, network error, or timeout', async () => {
    const non200Fetch = vi.fn<typeof fetch>(async () => new Response('err', { status: 502 }));
    const res502 = await fetchKotoVecSearch(
      'https://api.flares.jp/api/public/kotovec-search',
      { query: 'test', candidates: [{ id: 'a', title: 'A', text: 'text' }] },
      { fetchImpl: non200Fetch },
    );
    expect(res502).toEqual({ ok: false, hits: [], degraded: true });

    const errorFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('network down');
    });
    const resErr = await fetchKotoVecSearch(
      'https://api.flares.jp/api/public/kotovec-search',
      { query: 'test', candidates: [{ id: 'a', title: 'A', text: 'text' }] },
      { fetchImpl: errorFetch },
    );
    expect(resErr).toEqual({ ok: false, hits: [], degraded: true });

    const slowFetch = vi.fn<typeof fetch>((_input, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    const resTimeout = await fetchKotoVecSearch(
      'https://api.flares.jp/api/public/kotovec-search',
      { query: 'test', candidates: [{ id: 'a', title: 'A', text: 'text' }] },
      { fetchImpl: slowFetch, timeoutMs: 20 },
    );
    expect(resTimeout).toEqual({ ok: false, hits: [], degraded: true });
  });
});

describe('handleKotoVecSearchProxy (P2-2)', () => {
  it('returns 400 for invalid shapes, query bounds, lang, or candidates bounds', async () => {
    expect((await handleKotoVecSearchProxy(null)).status).toBe(400);
    expect((await handleKotoVecSearchProxy({ query: '   ', candidates: [{ id: '1', text: 'a' }] })).status).toBe(400);
    expect(
      (await handleKotoVecSearchProxy({ query: 'a'.repeat(257), candidates: [{ id: '1', text: 'a' }] })).status,
    ).toBe(400);
    expect(
      (await handleKotoVecSearchProxy({ query: 'ok', lang: 'invalid_lang!', candidates: [{ id: '1', text: 'a' }] }))
        .status,
    ).toBe(400);
    expect((await handleKotoVecSearchProxy({ query: 'ok', candidates: [] })).status).toBe(400);

    const tooMany = Array.from({ length: 65 }, (_, i) => ({ id: `${i}`, text: 't' }));
    expect((await handleKotoVecSearchProxy({ query: 'ok', candidates: tooMany })).status).toBe(400);
    expect((await handleKotoVecSearchProxy({ query: 'ok', candidates: [{ id: '', text: 't' }] })).status).toBe(400);
  });

  it('returns 200 degraded when apiKey is missing', async () => {
    const res = await handleKotoVecSearchProxy(
      { query: 'サーバー', candidates: [{ id: '1', text: 'サーバ構築' }] },
      { apiKey: undefined },
    );
    expect(res).toEqual({ status: 200, body: { ok: false, hits: [], degraded: true } });
  });

  it('parses live yamashin-words /v1/similarity scores array format', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          elapsed_ms: 12.3,
          scores: [
            { index: 1, score: 0.74, core_score: 0.93, rerank_score: 0.74 },
            { index: 0, score: 0.45, core_score: 0.91, rerank_score: 0.45 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const res = await handleKotoVecSearchProxy(
      {
        query: 'kotovce',
        lang: 'ja',
        candidates: [
          { id: 'learning', title: 'Learning', text: '山真学習' },
          { id: 'kotovec', title: 'KotoVec', text: 'KotoVec' },
        ],
      },
      { apiKey: 'yw_live_test', fetchImpl: fetchMock },
    );
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.hits).toEqual([
      { id: 'kotovec', score: 0.74 },
      { id: 'learning', score: 0.45 },
    ]);
  });

  it('maps candidates to targets, validates upstream indices, and sorts descending by score', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          results: [
            { index: 1, score: 0.42 },
            { index: 0, score: 0.91 },
            { index: 99, score: 0.99 }, // out of bounds -> ignored
            { index: -1, score: 0.8 }, // negative -> ignored
            { index: 0.5, score: 0.7 }, // non-integer -> ignored
            { index: 1, score: Number.NaN }, // NaN -> ignored
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const longText = 'x'.repeat(600);
    const res = await handleKotoVecSearchProxy(
      {
        query: '  サーバー  ',
        lang: 'JA',
        candidates: [
          { id: 'doc-1', title: 'Doc 1', text: `  ${longText}  ` },
          { id: 'doc-2', title: 'Doc 2', text: '  サーバ構築  ' },
        ],
      },
      {
        apiKey: 'secret-key',
        wordsBaseUrl: 'https://api.shinroh.com/words/',
        fetchImpl: fetchMock,
      },
    );

    expect(capturedUrl).toBe('https://api.shinroh.com/words/v1/similarity');
    expect((capturedInit?.headers as Record<string, string>)['Authorization']).toBe('Bearer secret-key');

    const sentBody = JSON.parse(String(capturedInit?.body));
    expect(sentBody).toEqual({
      query: 'サーバー',
      lang: 'ja',
      targets: ['x'.repeat(512), 'サーバ構築'],
      rerank_mode: 'lightweight',
      rerank_top_k: 2,
    });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.hits).toEqual([
      { id: 'doc-1', score: 0.91 },
      { id: 'doc-2', score: 0.42 },
    ]);
  });

  it('returns 200 degraded on upstream error or invalid JSON', async () => {
    const fetch500 = vi.fn<typeof fetch>(async () => new Response('fail', { status: 500 }));
    const res500 = await handleKotoVecSearchProxy(
      { query: 'test', candidates: [{ id: '1', text: 'hello' }] },
      { apiKey: 'k', fetchImpl: fetch500 },
    );
    expect(res500).toEqual({ status: 200, body: { ok: false, hits: [], degraded: true } });

    const fetchBadJson = vi.fn<typeof fetch>(async () => new Response('not-json', { status: 200 }));
    const resBadJson = await handleKotoVecSearchProxy(
      { query: 'test', candidates: [{ id: '1', text: 'hello' }] },
      { apiKey: 'k', fetchImpl: fetchBadJson },
    );
    expect(resBadJson).toEqual({ status: 200, body: { ok: false, hits: [], degraded: true } });
  });
});
