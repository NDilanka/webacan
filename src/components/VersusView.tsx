'use client';

import { useEffect, useMemo, useState } from 'react';
import FactoryCanvas from './FactoryCanvas';
import { fetchLiveModel, presetModel } from './client-model';
import { share } from './FactoryPanels';
import { downloadVersusCard } from '@/lib/card';
import { buildScene, medianContentShare, sourceFromModel } from '@/lib/scene';
import { DEFAULT_VIEW, type Camera, type Finish, type View } from '@/lib/render';
import type { FactoryModel } from '@/lib/types';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; model: FactoryModel }
  | { status: 'failed'; message: string };

interface Props {
  domains: [string, string];
  camera: Camera;
  finish: Finish;
  onExit: () => void;
}

async function loadModel(domain: string, signal: AbortSignal): Promise<FactoryModel> {
  return presetModel(domain) ?? fetchLiveModel(domain, signal);
}

function VersusSide({ domain, load, camera, finish }: { domain: string; load: Load; camera: Camera; finish: Finish }) {
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const model = load.status === 'ready' ? load.model : null;
  const scene = useMemo(() => (model ? buildScene(sourceFromModel(model)) : null), [model]);

  if (load.status === 'loading') {
    return (
      <section className="panel versus-side" aria-busy="true">
        <p className="kicker">{domain}</p>
        <p className="muted">Building from Context.dev…</p>
      </section>
    );
  }
  if (!model || !scene) {
    const message = load.status === 'failed' ? load.message : 'This map is not available.';
    return (
      <section className="panel versus-side">
        <p className="kicker">{domain}</p>
        <p className="warn" role="alert">{message}</p>
      </section>
    );
  }

  const t = model.totals;
  const median = medianContentShare(model.pages);
  const probes = model.pages.flatMap((p) => (p.probe ? [p.probe] : []));
  const blocked = probes.filter((p) => p.rawBlocked).length;
  const tokens = model.pages.reduce((sum, p) => (p.ok ? sum + p.markdownTokensEst : sum), 0);

  return (
    <section className="panel versus-side">
      <p className="kicker">{model.domain}</p>
      <div className="versus-map">
        <FactoryCanvas
          scene={scene}
          view={view}
          onViewChange={setView}
          selectedId={null}
          onSelect={() => undefined}
          accent={model.brand.accent}
          camera={camera}
          finish={finish}
          running={false}
          speed={1}
        />
      </div>
      <div className="ax-head">
        <span className={`ax-grade grade-${model.ax.grade}`}>{model.ax.grade}</span>
        <div>
          <p className="ax-score">
            <span className="data">{model.ax.score}</span> / 100
          </p>
          <p className="muted">{model.ax.headline}</p>
        </div>
      </div>
      <dl className="kv">
        <dt>Median content share</dt>
        <dd>{share(median.value)}</dd>
        <dt>Pages read</dt>
        <dd>{`${t.pagesOk}/${t.pagesTotal}`}</dd>
        <dt>URLs mapped</dt>
        <dd>{t.urlsDiscovered.toLocaleString('en-US')}</dd>
        <dt>Markdown tokens est.</dt>
        <dd>{tokens.toLocaleString('en-US')}</dd>
        <dt>Raw fetch blocked</dt>
        <dd>{probes.length ? `${blocked}/${probes.length}` : 'n/a'}</dd>
      </dl>
    </section>
  );
}

export default function VersusView({ domains, camera, finish, onExit }: Props) {
  const [first, second] = domains;
  const [left, setLeft] = useState<Load>({ status: 'loading' });
  const [right, setRight] = useState<Load>({ status: 'loading' });
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  const leftModel = left.status === 'ready' ? left.model : null;
  const rightModel = right.status === 'ready' ? right.model : null;

  const exportCard = async () => {
    if (!leftModel || !rightModel) return;
    setExportProblem(null);
    const shareUrl = `${window.location.origin}/?domain=${encodeURIComponent(first)}&vs=${encodeURIComponent(second)}`;
    try {
      await downloadVersusCard(leftModel, rightModel, shareUrl);
    } catch (err) {
      setExportProblem(err instanceof Error ? err.message : 'The Versus card could not be exported.');
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    const run = (domain: string, set: (load: Load) => void) => {
      set({ status: 'loading' });
      loadModel(domain, controller.signal).then(
        (model) => {
          if (!controller.signal.aborted) set({ status: 'ready', model });
        },
        (err: unknown) => {
          if (!controller.signal.aborted) {
            set({ status: 'failed', message: err instanceof Error ? err.message : 'The build failed.' });
          }
        },
      );
    };
    run(first, setLeft);
    run(second, setRight);
    return () => controller.abort();
  }, [first, second]);

  return (
    <section className="versus" aria-label={`Comparing ${first} and ${second}`}>
      <div className="versus-head">
        <p className="kicker">Versus mode · Context.dev</p>
        <button type="button" disabled={!leftModel || !rightModel} onClick={() => void exportCard()}>
          Export Versus Card (PNG)
        </button>
        <button type="button" onClick={onExit}>Back to single map</button>
        {exportProblem ? <span className="warn" role="alert">{exportProblem}</span> : null}
      </div>
      <div className="versus-grid">
        <VersusSide domain={first} load={left} camera={camera} finish={finish} />
        <VersusSide domain={second} load={right} camera={camera} finish={finish} />
      </div>
    </section>
  );
}
