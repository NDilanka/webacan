import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import presetFile from '../src/data/presets.json';
import { PRESET_ORDER } from '../src/lib/presets-list';
import type { FactoryModel, PresetFile } from '../src/lib/types';
import {
  applyEvent,
  buildScene,
  footprintOf,
  medianContentShare,
  sourceFromModel,
  uiTags,
  type Scene,
  type SceneSource,
} from '../src/lib/scene';
import { computeSceneSignature, countPathCrossings } from '../src/lib/router';
import { CAMERAS, DEFAULT_VIEW, FINISHES, drawScene, labelContrast, type DrawContext } from '../src/lib/render';

const models = (presetFile as unknown as PresetFile).models;

function modelFor(domain: string): FactoryModel {
  const model = Object.prototype.hasOwnProperty.call(models, domain) ? models[domain] : undefined;
  assert.ok(model, `preset model missing for ${domain}`);
  return model;
}

function sceneFor(domain: string): Scene {
  return buildScene(sourceFromModel(modelFor(domain)));
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

function rectsOverlap(a: { c: number; r: number; w: number; h: number }, b: { c: number; r: number; w: number; h: number }): boolean {
  return a.c < b.c + b.w && b.c < a.c + a.w && a.r < b.r + b.h && b.r < a.r + a.h;
}

/** Accepts every canvas call and returns itself, so drawScene can run without a DOM. */
function recordingContext(): DrawContext {
  const sink: unknown = new Proxy(function sink() {}, {
    get: (_target, prop) => (prop === Symbol.toPrimitive ? () => 0 : prop === 'width' || prop === 'height' ? 0 : sink),
    set: () => true,
    apply: () => sink,
  });
  return sink as DrawContext;
}

describe('preset scenes', () => {
  const scenes = PRESET_ORDER.map((domain) => [domain, sceneFor(domain)] as const);

  it('lists eight presets with posthog.com as the default', () => {
    assert.equal(PRESET_ORDER.length, 8);
    assert.equal(PRESET_ORDER[0], 'posthog.com');
  });

  it('gives every preset a different signature', () => {
    const signatures = scenes.map(([, scene]) => scene.signature);
    signatures.forEach((signature) => assert.match(signature, /^[0-9a-f]{16}$/));
    assert.equal(new Set(signatures).size, PRESET_ORDER.length);
  });

  it('builds the same signature on every run', () => {
    for (const [domain, scene] of scenes) {
      assert.equal(sceneFor(domain).signature, scene.signature, domain);
    }
  });

  it('keeps machine labels from overlapping each other', () => {
    for (const [domain, scene] of scenes) {
      for (let i = 0; i < scene.nodes.length; i++) {
        for (let j = i + 1; j < scene.nodes.length; j++) {
          const a = scene.nodes[i];
          const b = scene.nodes[j];
          assert.ok(!boxesOverlap(a.labelBox, b.labelBox), `${domain}: labels ${a.id} and ${b.id} overlap`);
        }
      }
    }
  });

  it('keeps machine footprints from overlapping', () => {
    for (const [domain, scene] of scenes) {
      const rects = scene.nodes.map((node) => ({ id: node.id, ...footprintOf(node) }));
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          assert.ok(!rectsOverlap(rects[i], rects[j]), `${domain}: ${rects[i].id} and ${rects[j].id} overlap`);
        }
      }
    }
  });

  it('routes every belt on single orthogonal steps with no U-turns', () => {
    for (const [domain, scene] of scenes) {
      for (const edge of scene.edges) {
        assert.ok(edge.path.length >= 2, `${domain}: belt ${edge.id} has no route`);
        for (let k = 1; k < edge.path.length; k++) {
          const [pc, pr] = edge.path[k - 1];
          const [c, r] = edge.path[k];
          assert.equal(Math.abs(c - pc) + Math.abs(r - pr), 1, `${domain}: belt ${edge.id} step ${k} is not one orthogonal cell`);
          if (k >= 2) assert.notDeepEqual(edge.path[k - 2], edge.path[k], `${domain}: belt ${edge.id} doubles back at ${k}`);
        }
      }
    }
  });

  it('has zero belt crossings on every preset', () => {
    for (const [domain, scene] of scenes) {
      assert.equal(countPathCrossings(scene.edges.map((edge) => edge.path)), 0, domain);
      assert.equal(computeSceneSignature(scene), scene.signature, domain);
    }
  });
});

describe('page metrics', () => {
  it('puts the cursor.com median content share near 3.1%', () => {
    const { value, n } = medianContentShare(modelFor('cursor.com').pages);
    assert.ok(n > 0);
    assert.ok(value !== null && Math.abs(value - 0.0311) < 0.0005, `got ${value}`);
  });

  it('tags a page as text-heavy only above a quarter content share', () => {
    const base = modelFor('cursor.com').pages[0];
    const withShare = (markdownChars: number) => ({ ...base, htmlChars: 1000, markdownChars, compressionRatio: null });
    assert.deepEqual(uiTags(withShare(250), null).filter((tag) => tag === 'text-heavy'), []);
    assert.ok(uiTags(withShare(260), null).includes('text-heavy'));
  });

  it('reports no median when there are no pages', () => {
    assert.deepEqual(medianContentShare([]), { value: null, n: 0 });
  });
});

describe('streaming build', () => {
  it('builds a partial scene without throwing', () => {
    const full = sourceFromModel(modelFor('posthog.com'));
    const partial: SceneSource = { gate: full.gate, map: full.map, brand: full.brand, complete: false };
    assert.ok(buildScene(partial).nodes.length > 0);
  });

  it('folds every stream event into the same scene a non-streamed build gives', () => {
    const model = modelFor('posthog.com');
    const full = sourceFromModel(model);
    let folded: SceneSource = { gate: full.gate, map: full.map, brand: full.brand, siteProbes: full.siteProbes };
    for (const page of full.pages ?? []) {
      if (page.probe) folded = applyEvent(folded, { type: 'page_probe', url: page.url, probe: page.probe });
      if (page.page) folded = applyEvent(folded, { type: 'page_scrape', page: page.page });
    }
    folded = { ...folded, complete: full.complete };
    assert.equal(buildScene(folded).signature, buildScene(full).signature);
  });
});

describe('finish and camera', () => {
  it('keeps label text at 4.5:1 contrast or better on both finishes', () => {
    for (const finish of FINISHES) {
      assert.ok(labelContrast(finish) >= 4.5, `${finish} is ${labelContrast(finish).toFixed(2)}:1`);
    }
  });

  it('draws every camera, finish and label setting without a DOM', () => {
    const scene = sceneFor('cursor.com');
    for (const finish of FINISHES) {
      for (const camera of CAMERAS) {
        for (const labels of [true, false]) {
          drawScene(recordingContext(), scene, {
            width: 800,
            height: 600,
            view: DEFAULT_VIEW,
            camera,
            finish,
            accent: null,
            selectedId: scene.nodes[0]?.id ?? null,
            labels,
            running: true,
            time: 1,
            speed: 1,
          });
        }
      }
    }
  });
});
