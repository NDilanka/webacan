import type { AxGrade, FactoryModel, PageTag } from '@/lib/types';
import { PAGE_SLOTS, contentShare, medianContentShare, uiTags, type SceneNode, type SceneSource } from '@/lib/scene';

const fmt = (n: number) => n.toLocaleString('en-US');
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);

/** Shares under 10% keep one decimal, so 6.1% does not read as 6%. */
export function share(n: number | null): string {
  if (n === null) return 'n/a';
  return n < 0.1 ? `${(n * 100).toFixed(1)}%` : `${Math.round(n * 100)}%`;
}

const TAG_TEXT: Record<PageTag, string> = {
  'text-heavy': 'text-heavy',
  'served-as-markdown': 'served as Markdown',
  'raw-blocked': 'raw fetch blocked',
  timeout: 'timed out',
};

function TagChips({ tags, ratio }: { tags: PageTag[]; ratio: number | null }) {
  if (tags.length === 0) return null;
  return (
    <span className="tags">
      {tags.map((tag) => (
        <span key={tag} className={`tag tag-${tag}`}>
          {tag === 'text-heavy' ? `text-heavy ${share(ratio)}` : TAG_TEXT[tag]}
        </span>
      ))}
    </span>
  );
}

const GRADES: readonly AxGrade[] = ['A', 'B', 'C', 'D', 'F'];

