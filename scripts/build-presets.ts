import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFactory, enrichModel } from '../src/lib/build-factory';
import { PRESET_ORDER } from '../src/lib/presets-list';
import { stripCreditsRemaining } from '../src/lib/public';
import type { FactoryModel, PresetFile } from '../src/lib/types';

const OUTPUT = resolve(process.cwd(), 'src/data/presets.json');
const MODES = ['--enrich-only', '--missing', '--all'] as const;
type Mode = (typeof MODES)[number];

// Default is --enrich-only: free probes on the existing models, no Context.dev calls.
function parseMode(args: string[]): Mode {
  const flags = args.filter((arg) => arg.startsWith('--'));
  const unknown = flags.filter((flag) => !(MODES as readonly string[]).includes(flag));
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}`);
  if (flags.length > 1) throw new Error('Pass one of --enrich-only, --missing or --all.');
  return (flags[0] as Mode | undefined) ?? '--enrich-only';
}

// Reads CONTEXT_DEV_API_KEY from a local .env file without ever printing it.
function loadApiKey(): void {
  if (process.env.CONTEXT_DEV_API_KEY) return;
  const candidates = ['.env', '.env.local', '../../.env'];
  for (const rel of candidates) {
    const path = resolve(process.cwd(), rel);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = /^\s*CONTEXT_DEV_API_KEY\s*=\s*(.+?)\s*$/.exec(line);
      if (match) {
        process.env.CONTEXT_DEV_API_KEY = match[1].replace(/^["']|["']$/g, '');
        return;
      }
    }
  }
  throw new Error('CONTEXT_DEV_API_KEY is not set in the environment or a local .env file.');
}

function readExisting(): PresetFile {
  if (!existsSync(OUTPUT)) return { generatedAt: '', order: [], models: {} };
  return JSON.parse(readFileSync(OUTPUT, 'utf8')) as PresetFile;
}

function describe(domain: string, model: FactoryModel, label: string): string {
  const t = model.totals;
  return [
    domain,
    label,
    `urls=${t.urlsDiscovered}`,
    `pages=${t.pagesOk}/${t.pagesTotal}`,
    `brand=${model.brand.ok ? 'ok' : 'FAIL'}`,
    `accent=${model.brand.accent ?? 'none'}`,
    `ax=${model.ax.grade}/${model.ax.score}`,
    `median=${t.medianCompressionRatio ?? 'n/a'}`,
    `credits=${t.creditsConsumed}`,
    `calls=${t.apiCalls}`,
    `wall=${t.wallMs}ms`,
  ].join(' | ');
}

async function main(): Promise<void> {
  const mode = parseMode(process.argv.slice(2));
  const existing = readExisting();
  const models: Record<string, FactoryModel> = {};
  const problems: string[] = [];
  let spentThisRun = 0;

  for (const domain of PRESET_ORDER) {
    const current = existing.models[domain];
    const bake = mode === '--all' || (mode === '--missing' && !current);
    let model: FactoryModel;
    let label: string;
    if (bake) {
      loadApiKey();
      model = await buildFactory(domain, 'preset');
      spentThisRun += model.totals.creditsConsumed;
      label = 'baked';
    } else if (current) {
      model = await enrichModel(current);
      label = 'enriched';
    } else {
      problems.push(`${domain}: not baked yet, run with --missing`);
      continue;
    }
    models[domain] = model;
    console.log(describe(domain, model, label));
    if (!model.map.ok) problems.push(`${domain}: map failed (${model.map.error})`);
    if (!model.brand.ok) problems.push(`${domain}: brand failed (${model.brand.error})`);
    if (model.totals.pagesOk === 0) problems.push(`${domain}: no markdown pages`);
  }

  const file: PresetFile = stripCreditsRemaining({
    generatedAt: new Date().toISOString(),
    order: [...PRESET_ORDER],
    models,
  });
  writeFileSync(OUTPUT, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`mode ${mode}; Context.dev credits spent this run: ${spentThisRun}`);
  if (problems.length) {
    console.log(`problems:\n${problems.join('\n')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
