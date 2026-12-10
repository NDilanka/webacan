import type { FactoryModel } from '@/lib/types';
import type { SceneNode } from '@/lib/scene';

const fmt = (n: number) => n.toLocaleString('en-US');
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
const pct = (n: number | null) => (n === null ? 'n/a' : `${Math.round(n * 100)}%`);

export function Telemetry({ model }: { model: FactoryModel }) {
  const t = model.totals;
  const cells: Array<[string, string]> = [
    ['URLs discovered', fmt(t.urlsDiscovered)],
    ['Pages to Markdown', `${t.pagesOk}/${t.pagesTotal}`],
    ['Markdown chars', fmt(t.markdownChars)],
    ['Markdown vs HTML', pct(t.compressionRatio)],
    ['Wall time', ms(t.wallMs)],
    ['Context.dev calls', fmt(t.apiCalls)],
    ['Credits used', fmt(t.creditsConsumed)],
    ['Credits left at build', t.creditsRemaining === null ? 'n/a' : fmt(t.creditsRemaining)],
  ];
  return (
    <ul className="telemetry" aria-label="Real telemetry from Context.dev">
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
        {c ? (
          <dl className="kv">
            <dt>Endpoint</dt>
            <dd>{c.endpoint}</dd>
            <dt>HTTP status</dt>
            <dd>{c.httpStatus ?? 'n/a'}</dd>
            <dt>Latency</dt>
            <dd>{c.latencyMs === null ? 'n/a' : ms(c.latencyMs)}</dd>
            <dt>Credits</dt>
            <dd>{c.creditsConsumed ?? 'n/a'}</dd>
            <dt>Cache</dt>
            <dd>{c.cacheStatus ?? 'n/a'}</dd>
            <dt>Request id</dt>
            <dd>{c.requestId ?? 'n/a'}</dd>
          </dl>
        ) : null}
        {!node.ok ? <p className="warn">This step did not return usable data.</p> : null}
      </section>
    );
  }

  const b = model.brand;
  return (
    <section className="panel">
      <p className="kicker">Brand record · Context.dev</p>
      <h2>{b.title ?? model.domain}</h2>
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
        {model.pages.map((p, i) => (
          <li key={`${p.url}-${i}`}>
            <span className={p.ok ? 'dot ok' : 'dot'} />
            <span>{p.kind}</span>{' '}
            <a href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a>
            <span className="muted"> {p.ok ? `${fmt(p.markdownChars)} markdown chars` : p.error ?? 'no markdown'}</span>
          </li>
        ))}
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
