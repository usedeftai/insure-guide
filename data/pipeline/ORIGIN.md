# Corpus pipeline origin

The TypeScript ingestion under `src/lib/rag/` and `scripts/ingest.ts` is a
port of `fortune710/insure-guide` `data/pipeline/` (Python + Firecrawl +
LangChain + Cohere), last pushed 2026-07-03.

Kept identical:
- Source manifest metadata (now `config/corpus-sources.json`)
- Local scraped Markdown under `data/sources/`
- Chunk size 1000 / overlap 60 / separator priority / context prefix
- Cohere `embed-english-v3.0` at 1024 dims

Not vendored as Python: this app runtime is Bun/Hono; Firecrawl refresh remains
optional/out of band. Default ingest reads local Markdown (ancestor `--skip-scrape`).
