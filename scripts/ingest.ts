#!/usr/bin/env bun
/**
 * Knowledge-base ingestion CLI.
 *
 * Examples:
 *   bun run ingest -- --dry-run
 *   bun run ingest -- --chunk-only
 *   bun run ingest -- --source dc-medicaid-overview
 *   bun run ingest                 # full embed + upsert (needs env)
 */

import {
  formatDryRunReport,
  runIngestion,
} from "../src/lib/rag/ingest";

function parseArgs(argv: string[]) {
  const args = {
    dryRun: false,
    chunkOnly: false,
    sourceIds: [] as string[],
    configPath: undefined as string | undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--chunk-only") args.chunkOnly = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--config") {
      args.configPath = argv[++i];
    } else if (arg === "--source") {
      const id = argv[++i];
      if (id) args.sourceIds.push(id);
    } else if (arg.startsWith("--source=")) {
      args.sourceIds.push(arg.slice("--source=".length));
    }
  }

  return args;
}

function printHelp() {
  console.log(`InsureGuide corpus ingestion

Usage:
  bun run ingest -- --dry-run              Load local sources, chunk, print plan (no API keys)
  bun run ingest -- --chunk-only           Same as dry-run without the dry-run banner
  bun run ingest -- --source <id>          Limit to one manifest source id
  bun run ingest                           Embed with Cohere and upsert to Supabase

Environment for full runs:
  COHERE_API_KEY
  NEXT_PUBLIC_SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
  NEXT_PUBLIC_SUPABASE_ANON_KEY   (required by shared env parser)

Sources config: config/corpus-sources.json
Local markdown: data/sources/<local_file>
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const dryRun = args.dryRun || args.chunkOnly;
  if (!dryRun) {
    const required = [
      "COHERE_API_KEY",
      "NEXT_PUBLIC_SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ];
    const missing = required.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      console.error(
        `Missing env for full ingest: ${missing.join(", ")}\n` +
          `Use --dry-run to exercise fetch/chunk without credentials.`
      );
      process.exit(1);
    }
  }

  const result = await runIngestion({
    dryRun,
    chunkOnly: args.chunkOnly,
    sourceIds: args.sourceIds.length ? args.sourceIds : undefined,
    configPath: args.configPath,
  });

  console.log(formatDryRunReport(result));

  const missing = result.plans.filter((p) => p.status === "missing_file").length;
  if (missing > 0 && result.plans.every((p) => p.status === "missing_file")) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
