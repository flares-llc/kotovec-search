export interface HybridSearchCandidate {
    id: string;
    title: string;
    text: string;
    boost?: number;
}
export interface KotoVecSearchRequest {
    query: string;
    lang?: string;
    candidates: HybridSearchCandidate[];
}
export interface KotoVecSearchHit {
    id: string;
    score: number;
}
export interface KotoVecSearchResponse {
    ok: boolean;
    hits: KotoVecSearchHit[];
    degraded?: boolean;
    elapsedMs?: number;
}
//# sourceMappingURL=types.d.ts.map