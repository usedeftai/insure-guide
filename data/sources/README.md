# Corpus source Markdown

Scraped / extracted source documents for knowledge-base ingestion.

These files were ported from `fortune710/insure-guide` `data/sources/` (Jul 2026).
Each ingest source in `config/corpus-sources.json` points at a `local_file` here.

Refresh workflow:

1. Update or replace the Markdown for a source (and optional sibling `.hash`).
2. Run `bun run ingest:dry-run` to confirm chunk counts.
3. Run `bun run ingest -- --source <id>` (or full `bun run ingest`) against Supabase.
