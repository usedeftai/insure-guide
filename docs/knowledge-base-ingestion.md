# Knowledge-base ingestion

InsureGuide answers policy questions with `ragLookup`, which embeds the query
(Cohere `search_query`) and retrieves nearest rows from `corpus_chunks`. Those
rows must be populated by this ingestion pipeline.

The pipeline is a TypeScript/Bun port of the Python corpus pipeline from
`fortune710/insure-guide` (`data/pipeline/`). Chunk size, overlap, context
prefix format, source manifest metadata, and Cohere model settings are kept the
same. Live Firecrawl scraping is not required for day-to-day runs: scraped
Markdown already lives under `data/sources/`.

## Quick start (no credentials)

```bash
bun run ingest:dry-run
# equivalent:
bun run ingest -- --dry-run
```

Dry-run loads every `seed_target: corpus_chunks|both` entry from
`config/corpus-sources.json`, reads `data/sources/<local_file>`, chunks with
**1000 / 60** character settings, and prints what would be embedded and upserted.
It does not call Cohere or Supabase.

## Full ingest (writes to Supabase)

```bash
# Required env (see .env.example)
COHERE_API_KEY=...
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...

bun run ingest
# or one source:
bun run ingest -- --source dc-medicaid-overview
```

Full mode embeds chunk text with Cohere `embed-english-v3.0` and
`input_type=search_document` (1024 dims), then upserts:

1. `corpus_sources` on unique `source_url`, storing `content_hash` and markdown
2. If the hash is unchanged, the source is skipped (idempotent re-run)
3. If the hash changed, prior chunks for that source get `valid_until=today` and
   new chunks are inserted

No schema migration is required for this flow. `match_chunks` already ignores
expired rows via `valid_until`.

## Adding sources

1. Add a Markdown file under `data/sources/…` (or refresh an existing one).
2. Append an entry to `config/corpus-sources.json` with:
   - `id`, `url`, `title`, `source_type`, `local_file`
   - `program`, `status_tags`, `content_type`, `urgency`, `jurisdiction`, `state`
   - `seed_target`: `corpus_chunks` (or `both`)
3. Run `bun run ingest:dry-run` and confirm the new source is `ready`.
4. Run `bun run ingest -- --source <id>` against a non-production project first.

Optional sibling `<file>.hash` files are honored when present (ancestor scrape
convention); otherwise the Markdown SHA-256 is used.

## Cadence

- Urgency `3` sources (time-sensitive eligibility changes): refresh weekly.
- Urgency `2`: monthly.
- Urgency `1`: as needed.

After refreshing Markdown (manually or via an external scraper), re-run
`bun run ingest`. Unchanged hashes are skipped.

## Related code

| Path | Role |
|------|------|
| `config/corpus-sources.json` | Declared source list (ported manifest) |
| `data/sources/` | Local Markdown corpus |
| `src/lib/rag/ingest.ts` | Orchestration |
| `src/lib/rag/chunk.ts` | 1000/60 splitter + context prefix |
| `src/lib/rag/embed.ts` | Cohere query/document embeddings |
| `src/lib/rag/upsert.ts` | Idempotent Supabase writes |
| `scripts/ingest.ts` | CLI |
