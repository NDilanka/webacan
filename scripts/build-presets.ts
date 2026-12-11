import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFactory, enrichModel, resampleModel } from '../src/lib/build-factory';
import { PRESET_ORDER } from '../src/lib/presets-list';
import { stripCreditsRemaining } from '../src/lib/public';
import type { FactoryModel, PresetFile } from '../src/lib/types';

const OUTPUT = resolve(process.cwd(), 'src/data/presets.json');
const MODES = ['--enrich-only', '--missing', '--all'] as const;
const RESAMPLE_PREFIX = '--resample=';
type Mode = (typeof MODES)[number];

interface Options {
  mode: Mode | 'resample';
  resample: string[];
}

// Default is --enrich-only: free probes on the existing models, no Context.dev calls.
// --resample=<domains> re-picks the sample pages of the listed domains only (1 map call and 2 scrapes each).
function parseArgs(args: string[]): Options {
  const resampleArgs = args.filter((arg) => arg.startsWith(RESAMPLE_PREFIX));
  const flags = args.filter((arg) => !arg.startsWith(RESAMPLE_PREFIX));
  const unknown = flags.filter((flag) => !(MODES as readonly string[]).includes(flag));
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}`);
  if (flags.length + resampleArgs.length > 1) {
    throw new Error('Pass one of --enrich-only, --missing, --all or --resample=<domains>.');
  }
  if (resampleArgs.length === 1) {
    const domains = resampleArgs[0].slice(RESAMPLE_PREFIX.length).split(',').map((d) => d.trim()).filter(Boolean);
    if (domains.length === 0) throw new Error('--resample needs at least one domain.');
    const unlisted = domains.filter((domain) => !(PRESET_ORDER as readonly string[]).includes(domain));
    if (unlisted.length) throw new Error(`Not a preset domain: ${unlisted.join(', ')}`);
    return { mode: 'resample', resample: domains };
  }
  return { mode: (flags[0] as Mode | undefined) ?? '--enrich-only', resample: [] };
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

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const resampling = new Set(options.resample);
  const existing = readExisting();
  const models: Record<string, FactoryModel> = {};
  const problems: string[] = [];
  let spentThisRun = 0;

  for (const domain of PRESET_ORDER) {
    const current = existing.models[domain];
    const bake = options.mode === '--all' || (options.mode === '--missing' && !current);
    let model: FactoryModel;
    let label: string;
    if (resampling.has(domain)) {
      if (!current) {
        problems.push(`${domain}: not baked yet, cannot re-sample`);
        continue;
      }
      loadApiKey();
      try {
        model = await resampleModel(current);
        const spent = model.totals.creditsConsumed - current.totals.creditsConsumed;
        spentThisRun += spent;
        label = `resampled (+${spent} credits)`;
      } catch (err) {
        problems.push(`${domain}: re-sample failed, kept the previous samples (${message(err)})`);
        model = await enrichModel(current);
        label = 'enriched (re-sample failed)';
      }
    } else if (bake) {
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
    if (resampling.has(domain)) {
      const samples = model.pages.filter((page) => page.kind === 'sample').map((page) => page.url);
      console.log(`  samples: ${samples.join(' ')}`);
    }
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
  const modeName = options.mode === 'resample' ? `--resample=${options.resample.join(',')}` : options.mode;
  console.log(`mode ${modeName}; Context.dev credits spent this run: ${spentThisRun}`);
  if (problems.length) {
    console.log(`problems:\n${problems.join('\n')}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(message(err));
  process.exitCode = 1;
});
