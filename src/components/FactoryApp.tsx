'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import FactoryCanvas from './FactoryCanvas';
import { Inspector, PageList, Telemetry } from './FactoryPanels';
import { downloadFactoryCard } from '@/lib/card';
import { normalizeDomain, validatePublicDomain } from '@/lib/domain';
import { PRESET_DOMAINS } from '@/lib/presets-list';
import { buildScene, type Scene } from '@/lib/scene';
import type { View } from '@/lib/render';
import presetFile from '@/data/presets.json';
import type { FactoryModel, PresetFile } from '@/lib/types';

const presets = presetFile as PresetFile;
const SPEEDS = [1, 2, 4] as const;
type Speed = (typeof SPEEDS)[number];
const EMPTY_SCENE: Scene = { nodes: [], edges: [] };
const START_VIEW: View = { panX: 0, panY: 0, zoom: 1 };

function presetModel(domain: string): FactoryModel | null {
  return Object.prototype.hasOwnProperty.call(presets.models, domain) ? presets.models[domain] ?? null : null;
}

function shareLink(domain: string): string {
  return `${window.location.origin}/?domain=${encodeURIComponent(domain)}`;
}

function quoteText(model: FactoryModel, link: string): string {
  const t = model.totals;
  return `I pointed WebAcan at ${model.domain} with Context.dev: ${t.urlsDiscovered.toLocaleString('en-US')} URLs mapped and ${t.pagesOk} of ${t.pagesTotal} pages turned into Markdown in ${(t.wallMs / 1000).toFixed(1)} s. ${link}`;
}

export default function FactoryApp() {
  const [model, setModel] = useState<FactoryModel | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>(START_VIEW);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<Speed>(1);

  const scene = useMemo(() => (model ? buildScene(model) : EMPTY_SCENE), [model]);
  const selected = scene.nodes.find((n) => n.id === selectedId) ?? null;

  const load = useCallback(async (raw: string) => {
    const domain = normalizeDomain(raw);
    const problem = validatePublicDomain(domain);
    setInput(domain);
    setNotice(null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const preset = presetModel(domain);
    if (preset) {
      setModel(preset);
      setSelectedId(null);
      setView(START_VIEW);
      window.history.replaceState(null, '', `/?domain=${encodeURIComponent(domain)}`);
      return;
    }
    setLoading(domain);
    try {
      const res = await fetch(`/api/factory?domain=${encodeURIComponent(domain)}`);
      const body = await res.json();
      if (!res.ok) {
        setError(typeof body?.error === 'string' ? body.error : 'The live build failed. Try a preset.');
        return;
      }
      setModel(body as FactoryModel);
      setSelectedId(null);
      setView(START_VIEW);
      window.history.replaceState(null, '', `/?domain=${encodeURIComponent(domain)}`);
    } catch {
      setError('Network error. Check your connection and try again.');
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('domain');
    void load(initial ?? PRESET_DOMAINS[0]);
  }, [load]);

  const zoomBy = (factor: number) =>
    setView((v) => ({ ...v, zoom: Math.min(3, Math.max(0.35, v.zoom * factor)) }));

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(done);
    } catch {
      setNotice('Copy failed. Select the text and copy it by hand.');
    }
  };

  const exportCard = async () => {
    if (!model) return;
    try {
      await downloadFactoryCard(model, shareLink(model.domain));
      setNotice('Factory Card saved as PNG.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Card export failed.');
    }
  };

  const busy = loading !== null;

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <h1>WebAcan</h1>
          <p className="sub">Factorio Map of the Live Internet · Powered by Context.dev</p>
        </div>
        <form
          className="build"
          onSubmit={(event) => {
            event.preventDefault();
            void load(input);
          }}
        >
          <label htmlFor="domain" className="sr-only">Domain</label>
          <input
            id="domain"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="any-site.com"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" disabled={busy}>{busy ? 'Building…' : 'Build live'}</button>
        </form>
      </header>

      <nav className="presets" aria-label="Preset factories">
        {PRESET_DOMAINS.map((d) => (
          <button
            key={d}
            type="button"
            className={model?.domain === d ? 'chip active' : 'chip'}
            onClick={() => void load(d)}
          >
            {d}
          </button>
        ))}
      </nav>

      {error ? <p className="banner error" role="alert">{error}</p> : null}
      {notice ? <p className="banner" role="status">{notice}</p> : null}

      <section className="stage">
        <div className="canvas-area">
          <FactoryCanvas
            scene={scene}
            view={view}
            onViewChange={setView}
            selectedId={selectedId}
            onSelect={setSelectedId}
            accent={model?.brand.accent ?? null}
            running={running}
            speed={speed}
          />
          {busy ? <div className="overlay">Building {loading} from live Context.dev responses…</div> : null}
          <div className="controls">
            <button type="button" onClick={() => setRunning((r) => !r)}>{running ? 'Pause' : 'Play'}</button>
            <span className="group" role="group" aria-label="Simulation speed">
              {SPEEDS.map((s) => (
                <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                  {s}×
                </button>
              ))}
            </span>
            <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom out">−</button>
            <button type="button" onClick={() => setView(START_VIEW)}>Reset view</button>
          </div>
          <p className="simnote">Simulation speed {speed}× · motion is animated, numbers are real telemetry</p>
        </div>
        <aside className="side">
          {model ? <Inspector model={model} node={selected} /> : null}
          {model ? <PageList model={model} /> : null}
        </aside>
      </section>

      {model ? (
        <>
          <Telemetry model={model} />
          <section className="share">
            <button type="button" onClick={() => void exportCard()}>Export Factory Card (PNG)</button>
            <button type="button" onClick={() => void copy(shareLink(model.domain), 'Share link copied.')}>
              Copy share link
            </button>
            <button
              type="button"
              onClick={() => void copy(quoteText(model, shareLink(model.domain)), 'X quote text copied.')}
            >
              Copy X quote text
            </button>
          </section>
        </>
      ) : null}

      <footer className="foot">
        API credits provided by Context.dev. Telemetry comes from Context.dev responses; no metric is hardcoded.
      </footer>
    </main>
  );
}
