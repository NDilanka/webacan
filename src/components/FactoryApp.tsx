'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FactoryCanvas from './FactoryCanvas';
import ShareBar from './ShareBar';
import VersusView from './VersusView';
import { AxCard, BuildSteps, Inspector, PageList, Telemetry } from './FactoryPanels';
import { presetModel, streamBuild } from './client-model';
import { normalizeDomain, validatePublicDomain } from '@/lib/domain';
import { PRESET_DOMAINS } from '@/lib/presets-list';
import { applyEvent, buildScene, sourceFromModel, type SceneSource } from '@/lib/scene';
import { DEFAULT_VIEW, type Camera, type Finish, type View } from '@/lib/render';
import type { FactoryModel, StreamEvent } from '@/lib/types';

const SPEEDS = [1, 2, 4] as const;
type Speed = (typeof SPEEDS)[number];
const CAMERAS: readonly Camera[] = ['50', '76', '88'];
const EMPTY_SOURCE: SceneSource = { pages: [] };

function shareLinkFor(domain: string): string {
  return `${window.location.origin}/?domain=${encodeURIComponent(domain)}`;
}

/** Keeps the address bar in step with the map, so a reload or shared link opens the same view. */
function writeUrl(domain: string, vs: string | null) {
  const params = new URLSearchParams({ domain });
  if (vs) params.set('vs', vs);
  window.history.replaceState(null, '', `/?${params.toString()}`);
}

