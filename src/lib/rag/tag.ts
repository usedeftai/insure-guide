/**
 * Port of fortune710/insure-guide data/pipeline/metadata_tagger.py.
 * Attaches retrieval metadata and detects negative-fact chunks.
 */

import type { TextChunk } from "./chunk";
import type { CorpusSourceConfig } from "./sources";

const NEGATIVE_PATTERNS = [
  /\bcannot\b/i,
  /\bnot eligible\b/i,
  /\bineligible\b/i,
  /\bdoes not qualify\b/i,
  /\bdo not qualify\b/i,
  /\bexcluded from\b/i,
  /\bnot available to\b/i,
  /\bnot covered\b/i,
  /\bnot enrolled\b/i,
  /\bnot permitted\b/i,
  /\bcannot enroll\b/i,
  /\bcannot apply\b/i,
  /\bno longer eligible\b/i,
  /\bfails to qualify\b/i,
  /\bnot qualify\b/i,
];

const NEGATIVE_THRESHOLD = 2;

export const VALID_PROGRAMS = new Set([
  "dc_alliance",
  "healthy_dc",
  "medicaid",
  "emergency_medicaid",
  "marketplace",
  "chip",
  "snap",
  "tanf",
  "medicare",
  "fqhc",
  "general",
]);

export const VALID_STATUS_TAGS = new Set([
  "all",
  "undocumented",
  "tps",
  "daca",
  "lpr_under5",
  "lpr_over5",
  "asylee",
  "refugee",
  "visa_holder",
  "parolee",
  "cofa",
]);

export const VALID_CONTENT_TYPES = new Set([
  "eligibility_rule",
  "negative_fact",
  "procedure",
  "explainer",
  "faq",
  "contact",
  "deadline",
]);

export const VALID_JURISDICTIONS = new Set(["state", "federal", "both"]);
export const VALID_STATES = new Set(["dc", "md", "va", "all"]);

export interface TaggedChunk extends TextChunk {
  sourceId: string;
  program: string[];
  statusTags: string[];
  contentType: string;
  urgency: number;
  jurisdiction: "state" | "federal" | "both";
  state: string[];
  validFrom: string;
  sourceType: string;
}

export function isNegativeFact(text: string): boolean {
  let matches = 0;
  for (const pattern of NEGATIVE_PATTERNS) {
    const found = text.match(new RegExp(pattern.source, pattern.flags + "g"));
    matches += found?.length ?? 0;
    if (matches >= NEGATIVE_THRESHOLD) return true;
  }
  return false;
}

export function tagChunk(chunk: TextChunk, source: CorpusSourceConfig): TaggedChunk {
  const baseContentType = validateContentType(source.content_type);
  const contentType = isNegativeFact(chunk.rawContent) ? "negative_fact" : baseContentType;
  const jurisdiction = validateJurisdiction(source.jurisdiction);
  const urgency = clampUrgency(source.urgency);

  return {
    ...chunk,
    sourceId: source.id,
    program: validateProgram(source.program),
    statusTags: validateStatusTags(source.status_tags),
    contentType,
    urgency,
    jurisdiction,
    state: validateState(source.state),
    validFrom: new Date().toISOString().slice(0, 10),
    sourceType: source.source_type,
  };
}

export function tagChunks(
  chunksBySource: Array<{ source: CorpusSourceConfig; chunks: TextChunk[] }>
): TaggedChunk[] {
  const tagged: TaggedChunk[] = [];
  for (const { source, chunks } of chunksBySource) {
    for (const chunk of chunks) {
      tagged.push(tagChunk(chunk, source));
    }
  }
  return tagged;
}

function validateProgram(program: string[] | undefined): string[] {
  const valid = (program ?? []).filter((p) => VALID_PROGRAMS.has(p));
  return valid.length > 0 ? valid : ["general"];
}

function validateStatusTags(statusTags: string[] | undefined): string[] {
  const valid = (statusTags ?? []).filter((s) => VALID_STATUS_TAGS.has(s));
  return valid.length > 0 ? valid : ["all"];
}

function validateContentType(contentType: string | undefined): string {
  return contentType && VALID_CONTENT_TYPES.has(contentType) ? contentType : "explainer";
}

function validateJurisdiction(jurisdiction: string | undefined): "state" | "federal" | "both" {
  if (jurisdiction && VALID_JURISDICTIONS.has(jurisdiction)) {
    return jurisdiction as "state" | "federal" | "both";
  }
  // Ancestor defaulted to dc_local; current schema only allows state|federal|both.
  return "state";
}

function validateState(state: string[] | undefined): string[] {
  const valid = (state ?? []).filter((s) => VALID_STATES.has(s));
  return valid.length > 0 ? valid : ["all"];
}

function clampUrgency(urgency: number | undefined): number {
  const value = Number.isFinite(urgency) ? Number(urgency) : 2;
  return Math.min(3, Math.max(1, Math.trunc(value)));
}
