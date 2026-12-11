import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import presetFile from '../src/data/presets.json';
import { GET as factoryRoute } from '../src/app/api/factory/route';
import { GET as streamRoute } from '../src/app/api/factory/stream/route';
import { GET as galleryRoute } from '../src/app/api/gallery/route';
import {
  assembleModel,
  buildFactory,
  enrichModel,
  resampleModel,
  summarizeTotals,
  type ContextApi,
  type ModelParts,
  type ProbeApi,
} from '../src/lib/build-factory';
import { callBrand, callMap, callScrape, emptyCall, REQUEST_TIMEOUT_MS, TIMEOUT_MESSAGE, type ApiResult } from '../src/lib/contextdev';
import { normalizeDomain, validatePublicDomain } from '../src/lib/domain';
import {
  admit,
  CACHE_COMPLETE,
  CACHE_PARTIAL,
  LIVE_LIMIT_MESSAGE,
  NO_STORE,
  NOT_CACHED_MESSAGE,
  settleLiveBuild,
  type Admission,
  type AdmitInput,
} from '../src/lib/gateway';
import { computeAxReport, gradeFor, medianOf, round4, tagPage } from '../src/lib/ax';
import {
  blocksAiBots,
  nodeTransport,
  PROBE_TIMEOUT_MESSAGE,
  probePage,
  probeSite,
  readCapped,
  visibleChars,
  type RawResponse,
  type Transport,
  type TransportRequest,
} from '../src/lib/probe';
import { CREDIT_CAP, CREDIT_RESERVE, liveBudgetProblem, RATE_MAX_LIVE_BUILDS, RATE_WINDOW_S } from '../src/lib/limits';
import { PRESET_ORDER } from '../src/lib/presets-list';
import { publicEvent, publicModel, replayEvents, stripCreditsRemaining, toGalleryEntry } from '../src/lib/public';
import { groupSectors, isLegalPath, isLegalSector, pickSamplePages, sectorOf, type MapUrl } from '../src/lib/sectors';
import { HostError, isPrivateAddress, resolvePublicHost, type LookupFn } from '../src/lib/ssrf';
import { CACHE_TTL_SECONDS, createMemoryStore, createUpstashStore, GALLERY_KEEP, type Store } from '../src/lib/store';
import { encodeEvent } from '../src/lib/sse';
import type {
  BrandSummary,
  CallMeta,
  FactoryModel,
  GalleryEntry,
  GateSummary,
  MapSummary,
  PageProbe,
  PageSummary,
  PresetFile,
  SiteProbes,
  StreamEvent,
} from '../src/lib/types';

const PUBLIC_ADDRESS = '93.184.216.34';
const CLIENT = '203.0.113.7';
const publicLookup: LookupFn = async () => [{ address: PUBLIC_ADDRESS }];
const privateLookup: LookupFn = async () => [{ address: '10.0.0.5' }];
const nxdomainLookup: LookupFn = async () => {
  throw new Error('getaddrinfo ENOTFOUND');
};

function callMeta(endpoint: string, consumed: number | null, remaining: number | null): CallMeta {
  return { ...emptyCall(endpoint), httpStatus: 200, creditsConsumed: consumed, creditsRemaining: remaining };
}

function probeFixture(overrides: Partial<PageProbe> = {}): PageProbe {
  return {
    rawStatus: 200,
    rawBytes: 20_000,
    rawVisibleChars: 5_000,
    rawBlocked: false,
    rawLatencyMs: 120,
    rawError: null,
    markdownNegotiated: false,
    markdownContentType: null,
    markdownNegotiatedBytes: null,
    ...overrides,
  };
}

function pageFixture(url: string, overrides: Partial<PageSummary> = {}): PageSummary {
  return {
    url,
    kind: 'sample',
    ok: true,
    error: null,
    title: 'Page',
    htmlChars: 20_000,
    markdownChars: 2_000,
    markdownTokensEst: 500,
    compressionRatio: 0.1,
    jsonLdBlocks: 0,
    headingCount: 4,
    call: callMeta('POST /v1/web/scrape', 1, 900),
    probe: probeFixture(),
    tags: [],
    ...overrides,
  };
}

function gateFixture(): GateSummary {
  return { ok: true, addresses: [PUBLIC_ADDRESS], error: null, latencyMs: 3 };
}

function brandFixture(ok = true): BrandSummary {
  return {
    ok,
    error: ok ? null : 'Context.dev returned no brand record for this domain.',
    title: 'Acme',
    slogan: null,
    description: null,
    accent: '#ff6600',
    colors: [],
    logoUrl: null,
    industries: [],
    employeesRange: null,
    primaryLanguage: 'en',
    call: callMeta('POST /v1/brand/retrieve', 10, 889),
  };
}

function mapFixture(urls: string[] = ['https://acme.com/', 'https://acme.com/pricing', 'https://acme.com/docs']): MapSummary {
  const mapUrls: MapUrl[] = urls.map((url) => ({ url, title: null }));
  return {
    ok: true,
    error: null,
    urlCount: urls.length,
    sectors: groupSectors(mapUrls),
    sample: mapUrls.slice(0, 12),
    call: callMeta('GET /v1/web/urls', 1, 899),
  };
}

function siteFixture(overrides: Partial<SiteProbes> = {}): SiteProbes {
  return {
    llmsTxt: { ok: true, status: 200, url: 'https://acme.com/llms.txt', linkCount: 3, chars: 120 },
    robotsTxt: { ok: true, status: 200, blocksAiBots: false },
    ...overrides,
  };
}

function modelFixture(domain = 'acme.com', parts: Partial<ModelParts> = {}): FactoryModel {
  const home = pageFixture(`https://${domain}/`, { kind: 'home' });
  const sample = pageFixture(`https://${domain}/pricing`);
  return assembleModel({
    domain,
    source: 'live',
    builtAt: '2026-01-01T00:00:00.000Z',
    cacheStatus: 'MISS',
    gate: gateFixture(),
    brand: brandFixture(),
    map: mapFixture(),
    pages: [home, sample],
    siteProbes: siteFixture(),
    wallMs: 1500,
    ...parts,
  });
}

function galleryEntry(domain: string): GalleryEntry {
  return {
    domain,
    source: 'live',
    grade: 'B',
    score: 70,
    medianRatio: 0.02,
    headline: 'headline',
    accent: null,
    builtAt: '2026-01-01T00:00:00.000Z',
    speaksMarkdown: false,
    hasLlmsTxt: false,
    blocksRawCurl: false,
  };
}

/** A fake Context.dev client that records every call it receives. */
interface FakeContext {
  api: ContextApi;
  calls: string[];
}

const LEGAL_HEAVY = [
  'https://acme.com/',
  'https://acme.com/legal/terms',
  'https://acme.com/legal/privacy',
  'https://acme.com/legal/dpa',
  'https://acme.com/pricing',
  'https://acme.com/docs',
];

function fakeContext(options: { urls?: string[]; timeoutFor?: (url: string) => boolean } = {}): FakeContext {
  const calls: string[] = [];
  const urls = options.urls ?? LEGAL_HEAVY;
  const api: ContextApi = {
    callMap: async (domain, maxLinks) => {
      calls.push(`map ${domain} ${maxLinks}`);
      return {
        ok: true,
        json: { urls: urls.map((url) => ({ url, title: null })) },
        call: callMeta('GET /v1/web/urls', 1, 999),
      };
    },
    callBrand: async (domain) => {
      calls.push(`brand ${domain}`);
      return {
        ok: true,
        json: { brand: { title: 'Acme', colors: [{ hex: '#ff6600', name: 'Orange' }], logos: [] } },
        call: callMeta('POST /v1/brand/retrieve', 10, 989),
      };
    },
    callScrape: async (url) => {
      calls.push(`scrape ${url}`);
      if (options.timeoutFor?.(url)) {
        return { ok: false, error: TIMEOUT_MESSAGE, call: emptyCall('POST /v1/web/scrape') };
      }
      return {
        ok: true,
        json: {
          markdown: { data: `# Page\n${'Words here. '.repeat(300)}` },
          html: { data: `<html>${'<p>markup</p>'.repeat(800)}</html>` },
          metadata: { title: 'Page', headings: [{}, {}, {}], jsonLd: [] },
        },
        call: callMeta('POST /v1/web/scrape', 1, 988),
      };
    },
  };
  return { api, calls };
}

