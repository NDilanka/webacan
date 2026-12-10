import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import presetFile from '@/data/presets.json';
import { DISCLOSURE, findOgModel, OG_HEIGHT, OG_WIDTH, ogFacts, SITE_HOST, type OgFacts } from '@/lib/og-card';
import { fmtInt } from '@/lib/format';
import { getStore } from '@/lib/store';
import type { PresetFile } from '@/lib/types';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const INK = '#000000';
const MUTED = '#4B5563';
const SANS = 'Rethink Sans';
const DIGITS = 'Doto';
const MODEL_CACHE = 'public, s-maxage=86400, stale-while-revalidate=604800';
const GENERIC_CACHE = 'public, s-maxage=3600, stale-while-revalidate=86400';

type FontSet = Array<{ name: string; data: ArrayBuffer; weight: 400 | 600; style: 'normal' }>;

let fontLoad: Promise<FontSet> | null = null;

/**
 * Brand fonts for Satori. Satori cannot parse variable TTFs: it fails while streaming and the response
 * body is empty, so these are static instances. Falls back to Satori's default face when a font cannot load.
 */
function loadFonts(): Promise<FontSet> {
  fontLoad ??= Promise.all([
    fetch(new URL('../../../assets/fonts/RethinkSans-400.ttf', import.meta.url)).then((res) => res.arrayBuffer()),
    fetch(new URL('../../../assets/fonts/RethinkSans-600.ttf', import.meta.url)).then((res) => res.arrayBuffer()),
    fetch(new URL('../../../assets/fonts/Doto-400.ttf', import.meta.url)).then((res) => res.arrayBuffer()),
  ])
    .then(([rethink400, rethink600, doto]) => [
      { name: SANS, data: rethink400, weight: 400 as const, style: 'normal' as const },
      { name: SANS, data: rethink600, weight: 600 as const, style: 'normal' as const },
      { name: DIGITS, data: doto, weight: 400 as const, style: 'normal' as const },
    ])
    .catch(() => {
      fontLoad = null;
      return [];
    });
  return fontLoad;
}

function Frame({ accent, children }: { accent: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: '#FFFFFF',
        borderLeft: `24px solid ${accent}`,
        padding: '52px 64px',
        fontFamily: SANS,
        color: INK,
      }}
    >
      {children}
    </div>
  );
}

function Footer() {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 22, color: MUTED }}>
      <div style={{ display: 'flex' }}>{SITE_HOST}</div>
      <div style={{ display: 'flex' }}>{DISCLOSURE}</div>
    </div>
  );
}

function Arrow() {
  return (
    <svg width="64" height="28" viewBox="0 0 64 28" style={{ display: 'flex', marginBottom: 14 }}>
      <path d="M2 14 H56 M46 4 L58 14 L46 24" stroke={INK} strokeWidth={4} fill="none" />
    </svg>
  );
}

function FactoryUnfurl({ facts }: { facts: OgFacts }) {
  const domainSize = facts.domain.length <= 18 ? 104 : facts.domain.length <= 26 ? 84 : 64;
  return (
    <Frame accent={facts.accent}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', fontSize: 26, fontWeight: 600, letterSpacing: 4, color: facts.accent }}>WEBACAN</div>
        <div style={{ display: 'flex', fontSize: 24, color: MUTED }}>
          {`AX grade ${facts.grade} · ${facts.score}/100`}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontSize: domainSize, fontWeight: 600, lineHeight: 1 }}>{facts.domain}</div>
        <div style={{ display: 'flex', width: 220, height: 12, background: facts.accent, marginTop: 22 }} />
      </div>
      <div style={{ display: 'flex', gap: 48, alignItems: 'flex-end' }}>
        {facts.home ? (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 20, color: MUTED, marginBottom: 6 }}>HOME PAGE, HTML TO MARKDOWN</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <div style={{ display: 'flex', fontFamily: DIGITS, fontSize: 64 }}>{fmtInt(facts.home.htmlChars)}</div>
              <Arrow />
              <div style={{ display: 'flex', fontFamily: DIGITS, fontSize: 64, color: facts.accent }}>
                {fmtInt(facts.home.markdownChars)}
              </div>
            </div>
            <div style={{ display: 'flex', fontSize: 24, color: MUTED }}>{`${facts.home.share} of the HTML size`}</div>
          </div>
        ) : null}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 20, color: MUTED, marginBottom: 6 }}>MEDIAN PAGE</div>
          <div style={{ display: 'flex', fontFamily: DIGITS, fontSize: 64 }}>{facts.median}</div>
          <div style={{ display: 'flex', fontSize: 24, color: MUTED }}>of HTML size</div>
          <div style={{ display: 'flex', fontSize: 24, color: MUTED }}>{`${facts.pagesOk} pages read`}</div>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', fontSize: 20, color: MUTED }}>LARGEST SECTORS OF THE MAP</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 28, overflow: 'hidden' }}>
          {facts.sectors.map((sector) => (
            <div key={sector.name} style={{ display: 'flex', fontSize: sector.size, fontWeight: 600 }}>
              {sector.name}
            </div>
          ))}
        </div>
      </div>
      <Footer />
    </Frame>
  );
}

function GenericUnfurl() {
  return (
    <Frame accent="#2563EB">
      <div style={{ display: 'flex', fontSize: 26, fontWeight: 600, letterSpacing: 4, color: '#2563EB' }}>WEBACAN</div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontSize: 104, fontWeight: 600, lineHeight: 1 }}>Build this factory</div>
        <div style={{ display: 'flex', width: 220, height: 12, background: '#2563EB', marginTop: 22 }} />
      </div>
      <div style={{ display: 'flex', fontSize: 34, color: MUTED, lineHeight: 1.35 }}>
        Type any public domain to map its agent factory from real Context.dev responses.
      </div>
      <Footer />
    </Frame>
  );
}

async function renderPng(element: React.ReactElement, fonts: FontSet): Promise<ArrayBuffer> {
  return new ImageResponse(element, { width: OG_WIDTH, height: OG_HEIGHT, fonts }).arrayBuffer();
}

function pngResponse(body: ArrayBuffer, cacheControl: string): Response {
  return new Response(body, { headers: { 'Content-Type': 'image/png', 'Cache-Control': cacheControl } });
}

export async function GET(request: NextRequest) {
  const model = await findOgModel(request.nextUrl.searchParams.get('domain') ?? '', presetFile as PresetFile, getStore());
  const fonts = await loadFonts();
  if (model) {
    try {
      return pngResponse(await renderPng(<FactoryUnfurl facts={ogFacts(model)} />, fonts), MODEL_CACHE);
    } catch (error) {
      console.error('og: factory card failed to render, serving the generic card', error);
    }
  }
  return pngResponse(await renderPng(<GenericUnfurl />, fonts), GENERIC_CACHE);
}
