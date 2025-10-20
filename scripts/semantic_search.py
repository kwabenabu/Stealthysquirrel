"""
Semantic search with Sentence-Transformers (BAAI/bge-base-en-v1.5)
and FAISS cosine similarity. Optional pgvector backend and reranker.

Deliverables (public API):
  - encode_posts(posts: list[str]) -> np.ndarray
  - build_index(vectors: np.ndarray)
  - search_similar(query: str, k: int = 5)

Environment (optional):
  - VECTOR_BACKEND=faiss|pgvector  (default: faiss)
  - PGVECTOR_URL=postgresql://user:pass@host:port/db  (activates pgvector)
  - USE_RERANKER=1 (use BAAI/bge-reranker-base for reordering top-k)
  - REDUCE_DIM=N (optional PCA dimensionality reduction for FAISS)

Best practices implemented:
  - Normalizes vectors to unit length and uses FAISS IndexFlatIP (cosine = dot on L2-normalized vectors).
  - Adds BGE query instruction when encoding queries for better retrieval quality.
  - Optional reranking via a cross-encoder (BAAI/bge-reranker-base) to refine top-k.

Note: This module is self-contained but requires
  pip install -U sentence-transformers faiss-cpu
Optionally for pgvector backend:
  pip install -U psycopg  # or psycopg2

If using pgvector, ensure your DB has:
  CREATE EXTENSION IF NOT EXISTS vector;
  CREATE TABLE IF NOT EXISTS embeddings_local (
    id BIGSERIAL PRIMARY KEY,
    text TEXT,
    embedding VECTOR(768)
  );
and a supporting index (for larger datasets):
  CREATE INDEX IF NOT EXISTS idx_embeddings_local_ivfflat
    ON embeddings_local USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
"""

from __future__ import annotations

import os
import math
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np

# Try to import FAISS (CPU). If not available, raise a helpful error on first use.
try:
    import faiss  # type: ignore
except Exception:  # pragma: no cover - surfaced at runtime if used
    faiss = None  # type: ignore

from sentence_transformers import SentenceTransformer

try:
    from sentence_transformers import CrossEncoder  # optional reranker
except Exception:  # pragma: no cover - optional
    CrossEncoder = None  # type: ignore


# -------------------------
# Global configuration/state
# -------------------------

MODEL_NAME = os.getenv("EMBED_MODEL", "BAAI/bge-base-en-v1.5")
RERANKER_NAME = os.getenv("RERANKER_MODEL", "BAAI/bge-reranker-base")
VECTOR_BACKEND = os.getenv("VECTOR_BACKEND", "faiss").lower()
if os.getenv("PGVECTOR_URL"):
    VECTOR_BACKEND = "pgvector"

USE_RERANKER = os.getenv("USE_RERANKER", "0").strip() not in ("", "0", "false", "False")

_model: Optional[SentenceTransformer] = None
_reranker: Optional[CrossEncoder] = None

# FAISS state
_faiss_index = None
_faiss_dim: Optional[int] = None
_faiss_texts: List[str] = []
_faiss_vecs: Optional[np.ndarray] = None
_faiss_metric: str = "ip"  # 'ip' (inner product) or 'l2' (squared L2)

# Used to associate vectors -> original posts when build_index(vectors) is called
_last_encoded_posts: List[str] = []


# -------------------------
# Utilities
# -------------------------

def _l2_normalize(x: np.ndarray, axis: int = 1, eps: float = 1e-12) -> np.ndarray:
    """L2-normalize along the given axis (default: rows)."""
    if x.ndim == 1:
        denom = np.linalg.norm(x) + eps
        return x / denom
    denom = np.linalg.norm(x, axis=axis, keepdims=True) + eps
    return x / denom


def _require_faiss():  # pragma: no cover - runtime check
    if faiss is None:
        raise ImportError(
            "faiss is not installed. Install with: pip install faiss-cpu"
        )


def _get_model() -> SentenceTransformer:
    global _model
    if _model is None:
        _model = SentenceTransformer(MODEL_NAME)
    return _model