function fakeProbes(): ProbeApi {
  return {
    probePage: async () => probeFixture({ markdownNegotiated: true, markdownContentType: 'text/markdown' }),
    probeSite: async () => siteFixture(),
  };
}

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}): RawResponse {
  return {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    body,
    bytes: Buffer.byteLength(body),
    truncated: false,
  };
}

function recordingTransport(respond: (request: TransportRequest) => RawResponse | Promise<RawResponse>) {
  const seen: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    seen.push(request);
    return respond(request);
  };
  return { transport, seen };
}

const RICH_HTML = `<html><head><title>Docs</title></head><body><h1>Docs</h1>${'<p>Plenty of words for a real page. </p>'.repeat(20)}</body></html>`;

/** A store wrapper that records which store methods were called, in order. */
function recordingStore(inner: Store): { store: Store; calls: string[] } {
  const calls: string[] = [];
  const store = new Proxy(inner, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push(String(property));
        return Reflect.apply(value, target, args);
      };
    },
  });
  return { store, calls };
}

type Reject = Extract<Admission, { outcome: 'reject' }>;

function rejected(result: Admission, status: number): Reject {
  assert.equal(result.outcome, 'reject', `expected a rejection, got ${result.outcome}`);
  const reject = result as Reject;
  assert.equal(reject.status, status);
  return reject;
}

function admitInput(store: Store, rawDomain: string, extra: Partial<AdmitInput> = {}): AdmitInput {
  return { rawDomain, clientIp: CLIENT, cacheOnly: false, store, ...extra };
}

function memoryClock(start = 1_700_000_000_000) {
  let now = start;
  return { clock: () => now, advance: (ms: number) => { now += ms; } };
}

describe('SSRF and host checks', () => {
  it('treats private, loopback, link-local and reserved addresses as private', () => {
    const private_ = [
      '10.0.0.1', '172.16.5.5', '172.31.255.255', '192.168.1.1', '127.0.0.1', '169.254.169.254',
      '100.64.0.1', '100.127.255.255', '0.0.0.0', '224.0.0.1', '198.18.0.1',
      '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:169.254.169.254',
      'ff02::1', '2001:db8::1', 'not-an-ip',
    ];
    for (const address of private_) assert.equal(isPrivateAddress(address), true, address);
  });

  it('treats public addresses just outside the private ranges as public', () => {
    const public_ = ['8.8.8.8', '1.1.1.1', PUBLIC_ADDRESS, '172.32.0.1', '100.128.0.1', '198.20.0.1', '2606:4700:4700::1111'];
    for (const address of public_) assert.equal(isPrivateAddress(address), false, address);
  });

  it('returns every address when DNS answers with public records only', async () => {
    const addresses = await resolvePublicHost('acme.com', async () => [{ address: PUBLIC_ADDRESS }, { address: '1.1.1.1' }]);
    assert.deepEqual(addresses, [PUBLIC_ADDRESS, '1.1.1.1']);
  });

  it('refuses a domain when any one answer is private', async () => {
    await assert.rejects(
      resolvePublicHost('acme.com', async () => [{ address: PUBLIC_ADDRESS }, { address: '10.0.0.5' }]),
      HostError
    );
  });

  it('refuses a domain with no answers or a failed lookup', async () => {
    await assert.rejects(resolvePublicHost('acme.com', async () => []), HostError);
    await assert.rejects(resolvePublicHost('acme.com', nxdomainLookup), HostError);
  });
});

describe('domain names', () => {
  it('normalizes case, scheme, path, query and trailing dot', () => {
    assert.equal(normalizeDomain('STRIPE.COM'), 'stripe.com');
    assert.equal(normalizeDomain('https://Stripe.com/pricing?x=1#top'), 'stripe.com');
    assert.equal(normalizeDomain('stripe.com.'), 'stripe.com');
    assert.equal(normalizeDomain('  linear.app  '), 'linear.app');
  });

  it('accepts plausible public names', () => {
    for (const domain of ['stripe.com', 'g2.com', 'a-b.co.uk']) assert.equal(validatePublicDomain(domain), null, domain);
  });

  it('rejects ports, IP literals, local names and malformed names', () => {
    const bad = ['', 'localhost', '127.0.0.1', 'stripe.com:443', 'user@stripe.com', 'metadata.internal', 'box.local', 'exa_mple.com', 'example.invalid', 'foo.123', 'intranet'];
    for (const domain of bad) assert.notEqual(validatePublicDomain(domain), null, domain);
  });
});