export function AxCard({ model }: { model: FactoryModel }) {
  const ax = model.ax;
  return (
    <section className="panel ax-card" aria-label="AX report card">
      <p className="kicker">AX report card · Context.dev</p>
      <div className="ax-head">
        <span className={`ax-grade grade-${ax.grade}`} aria-label={`Grade ${ax.grade} of ${GRADES.join(', ')}`}>
          {ax.grade}
        </span>
        <div>
          <p className="ax-score">
            <span className="data">{ax.score}</span> / 100
          </p>
          <p className="muted">Sampled from {ax.sampleSize} pages</p>
        </div>
      </div>
      <p>{ax.headline}</p>
      <ul className="ax-checks">
        {ax.checks.map((check) => (
          <li key={check.id} className={check.pass ? 'pass' : 'fail'}>
            <span className="ax-mark">{check.pass ? 'Pass' : 'Fail'}</span>
            <span>
              <strong>{check.label}</strong>
              <span className="muted"> {check.detail}</span>
            </span>
            <span className="ax-points">{check.points}/{check.maxPoints}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Telemetry({ model }: { model: FactoryModel }) {
  const t = model.totals;
  const median = medianContentShare(model.pages);
  const probed = model.pages.flatMap((p) => (p.probe ? [p.probe] : []));
  const blocked = probed.filter((p) => p.rawBlocked).length;
  const tokens = model.pages.reduce((sum, p) => (p.ok ? sum + p.markdownTokensEst : sum), 0);
  const cells: Array<[string, string]> = [
    ['URLs mapped (cap 100)', fmt(t.urlsDiscovered)],
    ['Pages read', `${t.pagesOk}/${t.pagesTotal}`],
    [`Content share, median of ${median.n} pages`, share(median.value)],
    ['Markdown tokens est.', fmt(tokens)],
    ['Raw fetch blocked', probed.length ? `${blocked}/${probed.length}` : 'n/a'],
    ['Context.dev calls', fmt(t.apiCalls)],
  ];
  return (
    <ul className="telemetry" aria-label="Telemetry from Context.dev responses">
      {cells.map(([label, value]) => (
        <li key={label} className="telemetry-cell">
          <span className="telemetry-label">{label}</span>
          <span className="telemetry-value">{value}</span>
        </li>
      ))}
    </ul>
  );
}
export function Inspector({ model, node }: { model: FactoryModel; node: SceneNode | null }) {
  if (node) {
    const c = node.call;
    const page = node.url ? model.pages.find((p) => p.url === node.url) : undefined;
    const tags = page ? uiTags(page, page.probe ?? null) : node.tags;
    return (
      <section className="panel" aria-live="polite">
        <p className="kicker">{node.kind}</p>
        <h2>{node.label}</h2>
        <p>{node.detail}</p>
        {node.url ? (
          <p>
            <a href={node.url} target="_blank" rel="noopener noreferrer">{node.url}</a>
          </p>
        ) : null}
        {tags.length ? (
          <p>
            <TagChips tags={tags} ratio={page ? contentShare(page) : null} />
          </p>
        ) : null}
        {c ? (
          <dl className="kv">
            <dt>Endpoint</dt>
            <dd>{c.endpoint}</dd>
            <dt>HTTP status</dt>
            <dd>{c.httpStatus ?? 'n/a'}</dd>
            <dt>Latency</dt>
            <dd>{ms(c.latencyMs)}</dd>
            <dt>Credits</dt>
            <dd>{c.creditsConsumed ?? 'n/a'}</dd>
            <dt>Cache</dt>
            <dd>{c.cacheStatus ?? 'n/a'}</dd>
            <dt>Request id</dt>
            <dd>{c.requestId ?? 'n/a'}</dd>
          </dl>
        ) : null}
        {page?.probe ? (
          <dl className="kv">
            <dt>Plain fetch</dt>
            <dd>{page.probe.rawStatus ?? 'no response'}</dd>
            <dt>Markdown negotiated</dt>
            <dd>{page.probe.markdownNegotiated ? 'yes' : 'no'}</dd>
          </dl>
        ) : null}
        {node.pending ? <p className="muted">Still arriving from Context.dev.</p> : null}
        {!node.ok && !node.pending ? <p className="warn">This step did not return usable data.</p> : null}
      </section>
    );
  }

  const b = model.brand;
  return (
    <section className="panel">
      <p className="kicker">Brand record · Context.dev</p>
      <h2>{model.domain}</h2>
      {b.title && b.title !== model.domain ? <p className="muted">{b.title}</p> : null}
      {b.slogan ? <p>{b.slogan}</p> : null}
      {b.description ? <p className="muted">{b.description}</p> : null}
      {!b.ok && b.error ? <p className="warn">{b.error}</p> : null}
      {b.accent ? (
        <p>
          <span className="swatch" style={{ background: b.accent }} /> Accent {b.accent}
        </p>
      ) : null}
      {b.colors.length ? (
        <ul className="chips">
          {b.colors.map((c, i) => (
            <li key={`${c.hex}-${i}`}>
              <span className="swatch" style={{ background: c.hex }} />
              {c.hex}
              {c.name ? ` ${c.name}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {b.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="logo" src={b.logoUrl} alt={`${model.domain} logo`} referrerPolicy="no-referrer" />
      ) : null}
      {b.industries.length ? <p className="muted">{b.industries.join(' · ')}</p> : null}
      <p className="hint">Select a block on the map to inspect the real response behind it.</p>
    </section>
  );
}

export function PageList({ model }: { model: FactoryModel }) {
  return (
    <section className="panel">
      <p className="kicker">Pages scraped</p>
      <ul className="rows">
        {model.pages.map((p, i) => {
          const ratio = contentShare(p);
          return (
            <li key={`${p.url}-${i}`}>
              <span className={p.ok ? 'dot ok' : 'dot'} />
              <span>{p.kind}</span>{' '}
              <a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a>
              <span className="muted">
                {' '}
                {p.ok ? `${fmt(p.markdownChars)} markdown chars · ${share(ratio)} of HTML` : p.error ?? 'no markdown'}
              </span>
              {p.probe ? <span className="muted"> · plain fetch {p.probe.rawStatus ?? 'failed'}</span> : null}
              <TagChips tags={uiTags(p, p.probe ?? null)} ratio={ratio} />
            </li>
          );
        })}
      </ul>
      <p className="kicker">Sectors</p>
      <ul className="rows">
        {model.map.sectors.map((s) => (
          <li key={s.name}>
            {s.name} · {fmt(s.count)} URLs
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BuildSteps({ source, domain }: { source: SceneSource; domain: string }) {
  const scraped = (source.pages ?? []).filter((p) => p.page).length;
  const steps: Array<{ label: string; status: string; done: boolean }> = [
    {
      label: 'DNS gate',
      status: source.gate ? (source.gate.ok ? 'Resolved' : 'Failed') : 'Waiting',
      done: Boolean(source.gate?.ok),
    },
    {
      label: 'Site map',
      status: source.map ? (source.map.ok ? `${fmt(source.map.urlCount)} URLs mapped` : 'Failed') : 'Waiting',
      done: Boolean(source.map?.ok),
    },
    {
      label: 'Brand',
      status: source.brand ? (source.brand.ok ? 'Read' : 'Failed') : 'Waiting',
      done: Boolean(source.brand?.ok),
    },
    { label: 'Pages', status: `${scraped} of ${PAGE_SLOTS} scraped`, done: scraped === PAGE_SLOTS },
  ];
  return (
    <section className="panel" aria-live="polite">
      <p className="kicker">Building {domain}</p>
      <ul className="rows">
        {steps.map((step) => (
          <li key={step.label}>
            <span className={step.done ? 'dot ok' : 'dot'} /> {step.label} <span className="muted">{step.status}</span>
          </li>
        ))}
      </ul>
      <p className="hint">Each machine appears when its real Context.dev response arrives.</p>
    </section>
  );
}