def _get_reranker() -> CrossEncoder:
    if not USE_RERANKER:
        raise RuntimeError("Reranker disabled (set USE_RERANKER=1 to enable)")
    if CrossEncoder is None:
        raise ImportError(
            "CrossEncoder not available. Install sentence-transformers >=2.2 and try again."
        )
    global _reranker
    if _reranker is None:
        _reranker = CrossEncoder(RERANKER_NAME, max_length=512)
    return _reranker


def _format_query_for_bge(q: str) -> str:
    # Recommended query prefix for BGE models (improves retrieval quality)
    return f"Represent this sentence for searching relevant passages: {q}"


# -------------------------
# Public API
# -------------------------

def encode_posts(posts: List[str]) -> np.ndarray:
    """Encode a list of texts/posts to embeddings.

    - Uses BGE base v1.5 model.
    - Returns float32, L2-normalized matrix of shape (N, 768).
    - Stores the input posts so build_index() can associate vectors to the texts.
    """
    global _last_encoded_posts
    _last_encoded_posts = list(posts)

    model = _get_model()
    # Normalize for cosine similarity; convert_to_numpy ensures np.ndarray
    vecs = model.encode(
        posts,
        batch_size=32,
        convert_to_numpy=True,
        show_progress_bar=False,
        normalize_embeddings=True,
    ).astype(np.float32, copy=False)
    # Extra safety normalization (in case of older sentence-transformers)
    vecs = _l2_normalize(vecs)
    return vecs


def build_index(vectors: np.ndarray) -> None:
    """Build the vector index over the given embeddings.

    By default uses FAISS IndexFlatIP on L2-normalized vectors (cosine search).
    If PGVECTOR_URL is set (or VECTOR_BACKEND=pgvector), stores the vectors in
    a Postgres table named `embeddings_local` and uses pgvector for retrieval.
    """
    backend = VECTOR_BACKEND
    if backend == "faiss":
        _build_faiss_index(vectors)
    elif backend == "pgvector":
        _build_pgvector_index(vectors)
    else:
        raise ValueError(f"Unknown VECTOR_BACKEND: {backend}")


def search_similar(query: str, k: int = 5) -> List[Tuple[str, float, int]]:
    """Search top-k most similar items for the given query.

    Returns a list of (text, score, corpus_index) sorted by decreasing relevance.
    Applies optional cross-encoder reranking if USE_RERANKER=1.
    """
    backend = VECTOR_BACKEND

    # Encode the query with the BGE query instruction and normalize
    q = _format_query_for_bge(query)
    qv = _get_model().encode(
        [q], convert_to_numpy=True, show_progress_bar=False, normalize_embeddings=True
    ).astype(np.float32, copy=False)
    qv = _l2_normalize(qv)[0]

    if backend == "faiss":
        hits = _faiss_search(qv, k)
    elif backend == "pgvector":
        hits = _pgvector_search(qv, k)
    else:
        raise ValueError(f"Unknown VECTOR_BACKEND: {backend}")

    # Optional reranking with a cross-encoder (more precise but slower)
    if USE_RERANKER and hits:
        try:
            reranker = _get_reranker()
            pairs = [(query, t) for (t, _s, _i) in hits]
            scores = reranker.predict(pairs)
            # Reorder by reranker score (descending)
            reranked = sorted(
                zip(hits, scores), key=lambda x: float(x[1]), reverse=True
            )
            hits = [(t, float(s), i) for (t, _cs, i), s in reranked]
        except Exception:
            # Fail open: return FAISS/pgvector results
            pass

    return hits


# -------------------------
# FAISS backend
# -------------------------

def _maybe_reduce_dim(vecs: np.ndarray) -> np.ndarray:
    """Optional PCA-based dimensionality reduction via FAISS if REDUCE_DIM is set."""
    reduce_to = os.getenv("REDUCE_DIM")
    if not reduce_to:
        return vecs
    _require_faiss()
    d_from = vecs.shape[1]
    d_to = int(reduce_to)
    if d_to <= 0 or d_to >= d_from:
        return vecs
    mat = faiss.PCAMatrix(d_from, d_to)
    mat.train(vecs)
    reduced = mat.apply_py(vecs)
    # Re-normalize after reduction
    reduced = _l2_normalize(reduced.astype(np.float32, copy=False))
    return reduced