describe('probes', () => {
  it('counts visible text and drops scripts, styles, comments and entities', () => {
    const html = '<html><script>var a=1;</script><style>p{}</style><!-- hidden --><p>Hello &amp; world</p></html>';
    assert.equal(visibleChars(html), 'Hello world'.length);
  });

  it('detects AI-bot blocks from the bot group or the wildcard group', () => {
    assert.equal(blocksAiBots('User-agent: *\nDisallow: /'), true);
    assert.equal(blocksAiBots('User-agent: *\nAllow: /'), false);
    assert.equal(blocksAiBots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /'), true);
    assert.equal(blocksAiBots('User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /'), true);
    assert.equal(blocksAiBots('User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nUser-agent: CCBot\nUser-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nAllow: /'), false);
    assert.equal(blocksAiBots('User-agent: ClaudeBot\nAllow: /\n\nUser-agent: *\nDisallow: /'), true);
    assert.equal(blocksAiBots('# User-agent: GPTBot\nDisallow: /'), false);
    assert.equal(blocksAiBots('User-agent: *\nDisallow: /private'), false);
    assert.equal(blocksAiBots('User-agent: GPTBot\nDisallow:'), false);
  });

  it('reads a page both ways and pins each request to the vetted address', async () => {
    const { transport, seen } = recordingTransport((request) =>
      request.headers.Accept.includes('text/markdown')
        ? { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8' }, body: '# Docs', bytes: 6, truncated: false }
        : htmlResponse(RICH_HTML)
    );
    const probe = await probePage('https://acme.com/docs', { lookup: publicLookup, transport });
    assert.equal(probe.rawStatus, 200);
    assert.equal(probe.rawBlocked, false);
    assert.ok((probe.rawVisibleChars ?? 0) > 200);
    assert.equal(probe.markdownNegotiated, true);
    assert.equal(probe.markdownContentType, 'text/markdown; charset=utf-8');
    assert.equal(seen.length, 2);
    assert.ok(seen.every((r) => r.address === PUBLIC_ADDRESS && r.family === 4 && r.url.hostname === 'acme.com'));
  });

  it('flags a 403 response as raw-blocked', async () => {
    const { transport } = recordingTransport(() => htmlResponse('Forbidden', 403));
    const probe = await probePage('https://g2.com/', { lookup: publicLookup, transport });
    assert.equal(probe.rawStatus, 403);
    assert.equal(probe.rawBlocked, true);
    assert.equal(probe.markdownNegotiated, false);
  });

  it('flags a 200 page with almost no visible text as raw-blocked', async () => {
    const { transport } = recordingTransport(() => htmlResponse('<html><body>Enable JavaScript to continue.</body></html>'));
    const probe = await probePage('https://acme.com/', { lookup: publicLookup, transport });
    assert.equal(probe.rawBlocked, true);
  });

  it('does not count a markdown 404 as negotiated markdown', async () => {
    const { transport } = recordingTransport((request) =>
      request.headers.Accept.includes('text/markdown')
        ? { status: 404, headers: { 'content-type': 'text/markdown' }, body: '# Missing', bytes: 9, truncated: false }
        : htmlResponse(RICH_HTML)
    );
    const probe = await probePage('https://acme.com/gone', { lookup: publicLookup, transport });
    assert.equal(probe.markdownNegotiated, false);
  });

  it('records a timeout and a network failure without throwing', async () => {
    const timeout = recordingTransport(() => {
      throw Object.assign(new Error('Probe timed out.'), { name: 'TimeoutError' });
    });
    const slow = await probePage('https://acme.com/', { lookup: publicLookup, transport: timeout.transport });
    assert.equal(slow.rawError, PROBE_TIMEOUT_MESSAGE);
    assert.equal(slow.rawStatus, null);

    const broken = recordingTransport(() => {
      throw new Error('socket hang up');
    });
    const reset = await probePage('https://acme.com/', { lookup: publicLookup, transport: broken.transport });
    assert.equal(reset.rawError, 'Network error.');
  });

  const refused: Array<[string, string]> = [
    ['http://169.254.169.254/latest/meta-data/', 'Refused: the host is not a public address.'],
    ['http://127.0.0.1/', 'Refused: the host is not a public address.'],
    ['http://127.0.0.1:8080/', 'Refused: non-standard port.'],
    ['http://[::1]/', 'Refused: the host is not a public address.'],
    ['http://localhost/', 'Refused: the host is not a public address.'],
    ['https://user:secret@acme.com/', 'Refused: credentials in a URL.'],
    ['https://acme.com:8443/', 'Refused: non-standard port.'],
    ['ftp://acme.com/file', 'Refused: only web addresses are probed.'],
  ];
  for (const [url, message] of refused) {
    it(`refuses ${url} before any connection opens`, async () => {
      const { transport, seen } = recordingTransport(() => htmlResponse(RICH_HTML));
      const probe = await probePage(url, { lookup: publicLookup, transport });
      assert.equal(probe.rawError, message);
      assert.equal(probe.rawStatus, null);
      assert.equal(seen.length, 0);
    });
  }

  it('refuses a domain whose DNS answer is private', async () => {
    const { transport, seen } = recordingTransport(() => htmlResponse(RICH_HTML));
    const probe = await probePage('https://acme.com/', { lookup: privateLookup, transport });
    assert.equal(probe.rawError, 'Refused: the host is not a public address.');
    assert.equal(seen.length, 0);
  });

  it('follows a redirect to a public path on the same host', async () => {
    const { transport, seen } = recordingTransport((request) =>
      request.url.pathname === '/' ? { status: 301, headers: { location: '/docs' }, body: '', bytes: 0, truncated: false } : htmlResponse(RICH_HTML)
    );
    const probe = await probePage('https://acme.com/', { lookup: publicLookup, transport });
    assert.equal(probe.rawStatus, 200);
    assert.ok(seen.some((r) => r.url.pathname === '/docs'));
  });

  it('refuses a redirect into the metadata address and never connects to it', async () => {
    const { transport, seen } = recordingTransport(() => ({
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      body: '',
      bytes: 0,
      truncated: false,
    }));
    const probe = await probePage('https://acme.com/', { lookup: publicLookup, transport });
    assert.equal(probe.rawError, 'Refused: the host is not a public address.');
    assert.ok(seen.every((r) => r.url.hostname === 'acme.com'));
  });

  it('stops after three redirects, four requests per probe', async () => {
    const { transport, seen } = recordingTransport(() => ({
      status: 302,
      headers: { location: '/loop' },
      body: '',
      bytes: 0,
      truncated: false,
    }));
    const probe = await probePage('https://acme.com/', { lookup: publicLookup, transport });
    assert.equal(probe.rawError, 'Refused: more than 3 redirects.');
    assert.equal(seen.length, 8);
  });

  it('reads llms.txt links and the robots AI-bot block', async () => {
    const llms = '# Acme\n\n- [Docs](https://acme.com/docs)\n- [Pricing](/pricing)\n- [Blog](https://acme.com/blog)\n';
    const { transport } = recordingTransport((request) => {
      if (request.url.pathname === '/llms.txt') {
        return { status: 200, headers: { 'content-type': 'text/plain' }, body: llms, bytes: llms.length, truncated: false };
      }
      const robots = 'User-agent: GPTBot\nDisallow: /\n';
      return { status: 200, headers: { 'content-type': 'text/plain' }, body: robots, bytes: robots.length, truncated: false };
    });
    const site = await probeSite('acme.com', { lookup: publicLookup, transport });
    assert.equal(site.llmsTxt.ok, true);
    assert.equal(site.llmsTxt.linkCount, 3);
    assert.equal(site.robotsTxt.ok, true);
    assert.equal(site.robotsTxt.blocksAiBots, true);
  });

  it('does not accept an HTML page as llms.txt', async () => {
    const { transport } = recordingTransport(() => htmlResponse(`<!doctype html><html><body>${'Marketing text. '.repeat(10)}</body></html>`));
    const site = await probeSite('acme.com', { lookup: publicLookup, transport });
    assert.equal(site.llmsTxt.ok, false);
    assert.equal(site.llmsTxt.linkCount, 0);
  });

  it('marks a missing llms.txt with its status', async () => {
    const { transport } = recordingTransport(() => htmlResponse('Not found', 404));
    const site = await probeSite('acme.com', { lookup: publicLookup, transport });
    assert.equal(site.llmsTxt.ok, false);
    assert.equal(site.llmsTxt.status, 404);
  });

  it('stops reading a body at the byte cap', async () => {
    async function* chunks() {
      yield new Uint8Array(40);
      yield new Uint8Array(40);
      yield new Uint8Array(40);
    }
    const capped = await readCapped(chunks(), 100);
    assert.equal(capped.bytes, 100);
    assert.equal(capped.body.length, 100);
    assert.equal(capped.truncated, true);

    async function* small() {
      yield new Uint8Array(10);
      yield new Uint8Array(10);
    }
    const whole = await readCapped(small(), 100);
    assert.equal(whole.bytes, 20);
    assert.equal(whole.truncated, false);
  });
});

describe('pinned transport against a loopback server', () => {
  let server: Server;
  let port: number;

  before(async () => {
    server = createServer((req, res) => {
      if (req.url === '/hang') return;
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('x'.repeat(5000));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<p>host:${req.headers.host}</p>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('connects to the pinned address while keeping the requested host header', async () => {
    const response = await nodeTransport({
      url: new URL(`http://pinned.example:${port}/`),
      address: '127.0.0.1',
      family: 4,
      headers: {},
      timeoutMs: 2_000,
      maxBytes: 1_000,
    });
    assert.equal(response.status, 200);
    assert.ok(response.body.includes(`host:pinned.example:${port}`));
  });

  it('caps a large body at the byte limit', async () => {
    const response = await nodeTransport({
      url: new URL(`http://pinned.example:${port}/big`),
      address: '127.0.0.1',
      family: 4,
      headers: {},
      timeoutMs: 2_000,
      maxBytes: 1_000,
    });
    assert.equal(response.truncated, true);
    assert.equal(response.body.length, 1_000);
  });

  it('rejects a response that never arrives, at the timeout', async () => {
    await assert.rejects(
      nodeTransport({
        url: new URL(`http://pinned.example:${port}/hang`),
        address: '127.0.0.1',
        family: 4,
        headers: {},
        timeoutMs: 200,
        maxBytes: 1_000,
      }),
      { name: 'TimeoutError' }
    );
  });
});

describe('sampling', () => {
  it('reads the first path segment as the sector and lowercases it', () => {
    assert.equal(sectorOf('/'), '/');
    assert.equal(sectorOf('/Docs/Api'), '/docs');
    assert.equal(sectorOf('/blog/post-1'), '/blog');
  });

  it('recognises legal sectors without matching longer words', () => {
    assert.equal(isLegalSector('/legal'), true);
    assert.equal(isLegalSector('/terms-of-service'), true);
    assert.equal(isLegalSector('/legalese'), false);
    assert.equal(isLegalSector('/pricing'), false);
  });

  it('groups by sector, largest first, with a name tie-break and a limit', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/docs/a', title: null },
      { url: 'https://acme.com/blog/x', title: null },
      { url: 'https://acme.com/docs/b', title: null },
      { url: 'https://acme.com/pricing', title: null },
    ];
    const sectors = groupSectors(urls);
    assert.deepEqual(sectors.map((s) => [s.name, s.count]), [['/docs', 2], ['/blog', 1], ['/pricing', 1]]);
    const capped = groupSectors(
      Array.from({ length: 8 }, (_, i) => ({ url: `https://acme.com/s${i}/p`, title: null })),
      6
    );
    assert.equal(capped.length, 6);
  });

  it('skips legal pages, home, files and off-site links when other sectors exist', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/', title: null },
      { url: 'https://acme.com/legal/terms', title: null },
      { url: 'https://acme.com/legal/privacy', title: null },
      { url: 'https://acme.com/pricing', title: null },
      { url: 'https://acme.com/docs', title: null },
      { url: 'https://acme.com/img/logo.png', title: null },
      { url: 'https://other.com/docs/evil', title: null },
    ];
    const picked = pickSamplePages('acme.com', urls, groupSectors(urls), 2);
    assert.deepEqual(picked, ['https://acme.com/docs', 'https://acme.com/pricing']);
  });

  it('takes one page per sector per round, largest sectors first', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/docs/a', title: null },
      { url: 'https://acme.com/docs/b', title: null },
      { url: 'https://acme.com/blog/x', title: null },
      { url: 'https://acme.com/pricing/p', title: null },
      { url: 'https://acme.com/img/logo.png', title: null },
    ];
    const sectors = groupSectors(urls);
    assert.deepEqual(pickSamplePages('acme.com', urls, sectors, 3), [
      'https://acme.com/docs/a',
      'https://acme.com/blog/x',
      'https://acme.com/pricing/p',
    ]);
    assert.deepEqual(pickSamplePages('acme.com', urls, sectors, 10), [
      'https://acme.com/docs/a',
      'https://acme.com/blog/x',
      'https://acme.com/pricing/p',
      'https://acme.com/docs/b',
    ]);
  });

  it('samples legal pages when they are the only sector', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/legal/terms', title: null },
      { url: 'https://acme.com/legal/privacy', title: null },
    ];
    assert.deepEqual(pickSamplePages('acme.com', urls, groupSectors(urls), 2), [
      'https://acme.com/legal/terms',
      'https://acme.com/legal/privacy',
    ]);
  });

  it('treats a legal segment anywhere in the path as legal', () => {
    assert.equal(isLegalPath('/atlas/legal'), true);
    assert.equal(isLegalPath('/connect-account/legal/terms'), true);
    assert.equal(isLegalPath('/atlas/pricing'), false);
    assert.equal(isLegalPath('/legalese/pricing'), false);
  });

  it('skips legal pages in any sector once two sectors have other pages', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/atlas/legal', title: null },
      { url: 'https://acme.com/climate/legal', title: null },
      { url: 'https://acme.com/docs', title: null },
      { url: 'https://acme.com/pricing', title: null },
    ];
    assert.deepEqual(pickSamplePages('acme.com', urls, groupSectors(urls), 2), [
      'https://acme.com/docs',
      'https://acme.com/pricing',
    ]);
  });

  it('samples legal pages from several sectors when no other page exists', () => {
    const urls: MapUrl[] = [
      { url: 'https://acme.com/atlas/legal', title: null },
      { url: 'https://acme.com/climate/legal', title: null },
      { url: 'https://acme.com/legal/terms', title: null },
    ];
    assert.deepEqual(pickSamplePages('acme.com', urls, groupSectors(urls), 2), [
      'https://acme.com/atlas/legal',
      'https://acme.com/climate/legal',
    ]);
  });
});

