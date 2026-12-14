import type { SearchResult } from "./retrieve";

/**
 * Formats search results into a context string for the LLM prompt,
 * including citation fields when available.
 */
export function buildContext(results: SearchResult[]): string {
  if (results.length === 0) {
    return "No specific policy information found for this query.";
  }

  return results
    .map((res, i) => {
      const programs = res.program?.join(", ") || "General";
      const type = res.content_type || "general";
      const title = res.source_title?.trim() || "Untitled source";
      const url = res.source_url?.trim();
      const citation = url
        ? `Title: ${title} | URL: ${url}`
        : `Title: ${title}`;
      const metadata = `[Source: ${programs} | Type: ${type} | ${citation}]`;
      return `CHUNK ${i + 1} ${metadata}\n${res.content}`;
    })
    .join("\n\n---\n\n");
}