def _build_faiss_index(vectors: np.ndarray) -> None:
    global _faiss_index, _faiss_dim, _faiss_texts, _faiss_vecs, _faiss_metric
    _require_faiss()

    # Ensure float32 L2-normalized vectors
    vecs = vectors.astype(np.float32, copy=False)
    vecs = _l2_normalize(vecs)
    vecs = _maybe_reduce_dim(vecs)

    d = int(vecs.shape[1])
    index_name = os.getenv("FAISS_INDEX", "flat_ip").lower()
    if index_name in ("hnsw", "hnsw_flat", "hnsw-l2"):
        m = int(os.getenv("HNSW_M", "32"))
        index = faiss.IndexHNSWFlat(d, m)
        # Construction / search parameters
        index.hnsw.efConstruction = int(os.getenv("HNSW_EF_CONSTRUCTION", "200"))
        index.hnsw.efSearch = int(os.getenv("HNSW_EF_SEARCH", "64"))
        _faiss_metric = "l2"
    else:
        # Exact search with inner product on normalized vectors == cosine
        index = faiss.IndexFlatIP(d)
        _faiss_metric = "ip"
    index.add(vecs)

    _faiss_index = index
    _faiss_dim = d
    _faiss_vecs = vecs
    # Associate current vectors to last encoded posts (if available)
    _faiss_texts = list(_last_encoded_posts) if _last_encoded_posts else [""] * len(vecs)


def _faiss_search(qv: np.ndarray, k: int) -> List[Tuple[str, float, int]]:
    if _faiss_index is None:
        raise RuntimeError("FAISS index is empty. Call build_index(vectors) first.")
    q = _l2_normalize(qv.astype(np.float32, copy=False))
    D, I = _faiss_index.search(q.reshape(1, -1), int(k))
    # Convert raw FAISS distances to cosine-like scores in [-1, 1]
    if _faiss_metric == "ip":
        scores = D[0].tolist()
    else:
        # HNSW-L2 returns squared L2 distance d2; cos = 1 - 0.5 * d2 for unit vectors
        scores = [float(1.0 - 0.5 * max(0.0, d2)) for d2 in D[0].tolist()]
    idxs = I[0].tolist()
    hits: List[Tuple[str, float, int]] = []
    for rank, (i, s) in enumerate(zip(idxs, scores)):
        if i == -1:
            continue
        text = _faiss_texts[i] if 0 <= i < len(_faiss_texts) else ""
        hits.append((text, float(s), int(i)))
    return hits


# -------------------------
# pgvector backend
# -------------------------

def _pg_connect():  # pragma: no cover - requires DB
    url = os.getenv("PGVECTOR_URL")
    if not url:
        raise RuntimeError("PGVECTOR_URL not set; cannot use pgvector backend")
    try:
        import psycopg

        return psycopg.connect(url)  # v3
    except Exception:
        pass
    try:
        import psycopg2

        return psycopg2.connect(url)  # v2
    except Exception as e:
        raise ImportError(
            "Install psycopg or psycopg2 to use pgvector backend"
        ) from e


def _ensure_pg_schema(conn) -> None:  # pragma: no cover
    with conn.cursor() as cur:
        cur.execute(
            """
            CREATE EXTENSION IF NOT EXISTS vector;
            CREATE TABLE IF NOT EXISTS embeddings_local (
              id BIGSERIAL PRIMARY KEY,
              text TEXT,
              embedding VECTOR(768)
            );
            """
        )
    conn.commit()


def _vec_to_pg_literal(vec: np.ndarray) -> str:
    # pgvector accepts array-like literal: [0.1, 0.2, ...]
    return "[" + ",".join(f"{float(x):.6f}" for x in vec.tolist()) + "]"