describe('AX scoring', () => {
  function healthyPage(url: string, ratio = 0.25): PageSummary {
    return pageFixture(url, {
      compressionRatio: ratio,
      jsonLdBlocks: 1,
      probe: probeFixture({ markdownNegotiated: true }),
    });
  }

  it('rounds to four places and takes the true median', () => {
    assert.equal(round4(0.123456), 0.1235);
    assert.equal(medianOf([0.0293, 0.0613, 0.7335]), 0.0613);
    assert.equal(medianOf([1, 2, 3, 4]), 2.5);
    assert.equal(medianOf([]), null);
  });

  it('maps scores to grades at the band edges', () => {
    assert.equal(gradeFor(100), 'A');
    assert.equal(gradeFor(80), 'A');
    assert.equal(gradeFor(79), 'B');
    assert.equal(gradeFor(65), 'B');
    assert.equal(gradeFor(64), 'C');
    assert.equal(gradeFor(50), 'C');
    assert.equal(gradeFor(49), 'D');
    assert.equal(gradeFor(35), 'D');
    assert.equal(gradeFor(34), 'F');
    assert.equal(gradeFor(0), 'F');
  });

  it('tags timeouts, raw blocks, markdown and text-heavy pages by content share', () => {
    assert.deepEqual(tagPage(pageFixture('https://a.com/', { ok: false, error: TIMEOUT_MESSAGE, probe: undefined })), ['timeout']);
    assert.deepEqual(
      tagPage(pageFixture('https://a.com/x', { probe: probeFixture({ rawBlocked: true, markdownNegotiated: true }), markdownChars: 6_000, compressionRatio: 0.3 })),
      ['raw-blocked', 'served-as-markdown', 'text-heavy']
    );
    assert.deepEqual(tagPage(pageFixture('https://a.com/long', { markdownChars: 5_000, htmlChars: 1_000_000, compressionRatio: 0.005 })), []);
    assert.deepEqual(
      tagPage(pageFixture('https://a.com/y', { probe: probeFixture({ rawError: PROBE_TIMEOUT_MESSAGE }) })),
      ['timeout']
    );
  });

  it('gives full marks to a fully machine-readable sample', () => {
    const report = computeAxReport([healthyPage('a'), healthyPage('b'), healthyPage('c')], siteFixture());
    assert.equal(report.score, 100);
    assert.equal(report.grade, 'A');
    assert.equal(report.sampleSize, 3);
    assert.ok(report.checks.every((check) => check.pass));
  });

  it('scores a raw-blocked site from its two sampled pages and missing llms.txt', () => {
    const blocked = (url: string) =>
      pageFixture(url, {
        ok: false,
        error: 'Context.dev returned no markdown for this page.',
        compressionRatio: null,
        headingCount: 0,
        markdownChars: 0,
        probe: probeFixture({ rawStatus: 403, rawBlocked: true, rawVisibleChars: 0 }),
      });
    const report = computeAxReport(
      [
        blocked('https://g2.example/'),
        blocked('https://g2.example/a'),
        pageFixture('https://g2.example/b', {
          compressionRatio: 0.13,
          probe: probeFixture({ rawStatus: 200, rawBlocked: true, rawVisibleChars: 50 }),
        }),
      ],
      null
    );
    assert.equal(report.score, 21);
    assert.equal(report.grade, 'F');
    assert.equal(report.checks.find((c) => c.id === 'raw_access')?.pass, false);
    assert.equal(report.checks.find((c) => c.id === 'llms_txt')?.pass, false);
    assert.match(report.headline, /^0 of 3 pages answer plain fetches; markdown is 13\.0% of HTML at the median; 0 of 3 serve markdown on request; no \/llms\.txt\.$/);
  });
});

