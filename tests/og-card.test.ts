import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import presetFile from '../src/data/presets.json';
import {
  DEFAULT_ACCENT,
  DISCLOSURE,
  OG_HEIGHT,
  OG_WIDTH,
  SITE_URL,
  findOgModel,
  ogFacts,
} from '../src/lib/og-card';
import { shareLabel } from '../src/lib/share-label';
import { createMemoryStore, type Store } from '../src/lib/store';
import type { FactoryModel, PresetFile } from '../src/lib/types';

const presets = presetFile as unknown as PresetFile;

function presetFor(domain: string): FactoryModel {
  const model = presets.models[domain];
  assert.ok(model, `preset model missing for ${domain}`);
  return model;
}

describe('og image constants', () => {
  it('sizes the unfurl image as a 1200 by 630 card on the live site', () => {
    assert.equal(OG_WIDTH, 1200);
    assert.equal(OG_HEIGHT, 630);
    assert.equal(SITE_URL, 'https://webacan.vercel.app');
  });

  it('carries the credit disclosure the brand rules require', () => {
    assert.equal(DISCLOSURE, 'API credits provided by Context.dev');
  });
});

describe('shareLabel', () => {
  it('shows n/a when there is no finite ratio', () => {
    assert.equal(shareLabel(null), 'n/a');
    assert.equal(shareLabel(undefined), 'n/a');
    assert.equal(shareLabel(Number.NaN), 'n/a');
  });

  it('keeps one decimal under 10 percent and rounds above it', () => {
    assert.equal(shareLabel(0.007), '0.7%');
    assert.equal(shareLabel(0.0613), '6.1%');
    assert.equal(shareLabel(0.1313), '13%');
    assert.equal(shareLabel(0.381), '38%');
  });
});

describe('ogFacts', () => {
  it('takes the accent, grade and home numbers from the stored model', () => {
    const model = presetFor('posthog.com');
    const facts = ogFacts(model);
    assert.equal(facts.domain, 'posthog.com');
    assert.equal(facts.accent, model.brand.accent);
    assert.equal(facts.grade, model.ax.grade);
    assert.equal(facts.score, model.ax.score);
    assert.equal(facts.median, shareLabel(model.totals.medianCompressionRatio));
    assert.equal(facts.pagesOk, model.totals.pagesOk);
    assert.ok(facts.home, 'the home page is shown');
    assert.ok(facts.home.htmlChars > 0);
    assert.equal(facts.home.share, shareLabel(model.pages.find((p) => p.kind === 'home')?.compressionRatio));
  });

  it('sizes at most four sectors and gives the largest one the top size', () => {
    const facts = ogFacts(presetFor('posthog.com'));
    assert.ok(facts.sectors.length >= 1 && facts.sectors.length <= 4);
    for (const sector of facts.sectors) assert.ok(sector.size >= 24 && sector.size <= 44);
    assert.equal(Math.max(...facts.sectors.map((s) => s.size)), 44);
  });

  it('falls back to the default accent when the stored accent is not a hex colour', () => {
    const model = presetFor('posthog.com');
    const facts = ogFacts({ ...model, brand: { ...model.brand, accent: 'url(javascript:alert(1))' } });
    assert.equal(facts.accent, DEFAULT_ACCENT);
  });

  it('has no home figures when no home page was read', () => {
    const model = presetFor('posthog.com');
    const facts = ogFacts({ ...model, pages: [] });
    assert.equal(facts.home, null);
    assert.equal(facts.sectors.length, Math.min(4, model.map.sectors.length));
  });
});

describe('findOgModel', () => {
  it('returns a shipped preset without touching the store', async () => {
    const model = await findOgModel('posthog.com', presets, createMemoryStore());
    assert.equal(model?.domain, 'posthog.com');
  });

  it('normalises the requested domain before the lookup', async () => {
    const model = await findOgModel('POSTHOG.COM', presets, createMemoryStore());
    assert.equal(model?.domain, 'posthog.com');
  });

  it('returns null for a domain that was never built, so no live build starts', async () => {
    assert.equal(await findOgModel('never-built-example.org', presets, createMemoryStore()), null);
  });

  it('returns a cached live model when one exists', async () => {
    const store = createMemoryStore();
    const cached = { ...presetFor('linear.app'), domain: 'acme-cached.com' };
    await store.setCachedModel('acme-cached.com', cached);
    assert.equal((await findOgModel('acme-cached.com', presets, store))?.domain, 'acme-cached.com');
  });

  it('refuses private hosts', async () => {
    const store = createMemoryStore();
    assert.equal(await findOgModel('localhost', presets, store), null);
    assert.equal(await findOgModel('127.0.0.1', presets, store), null);
  });

  it('returns null when the cache is unavailable', async () => {
    const memory = createMemoryStore();
    const broken: Store = {
      ...memory,
      getCachedModel: async () => {
        throw new Error('cache is down');
      },
    };
    assert.equal(await findOgModel('never-built-example.org', presets, broken), null);
  });
});
