import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { validatePublicDomain } from './domain';
import { HostError, resolvePublicHost, type LookupFn } from './ssrf';
import type { LlmsTxtProbe, PageProbe, RobotsTxtProbe, SiteProbes } from './types';

export const PROBE_TIMEOUT_MS = 5_000;
export const PROBE_MAX_BYTES = 2 * 1024 * 1024;
export const PROBE_TIMEOUT_MESSAGE = 'Timed out after 5 s.';

const MAX_REDIRECTS = 3;
const SPARSE_CHARS = 200;
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 WebAcanProbe/2.0';
const HTML_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';
const MARKDOWN_ACCEPT = 'text/markdown, text/plain;q=0.5';
const TEXT_ACCEPT = 'text/plain, text/markdown;q=0.9, */*;q=0.1';
const BLOCKED_STATUSES = new Set([403, 429, 503]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_PORTS = new Set(['', '80', '443']);
const AI_BOTS = ['GPTBot', 'ClaudeBot', 'CCBot', 'OAI-SearchBot', 'PerplexityBot'];

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  bytes: number;
  truncated: boolean;
}

export interface TransportRequest {
  url: URL;
  address: string;
  family: 4 | 6;
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}

/** Sends one GET to one pinned address. The default uses node:http(s); tests inject fakes. */
export type Transport = (request: TransportRequest) => Promise<RawResponse>;

export interface ProbeOptions {
  lookup?: LookupFn;
  transport?: Transport;
  timeoutMs?: number;
  maxBytes?: number;
}

/** A refusal that is not a host check, such as a redirect loop or a non-web URL. */
export class ProbeError extends Error {}

type Settled<T> = { ok: true; value: T } | { ok: false; error: string };

function describeError(error: unknown): string {
  if (error instanceof ProbeError) return error.message;
  if (error instanceof HostError) return 'Refused: the host is not a public address.';
  if (error instanceof Error && error.name === 'TimeoutError') return PROBE_TIMEOUT_MESSAGE;
  return 'Network error.';
}

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error: describeError(error) })
  );
}

function flattenHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    flat[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return flat;
}

/** Reads a stream up to maxBytes, then stops, so one hostile response cannot exhaust memory. */
export async function readCapped(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number
): Promise<{ body: Buffer; bytes: number; truncated: boolean }> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (total + buffer.length > maxBytes) {
      parts.push(buffer.subarray(0, maxBytes - total));
      return { body: Buffer.concat(parts), bytes: maxBytes, truncated: true };
    }
    parts.push(buffer);
    total += buffer.length;
  }
  return { body: Buffer.concat(parts), bytes: total, truncated: false };
}

export const nodeTransport: Transport = ({ url, address, family, headers, timeoutMs, maxBytes }) =>
  new Promise<RawResponse>((resolveResponse, reject) => {
    // Connects to the address that passed the SSRF gate, so DNS cannot answer differently at connect time.
    const pinned = ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
      if (options.all) callback(null, [{ address, family }]);
      else callback(null, address, family);
    }) as unknown as LookupFunction;
    const options = { method: 'GET', headers, lookup: pinned };
    const handle = (res: IncomingMessage) => {
      readCapped(res, maxBytes).then(
        ({ body, bytes, truncated }) => {
          clearTimeout(timer);
          resolveResponse({
            status: res.statusCode ?? 0,
            headers: flattenHeaders(res.headers),
            body: body.toString('utf8'),
            bytes,
            truncated,
          });
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    };
    const req = url.protocol === 'https:' ? httpsRequest(url, options, handle) : httpRequest(url, options, handle);
    const timer = setTimeout(() => {
      req.destroy(Object.assign(new Error('Probe timed out.'), { name: 'TimeoutError' }));
    }, timeoutMs);
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end();
  });

async function checkTarget(url: URL, lookup?: LookupFn): Promise<string[]> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ProbeError('Refused: only web addresses are probed.');
  if (url.username || url.password) throw new ProbeError('Refused: credentials in a URL.');
  if (!DEFAULT_PORTS.has(url.port)) throw new ProbeError('Refused: non-standard port.');
  const host = url.hostname;
  if (isIP(host) || host.startsWith('[')) throw new HostError(`${host} is an IP address.`);
  if (validatePublicDomain(host)) throw new HostError(`${host} is not a public name.`);
  return resolvePublicHost(host, lookup);
}

/** Follows redirects by hand so every hop passes the SSRF gate before a connection opens. */
async function guardedGet(start: string, accept: string, options: ProbeOptions): Promise<RawResponse> {
  const transport = options.transport ?? nodeTransport;
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? PROBE_MAX_BYTES;
  let current = new URL(start);
  for (let hop = 0; ; hop += 1) {
    const [address] = await checkTarget(current, options.lookup);
    if (!address) throw new HostError(`${current.hostname} has no address.`);
    const response = await transport({
      url: current,
      address,
      family: isIP(address) === 6 ? 6 : 4,
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'en', 'Accept-Encoding': 'identity' },
      timeoutMs,
      maxBytes,
    });
    const location = response.headers.location;
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    if (hop >= MAX_REDIRECTS) throw new ProbeError('Refused: more than 3 redirects.');
    current = new URL(location, current);
  }
}