describe('build pipeline', () => {
  it('sums credits across calls and keeps the lowest balance', () => {
    const totals = summarizeTotals({
      map: mapFixture(),
      brand: brandFixture(),
      pages: [
        pageFixture('https://a.com/', { call: callMeta('x', 1, 300) }),
        pageFixture('https://a.com/b', {
          ok: false,
          error: 'Context.dev returned no markdown for this page.',
          markdownChars: 0,
          compressionRatio: null,
          call: callMeta('x', 1, 250),
        }),
      ],
      wallMs: 10,
    });
    assert.equal(totals.creditsConsumed, 1 + 10 + 1 + 1);
    assert.equal(totals.creditsRemaining, 250);
    assert.equal(totals.pagesOk, 1);
    assert.equal(totals.pagesTotal, 2);
    assert.equal(totals.medianCompressionRatio, 0.1);
    assert.equal(totals.partialFailure, true);
    assert.deepEqual(totals.failureReasons, ['sample https://a.com/b: Context.dev returned no markdown for this page.']);
  });

  it('builds a stratified model that spends 14 credits and never samples legal pages', async () => {
    const context = fakeContext();
    const events: StreamEvent[] = [];
    const model = await buildFactory('acme.com', 'live', {
      api: context.api,
      probes: fakeProbes(),
      lookup: publicLookup,
      onEvent: (event) => events.push(event),
    });
    assert.equal(model.schema, 'webacan.factory.v2');
    assert.equal(model.cacheStatus, 'MISS');
    assert.equal(events[0]?.type, 'gate');
    assert.equal(events.filter((e) => e.type === 'page_scrape').length, 3);
    assert.equal(events.filter((e) => e.type === 'page_probe').length, 3);
    assert.deepEqual(model.pages.map((p) => p.url), ['https://acme.com/', 'https://acme.com/docs', 'https://acme.com/pricing']);
    assert.equal(model.totals.creditsConsumed, 14);
    assert.equal(model.totals.apiCalls, 5);
    assert.equal(model.totals.partialFailure, false);
    assert.deepEqual(context.calls.filter((c) => c.startsWith('map')), ['map acme.com 100']);
    assert.equal(context.calls.some((c) => c.includes('/legal')), false);
  });

  it('keeps a model when the home page times out, and records why', async () => {
    const context = fakeContext({ timeoutFor: (url) => url === 'https://acme.com/' });
    const model = await buildFactory('acme.com', 'live', { api: context.api, probes: fakeProbes(), lookup: publicLookup });
    assert.equal(model.totals.partialFailure, true);
    assert.deepEqual(model.totals.failureReasons, [`home https://acme.com/: ${TIMEOUT_MESSAGE}`]);
    assert.ok(model.pages[0]?.tags.includes('timeout'));
    assert.equal(model.totals.creditsConsumed, 13);
  });

  it('labels a preset build as PRESET', async () => {
    const context = fakeContext();
    const model = await buildFactory('acme.com', 'preset', { api: context.api, probes: fakeProbes(), lookup: publicLookup });
    assert.equal(model.source, 'preset');
    assert.equal(model.cacheStatus, 'PRESET');
  });

  it('refuses a private domain before any Context.dev call', async () => {
    const context = fakeContext();
    await assert.rejects(
      buildFactory('acme.com', 'live', { api: context.api, probes: fakeProbes(), lookup: privateLookup }),
      HostError
    );
    assert.equal(context.calls.length, 0);
  });

  it('re-runs the free probes on a stored model without changing its spend', async () => {
    const model = modelFixture();
    const blockedProbes: ProbeApi = {
      probePage: async () => probeFixture({ rawStatus: 403, rawBlocked: true, rawVisibleChars: 0 }),
      probeSite: async () =>
        siteFixture({ llmsTxt: { ok: false, status: 404, url: 'https://acme.com/llms.txt', linkCount: 0, chars: 0 } }),
    };
    const enriched = await enrichModel(model, { probes: blockedProbes, lookup: publicLookup });
    assert.ok(enriched.pages.every((p) => p.probe?.rawStatus === 403));
    assert.ok(enriched.pages.every((p) => p.tags.includes('raw-blocked')));
    assert.equal(enriched.ax.checks.find((c) => c.id === 'raw_access')?.pass, false);
    assert.equal(enriched.ax.checks.find((c) => c.id === 'llms_txt')?.pass, false);
    assert.equal(enriched.totals.creditsConsumed, model.totals.creditsConsumed);
    assert.deepEqual(enriched.pages.map((p) => p.call), model.pages.map((p) => p.call));
  });

  it('re-samples a stored model with one map call and two scrapes, keeping brand and home', async () => {
    const stored = modelFixture('acme.com', {
      pages: [
        pageFixture('https://acme.com/', { kind: 'home' }),
        pageFixture('https://acme.com/legal/terms'),
        pageFixture('https://acme.com/pricing'),
      ],
    });
    assert.equal(stored.totals.creditsConsumed, 14);
    const context = fakeContext();
    const resampled = await resampleModel(stored, { api: context.api, probes: fakeProbes(), lookup: publicLookup });
    assert.deepEqual(context.calls.filter((c) => c.startsWith('map')), ['map acme.com 100']);
    assert.equal(context.calls.filter((c) => c.startsWith('brand')).length, 0);
    assert.deepEqual(context.calls.filter((c) => c.startsWith('scrape')), [
      'scrape https://acme.com/docs',
      'scrape https://acme.com/pricing',
    ]);
    assert.deepEqual(resampled.pages.map((p) => p.url), [
      'https://acme.com/',
      'https://acme.com/docs',
      'https://acme.com/pricing',
    ]);
    assert.equal(resampled.pages.some((p) => p.url.includes('/legal')), false);
    assert.deepEqual(resampled.brand, stored.brand);
    assert.deepEqual(resampled.pages[0]?.call, stored.pages[0]?.call);
    assert.equal(resampled.retiredCalls?.length, 3);
    assert.equal(resampled.totals.apiCalls, 8);
    assert.equal(resampled.totals.creditsConsumed, 17);
    assert.equal(resampled.totals.creditsConsumed - stored.totals.creditsConsumed, 3);
    assert.equal(resampled.totals.partialFailure, false);
  });

  it('keeps the retired spend of a re-sampled model through enrichment', async () => {
    const stored = modelFixture('acme.com');
    const context = fakeContext();
    const resampled = await resampleModel(stored, { api: context.api, probes: fakeProbes(), lookup: publicLookup });
    const enriched = await enrichModel(resampled, { probes: fakeProbes(), lookup: publicLookup });
    assert.equal(enriched.totals.creditsConsumed, resampled.totals.creditsConsumed);
    assert.equal(enriched.totals.apiCalls, resampled.totals.apiCalls);
    assert.deepEqual(enriched.retiredCalls, resampled.retiredCalls);
  });

  it('refuses to re-sample when the map call fails, and leaves the stored sample alone', async () => {
    const stored = modelFixture('acme.com');
    const context = fakeContext();
    const failingMap: ContextApi = {
      ...context.api,
      callMap: async () => ({ ok: false, error: TIMEOUT_MESSAGE, call: emptyCall('GET /v1/web/urls') }),
    };
    await assert.rejects(
      resampleModel(stored, { api: failingMap, probes: fakeProbes(), lookup: publicLookup }),
      /map failed/
    );
    assert.equal(context.calls.length, 0);
    assert.equal(stored.retiredCalls?.length ?? 0, 0);
  });
});

