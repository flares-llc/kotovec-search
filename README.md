# @flares/kotovec-search

LLM-free hybrid KotoVec search SDK combining `0ms` local instant filtering with asynchronous KotoVec API (`/v1/similarity`) refinement for browsers, React apps, and Cloudflare Workers / Node servers.

## Features

- **0ms Local First**: Keeps existing client-side instant search responsive while typing.
- **Asynchronous KotoVec Refinement**: Debounced (`150ms`), `AbortController` + monotonic sequence guarded requests to your server proxy, absorbing orthographic variants (casing, katakana/hiragana, prolonged vowel marks, kanji variants, okurigana stems) and minor typos via KotoVec.
- **Fail-Safe Degradation**: Automatically falls back to local results on timeout, network error, or missing upstream credentials.
- **Reference Preserving**: `mergeHybridResults` preserves original candidate object references (compatible with `WeakMap` metadata caches).
- **Zero-DOM Server Proxy Helper**: `@flares/kotovec-search/server` validates payloads, maps candidates to `/v1/similarity`, and degrades gracefully.

## Install

```bash
# npm (public)
pnpm add @flares/kotovec-search

# GitHub Packages (scoped to @flares-llc)
pnpm add @flares-llc/kotovec-search

# Or directly from GitHub release tag
pnpm add github:flares-llc/kotovec-search#v0.1.0
```

## Usage

### React Hook (`@flares/kotovec-search` / `@flares/kotovec-search/react`)

```tsx
import { useHybridKotovecSearch } from "@flares/kotovec-search";

const { results, isRefining } = useHybridKotovecSearch({
  query,
  lang: "ja",
  entries: allEntries,
  localResults,
  endpoint: "https://api.example.com/api/public/kotovec-search",
  getId: (entry) => entry.id,
  getCandidate: (entry) => ({
    id: entry.id,
    title: entry.title,
    text: `${entry.title} ${entry.keywords}`,
    boost: entry.boost,
  }),
});
```

### Server / Cloudflare Worker Proxy (`@flares/kotovec-search/server`)

```ts
import { handleKotoVecSearchProxy } from "@flares/kotovec-search/server";

const { status, body } = await handleKotoVecSearchProxy(parsedBody, {
  apiKey: env.KOTOVEC_API_KEY,
  wordsBaseUrl: env.KOTOVEC_API_URL,
});
```
