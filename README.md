# Advance RAG

Ask questions about a document collection and get short, cited answers — and watch every step that produced them.

**Live demo:** _add your Render URL here after deploying_

A production-style retrieval-augmented generation (RAG) system in TypeScript: query translation, multi-query
retrieval with Reciprocal Rank Fusion, a self-grading retry loop (Corrective RAG), input/output guardrails,
background job queues, multi-tenant API keys, and a web UI that shows the pipeline live.

## What happens to a question

```
question
  │
  ├─ Input guard ── regex: secrets rejected, personal data masked
  │                 relevance gate: do THIS tenant's documents cover it? (1 embedding + 1 search)
  │                 safety check: harmful / prompt injection (small model)
  │
  ├─ Query translation ── rewrite · step-back question · 2–4 sub-questions · HyDE passage   (4 calls in parallel)
  │
  ├─ Retrieval ── ~8 searches in Qdrant → ~120 hits → Reciprocal Rank Fusion → top 5 passages
  │
  ├─ Answer ── short answer that cites passages as [1] [2], from the passages only
  │
  ├─ Judge ── scores 1–10; under 6 → adds the judge's missing-info keywords and searches again (max 3 retries)
  │
  └─ Output guard ── hides any secrets / personal data quoted from documents
```

Every step is streamed to the browser as it happens (Server-Sent Events), and the UI draws it as a trace with
one lane per stage, so a retry is visible as the path jumping back to Search.

## Architecture

```
browser ──HTTP──► Express API ──► Redis (BullMQ queues, rate limits, answer cache)
   ▲                  │                    │
   └──── SSE ◄────────┘◄── progress ── workers ──► OpenAI (models, embeddings)
                                           └─────► Qdrant (vectors, filtered per tenant)
```

- **API never does AI work**: it authenticates, rate-limits and enqueues; workers do the work. Scale by adding workers.
- **Multi-tenant**: API keys map to a tenant (`key:tenant`); every search and delete is filtered by tenant.
- **Uploads** (PDF/Markdown/text) are indexed by a background worker; re-uploading a file replaces it safely
  (new version written before the old one is deleted).
- **Answer cache**: repeated questions replay the stored run (0 model calls); invalidated when documents change.
- **Public demo mode**: visitors can ask without a key, capped at 3/min and 10/day per IP and 50/day in total (questions ≤ 500
  chars), so daily OpenAI spend has a hard ceiling; uploading needs a key.

## Run locally

Needs Node 22+, Docker, and an OpenAI API key.

```bash
cp .env.example .env          # then fill in OPENAI_API_KEY, passwords, API_KEYS (see comments)
npm install
npm run infra:up              # Redis + Qdrant in Docker
npm run index -- --fresh      # index everything in docs/
npm run build && npm start    # API + UI + workers on http://localhost:3000
```

Development: `npm run dev` (API + workers, reloads on change) and `npm run dev:web` (UI with hot reload on :5173).

Useful scripts (each step on its own, from the terminal):

| Command | What it shows | Model calls |
|---|---|---|
| `npm run retrieve -- --no-translate "…"` | Plain vector search | 1 embedding |
| `npm run translate -- "…"` | The rewritten queries | 4 |
| `npm run retrieve -- "…"` | Multi-query search + RRF | 4 + 1 embedding |
| `npm run ask -- "…"` | + answer with citations | +1 |
| `npm run crag -- "…"` | + judge and retries | 7–13 |
| `npm run guarded -- "…"` | Full pipeline with guardrails | 8–14 |
| `npm test` / `npm run typecheck` | Unit tests / types | 0 |

## Deploy on Render (free tier)

The app runs as **one free Render web service** (API + UI + workers in one process) with a **free Render Key
Value** (Redis). Vectors go to **Qdrant Cloud's free cluster**.

1. **Qdrant Cloud** — create a free cluster at cloud.qdrant.io. Copy its URL (`https://…:6333`) and an API key.
2. **Index the demo documents into it** from your machine, as tenant `demo`:
   ```bash
   QDRANT_URL=https://YOUR-CLUSTER:6333 QDRANT_API_KEY=YOUR-QDRANT-KEY QDRANT_COLLECTION=advance-rag-demo DEFAULT_TENANT=demo npm run index -- --fresh
   ```
3. **Make an API key** for uploading through the UI:
   ```bash
   node -e "console.log('k_' + require('crypto').randomBytes(24).toString('hex'))"
   ```
4. **Push this repo to GitHub**, then in Render: **New → Blueprint →** pick the repo. Render reads `render.yaml`
   and asks for: `OPENAI_API_KEY`, `QDRANT_URL`, `QDRANT_API_KEY`, and `API_KEYS` = `YOUR-API-KEY:demo`.
5. **Set a monthly budget** in the OpenAI dashboard (Settings → Limits). The demo is capped at 100 public
   questions/day, and cached questions are free, but a hard budget is the real safety net.

Notes: free web services sleep after 15 minutes without traffic, so the first visit after that takes about a
minute. Free Key Value has no persistence, which only affects queued jobs, rate-limit counters and the cache.

## Resume

**Advance RAG — production-style retrieval-augmented generation system** · TypeScript, Node.js, React, OpenAI, Qdrant, Redis/BullMQ, Render

- Built a Corrective RAG pipeline: multi-query translation (rewrite, step-back, decomposition, HyDE), retrieval
  with Reciprocal Rank Fusion, and an LLM judge that scores answers and retries with targeted keywords.
- Designed layered guardrails: regex secret/PII detection, a document-relevance gate that adapts to any uploaded
  corpus, an LLM safety classifier, prompt-injection fencing of retrieved text, and output redaction.
- Built an async architecture (Express API + BullMQ workers) with live progress over Server-Sent Events,
  multi-tenant API keys, Redis rate limits, and an answer cache that replays runs at zero model cost.
- Shipped a React UI that visualises each pipeline stage as a live trace, with clickable citations to source
  passages; deployed on Render with Qdrant Cloud.