describe('Context.dev client', () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.CONTEXT_DEV_API_KEY;
  let requests: Array<{ url: string; init: RequestInit }>;
  let reply: () => Response | Promise<Response>;

  beforeEach(() => {
    requests = [];
    reply = () => Response.json({});
    process.env.CONTEXT_DEV_API_KEY = 'test-key-placeholder';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init: init ?? {} });
      return reply();
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.CONTEXT_DEV_API_KEY;
    else process.env.CONTEXT_DEV_API_KEY = realKey;
  });

  it('reads credits and request metadata from a scrape response', async () => {
    reply = () =>
      Response.json({
        request_id: 'req_test_1',
        key_metadata: { credits_consumed: 1, credits_remaining: 4321 },
        cache_metadata: { status: 'MISS' },
        markdown: { data: '# Hi' },
      });
    const result = (await callScrape('https://acme.com/')) as Extract<ApiResult, { ok: true }>;
    assert.equal(result.ok, true);
    assert.equal(result.call.endpoint, 'POST /v1/web/scrape');
    assert.equal(result.call.creditsConsumed, 1);
    assert.equal(result.call.creditsRemaining, 4321);
    assert.equal(result.call.requestId, 'req_test_1');
    assert.equal(result.call.cacheStatus, 'MISS');
    assert.equal(requests[0]?.url, 'https://api.context.dev/v1/web/scrape');
    assert.equal((requests[0]?.init.headers as Record<string, string>).Authorization, 'Bearer test-key-placeholder');
    assert.deepEqual(JSON.parse(String(requests[0]?.init.body)), { url: 'https://acme.com/', formats: { markdown: true, html: true } });
  });

  it('builds the map request with the domain encoded and the link cap', async () => {
    await callMap('acme.com', 100);
    assert.equal(requests[0]?.url, 'https://api.context.dev/v1/web/urls?domain=acme.com&maxLinks=100');
  });

  it('turns a slow response into the timeout message with no credits recorded', async () => {
    assert.equal(REQUEST_TIMEOUT_MS, 15_000);
    reply = () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    };
    const result = await callBrand('acme.com');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, TIMEOUT_MESSAGE);
    assert.equal(result.call.creditsConsumed, null);
  });

  it('passes through an API error message', async () => {
    reply = () => Response.json({ error: { message: 'Insufficient credits' } }, { status: 402 });
    const result = await callMap('acme.com', 100);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, 'Insufficient credits');
    assert.equal(result.call.httpStatus, 402);
  });

  it('reports a network failure without leaking detail', async () => {
    reply = () => {
      throw new TypeError('fetch failed');
    };
    const result = await callScrape('https://acme.com/');
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, 'Could not reach Context.dev.');
  });

  it('makes no request when the key is missing', async () => {
    delete process.env.CONTEXT_DEV_API_KEY;
    const result = await callMap('acme.com', 100);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, 'Server is missing CONTEXT_DEV_API_KEY.');
    assert.equal(requests.length, 0);
  });
});

describe('admission and limits', () => {
  it('redirects a non-canonical domain to its lowercase form', async () => {
    const { store } = recordingStore(createMemoryStore());
    const result = await admit(admitInput(store, 'STRIPE.COM'));
    assert.deepEqual(result, { outcome: 'redirect', domain: 'stripe.com' });
    const withPath = await admit(admitInput(store, 'https://acme.com/pricing/'));
    assert.deepEqual(withPath, { outcome: 'redirect', domain: 'acme.com' });
  });

  it('rejects invalid domains with 400 before any lookup or store read', async () => {
    const { store, calls } = recordingStore(createMemoryStore());
    rejected(await admit(admitInput(store, 'localhost')), 400);
    rejected(await admit(admitInput(store, '127.0.0.1')), 400);
    rejected(await admit(admitInput(store, '')), 400);
    assert.deepEqual(calls, []);
  });

  it('replays a shipped preset without touching the store', async () => {
    const { store, calls } = recordingStore(createMemoryStore());
    const result = await admit(admitInput(store, 'posthog.com'));
    assert.equal(result.outcome, 'replay');
    if (result.outcome !== 'replay') return;
    assert.equal(result.model.domain, 'posthog.com');
    assert.equal(result.model.source, 'preset');
    assert.deepEqual(calls, []);
  });

  it('replays a custom preset file before the store', async () => {
    const { store } = recordingStore(createMemoryStore());
    const presets: PresetFile = { generatedAt: '2026-01-01T00:00:00.000Z', order: ['acme.com'], models: { 'acme.com': modelFixture() } };
    const result = await admit({ ...admitInput(store, 'acme.com'), presets });
    assert.equal(result.outcome, 'replay');
  });

  it('serves a cached live model as a HIT', async () => {
    const memory = createMemoryStore();
    await memory.setCachedModel('acme.com', modelFixture());
    const result = await admit(admitInput(memory, 'acme.com', { lookup: privateLookup }));
    assert.equal(result.outcome, 'replay');
    if (result.outcome !== 'replay') return;
    assert.equal(result.model.cacheStatus, 'HIT');
  });

  it('answers cache-only requests for uncached domains with 404, with no lookup and no rate slot', async () => {
    const { store, calls } = recordingStore(createMemoryStore());
    let lookups = 0;
    const lookup: LookupFn = async () => {
      lookups += 1;
      return [{ address: PUBLIC_ADDRESS }];
    };
    const reject = rejected(await admit(admitInput(store, 'not-cached-yet.com', { cacheOnly: true, lookup })), 404);
    assert.equal(reject.message, NOT_CACHED_MESSAGE);
    assert.equal(lookups, 0);
    assert.equal(calls.includes('takeRateSlot'), false);
  });

  it('pauses live builds once spend reaches the cap', async () => {
    const memory = createMemoryStore();
    await memory.addSpend(CREDIT_CAP);
    const reject = rejected(await admit(admitInput(memory, 'acme.com', { lookup: publicLookup })), 503);
    assert.equal(reject.message, 'The launch credit budget is used up. The presets still work.');
  });

  it('pauses live builds below the balance reserve, and allows them at the reserve', async () => {
    const memory = createMemoryStore();
    await memory.setBalance(CREDIT_RESERVE - 1);
    const reject = rejected(await admit(admitInput(memory, 'acme.com', { lookup: publicLookup })), 503);
    assert.equal(reject.message, 'The Context.dev credit balance is below its reserve. The presets still work.');
    await memory.setBalance(CREDIT_RESERVE);
    assert.equal((await admit(admitInput(memory, 'acme.com', { lookup: publicLookup }))).outcome, 'build');
  });

  it('pauses live builds when WEBACAN_LIVE_ENABLED is false', async () => {
    const previous = process.env.WEBACAN_LIVE_ENABLED;
    process.env.WEBACAN_LIVE_ENABLED = 'false';
    try {
      assert.equal(await liveBudgetProblem(createMemoryStore()), 'Live builds are paused. Pick a pre-baked preset to explore.');
    } finally {
      if (previous === undefined) delete process.env.WEBACAN_LIVE_ENABLED;
      else process.env.WEBACAN_LIVE_ENABLED = previous;
    }
  });

  it('refuses NXDOMAIN and private answers without using a rate slot', async () => {
    const { store: inner } = { store: createMemoryStore(memoryClock().clock) };
    const { store, calls } = recordingStore(inner);
    for (let i = 0; i < 20; i += 1) {
      rejected(await admit(admitInput(store, 'ghost.example.com', { lookup: nxdomainLookup })), 422);
    }
    const priv = rejected(await admit(admitInput(store, 'acme.com', { lookup: privateLookup })), 422);
    assert.match(priv.message, /private or reserved address/);
    for (let i = 0; i < RATE_MAX_LIVE_BUILDS; i += 1) {
      const result = await admit(admitInput(store, 'acme.com', { lookup: publicLookup }));
      assert.equal(result.outcome, 'build', `build ${i + 1} should be allowed`);
    }
    const limited = rejected(await admit(admitInput(store, 'acme.com', { lookup: publicLookup })), 429);
    assert.equal(limited.message, LIVE_LIMIT_MESSAGE);
    assert.equal(limited.retryAfter, RATE_WINDOW_S);
    assert.equal(calls.filter((c) => c === 'takeRateSlot').length, RATE_MAX_LIVE_BUILDS + 1);
  });

  it('limits each client address separately', async () => {
    const memory = createMemoryStore(memoryClock().clock);
    for (let i = 0; i < RATE_MAX_LIVE_BUILDS; i += 1) {
      await admit(admitInput(memory, 'acme.com', { lookup: publicLookup }));
    }
    rejected(await admit(admitInput(memory, 'acme.com', { lookup: publicLookup })), 429);
    const other = await admit(admitInput(memory, 'acme.com', { lookup: publicLookup, clientIp: '198.51.100.9' }));
    assert.equal(other.outcome, 'build');
  });

  it('returns the resolved gate with a build', async () => {
    const result = await admit(admitInput(createMemoryStore(), 'acme.com', { lookup: publicLookup }));
    assert.equal(result.outcome, 'build');
    if (result.outcome !== 'build') return;
    assert.deepEqual(result.gate.addresses, [PUBLIC_ADDRESS]);
  });

  it('lets a store failure surface so the route can answer 503', async () => {
    const broken = createMemoryStore();
    const failing: Store = { ...broken, getCachedModel: async () => { throw new Error('store down'); } };
    await assert.rejects(admit(admitInput(failing, 'acme.com', { lookup: publicLookup })), /store down/);
  });
});

