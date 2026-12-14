/**
 * Port of fortune710/insure-guide data/pipeline/chunker.py.
 *
 * Settings (kept identical to the ancestor pipeline):
 *   chunk_size = 1000 characters
 *   chunk_overlap = 60 characters
 *   separators = H2 → H3 → blank line → newline → space
 *
 * Context prefix is appended AFTER splitting so it does not shrink chunk bodies.
 */

export interface TextChunk {
  index: number;
  /** Prefixed content that is embedded and stored. */
  content: string;
  /** Chunk body without the context prefix. */
  rawContent: string;
  tokenCount: number;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
}

export interface SourceChunkMeta {
  program?: string[];
  status_tags?: string[];
  content_type?: string;
  /** Optional override for the AS OF month (YYYY-MM). Defaults to today (UTC). */
  asOf?: string;
}

export const DEFAULT_CHUNK_MAX_CHARS = 1000;
export const DEFAULT_CHUNK_OVERLAP_CHARS = 60;

const SEPARATORS = ["\n## ", "\n### ", "\n\n", "\n", " ", ""] as const;

/** Approximate token count: 1 token ≈ 4 characters (same as ancestor pipeline). */
export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.floor(text.length / 4));
}

export function buildContextPrefix(meta: SourceChunkMeta, asOf = currentYearMonth()): string {
  const programs = (meta.program?.length ? meta.program : ["general"]).join(", ");
  const statuses = (meta.status_tags?.length ? meta.status_tags : ["all"]).join(", ");
  const contentType = meta.content_type ?? "explainer";
  return `[PROGRAM: ${programs} | STATUS: ${statuses} | TYPE: ${contentType} | AS OF: ${asOf}]`;
}

/**
 * Split Markdown into overlapping retrieval chunks with a metadata context prefix.
 */
export function chunkDocument(
  markdown: string,
  sourceMeta: SourceChunkMeta,
  options: ChunkOptions = {}
): TextChunk[] {
  const maxChars = options.maxChars ?? DEFAULT_CHUNK_MAX_CHARS;
  const overlapChars = Math.min(
    options.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS,
    Math.max(0, maxChars - 1)
  );

  const cleaned = cleanMarkdown(markdown);
  if (!cleaned) return [];

  const rawChunks = recursiveCharacterSplit(cleaned, maxChars, overlapChars);
  const prefix = buildContextPrefix(sourceMeta, sourceMeta.asOf);
  const chunks: TextChunk[] = [];

  for (const raw of rawChunks) {
    const rawContent = raw.trim();
    if (!rawContent) continue;
    const content = `${prefix}\n\n${rawContent}`;
    chunks.push({
      index: chunks.length,
      content,
      rawContent,
      tokenCount: estimateTokenCount(content),
    });
  }

  return chunks;
}

/** Split plain text with the same size/overlap defaults (no source metadata prefix). */
export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  return chunkDocument(text, { program: ["general"], status_tags: ["all"], content_type: "explainer" }, options);
}

function currentYearMonth(): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${now.getUTCFullYear()}-${month}`;
}

function cleanMarkdown(markdown: string): string {
  let text = markdown.replace(/\n{3,}/g, "\n\n");
  text = text.replace(/^\s*(skip to (main )?content|back to top)\s*$/gim, "");
  return text.trim();
}

/**
 * LangChain-style RecursiveCharacterTextSplitter.
 * Walks separators from coarsest to finest and merges pieces up to chunkSize.
 */
export function recursiveCharacterSplit(
  text: string,
  chunkSize: number,
  chunkOverlap: number,
  separators: readonly string[] = SEPARATORS
): string[] {
  return splitText(text, chunkSize, chunkOverlap, separators);
}

function splitText(
  text: string,
  chunkSize: number,
  chunkOverlap: number,
  separators: readonly string[]
): string[] {
  const finalChunks: string[] = [];
  let separator = separators[separators.length - 1] ?? "";
  let newSeparators: readonly string[] = [];

  for (let i = 0; i < separators.length; i++) {
    const sep = separators[i]!;
    if (sep === "") {
      separator = sep;
      break;
    }
    if (text.includes(sep)) {
      separator = sep;
      newSeparators = separators.slice(i + 1);
      break;
    }
  }

  const splits = separator === "" ? Array.from(text) : text.split(separator);
  const goodSplits: string[] = [];

  for (const split of splits) {
    if (split.length < chunkSize) {
      goodSplits.push(split);
      continue;
    }
    if (goodSplits.length > 0) {
      finalChunks.push(...mergeSplits(goodSplits, separator, chunkSize, chunkOverlap));
      goodSplits.length = 0;
    }
    finalChunks.push(...splitText(split, chunkSize, chunkOverlap, newSeparators));
  }

  if (goodSplits.length > 0) {
    finalChunks.push(...mergeSplits(goodSplits, separator, chunkSize, chunkOverlap));
  }

  return finalChunks.map((c) => c.trim()).filter(Boolean);
}

function mergeSplits(
  splits: string[],
  separator: string,
  chunkSize: number,
  chunkOverlap: number
): string[] {
  const docs: string[] = [];
  const currentDoc: string[] = [];
  let total = 0;

  const separatorLen = separator.length;

  for (const piece of splits) {
    const len = piece.length;
    const upcoming = total + len + (currentDoc.length > 0 ? separatorLen : 0);

    if (upcoming > chunkSize && currentDoc.length > 0) {
      const doc = joinDocs(currentDoc, separator);
      if (doc) docs.push(doc);

      while (
        total > chunkOverlap ||
        (total + len + (currentDoc.length > 0 ? separatorLen : 0) > chunkSize && total > 0)
      ) {
        total -= currentDoc[0]!.length + (currentDoc.length > 1 ? separatorLen : 0);
        currentDoc.shift();
      }
    }

    currentDoc.push(piece);
    total += len + (currentDoc.length > 1 ? separatorLen : 0);
  }

  const doc = joinDocs(currentDoc, separator);
  if (doc) docs.push(doc);
  return docs;
}

function joinDocs(docs: string[], separator: string): string {
  return docs.join(separator).trim();
}
