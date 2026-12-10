import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFactory } from '../src/lib/build-factory';
import { PRESET_DOMAINS } from '../src/lib/presets-list';
import type { FactoryModel, PresetFile } from '../src/lib/types';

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

async function main(): Promise<void> {
  loadApiKey();
  const models: Record<string, FactoryModel> = {};
  const problems: string[] = [];

  for (const domain of PRESET_DOMAINS) {
    const started = Date.now();
    const model = await buildFactory(domain, 'preset');
    models[domain] = model;
    const t = model.totals;
    const line = [
      domain,
      `urls=${t.urlsDiscovered}`,
      `pages=${t.pagesOk}/${t.pagesTotal}`,
      `brand=${model.brand.ok ? 'ok' : 'FAIL'}`,
      `accent=${model.brand.accent ?? 'none'}`,
      `credits=${t.creditsConsumed}`,
      `calls=${t.apiCalls}`,
      `wall=${Date.now() - started}ms`,
    ].join(' | ');
    console.log(line);
    if (!model.map.ok) problems.push(`${domain}: map failed (${model.map.error})`);
    if (!model.brand.ok) problems.push(`${domain}: brand failed (${model.brand.error})`);
    if (t.pagesOk === 0) problems.push(`${domain}: no markdown pages`);
  }

  const file: PresetFile = {
    generatedAt: new Date().toISOString(),
    order: [...PRESET_DOMAINS],
    models,
  };
  const totalCredits = Object.values(models).reduce((sum, m) => sum + m.totals.creditsConsumed, 0);
  writeFileSync(resolve(process.cwd(), 'src/data/presets.json'), `${JSON.stringify(file, null, 2)}\n`);
  console.log(`total credits consumed for presets: ${totalCredits}`);
  if (problems.length) {
    console.log('problems:\n' + problems.join('\n'));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
