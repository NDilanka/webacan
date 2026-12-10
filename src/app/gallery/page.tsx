'use client';

import { useEffect, useMemo, useState } from 'react';
import { share } from '@/components/FactoryPanels';
import type { GalleryEntry } from '@/lib/types';

type Sort = 'score' | 'median' | 'recent';

interface FilterOption {
  id: string;
  label: string;
  keep: (item: GalleryEntry) => boolean;
}

const FILTERS: ReadonlyArray<FilterOption> = [
  { id: 'all', label: 'All', keep: () => true },
  { id: 'good', label: 'Grade A/B', keep: (item) => item.grade === 'A' || item.grade === 'B' },
  { id: 'markdown', label: 'Speaks Markdown', keep: (item) => item.speaksMarkdown },
  { id: 'llms', label: 'Has /llms.txt', keep: (item) => item.hasLlmsTxt },
  { id: 'curl', label: 'Blocks Raw Curl', keep: (item) => item.blocksRawCurl },
];

const SORTS: ReadonlyArray<{ id: Sort; label: string }> = [
  { id: 'score', label: 'AX Score' },
  { id: 'median', label: 'Median Content %' },
  { id: 'recent', label: 'Recent' },
];

const COMPARE: Record<Sort, (a: GalleryEntry, b: GalleryEntry) => number> = {
  score: (a, b) => b.score - a.score,
  median: (a, b) => (b.medianRatio ?? -1) - (a.medianRatio ?? -1),
  recent: (a, b) => (Date.parse(b.builtAt) || 0) - (Date.parse(a.builtAt) || 0),
};

type LoadState =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'ready'; items: GalleryEntry[] };

/** Reads the server's reason for a failed response. Only called after res.ok is false. */
async function failureMessage(res: Response): Promise<string> {
  if ((res.headers.get('content-type') ?? '').includes('application/json')) {
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error) return body.error;
    } catch {
      // Use the generic message below.
    }
  }
  return `The gallery is unavailable (HTTP ${res.status}). Try again in a moment.`;
}

async function loadGallery(signal: AbortSignal): Promise<GalleryEntry[]> {
  const res = await fetch('/api/gallery', { cache: 'no-store', signal });
  if (!res.ok) throw new Error(await failureMessage(res));
  let body: { items?: unknown };
  try {
    body = (await res.json()) as { items?: unknown };
  } catch {
    throw new Error('The gallery sent a reply that is not JSON. Try again in a moment.');
  }
  if (!Array.isArray(body.items)) throw new Error('The gallery reply had no list of maps. Try again in a moment.');
  return body.items as GalleryEntry[];
}

function formatBuilt(value: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return 'n/a';
  return new Date(time).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function yesNo(value: boolean): string {
  return value ? 'Yes' : 'No';
}

export default function GalleryPage() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState<Sort>('score');

  useEffect(() => {
    const controller = new AbortController();
    loadGallery(controller.signal).then(
      (items) => setState({ status: 'ready', items }),
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'failed', message: err instanceof Error ? err.message : 'The gallery could not load.' });
        }
      },
    );
    return () => controller.abort();
  }, []);

  const visible = useMemo(() => {
    if (state.status !== 'ready') return [];
    const active = FILTERS.find((option) => option.id === filter);
    const kept = state.items.filter((item) => (active ? active.keep(item) : true));
    return kept.sort(COMPARE[sort]);
  }, [state, filter, sort]);

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <h1>Gallery</h1>
          <p className="sub">Factory maps of sites people have built. Each card opens its map.</p>
        </div>
        <a className="button-link" href="/">Build a map</a>
      </header>

      <nav className="controls" aria-label="Filter and sort maps">
        <div className="group" role="group" aria-label="Filter">
          {FILTERS.map((option) => (
            <button key={option.id} type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
        <div className="group" role="group" aria-label="Sort">
          {SORTS.map((option) => (
            <button key={option.id} type="button" aria-pressed={sort === option.id} onClick={() => setSort(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
      </nav>

      {state.status === 'loading' ? <p className="muted" role="status">Loading gallery…</p> : null}
      {state.status === 'failed' ? (
        <p className="banner error" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.status === 'ready' ? (
        <p className="simnote">{`${visible.length} of ${state.items.length} maps`}</p>
      ) : null}
      {state.status === 'ready' && state.items.length > 0 && visible.length === 0 ? (
        <p className="muted">No maps match this filter yet.</p>
      ) : null}
      {state.status === 'ready' && state.items.length === 0 ? (
        <p className="muted">The gallery has no maps yet.</p>
      ) : null}

      <ul className="gallery-grid">
        {visible.map((item) => (
          <li key={item.domain}>
            <article className="panel gallery-card">
              <div className="ax-head">
                <span className={`ax-grade grade-${item.grade}`} aria-label={`Grade ${item.grade}`}>
                  {item.grade}
                </span>
                <div>
                  <p className="ax-score">
                    <span className="data">{item.score}</span> / 100
                  </p>
                  <h2>
                    <a href={`/?domain=${encodeURIComponent(item.domain)}`}>{item.domain}</a>
                  </h2>
                </div>
              </div>
              <p>{item.headline}</p>
              <dl className="kv">
                <dt>Median content share</dt>
                <dd>{share(item.medianRatio)}</dd>
                <dt>Speaks Markdown</dt>
                <dd>{yesNo(item.speaksMarkdown)}</dd>
                <dt>/llms.txt</dt>
                <dd>{yesNo(item.hasLlmsTxt)}</dd>
                <dt>Blocks raw curl</dt>
                <dd>{yesNo(item.blocksRawCurl)}</dd>
                <dt>Source</dt>
                <dd>{item.source === 'preset' ? 'Preset snapshot' : 'Live build'}</dd>
                <dt>Built</dt>
                <dd>{formatBuilt(item.builtAt)}</dd>
              </dl>
            </article>
          </li>
        ))}
      </ul>
    </main>
  );
}
