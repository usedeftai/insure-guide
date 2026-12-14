import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_CHUNK_MAX_CHARS,
  DEFAULT_CHUNK_OVERLAP_CHARS,
} from "./chunk";

export type SeedTarget = "corpus_chunks" | "service_locations" | "both";

export interface CorpusSourceConfig {
  id: string;
  url: string;
  title: string;
  source_type: string;
  local_file: string;
  program: string[];
  status_tags: string[];
  content_type: string;
  urgency: number;
  jurisdiction: string;
  state: string[];
  requires_js?: boolean;
  seed_target: SeedTarget;
}

export interface CorpusSourcesFile {
  description?: string;
  chunk?: {
    maxChars?: number;
    overlapChars?: number;
  };
  embedding?: {
    model?: string;
    dimensions?: number;
    inputType?: string;
  };
  sources: CorpusSourceConfig[];
}

export interface LoadedSourceText {
  source: CorpusSourceConfig;
  markdown: string;
  contentHash: string;
  absolutePath: string;
}

export const DEFAULT_SOURCES_CONFIG_PATH = "config/corpus-sources.json";
export const DEFAULT_SOURCES_DIR = "data/sources";

export function loadCorpusSourcesConfig(
  configPath = DEFAULT_SOURCES_CONFIG_PATH,
  cwd = process.cwd()
): CorpusSourcesFile {
  const absolute = resolve(cwd, configPath);
  const raw = JSON.parse(readFileSync(absolute, "utf8")) as CorpusSourcesFile;
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
    throw new Error(`No sources declared in ${absolute}`);
  }
  return {
    ...raw,
    chunk: {
      maxChars: raw.chunk?.maxChars ?? DEFAULT_CHUNK_MAX_CHARS,
      overlapChars: raw.chunk?.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS,
    },
    embedding: {
      model: raw.embedding?.model ?? "embed-english-v3.0",
      dimensions: raw.embedding?.dimensions ?? 1024,
      inputType: raw.embedding?.inputType ?? "search_document",
    },
  };
}

export function corpusChunkSources(config: CorpusSourcesFile): CorpusSourceConfig[] {
  return config.sources.filter((s) => s.seed_target === "corpus_chunks" || s.seed_target === "both");
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Load scraped/local markdown for a source. Prefers sibling `.hash` when present
 * (ancestor pipeline convention); otherwise hashes the markdown itself.
 */
export function loadSourceMarkdown(
  source: CorpusSourceConfig,
  options: { sourcesDir?: string; cwd?: string } = {}
): LoadedSourceText | null {
  const cwd = options.cwd ?? process.cwd();
  const sourcesDir = options.sourcesDir ?? DEFAULT_SOURCES_DIR;
  const absolutePath = resolve(cwd, sourcesDir, source.local_file);
  if (!existsSync(absolutePath)) return null;

  const markdown = readFileSync(absolutePath, "utf8").trim();
  if (!markdown) return null;

  const hashPath = `${absolutePath}.hash`;
  const contentHash = existsSync(hashPath)
    ? readFileSync(hashPath, "utf8").trim() || sha256Text(markdown)
    : sha256Text(markdown);

  return { source, markdown, contentHash, absolutePath };
}

export function mapDbSourceType(sourceType: string): string {
  const typeMap: Record<string, string> = {
    article: "manual",
    org_page: "manual",
    policy_org: "manual",
    gov_pdf: "pdf",
  };
  return typeMap[sourceType] ?? sourceType;
}