def _build_pgvector_index(vectors: np.ndarray) -> None:  # pragma: no cover
    if not _last_encoded_posts:
        raise RuntimeError(
            "_last_encoded_posts is empty. Call encode_posts(posts) before build_index(vectors) when using pgvector."
        )
    vecs = _l2_normalize(vectors.astype(np.float32, copy=False))
    conn = _pg_connect()
    _ensure_pg_schema(conn)
    with conn.cursor() as cur:
        # Clear table for a clean rebuild (alternatively, upsert)
        cur.execute("TRUNCATE embeddings_local")
        rows = [(_last_encoded_posts[i], _vec_to_pg_literal(vecs[i])) for i in range(len(vecs))]
        # Use explicit cast to vector to avoid adapter dependencies
        args_sql = ",".join(cur.mogrify("(%s, %s::vector)", r).decode() for r in rows)
        cur.execute(
            f"INSERT INTO embeddings_local(text, embedding) VALUES {args_sql}"
        )
    conn.commit()
    conn.close()


def _pgvector_search(qv: np.ndarray, k: int) -> List[Tuple[str, float, int]]:  # pragma: no cover
    conn = _pg_connect()
    q = _vec_to_pg_literal(_l2_normalize(qv.astype(np.float32, copy=False)))
    hits: List[Tuple[str, float, int]] = []
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT text, 1 - (embedding <=> %s::vector) AS score, id
            FROM embeddings_local
            ORDER BY embedding <=> %s::vector
            LIMIT %s
            """,
            (q, q, int(k)),
        )
        for row in cur.fetchall():
            text, score, idx = row
            hits.append((text, float(score), int(idx)))
    conn.close()
    return hits


# -------------------------
# Optional: Evaluation helpers
# -------------------------

def _average_precision_at_k(relevant: Sequence[int], retrieved: Sequence[int], k: int) -> float:
    """Average Precision at k. relevant is a set/list of relevant doc IDs."""
    rel_set = set(relevant)
    ap_sum = 0.0
    hit_count = 0
    for i, doc_id in enumerate(retrieved[:k], start=1):
        if doc_id in rel_set:
            hit_count += 1
            precision_at_i = hit_count / i
            ap_sum += precision_at_i
    if not rel_set:
        return 0.0
    return ap_sum / min(len(rel_set), k)


def _ndcg_at_k(relevant: Sequence[int], retrieved: Sequence[int], k: int) -> float:
    """nDCG@k with binary relevance (1 for relevant, 0 otherwise)."""
    rel_set = set(relevant)
    def dcg(seq: Sequence[int]) -> float:
        s = 0.0
        for i, doc_id in enumerate(seq[:k], start=1):
            gain = 1.0 if doc_id in rel_set else 0.0
            s += gain / math.log2(i + 1)
        return s
    ideal = dcg(list(rel_set))
    if ideal == 0:
        return 0.0
    return dcg(retrieved) / ideal


def evaluate_map_ndcg(
    queries: List[str],
    relevance: Dict[int, Sequence[int]],
    k: int = 10,
) -> Dict[str, float]:
    """Compute MAP@k and mean nDCG@k over a set of queries.

    - queries: list of query strings (search run uses the already-built index).
    - relevance: mapping from query index -> list of relevant document indices.
    - k: cutoff.
    """
    map_scores = []
    ndcg_scores = []
    for qi, q in enumerate(queries):
        hits = search_similar(q, k=k)
        retrieved_idx = [i for (_t, _s, i) in hits]
        gold = list(relevance.get(qi, []))
        map_scores.append(_average_precision_at_k(gold, retrieved_idx, k))
        ndcg_scores.append(_ndcg_at_k(gold, retrieved_idx, k))
    return {
        "MAP@k": float(np.mean(map_scores) if map_scores else 0.0),
        "nDCG@k": float(np.mean(ndcg_scores) if ndcg_scores else 0.0),
    }


# -------------------------
# Minimal usage example (manual test)
# -------------------------

if __name__ == "__main__":  # pragma: no cover
    docs = [
        "The cat sat on the mat.",
        "A quick brown fox jumps over the lazy dog.",
        "Deep learning enables powerful language models.",
        "Vector databases speed up nearest neighbor search.",
        "Dogs are loyal animals and great pets.",
    ]
    print("Encoding posts …")
    vecs = encode_posts(docs)
    print("Building index …")
    build_index(vecs)
    print("Query: 'nearest neighbors' -> top-3")
    for t, s, i in search_similar("nearest neighbors", k=3):
        print(f"  score={s:.4f}  idx={i}  text={t}")
