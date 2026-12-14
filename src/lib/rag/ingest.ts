/**
 * Knowledge-base ingestion orchestration.
 *
 * Port of fortune710/insure-guide data/pipeline/ingest.py to TypeScript/Bun:
 * load declared sources → chunk (1000/60) → tag → embed (Cohere search_document)
 * → idempotent upsert into corpus_sources / corpus_chunks.
 *
 * Default mode reads already-scraped markdown under data/sources/ (ancestor
 * --skip-scrape). Live Firecrawl refresh is intentionally not required here.
 */

import { chunkDocument } from "./chunk";
import { embedTexts } from "./embed";
import {
  corpusChunkSources,
  loadCorpusSourcesConfig,
  loadSourceMarkdown,
  type CorpusSourceConfig,
  type CorpusSourcesFile,
  type LoadedSourceText,
} from "./sources";
import { tagChunk, type TaggedChunk } from "./tag";
import {
  createSupabaseUpsertDb,
  upsertSourceChunks,
  type UpsertDb,
  type UpsertSourceResult,
} from "./upsert";

export interface IngestOptions {
  cwd?: string;
  configPath?: string;
  sourcesDir?: string;
  sourceIds?: string[];
  dryRun?: boolean;
  /** Chunk + tag only; do not call Cohere or Supabase. */
  chunkOnly?: boolean;
  db?: UpsertDb;
  embedFn?: (texts: string[]) => Promise<number[][]>;
}

export interface IngestSourcePlan {
  sourceId: string;
  title: string;
  url: string;
  localFile: string;
  contentHash: string;
  chunkCount: number;
  approxTokens: number;
  samplePrefix?: string;
  status: "ready" | "missing_file" | "empty";
}

export interface IngestResult {
  dryRun: boolean;
  chunkOnly: boolean;
  config: CorpusSourcesFile;
  plans: IngestSourcePlan[];
  taggedChunks: number;
  upsertResults: UpsertSourceResult[];
}

export async function runIngestion(options: IngestOptions = {}): Promise<IngestResult> {
  const cwd = options.cwd ?? process.cwd();
  const config = loadCorpusSourcesConfig(options.configPath, cwd);
  let sources = corpusChunkSources(config);

  if (options.sourceIds?.length) {
    const wanted = new Set(options.sourceIds);
    sources = sources.filter((s) => wanted.has(s.id));
    if (sources.length === 0) {
      throw new Error(`No matching corpus sources for ids: ${options.sourceIds.join(", ")}`);
    }
  }

  const loaded: LoadedSourceText[] = [];
  const plans: IngestSourcePlan[] = [];
  const prepared: Array<{
    loaded: LoadedSourceText;
    chunks: TaggedChunk[];
  }> = [];

  for (const source of sources) {
    const file = loadSourceMarkdown(source, {
      cwd,
      sourcesDir: options.sourcesDir,
    });

    if (!file) {
      plans.push({
        sourceId: source.id,
        title: source.title,
        url: source.url,
        localFile: source.local_file,
        contentHash: "",
        chunkCount: 0,
        approxTokens: 0,
        status: "missing_file",
      });
      continue;
    }

    const rawChunks = chunkDocument(file.markdown, source, {
      maxChars: config.chunk?.maxChars,
      overlapChars: config.chunk?.overlapChars,
    });
    const tagged = rawChunks.map((chunk) => tagChunk(chunk, source));
    loaded.push(file);
    prepared.push({ loaded: file, chunks: tagged });

    plans.push({
      sourceId: source.id,
      title: source.title,
      url: source.url,
      localFile: source.local_file,
      contentHash: file.contentHash,
      chunkCount: tagged.length,
      approxTokens: tagged.reduce((sum, c) => sum + c.tokenCount, 0),
      samplePrefix: tagged[0]?.content.split("\n\n")[0],
      status: tagged.length === 0 ? "empty" : "ready",
    });
  }

  const taggedChunks = prepared.reduce((sum, p) => sum + p.chunks.length, 0);

  if (options.dryRun || options.chunkOnly) {
    return {
      dryRun: Boolean(options.dryRun),
      chunkOnly: Boolean(options.chunkOnly),
      config,
      plans,
      taggedChunks,
      upsertResults: [],
    };
  }

  const embedFn =
    options.embedFn ??
    ((texts: string[]) =>
      embedTexts(texts, {
        inputType: "search_document",
        model: config.embedding?.model,
      }));

  const db = options.db ?? createSupabaseUpsertDb(await loadAdminClient());
  const upsertResults: UpsertSourceResult[] = [];

  for (const item of prepared) {
    if (item.chunks.length === 0) continue;
    const embeddings = await embedFn(item.chunks.map((c) => c.content));
    const withEmbeddings = item.chunks.map((chunk, i) => ({
      ...chunk,
      embedding: embeddings[i]!,
    }));

    const result = await upsertSourceChunks(db, {
      source: item.loaded.source,
      markdown: item.loaded.markdown,
      contentHash: item.loaded.contentHash,
      chunks: withEmbeddings,
    });
    upsertResults.push(result);
  }

  return {
    dryRun: false,
    chunkOnly: false,
    config,
    plans,
    taggedChunks,
    upsertResults,
  };
}

export function formatDryRunReport(result: IngestResult): string {
  const lines: string[] = [];
  lines.push("InsureGuide knowledge-base ingestion");
  lines.push(
    result.dryRun
      ? "Mode: dry-run (fetch/load + chunk only; no Cohere, no Supabase writes)"
      : result.chunkOnly
        ? "Mode: chunk-only"
        : "Mode: full ingest"
  );
  lines.push(
    `Chunk settings: maxChars=${result.config.chunk?.maxChars}, overlapChars=${result.config.chunk?.overlapChars}`
  );
  lines.push(
    `Embedding: model=${result.config.embedding?.model}, dims=${result.config.embedding?.dimensions}, input_type=${result.config.embedding?.inputType}`
  );
  lines.push("");

  const ready = result.plans.filter((p) => p.status === "ready");
  const missing = result.plans.filter((p) => p.status === "missing_file");
  const empty = result.plans.filter((p) => p.status === "empty");

  lines.push(
    `Sources: ${result.plans.length} declared for corpus (${ready.length} ready, ${missing.length} missing files, ${empty.length} empty)`
  );
  lines.push(`Chunks that would be embedded/upserted: ${result.taggedChunks}`);
  lines.push("");

  for (const plan of result.plans) {
    lines.push(
      `- [${plan.status}] ${plan.sourceId}: ${plan.chunkCount} chunks, ~${plan.approxTokens} tokens`
    );
    lines.push(`    title: ${plan.title}`);
    lines.push(`    url: ${plan.url}`);
    lines.push(`    file: data/sources/${plan.localFile}`);
    if (plan.contentHash) lines.push(`    hash: ${plan.contentHash.slice(0, 12)}…`);
    if (plan.samplePrefix) lines.push(`    prefix: ${plan.samplePrefix}`);
  }

  if (result.upsertResults.length > 0) {
    lines.push("");
    lines.push("Upsert results:");
    for (const r of result.upsertResults) {
      lines.push(`- ${r.sourceId}: ${r.action} (${r.chunkCount} chunks)`);
    }
  }

  return lines.join("\n");
}

async function loadAdminClient() {
  const { createAdminClient } = await import("../supabase");
  return createAdminClient();
}

export type { CorpusSourceConfig };