describe('settling a live build', () => {
  it('records spend, caches the model and lists it when complete', async () => {
    const store = createMemoryStore();
    const model = modelFixture('acme.com');
    const settled = await settleLiveBuild(store, model);
    assert.deepEqual(settled, { usable: true, cacheControl: CACHE_COMPLETE });
    assert.equal(await store.getSpend(), 13);
    assert.equal(await store.getBalance(), model.totals.creditsRemaining);
    assert.deepEqual(await store.getCachedModel('acme.com'), model);
    assert.equal((await store.listGallery(5))[0]?.domain, 'acme.com');
  });

  it('records spend but neither caches nor lists a partial build', async () => {
    const store = createMemoryStore();
    const failed = pageFixture('https://acme.com/docs', {
      ok: false,
      error: 'Context.dev returned no markdown for this page.',
      markdownChars: 0,
      compressionRatio: null,
    });
    const model = modelFixture('acme.com', { pages: [pageFixture('https://acme.com/', { kind: 'home' }), failed] });
    const settled = await settleLiveBuild(store, model);
    assert.equal(settled.usable, true);
    assert.equal(settled.cacheControl, CACHE_PARTIAL);
    assert.equal(await store.getCachedModel('acme.com'), null);
    assert.deepEqual(await store.listGallery(5), []);
    assert.ok((await store.getSpend()) > 0);
  });

  it('answers no-store and keeps nothing when no source returned usable data', async () => {
    const store = createMemoryStore();
    const model = modelFixture('acme.com', {
      brand: brandFixture(false),
      map: mapFixture([]),
      pages: [pageFixture('https://acme.com/', { kind: 'home', ok: false, error: 'boom', markdownChars: 0, compressionRatio: null })],
    });
    const settled = await settleLiveBuild(store, model);
    assert.deepEqual(settled, { usable: false, cacheControl: NO_STORE });
    assert.equal(await store.getCachedModel('acme.com'), null);
  });
});

describe('memory store', () => {
  it('keeps spend, balance and rate windows in process', async () => {
    const { clock, advance } = memoryClock();
    const store = createMemoryStore(clock);
    assert.equal(await store.getSpend(), 0);
    assert.equal(await store.addSpend(5), 5);
    assert.equal(await store.addSpend(7), 12);
    assert.equal(await store.getBalance(), null);
    await store.setBalance(100);
    assert.equal(await store.getBalance(), 100);

    assert.equal(await store.takeRateSlot('ip', 2, RATE_WINDOW_S), true);
    assert.equal(await store.takeRateSlot('ip', 2, RATE_WINDOW_S), true);
    assert.equal(await store.takeRateSlot('ip', 2, RATE_WINDOW_S), false);
    advance(RATE_WINDOW_S * 1000);
    assert.equal(await store.takeRateSlot('ip', 2, RATE_WINDOW_S), true);
  });

  it('expires cached models after 24 hours', async () => {
    const { clock, advance } = memoryClock();
    const store = createMemoryStore(clock);
    await store.setCachedModel('acme.com', modelFixture());
    advance(CACHE_TTL_SECONDS * 1000 - 1);
    assert.notEqual(await store.getCachedModel('acme.com'), null);
    advance(1);
    assert.equal(await store.getCachedModel('acme.com'), null);
  });

  it('keeps the newest 40 gallery entries, newest first', async () => {
    const store = createMemoryStore();
    for (let i = 0; i < 45; i += 1) await store.addGalleryEntry(galleryEntry(`d${i}.com`));
    const items = await store.listGallery(100);
    assert.equal(items.length, GALLERY_KEEP);
    assert.equal(items[0]?.domain, 'd44.com');
    assert.equal(items.at(-1)?.domain, 'd5.com');
    assert.equal((await store.listGallery(3)).length, 3);
  });
});

describe('Upstash store over its REST API', () => {
  function harness(handler: (args: unknown[]) => unknown = () => null, status = 200) {
    const sent: unknown[][] = [];
    const store = createUpstashStore({
      url: 'https://upstash.example.test/',
      token: 'token-placeholder',
      fetcher: async (input, init) => {
        assert.equal(input, 'https://upstash.example.test');
        assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer token-placeholder');
        const args = JSON.parse(String(init.body)) as unknown[];
        sent.push(args);
        if (status !== 200) return Response.json({ error: 'ERR token-placeholder rejected' }, { status });
        return Response.json({ result: handler(args) });
      },
    });
    return { store, sent };
  }

  it('reads and writes spend under the webacan prefix', async () => {
    const read = harness((args) => (args[0] === 'GET' ? '42' : null));
    assert.equal(await read.store.getSpend(), 42);
    assert.deepEqual(read.sent[0], ['GET', 'webacan:spend']);

    const add = harness((args) => (args[0] === 'INCRBY' ? 142 : null));
    assert.equal(await add.store.addSpend(100), 142);
    assert.deepEqual(add.sent[0], ['INCRBY', 'webacan:spend', 100]);

    const balance = harness(() => null);
    assert.equal(await balance.store.getBalance(), null);
    await balance.store.setBalance(777);
    assert.deepEqual(balance.sent[1], ['SET', 'webacan:balance', 777]);
  });

  it('caches models with a 24 hour expiry and reads them back', async () => {
    const model = modelFixture('acme.com');
    const { store, sent } = harness((args) => (args[0] === 'GET' ? JSON.stringify(model) : 'OK'));
    await store.setCachedModel('acme.com', model);
    assert.deepEqual(sent[0], ['SET', 'webacan:model:acme.com', JSON.stringify(model), 'EX', CACHE_TTL_SECONDS]);
    assert.deepEqual(await store.getCachedModel('acme.com'), model);
  });

  it('counts rate windows, setting an expiry on the first hit only', async () => {
    let count = 1;
    const { store, sent } = harness((args) => (args[0] === 'INCR' ? count : 1));
    assert.equal(await store.takeRateSlot('203.0.113.7', 8, RATE_WINDOW_S), true);
    assert.equal(sent.filter((args) => args[0] === 'EXPIRE').length, 1);
    assert.equal(sent.find((args) => args[0] === 'EXPIRE')?.[2], RATE_WINDOW_S * 2);

    count = 9;
    sent.length = 0;
    assert.equal(await store.takeRateSlot('203.0.113.7', 8, RATE_WINDOW_S), false);
    assert.equal(sent.filter((args) => args[0] === 'EXPIRE').length, 0);
  });

  it('pushes gallery entries and trims the list to the newest 40', async () => {
    const entry = galleryEntry('acme.com');
    const push = harness();
    await push.store.addGalleryEntry(entry);
    assert.deepEqual(push.sent[0], ['LPUSH', 'webacan:gallery', JSON.stringify(entry)]);
    assert.deepEqual(push.sent[1], ['LTRIM', 'webacan:gallery', 0, GALLERY_KEEP - 1]);

    const read = harness((args) => (args[0] === 'LRANGE' ? [JSON.stringify(entry)] : null));
    assert.deepEqual(await read.store.listGallery(5), [entry]);
    assert.deepEqual(read.sent[0], ['LRANGE', 'webacan:gallery', 0, 4]);
  });

  it('fails closed on an HTTP error and never includes the token in the message', async () => {
    const { store } = harness(() => null, 401);
    await assert.rejects(store.getSpend(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'Upstash command GET failed with HTTP 401.');
      assert.doesNotMatch(error.message, /token-placeholder/);
      return true;
    });
  });
});

