/**
 * Cohere embed-english-v3.0 helpers.
 *
 * Queries use input_type=search_query (runtime retrieval).
 * Documents use input_type=search_document (ingestion) — same model/dims as the
 * ancestor Python pipeline (fortune710/insure-guide cohere_embedder.py).
 */

export type CohereInputType = "search_query" | "search_document";

export const COHERE_EMBED_MODEL = "embed-english-v3.0";
export const COHERE_EMBED_DIMENSIONS = 1024;
/** Cohere v3 embed endpoint accepts up to 96 texts per request. */
export const COHERE_EMBED_BATCH_SIZE = 96;

export interface EmbedOptions {
  inputType?: CohereInputType;
  model?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Generates a 1024-dim embedding using Cohere's embed-english-v3.0.
 * Defaults to search_query for backward-compatible retrieval callers.
 */
export async function embedText(
  text: string,
  options: EmbedOptions = {}
): Promise<number[]> {
  const [vector] = await embedTexts([text], options);
  if (!vector) throw new Error("Cohere embed returned no vector");
  return vector;
}

export async function embedTexts(
  texts: string[],
  options: EmbedOptions = {}
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const apiKey = options.apiKey ?? process.env.COHERE_API_KEY;
  if (!apiKey) throw new Error("COHERE_API_KEY is not set");

  const inputType = options.inputType ?? "search_query";
  const model = options.model ?? COHERE_EMBED_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const vectors: number[][] = [];

  for (let offset = 0; offset < texts.length; offset += COHERE_EMBED_BATCH_SIZE) {
    const batch = texts.slice(offset, offset + COHERE_EMBED_BATCH_SIZE);
    const res = await fetchImpl("https://api.cohere.ai/v1/embed", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        texts: batch,
        model,
        input_type: inputType,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Cohere embed failed (${res.status}): ${err}`);
    }

    const data = (await res.json()) as { embeddings: number[][] };
    if (!Array.isArray(data.embeddings) || data.embeddings.length !== batch.length) {
      throw new Error(
        `Cohere embed returned unexpected batch size (wanted ${batch.length}, got ${data.embeddings?.length ?? 0})`
      );
    }
    vectors.push(...data.embeddings);
  }

  return vectors;
}
