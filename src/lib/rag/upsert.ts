/**
 * Idempotent corpus upsert adapted from fortune710/insure-guide ingest.py.
 *
 * Strategy per source:
 *   1. Look up corpus_sources by unique source_url
 *   2. If content_hash unchanged → skip (re-running does not duplicate)
 *   3. Else upsert source row, expire prior chunks (valid_until=today), insert new chunks
 *
 * Current schema has no corpus_chunks.is_active column; validity is expressed via
 * valid_until (match_chunks already filters expired rows). No migration required.
 */

import { mapDbSourceType, type CorpusSourceConfig } from "./sources";
import type { TaggedChunk } from "./tag";

export interface UpsertSourceInput {
  source: CorpusSourceConfig;
  markdown: string;
  contentHash: string;
  chunks: Array<TaggedChunk & { embedding: number[] }>;
  fetchedAt?: string;
}

export interface UpsertSourceResult {
  sourceId: string;
  sourceUuid: string;
  action: "skipped_unchanged" | "inserted" | "refreshed";
  chunkCount: number;
}

export interface ExistingSourceRow {
  id: string;
  content_hash: string | null;
}

/** Narrow DB surface so unit tests can mock without Supabase. */
export interface UpsertDb {
  findSourceByUrl(sourceUrl: string): Promise<ExistingSourceRow | null>;
  upsertSource(record: Record<string, unknown>): Promise<{ id: string }>;
  expireActiveChunks(sourceUuid: string, validUntil: string): Promise<void>;
  insertChunks(rows: Record<string, unknown>[]): Promise<void>;
}

const CONTENT_TYPE_MAP: Record<string, string> = {
  // Ancestor mapped faq → explainer for a historical CHECK constraint.
  // Current baseline has no content_type CHECK, so we keep faq as faq.
};

/**
 * Pure helper: skip when the stored content hash already matches.
 */
export function shouldSkipUnchanged(
  existingHash: string | null | undefined,
  nextHash: string
): boolean {
  return Boolean(existingHash) && existingHash === nextHash;
}

export async function upsertSourceChunks(
  db: UpsertDb,
  input: UpsertSourceInput
): Promise<UpsertSourceResult> {
  const now = input.fetchedAt ?? new Date().toISOString();
  const today = now.slice(0, 10);
  const { source, markdown, contentHash, chunks } = input;

  const existing = await db.findSourceByUrl(source.url);
  if (existing && shouldSkipUnchanged(existing.content_hash, contentHash)) {
    return {
      sourceId: source.id,
      sourceUuid: existing.id,
      action: "skipped_unchanged",
      chunkCount: 0,
    };
  }

  const sourceRecord = {
    title: source.title,
    source_url: source.url,
    source_type: mapDbSourceType(source.source_type),
    md_content: markdown,
    content_hash: contentHash,
    last_scraped_at: now,
    is_active: true,
    metadata: {
      manifest_id: source.id,
      program: source.program,
      urgency: source.urgency,
      jurisdiction: source.jurisdiction,
      state: source.state,
      status_tags: source.status_tags,
      content_type: source.content_type,
    },
  };

  const { id: sourceUuid } = await db.upsertSource(sourceRecord);
  const action: UpsertSourceResult["action"] = existing ? "refreshed" : "inserted";

  await db.expireActiveChunks(sourceUuid, today);

  const insertable = chunks
    .filter((c) => Array.isArray(c.embedding) && c.embedding.length > 0)
    .map((c) => ({
      source_id: sourceUuid,
      content: c.content,
      embedding: c.embedding,
      chunk_index: c.index,
      token_count: c.tokenCount,
      program: c.program,
      status_tags: c.statusTags,
      state: c.state,
      content_type: CONTENT_TYPE_MAP[c.contentType] ?? c.contentType,
      urgency: c.urgency,
      jurisdiction: c.jurisdiction,
      valid_from: c.validFrom,
      valid_until: null,
    }));

  if (insertable.length > 0) {
    await db.insertChunks(insertable);
  }

  return {
    sourceId: source.id,
    sourceUuid,
    action,
    chunkCount: insertable.length,
  };
}

/** Supabase-backed UpsertDb using the service-role admin client. */
export function createSupabaseUpsertDb(client: {
  from: (table: string) => any;
}): UpsertDb {
  return {
    async findSourceByUrl(sourceUrl: string) {
      const { data, error } = await client
        .from("corpus_sources")
        .select("id, content_hash")
        .eq("source_url", sourceUrl)
        .maybeSingle();
      if (error) throw new Error(`corpus_sources lookup failed: ${error.message}`);
      return (data as ExistingSourceRow | null) ?? null;
    },

    async upsertSource(record: Record<string, unknown>) {
      const { data, error } = await client
        .from("corpus_sources")
        .upsert(record, { onConflict: "source_url" })
        .select("id")
        .single();
      if (error || !data) {
        throw new Error(`corpus_sources upsert failed: ${error?.message ?? "no data"}`);
      }
      return { id: (data as { id: string }).id };
    },

    async expireActiveChunks(sourceUuid: string, validUntil: string) {
      const { error } = await client
        .from("corpus_chunks")
        .update({ valid_until: validUntil })
        .eq("source_id", sourceUuid)
        .is("valid_until", null);
      if (error) throw new Error(`expire chunks failed: ${error.message}`);
    },

    async insertChunks(rows: Record<string, unknown>[]) {
      const { error } = await client.from("corpus_chunks").insert(rows);
      if (error) throw new Error(`insert chunks failed: ${error.message}`);
    },
  };
}