/** Visible text length: scripts, styles, comments and tags removed. */
export function visibleChars(html: string): number {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length;
}

/** One page, fetched twice without credits: once as a browser would, once asking for markdown. */
export async function probePage(url: string, options: ProbeOptions = {}): Promise<PageProbe> {
  const plainStarted = performance.now();
  const [plain, negotiated] = await Promise.all([
    settle(guardedGet(url, HTML_ACCEPT, options)).then((result) => ({
      result,
      latencyMs: Math.round(performance.now() - plainStarted),
    })),
    settle(guardedGet(url, MARKDOWN_ACCEPT, options)),
  ]);

  const probe: PageProbe = {
    rawStatus: null,
    rawBytes: null,
    rawVisibleChars: null,
    rawBlocked: false,
    rawLatencyMs: plain.latencyMs,
    rawError: null,
    markdownNegotiated: false,
    markdownContentType: null,
    markdownNegotiatedBytes: null,
  };
  if (plain.result.ok) {
    const response = plain.result.value;
    const chars = visibleChars(response.body);
    probe.rawStatus = response.status;
    probe.rawBytes = response.bytes;
    probe.rawVisibleChars = chars;
    probe.rawBlocked = BLOCKED_STATUSES.has(response.status) || (response.status === 200 && chars < SPARSE_CHARS);
  } else {
    probe.rawError = plain.result.error;
  }
  if (negotiated.ok) {
    const response = negotiated.value;
    const contentType = response.headers['content-type'] ?? null;
    probe.markdownContentType = contentType ? contentType.slice(0, 120) : null;
    probe.markdownNegotiated =
      response.status === 200 && (contentType ?? '').toLowerCase().startsWith('text/markdown') && response.bytes > 0;
    probe.markdownNegotiatedBytes = response.bytes;
  }
  return probe;
}

function countLinks(markdown: string): number {
  return (markdown.match(/\]\((?:https?:\/\/|\/)[^)\s]*\)/g) ?? []).length;
}

async function probeLlmsTxt(domain: string, options: ProbeOptions): Promise<LlmsTxtProbe> {
  const url = `https://${domain}/llms.txt`;
  const result = await settle(guardedGet(url, TEXT_ACCEPT, options));
  if (!result.ok) return { ok: false, status: null, url, linkCount: 0, chars: 0 };
  const response = result.value;
  const body = response.body.trim();
  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  const looksHtml = contentType.includes('text/html') || /^<(!doctype\s+html|html)[\s>]/i.test(body);
  const ok = response.status === 200 && !looksHtml && body.length > 40;
  return { ok, status: response.status, url, linkCount: ok ? countLinks(body) : 0, chars: body.length };
}

async function probeRobotsTxt(domain: string, options: ProbeOptions): Promise<RobotsTxtProbe> {
  const result = await settle(guardedGet(`https://${domain}/robots.txt`, TEXT_ACCEPT, options));
  if (!result.ok) return { ok: false, status: null, blocksAiBots: false };
  const response = result.value;
  if (response.status !== 200) return { ok: false, status: response.status, blocksAiBots: false };
  return { ok: true, status: response.status, blocksAiBots: blocksAiBots(response.body) };
}

interface RobotsGroup {
  agents: string[];
  rootDisallowed: boolean;
}

function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let inRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!current || inRules) {
        current = { agents: [], rootDisallowed: false };
        groups.push(current);
        inRules = false;
      }
      current.agents.push(value.toLowerCase());
    } else if ((field === 'allow' || field === 'disallow') && current) {
      inRules = true;
      if (field === 'disallow' && value === '/') current.rootDisallowed = true;
    }
  }
  return groups;
}

/** A named AI bot is blocked when its own group, or the * group if it has none, disallows the root. */
export function blocksAiBots(robotsTxt: string): boolean {
  const groups = parseRobots(robotsTxt);
  return AI_BOTS.some((bot) => {
    const name = bot.toLowerCase();
    const group = groups.find((g) => g.agents.includes(name)) ?? groups.find((g) => g.agents.includes('*'));
    return group?.rootDisallowed === true;
  });
}

/** Site-level signals: /llms.txt and /robots.txt. Spends no Context.dev credits. */
export async function probeSite(domain: string, options: ProbeOptions = {}): Promise<SiteProbes> {
  const [llmsTxt, robotsTxt] = await Promise.all([probeLlmsTxt(domain, options), probeRobotsTxt(domain, options)]);
  return { llmsTxt, robotsTxt };
}