export default function FactoryApp() {
  const [model, setModel] = useState<FactoryModel | null>(null);
  const [source, setSource] = useState<SceneSource>(EMPTY_SOURCE);
  const [snapshot, setSnapshot] = useState(false);
  const [building, setBuilding] = useState<string | null>(null);
  const [since, setSince] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<Speed>(1);
  const [camera, setCamera] = useState<Camera>('50');
  const [finish, setFinish] = useState<Finish>('paper');
  const [versus, setVersus] = useState<[string, string] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const scene = useMemo(() => buildScene(source), [source]);
  const selected = scene.nodes.find((node) => node.id === selectedId) ?? null;
  const accent = source.brand?.accent ?? null;
  const busy = building !== null;
  const missing = model ? model.totals.pagesTotal - model.totals.pagesOk : 0;
  const elapsed = busy ? Math.max(0, Math.floor((now - since) / 1000)) : 0;

  useEffect(() => {
    if (building === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [building]);

  const load = useCallback(async (raw: string, vs: string | null = null) => {
    const domain = normalizeDomain(raw);
    const problem = validatePublicDomain(domain);
    setInput(domain);
    setNotice(null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSelectedId(null);
    setView(DEFAULT_VIEW);
    writeUrl(domain, vs);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const preset = presetModel(domain);
    if (preset) {
      setModel(preset);
      setSource(sourceFromModel(preset));
      setSnapshot(true);
      setBuilding(null);
      return;
    }

    const started = Date.now();
    setModel(null);
    setSource(EMPTY_SOURCE);
    setSnapshot(false);
    setBuilding(domain);
    setSince(started);
    setNow(started);
    try {
      await streamBuild(domain, controller.signal, (event: StreamEvent) => {
        if (controller.signal.aborted) return;
        if (event.type === 'error') setError(event.message);
        if (event.type === 'complete') {
          setModel(event.model);
          setSnapshot(event.model.cacheStatus !== 'MISS');
        }
        setSource((current) => applyEvent(current, event));
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Network error. Check your connection and try again.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBuilding(null);
      }
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const first = normalizeDomain(params.get('domain') ?? PRESET_DOMAINS[0]);
    const vsParam = params.get('vs');
    const second = vsParam ? normalizeDomain(vsParam) : null;
    const comparable = second !== null && validatePublicDomain(second) === null && second !== first;
    if (second && comparable) setVersus([first, second]);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setRunning(false);
    void load(first, comparable ? second : null);
    return () => abortRef.current?.abort();
  }, [load]);

  const open = (raw: string) => {
    setVersus(null);
    void load(raw);
  };

  const compareWith = (raw: string): string | null => {
    if (!model) return 'Wait for the map to finish before comparing.';
    const other = normalizeDomain(raw);
    const problem = validatePublicDomain(other);
    if (problem) return problem;
    if (other === model.domain) return 'Pick a different site to compare with.';
    writeUrl(model.domain, other);
    setNotice(null);
    setVersus([model.domain, other]);
    return null;
  };

  const exitVersus = () => {
    if (model) writeUrl(model.domain, null);
    setVersus(null);
  };

  const zoomBy = (factor: number) =>
    setView((v) => ({ ...v, zoom: Math.min(3, Math.max(0.35, v.zoom * factor)) }));

  const link = model ? shareLinkFor(model.domain) : '';

  useEffect(() => {
    document.documentElement.dataset.finish = finish;
    return () => {
      delete document.documentElement.dataset.finish;
    };
  }, [finish]);

  const status = busy
    ? `Building ${building} · ${elapsed} s elapsed. Usually 5 to 8 s; protected sites can take 30 s.`
    : model && snapshot
      ? 'Replay of recorded snapshot'
      : model
        ? 'Live build from Context.dev'
        : null;
  const activeDomain = versus ? null : (model?.domain ?? null);

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <h1>WebAcan</h1>
          <p className="sub">Live Agent Factory Map of Public Websites, built from Context.dev API responses</p>
        </div>
        <form
          className="build"
          onSubmit={(event) => {
            event.preventDefault();
            open(input);
          }}
        >
          <label className="sr-only" htmlFor="domain-input">
            Website to map
          </label>
          <input
            id="domain-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="example.com"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
          />
          <button type="submit">{busy ? 'Building…' : 'Build map'}</button>
        </form>
      </header>

      <nav className="presets" aria-label="Preset sites">
        {PRESET_DOMAINS.map((domain) => (
          <button
            key={domain}
            type="button"
            className={domain === activeDomain ? 'chip active' : 'chip'}
            aria-pressed={domain === activeDomain}
            onClick={() => open(domain)}
          >
            {domain}
          </button>
        ))}
      </nav>

      {error ? (
        <p className="banner error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="banner" role="status">
          {notice}
        </p>
      ) : null}
      {model && missing > 0 && !versus ? (
        <div className="banner partial" role="status">
          <p>
            {`${missing} of ${model.totals.pagesTotal} ${model.totals.pagesTotal === 1 ? 'page' : 'pages'} did not come back from Context.dev in time. Numbers cover ${model.totals.pagesOk} ${model.totals.pagesOk === 1 ? 'page' : 'pages'}.`}
          </p>
          {model.totals.failureReasons.length ? (
            <ul>
              {model.totals.failureReasons.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {versus ? (
        <VersusView domains={versus} camera={camera} finish={finish} onExit={exitVersus} />
      ) : (
        <section className="stage">
          <div className="canvas-area">
            <div className="canvas-stack">
              <FactoryCanvas
                scene={scene}
                view={view}
                onViewChange={setView}
                selectedId={selectedId}
                onSelect={setSelectedId}
                accent={accent}
                camera={camera}
                finish={finish}
                running={running}
                speed={speed}
              />
              {busy ? (
                <span className="overlay" aria-hidden="true">
                  {`Building · ${elapsed} s`}
                </span>
              ) : null}
            </div>
            <div className="controls">
              <button type="button" onClick={() => setRunning((on) => !on)}>
                {running ? 'Pause' : 'Play'}
              </button>
              <div className="group" role="group" aria-label="Simulation speed">
                {SPEEDS.map((step) => (
                  <button key={step} type="button" aria-pressed={speed === step} onClick={() => setSpeed(step)}>
                    {`${step}×`}
                  </button>
                ))}
              </div>
              <div className="group" role="group" aria-label="Zoom">
                <button type="button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
                  −
                </button>
                <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
                  +
                </button>
                <button type="button" onClick={() => setView(DEFAULT_VIEW)}>
                  Reset view
                </button>
              </div>
              <div className="group" role="group" aria-label="Camera angle">
                {CAMERAS.map((angle) => (
                  <button key={angle} type="button" aria-pressed={camera === angle} onClick={() => setCamera(angle)}>
                    {`${angle}°`}
                  </button>
                ))}
              </div>
              <div className="group" role="group" aria-label="Finish">
                {(['paper', 'dark'] as const).map((option) => (
                  <button key={option} type="button" aria-pressed={finish === option} onClick={() => setFinish(option)}>
                    {option === 'paper' ? 'Paper' : 'Dark'}
                  </button>
                ))}
              </div>
            </div>
            {model ? (
              <ShareBar key={model.domain} model={model} link={link} onNotice={setNotice} onCompare={compareWith} />
            ) : null}
            {status ? <p className="simnote">{status}</p> : null}
          </div>
          <aside className="side">
            {building ? <BuildSteps source={source} domain={building} /> : null}
            {model ? <Inspector model={model} node={selected} /> : null}
            {model ? <AxCard model={model} /> : null}
            {model ? <PageList model={model} /> : null}
          </aside>
        </section>
      )}
      {model && !versus ? <Telemetry model={model} /> : null}
      <footer className="foot">
        API credits provided by Context.dev. WebAcan reads only public pages. Replays are stored snapshots; every number comes from a real response.
      </footer>
    </main>
  );
}