describe('public view and SSE framing', () => {
  it('nulls every creditsRemaining and keeps the other fields', () => {
    const value = { totals: { creditsRemaining: 500, creditsConsumed: 14 }, call: { creditsRemaining: 77, creditsConsumed: 1 } };
    const cleaned = stripCreditsRemaining(value);
    assert.deepEqual(cleaned, { totals: { creditsRemaining: null, creditsConsumed: 14 }, call: { creditsRemaining: null, creditsConsumed: 1 } });
    assert.equal(value.totals.creditsRemaining, 500);
  });

  it('keeps no live balance in a public model or event', () => {
    const model = modelFixture('acme.com');
    assert.equal(model.totals.creditsRemaining !== null, true);
    assert.doesNotMatch(JSON.stringify(publicModel(model)), /"creditsRemaining":\d/);
    const complete: StreamEvent = { type: 'complete', model };
    assert.doesNotMatch(JSON.stringify(publicEvent(complete)), /"creditsRemaining":\d/);
  });

  it('replays a finished model in live order with complete last', () => {
    const model = modelFixture('acme.com');
    const types = replayEvents(model).map((event) => event.type);
    assert.deepEqual(types, ['gate', 'site_probes', 'map', 'brand', 'page_probe', 'page_scrape', 'page_probe', 'page_scrape', 'complete']);
  });

  it('maps a model to its gallery entry', () => {
    const model = modelFixture('acme.com');
    assert.deepEqual(toGalleryEntry(model), {
      domain: 'acme.com',
      source: 'live',
      grade: model.ax.grade,
      score: model.ax.score,
      medianRatio: model.totals.medianCompressionRatio,
      headline: model.ax.headline,
      accent: '#ff6600',
      builtAt: '2026-01-01T00:00:00.000Z',
      speaksMarkdown: false,
      hasLlmsTxt: true,
      blocksRawCurl: false,
    });
  });

  it('flags markdown, llms.txt and raw blocks on the gallery entry', () => {
    const model = modelFixture('acme.com', {
      pages: [
        pageFixture('https://acme.com/', { kind: 'home', probe: probeFixture({ markdownNegotiated: true }) }),
        pageFixture('https://acme.com/pricing', { probe: probeFixture({ rawBlocked: true }) }),
      ],
      siteProbes: siteFixture({ llmsTxt: { ok: false, status: 404, url: 'https://acme.com/llms.txt', linkCount: 0, chars: 0 } }),
    });
    const entry = toGalleryEntry(model);
    assert.equal(entry.speaksMarkdown, true);
    assert.equal(entry.hasLlmsTxt, false);
    assert.equal(entry.blocksRawCurl, true);
  });

  it('frames each event as one data line, even when the text has newlines', () => {
    const frame = encodeEvent({ type: 'error', message: 'line one\nline two' });
    assert.equal(frame, 'event: error\ndata: {"type":"error","message":"line one\\nline two"}\n\n');
    assert.equal(frame.split('\n').filter((line) => line.startsWith('data:')).length, 1);
  });
});

describe('API routes', () => {
  it('redirects a non-canonical domain to its lowercase form with 308', async () => {
    const res = await factoryRoute(new NextRequest('http://localhost/api/factory?domain=STRIPE.COM'));
    assert.equal(res.status, 308);
    assert.equal(res.headers.get('location'), 'http://localhost/api/factory?domain=stripe.com');
    assert.equal(res.headers.get('cache-control'), CACHE_COMPLETE);
  });

  it('rejects an invalid domain with no-store', async () => {
    const res = await factoryRoute(new NextRequest('http://localhost/api/factory?domain=localhost'));
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('cache-control'), NO_STORE);
    const body = (await res.json()) as { error: string };
    assert.equal(typeof body.error, 'string');
  });

  it('serves a shipped preset with no Context.dev credits shown', async () => {
    const res = await factoryRoute(new NextRequest('http://localhost/api/factory?domain=posthog.com'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), CACHE_COMPLETE);
    const text = await res.text();
    assert.doesNotMatch(text, /"creditsRemaining":\d/);
    const body = JSON.parse(text) as FactoryModel;
    assert.equal(body.domain, 'posthog.com');
    assert.equal(body.totals.creditsRemaining, null);
  });

  it('streams a preset as ordered SSE events that end with complete', async () => {
    const res = await streamRoute(new NextRequest('http://localhost/api/factory/stream?domain=posthog.com'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const body = await res.text();
    assert.doesNotMatch(body, /"creditsRemaining":\d/);
    const names = body.split('\n\n').filter(Boolean).map((frame) => frame.split('\n')[0]);
    assert.equal(names[0], 'event: gate');
    assert.equal(names.at(-1), 'event: complete');
    assert.ok(names.includes('event: page_scrape'));
  });

  it('answers cache-only requests for an uncached domain with 404', async () => {
    const res = await factoryRoute(
      new NextRequest('http://localhost/api/factory?domain=not-cached-yet.com', { headers: { 'x-webacan-cache-only': '1' } })
    );
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { error: string }).error, NOT_CACHED_MESSAGE);
  });

  it('serves the gallery with a short shared cache', async () => {
    const res = await galleryRoute();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, s-maxage=60, stale-while-revalidate=300');
    const body = (await res.json()) as { items: unknown[]; backend: string };
    assert.ok(Array.isArray(body.items));
    assert.ok(body.backend === 'memory' || body.backend === 'upstash');
  });
});

describe('shipped presets', () => {
  const file = presetFile as PresetFile;

  it('are schema v2 and listed in the order the site shows them', () => {
    assert.deepEqual(file.order, PRESET_ORDER);
    assert.deepEqual([...Object.keys(file.models)].sort(), [...file.order].sort());
    for (const domain of file.order) assert.equal(file.models[domain]?.schema, 'webacan.factory.v2', domain);
  });

  it('hold no live Context.dev balance', () => {
    assert.doesNotMatch(JSON.stringify(file), /"creditsRemaining":\d/);
    for (const domain of file.order) assert.equal(file.models[domain]?.totals.creditsRemaining, null, domain);
  });

  it('store AX reports that match a fresh recomputation from their stored probes', () => {
    for (const domain of file.order) {
      const model = file.models[domain];
      assert.ok(model, domain);
      if (!model) continue;
      assert.deepEqual(computeAxReport(model.pages, model.siteProbes), model.ax, domain);
    }
  });
});
